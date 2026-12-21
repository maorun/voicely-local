export type TextSelection = { start: number; end: number };

export type InsertResult = { text: string; cursor: number };

/** Opening marks that attach to the next word without a space, for example "(" or "„". */
const OPENING = /[(\[{«„“‘¿¡]$/u;
/** Characters that attach to the previous word without a space, for example "!" or ")". */
const CLOSING = /^[\s.,;:!?)\]}»”’%…]/u;

const clamp = (value: number, max: number) =>
  Math.min(Math.max(Number.isFinite(value) ? Math.trunc(value) : max, 0), max);

/**
 * Inserts a dictation into the editor text at the cursor, or over the selection.
 * Keeps one space between the words and adds no space before a closing mark.
 * Returns the new text and the cursor position behind the inserted dictation.
 */
export function insertAtCursor(
  current: string,
  dictation: string,
  selection: TextSelection | null,
): InsertResult {
  const insertion = dictation.trim();
  if (!insertion)
    return { text: current, cursor: clamp(selection?.end ?? current.length, current.length) };
  const start = clamp(selection?.start ?? current.length, current.length);
  const end = clamp(selection?.end ?? current.length, current.length);
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  const before = current.slice(0, first);
  const after = current.slice(last);
  const lead = before !== "" && !/\s$/u.test(before) && !OPENING.test(before) ? " " : "";
  const trail = after !== "" && !CLOSING.test(after) ? " " : "";
  const text = `${before}${lead}${insertion}${trail}${after}`;
  return { text, cursor: before.length + lead.length + insertion.length };
}

/**
 * Returns the editor text after a finished dictation. With the setting off, the dictation replaces the text.
 * With the setting on, the dictation goes to the cursor and the earlier text stays.
 */
export function applyDictation(
  current: string,
  dictation: string,
  insertEnabled: boolean,
  selection: TextSelection | null,
): InsertResult {
  if (!insertEnabled) return { text: dictation, cursor: dictation.length };
  return insertAtCursor(current, dictation, selection);
}

/** Tells whether the editor text equals the polished dictation, so the correction memory can compare edits against it. */
export function editorHoldsOnlyDictation(editorText: string, polished: string): boolean {
  return editorText.trim() === polished.trim();
}
