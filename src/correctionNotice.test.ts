import { describe, expect, it } from "vitest";
import { detectCorrection } from "./correctionNotice";

describe("detectCorrection", () => {
  it("reports a local rewrite that changed the text", () => {
    expect(detectCorrection("Treffen um drei, nein, um vier", "Treffen um drei, nein, um vier.", "Treffen um vier.")).toEqual({ before: "Treffen um drei, nein, um vier.", after: "Treffen um vier." });
  });
  it("reports a resolved time correction", () => {
    expect(detectCorrection("Treffen um 3 Uhr ich meine 4 Uhr", "Treffen um 4 Uhr.", "Treffen um 4 Uhr.")).not.toBeNull();
  });
  it("ignores text without a spoken correction", () => {
    expect(detectCorrection("Hallo Welt", "Hallo Welt.", "Hallo Welt!")).toBeNull();
  });
  it("ignores a marker word that changed nothing", () => {
    expect(detectCorrection("Nein danke", "Nein danke.", "Nein danke.")).toBeNull();
  });
});
