import { BufferAttribute, BufferGeometry, Color, Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { pack, revive } from "./transfer";

describe("worker transfer bridge", () => {
  it("round-trips geometry, colours, matrices and plain data, transferring every buffer", () => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    g.setAttribute("aBld", new BufferAttribute(new Float32Array(12).fill(-1), 4));
    g.setIndex([0, 1, 2]);
    g.addGroup(0, 3, 0);
    g.computeBoundingSphere();
    const src = {
      chunks: [{ key: "a", geometry: g }],
      statics: [{ x: 1, color: new Color("#ff8000"), grow: [-1, -1, 0] }],
      m: new Matrix4().makeTranslation(1, 2, 3),
      v: new Vector3(4, 5, 6),
      ring: new Float32Array([1, 2, 3, 4]),
      none: null,
      label: "x",
    };
    const transfer = new Set<ArrayBuffer>();
    const packed = structuredClone(pack(src, transfer));
    expect(transfer.size).toBe(4); // position, aBld, index, ring
    const out = revive<typeof src>(packed);
    const og = out.chunks[0].geometry;
    expect(og).toBeInstanceOf(BufferGeometry);
    expect([...og.getAttribute("position").array]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(og.getAttribute("aBld").itemSize).toBe(4);
    expect([...og.index!.array]).toEqual([0, 1, 2]);
    expect(og.groups).toEqual([{ start: 0, count: 3, materialIndex: 0 }]);
    expect(og.boundingSphere!.radius).toBeCloseTo(g.boundingSphere!.radius);
    expect(out.statics[0].color).toBeInstanceOf(Color);
    expect(out.statics[0].color.getHexString()).toBe("ff8000");
    expect(out.m).toBeInstanceOf(Matrix4);
    expect(out.m.elements[12]).toBe(1);
    expect(out.v).toBeInstanceOf(Vector3);
    expect(out.ring).toBeInstanceOf(Float32Array);
    expect(out.statics[0].grow).toEqual([-1, -1, 0]);
    expect(out.none).toBeNull();
  });
});
