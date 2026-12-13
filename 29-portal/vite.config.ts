import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";

// run through portless (https://<day>.localhost) it hands out a port in PORT,
// which vite ignores on its own, and the proxy 502s
const portless = process.env.PORTLESS_URL ? { port: Number(process.env.PORT), strictPort: true, host: process.env.HOST } : undefined;

export default defineConfig({
  base: "./",
  server: portless ?? { port: 5329 },
  plugins: [glsl({ warnDuplicatedImports: false }), ssamExport(), ssamFfmpeg()],
  clearScreen: false,
  build: {
    outDir: "./dist",
    assetsDir: ".",
    rollupOptions: { input: { main: "index.html", doors: "doors.html", tv: "tv.html", noir: "noir.html", vast: "vast.html", drawn: "drawn.html", meadow: "meadow.html", sketch: "sketch.html", pond: "pond.html" } },
  },
});
