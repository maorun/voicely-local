/**
 * Shared dictation phase contract between the main window and the floating overlay.
 *
 * The overlay stays visible after the user stops recording so local transcription and
 * cleanup remain visible. The phase decides what the overlay presents; it never carries
 * dictated text, so no sensitive content leaves the main window through this event.
 */
export const DICTATION_PHASE_EVENT = "dictation-phase";

export type DictationPhase = "idle" | "listening" | "processing";
/**
 * `maxRecordingSeconds` travels with the `listening` phase so the overlay can show the maximum-length
 * warning without reading settings itself: the overlay is a separate window.
 */
export type DictationPhaseEvent = { phase: DictationPhase; maxRecordingSeconds?: number };

/** The overlay shows the maximum-length warning this long before the recording stops itself. */
export const RECORDING_LIMIT_WARNING_MS = 30_000;

export type OverlayView = {
  label: string;
  headline: string;
  hint: string;
  showLevelMeter: boolean;
  showSpinner: boolean;
  showCancel: boolean;
};

const views: Record<DictationPhase, OverlayView> = {
  // The overlay is hidden while idle. It keeps the listening layout so a later show never flashes another view.
  idle: {
    label: "VOICELY DIKTAT",
    headline: "Ich höre zu",
    hint: "⌘/Ctrl + ⇧ + Leertaste\nzum Stoppen",
    showLevelMeter: true,
    showSpinner: false,
    showCancel: true,
  },
  listening: {
    label: "VOICELY DIKTAT",
    headline: "Ich höre zu",
    hint: "⌘/Ctrl + ⇧ + Leertaste\nzum Stoppen",
    showLevelMeter: true,
    showSpinner: false,
    showCancel: true,
  },
  processing: {
    label: "VOICELY VERARBEITUNG",
    headline: "Wird verarbeitet …",
    hint: "Transkription läuft lokal",
    showLevelMeter: false,
    showSpinner: true,
    showCancel: true,
  },
};

/** Returns the overlay presentation for a phase. */
export function overlayView(phase: DictationPhase): OverlayView {
  return views[phase];
}

/** Validates an incoming event payload before it changes the overlay state. */
export function isDictationPhase(value: unknown): value is DictationPhase {
  return value === "idle" || value === "listening" || value === "processing";
}

/**
 * True once the elapsed recording time enters the warning window before the configured maximum
 * length, so the overlay can show the warning exactly 30 seconds before the automatic stop.
 * An absent or non-positive maximum never warns: the feature is then not configured for this recording.
 */
export function recordingLimitWarningActive(
  elapsedMs: number,
  maxRecordingSeconds: number | undefined,
): boolean {
  if (!maxRecordingSeconds || !Number.isFinite(maxRecordingSeconds) || maxRecordingSeconds <= 0)
    return false;
  const maxMs = maxRecordingSeconds * 1000;
  return elapsedMs >= maxMs - RECORDING_LIMIT_WARNING_MS && elapsedMs < maxMs;
}

/** Formats elapsed recording milliseconds as m:ss. Invalid or negative input yields 0:00. */
export function formatElapsed(milliseconds: number): string {
  const total =
    Number.isFinite(milliseconds) && milliseconds > 0 ? Math.floor(milliseconds / 1000) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
