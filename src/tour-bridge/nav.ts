/** The site's top-bar config on `/` (the shell pages source the same from @portfolio/content). */
import type { NavLink } from "@portfolio/ui";
import { SHELL_PAGES } from "../flags";
import { PACK } from "../pack/active";
import { CONTACT } from "../story/info";

export const SITE_NAME = PACK.config.person.name;

export const SITE_NAV: readonly NavLink[] = [
  // the shell's links only when its pages ship (src/flags.ts, #87 HOLD)
  ...(SHELL_PAGES
    ? [
        { id: "about", label: "About", href: "/about" },
        { id: "projects", label: "Projects", href: "/projects" },
      ]
    : []),
  // the pack's one contact link (JourneyConfig.contact; the client's: LinkedIn)
  { id: CONTACT.label.toLowerCase(), label: CONTACT.label, href: CONTACT.href, external: true },
];

/** Where "Skip to portfolio" and the gate's "Sign in and skip the tour" go (ADR-8). */
export const PORTFOLIO_HREF = "/about";
export const PROJECTS_HREF = "/projects";
