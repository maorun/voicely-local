import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { recordWav } from "../audio";
import { pruneStalePasteTarget } from "../pasteTarget";
import type { Settings } from "../settings";
import { acceleratorFromKeyboardEvent, type ShortcutState } from "../shortcuts";
import { runPasteLastCommand } from "../trayState";
import { commandRequest } from "../vocabulary";
import type { Toast } from "./useToast";
import type { useDictation } from "./useDictation";
import type { useShortcutRegistrations } from "./useShortcutRegistrations";

type TranscriptionResponse = { text: string; language: string };
type VoiceCommandResult =
  | { kind: "openedApp"; message: string }
  | { kind: "pasteLast" }
  | { kind: "setAutoPaste"; enabled: boolean }
  | { kind: "clearEditor" };

/** Owns the voice command recording, the command shortcut editor and the custom app commands. */
export function useVoiceCommands({
  settings,
  update,
  setStatus,
  setToast,
  microphonePermission,
  accessibilityGranted,
  history,
  recordingCommand,
  setRecordingCommand,
  dictation,
  registrations,
  commandShortcutActionRef,
}: {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  setStatus: (message: string) => void;
  setToast: (toast: Toast) => void;
  microphonePermission: PermissionState | "unsupported";
  accessibilityGranted: boolean;
  history: ReadonlyArray<{ text: string }>;
  recordingCommand: boolean;
  setRecordingCommand: Dispatch<SetStateAction<boolean>>;
  dictation: Pick<
    ReturnType<typeof useDictation>,
    | "recordingKindRef"
    | "pendingStopRef"
    | "silenceStartedAtRef"
    | "stopRef"
    | "setRecording"
    | "pasteHistoryText"
    | "setText"
    | "setRaw"
    | "setSelection"
  >;
  registrations: ReturnType<typeof useShortcutRegistrations>;
  commandShortcutActionRef: MutableRefObject<(state: ShortcutState) => void>;
}) {
  const {
    recordingKindRef,
    pendingStopRef,
    silenceStartedAtRef,
    stopRef,
    setRecording,
    pasteHistoryText,
    setText,
    setRaw,
    setSelection,
  } = dictation;
  const { setCommandShortcut, commandShortcutRegistration } = registrations;
  const [capturingCommandShortcut, setCapturingCommandShortcut] = useState(false);
  const [commandShortcutDraft, setCommandShortcutDraft] = useState(settings.commandShortcut);
  const [commandShortcutMessage, setCommandShortcutMessage] = useState("");
  const [commandEditIndex, setCommandEditIndex] = useState<number | null>(null);
  const [commandEditDraft, setCommandEditDraft] = useState({ phrase: "", appPath: "" });
  const commandPushHeldRef = useRef(false);
  const historyRef = useRef(history);
  const accessibilityGrantedRef = useRef(accessibilityGranted);
  const pasteHistoryTextRef = useRef(pasteHistoryText);
  const updateRef = useRef(update);
  const setTextRef = useRef(setText);
  const setRawRef = useRef(setRaw);
  const setSelectionRef = useRef(setSelection);
  historyRef.current = history;
  accessibilityGrantedRef.current = accessibilityGranted;
  pasteHistoryTextRef.current = pasteHistoryText;
  updateRef.current = update;
  setTextRef.current = setText;
  setRawRef.current = setRaw;
  setSelectionRef.current = setSelection;
  // An import changes the saved shortcut, so the draft follows it.
  useEffect(() => setCommandShortcutDraft(settings.commandShortcut), [settings.commandShortcut]);
  const stopCommand = useCallback(async () => {
    const recorder = stopRef.current;
    if (recordingKindRef.current !== "command") return;
    if (!recorder) {
      pendingStopRef.current = "command";
      return;
    }
    stopRef.current = null;
    recordingKindRef.current = null;
    pendingStopRef.current = null;
    silenceStartedAtRef.current = null;
    try {
      setRecordingCommand(true);
      setStatus("Sprachbefehl wird transkribiert …");
      const { wavBase64, sampleCount, speechDetected } = await recorder.finish();
      if (sampleCount < 4_800) {
        setStatus("Die Aufnahme war zu kurz. Versuche es erneut mit einem längeren Befehl.");
        setRecordingCommand(false);
        return;
      }
      // Whisper invents text for pure silence, so a silent recording must never reach the command parser.
      if (!speechDetected) {
        setStatus("Keine Sprache erkannt — es wurde kein Befehl ausgeführt.");
        setRecordingCommand(false);
        return;
      }
      // Voice commands match fixed command words, so this request sends no vocabulary prompt.
      const transcription = await invoke<TranscriptionResponse>("transcribe_local", {
        request: commandRequest(wavBase64, settings.language),
      });
      const output = transcription.text;
      setStatus("Führe Befehl aus …");
      const result = await invoke<VoiceCommandResult>("execute_voice_command", {
        command: output,
        customApps: settings.customAppCommands,
      });
      if (result.kind === "pasteLast") {
        const outcome = await runPasteLastCommand(
          historyRef.current,
          accessibilityGrantedRef.current,
          pasteHistoryTextRef.current,
        );
        if (outcome.status === "blocked") {
          setStatus(outcome.message);
        } else if (outcome.status === "pasted") {
          setToast({ title: "Befehl ausgeführt", subtitle: output });
        }
      } else if (result.kind === "setAutoPaste") {
        if (result.enabled && !accessibilityGrantedRef.current) {
          setStatus(
            "Auto-Paste benötigt Bedienungshilfen — bitte erlaube Voicely den Zugriff in den Systemeinstellungen.",
          );
        } else {
          updateRef.current("autoPasteEnabled", result.enabled);
          setStatus(result.enabled ? "Auto-Paste aktiviert." : "Auto-Paste deaktiviert.");
          setToast({ title: "Befehl ausgeführt", subtitle: output });
        }
      } else if (result.kind === "clearEditor") {
        setTextRef.current("");
        setRawRef.current("");
        setSelectionRef.current(null);
        setStatus("Editor geleert.");
        setToast({ title: "Befehl ausgeführt", subtitle: output });
      } else {
        setStatus(result.message);
        setToast({ title: "Befehl ausgeführt", subtitle: output });
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setRecordingCommand(false);
    }
  }, [settings.customAppCommands, settings.language]);

  const startCommandRecording = useCallback(async () => {
    if (stopRef.current || recordingKindRef.current || recordingCommand) return;
    if (microphonePermission === "denied") {
      setStatus("Bitte erlaube Voicely den Mikrofonzugriff in den Systemeinstellungen.");
      return;
    }
    recordingKindRef.current = "command";
    pendingStopRef.current = null;
    try {
      silenceStartedAtRef.current = null;
      stopRef.current = await recordWav(
        setRecording,
        (level) => {
          if (
            settings.commandMode !== "toggle" ||
            !stopRef.current ||
            recordingKindRef.current !== "command"
          )
            return;
          if (level > 0.025) {
            silenceStartedAtRef.current = null;
            return;
          }
          if (silenceStartedAtRef.current === null) {
            silenceStartedAtRef.current = Date.now();
            return;
          }
          if (Date.now() - silenceStartedAtRef.current >= 3000) {
            void stopCommand();
          }
        },
        settings.microphoneId,
        settings.audioProcessing,
      );
      if (pendingStopRef.current === "command") {
        pendingStopRef.current = null;
        await stopCommand();
        return;
      }
      setStatus("Sprachbefehl wird erkannt …");
    } catch {
      if (recordingKindRef.current === "command") {
        stopRef.current = null;
        recordingKindRef.current = null;
        pendingStopRef.current = null;
      }
      setStatus("Mikrofonzugriff wurde nicht erteilt.");
    }
  }, [
    microphonePermission,
    settings.microphoneId,
    settings.audioProcessing,
    settings.commandMode,
    recordingCommand,
    stopCommand,
  ]);

  commandShortcutActionRef.current = (state) => {
    if (settings.commandMode === "pushToTalk") {
      if (state === "Pressed") {
        commandPushHeldRef.current = true;
        void startCommandRecording().then(() => {
          if (!commandPushHeldRef.current) void stopCommand();
        });
      } else {
        commandPushHeldRef.current = false;
        void stopCommand();
      }
    } else if (state === "Pressed") {
      if (recordingKindRef.current === "command") void stopCommand();
      else void startCommandRecording();
    }
  };
  async function saveCommandShortcut() {
    const next = commandShortcutDraft.trim();
    if (!next) {
      setCommandShortcutMessage("Bitte zuerst eine Tastenkombination drücken.");
      return;
    }
    setCommandShortcutMessage(`Prüfe und aktiviere ${next} …`);
    try {
      await commandShortcutRegistration.set(next, (event) =>
        commandShortcutActionRef.current(event.state),
      );
      update("commandShortcut", next);
      setCommandShortcut(true);
      setCommandShortcutMessage(`✓ ${next} ist verfügbar und wurde aktiviert.`);
      setStatus(`Sprachbefehl-Shortcut gespeichert und aktiv: ${next}`);
    } catch (error) {
      setCommandShortcut(commandShortcutRegistration.active !== null);
      setCommandShortcutMessage(
        `✕ ${next} konnte nicht registriert werden. Die Kombination ist ungültig oder bereits von macOS bzw. einer anderen App belegt.`,
      );
      setStatus(`Sprachbefehl-Shortcut konnte nicht aktiviert werden: ${String(error)}`);
    }
  }

  function captureCommandShortcut(event: KeyboardEvent<HTMLInputElement>) {
    event.preventDefault();
    if (event.key === "Escape") {
      setCapturingCommandShortcut(false);
      setCommandShortcutDraft(settings.commandShortcut);
      return;
    }
    const accelerator = acceleratorFromKeyboardEvent(event);
    if (!accelerator) return;
    setCommandShortcutDraft(accelerator);
    setCapturingCommandShortcut(false);
    setCommandShortcutMessage(
      `Ausgewählt: ${accelerator}. Mit „Speichern" wird die Verfügbarkeit geprüft.`,
    );
    setStatus(`Sprachbefehl-Shortcut ausgewählt: ${accelerator}.`);
  }

  function addCustomCommand() {
    const phrase = commandEditDraft.phrase.trim();
    const appPath = commandEditDraft.appPath.trim();
    if (!phrase || !appPath) {
      setStatus("Phrase und App-Pfad sind erforderlich.");
      return;
    }
    if (commandEditIndex !== null) {
      const updated = [...settings.customAppCommands];
      updated[commandEditIndex] = { phrase, appPath };
      update("customAppCommands", updated);
      update("pasteTargetAppPath", pruneStalePasteTarget(settings.pasteTargetAppPath, updated));
      setStatus(`App-Befehl aktualisiert: ${phrase}`);
    } else {
      update("customAppCommands", [...settings.customAppCommands, { phrase, appPath }]);
      setStatus(`App-Befehl hinzugefügt: ${phrase}`);
    }
    setCommandEditDraft({ phrase: "", appPath: "" });
    setCommandEditIndex(null);
  }

  function deleteCustomCommand(index: number) {
    const remaining = settings.customAppCommands.filter((_, i) => i !== index);
    update("customAppCommands", remaining);
    update("pasteTargetAppPath", pruneStalePasteTarget(settings.pasteTargetAppPath, remaining));
    setStatus("App-Befehl gelöscht.");
  }
  return {
    stopCommand,
    capturingCommandShortcut,
    setCapturingCommandShortcut,
    commandShortcutDraft,
    setCommandShortcutDraft,
    commandShortcutMessage,
    commandEditIndex,
    setCommandEditIndex,
    commandEditDraft,
    setCommandEditDraft,
    saveCommandShortcut,
    captureCommandShortcut,
    addCustomCommand,
    deleteCustomCommand,
  };
}
