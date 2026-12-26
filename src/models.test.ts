import { describe, expect, it } from "vitest";
import {
  downloadPercent,
  formatBytes,
  interruptedDownloads,
  unloadTextModel,
  unloadWhisperModel,
  type TextModel,
} from "./models";

describe("formatBytes", () => {
  it("formats bytes as gigabytes with two decimals", () => {
    expect(formatBytes(0)).toBe("0.00 GB");
    expect(formatBytes(2_345_000_000)).toBe("2.35 GB");
  });
});

describe("downloadPercent", () => {
  it("returns undefined without progress or total size", () => {
    expect(downloadPercent(undefined)).toBeUndefined();
    expect(downloadPercent({ modelId: "a", downloadedBytes: 10 })).toBeUndefined();
    expect(downloadPercent({ modelId: "a", downloadedBytes: 0, totalBytes: 0 })).toBeUndefined();
  });

  it("rounds the percentage and caps it at 100", () => {
    expect(downloadPercent({ modelId: "a", downloadedBytes: 1, totalBytes: 3 })).toBe(33);
    expect(downloadPercent({ modelId: "a", downloadedBytes: 12, totalBytes: 10 })).toBe(100);
  });
});

describe("interruptedDownloads", () => {
  const base: TextModel = {
    id: "a",
    name: "A",
    description: "",
    sizeMb: 1000,
    installed: false,
    active: false,
    installedBytes: 0,
    partialBytes: 0,
  };

  it("lists only uninstalled models with a partial file and estimates the percentage", () => {
    const partial = { ...base, id: "p", partialBytes: 400_000_000 };
    const installed = { ...base, id: "i", installed: true, partialBytes: 5 };
    const none = { ...base, id: "n" };
    expect(interruptedDownloads([partial, installed, none])).toEqual([
      { model: partial, percent: 40 },
    ]);
  });

  it("caps the estimate below 100 and tolerates an unknown size", () => {
    const over = { ...base, partialBytes: 2_000_000_000 };
    const unknown = { ...base, id: "u", sizeMb: 0, partialBytes: 10 };
    expect(interruptedDownloads([over, unknown]).map((entry) => entry.percent)).toEqual([
      99,
      undefined,
    ]);
  });
});

describe("unloadTextModel", () => {
  it("reports the worker as not loaded after an unload", async () => {
    const result = await unloadTextModel(async () => "unloaded");
    expect(result).toEqual({ loaded: false, message: "Das Textmodell wurde entladen." });
  });

  it("keeps the worker marked as loaded while a generation runs", async () => {
    const result = await unloadTextModel(async () => "busy");
    expect(result.loaded).toBe(true);
  });

  it("reports not loaded when no worker runs", async () => {
    const result = await unloadTextModel(async () => "none");
    expect(result.loaded).toBe(false);
  });
});

describe("unloadWhisperModel", () => {
  it("reports the worker as not loaded after an unload", async () => {
    const result = await unloadWhisperModel(async () => true);
    expect(result).toEqual({ loaded: false, message: "Das Whisper-Modell wurde entladen." });
  });

  it("reports not loaded when no worker runs", async () => {
    const result = await unloadWhisperModel(async () => false);
    expect(result).toEqual({ loaded: false, message: "Das Whisper-Modell ist nicht geladen." });
  });
});
