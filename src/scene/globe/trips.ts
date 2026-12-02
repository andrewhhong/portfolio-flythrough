/**
 * Vacation trips on the desk globe (round nov26e #88): the manifest written by scripts/photos/vacation.mjs
 * (country / region label, years, stops rounded to 0.05°, EXIF-stripped photo derivatives, the region
 * outline from Natural Earth admin-0), the lit-area mask the globe shader reads, and the small shared
 * store the trip controls (ui/TripsUI.tsx) and the lightbox (ui/TripLightbox.tsx) use.
 */
/** credit / href: photo attribution (CC0 / public-domain / licensed photos), shown under the photo in the lightbox. */
import { PACK } from "../../pack/active";

export type TripPhoto = { src: string; thumb: string; w: number; h: number; credit?: string; href?: string };
export type Trip = {
  id: string;
  label: { country: string; years: number[] };
  center: [number, number];
  stops: [number, number][];
  photos: TripPhoto[];
  /** outline rings [lng, lat] (even-odd) */
  region: [number, number][][];
};

/** "Country · Year", multi-visit countries list every year: "Japan · 2024, 2026" (the client, Nov 26). */
export const tripLabel = (t: Trip) => `${t.label.country} · ${t.label.years.join(", ")}`;
export const tripAlt = (t: Trip) => `Vacation photo, ${t.label.country}, ${t.label.years.join(", ")}`;

let tripsP: Promise<Trip[]> | null = null;
export function loadTrips(): Promise<Trip[]> {
  tripsP ??= fetch(`${import.meta.env.BASE_URL}${PACK.config.trips ?? "data/vacations.json"}`)
    .then((r) => (r.ok ? r.json() : { trips: [] }))
    .then((j: { trips: Trip[] }) => j.trips ?? [])
    .catch(() => []);
  return tripsP;
}

/** Mask size (equirect, north row first): 0.35° per texel. */
export const MASK_W = 1024;
export const MASK_H = 512;
/** Every trip's clickable / glowing area reaches at least this far from each of its stops (Saint Helena is ~0.2° wide). */
const MIN_RADIUS_DEG = 1.4;
/** The hover / focus glow reaches this far past the region (texels). */
const DILATE = 8;

/**
 * RGBA8 mask: R = trip (1-based) whose land is under the texel (lit dots), G = trip whose clickable /
 * glow area covers it (region dilated + a minimum disk around each stop), B = soft glow falloff (0–255)
 * around that area. Pure (tests).
 */
export function buildTripMask(trips: Trip[], W = MASK_W, H = MASK_H): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  const X = (lng: number) => ((lng + 180) / 360) * W;
  const Y = (lat: number) => ((90 - lat) / 180) * H;
  const area = new Uint8Array(W * H);
  trips.forEach((t, k) => {
    const id = k + 1;
    // region: even-odd scanline fill at texel centres
    const flip = new Uint8Array(W * H);
    for (const r of t.region) {
      for (let i = 0; i < r.length; i++) {
        const [l0, a0] = r[i], [l1, a1] = r[(i + 1) % r.length];
        const x0 = X(l0), y0 = Y(a0), x1 = X(l1), y1 = Y(a1);
        if (y0 === y1) continue;
        const r0 = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5)), r1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1) - 0.5) - 1);
        for (let row = r0; row <= r1; row++) {
          const col = Math.ceil(x0 + ((row + 0.5 - y0) * (x1 - x0)) / (y1 - y0) - 0.5);
          if (col < W) flip[row * W + Math.max(0, col)] ^= 1;
        }
      }
    }
    for (let y = 0; y < H; y++) {
      let inside = 0;
      for (let x = 0; x < W; x++) {
        inside ^= flip[y * W + x];
        if (inside) {
          out[(y * W + x) * 4] = id;
          area[y * W + x] = id;
        }
      }
    }
    // minimum disk around each stop (in degrees on the ball: wider in longitude toward the poles)
    for (const [lat, lng] of t.stops) {
      const ry = (MIN_RADIUS_DEG / 180) * H, rx = ry / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      const cx = X(lng), cy = Y(lat);
      for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(H - 1, Math.ceil(cy + ry)); y++)
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
          if (dx * dx + dy * dy <= 1) area[y * W + (((x % W) + W) % W)] = id;
        }
    }
  });
  // dilate the areas (nearest id wins; clipped round below) → G
  let cur = area;
  for (let pass = 0; pass < DILATE; pass++) {
    const nx = cur.slice();
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (cur[i]) continue;
        const l = cur[y * W + ((x + W - 1) % W)], r = cur[y * W + ((x + 1) % W)], u = y > 0 ? cur[i - W] : 0, d = y < H - 1 ? cur[i + W] : 0;
        nx[i] = l || r || u || d;
      }
    cur = nx;
  }
  // glow falloff: three box blurs (radius 2, ≈ gaussian, round) of the undilated area → B (and the round edge of G)
  let g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = area[i] ? 1 : 0;
  const R = 2;
  for (let pass = 0; pass < 3; pass++) {
    const h = new Float32Array(W * H), v = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let k = -R; k <= R; k++) s += g[y * W + (((x + k) % W) + W) % W];
        h[y * W + x] = s / (2 * R + 1);
      }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let k = -R; k <= R; k++) s += h[Math.min(H - 1, Math.max(0, y + k)) * W + x];
        v[y * W + x] = s / (2 * R + 1);
      }
    g = v;
  }
  for (let i = 0; i < W * H; i++) {
    out[i * 4 + 1] = g[i] > 0.02 ? cur[i] : 0; // round: the id-dilation (a diamond) clipped by the blurred (≈ gaussian) area
    out[i * 4 + 2] = Math.round(Math.min(1, g[i] * 1.8) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Trip (0-based) whose clickable area is at this globe UV (three's sphere UV, v up), or -1. */
export function tripAtUv(mask: Uint8Array, u: number, v: number, W = MASK_W, H = MASK_H): number {
  const x = Math.min(W - 1, Math.max(0, Math.floor((((u % 1) + 1) % 1) * W)));
  const y = Math.min(H - 1, Math.max(0, Math.floor((1 - v) * H)));
  return mask[(y * W + x) * 4 + 1] - 1;
}

/** Shared UI state: the trips, which one is hovered / focused (glow), which one is open (lightbox). */
type Sub = () => void;
export const tripStore = {
  trips: [] as Trip[],
  mask: null as Uint8Array | null,
  /** 0-based trip index under the pointer / focused control, -1 = none */
  hover: -1,
  focus: -1,
  /** open trip index (lightbox), -1 = closed */
  open: -1,
  /** the control that opened the lightbox (focus returns there) */
  opener: null as HTMLElement | null,
  /** per trip: projected screen position (CSS px) and whether it faces the camera while the globe shows */
  screen: [] as { x: number; y: number; vis: boolean }[],
  subs: new Set<Sub>(),
  emit() {
    this.subs.forEach((f) => f());
  },
};
export function openTrip(i: number, opener: HTMLElement | null) {
  tripStore.opener = opener;
  tripStore.open = i;
  tripStore.emit();
}
export function closeTrip() {
  tripStore.open = -1;
  tripStore.emit();
  const o = tripStore.opener;
  tripStore.opener = null;
  if (o && document.contains(o)) o.focus({ preventScroll: true });
}
