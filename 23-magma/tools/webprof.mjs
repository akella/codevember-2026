// node tools/webprof.mjs '{"set":1}' ... : GPU milliseconds per sample of web.html for each set of look values given.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: +(process.env.W ?? 720), height: +(process.env.H ?? 1280) } });
page.on("console", (m) => m.text().startsWith("magma:") && console.log(m.text()));
await page.goto((process.env.URL ?? "http://localhost:5323/web.html"));
await page.waitForFunction(() => window.__magma && window.__magma.state.frame > 2, null, { timeout: 120000 });
for (const set of process.argv.slice(2).length ? process.argv.slice(2) : ["{}"]) {
  const ms = await page.evaluate(async (set) => {
    const m = window.__magma;
    m.state.pause = true;
    await m.device.queue.onSubmittedWorkDone();
    const keep = { ...m.look };
    Object.assign(m.look, JSON.parse(set), { spp: 1e9 });
    await m.step();
    const t = [];
    for (let i = 0; i < 6; i++) t.push(await m.step());
    Object.assign(m.look, keep);
    t.sort((a, b) => a - b);
    return t[2];
  }, set);
  console.log(set.padEnd(50), ms.toFixed(1), "ms");
}
await browser.close();
