import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { darkPalette, lightPalette, TOKEN_NAMES } from "./tokens";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

/** Custom properties declared inside the first block matching `selector`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const out: Record<string, string> = {};
  for (const m of css.slice(open + 1, close).matchAll(/(--[\w-]+):\s*([^;]+);/g)) if (m[1] && m[2]) out[m[1]] = m[2].trim();
  return out;
}

describe("tokens.ts mirrors tokens.css", () => {
  const root = block(":root {");

  it("every TS token name is declared in :root", () => {
    const missing = TOKEN_NAMES.filter((n) => !(n in root));
    expect(missing).toEqual([]);
  });

  it("every :root custom property has a TS name", () => {
    const names = new Set<string>(TOKEN_NAMES);
    expect(Object.keys(root).filter((n) => !names.has(n))).toEqual([]);
  });

  it("the dark palette matches :root value for value", () => {
    for (const [k, v] of Object.entries(darkPalette)) expect(root[`--color-${k}`], k).toBe(v);
  });

  it("the light palette matches both light blocks (media query and data-theme)", () => {
    const media = block(':root:not([data-theme="dark"])');
    const forced = block(':root[data-theme="light"]');
    for (const [k, v] of Object.entries(lightPalette)) {
      expect(media[`--color-${k}`], k).toBe(v);
      expect(forced[`--color-${k}`], k).toBe(v);
    }
  });

  it("keeps the tour's palette anchors (ADR-7)", () => {
    expect(darkPalette.bg).toBe("#14110f");
    expect(darkPalette.ink).toBe("#f6eedf");
    expect(darkPalette.accent).toBe("#e6ad72");
  });
});
