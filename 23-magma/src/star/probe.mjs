import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: +(process.env.W ?? 720), height: +(process.env.H ?? 1280) } });
await page.goto("http://localhost:5323/star.html" + (process.env.SET ? "?set=" + encodeURIComponent(process.env.SET) : ""));
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3);
console.log(JSON.stringify(await page.evaluate(() => window.__magma.probe())));
// timing of variants given as JSON list of look overrides
const vars = JSON.parse(process.env.VARS ?? "[{}]");
for (const v of vars) {
  const ms = await page.evaluate(async (v) => {
    const m = window.__magma;
    const keep = { ...m.look };
    Object.assign(m.look, v, { __n: undefined });
    const t = [];
    for (let i = 0; i < v.__n; i++) {
      await new Promise((r) => setTimeout(r, 30));
      t.push(await m.step());
    }
    Object.assign(m.look, keep);
    return t.sort((a, b) => a - b);
  }, { ...v, __n: +(process.env.N ?? 30) });
  console.log(JSON.stringify(v), [0, 0.1, 0.25, 0.5].map((f) => ms[Math.floor(f * (ms.length - 1))].toFixed(1)).join(" "));
  const gt = await page.evaluate(async (v) => {
    const m = window.__magma;
    const keep = { ...m.look };
    Object.assign(m.look, v);
    const all = [];
    for (let i = 0; i < 12; i++) all.push(await m.gpuTimes());
    Object.assign(m.look, keep);
    return all[0].map((_, k) => Math.min(...all.map((a) => a[k])));
  }, v);
  console.log("   gpu min ms per pass", gt.map((x) => x.toFixed(2)).join(" "));
}
await browser.close();
