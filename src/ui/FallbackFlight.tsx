/**
 * Prerendered fallback (locked decision #4): the full flight, recorded from the
 * live scene (scripts/capture-flight.mjs → encode-fallback.sh). Used on mobile,
 * low-power devices and when WebGL is unavailable. The recording is scrubbed by
 * scroll (progress → video time, linear like the capture) with the same live
 * DOM captions, CV layer and progress bar. Sources: H.264 MP4 → VP9 WebM (both a keyframe every 4
 * frames, so a scroll seek decodes at most 4 frames) → full-length GIF only if neither can play at all
 * (bugs.md #65: on iPhones the video failed — no 206 for Range — and the 15 MB GIF, which runs on its
 * own clock, froze early).
 * Round 10 (workstream M): where WebCodecs exists (iOS Safari 16.4+, Chrome) the scrub doesn't seek a <video> at all:
 * src/ui/fallbackDecoder.ts decodes the same H.264 frames ahead of the scroll into a canvas (iOS serializes slow
 * seeks, so the <video> scrub stepped). The <video> path stays as its fallback (and `?scrub=video` forces it).
 */
import { TripsRow } from "./TripsUI";
import { useEffect, useRef, useState } from "react";
import { initScroll, journey, refreshScroll, stepJourney, timeline } from "../journey";
import { storyLabel } from "../story/direction";
import { InfoLayer } from "./InfoLayer";
import { Captions, Progress } from "./Overlay";
import { stableVh } from "../viewport";
import { DecodedFlight } from "./fallbackDecoder";

const BASE = `${import.meta.env.BASE_URL}fallback/`;
export const FALLBACK = {
  webm: `${BASE}flight.webm`,
  mp4: `${BASE}flight.mp4`,
  gif: `${BASE}flight.gif`,
  poster: `${BASE}poster.webp`,
  frames: `${BASE}frames/`,
  still: (beat: string) => `${BASE}stills/${beat}.webp`,
};

/** Can this browser play our video at all? (else: the full-length GIF) */
function canPlayVideo() {
  const v = document.createElement("video");
  return !!(v.canPlayType('video/mp4; codecs="avc1.4d4028"') || v.canPlayType('video/webm; codecs="vp9"') || v.canPlayType("video/mp4"));
}

/** Can this browser decode the recording itself (WebCodecs)? `?scrub=video` forces the <video> path (QA / A-B). */
function canDecode() {
  if (new URLSearchParams(location.search).get("scrub") === "video") return false;
  return typeof VideoDecoder === "function" && typeof EncodedVideoChunk === "function";
}

/** Reading progress through the recording (it is linear in reading progress). */
const recP = () => (journey.direction === "rewind" ? journey.p : 1 - journey.p);

/** Where the video should be for the current scroll. */
function targetTime(v: HTMLVideoElement) {
  return recP() * (v.duration - 0.05);
}

type Mode = "decoder" | "video" | "gif";

export function FallbackFlight({ reason, vhPerWeight }: { reason: "no-webgl" | "device" | "forced"; vhPerWeight: number }) {
  const section = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const decoded = useRef<DecodedFlight | null>(null);
  const [mode, setMode] = useState<Mode>(() => (canDecode() ? "decoder" : canPlayVideo() ? "video" : "gif"));
  const [painted, setPainted] = useState(false); // decoder: the canvas has a frame (until then the poster shows)
  const paintedOnce = useRef(false);
  const gif = mode === "gif";
  const setGif = (on: boolean) => on && setMode("gif");
  const scrollCleanup = useRef<(() => void) | null>(null);
  /** watchdog: when the current seek started, when the video last had a frame, reload budget */
  const health = useRef({ seekAt: 0, okAt: performance.now(), everOk: false, failedHidden: false, reloads: [] as number[], primed: false });

  useEffect(() => {
    scrollCleanup.current = initScroll(section.current!);
    return () => scrollCleanup.current?.();
  }, []);

  // iOS Safari ignores preload="auto" and may not paint seeked frames until the video has played once:
  // prime it with a muted play/pause (allowed without a gesture for muted + playsinline). Re-primed
  // after every reload / return to the page (iOS releases the decoder in the background).
  const prime = () => {
    const v = video.current;
    if (!v || health.current.primed) return;
    const r = v.play();
    if (r)
      r.then(() => {
        health.current.primed = true;
        v.pause();
      }).catch(() => {});
  };

  /** Reload the source in place (stalled / errored decoder) and land on the scroll position. */
  const reload = (why: string) => {
    const v = video.current;
    if (!v) return;
    const h = health.current, now = performance.now();
    h.reloads = h.reloads.filter((t) => now - t < 60000);
    if (h.reloads.length >= 4) return setGif(true); // the video keeps dying: the GIF at least moves
    h.reloads.push(now);
    h.primed = false;
    h.failedHidden = false;
    h.seekAt = 0;
    h.okAt = now;
    if (journey.debug) console.info("[fallback] reloading video:", why);
    v.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(v.duration)) v.currentTime = targetTime(v);
      prime();
    }, { once: true });
    v.load();
  };

  /** Every <source> failed. A video that never played → the GIF; one that played before (a network
   *  blip, a backgrounded tab) → reload when the page is visible (bugs.md #66). */
  const onSourcesFailed = () => {
    if (!health.current.everOk) return setGif(true);
    if (document.visibilityState === "visible") setTimeout(() => reload("sources failed"), 800);
    else health.current.failedHidden = true;
  };

  // the decoded-canvas scrub (round 10): any failure drops to the <video> scrub
  useEffect(() => {
    if (mode !== "decoder" || !canvas.current) return;
    const log = (m: string) => journey.debug && console.info("[fallback]", m);
    const d = new DecodedFlight(canvas.current, FALLBACK.frames, (why) => {
      log(`decoder path failed (${why}): using the <video> scrub`);
      decoded.current = null;
      setMode(canPlayVideo() ? "video" : "gif");
    }, log);
    decoded.current = d;
    return () => {
      d.destroy();
      if (decoded.current === d) decoded.current = null;
    };
  }, [mode]);

  // scripts/qa/fallback-scrub-perf.mjs: what the scrub shows (recording position, seconds) vs what it wants
  useEffect(() => {
    (window as unknown as { __fallbackShown: () => unknown }).__fallbackShown = () => {
      const d = decoded.current;
      if (mode !== "decoder" || !d?.index) return { mode };
      const ix = d.index;
      if (journey.debug) (window as unknown as { __fallbackKill: () => void }).__fallbackKill = () => d.killDecoderForTest();
      return { mode, t: d.shownF / ix.fps, target: d.targetF / ix.fps, duration: ix.frames / ix.fps, fps: ix.fps, n: d.drawn, lat: d.lat, st: d.state(), resetLat: () => (d.lat = []) };
    };
  }, [mode]);

  // back from another app / tab, or restored from the back-forward cache (bugs.md #66: Chrome on iOS
  // froze after switching away): re-attach scroll if restored, re-measure, re-sync the video and
  // reload it if it's stalled or errored; restart the GIF
  useEffect(() => {
    const resume = (reattach: boolean) => {
      if (document.visibilityState === "hidden") return;
      if (reattach && section.current) {
        scrollCleanup.current?.();
        scrollCleanup.current = initScroll(section.current, { keepPosition: true });
      }
      refreshScroll();
      decoded.current?.resume();
      const v = video.current;
      if (v) {
        const dead = health.current.failedHidden || !!v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE || v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || v.seeking;
        if (dead) reload(v.error ? `error ${v.error.code}` : v.seeking ? "stuck seeking" : `readyState ${v.readyState}`);
        else {
          health.current.primed = false;
          if (Number.isFinite(v.duration)) v.currentTime = targetTime(v);
          prime();
        }
      }
      const im = img.current;
      if (im) {
        // restart the GIF's animation (an <img> that was frozen in the background may not resume)
        const src = im.src;
        im.src = "";
        im.src = src;
      }
    };
    const onVis = () => resume(false);
    const onShow = (e: PageTransitionEvent) => resume(e.persisted);
    const onFocus = () => resume(false);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onFocus);
    };
  }, [mode]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.addEventListener("loadedmetadata", prime, { once: true });
    window.addEventListener("touchstart", prime, { passive: true });
    return () => {
      v.removeEventListener("loadedmetadata", prime);
      window.removeEventListener("touchstart", prime);
    };
  }, [mode]);

  useEffect(() => {
    let id = 0;
    let last = performance.now();
    const tick = (now: number) => {
      stepJourney((now - last) / 1000); // drives captions / info / progress listeners
      last = now;
      const v = video.current, h = health.current, d = decoded.current;
      if (d?.index && document.visibilityState === "visible") {
        d.update(recP() * (d.index.frames - 1));
        if (d.drawn && !paintedOnce.current) ((paintedOnce.current = true), setPainted(true));
      }
      if (v && document.visibilityState === "visible") {
        if (v.readyState >= 2 && !v.seeking) ((h.okAt = now), (h.everOk = true));
        if (v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0) {
          const t = targetTime(v);
          if (!v.seeking && Math.abs(v.currentTime - t) > 1 / 30) {
            v.currentTime = t;
            h.seekAt = now;
          }
        }
        // watchdog: a seek that never completes, or no decodable frame for a while = a dead decoder.
        // Armed only once the video has shown a frame (an unprimed iOS video in Low Power Mode sits at
        // readyState 1 legitimately until the first touch).
        if (!h.everOk) {
          /* not armed */
        } else if (v.seeking && h.seekAt && now - h.seekAt > 2000) reload("seek timed out");
        else if (h.okAt && now - h.okAt > 4000 && v.networkState !== HTMLMediaElement.NETWORK_LOADING) reload("no frame for 4 s");
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <section
      ref={section}
      className="flight fallback-flight"
      style={{ height: stableVh(Math.round(timeline.totalWeight * vhPerWeight)) }}
      aria-label={storyLabel(journey.direction)}
    >
      <div className="stage">
        {mode === "decoder" ? (
          <>
            {/* the poster (also index.html's first paint) until the first decoded frame, which fades in over it */}
            <img className="fallback-media" src={FALLBACK.poster} alt="" aria-hidden="true" />
            <canvas ref={canvas} className="fallback-media" style={{ opacity: painted ? 1 : 0, transition: "opacity 0.35s ease-out" }} aria-hidden="true" />
          </>
        ) : gif ? (
          <img ref={img} className="fallback-media" src={FALLBACK.gif} alt="" aria-hidden="true" />
        ) : (
          <video
            ref={video}
            className="fallback-media"
            muted
            playsInline
            preload="metadata" /* round nov26a: metadata + the first segment (the prime) up front, the rest as the scroll needs it */
            poster={FALLBACK.poster}
            aria-hidden="true"
          >
            {/* the GIF only once the LAST source has failed (a <source> error doesn't bubble to <video>) */}
            <source src={FALLBACK.mp4} type='video/mp4; codecs="avc1.4d4028"' />
            <source src={FALLBACK.webm} type='video/webm; codecs="vp9"' onError={onSourcesFailed} />
            <img src={FALLBACK.gif} alt="" />
          </video>
        )}
        <div className="shade" />
        <div className="stage-ui">
          <Captions />
          <InfoLayer />
          <Progress />
          <TripsRow /> {/* nov26e #88: the globe's trips (no live globe here) → the same photo lightbox */}
          {reason === "no-webgl" && <p className="tiles-notice">This browser can't run the live 3D scene, so you're watching the recorded flight.</p>}
        </div>
      </div>
    </section>
  );
}
