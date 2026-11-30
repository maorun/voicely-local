import { describe, expect, it } from "vitest";
import { computeDailyStats, hasRecordingDuration, wordCount, type DictationEntry } from "./history";

const words = (count: number) => Array.from({ length: count }, (_, index) => `wort${index}`).join(" ");
const entry = (id: string, createdAt: Date, wordTotal: number, durationSeconds?: number): DictationEntry => ({ id, createdAt: createdAt.toISOString(), text: words(wordTotal), raw: "", language: "de", durationSeconds });

describe("computeDailyStats", () => {
  it("gruppiert Einträge von 2 Tagen mit Wortzahl, Anzahl und Median-WPM", () => {
    const stats = computeDailyStats([
      entry("a", new Date(2026, 10, 28, 9), 10, 6),
      entry("b", new Date(2026, 10, 28, 15), 20, 6),
      entry("c", new Date(2026, 10, 28, 18), 5),
      entry("d", new Date(2026, 10, 29, 12), 30, 30),
    ]);
    expect(stats).toEqual([
      { day: "2026-11-29", words: 30, dictations: 1, medianWpm: 60 },
      { day: "2026-11-28", words: 35, dictations: 3, medianWpm: 150 },
    ]);
  });

  it("nimmt bei ungerader Anzahl den mittleren WPM-Wert und lässt Einträge ohne Dauer aus", () => {
    const stats = computeDailyStats([
      entry("a", new Date(2026, 10, 28, 9), 10, 60),
      entry("b", new Date(2026, 10, 28, 10), 30, 60),
      entry("c", new Date(2026, 10, 28, 11), 100, 60),
      entry("d", new Date(2026, 10, 28, 12), 500),
    ]);
    expect(stats[0].medianWpm).toBe(30);
    expect(stats[0].dictations).toBe(4);
  });

  it("liefert null ohne Aufnahmedauer und eine leere Liste ohne Einträge", () => {
    expect(computeDailyStats([entry("a", new Date(2026, 10, 28, 9), 10)])[0].medianWpm).toBeNull();
    expect(computeDailyStats([])).toEqual([]);
  });

  it("überspringt ungültige Daten und nicht-positive oder nicht-endliche Dauern", () => {
    const broken = { ...entry("x", new Date(2026, 10, 28, 9), 10, 5), createdAt: "kein-datum" };
    const stats = computeDailyStats([
      broken,
      entry("a", new Date(2026, 10, 28, 9), 10, 0),
      entry("b", new Date(2026, 10, 28, 10), 10, -3),
      entry("c", new Date(2026, 10, 28, 11), 10, Infinity),
    ]);
    expect(stats).toEqual([{ day: "2026-11-28", words: 30, dictations: 3, medianWpm: null }]);
  });

  it("trennt Einträge um Mitternacht und sortiert unsortierte Eingaben neueste zuerst", () => {
    const stats = computeDailyStats([
      entry("a", new Date(2026, 10, 28, 0, 1), 4, 60),
      entry("b", new Date(2026, 10, 29, 23, 59), 8, 60),
      entry("c", new Date(2026, 10, 27, 23, 59), 2, 60),
      entry("d", new Date(2026, 10, 28, 23, 59), 6, 60),
    ]);
    expect(stats.map((day) => [day.day, day.words, day.dictations])).toEqual([
      ["2026-11-29", 8, 1],
      ["2026-11-28", 10, 2],
      ["2026-11-27", 2, 1],
    ]);
  });

  it("zählt Wörter robust und erkennt nur gültige Aufnahmedauern", () => {
    expect(wordCount(" eins  zwei\ndrei ")).toBe(3);
    expect(wordCount(undefined)).toBe(0);
    expect(wordCount(42)).toBe(0);
    expect(hasRecordingDuration(entry("a", new Date(), 1, 2))).toBe(true);
    expect(hasRecordingDuration({ ...entry("b", new Date(), 1), durationSeconds: "5" as unknown as number })).toBe(false);
    expect(hasRecordingDuration(entry("c", new Date(), 1, NaN))).toBe(false);
  });
});
