export type DictationEntry = {
  id: string;
  createdAt: string;
  text: string;
  raw: string;
  language: string;
  durationSeconds?: number;
  // A pinned entry stays in the history. The retention limits do not remove it and do not count it.
  pinned?: boolean;
};
// maxEntries: highest number of kept entries. maxAgeDays: 0 keeps entries of any age.
export type HistoryRetention = { maxEntries: number; maxAgeDays: number };
const KEY = "voicely-dictation-history";
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ENTRIES_LIMIT = 1000;
export const DEFAULT_RETENTION: HistoryRetention = { maxEntries: 100, maxAgeDays: 0 };

export function normalizeRetention(value: Partial<HistoryRetention> | undefined): HistoryRetention {
  const entries = Math.floor(Number(value?.maxEntries));
  const days = Math.floor(Number(value?.maxAgeDays));
  return {
    maxEntries:
      Number.isFinite(entries) && entries >= 1
        ? Math.min(entries, MAX_ENTRIES_LIMIT)
        : DEFAULT_RETENTION.maxEntries,
    maxAgeDays: Number.isFinite(days) && days >= 1 ? days : 0,
  };
}

// Entries are ordered newest first. Keep each pinned entry. Remove each other entry older than the age limit (an invalid date counts as expired), then keep the newest other entries up to the count limit. The entry order stays unchanged.
export function applyRetention(
  entries: DictationEntry[],
  retention: Partial<HistoryRetention> = DEFAULT_RETENTION,
  now: number = Date.now(),
): DictationEntry[] {
  const { maxEntries, maxAgeDays } = normalizeRetention(retention);
  const cutoff = maxAgeDays > 0 ? now - maxAgeDays * DAY_MS : null;
  let unpinned = 0;
  return entries.filter((entry) => {
    if (entry.pinned === true) return true;
    if (cutoff !== null && !(Date.parse(entry.createdAt) >= cutoff)) return false;
    unpinned += 1;
    return unpinned <= maxEntries;
  });
}

// An empty or non-numeric draft field keeps the previous value.
export function parseRetentionDraft(
  draft: { entries: string; days: string },
  previous: HistoryRetention,
): HistoryRetention {
  const draftNumber = (value: string, fallback: number) => {
    const number = Number(value);
    return value.trim() === "" || !Number.isFinite(number) ? fallback : number;
  };
  return normalizeRetention({
    maxEntries: draftNumber(draft.entries, previous.maxEntries),
    maxAgeDays: draftNumber(draft.days, previous.maxAgeDays),
  });
}

// Count the entries that the given limits delete.
export function countRemovedByRetention(
  entries: DictationEntry[],
  retention: Partial<HistoryRetention>,
  now: number = Date.now(),
): number {
  return entries.length - applyRetention(entries, retention, now).length;
}

export function loadHistory(
  retention: Partial<HistoryRetention> = DEFAULT_RETENTION,
  now: number = Date.now(),
): DictationEntry[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(data)) return [];
    const stored = data.filter(isEntry);
    const kept = applyRetention(stored, retention, now);
    if (kept.length !== data.length) saveHistory(kept);
    return kept;
  } catch {
    return [];
  }
}
export function saveHistory(entries: DictationEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* A full or blocked storage keeps the in-memory list. */
  }
}
// addHistoryEntry and removeHistoryEntry are pure. The caller saves the result with saveHistory.
export function addHistoryEntry(
  entries: DictationEntry[],
  entry: DictationEntry,
  retention: Partial<HistoryRetention> = DEFAULT_RETENTION,
  now: number = Date.now(),
) {
  return applyRetention([entry, ...entries], retention, now);
}
export function removeHistoryEntry(entries: DictationEntry[], id: string) {
  return entries.filter((entry) => entry.id !== id);
}
// Keep all pinned entries in their original order and remove all unpinned entries. The caller saves the result with saveHistory.
export function removeUnpinnedEntries(entries: DictationEntry[]): DictationEntry[] {
  return entries.filter((entry) => entry.pinned === true);
}
// Pin or unpin one entry. The caller saves the result with saveHistory.
export function togglePinHistoryEntry(entries: DictationEntry[], id: string) {
  return entries.map((entry) =>
    entry.id === id ? { ...entry, pinned: entry.pinned !== true } : entry,
  );
}
// Count the entries that the retention deletes after the toggle of one pin. A toggle can delete another entry than the toggled one.
export function countRemovedByToggle(
  entries: DictationEntry[],
  id: string,
  retention: Partial<HistoryRetention>,
  now: number = Date.now(),
): number {
  return countRemovedByRetention(togglePinHistoryEntry(entries, id), retention, now);
}
export function clearHistory() {
  localStorage.removeItem(KEY);
}
function isEntry(value: unknown): value is DictationEntry {
  return Boolean(
    value &&
    typeof value === "object" &&
    "id" in value &&
    "text" in value &&
    "createdAt" in value &&
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.text === "string" &&
    typeof value.createdAt === "string",
  );
}

export type HistoryFilter = {
  query?: string;
  pinnedOnly?: boolean;
  language?: string;
};

function normalizeLanguage(language: string | undefined): string {
  return (language?.trim() || "de").toLowerCase();
}

// Sorted unique normalized language codes present in the history; empty values default to "de".
export function historyLanguages(entries: readonly DictationEntry[]): string[] {
  return [...new Set(entries.map((entry) => normalizeLanguage(entry.language)))].sort();
}

// Filter history entries by text search, pinned state, and normalized language code.
export function filterHistory(
  entries: readonly DictationEntry[],
  filter: HistoryFilter,
): DictationEntry[] {
  const query = filter.query?.trim().toLocaleLowerCase() ?? "";
  const language = filter.language?.trim().toLowerCase() ?? "";
  return entries.filter((entry) => {
    if (filter.pinnedOnly && entry.pinned !== true) return false;
    if (language && normalizeLanguage(entry.language) !== language) return false;
    if (query && !`${entry.text} ${entry.raw}`.toLocaleLowerCase().includes(query)) return false;
    return true;
  });
}

export const HISTORY_PAGE_SIZE = 30;

// Slice filtered history entries for incremental rendering without mutating the input array.
export function paginateHistory<T>(
  entries: readonly T[],
  visibleCount: number,
): { items: T[]; remaining: number; hasMore: boolean } {
  const limit =
    Number.isFinite(visibleCount) && visibleCount > 0
      ? Math.floor(visibleCount)
      : HISTORY_PAGE_SIZE;
  const items = entries.slice(0, limit);
  const remaining = Math.max(0, entries.length - items.length);
  return { items, remaining, hasMore: remaining > 0 };
}

export type HistoryExportFormat = "markdown" | "json";

// The export holds text and metadata only. It never holds an audio field.
function exportRecord(entry: DictationEntry) {
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    language: entry.language,
    wordCount: wordCount(entry.text),
    ...(entry.durationSeconds === undefined ? {} : { durationSeconds: entry.durationSeconds }),
    text: entry.text,
    raw: entry.raw,
    pinned: entry.pinned === true,
  };
}

// Build the file content of an export. The entries keep their order. The Markdown output does not escape the dictated text.
export function buildHistoryExport(entries: DictationEntry[], format: HistoryExportFormat): string {
  const records = entries.map(exportRecord);
  if (format === "json") return `${JSON.stringify(records, null, 2)}\n`;
  const sections = records.map((record) => {
    const meta = [
      `Datum: ${record.createdAt}`,
      `Sprache: ${(record.language || "de").toUpperCase()}`,
      `Wörter: ${record.wordCount}`,
    ];
    if (record.durationSeconds !== undefined) meta.push(`Dauer: ${record.durationSeconds} s`);
    return `## ${record.createdAt}\n\n${meta.map((line) => `- ${line}`).join("\n")}\n\n${record.text}\n`;
  });
  return `# Voicely Verlauf\n\n${sections.join("\n")}`;
}

export type DailyStats = {
  day: string;
  words: number;
  dictations: number;
  medianWpm: number | null;
};

// Persisted entries are only checked for key presence, so a non-string text counts as 0 words instead of throwing.
export function wordCount(value: unknown) {
  return typeof value === "string" ? value.trim().split(/\s+/).filter(Boolean).length : 0;
}

// True only for a finite, positive microphone-recording duration. Shared by the hero WPM and the daily median.
export function hasRecordingDuration(
  entry: DictationEntry,
): entry is DictationEntry & { durationSeconds: number } {
  return (
    typeof entry.durationSeconds === "number" &&
    Number.isFinite(entry.durationSeconds) &&
    entry.durationSeconds > 0
  );
}

// True only when raw is a non-empty string that differs from text after trimming.
export function hasDistinctRawTranscript(entry: Pick<DictationEntry, "text" | "raw">): boolean {
  if (typeof entry.raw !== "string") return false;
  const raw = entry.raw.trim();
  const text = typeof entry.text === "string" ? entry.text.trim() : "";
  return raw.length > 0 && raw !== text;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function localDayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Groups the local history by local calendar day, newest day first.
// WPM uses the recorded microphone duration only; entries without a valid duration do not count towards the median.
// Entries with an unparsable createdAt cannot be assigned to a day and are ignored here.
export function computeDailyStats(entries: DictationEntry[]): DailyStats[] {
  const days = new Map<string, { words: number; dictations: number; wpm: number[] }>();
  for (const entry of entries) {
    const created = new Date(entry.createdAt);
    if (Number.isNaN(created.getTime())) continue;
    const key = localDayKey(created);
    const day = days.get(key) ?? { words: 0, dictations: 0, wpm: [] };
    const words = wordCount(entry.text);
    day.words += words;
    day.dictations += 1;
    if (hasRecordingDuration(entry)) day.wpm.push((words / entry.durationSeconds) * 60);
    days.set(key, day);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, value]) => ({
      day,
      words: value.words,
      dictations: value.dictations,
      medianWpm: value.wpm.length ? Math.round(median(value.wpm)) : null,
    }));
}
