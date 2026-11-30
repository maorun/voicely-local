/**
 * Shared dictation phase contract between the main window and the floating overlay.
 *
 * The overlay stays visible after the user stops recording so local transcription and
 * cleanup remain visible. The phase decides what the overlay presents; it never carries
 * dictated text, so no sensitive content leaves the main window through this event.
 */
export const DICTATION_PHASE_EVENT = "dictation-phase";

export type DictationPhase = "listening" | "processing";
export type DictationPhaseEvent = { phase: DictationPhase };

export type OverlayView = {
  label: string;
  headline: string;
  hint: string;
  showLevelMeter: boolean;
  showSpinner: boolean;
  showCancel: boolean;
};

const views: Record<DictationPhase, OverlayView> = {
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
    showCancel: false,
  },
};

/** Returns the overlay presentation for a phase. */
export function overlayView(phase: DictationPhase): OverlayView {
  return views[phase];
}

/** Validates an incoming event payload before it changes the overlay state. */
export function isDictationPhase(value: unknown): value is DictationPhase {
  return value === "listening" || value === "processing";
}
