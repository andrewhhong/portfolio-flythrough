import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { journey, timeline } from "./journey";
import { VH_PER_WEIGHT } from "./layout";
import { stableVh } from "./viewport";
import { StaticStory } from "./ui/StaticStory";
import { FallbackFlight } from "./ui/FallbackFlight";
import { Credits } from "./ui/Credits";
import { Loader } from "./ui/Loader";
import { TourChrome, type TourMode } from "./tour-bridge/TourChrome";

// The live 3D flight is its own chunk (three / R3F / postprocessing / scenes).
const Flight = lazy(() => import("./FlightApp"));


const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";
function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const mq = matchMedia(REDUCE_QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => matchMedia(REDUCE_QUERY).matches,
  );
}

function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") || c.getContext("webgl")) as WebGLRenderingContext | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext(); // don't keep a probe context alive
    return !!gl;
  } catch {
    return false;
  }
}

/**
 * Mobile / low-power devices get the prerendered flight (locked decision #4);
 * `?fallback=1` forces it for testing. Desktop WebGL stays live.
 */
function deviceWantsFallback() {
  if (new URLSearchParams(location.search).get("fallback") === "1") return "forced" as const;
  const coarse = matchMedia("(pointer: coarse)").matches;
  const small = Math.min(screen.width, screen.height) < 820;
  const cores = navigator.hardwareConcurrency ?? 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  return (coarse && small) || (cores <= 4 && mem <= 4) ? ("device" as const) : null;
}

/** Phones / no-WebGL get the prerendered flight when the build has one (public/fallback/), else the static story. */
const FALLBACK_VIDEO: boolean = __HAS_FALLBACK__; // inlined by vite.config.ts fallbackPresence()

export function App() {
  const reduced = useReducedMotion();
  const [webgl] = useState(hasWebGL);
  const [fallback] = useState(deviceWantsFallback);
  const wantsVideo = !webgl || (fallback && !journey.capture);
  const staticStory = reduced || (wantsVideo && !FALLBACK_VIDEO);
  const mode: TourMode = staticStory ? "static" : wantsVideo ? "fallback" : "live";
  const body = staticStory ? (
    <StaticStory />
  ) : !webgl ? (
    <FallbackFlight reason="no-webgl" vhPerWeight={VH_PER_WEIGHT} />
  ) : fallback && !journey.capture ? (
    <FallbackFlight reason={fallback} vhPerWeight={VH_PER_WEIGHT} />
  ) : (
    // The placeholder is the flight's FULL height: when it was 100vh, wheeling during the chunk load
    // parked the page on the footer, and on mount Chrome's scroll anchoring kept the footer in view,
    // i.e. the page jumped to the very end of the flight (bugs.md #52).
    <>
      {/* the first-load screen covers the page from the very first paint (it lives in this entry chunk;
          the 3D chunk streams in behind it) */}
      {!journey.capture && journey.shotP == null && <Loader />}
      <Suspense fallback={<div className="flight-loading" aria-hidden="true" style={{ height: stableVh(Math.round(timeline.totalWeight * VH_PER_WEIGHT)) }} />}>
        <Flight />
      </Suspense>
    </>
  );
  return (
    <>
      {/* first in the DOM: the skip link is the first tab stop (#87, ADR-8) */}
      {!journey.capture && <TourChrome mode={mode} />}
      {body}
      {!journey.capture && <Credits />}
    </>
  );
}
