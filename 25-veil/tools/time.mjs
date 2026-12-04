// node tools/time.mjs [WxH] [phase] : how long a frame takes, and each part of it (pages that give `steps`).
// Each is run N times over and the GPU waited for, so it is the work that is timed, not the screen's rate.
// URL as in shot.mjs; EVAL runs js first; DPR (default 2); N (default 120); ROUNDS (default 3: the least of them is kept).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1512x900", at = "0.42"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5325/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 2) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 800)));
page.on("console", (m) => ["error"].includes(m.type()) && !m.text().includes("404") && bad.push(m.text().slice(0, 800)));
await page.goto(url);
await page.waitForFunction(() => window.__veil && window.__veil.state.frame > 2, null, { timeout: 60000 });
if (process.env.EVAL) await page.evaluate(process.env.EVAL);
const out = await page.evaluate(
  async ({ at, N, ROUNDS }) => {
    const r = window.__veil;
    const device = r.renderer.backend.device;
    r.ctl.manual = true;
    const F = r.F;
    const g0 = Math.round(at * F);
    const done = () => device.queue.onSubmittedWorkDone();
    const time = async (fn) => {
      let best = 1e9;
      for (let k = 0; k < ROUNDS; k++) {
        await done();
        const t0 = performance.now();
        for (let i = 0; i < N; i++) fn(i);
        await done();
        best = Math.min(best, (performance.now() - t0) / N);
      }
      return +best.toFixed(2);
    };
    const res = {};
    res.pixels = `${r.renderer.domElement.width}x${r.renderer.domElement.height}`;
    r.pose(g0);
    r.draw();
    res.whole = await time((i) => (r.pose(g0 + i), r.draw()));
    res.sim = await time((i) => r.pose(g0 + N + i));
    r.pose(g0);
    r.draw();
    if (r.steps) for (const [k, f] of Object.entries(r.steps)) res[k] = await time(() => f());
    return res;
  },
  { at: +at, N: +(process.env.N ?? 120), ROUNDS: +(process.env.ROUNDS ?? 3) },
);
console.log(JSON.stringify(out));
if (bad.length) console.log([...new Set(bad)].join("\n"));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
