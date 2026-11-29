// node tools/slide.mjs a,b: how much his feet slide on the floor in the acted loop, moments a..b. For each
// half second: the slower foot's mean speed (m/s; a walk keeps one foot still, so near 0 is good) and the
// hips' speed. SET='{"apothem":3}' changes look values first.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const b = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const p = await b.newPage({ viewport: { width: 320, height: 320 } });
p.on("pageerror", (e) => console.log("ERR", e.message));
p.on("console", (m) => m.text().startsWith("echo: perf") && console.log(m.text()));
await p.goto("http://localhost:5322/");
await p.waitForFunction(() => window.__echo?.act && window.__echo.state.frame > 2, null, { timeout: 90000 });
const [a0, a1] = (process.argv[2] ?? "0,10").split(",").map(Number);
const r = await p.evaluate(
  async ([a0, a1, set]) => {
    const m = window.__echo;
    for (const [k, v] of Object.entries(JSON.parse(set))) {
      m.look[k] = v;
      await m.changed(k);
    }
    const act = m.act();
    const model = m.model();
    const HZ = 60;
    const rows = [];
    let prev = null;
    for (let i = Math.round(a0 * HZ); i <= a1 * HZ; i++) {
      const s = act.scene(i / HZ);
      model.poseDelta(s.pose.q, s.pose.hips);
      const f = ["leftfoot", "rightfoot"].map((k) => model.at(k));
      const h = s.pose.hips.clone();
      if (prev) rows.push({ t: i / HZ, f: f.map((x, j) => ({ y: x.y, v: Math.hypot(x.x - prev.f[j].x, x.z - prev.f[j].z) * HZ })), v: Math.hypot(h.x - prev.h.x, h.z - prev.h.z) * HZ });
      prev = { f, h };
    }
    return rows;
  },
  [a0, a1, process.env.SET ?? "{}"],
);
const low = [0, 1].map((j) => Math.min(...r.map((x) => x.f[j].y)));
let all = 0;
for (let t = a0; t < a1; t += 0.5) {
  const w = r.filter((x) => x.t >= t && x.t < t + 0.5);
  if (!w.length) continue;
  const slide = w.reduce((s, x) => s + Math.min(...x.f.map((f) => f.v)), 0) / w.length;
  const hips = w.reduce((s, x) => s + x.v, 0) / w.length;
  all += Math.min(slide, 9) * 0.5;
  console.log(`${t.toFixed(1).padStart(5)}  slide ${Math.min(slide, 9).toFixed(2)}  hips ${hips.toFixed(2)}`);
}
console.log(`slid ${all.toFixed(2)} m in all`);
await Promise.race([b.close(), new Promise((res) => setTimeout(res, 2000))]);
process.exit(0);
