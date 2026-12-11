// node tools/time.mjs [WxH] [playheads, comma separated]: what a frame costs the card at places in the loop, each
// frame waited for. SET='{"water":0}' changes look values first; QUERY goes on the address.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1280x800", ats = "0.1,0.35,0.6,0.85"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5328/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
await page.goto(url);
await page.waitForFunction(() => window.__hive?.time, null, { timeout: 40000 });
const out = await page.evaluate(
  async ([s, ats]) => {
    const r = window.__hive;
    if (s) (Object.assign(r.look, JSON.parse(s)), r.refresh());
    const res = [];
    for (const t of ats) res.push((await r.time(t)).toFixed(1));
    return res;
  },
  [process.env.SET, ats.split(",").map(Number)],
);
console.log(`${size} ms at ${ats}: ${out.join("  ")}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
