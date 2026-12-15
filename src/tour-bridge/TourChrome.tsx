/**
 * The portfolio chrome on `/` (#87): the skip link (FIRST in the DOM = first tab stop) and the top bar,
 * in every mode (live flight, prerendered fallback, reduced-motion static story). Both sit above the
 * first-load screen so a visitor can leave the tour while it loads. No three.js here: this lives in
 * the entry chunk, the 3D flight stays lazy.
 */
import { useEffect } from "react";
import "@portfolio/ui/tokens.css";
import { SkipToSite, TopBar } from "@portfolio/ui";
import { journey, timeline } from "../journey";
import { fromPathU } from "../story/direction";
import { initResumeSaver, tourStart } from "./boot";
import { nearestBeat } from "./start";
import { PORTFOLIO_HREF, SITE_NAME, SITE_NAV } from "./nav";
import { SHELL_PAGES } from "../flags";

export type TourMode = "live" | "fallback" | "static";

export function TourChrome({ mode }: { mode: TourMode }) {
  useEffect(() => {
    document.documentElement.classList.add("has-topbar");
    return () => document.documentElement.classList.remove("has-topbar");
  }, []);
  useEffect(() => (mode === "static" ? undefined : initResumeSaver()), [mode]);
  useEffect(() => {
    if (mode === "static") scrollStaticStoryToStart();
  }, [mode]);
  return (
    <>
      {SHELL_PAGES && <SkipToSite href={PORTFOLIO_HREF} />}
      <TopBar name={SITE_NAME} links={SITE_NAV} current="home" tone="hud" />
      {/* the page heading for screen readers in every mode (the loader's name goes when it does) */}
      <h1 className="sr-only">{SITE_NAME}</h1>
    </>
  );
}

/** Reduced motion: the story is a document, so a deep link / resume scrolls to the matching beat. */
function scrollStaticStoryToStart() {
  const s = tourStart();
  if (s.source === "top") return;
  const beats = [...document.querySelectorAll<HTMLElement>(".static-beat[data-beat]")];
  if (!beats.length) return;
  const listed = new Set(beats.map((el) => el.dataset.beat!));
  // the anchor's beat if the static story shows it, else the listed beat whose hold is nearest
  const index = new Map(timeline.beats.map((b, i) => [b.id, i]));
  const shown = timeline.beats.filter((b) => listed.has(b.id));
  const holdP = (id: string) => fromPathU(timeline.holdMid(index.get(id)!), journey.direction);
  const id = s.source === "anchor" && listed.has(s.beat) ? s.beat : nearestBeat(s.p, shown, (i) => holdP(shown[i].id));
  const el = beats.find((e) => e.dataset.beat === id);
  el?.scrollIntoView({ block: "start" });
}
