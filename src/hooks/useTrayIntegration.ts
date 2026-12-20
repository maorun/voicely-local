import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, type MutableRefObject } from "react";
import { disposeWhenUnmounted } from "../events";
import {
  isTrayAction,
  pasteLastEnabled,
  TRAY_ACTION_EVENT,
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
}) {
  // Menu-bar entries "start" and "stop" run the same code path as the global shortcut.
  const pastingRef = useRef(false);
  const trayActionRef = useRef<(action: TrayAction) => void>(() => undefined);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ action?: unknown }>(TRAY_ACTION_EVENT, (event) => {
        const action = event.payload?.action;
        if (isTrayAction(action)) trayActionRef.current(action);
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
}
