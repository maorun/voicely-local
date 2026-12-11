import { describe, expect, it } from "vitest";
import { isTrayAction, trayRoute, trayStateFor } from "./trayState";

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
});
