import { BackSide, Mesh, MeshBasicNodeMaterial, SphereGeometry } from "three/webgpu";
import {
  Fn,
  abs,
  atan,
  cameraPosition,
  clamp,
  exp,
  float,
  fog,
  max,
  mix,
  mx_fractal_noise_float,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  vec3,
  vec4,
} from "three/tsl";
import { U, type N } from "./globals";

// palette (linear) – anime summer: deep cobalt zenith to a pale, milky horizon
const ZENITH = vec3(0.01, 0.07, 0.5);
const MID = vec3(0.04, 0.22, 0.85);
const HORIZON = vec3(0.36, 0.6, 1.0);
const HAZE = vec3(0.7, 0.84, 1.0);

/** analytic sky colour for a view direction (also used as fog colour) */
export const skyColor = Fn(([dir]: N[]) => {
  const e = dir.y;
  const c = mix(HAZE, HORIZON, smoothstep(-0.02, 0.06, e)).toVar();
  c.assign(mix(c, MID, smoothstep(0.03, 0.32, e)));
  c.assign(mix(c, ZENITH, smoothstep(0.25, 1.0, e)));
  // warm-white bloom around the (off-screen, high) sun
  const s = max(dir.dot(U.sunDir), 0);
  c.addAssign(vec3(1.0, 0.92, 0.75).mul(pow(s, 6).mul(0.35).add(pow(s, 64).mul(0.8))));
  return c;
});

export function createSky() {
  const geo = new SphereGeometry(15000, 64, 32);
  const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
  mat.fog = false;
  mat.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const e = dir.y;
    const c = skyColor(dir).toVar();

    // long wispy streaks low on the horizon + a few high cirrus
    const q = vec3(dir.x.mul(1.6), e.mul(14), dir.z.mul(1.6));
    const n = mx_fractal_noise_float(q.mul(2.2), 5, 2.05, 0.5);
    const streakMask = smoothstep(0.01, 0.05, e).mul(smoothstep(0.24, 0.07, e));
    const wisps = smoothstep(0.08, 0.5, n).mul(streakMask);
    const cir = smoothstep(0.25, 0.62, mx_fractal_noise_float(vec3(dir.x.mul(2), e.mul(5), dir.z.mul(2)).mul(1.5), 4, 2, 0.5))
      .mul(smoothstep(0.15, 0.3, e))
      .mul(0.35);
    const cloud = clamp(wisps.add(cir), 0, 1);
    c.assign(mix(c, vec3(1.0, 1.0, 1.05), cloud.mul(0.6)));

    return vec4(c, 1);
  })();
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.name = "sky";
  return mesh;
}

/** aerial perspective: distance + height fog tinted by the sky behind it */
export function createFogNode() {
  return Fn(() => {
    const v = positionWorld.sub(cameraPosition);
    const d = v.length();
    const dir = v.div(d);
    // aerial perspective: sky colour at the horizon, warmed by sunlit summer haze near the ground
    // (only a breath of warmth: a strong warm/blue blend lands on grey)
    const col = mix(skyColor(vec3(dir.x, clamp(dir.y, 0.025, 0.14), dir.z)), vec3(0.98, 0.9, 0.72), 0.14);
    const heightAtt = exp(max(positionWorld.y.sub(5), 0).mul(-0.0035));
    const f = float(1).sub(exp(d.mul(-0.00042))).mul(heightAtt).mul(0.92);
    return fog(col, f);
  })();
}
