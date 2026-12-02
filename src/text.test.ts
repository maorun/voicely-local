import { describe, expect, it } from "vitest";
import { parseDictionary, polishTranscript } from "./text";

describe("polishTranscript", () => {
  it("converts spoken punctuation only for whole words", () => {
    expect(polishTranscript("Das Kommando ist gut komma danke", "neutral", "light", "")).toBe("Das Kommando ist gut, danke.");
    expect(polishTranscript("Die Punktzahl stimmt punkt", "neutral", "light", "")).toBe("Die Punktzahl stimmt.");
  });

  it("keeps times, decimals and punctuation clusters intact", () => {
    expect(polishTranscript("Treffen um 12:30 Uhr mit 3,5 Prozent", "neutral", "light", "")).toBe("Treffen um 12:30 Uhr mit 3,5 Prozent.");
    expect(polishTranscript("Wirklich?!", "neutral", "light", "")).toBe("Wirklich?!");
    expect(polishTranscript("Hallo,Welt", "neutral", "light", "")).toBe("Hallo, Welt.");
  });

  it("applies dictionary entries with umlauts at word boundaries and literal replacements", () => {
    expect(polishTranscript("das ölfass ist voll", "neutral", "light", "ölfass => Ölfass")).toBe("Das Ölfass ist voll.");
    expect(polishTranscript("kostet zehn euro", "neutral", "light", "zehn euro => $10")).toBe("Kostet $10.");
  });

  it("removes only whole-word direct repetitions", () => {
    expect(polishTranscript("ich ich gehe", "neutral", "light", "")).toBe("Ich gehe.");
    expect(polishTranscript("Kühe he", "neutral", "light", "")).toBe("Kühe he.");
    expect(polishTranscript("foo_bar bar", "neutral", "light", "")).toBe("Foo_bar bar.");
    expect(polishTranscript("foo_bar bar_baz", "neutral", "light", "")).toBe("Foo_bar bar_baz.");
  });

  it("converts spoken paragraphs and additional punctuation marks", () => {
    expect(polishTranscript("Erster Satz punkt neuer Absatz zweiter Satz punkt", "neutral", "light", "")).toBe("Erster Satz.\n\nZweiter Satz.");
    expect(polishTranscript("Ein Satz punkt absatz Nächster Satz punkt", "neutral", "light", "")).toBe("Ein Satz.\n\nNächster Satz.");
    expect(polishTranscript("Erster Teil semikolon zweiter Teil punkt", "neutral", "light", "")).toBe("Erster Teil; zweiter Teil.");
    expect(polishTranscript("Wort strichpunkt anderes Wort punkt", "neutral", "light", "")).toBe("Wort; anderes Wort.");
    expect(polishTranscript("Das ist wichtig gedankenstrich bitte beachten punkt", "neutral", "light", "")).toBe("Das ist wichtig — bitte beachten.");
    expect(polishTranscript("Nord bindestrich Süd punkt", "neutral", "light", "")).toBe("Nord-Süd.");
  });

  it("formats enumerations up to ten items", () => {
    expect(polishTranscript("erstens Äpfel doppelpunkt zweitens Birnen komma sechstens Pflaumen", "neutral", "light", "")).toBe("• Äpfel:\n• Birnen,\n• Pflaumen");
    expect(polishTranscript("zehntens Kirschen punkt", "neutral", "light", "")).toBe("• Kirschen.");
  });

  it("ignores comments and blank lines in dictionary configuration", () => {
    const dict = "# Dictionary config\n\nred => blue\n  \n# another comment\ncat => dog";
    expect(polishTranscript("red cat", "neutral", "light", dict)).toBe("Blue dog.");
  });

  it("supports multi-word dictionary entries with flexible whitespace and punctuation cleanup", () => {
    const dict = "new york => New York";
    expect(polishTranscript("treffen in new  york punkt", "neutral", "light", dict)).toBe("Treffen in New York.");
    expect(polishTranscript("new  york komma gut punkt", "neutral", "light", dict)).toBe("New York, gut.");
  });

  it("applies English punctuation rules when language is en", () => {
    expect(polishTranscript("please add a comma here then stop", "neutral", "light", "", "en")).toBe("Please add a, here then stop.");
    expect(polishTranscript("hello period new paragraph next line question mark", "neutral", "light", "", "en")).toBe("Hello.\n\nNext line?");
    expect(polishTranscript("item one colon first Apples second Pears", "neutral", "light", "", "en")).toBe("Item one:\n• Apples\n• Pears");
    expect(polishTranscript("word dash another hyphen word", "neutral", "light", "", "en")).toBe("Word — another-word.");
  });

  it("removes English fillers and false starts when language is en", () => {
    expect(polishTranscript("um I like think uh this is good", "neutral", "standard", "", "en")).toBe("I like think this is good.");
    expect(polishTranscript("no, we should start now", "neutral", "strong", "", "en")).toBe("We should start now.");
    expect(polishTranscript("correction, this is better", "neutral", "strong", "", "en")).toBe("This is better.");
  });

  it("applies English tone transformations", () => {
    expect(polishTranscript("hi there", "professional", "light", "", "en")).toBe("Dear Sir or Madam, there.");
    expect(polishTranscript("thanks", "professional", "light", "", "en")).toBe("Thank you very much.");
    expect(polishTranscript("dear sir or madam", "casual", "light", "", "en")).toBe("Hi.");
  });

  it("writes a comma for the English spoken word and selects the group by language code", () => {
    expect(polishTranscript("add a comma here comma then stop", "neutral", "light", "", "en")).toBe("Add a, here, then stop.");
    expect(polishTranscript("one comma two", "neutral", "light", "", "en-US")).toBe("One, two.");
    expect(polishTranscript("eins komma zwei", "neutral", "light", "", "de")).toBe("Eins, zwei.");
    expect(polishTranscript("eins komma zwei", "neutral", "light", "", "auto")).toBe("Eins, zwei.");
  });

  it("preserves German rules for language de when English words occur", () => {
    expect(polishTranscript("add a comma here comma then stop", "neutral", "light", "", "de")).toBe("Add a comma here comma then stop.");
  });
});

describe("parseDictionary", () => {
  it("returns the rules and skips comments, empty lines and incomplete rules", () => {
    expect(parseDictionary("# Notiz\n\nTayless => Typeless\n  zehn   euro => 10 Euro \nohne pfeil\nleer =>\n => ohne gesprochen\nA => b => c\r\nCRLF => Zeile")).toEqual([
      { spoken: "Tayless", written: "Typeless" },
      { spoken: "zehn   euro", written: "10 Euro" },
      { spoken: "A", written: "b => c" },
      { spoken: "CRLF", written: "Zeile" },
    ]);
    expect(parseDictionary("")).toEqual([]);
  });

  it("feeds the same rules to the text replacement", () => {
    expect(polishTranscript("das ist tayless", "neutral", "light", "Tayless => Typeless\nohne pfeil", "de")).toBe("Das ist Typeless.");
  });
});
