/**
 * One cancel action for a running dictation or rewrite.
 *
 * The main window and the overlay both route the Escape key (and the overlay button) here.
 * Cancel never touches the editor text: a dictation writes the editor text only after it finished,
 * so a cancelled run leaves the previous text and writes no history entry.
 */

export type CancelCommand = "cancel_local_transcription" | "cancel_local_rewrite";
export type CancelTarget = "recording" | "processing" | "rewrite";
export type CancelState = { recording: boolean; processing: boolean; rewriting: boolean };

/** Chooses what Escape cancels. A recording wins over processing, and processing wins over a rewrite. */
export function cancelTarget(state: CancelState): CancelTarget | null {
  if (state.recording) return "recording";
  if (state.processing) return "processing";
  if (state.rewriting) return "rewrite";
  return null;
}

/** Decides the editor text and the status after a rewrite request ended. A cancelled rewrite always keeps the source text. */
export function rewriteOutcome(input: {
  cancelled: boolean;
  source: string;
  rewritten?: string;
  error?: string;
}): { text: string; status: string } {
  if (input.cancelled)
    return {
      text: input.source,
      status: "Umformulierung abgebrochen — der Text bleibt unverändert",
    };
  if (input.error !== undefined) return { text: input.source, status: input.error };
  return { text: input.rewritten ?? input.source, status: "Text lokal umformuliert" };
}

/** An Escape that another handler already used, for example the shortcut recorder, must not cancel. */
export function isCancelKey(event: {
  key: string;
  defaultPrevented?: boolean;
  isComposing?: boolean;
}): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !event.isComposing;
}

/**
 * Tracks the native requests of one dictation after the recording stopped. `cancel()` marks the run as
 * cancelled and stops every request that still runs. The caller checks `cancelled` after each await and
 * then leaves the editor text, the history and the clipboard untouched.
 */
export class DictationRun {
  cancelled = false;
  private committed = false;
  private readonly active = new Map<string, CancelCommand>();

  constructor(
    private readonly cancelNative: (command: CancelCommand, requestId: string) => Promise<unknown>,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** Registers a native request and returns its request ID. */
  begin(command: CancelCommand): string {
    const id = this.newId();
    this.active.set(id, command);
    return id;
  }

  /** Releases a finished request, so a later cancel does not target it. */
  end(requestId: string): void {
    this.active.delete(requestId);
  }

  /**
   * Marks the point where the dictation result reaches the editor, the history and the paste step.
   * Returns false when the user cancelled before. After a commit, a late cancel does nothing, because the text already changed.
   */
  commit(): boolean {
    if (this.cancelled) return false;
    this.committed = true;
    return true;
  }

  /** Stops each running request. A failed native cancel never throws, because the result is discarded anyway. */
  async cancel(): Promise<void> {
    if (this.committed) return;
    this.cancelled = true;
    const requests = [...this.active];
    await Promise.all(
      requests.map(([id, command]) => this.cancelNative(command, id).catch(() => undefined)),
    );
  }
}
