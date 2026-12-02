/**
 * Life moments shown on the globe zoom-outs (engine). The list itself is pack data
 * (JourneyConfig.moments): adding or removing a place is a data change, never a scene change.
 * Approximate coordinates are fine (brief). No dates, origins or details are
 * implied beyond what is written.
 */
import type { LatLng } from "./project";
import { PACK } from "../pack/active";

export type LifeMoment = {
  id: string;
  place: string;
  latlng: LatLng;
  type: "vacation" | "worktrip";
  /** Optional still (AVIF/WebP) the owner has rights to. */
  photo?: string;
  /** For A→B hops (work trips): arcs are drawn from latlng to toLatlng. */
  toPlace?: string;
  toLatlng?: LatLng;
  /** How hard the corridor pulses (number of stacked / repeated traces). */
  repetitions?: number;
  caption?: string;
  /** Limit to specific globe beats (beat ids). Default: every globe moment. */
  at?: string[];
  /**
   * Nudge the place's label / card off the pin by [dLat, dLng] degrees (with a leader line back to
   * the pin), so close neighbours (two close neighbours) never overlap.
   */
  labelOffset?: LatLng;
};

/** The active pack's moments (src/packs/<name>/journey.config.ts). */
export const MOMENTS: LifeMoment[] = PACK.config.moments;

/** Globe beats that play life moments (quiet hops, e.g. the hop home to the hometown, play none). */
const MOMENT_BEATS = new Set(PACK.beats.filter((b) => b.globeMoment).map((b) => b.id));

export function momentsFor(beatId: string, list: LifeMoment[] = MOMENTS) {
  if (!MOMENT_BEATS.has(beatId)) return [];
  return list.filter((m) => !m.at || m.at.includes(beatId));
}
