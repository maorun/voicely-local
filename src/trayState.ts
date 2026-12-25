/**
 * Menu-bar icon state. The native tray accepts only these three names, so no dictated
 * text can reach the menu bar through this contract.
 */
export type TrayState = "idle" | "recording" | "rewriting";
export type TrayAction = "start" | "stop" | "paste-last";
export const TRAY_ACTION_EVENT = "tray-action";

/** `commandBusy` is true while a recorded voice command is transcribed or executed. */
type Activity = { recording: boolean; busy: boolean; rewriting: boolean; commandBusy?: boolean };

/** Recording wins over processing; transcription and rewriting share the third icon. */
export function trayStateFor({
  recording,
  busy,
  rewriting,
  commandBusy = false,
}: Activity): TrayState {
  if (recording) return "recording";
  if (busy || rewriting || commandBusy) return "rewriting";
  return "idle";
}

export function isTrayAction(value: unknown): value is TrayAction {
  return value === "start" || value === "stop" || value === "paste-last";
}

export type TrayRoute =
  "start-dictation" | "stop-dictation" | "stop-command" | "paste-last" | "ignore";

/**
 * Picks the code path for a menu entry. A running voice-command recording needs its own stop path.
 * Start waits for the engine like the record button and the global shortcuts do.
 */
export function trayRoute(
  action: TrayAction,
  recordingKind: "dictation" | "command" | null,
  engineReady: boolean,
  processing = false,
): TrayRoute {
  // Paste-last waits while a recording or a transcription or rewrite runs, so no second paste overlaps.
  if (action === "paste-last")
    return recordingKind === null && !processing ? "paste-last" : "ignore";
  if (action === "start") return engineReady ? "start-dictation" : "ignore";
  return recordingKind === "command" ? "stop-command" : "stop-dictation";
}

/** The menu entry "Letztes Diktat einfügen" needs a history entry and the Accessibility permission. */
export function pasteLastEnabled(historyCount: number, accessibilityGranted: boolean): boolean {
  return historyCount > 0 && accessibilityGranted;
}

/**
 * Pastes the newest history entry (the list is ordered newest first) through the given paster.
 * Returns false and pastes nothing when the history is empty or the entry has no text.
 */
export async function pasteLastEntry(
  history: ReadonlyArray<{ text: string }>,
  paste: (text: string) => Promise<unknown>,
): Promise<boolean> {
  const text = history[0]?.text;
  if (!text) return false;
  await paste(text);
  return true;
}

export type PasteLastResult =
  | { status: "pasted" }
  | { status: "failed" }
  | { status: "blocked"; reason: "no-accessibility" | "empty-history"; message: string };

/**
 * Pastes the newest history entry only when Accessibility permission is granted and the history is
 * non-empty. Returns a typed result so voice commands can surface a clear status message.
 */
export async function runPasteLastCommand(
  history: ReadonlyArray<{ text: string }>,
  accessibilityGranted: boolean,
  paste: (text: string) => Promise<unknown>,
): Promise<PasteLastResult> {
  if (!accessibilityGranted) {
    return {
      status: "blocked",
      reason: "no-accessibility",
      message:
        "Bedienungshilfen fehlen — bitte erlaube Voicely den Zugriff in den Systemeinstellungen.",
    };
  }
  let pastedOk = true;
  const pasted = await pasteLastEntry(history, async (text) => {
    const result = await paste(text);
    if (result === false) pastedOk = false;
  });
  if (!pasted) {
    return {
      status: "blocked",
      reason: "empty-history",
      message: "Kein Diktat im Verlauf vorhanden.",
    };
  }
  return pastedOk ? { status: "pasted" } : { status: "failed" };
}
