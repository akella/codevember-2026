// node tools/budget.mjs [WxH] [playheads]: where a frame of the pond goes. Times whole frames (the page's own time(),
// each frame waited for on the card), then again with each part of the scene hidden in turn; what a part costs is
// what the frame saves without it. Also what was fetched to start, and how long start-up took.
// URL= the page (default the pond), QUERY= more on the address, DPR= pixel ratio.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [size = "1280x720", ats = "0.1,0.3,0.6,0.86"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/pond.html") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const [w, h] = size.split("x").map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
const steps = [];
page.on("console", (m) => {
  const t = m.text();
  if (t.startsWith("portal") || t.includes("baked")) steps.push(t.slice(0, 160));
});
// what it fetches besides its code
const got = [];
page.on("response", async (r) => {
  const u = r.url();
  if (/\.(m?[jt]s|tsx?|css|html)(\?|$)/.test(u) || u.includes("/@") || u.includes("node_modules")) return;
  try {
    got.push([u.replace(/^https?:\/\/[^/]+/, ""), (await r.body()).length]);
  } catch {}
});
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__portal?.state.ready, null, { timeout: 120000 });
const startup = (Date.now() - t0) / 1000;
const res = await page.evaluate(async (ats) => {
  const r = window.__portal;
  // a moment's numbers: wall (the frame end to end, waited for), the card's passes, the page's JS, three's encoding
  const T = async (t) => {
    const wall = await r.time(t, 24);
    return { wall, gpu: r.state.gpu, js: r.state.cpu[0], enc: r.state.cpu[1] };
  };
  const tris = {};
  for (const o of r.scene.children) {
    let n = 0;
    o.traverse((m) => {
      const g = m.geometry;
      if (!g) return;
      const per = g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
      n += per * (g.isInstancedBufferGeometry ? g.instanceCount : (m.count ?? 1));
    });
    if (o.name) tris[o.name] = (tris[o.name] ?? 0) + n;
  }
  const names = Object.keys(tris).filter((n) => n !== "far");
  const out = { at: ats, full: [], parts: {}, none: [], tris };
  // (a round first, thrown away: the first moment measured otherwise carries the warm-up, shaders and clocks)
  for (const t of ats) await T(t);
  for (const t of ats) out.full.push(await T(t));
  for (const n of names) {
    r.state.off = { [n]: true };
    const v = [];
    for (const t of ats) v.push(await T(t));
    out.parts[n] = v;
  }
  r.state.off = Object.fromEntries(names.map((n) => [n, true]));
  for (const t of ats) out.none.push(await T(t));
  r.state.off = {};
  return out;
}, ats.split(",").map(Number));
const f = (v) => v.map((x) => x.toFixed(1).padStart(6)).join("");
const k = (key) => (rows) => rows.map((x) => x[key]);
console.log(`pond ${size} dpr ${process.env.DPR ?? 1}; start-up ${startup.toFixed(1)} s (to first frame)`);
console.log(`playheads            ${res.at.map((x) => String(x).padStart(6)).join("")}`);
console.log(`whole frame, ms      ${f(k("wall")(res.full))}`);
if (url.includes("gpu")) console.log(`  card (passes, summed; Apple overlaps them)  ${f(k("gpu")(res.full))}`);
console.log(`  page JS            ${f(k("js")(res.full))}`);
console.log(`  three encoding     ${f(k("enc")(res.full))}`);
console.log(`nothing drawn, card  ${f(k("gpu")(res.none))}   wall ${f(k("wall")(res.none))}  (post, bloom, the mirror's clear)`);
console.log(`each part: what the whole frame saves without it, and how much of that is CPU (JS + encoding), ms; triangles`);
const rows = Object.entries(res.parts)
  .map(([n, v]) => ({ n, wall: v.map((x, i) => res.full[i].wall - x.wall), gpu: v.map((x, i) => res.full[i].gpu - x.gpu), cpu: v.map((x, i) => res.full[i].js + res.full[i].enc - x.js - x.enc) }))
  .sort((a, b) => b.wall.reduce((s, x) => s + x, 0) - a.wall.reduce((s, x) => s + x, 0));
for (const r of rows) console.log(`  ${r.n.slice(0, 10).padEnd(10)} frame ${f(r.wall)}   of it CPU ${f(r.cpu)}   ${Math.round(res.tris[r.n]).toLocaleString()}`);
for (const [u, n] of got) console.log(`fetched ${(n / 1024).toFixed(0).padStart(6)} kB  ${u}`);
for (const s of steps.slice(0, 12)) console.log("  " + s);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
