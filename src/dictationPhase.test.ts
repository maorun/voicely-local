import { describe, expect, it } from "vitest";
import { isDictationPhase, overlayView } from "./dictationPhase";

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
    expect(isDictationPhase("paused")).toBe(false);
    expect(isDictationPhase(undefined)).toBe(false);
  });
});
