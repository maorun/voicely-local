import { useEffect, useMemo, useState } from "react";
import { matchEditorShortcut } from "../editorShortcuts";
import type { TextSelection } from "../insertAtCursor";
import type { RewriteAction } from "../hooks/useDictation";
import type { Settings, TranslationLanguage } from "../settings";
import type { UserAction } from "../userActions";
import { normalizeTerm } from "../vocabulary";
import { diffWords } from "../wordDiff";

type WorkspaceViewProps = {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  ready: boolean;
  status: string;
  recording: boolean;
  busy: boolean;
  rewriting: boolean;
  modelWarming: boolean;
  shortcut: boolean;
  raw: string;
  setRaw: (raw: string) => void;
  text: string;
  setText: (text: string) => void;
  setSelection: (selection: TextSelection | null) => void;
  toggleRecording: () => Promise<void>;
  toggleShortcut: () => Promise<void>;
  transcribeWavFile: () => Promise<void>;
  retainCorrection: (current: string) => void;
  onAddVocabularyTerm: (term: string) => void;
  repolish: () => void;
  rewrite: (action: RewriteAction | UserAction) => void;
  cancelRewrite: () => void;
  canUndoRewrite: boolean;
  rewriteUndoCount?: number;
  rewriteUndoBefore?: string | null;
  undoRewrite: () => void;
  autoPaste: () => void;
  copy: () => void;
};

/** Formats the editor footer summary with word and character counts, or an empty-state label. */
export function formatEditorCounts(text: string): string {
  if (!text) return "Keine Aufnahme";
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const wordLabel = words === 1 ? "1 Wort" : `${words} Wörter`;
  return `${wordLabel} · ${text.length} Zeichen`;
}

/** Shows the recorder card and the editor card with the rewrite actions. */
export default function WorkspaceView({
  settings,
  update,
  ready,
  status,
  recording,
  busy,
  rewriting,
  modelWarming,
  shortcut,
  raw,
  setRaw,
  text,
  setText,
  setSelection,
  toggleRecording,
  toggleShortcut,
  transcribeWavFile,
  retainCorrection,
  onAddVocabularyTerm,
  repolish,
  rewrite,
  cancelRewrite,
  canUndoRewrite,
  rewriteUndoCount = canUndoRewrite ? 1 : 0,
  rewriteUndoBefore = null,
  undoRewrite,
  autoPaste,
  copy,
}: WorkspaceViewProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [selectedTerm, setSelectedTerm] = useState("");
  const hasRaw = raw.trim().length > 0;
  const canShowDiff = canUndoRewrite && !rewriting && rewriteUndoBefore !== null;
  const diffTokens = useMemo(
    () =>
      canShowDiff && showDiff && rewriteUndoBefore !== null
        ? diffWords(rewriteUndoBefore, text)
        : [],
    [canShowDiff, showDiff, rewriteUndoBefore, text],
  );

  useEffect(() => {
    if (!canShowDiff) setShowDiff(false);
  }, [canShowDiff]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = matchEditorShortcut(event, {
        hasText: text.length > 0,
        busy,
        rewriting,
        canUndoRewrite,
      });
      if (!action) return;
      event.preventDefault();
      if (action === "paste") autoPaste();
      else if (action === "copy") copy();
      else undoRewrite();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [text, busy, rewriting, canUndoRewrite, autoPaste, copy, undoRewrite]);

  function syncSelectedTerm(target: HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = target;
    setSelectedTerm(
      selectionEnd > selectionStart ? normalizeTerm(value.slice(selectionStart, selectionEnd)) : "",
    );
  }

  function clearEditor() {
    setText("");
    setRaw("");
    setSelection(null);
    setSelectedTerm("");
    setShowRaw(false);
    setShowDiff(false);
  }

  return (
    <section className="workspace">
      <div className="recorder card">
        <div className="card-top">
          <div>
            <p className="label">DIKTAT</p>
            <h2>
              {recording
                ? "Ich höre zu"
                : busy
                  ? "Verarbeite Aufnahme"
                  : ready
                    ? "Bereit, wenn du es bist"
                    : "Engine wird eingerichtet"}
            </h2>
          </div>
          <span
            className={recording ? "live" : busy ? "processing" : "idle"}
            role="status"
            aria-live="polite"
          >
            {recording ? "● LIVE" : busy ? "◍ VERARBEITUNG" : ready ? "● BEREIT" : "● SETUP"}
          </span>
        </div>
        <button
          className={recording ? "record active" : "record"}
          onClick={toggleRecording}
          disabled={busy || !ready}
          aria-label="Aufnahme umschalten"
        >
          <span>{recording ? "■" : "●"}</span>
        </button>
        <p className="status">{status}</p>
        <button className="shortcut" onClick={toggleShortcut} disabled={!ready}>
          {shortcut ? `${settings.shortcut} ist aktiv` : "Globalen Shortcut aktivieren"}
        </button>
        <button
          type="button"
          className="wav-import"
          onClick={transcribeWavFile}
          disabled={busy || recording || !ready}
        >
          WAV-Datei transkribieren
        </button>
      </div>
      <div className="editor card">
        <div className="card-top">
          <div>
            <p className="label">AUSGABE</p>
            <h2>Polierter Text</h2>
          </div>
          <span className="editor-selects">
            <select
              value={settings.tone}
              onChange={(e) => update("tone", e.target.value as Settings["tone"])}
            >
              <option value="neutral">Neutral</option>
              <option value="professional">Professionell</option>
              <option value="casual">Locker</option>
            </select>
            <select
              value={settings.translationLanguage}
              onChange={(e) => update("translationLanguage", e.target.value as TranslationLanguage)}
              aria-label="Übersetzungszielsprache"
              title="Nur für die Aktion Übersetzen"
            >
              <option value="de">Übersetzen nach: Deutsch</option>
              <option value="en">Übersetzen nach: Englisch</option>
              <option value="fr">→ Französisch</option>
              <option value="es">→ Spanisch</option>
            </select>
          </span>
        </div>
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSelection({ start: e.target.selectionStart, end: e.target.selectionEnd });
            syncSelectedTerm(e.target);
          }}
          onSelect={(e) => {
            setSelection({
              start: e.currentTarget.selectionStart,
              end: e.currentTarget.selectionEnd,
            });
            syncSelectedTerm(e.currentTarget);
          }}
          onBlur={(e) => {
            // A selection must not stay armed while the editor has no focus. The next dictation would replace it.
            setSelection({ start: e.target.selectionEnd, end: e.target.selectionEnd });
            setSelectedTerm("");
            retainCorrection(e.target.value);
          }}
          placeholder="Dein aufbereiteter Text erscheint hier …"
        />
        {hasRaw && (
          <div className="raw-transcript-section">
            <button
              type="button"
              className="raw-transcript-toggle"
              aria-expanded={showRaw}
              aria-controls="editor-raw-transcript"
              onClick={() => setShowRaw((current) => !current)}
            >
              {showRaw ? "Roh-Transkript ausblenden" : "Roh-Transkript anzeigen"}
            </button>
            {showRaw && (
              <div
                id="editor-raw-transcript"
                className="raw-transcript-panel"
                role="region"
                aria-label="Roh-Transkript"
              >
                <p className="label">ROH-TRANSKRIPT</p>
                <p className="raw raw-transcript-text">{raw}</p>
              </div>
            )}
          </div>
        )}
        <div className="rewrite-actions">
          <button onClick={() => rewrite("shorten")} disabled={!text || busy}>
            Kürzen
          </button>
          <button onClick={() => rewrite("professional")} disabled={!text || busy}>
            Professioneller
          </button>
          <button onClick={() => rewrite("email")} disabled={!text || busy}>
            Als E-Mail
          </button>
          <button onClick={() => rewrite("bullets")} disabled={!text || busy}>
            Stichpunkte
          </button>
          <button onClick={() => rewrite("translate")} disabled={!text || busy}>
            Übersetzen
          </button>
          {settings.userActions.map((action) => (
            <button
              key={action.id}
              className="user-action"
              onClick={() => rewrite(action)}
              disabled={!text || busy}
              title={action.instruction}
            >
              {action.name}
            </button>
          ))}
          {hasRaw && (
            <button
              type="button"
              className="repolish"
              onClick={repolish}
              disabled={busy}
              title="Roh-Transkript mit aktuellem Ton und Verarbeitungsgrad neu aufbereiten"
            >
              Neu aufbereiten
            </button>
          )}
          {rewriting && (
            <button className="cancel-rewrite" onClick={cancelRewrite}>
              Umformulieren abbrechen
            </button>
          )}
          {canUndoRewrite && !rewriting && (
            <button
              className="undo-rewrite"
              onClick={undoRewrite}
              title="Letzte Umformulierung rückgängig machen (⇧⌘Z)"
            >
              {rewriteUndoCount > 1 ? `Rückgängig (${rewriteUndoCount})` : "Rückgängig"}
            </button>
          )}
          {canShowDiff && (
            <button
              type="button"
              className="toggle-diff"
              aria-expanded={showDiff}
              aria-controls="editor-rewrite-diff"
              onClick={() => setShowDiff((current) => !current)}
            >
              {showDiff ? "Änderungen ausblenden" : "Änderungen anzeigen"}
            </button>
          )}
          {selectedTerm && (
            <button
              type="button"
              className="add-vocabulary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onAddVocabularyTerm(selectedTerm)}
              title={`„${selectedTerm}“ zum Whisper-Vokabular hinzufügen`}
            >
              + Vokabular
            </button>
          )}
          {modelWarming && !rewriting && (
            <span className="warming-note">
              Lokales Schreibmodell wird im Hintergrund vorbereitet …
            </span>
          )}
        </div>
        {canShowDiff && showDiff && (
          <div
            id="editor-rewrite-diff"
            className="rewrite-diff-panel"
            role="region"
            aria-label="Änderungen der Umformulierung"
          >
            <p className="label">ÄNDERUNGEN</p>
            <div className="word-diff" aria-label="Wortvergleich">
              {diffTokens.length === 0 ? (
                <span className="diff-equal">—</span>
              ) : (
                diffTokens.map((token, index) => {
                  if (token.kind === "removed") {
                    return (
                      <del key={`${index}-${token.text}`} className="diff-removed">
                        {token.text}
                      </del>
                    );
                  }
                  if (token.kind === "added") {
                    return (
                      <ins key={`${index}-${token.text}`} className="diff-added">
                        {token.text}
                      </ins>
                    );
                  }
                  return (
                    <span key={`${index}-${token.text}`} className="diff-equal">
                      {token.text}
                    </span>
                  );
                })
              )}
            </div>
          </div>
        )}
        <footer>
          <span>{formatEditorCounts(text)}</span>
          <span className="output-actions">
            <button className="clear" onClick={clearEditor} disabled={!text || busy}>
              Leeren
            </button>
            <button
              className="paste"
              onClick={autoPaste}
              disabled={!text || busy}
              title="In aktive App einfügen (⌘↩)"
            >
              In aktive App einfügen
            </button>
            <button
              className="copy"
              onClick={copy}
              disabled={!text}
              title="In Zwischenablage kopieren (⇧⌘C)"
            >
              Kopieren ↗
            </button>
          </span>
        </footer>
      </div>
    </section>
  );
}
