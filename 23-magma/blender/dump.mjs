// node blender/dump.mjs <out.json> : the particle page's state after its warm-up (SET='{"warm":50}' to run longer), for Blender
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const out = process.argv[2] ?? "dump.json";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
const set = process.env.SET ? `?set=${encodeURIComponent(process.env.SET)}` : "";
await page.goto("http://localhost:5323/particles.html" + set);
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3, null, { timeout: 300000 });
await page.waitForTimeout(+(process.env.WAIT ?? 500));
const d = await page.evaluate(() => window.__magma.dump());
fs.writeFileSync(out, JSON.stringify(d));
console.log("wrote", out, (fs.statSync(out).size / 1e6).toFixed(1), "MB, sim time", d.time.toFixed(1));
await browser.close();
