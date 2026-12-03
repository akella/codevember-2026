// node tools/film.mjs <out.mp4> [WxH=1024x1024] [fps=30] [loops=1]: canopy.html as a film, frame by frame from the
// page held at each moment (so no frame is dropped), drawn at twice the size (DPR) and brought down with lanczos.
// SEASONS=1: over the loops the wood goes summer, autumn, winter and back to summer (it ends as it began, so the
// film loops too); the sun's maps and the air's light are made again for every frame the season moves in.
// URL extra query (Q), CRF. The loop is 18 s, so fps 30 shows 540 frames a loop and the last leads back to the first.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [out = "output/canopy_x.mp4", size = "1024x1024", fps = "30", loops = "1"] = process.argv.slice(2);
const SEASONS = !!process.env.SEASONS;
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--use-angle=metal"] });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("error", e.message.slice(0, 400)));
await page.goto(`http://localhost:5324/?clean&wide&cap=1e9${process.env.Q ?? ""}`);
await page.waitForFunction(() => window.__nest && window.__nest.frame > 2, null, { timeout: 120000 });
const LOOP = await page.evaluate(() => {
  window.__nest.state.play = false;
  window.requestAnimationFrame = () => 0; // (only our frames)
  document.getElementById("loader")?.remove();
  return 18;
});
const total = LOOP * +loops;
const n = Math.round(total * +fps);
// the seasons over the film (shares of it): summer, turning, autumn, falling, winter, spring, summer
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const seasonAt = (u) => {
  const k = [0.08, 0.22, 0.33, 0.5, 0.66, 0.86];
  const turned = u < k[0] ? 0 : u < k[1] ? ease((u - k[0]) / (k[1] - k[0])) : u < k[4] ? 1 : 1 - ease((u - k[4]) / (k[5] - k[4]));
  const fallen = u < k[2] ? 0 : u < k[3] ? ease((u - k[2]) / (k[3] - k[2])) : u < k[4] ? 1 : 1 - ease((u - k[4]) / (k[5] - k[4]));
  return [turned, fallen];
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "canopy-film-"));
// (a bar above Claude Code's prompt while it renders, and a notification when it is done: ~/.claude/progress)
const shown = await import(path.join(os.homedir(), ".claude/progress/progress.mjs")).then(({ job }) => job(path.basename(out, ".mp4"), n, { unit: "frames" }), () => undefined);
const t0 = Date.now();
const canvas = page.locator("canvas").first();
for (let i = 0; i < n; i++) {
  const t = i / +fps;
  await page.evaluate(
    async ([t, s]) => {
      const m = window.__nest;
      m.state.time = t % 18;
      if (s) m.holdSeason(s[0], s[1]);
      for (let k = 0; k < 3; k++) m.render();
      await m.device.queue.onSubmittedWorkDone();
    },
    [t, SEASONS ? seasonAt(t / total) : null],
  );
  fs.writeFileSync(path.join(tmp, `f${String(i).padStart(4, "0")}.png`), await canvas.screenshot({ timeout: 60000 }));
  shown?.tick(i + 1);
  if (i % 60 === 59) console.log(`${i + 1}/${n} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", fps, "-i", path.join(tmp, "f%04d.png"), "-vf", `scale=${w}:${h}:flags=lanczos`, "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", process.env.CRF ?? "16", "-preset", "slow", "-movflags", "+faststart", out]);
// keep the first and last frames, to check the seam
fs.copyFileSync(path.join(tmp, "f0000.png"), out.replace(/\.mp4$/, "_first.png"));
fs.copyFileSync(path.join(tmp, `f${String(n - 1).padStart(4, "0")}.png`), out.replace(/\.mp4$/, "_last.png"));
fs.copyFileSync(path.join(tmp, "f0001.png"), out.replace(/\.mp4$/, "_second.png"));
fs.rmSync(tmp, { recursive: true });
const note = `${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${n} frames at ${fps} fps`;
shown?.finish(note);
console.log(`${out}: ${note}`);
