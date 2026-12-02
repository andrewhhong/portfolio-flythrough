/**
 * Typed mirror of tokens.css (ADR-7). Components style themselves with the CSS custom properties;
 * this module is for TS consumers that need a token in JS (inline styles, `<meta name="theme-color">`,
 * canvas) and for the catalog. tokens.test.ts asserts that every name here exists in tokens.css and
 * that the palettes match it value for value.
 */

/** The dark (default) palette — raw values. */
export const darkPalette = {
  bg: "#14110f",
  "bg-raised": "#1d1916",
  surface: "#221d19",
  "surface-hover": "#2a2420",
  ink: "#f6eedf",
  "ink-muted": "#c9bfaf",
  "ink-subtle": "#a2988a",
  line: "#3a332d",
  "line-strong": "#574d44",
  accent: "#e6ad72",
  "accent-ink": "#e6ad72",
  "accent-contrast": "#1a1410",
  focus: "#f2c48f",
  scrim: "rgba(16, 13, 11, 0.72)",
} as const;

/** The light palette (prefers-color-scheme: light, or data-theme="light"). */
export const lightPalette = {
  bg: "#f4f1ea",
  "bg-raised": "#ebe6dc",
  surface: "#fbf9f4",
  "surface-hover": "#ffffff",
  ink: "#1f1d1a",
  "ink-muted": "#4f4a42",
  "ink-subtle": "#6d675d",
  line: "#d6d0c4",
  "line-strong": "#b5ad9e",
  accent: "#e6ad72",
  "accent-ink": "#8a4e17",
  "accent-contrast": "#1a1410",
  focus: "#8a4e17",
  scrim: "rgba(244, 241, 234, 0.8)",
} as const satisfies Record<ColorName, string>;

export type ColorName = keyof typeof darkPalette;

const SCALES = {
  font: [
    "serif",
    "sans",
    "mono",
    "size-xs",
    "size-sm",
    "size-md",
    "size-lg",
    "size-xl",
    "size-2xl",
    "size-display",
    "weight-regular",
    "weight-medium",
    "weight-bold",
  ],
  "line-height": ["tight", "snug", "body"],
  "letter-spacing": ["display", "label"],
  space: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "gutter"],
  size: ["container", "prose", "topbar", "tap"],
  radius: ["sm", "md", "lg", "pill"],
  motion: ["duration-fast", "duration-base", "duration-slow", "ease"],
  shadow: ["raised"],
  z: ["base", "raised", "bar", "overlay", "nav", "skip", "toast"],
  // scheme-independent: the tour HUD over the 3D scene (nav/)
  "color-hud": ["bg", "ink", "muted"],
} as const;

type Scales = typeof SCALES;
type TokenOf<P extends string, N extends readonly string[]> = `--${P}-${N[number]}`;

/** Every custom property tokens.css defines. */
export type TokenName = `--color-${ColorName}` | { [P in keyof Scales]: TokenOf<P & string, Scales[P]> }[keyof Scales];

export const TOKEN_NAMES: readonly TokenName[] = [
  ...(Object.keys(darkPalette) as ColorName[]).map((c) => `--color-${c}` as const),
  ...(Object.entries(SCALES) as [keyof Scales, readonly string[]][]).flatMap(([prefix, names]) =>
    names.map((n) => `--${prefix}-${n}` as TokenName),
  ),
];

/** `var(--token)` — the only way TS code should reference a token value. */
export function cssVar(name: TokenName): `var(${TokenName})` {
  return `var(${name})`;
}

/** Breakpoints used by the layout primitives (min-width, px). */
export const breakpoints = { sm: 600, md: 900, lg: 1200 } as const;
