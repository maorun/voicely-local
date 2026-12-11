import { replaceSpokenPhrase } from "./text";

// Optional, loopback-only Hindsight memory for user corrections.
// The native command `validate_correction_memory_url` is the only address authority, and the native side
// enforces the pair size limits. This module decides when a request is allowed and keeps retains in order.

// localhost resolves to both IPv4 and IPv6 loopback; a server bound only to ::1 is reachable through it.
export const DEFAULT_MEMORY_URL = "http://localhost:8888";
export type MemoryConfig = { url: string };
/** Result of the native address check for one exact settings value. `normalized` is null when the address is rejected. */
export type MemoryUrlCheck = { url: string; normalized: string | null; error: string };
export type CorrectionBaseline = { id: string; polished: string };
export type CorrectionPair = { documentId: string; polished: string; edited: string };

/** Returns the config for native requests, or null when the option is off or the current address is not confirmed as loopback. */
export function memoryConfig(
  enabled: boolean,
  check: MemoryUrlCheck | null,
  currentUrl: string,
): MemoryConfig | null {
  return enabled && check?.url === currentUrl && check.normalized
    ? { url: check.normalized }
    : null;
}

/** A single-word replacement learned from one stored correction. */
export type LearnedRule = { from: string; to: string };

/**
 * Applies the learned replacements in order, with the same whole-word boundaries as the personal dictionary.
 * Matching is case-sensitive, and the replacement is a literal string.
 */
export function applyLearnedRules(text: string, rules: LearnedRule[]): string {
  return rules.reduce(
    (result, rule) =>
      !rule.from || rule.from === rule.to
        ? result
        : replaceSpokenPhrase(result, rule.from, rule.to, "gu"),
    text,
  );
}

/** Returns the pair to retain when the user changed a polished dictation, otherwise null. */
export function pendingCorrection(
  baseline: CorrectionBaseline | null,
  current: string,
  lastRetained: string | null,
): CorrectionPair | null {
  if (!baseline) return null;
  const polished = baseline.polished.trim();
  const edited = current.trim();
  if (!polished || !edited || polished === edited || edited === lastRetained) return null;
  return { documentId: baseline.id, polished, edited };
}

/**
 * Retains user corrections through one promise chain, so requests reach the server in edit order and an older
 * edit cannot replace a newer pair of the same dictation. A failed request clears the "already retained" marker,
 * so a later trigger retries the same edit.
 */
export class CorrectionRetainer {
  private baseline: CorrectionBaseline | null = null;
  private lastRetained: string | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** Increases on each baseline change. A failure of an older baseline does not touch the marker of the current one. */
  private generation = 0;
  /** Increases on each reset. A queued request of an older epoch is dropped, for example before a bank deletion. */
  private epoch = 0;
  constructor(
    private readonly send: (memory: MemoryConfig, pair: CorrectionPair) => Promise<unknown>,
    private readonly onError: (error: unknown) => void,
  ) {}

  setBaseline(baseline: CorrectionBaseline | null) {
    this.baseline = baseline;
    this.lastRetained = null;
    this.generation += 1;
  }

  /** Clears the baseline, drops queued requests and resolves after the request in progress settles. Call it before a bank deletion. */
  reset(): Promise<void> {
    this.setBaseline(null);
    this.epoch += 1;
    return this.chain;
  }

  /** Queues a retain when the option is on and the text differs from the baseline. Resolves after this request settles. */
  retain(memory: MemoryConfig | null, current: string): Promise<void> {
    if (!memory) return this.chain;
    const pair = pendingCorrection(this.baseline, current, this.lastRetained);
    if (!pair) return this.chain;
    this.lastRetained = pair.edited;
    const generation = this.generation;
    const epoch = this.epoch;
    this.chain = this.chain
      .then(() => (epoch === this.epoch ? this.send(memory, pair) : undefined))
      .then(
        () => undefined,
        (error: unknown) => {
          if (generation === this.generation && this.lastRetained === pair.edited)
            this.lastRetained = null;
          this.onError(error);
        },
      );
    return this.chain;
  }
}
