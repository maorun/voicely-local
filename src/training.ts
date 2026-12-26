import { diffWords } from "./wordDiff";

export type TrainingLanguage = "de" | "en";

export type TrainingPrompt = {
  id: string;
  language: TrainingLanguage;
  category: string;
  text: string;
};

export type TrainingSuggestion = {
  spoken: string;
  written: string;
};

/** Built-in short practice prompts for German and English covering names, technical terms, numbers and punctuation. */
export const TRAINING_PROMPTS: Record<TrainingLanguage, readonly TrainingPrompt[]> = {
  de: [
    {
      id: "de-names",
      language: "de",
      category: "Namen & Rollen",
      text: "Dr. Katrin Müller und Lukas Schröder treffen sich am Dienstag mit dem Voicely-Team.",
    },
    {
      id: "de-tech",
      language: "de",
      category: "Fachbegriffe",
      text: "Der Kubernetes-Cluster läuft auf TypeScript, Rust und Tauri ohne Cloud-Upload.",
    },
    {
      id: "de-numbers",
      language: "de",
      category: "Zahlen & Zeiten",
      text: "Um 14:30 Uhr prüfen wir 12 Tickets und die Rechnung über 480 Euro.",
    },
    {
      id: "de-punctuation",
      language: "de",
      category: "Zeichensetzung",
      text: "Guten Tag, können wir den API-Endpunkt heute testen? Vielen Dank!",
    },
    {
      id: "de-workflow",
      language: "de",
      category: "Alltag",
      text: "Bitte speichere das Protokoll lokal in Markdown und sende eine kurze Zusammenfassung.",
    },
  ],
  en: [
    {
      id: "en-names",
      language: "en",
      category: "Names & Teams",
      text: "Dr. Hannah Brooks and Marcus Lindqvist are reviewing the Voicely release on Tuesday.",
    },
    {
      id: "en-tech",
      language: "en",
      category: "Technical Terms",
      text: "The Kubernetes worker uses TypeScript, Rust, and Tauri with zero cloud uploads.",
    },
    {
      id: "en-numbers",
      language: "en",
      category: "Numbers & Times",
      text: "At 2:30 PM we will review 14 pull requests and the 350 dollar budget.",
    },
    {
      id: "en-punctuation",
      language: "en",
      category: "Punctuation",
      text: "Hello, can we test the GraphQL endpoint today? Thank you!",
    },
    {
      id: "en-workflow",
      language: "en",
      category: "Daily Workflow",
      text: "Please save the meeting notes locally in Markdown and share a concise summary.",
    },
  ],
};

/** Returns the built-in practice prompts for the selected language. */
export function getTrainingPrompts(language: TrainingLanguage): readonly TrainingPrompt[] {
  return TRAINING_PROMPTS[language];
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const HAS_WORD_CONTENT = /[\p{L}\p{N}]/u;

function stripEdgePunctuation(token: string): string {
  return token.replace(EDGE_PUNCTUATION, "").trim();
}

function normalizedWords(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\s+/)
    .map((token) => stripEdgePunctuation(token).toLocaleLowerCase())
    .filter((word) => word.length > 0);
}

/**
 * Returns the integer word-match accuracy (0..100) between `target` and `actual`,
 * ignoring case and leading/trailing punctuation.
 */
export function wordMatchAccuracy(target: string, actual: string): number {
  const targetWords = normalizedWords(target);
  const actualWords = normalizedWords(actual);

  if (targetWords.length === 0 && actualWords.length === 0) return 100;
  if (targetWords.length === 0 || actualWords.length === 0) return 0;

  const tokens = diffWords(actualWords.join(" "), targetWords.join(" "));
  const equalCount = tokens.reduce((sum, token) => sum + (token.kind === "equal" ? 1 : 0), 0);
  const denominator = Math.max(targetWords.length, actualWords.length);
  return Math.max(0, Math.min(100, Math.round((equalCount / denominator) * 100)));
}

const MAX_PHRASE_SPAN = 3;

/**
 * Extracts suggested `spoken => written` dictionary pairs from `diffWords(spoken, target)`.
 * Pairs 1-to-1 substitutions or short adjacent multi-word spans (up to 3 words), while filtering
 * out identical case-insensitive matches, punctuation-only differences and duplicates.
 */
export function extractTrainingSuggestions(spoken: string, target: string): TrainingSuggestion[] {
  const tokens = diffWords(spoken, target);
  const suggestions: TrainingSuggestion[] = [];
  const seen = new Set<string>();

  const pushCandidate = (rawSpoken: string, rawWritten: string) => {
    const cleanSpoken = stripEdgePunctuation(rawSpoken).replace(/\s+/g, " ").trim();
    const cleanWritten = stripEdgePunctuation(rawWritten).replace(/\s+/g, " ").trim();
    if (!cleanSpoken || !cleanWritten) return;
    if (!HAS_WORD_CONTENT.test(cleanSpoken) || !HAS_WORD_CONTENT.test(cleanWritten)) return;
    if (cleanSpoken.toLocaleLowerCase() === cleanWritten.toLocaleLowerCase()) return;
    const key = `${cleanSpoken.toLocaleLowerCase()}=>${cleanWritten.toLocaleLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push({ spoken: cleanSpoken, written: cleanWritten });
  };

  let removed: string[] = [];
  let added: string[] = [];

  const flushHunk = () => {
    if (removed.length > 0 && added.length > 0) {
      if (removed.length === added.length) {
        for (let i = 0; i < removed.length; i += 1) {
          pushCandidate(removed[i], added[i]);
        }
      } else if (removed.length <= MAX_PHRASE_SPAN && added.length <= MAX_PHRASE_SPAN) {
        const spokenPhrase = removed.map(stripEdgePunctuation).filter(Boolean).join(" ");
        const writtenPhrase = added.map(stripEdgePunctuation).filter(Boolean).join(" ");
        pushCandidate(spokenPhrase, writtenPhrase);
      }
    }
    removed = [];
    added = [];
  };

  for (const token of tokens) {
    if (token.kind === "equal") {
      flushHunk();
    } else if (token.kind === "removed") {
      removed.push(token.text);
    } else {
      added.push(token.text);
    }
  }
  flushHunk();

  return suggestions;
}
