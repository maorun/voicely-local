import { describe, expect, it } from "vitest";
import { DEFAULT_CUE_VOLUME, MAX_CUE_VOLUME, MIN_CUE_VOLUME } from "./cues";
import { DEFAULT_SETTINGS, type Settings } from "./settings";
import {
  applyImportedSettings,
  buildSettingsExport,
  parseSettingsImport,
  TRANSFER_KEYS,
} from "./settingsTransfer";
import { ShortcutRegistration, type GlobalShortcutApi } from "./shortcuts";

const wrap = (settings: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ app: "voicely-local", version: 1, settings, ...extra });

function imported(text: string) {
  const result = parseSettingsImport(text);
  expect(result.ok).toBe(true);
  return result as Extract<typeof result, { ok: true }>;
}

describe("buildSettingsExport", () => {
  it("round-trips the transferable settings", () => {
    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      tone: "casual",
      dictionary: "Voicely => Voicely",
      shortcut: "Control+Alt+K",
      customAppCommands: [{ phrase: "Notizen", appPath: "/Applications/Notes.app" }],
      pasteTargetAppPath: "/Applications/Notes.app",
      whisperVocabulary: ["Tauri"],
    };
    const result = imported(buildSettingsExport(custom));
    for (const key of TRANSFER_KEYS) expect(result.settings[key]).toEqual(custom[key]);
    expect(result.ignored).toEqual([]);
  });

  it("keeps the paste target only when an imported app command lists it", () => {
    const commands = [{ phrase: "Notizen", appPath: "/Applications/Notes.app" }];
    const listed = imported(
      wrap({ customAppCommands: commands, pasteTargetAppPath: "/Applications/Notes.app" }),
    );
    expect(listed.settings.pasteTargetAppPath).toBe("/Applications/Notes.app");
    const unlisted = imported(
      wrap({ customAppCommands: commands, pasteTargetAppPath: "/Applications/Other.app" }),
    );
    expect(unlisted.settings.pasteTargetAppPath).toBe("");
    expect(
      imported(wrap({ pasteTargetAppPath: "/Applications/Notes.app" })).settings.pasteTargetAppPath,
    ).toBe("");
    expect(
      imported(wrap({ customAppCommands: commands, pasteTargetAppPath: 7 })).settings
        .pasteTargetAppPath,
    ).toBe("");
  });

  it("keeps the device-bound and destructive settings out of the file", () => {
    const text = buildSettingsExport({
      ...DEFAULT_SETTINGS,
      microphoneId: "secret-device",
      correctionMemoryUrl: "http://127.0.0.1:1",
      historyMaxEntries: 3,
      overlayPosition: { x: 320, y: 240 },
    });
    expect(text).not.toContain("secret-device");
    expect(text).not.toContain("microphoneId");
    expect(text).not.toContain("correctionMemory");
    expect(text).not.toContain("historyMax");
    expect(text).not.toContain("overlayPosition");
  });
});

describe("parseSettingsImport", () => {
  it("keeps the default value of an unknown or absent field and reports the unknown field", () => {
    const result = imported(wrap({ tone: "casual", futureOption: true }));
    expect(result.settings.tone).toBe("casual");
    expect(result.settings.processing).toBe(DEFAULT_SETTINGS.processing);
    expect(result.settings.shortcut).toBe(DEFAULT_SETTINGS.shortcut);
    expect("futureOption" in result.settings).toBe(false);
    expect(result.ignored).toEqual(["futureOption"]);
  });

  it("falls back to the default for each field with a wrong type or value", () => {
    const result = imported(
      wrap({
        tone: "loud",
        processing: 3,
        language: "xx",
        silenceSeconds: 99,
        recordingMode: "hold",
        autoPasteEnabled: "yes",
        shortcut: "   ",
        commandShortcut: "+",
        dictionary: 5,
        audioProcessing: { noiseSuppression: false, echoCancellation: "no" },
      }),
    );
    expect(result.settings).toMatchObject({
      tone: DEFAULT_SETTINGS.tone,
      processing: DEFAULT_SETTINGS.processing,
      language: DEFAULT_SETTINGS.language,
      silenceSeconds: DEFAULT_SETTINGS.silenceSeconds,
      recordingMode: DEFAULT_SETTINGS.recordingMode,
      autoPasteEnabled: DEFAULT_SETTINGS.autoPasteEnabled,
      shortcut: DEFAULT_SETTINGS.shortcut,
      commandShortcut: DEFAULT_SETTINGS.commandShortcut,
      dictionary: "",
      audioProcessing: { noiseSuppression: false, echoCancellation: true, autoGainControl: true },
    });
  });

  it("drops invalid voice commands: relative paths, non-app targets, traversal and duplicates", () => {
    const result = imported(
      wrap({
        customAppCommands: [
          { phrase: "Notizen", appPath: "/Applications/Notes.app" },
          { phrase: "notizen", appPath: "/Applications/Other.app" },
          { phrase: "Shell", appPath: "/bin/sh" },
          { phrase: "Rel", appPath: "Notes.app" },
          { phrase: "Up", appPath: "/Applications/../tmp/x.app" },
          { phrase: "", appPath: "/Applications/Mail.app" },
          "text",
        ],
      }),
    );
    expect(result.settings.customAppCommands).toEqual([
      { phrase: "Notizen", appPath: "/Applications/Notes.app" },
    ]);
  });

  it("sanitizes the lists with the persistence rules", () => {
    const result = imported(
      wrap({
        appProfiles: [
          { app: "Mail", tone: "casual", processing: "light", language: "de" },
          { app: "Bad", tone: "loud", processing: "light", language: "de" },
          {
            app: "Term",
            tone: "casual",
            processing: "light",
            language: "de",
            autoPaste: "off",
            defaultRewriteAction: "bullets",
          },
          {
            app: "Notes",
            tone: "neutral",
            processing: "standard",
            language: "de",
            defaultRewriteAction: "unknown-action",
          },
          {
            app: "Slack",
            tone: "casual",
            processing: "light",
            language: "en",
            defaultRewriteAction: "none",
          },
          { app: "Bad2", tone: "casual", processing: "light", language: "de", autoPaste: "x" },
        ],
        userActions: [{ id: "", name: "x", instruction: "y" }],
        whisperVocabulary: "x",
      }),
    );
    expect(result.settings.appProfiles).toEqual([
      { app: "Mail", tone: "casual", processing: "light", language: "de" },
      {
        app: "Term",
        tone: "casual",
        processing: "light",
        language: "de",
        autoPaste: "off",
        defaultRewriteAction: "bullets",
      },
      { app: "Notes", tone: "neutral", processing: "standard", language: "de" },
      { app: "Slack", tone: "casual", processing: "light", language: "en" },
    ]);
    expect(result.settings.userActions).toEqual([]);
    expect(result.settings.whisperVocabulary).toEqual([]);
  });

  it("round-trips app profiles with defaultRewriteAction", () => {
    const exported = buildSettingsExport({
      ...DEFAULT_SETTINGS,
      appProfiles: [
        {
          app: "Mail",
          tone: "professional",
          processing: "strong",
          language: "de",
          defaultRewriteAction: "email",
        },
        {
          app: "Notes",
          tone: "neutral",
          processing: "standard",
          language: "de",
        },
      ],
    });
    const result = imported(exported);
    expect(result.settings.appProfiles).toEqual([
      {
        app: "Mail",
        tone: "professional",
        processing: "strong",
        language: "de",
        defaultRewriteAction: "email",
      },
      {
        app: "Notes",
        tone: "neutral",
        processing: "standard",
        language: "de",
      },
    ]);
  });

  it.each([
    ["malformed JSON", "{nope"],
    ["an array", "[]"],
    ["a foreign document", JSON.stringify({ tone: "casual" })],
    ["a wrong app marker", JSON.stringify({ app: "x", version: 1, settings: {} })],
    ["a missing settings object", JSON.stringify({ app: "voicely-local", version: 1 })],
    ["a newer version", wrap({}, { version: 2 })],
    ["a non-integer version", wrap({}, { version: 1.5 })],
    ["an oversized file", " ".repeat(1024 * 1024 + 1)],
  ])("refuses %s", (_name, text) => {
    expect(parseSettingsImport(text).ok).toBe(false);
  });
});

describe("recording sound", () => {
  it("round-trips the recording sound and falls back to the default for a wrong type", () => {
    const off = imported(
      buildSettingsExport({ ...DEFAULT_SETTINGS, recordingSoundEnabled: false }),
    );
    expect(off.settings.recordingSoundEnabled).toBe(false);
    const wrong = imported(wrap({ recordingSoundEnabled: "no" }));
    expect(wrong.settings.recordingSoundEnabled).toBe(DEFAULT_SETTINGS.recordingSoundEnabled);
  });

  it("round-trips and clamps recordingSoundVolume", () => {
    const exported = imported(
      buildSettingsExport({ ...DEFAULT_SETTINGS, recordingSoundVolume: 0.35 }),
    );
    expect(exported.settings.recordingSoundVolume).toBe(0.35);
    expect(imported(wrap({ recordingSoundVolume: 0.01 })).settings.recordingSoundVolume).toBe(
      MIN_CUE_VOLUME,
    );
    expect(imported(wrap({ recordingSoundVolume: 0.9 })).settings.recordingSoundVolume).toBe(
      MAX_CUE_VOLUME,
    );
    expect(imported(wrap({ recordingSoundVolume: "loud" })).settings.recordingSoundVolume).toBe(
      DEFAULT_CUE_VOLUME,
    );
  });
});

describe("auto copy", () => {
  it("round-trips autoCopyEnabled and falls back to false for a wrong type", () => {
    const enabled = imported(buildSettingsExport({ ...DEFAULT_SETTINGS, autoCopyEnabled: true }));
    expect(enabled.settings.autoCopyEnabled).toBe(true);
    const wrong = imported(wrap({ autoCopyEnabled: "yes" }));
    expect(wrong.settings.autoCopyEnabled).toBe(false);
  });
});

describe("overlay placement", () => {
  it("round-trips overlayPlacement and falls back to activeWindow for invalid values", () => {
    const remembered = imported(
      buildSettingsExport({ ...DEFAULT_SETTINGS, overlayPlacement: "rememberPosition" }),
    );
    expect(remembered.settings.overlayPlacement).toBe("rememberPosition");
    const wrong = imported(wrap({ overlayPlacement: "floating" }));
    expect(wrong.settings.overlayPlacement).toBe("activeWindow");
  });
});

describe("appearance", () => {
  it("round-trips appearance and falls back to system for invalid values", () => {
    for (const appearance of ["system", "light", "dark"] as const) {
      const result = imported(buildSettingsExport({ ...DEFAULT_SETTINGS, appearance }));
      expect(result.settings.appearance).toBe(appearance);
    }
    const wrong = imported(wrap({ appearance: "sepia" }));
    expect(wrong.settings.appearance).toBe("system");
  });
});

describe("parseSettingsImport limits", () => {
  it("rejects key-less and modifier-only shortcuts", () => {
    const result = imported(wrap({ shortcut: "Control+Alt", commandShortcut: "foo+bar" }));
    expect(result.settings.shortcut).toBe(DEFAULT_SETTINGS.shortcut);
    expect(result.settings.commandShortcut).toBe(DEFAULT_SETTINGS.commandShortcut);
  });

  it("accepts each supported silence value and tone", () => {
    for (const textModelIdleMinutes of [1, 5, 15])
      expect(imported(wrap({ textModelIdleMinutes })).settings.textModelIdleMinutes).toBe(
        textModelIdleMinutes,
      );
    expect(imported(wrap({ textModelIdleMinutes: 7 })).settings.textModelIdleMinutes).toBe(
      DEFAULT_SETTINGS.textModelIdleMinutes,
    );
    for (const whisperIdleMinutes of [1, 5, 15])
      expect(imported(wrap({ whisperIdleMinutes })).settings.whisperIdleMinutes).toBe(
        whisperIdleMinutes,
      );
    expect(imported(wrap({ whisperIdleMinutes: 7 })).settings.whisperIdleMinutes).toBe(
      DEFAULT_SETTINGS.whisperIdleMinutes,
    );
    for (const silenceSeconds of [0, 10, 12, 15, 20])
      expect(imported(wrap({ silenceSeconds })).settings.silenceSeconds).toBe(silenceSeconds);
    for (const maxRecordingMinutes of [5, 10, 15, 20, 30, 60])
      expect(imported(wrap({ maxRecordingMinutes })).settings.maxRecordingMinutes).toBe(
        maxRecordingMinutes,
      );
    expect(imported(wrap({ maxRecordingMinutes: 7 })).settings.maxRecordingMinutes).toBe(
      DEFAULT_SETTINGS.maxRecordingMinutes,
    );
    for (const tone of ["neutral", "professional", "casual"])
      expect(imported(wrap({ tone })).settings.tone).toBe(tone);
  });

  it("caps the command list, the phrase and the path, and counts the dropped commands", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      phrase: `Befehl ${index}`,
      appPath: `/Applications/App${index}.app`,
    }));
    const long = [
      { phrase: "x".repeat(101), appPath: "/Applications/A.app" },
      { phrase: "ok", appPath: `/${"a".repeat(1030)}.app` },
    ];
    const capped = imported(wrap({ customAppCommands: many }));
    expect(capped.settings.customAppCommands).toHaveLength(50);
    const dropped = imported(wrap({ customAppCommands: long }));
    expect(dropped.settings.customAppCommands).toEqual([]);
    expect(dropped.droppedCommands).toBe(2);
  });

  it("drops a dictionary above the size cap", () => {
    expect(imported(wrap({ dictionary: "a".repeat(100_001) })).settings.dictionary).toBe("");
    expect(imported(wrap({ dictionary: "a".repeat(100_000) })).settings.dictionary).toHaveLength(
      100_000,
    );
  });
});

describe("applyImportedSettings", () => {
  const handler = () => undefined;
  const current = { shortcut: "Control+Alt+A", commandShortcut: "Control+Alt+B" };
  function setup(rejected: string[] = []) {
    const active = new Set<string>();
    const api: GlobalShortcutApi = {
      isRegistered: async (shortcut) => active.has(shortcut),
      register: async (shortcut) => {
        if (rejected.includes(shortcut) || active.has(shortcut)) throw new Error("belegt");
        active.add(shortcut);
      },
      unregister: async (shortcut) => {
        active.delete(shortcut);
      },
    };
    const dictation = new ShortcutRegistration(api);
    const command = new ShortcutRegistration(api);
    return { active, dictation, command };
  }
  async function context(rejected: string[] = []) {
    const { active, dictation, command } = setup(rejected);
    await dictation.set(current.shortcut, handler);
    await command.set(current.commandShortcut, handler);
    return {
      active,
      dictation,
      command,
      ctx: { current, dictation, command, dictationHandler: handler, commandHandler: handler },
    };
  }

  it("keeps the active shortcut and shows a message when the accelerator is unavailable", async () => {
    const { active, dictation, ctx } = await context(["Control+Alt+K"]);
    const outcome = await applyImportedSettings(
      wrap({ shortcut: "Control+Alt+K", tone: "casual" }),
      ctx,
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.settings.shortcut).toBe("Control+Alt+A");
    expect(outcome.settings.tone).toBe("casual");
    expect(outcome.message).toContain("Diktier-Shortcut");
    expect(outcome.message).toContain("bleibt aktiv");
    expect(dictation.active).toBe("Control+Alt+A");
    expect(active.has("Control+Alt+A")).toBe(true);
  });

  it("registers a free accelerator and reports the ignored fields", async () => {
    const { dictation, ctx } = await context();
    const outcome = await applyImportedSettings(
      wrap({ shortcut: "Control+Alt+K", futureOption: 1 }),
      ctx,
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.settings.shortcut).toBe("Control+Alt+K");
    expect(dictation.active).toBe("Control+Alt+K");
    expect(outcome.message).toContain("1 unbekannte Felder");
    expect(outcome.message).not.toContain("Nicht verfügbar");
  });

  it("keeps the active command shortcut when its imported accelerator is unavailable", async () => {
    const { command, dictation, ctx } = await context(["Control+Alt+M"]);
    const outcome = await applyImportedSettings(
      wrap({ shortcut: "Control+Alt+K", commandShortcut: "Control+Alt+M" }),
      ctx,
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.settings.shortcut).toBe("Control+Alt+K");
    expect(outcome.settings.commandShortcut).toBe("Control+Alt+B");
    expect(dictation.active).toBe("Control+Alt+K");
    expect(command.active).toBe("Control+Alt+B");
    expect(outcome.message).toContain("Befehls-Shortcut");
  });

  it("keeps the command shortcut when both imported shortcuts are equal", async () => {
    const { command, ctx } = await context();
    const outcome = await applyImportedSettings(
      wrap({ shortcut: "Control+Alt+K", commandShortcut: "alt+ctrl+k" }),
      ctx,
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.settings.commandShortcut).toBe("Control+Alt+B");
    expect(command.active).toBe("Control+Alt+B");
    expect(outcome.message).toContain("Befehls-Shortcut");
  });

  it("names the command shortcut as the holder when the dictation import swaps with it", async () => {
    const { dictation, command, ctx } = await context();
    const outcome = await applyImportedSettings(
      wrap({ shortcut: "Control+Alt+B", commandShortcut: "Control+Alt+A" }),
      ctx,
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.message).toContain("belegt durch den Befehls-Shortcut");
    expect(dictation.active).toBe("Control+Alt+A");
    expect(command.active).toBe("Control+Alt+B");
  });

  it("warns when a registration is inactive and counts non-applied commands", async () => {
    const { dictation, command } = setup();
    const outcome = await applyImportedSettings(
      wrap({
        customAppCommands: [
          { phrase: "Notizen", appPath: "/Applications/Notes.app" },
          { phrase: "notizen", appPath: "/Applications/Notes2.app" },
        ],
      }),
      { current, dictation, command, dictationHandler: handler, commandHandler: handler },
    );
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    expect(outcome.message).toContain("Nicht aktiv: Diktier-Shortcut, Befehls-Shortcut");
    expect(outcome.message).toContain("1 App-Befehle wurden nicht übernommen");
    expect(outcome.message).toContain("1 App-Befehle übernommen");
  });

  it("applies nothing for an invalid file", async () => {
    const { dictation, ctx } = await context();
    const outcome = await applyImportedSettings("{nope", ctx);
    expect(outcome.applied).toBe(false);
    expect(outcome.message).toContain("Import abgebrochen");
    expect(dictation.active).toBe("Control+Alt+A");
  });
});
