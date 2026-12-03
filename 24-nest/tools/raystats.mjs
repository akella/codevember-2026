// node tools/raystats.mjs [WxH]: what an average shadow ray of fireflies.html does (nodes, capsules, triangles).
// SET='{"rays":2}' changes the page's state first.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1600x1000"] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("pageerror", (e) => console.log("error", e.message.slice(0, 500)));
await page.goto(`http://localhost:5324/fireflies.html?clean`);
await page.waitForFunction(() => window.__nest && window.__nest.frame > 2, null, { timeout: 120000 });
const r = await page.evaluate(async (set) => {
  const m = window.__nest;
  m.state.play = false;
  window.requestAnimationFrame = () => 0;
  Object.assign(m.state, JSON.parse(set || "{}"));
  m.applyLook();
  for (let i = 0; i < 10; i++) m.render();
  const a = await m.fire.stats();
  m.state.probe = 5;
  for (let i = 0; i < 10; i++) m.render();
  const b = await m.fire.stats();
  return [...b].map((x, k) => x - a[k]);
}, process.env.SET ?? "");
const rays = r[3];
console.log(`${(rays / 10 / 1e6).toFixed(2)} M rays a frame; a ray: ${(r[0] / rays).toFixed(1)} nodes, ${(r[1] / rays).toFixed(1)} capsules, ${(r[2] / rays).toFixed(1)} triangles`);
await browser.close();
