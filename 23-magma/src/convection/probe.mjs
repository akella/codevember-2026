import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
page.on("console", (m) => (m.text().startsWith("magma:") || m.type()==="error") && console.log(m.text()));
await page.goto("http://localhost:5323/convection.html" + (process.env.SET ? `?set=${encodeURIComponent(process.env.SET)}` : ""));
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3, null, {timeout: 180000});
for (let i = 0; i < +(process.env.N ?? 3); i++) {
  console.log(JSON.stringify(await page.evaluate(() => window.__magma.probe())));
  await page.waitForTimeout(+(process.env.GAP ?? 1000));
}
await browser.close();
