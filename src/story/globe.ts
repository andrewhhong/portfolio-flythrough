/**
 * Globe-hop logic (pure; no rendering):
 *  - which locale is active at a point on the path,
 *  - how the ball is oriented (the active locale's anchor at the top, north
 *    toward -z; during a globe hold it turns to the next locale),
 *  - progress of the life-moment beat at a globe hold, in SCROLL space so it
 *    always plays "forward" for the reader regardless of direction.
 */
import { Matrix4, Quaternion, Vector3 } from "three";
import type { Direction } from "./direction";
import { fromPathU } from "./direction";
import { LOCALES, type LatLng, type LocaleId } from "./geo";
import { latLngToSphere } from "./globeMath";
import { smootherstep, type Sample, type Timeline } from "./timeline";

/** Neighbouring non-globe locales on either side of beat i. */
function neighbours(tl: Timeline, i: number): [LocaleId, LocaleId] {
  let a = i;
  while (a > 0 && tl.beats[a].locale === "globe") a--;
  let b = i;
  while (b < tl.beats.length - 1 && tl.beats[b].locale === "globe") b++;
  const la = tl.beats[a].locale;
  const lb = tl.beats[b].locale;
  return [(la === "globe" ? lb : la) as LocaleId, (lb === "globe" ? la : lb) as LocaleId];
}

/** Locale that should render for this sample. Globe beats swap at their hold midpoint. */
export function localeAt(tl: Timeline, s: Sample): LocaleId {
  const beat = tl.beats[s.beat];
  if (beat.locale !== "globe") return beat.locale;
  const [prev, next] = neighbours(tl, s.beat);
  if (s.span === "travel") return prev;
  return s.spanT < 0.5 ? prev : next;
}

const _m = new Matrix4();
const _e = new Vector3();
const _n = new Vector3();
const _u = new Vector3();
const _p = new Vector3();

/** Rotation that brings `ll` to the top of the ball (+y) with north toward -z and east toward +x. */
export function quatForLatLng(ll: LatLng, out = new Quaternion()): Quaternion {
  const p = (lat: number, lng: number, v: Vector3) => v.fromArray(latLngToSphere([lat, lng], 1) as unknown as number[]);
  p(ll[0], ll[1], _u).normalize();
  p(ll[0], ll[1] + 0.01, _e).sub(_p.copy(_u)).normalize();
  p(ll[0] + 0.01, ll[1], _n).sub(_p.copy(_u)).normalize();
  _e.sub(_p.copy(_u).multiplyScalar(_e.dot(_u))).normalize(); // orthogonalise
  _n.crossVectors(_u, _e); // north = up × east (right-handed tangent frame)
  // basis B: x→east, y→up, z→south(-north). We want the inverse (B^T).
  _m.makeBasis(_e, _u, _p.copy(_n).negate());
  _m.transpose();
  return out.setFromRotationMatrix(_m);
}

const SPIN_TURNS = 1;
const _spin = new Quaternion();
const _yAxis = new Vector3(0, 1, 0);

const localeQuat = Object.fromEntries(
  (Object.keys(LOCALES) as LocaleId[]).map((id) => [id, quatForLatLng(LOCALES[id].anchor)]),
) as Record<LocaleId, Quaternion>;

/** Ball orientation for a sample (path-space: turning reverses naturally when direction flips). */
export function globeQuaternion(tl: Timeline, s: Sample, out = new Quaternion()): Quaternion {
  const beat = tl.beats[s.beat];
  if (beat.locale !== "globe") return out.copy(localeQuat[beat.locale]);
  const [prev, next] = neighbours(tl, s.beat);
  if (s.span === "travel") return out.copy(localeQuat[prev]);
  const [t0, t1] = beat.globe?.turn ?? [0.12, 0.88];
  const t = smootherstep((s.spanT - t0) / Math.max(1e-3, t1 - t0));
  out.slerpQuaternions(localeQuat[prev], localeQuat[next], t);
  // Desk-globe spin: one full turn about the ball's own polar axis across the
  // hold, so every life moment passes the camera; identity at both ends.
  // (quiet hops without life moments, e.g. the hop home to the hometown, just turn; a pack can set Beat.globe.spin)
  const turns = beat.globe?.spin ?? (beat.globeMoment ? SPIN_TURNS : 0);
  _spin.setFromAxisAngle(_yAxis, turns * Math.PI * 2 * smootherstep((s.spanT - 0.08) / 0.84));
  return out.multiply(_spin);
}

/**
 * How fast the scripted desk-globe spin is turning here, 0 (at rest) … 1 (the hold's fastest moment):
 * the angular speed of the scripted rotation (hop + moment spin), normalised by the moment spin's peak. Used to soften
 * the globe's dot texture in proportion, like motion blur (round nov26c).
 */
export function globeSpinRate(tl: Timeline, s: Sample): number {
  const beat = tl.beats[s.beat];
  if (beat.locale !== "globe" || s.span === "travel") return 0;
  // numerical angular speed of the whole scripted rotation (the hop's slerp + the moment spin), in
  // radians per unit of the hold, normalised by the moment spin's peak speed
  const e = 0.004;
  const at = (t: number, out: Quaternion) => globeQuaternion(tl, { ...s, spanT: Math.min(1, Math.max(0, t)) } as Sample, out);
  at(s.spanT - e, _qa);
  at(s.spanT + e, _qb);
  const ang = 2 * Math.acos(Math.min(1, Math.abs(_qa.dot(_qb))));
  const peak = (SPIN_TURNS * Math.PI * 2 * 1.875) / 0.84;
  return Math.min(1, ang / (2 * e) / peak);
}
const _qa = new Quaternion(), _qb = new Quaternion();

/**
 * Life-moment progress for the globe beat at/around this sample:
 * `t` 0→1 across the hold in reading order, `vis` fades in on the approach and
 * out on the dive (0 when not near a globe beat).
 */
export function momentState(tl: Timeline, s: Sample, dir: Direction): { beat: string | null; t: number; vis: number } {
  const p = fromPathU(s.pathU, dir);
  let best = { beat: null as string | null, t: 0, vis: 0 };
  tl.beats.forEach((b, i) => {
    if (b.locale !== "globe" || !b.globeMoment) return;
    const r = tl.ranges[i];
    const x = fromPathU(r.holdStart, dir);
    const y = fromPathU(r.holdEnd, dir);
    const pa = Math.min(x, y);
    const pb = Math.max(x, y);
    const margin = (pb - pa) * 0.35;
    const vis = p < pa ? smootherstep(1 - (pa - p) / margin) : p > pb ? smootherstep(1 - (p - pb) / margin) : 1;
    if (vis > best.vis) best = { beat: b.id, t: Math.min(1, Math.max(0, (p - pa) / Math.max(1e-6, pb - pa))), vis };
  });
  return best;
}
