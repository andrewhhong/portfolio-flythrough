/**
 * Photoreal city material (direction 11-24b): MeshStandardMaterial + a patch that
 *  - textures every wall with real CC0 facade photography (ambientCG): four sets
 *    (prewar brick, brick + stone, grey stone, glass curtain wall), chosen per
 *    building, on a (along-facade, height) UV at real-world scale,
 *  - tangent-space normal maps (per-wall tangent attribute),
 *  - window panes glossy / glass curtain wall reflective (HDRI reflections),
 *  - dusk: lit windows from the photographed NIGHT variant of each facade,
 *  - skyline erect/peel (height ramps on scroll p; see story/skyline.ts),
 *  - roofs: textured tar/gravel.
 * One shared uniform block drives every chunk.
 */
import { DoubleSide, FrontSide, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking } from "three";
import { pbr } from "../pbr";
import { withSeedBias } from "../depthBias";
import { R11, R11_DEFINE, R2, R2_DEFINE, R3, R3_DEFINE, R5, R5_DEFINE, R6, R7, R7_DEFINE, R9, R9_DEFINE } from "../look";
import { GLASS_ALPHA, reflectOn } from "../reflectMarks";

export const cityUniforms = {
  uP: { value: 0 },
  uPolicy: { value: 1 }, // +1 erect, -1 peel
  uNight: { value: 0 },
  /** Seconds; drives ambient life (traffic, pedestrians, sign shimmer). Paused off-screen. */
  uTime: { value: 0 },
  /** round 6: 1 once the screen-space reflection is compiled and running (Grade.tsx): water / glass mark the frame's alpha for it */
  uReflect: reflectOn,
};

/** Facade sets: [day colour + normal, night colour | null, tile size in units]. */
const SETS = [
  ["Facade020A", "Facade020C", 2.5],
  ["Facade018A", "Facade018C", 2.5],
  ["Facade019A", "Facade019C", 2.5],
  ["Facade001", null, 3.3],
] as const;

/** Measured-roof grade: orthophoto brightness → albedo, and a little extra saturation. */
const ROOF_GAIN = 0.62;
const ROOF_SAT = 1.25;
/**
 * dec3: a metal-panel wall (kind 1.4) whose colour's LINEAR luminance is under this draws the dark-anodised
 * grid (charcoal frames on near-black glass: the Prudential) instead of the pale panel. Every other metal hero
 * and the generic wall palettes sit far above it (the darkest generic tone is ~0.2).
 */
export const DARK_METAL_LUM = 0.09;

/**
 * Procedural masonry facades (opts.variety), run after the photo facade + family tint:
 *  style 1 punched windows: per-building bay width, window proportions, floor height, stone sills,
 *          optional limestone string courses (brick) and a darker plinth.
 *  style 2 collegiate Gothic (stone, the university): buttress piers, tall two-storey lancet windows
 *          with a central mullion and pointed heads, a lighter parapet band.
 * The photo still supplies wall grain (normalised by its local mean so its windows only ghost faintly).
 * Lit-window cells follow the procedural grid; sub-pixel grids fade to their mean (no sparkle).
 */
const VARIETY = `
  {
    #define rdSoot(u, y, top, sd) (0.5 + 0.5 * sin(u * 37.0 + sd * 50.0) * smoothstep(top, 0.0, y) * 0.6)
    float blindK = 0.0;
    float ms = fract(sd * 11.31);
    // concrete / metal-panel / tall towers: the photo stretched up a tall wall reads as wood grain
    mstyle = ms < 0.34 && hint < 3 && vTop < 4.0 ? 0 : 1;
    if (hint == 2 || (hint == 0 && fset == 2)) mstyle = ms < 0.3 && vTop < 4.0 ? 0 : ms < 0.62 ? 1 : 2;
    if (mstyle > 0) {
      float lum = dot(fDay, vec3(0.333));
      vec3 avg = fset == 0 ? textureLod(uDay0, fuv, 7.0).rgb : fset == 1 ? textureLod(uDay1, fuv, 7.0).rgb : textureLod(uDay2, fuv, 7.0).rgb;
      #if R9
      // round 9 (E): the photo's own windows (about a sixth of its tile) ghosted through the mip-7 mean as dark
      // blocks between the procedural windows: two window grids at once read as stacked cubes. Normalise by
      // a window-sized local mean (mip 3) so only the brick / stone grain under it survives.
      vec3 avgL = fset == 0 ? textureLod(uDay0, fuv, 3.0).rgb : fset == 1 ? textureLod(uDay1, fuv, 3.0).rgb : textureLod(uDay2, fuv, 3.0).rgb;
      float grain = mix(1.0, clamp(lum / max(dot(avgL, vec3(0.333)), 0.03), 0.75, 1.25), 0.55);
      #else
      float grain = mix(1.0, clamp(lum / max(dot(avg, vec3(0.333)), 0.03), 0.6, 1.4), 0.6); // real brick / stone texture, not paint
      #endif
      vec3 base = fset == 0 ? vec3(0.36, 0.24, 0.2) : fset == 1 ? vec3(0.46, 0.38, 0.31) : vec3(0.6, 0.58, 0.54); // weathered, not toy-bright
      vec3 wallC = base * fam * mix(vec3(1.0), tint * 1.55, 0.15) * grain;
      wallC *= 0.92 + 0.16 * rdSoot(vFac.x, vY, vTop, sd); // soot streaks under sills / weathering
      vec3 trim = vec3(0.8, 0.77, 0.7) * mix(vec3(1.0), fam, 0.3); // limestone trim
      float flH = 0.3 + 0.12 * fract(sd * 2.91);                 // 3.0–4.2 m floors
      float bay = mstyle == 2 ? 0.4 + 0.2 * fract(sd * 6.13) : 0.24 + 0.24 * fract(sd * 6.13);
      vec2 g = vec2(vFac.x / bay + fract(sd * 3.3), vY / (mstyle == 2 ? flH * 2.0 : flH));
      vec2 f = fract(g), aa = max(fwidth(g), vec2(1e-4));
      float far = smoothstep(0.3, 0.6, max(aa.x, aa.y));
      float thin = smoothstep(0.1, 0.04, max(aa.x, aa.y)); // sills / courses / mullions / piers: gone before they're sub-pixel
      float ww = mstyle == 2 ? 0.42 + 0.14 * fract(sd * 4.41) : 0.32 + 0.3 * fract(sd * 4.41);
      float wh = mstyle == 2 ? 0.72 : 0.42 + 0.3 * fract(sd * 8.83);
      float y0 = mstyle == 2 ? 0.12 : 0.24;
      float bx = smoothstep(0.5 - ww * 0.5 - aa.x, 0.5 - ww * 0.5 + aa.x, f.x) * smoothstep(0.5 + ww * 0.5 + aa.x, 0.5 + ww * 0.5 - aa.x, f.x);
      float by = smoothstep(y0 - aa.y, y0 + aa.y, f.y) * smoothstep(y0 + wh + aa.y, y0 + wh - aa.y, f.y);
      float win = bx * by;
      vec3 c = wallC;
      #if R7
      // round 7: the opening is recessed (deeper reveals on the Gothic stone); its sill stands proud of the wall
      float r7J = 0.0, r7Sh = 0.0, r7Sill = 0.0;
      if (far < 0.98) {
        vec2 cs = vec2(bay, mstyle == 2 ? flH * 2.0 : flH);
        r7Sh = r7Recess(f, vec2(0.5, y0 + wh * 0.5), vec2(ww * 0.5, wh * 0.5), cs, aa, mstyle == 2 ? 0.045 : 0.032, r7J);
        if (mstyle != 2) r7Sill = r7Ledge(f, vec2(0.5, y0 - 0.03), vec2(ww * 0.5 + 0.03, 0.03), cs, aa, 0.014);
        r7J *= 1.0 - far; r7Sh *= 1.0 - far; r7Sill *= 1.0 - far; r7K *= 1.0 - far;
        win *= 1.0 - r7J; // the reveal is wall, not glass
      }
      #endif
      if (mstyle == 2) {
        // pointed lancet head: the window narrows over its top quarter; a central mullion
        float head = clamp((f.y - (y0 + wh * 0.75)) / (wh * 0.25), 0.0, 1.0);
        float halfW = ww * 0.5 * (1.0 - head * head);
        win *= smoothstep(halfW + aa.x, halfW - aa.x, abs(f.x - 0.5));
        win *= mix(1.0, smoothstep(0.012, 0.012 + aa.x, abs(f.x - 0.5)), thin);
        // buttress piers between bays: lighter, sunlit stone
        float pier = 1.0 - smoothstep(0.08, 0.08 + aa.x, min(f.x, 1.0 - f.x));
        c = mix(c, trim * 0.95, pier * 0.6 * mix(0.5, 1.0, thin));
      } else {
        // stone sill under each window; limestone string course at sill level on some brick buildings
        float sill = bx * smoothstep(y0 - 0.06 - aa.y, y0 - 0.06 + aa.y, f.y) * smoothstep(y0 + aa.y, y0 - aa.y, f.y);
        float course = step(0.55, fract(sd * 9.7)) * float(fset < 2) * smoothstep(0.05 + aa.y, 0.05 - aa.y, abs(f.y - (y0 - 0.03)));
        c = mix(c, trim, max(sill, course) * 0.85 * thin);
      }
      #if R2
      // round 2: stone walls read as coursed ashlar up close (0.55 m courses, staggered 1.1 m blocks)
      if (fset == 2 || mstyle == 2) {
        vec2 aq = vec2(vFac.x / 0.11 + 0.5 * mod(floor(vY / 0.055), 2.0), vY / 0.055);
        vec2 aw = max(fwidth(aq), vec2(1e-4));
        float joint = max(pulseAA(aq.y + 0.04, 0.04, aw.y * 1.5), pulseAA(aq.x + 0.025, 0.025, aw.x * 1.5));
        float blk = cityHash(vec3(floor(aq), sd * 3.0));
        float near = smoothstep(0.5, 0.15, max(aw.x, aw.y));
        c *= 1.0 - near * (0.16 * joint + 0.07 * (blk - 0.5));
      }
      // brick walls up close: running-bond courses at real size (21.5 × 6.5 cm + 1 cm joints), per-brick tone and
      // recessed mortar; drawn, not sampled (this shader is at the GPU's 16-texture limit). Fades once sub-pixel.
      if (fset < 2 && mstyle == 1) {
        vec2 bq = vec2(vFac.x / 0.0225, vY / 0.0075);
        bq.x += 0.5 * mod(floor(bq.y), 2.0);
        vec2 bw = max(fwidth(bq), vec2(1e-4));
        brickK = smoothstep(0.45, 0.15, max(bw.x, bw.y));
        float mortar = max(pulseAA(bq.y + 0.13, 0.13, bw.y * 1.5), pulseAA(bq.x + 0.045, 0.045, bw.x * 1.5));
        float bt = cityHash(vec3(floor(bq), sd * 5.0));
        vec3 brick = c * (0.86 + 0.28 * bt) * mix(vec3(1.0), vec3(1.05, 0.95, 0.9), step(0.85, bt));
        c = mix(c, mix(brick, vec3(0.62, 0.6, 0.56) * dot(c, vec3(0.5)) * 1.6, mortar), brickK * 0.85);
        brickJ = mortar * brickK;
      }
      // grime: darker toward the street (splash, exhaust) and rain-darkened under the parapet
      c *= mix(0.86, 1.0, smoothstep(0.0, 0.5, vY)) * mix(0.9, 1.0, smoothstep(0.02, 0.25, vTop - vY));
      #endif
      // dark glass with a little sky
      vec3 glassC = mix(vec3(0.07, 0.08, 0.1), vec3(0.22, 0.27, 0.32), fract(sd * 2.2) * 0.6 + 0.2 * smoothstep(0.0, 1.0, f.y));
      c = mix(c, glassC, win);
      #if R2
      // round 2: the life behind the glass: blinds pulled to different heights, a few curtains
      {
        vec2 wid = floor(g);
        float bh = cityHash(vec3(wid, sd * 5.0));
        float blindLen = mstyle == 2 || bh < 0.45 ? 0.0 : (bh - 0.45) * 0.8; // ≤ 44 % of the pane; never on the lancets
        float blind = win * smoothstep(y0 + wh * (1.0 - blindLen) - aa.y, y0 + wh * (1.0 - blindLen) + aa.y, f.y) * (1.0 - far);
        vec3 blindC = (bh > 0.9 ? vec3(0.5, 0.4, 0.3) : vec3(0.7, 0.68, 0.62)) * (0.42 + 0.16 * cityHash(vec3(wid, sd * 9.0))); // backlit by the room: darker than the wall
        c = mix(c, blindC, blind);
        blindK = blind;
        #if R3
        // round 3: curtains drawn to the sides of some panes (muted fabric), and a few rooms glimpsed lit by day
        // (warm ceiling light deep in the room); every window its own, none on the lancets
        float cv = cityHash(vec3(wid, sd * 13.0));
        if (mstyle != 2 && cv > 0.55) {
          float cw = ww * (0.16 + 0.14 * fract(cv * 7.3));
          float side = win * (1.0 - smoothstep(cw - aa.x, cw + aa.x, min(f.x - (0.5 - ww * 0.5), (0.5 + ww * 0.5) - f.x)));
          vec3 fab = cv > 0.9 ? vec3(0.55, 0.3, 0.26) : cv > 0.8 ? vec3(0.3, 0.36, 0.45) : vec3(0.74, 0.7, 0.62);
          side *= (1.0 - far) * (1.0 - blind);
          c = mix(c, fab * (0.45 + 0.1 * fract(cv * 31.0)), side);
          blindK = max(blindK, side);
        }
        float roomLit = win * (1.0 - blind) * step(0.93, cityHash(vec3(wid, sd * 21.0))) * (1.0 - far);
        c = mix(c, vec3(0.42, 0.33, 0.22), roomLit * 0.55);
        #endif
      }
      #endif
      #if R7
      c *= 1.0 - 0.6 * r7Sh;                // the head / jamb's shadow on the inset glass
      c *= 1.0 - 0.45 * r7Sill * (1.0 - win); // the sill's shadow on the wall
      c = mix(c, c * 0.9, r7J);              // the reveal: a little darker (its own normal lights it)
      #endif
      // plinth: the ground storey in darker, coursed stone on stone buildings / some brick ones
      float plinthH = flH * (1.0 + step(0.7, fract(sd * 5.3)));
      float plinth = step(vY, plinthH) * step(0.4, fract(sd * 7.9) + float(fset == 2) * 0.4);
      c = mix(c, mix(trim * 0.8, wallC * 0.85, float(fset < 2)) * (0.92 + 0.08 * mix(0.5, step(0.5, fract(vY / 0.06)), thin)), plinth * (1.0 - win));
      // parapet band (Gothic: a pale crenellated cap)
      float dTopV = vTop - vY;
      float capW = max(fwidth(vY), 1e-4);
      float cap = (1.0 - smoothstep(0.1 - capW, 0.1 + capW, dTopV)) * step(0.9, vTop);
      if (mstyle == 2) cap *= 0.6 + 0.4 * step(0.5, fract(vFac.x / 0.12));
      c = mix(c, trim, cap * 0.9);
      // sub-pixel bays: the facade's mean colour, no crawling
      vec3 mean = mix(wallC, glassC, ww * wh * (mstyle == 2 ? 0.7 : 1.0));
      #if R7
      mean *= 1.0 - 0.08 * step(0.03, r7S.z); // sunlit walls: the recesses' shade in the average
      #endif
      diffuseColor.rgb = mix(c, mean, far);
      winMask = mix(win, ww * wh * 0.6, far) * (1.0 - cap);
      #if R2
      winMask *= 1.0 - blindK;
      #endif
      lit = win * step(0.66, cityHash(vec3(floor(g), sd * 37.0))); // ~a third of offices lit, not every window
      litCell = floor(g); litWin = mix(win, ww * wh, far); litFar = far;
      lit = mix(winMask * 0.45, lit, 1.0 - far);
    }
  }`;

/**
 * District facades (opts.districtSkins; Boston, src/scene/build/bostonSkins.ts). Wall kinds 1.5–1.9 →
 * hint 5–9; the building's vertex colour (Building.color) is the wall albedo, the facade photo only
 * adds grain. Each style works on a module along the facade (a house, or a structural bay):
 *  5 Beacon Hill rowhouse: 3 bays/house, black or dark-green shutters, white lintels + sills, a
 *    panelled door per house on a granite step, a party-wall line and per-house brick tone
 *  6 Back Bay brownstone: bowfront (curved bay faked in the normal + shading), raised rusticated
 *    basement, tall 1-over-1 windows with stone lintels, slate mansard with dormers on most houses
 *  7 waterfront warehouse: brick piers, segmental-arched windows, arched ground-floor openings,
 *    granite base and string courses
 *  8 granite tower: pier-and-spandrel stone grid with recessed dark glass, a tall glazed lobby
 *  9 North End tenement: narrow lots, 2–3 windows per house with lintels, iron fire escapes
 * 10 suburban house (the hometown, kind 1.96): lap siding, white trim, shutters, a door and a garage door
 * Sub-pixel detail settles to the facade's mean colour (no shimmer at aerial distance).
 */
const DISTRICT = `
  if (hint >= 5) {
    mstyle = 1;
    float lum = dot(fDay, vec3(0.333));
    vec3 avg = fset == 0 ? textureLod(uDay0, fuv, 7.0).rgb : textureLod(uDay2, fuv, 7.0).rgb;
    // brick / stone grain only: the photo's own windows and panels must not ghost through the drawn facade
    float grain = mix(1.0, clamp(lum / max(dot(avg, vec3(0.333)), 0.03), 0.82, 1.18), 0.4);
    float modW = hint == 5 ? 0.6 + 0.16 * fract(sd * 6.13) : hint == 6 ? 0.64 + 0.14 * fract(sd * 6.13)
               : hint == 7 ? 0.38 + 0.08 * fract(sd * 6.13) : hint == 8 ? 0.17 + 0.06 * fract(sd * 6.13) : 0.55 + 0.25 * fract(sd * 6.13);
    float flH = (hint == 5 ? 0.31 : hint == 6 ? 0.36 : hint == 7 ? 0.38 : hint == 8 ? 0.37 : 0.31) * (0.94 + 0.12 * fract(sd * 2.91));
    float hx = vFac.x / modW + fract(sd * 3.3);
    float mi = floor(hx), mu = fract(hx);
    float hh = cityHash(vec3(mi, sd * 19.0, 5.0));            // per house / bay
    // houses (5, 6, 9) on a raised ground floor; towers (8) on a two-storey lobby
    float baseH = hint == 6 ? flH * 0.55 : hint == 8 ? flH * 1.6 : 0.0;
    float gy = (vY - baseH) / flH;
    float fl = floor(gy), fy = fract(gy);
    float nb = hint == 5 || hint == 6 ? 3.0 : hint == 9 ? 2.0 + step(0.5, hh) : 1.0;
    float sx = mu * nb, bu = fract(sx), bi = floor(sx);
    vec2 aw = max(fwidth(vec2(hx * nb, gy)), vec2(1e-4));
    float far = smoothstep(0.22, 0.5, max(aw.x, aw.y));
    float ax = aw.x, ay = aw.y;
    #define dBand(f, c, hw, a) (smoothstep((c) - (hw) - (a), (c) - (hw) + (a), f) * smoothstep((c) + (hw) + (a), (c) + (hw) - (a), f))
    vec3 wallC = tint * grain * (hint == 7 || hint == 8 ? 0.95 + 0.1 * hh : 0.84 + 0.3 * hh);
    vec3 trim = vec3(0.78, 0.76, 0.7);
    vec3 glassC = mix(vec3(0.06, 0.07, 0.085), vec3(0.2, 0.24, 0.28), 0.25 + 0.5 * smoothstep(0.0, 1.0, fy) * fract(sd * 2.2 + hh));
    vec3 c = wallC;
    float win = 0.0, cover = 0.25;
    if (hint == 5) {
      // --- Beacon Hill rowhouse ---
      float ww = 0.19, y0 = 0.2, y1 = 0.82;
      float wx = dBand(bu, 0.5, ww, ax);
      float wy = dBand(fy, (y0 + y1) * 0.5, (y1 - y0) * 0.5, ay);
      float shut = (dBand(bu, 0.5 - ww - 0.085, 0.075, ax) + dBand(bu, 0.5 + ww + 0.085, 0.075, ax)) * wy;
      float lintel = dBand(bu, 0.5, ww + 0.03, ax) * dBand(fy, y1 + 0.04, 0.035, ay);
      float sill = dBand(bu, 0.5, ww + 0.02, ax) * dBand(fy, y0 - 0.02, 0.02, ay);
      vec3 shutC = hh < 0.65 ? vec3(0.025, 0.027, 0.025) : vec3(0.03, 0.07, 0.045);
      bool ground = fl < 0.5;
      float doorBay = hh < 0.5 ? 0.0 : 2.0;
      float isDoor = ground && abs(bi - doorBay) < 0.5 ? 1.0 : 0.0;
      float door = isDoor * dBand(bu, 0.5, 0.2, ax) * dBand(fy, 0.48, 0.38, ay);
      float surround = isDoor * dBand(bu, 0.5, 0.27, ax) * dBand(fy, 0.5, 0.44, ay) - door;
      float step_ = ground ? dBand(fy, 0.05, 0.05, ay) * dBand(mu, 0.5, 0.5, 0.0) : 0.0;
      win = wx * wy * (1.0 - isDoor);
      vec3 doorC = hh < 0.3 ? vec3(0.02, 0.025, 0.022) : hh < 0.6 ? vec3(0.03, 0.08, 0.05) : hh < 0.8 ? vec3(0.22, 0.04, 0.03) : vec3(0.03, 0.04, 0.09);
      c = mix(c, shutC, shut * (1.0 - isDoor));
      c = mix(c, trim, clamp(lintel + sill, 0.0, 1.0) * (1.0 - isDoor));
      c = mix(c, trim * 0.98, max(surround, 0.0));
      c = mix(c, doorC, door);
      c = mix(c, vec3(0.5, 0.49, 0.47), step_ * (1.0 - door)); // granite step / basement course
      float party = 1.0 - smoothstep(0.0, ax * 1.2 / nb + 0.006, min(mu, 1.0 - mu));
      c *= 1.0 - 0.35 * party;
      cover = 0.24;
    } else if (hint == 6) {
      // --- Back Bay brownstone / bowfront ---
      bool bow = hh > 0.3;
      float b0 = 0.24, b1 = 0.96;
      float inBow = bow ? dBand(mu, (b0 + b1) * 0.5, (b1 - b0) * 0.5, ax / nb) : 0.0;
      float bx = clamp((mu - (b0 + b1) * 0.5) / ((b1 - b0) * 0.5), -1.0, 1.0);
      bowN = inBow * bx * 0.85 * (1.0 - far);
      c *= 1.0 - 0.18 * inBow * bx * bx;
      // windows: three across the bow (or the flat front), the door in the strip beside the bow
      float wb = bow ? clamp((mu - b0) / (b1 - b0), 0.0, 0.999) * 3.0 : sx;
      float wu = fract(wb);
      float ww = 0.25, y0 = 0.16, y1 = 0.84;
      float inWinZone = bow ? step(b0, mu) * step(mu, b1) : 1.0;
      float wx = dBand(wu, 0.5, ww, ax * 1.3) * inWinZone;
      float wy = dBand(fy, (y0 + y1) * 0.5, (y1 - y0) * 0.5, ay);
      float lintel = dBand(wu, 0.5, ww + 0.05, ax) * dBand(fy, y1 + 0.05, 0.04, ay) * inWinZone;
      bool basement = vY < baseH;
      vec3 stoneC = mix(wallC, vec3(0.3, 0.22, 0.17), 0.45);
      // slate mansard with dormers on the top storey of most houses
      float dTopM = vTop - vY;
      bool mansard = hh > 0.38 && vTop > 0.9 && dTopM < flH * 0.95;
      if (basement) {
        c = stoneC * (0.9 + 0.1 * step(0.5, fract(vY / 0.045)));
        float bwin = dBand(wu, 0.5, 0.2, ax) * dBand(vY / baseH, 0.55, 0.25, ay * 2.0) * inWinZone;
        float door = (bow ? dBand(mu, 0.11, 0.07, ax / nb) : step(bi, 0.5) * dBand(bu, 0.5, 0.25, ax)) * step(vY, baseH);
        win = bwin;
        c = mix(c, vec3(0.06, 0.04, 0.03), door * (1.0 - bwin));
      } else if (mansard) {
        c = vec3(0.13, 0.135, 0.15) * (0.92 + 0.12 * step(0.5, fract(vY / 0.03))); // slate courses
        float dorm = dBand(wu, 0.5, 0.2, ax) * dBand(fy, 0.48, 0.24, ay) * inWinZone;
        c = mix(c, trim * 0.9, dBand(wu, 0.5, 0.27, ax) * dBand(fy, 0.48, 0.3, ay) * inWinZone);
        win = dorm;
      } else {
        float door = (bow ? dBand(mu, 0.11, 0.07, ax / nb) : step(bi, 0.5) * dBand(bu, 0.5, 0.25, ax)) * step(fl, 0.5) * dBand(fy, 0.45, 0.4, ay);
        win = wx * wy * (1.0 - door);
        c = mix(c, trim * mix(vec3(1.0), wallC * 1.6, 0.25), lintel);
        c = mix(c, vec3(0.05, 0.035, 0.025), door);
      }
      cover = 0.3;
    } else if (hint == 7) {
      // --- waterfront warehouse ---
      float pier = 1.0 - dBand(mu, 0.5, 0.36, ax);
      c = mix(c, wallC * 1.08, pier);
      float hwW = 0.15 * modW, top = flH * 0.74, spring = top - hwW * 0.55;
      float dx = (mu - 0.5) * modW, dy = fy * flH;
      bool ground = fl < 0.5;
      float aaW = ax * modW * 1.5;
      if (ground) { hwW = 0.3 * modW; top = flH * 0.88; spring = top - hwW; }
      float bottom = ground ? 0.0 : flH * 0.2;
      float rect = dBand(dx, 0.0, hwW, aaW) * smoothstep(bottom - aaW, bottom + aaW, dy) * (1.0 - step(spring, dy));
      float rr = length(vec2(dx, (dy - spring) * (ground ? 1.0 : 1.8)));
      float arch = step(spring, dy) * (1.0 - smoothstep(hwW - aaW, hwW + aaW, rr));
      win = clamp(rect + arch, 0.0, 1.0);
      float lint = step(spring, dy) * (1.0 - smoothstep(hwW + 0.035 - aaW, hwW + 0.035 + aaW, rr)) * (1.0 - win);
      c = mix(c, mix(trim, wallC * 0.75, step(0.5, length(tint - vec3(dot(tint, vec3(0.333)))) * 10.0)), lint * 0.7);
      float course = dBand(fy, 0.02, 0.02, ay);
      c = mix(c, trim * 0.92, course * (1.0 - win));
      if (vY < 0.09) c = vec3(0.5, 0.49, 0.46) * grain; // granite base
      cover = 0.22;
    } else if (hint == 8) {
      // --- granite pier-and-spandrel tower ---
      if (vY < baseH) {
        float pierL = 1.0 - dBand(mu, 0.5, 0.36, ax);
        win = (1.0 - pierL) * step(0.03, vY);
        c = wallC * 0.9;
      } else {
        float pierW = 0.18 + 0.1 * fract(sd * 4.1);
        float pier = 1.0 - dBand(mu, 0.5, 0.5 - pierW, ax);
        float spand = 1.0 - dBand(fy, 0.6, 0.36, ay);
        win = (1.0 - pier) * (1.0 - spand);
        c = mix(wallC * 0.9, wallC * 1.06, pier);
        c *= 1.0 - 0.25 * (1.0 - pier) * spand * dBand(fy, 0.2, 0.04, ay); // shadowed recess line
      }
      glassC = mix(vec3(0.05, 0.07, 0.09), vec3(0.16, 0.22, 0.28), fract(sd * 3.7));
      cover = 0.42;
    } else if (hint == 10) {
      // --- suburban house (Building.skin 1.96) ---
      // painted / vinyl lap siding in the building's colour, white trim, double-hung windows on a 3.4–4.2 m
      // module (black / green / blue shutters on a third of the houses), one front door and a panelled
      // double garage door per house, a brick wainscot on a quarter of them (the 1960s–90s ranch /
      // colonial stock of the neighbourhood)
      float hs = fract(sd * 5.3);
      wallC = tint * (0.95 + 0.1 * fract(sd * 7.1));
      float sFl = 0.29;
      float gy2 = vY / sFl, fl2 = floor(gy2), fy2 = fract(gy2);
      float mW = 0.34 + 0.08 * fract(sd * 2.7);
      float hx2 = vFac.x / mW + fract(sd * 3.3);
      float mi2 = floor(hx2), mu2 = fract(hx2);
      float hm = cityHash(vec3(mi2, sd * 23.0, 7.0));
      vec2 aw2 = max(fwidth(vec2(hx2, gy2)), vec2(1e-4));
      float lapV = vY / 0.02, lw = max(fwidth(lapV), 1e-4);
      float lapSh = (1.0 - smoothstep(0.0, 0.22 + lw, fract(lapV))) * (1.0 - smoothstep(0.25, 0.8, lw)); // course shadow lines, gone when sub-pixel
      c = wallC * (1.0 - 0.13 * lapSh);
      bool ground = fl2 < 0.5;
      if (hs < 0.26 && vY < 0.085) c = fDay * vec3(0.92, 0.8, 0.74); // brick wainscot (the facade photo's brick)
      float upper = step(0.45, vTop); // two-storey colonial vs ranch
      bool inWall = vY < vTop - 0.04 && (ground || upper > 0.5);
      float isDoor = ground && hm < 0.13 ? 1.0 : 0.0;
      float isGar = ground && hm >= 0.13 && hm < 0.27 && hs > 0.08 ? 1.0 : 0.0;
      float wwH = 0.046 / mW;
      float wx = dBand(mu2, 0.5, wwH, aw2.x), wy = dBand(fy2, 0.56, 0.23, aw2.y);
      float frameW = dBand(mu2, 0.5, wwH + 0.012 / mW, aw2.x) * dBand(fy2, 0.56, 0.27, aw2.y);
      float doorM = isDoor * dBand(mu2, 0.5, 0.05 / mW, aw2.x) * dBand(fy2, 0.37, 0.37, aw2.y);
      float doorT = isDoor * dBand(mu2, 0.5, 0.068 / mW, aw2.x) * dBand(fy2, 0.4, 0.42, aw2.y);
      float gw = min(0.45, 0.24 / mW);
      float garM = isGar * dBand(mu2, 0.5, gw, aw2.x) * dBand(fy2, 0.38, 0.38, aw2.y);
      float garT = isGar * dBand(mu2, 0.5, gw + 0.015 / mW, aw2.x) * dBand(fy2, 0.4, 0.42, aw2.y);
      float shut = hs > 0.4 && hs < 0.72 ? (dBand(mu2, 0.5 - wwH - 0.03 / mW, 0.018 / mW, aw2.x) + dBand(mu2, 0.5 + wwH + 0.03 / mW, 0.018 / mW, aw2.x)) * wy : 0.0;
      float plain = 1.0 - max(isDoor, isGar);
      if (inWall) {
        vec3 trimW = vec3(0.86, 0.85, 0.82);
        c = mix(c, trimW, (frameW - wx) * plain);
        vec3 shutC = hs < 0.5 ? vec3(0.03, 0.035, 0.035) : hs < 0.6 ? vec3(0.05, 0.12, 0.08) : vec3(0.06, 0.08, 0.15);
        c = mix(c, shutC, shut * plain);
        win = wx * wy * plain;
        c = mix(c, trimW, max(doorT - doorM, 0.0));
        vec3 doorC = hm < 0.04 ? vec3(0.35, 0.05, 0.04) : hm < 0.08 ? vec3(0.04, 0.06, 0.13) : hm < 0.11 ? vec3(0.03, 0.03, 0.03) : vec3(0.55, 0.45, 0.32);
        c = mix(c, doorC, doorM);
        c = mix(c, trimW * 0.97, max(garT - garM, 0.0));
        float panel = 1.0 - 0.25 * dBand(fract(fy2 / 0.19), 0.0, 0.08, aw2.y * 5.3);
        vec3 garC = (hm < 0.2 ? vec3(0.84, 0.83, 0.79) : vec3(0.72, 0.66, 0.56)) * panel;
        c = mix(c, garC, garM);
      }
      glassC = vec3(0.045, 0.05, 0.055) + 0.05 * fy2; // dark panes with a little sky at the top (no blue stained-glass strips)
      cover = 0.1;
    } else {
      // --- North End tenement ---
      float ww = nb > 2.5 ? 0.22 : 0.25, y0 = 0.24, y1 = 0.8;
      float wx = dBand(bu, 0.5, ww, ax);
      float wy = dBand(fy, (y0 + y1) * 0.5, (y1 - y0) * 0.5, ay);
      float lintel = dBand(bu, 0.5, ww + 0.04, ax) * dBand(fy, y1 + 0.04, 0.035, ay);
      float sill = dBand(bu, 0.5, ww + 0.03, ax) * dBand(fy, y0 - 0.02, 0.02, ay);
      win = wx * wy;
      c = mix(c, trim * 0.95, clamp(lintel + sill, 0.0, 1.0));
      // iron fire escape on about half the houses, above the shop floor
      if (hh > 0.5 && fl >= 1.0 && vTop - vY > flH * 0.6) {
        float span = dBand(mu, 0.5, 0.36, ax / nb);
        float deck = dBand(fy, 0.2, 0.018, ay) * span;
        float rail = dBand(fy, 0.42, 0.01, ay) * span;
        float post = dBand(fract(mu * 9.0), 0.5, 0.06, ax * 9.0 / nb) * step(0.2, fy) * step(fy, 0.42) * span;
        float lad = dBand(fract(mu * 1.4 + fy * (mod(fl, 2.0) < 0.5 ? 0.9 : -0.9)), 0.5, 0.03, ax * 1.4 / nb + ay) * span * step(0.21, fy); // zig-zag stairs
        float iron = clamp(deck + rail + post + lad * 0.8, 0.0, 1.0);
        c *= 1.0 - 0.3 * dBand(fy, 0.13, 0.06, ay) * span; // the deck's shadow
        c = mix(c, vec3(0.025, 0.025, 0.028), iron);
        win *= 1.0 - iron;
      }
      cover = 0.22;
    }
    #if R7
    // round 7: recessed openings on the rowhouse / tenement / house fronts (see r7Recess)
    float r7Sh = 0.0;
    if ((hint == 5 || hint == 9 || hint == 10) && far < 0.98 && win > 0.0) {
      float jj = 0.0;
      if (hint == 10) {
        vec2 hc = vec2(fract(vFac.x / (0.34 + 0.08 * fract(sd * 2.7)) + fract(sd * 3.3)), fract(vY / 0.29));
        vec2 ha = max(fwidth(vec2(vFac.x / (0.34 + 0.08 * fract(sd * 2.7)), vY / 0.29)), vec2(1e-4));
        r7Sh = r7Recess(hc, vec2(0.5, 0.56), vec2(0.046 / (0.34 + 0.08 * fract(sd * 2.7)), 0.23), vec2(0.34 + 0.08 * fract(sd * 2.7), 0.29), ha, 0.012, jj);
      } else {
        float wwR = hint == 5 ? 0.19 : (nb > 2.5 ? 0.22 : 0.25), y0R = hint == 5 ? 0.2 : 0.24, y1R = hint == 5 ? 0.82 : 0.8;
        r7Sh = r7Recess(vec2(bu, fy), vec2(0.5, (y0R + y1R) * 0.5), vec2(wwR, (y1R - y0R) * 0.5), vec2(modW / nb, flH), vec2(ax, ay), 0.03, jj);
      }
      jj *= 1.0 - far; r7Sh *= 1.0 - far; r7K *= 1.0 - far;
      win *= 1.0 - jj;
      c = mix(c, wallC * 0.9, jj);
    }
    #endif
    // gable-end triangles (above the wall top; their facade coordinate doesn't run along the wall): plain wall
    float gableEnd = step(vTop + 0.002, vY);
    win *= 1.0 - gableEnd; c = mix(c, wallC, gableEnd); bowN *= 1.0 - gableEnd;
    c = mix(c, glassC, win);
    #if R7
    c *= 1.0 - 0.6 * r7Sh * (1.0 - gableEnd);
    #endif
    vec3 meanC = mix(wallC, glassC, cover);
    diffuseColor.rgb = mix(c, meanC, far);
    winMask = mix(win, cover * 0.6, far);
    lit = win * step(0.62, cityHash(vec3(mi * 7.0 + floor(sx), fl, sd * 37.0)));
    litCell = vec2(mi * 7.0 + floor(sx), fl); litWin = mix(win, cover, far); litFar = far;
    lit = mix(winMask * 0.4, lit, 1.0 - far);
    #undef dBand
  }`;

export function createCityMaterial(
  opts: {
    floorH?: number;
    colW?: number;
    practicalFloor?: number;
    /** Which masonry facade sets (0 brick, 1 brick+stone, 2 grey stone) this locale draws from. */
    masonrySets?: number[];
    /** No ground-floor shops where world z < this (e.g. the school campus north of downtown Boston). */
    storefrontMinZ?: number;
    /**
     * Round 7b (the client, Dec 16: a campus building wore NYC shopfronts): ground-floor shops only inside these world xz
     * rects ([x0, z0, x1, z1]: the region's real retail districts). Outside NYC, campus / residential / civic
     * buildings get none. Unset: no limit (NYC).
     */
    storefrontRects?: [number, number, number, number][];
    /**
     * Individualised masonry (the client, Nov 25: the college town read as repeated/samey). Each building gets one
     * of three facade styles: the facade photo, a procedural punched-window grid, or collegiate-Gothic
     * bays (stone). Each has its own bay width, window proportions, floor height, sills, string courses,
     * plinth and colour jitter. On everywhere by default (the client, Nov 25: every scene, NYC included).
     */
    variety?: boolean;
    /** Draw both faces (sources whose wall winding isn't reliable: the DoITT meshes). */
    doubleSided?: boolean;
    /** District facade skins (wall kinds 1.5–1.9, Building.skin; Boston). Off: shader unchanged. */
    districtSkins?: boolean;
  } = {},
) {
  const msets = opts.masonrySets ?? [0, 1, 2];
  const shopRects = opts.storefrontRects && R7
    ? " && (" + (opts.storefrontRects.map(([x0, z0, x1, z1]) => `(vWxz.x > ${x0.toFixed(1)} && vWxz.x < ${x1.toFixed(1)} && vWxz.y > ${z0.toFixed(1)} && vWxz.y < ${z1.toFixed(1)})`).join(" || ") || "false") + ")"
    : "";
  const variety = opts.variety ?? true;
  const district = !!opts.districtSkins;
  const mMax = district ? "1.98" : "1.5"; // masonry kind range (district skins add 1.5–1.9, and 1.96: the suburban house)
  const pickSet = msets.map((v, i) => `${i ? "else " : ""}if (mi == ${i}) fset = ${v};`).join(" ");
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: opts.doubleSided ? DoubleSide : FrontSide });
  if (R7) m.userData.seedBias = true;
  const practical = (opts.practicalFloor ?? -99).toFixed(1);
  const floorH = (opts.floorH ?? 0.36).toFixed(3);
  const tex = {
    uDay0: pbr(SETS[0][0], "color"), uNrm0: pbr(SETS[0][0], "normal"), uNgt0: pbr(SETS[0][1], "color"),
    uDay1: pbr(SETS[1][0], "color"), uNrm1: pbr(SETS[1][0], "normal"), uNgt1: pbr(SETS[1][1], "color"),
    uDay2: pbr(SETS[2][0], "color"), uNrm2: pbr(SETS[2][0], "normal"), uNgt2: pbr(SETS[2][1], "color"),
    uDay3: pbr(SETS[3][0], "color"), uNrm3: pbr(SETS[3][0], "normal"),
    uRoof: pbr("Asphalt031", "color"),
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cityUniforms);
    // slots ({ value }) are bound by reference: the KTX2/JPEG texture swaps in when it loads
    for (const [k, t] of Object.entries(tex)) shader.uniforms[k] = t;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aBld; attribute vec3 aFac; attribute vec2 aTan;
        uniform float uP; uniform float uPolicy;
        varying vec3 vFac; varying float vY; varying float vTop; varying float vG;
        varying vec3 vTanV; varying vec3 vUpV; varying vec2 vWxz; varying float vPitch;
        float cityGrowth() {
          if (aBld.x < -0.5) return 1.0;
          float t = clamp((uP - aBld.x) / max(1e-5, aBld.y - aBld.x), 0.0, 1.0);
          t = t * t * (3.0 - 2.0 * t);
          return uPolicy > 0.0 ? t : 1.0 - t;
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float g = cityGrowth();
        transformed.y = aBld.z + (transformed.y - aBld.z) * g;
        vG = g; vY = transformed.y; vTop = aBld.z + (aBld.w - aBld.z) * g; vFac = aFac;
        // degenerate walls (zero-length edges in the source massing) carry aTan = 0: normalize(0)
        // is NaN, and one NaN pixel through bloom blacked out the whole frame (Midtown hold, Nov 25)
        vec3 tv = (modelViewMatrix * vec4(aTan.x, 0.0, aTan.y, 0.0)).xyz;
        vTanV = dot(tv, tv) > 1e-12 ? normalize(tv) : vec3(0.0);
        vUpV = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        vWxz = (modelMatrix * vec4(transformed, 1.0)).xz;
        vPitch = 1.0 - abs(objectNormal.y); // > 0 on pitched roof planes`,
      );
    // round 8: a fixed depth bias per building (../depthBias.ts): coplanar roofs / facades of two buildings stop z-fighting
    if (R7) shader.vertexShader = withSeedBias(shader.vertexShader, "aFac.z + aBld.w * 0.0731"); // seed + top: a building's parts of different heights too
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        ${R2_DEFINE}${R3_DEFINE}${R5_DEFINE}${R7_DEFINE}${R9_DEFINE}${R11_DEFINE}
        uniform float uNight;${R6 ? " uniform float uReflect;" : ""}
        uniform sampler2D uDay0, uNrm0, uNgt0, uDay1, uNrm1, uNgt1, uDay2, uNrm2, uNgt2, uDay3, uNrm3, uRoof; // at the 16-unit sampler limit with env + shadow maps: no more textures here
        vec2 litCell = vec2(0.0); float litWin = 0.0, litFar = 0.0, litKeep = 0.0; // round 7 night windows: the lit grid cell, its glass, sub-pixel
        float brickK = 0.0, brickJ = 0.0; // round 2: near-range brick weight / mortar (colour pass → normal pass)
        varying vec3 vFac; varying float vY; varying float vTop; varying float vG;
        varying vec3 vTanV; varying vec3 vUpV; varying vec2 vWxz; varying float vPitch;
        float cityHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        // box-filtered periodic pulse (1 on the last w of each unit period), averaged over a pixel footprint
        // d (in periods): exact coverage at any distance, converging to w — thin mullions / bands never
        // point-sample (the shimmer / moiré on curtain walls, bugs.md #58)
        float pulseI(float x, float w) { return floor(x) * w + clamp(fract(x) - (1.0 - w), 0.0, w); }
        float pulseAA(float x, float w, float d) { d = max(d, 1e-4); return (pulseI(x + 0.5 * d, w) - pulseI(x - 0.5 * d, w)) / d; }
        // roof variety (the client, Nov 25): pitched roofs get shingle courses; flat roofs get membrane
        // seams in a per-building direction + patched / re-roofed sections. Fades to 1 when sub-pixel.
        float roofDetail(float sd, vec2 xz, float y, float pitch, float k) {
          if (pitch > 0.05) {
            vec2 c = vec2(y / 0.028, 0.0);
            float w = max(fwidth(c.x), 1e-4);
            float course = 1.0 - pulseAA(c.x + 0.08, 0.08, w * 1.5); // shingle course shadow lines, box-filtered
            return mix(1.0, mix(0.82, 1.0, course), smoothstep(0.35, 0.12, w) * 0.8 * k + 0.0);
          }
          float a = fract(sd * 4.3) * 3.1416;
          vec2 d = vec2(cos(a), sin(a));
          vec2 q = vec2(dot(xz, d), dot(xz, vec2(-d.y, d.x)));
          float sw = 0.1 + 0.08 * fract(sd * 6.7);            // 1–1.8 m membrane rolls
          float sv = q.x / sw, wv = max(fwidth(sv), 1e-4);
          float seam = pulseAA(sv + 0.05, 0.05, wv * 1.5); // membrane seams, box-filtered (no crawl at distance)
          vec2 pc = floor(q / vec2(0.9 + 0.8 * fract(sd * 2.1), 0.7));
          float pt = cityHash(vec3(pc, sd * 17.0));
          float far = smoothstep(0.3, 0.7, wv);
          float tone = mix(1.0, 0.76 + 0.42 * pt, 0.6 * k);
          return mix(tone * (1.0 - 0.22 * seam), 1.0, far * 0.5);
        }
        #if R2
        // round 2: roofs weather unevenly: sun-bleached and stained patches, moss / algae streaks on pitched
        // roofs (down the slope), ponding stains on flat ones; 2–10 m scale so it reads from the air
        float rwN(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(cityHash(vec3(i, 1.0)), cityHash(vec3(i + vec2(1, 0), 1.0)), f.x), mix(cityHash(vec3(i + vec2(0, 1), 1.0)), cityHash(vec3(i + vec2(1, 1), 1.0)), f.x), f.y); }
        vec3 roofWeather(vec3 c, vec2 xz, float sd, float pitch) {
          float a = rwN(xz * 1.3 + sd * 7.0), b = rwN(xz * 4.1 + sd * 3.0);
          float stain = smoothstep(0.45, 0.85, a * 0.7 + b * 0.3);
          c *= 0.84 + 0.3 * a * (0.6 + 0.4 * b);
          vec3 moss = vec3(dot(c, vec3(0.33))) * vec3(0.78, 0.86, 0.7);
          c = mix(c, pitch > 0.05 ? moss : c * vec3(0.8, 0.8, 0.78), stain * 0.45);
          return c;
        }
        #endif
        #if R5
        // round 5: roofs as an oblique aerial photo shows them. The measured (orthophoto) colours already carry
        // the sun once, so lit again they read near-white; real flat roofs are mostly mid greys with a few dark
        // (EPDM / tar) and a few bright (white TPO) ones, dirtier toward drains, with rooftop-unit shadows.
        vec3 roofR5(vec3 c, vec2 xz, float sd, float pitch, bool measured) {
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          c *= (measured ? 0.74 : 0.78) / (1.0 + 1.1 * max(l - 0.25, 0.0)); // highlight roll-off (no paper-white roofs)
          float pick = fract(sd * 12.71);
          if (!measured && pitch < 0.05) c *= pick < 0.22 ? 0.55 : pick < 0.8 ? 0.85 + 0.2 * fract(sd * 3.3) : 1.12; // dark membrane · grey · white
          float dirt = rwN(xz * 0.9 + sd * 13.0) * 0.6 + rwN(xz * 3.7 + sd * 5.0) * 0.4;
          c *= 0.8 + 0.3 * dirt;                                   // uneven grime / ponding at 2–10 m
          c = mix(c, vec3(dot(c, vec3(0.333))) * vec3(1.0, 0.98, 0.95), 0.25); // weathered membranes lose their tint
          return c;
        }
        #endif
        #if R7
        // round 7 facade relief: windows are real openings. The view ray and the sun in facade coordinates (along the
        // wall, up, out of the wall); an opening recessed D into the wall shows its reveal (jamb / head / sill faces,
        // with their own normals, lit by the sun like any surface) where the ray hits the reveal before the glass, and
        // the head and the sunward jamb cast a shadow onto the inset glass. Ledges (sills) shadow the wall below them.
        vec3 r7V = vec3(0.0, 0.0, -1.0), r7S = vec3(0.0, 0.0, -1.0);
        vec3 r7N = vec3(0.0); float r7K = 0.0;
        float r7Blk = 0.5, r7Blk2 = 0.5; // round 7b (B4): the curtain-wall panel group's deflection (0..1, two axes)
        float r7Box(vec2 p, vec2 c, vec2 hw, vec2 a) { vec2 d = hw - abs(p - c); return clamp(d.x / a.x + 0.5, 0.0, 1.0) * clamp(d.y / a.y + 0.5, 0.0, 1.0); }
        // an opening [c ± hw] (cell coords) recessed D (units) in cells of s (units); a = AA width (cell units).
        // Returns the glass's shadow (0..1); jamb = where the reveal shows (and r7N / r7K take its normal)
        float r7Recess(vec2 f, vec2 c, vec2 hw, vec2 s, vec2 a, float D, out float jamb) {
          vec2 pv = f + r7V.xy * D / max(-r7V.z, 0.25) / s;
          float w = r7Box(f, c, hw, a);
          float g = r7Box(pv, c, hw, a);
          jamb = w * (1.0 - g);
          float sh = 0.0;
          if (r7S.z > 0.03) sh = w * g * (1.0 - r7Box(pv + r7S.xy * D / max(r7S.z, 0.2) / s, c, hw, a));
          // the reveal occludes the sky: the glass darkens toward the head and jambs whatever the sun does
          vec2 e = (hw - abs(pv - c)) * s;
          float occ = 1.0 - smoothstep(0.0, D * 3.0, min(e.x, e.y * 1.4));
          sh = max(sh, w * g * occ * 0.7);
          vec2 ex = (abs(pv - c) - hw) / max(hw, vec2(1e-3));
          r7N = ex.x > ex.y ? vec3(-sign(pv.x - c.x), 0.0, 0.35) : vec3(0.0, -sign(pv.y - c.y), 0.35);
          r7K = max(r7K, jamb);
          return sh;
        }
        // round 7 (A2): rooftop clutter on flat roofs, painted (no geometry, no draw calls): per 1.6-unit world cell,
        // maybe an HVAC unit / bulkhead (a galvanised box, a darker rim, its shadow cast along the sun: sw = the sun's
        // world xz per unit of height), and per 0.7-unit cell maybe a vent or skylight. Sub-pixel: the cell's mean.
        float r7Hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        vec3 roofKit(vec3 c, vec2 xz, float sd, float pitch, vec2 sw) {
          if (pitch > 0.05) return c;
          float px = length(fwidth(xz));
          float vis = 1.0 - smoothstep(0.06, 0.22, px);
          float busy = 0.35 + 0.5 * fract(sd * 23.7); // some roofs cluttered, some bare
          vec2 cell = floor(xz / 1.6), f = xz - cell * 1.6;
          float h1 = r7Hash(cell + sd), h2 = r7Hash(cell + sd + 3.1), h3 = r7Hash(cell + sd + 7.7);
          vec2 hw = vec2(0.16 + 0.3 * h2, 0.13 + 0.22 * h3);
          if (h3 > 0.8) hw = vec2(0.18, 0.18) + 0.08 * h1; // squarer stair / elevator bulkheads
          vec2 ctr = vec2(0.5) + vec2(h2, h1) * 0.6;
          float ht = 0.15 + 0.3 * h1;
          float on = step(h1, busy);
          float a = max(px, 1e-3);
          vec2 d = hw - abs(f - ctr);
          float box = on * clamp(min(d.x, d.y) / a + 0.5, 0.0, 1.0);
          vec2 ds = hw - abs(f + sw * ht - ctr);
          float shadow = on * clamp(min(ds.x, ds.y) / a + 0.5, 0.0, 1.0) * (1.0 - box);
          float rim = box * (1.0 - clamp((min(d.x, d.y) - 0.025) / a + 0.5, 0.0, 1.0));
          vec3 unit = mix(vec3(0.62, 0.63, 0.64), vec3(0.5, 0.48, 0.44), step(0.6, h2)) * (0.92 + 0.16 * r7Hash(cell * 1.3));
          // small vents / skylights / drains
          vec2 c2 = floor(xz / 0.7), f2 = xz - c2 * 0.7;
          float g = r7Hash(c2 + sd * 2.0);
          float sm = step(g, 0.3 * busy) * clamp((0.045 - length(f2 - 0.35)) / a + 0.5, 0.0, 1.0);
          vec3 o = mix(c, unit, box);
          o = mix(o, o * 0.55, rim * 0.6);
          o *= 1.0 - 0.62 * shadow;
          o = mix(o, g < 0.12 ? vec3(0.3, 0.36, 0.4) : vec3(0.18), sm);
          // the mean: ~busy x (box area) lighter, a little shadow
          vec3 mean = c * (1.0 - 0.12 * busy) + 0.08 * busy * unit;
          return mix(mean, o, vis);
        }
        // the wall's shadow under a ledge [c ± hw] standing P (units) proud of it
        float r7Ledge(vec2 f, vec2 c, vec2 hw, vec2 s, vec2 a, float P) {
          if (r7S.z <= 0.03) return 0.0;
          vec2 so = r7S.xy * P / max(r7S.z, 0.2) / s;
          return max(r7Box(f + so, c, hw, a), r7Box(f + so * 0.5, c, hw, a)) * (1.0 - r7Box(f, c, hw, a));
        }
        #endif
        void facade(int set, vec2 uv, out vec3 day, out vec3 nrm, out vec3 ngt) {
          if (set == 0) { day = texture(uDay0, uv).rgb; nrm = texture(uNrm0, uv).xyz; ngt = texture(uNgt0, uv).rgb; }
          else if (set == 1) { day = texture(uDay1, uv).rgb; nrm = texture(uNrm1, uv).xyz; ngt = texture(uNgt1, uv).rgb; }
          else if (set == 2) { day = texture(uDay2, uv).rgb; nrm = texture(uNrm2, uv).xyz; ngt = texture(uNgt2, uv).rgb; }
          else { day = texture(uDay3, uv).rgb; nrm = texture(uNrm3, uv).xyz; ngt = day; }
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vG < 0.02) discard; // flattened buildings would z-fight the street
        float kind = vFac.y; float sd = vFac.z;
        bool isWall = kind > 0.5;
        #if R7
        // the sun's world xz per unit of height (a rooftop unit's shadow falls where stepping toward the sun meets it)
        vec2 r7SunW = vec2(0.0);
        #if NUM_DIR_LIGHTS > 0
        { vec3 Lw = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz; r7SunW = Lw.xz / max(Lw.y, 0.15); }
        #endif
        #endif
        int fset = 3;
        // tagged material (OSM building:material, massingGeometry wallKind): 1.1 brick · 1.2 stone · 1.3 concrete · 1.4 metal
        int hint = kind <= ${mMax} ? int(floor((kind - 1.0) * 10.0 + 0.5)) : 0;
        if (kind <= ${mMax}) { int mi = int(floor(fract(sd * 3.17) * ${(msets.length - 0.001).toFixed(3)})); ${pickSet} }
        if (hint == 1) fset = fract(sd * 3.17) < 0.6 ? 0 : 1;
        else if (hint >= 2) fset = 2;
        ${district ? "if (hint >= 5) fset = hint == 8 || (hint == 7 && max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)) < 0.06) ? 2 : 0; // stone towers / granite warehouses: the grey-stone grain" : ""}
        ${district ? "float bowN = 0.0; // bowfront normal tilt (district skins)" : ""}
        float tile = fset == 3 ? ${SETS[3][2].toFixed(2)} : ${SETS[0][2].toFixed(2)};
        // per-building scale jitter: window rhythm / floor spacing differ building to building
        tile *= ${variety ? "0.78 + 0.5 * fract(sd * 5.71)" : "0.86 + 0.28 * fract(sd * 5.71)"};
        vec2 fuv = vec2(vFac.x / tile${variety ? " * (0.85 + 0.35 * fract(sd * 8.31))" : ""} + fract(sd * 13.1), vY / tile);
        int mstyle = 0; // masonry facade style: 0 photo · 1 punched windows · 2 collegiate-Gothic bays
        float glassStyle = floor(fract(sd * 7.37) * 3.0); // 0 grid · 1 vertical fins · 2 ribbon windows
        vec2 cwCell = vec2(0.0); float cwFrame = 1.0; vec2 cwW = vec2(1.0);
        vec3 fDay = vec3(0.0); vec3 fNrm = vec3(0.5, 0.5, 1.0); vec3 fNgt = vec3(0.0);
        float winMask = 0.0; float lit = 0.0; float practicalLit = 0.0; float storeSign = 0.0; float storeGlass = 0.0;
        vec3 tint = diffuseColor.rgb;
        if (isWall) {
          #if R7
          {
            float tl = dot(vTanV, vTanV);
            if (tl > 1e-6) {
              vec3 T = vTanV * inversesqrt(tl), U = normalize(vUpV);
              vec3 N = normalize(cross(U, T));
              if (dot(N, vViewPosition) < 0.0) N = -N;
              vec3 v = normalize(-vViewPosition);
              r7V = vec3(dot(v, T), dot(v, U), dot(v, N));
              #if NUM_DIR_LIGHTS > 0
              vec3 L = directionalLights[0].direction;
              r7S = vec3(dot(L, T), dot(L, U), dot(L, N));
              #endif
            }
          }
          #endif
          facade(fset, fuv, fDay, fNrm, fNgt);
          vec3 glow = max(fNgt - fDay, vec3(0.0));
          winMask = clamp(length(glow) * 2.2, 0.0, 1.0);
          if (fset == 3) {
            // --- procedural curtain wall: per-building module, floor height, style and glass tint ---
            float modW = 0.15 + 0.15 * fract(sd * 3.91);          // 1.5–3 m mullion module
            float flH = 0.36 + 0.06 * fract(sd * 2.33);           // 3.6–4.2 m floor to floor
            vec2 cw = vec2(vFac.x / modW, vY / flH);
            vec2 cwf = fract(cw), cww = max(fwidth(cw), vec2(1e-4));
            float mw = glassStyle == 1.0 ? 0.12 : 0.05;           // slim aluminium mullions; fins read heavier
            float spand = glassStyle == 2.0 ? 0.42 : glassStyle == 0.0 ? 0.16 : 0.06; // ribbon windows = deep spandrels
            // exactly filtered mullions (width mw at each module edge) and spandrel bands (bottom spand of
            // each floor): coverage over the pixel footprint, so sub-pixel lines average instead of crawl
            float vMull = pulseAA(cw.x + mw, mw, cww.x * 1.5);
            float hBand = pulseAA(cw.y + spand, spand, cww.y * 1.5);
            float frame = 1.0 - (1.0 - vMull) * (1.0 - hBand);
            float subpx = smoothstep(0.06, 0.2, max(cww.x, cww.y)); // panes approaching a few pixels: drop per-pane variation
            float hg = fract(sd * 9.13);
            // coated curtain-wall glass behaves like a thin tinted mirror: panes are high-metalness with
            // this colour as their reflectance (F0), so the HDRI reflects through a blue-green / bronze /
            // neutral / dark coating; plus the sky-gradient sheen in the emissive pass
            vec3 glassTint = hg < 0.3 ? vec3(0.26, 0.42, 0.5) : hg < 0.55 ? vec3(0.4, 0.33, 0.26) : hg < 0.8 ? vec3(0.3, 0.38, 0.46) : vec3(0.18, 0.22, 0.28);
            vec3 frameCol = hg < 0.3 ? vec3(0.66, 0.68, 0.7) : hg < 0.55 ? vec3(0.3, 0.25, 0.2) : vec3(0.74, 0.75, 0.77);
            // clean panes: per-pane reflection variation (panes are never perfectly coplanar), the
            // photo only a faint ghost — it made the glass read as a matte printed texture
            float pane = cityHash(vec3(floor(cw), sd * 53.0));
            float refl = dot(fDay, vec3(0.333));
            vec3 paneCol = glassTint * (0.9 + mix(0.12 * pane, 0.06, subpx) + 0.1 * refl);
            diffuseColor.rgb = mix(paneCol, frameCol, frame) * mix(vec3(1.0), tint * 1.5, 0.1);
            winMask = 1.0 - frame;
            cwCell = floor(cw); cwFrame = frame; cwW = cww;
            #if R7
            // round 7b (B4): panes are set in unitised panels that each sit a little off plane (a few bays by a couple
            // of floors): from the air the facade reflects as a patchwork of slightly different skies, not one sheet.
            // Kept at any distance (the groups are metres across), unlike the per-pane jitter
            r7Blk = cityHash(vec3(floor(cw.x / 4.0), floor(cw.y / 2.0), sd * 17.0));
            r7Blk2 = cityHash(vec3(floor(cw.x / 4.0) + 3.7, floor(cw.y / 2.0), sd * 29.0));
            diffuseColor.rgb *= mix(1.0, 0.82 + 0.36 * r7Blk, winMask);
            #endif
            #if R11
            {
              // round 11: mullion depth. The panes sit D behind the mullion / transom caps (fins: deeper): the caps'
              // side faces show by parallax on the viewer's side of each pane, lit or shaded by the sun, and the caps throw
              // a thin shadow line across the glass away from the sun. Only where the panes are big on screen.
              float near11 = 1.0 - smoothstep(0.04, 0.1, max(cww.x, cww.y)); // panes over ~10 px: the street-level close range
              if (near11 > 0.0) {
                vec2 fr = fract(cw + 1.5 * vec2(mw, spand));
                vec2 phw = 0.5 * (vec2(1.0) - vec2(mw, spand));
                // at grazing views the reveals would cover most of each pane (striped walls): the depth eases off there
                float D = (glassStyle == 1.0 ? 0.04 : 0.018 + 0.012 * fract(sd * 5.3)) * smoothstep(0.15, 0.55, -r7V.z);
                float jj = 0.0;
                float sh = r7Recess(fr, vec2(0.5), phw, vec2(modW, flH), cww * 1.5, D, jj);
                float lit = clamp(dot(normalize(r7N), r7S) * 1.6, 0.0, 1.0);
                diffuseColor.rgb = mix(diffuseColor.rgb, frameCol * (0.45 + 0.45 * lit), jj * near11);
                diffuseColor.rgb *= 1.0 - 0.55 * sh * near11 * (1.0 - jj);
                winMask *= 1.0 - 0.6 * jj * near11; // the reveal is metal, not glass (keeps a little of the panes' sheen)
                cwFrame = max(cwFrame, jj * near11);
              }
            }
            #endif
          } else {
            // masonry: strong per-building material families (brick reds / browns / tans, limestone, grey stone)
            float hm = fract(sd * 4.77);
            vec3 fam = hm < 0.3 ? vec3(1.08, 0.86, 0.78) : hm < 0.5 ? vec3(0.88, 0.78, 0.7) : hm < 0.7 ? vec3(1.12, 1.06, 0.95) : hm < 0.85 ? vec3(1.2, 1.17, 1.1) : vec3(0.92, 0.94, 0.97);
            // tagged materials pick a matching family: brick reds/browns · limestone/granite · concrete · white metal panel
            if (hint == 1) fam = hm < 0.45 ? vec3(1.08, 0.86, 0.78) : hm < 0.75 ? vec3(0.88, 0.78, 0.7) : vec3(1.15, 1.02, 0.84);
            else if (hint == 2) fam = hm < 0.5 ? vec3(1.14, 1.08, 0.97) : vec3(1.0, 0.99, 0.98);
            else if (hint == 3) fam = hm < 0.5 ? vec3(1.12, 1.1, 1.05) : vec3(0.98, 0.98, 0.97);
            else if (hint == 4) fam = vec3(1.32, 1.32, 1.3);
            ${variety ? `fam *= 1.0 + 0.14 * (vec3(fract(sd * 21.7), fract(sd * 31.3), fract(sd * 17.9)) - 0.5); // no two neighbours share a tone` : ""}
            diffuseColor.rgb = fDay * fam * mix(vec3(1.0), tint * 1.55, hint > 0 ? 0.12 : 0.3);
            ${variety ? (district ? "if (hint < 5) " : "") + VARIETY : ""}
            ${district ? DISTRICT : ""}
            // dark-anodised metal grid (dec3, the Prudential; DARK_METAL_LUM): charcoal aluminium frames on a fine,
            // exactly filtered window grid instead of the pale panel
            if (hint == 4 && dot(tint, vec3(0.2126, 0.7152, 0.0722)) < ${DARK_METAL_LUM.toFixed(3)}) {
              vec2 dg = vec2(vFac.x / 0.155, vY / 0.37);               // 1.55 m module, 3.7 m floors
              vec2 dgw = max(fwidth(dg), vec2(1e-4));
              float dFrame = 1.0 - (1.0 - pulseAA(dg.x + 0.2, 0.2, dgw.x * 1.5)) * (1.0 - pulseAA(dg.y + 0.3, 0.3, dgw.y * 1.5));
              float dSub = smoothstep(0.06, 0.2, max(dgw.x, dgw.y));
              float dPane = cityHash(vec3(floor(dg), sd * 53.0));
              vec3 dGlass = vec3(0.05, 0.054, 0.058) * (0.9 + mix(0.25 * dPane, 0.12, dSub) + 0.15 * dot(fDay, vec3(0.333)));
              diffuseColor.rgb = mix(dGlass, tint * 2.6, dFrame);
              winMask = (1.0 - dFrame) * 0.6;
            }
            // cornice: a lighter stone band with a shadow line just under the roof edge
            float dTop = vTop - vY;
            float cfw2 = max(fwidth(vY), 1e-4);
            float cornice = smoothstep(0.16 + cfw2, 0.16 - cfw2, dTop) * step(1.2, vTop);
            float shadowLine = smoothstep(0.2 + cfw2, 0.2 - cfw2, dTop) - cornice;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.74, 0.66) * fam, cornice * 0.85);
            diffuseColor.rgb *= 1.0 - 0.45 * clamp(shadowLine, 0.0, 1.0);
            winMask *= 1.0 - cornice;
            #if R9
            {
              // round 9 (E): the tripartite pre-war street wall: a 2–3 storey base above the shops (often limestone under
              // brick, rusticated: deep horizontal joints), a projecting belt course with its shadow line on top of it,
              // and an attic string course two storeys under the cornice; the shaft a touch sootier toward the street
              float bw = max(fwidth(vY), 1e-4);
              float tall = step(2.6, vTop);
              float baseTop = (0.82 + 0.34 * fract(sd * 5.31)) * tall;
              float inBase = smoothstep(baseTop + bw, baseTop - bw, vY) * step(0.44, vY);
              float limeBase = step(0.45, fract(sd * 2.71)) * (hm < 0.5 ? 1.0 : 0.4);
              vec3 lime = vec3(0.86, 0.82, 0.74) * (0.92 + 0.12 * fract(sd * 6.1));
              float rj = 1.0 - pulseAA(vY / 0.062 + 0.1, 0.1, bw / 0.062 * 1.5); // rustication joints every 0.62 m
              vec3 baseC = mix(diffuseColor.rgb, lime * mix(vec3(1.0), fDay / max(dot(fDay, vec3(0.333)), 0.05), 0.25), limeBase);
              baseC *= mix(1.0, 0.72 + 0.28 * rj, mix(0.5, 1.0, limeBase) * smoothstep(0.5, 0.15, bw / 0.062));
              diffuseColor.rgb = mix(diffuseColor.rgb, baseC, inBase * (1.0 - winMask * 0.8));
              // belt courses: base top and attic (lighter stone, a dark shadow line under the projection)
              float atticY = vTop - 0.62 - 0.12 * fract(sd * 4.3);
              float beltB = (smoothstep(baseTop - 0.05 - bw, baseTop - 0.05 + bw, vY) - smoothstep(baseTop - bw, baseTop + bw, vY)) * tall;
              float beltA = (smoothstep(atticY - bw, atticY + bw, vY) - smoothstep(atticY + 0.04 - bw, atticY + 0.04 + bw, vY)) * step(3.2, vTop) * step(0.35, fract(sd * 8.9));
              float belt = clamp(beltB + beltA, 0.0, 1.0);
              float shB = (smoothstep(baseTop - 0.085 - bw, baseTop - 0.085 + bw, vY) - smoothstep(baseTop - 0.05 - bw, baseTop - 0.05 + bw, vY)) * tall;
              float shA = (smoothstep(atticY - 0.035 - bw, atticY - 0.035 + bw, vY) - smoothstep(atticY - bw, atticY + bw, vY)) * step(3.2, vTop) * step(0.35, fract(sd * 8.9));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.77, 0.7) * mix(vec3(1.0), fam, 0.4), belt * 0.85);
              diffuseColor.rgb *= 1.0 - 0.4 * clamp(shB + shA, 0.0, 1.0);
              winMask *= 1.0 - belt;
              // city soot: the lower shaft darker and a little browner than the sun-bleached upper floors
              float up9 = smoothstep(0.4, max(vTop, 1.0), vY);
              diffuseColor.rgb *= mix(vec3(0.9, 0.88, 0.86), vec3(1.03), up9);
            }
            #endif
            #if R5
            {
              // round 5 weathering, what the eye reads first on a real masonry wall after the windows:
              // rain streaks washing down from every sill and from the parapet (narrow, uneven, fading downward),
              // soot under the cornice, and broad patchy discolouration; all box-filtered by distance
              float su = vFac.x / 0.045 + sd * 31.0;
              float sw = max(fwidth(su), 1e-4);
              float col = cityHash(vec3(floor(su), sd * 7.0, 5.0));
              float streakLen = 0.12 + 0.5 * cityHash(vec3(floor(su), sd, 9.0));
              float fy = fract(vY / 0.35 + fract(sd * 3.9));        // position within a storey (sill at the top)
              float streak = step(0.62, col) * smoothstep(1.0 - streakLen, 1.0, fy) * (0.5 + 0.5 * col);
              streak = mix(streak, 0.1, smoothstep(0.4, 1.2, sw));  // sub-pixel streaks: their mean
              float runoff = smoothstep(0.9, 0.0, dTop) * (0.55 + 0.45 * rwN(vec2(su * 0.18, 0.0)));
              float patchy = rwN(vec2(vFac.x, vY) * 1.7 + sd * 11.0);
              float grime = clamp(0.34 * streak + 0.28 * runoff * step(1.2, vTop) + 0.22 * (patchy - 0.5), -0.12, 0.5);
              diffuseColor.rgb *= 1.0 - grime * (1.0 - winMask);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.96, 0.94, 0.9), grime);
            }
            #endif
          }
          if (fset == 3) {
            // lit panes follow the curtain-wall grid (whole offices: a few modules on a floor)
            vec3 cell = vec3(floor(cwCell.x / 3.0), cwCell.y, sd * 91.0);
            lit = step(0.88, cityHash(cell)) * (0.35 + 0.4 * cityHash(cell + 7.0)) * (1.0 - cwFrame);
            // sub-pixel modules: the pattern's mean instead of sparkle
            lit = mix(0.03, lit, smoothstep(0.2, 0.06, max(cwW.x, cwW.y)));
            litFar = smoothstep(0.06, 0.2, max(cwW.x, cwW.y));
            litCell = vec2(floor(cwCell.x / 3.0), cwCell.y); litWin = mix(1.0 - cwFrame, 0.7, litFar);
          } else if (mstyle == 0) {
            vec2 cuv = fuv * vec2(5.0, 7.0);
            lit = winMask * step(0.55, cityHash(vec3(floor(cuv), sd * 37.0)));
            vec2 cfw = fwidth(cuv);
            lit = mix(winMask * 0.45, lit, smoothstep(0.6, 0.3, max(cfw.x, cfw.y)));
            litCell = floor(cuv); litWin = lit; litKeep = 1.0; // photo facades: round 6's lit pattern (the mask can cover a whole glass wall)
          }
          // --- ground-floor storefronts (per-shop segments): glass, mullions, sign band, awnings ---
          if (vY < 0.46 && vTop > 0.9 && vWxz.y > ${(opts.storefrontMinZ ?? -1e9).toFixed(1)}${district ? " && (hint < 5 || hint == 9)" : ""}${shopRects}) {
            #if R11
            vec3 preShop = diffuseColor.rgb; // the facade's own masonry (round 11: the shopfront piers are of it)
            #endif
            float seg = floor(vFac.x / 0.85 + sd * 17.0);
            float h = cityHash(vec3(seg, sd * 13.0, 3.0));
            float u = fract(vFac.x / 0.85 + sd * 17.0);
            vec3 signCol = 0.5 + 0.5 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
            // a third of shops get neutral fascias (black / bronze / cream); the rest muted colour
            float hn = cityHash(vec3(seg, sd * 7.0, 11.0));
            signCol = hn < 0.33 ? mix(vec3(0.06), vec3(0.75, 0.68, 0.55), step(0.16, hn)) : mix(vec3(0.5), signCol, 0.65);
            #if R11
            {
              // round 11: painted fascias by day (black, bottle green, oxblood, navy, bronze, cream, grey, a few muted
              // colours), not a hue wheel; after dusk the lit-sign colour comes back (the street's night glow is unchanged)
              float hp = cityHash(vec3(seg, sd * 5.0, 17.0));
              vec3 paint = hp < 0.2 ? vec3(0.045) : hp < 0.32 ? vec3(0.05, 0.11, 0.07) : hp < 0.42 ? vec3(0.24, 0.06, 0.05)
                         : hp < 0.52 ? vec3(0.05, 0.07, 0.14) : hp < 0.62 ? vec3(0.24, 0.17, 0.1) : hp < 0.74 ? vec3(0.68, 0.63, 0.53)
                         : hp < 0.84 ? vec3(0.34, 0.34, 0.33) : mix(vec3(0.4), signCol, 0.35);
              signCol = mix(paint, signCol, smoothstep(0.3, 0.9, uNight));
            }
            #endif
            if (vY > 0.36) {
              // sign band over the shop
              diffuseColor.rgb = mix(signCol * 0.55, vec3(0.08), step(0.94, u) + step(u, 0.06));
              storeSign = 1.0 - step(0.94, u) - step(u, 0.06);
            } else if (h > 0.45 && vY > 0.31) {
              // striped awning
              diffuseColor.rgb = mix(signCol * 0.7, vec3(0.92, 0.9, 0.85), step(0.5, fract(u * 6.0)));
            } else {
              // shop glass with mullions; warm interior shows at dusk
              float mull = step(0.96, fract(u * 3.0)) + step(vY, 0.03) + step(0.3, vY) * step(vY, 0.315);
              diffuseColor.rgb = mix(vec3(0.07, 0.08, 0.09), vec3(0.18, 0.18, 0.17), clamp(mull, 0.0, 1.0));
              storeGlass = 1.0 - clamp(mull, 0.0, 1.0);
            }
            if (fset == 3) { diffuseColor.rgb = mix(vec3(0.1, 0.11, 0.12), vec3(0.75, 0.73, 0.7), step(0.9, fract(u * 4.0))); storeSign = 0.0; storeGlass = 0.7; }
            #if R11
            else {
              // round 11: storefront depth (no lettering anywhere). Each shop is a bay between two masonry piers, its
              // plate glass, door and stall riser set back ~0.4 m under the fascia: the piers' reveals show by parallax, the
              // fascia and the sunward pier shade the glass, and an awning throws its shadow down the window below it.
              float su = vFac.x / 0.85 + sd * 17.0;
              vec2 sf = vec2(fract(su), vY / 0.36);
              vec2 sa = max(fwidth(vec2(su, vY / 0.36)), vec2(1e-4));
              float nearS = 1.0 - smoothstep(0.15, 0.4, max(sa.x, sa.y));
              if (vY < 0.36 && nearS > 0.0) {
                // piers: the building's own masonry, or (a third of the buildings) dark-painted cast iron
                vec3 wallS = fract(sd * 3.7) < 0.33 ? vec3(0.07, 0.075, 0.07) : preShop * (0.95 + 0.15 * fract(sd * 5.9));
                float pier = 1.0 - smoothstep(0.06 - sa.x, 0.06 + sa.x, min(sf.x, 1.0 - sf.x));
                float jj = 0.0;
                float sh = r7Recess(sf, vec2(0.5, 0.5), vec2(0.44, 0.5), vec2(0.85, 0.36), sa, 0.04, jj);
                float awn = h > 0.45 ? r7Ledge(sf, vec2(0.5, 0.93), vec2(0.5, 0.07), vec2(0.85, 0.36), sa, 0.1) : 0.0;
                // the door: a darker leaf in the middle of most bays, its transom above
                float door = step(0.3, h) * (1.0 - smoothstep(0.075 - sa.x, 0.075 + sa.x, abs(sf.x - 0.5 - 0.18 * (fract(h * 7.0) - 0.5)))) * (1.0 - smoothstep(0.75 - sa.y, 0.75 + sa.y, sf.y));
                vec3 c = diffuseColor.rgb;
                c = mix(c, vec3(0.05, 0.045, 0.04), door * 0.7 * (1.0 - pier));
                c = mix(c, wallS * 0.78, jj);                         // the pier's return / the fascia's soffit
                c = mix(c, wallS, pier * (1.0 - jj));
                c *= 1.0 - 0.6 * max(sh, awn) * (1.0 - pier);
                diffuseColor.rgb = mix(diffuseColor.rgb, c, nearS);
                storeGlass *= 1.0 - max(pier, jj) * nearS;
                r7K *= nearS;
              }
              if (h > 0.45 && vY > 0.31 && vY <= 0.36) {
                // the awning's slope: lit along its top, its valance a darker band at the front edge
                float ay = (vY - 0.31) / 0.05;
                diffuseColor.rgb *= mix(0.72, 1.08, smoothstep(0.0, 0.9, ay)) * (1.0 - 0.25 * (1.0 - smoothstep(0.12, 0.2, ay)));
              }
            }
            #endif
          }
          #if R9
          // round 9 (A): low pitched houses (under ~10 m) take their own painted / brick colour (the vertex colour, a
          // siding / brick palette for the suburbs' houses), keeping the facade's light-and-shade detail: every
          // block was one beige family
          if (vTop < 1.0) {
            float hl = dot(diffuseColor.rgb, vec3(0.333));
            diffuseColor.rgb = mix(diffuseColor.rgb, tint * clamp(hl / 0.3, 0.7, 1.25), 0.7 * (1.0 - winMask));
          }
          #endif
          #if R7
          // round 7: sky occlusion in the canyon: the lower storeys of a tall street wall see little sky (the darkening
          // climbs with the building's height), plus the contact shade at the foot
          diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.9 + 0.3 * min(vTop, 6.0), vY)) * mix(0.8, 1.0, smoothstep(0.0, 0.25, vY));
          #else
          diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 0.9, vY)); // ground-contact AO
          #endif
          practicalLit = max(winMask, 0.35) * step(abs(floor(vY / ${floorH}) - ${practical}), 0.1);
        } else if (kind < -1.5) {
          // round 7h: hero trim (KIND_TRIM: the Blender heroes' fins, ledges, parapets, rooftop plant): the baked albedo x AO
          // as is; KIND_TRIM_LIT (a tower's top coping) takes a warm floodlight wash after dusk, the lit crowns of Midtown
          diffuseColor.rgb = tint;
          #if R11
          if (kind > -2.35 && kind < -2.05) {
            // round 11: the DoITT cornices (nyc/doittCornice.ts). Their kind carries the place in the profile (0 the
            // bed mould's foot, 1 the coping): modillion brackets under the crown, a dentil course on the bed mould, the
            // cyma's lit lip and its shadow line, drawn on the plain faces, box-filtered (their mean once sub-pixel)
            float pv = clamp((-2.1 - kind) / 0.2, 0.0, 1.0);
            vec3 nW = inverseTransformDirection(normalize(vNormal), viewMatrix);
            float uu = vFac.x, uw = max(fwidth(uu), 1e-5);
            float pw = max(fwidth(pv), 1e-4);
            float modl = pulseAA(uu / 0.055 + fract(sd * 7.0), 0.55, uw / 0.055 * 1.5);   // gaps between modillions
            float dent = pulseAA(uu / 0.022 + fract(sd * 3.0), 0.45, uw / 0.022 * 1.5);   // gaps between dentils
            float k = 1.0;
            if (nW.y < -0.5) k = 1.4 * (1.0 - 0.42 * modl);                                // soffit: the brackets' undersides (+ the street's bounce light)
            else if (nW.y < 0.5) {
              float inMod = smoothstep(0.36 - pw, 0.36 + pw, pv) * (1.0 - smoothstep(0.52 - pw, 0.52 + pw, pv));
              float inDen = smoothstep(0.1 - pw, 0.1 + pw, pv) * (1.0 - smoothstep(0.28 - pw, 0.28 + pw, pv));
              float cymaSh = smoothstep(0.6 - pw, 0.6 + pw, pv) * (1.0 - smoothstep(0.66 - pw, 0.66 + pw, pv));
              float lip = smoothstep(0.84 - pw, 0.84 + pw, pv);
              k = (1.0 - 0.45 * modl * inMod) * (1.0 - 0.35 * dent * inDen) * (1.0 - 0.3 * cymaSh) * (1.0 + 0.1 * lip);
              k *= mix(0.8, 1.0, smoothstep(0.0, 0.35, pv));                               // the bed mould in the crown's shade
            } else k = 0.86 + 0.1 * fract(sd * 9.0);                                        // the coping: weathered
            diffuseColor.rgb = tint * k;
          }
          #endif
          if (kind < -2.5) totalEmissiveRadiance += vec3(1.0, 0.82, 0.6) * tint * 0.55 * smoothstep(0.35, 1.0, uNight);
        } else if (kind < -0.5) {
          // measured roof (USGS orthoimagery): the aerial colour IS the albedo; the asphalt texture
          // only adds relative detail (normalised by its own mean, so it can't shift the colour)
          vec3 tx = texture(uRoof, vWxz * 0.35).rgb;
          vec3 txMean = max(textureLod(uRoof, vec2(0.5), 9.0).rgb, vec3(0.04));
          vec3 detail = mix(vec3(1.0), tx / txMean, 0.45);
          float l = dot(tint, vec3(0.299, 0.587, 0.114));
          vec3 toy = mix(vec3(l), tint, ${ROOF_SAT.toFixed(2)}); // a touch more saturated (miniature paint)
          diffuseColor.rgb = clamp(toy * ${ROOF_GAIN.toFixed(2)} * detail, 0.0, 0.9);
          diffuseColor.rgb *= roofDetail(sd, vWxz, vY, vPitch, 0.9);
          #if R2
          diffuseColor.rgb = roofWeather(diffuseColor.rgb, vWxz, sd, vPitch);
          #endif
          #if R5
          diffuseColor.rgb = roofR5(diffuseColor.rgb, vWxz, sd, vPitch, true);
          #endif
          #if R7
          diffuseColor.rgb = roofKit(diffuseColor.rgb, vWxz, sd, vPitch, r7SunW);
          #endif
          #if R9
          // round 9 (A): on a house the aerial's roof sample is mostly tree crown / shadow; its vertex colour is now the
          // shingle palette nudged by that sample (massingGeometry HOUSE_R9 / SHINGLE_R9)
          if (vPitch > 0.2 && vY < 1.6) {
            float rl = dot(diffuseColor.rgb, vec3(0.333));
            diffuseColor.rgb = mix(diffuseColor.rgb, tint * 0.85 * clamp(rl / max(dot(tint, vec3(0.333)) * 0.55, 0.02), 0.7, 1.3), 0.6);
          }
          #endif
        } else {
          float hr = fract(sd * 6.19);
          // tar · gravel · white membrane · standing-seam metal · green (planted / copper-green membrane)
          vec3 roofTone = hr < 0.3 ? vec3(0.95) : hr < 0.55 ? vec3(1.3, 1.26, 1.18) : hr < 0.78 ? vec3(1.6, 1.6, 1.58) : hr < 0.93 ? vec3(1.25, 1.3, 1.36) : vec3(0.85, 1.15, 0.8);
          #if R9
          // round 9: unmeasured flat roofs (the college town and Boston have no roof
          // orthophoto) were mostly gravel and fresh-white membrane at up to 1.6x, the brightest things in the aerial
          // holds. Weathered: the white membranes greyed, gravel and tar darker, a ponding / patching mottle.
          roofTone = mix(roofTone, vec3(0.95, 0.94, 0.92), 0.45) * (0.82 + 0.22 * fract(sd * 13.7));
          roofTone *= 0.88 + 0.16 * smoothstep(0.3, 0.7, rwN(vWxz * 1.7 + sd * 9.0));
          #endif
          diffuseColor.rgb = texture(uRoof, vWxz * 0.35).rgb * roofTone * mix(vec3(1.0), tint * 1.4, 0.2);
          diffuseColor.rgb *= roofDetail(sd, vWxz, vY, vPitch, 1.0);
          #if R2
          diffuseColor.rgb = roofWeather(diffuseColor.rgb, vWxz, sd, vPitch);
          #endif
          #if R5
          diffuseColor.rgb = roofR5(diffuseColor.rgb, vWxz, sd, vPitch, false);
          #endif
          #if R7
          diffuseColor.rgb = roofKit(diffuseColor.rgb, vWxz, sd, vPitch, r7SunW);
          #endif
          #if R9
          // round 9 (A): a house's pitched shingle roof in its own shingle colour (charcoal, weathered brown-grey),
          // the texture's relief kept; the generic tar / gravel / membrane tones are for flat roofs
          if (vPitch > 0.2 && vY < 1.6) {
            float rl = dot(diffuseColor.rgb, vec3(0.333));
            diffuseColor.rgb = mix(diffuseColor.rgb, tint * clamp(rl / 0.22, 0.6, 1.4), 0.75);
          }
          #endif
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        // glass: near-mirror panes (0.05) in brushed-aluminium frames (0.35)
        if (isWall) roughnessFactor = fset == 3 ? mix(0.35, 0.05, winMask) : mix(0.86, 0.16, winMask);
        if (isWall && storeGlass > 0.5) roughnessFactor = 0.08;`,
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        // panes: high specular (coated glass reflects most of the sky at these angles) · frames: aluminium
        if (isWall) metalnessFactor = fset == 3 ? mix(0.55, 0.92, winMask) : winMask * 0.3 + (hint == 4 ? 0.25 : 0.0);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        if (!(dot(normal, normal) > 1e-8)) normal = vec3(0.0, 0.0, 1.0); // NaN / zero-normal safety net
        if (isWall) {
          vec3 nm = fNrm * 2.0 - 1.0;
          nm.xy *= 0.9;
          // the photo normal map's relief fades as its texture minifies (sub-texel relief = specular sparkle)
          vec2 fw = fwidth(fuv);
          nm.xy *= 1.0 - 0.85 * smoothstep(0.004, 0.03, max(fw.x, fw.y));
          // glass panes are flat (the photo's normals made the reflections wobble like crumpled foil);
          // a tiny per-pane tilt breaks the mirror into panes, as on a real curtain wall
          if (mstyle > 0) nm.xy *= 0.3; // the photo's own window relief would ghost through the procedural windows
          #if R9
          if (mstyle > 0) nm.xy *= 0.35; // round 9 (E): and at 0.3 it still lit the photo's windows as raised blocks
          #endif
          ${district ? "nm.x += bowN;" : ""}
          #if R2
          vec2 jg = vec2(dFdx(brickJ), dFdy(brickJ)); // uniform control flow (derivatives)
          if (brickK > 0.0 && winMask < 0.5) {
            // recessed joints: tilt the normal across each joint edge (derivative of the mortar mask along the wall)
            nm.xy += clamp(jg * 0.6, -0.35, 0.35) * brickK;
            nm = normalize(nm);
          }
          #endif
          #if R7
          if (r7K > 0.01) nm = normalize(mix(nm, normalize(r7N), r7K)); // the reveal faces
          #endif
          #if R7
          if (fset == 3) nm.xy += vec2(r7Blk - 0.5, r7Blk2 - 0.5) * vec2(0.14, 0.08) * winMask;
          #endif
          if (fset == 3) nm = mix(vec3(0.0, 0.0, 1.0), nm, 0.25 * cwFrame) + vec3(0.03 * (cityHash(vec3(cwCell, sd)) - 0.5), 0.03 * (cityHash(vec3(cwCell.yx, sd + 1.0)) - 0.5), 0.0) * smoothstep(0.2, 0.06, max(cwW.x, cwW.y)); // no per-pane tilt once panes are a few pixels (sparkle)
          float tl = dot(vTanV, vTanV);
          if (tl > 1e-6) {
            vec3 n2 = vTanV * inversesqrt(tl) * nm.x + normalize(vUpV) * nm.y + normal * nm.z;
            if (dot(n2, n2) > 1e-8) normal = normalize(n2);
          }
        }
        // geometric specular anti-aliasing (Kaplanyan & Hill): widen the highlight lobe by the normal's
        // screen-space variance, so normals that change within a pixel blur the highlight instead of
        // flickering it on and off as the camera moves (the building shimmer, bugs.md #58)
        {
          vec3 ndx = dFdx(normal), ndy = dFdy(normal);
          float kernel = min(2.0 * 0.25 * (dot(ndx, ndx) + dot(ndy, ndy)), 0.18);
          roughnessFactor = sqrt(clamp(roughnessFactor * roughnessFactor + kernel, 0.0, 1.0));
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if (isWall) {
          vec3 warm = fset == 3 || mstyle > 0 ? vec3(1.0, 0.78, 0.52) * 0.55 : max(fNgt - fDay, vec3(0.0)) * vec3(1.0, 0.85, 0.65);
          #if R7
          {
            // round 7 night windows: each building its own occupancy (some nearly dark, some bright) and colour
            // temperature (tungsten / neutral / cool fluorescent); offices light whole floors, homes single rooms;
            // per-window brightness and a few TV-blue / lamp-orange rooms. Sub-pixel: the building's mean.
            float occ = 0.04 + 0.6 * fract(sd * 41.3);
            float fh = cityHash(vec3(litCell.y, sd * 5.1, 2.0));
            float wh2 = cityHash(vec3(litCell, sd * 9.7));
            float office = fset == 3 || hint == 8 ? 1.0 : 0.0;
            float on = office > 0.5 ? step(fh, occ * 0.7) * step(0.3, wh2) : step(1.0 - occ, wh2) * (0.55 + 0.45 * step(fh, 0.8));
            on = mix(mix(on, occ * 0.85, litFar), 1.0, litKeep);
            float tb = fract(sd * 17.3), tw = cityHash(vec3(litCell, sd * 3.3));
            vec3 tc = tb < 0.5 ? vec3(1.0, 0.6, 0.3) : tb < 0.82 ? vec3(1.0, 0.78, 0.52) : vec3(0.7, 0.84, 1.0);
            tc = mix(tc, tw < 0.07 ? vec3(0.55, 0.72, 1.0) : tw > 0.93 ? vec3(1.0, 0.58, 0.3) : tc, 0.7 * (1.0 - litFar));
            float br = mix(0.35 + 0.8 * cityHash(vec3(litCell, sd * 7.7)), 0.75, litFar);
            br *= office > 0.5 ? 0.32 * (0.5 + cityHash(vec3(litCell.x * 0.37, litCell.y, sd))) : 1.0; // whole lit office floors would burn to a cream band
            totalEmissiveRadiance += tc * br * litWin * on * smoothstep(0.35, 1.0, uNight) * 0.5 + warm * practicalLit * 0.6;
          }
          #else
          totalEmissiveRadiance += warm * (lit * smoothstep(0.35, 1.0, uNight) * 0.55 + practicalLit * 0.6);
          #endif
          // storefronts: lit signs + warm interiors at dusk (signs faintly lit by day)
          totalEmissiveRadiance += diffuseColor.rgb * storeSign * (0.25 + 1.1 * smoothstep(0.3, 0.9, uNight));
          totalEmissiveRadiance += vec3(1.0, 0.78, 0.5) * storeGlass * 0.45 * smoothstep(0.3, 0.9, uNight);
          #if R9
          // round 9 (C): at full night the street's own light (screens, storefronts, headlights) washes the lower storeys
          // of the canyon walls, fading over the first ~40 m: the street reads lit from below while the tops stay night
          // exponent clamped: below the street (vY < 0) exp() overflowed to Inf, and Inf × 0 (by day) = NaN, which bloom spread
          // over the whole frame (round-9 integration: a black the lakeshore hold)
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.72, 0.62) * 1.3 * exp(-max(vY, 0.0) / 2.0) * smoothstep(0.75, 1.0, uNight);
          #endif
          // glass: fresnel sky sheen (high-angle views otherwise reflect only the dark lower hemisphere)
          #if R2
          bool sheen = fset == 3 || winMask > 0.01; // round 2: punched windows are glass too (were flat dark holes)
          #else
          bool sheen = fset == 3;
          #endif
          if (sheen) {
            vec3 nV = normalize(normal), vV = normalize(vViewPosition);
            float fr = pow(1.0 - clamp(dot(nV, vV), 0.0, 1.0), 2.5);
            // analytic sky / ground reflection by the reflected ray's world elevation: open sky above the
            // horizon, a darker street-and-trees band below; brighter toward the top of the tower
            vec3 rW = inverseTransformDirection(reflect(-vV, nV), viewMatrix);
            vec3 skyC = mix(mix(vec3(0.62, 0.72, 0.8), vec3(0.36, 0.52, 0.72), clamp(rW.y * 1.6, 0.0, 1.0)), vec3(0.95, 0.62, 0.42), uNight * 0.8);
            vec3 gndC = vec3(0.12, 0.17, 0.22); // looking down a tower: neighbours + haze, blue-grey, never flat grey
            vec3 env = mix(gndC, skyC, smoothstep(-0.08, 0.06, rW.y));
            float up = smoothstep(0.0, 1.2, vY) * 0.5 + 0.5;
            totalEmissiveRadiance += env * mix(diffuseColor.rgb, vec3(0.5, 0.62, 0.72), 0.35) * 2.0 * (0.3 + 0.9 * fr) * up * winMask * (1.0 - 0.55 * uNight) * (fset == 3 ? 1.0 : 1.25);
          }
        }`,
      );
    // round 6: curtain-wall panes mark themselves for the screen-space reflection of their neighbours (waterReflect.ts)
    if (R6)
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        if (uReflect > 0.5 && isWall && fset == 3 && winMask > 0.5) gl_FragColor.a = ${GLASS_ALPHA.toFixed(3)}${R7 ? " + (r7Blk - 0.5) * 0.04" : ""}; // round 7b: the panel's deflection rides in the band (0.68–0.72)`,
      );
  };
  m.customProgramCacheKey = () => `city-pbr4-${R2 ? "r2-" : ""}${R3 ? "r3-" : ""}${R5 ? "r5-" : ""}${R6 ? "r6-" : ""}${R7 ? "r7-" : ""}${R9 ? "r9-" : ""}${R11 ? "r11-" : ""}${opts.doubleSided ? "2s" : ""}${variety ? "v" : ""}${practical}-${floorH}-${msets.join("")}-${opts.storefrontMinZ ?? "x"}${shopRects ? "-sr" + opts.storefrontRects!.flat().join("_") : ""}${district ? "-d1" : ""}`;
  void opts.colW;
  return m;
}

/** Shadow-depth twin of the city material: applies the same erect so shadows match. */
export function createCityDepthMaterial() {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cityUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aBld; uniform float uP; uniform float uPolicy;
        float cityGrowth() {
          if (aBld.x < -0.5) return 1.0;
          float t = clamp((uP - aBld.x) / max(1e-5, aBld.y - aBld.x), 0.0, 1.0);
          t = t * t * (3.0 - 2.0 * t);
          return uPolicy > 0.0 ? t : 1.0 - t;
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float g = cityGrowth();
        transformed.y = aBld.z + (transformed.y - aBld.z) * g;
        if (g < 0.02) transformed = vec3(0.0, -10.0, 0.0);`,
      );
  };
  m.customProgramCacheKey = () => "city-depth";
  return m;
}
