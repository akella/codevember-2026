// node tools/same.mjs [frames...] : a fingerprint of the veil (every bit of every particle's place) so many
// frames into a lap. A change that is meant to leave the cloth alone must leave these alone. URL as in shot.mjs
// (a page whose hook has `run`, or the studio page's own `bring` and `sim`).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const frames = process.argv.slice(2).map(Number);
if (!frames.length) frames.push(300, 620, 1224);
const url = process.env.URL ?? "http://localhost:5325/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
page.on("console", (m) => m.type() === "error" && !m.text().includes("404") && console.log(m.text().slice(0, 600)));
await page.goto(url);
await page.waitForFunction(() => window.__veil && window.__veil.state.frame > 2, null, { timeout: 60000 });
const out = await page.evaluate(async (frames) => {
  const r = window.__veil;
  r.ctl.manual = true;
  const bring = r.run ? r.run.bring : r.bring;
  const res = {};
  for (const f of frames) {
    bring(f);
    const { pos } = await r.sim.read();
    const u = new Uint32Array(pos.buffer, pos.byteOffset, pos.length);
    let h = 2166136261;
    for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619) >>> 0;
    res[f] = h.toString(16);
  }
  return res;
}, frames);
console.log(JSON.stringify(out));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
