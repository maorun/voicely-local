import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, type MutableRefObject } from "react";
import { disposeWhenUnmounted } from "../events";
import {
  buildTrayMicrophonePayload,
  buildTrayQuickSettingsPayload,
  isTrayAction,
  pasteLastEnabled,
  resolveTrayAutoPasteToggle,
  resolveTrayLanguageSelection,
  resolveTrayMicrophoneSelection,
  TRAY_ACTION_EVENT,
  TRAY_SELECT_LANGUAGE_EVENT,
  TRAY_SELECT_MICROPHONE_EVENT,
  TRAY_TOGGLE_AUTO_PASTE_EVENT,
  trayMicrophoneSwitchEnabled,
  trayRoute,
  trayStateFor,
  type TrayAction,
  type TrayLanguage,
} from "../trayState";

/** Routes the menu-bar actions to the dictation code path and mirrors the activity in the tray icon. */
export function useTrayIntegration({
  ready,
  recording,
  busy,
  rewriting,
  recordingCommand,
  recordingKindRef,
  startRecording,
  stop,
  stopCommand,
  historyCount,
  accessibilityGranted,
  pasteLast,
  microphones,
  microphoneId,
  onSelectMicrophone,
  language,
  autoPasteEnabled,
  onSelectLanguage,
  onToggleAutoPaste,
}: {
  ready: boolean;
  recording: boolean;
  busy: boolean;
  rewriting: boolean;
  recordingCommand: boolean;
  recordingKindRef: MutableRefObject<"dictation" | "command" | null>;
  startRecording: () => Promise<void>;
  stop: () => Promise<void>;
  stopCommand: () => Promise<void>;
  historyCount: number;
  accessibilityGranted: boolean;
  pasteLast: () => Promise<void>;
  microphones: ReadonlyArray<{ deviceId: string; label: string }>;
  microphoneId: string;
  onSelectMicrophone: (microphoneId: string) => void;
  language: string;
  autoPasteEnabled: boolean;
  onSelectLanguage: (language: TrayLanguage) => void;
  onToggleAutoPaste: (enabled: boolean) => void;
}) {
  // Menu-bar entries "start" and "stop" run the same code path as the global shortcut.
  const pastingRef = useRef(false);
  const trayActionRef = useRef<(action: TrayAction) => void>(() => undefined);
  const trayMicrophoneSelectRef = useRef<(id: unknown) => void>(() => undefined);
  const trayLanguageSelectRef = useRef<(language: unknown) => void>(() => undefined);
  const trayAutoPasteToggleRef = useRef<(enabled: unknown) => void>(() => undefined);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ action?: unknown }>(TRAY_ACTION_EVENT, (event) => {
        const action = event.payload?.action;
        if (isTrayAction(action)) trayActionRef.current(action);
      }),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ microphoneId?: unknown }>(TRAY_SELECT_MICROPHONE_EVENT, (event) => {
        trayMicrophoneSelectRef.current(event.payload?.microphoneId);
      }),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ language?: unknown }>(TRAY_SELECT_LANGUAGE_EVENT, (event) => {
        trayLanguageSelectRef.current(event.payload?.language);
      }),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ enabled?: unknown }>(TRAY_TOGGLE_AUTO_PASTE_EVENT, (event) => {
        trayAutoPasteToggleRef.current(event.payload?.enabled);
      }),
    );
  }, []);
  // Mirror the activity in the menu-bar icon. A failure must never disturb the dictation path.
  const trayState = trayStateFor({ recording, busy, rewriting, commandBusy: recordingCommand });
  useEffect(() => {
    void invoke("set_tray_state", { state: trayState }).catch((error) => {
      void invoke("log_diagnostic", {
        message: `[tray] icon update failed: ${String(error).slice(0, 200)}`,
      }).catch(() => undefined);
    });
  }, [trayState]);
  // The menu entry "Letztes Diktat einfügen" needs a history entry and the Accessibility permission.
  const pasteLastOk = pasteLastEnabled(historyCount, accessibilityGranted);
  useEffect(() => {
    void invoke("set_tray_paste_last_enabled", { enabled: pasteLastOk }).catch(() => undefined);
  }, [pasteLastOk]);
  // Sync local input devices and active microphone to the "Mikrofon" submenu; disabled while busy.
  const microphoneSwitchOk = trayMicrophoneSwitchEnabled({ recording, busy, recordingCommand });
  useEffect(() => {
    const payload = buildTrayMicrophonePayload(microphones, microphoneId, microphoneSwitchOk);
    void invoke("set_tray_microphones", payload).catch((error) => {
      void invoke("log_diagnostic", {
        message: `[tray] microphone menu update failed: ${String(error).slice(0, 200)}`,
      }).catch(() => undefined);
    });
  }, [microphones, microphoneId, microphoneSwitchOk]);
  // Sync language submenu and auto-paste check item; disabled while busy or without Accessibility.
  const quickSettingsPayload = buildTrayQuickSettingsPayload({
    language,
    autoPasteEnabled,
    idle: trayState === "idle",
    accessibilityGranted,
  });
  useEffect(() => {
    void invoke("set_tray_quick_settings", quickSettingsPayload).catch((error) => {
      void invoke("log_diagnostic", {
        message: `[tray] quick settings update failed: ${String(error).slice(0, 200)}`,
      }).catch(() => undefined);
    });
  }, [
    quickSettingsPayload.language,
    quickSettingsPayload.autoPasteEnabled,
    quickSettingsPayload.languageEnabled,
    quickSettingsPayload.autoPasteToggleEnabled,
  ]);
  trayActionRef.current = (action) => {
    const route = trayRoute(action, recordingKindRef.current, ready, busy || rewriting);
    if (route === "ignore") return;
    if (route === "paste-last") {
      // Ignore repeated clicks while a paste runs, so one entry is never pasted twice in a row.
      if (pastingRef.current) return;
      pastingRef.current = true;
      void pasteLast().finally(() => {
        pastingRef.current = false;
      });
    } else if (route === "start-dictation") void startRecording();
    else if (route === "stop-command") void stopCommand();
    else void stop();
  };
  trayMicrophoneSelectRef.current = (selected) => {
    const nextId = resolveTrayMicrophoneSelection(selected, microphones, microphoneSwitchOk);
    if (nextId !== null) onSelectMicrophone(nextId);
  };
  trayLanguageSelectRef.current = (selected) => {
    const nextLanguage = resolveTrayLanguageSelection(
      selected,
      quickSettingsPayload.languageEnabled,
    );
    if (nextLanguage !== null) onSelectLanguage(nextLanguage);
  };
  trayAutoPasteToggleRef.current = (enabled) => {
    const nextEnabled = resolveTrayAutoPasteToggle(
      enabled,
      quickSettingsPayload.autoPasteToggleEnabled,
    );
    if (nextEnabled !== null) onToggleAutoPaste(nextEnabled);
  };
}
