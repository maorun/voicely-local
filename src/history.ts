export type DictationEntry = { id: string; createdAt: string; text: string; raw: string; language: string; durationSeconds?: number };
const KEY = "voicely-dictation-history";
const MAX_ENTRIES = 100;

export function loadHistory(): DictationEntry[] {
  try { const data = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(data) ? data.filter(isEntry).slice(0, MAX_ENTRIES) : []; } catch { return []; }
}
export function saveHistory(entries: DictationEntry[]) { localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES))); }
export function addHistoryEntry(entries: DictationEntry[], entry: DictationEntry) { const next = [entry, ...entries].slice(0, MAX_ENTRIES); saveHistory(next); return next; }
export function removeHistoryEntry(entries: DictationEntry[], id: string) { const next = entries.filter((entry) => entry.id !== id); saveHistory(next); return next; }
export function clearHistory() { localStorage.removeItem(KEY); }
function isEntry(value: unknown): value is DictationEntry { return Boolean(value && typeof value === "object" && "id" in value && "text" in value && "createdAt" in value); }

export type DailyStats = { day: string; words: number; dictations: number; medianWpm: number | null };

// Persisted entries are only checked for key presence, so a non-string text counts as 0 words instead of throwing.
export function wordCount(value: unknown) { return typeof value === "string" ? value.trim().split(/\s+/).filter(Boolean).length : 0; }

// True only for a finite, positive microphone-recording duration. Shared by the hero WPM and the daily median.
export function hasRecordingDuration(entry: DictationEntry): entry is DictationEntry & { durationSeconds: number } {
  return typeof entry.durationSeconds === "number" && Number.isFinite(entry.durationSeconds) && entry.durationSeconds > 0;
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
// Entries with an unparsable createdAt cannot be assigned to a day and are skipped here, but still count in the total word count.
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
    if (hasRecordingDuration(entry)) day.wpm.push(words / entry.durationSeconds * 60);
    days.set(key, day);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, value]) => ({ day, words: value.words, dictations: value.dictations, medianWpm: value.wpm.length ? Math.round(median(value.wpm)) : null }));
}
