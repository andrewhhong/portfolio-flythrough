/**
 * Photoreal passes, switchable for same-frame side-by-sides on one build:
 *  - round 2 (docs/BRIEF-tour-visual-round2.md §1; the client, Dec 14: "I thought we were going to make this more
 *    photorealistic and add way more textures but I'm not seeing that"): every change checks `R2`;
 *  - round 3 (docs/BRIEF-tour-visual-round3.md §2: the aerial geometry pass + more material work): `R3`;
 *  - round 4 (docs/BRIEF-tour-visual-round4.md: open-data building shapes, less tilt-shift on the high aerials): `R4`.
 * `?look=r1` renders the round-1 look (preview 832edde), `?look=r2` the round-2 look (preview fcf6445), `?look=r3` the
 * round-3 look (preview 6f56406). `?tilt=r3` keeps round 4 but restores round 3's tilt-shift / depth of field.
 *
 * The geometry worker sees the PAGE's query through __PAGE_SEARCH__ (build/geometry.worker.ts sets it before the
 * build modules load), so worker-built geometry (trees, roofs) follows the flag too.
 */
const look = (): string | null => {
  const s = (globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ ?? (typeof location === "undefined" ? "" : location.search);
  return new URLSearchParams(s).get("look");
};
export const R2 = look() !== "r1";
/** GLSL: `#define R2 1` (or 0), for the shader patches. */
export const R2_DEFINE = `#define R2 ${R2 ? 1 : 0}\n`;
/** Round 3 on (the default); off for `?look=r1` / `?look=r2`. A function for worker code (read at build time). */
export const isR3 = (): boolean => {
  const l = look();
  return l !== "r1" && l !== "r2";
};
export const R3 = isR3();
export const R3_DEFINE = `#define R3 ${R3 ? 1 : 0}\n`;
/** Round 4 on (the default); off for `?look=r1|r2|r3`. A function for worker code. */
export const isR4 = (): boolean => {
  const l = look();
  return l !== "r1" && l !== "r2" && l !== "r3";
};
export const R4 = isR4();
/** Round 4's clearer high-aerial lens; `?tilt=r3` (or any earlier look) restores the round-3 blur. */
export const TILT_R4 = R4 && new URLSearchParams((globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ ?? (typeof location === "undefined" ? "" : location.search)).get("tilt") !== "r3";
