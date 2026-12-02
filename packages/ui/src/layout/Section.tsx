import type { ReactNode } from "react";
import { cx } from "../utils/cx";
import { Heading, type HeadingLevel, type HeadingSize } from "../primitives/Heading";
import { Text } from "../primitives/Text";

export type SectionProps = {
  /** Unique id; the heading gets `${id}-heading` and labels the region. */
  id: string;
  heading: ReactNode;
  headingLevel?: HeadingLevel;
  headingSize?: HeadingSize;
  /** Small mono label above the heading. */
  eyebrow?: ReactNode;
  intro?: ReactNode;
  /** Visually hide the heading (it still names the region for assistive tech). */
  hideHeading?: boolean;
  /** "compact" = less padding and a tighter header (dense pages like /about). */
  density?: "default" | "compact";
  className?: string;
  children?: ReactNode;
};

/** A labelled page region: `<section aria-labelledby>` with an optional eyebrow and intro. */
export function Section({
  id,
  heading,
  headingLevel = 2,
  headingSize,
  eyebrow,
  intro,
  hideHeading = false,
  density = "default",
  className,
  children,
}: SectionProps) {
  const headingId = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId} className={cx("ui-section", density === "compact" && "ui-section--compact", className)}>
      <header className={cx("ui-section__header", hideHeading && "ui-visually-hidden")}>
        {eyebrow && (
          <Text as="p" variant="label" tone="subtle" className="ui-section__eyebrow">
            {eyebrow}
          </Text>
        )}
        <Heading level={headingLevel} {...(headingSize ? { size: headingSize } : {})} id={headingId}>
          {heading}
        </Heading>
        {intro && (
          <Text tone="muted" size="lg" className="ui-section__intro">
            {intro}
          </Text>
        )}
      </header>
      {children}
    </section>
  );
}
