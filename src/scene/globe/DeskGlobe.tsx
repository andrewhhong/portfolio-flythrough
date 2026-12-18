/**
 * The one desk globe. Centre (0, -R, 0): its top is the world origin where the
 * active locale sits. The ball turns (scroll-driven, via globeState) to bring
 * the next locale to the top during each hold. Horizon-ring cradle, stand and
 * tabletop sell the "desk globe" read; nothing arcs over the city at street level.
 * Life-moment layers are switchable (M3b): ?globe=arcs|pins|sketch|particles.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { BoxGeometry, Color, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, type Group, type Texture, Vector3 } from "three";
import { registerLoad } from "../../journey";
import { GLOBE_CENTER, GLOBE_RADIUS as R } from "../../story/stage";
import { LOCALES, type LocaleId } from "../../story/geo";
import { curveUniforms } from "../curve";
import { warmUp } from "../Precompile";
import { toBall } from "./arcs";
import { globeHooks } from "./hooks";
import { globeState, biasGlobeMap, globeMapUniforms } from "./globeState";
import { globeSpin } from "./globeSpin";
import { useGlobeLook, type GlobeLook } from "./lookStore";
import { drawGlobeTexture, loadLand } from "./textures";
import { arcsSurfaceShader, loadLandSdf, placeholderSdf, shelfUniforms, spinSoftness, spinUniforms } from "./arcsSurface";
import { PinsLook } from "./looks/PinsLook";
import { SketchLook } from "./looks/SketchLook";
import { ParticlesLook } from "./looks/ParticlesLook";
import { TripLayer } from "./TripLayer";
import { DEV_LOOKS } from "./lookStore";

const texCache = new Map<GlobeLook, Texture>();
const smooth01 = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** The arcs (default) ball: one material for the session, its program final from the first frame (map = SDF placeholder). */
let arcsMat: MeshStandardMaterial | null = null;
function arcsMaterial(): MeshStandardMaterial {
  if (arcsMat) return arcsMat;
  arcsMat = new MeshStandardMaterial({ map: placeholderSdf, roughness: 0.55, metalness: 0 });
  arcsMat.onBeforeCompile = arcsSurfaceShader;
  arcsMat.customProgramCacheKey = () => "globe-arcs-surface";
  return arcsMat;
}

/** A tiny model-city cluster on the ball at each home locale (what the city becomes from orbit). */
function CityClusters() {
  const mesh = useMemo(() => {
    const ids = Object.keys(LOCALES) as LocaleId[];
    const per = 70;
    const m = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0, 0, 0.5), new MeshStandardMaterial({ roughness: 0.8 }), ids.length * per);
    const mat = new Matrix4();
    const q = new Quaternion();
    let k = 0;
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (const id of ids) {
      const n = toBall(LOCALES[id].anchor, 1).normalize();
      const t1 = new Vector3(0, 1, 0).cross(n).normalize();
      const t2 = n.clone().cross(t1);
      q.setFromUnitVectors(new Vector3(0, 0, 1), n);
      for (let i = 0; i < per; i++) {
        const r = Math.sqrt(rnd()) * R * 0.022 * (id === "nyc" ? 1.3 : 0.8);
        const a = rnd() * Math.PI * 2;
        const p = n.clone().multiplyScalar(R * 0.999).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r);
        const h = R * (0.002 + rnd() * rnd() * (id === "nyc" ? 0.014 : 0.006));
        const w = R * (0.0016 + rnd() * 0.0016);
        mat.compose(p, q, new Vector3(w, w, h));
        m.setMatrixAt(k, mat);
        m.setColorAt(k, new Color().setHSL(0.08, 0.25, 0.55 + rnd() * 0.25));
        k++;
      }
    }
    m.instanceMatrix.needsUpdate = true;
    m.name = "city-clusters";
    return m;
  }, []);
  useEffect(() => {
    const h = () => {
      mesh.visible = curveUniforms.uLocaleFade.value < 0.85;
    };
    globeHooks.add(h);
    return () => void globeHooks.delete(h);
  }, [mesh]);
  // round 10: hidden until the globe, so its program (instanced + instance colours) linked on the first globe frame
  // that drew it: a 48 ms frame on the hop toward Chicago (scripts/qa/scroll-perf.mjs). Warm it at mount (compile +
  // one offscreen draw; not <Staged>, whose curved-world patch must not reach the globe).
  const get = useThree((s) => s.get);
  useEffect(() => {
    let alive = true;
    const { gl, scene, camera } = get();
    void warmUp(gl, [mesh], camera, scene, () => alive, "globe:city-clusters").catch(() => undefined);
    return () => void (alive = false);
  }, [mesh, get]);
  return <primitive object={mesh} />;
}

export function DeskGlobe() {
  const look = useGlobeLook();
  const ball = useRef<Group>(null);
  const C = GLOBE_CENTER;
  const [tex, setTex] = useState<Texture | null>(texCache.get(look) ?? null);
  const gl = useThree((st) => st.gl);

  useEffect(() => {
    let alive = true;
    if (look === "arcs") {
      // shader surface: swap the SDF in under the same program (no recompile)
      // built in a worker in parallel with the opening city (off the main thread); uploaded (8 MB + mips) right
      // away, not on the first globe frame mid-hop. NOTE: started at mount on purpose — deferring it until after
      // load.critical (a) deadlocks if registered before (World marks critical once all loads drain) and (b) when
      // registered after, the assigned texture sampled as empty (unexplained; round nov26e #85 notes)
      if (arcsMaterial().map === placeholderSdf)
        registerLoad(
          loadLandSdf().then((t) => {
            gl.initTexture(t);
            gl.initTexture(shelfUniforms.uShelf.value); // the coarse shelf field (0.5 MB), uploaded with it
            arcsMaterial().map = t;
          }),
        );
      return;
    }
    if (texCache.has(look)) {
      setTex(texCache.get(look)!);
      return;
    }
    registerLoad(
      loadLand().then((rings) => {
        const t = drawGlobeTexture(look, rings);
        gl.initTexture(t);
        texCache.set(look, t);
        if (alive) setTex(t);
      }),
    );
    return () => {
      alive = false;
    };
  }, [look]);

  const root = useRef<Group>(null);
  useEffect(() => {
    const prevSpin = new Quaternion();
    let prevT = 0;
    const h = () => {
      ball.current?.quaternion.multiplyQuaternions(globeState.spin, globeState.quat);
      // nov27 spin softening (arcsSurface spinUniforms). Scripted rate: Rig sets uMapBias = max(1 + 2·sqrt(rate),
      // altitude term); the altitude term is recomputed here so the spin part can be read back (no Rig change).
      // On the dives (altitude term dominating) the scripted spin is 0 anyway (travel spans).
      const b = globeMapUniforms.uMapBias.value;
      const altTerm = 7 * (1 - smooth01((globeState.alt - 0.14 * R) / (0.36 * R)));
      const rate = altTerm < b - 1e-4 ? ((b - 1) / 2) ** 2 : 0;
      // trackball: the coast's angular velocity, or the hand's (spin delta per real second) while dragging
      const now = performance.now();
      let omega = globeSpin.omega.length();
      if (globeSpin.dragging && prevT && now > prevT) omega = Math.max(omega, (2 * Math.acos(Math.min(1, Math.abs(prevSpin.dot(globeState.spin))))) / ((now - prevT) / 1000));
      prevSpin.copy(globeState.spin);
      prevT = now;
      spinUniforms.uSpinK.value = spinSoftness(rate, omega);
      // bugs.md #70: the whole desk globe follows the shift that puts its pole under the far city frame
      root.current?.position.set(C[0] + globeState.shift.x, C[1] + globeState.shift.y, C[2] + globeState.shift.z);
    };
    globeHooks.add(h);
    return () => void globeHooks.delete(h);
  }, []);

  return (
    <group ref={root} name="desk-globe" position={C as unknown as [number, number, number]}>
      <group ref={ball} name="ball">
        <mesh name="ball-surface" receiveShadow>
          {/* 256 x 128 (was 192 x 96): chord sag 0.18 u (was 0.32) under the camera on the dive */}
          <sphereGeometry args={[R - 0.6, 256, 128]} />
          {look === "arcs" ? (
            <primitive object={arcsMaterial()} attach="material" />
          ) : (
            <meshStandardMaterial key={tex?.uuid ?? "untextured"} map={tex} color={tex ? "#ffffff" : "#3b5b7a"} roughness={0.55} metalness={0} onBeforeCompile={biasGlobeMap} />
          )}
        </mesh>
        <CityClusters />
        {look === "arcs" && <TripLayer ball={ball} />}
        {/* round nov26e #88: no arcs / pins / markers on the shipped globe — the trips are lit countries
            (TripLayer + arcsSurface). The pins / sketch / particles studies are dev-only (lookStore DEV_LOOKS:
            compiled out of production builds). */}
        {DEV_LOOKS && look === "pins" && <PinsLook />}
        {DEV_LOOKS && look === "sketch" && <SketchLook />}
        {DEV_LOOKS && look === "particles" && <ParticlesLook />}
      </group>
      {/* horizon-ring cradle (stays fixed while the ball turns) */}
      <mesh rotation-x={Math.PI / 2}>
        <torusGeometry args={[R * 1.07, R * 0.016, 12, 160]} />
        <meshStandardMaterial color="#a67c3d" metalness={0.65} roughness={0.32} />
      </mesh>
      <mesh rotation-x={Math.PI / 2}>
        <torusGeometry args={[R * 1.1, R * 0.008, 8, 160]} />
        <meshStandardMaterial color="#6b4a2c" roughness={0.5} />
      </mesh>
      {[0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        const top = new Vector3(Math.cos(a) * R * 1.07, 0, Math.sin(a) * R * 1.07);
        const bot = new Vector3(Math.cos(a) * R * 0.5, -R * 1.42, Math.sin(a) * R * 0.5);
        const mid = top.clone().add(bot).multiplyScalar(0.5);
        const len = top.distanceTo(bot);
        const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), top.clone().sub(bot).normalize());
        return (
          <mesh key={i} position={mid} quaternion={q}>
            <cylinderGeometry args={[R * 0.022, R * 0.03, len, 10]} />
            <meshStandardMaterial color="#5a3d26" roughness={0.45} />
          </mesh>
        );
      })}
      <mesh position={[0, -R * 1.45, 0]}>
        <cylinderGeometry args={[R * 0.62, R * 0.68, R * 0.06, 48]} />
        <meshStandardMaterial color="#4e3523" roughness={0.4} />
      </mesh>
      {/* the desk */}
      <mesh position={[0, -R * 1.49, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[R * 9, 64]} />
        <meshStandardMaterial color="#5c4130" roughness={0.6} />
      </mesh>
    </group>
  );
}
