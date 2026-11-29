// node tools/profile.mjs [WxH]: what each part of the picture costs. One page load; for each variant (a few look values
// changed from the room's own) the GPU ms a frame at a few moments, and the difference from the base. URL as for
// shot.mjs; DPR; AT="7,12" the moments; N frames each; ONLY="shaft,mirror" a few variants by name (base always).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1600x1000"] = process.argv.slice(2);
const at = (process.env.AT ?? "3,7,10,12,15,17,20,22").split(",").map(Number);
const N = +(process.env.N ?? 10);
const VARIANTS = {
  base: {},
  "half pixels": { detail: 0.6 },
  "detail 0.8": { detail: 0.8 },
  "detail 1.2": { detail: 1.2 },
  "detail 1.0": { detail: 1.0 },
  "tiny pixels": { detail: 0.05 },
  "tiny, no skin": { detail: 0.05, skinned: false },
  "tiny mannequin": { detail: 0.05, mesh: false },
  "no shaft": { shaft: 0 },
  "no frame mirror": { frameMirror: 0 },
  "no wall mirror": { wallMirror: 0 },
  "no gold veins": { veinGold: 0 },
  "no floor polish": { polish: 0 },
  "bounces 6": { bounces: 6 },
  "bounces 3": { bounces: 3 },
  "mesh 2 deep": { meshDepth: 2 },
  "mesh 4 deep": { meshDepth: 4 },
  "mannequin": { mesh: false },
  "rigid only": { skinned: false },
  "no bloom": { bloom: 0 },
  "no ball air": { ballAir: 0 },
  "no ball bounce": { ballBounce: 0 },
  "all room off": { shaft: 0, frameMirror: 0, wallMirror: 0, veinGold: 0 },
  "base again": {},
};
const only = process.env.ONLY?.split(",");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("error", e.message.slice(0, 500)));
await page.goto(process.env.URL ?? "http://localhost:5322/");
await page.waitForFunction(() => window.__echo && window.__echo.state.frame > 2, null, { timeout: 90000 });
await page.evaluate(() => (window.__orig = { ...window.__echo.look }));
let baseMs = null;
for (const [name, set] of Object.entries(VARIANTS)) {
  if (only && !name.startsWith("base") && !only.some((o) => name.includes(o))) continue;
  const ms = await page.evaluate(
    async ([set, at, n]) => {
      const m = window.__echo;
      const want = { ...window.__orig, ...set };
      for (const k of Object.keys(want)) {
        if (m.look[k] === want[k]) continue;
        m.look[k] = want[k];
        await m.changed(k);
      }
      const out = [];
      for (const t of at) {
        m.state.hold = t;
        for (let i = 0; i < 3; i++) m.render();
        await m.device.queue.onSubmittedWorkDone();
        // (the best of three: other work on the GPU, a browser tab, only ever adds)
        let best = 1e9;
        for (let r = 0; r < 3; r++) {
          const t0 = performance.now();
          for (let i = 0; i < n; i++) m.render();
          await m.device.queue.onSubmittedWorkDone();
          best = Math.min(best, (performance.now() - t0) / n);
        }
        out.push(best);
      }
      return out;
    },
    [set, at, N],
  );
  const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  if (name === "base") baseMs = mean;
  console.log(`${name.padEnd(16)} ${mean.toFixed(1).padStart(5)} ms  (${ms.map((x) => x.toFixed(0)).join(" ")})${name === "base" ? "" : `  ${(mean - baseMs).toFixed(1).padStart(6)}`}`);
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
