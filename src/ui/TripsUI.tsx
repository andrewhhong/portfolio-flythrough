/**
 * Vacation-trip controls (round nov26e #88). Over the live globe: one real <button> per trip, kept at
 * its country's projected position while the globe shows and the country faces the camera (TripLayer
 * fills tripStore.screen each frame) — keyboard focusable in trip order with a visible focus ring, a
 * 44 px touch target on coarse pointers, accessible name "Open photos: Country · 2019"; focus / hover
 * lights the country's glow. On fine pointers the globe itself takes hover / click (TripLayer), so the
 * buttons don't block the grab-and-spin. Fallback video: <TripsRow> — the same trips as a row of
 * buttons during the globe segments. Both open <TripLightbox>.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { journey, timeline } from "../journey";
import { loadTrips, openTrip, tripLabel, tripStore, type Trip } from "../scene/globe/trips";
import { TripLightbox } from "./TripLightbox";
import "./trips.css";

const useTrips = () =>
  useSyncExternalStore(
    (f) => (tripStore.subs.add(f), () => void tripStore.subs.delete(f)),
    () => tripStore.trips,
  );
const useHover = () =>
  useSyncExternalStore(
    (f) => (tripStore.subs.add(f), () => void tripStore.subs.delete(f)),
    () => tripStore.hover,
  );

export function TripsUI() {
  const trips = useTrips();
  const hover = useHover();
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      tripStore.screen.forEach((s, i) => {
        const b = btns.current[i];
        if (!b) return;
        const on = s.vis; // kept while the lightbox is open: focus returns to it on close
        if (b.classList.contains("vis") !== on) b.classList.toggle("vis", on);
        if (on) b.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
        else if (document.activeElement === b) b.blur();
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const focus = (i: number) => {
    tripStore.focus = i;
    tripStore.emit();
  };
  return (
    <>
      <div className="trip-controls" role="group" aria-label="Trips">
        {trips.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => void (btns.current[i] = el)}
            type="button"
            className={`trip-btn${hover === i ? " hover" : ""}`}
            data-trip={i}
            aria-label={`Open photos: ${tripLabel(t)}`}
            onFocus={() => focus(i)}
            onBlur={() => focus(-1)}
            onPointerDown={(e) => void (down.current = { x: e.clientX, y: e.clientY, t: performance.now() })}
            onClick={(e) => {
              // keyboard (detail 0) always; a tap only if it didn't travel / linger (it's not a drag)
              const d = down.current;
              down.current = null;
              if (e.detail !== 0 && d && (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 300)) return;
              openTrip(i, e.currentTarget);
            }}
          >
            <span className="trip-tag" aria-hidden="true">
              {tripLabel(t)}
            </span>
          </button>
        ))}
      </div>
      <TripLightbox />
    </>
  );
}

/** Fallback (prerendered video, no live globe): the trips as a row of buttons while a globe segment plays. */
export function TripsRow() {
  const [trips, setTrips] = useState<Trip[]>([]);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void loadTrips().then((t) => {
      if (!alive) return;
      tripStore.trips = t;
      setTrips(t);
      tripStore.emit();
    });
    const fn = (s: typeof journey.sample) => {
      const on = timeline.beats[s.beat]?.locale === "globe" && s.span === "hold";
      const el = row.current;
      if (el && el.classList.contains("on") !== on) {
        el.classList.toggle("on", on);
        if (!on && el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      }
    };
    journey.listeners.add(fn);
    return () => {
      alive = false;
      journey.listeners.delete(fn);
    };
  }, []);
  if (!trips.length) return null;
  return (
    <>
      <div className="trips-row" ref={row} role="group" aria-label="Trips">
        <p className="kicker" aria-hidden="true">
          Trips
        </p>
        {trips.map((t, i) => (
          <button key={t.id} type="button" data-trip={i} aria-label={`Open photos: ${tripLabel(t)}`} onClick={(e) => openTrip(i, e.currentTarget)}>
            {tripLabel(t)}
          </button>
        ))}
      </div>
      <TripLightbox />
    </>
  );
}
