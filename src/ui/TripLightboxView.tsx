/**
 * Trip photo lightbox (#91, redesign of nov26e #88). Lazily loaded (TripLightbox.tsx is the tiny entry stub).
 *
 * Layout: a blurred + dimmed backdrop (solid dim where backdrop-filter is unsupported), a serif "Country ·
 * Year(s)" title with a mono "3 / 8" counter, the close X, the photo stage and a filmstrip (dots when the
 * strip doesn't fit). Every photo's box is sized from the manifest w/h before anything loads (no layout
 * shift): the 200 px thumb shows blurred-up in that exact box, the 720 px image fades in over it once
 * decode()d; the neighbours are fetched + decoded ahead.
 *
 * Motion: one spring drives the track (in slides), another the open / close. Drag / swipe follows the
 * finger with rubber-banding at the ends and snaps by release velocity (momentum carries into the spring);
 * a downward drag dismisses. Reduced motion: no springs — photos crossfade, open / close is a short fade.
 *
 * A modal dialog: focus moves in (the X), Tab is trapped, Esc / X / a backdrop click close, ← → Home End
 * navigate, the filmstrip is one tab stop (roving), focus returns to the opener (closeTrip), and the tour's
 * scroll is locked while open and resumes exactly where it was.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { setScrollLocked } from "../journey";
import { closeTrip, tripAlt, tripLabel, tripStore, type Trip } from "../scene/globe/trips";
import { bandPos, createSpring, fitPhoto, snapTarget, tween, velocity, type Spring } from "./lightboxMotion";
import "./tripLightbox.css";

const url = (p: string) => `${import.meta.env.BASE_URL}${p}`;
const GAP = 28; // px between slides on the track
const STRIP_H = 48; // filmstrip thumb height (CSS keeps it in sync)
const STRIP_GAP = 6;
const STRIP_MIN = 44; // thumb buttons are at least a 44 px target
const REDUCE = "(prefers-reduced-motion: reduce)";

const subscribe = (f: () => void) => (tripStore.subs.add(f), () => void tripStore.subs.delete(f));
const useOpen = () => useSyncExternalStore(subscribe, () => tripStore.open);
const reduced = () => matchMedia(REDUCE).matches;

/** decoded full-size images (shared across opens: a reopened trip shows sharp at once) */
const decoded = new Set<string>();
const pending = new Map<string, Promise<void>>();
function decodeFull(src: string): Promise<void> {
  if (decoded.has(src)) return Promise.resolve();
  let p = pending.get(src);
  if (!p) {
    const img = new Image();
    img.decoding = "async";
    img.src = url(src);
    p = img
      .decode()
      .catch(() => (img.complete && img.naturalWidth ? undefined : Promise.reject(new Error("load"))))
      .then(() => void decoded.add(src))
      .finally(() => pending.delete(src));
    pending.set(src, p);
  }
  return p;
}

type Gesture = {
  id: number;
  x0: number;
  y0: number;
  from: number; // slide position when the drag started
  start: number; // the slide index when the drag started
  axis: "x" | "y" | null;
  samples: { t: number; x: number; y: number }[];
  stage: boolean; // started on the stage (drags allowed)
  close: boolean; // started on empty backdrop (a tap closes)
};

export default function TripLightboxView() {
  const open = useOpen();
  const [shown, setShown] = useState(-1); // the trip on screen (stays during the close animation)
  const [closing, setClosing] = useState(false);
  const [k, setK] = useState(0);
  const [stage, setStage] = useState({ W: 0, H: 0, pad: 0 });
  const [, bump] = useState(0); // re-render when a full image finishes decoding
  const [dots, setDots] = useState(false);

  const root = useRef<HTMLDivElement>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const slides = useRef<(HTMLDivElement | null)[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const kRef = useRef(0);
  const cell = useRef(0);
  const stripFocus = useRef(false);
  const openSpring = useRef<Spring | null>(null);
  const trackSpring = useRef<Spring | null>(null);
  const cancelTween = useRef<(() => void) | null>(null);
  const locked = useRef(false);

  const trip: Trip | null = shown >= 0 ? tripStore.trips[shown] ?? null : null;
  const n = trip?.photos.length ?? 0;
  kRef.current = k;

  // springs (created once): the track position in slides → transform; the open amount → --open on the root
  if (!trackSpring.current)
    trackSpring.current = createSpring((x) => {
      if (track.current) track.current.style.transform = `translate3d(${(-x * cell.current).toFixed(2)}px,0,0)`;
    });
  if (!openSpring.current)
    openSpring.current = createSpring((x) => root.current?.style.setProperty("--open", x.toFixed(4)), { stiffness: 260, damping: 30, rest: 0.002 });

  const setOpenAmount = useCallback((to: number, done?: () => void) => {
    cancelTween.current?.();
    cancelTween.current = null;
    const s = openSpring.current!;
    const cur = parseFloat(root.current?.style.getPropertyValue("--open") || "0") || 0;
    if (reduced()) {
      s.stop();
      cancelTween.current = tween(cur, to, 160, (x) => root.current?.style.setProperty("--open", x.toFixed(4)), done);
    } else {
      if (Math.abs(cur - s.value) > 0.01) s.set(cur); // e.g. after a dismiss-drag moved it by hand
      s.to(to, undefined, done);
    }
  }, []);

  // store → shown / closing
  useLayoutEffect(() => {
    if (open >= 0) {
      setShown(open);
      setClosing(false);
      setK(0);
    } else setClosing((c) => c || shown >= 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // open: lock the tour's scroll, focus the X, animate in; close: unlock, animate out, then unmount
  useLayoutEffect(() => {
    if (!trip) return;
    if (closing) {
      locked.current = false;
      setScrollLocked(false);
      setOpenAmount(0, () => {
        setShown(-1);
        setClosing(false);
      });
      return;
    }
    locked.current = true;
    setScrollLocked(true);
    trackSpring.current!.set(kRef.current);
    slides.current.forEach((el) => {
      const ph = el?.firstElementChild as HTMLElement | null;
      if (ph) ph.style.transform = ph.style.transition = "";
    });
    if (!root.current?.style.getPropertyValue("--open")) root.current?.style.setProperty("--open", "0");
    closeBtn.current?.focus({ preventScroll: true });
    setOpenAmount(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip, closing]);
  useEffect(
    () => () => {
      if (locked.current) setScrollLocked(false);
      trackSpring.current?.stop();
      openSpring.current?.stop();
      cancelTween.current?.();
    },
    [],
  );

  // stage size (and whether the filmstrip fits) — measured before paint, kept on resize / rotation
  useLayoutEffect(() => {
    const el = stageEl.current, r = root.current;
    if (!el || !r || !trip) return;
    const measure = () => {
      const narrow = r.clientWidth < 640;
      const pad = narrow ? 0 : 80; // room for the side arrows on wide screens; full-bleed on phones
      const W = el.clientWidth, H = el.clientHeight;
      cell.current = W + GAP;
      setStage((s) => (s.W === W && s.H === H && s.pad === pad ? s : { W, H, pad }));
      const need = trip.photos.reduce((a, p) => a + Math.max(STRIP_MIN, (STRIP_H * p.w) / p.h), 0) + STRIP_GAP * (trip.photos.length - 1);
      setDots(need > r.clientWidth - 32 || r.clientHeight < 520);
      trackSpring.current!.set(trackSpring.current!.target);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(r);
    return () => ro.disconnect();
  }, [trip]);

  // the current photo and its neighbours: full size fetched + decoded ahead (decode() before it's shown)
  useEffect(() => {
    if (!trip) return;
    let alive = true;
    for (const i of [k, k + 1, k - 1]) {
      const p = trip.photos[i];
      if (p && !decoded.has(p.src)) void decodeFull(p.src).then(() => alive && bump((x) => x + 1), () => {});
    }
    return () => void (alive = false);
  }, [trip, k]);

  // the active thumb scrolls into view (the strip only — never the page); roving focus follows ← →
  useEffect(() => {
    const s = strip.current;
    const b = root.current?.querySelector<HTMLElement>(`.tlb-foot [data-i="${k}"]`);
    if (s && b) {
      const left = b.offsetLeft - (s.clientWidth - b.offsetWidth) / 2;
      s.scrollTo({ left, behavior: reduced() ? "auto" : "smooth" });
    }
    if (stripFocus.current) {
      stripFocus.current = false;
      b?.focus({ preventScroll: true });
    }
  }, [k, dots]);

  const goTo = useCallback(
    (to: number, v?: number) => {
      const cur = kRef.current;
      const t = Math.max(0, Math.min(n - 1, to));
      const s = trackSpring.current!;
      const fromStrip = !!(document.activeElement as HTMLElement | null)?.closest?.(".tlb-strip, .tlb-dots");
      if (fromStrip) stripFocus.current = true;
      if (reduced()) {
        s.set(t);
        if (t !== cur) slides.current[t]?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
      } else if (t === cur && v === undefined && to !== cur) {
        s.to(t, Math.sign(to - cur) * 2.2); // at an end: a small bump, then settle
      } else s.to(t, v);
      if (t !== cur) setK(t);
    },
    [n],
  );

  // keys at the document (capture) while open: they work wherever focus is, and the tour never sees them
  useEffect(() => {
    if (!trip || closing) return;
    const onKey = (e: KeyboardEvent) => {
      const r = root.current;
      if (e.key === "Escape") closeTrip();
      else if (e.key === "ArrowRight") goTo(kRef.current + 1);
      else if (e.key === "ArrowLeft") goTo(kRef.current - 1);
      else if (e.key === "Home") goTo(0);
      else if (e.key === "End") goTo(n - 1);
      else if (e.key === "Tab" && r) {
        const f = [...r.querySelectorAll<HTMLElement>("button:not([disabled]):not([tabindex='-1'])")].filter((b) => b.offsetParent !== null);
        const i = f.indexOf(document.activeElement as HTMLElement);
        (e.shiftKey ? f[i <= 0 ? f.length - 1 : i - 1] : f[i < 0 || i === f.length - 1 ? 0 : i + 1])?.focus();
      } else if (!(e.key === "Enter" || e.key === " ") || !r?.contains(document.activeElement)) {
        if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", " "].includes(e.key)) e.preventDefault();
        e.stopPropagation();
        return;
      } else return; // Enter / Space on a dialog button: let it click
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [trip, closing, n, goTo]);

  // the page never scrolls under the dialog (wheel / trackpad), whatever the scroll owner
  useEffect(() => {
    const r = root.current;
    if (!r || !trip) return;
    // (the filmstrip keeps its own sideways scroll)
    const stop = (e: Event) => void (!(e.target as Element).closest?.(".tlb-strip") && e.preventDefault());
    r.addEventListener("wheel", stop, { passive: false });
    r.addEventListener("touchmove", stop, { passive: false });
    return () => {
      r.removeEventListener("wheel", stop);
      r.removeEventListener("touchmove", stop);
    };
  }, [trip]);

  if (!trip) return null;

  // ---- pointer: swipe (x), dismiss (y, downward), tap on the backdrop closes ----
  const onPointerDown = (e: React.PointerEvent) => {
    if (closing || (e.pointerType === "mouse" && e.button !== 0)) return;
    const t = e.target as HTMLElement;
    if (t.closest("button, .tlb-strip, .tlb-dots")) return;
    const onStage = !!stageEl.current?.contains(t);
    gesture.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      from: trackSpring.current!.value,
      start: kRef.current,
      axis: null,
      samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }],
      stage: onStage,
      close: !t.closest(".tlb-photo, .tlb-head h2, .tlb-count"),
    };
    root.current?.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    g.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (g.samples.length > 12) g.samples.shift();
    if (!g.axis && g.stage && Math.hypot(dx, dy) > 6) {
      g.axis = Math.abs(dx) >= Math.abs(dy) * 0.8 ? "x" : dy > 0 ? "y" : null;
      if (g.axis) root.current?.classList.add("dragging");
      if (g.axis === "x") trackSpring.current!.stop();
    }
    if (g.axis === "x") trackSpring.current!.set(bandPos(g.from - dx / cell.current, n));
    else if (g.axis === "y") {
      const y = Math.max(0, dy);
      const el = slides.current[kRef.current]?.firstElementChild as HTMLElement | null;
      const s = 1 - Math.min(0.12, y / 3000);
      if (el) el.style.transform = `translate3d(${(dx * 0.4).toFixed(1)}px,${y.toFixed(1)}px,0) scale(${s.toFixed(4)})`;
      root.current?.style.setProperty("--open", Math.max(0.25, 1 - y / 420).toFixed(4));
    }
  };
  const endGesture = (e: React.PointerEvent, cancelled = false) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    root.current?.classList.remove("dragging");
    const moved = Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 6;
    if (g.axis === "x") {
      const vx = velocity(g.samples.map((s) => ({ t: s.t, x: s.x }))); // px / ms
      const v = cancelled ? 0 : (-vx * 1000) / cell.current; // slides / s
      const pos = trackSpring.current!.value;
      const t = snapTarget(pos, v, g.start, n);
      const s = trackSpring.current!;
      if (reduced()) goTo(t);
      else {
        s.to(t, Math.max(-6, Math.min(6, v)));
        if (t !== kRef.current) setK(t);
      }
    } else if (g.axis === "y") {
      const el = slides.current[kRef.current]?.firstElementChild as HTMLElement | null;
      const vy = velocity(g.samples.map((s) => ({ t: s.t, x: s.y })));
      const dy = e.clientY - g.y0;
      if (!cancelled && (dy > 140 || (vy > 0.6 && dy > 30))) {
        if (el) {
          el.style.transition = reduced() ? "" : "transform 0.22s ease-in";
          el.style.transform = `translate3d(0,${Math.round(dy + 160)}px,0) scale(0.9)`;
        }
        closeTrip();
      } else {
        if (el) {
          el.style.transition = reduced() ? "" : "transform 0.35s cubic-bezier(0.2, 0.9, 0.25, 1.1)";
          el.style.transform = "";
        }
        setOpenAmount(1);
      }
    } else if (!moved && !cancelled && g.close) closeTrip();
  };

  const labelId = `tlb-label-${trip.id}`;
  const { W, H, pad } = stage;
  const atStart = k === 0, atEnd = k === n - 1;

  // portalled to <body>: above the stage's stacking context and the portfolio top bar
  return createPortal(
    <div
      ref={root}
      className={`tlb${closing ? " closing" : ""}${dots ? " compact-nav" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelId}
      aria-hidden={closing || undefined}
      data-testid="trip-lightbox"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endGesture(e)}
      onPointerCancel={(e) => endGesture(e, true)}
    >
      <div className="tlb-backdrop" aria-hidden="true" />
      <header className="tlb-head">
        <div className="tlb-title">
          <h2 id={labelId}>{tripLabel(trip)}</h2>
          <span className="tlb-count" aria-live="polite" aria-atomic="true">
            <span aria-hidden="true">{`${k + 1} / ${n}`}</span>
            <span className="tlb-sr">{`Photo ${k + 1} of ${n}`}</span>
          </span>
        </div>
        <button type="button" className="tlb-close" ref={closeBtn} onClick={() => closeTrip()} aria-label="Close photos">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <div className="tlb-stage" ref={stageEl}>
        <div className="tlb-track" ref={track}>
          {trip.photos.map((p, i) => {
            const box = fitPhoto(p.w, p.h, Math.max(0, W - 2 * pad), Math.max(0, H - (pad ? 16 : 0)));
            const near = Math.abs(i - k) <= 2;
            const full = Math.abs(i - k) <= 1 && decoded.has(p.src);
            return (
              <div
                key={p.src}
                className="tlb-slide"
                ref={(el) => void (slides.current[i] = el)}
                style={{ left: `${i * (W + GAP)}px`, width: `${W}px` }}
                aria-hidden={i !== k}
              >
                <div className={`tlb-photo${full ? " sharp" : ""}`} style={{ width: box.w, height: box.h }} data-i={i}>
                  {near && <img className="tlb-thumb" src={url(p.thumb)} alt="" width={p.w} height={p.h} draggable={false} decoding="async" />}
                  {full && (
                    <img
                      className="tlb-full"
                      src={url(p.src)}
                      alt={i === k ? tripAlt(trip) : ""}
                      width={p.w}
                      height={p.h}
                      draggable={false}
                      onLoad={(e) => e.currentTarget.classList.add("on")}
                      ref={(el) => void (el?.complete && el.naturalWidth && el.classList.add("on"))}
                    />
                  )}
                  {/* until the sharp image is in, the thumb carries the alt text */}
                  {!full && i === k && <span className="tlb-sr" role="img" aria-label={tripAlt(trip)} />}
                  {/* photo attribution (manifest credit / href; required for CC-BY, courteous for CC0 / public domain) */}
                  {i === k && p.credit && (
                    <p className="tlb-credit">{p.href ? <a href={p.href} target="_blank" rel="noopener noreferrer">{p.credit}</a> : p.credit}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {n > 1 && (
          <>
            <button type="button" className="tlb-arrow prev" onClick={() => goTo(k - 1)} aria-label="Previous photo" aria-disabled={atStart || undefined}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
            <button type="button" className="tlb-arrow next" onClick={() => goTo(k + 1)} aria-label="Next photo" aria-disabled={atEnd || undefined}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </>
        )}
      </div>

      {n > 1 && (
        <footer className="tlb-foot">
          {dots ? (
            <div className="tlb-dots" role="group" aria-label="Photos">
              {trip.photos.map((p, i) => (
                <button
                  key={p.src}
                  type="button"
                  data-i={i}
                  tabIndex={i === k ? 0 : -1}
                  aria-label={`Photo ${i + 1} of ${n}`}
                  aria-current={i === k || undefined}
                  onClick={() => goTo(i)}
                >
                  <span />
                </button>
              ))}
            </div>
          ) : (
            <div className="tlb-strip" ref={strip} role="group" aria-label="Photos">
              {trip.photos.map((p, i) => (
                <button
                  key={p.src}
                  type="button"
                  data-i={i}
                  tabIndex={i === k ? 0 : -1}
                  aria-label={`Photo ${i + 1} of ${n}`}
                  aria-current={i === k || undefined}
                  onClick={() => goTo(i)}
                >
                  <img src={url(p.thumb)} alt="" width={Math.round((STRIP_H * p.w) / p.h)} height={STRIP_H} draggable={false} decoding="async" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </footer>
      )}
    </div>,
    document.body,
  );
}
