import { describe, expect, it } from "vitest";
import { downloadPercent, formatBytes } from "./models";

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
