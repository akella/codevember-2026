import { Matrix4, Texture, Vector2, Vector3 } from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { SUN_DIR } from "./config";
import { createNoiseTexture } from "./noise";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type N = any; // TSL node (the @types for TSL are too strict to be useful here)

// Shared uniforms. They are written once per frame in index.ts.
// NOTE: we use our own camera-position uniform instead of `cameraPosition`
// because during the shadow pass `cameraPosition` is the light's camera,
// and every world-follow mesh must deform identically in both passes.
export const U = {
  camPos: uniform(new Vector3()),
  rider: uniform(new Vector3()),
  time: uniform(0), // loop-local seconds (0..LOOP_SECONDS)
  phase: uniform(0), // playhead 0..1
  wind: uniform(new Vector2()), // wind scroll in metres, wrapped to NOISE_TILE
  grassCenter0: uniform(new Vector2()),
  grassCenter1: uniform(new Vector2()),
  viewProj: uniform(new Matrix4()),
  sunDir: uniform(new Vector3(...SUN_DIR).normalize()),
};

export const noiseTex: Texture = createNoiseTexture(256);
export const noiseNode = (uvNode: N, level: N = null) => {
  const t = texture(noiseTex, uvNode) as N;
  return level === null ? t : t.level(level);
};
