import { describe, expect, it } from "vitest";
import { benchmarkLines, formatDuration, type BenchmarkReport } from "./benchmark";

const report: BenchmarkReport = {
  whisper: { model: "ggml-small.bin", loadMs: 800, runMs: 1200, threads: 8, totalMs: 2100 },
  llm: {
    model: "qwen3.gguf",
    loadMs: 3000,
    generateMs: 2000,
    tokens: 40,
    tokensPerSecond: 20,
    totalMs: 5000,
  },
  llmError: null,
  totalMs: 7200,
};

describe("benchmarkLines", () => {
  it("reports a duration for each stage", () => {
    const lines = benchmarkLines(report);
    expect(lines).toEqual([
      "Whisper (ggml-small.bin, 8 Threads): Laden 800 ms, Erkennung 1.2 s, gesamt 2.1 s",
      "Schreibmodell (qwen3.gguf): Laden 3.0 s, 20.0 Token/s (40 Token in 2.0 s), gesamt 5.0 s",
      "Gesamtdauer: 7.2 s",
    ]);
  });
  it("states a missing text model instead of inventing numbers", () => {
    expect(benchmarkLines({ ...report, llm: null })[1]).toBe(
      "Schreibmodell: kein aktives Modell, nicht gemessen",
    );
  });
  it("keeps the Whisper line and names the failed text model stage", () => {
    const lines = benchmarkLines({ ...report, llm: null, llmError: "Modell fehlt" });
    expect(lines[0]).toContain("Whisper (ggml-small.bin, 8 Threads)");
    expect(lines[1]).toBe("Schreibmodell: Messung fehlgeschlagen (Modell fehlt)");
  });
  it("formats sub-second and longer durations", () => {
    expect(formatDuration(999)).toBe("999 ms");
    expect(formatDuration(1000)).toBe("1.0 s");
  });
});
