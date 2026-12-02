import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Object3D, Vector3 } from "three";

/**
 * ?debug only: projects every `label:<name>` object in the scene to a DOM tag.
 * (Plain DOM instead of drei <Html>, which trips React 19 StrictMode unmounts.)
 */
export function DebugLabels() {
  const { scene, camera, gl } = useThree();
  const host = useRef<HTMLDivElement | null>(null);
  const tags = useRef(new Map<Object3D, HTMLSpanElement>());
  const addTag = (o: Object3D) => {
    const tag = document.createElement("span");
    tag.className = "block-label";
    tag.textContent = o.name.slice(6);
    host.current!.appendChild(tag);
    tags.current.set(o, tag);
  };
  useEffect(() => {
    const div = document.createElement("div");
    div.className = "block-labels";
    gl.domElement.parentElement!.appendChild(div);
    host.current = div;
    return () => {
      div.remove();
      tags.current.clear();
    };
  }, [gl]);
  const v = useRef(new Vector3()).current;
  const size = useThree((s) => s.size);
  const frame = useRef(0);
  useFrame(() => {
    if (!host.current) return;
    const { width, height } = size;
    // labels can be slightly stale; refresh the object list every 30 frames
    if (frame.current++ % 30 === 0) {
      const live = new Set<Object3D>();
      scene.traverse((o) => o.name.startsWith("label:") && live.add(o));
      tags.current.forEach((tag, o) => {
        if (!live.has(o)) {
          tag.remove();
          tags.current.delete(o);
        }
      });
      live.forEach((o) => tags.current.has(o) || addTag(o));
    }
    tags.current.forEach((tag, o) => {
      o.getWorldPosition(v).project(camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      tag.style.display = visible ? "block" : "none";
      if (visible) tag.style.transform = `translate(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height}px) translate(-50%, -50%)`;
    });
  });
  return null;
}
