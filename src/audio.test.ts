import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRecording,
  containsSpeech,
  describeInput,
  microphoneLostStatus,
  openCapture,
  PreRollBuffer,
  PRE_ROLL_SAMPLES,
  recordWav,
  SAMPLE_RATE,
  SPEECH_LEVEL,
  microphoneStepAction,
  startMicTest,
  trimSilence,
  watchMicTest,
} from "./audio";

const frames = (seconds: number, value: number, frameSize = 4_000) =>
  Array.from({ length: Math.ceil((seconds * SAMPLE_RATE) / frameSize) }, () =>
    new Float32Array(frameSize).fill(value),
  );
const wavDataBytes = (wavBase64: string) => {
  const bytes = Uint8Array.from(atob(wavBase64), (char) => char.charCodeAt(0));
  return new DataView(bytes.buffer).getUint32(40, true);
};

describe("PreRollBuffer", () => {
  it("setzt 1 Sekunde Vorlauf vor 2 Sekunden Aufnahme und ergibt eine WAV für 3 Sekunden", () => {
    const buffer = new PreRollBuffer();
    for (const frame of frames(1, 0.25)) buffer.push(frame);

    const result = buildRecording(buffer.take(), frames(2, 0.5));

    expect(result.sampleCount).toBe(3 * SAMPLE_RATE);
    expect(result.recordedSampleCount).toBe(2 * SAMPLE_RATE);
    expect(wavDataBytes(result.wavBase64)).toBe(3 * SAMPLE_RATE * 2);
  });

  it("stellt den Vorlauf vor die aufgenommenen Samples", () => {
    const buffer = new PreRollBuffer();
    for (const frame of frames(1, 0.25)) buffer.push(frame);
    const result = buildRecording(buffer.take(), frames(1, -0.5));
    const view = new DataView(
      Uint8Array.from(atob(result.wavBase64), (char) => char.charCodeAt(0)).buffer,
    );

    expect(view.getInt16(44, true)).toBeGreaterThan(0);
    expect(view.getInt16(44 + PRE_ROLL_SAMPLES * 2, true)).toBeLessThan(0);
  });

  it("behält nur die neuesten 1 Sekunde Audio", () => {
    const buffer = new PreRollBuffer();
    for (const frame of frames(1, 0.1)) buffer.push(frame);
    for (const frame of frames(1, 0.9)) buffer.push(frame);

    const samples = buffer.take();

    expect(samples).toHaveLength(PRE_ROLL_SAMPLES);
    expect(samples.every((sample) => Math.abs(sample - 0.9) < 1e-6)).toBe(true);
    expect(buffer.length).toBe(PRE_ROLL_SAMPLES);
  });

  it("hält keine Daten mehr nach discard()", () => {
    const buffer = new PreRollBuffer();
    const frame = new Float32Array(4_000).fill(0.7);
    buffer.push(frame);

    buffer.discard();

    expect(buffer.length).toBe(0);
    expect(buffer.take()).toHaveLength(0);
    expect(frame.every((sample) => sample === 0)).toBe(true);
  });

  it("speichert nichts bei einer Puffergröße von 0", () => {
    const buffer = new PreRollBuffer(0);
    buffer.push(new Float32Array(4_000).fill(0.7));

    expect(buffer.length).toBe(0);
    expect(buffer.take()).toHaveLength(0);
  });

  it("ergibt ohne Vorlauf nur die aufgenommenen Samples", () => {
    const result = buildRecording(new Float32Array(0), frames(2, 0.5));

    expect(result.sampleCount).toBe(2 * SAMPLE_RATE);
    expect(result.recordedSampleCount).toBe(result.sampleCount);
  });
});

function stubAudio() {
  const listeners = new Set<() => void>();
  const track = {
    readyState: "live",
    stop: vi.fn(() => {
      track.readyState = "ended";
    }),
    addEventListener: vi.fn((_type: string, listener: () => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_type: string, listener: () => void) => listeners.delete(listener)),
  };
  const unplug = () => {
    track.readyState = "ended";
    [...listeners].forEach((listener) => listener());
  };
  const processor = {
    onaudioprocess: null as ((event: unknown) => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const context = {
    state: "running",
    destination: {},
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => {
      context.state = "closed";
    }),
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    createScriptProcessor: () => processor,
  };
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) },
  });
  vi.stubGlobal(
    "AudioContext",
    vi.fn(function () {
      return context;
    }),
  );
  const feed = (value: number, count = 1, size = 4_000) => {
    for (let i = 0; i < count; i += 1)
      processor.onaudioprocess!({
        inputBuffer: { getChannelData: () => new Float32Array(size).fill(value) },
      });
  };
  return { context, track, feed, unplug };
}

describe("openCapture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stellt den Leerlauf-Puffer beim Start vor die Aufnahme und meldet Zustand und Pegel erst danach", async () => {
    const { feed, track } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onState = vi.fn();
    const onLevel = vi.fn();
    feed(0.25, 4);
    const recording = capture.begin(onState, onLevel);
    expect(onState).toHaveBeenCalledWith(true);
    expect(onLevel).not.toHaveBeenCalled();
    feed(0.5, 8);

    const result = await recording.finish();

    expect(result.sampleCount).toBe(3 * SAMPLE_RATE);
    expect(result.recordedSampleCount).toBe(2 * SAMPLE_RATE);
    expect(onLevel).toHaveBeenCalled();
    expect(onState).toHaveBeenLastCalledWith(false);
    expect(track.stop).toHaveBeenCalled();
    expect(capture.isLive()).toBe(false);
  });

  it("verwirft Puffer und Aufnahme bei discard() ohne Ergebnis", async () => {
    const { feed, context } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onState = vi.fn();
    feed(0.25, 4);
    const recording = capture.begin(onState);
    feed(0.5, 2);

    await recording.discard();

    expect(onState).toHaveBeenLastCalledWith(false);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(capture.isLive()).toBe(false);
  });

  it("verwirft den Puffer bei close() und lässt danach keinen Start mehr zu", async () => {
    const { feed, context } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    feed(0.25, 4);

    await capture.close();
    await capture.close();

    expect(context.close).toHaveBeenCalledTimes(1);
    expect(() => capture.begin(vi.fn())).toThrow();
  });

  it("lehnt einen zweiten Start auf demselben Capture ab", async () => {
    stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    capture.begin(vi.fn());

    expect(() => capture.begin(vi.fn())).toThrow();
  });

  it("puffert ohne Vorlauf-Größe nichts im Leerlauf", async () => {
    const { feed } = stubAudio();
    const capture = await openCapture("default", undefined, 0);
    feed(0.25, 4);
    const recording = capture.begin(vi.fn());
    feed(0.5, 2);

    const result = await recording.finish();

    expect(result.sampleCount).toBe(8_000);
    expect(result.recordedSampleCount).toBe(8_000);
  });

  it("meldet einen angehaltenen AudioContext nicht als aktiv", async () => {
    const { context } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    expect(capture.isLive()).toBe(true);

    context.state = "suspended";

    expect(capture.isLive()).toBe(false);
  });

  it("meldet einen beendeten Mikrofon-Track nicht als aktiv", async () => {
    const { track } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);

    track.readyState = "ended";

    expect(capture.isLive()).toBe(false);
  });

  it("beendet die Aufnahme mit den bisherigen Samples, wenn der Mikrofon-Track endet", async () => {
    const { feed, unplug } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onLost = vi.fn();
    feed(0.25, 4);
    const recording = capture.begin(vi.fn(), vi.fn(), onLost);
    feed(0.5, 4);

    unplug();
    const result = await recording.finish();

    expect(onLost).toHaveBeenCalledTimes(1);
    expect(result.microphoneLost).toBe(true);
    expect(result.recordedSampleCount).toBe(SAMPLE_RATE);
    expect(result.sampleCount).toBe(2 * SAMPLE_RATE);
    expect(result.speechDetected).toBe(true);
  });

  it("meldet keinen Mikrofonverlust bei einer normalen Aufnahme", async () => {
    const { feed } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onLost = vi.fn();
    const recording = capture.begin(vi.fn(), vi.fn(), onLost);
    feed(0.5, 2);

    const result = await recording.finish();

    expect(result.microphoneLost).toBe(false);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("meldet einen Track, der vor dem Start endete, als Mikrofonverlust", async () => {
    const { unplug } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onLost = vi.fn();
    unplug();

    const recording = capture.begin(vi.fn(), vi.fn(), onLost);
    const result = await recording.finish();

    expect(onLost).toHaveBeenCalledTimes(1);
    expect(result.microphoneLost).toBe(true);
  });

  it("nimmt nach dem Verlust keine weiteren Samples auf", async () => {
    const { feed, unplug } = stubAudio();
    const capture = await openCapture("default", undefined, 0);
    const recording = capture.begin(vi.fn());
    feed(0.5, 2);
    unplug();
    feed(0, 4);

    const result = await recording.finish();

    expect(result.recordedSampleCount).toBe(8_000);
  });

  it("reicht onLost über recordWav an die Aufnahme weiter", async () => {
    const { unplug } = stubAudio();
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const onLost = vi.fn();
    await recordWav(vi.fn(), vi.fn(), "default", undefined, capture, onLost);

    unplug();
    unplug();

    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("setzt einen angehaltenen AudioContext beim Öffnen fort", async () => {
    const { context } = stubAudio();
    context.state = "suspended";

    await openCapture("default", undefined, PRE_ROLL_SAMPLES);

    expect(context.resume).toHaveBeenCalledTimes(1);
  });

  it("beendet finish() auch wenn der AudioContext schon geschlossen ist", async () => {
    const { context } = stubAudio();
    context.close.mockRejectedValueOnce(new Error("InvalidStateError"));
    const capture = await openCapture("default", undefined, PRE_ROLL_SAMPLES);
    const recording = capture.begin(vi.fn());

    await expect(recording.finish()).resolves.toMatchObject({ sampleCount: 0 });
  });
});

describe("containsSpeech", () => {
  it("erkennt Stille nicht als Sprache", () => {
    expect(containsSpeech(new Float32Array(2 * SAMPLE_RATE))).toBe(false);
    expect(buildRecording(new Float32Array(0), frames(2, 0)).speechDetected).toBe(false);
  });

  it("erkennt leises Grundrauschen nicht als Sprache", () => {
    expect(containsSpeech(new Float32Array(2 * SAMPLE_RATE).fill(0.003))).toBe(false);
  });

  it("erkennt ein Signal mit hörbarem Pegel als Sprache", () => {
    expect(buildRecording(new Float32Array(0), frames(1, 0.2)).speechDetected).toBe(true);
  });

  it("ignoriert einen sehr kurzen Knackser", () => {
    const samples = new Float32Array(2 * SAMPLE_RATE);
    samples.fill(0.5, 0, 800);
    expect(containsSpeech(samples)).toBe(false);
  });

  it("verlangt mindestens zwei laute 100-ms-Fenster", () => {
    const window = SAMPLE_RATE / 10;
    const one = new Float32Array(2 * SAMPLE_RATE);
    one.fill(0.2, 0, window);
    const two = new Float32Array(2 * SAMPLE_RATE);
    two.fill(0.2, 0, 2 * window);
    expect(containsSpeech(one)).toBe(false);
    expect(containsSpeech(two)).toBe(true);
  });

  it("liegt knapp unter und knapp über der RMS-Schwelle", () => {
    expect(containsSpeech(new Float32Array(2 * SAMPLE_RATE).fill(0.0115))).toBe(false);
    expect(containsSpeech(new Float32Array(2 * SAMPLE_RATE).fill(0.013))).toBe(true);
  });

  it("ignoriert ein unvollständiges letztes Fenster", () => {
    const window = SAMPLE_RATE / 10;
    const samples = new Float32Array(2 * window - 1);
    samples.fill(0.2);
    expect(containsSpeech(samples)).toBe(false);
  });
});

describe("trimSilence", () => {
  it("kürzt 3 s Stille vor und nach 1 s Sprache auf Sprache plus 250-ms-Ränder", () => {
    const silence = frames(3, 0);
    const speech = frames(1, 0.25);
    const result = buildRecording(new Float32Array(0), [...silence, ...speech, ...silence]);
    const margin = SAMPLE_RATE / 4;
    const expectedSamples = SAMPLE_RATE + 2 * margin;
    const view = new DataView(
      Uint8Array.from(atob(result.wavBase64), (char) => char.charCodeAt(0)).buffer,
    );

    expect(result.speechDetected).toBe(true);
    expect(result.recordedSampleCount).toBe(7 * SAMPLE_RATE);
    expect(wavDataBytes(result.wavBase64)).toBe(expectedSamples * 2);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(44 + margin * 2, true)).toBeGreaterThan(0);
    expect(view.getInt16(44 + (margin + SAMPLE_RATE - 1) * 2, true)).toBeGreaterThan(0);
    expect(view.getInt16(44 + (expectedSamples - 1) * 2, true)).toBe(0);
  });

  it("lässt reine Stille unverändert", () => {
    const silence = new Float32Array(2 * SAMPLE_RATE);
    expect(trimSilence(silence)).toBe(silence);
  });

  it("begrenzt den Rand auf den Anfang und das Ende der Aufnahme", () => {
    const samples = new Float32Array(SAMPLE_RATE).fill(0.2);
    const trimmed = trimSilence(samples);
    expect(trimmed).toHaveLength(SAMPLE_RATE);
  });

  it("behält Pausen zwischen zwei Sprachabschnitten bei", () => {
    const samples = new Float32Array(6 * SAMPLE_RATE);
    samples.fill(0.25, 2 * SAMPLE_RATE, 2.5 * SAMPLE_RATE);
    samples.fill(0.25, 3.5 * SAMPLE_RATE, 4 * SAMPLE_RATE);
    const trimmed = trimSilence(samples);
    expect(trimmed).toHaveLength(2.5 * SAMPLE_RATE);
  });
});

describe("microphoneLostStatus", () => {
  it("setzt den Hinweis einmal vor den Endstatus", () => {
    expect(microphoneLostStatus("Fertig")).toBe("Mikrofon getrennt — Fertig");
    expect(microphoneLostStatus("Mikrofon getrennt — Fertig")).toBe("Mikrofon getrennt — Fertig");
  });
});

describe("startMicTest", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("zeigt den Pegel und meldet nach 5 Sekunden Stille einen Hinweis", async () => {
    vi.useFakeTimers();
    const { feed } = stubAudio();
    const levels: number[] = [];
    const quiet: boolean[] = [];

    await startMicTest(
      (level) => levels.push(level),
      (value) => quiet.push(value),
    );
    feed(0, 3);
    vi.advanceTimersByTime(4_999);
    expect(quiet).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(levels).toEqual([0, 0, 0]);
    expect(quiet).toEqual([true]);
  });

  it("nimmt den Hinweis zurück, sobald der Pegel die Sprachschwelle erreicht", async () => {
    vi.useFakeTimers();
    const { feed } = stubAudio();
    const levels: number[] = [];
    const quiet: boolean[] = [];

    await startMicTest(
      (level) => levels.push(level),
      (value) => quiet.push(value),
    );
    vi.advanceTimersByTime(5_000);
    feed(0.5, 4);

    expect(quiet[0]).toBe(true);
    expect(quiet[quiet.length - 1]).toBe(false);
    expect(Math.max(...levels)).toBeGreaterThanOrEqual(SPEECH_LEVEL);
  });

  it("stoppt beim Beenden jede Spur und meldet keinen Hinweis mehr", async () => {
    vi.useFakeTimers();
    const { track, context, feed } = stubAudio();
    const quiet: boolean[] = [];
    const levels: number[] = [];

    const test = await startMicTest(
      (level) => levels.push(level),
      (value) => quiet.push(value),
    );
    feed(0.5, 3);
    const levelCount = levels.length;
    const quietCount = quiet.length;
    await test.stop();
    vi.advanceTimersByTime(10_000);
    feed(0.5, 3);

    expect(levelCount).toBe(3);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(context.state).toBe("closed");
    expect(levels).toHaveLength(levelCount);
    expect(quiet).toHaveLength(quietCount);
    expect(quiet).not.toContain(true);
  });
});

describe("describeInput", () => {
  const devices = [{ deviceId: "a1", label: "USB-Headset" }];

  it("nennt das gewählte Gerät oder den Standard-Eingang", () => {
    expect(describeInput(devices, "a1")).toBe("USB-Headset");
    expect(describeInput(devices, "default")).toBe("Standard-Eingang des Systems");
    expect(describeInput(devices, "missing")).toBe("Standard-Eingang des Systems");
  });
});

describe("watchMicTest", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const handlers = () => ({ onLevel: vi.fn(), onQuiet: vi.fn(), onError: vi.fn() });

  it("stoppt eine Spur, die erst nach dem Aufräumen öffnet", async () => {
    const { track } = stubAudio();
    const cleanup = watchMicTest(handlers());
    cleanup();
    await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
  });

  it("stoppt die Spur beim Aufräumen und setzt Pegel und Hinweis zurück", async () => {
    vi.useFakeTimers();
    const { track } = stubAudio();
    const h = handlers();
    const cleanup = watchMicTest(h);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.onQuiet).toHaveBeenLastCalledWith(true);

    cleanup();
    await vi.advanceTimersByTimeAsync(0);

    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(h.onLevel).toHaveBeenLastCalledWith(0);
    expect(h.onQuiet).toHaveBeenLastCalledWith(false);
  });

  it("meldet einen Fehler, wenn das Mikrofon sich nicht öffnen lässt", async () => {
    const h = handlers();
    watchMicTest(h, "default", undefined, async () => {
      throw new Error("denied");
    });
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledTimes(1));
  });

  it("meldet keinen Fehler nach dem Aufräumen", async () => {
    const h = handlers();
    const cleanup = watchMicTest(h, "default", undefined, async () => {
      throw new Error("denied");
    });
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.onError).not.toHaveBeenCalled();
  });
});

describe("microphoneStepAction", () => {
  it("geht nur bei erteilter Freigabe weiter", () => {
    expect(microphoneStepAction("granted")).toBe("continue");
    for (const permission of ["prompt", "denied", "unsupported"])
      expect(microphoneStepAction(permission)).toBe("request");
  });
});
