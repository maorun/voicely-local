import { describe, expect, it, vi } from "vitest";
import {
  applyProfile,
  findProfile,
  lookupProfile,
  noPasteStatus,
  profileToDraft,
  removeProfile,
  sanitizeProfiles,
  saveProfile,
  MAX_PROFILES,
  PROFILE_REWRITE_ACTIONS,
  type AppProfile,
  type ProfileRewriteAction,
  type ProfileSettings,
} from "./appProfiles";
import { polishTranscript } from "./text";

const mail: AppProfile = {
  app: "Mail",
  tone: "professional",
  processing: "strong",
  language: "en",
};
const defaults = {
  tone: "neutral",
  processing: "standard",
  language: "de",
  autoPaste: true,
} as const;

describe("app profiles", () => {
  it("applies the Mail profile when Mail is frontmost", () => {
    const effective = applyProfile(defaults, findProfile([mail], "Mail"));
    expect(effective).toEqual({
      tone: "professional",
      processing: "strong",
      language: "en",
      autoPaste: true,
    });
  });

  it("blocks the automatic paste for a profile with autoPaste off", () => {
    expect(applyProfile(defaults, { ...mail, autoPaste: "off" }).autoPaste).toBe(false);
  });

  it("forces the automatic paste for a profile with autoPaste on", () => {
    expect(
      applyProfile({ ...defaults, autoPaste: false }, { ...mail, autoPaste: "on" }).autoPaste,
    ).toBe(true);
  });

  it("keeps the global paste switch for default and for a missing autoPaste", () => {
    expect(applyProfile(defaults, { ...mail, autoPaste: "default" }).autoPaste).toBe(true);
    expect(applyProfile(defaults, mail).autoPaste).toBe(true);
    expect(applyProfile({ ...defaults, autoPaste: false }, mail).autoPaste).toBe(false);
  });

  it("adds no autoPaste key when neither the settings nor the profile hold a value", () => {
    const { autoPaste: _ignored, ...rest } = defaults;
    const bare: ProfileSettings = rest;
    expect(applyProfile(bare, mail)).not.toHaveProperty("autoPaste");
    expect(applyProfile(bare, { ...mail, autoPaste: "off" }).autoPaste).toBe(false);
  });

  it("saves a profile in the same shape that the reader returns", () => {
    const saved = saveProfile([], { ...mail, autoPaste: "default" }).profiles;
    expect(saved).toEqual([mail]);
    expect(saved).toEqual(sanitizeProfiles(saved));
    expect(saveProfile([], { ...mail, autoPaste: "off" }).profiles).toEqual([
      { ...mail, autoPaste: "off" },
    ]);
  });

  it("names the profile in the status only when the profile blocked the paste", () => {
    expect(noPasteStatus(true, false)).toContain("Profil");
    expect(noPasteStatus(false, false)).not.toContain("Profil");
    expect(noPasteStatus(true, true)).not.toContain("Profil");
  });

  it("keeps an older profile without autoPaste valid and drops an invalid value", () => {
    expect(sanitizeProfiles([mail])).toEqual([mail]);
    expect(sanitizeProfiles([{ ...mail, autoPaste: "off" }])).toEqual([
      { ...mail, autoPaste: "off" },
    ]);
    expect(sanitizeProfiles([{ ...mail, autoPaste: "default" }])).toEqual([mail]);
    expect(sanitizeProfiles([{ ...mail, autoPaste: "maybe" }])).toEqual([]);
  });

  it("validates, persists and applies defaultRewriteAction while sanitizing unknown values to none", () => {
    for (const action of PROFILE_REWRITE_ACTIONS) {
      if (action === "none") {
        expect(sanitizeProfiles([{ ...mail, defaultRewriteAction: action }])).toEqual([mail]);
        expect(saveProfile([], { ...mail, defaultRewriteAction: action }).profiles).toEqual([mail]);
        expect(
          applyProfile(defaults, { ...mail, defaultRewriteAction: action }),
        ).not.toHaveProperty("defaultRewriteAction");
      } else {
        expect(sanitizeProfiles([{ ...mail, defaultRewriteAction: action }])).toEqual([
          { ...mail, defaultRewriteAction: action },
        ]);
        expect(saveProfile([], { ...mail, defaultRewriteAction: action }).profiles).toEqual([
          { ...mail, defaultRewriteAction: action },
        ]);
        expect(
          applyProfile(defaults, { ...mail, defaultRewriteAction: action }).defaultRewriteAction,
        ).toBe(action);
      }
    }
    // Older profiles without defaultRewriteAction stay valid and omit the key.
    expect(sanitizeProfiles([mail])).toEqual([mail]);
    expect(applyProfile(defaults, mail)).not.toHaveProperty("defaultRewriteAction");
    // Unknown values sanitize to "none" (omitted) instead of dropping the profile.
    expect(sanitizeProfiles([{ ...mail, defaultRewriteAction: "translate" }])).toEqual([mail]);
    expect(sanitizeProfiles([{ ...mail, defaultRewriteAction: 42 }])).toEqual([mail]);
    expect(
      saveProfile([], { ...mail, defaultRewriteAction: "bogus" as ProfileRewriteAction }).profiles,
    ).toEqual([mail]);
    expect(
      profileToDraft({ ...mail, defaultRewriteAction: "bogus" as ProfileRewriteAction })
        .defaultRewriteAction,
    ).toBe("none");
    expect(
      applyProfile(defaults, { ...mail, defaultRewriteAction: "bogus" as ProfileRewriteAction }),
    ).not.toHaveProperty("defaultRewriteAction");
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

  it("loads an existing profile into a draft and updates autoPaste without creating a duplicate", () => {
    const slack: AppProfile = {
      app: "Slack",
      tone: "casual",
      processing: "light",
      language: "de",
      autoPaste: "on",
    };
    const initial = [mail, slack];
    const draft = profileToDraft(mail);
    expect(draft).toEqual({ ...mail, autoPaste: "default", defaultRewriteAction: "none" });

    const updated = saveProfile(
      initial,
      { ...draft, autoPaste: "off", defaultRewriteAction: "email" },
      mail.app,
    );
    expect(updated.error).toBeUndefined();
    expect(updated.profiles).toEqual([
      { ...mail, autoPaste: "off", defaultRewriteAction: "email" },
      slack,
    ]);
  });

  it("renames an edited profile in place and rejects renaming into another existing profile", () => {
    const slack: AppProfile = {
      app: "Slack",
      tone: "casual",
      processing: "light",
      language: "de",
    };
    const initial = [mail, slack];

    const renamed = saveProfile(initial, { ...profileToDraft(mail), app: "Apple Mail" }, mail.app);
    expect(renamed.error).toBeUndefined();
    expect(renamed.profiles).toEqual([{ ...mail, app: "Apple Mail" }, slack]);

    const collision = saveProfile(initial, { ...profileToDraft(mail), app: "slack" }, mail.app);
    expect(collision.error).toBeTruthy();
    expect(collision.profiles).toEqual(initial);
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
