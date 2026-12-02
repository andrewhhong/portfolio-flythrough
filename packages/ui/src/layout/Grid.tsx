import type { CSSProperties, ReactNode } from "react";
import { cx } from "../utils/cx";
import type { Space } from "./Stack";

export type GridProps = {
  /** Smallest column width before the grid drops a column (any CSS length; default 18rem). */
  minItemWidth?: string;
  gap?: Space;
  as?: "div" | "ul" | "ol";
  className?: string;
  children: ReactNode;
};

/** Responsive auto-fill grid: as many columns of at least `minItemWidth` as fit, one on phones. */
export function Grid({ minItemWidth = "18rem", gap = 5, as: Tag = "div", className, children }: GridProps) {
  const style = { "--grid-min": minItemWidth, "--grid-gap": `var(--space-${gap})` } as CSSProperties;
  return (
    <Tag className={cx("ui-grid", className)} style={style}>
      {children}
    </Tag>
  );
}
