/**
 * Skyline erect / peel — the signature mechanic.
 *
 * Each building gets a growth interval in SCROLL space, computed from "waves"
 * tied to the beat the reader arrives at (reading order, via direction.ts).
 * The shader ramps height on scroll p:
 *
 *   policy "erect": g = 0 → 1 as the reader scrolls through the interval
 *   policy "peel":  g = 1 → 0
 *
 * Flipping story direction re-maps the intervals; nothing here hardcodes
 * rewind. Buildings near the office are always complete (the office must be a
 * real place from the first frame).
 */
import type { Direction } from "./direction";
import { fromPathU, toPathU } from "./direction";
import type { Vec3 } from "./geo";
import type { Timeline } from "./timeline";

export type SkylinePolicy = "erect" | "peel";

export type SkylineBuilding = { cx: number; cz: number; heightM: number; corridor: boolean; outerTower: boolean };

type WaveBase = {
  /** The beat the reader ARRIVES at, in reading order, during this wave. */
  beat: string;
  /** Per-direction overrides (a retime, not a rewrite). */
  forward?: Partial<Pick<Wave, "beat">>;
};

export type Wave =
  | (WaveBase & {
      /** Towers finish rising as the camera comes within `lead` units (xz) of them. */
      kind: "camera-lead";
      select: "corridor-towers";
      lead: number;
    })
  | (WaveBase & {
      /** Rings outward from a point across a fraction of the arrival span. */
      kind: "radial";
      select: "outer-towers";
      from: Vec3;
      portion: [number, number];
    });

export type SkylineConfig = {
  policy: SkylinePolicy;
  /** Buildings within this radius (units) of `completeAround` are always complete. */
  completeAround: Vec3;
  completeRadius: number;
  /** Corridor buildings at or above this height take part in waves; lower ones are complete. */
  towerMinHeightM: number;
  /** Growth duration per building, in scroll progress. */
  growth: number;
  waves: Wave[];
};

/** p0 = p1 = -1 marks "always complete". */
export const ALWAYS = -1;

function hash(n: number) {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Scroll-space span over which the reader travels INTO beat `i`, in reading order.
 * rewind: path travel into i. forward: path travel out of i (= into i+1), read backwards.
 */
export function arrivalSpan(tl: Timeline, i: number, dir: Direction): [number, number] | null {
  let u0: number, u1: number;
  if (dir === "rewind") {
    if (i === 0) return null;
    u0 = tl.ranges[i].travelStart;
    u1 = tl.ranges[i].holdStart;
  } else {
    if (i >= tl.ranges.length - 1) return null;
    u0 = tl.ranges[i].holdEnd;
    u1 = tl.ranges[i + 1].holdStart;
  }
  const a = fromPathU(u0, dir);
  const b = fromPathU(u1, dir);
  return [Math.min(a, b), Math.max(a, b)];
}

/**
 * Returns interleaved [p0, p1] scroll-space growth intervals per building
 * (p0 < p1; the shader applies the policy). Computed entirely in reading
 * order, so flipping direction keeps "the city assembles as you arrive".
 */
export function computeGrowth(
  buildings: SkylineBuilding[],
  tl: Timeline,
  dir: Direction,
  cfg: SkylineConfig,
): Float32Array {
  const out = new Float32Array(buildings.length * 2).fill(ALWAYS);
  const beatIndex = (id: string) => {
    const i = tl.beats.findIndex((b) => b.id === id);
    if (i < 0) throw new Error(`skyline wave references unknown beat "${id}"`);
    return i;
  };
  const set = (i: number, pDone: number, pa: number, pb = Infinity) => {
    // finish a hair inside the span: intervals are stored as float32
    const p1 = Math.min(pb - 1e-4, Math.max(pa + cfg.growth, pDone));
    out[i * 2] = p1 - cfg.growth;
    out[i * 2 + 1] = p1;
  };
  const r2 = cfg.completeRadius * cfg.completeRadius;
  const near = (b: SkylineBuilding) => {
    const dx = b.cx - cfg.completeAround[0];
    const dz = b.cz - cfg.completeAround[2];
    return dx * dx + dz * dz < r2;
  };

  for (const wave of cfg.waves) {
    const beat = dir === "forward" && wave.forward?.beat ? wave.forward.beat : wave.beat;
    const span = arrivalSpan(tl, beatIndex(beat), dir);
    if (!span) continue;
    const [pa, pb] = span;

    if (wave.kind === "camera-lead") {
      const N = 300;
      const s = tl.createSample();
      const cam: [number, number][] = [];
      for (let k = 0; k <= N; k++) {
        tl.sample(toPathU(pa + ((pb - pa) * k) / N, dir), s);
        cam.push([s.pos.x, s.pos.z]);
      }
      const L2 = wave.lead * wave.lead;
      buildings.forEach((b, i) => {
        if (!b.corridor || b.heightM < cfg.towerMinHeightM || near(b)) return;
        let k = cam.findIndex(([x, z]) => (x - b.cx) ** 2 + (z - b.cz) ** 2 < L2);
        if (k < 0) k = N; // never within reach: finish by the hold
        const jitter = (hash(i) - 0.5) * 0.25 * cfg.growth;
        set(i, Math.min(pb, pa + ((pb - pa) * k) / N + jitter), pa, pb);
      });
    } else {
      const [f0, f1] = wave.portion;
      let maxD = 1;
      const d = buildings.map((b) => {
        if (!b.outerTower) return -1;
        const dist = Math.hypot(b.cx - wave.from[0], b.cz - wave.from[2]);
        maxD = Math.max(maxD, dist);
        return dist;
      });
      buildings.forEach((b, i) => {
        if (d[i] < 0 || near(b)) return;
        const f = f0 + (f1 - f0) * (d[i] / maxD) + (hash(i + 7) - 0.5) * 0.04;
        set(i, Math.min(pb, pa + (pb - pa) * f), pa, pb);
      });
    }
  }
  return out;
}

/** CPU mirror of the shader ramp (tests, debugging). */
export function growthAt(p: number, p0: number, p1: number, policy: SkylinePolicy): number {
  if (p0 === ALWAYS) return 1;
  const t = Math.min(1, Math.max(0, (p - p0) / Math.max(1e-6, p1 - p0)));
  const g = t * t * (3 - 2 * t);
  return policy === "erect" ? g : 1 - g;
}
