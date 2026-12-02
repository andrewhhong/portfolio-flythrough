/** Script (content) + choreography (camera) -> the engine's beats. Fails loudly on a missing or stray camera. */
import type { Beat, LocaleId } from "../story/types";
import type { BeatScript, Choreography, JourneyConfig, JourneyPack } from "./types";

export function mergeChoreography(script: BeatScript[], camera: Record<string, Choreography>): Beat[] {
  const missing = script.filter((b) => !camera[b.id]).map((b) => b.id);
  const stray = Object.keys(camera).filter((id) => !script.some((b) => b.id === id));
  if (missing.length || stray.length) throw new Error(`journey: camera/script mismatch (no camera: ${missing.join(", ") || "-"}; no script: ${stray.join(", ") || "-"})`);
  return script.map((b) => ({ ...b, ...camera[b.id] }));
}

/** config.locales -> the engine's world-space locale table. */
export function localesOf(config: Pick<JourneyConfig, "locales">): JourneyPack["locales"] {
  return Object.fromEntries(
    Object.entries(config.locales).map(([id, l]) => [id, { id: id as LocaleId, anchor: l.anchor, world: l.world ?? [0, 0, 0] }]),
  );
}
