import { convertEnglishNumbers } from "./englishNumbers";
import { convertGermanNumbers } from "./germanNumbers";

export type Tone = "neutral" | "professional" | "casual";
export type ProcessingLevel = "light" | "standard" | "strong";

type Rewrite = Array<[RegExp, string]>;

/** All deterministic cleanup rules of one language. Add a new language by adding one group to `ruleGroups`. */
type LanguageRules = {
  punctuation: Rewrite;
  /** Removed at the standard and strong level. */
  fillers: string[];
  /** Removed at the strong level only, because they often carry meaning. */
  strongOnlyFillers: string[];
  falseStart: RegExp;
  enumeration: RegExp;
  /** Converts spoken bullet-list markers into `- ` lines at the standard and strong level. */
  bulletList?: RegExp;
  tone: { professional: Rewrite; casual: Rewrite };
  /** Rewrites a spoken time correction such as "um 3 Uhr, ich meine 4 Uhr". */
  timeCorrections: boolean;
  /** A sentence that starts with one of these words ends with "?" at the standard and strong level. */
  questionWords: string[];
  /** Statement openers that start with a question word. A sentence with one of these phrases keeps its period. */
  statementPhrases: string[];
  /** Phrases that Whisper invents at a quiet recording end. Removed only as the complete last sentence. */
  hallucinations: string[];
  /** Writes spoken numbers as digits. Runs at the standard and strong level only. */
  convertNumbers?: (text: string) => string;
};

const germanPunctuation: Array<[RegExp, string]> = [
  [/\s+komma(?![\p{L}\p{N}])[ \t]*/giu, ", "],
  [/\s+punkt(?![\p{L}\p{N}])[ \t]*/giu, ". "],
  [/\s+doppelpunkt(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+semikolon(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+strichpunkt(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+ausrufezeichen(?![\p{L}\p{N}])[ \t]*/giu, "! "],
  [/\s+fragezeichen(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+gedankenstrich(?![\p{L}\p{N}])[ \t]*/giu, " — "],
  [/\s+bindestrich(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/(?:(?<=^|\n|["(])|[ \t]+)klammer auf(?![\p{L}\p{N}])[ \t]*/giu, " ("],
  [/[ \t]+klammer zu(?![\p{L}\p{N}])[ \t]*/giu, ") "],
  [/(?:(?<=^|\n|["(])|[ \t]+)anführungszeichen auf(?![\p{L}\p{N}])[ \t]*/giu, ' "'],
  [/[ \t]+anführungszeichen zu(?![\p{L}\p{N}])[ \t]*/giu, '" '],
  [/[ \t]+schrägstrich(?![\p{L}\p{N}])[ \t]*/giu, "/"],
  [/[ \t]+(?:klammeraffe|at[- ]zeichen)(?![\p{L}\p{N}])[ \t]*/giu, "@"],
  [/\s+neuer absatz(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+absatz(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+neue zeile(?![\p{L}\p{N}])\s*/giu, "\n"],
];

const englishPunctuation: Array<[RegExp, string]> = [
  [/\s+comma(?![\p{L}\p{N}])[ \t]*/giu, ", "],
  [/\s+(?:period|full stop)(?![\p{L}\p{N}])[ \t]*/giu, ". "],
  [/\s+colon(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+semicolon(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+(?:exclamation mark|exclamation point)(?![\p{L}\p{N}])[ \t]*/giu, "! "],
  [/\s+question mark(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+dash(?![\p{L}\p{N}])[ \t]*/giu, " — "],
  [/\s+hyphen(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/(?:(?<=^|\n|["(])|[ \t]+)open paren(?:thesis)?(?![\p{L}\p{N}])[ \t]*/giu, " ("],
  [/[ \t]+close paren(?:thesis)?(?![\p{L}\p{N}])[ \t]*/giu, ") "],
  [/(?:(?<=^|\n|["(])|[ \t]+)open quote(?![\p{L}\p{N}])[ \t]*/giu, ' "'],
  [/[ \t]+close quote(?![\p{L}\p{N}])[ \t]*/giu, '" '],
  [/[ \t]+(?:forward slash|slash)(?![\p{L}\p{N}])[ \t]*/giu, "/"],
  [/[ \t]+at sign(?![\p{L}\p{N}])[ \t]*/giu, "@"],
  [/\s+new paragraph(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+paragraph(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+new line(?![\p{L}\p{N}])\s*/giu, "\n"],
];

const germanRules: LanguageRules = {
  punctuation: germanPunctuation,
  fillers: [
    "äh",
    "ähm",
    "eh",
    "hm",
    "mhm",
    "äh also",
    "also äh",
    "sozusagen",
    "quasi",
    "im prinzip",
    "eigentlich",
    "halt",
  ],
  strongOnlyFillers: ["also", "im prinzip"],
  falseStart: /\b(?:nein|korrektur),\s+/giu,
  enumeration:
    /\b(?:erstens|zweitens|drittens|viertens|fünftens|sechstens|siebtens|achtens|neuntens|zehntens)\b\s*[:,]?\s*/giu,
  bulletList:
    /(?<![\p{L}\p{N}_])(?:nächster\s+(?:stich)?punkt|stichpunkt)(?![\p{L}\p{N}_])(?:[ \t]*[:,][ \t]*|[ \t]+)(?=[^\s.!?;)])/giu,
  tone: {
    professional: [
      [/\bhi\b/giu, "Guten Tag"],
      [/\bdanke dir\b/giu, "Vielen Dank"],
    ],
    casual: [
      [/\bguten tag\b/giu, "Hallo"],
      [/\bvielen dank\b/giu, "Danke"],
    ],
  },
  timeCorrections: true,
  questionWords: [
    "wer",
    "wen",
    "wem",
    "wessen",
    "was",
    "wann",
    "wo",
    "woher",
    "wohin",
    "warum",
    "weshalb",
    "wieso",
    "weswegen",
    "wie",
    "welche",
    "welcher",
    "welches",
    "welchen",
    "welchem",
    "womit",
    "wofür",
    "wozu",
    "wodurch",
    "woran",
    "worauf",
    "worüber",
    "wovon",
  ],
  statementPhrases: [
    "wie gesagt",
    "wie besprochen",
    "wie erwähnt",
    "wie vereinbart",
    "wie gewohnt",
    "wie immer",
    "wie folgt",
    "wie schon gesagt",
    "was mich betrifft",
    "was das betrifft",
    "was ich meine",
    "wo wir gerade dabei sind",
  ],
  hallucinations: [
    "vielen dank fürs zuschauen",
    "danke fürs zuschauen",
    "untertitel im auftrag des zdf",
    "untertitel der amara.org-community",
    "untertitelung des zdf",
  ],
  convertNumbers: convertGermanNumbers,
};

const englishRules: LanguageRules = {
  punctuation: englishPunctuation,
  fillers: [
    "um",
    "uh",
    "you know",
    "like",
    "basically",
    "actually",
    "sort of",
    "kind of",
    "i mean",
  ],
  strongOnlyFillers: ["like", "actually"],
  falseStart: /\b(?:no|correction),\s+/giu,
  enumeration:
    /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b\s*[:,]?\s*/giu,
  bulletList:
    /(?<![\p{L}\p{N}_])(?:next\s+bullet(?:\s+point)?|bullet\s+point)(?![\p{L}\p{N}_])(?:[ \t]*[:,][ \t]*|[ \t]+)(?=[^\s.!?;)])/giu,
  tone: {
    professional: [
      [/\bhi\b/giu, "Dear Sir or Madam,"],
      [/\bthanks\b/giu, "Thank you very much"],
    ],
    casual: [
      [/\bdear sir or madam\b/giu, "Hi"],
      [/\bthank you very much\b/giu, "Thanks"],
    ],
  },
  timeCorrections: false,
  questionWords: ["what", "when", "where", "why", "who", "whom", "whose", "which", "how"],
  statementPhrases: [
    "what i meant",
    "what matters",
    "how about that",
    "which means",
    "when in doubt",
    "who knows",
  ],
  hallucinations: [
    "thanks for watching",
    "thank you for watching",
    "thank you for watching this video",
    "please subscribe to my channel",
    "subtitles by the amara.org community",
  ],
  convertNumbers: convertEnglishNumbers,
};

const frenchPunctuation: Array<[RegExp, string]> = [
  [/\s+point[- ]virgule(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+virgule(?![\p{L}\p{N}])[ \t]*/giu, ", "],
  [/\s+points? d['’]interrogation(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+points? d['’]exclamation(?![\p{L}\p{N}])[ \t]*/giu, "! "],
  [/\s+deux[- ]points(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+point(?![\p{L}\p{N}])[ \t]*/giu, ". "],
  [/\s+tiret(?![\p{L}\p{N}])[ \t]*/giu, " — "],
  [/\s+trait d['’]union(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/\s+nouveau paragraphe(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+(?:à la ligne|nouvelle ligne)(?![\p{L}\p{N}])\s*/giu, "\n"],
];

const spanishPunctuation: Array<[RegExp, string]> = [
  [/\s+punto y coma(?![\p{L}\p{N}])[ \t]*/giu, "; "],
  [/\s+punto y aparte(?![\p{L}\p{N}])\s*/giu, ".\n\n"],
  [/\s+coma(?![\p{L}\p{N}])[ \t]*/giu, ", "],
  [/\s+dos puntos(?![\p{L}\p{N}])[ \t]*/giu, ": "],
  [/\s+(?:punto final|punto)(?![\p{L}\p{N}])[ \t]*/giu, ". "],
  [/\s+(?:signo de )?cierre de interrogación(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+signo de interrogación(?![\p{L}\p{N}])[ \t]*/giu, "? "],
  [/\s+(?:signo de )?(?:cierre de )?exclamación(?![\p{L}\p{N}])[ \t]*/giu, "! "],
  [/\s+raya(?![\p{L}\p{N}])[ \t]*/giu, " — "],
  [/\s+guion(?![\p{L}\p{N}])[ \t]*/giu, "-"],
  [/\s+nuevo párrafo(?![\p{L}\p{N}])\s*/giu, "\n\n"],
  [/\s+nueva línea(?![\p{L}\p{N}])\s*/giu, "\n"],
];

const frenchRules: LanguageRules = {
  punctuation: frenchPunctuation,
  fillers: ["euh", "heu", "hum", "bah", "du coup", "en fait", "genre"],
  strongOnlyFillers: ["du coup", "en fait", "genre"],
  falseStart: /\b(?:non|correction),\s+/giu,
  enumeration:
    /\b(?:premièrement|deuxièmement|troisièmement|quatrièmement|cinquièmement)\b\s*[:,]?\s*/giu,
  tone: {
    professional: [
      [/\bsalut\b/giu, "Bonjour"],
      [/\bmerci\b(?! beaucoup)/giu, "Merci beaucoup"],
    ],
    casual: [
      [/\bbonjour\b/giu, "Salut"],
      [/\bmerci beaucoup\b/giu, "Merci"],
    ],
  },
  timeCorrections: false,
  questionWords: [
    "qu'est-ce que",
    "qu’est-ce que",
    "est-ce que",
    "quand",
    "où",
    "pourquoi",
    "comment",
    "combien",
    "quel",
    "quelle",
    "quels",
    "quelles",
    "lequel",
    "laquelle",
  ],
  statementPhrases: ["quand même", "comment dire", "quel dommage", "quelle surprise"],
  hallucinations: ["merci d'avoir regardé cette vidéo"],
};

const spanishRules: LanguageRules = {
  punctuation: spanishPunctuation,
  fillers: ["eh", "em", "ehm", "mm", "o sea", "pues", "digamos"],
  strongOnlyFillers: ["o sea", "pues", "digamos"],
  falseStart: /\b(?:no|corrección),\s+/giu,
  enumeration:
    /\b(?:en primer lugar|en segundo lugar|en tercer lugar|en cuarto lugar|en quinto lugar)\b\s*[:,]?\s*/giu,
  tone: {
    professional: [
      [/\bhola\b/giu, "Buenos días"],
      [/(?<!\p{L})(?:(?:muchísimas|muchas|mil) )?gracias(?!\p{L})/giu, "Muchas gracias"],
    ],
    casual: [
      [/\bbuenos días\b/giu, "Hola"],
      [/\bmuchas gracias\b/giu, "Gracias"],
    ],
  },
  timeCorrections: false,
  questionWords: [
    "qué",
    "quién",
    "quiénes",
    "cómo",
    "cuándo",
    "dónde",
    "adónde",
    "cuál",
    "cuáles",
    "cuánto",
    "cuánta",
    "cuántos",
    "cuántas",
    "por qué",
  ],
  statementPhrases: ["qué bien", "qué lástima", "qué pena", "cómo no"],
  hallucinations: ["gracias por ver el vídeo"],
};

/** Rules for a language without its own group: only the whitespace and repetition cleanup runs. */
const plainRules: LanguageRules = {
  punctuation: [],
  fillers: [],
  strongOnlyFillers: [],
  falseStart: /(?!)/gu,
  enumeration: /(?!)/gu,
  tone: { professional: [], casual: [] },
  timeCorrections: false,
  questionWords: [],
  statementPhrases: [],
  hallucinations: [],
};

const ruleGroups: Record<string, LanguageRules> = {
  de: germanRules,
  en: englishRules,
  fr: frenchRules,
  es: spanishRules,
};

/**
 * Selects the rule group from a language code such as "en" or "en-US". "auto" and an empty code use German.
 * Any other code without a group gets the plain rules, so no German word touches a foreign text.
 */
export function rulesForLanguage(language: string): LanguageRules {
  const code = language.toLowerCase().split(/[-_]/)[0];
  if (code === "" || code === "auto") return germanRules;
  return Object.prototype.hasOwnProperty.call(ruleGroups, code) ? ruleGroups[code] : plainRules;
}

const selfCorrectionPatterns: Record<string, RegExp> = {
  de: /\b(?:nein|ich\s+meine|korrektur)\b/iu,
  en: /(?:\bno,|,\s*no\b|\b(?:i\s+mean|correction)\b)/iu,
};

/** Returns true when `text` contains a spoken self-correction marker for the given language. */
export function containsSelfCorrection(text: string, language: string): boolean {
  const code = language.toLowerCase().split(/[-_]/)[0];
  const resolved = code === "" || code === "auto" ? "de" : code;
  const pattern = Object.prototype.hasOwnProperty.call(selfCorrectionPatterns, resolved)
    ? selfCorrectionPatterns[resolved]
    : undefined;
  return pattern ? pattern.test(text) : false;
}

/** Applies only deterministic, on-device transformations; it never calls a model or service. */
export function polishTranscript(
  input: string,
  tone: Tone,
  level: ProcessingLevel,
  dictionary: string,
  language = "de",
) {
  const rules = rulesForLanguage(language);
  let text = input
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(
      /^\s*(?:\[(?:MUSIK|APPLAUSE|UNVERSTÄNDLICH|BLANK_AUDIO)\]|\((?:Musik|Applaus)\))\s*/giu,
      "",
    );
  if (level !== "light" && rules.bulletList) text = text.replace(rules.bulletList, "\n- ");
  for (const [pattern, replacement] of rules.punctuation) text = text.replace(pattern, replacement);
  if (rules.timeCorrections && level !== "light") text = resolveTimeCorrections(text);
  if (level !== "light") text = removeFillers(text, level, rules);
  text = removeDirectRepetitions(text);
  if (level === "strong") text = text.replace(rules.falseStart, "");
  text = applyDictionary(text, dictionary);
  if (level !== "light" && rules.convertNumbers) text = rules.convertNumbers(text);
  text = text.replace(rules.enumeration, "\n• ");
  text = normalizeSpacing(text);
  text = finishSentences(text, level === "light" ? null : rules);
  text = removeTrailingHallucination(text, rules);
  return applyTone(text, tone, rules);
}

function resolveTimeCorrections(text: string) {
  // Only rewrite an unambiguous correction when an earlier "um <time> Uhr" exists.
  // This preserves all surrounding wording and avoids guessing at arbitrary corrections.
  const correction =
    /(?:[.!?]+\s*)?(?:oh,?\s*)?(?:ich\s+meine|korrektur[:\s]+)\s+(\d{1,2}(?::\d{2})?\s*Uhr)\b/giu;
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

function removeFillers(text: string, level: ProcessingLevel, rules: LanguageRules) {
  if (rules.fillers.length === 0) return text;
  const active =
    level === "strong"
      ? rules.fillers
      : rules.fillers.filter((word) => !rules.strongOnlyFillers.includes(word));
  const pattern = new RegExp(
    `(^|[\\s,])(?:${active.map(escapeRegExp).join("|")})(?=[\\s,.!?]|$)[,.]?`,
    "giu",
  );
  return text.replace(pattern, "$1");
}

function removeDirectRepetitions(text: string) {
  return text.replace(/(?<![\p{L}\p{N}_'-])([\p{L}][\p{L}'-]*)\s+\1(?![\p{L}\p{N}_'-])/giu, "$1");
}

/**
 * Replaces each whole-word occurrence of a spoken phrase. Letters, digits and `_` count as word characters, and
 * whitespace inside the phrase matches any whitespace. `flags` controls case handling and must include `g`.
 */
export function replaceSpokenPhrase(text: string, spoken: string, written: string, flags: string) {
  // `\b` is ASCII-only in JavaScript, so it never matches next to umlauts; use Unicode-aware boundaries.
  const escapedSpoken = spoken.split(/\s+/).map(escapeRegExp).join("\\s+");
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}_])${escapedSpoken}(?![\\p{L}\\p{N}_])`, flags),
    () => written,
  );
}

export type DictionaryEntry = { spoken: string; written: string };

export type DictionaryIssue =
  "empty" | "missing-arrow" | "missing-spoken" | "missing-written" | "duplicate";

export const dictionaryIssueMessages: Record<DictionaryIssue, string> = {
  empty: "Die Regel ist leer.",
  "missing-arrow": "Die Regel braucht „=>“ zwischen gesprochen und geschrieben.",
  "missing-spoken": "Vor „=>“ fehlt die gesprochene Form.",
  "missing-written": "Nach „=>“ fehlt die gewünschte Schreibweise.",
  duplicate: "Diese gesprochene Form steht schon in einer früheren Regel.",
};

function parseDictionaryRule(rule: string): DictionaryEntry | DictionaryIssue {
  const trimmed = rule.trim();
  if (!trimmed) return "empty";
  const parts = trimmed.split("=>");
  if (parts.length < 2) return "missing-arrow";
  const spoken = parts[0].trim();
  const written = parts.slice(1).join("=>").trim();
  if (!spoken) return "missing-spoken";
  if (!written) return "missing-written";
  return { spoken, written };
}

const isCommentRule = (rule: string) => rule.trim().startsWith("#");
const spokenKey = (spoken: string) => spoken.split(/\s+/).join(" ").toLowerCase();

/** Splits the stored dictionary text into one rule per line. Blank separator lines carry no rule and are dropped. */
export function dictionaryRulesFromText(dictionary: string) {
  return dictionary.split(/\r?\n/).filter((line) => line.trim() !== "");
}

/** Returns one entry per rule: `null` for a valid rule or a comment, otherwise the first problem found. */
export function validateDictionaryRules(rules: readonly string[]): Array<DictionaryIssue | null> {
  const seen = new Set<string>();
  return rules.map((rule) => {
    if (isCommentRule(rule)) return null;
    const parsed = parseDictionaryRule(rule);
    if (typeof parsed === "string") return parsed;
    const key = spokenKey(parsed.spoken);
    if (seen.has(key)) return "duplicate";
    seen.add(key);
    return null;
  });
}

/** Builds the stored dictionary text from the valid rules only. Invalid rules stay out of the saved text. */
export function dictionaryTextFromRules(rules: readonly string[]) {
  const issues = validateDictionaryRules(rules);
  return rules
    .filter((_, index) => issues[index] === null)
    .map((rule) => rule.trim())
    .join("\n");
}

/** Applies the valid rules of the editor to a sample sentence. */
export function previewDictionary(sample: string, rules: readonly string[]) {
  return applyDictionary(sample, dictionaryTextFromRules(rules));
}

/**
 * Parses the personal dictionary: one `spoken => written` rule per line. Empty lines, comments (`#`), incomplete rules
 * and a later duplicate spoken form are skipped. The editor preview, the text replacement and the Whisper vocabulary
 * all use this parser, so they accept the same rules.
 */
export function parseDictionary(dictionary: string): DictionaryEntry[] {
  const rules = dictionaryRulesFromText(dictionary);
  const issues = validateDictionaryRules(rules);
  return rules.flatMap((rule, index) => {
    if (issues[index] !== null || isCommentRule(rule)) return [];
    const parsed = parseDictionaryRule(rule);
    return typeof parsed === "string" ? [] : [parsed];
  });
}

export type DictionaryImportResult = {
  dictionary: string;
  added: number;
  skippedDuplicates: number;
  skippedInvalid: number;
};

/**
 * Merges plain-text dictionary rules into an existing dictionary.
 * Blank lines and `#` comments in the imported text are skipped silently.
 * Invalid lines and duplicate spoken forms (case- and whitespace-normalized) are skipped and counted.
 * All existing valid rules stay intact.
 */
export function mergeDictionaryImport(
  existingDictionary: string,
  importedText: string,
): DictionaryImportResult {
  const existingRules = dictionaryRulesFromText(existingDictionary);
  const existingIssues = validateDictionaryRules(existingRules);
  const kept: string[] = [];
  const seen = new Set<string>();
  existingRules.forEach((rule, index) => {
    if (existingIssues[index] !== null) return;
    const trimmed = rule.trim();
    kept.push(trimmed);
    if (!isCommentRule(trimmed)) {
      const parsed = parseDictionaryRule(trimmed);
      if (typeof parsed !== "string") seen.add(spokenKey(parsed.spoken));
    }
  });

  let added = 0;
  let skippedDuplicates = 0;
  let skippedInvalid = 0;

  for (const line of importedText.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || isCommentRule(trimmed)) continue;
    const parsed = parseDictionaryRule(trimmed);
    if (typeof parsed === "string") {
      skippedInvalid += 1;
      continue;
    }
    const key = spokenKey(parsed.spoken);
    if (seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    kept.push(trimmed);
    added += 1;
  }

  return {
    dictionary: kept.join("\n"),
    added,
    skippedDuplicates,
    skippedInvalid,
  };
}

function applyDictionary(text: string, dictionary: string) {
  if (!dictionary) return text;
  return parseDictionary(dictionary).reduce(
    (result, { spoken, written }) => replaceSpokenPhrase(result, spoken, written, "giu"),
    text,
  );
}

function isInsideEmail(value: string, offset: number) {
  let start = offset;
  while (start > 0 && !/\s/.test(value[start - 1])) start -= 1;
  let end = offset + 1;
  while (end < value.length && !/\s/.test(value[end])) end += 1;
  return /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u.test(value.slice(start, end));
}

function normalizeSpacing(text: string) {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/([\p{L}\p{N}_-]+)\.[ \t]+([\p{L}\p{N}_-]+@)/gu, "$1.$2")
    .replace(
      /(@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*)\.[ \t]+([a-z]{2,10})(?![\p{L}\p{N}])/gu,
      "$1.$2",
    )
    .replace(/\([ \t]+/g, "(")
    .replace(/[ \t]+([,.;:!?)])/g, "$1")
    .replace(/([,.;:!?])(?=\S)/g, (mark, _punctuation, offset: number, value: string) =>
      (/\d/.test(value[offset - 1] ?? "") && /\d/.test(value[offset + 1])) ||
      (mark === "." && isInsideEmail(value, offset)) ||
      /[,.;:!?)\]"'»“”]/.test(value[offset + 1])
        ? mark
        : `${mark} `,
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Builds a case-insensitive pattern that matches one of the phrases at the start of a sentence. */
function sentenceStart(phrases: string[]) {
  // Unicode-aware boundary, because `\b` does not match next to umlauts.
  return new RegExp(
    `^(?:${phrases.map((phrase) => phrase.split(/\s+/).map(escapeRegExp).join("\\s+")).join("|")})(?![\\p{L}\\p{N}_])`,
    "iu",
  );
}

const questionPatterns = new Map<
  LanguageRules,
  { question: RegExp | null; statement: RegExp | null }
>();

/** Returns the compiled question and statement patterns of one rule group. The rule data is static, so each group compiles once. */
function questionPatternsFor(rules: LanguageRules) {
  let patterns = questionPatterns.get(rules);
  if (!patterns) {
    patterns = {
      question: rules.questionWords.length ? sentenceStart(rules.questionWords) : null,
      statement: rules.statementPhrases.length ? sentenceStart(rules.statementPhrases) : null,
    };
    questionPatterns.set(rules, patterns);
  }
  return patterns;
}

const sentenceSplitPattern =
  /(?:(?<=[!?])|(?<=\.)(?!\s+(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?![\p{L}\p{N}_]))|(?<!(?:^|[^\p{L}\p{N}])\d{1,2}\.)(?<=\.))\s+|\n/iu;

/** Adds the end mark to each sentence. `rules` is null at the light level, which disables the question rule. */
function finishSentences(text: string, rules: LanguageRules | null) {
  const { question, statement } = rules
    ? questionPatternsFor(rules)
    : { question: null, statement: null };
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => {
    const sentences = paragraph.split(sentenceSplitPattern).map((part) => {
      const value = part.trim();
      if (!value) return "";
      if (value.startsWith("- ")) {
        return value.replace(
          /^(- )(\p{Ll})/u,
          (_, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`,
        );
      }
      const capped = value.replace(/^(\p{Ll})/u, (letter) => letter.toUpperCase());
      if (/[.!?:;—–-][)"'»”]?$/.test(capped) || capped.startsWith("•")) return capped;
      return question?.test(capped) && !statement?.test(capped) ? `${capped}?` : `${capped}.`;
    });
    return sentences.filter(Boolean).join("\n");
  });
  return paragraphs.filter(Boolean).join("\n\n");
}

const hallucinationKeys = new Map<LanguageRules, Set<string>>();

const hallucinationKey = (sentence: string) =>
  sentence
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[\s.!?,;:…]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Removes each last sentence that equals a known Whisper hallucination phrase. The same phrase inside a longer
 * sentence stays, because only a complete sentence matches. `finishSentences` puts each sentence on its own line.
 */
function removeTrailingHallucination(text: string, rules: LanguageRules) {
  let keys = hallucinationKeys.get(rules);
  if (!keys) {
    keys = new Set(rules.hallucinations.map(hallucinationKey));
    hallucinationKeys.set(rules, keys);
  }
  // Whisper often repeats the phrase, so remove each matching last sentence.
  let result = text;
  for (;;) {
    const lineStart = result.lastIndexOf("\n") + 1;
    if (!keys.has(hallucinationKey(result.slice(lineStart)))) return result;
    result = result.slice(0, lineStart).trim();
  }
}

function applyTone(text: string, tone: Tone, rules: LanguageRules) {
  if (tone === "neutral") return text;
  return rules.tone[tone].reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
