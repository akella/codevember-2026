import * as THREE from "three/webgpu";
import type { PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";
// RenderPipeline (r187) is not in @types/three 0.182 yet
const RenderPipeline = (THREE as unknown as { RenderPipeline: new (r: WebGPURenderer) => { outputColorTransform: boolean; outputNode: unknown; render(): void } }).RenderPipeline;
import {
  Fn,
  float,
  hash,
  int,
  mix,
  mrt,
  neutralToneMapping,
  output,
  pass,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  sRGBTransferOETF,
  sRGBTransferEOTF,
  log,
  pow,
  sqrt,
  mat3,
  uniform,
  vec2,
  vec3,
  vec4,
  velocity,
  max,
} from "three/tsl";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { motionBlur } from "three/examples/jsm/tsl/display/MotionBlur.js";
import type { N } from "./globals";

export const POST = {
  motionBlur: uniform(0.42), // shutter fraction (0 disables)
  exposure: uniform(0.86),
  frame: uniform(0),
  /** HDR: highlight peak relative to SDR/paper white (203 nits). 4 → ~810 nits */
  hdrHeadroom: uniform(4.0),
  /** on an HDR canvas: 1 shows the HDR picture, 0 the SDR one (the switch at the top of the page) */
  hdr: uniform(1),
};

/* ------------------------------------------------------------------- HDR */
// linear Rec.709 → linear Rec.2020 (column-major for mat3)
const REC709_TO_2020 = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0114, 0.8956);
const SDR_WHITE_NITS = 203; // ITU-R BT.2408 reference white

/**
 * Inverse-tone-map the graded SDR image for HDR, the way a gain map does:
 * everything up to diffuse white keeps the SDR look exactly; only the bright
 * end (clouds, sunlit petals, whitewash, the castle, the sky near the sun)
 * stretches up to `headroom` × paper white.
 */
const expand709 = Fn(([sdr]: N[]) => {
  const L = (sRGBTransferEOTF(sdr.clamp(0, 1)) as N).toVar(); // display linear, 1 = SDR white
  const y = L.dot(vec3(0.2126, 0.7152, 0.0722));
  const m = max(max(L.r, L.g), L.b);
  // expand only true highlights (sky, clouds, whites, glints): mostly luminance and a high
  // start, so sunlit greens and the hazy hills keep their SDR relationship to the meadow
  const w = smoothstep(0.55, 1.0, mix(y, m, 0.2));
  const gain = float(1).add(POST.hdrHeadroom.sub(1).mul(w.mul(w)));
  return L.mul(gain);
});
const hdrExpand = Fn(([sdr]: N[]) => (REC709_TO_2020.mul(expand709(sdr)) as N).max(0));

/** BT.2100 HLG: display light (1 = 203 nits) → signal, for a 1000-nit display (γ 1.2) */
const encodeHLG = Fn(([Ld]: N[]) => {
  const Fd = Ld.mul(SDR_WHITE_NITS / 1000).min(1);
  const Yd = max(Fd.dot(vec3(0.2627, 0.678, 0.0593)), 1e-6);
  const E = Fd.mul(pow(Yd, (1 - 1.2) / 1.2)).clamp(0, 1); // inverse OOTF → scene light
  const a = 0.17883277, b = 0.28466892, c = 0.55991073;
  const lo: N = sqrt(E.mul(3));
  const hi: N = log(E.mul(12).sub(b).max(1e-6)).mul(a).add(c);
  return vec3(
    E.r.lessThanEqual(1 / 12).select(lo.r, hi.r),
    E.g.lessThanEqual(1 / 12).select(lo.g, hi.g),
    E.b.lessThanEqual(1 / 12).select(lo.b, hi.b),
  );
});

/** SMPTE ST 2084 PQ: display light (1 = 203 nits) → signal */
const encodePQ = Fn(([Ld]: N[]) => {
  const Y = Ld.mul(SDR_WHITE_NITS / 10000).clamp(0, 1);
  const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875;
  const p = pow(Y, vec3(m1));
  return pow(p.mul(c2).add(c1).div(p.mul(c3).add(1)), vec3(m2));
});

/** colour grade, operating in display (sRGB) space */
const grade = Fn(([c]: N[]) => {
  const col = c.toVar();
  const l = col.dot(vec3(0.2126, 0.7152, 0.0722));
  // saturation + vibrance (stronger on muted colours)
  const sat = max(max(col.r, col.g), col.b).sub(min3(col));
  col.assign(mix(vec3(l), col, float(1.06).add(float(1).sub(sat).mul(0.14))));
  // anime greens: pull lime (high g, mid r) a bit towards emerald
  const lime = smoothstep(0.05, 0.25, col.g.sub(col.b)).mul(smoothstep(0.1, 0.3, col.g.sub(col.r)));
  col.assign(mix(col, col.mul(vec3(0.86, 0.97, 1.08)), lime.mul(0.5)));
  // split toning: slightly cool, teal-ish shadows, warm sunny highlights
  const sh = smoothstep(0.5, 0.0, l);
  const hi = smoothstep(0.55, 1.0, l);
  col.assign(mix(col, col.mul(vec3(0.86, 0.95, 1.12)), sh.mul(0.5)));
  col.assign(mix(col, col.mul(vec3(1.04, 1.01, 0.94)), hi.mul(0.6)));
  // lifted blacks, a touch of blue (anime backgrounds never go to black)
  col.assign(col.mul(0.95).add(vec3(0.012, 0.02, 0.04)));
  // gentle S-curve
  col.assign(mix(col, col.mul(col).mul(float(3).sub(col.mul(2))), 0.22));
  // vignette, cool at the edges
  const d = screenUV.sub(0.5).mul(vec2(screenSize.x.div(screenSize.y), 1)).length();
  const vig = smoothstep(1.05, 0.35, d);
  col.assign(mix(col.mul(vec3(0.7, 0.74, 0.86)), col, vig.mul(0.8).add(0.2)));
  // film grain
  const g = hash(screenCoordinate.x.add(screenCoordinate.y.mul(4096)).add(POST.frame.mul(7919)).toUint()).sub(0.5);
  col.addAssign(g.mul(0.035));
  return col.clamp();
});

function min3(c: N) {
  return c.r.min(c.g).min(c.b);
}

export function createPost(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, samples = 4, hdrPreview = false) {
  const scenePass = pass(scene, camera, { samples });
  scenePass.setMRT(mrt({ output, velocity }));
  const color = scenePass.getTextureNode("output");
  const vel = scenePass.getTextureNode("velocity");

  // clamp the blur length so fast lateral moves keep some detail
  const v = vel.xy.mul(POST.motionBlur);
  const vClamped = v.mul(float(0.035).div(max(v.length(), 0.035)));
  const blurred = motionBlur(color, vClamped, int(14));
  const glow = bloom(blurred, 0.14, 0.5, 0.85);

  const sdr = Fn(() => {
    const hdr = blurred.rgb.add(glow.rgb);
    const tm = neutralToneMapping(hdr, POST.exposure);
    return grade(sRGBTransferOETF(tm));
  })();

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  // live HDR preview: extended-range sRGB on a float canvas (1 = SDR white, highlights above)
  // (in extended range, values up to 1 look exactly as on a plain canvas: SDR is the SDR picture as is)
  pipeline.outputNode = hdrPreview ? vec4(POST.hdr.greaterThan(0.5).select(sRGBTransferOETF(expand709(sdr)), sdr) as N, 1) : vec4(sdr, 1);

  /** a second output of the same chain, encoded for HDR video (render it into a float target) */
  const hdrPipeline = (transfer: "hlg" | "pq") => {
    const p = new RenderPipeline(renderer);
    p.outputColorTransform = false;
    const Ld = hdrExpand(sdr);
    p.outputNode = vec4(transfer === "pq" ? encodePQ(Ld) : encodeHLG(Ld), 1);
    return p;
  };


  return { pipeline, hdrPipeline, scenePass };
}
