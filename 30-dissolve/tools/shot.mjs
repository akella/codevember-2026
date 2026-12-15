// node tools/shot.mjs <out.png> [WxH] [frames]: the page drawn headless with real WebGPU after it has walked
// `frames` frames. EVAL runs in the page first (window.__dissolve); SHOTS=n takes n pictures EVERY frames apart
// (out-0.png ...); QUERY goes on the address; DPR the pixel ratio.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "shot.png", size = "1280x800", frames = "120"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5330/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h ?? w }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 600)));
page.on("console", (m) => {
  if (["error", "warning"].includes(m.type()) && !m.text().includes("404")) bad.push(m.text().replace(/\s+/g, " ").slice(0, 600));
  if (m.text().startsWith("dissolve")) console.log(m.text());
});
await page.goto(url);
await page.waitForFunction(() => window.__dissolve && window.__dissolve.state.frame > 1, null, { timeout: 90000 }).catch(() => bad.push("never started"));
if (!bad.includes("never started")) {
  if (process.env.EVAL) console.log(await page.evaluate(process.env.EVAL));
  const shots = +(process.env.SHOTS ?? 1);
  for (let s = 0; s < shots; s++) {
    const info = await page.evaluate(
      ([n, fdt]) =>
        new Promise((r) => {
          const d = window.__dissolve;
          d.state.pause = true;
          const t0 = performance.now();
          for (let i = 0; i < n - 1; i++) (fdt && window.__full ? d.frame(fdt) : d.creature.step(fdt));
          const sim = (performance.now() - t0) / Math.max(1, n - 1);
          d.frame(fdt);
          requestAnimationFrame(() => requestAnimationFrame(() => r({ sim, ms: d.state.ms, t: d.creature.time, margin: d.creature.margin, y: d.creature.pos.y })));
        }),
      [+frames, +(process.env.FDT ?? 1 / 60)],
    );
    const name = shots > 1 ? out.replace(".png", `-${s}.png`) : out;
    fs.writeFileSync(name, await page.screenshot({ timeout: 60000 }));
    console.log(`${name} t ${info.t.toFixed(2)} sim ${info.sim.toFixed(2)} ms/step, frame ${info.ms.toFixed(2)} ms, margin ${info.margin.toFixed(2)}, y ${info.y.toFixed(2)}`);
  }
}
console.log(bad.length ? `${bad.length} problems:\n${[...new Set(bad)].join("\n")}` : "clean");
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
