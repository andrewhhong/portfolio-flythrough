/**
 * Round 7g (frame headroom): N8AO's transparency awareness, only when something transparent is on screen.
 *
 * N8AO switches `transparencyAware` on for good as soon as ANY material in the scene is transparent, and we
 * always have some (other locales' surrounds, rivers, wakes, all hidden while you're elsewhere). From then on,
 * every frame it walks the whole scene four times and renders it twice more into two full-size targets, so AO
 * can be lifted off transparent surfaces. At the opening square and the office nothing transparent is visible, so
 * that work changes no pixel, at ~0.2 ms a frame.
 *
 * The wrapper skips the re-render on frames where no transparent object is visible, and for those frames
 * reports the compositor's `transparencyAware` uniform as false (N8AO itself only ever sets it true, and
 * toggling the configuration would reallocate targets and compile a shader). With a transparent object
 * visible, N8AO runs exactly as before. The transparent list is refreshed every 60 frames (cheap; visibility
 * is checked per frame up each object's parent chain).
 */
import { OrthographicCamera, type Material, type Mesh, type Object3D, type Scene, type WebGLRenderer, type WebGLRenderTarget } from "three";

type AoPass = {
  scene: Scene;
  renderTransparency: (r: WebGLRenderer) => void;
  depthCopyPass?: { _mesh?: Mesh };
  transparencyRenderTargetDWFalse?: WebGLRenderTarget;
  standardCompositerMaterial?: Material & { uniforms: Record<string, { value: unknown }> };
  neuralCompositerMaterial?: (Material & { uniforms: Record<string, { value: unknown }> }) | null;
  __aoT?: true;
};

const visibleUp = (o: Object3D | null) => {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
};

/** Collect the scene's transparent objects (materials as N8AO tests them). */
export function transparentObjects(scene: Object3D): Object3D[] {
  const out: Object3D[] = [];
  scene.traverse((o) => {
    const m = (o as Object3D & { material?: Material | Material[] }).material;
    if (m && !Array.isArray(m) && m.transparent) out.push(o);
  });
  return out;
}

export function anyVisible(list: Object3D[]) {
  for (const o of list) if (visibleUp(o)) return true;
  return false;
}

export function installAoTransparencySkip(pass: unknown) {
  const p = pass as AoPass;
  if (!p || typeof p.renderTransparency !== "function" || !p.standardCompositerMaterial || p.__aoT) return false;
  p.__aoT = true;
  let list: Object3D[] = [], n = 0, on = true;
  const hooked = new WeakSet<object>();
  // the compositor reads `transparencyAware` from this uniform; N8AO writes true every frame the config is on.
  // (Re-hooked if N8AO ever rebuilds its compositor materials, e.g. on a configuration change.)
  const hook = () => {
    for (const m of [p.standardCompositerMaterial, p.neuralCompositerMaterial]) {
      const u = m?.uniforms?.transparencyAware;
      if (!u || hooked.has(u)) continue;
      hooked.add(u);
      let v = u.value;
      Object.defineProperty(u, "value", { get: () => v && on, set: (x) => void (v = x), configurable: true });
    }
  };
  const orig = p.renderTransparency.bind(p);
  let warmed = false;
  p.renderTransparency = (r) => {
    hook();
    // round 10: compile the depth-copy program (its first use) off the main thread on the first call, bound to the target
    // it draws into: it linked synchronously on the first frame with something transparent in view (the approach to
    // Midtown, scroll-perf.mjs). No draw: nothing reads that target while nothing transparent is visible.
    if (!warmed) {
      warmed = true;
      const mesh = p.depthCopyPass?._mesh, rt = p.transparencyRenderTargetDWFalse;
      if (mesh && rt) {
        const prev = r.getRenderTarget();
        r.setRenderTarget(rt);
        void r.compileAsync(mesh, new OrthographicCamera()).catch(() => undefined);
        r.setRenderTarget(prev);
      }
    }
    if (n++ % 60 === 0) list = transparentObjects(p.scene);
    on = anyVisible(list);
    if (on) orig(r);
  };
  hook();
  return true;
}
