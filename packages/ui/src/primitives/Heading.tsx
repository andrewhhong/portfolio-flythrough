import type { ReactNode } from "react";
import { cx } from "../utils/cx";

export type HeadingLevel = 1 | 2 | 3 | 4;
export type HeadingSize = "display" | "2xl" | "xl" | "lg";

const DEFAULT_SIZE: Record<HeadingLevel, HeadingSize> = { 1: "display", 2: "2xl", 3: "xl", 4: "lg" };

export type HeadingProps = {
  /** Document outline level (required: the outline is a decision, not a style). */
  level: HeadingLevel;
  /** Visual size; defaults by level. */
  size?: HeadingSize;
  id?: string;
  className?: string;
  children: ReactNode;
};

export function Heading({ level, size = DEFAULT_SIZE[level], id, className, children }: HeadingProps) {
  const Tag = `h${level}` as const;
  return (
    <Tag id={id} className={cx("ui-heading", `ui-heading--${size}`, className)}>
      {children}
    </Tag>
  );
}
