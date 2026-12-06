// node tools/probe.mjs <url> "<js expr per hold>" t1 t2 ...: sets __ana.state.hold to each t, waits two frames, prints the expression
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [url, expr, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2, null, { timeout: 90000 });
for (const t of ts) {
  const r = await page.evaluate(async ([t, expr]) => {
    const a = window.__ana;
    a.state.hold = +t;
    const f0 = a.state.frame;
    await new Promise((res) => {
      const k = () => (a.state.frame >= f0 + 2 ? res() : requestAnimationFrame(k));
      requestAnimationFrame(k);
    });
    return JSON.stringify(eval(expr));
  }, [t, expr]);
  console.log(t, r);
}
await browser.close();
