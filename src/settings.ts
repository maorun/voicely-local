import { sanitizeProfiles, type AppProfile } from "./appProfiles";
import type { AudioProcessing } from "./audio";
import { DEFAULT_MEMORY_URL } from "./correctionMemory";
import { clampCueVolume, DEFAULT_CUE_VOLUME } from "./cues";
import type { ProcessingLevel } from "./text";
import { sanitizeUserActions, type UserAction } from "./userActions";
import { normalizeTerms } from "./vocabulary";

export type RecordingMode = "toggle" | "pushToTalk";
export type SilenceSeconds = 0 | 10 | 12 | 15 | 20;
/** Minutes until a toggle recording stops and transcribes itself, even without silence detection. */
export type MaxRecordingMinutes = 5 | 10 | 15 | 20 | 30 | 60;
export const MAX_RECORDING_MINUTES_OPTIONS: readonly MaxRecordingMinutes[] = [
  5, 10, 15, 20, 30, 60,
];
/** Minutes that the text model worker stays in memory without a request. */
export type TextModelIdleMinutes = 1 | 5 | 15;
export const TEXT_MODEL_IDLE_MINUTES: readonly TextModelIdleMinutes[] = [1, 5, 15];
export type TranslationLanguage = "en" | "de" | "fr" | "es";
export type OverlayPlacement = "activeWindow" | "rememberPosition";
export const OVERLAY_PLACEMENTS: readonly OverlayPlacement[] = ["activeWindow", "rememberPosition"];
export type OverlayPosition = { x: number; y: number };
export type AppearanceMode = "system" | "light" | "dark";
export const APPEARANCE_MODES: readonly AppearanceMode[] = ["system", "light", "dark"];
export type CustomAppCommand = { phrase: string; appPath: string };

export function sanitizeOverlayPosition(value: unknown): OverlayPosition | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return null;
  }
  return { x, y };
}

export type Settings = {
  language: string;
  tone: "neutral" | "professional" | "casual";
  processing: ProcessingLevel;
  dictionary: string;
  shortcut: string;
  recordingMode: RecordingMode;
  commandShortcut: string;
  commandMode: RecordingMode;
  customAppCommands: CustomAppCommand[];
  /** Optional `.app` path from `customAppCommands` that receives the paste. Empty means the frontmost app. */
  pasteTargetAppPath: string;
  silenceSeconds: SilenceSeconds;
  maxRecordingMinutes: MaxRecordingMinutes;
  microphoneId: string;
  audioProcessing: AudioProcessing;
  translationLanguage: TranslationLanguage;
  wifiOnlyDownloads: boolean;
  textModelIdleMinutes: TextModelIdleMinutes;
  whisperIdleMinutes: TextModelIdleMinutes;
  autoPasteEnabled: boolean;
  /** Copies the finished dictation to the clipboard when auto-paste does not run. */
  autoCopyEnabled: boolean;
  /** A new dictation goes to the editor cursor and keeps the earlier text. Off replaces the editor text. */
  insertAtCursorEnabled: boolean;
  correctionMemoryEnabled: boolean;
  correctionMemoryUrl: string;
  preRollEnabled: boolean;
  recordingSoundEnabled: boolean;
  recordingSoundVolume: number;
  appProfiles: AppProfile[];
  historyMaxEntries: number;
  historyMaxAgeDays: number;
  whisperVocabulary: string[];
  userActions: UserAction[];
  overlayPlacement: OverlayPlacement;
  /** Last logical screen coordinates of the dragged dictation overlay. Device-bound, not exported. */
  overlayPosition: OverlayPosition | null;
  appearance: AppearanceMode;
};

/** The part of `Storage` that the settings code uses. */
export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const SETTINGS_STORAGE_KEY = "voicely-settings";
const AUTOPASTE_MIGRATION_KEY = "voicely-autopaste-default-v2";

export const DEFAULT_SETTINGS: Settings = {
  language: "de",
  tone: "neutral",
  processing: "standard",
  dictionary: "",
  shortcut: "CommandOrControl+Shift+Space",
  recordingMode: "toggle",
  commandShortcut: "CommandOrControl+Alt+Shift+Space",
  commandMode: "pushToTalk",
  customAppCommands: [],
  pasteTargetAppPath: "",
  silenceSeconds: 12,
  maxRecordingMinutes: 10,
  microphoneId: "default",
  audioProcessing: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
  translationLanguage: "de",
  wifiOnlyDownloads: true,
  textModelIdleMinutes: 5,
  whisperIdleMinutes: 5,
  autoPasteEnabled: true,
  autoCopyEnabled: false,
  insertAtCursorEnabled: false,
  correctionMemoryEnabled: false,
  correctionMemoryUrl: DEFAULT_MEMORY_URL,
  preRollEnabled: false,
  recordingSoundEnabled: true,
  recordingSoundVolume: DEFAULT_CUE_VOLUME,
  appProfiles: [],
  historyMaxEntries: 100,
  historyMaxAgeDays: 0,
  whisperVocabulary: [],
  userActions: [],
  overlayPlacement: "activeWindow",
  overlayPosition: null,
  appearance: "system",
};

/** Reads the stored settings, applies the one-time migrations and sanitizes the lists. */
export function loadSettings(storage: StorageLike = localStorage): Settings {
  const parsed = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY) || "{}");
  const stored: Partial<Settings> = parsed && typeof parsed === "object" ? parsed : {};
  const loaded = { ...DEFAULT_SETTINGS, ...stored };
  // The recording sound replaces the pre-roll. A user who saved the pre-roll before the sound existed keeps it.
  if (stored.preRollEnabled === true && stored.recordingSoundEnabled === undefined) {
    loaded.recordingSoundEnabled = false;
  }
  // One-time migration: auto-paste changed from opt-in to opt-out by default.
  // Existing local installs already have an explicit `false` persisted, so a
  // plain default change wouldn't affect them without this forced override.
  if (storage.getItem(AUTOPASTE_MIGRATION_KEY) !== "applied") {
    loaded.autoPasteEnabled = true;
    storage.setItem(AUTOPASTE_MIGRATION_KEY, "applied");
  }
  if (!TEXT_MODEL_IDLE_MINUTES.includes(loaded.textModelIdleMinutes))
    loaded.textModelIdleMinutes = 5;
  if (!TEXT_MODEL_IDLE_MINUTES.includes(loaded.whisperIdleMinutes)) loaded.whisperIdleMinutes = 5;
  if (!MAX_RECORDING_MINUTES_OPTIONS.includes(loaded.maxRecordingMinutes))
    loaded.maxRecordingMinutes = 10;
  if (typeof loaded.autoCopyEnabled !== "boolean") loaded.autoCopyEnabled = false;
  loaded.recordingSoundVolume = clampCueVolume(loaded.recordingSoundVolume);
  if (typeof loaded.pasteTargetAppPath !== "string") loaded.pasteTargetAppPath = "";
  if (!OVERLAY_PLACEMENTS.includes(loaded.overlayPlacement))
    loaded.overlayPlacement = "activeWindow";
  loaded.overlayPosition = sanitizeOverlayPosition(loaded.overlayPosition);
  if (!APPEARANCE_MODES.includes(loaded.appearance)) loaded.appearance = "system";
  loaded.appProfiles = sanitizeProfiles(loaded.appProfiles);
  loaded.whisperVocabulary = normalizeTerms(loaded.whisperVocabulary);
  loaded.userActions = sanitizeUserActions(loaded.userActions);
  return loaded;
}

export function saveSettings(settings: Settings, storage: StorageLike = localStorage): void {
  storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

export const RESET_SETTINGS_CONFIRMATION =
  "Voicely setzt alle Einstellungen auf die Standardwerte zurück. Verlauf, heruntergeladene Modelle und das abgeschlossene Onboarding bleiben erhalten. Fortfahren?";

/** Saves a fresh copy of `DEFAULT_SETTINGS` without touching history, onboarding, or downloaded models. */
export function resetSettingsToDefaults(storage: StorageLike = localStorage): Settings {
  const defaults: Settings = {
    ...DEFAULT_SETTINGS,
    customAppCommands: [...DEFAULT_SETTINGS.customAppCommands],
    audioProcessing: { ...DEFAULT_SETTINGS.audioProcessing },
    appProfiles: [...DEFAULT_SETTINGS.appProfiles],
    whisperVocabulary: [...DEFAULT_SETTINGS.whisperVocabulary],
    userActions: [...DEFAULT_SETTINGS.userActions],
    overlayPosition: DEFAULT_SETTINGS.overlayPosition
      ? { ...DEFAULT_SETTINGS.overlayPosition }
      : null,
  };
  saveSettings(defaults, storage);
  return defaults;
}
