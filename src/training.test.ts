import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeDictionaryImport, polishTranscript } from "./text";
import {
  extractTrainingSuggestions,
  getTrainingPrompts,
  TRAINING_PROMPTS,
  wordMatchAccuracy,
} from "./training";
import { addTerm } from "./vocabulary";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TRAINING_PROMPTS", () => {
  it("provides built-in German and English prompts with non-empty text and categories", () => {
    for (const language of ["de", "en"] as const) {
      const prompts = getTrainingPrompts(language);
      expect(prompts).toBe(TRAINING_PROMPTS[language]);
      expect(prompts.length).toBeGreaterThanOrEqual(4);
      const ids = new Set<string>();
      for (const prompt of prompts) {
        expect(prompt.language).toBe(language);
        expect(prompt.id.trim().length).toBeGreaterThan(0);
        expect(prompt.category.trim().length).toBeGreaterThan(0);
        expect(prompt.text.trim().length).toBeGreaterThan(10);
        expect(ids.has(prompt.id)).toBe(false);
        ids.add(prompt.id);
      }
    }
  });
});

describe("wordMatchAccuracy", () => {
  it("returns 100 for identical texts regardless of case and outer punctuation", () => {
    expect(wordMatchAccuracy("Hallo Welt!", "hallo welt.")).toBe(100);
    expect(wordMatchAccuracy("Dr. Müller, 14:30 Uhr.", "dr müller 14:30 uhr")).toBe(100);
  });

  it("returns 100 when both inputs are empty and 0 when only one side is empty", () => {
    expect(wordMatchAccuracy("", "   ")).toBe(100);
    expect(wordMatchAccuracy("Hallo Welt", "")).toBe(0);
    expect(wordMatchAccuracy("", "Hallo Welt")).toBe(0);
  });

  it("computes integer match percentages for partial matches, missing and extra words", () => {
    expect(wordMatchAccuracy("Wir nutzen Voicely lokal", "Wir nutzen Voice lokal")).toBe(75);
    expect(wordMatchAccuracy("eins zwei drei vier", "eins zwei")).toBe(50);
    expect(wordMatchAccuracy("eins zwei", "eins zwei drei vier")).toBe(50);
    expect(wordMatchAccuracy("Hallo Welt", "Komplett anders")).toBe(0);
  });
});

describe("extractTrainingSuggestions", () => {
  it("extracts 1-to-1 substituted word pairs", () => {
    expect(
      extractTrainingSuggestions(
        "Dr. Meier prüft Kubernetis am Dienstag.",
        "Dr. Müller prüft Kubernetes am Dienstag.",
      ),
    ).toEqual([
      { spoken: "Meier", written: "Müller" },
      { spoken: "Kubernetis", written: "Kubernetes" },
    ]);
  });

  it("pairs short adjacent multi-word substitutions such as split compound terms", () => {
    expect(
      extractTrainingSuggestions(
        "Wir nutzen Voice lee und Type Script lokal.",
        "Wir nutzen Voicely und TypeScript lokal.",
      ),
    ).toEqual([
      { spoken: "Voice lee", written: "Voicely" },
      { spoken: "Type Script", written: "TypeScript" },
    ]);
  });

  it("filters out case-insensitive identical matches and punctuation-only differences", () => {
    expect(
      extractTrainingSuggestions(
        "Hallo, wir nutzen typescript heute.",
        "Hallo! Wir nutzen TypeScript heute?",
      ),
    ).toEqual([]);
  });

  it("deduplicates repeated identical mistakes", () => {
    expect(
      extractTrainingSuggestions(
        "Kubernetis startet Kubernetis neu.",
        "Kubernetes startet Kubernetes neu.",
      ),
    ).toEqual([{ spoken: "Kubernetis", written: "Kubernetes" }]);
  });

  it("returns no suggestions for pure insertions or deletions", () => {
    expect(extractTrainingSuggestions("Hallo Welt", "Hallo schöne Welt")).toEqual([]);
    expect(extractTrainingSuggestions("Hallo schöne Welt", "Hallo Welt")).toEqual([]);
  });
});

describe("training isolation from dictation history", () => {
  it("evaluates a round and builds rule updates without touching history", () => {
    const setItem = vi.fn();
    const removeItem = vi.fn();
    const clear = vi.fn();
    const store = new Map<string, string>([
      [
        "voicely-dictation-history",
        JSON.stringify([
          {
            id: "existing-1",
            createdAt: "2026-12-01T10:00:00.000Z",
            text: "Bestehender Eintrag",
            raw: "Bestehender Eintrag",
            language: "de",
          },
        ]),
      ],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem,
      removeItem,
      clear,
    });

    const prompt = getTrainingPrompts("de")[1];
    const polished = polishTranscript(
      "Der Kubernetis-Cluster läuft auf Type Script, Rust und Tauri ohne Cloud-Upload",
      "neutral",
      "standard",
      "",
      "de",
    );
    const score = wordMatchAccuracy(prompt.text, polished);
    const suggestions = extractTrainingSuggestions(polished, prompt.text);

    expect(score).toBeLessThan(100);
    expect(suggestions.length).toBeGreaterThan(0);

    const merged = mergeDictionaryImport(
      "",
      `${suggestions[0].spoken} => ${suggestions[0].written}`,
    );
    expect(merged.added).toBe(1);

    const vocab = addTerm([], suggestions[0].written);
    expect(vocab.message).toBe("");
    expect(vocab.terms).toContain(suggestions[0].written);

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
