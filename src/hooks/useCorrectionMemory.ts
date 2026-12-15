import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CorrectionRetainer,
  memoryConfig,
  type CorrectionBaseline,
  type MemoryUrlCheck,
} from "../correctionMemory";
import type { Settings } from "../settings";

/** Owns the correction memory: the validated address, the retainer and the on/off/delete actions. */
export function useCorrectionMemory({
  settings,
  update,
}: {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}) {
  const [memoryMessage, setMemoryMessage] = useState("");
  const [memoryUrlCheck, setMemoryUrlCheck] = useState<MemoryUrlCheck | null>(null);
  const retainerRef = useRef<CorrectionRetainer | null>(null);
  // Failures stay silent in the dictation path; the diagnostic log contains no dictated text.
  if (!retainerRef.current)
    retainerRef.current = new CorrectionRetainer(
      (memory, pair) => invoke<boolean>("retain_correction_memory", { memory, ...pair }),
      (error) => {
        void invoke("log_diagnostic", {
          message: `[memory] retain failed: ${String(error).slice(0, 200)}`,
        });
      },
    );
  const retainer = retainerRef.current;
  // The native command is the only authority for the loopback rule. Until it confirms the current value, no request is sent.
  useEffect(() => {
    let cancelled = false;
    const url = settings.correctionMemoryUrl;
    void invoke<string>("validate_correction_memory_url", { url })
      .then((normalized) => {
        if (!cancelled) setMemoryUrlCheck({ url, normalized, error: "" });
      })
      .catch((error) => {
        if (!cancelled) setMemoryUrlCheck({ url, normalized: null, error: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [settings.correctionMemoryUrl]);
  const activeMemory = useMemo(
    () =>
      memoryConfig(settings.correctionMemoryEnabled, memoryUrlCheck, settings.correctionMemoryUrl),
    [settings.correctionMemoryEnabled, memoryUrlCheck, settings.correctionMemoryUrl],
  );
  const memoryUrlError =
    memoryUrlCheck?.url === settings.correctionMemoryUrl ? memoryUrlCheck.error : "";
  const memoryUrlConfirmed =
    memoryUrlCheck?.url === settings.correctionMemoryUrl && Boolean(memoryUrlCheck.normalized);
  function retainCorrection(current: string) {
    void retainer.retain(activeMemory, current);
  }
  // Track a baseline only while the memory is active, so an edit made with the option off is never sent later.
  function setCorrectionBaseline(baseline: CorrectionBaseline | null) {
    retainer.setBaseline(activeMemory ? baseline : null);
  }
  useEffect(() => {
    if (!activeMemory) retainer.setBaseline(null);
  }, [activeMemory]);
  function toggleCorrectionMemory(enabled: boolean) {
    if (
      enabled &&
      !(memoryUrlCheck?.url === settings.correctionMemoryUrl && memoryUrlCheck.normalized)
    ) {
      setMemoryMessage(
        "Bitte zuerst eine lokale Hindsight-Adresse eintragen, zum Beispiel http://127.0.0.1:8888.",
      );
      return;
    }
    update("correctionMemoryEnabled", enabled);
    setMemoryMessage(
      enabled
        ? "Korrekturen werden ab jetzt lokal gelernt. Ist der Server nicht erreichbar, arbeitet Voicely ohne Gedächtnis weiter."
        : "Es werden keine Korrekturen mehr gespeichert oder abgefragt.",
    );
  }
  async function deleteCorrectionMemory() {
    if (!confirm("Alle gelernten Korrekturen im lokalen Hindsight-Gedächtnis löschen?")) return;
    try {
      const url =
        memoryUrlCheck?.url === settings.correctionMemoryUrl ? memoryUrlCheck.normalized : null;
      if (!url) {
        setMemoryMessage(
          "Die Hindsight-Adresse ist noch nicht als lokale Adresse bestätigt. Das Gedächtnis wurde nicht gelöscht.",
        );
        return;
      }
      setMemoryMessage("Korrektur-Gedächtnis wird gelöscht …");
      await retainer.reset();
      await invoke("delete_correction_memory", { memory: { url } });
      setMemoryMessage(
        "Das Korrektur-Gedächtnis wurde gelöscht. Eine Korrektur, die Hindsight noch im Hintergrund auswertet, kann danach erneut erscheinen.",
      );
    } catch (error) {
      setMemoryMessage(String(error));
    }
  }
  return {
    activeMemory,
    memoryMessage,
    setMemoryMessage,
    memoryUrlError,
    memoryUrlConfirmed,
    retainCorrection,
    setCorrectionBaseline,
    toggleCorrectionMemory,
    deleteCorrectionMemory,
  };
}
