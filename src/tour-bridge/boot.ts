/**
 * Tour-bridge boot (#87): runs in main.tsx BEFORE the first render.
 *
 *  - `?at=<anchor>` / `?resume=1` → journey.startP + journey.p, so World.tsx (which decides eager vs
 *    staged loading ONCE at mount, bugs.md #84) sees the deep-linked progress and, past 0.3, mounts the
 *    whole flight behind the loader; initScroll then lands the page there. The prerendered fallback
 *    uses the same initScroll, and its video time is a linear function of progress, so it seeks to the
 *    matching frame on its own.
 *  - the reader's progress is saved to sessionStorage["tour:p"] (throttled, and on pagehide), which
 *    `/?resume=1` (the shell's "Take the tour") restores.
 */
import { journey, timeline } from "../journey";
import { RESUME_KEY, resolveStart, type StartPoint } from "./start";

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

let start: StartPoint = { source: "top", p: 0 };

/** The start point resolved at boot (static story uses it to scroll to the matching beat). */
export const tourStart = () => start;

export function applyTourStart(search: string = location.search): StartPoint {
  if (journey.capture || journey.shotP != null) return start; // recordings / pinned shots own the camera
  start = resolveStart(search, timeline, journey.direction, session());
  if (start.source !== "top") {
    journey.startP = start.p;
    journey.p = journey.rawP = journey.targetP = start.p;
  }
  (window as unknown as { __tourStart?: StartPoint }).__tourStart = start; // diagnostics / e2e
  return start;
}

const SAVE_EVERY_MS = 800;

/** Save the scroll progress for `?resume=1`. Live flight + fallback only (the static story has no progress). */
export function initResumeSaver(): () => void {
  if (journey.capture || journey.shotP != null) return () => {};
  // only the tour at `/` owns the saved place (a host's SPA fallback can serve this bundle elsewhere)
  if (!/^\/(index\.html)?$/.test(location.pathname)) return () => {};
  const store = session();
  if (!store) return () => {};
  let last = -1;
  const save = () => {
    const p = journey.rawP;
    if (!Number.isFinite(p) || Math.abs(p - last) < 5e-4) return;
    try {
      store.setItem(RESUME_KEY, p.toFixed(5));
      last = p;
    } catch {
      /* quota / blocked: resume is best-effort */
    }
  };
  const id = window.setInterval(save, SAVE_EVERY_MS);
  const onHide = () => save();
  const onVis = () => document.visibilityState === "hidden" && save();
  window.addEventListener("pagehide", onHide);
  document.addEventListener("visibilitychange", onVis);
  return () => {
    clearInterval(id);
    window.removeEventListener("pagehide", onHide);
    document.removeEventListener("visibilitychange", onVis);
  };
}
