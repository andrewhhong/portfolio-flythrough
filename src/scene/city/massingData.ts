/** Loader for public/data/nyc-massing.bin (format: scripts/osm/build.mjs). OSM © contributors, ODbL. */
import { fetchBin } from "../binData";

export const FLAG = {
  corridor: 1,
  outerTower: 2,
  /** Seven hand-built hero buildings per locale (the pack names them, e.g. scene/nyc/heroFlags.ts). */
  hero1: 4,
  hero2: 8,
  hero3: 16,
  hero4: 32,
  hero5: 64,
  hero6: 128,
  hero7: 256,
  /** Hand-built skyline tower (src/scene/nyc/landmarkTowers.ts): Hudson Yards, One Vanderbilt, 432 Park ...
   *  Tagged at runtime by tagTowerHeroes (which tower = Building.hero); bits 13–14 are free in every locale. */
  tower: 8192,
  /** OSM building part inside a hand-built tower's footprint: suppressed (the hero draws the whole building). */
  heroPart: 16384,
} as const;
/** Facade material class from OSM tags (scripts/osm/build.mjs): (flags >> MAT_SHIFT) & 7. */
export const MAT_SHIFT = 10;
export const MAT = { unknown: 0, glass: 1, brick: 2, stone: 3, concrete: 4, metal: 5 } as const;
export const materialClass = (flags: number) => (flags >> MAT_SHIFT) & 7;
/** Any hand-built hero/landmark (excluded from generic massing). */
export const HERO_MASK = 4 | 8 | 16 | 32 | 64 | 128 | 256 | 8192 | 16384;

export type Building = {
  cx: number;
  cz: number;
  /** Heights in world units (1u = 10 m). */
  h: number;
  minH: number;
  heightM: number;
  /** Absolute x,z pairs (NYC-local units). */
  ring: Float32Array;
  flags: number;
  /** Hero overrides (hand-built parts). */
  kind?: number;
  color?: string;
  /** Per-wall facade kind by outward normal (e.g. glass toward Times Square, stone elsewhere). */
  edgeKind?: (nx: number, nz: number) => number;
  /** Growth base for stacked parts (tiers erect together from the building's ground). */
  base?: number;
  /** Disable procedural setbacks (heroes provide their own). */
  noTiers?: boolean;
  /** Facade-style seed override (heroes pick their curtain-wall / masonry style). */
  seed?: number;
  /** Pitched roof (houses): gable along the footprint's long axis. */
  gable?: boolean;
  /** round 3: the pitched roof is HIPPED (slopes on all four sides; with `gable`), and/or has a chimney */
  hip?: boolean;
  chimney?: boolean;
  /**
   * Opt-in district facade skin (wall-kind code 1.5–1.9, e.g. Boston's rowhouses / warehouses; see
   * src/scene/build/bostonSkins.ts). Only read by a city material created with `districtSkins`;
   * unlike `kind` it keeps the measured roof, parapet and setbacks. Unset everywhere else.
   */
  skin?: number;
  /** Hand-built tower id (FLAG.tower; landmarkTowers.ts). */
  hero?: string;
  /**
   * Hero parts only: a top outline with the same vertex count as `ring` (tapered / leaning walls) and
   * per-vertex top heights (sloped roofs). Absent = a straight prism to `h`. `h` must be the highest top.
   */
  topRing?: Float32Array;
  topH?: Float32Array;
};

const Q = 0.05;

export function parseMassing(buf: ArrayBuffer): Building[] {
  const v = new DataView(buf);
  const magic = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
  if (magic !== "NYM1") throw new Error(`bad massing file (${magic})`);
  const n = v.getUint32(4, true);
  const out: Building[] = new Array(n);
  let o = 8;
  for (let i = 0; i < n; i++) {
    const cx = v.getFloat32(o, true);
    const cz = v.getFloat32(o + 4, true);
    const hdm = v.getUint16(o + 8, true);
    const mdm = v.getUint16(o + 10, true);
    const nv = v.getUint16(o + 12, true);
    const flags = v.getUint16(o + 14, true);
    o += 16;
    const ring = new Float32Array(nv * 2);
    for (let k = 0; k < nv; k++) {
      ring[k * 2] = cx + v.getInt16(o, true) * Q;
      ring[k * 2 + 1] = cz + v.getInt16(o + 2, true) * Q;
      o += 4;
    }
    out[i] = { cx, cz, h: hdm / 100, minH: mdm / 100, heightM: hdm / 10, ring, flags };
  }
  return out;
}

const cache = new Map<string, Promise<Building[]>>();
/** Locale data prefix (public/data/<locale>-massing.bin). */
export function loadMassing(locale = "nyc"): Promise<Building[]> {
  let p = cache.get(locale);
  if (p) return p;
  p = fetchBin(`${import.meta.env.BASE_URL}data/${locale}-massing.bin`).then(parseMassing);
  cache.set(locale, p);
  return p;
}

/**
 * An OSM park / pitch / track. The optional fields are surveyed overrides:
 * `frame` = an explicit painting frame (sports.tsx FieldFrame: origin, unit long axis, half extents, sport code)
 * instead of the one inferred from the ring; `surface` = the merged surface layer it joins; `kit` = which
 * generic furniture it gets (all on unless set false).
 */
export type Park = {
  name: string;
  ring: [number, number][];
  kind?: "track" | "pitch";
  sport?: string;
  frame?: { ox: number; oz: number; ux: number; uz: number; hl: number; hw: number; code: number };
  surface?: "track" | "turf" | "court";
  kit?: { stands?: boolean; lights?: boolean; fence?: boolean };
};
const parks = new Map<string, Promise<Park[]>>();
export function loadParks(locale = "nyc"): Promise<Park[]> {
  let p = parks.get(locale);
  if (!p) parks.set(locale, (p = fetch(`${import.meta.env.BASE_URL}data/${locale}-parks.json`).then((r) => r.json())));
  return p;
}
