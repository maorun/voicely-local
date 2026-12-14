import { downloadPercent, formatBytes } from "../models";
import type { ModelManagerState } from "../hooks/useModelManager";
import { whisperActionPresentation } from "../whisperModels";

type ModelManagerProps = {
  models: ModelManagerState;
  wifiOnlyDownloads: boolean;
  onWifiOnlyDownloadsChange: (enabled: boolean) => void;
};

/** Renders the Whisper and local text model sections of the settings. */
export default function ModelManager({
  models,
  wifiOnlyDownloads,
  onWifiOnlyDownloadsChange,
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
  } = models;
  return (
    <>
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
      </details>
      <details>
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
        {modelMessage && <p className="model-message">{modelMessage}</p>}
      </details>
    </>
  );
}
