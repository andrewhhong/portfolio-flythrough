/**
 * The world: one locale group per place (all at the origin = top of the desk
 * globe; only the active one renders, see LocaleGate), the desk globe itself,
 * and the opt-in Google tiles spike.
 */
import { startTransition, useEffect, useRef, useState } from "react";
import { isReady, isScopeReady, journey } from "../journey";
import { load, markCritical, markLocaleReady, placeFiles, type Place } from "../loadProgress";
import { startPrefetch } from "../prefetch";
import { PACK } from "../pack/active";
import { AfterGlobe, Locales } from "../pack/scenes";
import type { LocaleId } from "../story/types";
import { whenIdle } from "./idle";
import { DeskGlobe } from "./globe/DeskGlobe";
import { whenSettled } from "./Precompile";

/**
 * Load order (round nov26a). The opening locale (NYC) is the critical path; the loader hands over as soon
 * as it is built and linked (loadProgress.markCritical). The rest of the flight then loads in FLIGHT
 * ORDER in idle time, one locale at a time (the college town → Boston + the train + the school region → Lake Michigan
 * / the hometown), so the next place is always the one that's furthest along; journey.gateP holds the
 * scroll softly before a locale that isn't ready yet. Deep links (?p=), captures and pinned shots mount
 * everything immediately.
 * nov29 #94: the DOWNLOADS no longer wait for that: right after the hand-off every later place's data files
 * stream in, in flight order (src/prefetch.ts), while the mounts / builds / compiles still go one locale at a
 * time; each place's readiness counts only its own loads (journey.ts LoadScope); Boston and the hometown are
 * split in two gated places (SECOND), so their second half streams in while the reader is in the first.
 */
const ORDER: LocaleId[] = PACK.config.loading.order.map((o) => o.place);
/** each locale's second half, if split (loadProgress.ts Place): the client's pack, the train + the school region, the flight west */
const SECOND: (Place | null)[] = PACK.config.loading.order.map((o) => o.second ?? null);
function useLoadSequence() {
  // decided ONCE at mount (bugs.md #84): re-evaluating it on every render flipped it to true as soon as the reader
  // scrolled past 0.3 — the running sequence was cancelled and the later places were marked ready without ever
  // being mounted (black / empty scenes, and with the settle deadlock a hold that never cleared)
  const [eager] = useState(() => journey.shotP != null || journey.capture || journey.p > 0.3);
  const [stage, setStage] = useState(eager ? ORDER.length : 0); // number of later locales mounted
  // the stage that has COMMITTED (a transition renders in slices; the locale's loads register on commit)
  const committed = useRef(stage);
  useEffect(() => void (committed.current = stage), [stage]);
  load.eager = eager;
  load.gating = true;
  useEffect(() => {
    let alive = true;
    // `id`: a later place waits only for its own loads (+ the shared ones), not another place's (nov29 #94)
    const settled = async (id?: Place) => {
      const ready = id ? () => isScopeReady(id) : isReady;
      // a mount's loads register on its first effects: wait for them to start, then to drain
      await new Promise((r) => setTimeout(r, 200));
      // bugs.md #84: never wait forever (a stuck load must not hold the whole sequence)
      const t0 = performance.now();
      while (alive && !ready() && performance.now() - t0 < 40000) await new Promise((r) => setTimeout(r, 120));
    };
    void (async () => {
      await settled();
      if (!alive) return;
      if (eager) {
        markCritical();
        ORDER.forEach(markLocaleReady);
        SECOND.forEach((s) => s && markLocaleReady(s));
        startPrefetch([]); // nothing to queue: everything mounts now (the NYC extras then load at once)
        return;
      }
      markCritical();
      // fetch early, build late (nov29 #94): every later place's files start downloading now, in flight
      // order, while each place still mounts / builds / compiles one at a time below
      void placeFiles().then(startPrefetch);
      for (let i = 0; i < ORDER.length && alive; i++) {
        await whenIdle(400); // prefetch the next place promptly (bugs.md #84: the hold should rarely show)
        // mounting a locale runs its main-thread setup in one React commit (placement, ground / life
        // geometry: 100-250 ms in the entry gate, nov26e #80): prefer a moment the camera is at rest (a reader
        // pausing, or the camera parked at a load gate), but only briefly: a prompt prefetch matters more (#84)
        await whenSettled(4000);
        if (!alive) return;
        startTransition(() => setStage(i + 1)); // time-sliced render: the mount yields to frames (nov26e #80)
        while (alive && committed.current < i + 1) await new Promise((r) => setTimeout(r, 30));
        await settled(ORDER[i]);
        if (alive) markLocaleReady(ORDER[i]);
        // a split locale's second half (its loads scoped to it) mounted with the first but is gated only in
        // front of its own beats: the first half's gate opens as soon as that half is in (nov29 #94)
        const second = SECOND[i];
        if (!second) continue;
        await settled(second);
        if (alive) markLocaleReady(second);
      }
    })();
    return () => {
      alive = false;
    };
  }, [eager]);
  return stage;
}

export function World() {
  const stage = useLoadSequence();
  return (
    <>
      {/* the active pack's locales (src/pack/scenes.tsx), each in its <LocaleGate>; `stage` = later locales mounted */}
      <Locales stage={stage} />
      <DeskGlobe />
      <AfterGlobe />
    </>
  );
}
