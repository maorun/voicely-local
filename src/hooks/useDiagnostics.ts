import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { benchmarkLines, type BenchmarkReport } from "../benchmark";

/** Holds the opt-in diagnostic log and the local model benchmark. Both stay on this device. */
export function useDiagnostics() {
  const [diagnosticLog, setDiagnosticLog] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkMessage, setBenchmarkMessage] = useState("");
  const [benchmarkLineList, setBenchmarkLines] = useState<string[]>([]);

  function loadDiagnosticLog() {
    void invoke<string>("read_diagnostic_log").then(setDiagnosticLog);
  }
  function clearDiagnosticLog() {
    void invoke("clear_diagnostic_log");
    setDiagnosticLog("");
    setExportMessage("");
  }
  function exportDiagnostics() {
    if (exporting) return;
    setExporting(true);
    setExportMessage("");
    void invoke<boolean>("export_diagnostic_bundle")
      .then((saved) => {
        if (saved) setExportMessage("Diagnosepaket gespeichert.");
      })
      .catch((error) => setExportMessage(`Diagnosepaket: ${String(error)}`))
      .finally(() => setExporting(false));
  }
  function runBenchmark() {
    setBenchmarking(true);
    setBenchmarkMessage("Messung läuft: Whisper und Schreibmodell werden lokal geladen …");
    setBenchmarkLines([]);
    void invoke<BenchmarkReport>("benchmark_models")
      .then((report) => {
        setBenchmarkLines(benchmarkLines(report));
        setBenchmarkMessage("");
      })
      .catch((error) => setBenchmarkMessage(String(error)))
      .finally(() => setBenchmarking(false));
  }

  return {
    diagnosticLog,
    exporting,
    exportMessage,
    benchmarking,
    benchmarkMessage,
    benchmarkLineList,
    loadDiagnosticLog,
    clearDiagnosticLog,
    exportDiagnostics,
    runBenchmark,
  };
}

export type DiagnosticsState = ReturnType<typeof useDiagnostics>;
