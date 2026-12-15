/**
 * INFORMATION layer: CV / bio overlays carried by the dwell (orbit) and stroll
 * beats. ONE editable list, keyed by beat id — copy changes never touch scene
 * code. Timing is a window of the beat's hold in READING order (scroll space),
 * so it plays forward for the reader in either story direction.
 *
 * The list is pack data (JourneyConfig.info / contact); this module is the engine side (types, timing).
 * `draft` items (if any are added) show a tag while SHOW_DRAFTS is on.
 */
import { PACK } from "../pack/active";
import type { Direction } from "./direction";
import { fromPathU } from "./direction";
import type { Sample, Timeline } from "./timeline";

/** A call to action on a card (plain link; `external` opens a new tab). */
export type InfoCta = { label: string; href: string; external?: boolean };
export type InfoCard = {
  kind: "card";
  id: string;
  beat: string;
  /** Fraction of the hold (reading order) during which the card shows. */
  at: [number, number];
  kicker?: string;
  title: string;
  lines?: string[];
  /** links under the card (#87: the ending's "See projects" / "Connect on LinkedIn") */
  ctas?: InfoCta[];
  /** small secondary line under the CTAs (e.g. the visible LinkedIn URL — the fallback video / stills can't be clicked) */
  caption?: string;
  /**
   * LinkedIn-style profile card (round 2, the client Dec 14): photo, name, role and place as the site already states
   * them, the LinkedIn mark and a Connect button (`ctas[0]`, external); the other ctas render as secondary links.
   * Nothing beyond the site's own copy (no connection counts etc.).
   */
  profile?: {
    name: string;
    role: string;
    place: string;
    photo?: string;
    url: string;
    /** the card's cover (a crisp frame of the tour itself, round 3) */
    cover?: string;
    /** LinkedIn-style detail rows: true facts only, as the site's timeline states them (packages/content) */
    details?: { icon: "work" | "school"; title: string; sub: string }[];
  };
  draft?: boolean;
};
export type InfoCredits = {
  kind: "credits";
  id: string;
  beat: string;
  heading?: string;
  /** Authored in PATH order (present → past); reversed automatically for forward reading. */
  rows: { label: string; detail?: string; href?: string; draft?: boolean; /** stays last in either direction */ pinEnd?: boolean }[];
};
export type InfoItem = InfoCard | InfoCredits;

export const SHOW_DRAFTS = true;

/** The one contact link (pack data: JourneyConfig.contact). */
export type InfoContact = { label: string; text: string; href: string };
export const CONTACT: InfoContact = PACK.config.contact;

/** The active pack's cards / credit rolls (JourneyConfig.info). */
export const INFO: InfoItem[] = PACK.config.info;

export function visibleInfo(list: InfoItem[] = INFO): InfoItem[] {
  if (SHOW_DRAFTS) return list;
  return list
    .filter((i) => !(i.kind === "card" && i.draft))
    .map((i) => (i.kind === "credits" ? { ...i, rows: i.rows.filter((r) => !r.draft) } : i));
}

export function creditRows(item: InfoCredits, dir: Direction) {
  const body = item.rows.filter((r) => !r.pinEnd);
  const end = item.rows.filter((r) => r.pinEnd);
  return [...(dir === "rewind" ? body : body.reverse()), ...end];
}

/** Reading-order progress through a beat's hold (0..1, can be <0 or >1 outside it). */
export function holdProgress(tl: Timeline, beatId: string, s: Sample, dir: Direction): number {
  const i = tl.beats.findIndex((b) => b.id === beatId);
  if (i < 0) return -1;
  const r = tl.ranges[i];
  const a = fromPathU(r.holdStart, dir);
  const b = fromPathU(r.holdEnd, dir);
  const pa = Math.min(a, b);
  const pb = Math.max(a, b);
  return (fromPathU(s.pathU, dir) - pa) / Math.max(1e-6, pb - pa);
}

/** Card opacity for hold progress t (soft edges). */
export function cardOpacity(card: InfoCard, t: number): number {
  const [a, b] = card.at;
  const f = 0.07;
  if (t <= a - f || t >= b + f) return 0;
  if (t < a) return (t - (a - f)) / f;
  if (t > b) return 1 - (t - b) / f;
  return 1;
}
