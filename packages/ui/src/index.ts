/**
 * @portfolio/ui — the public API. Import only from "@portfolio/ui" (deep imports are a lint error,
 * ADR-2) and load the styles once per entry: `import "@portfolio/ui/styles.css"`.
 * This package imports nothing from the app, content or three.js.
 */

// tokens
export { TOKEN_NAMES, breakpoints, cssVar, darkPalette, lightPalette } from "./tokens/tokens";
export type { ColorName, TokenName } from "./tokens/tokens";

// primitives
export { Badge } from "./primitives/Badge";
export type { BadgeTone } from "./primitives/Badge";
export { Button } from "./primitives/Button";
export type { ButtonProps, ButtonSize, ButtonVariant } from "./primitives/Button";
export { Heading } from "./primitives/Heading";
export type { HeadingLevel, HeadingProps, HeadingSize } from "./primitives/Heading";
export { ICON_NAMES, Icon } from "./primitives/Icon";
export type { IconName, IconProps } from "./primitives/Icon";
export { ExternalLink, Link } from "./primitives/Link";
export type { ExternalLinkProps, LinkProps } from "./primitives/Link";
export { Text } from "./primitives/Text";
export type { TextProps } from "./primitives/Text";
export { VisuallyHidden } from "./primitives/VisuallyHidden";

// layout
export { Container } from "./layout/Container";
export type { ContainerProps } from "./layout/Container";
export { Grid } from "./layout/Grid";
export type { GridProps } from "./layout/Grid";
export { Page } from "./layout/Page";
export type { PageProps } from "./layout/Page";
export { Section } from "./layout/Section";
export type { SectionProps } from "./layout/Section";
export { Stack } from "./layout/Stack";
export type { Space, StackProps } from "./layout/Stack";


// utils
export { cx } from "./utils/cx";

// nav (contributed by the tour bridge, #87 step 2b): TopBar, SkipToSite, TourCta
export * from "./nav";
