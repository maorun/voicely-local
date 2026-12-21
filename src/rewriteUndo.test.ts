import { describe, expect, it } from "vitest";
import { rewriteOutcome } from "./cancelDictation";
import {
  nextRewriteUndo,
  undoRestoreText,
  undoVisible,
  type RewriteUndo,
  type RewriteUndoEvent,
} from "./rewriteUndo";

/** Replays the hook: the editor text and the undo state change only through these functions. */
function editor() {
  let text = "";
  let undo: RewriteUndo | null = null;
  const send = (event: RewriteUndoEvent) => {
    undo = nextRewriteUndo(undo, event);
  };
  return {
    get text() {
      return text;
    },
    get undo() {
      return undo;
    },
    get canUndo() {
      return undoVisible(undo, text);
    },
    dictate(polished: string) {
      send({ type: "dictation" });
      text = polished;
    },
    edit(value: string) {
      send({ type: "edit" });
      text = value;
    },
    rewrite(rewritten: string, cancelled = false) {
      const source = text;
      send({ type: "rewrite-start" });
      const outcome = rewriteOutcome({ cancelled, source, rewritten });
      text = outcome.text;
      send({ type: "rewrite-end", cancelled, source, result: outcome.text });
    },
    undoClick() {
      const restored = undoRestoreText(undo, text);
      if (restored === null) return;
      text = restored;
      send({ type: "edit" });
    },
  };
}

describe("rewrite undo", () => {
  const original = "Das ist ein langer Text mit vielen Details und Beispielen.";

  it("restores the original text after a completed rewrite", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    expect(e.text).toBe("Kurz.");
    expect(e.canUndo).toBe(true);
    e.undoClick();
    expect(e.text).toBe(original);
    expect(e.canUndo).toBe(false);
  });

  it("removes the button when a new dictation starts", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    e.dictate("Neues Diktat");
    expect(e.canUndo).toBe(false);
    e.undoClick();
    expect(e.text).toBe("Neues Diktat");
  });

  it("removes the button after an edit and after the next rewrite starts", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    e.edit("Kurz. Plus");
    expect(e.canUndo).toBe(false);
    e.rewrite("Länger.");
    e.undoClick();
    expect(e.text).toBe("Kurz. Plus");
  });

  it("hides the button when the text differs from the rewritten text", () => {
    expect(undoVisible({ before: "A", after: "B" }, "B ")).toBe(false);
  });

  it("offers no undo after a cancel or an unchanged result", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.", true);
    expect(e.text).toBe(original);
    expect(e.canUndo).toBe(false);
    e.rewrite(original);
    expect(e.canUndo).toBe(false);
  });

  it("offers no undo for an empty source text", () => {
    expect(
      nextRewriteUndo(null, { type: "rewrite-end", cancelled: false, source: "  ", result: "B" }),
    ).toBeNull();
  });
});
