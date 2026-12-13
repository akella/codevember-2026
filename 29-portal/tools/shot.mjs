// node tools/shot.mjs <out.png> [WxH] [playhead 0..1]: the page drawn headless with real WebGPU, held at a place
// in the loop. SET='{"fog":0.03}' changes look values (structure and light ones are waited for); QUERY="seed=4"
// goes on the address; DPR the pixel ratio; EVAL runs in the page first.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "shot.png", size = "1280x800", at = "0.1"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h ?? w }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const bad = [];
page.on("pageerror", (e) => bad.push(e.message.slice(0, 600)));
page.on("console", (m) => {
  if (["error", "warning"].includes(m.type()) && !m.text().includes("404")) bad.push(m.text().replace(/\s+/g, " ").slice(0, 600));
  if (m.text().startsWith("portal")) console.log(m.text());
});
await page.goto(url);
await page.waitForFunction(() => window.__portal && window.__portal.state.frame > 2, null, { timeout: 90000 }).catch(() => bad.push("never started"));
if (!bad.includes("never started")) {
  await page.evaluate(
    async ([s, at]) => {
      const r = window.__portal;
      if (s) {
        const set = JSON.parse(s);
        Object.assign(r.look, set);
        const keys = Object.keys(set);
        if (keys.some((k) => ["seed","doors","litShare","glows","spread","high","grounded","swings","shaftShare","tvs","onShare","dyns","heroClip","turn","tilt","coneBack","coneSoft","swags","clusters","perMin","perMax","sep","floorShare","floorLines","giantW","giantY","giantAhead","giantSide","giantBeam","giantLight","giantClip","lead"].includes(k))) r.rebuild("all");
        else if (keys.some((k) => ["doorLight","screenLight","glowLight","skyLight","woodStop","octA","octB","reach","thick","roofTop"].includes(k))) r.rebuild("light");
        r.refresh();
        while (r.state.busy) await new Promise((f) => setTimeout(f, 50));
      }
      r.state.hold = +at;
    },
    [process.env.SET, at],
  );
  if (process.env.EVAL) await page.evaluate(process.env.EVAL);
  const info = await page.evaluate(
    (frames) =>
      new Promise((r) => {
        let n = 0;
        const f0 = window.__portal.state.frame,
          t0 = performance.now();
        const f = () => (++n < frames ? requestAnimationFrame(f) : r({ fps: (window.__portal.state.frame - f0) / ((performance.now() - t0) / 1000), ms: window.__portal.state.ms }));
        requestAnimationFrame(f);
      }),
    +(process.env.FRAMES ?? 40),
  );
  fs.writeFileSync(out, await page.screenshot({ timeout: 60000 }));
  console.log(`fps ${info.fps.toFixed(1)}`);
}
console.log(bad.length ? `${bad.length} problems:\n${[...new Set(bad)].join("\n")}` : "clean");
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
