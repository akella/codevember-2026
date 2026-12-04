// node tools/loader.mjs <out.png> [WxH] [moments of a pass, 0..1 ...]: the loader alone (the page's script never
// runs), its animations held at those moments, tiled. URL as the others; DPR; COLS.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [out = "loader.png", size = "960x540", ...at] = process.argv.slice(2);
if (!at.length) at.push("0.15", "0.3", "0.42", "0.5", "0.58", "0.7", "0.85", "1");
const url = process.env.URL ?? "http://localhost:5325/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h ?? w }, deviceScaleFactor: +(process.env.DPR ?? 1) });
await page.route(/\/src\/(index|hall)\.ts/, (r) => r.abort());
await page.goto(url);
await page.waitForSelector("#loader .veil");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "veil-loader-"));
const files = [];
for (const [i, t] of at.entries()) {
  await page.evaluate((t) => {
    for (const a of document.getAnimations()) {
      a.pause();
      const lap = Number(a.effect.getComputedTiming().duration);
      const pass = parseFloat(getComputedStyle(document.getElementById("loader")).getPropertyValue("--lap")) * 1000;
      a.currentTime = t * pass + (lap < pass ? 0 : 0);
    }
  }, +t);
  const file = path.join(tmp, `l${i}.png`);
  fs.writeFileSync(file, await page.screenshot());
  files.push(file);
}
await browser.close();
const cols = +(process.env.COLS ?? Math.min(4, files.length));
if (files.length === 1) fs.copyFileSync(files[0], out);
else execFileSync("magick", ["montage", ...files, "-tile", `${cols}x`, "-geometry", "+3+3", "-background", "#222", out]);
console.log(out);
