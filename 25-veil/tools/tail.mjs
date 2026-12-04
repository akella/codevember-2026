// node tools/tail.mjs [every]: through one lap, how high the veil's rear, middle and front are (the mean height of
// each third of its length, and the rear's lowest tenth), with where the guides are along the row. EVAL as shot's.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const every = +(process.argv[2] ?? 51);
const url = process.env.URL ?? "http://localhost:5325/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
page.on("pageerror", (e) => console.log("page:", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__veil && window.__veil.state.frame > 2, null, { timeout: 60000 });
if (process.env.EVAL) await page.evaluate(process.env.EVAL);
const rows = await page.evaluate(async (every) => {
  const r = window.__veil;
  r.ctl.manual = true;
  await new Promise((d) => setTimeout(d, 100));
  r.run.state.age = -1;
  const { NX, NY } = r.run, F = r.F, out = [];
  for (let f = every; f <= F; f += every) {
    r.run.bring(f);
    const { pos } = await r.sim.read();
    const third = [[], [], []];
    for (let i = 0; i < NX * NY; i++) third[Math.min(2, Math.floor(((i % NX) / NX) * 3))].push(pos[4 * i + 1]);
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const low = third[0].slice().sort((a, b) => a - b).slice(0, Math.floor(third[0].length / 10));
    out.push({ f, phase: f / F, guides: r.lap.xAt(f), rear: mean(third[0]), mid: mean(third[1]), front: mean(third[2]), rearLow: mean(low) });
  }
  return out;
}, every);
await browser.close();
console.log("frame phase  guides | rear   mid    front | rear's lowest tenth");
for (const o of rows) console.log(`${String(o.f).padStart(5)} ${o.phase.toFixed(2)}  ${o.guides.toFixed(2).padStart(6)} | ${o.rear.toFixed(2)}   ${o.mid.toFixed(2)}   ${o.front.toFixed(2)}  | ${o.rearLow.toFixed(2)}`);
