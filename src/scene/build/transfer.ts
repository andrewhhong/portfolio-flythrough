/**
 * Structured-clone bridge for worker-built scene data. BufferGeometry, Color,
 * Matrix4 and Vector3 lose their prototypes when posted, so pack() tags them
 * (and collects every typed-array buffer to TRANSFER, not copy) and revive()
 * rebuilds the three.js objects on the main thread. Plain data passes as is.
 */
import { BufferAttribute, BufferGeometry, Color, Matrix4, Sphere, Vector3 } from "three";

type Attr = { a: ArrayLike<number> & ArrayBufferView; n: number; norm: boolean };
type PackedGeo = { $: "geo"; attrs: Record<string, Attr>; index: Attr | null; groups: BufferGeometry["groups"]; sphere: [number, number, number, number] | null };

function packAttr(attr: BufferAttribute, transfer: Set<ArrayBuffer>): Attr {
  const a = attr.array as unknown as ArrayLike<number> & ArrayBufferView;
  if (a.buffer instanceof ArrayBuffer) transfer.add(a.buffer);
  return { a, n: attr.itemSize, norm: attr.normalized };
}

export function pack(v: unknown, transfer: Set<ArrayBuffer> = new Set()): unknown {
  if (v == null || typeof v !== "object") return v;
  if (ArrayBuffer.isView(v)) {
    if (v.buffer instanceof ArrayBuffer) transfer.add(v.buffer);
    return v;
  }
  if (v instanceof BufferGeometry) {
    const attrs: Record<string, Attr> = {};
    for (const [k, a] of Object.entries(v.attributes)) attrs[k] = packAttr(a as BufferAttribute, transfer);
    const s = v.boundingSphere;
    const out: PackedGeo = {
      $: "geo",
      attrs,
      index: v.index ? packAttr(v.index, transfer) : null,
      groups: v.groups,
      sphere: s ? [s.center.x, s.center.y, s.center.z, s.radius] : null,
    };
    return out;
  }
  if (v instanceof Color) return { $: "col", r: v.r, g: v.g, b: v.b };
  if (v instanceof Matrix4) return { $: "m4", e: [...v.elements] };
  if (v instanceof Vector3) return { $: "v3", x: v.x, y: v.y, z: v.z };
  if (Array.isArray(v)) return v.map((x) => pack(x, transfer));
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) o[k] = pack(x, transfer);
  return o;
}

export function revive<T>(v: unknown): T {
  return reviveAny(v) as T;
}

function reviveAny(v: unknown): unknown {
  if (v == null || typeof v !== "object" || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map(reviveAny);
  const o = v as Record<string, unknown> & { $?: string };
  switch (o.$) {
    case "geo": {
      const p = o as unknown as PackedGeo;
      const g = new BufferGeometry();
      for (const [k, a] of Object.entries(p.attrs)) g.setAttribute(k, new BufferAttribute(a.a as unknown as Float32Array, a.n, a.norm));
      if (p.index) g.setIndex(new BufferAttribute(p.index.a as unknown as Uint32Array, 1));
      p.groups.forEach((gr) => g.addGroup(gr.start, gr.count, gr.materialIndex));
      if (p.sphere) g.boundingSphere = new Sphere(new Vector3(p.sphere[0], p.sphere[1], p.sphere[2]), p.sphere[3]);
      return g;
    }
    case "col":
      return new Color(o.r as number, o.g as number, o.b as number);
    case "m4":
      return new Matrix4().fromArray(o.e as number[]);
    case "v3":
      return new Vector3(o.x as number, o.y as number, o.z as number);
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = reviveAny(x);
  return out;
}
