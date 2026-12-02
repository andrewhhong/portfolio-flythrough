/**
 * Desk-globe surface textures for the review looks (`?globe=pins|sketch|particles`), drawn once per look
 * into an equirectangular canvas from Natural Earth 1:50m land + lakes (public domain; round nov26e #85:
 * was 1:110m on a 2048 canvas). The default arcs look is drawn in the shader instead (arcsSurface.ts).
 * Mapping matches three's SphereGeometry + latLngToSphere: x = (lng+180)/360, y = (90-lat)/180.
 */
import { CanvasTexture, SRGBColorSpace } from "three";
import type { GlobeLook } from "./lookStore";
import { decodeLand, LAND_URL_PATH } from "./landData";
import { inflate } from "../binData";

type Ring = [number, number][];
let landP: Promise<Ring[]> | null = null;
export function loadLand(): Promise<Ring[]> {
  // every look draws land with the even-odd rule, so lake rings become holes (Lake Michigan reads on the hop to Wisconsin)
  landP ??= fetch(`${import.meta.env.BASE_URL}${LAND_URL_PATH}`)
    .then((r) => r.arrayBuffer())
    .then(inflate)
    .then((b) => decodeLand(b).map((a) => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]] as [number, number])));
  return landP;
}

const W = 4096;
const H = 2048;
/** stroke widths / spacings were tuned on a 2048-wide canvas */
const K = W / 2048;
const X = (lng: number) => ((lng + 180) / 360) * W;
const Y = (lat: number) => ((90 - lat) / 180) * H;

function landPath(g: CanvasRenderingContext2D, rings: Ring[], jitter = 0, seed = 1) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * jitter * K;
  g.beginPath();
  for (const r of rings) {
    r.forEach(([lng, lat], i) => (i ? g.lineTo(X(lng) + rnd(), Y(lat) + rnd()) : g.moveTo(X(lng) + rnd(), Y(lat) + rnd())));
    g.closePath();
  }
}

function graticule(g: CanvasRenderingContext2D, step: number, style: string, width: number, dash: number[] = []) {
  g.save();
  g.strokeStyle = style;
  g.lineWidth = width * K;
  g.setLineDash(dash.map((d) => d * K));
  for (let lng = -180; lng <= 180; lng += step) {
    g.beginPath();
    g.moveTo(X(lng), 0);
    g.lineTo(X(lng), H);
    g.stroke();
  }
  for (let lat = -90 + step; lat < 90; lat += step) {
    g.beginPath();
    g.moveTo(0, Y(lat));
    g.lineTo(W, Y(lat));
    g.stroke();
  }
  g.restore();
}

function noise(g: CanvasRenderingContext2D, amount: number, seed = 7) {
  const img = g.getImageData(0, 0, W, H);
  let s = seed;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const n = (s / 2147483647 - 0.5) * amount;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

function compass(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, ink: string) {
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineWidth = 1.6 * K;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  g.stroke();
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const len = k % 2 ? r * 0.55 : r * 1.0;
    g.beginPath();
    g.moveTo(Math.cos(a + 0.12) * r * 0.12, Math.sin(a + 0.12) * r * 0.12);
    g.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    g.lineTo(Math.cos(a - 0.12) * r * 0.12, Math.sin(a - 0.12) * r * 0.12);
    k % 2 ? g.stroke() : g.fill();
  }
  g.font = `italic ${r * 0.4}px "Iowan Old Style", Georgia, serif`;
  g.textAlign = "center";
  g.fillText("N", 0, -r * 1.12);
  g.restore();
}

export function drawGlobeTexture(look: Exclude<GlobeLook, "arcs">, rings: Ring[]): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;

  if (look === "pins") {
    // Antique desk globe: teal sea, cream land, sepia lines.
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#5d8f9c");
    grad.addColorStop(0.5, "#79a9b2");
    grad.addColorStop(1, "#5d8f9c");
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    graticule(g, 15, "rgba(50,40,25,0.22)", 1.2);
    landPath(g, rings);
    g.fillStyle = "#eadbb4";
    g.fill("evenodd");
    g.strokeStyle = "#7d6a46";
    g.lineWidth = 1.8 * K;
    g.stroke();
    noise(g, 14);
  } else if (look === "sketch") {
    // Paper + ink: outlines drawn twice with jitter, hatched land, dashed graticule, compass.
    g.fillStyle = "#efe5cf";
    g.fillRect(0, 0, W, H);
    noise(g, 18);
    graticule(g, 15, "rgba(60,50,40,0.35)", 1, [6, 7]);
    g.save();
    landPath(g, rings);
    g.clip("evenodd");
    g.strokeStyle = "rgba(45,40,35,0.28)";
    g.lineWidth = K;
    for (let k = -H; k < W; k += 7 * K) {
      g.beginPath();
      g.moveTo(k, H);
      g.lineTo(k + H, 0);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = "#2b2622";
    g.lineWidth = 2 * K;
    landPath(g, rings, 1.6, 3);
    g.stroke();
    g.lineWidth = K;
    landPath(g, rings, 2.4, 11);
    g.stroke();
    compass(g, X(-35), Y(-28), 70 * K, "#2b2622");
  } else {
    // particles: muted dusk globe so moving light carries the beat.
    g.fillStyle = "#18202f";
    g.fillRect(0, 0, W, H);
    landPath(g, rings);
    g.fillStyle = "#2f3648";
    g.fill("evenodd");
    g.strokeStyle = "rgba(170,180,210,0.25)";
    g.lineWidth = 1.4 * K;
    g.stroke();
    graticule(g, 30, "rgba(150,170,210,0.06)", 1);
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Soft round sprite for glows and particles. */
let dot: CanvasTexture | null = null;
export function dotTexture(): CanvasTexture {
  if (dot) return dot;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.35, "rgba(255,255,255,0.55)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  dot = new CanvasTexture(c);
  return dot;
}
