/**
 * Look 2 — photo-pin cards that bloom. Pins pop at each place, then a small
 * polaroid card grows off the globe (billboarded Sprite). Cards show the
 * moment's photo when one is provided, typography otherwise. The work-trip
 * corridor gets a pair of city chips with the arc stretched between them.
 * Cards stay few and small so the sphere stays the subject.
 */
import { useEffect, useMemo } from "react";
import { BufferGeometry, CatmullRomCurve3, CylinderGeometry, Group, Line, LineBasicMaterial, Mesh, MeshStandardMaterial, SphereGeometry, Sprite, SpriteMaterial, TubeGeometry, Vector3 } from "three";
import { GLOBE_RADIUS as R } from "../../../story/stage";
import type { LifeMoment } from "../../../story/moments";
import { arcPoints, clamp01, easeOutBack, slot, tangentQuat, toBall } from "../arcs";
import { globeHooks } from "../hooks";
import { globeState } from "../globeState";
import { activeNow, canvasTexture, labelLatLng, SERIF, TRIPS, VACATIONS } from "./common";

const HUES = ["#c9784f", "#5f8fa6", "#b59a4a", "#7f9b62", "#a2667e"];

function polaroid(m: LifeMoment, i: number) {
  const tex = canvasTexture(320, 380, (g) => {
    g.fillStyle = "#f6f1e6";
    g.fillRect(0, 0, 320, 380);
    const grd = g.createLinearGradient(0, 18, 0, 286);
    grd.addColorStop(0, HUES[i % HUES.length]);
    grd.addColorStop(1, "#2c2a2a");
    g.fillStyle = grd;
    g.fillRect(18, 18, 284, 268);
    g.fillStyle = "rgba(255,255,255,0.88)";
    g.font = `500 120px ${SERIF}`;
    g.textAlign = "center";
    g.fillText(m.place.slice(0, 1), 160, 200);
    g.fillStyle = "#2b2622";
    g.font = `500 40px ${SERIF}`;
    g.fillText(m.place, 160, 344);
  });
  if (m.photo) {
    const img = new Image();
    img.onload = () => {
      const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
      const s = Math.max(284 / img.width, 268 / img.height);
      g.save();
      g.beginPath();
      g.rect(18, 18, 284, 268);
      g.clip();
      g.drawImage(img, 160 - (img.width * s) / 2, 152 - (img.height * s) / 2, img.width * s, img.height * s);
      g.restore();
      tex.needsUpdate = true;
    };
    img.src = m.photo;
  }
  return tex;
}

function chip(text: string) {
  return canvasTexture(420, 110, (g) => {
    g.fillStyle = "rgba(246,241,230,0.95)";
    g.beginPath();
    g.roundRect(4, 4, 412, 102, 51);
    g.fill();
    g.fillStyle = "#2b2622";
    g.font = `500 44px ${SERIF}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 210, 58);
  });
}

export function PinsLook() {
  const built = useMemo(() => {
    const stickGeo = new CylinderGeometry(R * 0.0012, R * 0.0012, R * 0.05, 6).rotateX(Math.PI / 2).translate(0, 0, R * 0.025);
    const headGeo = new SphereGeometry(R * 0.0075, 14, 10);
    const pins = VACATIONS.map((m, i) => {
      const g = new Group();
      g.position.copy(toBall(m.latlng, R));
      g.quaternion.copy(tangentQuat(m.latlng));
      const stick = new Mesh(stickGeo, new MeshStandardMaterial({ color: "#d9d4ca", metalness: 0.5, roughness: 0.3 }));
      const head = new Mesh(headGeo, new MeshStandardMaterial({ color: "#c8352b", roughness: 0.35 }));
      head.position.z = R * 0.05;
      g.add(stick, head);
      const card = new Sprite(new SpriteMaterial({ map: polaroid(m, i), transparent: true, depthWrite: false }));
      card.position.copy(toBall(labelLatLng(m), R * 1.12));
      // a card nudged off its pin (close neighbours) hangs from a thin leader line to the pin head
      const leader = m.labelOffset
        ? new Line(new BufferGeometry().setFromPoints([toBall(m.latlng, R * 1.05), toBall(labelLatLng(m), R * 1.12)]), new LineBasicMaterial({ color: "#2b2622", transparent: true }))
        : null;
      return { m, g, card, leader };
    });
    const trips = TRIPS.map((m) => {
      const a = new Sprite(new SpriteMaterial({ map: chip(m.place), transparent: true, depthWrite: false }));
      const b = new Sprite(new SpriteMaterial({ map: chip(m.toPlace ?? ""), transparent: true, depthWrite: false }));
      a.position.copy(toBall(m.latlng, R * 1.06));
      b.position.copy(toBall(m.toLatlng!, R * 1.06));
      const pts = arcPoints(m.latlng, m.toLatlng!, R, 0.24);
      const arc = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts), 96, R * 0.0022, 6, false), new MeshStandardMaterial({ color: "#c8352b", roughness: 0.4 }));
      const label = new Sprite(new SpriteMaterial({ map: chip(m.caption ?? `${m.place} ↔ ${m.toPlace}`), transparent: true, depthWrite: false }));
      label.position.copy(pts[Math.floor(pts.length / 2)].clone().multiplyScalar(1.05));
      return { m, a, b, arc, label, apex: new Vector3() };
    });
    return { pins, trips };
  }, []);

  useEffect(() => {
    const h = () => {
      const { t, vis } = globeState.moment;
      built.pins.forEach((p, i) => {
        const on = activeNow(p.m) && vis > 0.01;
        const s0 = slot(i, built.pins.length);
        const pop = easeOutBack((t - s0) / 0.1);
        const bloom = easeOutBack((t - s0 - 0.06) / 0.12);
        p.g.visible = on && pop > 0.001;
        p.g.scale.setScalar(Math.max(0.001, pop));
        p.card.visible = on && bloom > 0.001;
        p.card.scale.set(R * 0.11 * bloom, R * 0.13 * bloom, 1);
        p.card.material.opacity = vis;
        if (p.leader) {
          p.leader.visible = p.card.visible;
          (p.leader.material as LineBasicMaterial).opacity = vis * Math.min(1, bloom) * 0.7;
        }
      });
      built.trips.forEach((tr) => {
        const on = activeNow(tr.m) && vis > 0.01;
        const k = clamp01((t - 0.05) / 0.2);
        [tr.a, tr.b].forEach((s) => {
          s.visible = on && k > 0;
          s.scale.set(R * 0.11 * k, R * 0.029 * k, 1);
          s.material.opacity = vis;
        });
        tr.arc.visible = on && k > 0;
        tr.arc.scale.setScalar(1);
        tr.label.visible = on && t > 0.25;
        const kl = clamp01((t - 0.25) / 0.15);
        tr.label.scale.set(R * 0.2 * kl, R * 0.052 * kl, 1);
        tr.label.material.opacity = vis;
      });
    };
    globeHooks.add(h);
    return () => void globeHooks.delete(h);
  }, [built]);

  return (
    <group name="look-pins">
      {built.pins.map((p) => (
        <group key={p.m.id}>
          <primitive object={p.g} />
          <primitive object={p.card} />
          {p.leader && <primitive object={p.leader} />}
        </group>
      ))}
      {built.trips.map((tr) => (
        <group key={tr.m.id}>
          <primitive object={tr.a} />
          <primitive object={tr.b} />
          <primitive object={tr.arc} />
          <primitive object={tr.label} />
        </group>
      ))}
    </group>
  );
}
