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
        { id: "about", label: "About", href: "/" },
        { id: "projects", label: "Projects", href: "/projects" },
      ]
    : []),
  // the pack's contact link only while the shell is off; with the shell, About's icon row carries the contacts
  // (the client, Dec 12: LinkedIn removed from the bar)
  ...(SHELL_PAGES ? [] : [{ id: CONTACT.label.toLowerCase(), label: CONTACT.label, href: CONTACT.href, external: true }]),
];

/** Where "Skip to portfolio" and the gate's "Sign in and skip the tour" go (ADR-8). */
export const PORTFOLIO_HREF = "/"; // About is the home page (Dec 12)
export const PROJECTS_HREF = "/projects";
