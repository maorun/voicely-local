import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  addHistoryEntry,
  applyRetention,
  clearHistory,
  countRemovedByRetention,
  loadHistory,
  normalizeRetention,
  parseRetentionDraft,
  removeHistoryEntry,
  saveHistory,
  type DictationEntry,
} from "../history";
import type { Settings } from "../settings";

/** Holds the history state, the retention limits and the retention draft of the settings. */
export function useHistory(
  settings: Pick<Settings, "historyMaxEntries" | "historyMaxAgeDays">,
  setSettings: Dispatch<SetStateAction<Settings>>,
) {
  const [history, setHistory] = useState<DictationEntry[]>(() =>
    loadHistory(
      normalizeRetention({
        maxEntries: settings.historyMaxEntries,
        maxAgeDays: settings.historyMaxAgeDays,
      }),
    ),
  );
  // Apply the retention limits when the user changes them, and keep the latest limits for the dictation callbacks.
  const retention = normalizeRetention({
    maxEntries: settings.historyMaxEntries,
    maxAgeDays: settings.historyMaxAgeDays,
  });
  const retentionRef = useRef(retention);
  retentionRef.current = retention;
  const [retentionDraft, setRetentionDraft] = useState({
    entries: String(retention.maxEntries),
    days: String(retention.maxAgeDays),
  });
  // Commit the typed limits on blur, so a partial number such as "1" of "10" deletes no entry.
  function commitRetentionDraft() {
    const next = parseRetentionDraft(retentionDraft, retention);
    const deleted = countRemovedByRetention(history, next);
    if (
      deleted > 0 &&
      !confirm(
        `Mit diesen Limits löscht Voicely ${deleted} gespeicherte${deleted === 1 ? "s Diktat" : " Diktate"} unwiderruflich. Fortfahren?`,
      )
    ) {
      setRetentionDraft({
        entries: String(retention.maxEntries),
        days: String(retention.maxAgeDays),
      });
      return;
    }
    setSettings((current) => ({
      ...current,
      historyMaxEntries: next.maxEntries,
      historyMaxAgeDays: next.maxAgeDays,
    }));
    setRetentionDraft({ entries: String(next.maxEntries), days: String(next.maxAgeDays) });
  }
  // Skip the save for the loaded list, so an unreadable stored value stays untouched until the first change.
  const initialHistoryRef = useRef(history);
  // Apply the limits and save the history after each change. The state updaters stay free of side effects.
  useEffect(() => {
    const kept = applyRetention(history, retention);
    if (kept.length !== history.length) {
      setHistory(kept);
      return;
    }
    if (history !== initialHistoryRef.current) saveHistory(history);
  }, [history, retention.maxEntries, retention.maxAgeDays]);

  function addEntry(entry: DictationEntry) {
    setHistory((current) => addHistoryEntry(current, entry, retentionRef.current));
  }
  function removeEntry(id: string) {
    setHistory((current) => removeHistoryEntry(current, id));
  }
  function clearAll() {
    clearHistory();
    setHistory([]);
  }

  return {
    history,
    addEntry,
    removeEntry,
    clearAll,
    retentionDraft,
    setRetentionDraft,
    commitRetentionDraft,
  };
}
