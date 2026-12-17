import { describe, expect, it, vi } from "vitest";
import {
  acceleratorFromKeyboardEvent,
  applyImportedShortcut,
  canonicalShortcut,
  isWellFormedShortcut,
  replaceGlobalShortcut,
  routeShortcutEvent,
  ShortcutRegistration,
  type GlobalShortcutApi,
  type ShortcutHandler,
} from "./shortcuts";

function createApi(initial: string[] = [], rejected: string[] = []) {
  const active = new Map<string, ShortcutHandler>();
  for (const shortcut of initial) active.set(shortcut, () => undefined);

  const api: GlobalShortcutApi = {
    isRegistered: vi.fn(async (shortcut) => active.has(shortcut)),
    register: vi.fn(async (shortcut, handler) => {
      if (rejected.includes(shortcut) || active.has(shortcut)) throw new Error("nicht verfügbar");
      active.set(shortcut, handler);
    }),
    unregister: vi.fn(async (shortcut) => {
      active.delete(shortcut);
    }),
  };

  return { active, api };
}

describe("replaceGlobalShortcut", () => {
  it("aktiviert den neuen Shortcut unmittelbar und entfernt den alten", async () => {
    const { active, api } = createApi(["CommandOrControl+Shift+Space"]);
    const handler = vi.fn();

    await replaceGlobalShortcut(
      "CommandOrControl+Shift+Space",
      "CommandOrControl+Alt+Space",
      handler,
      api,
    );

    expect(active.has("CommandOrControl+Shift+Space")).toBe(false);
    expect(active.get("CommandOrControl+Alt+Space")).toBe(handler);
  });

  it("stellt den alten Shortcut wieder her, wenn der neue nicht registriert werden kann", async () => {
    const previous = "CommandOrControl+Shift+Space";
    const next = "CommandOrControl+Alt+Space";
    const { active, api } = createApi([previous], [next]);
    const handler = vi.fn();

    await expect(replaceGlobalShortcut(previous, next, handler, api)).rejects.toThrow(
      "nicht verfügbar",
    );

    expect(active.get(previous)).toBe(handler);
    expect(active.has(next)).toBe(false);
  });

  it("serialisiert StrictMode-Setup, Cleanup und erneutes Setup", async () => {
    const shortcut = "CommandOrControl+Shift+Space";
    const { active, api } = createApi();
    const registration = new ShortcutRegistration(api);
    const staleHandler = vi.fn();
    const currentHandler = vi.fn();

    const firstSetup = registration.set(shortcut, staleHandler);
    const staleCleanup = registration.clear();
    const currentSetup = registration.set(shortcut, currentHandler);
    await Promise.all([firstSetup, staleCleanup, currentSetup]);

    expect(active.get(shortcut)).toBe(currentHandler);
    expect(registration.active).toBe(shortcut);
    expect(api.register).toHaveBeenCalledTimes(2);
    expect(api.unregister).toHaveBeenCalledTimes(1);
  });

  it("unterscheidet Control und Command bei der Tastenerfassung", () => {
    const key = { key: "d", code: "KeyD", altKey: false, shiftKey: true };
    expect(acceleratorFromKeyboardEvent({ ...key, metaKey: false, ctrlKey: true })).toBe(
      "Control+Shift+D",
    );
    expect(acceleratorFromKeyboardEvent({ ...key, metaKey: true, ctrlKey: false })).toBe(
      "Command+Shift+D",
    );
    expect(acceleratorFromKeyboardEvent({ ...key, metaKey: true, ctrlKey: true })).toBe(
      "Command+Control+Shift+D",
    );
  });

  it("gibt null zurück bei Modifikatoren und ungültigen Edge-Case-Eingaben", () => {
    expect(
      acceleratorFromKeyboardEvent({
        key: "Shift",
        code: "ShiftLeft",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBeNull();
    expect(
      acceleratorFromKeyboardEvent({
        key: "ControlLeft",
        code: "ControlLeft",
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(
      acceleratorFromKeyboardEvent({
        key: "Unidentified",
        code: "",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(
      acceleratorFromKeyboardEvent({
        key: "",
        code: "",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(
      acceleratorFromKeyboardEvent({
        key: "Meta",
        code: "MetaLeft",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
  });

  it("ordnet native macOS-Shortcut-Namen den gespeicherten Acceleratoren zu", () => {
    expect(canonicalShortcut("CommandOrControl+Shift+D")).toBe(
      canonicalShortcut("shift+super+KeyD"),
    );
    expect(canonicalShortcut("CommandOrControl+Alt+S")).toBe(canonicalShortcut("alt+super+KeyS"));
    expect(canonicalShortcut("CommandOrControl+Shift+D")).not.toBe(
      canonicalShortcut("alt+super+KeyS"),
    );
  });
});

describe("routeShortcutEvent", () => {
  it("routes an event to the matching shortcut", () => {
    expect(routeShortcutEvent("Alt+Space", "Alt+Space", "Control+Shift+K")).toBe("dictation");
    expect(routeShortcutEvent("Control+Shift+K", "Alt+Space", "Control+Shift+K")).toBe("command");
  });

  it("matches native and persisted accelerator forms", () => {
    expect(routeShortcutEvent("alt+space", "Option+Space", null)).toBe("dictation");
    expect(routeShortcutEvent("super+shift+keyk", null, "Command+Shift+K")).toBe("command");
  });

  it("gives the dictation shortcut priority when both shortcuts are equal", () => {
    expect(routeShortcutEvent("Alt+Space", "Alt+Space", "Option+Space")).toBe("dictation");
  });

  it("ignores an event without an active matching shortcut", () => {
    expect(routeShortcutEvent("Alt+Space", null, null)).toBeNull();
    expect(routeShortcutEvent("Alt+X", "Alt+Space", "Control+Shift+K")).toBeNull();
  });
});

describe("applyImportedShortcut", () => {
  const handler = vi.fn();

  it("stores the imported value without a registration when no shortcut is active", async () => {
    const { api } = createApi();
    const registration = new ShortcutRegistration(api);
    const result = await applyImportedShortcut(registration, "Control+Alt+K", "Old", handler);
    expect(result).toEqual({ shortcut: "Control+Alt+K", error: null });
    expect(api.register).not.toHaveBeenCalled();
  });

  it("registers the imported shortcut and replaces the active one", async () => {
    const { active, api } = createApi();
    const registration = new ShortcutRegistration(api);
    await registration.set("Control+Alt+A", handler);
    const result = await applyImportedShortcut(
      registration,
      "Control+Alt+K",
      "Control+Alt+A",
      handler,
    );
    expect(result).toEqual({ shortcut: "Control+Alt+K", error: null });
    expect([...active.keys()]).toEqual(["Control+Alt+K"]);
  });

  it("keeps the active shortcut and reports an error when the accelerator is unavailable", async () => {
    const { active, api } = createApi([], ["Control+Alt+K"]);
    const registration = new ShortcutRegistration(api);
    await registration.set("Control+Alt+A", handler);
    const result = await applyImportedShortcut(
      registration,
      "Control+Alt+K",
      "Control+Alt+A",
      handler,
    );
    expect(result.shortcut).toBe("Control+Alt+A");
    expect(result.error).not.toBeNull();
    expect(registration.active).toBe("Control+Alt+A");
    expect([...active.keys()]).toEqual(["Control+Alt+A"]);
  });

  it("treats an equivalent spelling of the active shortcut as unchanged", async () => {
    const { api } = createApi();
    const registration = new ShortcutRegistration(api);
    await registration.set("Control+Alt+A", handler);
    const before = vi.mocked(api.register).mock.calls.length;
    const result = await applyImportedShortcut(registration, "alt+ctrl+a", "x", handler);
    expect(result).toEqual({ shortcut: "Control+Alt+A", error: null });
    expect(vi.mocked(api.register).mock.calls.length).toBe(before);
  });
});

describe("isWellFormedShortcut", () => {
  it("requires exactly one key besides the modifiers", () => {
    expect(isWellFormedShortcut("CommandOrControl+Shift+Space")).toBe(true);
    expect(isWellFormedShortcut("F5")).toBe(true);
    expect(isWellFormedShortcut("Control+Alt")).toBe(false);
    expect(isWellFormedShortcut("A+B")).toBe(false);
    expect(isWellFormedShortcut("")).toBe(false);
  });
});
