/** Local model entry as reported by the native model commands. */
export type TextModel = {
  id: string;
  name: string;
  description: string;
  sizeMb: number;
  installed: boolean;
  active: boolean;
  installedBytes: number;
  partialBytes: number;
};

/** Payload of the `model-download-progress` event. */
export type DownloadProgress = { modelId: string; downloadedBytes: number; totalBytes?: number };

/** Minimal model entry fields used to compute total local model storage usage. */
export type ModelStorageLike = {
  installedBytes?: number;
  partialBytes?: number;
};

/** Formats a byte count in gigabytes for the model list. */
export function formatBytes(bytes: number) {
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

/** Sums positive finite installed and partial byte counts across Whisper and text models. */
export function totalModelStorageBytes(
  whisperModels: readonly ModelStorageLike[],
  textModels: readonly ModelStorageLike[],
): number {
  let total = 0;
  for (const model of [...whisperModels, ...textModels]) {
    const installed = model.installedBytes;
    if (typeof installed === "number" && Number.isFinite(installed) && installed > 0) {
      total += installed;
    }
    const partial = model.partialBytes;
    if (typeof partial === "number" && Number.isFinite(partial) && partial > 0) {
      total += partial;
    }
  }
  return total;
}

/** Returns the download percentage (0–100), or undefined while the total size is unknown. */
export function downloadPercent(progress: DownloadProgress | undefined) {
  return progress?.totalBytes
    ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
    : undefined;
}

/** A partial download that a restart or a quit left on disk. */
export type InterruptedDownload = { model: TextModel; percent: number | undefined };

/** Lists the models with a `.part` file that are not installed, for the resume view. */
export function interruptedDownloads(models: TextModel[]): InterruptedDownload[] {
  return models
    .filter((model) => !model.installed && model.partialBytes > 0)
    .map((model) => ({
      model,
      percent: model.sizeMb
        ? Math.min(99, Math.round((model.partialBytes / (model.sizeMb * 1_000_000)) * 100))
        : undefined,
    }));
}

/** The state of the text model worker after the user asks to unload it. */
export type UnloadResult = { loaded: boolean; message: string };

/** Asks the backend to end the idle text model worker and maps the answer to the UI state. */
export async function unloadTextModel(
  invokeCommand: (command: "unload_text_model") => Promise<string>,
): Promise<UnloadResult> {
  const outcome = await invokeCommand("unload_text_model");
  if (outcome === "busy")
    return { loaded: true, message: "Das Textmodell arbeitet gerade und bleibt geladen." };
  if (outcome === "unloaded") return { loaded: false, message: "Das Textmodell wurde entladen." };
  return { loaded: false, message: "Das Textmodell ist nicht geladen." };
}

/** Asks the backend to end the idle Whisper worker and maps the answer to the UI state. */
export async function unloadWhisperModel(
  invokeCommand: (command: "unload_whisper_model") => Promise<boolean>,
): Promise<UnloadResult> {
  const unloaded = await invokeCommand("unload_whisper_model");
  if (unloaded) return { loaded: false, message: "Das Whisper-Modell wurde entladen." };
  return { loaded: false, message: "Das Whisper-Modell ist nicht geladen." };
}
