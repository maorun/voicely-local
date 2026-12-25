export type EditorShortcutAction = "paste" | "copy" | "undo";

export type EditorShortcutTarget = {
  tagName?: string;
  classList?: { contains: (token: string) => boolean };
  closest?: (selector: string) => unknown;
};

export type EditorShortcutEvent = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target?: EventTarget | EditorShortcutTarget | null;
};

export type EditorShortcutState = {
  hasText: boolean;
  busy: boolean;
  rewriting: boolean;
  canUndoRewrite: boolean;
};

function isIgnoredTarget(target: EditorShortcutEvent["target"]): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as EditorShortcutTarget;
  if (typeof element.tagName === "string" && element.tagName.toUpperCase() === "INPUT") {
    return true;
  }
  if (element.classList?.contains("shortcut-recorder")) {
    return true;
  }
  if (typeof element.closest === "function" && element.closest(".shortcut-recorder")) {
    return true;
  }
  return false;
}

/**
 * Maps a window keydown event to a main-editor action when the editor state allows it.
 * Ignores prevented or composed events as well as input and shortcut-recorder targets.
 */
export function matchEditorShortcut(
  event: EditorShortcutEvent,
  state: EditorShortcutState,
): EditorShortcutAction | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (isIgnoredTarget(event.target)) return null;
  if (!event.metaKey || event.ctrlKey || event.altKey) return null;

  if (!event.shiftKey && event.key === "Enter") {
    return state.hasText && !state.busy ? "paste" : null;
  }

  if (event.shiftKey) {
    const key = event.key.toLowerCase();
    if (key === "c") {
      return state.hasText ? "copy" : null;
    }
    if (key === "z") {
      return state.canUndoRewrite && !state.rewriting ? "undo" : null;
    }
  }

  return null;
}
