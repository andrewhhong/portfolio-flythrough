import { useEffect, useRef } from "react";
import { journey, timeline } from "../journey";
import { fromPathU, progressEnds } from "../story/direction";
import type { Beat } from "../story/types";

/** Beats with captions, in SCROLL order for the current direction. */
export function captionBeatsInScrollOrder(): { beat: Beat; index: number }[] {
  const list = timeline.beats.map((beat, index) => ({ beat, index })).filter((b) => b.beat.caption);
  return journey.direction === "rewind" ? list : list.reverse();
}

export function CaptionText({ beat }: { beat: Beat }) {
  const c = beat.caption!;
  return (
    <>
      {c.kicker && <p className="kicker">{c.kicker}</p>}
      {c.title && (c.tier === "landing" ? <h2>{c.title}</h2> : <h3>{c.title}</h3>)}
      {c.place && <p className="place">{c.place}</p>}
      {c.lines?.map((l) => (
        <p key={l} className="place">
          {l}
        </p>
      ))}
    </>
  );
}

/** Caption stack. Opacity is written straight to the DOM each frame (no React state per tick). */
export function Captions() {
  const refs = useRef(new Map<number, HTMLDivElement>());
  useEffect(() => {
    const fn = (s: typeof journey.sample) => {
      refs.current.forEach((el, i) => {
        const o = s.captionOpacity[i];
        el.style.opacity = o.toFixed(3);
        el.style.transform = `translateY(${((1 - o) * 10).toFixed(2)}px)`;
        el.classList.toggle("on", o > 0.5);
      });
    };
    journey.listeners.add(fn);
    return () => void journey.listeners.delete(fn);
  }, []);
  return (
    <div className="captions">
      {captionBeatsInScrollOrder().map(({ beat, index }) => (
        <div
          key={beat.id}
          className={`caption ${beat.caption!.tier}`}
          data-beat={beat.id}
          ref={(el) => {
            if (el) refs.current.set(index, el);
            else refs.current.delete(index);
          }}
        >
          <CaptionText beat={beat} />
        </div>
      ))}
    </div>
  );
}

export function Progress() {
  const bar = useRef<HTMLElement>(null);
  const [start, end] = progressEnds(journey.direction);
  useEffect(() => {
    const fn = (_: unknown, p: number) => {
      if (bar.current) bar.current.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    journey.listeners.add(fn);
    return () => void journey.listeners.delete(fn);
  }, []);
  const ticks = timeline.beats
    .map((b, i) => ({ b, at: fromPathU(timeline.holdMid(i), journey.direction) }))
    .filter(({ b }) => b.caption?.tier === "landing");
  return (
    <div className="progress" aria-hidden="true">
      <span>{start}</span>
      <span className="bar">
        <i ref={bar} />
        {ticks.map(({ b, at }) => (
          <b key={b.id} style={{ left: `${(at * 100).toFixed(2)}%` }} />
        ))}
      </span>
      <span>{end}</span>
    </div>
  );
}

/** Renderer stats for the HUD (written by the Canvas each frame in debug mode). */
export const perfInfo = { calls: 0, triangles: 0, dpr: 1 };

export function DebugHud() {
  const el = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    let fps = 0;
    const fn = (s: typeof journey.sample, p: number) => {
      frames++;
      const now = performance.now();
      if (now - last > 500) {
        fps = (frames * 1000) / (now - last);
        frames = 0;
        last = now;
      }
      if (el.current)
        el.current.textContent =
          `dir    ${journey.direction}\n` +
          `p      ${p.toFixed(4)}  (raw ${journey.rawP.toFixed(4)})\n` +
          `pathU  ${s.pathU.toFixed(4)}\n` +
          `beat   ${timeline.beats[s.beat].id} · ${s.span} ${s.spanT.toFixed(2)}\n` +
          `block  ${timeline.beats[s.beat].block}\n` +
          `fov    ${s.fov.toFixed(1)}   fps ${fps.toFixed(0)}\n` +
          `draw   ${perfInfo.calls} calls · ${(perfInfo.triangles / 1e6).toFixed(2)}M tris · dpr ${perfInfo.dpr}`;
    };
    journey.listeners.add(fn);
    return () => void journey.listeners.delete(fn);
  }, []);
  return <pre className="debug-hud" ref={el} aria-hidden="true" />;
}
