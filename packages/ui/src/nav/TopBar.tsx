import type { NavLink, NavTone } from "./types";

export type TopBarProps = {
  /** the wordmark (plain text, no logo) */
  name: string;
  /** accessible name for the wordmark link when `name` is a short mark (e.g. "ae" -> "Alex Example") */
  nameLabel?: string;
  /** render `name` as the italic serif monogram with an accent dot (matches the favicon) */
  monogram?: boolean;
  homeHref?: string;
  links: readonly NavLink[];
  /** id of the link for the current page (aria-current="page") */
  current?: string;
  tone?: NavTone;
  /** accessible name of the nav landmark */
  label?: string;
};

export const NEW_TAB_NOTE = "(opens in a new tab)";

/** Accessible name for a link: explicit ariaLabel, else label (+ the new-tab note when external). */
export function linkAriaLabel(link: NavLink): string | undefined {
  if (link.ariaLabel) return link.ariaLabel;
  return link.external ? `${link.label} ${NEW_TAB_NOTE}` : undefined;
}

/**
 * Fixed slim (44 px) site bar: name | links. Plain links (full page loads between the tour and the
 * shell, ADR-3). Height is exposed as --ui-topbar-h so hosts can inset their own HUD below it.
 */
export function TopBar({ name, nameLabel, monogram, homeHref = "/", links, current, tone = "hud", label = "Site" }: TopBarProps) {
  return (
    <header className="ui-topbar" data-tone={tone}>
      <nav className="ui-topbar__nav" aria-label={label}>
        <a
          className="ui-topbar__name"
          href={homeHref}
          aria-label={nameLabel}
          data-monogram={monogram ? "" : undefined}
          aria-current={current === "home" ? "page" : undefined}
        >
          {name}
        </a>
        <ul className="ui-topbar__links">
          {links.map((l) => (
            <li key={l.id}>
              <a
                className="ui-topbar__link"
                href={l.href}
                aria-current={current === l.id ? "page" : undefined}
                aria-label={linkAriaLabel(l)}
                {...(l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              >
                {l.label}
                {l.external && (
                  <span className="ui-topbar__ext" aria-hidden="true">
                    {" "}
                    ↗
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
