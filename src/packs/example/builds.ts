/**
 * EXAMPLE worker jobs: none (the template scene builds on the main thread; it is small). A real locale built
 * from OSM / city data should move its geometry here (see src/scene/build/builds.ts in the original project for
 * the pattern: fetch packed data, build BufferGeometry, return typed arrays for transfer).
 */
export type Jobs = Record<never, never>;
export type Job = keyof Jobs;

import type { Direction } from "../../story/direction";

export function runJob<J extends Job>(job: J, _direction?: Direction): Promise<Jobs[J]> {
  return Promise.reject(new Error(`example pack has no worker job "${String(job)}"`));
}
