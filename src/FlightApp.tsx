/**
 * The live WebGL flight (desktop default). Lazy-loaded by App so the fallback
 * and reduced-motion paths never download the 3D stack.
 */
import { PrerenderResizeObserver } from "./prerender";
import { installLightDepth } from "./scene/lightDepth";
import { installAerialPerspective } from "./scene/aerialPerspective";
import { installContactShadows } from "./scene/contactShadows";
import { R7 } from "./scene/look";
import { Canvas } from "@react-three/fiber";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { initScroll, journey, timeline } from "./journey";
import { storyLabel } from "./story/direction";
import { TILES_FLAG, subscribeTiles, tilesState } from "./scene/tiles/tilesState";
import { DebugLabels } from "./scene/DebugLabels";
import { CaptureDriver } from "./scene/Capture";
import { AdaptiveDpr, AdaptiveGrade, MAX_DPR, PauseWhenHidden, PerfStats } from "./scene/Perf";
import { Lights, Rig, SceneEnvironment } from "./scene/Rig";
import { World } from "./scene/World";
import { GlobeUI } from "./ui/GlobeUI";
import { InfoLayer } from "./ui/InfoLayer";
import { Captions, DebugHud, Progress } from "./ui/Overlay";
import { VH_PER_WEIGHT } from "./layout";
import { stableVh } from "./viewport";
import { Sky } from "./scene/Sky";
import { DragLook } from "./ui/DragLook";

installAerialPerspective(); // round 3: distance haze in every fogged material (before any program compiles)
installContactShadows(); // round 7e: PCSS contact-hardening sun shadows (scene/contactShadows.ts; R7 only)
installLightDepth(); // round 6: a clear-sky key-to-fill ratio (scene/lightDepth.ts; before any program compiles)

/** Spike status pill: only shown when tiles were requested but aren't usable. */
function TilesNotice() {
  const status = useSyncExternalStore(subscribeTiles, () => tilesState.status);
  if (status !== "failed") return null;
  if (!journey.debug) return null;
  return <p className="tiles-notice">Google 3D Tiles unavailable ({tilesState.detail}), showing the hand-built city.</p>;
}

export default function Flight() {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => initScroll(section.current!), []);
  return (
    <section
      ref={section}
      className="flight"
      style={{ height: stableVh(Math.round(timeline.totalWeight * VH_PER_WEIGHT)) }}
      aria-label={storyLabel(journey.direction)}
    >
      <div className="stage" ref={stage}>
        <Canvas
          className="scene"
          shadows={R7 ? "basic" : "soft"} // R7: BasicShadowMap's raw depth feeds the PCSS getShadow (contactShadows.ts)
          aria-hidden="true"
          dpr={MAX_DPR}
          // the stage never changes height with mobile toolbars (styles.css), so the renderer only resizes on real size
          // changes; no re-measure on scroll (pointer math uses offsetX/Y, and it was a layout read every scroll)
          // (polyfill: the tour prerendered from About gets its size while hidden, src/prerender.ts)
          resize={{ scroll: false, debounce: { scroll: 0, resize: 120 }, polyfill: PrerenderResizeObserver }}
          gl={{ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: journey.shotP != null || journey.capture }}
          frameloop={journey.capture ? "never" : "always"}
          camera={{ near: 0.2, far: 4000, fov: 50 }}
          onCreated={(s) => void ((window as unknown as { __gl?: unknown }).__gl = s.gl)} // frame-time traces (scripts/qa/trace.mjs)
        >
          <Lights />
          <SceneEnvironment />
          <World />
          <Rig />
          <Sky />
          {!journey.capture && <AdaptiveDpr />}
          {journey.capture && <CaptureDriver />}
          {journey.debug && <PerfStats />}
          {!journey.capture && <PauseWhenHidden />}
          {journey.debug && <DebugLabels />}
          {!journey.noPost && <AdaptiveGrade />}
        </Canvas>
        <div className="shade" />
        <div className="stage-ui">
          <Captions />
          <InfoLayer />
          <GlobeUI />
          <Progress />
          <DragLook stage={stage} />
          {journey.debug && <DebugHud />}
          {TILES_FLAG && <TilesNotice />}
        </div>
      </div>
    </section>
  );
}

