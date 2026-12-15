/**
 * Input for drag-to-look (scene/dragLook.ts) on the live 3D path, plus a one-time hint.
 *  - mouse / trackpad: click-drag on the scene turns the view first-person (grab semantics: the scene
 *    follows the hand; the camera stays on the path); a trackpad pinch (ctrl + wheel) narrows the lens
 *    a little. Plain wheel / trackpad scrolling is never touched, so dragging can't hijack the story.
 *  - over the desk globe the drag grabs and spins the globe instead (scene/globe/globeSpin.ts),
 *    with inertia; it eases back to the scripted orientation on scroll / idle.
 *  - touch (tablets on the 3D path): `touch-action: pan-y` leaves vertical swipes to the page scroll;
 *    horizontal swipes turn the view (or spin the globe).
 *  - off for prefers-reduced-motion, captures and pinned (?p=) shots.
 */
import { useEffect, useState, type RefObject } from "react";
import { journey } from "../journey";
import { load } from "../loadProgress";
import { dragLook } from "../scene/dragLook";
import { atGlobe, globeSpin } from "../scene/globe/globeSpin";

const K = 0.004; // rad per CSS pixel: ~125 px reaches the ±29° yaw limit
const HINT_KEY = "dragLookHintSeen";
const NO_DRAG = "a, button, input, select, textarea, label, [role='button'], .info-card, .globe-ui button";

const store = {
  get: () => {
    try {
      return localStorage.getItem(HINT_KEY) === "1";
    } catch {
      return false;
    }
  },
  set: () => {
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* private mode: the hint may show again next visit */
    }
  },
};

export function DragLook({ stage }: { stage: RefObject<HTMLDivElement | null> }) {
  const [hint, setHint] = useState<"hidden" | "shown" | "gone">("hidden");

  useEffect(() => {
    const el = stage.current;
    if (!el || journey.capture || journey.shotP != null) return;
    const rm = matchMedia("(prefers-reduced-motion: reduce)");
    // the grab cursor shows only where a drag does something (not over the locked the far city → the hometown
    // flight, scene/dragLook.ts dragLockedAt)
    const cursor = () => el.classList.toggle("drag-look", dragLook.enabled && !dragLook.locked);
    const apply = () => {
      dragLook.enabled = !rm.matches;
      globeSpin.enabled = !rm.matches;
      cursor();
    };
    apply();
    rm.addEventListener("change", apply);

    let id: number | null = null, lx = 0, ly = 0, touch = false, spin = false;
    // a lock arriving mid-gesture ends the gesture (the offset then eases back in stepDragLook)
    const offLock = dragLook.onLock((locked) => {
      cursor();
      if (locked && id !== null && !spin) {
        el.releasePointerCapture?.(id);
        id = null;
        el.classList.remove("dragging");
      }
    });
    const down = (e: PointerEvent) => {
      if (!dragLook.enabled || dragLook.locked || id !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
      if ((e.target as Element | null)?.closest?.(NO_DRAG)) return;
      id = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
      touch = e.pointerType === "touch";
      spin = atGlobe(); // decided per gesture: over the globe the drag spins the ball
      if (spin) {
        globeSpin.dragging = true;
        globeSpin.omega.set(0, 0, 0); // grabbing stops a coasting globe
        globeSpin.hist.length = 0;
        globeSpin.input(0, 0, journey.rawP);
      } else {
        dragLook.dragging = true;
        dragLook.input(0, 0, 0, journey.rawP);
      }
      el.classList.add("dragging");
      el.setPointerCapture?.(e.pointerId);
      if (e.pointerType === "mouse") e.preventDefault(); // no text selection while dragging
      setHint((h) => (h === "shown" ? "gone" : h));
      store.set();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      if (spin) globeSpin.input(dx, touch ? 0 : dy, journey.rawP);
      else dragLook.input(dx * K, touch ? 0 : dy * K, 0, journey.rawP);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      dragLook.dragging = false;
      if (globeSpin.dragging) globeSpin.released = true; // let go: the globe coasts on
      globeSpin.dragging = false;
      el.classList.remove("dragging");
    };
    const wheel = (e: WheelEvent) => {
      // trackpad pinch arrives as ctrl + wheel: a light lens zoom instead of the browser's page zoom.
      // Plain wheel / two-finger scroll passes straight through to the scroll story.
      if (!dragLook.enabled || dragLook.locked || !e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      dragLook.input(0, 0, -e.deltaY * 0.01, journey.rawP);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up); // a touch that became a vertical scroll
    el.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => {
      rm.removeEventListener("change", apply);
      offLock();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel, { capture: true });
      el.classList.remove("drag-look", "dragging");
      dragLook.enabled = false;
      dragLook.dragging = false;
      globeSpin.enabled = false;
      globeSpin.dragging = false;
    };
  }, [stage]);

  // one-time hint, desktop (fine pointer) only. Not on the opening frame (unslop, the client Dec 4: that frame
  // keeps only "Scroll to begin" and the skip pill): it waits for the first scroll, then shows once the
  // visitor pauses, where a drag still does something.
  useEffect(() => {
    if (journey.capture || journey.shotP != null || store.get()) return;
    if (!matchMedia("(pointer: fine)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let show = 0, hide = 0, done = false;
    const onScroll = () => {
      if (done) return;
      clearTimeout(show);
      show = window.setTimeout(() => {
        if (!load.critical || !dragLook.enabled || dragLook.locked) return; // try again on the next pause
        done = true;
        window.removeEventListener("scroll", onScroll);
        setHint((h) => (h === "hidden" ? "shown" : h));
        store.set();
        hide = window.setTimeout(() => setHint("gone"), 6000);
      }, 1500);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, []);

  return (
    <p className={`drag-hint${hint === "shown" ? " on" : ""}`} aria-hidden={hint !== "shown"}>
      Drag to look around
    </p>
  );
}
