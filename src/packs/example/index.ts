/** The EXAMPLE journey pack (template): data (journey.config.ts) + choreography (beats.ts). Scenes: Scenes.tsx. */
import { localesOf } from "../../pack/merge";
import type { JourneyPack } from "../../pack/types";
import { BEATS } from "./beats";
import { JOURNEY } from "./journey.config";

export const PACK: JourneyPack = { config: JOURNEY, beats: BEATS, locales: localesOf(JOURNEY) };
