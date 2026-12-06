// node tools/govern.mjs [url]: puts the page's governor through it. Runs the page as it is, then makes a frame's work
// several times what it is (short steps, every ray), then puts it back, and prints the governor's log of each:
// per half second, the time between frames done / share late / what is kept of the picture / what it did.
// STEPS='[[name, {look values}, seconds], ...]' for other runs, DPR=1, SHOT=prefix for a picture after each.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: +(process.env.DPR ?? 2) });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && !/404/.test(m.text()) && console.log("CONSOLE", m.text().slice(0, 400)));
await page.goto(process.argv[2] ?? "http://localhost:5326/");
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
const STEPS = JSON.parse(process.env.STEPS ?? '[["as it is",{},5],["heavy: step 0.03, every ray",{"step":0.03,"half":0},14],["a little too much: step 0.07, every ray",{"step":0.07,"half":0},16],["as it was",{"step":0.12,"half":1},30]]');
for (const [name, set, secs] of STEPS) {
  const out = await page.evaluate(
    async ([set, secs]) => {
      const a = window.__ana;
      Object.assign(a.look, set);
      a.gov.log.length = 0;
      await new Promise((r) => setTimeout(r, secs * 1000));
      const g = a.gov;
      return g.log.map((e) => `${e[0]}/${e[1]}/q${e[3]}${e[4] ? " " + e[4] : ""}`).join(" | ") + `\n   -> kept ${g.q.toFixed(3)} (rays ${g.rays.toFixed(2)}, pixel ratio x${g.lin}), beat ${g.beat.toFixed(2)} ms, every ${g.every}, ${g.fps} fps, clouds ${a.cloudNow.renderTarget.width} wide`;
    },
    [set, secs],
  );
  console.log(`${name}:\n   ${out}`);
  // (SHOT=prefix: the page as it stands after each)
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}-${STEPS.findIndex((x) => x[0] === name)}.png`, await page.screenshot());
}
await browser.close();
