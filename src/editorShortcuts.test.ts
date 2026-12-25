import { describe, expect, it } from "vitest";
import {
  matchEditorShortcut,
  type EditorShortcutEvent,
  type EditorShortcutState,
} from "./editorShortcuts";

const READY_STATE: EditorShortcutState = {
  hasText: true,
  busy: false,
  rewriting: false,
  canUndoRewrite: true,
};

function keyEvent(overrides: Partial<EditorShortcutEvent>): EditorShortcutEvent {
  return {
    key: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    isComposing: false,
    target: null,
    ...overrides,
  };
}

describe("matchEditorShortcut", () => {
  it("maps Command+Return to paste when text is present and editor is not busy", () => {
    expect(matchEditorShortcut(keyEvent({ metaKey: true, key: "Enter" }), READY_STATE)).toBe(
      "paste",
    );
  });

  it("ignores Command+Return when empty, busy, or combined with extra modifiers", () => {
    const cmdEnter = keyEvent({ metaKey: true, key: "Enter" });
    expect(matchEditorShortcut(cmdEnter, { ...READY_STATE, hasText: false })).toBeNull();
    expect(matchEditorShortcut(cmdEnter, { ...READY_STATE, busy: true })).toBeNull();
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "Enter" }), READY_STATE),
    ).toBeNull();
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, ctrlKey: true, key: "Enter" }), READY_STATE),
    ).toBeNull();
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, altKey: true, key: "Enter" }), READY_STATE),
    ).toBeNull();
  });

  it("maps Command+Shift+C (upper or lower case) to copy when text is present", () => {
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "c" }), READY_STATE),
    ).toBe("copy");
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "C" }), READY_STATE),
    ).toBe("copy");
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "c" }), {
        ...READY_STATE,
        busy: true,
      }),
    ).toBe("copy");
  });

  it("ignores Command+Shift+C when empty and leaves plain Command+C untouched", () => {
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "c" }), {
        ...READY_STATE,
        hasText: false,
      }),
    ).toBeNull();
    expect(matchEditorShortcut(keyEvent({ metaKey: true, key: "c" }), READY_STATE)).toBeNull();
  });

  it("maps Command+Shift+Z to undo when undo is available and not rewriting", () => {
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "z" }), READY_STATE),
    ).toBe("undo");
    expect(
      matchEditorShortcut(keyEvent({ metaKey: true, shiftKey: true, key: "Z" }), READY_STATE),
    ).toBe("undo");
  });

  it("ignores Command+Shift+Z when undo is unavailable, while rewriting, or without Shift", () => {
    const cmdShiftZ = keyEvent({ metaKey: true, shiftKey: true, key: "z" });
    expect(matchEditorShortcut(cmdShiftZ, { ...READY_STATE, canUndoRewrite: false })).toBeNull();
    expect(matchEditorShortcut(cmdShiftZ, { ...READY_STATE, rewriting: true })).toBeNull();
    expect(matchEditorShortcut(keyEvent({ metaKey: true, key: "z" }), READY_STATE)).toBeNull();
  });

  it("ignores prevented, composed, input, and shortcut-recorder events", () => {
    expect(
      matchEditorShortcut(
        keyEvent({ metaKey: true, key: "Enter", defaultPrevented: true }),
        READY_STATE,
      ),
    ).toBeNull();
    expect(
      matchEditorShortcut(
        keyEvent({ metaKey: true, key: "Enter", isComposing: true }),
        READY_STATE,
      ),
    ).toBeNull();
    expect(
      matchEditorShortcut(
        keyEvent({ metaKey: true, key: "Enter", target: { tagName: "INPUT" } }),
        READY_STATE,
      ),
    ).toBeNull();
    expect(
      matchEditorShortcut(
        keyEvent({
          metaKey: true,
          shiftKey: true,
          key: "c",
          target: {
            tagName: "BUTTON",
            classList: { contains: (token) => token === "shortcut-recorder" },
          },
        }),
        READY_STATE,
      ),
    ).toBeNull();
    expect(
      matchEditorShortcut(
        keyEvent({
          metaKey: true,
          shiftKey: true,
          key: "z",
          target: {
            tagName: "SPAN",
            closest: (selector) => (selector === ".shortcut-recorder" ? {} : null),
          },
        }),
        READY_STATE,
      ),
    ).toBeNull();
  });

  it("allows shortcuts while focus is inside the editor textarea", () => {
    expect(
      matchEditorShortcut(
        keyEvent({ metaKey: true, key: "Enter", target: { tagName: "TEXTAREA" } }),
        READY_STATE,
      ),
    ).toBe("paste");
  });
});
