export type DictationEntry = {
  id: string;
  createdAt: string;
  text: string;
  raw: string;
  language: string;
  durationSeconds?: number;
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

// Entries are ordered newest first. Remove each entry older than the age limit (an invalid date counts as expired), then keep the newest entries up to the count limit.
export function applyRetention(
  entries: DictationEntry[],
  retention: Partial<HistoryRetention> = DEFAULT_RETENTION,
  now: number = Date.now(),
): DictationEntry[] {
  const { maxEntries, maxAgeDays } = normalizeRetention(retention);
  const cutoff = maxAgeDays > 0 ? now - maxAgeDays * DAY_MS : null;
  const fresh =
    cutoff === null
      ? entries
      : entries.filter((entry) => {
          const created = Date.parse(entry.createdAt);
          return created >= cutoff;
        });
  return fresh.slice(0, maxEntries);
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

export type HistoryExportFormat = "markdown" | "json";

const countWords = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;

// The export holds text and metadata only. It never holds an audio field.
function exportRecord(entry: DictationEntry) {
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    language: entry.language,
    wordCount: countWords(entry.text ?? ""),
    ...(entry.durationSeconds === undefined ? {} : { durationSeconds: entry.durationSeconds }),
    text: entry.text,
    raw: entry.raw,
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
