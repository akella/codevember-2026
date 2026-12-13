// node tools/parts.mjs [WxH]: what a frame costs with each part left out in turn
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1280x800"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: process.env.FLAGS ? process.env.FLAGS.split(" ") : [] });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
page.on("console", (m) => m.text().startsWith("portal") && console.log(m.text()));
await page.goto(url);
await page.waitForFunction(() => window.__portal?.state.ready, null, { timeout: 90000 });
const out = await page.evaluate(async ([list, set]) => {
  const r = window.__portal;
  if (set) {
    Object.assign(r.look, JSON.parse(set));
    r.refresh();
    r.rebuild("all");
    while (r.state.busy) await new Promise((f) => setTimeout(f, 50));
  }
  const res = {};
  for (const [i, off] of list.entries()) {
    r.state.off = off;
    res[i + " " + JSON.stringify(off)] = (await r.time(0.2, 10)).toFixed(1);
  }
  return res;
}, [JSON.parse(process.env.LIST ?? '[{}, {"mirror": true}, {"frox": true}, {"pipe": true}, {"frox": true, "mirror": true, "pipe": true}]'), process.env.SET]);
console.log(out);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
