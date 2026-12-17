import type { CustomAppCommand } from "./settings";

export type PasteTarget = { targetAppPath: string | null; allowedApps: string[] };

/** Builds the paste target payload. An empty selection keeps the frontmost app as the target. */
export function resolvePasteTarget(
  pasteTargetAppPath: string,
  customAppCommands: CustomAppCommand[],
): PasteTarget {
  const selected = pasteTargetAppPath.trim();
  return {
    targetAppPath: selected || null,
    allowedApps: [...new Set(customAppCommands.map((command) => command.appPath))],
  };
}

/** The display name of an app bundle path, for example "Notes" for "/Applications/Notes.app". */
export function appLabel(appPath: string): string {
  const name = appPath.split("/").filter(Boolean).pop() ?? appPath;
  return name.replace(/\.app$/, "");
}

/** The name of the selected target app for status texts, or null when the frontmost app is the target. */
export function pasteTargetLabel(pasteTargetAppPath: string): string | null {
  const selected = pasteTargetAppPath.trim();
  return selected ? appLabel(selected) : null;
}

/** Unique allowlisted apps for the target picker, with the app name as label. */
export function pasteTargetOptions(
  customAppCommands: CustomAppCommand[],
): { path: string; label: string }[] {
  const seen = new Set<string>();
  const options: { path: string; label: string }[] = [];
  for (const { appPath } of customAppCommands) {
    if (seen.has(appPath)) continue;
    seen.add(appPath);
    options.push({ path: appPath, label: appLabel(appPath) });
  }
  return options;
}

/** Clears the paste target when no app command lists it anymore, so a later paste never fails on a stale target. */
export function pruneStalePasteTarget(
  pasteTargetAppPath: string,
  customAppCommands: CustomAppCommand[],
): string {
  const selected = pasteTargetAppPath.trim();
  return customAppCommands.some((command) => command.appPath === selected)
    ? pasteTargetAppPath
    : "";
}
