import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import fs from "fs";
import path from "path";
import type { Plugin } from "vite";

/**
 * Video export (HDR, or SDR with transfer "sdr"). The page renders each frame into a half-float target that
 * already holds HLG- or PQ-encoded BT.2020 RGB, reads it back and POSTs the raw
 * rgbaf16le bytes here; we stream them into ffmpeg → 10-bit HEVC (Main 10),
 * tagged so players and uploaders treat it as HDR.
 *
 *   POST /__hdr/start  {width, height, fps, transfer: "hlg" | "pq", name}
 *   POST /__hdr/frame  <raw frame bytes>
 *   POST /__hdr/end    → {file, code}
 */
export function hdrExport(outDir = "./output"): Plugin {
  let ff: ChildProcessWithoutNullStreams | null = null;
  let exit: Promise<number> | null = null;
  let file = "";
  let log = "";

  const body = (req: NodeJS.ReadableStream) =>
    new Promise<Buffer>((res, rej) => {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => res(Buffer.concat(parts)));
      req.on("error", rej);
    });

  return {
    name: "hdr-export",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__hdr", async (req, res) => {
        try {
          if (req.url?.startsWith("/start")) {
            const o = JSON.parse((await body(req)).toString());
            fs.mkdirSync(outDir, { recursive: true });
            file = path.join(outDir, `${o.name}-${o.transfer}.mp4`);
            if (o.transfer === "sdr") {
              // SDR: 8-bit RGBA straight off the canvas → H.264, BT.709
              file = path.join(outDir, `${o.name}.mp4`);
              const args = [
                "-y",
                ...["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${o.width}x${o.height}`, "-framerate", `${o.fps}`, "-i", "-"],
                ...["-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p"],
                ...["-c:v", "libx264", "-preset", "slow", "-crf", `${o.crf ?? 16}`, "-profile:v", "high"],
                ...["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"],
                ...["-r", `${o.fps}`, "-movflags", "+faststart", file],
              ];
              log = "";
              ff = spawn("ffmpeg", args);
              ff.stderr.on("data", (d) => (log = (log + d).slice(-4000)));
              exit = new Promise((r) => ff!.on("close", (code) => r(code ?? -1)));
              console.log(`[video-export] → ${file}`);
              res.end(JSON.stringify({ ok: true, file }));
              return;
            }
            const trc = o.transfer === "pq" ? "smpte2084" : "arib-std-b67";
            const x265 = [`colorprim=bt2020`, `transfer=${trc}`, `colormatrix=bt2020nc`, `range=limited`, `log-level=error`];
            if (o.transfer === "pq") {
              // HDR10 static metadata: P3-D65 mastering display, 1000 nits peak
              x265.push(
                "hdr10=1",
                "hdr10-opt=1",
                "master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)",
                `max-cll=${o.maxCll ?? 1000},${o.maxFall ?? 300}`,
              );
            }
            const args = [
              "-y",
              ...["-f", "rawvideo", "-pix_fmt", "rgbaf16le", "-s", `${o.width}x${o.height}`, "-framerate", `${o.fps}`, "-i", "-"],
              ...["-vf", "scale=out_color_matrix=bt2020:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p10le"],
              ...["-c:v", "libx265", "-preset", "slow", "-crf", "14", "-tag:v", "hvc1", "-x265-params", x265.join(":")],
              ...["-color_primaries", "bt2020", "-color_trc", trc, "-colorspace", "bt2020nc", "-color_range", "tv"],
              ...["-r", `${o.fps}`, "-movflags", "+faststart", file],
            ];
            log = "";
            ff = spawn("ffmpeg", args);
            ff.stderr.on("data", (d) => (log = (log + d).slice(-4000)));
            exit = new Promise((r) => ff!.on("close", (code) => r(code ?? -1)));
            console.log(`[hdr-export] → ${file}`);
            res.end(JSON.stringify({ ok: true, file }));
          } else if (req.url?.startsWith("/frame")) {
            if (!ff) throw new Error("not started");
            const buf = await body(req);
            // backpressure: answer once ffmpeg has taken the frame
            if (!ff.stdin.write(buf)) await new Promise((r) => ff!.stdin.once("drain", r));
            res.end("ok");
          } else if (req.url?.startsWith("/end")) {
            if (!ff) throw new Error("not started");
            ff.stdin.end();
            const code = await exit!;
            ff = null;
            console.log(`[hdr-export] done (${code}) ${file}`);
            res.end(JSON.stringify({ file, code, log: code ? log : "" }));
          } else {
            res.statusCode = 404;
            res.end();
          }
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });
    },
  };
}

/**
 * Dev-only file drop for offline bakes: POST /__save?name=<file> writes the body to
 * <outDir>/<file> (name is reduced to its basename, so it cannot leave outDir).
 */
export function devSave(outDir = "./output/castle-bake"): Plugin {
  return {
    name: "dev-save",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__save", async (req, res) => {
        try {
          const name = path.basename(new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "");
          if (!name) throw new Error("missing name");
          const parts: Buffer[] = [];
          for await (const c of req) parts.push(c as Buffer);
          fs.mkdirSync(outDir, { recursive: true });
          const file = path.join(outDir, name);
          fs.writeFileSync(file, Buffer.concat(parts));
          res.end(JSON.stringify({ file: path.resolve(file) }));
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });
    },
  };
}
