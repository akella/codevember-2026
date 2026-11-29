import { defineConfig } from "vite";
import glsl from "vite-plugin-glsl";
import { ssamExport } from "vite-plugin-ssam-export";
import { ssamFfmpeg } from "vite-plugin-ssam-ffmpeg";
// import { ssamTimelapse } from "vite-plugin-ssam-timelapse";

// run through portless (https://<day>.localhost) it hands out a port in PORT,
// which vite ignores on its own, and the proxy 502s
const portless = process.env.PORTLESS_URL
  ? { port: Number(process.env.PORT), strictPort: true, host: process.env.HOST }
  : undefined;

// the build ships only the character the story is told with, not every .glb the picker offers while working
const oneModel = {
  name: "one-model",
  apply: "build" as const,
  enforce: "pre" as const,
  transform: (code: string, id: string) => (id.endsWith("/src/person/index.ts") ? code.replace('import.meta.glob("/*.glb"', 'import.meta.glob("/akella3.glb"') : undefined),
};

export default defineConfig({
  base: "./",
  server: portless,
  plugins: [
    oneModel,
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
    rollupOptions: { input: { main: "index.html", dust: "dust.html", mirrors: "mirrors.html", story: "story.html", notes: "notes.html", rig: "rig.html" } },
  },
});
