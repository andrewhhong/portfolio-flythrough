/**
 * Tabletop figurines for the diorama (the client, Nov 24: props should read as little
 * handcrafted miniatures, not generic low-detail 3D):
 *  - vehicles: Kenney "Car Kit" (CC0) die-cast-style models, re-proportioned and
 *    simplified offline (scripts/assets/pack-figurines.mjs); body paint is tinted
 *    per instance (aTint), lights glow at dusk;
 *  - people: HO-scale model-railway figures (realistic ~7.5-heads proportions,
 *    painted shirt / trousers / skin / hair, walking stride) — built here.
 * Loaded once, before any locale reveals (see build/client.ts).
 */
import { BufferAttribute, BufferGeometry, Color, BoxGeometry, CylinderGeometry, Matrix4, SphereGeometry, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Packed = { pos: number[]; nrm: number[]; col: number[]; tint: number[] };
export type VehicleId = "sedan" | "suv" | "hatch" | "taxi" | "van";

let cache: Promise<Record<VehicleId, Packed>> | null = null;
let loaded: Record<VehicleId, Packed> | null = null;
export function loadFigurines() {
  cache ??= fetch(`${import.meta.env.BASE_URL}assets/figurines/vehicles.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`figurines: ${r.status}`);
      return r.json() as Promise<Record<VehicleId, Packed>>;
    })
    .then((v) => (loaded = v));
  return cache;
}

/** A die-cast vehicle geometry (forward = +z, wheels on y = 0). Falls back to a block if not loaded. */
export function vehicle(id: VehicleId): BufferGeometry {
  const v = loaded?.[id];
  const g = new BufferGeometry();
  if (!v) {
    const b = new BoxGeometry(0.17, 0.12, 0.44).translate(0, 0.06, 0).toNonIndexed();
    const n = b.getAttribute("position").count;
    b.setAttribute("color", new BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    b.setAttribute("aTint", new BufferAttribute(new Float32Array(n).fill(1), 1));
    b.setAttribute("aGlow", new BufferAttribute(new Float32Array(n), 1));
    return b;
  }
  const n = v.pos.length / 3;
  let zMax = 0;
  for (let i = 0; i < n; i++) zMax = Math.max(zMax, Math.abs(v.pos[i * 3 + 2]));
  const glow = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = v.col[i * 3], gg = v.col[i * 3 + 1], b = v.col[i * 3 + 2], z = v.pos[i * 3 + 2];
    if (v.tint[i]) continue;
    // headlights: bright near-white paint at the nose; tail-lights: red paint at the tail
    if (z > zMax * 0.8 && r > 0.7 && gg > 0.65 && b > 0.5) glow[i] = 1;
    else if (z < -zMax * 0.8 && r > 0.45 && gg < 0.2 && b < 0.2) glow[i] = 0.7;
  }
  g.setAttribute("position", new BufferAttribute(Float32Array.from(v.pos), 3));
  const nrm = Float32Array.from(v.nrm);
  for (let i = 0; i < nrm.length; i += 3) if (Math.abs(nrm[i]) + Math.abs(nrm[i + 1]) + Math.abs(nrm[i + 2]) < 1e-6) nrm[i + 1] = 1; // never a zero normal (NaN → bloom blackout)
  g.setAttribute("normal", new BufferAttribute(nrm, 3));
  // the client (nov30b: "retune the die-cast paint away from mint-green"): the Kenney SUV / hatch / van carry baked
  // green body panels (linear ~0.05, 0.40, 0.20 = sRGB mint) that never took the instance paint (the van's whole
  // body). Those panels become paintable white, keeping their facet shading, so every car wears its palette colour.
  const col = Float32Array.from(v.col), tint = Float32Array.from(v.tint);
  for (let i = 0; i < n; i++) {
    const r = col[i * 3], gg = col[i * 3 + 1], b = col[i * 3 + 2];
    if (tint[i] || !(gg > 0.25 && gg > r * 3 && gg > b * 1.6)) continue;
    const f = Math.min(1, gg / 0.55);
    col.set([f, f, f], i * 3);
    tint[i] = 1;
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setAttribute("aTint", new BufferAttribute(tint, 1));
  g.setAttribute("aGlow", new BufferAttribute(glow, 1));
  g.computeBoundingSphere();
  return g;
}

// --- HO-scale figure -----------------------------------------------------------
const lin = (hex: string) => new Color(hex); // three Colors are linear already
function part(g: BufferGeometry, hex: string, tint: number) {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute("position").count;
  const c = lin(hex);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute("color", new BufferAttribute(col, 3));
  ng.setAttribute("aTint", new BufferAttribute(new Float32Array(n).fill(tint), 1));
  ng.setAttribute("aGlow", new BufferAttribute(new Float32Array(n), 1));
  ng.deleteAttribute("uv");
  return ng;
}
/**
 * HO-scale painted figures (the client, Nov 25: "some of the miniature people look hella weird at the
 * legs... I just wanted cute miniature figurines"; style: refs/figurine-refs, Preiser-type castings).
 *
 * Why the old figure's legs looked wrong: each leg was a cylinder tilted about its own centre and
 * then pushed forward / back, so the hip ended up 17 cm in front of (or behind) a torso only ±12 cm
 * deep while the FOOT swung under the body — and that leg's shoe sat 19 cm forward, off the leg's
 * end. The legs crossed in an X with floating shoes. Sitters were the same striding figure shrunk to
 * 62–78 %, so seated people read as tiny striding children; and the far stand-in was a capsule.
 *
 * Now every limb is built from joint to joint (hip → foot, shoulder → hand), so nothing can detach;
 * four static poses, no deformation at runtime (walkers glide). ~1.75 m, ~7.5 heads, painted:
 * shirt / jacket = the per-instance colour (aTint 1); trousers, skin, hair and shoes from a look.
 */
export type Pose = "walk" | "stand" | "photo" | "sit" | "ground" | "lie";
export const LOOKS = [
  { trousers: "#2b3038", skin: "#d4a586", hair: "#2a2019", shoes: "#16171a" },
  { trousers: "#3d5a80", skin: "#a8734f", hair: "#151210", shoes: "#e9e6df" }, // jeans + white sneakers
  { trousers: "#8a7a5c", skin: "#e2bb9b", hair: "#6b4a2b", shoes: "#3b2a1e" }, // khakis
  { trousers: "#1f1f22", skin: "#7a4e33", hair: "#0f0d0c", shoes: "#16171a" },
  { trousers: "#5b5f66", skin: "#c99372", hair: "#b08a5a", shoes: "#2a2a2c" }, // grey, blonde
  { trousers: "#6e2f2f", skin: "#e8c3a6", hair: "#3a2a1e", shoes: "#16171a" },
] as const;

/** Look-painted slots of a figure, in aPart order (1-based), and their linear colours per look (vec3 × 4 × LOOKS). */
export const LOOK_SLOTS = ["trousers", "skin", "hair", "shoes"] as const;
export const LOOK_COLORS = Float32Array.from(LOOKS.flatMap((L) => LOOK_SLOTS.flatMap((k) => lin(L[k]).toArray())));

type V3 = [number, number, number];
/** A tapered limb from joint a to joint b (metres; radii ra at a, rb at b). */
function limb(a: V3, b: V3, ra: number, rb: number, seg: number) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  // cylinder along +y from b (bottom, radius rb) to a (top, radius ra), then aimed along a - b;
  // open-ended (its ends hide inside the next part) — half the triangles, ~10 k figures on screen
  const g = seg <= 4 ? new BoxGeometry(ra + rb, L, ra + rb).translate(0, L / 2, 0) : new CylinderGeometry(ra, rb, L, seg, 1, true).translate(0, L / 2, 0);
  const dir = [-d[0] / L, -d[1] / L, -d[2] / L]; // b → a
  const up = [0, 1, 0];
  const ax = [up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  if (al > 1e-6) {
    const ang = Math.acos(Math.max(-1, Math.min(1, dir[1])));
    g.applyMatrix4(new Matrix4().makeRotationAxis(new Vector3(ax[0] / al, ax[1] / al, ax[2] / al), ang));
  } else if (dir[1] < 0) g.rotateX(Math.PI);
  return g.translate(b[0], b[1], b[2]);
}

/**
 * One painted figure (metres internally, built ×0.1 into units; forward = +z, feet on y = 0).
 * sit: seat height 0.45 m — place the origin on the floor in front of a chair / bench / step.
 * lo: the far stand-in (same pose and silhouette, fewer facets).
 * slots: also write aPart (LOOK_SLOTS: 1 trousers, 2 skin, 3 hair, 4 shoes, 0 fixed paint), so ONE
 *   geometry can be painted as any look by a per-instance aLook (propMaterial `look`; round nov27 #90).
 *   The geometry never depends on the look, only its colours.
 */
export function figure(pose: Pose = "walk", look = 0, lo = false, slots = false): BufferGeometry {
  // lying (sunbather on a towel): the standing casting laid on its back, face up
  if (pose === "lie") {
    const g = figure("stand", look, lo, slots).rotateX(-Math.PI / 2).translate(0, 0.012, 0.085);
    g.computeBoundingSphere();
    return g;
  }
  const L = LOOKS[look % LOOKS.length];
  const sg = lo ? 4 : 6, sh = lo ? 5 : 8; // lo: limbs become boxes (same pose and silhouette, ~1/6 the triangles)
  const parts: BufferGeometry[] = [];
  const slot = (hex: string) => LOOK_SLOTS.findIndex((k) => L[k] === hex) + 1;
  const add = (g: BufferGeometry, hex: string, tint = 0) => {
    const pg = part(g, hex, tint);
    if (slots) pg.setAttribute("aPart", new BufferAttribute(new Float32Array(pg.getAttribute("position").count).fill(slot(hex)), 1));
    parts.push(pg);
  };
  const shoe = (x: number, y: number, z: number, yaw = 0) => add(new BoxGeometry(0.1, 0.07, 0.25).rotateY(yaw).translate(x, y + 0.035, z + 0.04), L.shoes);
  const sit = pose === "sit", ground = pose === "ground"; // ground: sitting on the sand / grass, legs out
  const hipY = sit ? 0.47 : ground ? 0.13 : 0.92, base = hipY - 0.92; // torso etc. drop by base when seated

  const lean = sit ? -0.04 : ground ? -0.1 : 0; // seated: a slight lean back
  // --- legs (hip → knee → ankle) ---
  for (const sd of [-1, 1]) {
    const hx = sd * 0.085;
    if (ground) {
      // legs out in front, one knee a little raised
      const knee: V3 = [hx * 1.2, sd > 0 ? 0.3 : 0.14, 0.42], ankle: V3 = [hx * 1.3, 0.06, sd > 0 ? 0.72 : 0.86];
      add(limb([hx, hipY, 0.02], knee, 0.075, 0.06, sg), L.trousers);
      add(limb(knee, ankle, 0.058, 0.048, sg), L.trousers);
      if (!lo) shoe(ankle[0], 0, ankle[2]);
    } else if (sit) {
      const knee: V3 = [hx * 1.15, 0.5, 0.44], ankle: V3 = [hx * 1.2, 0.08, 0.47];
      add(limb([hx, hipY, 0.02], knee, 0.075, 0.06, sg), L.trousers);
      add(limb(knee, ankle, 0.058, 0.048, sg), L.trousers);
      if (!lo) shoe(ankle[0], 0, ankle[2] + 0.02);
    } else {
      // walk: front foot 0.24 m ahead, back foot 0.22 m behind (one leg per side); stand / photo: feet apart
      const fz = pose === "walk" ? (sd > 0 ? 0.24 : -0.22) : 0.01;
      const fx = pose === "walk" ? hx * 0.9 : hx * 1.25;
      const ankle: V3 = [fx, 0.08, fz];
      const knee: V3 = [(hx + fx) / 2, 0.5, fz * 0.55 + (pose === "walk" && sd < 0 ? -0.02 : 0.015)];
      if (lo) add(limb([hx, hipY, 0], [ankle[0], 0, ankle[2]], 0.07, 0.05, sg), L.trousers); // one box hip → floor
      else {
        add(limb([hx, hipY, 0], knee, 0.078, 0.06, sg), L.trousers);
        add(limb(knee, ankle, 0.058, 0.047, sg), L.trousers);
        shoe(ankle[0], 0, ankle[2], 0);
      }
    }
  }
  // pelvis (trousers) bridging the leg tops
  add(new BoxGeometry(0.29, 0.17, 0.2).translate(0, hipY + 0.02, sit || ground ? 0.03 : 0), L.trousers);
  // --- torso: tapered, shoulders 0.40 m, chest depth 0.22 m (the painted shirt / jacket) ---
  add((lo ? new BoxGeometry(0.36, 0.56, 0.21) : new CylinderGeometry(0.2, 0.165, 0.56, sh).scale(1, 1, 0.56)).translate(0, 1.2 + base, lean), "#ffffff", 1);
  // --- arms (shoulder → elbow → hand), sleeves painted with the shirt, hands skin ---
  const shY = 1.43 + base;
  for (const sd of [-1, 1]) {
    const sx = sd * 0.215;
    let elbow: V3, hand: V3;
    if (pose === "walk") {
      const sw = sd > 0 ? -0.16 : 0.16; // arms swing opposite the legs
      elbow = [sx * 1.04, shY - 0.29, lean + sw * 0.6];
      hand = [sx * 1.02, shY - 0.56, lean + sw];
    } else if (pose === "photo") {
      // both hands up at the face holding a camera
      elbow = [sx * 0.95, shY - 0.24, 0.12];
      hand = [sd * 0.07, shY + 0.1, 0.2];
    } else if (ground) {
      elbow = [sx * 1.1, shY - 0.3, -0.12];
      hand = [sx * 1.15, 0.04, -0.3]; // leaning back on the hands
    } else if (sit) {
      elbow = [sx * 1.0, shY - 0.27, 0.08];
      hand = [sd * 0.13, 0.56, 0.3]; // resting on the thighs
    } else {
      elbow = [sx * 1.08, shY - 0.29, 0.0];
      hand = [sx * 1.05, shY - 0.57, 0.03];
    }
    if (lo) add(limb([sx, shY, lean], hand, 0.046, 0.04, sg), "#ffffff", 1);
    else {
      add(limb([sx, shY, lean], elbow, 0.05, 0.043, sg), "#ffffff", 1);
      add(limb(elbow, hand, 0.042, 0.036, sg), "#ffffff", 1);
    }
    if (!lo) add(new SphereGeometry(0.042, 5, 3).translate(hand[0], hand[1], hand[2]), L.skin);
  }
  if (pose === "photo" && !lo) add(new BoxGeometry(0.13, 0.085, 0.07).translate(0, shY + 0.13, 0.24), "#1b1c1f");
  // --- neck, head, hair ---
  if (!lo) add(new CylinderGeometry(0.05, 0.055, 0.09, 5, 1, true).translate(0, 1.53 + base, lean), L.skin);
  add(new SphereGeometry(0.108, sh, Math.max(3, sh - 3)).scale(0.92, 1.08, 1).translate(0, 1.66 + base, lean + 0.01), L.skin);
  if (!lo) add(new SphereGeometry(0.113, sh, 3, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.95, 1.05, 1.02).translate(0, 1.68 + base, lean - 0.005), L.hair);
  const g = mergeGeometries(parts)!;
  g.scale(0.1, 0.1, 0.1); // metres → units (1 u = 10 m)
  g.computeBoundingSphere();
  return g;
}

// --- model-railway clump tree ------------------------------------------------
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/**
 * Clump-foliage tree (~6–8 m at s = 1): a thin trunk under five rounded foam lumps
 * with SPHERICAL normals (soft, not faceted) and per-vertex flock speckle, darker
 * underneath — the look of a scenic-foam model tree. Foliage is tintable (aTint 1).
 */
export function clumpTree(seed = 1, crown = 1): BufferGeometry {
  const trunk = part(new CylinderGeometry(0.018, 0.03, 0.34, 5).translate(0, 0.17, 0), "#4f3b2c", 0);
  const lumps: BufferGeometry[] = [];
  const centres: [number, number, number, number][] = [[0, 0.44, 0, 0.19]];
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + hash(seed + k) * 0.8;
    centres.push([Math.cos(a) * 0.1, 0.42 + hash(seed + k * 3.1) * 0.16, Math.sin(a) * 0.1, 0.12 + hash(seed + k * 7.7) * 0.04]);
  }
  centres.forEach(([cx, cy, cz, r], li) => {
    const ico = new SphereGeometry(r * crown, li ? 5 : 6, li ? 3 : 5).toNonIndexed();
    const pos = ico.getAttribute("position") as BufferAttribute;
    const nrm = ico.getAttribute("normal") as BufferAttribute;
    const n = pos.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      // lumpy foam: deterministic radial bumps
      const bump = 1 + 0.12 * (hash(Math.round(x * 997) + Math.round(y * 991) * 7 + Math.round(z * 983) * 13 + li) - 0.5);
      pos.setXYZ(i, x * bump + cx, y * bump + cy * crown, z * bump + cz);
      const l = Math.hypot(x, y, z) || 1;
      nrm.setXYZ(i, x / l, y / l, z / l);
      // flock speckle + darker underside (self-shadowed foam)
      const under = 0.72 + 0.28 * Math.min(1, Math.max(0, y / (r * crown) * 0.5 + 0.5));
      const fleck = 0.86 + 0.28 * hash(i * 1.37 + li * 17 + seed);
      const v = under * fleck;
      col.set([v, v, v], i * 3);
    }
    ico.setAttribute("color", new BufferAttribute(col, 3));
    ico.setAttribute("aTint", new BufferAttribute(new Float32Array(n).fill(1), 1));
    ico.setAttribute("aGlow", new BufferAttribute(new Float32Array(n), 1));
    ico.deleteAttribute("uv");
    lumps.push(ico);
  });
  const g = mergeGeometries([trunk, ...lumps])!;
  g.computeBoundingSphere();
  return g;
}

// --- street furniture figurines ------------------------------------------------
/** Greenmarket stall (~3 × 3 m): four poles, a peaked canopy (tinted per stall), a produce table. */
export function stall(): BufferGeometry {
  const S = 0.1;
  const produce = ["#c8402f", "#e69a2e", "#7aa84a", "#d9c25a", "#8a4fa0", "#5e8f3b"];
  const parts = [
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => part(new CylinderGeometry(0.03 * S, 0.03 * S, 2.3 * S, 4).translate(x * 1.4 * S, 1.15 * S, z * 1.4 * S), "#d8d8d8", 0))),
    part(new CylinderGeometry(0.0001, 2.1 * S, 0.7 * S, 4, 1).rotateY(Math.PI / 4).translate(0, 2.6 * S, 0), "#ffffff", 1),
    part(new BoxGeometry(2.6 * S, 0.08 * S, 1.0 * S).translate(0, 0.85 * S, 0.8 * S), "#8a6a48", 0),
    ...produce.map((c, i) => part(new BoxGeometry(0.38 * S, 0.18 * S, 0.34 * S).translate((-1.05 + i * 0.42) * S, 0.98 * S, 0.8 * S), c, 0)),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Subway entrance kiosk: green railings around a stair opening, two globe lamps. */
export function kiosk(): BufferGeometry {
  const S = 0.1;
  const rail = "#2f5b3a";
  const parts = [
    part(new BoxGeometry(1.8 * S, 1.0 * S, 0.06 * S).translate(0, 0.5 * S, -2.0 * S), rail, 0),
    part(new BoxGeometry(0.06 * S, 1.0 * S, 4.0 * S).translate(-0.9 * S, 0.5 * S, 0), rail, 0),
    part(new BoxGeometry(0.06 * S, 1.0 * S, 4.0 * S).translate(0.9 * S, 0.5 * S, 0), rail, 0),
    part(new BoxGeometry(1.7 * S, 0.02 * S, 3.9 * S).translate(0, 0.01 * S, 0), "#2a2b2d", 0), // stair void
    ...[-0.9, 0.9].flatMap((x) => [
      part(new CylinderGeometry(0.04 * S, 0.05 * S, 1.6 * S, 5).translate(x * S, 0.8 * S, 2.0 * S), rail, 0),
      part(new SphereGeometry(0.16 * S, 8, 6).translate(x * S, 1.72 * S, 2.0 * S), "#7fd38a", 0),
    ]),
  ];
  const g = mergeGeometries(parts)!;
  // lamps glow green at dusk (the NYC subway signal: green globe = open)
  const pos = g.getAttribute("position");
  const glow = g.getAttribute("aGlow") as BufferAttribute;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 1.55 * S) glow.setX(i, 1);
  g.computeBoundingSphere();
  return g;
}
/** Food / vendor cart with a striped umbrella (umbrella tinted per cart). */
export function cart(): BufferGeometry {
  const S = 0.1;
  const parts = [
    part(new BoxGeometry(1.6 * S, 0.9 * S, 0.8 * S).translate(0, 0.65 * S, 0), "#c9ccd0", 0),
    ...[-0.55, 0.55].map((x) => part(new CylinderGeometry(0.2 * S, 0.2 * S, 0.08 * S, 8).rotateX(Math.PI / 2).translate(x * S, 0.2 * S, 0.42 * S), "#222326", 0)),
    part(new CylinderGeometry(0.025 * S, 0.025 * S, 1.3 * S, 4).translate(0, 1.6 * S, 0), "#8d8d8d", 0),
    part(new CylinderGeometry(0.0001, 1.0 * S, 0.35 * S, 8, 1).translate(0, 2.35 * S, 0), "#ffffff", 1),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Bronze statue on a granite pedestal (a standing civic monument): plinth with a
 *  base course and cornice, a cloaked standing figure (legs, coat, arms, head) in verdigris, ~2.6 m on 2.4 m. */
export function statueStanding(): BufferGeometry {
  const S = 0.1;
  const bronze = "#5f7f6f", granite = "#9b958c", dark = "#4c695b";
  const parts = [
    part(new BoxGeometry(2.1 * S, 0.3 * S, 2.1 * S).translate(0, 0.15 * S, 0), granite, 0),
    part(new BoxGeometry(1.5 * S, 1.8 * S, 1.5 * S).translate(0, 1.2 * S, 0), granite, 0),
    part(new BoxGeometry(1.75 * S, 0.22 * S, 1.75 * S).translate(0, 2.2 * S, 0), granite, 0),
    // figure (forward +z): legs, long coat, arms (one bent), head
    ...[-1, 1].map((sd) => part(limb([sd * 0.13 * S, 3.15 * S, 0], [sd * 0.16 * S, 2.32 * S, sd * 0.08 * S], 0.13 * S, 0.11 * S, 5), dark, 0)),
    part(new CylinderGeometry(0.26 * S, 0.4 * S, 1.15 * S, 8).translate(0, 3.0 * S, 0), bronze, 0),
    part(new CylinderGeometry(0.31 * S, 0.27 * S, 0.62 * S, 8).translate(0, 3.85 * S, 0), bronze, 0),
    part(limb([-0.33 * S, 4.1 * S, 0], [-0.4 * S, 3.4 * S, 0.06 * S], 0.09 * S, 0.08 * S, 5), bronze, 0),
    part(limb([0.33 * S, 4.1 * S, 0], [0.36 * S, 3.7 * S, 0.3 * S], 0.09 * S, 0.08 * S, 5), bronze, 0),
    part(new CylinderGeometry(0.09 * S, 0.1 * S, 0.14 * S, 6).translate(0, 4.22 * S, 0), bronze, 0),
    part(new SphereGeometry(0.17 * S, 8, 6).scale(0.95, 1.12, 1).translate(0, 4.45 * S, 0.02 * S), bronze, 0),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/**
 * Equestrian statue (a 19th-century bronze type): stepped granite base, a tall
 * pedestal with a cornice, the horse at a calm stand (barrel, chest, arched neck, head, four legs, tail)
 * and the rider in a cloak with his right arm stretched out ahead. Verdigris bronze; ~3.5 m group on 4 m.
 */
export function statueEquestrian(): BufferGeometry {
  const S = 0.1;
  const bronze = "#5c7b6b", dark = "#4a6658", granite = "#a39d93";
  const parts = [
    part(new BoxGeometry(3.6 * S, 0.35 * S, 5.6 * S).translate(0, 0.175 * S, 0), granite, 0),
    part(new BoxGeometry(3.1 * S, 0.35 * S, 5.1 * S).translate(0, 0.525 * S, 0), granite, 0),
    part(new BoxGeometry(2.3 * S, 3.0 * S, 4.2 * S).translate(0, 2.2 * S, 0), granite, 0),
    part(new BoxGeometry(2.6 * S, 0.3 * S, 4.5 * S).translate(0, 3.85 * S, 0), granite, 0),
    // horse (forward = +z): barrel, chest, haunch, arched neck, head
    part(new SphereGeometry(0.5 * S, 10, 7).scale(0.9, 0.95, 2.1).translate(0, 5.55 * S, -0.05 * S), bronze, 0),
    part(new SphereGeometry(0.46 * S, 8, 6).translate(0, 5.6 * S, 0.75 * S), bronze, 0),
    part(new SphereGeometry(0.48 * S, 8, 6).translate(0, 5.6 * S, -0.85 * S), bronze, 0),
    part(limb([0, 6.55 * S, 1.45 * S], [0, 5.75 * S, 0.95 * S], 0.2 * S, 0.3 * S, 7), bronze, 0),
    part(new BoxGeometry(0.26 * S, 0.3 * S, 0.7 * S).rotateX(0.75).translate(0, 6.5 * S, 1.75 * S), bronze, 0),
    ...[-1, 1].flatMap((x) => [
      part(limb([x * 0.27 * S, 5.4 * S, 0.8 * S], [x * 0.27 * S, 4.0 * S, 0.9 * S], 0.12 * S, 0.08 * S, 5), dark, 0),
      part(limb([x * 0.27 * S, 5.4 * S, -0.9 * S], [x * 0.27 * S, 4.0 * S, -1.05 * S], 0.14 * S, 0.08 * S, 5), dark, 0),
    ]),
    part(limb([0, 5.7 * S, -1.25 * S], [0, 4.8 * S, -1.5 * S], 0.09 * S, 0.05 * S, 5), dark, 0), // tail
    // rider: legs astride, cloaked torso, head with a tricorn, the right arm out
    ...[-1, 1].map((x) => part(limb([x * 0.3 * S, 6.05 * S, 0.1 * S], [x * 0.48 * S, 5.2 * S, 0.3 * S], 0.12 * S, 0.09 * S, 5), dark, 0)),
    part(new CylinderGeometry(0.27 * S, 0.42 * S, 1.0 * S, 8).translate(0, 6.5 * S, 0), bronze, 0),
    part(new CylinderGeometry(0.13 * S, 0.1 * S, 0.16 * S, 6).translate(0, 7.06 * S, 0), bronze, 0),
    part(new SphereGeometry(0.16 * S, 8, 6).translate(0, 7.28 * S, 0.02 * S), bronze, 0),
    part(new CylinderGeometry(0.24 * S, 0.24 * S, 0.08 * S, 3).translate(0, 7.44 * S, 0), dark, 0),
    part(limb([0.3 * S, 6.85 * S, 0.05 * S], [0.5 * S, 6.95 * S, 1.0 * S], 0.08 * S, 0.06 * S, 5), bronze, 0),
    part(limb([-0.3 * S, 6.85 * S, 0], [-0.32 * S, 6.25 * S, 0.3 * S], 0.08 * S, 0.06 * S, 5), bronze, 0),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}

/**
 * The Independence Flagstaff (Charles F. Murphy Memorial Flagstaff, 1926), centre of the park: stepped
 * granite base, the bronze relief drum, a tapering mast (OSM height 38 m) with a gilded finial and the
 * national flag (13 stripes + canton as separate, non-overlapping panels: nothing coplanar).
 */
export function flagstaff(h = 3.8): BufferGeometry {
  const granite = "#a8a297", bronze = "#5f7d6c", mast = "#dcd9d2", gold = "#c9a54a", red = "#b2283a", white = "#f1efe8", blue = "#2b3a67";
  const parts: BufferGeometry[] = [
    part(new CylinderGeometry(0.25, 0.27, 0.03, 8).translate(0, 0.015, 0), granite, 0),
    part(new CylinderGeometry(0.21, 0.23, 0.03, 8).translate(0, 0.045, 0), granite, 0),
    part(new CylinderGeometry(0.16, 0.17, 0.27, 14).translate(0, 0.195, 0), bronze, 0),
    part(new CylinderGeometry(0.09, 0.165, 0.06, 14).translate(0, 0.36, 0), bronze, 0),
    part(new CylinderGeometry(0.011, 0.03, h - 0.39, 7).translate(0, 0.39 + (h - 0.39) / 2, 0), mast, 0),
    part(new SphereGeometry(0.024, 8, 6).translate(0, h + 0.02, 0), gold, 0),
  ];
  // flag on the +x side of the mast, top edge just under the finial: 13 stripes, fly 0.36 u (3.6 m)
  const fh = 0.19, st = fh / 13, x0 = 0.012, fly = 0.36, cw = fly * 0.4, top = h - 0.03;
  for (let k = 0; k < 13; k++) {
    const y = top - st * (k + 0.5), xa = k < 7 ? x0 + cw : x0;
    parts.push(part(new BoxGeometry(x0 + fly - xa, st, 0.004).translate((xa + x0 + fly) / 2, y, 0), k % 2 ? white : red, 0));
  }
  parts.push(part(new BoxGeometry(cw, st * 7, 0.004).translate(x0 + cw / 2, top - st * 3.5, 0), blue, 0));
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Planted-bed shrub / groundcover clump (~0.6–1 m): three squashed foam lumps, foliage tinted per instance. */
export function shrub(seed = 3): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + hash(seed + k) * 0.8, rr = k ? 0.035 : 0;
    const g = new SphereGeometry(k ? 0.04 : 0.05, 6, 4).scale(1, 0.7, 1).translate(Math.cos(a) * rr, 0.03 + hash(seed + k * 3) * 0.012, Math.sin(a) * rr).toNonIndexed();
    const pos = g.getAttribute("position"), n = pos.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = (0.75 + 0.25 * Math.min(1, Math.max(0, pos.getY(i) / 0.06))) * (0.88 + 0.24 * hash(i * 1.9 + k * 13 + seed));
      col.set([v, v, v], i * 3);
    }
    g.setAttribute("color", new BufferAttribute(col, 3));
    g.setAttribute("aTint", new BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setAttribute("aGlow", new BufferAttribute(new Float32Array(n), 1));
    g.deleteAttribute("uv");
    parts.push(g);
  }
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Greenmarket produce crate (~50 × 35 cm) heaped with fruit / greens (the heap takes the instance colour). */
export function crate(): BufferGeometry {
  const parts = [
    part(new BoxGeometry(0.05, 0.022, 0.035).translate(0, 0.011, 0), "#9a7a52", 0),
    part(new SphereGeometry(0.024, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 0.7).translate(0, 0.021, 0), "#ffffff", 1),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** A unit block standing on y = 0 (colour per instance; Static s / sx / sz stretch it to w × h × d): a plaza's
 *  blankets, busker kit, low walls, bollards and bike-dock rails / posts in one instanced kind. */
export function block(): BufferGeometry {
  const g = part(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), "#ffffff", 1);
  g.computeBoundingSphere();
  return g;
}
/** Bicycle parts (1.75 m, forward = +z): two rims, a diamond frame (white: takes the tint), bars and saddle. Unbranded. */
function bikeParts(frameTint = 1): BufferGeometry[] {
  const tyre = "#1c1d20", metal = "#9aa0a5";
  const parts: BufferGeometry[] = [];
  for (const z of [-0.052, 0.052]) {
    parts.push(part(new CylinderGeometry(0.034, 0.034, 0.004, 12, 1, true).rotateZ(Math.PI / 2).translate(0, 0.034, z), tyre, 0));
    parts.push(part(new BoxGeometry(0.002, 0.06, 0.002).translate(0, 0.034, z), metal, 0));
  }
  const frame = frameTint ? "#ffffff" : "#2c3034";
  const tube = (a: V3, b: V3) => part(limb(a, b, 0.0025, 0.0025, 4), frame, frameTint);
  parts.push(tube([0, 0.07, -0.008], [0, 0.034, -0.052]), tube([0, 0.034, 0.0], [0, 0.034, -0.052]), tube([0, 0.07, -0.008], [0, 0.034, 0.0]));
  parts.push(tube([0, 0.072, 0.04], [0, 0.034, 0.0]), tube([0, 0.072, 0.04], [0, 0.07, -0.008]), tube([0, 0.08, 0.044], [0, 0.034, 0.052]));
  parts.push(part(new BoxGeometry(0.05, 0.003, 0.003).translate(0, 0.082, 0.044), metal, 0));
  parts.push(part(new BoxGeometry(0.01, 0.004, 0.022).translate(0, 0.078, -0.012), tyre, 0));
  return parts;
}
/** Parked / docked bicycle (frame colour per instance). */
export function bike(): BufferGeometry {
  const g = mergeGeometries(bikeParts())!;
  g.computeBoundingSphere();
  return g;
}
/** Cyclist: a seated rider (shirt takes the instance colour) on a dark unbranded bike; rides along +z. */
export function cyclist(): BufferGeometry {
  const rider = figure("sit", 1).translate(0, 0.035, -0.045);
  rider.deleteAttribute("aPart");
  const g = mergeGeometries([rider, ...bikeParts(0)])!;
  g.computeBoundingSphere();
  return g;
}
/** Skateboarder: a rider standing sideways on a deck (shirt takes the instance colour), rolls along +z. */
export function skater(): BufferGeometry {
  const rider = figure("stand", 3).rotateY(Math.PI / 2).translate(0, 0.012, 0);
  rider.deleteAttribute("aPart");
  const parts = [
    rider,
    part(new BoxGeometry(0.022, 0.003, 0.082).translate(0, 0.009, 0), "#3a2f28", 0),
    ...[-0.028, 0.028].map((z) => part(new BoxGeometry(0.02, 0.006, 0.006).translate(0, 0.004, z), "#e8e2d4", 0)),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Plaza steps dimensions (units): treads from a0 along x, from s0 to s1 along z. */
export type StepsSpec = { readonly s0: number; readonly s1: number; readonly a0: number; readonly rise: number; readonly tread: number; readonly landing: number; readonly back: number };
/**
 * Plaza steps as ONE model: stacked slabs, each narrower than the one
 * below, so three treads climb from the 14th St edge to a landing and three come down to the plaza. Treads
 * alternate a shade so they read from the air. Origin = the flight's centre at plaza level; x = uptown (a),
 * z = along the steps (s) when placed with yaw YAW_E. Slabs reach 0.03 below the origin, under the paving.
 */
export function stairs(steps: StepsSpec): BufferGeometry {
  const { a0, s0, s1, rise, tread, landing, back } = steps;
  const aEnd = a0 + 3 * tread + landing + 3 * back, mid = (a0 + aEnd) / 2, len = s1 - s0;
  const shades = ["#a29d93", "#b3aea4", "#9c978d"]; // mid granite: the pale plaza tone blew out to a white slab in the sun
  const parts = shades.map((c, k) => {
    const x0 = a0 + k * tread - mid, x1 = aEnd - k * back - mid, top = (k + 1) * rise;
    return part(new BoxGeometry(x1 - x0, top + 0.03, len - k * 0.04).translate((x0 + x1) / 2, (top - 0.03) / 2, 0), c, 0);
  });
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** A round garden pool (r = 0.25 at s = 1): a granite drum with the water a hair above its top inside the coping. */
export function fountainPool(): BufferGeometry {
  const parts = [
    part(new CylinderGeometry(0.25, 0.27, 0.03, 20).translate(0, 0.015, 0), "#aaa499", 0),
    part(new CylinderGeometry(0.215, 0.215, 0.038, 20).translate(0, 0.019, 0), "#5b7d88", 0),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
/** Park lamp: a slim cast-iron post with an acorn globe (glows at dusk). */
export function parkLamp(): BufferGeometry {
  const iron = "#22282a";
  const parts = [
    part(new CylinderGeometry(0.012, 0.016, 0.04, 6).translate(0, 0.02, 0), iron, 0),
    part(new CylinderGeometry(0.006, 0.009, 0.3, 6).translate(0, 0.19, 0), iron, 0),
    part(new CylinderGeometry(0.012, 0.007, 0.02, 6).translate(0, 0.35, 0), iron, 0),
    part(new SphereGeometry(0.019, 8, 6).scale(1, 1.25, 1).translate(0, 0.38, 0), "#fff1cf", 0),
    part(new CylinderGeometry(0.004, 0.014, 0.018, 6).translate(0, 0.412, 0), iron, 0),
  ];
  const g = mergeGeometries(parts)!;
  const pos = g.getAttribute("position"), glow = g.getAttribute("aGlow") as BufferAttribute;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.36 && pos.getY(i) < 0.404) glow.setX(i, 1);
  g.computeBoundingSphere();
  return g;
}

/**
 * Model-railway "plane tree" (London plane, a city-park canopy): a visible trunk that
 * forks into two limbs under an irregular crown of 8–9 foam lumps (soft spherical normals,
 * per-lump tone variation, darker underside). Foliage tintable (aTint 1).
 */
export function planeTree(seed = 7): BufferGeometry {
  const parts: BufferGeometry[] = [
    part(new CylinderGeometry(0.02, 0.034, 0.3, 6).translate(0, 0.15, 0), "#5a4a3a", 0),
    part(new CylinderGeometry(0.011, 0.018, 0.2, 5).rotateZ(0.5).translate(-0.045, 0.37, 0), "#5a4a3a", 0),
    part(new CylinderGeometry(0.011, 0.018, 0.2, 5).rotateZ(-0.45).rotateY(0.9).translate(0.04, 0.37, 0.03), "#5a4a3a", 0),
  ];
  const n = 8 + Math.floor(hash(seed) * 2);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + hash(seed + k * 1.7) * 0.9;
    const ring = k === 0 ? 0 : 0.11 + hash(seed + k * 2.3) * 0.08;
    const cx = Math.cos(a) * ring, cz = Math.sin(a) * ring;
    const cy = 0.5 + hash(seed + k * 3.1) * 0.16 - ring * 0.25;
    const r = k === 0 ? 0.17 : 0.09 + hash(seed + k * 5.9) * 0.05;
    const g = new SphereGeometry(r, k === 0 ? 7 : 5, k === 0 ? 5 : 4).toNonIndexed();
    const pos = g.getAttribute("position") as BufferAttribute, nrm = g.getAttribute("normal") as BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const lumpTone = 0.84 + hash(seed + k * 7.3) * 0.3;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const bump = 1 + 0.14 * (hash(Math.round(x * 991) + Math.round(y * 983) * 7 + Math.round(z * 977) * 13 + k) - 0.5);
      pos.setXYZ(i, x * bump + cx, y * bump * 0.9 + cy, z * bump + cz);
      const l = Math.hypot(x, y, z) || 1;
      nrm.setXYZ(i, x / l, y / l, z / l);
      const under = 0.7 + 0.3 * Math.min(1, Math.max(0, y / r * 0.5 + 0.5));
      const v = under * lumpTone * (0.88 + 0.24 * hash(i * 1.37 + k * 17 + seed));
      col.set([v, v, v], i * 3);
    }
    g.setAttribute("color", new BufferAttribute(col, 3));
    g.setAttribute("aTint", new BufferAttribute(new Float32Array(pos.count).fill(1), 1));
    g.setAttribute("aGlow", new BufferAttribute(new Float32Array(pos.count), 1));
    g.deleteAttribute("uv");
    parts.push(g);
  }
  const out = mergeGeometries(parts)!;
  out.computeBoundingSphere();
  return out;
}

/** Park pavilion: light limestone colonnade on a plinth, flat roof, dark glazed interior. */
export function pavilion(): BufferGeometry {
  const stone = "#d8d1c2", dark = "#2f3236";
  const L = 2.9, W = 1.0; // along s (long) × along a
  const parts: BufferGeometry[] = [
    part(new BoxGeometry(L + 0.12, 0.1, W + 0.12).translate(0, 0.05, 0), stone, 0),
    part(new BoxGeometry(L - 0.25, 0.5, W - 0.25).translate(0, 0.35, 0), dark, 0), // glazed restaurant enclosure
    part(new BoxGeometry(L + 0.02, 0.1, W + 0.02).translate(0, 0.66, 0), stone, 0), // entablature
    part(new BoxGeometry(L + 0.08, 0.04, W + 0.08).translate(0, 0.73, 0), "#a59d8f", 0), // cornice / roof (weathered)
  ];
  for (let i = 0; i <= 10; i++) {
    const x = -L / 2 + 0.06 + (i * (L - 0.12)) / 10;
    for (const z of [-W / 2 + 0.05, W / 2 - 0.05]) parts.push(part(new CylinderGeometry(0.03, 0.034, 0.51, 7).translate(x, 0.355, z), stone, 0));
  }
  for (const x of [-L / 2 + 0.06, L / 2 - 0.06]) for (const z of [-0.2, 0, 0.2]) parts.push(part(new CylinderGeometry(0.03, 0.034, 0.51, 7).translate(x, 0.355, z), stone, 0));
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
