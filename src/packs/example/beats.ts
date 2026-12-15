/**
 * EXAMPLE camera choreography: one entry per beat id in journey.config.ts. Positions are WORLD units
 * (1 unit = 10 m); every locale's origin is the world origin (the top of the desk globe), so a locale's
 * cameras are just its local coordinates. Two or more `keys` per beat (the hold drifts between them),
 * optional `via` points shape the travel in. Globe beats sit around GLOBE_CENTER (`g()` below).
 */
import { mergeChoreography } from "../../pack/merge";
import type { Choreography } from "../../pack/types";
import type { Vec3 } from "../../story/project";
import { GLOBE_CENTER, GLOBE_RADIUS } from "../../story/stage";
import type { Beat, Palette } from "../../story/types";
import { JOURNEY } from "./journey.config";

/** A point relative to the globe centre, in globe radii. */
const g = (x: number, y: number, z: number): Vec3 => [GLOBE_CENTER[0] + x * GLOBE_RADIUS, GLOBE_CENTER[1] + y * GLOBE_RADIUS, GLOBE_CENTER[2] + z * GLOBE_RADIUS];
const GLOBE_FOV = 32;

/** Light, fog and tilt-shift per beat (night 0..1 lights windows; focusY / tiltBlur set the sharp band). */
const P = {
  harborMorning: {
    sky: "#c3d3dc", fog: "#ccd5d8", fogNear: 40, fogFar: 420,
    sun: "#ffd7a6", sunIntensity: 2.3, hemiSky: "#e3ebf0", hemiGround: "#7a6e62", hemiIntensity: 1.2,
    night: 0, focusY: 0.42, tiltBlur: 0.3, envIntensity: 1.0,
  },
  harborHigh: {
    sky: "#a9cfe6", fog: "#c5dcea", fogNear: 90, fogFar: 430,
    sun: "#fff0d4", sunIntensity: 2.5, hemiSky: "#e4f0f8", hemiGround: "#5c6a50", hemiIntensity: 0.95,
    focusY: 0.46, tiltBlur: 0.32, envIntensity: 1.0, aerial: 1, // a high aerial: a deeper focal plane, a gentler tilt band (Grade.tsx)
  },
  deskGlobe: {
    sky: "#2a2421", fog: "#2a2421", fogNear: 9000, fogFar: 40000,
    sun: "#ffe2b8", sunIntensity: 2.0, hemiSky: "#a8b8d8", hemiGround: "#30283a", hemiIntensity: 0.6,
    focusY: 0.52, tiltBlur: 0.38, envIntensity: 0.8,
  },
  quayDay: {
    sky: "#a3cbe8", fog: "#c2d9ea", fogNear: 40, fogFar: 460,
    sun: "#fff3dc", sunIntensity: 2.6, hemiSky: "#e2eef8", hemiGround: "#5e6a56", hemiIntensity: 1.0,
    night: 0, focusY: 0.44, tiltBlur: 0.3, envIntensity: 1.0,
  },
  quayHigh: {
    sky: "#9fc8e6", fog: "#c0d8ea", fogNear: 90, fogFar: 430,
    sun: "#fff0d4", sunIntensity: 2.5, hemiSky: "#e4f0f8", hemiGround: "#5c6a50", hemiIntensity: 0.95,
    focusY: 0.46, tiltBlur: 0.32, envIntensity: 1.0, aerial: 1, // a high aerial: a deeper focal plane, a gentler tilt band (Grade.tsx)
  },
  oldtownDay: {
    sky: "#a8c6de", fog: "#c4d6e4", fogNear: 60, fogFar: 520,
    sun: "#fff0d6", sunIntensity: 2.8, hemiSky: "#e4eef6", hemiGround: "#6a6458", hemiIntensity: 0.95,
    focusY: 0.44, tiltBlur: 0.3, envIntensity: 1.0,
  },
  oldtownSunset: {
    sky: "#86a2c8", horizon: "#ffb27e", fog: "#e6b99c", fogNear: 40, fogFar: 600,
    sun: "#ffb06a", sunIntensity: 2.0, hemiSky: "#f3d4ba", hemiGround: "#6c5242", hemiIntensity: 1.1,
    night: 0.15, focusY: 0.42, tiltBlur: 0.3, envIntensity: 0.95, sunElev: 0.35,
  },
} satisfies Record<string, Palette>;

const CAMERA: Record<string, Choreography> = {
  // the opening: a high oblique over the waterfront street (tabletop angles sell the miniature)
  "harbor-street": {
    keys: [
      { pos: [-46, 14, 34], look: [-14, 0, 10], fov: 46 },
      { pos: [-30, 13, 40], look: [2, 0, 12], fov: 46 },
    ],
    palette: P.harborMorning,
    calm: 0.005,
  },
  // rise for the establishing view over the river: the square, the grid behind it, the tile edges in the haze / out of frame
  "harbor-aerial": {
    via: [{ pos: [-10, 30, 60], look: [6, 0, 10] }],
    keys: [
      { pos: [-4, 56, 62], look: [-4, 0, -14], fov: 42 },
      { pos: [14, 58, 58], look: [2, 0, -16], fov: 42 },
    ],
    palette: P.harborHigh,
  },
  // pull straight up and back: the place curves away into the globe beneath it
  "globe-harbor-quay": {
    via: [
      { pos: [60, 160, 120], look: [0, 0, 0] },
      { pos: [0, 700, 700], look: [0, -200, -150] },
      { pos: g(0.12, 1.3, 1.5), look: g(0, 0.55, 0) },
    ],
    keys: [
      { pos: g(0.15, 2.75, 1.2), look: g(0, 0.62, 0), fov: GLOBE_FOV },
      { pos: g(-0.05, 2.8, 1.15), look: g(0, 0.6, 0), fov: GLOBE_FOV },
    ],
    palette: P.deskGlobe,
  },
  // dive onto the quay: comes down north of the centre over the harbour facing south, then glides in low over the
  // water: the cove and its wharves in the sharp band, the headland with the opera house on the left, the towers behind
  "quay-street": {
    via: [
      { pos: [-60, 1700, -500], look: [0, 0, 0] },
      { pos: [-20, 600, -120], look: [0, 0, 20] },
      { pos: [-20, 90, -100], look: [10, 0, -10] },
    ],
    keys: [
      { pos: [-2, 17, -60], look: [18, 0, -8], fov: 46 },
      { pos: [-14, 16, -58], look: [10, 0, -6], fov: 46 },
    ],
    palette: P.quayDay,
    calm: 0.005,
  },
  // rise over the harbour for the whole waterfront, the city behind it
  "quay-aerial": {
    via: [{ pos: [-10, 40, -80], look: [4, 0, -4] }],
    keys: [
      { pos: [12, 60, -74], look: [2, 0, 6], fov: 42 },
      { pos: [-6, 62, -76], look: [-18, 0, 6], fov: 42 },
    ],
    palette: P.quayHigh,
  },
  // pull straight up and back: the place curves away into the globe beneath it
  "globe-quay-oldtown": {
    // the quay aerial ends north of the centre, over the harbour: climb straight up from there first (a via south
    // of the centre would swoop back low across the towers), then swing out over the ball
    via: [
      { pos: [-8, 200, -90], look: [0, 0, 0] },
      { pos: [0, 850, 500], look: [0, -200, -150] },
      { pos: g(0.12, 1.3, 1.5), look: g(0, 0.55, 0) },
    ],
    keys: [
      { pos: g(0.15, 2.75, 1.2), look: g(0, 0.62, 0), fov: GLOBE_FOV },
      { pos: g(-0.05, 2.8, 1.15), look: g(0, 0.6, 0), fov: GLOBE_FOV },
    ],
    palette: P.deskGlobe,
  },
  // dive onto the old town: down over the pole, then a glide in from the south; the hold looks north across the
  // closes to the ridge street and its spires, the gardens and the castle rock off to the left
  "oldtown-street": {
    via: [
      { pos: [60, 1700, 500], look: [0, 0, 0] },
      { pos: [40, 600, 120], look: [0, 0, -20] },
      { pos: [30, 90, 90], look: [5, 0, 10] },
    ],
    keys: [
      { pos: [26, 24, 42], look: [8, 0, 2], fov: 46 },
      { pos: [14, 23, 44], look: [-7, 0, 2], fov: 46 },
    ],
    palette: P.oldtownDay,
    calm: 0.005,
  },
  // the closing: golden light over the old town, the contact card reads here (journey.config.ts INFO)
  "oldtown-sunset": {
    keys: [
      { pos: [60, 30, 50], look: [0, 0, 0], fov: 44 },
      { pos: [70, 34, 24], look: [0, 0, -4], fov: 44 },
    ],
    palette: P.oldtownSunset,
    calm: 0.006,
  },
};

export const BEATS: Beat[] = mergeChoreography(JOURNEY.beats, CAMERA);
