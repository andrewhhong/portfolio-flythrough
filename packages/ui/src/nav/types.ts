/** A top-bar link. Data-free components: the site's actual nav is config passed in by the app. */
export type NavLink = {
  /** stable key, also matched against TopBar's `current` for aria-current */
  id: string;
  label: string;
  href: string;
  /** opens in a new tab (rel="noopener noreferrer"); gets an "(opens in a new tab)" accessible label */
  external?: boolean;
  /** overrides the accessible name (defaults to `label`, plus the new-tab note for external links) */
  ariaLabel?: string;
};

/** "hud": fixed translucent dark over the tour's 3D scene / video. "page": the shell's themed surface. */
export type NavTone = "hud" | "page";
