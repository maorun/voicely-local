/**
 * Menu-bar icon state. The native tray accepts only these three names, so no dictated
 * text can reach the menu bar through this contract.
 */
export type TrayState = "idle" | "recording" | "rewriting";
export type TrayAction = "start" | "stop";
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
  return value === "start" || value === "stop";
}

export type TrayRoute = "start-dictation" | "stop-dictation" | "stop-command" | "ignore";

/**
 * Picks the code path for a menu entry. A running voice-command recording needs its own stop path.
 * Start waits for the engine like the record button and the global shortcuts do.
 */
export function trayRoute(
  action: TrayAction,
  recordingKind: "dictation" | "command" | null,
  engineReady: boolean,
): TrayRoute {
  if (action === "start") return engineReady ? "start-dictation" : "ignore";
  return recordingKind === "command" ? "stop-command" : "stop-dictation";
}
