import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildHistoryExport,
  computeDailyStats,
  filterHistory,
  hasDistinctRawTranscript,
  HISTORY_PAGE_SIZE,
  historyLanguages,
  paginateHistory,
  type DictationEntry,
  type HistoryExportFormat,
} from "../history";

/** Shows the local dictation history with search, open, paste, copy and delete actions. */
export default function HistoryView({
  history,
  canPaste,
  onOpen,
  onPaste,
  onRemove,
  onTogglePin,
  onClearUnpinned,
  onClearAll,
  onStatus,
}: {
  history: DictationEntry[];
  canPaste: boolean;
  onOpen: (entry: DictationEntry) => void;
  onPaste: (text: string) => void;
  onRemove: (id: string) => void;
  onTogglePin: (id: string) => void;
  onClearUnpinned: () => void;
  onClearAll: () => void;
  onStatus: (message: string) => void;
}) {
  const [historyQuery, setHistoryQuery] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [languageFilter, setLanguageFilter] = useState("");
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  useEffect(() => {
    setVisibleCount(HISTORY_PAGE_SIZE);
  }, [historyQuery, pinnedOnly, languageFilter]);
  const languages = useMemo(() => historyLanguages(history), [history]);
  const activeLanguage = languages.includes(languageFilter) ? languageFilter : "";
  const hasActiveFilter = Boolean(historyQuery.trim() || pinnedOnly || activeLanguage);
  const hasPinned = history.some((entry) => entry.pinned === true);
  const hasUnpinned = history.some((entry) => entry.pinned !== true);
  const hasPinnedAndUnpinned = hasPinned && hasUnpinned;
  const visibleHistory = useMemo(
    () =>
      filterHistory(history, {
        query: historyQuery,
        pinnedOnly,
        language: activeLanguage,
      }),
    [history, historyQuery, pinnedOnly, activeLanguage],
  );
  const {
    items: paginatedHistory,
    remaining,
    hasMore,
  } = useMemo(() => paginateHistory(visibleHistory, visibleCount), [visibleHistory, visibleCount]);
  const dailyStats = useMemo(() => computeDailyStats(history).slice(0, 7), [history]);
  // Export the visible entries. Rust opens the save dialog and writes the file, so the WebView never picks the path.
  async function exportEntries(format: HistoryExportFormat) {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const saved = await invoke<boolean>("export_history_file", {
        content: buildHistoryExport(visibleHistory, format),
        format,
      });
      if (saved) {
        onStatus(
          `${visibleHistory.length} Diktate exportiert${hasActiveFilter ? " (Filter aktiv)" : ""}`,
        );
      }
    } catch (error) {
      onStatus(`Export fehlgeschlagen: ${String(error)}`);
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  }
  return (
    <section className="history">
      <div className="history-heading">
        <div>
          <p className="label">LOKALER VERLAUF</p>
          <h2>Diktate</h2>
        </div>
        {visibleHistory.length > 0 && (
          <span>
            <button disabled={exporting} onClick={() => void exportEntries("markdown")}>
              Als Markdown exportieren
            </button>
            <button disabled={exporting} onClick={() => void exportEntries("json")}>
              Als JSON exportieren
            </button>
          </span>
        )}
        {hasPinnedAndUnpinned && (
          <button
            className="clear-history"
            onClick={() => {
              if (
                confirm(
                  "Alle nicht angehefteten Diktate löschen? Angeheftete Einträge bleiben erhalten.",
                )
              ) {
                onClearUnpinned();
              }
            }}
          >
            Unangeheftete löschen
          </button>
        )}
        {history.length > 0 && (
          <button
            className="clear-history"
            onClick={() => {
              if (confirm("Alle lokalen Diktate löschen, auch angeheftete?")) {
                onClearAll();
              }
            }}
          >
            Alle löschen
          </button>
        )}
      </div>
      {dailyStats.length > 0 && (
        <details className="daily-stats">
          <summary>
            Letzte 7 Tage mit Diktaten <span>⌄</span>
          </summary>
          <table>
            <thead>
              <tr>
                <th>Tag</th>
                <th>Wörter</th>
                <th>Diktate</th>
                <th>Median WPM</th>
              </tr>
            </thead>
            <tbody>
              {dailyStats.map((day) => (
                <tr key={day.day}>
                  <td>
                    {new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" }).format(
                      new Date(`${day.day}T12:00:00`),
                    )}
                  </td>
                  <td>{day.words.toLocaleString("de-DE")}</td>
                  <td>{day.dictations}</td>
                  <td>{day.medianWpm ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Median pro Tag, nur Aufnahmedauer. Alle Werte stammen aus dem lokalen Verlauf.</p>
        </details>
      )}
      <div className="history-filters">
        <input
          className="history-search"
          value={historyQuery}
          onChange={(event) => setHistoryQuery(event.target.value)}
          placeholder="Diktate lokal durchsuchen …"
        />
        <select
          aria-label="Nach Sprache filtern"
          className="history-filter-select"
          value={activeLanguage}
          onChange={(event) => setLanguageFilter(event.target.value)}
        >
          <option value="">Alle Sprachen</option>
          {languages.map((lang) => (
            <option key={lang} value={lang}>
              {lang.toUpperCase()}
            </option>
          ))}
        </select>
        <label className="history-filter-toggle">
          <input
            type="checkbox"
            checked={pinnedOnly}
            onChange={(event) => setPinnedOnly(event.target.checked)}
          />
          <span>Nur angeheftete</span>
        </label>
      </div>
      {visibleHistory.length ? (
        <div className="history-list">
          {paginatedHistory.map((entry) => (
            <article className="history-entry" key={entry.id}>
              <div>
                <div className="history-meta">
                  <time>
                    {new Intl.DateTimeFormat("de-DE", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(entry.createdAt))}
                  </time>
                  <span className="history-lang">{(entry.language || "de").toUpperCase()}</span>
                  {entry.pinned === true && <span className="history-lang">Angeheftet</span>}
                </div>
                <p>{entry.text}</p>
              </div>
              <span>
                <button onClick={() => onOpen(entry)}>Öffnen</button>
                <button
                  disabled={!canPaste}
                  title={
                    canPaste
                      ? "Diktat direkt in die zuvor aktive App einfügen"
                      : "Einfügen benötigt Bedienungshilfen und eine freie App (keine aktive Aufnahme oder Umformulierung)"
                  }
                  onClick={() => onPaste(entry.text)}
                >
                  Einfügen
                </button>
                <button onClick={() => void writeText(entry.text)}>Kopieren</button>
                {hasDistinctRawTranscript(entry) && (
                  <button
                    onClick={() => {
                      void writeText(entry.raw);
                      onStatus("Roh-Transkript kopiert");
                    }}
                  >
                    Roh kopieren
                  </button>
                )}
                <button aria-pressed={entry.pinned === true} onClick={() => onTogglePin(entry.id)}>
                  {entry.pinned === true ? "Lösen" : "Anheften"}
                </button>
                <button className="delete-history" onClick={() => onRemove(entry.id)}>
                  Löschen
                </button>
              </span>
            </article>
          ))}
          {hasMore && (
            <button
              type="button"
              className="history-load-more"
              onClick={() => setVisibleCount((count) => count + HISTORY_PAGE_SIZE)}
            >
              {`Mehr anzeigen (${remaining} weitere)`}
            </button>
          )}
        </div>
      ) : (
        <p className="history-empty">
          {history.length
            ? "Keine lokalen Diktate entsprechen den Filtern."
            : "Noch keine Diktate gespeichert. Audio wird niemals im Verlauf abgelegt."}
        </p>
      )}
    </section>
  );
}
