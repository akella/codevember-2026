// node tools/bodybake.mjs <out.bin> [from s] [to s] [hz]: the man's bones as the vast page poses them, for the
// cloth bake. Every bone's world matrix of his skinned mesh at `hz` from `from` to `to` seconds of the loop (the
// page's, 54 s in vast; before 0 and past its end it goes on round), in a frame that moves on with the loop's mean pace (48 m a loop): physics
// is the same there, and the numbers stay small. Writes a header json next to it.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [out = "body.bin", from = "-2", to = "73.5", hz = "60"] = process.argv.slice(2);
const url = (process.env.URL ?? "http://localhost:5329/vast.html") + "?clean&" + (process.env.QUERY ?? "");
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
page.on("pageerror", (e) => console.log("page error", e.message));
await page.goto(url);
await page.waitForFunction(() => window.__portal && window.__portal.state.frame > 2, null, { timeout: 90000 });
const loopS = await page.evaluate(() => window.__portal.seconds);
const head = await page.evaluate(() => {
  const r = window.__portal;
  r.state.pause = true;
  let mesh;
  r.walker.model.traverse((o) => o.isSkinnedMesh && !mesh && (mesh = o));
  return { bones: mesh.skeleton.bones.map((b) => b.name), bind: [...mesh.bindMatrix.elements], boneInverses: mesh.skeleton.boneInverses.map((m) => [...m.elements]) };
});
const n = Math.round((+to - +from) * +hz) + 1;
const nb = head.bones.length;
const data = new Float32Array(n * (nb + 2) * 16);
const CH = 200;
for (let i0 = 0; i0 < n; i0 += CH) {
  const part = await page.evaluate(
    ([i0, i1, from, hz, L]) => {
      const r = window.__portal;
      let mesh;
      r.walker.model.traverse((o) => o.isSkinnedMesh && !mesh && (mesh = o));
      const res = [];
      for (let i = i0; i < i1; i++) {
        const s = from + i / hz;
        const t = s / L;
        const tw = ((t % 1) + 1) % 1;
        r.himAt(t);
        const dz = -48 * tw;
        const push = (m) => {
          const e = [...m.elements];
          e[14] += dz;
          res.push(...e);
        };
        for (const b of mesh.skeleton.bones) push(b.matrixWorld);
        push(mesh.matrixWorld);
        push(r.walker.root.matrixWorld);
      }
      return res;
    },
    [i0, Math.min(n, i0 + CH), +from, +hz, loopS],
  );
  data.set(part, i0 * (nb + 2) * 16);
  process.stdout.write(`\r${Math.min(n, i0 + CH)} / ${n}`);
}
fs.writeFileSync(out, Buffer.from(data.buffer));
fs.writeFileSync(out.replace(/\.bin$/, ".json"), JSON.stringify({ ...head, frames: n, from: +from, hz: +hz, loop: loopS, layout: "per frame: bones' matrixWorld, then the mesh's, then the root's; column-major 4x4; z less 48 m x loop phase" }));
console.log(`\nwrote ${out}: ${n} frames, ${nb} bones`);
await browser.close();
