import { describe, expect, it } from "vitest";
import { convertEnglishNumbers, parseEnglishNumber } from "./englishNumbers";
import { polishTranscript } from "./text";

describe("parseEnglishNumber", () => {
  it.each([
    ["one", 1],
    ["twelve", 12],
    ["thirteen", 13],
    ["twenty-three", 23],
    ["twenty three", 23],
    ["ninety-nine", 99],
    ["one hundred", 100],
    ["two hundred fifty", 250],
    ["two hundred and fifty", 250],
    ["three hundred and twenty-four", 324],
    ["one thousand", 1000],
    ["one thousand and five", 1005],
    ["twelve thousand three hundred forty five", 12345],
    ["twelve thousand three hundred and forty-five", 12345],
    ["one hundred two thousand", 102000],
    ["nine hundred ninety-nine thousand nine hundred ninety-nine", 999999],
  ])("parses %s", (phrase, value) => {
    expect(parseEnglishNumber(phrase)).toBe(value);
  });

  it.each([
    "house",
    "hundred",
    "thousand",
    "twenty thirty",
    "two three",
    "twenty-three.",
    "a hundred",
    "",
    "constructor",
    "toString",
    "constructor hundred",
  ])("rejects %s", (phrase) => {
    expect(parseEnglishNumber(phrase)).toBeNull();
  });
});

describe("convertEnglishNumbers", () => {
  it("converts numbers from 13 upward without a unit", () => {
    expect(convertEnglishNumbers("We are twenty three people")).toBe("We are 23 people");
    expect(convertEnglishNumbers("We are twenty-three people")).toBe("We are 23 people");
    expect(convertEnglishNumbers("two hundred fifty")).toBe("250");
    expect(convertEnglishNumbers("two hundred and fifty")).toBe("250");
    expect(convertEnglishNumbers("twelve thousand three hundred forty five")).toBe("12345");
    expect(convertEnglishNumbers("twelve thousand three hundred and forty-five")).toBe("12345");
    expect(convertEnglishNumbers("two thousand five hundred items")).toBe("2500 items");
  });

  it("converts small numbers only before a unit, time or currency", () => {
    expect(convertEnglishNumbers("twenty three dollars")).toBe("23 dollars");
    expect(convertEnglishNumbers("five dollars")).toBe("5 dollars");
    expect(convertEnglishNumbers("one dollar")).toBe("1 dollar");
    expect(convertEnglishNumbers("three euros")).toBe("3 euros");
    expect(convertEnglishNumbers("ten percent")).toBe("10%");
    expect(convertEnglishNumbers("two hours and five minutes")).toBe("2 hours and 5 minutes");
    expect(convertEnglishNumbers("I have two questions")).toBe("I have two questions");
    expect(convertEnglishNumbers("twelve people")).toBe("twelve people");
    expect(convertEnglishNumbers("one day I will travel")).toBe("one day I will travel");
  });

  it("handles spoken times with o'clock and am/pm", () => {
    expect(convertEnglishNumbers("at eight o'clock")).toBe("at 8 o'clock");
    expect(convertEnglishNumbers("at eight o’clock")).toBe("at 8 o’clock");
    expect(convertEnglishNumbers("at five pm")).toBe("at 5 pm");
    expect(convertEnglishNumbers("at nine a.m.")).toBe("at 9 a.m.");
    expect(convertEnglishNumbers("at three thirty pm")).toBe("at 3:30 pm");
    expect(convertEnglishNumbers("at twelve forty-five a.m.")).toBe("at 12:45 a.m.");
    expect(convertEnglishNumbers("at three five pm")).toBe("at three 5 pm");
  });

  it("preserves surrounding punctuation, capitalization and adjacent numbers", () => {
    expect(convertEnglishNumbers("Twenty-three people arrived.")).toBe("23 people arrived.");
    expect(convertEnglishNumbers("We have twenty three, maybe twenty four.")).toBe(
      "We have 23, maybe 24.",
    );
    expect(convertEnglishNumbers("(two hundred fifty)")).toBe("(250)");
    expect(convertEnglishNumbers("twenty thirty")).toBe("20 30");
    expect(convertEnglishNumbers("two hundred three hundred")).toBe("200 300");
    expect(convertEnglishNumbers("one thousand two thousand")).toBe("1000 2000");
  });

  it("preserves 'and' when it is not followed by a number", () => {
    expect(convertEnglishNumbers("two hundred and counting")).toBe("200 and counting");
    expect(convertEnglishNumbers("one thousand and more")).toBe("1000 and more");
    expect(convertEnglishNumbers("twenty and thirty")).toBe("20 and 30");
    expect(convertEnglishNumbers("two and three")).toBe("two and three");
  });

  it("keeps bare multipliers, hyphenated compounds, idioms and prototype keys intact", () => {
    expect(convertEnglishNumbers("a hundred dollars")).toBe("a hundred dollars");
    expect(convertEnglishNumbers("a thousand thanks")).toBe("a thousand thanks");
    expect(convertEnglishNumbers("hundreds of people")).toBe("hundreds of people");
    expect(convertEnglishNumbers("twenty-first century")).toBe("twenty-first century");
    expect(convertEnglishNumbers("fifty-fifty chance")).toBe("fifty-fifty chance");
    expect(convertEnglishNumbers("twenty-three-year-old")).toBe("twenty-three-year-old");
    expect(convertEnglishNumbers("constructor and toString")).toBe("constructor and toString");
    expect(convertEnglishNumbers("constructor dollars")).toBe("constructor dollars");
    expect(convertEnglishNumbers("everyone listens often")).toBe("everyone listens often");
  });

  it("does not merge numbers across line breaks", () => {
    expect(convertEnglishNumbers("twenty\nthree")).toBe("20\nthree");
  });

  it("formats spoken and numeric English percentages", () => {
    expect(convertEnglishNumbers("five percent")).toBe("5%");
    expect(convertEnglishNumbers("five per cent")).toBe("5%");
    expect(convertEnglishNumbers("twenty five percent")).toBe("25%");
    expect(convertEnglishNumbers("twenty-five per cent")).toBe("25%");
    expect(convertEnglishNumbers("one hundred percent")).toBe("100%");
    expect(convertEnglishNumbers("zero percent")).toBe("0%");
    expect(convertEnglishNumbers("20 percent")).toBe("20%");
    expect(convertEnglishNumbers("20 per cent")).toBe("20%");
    expect(convertEnglishNumbers("2.5 percent")).toBe("2.5%");
    expect(convertEnglishNumbers("A discount of twenty five percent.")).toBe("A discount of 25%.");
  });

  it("keeps percentage compounds and non-numeric words unchanged", () => {
    expect(convertEnglishNumbers("twenty five percentage points")).toBe("25 percentage points");
    expect(convertEnglishNumbers("five percentage points")).toBe("five percentage points");
    expect(convertEnglishNumbers("constructor percent")).toBe("constructor percent");
    expect(convertEnglishNumbers("20-percent")).toBe("20-percent");
    expect(convertEnglishNumbers("twenty\npercent")).toBe("20\npercent");
  });
});

describe("polishTranscript English numbers", () => {
  it("converts English numbers at the standard and strong level", () => {
    for (const level of ["standard", "strong"] as const) {
      expect(polishTranscript("twenty three dollars", "neutral", level, "", "en")).toBe(
        "23 dollars.",
      );
      expect(polishTranscript("two hundred fifty", "neutral", level, "", "en")).toBe("250.");
      expect(polishTranscript("twenty five percent", "neutral", level, "", "en")).toBe("25%.");
      expect(polishTranscript("I have two questions", "neutral", level, "", "en")).toBe(
        "I have two questions.",
      );
    }
  });

  it("applies the dictionary before English number conversion", () => {
    expect(
      polishTranscript("it costs ten dollars", "neutral", "standard", "ten dollars => $10", "en"),
    ).toBe("It costs $10.");
  });

  it("keeps English number words at the light level", () => {
    expect(polishTranscript("twenty three dollars", "neutral", "light", "", "en")).toBe(
      "Twenty three dollars.",
    );
    expect(polishTranscript("two hundred fifty", "neutral", "light", "", "en")).toBe(
      "Two hundred fifty.",
    );
    expect(polishTranscript("twenty five percent", "neutral", "light", "", "en")).toBe(
      "Twenty five percent.",
    );
    expect(polishTranscript("20 percent", "neutral", "light", "", "en")).toBe("20 percent.");
  });

  it("does not convert English numbers when language is German", () => {
    expect(polishTranscript("twenty three dollars", "neutral", "standard", "", "de")).toBe(
      "Twenty three dollars.",
    );
    expect(polishTranscript("twenty five percent", "neutral", "standard", "", "de")).toBe(
      "Twenty five percent.",
    );
  });
});
