/**
 * Reduced-motion presentation: the same story in normal document flow. Stills
 * are frames of the prerendered flight (same asset as the fallback), and the
 * whole recording is offered as a USER-CONTROLLED player — never autoplayed or
 * looped (brief: reduced motion = still or user-controlled playback).
 */
import { journey, timeline } from "../journey";
import { visibleInfo } from "../story/info";
import { momentsFor } from "../story/moments";
import { FALLBACK } from "./FallbackFlight";
import { StaticMoments } from "./GlobeUI";
import { StaticInfo } from "./InfoLayer";
import { CaptionText } from "./Overlay";

/** Beats worth a still: role captions, CV info, or globe moments. */
function staticBeats() {
  const info = new Set(visibleInfo().map((i) => i.beat));
  const list = timeline.beats.filter((b) => b.caption || info.has(b.id) || (b.locale === "globe" && momentsFor(b.id).length));
  return journey.direction === "rewind" ? list : [...list].reverse();
}

/** The build has a prerendered flight (public/fallback/; inlined by vite.config.ts fallbackPresence()). Without one,
 *  the static story is text + cards only: no player, no per-beat stills. */
const HAS_VIDEO: boolean = __HAS_FALLBACK__;

export function StaticStory() {
  const items = staticBeats();
  return (
    <main className="static-story">
      {HAS_VIDEO && <figure className="static-player">
        {/* preload="none" + no autoplay: nothing moves until the reader presses play */}
        <video controls preload="none" playsInline muted poster={FALLBACK.poster}>
          <source src={FALLBACK.webm} type='video/webm; codecs="vp9"' />
          <source src={FALLBACK.mp4} type="video/mp4" />
        </video>
        <figcaption>The full flight, as a video you control.</figcaption>
      </figure>}
      <ol>
        {items.map((beat) => (
          <li key={beat.id} className="static-beat" data-beat={beat.id}>
            {HAS_VIDEO && <img src={FALLBACK.still(beat.id)} alt="" width={1280} height={800} loading="lazy" />}
            {beat.caption && (
              <div className="static-caption">
                <CaptionText beat={beat} />
              </div>
            )}
            <StaticInfo beat={beat.id} />
            <StaticMoments beat={beat.id} />
          </li>
        ))}
      </ol>
    </main>
  );
}
