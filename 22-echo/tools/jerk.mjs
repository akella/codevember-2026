// node tools/jerk.mjs a,b: per-frame bone acceleration (torso, arms, legs) and hips speed of the acted loop, to find pops
import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const b = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const p = await b.newPage({ viewport: { width: 320, height: 320 } });
p.on("pageerror", (e) => console.log("ERR", e.message)); p.on("console", (m) => m.text().startsWith("echo:") && console.log(m.text()));
await p.goto("http://localhost:5322/");
await p.waitForFunction(() => window.__echo?.act && window.__echo.state.frame > 2, null, { timeout: 90000 });
const [a0, a1] = (process.argv[2] ?? "0,8").split(",").map(Number);
const r = await p.evaluate(([a0, a1]) => {
  const act = window.__echo.act(); const HZ = 60; const out = [];
  let prev = null, pv = null;
  for (let i = Math.round(a0 * HZ); i <= a1 * HZ; i++) {
    const s = act.scene(i / HZ); const q = s.pose.q; const h = s.pose.hips;
    if (prev) {
      // angular speed per bone, rad/s
      const w = q.map((x, k) => 2 * Math.acos(Math.min(1, Math.abs(x.x * prev.q[k].x + x.y * prev.q[k].y + x.z * prev.q[k].z + x.w * prev.q[k].w))) * HZ);
      const v = Math.hypot(h.x - prev.h.x, h.z - prev.h.z) * HZ;
      out.push({ t: i / HZ, w, v });
    }
    prev = { q: q.map((x) => x.clone()), h: h.clone() };
  }
  return { out, times: act.times ?? null };
}, [a0, a1]);
const names = ["hips","spine","spine1","spine2","neck","head","lsh","larm","lfore","lhand","rsh","rarm","rfore","rhand","lup","lleg","lfoot","ltoe","rup","rleg","rfoot","rtoe"];
console.log(JSON.stringify(r.times));
// angular acceleration peaks (jerkiness): |dw/dt| summed over the torso and arms
let rows = [];
for (let i = 1; i < r.out.length; i++) {
  const A = r.out[i].w.map((w, k) => Math.abs(w - r.out[i - 1].w[k]) * 60);
  const torso = Math.max(A[0], A[1], A[2], A[3], A[5]);
  const arms = Math.max(A[8], A[9], A[12], A[13]);
  const legs = Math.max(A[14], A[15], A[18], A[19]);
  const acc = Math.abs(r.out[i].v - r.out[i - 1].v) * 60;
  rows.push([r.out[i].t, torso, arms, legs, r.out[i].v, acc, Math.max(...r.out[i].w.slice(0, 6))]);
}
for (const x of rows) if (Math.round(x[0] * 60) % 3 === 0) console.log(x.map((v) => v.toFixed(2).padStart(6)).join(" "));
await b.close();
