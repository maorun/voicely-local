import {
  downloadPercent,
  formatBytes,
  interruptedDownloads,
  totalModelStorageBytes,
} from "../models";
import type { ModelManagerState } from "../hooks/useModelManager";
import { TEXT_MODEL_IDLE_MINUTES, type TextModelIdleMinutes } from "../settings";
import { whisperActionPresentation } from "../whisperModels";

type ModelManagerProps = {
  models: ModelManagerState;
  wifiOnlyDownloads: boolean;
  onWifiOnlyDownloadsChange: (enabled: boolean) => void;
  textModelIdleMinutes: TextModelIdleMinutes;
  onTextModelIdleMinutesChange: (minutes: TextModelIdleMinutes) => void;
  whisperIdleMinutes: TextModelIdleMinutes;
  onWhisperIdleMinutesChange: (minutes: TextModelIdleMinutes) => void;
  open?: boolean;
};

/** Renders the Whisper and local text model sections of the settings. */
export default function ModelManager({
  models,
  wifiOnlyDownloads,
  onWifiOnlyDownloadsChange,
  textModelIdleMinutes,
  onTextModelIdleMinutesChange,
  whisperIdleMinutes,
  onWhisperIdleMinutesChange,
  open,
}: ModelManagerProps) {
  const {
    textModels,
    modelAction,
    modelMessage,
    downloadProgress,
    whisperModels,
    whisperAction,
    whisperMessage,
    manageModel,
    cancelModelDownload,
    deleteModel,
    manageWhisperModel,
    cancelWhisperModelDownload,
    deleteWhisperModel,
    discardPartialDownload,
    discardingModelId,
    textModelLoaded,
    whisperModelLoaded,
    unloadModel,
    unloadWhisper,
  } = models;
  const busy = modelAction !== null || whisperAction !== null || discardingModelId !== null;
  const running = (id: string) => modelAction === id || whisperAction?.modelId === id;
  const interrupted = [
    ...interruptedDownloads(whisperModels).map((entry) => ({ ...entry, kind: "whisper" as const })),
    ...interruptedDownloads(textModels).map((entry) => ({ ...entry, kind: "text" as const })),
  ].filter((entry) => !running(entry.model.id));
  const totalStorageBytes = totalModelStorageBytes(whisperModels, textModels);
  return (
    <>
      <p className="model-storage-summary" aria-live="polite">
        {totalStorageBytes > 0
          ? `Lokaler Modellspeicher: ${formatBytes(totalStorageBytes)}`
          : "Lokaler Modellspeicher: 0 MB (nur integriertes Whisper Small)"}
      </p>
      {interrupted.length > 0 && (
        <section className="interrupted-downloads" aria-label="Unterbrochene Downloads">
          <h3>Unterbrochene Downloads</h3>
          <div className="model-list">
            {interrupted.map(({ model, percent, kind }) => (
              <div className="model" key={model.id}>
                <div>
                  <strong>{model.name}</strong>
                  <span>
                    {formatBytes(model.partialBytes)} geladen
                    {percent !== undefined && ` · ca. ${percent}%`}
                  </span>
                </div>
                <button
                  onClick={() =>
                    void (kind === "text" ? manageModel(model) : manageWhisperModel(model))
                  }
                  disabled={busy}
                >
                  Fortsetzen
                </button>
                <button
                  className="delete-model"
                  onClick={() => void discardPartialDownload(model, kind)}
                  disabled={busy}
                >
                  Verwerfen
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      <details open={open}>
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
            const percent = downloadPercent(progress);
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
            checked={wifiOnlyDownloads}
            onChange={(event) => onWifiOnlyDownloadsChange(event.target.checked)}
          />{" "}
          Große Modelldownloads nur über WLAN{" "}
          <span>Verhindert versehentliche Downloads über mobile Hotspots.</span>
        </label>
        <label className="wifi-only">
          Whisper-Modell im Speicher halten für{" "}
          <select
            value={whisperIdleMinutes}
            onChange={(event) =>
              onWhisperIdleMinutesChange(Number(event.target.value) as TextModelIdleMinutes)
            }
          >
            {TEXT_MODEL_IDLE_MINUTES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} {minutes === 1 ? "Minute" : "Minuten"}
              </option>
            ))}
          </select>{" "}
          <span>Danach gibt die App den Speicher des Whisper-Modells frei.</span>
        </label>
        <button onClick={() => void unloadWhisper()} disabled={!whisperModelLoaded}>
          Whisper-Modell entladen
        </button>
      </details>
      <details open={open}>
        <summary>
          Lokale Schreibmodelle <span>⌄</span>
        </summary>
        <p>
          Optional für freie Umformulierungen wie „kürzer“, „professioneller“ oder „als E-Mail“. Die
          Modelle werden erst nach deiner Auswahl heruntergeladen und verbleiben auf diesem Gerät.
        </p>
        <div className="model-list">
          {textModels.map((model) => {
            const progress = downloadProgress[model.id];
            const downloading = modelAction === model.id && !model.installed;
            const percent = downloadPercent(progress);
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
        <label className="wifi-only">
          Textmodell im Speicher halten für{" "}
          <select
            value={textModelIdleMinutes}
            onChange={(event) =>
              onTextModelIdleMinutesChange(Number(event.target.value) as TextModelIdleMinutes)
            }
          >
            {TEXT_MODEL_IDLE_MINUTES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} {minutes === 1 ? "Minute" : "Minuten"}
              </option>
            ))}
          </select>{" "}
          <span>Danach gibt die App den Speicher des Textmodells frei.</span>
        </label>
        <button onClick={() => void unloadModel()} disabled={!textModelLoaded}>
          Textmodell entladen
        </button>
        {modelMessage && <p className="model-message">{modelMessage}</p>}
      </details>
    </>
  );
}
