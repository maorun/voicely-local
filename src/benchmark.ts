// Typed payload of the local `benchmark_models` command. It holds durations and counts only, never sample or dictated text.
export interface WhisperBenchmark {
  model: string;
  loadMs: number;
  runMs: number;
  threads: number;
  totalMs: number;
}
export interface LlmBenchmark {
  model: string;
  loadMs: number;
  generateMs: number;
  tokens: number;
  tokensPerSecond: number;
  totalMs: number;
}
export interface BenchmarkReport {
  whisper: WhisperBenchmark;
  llm: LlmBenchmark | null;
  llmError: string | null;
  totalMs: number;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

// One display line per stage so the user can compare models. The text model line states when no model is active.
export function benchmarkLines(report: BenchmarkReport): string[] {
  const { whisper, llm } = report;
  return [
    `Whisper (${whisper.model}, ${whisper.threads} Threads): Laden ${formatDuration(whisper.loadMs)}, Erkennung ${formatDuration(whisper.runMs)}, gesamt ${formatDuration(whisper.totalMs)}`,
    llm
      ? `Schreibmodell (${llm.model}): Laden ${formatDuration(llm.loadMs)}, ${llm.tokensPerSecond.toFixed(1)} Token/s (${llm.tokens} Token in ${formatDuration(llm.generateMs)}), gesamt ${formatDuration(llm.totalMs)}`
      : report.llmError
        ? `Schreibmodell: Messung fehlgeschlagen (${report.llmError})`
        : "Schreibmodell: kein aktives Modell, nicht gemessen",
    `Gesamtdauer: ${formatDuration(report.totalMs)}`,
  ];
}
