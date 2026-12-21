/** The editor text before and after the last completed rewrite. Memory only: never write it to the history or to `localStorage`. */
export type RewriteUndo = { before: string; after: string };

/** Events that change the undo state. The hook sends one event for each transition. */
export type RewriteUndoEvent =
  | { type: "edit" }
  | { type: "dictation" }
  | { type: "rewrite-start" }
  | { type: "rewrite-end"; cancelled: boolean; source: string; result: string };

/**
 * Computes the next undo state. Each edit, dictation or rewrite start drops it.
 * A completed rewrite that changed the text stores the text from before the rewrite.
 * A cancelled rewrite, an error or an unchanged result offers no undo.
 */
export function nextRewriteUndo(
  _current: RewriteUndo | null,
  event: RewriteUndoEvent,
): RewriteUndo | null {
  if (event.type !== "rewrite-end") return null;
  if (event.cancelled) return null;
  if (!event.source.trim() || event.result === event.source) return null;
  return { before: event.source, after: event.result };
}

/** The undo button stays visible only while the editor still holds the rewritten text. */
export function undoVisible(undo: RewriteUndo | null, currentText: string): boolean {
  return undo !== null && currentText === undo.after;
}

/** Returns the text to restore, or `null` when no undo applies. */
export function undoRestoreText(undo: RewriteUndo | null, currentText: string): string | null {
  return undoVisible(undo, currentText) && undo ? undo.before : null;
}
