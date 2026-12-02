import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../utils/cx";

export type TextProps = Omit<HTMLAttributes<HTMLElement>, "className"> & {
  as?: "p" | "span" | "div" | "dd";
  size?: "sm" | "md" | "lg";
  tone?: "default" | "muted" | "subtle";
  /** Monospace, uppercase, tracked: for labels, dates and kickers. */
  variant?: "body" | "label";
  className?: string;
  children: ReactNode;
};

export function Text({ as: Tag = "p", size = "md", tone = "default", variant = "body", className, children, ...rest }: TextProps) {
  return (
    <Tag className={cx("ui-text", `ui-text--${size}`, `ui-text--${tone}`, variant === "label" && "ui-text--label", className)} {...rest}>
      {children}
    </Tag>
  );
}
