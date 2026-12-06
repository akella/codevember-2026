// node tools/profile.mjs <url>: what a frame costs the card and this thread, part by part. VARIANTS (env, JSON): [[name, "js run in the page before measuring", "js run after"], ...]; each is measured
// ROUNDS times (default 3), interleaved, and the best and the median are printed as ms a frame. DPR (default 2), SIZE (1000).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const [url, secs = "3"] = process.argv.slice(2);
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({
  executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`,
  headless: true,
  args: ["--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-dawn-features=allow_unsafe_apis", "--enable-webgpu-developer-features"],
});
const V = +(process.env.SIZE ?? 1000);
const page = await browser.newPage({ viewport: { width: V, height: V }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
await page.goto(url);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
const variants = process.env.VARIANTS ? JSON.parse(process.env.VARIANTS) : [["base", "", ""]];
const rounds = +(process.env.ROUNDS ?? 3);
const got = variants.map(() => []);
// (the page's own __ana.bench: FRAMES frames handed to the card at once, timed until it is done with them. Other
// programs using the card only ever add to a reading, so several are taken, in a new order each round, and the best
// is what the page costs)
const measure = () =>
  page.evaluate(
    async (n) => {
      const a = window.__ana;
      await new Promise((r) => setTimeout(r, 250));
      await a.bench(4);
      return { ms: await a.bench(n), cpu: a.state.cpu ? { ...a.state.cpu } : null };
    },
    +(process.env.FRAMES ?? 30),
  );
for (let r = 0; r < rounds; r++) {
  const order = variants.map((_, i) => i).sort(() => Math.random() - 0.5);
  for (const i of order) {
    const v = variants[i];
    if (v[1]) await page.evaluate((e) => eval(e), v[1]);
    got[i].push(await measure());
    if (v[2]) await page.evaluate((e) => eval(e), v[2]);
  }
}
for (const [i, v] of variants.entries()) {
  const ms = got[i].map((g) => g.ms).sort((a, b) => a - b);
  const last = got[i][got[i].length - 1];
  const f = (o) =>
    o
      ? Object.entries(o)
          .map(([k, x]) => `${k} ${(+x).toFixed(2)}`)
          .join(" ")
      : "";
  console.log(
    `${v[0].padEnd(22)} best ${ms[0].toFixed(2)} ms  median ${ms[ms.length >> 1].toFixed(2)} ms  (${ms.map((x) => x.toFixed(1)).join(" ")})  ${last.cpu ? "cpu: " + f(last.cpu) : ""} ${last.gpu ? "gpu: " + f(last.gpu) : ""}`,
  );
}
await browser.close();
