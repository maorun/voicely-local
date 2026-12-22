import { describe, expect, it } from "vitest";
import {
  formatElapsed,
  isDictationPhase,
  overlayView,
  recordingLimitWarningActive,
} from "./dictationPhase";

describe("dictation phase", () => {
  it("shows the level meter and the cancel action while recording", () => {
    const view = overlayView("listening");
    expect(view.showLevelMeter).toBe(true);
    expect(view.showSpinner).toBe(false);
    expect(view.showCancel).toBe(true);
    expect(view.headline).toBe("Ich höre zu");
  });

  it("marks local processing after the recording stopped and keeps the cancel action", () => {
    const view = overlayView("processing");
    expect(view.showSpinner).toBe(true);
    expect(view.showLevelMeter).toBe(false);
    expect(view.showCancel).toBe(true);
    expect(view.headline).toContain("verarbeitet");
  });

  it("accepts only known phases from the event payload", () => {
    expect(isDictationPhase("processing")).toBe(true);
    expect(isDictationPhase("listening")).toBe(true);
    expect(isDictationPhase("idle")).toBe(true);
    expect(isDictationPhase("paused")).toBe(false);
    expect(isDictationPhase(undefined)).toBe(false);
  });

  it("formats the elapsed recording time as minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(999)).toBe("0:00");
    expect(formatElapsed(7_400)).toBe("0:07");
    expect(formatElapsed(65_000)).toBe("1:05");
    expect(formatElapsed(-5)).toBe("0:00");
    expect(formatElapsed(Number.NaN)).toBe("0:00");
  });

  it("keeps the listening layout while idle", () => {
    expect(overlayView("idle")).toEqual(overlayView("listening"));
  });
});

describe("recordingLimitWarningActive", () => {
  it("activates exactly 30 seconds before the configured maximum length", () => {
    expect(recordingLimitWarningActive(569_999, 600)).toBe(false);
    expect(recordingLimitWarningActive(570_000, 600)).toBe(true);
    expect(recordingLimitWarningActive(599_999, 600)).toBe(true);
  });

  it("stops warning once the limit itself is reached, so the stop message can take over", () => {
    expect(recordingLimitWarningActive(600_000, 600)).toBe(false);
    expect(recordingLimitWarningActive(700_000, 600)).toBe(false);
  });

  it("never warns without a configured, positive maximum", () => {
    expect(recordingLimitWarningActive(1_000_000, undefined)).toBe(false);
    expect(recordingLimitWarningActive(1_000_000, 0)).toBe(false);
    expect(recordingLimitWarningActive(1_000_000, -5)).toBe(false);
  });
});
