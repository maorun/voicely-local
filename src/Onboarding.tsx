import { useEffect, useRef, useState } from "react";
import { describeInput, microphoneStepAction, type AudioProcessing } from "./audio";
import { useMicTest } from "./hooks/useMicTest";
import MicLevelMeter from "./MicLevelMeter";

type DownloadProgress = { modelId: string; downloadedBytes: number; totalBytes?: number };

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
  onFinish,
}: Props) {
  const [step, setStep] = useState(0);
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
  const labels = [
    "Willkommen",
    "Mikrofon",
    "Shortcut",
    "Bedienungshilfen",
    "Schreibmodell",
    "Fertig",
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
            <p className="eyebrow">EINRICHTUNG ABGESCHLOSSEN</p>
            <h2>
              Bereit, wenn
              <br />
              <em>du es bist.</em>
            </h2>
            <p>
              {currentModel
                ? `${currentModel.name} ist als lokales Schreibmodell aktiv.`
                : "Du kannst ein Schreibmodell später in den Einstellungen herunterladen."}{" "}
              Starte dein erstes Diktat über den Aufnahmeknopf oder deinen Shortcut.
            </p>
            <button className="onboarding-primary" onClick={onFinish}>
              Voicely öffnen
            </button>
          </>
        )}
        {step > 0 && step < 5 && (
          <button className="onboarding-back" onClick={() => setStep((current) => current - 1)}>
            ← Zurück
          </button>
        )}
      </section>
    </div>
  );
}
