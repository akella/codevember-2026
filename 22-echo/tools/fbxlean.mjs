// node tools/fbxlean.mjs: the trunk's lean (hips to neck, forward and to his left, degrees, by his direction of travel)
// in each walk, read from motion/GV Echo.fbx itself (three's own AnimationMixer) and from the acted loop

import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const b = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const p = await b.newPage({ viewport: { width: 200, height: 200 } });
p.on("pageerror", (e) => console.log("ERR", e.message)); p.on("console", (m) => m.type() === "error" && console.log(m.text()));
await p.goto("http://localhost:5322/");
await p.waitForFunction(() => window.__echo?.act && window.__echo.state.frame > 2, null, { timeout: 90000 });
const r = await p.evaluate(async () => {
  const THREE = await import("/node_modules/.vite/deps/three.js").catch(() => null);
  const { FBXLoader } = await import("/node_modules/three/examples/jsm/loaders/FBXLoader.js");
  const T = THREE ?? (await import("/node_modules/three/build/three.module.js"));
  const g = await new FBXLoader().loadAsync("/motion/GV Echo.fbx");
  const mixer = new T.AnimationMixer(g);
  mixer.clipAction(g.animations[0]).play();
  const bone = {};
  g.traverse((o) => { if (o.isBone) bone[o.name.replace(/^mixamorig\d*[:_]?/, "").toLowerCase()] = o; });
  const m = window.__echo; const act = m.act(); const model = m.model(); const s = act.times; const H = (await (await fetch("/motion/GV Echo.events.json")).json()).hit;
  const walks = { "to the ball": [s.toBall, s.pick], "to the spot": [s.toSpot, s.stand], "to the glass": [s.toGlass0, s.toGlass1], "back from it": [s.back0, s.back1] };
  const V = m.clips.Vector3;
  const lean = (hips, neck, fwd) => { const v = neck.clone().sub(hips); const f = fwd.clone().setY(0).normalize(); const l = new V(f.z, 0, -f.x); return [Math.atan2(v.dot(f), v.y), Math.atan2(v.dot(l), v.y)].map((x) => (x * 180) / Math.PI); };
  const fbxAt = (t) => { mixer.setTime(t); g.updateMatrixWorld(true); return ["hips", "neck", "head"].map((k) => bone[k].getWorldPosition(new V())); };
  const oursAt = (t) => { const sc = act.scene(t); model.poseDelta(sc.pose.q, sc.pose.hips); return ["hips", "neck", "head"].map((k) => model.at(k)); };
  const out = {};
  for (const [name, [a, z]] of Object.entries(walks)) {
    const acc = [0, 0, 0, 0]; let n = 0;
    for (let t = a + 0.3; t < z - 0.3; t += 1 / 15) {
      const [f0, f1] = [fbxAt(H + t - 0.25)[0], fbxAt(H + t + 0.25)[0]];
      const [h, nk] = fbxAt(H + t);
      const A = lean(h, nk, f1.clone().sub(f0));
      const [o0, o1] = [oursAt(t - 0.25)[0], oursAt(t + 0.25)[0]];
      const [oh, on] = oursAt(t);
      const B = lean(oh, on, o1.clone().sub(o0));
      acc[0] += A[0]; acc[1] += A[1]; acc[2] += B[0]; acc[3] += B[1]; n++;
    }
    out[name] = acc.map((x) => +(x / n).toFixed(1));
  }
  return out;
});
for (const [k, v] of Object.entries(r)) console.log(`${k.padEnd(14)} FBX trunk fwd ${String(v[0]).padStart(5)} left ${String(v[1]).padStart(5)}  | page fwd ${String(v[2]).padStart(5)} left ${String(v[3]).padStart(5)}`);
await Promise.race([b.close(), new Promise((res) => setTimeout(res, 2000))]); process.exit(0);
