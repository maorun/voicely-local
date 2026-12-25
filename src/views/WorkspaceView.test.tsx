// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextSelection } from "../insertAtCursor";
import { nextRewriteUndo, undoVisible, type RewriteUndo } from "../rewriteUndo";
import { DEFAULT_SETTINGS } from "../settings";
import WorkspaceView, { formatEditorCounts } from "./WorkspaceView";

describe("formatEditorCounts", () => {
  it("shows the empty-state label when there is no text", () => {
    expect(formatEditorCounts("")).toBe("Keine Aufnahme");
  });

  it("uses singular for one word and includes the character count", () => {
    expect(formatEditorCounts("Hallo")).toBe("1 Wort · 5 Zeichen");
  });

  it("shows both word and character counts for multiple words", () => {
    expect(formatEditorCounts("Hallo Welt")).toBe("2 Wörter · 10 Zeichen");
  });

  it("counts zero words for whitespace-only text while keeping the character count", () => {
    expect(formatEditorCounts("   ")).toBe("0 Wörter · 3 Zeichen");
  });
});

function EditorHarness({
  initialText,
  initialRaw = "",
  initialUndo = null,
  busy = false,
  onSelection,
}: {
  initialText: string;
  initialRaw?: string;
  initialUndo?: RewriteUndo | null;
  busy?: boolean;
  onSelection: (selection: TextSelection | null) => void;
}) {
  const [text, setTextState] = useState(initialText);
  const [raw, setRaw] = useState(initialRaw);
  const [undo, setUndo] = useState<RewriteUndo | null>(initialUndo);

  function setText(value: string) {
    setUndo((current) => nextRewriteUndo(current, { type: "edit" }));
    setTextState(value);
  }

  return (
    <WorkspaceView
      settings={DEFAULT_SETTINGS}
      update={() => undefined}
      ready={true}
      status="Bereit"
      recording={false}
      busy={busy}
      rewriting={false}
      modelWarming={false}
      shortcut={false}
      raw={raw}
      setRaw={setRaw}
      text={text}
      setText={setText}
      setSelection={onSelection}
      toggleRecording={async () => undefined}
      toggleShortcut={async () => undefined}
      retainCorrection={() => undefined}
      rewrite={() => undefined}
      cancelRewrite={() => undefined}
      canUndoRewrite={undoVisible(undo, text)}
      undoRewrite={() => undefined}
      autoPaste={() => undefined}
      copy={() => undefined}
    />
  );
}

describe("WorkspaceView editor footer", () => {
  afterEach(() => {
    cleanup();
  });

  it("clears text, resets selection, disables Leeren and hides Rückgängig on click", () => {
    const onSelection = vi.fn();
    render(
      <EditorHarness
        initialText="Hallo Welt"
        initialUndo={{ before: "Hallo", after: "Hallo Welt" }}
        onSelection={onSelection}
      />,
    );

    expect(screen.getByText("2 Wörter · 10 Zeichen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeTruthy();

    const clearButton = screen.getByRole("button", { name: "Leeren" }) as HTMLButtonElement;
    expect(clearButton.disabled).toBe(false);

    fireEvent.click(clearButton);

    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(editor.value).toBe("");
    expect(onSelection).toHaveBeenCalledWith(null);
    expect(clearButton.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
    expect(screen.getByText("Keine Aufnahme")).toBeTruthy();
  });

  it("disables Leeren when the editor is empty", () => {
    render(<EditorHarness initialText="" onSelection={() => undefined} />);
    const clearButton = screen.getByRole("button", { name: "Leeren" }) as HTMLButtonElement;
    expect(clearButton.disabled).toBe(true);
  });

  it("disables Leeren while busy", () => {
    render(<EditorHarness initialText="Hallo Welt" busy={true} onSelection={() => undefined} />);
    const clearButton = screen.getByRole("button", { name: "Leeren" }) as HTMLButtonElement;
    expect(clearButton.disabled).toBe(true);
  });
});

describe("WorkspaceView raw transcript toggle", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides the toggle when raw is empty or whitespace-only", () => {
    render(<EditorHarness initialText="Hallo Welt" initialRaw="" onSelection={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Roh-Transkript/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Roh-Transkript" })).toBeNull();

    cleanup();

    render(
      <EditorHarness
        initialText="Hallo Welt"
        initialRaw={"   \n  "}
        onSelection={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: /Roh-Transkript/ })).toBeNull();
  });

  it("toggles the read-only raw transcript below the editor when raw is non-empty", () => {
    render(
      <EditorHarness
        initialText="Hallo Welt."
        initialRaw="ähm hallo welt"
        onSelection={() => undefined}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Roh-Transkript anzeigen" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Roh-Transkript" })).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.textContent).toBe("Roh-Transkript ausblenden");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const region = screen.getByRole("region", { name: "Roh-Transkript" });
    expect(region.textContent).toContain("ähm hallo welt");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);

    fireEvent.click(toggle);

    expect(toggle.textContent).toBe("Roh-Transkript anzeigen");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Roh-Transkript" })).toBeNull();
  });

  it("clears and hides the raw transcript when clicking Leeren", () => {
    render(
      <EditorHarness
        initialText="Hallo Welt."
        initialRaw="ähm hallo welt"
        onSelection={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Roh-Transkript anzeigen" }));
    expect(screen.getByRole("region", { name: "Roh-Transkript" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Leeren" }));
    expect(screen.queryByRole("button", { name: /Roh-Transkript/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Roh-Transkript" })).toBeNull();
  });
});
