// node tools/rshot.mjs <url> <out.png> [WxH]: renders a page headless with real WebGPU (Playwright's own Chromium),
// waits for window.__ready, prints console errors and warnings, the frame rate it ran at, and window.__info if set.
// DPR sets the pixel ratio; FPSFOR sets how many seconds the frame rate is measured over (default 2).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [url = "http://localhost:5326/reefs.html", out = "shot.png", size = "1600x900"] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h ?? w }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 600)));
page.on("console", (m) => {
  if (["error", "warning"].includes(m.type()) && !m.text().includes("404")) bad.push(m.text().replace(/\s+/g, " ").slice(0, 600));
  else if (m.type() === "log") console.log("log:", m.text().slice(0, 300));
});
await page.goto(url);
await page.waitForFunction(() => window.__ready, null, { timeout: 180000 }).catch(() => bad.push("never ready"));
const secs = +(process.env.FPSFOR ?? 2);
const fps = await page.evaluate(
  (secs) =>
    new Promise((r) => {
      const f0 = window.__frames ?? 0;
      const t0 = performance.now();
      setTimeout(() => r(((window.__frames ?? 0) - f0) / ((performance.now() - t0) / 1000)), secs * 1000);
    }),
  secs,
);
const info = await page.evaluate(() => window.__info);
fs.writeFileSync(out, await page.screenshot({ timeout: 60000 }));
console.log(`fps ${fps.toFixed(1)}`);
if (info) console.log(JSON.stringify(info));
console.log(bad.length ? `${bad.length} problems:\n${[...new Set(bad)].join("\n")}` : "clean");
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
