import { describe, expect, it } from "vitest";
import { applyAppearance, isAppearanceMode, resolveAppearance } from "./appearance";
import css from "./styles.css?raw";

type Palette = Record<string, string>;

/** Returns the text between the braces that start at `open`, and the index after the closing brace. */
function block(text: string, open: number): { body: string; end: number } {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return { body: text.slice(open + 1, index), end: index + 1 };
    }
  }
  throw new Error("Unbalanced braces in styles.css");
}

function readPalette(body: string): Palette {
  const palette: Palette = {};
  for (const match of body.matchAll(/--([a-z-]+):\s*([^;]+);/g))
    palette[match[1]] = match[2].trim();
  return palette;
}

const rootStart = css.indexOf(":root {");
const lightBlock = block(css, css.indexOf("{", rootStart));
const forcedDarkStart = css.indexOf(':root[data-theme="dark"] {');
const forcedDarkBlock =
  forcedDarkStart < 0 ? null : block(css, css.indexOf("{", forcedDarkStart));
const darkQuery = css.indexOf("@media (prefers-color-scheme: dark)");
const darkOuter = darkQuery < 0 ? null : block(css, css.indexOf("{", darkQuery));
const light = readPalette(lightBlock.body);
const forcedDark = forcedDarkBlock ? readPalette(forcedDarkBlock.body) : {};
const dark = darkOuter ? readPalette(darkOuter.body) : {};

/** Everything except the palette blocks. */
const rules =
  forcedDarkBlock && darkOuter
    ? css.slice(0, rootStart) +
      css.slice(lightBlock.end, forcedDarkStart) +
      css.slice(forcedDarkBlock.end, darkQuery) +
      css.slice(darkOuter.end)
    : darkOuter
      ? css.slice(0, rootStart) + css.slice(lightBlock.end, darkQuery) + css.slice(darkOuter.end)
      : css;

function channels(value: string): [number, number, number] {
  const rgba = value.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])];
  const hex = value.replace("#", "");
  const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(value: string): number {
  const [red, green, blue] = channels(value).map((channel) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const pageSurfaces = [
  "bg",
  "surface-card",
  "surface-sunken",
  "surface-field",
  "surface-item",
  "well",
  "overlay-bg",
];
const pageText = ["text", "text-body", "text-soft", "muted", "subtle", "accent-text"];
/** Each pair is a text color that the stylesheet draws on the background. */
const pairs: Array<[string, string]> = [
  ...pageText.flatMap((text) => pageSurfaces.map((surface): [string, string] => [text, surface])),
  ["on-accent", "accent-fill"],
  ["on-danger", "danger-fill"],
  ["inverse-text", "inverse-bg"],
  ["toast-text", "toast-bg"],
  ["toast-sub", "toast-bg"],
  ["danger-text", "danger-bg"],
  ["danger-text", "surface-card"],
  ["danger-text", "overlay-bg"],
  ["danger-accent", "surface-card"],
  ["accent-text", "accent-tint"],
  ["accent-text", "accent-surface"],
  ["text-body", "accent-tint"],
  ["on-accent", "accent-hover"],
  ["danger-text", "danger-bg-hover"],
  ["muted", "accent-surface"],
];

describe("color palettes", () => {
  it("defines a dark set under prefers-color-scheme: dark", () => {
    expect(darkOuter).not.toBeNull();
    expect(Object.keys(dark).length).toBeGreaterThan(0);
  });

  it("defines the same custom properties in the light and the dark set", () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  it("defines each custom property that a rule uses", () => {
    const used = new Set([...rules.matchAll(/var\(--([a-z-]+)/g)].map((match) => match[1]));
    expect([...used].filter((name) => !(name in light) || !(name in dark))).toEqual([]);
  });

  it("keeps color literals out of the rules", () => {
    const literals = rules.match(
      /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(?:white|black)(?![\w-])/g,
    );
    expect(literals).toBeNull();
  });

  it("makes the dark set differ from the light set for the page background", () => {
    expect(luminance(dark.bg)).toBeLessThan(0.05);
    expect(luminance(light.bg)).toBeGreaterThan(0.6);
  });

  it('defines the same dark palette under :root[data-theme="dark"]', () => {
    expect(forcedDarkBlock).not.toBeNull();
    expect(forcedDark).toEqual(dark);
  });

  it('scopes prefers-color-scheme: dark so data-theme="light" can override it', () => {
    expect(darkOuter?.body).toContain(':root:not([data-theme="light"])');
  });
});

describe.each([
  ["light", light],
  ["dark", dark],
])("text contrast in the %s set", (_name, palette) => {
  it.each(pairs)("%s on %s has at least 4.5:1", (text, background) => {
    expect(palette[text], `${text} is missing`).toBeDefined();
    expect(palette[background], `${background} is missing`).toBeDefined();
    expect(contrast(palette[text], palette[background])).toBeGreaterThanOrEqual(4.5);
  });
});

describe("appearance helpers", () => {
  it("resolves system, light and dark modes against the system preference", () => {
    expect(resolveAppearance("system", false)).toBe("light");
    expect(resolveAppearance("system", true)).toBe("dark");
    expect(resolveAppearance("light", false)).toBe("light");
    expect(resolveAppearance("light", true)).toBe("light");
    expect(resolveAppearance("dark", false)).toBe("dark");
    expect(resolveAppearance("dark", true)).toBe("dark");
  });

  it("validates appearance mode values", () => {
    expect(isAppearanceMode("system")).toBe(true);
    expect(isAppearanceMode("light")).toBe(true);
    expect(isAppearanceMode("dark")).toBe(true);
    expect(isAppearanceMode("sepia")).toBe(false);
    expect(isAppearanceMode(null)).toBe(false);
  });

  it("sets and removes data-theme on the document root", () => {
    const attrs = new Map<string, string>();
    const root = {
      setAttribute: (name: string, value: string) => {
        attrs.set(name, value);
      },
      removeAttribute: (name: string) => {
        attrs.delete(name);
      },
    };

    applyAppearance("dark", root);
    expect(attrs.get("data-theme")).toBe("dark");

    applyAppearance("light", root);
    expect(attrs.get("data-theme")).toBe("light");

    applyAppearance("system", root);
    expect(attrs.has("data-theme")).toBe(false);

    expect(() => applyAppearance("dark", null)).not.toThrow();
  });
});
