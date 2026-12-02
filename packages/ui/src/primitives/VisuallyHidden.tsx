import type { ReactNode } from "react";

/** Content for assistive tech only (still read by screen readers, never shown). */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="ui-visually-hidden">{children}</span>;
}
