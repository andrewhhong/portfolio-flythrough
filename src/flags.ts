/**
 * Feature flags resolved at BUILD time (Vite replaces `import.meta.env.*`, so disabled branches and their copy
 * are dropped from the shipped bundle).
 *
 * SHELL_PAGES (#87): the portfolio shell (/about, /projects), every link to it (top-bar About / Projects, the
 * "Skip to portfolio" pill, the ending card's "See projects", the no-JS skip link) and the gate page's
 * "Sign in and skip the tour". OFF unless the build sets VITE_SHELL_PAGES=on — the client hasn't approved the copy
 * yet (HOLD, Nov 26). The Pages Functions side is gated separately by the SHELL_PAGES env var and by
 * scripts/deploy.mjs (see docs/deploy.md).
 */
export const SHELL_PAGES = import.meta.env.VITE_SHELL_PAGES === "on";
