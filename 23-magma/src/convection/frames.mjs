// frames of convection.html in time: node src/convection/frames.mjs out-prefix n interval-ms [WxH]
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [pre, n = 4, gap = 2000, size = "540x960"] = process.argv.slice(2);
const [w, h] = size.split("x").map(Number);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("console", (m) => (m.text().startsWith("magma:") || m.type() === "error") && console.log(m.text()));
await page.goto("http://localhost:5323/convection.html" + (process.env.SET ? `?set=${encodeURIComponent(process.env.SET)}` : ""));
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3, null, { timeout: 180000 });
await page.addStyleTag({ content: ".lil-gui,#stats,#nav{display:none!important}" });
if (process.env.EYE)
  await page.evaluate((e) => {
    const [x, y, z, tx, ty, tz] = e.split(",").map(Number);
    const m = window.__magma;
    m.camera.position.set(x, y, z);
    m.controls.target.set(tx, ty, tz);
    m.controls.update();
  }, process.env.EYE);
await page.waitForTimeout(500);
for (let i = 0; i < +n; i++) {
  await page.screenshot({ path: `${pre}${i}.png` });
  console.log(i, await page.evaluate(() => window.__magma.state.steps));
  await page.waitForTimeout(+gap);
}
await browser.close();
