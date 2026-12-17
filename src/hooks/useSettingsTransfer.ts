import { invoke } from "@tauri-apps/api/core";
import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Settings } from "../settings";
import { applyImportedSettings, buildSettingsExport } from "../settingsTransfer";
import type { ShortcutState } from "../shortcuts";
import type { useShortcutRegistrations } from "./useShortcutRegistrations";

/** Exports the settings to a file and imports them back. Rust opens the file dialogs and the WebView never picks a path. */
export function useSettingsTransfer({
  settings,
  setSettings,
  registrations,
  shortcutActionRef,
  commandShortcutActionRef,
  setStatus,
  busyRecording,
}: {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  registrations: ReturnType<typeof useShortcutRegistrations>;
  shortcutActionRef: MutableRefObject<(state: ShortcutState) => void>;
  commandShortcutActionRef: MutableRefObject<(state: ShortcutState) => void>;
  setStatus: (message: string) => void;
  /** True while a dictation or a voice-command recording runs. */
  busyRecording: boolean;
}) {
  // The file dialog is asynchronous, so the import reads the settings that are current after the dialog.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const busyRecordingRef = useRef(busyRecording);
  busyRecordingRef.current = busyRecording;
  const [transferMessage, setTransferMessage] = useState("");
  const [transferring, setTransferring] = useState(false);
  const transferringRef = useRef(false);

  async function run(task: () => Promise<string>) {
    if (transferringRef.current) return;
    transferringRef.current = true;
    setTransferring(true);
    try {
      const message = await task();
      if (message) {
        setTransferMessage(message);
        setStatus(message);
      }
    } catch (error) {
      const message = `Einstellungen: ${String(error)}`;
      setTransferMessage(message);
      setStatus(message);
    } finally {
      transferringRef.current = false;
      setTransferring(false);
    }
  }

  const exportSettings = () =>
    run(async () => {
      const saved = await invoke<boolean>("export_settings_file", {
        content: buildSettingsExport(settings),
      });
      return saved ? "Einstellungen exportiert." : "";
    });

  const importSettings = () =>
    run(async () => {
      if (busyRecordingRef.current) return "Import ist während einer Aufnahme nicht möglich.";
      const content = await invoke<string | null>("import_settings_file");
      if (content === null) return "";
      // The user can start a recording while the dialog is open, so the guard runs again.
      if (busyRecordingRef.current) return "Import ist während einer Aufnahme nicht möglich.";
      const outcome = await applyImportedSettings(content, {
        current: {
          shortcut: settingsRef.current.shortcut,
          commandShortcut: settingsRef.current.commandShortcut,
        },
        dictation: registrations.shortcutRegistration,
        command: registrations.commandShortcutRegistration,
        dictationHandler: (event) => shortcutActionRef.current(event.state),
        commandHandler: (event) => commandShortcutActionRef.current(event.state),
      });
      registrations.setShortcut(registrations.shortcutRegistration.active !== null);
      registrations.setCommandShortcut(registrations.commandShortcutRegistration.active !== null);
      if (outcome.applied) setSettings((current) => ({ ...current, ...outcome.settings }));
      return outcome.message;
    });

  return {
    transferMessage,
    transferring,
    importBlocked: busyRecording,
    exportSettings,
    importSettings,
  };
}
