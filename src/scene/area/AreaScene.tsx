/**
 * Draw an OpenStreetMap area file (scripts/osm/build-area.mjs -> public/data/<name>-area.json) as a miniature
 * locale with the engine's full look:
 *
 *   buildings  the city skin pipeline (scene/city: massingGeometry + cityMaterial): facade photos / punched
 *              windows / curtain walls by OSM material, setbacks, parapets, pitched roofs, roof tones (OSM
 *              roof:colour, else the look's palette), lit windows at night; shadows via the city depth material
 *   ground     paving + parks + street / footway ribbons (world-xz PBR), FEATHERED past the tile edge
 *   surround   a land skirt and the surround water (sea / rivers past the tile, from the area file) that
 *              dissolve into the haze at the outer edge, so flying in / out never shows a square cliff
 *   water      the engine's animated water (scene/water.ts)
 *   life       OSM trees (or a seeded scatter in parks), cars on roads, people on footways
 *
 *   <LocaleGate id="harbor"><AreaScene file={`${import.meta.env.BASE_URL}data/harbor-area.json`} look={LOOK} /></LocaleGate>
 *
 * The file's anchor must equal the locale's anchor in journey.config.ts (the script prints it). Pass `look` as a
 * module-level constant (a new object per render rebuilds the area). Hand-build the hero landmark on top.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { Color, InstancedBufferAttribute, Vector2, InstancedMesh, type BufferGeometry, type Material, MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace } from "three";
import { journey, registerLoad, timeline } from "../../journey";
import { ALWAYS, computeGrowth } from "../../story/skyline";
import { createCityDepthMaterial, createCityMaterial } from "../city/cityMaterial";
import { LOOKS, clumpTree, figure, loadFigurines, vehicle, type Pose, type VehicleId } from "../city/figurines";
import { createPropDepthMaterial, createPropMaterial } from "../city/propMaterial";
import { buildMassing } from "../city/massingGeometry";
import { MAT_SHIFT, type Building } from "../city/massingData";
import { useLoadScope } from "../loadScope";
import { groundMaterial, pbr } from "../pbr";
import { Staged } from "../Precompile";
import { FEATHER_ORDER, SURROUND_ORDER, altitudeFade, feather } from "../Surround";
import { waterMaterial } from "../water";
import { terrainAt, type AreaData } from "./areaPack";
import { buildingGeometry, drape, movers, polygonGeometry, ribbonGeometry, rng, scatter, type Tones } from "./areaGeometry";

export type AreaLook = Tones & {
  /** "city" (default): the engine's facade shader; "simple": one tiling facade texture per building (lighter). */
  skins: "city" | "simple";
  /** Masonry facade families the city shader draws untagged buildings from (0 brick, 1 brick + stone, 2 grey stone). */
  masonrySets: number[];
  /** "simple" skins only: ambientCG facade texture id (public/assets/tex). */
  facade: string;
  /** Plazas / sidewalks, park grass, the land skirt past the tile, water. */
  ground: string;
  grass: string;
  surround: string;
  water: string;
  /** Feather width at the tile edge (units, 1 = 10 m). */
  edge: number;
  seed: number;
  /**
   * Skyline erect (optional): the buildings rise in a ring outward from `from` (x, z units) while the reader
   * travels INTO `beat` (and peel in the other scroll direction: story/skyline.ts). Buildings within
   * `keep` units of `from` are always complete (the place must be real from its first frame). Off by default.
   */
  erect?: { beat: string; from?: [number, number]; keep?: number; portion?: [number, number]; growth?: number };
};

/**
 * Climb-out disc: alpha *= 1 - smoothstep(uDisc.x, uDisc.y, |xz|). Near the ground the disc is wider than the
 * surround (no effect); as the camera climbs to the globe it shrinks to a soft circle just past the tile, so the
 * place rises off the ball as a feathered disc instead of a rectangle of land and sea (AreaScene drives uDisc).
 */
function climbDisc<T extends MeshStandardMaterial>(m: T, uDisc: { value: Vector2 }, xz: "vGxz" | "vWxz"): T {
  m.transparent = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uDisc = uDisc;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec2 uDisc;")
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>\ngl_FragColor.a *= 1.0 - smoothstep(uDisc.x, uDisc.y, length(${xz}));`);
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-disc`;
  return m;
}

const _hsl = { h: 0, s: 0, l: 0 };
/** An OSM roof:colour as a believable roof: saturation <= 0.38, lightness 0.22..0.62 (sRGB HSL). */
export function mutedRoof(tag: string): Color {
  const c = new Color().setStyle(tag, SRGBColorSpace);
  c.getHSL(_hsl, SRGBColorSpace);
  return c.setHSL(_hsl.h, Math.min(_hsl.s, 0.38), Math.min(0.62, Math.max(0.22, _hsl.l)), SRGBColorSpace);
}

/**
 * Climb-out dissolve for solids (buildings, trees, people, cars): an ordered-dither discard as `uVis` drops 1 -> 0
 * with camera height, so the place doesn't flash over the ball while the camera leaves for the globe (and builds up
 * again on the dive in). Opaque materials stay opaque (no sorting); AreaScene drives uVis.
 */
function climbDither<T extends MeshStandardMaterial>(m: T, uVis: { value: number }): T {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uClimbVis = uVis;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uClimbVis;")
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        {
          vec2 q = mod(floor(gl_FragCoord.xy), 4.0);
          float i = q.x + q.y * 4.0;
          float th = (i == 0.0 ? 0.0 : i == 1.0 ? 8.0 : i == 2.0 ? 2.0 : i == 3.0 ? 10.0 : i == 4.0 ? 12.0 : i == 5.0 ? 4.0 : i == 6.0 ? 14.0 : i == 7.0 ? 6.0 :
            i == 8.0 ? 3.0 : i == 9.0 ? 11.0 : i == 10.0 ? 1.0 : i == 11.0 ? 9.0 : i == 12.0 ? 15.0 : i == 13.0 ? 7.0 : i == 14.0 ? 13.0 : 5.0) / 16.0;
          if (uClimbVis < 0.999 && th >= uClimbVis) discard;
        }`,
      );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-climb`;
  return m;
}

export const DEFAULT_LOOK: AreaLook = {
  skins: "city",
  masonrySets: [0, 1, 2],
  facade: "Facade020A",
  walls: ["#d9cbb4", "#e6dcc8", "#c9a98a", "#efe6d6", "#b88d6c", "#d4b896"],
  roofs: ["#a35a3f", "#9a5038", "#6b625a", "#b0694a", "#5a5550"],
  ground: "#c9c3b8",
  grass: "#8fa36e",
  surround: "#9aa58a",
  water: "#3d6a78",
  edge: 22,
  seed: 7,
};

/** Area buildings -> the city pipeline's Building records (+ per-building roof colours as "measured" RGBA). */
export function areaBuildings(area: AreaData, look: AreaLook): { buildings: Building[]; roofRgb: Uint8Array } {
  const r = rng(look.seed + 17);
  const roofs = look.roofs.map((h) => new Color().setStyle(h, SRGBColorSpace));
  const roofRgb = new Uint8Array(area.buildings.length * 4);
  const buildings = area.buildings.map((b, i) => {
    const ring = Float32Array.from(b.r);
    let cx = 0, cz = 0;
    for (let k = 0; k < ring.length; k += 2) (cx += ring[k]), (cz += ring[k + 1]);
    const n = ring.length / 2;
    // tagged roof colours are often pure "orange" / "red" (OSM colour names): capped to a real material's
    // saturation and lightness (a terracotta, not a traffic cone); already-muted tags pass unchanged
    let c = roofs[Math.floor(r() * roofs.length)];
    if (b.rc) c = mutedRoof(b.rc);
    const s = c.clone().convertLinearToSRGB();
    roofRgb.set([Math.round(s.r * 255), Math.round(s.g * 255), Math.round(s.b * 255), 255], i * 4);
    // on terrain a building stands on the lowest point of its footprint (a hair buried uphill, never floating)
    let base = Infinity;
    for (let k = 0; k < ring.length; k += 2) base = Math.min(base, terrainAt(area.terrain, ring[k], ring[k + 1]));
    if (!Number.isFinite(base)) base = 0;
    return { cx: cx / n, cz: cz / n, h: base + b.h, minH: base + (b.mh ?? 0), heightM: b.h * 10, ring, flags: (b.m ?? 0) << MAT_SHIFT, ...(b.g ? { gable: true } : {}) } as Building;
  });
  return { buildings, roofRgb };
}

export function AreaScene({ file, look: lookIn }: { file: string; look?: Partial<AreaLook> }) {
  const look = useMemo(() => ({ ...DEFAULT_LOOK, ...lookIn }), [lookIn]);
  const scope = useLoadScope();
  const [area, setArea] = useState<AreaData | null>(null);
  useEffect(() => {
    let alive = true;
    void registerLoad(
      Promise.all([
        fetch(file).then((r) => (r.ok ? (r.json() as Promise<AreaData>) : Promise.reject(new Error(`${file}: HTTP ${r.status}`)))),
        loadFigurines().catch(() => null), // die-cast cars (public/assets/figurines); boxes if it fails
      ])
        .then(([a]) => alive && setArea(a))
        .catch((e) => console.warn("[AreaScene]", e)),
      scope,
    );
    return () => void (alive = false);
  }, [file, scope]);

  const built = useMemo(() => {
    if (!area) return null;
    const [hx, hz] = area.half;
    const [ox, oz] = area.outerHalf ?? [hx * 3, hz * 3];
    const R0 = Math.min(ox, oz) * 0.62, R1 = Math.min(ox, oz) * 0.98; // the surround dissolves between R0 and R1
    const tile: [number, number, number, number] = [-hx, -hz, hx, hz];
    // buildings: the city pipeline (or the light simple walls)
    let city: { geometry: import("three").BufferGeometry }[] = [];
    let simple: ReturnType<typeof buildingGeometry> | null = null;
    if (look.skins === "city") {
      const { buildings, roofRgb } = areaBuildings(area, look);
      const e = look.erect;
      const growth = e
        ? computeGrowth(
            buildings.map((b) => ({ cx: b.cx, cz: b.cz, heightM: b.heightM, corridor: false, outerTower: true })),
            timeline,
            journey.direction,
            { policy: "erect", completeAround: [e.from?.[0] ?? 0, 0, e.from?.[1] ?? 0], completeRadius: e.keep ?? 8, towerMinHeightM: 0, growth: e.growth ?? 0.03, waves: [{ kind: "radial", select: "outer-towers", beat: e.beat, from: [e.from?.[0] ?? 0, 0, e.from?.[1] ?? 0], portion: e.portion ?? [0.1, 0.85] }] },
          )
        : new Float32Array(buildings.length * 2).fill(ALWAYS);
      city = buildMassing(buildings, growth, () => true, 80, roofRgb);
    } else simple = buildingGeometry(area, look, 1.2, look.seed);
    const life = scatter(area, look.seed + 1);
    const move = movers(area, look.seed + 2);
    const o = new Object3D();
    /** Static instances (trees, standing figures): one InstancedMesh per geometry variant. */
    const statics = (geo: BufferGeometry, mat: Material, depth: Material, pts: { x: number; z: number; s?: number; yaw?: number; look?: number; c?: string }[]) => {
      const m = new InstancedMesh(geo, mat, Math.max(1, pts.length));
      m.count = pts.length;
      const lookA = new Float32Array(Math.max(1, pts.length));
      pts.forEach((p, i) => {
        o.position.set(p.x, 0.03 + terrainAt(area.terrain, p.x, p.z), p.z);
        o.rotation.set(0, p.yaw ?? 0, 0);
        o.scale.setScalar(p.s ?? 1);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
        m.setColorAt(i, new Color(p.c ?? "#ffffff"));
        lookA[i] = p.look ?? 0;
      });
      geo.setAttribute("aLook", new InstancedBufferAttribute(lookA, 1));
      m.customDepthMaterial = depth;
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    /** GPU movers (propMaterial PROP_MOVING): identity instance matrices; the shader walks aA -> aB. */
    const moving = (geo: BufferGeometry, mat: Material, depth: Material, list: { a: [number, number]; b: [number, number]; speed: number; phase: number; look?: number; c?: string }[]) => {
      const n = Math.max(1, list.length), A = new Float32Array(n * 3), B = new Float32Array(n * 3), M = new Float32Array(n * 2), L = new Float32Array(n);
      list.forEach((v, i) => {
        A.set([v.a[0], 0.035 + terrainAt(area.terrain, v.a[0], v.a[1]), v.a[1]], i * 3);
        B.set([v.b[0], 0.035 + terrainAt(area.terrain, v.b[0], v.b[1]), v.b[1]], i * 3);
        M.set([v.speed, v.phase], i * 2);
        L[i] = v.look ?? 0;
      });
      geo.setAttribute("aA", new InstancedBufferAttribute(A, 3));
      geo.setAttribute("aB", new InstancedBufferAttribute(B, 3));
      geo.setAttribute("aMove", new InstancedBufferAttribute(M, 2));
      geo.setAttribute("aLook", new InstancedBufferAttribute(L, 1));
      const m = new InstancedMesh(geo, mat, n);
      m.count = list.length;
      list.forEach((v, i) => m.setColorAt(i, new Color(v.c ?? "#ffffff")));
      m.customDepthMaterial = depth;
      m.castShadow = true;
      m.frustumCulled = false; // movers leave their bounding sphere
      return m;
    };
    // the surround sea skips the tile rectangle (the tile's own water covers the sea there): drawn twice, the two
    // half-faded layers showed the tile's outline as a lighter rectangle during the climb-out
    const outsideTile = `(1.0 - step(abs(vWxz.x), ${hx.toFixed(2)}) * step(abs(vWxz.y), ${hz.toFixed(2)}))`;
    const fadeOuter = `(1.0 - smoothstep(${R0.toFixed(1)}, ${R1.toFixed(1)}, length(vWxz))) * ${outsideTile}`;
    const uDisc = { value: new Vector2(R1 * 2, R1 * 2.1) };
    const uVis = { value: 1 };
    const mats = {
      // the land skirt past the tile, dissolving in a circle into the haze
      // every flat layer fades out with altitude (Surround altitudeFade, uAltFade from the rig): from a globe hop the
      // patch must not read as a square pasted on the ball; the buildings dissolve on their own (city shader)
      skirt: climbDisc(altitudeFade(feather(groundMaterial({ id: "Grass004", scale: 0.08, tint: look.surround, farFade: true }), { circle: [0, 0, R0], width: R1 - R0 })), uDisc, "vGxz"),
      surroundWater: climbDisc(altitudeFade(waterMaterial({ color: look.water, fade: fadeOuter, offset: 3 })), uDisc, "vWxz"),
      // the tile's paving, feathered past the tile edge onto the skirt / surround water
      ground: climbDisc(altitudeFade(feather(groundMaterial({ id: "PavingStones138", scale: 1.2, tint: look.ground, offset: 1, farFade: true }), { rect: tile, width: look.edge })), uDisc, "vGxz"),
      grass: climbDisc(altitudeFade(groundMaterial({ id: "Grass004", scale: 0.35, tint: look.grass, offset: 3, farFade: true })), uDisc, "vGxz"),
      water: climbDisc(altitudeFade(waterMaterial({ color: look.water, offset: 4 })), uDisc, "vWxz"),
      road: climbDisc(altitudeFade(groundMaterial({ id: "Asphalt031", scale: 0.6, tint: "#8d8a86", offset: 2, farFade: true })), uDisc, "vGxz"),
      foot: climbDisc(altitudeFade(groundMaterial({ id: "PavingStones138", scale: 1.6, tint: "#cfc8bb", offset: 5, farFade: true })), uDisc, "vGxz"),
      rail: altitudeFade(new MeshStandardMaterial({ color: "#5b534c", roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })),
      tree: climbDither(createPropMaterial({ roughness: 0.85, foliage: true }), uVis),
      treeDepth: createPropDepthMaterial({}),
      people: climbDither(createPropMaterial({ look: true, tintMask: true, roughness: 0.7 }), uVis),
      peopleDepth: createPropDepthMaterial({ look: true, tintMask: true }),
      walkers: climbDither(createPropMaterial({ moving: true, look: true, tintMask: true, roughness: 0.7 }), uVis),
      walkersDepth: createPropDepthMaterial({ moving: true, look: true, tintMask: true }),
      cars: climbDither(createPropMaterial({ moving: true, tintMask: true, roughness: 0.35, metalness: 0.35, glow: "#fff1c8" }), uVis),
      carsDepth: createPropDepthMaterial({ moving: true, tintMask: true }),
      city: climbDither(createCityMaterial({ masonrySets: look.masonrySets, variety: true }), uVis),
      cityDepth: createCityDepthMaterial(),
      facade: climbDither(new MeshStandardMaterial({ map: pbr(look.facade, "color").value, normalMap: pbr(look.facade, "normal").value, vertexColors: true, roughness: 0.85 }), uVis),
      roof: climbDither(new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), uVis),
    };
    if (simple) {
      pbr(look.facade, "color").ready.then((t) => ((mats.facade.map = t), (mats.facade.needsUpdate = true)));
      pbr(look.facade, "normal").ready.then((t) => ((mats.facade.normalMap = t), (mats.facade.needsUpdate = true)));
    }
    // terrain (build-area --terrain): the ground and every flat layer follow it; water stays level
    const H = (x: number, z: number) => terrainAt(area.terrain, x, z);
    const onTerrain = (g: BufferGeometry) => (area.terrain ? drape(g, H, 1.5) : g);
    const ground = new PlaneGeometry(2 * (hx + look.edge), 2 * (hz + look.edge), 96, 96).rotateX(-Math.PI / 2);
    if (area.terrain) {
      const pos = ground.getAttribute("position");
      for (let i = 0; i < pos.count; i++) pos.setY(i, H(pos.getX(i), pos.getZ(i)));
      ground.computeVertexNormals();
    }
    const geo = {
      skirt: new PlaneGeometry(2 * ox, 2 * oz, 64, 64).rotateX(-Math.PI / 2).translate(0, -0.09, 0),
      // just ABOVE the paving (y 0): the paving feathers past the tile edge, and under the sea that band read as murky
      // green (beige at half alpha over blue); sea covering paving is right, the tile's own water sits above it again
      surroundWater: polygonGeometry((area.surroundWater ?? []).map((w) => w.r), 0.008),
      ground,
      parks: onTerrain(polygonGeometry(area.parks.map((p) => p.r), 0.02)),
      water: polygonGeometry(area.water.map((w) => w.r), 0.015),
      roads: onTerrain(ribbonGeometry(area.roads.filter((r) => r.k === "road"), 0.03)),
      foot: onTerrain(ribbonGeometry(area.roads.filter((r) => r.k === "foot"), 0.035)),
      rail: onTerrain(ribbonGeometry(area.roads.filter((r) => r.k === "rail"), 0.04)),
    };
    // castings (scene/city/figurines): HO-scale people ~2x real so they read through the tilt-shift blur, die-cast
    // cars ~1.4x, clump trees at real height (8-12 m); paint / outfits per instance (aTint mask, aLook slots)
    const PAINT = ["#b8352b", "#2d5a8c", "#e8e4da", "#2b2b2d", "#d9a43a", "#5f7f5a", "#8a8d91", "#ffffff", "#7b2d3b"];
    // clump-tree crowns are grey flock (aTint = 1): the instance colour IS the foliage (unset = white trees)
    const FOLIAGE = ["#5f8a43", "#4f7a3a", "#6d9448", "#577f3c", "#7a9a4e"];
    const IDS: VehicleId[] = ["sedan", "suv", "hatch", "taxi", "van"];
    const trees = [0, 1, 2].map((v) => statics(clumpTree(look.seed + v, 1 + v * 0.15), mats.tree, mats.treeDepth, life.trees.filter((_, i) => i % 3 === v).map(([x, z, s], i) => ({ x, z, s: s * 1.1, yaw: x * 7.1, c: FOLIAGE[(i * 7 + v) % FOLIAGE.length] }))));
    const POSES: Pose[] = ["stand", "photo", "sit", "stand"];
    const standing = POSES.slice(0, 3).map((pose, pi) => statics(figure(pose, 0, false, true).scale(2, 2, 2), mats.people, mats.peopleDepth, move.standers.filter((s) => POSES[s.pose] === pose || (pi === 0 && s.pose === 3)).map((s) => ({ x: s.x, z: s.z, yaw: s.yaw, look: s.look % LOOKS.length, c: PAINT[s.look % PAINT.length] }))));
    const walkers = moving(figure("walk", 0, false, true).scale(2, 2, 2), mats.walkers, mats.walkersDepth, move.walkers.map((w) => ({ ...w, look: w.look % LOOKS.length, c: PAINT[(w.look >> 3) % PAINT.length] })));
    const cars = IDS.map((id, vi) => moving(vehicle(id).scale(1.4, 1.4, 1.4), mats.cars, mats.carsDepth, move.cars.filter((c) => c.color % IDS.length === vi).map((c) => ({ ...c, c: id === "taxi" ? "#f2c230" : PAINT[c.color % PAINT.length] }))));
    const instances = [...trees, ...standing, walkers, ...cars];
    return { mats, geo, city, simple, instances, vis: uVis, disc: { u: uDisc, near: [R0, R1] as const, far: [Math.min(hx, hz) * 0.55, Math.min(hx, hz) * 0.95] as const /* inside the tile: no straight tile edge (its own sea) survives */ } };
  }, [area, look]);

  useEffect(
    () => () => {
      if (!built) return;
      Object.values(built.mats).forEach((m) => m.dispose());
      Object.values(built.geo).forEach((g) => g.dispose());
      built.city.forEach((c) => c.geometry.dispose());
      if (built.simple) (built.simple.walls.dispose(), built.simple.roofs.dispose());
      built.instances.forEach((m) => m.geometry.dispose());
    },
    [built],
  );
  // the climb-out disc follows camera height: full surround below ~95 units, a soft disc around the tile by ~200
  // (measured on the demo's climbs: aerial holds end at ~75-85 units, the place looks tiny on the ball by ~320)
  useFrame(({ camera }) => {
    if (!built) return;
    const t = Math.min(1, Math.max(0, (camera.position.y - 95) / 105)), k = t * t * (3 - 2 * t);
    const { u, near, far } = built.disc;
    u.value.set(near[0] + (far[0] - near[0]) * k, near[1] + (far[1] - near[1]) * k);
    // solids dissolve a little later than the surround shrinks (the disc reads first), gone by ~300 units up
    const tv = Math.min(1, Math.max(0, (camera.position.y - 150) / 150));
    built.vis.value = 1 - tv * tv * (3 - 2 * tv);
  });
  if (!built) return null;
  const { mats, geo } = built;
  return (
    <Staged token={built} name={`area:${file}`} counted={false}>
      <mesh geometry={geo.skirt} material={mats.skirt} renderOrder={SURROUND_ORDER} receiveShadow />
      <mesh geometry={geo.surroundWater} material={mats.surroundWater} renderOrder={FEATHER_ORDER + 0.5} />
      <mesh geometry={geo.ground} material={mats.ground} renderOrder={FEATHER_ORDER} receiveShadow />
      <mesh geometry={geo.water} material={mats.water} renderOrder={FEATHER_ORDER + 1} receiveShadow />
      <mesh geometry={geo.parks} material={mats.grass} receiveShadow />
      <mesh geometry={geo.roads} material={mats.road} receiveShadow />
      <mesh geometry={geo.foot} material={mats.foot} receiveShadow />
      <mesh geometry={geo.rail} material={mats.rail} receiveShadow />
      {built.city.map((c, i) => (
        <mesh key={i} geometry={c.geometry} material={mats.city} customDepthMaterial={mats.cityDepth} castShadow receiveShadow />
      ))}
      {built.simple && (
        <>
          <mesh geometry={built.simple.walls} material={mats.facade} castShadow receiveShadow />
          <mesh geometry={built.simple.roofs} material={mats.roof} castShadow receiveShadow />
        </>
      )}
      {built.instances.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </Staged>
  );
}
