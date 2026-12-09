// A still of the page, headless, with real WebGPU (Playwright's cached Chromium).
//   node tools/shot.mjs out.png "http://localhost:5327/?subject=puff" [wait ms] [WxH]
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [out = "shot.png", url = "http://localhost:5327/", wait = "4000", dims = "900x900"] = process.argv.slice(2);
const [w, h] = dims.split("x").map(Number);
const cache = path.join(os.homedir(), "Library/Caches/ms-playwright");
const dir = fs.readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().at(-1);
const exe = path.join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
const browser = await chromium.launch({
  executablePath: fs.existsSync(exe) ? exe : undefined,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log(`[${m.type()}]`, m.text().slice(0, 400)); });
page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 600)));
await page.goto(url);
await page.waitForTimeout(Number(wait));
if (process.env.EVAL) console.log(await page.evaluate(process.env.EVAL));
await page.screenshot({ path: out });
await browser.close();
console.log("wrote", out);
