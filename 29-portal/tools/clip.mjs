// node tools/clip.mjs <outdir> <from 0..1> <to 0..1> [fps] [WxH]: frames of the page held one after another at
// loop times from..to (the page's loop length, or SECS), for short checks of motion; each frame waits SETTLE draws (default 4).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [dir = "clip", from = "0.1", to = "0.12", fps = "30", size = "1280x800"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("pageerror", (e) => console.log("page error", e.message));
await page.goto(url);
await page.waitForFunction(() => window.__portal && window.__portal.state.frame > 2, null, { timeout: 90000 });
fs.mkdirSync(dir, { recursive: true });
const secs = process.env.SECS ? +process.env.SECS : await page.evaluate(() => window.__portal.seconds);
const n = Math.max(1, Math.round((+to - +from) * secs * +fps));
for (let i = 0; i < n; i++) {
  const at = +from + i / (secs * +fps);
  await page.evaluate(
    ([at, k]) =>
      new Promise((r) => {
        window.__portal.state.hold = at;
        let j = 0;
        const f = () => (++j < k ? requestAnimationFrame(f) : r(0));
        requestAnimationFrame(f);
      }),
    [at, +(process.env.SETTLE ?? 4)],
  );
  fs.writeFileSync(`${dir}/f${String(i).padStart(4, "0")}.png`, await page.screenshot());
  process.stdout.write(`\r${i + 1} / ${n}`);
}
console.log();
await browser.close();
