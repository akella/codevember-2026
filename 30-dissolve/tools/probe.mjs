import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-")); const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu","--enable-features=Vulkan,WebGPU","--use-angle=metal","--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
page.on("pageerror", (e) => console.log("error", e.message));
await page.goto("http://localhost:5330/?clean&" + (process.env.QUERY ?? ""));
await page.waitForFunction(() => window.__dissolve && window.__dissolve.state.frame > 1, null, { timeout: 90000 });
if (process.env.EVAL) await page.evaluate(process.env.EVAL);
const out = process.env.PROBE ? await page.evaluate(new (Object.getPrototypeOf(async function () {}).constructor)(fs.readFileSync(process.env.PROBE, "utf8"))) : await page.evaluate(() => {
  const d = window.__dissolve; d.state.pause = true; const c = d.creature; d.params.wander=false; c.goto(12,-2); const lines = [];
  for (let f = 0; f < 900; f++) {
    c.step(1/60);
    const q = c.q; const tilt = Math.acos(Math.min(1, 1 - 2*(q.x*q.x+q.z*q.z)))*57.3;
    if (tilt > 12 || Math.hypot(c.vel.x,c.vel.z) > 1.2) lines.push(`f${f} t${c.time.toFixed(2)} tilt${tilt.toFixed(1)} v${c.vel.x.toFixed(2)},${c.vel.y.toFixed(2)},${c.vel.z.toFixed(2)} w${c.w.x.toFixed(2)},${c.w.y.toFixed(2)},${c.w.z.toFixed(2)} y${c.pos.y.toFixed(2)} loads ${c.legs.map(l=>l.swing?'S':l.load.toFixed(1)).join(' ')} F ${c.legs.map(l=>l.F).join(',')}`);
    if (lines.length > 14) break;
  }
  return lines.join("\n");
});
console.log(out); await browser.close(); process.exit(0);
