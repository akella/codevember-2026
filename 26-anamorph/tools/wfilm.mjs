// node tools/wfilm.mjs <out.mp4> [WxH=1280x720] [fps=30] [from=0] [to=1]: the whale page's loop (or a part, as playheads) as a film,
// frame by frame from the page held at each moment, so no frame is dropped. SET='{"pagePace":0.5}' changes look values
// (and rebakes); from/to as 34s 48s are story seconds; URL; DPR=2 (default) draws it twice the size and brings it down, for cleaner edges; CRF.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [out = "whale.mp4", size = "1280x720", fps = "30", from = "0", to = "1"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5326/whale.html";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("page error:", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__whale && window.__whale.state.frame > 2 && window.__whale.state.baked > 0, null, { timeout: 120000 });
await page.addStyleTag({ content: ".lil-gui,canvas+div,body>div:not(:has(canvas)){display:none!important}" });
if (process.env.SET)
  await page.evaluate(async (s) => {
    Object.assign(window.__whale.look, JSON.parse(s));
    await window.__whale.bake();
  }, process.env.SET);
const DURATION = await page.evaluate(() => window.__whale.duration);
// from/to ending in "s" are story seconds (they may wrap round the loop's end): turned into playheads here
const ph = async (v) => (String(v).endsWith("s") ? page.evaluate((x) => window.__whale.playheadOf(x), parseFloat(v)) : +v);
let [p0, p1] = [await ph(from), await ph(to)];
if (String(to).endsWith("s") && p1 <= p0) p1 += 1;
const n = Math.round((p1 - p0) * DURATION * +fps);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "whale-film-"));
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await page.evaluate(
    (at) =>
      new Promise((done) => {
        const r = window.__whale;
        r.state.hold = at;
        const f0 = r.state.frame;
        const f = () => (r.state.frame - f0 < 3 ? requestAnimationFrame(f) : done(0));
        requestAnimationFrame(f);
      }),
    (p0 + i / (DURATION * +fps)) % 1,
  );
  fs.writeFileSync(path.join(tmp, `f${String(i).padStart(4, "0")}.png`), await page.screenshot({ timeout: 60000 }));
  if (i % 60 === 59) console.log(`${i + 1}/${n} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", fps, "-i", path.join(tmp, "f%04d.png"), "-vf", `scale=${w}:${h}:flags=lanczos`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", process.env.CRF ?? "18", "-preset", "slow", "-movflags", "+faststart", out]);
fs.rmSync(tmp, { recursive: true });
console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${n} frames at ${fps} fps`);
