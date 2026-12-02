/**
 * Locale gating. Each locale lives in a <LocaleGate> group at the world origin
 * (the top of the globe). applyLocaleGates() — called from applySample, so it
 * also runs for still capture — shows only the active locale while the camera
 * is low enough, and keeps the curved-world patch applied to its contents.
 */
import type { ReactNode } from "react";
import { Object3D, type Group, type Scene } from "three";
import type { LocaleId } from "../story/geo";
import { curveTree, curveUniforms } from "./curve";
import { globeState } from "./globe/globeState";
import { LoadScopeContext } from "./loadScope";

/**
 * Every locale stays mounted; three recomputes each object's world matrix every frame, hidden or
 * not (thousands of static meshes across the inactive locales: ~20 ms busy stretches in the
 * frame-time trace once the far city joined the hometown, Nov 25). A hidden locale skips the traversal:
 * its content is static, so its matrices are still valid when it is shown again (and anything
 * added while hidden gets computed on its first visible frame).
 */
function skipWhenHidden(g: Group | null) {
  if (!g || g.userData.skipHidden) return;
  g.userData.skipHidden = true;
  const base = Object3D.prototype.updateMatrixWorld;
  g.updateMatrixWorld = function (force?: boolean) {
    if (!this.visible) return;
    base.call(this, force);
  };
}

export function LocaleGate({ id, children }: { id: LocaleId; children: ReactNode }) {
  return (
    <group name={`locale:${id}`} ref={skipWhenHidden}>
      <LoadScopeContext.Provider value={id}>{children}</LoadScopeContext.Provider>
    </group>
  );
}

const gates = new WeakMap<Scene, { list: Object3D[]; n: number; curved: boolean | null }>();

export function applyLocaleGates(scene: Scene) {
  let st = gates.get(scene);
  if (!st || st.n++ % 120 === 0) {
    const list: Object3D[] = [];
    scene.traverse((o) => o.name.startsWith("locale:") && list.push(o));
    st = { list, n: (st?.n ?? 0) + 1, curved: null };
    gates.set(scene, st);
  }
  const curved = curveUniforms.uCurve.value > 0.002;
  const repatch = curved !== st.curved || st.n % 30 === 0;
  st.curved = curved;
  for (const g of st.list) {
    const visible = g.name === `locale:${globeState.locale}` && curveUniforms.uLocaleFade.value > 0.002;
    g.visible = visible;
    if (visible && repatch) curveTree(g, curved);
  }
}
