import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addHistoryEntry,
  applyRetention,
  buildHistoryExport,
  computeDailyStats,
  countRemovedByRetention,
  countRemovedByToggle,
  filterHistory,
  hasDistinctRawTranscript,
  hasRecordingDuration,
  HISTORY_PAGE_SIZE,
  historyLanguages,
  loadHistory,
  normalizeRetention,
  paginateHistory,
  parseRetentionDraft,
  removeHistoryEntry,
  removeUnpinnedEntries,
  saveHistory,
  togglePinHistoryEntry,
  wordCount,
  type DictationEntry,
} from "./history";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const entry = (id: string, ageDays: number): DictationEntry => ({
  id,
  createdAt: new Date(NOW - ageDays * DAY).toISOString(),
  text: id,
  raw: id,
  language: "de",
});

function stubStorage(initial?: DictationEntry[]) {
  const store = new Map<string, string>();
  if (initial) store.set("voicely-dictation-history", JSON.stringify(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  return store;
}

describe("history retention", () => {
  beforeEach(() => {
    stubStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes an entry that is 2 days old with an age limit of 1 day", () => {
    const kept = applyRetention(
      [entry("new", 0), entry("old", 2)],
      { maxEntries: 100, maxAgeDays: 1 },
      NOW,
    );
    expect(kept.map((item) => item.id)).toEqual(["new"]);
  });

  it("keeps 10 entries with a count limit of 10", () => {
    const entries = Array.from({ length: 25 }, (_, index) => entry(`e${index}`, 0));
    const kept = applyRetention(entries, { maxEntries: 10, maxAgeDays: 0 }, NOW);
    expect(kept.map((item) => item.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `e${index}`),
    );
  });

  it("keeps entries of any age when the age limit is 0", () => {
    expect(
      applyRetention([entry("ancient", 4000)], { maxEntries: 100, maxAgeDays: 0 }, NOW),
    ).toHaveLength(1);
  });

  it("keeps an entry at exactly the age limit and removes one just past it", () => {
    const kept = applyRetention(
      [entry("edge", 1), { ...entry("past", 1), createdAt: new Date(NOW - DAY - 1).toISOString() }],
      { maxEntries: 100, maxAgeDays: 1 },
      NOW,
    );
    expect(kept.map((item) => item.id)).toEqual(["edge"]);
  });

  it("keeps only the newest entry with a count limit of 1", () => {
    expect(
      applyRetention([entry("a", 0), entry("b", 0)], { maxEntries: 1, maxAgeDays: 0 }, NOW).map(
        (item) => item.id,
      ),
    ).toEqual(["a"]);
  });

  it("removes an entry with an invalid date only when an age limit is set", () => {
    const broken = { ...entry("broken", 0), createdAt: "not-a-date" };
    expect(applyRetention([broken], { maxEntries: 100, maxAgeDays: 1 }, NOW)).toHaveLength(0);
    expect(applyRetention([broken], { maxEntries: 100, maxAgeDays: 0 }, NOW)).toHaveLength(1);
  });

  it("drops stored entries whose text or createdAt is not a string", () => {
    stubStorage([
      entry("ok", 0),
      { ...entry("num", 0), createdAt: 5 as unknown as string },
      { ...entry("txt", 0), text: 7 as unknown as string },
    ]);
    expect(loadHistory({ maxEntries: 100, maxAgeDays: 0 }, NOW).map((item) => item.id)).toEqual([
      "ok",
    ]);
  });

  it("drops stored entries without a usable id", () => {
    stubStorage([
      entry("ok", 0),
      { ...entry("x", 0), id: "" },
      { ...entry("y", 0), id: 3 as unknown as string },
    ]);
    expect(loadHistory({ maxEntries: 100, maxAgeDays: 0 }, NOW).map((item) => item.id)).toEqual([
      "ok",
    ]);
  });

  it("leaves the storage untouched on load when nothing is removed", () => {
    const store = stubStorage([entry("a", 0), entry("b", 1)]);
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem,
      removeItem: () => {},
    });
    expect(loadHistory({ maxEntries: 10, maxAgeDays: 5 }, NOW)).toHaveLength(2);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("rewrites the storage on load when an invalid entry is dropped", () => {
    const store = stubStorage([entry("ok", 0), { ...entry("x", 0), id: "" }]);
    expect(loadHistory({ maxEntries: 10, maxAgeDays: 0 }, NOW)).toHaveLength(1);
    expect(JSON.parse(store.get("voicely-dictation-history")!)).toHaveLength(1);
  });

  it("applies the count limit on load and writes the result", () => {
    const store = stubStorage(Array.from({ length: 25 }, (_, index) => entry(`e${index}`, 0)));
    expect(loadHistory({ maxEntries: 10, maxAgeDays: 0 }, NOW)).toHaveLength(10);
    expect(JSON.parse(store.get("voicely-dictation-history")!)).toHaveLength(10);
  });

  it("deletes expired entries from storage on load", () => {
    const store = stubStorage([entry("new", 0), entry("old", 2)]);
    expect(loadHistory({ maxEntries: 100, maxAgeDays: 1 }, NOW).map((item) => item.id)).toEqual([
      "new",
    ]);
    expect(
      JSON.parse(store.get("voicely-dictation-history")!).map((item: DictationEntry) => item.id),
    ).toEqual(["new"]);
  });

  it("applies both limits when an entry is added", () => {
    const retention = { maxEntries: 2, maxAgeDays: 1 };
    let list = [entry("b", 0.5), entry("stale", 3)];
    list = addHistoryEntry(list, entry("a", 0), retention, NOW);
    expect(list.map((item) => item.id)).toEqual(["a", "b"]);
    list = addHistoryEntry(list, entry("c", 0), retention, NOW);
    expect(list.map((item) => item.id)).toEqual(["c", "a"]);
  });

  it("removes only the chosen entry", () => {
    expect(
      removeHistoryEntry([entry("a", 0), entry("b", 5), entry("c", 0)], "c").map((item) => item.id),
    ).toEqual(["a", "b"]);
  });

  it("saves the list and survives a storage write failure", () => {
    const store = stubStorage();
    saveHistory([entry("a", 0)]);
    expect(JSON.parse(store.get("voicely-dictation-history")!)).toHaveLength(1);
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    });
    expect(() => saveHistory([entry("a", 0)])).not.toThrow();
  });

  it("falls back to safe values for invalid limits", () => {
    expect(normalizeRetention({ maxEntries: 0, maxAgeDays: -3 })).toEqual({
      maxEntries: 100,
      maxAgeDays: 0,
    });
    expect(normalizeRetention({ maxEntries: Number.NaN, maxAgeDays: Number.NaN })).toEqual({
      maxEntries: 100,
      maxAgeDays: 0,
    });
    expect(normalizeRetention({ maxEntries: 99999, maxAgeDays: 7 })).toEqual({
      maxEntries: 1000,
      maxAgeDays: 7,
    });
    expect(normalizeRetention(undefined)).toEqual({ maxEntries: 100, maxAgeDays: 0 });
    expect(normalizeRetention({ maxEntries: 1.9, maxAgeDays: 0.5 })).toEqual({
      maxEntries: 1,
      maxAgeDays: 0,
    });
  });
});

describe("pinned history entries", () => {
  it("keeps a pinned old entry and the 2 newest entries with a count limit of 2", () => {
    const entries = [
      entry("n1", 0),
      entry("n2", 0),
      entry("n3", 0),
      { ...entry("old", 50), pinned: true },
    ];
    const kept = applyRetention(entries, { maxEntries: 2, maxAgeDays: 0 }, NOW);
    expect(kept.map((item) => item.id)).toEqual(["n1", "n2", "old"]);
  });

  it("keeps a pinned entry that is older than the age limit", () => {
    const kept = applyRetention(
      [entry("new", 0), { ...entry("old", 30), pinned: true }, entry("gone", 30)],
      { maxEntries: 100, maxAgeDays: 1 },
      NOW,
    );
    expect(kept.map((item) => item.id)).toEqual(["new", "old"]);
  });

  it("counts no pinned entry as removed", () => {
    const entries = [entry("a", 0), { ...entry("b", 5), pinned: true }];
    expect(countRemovedByRetention(entries, { maxEntries: 1, maxAgeDays: 1 }, NOW)).toBe(0);
  });

  it("toggles the pin of one entry only", () => {
    const pinned = togglePinHistoryEntry([entry("a", 0), entry("b", 0)], "b");
    expect(pinned.map((item) => item.pinned)).toEqual([undefined, true]);
    expect(togglePinHistoryEntry(pinned, "b")[1].pinned).toBe(false);
  });

  it("counts only the removed unpinned entry in a mixed case", () => {
    const entries = [entry("a", 0), entry("b", 0), { ...entry("c", 5), pinned: true }];
    expect(countRemovedByRetention(entries, { maxEntries: 1, maxAgeDays: 0 }, NOW)).toBe(1);
  });

  it("treats a stored non-boolean pinned value as not pinned", () => {
    const stored = [
      entry("a", 0),
      { ...entry("b", 0), pinned: "true" as unknown as boolean },
      entry("legacy", 0),
    ];
    const store = stubStorage(stored);
    expect(loadHistory({ maxEntries: 1, maxAgeDays: 0 }, NOW).map((item) => item.id)).toEqual([
      "a",
    ]);
    expect(JSON.parse(store.get("voicely-dictation-history") ?? "[]")).toHaveLength(1);
    const toggled = togglePinHistoryEntry(
      [{ ...entry("b", 0), pinned: "false" as unknown as boolean }],
      "b",
    );
    expect(toggled[0].pinned).toBe(true);
    vi.unstubAllGlobals();
  });

  it("counts the older entry that an unpin deletes, not the toggled entry", () => {
    const entries = [entry("a", 0), { ...entry("p", 1), pinned: true }, entry("b", 2)];
    const limits = { maxEntries: 2, maxAgeDays: 0 };
    expect(countRemovedByToggle(entries, "p", limits, NOW)).toBe(1);
    expect(togglePinHistoryEntry(entries, "p").filter((item) => item.pinned === true)).toHaveLength(
      0,
    );
    expect(
      applyRetention(togglePinHistoryEntry(entries, "p"), limits, NOW).map((item) => item.id),
    ).toEqual(["a", "p"]);
  });

  it("counts no deleted entry when a pin keeps all entries within the limits", () => {
    expect(
      countRemovedByToggle(
        [entry("a", 0), entry("b", 0)],
        "b",
        { maxEntries: 1, maxAgeDays: 0 },
        NOW,
      ),
    ).toBe(0);
  });

  it("writes the pinned field to the JSON export", () => {
    const parsed = JSON.parse(
      buildHistoryExport([{ ...entry("a", 0), pinned: true }, entry("b", 0)], "json"),
    );
    expect(parsed.map((record: { pinned: boolean }) => record.pinned)).toEqual([true, false]);
  });

  it("removes all unpinned entries while keeping pinned entries in order", () => {
    const entries: DictationEntry[] = [
      entry("u1", 0),
      { ...entry("p1", 1), pinned: true },
      { ...entry("u2", 2), pinned: false },
      { ...entry("p2", 3), pinned: true },
      { ...entry("u3", 4), pinned: "true" as unknown as boolean },
    ];
    const kept = removeUnpinnedEntries(entries);
    expect(kept.map((item) => item.id)).toEqual(["p1", "p2"]);
    expect(entries).toHaveLength(5);
  });

  it("returns an empty list from removeUnpinnedEntries when nothing is pinned", () => {
    expect(removeUnpinnedEntries([entry("a", 0), { ...entry("b", 1), pinned: false }])).toEqual([]);
    expect(removeUnpinnedEntries([])).toEqual([]);
  });
});

describe("parseRetentionDraft", () => {
  const current = { maxEntries: 50, maxAgeDays: 7 };
  it("keeps the previous value for an empty or non-numeric field", () => {
    expect(parseRetentionDraft({ entries: "", days: "abc" }, current)).toEqual(current);
    expect(parseRetentionDraft({ entries: "  ", days: "x1" }, current)).toEqual(current);
  });
  it("keeps the previous value for an infinite number", () => {
    expect(parseRetentionDraft({ entries: "1e999", days: "-1e999" }, current)).toEqual(current);
  });
  it("falls back for negative numbers and floors fractions", () => {
    expect(parseRetentionDraft({ entries: "-5", days: "-5" }, current)).toEqual({
      maxEntries: 100,
      maxAgeDays: 0,
    });
    expect(parseRetentionDraft({ entries: "2.5", days: "3.9" }, current)).toEqual({
      maxEntries: 2,
      maxAgeDays: 3,
    });
  });
  it("normalizes typed numbers", () => {
    expect(parseRetentionDraft({ entries: "20", days: "0" }, current)).toEqual({
      maxEntries: 20,
      maxAgeDays: 0,
    });
    expect(parseRetentionDraft({ entries: "5000", days: "3" }, current)).toEqual({
      maxEntries: 1000,
      maxAgeDays: 3,
    });
  });
});

describe("countRemovedByRetention", () => {
  it("counts the entries that the new limits delete", () => {
    const entries = [entry("a", 0), entry("b", 1), entry("c", 10)];
    expect(countRemovedByRetention(entries, { maxEntries: 100, maxAgeDays: 0 }, NOW)).toBe(0);
    expect(countRemovedByRetention(entries, { maxEntries: 2, maxAgeDays: 0 }, NOW)).toBe(1);
    expect(countRemovedByRetention(entries, { maxEntries: 100, maxAgeDays: 5 }, NOW)).toBe(1);
  });
});

describe("buildHistoryExport", () => {
  const entries: DictationEntry[] = [
    {
      id: "a",
      createdAt: "2026-11-30T10:00:00.000Z",
      text: "Das ist ein Test",
      raw: "das ist ein test",
      language: "de",
      durationSeconds: 3,
    },
    {
      id: "b",
      createdAt: "2026-11-29T09:30:00.000Z",
      text: "Zwei Wörter",
      raw: "zwei wörter",
      language: "en",
    },
  ];

  it("builds Markdown with text, date and word count for each entry", () => {
    const markdown = buildHistoryExport(entries, "markdown");
    expect(markdown).toContain("Das ist ein Test");
    expect(markdown).toContain("Zwei Wörter");
    expect(markdown).toContain("2026-11-30T10:00:00.000Z");
    expect(markdown).toContain("2026-11-29T09:30:00.000Z");
    expect(markdown).toContain("Wörter: 4");
    expect(markdown).toContain("Wörter: 2");
    expect(markdown).toBe(
      [
        "# Voicely Verlauf",
        "",
        "## 2026-11-30T10:00:00.000Z",
        "",
        "- Datum: 2026-11-30T10:00:00.000Z",
        "- Sprache: DE",
        "- Wörter: 4",
        "- Dauer: 3 s",
        "",
        "Das ist ein Test",
        "",
        "## 2026-11-29T09:30:00.000Z",
        "",
        "- Datum: 2026-11-29T09:30:00.000Z",
        "- Sprache: EN",
        "- Wörter: 2",
        "",
        "Zwei Wörter",
        "",
      ].join("\n"),
    );
  });

  it("drops fields outside the allowlist, for example an audio path", () => {
    const withAudio = { ...entries[0], audioPath: "/tmp/a.wav" } as DictationEntry;
    const parsed = JSON.parse(buildHistoryExport([withAudio], "json"));
    expect(parsed[0]).not.toHaveProperty("audioPath");
    expect(buildHistoryExport([withAudio], "markdown")).not.toContain("/tmp/a.wav");
  });

  it("falls back to German for a missing language and handles an empty list", () => {
    const noLanguage = { ...entries[1], language: "" };
    expect(buildHistoryExport([noLanguage], "markdown")).toContain("Sprache: DE");
    expect(JSON.parse(buildHistoryExport([], "json"))).toEqual([]);
  });

  it("builds JSON with metadata and without an audio field", () => {
    const parsed = JSON.parse(buildHistoryExport(entries, "json"));
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ text: "Das ist ein Test", wordCount: 4, durationSeconds: 3 });
    expect(parsed[1]).toMatchObject({ text: "Zwei Wörter", wordCount: 2 });
    expect(parsed[1]).not.toHaveProperty("durationSeconds");
    for (const record of parsed) {
      expect(Object.keys(record).filter((key) => /audio/i.test(key))).toEqual([]);
    }
  });
});

const words = (count: number) =>
  Array.from({ length: count }, (_, index) => `wort${index}`).join(" ");
const statEntry = (
  id: string,
  createdAt: Date,
  wordTotal: number,
  durationSeconds?: number,
): DictationEntry => ({
  id,
  createdAt: createdAt.toISOString(),
  text: words(wordTotal),
  raw: "",
  language: "de",
  durationSeconds,
});

describe("computeDailyStats", () => {
  it("gruppiert Einträge von 2 Tagen mit Wortzahl, Anzahl und Median-WPM", () => {
    const stats = computeDailyStats([
      statEntry("a", new Date(2026, 10, 28, 9), 10, 6),
      statEntry("b", new Date(2026, 10, 28, 15), 20, 6),
      statEntry("c", new Date(2026, 10, 28, 18), 5),
      statEntry("d", new Date(2026, 10, 29, 12), 30, 30),
    ]);
    expect(stats).toEqual([
      { day: "2026-11-29", words: 30, dictations: 1, medianWpm: 60 },
      { day: "2026-11-28", words: 35, dictations: 3, medianWpm: 150 },
    ]);
  });

  it("nimmt bei ungerader Anzahl den mittleren WPM-Wert und lässt Einträge ohne Dauer aus", () => {
    const stats = computeDailyStats([
      statEntry("a", new Date(2026, 10, 28, 9), 10, 60),
      statEntry("b", new Date(2026, 10, 28, 10), 30, 60),
      statEntry("c", new Date(2026, 10, 28, 11), 100, 60),
      statEntry("d", new Date(2026, 10, 28, 12), 500),
    ]);
    expect(stats[0].medianWpm).toBe(30);
    expect(stats[0].dictations).toBe(4);
  });

  it("liefert null ohne Aufnahmedauer und eine leere Liste ohne Einträge", () => {
    expect(
      computeDailyStats([statEntry("a", new Date(2026, 10, 28, 9), 10)])[0].medianWpm,
    ).toBeNull();
    expect(computeDailyStats([])).toEqual([]);
  });

  it("überspringt ungültige Daten und nicht-positive oder nicht-endliche Dauern", () => {
    const broken = { ...statEntry("x", new Date(2026, 10, 28, 9), 10, 5), createdAt: "kein-datum" };
    const stats = computeDailyStats([
      broken,
      statEntry("a", new Date(2026, 10, 28, 9), 10, 0),
      statEntry("b", new Date(2026, 10, 28, 10), 10, -3),
      statEntry("c", new Date(2026, 10, 28, 11), 10, Infinity),
    ]);
    expect(stats).toEqual([{ day: "2026-11-28", words: 30, dictations: 3, medianWpm: null }]);
  });

  it("trennt Einträge um Mitternacht und sortiert unsortierte Eingaben neueste zuerst", () => {
    const stats = computeDailyStats([
      statEntry("a", new Date(2026, 10, 28, 0, 1), 4, 60),
      statEntry("b", new Date(2026, 10, 29, 23, 59), 8, 60),
      statEntry("c", new Date(2026, 10, 27, 23, 59), 2, 60),
      statEntry("d", new Date(2026, 10, 28, 23, 59), 6, 60),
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
    expect(hasRecordingDuration(statEntry("a", new Date(), 1, 2))).toBe(true);
    expect(
      hasRecordingDuration({
        ...statEntry("b", new Date(), 1),
        durationSeconds: "5" as unknown as number,
      }),
    ).toBe(false);
    expect(hasRecordingDuration(statEntry("c", new Date(), 1, NaN))).toBe(false);
  });
});

describe("historyLanguages and filterHistory", () => {
  const entries: DictationEntry[] = [
    {
      ...entry("de-pinned", 0),
      text: "Hallo Welt",
      raw: "hallo welt",
      language: "de",
      pinned: true,
    },
    {
      ...entry("en-pinned", 1),
      text: "Hello World",
      raw: "hello world",
      language: "EN",
      pinned: true,
    },
    { ...entry("de-plain", 2), text: "Noch ein Entwurf", raw: "noch ein entwurf", language: "" },
    { ...entry("en-plain", 3), text: "Another draft", raw: "raw keyword", language: "en" },
  ];

  it("collects sorted unique normalized language codes and defaults empty language to de", () => {
    expect(historyLanguages(entries)).toEqual(["de", "en"]);
    expect(historyLanguages([{ ...entry("empty", 0), language: "  " }])).toEqual(["de"]);
    expect(historyLanguages([])).toEqual([]);
  });

  it("returns all entries when no filter is active", () => {
    expect(filterHistory(entries, {}).map((item) => item.id)).toEqual([
      "de-pinned",
      "en-pinned",
      "de-plain",
      "en-plain",
    ]);
  });

  it("returns only pinned entries when pinnedOnly is enabled", () => {
    expect(filterHistory(entries, { pinnedOnly: true }).map((item) => item.id)).toEqual([
      "de-pinned",
      "en-pinned",
    ]);
  });

  it("filters by normalized language code including entries with empty language as de", () => {
    expect(filterHistory(entries, { language: "en" }).map((item) => item.id)).toEqual([
      "en-pinned",
      "en-plain",
    ]);
    expect(filterHistory(entries, { language: "DE" }).map((item) => item.id)).toEqual([
      "de-pinned",
      "de-plain",
    ]);
  });

  it("combines pinnedOnly, language, and text search across text and raw fields", () => {
    const matched = filterHistory(entries, { pinnedOnly: true, language: "en", query: "  world " });
    expect(matched.map((item) => item.id)).toEqual(["en-pinned"]);
    const rawMatch = filterHistory(entries, { language: "en", query: "keyword" });
    expect(rawMatch.map((item) => item.id)).toEqual(["en-plain"]);
    const none = filterHistory(entries, { pinnedOnly: true, language: "de", query: "entwurf" });
    expect(none).toEqual([]);
  });
});

describe("hasDistinctRawTranscript", () => {
  it("returns true when raw is non-empty and differs from text after trimming", () => {
    expect(hasDistinctRawTranscript({ text: "Hallo Welt.", raw: "hallo welt" })).toBe(true);
    expect(hasDistinctRawTranscript({ text: "Clean text", raw: "  raw text  " })).toBe(true);
  });

  it("returns false when raw matches text after trimming", () => {
    expect(hasDistinctRawTranscript({ text: "Hallo Welt", raw: "Hallo Welt" })).toBe(false);
    expect(hasDistinctRawTranscript({ text: "  Hallo Welt ", raw: "Hallo Welt  " })).toBe(false);
  });

  it("returns false when raw is empty, whitespace-only, or not a string", () => {
    expect(hasDistinctRawTranscript({ text: "Hallo Welt", raw: "" })).toBe(false);
    expect(hasDistinctRawTranscript({ text: "Hallo Welt", raw: "   \n\t " })).toBe(false);
    expect(
      hasDistinctRawTranscript({ text: "Hallo Welt", raw: undefined as unknown as string }),
    ).toBe(false);
  });
});

describe("paginateHistory", () => {
  it("returns all entries when the list is empty or within the page size", () => {
    expect(paginateHistory([], HISTORY_PAGE_SIZE)).toEqual({
      items: [],
      remaining: 0,
      hasMore: false,
    });
    const small = Array.from({ length: HISTORY_PAGE_SIZE }, (_, index) => entry(`e${index}`, 0));
    const page = paginateHistory(small, HISTORY_PAGE_SIZE);
    expect(page.items).toHaveLength(HISTORY_PAGE_SIZE);
    expect(page.remaining).toBe(0);
    expect(page.hasMore).toBe(false);
  });

  it("slices to visibleCount and reports remaining count and hasMore", () => {
    const entries = Array.from({ length: 65 }, (_, index) => entry(`e${index}`, 0));
    const first = paginateHistory(entries, HISTORY_PAGE_SIZE);
    expect(first.items).toHaveLength(30);
    expect(first.items[0].id).toBe("e0");
    expect(first.items[29].id).toBe("e29");
    expect(first.remaining).toBe(35);
    expect(first.hasMore).toBe(true);

    const second = paginateHistory(entries, HISTORY_PAGE_SIZE * 2);
    expect(second.items).toHaveLength(60);
    expect(second.remaining).toBe(5);
    expect(second.hasMore).toBe(true);

    const third = paginateHistory(entries, HISTORY_PAGE_SIZE * 3);
    expect(third.items).toHaveLength(65);
    expect(third.remaining).toBe(0);
    expect(third.hasMore).toBe(false);
  });

  it("falls back for invalid counts and floors fractions without mutating input", () => {
    const entries = Array.from({ length: 40 }, (_, index) => entry(`e${index}`, 0));
    expect(paginateHistory(entries, 0)).toEqual({
      items: entries.slice(0, HISTORY_PAGE_SIZE),
      remaining: 10,
      hasMore: true,
    });
    expect(paginateHistory(entries, -5).items).toHaveLength(HISTORY_PAGE_SIZE);
    expect(paginateHistory(entries, Number.NaN).items).toHaveLength(HISTORY_PAGE_SIZE);
    expect(paginateHistory(entries, Number.POSITIVE_INFINITY).items).toHaveLength(
      HISTORY_PAGE_SIZE,
    );
    expect(paginateHistory(entries, 12.9)).toEqual({
      items: entries.slice(0, 12),
      remaining: 28,
      hasMore: true,
    });
    expect(entries).toHaveLength(40);
  });
});
