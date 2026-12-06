// node tools/gpuload.mjs <url>: what each part of a frame costs the card, by how busy the card is (macOS: ioreg's
// "Device Utilization %") while the page runs at its ordinary 60 frames a second. Busy share x frame time = ms of the
// card a frame; a paused page gives what everything else on the machine is using, which is taken off.
// VARIANTS (env, JSON): [[name, "js before", "js after"], ...], each ROUNDS times (default 3), interleaved. DPR, SIZE.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const [url] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const V = +(process.env.SIZE ?? 1000);
const page = await browser.newPage({ viewport: { width: V, height: V }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
const busy = () => +(/"Device Utilization %"=(\d+)/.exec(execFileSync("ioreg", ["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"]).toString())?.[1] ?? NaN);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const variants = [["(page paused)", "__ana.state.pause=true", "__ana.state.pause=false"], ...(process.env.VARIANTS ? JSON.parse(process.env.VARIANTS) : [["base", "", ""]])];
const rounds = +(process.env.ROUNDS ?? 3);
const got = variants.map(() => []);
for (let r = 0; r < rounds; r++)
  for (const [i, v] of variants.entries()) {
    if (v[1]) await page.evaluate((e) => eval(e), v[1]);
    await wait(1200);
    const fpsP = page.evaluate(
      () =>
        new Promise((res) => {
          let n = 0;
          const t0 = performance.now();
          const k = () => (++n, performance.now() - t0 < 4000 ? requestAnimationFrame(k) : res((n * 1000) / (performance.now() - t0)));
          requestAnimationFrame(k);
        }),
    );
    const u = [];
    for (let k = 0; k < 14; k++) {
      u.push(busy());
      await wait(260);
    }
    const fps = await fpsP;
    got[i].push({ u: u.reduce((a, b) => a + b, 0) / u.length, fps });
    if (v[2]) await page.evaluate((e) => eval(e), v[2]);
  }
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const idle = mean(got[0].map((g) => g.u));
for (const [i, v] of variants.entries()) {
  const u = mean(got[i].map((g) => g.u));
  const fps = mean(got[i].map((g) => g.fps));
  const ms = i ? (((u - idle) / 100) * 1000) / fps : 0;
  console.log(`${v[0].padEnd(26)} card ${u.toFixed(0).padStart(3)}% busy (${got[i].map((g) => g.u.toFixed(0)).join(" ")})  ${fps.toFixed(0)} fps${i ? `  -> ${ms.toFixed(1)} ms of the card a frame` : ""}`);
}
await browser.close();
