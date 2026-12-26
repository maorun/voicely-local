import { parseDictionary } from "./text";

// Vocabulary for the Whisper initial prompt.
// The prompt lists the written side of the personal dictionary and the terms that the user approved from Hindsight
// suggestions. Hindsight terms never reach Whisper without this approval. The native side cleans and limits the prompt again.

/**
 * Prompt budget in characters. Whisper keeps only the last 224 prompt tokens and drops the head of a longer prompt.
 * The head holds the terms with the highest priority. Rare names use about 1.5 to 3 characters per token,
 * so 300 characters stay below the limit even for unusual words.
 */
export const WHISPER_PROMPT_MAX_CHARS = 300;
export const MAX_APPROVED_TERMS = 100;
export const MAX_TERM_CHARS = 64;

const sameTerm = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const hasContent = (term: string) => /[\p{L}\p{N}]/u.test(term);

/** Cleans one term. Control characters, commas and whitespace runs become one space. Returns "" for an unusable term. */
export function normalizeTerm(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const term = raw.replace(/[\p{Cc},\s]+/gu, " ").trim();
  return [...term].length <= MAX_TERM_CHARS && hasContent(term) ? term : "";
}

function uniqueTerms(raw: unknown[], limit = Infinity): string[] {
  const terms: string[] = [];
  for (const entry of raw) {
    const term = normalizeTerm(entry);
    if (term && !terms.some((known) => sameTerm(known, term))) terms.push(term);
    if (terms.length >= limit) break;
  }
  return terms;
}

/** Restores the approved terms from a stored value. Anything but an array of usable strings is dropped. */
export function normalizeTerms(raw: unknown): string[] {
  return Array.isArray(raw) ? uniqueTerms(raw, MAX_APPROVED_TERMS) : [];
}

export type TermChange = { terms: string[]; message: string };

/** Adds one approved term. `message` is empty on success and explains the refusal otherwise. */
export function addTerm(terms: string[], raw: string): TermChange {
  const term = normalizeTerm(raw);
  if (!term)
    return {
      terms,
      message: `Der Begriff ist leer, enthält keine Buchstaben oder ist länger als ${MAX_TERM_CHARS} Zeichen.`,
    };
  if (terms.some((known) => sameTerm(known, term)))
    return { terms, message: "Der Begriff ist schon freigegeben." };
  if (terms.length >= MAX_APPROVED_TERMS)
    return { terms, message: `Es sind höchstens ${MAX_APPROVED_TERMS} Begriffe möglich.` };
  return { terms: [...terms, term], message: "" };
}

export function removeTerm(terms: string[], term: string): string[] {
  return terms.filter((known) => !sameTerm(known, term));
}

/** Returns the written side of each dictionary line `spoken => written`. Comments and invalid lines are skipped. */
export function dictionaryVocabulary(dictionary: string): string[] {
  return uniqueTerms(parseDictionary(dictionary).map((entry) => entry.written));
}

/** Keeps the suggestions that are new: not approved yet and not already written in the dictionary. */
export function suggestionsFor(
  candidates: string[],
  approved: string[],
  dictionary: string,
): string[] {
  const known = [...approved, ...dictionaryVocabulary(dictionary)];
  return uniqueTerms(candidates).filter((term) => !known.some((entry) => sameTerm(entry, term)));
}

function selectPromptTerms(
  dictionary: string,
  approved: string[],
  maxChars: number,
): { included: string[]; usedChars: number; totalCount: number } {
  const terms = uniqueTerms([...dictionaryVocabulary(dictionary), ...approved]);
  const included: string[] = [];
  let usedChars = 0;
  for (const term of terms) {
    const added = usedChars + [...term].length + (included.length ? 2 : 0);
    if (added > maxChars) break;
    included.push(term);
    usedChars = added;
  }
  return { included, usedChars, totalCount: terms.length };
}

export type VocabularyBudget = {
  usedChars: number;
  maxChars: number;
  remainingChars: number;
  includedCount: number;
  totalCount: number;
  omittedCount: number;
};

/**
 * Calculates how much of the Whisper prompt budget is used by the combined dictionary and approved terms
 * and how many terms are omitted once `maxChars` is reached.
 */
export function vocabularyBudget(
  dictionary: string,
  approved: string[],
  maxChars = WHISPER_PROMPT_MAX_CHARS,
): VocabularyBudget {
  const limit = Math.max(0, maxChars);
  const { included, usedChars, totalCount } = selectPromptTerms(dictionary, approved, limit);
  const includedCount = included.length;
  return {
    usedChars,
    maxChars: limit,
    remainingChars: Math.max(0, limit - usedChars),
    includedCount,
    totalCount,
    omittedCount: totalCount - includedCount,
  };
}

/**
 * Builds the Whisper initial prompt: the written dictionary terms first, then the approved terms. It stops before the
 * first term that would pass `maxChars`, so it never cuts a term in half and the order decides the priority.
 * Returns "" when there is nothing to send.
 */
export function buildWhisperPrompt(
  dictionary: string,
  approved: string[],
  maxChars = WHISPER_PROMPT_MAX_CHARS,
): string {
  return selectPromptTerms(dictionary, approved, maxChars).included.join(", ");
}

/** Request of the native `transcribe_local` command. `prompt` is present only for a dictation with a non-empty vocabulary. */
export type TranscriptionRequest = { wavBase64: string; language: string; prompt?: string };

/** Builds the dictation request. It carries the vocabulary prompt when there is one. */
export function dictationRequest(
  wavBase64: string,
  language: string,
  dictionary: string,
  approved: string[],
): TranscriptionRequest {
  const prompt = buildWhisperPrompt(dictionary, approved);
  return prompt ? { wavBase64, language, prompt } : { wavBase64, language };
}

/** Builds the voice-command request. Fixed command words stay unbiased, so this request never carries a prompt. */
export function commandRequest(wavBase64: string, language: string): TranscriptionRequest {
  return { wavBase64, language };
}
