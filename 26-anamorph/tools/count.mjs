// node tools/count.mjs "<url>?count" t1 t2 ...: what a ray of the clouds does on average at each hold of the lap (the page's __ana.count()):
// samples by a cloud, asks of the fine cells, of those that found cloud, strides through clear air. ?count=2: rays that ran out of steps.
// SETS (env, JSON): [[name, "js"], ...] run before each count.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [url, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
page.on("console", (m) => m.type() === "error" && !/404/.test(m.text()) && console.log("CONSOLE", m.text().slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
const sets = process.env.SETS ? JSON.parse(process.env.SETS) : [["", ""]];
for (const t of ts) {
  await page.evaluate((t) => (window.__ana.state.hold = +t), t);
  await page.waitForTimeout(3500);
  for (const [name, js] of sets) {
    if (js) await page.evaluate((e) => eval(e), js);
    await page.waitForTimeout(400);
    const c = await page.evaluate(() => window.__ana.count());
    console.log(`t ${t} ${name.padEnd(14)} rays ${c.rays}  by a cloud ${c.byCloud.toFixed(1)}  asks ${c.asks.toFixed(1)}  found ${c.found.toFixed(1)}  strides ${c.strides.toFixed(1)}`);
  }
}
await browser.close();
