// node tools/notes.mjs [only,names]: the pictures of notes.html into public/notes/, taken from the page itself
// (index.html, headless with real WebGPU; the dev server must be up). Stills are the page as it draws; the
// diagrams (the place's lists, cuts through the baked volume, the light, where rays start, steps a ray) are
// drawn in the page from what is read back from the card.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const only = process.argv[2]?.split(",");
const want = (name) => !only || only.includes(name);
const URL_ = process.env.URL ?? "http://localhost:5328/";
const OUT = new URL("../public/notes/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const open = async (query, size = [1280, 800]) => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("error:", e.message.slice(0, 400)));
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && !m.text().includes("404") && console.log(m.type(), m.text().replace(/\s+/g, " ").slice(0, 400)));
  await page.goto(`${URL_}?${query}`);
  await page.waitForFunction(() => window.__hive?.burst && window.__hive.state.ready, null, { timeout: 90000 });
  return page;
};
const save = (name, data) => (fs.writeFileSync(OUT + name, data), console.log(name, (data.length / 1024).toFixed(0) + " kB"));
const fromUrl = (url) => Buffer.from(url.split(",")[1], "base64");

const page = await open("clean&count");
const keep = await page.evaluate(() => ({ ...window.__hive.look }));
// ---- helpers in the page
await page.evaluate(() => {
  const r = window.__hive;
  const frames = (n) => new Promise((res) => { let k = 0; const f = () => (++k < n ? requestAnimationFrame(f) : res()); requestAnimationFrame(f); });
  const quick = async () => { for (let i = 0; i < 150 && !r.state.general && !r.quick(); i++) await new Promise((f) => setTimeout(f, 100)); };
  const half = (h) => { const e = (h >> 10) & 31, m = h & 1023; return (h >> 15 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? 65504 : (1 + m / 1024) * 2 ** (e - 15)); };
  /** a block of a texture read back: get(x, y, z, c) */
  const read = async (texture, origin, [w, h, d], kind) => {
    const bpp = kind === "r32f" ? 4 : 8,
      row = Math.ceil((w * bpp) / 256) * 256;
    const buf = r.device.createBuffer({ size: row * h * d, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = r.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture, origin }, { buffer: buf, bytesPerRow: row, rowsPerImage: h }, [w, h, d]);
    r.device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(buf.getMappedRange()).slice();
    buf.destroy();
    const f = new Float32Array(bytes.buffer),
      u = new Uint16Array(bytes.buffer);
    return kind === "r32f" ? (x, y) => f[(y * row) / 4 + x] : (x, y, z, c) => half(u[((z * h + y) * row) / 2 + x * 4 + c]);
  };
  /** a picture w x h from a function of the pixel -> [r, g, b] in 0..1 */
  const paint = (w, h, at) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d"),
      im = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = at(x, y),
          o = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) im.data[o + k] = 255 * Math.min(1, Math.max(0, v[k])) ** (1 / 2.2);
        im.data[o + 3] = 255;
      }
    g.putImageData(im, 0, 0);
    return c;
  };
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.min(1, Math.max(0, t)));
  const ramp = (stops, t) => { t = Math.min(1, Math.max(0, t)) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)); return mix(stops[i], stops[i + 1], t - i); };
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  window.N = { r, frames, quick, read, paint, mix, ramp, smooth };
  /** the page put as asked: a place in the loop, look values, a debug picture, a view, a free eye */
  window.N.put = async ({ t = 0.1, look = {}, dbg = 0, view = {}, pose = null }, keep) => {
    r.state.pause = false;
    r.state.dbg = dbg;
    Object.assign(r.look, keep, { grain: 0 }, look);
    Object.assign(r.view, { show: "picture", free: false, wire: 0.45, clay: false, at: 0.5 }, view);
    r.refresh();
    r.state.hold = t;
    await frames(4);
    if (pose) {
      r.view.free = true;
      await frames(4);
      r.stage.controls.enableDamping = false;
      r.stage.camera.position.set(...pose.eye);
      r.stage.controls.target.set(...pose.to);
    }
    await quick();
    r.refresh();
    await frames(12);
  };
});
const put = (o) => page.evaluate(([o, keep]) => window.N.put(o, keep), [o, keep]);
const still = async (name, o, clip) => {
  if (!want(name)) return;
  await put(o);
  save(name + ".jpg", await page.screenshot({ type: "jpeg", quality: o.q ?? 82, clip, timeout: 60000 }));
};

// ---- the walk, as it plays
if (want("hero")) {
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.evaluate(() => window.N.frames(20));
  await still("hero", { t: 0.1, q: 86 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => window.N.frames(20));
}

// ---- the place as lists: a plan and a side view, drawn from what build.ts returns
if (want("plan"))
  save(
    "plan.jpg",
    fromUrl(
      await page.evaluate(async () => {
        const { r } = window.N;
        const m = await import("/src/hybrid/build.ts");
        const L = r.look;
        const sc = m.build(L.seed, { windows: L.windows, tendons: L.tendons, hangers: L.hangers, clusters: L.clusters, waves: L.waves, grubs: L.grubs > 0.5, drips: L.drips });
        const S = 50, // pixels a metre
          W = m.PERIOD * S,
          HX = m.BOX_SIZE[0] * S,
          HY = m.BOX_SIZE[1] * S,
          GAP = 14;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = HX + GAP + HY;
        const g = c.getContext("2d");
        g.fillStyle = "#14070a";
        g.fillRect(0, 0, c.width, c.height);
        // the two views: from above (z across, x down), from the side (z across, y up)
        const views = [
          { top: 0, high: HX, v: (p) => (p[0] - m.BOX_MIN[0]) * S, rad: (rx) => rx },
          { top: HX + GAP, high: HY, v: (p) => HY - (p[1] - m.BOX_MIN[1]) * S, rad: (rx, ry) => ry },
        ];
        for (const [k, view] of views.entries()) {
          g.save();
          g.beginPath();
          g.rect(0, view.top, W, view.high);
          g.clip();
          g.translate(0, view.top);
          g.fillStyle = "#2a0d10";
          g.fillRect(0, 0, W, view.high);
          const copies = (draw) => [-W, 0, W].forEach((dx) => (g.save(), g.translate(dx, 0), draw(), g.restore()));
          // the air: balls that run into each other
          g.fillStyle = "#6b2420";
          copies(() => {
            for (let i = 0; i < sc.nSph; i++) {
              const p = sc.spheres.subarray(i * 4, i * 4 + 4);
              g.beginPath();
              g.arc(p[2] * S, view.v(p), p[3] * S, 0, 7);
              g.fill();
            }
          });
          if (k === 1) {
            // the water
            g.fillStyle = "rgba(20, 4, 8, 0.55)";
            g.fillRect(0, view.v([0, 0, 0]), W, view.high);
            g.fillStyle = "#ff9a6a";
            g.fillRect(0, view.v([0, 0, 0]) - 1, W, 2);
          }
          // the windows: a drum skin in the wall, a light behind
          copies(() => {
            for (let i = 0; i < sc.nWin; i++) {
              const w = sc.windows.subarray(i * 8, i * 8 + 8);
              const glow = g.createRadialGradient(w[2] * S, view.v(w), 0, w[2] * S, view.v(w), w[3] * S * 1.5);
              glow.addColorStop(0, "rgba(255, 150, 60, 0.95)");
              glow.addColorStop(0.6, "rgba(255, 90, 30, 0.55)");
              glow.addColorStop(1, "rgba(255, 60, 20, 0)");
              g.fillStyle = glow;
              g.beginPath();
              g.arc(w[2] * S, view.v(w), w[3] * S * 1.5, 0, 7);
              g.fill();
            }
          });
          // the strands: chains of tapering capsules
          g.strokeStyle = "#e0a58c";
          g.lineCap = "round";
          copies(() => {
            for (let i = 0; i < sc.nCap; i++) {
              const q = sc.caps.subarray(i * 12, i * 12 + 12);
              let dz = q[6] - q[2];
              dz -= m.PERIOD * Math.round(dz / m.PERIOD);
              g.lineWidth = Math.max(0.7, (q[3] + q[7]) * S);
              g.globalAlpha = 0.5;
              g.beginPath();
              g.moveTo(q[2] * S, view.v(q));
              g.lineTo((q[2] + dz) * S, view.v(q.subarray(4)));
              g.stroke();
            }
            g.globalAlpha = 1;
          });
          // the sacs
          copies(() => {
            for (let i = 0; i < sc.nPod; i++) {
              const p = sc.pods.subarray(i * 8, i * 8 + 8);
              g.fillStyle = "#ffc23d";
              g.strokeStyle = "#7a1c10";
              g.lineWidth = 1.5;
              g.beginPath();
              g.ellipse(p[2] * S, view.v(p), p[3] * S, view.rad(p[3], p[4]) * S, 0, 0, 7);
              g.fill();
              g.stroke();
            }
            g.strokeStyle = "#e0a58c";
          });
          // the walk
          g.strokeStyle = "#ffffff";
          g.lineWidth = 2;
          g.setLineDash([10, 8]);
          g.beginPath();
          for (let z = 0; z <= m.PERIOD; z += 0.1) g.lineTo(z * S, view.v(m.eyeAt(z)));
          g.stroke();
          g.restore();
        }
        return c.toDataURL("image/jpeg", 0.88);
      }),
    ),
  );

// ---- cuts through the baked volume: across the tunnel through a hanging sac, and level at the eye's height
for (const [name, level] of [
  ["section", false],
  ["slice", true],
])
  if (want(name))
    save(
      name + ".jpg",
      fromUrl(
        await page.evaluate(async (level) => {
          const { r, read, paint, mix, smooth } = window.N;
          const m = await import("/src/hybrid/build.ts");
          const L = r.look;
          const sc = m.build(L.seed, { windows: L.windows, tendons: L.tendons, hangers: L.hangers, clusters: L.clusters, waves: L.waves, grubs: L.grubs > 0.5, drips: L.drips });
          const [nx, ny, nz] = m.DIMS;
          // (the biggest sac that hangs: the cut goes through it)
          let best = 0;
          for (let i = 0; i < sc.nPod; i++) if (sc.pods[i * 8 + 5] > 0 && sc.pods[i * 8 + 4] > sc.pods[best * 8 + 4]) best = i;
          const kz = Math.round(sc.pods[best * 8 + 2] / m.VOX) % nz,
            jy = Math.round((1.62 - m.BOX_MIN[1]) / m.VOX);
          const get = level ? await read(r.shared().vol, [0, jy, 0], [nx, 1, nz], "rgba16f") : await read(r.shared().vol, [0, 0, kz], [nx, ny, 1], "rgba16f");
          const K = level ? 3 : 6,
            [gw, gh] = level ? [nz, nx] : [nx, ny];
          // (cells between: the four round a place, blended)
          const at = (u, v, c) => {
            const x = Math.min(gw - 1.001, Math.max(0, u - 0.5)),
              y = Math.min(gh - 1.001, Math.max(0, v - 0.5));
            const i = Math.floor(x),
              j = Math.floor(y),
              fx = x - i,
              fy = y - j;
            const cell = (a, b) => (level ? get(b, 0, a, c) : get(a, gh - 1 - b, 0, c));
            return (cell(i, j) * (1 - fx) + cell(i + 1, j) * fx) * (1 - fy) + (cell(i, j + 1) * (1 - fx) + cell(i + 1, j + 1) * fx) * fy;
          };
          const px = m.VOX / K; // metres a pixel
          const line = (d, every) => { const f = Math.abs(((d / every) % 1) + 1) % 1; return Math.min(f, 1 - f) * every; };
          const c = paint(gw * K, gh * K, (X, Y) => {
            const u = (X + 0.5) / K,
              v = (Y + 0.5) / K;
            const d = at(u, v, 0),
              mid = at(u, v, 1),
              bound = at(u, v, 2);
            // air: darker the further from anything; flesh: deeper the further in; a line every 20 cm of distance
            let col = d > 0 ? mix([0.2, 0.035, 0.03], [0.03, 0.006, 0.01], d / 1.5) : mix([0.75, 0.2, 0.12], [0.3, 0.04, 0.05], -d / 0.5);
            const iso = 1 - smooth(0, 1.5 * px, line(d, 0.2));
            // (no stored distance is further in than a metre: past that it is only "deep")
            if (d > -0.98) col = mix(col, d > 0 ? [0.42, 0.1, 0.07] : [0.95, 0.42, 0.3], 0.55 * iso);
            else col = [0.16, 0.02, 0.03];
            // the flesh's surface
            col = mix(col, [1, 0.72, 0.6], 1 - smooth(0, 1.6 * px, Math.abs(d)));
            // a sac's inside, and its skin: the middle surface, as thick as the page draws it, inside its bounds
            if (bound < 0 && mid < 0) col = mix(col, [0.5, 0.16, 0.02], 0.6);
            const skin = Math.max(Math.abs(mid) - Math.max(L.skinTh, 0.8 * px), bound);
            col = mix(col, [1, 0.8, 0.2], 1 - smooth(-px, px, skin));
            return col;
          });
          if (!level) {
            // the water's level
            const g = c.getContext("2d");
            g.fillStyle = "rgba(255, 154, 106, 0.9)";
            g.fillRect(0, c.height - Math.round(((0 - m.BOX_MIN[1]) / m.VOX) * K), c.width, 2);
          }
          return c.toDataURL("image/jpeg", 0.9);
        }, level),
      ),
    );

// ---- the hull, by three.js
await still("hull", { t: 0.1, view: { show: "study" }, q: 88 });
await still("hull-clay", { t: 0.1, view: { show: "study", clay: true, wire: 0.8 }, q: 88 });
await still("split", { t: 0.6, view: { show: "split" }, q: 86 });
// (close to a hanging sac: its triangles, and what the march makes of them)
if (want("close")) {
  const pose = await page.evaluate(async () => {
    const { r, frames } = window.N;
    const m = await import("/src/hybrid/build.ts");
    const L = r.look;
    const sc = m.build(L.seed, { windows: L.windows, tendons: L.tendons, hangers: L.hangers, clusters: L.clusters, waves: L.waves, grubs: L.grubs > 0.5, drips: L.drips });
    r.view.free = true;
    await frames(4);
    r.stage.controls.enableDamping = false;
    // (the first place tried that the eye is let into: the page refuses one in the flesh)
    const tries = [];
    for (let i = 0; i < sc.nPod; i++) {
      const p = sc.pods.subarray(i * 8, i * 8 + 8);
      if (p[5] <= 0 || p[2] < 3 || p[2] > 29) continue;
      for (const back of [1.1, 1.4]) tries.push({ size: p[4], eye: [0.5 * p[0] + 0.5 * 0.55 * m.pathX(p[2] - back), p[1] + 0.15, p[2] - back], to: [p[0], p[1] + 0.1, p[2]] });
    }
    tries.sort((a, b) => b.size - a.size);
    for (const t of tries) {
      r.stage.camera.position.set(...t.eye);
      r.stage.controls.target.set(...t.to);
      await frames(3);
      if (r.stage.camera.position.distanceTo({ x: t.eye[0], y: t.eye[1], z: t.eye[2] }) < 0.01) return t;
    }
    return null;
  });
  console.log("close:", JSON.stringify(pose));
  if (pose) {
    const clip = { x: 240, y: 0, width: 800, height: 800 };
    await put({ t: 0.3, pose, view: { show: "study", wire: 0.7 } });
    save("close-hull.jpg", await page.screenshot({ type: "jpeg", quality: 86, clip }));
    await put({ t: 0.3, pose });
    save("close-picture.jpg", await page.screenshot({ type: "jpeg", quality: 86, clip }));
  }
}

// ---- where the rays start: the hull's picture of how far it is
if (want("start")) {
  await put({ t: 0.1 });
  save(
    "start.jpg",
    fromUrl(
      await page.evaluate(async () => {
        const { r, read, paint, ramp } = window.N;
        r.state.pause = true;
        await r.device.queue.onSubmittedWorkDone();
        const t = r.shared().start;
        const get = await read(t, [0, 0, 0], [t.width, t.height, 1], "r32f");
        const c = paint(t.width, t.height, (x, y) => {
          const d = get(x, y);
          return d > 0 ? ramp([[1, 0.93, 0.7], [1, 0.55, 0.16], [0.75, 0.12, 0.06], [0.25, 0.02, 0.04], [0.05, 0.0, 0.02]], Math.log(1 + d) / Math.log(60)) : [0.0, 0.25, 0.3];
        });
        r.state.pause = false;
        return c.toDataURL("image/jpeg", 0.9);
      }),
    ),
  );
}

// ---- steps a ray takes, without the hull and with it
for (const hull of [0, 1])
  if (want("steps")) {
    await put({ t: 0.1, dbg: 5, look: { hull, motes: 0, drips: 0 } });
    const [url, mean] = await page.evaluate(async () => {
      const { r, read, paint, ramp } = window.N;
      r.state.pause = true;
      await r.device.queue.onSubmittedWorkDone();
      const t = r.shared().hdr;
      const get = await read(t, [0, 0, 0], [t.width, t.height, 1], "rgba16f");
      let sum = 0;
      const c = paint(t.width, t.height, (x, y) => {
        const n = (get(x, y, 0, 1) + get(x, y, 0, 2)) * 64; // (the ray's own steps, and its mirrored ray's in the water)
        sum += n;
        return ramp([[0.02, 0.0, 0.03], [0.3, 0.02, 0.1], [0.8, 0.1, 0.05], [1, 0.55, 0.1], [1, 0.95, 0.6], [1, 1, 1]], Math.sqrt(n / 120));
      });
      r.state.pause = false;
      return [c.toDataURL("image/jpeg", 0.9), sum / (t.width * t.height)];
    });
    save(`steps-${hull ? "hull" : "eye"}.jpg`, fromUrl(url));
    console.log(`  steps a pixel, hull ${hull}: ${mean.toFixed(1)}`);
  }

// ---- the light: its volume cut level at the eye's height, at two moments of the pulse
if (want("light")) {
  const strips = [];
  for (const t of [0.05, 0.3]) {
    await put({ t });
    strips.push(
      await page.evaluate(async () => {
        const { r, read } = window.N;
        const m = await import("/src/hybrid/build.ts");
        r.state.pause = true;
        await r.device.queue.onSubmittedWorkDone();
        const [nx, ny, nz] = m.DIMS.map((n) => n / 2);
        const get = await read(r.shared().light, [0, Math.round((1.62 - m.BOX_MIN[1]) / (2 * m.VOX)), 0], [nx, 1, nz], "rgba16f");
        const out = [];
        for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) out.push(get(x, 0, z, 0), Math.hypot(get(x, 0, z, 1), get(x, 0, z, 2), get(x, 0, z, 3)));
        r.state.pause = false;
        return { nx, nz, out };
      }),
    );
  }
  save(
    "light.jpg",
    fromUrl(
      await page.evaluate((strips) => {
        const { paint, mix, smooth } = window.N;
        const K = 6,
          GAP = 10,
          { nx, nz } = strips[0];
        const high = nx * K;
        const c = paint(nz * K, high * 2 + GAP, (X, Y) => {
          const k = Y < high ? 0 : Y < high + GAP ? -1 : 1;
          if (k < 0) return [0.006, 0.006, 0.006];
          const u = Math.min(nz - 1.001, Math.max(0, (X + 0.5) / K - 0.5)),
            v = Math.min(nx - 1.001, Math.max(0, (Y - k * (high + GAP) + 0.5) / K - 0.5));
          const i = Math.floor(u),
            j = Math.floor(v),
            fu = u - i,
            fv = v - j;
          const cell = (a, b, ch) => strips[k].out[(b * nz + a) * 2 + ch];
          const at = (ch) => (cell(i, j, ch) * (1 - fu) + cell(i + 1, j, ch) * fu) * (1 - fv) + (cell(i, j + 1, ch) * (1 - fu) + cell(i + 1, j + 1, ch) * fu) * fv;
          const amount = at(0),
            aimed = at(1);
          // (as the page colours it: the light's own colour where it comes from somewhere, crimson where it is all round)
          const tint = mix([0.48, 0.005, 0.04], [1, 0.25, 0.045], smooth(0, 0.75, aimed / Math.max(amount, 1e-6)));
          const e = 1 - Math.exp(-amount * 0.3);
          return tint.map((t) => t * e * 1.6);
        });
        return c.toDataURL("image/jpeg", 0.9);
      }, strips),
    ),
  );
}

// ---- the picture, put together
await still("stage-march", { t: 0.6, dbg: 1 });
await still("stage-skins", { t: 0.6, dbg: 16 });
await still("stage-smooth", { t: 0.6, dbg: 12 });
await still("stage-final", { t: 0.6 });
// ---- air and water, glow
const low = { x: 0, y: 330, width: 1280, height: 470 };
await still("water-off", { t: 0.35, look: { water: 0 } }, low);
await still("water-on", { t: 0.35 }, low);
await still("air-off", { t: 0.1, look: { fog: 0, motes: 0, drips: 0 } });
await still("air-on", { t: 0.1 });
await still("glow-off", { t: 0.85, look: { bloom: 0 } });
await still("glow-on", { t: 0.85 });
await page.close();

// ---- three.js's own panel, over the split view
if (want("inspector")) {
  const p = await open("view=split&inspector");
  await p.evaluate(async () => {
    const r = window.__hive;
    r.look.grain = 0;
    r.refresh();
    r.state.hold = 0.6;
    for (let i = 0; i < 150 && !r.quick(); i++) await new Promise((f) => setTimeout(f, 100));
  });
  await p.waitForTimeout(1500);
  await p.mouse.click(1280 - 36, 35);
  await p.waitForTimeout(2500);
  save("inspector.jpg", await p.screenshot({ type: "jpeg", quality: 84 }));
  await p.close();
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
process.exit(0);
