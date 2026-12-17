export type ShortcutState = "Pressed" | "Released";
export type ShortcutHandler = (event: { state: ShortcutState }) => void;
export type KeyboardShortcutEvent = {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export function acceleratorFromKeyboardEvent(event: KeyboardShortcutEvent): string | null {
  if (!event || !event.key) return null;
  const ignoredKeys = [
    "Meta",
    "Control",
    "Alt",
    "Shift",
    "OS",
    "Win",
    "Command",
    "Super",
    "Hyper",
    "ControlLeft",
    "ControlRight",
    "ShiftLeft",
    "ShiftRight",
    "AltLeft",
    "AltRight",
    "MetaLeft",
    "MetaRight",
    "Unidentified",
    "Dead",
  ];
  if (ignoredKeys.includes(event.key) || ignoredKeys.includes(event.code)) {
    return null;
  }

  const key =
    event.code === "Space"
      ? "Space"
      : event.code.startsWith("Key")
        ? event.code.slice(3)
        : event.code.startsWith("Digit")
          ? event.code.slice(5)
          : event.key.length === 1
            ? event.key.toUpperCase()
            : event.key;

  if (!key || ignoredKeys.map((k) => k.toLowerCase()).includes(key.toLowerCase())) {
    return null;
  }

  const modifiers = [
    event.metaKey ? "Command" : "",
    event.ctrlKey ? "Control" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
  ].filter(Boolean);

  if (modifiers.map((m) => m.toLowerCase()).includes(key.toLowerCase())) {
    return null;
  }

  return [...modifiers, key].join("+");
}

export function canonicalShortcut(shortcut: string): string {
  const modifiers = new Set<string>();
  let key = "";
  for (const token of shortcut
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)) {
    if (["commandorcontrol", "cmdorctrl", "command", "cmd", "super", "meta"].includes(token))
      modifiers.add("super");
    else if (["control", "ctrl"].includes(token)) modifiers.add("control");
    else if (["option", "alt"].includes(token)) modifiers.add("alt");
    else if (token === "shift") modifiers.add("shift");
    else if (/^[a-z]$/.test(token)) key = `key${token}`;
    else if (/^[0-9]$/.test(token)) key = `digit${token}`;
    else key = token;
  }
  return ["shift", "control", "alt", "super"]
    .filter((modifier) => modifiers.has(modifier))
    .concat(key)
    .join("+");
}

const MODIFIER_TOKENS = [
  "commandorcontrol",
  "cmdorctrl",
  "command",
  "cmd",
  "super",
  "meta",
  "control",
  "ctrl",
  "option",
  "alt",
  "shift",
];

/** True when the accelerator holds exactly one key and only modifiers besides it. */
export function isWellFormedShortcut(shortcut: string): boolean {
  const tokens = shortcut
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  return tokens.filter((token) => !MODIFIER_TOKENS.includes(token)).length === 1;
}

export type ShortcutTarget = "dictation" | "command";

/** Decides which active shortcut a native `global-shortcut` event belongs to. */
export function routeShortcutEvent(
  triggered: string,
  dictationShortcut: string | null,
  commandShortcut: string | null,
): ShortcutTarget | null {
  const canonical = canonicalShortcut(triggered);
  if (dictationShortcut && canonical === canonicalShortcut(dictationShortcut)) return "dictation";
  if (commandShortcut && canonical === canonicalShortcut(commandShortcut)) return "command";
  return null;
}

export type GlobalShortcutApi = {
  isRegistered: (shortcut: string) => Promise<boolean>;
  register: (shortcut: string, handler: ShortcutHandler) => Promise<void>;
  unregister: (shortcut: string) => Promise<void>;
};

export async function ensureGlobalShortcut(
  shortcut: string,
  handler: ShortcutHandler,
  api: GlobalShortcutApi,
): Promise<void> {
  if (!(await api.isRegistered(shortcut))) await api.register(shortcut, handler);
}

export class ShortcutRegistration {
  private activeShortcut: string | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly api: GlobalShortcutApi) {}

  get active(): string | null {
    return this.activeShortcut;
  }

  set(shortcut: string, handler: ShortcutHandler): Promise<void> {
    return this.enqueue(async () => {
      await replaceGlobalShortcut(this.activeShortcut, shortcut, handler, this.api);
      this.activeShortcut = shortcut;
    });
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      const active = this.activeShortcut;
      if (active && (await this.api.isRegistered(active))) await this.api.unregister(active);
      this.activeShortcut = null;
    });
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

export async function replaceGlobalShortcut(
  previous: string | null,
  next: string,
  handler: ShortcutHandler,
  api: GlobalShortcutApi,
): Promise<void> {
  if (previous === next) {
    await ensureGlobalShortcut(next, handler, api);
    return;
  }

  const previousWasRegistered = previous ? await api.isRegistered(previous) : false;
  if (previousWasRegistered && previous) await api.unregister(previous);

  try {
    if (await api.isRegistered(next)) throw new Error(`Shortcut ${next} ist bereits registriert.`);
    await api.register(next, handler);
  } catch (error) {
    if (previousWasRegistered && previous && !(await api.isRegistered(previous))) {
      await api.register(previous, handler);
    }
    throw error;
  }
}

export type ImportedShortcut = { shortcut: string; error: string | null };

/**
 * Applies an imported shortcut through the atomic registration. An inactive registration only stores
 * the value. When the new accelerator fails, the registration restores the old shortcut, and the
 * result names it, so the settings never hold a shortcut that is not active.
 */
export async function applyImportedShortcut(
  registration: ShortcutRegistration,
  imported: string,
  fallback: string,
  handler: ShortcutHandler,
): Promise<ImportedShortcut> {
  const active = registration.active;
  if (active === null) return { shortcut: imported, error: null };
  if (canonicalShortcut(active) === canonicalShortcut(imported))
    return { shortcut: active, error: null };
  try {
    await registration.set(imported, handler);
    return { shortcut: imported, error: null };
  } catch (error) {
    return { shortcut: registration.active ?? fallback, error: String(error) };
  }
}
