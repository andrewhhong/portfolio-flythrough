/**
 * Engine geography: the projection primitives (project.ts), the locale types (types.ts) and the ACTIVE pack's
 * locale table (anchors turned to the top of the globe). Pack-specific places live in the pack
 * (src/packs/<name>/journey.config.ts, geo.ts).
 */
import { PACK } from "../pack/active";
import type { Locale, LocaleId } from "./types";

export { METERS_PER_UNIT, add, projectLocal, type LatLng, type Vec3 } from "./project";
export type { Locale, LocaleId } from "./types";

export const LOCALES: Record<LocaleId, Locale> = PACK.locales;
