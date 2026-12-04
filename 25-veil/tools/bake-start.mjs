// node tools/bake-start.mjs [laps=3]: flies the veil that many laps from a flat sheet and keeps the state a lap
// begins from as baked/start.bin, packed into public/ (tools/pack.mjs) (the grid, the lap's frames and overlap, then positions and velocities).
// Prints how far the veil at a lap's end is from that start, steered home and left to itself.
// URL for another page or grid (?n=); it must be run again after any change to the cloth, the wind or the path.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const laps = +(process.argv[2] ?? 1);
const url = new URL(process.env.URL ?? "http://localhost:5325/studio.html"); // (the studio page has the hooks this needs)
url.searchParams.set("fresh", "1");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
page.on("pageerror", (e) => console.log("page error:", e.message.slice(0, 600)));
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 400)));
await page.goto(url.href);
await page.waitForFunction(() => window.__veil && window.__veil.state.frame > 2, null, { timeout: 120000 });
const t0 = Date.now();
const { seam, loose, b64, F, seconds } = await page.evaluate(async (laps) => {
  const r = window.__veil;
  r.ctl.manual = true;
  await r.settle(laps);
  const out = await r.canonOut();
  const seam = await r.seam();
  r.ctl.home = false;
  r.veil.age = -1;
  const loose = await r.seam();
  const bytes = new Uint8Array(out.buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { seam, loose, b64: btoa(s), F: r.F, seconds: r.lap.seconds };
}, laps);
const file = new URL("../baked/start.bin", import.meta.url).pathname;
fs.writeFileSync(file, Buffer.from(b64, "base64"));
console.log(`a lap is ${F} frames (${seconds.toFixed(2)} s of the veil's time); ${laps} laps flown in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const mm = (a) => `${(a.rms * 1000).toFixed(2)} mm rms, ${(a.worst * 1000).toFixed(1)} mm worst, speeds ${a.speed.toFixed(2)} m/s rms apart`;
console.log(`  a lap's end against the next one's start: ${mm(seam)}`);
console.log(`  (left to itself: ${mm(loose)})`);
execFileSync("node", [new URL("./pack.mjs", import.meta.url).pathname], { stdio: "inherit" });
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
