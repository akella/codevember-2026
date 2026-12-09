import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";
import { devSave, hdrExport } from "./vite-plugin-castle"; // the ride (index.html): frame-by-frame video export and bake files, dev only

// run through portless (https://<day>.localhost) it hands out a port in PORT,
// which vite ignores on its own, and the proxy 502s
const portless = process.env.PORTLESS_URL ? { port: Number(process.env.PORT), strictPort: true, host: process.env.HOST } : undefined;

export default defineConfig({
  base: "./",
  // films and bakes are written into output/ while the page runs: don't let that reload it
  server: { ...(portless ?? { port: 5327 }), watch: { ignored: ["**/output/**", "**/castle-src/**"] } },
  plugins: [glsl({ warnDuplicatedImports: false }), ssamExport(), ssamFfmpeg(), hdrExport(), devSave()],
  clearScreen: false,
  build: {
    outDir: "./dist",
    assetsDir: ".",
    rollupOptions: { input: { main: "index.html", notes: "notes.html", studio: "studio.html", pile: "pile.html", race: "race.html", dusk: "dusk.html", glow: "glow.html", fibre: "fibre.html", powder: "powder.html", zen: "zen.html", crown: "crown.html", moon: "moon.html", pixel: "pixel.html", dig: "dig.html", ps1: "ps1.html", felt: "felt.html", felt2: "felt2.html", print: "print.html" } },
  },
});
