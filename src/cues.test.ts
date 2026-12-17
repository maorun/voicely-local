import { describe, expect, it, vi } from "vitest";
import {
  CUE_TIMEOUT_MARGIN_MS,
  CUE_TONES,
  createCuePlayer,
  preRollStreamWanted,
  selectPreRoll,
} from "./cues";

function recorder() {
  const tones: Array<[number, number]> = [];
  return {
    tones,
    output: async (frequencyHz: number, durationMs: number) => {
      tones.push([frequencyHz, durationMs]);
    },
  };
}

describe("createCuePlayer", () => {
  it("plays the start tone once with the setting on", async () => {
    const out = recorder();
    await createCuePlayer(() => true, out.output)("start");
    expect(out.tones).toEqual([[CUE_TONES.start.frequencyHz, CUE_TONES.start.durationMs]]);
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
    expect(out.tones).toEqual([[CUE_TONES.stop.frequencyHz, CUE_TONES.stop.durationMs]]);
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
