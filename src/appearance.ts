import { APPEARANCE_MODES, type AppearanceMode } from "./settings";

export const APPEARANCE_EVENT = "voicely-appearance";
export type AppearanceEvent = { appearance: AppearanceMode };
export type ResolvedAppearance = "light" | "dark";

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return typeof value === "string" && (APPEARANCE_MODES as readonly string[]).includes(value);
}

/** Resolves an appearance setting against the system dark-mode preference. */
export function resolveAppearance(mode: AppearanceMode, prefersDark: boolean): ResolvedAppearance {
  if (mode === "light" || mode === "dark") return mode;
  return prefersDark ? "dark" : "light";
}

type ThemeTarget = Pick<HTMLElement, "setAttribute" | "removeAttribute">;

/**
 * Applies the selected appearance to the document root. `"system"` removes `data-theme` so
 * `@media (prefers-color-scheme: dark)` controls the palette.
 */
export function applyAppearance(
  mode: AppearanceMode,
  root: ThemeTarget | null = typeof document !== "undefined" ? document.documentElement : null,
): void {
  if (!root) return;
  if (mode === "light" || mode === "dark") {
    root.setAttribute("data-theme", mode);
  } else {
    root.removeAttribute("data-theme");
  }
}
