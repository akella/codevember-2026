// node tools/gait.mjs [seconds]: walks the creature headless (sim only) and prints a gait diagram (legs round
// the body, '#' up), and how the body moved: height over the ground, tilt, balance margin, speed.
// EVAL runs first (window.__dissolve).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const secs = +(process.argv[2] ?? 12);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
page.on("pageerror", (e) => console.log("error", e.message));
await page.goto("http://localhost:5330/?clean&" + (process.env.QUERY ?? ""));
await page.waitForFunction(() => window.__dissolve && window.__dissolve.state.frame > 1, null, { timeout: 90000 });
if (process.env.EVAL) await page.evaluate(process.env.EVAL);
const r = await page.evaluate((secs) => {
  const d = window.__dissolve;
  d.state.pause = true;
  const c = d.creature;
  const order = c.legs.slice().sort((a, b) => a.phi - b.phi);
  const rows = order.map(() => "");
  const hs = [], tilts = [], margins = [], speeds = [], ups = [];
  const N = Math.round(secs * 60);
  let path = 0, px = c.pos.x, pz = c.pos.z;
  for (let f = 0; f < N; f++) {
    c.step(1 / 60);
    if (f % 4 === 0) order.forEach((l, i) => (rows[i] += l.swing ? "#" : "."));
    const up = { x: 0, y: 1, z: 0 };
    // body up vector
    const q = c.q;
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
    tilts.push((Math.acos(Math.min(1, uy)) * 180) / Math.PI);
    hs.push(c.pos.y);
    margins.push(c.margin);
    speeds.push(Math.hypot(c.vel.x, c.vel.z));
    ups.push(c.legs.filter((l) => l.swing).length);
    path += Math.hypot(c.pos.x - px, c.pos.z - pz);
    px = c.pos.x; pz = c.pos.z;
    void up;
  }
  const st = (a) => { const s = a.slice().sort((x, y) => x - y); return `min ${s[0].toFixed(2)} p10 ${s[Math.floor(s.length * 0.1)].toFixed(2)} med ${s[Math.floor(s.length / 2)].toFixed(2)} p90 ${s[Math.floor(s.length * 0.9)].toFixed(2)} max ${s[s.length - 1].toFixed(2)}`; };
  // height wobble: frame-to-frame second difference
  let jerk = 0; for (let i = 2; i < hs.length; i++) jerk = Math.max(jerk, Math.abs(hs[i] - 2 * hs[i - 1] + hs[i - 2]) * 3600);
  const steps = rows.reduce((s, r) => s + (r.match(/\.#/g) || []).length, 0);
  return { rows: order.map((l, i) => `${((l.phi * 180) / Math.PI).toFixed(0).padStart(4)} ${rows[i]}`), tilt: st(tilts), margin: st(margins), speed: st(speeds), up: st(ups), jerk: jerk.toFixed(1), path: path.toFixed(1), steps, secs };
}, secs);
const w = 150;
for (let o = 0; o < r.rows[0].length; o += w) { for (const row of r.rows) console.log(row.slice(0, 5) + row.slice(5 + o, 5 + o + w)); console.log(""); }
console.log(`tilt deg ${r.tilt}\nmargin m ${r.margin}\nspeed ${r.speed}\nlegs up ${r.up}\nheight accel peak ${r.jerk} m/s2, path ${r.path} m, ${r.steps} steps in ${r.secs} s`);
await Promise.race([browser.close(), new Promise((res) => setTimeout(res, 2500))]);
process.exit(0);
