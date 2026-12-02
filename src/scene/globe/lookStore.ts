/** Globe look. ARCS is the locked default (the client, Nov 24) — since nov26e #88 its surface without arcs / pins; `?globe=pins|sketch|particles` are dev-only references. */
import { useSyncExternalStore } from "react";

export const GLOBE_LOOKS = ["arcs", "pins", "sketch", "particles"] as const;
export type GlobeLook = (typeof GLOBE_LOOKS)[number];

/**
 * The pins / sketch / particles studies (and the on-page switcher) are DEV-ONLY since round nov26e #88:
 * production builds always draw the arcs-look surface (lit trip countries, no arcs / pins), and
 * `?globe=` is ignored there. `import.meta.env.DEV` is a build-time constant, so the studies compile out.
 */
export const DEV_LOOKS = import.meta.env.DEV;
export const GLOBE_LOOK_REVIEW = DEV_LOOKS;

const fromUrl = (): GlobeLook => {
  if (!DEV_LOOKS) return "arcs";
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("globe") : null;
  return (GLOBE_LOOKS as readonly string[]).includes(q ?? "") ? (q as GlobeLook) : "arcs";
};

let current: GlobeLook = fromUrl();
const subs = new Set<() => void>();

export function getGlobeLook() {
  return current;
}
export function setGlobeLook(l: GlobeLook) {
  if (l === current) return;
  current = l;
  const u = new URL(location.href);
  u.searchParams.set("globe", l);
  history.replaceState(null, "", u);
  subs.forEach((f) => f());
}
export function useGlobeLook(): GlobeLook {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => current,
  );
}
