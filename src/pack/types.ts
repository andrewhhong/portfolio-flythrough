/**
 * The journey-pack contract (engine). A pack is one person's fly-through: its content as typed data
 * (JourneyConfig, normally src/packs/<name>/journey.config.ts), the camera choreography that turns that
 * script into beats, and the scene modules that draw each locale. The engine only ever reaches a pack
 * through src/pack/active.ts (data), src/pack/scenes.tsx (scenes) and src/pack/builds.ts (worker jobs),
 * so swapping packs is a three-line change (see docs/open-source/BUILD_A_PLACE.md).
 */
import type { InfoContact, InfoItem } from "../story/info";
import type { LifeMoment } from "../story/moments";
import type { LatLng, Vec3 } from "../story/project";
import type { SkylineConfig } from "../story/skyline";
import type { Sample } from "../story/timeline";
import type { Scene } from "three";
import type { Beat, Caption, LocaleId } from "../story/types";

/** One beat of the script: where, how long, and what it says. The camera for it lives in the pack's choreography. */
export type BeatScript = {
  id: string;
  /** Scene block (labels in JourneyConfig.blocks; "globe" for globe hops). */
  block: string;
  /** Which locale renders during this beat; "globe" beats hop between locales at their hold midpoint. */
  locale: LocaleId | "globe";
  /** Relative scroll weight of the travel INTO this beat from the previous one (0 for the first beat). */
  travel: number;
  /** Relative scroll weight of the hold (caption readable, camera drifts). */
  hold: number;
  caption?: Caption;
  /** Globe hops that show life moments (pins / arcs) on the ball. */
  globeMoment?: boolean;
  /**
   * Globe hold motion (globe beats). `spin`: extra turns of the ball about its own axis across the hold (default 1
   * for globeMoment beats so every moment passes the camera, 0 otherwise); `turn`: the hold fraction [start, end]
   * over which the ball turns from the last place to the next (default [0.12, 0.88]). A long hop reads best with
   * spin 0 and an early turn (e.g. [0.05, 0.6]): the ball swings over land and rests on the destination.
   */
  globe?: { spin?: number; turn?: [number, number] };
};

/** The camera half of a beat (everything that isn't script). */
export type Choreography = Omit<Beat, keyof BeatScript>;

export type LocaleConfig = {
  /** Real-world anchor of the locale origin; also the point turned to the top of the globe. */
  anchor: LatLng;
  /** Human label (debug HUD, docs). Never shown as an on-screen place call-out. */
  label: string;
  /** Where the locale origin sits in world space (default: the world origin = the top of the globe). */
  world?: Vec3;
};

export type JourneyConfig = {
  /** Pack id (folder name under src/packs/). */
  id: string;
  /** Whose journey it is: the site name (top bar, loader) and the accessible description in each reading direction. */
  person: { name: string; story: { rewind: string; forward: string } };
  /** Named real places (lat/lng) the scenes and cameras refer to. */
  places: Record<string, LatLng>;
  /** Locales in flight order. */
  locales: Record<LocaleId, LocaleConfig>;
  /** Scene block id -> label (debug labels). */
  blocks: Record<string, string>;
  /** The script, in canonical PATH order (the first beat is the opening scene). */
  beats: BeatScript[];
  /** Pins / arcs on the globe hops. */
  moments: LifeMoment[];
  /** CV / bio cards and credit rolls keyed to beats. */
  info: InfoItem[];
  /** The one contact link in the footer and the closing card. */
  contact: InfoContact;
  /** Photo spots on the globe: the trips manifest written by scripts/photos/vacation.mjs, relative to the site root
   *  (default "data/vacations.json"). Each trip lights its country on the ball; a click opens its photos. */
  trips?: string;
  /** Data credits shown in the footer after the OpenStreetMap line (engine assets are credited by the engine). */
  credits: string[];
  /** `/?at=<anchor>` deep links (e.g. from a portfolio page): anchor name -> beat id. */
  anchors: Record<string, string>;
  /** Camera tuning by beat / locale id (optional). */
  camera?: {
    /** Beats whose TRAVEL disables drag-to-look (e.g. a long flight over deliberately low-detail ground). */
    dragLockedTravels?: string[];
    /** Locales where the near plane scales with height above the ground (flat, building-low patches seen from far). */
    groundNearLocales?: LocaleId[];
  };
  /** Load order: the opening locale is the critical path; later places mount one at a time in flight order. */
  loading: {
    opening: LocaleId;
    /** Later places in flight order; `second` = a split locale's second half, gated separately. */
    order: { place: LocaleId; second?: string }[];
    /** Beats gated on a split locale's SECOND half (beat id -> `second` place id). */
    beatPlace?: Record<string, string>;
    /** /data/ file patterns per later place (the loader's per-place byte totals and the prefetch queue). */
    files: Record<string, RegExp>;
  };
};

/**
 * Optional "globe shift": move the ball, the bend centre and globe-beat cameras by `offset` (locale units, xz)
 * so a dive can land on a point far from its locale's origin (the client's pack: the far city, ~20 km east of the
 * the hometown origin). `weight` says how much of the offset applies at a sample; `cameraWeight` how much the
 * authored camera moves with the ball; `diveBeat` looks at the shifted pole while the ball is still visible.
 */
export type GlobeShift = {
  offset: [number, number];
  weight: (beat: Beat, s: Sample) => number;
  cameraWeight: (beat: Beat, s: Sample, weight: number) => number;
  diveBeat?: string;
};

export type JourneyPack = {
  config: JourneyConfig;
  /** Script + choreography (mergeChoreography). */
  beats: Beat[];
  /** World-space locale origins/anchors derived from config.locales. */
  locales: Record<LocaleId, { id: LocaleId; anchor: LatLng; world: Vec3 }>;
  /** NYC-style skyline erect / peel (optional; packs without it get the default policy). */
  skyline?: SkylineConfig;
  globeShift?: GlobeShift;
  /**
   * Optional per-frame hook, run by the rig after locale gating for every sample (live and capture): e.g. swap a
   * hand-built locale for another layer over some beats (the client's pack: the opt-in Google tiles reference).
   */
  onSample?: (beat: Beat, s: Sample, scene: Scene) => void;
};
