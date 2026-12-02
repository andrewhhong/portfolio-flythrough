import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "../utils/cx";
import { Icon, type IconName } from "./Icon";
import { VisuallyHidden } from "./VisuallyHidden";

export type ButtonVariant = "primary" | "secondary" | "ghost";
export type ButtonSize = "md" | "sm";

type Common = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Trailing icon (decorative). External links always get "arrow-up-right". */
  icon?: IconName;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
};

export type ButtonAsButton = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "aria-label"> & {
    href?: undefined;
  };

export type ButtonAsLink = Common & {
  /** Renders an `<a>` styled as a button (navigation is a link, not a button). */
  href: string;
  /** Another site: new tab, `rel="noopener"`, announced to assistive tech. */
  external?: boolean;
};

export type ButtonProps = ButtonAsButton | ButtonAsLink;

function isLink(p: ButtonProps): p is ButtonAsLink {
  return typeof p.href === "string";
}

export function Button(props: ButtonProps) {
  if (isLink(props)) {
    const { href, external = false, variant = "primary", size = "md", icon, className, children, "aria-label": ariaLabel } = props;
    const glyph: IconName | undefined = external ? "arrow-up-right" : icon;
    return (
      <a
        href={href}
        className={cx("ui-button", `ui-button--${variant}`, `ui-button--${size}`, className)}
        aria-label={ariaLabel}
        {...(external ? { target: "_blank", rel: "noopener" } : {})}
      >
        <span>{children}</span>
        {glyph && <Icon name={glyph} size={size === "sm" ? 14 : 16} />}
        {external && !ariaLabel && <VisuallyHidden> (opens in a new tab)</VisuallyHidden>}
      </a>
    );
  }
  const { variant = "primary", size = "md", icon, className, children, type = "button", ...rest } = props;
  return (
    <button type={type} className={cx("ui-button", `ui-button--${variant}`, `ui-button--${size}`, className)} {...rest}>
      <span>{children}</span>
      {icon && <Icon name={icon} size={size === "sm" ? 14 : 16} />}
    </button>
  );
}
