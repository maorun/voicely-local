import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { useEffect, useState } from "react";

/** Holds the login-start preference of the macOS LaunchAgent. */
export function useAutostart() {
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartMessage, setAutostartMessage] = useState("");
  useEffect(() => {
    void isAutostartEnabled()
      .then(setAutostartEnabled)
      .catch(() => setAutostartMessage("Autostart ist auf diesem System nicht verfügbar."));
  }, []);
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
  return { autostartEnabled, autostartMessage, toggleAutostart };
}
