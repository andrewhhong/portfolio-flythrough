import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";
import { execSync } from "node:child_process";
import type { Plugin } from "vite";
import { relative as relPath, resolve as resolvePath } from "node:path";
import { LOCALE_FILES, transformBin } from "./src/pack/vite";

/**
 * critical-manifest.json (round nov26a): the bytes the opening scene needs, so the loader's percentage
 * is real. scripts/critical-assets.txt lists dist-relative path patterns (one regex per line, measured
 * with scripts/qa/loadtrace.mjs: everything that finishes before the "critical-ready" mark). Written
 * after the bundle, from the files actually emitted.
 */
function criticalManifest(): Plugin {
  // the opening's JS from the real chunk graph (Dec 14, code split): the entry + the FlightApp chunk and everything
  // they import statically; name patterns broke as soon as the bundler moved shared code into new chunks
  const criticalJs = new Set<string>();
  return {
    name: "critical-manifest",
    apply: "build",
    writeBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
      const byName = new Map(chunks.map((c) => [c.fileName, c]));
      const visit = (f: string) => {
        if (criticalJs.has(f)) return;
        criticalJs.add(f);
        const c = byName.get(f);
        if (c && c.type === "chunk") for (const i of c.imports) visit(i);
      };
      for (const c of chunks) if (c.isEntry || /^assets\/FlightApp-/.test(c.fileName)) visit(c.fileName);
    },
    closeBundle() {
      const dist = "dist";
      const pats = readFileSync("scripts/critical-assets.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => new RegExp(l));
      const files: Record<string, number> = {};
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk(p);
          else {
            const rel = relative(dist, p).split("\\").join("/");
            // bytes on the wire: text types travel compressed (the loader counts encoded bytes)
            if (pats.some((r) => r.test(rel)) || criticalJs.has(rel)) files[rel] = /\.(js|css|json|wasm|html|bin)$/.test(rel) ? gzipSync(readFileSync(p), { level: 6 }).length : statSync(p).size;
          }
        }
      };
      walk(dist);
      const bytes = Object.values(files).reduce((a, b) => a + b, 0);
      // per later-place byte totals for the "Building the next scene" pill (bugs.md #84): the active pack's
      // per-place patterns (src/pack/vite.ts; the same places as JourneyConfig.loading.files)
      const locales: Record<string, number> = {};
      // ...and the same files in flight order, for the prefetch queue (src/prefetch.ts): every later place's
      // data downloads right after the hand-off, one place after another (the band files' .json meta is
      // bundled, never fetched)
      const prefetch: Record<string, string[]> = Object.fromEntries(Object.keys(LOCALE_FILES).map((k) => [k, []]));
      const walk2 = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk2(p);
          else {
            const rel = relative(dist, p).split("\\").join("/");
            // an aerial JPEG with a KTX2 next to it is only the fallback (Dec 14, encode-aerials-ktx2.sh): not prefetched
            if (rel.endsWith(".jpg") && existsSync(p.replace(/\.jpg$/, ".ktx2"))) continue;
            for (const [id, re] of Object.entries(LOCALE_FILES))
              if (re.test(rel)) {
                locales[id] = (locales[id] ?? 0) + (/\.(json|bin)$/.test(rel) ? gzipSync(readFileSync(p), { level: 6 }).length : statSync(p).size);
                if (!/^data\/corridor(-north)?\.json$/.test(rel)) prefetch[id].push(`/${rel}`);
              }
          }
        }
      };
      walk2(dist);
      writeFileSync(join(dist, "critical-manifest.json"), JSON.stringify({ bytes, files, locales, prefetch }));
    },
  };
}

/**
 * dist/data/*.bin → *.bin.z, dist/assets/models/*.glb → *.glb.z (nov29 #94, round 8): the edge compresses text types only, so binary data travelled raw
 * (~1.5 MB of one locale hop). Each .bin ships gzip-precompressed instead (the plain file is removed so a
 * missed fetch site fails loudly); src/scene/binData.ts requests the .z and inflates it. Runs before the
 * manifest, which then counts the .z files at their real (already compressed) size.
 */
function precompressBins(): Plugin {
  return {
    name: "precompress-bins",
    apply: "build",
    closeBundle() {
      const dir = join("dist", "data");
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".bin")) continue;
        const p = join(dir, f);
        let buf = readFileSync(p);
        buf = Buffer.from(transformBin(f, buf)); // pack-specific packing (src/pack/vite.ts)
        writeFileSync(`${p}.z`, gzipSync(buf, { level: 9 }));
        unlinkSync(p);
      }
      // round 8: the GLB models too. The edge serves model/gltf-binary raw (checked on the live site: no
      // content-encoding), so the six heroes travelled as 6.7 MB where gzip makes them ~1.6 MB; at 9 Mbps that
      // was ~5 s of the link the next place's data was waiting on. Same scheme: <name>.glb.z, inflated in the page.
      const models = join("dist", "assets", "models");
      for (const f of existsSync(models) ? readdirSync(models) : []) {
        if (!f.endsWith(".glb")) continue;
        const p = join(models, f);
        writeFileSync(`${p}.z`, gzipSync(readFileSync(p), { level: 9 }));
        unlinkSync(p);
      }
    },
  };
}

/**
 * JOURNEY_PACK=<name> (open-source packaging): build / serve / test another journey pack without editing
 * src/pack/*.ts: the engine's pack entries resolve to src/packs/<name>/ instead (app and worker bundles).
 * e.g. `JOURNEY_PACK=example npm run dev`. Unset = whatever src/pack/*.ts point at.
 */
function journeyPack(): Plugin {
  const pack = process.env.JOURNEY_PACK;
  const map: Record<string, string> = pack
    ? { "src/pack/active.ts": `src/packs/${pack}/index.ts`, "src/pack/scenes.tsx": `src/packs/${pack}/Scenes.tsx`, "src/pack/builds.ts": `src/packs/${pack}/builds.ts` }
    : {};
  return {
    name: "journey-pack",
    enforce: "pre",
    async resolveId(source, importer, opts) {
      if (!pack || !/pack\/(active|scenes|builds)$/.test(source)) return null;
      const r = await this.resolve(source, importer, { ...opts, skipSelf: true });
      const rel = r && relPath(process.cwd(), r.id).split("\\").join("/");
      return rel && map[rel] ? resolvePath(map[rel]) : null;
    },
  };
}

/**
 * Is there a prerendered fallback flight (public/fallback/flight.mp4 / .webm, recorded with scripts/capture-flight.mjs
 * + encode-fallback.sh)? Phones / no-WebGL get it; without one they get the static story instead (src/App.tsx
 * __HAS_FALLBACK__), and index.html's first paint drops the poster preload / poster frame.
 */
const HAS_FALLBACK = existsSync("public/fallback/flight.mp4") || existsSync("public/fallback/flight.webm");
function fallbackPresence(): Plugin {
  return {
    name: "fallback-presence",
    // inline the flag in source (dev, build and tests alike; `define` isn't inlined by the dev server)
    transform(code, id) {
      return id.includes("/src/") && code.includes("__HAS_FALLBACK__") ? code.replaceAll("__HAS_FALLBACK__", JSON.stringify(HAS_FALLBACK)) : null;
    },
    transformIndexHtml(html) {
      if (HAS_FALLBACK) return html;
      return html.replace(/\s*<link rel="preload" as="image" href="\/fallback\/poster\.webp"[^>]*>/, "").replace("/*__HAS_FALLBACK__*/ true", "false");
    },
  };
}

/** One id per build (round nov26e, #79): baked into the bundle, /version.json and /sw.js. */
const BUILD_ID = (() => {
  let sha = "dev";
  try {
    sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    /* not a git checkout */
  }
  return `${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${sha}`;
})();

/** dist/version.json + dist/sw.js (src/sw-template.js with the build id): the update-detection pair. */
function updatePair(): Plugin {
  return {
    name: "update-pair",
    apply: "build",
    closeBundle() {
      writeFileSync(join("dist", "version.json"), JSON.stringify({ build: BUILD_ID }));
      writeFileSync(join("dist", "sw.js"), readFileSync("src/sw-template.js", "utf8").replace(/__BUILD__/g, BUILD_ID));
    },
  };
}

// Production builds never read .env* files: the Google tiles key (.env.local, VITE_GOOGLE_TILES_KEY)
// must not be baked into the deployed bundle, so `?tiles=google` is off in prod and falls back to the
// hand-built city. Set BUILD_WITH_TILES_KEY=1 only for a deliberate, referrer-restricted key.
/** #87 HOLD: without VITE_SHELL_PAGES=on, strip the no-JS "Skip to portfolio" link from index.html (src/flags.ts). */
function shellLinks(): Plugin {
  return {
    name: "shell-links",
    transformIndexHtml(html) {
      return process.env.VITE_SHELL_PAGES === "on" ? html : html.replace(/<!--shell:start-->[\s\S]*?<!--shell:end-->/g, "");
    },
  };
}

export default defineConfig(({ command }) => ({
  // the public URL path. "/" locally; the GitHub Pages demo builds with BASE_PATH=/portfolio-flythrough/
  // (.github/workflows/pages.yml). Runtime paths go through import.meta.env.BASE_URL.
  base: process.env.BASE_PATH ?? "/",
  envDir: command === "build" && !process.env.BUILD_WITH_TILES_KEY ? "config/no-env" : undefined,
  // a per-server dependency cache, so parallel dev servers (worktrees, QA) never share one
  cacheDir: process.env.VITE_CACHE_DIR ?? "node_modules/.vite",
  plugins: [journeyPack(), fallbackPresence(), react(), precompressBins(), criticalManifest(), updatePair(), shellLinks()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: { port: 5173, host: "127.0.0.1" },
  // the geometry worker (src/scene/build) code-splits its builders
  worker: { format: "es", plugins: () => [journeyPack()] },
  // the Google tiles layer is lazy-loaded: pre-bundle it with the app's React / R3F, or Vite
  // discovers it mid-session and re-optimises into a second React copy ("Invalid hook call")
  optimizeDeps: { include: ["3d-tiles-renderer/r3f", "3d-tiles-renderer/plugins", "3d-tiles-renderer/three"] },
  // @portfolio/* resolve through npm workspaces (node_modules symlinks to packages/*/src)
  test: {
    environment: "node",
    // unit tests cover the portfolio shell ON; src/flags.hold.test.ts re-imports with it OFF (#87 HOLD)
    env: { VITE_SHELL_PAGES: "on" },
    include: ["src/**/*.test.{ts,tsx}", "packages/*/src/**/*.test.{ts,tsx}"],
  },
}));
