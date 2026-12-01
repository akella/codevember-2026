// node tools/shot.mjs <out.png> [WxH=720x1280] : the page, headless with real WebGPU, after its warm-up and a few frames.
// SET='{"gain":6}' changes look values; EYE=x,y,z,tx,ty,tz places the camera; WAIT=ms to let it run on; DPR; URL (dev server on 5323).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "shot.png", size = "720x1280"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5323/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 3000)));
page.on("console", (m) => {
  const t = m.text();
  if (t.startsWith("magma:") || ["error", "warning"].includes(m.type())) bad.push(t.replace(/[ \t]+/g, " ").slice(0, 3000));
});
const t0 = Date.now();
const set = process.env.SET ? `?set=${encodeURIComponent(process.env.SET)}` : "";
await page.goto(url + set);
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 3, null, { timeout: 180000 }).catch(() => bad.push("never started"));
console.log(`started in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await page.addStyleTag({ content: ".lil-gui,#stats,#nav{display:none!important}" });
if (!bad.includes("never started")) {
  if (process.env.EYE)
    await page.evaluate((e) => {
      const [x, y, z, tx, ty, tz] = e.split(",").map(Number);
      const m = window.__magma;
      m.camera.position.set(x, y, z);
      m.controls.target.set(tx, ty, tz);
      m.controls.update();
    }, process.env.EYE);
  await page.waitForTimeout(+(process.env.WAIT ?? 1500));
  await page.screenshot({ path: out });
  if (process.env.PROBE) console.log(JSON.stringify(await page.evaluate(() => window.__magma.probe()), null, 0));
  console.log("wrote", out, "sim time", await page.evaluate(() => window.__magma.state.simTime.toFixed(1)));
}
if (bad.length) console.log([...new Set(bad)].join("\n"));
await browser.close();
