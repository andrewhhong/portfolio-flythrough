/**
 * Local caching + update detection (round nov26e, #79).
 *  - registers /sw.js (production, the live 3D path and the fallback alike; never in capture / dev): repeat
 *    visits read the big files from Cache Storage (see src/sw-template.js);
 *  - checks /version.json on load, when the tab becomes visible again, and every 10 minutes: if a new deploy
 *    is out, the worker is told to update and the page reloads at a safe moment (still at the very top, or
 *    while the tab is hidden), otherwise a small "Updated — refresh" toast offers it. The gate stays in charge:
 *    a 401 from version.json (logged out) is simply ignored.
 */
import { journey } from "./journey";

const BUILD = typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : "dev";
let toast: HTMLButtonElement | null = null;
let pending = false;

function showToast() {
  if (toast) return;
  toast = document.createElement("button");
  toast.className = "update-toast";
  toast.type = "button";
  toast.textContent = "Updated — refresh";
  toast.addEventListener("click", () => location.reload());
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast?.classList.add("on"));
}

async function check(reg: ServiceWorkerRegistration | null) {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}version.json`, { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) return;
    const { build } = (await r.json()) as { build?: string };
    if (!build || build === BUILD) return;
    pending = true;
    await reg?.update().catch(() => {});
    safeReload();
  } catch {
    /* offline: try again later */
  }
}

function safeReload() {
  if (!pending) return;
  // safe = nobody is mid-story: the tab is hidden, or the reader hasn't scrolled yet
  if (document.visibilityState === "hidden" || journey.rawP < 0.001) location.reload();
  else showToast();
}

export function initUpdates() {
  if (!import.meta.env.PROD || journey.capture || journey.shotP != null || typeof navigator === "undefined") return;
  let reg: ServiceWorkerRegistration | null = null;
  const go = async () => {
    if ("serviceWorker" in navigator) {
      try {
        reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
      } catch {
        reg = null; // private mode etc.: plain HTTP caching still applies
      }
    }
    void check(reg);
  };
  if (document.readyState === "complete") void go();
  else addEventListener("load", () => void go(), { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void check(reg);
    else safeReload();
  });
  setInterval(() => void check(reg), 10 * 60 * 1000);
  (window as unknown as { __build: string }).__build = BUILD; // diagnostics (scripts/qa/update-test.mjs)
}
