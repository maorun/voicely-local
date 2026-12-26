import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { clear as clearClipboard, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  microphoneLostStatus,
  openCapture,
  PRE_ROLL_SAMPLES,
  recordWav,
  type Capture,
  type Recording,
} from "../audio";
import {
  applyProfile,
  lookupProfile,
  noPasteStatus,
  type AppProfile,
  type ProfileRewriteAction,
} from "../appProfiles";
import { createClipboardPaster } from "../clipboard";
import { createCuePlayer, preRollStreamWanted, selectPreRoll, webAudioTone } from "../cues";
import { cancelTarget, DictationRun, isCancelKey, rewriteOutcome } from "../cancelDictation";
import {
  applyLearnedRules,
  type MemoryConfig,
  type CorrectionBaseline,
  type LearnedRule,
} from "../correctionMemory";
import {
  DICTATION_PHASE_EVENT,
  DICTATION_SILENCE_COUNTDOWN_EVENT,
  formatProfileLabel,
  silenceCountdownSeconds,
  type DictationPhase,
  type DictationPhaseEvent,
  type DictationSilenceCountdownEvent,
} from "../dictationPhase";
import { disposeWhenUnmounted } from "../events";
import type { DictationEntry } from "../history";
import { applyDictation, editorHoldsOnlyDictation, type TextSelection } from "../insertAtCursor";
import { pasteTargetLabel, resolvePasteTarget } from "../pasteTarget";
import {
  sanitizeOverlayPosition,
  type OverlayPosition,
  type RecordingMode,
  type Settings,
} from "../settings";
import { rewriteActionArgs, type UserAction } from "../userActions";
import {
  EMPTY_REWRITE_UNDO,
  nextRewriteUndo,
  undoCount,
  undoRestoreText,
  undoVisible,
  type RewriteUndo,
  type RewriteUndoEvent,
} from "../rewriteUndo";
import { containsSelfCorrection, polishTranscript } from "../text";
import { dictationRequest } from "../vocabulary";

/** Tells the floating overlay whether the app records or processes the recording locally. */
function emitDictationPhase(
  phase: DictationPhase,
  maxRecordingSeconds?: number,
  profileLabel?: string,
  recordingMode?: RecordingMode,
) {
  const payload: DictationPhaseEvent = {
    phase,
    maxRecordingSeconds,
    ...(profileLabel ? { profileLabel } : {}),
    ...(recordingMode ? { recordingMode } : {}),
  };
  void emit(DICTATION_PHASE_EVENT, payload);
}

/**
 * Schedules the hard stop for the maximum recording length and returns a canceller. A pure, timer-only
 * function so the fake-clock regression test can drive it without rendering the hook.
 */
export function scheduleRecordingLimit(
  maxRecordingSeconds: number,
  onLimitReached: () => void,
): () => void {
  const timer = setTimeout(onLimitReached, Math.max(0, maxRecordingSeconds * 1000));
  return () => clearTimeout(timer);
}

/** Returns true when a finished dictation should be copied to the clipboard automatically. */
export function shouldAutoCopy(autoPasteRan: boolean, autoCopyEnabled: boolean): boolean {
  return !autoPasteRan && autoCopyEnabled;
}

type TranscriptionResponse = { text: string; language: string };
type PickedWavFile = { wavBase64: string; durationSeconds: number; fileName: string };
type RewriteToken = { requestId: string; token: string };
type DictationSystemStatus = {
  accessibilityGranted: boolean;
  activeModelReady?: boolean;
} | null;
export type RewriteAction = "shorten" | "professional" | "email" | "bullets" | "translate";

const pasteWithClipboardRestore = createClipboardPaster({
  readText,
  writeText,
  clear: clearClipboard,
});

type UseDictationOptions = {
  settings: Settings;
  systemStatus: DictationSystemStatus;
  activeMemory: MemoryConfig | null;
  microphonePermission: PermissionState | "unsupported";
  onboarding: boolean;
  recordingCommand: boolean;
  setStatus: Dispatch<SetStateAction<string>>;
  addHistoryItem: (entry: DictationEntry) => void;
  retainCorrection: (current: string) => void;
  setCorrectionBaseline: (baseline: CorrectionBaseline | null) => void;
  onOverlayMoved?: (position: OverlayPosition) => void;
};

/** Owns recording, local transcription, rewrite, paste and the shared cancel path of one dictation. */
export function useDictation({
  settings,
  systemStatus,
  activeMemory,
  microphonePermission,
  onboarding,
  recordingCommand,
  setStatus,
  addHistoryItem,
  retainCorrection,
  setCorrectionBaseline,
  onOverlayMoved,
}: UseDictationOptions) {
  const [raw, setRaw] = useState("");
  const [text, setTextState] = useState("");
  // Stack of previous texts for chained rewrites. Memory only: no history entry and no `localStorage`.
  const [rewriteUndo, setRewriteUndo] = useState<RewriteUndo>(EMPTY_REWRITE_UNDO);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const soundEnabledRef = useRef(settings.recordingSoundEnabled);
  soundEnabledRef.current = settings.recordingSoundEnabled;
  const soundVolumeRef = useRef(settings.recordingSoundVolume);
  soundVolumeRef.current = settings.recordingSoundVolume;
  const playCue = useRef(
    createCuePlayer(
      () => soundEnabledRef.current,
      webAudioTone,
      () => soundVolumeRef.current,
    ),
  ).current;
  const textRef = useRef("");
  textRef.current = text;
  // Last known cursor or selection of the editor. Memory only. A dictation by shortcut finishes while the editor has no focus.
  const selectionRef = useRef<TextSelection | null>(null);
  const lastLanguageRef = useRef<string | null>(null);
  const insertEnabledRef = useRef(settings.insertAtCursorEnabled);
  insertEnabledRef.current = settings.insertAtCursorEnabled;
  const setSelection = useCallback((selection: TextSelection | null) => {
    selectionRef.current = selection;
  }, []);
  const setLastLanguage = useCallback((language: string | null) => {
    lastLanguageRef.current = language;
  }, []);
  // A user edit, a history load or another outside change drops the undo state. Internal streaming uses `setTextState`.
  const sendUndoEvent = useCallback(
    (event: RewriteUndoEvent) => setRewriteUndo((current) => nextRewriteUndo(current, event)),
    [],
  );
  const setText = useCallback(
    (value: string) => {
      sendUndoEvent({ type: "edit" });
      setTextState(value);
    },
    [sendUndoEvent],
  );
  // Profile of the app that was frontmost when the current dictation started. Memory only, never persisted.
  const sessionProfileRef = useRef<Promise<AppProfile | null> | null>(null);
  const recordingKindRef = useRef<"dictation" | "command" | null>(null);
  const pendingStopRef = useRef<"dictation" | "command" | null>(null);
  const generatedWordsRef = useRef(0);
  const stopRef = useRef<Recording | null>(null);
  const preRollRef = useRef<Capture | null>(null);
  const silenceStartedAtRef = useRef<number | null>(null);
  const silenceCountdownRef = useRef<number | null>(null);
  const autoStoppingRef = useRef(false);
  const setSilenceCountdown = useCallback((remainingSeconds: number | null) => {
    if (silenceCountdownRef.current === remainingSeconds) return;
    silenceCountdownRef.current = remainingSeconds;
    const payload: DictationSilenceCountdownEvent = { remainingSeconds };
    void emit(DICTATION_SILENCE_COUNTDOWN_EVENT, payload);
  }, []);
  // Cancels the maximum-recording-length timer. Set while a toggle recording runs, cleared on every stop.
  const recordingLimitCancelRef = useRef<(() => void) | null>(null);
  const rewriteRequestRef = useRef<string | null>(null);
  const cancelRef = useRef<() => void>(() => undefined);
  const dictationRunRef = useRef<DictationRun | null>(null);
  const rewriteCancelledRef = useRef(false);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<RewriteToken>("rewrite-token", (event) => {
        if (event.payload.requestId === rewriteRequestRef.current) {
          const words = event.payload.token.trim().split(/\s+/).filter(Boolean).length;
          generatedWordsRef.current += words;
          setStatus(`Schreibe lokal … ${generatedWordsRef.current} Wörter`);
          setTextState((current) => current + event.payload.token);
        }
      }),
    );
  }, []);
  // A closed overlay or app window must not leave the native timer running after the hook unmounts.
  useEffect(() => {
    return () => recordingLimitCancelRef.current?.();
  }, []);
  const transcribeAndCommit = useCallback(
    async ({
      run,
      wavBase64,
      durationSeconds,
      language,
      tone,
      processing,
      defaultRewriteAction,
    }: {
      run: DictationRun;
      wavBase64: string;
      durationSeconds: number;
      language: Settings["language"];
      tone: Settings["tone"];
      processing: Settings["processing"];
      defaultRewriteAction?: ProfileRewriteAction;
    }): Promise<string | null> => {
      // Only dictation gets the vocabulary prompt. The voice-command path sends none, so fixed command words stay unbiased.
      const transcriptionId = run.begin("cancel_local_transcription");
      let transcription: TranscriptionResponse;
      try {
        transcription = await invoke<TranscriptionResponse>("transcribe_local", {
          request: {
            ...dictationRequest(
              wavBase64,
              language,
              settings.dictionary,
              settings.whisperVocabulary,
            ),
            requestId: transcriptionId,
          },
        });
      } finally {
        run.end(transcriptionId);
      }
      if (run.cancelled) return null;
      const output = transcription.text;
      const detectedLanguage = transcription.language || (language === "auto" ? "de" : language);
      // Start the learned-rule lookup now, so it runs in parallel with the optional correct action. A failure maps to no rules.
      const learnedPromise = activeMemory
        ? invoke<LearnedRule[]>("learned_correction_rules", {
            memory: activeMemory,
            text: output,
          }).catch(() => [] as LearnedRule[])
        : Promise.resolve([] as LearnedRule[]);
      let polished = polishTranscript(
        output,
        tone,
        processing,
        settings.dictionary,
        detectedLanguage,
      );
      if (containsSelfCorrection(output, detectedLanguage)) {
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
            tone,
            processing,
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
      // The cleanup removes a transcript that holds only a known hallucination phrase. Write no empty history entry and paste nothing.
      if (!run.cancelled && !polished.trim()) {
        setStatus("Keine Sprache erkannt — es wurde nichts eingefügt.");
        return null;
      }
      if (
        !run.cancelled &&
        defaultRewriteAction &&
        defaultRewriteAction !== "none" &&
        systemStatus?.activeModelReady
      ) {
        const rewriteId = run.begin("cancel_local_rewrite");
        setStatus("Wird lokal umformuliert …");
        try {
          const rewritten = await invoke<string>("rewrite_local", {
            text: polished,
            action: defaultRewriteAction,
            targetLanguage: detectedLanguage,
            requestId: rewriteId,
            memory: activeMemory,
          });
          if (!run.cancelled && rewritten.trim()) {
            polished = rewritten;
          }
        } catch (error) {
          void invoke("log_diagnostic", {
            message: `[profile-rewrite] failed: ${String(error).slice(0, 500)}`,
          });
        } finally {
          run.end(rewriteId);
        }
      }
      // A cancel keeps the previous editor text and writes no history entry, no baseline and no paste.
      if (!run.commit()) return null;
      // After the commit the text changes, so a later Escape has nothing left to cancel.
      dictationRunRef.current = null;
      const entryId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const placed = applyDictation(
        textRef.current,
        polished,
        insertEnabledRef.current,
        selectionRef.current,
      );
      // An insert into earlier text makes the editor text differ from the polished dictation, so no correction pair applies.
      setCorrectionBaseline(
        editorHoldsOnlyDictation(placed.text, polished) ? { id: entryId, polished } : null,
      );
      setRaw(output);
      lastLanguageRef.current = detectedLanguage;
      sendUndoEvent({ type: "dictation" });
      selectionRef.current = { start: placed.cursor, end: placed.cursor };
      setTextState(placed.text);
      addHistoryItem({
        id: entryId,
        createdAt,
        text: polished,
        raw: output,
        language: detectedLanguage,
        durationSeconds,
      });
      return polished;
    },
    [
      activeMemory,
      addHistoryItem,
      sendUndoEvent,
      setCorrectionBaseline,
      setStatus,
      settings.dictionary,
      settings.whisperVocabulary,
      systemStatus?.activeModelReady,
    ],
  );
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
    setSilenceCountdown(null);
    autoStoppingRef.current = false;
    recordingLimitCancelRef.current?.();
    recordingLimitCancelRef.current = null;
    // The per-app profile chosen at the dictation start replaces tone, processing level and language for this dictation only.
    const profilePromise = sessionProfileRef.current;
    sessionProfileRef.current = null;
    // One run object owns the native requests of this dictation, so Escape can stop all of them.
    const run = new DictationRun((command, requestId) => invoke(command, { requestId }));
    dictationRunRef.current = run;
    retainCorrection(textRef.current);
    let microphoneLost = false;
    // Keep the overlay on screen and switch it to the processing phase: the main window is
    // usually in the background, so the overlay is the only visible proof that local work runs.
    try {
      setBusy(true);
      emitDictationPhase("processing");
      setStatus("Wird vollständig lokal transkribiert …");
      const result = await recorder.finish();
      const { wavBase64, sampleCount, recordedSampleCount, speechDetected } = result;
      microphoneLost = result.microphoneLost;
      if (run.cancelled) return;
      // The capture is closed now, so the stop tone never lands in the recording.
      void playCue("stop");
      const effective = applyProfile(
        { ...settings, autoPaste: settings.autoPasteEnabled },
        await (profilePromise ?? null),
      );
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
      const polished = await transcribeAndCommit({
        run,
        wavBase64,
        durationSeconds,
        language: effective.language,
        tone: effective.tone,
        processing: effective.processing,
        defaultRewriteAction: effective.defaultRewriteAction,
      });
      if (polished === null) return;
      // Hide the overlay before the paste step so it cannot take focus from the target app.
      void invoke("hide_dictation_overlay");
      // The profile of the frontmost app can block the paste. The text then stays in the editor.
      const autoPasteRan = Boolean(effective.autoPaste && systemStatus?.accessibilityGranted);
      if (autoPasteRan) {
        try {
          setStatus(
            `Fertig — wird automatisch in ${pasteTargetLabel(settings.pasteTargetAppPath) ?? "die aktive App"} eingefügt …`,
          );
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
      } else if (shouldAutoCopy(autoPasteRan, settings.autoCopyEnabled)) {
        try {
          await writeText(polished);
          setStatus("Fertig — in die Zwischenablage kopiert");
        } catch {
          setStatus(noPasteStatus(settings.autoPasteEnabled, effective.autoPaste));
        }
      } else {
        setStatus(noPasteStatus(settings.autoPasteEnabled, effective.autoPaste));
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
      else if (microphoneLost) setStatus((current) => microphoneLostStatus(current));
      if (dictationRunRef.current === run) dictationRunRef.current = null;
      setBusy(false);
      void invoke("hide_dictation_overlay");
      emitDictationPhase("idle");
    }
  }, [setSilenceCountdown, settings, systemStatus, transcribeAndCommit]);
  const transcribeWavFile = useCallback(async () => {
    if (busy || recording || stopRef.current || recordingKindRef.current) return;
    let picked: PickedWavFile | null;
    try {
      picked = await invoke<PickedWavFile | null>("pick_wav_file");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    if (!picked || stopRef.current || recordingKindRef.current) return;
    const run = new DictationRun((command, requestId) => invoke(command, { requestId }));
    dictationRunRef.current = run;
    retainCorrection(textRef.current);
    try {
      setBusy(true);
      setStatus(`Transkribiere „${picked.fileName}“ vollständig lokal …`);
      const polished = await transcribeAndCommit({
        run,
        wavBase64: picked.wavBase64,
        durationSeconds: picked.durationSeconds,
        language: settings.language,
        tone: settings.tone,
        processing: settings.processing,
      });
      if (polished === null) return;
      setStatus(`„${picked.fileName}“ lokal transkribiert — bereit zum Kopieren oder Einfügen.`);
    } catch (error) {
      setStatus(
        run.cancelled
          ? "Transkription abgebrochen — der Text bleibt unverändert"
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      if (run.cancelled) setStatus("Transkription abgebrochen — der Text bleibt unverändert");
      if (dictationRunRef.current === run) dictationRunRef.current = null;
      setBusy(false);
    }
  }, [
    busy,
    recording,
    retainCorrection,
    setStatus,
    settings.language,
    settings.processing,
    settings.tone,
    transcribeAndCommit,
  ]);
  // The lost-microphone callback outlives one render, so it calls the newest `stop` through a ref.
  const stopLatestRef = useRef(stop);
  stopLatestRef.current = stop;
  const cancelRecording = useCallback(async () => {
    const recorder = stopRef.current;
    if (!recorder || recordingKindRef.current !== "dictation") return;
    silenceStartedAtRef.current = null;
    setSilenceCountdown(null);
    autoStoppingRef.current = false;
    recordingLimitCancelRef.current?.();
    recordingLimitCancelRef.current = null;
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
  }, [setSilenceCountdown]);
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
  const onOverlayMovedRef = useRef(onOverlayMoved);
  onOverlayMovedRef.current = onOverlayMoved;
  useEffect(() => {
    return disposeWhenUnmounted(listen("dictation-cancel", () => cancelRef.current()));
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(listen("dictation-stop", () => void stopLatestRef.current()));
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<OverlayPosition>("dictation-overlay-moved", (event) => {
        const position = sanitizeOverlayPosition(event.payload);
        if (position) onOverlayMovedRef.current?.(position);
      }),
    );
  }, []);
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
        setSilenceCountdown(null);
        return;
      }
      if (level > 0.025) {
        silenceStartedAtRef.current = null;
        setSilenceCountdown(null);
        return;
      }
      const now = Date.now();
      if (silenceStartedAtRef.current === null) {
        silenceStartedAtRef.current = now;
        setSilenceCountdown(silenceCountdownSeconds(0, settings.silenceSeconds));
        return;
      }
      const silentElapsedMs = now - silenceStartedAtRef.current;
      if (!autoStoppingRef.current && silentElapsedMs >= settings.silenceSeconds * 1000) {
        autoStoppingRef.current = true;
        setSilenceCountdown(null);
        setStatus(`${settings.silenceSeconds} Sekunden Stille erkannt — Aufnahme wird beendet …`);
        void stop();
        return;
      }
      setSilenceCountdown(silenceCountdownSeconds(silentElapsedMs, settings.silenceSeconds));
    },
    [busy, setSilenceCountdown, setStatus, settings.recordingMode, settings.silenceSeconds, stop],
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
      setSilenceCountdown(null);
      autoStoppingRef.current = false;
      const idleCapture = preRollRef.current;
      preRollRef.current = null;
      // An idle pre-roll stream would buffer the start tone, so the tone replaces the pre-roll.
      preRoll = selectPreRoll(idleCapture, soundEnabledRef.current);
      if (idleCapture && !preRoll) void idleCapture.close();
      // The start tone ends before the recording begins, so the microphone never captures it.
      await playCue("start");
      stopRef.current = await recordWav(
        setRecording,
        handleAudioLevel,
        settings.microphoneId,
        settings.audioProcessing,
        preRoll,
        // An unplugged microphone ends the recording. The audio from before the loss is still transcribed.
        () => {
          // A track that ended before the start fires this inside `begin`, before `stopRef` exists: `stop` then sets `pendingStopRef`.
          // `stop` writes the processing status, and its `finally` block adds the "Mikrofon getrennt" prefix.
          if (recordingKindRef.current !== "dictation") return;
          void stopLatestRef.current();
        },
      );
      if (pendingStopRef.current === "dictation") {
        pendingStopRef.current = null;
        await stop();
        return;
      }
      // Push-to-talk already stops on key release and must keep auto-stop disabled, matching the silence
      // timeout guard above; only a toggle recording can be forgotten and needs the hard stop.
      const maxRecordingSeconds =
        settings.recordingMode === "toggle" ? settings.maxRecordingMinutes * 60 : undefined;
      const profilePromise = sessionProfileRef.current;
      emitDictationPhase("listening", maxRecordingSeconds, undefined, settings.recordingMode);
      void profilePromise?.then((profile) => {
        const profileLabel = formatProfileLabel(profile);
        if (
          profileLabel &&
          recordingKindRef.current === "dictation" &&
          sessionProfileRef.current === profilePromise &&
          stopRef.current
        ) {
          emitDictationPhase(
            "listening",
            maxRecordingSeconds,
            profileLabel,
            settings.recordingMode,
          );
        }
      });
      if (maxRecordingSeconds !== undefined) {
        // A forgotten toggle recording would otherwise grow in memory without end, so a hard stop always
        // applies, independent of the silence timeout. The callback reads `stopLatestRef` so a later `stop`
        // redefinition still applies.
        recordingLimitCancelRef.current = scheduleRecordingLimit(maxRecordingSeconds, () => {
          if (recordingKindRef.current !== "dictation") return;
          setStatus(
            `Maximale Aufnahmedauer von ${settings.maxRecordingMinutes} Minuten erreicht — Aufnahme wird automatisch beendet …`,
          );
          void stopLatestRef.current();
        });
      }
      void invoke("show_dictation_overlay", {
        placement: settings.overlayPlacement,
        savedPosition: settings.overlayPosition,
      }).catch(() => undefined);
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
    settings.maxRecordingMinutes,
    settings.recordingMode,
    settings.overlayPlacement,
    settings.overlayPosition,
    playCue,
    setSilenceCountdown,
    stop,
  ]);
  // Pre-roll: keep ~1 s of microphone audio in memory only while the app is idle. A start moves the open stream into the recording,
  // so the buffer is prepended and discarded on stop. Open it only when permission is already granted: passive checks must not trigger a dialog.
  useEffect(() => {
    if (
      !preRollStreamWanted(settings.preRollEnabled, settings.recordingSoundEnabled) ||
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
    settings.recordingSoundEnabled,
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
  async function copy() {
    if (!text) return;
    retainCorrection(text);
    await writeText(text);
    setStatus("Text in die Zwischenablage kopiert — jetzt in jeder App einfügen.");
  }
  async function pasteIntoActiveApp(value: string, restoreWindow = true) {
    const { targetAppPath, allowedApps } = resolvePasteTarget(
      settings.pasteTargetAppPath,
      settings.customAppCommands,
    );
    const target = targetAppPath
      ? pasteTargetLabel(targetAppPath)
      : await invoke<string | null>("frontmost_application_name").catch(() => null);
    await pasteWithClipboardRestore(value, () =>
      invoke("paste_into_active_app", { restoreWindow, targetAppPath, allowedApps }),
    );
    return target;
  }
  /** Pastes a stored history text again. The text stays in the history and the editor is unchanged. */
  async function pasteHistoryText(value: string, restoreWindow = false): Promise<boolean> {
    try {
      const configuredTarget = pasteTargetLabel(settings.pasteTargetAppPath);
      setStatus(
        restoreWindow
          ? `Diktat wird in ${configuredTarget ?? "die zuvor aktive App"} eingefügt …`
          : "Letztes Diktat wird eingefügt …",
      );
      const target = await pasteIntoActiveApp(value, restoreWindow);
      setStatus(
        restoreWindow
          ? configuredTarget
            ? `Diktat in ${configuredTarget} eingefügt`
            : "Diktat in die zuvor aktive App eingefügt"
          : target
            ? `Letztes Diktat in ${target} eingefügt`
            : "Letztes Diktat in die aktive App eingefügt",
      );
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      return false;
    }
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
  /** Runs a built-in action by name, or a user action through the same local worker path. */
  async function rewrite(action: RewriteAction | UserAction) {
    if (!text) return;
    const source = text;
    retainCorrection(source);
    setCorrectionBaseline(null);
    const requestId = crypto.randomUUID();
    rewriteRequestRef.current = requestId;
    rewriteCancelledRef.current = false;
    generatedWordsRef.current = 0;
    sendUndoEvent({ type: "start", source });
    selectionRef.current = null;
    setTextState("");
    setBusy(true);
    setRewriting(true);
    setStatus("Lade lokales Modell …");
    try {
      const rewritten = await invoke<string>("rewrite_local", {
        text: source,
        ...rewriteActionArgs(action, settings.translationLanguage),
        requestId,
        memory: activeMemory,
      });
      const outcome = rewriteOutcome({ cancelled: rewriteCancelledRef.current, source, rewritten });
      setTextState(outcome.text);
      if (rewriteCancelledRef.current) {
        sendUndoEvent({ type: "fail" });
      } else {
        sendUndoEvent({ type: "complete", result: outcome.text });
      }
      setStatus(outcome.status);
    } catch (error) {
      const outcome = rewriteOutcome({
        cancelled: rewriteCancelledRef.current,
        source,
        error: error instanceof Error ? error.message : String(error),
      });
      setTextState(outcome.text);
      sendUndoEvent({ type: "fail" });
      setStatus(outcome.status);
    } finally {
      rewriteRequestRef.current = null;
      setRewriting(false);
      setBusy(false);
    }
  }
  /** Puts the text from before the last completed rewrite back into the editor. */
  function undoRewrite() {
    if (busy || recording) return;
    const restored = undoRestoreText(rewriteUndo);
    if (restored === null) return;
    selectionRef.current = null;
    setTextState(restored);
    sendUndoEvent({ type: "undo" });
    setStatus("Umformulierung rückgängig gemacht");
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

  /** Re-runs deterministic text cleanup on the current raw transcript with the active tone, processing level and dictionary. */
  const repolish = useCallback(() => {
    if (!raw.trim() || busy || recording) return;
    const language =
      lastLanguageRef.current || (settings.language === "auto" ? "de" : settings.language);
    const next = polishTranscript(
      raw,
      settings.tone,
      settings.processing,
      settings.dictionary,
      language,
    );
    if (next === textRef.current) {
      setStatus("Text entspricht bereits den aktuellen Einstellungen");
      return;
    }
    sendUndoEvent({ type: "start", source: textRef.current });
    sendUndoEvent({ type: "complete", result: next });
    selectionRef.current = null;
    setTextState(next);
    setStatus("Text mit aktuellen Einstellungen neu aufbereitet");
  }, [
    busy,
    raw,
    recording,
    sendUndoEvent,
    setStatus,
    settings.dictionary,
    settings.language,
    settings.processing,
    settings.tone,
  ]);

  return {
    raw,
    setRaw,
    setLastLanguage,
    text,
    setText,
    setSelection,
    recording,
    setRecording,
    busy,
    rewriting,
    recordingKindRef,
    pendingStopRef,
    silenceStartedAtRef,
    stopRef,
    stop,
    startRecording,
    toggleRecording,
    transcribeWavFile,
    copy,
    autoPaste,
    pasteHistoryText,
    repolish,
    rewrite,
    cancelRewrite,
    canUndoRewrite: !busy && !recording && undoVisible(rewriteUndo),
    rewriteUndoCount: !busy && !recording ? undoCount(rewriteUndo) : 0,
    rewriteUndoBefore: !busy && !recording ? undoRestoreText(rewriteUndo) : null,
    undoRewrite,
  };
}
