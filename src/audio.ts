export type AudioProcessing = {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
};
/** `sampleCount` includes the pre-roll. `recordedSampleCount` counts only the audio after the start. */
export type RecordedAudio = {
  wavBase64: string;
  sampleCount: number;
  recordedSampleCount: number;
  speechDetected: boolean;
  /** True when the microphone track ended during the recording, for example after unplugging a headset. */
  microphoneLost: boolean;
};
export type Recording = { finish: () => Promise<RecordedAudio>; discard: () => Promise<void> };
/** An open microphone stream. It keeps a rolling pre-roll buffer until `begin` starts a recording. */
export type Capture = {
  begin: (
    onState: (active: boolean) => void,
    onLevel?: (level: number) => void,
    onLost?: () => void,
  ) => Recording;
  isLive: () => boolean;
  close: () => Promise<void>;
};

export const SAMPLE_RATE = 16_000;
/** About 1 second of 16 kHz mono audio. */
export const PRE_ROLL_SAMPLES = SAMPLE_RATE;

/** Rolling in-memory buffer of the newest PCM frames. It never leaves the process. */
export class PreRollBuffer {
  private frames: Float32Array[] = [];
  private size = 0;

  constructor(readonly maxSamples = PRE_ROLL_SAMPLES) {}

  get length() {
    return Math.min(this.size, this.maxSamples);
  }

  push(frame: Float32Array) {
    if (this.maxSamples <= 0 || frame.length === 0) return;
    this.frames.push(frame);
    this.size += frame.length;
    // Drop whole frames only while the remaining frames still cover `maxSamples`.
    while (this.frames.length > 1 && this.size - this.frames[0].length >= this.maxSamples) {
      const dropped = this.frames.shift()!;
      this.size -= dropped.length;
      dropped.fill(0);
    }
  }

  /** Copy of the newest `maxSamples` samples. The buffer keeps its content. */
  take(): Float32Array {
    const samples = concatenate(this.frames);
    return samples.length > this.maxSamples
      ? samples.slice(samples.length - this.maxSamples)
      : samples;
  }

  /** Overwrite and release every buffered sample. */
  discard() {
    for (const frame of this.frames) frame.fill(0);
    this.frames = [];
    this.size = 0;
  }
}

function concatenate(parts: Float32Array[]) {
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }
  return samples;
}

/** Window length for the speech check: 100 ms at 16 kHz. */
const SPEECH_WINDOW_SAMPLES = SAMPLE_RATE / 10;
/** A window counts as sound when its RMS exceeds this value. Room noise after noise suppression stays below it. */
const SPEECH_WINDOW_RMS = 0.012;
/** Level mapping of `onLevel`: the RMS below the floor maps to 0, and the gain scales the rest to 0..1. */
const LEVEL_FLOOR = 0.008;
const LEVEL_GAIN = 10;
/** Whisper invents a sentence for silence, so at least this many loud windows (200 ms) must exist before transcription. */
const SPEECH_MIN_WINDOWS = 2;

function windowRms(samples: Float32Array, start: number): number {
  let energy = 0;
  for (let index = start; index < start + SPEECH_WINDOW_SAMPLES; index++)
    energy += samples[index] * samples[index];
  return Math.sqrt(energy / SPEECH_WINDOW_SAMPLES);
}

/** Return true when the samples contain enough sound to be speech. Silence and flat room noise return false. */
export function containsSpeech(samples: Float32Array): boolean {
  let loud = 0;
  for (
    let start = 0;
    start + SPEECH_WINDOW_SAMPLES <= samples.length;
    start += SPEECH_WINDOW_SAMPLES
  ) {
    if (windowRms(samples, start) > SPEECH_WINDOW_RMS && ++loud >= SPEECH_MIN_WINDOWS) return true;
  }
  return false;
}

/** Trim leading and trailing silent windows while keeping a margin around speech. */
export function trimSilence(samples: Float32Array, marginSamples = SAMPLE_RATE / 4): Float32Array {
  let first = -1;
  let last = -1;
  for (
    let start = 0;
    start + SPEECH_WINDOW_SAMPLES <= samples.length;
    start += SPEECH_WINDOW_SAMPLES
  ) {
    if (windowRms(samples, start) > SPEECH_WINDOW_RMS) {
      if (first === -1) first = start;
      last = start + SPEECH_WINDOW_SAMPLES;
    }
  }
  if (first === -1) return samples;
  const margin = Math.max(0, marginSamples);
  const from = Math.max(0, first - margin);
  const to = Math.min(samples.length, last + margin);
  return from === 0 && to === samples.length ? samples : samples.slice(from, to);
}

/** Prepend the pre-roll samples to the recorded frames, trim outer silence, and encode one WAV. */
export function buildRecording(
  preRoll: Float32Array,
  frames: Float32Array[],
  microphoneLost = false,
): RecordedAudio {
  const recorded = concatenate(frames);
  const samples = concatenate([preRoll, recorded]);
  return {
    wavBase64: wavToBase64(trimSilence(samples), SAMPLE_RATE),
    sampleCount: samples.length,
    recordedSampleCount: recorded.length,
    speechDetected: containsSpeech(recorded),
    microphoneLost,
  };
}

/** Put the lost-microphone notice in front of the final status, once. */
export const microphoneLostStatus = (status: string) =>
  status.startsWith("Mikrofon getrennt") ? status : `Mikrofon getrennt — ${status}`;

export async function openCapture(
  deviceId = "default",
  processing: AudioProcessing = {
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
  },
  preRollSamples = 0,
): Promise<Capture> {
  const audio: MediaTrackConstraints = {
    noiseSuppression: processing.noiseSuppression,
    echoCancellation: processing.echoCancellation,
    autoGainControl: processing.autoGainControl,
  };
  if (deviceId !== "default") audio.deviceId = { exact: deviceId };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio });
  } catch (error) {
    if (deviceId === "default") throw error;
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        noiseSuppression: processing.noiseSuppression,
        echoCancellation: processing.echoCancellation,
        autoGainControl: processing.autoGainControl,
      },
    });
  }
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const preRoll = new PreRollBuffer(preRollSamples);
  const frames: Float32Array[] = [];
  let lead: Float32Array = new Float32Array(0);
  let smoothedLevel = 0;
  let recording = false;
  let released = false;
  let onState: (active: boolean) => void = () => undefined;
  let onLevel: (level: number) => void = () => undefined;
  let onLost: () => void = () => undefined;
  let microphoneLost = false;
  // An unplugged device ends the track. Remember it for the recording and tell the owner once.
  const handleTrackEnded = () => {
    if (released || !recording || microphoneLost) return;
    microphoneLost = true;
    onLost();
  };
  const tracks = stream.getTracks();
  tracks.forEach((track) => track.addEventListener("ended", handleTrackEnded));
  processor.onaudioprocess = (event) => {
    if (released) return;
    if (!recording && preRollSamples <= 0) return;
    // After the loss the track delivers only silence, so the recording keeps just the earlier audio.
    if (recording && microphoneLost) return;
    const samples = new Float32Array(event.inputBuffer.getChannelData(0));
    if (!recording) {
      preRoll.push(samples);
      return;
    }
    frames.push(samples);
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const normalized = Math.min(
      1,
      Math.max(0, (Math.sqrt(energy / samples.length) - LEVEL_FLOOR) * LEVEL_GAIN),
    );
    smoothedLevel = smoothedLevel * 0.72 + normalized * 0.28;
    onLevel(smoothedLevel);
  };
  source.connect(processor);
  processor.connect(context.destination);
  // An AudioContext that starts without a user gesture can stay suspended. Resume it, and let `isLive` report the real state.
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  const release = async () => {
    if (released) return;
    released = true;
    preRoll.discard();
    source.disconnect();
    processor.disconnect();
    tracks.forEach((track) => {
      track.removeEventListener("ended", handleTrackEnded);
      track.stop();
    });
    await context.close().catch(() => undefined);
    if (recording) {
      onState(false);
      onLevel(0);
    }
  };
  const clearAudio = () => {
    frames.length = 0;
    lead.fill(0);
    lead = new Float32Array(0);
  };
  return {
    // A suspended or interrupted context delivers no frames, so only a running context counts as live.
    isLive: () =>
      !released &&
      context.state === "running" &&
      stream.getTracks().every((track) => track.readyState === "live"),
    close: release,
    begin: (stateCallback, levelCallback = () => undefined, lostCallback = () => undefined) => {
      if (released || recording) throw new Error("Die Aufnahme kann nicht gestartet werden.");
      onState = stateCallback;
      onLevel = levelCallback;
      onLost = lostCallback;
      lead = preRoll.take();
      preRoll.discard();
      recording = true;
      onState(true);
      // A track that ended before the start, for example during the start tone, counts as a loss too.
      if (tracks.some((track) => track.readyState === "ended")) handleTrackEnded();
      return {
        finish: async () => {
          await release();
          const result = buildRecording(lead, frames, microphoneLost);
          clearAudio();
          return result;
        },
        discard: async () => {
          clearAudio();
          await release();
        },
      };
    },
  };
}

/** Level on the 0..1 scale of `onLevel` that equals the speech threshold of `containsSpeech`. */
export const SPEECH_LEVEL = (SPEECH_WINDOW_RMS - LEVEL_FLOOR) * LEVEL_GAIN;
/** The microphone test shows a hint after this time without a level above the speech threshold. */
export const MIC_TEST_SILENCE_MS = 5_000;

export type MicTest = { stop: () => Promise<void> };

/**
 * Open the microphone only to show its level. Nothing is stored or transcribed.
 * `onQuiet(true)` fires when the level stays below the speech threshold for `silenceMs`.
 * `stop` ends the recording and stops each track of the stream.
 */
export async function startMicTest(
  onLevel: (level: number) => void,
  onQuiet: (quiet: boolean) => void,
  deviceId = "default",
  processing?: AudioProcessing,
  silenceMs = MIC_TEST_SILENCE_MS,
  open: typeof openCapture = openCapture,
): Promise<MicTest> {
  const capture = await open(deviceId, processing);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const armTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!stopped) onQuiet(true);
    }, silenceMs);
  };
  armTimer();
  let recording: Recording;
  try {
    recording = capture.begin(
      () => undefined,
      (level) => {
        if (stopped) return;
        onLevel(level);
        if (level >= SPEECH_LEVEL) {
          onQuiet(false);
          armTimer();
        }
      },
      // A lost device also counts as quiet.
      () => {
        if (!stopped) onQuiet(true);
      },
    );
  } catch (error) {
    clearTimeout(timer);
    await capture.close();
    throw error;
  }
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      await recording.discard();
    },
  };
}

export type MicTestHandlers = {
  onLevel: (level: number) => void;
  onQuiet: (quiet: boolean) => void;
  onError: () => void;
};

/**
 * Start a microphone test and return its cleanup. A cleanup that runs before the stream opens
 * stops the stream as soon as it opens. The cleanup also clears the level and the hint.
 * A new test overlaps the old one only for the time that the old stream needs to close.
 */
export function watchMicTest(
  handlers: MicTestHandlers,
  deviceId = "default",
  processing?: AudioProcessing,
  start: typeof startMicTest = startMicTest,
): () => void {
  let cancelled = false;
  let test: MicTest | undefined;
  start(
    (level) => !cancelled && handlers.onLevel(level),
    (quiet) => !cancelled && handlers.onQuiet(quiet),
    deviceId,
    processing,
  )
    .then((started) => {
      if (cancelled) void started.stop().catch(() => undefined);
      else test = started;
    })
    .catch(() => {
      if (!cancelled) {
        handlers.onLevel(0);
        handlers.onError();
      }
    });
  return () => {
    cancelled = true;
    handlers.onLevel(0);
    handlers.onQuiet(false);
    void test?.stop().catch(() => undefined);
  };
}

/** Decide what the primary button of the microphone step does. */
export const microphoneStepAction = (permission: string): "continue" | "request" =>
  permission === "granted" ? "continue" : "request";

/** Name the selected input device for the microphone test. */
export function describeInput(
  devices: { deviceId: string; label: string }[],
  deviceId: string,
): string {
  const match = deviceId === "default" ? undefined : devices.find((d) => d.deviceId === deviceId);
  return match?.label || "Standard-Eingang des Systems";
}

/** Start a recording. Pass an idle `capture` to include its pre-roll; otherwise a fresh stream opens. */
export async function recordWav(
  onState: (active: boolean) => void,
  onLevel: (level: number) => void = () => undefined,
  deviceId = "default",
  processing: AudioProcessing = {
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
  },
  capture?: Capture,
  onLost: () => void = () => undefined,
): Promise<Recording> {
  return (capture ?? (await openCapture(deviceId, processing))).begin(onState, onLevel, onLost);
}

function wavToBase64(samples: Float32Array, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (at: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) =>
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true),
  );
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
