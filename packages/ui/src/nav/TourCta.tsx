export type TourCtaProps = {
  /** where the tour picks up: `/?resume=1` restores the visitor's saved place (ADR-8) */
  href?: string;
  label?: string;
  /** "primary" = filled accent button, "quiet" = outlined */
  variant?: "primary" | "quiet";
};

export const TOUR_CTA_DEFAULTS = { href: "/?resume=1", label: "Take the tour" } as const;

/** The shell's way back into the 3D tour. A plain link: the tour is a separate page (ADR-3). */
export function TourCta({ href = TOUR_CTA_DEFAULTS.href, label = TOUR_CTA_DEFAULTS.label, variant = "primary" }: TourCtaProps) {
  return (
    <a className="ui-tour-cta" data-variant={variant} href={href}>
      {label}
      <span className="ui-tour-cta__arrow" aria-hidden="true">
        {" "}
        →
      </span>
    </a>
  );
}
