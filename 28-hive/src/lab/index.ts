// THE LAB: the page of index.html (src/three/) with things tried on it that the kept pages do not have, each
// with a switch that is 0 for "as it was": folds for the bare wall's wrinkles, veins that stand up from the
// skins, webs of skin in the forks of the tendons, a splash where a drop lands, and a pulse that runs down
// every strand in time with the wave of light. What is changed is copied here (this file, stage.ts, build.ts,
// bake.wgsl, march.wgsl); the rest is read from src/hybrid/ as the kept page reads it.
// Hive: a walk down a tunnel of flesh that never ends. Tendons from wall to wall, sacs hanging from the roof
// and lying in clutches, windows of skin with something lit behind them; a pulse of light and of swelling
// running down it. In raw WebGPU: build.ts lays the place out as lists, bake.wgsl makes a volume of distances
// of them, light.wgsl a volume of the light of every sac and window, march.wgsl walks rays through both.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import type { Inspector } from "three/addons/inspector/Inspector.js";
import bakeCode from "./bake.wgsl?raw";
import fibreCode from "../hybrid/fibre.wgsl?raw";
import { hullField, surfaceNets, HALF } from "../hybrid/shell.ts";
import { BOX_MIN, BOX_SIZE, build, DIMS, eyeAt, GLINT, K_AIR, K_FLOOR, K_WALL, PERIOD, REACH, SLAB, VOX } from "./build.ts";
import lightCode from "../hybrid/light.wgsl?raw";
import marchCode from "./march.wgsl?raw";
import dripsCode from "../hybrid/drips.wgsl?raw";
import postCode from "../hybrid/post.wgsl?raw";
import { makeStage } from "./stage.ts";

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);

// what can be turned; a "#" is a colour. They reach the shaders as one struct, in this order.
const look = {
  // the place (changing these builds it again)
  seed: num("seed", 3),
  windows: 22,
  tendons: 30,
  hangers: 11,
  clusters: 4,
  // the light (the first three work it out again)
  winLight: 9,
  podLight: 0.8,
  spread: 0.985,
  bounce: 3.5,
  ambient: 0.008,
  light: "#ff8a3c",
  deep: "#b8103a",
  lightBase: 0.22,
  lightPulse: 1.2,
  beats: 6,
  waves: 2,
  breathe: 1,
  // flesh
  flesh: "#7a2a22",
  fleshB: "#2e1020",
  sss: "#ff3212",
  sssK: 0.35,
  thinDepth: 0.07,
  rough: 0.16,
  specK: 1.0,
  reflK: 1.0,
  aoK: 0.9,
  wrinkle: 0.028,
  strung: 1, // how much of the strands' grain the flesh takes (0: wrinkled every way, as it was)
  fibres: 4, // of the noise to a metre across a strand: eight times that many fibres
  fibreLong: 0.07, // and along it, as a share of that
  fibreDeep: 0.5,
  cordDeep: 0.9,
  sinew: "#d9a48c",
  sinewK: 0.85,
  sheen: 0.5,
  sheenTight: 24,
  // skins
  skinTh: 0.016,
  skinTint: "#f5a05e",
  skinDense: 1.5,
  skinGlow: 0.7,
  winGlow: 1.6,
  skinClear: 0.55,
  skinSpec: 1.2,
  veinK: 2.6,
  grubs: 1, // what lives in the sacs: moving (march.wgsl, fn grubOf), or with 0 the still one in the bake
  grubDark: 1, // (how dark its shadow on the skin)
  grubSoft: 0.07, // (how fast that shadow softens with the way from it to the skin)
  cellsIn: 36,
  cellBend: 0.07,
  // air and water
  fog: 0.024,
  fogRed: 0.6,
  glow: 0.2,
  mist: 0.2,
  mistH: 0.45,
  inner: 0.9,
  innerGlow: 0.25,
  motes: 24000, // specks adrift in the air, lit by the place they are in (motes.wgsl); how many in a length of the tunnel
  moteGain: 450,
  moteDim: 0.05, // (how much they show by light that comes from nowhere in particular)
  moteSize: 0.0016,
  moteDrift: 0.3,
  moteBlur: 0.006,
  drips: 30, // beads that fall from the roof into the water and leave rings (drips.wgsl); how many places on the roof, with one under every hanging sac
  dripGain: 60,
  dripSize: 0.008,
  dripWave: 0.35, // (how steep the rings)
  dripG: 7, // (how fast they fall, m/s2: a little slower than they would)
  water: 1,
  ripple: 0.07,
  murk: 1.6,
  // the picture
  exposure: 1.7,
  bloom: 0.45,
  bloomThr: 0.9,
  grain: 0.035,
  vignette: 0.5,
  fov: 64,
  stepK: 0.8,
  hazeStep: 2, // the strides through open air up to the hull, against the march's own (1: as the march took them)
  lean: 1, // the shading: 0 as it was, 1 the same picture for fewer lookups, 2 fewer still and smoother, 3 the relief's slope from the noise's own slopes (march.wgsl, reliefSlope: no faster than 1, see the README)
  late: 2, // the flesh a ray ends on shaded after its march and not inside the loop: the eye's rays (1), the water's too (2)
  aoLooks: 2, // how shut in: two looks along the normal (6 and 45 cm off), or the four they stand for (4; 51 to 56 dB apart); 5: the four in the loop they were in, to time against
  aoFar: 1, // how shut in a place is: the looks 30 and 65 cm off it read from a small copy of the distances (2: the one 12 cm off too; 0: all from the full volume)
  sightOne: 2, // one look first for which lights there are to try, the eight cells read only where one shows (1) and not all eight see it (2); 0: the eight for every pixel
  sight: 1, // wet highlights hidden by what the light's bake found each cell can see (0: a march to the light for every pixel)
  wetHalf: 1, // the water's mirror and what is under it drawn first, at half the size (march.wgsl, fsWater); 0: in the picture, a pixel at a time
  wetDown: 2, // how many times smaller each way the water's own picture is
  wetPlain: 0, // what the water mirrors shaded without the lean of its relief: a little less to do, and the small glints in the water go
  strip: 0, // parts of the flesh's shading left out, to time them (march.wgsl, fn off)
  skinLeap: 2, // a skin crossed in one stride, by the angle it is met at (0: felt through a centimetre at a time; 1: the skin only, not the little way clear of it)
  hazeVol: 1, // the haze up to the hull from a small volume in the view, made once a frame (0: strides along every ray)
  hull: 1, // 0: no hull, every ray marched from the eye
  res: 1,
  // ---- the lab: what is new on this page (0: as the kept page has it)
  folds: num("folds", 1), // the bare wall in folds, soft cushions with creases between (0: wrinkled every way, as it was)
  foldSize: 0.12, // (how wide a fold, m)
  foldWay: num("foldWay", 0), // (0: rings round the tunnel, 1: folds that run its length)
  foldBend: 0.4, // (how much they wander)
  veinRelief: num("veinRelief", 0.006), // how high the veins stand from a skin, m
  webs: num("webs", 60), // skins in the forks of the tendons: how many (changing it builds the place again)
  webGlow: 0.7, // (how much of the light behind a web comes through it)
  webDense: 1.7, // (how much thicker a skin than a sac's)
  splash: num("splash", 1), // beads thrown up where a drop lands: how bright against the drop
  wet: num("wet", 1), // drops as beads of liquid (dull, a point of light in the head, a jet and a lip where they land), not as sparks: 0 as they were
  pulseGlow: num("pulseGlow", 1.0), // the knot of light that runs down every strand with the wave
  pulseBulge: num("pulseBulge", 0.7), // and how much it swells the strand as it goes (1: as far as the hull allows)
  pulseLen: 6, // (metres of strand from one knot to the next)
  pulseSharp: 14, // (how short the knot)
};
type LookKey = keyof typeof look;
const ranges: Partial<Record<LookKey, [number, number, number?]>> = {
  seed: [1, 99, 1],
  windows: [0, 40, 1],
  tendons: [0, 60, 1],
  hangers: [0, 30, 1],
  clusters: [0, 12, 1],
  winLight: [0, 30, 0.1],
  podLight: [0, 6, 0.01],
  spread: [0.9, 0.998, 0.001],
  bounce: [0, 3, 0.01],
  ambient: [0, 0.05, 0.0005],
  lightBase: [0, 2, 0.01],
  lightPulse: [0, 4, 0.01],
  beats: [0, 12, 1],
  waves: [-4, 4, 1],
  breathe: [0, 3, 0.01],
  sssK: [0, 5, 0.01],
  thinDepth: [0.03, 0.4, 0.005],
  rough: [0.03, 0.6, 0.005],
  specK: [0, 8, 0.01],
  reflK: [0, 4, 0.01],
  aoK: [0, 3, 0.01],
  wrinkle: [0, 0.08, 0.001],
  strung: [0, 1, 0.01],
  fibres: [1, 12, 0.1],
  fibreLong: [0.01, 0.5, 0.005],
  fibreDeep: [0, 1.5, 0.01],
  cordDeep: [0, 2, 0.01],
  sinewK: [0, 1, 0.01],
  sheen: [0, 3, 0.01],
  sheenTight: [2, 120, 1],
  skinTh: [0.004, 0.05, 0.001],
  skinDense: [0, 4, 0.01],
  skinGlow: [0, 5, 0.01],
  winGlow: [0, 5, 0.01],
  skinClear: [0, 1, 0.01],
  skinSpec: [0, 4, 0.01],
  veinK: [0, 8, 0.01],
  grubs: [0, 1, 1],
  grubDark: [0, 1, 0.01],
  grubSoft: [0.02, 1.5, 0.01],
  cellsIn: [8, 120, 1],
  cellBend: [0, 0.3, 0.005],
  fog: [0, 0.15, 0.001],
  fogRed: [0, 1, 0.01],
  glow: [0, 2, 0.01],
  mist: [0, 1, 0.005],
  mistH: [0.05, 2, 0.01],
  inner: [0, 4, 0.01],
  innerGlow: [0, 3, 0.01],
  motes: [0, 200000, 1000],
  moteGain: [0, 3000, 1],
  moteDim: [0, 1, 0.01],
  moteSize: [0.0004, 0.01, 0.0001],
  moteDrift: [0, 1.5, 0.01],
  moteBlur: [0, 0.03, 0.0005],
  drips: [0, 120, 1],
  dripGain: [0, 600, 1],
  dripSize: [0.002, 0.03, 0.0005],
  dripWave: [0, 2, 0.01],
  dripG: [1, 12, 0.1],
  water: [0, 1, 1],
  ripple: [0, 1, 0.005],
  murk: [0, 6, 0.01],
  exposure: [0.1, 6, 0.01],
  bloom: [0, 3, 0.01],
  bloomThr: [0, 4, 0.01],
  grain: [0, 0.2, 0.001],
  vignette: [0, 1.5, 0.01],
  fov: [30, 100, 1],
  stepK: [0.4, 1, 0.01],
  hazeStep: [0.5, 4, 0.05],
  hull: [0, 2, 1],
  hazeVol: [0, 1, 1],
  skinLeap: [0, 2, 1],
  strip: [0, 2047, 1],
  wetDown: [2, 4, 1],
  wetPlain: [0, 1, 1],
  wetHalf: [0, 13, 1],
  sight: [0, 1, 1],
  sightOne: [0, 4, 1],
  aoFar: [0, 3, 1],
  aoLooks: [2, 5, 1],
  late: [0, 2, 1],
  lean: [0, 2, 1], // (3, the slope from the noise's own slopes, knows nothing of the folds or the pulse)
  res: [0.25, 2, 0.05],
  folds: [0, 1, 1],
  foldSize: [0.02, 0.3, 0.005],
  foldWay: [0, 1, 1],
  foldBend: [0, 1.5, 0.01],
  veinRelief: [0, 0.03, 0.0005],
  webs: [0, 200, 1],
  webGlow: [0, 3, 0.01],
  webDense: [0.3, 6, 0.01],
  splash: [0, 4, 0.01],
  wet: [0, 1, 0.01],
  pulseGlow: [0, 6, 0.01],
  pulseBulge: [0, 1, 0.01],
  pulseLen: [1, 20, 0.1],
  pulseSharp: [1, 40, 0.5],
};
const STRUCTURE: LookKey[] = ["seed", "windows", "tendons", "hangers", "clusters", "waves", "grubs", "drips", "webs"];
const RELIGHT: LookKey[] = ["winLight", "podLight", "spread"];
const keys = Object.keys(look) as LookKey[];

const lookStruct = () => {
  const fields: string[] = [],
    colours: string[] = [];
  for (const k of keys) {
    if (typeof look[k] === "string") {
      fields.push(`${k}_r: f32, ${k}_g: f32, ${k}_b: f32`);
      colours.push(`fn C_${k}() -> vec3f { return vec3f(U.${k}_r, U.${k}_g, U.${k}_b); }`);
    } else fields.push(`${k}: f32`);
  }
  return `struct Look { ${fields.join(", ")} }\n@group(0) @binding(1) var<uniform> U: Look;\n${colours.join("\n")}\n`;
};
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
let sightFits = true; // (a bit a light, 128 of them: with more lights than that, the old way)
const packLook = () => {
  const out: number[] = [];
  for (const k of keys) {
    const v = look[k];
    if (typeof v === "string") {
      const n = parseInt(v.slice(1), 16);
      out.push(linear(((n >> 16) & 255) / 255), linear(((n >> 8) & 255) / 255), linear((n & 255) / 255));
    } else out.push(k === "sight" && !sightFits ? 0 : v);
  }
  while (out.length % 4) out.push(0);
  return new Float32Array(out);
};
/** the part of a shader file meant for one use: `#ifdef NAME` … `#endif` kept for that name, dropped for others */
const part = (code: string, name: string) => {
  let on = true;
  return code
    .split("\n")
    .map((line) => {
      const m = line.match(/^#ifdef (\w+)/);
      if (m) return ((on = m[1] === name), "");
      if (line.startsWith("#endif")) return ((on = true), "");
      return on ? line : "";
    })
    .join("\n");
};

// smooth noise that repeats, four kinds in the four channels: r a few sizes together, g, b and a one size each
function noiseVolume(N = 64) {
  const hash = (x: number, y: number, z: number, s: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 1911520717);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const one = (x: number, y: number, z: number, n: number, s: number) => {
    const fx = x * n,
      fy = y * n,
      fz = z * n,
      ix = Math.floor(fx),
      iy = Math.floor(fy),
      iz = Math.floor(fz);
    const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const u = q(fx - ix),
      v = q(fy - iy),
      w = q(fz - iz);
    const at = (a: number, b: number, c: number) => hash((ix + a) % n, (iy + b) % n, (iz + c) % n, s);
    const lo = (at(0, 0, 0) * (1 - u) + at(1, 0, 0) * u) * (1 - v) + (at(0, 1, 0) * (1 - u) + at(1, 1, 0) * u) * v;
    const hi = (at(0, 0, 1) * (1 - u) + at(1, 0, 1) * u) * (1 - v) + (at(0, 1, 1) * (1 - u) + at(1, 1, 1) * u) * v;
    return lo * (1 - w) + hi * w;
  };
  const data = new Uint8Array(N * N * N * 4);
  for (let k = 0, i = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let x = 0; x < N; x++, i += 4) {
        const a = x / N,
          b = j / N,
          c = k / N;
        data[i] = 255 * (one(a, b, c, 4, 1) * 0.5 + one(a, b, c, 8, 2) * 0.3 + one(a, b, c, 16, 3) * 0.2);
        data[i + 1] = 255 * one(a, b, c, 8, 4);
        data[i + 2] = 255 * one(a, b, c, 8, 5);
        data[i + 3] = 255 * one(a, b, c, 4, 6);
      }
  return data;
}

// The noise's slopes, for the relief's slope without making the relief several times over (march.wgsl,
// reliefSlope): for each of its first three kinds, how fast it changes each way (for a whole turn of the noise),
// with coarser copies of the whole (each cell the mean of eight), down to one cell. In 8 bits, as parts of the
// steepest (scale): the noise is 8 bits itself, so its slopes come in no more steps than that; and as 16 bit
// floats they cost twice as much to read as the looks to each side they were to save.
function slopeVolumes(noise: Uint8Array, N = 64) {
  return [0, 1, 2].map((ch) => {
    let n = N,
      level = new Float32Array(N * N * N * 4),
      scale = 0;
    const at = (x: number, y: number, z: number) => noise[((((z + N) % N) * N + ((y + N) % N)) * N + ((x + N) % N)) * 4 + ch] / 255;
    for (let z = 0, o = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++, o += 4) {
          level[o] = (at(x + 1, y, z) - at(x - 1, y, z)) * (N / 2);
          level[o + 1] = (at(x, y + 1, z) - at(x, y - 1, z)) * (N / 2);
          level[o + 2] = (at(x, y, z + 1) - at(x, y, z - 1)) * (N / 2);
          scale = Math.max(scale, Math.abs(level[o]), Math.abs(level[o + 1]), Math.abs(level[o + 2]));
        }
    const levels: Int8Array[] = [];
    for (;;) {
      levels.push(Int8Array.from(level, (v) => Math.round((v / scale) * 127)));
      if (n === 1) break;
      const m = n / 2,
        next = new Float32Array(m * m * m * 4);
      for (let z = 0, o = 0; z < m; z++)
        for (let y = 0; y < m; y++)
          for (let x = 0; x < m; x++, o += 4)
            for (let c = 0; c < 3; c++) {
              let sum = 0;
              for (let k = 0; k < 8; k++) sum += level[(((2 * z + (k >> 2)) * n + 2 * y + ((k >> 1) & 1)) * n + 2 * x + (k & 1)) * 4 + c];
              next[o + c] = sum / 8;
            }
      level = next;
      n = m;
    }
    return { levels, scale };
  });
}

// cells that repeat: K scattered points a side; r how far to the nearest wall between two cells (1 = 0.6 of a
// cell), g a number of the cell's own
function cellVolume(N = 64, K = 4) {
  let s = 12345;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pts = new Float32Array(K * K * K * 4);
  for (let k = 0, i = 0; k < K; k++) for (let j = 0; j < K; j++) for (let x = 0; x < K; x++, i += 4) pts.set([x + rnd(), j + rnd(), k + rnd(), rnd()], i);
  const n = pts.length / 4,
    data = new Uint8Array(N * N * N * 4),
    near = (d: number) => d - K * Math.round(d / K);
  const rx = new Float32Array(n),
    ry = new Float32Array(n),
    rz = new Float32Array(n);
  for (let k = 0, o = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let x = 0; x < N; x++, o += 4) {
        const px = ((x + 0.5) / N) * K,
          py = ((j + 0.5) / N) * K,
          pz = ((k + 0.5) / N) * K;
        let best = 1e9,
          m = 0;
        for (let i = 0; i < n; i++) {
          const a = (rx[i] = near(pts[i * 4] - px)),
            b = (ry[i] = near(pts[i * 4 + 1] - py)),
            c = (rz[i] = near(pts[i * 4 + 2] - pz)),
            d = a * a + b * b + c * c;
          if (d < best) ((best = d), (m = i));
        }
        let edge = 1e9;
        for (let i = 0; i < n; i++) {
          if (i === m) continue;
          const a = rx[i] - rx[m],
            b = ry[i] - ry[m],
            c = rz[i] - rz[m],
            l = Math.hypot(a, b, c);
          if (l > 2.4) continue;
          edge = Math.min(edge, (0.5 * ((rx[i] + rx[m]) * a + (ry[i] + ry[m]) * b + (rz[i] + rz[m]) * c)) / l);
        }
        data[o] = Math.min(255, (edge / 0.6) * 255);
        data[o + 1] = pts[m * 4 + 3] * 255;
        data[o + 3] = 255;
      }
  return data;
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  const say = (text: string) => note && (note.textContent = text);
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    say("this needs WebGPU: Chrome, Edge or Safari 26");
    return;
  }
  // (timers on the card itself, where there are any: what a pass costs, whatever else the machine is doing)
  const canTime = adapter.features.has("timestamp-query");
  // (the rings of the drips are a seventeenth picture for the march to read: asked for where the card allows it)
  const canRing = adapter.limits.maxSampledTexturesPerShaderStage >= 17;
  const device = await adapter.requestDevice({ requiredFeatures: canTime ? ["timestamp-query"] : [], requiredLimits: canRing ? { maxSampledTexturesPerShaderStage: 17 } : {} });
  const marchSrc = canRing ? marchCode : marchCode.replace(/^@group\(0\) @binding\(26\).*$/m, "").replace(/^fn ringLean.*$/m, "fn ringLean(uv: vec2f) -> vec2f { return vec2f(0.0); }");
  device.lost.then((info) => {
    console.error(`gpu: device lost (${info.reason || "unknown"}) ${info.message}`);
    document.body.insertAdjacentHTML("beforeend", `<div id="note">the graphics card dropped this page: reload</div>`);
  });
  device.addEventListener("uncapturederror", (e) => console.error("gpu:", (e as GPUUncapturedErrorEvent).error.message));
  // three.js on the same device: it draws what is triangles, and the page's canvas is its to size and set up
  const stage = await makeStage(canvas, device, settings.duration / 1000);
  const context = stage.context;
  const format = navigator.gpu.getPreferredCanvasFormat();

  const shader = (name: string, code: string) => {
    const m = device.createShaderModule({ code, label: name });
    m.getCompilationInfo().then((info) => info.messages.forEach((msg) => console.warn(`${name} ${msg.lineNum}:${msg.linePos} ${msg.message}`)));
    return m;
  };
  const ubo = (size: number) => device.createBuffer({ size: Math.ceil(size / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const store = (data: Float32Array | Uint32Array) => {
    const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>);
    return b;
  };
  const volume = (dims: readonly number[]) =>
    device.createTexture({ size: [...dims], dimension: "3d", format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
  const group = (pipeline: GPUComputePipeline | GPURenderPipeline, entries: [number, GPUBindingResource | GPUBuffer][], index = 0) =>
    device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries: entries.map(([binding, r]) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });

  // ---- the volumes
  const LDIMS = DIMS.map((n) => n / 2);
  const vol = volume(DIMS),
    lit = [0, 1, 2, 3].map(() => volume(LDIMS)),
    seep = [volume(LDIMS), volume(LDIMS)],
    lightNow = stage.lightNow, // (three.js's, for its motes to read too)
    grainTex = volume(LDIMS);
  const NOISE = 64;
  const noise = device.createTexture({ size: [NOISE, NOISE, NOISE], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const noiseData = noiseVolume(NOISE);
  device.queue.writeTexture({ texture: noise }, noiseData, { bytesPerRow: NOISE * 4, rowsPerImage: NOISE }, [NOISE, NOISE, NOISE]);
  const slopeData = slopeVolumes(noiseData, NOISE);
  const slopes = slopeData.map(({ levels }) => {
    const t = device.createTexture({ size: [NOISE, NOISE, NOISE], dimension: "3d", format: "rgba8snorm", mipLevelCount: levels.length, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    levels.forEach((data, mipLevel) => {
      const n = NOISE >> mipLevel;
      device.queue.writeTexture({ texture: t, mipLevel }, data as Int8Array<ArrayBuffer>, { bytesPerRow: n * 4, rowsPerImage: n }, [n, n, n]);
    });
    return t;
  });
  const cellTex = device.createTexture({ size: [NOISE, NOISE, NOISE], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: cellTex }, cellVolume(NOISE), { bytesPerRow: NOISE * 4, rowsPerImage: NOISE }, [NOISE, NOISE, NOISE]);
  const sVol = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "repeat" });
  const sRep = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const sFlat = device.createSampler({ magFilter: "linear", minFilter: "linear" });

  // ---- the place into the volume of distances
  const bakePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("bake", bakeCode), entryPoint: "main" } });
  const bakeU = ubo(96),
    bakeData = new ArrayBuffer(96),
    bf = new Float32Array(bakeData),
    bu = new Uint32Array(bakeData);
  const fibrePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("fibre", fibreCode), entryPoint: "main" } });
  const fibreU = ubo(48),
    fibreData = new ArrayBuffer(48),
    ff = new Float32Array(fibreData),
    fu = new Uint32Array(fibreData);
  const state = {
    hold: -1,
    frame: 0,
    pause: false,
    ready: false,
    busy: true,
    bakeMs: 0,
    lightMs: 0,
    hullMs: 0,
    sightMs: 0,
    tris: 0,
    drawnTris: 0,
    ms: 0,
    dbg: num("dbg", 0),
    bake: num("bake", 2), // how much is written into the shader made for the settings: 1 the switches, 2 the place's own numbers too (0: nothing, the general one)
    general: false, // the shader with every switch in it, when the one made for the settings as they stand would do (to time one against the other)
    stamp: false,
    counts: {} as Record<string, number>,
  };
  const PASSES = ["light", "hull", "march", "post"] as const;
  const stamps = canTime ? device.createQuerySet({ type: "timestamp", count: 8 }) : null,
    stampOut = device.createBuffer({ size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
    stampRead = device.createBuffer({ size: 64, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const stamp = (begin: number, end: number): GPURenderPassTimestampWrites | undefined =>
    stamps && state.stamp ? { querySet: stamps, ...(begin >= 0 ? { beginningOfPassWriteIndex: begin } : {}), ...(end >= 0 ? { endOfPassWriteIndex: end } : {}) } : undefined;
  const stale: (GPUBuffer | null)[] = [];
  let podBuf: GPUBuffer | null = null;
  let dripBuf: GPUBuffer | null = null,
    nDrip = 0;
  let emitBuf: GPUBuffer | null = null,
    nearBuf: GPUBuffer | null = null,
    nEmit = 0;
  const bake = async () => {
    const t0 = performance.now();
    const scene = build(look.seed, { windows: look.windows, tendons: look.tendons, hangers: look.hangers, clusters: look.clusters, waves: look.waves, grubs: look.grubs > 0.5, drips: look.drips, webs: look.webs });
    state.counts = scene.counts;
    const bufs = [scene.spheres, scene.caps, scene.slabStart, scene.slabList, scene.pods, scene.windows].map(store);
    const webBufs = [scene.webs, scene.webLists].map(store);
    emitBuf = store(scene.emitters);
    // (the old ones are still in the picture's hands until it is bound to the new: let go of after that)
    stale.push(podBuf, dripBuf);
    podBuf = store(scene.pods);
    dripBuf = store(scene.drips);
    nDrip = scene.nDrip;
    stage.setDrips(scene.drips, scene.nDrip);
    nearBuf = store(scene.glints);
    nEmit = scene.nEmit;
    bf.set([...BOX_MIN, PERIOD, ...BOX_SIZE, VOX], 0);
    bu.set([...DIMS, 0, scene.nSph, scene.nPod, scene.nWin, SLAB], 8);
    bf.set([K_AIR, K_FLOOR, K_WALL, REACH, look.skinTh], 16);
    const bg = group(bakePipe, [[0, bakeU], ...bufs.map((b, i) => [i + 1, b] as [number, GPUBuffer]), [7, vol.createView()], [8, webBufs[0]], [9, webBufs[1]]]);
    const DEEP = 32;
    for (let z = 0; z < DIMS[2]; z += DEEP) {
      bu[11] = z;
      device.queue.writeBuffer(bakeU, 0, bakeData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(bakePipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(DIMS[0] / 4, DIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      say(`growing ${Math.round((100 * (z + DEEP)) / DIMS[2])}%`);
    }
    // the grain, in the coarser volume
    const grain = [scene.axes, scene.grainStart, scene.grainList].map(store);
    ff.set([...BOX_MIN, PERIOD, ...BOX_SIZE], 0);
    fu.set([SLAB / 2, ...LDIMS, 0], 7);
    const fg = group(fibrePipe, [[0, fibreU], ...grain.map((b, i) => [i + 1, b] as [number, GPUBuffer]), [4, grainTex.createView()]]);
    for (let z = 0; z < LDIMS[2]; z += DEEP) {
      fu[11] = z;
      device.queue.writeBuffer(fibreU, 0, fibreData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(fibrePipe);
      pass.setBindGroup(0, fg);
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
    }
    await device.queue.onSubmittedWorkDone();
    [...bufs, ...webBufs, ...grain].forEach((b) => b.destroy());
    state.bakeMs = performance.now() - t0;
  };

  // ---- the light of it
  const lightU = ubo(64),
    lightData = new ArrayBuffer(64),
    lf = new Float32Array(lightData),
    lu = new Uint32Array(lightData);
  const sightPipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("sight", `const GLINT_FAR = ${GLINT.far.toFixed(2)};\n` + part(lightCode, "SIGHT")), entryPoint: "sight" } });
  const sightTex = device.createTexture({ size: LDIMS, dimension: "3d", format: "rgba32uint", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  /** which lights each cell sees: it goes with the place, not with how bright the lights are */
  const widePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("wide", part(lightCode, "WIDE")), entryPoint: "wide" } });
  const sightWideTex = device.createTexture({ size: LDIMS, dimension: "3d", format: "rgba32uint", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const sightAllTex = device.createTexture({ size: LDIMS, dimension: "3d", format: "rgba32uint", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const smallPipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("small", part(lightCode, "SMALL")), entryPoint: "small" } });
  const FAR_DIMS = DIMS.map((n) => n / 4);
  const farTex = volume(FAR_DIMS);
  const see = async () => {
    const t0 = performance.now();
    say("what sees what");
    sightFits = nEmit <= 128;
    lf.set([...BOX_MIN, PERIOD, ...BOX_SIZE], 0);
    lu.set([nEmit, ...LDIMS, 0], 7);
    const bg = group(sightPipe, [
      [0, lightU],
      [1, vol.createView()],
      [2, sVol],
      [3, emitBuf!],
      [4, sightTex.createView()],
    ]);
    const DEEP = 16;
    for (let z = 0; z < LDIMS[2]; z += DEEP) {
      lu[11] = z;
      device.queue.writeBuffer(lightU, 0, lightData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(sightPipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    {
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(smallPipe);
      pass.setBindGroup(
        0,
        group(smallPipe, [
          [1, vol.createView()],
          [2, sVol],
          [4, farTex.createView()],
        ]),
      );
      pass.dispatchWorkgroups(FAR_DIMS[0] / 4, FAR_DIMS[1] / 4, FAR_DIMS[2] / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
    }
    {
      lu[11] = 0;
      device.queue.writeBuffer(lightU, 0, lightData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(widePipe);
      pass.setBindGroup(
        0,
        group(widePipe, [
          [0, lightU],
          [3, sightTex.createView()],
          [4, sightWideTex.createView()],
          [5, sightAllTex.createView()],
        ]),
      );
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, LDIMS[2] / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    state.sightMs = performance.now() - t0;
  };
  const [gatherPipe, spreadPipe, mixPipe] = await Promise.all(
    (["GATHER", "SPREAD", "MIX"] as const).map((name) =>
      device.createComputePipelineAsync({ layout: "auto", compute: { module: shader(name.toLowerCase(), part(lightCode, name)), entryPoint: { GATHER: "gather", SPREAD: "spread", MIX: "blend" }[name] } }),
    ),
  );
  const litViews = lit.map((t) => t.createView());
  const ins = litViews.map((v, i) => [3 + i, v] as [number, GPUTextureView]);
  const spreadBG = [0, 1].map((k) => group(spreadPipe, [[0, lightU], [1, vol.createView()], [2, sVol], ...ins, [7, seep[k].createView()], [8, seep[1 - k].createView()]]));
  const mixU = ubo(32);
  const mixBG = [group(mixPipe, [[0, lightU], ...ins, [7, seep[0].createView()], [8, lightNow.createView()]]), group(mixPipe, [[0, mixU]], 1)];
  const relight = async () => {
    const t0 = performance.now();
    lf.set([...BOX_MIN, PERIOD, ...BOX_SIZE], 0);
    lu.set([nEmit, ...LDIMS, 0], 7);
    lf.set([look.winLight, look.podLight, look.spread, 1 - look.spread], 12);
    const bg = group(gatherPipe, [[0, lightU], [1, vol.createView()], [2, sVol], [3, emitBuf!], ...litViews.map((v, i) => [4 + i, v] as [number, GPUTextureView])]);
    const DEEP = 16;
    for (let z = 0; z < LDIMS[2]; z += DEEP) {
      lu[11] = z;
      device.queue.writeBuffer(lightU, 0, lightData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(gatherPipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      say(`lighting ${Math.round((100 * (z + DEEP)) / LDIMS[2])}%`);
    }
    for (let round = 0; round < 12; round++) {
      const enc = device.createCommandEncoder();
      for (let k = 0; k < 8; k++) {
        const pass = enc.beginComputePass();
        pass.setPipeline(spreadPipe);
        pass.setBindGroup(0, spreadBG[k % 2]);
        pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, LDIMS[2] / 4);
        pass.end();
      }
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    state.lightMs = performance.now() - t0;
  };

  // ---- the hull: triangles round everything, drawn only for how far off they are (shell.ts)
  let hullMade = false;
  const AIR = DIMS.map((n) => n / 2);
  const air = new Float32Array(AIR[0] * AIR[1] * AIR[2]);
  const inAir = (x: number, y: number, z: number) => {
    const i = Math.floor((x - BOX_MIN[0]) / (2 * VOX)),
      j = Math.floor((y - BOX_MIN[1]) / (2 * VOX)),
      k = ((Math.floor(z / (2 * VOX)) % AIR[2]) + AIR[2]) % AIR[2];
    return i >= 0 && j >= 0 && i < AIR[0] && j < AIR[1] && air[i + AIR[0] * (j + AIR[1] * k)] > 0.1;
  };
  const mesh = async () => {
    const t0 = performance.now();
    say("a hull round it");
    const F = await hullField(device, vol, { breathe: look.breathe, wrinkle: look.wrinkle, skinTh: look.skinTh });
    const { positions, indices, slices } = surfaceNets(F);
    stage.setHull(positions, indices, slices);
    hullMade = true;
    // (and how far the hull is from any place, kept coarse, every second cell and the least of its eight: the
    // eye, let go, is not let into the flesh)
    for (let z = 0; z < AIR[2]; z++)
      for (let y = 0; y < AIR[1]; y++)
        for (let x = 0; x < AIR[0]; x++) {
          let least = 1e9;
          for (let c = 0; c < 8; c++) least = Math.min(least, F[2 * x + (c & 1) + DIMS[0] * (2 * y + ((c >> 1) & 1) + DIMS[1] * (2 * z + (c >> 2)))]);
          air[x + AIR[0] * (y + AIR[1] * z)] = least;
        }
    state.tris = indices.length / 3;
    state.hullMs = performance.now() - t0;
  };

  // ---- the picture
  const marchModule = shader("march", `const COUNT = ${query.has("count")};\nconst SLOPES = vec3f(${slopeData.map((d) => d.scale.toFixed(5)).join(", ")});\n` + lookStruct() + marchSrc);
  const hazePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: marchModule, entryPoint: "hazes" } });
  const HAZE = { block: 8, slices: 73 };
  let hazeTex: GPUTexture | null = null,
    hazeBG: GPUBindGroup;
  const marchPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: marchModule, entryPoint: "vs" },
    fragment: { module: marchModule, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
  });
  const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
  // the drips: their rings into a map of the water from above (the drops themselves are three.js's, stage.ts)
  const dripsModule = shader("drips", `const LOOP_S = ${(settings.duration / 1000).toFixed(1)};\n` + lookStruct() + dripsCode);
  const RING_MAP = [1024, 2048];
  const ringTex = device.createTexture({ size: RING_MAP, format: "rg16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const ringPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: dripsModule, entryPoint: "vsRing" },
    fragment: { module: dripsModule, entryPoint: "fsRing", targets: [{ format: "rg16float", blend: { color: add, alpha: add } }] },
    primitive: { topology: "triangle-strip" },
  });
  let ringBG: GPUBindGroup;
  const waterPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: marchModule, entryPoint: "vs" },
    fragment: { module: marchModule, entryPoint: "fsWater", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] },
  });
  // The same shader again with what does not change from pixel to pixel written into it: the debug code and
  // the timing switches as they are set, the settings that choose a way (MODES) as the numbers they are now,
  // and the place's own numbers. To the compiler those were live branches and unknowns in the hottest code;
  // as constants, the ways not taken are gone and the sums with known numbers are done. A fifth of the frame.
  // The one above is drawn until this is built (a second or so after such a setting is moved), and with
  // state.general, to time one against the other; the ones built are kept, so going back to one costs nothing.
  // (Every setting written in, colours and strengths too, was slower than the switches alone: not done.)
  const TMAX = 70; // metres a ray goes at most
  const MODES: LookKey[] = ["lean", "sight", "sightOne", "aoLooks", "aoFar", "wetHalf", "wetPlain", "hull", "hazeVol", "skinLeap", "water", "strip", "late", "grubs", "drips", "folds", "foldWay"];
  const modeNow = (k: LookKey) => (k === "sight" && !sightFits ? 0 : (look[k] as number));
  const fastKey = () => [state.bake, state.dbg, ...MODES.map(modeNow)].join(",");
  const fastOk = () => !state.general && state.bake > 0.5;
  type Fast = { march: GPURenderPipeline; water: GPURenderPipeline; marchBG?: GPUBindGroup; waterBG?: GPUBindGroup; bound: number };
  const fastMade = new Map<string, Fast>(),
    fastBusy = new Set<string>();
  let bound = 0, // (counts up whenever what the shaders read is made again, so each knows its bind groups are stale)
    forWater: [number, GPUBindingResource | GPUBuffer][] = [],
    forMarch: [number, GPUBindingResource | GPUBuffer][] = [];
  const buildFast = async () => {
    const key = fastKey();
    if (fastBusy.has(key) || fastMade.has(key)) return;
    fastBusy.add(key);
    const dbg = state.dbg,
      strip = look.strip;
    let code = marchSrc
      .replace(/F\.e1 == ([\d.]+)/g, (_, n) => String(dbg === +n))
      .replace(/F\.e1 != ([\d.]+)/g, (_, n) => String(dbg !== +n))
      .replace(/\boff\((\d+)u\)/g, (_, n) => String((strip & +n) !== 0));
    // (the water's own timing modes are set in its pass alone, so they are written in only when none is on)
    if (look.wetHalf <= 1) code = code.replace(/wetMode (==|>=) [\d.]+/g, "false").replace(/wetMode != [\d.]+/g, "true");
    for (const k of MODES) code = code.replace(new RegExp(`\\bU\\.${k}\\b`, "g"), `(${modeNow(k).toFixed(2)})`);
    const lit = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : Math.fround(v).toPrecision(9));
    const vec = (v: readonly number[]) => `vec3f(${v.map(lit).join(", ")})`;
    if (state.bake > 1.5)
      code = code
        .replace(/\bF\.boxMin\b/g, vec(BOX_MIN))
        .replace(/\bF\.boxSize\b/g, vec(BOX_SIZE))
        .replace(/\bF\.period\b/g, lit(PERIOD))
        .replace(/\bF\.tmax\b/g, lit(TMAX));
    const module = shader("march, as set", `const COUNT = ${query.has("count")};\nconst SLOPES = vec3f(${slopeData.map((d) => d.scale.toFixed(5)).join(", ")});\n` + lookStruct() + code);
    const [march, water] = await Promise.all([
      device.createRenderPipelineAsync({ layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format: "rgba16float" }] } }),
      device.createRenderPipelineAsync({ layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fsWater", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] } }),
    ]);
    fastBusy.delete(key);
    fastMade.set(key, { march, water, bound: -1 });
    if (fastMade.size > 32) fastMade.delete(fastMade.keys().next().value!);
  };
  const fastNow = () => {
    const f = fastOk() ? fastMade.get(fastKey()) : undefined;
    if (f && f.bound !== bound) ((f.waterBG = group(f.water, forWater)), (f.marchBG = group(f.march, forMarch)), (f.bound = bound));
    return f;
  };
  let wetTex: GPUTexture[] = [],
    waterBG: GPUBindGroup,
    mirrorTex: GPUTexture[] = [];
  const frameU = ubo(144),
    frameData = new Float32Array(36);
  const lookU = ubo(keys.length * 16);
  let marchBG: GPUBindGroup;
  let startTex: GPUTexture | null = null;
  const bindMarch = () => {
    const all: [number, GPUBindingResource | GPUBuffer][] = [
      [0, frameU],
      [1, lookU],
      [2, vol.createView()],
      [3, lightNow.createView()],
      [4, noise.createView()],
      [5, sVol],
      [6, sRep],
      [7, cellTex.createView()],
      [8, emitBuf!],
      [9, nearBuf!],
      [10, grainTex.createView()],
      [11, startTex!.createView()],
      [15, sightTex.createView()],
      [22, sightWideTex.createView()],
      [23, sightAllTex.createView()],
      [24, farTex.createView()],
      [25, podBuf!],
      ...(canRing ? [[26, ringTex.createView()] as [number, GPUTextureView]] : []),
      ...slopes.map((t, i) => [16 + i, t.createView()] as [number, GPUTextureView]),
    ];
    // (the water's own picture reads neither the haze volume nor itself)
    forWater = [...all, [21, mirrorTex[0].createView()]];
    forMarch = [...all, [13, hazeTex!.createView()], [14, sFlat], [19, wetTex[0].createView()], [20, wetTex[1].createView()]];
    waterBG = group(waterPipe, forWater);
    marchBG = group(marchPipe, forMarch);
    ringBG = group(ringPipe, [
      [0, frameU],
      [1, lookU],
      [4, dripBuf!],
    ]);
    bound++;
  };

  const postModule = shader("post", part(postCode, "FINAL"));
  const postPipe = (entry: string, to: GPUTextureFormat, add = false) =>
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: postModule, entryPoint: "vs" },
      fragment: { module: postModule, entryPoint: entry, targets: [{ format: to, blend: add ? { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } } : undefined }] },
    });
  const [downPipe, upPipe, lastPipe] = await Promise.all([postPipe("down", "rgba16float"), postPipe("up", "rgba16float", true), postPipe("last", format)]);
  const LEVELS = 6;
  type Step = { pipe: GPURenderPipeline; u: GPUBuffer; bg: GPUBindGroup; to: GPUTextureView | null; size: number[]; texel: number[]; first: number };
  let hdr: GPUTexture | null = null,
    glow: GPUTexture[] = [],
    steps: Step[] = [],
    drawn = [1, 1];
  const fit = (w: number, h: number) => {
    const [cw, ch] = stage.setSize(w, h, pixelRatio);
    // (the march is the cost: never more than about 1.1 million rays, unless asked)
    const scale = look.res * Math.min(1, Math.sqrt(num("rays", 1.1e6) / (cw * ch)));
    drawn = [Math.max(8, Math.round(cw * scale)), Math.max(8, Math.round(ch * scale))];
    glow.forEach((t) => t.destroy());
    steps.forEach((s) => s.u.destroy());
    const target = (size: number[]) => device.createTexture({ size, format: "rgba16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
    wetTex.forEach((t) => t.destroy());
    const small = drawn.map((n) => Math.ceil(n / look.wetDown));
    wetTex = [0, 1].map(() => target(small));
    // (the picture, the hull's and the hull's in the water are three.js's render targets: the card's textures behind them)
    const shared = stage.targets(drawn, small);
    hdr = shared.hdr;
    startTex = shared.start;
    mirrorTex = [shared.mirror];
    hazeTex?.destroy();
    hazeTex = device.createTexture({
      size: [Math.ceil(drawn[0] / HAZE.block), Math.ceil(drawn[1] / HAZE.block), HAZE.slices],
      dimension: "3d",
      format: "rgba16float",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    hazeBG = group(hazePipe, [
      [0, frameU],
      [1, lookU],
      [2, vol.createView()],
      [3, lightNow.createView()],
      [4, noise.createView()],
      [5, sVol],
      [6, sRep],
      [12, hazeTex.createView()],
    ]);
    if (emitBuf) bindMarch();
    glow = Array.from({ length: LEVELS }, (_, i) => target([Math.max(1, drawn[0] >> (i + 1)), Math.max(1, drawn[1] >> (i + 1))]));
    const size = (t: GPUTexture) => [t.width, t.height];
    const step = (pipe: GPURenderPipeline, from: GPUTexture, to: GPUTexture | null, first = 0, extra: [number, GPUBindingResource][] = []): Step => {
      const u = ubo(48);
      return { pipe, u, bg: group(pipe, [[0, u], [1, from.createView()], [2, sFlat], ...extra]), to: to ? to.createView() : null, size: to ? size(to) : [cw, ch], texel: size(from).map((n) => 1 / n), first };
    };
    steps = [];
    for (let i = 0; i < LEVELS; i++) steps.push(step(downPipe, i ? glow[i - 1] : hdr, glow[i], i ? 0 : 1));
    for (let i = LEVELS - 1; i > 0; i--) steps.push(step(upPipe, glow[i], glow[i - 1]));
    steps.push(step(lastPipe, hdr, null, 0, [[3, glow[0].createView()]]));
  };

  const refresh = () => device.queue.writeBuffer(lookU, 0, packLook());
  let again = 0;
  const rebuild = (what: "all" | "light") => {
    state.busy = true;
    clearTimeout(again);
    again = window.setTimeout(async () => {
      if (what === "all") (await bake(), await mesh(), await see(), refresh(), bindMarch(), stale.splice(0).forEach((b) => b?.destroy()));
      await relight();
      state.busy = false;
    }, 200);
  };

  // (the hull is taken outside the furthest the flesh can swell and wrinkle: more of either, and it is made again)
  let hullAgain = 0;
  const rehull = () => (clearTimeout(hullAgain), (hullAgain = window.setTimeout(() => !state.busy && mesh(), 400)));
  const gui = new GUI({ title: "hive, the lab" });
  // The controls in folders, as the list above is written; but what is given up for speed is in one of its
  // own, open, wherever it is in the list, and what is quicker for the same picture in another
  const SECTIONS: Partial<Record<LookKey, string>> = { seed: "place", winLight: "light", flesh: "flesh", skinTh: "skins", fog: "air and water", exposure: "picture" };
  const APART: [string, LookKey[]][] = [
    ["quality", ["res", "stepK", "hazeStep", "hazeVol", "lean", "wetHalf", "wetDown", "wetPlain", "aoFar", "aoLooks"]],
    ["shortcuts (same picture)", ["hull", "sight", "sightOne", "skinLeap", "late"]],
    ["timing", ["strip"]],
    ["the lab: new here", ["folds", "foldSize", "foldWay", "foldBend", "veinRelief", "webs", "webGlow", "webDense", "splash", "wet", "pulseGlow", "pulseBulge", "pulseLen", "pulseSharp"]],
  ];
  const folders = new Map<string, GUI>();
  const folder = (name: string) => folders.get(name) ?? (folders.set(name, gui.addFolder(name).close()), folders.get(name)!);
  let section = "place";
  for (const k of keys) {
    section = SECTIONS[k] ?? section;
    const changed = () => (
      STRUCTURE.includes(k) || k === "skinTh" ? rebuild("all") : RELIGHT.includes(k) ? rebuild("light") : k === "res" || k === "wetDown" ? fit(width, height) : k === "breathe" || k === "wrinkle" ? rehull() : 0,
      refresh()
    );
    const to = folder(APART.find(([, ks]) => ks.includes(k))?.[0] ?? section);
    if (typeof look[k] === "string") to.addColor(look, k).onChange(changed);
    else if (ranges[k]) to.add(look as unknown as Record<string, number>, k, ...(ranges[k] as [number, number, number])).onChange(changed);
  }
  // (the three apart come last, and the first of them is the one to have open)
  for (const [name] of APART) gui.domElement.querySelector(".children")!.append(folder(name).domElement);
  folder("quality").open();
  // (the lab's own folder first and open; and one tick for all of it: off is the page as it was)
  const LAB = APART[APART.length - 1],
    labKeys = ["folds", "veinRelief", "webs", "splash", "wet", "pulseGlow", "pulseBulge"] as const,
    labWas = Object.fromEntries(labKeys.map((k) => [k, look[k] || { folds: 1, veinRelief: 0.006, webs: 60, splash: 1, wet: 1, pulseGlow: 1.0, pulseBulge: 0.7 }[k]])),
    lab = { on: labKeys.some((k) => look[k] > 0) };
  const labAll = (on: boolean) => {
    const builtWith = look.webs;
    for (const k of labKeys) {
      if (!on && look[k] > 0) labWas[k] = look[k];
      look[k] = on ? labWas[k] : 0;
    }
    folder(LAB[0]).controllers.forEach((c) => c.updateDisplay());
    if (look.webs !== builtWith) rebuild("all");
    refresh();
  };
  gui.domElement.querySelector(".children")!.prepend(folder(LAB[0]).domElement);
  folder(LAB[0]).open();
  folder(LAB[0]).add(lab, "on").name("all of it (off: as it was)").onChange(labAll);
  // (a look at the triangles alone, before any ray: a debug picture like the others, so it costs nothing unticked)
  const HULL_VIEW = 40;
  const views = { "triangles only": state.dbg === HULL_VIEW };
  folder("timing")
    .add(views, "triangles only")
    .onChange((on: boolean) => ((state.dbg = on ? HULL_VIEW : 0), refresh()));
  // what is shown: the picture; the hull's triangles that the picture starts from, by three.js; or the two side
  // by side. And whose the eye is: the walk's, or the mouse's
  const SHOWS = ["picture", "split", "study"] as const;
  const view = {
    show: (SHOWS as readonly string[]).includes(query.get("view") ?? "") ? (query.get("view") as (typeof SHOWS)[number]) : "picture",
    at: num("at", 0.5),
    wire: num("wire", 0.45),
    clay: query.has("clay"),
    free: query.has("free"),
    gaze: !query.has("clean"), // (a still or a film is of the walk as it is)
    inspector: query.has("inspector"),
  };
  // where the pointer is on the page, -1 to 1 each way (gaze.tx, ty), and where the eye has got to on its way there
  const gaze = { x: 0, y: 0, tx: 0, ty: 0, then: 0 };
  const aim = (e: PointerEvent) => {
    if ((e.target as Element | null)?.closest?.(".lil-gui, #nav, #how")) return;
    const box = canvas.getBoundingClientRect();
    gaze.tx = Math.min(1, Math.max(-1, ((e.clientX - box.left) / box.width) * 2 - 1));
    gaze.ty = Math.min(1, Math.max(-1, ((e.clientY - box.top) / box.height) * 2 - 1));
  };
  const rest = () => (gaze.tx = gaze.ty = 0);
  addEventListener("pointermove", aim);
  document.documentElement.addEventListener("pointerleave", rest);
  let insp: Inspector | null = null;
  // (three.js's own panel of what it draws and how long each takes; fetched only when asked for)
  const inspect = async (on: boolean) => {
    if (on && !insp) {
      insp = new (await import("three/addons/inspector/Inspector.js")).Inspector();
      stage.renderer.inspector = insp;
    }
    if (insp) insp.domElement.style.display = on ? "" : "none";
    gui.domElement.style.right = on ? "140px" : ""; // (its button is in the corner the settings have)
  };
  const seen = gui.addFolder("view (three.js)");
  seen.add(view, "show", SHOWS).name("show");
  seen.add(view, "at", 0, 1, 0.01).name("split at");
  seen.add(view, "wire", 0, 1, 0.01).name("wireframe");
  seen.add(view, "clay").name("clay, not normals");
  seen.add(view, "gaze").name("look about with the pointer");
  seen.add(view, "free").name("free look (drag)");
  seen.add(view, "inspector").name("three.js inspector").onChange(inspect);
  gui.domElement.querySelector(".children")!.prepend(seen.domElement);
  // (side by side, the line between the two goes where the pointer is; unless the pointer is turning the eye)
  const slide = (e: PointerEvent) => {
    if (view.show !== "split" || view.free) return;
    const box = canvas.getBoundingClientRect();
    view.at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    seen.controllers.forEach((c) => c.updateDisplay());
  };
  canvas.addEventListener("pointermove", slide);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();

  fit(width, height);
  refresh();
  await bake();
  await mesh();
  await see();
  refresh();
  bindMarch();
  await relight();
  state.busy = false;
  state.ready = true;
  note?.remove();
  console.log(
    `hive: ${JSON.stringify(state.counts)}, bake ${state.bakeMs.toFixed(0)} ms, hull ${state.hullMs.toFixed(0)} ms (${state.tris} triangles), sight ${state.sightMs.toFixed(0)} ms, light ${state.lightMs.toFixed(0)} ms`,
  );
  Object.assign(window, { __hive: { look, state, view, stage, shared: () => ({ start: startTex, mirror: mirrorTex[0], hdr, vol, light: lightNow, rings: ringTex }), refresh, rebuild, fit: () => fit(width, height), device, quick: () => fastOk() && fastMade.has(fastKey()) } });
  if (view.inspector) inspect(true);

  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: number[]) => a.map((v) => v / Math.hypot(...a));
  const TAU = Math.PI * 2;
  const bump = (x: number) => (0.5 + 0.5 * Math.cos(TAU * x)) ** 2;
  let waiting = false;

  const frame = (t: number) => {
    if (!hdr) return;
    // the eye is three.js's camera. On the walk it is put there: one length of the tunnel a loop, a footfall's
    // rise and sway, a slow look about; let go, the mouse has it (OrbitControls)
    const cam = stage.camera;
    if (!view.free || !stage.controls.enabled) {
      const z = t * PERIOD,
        at = eyeAt(z);
      at[1] += 0.016 * Math.sin(TAU * 34 * t);
      at[0] += 0.012 * Math.sin(TAU * 17 * t);
      const ahead = eyeAt(z + 5);
      cam.position.set(at[0], at[1], at[2]);
      cam.up.set(0, 1, 0);
      cam.lookAt(ahead[0] + 0.9 * Math.sin(TAU * t + 0.6) + 0.4 * Math.sin(2 * TAU * t), 1.85 + 0.4 * Math.sin(2 * TAU * t + 1.0), ahead[2]);
      // and it turns a little toward the pointer, eased, to look about without leaving the walk
      const now = performance.now(),
        ease = 1 - Math.exp(-Math.min(0.1, (now - gaze.then) / 1000) / 0.3),
        on = view.gaze && view.show !== "split" ? 1 : 0;
      gaze.then = now;
      gaze.x += (gaze.tx * on - gaze.x) * ease;
      gaze.y += (gaze.ty * on - gaze.y) * ease;
      stage.turn(-0.38 * gaze.x, -0.22 * gaze.y);
    }
    // (let go from where the walk has it at that moment; taken back, the walk goes on from where it is by then)
    stage.free(view.free);
    if (view.free) stage.roam(inAir);
    cam.fov = look.fov;
    cam.aspect = drawn[0] / drawn[1];
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // (and the march's rays are made from the same camera: where it is, and its three axes)
    const m = cam.matrixWorld.elements;
    const eye = [m[12], m[13], m[14]],
      rt = [m[0], m[1], m[2]],
      up = [m[4], m[5], m[6]],
      fw = [-m[8], -m[9], -m[10]];
    const tanFov = Math.tan((look.fov * Math.PI) / 360);
    frameData.set([
      ...eye,
      t,
      ...fw,
      tanFov,
      ...rt,
      drawn[0] / drawn[1],
      ...up,
      state.frame,
      ...drawn,
      PERIOD,
      look.beats * t,
      ...BOX_MIN,
      (2 * tanFov) / drawn[1],
      ...BOX_SIZE,
      TMAX,
      nEmit,
      GLINT.far,
      state.dbg,
      num("steps", 190),
      ...GLINT.n,
      GLINT.cell,
    ]);
    device.queue.writeBuffer(frameU, 0, frameData);
    const w = [0, 1, 2, 3].map((g) => look.lightBase + look.lightPulse * bump(look.beats * t - g / 4 - 0.06));
    device.queue.writeBuffer(mixU, 0, new Float32Array([...w, look.bounce, look.ambient, 0, 0]));

    const study = view.show === "study";
    const split = view.show === "split";
    insp?.begin();
    if (study) {
      // (only the triangles, by three.js: nothing of the march is drawn)
      stage.drawStudy(view.wire, view.clay, cam.aspect);
      insp?.finish();
      state.frame++;
      return;
    }
    // Three sets of raw passes, with three.js's renders between them: each is sent to the card when it is
    // made, and the card does them in that order
    let enc = device.createCommandEncoder();
    const mix = enc.beginComputePass({ timestampWrites: stamp(0, 1) });
    mix.setPipeline(mixPipe);
    mix.setBindGroup(0, mixBG[0]);
    mix.setBindGroup(1, mixBG[1]);
    mix.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, LDIMS[2] / 4);
    mix.end();
    if (canRing && look.drips >= 1 && look.water > 0.5) {
      // the rings on the water as they are now, for the water's shading to read
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: ringTex.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(ringPipe);
      pass.setBindGroup(0, ringBG);
      pass.draw(4, 3 * nDrip);
      pass.end();
    }
    if (look.hazeVol > 0.5 && look.hull === 1) {
      const hz = enc.beginComputePass();
      hz.setPipeline(hazePipe);
      hz.setBindGroup(0, hazeBG);
      hz.dispatchWorkgroups(Math.ceil(hazeTex!.width / 8), Math.ceil(hazeTex!.height / 8));
      hz.end();
    }
    const draw = (pipe: GPURenderPipeline, bg: GPUBindGroup, to: GPUTextureView, keep = false, timed?: GPURenderPassTimestampWrites) => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: to, loadOp: keep ? "load" : "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }], timestampWrites: timed });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    };
    device.queue.submit([enc.finish()]);
    // the hull first, for where each ray may start; and as the water mirrors it, for the mirrored rays
    const wet = look.wetHalf > 0.5 && look.water > 0.5;
    state.drawnTris = stage.drawHull(look.hull > 0.5 && hullMade, wet && look.hull === 1 && look.wetHalf !== 11 && look.wetHalf !== 13);
    enc = device.createCommandEncoder();
    const quick = fastNow();
    if (!quick && fastOk() && !state.busy) buildFast();
    if (wet) {
      const pass = enc.beginRenderPass({ colorAttachments: wetTex.map((t) => ({ view: t.createView(), loadOp: "clear" as const, storeOp: "store" as const, clearValue: [0, 0, 0, 0] })) });
      pass.setPipeline(quick?.water ?? waterPipe);
      pass.setBindGroup(0, quick?.waterBG ?? waterBG);
      pass.draw(3);
      pass.end();
    }
    draw(quick?.march ?? marchPipe, quick?.marchBG ?? marchBG, hdr.createView(), false, stamp(4, 5));
    device.queue.submit([enc.finish()]);
    // the motes and the drops, over the picture and added to it (not over a picture that is a measurement)
    if (state.dbg === 0)
      stage.drawSprites({
        time: t,
        free: view.free,
        drawn,
        tanFov,
        motes: look.motes,
        moteGain: look.moteGain,
        moteDim: look.moteDim,
        moteSize: look.moteSize,
        moteDrift: look.moteDrift,
        moteBlur: look.moteBlur,
        drips: look.drips >= 1 && nDrip > 0,
        dripGain: look.dripGain,
        dripSize: look.dripSize,
        dripG: look.dripG,
        splash: look.splash,
        wet: look.wet,
        fog: look.fog,
        fogRed: look.fogRed,
        light: look.light,
        deep: look.deep,
      });
    // (side by side: the triangles over the whole page first, and the picture then only on its right half)
    if (split) stage.drawStudy(view.wire, view.clay, cam.aspect, view.at);
    enc = device.createCommandEncoder();
    for (const s of steps) {
      device.queue.writeBuffer(s.u, 0, new Float32Array([...s.size, ...s.texel, look.bloomThr, look.bloom / LEVELS, look.exposure, look.grain, look.vignette, t, s.first, 0]));
      if (s.to || !split) draw(s.pipe, s.bg, s.to ?? context.getCurrentTexture().createView(), s.pipe === upPipe, s === steps[0] ? stamp(6, -1) : s === steps[steps.length - 1] ? stamp(-1, 7) : undefined);
      else {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "load", storeOp: "store" }] });
        const x = Math.round(canvas.width * view.at);
        pass.setScissorRect(x, 0, canvas.width - x, canvas.height);
        pass.setPipeline(s.pipe);
        pass.setBindGroup(0, s.bg);
        pass.draw(3);
        pass.end();
      }
    }
    if (stamps && state.stamp) {
      enc.resolveQuerySet(stamps, 0, 8, stampOut, 0);
      enc.copyBufferToBuffer(stampOut, 0, stampRead, 0, 64);
    }
    device.queue.submit([enc.finish()]);
    insp?.finish();
    state.frame++;
  };
  wrap.render = ({ playhead }) => {
    if (state.pause) return;
    frame(state.hold >= 0 ? state.hold : playhead);
    if (!waiting) {
      waiting = true;
      const t0 = performance.now();
      device.queue.onSubmittedWorkDone().then(() => {
        state.ms = state.ms ? state.ms * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;
        waiting = false;
      });
    }
    stats.update();
  };
  /** what a frame at t costs the card, in ms: drawn one at a time, each waited for (the running figure in
   *  state.ms is only good under 16 ms: over that, frames queue and it reads several times too high) */
  const time = async (t: number, n = 30) => {
    state.pause = true;
    await device.queue.onSubmittedWorkDone();
    frame(t);
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      frame(t);
      await device.queue.onSubmittedWorkDone();
    }
    state.pause = false;
    return (performance.now() - t0) / n;
  };
  /** the same with the frames sent one after another and waited for once: what the card does when it is kept
   *  busy, as it is when the page runs. (One at a time, every frame also pays for the wait, a few ms, and the
   *  card slows its clock when it is given little to do.) */
  const burst = async (t: number, n = 40) => {
    state.pause = true;
    for (let i = 0; i < 8; i++) frame(t);
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) frame(t);
    await device.queue.onSubmittedWorkDone();
    state.pause = false;
    return (performance.now() - t0) / n;
  };
  /** what each pass of a frame at t costs on the card itself, in ms (a middle value of n frames), or null where
   *  the card has no timers */
  const passes = async (t: number, n = 24) => {
    if (!stamps) return null;
    state.pause = true;
    state.stamp = true;
    const got: number[][] = PASSES.map(() => []);
    for (let i = 0; i < n; i++) {
      frame(t);
      await stampRead.mapAsync(GPUMapMode.READ);
      const at = new BigUint64Array(stampRead.getMappedRange());
      PASSES.forEach((_, k) => got[k].push(Number(at[k * 2 + 1] - at[k * 2]) / 1e6));
      stampRead.unmap();
    }
    state.stamp = false;
    state.pause = false;
    const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
    // (the hull's passes are three.js's here, and have no stamps of ours: its Inspector times them)
    return Object.fromEntries(PASSES.map((name, k) => [name, +mid(got[k]).toFixed(2)]).filter(([name]) => name !== "hull"));
  };
  /** the check on the hull (?dbg=4): of the pixels of a frame at t, how many know their hull, and how many
   *  meet something before it (there should be none: those would be holes in the picture) */
  const check = async (t: number) => {
    state.pause = true;
    frame(t);
    const [w, h] = drawn,
      row = Math.ceil((w * 8) / 256) * 256;
    const buf = device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: hdr! }, { buffer: buf, bytesPerRow: row }, [w, h]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const d = new Uint16Array(buf.getMappedRange());
    const sum = [0, 0, 0, 0];
    let bad = 0,
      known = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0, o = (y * row) / 2; x < w; x++, o += 4) {
        if (d[o] > 0x3000) bad++;
        if (d[o + 1] > 0x3000) known++;
        for (let c = 0; c < 4; c++) sum[c] += HALF[d[o + c]] * 64;
      }
    buf.unmap();
    buf.destroy();
    state.pause = false;
    return { pixels: w * h, known, bad, steps: sum.map((v) => +(v / (w * h)).toFixed(3)) };
  };
  Object.assign((window as unknown as { __hive: object }).__hive, { frame, time, burst, check, passes, mesh, seconds: settings.duration / 1000 });
  wrap.resize = ({ width: w, height: h }) => ((width = w), (height = h), fit(w, h));
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    canvas.removeEventListener("pointermove", slide);
    removeEventListener("pointermove", aim);
    document.documentElement.removeEventListener("pointerleave", rest);
    stage.controls.dispose();
    stage.renderer.dispose();
    device.destroy();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 20_000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
