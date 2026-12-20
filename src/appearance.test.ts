import { describe, expect, it } from "vitest";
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
const darkQuery = css.indexOf("@media (prefers-color-scheme: dark)");
const darkOuter = darkQuery < 0 ? null : block(css, css.indexOf("{", darkQuery));
const light = readPalette(lightBlock.body);
const dark = darkOuter ? readPalette(darkOuter.body) : {};

/** Everything except the two palette blocks. */
const rules = darkOuter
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
