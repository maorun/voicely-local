import { describe, expect, it } from "vitest";
import {
  containsSelfCorrection,
  dictionaryRulesFromText,
  dictionaryTextFromRules,
  mergeDictionaryImport,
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

  it("converts spoken German parentheses, quotes, slash and email symbols", () => {
    expect(polishTranscript("Test Klammer auf wichtig Klammer zu", "neutral", "light", "")).toBe(
      "Test (wichtig).",
    );
    expect(
      polishTranscript(
        "Test Klammer auf wichtig Klammer zu komma weiter punkt",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Test (wichtig), weiter.");
    expect(
      polishTranscript(
        "Er sagte Anführungszeichen auf Hallo Welt Anführungszeichen zu",
        "neutral",
        "light",
        "",
      ),
    ).toBe('Er sagte "Hallo Welt".');
    expect(
      polishTranscript(
        "Er sagte Anführungszeichen auf Hallo punkt Anführungszeichen zu",
        "neutral",
        "light",
        "",
      ),
    ).toBe('Er sagte "Hallo."');
    expect(
      polishTranscript("Tag Schrägstrich Monat Schrägstrich Jahr", "neutral", "light", ""),
    ).toBe("Tag/Monat/Jahr.");
    expect(polishTranscript("info klammeraffe example punkt de", "neutral", "light", "")).toBe(
      "Info@example.de.",
    );
    expect(
      polishTranscript(
        "Schreib an max punkt mustermann At-Zeichen example punkt de",
        "neutral",
        "light",
        "",
      ),
    ).toBe("Schreib an max.mustermann@example.de.");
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

  it("converts spoken English parentheses, quotes, slash and email symbols", () => {
    expect(
      polishTranscript(
        "hello open parenthesis note close parenthesis",
        "neutral",
        "light",
        "",
        "en",
      ),
    ).toBe("Hello (note).");
    expect(
      polishTranscript(
        "hello open paren note close paren comma next",
        "neutral",
        "light",
        "",
        "en",
      ),
    ).toBe("Hello (note), next.");
    expect(
      polishTranscript("he said open quote hello world close quote", "neutral", "light", "", "en"),
    ).toBe('He said "hello world".');
    expect(polishTranscript("yes forward slash no", "neutral", "light", "", "en")).toBe("Yes/no.");
    expect(polishTranscript("src slash app", "neutral", "light", "", "en")).toBe("Src/app.");
    expect(
      polishTranscript("contact info at sign example period com", "neutral", "light", "", "en"),
    ).toBe("Contact info@example.com.");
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

  it("converts spoken English numbers at standard and strong levels but not light", () => {
    expect(polishTranscript("twenty three dollars", "neutral", "standard", "", "en")).toBe(
      "23 dollars.",
    );
    expect(polishTranscript("two hundred fifty", "neutral", "strong", "", "en")).toBe("250.");
    expect(polishTranscript("I have two questions", "neutral", "standard", "", "en")).toBe(
      "I have two questions.",
    );
    expect(polishTranscript("twenty three dollars", "neutral", "light", "", "en")).toBe(
      "Twenty three dollars.",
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
    for (const language of ["de", "en", "fr", "es"]) {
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

  it("converts spoken German bullet lists at standard and strong levels", () => {
    expect(
      polishTranscript("Stichpunkt Milch nächster Punkt Brot", "neutral", "standard", "", "de"),
    ).toBe("- Milch\n- Brot");
    expect(
      polishTranscript("Stichpunkt milch nächster Stichpunkt äpfel", "neutral", "strong", "", "de"),
    ).toBe("- Milch\n- Äpfel");
    expect(
      polishTranscript(
        "Einkaufsliste Doppelpunkt Stichpunkt Milch nächster Punkt Brot",
        "neutral",
        "standard",
        "",
        "de",
      ),
    ).toBe("Einkaufsliste:\n- Milch\n- Brot");
    expect(
      polishTranscript("Stichpunkt: Milch nächster Punkt: Brot", "neutral", "standard", "", "de"),
    ).toBe("- Milch\n- Brot");
  });

  it("converts spoken English bullet lists at standard and strong levels", () => {
    expect(
      polishTranscript("bullet point milk next bullet bread", "neutral", "standard", "", "en"),
    ).toBe("- Milk\n- Bread");
    expect(
      polishTranscript("bullet point milk next bullet point eggs", "neutral", "strong", "", "en"),
    ).toBe("- Milk\n- Eggs");
    expect(
      polishTranscript(
        "Shopping list colon bullet point milk next bullet bread",
        "neutral",
        "standard",
        "",
        "en",
      ),
    ).toBe("Shopping list:\n- Milk\n- Bread");
  });

  it("keeps spoken bullet-list markers unchanged at the light level and avoids false matches", () => {
    expect(
      polishTranscript("Stichpunkt Milch nächster Stichpunkt Brot", "neutral", "light", "", "de"),
    ).toBe("Stichpunkt Milch nächster Stichpunkt Brot.");
    expect(
      polishTranscript("bullet point milk next bullet bread", "neutral", "light", "", "en"),
    ).toBe("Bullet point milk next bullet bread.");
    expect(
      polishTranscript("Das ist ein wichtiger Stichpunkt", "neutral", "standard", "", "de"),
    ).toBe("Das ist ein wichtiger Stichpunkt.");
    expect(polishTranscript("Mach daraus Stichpunkte", "neutral", "standard", "", "de")).toBe(
      "Mach daraus Stichpunkte.",
    );
    expect(polishTranscript("That is a good bullet point", "neutral", "standard", "", "en")).toBe(
      "That is a good bullet point.",
    );
    expect(polishTranscript("Make this into bullet points", "neutral", "standard", "", "en")).toBe(
      "Make this into bullet points.",
    );
  });
});

describe("French and Spanish rules", () => {
  it("writes French spoken punctuation and question marks", () => {
    expect(
      polishTranscript("bonjour virgule ça va point d'interrogation", "neutral", "light", "", "fr"),
    ).toBe("Bonjour, ça va?");
    expect(polishTranscript("oui point-virgule non", "neutral", "light", "", "fr")).toBe(
      "Oui; non.",
    );
  });

  it("writes Spanish spoken punctuation", () => {
    expect(polishTranscript("hola coma qué tal", "neutral", "light", "", "es")).toBe(
      "Hola, qué tal.",
    );
    expect(polishTranscript("sí punto y coma no", "neutral", "light", "", "es-ES")).toBe("Sí; no.");
  });

  it("removes French and Spanish fillers and keeps the German filler", () => {
    expect(polishTranscript("euh je viens", "neutral", "standard", "", "fr")).toBe("Je viens.");
    expect(polishTranscript("eh vamos", "neutral", "standard", "", "es")).toBe("Vamos.");
    expect(polishTranscript("je viens halt demain", "neutral", "standard", "", "fr")).toBe(
      "Je viens halt demain.",
    );
  });

  it("ends a French and Spanish question with a question mark", () => {
    expect(polishTranscript("comment vas-tu", "neutral", "standard", "", "fr")).toBe(
      "Comment vas-tu?",
    );
    expect(polishTranscript("cómo estás", "neutral", "standard", "", "es")).toBe("Cómo estás?");
  });

  it("keeps French and Spanish words that carry meaning", () => {
    expect(polishTranscript("tu vois la maison", "neutral", "strong", "", "fr")).toBe(
      "Tu vois la maison.",
    );
    expect(polishTranscript("bueno es un nombre", "neutral", "strong", "", "es")).toBe(
      "Bueno es un nombre.",
    );
  });

  it("keeps the period for Spanish and French exclamation openers", () => {
    expect(polishTranscript("qué bien", "neutral", "standard", "", "es")).toBe("Qué bien.");
    expect(polishTranscript("quel dommage", "neutral", "standard", "", "fr")).toBe("Quel dommage.");
  });

  it("applies French and Spanish tone, false start, enumeration and hallucination rules", () => {
    expect(polishTranscript("salut", "professional", "light", "", "fr")).toBe("Bonjour.");
    expect(polishTranscript("hola", "professional", "light", "", "es")).toBe("Buenos días.");
    expect(polishTranscript("non, on commence", "neutral", "strong", "", "fr")).toBe(
      "On commence.",
    );
    expect(polishTranscript("corrección, empezamos", "neutral", "strong", "", "es")).toBe(
      "Empezamos.",
    );
    expect(
      polishTranscript("premièrement pommes deuxièmement poires", "neutral", "standard", "", "fr"),
    ).toBe("• pommes\n• poires");
    expect(polishTranscript("hola gracias por ver el vídeo", "neutral", "standard", "", "es")).toBe(
      "Hola gracias por ver el vídeo.",
    );
    expect(
      polishTranscript("hola. gracias por ver el vídeo", "neutral", "standard", "", "es"),
    ).toBe("Hola.");
  });

  it("writes the remaining French and Spanish punctuation words", () => {
    expect(polishTranscript("ça va point d’interrogation", "neutral", "light", "", "fr")).toBe(
      "Ça va?",
    );
    expect(polishTranscript("bonjour à la ligne merci", "neutral", "light", "", "fr")).toBe(
      "Bonjour.\nMerci.",
    );
    expect(polishTranscript("hola punto y aparte adiós", "neutral", "light", "", "es")).toBe(
      "Hola.\n\nAdiós.",
    );
    expect(
      polishTranscript("cómo estás signo de interrogación", "neutral", "light", "", "es"),
    ).toBe("Cómo estás?");
  });

  it("removes a French hallucination phrase with a typographic apostrophe", () => {
    expect(
      polishTranscript(
        "bonjour. merci d’avoir regardé cette vidéo",
        "neutral",
        "standard",
        "",
        "fr",
      ),
    ).toBe("Bonjour.");
  });

  it("keeps the name Ben in French text", () => {
    expect(polishTranscript("ben arrive demain", "neutral", "standard", "", "fr")).toBe(
      "Ben arrive demain.",
    );
  });

  it("removes the strong-only French and Spanish fillers at the strong level only", () => {
    expect(polishTranscript("je pars du coup demain", "neutral", "standard", "", "fr")).toBe(
      "Je pars du coup demain.",
    );
    expect(polishTranscript("je pars du coup demain", "neutral", "strong", "", "fr")).toBe(
      "Je pars demain.",
    );
    expect(polishTranscript("vamos pues mañana", "neutral", "standard", "", "es")).toBe(
      "Vamos pues mañana.",
    );
    expect(polishTranscript("vamos pues mañana", "neutral", "strong", "", "es")).toBe(
      "Vamos mañana.",
    );
  });

  it("writes one Spanish thanks phrase without doubling a modifier", () => {
    expect(polishTranscript("muchísimas gracias", "professional", "light", "", "es")).toBe(
      "Muchas gracias.",
    );
    expect(polishTranscript("gracias", "professional", "light", "", "es")).toBe("Muchas gracias.");
    expect(polishTranscript("muchas gracias", "professional", "light", "", "es")).toBe(
      "Muchas gracias.",
    );
  });

  it("capitalizes a sentence that starts with an accented letter", () => {
    expect(polishTranscript("élan total", "neutral", "light", "", "fr")).toBe("Élan total.");
  });

  it("keeps the German rules for an empty or auto language code", () => {
    expect(polishTranscript("eins komma zwei halt", "neutral", "standard", "", "")).toBe(
      "Eins, zwei.",
    );
    expect(rulesForLanguage("auto")).toBe(rulesForLanguage("de"));
  });

  it("gives the plain rules to a code that matches an object property name", () => {
    expect(rulesForLanguage("constructor")).toBe(rulesForLanguage("it"));
    expect(polishTranscript("hallo komma", "neutral", "light", "", "toString")).toBe(
      "Hallo komma.",
    );
  });

  it("applies only the whitespace cleanup for a language without rules", () => {
    expect(polishTranscript("ciao  komma halt wie spät", "neutral", "strong", "", "it")).toBe(
      "Ciao komma halt wie spät.",
    );
    expect(rulesForLanguage("it").fillers).toEqual([]);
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

describe("containsSelfCorrection", () => {
  it("detects English self-correction markers", () => {
    expect(containsSelfCorrection("I mean Tuesday", "en")).toBe(true);
    expect(containsSelfCorrection("My name is Marco, no Daniel", "en")).toBe(true);
    expect(containsSelfCorrection("no, we should start now", "en-US")).toBe(true);
    expect(containsSelfCorrection("Correction: Tuesday", "en")).toBe(true);
  });

  it("detects German self-correction markers", () => {
    expect(containsSelfCorrection("ich meine Dienstag", "de")).toBe(true);
    expect(containsSelfCorrection("Mein Name ist Marco, nein Daniel", "de-DE")).toBe(true);
    expect(containsSelfCorrection("Korrektur: Dienstag", "auto")).toBe(true);
  });

  it("returns false for normal sentences without a marker and other languages", () => {
    expect(containsSelfCorrection("The meeting is on Tuesday.", "en")).toBe(false);
    expect(containsSelfCorrection("I have no idea.", "en")).toBe(false);
    expect(containsSelfCorrection("My name is Marco, not Daniel.", "en")).toBe(false);
    expect(containsSelfCorrection("Das Treffen ist am Dienstag.", "de")).toBe(false);
    expect(containsSelfCorrection("I mean Tuesday", "fr")).toBe(false);
    expect(containsSelfCorrection("non, mardi", "fr")).toBe(false);
    expect(containsSelfCorrection("I mean Tuesday", "constructor")).toBe(false);
  });
});

describe("mergeDictionaryImport", () => {
  it("merges valid rules into an existing dictionary and keeps existing rules intact", () => {
    const existing = "# Namen\nTayless => Typeless\nRovo  Dev => Rovo Dev";
    const imported = "\uFEFF# Team\n\nvoicely => Voicely\r\n  kube ctl => kubectl  \n";
    expect(mergeDictionaryImport(existing, imported)).toEqual({
      dictionary:
        "# Namen\nTayless => Typeless\nRovo  Dev => Rovo Dev\nvoicely => Voicely\nkube ctl => kubectl",
      added: 2,
      skippedDuplicates: 0,
      skippedInvalid: 0,
    });
  });

  it("skips duplicate spoken forms against existing and earlier imported rules", () => {
    const existing = "Rovo  Dev => Rovo Dev\nTayless => Typeless";
    const imported = "rovo dev => ROVO\ntayless => Anders\nneu => Neu\nNEU => Zweite";
    expect(mergeDictionaryImport(existing, imported)).toEqual({
      dictionary: "Rovo  Dev => Rovo Dev\nTayless => Typeless\nneu => Neu",
      added: 1,
      skippedDuplicates: 3,
      skippedInvalid: 0,
    });
  });

  it("skips invalid lines while keeping existing valid rules intact", () => {
    const existing = "Tayless => Typeless\nkaputte zeile";
    const imported = "# Kommentar\n\nohne pfeil\n=> nur rechts\nnur links =>\nA => b => c";
    expect(mergeDictionaryImport(existing, imported)).toEqual({
      dictionary: "Tayless => Typeless\nA => b => c",
      added: 1,
      skippedDuplicates: 0,
      skippedInvalid: 3,
    });
  });

  it("handles an empty existing dictionary or an import with only comments and blank lines", () => {
    expect(mergeDictionaryImport("", "alpha => Alpha\nbeta => Beta")).toEqual({
      dictionary: "alpha => Alpha\nbeta => Beta",
      added: 2,
      skippedDuplicates: 0,
      skippedInvalid: 0,
    });
    expect(mergeDictionaryImport("alpha => Alpha", "# nur kommentar\n\n   ")).toEqual({
      dictionary: "alpha => Alpha",
      added: 0,
      skippedDuplicates: 0,
      skippedInvalid: 0,
    });
  });
});
