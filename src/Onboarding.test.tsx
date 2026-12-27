// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordedAudio, Recording } from "./audio";
import Onboarding, { TEST_DICTATION_SAMPLE } from "./Onboarding";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("./hooks/useMicTest", () => ({
  useMicTest: () => ({ level: 0, quiet: false, error: false }),
}));

const HISTORY_KEY = "voicely-dictation-history";

function createRecordingMock(result: Partial<RecordedAudio> = {}): {
  recording: Recording;
  finish: ReturnType<typeof vi.fn>;
  discard: ReturnType<typeof vi.fn>;
} {
  const finish = vi.fn(async () => ({
    wavBase64: "mock-wav-base64",
    sampleCount: 16_000,
    recordedSampleCount: 16_000,
    speechDetected: true,
    microphoneLost: false,
    ...result,
  }));
  const discard = vi.fn(async () => undefined);
  return {
    recording: { finish, discard },
    finish,
    discard,
  };
}

function renderOnboarding(overrides: Partial<React.ComponentProps<typeof Onboarding>> = {}) {
  const onFinish = vi.fn();
  const props: React.ComponentProps<typeof Onboarding> = {
    microphonePermission: "granted",
    onRequestMicrophone: vi.fn(async () => undefined),
    microphones: [{ deviceId: "default", label: "MacBook Mikrofon" }],
    microphoneId: "default",
    audioProcessing: {
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
    },
    accessibilityGranted: true,
    onRequestAccessibility: vi.fn(async () => true),
    recordingMode: "toggle",
    onRecordingModeChange: vi.fn(),
    shortcut: "Option+Space",
    capturingShortcut: false,
    shortcutMessage: "",
    onSetCapturingShortcut: vi.fn(),
    onCaptureShortcut: vi.fn(),
    onShortcutChange: vi.fn(),
    onSaveShortcut: vi.fn(async () => true),
    models: [],
    modelAction: null,
    onManageModel: vi.fn(async () => undefined),
    downloadProgress: {},
    onCancelDownload: vi.fn(async () => undefined),
    whisperReady: true,
    onFinish,
    ...overrides,
  };
  const view = render(<Onboarding {...props} />);
  return { ...view, onFinish: props.onFinish };
}

async function advanceToTestDictationStep() {
  // Step 0 -> 1
  fireEvent.click(screen.getByRole("button", { name: "Einrichtung starten" }));
  // Step 1 -> 2
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  // Step 2 -> 3
  fireEvent.click(screen.getByRole("button", { name: "Später einrichten" }));
  // Step 3 -> 4
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  // Step 4 -> 5
  fireEvent.click(screen.getByRole("button", { name: "Ohne Modell fortfahren" }));
  await screen.findByText(/SCHRITT 5 · PROBE-DIKTAT/);
}

describe("Onboarding guided live dictation test step", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("can skip the test dictation step without transcribing or touching history", async () => {
    const { onFinish } = renderOnboarding();
    await advanceToTestDictationStep();

    expect(screen.getByText(`„${TEST_DICTATION_SAMPLE}“`)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Überspringen & starten" }));

    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();
  });

  it("records, transcribes locally, displays the sample text, and writes no history entry or auto-paste", async () => {
    const { recording, finish } = createRecordingMock();
    const onStartTestRecording = vi.fn(async () => recording);
    vi.mocked(invoke).mockResolvedValueOnce({
      text: TEST_DICTATION_SAMPLE,
      language: "de",
    });

    const { onFinish } = renderOnboarding({ onStartTestRecording });
    await advanceToTestDictationStep();

    fireEvent.click(screen.getByRole("button", { name: "Probe-Diktat starten" }));
    const stopButton = await screen.findByRole("button", { name: "Aufnahme stoppen" });
    expect(onStartTestRecording).toHaveBeenCalledTimes(1);

    fireEvent.click(stopButton);

    await waitFor(() => {
      expect(screen.getByText("Erkanntes Transkript")).toBeTruthy();
      expect(screen.getByText(TEST_DICTATION_SAMPLE)).toBeTruthy();
    });

    expect(finish).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("transcribe_local", {
      request: { wavBase64: "mock-wav-base64", language: "de" },
    });
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Einrichtung abschließen" }));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("discards an active test recording when navigating back or skipping", async () => {
    const first = createRecordingMock();
    const second = createRecordingMock();
    const onStartTestRecording = vi
      .fn()
      .mockResolvedValueOnce(first.recording)
      .mockResolvedValueOnce(second.recording);

    const { onFinish } = renderOnboarding({ onStartTestRecording });
    await advanceToTestDictationStep();

    fireEvent.click(screen.getByRole("button", { name: "Probe-Diktat starten" }));
    await screen.findByRole("button", { name: "Aufnahme stoppen" });

    // Navigate back while recording -> active test recording must be discarded.
    fireEvent.click(screen.getByRole("button", { name: "← Zurück" }));
    expect(first.discard).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/SCHRITT 4 · SCHREIBMODELL/)).toBeTruthy();

    // Return to step 5, start recording again, then skip -> must discard and finish.
    fireEvent.click(screen.getByRole("button", { name: "Ohne Modell fortfahren" }));
    await screen.findByText(/SCHRITT 5 · PROBE-DIKTAT/);
    fireEvent.click(screen.getByRole("button", { name: "Probe-Diktat starten" }));
    await screen.findByRole("button", { name: "Aufnahme stoppen" });

    fireEvent.click(screen.getByRole("button", { name: "Überspringen & starten" }));
    expect(second.discard).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();
  });

  it("shows a helpful alert when no speech is detected and skips transcription", async () => {
    const { recording } = createRecordingMock({ speechDetected: false });
    const onStartTestRecording = vi.fn(async () => recording);

    renderOnboarding({ onStartTestRecording });
    await advanceToTestDictationStep();

    fireEvent.click(screen.getByRole("button", { name: "Probe-Diktat starten" }));
    fireEvent.click(await screen.findByRole("button", { name: "Aufnahme stoppen" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Keine Sprache erkannt");
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();
  });
});
