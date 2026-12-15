/**
 * The first-load screen (round nov26a): a tiny train on a little track in the tilt-shift miniature style,
 * on the password gate's palette. Everything shown is real:
 *  - the train's position and the bar = finished bytes / the critical path's bytes (loadProgress), eased:
 *    a fast start (the curve front-loads progress), never a stall (the wheels, smoke and a slow creep keep
 *    moving while a big file arrives), never past 97 % until the scene is actually ready;
 *  - the status line = the asset group that just landed ("Laying streets…" etc.), then "Warming up the
 *    lights…" while the scene's shaders compile;
 *  - MB done / total.
 * The loader hands over as soon as the opening scene is ready (not the whole flight), then a subtle
 * "Scroll to begin" waits for the first scroll. Later, if the scroll reaches a place that is still
 * loading, a small pill says so while the camera waits (journey.gateP).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { journey, setScrollLocked, staging, workFor } from "../journey";
import { PACK } from "../pack/active";
import { WARMUP_LABEL, load, localeBytes, subscribeLoad } from "../loadProgress";

const snap = () => `${load.doneBytes}|${load.totalBytes}|${load.label}|${load.critical}|${load.holding}`;
const useLoad = () => useSyncExternalStore(subscribeLoad, snap);
const mb = (b: number) => (b / 1e6).toFixed(1);

export function Loader() {
  useLoad();
  const [phase, setPhase] = useState<"loading" | "leaving" | "gone">(load.critical ? "gone" : "loading");
  const [prompt, setPrompt] = useState(false);
  const shown = useRef(0); // eased display progress 0..1
  const bar = useRef<HTMLDivElement>(null);
  const train = useRef<SVGGElement>(null);
  const pct = useRef<HTMLSpanElement>(null);
  const [label, setLabel] = useState(load.label);
  const [, setLit] = useState(0); // carriage windows lit (0..4): progress you can see on the train
  const peakPending = useRef(1);

  // lock the story while the loader covers it
  useEffect(() => {
    if (phase !== "loading") return;
    setScrollLocked(true);
    performance.mark("loader-shown");
    return () => setScrollLocked(false);
  }, [phase]);

  // the animation loop: ease toward the real fraction, creep while waiting, wheels always turn
  useEffect(() => {
    if (phase === "gone") return;
    let raf = 0, last = performance.now(), lastTarget = 0, since = last, litRef = -1;
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // honest, two real stages (round nov26d #77): downloaded bytes carry 0–85 % (front-loaded: the first
      // megabytes move the train visibly), then the scene's own build + shader warm-up — the registered
      // loads draining — carries 85–98 %, so the bar keeps moving while the last work happens (no
      // "stuck at 97 %"); 100 % only when the opening scene is really ready
      const frac = load.totalBytes > 0 ? Math.min(1, load.doneBytes / load.totalBytes) : 0;
      peakPending.current = Math.max(peakPending.current, journey.pending + staging.count);
      const warm = frac > 0.9 ? 1 - (journey.pending + staging.count) / peakPending.current : 0;
      let target = load.critical ? 1 : Math.min(0.98, 0.85 * Math.pow(frac, 0.75) + 0.13 * Math.max(0, warm));
      if (target > lastTarget + 0.001) { lastTarget = target; since = now; }
      // a slow creep while a big file is in flight (never more than 3 points past the real number)
      if (!load.critical) target = Math.min(0.98, Math.max(target, lastTarget + Math.min(0.03, ((now - since) / 1000) * 0.005)));
      // never backwards; accelerates into the finish once the scene is ready
      const rate = load.critical ? 5 + 14 * Math.min(1, (now - (load.criticalAt || now)) / 600) : 3.2;
      shown.current = Math.max(shown.current, shown.current + (target - shown.current) * (1 - Math.exp(-dt * rate)));
      const s = shown.current;
      const nl = Math.min(4, Math.floor(s * 4.4));
      if (nl !== litRef) setLit((litRef = nl));
      if (bar.current) bar.current.style.transform = `scaleX(${s.toFixed(4)})`;
      if (train.current) train.current.setAttribute("transform", `translate(${(20 + s * 220).toFixed(1)} 0)`);
      if (pct.current) pct.current.textContent = `${Math.round(s * 100)}%`;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // status line: rotates (every ~1.6 s) through the asset groups that are actually arriving right now —
  // all real stages; the shader warm-up once the bytes are in; "Ready." at the end
  useEffect(() => {
    let i = 0;
    const id = setInterval(() => {
      const now = performance.now();
      let next: string;
      if (load.critical) next = "All aboard.";
      else if (staging.count > 0 && load.doneBytes >= load.totalBytes * 0.9) next = WARMUP_LABEL;
      else {
        const live = [...load.groupSeen].filter(([, t]) => now - t < 2500).map(([g]) => g);
        next = live.length ? live[i++ % live.length] : load.label;
      }
      setLabel((l) => (l === next ? l : next));
    }, 1600);
    return () => clearInterval(id);
  }, []);

  // hand over: the opening scene is ready (deps: progress re-renders must not restart the timers)
  const critical = load.critical;
  useEffect(() => {
    if (!critical) return;
    // the completion beat: the train pulls in (lamp + flag + a puff), then the first shot settles in from a
    // soft tilt-shift blur (.stage.arriving)
    document.querySelector(".stage")?.classList.add("arriving");
    const t0 = setTimeout(() => document.querySelector(".stage")?.classList.remove("arriving"), 900);
    const t1 = setTimeout(() => setPhase((ph) => (ph === "loading" ? "leaving" : ph)), 700); // let the train reach the station
    const t2 = setTimeout(() => {
      setPhase((ph) => {
        // not after a deep link / resume (#87): the reader is mid-story, "begin" would be wrong
        if (ph !== "gone" && journey.startP == null) setPrompt(true);
        return "gone";
      });
    }, 1500);
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [critical]);

  // "Scroll to begin" until the first scroll (or a while)
  useEffect(() => {
    if (!prompt) return;
    const id = setInterval(() => journey.rawP > 0.002 && setPrompt(false), 200);
    const t = setTimeout(() => setPrompt(false), 12000);
    return () => {
      clearInterval(id);
      clearTimeout(t);
    };
  }, [prompt]);

  return (
    <>
      {phase !== "gone" && (
        <div className={`loader${phase === "leaving" ? " leaving" : ""}`} role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown.current * 100)}>
          <div className="loader-card">
            <p className="loader-name">{PACK.config.person.name}</p>
            {/* minimal (the client, Dec 12): name, a hairline bar, one quiet line; the real stage name stays for screen readers */}
            <div className="loader-bar"><div ref={bar} /></div>
            <p className="loader-meta">
              <span key={label} className="loader-status" aria-live="polite">{label}</span>
              <span ref={pct}>0%</span>
            </p>
          </div>
        </div>
      )}
      <p className={`scroll-prompt${prompt ? " on" : ""}`} aria-hidden={!prompt}>
        Scroll to begin
      </p>
      <HoldPill />
    </>
  );
}

/**
 * "Building the next scene" while the camera waits at the load gate (bugs.md #84): real progress for THAT
 * place — its files' bytes (0–85 %) then its build / shader steps draining (85–100 %), eased and never
 * backwards, styled like the first-load bar. The gate's watchdog guarantees it can't hang (journey.ts).
 */
function HoldPill() {
  useLoad();
  const holding = load.holding;
  const shown = useRef(0);
  const peak = useRef(1);
  const bar = useRef<HTMLDivElement>(null);
  const pct = useRef<HTMLSpanElement>(null);
  const meta = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!holding) {
      shown.current = 0;
      peak.current = 1;
      return;
    }
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const lb = localeBytes.get(holding) ?? { done: 0, total: 0 };
      const bytes = lb.total > 0 ? Math.min(1, lb.done / lb.total) : 0;
      const work = workFor(holding); // that place's own steps (+ shared ones), not every place's (nov29 #94)
      peak.current = Math.max(peak.current, work);
      const steps = bytes > 0.95 ? 1 - work / peak.current : 0;
      const target = Math.min(0.99, 0.85 * Math.pow(bytes, 0.8) + 0.15 * Math.max(0, steps));
      shown.current = Math.max(shown.current, shown.current + (target - shown.current) * (1 - Math.exp(-dt * 3)));
      if (bar.current) bar.current.style.transform = `scaleX(${shown.current.toFixed(4)})`;
      if (pct.current) pct.current.textContent = `${Math.round(shown.current * 100)}%`;
      if (meta.current) meta.current.textContent = lb.total > 0 && bytes < 0.999 ? `${mb(lb.done)} / ${mb(lb.total)} MB` : work > 0 ? `Finishing · ${work} step${work === 1 ? "" : "s"} left` : "";
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [holding]);
  return (
    <div className={`hold-pill${holding ? " on" : ""}`} role="status" aria-live="polite" aria-hidden={!holding}>
      <span className="hold-title">Building the next scene…</span>
      <span className="hold-bar"><span ref={bar} /></span>
      <span className="hold-meta">
        <span ref={pct}>0%</span>
        <span ref={meta} />
      </span>
    </div>
  );
}
