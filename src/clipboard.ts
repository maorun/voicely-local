export interface ClipboardApi {
  readText: () => Promise<string>;
  writeText: (text: string) => Promise<void>;
  clear: () => Promise<void>;
}

export const CLIPBOARD_RESTORE_DELAY_MS = 1000;

// An empty string and an empty clipboard are treated alike: both are restored with clear().
// Non-text content (for example an image) cannot be read as text, so it is neither
// snapshotted nor restored; the dictation then stays in the clipboard.
type Snapshot = { kind: "text"; text: string } | { kind: "empty" } | { kind: "unknown" };

async function readOrNull(api: ClipboardApi): Promise<string | null> {
  try {
    return await api.readText();
  } catch {
    return null;
  }
}

async function snapshotClipboard(api: ClipboardApi): Promise<Snapshot> {
  const text = await readOrNull(api);
  if (text === null) return { kind: "unknown" };
  return text ? { kind: "text", text } : { kind: "empty" };
}

/**
 * Creates a paste helper that writes the dictation to the clipboard, runs `paste`, and
 * restores the previous clipboard text after `delayMs`.
 *
 * - If `paste` fails, the dictation stays in the clipboard so the user can paste manually.
 * - Pastes run one at a time. A paste that starts before an earlier restore fired inherits
 *   the original clipboard of that earlier paste instead of snapshotting the dictation.
 * - The restore only runs while the clipboard still holds the dictation. A copy the user
 *   made in the meantime is never overwritten. If the user copies the identical text again,
 *   the restore is skipped as well.
 */
export function createClipboardPaster(api: ClipboardApi, delayMs = CLIPBOARD_RESTORE_DELAY_MS) {
  let queue: Promise<unknown> = Promise.resolve();
  let pending: { timer: ReturnType<typeof setTimeout>; value: string; previous: Snapshot } | null =
    null;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function restore(entry: NonNullable<typeof pending>) {
    // A paste that ran after the timer fired replaced or consumed this entry.
    if (pending !== entry) return;
    pending = null;
    try {
      if ((await api.readText()) !== entry.value) return;
      if (entry.previous.kind === "text") await api.writeText(entry.previous.text);
      else await api.clear();
    } catch {
      // Keep the dictation in the clipboard when restoring fails.
    }
  }

  async function run<T>(value: string, paste: () => Promise<T>): Promise<T> {
    const earlier = pending;
    let previous: Snapshot;
    if (earlier) {
      previous =
        (await readOrNull(api)) === earlier.value ? earlier.previous : await snapshotClipboard(api);
    } else {
      previous = await snapshotClipboard(api);
    }
    // If this write rejects, the earlier entry and its timer stay armed and still restore.
    await api.writeText(value);
    if (earlier) {
      clearTimeout(earlier.timer);
      if (pending === earlier) pending = null;
    }
    const result = await paste();
    if (previous.kind !== "unknown") {
      const entry: NonNullable<typeof pending> = {
        value,
        previous,
        timer: setTimeout(() => {
          void enqueue(() => restore(entry));
        }, delayMs),
      };
      pending = entry;
    }
    return result;
  }

  return function pasteWithClipboardRestore<T>(value: string, paste: () => Promise<T>): Promise<T> {
    return enqueue(() => run(value, paste));
  };
}
