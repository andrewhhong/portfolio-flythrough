/**
 * Globe-beat UI: (1) an accessible legend of the life moments (same data array
 * as the scene), and (2) the M3b look switcher for the client's review.
 */
import { useEffect, useRef, useState } from "react";
import { journey, timeline } from "../journey";
import { GLOBE_LOOK_REVIEW, GLOBE_LOOKS, setGlobeLook, useGlobeLook } from "../scene/globe/lookStore";
import { momentState } from "../story/globe";
import { momentsFor, type LifeMoment } from "../story/moments";
import { TripsUI } from "./TripsUI";
import { TripLightbox } from "./TripLightbox";
import { loadTrips, openTrip, tripLabel, tripStore, type Trip } from "../scene/globe/trips";

/** The "Elsewhere" place list over the globe. Off (the client, Nov 25: only the role / school captions on screen). */
const SHOW_MOMENT_LEGEND = false;

const label = (m: LifeMoment) => (m.toPlace ? m.caption ?? `${m.place} ↔ ${m.toPlace}` : m.place);

export function GlobeUI() {
  const look = useGlobeLook();
  const root = useRef<HTMLDivElement>(null);
  const [beat, setBeat] = useState<string | null>(null);
  useEffect(() => {
    let last: string | null = null;
    const fn = (s: typeof journey.sample) => {
      const m = momentState(timeline, s, journey.direction);
      if (root.current) {
        root.current.style.opacity = m.vis.toFixed(3);
        root.current.style.visibility = m.vis > 0.02 ? "visible" : "hidden";
      }
      if (m.beat !== last && m.vis > 0.02) {
        last = m.beat;
        setBeat(m.beat);
      }
    };
    journey.listeners.add(fn);
    return () => void journey.listeners.delete(fn);
  }, []);
  const moments = beat ? momentsFor(beat) : [];
  return (
    <>
    <TripsUI />
    <div ref={root} className="globe-ui" style={{ opacity: 0, visibility: "hidden" }}>
      {SHOW_MOMENT_LEGEND && (
      <section className="moments-legend" aria-label="Life moments">
        <p className="kicker">Elsewhere</p>
        <ul>
          {moments.map((m) => (
            <li key={m.id} className={m.type}>
              {label(m)}
            </li>
          ))}
        </ul>
      </section>
      )}
      {GLOBE_LOOK_REVIEW && (
        <div className="look-switcher" role="group" aria-label="Globe look (review)">
          {GLOBE_LOOKS.map((l) => (
            <button key={l} aria-pressed={l === look} onClick={() => setGlobeLook(l)}>
              {l}
            </button>
          ))}
        </div>
      )}
    </div>
    </>
  );
}

/**
 * Reduced-motion / no-WebGL: the vacation trips (#88; replaces the old life-moment list, PM Nov 26) as a plain
 * list of buttons that open the same photo lightbox. Shown once, at the first globe beat.
 */
export function StaticMoments({ beat }: { beat: string }) {
  const first = timeline.beats.find((b) => b.locale === "globe");
  const [trips, setTrips] = useState<Trip[]>([]);
  const isFirst = first?.id === beat;
  useEffect(() => {
    if (!isFirst) return;
    let alive = true;
    void loadTrips().then((t) => {
      if (!alive) return;
      tripStore.trips = t;
      setTrips(t);
      tripStore.emit();
    });
    return () => {
      alive = false;
    };
  }, [isFirst]);
  if (!isFirst || !trips.length) return null;
  return (
    <>
      <ul className="static-moments static-trips" aria-label="Trips">
        {trips.map((t, i) => (
          <li key={t.id}>
            <button type="button" aria-label={`Open photos: ${tripLabel(t)}`} onClick={(e) => openTrip(i, e.currentTarget)}>
              {tripLabel(t)}
            </button>
          </li>
        ))}
      </ul>
      <TripLightbox />
    </>
  );
}
