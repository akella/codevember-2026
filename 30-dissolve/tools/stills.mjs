// The same views from two builds of the page, for comparing them: paused, high quality, the canvas only.
//   node tools/stills.mjs <out dir> <name>=<url> [<name>=<url> ...]
// (paused at t=1 unless a view gives its own t)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";

const [out, ...sources] = process.argv.slice(2);
// VIEWS='{"name":"&t=2&x=..."}' replaces these
const views = process.env.VIEWS ? JSON.parse(process.env.VIEWS) : {
  start: "",
  floor: "&x=1.4&z=3.2&y=1.2&pitch=-0.75",
  wall: "&turn=3.14&pitch=0.05",
  side: "&turn=1.4&pitch=-0.1",
  chamber: "&x=0.75&z=1.35&y=1.0&pitch=-0.3",
};
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist"],
});
fs.mkdirSync(out, { recursive: true });
for (const source of sources) {
  const [name, url] = source.split("=");
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log(name, "page error:", e.message));
  const bytes = { webp: 0, jpg: 0 };
  page.on("response", async (r) => {
    const m = r.url().match(/surfaces\/.*\.(webp|jpg)$/);
    if (m) bytes[m[1]] += (await r.body().catch(() => Buffer.alloc(0))).length;
  });
  for (const [view, query] of Object.entries(views)) {
    await page.goto(`${url}?clean&q=high${/(^|&)t=/.test(query) ? "" : "&t=1"}${query}`);
    await page.waitForFunction(() => document.getElementById("load")?.hidden, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
    await page.locator("canvas").screenshot({ path: `${out}/${view}-${name}.png` });
  }
  console.log(name, "surface textures:", Object.entries(bytes).map(([k, v]) => `${k} ${(v / 1e6).toFixed(2)} MB`).join(", "), "(over 5 loads)");
  await page.close();
}
await browser.close();
