// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../settings";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(async (command: string) => {
    if (command === "transcribe_local") return { text: "Hallo Welt", language: "de" };
    if (command === "learned_correction_rules") return [];
    return undefined;
  }),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn().mockResolvedValue(() => undefined),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: vi.fn().mockResolvedValue(""),
  writeText: vi.fn().mockResolvedValue(undefined),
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
const { useDictation, scheduleRecordingLimit } = await import("./useDictation");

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

function renderDictation(settings: Settings) {
  return renderHook(() =>
    useDictation({
      settings,
      systemStatus: null,
      activeMemory: null,
      microphonePermission: "granted",
      onboarding: false,
      recordingCommand: false,
      setStatus: () => undefined,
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
