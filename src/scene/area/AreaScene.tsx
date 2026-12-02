/**
 * Draw an OpenStreetMap area file (scripts/osm/build-area.mjs -> public/data/<name>-area.json) as a miniature
 * locale: paved ground, water, parks, streets / footways at real widths, extruded buildings with facade
 * textures and roof tones, trees, cars and people. Use it inside a pack's <LocaleGate>:
 *
 *   <LocaleGate id="harbor"><AreaScene file="/data/harbor-area.json" /></LocaleGate>
 *
 * The file's anchor must equal the locale's anchor in journey.config.ts (the script prints it). It is the
 * fast way to a real place; hand-build the hero landmark on top (docs/open-source/BUILD_A_PLACE.md §5).
 */
import { useEffect, useMemo, useState } from "react";
import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry } from "three";
import { registerLoad } from "../../journey";
import { useLoadScope } from "../loadScope";
import { groundMaterial, pbr } from "../pbr";
import { Staged } from "../Precompile";
import type { AreaData } from "./areaPack";
import { buildingGeometry, polygonGeometry, ribbonGeometry, scatter, type Tones } from "./areaGeometry";

export type AreaLook = Tones & {
  /** ambientCG facade texture id (public/assets/tex): Facade020A, Facade018A, Facade019A, Facade001 ... */
  facade: string;
  /** Ground under everything (plazas / sidewalks) and park grass tints. */
  ground: string;
  grass: string;
  water: string;
  seed: number;
};

export const DEFAULT_LOOK: AreaLook = {
  facade: "Facade020A",
  walls: ["#d9cbb4", "#e6dcc8", "#c9a98a", "#efe6d6", "#b88d6c", "#d4b896"],
  roofs: ["#a35a3f", "#9a5038", "#6b625a", "#b0694a", "#5a5550"],
  ground: "#c9c3b8",
  grass: "#8fa36e",
  water: "#3d6a78",
  seed: 7,
};

export function AreaScene({ file, look: lookIn }: { file: string; look?: Partial<AreaLook> }) {
  const look = useMemo(() => ({ ...DEFAULT_LOOK, ...lookIn }), [lookIn]);
  const scope = useLoadScope();
  const [area, setArea] = useState<AreaData | null>(null);
  useEffect(() => {
    let alive = true;
    void registerLoad(
      fetch(file)
        .then((r) => (r.ok ? (r.json() as Promise<AreaData>) : Promise.reject(new Error(`${file}: HTTP ${r.status}`))))
        .then((a) => alive && setArea(a))
        .catch((e) => console.warn("[AreaScene]", e)),
      scope,
    );
    return () => void (alive = false);
  }, [file, scope]);

  const built = useMemo(() => {
    if (!area) return null;
    const { walls, roofs } = buildingGeometry(area, look, 1.2, look.seed);
    const life = scatter(area, look.seed + 1);
    const o = new Object3D();
    const inst = (geo: BufferGeometryLike, mat: MeshStandardMaterial, pts: { x: number; z: number; s?: number; rot?: number; c?: string }[]) => {
      const m = new InstancedMesh(geo, mat, Math.max(1, pts.length));
      m.count = pts.length;
      pts.forEach((p, i) => {
        o.position.set(p.x, 0.03, p.z);
        o.rotation.set(0, p.rot ?? 0, 0);
        o.scale.setScalar(p.s ?? 1);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
        if (p.c) m.setColorAt(i, new Color(p.c));
      });
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    const mats = {
      ground: groundMaterial({ id: "PavingStones138", scale: 1.2, tint: look.ground, offset: 1, farFade: true }),
      grass: groundMaterial({ id: "Grass004", scale: 0.35, tint: look.grass, offset: 3, farFade: true }),
      water: new MeshStandardMaterial({ color: look.water, roughness: 0.12, metalness: 0.25, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      road: groundMaterial({ id: "Asphalt031", scale: 0.6, tint: "#8d8a86", offset: 2, farFade: true }),
      foot: groundMaterial({ id: "PavingStones138", scale: 1.6, tint: "#cfc8bb", offset: 5, farFade: true }),
      rail: new MeshStandardMaterial({ color: "#5b534c", roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }),
      facade: new MeshStandardMaterial({ map: pbr(look.facade, "color").value, normalMap: pbr(look.facade, "normal").value, vertexColors: true, roughness: 0.85 }),
      roof: new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      leaf: new MeshStandardMaterial({ color: "#5d7f45", roughness: 0.9 }),
      trunk: new MeshStandardMaterial({ color: "#5a4636", roughness: 0.9 }),
      car: new MeshStandardMaterial({ color: "#ffffff", roughness: 0.4, metalness: 0.3 }),
      person: new MeshStandardMaterial({ color: "#ffffff", roughness: 0.7 }),
    };
    pbr(look.facade, "color").ready.then((t) => ((mats.facade.map = t), (mats.facade.needsUpdate = true)));
    pbr(look.facade, "normal").ready.then((t) => ((mats.facade.normalMap = t), (mats.facade.needsUpdate = true)));
    const [hx, hz] = area.half;
    // the data box itself plus a thin rim: a tabletop diorama edge (beyond it the fog and the desk globe take over)
    const ground = new PlaneGeometry(2 * hx + 4, 2 * hz + 4, 96, 96).rotateX(-Math.PI / 2);
    const carCols = ["#c23b2e", "#2f5d8a", "#e8e4da", "#2b2b2b", "#d9a43a", "#5f7f5a"], tones = ["#d9c8b0", "#3b3b46", "#b0483c", "#e9e4d8", "#4f6f8f", "#c9a24a"];
    const geo = {
      ground,
      parks: polygonGeometry(area.parks.map((p) => p.r), 0.02),
      water: polygonGeometry(area.water.map((w) => w.r), 0.015),
      roads: ribbonGeometry(area.roads.filter((r) => r.k === "road"), 0.03),
      foot: ribbonGeometry(area.roads.filter((r) => r.k === "foot"), 0.035),
      rail: ribbonGeometry(area.roads.filter((r) => r.k === "rail"), 0.04),
      walls,
      roofs,
    };
    // trees ~real height; cars ~1.5x and people ~2x real so they read through the tilt-shift blur
    const instances = [
      inst(new ConeGeometry(0.55, 1.4, 7).translate(0, 1.5, 0), mats.leaf, life.trees.map(([x, z, s]) => ({ x, z, s }))),
      inst(new CylinderGeometry(0.08, 0.1, 0.9, 5).translate(0, 0.45, 0), mats.trunk, life.trees.map(([x, z, s]) => ({ x, z, s }))),
      inst(new BoxGeometry(0.3, 0.2, 0.66).translate(0, 0.1, 0), mats.car, life.cars.map(([x, z, rot], i) => ({ x, z, rot, c: carCols[i % carCols.length] }))),
      inst(new CylinderGeometry(0.05, 0.06, 0.34, 5).translate(0, 0.17, 0), mats.person, life.people.map(([x, z], i) => ({ x, z, c: tones[i % tones.length] }))),
    ];
    return { mats, geo, instances };
  }, [area, look]);

  useEffect(
    () => () => {
      if (!built) return;
      Object.values(built.mats).forEach((m) => m.dispose());
      Object.values(built.geo).forEach((g) => g.dispose());
      built.instances.forEach((m) => m.geometry.dispose());
    },
    [built],
  );
  if (!built) return null;
  const { mats, geo } = built;
  return (
    <Staged token={built} name={`area:${file}`} counted={false}>
      <mesh geometry={geo.ground} material={mats.ground} receiveShadow />
      <mesh geometry={geo.water} material={mats.water} receiveShadow />
      <mesh geometry={geo.parks} material={mats.grass} receiveShadow />
      <mesh geometry={geo.roads} material={mats.road} receiveShadow />
      <mesh geometry={geo.foot} material={mats.foot} receiveShadow />
      <mesh geometry={geo.rail} material={mats.rail} receiveShadow />
      <mesh geometry={geo.walls} material={mats.facade} castShadow receiveShadow />
      <mesh geometry={geo.roofs} material={mats.roof} castShadow receiveShadow />
      {built.instances.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </Staged>
  );
}

type BufferGeometryLike = ConstructorParameters<typeof InstancedMesh>[0];
