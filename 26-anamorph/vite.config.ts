import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";

// run through portless (https://<day>.localhost) it hands out a port in PORT,
// which vite ignores on its own, and the proxy 502s
const portless = process.env.PORTLESS_URL ? { port: Number(process.env.PORT), strictPort: true, host: process.env.HOST } : undefined;

export default defineConfig({
  base: "./",
  server: portless ?? { port: 5326 },
  plugins: [glsl({ warnDuplicatedImports: false }), ssamExport(), ssamFfmpeg()],
  clearScreen: false,
  build: {
    outDir: "./dist",
    assetsDir: ".",
    rollupOptions: { input: { main: "index.html", city: "city.html", whale: "whale.html", cloud: "cloud.html", solids: "solids.html", gallery: "gallery.html", stairs: "stairs.html", climb: "climb.html", column: "column.html", diamond: "diamond.html", ascent: "ascent.html", flights: "flights.html", notes: "notes.html" } },
  },
});
