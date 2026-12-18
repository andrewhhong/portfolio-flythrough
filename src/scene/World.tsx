/**
 * The world: one locale group per place (all at the origin = top of the desk
 * globe; only the active one renders, see LocaleGate), the desk globe itself,
 * and the opt-in Google tiles spike.
 */
import { startTransition, useEffect, useRef, useState } from "react";
import { isReady, isScopeReady, journey, placeSpan } from "../journey";
import { load, markCritical, markLocaleReady, placeFiles, type Place } from "../loadProgress";
import { batch, nearest, placeDistance, setPlaceInfo, startPrefetch } from "../prefetch";
import { PACK } from "../pack/active";
import { AfterGlobe, Locales, PLACE_CHUNKS } from "../pack/scenes";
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

// the scheduler measures from where the reader is HEADING (rawP): a jump re-prioritises at once (journey.ts placeSpan)
setPlaceInfo({ span: placeSpan, loading: (p) => !load.localeReady.has(p), readerP: () => journey.rawP });

/**
 * Mount order by PRIORITY (the client's addendum, Dec 14): the next place to mount is the one nearest ahead of where
 * the reader is heading (prefetch.ts placeDistance), not simply the next in flight order: a fast scroller or a
 * jump to the end gets the place they're about to see first. Every mounted place gets its own readiness watcher
 * (marks it, then its second half, ready); the sequence moves on as soon as the place is ready OR the reader is
 * now heading somewhere else that isn't mounted (it then mounts that one too, while the first keeps loading).
 */
function useLoadSequence() {
  // decided ONCE at mount (bugs.md #84): re-evaluating it on every render flipped it to true as soon as the reader
  // scrolled past 0.3 — the running sequence was cancelled and the later places were marked ready without ever
  // being mounted (black / empty scenes, and with the settle deadlock a hold that never cleared)
  const [eager] = useState(() => journey.shotP != null || journey.capture || journey.p > 0.3);
  const [mounted, setMounted] = useState<ReadonlySet<LocaleId>>(() => new Set(eager ? ORDER : []));
  // what has COMMITTED (a transition renders in slices; the locale's loads register on commit)
  const committed = useRef(mounted);
  useEffect(() => void (committed.current = mounted), [mounted]);
  load.eager = eager;
  load.gating = true;
  useEffect(() => {
    let alive = true;
    // `id`: a later place waits only for its own loads (+ the shared ones), not another place's (nov29 #94)
    const settled = async (id?: Place, until?: () => boolean) => {
      const ready = id ? () => isScopeReady(id) : isReady;
      // a mount's loads register on its first effects: wait for them to start, then to drain
      await new Promise((r) => setTimeout(r, 200));
      // bugs.md #84: never wait forever (a stuck load must not hold the whole sequence)
      const t0 = performance.now();
      while (alive && !ready() && !until?.() && performance.now() - t0 < 40000) await new Promise((r) => setTimeout(r, 120));
    };
    const watch = async (i: number) => {
      await settled(ORDER[i]);
      if (!alive) return;
      markLocaleReady(ORDER[i]);
      // a split locale's second half (its loads scoped to it) mounted with the first but is gated only in
      // front of its own beats: the first half's gate opens as soon as that half is in (nov29 #94)
      const second = SECOND[i];
      if (!second) return;
      await settled(second);
      if (alive) markLocaleReady(second);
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
      // fetch early, build late (nov29 #94): every later place's files are scheduled now, by priority
      void placeFiles().then((files) => {
        startPrefetch(files);
        // ...and every later place's scene code (its own chunk), at the same priorities
        batch(() => PLACE_CHUNKS.forEach((f) => void f()));
      });
      const done = new Set<LocaleId>();
      while (alive && done.size < ORDER.length) {
        const next = nearest(ORDER.filter((id) => !done.has(id)))!;
        const urgent = placeDistance(next) < 0.03; // the reader is (nearly) there: no waiting for a quiet moment
        if (!urgent) {
          await whenIdle(400); // prefetch the next place promptly (bugs.md #84: the hold should rarely show)
          // mounting a locale runs its main-thread setup in one React commit (placement, ground / life
          // geometry: 100-250 ms in the entry gate, nov26e #80): prefer a moment the camera is at rest (a reader
          // pausing, or the camera parked at a load gate), but only briefly: a prompt prefetch matters more (#84)
          // round 8: 0.8 s at most (was 4 s: a reader scrolling on never lets the camera rest, so each place mounted
          // 4 s later than it could, and its gate held the camera instead; the trace shows no mount frame over 50 ms)
          await whenSettled(800);
        }
        if (!alive) return;
        // the reader may have moved while we waited: take whichever place is nearest now
        const id = nearest(ORDER.filter((x) => !done.has(x)))!;
        done.add(id);
        startTransition(() => setMounted((m) => new Set([...m, id]))); // time-sliced render: the mount yields to frames (nov26e #80)
        while (alive && !committed.current.has(id)) await new Promise((r) => setTimeout(r, 30));
        performance.mark(`locale-mount:${id}`); // hitch / hold traces (scripts/qa/hitch-trace.mjs)
        const i = ORDER.indexOf(id);
        const ready = watch(i);
        // move on when this place is in, or as soon as the reader heads into a place that isn't mounted yet
        await Promise.race([ready, settled(id, () => ORDER.some((x) => !done.has(x) && placeDistance(x) < 0.03))]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [eager]);
  return mounted;
}

export function World() {
  const mounted = useLoadSequence();
  return (
    <>
      {/* the active pack's locales (src/pack/scenes.tsx), each in its <LocaleGate>; `mounted` = later locales mounted
          (by priority, so not necessarily a prefix of the flight order); `stage` = how many */}
      <Locales stage={mounted.size} mounted={mounted} />
      <DeskGlobe />
      <AfterGlobe />
    </>
  );
}
