import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useState } from "react";
import type { DictationEntry } from "../history";

/** Shows the local dictation history with search, open, copy and delete actions. */
export default function HistoryView({
  history,
  onOpen,
  onRemove,
  onClearAll,
}: {
  history: DictationEntry[];
  onOpen: (entry: DictationEntry) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}) {
  const [historyQuery, setHistoryQuery] = useState("");
  const visibleHistory = history.filter((entry) =>
    `${entry.text} ${entry.raw}`
      .toLocaleLowerCase()
      .includes(historyQuery.trim().toLocaleLowerCase()),
  );
  return (
    <section className="history">
      <div className="history-heading">
        <div>
          <p className="label">LOKALER VERLAUF</p>
          <h2>Diktate</h2>
        </div>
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
