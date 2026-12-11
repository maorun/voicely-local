import { useEffect, useState } from "react";
import { loadSettings, saveSettings, type Settings } from "../settings";

/** Holds the settings state, loads it once and persists each change. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  useEffect(() => saveSettings(settings), [settings]);
  return [settings, setSettings] as const;
}
