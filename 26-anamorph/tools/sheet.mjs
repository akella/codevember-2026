// node tools/sheet.mjs <url> <out.png> <size px> t1 t2 ...: the whole picture at each hold, side by side (COLS a row)
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const [url, out, size, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: +size, height: +size }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2, null, { timeout: 90000 });
if (process.env.SET) await page.evaluate((s) => (Object.assign(window.__ana.look, JSON.parse(s)), window.__ana.refresh()), process.env.SET);
await page.addStyleTag({ content: ".lil-gui,canvas+div,body>div:not(:has(canvas)){display:none!important}" });
const tmp = fs.mkdtempSync(os.tmpdir() + "/sheet-");
const files = [];
for (const t of ts) {
  await page.evaluate(async (t) => {
    const a = window.__ana;
    a.state.hold = +t;
    const wait = (n) =>
      new Promise((res) => {
        const f0 = a.state.frame;
        const k = () => (a.state.frame >= f0 + n ? res() : requestAnimationFrame(k));
        requestAnimationFrame(k);
      });
    await wait(3);
  }, t);
  if (process.env.LOG) console.log(t, JSON.stringify(await page.evaluate((e) => eval(e), process.env.LOG)));
  const f = `${tmp}/${files.length}.png`;
  await page.screenshot({ path: f });
  files.push(f);
}
await browser.close();
const cols = Math.min(files.length, +(process.env.COLS ?? 4));
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  ...files.flatMap((f) => ["-i", f]),
  "-filter_complex",
  `xstack=inputs=${files.length}:layout=${files.map((_, i) => `${i % cols ? Array.from({ length: i % cols }, (_, k) => "w" + k).join("+") : 0}_${Math.floor(i / cols) ? Array.from({ length: Math.floor(i / cols) }, (_, k) => "h" + k * cols).join("+") : 0}`).join("|")}`,
  out,
]);
console.log(out, files.length);
