import type { ReactNode } from "react";

export type PageProps = {
  /** Site header (rendered before <main>; a banner landmark is the caller's job). */
  header?: ReactNode;
  footer?: ReactNode;
  /** Label of the in-page skip link (keyboard users jump past the header). */
  skipLabel?: string;
  children: ReactNode;
};

/**
 * The page frame: skip-to-content link, header, the single <main id="main"> landmark, footer.
 * `main` is focusable (tabIndex -1) so the skip link moves focus, not just scroll.
 */
export function Page({ header, footer, skipLabel = "Skip to content", children }: PageProps) {
  return (
    <div className="ui-page">
      <a className="ui-skiplink" href="#main">
        {skipLabel}
      </a>
      {header}
      <main id="main" className="ui-page__main" tabIndex={-1}>
        {children}
      </main>
      {footer}
    </div>
  );
}
