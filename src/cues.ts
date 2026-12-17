export type CueKind = "start" | "stop";
/** Plays one tone and resolves after the tone ended. */
export type ToneOutput = (frequencyHz: number, durationMs: number) => Promise<void>;

/** Rising tone for the start, falling tone for the stop. */
export const CUE_TONES: Record<CueKind, { frequencyHz: number; durationMs: number }> = {
  start: { frequencyHz: 880, durationMs: 90 },
  stop: { frequencyHz: 520, durationMs: 90 },
};

/** Extra time after the tone length before the player stops waiting for the output. */
export const CUE_TIMEOUT_MARGIN_MS = 250;

/**
 * Plays a cue only when `enabled()` returns true. A failing or stuck output never blocks the dictation:
 * the player stops waiting after the tone length plus a margin.
 */
export function createCuePlayer(enabled: () => boolean, output: ToneOutput) {
  return async function playCue(kind: CueKind): Promise<void> {
    if (!enabled()) return;
    const { frequencyHz, durationMs } = CUE_TONES[kind];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, durationMs + CUE_TIMEOUT_MARGIN_MS);
    });
    try {
      await Promise.race([output(frequencyHz, durationMs), timeout]);
    } catch {
      /* A missing audio output must not break the recording. */
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * An idle pre-roll stream would buffer the start tone. With the sound on, the start tone replaces
 * the pre-roll: the caller closes the returned-away stream.
 */
export function selectPreRoll<T extends { isLive: () => boolean }>(
  idle: T | null | undefined,
  soundEnabled: boolean,
): T | undefined {
  return idle?.isLive() && !soundEnabled ? idle : undefined;
}

/** Local Web Audio tone. It needs no sound file and no network access. */
export const webAudioTone: ToneOutput = (frequencyHz, durationMs) =>
  new Promise((resolve, reject) => {
    try {
      const context = new AudioContext();
      // An AudioContext without a user gesture can stay suspended; resume it so the tone ends.
      if (context.state === "suspended") {
        context.resume().catch(() => {
          void context.close().catch(() => undefined);
          resolve();
        });
      }
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequencyHz;
      gain.gain.value = 0.15;
      oscillator.connect(gain).connect(context.destination);
      // Close the context even when `onended` never fires, so a stuck output leaks nothing.
      const closeTimer = setTimeout(
        () => void context.close().catch(() => undefined),
        durationMs + CUE_TIMEOUT_MARGIN_MS,
      );
      oscillator.onended = () => {
        clearTimeout(closeTimer);
        void context.close().catch(() => undefined);
        resolve();
      };
      oscillator.start();
      oscillator.stop(context.currentTime + durationMs / 1000);
    } catch (error) {
      reject(error);
    }
  });

/** The idle pre-roll stream opens only with the pre-roll on and the sound off, because the stream would buffer the tone. */
export function preRollStreamWanted(preRollEnabled: boolean, soundEnabled: boolean): boolean {
  return preRollEnabled && !soundEnabled;
}
