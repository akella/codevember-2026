// node tools/diff.mjs a.png b.png: mean and largest difference of two stills (for loop seams)
import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const b = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}` });
const p = await b.newPage();
const [a, c] = process.argv.slice(2).map((f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64"));
const r = await p.evaluate(async ([a, c]) => {
  const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = s; });
  const [ia, ic] = [await load(a), await load(c)];
  const cv = new OffscreenCanvas(ia.width, ia.height), x = cv.getContext("2d");
  x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, ia.width, ia.height).data;
  x.drawImage(ic, 0, 0); const dc = x.getImageData(0, 0, ia.width, ia.height).data;
  let s = 0, m = 0; for (let i = 0; i < da.length; i += 4) for (let k = 0; k < 3; k++) { const d = Math.abs(da[i + k] - dc[i + k]); s += d; m = Math.max(m, d); }
  return { mean: s / (da.length * 0.75), max: m };
}, [a, c]);
console.log(r); await b.close();
