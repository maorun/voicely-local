import { describe, expect, it } from "vitest";
import {
  addTerm,
  buildWhisperPrompt,
  commandRequest,
  dictationRequest,
  dictionaryVocabulary,
  MAX_APPROVED_TERMS,
  MAX_TERM_CHARS,
  normalizeTerm,
  normalizeTerms,
  removeTerm,
  suggestionsFor,
  vocabularyBudget,
  WHISPER_PROMPT_MAX_CHARS,
} from "./vocabulary";

describe("normalizeTerm", () => {
  it("collapses whitespace, commas and control characters", () => {
    expect(normalizeTerm("  Rovo \n Dev ")).toBe("Rovo Dev");
    expect(normalizeTerm("Müller,GmbH\u0007")).toBe("Müller GmbH");
  });

  it("rejects empty, symbol-only, overlong and non-string values", () => {
    for (const value of [
      "",
      "   ",
      "$$ --",
      "a".repeat(MAX_TERM_CHARS + 1),
      42,
      null,
      undefined,
      {},
    ])
      expect(normalizeTerm(value)).toBe("");
    expect(normalizeTerm("a".repeat(MAX_TERM_CHARS))).toBe("a".repeat(MAX_TERM_CHARS));
  });
});

describe("approved terms", () => {
  it("restores only usable, unique strings from a stored value", () => {
    expect(normalizeTerms(["Typeless", " typeless ", 7, "", "Rovo Dev"])).toEqual([
      "Typeless",
      "Rovo Dev",
    ]);
    expect(normalizeTerms("kein Array")).toEqual([]);
    expect(
      normalizeTerms(
        Array.from({ length: MAX_APPROVED_TERMS + 20 }, (_, index) => `Begriff${index}`),
      ),
    ).toHaveLength(MAX_APPROVED_TERMS);
  });

  it("adds a term once and explains each refusal", () => {
    const first = addTerm([], " Typeless ");
    expect(first).toEqual({ terms: ["Typeless"], message: "" });
    expect(addTerm(first.terms, "TYPELESS")).toEqual({
      terms: ["Typeless"],
      message: "Der Begriff ist schon freigegeben.",
    });
    expect(addTerm(first.terms, "  ").message).toContain("leer");
    const full = Array.from({ length: MAX_APPROVED_TERMS }, (_, index) => `Begriff${index}`);
    expect(addTerm(full, "Neu")).toEqual({
      terms: full,
      message: `Es sind höchstens ${MAX_APPROVED_TERMS} Begriffe möglich.`,
    });
  });

  it("removes a term regardless of case", () => {
    expect(removeTerm(["Typeless", "Rovo Dev"], "typeless")).toEqual(["Rovo Dev"]);
  });
});

describe("dictionaryVocabulary", () => {
  it("uses the written side and skips comments, invalid lines and duplicates", () => {
    const dictionary =
      "# Notiz\nkuber netties => Kubernetes\nohne pfeil\n  zehn   euro => 10 Euro \nleer =>\n => ohne gesprochen\nTayless => Typeless\nkubernetes => kubernetes";
    expect(dictionaryVocabulary(dictionary)).toEqual(["Kubernetes", "10 Euro", "Typeless"]);
    expect(dictionaryVocabulary("")).toEqual([]);
  });

  it("uses only the first rule of a duplicate spoken form", () => {
    expect(
      dictionaryVocabulary("tayless => Typeless\nRovo => Rovo Dev\nTayless => Tayless Inc"),
    ).toEqual(["Typeless", "Rovo Dev"]);
    expect(
      suggestionsFor(["Tayless Inc"], [], "tayless => Typeless\nTayless => Tayless Inc"),
    ).toEqual(["Tayless Inc"]);
  });
});

describe("suggestionsFor", () => {
  it("drops terms that are approved or already in the dictionary", () => {
    expect(
      suggestionsFor(["Typeless", "Rovo", "rovo", "Neu", ""], ["Rovo"], "Tayless => Typeless"),
    ).toEqual(["Neu"]);
  });
});

describe("buildWhisperPrompt", () => {
  it("lists dictionary terms first and approved terms second, without duplicates", () => {
    expect(
      buildWhisperPrompt("kuber netties => Kubernetes", ["Typeless", "kubernetes", "Rovo Dev"]),
    ).toBe("Kubernetes, Typeless, Rovo Dev");
  });

  it("returns an empty prompt without any term", () => {
    expect(buildWhisperPrompt("", [])).toBe("");
    expect(buildWhisperPrompt("nur gesprochen =>", [])).toBe("");
  });

  it("stops before a term that would pass the limit", () => {
    expect(buildWhisperPrompt("", ["alpha", "beta", "gamma"], 12)).toBe("alpha, beta");
    expect(buildWhisperPrompt("", ["alpha", "beta"], 4)).toBe("");
    expect(buildWhisperPrompt("", ["alpha", "beta", "gamma"], 5)).toBe("alpha");
  });

  it("keeps the default prompt inside its budget", () => {
    const terms = Array.from({ length: MAX_APPROVED_TERMS }, (_, index) => `Fachbegriff${index}`);
    const prompt = buildWhisperPrompt("", terms);
    expect(WHISPER_PROMPT_MAX_CHARS).toBe(300);
    expect([...prompt].length).toBeLessThanOrEqual(WHISPER_PROMPT_MAX_CHARS);
    // The first terms keep their priority: the prompt is a prefix of the full list.
    expect(prompt.startsWith("Fachbegriff0, Fachbegriff1, ")).toBe(true);
  });
});

describe("vocabularyBudget", () => {
  it("reports zero usage and full remaining budget when empty", () => {
    expect(vocabularyBudget("", [])).toEqual({
      usedChars: 0,
      maxChars: WHISPER_PROMPT_MAX_CHARS,
      remainingChars: WHISPER_PROMPT_MAX_CHARS,
      includedCount: 0,
      totalCount: 0,
      omittedCount: 0,
    });
  });

  it("counts deduplicated dictionary and approved terms within budget", () => {
    const dictionary = "kuber netties => Kubernetes";
    const approved = ["Typeless", "kubernetes", "Rovo Dev"];
    const prompt = buildWhisperPrompt(dictionary, approved);
    expect(vocabularyBudget(dictionary, approved)).toEqual({
      usedChars: [...prompt].length,
      maxChars: WHISPER_PROMPT_MAX_CHARS,
      remainingChars: WHISPER_PROMPT_MAX_CHARS - [...prompt].length,
      includedCount: 3,
      totalCount: 3,
      omittedCount: 0,
    });
  });

  it("reports exact usage, remaining chars and omitted count when custom limit is exceeded", () => {
    expect(vocabularyBudget("", ["alpha", "beta", "gamma"], 12)).toEqual({
      usedChars: 11,
      maxChars: 12,
      remainingChars: 1,
      includedCount: 2,
      totalCount: 3,
      omittedCount: 1,
    });
    expect(vocabularyBudget("", ["alpha", "beta"], 4)).toEqual({
      usedChars: 0,
      maxChars: 4,
      remainingChars: 4,
      includedCount: 0,
      totalCount: 2,
      omittedCount: 2,
    });
  });

  it("reports omitted terms when combined terms exceed WHISPER_PROMPT_MAX_CHARS", () => {
    const dictLines = Array.from({ length: 15 }, (_, i) => `word${i} => DictTerm${i}`);
    const dictionary = dictLines.join("\n");
    const approved = Array.from({ length: 25 }, (_, i) => `ApprovedTerm${i}`);
    const prompt = buildWhisperPrompt(dictionary, approved);
    const budget = vocabularyBudget(dictionary, approved);
    const includedTerms = prompt ? prompt.split(", ") : [];

    expect(budget.maxChars).toBe(WHISPER_PROMPT_MAX_CHARS);
    expect(budget.usedChars).toBe([...prompt].length);
    expect(budget.usedChars).toBeLessThanOrEqual(WHISPER_PROMPT_MAX_CHARS);
    expect(budget.remainingChars).toBe(WHISPER_PROMPT_MAX_CHARS - budget.usedChars);
    expect(budget.totalCount).toBe(40);
    expect(budget.includedCount).toBe(includedTerms.length);
    expect(budget.omittedCount).toBe(40 - includedTerms.length);
    expect(budget.omittedCount).toBeGreaterThan(0);
  });
});

describe("transcription requests", () => {
  it("adds the vocabulary prompt to a dictation request only when a term exists", () => {
    expect(dictationRequest("wav", "de", "kuber netties => Kubernetes", ["Typeless"])).toEqual({
      wavBase64: "wav",
      language: "de",
      prompt: "Kubernetes, Typeless",
    });
    const empty = dictationRequest("wav", "auto", "", []);
    expect(empty).toEqual({ wavBase64: "wav", language: "auto" });
    expect("prompt" in empty).toBe(false);
  });

  it("never adds a prompt to a voice-command request", () => {
    const request = commandRequest("wav", "de");
    expect(request).toEqual({ wavBase64: "wav", language: "de" });
    expect("prompt" in request).toBe(false);
  });
});
