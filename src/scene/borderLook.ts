/**
 * Round 9 B (borders / land-cover transitions: the client, "sand/grass against the water ... more realistic and less
 * blocky"). Its own flag module (look.ts pattern, kept apart so the parallel round-9 workstream's look.ts edits don't
 * collide): on by default, off for `?look=r1..r8` (r7 / r8 = the round 7-8 look) and for `?borders=r8` (A/B of
 * this pass alone). A function for worker code: the geometry worker sees the page's query through __PAGE_SEARCH__.
 */
import { isR7 } from "./look";

const query = (): URLSearchParams =>
  new URLSearchParams((globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ ?? (typeof location === "undefined" ? "" : location.search));

export const isBordersR9 = (): boolean => {
  const q = query();
  const l = q.get("look") ?? ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_LOOK || null);
  return isR7() && l !== "r7" && l !== "r8" && q.get("borders") !== "r8";
};
export const BORDERS_R9 = isBordersR9();
