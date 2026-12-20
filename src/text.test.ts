import { describe, expect, it } from "vitest";
import {
  dictionaryRulesFromText,
  dictionaryTextFromRules,
  parseDictionary,
  polishTranscript,
  previewDictionary,
  rulesForLanguage,
  validateDictionaryRules,
} from "./text";

describe("polishTranscript", () => {
  it("converts spoken punctuation only for whole words", () => {
    expect(polishTranscript("Das Kommando ist gut komma danke", "neutral", "light", "")).toBe(
      "Das Kommando ist gut, danke.",
    );
    expect(polishTranscript("Die Punktzahl stimmt punkt", "neutral", "light", "")).toBe(
      "Die Punktzahl stimmt.",
    );
  });

  it("keeps times, decimals and punctuation clusters intact", () => {
    expect(polishTranscript("Treffen um 12:30 Uhr mit 3,5 Prozent", "neutral", "light", "")).toBe(
      "Treffen um 12:30 Uhr mit 3,5 Prozent.",
    );
    expect(polishTranscript("Wirklich?!", "neutral", "light", "")).toBe("Wirklich?!");
    expect(polishTranscript("Hallo,Welt", "neutral", "light", "")).toBe("Hallo, Welt.");
  });

  it("applies dictionary entries with umlauts at word boundaries and literal replacements", () => {
    expect(polishTranscript("das ölfass ist voll", "neutral", "light", "ölfass => Ölfass")).toBe(
      "Das Ölfass ist voll.",
    );
    expect(polishTranscript("kostet zehn euro", "neutral", "light", "zehn euro => $10")).toBe(
      "Kostet $10.",
    );
  });

  it("removes only whole-word direct repetitions", () => {
    expect(polishTranscript("ich ich gehe", "neutral", "light", "")).toBe("Ich gehe.");
    expect(polishTranscript("Kühe he", "neutral", "light", "")).toBe("Kühe he.");
    expect(polishTranscript("foo_bar bar", "neutral", "light", "")).toBe("Foo_bar bar.");
    expect(polishTranscript("foo_bar bar_baz", "neutral", "light", "")).toBe("Foo_bar bar_baz.");
  });

  it("converts spoken paragraphs and additional punctuation marks", () => {
    expect(
      polishTranscript("Erster Satz punkt neuer Absatz zweiter Satz punkt", "neutral", "light", ""),
    ).toBe("Erster Satz.\n\nZweiter Satz.");
    expect(
      polishTranscript("Ein Satz punkt absatz Nächster Satz punkt", "neutral", "light", ""),
    ).toBe("Ein Satz.\n\nNächster Satz.");
    expect(
      polishTranscript("Erster Teil semikolon zweiter Teil punkt", "neutral", "light", ""),
    ).toBe("Erster Teil; zweiter Teil.");
    expect(polishTranscript("Wort strichpunkt anderes Wort punkt", "neutral", "light", "")).toBe(
      "Wort; anderes Wort.",
    );
    expect(
      polishTranscript(
        "Das ist wichtig gedankenstrich bitte beachten punkt",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Das ist wichtig — bitte beachten.");
    expect(polishTranscript("Nord bindestrich Süd punkt", "neutral", "light", "")).toBe(
      "Nord-Süd.",
    );
  });

  it("formats enumerations up to ten items", () => {
    expect(
      polishTranscript(
        "erstens Äpfel doppelpunkt zweitens Birnen komma sechstens Pflaumen",
        "neutral",
        "light",
        "",
      ),
    ).toBe("• Äpfel:\n• Birnen,\n• Pflaumen");
    expect(polishTranscript("zehntens Kirschen punkt", "neutral", "light", "")).toBe("• Kirschen.");
  });

  it("ignores comments and blank lines in dictionary configuration", () => {
    const dict = "# Dictionary config\n\nred => blue\n  \n# another comment\ncat => dog";
    expect(polishTranscript("red cat", "neutral", "light", dict)).toBe("Blue dog.");
  });

  it("supports multi-word dictionary entries with flexible whitespace and punctuation cleanup", () => {
    const dict = "new york => New York";
    expect(polishTranscript("treffen in new  york punkt", "neutral", "light", dict)).toBe(
      "Treffen in New York.",
    );
    expect(polishTranscript("new  york komma gut punkt", "neutral", "light", dict)).toBe(
      "New York, gut.",
    );
  });

  it("applies English punctuation rules when language is en", () => {
    expect(
      polishTranscript("please add a comma here then stop", "neutral", "light", "", "en"),
    ).toBe("Please add a, here then stop.");
    expect(
      polishTranscript(
        "hello period new paragraph next line question mark",
        "neutral",
        "light",
        "",
        "en",
      ),
    ).toBe("Hello.\n\nNext line?");
    expect(
      polishTranscript("item one colon first Apples second Pears", "neutral", "light", "", "en"),
    ).toBe("Item one:\n• Apples\n• Pears");
    expect(polishTranscript("word dash another hyphen word", "neutral", "light", "", "en")).toBe(
      "Word — another-word.",
    );
  });

  it("removes English fillers and false starts when language is en", () => {
    expect(
      polishTranscript("um I like think uh this is good", "neutral", "standard", "", "en"),
    ).toBe("I like think this is good.");
    expect(polishTranscript("no, we should start now", "neutral", "strong", "", "en")).toBe(
      "We should start now.",
    );
    expect(polishTranscript("correction, this is better", "neutral", "strong", "", "en")).toBe(
      "This is better.",
    );
  });

  it("applies English tone transformations", () => {
    expect(polishTranscript("hi there", "professional", "light", "", "en")).toBe(
      "Dear Sir or Madam, there.",
    );
    expect(polishTranscript("thanks", "professional", "light", "", "en")).toBe(
      "Thank you very much.",
    );
    expect(polishTranscript("dear sir or madam", "casual", "light", "", "en")).toBe("Hi.");
  });

  it("writes a comma for the English spoken word and selects the group by language code", () => {
    expect(polishTranscript("add a comma here comma then stop", "neutral", "light", "", "en")).toBe(
      "Add a, here, then stop.",
    );
    expect(polishTranscript("one comma two", "neutral", "light", "", "en-US")).toBe("One, two.");
    expect(polishTranscript("eins komma zwei", "neutral", "light", "", "de")).toBe("Eins, zwei.");
    expect(polishTranscript("eins komma zwei", "neutral", "light", "", "auto")).toBe("Eins, zwei.");
  });

  it("preserves German rules for language de when English words occur", () => {
    expect(polishTranscript("add a comma here comma then stop", "neutral", "light", "", "de")).toBe(
      "Add a comma here comma then stop.",
    );
  });

  it("ends a sentence that starts with a question word with a question mark", () => {
    expect(polishTranscript("wie spät ist es", "neutral", "standard", "", "de")).toBe(
      "Wie spät ist es?",
    );
    expect(polishTranscript("what time is it", "neutral", "standard", "", "en")).toBe(
      "What time is it?",
    );
    expect(polishTranscript("Warum nicht", "neutral", "strong", "", "de")).toBe("Warum nicht?");
    expect(polishTranscript("das passt. wann kommst du", "neutral", "standard", "", "de")).toBe(
      "Das passt.\nWann kommst du?",
    );
  });

  it("keeps an existing end mark and matches whole question words only", () => {
    expect(polishTranscript("Wie spät ist es?", "neutral", "standard", "", "de")).toBe(
      "Wie spät ist es?",
    );
    expect(polishTranscript("Wie schön!", "neutral", "standard", "", "de")).toBe("Wie schön!");
    expect(polishTranscript("wasser ist nass", "neutral", "standard", "", "de")).toBe(
      "Wasser ist nass.",
    );
    expect(polishTranscript("however it works", "neutral", "standard", "", "en")).toBe(
      "However it works.",
    );
    expect(polishTranscript("what time is it", "neutral", "standard", "", "de")).toBe(
      "What time is it.",
    );
  });

  it("keeps the period for a question word at the light level", () => {
    expect(polishTranscript("wie spät ist es", "neutral", "light", "", "de")).toBe(
      "Wie spät ist es.",
    );
    expect(polishTranscript("what time is it", "neutral", "light", "", "en")).toBe(
      "What time is it.",
    );
    expect(polishTranscript("wie spät ist es?", "neutral", "light", "", "de")).toBe(
      "Wie spät ist es?",
    );
  });

  it("applies the question rule to English at the strong level", () => {
    expect(polishTranscript("how does it work", "neutral", "strong", "", "en")).toBe(
      "How does it work?",
    );
  });

  it("keeps the period for a fixed statement phrase that starts with a question word", () => {
    expect(polishTranscript("wie gesagt wir kommen morgen", "neutral", "standard", "", "de")).toBe(
      "Wie gesagt wir kommen morgen.",
    );
    expect(polishTranscript("was mich betrifft passt das", "neutral", "standard", "", "de")).toBe(
      "Was mich betrifft passt das.",
    );
    expect(
      polishTranscript("wie besprochen schicke ich die datei", "neutral", "strong", "", "de"),
    ).toBe("Wie besprochen schicke ich die datei.");
    expect(
      polishTranscript("as I said what matters is time", "neutral", "standard", "", "en"),
    ).toBe("As I said what matters is time.");
    expect(polishTranscript("which means we start today", "neutral", "standard", "", "en")).toBe(
      "Which means we start today.",
    );
    expect(polishTranscript("wie gesagter wert", "neutral", "standard", "", "de")).toBe(
      "Wie gesagter wert?",
    );
  });

  it("keeps the period for each listed statement phrase of each language", () => {
    for (const language of ["de", "en"]) {
      const rules = rulesForLanguage(language);
      for (const phrase of rules.statementPhrases) {
        expect(rules.questionWords).toContain(phrase.split(" ")[0]);
        const expected = `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)} test.`;
        expect(polishTranscript(`${phrase} test`, "neutral", "standard", "", language)).toBe(
          expected,
        );
      }
    }
  });

  it("checks the question word after the filler removal of the level", () => {
    expect(polishTranscript("äh wie spät ist es", "neutral", "standard", "", "de")).toBe(
      "Wie spät ist es?",
    );
    expect(polishTranscript("um what time is it", "neutral", "standard", "", "en")).toBe(
      "What time is it?",
    );
  });

  it("leaves a question word in an enumeration item without a question mark", () => {
    expect(
      polishTranscript("erstens wie geht das zweitens warum", "neutral", "standard", "", "de"),
    ).toBe("• wie geht das\n• warum");
  });
});

describe("parseDictionary", () => {
  it("returns the rules and skips comments, empty lines and incomplete rules", () => {
    expect(
      parseDictionary(
        "# Notiz\n\nTayless => Typeless\n  zehn   euro => 10 Euro \nohne pfeil\nleer =>\n => ohne gesprochen\nA => b => c\r\nCRLF => Zeile",
      ),
    ).toEqual([
      { spoken: "Tayless", written: "Typeless" },
      { spoken: "zehn   euro", written: "10 Euro" },
      { spoken: "A", written: "b => c" },
      { spoken: "CRLF", written: "Zeile" },
    ]);
    expect(parseDictionary("")).toEqual([]);
  });

  it("skips a later duplicate spoken form like the editor", () => {
    expect(parseDictionary("Tayless => Typeless\ntayless => Anders\nRovo Dev => Rovo Dev")).toEqual(
      [
        { spoken: "Tayless", written: "Typeless" },
        { spoken: "Rovo Dev", written: "Rovo Dev" },
      ],
    );
  });

  it("feeds the same rules to the text replacement", () => {
    expect(
      polishTranscript(
        "das ist tayless",
        "neutral",
        "light",
        "Tayless => Typeless\nohne pfeil",
        "de",
      ),
    ).toBe("Das ist Typeless.");
  });
});

describe("dictionary rule editor helpers", () => {
  it("splits the stored text into one rule per line", () => {
    expect(dictionaryRulesFromText("a => b\nc => d\n")).toEqual(["a => b", "c => d"]);
    expect(dictionaryRulesFromText("")).toEqual([]);
  });

  it("drops blank separator lines of a stored dictionary", () => {
    expect(dictionaryRulesFromText("a => b\n\n  \r\nc => d")).toEqual(["a => b", "c => d"]);
  });

  it("reports a rule without => and does not save it", () => {
    const rules = ["Tayless => Typeless", "nur ein Wort"];
    expect(validateDictionaryRules(rules)).toEqual([null, "missing-arrow"]);
    expect(dictionaryTextFromRules(rules)).toBe("Tayless => Typeless");
  });

  it("reports empty rules and empty sides", () => {
    expect(validateDictionaryRules(["", "   ", " => x", "x =>"])).toEqual([
      "empty",
      "empty",
      "missing-spoken",
      "missing-written",
    ]);
  });

  it("reports a duplicate spoken form and keeps the first rule", () => {
    const rules = ["Rovo  Dev => Rovo Dev", "rovo dev => ROVO", "anders => Anders"];
    expect(validateDictionaryRules(rules)).toEqual([null, "duplicate", null]);
    expect(dictionaryTextFromRules(rules)).toBe("Rovo  Dev => Rovo Dev\nanders => Anders");
  });

  it("keeps comment rules and ignores them in the preview", () => {
    const rules = ["# Namen", "tayless => Typeless", "# alt => neu"];
    expect(validateDictionaryRules(rules)).toEqual([null, null, null]);
    expect(dictionaryTextFromRules(rules)).toBe("# Namen\ntayless => Typeless\n# alt => neu");
    expect(previewDictionary("tayless und alt", rules)).toBe("Typeless und alt");
  });

  it("updates the preview after each rule edit", () => {
    const sample = "ich nutze tayless";
    expect(previewDictionary(sample, ["tayless"])).toBe("ich nutze tayless");
    expect(previewDictionary(sample, ["tayless =>"])).toBe("ich nutze tayless");
    expect(previewDictionary(sample, ["tayless => Typeless"])).toBe("ich nutze Typeless");
    expect(previewDictionary(sample, ["tayless => Typeless Local"])).toBe(
      "ich nutze Typeless Local",
    );
  });

  it("skips a later duplicate spoken form at runtime like the editor does", () => {
    // Without the skip, the second rule would chain on the output of the first rule and give "c b".
    const rules = ["a => a b", "a => c"];
    expect(polishTranscript("a", "neutral", "light", rules.join("\n"))).toBe("A b.");
    expect(previewDictionary("a", rules)).toBe("a b");
  });

  it("matches the runtime result of polishTranscript for the same rules", () => {
    const rules = [
      "tayless => Typeless",
      "# Kommentar",
      "Rovo  Dev => Rovo Dev",
      "ungültig",
      "tayless => tayless extra",
    ];
    const sample = "tayless und rovo dev";
    const raw = rules.join("\n");
    expect(previewDictionary(sample, rules)).toBe("Typeless und Rovo Dev");
    expect(polishTranscript(sample, "neutral", "light", dictionaryTextFromRules(rules))).toBe(
      "Typeless und Rovo Dev.",
    );
    expect(polishTranscript(sample, "neutral", "light", raw)).toBe("Typeless und Rovo Dev.");
  });

  it("removes a known hallucination phrase that ends the transcript", () => {
    expect(
      polishTranscript(
        "Das Treffen ist morgen. Vielen Dank fürs Zuschauen.",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Das Treffen ist morgen.");
    expect(
      polishTranscript(
        "The meeting is tomorrow. Thanks for watching!",
        "neutral",
        "standard",
        "",
        "en",
      ),
    ).toBe("The meeting is tomorrow.");
  });

  it("returns an empty text when the transcript is only a hallucination phrase", () => {
    expect(polishTranscript("Untertitel im Auftrag des ZDF", "neutral", "standard", "")).toBe("");
  });

  it("removes a hallucination phrase that Whisper repeats at the end", () => {
    expect(
      polishTranscript(
        "Das Treffen ist morgen. Danke fürs Zuschauen. Vielen Dank fürs Zuschauen.",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Das Treffen ist morgen.");
  });

  it("keeps a hallucination phrase inside a longer sentence", () => {
    expect(
      polishTranscript("Ich sage vielen Dank fürs Zuschauen an alle.", "neutral", "light", ""),
    ).toBe("Ich sage vielen Dank fürs Zuschauen an alle.");
  });

  it("keeps a hallucination phrase that does not end the transcript", () => {
    expect(
      polishTranscript(
        "Vielen Dank fürs Zuschauen. Das Treffen ist morgen.",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Vielen Dank fürs Zuschauen.\nDas Treffen ist morgen.");
  });
});
