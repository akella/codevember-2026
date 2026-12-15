// Frame budget of the page, from a fresh browser: one whole loop of the tour, every frame's interval
// and main-thread time (rAF wrapped before the page's own scripts run), GPU time on one frame in 20
// (a timer query on every frame splits ANGLE Metal's command buffers and slows the page it measures),
// and a CPU profile of a few seconds of each phase.
//   node tools/budget.mjs [url]       (default the dev server; a window opens: vsync needs one)
// VIEW=1440x900 sets the window, DPR=2 the pixel ratio, PROFILE=0 skips the profiles.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";

const url = process.argv[2] ?? "http://127.0.0.1:5330/";
const [vw, vh] = (process.env.VIEW ?? "1440x900").split("x").map(Number);
const dpr = Number(process.env.DPR ?? 2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: false,
  args: [
    "--use-angle=metal",
    "--ignore-gpu-blocklist",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    `--window-size=${vw},${vh + 90}`,
  ],
});
const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
page.on("pageerror", (e) => console.log("page error:", e.message));

await page.addInitScript(() => {
  const log = (window.__budget = { frames: [], gl: null });
  const raf = window.requestAnimationFrame.bind(window);
  const seen = new Map();
  let n = 0;
  window.requestAnimationFrame = (cb) =>
    raf((ts) => {
      let f = seen.get(ts);
      if (!f) {
        f = { ts, js: 0, q: null, w: 0, scene: null };
        seen.set(ts, f);
        log.frames.push(f);
        const c = document.querySelector("canvas");
        if (!log.gl && c) {
          const gl = c.getContext("webgl2");
          const ext = gl && gl.getExtension("EXT_disjoint_timer_query_webgl2");
          if (ext) log.gl = { gl, ext };
        }
        if (log.gl && ++n % 20 === 0) {
          f.q = log.gl.gl.createQuery();
          log.gl.gl.beginQuery(log.gl.ext.TIME_ELAPSED_EXT, f.q);
        }
      }
      const t0 = performance.now();
      try {
        cb(ts);
      } finally {
        f.js += performance.now() - t0;
        if (f.q && !f.ended) {
          log.gl.gl.endQuery(log.gl.ext.TIME_ELAPSED_EXT);
          f.ended = true;
        }
        const m = document.title.match(/([\d.]+)$/);
        if (m) f.scene = +m[1];
        f.w = document.querySelector("canvas")?.width ?? 0;
      }
    });
});

const cdp = await page.context().newCDPSession(page);
const t0 = Date.now();
await page.goto(url + "?tour&play&clean&stats");
await page.waitForFunction(() => window.__budget.frames.some((f) => f.scene != null), null, { timeout: 120000 });
const firstFrame = Date.now() - t0;

// profiles of a few seconds in each phase, as the loop passes them
const phases = [
  ["0-7 look around", 0, 7],
  ["7-16 strands climb", 7, 16],
  ["16-25.2 covered, pose", 16, 25.16],
  ["25.2-28.5 fall", 25.16, 28.46],
  ["28.5-34.4 return", 28.46, 34.38],
  ["34.4-36 hold", 34.38, 36],
];
const scene = () => page.evaluate(() => window.__budget.frames.findLast((f) => f.scene != null)?.scene ?? 0);
const profiles = [];
if (process.env.PROFILE !== "0") {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  for (const [name, from, to] of phases.slice(1, 5)) {
    const start = from + 0.6,
      span = Math.min(2.5, to - from - 1);
    while ((await scene()) < start) await new Promise((r) => setTimeout(r, 50));
    await cdp.send("Profiler.start");
    await new Promise((r) => setTimeout(r, span * 1000));
    const { profile } = await cdp.send("Profiler.stop");
    profiles.push([name, profile]);
  }
}
while ((await scene()) < 35.8 && Date.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 100));

const data = await page.evaluate(() => {
  const { frames, gl } = window.__budget;
  return frames
    .filter((f) => f.scene != null)
    .map((f) => ({
      ts: f.ts,
      js: f.js,
      w: f.w,
      scene: f.scene,
      gpu: f.q && gl.gl.getQueryParameter(f.q, gl.gl.QUERY_RESULT_AVAILABLE) ? gl.gl.getQueryParameter(f.q, gl.gl.QUERY_RESULT) / 1e6 : null,
    }));
});
const info = await page.evaluate(() => {
  const gl = document.querySelector("canvas").getContext("webgl2");
  const d = gl.getExtension("WEBGL_debug_renderer_info");
  return { gpu: d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL), css: [innerWidth, innerHeight], dpr: devicePixelRatio };
});
await browser.close();

// one loop: up to where the scene clock wraps
const end = data.findIndex((f, i) => i && f.scene < data[i - 1].scene - 1);
const loop = data.slice(0, end < 0 ? data.length : end);
loop.forEach((f, i) => (f.gap = i ? f.ts - loop[i - 1].ts : null));
const st = (a) => {
  a = a.filter((x) => x != null).sort((x, y) => x - y);
  if (!a.length) return "    -";
  const p = (k) => a[Math.floor(k * (a.length - 1))].toFixed(1).padStart(5);
  return `${p(0.5)} ${p(0.9)}`;
};
const pct = (a, ms) => ((100 * a.filter((x) => x > ms).length) / a.length).toFixed(0).padStart(3) + "%";
console.log(`${info.gpu}\nwindow ${info.css.join("×")} @${info.dpr}x, first frame ${(firstFrame / 1000).toFixed(1)} s after navigation`);
console.log(`canvas ${[...new Set(loop.map((f) => f.w))].join(" → ")} px wide over the loop\n`);
console.log("phase                    frames  interval med p90   js med p90   gpu med p90   >8.3ms  >16.7ms");
for (const [name, a, b] of phases) {
  const H = loop.filter((f) => f.scene >= a && f.scene < b && f.gap != null);
  if (!H.length) continue;
  const g = H.map((f) => f.gap);
  console.log(
    `${name.padEnd(24)} ${String(H.length).padStart(6)}    ${st(g)}    ${st(H.map((f) => f.js))}    ${st(H.map((f) => f.gpu))}    ${pct(g, 9.2)}    ${pct(g, 17.5)}`,
  );
}
const all = loop.filter((f) => f.gap != null);
console.log(
  `${"whole loop".padEnd(24)} ${String(all.length).padStart(6)}    ${st(all.map((f) => f.gap))}    ${st(all.map((f) => f.js))}    ${st(all.map((f) => f.gpu))}    ${pct(all.map((f) => f.gap), 9.2)}    ${pct(all.map((f) => f.gap), 17.5)}`,
);
const stalls = loop.filter((f) => f.gap > 50);
console.log(
  `stalls over 50 ms: ${stalls.length}` +
    (stalls.length ? ` (${stalls.map((f) => `${Math.round(f.gap)} ms at ${f.scene.toFixed(1)} s`).join(", ")})` : ""),
);
console.log(`the loop's 36 s of scene time took ${((loop.at(-1).ts - loop[0].ts) / 1000).toFixed(1)} s (the clock takes at most 75 ms a frame)`);

for (const [name, profile] of profiles) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const n = byId.get(id),
      dt = profile.timeDeltas[i] ?? 0;
    total += dt;
    const fn = n.callFrame.functionName || "(anon)";
    const file = n.callFrame.url.split("/").pop().split("?")[0];
    const k = file ? `${fn} ${file}:${n.callFrame.lineNumber + 1}` : fn;
    self.set(k, (self.get(k) ?? 0) + dt);
  });
  const idle = self.get("(idle)") ?? 0;
  console.log(`\n${name}: main thread busy ${((100 * (total - idle)) / total).toFixed(0)}% of ${(total / 1e6).toFixed(1)} s`);
  for (const [k, t] of [...self].filter(([k]) => k !== "(idle)").sort((a, b) => b[1] - a[1]).slice(0, 9))
    console.log(`  ${((100 * t) / total).toFixed(1).padStart(5)}%  ${k}`);
}
process.exit(0);
