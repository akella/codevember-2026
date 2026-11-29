// node tools/time.mjs [WxH] [moments ...]: how long a frame takes on the GPU at each moment (the page headless, frames
// drawn back to back and waited for). URL, SET as for shot.mjs.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1600x1000", ...shots] = process.argv.slice(2);
if (!shots.length) shots.push("0", "5", "10", "15", "20");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("pageerror", (e) => console.log("error", e.message.slice(0, 500)));
await page.goto(process.env.URL ?? "http://localhost:5322/");
await page.waitForFunction(() => window.__echo && window.__echo.state.frame > 2, null, { timeout: 90000 });
await page.evaluate(async (set) => {
  const m = window.__echo;
  const before = { ...m.look };
  Object.assign(m.look, JSON.parse(set ?? "{}"));
  for (const k of Object.keys(m.look).filter((k) => m.look[k] !== before[k])) await m.changed(k);
}, process.env.SET);
for (const t of shots) {
  const ms = await page.evaluate(async (t) => {
    const m = window.__echo;
    m.state.hold = t;
    for (let i = 0; i < 3; i++) m.render();
    await m.device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) m.render();
    await m.device.queue.onSubmittedWorkDone();
    return (performance.now() - t0) / 10;
  }, +t);
  console.log(`${t} s: ${ms.toFixed(1)} ms`);
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
