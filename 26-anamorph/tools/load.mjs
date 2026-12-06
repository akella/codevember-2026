// node tools/load.mjs [url]: when each stage of a page's start is reached, ms from navigation (the worker's own log lines between). DPR (default 2).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: +(process.env.DPR || 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 600)));
page.on("console", (m) => { const t = m.text(); if (/^\[load\]|bake|compose|light|flow|ms/i.test(t)) console.log("  con", (Date.now() - t0), t.slice(0, 200)); });
const t0 = Date.now();
await page.goto(process.argv[2] || "http://localhost:5326/");
const seen = {};
const mark = (k) => { if (!(k in seen)) { seen[k] = Date.now() - t0; console.log(k, seen[k]); } };
for (;;) {
  const s = await page.evaluate(() => { const a = window.__ana; if (!a || !a.state) return null; const s = a.state; return { source: s.source, baked: s.baked, flow: s.flow, warm: s.warm, busy: s.busy, frame: s.frame, round: s.round }; }).catch(() => null);
  if (!s) { await page.waitForTimeout(30); if (Date.now() - t0 > 90000) break; continue; }
  mark("ana");
  if (s.source) mark("source");
  if (s.flow) mark("flow");
  if (s.round > 0) mark("light round 1");
  if (s.baked) mark("baked");
  if (s.warm > 0) mark("warm>0");
  if (s.warm > 30) mark("warm>30");
  if (s.warm > 60) mark("warm>60");
  if (s.warm > 120) mark("warm>120");
  if (!s.busy) { mark("ready"); break; }
  if (Date.now() - t0 > 90000) break;
  await page.waitForTimeout(30);
}
await browser.close();
