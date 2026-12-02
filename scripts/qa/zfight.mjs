// Z-fight probe (bugs.md #67): at N camera poses along a stretch of the flight, renders each pose twice
// with the near plane scaled (×1 and ×S). The picture is the same — only the depth buffer's precision
// changes — so a pixel that changes is one whose visible surface is decided by depth rounding: two
// coplanar surfaces z-fighting (overlapping roofs, coincident facades). Those flip as the camera moves,
// which is the flicker; smooth motion, parallax and animation don't register at all.
//   node scripts/qa/zfight.mjs <outDir> [N=40] [u0=0] [u1=1]     env: BASE, S (near scale, default 1.6),
//   THRESH (level, default 12), HIDE (scene groups to hide)
// Writes zfight.json (ranked) + heat maps of every frame.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
const [outDir, N = "40", U0 = "0", U1 = "1"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const S = +(process.env.S ?? 1.6), TH = +(process.env.THRESH ?? 12);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 960, height: 600 } });
await pg.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?capture&grain=0" + (process.env.QS ?? ""));
await pg.waitForFunction(() => window.__ready?.() && window.__captureFrame && window.__nearScale, null, { timeout: 120000 });
if (process.env.HIDE) await pg.evaluate((names) => { const keep = () => window.__scene.traverse((o) => { if (names.includes(o.name)) o.visible = false; }); keep(); setInterval(keep, 50); }, process.env.HIDE.split(","));
const beats = await pg.evaluate(() => window.__story.beats.map((x) => [x.id, x.travelStart]));
const beatAt = (u) => beats.filter((x) => x[1] <= u).at(-1)[0];
const rows = [];
for (let i = 0; i < +N; i++) {
  const u = +U0 + ((+U1 - +U0) * (i + 0.5)) / +N;
  const r = await pg.evaluate(async ([u, S, TH]) => {
    const shots = [];
    for (const s of [1, S]) {
      window.__nearScale(s);
      await window.__captureFrame(u, 10, 0.97);
      shots.push(await window.__captureFrame(u, 10, 0.97));
    }
    window.__nearScale(1);
    const imgs = await Promise.all(shots.map((s) => fetch(s).then((r) => r.blob()).then(createImageBitmap)));
    const W = 480, H = 300, c = new OffscreenCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
    const px = imgs.map((im) => (g.drawImage(im, 0, 0, W, H), g.getImageData(0, 0, W, H).data));
    const heat = g.createImageData(W, H);
    let hot = 0;
    for (let p = 0; p < W * H; p++) {
      let e = 0;
      for (let ch = 0; ch < 3; ch++) e += Math.abs(px[0][p * 4 + ch] - px[1][p * 4 + ch]);
      e /= 3;
      if (e > TH) hot++;
      const v = Math.min(255, e * 8);
      heat.data[p * 4] = 0.35 * px[0][p * 4] + 0.65 * v; heat.data[p * 4 + 1] = 0.35 * px[0][p * 4 + 1]; heat.data[p * 4 + 2] = 0.35 * px[0][p * 4 + 2]; heat.data[p * 4 + 3] = 255;
    }
    g.putImageData(heat, 0, 0);
    const bl = await c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    const url = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(bl); });
    return { hotPct: (100 * hot) / (W * H), heat: url };
  }, [u, S, TH]);
  rows.push({ u: +u.toFixed(4), beat: beatAt(u), hotPct: +r.hotPct.toFixed(3) });
  writeFileSync(`${outDir}/z-${u.toFixed(4)}.jpg`, Buffer.from(r.heat.split(",")[1], "base64"));
  process.stdout.write(`\r${i + 1}/${N}`);
}
await b.close();
rows.sort((a, b) => b.hotPct - a.hotPct);
writeFileSync(`${outDir}/zfight.json`, JSON.stringify(rows, null, 1));
console.log(`\nworst (hot % of pixels changing > ${TH} between near ×1 and ×${S}):`);
for (const r of rows.slice(0, 10)) console.log(`  u=${r.u}  ${r.beat.padEnd(24)} hot ${r.hotPct}%`);
const byBeat = {};
for (const r of rows) byBeat[r.beat] = Math.max(byBeat[r.beat] ?? 0, r.hotPct);
console.log("per beat (max hot %):", Object.entries(byBeat).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" · "));
