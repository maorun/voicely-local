import { describe, expect, it, vi } from "vitest";
import {
  applyProfile,
  findProfile,
  lookupProfile,
  removeProfile,
  sanitizeProfiles,
  saveProfile,
  MAX_PROFILES,
  type AppProfile,
} from "./appProfiles";
import { polishTranscript } from "./text";

const mail: AppProfile = {
  app: "Mail",
  tone: "professional",
  processing: "strong",
  language: "en",
};
const defaults = { tone: "neutral", processing: "standard", language: "de" } as const;

describe("app profiles", () => {
  it("applies the Mail profile when Mail is frontmost", () => {
    const effective = applyProfile(defaults, findProfile([mail], "Mail"));
    expect(effective).toEqual({ tone: "professional", processing: "strong", language: "en" });
  });

  it("uses the default settings for an app without a profile", () => {
    expect(findProfile([mail], "Slack")).toBeNull();
    expect(applyProfile(defaults, findProfile([mail], "Slack"))).toBe(defaults);
    expect(applyProfile(defaults, findProfile([mail], null))).toBe(defaults);
    expect(applyProfile(defaults, findProfile([mail], "  "))).toBe(defaults);
  });

  it("matches the whole app name without case or whitespace sensitivity", () => {
    expect(findProfile([mail], " mail\n")).toBe(mail);
    expect(findProfile([mail], "Mailspring")).toBeNull();
    expect(findProfile([mail], "Mai")).toBeNull();
  });

  it("changes the polished text through the selected tone", () => {
    const text = "hi danke dir";
    const defaultOutput = polishTranscript(text, defaults.tone, defaults.processing, "", "de");
    const effective = applyProfile(defaults, findProfile([mail], "Mail"));
    const profileOutput = polishTranscript(text, effective.tone, effective.processing, "", "de");
    expect(profileOutput).toBe(polishTranscript(text, "professional", "strong", "", "de"));
    expect(profileOutput).toContain("Guten Tag");
    expect(profileOutput).not.toBe(defaultOutput);
  });

  it("drops invalid and duplicate profiles when it reads persisted data", () => {
    const loaded = sanitizeProfiles([
      mail,
      { ...mail, app: "mail", tone: "casual" },
      { app: "", tone: "neutral", processing: "light", language: "de" },
      { ...mail, app: "Notes", tone: "loud" },
      { ...mail, app: "Pages", language: "xx" },
      "text",
      null,
    ]);
    expect(loaded).toEqual([mail]);
    expect(sanitizeProfiles("nope")).toEqual([]);
    expect(sanitizeProfiles(undefined)).toEqual([]);
  });

  it("keeps the order of valid profiles and caps the persisted list", () => {
    const names = ["Slack", "Mail", "Notes"];
    expect(
      sanitizeProfiles(names.map((app) => ({ ...mail, app }))).map((profile) => profile.app),
    ).toEqual(names);
    const many = Array.from({ length: MAX_PROFILES + 10 }, (_, index) => ({
      ...mail,
      app: `App ${index}`,
    }));
    const loaded = sanitizeProfiles(many);
    expect(loaded).toHaveLength(MAX_PROFILES);
    expect(loaded[0].app).toBe("App 0");
    expect(loaded[MAX_PROFILES - 1].app).toBe(`App ${MAX_PROFILES - 1}`);
  });

  it("adds, replaces and removes a profile by app name", () => {
    const added = saveProfile([], mail);
    expect(added).toEqual({ profiles: [mail] });
    const replaced = saveProfile(added.profiles, { ...mail, app: " MAIL ", tone: "casual" });
    expect(replaced.profiles).toEqual([{ ...mail, app: "MAIL", tone: "casual" }]);
    expect(removeProfile(replaced.profiles, "mail")).toEqual([]);
  });

  it("rejects an empty app name and keeps the list unchanged", () => {
    const result = saveProfile([mail], { ...mail, app: "   " });
    expect(result.error).toBeTruthy();
    expect(result.profiles).toEqual([mail]);
  });

  it("limits the number of profiles", () => {
    let profiles: AppProfile[] = [];
    for (let index = 0; index < MAX_PROFILES; index += 1)
      profiles = saveProfile(profiles, { ...mail, app: `App ${index}` }).profiles;
    const result = saveProfile(profiles, { ...mail, app: "One more" });
    expect(result.error).toBeTruthy();
    expect(result.profiles).toHaveLength(MAX_PROFILES);
  });

  describe("lookupProfile", () => {
    it("returns the profile of the frontmost app", async () => {
      await expect(lookupProfile(async () => "Mail", [mail])).resolves.toBe(mail);
      await expect(lookupProfile(async () => "Slack", [mail])).resolves.toBeNull();
    });

    it("never calls the lookup without profiles", async () => {
      const lookup = vi.fn(async () => "Mail");
      await expect(lookupProfile(lookup, [])).resolves.toBeNull();
      expect(lookup).not.toHaveBeenCalled();
    });

    it("maps a failing lookup to the defaults", async () => {
      await expect(
        lookupProfile(() => Promise.reject(new Error("denied")), [mail]),
      ).resolves.toBeNull();
    });

    it("maps a slow lookup to the defaults after the timeout", async () => {
      vi.useFakeTimers();
      try {
        const pending = lookupProfile(
          () => new Promise<string | null>(() => undefined),
          [mail],
          1500,
        );
        await vi.advanceTimersByTimeAsync(1500);
        await expect(pending).resolves.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
