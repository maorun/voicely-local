import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type StorageLike } from "./settings";

const SETTINGS_KEY = "voicely-settings";
const MIGRATION_KEY = "voicely-autopaste-default-v2";

function fakeStorage(initial: Record<string, string> = {}): StorageLike & {
  store: Map<string, string>;
} {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("loadSettings", () => {
  it("returns the defaults for an empty store", () => {
    const storage = fakeStorage();
    const settings = loadSettings(storage);
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it("forces auto-paste on once and records the migration", () => {
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ autoPasteEnabled: false }) });
    expect(loadSettings(storage).autoPasteEnabled).toBe(true);
    expect(storage.store.get(MIGRATION_KEY)).toBe("applied");
  });

  it("keeps an explicit auto-paste opt-out after the migration ran", () => {
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ autoPasteEnabled: false }),
      [MIGRATION_KEY]: "applied",
    });
    expect(loadSettings(storage).autoPasteEnabled).toBe(false);
  });

  it("applies the auto-paste migration only on the first load", () => {
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ autoPasteEnabled: false }) });
    expect(loadSettings(storage).autoPasteEnabled).toBe(true);
    saveSettings({ ...DEFAULT_SETTINGS, autoPasteEnabled: false }, storage);
    expect(loadSettings(storage).autoPasteEnabled).toBe(false);
  });

  it("throws on malformed stored JSON, as the inline loader did before", () => {
    const storage = fakeStorage({ [SETTINGS_KEY]: "{not json" });
    expect(() => loadSettings(storage)).toThrow(SyntaxError);
  });

  it("drops invalid and duplicate app profiles", () => {
    const valid = { app: "Mail", tone: "casual", processing: "light", language: "de" };
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({
        appProfiles: [
          valid,
          { ...valid, app: " mail " },
          { app: "Bad", tone: "loud", processing: "light", language: "de" },
          "not a profile",
        ],
      }),
    });
    expect(loadSettings(storage).appProfiles).toEqual([valid]);
  });

  it("falls back to an empty list for non-array profiles and vocabulary", () => {
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ appProfiles: "x", whisperVocabulary: 5 }),
    });
    const settings = loadSettings(storage);
    expect(settings.appProfiles).toEqual([]);
    expect(settings.whisperVocabulary).toEqual([]);
  });

  it("sanitizes stored user actions", () => {
    const valid = { id: "a", name: "Bug", instruction: "Schreibe einen Bug-Report." };
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({
        userActions: [valid, { id: "b", name: "", instruction: "x" }],
      }),
    });
    expect(loadSettings(storage).userActions).toEqual([valid]);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: '{"userActions":"x"}' })).userActions,
    ).toEqual([]);
  });

  it("keeps an unknown stored field and the known fields", () => {
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ language: "en", futureFlag: 42 }),
    });
    const settings = loadSettings(storage) as Record<string, unknown>;
    expect(settings.futureFlag).toBe(42);
    expect(settings.language).toBe("en");
    expect(settings.tone).toBe(DEFAULT_SETTINGS.tone);
  });
});

describe("saveSettings", () => {
  it("round-trips through loadSettings", () => {
    const storage = fakeStorage({ [MIGRATION_KEY]: "applied" });
    const changed = { ...DEFAULT_SETTINGS, language: "fr", autoPasteEnabled: false };
    saveSettings(changed, storage);
    expect(loadSettings(storage)).toEqual(changed);
  });
});
