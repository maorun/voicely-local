/** Every `localStorage` key of Voicely starts with this prefix: settings, history, onboarding and migration marks. */
export const LOCAL_DATA_PREFIX = "voicely-";

/** The part of `Storage` that the local data deletion uses. */
export type KeyedStorage = Pick<Storage, "key" | "removeItem" | "length">;

/** Removes each Voicely key from the storage and returns the number of removed keys. Other keys stay. */
export function clearLocalStorageData(storage: KeyedStorage = localStorage): number {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null && key.startsWith(LOCAL_DATA_PREFIX)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
  return keys.length;
}

export const DELETE_ALL_DATA_CONFIRMATION =
  "Voicely löscht den Verlauf, die Einstellungen, das Diagnoseprotokoll, alle heruntergeladenen Modelle und unfertige Downloads unwiderruflich. Das mitgelieferte Whisper-Small-Modell bleibt. Das Korrekturgedächtnis und den Start bei der Anmeldung stellst du getrennt in den Einstellungen ab. Danach startet das Onboarding. Fortfahren?";

/** The steps of the deletion. `deleteNative` removes the model files and the log, `reload` shows the onboarding. */
export type DeleteAllDataSteps = {
  deleteNative: () => Promise<void>;
  clearStorage: () => void;
  reload: () => void;
};

/** Runs the deletion in order: native files, then the stored data, then the reload. A native error stops the run, so the history and the settings stay. */
export async function runDeleteAllData(steps: DeleteAllDataSteps): Promise<string | null> {
  try {
    await steps.deleteNative();
    steps.clearStorage();
  } catch (error) {
    return String(error);
  }
  steps.reload();
  return null;
}
