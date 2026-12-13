// node tools/sheet.mjs <out.png> [WxH] [n]: n stills along the loop, one page, as a contact sheet (SET, QUERY as shot.mjs)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "sheet.png", size = "640x400", n = "6"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const count = process.env.TIMES ? process.env.TIMES.split(",").length : +n;
const cols = Math.ceil(Math.sqrt(count * 1.2));
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
await page.goto(url);
await page.waitForFunction(() => window.__portal?.state.ready, null, { timeout: 90000 });
if (process.env.SET)
  await page.evaluate(async (s) => {
    const r = window.__portal;
    Object.assign(r.look, JSON.parse(s));
    r.refresh();
    r.rebuild("all");
    while (r.state.busy) await new Promise((f) => setTimeout(f, 50));
  }, process.env.SET);
const shots = [];
// TIMES="0.4,0.45": these places in the loop instead of n even ones
const times = process.env.TIMES ? process.env.TIMES.split(",").map(Number) : Array.from({ length: +n }, (_, i) => i / +n);
for (let i = 0; i < times.length; i++) {
  await page.evaluate(async (t) => {
    window.__portal.state.hold = t;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
  }, times[i]);
  shots.push((await page.screenshot()).toString("base64"));
}
const sheet = await browser.newPage({ viewport: { width: w * cols, height: h * Math.ceil(count / cols) } });
await sheet.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(${cols},${w}px);background:#000">${shots.map((s, i) => `<div style="position:relative"><img src="data:image/png;base64,${s}" style="display:block"><span style="position:absolute;left:6px;top:4px;color:#fff;font:12px monospace">${times[i].toFixed(3)}</span></div>`).join("")}</body>`);
fs.writeFileSync(out, await sheet.screenshot());
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
