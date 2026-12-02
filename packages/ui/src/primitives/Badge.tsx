import type { ReactNode } from "react";
import { cx } from "../utils/cx";

export type BadgeTone = "neutral" | "accent" | "draft";

/** A short, non-interactive label: tags, "Featured", "Draft". */
export function Badge({ tone = "neutral", children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={cx("ui-badge", `ui-badge--${tone}`, className)}>{children}</span>;
}
