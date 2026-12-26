import type { AppProfile } from "./appProfiles";
import type { RecordingMode } from "./settings";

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
 * `profileLabel` carries only the matched app name and language code (e.g. `"Mail · DE"`), never dictated text.
 * `recordingMode` lets the overlay show the stop button only during toggle recordings.
 */
export type DictationPhaseEvent = {
  phase: DictationPhase;
  maxRecordingSeconds?: number;
  profileLabel?: string;
  recordingMode?: RecordingMode;
};

export const DICTATION_SILENCE_COUNTDOWN_EVENT = "dictation-silence-countdown";

export type DictationSilenceCountdownEvent = {
  remainingSeconds: number | null;
};

/** The overlay shows the maximum-length warning this long before the recording stops itself. */
export const RECORDING_LIMIT_WARNING_MS = 30_000;

/** The overlay shows the silence auto-stop countdown only during the final 3 seconds of silence. */
export const SILENCE_COUNTDOWN_THRESHOLD_SECONDS = 3;

export type OverlayView = {
  label: string;
  headline: string;
  hint: string;
  showLevelMeter: boolean;
  showSpinner: boolean;
  showStop: boolean;
  showCancel: boolean;
  profileBadge?: string;
};

const views: Record<DictationPhase, OverlayView> = {
  // The overlay is hidden while idle. It keeps the listening layout so a later show never flashes another view.
  idle: {
    label: "VOICELY DIKTAT",
    headline: "Ich höre zu",
    hint: "⌘/Ctrl + ⇧ + Leertaste\nzum Stoppen",
    showLevelMeter: true,
    showSpinner: false,
    showStop: false,
    showCancel: true,
  },
  listening: {
    label: "VOICELY DIKTAT",
    headline: "Ich höre zu",
    hint: "⌘/Ctrl + ⇧ + Leertaste\nzum Stoppen",
    showLevelMeter: true,
    showSpinner: false,
    showStop: false,
    showCancel: true,
  },
  processing: {
    label: "VOICELY VERARBEITUNG",
    headline: "Wird verarbeitet …",
    hint: "Transkription läuft lokal",
    showLevelMeter: false,
    showSpinner: true,
    showStop: false,
    showCancel: true,
  },
};

/**
 * Formats the compact overlay badge for a matched app profile (app name and language code, e.g. `"Mail · DE"`).
 * Returns `undefined` when no profile matched, so the overlay stays unchanged.
 */
export function formatProfileLabel(profile: AppProfile | null | undefined): string | undefined {
  if (!profile) return undefined;
  const app = profile.app.trim();
  if (!app) return undefined;
  const lang = profile.language.trim().toUpperCase();
  return lang ? `${app} · ${lang}` : app;
}

/** Returns the overlay presentation for a phase, including the profile badge and toggle stop button only while listening. */
export function overlayView(
  phase: DictationPhase,
  profileLabel?: string,
  recordingMode?: RecordingMode,
): OverlayView {
  const base = views[phase];
  const badge = phase === "listening" ? profileLabel?.trim() : undefined;
  const showStop = phase === "listening" && recordingMode === "toggle";
  if (!badge && !showStop) return base;
  return { ...base, ...(badge ? { profileBadge: badge } : {}), showStop };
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

/**
 * Returns the remaining silence countdown seconds (`1`, `2`, or `3`) when auto-stop silence
 * detection is configured (`silenceLimitSeconds > 0`) and remaining silence time is between
 * `0` (exclusive) and `3000 ms` (inclusive); returns `null` otherwise.
 */
export function silenceCountdownSeconds(
  silentElapsedMs: number,
  silenceLimitSeconds: number,
): number | null {
  if (
    !Number.isFinite(silentElapsedMs) ||
    !Number.isFinite(silenceLimitSeconds) ||
    silenceLimitSeconds <= 0 ||
    silentElapsedMs < 0
  ) {
    return null;
  }
  const remainingMs = silenceLimitSeconds * 1000 - silentElapsedMs;
  if (remainingMs <= 0 || remainingMs > SILENCE_COUNTDOWN_THRESHOLD_SECONDS * 1000) {
    return null;
  }
  const seconds = Math.ceil(remainingMs / 1000);
  return Math.min(SILENCE_COUNTDOWN_THRESHOLD_SECONDS, Math.max(1, seconds));
}

/** Formats the overlay silence countdown label for 1 to 3 remaining seconds, or returns `null`. */
export function silenceCountdownLabel(seconds: number | null): string | null {
  if (seconds !== 1 && seconds !== 2 && seconds !== 3) return null;
  return `Stoppt bei Stille in ${seconds} s`;
}
