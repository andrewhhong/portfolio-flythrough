// Close-up QA shots with an explicit camera (window.__captureView), optionally before vs after:
//   node scripts/qa/view.mjs <out.jpg> '<json [{beat, frac, pos, look, fov, fogFar?, up?, label}]>'
// BASE / BEFORE env: servers to shoot (BEFORE set → each shot side by side, before | after).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const [out, json] = process.argv.slice(2);
const shots = JSON.parse(json);
const servers = [process.env.BEFORE, process.env.BASE ?? "http://127.0.0.1:5173"].filter(Boolean);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const files = [], errs = [];
for (const [si, base] of servers.entries()) {
  const p = await b.newPage({ viewport: { width: 960, height: 600 } });
  p.on("console", (m) => m.type() === "error" && errs.push(m.text().split("\n").slice(0, 8).join(" / ")));
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.goto(base + "/?capture&grain=0" + (process.env.QS ?? "")); // QS: extra query (e.g. &off=dof)
  await p.waitForFunction(() => window.__ready?.() && window.__captureView, null, { timeout: 180000 });
  for (const [k, s] of shots.entries()) {
    const url = await p.evaluate(async (s) => {
      const q = window.__story.beats.find((x) => x.id === s.beat);
      const u = q.travelStart + (q.holdEnd - q.travelStart) * s.frac;
      const view = s.pos ? { pos: s.pos, look: s.look, fov: s.fov ?? 30, ...(s.fogFar ? { fogFar: s.fogFar } : {}), ...(s.up ? { up: s.up } : {}) } : null;
      await window.__captureView(u, view);
      return window.__captureView(u, view);
    }, s);
    const f = out.replace(/\.jpg$/, `-${k}-${si}.png`);
    writeFileSync(f, Buffer.from(url.split(",")[1], "base64"));
    files[k] ??= [];
    files[k][si] = f;
  }
  await p.close();
}
await b.close();
const flat = files.flat();
const cols = servers.length;
execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...flat.flatMap((f) => ["-i", f]), "-filter_complex",
  flat.map((_, k) => `[${k}]scale=960:600[s${k}]`).join(";") + ";" + flat.map((_, k) => `[s${k}]`).join("") +
  `xstack=inputs=${flat.length}:layout=${flat.map((_, k) => `${(k % cols) * 960}_${Math.floor(k / cols) * 600}`).join("|")}`, "-q:v", "3", out]);
console.log(out, errs.length ? "ERRORS: " + errs.slice(0, 2).join(" | ") : "no errors");
