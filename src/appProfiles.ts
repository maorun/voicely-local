import type { ProcessingLevel, Tone } from "./text";

/** One local rule: when `app` is frontmost at the dictation start, its tone, level and language replace the defaults. */
export type AutoPasteMode = "default" | "on" | "off";
export type ProfileRewriteAction = "none" | "shorten" | "professional" | "email" | "bullets";
export type AppProfile = {
  app: string;
  tone: Tone;
  processing: ProcessingLevel;
  language: string;
  /** Optional. A profile from an older version has no value, which means "default". */
  autoPaste?: AutoPasteMode;
  /** Optional. A profile from an older version has no value, which means "none". */
  defaultRewriteAction?: ProfileRewriteAction;
};
export type ProfileSettings = {
  tone: Tone;
  processing: ProcessingLevel;
  language: string;
  /** The effective automatic-paste switch. A profile with "default" keeps this value. */
  autoPaste?: boolean;
  /** Optional automatic rewrite action after transcription when a local text model is active. */
  defaultRewriteAction?: ProfileRewriteAction;
};

export const PROFILE_AUTO_PASTE: readonly AutoPasteMode[] = ["default", "on", "off"];
export const PROFILE_REWRITE_ACTIONS: readonly ProfileRewriteAction[] = [
  "none",
  "shorten",
  "professional",
  "email",
  "bullets",
];

export const PROFILE_TONES: readonly Tone[] = ["neutral", "professional", "casual"];
export const PROFILE_LEVELS: readonly ProcessingLevel[] = ["light", "standard", "strong"];
export const PROFILE_LANGUAGES: readonly string[] = ["auto", "de", "en", "es", "fr"];
export const MAX_PROFILES = 50;
const MAX_APP_NAME = 100;

/** Application names compare without case or surrounding whitespace, so "mail " matches "Mail". */
export function normalizeAppName(name: string) {
  return name.trim().toLocaleLowerCase("de-DE");
}

/** Returns the profile whose app name equals the frontmost app. Partial names never match ("Mail" ≠ "Mailspring"). */
export function findProfile(
  profiles: readonly AppProfile[],
  frontmostApp: string | null | undefined,
): AppProfile | null {
  if (!frontmostApp) return null;
  const wanted = normalizeAppName(frontmostApp);
  if (!wanted) return null;
  return profiles.find((profile) => normalizeAppName(profile.app) === wanted) ?? null;
}

function sanitizeRewriteAction(value: unknown): ProfileRewriteAction {
  return typeof value === "string" &&
    PROFILE_REWRITE_ACTIONS.includes(value as ProfileRewriteAction)
    ? (value as ProfileRewriteAction)
    : "none";
}

/** "none" and a missing value mean the same, so only an explicit rewrite action persists. */
function persistedRewriteAction(value: unknown): { defaultRewriteAction?: ProfileRewriteAction } {
  const sanitized = sanitizeRewriteAction(value);
  return sanitized !== "none" ? { defaultRewriteAction: sanitized } : {};
}

/** Overlays the profile on the default settings. Without a profile the defaults stay unchanged. */
export function applyProfile<T extends ProfileSettings>(
  settings: T,
  profile: AppProfile | null,
): T & { defaultRewriteAction?: ProfileRewriteAction } {
  if (!profile) return settings;
  const autoPaste =
    profile.autoPaste === "on" ? true : profile.autoPaste === "off" ? false : settings.autoPaste;
  const profileRewrite = sanitizeRewriteAction(profile.defaultRewriteAction);
  const defaultRewriteAction =
    profileRewrite !== "none" ? profileRewrite : settings.defaultRewriteAction;
  return {
    ...settings,
    tone: profile.tone,
    processing: profile.processing,
    language: profile.language,
    // Without a global value and without an explicit profile value, the result carries no key.
    ...(autoPaste === undefined ? {} : { autoPaste }),
    ...(defaultRewriteAction === undefined ? {} : { defaultRewriteAction }),
  };
}

/** "default" and a missing value mean the same, so only an explicit "on" or "off" persists. */
function persistedAutoPaste(value: AutoPasteMode | undefined): { autoPaste?: AutoPasteMode } {
  return value === "on" || value === "off" ? { autoPaste: value } : {};
}

/** Status text after a dictation that did not paste. It names the profile when the profile blocked the paste. */
export function noPasteStatus(globalAutoPaste: boolean, effectiveAutoPaste: boolean | undefined) {
  return globalAutoPaste && !effectiveAutoPaste
    ? "Fertig — das Profil dieser App blockiert das automatische Einfügen"
    : "Fertig — nur auf diesem Gerät verarbeitet";
}

function isProfile(value: unknown): value is AppProfile {
  if (!value || typeof value !== "object") return false;
  const { app, tone, processing, language, autoPaste } = value as Record<string, unknown>;
  return (
    typeof app === "string" &&
    normalizeAppName(app) !== "" &&
    app.length <= MAX_APP_NAME &&
    PROFILE_TONES.includes(tone as Tone) &&
    PROFILE_LEVELS.includes(processing as ProcessingLevel) &&
    PROFILE_LANGUAGES.includes(language as string) &&
    (autoPaste === undefined || PROFILE_AUTO_PASTE.includes(autoPaste as AutoPasteMode))
  );
}

/** Reads persisted profiles defensively: invalid and duplicate entries are dropped, the list stays bounded. */
export function sanitizeProfiles(value: unknown): AppProfile[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: AppProfile[] = [];
  for (const item of value) {
    if (!isProfile(item)) continue;
    const key = normalizeAppName(item.app);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      app: item.app.trim(),
      tone: item.tone,
      processing: item.processing,
      language: item.language,
      ...persistedAutoPaste(item.autoPaste),
      ...persistedRewriteAction(item.defaultRewriteAction),
    });
    if (result.length >= MAX_PROFILES) break;
  }
  return result;
}

export type ProfileEdit = { profiles: AppProfile[]; error?: string };

/** Loads a saved profile into a form draft, normalizing omitted optional fields to their defaults. */
export function profileToDraft(profile: AppProfile): AppProfile {
  return {
    app: profile.app,
    tone: profile.tone,
    processing: profile.processing,
    language: profile.language,
    autoPaste: profile.autoPaste ?? "default",
    defaultRewriteAction: sanitizeRewriteAction(profile.defaultRewriteAction),
  };
}

/** Adds a profile, or replaces the profile being edited (or matching the same app name). Invalid drafts return the list unchanged with a message. */
export function saveProfile(
  profiles: readonly AppProfile[],
  draft: AppProfile,
  editingApp?: string | null,
): ProfileEdit {
  const app = draft.app.trim();
  if (!app) return { profiles: [...profiles], error: "Bitte gib einen App-Namen an." };
  if (app.length > MAX_APP_NAME)
    return {
      profiles: [...profiles],
      error: `Der App-Name darf höchstens ${MAX_APP_NAME} Zeichen lang sein.`,
    };
  if (!isProfile({ ...draft, app }))
    return { profiles: [...profiles], error: "Das Profil enthält ungültige Werte." };
  const key = normalizeAppName(app);
  const editingKey = editingApp ? normalizeAppName(editingApp) : "";
  const editingIndex = editingKey
    ? profiles.findIndex((profile) => normalizeAppName(profile.app) === editingKey)
    : -1;
  const existing = profiles.findIndex((profile) => normalizeAppName(profile.app) === key);
  if (editingIndex >= 0 && existing >= 0 && existing !== editingIndex) {
    return { profiles: [...profiles], error: "Für diese App gibt es bereits ein Profil." };
  }
  const targetIndex = editingIndex >= 0 ? editingIndex : existing;
  if (targetIndex < 0 && profiles.length >= MAX_PROFILES)
    return { profiles: [...profiles], error: `Es sind höchstens ${MAX_PROFILES} Profile möglich.` };
  const { autoPaste: _drop, defaultRewriteAction: _dropRewrite, ...rest } = draft;
  const next: AppProfile = {
    ...rest,
    app,
    ...persistedAutoPaste(draft.autoPaste),
    ...persistedRewriteAction(draft.defaultRewriteAction),
  };
  if (targetIndex < 0) return { profiles: [...profiles, next] };
  return { profiles: profiles.map((profile, index) => (index === targetIndex ? next : profile)) };
}

export function removeProfile(profiles: readonly AppProfile[], app: string): AppProfile[] {
  const key = normalizeAppName(app);
  return profiles.filter((profile) => normalizeAppName(profile.app) !== key);
}

export const LOOKUP_TIMEOUT_MS = 1500;

/**
 * Resolves the profile of the frontmost app at the dictation start.
 * Without profiles it never calls `lookup`, so users without profiles never trigger the macOS Automation prompt.
 * A failing or slow lookup maps to no profile, so the defaults apply. The promise never rejects.
 */
export function lookupProfile(
  lookup: () => Promise<string | null>,
  profiles: readonly AppProfile[],
  timeoutMs = LOOKUP_TIMEOUT_MS,
): Promise<AppProfile | null> {
  if (profiles.length === 0) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const found = lookup().then(
    (name) => findProfile(profiles, name),
    () => null,
  );
  return Promise.race([found, timeout]).finally(() => clearTimeout(timer));
}
