import type { CSSProperties, ReactNode } from "react";
import { cx } from "../utils/cx";

export type Space = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type StackProps = {
  direction?: "column" | "row";
  /** Gap on the 4 px token scale (`--space-N`). */
  gap?: Space;
  align?: "start" | "center" | "end" | "stretch" | "baseline";
  justify?: "start" | "center" | "end" | "between";
  /** Rows wrap onto new lines (row direction only). */
  wrap?: boolean;
  as?: "div" | "ul" | "ol" | "section" | "header" | "footer";
  className?: string;
  children: ReactNode;
};

/** One-dimensional layout with token gaps. */
export function Stack({ direction = "column", gap = 4, align, justify, wrap = false, as: Tag = "div", className, children }: StackProps) {
  const style = { "--stack-gap": `var(--space-${gap})` } as CSSProperties;
  return (
    <Tag
      className={cx(
        "ui-stack",
        `ui-stack--${direction}`,
        align && `ui-stack--align-${align}`,
        justify && `ui-stack--justify-${justify}`,
        wrap && "ui-stack--wrap",
        className,
      )}
      style={style}
    >
      {children}
    </Tag>
  );
}
