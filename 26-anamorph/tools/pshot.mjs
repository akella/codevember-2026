// node tools/pshot.mjs <url> <out.png> [WxH]: renders a page headless with real WebGPU, waits for window.__ready,
// screenshots it and prints console errors and warnings. DPR sets the pixel ratio; WAIT adds milliseconds after ready.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [url = "http://localhost:5326/car.html", out = "shot.png", size = "1400x800"] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h ?? w }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push("pageerror: " + e.message.slice(0, 600)));
page.on("console", (m) => {
  const t = m.text();
  if (["error", "warning"].includes(m.type()) && !t.includes("404")) bad.push(`${m.type()}: ${t.replace(/\s+/g, " ").slice(0, 600)}`);
  else if (t.startsWith("car")) console.log(t);
});
await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 }).catch(() => bad.push("never ready"));
if (process.env.EVAL) console.log(JSON.stringify(await page.evaluate(process.env.EVAL)));
if (process.env.WAIT) await page.waitForTimeout(+process.env.WAIT);
const fps = await page.evaluate(
  () =>
    new Promise((r) => {
      let n = 0;
      const t0 = performance.now();
      const f = () => (++n < 30 ? requestAnimationFrame(f) : r((n / (performance.now() - t0)) * 1000));
      requestAnimationFrame(f);
    }),
);
fs.writeFileSync(out, await page.screenshot({ timeout: 60000 }));
console.log(`fps ${fps.toFixed(1)}`, bad.length ? `${bad.length} problems:\n${[...new Set(bad)].join("\n")}` : "clean");
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
