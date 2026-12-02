/**
 * The one desk globe every locale sits on (engine constants). Each locale's origin is the top of the ball,
 * the world origin; the ball's centre is GLOBE_RADIUS below it. During a globe hold the ball turns so the
 * next locale's anchor comes to the top (story/globe.ts).
 */
import type { Vec3 } from "./project";

export const GLOBE_RADIUS = 2400;
/** Centre of the desk globe (world); its top is the world origin. */
export const GLOBE_CENTER: Vec3 = [0, -GLOBE_RADIUS, 0];
