import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useRef, useState } from "react";
import { buildHistoryExport, type DictationEntry, type HistoryExportFormat } from "../history";

/** Shows the local dictation history with search, open, copy and delete actions. */
export default function HistoryView({
  history,
  onOpen,
  onRemove,
  onClearAll,
  onStatus,
}: {
  history: DictationEntry[];
  onOpen: (entry: DictationEntry) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onStatus: (message: string) => void;
}) {
  const [historyQuery, setHistoryQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const visibleHistory = history.filter((entry) =>
    `${entry.text} ${entry.raw}`
      .toLocaleLowerCase()
      .includes(historyQuery.trim().toLocaleLowerCase()),
  );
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
          `${visibleHistory.length} Diktate exportiert${historyQuery.trim() ? " (Suchfilter aktiv)" : ""}`,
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
        {history.length > 0 && (
          <button
            className="clear-history"
            onClick={() => {
              if (confirm("Alle lokalen Diktate löschen?")) {
                onClearAll();
              }
            }}
          >
            Alle löschen
          </button>
        )}
      </div>
      <input
        className="history-search"
        value={historyQuery}
        onChange={(event) => setHistoryQuery(event.target.value)}
        placeholder="Diktate lokal durchsuchen …"
      />
      {visibleHistory.length ? (
        <div className="history-list">
          {visibleHistory.map((entry) => (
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
                </div>
                <p>{entry.text}</p>
              </div>
              <span>
                <button onClick={() => onOpen(entry)}>Öffnen</button>
                <button onClick={() => void writeText(entry.text)}>Kopieren</button>
                <button className="delete-history" onClick={() => onRemove(entry.id)}>
                  Löschen
                </button>
              </span>
            </article>
          ))}
        </div>
      ) : (
        <p className="history-empty">
          {history.length
            ? "Keine lokalen Diktate entsprechen der Suche."
            : "Noch keine Diktate gespeichert. Audio wird niemals im Verlauf abgelegt."}
        </p>
      )}
    </section>
  );
}
