/**
 * Two CC0 HDRIs (Poly Haven), pre-filtered once: a daytime city sky and a sunset.
 * applySample picks per beat (dusk beats reflect the sunset — glass curtain
 * walls read as real glass instead of black).
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { Color, PMREMGenerator, Scene, type Texture, type WebGLRenderer } from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { journey, registerLoad } from "../journey";
import { initTextures } from "./pbr";
import { whenIdle } from "./idle";
import { load as loadState, subscribeLoad } from "../loadProgress";

export const envMaps: { day: Texture | null; dusk: Texture | null } = { day: null, dusk: null };

let started: Promise<void> | null = null;
/**
 * The HDRIs ship as 512×256, gzip-precompressed (.hdr.z; round nov26a: 2.9 MB → 0.6 MB). The
 * environment is PMREM-blurred lighting/reflection, so the 1k originals bought nothing visible.
 * Decompressed in the browser, handed to the loader as a blob URL.
 */
async function loadHdr(loader: HDRLoader, url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`hdri ${r.status}`);
  const buf = await r.arrayBuffer();
  const u = new Uint8Array(buf, 0, 2);
  const raw = u[0] === 0x1f && u[1] === 0x8b ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).blob() : new Blob([buf]);
  const blobUrl = URL.createObjectURL(raw);
  try {
    return await loader.loadAsync(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
function load(gl: WebGLRenderer) {
  started ??= (async () => {
    const loader = new HDRLoader();
    const base = `${import.meta.env.BASE_URL}assets/hdri/`;
    const filter = (t: Texture) => {
      const pm = new PMREMGenerator(gl);
      const out = pm.fromEquirectangular(t).texture;
      const h = (x: Texture | null) => (x?.image as { height?: number } | undefined)?.height;
      if (import.meta.env.DEV && placeholderTex && h(out) !== h(placeholderTex)) console.warn("[env] HDRI PMREM size differs from the placeholder: programs will recompile");
      t.dispose();
      pm.dispose();
      return out;
    };
    // the day sky is on the critical path (the opening beats); the sunset only lights the dusk beats
    // (Broadway → Times Square), so it follows in idle time
    envMaps.day = filter(await loadHdr(loader, `${base}potsdamer_platz_512.hdr.z`));
    const dusk = async () => {
      try {
        envMaps.dusk = filter(await loadHdr(loader, `${base}venice_sunset_512.hdr.z`));
      } catch (e) {
        console.warn("[env] dusk HDRI failed; the day one stands in", e);
        envMaps.dusk = envMaps.day;
      }
    };
    // captures / pinned shots wait for everything (they may start on a dusk beat)
    if (journey.capture || journey.shotP != null) await dusk();
    // after the opening scene has handed over (it would otherwise share the critical path's bandwidth)
    else {
      const go = () => void whenIdle(4000).then(dusk);
      if (loadState.critical) go();
      else {
        const off = subscribeLoad(() => {
          if (!loadState.critical) return;
          off();
          go();
        });
      }
    }
  })();
  return started;
}

/**
 * Neutral stand-in until the HDRIs arrive, pre-filtered at the SAME cube size a
 * 512 HDRI produces (128): the env defines in every material's program key
 * (cube-UV texel size / mip count) are then final from the first frame, so the
 * real HDRI swapping in doesn't recompile every standard material (measured:
 * a second ~155 ms stall).
 */
let placeholderFor: WebGLRenderer | null = null;
let placeholderTex: Texture | null = null;
function placeholder(gl: WebGLRenderer) {
  if (placeholderFor === gl) return;
  placeholderFor = gl;
  const pm = new PMREMGenerator(gl);
  const s = new Scene();
  s.background = new Color("#a7aeb3");
  const t = pm.fromScene(s, 0, 0.1, 100, { size: 128 }).texture;
  placeholderTex = t;
  pm.dispose();
  envMaps.day ??= t;
  envMaps.dusk ??= t;
}

/** Mount once per canvas: loads + filters both HDRIs (tracked so captures wait). */
export function SceneEnvironment() {
  const gl = useThree((s) => s.gl);
  placeholder(gl);
  // configure KTX2 with this renderer and start the queued texture loads (before the world renders)
  initTextures(gl);
  useEffect(() => void registerLoad(load(gl)), [gl]);
  return null;
}
