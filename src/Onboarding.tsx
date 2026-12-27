import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  describeInput,
  microphoneLostStatus,
  microphoneStepAction,
  recordWav,
  type AudioProcessing,
  type Recording,
} from "./audio";
import { useMicTest } from "./hooks/useMicTest";
import MicLevelMeter from "./MicLevelMeter";

export const TEST_DICTATION_SAMPLE = "Hallo Voicely, mein lokales Diktat funktioniert.";

type DownloadProgress = { modelId: string; downloadedBytes: number; totalBytes?: number };
type TranscriptionResponse = { text: string; language: string };
type TestDictationPhase = "idle" | "starting" | "recording" | "transcribing";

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
type Props = {
  microphonePermission: string;
  onRequestMicrophone: () => Promise<void>;
  microphones: { deviceId: string; label: string }[];
  microphoneId: string;
  audioProcessing: AudioProcessing;
  accessibilityGranted: boolean;
  onRequestAccessibility: () => Promise<boolean>;
  recordingMode: "toggle" | "pushToTalk";
  onRecordingModeChange: (value: "toggle" | "pushToTalk") => void;
  shortcut: string;
  capturingShortcut: boolean;
  shortcutMessage: string;
  onSetCapturingShortcut: (value: boolean) => void;
  onCaptureShortcut: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onShortcutChange: (value: string) => void;
  onSaveShortcut: () => Promise<boolean>;
  models: TextModel[];
  modelAction: string | null;
  onManageModel: (model: TextModel) => Promise<void>;
  downloadProgress: Record<string, DownloadProgress>;
  onCancelDownload: (modelId: string) => Promise<void>;
  whisperReady?: boolean;
  onStartTestRecording?: (
    onLevel: (level: number) => void,
    onLost: () => void,
  ) => Promise<Recording>;
  onTranscribeTestAudio?: (wavBase64: string) => Promise<string>;
  onFinish: () => void;
};

export default function Onboarding({
  microphonePermission,
  onRequestMicrophone,
  microphones,
  microphoneId,
  audioProcessing,
  accessibilityGranted,
  onRequestAccessibility,
  recordingMode,
  onRecordingModeChange,
  shortcut,
  capturingShortcut,
  shortcutMessage,
  onSetCapturingShortcut,
  onCaptureShortcut,
  onShortcutChange,
  onSaveShortcut,
  models,
  modelAction,
  onManageModel,
  downloadProgress,
  onCancelDownload,
  whisperReady = true,
  onStartTestRecording,
  onTranscribeTestAudio,
  onFinish,
}: Props) {
  const [step, setStep] = useState(0);
  const [testPhase, setTestPhase] = useState<TestDictationPhase>("idle");
  const [testLevel, setTestLevel] = useState(0);
  const [testTranscript, setTestTranscript] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const testRecordingRef = useRef<Recording | null>(null);
  const testSessionRef = useRef(0);
  const [now, setNow] = useState(Date.now());
  const rateSamples = useRef<
    Record<string, { bytes: number; at: number; bytesPerSecond: number; displayedEta?: number }>
  >({});
  useEffect(() => {
    const timestamp = Date.now();
    Object.values(downloadProgress).forEach((progress) => {
      const previous = rateSamples.current[progress.modelId];
      if (!previous || progress.downloadedBytes < previous.bytes) {
        rateSamples.current[progress.modelId] = {
          bytes: progress.downloadedBytes,
          at: timestamp,
          bytesPerSecond: 0,
        };
        return;
      }
      const deltaBytes = progress.downloadedBytes - previous.bytes;
      const deltaSeconds = (timestamp - previous.at) / 1000;
      if (deltaBytes > 0 && deltaSeconds > 0)
        rateSamples.current[progress.modelId] = {
          ...previous,
          bytes: progress.downloadedBytes,
          at: timestamp,
          bytesPerSecond: previous.bytesPerSecond
            ? previous.bytesPerSecond * 0.7 + (deltaBytes / deltaSeconds) * 0.3
            : deltaBytes / deltaSeconds,
        };
    });
  }, [downloadProgress]);
  useEffect(() => {
    if (!modelAction) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [modelAction]);
  // The test runs only while the microphone step is open. Leaving the step stops the stream.
  const micTest = useMicTest(
    step === 1 && microphonePermission === "granted",
    microphoneId,
    audioProcessing,
  );
  useEffect(() => {
    return () => {
      testSessionRef.current += 1;
      const active = testRecordingRef.current;
      testRecordingRef.current = null;
      if (active) void active.discard().catch(() => undefined);
    };
  }, []);
  const discardTestRecording = () => {
    testSessionRef.current += 1;
    const active = testRecordingRef.current;
    testRecordingRef.current = null;
    if (active) void active.discard().catch(() => undefined);
    setTestPhase("idle");
    setTestLevel(0);
  };
  const startTestDictation = async () => {
    if (testPhase !== "idle" || !whisperReady) return;
    const session = ++testSessionRef.current;
    setTestPhase("starting");
    setTestError(null);
    setTestLevel(0);
    try {
      const startRecording =
        onStartTestRecording ??
        ((onLevel: (level: number) => void, onLost: () => void) =>
          recordWav(() => undefined, onLevel, microphoneId, audioProcessing, undefined, onLost));
      const activeRecording = await startRecording(
        (level) => {
          if (testSessionRef.current === session) setTestLevel(level);
        },
        () => {
          if (testSessionRef.current !== session) return;
          const lost = testRecordingRef.current;
          testRecordingRef.current = null;
          if (lost) void lost.discard().catch(() => undefined);
          setTestPhase("idle");
          setTestLevel(0);
          setTestError(microphoneLostStatus("Probe-Diktat abgebrochen."));
        },
      );
      if (testSessionRef.current !== session) {
        void activeRecording.discard().catch(() => undefined);
        return;
      }
      testRecordingRef.current = activeRecording;
      setTestPhase("recording");
    } catch (error) {
      if (testSessionRef.current !== session) return;
      setTestPhase("idle");
      setTestLevel(0);
      setTestError(`Mikrofon konnte nicht gestartet werden: ${String(error)}`);
    }
  };
  const stopTestDictation = async () => {
    const activeRecording = testRecordingRef.current;
    if (!activeRecording || testPhase !== "recording") return;
    const session = testSessionRef.current;
    testRecordingRef.current = null;
    setTestPhase("transcribing");
    setTestLevel(0);
    setTestError(null);
    try {
      const audio = await activeRecording.finish();
      if (testSessionRef.current !== session) return;
      if (audio.microphoneLost) {
        setTestPhase("idle");
        setTestError(microphoneLostStatus("Probe-Diktat abgebrochen."));
        return;
      }
      if (!audio.speechDetected || audio.sampleCount === 0) {
        setTestPhase("idle");
        setTestError("Keine Sprache erkannt. Bitte sprich den Beispielsatz noch einmal.");
        return;
      }
      const transcribe =
        onTranscribeTestAudio ??
        (async (wavBase64: string) => {
          const response = await invoke<TranscriptionResponse>("transcribe_local", {
            request: { wavBase64, language: "de" },
          });
          return response.text;
        });
      const text = (await transcribe(audio.wavBase64)).trim();
      if (testSessionRef.current !== session) return;
      if (!text) {
        setTestPhase("idle");
        setTestError("Kein Text erkannt. Bitte versuche es noch einmal.");
        return;
      }
      setTestTranscript(text);
      setTestPhase("idle");
    } catch (error) {
      if (testSessionRef.current !== session) return;
      setTestPhase("idle");
      setTestError(`Lokale Transkription fehlgeschlagen: ${String(error)}`);
    }
  };
  const handleBack = () => {
    discardTestRecording();
    setStep((current) => Math.max(0, current - 1));
  };
  const handleFinish = () => {
    discardTestRecording();
    onFinish();
  };
  const labels = [
    "Willkommen",
    "Mikrofon",
    "Shortcut",
    "Bedienungshilfen",
    "Schreibmodell",
    "Probe-Diktat",
  ];
  const next = () => setStep((current) => Math.min(current + 1, labels.length - 1));
  const currentModel = models.find((model) => model.active);
  const formatBytes = (bytes: number) =>
    bytes >= 1_000_000_000
      ? `${(bytes / 1_000_000_000).toFixed(2)} GB`
      : `${Math.max(0, bytes / 1_000_000).toFixed(0)} MB`;
  const formatRemaining = (seconds: number) =>
    seconds >= 3600
      ? `${Math.ceil(seconds / 3600)} Std.`
      : seconds >= 60
        ? `${Math.ceil(seconds / 60)} Min.`
        : `${Math.max(1, Math.ceil(seconds))} Sek.`;
  return (
    <div
      className="onboarding-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Voicely einrichten"
    >
      <section className="onboarding">
        <div className="onboarding-progress">
          {labels.map((label, index) => (
            <span key={label} className={index <= step ? "progress-dot active" : "progress-dot"} />
          ))}
          <small>
            {step + 1} / {labels.length}
          </small>
        </div>
        {step === 0 && (
          <>
            <p className="eyebrow">WILLKOMMEN BEI VOICELY</p>
            <h2>
              Schreibe mit deiner Stimme.
              <br />
              <em>Ganz lokal.</em>
            </h2>
            <p>
              Wir richten Mikrofon, Aufnahme-Shortcut und optional dein lokales Schreibmodell ein.
              Diktate verlassen dein Gerät nicht.
            </p>
            <button className="onboarding-primary" onClick={next}>
              Einrichtung starten
            </button>
          </>
        )}
        {step === 1 && (
          <>
            <p className="eyebrow">SCHRITT 1 · MIKROFON</p>
            <h2>
              Erlaube den
              <br />
              <em>Mikrofonzugriff.</em>
            </h2>
            <p>
              {microphonePermission === "granted"
                ? "Der Mikrofonzugriff ist erteilt. Du kannst jederzeit mit lokalen Diktaten beginnen."
                : "Voicely benötigt das Mikrofon ausschließlich für deine lokalen Diktate. Die Freigabe kannst du später in macOS widerrufen."}
            </p>
            {microphonePermission === "granted" && (
              <div className="mic-test">
                <p className="mic-test-device">
                  Eingang: <strong>{describeInput(microphones, microphoneId)}</strong>
                </p>
                <MicLevelMeter level={micTest.level} />
                {micTest.error ? (
                  <p className="mic-test-hint" role="alert">
                    Das Mikrofon lässt sich nicht öffnen. Prüfe das Eingabegerät.
                  </p>
                ) : micTest.quiet ? (
                  <p className="mic-test-hint" role="alert">
                    Kein Signal. Prüfe, ob das Mikrofon stummgeschaltet ist und ob der richtige
                    Eingang gewählt ist. Sprich zum Testen einen Satz.
                  </p>
                ) : (
                  <p className="mic-test-hint">Sprich einen Satz. Die Balken zeigen den Pegel.</p>
                )}
              </div>
            )}
            <button
              className="onboarding-primary"
              onClick={async () => {
                if (microphoneStepAction(microphonePermission) === "continue") next();
                else await onRequestMicrophone();
              }}
            >
              {microphonePermission === "granted" ? "Weiter" : "Mikrofon erlauben"}
            </button>
            <button className="onboarding-secondary" onClick={next}>
              Später einrichten
            </button>
          </>
        )}
        {step === 2 && (
          <>
            <p className="eyebrow">SCHRITT 2 · SHORTCUT</p>
            <h2>
              Deine Taste für
              <br />
              <em>ein neues Diktat.</em>
            </h2>
            <p>
              {recordingMode === "pushToTalk"
                ? "Halte die Tastenkombination zum Aufnehmen gedrückt und lasse sie zum Transkribieren los."
                : "Diese Tastenkombination startet und stoppt die Aufnahme appübergreifend."}
            </p>
            <select
              className="onboarding-input"
              value={recordingMode}
              onChange={(event) =>
                onRecordingModeChange(event.target.value as "toggle" | "pushToTalk")
              }
            >
              <option value="toggle">Toggle — drücken zum Starten/Stoppen</option>
              <option value="pushToTalk">Push-to-talk — gedrückt halten</option>
            </select>
            <input
              className={
                capturingShortcut
                  ? "onboarding-input shortcut-recorder capturing"
                  : "onboarding-input shortcut-recorder"
              }
              value={capturingShortcut ? "Tastenkombination drücken …" : shortcut}
              readOnly
              onFocus={() => onSetCapturingShortcut(true)}
              onClick={() => onSetCapturingShortcut(true)}
              onKeyDown={onCaptureShortcut}
              onBlur={() => onSetCapturingShortcut(false)}
              aria-label="Aufnahme-Shortcut aufnehmen"
            />
            {shortcutMessage && <p className="shortcut-message">{shortcutMessage}</p>}
            <button
              className="onboarding-primary"
              onClick={async () => {
                if (await onSaveShortcut()) next();
              }}
            >
              Speichern und weiter
            </button>
            <button className="onboarding-secondary" onClick={next}>
              Später einrichten
            </button>
          </>
        )}
        {step === 3 && (
          <>
            <p className="eyebrow">SCHRITT 3 · AUTO-PASTE</p>
            <h2>
              Füge fertige Texte
              <br />
              <em>automatisch ein.</em>
            </h2>
            <p>
              {accessibilityGranted
                ? "Bedienungshilfen sind aktiviert. Fertige Diktate werden standardmäßig in die aktive App eingefügt."
                : "Für automatisches Einfügen benötigt Voicely die macOS-Bedienungshilfen. Du kannst dies später jederzeit in den Einstellungen ändern."}
            </p>
            <button
              className="onboarding-primary"
              onClick={async () => {
                if (accessibilityGranted || (await onRequestAccessibility())) next();
              }}
            >
              {accessibilityGranted ? "Weiter" : "Bedienungshilfen erlauben"}
            </button>
            <button className="onboarding-secondary" onClick={next}>
              Später einrichten
            </button>
          </>
        )}
        {step === 4 && (
          <>
            <p className="eyebrow">SCHRITT 4 · SCHREIBMODELL</p>
            <h2>
              Optional besser
              <br />
              <em>formulieren lassen.</em>
            </h2>
            <p>
              Wähle ein Modell für lokale Funktionen wie „Kürzen“, „Als E-Mail“ oder
              „Professioneller“. Der Download erfolgt nur nach deiner Auswahl.
            </p>
            <div className="onboarding-models">
              {models.slice(0, 2).map((model) => {
                const progress = downloadProgress[model.id];
                const downloading = modelAction === model.id && !model.installed;
                const percent = progress?.totalBytes
                  ? Math.min(
                      100,
                      Math.round((progress.downloadedBytes / progress.totalBytes) * 100),
                    )
                  : undefined;
                const sample = rateSamples.current[model.id];
                const calculatedRemaining =
                  progress?.totalBytes && sample?.bytesPerSecond > 0
                    ? (progress.totalBytes - progress.downloadedBytes) / sample.bytesPerSecond
                    : undefined;
                const remaining =
                  calculatedRemaining !== undefined && Number.isFinite(calculatedRemaining)
                    ? Math.max(
                        0,
                        sample?.displayedEta === undefined
                          ? calculatedRemaining
                          : Math.min(calculatedRemaining, sample.displayedEta),
                      )
                    : undefined;
                if (sample && remaining !== undefined) sample.displayedEta = remaining;
                void now;
                return (
                  <div
                    key={model.id}
                    className={model.active ? "onboarding-model active-model" : "onboarding-model"}
                  >
                    <button
                      onClick={() => void onManageModel(model)}
                      disabled={modelAction !== null}
                    >
                      <strong>
                        {model.name}
                        {model.active && " · Aktiv"}
                      </strong>
                      <span>
                        {model.description} · {(model.sizeMb / 1000).toFixed(1)} GB
                      </span>
                      <b>
                        {downloading
                          ? percent === 100
                            ? "Prüfsumme wird überprüft …"
                            : percent !== undefined
                              ? `${percent}% geladen`
                              : "Download wird gestartet …"
                          : model.installed
                            ? "Aktivieren"
                            : "Herunterladen"}
                      </b>
                    </button>
                    {downloading && (
                      <>
                        <div className="onboarding-download">
                          <i style={{ width: `${percent ?? 0}%` }} />
                          <small>
                            {progress?.totalBytes
                              ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}${remaining !== undefined && Number.isFinite(remaining) ? ` · noch ca. ${formatRemaining(remaining)}` : ""}`
                              : progress?.downloadedBytes
                                ? `${formatBytes(progress.downloadedBytes)} geladen`
                                : "Verbindung wird hergestellt …"}
                          </small>
                        </div>
                        <button
                          className="onboarding-cancel"
                          onClick={() => void onCancelDownload(model.id)}
                        >
                          Download abbrechen
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {currentModel && (
              <p className="onboarding-model-ready">
                ✓ {currentModel.name} ist lokal aktiviert. Du kannst jetzt mit diesem Modell
                fortfahren.
              </p>
            )}
            <button className="onboarding-primary" onClick={next} disabled={modelAction !== null}>
              {modelAction
                ? "Modell wird vorbereitet …"
                : currentModel
                  ? `Mit ${currentModel.name.replace(" — ", " ")} fortfahren`
                  : "Ohne Modell fortfahren"}
            </button>
          </>
        )}
        {step === 5 && (
          <>
            <p className="eyebrow">SCHRITT 5 · PROBE-DIKTAT</p>
            <h2>
              Probiere dein erstes
              <br />
              <em>lokales Diktat.</em>
            </h2>
            <p>
              {currentModel ? `${currentModel.name} ist als lokales Schreibmodell aktiv. ` : ""}
              Sprich den Beispielsatz kurz ein. Das Transkript erscheint direkt hier — ohne Verlauf
              und ohne Auto-Paste.
            </p>
            <div className="onboarding-test">
              <div>
                <span className="onboarding-test-label">Beispielsatz</span>
                <p className="onboarding-test-sample">„{TEST_DICTATION_SAMPLE}“</p>
              </div>
              {testPhase === "recording" && <MicLevelMeter level={testLevel} />}
              <div className="onboarding-test-actions">
                <button
                  type="button"
                  className={
                    testPhase === "recording"
                      ? "onboarding-test-record recording"
                      : "onboarding-test-record"
                  }
                  disabled={
                    !whisperReady || testPhase === "starting" || testPhase === "transcribing"
                  }
                  onClick={() => {
                    if (testPhase === "recording") void stopTestDictation();
                    else void startTestDictation();
                  }}
                >
                  {testPhase === "recording"
                    ? "Aufnahme stoppen"
                    : testPhase === "transcribing"
                      ? "Transkribiere lokal …"
                      : testPhase === "starting"
                        ? "Mikrofon wird gestartet …"
                        : "Probe-Diktat starten"}
                </button>
              </div>
              {!whisperReady && (
                <p className="onboarding-test-status" role="status">
                  Lokale Spracherkennung wird noch vorbereitet … Du kannst diesen Schritt auch
                  überspringen.
                </p>
              )}
              {testPhase === "recording" && (
                <p className="onboarding-test-status" role="status">
                  Aufnahme läuft … Sprich den Beispielsatz und klicke auf „Aufnahme stoppen“.
                </p>
              )}
              {testPhase === "transcribing" && (
                <p className="onboarding-test-status" role="status">
                  Transkribiere lokal mit Whisper …
                </p>
              )}
              {testError && (
                <p className="onboarding-test-error" role="alert">
                  {testError}
                </p>
              )}
              {testTranscript !== null && (
                <div className="onboarding-test-result" role="status" aria-live="polite">
                  <span className="onboarding-test-label">Erkanntes Transkript</span>
                  <p>{testTranscript}</p>
                </div>
              )}
            </div>
            {testTranscript !== null ? (
              <button className="onboarding-primary" onClick={handleFinish}>
                Einrichtung abschließen
              </button>
            ) : (
              <button className="onboarding-secondary" onClick={handleFinish}>
                Überspringen &amp; starten
              </button>
            )}
          </>
        )}
        {step > 0 && (
          <button className="onboarding-back" onClick={handleBack}>
            ← Zurück
          </button>
        )}
      </section>
    </div>
  );
}
