// node tools/hull.mjs [WxH] [playheads] [check|steps|time]: of hybrid.html, the check that nothing is met before the
// hull (bad must be 0), the march's steps a pixel (to the hull, after it, reflection, under water), or what a frame
// costs with the hull and without, turn about (or with each of SETS='[{…},{…}]'). SET='{"hull":0}' changes look values first.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1024x1024", ats = "0.1,0.35,0.6,0.85", what = "check"] = process.argv.slice(2);
const url = "http://localhost:5328/hybrid.html?clean&" + (what === "check" ? "dbg=4&" : what === "steps" ? "dbg=5&" : "") + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
page.on("console", (m) => (m.type() === "error" || m.type() === "warning" || m.text().startsWith("hive")) && console.log(m.type(), m.text().slice(0, 600)));
await page.goto(url);
await page.waitForFunction(() => window.__hive?.time, null, { timeout: 90000 });
const out = await page.evaluate(
  async ([ats, what, set, sets]) => {
    const r = window.__hive;
    if (sets) globalThis.__sets = sets;
    if (set) (Object.assign(r.look, JSON.parse(set)), r.refresh());
    const res = [];
    for (const t of ats) {
      if (what !== "time") res.push(JSON.stringify(await r.check(t)));
      else {
        // (turn about, twice over: something else on the card shows as the two rounds disagreeing)
        const sets = JSON.parse(globalThis.__sets ?? '[{"hull":1},{"hull":0}]'),
          row = sets.map(() => []);
        for (let round = 0; round < 3; round++)
          for (let i = 0; i < sets.length; i++) {
            const { dbg = 0, ...lk } = sets[i];
            r.state.dbg = dbg;
            Object.assign(r.look, lk);
            r.refresh();
            row[i].push((await r.time(t, 16)).toFixed(1));
          }
        res.push(`${t}:\n` + sets.map((v, i) => `  ${JSON.stringify(v).padEnd(28)} ${row[i].join("  ")}`).join("\n"));
      }
    }
    return res;
  },
  [ats.split(",").map(Number), what, process.env.SET, process.env.SETS],
);
console.log(out.join("\n"));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
