import type { AnchorHTMLAttributes, ReactNode } from "react";
import { cx } from "../utils/cx";
import { Icon } from "./Icon";
import { VisuallyHidden } from "./VisuallyHidden";

type AnchorProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target" | "rel" | "className">;

export type LinkProps = AnchorProps & {
  href: string;
  /** "inline" sits in running text (underlined); "standalone" is a call to action with an arrow. */
  variant?: "inline" | "standalone";
  className?: string;
  children: ReactNode;
};

/** A same-site link. Use ExternalLink for other sites. */
export function Link({ href, variant = "inline", className, children, ...rest }: LinkProps) {
  return (
    <a href={href} className={cx("ui-link", `ui-link--${variant}`, className)} {...rest}>
      {children}
      {variant === "standalone" && <Icon name="arrow-right" size={14} className="ui-link__icon" />}
    </a>
  );
}

export type ExternalLinkProps = AnchorProps & {
  href: string;
  variant?: "inline" | "standalone";
  className?: string;
  children: ReactNode;
};

/**
 * A link to another site: opens a new tab with `rel="noopener"` (no `window.opener` handle), shows an
 * up-right arrow, and tells assistive tech it opens a new tab.
 */
export function ExternalLink({ href, variant = "inline", className, children, ...rest }: ExternalLinkProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={cx("ui-link", `ui-link--${variant}`, "ui-link--external", className)}
      {...rest}
    >
      {children}
      <Icon name="arrow-up-right" size={14} className="ui-link__icon" />
      <VisuallyHidden> (opens in a new tab)</VisuallyHidden>
    </a>
  );
}
