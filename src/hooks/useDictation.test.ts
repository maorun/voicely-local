// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../settings";

const { invokeMock, writeTextMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(async (command: string): Promise<unknown> => {
    if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
    if (command === "learned_correction_rules") return [];
    return undefined;
  }),
  writeTextMock: vi.fn<(_text: string) => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn().mockResolvedValue(() => undefined),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: vi.fn().mockResolvedValue(""),
  writeText: writeTextMock,
  clear: vi.fn().mockResolvedValue(undefined),
}));
// Real microphone capture needs a native device, so the recorder itself is the only stand-in: everything
// else in the dictation pipeline (profile lookup, transcription, text polishing) runs for real.
vi.mock("../audio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../audio")>();
  return {
    ...actual,
    recordWav: vi.fn(async () => ({
      finish: vi.fn().mockResolvedValue({
        wavBase64: "",
        sampleCount: 16_000,
        recordedSampleCount: 16_000,
        speechDetected: true,
        microphoneLost: false,
      }),
      discard: vi.fn().mockResolvedValue(undefined),
    })),
  };
});

// Imported after the mocks above so `useDictation` picks up the mocked `../audio` and Tauri modules.
const { useDictation, scheduleRecordingLimit, shouldAutoCopy } = await import("./useDictation");

describe("scheduleRecordingLimit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops the recording at the configured maximum length and transcribes it", () => {
    vi.useFakeTimers();
    // The callback represents the hook's `stop()`, which always finishes and transcribes the recording.
    const stopAndTranscribe = vi.fn();
    scheduleRecordingLimit(600, stopAndTranscribe);

    vi.advanceTimersByTime(599_999);
    expect(stopAndTranscribe).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(stopAndTranscribe).toHaveBeenCalledTimes(1);
  });

  it("cancels the scheduled stop so a manual or silence stop never fires it twice", () => {
    vi.useFakeTimers();
    const onLimitReached = vi.fn();
    const cancel = scheduleRecordingLimit(600, onLimitReached);

    cancel();
    vi.advanceTimersByTime(600_000);

    expect(onLimitReached).not.toHaveBeenCalled();
  });
});

function testSettings(overrides: Partial<Settings>): Settings {
  // The Web Audio start/stop tone needs a real `AudioContext`, which jsdom does not provide.
  return { ...DEFAULT_SETTINGS, recordingSoundEnabled: false, ...overrides };
}

function renderDictation(
  settings: Settings,
  options: {
    systemStatus?: { accessibilityGranted: boolean; activeModelReady?: boolean } | null;
    setStatus?: (value: string | ((prev: string) => string)) => void;
  } = {},
) {
  return renderHook(() =>
    useDictation({
      settings,
      systemStatus: options.systemStatus ?? null,
      activeMemory: null,
      microphonePermission: "granted",
      onboarding: false,
      recordingCommand: false,
      setStatus: options.setStatus ?? (() => undefined),
      addHistoryItem: () => undefined,
      retainCorrection: () => undefined,
      setCorrectionBaseline: () => undefined,
    }),
  );
}

describe("useDictation maximum recording length", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    invokeMock.mockClear();
  });

  it("stops a toggle recording and transcribes it once the maximum length is reached", async () => {
    vi.useFakeTimers();
    const settings = testSettings({ recordingMode: "toggle", maxRecordingMinutes: 5 });
    const { result } = renderDictation(settings);

    await act(async () => {
      await result.current.startRecording();
    });
    expect(result.current.recordingKindRef.current).toBe("dictation");
    invokeMock.mockClear();

    // One millisecond before the 5-minute limit, the recording must still run and transcribe nothing.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    });
    expect(invokeMock).not.toHaveBeenCalledWith("transcribe_local", expect.anything());
    expect(result.current.recordingKindRef.current).toBe("dictation");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(invokeMock).toHaveBeenCalledWith("transcribe_local", expect.anything());
    expect(result.current.recordingKindRef.current).toBeNull();
  });

  it("never force-stops a push-to-talk recording through the maximum-length timer", async () => {
    vi.useFakeTimers();
    const settings = testSettings({ recordingMode: "pushToTalk", maxRecordingMinutes: 5 });
    const { result } = renderDictation(settings);

    await act(async () => {
      await result.current.startRecording();
    });
    invokeMock.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });
    expect(invokeMock).not.toHaveBeenCalledWith("transcribe_local", expect.anything());
    expect(result.current.recordingKindRef.current).toBe("dictation");

    await act(async () => {
      await result.current.stop();
    });
  });

  it("passes overlay placement and saved position to show_dictation_overlay", async () => {
    const settings = testSettings({
      overlayPlacement: "rememberPosition",
      overlayPosition: { x: 250, y: 400 },
    });
    const { result } = renderDictation(settings);

    await act(async () => {
      await result.current.startRecording();
    });
    expect(invokeMock).toHaveBeenCalledWith("show_dictation_overlay", {
      placement: "rememberPosition",
      savedPosition: { x: 250, y: 400 },
    });

    await act(async () => {
      await result.current.stop();
    });
  });
});

describe("shouldAutoCopy", () => {
  it("returns true only when auto-paste did not run and auto-copy is enabled", () => {
    expect(shouldAutoCopy(false, true)).toBe(true);
    expect(shouldAutoCopy(false, false)).toBe(false);
    expect(shouldAutoCopy(true, true)).toBe(false);
    expect(shouldAutoCopy(true, false)).toBe(false);
  });
});

describe("useDictation auto-copy", () => {
  afterEach(() => {
    cleanup();
    invokeMock.mockClear();
    writeTextMock.mockReset();
    writeTextMock.mockResolvedValue(undefined);
  });

  it("copies the polished text when auto-paste is skipped and auto-copy is on", async () => {
    const statuses: string[] = [];
    const settings = testSettings({ autoPasteEnabled: false, autoCopyEnabled: true });
    const { result } = renderDictation(settings, {
      setStatus: (value) => {
        if (typeof value === "string") statuses.push(value);
      },
    });

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock).toHaveBeenCalledWith(result.current.text);
    expect(statuses).toContain("Fertig — in die Zwischenablage kopiert");
  });

  it("does not copy to the clipboard when auto-copy is off", async () => {
    const settings = testSettings({ autoPasteEnabled: false, autoCopyEnabled: false });
    const { result } = renderDictation(settings);

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(writeTextMock).not.toHaveBeenCalled();
  });

  it("falls back to the no-paste status when writing to the clipboard fails", async () => {
    writeTextMock.mockRejectedValueOnce(new Error("clipboard denied"));
    const statuses: string[] = [];
    const settings = testSettings({ autoPasteEnabled: false, autoCopyEnabled: true });
    const { result } = renderDictation(settings, {
      setStatus: (value) => {
        if (typeof value === "string") statuses.push(value);
      },
    });

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(statuses).toContain("Fertig — nur auf diesem Gerät verarbeitet");
    expect(statuses).not.toContain("Fertig — in die Zwischenablage kopiert");
  });
});

describe("useDictation repolish", () => {
  afterEach(() => {
    cleanup();
    invokeMock.mockClear();
  });

  it("re-runs cleanup on raw with updated settings and pushes previous text to undo", () => {
    const statuses: string[] = [];
    const { result, rerender } = renderHook(
      ({ settings }: { settings: Settings }) =>
        useDictation({
          settings,
          systemStatus: null,
          activeMemory: null,
          microphonePermission: "granted",
          onboarding: false,
          recordingCommand: false,
          setStatus: (value) => {
            if (typeof value === "string") statuses.push(value);
          },
          addHistoryItem: () => undefined,
          retainCorrection: () => undefined,
          setCorrectionBaseline: () => undefined,
        }),
      { initialProps: { settings: testSettings({ tone: "neutral", language: "de" }) } },
    );

    act(() => {
      result.current.setRaw("hi danke dir");
      result.current.setText("Hi danke dir.");
      result.current.setLastLanguage("de");
    });

    rerender({ settings: testSettings({ tone: "professional", language: "de" }) });

    act(() => {
      result.current.repolish();
    });

    expect(result.current.text).toBe("Guten Tag Vielen Dank.");
    expect(result.current.canUndoRewrite).toBe(true);
    expect(statuses).toContain("Text mit aktuellen Einstellungen neu aufbereitet");

    act(() => {
      result.current.undoRewrite();
    });

    expect(result.current.text).toBe("Hi danke dir.");
    expect(result.current.canUndoRewrite).toBe(false);
  });

  it("does nothing when raw is empty", () => {
    const statuses: string[] = [];
    const { result } = renderDictation(testSettings({ tone: "professional" }), {
      setStatus: (value) => {
        if (typeof value === "string") statuses.push(value);
      },
    });

    act(() => {
      result.current.setText("Manueller Text");
    });
    act(() => {
      result.current.repolish();
    });

    expect(result.current.text).toBe("Manueller Text");
    expect(result.current.canUndoRewrite).toBe(false);
    expect(statuses).toEqual([]);
  });
});

describe("useDictation profile defaultRewriteAction", () => {
  afterEach(() => {
    cleanup();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
      if (command === "learned_correction_rules") return [];
      return undefined;
    });
  });

  const mailProfile = {
    app: "Mail",
    tone: "professional" as const,
    processing: "standard" as const,
    language: "de",
    defaultRewriteAction: "email" as const,
  };

  it("runs rewrite_local with the profile defaultRewriteAction when a text model is active", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "frontmost_application_name") return "Mail";
      if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
      if (command === "learned_correction_rules") return [];
      if (command === "rewrite_local") return "Betreff: Hallo\n\nHallo Welt.";
      return undefined;
    });
    const settings = testSettings({ appProfiles: [mailProfile], autoPasteEnabled: false });
    const { result } = renderDictation(settings, {
      systemStatus: { accessibilityGranted: false, activeModelReady: true },
    });

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(invokeMock).toHaveBeenCalledWith(
      "rewrite_local",
      expect.objectContaining({
        text: "Hallo Welt.",
        action: "email",
        targetLanguage: "de",
      }),
    );
    expect(result.current.text).toBe("Betreff: Hallo\n\nHallo Welt.");
  });

  it("skips rewrite_local and keeps polished text when no text model is active", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "frontmost_application_name") return "Mail";
      if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
      if (command === "learned_correction_rules") return [];
      return undefined;
    });
    const settings = testSettings({ appProfiles: [mailProfile], autoPasteEnabled: false });
    const { result } = renderDictation(settings, {
      systemStatus: { accessibilityGranted: false, activeModelReady: false },
    });

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(invokeMock).not.toHaveBeenCalledWith("rewrite_local", expect.anything());
    expect(result.current.text).toBe("Hallo Welt.");
  });

  it("falls back cleanly to polished text when rewrite_local fails", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "frontmost_application_name") return "Mail";
      if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
      if (command === "learned_correction_rules") return [];
      if (command === "rewrite_local") throw new Error("worker unavailable");
      return undefined;
    });
    const settings = testSettings({ appProfiles: [mailProfile], autoPasteEnabled: false });
    const { result } = renderDictation(settings, {
      systemStatus: { accessibilityGranted: false, activeModelReady: true },
    });

    await act(async () => {
      await result.current.startRecording();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(result.current.text).toBe("Hallo Welt.");
  });
});
