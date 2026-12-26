import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClipboardPaster } from "./clipboard";
import {
  buildTrayMicrophonePayload,
  buildTrayQuickSettingsPayload,
  isTrayAction,
  isTrayLanguage,
  normalizeTrayLanguage,
  pasteLastEnabled,
  pasteLastEntry,
  resolveTrayAutoPasteToggle,
  resolveTrayLanguageSelection,
  resolveTrayMicrophoneSelection,
  runPasteLastCommand,
  trayMicrophoneSwitchEnabled,
  trayRoute,
  trayStateFor,
} from "./trayState";

describe("tray state", () => {
  it("returns idle when nothing runs", () => {
    expect(trayStateFor({ recording: false, busy: false, rewriting: false })).toBe("idle");
  });

  it("shows recording while the microphone records, even during a running rewrite", () => {
    expect(trayStateFor({ recording: true, busy: false, rewriting: false })).toBe("recording");
    expect(trayStateFor({ recording: true, busy: false, rewriting: true })).toBe("recording");
  });

  it("shows rewriting for the transcription and for a rewrite", () => {
    expect(trayStateFor({ recording: false, busy: true, rewriting: false })).toBe("rewriting");
    expect(trayStateFor({ recording: false, busy: false, rewriting: true })).toBe("rewriting");
  });

  it("shows rewriting while a voice command is transcribed", () => {
    expect(
      trayStateFor({ recording: false, busy: false, rewriting: false, commandBusy: true }),
    ).toBe("rewriting");
    expect(
      trayStateFor({ recording: false, busy: false, rewriting: false, commandBusy: false }),
    ).toBe("idle");
  });

  it("returns to idle after the work ends", () => {
    const states = [
      { recording: true, busy: false, rewriting: false },
      { recording: false, busy: true, rewriting: false },
      { recording: false, busy: false, rewriting: false },
    ].map(trayStateFor);
    expect(states).toEqual(["recording", "rewriting", "idle"]);
  });

  it("accepts only start and stop as menu actions", () => {
    expect(isTrayAction("start")).toBe(true);
    expect(isTrayAction("stop")).toBe(true);
    expect(isTrayAction("open")).toBe(false);
    expect(isTrayAction(undefined)).toBe(false);
  });

  it("routes the stop entry to the code path of the running recording", () => {
    expect(trayRoute("start", null, true)).toBe("start-dictation");
    expect(trayRoute("stop", "dictation", true)).toBe("stop-dictation");
    expect(trayRoute("stop", "command", true)).toBe("stop-command");
    expect(trayRoute("stop", null, true)).toBe("stop-dictation");
  });

  it("ignores the start entry until the engine is ready, but still allows stop", () => {
    expect(trayRoute("start", null, false)).toBe("ignore");
    expect(trayRoute("stop", "dictation", false)).toBe("stop-dictation");
  });

  it("accepts the paste-last menu action", () => {
    expect(isTrayAction("paste-last")).toBe(true);
  });

  it("routes paste-last only while no recording runs", () => {
    expect(trayRoute("paste-last", null, true)).toBe("paste-last");
    expect(trayRoute("paste-last", "dictation", true)).toBe("ignore");
    expect(trayRoute("paste-last", "command", true)).toBe("ignore");
  });

  it("ignores paste-last while a transcription or rewrite runs", () => {
    expect(trayRoute("paste-last", null, true, true)).toBe("ignore");
    expect(trayRoute("paste-last", null, true, false)).toBe("paste-last");
  });
});

describe("paste last dictation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("disables the item for an empty history or a missing Accessibility permission", () => {
    expect(pasteLastEnabled(0, true)).toBe(false);
    expect(pasteLastEnabled(1, false)).toBe(false);
    expect(pasteLastEnabled(0, false)).toBe(false);
    expect(pasteLastEnabled(1, true)).toBe(true);
  });

  it("pastes nothing for an empty history", async () => {
    const paste = vi.fn(async () => undefined);
    expect(await pasteLastEntry([], paste)).toBe(false);
    expect(paste).not.toHaveBeenCalled();
  });

  it("pastes the newest entry and restores the previous clipboard", async () => {
    const state = { content: "vorher" };
    const paster = createClipboardPaster({
      readText: async () => state.content,
      writeText: async (text) => {
        state.content = text;
      },
      clear: async () => {
        state.content = "";
      },
    });
    const seen: string[] = [];
    const pasted = await pasteLastEntry([{ text: "neu" }, { text: "alt" }], (text) =>
      paster(text, async () => {
        seen.push(state.content);
      }),
    );
    expect(pasted).toBe(true);
    expect(seen).toEqual(["neu"]);
    await vi.runAllTimersAsync();
    expect(state.content).toBe("vorher");
  });

  it("blocks the paste-last voice command when Accessibility permission is missing", async () => {
    const paste = vi.fn(async () => true);
    const result = await runPasteLastCommand([{ text: "neu" }], false, paste);
    expect(result.status).toBe("blocked");
    if (result.status === "blocked") {
      expect(result.reason).toBe("no-accessibility");
      expect(result.message).toContain("Bedienungshilfen");
    }
    expect(paste).not.toHaveBeenCalled();
  });

  it("blocks the paste-last voice command when the history is empty", async () => {
    const paste = vi.fn(async () => true);
    const result = await runPasteLastCommand([], true, paste);
    expect(result.status).toBe("blocked");
    if (result.status === "blocked") {
      expect(result.reason).toBe("empty-history");
      expect(result.message).toContain("Verlauf");
    }
    expect(paste).not.toHaveBeenCalled();
  });

  it("pastes the newest history entry through the voice command when allowed", async () => {
    const paste = vi.fn(async () => true);
    const result = await runPasteLastCommand([{ text: "aktuell" }, { text: "älter" }], true, paste);
    expect(result).toEqual({ status: "pasted" });
    expect(paste).toHaveBeenCalledTimes(1);
    expect(paste).toHaveBeenCalledWith("aktuell");
  });

  it("reports failure when the paste handler returns false", async () => {
    const paste = vi.fn(async () => false);
    const result = await runPasteLastCommand([{ text: "aktuell" }], true, paste);
    expect(result).toEqual({ status: "failed" });
    expect(paste).toHaveBeenCalledWith("aktuell");
  });
});

describe("tray microphone switching", () => {
  it("enables switching only while idle", () => {
    expect(trayMicrophoneSwitchEnabled({ recording: false, busy: false })).toBe(true);
    expect(
      trayMicrophoneSwitchEnabled({ recording: false, busy: false, recordingCommand: false }),
    ).toBe(true);
    expect(trayMicrophoneSwitchEnabled({ recording: true, busy: false })).toBe(false);
    expect(trayMicrophoneSwitchEnabled({ recording: false, busy: true })).toBe(false);
    expect(
      trayMicrophoneSwitchEnabled({ recording: false, busy: false, recordingCommand: true }),
    ).toBe(false);
  });

  it("builds a deduplicated microphone payload and falls back to default for unknown ids", () => {
    const devices = [
      { deviceId: "default", label: "System Default" },
      { deviceId: "builtin", label: " MacBook Pro Mikrofon " },
      { deviceId: "headset", label: "" },
      { deviceId: "headset", label: "Duplicate" },
      { deviceId: "  ", label: "Blank ID" },
    ];
    expect(buildTrayMicrophonePayload(devices, "headset", true)).toEqual({
      devices: [
        { id: "builtin", label: "MacBook Pro Mikrofon" },
        { id: "headset", label: "Mikrofon 2" },
      ],
      selectedId: "headset",
      enabled: true,
    });
    expect(buildTrayMicrophonePayload(devices, "removed-mic", false)).toEqual({
      devices: [
        { id: "builtin", label: "MacBook Pro Mikrofon" },
        { id: "headset", label: "Mikrofon 2" },
      ],
      selectedId: "default",
      enabled: false,
    });
  });

  it("gates microphone selection while recording or busy and rejects unknown devices", () => {
    const devices = [
      { deviceId: "builtin", label: "MacBook Pro Mikrofon" },
      { deviceId: "headset", label: "USB Headset" },
    ];
    expect(resolveTrayMicrophoneSelection("headset", devices, true)).toBe("headset");
    expect(resolveTrayMicrophoneSelection("default", devices, true)).toBe("default");
    expect(resolveTrayMicrophoneSelection("headset", devices, false)).toBeNull();
    expect(resolveTrayMicrophoneSelection("default", devices, false)).toBeNull();
    expect(resolveTrayMicrophoneSelection("unknown", devices, true)).toBeNull();
    expect(resolveTrayMicrophoneSelection(undefined, devices, true)).toBeNull();
  });
});

describe("tray quick language and auto-paste toggles", () => {
  it("accepts only auto, de and en and falls back to auto for other values", () => {
    expect(isTrayLanguage("auto")).toBe(true);
    expect(isTrayLanguage("de")).toBe(true);
    expect(isTrayLanguage("en")).toBe(true);
    expect(isTrayLanguage("fr")).toBe(false);
    expect(isTrayLanguage(undefined)).toBe(false);
    expect(normalizeTrayLanguage("de")).toBe("de");
    expect(normalizeTrayLanguage(" en ")).toBe("en");
    expect(normalizeTrayLanguage("fr")).toBe("auto");
    expect(normalizeTrayLanguage("")).toBe("auto");
  });

  it("builds quick settings payload with checked states and disabled gating", () => {
    expect(
      buildTrayQuickSettingsPayload({
        language: "de",
        autoPasteEnabled: true,
        idle: true,
        accessibilityGranted: true,
      }),
    ).toEqual({
      language: "de",
      autoPasteEnabled: true,
      languageEnabled: true,
      autoPasteToggleEnabled: true,
    });
    expect(
      buildTrayQuickSettingsPayload({
        language: "en",
        autoPasteEnabled: true,
        idle: false,
        accessibilityGranted: true,
      }),
    ).toEqual({
      language: "en",
      autoPasteEnabled: true,
      languageEnabled: false,
      autoPasteToggleEnabled: false,
    });
    expect(
      buildTrayQuickSettingsPayload({
        language: "fr",
        autoPasteEnabled: false,
        idle: true,
        accessibilityGranted: false,
      }),
    ).toEqual({
      language: "auto",
      autoPasteEnabled: false,
      languageEnabled: true,
      autoPasteToggleEnabled: false,
    });
  });

  it("gates language selection and auto-paste toggles when disabled or invalid", () => {
    expect(resolveTrayLanguageSelection("auto", true)).toBe("auto");
    expect(resolveTrayLanguageSelection("de", true)).toBe("de");
    expect(resolveTrayLanguageSelection("en", true)).toBe("en");
    expect(resolveTrayLanguageSelection("fr", true)).toBeNull();
    expect(resolveTrayLanguageSelection("de", false)).toBeNull();
    expect(resolveTrayLanguageSelection(undefined, true)).toBeNull();

    expect(resolveTrayAutoPasteToggle(true, true)).toBe(true);
    expect(resolveTrayAutoPasteToggle(false, true)).toBe(false);
    expect(resolveTrayAutoPasteToggle(true, false)).toBeNull();
    expect(resolveTrayAutoPasteToggle("true", true)).toBeNull();
  });
});
