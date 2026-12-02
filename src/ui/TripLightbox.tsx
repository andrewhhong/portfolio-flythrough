/**
 * Trip photo lightbox — the entry-chunk stub (#91). The real dialog (TripLightboxView: layout, springs,
 * gestures, filmstrip, its CSS) is its own small lazy chunk: fetched at idle once the trip controls exist,
 * or on the first open, so none of it is on the critical path. Once loaded it stays mounted (it renders
 * nothing while closed) so the close animation can play out.
 */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { tripStore } from "../scene/globe/trips";

const load = () => import("./TripLightboxView");
const View = lazy(load);

const subscribe = (f: () => void) => (tripStore.subs.add(f), () => void tripStore.subs.delete(f));

export function TripLightbox() {
  const open = useSyncExternalStore(subscribe, () => tripStore.open);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (open >= 0) setMounted(true);
  }, [open]);
  // warm the chunk when the page is idle (a few seconds in), so the first open is instant
  useEffect(() => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const t = setTimeout(() => (ric ? ric(() => void load(), { timeout: 4000 }) : void load()), 4000);
    return () => clearTimeout(t);
  }, []);
  if (!mounted && open < 0) return null;
  return (
    <Suspense fallback={null}>
      <View />
    </Suspense>
  );
}
