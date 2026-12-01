// node hold.mjs out-prefix t1 t2 ... : stills of torus.html at given times (grain off)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [pre, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
page.on("console", (m) => m.text().startsWith("magma:") && console.log(m.text()));
const set = Object.assign({ grain: 0 }, JSON.parse(process.env.SET ?? "{}"));
await page.goto((process.env.URL ?? "http://localhost:5323/torus.html") + `?set=${encodeURIComponent(JSON.stringify(set))}`);
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3);
await page.addStyleTag({ content: ".lil-gui,#stats,#nav{display:none!important}" });
for (const [i, t] of ts.entries()) {
  await page.evaluate(async (t) => { const m = window.__magma; m.state.hold = t; for (let k = 0; k < 3; k++) await m.step(); }, +t);
  await page.screenshot({ path: `${pre}${i}.png` });
}
await browser.close();
