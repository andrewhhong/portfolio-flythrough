// Capture-frame sheet at scroll positions: node scripts/qa/frames.mjs out.jpg u1,u2,... [query]
// Each position is a scroll u, or <beat>:<frac> (0 = the beat's travel start, 1 = its hold end).
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const [out, list, q] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e)));
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await p.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?capture&grain=0" + (q ? "&" + q : ""));
await p.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 90000 });
const files = [];
const toU = (spec) => spec.includes(":")
  ? p.evaluate(([id, f]) => { const q = window.__story.beats.find((x) => x.id === id); return q.travelStart + (q.holdEnd - q.travelStart) * f; }, [spec.split(":")[0], +spec.split(":")[1]])
  : +spec;
for (const [k, spec] of list.split(",").entries()) {
  const u = await toU(spec);
  await p.evaluate((u) => window.__captureFrame(u, 12, 0.9), u);
  const url = await p.evaluate((u) => window.__captureFrame(u, 12, 0.9), u);
  const f = out.replace(/\.jpg$/, `-${k}.jpg`);
  writeFileSync(f, Buffer.from(url.split(",")[1], "base64"));
  files.push(f);
}
const cols = Math.min(2, files.length), rows = Math.ceil(files.length / cols);
execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...files.flatMap((f) => ["-i", f]), "-filter_complex",
  files.map((_, k) => `[${k}]scale=720:450[s${k}]`).join(";") + ";" + files.map((_, k) => `[s${k}]`).join("") + `xstack=inputs=${files.length}:layout=${files.map((_, k) => `${(k % cols) * 720}_${Math.floor(k / cols) * 450}`).join("|")}`, out]);
console.log(out, errs.length ? "ERRORS: " + errs.slice(0, 3).join(" | ") : "no errors");
await b.close();
