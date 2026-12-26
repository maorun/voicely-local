import { PROFILE_LANGUAGES, PROFILE_LEVELS, PROFILE_TONES, sanitizeProfiles } from "./appProfiles";
import type { AudioProcessing } from "./audio";
import { clampCueVolume } from "./cues";
import {
  APPEARANCE_MODES,
  type AppearanceMode,
  DEFAULT_SETTINGS,
  type CustomAppCommand,
  type MaxRecordingMinutes,
  MAX_RECORDING_MINUTES_OPTIONS,
  type OverlayPlacement,
  OVERLAY_PLACEMENTS,
  type RecordingMode,
  type Settings,
  type SilenceSeconds,
  type TextModelIdleMinutes,
  TEXT_MODEL_IDLE_MINUTES,
  type TranslationLanguage,
} from "./settings";
import {
  applyImportedShortcut,
  canonicalShortcut,
  isWellFormedShortcut,
  type ShortcutHandler,
  type ShortcutRegistration,
} from "./shortcuts";
import { sanitizeUserActions } from "./userActions";
import { normalizeTerms } from "./vocabulary";

export const SETTINGS_EXPORT_APP = "voicely-local";
export const SETTINGS_EXPORT_VERSION = 1;
export const MAX_IMPORT_BYTES = 1024 * 1024;
const MAX_DICTIONARY_CHARS = 100_000;
const MAX_SHORTCUT_CHARS = 100;
const MAX_COMMAND_PHRASE = 100;
const MAX_APP_PATH = 1024;
export const MAX_CUSTOM_COMMANDS = 50;

/**
 * The settings that travel between installs. The device-bound and the destructive settings stay out:
 * the microphone id, the correction memory (a URL needs the loopback check), and the history limits
 * (a lower limit would delete the local history).
 */
export const TRANSFER_KEYS = [
  "language",
  "tone",
  "processing",
  "dictionary",
  "shortcut",
  "recordingMode",
  "commandShortcut",
  "commandMode",
  "customAppCommands",
  "pasteTargetAppPath",
  "silenceSeconds",
  "maxRecordingMinutes",
  "audioProcessing",
  "translationLanguage",
  "wifiOnlyDownloads",
  "textModelIdleMinutes",
  "whisperIdleMinutes",
  "autoPasteEnabled",
  "autoCopyEnabled",
  "insertAtCursorEnabled",
  "preRollEnabled",
  "recordingSoundEnabled",
  "recordingSoundVolume",
  "appProfiles",
  "whisperVocabulary",
  "userActions",
  "overlayPlacement",
  "appearance",
] as const satisfies readonly (keyof Settings)[];

export type TransferKey = (typeof TRANSFER_KEYS)[number];
export type TransferableSettings = Pick<Settings, TransferKey>;

/** Serializes the transferable settings as a versioned JSON document. */
export function buildSettingsExport(settings: Settings): string {
  const picked: Record<string, unknown> = {};
  for (const key of TRANSFER_KEYS) picked[key] = settings[key];
  return JSON.stringify(
    { app: SETTINGS_EXPORT_APP, version: SETTINGS_EXPORT_VERSION, settings: picked },
    null,
    2,
  );
}

export type SettingsImportResult =
  | { ok: true; settings: TransferableSettings; ignored: string[]; droppedCommands: number }
  | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const oneOf = <T extends string | number>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((candidate) => candidate === value);
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);

function shortcutValue(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_SHORTCUT_CHARS || !isWellFormedShortcut(trimmed))
    return fallback;
  return trimmed;
}

function audioValue(value: unknown): AudioProcessing {
  const defaults = DEFAULT_SETTINGS.audioProcessing;
  if (!isRecord(value)) return { ...defaults };
  return {
    noiseSuppression: bool(value.noiseSuppression, defaults.noiseSuppression),
    echoCancellation: bool(value.echoCancellation, defaults.echoCancellation),
    autoGainControl: bool(value.autoGainControl, defaults.autoGainControl),
  };
}

/** Keeps only absolute `.app` bundle paths: a file must never make Voicely start another kind of file. */
function commandsValue(value: unknown): CustomAppCommand[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: CustomAppCommand[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.phrase !== "string" || typeof item.appPath !== "string")
      continue;
    const phrase = item.phrase.trim();
    const appPath = item.appPath.trim();
    if (!phrase || phrase.length > MAX_COMMAND_PHRASE) continue;
    if (!appPath.startsWith("/") || !appPath.endsWith(".app") || appPath.length > MAX_APP_PATH)
      continue;
    if (appPath.split("/").includes("..")) continue;
    const key = phrase.toLocaleLowerCase("de-DE");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ phrase, appPath });
    if (result.length >= MAX_CUSTOM_COMMANDS) break;
  }
  return result;
}

/** Keeps the paste target only when an imported app command lists it. Otherwise the frontmost app stays the target. */
function pasteTargetValue(value: unknown, commands: CustomAppCommand[]): string {
  if (typeof value !== "string") return DEFAULT_SETTINGS.pasteTargetAppPath;
  const path = value.trim();
  return commands.some((command) => command.appPath === path) ? path : "";
}

/**
 * Checks an exported settings file. An unknown field is ignored, and an absent or invalid field
 * keeps its default value. A file that is not a Voicely settings export is refused as a whole.
 */
export function parseSettingsImport(text: string): SettingsImportResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: "Die Datei ist zu groß." };
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return { ok: false, error: "Die Datei ist kein gültiges JSON." };
  }
  if (!isRecord(document) || document.app !== SETTINGS_EXPORT_APP || !isRecord(document.settings))
    return { ok: false, error: "Die Datei ist kein Voicely-Einstellungsexport." };
  if (
    typeof document.version !== "number" ||
    !Number.isInteger(document.version) ||
    document.version < 1 ||
    document.version > SETTINGS_EXPORT_VERSION
  )
    return { ok: false, error: "Die Version der Datei wird nicht unterstützt." };
  const raw = document.settings;
  const defaults = DEFAULT_SETTINGS;
  const customAppCommands = commandsValue(raw.customAppCommands);
  const settings: TransferableSettings = {
    language: oneOf(raw.language, PROFILE_LANGUAGES) ?? defaults.language,
    tone: oneOf(raw.tone, PROFILE_TONES) ?? defaults.tone,
    processing: oneOf(raw.processing, PROFILE_LEVELS) ?? defaults.processing,
    dictionary:
      typeof raw.dictionary === "string" && raw.dictionary.length <= MAX_DICTIONARY_CHARS
        ? raw.dictionary
        : defaults.dictionary,
    shortcut: shortcutValue(raw.shortcut, defaults.shortcut),
    recordingMode:
      oneOf<RecordingMode>(raw.recordingMode, ["toggle", "pushToTalk"]) ?? defaults.recordingMode,
    commandShortcut: shortcutValue(raw.commandShortcut, defaults.commandShortcut),
    commandMode:
      oneOf<RecordingMode>(raw.commandMode, ["toggle", "pushToTalk"]) ?? defaults.commandMode,
    customAppCommands,
    pasteTargetAppPath: pasteTargetValue(raw.pasteTargetAppPath, customAppCommands),
    silenceSeconds:
      oneOf<SilenceSeconds>(raw.silenceSeconds, [0, 10, 12, 15, 20]) ?? defaults.silenceSeconds,
    maxRecordingMinutes:
      oneOf<MaxRecordingMinutes>(raw.maxRecordingMinutes, MAX_RECORDING_MINUTES_OPTIONS) ??
      defaults.maxRecordingMinutes,
    audioProcessing: audioValue(raw.audioProcessing),
    translationLanguage:
      oneOf<TranslationLanguage>(raw.translationLanguage, ["en", "de", "fr", "es"]) ??
      defaults.translationLanguage,
    wifiOnlyDownloads: bool(raw.wifiOnlyDownloads, defaults.wifiOnlyDownloads),
    textModelIdleMinutes:
      oneOf<TextModelIdleMinutes>(raw.textModelIdleMinutes, TEXT_MODEL_IDLE_MINUTES) ??
      defaults.textModelIdleMinutes,
    whisperIdleMinutes:
      oneOf<TextModelIdleMinutes>(raw.whisperIdleMinutes, TEXT_MODEL_IDLE_MINUTES) ??
      defaults.whisperIdleMinutes,
    autoPasteEnabled: bool(raw.autoPasteEnabled, defaults.autoPasteEnabled),
    autoCopyEnabled: bool(raw.autoCopyEnabled, defaults.autoCopyEnabled),
    insertAtCursorEnabled: bool(raw.insertAtCursorEnabled, defaults.insertAtCursorEnabled),
    preRollEnabled: bool(raw.preRollEnabled, defaults.preRollEnabled),
    recordingSoundEnabled: bool(raw.recordingSoundEnabled, defaults.recordingSoundEnabled),
    recordingSoundVolume: clampCueVolume(raw.recordingSoundVolume),
    appProfiles: sanitizeProfiles(raw.appProfiles),
    whisperVocabulary: normalizeTerms(raw.whisperVocabulary),
    userActions: sanitizeUserActions(raw.userActions),
    overlayPlacement:
      oneOf<OverlayPlacement>(raw.overlayPlacement, OVERLAY_PLACEMENTS) ??
      defaults.overlayPlacement,
    appearance: oneOf<AppearanceMode>(raw.appearance, APPEARANCE_MODES) ?? defaults.appearance,
  };
  const known = new Set<string>(TRANSFER_KEYS);
  const ignored = Object.keys(raw).filter((key) => !known.has(key));
  const rawCommands = Array.isArray(raw.customAppCommands) ? raw.customAppCommands.length : 0;
  const droppedCommands = rawCommands - settings.customAppCommands.length;
  return { ok: true, settings, ignored, droppedCommands };
}

export type ImportContext = {
  current: Pick<Settings, "shortcut" | "commandShortcut">;
  dictation: ShortcutRegistration;
  command: ShortcutRegistration;
  dictationHandler: ShortcutHandler;
  commandHandler: ShortcutHandler;
};

export type ImportOutcome =
  | { applied: false; message: string }
  | { applied: true; settings: TransferableSettings; message: string };

/**
 * Checks the file text, registers the imported shortcuts through the atomic registration, and returns
 * the settings to store. A shortcut that fails keeps the active one, so the stored value is always the
 * active one. Both shortcuts must differ, otherwise the command shortcut keeps its current value.
 */
export async function applyImportedSettings(
  text: string,
  context: ImportContext,
): Promise<ImportOutcome> {
  const parsed = parseSettingsImport(text);
  if (!parsed.ok) return { applied: false, message: `Import abgebrochen: ${parsed.error}` };
  const next = { ...parsed.settings };
  const importedShortcut = next.shortcut;
  const problems: string[] = [];
  const dictation = await applyImportedShortcut(
    context.dictation,
    next.shortcut,
    context.current.shortcut,
    context.dictationHandler,
  );
  next.shortcut = dictation.shortcut;
  if (dictation.error) {
    const heldByCommand =
      context.command.active !== null &&
      canonicalShortcut(importedShortcut) === canonicalShortcut(context.command.active);
    problems.push(
      heldByCommand ? "Diktier-Shortcut (belegt durch den Befehls-Shortcut)" : "Diktier-Shortcut",
    );
  }
  if (canonicalShortcut(next.commandShortcut) === canonicalShortcut(next.shortcut)) {
    next.commandShortcut = context.command.active ?? context.current.commandShortcut;
    problems.push("Befehls-Shortcut (gleich dem Diktier-Shortcut)");
  } else {
    const command = await applyImportedShortcut(
      context.command,
      next.commandShortcut,
      context.current.commandShortcut,
      context.commandHandler,
    );
    next.commandShortcut = command.shortcut;
    if (command.error) problems.push("Befehls-Shortcut");
  }
  const parts = [
    `Einstellungen importiert. ${next.customAppCommands.length} App-Befehle übernommen.`,
  ];
  if (parsed.droppedCommands > 0)
    parts.push(
      `${parsed.droppedCommands} App-Befehle wurden nicht übernommen (ungültig, doppelt oder über dem Limit).`,
    );
  if (parsed.ignored.length > 0)
    parts.push(`${parsed.ignored.length} unbekannte Felder wurden ignoriert.`);
  const inactive = [
    context.dictation.active === null ? "Diktier-Shortcut" : "",
    context.command.active === null ? "Befehls-Shortcut" : "",
  ].filter(Boolean);
  if (inactive.length > 0)
    parts.push(
      `Nicht aktiv: ${inactive.join(", ")}. Der importierte Wert wird beim Aktivieren geprüft.`,
    );
  if (problems.length > 0)
    parts.push(`Nicht verfügbar: ${problems.join(", ")}. Der bisherige Shortcut bleibt aktiv.`);
  return { applied: true, settings: next, message: parts.join(" ") };
}
