// A film of one whole lap that plays round without a seam, for a page whose lap repeats exactly but for a
// simulation in it (dusk.html: the ball pit).
//   node tools/loop.mjs out.mp4 "URL with ?film&t=T0" warmFrames lapSeconds [fadeSeconds=1] [WxH] [dpr]
// It films the lap and fadeSeconds more (tools/film.mjs), then fades that extra into the lap's start: the first
// frames become the lap's end carrying on, turning into its start. Whatever repeats exactly (the creatures, the eye,
// the sky) is the same in both and does not move in the fade; only the simulation's own stray balls cross-dissolve.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [out, url, warm = "240", lap = "28", fade = "1", dims = "1024x1024", dpr = "2"] = process.argv.slice(2);
const fps = 60;
const L = Math.round(Number(lap) * fps);
const F = Math.round(Number(fade) * fps);
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-"));
const raw = path.join(tmp, "raw.mp4");
// (film.mjs encodes at CRF 16; this one is only the source of the cut, so good enough)
execFileSync("node", [path.join(here, "film.mjs"), raw, url, warm, String(L + F), dims, dpr], { stdio: "inherit" });
const filter = [
  `[0:v]split=3[a][b][c]`,
  `[a]trim=start_frame=0:end_frame=${F},setpts=PTS-STARTPTS[head]`,
  `[b]trim=start_frame=${F}:end_frame=${L},setpts=PTS-STARTPTS[body]`,
  `[c]trim=start_frame=${L}:end_frame=${L + F},setpts=PTS-STARTPTS[tail]`,
  `[tail][head]blend=all_expr='A*(1-N/${F - 1})+B*(N/${F - 1})'[seam]`,
  `[seam][body]concat=n=2:v=1[v]`,
].join(";");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-filter_complex", filter, "-map", "[v]", "-r", String(fps), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-movflags", "+faststart", out]);
fs.rmSync(tmp, { recursive: true });
console.log("wrote", out, `(${L} frames, the first ${F} faded from the lap's end)`);
