/**
 * Photoreal passes, switchable for same-frame side-by-sides on one build:
 *  - round 2 (docs/BRIEF-tour-visual-round2.md §1; the client, Dec 14: "I thought we were going to make this more
 *    photorealistic and add way more textures but I'm not seeing that"): every change checks `R2`;
 *  - round 3 (docs/BRIEF-tour-visual-round3.md §2: the aerial geometry pass + more material work): `R3`;
 *  - round 4 (docs/BRIEF-tour-visual-round4.md: open-data building shapes, less tilt-shift on the high aerials): `R4`;
 *  - round 5 (docs/BRIEF-tour-visual-round5.md: photorealism pass: roofs, weathering, foliage, streets, grade): `R5`;
 *  - round 6 (docs/BRIEF-tour-visual-round6.md: bolder: Manhattan from the NYC 3-D model, lighting depth, atmosphere,
 *    water and glass reflections): `R6`;
 *  - round 7 (docs/BRIEF-tour-visual-round7.md: geometry first: facade relief, Blender heroes, rooftops, shores,
 *    bolder light, night windows, glass): `R7`.
 * `?look=r1` renders the round-1 look (preview 832edde), `?look=r2` the round-2 look (preview fcf6445), `?look=r3` the
 * round-3 look (preview 6f56406), `?look=r4` the round-4 look (preview b10412a),
 * `?look=r5` the round-5 look (preview b5c2681), `?look=r6` the round-6 look (preview ffba260, with the Dec 15 reflection /
 * AO edge fix). `?tilt=r3` keeps round 4 but restores round 3's tilt-shift / depth of field.
 *
 * The geometry worker sees the PAGE's query through __PAGE_SEARCH__ (build/geometry.worker.ts sets it before the
 * build modules load), so worker-built geometry (trees, roofs) follows the flag too.
 */
const look = (): string | null => {
  const s = (globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ ?? (typeof location === "undefined" ? "" : location.search);
  // VITE_LOOK (build time) only changes the default: a same-session loading A/B of two builds (tour-warm --dir)
  return new URLSearchParams(s).get("look") ?? ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_LOOK || null);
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
/** Round 5 on (the default); off for `?look=r1|r2|r3|r4`. A function for worker code. */
export const isR5 = (): boolean => isR4() && look() !== "r4";
export const R5 = isR5();
export const R5_DEFINE = `#define R5 ${R5 ? 1 : 0}\n`;
/** Round 6 on (the default); off for `?look=r1..r5`. A function for worker code. */
export const isR6 = (): boolean => isR5() && look() !== "r5";
export const R6 = isR6();
export const R6_DEFINE = `#define R6 ${R6 ? 1 : 0}\n`;
/** Round 7 on (the default); off for `?look=r1..r6`. A function for worker code. */
export const isR7 = (): boolean => isR6() && look() !== "r6";
export const R7 = isR7();
export const R7_DEFINE = `#define R7 ${R7 ? 1 : 0}\n`;
/** Round 4's clearer high-aerial lens; `?tilt=r3` (or any earlier look) restores the round-3 blur. */
export const TILT_R4 = R4 && new URLSearchParams((globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ ?? (typeof location === "undefined" ? "" : location.search)).get("tilt") !== "r3";
/** Round 9 on (the default): the realism pass + Times Square readability (docs/status/round9-BRIEF.md A, C, D, E);
 *  off for `?look=r1..r8` (round 8 had no look changes: `?look=r8` = `?look=r7`). A function for worker code. */
export const isR9 = (): boolean => {
  const l = look();
  return isR7() && l !== "r7" && l !== "r8";
};
export const R9 = isR9();
export const R9_DEFINE = `#define R9 ${R9 ? 1 : 0}\n`;
/** Round 11 on (the default): the extensive realism pass (docs/status/round11-BRIEF.md Part A); off for
 *  `?look=r1..r10` (round 10 / 10b had no look changes: `?look=r10` = `?look=r9`). A function for worker code. */
export const isR11 = (): boolean => {
  const l = look();
  return isR9() && l !== "r9" && l !== "r10";
};
export const R11 = isR11();
export const R11_DEFINE = `#define R11 ${R11 ? 1 : 0}\n`;
