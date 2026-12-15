import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { benchmarkLines, type BenchmarkReport } from "../benchmark";

/** Holds the opt-in diagnostic log and the local model benchmark. Both stay on this device. */
export function useDiagnostics() {
  const [diagnosticLog, setDiagnosticLog] = useState("");
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkMessage, setBenchmarkMessage] = useState("");
  const [benchmarkLineList, setBenchmarkLines] = useState<string[]>([]);

  function loadDiagnosticLog() {
    void invoke<string>("read_diagnostic_log").then(setDiagnosticLog);
  }
  function clearDiagnosticLog() {
    void invoke("clear_diagnostic_log");
    setDiagnosticLog("");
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
    benchmarking,
    benchmarkMessage,
    benchmarkLineList,
    loadDiagnosticLog,
    clearDiagnosticLog,
    runBenchmark,
  };
}

export type DiagnosticsState = ReturnType<typeof useDiagnostics>;
