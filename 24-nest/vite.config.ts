import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";
// import { ssamTimelapse } from "vite-plugin-ssam-timelapse";
import fs from "node:fs";
import type { Plugin } from "vite";

/** outline.html saves the bird's drawn outline here (dev only): public/bird-outline.json, read by canopy.html */
const birdOutline = (): Plugin => ({
  name: "bird-outline",
  configureServer(server) {
    server.middlewares.use("/__bird/outline", (req, res) => {
      if (req.method !== "POST")
        return void ((res.statusCode = 405), res.end());
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const o = JSON.parse(body);
          if (!Array.isArray(o.wing)) throw new Error("no wing");
          fs.writeFileSync(
            "public/bird-outline.json",
            JSON.stringify(o, null, 1),
          );
          res.end("ok");
        } catch (e) {
          res.statusCode = 400;
          res.end(String(e));
        }
      });
    });
  },
});

export default defineConfig({
  base: "./",
  plugins: [
    glsl({
      warnDuplicatedImports: false,
    }),
    ssamExport(),
    ssamFfmpeg(),
    birdOutline(),
    // ssamTimelapse(),
  ],
  clearScreen: false,
  build: {
    outDir: "./dist",
    assetsDir: ".",
    rollupOptions: {
      // (the beeches, and the old address of them; the takes in Botaniq's hazel stay local, see .gitignore)
      input: {
        index: "index.html",
        notes: "notes.html",
        canopy: "canopy.html",
      },
    },
  },
});
