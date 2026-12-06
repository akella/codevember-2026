// node tools/dbg.mjs <url> "<js>": opens the page headless, waits until it is not busy, prints what the js gives (and any console errors)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
const base = os.homedir() + "/Library/Caches/ms-playwright/chromium-1243/";
const sub = fs.readdirSync(base).find((d) => d.startsWith("chrome-"));
const app = fs.readdirSync(base + sub).find((d) => d.endsWith(".app"));
const browser = await chromium.launch({ executablePath: `${base}${sub}/${app}/Contents/MacOS/${app.replace(".app", "")}`, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("ERR", e.message.slice(0, 300)));
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && !/404/.test(m.text()) && console.log("CONSOLE", m.text().slice(0, 400)));
await page.goto(process.argv[2]);
await page.waitForFunction(() => window.__ana && window.__ana.state.frame > 2 && !window.__ana.state.busy, null, { timeout: 120000 });
console.log(await page.evaluate(process.argv[3]));
await browser.close();
