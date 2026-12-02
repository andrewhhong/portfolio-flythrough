// Real-framing clip between two beat positions (scroll-camera frames, ambient time advancing):
//   node scripts/qa/clip.mjs <out.mp4> <beatA>:<fracA> <beatB>:<fracB> [frames=72] [label]
// frac: 0 = the beat's travel start, 1 = its hold end. Also writes <out>.gif (small) for chat.
// BASE=http://127.0.0.1:5174 targets another server (e.g. a worktree of an older commit).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [out, A, B, N = "72", label = ""] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 960, height: 600 } });
await pg.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?capture&grain=0");
await pg.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 180000 });
const at = async (spec) => {
  const [id, f] = spec.split(":");
  return pg.evaluate(([id, f]) => { const q = window.__story.beats.find((x) => x.id === id); return q.travelStart + (q.holdEnd - q.travelStart) * f; }, [id, +f]);
};
const [u0, u1] = [await at(A), await at(B)];
const dir = mkdtempSync(join(tmpdir(), "clip-"));
for (let i = 0; i < +N; i++) {
  const u = u0 + ((u1 - u0) * i) / (+N - 1);
  const url = await pg.evaluate(async ([u, t, label]) => {
    await window.__captureFrame(u, t);
    const src = await window.__captureFrame(u, t, 0.92);
    if (!label) return src;
    const im = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(im.width, im.height), g = c.getContext("2d");
    g.drawImage(im, 0, 0);
    g.font = "600 22px Helvetica, Arial, sans-serif";
    const w = g.measureText(label).width;
    g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(10, 10, w + 20, 36);
    g.fillStyle = "#fff"; g.fillText(label, 20, 36);
    const bl = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(bl); });
  }, [u, 10 + i / 24, label]);
  writeFileSync(join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(url.split(",")[1], "base64"));
}
await b.close();
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "24", "-i", join(dir, "f%04d.jpg"), "-vf", "format=yuv420p", "-c:v", "libx264", "-crf", "22", out]);
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", out, "-vf", "fps=12,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer", out.replace(/\.mp4$/, ".gif")]);
console.log(out, `u ${u0.toFixed(4)} → ${u1.toFixed(4)}`);
