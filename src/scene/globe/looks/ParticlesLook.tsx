/**
 * Look 4 — particle trails. A dust trail follows the camera's pull-out from
 * each city (world space, fades behind the reader), the two-city
 * corridor is a continuous flow, vacations are bursts that settle into pins.
 * Counts are modest (fill-rate) and nothing updates when the globe is hidden.
 */
import { createPortal, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, Vector3 } from "three";
import { journey, timeline } from "../../../journey";
import { GLOBE_RADIUS as R } from "../../../story/stage";
import { fromPathU } from "../../../story/direction";
import { cityUniforms } from "../../city/cityMaterial";
import { arcPoints, clamp01, slot, toBall } from "../arcs";
import { globeHooks } from "../hooks";
import { globeState } from "../globeState";
import { activeNow, TRIPS, VACATIONS } from "./common";

function pointsMaterial(color: string, size: number) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uColor: { value: new Color(color) }, uSize: { value: size }, uVis: { value: 0 }, uP: { value: 0 }, uWindow: { value: 0.05 } },
    vertexShader: /* glsl */ `
      attribute float aAlpha; attribute float aP;
      uniform float uSize; uniform float uP; uniform float uWindow;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uSize / -mv.z, 1.0, 24.0);
        // trail particles (aP >= 0) show only just behind the reader
        float trail = aP < 0.0 ? 1.0 : step(aP, uP) * (1.0 - clamp((uP - aP) / uWindow, 0.0, 1.0));
        vA = aAlpha * trail;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uVis; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.0, d) * vA * uVis;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

function makePoints(n: number, color: string, size: number, aP?: Float32Array) {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("aAlpha", new BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute("aP", new BufferAttribute(aP ?? new Float32Array(n).fill(-1), 1));
  const p = new Points(g, pointsMaterial(color, size));
  p.frustumCulled = false;
  return p;
}

export function ParticlesLook() {
  const scene = useThree((s) => s.scene);
  const built = useMemo(() => {
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // corridor flow
    const lanes = TRIPS.flatMap((m) => Array.from({ length: 6 }, (_, k) => ({ m, pts: arcPoints(m.latlng, m.toLatlng!, R, 0.16 + k * 0.035, 80) })));
    const FLOW = 900;
    const flow = makePoints(FLOW, "#ffc887", R * 9);
    const flowMeta = Array.from({ length: FLOW }, (_, i) => ({ lane: i % Math.max(1, lanes.length), phase: rnd(), speed: 0.05 + rnd() * 0.08, dir: rnd() < 0.5 ? 1 : -1, j: new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(R * 0.006) }));
    // vacation bursts
    const PER = 70;
    const bursts = makePoints(VACATIONS.length * PER, "#ffe2b0", R * 10);
    const burstMeta = VACATIONS.map((m) => ({ m, c: toBall(m.latlng, R * 1.004), dirs: Array.from({ length: PER }, () => new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize()) }));
    // world-space pull-out trails (travel INTO each globe beat), keyed by scroll p
    const trailPts: number[] = [];
    const trailP: number[] = [];
    const s = timeline.createSample();
    timeline.beats.forEach((b, i) => {
      if (b.locale !== "globe") return;
      const r = timeline.ranges[i];
      for (let k = 0; k < 420; k++) {
        const u = r.travelStart + (r.holdStart - r.travelStart) * (k / 420) ** 1.3;
        timeline.sample(u, s);
        const spread = 2 + Math.max(0, s.pos.y) * 0.08;
        trailPts.push(s.pos.x + (rnd() - 0.5) * spread, s.pos.y + (rnd() - 0.5) * spread - spread * 0.4, s.pos.z + (rnd() - 0.5) * spread);
        trailP.push(fromPathU(u, journey.direction));
      }
    });
    const trail = makePoints(trailP.length, "#ffd9a8", 900, Float32Array.from(trailP));
    (trail.geometry.getAttribute("position") as BufferAttribute).set(trailPts);
    return { lanes, flow, flowMeta, bursts, burstMeta, trail };
  }, []);

  useEffect(() => {
    const v = new Vector3();
    const h = () => {
      const { t, vis } = globeState.moment;
      const time = cityUniforms.uTime.value;
      // trail: visible while travelling into a globe beat (both directions)
      const tm = built.trail.material as ShaderMaterial;
      tm.uniforms.uP.value = journey.shotP ?? journey.p;
      tm.uniforms.uVis.value = globeState.alt > 30 ? 1 : 0;
      tm.uniforms.uWindow.value = 0.06;
      if (vis < 0.01) {
        built.flow.visible = built.bursts.visible = false;
        return;
      }
      built.flow.visible = built.bursts.visible = true;
      // flow
      const fp = built.flow.geometry.getAttribute("position") as BufferAttribute;
      const draw = clamp01((t - 0.04) / 0.3);
      built.flowMeta.forEach((f, i) => {
        const lane = built.lanes[f.lane];
        if (!lane || !activeNow(lane.m)) return fp.setXYZ(i, 0, 0, 0);
        let u = (f.phase + time * f.speed) % 1;
        if (f.dir < 0) u = 1 - u;
        if (u > draw) return fp.setXYZ(i, 0, 0, 0);
        const x = u * (lane.pts.length - 1);
        const k = Math.floor(x);
        v.copy(lane.pts[k]).lerp(lane.pts[Math.min(k + 1, lane.pts.length - 1)], x - k).add(f.j);
        fp.setXYZ(i, v.x, v.y, v.z);
      });
      fp.needsUpdate = true;
      (built.flow.material as ShaderMaterial).uniforms.uVis.value = vis;
      // bursts → settle into a pin
      const bp = built.bursts.geometry.getAttribute("position") as BufferAttribute;
      let idx = 0;
      built.burstMeta.forEach((b, i) => {
        const r = clamp01((t - slot(i, built.burstMeta.length)) / 0.22);
        const on = activeNow(b.m) && r > 0;
        const rad = R * 0.05 * Math.sin(Math.PI * Math.min(1, r * 1.1)) * (r < 1 ? 1 : 0.06);
        for (const d of b.dirs) {
          if (on) bp.setXYZ(idx, b.c.x + d.x * rad, b.c.y + d.y * rad, b.c.z + d.z * rad);
          else bp.setXYZ(idx, 0, 0, 0);
          idx++;
        }
      });
      bp.needsUpdate = true;
      (built.bursts.material as ShaderMaterial).uniforms.uVis.value = vis;
    };
    globeHooks.add(h);
    return () => void globeHooks.delete(h);
  }, [built]);

  return (
    <group name="look-particles">
      <primitive object={built.flow} />
      <primitive object={built.bursts} />
      {createPortal(<primitive object={built.trail} />, scene)}
    </group>
  );
}
