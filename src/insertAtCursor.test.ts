import { describe, expect, it } from "vitest";
import { applyDictation, editorHoldsOnlyDictation, insertAtCursor } from "./insertAtCursor";

describe("insertAtCursor", () => {
  it('puts "Welt" into "Hallo |!" and gives "Hallo Welt!"', () => {
    const result = insertAtCursor("Hallo !", "Welt", { start: 6, end: 6 });
    expect(result.text).toBe("Hallo Welt!");
    expect(result.cursor).toBe(10);
  });

  it("adds one space after a word that has no trailing space", () => {
    expect(insertAtCursor("Hallo", "Welt", { start: 5, end: 5 }).text).toBe("Hallo Welt");
  });

  it("adds one space before a word that follows the cursor", () => {
    expect(insertAtCursor("Hallo Welt", "schöne", { start: 6, end: 6 }).text).toBe(
      "Hallo schöne Welt",
    );
  });

  it("adds no space before a closing mark", () => {
    expect(insertAtCursor("Hallo (x)", "Welt", { start: 8, end: 8 }).text).toBe("Hallo (x Welt)");
    expect(insertAtCursor("Hallo ()", "Welt", { start: 7, end: 7 }).text).toBe("Hallo (Welt)");
  });

  it("replaces the selected text", () => {
    expect(insertAtCursor("Hallo alte Welt", "neue", { start: 6, end: 10 }).text).toBe(
      "Hallo neue Welt",
    );
  });

  it("appends at the end without a selection", () => {
    const result = insertAtCursor("Hallo", "Welt", null);
    expect(result).toEqual({ text: "Hallo Welt", cursor: 10 });
  });

  it("clamps a cursor behind the text end", () => {
    expect(insertAtCursor("Hallo", "Welt", { start: 99, end: 99 }).text).toBe("Hallo Welt");
  });

  it("trims the dictation and ignores an empty one", () => {
    expect(insertAtCursor("", "  Welt \n", null)).toEqual({ text: "Welt", cursor: 4 });
    expect(insertAtCursor("Hallo", "   ", { start: 2, end: 2 }).text).toBe("Hallo");
  });

  it("replaces the editor text when the setting is off", () => {
    const result = applyDictation("Hallo !", "Welt", false, { start: 6, end: 6 });
    expect(result).toEqual({ text: "Welt", cursor: 4 });
  });

  it("inserts at the cursor when the setting is on", () => {
    expect(applyDictation("Hallo !", "Welt", true, { start: 6, end: 6 }).text).toBe("Hallo Welt!");
  });

  it("adds no space after an opening mark", () => {
    expect(insertAtCursor("Hallo (", "Welt", { start: 7, end: 7 }).text).toBe("Hallo (Welt");
    expect(insertAtCursor("Er sagte „", "Hallo", null).text).toBe("Er sagte „Hallo");
  });

  it("keeps a correction baseline only when the editor holds just the dictation", () => {
    const polished = " Welt \n";
    const empty = applyDictation("", polished, true, null);
    expect(editorHoldsOnlyDictation(empty.text, polished)).toBe(true);
    const inserted = applyDictation("Hallo !", polished, true, { start: 6, end: 6 });
    expect(editorHoldsOnlyDictation(inserted.text, polished)).toBe(false);
    const replaced = applyDictation("Hallo !", polished, false, { start: 6, end: 6 });
    expect(editorHoldsOnlyDictation(replaced.text, polished)).toBe(true);
  });
});
