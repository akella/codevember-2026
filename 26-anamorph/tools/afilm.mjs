// node tools/afilm.mjs <url> <out.mp4> [WxH=720x720] [frames=240] [fps=30]: a page on lab-style __ana, frame by frame
// (state.hold = i / frames, so the film is one exact loop). DPR (default 1), CRF (default 20), SET='{"step":0.16}' changes look values, RANGE="0.33,0.5" films only that part of the lap.
// SCALE=1024 makes the film that wide (lanczos; with DPR=2 it is drawn at twice that), PRE=40 runs so many frames up to the
// first one without keeping them (so the first has what the last has behind it), JOB=<id> reports to ~/.claude/progress.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [url, out, size = "720x720", frames = "240", fps = "30"] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2, null, { timeout: 90000 });
// (a page that is still working something out says so in state.busy)
await page.waitForFunction(() => !window.__ana.state.busy, null, { timeout: 240000 });
if (process.env.SET) await page.evaluate((s) => (Object.assign(window.__ana.look, JSON.parse(s)), window.__ana.refresh?.()), process.env.SET);
await page.addStyleTag({ content: ".lil-gui,canvas+div,body>div:not(:has(canvas)){display:none!important}" });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afilm-"));
const N = +frames;
// (RANGE="0.33,0.5": only that part of the lap, at the same step of time)
const [from, to] = (process.env.RANGE ?? "0,1").split(",").map(Number);
const PRE = +(process.env.PRE ?? 0);
const { job } = process.env.JOB ? await import(path.join(os.homedir(), ".claude/progress/progress.mjs")) : {};
const prog = job?.(process.env.JOB, Math.round(N * to) - Math.round(N * from), { unit: "frames" });
for (let i = Math.round(N * from) - PRE; i < Math.round(N * to); i++) {
  await page.evaluate(
    async (t) => {
      const r = window.__ana;
      r.state.hold = t;
      const f0 = r.state.frame;
      await new Promise((res) => {
        const k = () => (r.state.frame >= f0 + 2 ? res() : requestAnimationFrame(k));
        requestAnimationFrame(k);
      });
    },
    (((i / N) % 1) + 1) % 1,
  );
  if (i < Math.round(N * from)) continue;
  prog?.tick(i - Math.round(N * from) + 1);
  fs.writeFileSync(path.join(dir, `f${String(i).padStart(5, "0")}.png`), await page.screenshot());
  if (i % 30 === 0) process.stdout.write(`${i}/${N} `);
}
await browser.close();
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-framerate",
  fps,
  "-start_number",
  String(Math.round(N * from)),
  "-i",
  path.join(dir, "f%05d.png"),
  ...(process.env.SCALE ? ["-vf", `scale=${process.env.SCALE}:-2:flags=lanczos`] : []),
  "-c:v",
  "libx264",
  "-profile:v",
  "high",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  "-crf",
  process.env.CRF ?? "20",
  out,
]);
fs.rmSync(dir, { recursive: true });
prog?.finish(`${(fs.statSync(out).size / 1e6).toFixed(0)} MB`);
console.log(`\n${out}: ${N} frames`);
