import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

type EngineStatus = { ready: boolean; message: string };
export type SystemStatus = {
  whisperReady: boolean;
  whisperWorkerReady: boolean;
  llmWorkerReady: boolean;
  activeModelReady: boolean;
  accessibilityGranted: boolean;
};

/** Holds the engine readiness, the status line, the system status and the accessibility request. */
export function useEngineStatus() {
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("Integrierte Sprach-Engine wird geprüft …");
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  async function refreshSystemStatus() {
    try {
      setSystemStatus(await invoke<SystemStatus>("get_system_status"));
    } catch {
      setSystemStatus(null);
    }
  }
  useEffect(() => {
    invoke<EngineStatus>("initialize_local_engine")
      .then((result) => {
        setReady(result.ready);
        setStatus(result.message);
      })
      .catch((error) => setStatus(`Engine konnte nicht geladen werden: ${String(error)}`));
    invoke<SystemStatus>("get_system_status").then(setSystemStatus);
  }, []);
  useEffect(() => {
    const refresh = () => void refreshSystemStatus();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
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
  return {
    ready,
    status,
    setStatus,
    systemStatus,
    refreshSystemStatus,
    requestAccessibilityPermission,
  };
}
