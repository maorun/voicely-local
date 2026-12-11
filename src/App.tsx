import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { clear as clearClipboard, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { isRegistered, register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  openCapture,
  PRE_ROLL_SAMPLES,
  recordWav,
  type AudioProcessing,
  type Capture,
  type Recording,
} from "./audio";
import { createClipboardPaster } from "./clipboard";
import { polishTranscript, type ProcessingLevel } from "./text";
import { applyProfile, lookupProfile, sanitizeProfiles, type AppProfile } from "./appProfiles";
import AppProfilesSettings from "./AppProfilesSettings";
import {
  addTerm,
  commandRequest,
  dictationRequest,
  normalizeTerms,
  removeTerm,
  suggestionsFor,
  WHISPER_PROMPT_MAX_CHARS,
} from "./vocabulary";
import DictionaryEditor from "./DictionaryEditor";
import Onboarding from "./Onboarding";
import VoiceCommandsSettings from "./VoiceCommandsSettings";
import {
  acceleratorFromKeyboardEvent,
  canonicalShortcut,
  ShortcutRegistration,
  type GlobalShortcutApi,
  type ShortcutState,
} from "./shortcuts";
import { cancelTarget, DictationRun, isCancelKey, rewriteOutcome } from "./cancelDictation";
import {
  addHistoryEntry,
  applyRetention,
  clearHistory,
  loadHistory,
  normalizeRetention,
  removeHistoryEntry,
  saveHistory,
  type DictationEntry,
} from "./history";
import { disposeWhenUnmounted } from "./events";
import { whisperActionPresentation, type WhisperAction } from "./whisperModels";
import { benchmarkLines, type BenchmarkReport } from "./benchmark";
import {
  applyLearnedRules,
  CorrectionRetainer,
  DEFAULT_MEMORY_URL,
  memoryConfig,
  type CorrectionBaseline,
  type LearnedRule,
  type MemoryUrlCheck,
} from "./correctionMemory";
import { isTrayAction, TRAY_ACTION_EVENT, trayRoute, trayStateFor } from "./trayState";
import {
  DICTATION_PHASE_EVENT,
  type DictationPhase,
  type DictationPhaseEvent,
} from "./dictationPhase";

/** Tells the floating overlay whether the app records or processes the recording locally. */
function emitDictationPhase(phase: DictationPhase) {
  const payload: DictationPhaseEvent = { phase };
  void emit(DICTATION_PHASE_EVENT, payload);
}

type RecordingMode = "toggle" | "pushToTalk";
type SilenceSeconds = 0 | 10 | 12 | 15 | 20;
type TranslationLanguage = "en" | "de" | "fr" | "es";
type CustomAppCommand = { phrase: string; appPath: string };
type TranscriptionResponse = { text: string; language: string };
type Settings = {
  language: string;
  tone: "neutral" | "professional" | "casual";
  processing: ProcessingLevel;
  dictionary: string;
  shortcut: string;
  recordingMode: RecordingMode;
  commandShortcut: string;
  commandMode: RecordingMode;
  customAppCommands: CustomAppCommand[];
  silenceSeconds: SilenceSeconds;
  microphoneId: string;
  audioProcessing: AudioProcessing;
  translationLanguage: TranslationLanguage;
  wifiOnlyDownloads: boolean;
  autoPasteEnabled: boolean;
  correctionMemoryEnabled: boolean;
  correctionMemoryUrl: string;
  preRollEnabled: boolean;
  appProfiles: AppProfile[];
  historyMaxEntries: number;
  historyMaxAgeDays: number;
  whisperVocabulary: string[];
};
type EngineStatus = { ready: boolean; message: string };
type TextModel = {
  id: string;
  name: string;
  description: string;
  sizeMb: number;
  installed: boolean;
  active: boolean;
  installedBytes: number;
  partialBytes: number;
};
type RewriteToken = { requestId: string; token: string };
type DownloadProgress = { modelId: string; downloadedBytes: number; totalBytes?: number };
type SystemStatus = {
  whisperReady: boolean;
  whisperWorkerReady: boolean;
  llmWorkerReady: boolean;
  activeModelReady: boolean;
  accessibilityGranted: boolean;
};
type NativeShortcutEvent = { shortcut: string; state: ShortcutState };
const defaults: Settings = {
  language: "de",
  tone: "neutral",
  processing: "standard",
  dictionary: "",
  shortcut: "CommandOrControl+Shift+Space",
  recordingMode: "toggle",
  commandShortcut: "CommandOrControl+Alt+Shift+Space",
  commandMode: "pushToTalk",
  customAppCommands: [],
  silenceSeconds: 12,
  microphoneId: "default",
  audioProcessing: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
  translationLanguage: "de",
  wifiOnlyDownloads: true,
  autoPasteEnabled: true,
  correctionMemoryEnabled: false,
  correctionMemoryUrl: DEFAULT_MEMORY_URL,
  preRollEnabled: false,
  appProfiles: [],
  historyMaxEntries: 100,
  historyMaxAgeDays: 0,
  whisperVocabulary: [],
};

const pasteWithClipboardRestore = createClipboardPaster({
  readText,
  writeText,
  clear: clearClipboard,
});

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => {
    const loaded = { ...defaults, ...JSON.parse(localStorage.getItem("voicely-settings") || "{}") };
    // One-time migration: auto-paste changed from opt-in to opt-out by default.
    // Existing local installs already have an explicit `false` persisted, so a
    // plain default change wouldn't affect them without this forced override.
    if (localStorage.getItem("voicely-autopaste-default-v2") !== "applied") {
      loaded.autoPasteEnabled = true;
      localStorage.setItem("voicely-autopaste-default-v2", "applied");
    }
    loaded.appProfiles = sanitizeProfiles(loaded.appProfiles);
    loaded.whisperVocabulary = normalizeTerms(loaded.whisperVocabulary);
    return loaded;
  });
  const [raw, setRaw] = useState("");
  const [text, setText] = useState("");
  const [history, setHistory] = useState<DictationEntry[]>(() =>
    loadHistory(
      normalizeRetention({
        maxEntries: settings.historyMaxEntries,
        maxAgeDays: settings.historyMaxAgeDays,
      }),
    ),
  );
  const [historyQuery, setHistoryQuery] = useState("");
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("Integrierte Sprach-Engine wird geprüft …");
  const [shortcut, setShortcut] = useState(false);
  const [diagnosticLog, setDiagnosticLog] = useState("");
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkMessage, setBenchmarkMessage] = useState("");
  const [benchmarkLineList, setBenchmarkLines] = useState<string[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [textModels, setTextModels] = useState<TextModel[]>([]);
  const [modelAction, setModelAction] = useState<string | null>(null);
  const [modelMessage, setModelMessage] = useState("");
  const [downloadProgress, setDownloadProgress] = useState<Record<string, DownloadProgress>>({});
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartMessage, setAutostartMessage] = useState("");
  const [whisperModels, setWhisperModels] = useState<TextModel[]>([]);
  const [whisperAction, setWhisperAction] = useState<WhisperAction>(null);
  const [whisperMessage, setWhisperMessage] = useState("");
  const [toast, setToast] = useState<{ title: string; subtitle: string } | null>(null);
  const [modelWarming, setModelWarming] = useState(false);
  const [capturingShortcut, setCapturingShortcut] = useState(false);
  const [commandDraft, setCommandDraft] = useState({ phrase: "", appPath: "" });
  const [shortcutMessage, setShortcutMessage] = useState("");
  const activationTimeoutRef = useRef<number | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState(settings.shortcut);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [onboarding, setOnboarding] = useState(
    () => localStorage.getItem("voicely-onboarding-completed") !== "true",
  );
  const [microphonePermission, setMicrophonePermission] = useState<PermissionState | "unsupported">(
    "prompt",
  );
  const [commandShortcut, setCommandShortcut] = useState(false);
  const [recordingCommand, setRecordingCommand] = useState(false);
  const [capturingCommandShortcut, setCapturingCommandShortcut] = useState(false);
  const [commandShortcutDraft, setCommandShortcutDraft] = useState(settings.commandShortcut);
  const [commandShortcutMessage, setCommandShortcutMessage] = useState("");
  const [commandEditIndex, setCommandEditIndex] = useState<number | null>(null);
  const [commandEditDraft, setCommandEditDraft] = useState({ phrase: "", appPath: "" });
  const [appVersion, setAppVersion] = useState("");
  const [memoryMessage, setMemoryMessage] = useState("");
  const [vocabularyInput, setVocabularyInput] = useState("");
  const [vocabularySuggestions, setVocabularySuggestions] = useState<string[]>([]);
  const [vocabularyMessage, setVocabularyMessage] = useState("");
  const [vocabularyLoading, setVocabularyLoading] = useState(false);
  const [memoryUrlCheck, setMemoryUrlCheck] = useState<MemoryUrlCheck | null>(null);
  const textRef = useRef("");
  textRef.current = text;
  // Profile of the app that was frontmost when the current dictation started. Memory only, never persisted.
  const sessionProfileRef = useRef<Promise<AppProfile | null> | null>(null);
  const retainerRef = useRef<CorrectionRetainer | null>(null);
  // Failures stay silent in the dictation path; the diagnostic log contains no dictated text.
  if (!retainerRef.current)
    retainerRef.current = new CorrectionRetainer(
      (memory, pair) => invoke<boolean>("retain_correction_memory", { memory, ...pair }),
      (error) => {
        void invoke("log_diagnostic", {
          message: `[memory] retain failed: ${String(error).slice(0, 200)}`,
        });
      },
    );
  const retainer = retainerRef.current;
  // The native command is the only authority for the loopback rule. Until it confirms the current value, no request is sent.
  useEffect(() => {
    let cancelled = false;
    const url = settings.correctionMemoryUrl;
    void invoke<string>("validate_correction_memory_url", { url })
      .then((normalized) => {
        if (!cancelled) setMemoryUrlCheck({ url, normalized, error: "" });
      })
      .catch((error) => {
        if (!cancelled) setMemoryUrlCheck({ url, normalized: null, error: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [settings.correctionMemoryUrl]);
  const activeMemory = useMemo(
    () =>
      memoryConfig(settings.correctionMemoryEnabled, memoryUrlCheck, settings.correctionMemoryUrl),
    [settings.correctionMemoryEnabled, memoryUrlCheck, settings.correctionMemoryUrl],
  );
  const memoryUrlError =
    memoryUrlCheck?.url === settings.correctionMemoryUrl ? memoryUrlCheck.error : "";
  function retainCorrection(current: string) {
    void retainer.retain(activeMemory, current);
  }
  // Track a baseline only while the memory is active, so an edit made with the option off is never sent later.
  function setCorrectionBaseline(baseline: CorrectionBaseline | null) {
    retainer.setBaseline(activeMemory ? baseline : null);
  }
  useEffect(() => {
    if (!activeMemory) retainer.setBaseline(null);
  }, [activeMemory]);
  const recordingKindRef = useRef<"dictation" | "command" | null>(null);
  const pendingStopRef = useRef<"dictation" | "command" | null>(null);
  const generatedWordsRef = useRef(0);
  const stopRef = useRef<Recording | null>(null);
  const preRollRef = useRef<Capture | null>(null);
  const silenceStartedAtRef = useRef<number | null>(null);
  const autoStoppingRef = useRef(false);
  const pushHeldRef = useRef(false);
  const commandPushHeldRef = useRef(false);
  const rewriteRequestRef = useRef<string | null>(null);
  const cancelRef = useRef<() => void>(() => undefined);
  const dictationRunRef = useRef<DictationRun | null>(null);
  const rewriteCancelledRef = useRef(false);
  const shortcutActionRef = useRef<(state: "Pressed" | "Released") => void>(() => undefined);
  const commandShortcutActionRef = useRef<(state: "Pressed" | "Released") => void>(() => undefined);
  useEffect(() => {
    void getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion("unbekannt"));
  }, []);
  useEffect(() => localStorage.setItem("voicely-settings", JSON.stringify(settings)), [settings]);
  // Apply the retention limits when the user changes them, and keep the latest limits for the dictation callbacks.
  const retention = normalizeRetention({
    maxEntries: settings.historyMaxEntries,
    maxAgeDays: settings.historyMaxAgeDays,
  });
  const retentionRef = useRef(retention);
  retentionRef.current = retention;
  const [retentionDraft, setRetentionDraft] = useState({
    entries: String(retention.maxEntries),
    days: String(retention.maxAgeDays),
  });
  // Commit the typed limits on blur, so a partial number such as "1" of "10" deletes no entry.
  function commitRetentionDraft() {
    // An empty or non-numeric field keeps the previous value.
    const draftNumber = (draft: string, previous: number) => {
      const value = Number(draft);
      return draft.trim() === "" || !Number.isFinite(value) ? previous : value;
    };
    const next = normalizeRetention({
      maxEntries: draftNumber(retentionDraft.entries, retention.maxEntries),
      maxAgeDays: draftNumber(retentionDraft.days, retention.maxAgeDays),
    });
    const deleted = history.length - applyRetention(history, next).length;
    if (
      deleted > 0 &&
      !confirm(
        `Mit diesen Limits löscht Voicely ${deleted} gespeicherte${deleted === 1 ? "s Diktat" : " Diktate"} unwiderruflich. Fortfahren?`,
      )
    ) {
      setRetentionDraft({
        entries: String(retention.maxEntries),
        days: String(retention.maxAgeDays),
      });
      return;
    }
    setSettings((current) => ({
      ...current,
      historyMaxEntries: next.maxEntries,
      historyMaxAgeDays: next.maxAgeDays,
    }));
    setRetentionDraft({ entries: String(next.maxEntries), days: String(next.maxAgeDays) });
  }
  // Skip the save for the loaded list, so an unreadable stored value stays untouched until the first change.
  const initialHistoryRef = useRef(history);
  // Apply the limits and save the history after each change. The state updaters stay free of side effects.
  useEffect(() => {
    const kept = applyRetention(history, retention);
    if (kept.length !== history.length) {
      setHistory(kept);
      return;
    }
    if (history !== initialHistoryRef.current) saveHistory(history);
  }, [history, retention.maxEntries, retention.maxAgeDays]);
  useEffect(() => {
    if (!navigator.permissions) {
      setMicrophonePermission("unsupported");
      return;
    }
    void navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((permission) => {
        setMicrophonePermission(permission.state);
        permission.onchange = () => setMicrophonePermission(permission.state);
      })
      .catch(() => setMicrophonePermission("unsupported"));
  }, []);
  useEffect(() => {
    const refresh = async () => {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "audioinput",
      );
      setMicrophones(devices);
      if (
        settings.microphoneId !== "default" &&
        !devices.some((device) => device.deviceId === settings.microphoneId)
      )
        setSettings((current) => ({ ...current, microphoneId: "default" }));
    };
    void refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh);
  }, [settings.microphoneId]);
  useEffect(() => {
    invoke<EngineStatus>("initialize_local_engine")
      .then((result) => {
        setReady(result.ready);
        setStatus(result.message);
      })
      .catch((error) => setStatus(`Engine konnte nicht geladen werden: ${String(error)}`));
    invoke<SystemStatus>("get_system_status").then(setSystemStatus);
    invoke<TextModel[]>("list_text_models")
      .then(setTextModels)
      .catch((error) => setModelMessage(String(error)));
    invoke<TextModel[]>("list_whisper_models")
      .then(setWhisperModels)
      .catch((error) => setWhisperMessage(String(error)));
    setModelWarming(true);
    void invoke<boolean>("warm_up_text_model")
      .then((warmed) => {
        if (warmed)
          setToast({
            title: "Lokales Schreibmodell ist bereit",
            subtitle: "Kürzen, Übersetzen und Co. starten jetzt sofort.",
          });
      })
      .catch(() => undefined)
      .finally(() => setModelWarming(false));
  }, []);
  useEffect(() => {
    void isAutostartEnabled()
      .then(setAutostartEnabled)
      .catch(() => setAutostartMessage("Autostart ist auf diesem System nicht verfügbar."));
  }, []);
  useEffect(() => {
    const refresh = () => void refreshSystemStatus();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<RewriteToken>("rewrite-token", (event) => {
        if (event.payload.requestId === rewriteRequestRef.current) {
          const words = event.payload.token.trim().split(/\s+/).filter(Boolean).length;
          generatedWordsRef.current += words;
          setStatus(`Schreibe lokal … ${generatedWordsRef.current} Wörter`);
          setText((current) => current + event.payload.token);
        }
      }),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<DownloadProgress>("model-download-progress", (event) =>
        setDownloadProgress((current) => ({ ...current, [event.payload.modelId]: event.payload })),
      ),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ modelId: string; phase: string; message: string }>(
        "model-activation-status",
        (event) => {
          setModelMessage(event.payload.message);
          if (event.payload.phase === "activated" || event.payload.phase === "error") {
            if (activationTimeoutRef.current) {
              window.clearTimeout(activationTimeoutRef.current);
              activationTimeoutRef.current = null;
            }
          }
        },
      ),
    );
  }, []);
  const shortcutApi: GlobalShortcutApi = {
    isRegistered,
    register: (accelerator) => register(accelerator, () => undefined),
    unregister,
  };
  const shortcutRegistrationRef = useRef<ShortcutRegistration | null>(null);
  const commandShortcutRegistrationRef = useRef<ShortcutRegistration | null>(null);
  if (!shortcutRegistrationRef.current)
    shortcutRegistrationRef.current = new ShortcutRegistration(shortcutApi);
  if (!commandShortcutRegistrationRef.current)
    commandShortcutRegistrationRef.current = new ShortcutRegistration(shortcutApi);
  const shortcutRegistration = shortcutRegistrationRef.current;
  const commandShortcutRegistration = commandShortcutRegistrationRef.current;

  useEffect(() => {
    return disposeWhenUnmounted(
      listen<NativeShortcutEvent>("global-shortcut", (event) => {
        const triggered = canonicalShortcut(event.payload.shortcut);
        const recordingShortcut = shortcutRegistration.active;
        const commandShortcut = commandShortcutRegistration.active;
        if (recordingShortcut && triggered === canonicalShortcut(recordingShortcut))
          shortcutActionRef.current(event.payload.state);
        else if (commandShortcut && triggered === canonicalShortcut(commandShortcut))
          commandShortcutActionRef.current(event.payload.state);
      }),
    );
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const savedShortcut = settings.shortcut;
    void shortcutRegistration
      .set(savedShortcut, (event) => shortcutActionRef.current(event.state))
      .then(() => {
        if (cancelled) return;
        setShortcut(true);
        setStatus(`Shortcut aktiv: ${savedShortcut}`);
      })
      .catch((error) => {
        if (!cancelled) {
          setShortcut(false);
          setStatus(`Gespeicherter Shortcut konnte nicht aktiviert werden: ${String(error)}`);
        }
      });
    return () => {
      cancelled = true;
      void shortcutRegistration.clear();
    };
  }, [ready]);

  useEffect(() => {
    if (!ready || !settings.commandShortcut) return;
    let cancelled = false;
    const savedShortcut = settings.commandShortcut;
    void commandShortcutRegistration
      .set(savedShortcut, (event) => commandShortcutActionRef.current(event.state))
      .then(() => {
        if (!cancelled) setCommandShortcut(true);
      })
      .catch(() => {
        if (!cancelled) setCommandShortcut(false);
      });
    return () => {
      cancelled = true;
      void commandShortcutRegistration.clear();
    };
  }, [ready]);

  const stop = useCallback(async () => {
    // Claim the recorder synchronously so repeated silence, release, or toggle events cannot finish and transcribe it twice.
    const recorder = stopRef.current;
    if (recordingKindRef.current !== "dictation") return;
    if (!recorder) {
      pendingStopRef.current = "dictation";
      return;
    }
    stopRef.current = null;
    recordingKindRef.current = null;
    pendingStopRef.current = null;
    silenceStartedAtRef.current = null;
    autoStoppingRef.current = false;
    // The per-app profile chosen at the dictation start replaces tone, processing level and language for this dictation only.
    const profilePromise = sessionProfileRef.current;
    sessionProfileRef.current = null;
    // One run object owns the native requests of this dictation, so Escape can stop all of them.
    const run = new DictationRun((command, requestId) => invoke(command, { requestId }));
    dictationRunRef.current = run;
    retainCorrection(textRef.current);
    // Keep the overlay on screen and switch it to the processing phase: the main window is
    // usually in the background, so the overlay is the only visible proof that local work runs.
    try {
      setBusy(true);
      emitDictationPhase("processing");
      setStatus("Wird vollständig lokal transkribiert …");
      const { wavBase64, sampleCount, recordedSampleCount, speechDetected } =
        await recorder.finish();
      if (run.cancelled) return;
      const effective = applyProfile(settings, await (profilePromise ?? null));
      if (run.cancelled) return;
      // WPM measures recorded microphone audio only (16 kHz mono, pre-roll included), never transcription, rewriting, or paste latency.
      const durationSeconds = sampleCount / 16_000;
      // The silent pre-roll must not turn an accidental tap into a valid recording: check the audio after the start.
      if (recordedSampleCount < 4_800) {
        setStatus("Die Aufnahme war zu kurz oder leer. Bitte sprich etwas länger.");
        setBusy(false);
        return;
      }
      // Whisper invents a sentence for pure silence, so skip the transcription when the recording holds no sound.
      if (!speechDetected) {
        setStatus("Keine Sprache erkannt — es wurde nichts eingefügt.");
        setBusy(false);
        return;
      }
      // Only dictation gets the vocabulary prompt. The voice-command path below sends none, so fixed command words stay unbiased.
      const transcriptionId = run.begin("cancel_local_transcription");
      let transcription: TranscriptionResponse;
      try {
        transcription = await invoke<TranscriptionResponse>("transcribe_local", {
          request: {
            ...dictationRequest(
              wavBase64,
              effective.language,
              settings.dictionary,
              settings.whisperVocabulary,
            ),
            requestId: transcriptionId,
          },
        });
      } finally {
        run.end(transcriptionId);
      }
      if (run.cancelled) return;
      const output = transcription.text;
      const detectedLanguage =
        transcription.language || (effective.language === "auto" ? "de" : effective.language);
      // Start the learned-rule lookup now, so it runs in parallel with the optional correct action. A failure maps to no rules.
      const learnedPromise = activeMemory
        ? invoke<LearnedRule[]>("learned_correction_rules", {
            memory: activeMemory,
            text: output,
          }).catch(() => [] as LearnedRule[])
        : Promise.resolve([] as LearnedRule[]);
      let polished = polishTranscript(
        output,
        effective.tone,
        effective.processing,
        settings.dictionary,
        detectedLanguage,
      );
      if (/\b(?:nein|ich meine|korrektur)\b/iu.test(output)) {
        const correctionId = run.begin("cancel_local_rewrite");
        try {
          const corrected = await invoke<string>("rewrite_local", {
            text: output,
            action: "correct",
            targetLanguage: detectedLanguage,
            requestId: correctionId,
            memory: activeMemory,
          });
          void invoke("log_diagnostic", {
            message: `[correct] applied locally: raw_length=${output.length}, result_length=${corrected.length}`,
          });
          polished = polishTranscript(
            corrected,
            effective.tone,
            effective.processing,
            settings.dictionary,
            detectedLanguage,
          );
        } catch (error) {
          void invoke("log_diagnostic", {
            message: `[correct] failed: ${String(error).slice(0, 500)}`,
          });
        } finally {
          run.end(correctionId);
        }
      }
      // Learned word replacements apply to every dictation. A failed lookup keeps the text unchanged and shows no error.
      polished = applyLearnedRules(polished, await learnedPromise);
      // A cancel keeps the previous editor text and writes no history entry, no baseline and no paste.
      if (!run.commit()) return;
      // After the commit the text changes, so a later Escape has nothing left to cancel.
      dictationRunRef.current = null;
      const entryId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      setCorrectionBaseline({ id: entryId, polished });
      setRaw(output);
      setText(polished);
      setHistory((current) =>
        addHistoryEntry(
          current,
          {
            id: entryId,
            createdAt,
            text: polished,
            raw: output,
            language: detectedLanguage,
            durationSeconds,
          },
          retentionRef.current,
        ),
      );
      // Hide the overlay before the paste step so it cannot take focus from the target app.
      void invoke("hide_dictation_overlay");
      if (settings.autoPasteEnabled && systemStatus?.accessibilityGranted) {
        try {
          setStatus("Fertig — wird automatisch in die aktive App eingefügt …");
          const target = await pasteIntoActiveApp(polished, false);
          setStatus(
            target
              ? `Automatisch in ${target} eingefügt`
              : "Automatisch in die aktive App eingefügt",
          );
        } catch (error) {
          setStatus(
            `Automatisches Einfügen fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      } else {
        setStatus("Fertig — nur auf diesem Gerät verarbeitet");
      }
    } catch (error) {
      setStatus(
        run.cancelled
          ? "Diktat abgebrochen — der Text bleibt unverändert"
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      if (run.cancelled) setStatus("Diktat abgebrochen — der Text bleibt unverändert");
      if (dictationRunRef.current === run) dictationRunRef.current = null;
      setBusy(false);
      void invoke("hide_dictation_overlay");
      emitDictationPhase("idle");
    }
  }, [settings, systemStatus, activeMemory]);
  const cancelRecording = useCallback(async () => {
    const recorder = stopRef.current;
    if (!recorder || recordingKindRef.current !== "dictation") return;
    silenceStartedAtRef.current = null;
    autoStoppingRef.current = false;
    stopRef.current = null;
    recordingKindRef.current = null;
    sessionProfileRef.current = null;
    try {
      await recorder.discard();
      setStatus("Aufnahme verworfen");
    } finally {
      /* A new recording can start while discard() runs; its overlay must stay visible. */ if (
        !stopRef.current &&
        recordingKindRef.current === null
      ) {
        void invoke("hide_dictation_overlay");
        emitDictationPhase("idle");
      }
    }
  }, []);
  // One cancel action for the Escape key of both windows and the overlay button.
  cancelRef.current = () => {
    const target = cancelTarget({
      recording: stopRef.current !== null && recordingKindRef.current === "dictation",
      processing: dictationRunRef.current !== null,
      rewriting: rewriteRequestRef.current !== null,
    });
    if (target === "recording") void cancelRecording();
    else if (target === "processing") {
      setStatus("Diktat wird abgebrochen …");
      void dictationRunRef.current?.cancel();
    } else if (target === "rewrite") void cancelRewrite();
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isCancelKey(event)) cancelRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(listen("dictation-cancel", () => cancelRef.current()));
  }, []);
  // Menu-bar entries "start" and "stop" run the same code path as the global shortcut.
  const trayActionRef = useRef<(action: "start" | "stop") => void>(() => undefined);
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
      const result = await invoke<string>("execute_voice_command", {
        command: output,
        customApps: settings.customAppCommands,
      });
      setStatus(result);
      setToast({ title: "Befehl ausgeführt", subtitle: output });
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

  const handleAudioLevel = useCallback(
    (level: number) => {
      void emit("dictation-level", { level });
      if (
        settings.recordingMode !== "toggle" ||
        settings.silenceSeconds === 0 ||
        !stopRef.current ||
        busy
      ) {
        silenceStartedAtRef.current = null;
        return;
      }
      if (level > 0.025) {
        silenceStartedAtRef.current = null;
        return;
      }
      if (silenceStartedAtRef.current === null) {
        silenceStartedAtRef.current = Date.now();
        return;
      }
      if (
        !autoStoppingRef.current &&
        Date.now() - silenceStartedAtRef.current >= settings.silenceSeconds * 1000
      ) {
        autoStoppingRef.current = true;
        setStatus(`${settings.silenceSeconds} Sekunden Stille erkannt — Aufnahme wird beendet …`);
        void stop();
      }
    },
    [busy, settings.recordingMode, settings.silenceSeconds, stop],
  );
  const startRecording = useCallback(async () => {
    if (stopRef.current || recordingKindRef.current || busy) return;
    if (microphonePermission === "denied") {
      setStatus("Bitte erlaube Voicely den Mikrofonzugriff in den Systemeinstellungen.");
      return;
    }
    recordingKindRef.current = "dictation";
    pendingStopRef.current = null;
    sessionProfileRef.current = lookupProfile(
      () => invoke<string | null>("frontmost_application_name"),
      settings.appProfiles,
    );
    let preRoll: Capture | undefined;
    try {
      silenceStartedAtRef.current = null;
      autoStoppingRef.current = false;
      const idleCapture = preRollRef.current;
      preRollRef.current = null;
      preRoll = idleCapture?.isLive() ? idleCapture : undefined;
      if (idleCapture && !preRoll) void idleCapture.close();
      stopRef.current = await recordWav(
        setRecording,
        handleAudioLevel,
        settings.microphoneId,
        settings.audioProcessing,
        preRoll,
      );
      if (pendingStopRef.current === "dictation") {
        pendingStopRef.current = null;
        await stop();
        return;
      }
      emitDictationPhase("listening");
      void invoke("show_dictation_overlay").catch(() => undefined);
      setStatus("Aufnahme läuft — sprich jetzt");
    } catch {
      if (preRoll && !stopRef.current) void preRoll.close();
      if (recordingKindRef.current === "dictation") {
        stopRef.current = null;
        recordingKindRef.current = null;
        pendingStopRef.current = null;
        sessionProfileRef.current = null;
      }
      void invoke("hide_dictation_overlay");
      setStatus("Mikrofonzugriff wurde nicht erteilt.");
    }
  }, [
    busy,
    microphonePermission,
    handleAudioLevel,
    settings.microphoneId,
    settings.audioProcessing,
    settings.appProfiles,
    stop,
  ]);
  // Pre-roll: keep ~1 s of microphone audio in memory only while the app is idle. A start moves the open stream into the recording,
  // so the buffer is prepended and discarded on stop. Open it only when permission is already granted: passive checks must not trigger a dialog.
  useEffect(() => {
    if (
      !settings.preRollEnabled ||
      microphonePermission !== "granted" ||
      onboarding ||
      recording ||
      busy ||
      recordingCommand
    )
      return;
    let cancelled = false;
    let opened: Capture | null = null;
    void openCapture(settings.microphoneId, settings.audioProcessing, PRE_ROLL_SAMPLES)
      .then((capture) => {
        if (cancelled) {
          void capture.close();
          return;
        }
        opened = capture;
        preRollRef.current = capture;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true; // A capture that startRecording already took from the ref now belongs to the recording: do not close it.
      if (opened && preRollRef.current === opened) {
        preRollRef.current = null;
        void opened.close();
      }
    };
  }, [
    settings.preRollEnabled,
    settings.microphoneId,
    settings.audioProcessing,
    microphonePermission,
    onboarding,
    recording,
    busy,
    recordingCommand,
  ]);
  const toggleRecording = useCallback(async () => {
    if (recordingKindRef.current === "dictation") await stop();
    else await startRecording();
  }, [startRecording, stop]);
  trayActionRef.current = (action) => {
    const route = trayRoute(action, recordingKindRef.current, ready);
    if (route === "start-dictation") void startRecording();
    else if (route === "stop-command") void stopCommand();
    else void stop();
  };
  shortcutActionRef.current = (state) => {
    if (settings.recordingMode === "pushToTalk") {
      if (state === "Pressed") {
        pushHeldRef.current = true;
        void startRecording().then(() => {
          if (!pushHeldRef.current) void stop();
        });
      } else {
        pushHeldRef.current = false;
        void stop();
      }
    } else if (state === "Pressed") {
      void toggleRecording();
    }
  };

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
  async function toggleShortcut() {
    if (shortcut) {
      await shortcutRegistration.clear();
      setShortcut(false);
      setStatus("Globaler Shortcut deaktiviert");
      return;
    }
    try {
      await shortcutRegistration.set(settings.shortcut, (event) =>
        shortcutActionRef.current(event.state),
      );
      setShortcut(true);
      setStatus(`Shortcut aktiv: ${settings.shortcut}`);
    } catch {
      setStatus("Der Shortcut ist bereits belegt oder nicht verfügbar.");
    }
  }
  function captureShortcut(event: React.KeyboardEvent<HTMLInputElement>) {
    event.preventDefault();
    if (event.key === "Escape") {
      setCapturingShortcut(false);
      setShortcutDraft(settings.shortcut);
      return;
    }
    const accelerator = acceleratorFromKeyboardEvent(event);
    if (!accelerator) return;
    setShortcutDraft(accelerator);
    setCapturingShortcut(false);
    setShortcutMessage(
      `Ausgewählt: ${accelerator}. Mit „Shortcut speichern und aktivieren“ wird die Verfügbarkeit geprüft.`,
    );
    setStatus(`Shortcut ausgewählt: ${accelerator}.`);
  }
  async function saveShortcut(): Promise<boolean> {
    const next = shortcutDraft.trim();
    if (!next) {
      setShortcutMessage("Bitte zuerst eine Tastenkombination drücken.");
      return false;
    }
    setShortcutMessage(`Prüfe und aktiviere ${next} …`);
    try {
      await shortcutRegistration.set(next, (event) => shortcutActionRef.current(event.state));
      update("shortcut", next);
      setShortcut(true);
      setShortcutMessage(`✓ ${next} ist verfügbar und wurde aktiviert.`);
      setStatus(`Shortcut gespeichert und aktiv: ${next}`);
      return true;
    } catch (error) {
      setShortcut(shortcutRegistration.active !== null);
      setShortcutMessage(
        `✕ ${next} konnte nicht registriert werden. Die Kombination ist ungültig oder bereits von macOS bzw. einer anderen App belegt.`,
      );
      setStatus(`Shortcut konnte nicht aktiviert werden: ${String(error)}`);
      return false;
    }
  }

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

  function captureCommandShortcut(event: React.KeyboardEvent<HTMLInputElement>) {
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
      setStatus(`App-Befehl aktualisiert: ${phrase}`);
    } else {
      update("customAppCommands", [...settings.customAppCommands, { phrase, appPath }]);
      setStatus(`App-Befehl hinzugefügt: ${phrase}`);
    }
    setCommandEditDraft({ phrase: "", appPath: "" });
    setCommandEditIndex(null);
  }

  function deleteCustomCommand(index: number) {
    update(
      "customAppCommands",
      settings.customAppCommands.filter((_, i) => i !== index),
    );
    setStatus("App-Befehl gelöscht.");
  }
  async function toggleAutostart() {
    try {
      if (autostartEnabled) {
        await disableAutostart();
        setAutostartEnabled(false);
        setAutostartMessage("Start bei macOS-Anmeldung ist deaktiviert.");
      } else {
        await enableAutostart();
        setAutostartEnabled(true);
        setAutostartMessage("Voicely startet künftig bei deiner macOS-Anmeldung.");
      }
    } catch (error) {
      setAutostartMessage(`Autostart konnte nicht geändert werden: ${String(error)}`);
    }
  }
  async function requestMicrophonePermission() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicrophonePermission("granted");
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "audioinput",
      );
      setMicrophones(devices);
      setStatus("Mikrofonzugriff erteilt");
    } catch {
      setMicrophonePermission("denied");
      setStatus("Mikrofonzugriff wurde nicht erteilt. Prüfe die macOS-Systemeinstellungen.");
    }
  }
  async function requestAccessibilityPermission() {
    setStatus("Bedienungshilfen-Freigabe wird angefordert …");
    const granted = await invoke<boolean>("request_accessibility_permission");
    setStatus(
      granted
        ? "Bedienungshilfen-Zugriff erteilt — Auto-Paste ist jetzt verfügbar."
        : "Bitte erlaube Voicely unter Systemeinstellungen → Datenschutz & Sicherheit → Bedienungshilfen und versuche es erneut.",
    );
    await refreshSystemStatus();
    return granted;
  }
  async function copy() {
    if (!text) return;
    retainCorrection(text);
    await writeText(text);
    setStatus("Text in die Zwischenablage kopiert — jetzt in jeder App einfügen.");
  }
  async function pasteIntoActiveApp(value: string, restoreWindow = true) {
    const target = await invoke<string | null>("frontmost_application_name").catch(() => null);
    await pasteWithClipboardRestore(value, () =>
      invoke("paste_into_active_app", { restoreWindow }),
    );
    return target;
  }
  async function autoPaste() {
    if (!text) return;
    retainCorrection(text);
    try {
      setStatus("Wird in die zuvor aktive App eingefügt …");
      await pasteIntoActiveApp(text);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }
  async function manageModel(model: TextModel) {
    setModelAction(model.id);
    setModelMessage(model.installed ? `Prüfsumme von ${model.name} wird überprüft …` : "");
    if (activationTimeoutRef.current) window.clearTimeout(activationTimeoutRef.current);
    activationTimeoutRef.current = window.setTimeout(
      () =>
        setModelMessage(
          `${model.name} braucht ungewöhnlich lange. Der Vorgang läuft im Hintergrund weiter — du kannst warten oder es später erneut versuchen.`,
        ),
      20_000,
    );
    try {
      const command = model.installed ? "select_text_model" : "download_text_model";
      const models = await invoke<TextModel[]>(command, {
        modelId: model.id,
        wifiOnly: settings.wifiOnlyDownloads,
      });
      setTextModels(models);
      const message = model.installed
        ? `${model.name} ist jetzt aktiv.`
        : `${model.name} wurde lokal installiert und aktiviert.`;
      setModelMessage(message);
      setToast({
        title: message,
        subtitle: "Wird jetzt im Hintergrund für schnellere Antworten vorbereitet …",
      });
      setModelWarming(true);
      void invoke<boolean>("warm_up_text_model")
        .catch(() => undefined)
        .finally(() => setModelWarming(false));
    } catch (error) {
      setModelMessage(String(error));
    } finally {
      setModelAction(null);
      if (activationTimeoutRef.current) {
        window.clearTimeout(activationTimeoutRef.current);
        activationTimeoutRef.current = null;
      }
    }
  }
  async function cancelModelDownload(modelId: string) {
    await invoke("cancel_text_model_download", { modelId });
    setModelMessage("Download wird abgebrochen — der bisherige Fortschritt bleibt erhalten.");
  }
  async function deleteModel(model: TextModel) {
    if (!confirm(`${model.name} inklusive lokaler Modelldatei löschen?`)) return;
    try {
      const models = await invoke<TextModel[]>("delete_text_model", { modelId: model.id });
      setTextModels(models);
      setModelMessage(`${model.name} wurde lokal gelöscht.`);
    } catch (error) {
      setModelMessage(String(error));
    }
  }
  async function manageWhisperModel(model: TextModel) {
    const action: Exclude<WhisperAction, null> = {
      modelId: model.id,
      kind: model.installed ? "activate" : "download",
    };
    setWhisperAction(action);
    setDownloadProgress((current) => {
      const next = { ...current };
      delete next[model.id];
      return next;
    });
    setWhisperMessage(
      whisperActionPresentation(model.id, model.name, model.installed, model.active, action)
        .statusMessage ?? "",
    );
    try {
      const command = model.installed ? "select_whisper_model" : "download_whisper_model";
      const models = await invoke<TextModel[]>(command, {
        modelId: model.id,
        wifiOnly: settings.wifiOnlyDownloads,
      });
      setWhisperModels(models);
      const message = `${model.name} ist jetzt aktiv. Neue Diktate verwenden das Modell sofort.`;
      setWhisperMessage(message);
      setToast({
        title: `${model.name} ist jetzt aktiv`,
        subtitle: "Neue Diktate nutzen ab sofort dieses lokale Modell.",
      });
      void refreshSystemStatus();
    } catch (error) {
      setWhisperMessage(`Aktion fehlgeschlagen: ${String(error)}`);
    } finally {
      setWhisperAction(null);
    }
  }
  async function cancelWhisperModelDownload(modelId: string) {
    await invoke("cancel_text_model_download", { modelId });
    setWhisperMessage("Download wird abgebrochen — der bisherige Fortschritt bleibt erhalten.");
  }
  async function deleteWhisperModel(model: TextModel) {
    if (!confirm(`${model.name} lokal löschen?`)) return;
    try {
      setWhisperModels(await invoke<TextModel[]>("delete_whisper_model", { modelId: model.id }));
      setWhisperMessage(`${model.name} wurde lokal gelöscht.`);
    } catch (error) {
      setWhisperMessage(String(error));
    }
  }
  async function rewrite(action: "shorten" | "professional" | "email" | "bullets" | "translate") {
    if (!text) return;
    const source = text;
    retainCorrection(source);
    setCorrectionBaseline(null);
    const requestId = crypto.randomUUID();
    rewriteRequestRef.current = requestId;
    rewriteCancelledRef.current = false;
    generatedWordsRef.current = 0;
    setText("");
    setBusy(true);
    setRewriting(true);
    setStatus("Lade lokales Modell …");
    try {
      const rewritten = await invoke<string>("rewrite_local", {
        text: source,
        action,
        targetLanguage: action === "translate" ? settings.translationLanguage : undefined,
        requestId,
        memory: activeMemory,
      });
      const outcome = rewriteOutcome({ cancelled: rewriteCancelledRef.current, source, rewritten });
      setText(outcome.text);
      setStatus(outcome.status);
    } catch (error) {
      const outcome = rewriteOutcome({
        cancelled: rewriteCancelledRef.current,
        source,
        error: error instanceof Error ? error.message : String(error),
      });
      setText(outcome.text);
      setStatus(outcome.status);
    } finally {
      rewriteRequestRef.current = null;
      setRewriting(false);
      setBusy(false);
    }
  }
  async function cancelRewrite() {
    const requestId = rewriteRequestRef.current;
    if (!requestId) return;
    rewriteCancelledRef.current = true;
    try {
      await invoke("cancel_local_rewrite", { requestId });
      setStatus("Lokale Umformulierung wird abgebrochen …");
    } catch (error) {
      rewriteCancelledRef.current = false;
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }
  async function refreshSystemStatus() {
    try {
      setSystemStatus(await invoke<SystemStatus>("get_system_status"));
    } catch {
      setSystemStatus(null);
    }
  }
  function formatBytes(bytes: number) {
    return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  }
  function toggleCorrectionMemory(enabled: boolean) {
    if (
      enabled &&
      !(memoryUrlCheck?.url === settings.correctionMemoryUrl && memoryUrlCheck.normalized)
    ) {
      setMemoryMessage(
        "Bitte zuerst eine lokale Hindsight-Adresse eintragen, zum Beispiel http://127.0.0.1:8888.",
      );
      return;
    }
    update("correctionMemoryEnabled", enabled);
    setMemoryMessage(
      enabled
        ? "Korrekturen werden ab jetzt lokal gelernt. Ist der Server nicht erreichbar, arbeitet Voicely ohne Gedächtnis weiter."
        : "Es werden keine Korrekturen mehr gespeichert oder abgefragt.",
    );
  }
  async function deleteCorrectionMemory() {
    if (!confirm("Alle gelernten Korrekturen im lokalen Hindsight-Gedächtnis löschen?")) return;
    try {
      const url =
        memoryUrlCheck?.url === settings.correctionMemoryUrl ? memoryUrlCheck.normalized : null;
      if (!url) {
        setMemoryMessage(
          "Die Hindsight-Adresse ist noch nicht als lokale Adresse bestätigt. Das Gedächtnis wurde nicht gelöscht.",
        );
        return;
      }
      setMemoryMessage("Korrektur-Gedächtnis wird gelöscht …");
      await retainer.reset();
      await invoke("delete_correction_memory", { memory: { url } });
      setMemoryMessage(
        "Das Korrektur-Gedächtnis wurde gelöscht. Eine Korrektur, die Hindsight noch im Hintergrund auswertet, kann danach erneut erscheinen.",
      );
    } catch (error) {
      setMemoryMessage(String(error));
    }
  }
  // Suggestions from Hindsight stay suggestions until the user approves them; approved or dictionary terms drop out automatically.
  // They disappear when the Hindsight option goes off or the address changes, and a response for an older address is ignored.
  const activeMemoryRef = useRef(activeMemory);
  activeMemoryRef.current = activeMemory;
  useEffect(() => {
    setVocabularySuggestions([]);
  }, [activeMemory?.url]);
  const visibleSuggestions = activeMemory
    ? suggestionsFor(vocabularySuggestions, settings.whisperVocabulary, settings.dictionary)
    : [];
  function approveVocabularyTerm(raw: string, clearInput: boolean) {
    const change = addTerm(settings.whisperVocabulary, raw);
    setVocabularyMessage(change.message);
    if (change.message) return;
    update("whisperVocabulary", change.terms);
    if (clearInput) setVocabularyInput("");
  }
  async function loadVocabularySuggestions() {
    if (!activeMemory) {
      setVocabularyMessage("Aktiviere zuerst das Hindsight-Gedächtnis mit einer lokalen Adresse.");
      return;
    }
    setVocabularyLoading(true);
    setVocabularyMessage("Vorschläge werden geladen …");
    try {
      const candidates = await invoke<string[]>("learned_vocabulary", { memory: activeMemory });
      if (activeMemoryRef.current?.url !== activeMemory.url) {
        setVocabularyMessage("");
        return;
      }
      const fresh = suggestionsFor(candidates, settings.whisperVocabulary, settings.dictionary);
      setVocabularySuggestions(fresh);
      setVocabularyMessage(
        fresh.length
          ? `${fresh.length} Vorschläge gefunden. Übernimm nur Begriffe, die Whisper erkennen soll.`
          : "Keine neuen Vorschläge. Prüfe, ob der Hindsight-Server läuft und Korrekturen gespeichert sind. Hindsight wertet neue Korrekturen erst nach einigen Sekunden aus.",
      );
    } catch (error) {
      setVocabularyMessage(String(error));
    } finally {
      setVocabularyLoading(false);
    }
  }
  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }
  function updateAudioProcessing(key: keyof AudioProcessing, value: boolean) {
    setSettings((current) => ({
      ...current,
      audioProcessing: { ...current.audioProcessing, [key]: value },
    }));
  }
  const visibleHistory = history.filter((entry) =>
    `${entry.text} ${entry.raw}`
      .toLocaleLowerCase()
      .includes(historyQuery.trim().toLocaleLowerCase()),
  );
  const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;
  const totalWords = history.reduce((sum, entry) => sum + wordCount(entry.text), 0);
  const today = new Date().toDateString();
  const todayWords = history
    .filter((entry) => new Date(entry.createdAt).toDateString() === today)
    .reduce((sum, entry) => sum + wordCount(entry.text), 0);
  const timedEntries = history.filter(
    (entry) => entry.durationSeconds && entry.durationSeconds > 0,
  );
  const wordsPerMinute = timedEntries.length
    ? Math.round(
        (timedEntries.reduce((sum, entry) => sum + wordCount(entry.text), 0) /
          timedEntries.reduce((sum, entry) => sum + (entry.durationSeconds ?? 0), 0)) *
          60,
      )
    : null;

  return (
    <main>
      {onboarding && (
        <Onboarding
          microphonePermission={microphonePermission}
          onRequestMicrophone={requestMicrophonePermission}
          accessibilityGranted={systemStatus?.accessibilityGranted ?? false}
          onRequestAccessibility={requestAccessibilityPermission}
          recordingMode={settings.recordingMode}
          onRecordingModeChange={(recordingMode) => update("recordingMode", recordingMode)}
          shortcut={shortcutDraft}
          capturingShortcut={capturingShortcut}
          shortcutMessage={shortcutMessage}
          onSetCapturingShortcut={setCapturingShortcut}
          onCaptureShortcut={captureShortcut}
          onShortcutChange={setShortcutDraft}
          onSaveShortcut={saveShortcut}
          models={textModels}
          modelAction={modelAction}
          onManageModel={manageModel}
          downloadProgress={downloadProgress}
          onCancelDownload={cancelModelDownload}
          onFinish={() => {
            localStorage.setItem("voicely-onboarding-completed", "true");
            setOnboarding(false);
          }}
        />
      )}
      <header>
        <div className="brand">
          <span className="mark">⌁</span>
          <span>voicely</span>
          <small>LOCAL{appVersion ? ` · v${appVersion}` : ""}</small>
        </div>
        <div className="privacy">● Lokal verarbeitet · keine Cloud</div>
      </header>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">VOICE WRITING ASSISTANT</p>
          <h1>
            Sprich klar.
            <br />
            <em>Schreib besser.</em>
          </h1>
          <p className="intro">
            Deine Stimme wird direkt auf deinem Gerät in präzisen, formatierten Text verwandelt —
            bereit für jede Anwendung.
          </p>
        </div>
        <div className="stats" aria-label="Lokale Diktatstatistiken">
          <div>
            <span>VERARBEITETE WÖRTER</span>
            <strong>{totalWords.toLocaleString("de-DE")}</strong>
            <small>gesamt, lokal</small>
          </div>
          <div>
            <span>HEUTE</span>
            <strong>{todayWords.toLocaleString("de-DE")}</strong>
            <small>Wörter diktiert</small>
          </div>
          <div>
            <span>DIKTATGESCHWINDIGKEIT</span>
            <strong>{wordsPerMinute ?? "—"}</strong>
            <small>{wordsPerMinute ? "Wörter pro Minute" : "nach erstem Diktat"}</small>
          </div>
        </div>
      </section>
      <section className="workspace">
        <div className="recorder card">
          <div className="card-top">
            <div>
              <p className="label">DIKTAT</p>
              <h2>
                {recording
                  ? "Ich höre zu"
                  : busy
                    ? "Verarbeite Aufnahme"
                    : ready
                      ? "Bereit, wenn du es bist"
                      : "Engine wird eingerichtet"}
              </h2>
            </div>
            <span
              className={recording ? "live" : busy ? "processing" : "idle"}
              role="status"
              aria-live="polite"
            >
              {recording ? "● LIVE" : busy ? "◍ VERARBEITUNG" : ready ? "● BEREIT" : "● SETUP"}
            </span>
          </div>
          <button
            className={recording ? "record active" : "record"}
            onClick={toggleRecording}
            disabled={busy || !ready}
            aria-label="Aufnahme umschalten"
          >
            <span>{recording ? "■" : "●"}</span>
          </button>
          <p className="status">{status}</p>
          <button className="shortcut" onClick={toggleShortcut} disabled={!ready}>
            {shortcut ? `${settings.shortcut} ist aktiv` : "Globalen Shortcut aktivieren"}
          </button>
        </div>
        <div className="editor card">
          <div className="card-top">
            <div>
              <p className="label">AUSGABE</p>
              <h2>Polierter Text</h2>
            </div>
            <span className="editor-selects">
              <select
                value={settings.tone}
                onChange={(e) => update("tone", e.target.value as Settings["tone"])}
              >
                <option value="neutral">Neutral</option>
                <option value="professional">Professionell</option>
                <option value="casual">Locker</option>
              </select>
              <select
                value={settings.translationLanguage}
                onChange={(e) =>
                  update("translationLanguage", e.target.value as TranslationLanguage)
                }
                aria-label="Übersetzungszielsprache"
                title="Nur für die Aktion Übersetzen"
              >
                <option value="de">Übersetzen nach: Deutsch</option>
                <option value="en">Übersetzen nach: Englisch</option>
                <option value="fr">→ Französisch</option>
                <option value="es">→ Spanisch</option>
              </select>
            </span>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => retainCorrection(e.target.value)}
            placeholder="Dein aufbereiteter Text erscheint hier …"
          />
          <div className="rewrite-actions">
            <button onClick={() => rewrite("shorten")} disabled={!text || busy}>
              Kürzen
            </button>
            <button onClick={() => rewrite("professional")} disabled={!text || busy}>
              Professioneller
            </button>
            <button onClick={() => rewrite("email")} disabled={!text || busy}>
              Als E-Mail
            </button>
            <button onClick={() => rewrite("bullets")} disabled={!text || busy}>
              Stichpunkte
            </button>
            <button onClick={() => rewrite("translate")} disabled={!text || busy}>
              Übersetzen
            </button>
            {rewriting && (
              <button className="cancel-rewrite" onClick={cancelRewrite}>
                Umformulieren abbrechen
              </button>
            )}
            {modelWarming && !rewriting && (
              <span className="warming-note">
                Lokales Schreibmodell wird im Hintergrund vorbereitet …
              </span>
            )}
          </div>
          <footer>
            <span>{text ? `${text.trim().split(/\s+/).length} Wörter` : "Keine Aufnahme"}</span>
            <span className="output-actions">
              <button className="paste" onClick={autoPaste} disabled={!text || busy}>
                In aktive App einfügen
              </button>
              <button className="copy" onClick={copy} disabled={!text}>
                Kopieren ↗
              </button>
            </span>
          </footer>
        </div>
      </section>
      <section className="system-check">
        <div className="history-heading">
          <div>
            <p className="label">SYSTEMSTATUS</p>
            <h2>Lokale Bereitschaft</h2>
          </div>
          <button className="refresh-microphones" onClick={refreshSystemStatus}>
            Aktualisieren
          </button>
        </div>
        <div className="status-grid">
          {[
            ["Mikrofon", microphonePermission === "granted"],
            ["Whisper-Engine", systemStatus?.whisperReady],
            ["Whisper-Worker", systemStatus?.whisperWorkerReady],
            ["LLM-Worker", systemStatus?.llmWorkerReady],
            ["Aktives Schreibmodell", systemStatus?.activeModelReady],
            ["Auto-Paste (Bedienungshilfen)", systemStatus?.accessibilityGranted],
          ].map(([label, ok]) => (
            <span key={String(label)} className={ok ? "status-ok" : "status-missing"}>
              {ok ? "●" : "○"} {label}
            </span>
          ))}
        </div>
      </section>
      <section className="settings">
        <VoiceCommandsSettings
          commandShortcutDraft={commandShortcutDraft}
          commandShortcutMessage={commandShortcutMessage}
          capturingCommandShortcut={capturingCommandShortcut}
          commandMode={settings.commandMode}
          customAppCommands={settings.customAppCommands}
          commandEditDraft={commandEditDraft}
          commandEditIndex={commandEditIndex}
          onCaptureCommandShortcut={captureCommandShortcut}
          onSaveCommandShortcut={saveCommandShortcut}
          onSetCapturingCommandShortcut={setCapturingCommandShortcut}
          onSetCommandShortcutDraft={setCommandShortcutDraft}
          onUpdateCommandMode={(mode) => update("commandMode", mode)}
          onAddCustomCommand={addCustomCommand}
          onDeleteCustomCommand={deleteCustomCommand}
          onEditCustomCommand={(index, command) => {
            setCommandEditIndex(index);
            setCommandEditDraft(command);
          }}
          onCancelEditCustomCommand={() => {
            setCommandEditIndex(null);
            setCommandEditDraft({ phrase: "", appPath: "" });
          }}
          onSetCommandEditDraft={setCommandEditDraft}
        />
        <details>
          <summary>
            Transkriptionsqualität <span>⌄</span>
          </summary>
          <p>
            Whisper Small ist in der App enthalten und sofort offline nutzbar. Schnellere oder
            präzisere Profile werden erst nach deiner Auswahl lokal geladen und danach automatisch
            aktiviert.
          </p>
          {whisperMessage && (
            <p className="model-message" role="status" aria-live="polite">
              {whisperMessage}
            </p>
          )}
          <div className="model-list">
            {whisperModels.map((model) => {
              const progress = downloadProgress[model.id];
              const presentation = whisperActionPresentation(
                model.id,
                model.name,
                model.installed,
                model.active,
                whisperAction,
              );
              const downloading = presentation.downloading;
              const percent = progress?.totalBytes
                ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
                : undefined;
              return (
                <div className={model.active ? "model active-model" : "model"} key={model.id}>
                  <div>
                    <strong>
                      {model.name}
                      {model.active && " · Aktiv"}
                    </strong>
                    <span>
                      {model.description} · ca. {model.sizeMb} MB
                      {model.installed
                        ? " · lokal verfügbar"
                        : model.partialBytes
                          ? " · fortsetzbar"
                          : ""}
                    </span>
                    {downloading && (
                      <div className="download-progress">
                        <i style={{ width: `${percent ?? 0}%` }} />
                        <small>
                          {percent === 100
                            ? "Prüfsumme wird überprüft …"
                            : percent !== undefined
                              ? `${percent}% geladen`
                              : "Download wird vorbereitet …"}
                        </small>
                      </div>
                    )}
                  </div>
                  {downloading ? (
                    <button
                      className="cancel-download"
                      onClick={() => void cancelWhisperModelDownload(model.id)}
                    >
                      {presentation.buttonLabel}
                    </button>
                  ) : (
                    <button
                      onClick={() => void manageWhisperModel(model)}
                      disabled={whisperAction !== null || model.active}
                    >
                      {presentation.buttonLabel}
                    </button>
                  )}
                  {model.installed && !model.active && model.id !== "whisper-small" && (
                    <button
                      className="delete-model"
                      onClick={() => void deleteWhisperModel(model)}
                      disabled={whisperAction !== null}
                    >
                      Löschen
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.wifiOnlyDownloads}
              onChange={(event) => update("wifiOnlyDownloads", event.target.checked)}
            />{" "}
            Große Modelldownloads nur über WLAN{" "}
            <span>Verhindert versehentliche Downloads über mobile Hotspots.</span>
          </label>
        </details>
        <details>
          <summary>
            Lokale Schreibmodelle <span>⌄</span>
          </summary>
          <p>
            Optional für freie Umformulierungen wie „kürzer“, „professioneller“ oder „als E-Mail“.
            Die Modelle werden erst nach deiner Auswahl heruntergeladen und verbleiben auf diesem
            Gerät.
          </p>
          <div className="model-list">
            {textModels.map((model) => {
              const progress = downloadProgress[model.id];
              const downloading = modelAction === model.id && !model.installed;
              const percent = progress?.totalBytes
                ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
                : undefined;
              return (
                <div className={model.active ? "model active-model" : "model"} key={model.id}>
                  <div>
                    <strong>
                      {model.name}
                      {model.active && " · Aktiv"}
                    </strong>
                    <span>
                      {model.description} · ca. {(model.sizeMb / 1000).toFixed(1)} GB
                      {model.installedBytes
                        ? ` · lokal ${formatBytes(model.installedBytes)}`
                        : model.partialBytes
                          ? ` · ${formatBytes(model.partialBytes)} fortsetzbar`
                          : ""}
                    </span>
                    {downloading && (
                      <div className="download-progress">
                        <i style={{ width: `${percent ?? 0}%` }} />
                        <small>
                          {percent === 100
                            ? "Prüfsumme wird überprüft …"
                            : `${formatBytes(progress?.downloadedBytes ?? 0)}${progress?.totalBytes ? ` / ${formatBytes(progress.totalBytes)} · ${percent}%` : " heruntergeladen"}`}
                        </small>
                      </div>
                    )}
                  </div>
                  {downloading ? (
                    <button
                      className="cancel-download"
                      onClick={() => void cancelModelDownload(model.id)}
                    >
                      Abbrechen
                    </button>
                  ) : (
                    <button
                      onClick={() => manageModel(model)}
                      disabled={modelAction !== null || model.active}
                    >
                      {modelAction === model.id
                        ? "Prüfe …"
                        : model.active
                          ? "Aktiv"
                          : model.installed
                            ? "Aktivieren"
                            : "Herunterladen"}
                    </button>
                  )}
                  {model.installed && !model.active && (
                    <button
                      className="delete-model"
                      onClick={() => void deleteModel(model)}
                      disabled={modelAction !== null}
                    >
                      Löschen
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {modelMessage && <p className="model-message">{modelMessage}</p>}
        </details>
        <details>
          <summary>
            Aufnahme-Shortcut und Berechtigungen <span>⌄</span>
          </summary>
          <div className="permission-row">
            <div>
              <strong>Mikrofon</strong>
              <span>
                {microphonePermission === "granted"
                  ? "Zugriff erteilt"
                  : microphonePermission === "denied"
                    ? "Zugriff verweigert"
                    : "Freigabe erforderlich"}
              </span>
            </div>
            <button onClick={requestMicrophonePermission}>
              {microphonePermission === "granted" ? "Erneut prüfen" : "Mikrofon erlauben"}
            </button>
          </div>
          <div className="permission-row">
            <div>
              <strong>Bedienungshilfen (Auto-Paste)</strong>
              <span>
                {systemStatus?.accessibilityGranted
                  ? "Zugriff erteilt"
                  : "Freigabe erforderlich für „In aktive App einfügen“"}
              </span>
            </div>
            <button onClick={() => void requestAccessibilityPermission()}>
              {systemStatus?.accessibilityGranted ? "Erneut prüfen" : "Bedienungshilfen erlauben"}
            </button>
          </div>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.autoPasteEnabled}
              disabled={!systemStatus?.accessibilityGranted}
              onChange={(event) => update("autoPasteEnabled", event.target.checked)}
            />{" "}
            Automatisch in aktive App einfügen{" "}
            <span>
              Fügt den fertigen Text nach jedem Diktat direkt in das zuvor aktive Fenster ein — ohne
              Klick auf „In aktive App einfügen“. Erfordert Bedienungshilfen-Freigabe.
            </span>
          </label>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={autostartEnabled}
              onChange={() => void toggleAutostart()}
            />{" "}
            Voicely bei macOS-Anmeldung starten{" "}
            <span>
              Erstellt bzw. entfernt einen lokalen LaunchAgent nur für diesen Benutzer. Die App
              startet nach dem nächsten macOS-Neustart automatisch.
            </span>
          </label>
          {autostartMessage && <p className="shortcut-message">{autostartMessage}</p>}
          <label className="shortcut-setting">
            Mikrofon
            <select
              value={settings.microphoneId}
              onChange={(event) => update("microphoneId", event.target.value)}
              disabled={recording}
            >
              <option value="default">Systemstandard</option>
              {microphones.map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Mikrofon ${index + 1}`}
                </option>
              ))}
            </select>
            <span>
              {microphones.length
                ? `${microphones.length} Eingabegerät${microphones.length === 1 ? "" : "e"} verfügbar`
                : "Mikrofonzugriff erteilen, um Geräte anzuzeigen."}
            </span>
          </label>
          <button
            className="refresh-microphones"
            onClick={() =>
              void navigator.mediaDevices
                .enumerateDevices()
                .then((devices) =>
                  setMicrophones(devices.filter((device) => device.kind === "audioinput")),
                )
            }
          >
            Mikrofone aktualisieren
          </button>
          <fieldset className="audio-quality">
            <legend>Audioqualität</legend>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.noiseSuppression}
                onChange={(event) =>
                  updateAudioProcessing("noiseSuppression", event.target.checked)
                }
              />{" "}
              Rauschunterdrückung <span>Reduziert konstante Hintergrundgeräusche.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.echoCancellation}
                onChange={(event) =>
                  updateAudioProcessing("echoCancellation", event.target.checked)
                }
              />{" "}
              Echounterdrückung <span>Verhindert Rückkopplung bei Lautsprechern.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.autoGainControl}
                onChange={(event) => updateAudioProcessing("autoGainControl", event.target.checked)}
              />{" "}
              Automatische Verstärkung <span>Gleicht leise und laute Sprache an.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.preRollEnabled}
                onChange={(event) => update("preRollEnabled", event.target.checked)}
              />{" "}
              Vorlauf-Puffer (1 Sekunde){" "}
              <span>
                Hält im Leerlauf das Mikrofon offen und speichert die letzte Sekunde nur im
                Arbeitsspeicher, damit das erste Wort nicht fehlt. Das Mikrofon-Symbol von macOS
                bleibt dann sichtbar.
              </span>
            </label>
          </fieldset>
          <label className="shortcut-setting">
            Aufnahmemodus
            <select
              value={settings.recordingMode}
              onChange={(event) => update("recordingMode", event.target.value as RecordingMode)}
            >
              <option value="toggle">Toggle — einmal drücken zum Starten/Stoppen</option>
              <option value="pushToTalk">Push-to-talk — gedrückt halten zum Aufnehmen</option>
            </select>
          </label>
          <label className="shortcut-setting">
            Automatisch bei Stille stoppen
            <select
              value={settings.silenceSeconds}
              onChange={(event) =>
                update("silenceSeconds", Number(event.target.value) as SilenceSeconds)
              }
            >
              <option value={0}>Aus — nur manuell stoppen</option>
              <option value={10}>Nach 10 Sekunden</option>
              <option value={12}>Nach 12 Sekunden — empfohlen</option>
              <option value={15}>Nach 15 Sekunden</option>
              <option value={20}>Nach 20 Sekunden</option>
            </select>
            <span>Gilt nur für den Toggle-Modus; Push-to-talk stoppt beim Loslassen.</span>
          </label>
          <label className="shortcut-setting">
            Globaler Aufnahme-Shortcut{" "}
            <span>
              {capturingShortcut
                ? "Jetzt gewünschte Tastenkombination drücken · Escape zum Abbrechen"
                : "Feld anklicken, dann gewünschte Tastenkombination drücken"}
            </span>
            <input
              className={capturingShortcut ? "shortcut-recorder capturing" : "shortcut-recorder"}
              value={capturingShortcut ? "Tastenkombination drücken …" : shortcutDraft}
              readOnly
              onFocus={() => setCapturingShortcut(true)}
              onClick={() => setCapturingShortcut(true)}
              onKeyDown={captureShortcut}
              onBlur={() => setCapturingShortcut(false)}
              aria-label="Globalen Aufnahme-Shortcut aufnehmen"
            />
          </label>
          <button className="save-shortcut" onClick={saveShortcut}>
            Shortcut speichern und aktivieren
          </button>
          {shortcutMessage && <p className="shortcut-message">{shortcutMessage}</p>}
          <p>
            Für „In aktive App einfügen“ verlangt macOS zusätzlich unter Datenschutz &amp;
            Sicherheit → Bedienungshilfen die Freigabe für Voicely.
          </p>
          <button
            className="restart-onboarding"
            onClick={() => {
              localStorage.removeItem("voicely-onboarding-completed");
              setOnboarding(true);
            }}
          >
            Onboarding erneut starten
          </button>
        </details>
        <details>
          <summary>
            Sprache, Aufbereitung und Datenschutz <span>⌄</span>
          </summary>
          <div className="settings-grid">
            <label>
              Gesprochene Sprache
              <select
                value={settings.language}
                onChange={(e) => update("language", e.target.value)}
              >
                <option value="auto">Automatisch erkennen</option>
                <option value="de">Deutsch</option>
                <option value="en">Englisch</option>
                <option value="es">Spanisch</option>
                <option value="fr">Französisch</option>
              </select>
            </label>
            <label>
              Bearbeitungsstärke
              <select
                value={settings.processing}
                onChange={(e) => update("processing", e.target.value as ProcessingLevel)}
              >
                <option value="light">Behutsam — nur Wiederholungen</option>
                <option value="standard">Standard — Füllwörter bereinigen</option>
                <option value="strong">Konsequent — Füllphrasen reduzieren</option>
              </select>
            </label>
          </div>
          <DictionaryEditor
            dictionary={settings.dictionary}
            onChange={(dictionary) => update("dictionary", dictionary)}
          />
          <AppProfilesSettings
            profiles={settings.appProfiles}
            defaults={settings}
            onChange={(profiles) => update("appProfiles", profiles)}
          />
          <fieldset className="audio-quality correction-memory">
            <legend>Aus Korrekturen lernen (Hindsight)</legend>
            <label>
              <input
                type="checkbox"
                checked={settings.correctionMemoryEnabled}
                onChange={(event) => toggleCorrectionMemory(event.target.checked)}
              />{" "}
              Korrekturen in einem lokalen Hindsight-Gedächtnis speichern{" "}
              <span>
                Standardmäßig aus. Speichert nach deiner Bearbeitung den polierten und den
                bearbeiteten Text auf einem selbst betriebenen Hindsight-Server auf diesem Gerät.
                Gelernte Einzelwörter ersetzt Voicely bei jedem Diktat. Ähnliche Korrekturen nutzt
                Voicely als Beispiele für „Korrektur“ und Umformulierungen. Hindsight wertet die
                Texte mit seinem eigenen Sprachmodell aus: Konfiguriere dort ein lokales Modell,
                sonst verlassen deine Diktate das Gerät. Die Auswertung läuft im Hintergrund, eine
                neue Korrektur wirkt deshalb erst nach einigen Sekunden.
              </span>
            </label>
            <label className="shortcut-setting">
              Hindsight-Adresse (nur localhost)
              <input
                value={settings.correctionMemoryUrl}
                onChange={(event) => {
                  update("correctionMemoryUrl", event.target.value);
                  setMemoryMessage("");
                }}
                spellCheck={false}
                aria-label="Hindsight-Adresse"
              />
            </label>
            <button
              className="clear-history"
              onClick={() => void deleteCorrectionMemory()}
              disabled={
                !memoryUrlCheck?.normalized || memoryUrlCheck.url !== settings.correctionMemoryUrl
              }
            >
              Korrektur-Gedächtnis löschen
            </button>
            {memoryUrlError && (
              <p className="shortcut-message" role="status">
                {memoryUrlError} Bis dahin sendet Voicely keine Anfrage.
              </p>
            )}
            {memoryMessage && (
              <p className="shortcut-message" role="status">
                {memoryMessage}
              </p>
            )}
          </fieldset>
          <fieldset className="audio-quality history-retention">
            <legend>Verlauf aufbewahren</legend>
            <label className="shortcut-setting">
              Maximale Anzahl Diktate
              <input
                type="number"
                min={1}
                max={1000}
                value={retentionDraft.entries}
                onChange={(event) =>
                  setRetentionDraft((draft) => ({ ...draft, entries: event.target.value }))
                }
                onBlur={commitRetentionDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                aria-label="Maximale Anzahl Diktate im Verlauf"
              />
            </label>
            <label className="shortcut-setting">
              Maximales Alter in Tagen
              <input
                type="number"
                min={0}
                value={retentionDraft.days}
                onChange={(event) =>
                  setRetentionDraft((draft) => ({ ...draft, days: event.target.value }))
                }
                onBlur={commitRetentionDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                aria-label="Maximales Alter der Diktate in Tagen"
              />
              <span>
                0 bedeutet: keine Altersgrenze. Voicely löscht Diktate über einem der beiden Limits
                beim Start, beim Speichern und beim Ändern der Limits. Die Altersgrenze gilt nicht
                fortlaufend: Ein Eintrag verfällt erst beim nächsten Start, Speichern oder Ändern.
              </span>
            </label>
          </fieldset>
          <fieldset className="audio-quality vocabulary">
            <legend>Erkennungs-Vokabular (Whisper)</legend>
            <p>
              Whisper erhält diese Begriffe als Hinweis und schreibt Namen und Fachwörter dadurch
              öfter richtig. Dazu zählt die geschriebene Seite deines Wörterbuchs. Der Hinweis
              bleibt auf diesem Gerät und ist auf {WHISPER_PROMPT_MAX_CHARS} Zeichen begrenzt. Er
              gilt für jede Sprache und kann die automatische Spracherkennung beeinflussen.
            </p>
            <div className="vocabulary-add">
              <input
                value={vocabularyInput}
                onChange={(event) => {
                  setVocabularyInput(event.target.value);
                  setVocabularyMessage("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") approveVocabularyTerm(vocabularyInput, true);
                }}
                placeholder="Begriff, zum Beispiel Typeless"
                aria-label="Neuer Begriff für Whisper"
              />
              <button
                className="refresh-microphones"
                onClick={() => approveVocabularyTerm(vocabularyInput, true)}
                disabled={!vocabularyInput.trim()}
              >
                Hinzufügen
              </button>
            </div>
            {settings.whisperVocabulary.length > 0 && (
              <ul className="vocabulary-terms" aria-label="Freigegebene Begriffe">
                {settings.whisperVocabulary.map((term) => (
                  <li key={term}>
                    <span>{term}</span>
                    <button
                      onClick={() =>
                        update("whisperVocabulary", removeTerm(settings.whisperVocabulary, term))
                      }
                      aria-label={`${term} entfernen`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              className="refresh-microphones"
              onClick={() => void loadVocabularySuggestions()}
              disabled={!activeMemory || vocabularyLoading}
            >
              Vorschläge aus Hindsight laden
            </button>
            {visibleSuggestions.length > 0 && (
              <ul className="vocabulary-terms suggestions" aria-label="Vorschläge aus Hindsight">
                {visibleSuggestions.map((term) => (
                  <li key={term}>
                    <span>{term}</span>
                    <button
                      onClick={() => approveVocabularyTerm(term, false)}
                      aria-label={`${term} übernehmen`}
                    >
                      +
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {vocabularyMessage && (
              <p className="shortcut-message" role="status">
                {vocabularyMessage}
              </p>
            )}
          </fieldset>
          <p>
            Mit „Automatisch erkennen“ erkennt Whisper die Sprache selbstständig und wendet passende
            Satzzeichen- und Aufbereitungsregeln an.
          </p>
          <p>
            Whisper Small (ca. 466 MB) ist Bestandteil der App. Aufnahme, Transkription und
            Aufbereitung funktionieren ohne Internetverbindung. Diktate und Transkripte werden nie
            hochgeladen.
          </p>
        </details>
        {raw && (
          <details>
            <summary>
              Rohtranskript anzeigen <span>⌄</span>
            </summary>
            <p className="raw">{raw}</p>
          </details>
        )}
      </section>
      <section className="settings">
        <details>
          <summary>
            Technische Diagnose <span>⌄</span>
          </summary>
          <p>
            Lokale Metal- und Worker-Ausgabe für Fehleranalyse. Dieser Bereich ist standardmäßig
            geschlossen und wird nicht übertragen.
          </p>
          <button
            className="refresh-microphones"
            onClick={() => void invoke<string>("read_diagnostic_log").then(setDiagnosticLog)}
          >
            Logs laden
          </button>
          <button
            className="clear-history"
            onClick={() => {
              void invoke("clear_diagnostic_log");
              setDiagnosticLog("");
            }}
          >
            Logs löschen
          </button>
          <button
            className="refresh-microphones"
            disabled={benchmarking}
            onClick={() => {
              setBenchmarking(true);
              setBenchmarkMessage(
                "Messung läuft: Whisper und Schreibmodell werden lokal geladen …",
              );
              setBenchmarkLines([]);
              void invoke<BenchmarkReport>("benchmark_models")
                .then((report) => {
                  setBenchmarkLines(benchmarkLines(report));
                  setBenchmarkMessage("");
                })
                .catch((error) => setBenchmarkMessage(String(error)))
                .finally(() => setBenchmarking(false));
            }}
          >
            Modellgeschwindigkeit messen
          </button>
          {benchmarkMessage && <p>{benchmarkMessage}</p>}
          {benchmarkLineList.length > 0 && (
            <ul className="benchmark-result">
              {benchmarkLineList.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {diagnosticLog && <pre className="diagnostic-log">{diagnosticLog}</pre>}
        </details>
      </section>
      <section className="history">
        <div className="history-heading">
          <div>
            <p className="label">LOKALER VERLAUF</p>
            <h2>Diktate</h2>
          </div>
          {history.length > 0 && (
            <button
              className="clear-history"
              onClick={() => {
                if (confirm("Alle lokalen Diktate löschen?")) {
                  clearHistory();
                  setHistory([]);
                }
              }}
            >
              Alle löschen
            </button>
          )}
        </div>
        <input
          className="history-search"
          value={historyQuery}
          onChange={(event) => setHistoryQuery(event.target.value)}
          placeholder="Diktate lokal durchsuchen …"
        />
        {visibleHistory.length ? (
          <div className="history-list">
            {visibleHistory.map((entry) => (
              <article className="history-entry" key={entry.id}>
                <div>
                  <div className="history-meta">
                    <time>
                      {new Intl.DateTimeFormat("de-DE", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(entry.createdAt))}
                    </time>
                    <span className="history-lang">{(entry.language || "de").toUpperCase()}</span>
                  </div>
                  <p>{entry.text}</p>
                </div>
                <span>
                  <button
                    onClick={() => {
                      retainCorrection(text);
                      setCorrectionBaseline({ id: entry.id, polished: entry.text });
                      setText(entry.text);
                      setRaw(entry.raw);
                      setStatus("Diktat aus lokalem Verlauf geladen");
                    }}
                  >
                    Öffnen
                  </button>
                  <button onClick={() => void writeText(entry.text)}>Kopieren</button>
                  <button
                    className="delete-history"
                    onClick={() => setHistory((current) => removeHistoryEntry(current, entry.id))}
                  >
                    Löschen
                  </button>
                </span>
              </article>
            ))}
          </div>
        ) : (
          <p className="history-empty">
            {history.length
              ? "Keine lokalen Diktate entsprechen der Suche."
              : "Noch keine Diktate gespeichert. Audio wird niemals im Verlauf abgelegt."}
          </p>
        )}
      </section>
      {toast && (
        <div className="toast" role="status">
          ✓ {toast.title}
          <small>{toast.subtitle}</small>
        </div>
      )}
    </main>
  );
}
