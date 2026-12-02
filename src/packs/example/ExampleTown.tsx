/**
 * EXAMPLE SCENE TEMPLATE: a procedural miniature town (no external data), the smallest complete locale.
 * Copy it as the starting point for your own place, then swap the procedural parts for real data
 * (OSM footprints + heights, a city 3D model, street centrelines; docs/open-source/BUILD_A_PLACE.md):
 *
 *   ground   one tessellated plane (the curved-world patch bends it onto the globe; flat chords float)
 *   streets  merged ribbons with the world-xz PBR asphalt (no UVs needed: scene/pbr.ts groundMaterial)
 *   blocks   lots -> boxes with a tiling facade texture (UVs scaled to metres so windows keep their size)
 *   life     instanced trees / cars / figures, slightly over-scaled so they read through the tilt-shift blur
 *   hero     one landmark with a recognisable silhouette (the client spots "their" building first)
 *
 * Units: 1 = 10 m. Everything is deterministic (seeded), so captures and screenshots are stable.
 * <Staged> compiles every shader before the town is revealed (no hitch on the first frame it shows).
 */
import { useEffect, useMemo } from "react";
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { groundMaterial, pbr } from "../../scene/pbr";
import { Staged } from "../../scene/Precompile";

export type TownKind = "harbor" | "campus";

/** Mulberry32: tiny seeded PRNG (deterministic layouts). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BLOCK = 12; // street pitch (120 m)
const STREET = 1.8; // road width (18 m)
const WALK = 0.45; // sidewalk width each side
const HALF = 5; // blocks either side of the origin
const FLOOR = 0.35; // storey height (3.5 m)

type Box = { x: number; z: number; w: number; d: number; h: number; tint: string; roof: string };
type Town = { boxes: Box[]; trees: [number, number, number][]; cars: [number, number, number, string][]; people: [number, number][]; water: boolean };

/** Lay out the town: which blocks are built, parks, water; then lots, trees, cars and figures. */
function layout(kind: TownKind, seed: number): Town {
  const r = rng(seed);
  const boxes: Box[] = [], trees: Town["trees"] = [], cars: Town["cars"] = [], people: Town["people"] = [];
  const water = kind === "harbor";
  const brick = ["#9c5a45", "#a8664c", "#8a4f3d", "#b5785c"], stone = ["#c9c0b0", "#b8b0a2", "#d6cfc2", "#a9a296"];
  // roofs read from above more than any facade: dark tar / gravel downtown, terracotta and slate on the campus
  const roofs = kind === "campus" ? ["#7a4a3a", "#6b4436", "#58504a", "#845443"] : ["#4d4a46", "#5a5550", "#3f3d3b", "#66605a", "#4a4f52"];
  for (let bx = -HALF; bx < HALF; bx++)
    for (let bz = -HALF; bz < HALF; bz++) {
      if (water && bz >= 3) continue; // the harbour: the south rows are water
      const x0 = bx * BLOCK + STREET / 2 + WALK, z0 = bz * BLOCK + STREET / 2 + WALK, size = BLOCK - STREET - 2 * WALK;
      const park = kind === "campus" ? Math.abs(bx + 0.5) < 1 && Math.abs(bz + 0.5) < 1 : bx === -1 && bz === -1;
      if (park) {
        for (let i = 0; i < 26; i++) trees.push([x0 + 0.8 + r() * (size - 1.6), z0 + 0.8 + r() * (size - 1.6), 0.8 + r() * 0.5]);
        for (let i = 0; i < 40; i++) people.push([x0 + r() * size, z0 + r() * size]);
        continue;
      }
      const dist = Math.hypot(bx + 0.5, bz + 0.5);
      // downtown (harbor) gets taller towards the centre; the campus stays low brick halls round a quad
      const maxFloors = kind === "harbor" ? Math.max(3, 22 - dist * 3.4) : 4;
      const lots = kind === "campus" ? 2 : 3;
      const lw = size / lots;
      for (let i = 0; i < lots; i++)
        for (let j = 0; j < lots; j++) {
          if (kind === "campus" && i === 1 && j === 1) continue;
          const floors = Math.max(2, Math.round(maxFloors * (0.45 + r() * 0.55)));
          const inset = 0.15 + r() * 0.25;
          const pal = kind === "campus" || r() < 0.45 ? brick : stone;
          boxes.push({ x: x0 + (i + 0.5) * lw, z: z0 + (j + 0.5) * lw, w: lw - 2 * inset, d: lw - 2 * inset, h: floors * FLOOR, tint: pal[Math.floor(r() * pal.length)], roof: roofs[Math.floor(r() * roofs.length)] });
        }
      // street trees along the block's north edge
      for (let t = 0; t < 4; t++) trees.push([x0 + (t + 0.5) * (size / 4), z0 - WALK * 0.5, 0.6 + r() * 0.2]);
    }
  // parked / stopped cars along the avenues (x = const streets)
  const carCols = ["#c23b2e", "#2f5d8a", "#e8e4da", "#2b2b2b", "#d9a43a", "#5f7f5a"];
  for (let sx = -HALF; sx <= HALF; sx++)
    for (let k = 0; k < 9; k++) {
      const z = -HALF * BLOCK + r() * (water ? 8 * BLOCK : 2 * HALF * BLOCK);
      cars.push([sx * BLOCK + (r() < 0.5 ? -0.45 : 0.45), z, 0, carCols[Math.floor(r() * carCols.length)]]);
    }
  for (let i = 0; i < 120; i++) people.push([(Math.floor(r() * 2 * HALF) - HALF) * BLOCK + STREET / 2 + WALK * 0.5, (r() - 0.5) * 2 * HALF * BLOCK]);
  return { boxes, trees, cars, people, water };
}

/** Per-vertex colour for a whole geometry (one tone per building / roof; the material multiplies it in). */
function tint(g: BufferGeometry, hex: string) {
  const c = new Color(hex), n = g.getAttribute("position").count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new Float32BufferAttribute(a, 3));
  return g;
}

/** A box whose side UVs are in metres / tile, so the facade texture's windows keep a constant size. */
function facadeBox(b: Box, tile = 1.2) {
  const g = new BoxGeometry(b.w, b.h, b.d);
  g.translate(b.x, b.h / 2, b.z);
  const uv = g.getAttribute("uv");
  // BoxGeometry faces: +x, -x, +y, -y, +z, -z (4 vertices each)
  const span = [b.d, b.d, 0, 0, b.w, b.w];
  for (let f = 0; f < 6; f++)
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, f === 2 || f === 3 ? 0.02 : uv.getX(i) * (span[f] / tile), f === 2 || f === 3 ? 0.02 : uv.getY(i) * (b.h / tile));
    }
  return tint(g, b.tint);
}

function streetsGeometry(water: boolean) {
  const parts: BufferGeometry[] = [];
  const len = 2 * HALF * BLOCK + STREET;
  for (let k = -HALF; k <= HALF; k++) {
    const ew = new PlaneGeometry(len, STREET, 48, 1);
    ew.rotateX(-Math.PI / 2);
    ew.translate(0, 0.02, k * BLOCK);
    if (!(water && k > 3)) parts.push(ew);
    const ns = new PlaneGeometry(STREET, water ? (HALF + 3) * BLOCK : len, 1, 48);
    ns.rotateX(-Math.PI / 2);
    ns.translate(k * BLOCK, 0.025, water ? (-HALF * BLOCK + 3 * BLOCK) / 2 : 0);
    parts.push(ns);
  }
  return mergeGeometries(parts)!;
}

function instanced(geo: BufferGeometry, mat: MeshStandardMaterial, items: Matrix4[], colors?: string[]) {
  const m = new InstancedMesh(geo, mat, items.length);
  items.forEach((mx, i) => m.setMatrixAt(i, mx));
  if (colors) colors.forEach((c, i) => m.setColorAt(i, new Color(c)));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function ExampleTown({ kind, seed = 7 }: { kind: TownKind; seed?: number }) {
  const built = useMemo(() => {
    const town = layout(kind, seed);
    const o = new Object3D();
    const at = (x: number, y: number, z: number, s = 1, sy = s) => (o.position.set(x, y, z), o.scale.set(s, sy, s), o.rotation.set(0, 0, 0), o.updateMatrix(), o.matrix.clone());
    const mats = {
      grass: groundMaterial({ id: "Grass004", scale: 0.35, tint: kind === "campus" ? "#9fb37a" : "#8fa36e", farFade: true }),
      asphalt: groundMaterial({ id: "Asphalt031", scale: 0.6, tint: "#8d8a86", offset: 2, farFade: true }),
      facade: new MeshStandardMaterial({ map: pbr("Facade020A", "color").value, normalMap: pbr("Facade020A", "normal").value, vertexColors: true, roughness: 0.85 }),
      roof: new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      water: new MeshStandardMaterial({ color: "#3d6a78", roughness: 0.12, metalness: 0.25 }),
      leaf: new MeshStandardMaterial({ color: "#5d7f45", roughness: 0.9 }),
      trunk: new MeshStandardMaterial({ color: "#5a4636", roughness: 0.9 }),
      car: new MeshStandardMaterial({ color: "#ffffff", roughness: 0.4, metalness: 0.3 }),
      person: new MeshStandardMaterial({ color: "#ffffff", roughness: 0.7 }),
      hero: new MeshStandardMaterial({ color: kind === "campus" ? "#a8705a" : "#d8d4cc", roughness: 0.55, metalness: 0.1 }),
    };
    // the texture slots fill in when the KTX2 / JPEG loads (pbr.ts); re-assign them then
    pbr("Facade020A", "color").ready.then((t) => ((mats.facade.map = t), (mats.facade.needsUpdate = true)));
    pbr("Facade020A", "normal").ready.then((t) => ((mats.facade.normalMap = t), (mats.facade.needsUpdate = true)));
    const ground = new PlaneGeometry(2 * HALF * BLOCK + 60, 2 * HALF * BLOCK + 60, 64, 64);
    ground.rotateX(-Math.PI / 2);
    const water = new PlaneGeometry(2 * HALF * BLOCK + 60, 2.2 * BLOCK + 30, 48, 8);
    water.rotateX(-Math.PI / 2);
    water.translate(0, 0.04, 3 * BLOCK + (2.2 * BLOCK + 30) / 2 - 0.5);
    const walls = mergeGeometries(town.boxes.map((b) => facadeBox(b)))!;
    // a low parapet cap per building, in its own roof tone
    const roofs = mergeGeometries(town.boxes.map((b) => tint(new BoxGeometry(b.w * 1.02, 0.08, b.d * 1.02).toNonIndexed().translate(b.x, b.h + 0.04, b.z), b.roof)))!;
    // the hero: a stepped tower with a spire (harbor) or a clock tower (campus), on the central park's corner
    const hero = kind === "harbor"
      ? mergeGeometries([new BoxGeometry(4, 18, 4).translate(-6, 9, -6), new BoxGeometry(3, 6, 3).translate(-6, 21, -6), new BoxGeometry(1.6, 3, 1.6).translate(-6, 25.5, -6), new ConeGeometry(0.5, 5, 8).translate(-6, 29.5, -6)])!
      : mergeGeometries([new BoxGeometry(2.4, 9, 2.4).translate(0, 4.5, -10), new BoxGeometry(2.8, 1.2, 2.8).translate(0, 9.6, -10), new ConeGeometry(1.9, 3.5, 4).rotateY(Math.PI / 4).translate(0, 12, -10)])!;
    const trees = [
      instanced(new ConeGeometry(0.55, 1.4, 7).translate(0, 1.5, 0), mats.leaf, town.trees.map(([x, z, s]) => at(x, 0, z, s))),
      instanced(new CylinderGeometry(0.08, 0.1, 0.9, 5).translate(0, 0.45, 0), mats.trunk, town.trees.map(([x, z, s]) => at(x, 0, z, s))),
    ];
    // cars ~1.5x real (4.5 m -> 0.68 u) and people ~2x: small enough to stay toys, big enough to read
    const cars = instanced(new BoxGeometry(0.32, 0.22, 0.68).translate(0, 0.11, 0), mats.car, town.cars.map(([x, z]) => at(x, 0.02, z)), town.cars.map((c) => c[3]));
    const tones = ["#d9c8b0", "#3b3b46", "#b0483c", "#e9e4d8", "#4f6f8f", "#c9a24a"];
    const people = instanced(new CylinderGeometry(0.05, 0.06, 0.36, 5).translate(0, 0.18, 0), mats.person, town.people.map(([x, z]) => at(x, 0.02, z)), town.people.map((_, i) => tones[i % tones.length]));
    return { town, mats, ground, water, walls, roofs, hero, instances: [...trees, cars, people] };
  }, [kind, seed]);

  useEffect(
    () => () => {
      Object.values(built.mats).forEach((m) => m.dispose());
      [built.ground, built.water, built.walls, built.roofs, built.hero].forEach((g) => g.dispose());
      built.instances.forEach((m) => m.geometry.dispose());
    },
    [built],
  );

  const streets = useMemo(() => streetsGeometry(built.town.water), [built]);
  return (
    <Staged token={built} name={`example-${kind}`} counted={false}>
      <mesh geometry={built.ground} material={built.mats.grass} receiveShadow />
      {built.town.water && <mesh geometry={built.water} material={built.mats.water} receiveShadow />}
      <mesh geometry={streets} material={built.mats.asphalt} receiveShadow />
      <mesh geometry={built.walls} material={built.mats.facade} castShadow receiveShadow />
      <mesh geometry={built.roofs} material={built.mats.roof} castShadow receiveShadow />
      <mesh geometry={built.hero} material={built.mats.hero} castShadow receiveShadow />
      {built.instances.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </Staged>
  );
}
