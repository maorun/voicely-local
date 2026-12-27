import { describe, expect, it } from "vitest";
import { matchingSettingsSections, SETTINGS_SECTIONS } from "./settingsSearch";

describe("matchingSettingsSections", () => {
  it("returns all sections for an empty or whitespace-only query", () => {
    const allIds = SETTINGS_SECTIONS.map((section) => section.id);
    expect([...matchingSettingsSections("")]).toEqual(allIds);
    expect([...matchingSettingsSections("   ")]).toEqual(allIds);
  });

  it("matches German and English keywords to the expected sections", () => {
    expect([...matchingSettingsSections("Mikrofon")]).toEqual(["recordingAndPermissions"]);
    expect([...matchingSettingsSections("microphone")]).toEqual(["recordingAndPermissions"]);
    expect(matchingSettingsSections("Auto-Paste")).toEqual(
      new Set(["voiceCommands", "recordingAndPermissions"]),
    );
    expect(matchingSettingsSections("auto paste")).toEqual(
      new Set(["voiceCommands", "recordingAndPermissions"]),
    );
    expect([...matchingSettingsSections("Wörterbuch")]).toEqual(["languageAndPrivacy"]);
    expect([...matchingSettingsSections("Dictionary")]).toEqual(["languageAndPrivacy"]);
    expect(matchingSettingsSections("Whisper")).toEqual(new Set(["models", "languageAndPrivacy"]));
    expect([...matchingSettingsSections("Qwen")]).toEqual(["models"]);
    expect([...matchingSettingsSections("WLAN")]).toEqual(["models"]);
    expect([...matchingSettingsSections("Hindsight")]).toEqual(["languageAndPrivacy"]);
    expect([...matchingSettingsSections("Dark Mode")]).toEqual(["recordingAndPermissions"]);
    expect([...matchingSettingsSections("Backup")]).toEqual(["backup"]);
    expect([...matchingSettingsSections("Export")]).toEqual(["backup"]);
    expect([...matchingSettingsSections("Zurücksetzen")]).toEqual(["backup"]);
  });

  it("returns an empty set for an unknown query", () => {
    expect(matchingSettingsSections("unbekannter-begriff-xyz").size).toBe(0);
  });
});
