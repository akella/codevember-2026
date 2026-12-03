// node tools/flicker.mjs <name> [WxH]: two shots of the page a few frames apart, time stopped, and how much they
// differ (the sampling's own noise from frame to frame). URL, SET, WAIT, DPR as tools/shot.mjs; CROP=WxH+X+Y.
import { execFileSync } from "node:child_process";
const [name = "fl", size = "1280x800"] = process.argv.slice(2);
const shot = new URL("./shot.mjs", import.meta.url).pathname;
const set = JSON.stringify({ ...JSON.parse(process.env.SET ?? "{}"), play: false });
const wait = +(process.env.WAIT ?? 120);
for (const [k, w] of [["a", wait], ["b", wait + 7]]) execFileSync("node", [shot, `${name}_${k}.png`, size], { env: { ...process.env, SET: set, WAIT: String(w) }, stdio: "ignore" });
const crop = process.env.CROP ? ["-crop", process.env.CROP, "+repage"] : [];
for (const k of ["a", "b"]) execFileSync("magick", [`${name}_${k}.png`, ...crop, `${name}_${k}c.png`]);
let out = "";
try {
  out = execFileSync("magick", ["compare", "-metric", "RMSE", `${name}_ac.png`, `${name}_bc.png`, "null:"], { stdio: ["ignore", "pipe", "pipe"] }).toString();
} catch (e) {
  out = e.stderr.toString();
}
const mean = execFileSync("magick", [`${name}_ac.png`, "-colorspace", "Gray", "-format", "%[fx:mean]", "info:"]).toString();
const rmse = +out.match(/\(([\d.e-]+)\)/)[1];
console.log(`${name}: flicker ${(rmse * 1000).toFixed(2)}  mean ${(+mean * 1000).toFixed(1)}  ratio ${(rmse / +mean).toFixed(3)}`);
