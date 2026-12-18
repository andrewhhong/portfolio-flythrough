/**
 * Low-detail SURROUND terrain around a scene's detailed OSM patch (the client, Nov 25: "the rendered
 * patch is literally a square with sharp edges against the background"). A USGS aerial
 * (public domain, scripts/osm/surround.mjs), resampled to the locale's local axes:
 *  - fades IN just outside the patch rectangle (the patch draws over it inside),
 *  - fades OUT radially toward its rim, into the fog — no bbox seam, no hard square,
 *  - optionally cuts out the aerial's water so the animated water plane shows through (correct
 *    coastlines, live waves),
 *  - sampled with a mip bias: under the tilt-shift it reads as out-of-focus real terrain.
 * One transparent mesh + one 1024² texture per surround; drawn before the feathered base planes.
 */
import { useEffect, useMemo, useState } from "react";
import { ImageBitmapLoader, LinearFilter, MeshStandardMaterial, Texture } from "three";
import { loadAerial } from "./pbr";
import { R5 } from "./look";
import { BORDERS_R9 } from "./borderLook";
import { useThree } from "@react-three/fiber";
import { registerLoad } from "../journey";
import { useLoadScope } from "./loadScope";
import { Staged, whenSettled } from "./Precompile";

/** sizeZ: north-south extent when the image is not square (boston-near); defaults to size. */
type Meta = { locale: string; img: string; water?: string; x0: number; z0: number; size: number; sizeZ?: number; inner: [number, number, number, number] };
let metaP: Promise<Record<string, Meta>> | null = null;
const loadMeta = () => (metaP ??= fetch(`${import.meta.env.BASE_URL}data/surround.json`).then((r) => r.json()));
/** The surrounds' metadata (public/data/surround.json), fetched once: the lake's shore fields share its squares (lake.ts). */
export const loadSurroundMeta = (): Promise<Record<string, Meta>> => loadMeta();

/** 1 near the ground → 0 at dive altitude (Rig sets it from the camera's altitude). */
export const groundUniforms = { uAltFade: { value: 1 } };

/**
 * Fade a patch's flat ground out at altitude (the client, Nov 25: the far city dive showed the patch as a
 * flat tan map pasted on the globe): from the dive the whole area is the same USGS aerial as its
 * surround, and the miniature ground fades in as the camera comes down. Set renderOrder ≥ FEATHER_ORDER.
 */
export function altitudeFade<T extends MeshStandardMaterial>(m: T): T {
  m.transparent = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.uAltFade = groundUniforms.uAltFade;
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uAltFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= uAltFade;");
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-altfade`;
  return m;
}

/** Draw order among the transparent ground layers: surround first, feathered base planes over it. */
export const SURROUND_ORDER = 1;
export const FEATHER_ORDER = 2;

/**
 * `cut` = [nx, nz, d, w]: keep only the side where nx·x + nz·z > d, faded over ±w — for REGIONAL
 * surrounds in a compressed frame (Boston and the school share one; each region stays on its side
 * of the midpoint so neither paints the wrong geography over the other).
 * `under`: stay opaque under the patch too (no fade-in at its rectangle): for a patch whose own ground
 * feathers out over it, so nothing (the lake plane) shows through the overlap.
 * `edge`: feather the image's own rectangle over this many units instead of the round rim fade: for a
 * sharper NEAR layer laid over a wider surround (boston-near, dec2), so it dissolves into it with no square.
 * `bias`: mip LOD bias (the out-of-focus softening; a sharper near layer takes less).
 */
export function Surround({ id, waterCut = false, y = -0.06, rim = 0.6, order = SURROUND_ORDER, gain = 0.7, cut, under = false, edge, bias = 1.2 }: { id: string; waterCut?: boolean; y?: number; rim?: number; order?: number; gain?: number; cut?: [number, number, number, number]; under?: boolean; edge?: number; bias?: number }) {
  const [state, setState] = useState<{ meta: Meta; tex: Texture; water: Texture | null } | null>(null);
  const gl = useThree((s) => s.gl);
  const scope = useLoadScope();
  useEffect(() => {
    let alive = true;
    registerLoad(
      loadMeta().then(async (all) => {
        const meta = all[id];
        if (!meta) return;
        // decode OFF the main thread (ImageBitmap), then upload while the camera is settled: a plain
        // TextureLoader image decoded + uploaded on first draw — a 198 ms frame arriving in Boston
        // (frame-time trace, Nov 25)
        // (Dec 14: the KTX2 version when the transcoder is up: transcoded in workers, block-compressed on the GPU)
        const loader = new ImageBitmapLoader().setOptions({ imageOrientation: "flipY" });
        const bitmap = (url: string) => new Promise<ImageBitmap>((res, rej) => loader.load(url, res, undefined, rej));
        const [tex, mask] = await Promise.all([loadAerial(meta.img.replace(/\.jpg$/, ""), true), waterCut && meta.water ? bitmap(meta.water) : null]);
        tex.anisotropy = 4;
        let water: Texture | null = null;
        // no mipmaps on the mask: at oblique angles the lower mips smeared the coastline into a wide
        // half-transparent band where the pale aerial showed over the live water
        if (mask) ((water = new Texture(mask)), (water.flipY = false), (water.generateMipmaps = false), (water.minFilter = LinearFilter), (water.needsUpdate = true));
        await whenSettled();
        gl.initTexture(tex);
        if (water) gl.initTexture(water);
        if (alive) setState({ meta, tex, water });
      }).catch(() => undefined),
      scope,
    );
    return () => void (alive = false);
  }, [id, waterCut, gl, scope]);
  const mat = useMemo(() => {
    if (!state) return null;
    const { meta, tex, water } = state;
    const m = new MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0, transparent: true, depthWrite: false });
    const f = (v: number) => v.toFixed(3);
    const [ix0, iz0, ix1, iz1] = meta.inner;
    const sizeZ = meta.sizeZ ?? meta.size;
    const dilate = BORDERS_R9 && under; // round 9 B: only the surrounds laid under a detailed patch (and the near layer, `edge`)
    m.onBeforeCompile = (s) => {
      if (water) s.uniforms.uWater = { value: water };
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\n${water ? "uniform sampler2D uWater;" : ""}`)
        .replace("vec4 sampledDiffuseColor = texture2D( map, vMapUv );", `vec4 sampledDiffuseColor = texture2D( map, vMapUv, ${f(bias)} ); // out-of-focus terrain`)
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          {
            vec2 xz = vec2(${f(meta.x0)} + vMapUv.x * ${f(meta.size)}, ${f(meta.z0)} + (1.0 - vMapUv.y) * ${f(sizeZ)});
            // in just outside the patch rectangle (positive = outside)
            float dIn = max(max(${f(ix0)} - xz.x, xz.x - ${f(ix1)}), max(${f(iz0)} - xz.y, xz.y - ${f(iz1)}));
            float a = ${under ? "1.0" : "smoothstep(-14.0, 3.0, dIn)"};
            ${
              edge
                ? `// out at the image's own rectangle (a near layer over a wider surround)
            vec2 dE = min(vMapUv, 1.0 - vMapUv) * vec2(${f(meta.size)}, ${f(sizeZ)});
            a *= smoothstep(0.0, ${f(edge)}, min(dE.x, dE.y));`
                : `// out toward the rim, round (no square silhouette)
            float r = length(vMapUv - 0.5) * 2.0;
            a *= 1.0 - smoothstep(${f(rim)}, 0.98, r);`
            }
            // aerial water (mask from scripts/osm/surround.mjs: colour + smoothness, large bodies only)
            // → transparent, so the live water plane shows with correct coastlines
            ${water ? (dilate ? `{
              // round 9 B: over the detailed patch (its own OSM coast, water and riprap) the coarse mask's fringe (10-20 m
              // pixels, bilinear) let the aerial's bright shore pixels (sand, ice, breakwaters) paint pale slabs and halos
              // over the live water, stair-stepped along the shore. There the cut is dilated (max of a ring of taps, a low
              // threshold): the aerial stays under the OSM land only, and the patch's own coastline is the one that shows
              float wm = texture2D(uWater, vMapUv).r;
              vec2 wt = 1.6 / vec2(textureSize(uWater, 0));
              float wd = wm;
              for (int k = 0; k < 8; k++) {
                float an = float(k) * 0.7854;
                wd = max(wd, texture2D(uWater, vMapUv + vec2(cos(an), sin(an)) * wt).r);
              }
              // the near layer (edge) keeps the plain cut: dilating it bared the coarse aerial below, a pale strip
              float inP = ${edge ? "0.0" : "1.0 - smoothstep(-8.0, 6.0, dIn)"};
              a *= 1.0 - mix(smoothstep(0.3, 0.6, wm), smoothstep(0.06, 0.3, wd), inP);${edge ? `
              // the sharper near layer (the Charles at North Station: "the river edge is a hard light line"): the pale
              // aerial no longer runs straight into the water; a dark, wet, noise-broken stone / mud foot along the cut
              float rn = 0.5 + 0.25 * sin(xz.x * 3.1 + 2.0 * sin(xz.y * 2.3)) + 0.25 * sin(xz.y * 2.7 + 2.0 * sin(xz.x * 1.9));
              float rim = smoothstep(0.0, 0.08 + 0.06 * rn, wm) * smoothstep(0.02, 0.2, wd);
              // and a wider bank (~10 texels): the aerial's pale concrete / bare-ground pixels there (the Charlestown
              // bank under the Zakim) are pulled to a weathered seawall-and-scrub tone, noise-broken, so the river
              // has a darker, irregular edge instead of a light line
              float wb = wd;
              for (int k = 0; k < 8; k++) {
                float an = float(k) * 0.7854 + 0.39;
                wb = max(wb, texture2D(uWater, vMapUv + vec2(cos(an), sin(an)) * wt * 3.0).r);
                wb = max(wb, 0.8 * texture2D(uWater, vMapUv + vec2(cos(an), sin(an)) * wt * 6.0).r);
              }
              float bank = smoothstep(0.03, 0.25, wb) * (0.6 + 0.4 * rn);
              float pale = smoothstep(0.26, 0.5, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)));
              vec3 scrub = mix(vec3(0.2, 0.19, 0.17), vec3(0.16, 0.18, 0.12), smoothstep(0.4, 0.7, rn));
              diffuseColor.rgb = mix(diffuseColor.rgb, scrub, bank * pale * 0.85);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.08, 0.07) * (0.8 + 0.4 * rn), rim * 0.8);` : ""}
            }` : "a *= 1.0 - smoothstep(0.3, 0.6, texture2D(uWater, vMapUv).r);") : ""}
            ${cut ? `a *= smoothstep(${f(-cut[3])}, ${f(cut[3])}, ${f(cut[0])} * xz.x + ${f(cut[1])} * xz.y - ${f(cut[2])});` : ""}
            // toy-miniature grade: a touch brighter and more saturated than the raw aerial
            float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, 1.3) * ${f(gain)}; // aerials are bright from above: sit under the miniature's palette${R5 ? `
            {
              // round 5: the saturation lift turned grey urban ground (roads, roofs, lots) khaki / olive. Neutralise
              // the tan-to-olive band only (red ≈ green, both above blue): vegetation (green > red), water and red
              // roofs keep their colour
              vec3 c = diffuseColor.rgb;
              float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
              float hue = degrees(atan(1.732 * (c.g - c.b), 2.0 * c.r - c.g - c.b));  // 0 red · 60 yellow · 120 green
              float sat = (mx - mn) / max(mx, 1e-4);
              float khaki = smoothstep(32.0, 42.0, hue) * smoothstep(82.0, 70.0, hue) * smoothstep(0.75, 0.5, sat) * step(1e-4, mx - mn);
              float cl = dot(c, vec3(0.299, 0.587, 0.114));
              diffuseColor.rgb = mix(c, vec3(cl) * vec3(0.99, 1.0, 1.03), 0.75 * khaki);
            }` : ""}
            diffuseColor.a = a;
          }`,
        );
    };
    m.customProgramCacheKey = () => `surround-${R5 ? "r5-" : ""}${dilate ? "b9-" : ""}${id}-${water ? 1 : 0}-${rim}-${cut?.join(",") ?? ""}-${under ? 1 : 0}-${edge ?? ""}-${bias}`;
    return m;
  }, [state, id, waterCut, rim, cut?.join(","), under, edge, bias]);
  useEffect(() => () => mat?.dispose(), [mat]);
  useEffect(() => () => void (state?.tex.dispose(), state?.water?.dispose()), [state]);
  if (!state || !mat) return null;
  const { meta } = state;
  const sizeZ = meta.sizeZ ?? meta.size;
  return (
    <Staged token={state} name={`surround-${id}`} counted={false}>
    <mesh name={`surround-${id}`} rotation-x={-Math.PI / 2} position={[meta.x0 + meta.size / 2, y, meta.z0 + sizeZ / 2]} material={mat} renderOrder={order} receiveShadow>
      {/* subdivided so the curved-world patch can bend it onto the globe during the hops: ~25-unit cells
          (as fine as the water planes), or the flat cell interiors sink under them on the pull-outs —
          the regional surround vanished beside the school corridor (bugs.md #54) */}
      <planeGeometry args={[meta.size, sizeZ, Math.max(48, Math.round(meta.size / 25)), Math.max(48, Math.round(sizeZ / 25))]} />
    </mesh>
    </Staged>
  );
}

/**
 * Feather a base plane's edges (ground material in world xz): alpha ramps to 0 over `width` at a
 * rectangle's or circle's edge, so the plane dissolves into the surround instead of ending in a
 * hard line. Call on a groundMaterial; set renderOrder={FEATHER_ORDER} on the mesh.
 */
export function feather(m: MeshStandardMaterial, o: { rect?: [number, number, number, number]; rects?: [number, number, number, number][]; circle?: [number, number, number]; width: number; edges?: [number, number, number, number] }) {
  m.transparent = true;
  const prev = m.onBeforeCompile;
  const f = (v: number) => v.toFixed(3);
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    const box = (q: [number, number, number, number]) => `max(max(${f(q[0])} - vGxz.x, vGxz.x - ${f(q[2])}), max(${f(q[1])} - vGxz.y, vGxz.y - ${f(q[3])}))`;
    const rects = o.rects ?? (o.rect ? [o.rect] : []);
    // distance outside the nearest rectangle (union of rects), or outside the circle
    const d = rects.length ? rects.map(box).reduce((acc, b) => `min(${acc}, ${b})`) : `length(vGxz - vec2(${f(o.circle![0])}, ${f(o.circle![1])})) - ${f(o.circle![2])}`;
    // per-edge widths (single rect): distance outside, normalised by that side's feather width
    const e = o.edges && o.rect ? o.edges : null;
    const dn = e
      ? `max(max((${f(o.rect![0])} - vGxz.x) / ${f(e[0])}, (vGxz.x - ${f(o.rect![2])}) / ${f(e[2])}), max((${f(o.rect![1])} - vGxz.y) / ${f(e[1])}, (vGxz.y - ${f(o.rect![3])}) / ${f(e[3])}))`
      : `(${d}) / ${f(o.width)}`;
    s.fragmentShader = s.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      diffuseColor.a *= 1.0 - smoothstep(-1.0, 0.0, ${dn});`,
    );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-feather-${JSON.stringify(o)}`;
  return m;
}
