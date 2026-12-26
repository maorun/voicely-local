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

  it("formats spoken and numeric German percentages", () => {
    expect(convertGermanNumbers("fünf Prozent")).toBe("5 %");
    expect(convertGermanNumbers("zwanzig Prozent")).toBe("20 %");
    expect(convertGermanNumbers("fünfundzwanzig Prozent")).toBe("25 %");
    expect(convertGermanNumbers("hundert Prozent")).toBe("100 %");
    expect(convertGermanNumbers("ein Prozent")).toBe("1 %");
    expect(convertGermanNumbers("null Prozent")).toBe("0 %");
    expect(convertGermanNumbers("20 Prozent")).toBe("20 %");
    expect(convertGermanNumbers("2,5 Prozent")).toBe("2,5 %");
    expect(convertGermanNumbers("Rabatt von zwanzig Prozent.")).toBe("Rabatt von 20 %.");
  });

  it("keeps percentage compounds and non-numeric words unchanged", () => {
    expect(convertGermanNumbers("zwanzig Prozentpunkte")).toBe("20 Prozentpunkte");
    expect(convertGermanNumbers("fünf Prozentpunkte")).toBe("fünf Prozentpunkte");
    expect(convertGermanNumbers("constructor Prozent")).toBe("constructor Prozent");
    expect(convertGermanNumbers("100-Prozent")).toBe("100-Prozent");
    expect(convertGermanNumbers("zwanzig\nProzent")).toBe("20\nProzent");
  });

  it("formats spoken German ordinal dates before month names", () => {
    expect(convertGermanNumbers("am fünfzehnten März")).toBe("am 15. März");
    expect(convertGermanNumbers("der erste Mai")).toBe("der 1. Mai");
    expect(convertGermanNumbers("dritter Oktober")).toBe("3. Oktober");
    expect(convertGermanNumbers("einunddreißigster Dezember")).toBe("31. Dezember");
    expect(convertGermanNumbers("am einunddreissigsten Dezember")).toBe("am 31. Dezember");
    expect(convertGermanNumbers("am siebten Juli")).toBe("am 7. Juli");
    expect(convertGermanNumbers("am siebenten Juli")).toBe("am 7. Juli");
    expect(convertGermanNumbers("am achten August")).toBe("am 8. August");
    expect(convertGermanNumbers("am zwanzigsten Februar")).toBe("am 20. Februar");
    expect(convertGermanNumbers("am dreißigsten November")).toBe("am 30. November");
    expect(convertGermanNumbers("vom zweiten Januar bis vierten April")).toBe(
      "vom 2. Januar bis 4. April",
    );
  });

  it("ignores out-of-range ordinals and non-date phrases", () => {
    expect(convertGermanNumbers("am zweiunddreißigsten März")).toBe("am zweiunddreißigsten März");
    expect(convertGermanNumbers("der erste Versuch")).toBe("der erste Versuch");
    expect(convertGermanNumbers("im schönen März")).toBe("im schönen März");
    expect(convertGermanNumbers("der erste Maiwoche")).toBe("der erste Maiwoche");
    expect(convertGermanNumbers("am fünfzehnten\nMärz")).toBe("am fünfzehnten\nMärz");
  });
});

describe("polishTranscript numbers", () => {
  it("converts numbers at the standard and strong level", () => {
    for (const level of ["standard", "strong"] as const) {
      expect(polishTranscript("dreiundzwanzig Euro", "neutral", level, "")).toBe("23 Euro.");
      expect(polishTranscript("um zwölf Uhr dreißig", "neutral", level, "")).toBe("Um 12:30 Uhr.");
      expect(polishTranscript("zwanzig Prozent", "neutral", level, "")).toBe("20 %.");
      expect(polishTranscript("am fünfzehnten März", "neutral", level, "")).toBe("Am 15. März.");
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
    expect(polishTranscript("zwanzig Prozent", "neutral", "light", "")).toBe("Zwanzig Prozent.");
    expect(polishTranscript("20 Prozent", "neutral", "light", "")).toBe("20 Prozent.");
    expect(polishTranscript("am fünfzehnten März", "neutral", "light", "")).toBe(
      "Am fünfzehnten März.",
    );
  });

  it("does not convert German numbers for English", () => {
    expect(polishTranscript("dreiundzwanzig euro", "neutral", "standard", "", "en")).toBe(
      "Dreiundzwanzig euro.",
    );
    expect(polishTranscript("zwanzig Prozent", "neutral", "standard", "", "en")).toBe(
      "Zwanzig Prozent.",
    );
    expect(polishTranscript("am fünfzehnten März", "neutral", "standard", "", "en")).toBe(
      "Am fünfzehnten März.",
    );
  });
});
