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
    sky: "#a9cfe6", fog: "#c5dcea", fogNear: 80, fogFar: 900,
    sun: "#fff0d4", sunIntensity: 2.5, hemiSky: "#e4f0f8", hemiGround: "#5c6a50", hemiIntensity: 0.95,
    focusY: 0.46, tiltBlur: 0.32, envIntensity: 1.0,
  },
  deskGlobe: {
    sky: "#2a2421", fog: "#2a2421", fogNear: 9000, fogFar: 40000,
    sun: "#ffe2b8", sunIntensity: 2.0, hemiSky: "#a8b8d8", hemiGround: "#30283a", hemiIntensity: 0.6,
    focusY: 0.52, tiltBlur: 0.38, envIntensity: 0.8,
  },
  campusDay: {
    sky: "#a9cfe6", fog: "#c5dcea", fogNear: 40, fogFar: 500,
    sun: "#fff0d4", sunIntensity: 2.6, hemiSky: "#e4f0f8", hemiGround: "#5c6a50", hemiIntensity: 0.9,
    focusY: 0.44, tiltBlur: 0.3, envIntensity: 1.0,
  },
  campusSunset: {
    sky: "#86a2c8", horizon: "#ffb27e", fog: "#e6b99c", fogNear: 40, fogFar: 500,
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
  // rise for the establishing view of the whole grid and the water
  "harbor-aerial": {
    via: [{ pos: [-10, 30, 60], look: [6, 0, 10] }],
    keys: [
      { pos: [40, 78, 96], look: [0, 0, 0], fov: 42 },
      { pos: [70, 84, 60], look: [0, 0, -6], fov: 42 },
    ],
    palette: P.harborHigh,
  },
  // pull straight up and back: the town curves away into the globe beneath it
  "globe-harbor-campus": {
    via: [
      { pos: [60, 160, 120], look: [0, 0, 0] },
      { pos: [0, 700, 700], look: [0, -200, -150] },
      { pos: g(0.12, 1.3, 1.5), look: g(0, 0.55, 0) },
    ],
    keys: [
      { pos: g(0.2, 2.35, 1.75), look: g(0, 0.42, 0), fov: GLOBE_FOV },
      { pos: g(-0.05, 2.4, 1.7), look: g(0, 0.4, 0), fov: GLOBE_FOV },
    ],
    palette: P.deskGlobe,
  },
  // dive onto the campus: the ball hands over to the scene still over the pole, then a low glide
  "campus-quad": {
    via: [
      { pos: [60, 1700, 500], look: [0, 0, 0] },
      { pos: [40, 600, 120], look: [0, 0, -20] },
      { pos: [62, 90, 84], look: [4, 0, 2] },
    ],
    // one-way gaze: the dive turns left onto the quad and the hold keeps turning left (never back), the camera
    // sliding north along the quad's east side while it looks west across it (story/cameraFeel.ts checks this)
    keys: [
      { pos: [44, 16, 42], look: [4, 0, 2], fov: 46 },
      { pos: [40, 15, 24], look: [0, 0, 6], fov: 46 },
      { pos: [36, 14, 6], look: [-4, 0, 10], fov: 46 },
    ],
    palette: P.campusDay,
  },
  // the closing: golden light over the quad, the contact card reads here (journey.config.ts INFO)
  "campus-sunset": {
    keys: [
      { pos: [-40, 22, 30], look: [0, 0, -4], fov: 44 },
      { pos: [-52, 26, 6], look: [0, 0, -8], fov: 44 },
    ],
    palette: P.campusSunset,
    calm: 0.006,
  },
};

export const BEATS: Beat[] = mergeChoreography(JOURNEY.beats, CAMERA);
