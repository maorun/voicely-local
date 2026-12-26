/** Maximum number of chained rewrite undo steps kept in memory. */
export const MAX_REWRITE_UNDO_STEPS = 5;

/**
 * In-memory undo state for chained local rewrites.
 * Memory only: never write it to the history or to `localStorage`.
 */
export type RewriteUndo = {
  /** Previous editor texts in chronological order; the last entry is restored first. */
  stack: string[];
  /** Editor text captured when a rewrite starts, pushed onto `stack` only on a changed completion. */
  pending: string | null;
};

/** Empty undo state with no stored steps and no in-flight rewrite. */
export const EMPTY_REWRITE_UNDO: RewriteUndo = { stack: [], pending: null };

/** Events that change the undo state. The hook sends one event for each transition. */
export type RewriteUndoEvent =
  | { type: "edit" }
  | { type: "dictation" }
  | { type: "start"; source: string }
  | { type: "complete"; result: string }
  | { type: "fail" }
  | { type: "undo" };

/**
 * Computes the next undo state.
 * - `start` remembers the pre-rewrite text as `pending` while preserving `stack`.
 * - `complete` pushes `pending` onto `stack` (capped at `MAX_REWRITE_UNDO_STEPS`, dropping oldest)
 *   when the source is non-empty and changed, and clears `pending`.
 * - `fail` clears `pending` while keeping existing `stack`.
 * - `undo` pops the top entry from `stack` so repeated undo calls step back through chained rewrites.
 * - `edit` and `dictation` clear both `stack` and `pending`.
 */
export function nextRewriteUndo(current: RewriteUndo, event: RewriteUndoEvent): RewriteUndo {
  switch (event.type) {
    case "edit":
    case "dictation":
      return EMPTY_REWRITE_UNDO;
    case "start":
      return { stack: current.stack, pending: event.source };
    case "fail":
      return current.pending === null ? current : { stack: current.stack, pending: null };
    case "complete": {
      const source = current.pending;
      if (source === null || !source.trim() || event.result === source) {
        return current.pending === null ? current : { stack: current.stack, pending: null };
      }
      return {
        stack: [...current.stack, source].slice(-MAX_REWRITE_UNDO_STEPS),
        pending: null,
      };
    }
    case "undo": {
      if (current.pending !== null || current.stack.length === 0) return current;
      return { stack: current.stack.slice(0, -1), pending: null };
    }
  }
}

/** Number of available rewrite undo steps (0 while a rewrite is in flight). */
export function undoCount(undo: RewriteUndo): number {
  return undo.pending !== null ? 0 : undo.stack.length;
}

/** The undo button stays visible whenever at least one step is available and no rewrite is running. */
export function undoVisible(undo: RewriteUndo): boolean {
  return undoCount(undo) > 0;
}

/** Returns the top text to restore, or `null` when no undo applies. */
export function undoRestoreText(undo: RewriteUndo): string | null {
  return undoVisible(undo) ? undo.stack[undo.stack.length - 1] : null;
}
