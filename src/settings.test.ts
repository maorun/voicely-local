import { describe, expect, it } from "vitest";
import { DEFAULT_CUE_VOLUME, MAX_CUE_VOLUME, MIN_CUE_VOLUME } from "./cues";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  RESET_SETTINGS_CONFIRMATION,
  resetSettingsToDefaults,
  saveSettings,
  type StorageLike,
} from "./settings";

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

  it("enables the recording sound by default and keeps an explicit opt-out", () => {
    expect(loadSettings(fakeStorage()).recordingSoundEnabled).toBe(true);
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ recordingSoundEnabled: false }),
    });
    expect(loadSettings(storage).recordingSoundEnabled).toBe(false);
  });

  it("defaults the recording sound volume and clamps out-of-range or invalid values", () => {
    expect(DEFAULT_SETTINGS.recordingSoundVolume).toBe(DEFAULT_CUE_VOLUME);
    expect(loadSettings(fakeStorage()).recordingSoundVolume).toBe(DEFAULT_CUE_VOLUME);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ recordingSoundVolume: 0.35 }) }))
        .recordingSoundVolume,
    ).toBe(0.35);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ recordingSoundVolume: 0.01 }) }))
        .recordingSoundVolume,
    ).toBe(MIN_CUE_VOLUME);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ recordingSoundVolume: 2 }) }))
        .recordingSoundVolume,
    ).toBe(MAX_CUE_VOLUME);
    const invalid = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ recordingSoundVolume: "loud" }),
    });
    expect(loadSettings(invalid).recordingSoundVolume).toBe(DEFAULT_CUE_VOLUME);
  });

  it("defaults to the frontmost app and drops a non-string paste target", () => {
    expect(loadSettings(fakeStorage()).pasteTargetAppPath).toBe("");
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ pasteTargetAppPath: 5 }) });
    expect(loadSettings(storage).pasteTargetAppPath).toBe("");
  });

  it("keeps the pre-roll of an existing user by switching the new sound off", () => {
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ preRollEnabled: true }) });
    const settings = loadSettings(storage);
    expect(settings.preRollEnabled).toBe(true);
    expect(settings.recordingSoundEnabled).toBe(false);
  });

  it("respects an explicit sound choice together with the pre-roll", () => {
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({ preRollEnabled: true, recordingSoundEnabled: true }),
    });
    expect(loadSettings(storage).recordingSoundEnabled).toBe(true);
  });

  it.each(["null", "5", "[]", "true"])("loads the defaults for the stored value %s", (raw) => {
    const settings = loadSettings(fakeStorage({ [SETTINGS_KEY]: raw }));
    expect(settings.recordingSoundEnabled).toBe(true);
    expect(settings.preRollEnabled).toBe(false);
  });

  it("keeps the insert at the cursor off by default", () => {
    expect(DEFAULT_SETTINGS.insertAtCursorEnabled).toBe(false);
    expect(loadSettings(fakeStorage({})).insertAtCursorEnabled).toBe(false);
  });

  it("defaults auto-copy to false, persists true, and falls back for non-boolean values", () => {
    expect(DEFAULT_SETTINGS.autoCopyEnabled).toBe(false);
    expect(loadSettings(fakeStorage({})).autoCopyEnabled).toBe(false);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ autoCopyEnabled: true }) }))
        .autoCopyEnabled,
    ).toBe(true);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ autoCopyEnabled: "yes" }) }))
        .autoCopyEnabled,
    ).toBe(false);
  });

  it("falls back to 5 minutes for an invalid text model idle time", () => {
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ textModelIdleMinutes: 7 }) });
    expect(loadSettings(storage).textModelIdleMinutes).toBe(5);
    const kept = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ textModelIdleMinutes: 15 }) });
    expect(loadSettings(kept).textModelIdleMinutes).toBe(15);
  });

  it("defaults the Whisper idle time to 5 minutes and falls back for an invalid value", () => {
    expect(DEFAULT_SETTINGS.whisperIdleMinutes).toBe(5);
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ whisperIdleMinutes: 7 }) });
    expect(loadSettings(storage).whisperIdleMinutes).toBe(5);
    const kept = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ whisperIdleMinutes: 1 }) });
    expect(loadSettings(kept).whisperIdleMinutes).toBe(1);
    const fifteen = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ whisperIdleMinutes: 15 }) });
    expect(loadSettings(fifteen).whisperIdleMinutes).toBe(15);
  });

  it("defaults the maximum recording length to 10 minutes and falls back for an invalid value", () => {
    expect(DEFAULT_SETTINGS.maxRecordingMinutes).toBe(10);
    const storage = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ maxRecordingMinutes: 7 }) });
    expect(loadSettings(storage).maxRecordingMinutes).toBe(10);
    const kept = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ maxRecordingMinutes: 30 }) });
    expect(loadSettings(kept).maxRecordingMinutes).toBe(30);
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

  it("defaults overlay placement and sanitizes invalid placement and position", () => {
    expect(DEFAULT_SETTINGS.overlayPlacement).toBe("activeWindow");
    expect(DEFAULT_SETTINGS.overlayPosition).toBeNull();

    const valid = loadSettings(
      fakeStorage({
        [SETTINGS_KEY]: JSON.stringify({
          overlayPlacement: "rememberPosition",
          overlayPosition: { x: 420, y: 680 },
        }),
      }),
    );
    expect(valid.overlayPlacement).toBe("rememberPosition");
    expect(valid.overlayPosition).toEqual({ x: 420, y: 680 });

    const invalid = loadSettings(
      fakeStorage({
        [SETTINGS_KEY]: JSON.stringify({
          overlayPlacement: "floating",
          overlayPosition: { x: "bad", y: 10 },
        }),
      }),
    );
    expect(invalid.overlayPlacement).toBe("activeWindow");
    expect(invalid.overlayPosition).toBeNull();

    const nonObject = loadSettings(
      fakeStorage({
        [SETTINGS_KEY]: JSON.stringify({ overlayPosition: [10, 20] }),
      }),
    );
    expect(nonObject.overlayPosition).toBeNull();
  });

  it("defaults appearance to system and falls back for invalid values", () => {
    expect(DEFAULT_SETTINGS.appearance).toBe("system");
    expect(loadSettings(fakeStorage()).appearance).toBe("system");
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ appearance: "light" }) }))
        .appearance,
    ).toBe("light");
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ appearance: "dark" }) }))
        .appearance,
    ).toBe("dark");
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ appearance: "sepia" }) }))
        .appearance,
    ).toBe("system");
    expect(
      loadSettings(fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ appearance: 42 }) })).appearance,
    ).toBe("system");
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

describe("resetSettingsToDefaults", () => {
  it("restores DEFAULT_SETTINGS while keeping history and onboarding untouched", () => {
    const historyJson = JSON.stringify([{ id: "1", text: "Hallo Welt" }]);
    const storage = fakeStorage({
      [SETTINGS_KEY]: JSON.stringify({
        language: "en",
        tone: "casual",
        shortcut: "CommandOrControl+Shift+X",
        commandShortcut: "CommandOrControl+Alt+X",
        dictionary: "foo -> bar",
        whisperVocabulary: ["Voicely"],
        autoPasteEnabled: false,
        appearance: "dark",
      }),
      [MIGRATION_KEY]: "applied",
      "voicely-dictation-history": historyJson,
      "voicely-onboarding-completed": "true",
    });

    const restored = resetSettingsToDefaults(storage);

    expect(restored).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(storage.store.get("voicely-dictation-history")).toBe(historyJson);
    expect(storage.store.get("voicely-onboarding-completed")).toBe("true");
    expect(RESET_SETTINGS_CONFIRMATION).toContain("Standardwerte");
  });

  it("returns a fresh clone so mutating the result does not mutate DEFAULT_SETTINGS", () => {
    const storage = fakeStorage();
    const restored = resetSettingsToDefaults(storage);

    restored.whisperVocabulary.push("TestTerm");
    restored.audioProcessing.noiseSuppression = false;
    restored.customAppCommands.push({ phrase: "mail", appPath: "/System/Applications/Mail.app" });

    expect(DEFAULT_SETTINGS.whisperVocabulary).toEqual([]);
    expect(DEFAULT_SETTINGS.audioProcessing.noiseSuppression).toBe(true);
    expect(DEFAULT_SETTINGS.customAppCommands).toEqual([]);
  });
});
