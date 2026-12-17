import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { describeReleaseCheck, type ReleaseCheck } from "../releaseCheck";

/** Runs the release check only when the user calls `check`. No automatic request. */
export function useReleaseCheck(appVersion: string) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ message: string; url?: string } | null>(null);
  async function check() {
    if (checking || !appVersion) return;
    setChecking(true);
    setResult(null);
    try {
      const response = await invoke<ReleaseCheck>("check_latest_release", {
        currentVersion: appVersion,
      });
      setResult(describeReleaseCheck(response));
    } catch (error) {
      setResult({ message: `Update-Prüfung fehlgeschlagen: ${String(error)}` });
    } finally {
      setChecking(false);
    }
  }
  const openRelease = () => (result?.url ? openUrl(result.url) : Promise.resolve());
  return { checking, available: Boolean(appVersion), result, check, openRelease };
}
