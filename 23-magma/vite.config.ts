import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";
// import { ssamTimelapse } from "vite-plugin-ssam-timelapse";

export default defineConfig({
  base: "./",
  plugins: [
    glsl({
      warnDuplicatedImports: false,
    }),
    ssamExport(),
    ssamFfmpeg(),
    // ssamTimelapse(),
  ],
  clearScreen: false,
  build: {
    outDir: "./dist",
    assetsDir: ".",
    rollupOptions: { input: { main: "index.html", channel: "channel.html", notes: "notes.html", junction: "junction.html", front: "front.html", particles: "particles.html", march: "march.html", splats: "splats.html", web: "web.html", rafts: "rafts.html", river: "river.html", planet: "planet.html", folds: "folds.html", torus: "torus.html", star: "star.html", convection: "convection.html", descent: "descent.html" } },
  },
});
