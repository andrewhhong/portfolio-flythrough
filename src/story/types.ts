/**
 * Engine types for a journey (shared by every pack). A journey is an ordered list of beats; each beat flies
 * the camera into a locale (or onto the desk globe) and holds there while a caption reads. Packs supply the
 * data (src/packs/<name>/); the engine (timeline, rig, overlay) only sees these shapes.
 */
import type { LatLng, Vec3 } from "./project";

/** A locale id. Each pack defines its own ids (the example pack: "harbor" | "campus"). */
export type LocaleId = string;

export type Locale = {
  id: LocaleId;
  /** Real-world anchor of the local origin; also the point turned to the top of the globe. */
  anchor: LatLng;
  /** Where the locale origin sits in world space. */
  world: Vec3;
};

export type Caption = {
  /** "landing" = a life stage (large type); "waypoint" = a path beat (small). */
  tier: "landing" | "waypoint";
  kicker?: string;
  title?: string;
  place?: string;
  /** Detail lines under the title (e.g. degrees). */
  lines?: string[];
};

export type Palette = {
  sky: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  sun: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** 0 = day, 1 = full night (lit windows, storefronts). */
  night?: number;
  /** Tilt-shift: screen-space height of the sharp band's centre (0 = bottom, 1 = top). */
  focusY?: number;
  /** Tilt-shift blur strength (TiltShift2 `blur`). */
  tiltBlur?: number;
  /** Depth-of-field strength multiplier (default 1); long-lens shots lower it and lean on the tilt band. */
  dofScale?: number;
  /** High-aerial clarity 0..1 (round 4): widens the focal plane and eases the tilt band / bokeh so real building
   *  shapes read from altitude, while close / street beats keep the full miniature blur. */
  aerial?: number;
  /** Round 7g: 0 = nothing in this beat can reflect (no water, dry streets), so the screen-space reflection pass is
   *  skipped (default 1). Blended like the rest; the pass runs whenever the blend is above 0. */
  reflect?: number;
  /** Photographic exposure in stops (round 5, default 0): applied before the filmic curve, so a bright aerial can be
   *  exposed for its sunlit roofs the way a photographer would, instead of clipping them. */
  ev?: number;
  /** HDRI image-based-lighting strength. */
  envIntensity?: number;
  /** Sky dome colour at the horizon (sunset glow); defaults to the fog colour. `sky` is the zenith. */
  horizon?: string;
  /** Star field strength 0..1 (Sky.tsx). */
  stars?: number;
  /** Sun elevation scale (1 = the afternoon key; lower = a low sun and long shadows). */
  sunElev?: number;
  /** The image-based lighting for this beat (a key of src/scene/hdri-manifest.json: 2K Poly Haven HDRIs, one per
   *  place / time of day, lazy-loaded by priority). Default: "citySunset" for dusk palettes (night > 0.35), else "cityDay". */
  hdri?: string;
};

/** A camera pose. Position and look target are WORLD coordinates. */
/**
 * A camera key. `slow` (travel keys; default 1) weights how much of the travel's scroll the path around this key
 * gets: the segments either side take `slow`x their scale-aware share (timeline.ts). Travel speed is uniform in
 * distance / viewing distance, which rightly hurries a globe dive's high cruise, but an up-and-over arc whose
 * top IS the shot (the opening square's aerial establishing) then flashes past; `slow` lets the top dwell.
 */
export type CamKey = { pos: Vec3; look: Vec3; fov?: number; slow?: number };

export type Beat = {
  id: string;
  /** Named scene block (a pack-defined id, e.g. "116-e-16th"; labels live in the pack). */
  block: string;
  /** Which locale renders during this beat; "globe" beats swap locales at their hold midpoint. */
  locale: LocaleId | "globe";
  /** Relative scroll weight of the travel INTO this beat from the previous one. */
  travel: number;
  /** Relative scroll weight of the hold (caption readable, camera drifts). */
  hold: number;
  /** Extra path points during the travel in (world). */
  via?: CamKey[];
  /** ≥2 distinct poses spread across the hold (world). */
  keys: [CamKey, CamKey, ...CamKey[]];
  palette: Palette;
  /**
   * Optional palette for the MIDDLE of the travel in (nov26d #73: the long full-scale flight west to
   * the hometown cruises in clearer air than either end): prev → cruise over the first 30 %, held, then
   * cruise → palette over the last 30 %. Without it the travel blends prev → palette straight through.
   */
  cruise?: Palette;
  caption?: Caption;
  /**
   * Calm camera: heavier gaze damping over this beat (σ as a fraction of the flight, e.g. 0.006) and
   * no gaze lean on its travel — for beats that read hectic (the client, Nov 25: "the opening square … felt hectic").
   */
  calm?: number;
  /** Globe zoom-out beats fire life-moments (M3). */
  globeMoment?: boolean;
  /**
   * Globe hold motion (globe beats). `spin`: extra turns of the ball about its own axis across the hold (default 1
   * for globeMoment beats so every moment passes the camera, 0 otherwise); `turn`: the hold fraction [start, end]
   * over which the ball turns from the last place to the next (default [0.12, 0.88]). A long hop reads best with
   * spin 0 and an early turn (e.g. [0.05, 0.6]): the ball swings over land and rests on the destination.
   */
  globe?: { spin?: number; turn?: [number, number] };
};

