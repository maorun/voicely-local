/**
 * Menu-bar icon state. The native tray accepts only these three names, so no dictated
 * text can reach the menu bar through this contract.
 */
export type TrayState = "idle" | "recording" | "rewriting";
export type TrayAction = "start" | "stop" | "paste-last";
export const TRAY_ACTION_EVENT = "tray-action";
export const TRAY_SELECT_MICROPHONE_EVENT = "tray-select-microphone";
export const TRAY_SELECT_LANGUAGE_EVENT = "tray-select-language";
export const TRAY_TOGGLE_AUTO_PASTE_EVENT = "tray-toggle-auto-paste";

export type TrayLanguage = "auto" | "de" | "en";
export type TrayMicrophoneOption = { id: string; label: string };
export type TrayMicrophonePayload = {
  devices: TrayMicrophoneOption[];
  selectedId: string;
  enabled: boolean;
};
export type TrayQuickSettingsPayload = {
  language: TrayLanguage;
  autoPasteEnabled: boolean;
  languageEnabled: boolean;
  autoPasteToggleEnabled: boolean;
};

/** `commandBusy` is true while a recorded voice command is transcribed or executed. */
type Activity = { recording: boolean; busy: boolean; rewriting: boolean; commandBusy?: boolean };

/** Recording wins over processing; transcription and rewriting share the third icon. */
export function trayStateFor({
  recording,
  busy,
  rewriting,
  commandBusy = false,
}: Activity): TrayState {
  if (recording) return "recording";
  if (busy || rewriting || commandBusy) return "rewriting";
  return "idle";
}

export function isTrayAction(value: unknown): value is TrayAction {
  return value === "start" || value === "stop" || value === "paste-last";
}

export type TrayRoute =
  "start-dictation" | "stop-dictation" | "stop-command" | "paste-last" | "ignore";

/**
 * Picks the code path for a menu entry. A running voice-command recording needs its own stop path.
 * Start waits for the engine like the record button and the global shortcuts do.
 */
export function trayRoute(
  action: TrayAction,
  recordingKind: "dictation" | "command" | null,
  engineReady: boolean,
  processing = false,
): TrayRoute {
  // Paste-last waits while a recording or a transcription or rewrite runs, so no second paste overlaps.
  if (action === "paste-last")
    return recordingKind === null && !processing ? "paste-last" : "ignore";
  if (action === "start") return engineReady ? "start-dictation" : "ignore";
  return recordingKind === "command" ? "stop-command" : "stop-dictation";
}

/** Switching the microphone from the menu bar is only allowed while no recording or transcription runs. */
export function trayMicrophoneSwitchEnabled({
  recording,
  busy,
  recordingCommand = false,
}: {
  recording: boolean;
  busy: boolean;
  recordingCommand?: boolean;
}): boolean {
  return !recording && !recordingCommand && !busy;
}

/**
 * Builds the local-only payload for `set_tray_microphones`, filtering out the synthetic
 * `"default"` browser entry and deduplicating device IDs.
 */
export function buildTrayMicrophonePayload(
  microphones: ReadonlyArray<{ deviceId: string; label: string }>,
  selectedId: string,
  enabled: boolean,
): TrayMicrophonePayload {
  const seen = new Set<string>(["default"]);
  const devices: TrayMicrophoneOption[] = [];
  for (const device of microphones) {
    const id = device.deviceId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = device.label.trim() || `Mikrofon ${devices.length + 1}`;
    devices.push({ id, label });
  }
  const trimmedSelected = selectedId.trim();
  const resolvedSelectedId =
    trimmedSelected && devices.some((device) => device.id === trimmedSelected)
      ? trimmedSelected
      : "default";
  return { devices, selectedId: resolvedSelectedId, enabled };
}

/**
 * Validates a `tray-select-microphone` event payload and gates switching while busy or recording.
 * Returns the accepted microphone ID or `null` when the selection must be ignored.
 */
export function resolveTrayMicrophoneSelection(
  microphoneId: unknown,
  microphones: ReadonlyArray<{ deviceId: string }>,
  enabled: boolean,
): string | null {
  if (!enabled || typeof microphoneId !== "string") return null;
  const id = microphoneId.trim();
  if (!id) return null;
  if (id === "default") return "default";
  return microphones.some((device) => device.deviceId.trim() === id) ? id : null;
}

export function isTrayLanguage(value: unknown): value is TrayLanguage {
  return value === "auto" || value === "de" || value === "en";
}

export function normalizeTrayLanguage(language: string): TrayLanguage {
  const trimmed = language.trim();
  return isTrayLanguage(trimmed) ? trimmed : "auto";
}

/**
 * Builds the local-only payload for `set_tray_quick_settings`.
 * Language switching is disabled while recording or processing; auto-paste also requires
 * Accessibility permission.
 */
export function buildTrayQuickSettingsPayload({
  language,
  autoPasteEnabled,
  idle,
  accessibilityGranted,
}: {
  language: string;
  autoPasteEnabled: boolean;
  idle: boolean;
  accessibilityGranted: boolean;
}): TrayQuickSettingsPayload {
  return {
    language: normalizeTrayLanguage(language),
    autoPasteEnabled,
    languageEnabled: idle,
    autoPasteToggleEnabled: idle && accessibilityGranted,
  };
}

/**
 * Validates a `tray-select-language` event payload and gates switching while busy or recording.
 * Returns the accepted language code or `null` when the selection must be ignored.
 */
export function resolveTrayLanguageSelection(
  language: unknown,
  enabled: boolean,
): TrayLanguage | null {
  if (!enabled || typeof language !== "string") return null;
  const trimmed = language.trim();
  return isTrayLanguage(trimmed) ? trimmed : null;
}

/**
 * Validates a `tray-toggle-auto-paste` event payload and gates toggling while busy, recording,
 * or missing Accessibility permission.
 */
export function resolveTrayAutoPasteToggle(
  enabled: unknown,
  toggleEnabled: boolean,
): boolean | null {
  if (!toggleEnabled || typeof enabled !== "boolean") return null;
  return enabled;
}

/** The menu entry "Letztes Diktat einfügen" needs a history entry and the Accessibility permission. */
export function pasteLastEnabled(historyCount: number, accessibilityGranted: boolean): boolean {
  return historyCount > 0 && accessibilityGranted;
}

/**
 * Pastes the newest history entry (the list is ordered newest first) through the given paster.
 * Returns false and pastes nothing when the history is empty or the entry has no text.
 */
export async function pasteLastEntry(
  history: ReadonlyArray<{ text: string }>,
  paste: (text: string) => Promise<unknown>,
): Promise<boolean> {
  const text = history[0]?.text;
  if (!text) return false;
  await paste(text);
  return true;
}

export type PasteLastResult =
  | { status: "pasted" }
  | { status: "failed" }
  | { status: "blocked"; reason: "no-accessibility" | "empty-history"; message: string };

/**
 * Pastes the newest history entry only when Accessibility permission is granted and the history is
 * non-empty. Returns a typed result so voice commands can surface a clear status message.
 */
export async function runPasteLastCommand(
  history: ReadonlyArray<{ text: string }>,
  accessibilityGranted: boolean,
  paste: (text: string) => Promise<unknown>,
): Promise<PasteLastResult> {
  if (!accessibilityGranted) {
    return {
      status: "blocked",
      reason: "no-accessibility",
      message:
        "Bedienungshilfen fehlen — bitte erlaube Voicely den Zugriff in den Systemeinstellungen.",
    };
  }
  let pastedOk = true;
  const pasted = await pasteLastEntry(history, async (text) => {
    const result = await paste(text);
    if (result === false) pastedOk = false;
  });
  if (!pasted) {
    return {
      status: "blocked",
      reason: "empty-history",
      message: "Kein Diktat im Verlauf vorhanden.",
    };
  }
  return pastedOk ? { status: "pasted" } : { status: "failed" };
}
