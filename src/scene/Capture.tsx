/**
 * ?capture — deterministic frame capture for the prerendered fallback
 * (scripts/capture-flight.mjs). Rendering is on demand: window.__captureFrame(p, t)
 * pins scroll progress p and ambient time t, advances one frame (composer
 * included) and returns the canvas as a JPEG data URL. Captions are not baked
 * in: they stay live DOM over the fallback video.
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { Raycaster, Vector2, type Object3D } from "three";
import { journey } from "../journey";
import { PACK } from "../pack/active";
import { tilesState } from "./tiles/tilesState";

/**
 * Google tiles stream per view: while they're on screen, keep rendering until the renderer
 * has nothing left to load (capped at ~12 s per frame so a stall can't hang a recording).
 */
async function settleTiles(advance: (t: number) => void) {
  const r = tilesState.renderer;
  if (!tilesState.active || !r) return;
  for (let i = 0; i < 120; i++) {
    await new Promise((res) => setTimeout(res, 100));
    advance(performance.now());
    if ((r.loadProgress ?? 1) >= 1 && i > 2) break;
  }
  advance(performance.now());
}

export function CaptureDriver() {
  const { gl, advance, scene, camera } = useThree();
  useEffect(() => {
    const w = window as unknown as { __captureFrame?: (p: number, t: number, q?: number) => Promise<string> };
    w.__captureFrame = async (p, t, q = 0.9) => {
      journey.shotP = p;
      journey.captureTime = t;
      // two advances: the first settles damped state / shadow frustum, the second is the frame
      advance(performance.now());
      advance(performance.now());
      await settleTiles(advance);
      return gl.domElement.toDataURL("image/jpeg", q);
    };
    // diagnostics: what's under a screen point (NDC −1..1) at the current frame → world hit point,
    // the hit point in the hit object's locale group frame, and the object's name chain
    // (only what is actually drawn: an object counts as visible when it and every ancestor are, so a hidden
    // locale's meshes, which keep visible = true, no longer answer for the active one)
    (window as unknown as { __pick?: (x: number, y: number) => unknown }).__pick = (x, y) => {
      const rc = new Raycaster();
      rc.setFromCamera(new Vector2(x, y), camera);
      const shown = (o: Object3D) => {
        for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
        return true;
      };
      const hit = rc.intersectObjects(scene.children, true).find((h) => shown(h.object));
      if (!hit) return null;
      const names: string[] = [];
      let o: Object3D | null = hit.object, loc: Object3D | null = null;
      for (; o; o = o.parent) {
        if (o.name) names.push(o.name);
        if (!loc && o.name in PACK.locales) loc = o;
      }
      const local = loc ? loc.worldToLocal(hit.point.clone()) : hit.point;
      return { world: hit.point.toArray(), local: local.toArray(), names, dist: hit.distance };
    };
    // diagnostics: scale the near plane (the z-fight probe, scripts/qa/zfight.mjs)
    (window as unknown as { __nearScale?: (s: number) => void }).__nearScale = (s) => void (journey.nearScale = s);
    // diagnostics: the scene itself (capture mode only), for QA scripts that bisect by visibility
    Object.assign(window as unknown as Record<string, unknown>, { __scene: scene, __camera: camera });
    // diagnostics: visible triangles by mesh name (instanced = count × triangles)
    (window as unknown as { __sceneStats?: () => Record<string, number> }).__sceneStats = () => {
      const out: Record<string, number> = {};
      scene.traverseVisible((o) => {
        const m = o as unknown as { isMesh?: boolean; geometry?: { index: { count: number } | null; attributes: { position: { count: number } } }; count?: number; isInstancedMesh?: boolean };
        if (!m.isMesh || !m.geometry) return;
        const tris = (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
        const k = (o.name || o.parent?.name || "?").split("-")[0];
        out[k] = (out[k] ?? 0) + tris * (m.isInstancedMesh ? (m.count ?? 0) : 1);
      });
      return out;
    };
    (window as unknown as { __sceneTree?: () => string[] }).__sceneTree = () => {
      const out: string[] = [];
      const walk = (o: import("three").Object3D, d: number) => {
        if (d > 4) return;
        if (o.name || d < 2) out.push(`${"  ".repeat(d)}${o.name || o.type} visible=${o.visible} children=${o.children.length}`);
        o.children.forEach((c) => walk(c, d + 1));
      };
      walk(scene, 0);
      return out;
    };
    // QA: stage the scene at beat progress p, place the camera exactly, render, return a PNG
    (window as unknown as { __captureView?: (p: number, view: typeof journey.cameraOverride) => Promise<string> }).__captureView = async (p, view) => {
      journey.shotP = p;
      journey.captureTime = 10;
      journey.cameraOverride = view;
      advance(performance.now());
      advance(performance.now());
      await settleTiles(advance);
      const url = gl.domElement.toDataURL("image/png");
      journey.cameraOverride = null;
      return url;
    };
    return () => void delete w.__captureFrame;
  }, [gl, advance]);
  return null;
}
