/**
 * Scene-anchor API (#87, ADR-10): `/?at=<anchor>` opens the tour at a named place.
 *
 * The anchor table is pack data (JourneyConfig.anchors); a unit test asserts every anchor maps to a real
 * beat, so a renamed beat fails CI instead of silently landing a visitor at the start of the tour.
 *
 * Anchor → beat → reading-order progress at the beat's HOLD START. "Reading order" matters for the
 * direction flag: rewind reads the path forwards (hold start = path holdStart); forward reads it
 * backwards, so the first moment of the hold the reader sees is the path's holdEnd. Both are mapped
 * through `fromPathU` and the smaller scroll value wins.
 *
 * No DOM, no three, no journey singleton (the caller passes the timeline + direction).
 */
import { PACK } from "../pack/active";
import { fromPathU, type Direction } from "../story/direction";

/** The active pack's anchor table (JourneyConfig.anchors). */
export const TOUR_ANCHORS: Readonly<Record<string, string>> = PACK.config.anchors;

export type TourAnchor = string;

/** How far into the hold (fraction of its length, reading order) the tour lands: just inside it, so
 *  the beat's caption is already fully up and the camera is at rest, not still arriving. */
export const HOLD_LANDING = 0.04;

/** The minimal timeline shape this needs (structurally compatible with story/timeline's Timeline). */
export type AnchorTimeline = {
  beats: readonly { id: string }[];
  ranges: readonly { holdStart: number; holdEnd: number }[];
};

export type ResolvedAnchor = { anchor: TourAnchor; beat: string; beatIndex: number; p: number };

export function isTourAnchor(id: string): id is TourAnchor {
  return Object.prototype.hasOwnProperty.call(TOUR_ANCHORS, id);
}

/** Reading-order scroll progress at a beat's hold start (plus HOLD_LANDING), or null for an unknown beat. */
export function beatHoldStartP(tl: AnchorTimeline, beatId: string, dir: Direction): number | null {
  const i = tl.beats.findIndex((b) => b.id === beatId);
  if (i < 0) return null;
  const r = tl.ranges[i];
  const a = fromPathU(r.holdStart, dir);
  const b = fromPathU(r.holdEnd, dir);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return lo + (hi - lo) * HOLD_LANDING;
}

/** Resolve an anchor id to its beat and scroll progress; null when the id or its beat is unknown. */
export function resolveAnchor(id: string, tl: AnchorTimeline, dir: Direction): ResolvedAnchor | null {
  if (!isTourAnchor(id)) return null;
  const beat = TOUR_ANCHORS[id];
  const p = beatHoldStartP(tl, beat, dir);
  if (p == null) return null;
  return { anchor: id, beat, beatIndex: tl.beats.findIndex((b) => b.id === beat), p };
}
