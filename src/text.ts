export type Tone = "neutral" | "professional" | "casual";
export type ProcessingLevel = "light" | "standard" | "strong";

const germanFillerWords = ["äh", "ähm", "eh", "hm", "mhm", "äh also", "also äh", "sozusagen", "quasi", "im prinzip", "eigentlich", "halt"];
const englishFillerWords = ["um", "uh", "you know", "like", "basically", "actually", "sort of", "kind of", "i mean"];

const germanSpokenPunctuation: Array<[RegExp, string]> = [
  [/\s+komma(?![\p{L}\p{N}])[ \t]*/giu, ", "], [/\s+punkt(?![\p{L}\p{N}])[ \t]*/giu, ". "], [/\s+doppelpunkt(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+semikolon(?![\p{L}\p{N}])[ \t]*/giu, "; "], [/\s+strichpunkt(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+ausrufezeichen(?![\p{L}\p{N}])[ \t]*/giu, "! "], [/\s+fragezeichen(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+gedankenstrich(?![\p{L}\p{N}])[ \t]*/giu, " — "], [/\s+bindestrich(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/\s+neuer absatz(?![\p{L}\p{N}])\s*/giu, "\n\n"], [/\s+absatz(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+neue zeile(?![\p{L}\p{N}])\s*/giu, "\n"],
];

const englishSpokenPunctuation: Array<[RegExp, string]> = [
  [/\s+comma(?![\p{L}\p{N}])[ \t]*/giu, ", "], [/\s+(?:period|full stop)(?![\p{L}\p{N}])[ \t]*/giu, ". "], [/\s+colon(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+semicolon(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+(?:exclamation mark|exclamation point)(?![\p{L}\p{N}])[ \t]*/giu, "! "], [/\s+question mark(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+dash(?![\p{L}\p{N}])[ \t]*/giu, " — "], [/\s+hyphen(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/\s+new paragraph(?![\p{L}\p{N}])\s*/giu, "\n\n"], [/\s+paragraph(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+new line(?![\p{L}\p{N}])\s*/giu, "\n"],
];

/** Applies only deterministic, on-device transformations; it never calls a model or service. */
export function polishTranscript(input: string, tone: Tone, level: ProcessingLevel, dictionary: string, language = "de") {
  const isEnglish = language.toLowerCase().startsWith("en");
  const punctuation = isEnglish ? englishSpokenPunctuation : germanSpokenPunctuation;
  let text = input.normalize("NFC").replace(/\r\n?/g, "\n").replace(/^\s*(?:\[(?:MUSIK|APPLAUSE|UNVERSTÄNDLICH|BLANK_AUDIO)\]|\((?:Musik|Applaus)\))\s*/giu, "");
  for (const [pattern, replacement] of punctuation) text = text.replace(pattern, replacement);
  if (!isEnglish && level !== "light") text = resolveTimeCorrections(text);
  if (level !== "light") text = removeFillers(text, level, isEnglish);
  text = removeDirectRepetitions(text);
  if (level === "strong") text = removeSimpleFalseStarts(text, isEnglish);
  text = applyDictionary(text, dictionary);
  text = formatEnumerations(text, isEnglish);
  text = normalizeSpacing(text);
  text = finishSentences(text);
  return applyTone(text, tone, isEnglish);
}

function resolveTimeCorrections(text: string) {
  // Only rewrite an unambiguous correction when an earlier "um <time> Uhr" exists.
  // This preserves all surrounding wording and avoids guessing at arbitrary corrections.
  const correction = /(?:[.!?]+\s*)?(?:oh,?\s*)?(?:ich\s+meine|korrektur[:\s]+)\s+(\d{1,2}(?::\d{2})?\s*Uhr)\b/giu;
  let match: RegExpExecArray | null;
  while ((match = correction.exec(text))) {
    const prefix = text.slice(0, match.index);
    const previous = [...prefix.matchAll(/\bum\s+\d{1,2}(?::\d{2})?\s*Uhr\b/giu)].pop();
    if (!previous || previous.index === undefined) continue;
    const corrected = `um ${match[1]}`;
    text = `${prefix.slice(0, previous.index)}${corrected}${prefix.slice(previous.index + previous[0].length)}${text.slice(match.index + match[0].length)}`;
    correction.lastIndex = previous.index + corrected.length;
  }
  return text;
}

function removeFillers(text: string, level: ProcessingLevel, isEnglish = false) {
  const fillers = isEnglish ? englishFillerWords : germanFillerWords;
  const active = level === "strong" ? fillers : fillers.filter((word) => !["also", "im prinzip", "like", "actually"].includes(word));
  const pattern = new RegExp(`(^|[\\s,])(?:${active.map(escapeRegExp).join("|")})(?=[\\s,.!?]|$)[,.]?`, "giu");
  return text.replace(pattern, "$1");
}

function removeDirectRepetitions(text: string) {
  return text.replace(/(?<![\p{L}\p{N}_'-])([\p{L}][\p{L}'-]*)\s+\1(?![\p{L}\p{N}_'-])/giu, "$1");
}

// Handles only unambiguous spoken false start patterns without guessing intent.
function removeSimpleFalseStarts(text: string, isEnglish = false) {
  const pattern = isEnglish ? /\b(?:no|correction),\s+/giu : /\b(?:nein|korrektur),\s+/giu;
  return text.replace(pattern, "");
}

/**
 * Replaces each whole-word occurrence of a spoken phrase. Letters, digits and `_` count as word characters, and
 * whitespace inside the phrase matches any whitespace. `flags` controls case handling and must include `g`.
 */
export function replaceSpokenPhrase(text: string, spoken: string, written: string, flags: string) {
  // `\b` is ASCII-only in JavaScript, so it never matches next to umlauts; use Unicode-aware boundaries.
  const escapedSpoken = spoken
    .split(/\s+/)
    .map(escapeRegExp)
    .join("\\s+");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escapedSpoken}(?![\\p{L}\\p{N}_])`, flags), () => written);
}

/** Maximum length of the Whisper initial prompt. Whisper reads at most 224 prompt tokens, so the limit stays well below this. */
export const WHISPER_PROMPT_MAX_CHARS = 200;

/**
 * Builds the Whisper initial prompt from the spoken side of each dictionary entry. It skips comments and invalid lines,
 * removes duplicates, and skips a term that would exceed `maxChars`, so it never cuts a term in half and a long entry does not remove later short ones.
 */
export function buildWhisperPrompt(dictionary: string, maxChars = WHISPER_PROMPT_MAX_CHARS) {
  const terms: string[] = [];
  const seen = new Set<string>();
  let length = 0;
  for (const line of dictionary.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith("#")) continue;
    const parts = trimmedLine.split("=>");
    if (parts.length < 2) continue;
    const spoken = parts[0].trim().replace(/\s+/g, " ");
    if (!spoken || !parts.slice(1).join("=>").trim()) continue;
    const key = spoken.toLowerCase();
    if (seen.has(key)) continue;
    const added = length + spoken.length + (terms.length ? 2 : 0);
    if (added > maxChars) continue;
    seen.add(key); terms.push(spoken); length = added;
  }
  return terms.join(", ");
}

function applyDictionary(text: string, dictionary: string) {
  if (!dictionary) return text;
  return dictionary.split(/\r?\n/).reduce((result, line) => {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith("#")) return result;
    const parts = trimmedLine.split("=>");
    if (parts.length < 2) return result;
    const spoken = parts[0].trim();
    const written = parts.slice(1).join("=>").trim();
    if (!spoken || !written) return result;
    return replaceSpokenPhrase(result, spoken, written, "giu");
  }, text);
}

function formatEnumerations(text: string, isEnglish = false) {
  if (isEnglish) {
    return text.replace(/\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b\s*[:,]?\s*/giu, "\n• ");
  }
  return text.replace(/\b(?:erstens|zweitens|drittens|viertens|fünftens|sechstens|siebtens|achtens|neuntens|zehntens)\b\s*[:,]?\s*/giu, "\n• ");
}

function normalizeSpacing(text: string) {
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/[ \t]+([,.;:!?])/g, "$1").replace(/([,.;:!?])(?=\S)/g, (mark, _punctuation, offset: number, value: string) => (/\d/.test(value[offset - 1] ?? "") && /\d/.test(value[offset + 1])) || /[,.;:!?)\]"'»“”]/.test(value[offset + 1]) ? mark : `${mark} `).replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function finishSentences(text: string) {
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => {
    const sentences = paragraph.split(/(?<=[.!?])\s+|\n/).map((part) => {
      const value = part.trim(); if (!value) return "";
      const capped = value.replace(/^([a-zäöü])/u, (letter) => letter.toUpperCase());
      return /[.!?:;—–-]$/.test(capped) || capped.startsWith("•") ? capped : `${capped}.`;
    });
    return sentences.filter(Boolean).join("\n");
  });
  return paragraphs.filter(Boolean).join("\n\n");
}

function applyTone(text: string, tone: Tone, isEnglish = false) {
  if (isEnglish) {
    if (tone === "professional") return text.replace(/\bhi\b/giu, "Dear Sir or Madam,").replace(/\bthanks\b/giu, "Thank you very much");
    if (tone === "casual") return text.replace(/\bdear sir or madam\b/giu, "Hi").replace(/\bthank you very much\b/giu, "Thanks");
    return text;
  }
  if (tone === "professional") return text.replace(/\bhi\b/giu, "Guten Tag").replace(/\bdanke dir\b/giu, "Vielen Dank");
  if (tone === "casual") return text.replace(/\bguten tag\b/giu, "Hallo").replace(/\bvielen dank\b/giu, "Danke");
  return text;
}

function escapeRegExp(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
