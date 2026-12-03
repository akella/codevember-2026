// node tools/shot.mjs <out.png> [WxH]: renders the page headless with real WebGPU (Playwright's Chromium, Metal).
// URL (default the dev server), SET='{"turn":90}' changes state before the shot, WAIT frames to settle (default 30), DPR.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "shot.png", size = "1280x800"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5324/?clean";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 2000)));
page.on("console", (m) => {
  const t = m.text();
  if (t.startsWith("nest:")) console.log(t);
  if (["error", "warning"].includes(m.type())) bad.push(t.replace(/[ \t]+/g, " ").slice(0, 2000));
});
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__nest && window.__nest.frame > 2, null, { timeout: 120000 }).catch(() => bad.push("never started"));
console.log(`started in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (process.env.SET)
  await page.evaluate((s) => {
    const n = window.__nest;
    const v = JSON.parse(s);
    const turn = v.turn;
    delete v.turn;
    Object.assign(n.state, v);
    n.applyLook();
    if (turn !== undefined) {
      n.state.turn = turn;
      n.applyTurn();
    }
  }, process.env.SET);
const wait = +(process.env.WAIT ?? 30);
const ms = await page.evaluate(
  (wait) =>
    new Promise((done) => {
      const n = window.__nest;
      const f0 = n.frame,
        t0 = performance.now();
      const tick = () => (n.frame >= f0 + wait ? done((performance.now() - t0) / wait) : requestAnimationFrame(tick));
      tick();
    }),
  wait,
);
console.log(`~${ms.toFixed(1)} ms a frame`);
await page.locator("canvas").first().screenshot({ path: out });
if (bad.length) console.log("problems:\n" + [...new Set(bad)].slice(0, 12).join("\n---\n"));
await browser.close();
