/**
 * Timeline: turns BEATS (path order, relative weights) into a sampler over
 * pathU ∈ [0,1]. Direction-agnostic — see direction.ts for p → pathU.
 *
 * Camera position and look-at each run on a centripetal CatmullRomCurve3
 * through every key (vias + hold keys). Timing is decoupled from geometry:
 * each travel / hold span owns a pathU range.
 *
 * HOLDS drift at uniform world speed so captions sit still.
 * TRAVELS are flights (the client, Nov 24: "a real continuous camera flight"):
 *  - scale-aware speed: progress is uniform in distance ÷ viewing distance, so
 *    a globe-to-street dive reads as a steady take-off / cruise / landing on
 *    screen instead of a crawl high up and a rush at the bottom;
 *  - quintic easing: world speed matches the neighbouring holds AND
 *    acceleration is zero at both ends (no jolt where a flight meets a hold);
 *  - the gaze leans into the flight path mid-travel when flying toward the
 *    subject (never on pull-backs), and the camera banks into turns;
 *  - a slight FOV widening at cruise speed sells momentum.
 * Everything is a pure function of pathU, so stills and scrubbing agree.
 */
import { CatmullRomCurve3, Color, Vector3 } from "three";
import type { Beat, Caption, Palette } from "./types";

export type SpanKind = "travel" | "hold";
export type Span = {
  kind: SpanKind;
  beat: number;
  u0: number;
  u1: number;
  /** Curve point index range [k0, k1]. */
  k0: number;
  k1: number;
};

export type BeatRange = { travelStart: number; holdStart: number; holdEnd: number };

export type ResolvedPalette = {
  sky: Color;
  fog: Color;
  fogNear: number;
  fogFar: number;
  sun: Color;
  sunIntensity: number;
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  night: number;
  focusY: number;
  tiltBlur: number;
  /** depth-of-field strength multiplier (1 = the photographic default) */
  dofScale: number;
  aerial: number;
  reflect: number;
  ev: number;
  envIntensity: number;
  horizon: Color;
  stars: number;
  sunElev: number;
  /** IBL: blending from `hdri` to `hdriTo` by `hdriT` (the same key on a hold) */
  hdri: string;
  hdriTo: string;
  hdriT: number;
};

export type Sample = {
  pathU: number;
  pos: Vector3;
  look: Vector3;
  fov: number;
  palette: ResolvedPalette;
  /** Index of the beat whose travel/hold contains pathU. */
  beat: number;
  span: SpanKind;
  /** 0..1 progress within the current span (eased for travel). */
  spanT: number;
  /** Opacity per beat (0 for beats without captions). */
  captionOpacity: number[];
  /** Camera bank about the view axis (radians, + = bank left), applied after lookAt. */
  roll: number;
  /** Normalised speed along the span (eased derivative; ~0 at rest, ~1.9 at cruise). */
  speed: number;
};

const SEG_SAMPLES = 160;
const DEFAULT_FOV = 50;
/** Viewing-distance floor for scale-aware travel speed (units; 1 u = 10 m). */
const SCALE_FLOOR = 2.5;
/** Travel easing end-slope cap: the quintic stays monotone up to 2.0. */
const MAX_TRAVEL_SLOPE = 2.0;
/** Gaze lean into the flight path (0..1) at mid-travel. Was 0.42: its out-and-back swing (sin²) was
 * the largest single source of travel "sinusoiding" (Nov 25 camera round, src/story/cameraFeel.ts). */
const LOOK_AHEAD = 0.25;
/** Banking: radians per (radian of heading per viewing-distance travelled); clamp. */
const BANK_GAIN = 0.16;
const BANK_MAX = 0.15;
const BANK_HOLD = 0.25;
/** Screen-scale cost of turning the view (per radian), so gaze swings take time too. */
const ROT_COST = 2.4;
/** Extra FOV (degrees) at full cruise speed. */
const CRUISE_FOV = 4;

/** Quintic Hermite 0→1 with end slopes m0/m1 and zero end acceleration. */
export function quintic(f: number, m0: number, m1: number) {
  const t = Math.min(1, Math.max(0, f));
  const t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
  const h1 = t - 6 * t3 + 8 * t4 - 3 * t5;
  const h4 = -4 * t3 + 7 * t4 - 3 * t5;
  const h5 = 10 * t3 - 15 * t4 + 6 * t5;
  return h5 + m0 * h1 + m1 * h4;
}
export function quinticSlope(f: number, m0: number, m1: number) {
  const t = Math.min(1, Math.max(0, f));
  const t2 = t * t, t3 = t2 * t, t4 = t3 * t;
  return 30 * t2 - 60 * t3 + 30 * t4 + m0 * (1 - 18 * t2 + 32 * t3 - 15 * t4) + m1 * (-12 * t2 + 28 * t3 - 15 * t4);
}

export const smootherstep = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type Timeline = ReturnType<typeof buildTimeline>;

export function buildTimeline(beats: Beat[], opts: { captionFade?: number } = {}) {
  if (beats.length < 2) throw new Error("timeline needs at least two beats");
  const captionFade = opts.captionFade ?? 0.35;

  // ---- points & spans (in weight units first) ----------------------------
  const pos: Vector3[] = [];
  const look: Vector3[] = [];
  const fov: number[] = [];
  const slow: number[] = [];
  const pushKey = (k: { pos: readonly number[]; look: readonly number[]; fov?: number; slow?: number }) => {
    pos.push(new Vector3(k.pos[0], k.pos[1], k.pos[2]));
    look.push(new Vector3(k.look[0], k.look[1], k.look[2]));
    fov.push(k.fov ?? NaN);
    slow.push(Math.max(0.05, k.slow ?? 1));
  };

  const rawSpans: Omit<Span, "u0" | "u1">[] = [];
  const weights: number[] = [];
  beats.forEach((b, i) => {
    if (b.keys.length < 2) throw new Error(`beat ${b.id} needs ≥2 keys`);
    if (i > 0) {
      const k0 = pos.length - 1;
      (b.via ?? []).forEach(pushKey);
      rawSpans.push({ kind: "travel", beat: i, k0, k1: pos.length });
      weights.push(Math.max(1e-6, b.travel));
    } else if (b.travel > 0) {
      throw new Error("first beat cannot have a travel-in weight");
    }
    const h0 = pos.length;
    b.keys.forEach(pushKey);
    rawSpans.push({ kind: "hold", beat: i, k0: h0, k1: pos.length - 1 });
    weights.push(Math.max(1e-6, b.hold));
  });

  // Fill missing fov by carrying the last known value (vias inherit).
  let lastFov = DEFAULT_FOV;
  for (let i = 0; i < fov.length; i++) {
    if (Number.isNaN(fov[i])) fov[i] = lastFov;
    else lastFov = fov[i];
  }

  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  const spans: Span[] = rawSpans.map((s, i) => {
    const u0 = acc / total;
    acc += weights[i];
    return { ...s, u0, u1: acc / total };
  });
  spans[spans.length - 1].u1 = 1;

  const ranges: BeatRange[] = beats.map((_, i) => {
    const hold = spans.find((s) => s.kind === "hold" && s.beat === i)!;
    const travel = spans.find((s) => s.kind === "travel" && s.beat === i);
    return { travelStart: travel ? travel.u0 : hold.u0, holdStart: hold.u0, holdEnd: hold.u1 };
  });

  // ---- curves + arclength tables -----------------------------------------
  const posCurve = new CatmullRomCurve3(pos, false, "centripetal");
  const lookCurve = new CatmullRomCurve3(look, false, "centripetal");
  const N = pos.length;
  const tOf = (k: number) => k / (N - 1);
  // cum[k][j] = arclength from point k to sample j within segment k (world), and the
  // same in "screen" units: distance ÷ viewing distance (scale-aware travel speed).
  const segCum: Float64Array[] = [];
  const segLen: number[] = [];
  const segCumEff: Float64Array[] = [];
  const segLenEff: number[] = [];
  const scaleAt = (t: number) => posCurve.getPoint(t, _sa).distanceTo(lookCurve.getPoint(t, _sb)) + SCALE_FLOOR;
  const _sa = new Vector3();
  const _sb = new Vector3();
  const _va = new Vector3();
  const _vb = new Vector3();
  const viewDir = (t: number, out: Vector3) => out.subVectors(lookCurve.getPoint(t, _sb), posCurve.getPoint(t, _sa)).normalize();
  {
    const a = new Vector3();
    const b = new Vector3();
    for (let k = 0; k < N - 1; k++) {
      const cum = new Float64Array(SEG_SAMPLES + 1);
      const eff = new Float64Array(SEG_SAMPLES + 1);
      const w = (slow[k] + slow[k + 1]) / 2; // authored dwell (CamKey.slow): this segment's share of the travel
      let sPrev = scaleAt(tOf(k));
      viewDir(tOf(k), _va);
      posCurve.getPoint(tOf(k), a);
      for (let j = 1; j <= SEG_SAMPLES; j++) {
        const t = tOf(k + j / SEG_SAMPLES);
        const sNow = scaleAt(t);
        viewDir(t, _vb);
        posCurve.getPoint(t, b);
        const d = a.distanceTo(b);
        const turn = Math.acos(Math.min(1, Math.max(-1, _va.dot(_vb))));
        cum[j] = cum[j - 1] + d;
        // screen-scale length: travel relative to viewing distance, plus view rotation
        eff[j] = eff[j - 1] + w * Math.hypot(d / ((sPrev + sNow) / 2), ROT_COST * turn);
        sPrev = sNow;
        _va.copy(_vb);
        a.copy(b);
      }
      segCum.push(cum);
      segLen.push(cum[SEG_SAMPLES]);
      segCumEff.push(eff);
      segLenEff.push(eff[SEG_SAMPLES]);
    }
  }

  /** Curve parameter t at arclength fraction f of the point range [k0,k1] (world or screen-scale tables). */
  function tAt(k0: number, k1: number, f: number, cums = segCum, lens = segLen): number {
    if (k1 <= k0) return tOf(k0);
    let L = 0;
    for (let k = k0; k < k1; k++) L += lens[k];
    if (L < 1e-9) return tOf(k0 + (k1 - k0) * f);
    let target = Math.min(1, Math.max(0, f)) * L;
    for (let k = k0; k < k1; k++) {
      if (target <= lens[k] || k === k1 - 1) {
        const cum = cums[k];
        let j = 1;
        while (j < SEG_SAMPLES && cum[j] < target) j++;
        const lo = cum[j - 1];
        const hi = cum[j];
        const local = (j - 1 + (hi > lo ? (target - lo) / (hi - lo) : 0)) / SEG_SAMPLES;
        return tOf(k + Math.min(1, local));
      }
      target -= lens[k];
    }
    return tOf(k1);
  }

  // ---- speed continuity -----------------------------------------------------
  // Each span maps local time f ∈ [0,1] to a progress fraction (holds: cubic
  // Hermite over WORLD arclength; travels: quintic over SCREEN-scale arclength).
  // End slopes make WORLD speed continuous across every boundary: boundary
  // speed = the hold's drift speed, capped so the travel easing stays monotone.
  // A travel's world speed at an end = slope × (screen length / duration) × viewing distance.
  const sumLen = (sp: Span, lens: number[]) => {
    let L = 0;
    for (let k = sp.k0; k < sp.k1; k++) L += lens[k];
    return Math.max(1e-6, L);
  };
  const spanLen = spans.map((sp) => sumLen(sp, segLen));
  const spanLenEff = spans.map((sp) => sumLen(sp, segLenEff));
  const spanDur = spans.map((sp) => Math.max(1e-9, sp.u1 - sp.u0));
  const avgSpeed = spans.map((_, i) => spanLen[i] / spanDur[i]);
  const avgEff = spans.map((_, i) => spanLenEff[i] / spanDur[i]);
  const MAX_HOLD_SLOPE = 2.5;
  /** World speed per unit of travel slope at the span's start / end. */
  // (world length per screen-scale length, measured locally from the tables: it is the viewing
  // distance when the gaze is steady, less while the view is turning)
  const ratioStart = (k: number) => (segCumEff[k][1] > 1e-12 ? segCum[k][1] / segCumEff[k][1] : scaleAt(tOf(k)));
  const ratioEnd = (k: number) => {
    const c = segCum[k], e = segCumEff[k], n = SEG_SAMPLES;
    const de = e[n] - e[n - 1];
    return de > 1e-12 ? (c[n] - c[n - 1]) / de : scaleAt(tOf(k + 1));
  };
  const travelGain = spans.map((sp, i) => (sp.kind === "travel" ? [avgEff[i] * ratioStart(sp.k0), avgEff[i] * ratioEnd(sp.k1 - 1)] : [0, 0]));
  // world speed at the boundary between span i-1 and i (i = 1..n-1)
  const boundary = spans.map((_, i) => {
    if (i === 0) return NaN;
    const a = spans[i - 1];
    const b = spans[i];
    const hold = a.kind === "hold" ? i - 1 : b.kind === "hold" ? i : -1;
    if (hold < 0) return Math.min(avgSpeed[i - 1], avgSpeed[i]);
    const cap =
      a.kind === "travel" ? MAX_TRAVEL_SLOPE * travelGain[i - 1][1] : b.kind === "travel" ? MAX_TRAVEL_SLOPE * travelGain[i][0] : Infinity;
    return Math.min(avgSpeed[hold] * MAX_HOLD_SLOPE, avgSpeed[hold], cap);
  });
  const slopes = spans.map((sp, i) => {
    const vIn = i === 0 ? NaN : boundary[i];
    const vOut = i === spans.length - 1 ? NaN : boundary[i + 1];
    if (sp.kind === "travel") {
      const m0 = Number.isNaN(vIn) ? 0 : vIn / travelGain[i][0];
      const m1 = Number.isNaN(vOut) ? 0 : vOut / travelGain[i][1];
      return [Math.min(MAX_TRAVEL_SLOPE, m0), Math.min(MAX_TRAVEL_SLOPE, m1)] as const;
    }
    const m0 = Number.isNaN(vIn) ? 1 : vIn / avgSpeed[i];
    const m1 = Number.isNaN(vOut) ? 1 : vOut / avgSpeed[i];
    return [Math.min(MAX_HOLD_SLOPE, m0), Math.min(MAX_HOLD_SLOPE, m1)] as const;
  });
  const hermite = (f: number, m0: number, m1: number) => {
    const t = Math.min(1, Math.max(0, f));
    const t2 = t * t;
    const t3 = t2 * t;
    return (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) + (t3 - t2) * m1;
  };
  const hermiteSlope = (f: number, m0: number, m1: number) => {
    const t = Math.min(1, Math.max(0, f));
    return (3 * t * t - 4 * t + 1) * m0 + (-6 * t * t + 6 * t) + (3 * t * t - 2 * t) * m1;
  };

  // ---- palettes ------------------------------------------------------------
  const toResolved = (p: Palette): ResolvedPalette => ({
    sky: new Color(p.sky),
    fog: new Color(p.fog),
    fogNear: p.fogNear,
    fogFar: p.fogFar,
    sun: new Color(p.sun),
    sunIntensity: p.sunIntensity,
    hemiSky: new Color(p.hemiSky),
    hemiGround: new Color(p.hemiGround),
    hemiIntensity: p.hemiIntensity,
    night: p.night ?? 0,
    focusY: p.focusY ?? 0.45,
    tiltBlur: p.tiltBlur ?? 0.28,
    dofScale: p.dofScale ?? 1,
    aerial: p.aerial ?? 0,
    reflect: p.reflect ?? 1,
    ev: p.ev ?? 0,
    envIntensity: p.envIntensity ?? 0.9,
    horizon: new Color(p.horizon ?? p.fog),
    stars: p.stars ?? 0,
    sunElev: p.sunElev ?? 1,
    hdri: p.hdri ?? ((p.night ?? 0) > 0.35 ? "citySunset" : "cityDay"),
    hdriTo: p.hdri ?? ((p.night ?? 0) > 0.35 ? "citySunset" : "cityDay"),
    hdriT: 0,
  });
  const palettes = beats.map((b) => toResolved(b.palette));
  const cruises = beats.map((b) => (b.cruise ? toResolved(b.cruise) : null));
  const smooth01 = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  const lerpPalette = (out: ResolvedPalette, a: ResolvedPalette, b: ResolvedPalette, t: number) => {
    out.sky.copy(a.sky).lerp(b.sky, t);
    out.fog.copy(a.fog).lerp(b.fog, t);
    out.sun.copy(a.sun).lerp(b.sun, t);
    out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
    out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
    out.fogNear = a.fogNear + (b.fogNear - a.fogNear) * t;
    out.fogFar = a.fogFar + (b.fogFar - a.fogFar) * t;
    out.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
    out.hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * t;
    out.night = a.night + (b.night - a.night) * t;
    out.focusY = a.focusY + (b.focusY - a.focusY) * t;
    out.tiltBlur = a.tiltBlur + (b.tiltBlur - a.tiltBlur) * t;
    out.dofScale = a.dofScale + (b.dofScale - a.dofScale) * t;
    out.aerial = a.aerial + (b.aerial - a.aerial) * t;
    out.reflect = a.reflect + (b.reflect - a.reflect) * t;
    out.ev = a.ev + (b.ev - a.ev) * t;
    out.envIntensity = a.envIntensity + (b.envIntensity - a.envIntensity) * t;
    out.horizon.copy(a.horizon).lerp(b.horizon, t);
    out.stars = a.stars + (b.stars - a.stars) * t;
    out.sunElev = a.sunElev + (b.sunElev - a.sunElev) * t;
    out.hdri = a.hdri;
    out.hdriTo = b.hdri;
    out.hdriT = t;
  };

  // ---- captions ------------------------------------------------------------
  const captionWindows = beats.map((b, i) => {
    if (!b.caption) return null;
    const r = ranges[i];
    const inW = i > 0 ? (r.holdStart - r.travelStart) * captionFade : 0;
    const next = ranges[i + 1];
    const outW = next ? (next.holdStart - next.travelStart) * captionFade : 0;
    return { a: r.holdStart - inW, b: r.holdStart, c: r.holdEnd, d: r.holdEnd + outW };
  });
  function captionOpacityAt(i: number, u: number): number {
    const w = captionWindows[i];
    if (!w) return 0;
    if (u >= w.b && u <= w.c) return 1;
    if (u < w.b) return w.b === w.a ? (u >= w.b ? 1 : 0) : smoothstep(w.a, w.b, u);
    return w.d === w.c ? 0 : 1 - smoothstep(w.c, w.d, u);
  }

  function spanIndexAt(u: number): number {
    let lo = 0;
    let hi = spans.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (u >= spans[mid].u1) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function createSample(): Sample {
    return {
      pathU: 0,
      pos: new Vector3(),
      look: new Vector3(),
      fov: DEFAULT_FOV,
      palette: toResolved(beats[0].palette),
      beat: 0,
      span: "hold",
      spanT: 0,
      captionOpacity: beats.map(() => 0),
      roll: 0,
      speed: 0,
    };
  }

  /** Where pathU lands: span, local time, eased progress, curve parameter, normalised speed. */
  function locate(u: number) {
    const si = spanIndexAt(u);
    const s = spans[si];
    const f = (u - s.u0) / Math.max(1e-9, s.u1 - s.u0);
    const [m0, m1] = slopes[si];
    if (s.kind === "travel") {
      const eased = quintic(f, m0, m1);
      return { si, s, f, eased, t: tAt(s.k0, s.k1, eased, segCumEff, segLenEff), speed: quinticSlope(f, m0, m1) };
    }
    const eased = hermite(f, m0, m1);
    return { si, s, f, eased, t: tAt(s.k0, s.k1, eased), speed: hermiteSlope(f, m0, m1) };
  }

  // ---- banking ---------------------------------------------------------------
  const _ta = new Vector3();
  const _tb = new Vector3();
  const _pa = new Vector3();
  const _pb = new Vector3();
  /** Raw bank at pathU: heading change per viewing distance travelled × speed (C1 curves → smoothed below). */
  function rawRoll(u: number): number {
    const L = locate(Math.min(1, Math.max(0, u)));
    const t0 = Math.max(0, L.t - 0.0004), t1 = Math.min(1, L.t + 0.0004);
    posCurve.getTangent(t0, _ta);
    posCurve.getTangent(t1, _tb);
    const ha = Math.hypot(_ta.x, _ta.z), hb = Math.hypot(_tb.x, _tb.z);
    if (ha < 0.2 || hb < 0.2) return 0; // near-vertical flight: no meaningful heading
    const cross = (_ta.z * _tb.x - _ta.x * _tb.z) / (ha * hb);
    const dot = (_ta.x * _tb.x + _ta.z * _tb.z) / (ha * hb);
    const dTheta = Math.atan2(cross, dot);
    const ds = posCurve.getPoint(t0, _pa).distanceTo(posCurve.getPoint(t1, _pb));
    if (ds < 1e-6) return 0;
    const turn = (dTheta / ds) * scaleAt(L.t);
    const horiz = Math.min(1, (ha + hb) / 2) ** 2;
    // holds bank only in proportion to how fast the view actually moves across the screen
    // (an orbit leans a little; the near-static office window drift doesn't)
    const screenRate = (L.speed * avgSpeed[L.si]) / scaleAt(L.t);
    const gain = L.s.kind === "hold" ? BANK_GAIN * BANK_HOLD * smootherstep((screenRate - 2) / 13) : BANK_GAIN;
    return Math.max(-BANK_MAX, Math.min(BANK_MAX, gain * turn * Math.min(1.6, L.speed) * horiz));
  }
  // Curvature of a C1 curve jumps at knots and the finite-difference estimate is noisy, so
  // bank is precomputed on a dense pathU grid, Gaussian-smoothed (σ ≈ 0.4% of the flight,
  // two passes), and interpolated: smooth, deterministic, and cheap per frame.
  const ROLL_N = 4000;
  const rollTable = (() => {
    let a = Float64Array.from({ length: ROLL_N + 1 }, (_, i) => rawRoll(i / ROLL_N));
    const sigma = 0.004 * ROLL_N, R = Math.ceil(sigma * 3);
    const w = Array.from({ length: 2 * R + 1 }, (_, k) => Math.exp(-((k - R) ** 2) / (2 * sigma * sigma)));
    for (let pass = 0; pass < 2; pass++) {
      const b = new Float64Array(ROLL_N + 1);
      for (let i = 0; i <= ROLL_N; i++) {
        let acc = 0, ws = 0;
        for (let k = -R; k <= R; k++) {
          const j = i + k;
          if (j < 0 || j > ROLL_N) continue;
          acc += w[k + R] * a[j];
          ws += w[k + R];
        }
        b[i] = acc / ws;
      }
      a = b;
    }
    return a;
  })();
  const rollAt = (u: number) => {
    const x = Math.min(1, Math.max(0, u)) * ROLL_N;
    const i = Math.min(ROLL_N - 1, Math.floor(x));
    return rollTable[i] + (rollTable[i + 1] - rollTable[i]) * (x - i);
  };

  const _tan = new Vector3();
  const _dir = new Vector3();
  const _fwd = new Vector3();

  /** Raw camera geometry at pathU (curves + gaze lean + cruise FOV), before smoothing. */
  function rawGeom(u: number, P: Vector3, Lk: Vector3): number {
    const { s, f, t, speed } = locate(u);
    posCurve.getPoint(t, P);
    lookCurve.getPoint(t, Lk);
    const ft = t * (N - 1);
    const fk = Math.min(N - 2, Math.floor(ft));
    let fv = fov[fk] + (fov[fk + 1] - fov[fk]) * smootherstep(ft - fk);
    if (s.kind === "travel") {
      // lean the gaze into the flight path (only while flying TOWARD what we're looking at)
      _dir.subVectors(Lk, P);
      const dist = _dir.length();
      if (dist > 1e-6) {
        _dir.divideScalar(dist);
        posCurve.getTangent(t, _tan);
        _fwd.set(_tan.x, _tan.y * 0.35, _tan.z).normalize();
        _fwd.y -= 0.22; // keep a downward, tabletop-miniature pitch
        _fwd.normalize();
        const toward = Math.min(1, Math.max(0, _dir.dot(_tan) * 1.5));
        // no lean at globe altitude: the lean flattens the tangent (y × 0.35), so a near-vertical dive
        // stared along its small sideways drift (the far city dive looked at the school region, Nov 25)
        const low = 1 - smootherstep((P.y - 150) / 450);
        const w = (beats[s.beat].calm ? 0 : LOOK_AHEAD) * Math.sin(Math.PI * f) ** 2 * toward * low;
        if (w > 1e-4) Lk.copy(P).addScaledVector(_dir.lerp(_fwd, w).normalize(), dist);
      }
      fv += CRUISE_FOV * smootherstep((speed - 0.9) / 0.9);
    }
    return fv;
  }

  // ---- de-kinked camera path ---------------------------------------------------
  // Centripetal Catmull-Rom is smooth in shape but its parameter speed jumps at every
  // control point; position is re-timed by arclength, but the LOOK target rides the same
  // parameter, so the gaze kinked at each key (a visible wobble in the pan). The raw
  // geometry is sampled on a dense pathU grid, Gaussian-smoothed (odd reflection at the ends
  // keeps first/last keys exact) and read back with a C1 Catmull-Rom over the table.
  // Position: σ ≈ 0.05% of the flight (routes are clearance-checked; don't cut corners).
  // Gaze: smoothed as a unit DIRECTION, σ ≈ 0.2% (≈ 4 vh of scroll per σ), so the view eases
  // through each key instead of flicking (the client, Nov 25: "the camera thrashes a little more than
  // it needs to"); calm beats widen it, and it fades out at globe altitude.
  const PATH_N = 8000;
  const PATH_SIGMA = 0.0005;
  /** Gaze-direction smoothing (fraction of the flight, σ): removes the flick at every key. */
  const LOOK_SIGMA = 0.002;
  /** Per-beat calm (Beat.calm): heavier gaze damping across the beat, ramped in / out over CALM_RAMP. */
  const CALM_RAMP = 0.008;
  const lookSigmaAt = (u: number) => {
    let s = LOOK_SIGMA;
    beats.forEach((b, i) => {
      if (!b.calm) return;
      const r = ranges[i];
      const win = smoothstep(r.travelStart - CALM_RAMP, r.travelStart, u) * (1 - smoothstep(r.holdEnd, r.holdEnd + CALM_RAMP, u));
      s = Math.max(s, LOOK_SIGMA + (b.calm - LOOK_SIGMA) * win);
    });
    return s;
  };
  const pathTab = (() => {
    const n = PATH_N + 1;
    const raw = new Float64Array(n * 7);
    const P = new Vector3(), Lk = new Vector3();
    for (let i = 0; i < n; i++) {
      const fv = rawGeom(i / PATH_N, P, Lk);
      raw.set([P.x, P.y, P.z, Lk.x, Lk.y, Lk.z, fv], i * 7);
    }
    const out = new Float64Array(n * 7);
    // position (and look distance): light smoothing, the routes are clearance-checked
    // look DIRECTION: heavier, so the gaze swings slowly (a calm pan, no flick at each key)
    const gauss = (frac: number) => {
      const sigma = Math.max(0.5, frac * PATH_N), R = Math.ceil(sigma * 3.5);
      const w = Array.from({ length: 2 * R + 1 }, (_, k) => Math.exp(-((k - R) ** 2) / (2 * sigma * sigma)));
      const ws = w.reduce((x, y) => x + y, 0);
      return { R, w: w.map((x) => x / ws) };
    };
    type Kernel = { R: number; w: number[] };
    const blur = (src: Float64Array, stride: number, c: number, g: Kernel | ((i: number) => Kernel), dst: Float64Array) => {
      // odd reflection at the ends keeps the first / last keys exact
      const at = (j: number) => (j < 0 ? 2 * src[c] - src[-j * stride + c] : j > PATH_N ? 2 * src[PATH_N * stride + c] - src[(2 * PATH_N - j) * stride + c] : src[j * stride + c]);
      for (let i = 0; i < n; i++) {
        const k0 = typeof g === "function" ? g(i) : g;
        let acc = 0;
        for (let k = -k0.R; k <= k0.R; k++) acc += k0.w[k + k0.R] * at(i + k);
        dst[i * stride + c] = acc;
      }
    };
    const gp = gauss(PATH_SIGMA);
    // per-sample gaze kernel: the shared base kernel, or an exact one where a calm beat widens σ
    // (σ varies continuously: no quantisation steps, which would show as kinks)
    const base = gauss(LOOK_SIGMA);
    // …and none at globe altitude: the dives must stare at their destination (bugs.md #53), so the
    // damping fades out above the ball → scene hand-off, like the gaze lean
    const flat = gauss(PATH_SIGMA);
    const gl = (i: number) => {
      const low = 1 - smootherstep((raw[i * 7 + 1] - 150) / 450);
      if (low <= 0) return flat;
      const sg = PATH_SIGMA + (lookSigmaAt(i / PATH_N) - PATH_SIGMA) * low;
      return Math.abs(sg - LOOK_SIGMA) < 1e-7 ? base : gauss(sg);
    };
    // split look into unit direction + distance
    const dl = new Float64Array(n * 4);
    for (let i = 0; i < n; i++) {
      const dx = raw[i * 7 + 3] - raw[i * 7], dy = raw[i * 7 + 4] - raw[i * 7 + 1], dz = raw[i * 7 + 5] - raw[i * 7 + 2];
      const L = Math.max(1e-9, Math.hypot(dx, dy, dz));
      dl.set([dx / L, dy / L, dz / L, L], i * 4);
    }
    const dls = new Float64Array(n * 4);
    for (let c = 0; c < 3; c++) blur(raw, 7, c, gp, out);
    for (let c = 0; c < 3; c++) blur(dl, 4, c, gl, dls);
    blur(dl, 4, 3, gp, dls);
    for (let i = 0; i < n; i++) {
      const x = dls[i * 4], y = dls[i * 4 + 1], z = dls[i * 4 + 2], L = dls[i * 4 + 3] / Math.max(1e-9, Math.hypot(x, y, z));
      out[i * 7 + 3] = out[i * 7] + x * L;
      out[i * 7 + 4] = out[i * 7 + 1] + y * L;
      out[i * 7 + 5] = out[i * 7 + 2] + z * L;
    }
    // fov: the gaze kernel too (round 2 camera audit, scripts/qa/camera-motion.test.ts): the per-key fov stepped
    // ~2.5° within 0.2 vh at six key boundaries (with a Catmull-Rom overshoot), a zoom pop on one scroll tick
    blur(raw, 7, 6, gl, out);
    return out;
  })();
  /** C1 (uniform Catmull-Rom) read of the smoothed table. */
  function readPath(u: number, P: Vector3, Lk: Vector3): number {
    const x = Math.min(1, Math.max(0, u)) * PATH_N;
    const i = Math.min(PATH_N - 1, Math.floor(x));
    const t = x - i, t2 = t * t, t3 = t2 * t;
    const i0 = Math.max(0, i - 1), i2 = i + 1, i3 = Math.min(PATH_N, i + 2);
    const v = (c: number) => {
      const p0 = pathTab[i0 * 7 + c], p1 = pathTab[i * 7 + c], p2 = pathTab[i2 * 7 + c], p3 = pathTab[i3 * 7 + c];
      return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    };
    P.set(v(0), v(1), v(2));
    Lk.set(v(3), v(4), v(5));
    return v(6);
  }

  // The path's first hold (the opening shot) climbs straight into a steep rise in the next beat, and the C1 spline
  // can't get from a flat start into a steep climb over a few cm of height without dipping first: the camera
  // went up ~0.6 cm, down ~70 cm, then back up during the opening hold (the client, nov29: "the camera jumps up and
  // then right back down at the start"). Over that hold the height follows y0 + Δ·t^k instead: monotone, flat at
  // the start, and k is chosen so its slope at the end equals the spline's — so it joins the next beat C1 (no
  // kink). x / z / gaze are untouched. Only used when the spline itself isn't monotone there and k ≥ 1.
  // Guarded by timeline.test.ts and scripts/qa/opening-steady.mjs.
  let open: { y0: number; dy: number; k: number } | null | undefined;
  function openingShape() {
    if (open !== undefined) return open;
    const r = ranges[0], L = r.holdEnd - r.holdStart, p = new Vector3(), l = new Vector3();
    const N = 200, ys: number[] = [];
    for (let i = 0; i <= N; i++) {
      readPath(r.holdStart + (L * i) / N, p, l);
      ys.push(p.y);
    }
    const dy = ys[N] - ys[0], up = dy >= 0;
    const monotone = ys.every((y, i) => i === 0 || (up ? y >= ys[i - 1] - 1e-9 : y <= ys[i - 1] + 1e-9));
    const h = L / 2000;
    readPath(r.holdEnd - h, p, l);
    const yb = p.y;
    readPath(r.holdEnd, p, l);
    const slope = ((p.y - yb) / h) * L; // dy/dt at the end, t = 0..1 over the hold
    const k = Math.abs(dy) > 1e-6 ? slope / dy : 0;
    open = monotone || k < 1 ? null : { y0: ys[0], dy, k };
    return open;
  }

  /** Sample the timeline at pathU, writing into `out` (allocation-free). */
  function sample(pathU: number, out: Sample = createSample()): Sample {
    const u = Math.min(1, Math.max(0, Number.isFinite(pathU) ? pathU : 0));
    const { s, eased, speed } = locate(u);
    out.fov = readPath(u, out.pos, out.look);
    if (s.kind === "hold" && s.beat === 0 && ranges[0].holdEnd > ranges[0].holdStart) {
      const o = openingShape();
      if (o) out.pos.y = o.y0 + o.dy * Math.pow((u - ranges[0].holdStart) / (ranges[0].holdEnd - ranges[0].holdStart), o.k);
    }
    out.roll = rollAt(u);
    out.speed = speed;
    if (s.kind === "travel") {
      const c = cruises[s.beat];
      if (!c) lerpPalette(out.palette, palettes[s.beat - 1], palettes[s.beat], eased);
      else if (eased < 0.5) lerpPalette(out.palette, palettes[s.beat - 1], c, smooth01(eased / 0.3));
      else lerpPalette(out.palette, c, palettes[s.beat], smooth01((eased - 0.7) / 0.3));
    }
    else lerpPalette(out.palette, palettes[s.beat], palettes[s.beat], 0);
    out.pathU = u;
    out.beat = s.beat;
    out.span = s.kind;
    out.spanT = eased;
    for (let i = 0; i < beats.length; i++) out.captionOpacity[i] = captionOpacityAt(i, u);
    return out;
  }

  /** pathU at the middle of a beat's hold — handy for stills and screenshots. */
  const holdMid = (i: number) => (ranges[i].holdStart + ranges[i].holdEnd) / 2;

  return { beats, spans, ranges, sample, createSample, holdMid, captionOpacityAt, totalWeight: total, spanLen, spanDur };
}

export type { Caption };
