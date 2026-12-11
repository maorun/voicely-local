import { describe, expect, it, vi } from "vitest";
import { cancelTarget, DictationRun, isCancelKey, rewriteOutcome } from "./cancelDictation";

describe("cancel target", () => {
  it("picks the running stage in a fixed order", () => {
    expect(cancelTarget({ recording: true, processing: false, rewriting: false })).toBe(
      "recording",
    );
    expect(cancelTarget({ recording: false, processing: true, rewriting: false })).toBe(
      "processing",
    );
    expect(cancelTarget({ recording: false, processing: false, rewriting: true })).toBe("rewrite");
    expect(cancelTarget({ recording: true, processing: true, rewriting: true })).toBe("recording");
  });

  it("does nothing when no dictation or rewrite runs", () => {
    expect(cancelTarget({ recording: false, processing: false, rewriting: false })).toBeNull();
  });
});

describe("cancel key", () => {
  it("accepts a plain Escape only", () => {
    expect(isCancelKey({ key: "Escape" })).toBe(true);
    expect(isCancelKey({ key: "Enter" })).toBe(false);
    expect(isCancelKey({ key: "Escape", defaultPrevented: true })).toBe(false);
    expect(isCancelKey({ key: "Escape", isComposing: true })).toBe(false);
  });
});

describe("rewrite outcome", () => {
  it("keeps the text before the rewrite after a cancel, even when the rewrite delivered a result", () => {
    expect(rewriteOutcome({ cancelled: true, source: "alt", rewritten: "neu" }).text).toBe("alt");
    expect(rewriteOutcome({ cancelled: true, source: "alt", error: "abgebrochen" })).toEqual({
      text: "alt",
      status: "Umformulierung abgebrochen — der Text bleibt unverändert",
    });
  });

  it("restores the source after an error and uses the result after a success", () => {
    expect(rewriteOutcome({ cancelled: false, source: "alt", error: "Fehler" })).toEqual({
      text: "alt",
      status: "Fehler",
    });
    expect(rewriteOutcome({ cancelled: false, source: "alt", rewritten: "neu" })).toEqual({
      text: "neu",
      status: "Text lokal umformuliert",
    });
  });
});

describe("dictation run", () => {
  it("marks the run as cancelled and stops each running native request", async () => {
    const cancelNative = vi.fn().mockResolvedValue(undefined);
    const ids = ["t1", "r1"];
    const run = new DictationRun(cancelNative, () => ids.shift() as string);
    expect(run.begin("cancel_local_transcription")).toBe("t1");
    expect(run.begin("cancel_local_rewrite")).toBe("r1");
    await run.cancel();
    expect(run.cancelled).toBe(true);
    expect(cancelNative).toHaveBeenCalledWith("cancel_local_transcription", "t1");
    expect(cancelNative).toHaveBeenCalledWith("cancel_local_rewrite", "r1");
  });

  it("does not stop a request that already finished", async () => {
    const cancelNative = vi.fn().mockResolvedValue(undefined);
    const run = new DictationRun(cancelNative, () => "t1");
    run.end(run.begin("cancel_local_transcription"));
    await run.cancel();
    expect(run.cancelled).toBe(true);
    expect(cancelNative).not.toHaveBeenCalled();
  });

  it("refuses the commit after a cancel", async () => {
    const run = new DictationRun(
      () => Promise.resolve(),
      () => "t1",
    );
    await run.cancel();
    expect(run.commit()).toBe(false);
  });

  it("ignores a late cancel after the commit", async () => {
    const cancelNative = vi.fn().mockResolvedValue(undefined);
    const run = new DictationRun(cancelNative, () => "t1");
    run.begin("cancel_local_transcription");
    expect(run.commit()).toBe(true);
    await run.cancel();
    expect(run.cancelled).toBe(false);
    expect(cancelNative).not.toHaveBeenCalled();
  });

  it("ignores a failed native cancel", async () => {
    const run = new DictationRun(
      () => Promise.reject(new Error("worker gone")),
      () => "t1",
    );
    run.begin("cancel_local_transcription");
    await expect(run.cancel()).resolves.toBeUndefined();
    expect(run.cancelled).toBe(true);
  });
});
