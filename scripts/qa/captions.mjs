// Real-page screenshots with the live DOM overlay (captions / cards) at beat holds:
//   node scripts/qa/captions.mjs <out.jpg> beat:frac[,beat:frac...]   (BASE=… for another server)
// Scrolls the actual page (rewind default: scroll fraction = path u) and waits for it to settle.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const [out, list] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?grain=0");
await p.waitForFunction(() => window.__ready?.(), null, { timeout: 180000 });
const files = [];
for (const [k, spec] of list.split(",").entries()) {
  const [id, f] = spec.split(":");
  await p.evaluate(([id, f]) => {
    const q = window.__story.beats.find((x) => x.id === id);
    const u = q.travelStart + (q.holdEnd - q.travelStart) * +f;
    const el = document.scrollingElement;
    el.scrollTop = u * (el.scrollHeight - innerHeight);
  }, [id, f]);
  await new Promise((r) => setTimeout(r, 2500));
  const fn = out.replace(/\.jpg$/, `-${k}.jpg`);
  writeFileSync(fn, await p.screenshot({ type: "jpeg", quality: 85 }));
  files.push(fn);
}
await b.close();
execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...files.flatMap((f) => ["-i", f]), "-filter_complex", files.map((_, k) => `[${k}]scale=640:400[s${k}]`).join(";") + ";" + files.map((_, k) => `[s${k}]`).join("") + `vstack=inputs=${files.length}`, out]);
console.log(out);
