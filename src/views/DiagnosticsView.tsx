import type { DiagnosticsState } from "../hooks/useDiagnostics";

type DiagnosticsViewProps = { diagnostics: DiagnosticsState };

/** Renders the closed-by-default technical diagnosis section of the settings. */
export default function DiagnosticsView({ diagnostics }: DiagnosticsViewProps) {
  const {
    diagnosticLog,
    benchmarking,
    benchmarkMessage,
    benchmarkLineList,
    loadDiagnosticLog,
    clearDiagnosticLog,
    runBenchmark,
  } = diagnostics;
  return (
    <section className="settings">
      <details>
        <summary>
          Technische Diagnose <span>⌄</span>
        </summary>
        <p>
          Lokale Metal- und Worker-Ausgabe für Fehleranalyse. Dieser Bereich ist standardmäßig
          geschlossen und wird nicht übertragen.
        </p>
        <button className="refresh-microphones" onClick={loadDiagnosticLog}>
          Logs laden
        </button>
        <button className="clear-history" onClick={clearDiagnosticLog}>
          Logs löschen
        </button>
        <button className="refresh-microphones" disabled={benchmarking} onClick={runBenchmark}>
          Modellgeschwindigkeit messen
        </button>
        {benchmarkMessage && <p>{benchmarkMessage}</p>}
        {benchmarkLineList.length > 0 && (
          <ul className="benchmark-result">
            {benchmarkLineList.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {diagnosticLog && <pre className="diagnostic-log">{diagnosticLog}</pre>}
      </details>
    </section>
  );
}
