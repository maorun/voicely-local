import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, type MutableRefObject } from "react";
import { disposeWhenUnmounted } from "../events";
import {
  buildTrayMicrophonePayload,
  isTrayAction,
  pasteLastEnabled,
  resolveTrayMicrophoneSelection,
  TRAY_ACTION_EVENT,
  TRAY_SELECT_MICROPHONE_EVENT,
  trayMicrophoneSwitchEnabled,
  trayRoute,
  trayStateFor,
  type TrayAction,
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
}) {
  // Menu-bar entries "start" and "stop" run the same code path as the global shortcut.
  const pastingRef = useRef(false);
  const trayActionRef = useRef<(action: TrayAction) => void>(() => undefined);
  const trayMicrophoneSelectRef = useRef<(id: unknown) => void>(() => undefined);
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
  // Mirror the activity in the menu-bar icon. A failure must never disturb the dictation path.
  useEffect(() => {
    void invoke("set_tray_state", {
      state: trayStateFor({ recording, busy, rewriting, commandBusy: recordingCommand }),
    }).catch((error) => {
      void invoke("log_diagnostic", {
        message: `[tray] icon update failed: ${String(error).slice(0, 200)}`,
      }).catch(() => undefined);
    });
  }, [recording, recordingCommand, busy, rewriting]);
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
}
