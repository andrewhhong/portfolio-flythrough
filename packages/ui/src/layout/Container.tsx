import type { ReactNode } from "react";
import { cx } from "../utils/cx";

export type ContainerProps = {
  /** "content" = page width; "prose" = a comfortable reading measure. */
  width?: "content" | "prose";
  as?: "div" | "header" | "footer" | "nav";
  className?: string;
  children: ReactNode;
};

/** Centers content at a max width with the responsive side gutter. */
export function Container({ width = "content", as: Tag = "div", className, children }: ContainerProps) {
  return <Tag className={cx("ui-container", width === "prose" && "ui-container--prose", className)}>{children}</Tag>;
}
