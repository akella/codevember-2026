// node tools/film.mjs <out.mp4> [WxH=1024x1024] [fps=30]: one whole loop as a film, frame by frame from the page held
// at each moment, so no frame is dropped and the last leads exactly back to the first. DPR=2 draws it twice the size
// and brings it down (the page is asked for a ray for every pixel of that); SET='{"fog":0.03}' changes look values;
// QUERY goes on the address; URL (film from a built copy: a file saved while it runs reloads the dev page); CRF.
// FRAMES=dir keeps the frames there, and a film broken off goes on from the last good one it has. It stops if a frame
// comes out blank (the card can drop the page when something else is filming on it at the same time).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [out = "output/hive.mp4", size = "1024x1024", fps = "30"] = process.argv.slice(2);
const [w, h] = size.split("x").map(Number),
  dpr = +(process.env.DPR ?? 2);
const url = (process.env.URL ?? "http://localhost:5328/") + `?clean&rays=${w * h * dpr * dpr + 1000}&` + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
await page.goto(url);
await page.waitForFunction(() => window.__hive?.time, null, { timeout: 60000 });
const seconds = await page.evaluate(async (s) => {
  const r = window.__hive;
  if (s) (Object.assign(r.look, JSON.parse(s)), r.refresh());
  return r.seconds;
}, process.env.SET);
const n = Math.round(seconds * +fps);
const tmp = process.env.FRAMES ?? fs.mkdtempSync(path.join(os.tmpdir(), "hive-film-"));
fs.mkdirSync(tmp, { recursive: true });
const had = fs.readdirSync(tmp).filter((f) => /^f\d+\.png$/.test(f)).length;
const t0 = Date.now();
// (a bar above Claude Code's prompt while it renders, and a notification when it is done: ~/.claude/progress)
const shown = await import(path.join(os.homedir(), ".claude/progress/progress.mjs")).then(
  ({ job }) => job(path.basename(out, ".mp4"), n, { unit: "frames" }),
  () => undefined,
);
for (let i = had; i < n; i++) {
  await page.evaluate(
    (at) =>
      new Promise((done) => {
        const r = window.__hive;
        r.state.hold = at;
        const f0 = r.state.frame;
        const f = () => (r.state.frame - f0 < 2 ? requestAnimationFrame(f) : done(0));
        requestAnimationFrame(f);
      }),
    i / n,
  );
  const png = await page.screenshot({ timeout: 60000 });
  if (png.length < 200000) {
    console.log(`frame ${i} came out blank: stopped (run again with FRAMES=${tmp} to go on)`);
    shown?.finish("stopped");
    process.exit(1);
  }
  fs.writeFileSync(path.join(tmp, `f${String(i).padStart(4, "0")}.png`), png);
  if (i % 60 === 59) console.log(`${i + 1}/${n} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  shown?.tick(i + 1);
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-framerate",
  fps,
  "-i",
  path.join(tmp, "f%04d.png"),
  "-vf",
  `scale=${w}:${h}:flags=lanczos`,
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-crf",
  process.env.CRF ?? "16",
  "-preset",
  "slow",
  "-movflags",
  "+faststart",
  out,
]);
if (!process.env.FRAMES) fs.rmSync(tmp, { recursive: true });
console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${n} frames at ${fps} fps`);
shown?.finish(`${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
process.exit(0);
