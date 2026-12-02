/**
 * Prerendered fallback (locked decision #4): the full flight, recorded from the
 * live scene (scripts/capture-flight.mjs → encode-fallback.sh). Used on mobile,
 * low-power devices and when WebGL is unavailable. The recording is scrubbed by
 * scroll (progress → video time, linear like the capture) with the same live
 * DOM captions, CV layer and progress bar. Sources: H.264 MP4 → VP9 WebM (both a keyframe every 4
 * frames, so a scroll seek decodes at most 4 frames) → full-length GIF only if neither can play at all
 * (bugs.md #65: on iPhones the video failed — no 206 for Range — and the 15 MB GIF, which runs on its
 * own clock, froze early).
 */
import { TripsRow } from "./TripsUI";
import { useEffect, useRef, useState } from "react";
import { initScroll, journey, refreshScroll, stepJourney, timeline } from "../journey";
import { storyLabel } from "../story/direction";
import { InfoLayer } from "./InfoLayer";
import { Captions, Progress } from "./Overlay";
import { stableVh } from "../viewport";

const BASE = `${import.meta.env.BASE_URL}fallback/`;
export const FALLBACK = {
  webm: `${BASE}flight.webm`,
  mp4: `${BASE}flight.mp4`,
  gif: `${BASE}flight.gif`,
  poster: `${BASE}poster.webp`,
  still: (beat: string) => `${BASE}stills/${beat}.webp`,
};

/** Can this browser play our video at all? (else: the full-length GIF) */
function canPlayVideo() {
  const v = document.createElement("video");
  return !!(v.canPlayType('video/mp4; codecs="avc1.4d4028"') || v.canPlayType('video/webm; codecs="vp9"') || v.canPlayType("video/mp4"));
}

/** Where the video should be for the current scroll (the recording is linear in reading progress). */
function targetTime(v: HTMLVideoElement) {
  const p = journey.direction === "rewind" ? journey.p : 1 - journey.p;
  return p * (v.duration - 0.05);
}

export function FallbackFlight({ reason, vhPerWeight }: { reason: "no-webgl" | "device" | "forced"; vhPerWeight: number }) {
  const section = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [gif, setGif] = useState(() => !canPlayVideo());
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
  }, [gif]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.addEventListener("loadedmetadata", prime, { once: true });
    window.addEventListener("touchstart", prime, { passive: true });
    return () => {
      v.removeEventListener("loadedmetadata", prime);
      window.removeEventListener("touchstart", prime);
    };
  }, [gif]);

  useEffect(() => {
    let id = 0;
    let last = performance.now();
    const tick = (now: number) => {
      stepJourney((now - last) / 1000); // drives captions / info / progress listeners
      last = now;
      const v = video.current, h = health.current;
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
        {gif ? (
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
