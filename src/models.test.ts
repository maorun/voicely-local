import { describe, expect, it } from "vitest";
import {
  downloadPercent,
  formatBytes,
  interruptedDownloads,
  totalModelStorageBytes,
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

describe("totalModelStorageBytes", () => {
  it("returns 0 when no optional models are installed or partially downloaded", () => {
    expect(totalModelStorageBytes([], [])).toBe(0);
    expect(
      totalModelStorageBytes(
        [{ installedBytes: 0, partialBytes: 0 }],
        [{ installedBytes: 0, partialBytes: 0 }],
      ),
    ).toBe(0);
  });

  it("sums installed and partial bytes across Whisper and text model lists", () => {
    const whisper = [
      { installedBytes: 500_000_000, partialBytes: 0 },
      { installedBytes: 0, partialBytes: 120_000_000 },
    ];
    const text = [
      { installedBytes: 1_500_000_000, partialBytes: 0 },
      { installedBytes: 250_000_000, partialBytes: 80_000_000 },
    ];
    expect(totalModelStorageBytes(whisper, text)).toBe(2_450_000_000);
  });

  it("ignores undefined, negative, NaN and infinite byte values", () => {
    const whisper = [
      { installedBytes: undefined, partialBytes: -100 },
      { installedBytes: Number.NaN, partialBytes: Number.POSITIVE_INFINITY },
      { installedBytes: 300_000_000 },
    ];
    const text = [
      { installedBytes: Number.NEGATIVE_INFINITY, partialBytes: Number.NaN },
      { partialBytes: 50_000_000 },
    ];
    expect(totalModelStorageBytes(whisper, text)).toBe(350_000_000);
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
