// node tools/wrap.mjs: the page run as it runs live (frame after frame, not held stills) across the end of a lap,
// and how much the picture changes at each step. The step where the lap begins again should be like the others.
// URL for another page.
import { chromium } from "playwright-core";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const url = process.env.URL ?? "http://localhost:5325/";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__veil && window.__veil.state.frame > 2, null, { timeout: 120000 });
await page.addStyleTag({ content: ".lil-gui,#stats,#loader{display:none!important}" });
const F = await page.evaluate(() => {
  const r = window.__veil;
  r.ctl.manual = true;
  r.look.film = 0;
  r.refresh();
  return r.F;
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "veil-wrap-"));
const files = [];
// two laps on, so the eye has been through a lap's end once already
for (let g = 2 * F - 3; g <= 2 * F + 2; g++) {
  const at = await page.evaluate(
    (g) =>
      new Promise((done) => {
        const r = window.__veil;
        // (as the page does it: every frame in turn. The first call here flies the two laps before)
        if (!r.__at) for (let k = 0; k < g; k += 97) r.pose(k);
        r.__at = true;
        r.pose(g);
        r.draw();
        requestAnimationFrame(() => done({ eye: r.camera.position.x, target: r.controls.target.x }));
      }),
    g,
  );
  const file = path.join(tmp, `g${g}.png`);
  fs.writeFileSync(file, await page.screenshot());
  files.push({ g, file, ...at });
}
for (let i = 1; i < files.length; i++) {
  const r = spawnSync("magick", ["compare", "-metric", "RMSE", files[i - 1].file, files[i].file, "null:"], { encoding: "utf8" });
  const step = /\(([\d.e-]+)\)/.exec(r.stderr + r.stdout)?.[1];
  console.log(`frame ${files[i - 1].g % F} -> ${files[i].g % F}: picture changes ${step}; eye at x ${files[i].eye.toFixed(3)}${files[i].g % F === 0 ? "   <- the lap begins again" : ""}`);
}
if (process.argv[2]) execFileSync("magick", [files[2].file, files[3].file, "+append", process.argv[2]]);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
