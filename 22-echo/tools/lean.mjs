// node tools/lean.mjs: how much he leans in each walk of the acted loop: the trunk (hips to neck) and the
// head (neck to head top) from upright, forward (+) and to his left (+), degrees, as a mean over each walk.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const b = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const p = await b.newPage({ viewport: { width: 200, height: 200 } });
p.on("pageerror", (e) => console.log("ERR", e.message));
if (process.env.INIT) await p.addInitScript(process.env.INIT);
await p.goto("http://localhost:5322/");
await p.waitForFunction(() => window.__echo?.act && window.__echo.state.frame > 2, null, { timeout: 90000 });
const r = await p.evaluate(() => {
  const m = window.__echo;
  const act = m.act();
  const model = m.model();
  const s = act.times;
  const walks = { "to the ball": [s.toBall, s.pick], "to the spot": [s.toSpot, s.stand], "to the glass": [s.toGlass0, s.toGlass1], "back from it": [s.back0, s.back1] };
  const out = {};
  for (const [name, [a, z]] of Object.entries(walks)) {
    const acc = [0, 0, 0, 0];
    let n = 0;
    for (let t = a + 0.2; t < z - 0.2; t += 1 / 30) {
      const sc = act.scene(t);
      model.poseDelta(sc.pose.q, sc.pose.hips);
      const [h, nk, hd] = ["hips", "neck", "headtop_end"].map((k) => model.at(k));
      const q = sc.pose.q[0];
      const f = new m.clips.Vector3(0, 0, 1).applyQuaternion(q).setY(0).normalize();
      const l = new m.clips.Vector3(f.z, 0, -f.x);
      const tilt = (v) => [Math.atan2(v.dot(f), v.y), Math.atan2(v.dot(l), v.y)].map((x) => (x * 180) / Math.PI);
      const [tf, tl] = tilt(nk.clone().sub(h));
      const [hf, hl] = tilt(hd.clone().sub(nk));
      acc[0] += tf; acc[1] += tl; acc[2] += hf; acc[3] += hl;
      n++;
    }
    out[name] = acc.map((x) => +(x / n).toFixed(1));
  }
  return out;
});
for (const [k, v] of Object.entries(r)) console.log(`${k.padEnd(14)} trunk fwd ${String(v[0]).padStart(5)} left ${String(v[1]).padStart(5)}   head fwd ${String(v[2]).padStart(5)} left ${String(v[3]).padStart(5)}`);
await Promise.race([b.close(), new Promise((res) => setTimeout(res, 2000))]);
process.exit(0);
