// A short film of the race, a frame at a time (the page's ?film mode), to mp4.
//   node tools/film.mjs out.mp4 "URL with ?film&t=..." [warm frames] [frames] [WxH] [dpr]
// at dpr 2 the page renders twice as fine and the film is scaled back down to WxH (lanczos): sharper, no crawl
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [out, url, warm = "60", frames = "120", dims = "1280x720", dpr = "1"] = process.argv.slice(2);
const [w, h] = dims.split("x").map(Number);
const cache = path.join(os.homedir(), "Library/Caches/ms-playwright");
const dir = fs.readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().at(-1);
const exe = path.join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
const browser = await chromium.launch({
  executablePath: fs.existsSync(exe) ? exe : undefined,
  headless: true,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(dpr) });
page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 600)));
await page.goto(url);
await page.waitForFunction(() => window.race?.film, null, { timeout: 60000 });
await page.waitForTimeout(2000);
for (let k = 0; k < Number(warm); k++) await page.evaluate(() => window.race.film.step());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "film-"));
for (let k = 0; k < Number(frames); k++) {
  await page.evaluate(() => window.race.film.step());
  await page.screenshot({ path: path.join(tmp, `${String(k).padStart(4, "0")}.png`) });
}
await browser.close();
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "60", "-i", path.join(tmp, "%04d.png"), "-vf", `scale=${w}:${h}:flags=lanczos`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-movflags", "+faststart", out]);
fs.rmSync(tmp, { recursive: true });
console.log("wrote", out);
