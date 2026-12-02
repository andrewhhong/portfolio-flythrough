/**
 * Where the tour starts (#87, ADR-8/10): `?at=<anchor>` beats `?resume=1`, which restores the
 * progress saved in sessionStorage["tour:p"]; otherwise the top of the story. Pure (storage and
 * logger are injected) so it is unit-tested without a browser.
 */
import type { Direction } from "../story/direction";
import { resolveAnchor, type AnchorTimeline } from "./anchors";

export const RESUME_KEY = "tour:p";

export type StartPoint =
  | { source: "anchor"; p: number; anchor: string; beat: string }
  | { source: "resume"; p: number }
  | { source: "top"; p: 0 };

type Store = Pick<Storage, "getItem">;

/** A stored progress value, or null if missing / malformed / out of range. */
export function readSavedP(store: Store | null): number | null {
  let raw: string | null = null;
  try {
    raw = store?.getItem(RESUME_KEY) ?? null;
  } catch {
    return null; // storage blocked (private mode, sandboxed iframe)
  }
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

export function resolveStart(search: string, tl: AnchorTimeline, dir: Direction, store: Store | null, warn: (msg: string) => void = console.warn): StartPoint {
  const q = new URLSearchParams(search);
  const at = q.get("at");
  if (at != null) {
    const r = resolveAnchor(at, tl, dir);
    if (r) return { source: "anchor", p: r.p, anchor: r.anchor, beat: r.beat };
    warn(`[tour] unknown scene anchor ?at=${JSON.stringify(at)}; starting normally`);
  }
  if (q.get("resume") === "1") {
    const p = readSavedP(store);
    if (p != null) return { source: "resume", p };
  }
  return { source: "top", p: 0 };
}

/** Nearest beat (by hold midpoint, scroll space) to progress p: used by the static (reduced-motion) story. */
export function nearestBeat(p: number, beats: readonly { id: string }[], holdMidP: (i: number) => number): string | null {
  let best: string | null = null, d = Infinity;
  beats.forEach((b, i) => {
    const e = Math.abs(holdMidP(i) - p);
    if (e < d) ((d = e), (best = b.id));
  });
  return best;
}
