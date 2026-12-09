// A run of frames from one headless session, as a contact sheet.
//   node tools/seq.mjs out.jpg URL [warm ms] [frames] [every ms] [WxH] [cols]   (SETUP: JS run once before)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [out, url, warm = "6000", frames = "12", every = "120", dims = "960x540", cols = "4"] = process.argv.slice(2);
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
page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 600)));
await page.goto(url);
await page.waitForTimeout(Number(warm));
if (process.env.SETUP) await page.evaluate(process.env.SETUP);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seq-"));
const files = [];
for (let k = 0; k < Number(frames); k++) {
  const f = path.join(tmp, `${String(k).padStart(3, "0")}.png`);
  await page.screenshot({ path: f });
  files.push(f);
  await page.waitForTimeout(Number(every));
}
await browser.close();
execFileSync("/usr/bin/python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[3:]; cols=int(sys.argv[2]); ims=[Image.open(f).convert('RGB') for f in fs]
W,H=ims[0].size; s=0.5 if W>700 else 1; w,h=int(W*s),int(H*s); rows=(len(ims)+cols-1)//cols
sheet=Image.new('RGB',(w*cols,h*rows))
for k,im in enumerate(ims): sheet.paste(im.resize((w,h)),((k%cols)*w,(k//cols)*h))
sheet.save(sys.argv[1],quality=86)
`, out, cols, ...files]);
console.log("wrote", out);
