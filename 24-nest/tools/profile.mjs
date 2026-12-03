// node tools/profile.mjs [WxH]: what each part of fireflies.html costs on the GPU. For each variant (page state
// changed, a pass left out, or other URL switches in a page load of their own) the ms a frame, rendered straight
// (no requestAnimationFrame, so no 60 fps floor) and waited on, best of 3 at a few moments of the loop.
// DPR; N frames each; ONLY="shade,ao" a few variants by name (the bases always); PAGE (default fireflies.html).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1600x1000"] = process.argv.slice(2);
const N = +(process.env.N ?? 10);
const AT = (process.env.AT ?? "3,11,19").split(",").map(Number);
const VARIANTS = process.env.PAGE === "canopy.html" ? {
  base: {},
  "shaft steps 16": { set: { steps: 16 } },
  "base again": { set: { steps: 32 } },
  "url: no shafts": { url: "skip=shafts" },
  "url: no bloom": { url: "skip=bloom" },
  "url: air from the maps": { url: "airMaps" },
  "url: whole trees (parts 1)": { url: "parts=1" },
  "url: no msaa": { url: "samples=1" },
} : {
  base: {},
  "no grid": { skip: { grid: true } },
  "no surfaces": { skip: { grid: false, surfaces: true } },
  "no restir": { skip: { surfaces: false, restir: true } },
  "no shade": { skip: { restir: false, shade: true } },
  "no firefly passes": { skip: { grid: true, surfaces: true, restir: true, shade: true } },
  "only the picture": { skip: { grid: true, surfaces: true, restir: true, shade: true }, set: { count: 0 } },
  "smooth 0": { set: { smooth: 0 } },
  "smooth 2": { set: { smooth: 2 } },
  "smooth 3, filter 1": { set: { filter: 1 } },
  "filter 1": { skip: { grid: false, surfaces: false, restir: false, shade: false }, set: { count: 1200, filter: 1 } },
  "filter 0": { set: { filter: 0 } },
  "candidates 4": { set: { filter: 2, candidates: 4 } },
  "rays 2": { set: { candidates: 8, rays: 2 } },
  "300 fireflies": { set: { rays: 1, count: 300 } },
  "no glow": { set: { count: 1200, glow: 0 } },
  "base again": { set: { glow: 40 } },
  "url: no ao": { url: "ao=0" },
  "url: no msaa": { url: "samples=1" },
  "url: light 0.5 Mpx": { url: "light=0.5" },
  "url: no lining": { url: "lining=0" },
};
if (process.env.PROBE)
  for (const k of Object.keys(VARIANTS)) if (!k.startsWith("base")) delete VARIANTS[k];
if (process.env.PROBE) Object.assign(VARIANTS, {
  "no rays": { set: { probe: 1 } },
  "no candidates": { set: { probe: 2 } },
  "no neighbours": { set: { probe: 3 } },
  "leaves no alpha": { set: { probe: 4 } },
  "base again": { set: { probe: 0 } },
});
const only = process.env.ONLY?.split(",");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const [w, h] = size.split("x").map(Number);
const open = async (extra) => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
  page.on("pageerror", (e) => console.log("error", e.message.slice(0, 500)));
  page.on("console", (m) => m.text().startsWith("nest: fireflies") && console.log("   ", m.text()));
  await page.goto(`http://localhost:5324/${process.env.PAGE ?? "fireflies.html"}?clean${extra ? "&" + extra : ""}`);
  await page.waitForFunction(() => window.__nest && window.__nest.frame > 2, null, { timeout: 120000 });
  // stop the page's own frames: only ours are drawn
  await page.evaluate(() => {
    window.__nest.state.play = false;
    window.__orig = { ...window.__nest.state };
    window.requestAnimationFrame = () => 0;
  });
  return page;
};
const measure = (page, v) =>
  page.evaluate(
    async ([v, at, n]) => {
      const m = window.__nest;
      // each from the page's own state
      Object.assign(m.state, window.__orig, v.set ?? {});
      if (m.fire) Object.assign(m.fire.skip, { grid: false, surfaces: false, restir: false, shade: false }, v.skip ?? {});
      m.applyLook();
      const out = [];
      for (const t of at) {
        m.state.time = t;
        for (let i = 0; i < 3; i++) m.render();
        await m.device.queue.onSubmittedWorkDone();
        let best = 1e9;
        for (let r = 0; r < 3; r++) {
          const t0 = performance.now();
          for (let i = 0; i < n; i++) m.render();
          await m.device.queue.onSubmittedWorkDone();
          best = Math.min(best, (performance.now() - t0) / n);
        }
        out.push(best);
      }
      return out;
    },
    [v, AT, N],
  );
let page = await open(process.env.Q ?? "");
let baseMs = null;
const print = (name, ms) => {
  const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  if (name === "base") baseMs = mean;
  console.log(`${name.padEnd(20)} ${mean.toFixed(1).padStart(5)} ms  (${ms.map((x) => x.toFixed(1)).join(" ")})${name === "base" ? "" : `  ${(mean - baseMs).toFixed(1).padStart(6)}`}`);
};
for (const [name, v] of Object.entries(VARIANTS)) {
  if (v.url) continue;
  if (only && !name.startsWith("base") && !only.some((o) => name.includes(o))) continue;
  print(name, await measure(page, v));
}
await page.close();
for (const [name, v] of Object.entries(VARIANTS)) {
  if (!v.url || (only && !only.some((o) => name.includes(o)))) continue;
  page = await open(v.url);
  print(name, await measure(page, {}));
  await page.close();
}
await browser.close();
