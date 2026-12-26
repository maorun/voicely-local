// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextSelection } from "../insertAtCursor";
import {
  EMPTY_REWRITE_UNDO,
  nextRewriteUndo,
  undoCount,
  undoRestoreText,
  undoVisible,
  type RewriteUndo,
} from "../rewriteUndo";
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
  initialUndo = EMPTY_REWRITE_UNDO,
  ready = true,
  recording = false,
  busy = false,
  rewriting = false,
  onSelection,
  onAutoPaste = () => undefined,
  onCopy = () => undefined,
  onUndoRewrite,
  onRepolish = () => undefined,
  onAddVocabularyTerm = () => undefined,
  onTranscribeWavFile,
}: {
  initialText: string;
  initialRaw?: string;
  initialUndo?: RewriteUndo;
  ready?: boolean;
  recording?: boolean;
  busy?: boolean;
  rewriting?: boolean;
  onSelection: (selection: TextSelection | null) => void;
  onAutoPaste?: () => void;
  onCopy?: () => void;
  onUndoRewrite?: () => void;
  onRepolish?: () => void;
  onAddVocabularyTerm?: (term: string) => void;
  onTranscribeWavFile?: () => Promise<void>;
}) {
  const [text, setTextState] = useState(initialText);
  const [raw, setRaw] = useState(initialRaw);
  const [undo, setUndo] = useState<RewriteUndo>(initialUndo);

  function setText(value: string) {
    setUndo((current) => nextRewriteUndo(current, { type: "edit" }));
    setTextState(value);
  }

  function handleUndoRewrite() {
    if (onUndoRewrite) {
      onUndoRewrite();
      return;
    }
    const restored = undoRestoreText(undo);
    if (restored === null) return;
    setTextState(restored);
    setUndo((current) => nextRewriteUndo(current, { type: "undo" }));
  }

  return (
    <WorkspaceView
      settings={DEFAULT_SETTINGS}
      update={() => undefined}
      ready={ready}
      status="Bereit"
      recording={recording}
      busy={busy}
      rewriting={rewriting}
      modelWarming={false}
      shortcut={false}
      raw={raw}
      setRaw={setRaw}
      text={text}
      setText={setText}
      setSelection={onSelection}
      toggleRecording={async () => undefined}
      toggleShortcut={async () => undefined}
      transcribeWavFile={onTranscribeWavFile ?? (async () => undefined)}
      retainCorrection={() => undefined}
      onAddVocabularyTerm={onAddVocabularyTerm}
      repolish={onRepolish}
      rewrite={() => undefined}
      cancelRewrite={() => undefined}
      canUndoRewrite={undoVisible(undo)}
      rewriteUndoCount={undoCount(undo)}
      rewriteUndoBefore={undoRestoreText(undo)}
      undoRewrite={handleUndoRewrite}
      autoPaste={onAutoPaste}
      copy={onCopy}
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
        initialUndo={{ stack: ["Hallo"], pending: null }}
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

describe("WorkspaceView window keyboard shortcuts", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows shortcut hints in button tooltips and triggers paste, copy, and undo", () => {
    const onAutoPaste = vi.fn();
    const onCopy = vi.fn();
    const onUndoRewrite = vi.fn();
    render(
      <EditorHarness
        initialText="Hallo Welt"
        initialUndo={{ stack: ["Hallo"], pending: null }}
        onSelection={() => undefined}
        onAutoPaste={onAutoPaste}
        onCopy={onCopy}
        onUndoRewrite={onUndoRewrite}
      />,
    );

    expect(
      screen.getByRole("button", { name: "In aktive App einfügen" }).getAttribute("title"),
    ).toContain("⌘↩");
    expect(screen.getByRole("button", { name: "Kopieren ↗" }).getAttribute("title")).toContain(
      "⇧⌘C",
    );
    expect(screen.getByRole("button", { name: "Rückgängig" }).getAttribute("title")).toContain(
      "⇧⌘Z",
    );

    const pasteEvent = new KeyboardEvent("keydown", {
      key: "Enter",
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(pasteEvent);
    expect(onAutoPaste).toHaveBeenCalledTimes(1);
    expect(pasteEvent.defaultPrevented).toBe(true);

    const copyEvent = new KeyboardEvent("keydown", {
      key: "C",
      metaKey: true,
      shiftKey: true,
      cancelable: true,
    });
    window.dispatchEvent(copyEvent);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(copyEvent.defaultPrevented).toBe(true);

    const undoEvent = new KeyboardEvent("keydown", {
      key: "Z",
      metaKey: true,
      shiftKey: true,
      cancelable: true,
    });
    window.dispatchEvent(undoEvent);
    expect(onUndoRewrite).toHaveBeenCalledTimes(1);
    expect(undoEvent.defaultPrevented).toBe(true);
  });

  it("ignores shortcuts when empty, busy, or undo is unavailable", () => {
    const onAutoPaste = vi.fn();
    const onCopy = vi.fn();
    const onUndoRewrite = vi.fn();
    render(
      <EditorHarness
        initialText=""
        onSelection={() => undefined}
        onAutoPaste={onAutoPaste}
        onCopy={onCopy}
        onUndoRewrite={onUndoRewrite}
      />,
    );

    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    fireEvent.keyDown(window, { key: "c", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    expect(onAutoPaste).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    expect(onUndoRewrite).not.toHaveBeenCalled();

    cleanup();

    render(
      <EditorHarness
        initialText="Hallo Welt"
        initialUndo={{ stack: ["Hallo"], pending: null }}
        busy={true}
        rewriting={true}
        onSelection={() => undefined}
        onAutoPaste={onAutoPaste}
        onCopy={onCopy}
        onUndoRewrite={onUndoRewrite}
      />,
    );

    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    expect(onAutoPaste).not.toHaveBeenCalled();
    expect(onUndoRewrite).not.toHaveBeenCalled();
  });

  it("shows the step count on Rückgängig when multiple rewrite undo steps are available", () => {
    const onUndoRewrite = vi.fn();
    render(
      <EditorHarness
        initialText="Schritt 2"
        initialUndo={{ stack: ["Original", "Schritt 1"], pending: null }}
        onSelection={() => undefined}
        onUndoRewrite={onUndoRewrite}
      />,
    );

    const undoButton = screen.getByRole("button", { name: "Rückgängig (2)" });
    fireEvent.click(undoButton);
    expect(onUndoRewrite).toHaveBeenCalledTimes(1);
  });
});

describe("WorkspaceView WAV file transcription", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders WAV-Datei transkribieren and invokes transcribeWavFile on click", () => {
    const onTranscribeWavFile = vi.fn(async () => undefined);
    render(
      <EditorHarness
        initialText=""
        onSelection={() => undefined}
        onTranscribeWavFile={onTranscribeWavFile}
      />,
    );

    const button = screen.getByRole("button", {
      name: "WAV-Datei transkribieren",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    expect(onTranscribeWavFile).toHaveBeenCalledTimes(1);
  });

  it("disables WAV-Datei transkribieren while busy, recording, or not ready", () => {
    render(<EditorHarness initialText="" busy={true} onSelection={() => undefined} />);
    expect(
      (screen.getByRole("button", { name: "WAV-Datei transkribieren" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    cleanup();

    render(<EditorHarness initialText="" recording={true} onSelection={() => undefined} />);
    expect(
      (screen.getByRole("button", { name: "WAV-Datei transkribieren" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    cleanup();

    render(<EditorHarness initialText="" ready={false} onSelection={() => undefined} />);
    expect(
      (screen.getByRole("button", { name: "WAV-Datei transkribieren" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("WorkspaceView repolish button", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides Neu aufbereiten when raw is empty or whitespace-only", () => {
    render(<EditorHarness initialText="Hallo Welt." initialRaw="" onSelection={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Neu aufbereiten" })).toBeNull();

    cleanup();

    render(
      <EditorHarness
        initialText="Hallo Welt."
        initialRaw={"   \n  "}
        onSelection={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "Neu aufbereiten" })).toBeNull();
  });

  it("disables Neu aufbereiten while busy", () => {
    const onRepolish = vi.fn();
    render(
      <EditorHarness
        initialText="Hallo Welt."
        initialRaw="hi danke dir"
        busy={true}
        onSelection={() => undefined}
        onRepolish={onRepolish}
      />,
    );

    const button = screen.getByRole("button", { name: "Neu aufbereiten" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onRepolish).not.toHaveBeenCalled();
  });

  it("invokes repolish on click when raw is present and not busy", () => {
    const onRepolish = vi.fn();
    render(
      <EditorHarness
        initialText="Hi, danke dir."
        initialRaw="hi danke dir"
        onSelection={() => undefined}
        onRepolish={onRepolish}
      />,
    );

    const button = screen.getByRole("button", { name: "Neu aufbereiten" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onRepolish).toHaveBeenCalledTimes(1);
  });
});

describe("WorkspaceView add-to-vocabulary button", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides + Vokabular when nothing is selected or the selection is collapsed", () => {
    render(<EditorHarness initialText="Hallo Tauri Welt" onSelection={() => undefined} />);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();

    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.focus(editor);
    editor.setSelectionRange(6, 6);
    fireEvent.select(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();
  });

  it("hides + Vokabular for whitespace-only, punctuation-only, or > 64 char selections", () => {
    const longWord = "a".repeat(65);
    render(<EditorHarness initialText={`   ... ${longWord}`} onSelection={() => undefined} />);
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.focus(editor);

    editor.setSelectionRange(0, 3);
    fireEvent.select(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();

    editor.setSelectionRange(3, 6);
    fireEvent.select(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();

    editor.setSelectionRange(7, 7 + longWord.length);
    fireEvent.select(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();
  });

  it("shows + Vokabular for a valid selection and calls onAddVocabularyTerm on click", () => {
    const onAddVocabularyTerm = vi.fn();
    render(
      <EditorHarness
        initialText="Hallo Tauri Welt"
        onSelection={() => undefined}
        onAddVocabularyTerm={onAddVocabularyTerm}
      />,
    );
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.focus(editor);

    editor.setSelectionRange(6, 11);
    fireEvent.select(editor);

    const button = screen.getByRole("button", { name: "+ Vokabular" });
    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    fireEvent.mouseUp(button);

    fireEvent.click(button);
    expect(onAddVocabularyTerm).toHaveBeenCalledTimes(1);
    expect(onAddVocabularyTerm).toHaveBeenCalledWith("Tauri");
  });

  it("hides + Vokabular when the editor blurs", () => {
    render(<EditorHarness initialText="Hallo Tauri Welt" onSelection={() => undefined} />);
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.focus(editor);

    editor.setSelectionRange(6, 11);
    fireEvent.select(editor);
    expect(screen.getByRole("button", { name: "+ Vokabular" })).toBeTruthy();

    fireEvent.blur(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();
  });

  it("hides + Vokabular when the selection collapses", () => {
    render(<EditorHarness initialText="Hallo Tauri Welt" onSelection={() => undefined} />);
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.focus(editor);

    editor.setSelectionRange(0, 5);
    fireEvent.select(editor);
    expect(screen.getByRole("button", { name: "+ Vokabular" })).toBeTruthy();

    editor.setSelectionRange(5, 5);
    fireEvent.select(editor);
    expect(screen.queryByRole("button", { name: "+ Vokabular" })).toBeNull();
  });
});

describe("WorkspaceView rewrite word diff", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides the diff toggle when rewrite undo is inactive or while rewriting", () => {
    render(<EditorHarness initialText="Hallo Welt" onSelection={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Änderungen/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();

    cleanup();

    render(
      <EditorHarness
        initialText="Hallo Welt"
        initialUndo={{ stack: ["Hallo alte Welt"], pending: null }}
        rewriting={true}
        onSelection={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: /Änderungen/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();
  });

  it("toggles a read-only word diff with added, removed, and unchanged tokens", () => {
    render(
      <EditorHarness
        initialText="Wir treffen uns um 15 Uhr lokal."
        initialUndo={{ stack: ["Wir treffen uns um 14 Uhr."], pending: null }}
        onSelection={() => undefined}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Änderungen anzeigen" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.textContent).toBe("Änderungen ausblenden");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const region = screen.getByRole("region", { name: "Änderungen der Umformulierung" });
    const removed = Array.from(region.querySelectorAll(".diff-removed")).map(
      (node) => node.textContent,
    );
    const added = Array.from(region.querySelectorAll(".diff-added")).map(
      (node) => node.textContent,
    );
    const equal = Array.from(region.querySelectorAll(".diff-equal")).map(
      (node) => node.textContent,
    );
    expect(removed).toEqual(["14", "Uhr."]);
    expect(added).toEqual(["15", "Uhr", "lokal."]);
    expect(equal).toEqual(["Wir", "treffen", "uns", "um"]);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);

    fireEvent.click(toggle);

    expect(toggle.textContent).toBe("Änderungen anzeigen");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();
  });

  it("collapses and hides the diff panel when cleared, undone, or when rewriting starts", () => {
    const { rerender } = render(
      <EditorHarness
        initialText="Neu formuliert"
        initialUndo={{ stack: ["Alt formuliert"], pending: null }}
        onSelection={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Änderungen anzeigen" }));
    expect(screen.getByRole("region", { name: "Änderungen der Umformulierung" })).toBeTruthy();

    // Starting a new rewrite hides and collapses the diff panel.
    rerender(
      <EditorHarness
        initialText="Neu formuliert"
        initialUndo={{ stack: ["Alt formuliert"], pending: null }}
        rewriting={true}
        onSelection={() => undefined}
      />,
    );
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();

    // Returning from rewriting keeps the panel collapsed until toggled again.
    rerender(
      <EditorHarness
        initialText="Neu formuliert"
        initialUndo={{ stack: ["Alt formuliert"], pending: null }}
        rewriting={false}
        onSelection={() => undefined}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Änderungen anzeigen" }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();

    // Clicking Rückgängig restores the text and hides the diff panel.
    fireEvent.click(screen.getByRole("button", { name: "Änderungen anzeigen" }));
    expect(screen.getByRole("region", { name: "Änderungen der Umformulierung" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(screen.queryByRole("button", { name: /Änderungen/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();

    cleanup();

    // Clicking Leeren clears the editor and hides the diff panel.
    render(
      <EditorHarness
        initialText="Neu formuliert"
        initialUndo={{ stack: ["Alt formuliert"], pending: null }}
        onSelection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Änderungen anzeigen" }));
    expect(screen.getByRole("region", { name: "Änderungen der Umformulierung" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Leeren" }));
    expect(screen.queryByRole("button", { name: /Änderungen/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderungen der Umformulierung" })).toBeNull();
  });
});
