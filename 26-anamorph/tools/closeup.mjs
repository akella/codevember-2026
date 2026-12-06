// node tools/closeup.mjs <url> <out.png> <box css px> t1 t2 ...: him up close at each hold (needs __ana.dbg().scr; WHO=scrC follows the one who comes after him), side by side
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const [url, out, box, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const V = 900;
const page = await browser.newPage({ viewport: { width: V, height: V }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2, null, { timeout: 90000 });
if (process.env.SET) await page.evaluate((s) => (Object.assign(window.__ana.look, JSON.parse(s)), window.__ana.refresh()), process.env.SET);
await page.addStyleTag({ content: ".lil-gui,canvas+div,body>div:not(:has(canvas)){display:none!important}" });
const tmp = fs.mkdtempSync(os.tmpdir() + "/closeup-");
const files = [];
const b = +box;
for (const t of ts) {
  const scr = await page.evaluate(
    async ([t, FOLLOW, WHO]) => {
      const a = window.__ana;
      a.state.hold = +t;
      const f0 = a.state.frame;
      await new Promise((res) => {
        const k = () => (a.state.frame >= f0 + 3 ? res() : requestAnimationFrame(k));
        requestAnimationFrame(k);
      });
      // (FOLLOW: slide the eye until he is in the middle of the picture)
      if (FOLLOW && a.eye)
        for (let k = 0; k < 3; k++) {
          const s = a.dbg()[WHO];
          const r = document.querySelector("canvas").getBoundingClientRect();
          a.eye.pan.addScaledVector(a.eye.right, (s[0] - 0.5) * r.width * a.eye.perPx).addScaledVector(a.eye.up, -(s[1] - 0.5) * r.height * a.eye.perPx);
          const f1 = a.state.frame;
          await new Promise((res) => {
            const k2 = () => (a.state.frame >= f1 + 3 ? res() : requestAnimationFrame(k2));
            requestAnimationFrame(k2);
          });
        }
      return a.dbg()[WHO];
    },
    [t, !!process.env.FOLLOW, process.env.WHO || "scr"],
  );
  const r = await page.evaluate(() => document.querySelector("canvas").getBoundingClientRect().toJSON());
  const x = Math.min(Math.max(r.x + scr[0] * r.width - b / 2, 0), V - b);
  const y = Math.min(Math.max(r.y + scr[1] * r.height - b / 2 + +(process.env.DY ?? 0), 0), V - b);
  const f = `${tmp}/${files.length}.png`;
  await page.screenshot({ path: f, clip: { x, y, width: b, height: b } });
  files.push(f);
}
await browser.close();
const cols = Math.min(files.length, +(process.env.COLS ?? 8));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", `${tmp}/%d.png`, "-vf", `tile=${cols}x${Math.ceil(files.length / cols)}`, "-frames:v", "1", out]);
console.log(out, files.length);
