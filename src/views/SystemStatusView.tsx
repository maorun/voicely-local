import type { SystemStatus } from "../hooks/useEngineStatus";
import type { useReleaseCheck } from "../hooks/useReleaseCheck";

/** Shows which local components are ready. */
export default function SystemStatusView({
  systemStatus,
  microphonePermission,
  refreshSystemStatus,
  releaseCheck,
}: {
  systemStatus: SystemStatus | null;
  microphonePermission: PermissionState | "unsupported";
  refreshSystemStatus: () => Promise<void>;
  releaseCheck: ReturnType<typeof useReleaseCheck>;
}) {
  return (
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
      <div className="release-check">
        <button
          className="refresh-microphones"
          disabled={releaseCheck.checking || !releaseCheck.available}
          onClick={releaseCheck.check}
        >
          {releaseCheck.checking ? "Prüfe …" : "Nach Updates suchen"}
        </button>
        {releaseCheck.result && (
          <span role="status">
            {releaseCheck.result.message}{" "}
            {releaseCheck.result.url && (
              <a
                href={releaseCheck.result.url}
                onClick={(event) => {
                  event.preventDefault();
                  void releaseCheck.openRelease();
                }}
              >
                Release-Seite öffnen
              </a>
            )}
          </span>
        )}
      </div>
    </section>
  );
}
