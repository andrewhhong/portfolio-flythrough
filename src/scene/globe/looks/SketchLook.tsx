/**
 * Look 3 — hand-drawn / sketch-map. The paper-and-ink globe texture carries the
 * costume; on top, dashed ink routes are drawn progressively, the two-city corridor as a scribbled bundle of repeated passes, vacations get a
 * hand-drawn circle and a handwritten label. Lives only on the globe, so it is
 * shed on the dive back into the city.
 */
import { useEffect, useMemo } from "react";
import { Sprite, SpriteMaterial, Vector3 } from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { GLOBE_RADIUS as R } from "../../../story/stage";
import { arcPoints, clamp01, slot, toBall } from "../arcs";
import { globeHooks } from "../hooks";
import { globeState } from "../globeState";
import { activeNow, canvasTexture, HAND, labelLatLng, TRIPS, VACATIONS } from "./common";

const INK = "#2b2622";

function inkLine(points: Vector3[], width: number, dashed = true) {
  const g = new LineGeometry();
  g.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
  const m = new LineMaterial({ color: INK, linewidth: width, dashed, dashSize: R * 0.014, gapSize: R * 0.009, transparent: true, worldUnits: false });
  const l = new Line2(g, m);
  l.computeLineDistances();
  return { line: l, segs: points.length - 1 };
}

function handLabel(text: string) {
  return canvasTexture(512, 128, (g) => {
    g.fillStyle = INK;
    g.font = `600 64px ${HAND}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 256, 64);
  });
}

export function SketchLook() {
  const built = useMemo(() => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    const routes = TRIPS.flatMap((m) =>
      Array.from({ length: Math.min(m.repetitions ?? 1, 10) }, (_, k) => {
        const pts = arcPoints(m.latlng, m.toLatlng!, R, 0.14 + k * 0.018 + rnd() * 0.01, 48).map((p) =>
          p.add(new Vector3(rnd(), rnd(), rnd()).multiplyScalar(R * 0.004)),
        );
        return { m, k, ...inkLine(pts, 1.6 + rnd()) };
      }),
    );
    const circles = VACATIONS.map((m) => {
      const n = toBall(m.latlng, 1).normalize();
      const t1 = new Vector3(0, 1, 0).cross(n).normalize();
      const t2 = n.clone().cross(t1);
      const pts: Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const a = (i / 36) * Math.PI * 2; // overshoot: hand-drawn circles don't close neatly
        const r = R * 0.03 * (1 + rnd() * 0.12);
        pts.push(n.clone().multiplyScalar(R * 1.003).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r));
      }
      const label = new Sprite(new SpriteMaterial({ map: handLabel(m.place), transparent: true, depthWrite: false }));
      label.position.copy(toBall(labelLatLng(m), R * 1.07));
      // a label nudged off its circle (close neighbours) gets a short ink leader from the circle's rim
      const leader = m.labelOffset
        ? inkLine([n.clone().multiplyScalar(R * 1.003).add(toBall(labelLatLng(m), 1).normalize().sub(n).setLength(R * 0.03)), toBall(labelLatLng(m), R * 1.05)], 1.4, false).line
        : null;
      return { m, ...inkLine(pts, 2.2, false), label, leader };
    });
    const tripLabels = TRIPS.map((m) => {
      const s = new Sprite(new SpriteMaterial({ map: handLabel(m.caption ?? m.place), transparent: true, depthWrite: false }));
      const mid = arcPoints(m.latlng, m.toLatlng!, R, 0.3, 8)[4];
      s.position.copy(mid.multiplyScalar(1.03));
      return { m, s };
    });
    return { routes, circles, tripLabels };
  }, []);

  useEffect(() => {
    const h = () => {
      const { t, vis } = globeState.moment;
      const w = window.innerWidth;
      const hh = window.innerHeight;
      built.routes.forEach((r) => {
        const on = activeNow(r.m) && vis > 0.01;
        const k = clamp01((t - 0.05 - r.k * 0.035) / 0.25);
        r.line.visible = on && k > 0;
        r.line.geometry.instanceCount = Math.ceil(r.segs * k);
        (r.line.material as LineMaterial).resolution.set(w, hh);
        (r.line.material as LineMaterial).opacity = vis * 0.9;
      });
      built.circles.forEach((c, i) => {
        const on = activeNow(c.m) && vis > 0.01;
        const k = clamp01((t - slot(i, built.circles.length)) / 0.14);
        c.line.visible = on && k > 0;
        c.line.geometry.instanceCount = Math.ceil(c.segs * k);
        (c.line.material as LineMaterial).resolution.set(w, hh);
        (c.line.material as LineMaterial).opacity = vis;
        const kl = clamp01((t - slot(i, built.circles.length) - 0.08) / 0.1);
        c.label.visible = on && kl > 0;
        c.label.scale.set(R * 0.16, R * 0.04, 1);
        c.label.material.opacity = vis * kl;
        if (c.leader) {
          c.leader.visible = c.label.visible;
          (c.leader.material as LineMaterial).resolution.set(w, hh);
          (c.leader.material as LineMaterial).opacity = vis * kl * 0.8;
        }
      });
      built.tripLabels.forEach((tl) => {
        const kl = clamp01((t - 0.3) / 0.12);
        tl.s.visible = activeNow(tl.m) && vis > 0.01 && kl > 0;
        tl.s.scale.set(R * 0.3, R * 0.075, 1);
        tl.s.material.opacity = vis * kl;
      });
    };
    globeHooks.add(h);
    return () => void globeHooks.delete(h);
  }, [built]);

  return (
    <group name="look-sketch">
      {built.routes.map((r, i) => (
        <primitive key={i} object={r.line} />
      ))}
      {built.circles.map((c) => (
        <group key={c.m.id}>
          <primitive object={c.line} />
          <primitive object={c.label} />
          {c.leader && <primitive object={c.leader} />}
        </group>
      ))}
      {built.tripLabels.map((tl) => (
        <primitive key={tl.m.id} object={tl.s} />
      ))}
    </group>
  );
}
