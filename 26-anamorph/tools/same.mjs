// node tools/same.mjs <url> <out dir> t1 t2 ...: is the picture the same? At each hold of the lap, the page as it is and
// with each of VARIANTS (env, JSON: [[name, "js before", "js after"], ...]) set, each compared with the first of them
// (the one to trust): PSNR in dB, and the share of pixels off by more than 4/255 in some channel. RUN=90: each picture
// taken after so many frames of the lap played, not held (LOOP: the lap in seconds).
import { chromium } from "playwright-core";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const [url, out, ...ts] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const V = +(process.env.SIZE ?? 1000);
const page = await browser.newPage({ viewport: { width: V, height: V }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
page.on("console", (m) => (m.type() === "error" || /swizzle|WGSL|pipeline/i.test(m.text())) && console.log("CONSOLE", m.text().slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
await page.addStyleTag({ content: ".lil-gui,canvas+div,body>div:not(:has(canvas)){display:none!important}" });
fs.mkdirSync(out, { recursive: true });
const variants = JSON.parse(process.env.VARIANTS);
const frames = (n) =>
  page.evaluate(
    (n) =>
      new Promise((res) => {
        const a = window.__ana;
        const f0 = a.state.frame;
        const k = () => (a.state.frame >= f0 + n && !a.state.busy ? res() : requestAnimationFrame(k));
        requestAnimationFrame(k);
      }),
    n,
  );
const rows = variants.map(() => []);
const RUN = +(process.env.RUN ?? 0); // frames of motion before each picture
const DT = 1 / 60 / +(process.env.LOOP ?? 35.47);
for (const t of ts) {
  await page.evaluate((t) => (window.__ana.state.hold = +t), t);
  await frames(240);
  for (const [i, v] of variants.entries()) {
    if (v[1]) await page.evaluate((e) => eval(e), v[1]);
    if (RUN) {
      // (in motion: from RUN frames before the moment, settled there, played up to it a frame at a time)
      await page.evaluate(([t, n, dt]) => (window.__ana.state.hold = t - n * dt), [+t, RUN, DT]);
      await frames(200);
      await page.evaluate(
        ([t, n, dt]) =>
          new Promise((res) => {
            let k = n;
            const go = () => {
              window.__ana.state.hold = t - --k * dt;
              if (k > 0) requestAnimationFrame(go);
              else requestAnimationFrame(() => requestAnimationFrame(res));
            };
            requestAnimationFrame(go);
          }),
        [+t, RUN, DT],
      );
    } else await frames(+(process.env.SETTLE ?? 12));
    const f = `${out}/${t}-${i}.png`;
    await page.locator("canvas").first().screenshot({ path: f });
    if (v[2]) await page.evaluate((e) => eval(e), v[2]);
    if (i) {
      const r = spawnSync(
        "ffmpeg",
        [
          "-hide_banner",
          "-i",
          f,
          "-i",
          `${out}/${t}-0.png`,
          "-filter_complex",
          "[0][1]psnr;[0][1]blend=all_mode=difference,format=gray,lut=y='if(gt(val,4),255,0)',signalstats,metadata=print:key=lavfi.signalstats.YAVG",
          "-f",
          "null",
          "-",
        ],
        { encoding: "utf8" },
      );
      const psnr = +(/average:([\d.inf]+)/.exec(r.stderr)?.[1] ?? NaN);
      const off = +(/YAVG=([\d.]+)/.exec(r.stderr)?.[1] ?? NaN) / 2.55;
      rows[i].push({ psnr, off });
    }
  }
}
for (const [i, v] of variants.entries()) if (i) console.log(`${v[0].padEnd(34)} ${rows[i].map((r) => `${r.psnr.toFixed(1)} dB, ${r.off.toFixed(2)}% off`).join("   ")}`);
await browser.close();
