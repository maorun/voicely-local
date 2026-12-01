// Detects whether a spoken self-correction changed a dictation, so the UI can make the change visible.

/** A spoken correction marker. The same words trigger the local "correct" rewrite. */
export const SPOKEN_CORRECTION = /\b(?:nein|ich meine|korrektur)\b/iu;

/** The deterministic time correction of `polishTranscript`, for example "um 3 Uhr, ich meine 4 Uhr". */
const TIME_CORRECTION = /\b(?:ich\s+meine|korrektur)[:\s]+\d{1,2}(?::\d{2})?\s*Uhr\b/iu;

export type CorrectionNotice = { before: string; after: string };

/**
 * Returns the notice for a dictation whose spoken correction changed the text, otherwise `null`.
 * `before` is the text without the local rewrite, `after` the final text. Only text is compared.
 */
export function detectCorrection(raw: string, before: string, after: string): CorrectionNotice | null {
  if (!SPOKEN_CORRECTION.test(raw)) return null;
  const rewritten = before !== after;
  const timeResolved = TIME_CORRECTION.test(raw) && !TIME_CORRECTION.test(after);
  return rewritten || timeResolved ? { before, after } : null;
}
