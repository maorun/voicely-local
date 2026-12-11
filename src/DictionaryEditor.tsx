import { useMemo, useRef, useState } from "react";
import {
  dictionaryIssueMessages,
  dictionaryRulesFromText,
  dictionaryTextFromRules,
  previewDictionary,
  validateDictionaryRules,
} from "./text";

const SAMPLE_SENTENCE = "Ich teste Tayless mit Rovo Dev.";

type Props = { dictionary: string; onChange: (dictionary: string) => void };
type Row = { id: number; text: string };

/** Table editor for the personal dictionary: one row per rule, per-row validation and a live preview. */
export default function DictionaryEditor({ dictionary, onChange }: Props) {
  const [rows, setRows] = useState<Row[]>(() =>
    dictionaryRulesFromText(dictionary).map((text, id) => ({ id, text })),
  );
  // The ref changes only in the add handler, never during render or in a state updater. Loaded rows use the ids 0 to n-1.
  const nextId = useRef(rows.length);
  const rules = useMemo(() => rows.map((row) => row.text), [rows]);
  const [sample, setSample] = useState(SAMPLE_SENTENCE);
  const issues = useMemo(() => validateDictionaryRules(rules), [rules]);
  const invalidCount = issues.filter(Boolean).length;
  const preview = useMemo(() => previewDictionary(sample, rules), [sample, rules]);

  function commit(next: Row[]) {
    setRows(next);
    // Only valid rules reach the saved settings; an invalid row stays in this editor until the user fixes it.
    onChange(dictionaryTextFromRules(next.map((row) => row.text)));
  }

  return (
    <div className="dictionary">
      <strong className="dictionary-title">Persönliches Wörterbuch</strong>
      <span>
        Eine Zeile pro Regel: gesprochen =&gt; gewünschte Schreibweise. Zeilen mit # am Anfang sind
        Kommentare.
      </span>
      <table className="dictionary-table" aria-label="Wörterbuch-Regeln">
        <tbody>
          {rows.map((row, index) => {
            const issue = issues[index];
            const messageId = `dictionary-issue-${row.id}`;
            return (
              <tr key={row.id} className={issue ? "dictionary-row invalid" : "dictionary-row"}>
                <td>
                  <input
                    value={row.text}
                    spellCheck={false}
                    placeholder="Tayless => Typeless"
                    aria-label={`Regel ${index + 1}`}
                    aria-invalid={issue ? true : undefined}
                    aria-describedby={issue ? messageId : undefined}
                    onChange={(event) =>
                      commit(
                        rows.map((current) =>
                          current.id === row.id
                            ? { ...current, text: event.target.value }
                            : current,
                        ),
                      )
                    }
                  />
                  {issue && (
                    <small id={messageId} className="dictionary-issue">
                      {dictionaryIssueMessages[issue]} Diese Regel wird nicht gespeichert.
                    </small>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className="delete-history"
                    aria-label={`Regel ${index + 1} löschen`}
                    onClick={() => commit(rows.filter((current) => current.id !== row.id))}
                  >
                    Löschen
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <small className="dictionary-empty">Noch keine Regeln.</small>}
      <button
        type="button"
        className="refresh-microphones"
        onClick={() => {
          const id = nextId.current++;
          setRows((current) => [...current, { id, text: "" }]);
        }}
      >
        Regel hinzufügen
      </button>
      {invalidCount > 0 && (
        <small className="dictionary-summary" role="status">
          {invalidCount === 1
            ? "1 Regel ist ungültig und nicht gespeichert."
            : `${invalidCount} Regeln sind ungültig und nicht gespeichert.`}
        </small>
      )}
      <label className="dictionary-preview">
        Live-Vorschau
        <input
          value={sample}
          onChange={(event) => setSample(event.target.value)}
          aria-label="Beispielsatz für die Vorschau"
        />
        <output aria-live="polite">{preview}</output>
      </label>
    </div>
  );
}
