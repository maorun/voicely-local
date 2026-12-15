import type { SystemStatus } from "../hooks/useEngineStatus";

/** Shows which local components are ready. */
export default function SystemStatusView({
  systemStatus,
  microphonePermission,
  refreshSystemStatus,
}: {
  systemStatus: SystemStatus | null;
  microphonePermission: PermissionState | "unsupported";
  refreshSystemStatus: () => Promise<void>;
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
    </section>
  );
}
