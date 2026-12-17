import { describe, expect, it } from "vitest";
import {
  appLabel,
  pasteTargetLabel,
  pasteTargetOptions,
  pruneStalePasteTarget,
  resolvePasteTarget,
} from "./pasteTarget";

const apps = [
  { phrase: "öffne notion", appPath: "/Applications/Notion.app" },
  { phrase: "notion", appPath: "/Applications/Notion.app" },
  { phrase: "öffne notizen", appPath: "/Applications/Notes.app" },
];

describe("resolvePasteTarget", () => {
  it("keeps the frontmost app when no target app is selected", () => {
    expect(resolvePasteTarget("", apps).targetAppPath).toBeNull();
    expect(resolvePasteTarget("   ", apps).targetAppPath).toBeNull();
  });
  it("passes the selected app and the unique allowlist", () => {
    expect(resolvePasteTarget("/Applications/Notes.app", apps)).toEqual({
      targetAppPath: "/Applications/Notes.app",
      allowedApps: ["/Applications/Notion.app", "/Applications/Notes.app"],
    });
  });
});

describe("pasteTargetOptions", () => {
  it("lists each app once with its name", () => {
    expect(pasteTargetOptions(apps)).toEqual([
      { path: "/Applications/Notion.app", label: "Notion" },
      { path: "/Applications/Notes.app", label: "Notes" },
    ]);
  });
});

describe("appLabel", () => {
  it("drops the folder and the .app suffix", () => {
    expect(appLabel("/Applications/Notes.app")).toBe("Notes");
    expect(appLabel("/Users/me/Applications/Google Chrome.app/")).toBe("Google Chrome");
  });
});

describe("pasteTargetLabel", () => {
  it("names the selected app and returns null for the frontmost app", () => {
    expect(pasteTargetLabel("/Applications/Notes.app")).toBe("Notes");
    expect(pasteTargetLabel("  ")).toBeNull();
  });
});

describe("pruneStalePasteTarget", () => {
  it("keeps a listed target and clears a removed or empty one", () => {
    expect(pruneStalePasteTarget("/Applications/Notes.app", apps)).toBe("/Applications/Notes.app");
    expect(pruneStalePasteTarget("/Applications/Notes.app", [apps[0]])).toBe("");
    expect(pruneStalePasteTarget("", apps)).toBe("");
  });
});
