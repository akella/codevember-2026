// What a frame of the race costs on the GPU, part by part: one page load, each variant with some parts off.
//   node tools/profile.mjs [WxH] [DPR]     URL env for another page query (default race.html?clean&t=6)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [dims = "1280x720", dpr = "1"] = process.argv.slice(2);
const [w, h] = dims.split("x").map(Number);
const VARIANTS = {
  base: {},
  "relight 4": { relight: 4 },
  "relight 1": { relight: 1 },
  "relight 0": { relight: 0 },
  "no shells": { shells: false },
  "no tufts": { tufts: false },
  "no sim": { sim: false },
  "no coats": { coats: false },
  "no post": { post: false },
  "no garden": { garden: false },
  "-bedAB,bedBA": { skip: "bedAB,bedBA" },
  "-clear": { skip: "clear" },
  "-p2g": { skip: "p2g" },
  "-gridStep": { skip: "gridStep" },
  "-g2p": { skip: "g2p" },
  "-dustStep": { skip: "dustStep" },
  "-shadow": { skip: "shadow" },
  "-shadeGrains": { skip: "shadeGrains" },
  "-loose": { skip: "loose" },
  "-fillFog": { skip: "fillFog" },

  "no rocks": { rocks: false },
  "no moss": { moss: false },
  "floor only": { coats: false, post: false },
  "nothing": { coats: false, shells: false, tufts: false, sim: false, post: false },
  "base again": {},
};
const cache = path.join(os.homedir(), "Library/Caches/ms-playwright");
const dir = fs.readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().at(-1);
const exe = path.join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
const browser = await chromium.launch({
  executablePath: fs.existsSync(exe) ? exe : undefined,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +dpr });
page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 600)));
await page.goto(process.env.URL ?? "http://localhost:5327/race.html?clean&t=6");
await page.waitForFunction(() => window.race?.profile, null, { timeout: 60000 });
await page.waitForTimeout(3000);
// each variant measured ROUNDS times, interleaved, and the median kept (the card is shared: runs swing)
const only = process.env.ONLY?.split(",");
const names = Object.keys(VARIANTS).filter((n) => n !== "base again" && (!only || n === "base" || only.includes(n)));
const runs = Object.fromEntries(names.map((n) => [n, []]));
for (let r = 0; r < +(process.env.ROUNDS ?? 5); r++)
  for (const name of names) runs[name].push(await page.evaluate((off) => window.race.profile(off, 15), VARIANTS[name]));
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const base = median(runs.base);
for (const name of names) {
  const ms = median(runs[name]);
  const spread = `${Math.min(...runs[name]).toFixed(1)}-${Math.max(...runs[name]).toFixed(1)}`;
  console.log(`${name.padEnd(12)} ${ms.toFixed(1).padStart(6)} ms  (${spread})${name === "base" ? "" : `  ${(ms - base >= 0 ? "+" : "") + (ms - base).toFixed(1)}`}`);
}
await browser.close();
