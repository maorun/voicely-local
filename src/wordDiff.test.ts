import { describe, expect, it } from "vitest";
import { diffWords, MAX_DIFF_CELLS, type DiffToken } from "./wordDiff";

describe("diffWords", () => {
  it("returns an empty array for empty or whitespace-only inputs", () => {
    expect(diffWords("", "")).toEqual([]);
    expect(diffWords("   \n\t ", "   ")).toEqual([]);
  });

  it("marks all words as added when before is empty", () => {
    expect(diffWords("", "Hallo Voicely")).toEqual<DiffToken[]>([
      { kind: "added", text: "Hallo" },
      { kind: "added", text: "Voicely" },
    ]);
  });

  it("marks all words as removed when after is empty", () => {
    expect(diffWords("Hallo Voicely", "")).toEqual<DiffToken[]>([
      { kind: "removed", text: "Hallo" },
      { kind: "removed", text: "Voicely" },
    ]);
  });

  it("returns all equal tokens for identical texts with normalized whitespace", () => {
    expect(diffWords("Hallo   Welt\nheute", "Hallo Welt heute")).toEqual<DiffToken[]>([
      { kind: "equal", text: "Hallo" },
      { kind: "equal", text: "Welt" },
      { kind: "equal", text: "heute" },
    ]);
  });

  it("detects word substitutions, insertions and deletions", () => {
    expect(diffWords("Wir nutzen Voice lee lokal.", "Wir nutzen Voicely sehr lokal.")).toEqual<
      DiffToken[]
    >([
      { kind: "equal", text: "Wir" },
      { kind: "equal", text: "nutzen" },
      { kind: "removed", text: "Voice" },
      { kind: "removed", text: "lee" },
      { kind: "added", text: "Voicely" },
      { kind: "added", text: "sehr" },
      { kind: "equal", text: "lokal." },
    ]);
  });

  it("preserves case differences and punctuation on tokens", () => {
    expect(diffWords("typescript ist toll", "TypeScript ist toll!")).toEqual<DiffToken[]>([
      { kind: "removed", text: "typescript" },
      { kind: "added", text: "TypeScript" },
      { kind: "equal", text: "ist" },
      { kind: "removed", text: "toll" },
      { kind: "added", text: "toll!" },
    ]);
  });

  it("handles insertions at the start, middle and end", () => {
    expect(diffWords("B D", "A B C D E")).toEqual<DiffToken[]>([
      { kind: "added", text: "A" },
      { kind: "equal", text: "B" },
      { kind: "added", text: "C" },
      { kind: "equal", text: "D" },
      { kind: "added", text: "E" },
    ]);
  });

  it("degrades gracefully when the middle exceeds MAX_DIFF_CELLS", () => {
    const count = Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 10;
    const before = ["start", ...Array.from({ length: count }, (_, i) => `old${i}`), "end"].join(
      " ",
    );
    const after = ["start", ...Array.from({ length: count }, (_, i) => `new${i}`), "end"].join(" ");

    const tokens = diffWords(before, after);
    expect(tokens[0]).toEqual({ kind: "equal", text: "start" });
    expect(tokens[tokens.length - 1]).toEqual({ kind: "equal", text: "end" });
    expect(tokens.filter((t) => t.kind === "removed")).toHaveLength(count);
    expect(tokens.filter((t) => t.kind === "added")).toHaveLength(count);
  });
});
