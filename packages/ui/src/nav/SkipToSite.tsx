export type SkipToSiteProps = {
  href?: string;
  label?: string;
  ariaLabel?: string;
};

export const SKIP_DEFAULTS = {
  href: "/about",
  label: "Skip to portfolio →",
  ariaLabel: "Skip the 3D tour and go to the portfolio",
} as const;

/**
 * Persistent bottom-right pill that leaves the 3D tour for the portfolio (ADR-8). A real skip link:
 * render it FIRST in the document so it is the first tab stop. A plain anchor (full page load), so
 * it works before any JS chunk has loaded and while the loader covers the page.
 */
export function SkipToSite({
  href = SKIP_DEFAULTS.href,
  label = SKIP_DEFAULTS.label,
  ariaLabel = SKIP_DEFAULTS.ariaLabel,
}: SkipToSiteProps) {
  return (
    <a className="ui-skip" href={href} aria-label={ariaLabel}>
      {label}
    </a>
  );
}
