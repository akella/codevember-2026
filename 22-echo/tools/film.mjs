// node tools/film.mjs <out.mp4> [WxH=1024x1024] [fps=30] [loops=1]: the story page's loop as a film, frame by frame
// from the page held at each moment, so no frame is dropped. URL (default the story page on 5322); SET='{"samples":2}'
// changes look values; DPR=2 draws it twice the size and brings it down with lanczos; CRF (16). FROM=a TO=b films only
// those seconds of the loop. DIR=<frames folder of a film that stopped> goes on from its last frame.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [out = "output/echo_x.mp4", size = "1024x1024", fps = "30", loops = "1"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5322/story.html";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message));
await page.goto(url);
await page.waitForFunction(() => window.__echo && window.__echo.state.frame > 2, null, { timeout: 90000 });
await page.addStyleTag({ content: ".lil-gui,body>div{display:none!important}" });
const T = await page.evaluate((s) => {
  const m = window.__echo;
  const before = { ...m.look };
  if (s) Object.assign(m.look, JSON.parse(s));
  for (const k of Object.keys(m.look)) if (m.look[k] !== before[k]) m.changed(k);
  m.state.film = true;
  return m.state.loop;
}, process.env.SET);
const from = +(process.env.FROM ?? 0);
const span = process.env.TO ? +process.env.TO - from : T;
const n = Math.round(span * +fps);
const tmp = process.env.DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "echo-film-"));
const have = fs.readdirSync(tmp).filter((f) => /^f\d{4}\.png$/.test(f)).length;
const t0 = Date.now();
// (a bar above Claude Code's prompt while it renders, and a notification when it is done: ~/.claude/progress)
const shown = await import(path.join(os.homedir(), ".claude/progress/progress.mjs")).then(({ job }) => job(path.basename(out, ".mp4"), n, { unit: "frames" }), () => undefined);
for (let i = have; i < n; i++) {
  await page.evaluate(
    (at) =>
      new Promise((done) => {
        const m = window.__echo;
        m.state.hold = at;
        const f0 = m.state.frame;
        const f = () => (m.state.frame - f0 < 2 ? requestAnimationFrame(f) : done(0));
        requestAnimationFrame(f);
      }),
    from + (i / n) * span,
  );
  fs.writeFileSync(path.join(tmp, `f${String(i).padStart(4, "0")}.png`), await page.screenshot({ timeout: 60000 }));
  shown?.tick(i + 1);
  if (i % 60 === 59) console.log(`${i + 1}/${n} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-stream_loop", String(+loops - 1), "-framerate", fps, "-i", path.join(tmp, "f%04d.png"), "-vf", `scale=${w}:${h}:flags=lanczos`, "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", process.env.CRF ?? "16", "-preset", "slow", "-movflags", "+faststart", out]);
fs.rmSync(tmp, { recursive: true });
const mb = (fs.statSync(out).size / 1e6).toFixed(1);
console.log(`${out}: ${mb} MB, ${n * +loops} frames at ${fps} fps, ${((Date.now() - t0) / 1000).toFixed(0)} s${bad.length ? `\n${bad.join("\n")}` : ""}`);
shown?.finish(`${mb} MB`);
