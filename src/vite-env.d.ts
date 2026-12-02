/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Google Maps Platform key for the opt-in 3D Tiles spike (.env.local only; never committed). */
  readonly VITE_GOOGLE_TILES_KEY?: string;
  /** "on" builds the portfolio shell + its links (src/flags.ts); off by default (#87 HOLD). */
  readonly VITE_SHELL_PAGES?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
/** The build id (vite.config.ts BUILD_ID; also in /version.json and /sw.js) — round nov26e, #79. */
declare const __BUILD_ID__: string;
/** A prerendered fallback flight exists in public/fallback/ (vite.config.ts HAS_FALLBACK). */
declare const __HAS_FALLBACK__: boolean;
