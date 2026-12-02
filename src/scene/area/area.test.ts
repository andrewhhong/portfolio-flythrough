/** OSM area pipeline: packing helpers (areaPack.ts, shared with scripts/osm/build-area.mjs) and geometry. */
import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { buildingHeight, clipPolygon, clipPolyline, metres, openRing, roadWidth, seaFromCoast, seaFromCoasts, signedArea, stitchRings, type AreaData } from "./areaPack";
import { buildingGeometry, inRing, polygonGeometry, ribbonGeometry, scatter } from "./areaGeometry";

describe("areaPack", () => {
  it("stitches multipolygon member ways into closed rings, either direction", () => {
    const { rings, open } = stitchRings([[[0, 0], [10, 0]], [[10, 10], [10, 0]], [[10, 10], [0, 10], [0, 0]], [[50, 50], [60, 60]]]);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(4);
    expect(open).toHaveLength(1);
  });
  it("clips polygons and polylines to the box", () => {
    const c = clipPolygon([[-5, -5], [5, -5], [5, 5], [-5, 5]], 0, 0, 10, 10);
    expect(Math.abs(signedArea(c))).toBeCloseTo(25, 6);
    const pieces = clipPolyline([[-5, 5], [15, 5], [15, 7], [-5, 7]], 0, 0, 10, 10);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toEqual([[0, 5], [10, 5]]);
    expect(openRing([[0, 0], [1, 0], [1, 1], [0, 0]])).toHaveLength(3);
  });
  it("closes a coastline crossing the box along its edge, water on the right", () => {
    // coastline running west -> east across the middle (north-up map: land north = left, water south = right)
    const sea = seaFromCoast([[0, 5], [10, 5]], 0, 0, 10, 10)!;
    expect(Math.abs(signedArea(sea))).toBeCloseTo(50, 6);
    expect(sea.every(([, z]) => z >= 5)).toBe(true); // the southern half (+z = south)
    expect(seaFromCoast([[2, 2], [8, 8]], 0, 0, 10, 10)).toBeNull(); // doesn't reach the edge
  });
  it("joins coastline on both banks of an estuary into one water body", () => {
    // north bank west -> east at z = 3, south bank east -> west at z = 7 (water on the right of each = between them)
    const rings = seaFromCoasts([[[0, 3], [10, 3]], [[10, 7], [0, 7]]], 0, 0, 10, 10);
    expect(rings).toHaveLength(1);
    expect(Math.abs(signedArea(rings[0]))).toBeCloseTo(40, 6);
    expect(rings[0].every(([, z]) => z >= 3 && z <= 7)).toBe(true);
    // one piece alone behaves like seaFromCoast
    expect(Math.abs(signedArea(seaFromCoasts([[[0, 5], [10, 5]]], 0, 0, 10, 10)[0]))).toBeCloseTo(50, 6);
  });
  it("heights: tag > levels > per-type default; lengths and road widths", () => {
    expect(buildingHeight({ building: "yes", height: "21 m" })).toMatchObject({ h: 21, src: "tag" });
    expect(buildingHeight({ building: "yes", "building:levels": "5" })).toMatchObject({ h: 5 * 3.2 + 1, src: "levels" });
    expect(buildingHeight({ building: "house" })).toMatchObject({ h: 7, src: "default" });
    expect(metres("40'")).toBeCloseTo(12.19, 2);
    expect(metres("tall")).toBeNull();
    expect(roadWidth({ highway: "primary" })).toEqual({ w: 14, k: "road" });
    expect(roadWidth({ highway: "footway", width: "4" })).toEqual({ w: 4, k: "foot" });
    expect(roadWidth({ highway: "construction" })).toBeNull();
  });
});

const AREA: AreaData = {
  v: 1, name: "t", anchor: [0, 0], bbox: [0, 0, 0, 0], half: [20, 20], attribution: "", stats: { buildings: 1, heightTagged: 0, heightFromLevels: 0, heightDefault: 1, roads: 2, parks: 1, water: 0, trees: 0 },
  buildings: [{ r: [0, 0, 4, 0, 4, 4, 0, 4], h: 2 }, { r: [10, 10, 10, 14, 14, 14, 14, 10], h: 3 }],
  roads: [{ p: [-10, -5, 10, -5, 10, 5], w: 1, k: "road" }, { p: [-10, 8, 10, 8], w: 0.3, k: "foot" }],
  parks: [{ r: [-15, -15, -5, -15, -5, -10, -15, -10], k: "park" }],
  water: [],
  trees: [],
};

describe("areaGeometry", () => {
  it("walls face outward and roofs face up, for either ring winding", () => {
    const { walls, roofs } = buildingGeometry(AREA, { walls: ["#ffffff"], roofs: ["#000000"] });
    const pos = walls.getAttribute("position"), nor = walls.getAttribute("normal");
    expect(pos.count).toBe(2 * 4 * 6); // 2 buildings x 4 walls x 2 triangles
    for (let t = 0; t < pos.count; t += 3) {
      const a = new Vector3().fromBufferAttribute(pos, t), b = new Vector3().fromBufferAttribute(pos, t + 1), c = new Vector3().fromBufferAttribute(pos, t + 2);
      const face = b.clone().sub(a).cross(c.clone().sub(a));
      expect(face.dot(new Vector3().fromBufferAttribute(nor, t))).toBeGreaterThan(0); // front face == stored normal
      const centre = t < 24 ? new Vector3(2, 0, 2) : new Vector3(12, 0, 12);
      expect(a.clone().add(b).add(c).divideScalar(3).setY(0).sub(centre).dot(new Vector3().fromBufferAttribute(nor, t))).toBeGreaterThan(0); // outward
    }
    const rp = roofs.getAttribute("position");
    for (let t = 0; t < rp.count; t += 3) {
      const a = new Vector3().fromBufferAttribute(rp, t), b = new Vector3().fromBufferAttribute(rp, t + 1), c = new Vector3().fromBufferAttribute(rp, t + 2);
      expect(b.clone().sub(a).cross(c.clone().sub(a)).y).toBeGreaterThan(0);
    }
  });
  it("facade UVs are in tiles of real length / height (windows keep their size)", () => {
    const uv = buildingGeometry(AREA, { walls: ["#fff"], roofs: ["#000"] }, 1).walls.getAttribute("uv");
    let maxU = 0, maxV = 0;
    for (let i = 0; i < 24; i++) (maxU = Math.max(maxU, uv.getX(i))), (maxV = Math.max(maxV, uv.getY(i)));
    expect(maxU).toBeCloseTo(16, 6); // perimeter 16 units
    expect(maxV).toBeCloseTo(2, 6); // height 2 units
  });
  it("ribbons and polygons face up; a park without OSM trees gets a seeded scatter", () => {
    for (const g of [ribbonGeometry(AREA.roads, 0.03), polygonGeometry(AREA.parks.map((p) => p.r), 0.02)]) {
      const p = g.getAttribute("position");
      expect(p.count).toBeGreaterThan(0);
      for (let t = 0; t < p.count; t += 3) {
        const a = new Vector3().fromBufferAttribute(p, t), b = new Vector3().fromBufferAttribute(p, t + 1), c = new Vector3().fromBufferAttribute(p, t + 2);
        expect(b.clone().sub(a).cross(c.clone().sub(a)).y).toBeGreaterThan(0);
      }
    }
    const life = scatter(AREA, 3);
    expect(life.trees.length).toBeGreaterThan(0);
    expect(life.trees.every(([x, z]) => inRing(x, z, AREA.parks[0].r))).toBe(true);
    expect(scatter(AREA, 3)).toEqual(life); // deterministic
  });
});
