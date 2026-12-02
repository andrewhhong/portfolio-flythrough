// Pack Kenney "Car Kit" (CC0, kenney.nl) vehicles into tabletop die-cast-model figurines:
//   merged meshes (node transforms applied), palette texture baked to vertex colours,
//   stretched from toy proportions to real-world ones, body paint marked as tintable.
// Usage: node scripts/assets/pack-figurines.mjs <path-to-kenney car-kit "Models/GLB format">
// Output: public/assets/figurines/vehicles.json (+ ATTRIBUTION.txt)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { MeshoptSimplifier } from "meshoptimizer";

const SRC = process.argv[2];
if (!SRC) throw new Error("pass the car-kit 'Models/GLB format' directory");

// palette texture → raw RGB
const PAL = `${SRC}/Textures/colormap.png`;
const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", PAL], { encoding: "utf8" }).trim().split(",").map(Number);
const [PW, PH] = probe;
const pal = execFileSync("ffmpeg", ["-loglevel", "error", "-i", PAL, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 26 });
const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const sample = (u, v) => {
  const x = Math.min(PW - 1, Math.max(0, Math.floor(u * PW)));
  const y = Math.min(PH - 1, Math.max(0, Math.floor(v * PH)));
  const o = (y * PW + x) * 3;
  return [pal[o], pal[o + 1], pal[o + 2]];
};

// --- minimal GLB reader -------------------------------------------------------
function readGlb(file) {
  const b = readFileSync(file);
  const jl = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + jl).toString("utf8"));
  const bin = b.subarray(20 + jl + 8);
  const acc = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array, 5121: Uint8Array }[a.componentType];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const stride = bv.byteStride ?? n * T.BYTES_PER_ELEMENT;
    const out = new Array(a.count * n);
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < n; c++) out[k * n + c] = bin[`read${T === Float32Array ? "FloatLE" : T === Uint16Array ? "UInt16LE" : T === Uint32Array ? "UInt32LE" : "UInt8"}`](off + k * stride + c * T.BYTES_PER_ELEMENT);
    return out;
  };
  return { json, acc };
}
const mat4 = (t = [0, 0, 0], r = [0, 0, 0, 1], s = [1, 1, 1]) => {
  const [x, y, z, w] = r;
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
  for (let c = 0; c < 3; c++) for (let r2 = 0; r2 < 3; r2++) m[c * 4 + r2] *= s[c];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
  return m;
};
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const xf = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + (w ? m[12 + r] : 0));

await MeshoptSimplifier.ready;

/** Figurine wheel: 10-sided cylinder along x (dark tyre, lighter hub faces). */
function wheel(cx, cy, cz, r, w, out) {
  const SEG = 10, TYRE = [54, 54, 58], HUB = [120, 122, 140];
  const ring = (x) => Array.from({ length: SEG }, (_, k) => [x, cy + r * Math.cos((k / SEG) * Math.PI * 2), cz + r * Math.sin((k / SEG) * Math.PI * 2)]);
  const L = ring(cx - w / 2), R = ring(cx + w / 2);
  const tri = (a, b, c, n, col) => { out.pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) { out.nrm.push(...n); out.col.push(...col); } };
  for (let k = 0; k < SEG; k++) {
    const k2 = (k + 1) % SEG;
    const mid = (k + 0.5) / SEG * Math.PI * 2, n = [0, Math.cos(mid), Math.sin(mid)];
    tri(L[k], R[k], R[k2], n, TYRE); tri(L[k], R[k2], L[k2], n, TYRE);
    tri([cx - w / 2, cy, cz], L[k2], L[k], [-1, 0, 0], HUB);
    tri([cx + w / 2, cy, cz], R[k], R[k2], [1, 0, 0], HUB);
  }
}

/** Merge the GLB (world transforms): body simplified (~1/3 triangles, paint edges kept), wheels rebuilt. */
async function load(name, bodyRatio = 0.32) {
  const { json, acc } = readGlb(`${SRC}/${name}.glb`);
  const out = { pos: [], nrm: [], col: [], hist: new Map() };
  const visit = (ni, parent) => {
    const n = json.nodes[ni];
    const m = mul(parent, n.matrix ?? mat4(n.translation, n.rotation, n.scale));
    if (n.mesh !== undefined)
      for (const p of json.meshes[n.mesh].primitives) {
        const P = acc(p.attributes.POSITION), N = acc(p.attributes.NORMAL), UV = acc(p.attributes.TEXCOORD_0);
        const idx = p.indices !== undefined ? acc(p.indices) : [...Array(P.length / 3).keys()];
        const nv = P.length / 3;
        const wp = [], wn = [], wc = [];
        for (let i = 0; i < nv; i++) {
          wp.push(...xf(m, P.slice(i * 3, i * 3 + 3), true));
          const nn = xf(m, N.slice(i * 3, i * 3 + 3), false), l = Math.hypot(...nn) || 1;
          wn.push(nn[0] / l, nn[1] / l, nn[2] / l);
          wc.push(...sample(UV[i * 2], UV[i * 2 + 1]));
        }
        if (/wheel/i.test(n.name ?? "")) {
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (let i = 0; i < wp.length; i += 3) {
            x0 = Math.min(x0, wp[i]); x1 = Math.max(x1, wp[i]); y0 = Math.min(y0, wp[i + 1]); y1 = Math.max(y1, wp[i + 1]); z0 = Math.min(z0, wp[i + 2]); z1 = Math.max(z1, wp[i + 2]);
          }
          wheel((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (y1 - y0) / 2, x1 - x0, out);
          continue;
        }
        // body paint = most common saturated swatch on the ORIGINAL mesh
        for (let i = 0; i < wc.length; i += 3) { const k = wc.slice(i, i + 3).join(","); out.hist.set(k, (out.hist.get(k) ?? 0) + 1); }
        // weld vertices sharing position AND paint (flat-shaded GLBs split every face), so the
        // simplifier can collapse edges while paint boundaries stay as borders
        const key = new Map(), wpos = [], wcol = [], remap = [];
        for (let i = 0; i < nv; i++) {
          const k = `${wp[i * 3].toFixed(4)},${wp[i * 3 + 1].toFixed(4)},${wp[i * 3 + 2].toFixed(4)}|${wc.slice(i * 3, i * 3 + 3).join(",")}`;
          let j = key.get(k);
          if (j === undefined) { j = wpos.length / 3; key.set(k, j); wpos.push(wp[i * 3], wp[i * 3 + 1], wp[i * 3 + 2]); wcol.push(...wc.slice(i * 3, i * 3 + 3)); }
          remap.push(j);
        }
        const widx = new Uint32Array(idx.map((i) => remap[i]));
        const [ix] = MeshoptSimplifier.simplify(widx, new Float32Array(wpos), 3, Math.max(36, Math.floor((widx.length * bodyRatio) / 3) * 3), 0.05, []);
        // flat face normals: crisp, cast-metal facets (a die-cast model, not a smooth blob)
        for (let t = 0; t < ix.length; t += 3) {
          const A = ix[t], B = ix[t + 1], C = ix[t + 2];
          const ax = wpos[A * 3], ay = wpos[A * 3 + 1], az = wpos[A * 3 + 2];
          const e1 = [wpos[B * 3] - ax, wpos[B * 3 + 1] - ay, wpos[B * 3 + 2] - az];
          const e2 = [wpos[C * 3] - ax, wpos[C * 3 + 1] - ay, wpos[C * 3 + 2] - az];
          const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          const l = Math.hypot(...fn);
          if (l < 1e-10) continue; // degenerate after simplification: a zero normal would NaN the lighting
          for (const v of [A, B, C]) {
            out.pos.push(wpos[v * 3], wpos[v * 3 + 1], wpos[v * 3 + 2]);
            out.nrm.push(fn[0] / l, fn[1] / l, fn[2] / l);
            out.col.push(wcol[v * 3], wcol[v * 3 + 1], wcol[v * 3 + 2]);
          }
        }
      }
    (n.children ?? []).forEach((c) => visit(c, m));
  };
  for (const r of json.scenes[json.scene ?? 0].nodes) visit(r, mat4());
  return out;
}

const report = process.argv[3] === "--palette";
const VEHICLES = {
  // name: [kenney model, real length (units = 10 m), real width]
  sedan: ["sedan", 0.47, 0.18],
  suv: ["suv", 0.48, 0.19],
  hatch: ["hatchback-sports", 0.42, 0.175],
  taxi: ["taxi", 0.5, 0.19],
  van: ["delivery", 0.6, 0.2],
};
const out = {};
for (const [key, [model, len, wid]] of Object.entries(VEHICLES)) {
  const g = await load(model);
  // swatch histogram: the most common saturated colour is the body paint
  const hist = g.hist;
  const sat = ([r, gg, b]) => Math.max(r, gg, b) - Math.min(r, gg, b);
  const ranked = [...hist.entries()].sort((a, b) => b[1] - a[1]);
  if (report) console.log(key, ranked.slice(0, 8).map(([k, n]) => `${k}×${n}`).join("  "));
  const body = ranked.find(([k]) => sat(k.split(",").map(Number)) > 40)?.[0];
  // bounds → stretch from toy to real proportions (forward = +z, wheels on y = 0)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < g.pos.length; i += 3) {
    x0 = Math.min(x0, g.pos[i]); x1 = Math.max(x1, g.pos[i]);
    y0 = Math.min(y0, g.pos[i + 1]); y1 = Math.max(y1, g.pos[i + 1]);
    z0 = Math.min(z0, g.pos[i + 2]); z1 = Math.max(z1, g.pos[i + 2]);
  }
  const sx = wid / (x1 - x0), sz = len / (z1 - z0), sy = sx * 0.92; // keep the toy's cabin height, a touch lower
  const P = [], N = [], C = [], T = [];
  for (let i = 0; i < g.pos.length; i += 3) {
    P.push(+((g.pos[i] - (x0 + x1) / 2) * sx).toFixed(4), +((g.pos[i + 1] - y0) * sy).toFixed(4), +((g.pos[i + 2] - (z0 + z1) / 2) * sz).toFixed(4));
    // stretched normals: scale by the inverse stretch, renormalise
    const nx = g.nrm[i] / sx, ny = g.nrm[i + 1] / sy, nz = g.nrm[i + 2] / sz, l = Math.hypot(nx, ny, nz) || 1;
    N.push(+(nx / l).toFixed(3), +(ny / l).toFixed(3), +(nz / l).toFixed(3));
    const k = g.col.slice(i, i + 3);
    const isBody = body && k.join(",") === body;
    // body paint → white (tinted per instance, die-cast colours); details keep their paint (linear)
    const lin = isBody ? [1, 1, 1] : k.map((c) => srgbToLin(c / 255));
    C.push(...lin.map((c) => +c.toFixed(3)));
    T.push(isBody ? 1 : 0);
  }
  out[key] = { pos: P, nrm: N, col: C, tint: T };
  console.log(`${key}: ${P.length / 9} tris, body swatch ${body}, stretch x${sx.toFixed(3)} z${sz.toFixed(3)}`);
}
mkdirSync("public/assets/figurines", { recursive: true });
writeFileSync("public/assets/figurines/vehicles.json", JSON.stringify(out));
writeFileSync(
  "public/assets/figurines/ATTRIBUTION.txt",
  "Vehicles: Kenney \"Car Kit\" (www.kenney.nl), CC0 1.0 Universal — simplified, wheels rebuilt, restretched to real-world proportions, palette baked to vertex colours.\n",
);
