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

/** Formats a byte count in gigabytes for the model list. */
export function formatBytes(bytes: number) {
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

/** Returns the download percentage (0–100), or undefined while the total size is unknown. */
export function downloadPercent(progress: DownloadProgress | undefined) {
  return progress?.totalBytes
    ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
    : undefined;
}
