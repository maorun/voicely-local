/** Result of the manual release check from the native `check_latest_release` command. */
export type ReleaseCheck = { latestVersion: string; newer: boolean; url: string };

export const RELEASE_PAGE_URL = "https://github.com/maorun/voicely-local/releases/latest";

/** Returns the user message for a check result. The link shows only for a higher version. */
export function describeReleaseCheck(result: ReleaseCheck): { message: string; url?: string } {
  if (!result.newer) return { message: "Die App ist aktuell." };
  return {
    message: `Version ${result.latestVersion} ist verfügbar.`,
    url: result.url === RELEASE_PAGE_URL ? result.url : RELEASE_PAGE_URL,
  };
}
