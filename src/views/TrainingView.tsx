import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { microphoneLostStatus, recordWav, type Recording } from "../audio";
import type { MemoryConfig } from "../correctionMemory";
import type { Settings } from "../settings";
import { mergeDictionaryImport, polishTranscript } from "../text";
import {
  extractTrainingSuggestions,
  getTrainingPrompts,
  wordMatchAccuracy,
  type TrainingLanguage,
  type TrainingSuggestion,
} from "../training";
import { addTerm, dictationRequest } from "../vocabulary";
import { diffWords } from "../wordDiff";

type TranscriptionResponse = { text: string; language: string };

type TrainingViewProps = {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  ready: boolean;
  disabled: boolean;
  activeMemory: MemoryConfig | null;
};

/**
 * Local dictation training mode with guided German and English practice rounds.
 * Training rounds never write to dictation history and never trigger auto-paste.
 */
export default function TrainingView({
  settings,
  update,
  ready,
  disabled,
  activeMemory,
}: TrainingViewProps) {
  const [language, setLanguage] = useState<TrainingLanguage>(() =>
    settings.language === "en" ? "en" : "de",
  );
  const [roundIndex, setRoundIndex] = useState(0);
  const [customPrompt, setCustomPrompt] = useState("");
  const [trainingRecording, setTrainingRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [corrected, setCorrected] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [hindsightSending, setHindsightSending] = useState(false);
  const recordingRef = useRef<Recording | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void recordingRef.current?.discard().catch(() => undefined);
      recordingRef.current = null;
    };
  }, []);

  const prompts = getTrainingPrompts(language);
  const roundNumber = (roundIndex % prompts.length) + 1;
  const activePrompt = prompts[roundNumber - 1];
  const roundLabel = `Runde ${roundNumber} von ${prompts.length} · ${activePrompt.category}`;
  const effectiveTarget = customPrompt.trim() || activePrompt.text;

  const diffTokens = useMemo(
    () => (transcript !== null ? diffWords(transcript, corrected) : []),
    [transcript, corrected],
  );

  const accuracy = useMemo(
    () => (transcript !== null ? wordMatchAccuracy(corrected, transcript) : null),
    [transcript, corrected],
  );

  const suggestions = useMemo(
    () => (transcript !== null ? extractTrainingSuggestions(transcript, corrected) : []),
    [transcript, corrected],
  );

  const canStart = ready && !disabled && !transcribing && effectiveTarget.length > 0;

  function clearRoundResult() {
    setTranscript(null);
    setCorrected("");
    setStatusMessage("");
    setFeedbackMessage("");
  }

  function handleLanguageChange(nextLanguage: TrainingLanguage) {
    if (trainingRecording || transcribing) return;
    setLanguage(nextLanguage);
    setRoundIndex(0);
    clearRoundResult();
  }

  function handleRepeatRound() {
    if (trainingRecording || transcribing) return;
    clearRoundResult();
  }

  function handleNextRound() {
    if (trainingRecording || transcribing) return;
    setCustomPrompt("");
    setRoundIndex((current) => (current + 1) % prompts.length);
    clearRoundResult();
  }

  async function toggleTrainingRecording() {
    if (trainingRecording) {
      const currentRecording = recordingRef.current;
      recordingRef.current = null;
      setTrainingRecording(false);
      if (!currentRecording) return;

      setTranscribing(true);
      setStatusMessage("Transkribiere Übungsrunde lokal …");
      setFeedbackMessage("");
      try {
        const audio = await currentRecording.finish();
        if (!mountedRef.current) return;
        if (audio.microphoneLost) {
          setStatusMessage(microphoneLostStatus("Übungsrunde abgebrochen."));
          return;
        }
        if (!audio.speechDetected || audio.sampleCount === 0) {
          setStatusMessage("Keine Sprache erkannt. Bitte noch einmal versuchen.");
          return;
        }
        const response = await invoke<TranscriptionResponse>("transcribe_local", {
          request: dictationRequest(
            audio.wavBase64,
            language,
            settings.dictionary,
            settings.whisperVocabulary,
          ),
        });
        if (!mountedRef.current) return;
        const polished = polishTranscript(
          response.text,
          settings.tone,
          settings.processing,
          settings.dictionary,
          language,
        );
        setTranscript(polished);
        setCorrected(effectiveTarget);
        setStatusMessage("Runde ausgewertet (lokal, ohne Verlauf und ohne Auto-Paste).");
      } catch (error) {
        if (!mountedRef.current) return;
        setStatusMessage(`Fehler bei der Übungsrunde: ${String(error)}`);
      } finally {
        if (mountedRef.current) setTranscribing(false);
      }
      return;
    }

    if (!canStart) return;
    setFeedbackMessage("");
    setStatusMessage("Mikrofon wird gestartet …");
    try {
      const activeRecording = await recordWav(
        () => undefined,
        () => undefined,
        settings.microphoneId,
        settings.audioProcessing,
      );
      if (!mountedRef.current) {
        void activeRecording.discard().catch(() => undefined);
        return;
      }
      recordingRef.current = activeRecording;
      setTrainingRecording(true);
      setStatusMessage("Aufnahme läuft … Sprich den Übungssatz vor und stoppe danach.");
    } catch (error) {
      if (!mountedRef.current) return;
      setStatusMessage(`Mikrofon konnte nicht gestartet werden: ${String(error)}`);
    }
  }

  function handleSaveDictionaryRule(suggestion: TrainingSuggestion) {
    const rule = `${suggestion.spoken} => ${suggestion.written}`;
    const result = mergeDictionaryImport(settings.dictionary, rule);
    if (result.added > 0) {
      update("dictionary", result.dictionary);
      setFeedbackMessage(`Wörterbuch-Regel gespeichert: ${rule}`);
    } else if (result.skippedDuplicates > 0) {
      setFeedbackMessage(`Regel für „${suggestion.spoken}“ ist bereits im Wörterbuch.`);
    } else {
      setFeedbackMessage(`Regel konnte nicht gespeichert werden: ${rule}`);
    }
  }

  function handleAddVocabularyTerm(term: string) {
    const change = addTerm(settings.whisperVocabulary, term);
    if (change.message) {
      setFeedbackMessage(change.message);
      return;
    }
    update("whisperVocabulary", change.terms);
    setFeedbackMessage(`Begriff „${term}“ zum Whisper-Vokabular hinzugefügt.`);
  }

  async function handleSendToHindsight() {
    if (!activeMemory || transcript === null) return;
    const polished = transcript.trim();
    const edited = corrected.trim();
    if (!polished || !edited || polished === edited) {
      setFeedbackMessage("Keine Abweichung zum Senden an Hindsight vorhanden.");
      return;
    }
    setHindsightSending(true);
    setFeedbackMessage("Korrektur wird lokal an Hindsight gesendet …");
    try {
      await invoke<boolean>("retain_correction_memory", {
        memory: activeMemory,
        documentId: `training-${Date.now()}`,
        polished,
        edited,
      });
      if (!mountedRef.current) return;
      setFeedbackMessage("Korrekturpaar lokal an Hindsight gesendet.");
    } catch (error) {
      if (!mountedRef.current) return;
      setFeedbackMessage(`Hindsight-Übertragung fehlgeschlagen: ${String(error)}`);
    } finally {
      if (mountedRef.current) setHindsightSending(false);
    }
  }

  return (
    <details className="training">
      <summary>
        Diktat-Training <span>⌄</span>
      </summary>
      <p className="training-intro">
        Übe Namen, Fachbegriffe und Zahlen in kurzen lokalen Runden und übernimm Korrekturen direkt
        ins Wörterbuch oder Whisper-Vokabular. Trainingsrunden speichern keinen Verlauf und lösen
        kein Auto-Paste aus.
      </p>

      <div className="training-controls">
        <label className="training-field">
          Sprache
          <select
            value={language}
            disabled={trainingRecording || transcribing}
            onChange={(event) => handleLanguageChange(event.target.value as TrainingLanguage)}
          >
            <option value="de">Deutsch</option>
            <option value="en">Englisch</option>
          </select>
        </label>
        <label className="training-field training-custom-field">
          Eigener Übungssatz (optional)
          <input
            type="text"
            value={customPrompt}
            disabled={trainingRecording || transcribing}
            placeholder="Eigenen Satz mit Fachbegriffen oder Namen eingeben …"
            onChange={(event) => {
              setCustomPrompt(event.target.value);
              if (transcript !== null) setCorrected(event.target.value.trim() || activePrompt.text);
            }}
          />
        </label>
      </div>

      <div className="training-prompt-card">
        <div className="training-prompt-meta">
          <span className="training-badge">
            {customPrompt.trim() ? "Eigener Satz" : roundLabel}
          </span>
          {accuracy !== null && (
            <span className="training-score" data-high={accuracy >= 90 ? "true" : "false"}>
              Trefferquote: {accuracy} %
            </span>
          )}
        </div>
        <p className="training-prompt-text">{effectiveTarget}</p>
      </div>

      <div className="training-actions">
        <button
          type="button"
          className={trainingRecording ? "training-record active" : "training-record"}
          disabled={!trainingRecording && !canStart}
          onClick={() => void toggleTrainingRecording()}
        >
          {trainingRecording
            ? "Aufnahme stoppen"
            : transcribing
              ? "Wird ausgewertet …"
              : "Übungsrunde aufnehmen"}
        </button>
        <button
          type="button"
          className="training-secondary"
          disabled={trainingRecording || transcribing || transcript === null}
          onClick={handleRepeatRound}
        >
          Runde wiederholen
        </button>
        <button
          type="button"
          className="training-secondary"
          disabled={trainingRecording || transcribing}
          onClick={handleNextRound}
        >
          Nächste Runde
        </button>
      </div>

      {statusMessage && <p className="training-status">{statusMessage}</p>}

      {transcript !== null && (
        <div className="training-result">
          <div className="training-block">
            <span className="training-label">Erkanntes Transkript</span>
            <p className="training-transcript">{transcript || "—"}</p>
          </div>

          <div className="training-block">
            <span className="training-label">Wortvergleich (Transkript → Zieltext)</span>
            <div className="word-diff" aria-label="Wortvergleich">
              {diffTokens.length === 0 ? (
                <span>—</span>
              ) : (
                diffTokens.map((token, index) => {
                  if (token.kind === "removed") {
                    return (
                      <del key={`${index}-${token.text}`} className="diff-removed">
                        {token.text}
                      </del>
                    );
                  }
                  if (token.kind === "added") {
                    return (
                      <ins key={`${index}-${token.text}`} className="diff-added">
                        {token.text}
                      </ins>
                    );
                  }
                  return (
                    <span key={`${index}-${token.text}`} className="diff-equal">
                      {token.text}
                    </span>
                  );
                })
              )}
            </div>
          </div>

          <label className="training-block">
            <span className="training-label">Korrigierter Zieltext (optional anpassbar)</span>
            <textarea
              className="training-corrected-input"
              rows={2}
              value={corrected}
              onChange={(event) => setCorrected(event.target.value)}
            />
          </label>

          {suggestions.length > 0 && (
            <div className="training-suggestions">
              <span className="training-label">Vorgeschlagene Korrekturen</span>
              <ul className="training-suggestion-list">
                {suggestions.map((suggestion) => (
                  <li
                    key={`${suggestion.spoken}=>${suggestion.written}`}
                    className="training-suggestion-item"
                  >
                    <code>
                      {suggestion.spoken} =&gt; {suggestion.written}
                    </code>
                    <span className="training-suggestion-buttons">
                      <button
                        type="button"
                        className="training-chip"
                        onClick={() => handleSaveDictionaryRule(suggestion)}
                      >
                        Ins Wörterbuch
                      </button>
                      <button
                        type="button"
                        className="training-chip"
                        onClick={() => handleAddVocabularyTerm(suggestion.written)}
                      >
                        + „{suggestion.written}“ ins Vokabular
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeMemory && transcript.trim() !== corrected.trim() && (
            <div className="training-hindsight">
              <button
                type="button"
                className="training-secondary"
                disabled={hindsightSending}
                onClick={() => void handleSendToHindsight()}
              >
                {hindsightSending
                  ? "Sende an Hindsight …"
                  : "Korrektur an lokales Hindsight senden"}
              </button>
            </div>
          )}
        </div>
      )}

      {feedbackMessage && (
        <p className="training-feedback" role="status">
          {feedbackMessage}
        </p>
      )}
    </details>
  );
}
