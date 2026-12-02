/**
 * Scroll direction — the ONE place that knows which way the story runs.
 *
 * Everything in the scene (camera, captions, palettes, skyline erect/peel) is
 * keyed to `pathU ∈ [0,1]`: position along the canonical geographic path
 * (the opening square office → … → the school region school). Scroll progress `p` maps to
 * `pathU` here and nowhere else.
 *
 *   rewind  (LOCKED default): scroll down = present → past, pathU = p
 *   forward (future flip):     scroll down = past → present, pathU = 1 - p
 *
 * Override for testing with `?dir=forward`.
 */
import { PACK } from "../pack/active";
import { pageSearch } from "./pageSearch";
export type Direction = "rewind" | "forward";

export const DEFAULT_DIRECTION: Direction = "rewind";

export function toPathU(p: number, dir: Direction): number {
  const c = Math.min(1, Math.max(0, p));
  return dir === "rewind" ? c : 1 - c;
}

export function fromPathU(pathU: number, dir: Direction): number {
  return toPathU(pathU, dir); // the mapping is its own inverse
}

/**
 * +1 when moving forward along the path increases scroll, -1 otherwise.
 * Use for effects that are directional (e.g. skyline erects ahead of the
 * reader and peels behind them).
 */
export function pathSign(dir: Direction): 1 | -1 {
  return dir === "rewind" ? 1 : -1;
}

/** Labels for the two ends of the progress bar, in scroll order. */
export function progressEnds(dir: Direction): [start: string, end: string] {
  return dir === "rewind" ? ["Now", "Then"] : ["Then", "Now"];
}

/** Accessible description of the flight, in reading order. */
export function storyLabel(dir: Direction): string {
  return PACK.config.person.story[dir]; // pack data (JourneyConfig.person)
}

export function readDirection(search: string = pageSearch()): Direction {
  const q = new URLSearchParams(search).get("dir");
  return q === "forward" || q === "rewind" ? q : DEFAULT_DIRECTION;
}
