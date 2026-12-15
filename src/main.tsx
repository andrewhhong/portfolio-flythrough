import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { initUpdates } from "./updates";
import { applyTourStart } from "./tour-bridge/boot";
import { initViewport } from "./viewport";
import { installPrerenderWorkers } from "./prerender";

// before anything renders: the browser must not restore an old offset into a page still loading (bugs.md #52)
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
// `?at=<anchor>` / `?resume=1` (#87): the start progress must be known before World mounts (bugs.md #84)
applyTourStart();
// the stable viewport height (--stable-vh / --stable-h) must exist before the flight's height is laid out
initViewport();

installPrerenderWorkers(); // the tour built hidden from About / Projects (src/prerender.ts)
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
// index.html's script-free first-paint loader: ui/Loader.tsx (or the fallback's poster) has taken over
requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("boot")?.remove()));
initUpdates();
