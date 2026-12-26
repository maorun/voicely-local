import { describe, expect, it } from "vitest";
import { rewriteOutcome } from "./cancelDictation";
import {
  EMPTY_REWRITE_UNDO,
  MAX_REWRITE_UNDO_STEPS,
  nextRewriteUndo,
  undoCount,
  undoRestoreText,
  undoVisible,
  type RewriteUndo,
  type RewriteUndoEvent,
} from "./rewriteUndo";

/** Replays the hook: the editor text and the undo state change only through these functions. */
function editor() {
  let text = "";
  let undo: RewriteUndo = EMPTY_REWRITE_UNDO;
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
      return undoVisible(undo);
    },
    get steps() {
      return undoCount(undo);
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
      send({ type: "start", source });
      const outcome = rewriteOutcome({ cancelled, source, rewritten });
      text = outcome.text;
      if (cancelled) {
        send({ type: "fail" });
      } else {
        send({ type: "complete", result: outcome.text });
      }
    },
    failRewrite(error = "Model error") {
      const source = text;
      send({ type: "start", source });
      const outcome = rewriteOutcome({ cancelled: false, source, error });
      text = outcome.text;
      send({ type: "fail" });
    },
    undoClick() {
      const restored = undoRestoreText(undo);
      if (restored === null) return;
      text = restored;
      send({ type: "undo" });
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
    expect(e.steps).toBe(1);
    e.undoClick();
    expect(e.text).toBe(original);
    expect(e.canUndo).toBe(false);
    expect(e.steps).toBe(0);
  });

  it("undoes 3 sequential rewrites in reverse order", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Schritt 1");
    e.rewrite("Schritt 2");
    e.rewrite("Schritt 3");

    expect(e.text).toBe("Schritt 3");
    expect(e.steps).toBe(3);

    e.undoClick();
    expect(e.text).toBe("Schritt 2");
    expect(e.steps).toBe(2);
    expect(e.canUndo).toBe(true);

    e.undoClick();
    expect(e.text).toBe("Schritt 1");
    expect(e.steps).toBe(1);
    expect(e.canUndo).toBe(true);

    e.undoClick();
    expect(e.text).toBe(original);
    expect(e.steps).toBe(0);
    expect(e.canUndo).toBe(false);
  });

  it("caps the undo stack at 5 steps and drops the oldest entry", () => {
    const e = editor();
    e.dictate("V0");
    for (let i = 1; i <= 7; i += 1) {
      e.rewrite(`V${i}`);
    }

    expect(e.text).toBe("V7");
    expect(e.steps).toBe(MAX_REWRITE_UNDO_STEPS);
    expect(MAX_REWRITE_UNDO_STEPS).toBe(5);
    expect(e.undo.stack).toEqual(["V2", "V3", "V4", "V5", "V6"]);

    const restored: string[] = [];
    while (e.canUndo) {
      e.undoClick();
      restored.push(e.text);
    }
    expect(restored).toEqual(["V6", "V5", "V4", "V3", "V2"]);
    expect(e.canUndo).toBe(false);
  });

  it("preserves prior undo steps when a subsequent rewrite fails, cancels, or is unchanged", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    e.rewrite("Professionell.");
    expect(e.steps).toBe(2);

    e.failRewrite("Worker timeout");
    expect(e.text).toBe("Professionell.");
    expect(e.steps).toBe(2);

    e.rewrite("Verworfen.", true);
    expect(e.text).toBe("Professionell.");
    expect(e.steps).toBe(2);

    e.rewrite("Professionell.");
    expect(e.text).toBe("Professionell.");
    expect(e.steps).toBe(2);

    e.undoClick();
    expect(e.text).toBe("Kurz.");
    e.undoClick();
    expect(e.text).toBe(original);
    expect(e.canUndo).toBe(false);
  });

  it("hides undo while a rewrite is in flight", () => {
    const afterFirst = nextRewriteUndo(
      nextRewriteUndo(EMPTY_REWRITE_UNDO, { type: "start", source: "A" }),
      { type: "complete", result: "B" },
    );
    const inFlight = nextRewriteUndo(afterFirst, { type: "start", source: "B" });
    expect(undoVisible(inFlight)).toBe(false);
    expect(undoCount(inFlight)).toBe(0);
    expect(undoRestoreText(inFlight)).toBeNull();
    expect(nextRewriteUndo(inFlight, { type: "undo" })).toBe(inFlight);

    const afterFail = nextRewriteUndo(inFlight, { type: "fail" });
    expect(undoVisible(afterFail)).toBe(true);
    expect(undoCount(afterFail)).toBe(1);
    expect(undoRestoreText(afterFail)).toBe("A");
  });

  it("clears the stack when a new dictation starts", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    e.rewrite("Professionell.");
    expect(e.steps).toBe(2);

    e.dictate("Neues Diktat");
    expect(e.canUndo).toBe(false);
    expect(e.steps).toBe(0);
    e.undoClick();
    expect(e.text).toBe("Neues Diktat");
  });

  it("clears the stack after a manual edit and starts fresh on the next rewrite", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.");
    e.rewrite("Professionell.");
    e.edit("Professionell. Plus");
    expect(e.canUndo).toBe(false);
    expect(e.steps).toBe(0);

    e.rewrite("Länger.");
    expect(e.steps).toBe(1);
    e.undoClick();
    expect(e.text).toBe("Professionell. Plus");
    expect(e.canUndo).toBe(false);
  });

  it("offers no undo after a cancel or an unchanged result from an empty stack", () => {
    const e = editor();
    e.dictate(original);
    e.rewrite("Kurz.", true);
    expect(e.text).toBe(original);
    expect(e.canUndo).toBe(false);
    e.rewrite(original);
    expect(e.canUndo).toBe(false);
  });

  it("offers no undo for an empty source text", () => {
    const started = nextRewriteUndo(EMPTY_REWRITE_UNDO, { type: "start", source: "  " });
    const completed = nextRewriteUndo(started, { type: "complete", result: "B" });
    expect(completed).toEqual(EMPTY_REWRITE_UNDO);
    expect(undoVisible(completed)).toBe(false);
  });
});
