import { describe, expect, it, vi } from "vitest";
import {
  clampCueVolume,
  CUE_TIMEOUT_MARGIN_MS,
  CUE_TONES,
  createCuePlayer,
  DEFAULT_CUE_VOLUME,
  MAX_CUE_VOLUME,
  MIN_CUE_VOLUME,
  preRollStreamWanted,
  selectPreRoll,
} from "./cues";

function recorder() {
  const tones: Array<[number, number, number | undefined]> = [];
  return {
    tones,
    output: async (frequencyHz: number, durationMs: number, volume?: number) => {
      tones.push([frequencyHz, durationMs, volume]);
    },
  };
}

describe("createCuePlayer", () => {
  it("plays the start tone once with the setting on", async () => {
    const out = recorder();
    await createCuePlayer(() => true, out.output)("start");
    expect(out.tones).toEqual([
      [CUE_TONES.start.frequencyHz, CUE_TONES.start.durationMs, DEFAULT_CUE_VOLUME],
    ]);
  });

  it("plays no tone with the setting off", async () => {
    const out = recorder();
    const play = createCuePlayer(() => false, out.output);
    await play("start");
    await play("stop");
    expect(out.tones).toEqual([]);
  });

  it("reads the setting at each call", async () => {
    const out = recorder();
    let on = false;
    const play = createCuePlayer(() => on, out.output);
    await play("start");
    on = true;
    await play("stop");
    expect(out.tones).toEqual([
      [CUE_TONES.stop.frequencyHz, CUE_TONES.stop.durationMs, DEFAULT_CUE_VOLUME],
    ]);
  });

  it("passes the configured and clamped volume to the tone output", async () => {
    const out = recorder();
    let volume = 0.35;
    const play = createCuePlayer(
      () => true,
      out.output,
      () => volume,
    );
    await play("start");
    volume = 0.9;
    await play("stop");
    volume = -0.2;
    await play("start");
    expect(out.tones).toEqual([
      [CUE_TONES.start.frequencyHz, CUE_TONES.start.durationMs, 0.35],
      [CUE_TONES.stop.frequencyHz, CUE_TONES.stop.durationMs, MAX_CUE_VOLUME],
      [CUE_TONES.start.frequencyHz, CUE_TONES.start.durationMs, MIN_CUE_VOLUME],
    ]);
  });

  it("clears the timeout after a normal tone", async () => {
    vi.useFakeTimers();
    try {
      await createCuePlayer(
        () => true,
        async () => undefined,
      )("start");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting for an output that never ends", async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const play = createCuePlayer(
        () => true,
        () => new Promise<void>(() => undefined),
      );
      void play("start").then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(CUE_TONES.start.durationMs + CUE_TIMEOUT_MARGIN_MS);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("swallows an output failure", async () => {
    const play = createCuePlayer(
      () => true,
      async () => {
        throw new Error("no output");
      },
    );
    await expect(play("start")).resolves.toBeUndefined();
  });
});

describe("clampCueVolume", () => {
  it("keeps finite values within bounds", () => {
    expect(clampCueVolume(MIN_CUE_VOLUME)).toBe(MIN_CUE_VOLUME);
    expect(clampCueVolume(DEFAULT_CUE_VOLUME)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume(0.3)).toBe(0.3);
    expect(clampCueVolume(MAX_CUE_VOLUME)).toBe(MAX_CUE_VOLUME);
  });

  it("clamps out-of-range numbers into the allowed gain range", () => {
    expect(clampCueVolume(-1)).toBe(MIN_CUE_VOLUME);
    expect(clampCueVolume(0)).toBe(MIN_CUE_VOLUME);
    expect(clampCueVolume(0.01)).toBe(MIN_CUE_VOLUME);
    expect(clampCueVolume(0.8)).toBe(MAX_CUE_VOLUME);
    expect(clampCueVolume(5)).toBe(MAX_CUE_VOLUME);
  });

  it("returns the default volume for non-finite or non-numeric values", () => {
    expect(clampCueVolume(Number.NaN)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume(Number.POSITIVE_INFINITY)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume(undefined)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume(null)).toBe(DEFAULT_CUE_VOLUME);
    expect(clampCueVolume("0.2")).toBe(DEFAULT_CUE_VOLUME);
  });
});

describe("selectPreRoll", () => {
  const live = { isLive: () => true };
  const dead = { isLive: () => false };

  it("keeps a live pre-roll with the sound off", () => {
    expect(selectPreRoll(live, false)).toBe(live);
  });

  it("drops a live pre-roll with the sound on", () => {
    expect(selectPreRoll(live, true)).toBeUndefined();
  });

  it("drops a dead or missing pre-roll", () => {
    expect(selectPreRoll(dead, false)).toBeUndefined();
    expect(selectPreRoll(null, false)).toBeUndefined();
  });
});

describe("preRollStreamWanted", () => {
  it("opens the stream only with the pre-roll on and the sound off", () => {
    expect(preRollStreamWanted(true, false)).toBe(true);
    expect(preRollStreamWanted(true, true)).toBe(false);
    expect(preRollStreamWanted(false, false)).toBe(false);
    expect(preRollStreamWanted(false, true)).toBe(false);
  });
});
