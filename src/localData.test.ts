import { describe, expect, it } from "vitest";
import { SETTINGS_STORAGE_KEY } from "./settings";
import { clearLocalStorageData, LOCAL_DATA_PREFIX, runDeleteAllData } from "./localData";

function fakeStorage(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
  };
}

describe("clearLocalStorageData", () => {
  it("removes the settings, the history and the onboarding mark, and keeps foreign keys", () => {
    const storage = fakeStorage({
      [SETTINGS_STORAGE_KEY]: "{}",
      "voicely-dictation-history": "[]",
      "voicely-onboarding-completed": "true",
      "voicely-autopaste-default-v2": "applied",
      "other-app-key": "keep",
    });
    expect(clearLocalStorageData(storage)).toBe(4);
    expect([...storage.map.keys()]).toEqual(["other-app-key"]);
  });
  it("uses a prefix that covers the settings key", () => {
    expect(SETTINGS_STORAGE_KEY.startsWith(LOCAL_DATA_PREFIX)).toBe(true);
  });
  it("returns zero for an empty storage", () => {
    expect(clearLocalStorageData(fakeStorage({}))).toBe(0);
  });
});

describe("runDeleteAllData", () => {
  it("deletes the native files, then clears the storage, then reloads", async () => {
    const calls: string[] = [];
    const error = await runDeleteAllData({
      deleteNative: async () => void calls.push("native"),
      clearStorage: () => void calls.push("storage"),
      reload: () => void calls.push("reload"),
    });
    expect(error).toBeNull();
    expect(calls).toEqual(["native", "storage", "reload"]);
  });
  it("keeps the stored data and the page when the native deletion fails", async () => {
    const calls: string[] = [];
    const error = await runDeleteAllData({
      deleteNative: async () => {
        throw new Error("Ein Download läuft.");
      },
      clearStorage: () => void calls.push("storage"),
      reload: () => void calls.push("reload"),
    });
    expect(error).toContain("Ein Download läuft.");
    expect(calls).toEqual([]);
  });
  it("reports a storage error and does not reload", async () => {
    const calls: string[] = [];
    const error = await runDeleteAllData({
      deleteNative: async () => void calls.push("native"),
      clearStorage: () => {
        throw new Error("Speicher gesperrt");
      },
      reload: () => void calls.push("reload"),
    });
    expect(error).toContain("Speicher gesperrt");
    expect(calls).toEqual(["native"]);
  });
});
