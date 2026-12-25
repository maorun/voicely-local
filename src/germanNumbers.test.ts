import { describe, expect, it } from "vitest";
import { convertGermanNumbers, parseGermanNumber } from "./germanNumbers";
import { polishTranscript } from "./text";

describe("parseGermanNumber", () => {
  it.each([
    ["dreizehn", 13],
    ["dreiundzwanzig", 23],
    ["neunundneunzig", 99],
    ["hundert", 100],
    ["einhundert", 100],
    ["zweihundertvierzig", 240],
    ["tausend", 1000],
    ["eintausend", 1000],
    ["zweitausenddreihundertfünfundvierzig", 2345],
    ["neunhundertneunundneunzigtausendneunhundertneunundneunzig", 999999],
  ])("parses %s", (word, value) => {
    expect(parseGermanNumber(word)).toBe(value);
  });

  it.each([
    "Haus",
    "einsundzwanzig",
    "dreiundeins",
    "hundertx",
    "",
    "constructor",
    "toString",
    "constructorhundert",
  ])("rejects %s", (word) => {
    expect(parseGermanNumber(word)).toBeNull();
  });
});

describe("convertGermanNumbers", () => {
  it("converts numbers from 13 upward without a unit", () => {
    expect(convertGermanNumbers("Wir sind dreiundzwanzig Leute")).toBe("Wir sind 23 Leute");
    expect(convertGermanNumbers("zweitausendfünfhundert Stück")).toBe("2500 Stück");
  });

  it("converts small numbers only before a unit, time or currency", () => {
    expect(convertGermanNumbers("dreiundzwanzig Euro")).toBe("23 Euro");
    expect(convertGermanNumbers("fünf Euro")).toBe("5 Euro");
    expect(convertGermanNumbers("Ich habe zwei Fragen")).toBe("Ich habe zwei Fragen");
    expect(convertGermanNumbers("zwölf Leute")).toBe("zwölf Leute");
  });

  it("keeps a bare hundert or tausend without a unit", () => {
    expect(convertGermanNumbers("tausend Dank")).toBe("tausend Dank");
    expect(convertGermanNumbers("hundert Euro")).toBe("100 Euro");
    expect(convertGermanNumbers("zwei hundert Leute")).toBe("zwei hundert Leute");
  });

  it("writes a spoken time with minutes as a clock time", () => {
    expect(convertGermanNumbers("um zwölf Uhr dreißig")).toBe("um 12:30 Uhr");
    expect(convertGermanNumbers("um acht Uhr")).toBe("um 8 Uhr");
  });

  it("limits clock minutes to 10 through 59 and the hour to 24", () => {
    expect(convertGermanNumbers("um acht Uhr zehn")).toBe("um 8:10 Uhr");
    expect(convertGermanNumbers("um acht Uhr fünfundfünfzig")).toBe("um 8:55 Uhr");
    expect(convertGermanNumbers("um acht Uhr neun")).toBe("um 8 Uhr neun");
    expect(convertGermanNumbers("um acht Uhr sechzig")).toBe("um 8 Uhr 60");
    expect(convertGermanNumbers("um vierundzwanzig Uhr")).toBe("um 24 Uhr");
    expect(convertGermanNumbers("um fünfundzwanzig Uhr")).toBe("um 25 Uhr");
  });

  it("keeps a minute count that a unit follows", () => {
    expect(convertGermanNumbers("um zwölf Uhr dreißig Minuten später")).toBe(
      "um 12 Uhr 30 Minuten später",
    );
  });

  it("handles a time without minutes, an hour above 24 and idioms", () => {
    expect(convertGermanNumbers("um acht Uhr morgens")).toBe("um 8 Uhr morgens");
    expect(convertGermanNumbers("dreißig Uhr")).toBe("30 Uhr");
    expect(convertGermanNumbers("Dreißig Leute")).toBe("30 Leute");
    expect(convertGermanNumbers("ein Stück weit")).toBe("ein Stück weit");
  });

  it("keeps words that match inherited object keys", () => {
    expect(convertGermanNumbers("constructor und toString")).toBe("constructor und toString");
    expect(convertGermanNumbers("constructor Euro")).toBe("constructor Euro");
  });

  it("keeps words that only contain a number word", () => {
    expect(convertGermanNumbers("Die Dreizehnjährige kommt")).toBe("Die Dreizehnjährige kommt");
    expect(convertGermanNumbers("Er ist eins mit sich")).toBe("Er ist eins mit sich");
  });
});

describe("polishTranscript numbers", () => {
  it("converts numbers at the standard and strong level", () => {
    for (const level of ["standard", "strong"] as const) {
      expect(polishTranscript("dreiundzwanzig Euro", "neutral", level, "")).toBe("23 Euro.");
      expect(polishTranscript("um zwölf Uhr dreißig", "neutral", level, "")).toBe("Um 12:30 Uhr.");
      expect(polishTranscript("Ich habe zwei Fragen", "neutral", level, "")).toBe(
        "Ich habe zwei Fragen.",
      );
    }
  });

  it("applies the dictionary before the number conversion", () => {
    expect(
      polishTranscript("das kostet zehn euro", "neutral", "standard", "zehn euro => $10"),
    ).toBe("Das kostet $10.");
  });

  it("keeps number words inside a spoken time correction unresolved", () => {
    expect(polishTranscript("um drei Uhr ich meine vier Uhr", "neutral", "standard", "")).toBe(
      "Um 3 Uhr ich meine 4 Uhr.",
    );
  });

  it("keeps the words at the light level", () => {
    expect(polishTranscript("dreiundzwanzig Euro", "neutral", "light", "")).toBe(
      "Dreiundzwanzig Euro.",
    );
  });

  it("does not convert German numbers for English", () => {
    expect(polishTranscript("dreiundzwanzig euro", "neutral", "standard", "", "en")).toBe(
      "Dreiundzwanzig euro.",
    );
  });
});
