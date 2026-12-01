// A black rock that holds a star (star.html): a porous basalt boulder breaks into fragments that drift apart and turn,
// showing a small sun inside; molten strands stretch and thin between the faces, then it closes, the glow squeezed out to
// seams that cool to black. Exact loop of `loop` seconds. The fragments' motion, the strands and the bound are worked out
// here every frame; star.wgsl bakes the rock once, makes a depth map from the star, and ray marches the picture.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PerspectiveCamera, Vector3 } from "three";
import { makeLut } from "../lut";
import starCode from "./star.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const BDIM = [168, 208]; // as in star.wgsl (x = y)
const SHN = 384;
export const look = {
  loop: 10, // seconds
  phase: -1, // ≥ 0 holds the loop at this phase
  open: 1, // how far the fragments go
  turn: 1, // how much they turn
  gain: 16,
  kmin: 880,
  kmax: 1220,
  heatDepth: 0.42, // how far into a fragment the faces glow
  seamW: 0.006,
  fineW: 0.004,
  star: 1.8, // how bright the star looks
  light: 40, // how much light it gives
  scatter: 0.006,
  strandR: 0.06,
  albedo: 0.03,
  rough: 0.45,
  bump: 1,
  key: 0.25,
  rim: 1,
  halo: 3, // the rock beside a seam catches its glow
  fov: 34,
  exposure: 1,
  bloom: 0.025,
  grain: 0.012,
  vignette: 0.6,
  steps: 72,
  shafts: 14, // samples along a ray
  shaftReach: 4, // how much thicker the haze is away from the star
  dbg: 0,
  prof: 0, // 1 skips the depth map, 2 the picture (for timing)
};
const ranges: Record<string, [number, number, number]> = {
  loop: [3, 30, 0.1], phase: [-1, 1, 0.001], open: [0, 2, 0.01], turn: [0, 3, 0.01], gain: [0.5, 60, 0.1], kmin: [500, 1100, 5], kmax: [1000, 1800, 5], heatDepth: [0.05, 1, 0.01],
  seamW: [0.001, 0.03, 0.0005], fineW: [0.0005, 0.02, 0.0005], star: [1, 300, 0.5], light: [0, 400, 0.5], scatter: [0, 0.3, 0.001], strandR: [0.005, 0.1, 0.001],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], bump: [0, 3, 0.01], key: [0, 2, 0.005], rim: [0, 10, 0.05], halo: [0, 20, 0.1], fov: [10, 80, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005],
  grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], steps: [20, 300, 1], shafts: [1, 64, 1], shaftReach: [0, 20, 0.1], dbg: [0, 1, 1], prof: [0, 3, 1],
};

// ---------------------------------------------------------------------------------------------- the fracture, once
type V = [number, number, number];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
const nrm = (a: V): V => mul(a, 1 / len(a));
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
type M = number[]; // 3x3 row major
const mv = (m: M, v: V): V => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const mt = (m: M): M => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const mm = (a: M, b: M): M => {
  const o: M = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]);
  return o;
};
const axisAngle = (k: V, a: number): M => {
  const [x, y, z] = k;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
};
const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const SC: V = [0.8, 0.72, 1.0];
const RCAV = 0.36;
const NF = 9;
const rnd = mulberry(23);
const seeds: V[] = [];
for (let i = 0; i < NF; i++) {
  const z = 1 - (2 * (i + 0.5)) / NF;
  const r = Math.sqrt(1 - z * z);
  const a = i * 2.399963 + 0.4;
  const d = nrm(add([r * Math.cos(a), r * Math.sin(a), z], mul([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], 0.45)));
  seeds.push([d[0] * SC[0] * (0.5 + 0.18 * rnd()), d[1] * SC[1] * (0.5 + 0.18 * rnd()), d[2] * SC[2] * (0.5 + 0.18 * rnd())]);
}
const plane = (i: number, j: number) => {
  const n = nrm(sub(seeds[j], seeds[i]));
  return { n, w: -dot(n, mul(add(seeds[i], seeds[j]), 0.5)) };
};
// sample the rock's shell: centroids of the cells, and points on the faces between them (for the strands)
const cent: V[] = seeds.map(() => [0, 0, 0]);
const count = seeds.map(() => 0);
const reach = seeds.map(() => 0);
const faces = new Map<number, V[]>();
const far: V[][] = seeds.map(() => []);
const pts: { p: V; i: number }[] = [];
for (let k = 0; k < 160000; k++) {
  const p: V = [(rnd() * 2 - 1) * SC[0] * 1.25, (rnd() * 2 - 1) * SC[1] * 1.25, (rnd() * 2 - 1) * SC[2] * 1.25];
  const re = len([p[0] / SC[0], p[1] / SC[1], p[2] / SC[2]]);
  if (re < 1.25) {
    let [bi, bd] = [0, 1e9];
    seeds.forEach((sd, m) => {
      const d = len(sub(p, sd));
      if (d < bd) [bi, bd] = [m, d];
    });
    far[bi].push(p);
  }
  if (re > 0.92 || len(p) < RCAV + 0.04) continue;
  let [i, j, di, dj] = [-1, -1, 1e9, 1e9];
  seeds.forEach((s, m) => {
    const d = len(sub(p, s));
    if (d < di) [j, dj, i, di] = [i, di, m, d];
    else if (d < dj) [j, dj] = [m, d];
  });
  cent[i] = add(cent[i], p);
  count[i]++;
  pts.push({ p, i });
  const pl = plane(i, j);
  const sd = dot(pl.n, p) + pl.w;
  if (Math.abs(sd) < 0.012 && re < 0.7 && len(p) > RCAV + 0.06) {
    const key = Math.min(i, j) * 64 + Math.max(i, j);
    if (!faces.has(key)) faces.set(key, []);
    faces.get(key)!.push(sub(p, mul(pl.n, sd)));
  }
}
cent.forEach((c, i) => (cent[i] = mul(c, 1 / Math.max(1, count[i]))));
far.forEach((list, i) => list.forEach((p) => (reach[i] = Math.max(reach[i], len(sub(p, cent[i]))))));
const frag = seeds.map((_, i) => {
  const out = nrm(cent[i]);
  const side = nrm(cross(out, nrm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5])));
  return {
    c: cent[i],
    reach: reach[i] + 0.1,
    D: add(mul(out, 0.34 + 0.16 * rnd()), mul(side, 0.06 * rnd())),
    axis: nrm(add(side, mul(out, (rnd() - 0.5) * 0.8))),
    ang: (0.14 + 0.18 * rnd()) * (rnd() < 0.5 ? -1 : 1),
  };
});
// strand anchors: a few points spread over each face
type Pair = { i: number; j: number; anchors: V[] };
const pairs: Pair[] = [];
for (const [key, list] of faces) {
  if (list.length < 20) continue;
  const want = Math.max(2, Math.min(7, Math.round(list.length / 30)));
  const anchors: V[] = [];
  for (let k = 0; k < 4 * list.length && anchors.length < want; k++) {
    const p = list[Math.floor(rnd() * list.length)];
    if (anchors.every((a) => len(sub(a, p)) > 0.09)) anchors.push(p);
  }
  pairs.push({ i: Math.floor(key / 64), j: key % 64, anchors });
}
const NG = pairs.length;
const NSTR = pairs.reduce((s, p) => s + p.anchors.length, 0);
const strandTemp = pairs.flatMap((p) => p.anchors.map(() => 0.9 + 0.3 * rnd()));
const strandSag = pairs.flatMap((p) => p.anchors.map(() => [0.4 + 0.6 * rnd(), rnd() - 0.5, rnd() - 0.5]));

const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// the loop: dark, seams light up, it opens, holds, closes, the seams glow brighter as it is squeezed, cool to black
const timeline = (s: number) => {
  const e = sm(0.15, 0.5, s) * (1 - sm(0.56, 0.86, s));
  const seam = sm(0.03, 0.17, s) * (1 - sm(0.86, 0.97, s));
  const squeeze = sm(0.72, 0.86, s) * (1 - sm(0.86, 0.96, s));
  return { e, seam, squeeze };
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const given = new URLSearchParams(location.search).get("set");
  if (given) Object.assign(look, JSON.parse(given));
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU is not available");
  if (!adapter.features.has("float32-filterable")) throw new Error("needs float32-filterable");
  const canTime = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({ requiredFeatures: ["float32-filterable", ...(canTime ? (["timestamp-query"] as GPUFeatureName[]) : [])] });
  // GPU time of each pass, when asked for (gpuTimes())
  const TQ = 8;
  const qset = canTime ? device.createQuerySet({ type: "timestamp", count: TQ * 2 }) : undefined;
  const qBuf = device.createBuffer({ size: TQ * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const qRead = device.createBuffer({ size: TQ * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  let timing = false;
  let qi = 0;
  const tw = () => (timing && qset ? { querySet: qset, beginningOfPassWriteIndex: 2 * qi, endOfPassWriteIndex: 2 * qi++ + 1 } : undefined);
  device.addEventListener("uncapturederror", (e) => console.error("magma: gpu error", (e as GPUUncapturedErrorEvent).error.message));
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const HDR: GPUTextureFormat = "rgba16float";
  const module = async (code: string, name: string) => {
    const m = device.createShaderModule({ code, label: name });
    for (const msg of (await m.getCompilationInfo()).messages) console.error(`magma: ${name}:${msg.lineNum}:${msg.linePos} ${msg.type}: ${msg.message}`);
    return m;
  };
  // three constant lines go in front, so the shader's line numbers are off by three
  const sm_ = await module(`const NF = ${NF}u;\nconst NG = ${NG}u;\nconst NS = ${NSTR}u;\n` + starCode, "star");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const rockTex = device.createTexture({ size: [BDIM[0], BDIM[0], BDIM[1]], dimension: "3d", format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const coarseTex = device.createTexture({ size: [64, 64, 80], dimension: "3d", format: "rg32float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const WDIM = 112; // as in star.wgsl
  const worldTex = device.createTexture({ size: [WDIM, WDIM, WDIM], dimension: "3d", format: "rg32float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const shadowTex = tex(SHN, SHN, "r32float", GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const C = GPUShaderStage.COMPUTE;
  const FC = F | C;
  const sceneFloats = NF * 16 + NF * NF * 4 + NG * 8 + NSTR * 16;
  const sceneBuf = device.createBuffer({ size: sceneFloats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // counters of the march, for profiling (dbg 3)
  const countBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const countRead = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const UB = device.createBuffer({ size: 60 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const L = (entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ entries });
  const lMain = L([
    { binding: 0, visibility: FC, buffer: { type: "uniform" } },
    { binding: 1, visibility: FC, buffer: { type: "uniform" } },
    { binding: 2, visibility: FC, texture: { sampleType: "float", viewDimension: "3d" } },
    { binding: 3, visibility: F, texture: { sampleType: "float" } },
    { binding: 4, visibility: F, texture: { sampleType: "float" } },
    { binding: 5, visibility: FC, sampler: { type: "filtering" } },
    { binding: 6, visibility: FC, texture: { sampleType: "float", viewDimension: "3d" } },
    { binding: 7, visibility: F, buffer: { type: "storage" } },
    { binding: 8, visibility: F, texture: { sampleType: "float", viewDimension: "3d" } },
  ]);
  const lShadow = L([
    { binding: 0, visibility: C, buffer: { type: "uniform" } },
    { binding: 1, visibility: C, buffer: { type: "uniform" } },
    { binding: 2, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
    { binding: 5, visibility: C, sampler: { type: "filtering" } },
    { binding: 6, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
  ]);
  const lShadowW = L([
    { binding: 0, visibility: C, buffer: { type: "uniform" } },
    { binding: 1, visibility: C, buffer: { type: "uniform" } },
    { binding: 2, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
    { binding: 5, visibility: C, sampler: { type: "filtering" } },
    { binding: 6, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
    { binding: 8, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
  ]);
  const lWorldOut = L([{ binding: 3, visibility: C, storageTexture: { access: "write-only", format: "rg32float", viewDimension: "3d" } }]);
  const lEmpty = L([]);
  const lRockOut = L([{ binding: 0, visibility: C, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } }]);
  const lCoarseOut = L([{ binding: 2, visibility: C, storageTexture: { access: "write-only", format: "rg32float", viewDimension: "3d" } }]);
  const lShadowOut = L([{ binding: 1, visibility: C, storageTexture: { access: "write-only", format: "r32float" } }]);
  const comp = (layouts: GPUBindGroupLayout[], entryPoint: string) =>
    device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module: sm_, entryPoint } });
  const pBake = comp([lEmpty, lRockOut], "bakeRock");
  const pBakeC = comp([lEmpty, lCoarseOut], "bakeCoarse");
  const pShadow = comp([lShadowW, lShadowOut], "bakeShadow");
  const pWorld = comp([lShadow, lWorldOut], "bakeWorld");
  const pMain = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [lMain] }),
    vertex: { module: sm_, entryPoint: "vs" },
    fragment: { module: sm_, entryPoint: "fsMain", targets: [{ format: HDR }] },
    primitive: { topology: "triangle-list" },
  });
  const bgEmpty = device.createBindGroup({ layout: lEmpty, entries: [] });
  const bgRockOut = device.createBindGroup({ layout: lRockOut, entries: [{ binding: 0, resource: rockTex.createView() }] });
  const bgWorldOut = device.createBindGroup({ layout: lWorldOut, entries: [{ binding: 3, resource: worldTex.createView() }] });
  const bgShadowW = device.createBindGroup({
    layout: lShadowW,
    entries: [
      { binding: 0, resource: { buffer: UB } },
      { binding: 1, resource: { buffer: sceneBuf } },
      { binding: 2, resource: rockTex.createView() },
      { binding: 5, resource: linear },
      { binding: 6, resource: coarseTex.createView() },
      { binding: 8, resource: worldTex.createView() },
    ],
  });
  const bgCoarseOut = device.createBindGroup({ layout: lCoarseOut, entries: [{ binding: 2, resource: coarseTex.createView() }] });
  const bgShadowOut = device.createBindGroup({ layout: lShadowOut, entries: [{ binding: 1, resource: shadowTex.createView() }] });
  const bgShadow = device.createBindGroup({
    layout: lShadow,
    entries: [
      { binding: 0, resource: { buffer: UB } },
      { binding: 1, resource: { buffer: sceneBuf } },
      { binding: 2, resource: rockTex.createView() },
      { binding: 5, resource: linear },
      { binding: 6, resource: coarseTex.createView() },
    ],
  });
  const bgMain = device.createBindGroup({
    layout: lMain,
    entries: [
      { binding: 0, resource: { buffer: UB } },
      { binding: 1, resource: { buffer: sceneBuf } },
      { binding: 2, resource: rockTex.createView() },
      { binding: 3, resource: shadowTex.createView() },
      { binding: 4, resource: lutTex.createView() },
      { binding: 5, resource: linear },
      { binding: 6, resource: coarseTex.createView() },
      { binding: 7, resource: { buffer: countBuf } },
      { binding: 8, resource: worldTex.createView() },
    ],
  });

  // the bloom and the finish, as on the other pages
  const postLayout = L([
    { binding: 0, visibility: F, buffer: { type: "uniform" } },
    ...[1, 2, 3].map((binding) => ({ binding, visibility: F, texture: { sampleType: "float" as const } })),
    { binding: 4, visibility: F, sampler: { type: "filtering" } },
  ]);
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const pipe = (entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [postLayout] }),
      vertex: { module: pm, entryPoint: "vs" },
      fragment: { module: pm, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: "triangle-list" },
    });
  const pDown = pipe("fsDown", HDR);
  const pUp = pipe("fsUp", HDR, ADD);
  const pFinal = pipe("fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const postBind = (ub: GPUBuffer, a: GPUTexture, b?: GPUTexture) =>
    device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: a.createView() },
        { binding: 2, resource: (b ?? dummy).createView() },
        { binding: 3, resource: dummy.createView() },
        { binding: 4, resource: linear },
      ],
    });
  type Pics = { key: string; all: GPUTexture[]; hdr: GPUTexture; bl: GPUTexture[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const hdr = tex(w, h, HDR, R_USE);
    const sizes: [number, number][] = [];
    let [sw, sh] = [w, h];
    for (let i = 0; i < LEVELS; i++) {
      [sw, sh] = [Math.max(1, sw >> 1), Math.max(1, sh >> 1)];
      sizes.push([sw, sh]);
    }
    const bl = sizes.map(([a, b]) => tex(a, b, HDR, R_USE));
    const downs = sizes.map((s, i) => {
      const [srcW, srcH] = i === 0 ? [w, h] : sizes[i - 1];
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / srcW, 1 / srcH, 0, 0, 0, 0, 0, 0, 1 / s[0], 1 / s[1], 0, 0]));
      return postBind(ub, i === 0 ? hdr : bl[i - 1]);
    });
    const ups: GPUBindGroup[] = [];
    for (let i = LEVELS - 1; i >= 1; i--) {
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / sizes[i][0], 1 / sizes[i][1], 0, 0, 1.0, 0, 0, 0, 1 / sizes[i - 1][0], 1 / sizes[i - 1][1], 0, 0]));
      ups.push(postBind(ub, bl[i]));
    }
    const finalUB = uniform(20);
    pics = { key, all: [hdr, ...bl], hdr, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 30);
  camera.up.set(0, 0, 1);
  camera.position.set(-4.4, 4.4, 1.0);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0.0);
  controls.enableDamping = true;
  controls.update();
  const [right, up, back] = [new Vector3(), new Vector3(), new Vector3()];

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  const state = { frame: 0, simTime: 0, phase: 0 };
  const arr = new Float32Array(60);
  const sceneArr = new ArrayBuffer(sceneFloats * 4);
  const sf = new Float32Array(sceneArr);
  const su = new Uint32Array(sceneArr);
  // the planes do not move (they live in the rest frames)
  for (let i = 0; i < NF; i++)
    for (let j = 0; j < NF; j++) {
      if (i === j) continue;
      const { n, w } = plane(i, j);
      sf.set([...n, w], NF * 16 + (i * NF + j) * 4);
    }
  const G0 = NF * 16 + NF * NF * 4;
  const S0 = G0 + NG * 8;
  let baked = false;

  // the motion: where everything is at phase s
  const pose = (s: number) => {
    const { e, seam, squeeze } = timeline(s);
    const ee = e * look.open;
    const yaw = 0.14 * Math.sin(2 * Math.PI * s);
    const bob: V = [0, 0, 0.05 * Math.sin(2 * Math.PI * s + 0.6)];
    const Gm = axisAngle([0, 0, 1], yaw);
    const fw: ((x: V) => V)[] = [];
    let bound = 0;
    frag.forEach((f, i) => {
      const R = axisAngle(f.axis, f.ang * look.turn * e ** 1.5);
      const Minv = mm(mt(R), mt(Gm)); // world -> rest
      // X = G (c + R (x - c) + e D) + bob   ⇔   x = c + Rᵀ (Gᵀ (X - bob) - e D - c)
      const t = sub(sub(f.c, mv(mt(R), add(mul(f.D, ee), f.c))), mv(Minv, bob));
      for (let r = 0; r < 3; r++) sf.set([Minv[r * 3], Minv[r * 3 + 1], Minv[r * 3 + 2], t[r]], i * 16 + r * 4);
      const toW = (x: V): V => add(mv(Gm, add(add(f.c, mv(R, sub(x, f.c))), mul(f.D, ee))), bob);
      fw.push(toW);
      const wc = toW(f.c);
      sf.set([...wc, f.reach], i * 16 + 12);
      bound = Math.max(bound, len(sub(wc, bob)) + f.reach);
    });
    // strands: from a point of the face as carried by one fragment to the same point as carried by the other
    let k = 0;
    pairs.forEach((pr, g) => {
      let ctr: V = [0, 0, 0];
      const ends: V[] = [];
      let rmax = 0;
      pr.anchors.forEach((a) => {
        const A = fw[pr.i](a);
        const B = fw[pr.j](a);
        const l = len(sub(B, A));
        const thin = Math.sqrt(0.07 / (0.07 + l));
        const [sag, wx, wy] = strandSag[k];
        const Mid = add(mul(add(A, B), 0.5), [wx * 0.1 * l, wy * 0.1 * l, -sag * 0.35 * l * l]);
        const rEnd = l < 0.004 ? 0 : Math.min(look.strandR * thin * 1.05, 0.4 * l);
        const rMid = Math.min(look.strandR * thin * thin * 0.55, 0.3 * l);
        sf.set([...A, 0, ...Mid, 0, ...B, 0, rEnd, rMid, strandTemp[k] * (0.75 + 0.35 * thin), 0], S0 + k * 16);
        ctr = add(ctr, add(A, B));
        ends.push(A, B, Mid);
        rmax = Math.max(rmax, rEnd);
        k++;
      });
      ctr = mul(ctr, 1 / (2 * pr.anchors.length));
      const rad = Math.max(...ends.map((x) => len(sub(x, ctr)))) + rmax + 0.01;
      sf.set([...ctr, rad], G0 + g * 8);
      su.set([k - pr.anchors.length, pr.anchors.length, 0, 0], G0 + g * 8 + 4);
    });
    return { e, seam, squeeze, bob, bound };
  };

  let last = performance.now();
  wrap.render = () => {
    const now = performance.now();
    state.simTime += Math.min(0.05, (now - last) / 1000);
    last = now;
    const [w, h] = [canvas.width, canvas.height];
    if (pics?.key !== `${w} ${h}`) makePics(`${w} ${h}`, w, h);
    const p = pics!;
    controls.update();
    camera.fov = look.fov;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(right, up, back);
    const s = look.phase >= 0 ? look.phase % 1 : (state.simTime / look.loop) % 1;
    state.phase = s;
    const P = pose(s);
    const prof = look.prof;
    device.queue.writeBuffer(sceneBuf, 0, sceneArr);
    const ty = Math.tan((look.fov * Math.PI) / 360);
    const fwd = back.clone().negate();
    const RC = 0.2;
    // the star's light: a warm white, its strength as radiance
    const lc = [1.0, 0.64, 0.34].map((c) => c * look.light);
    arr.set([camera.position.x, camera.position.y, camera.position.z, state.frame], 0);
    arr.set([right.x * ty * (w / h), right.y * ty * (w / h), right.z * ty * (w / h), 0], 4);
    arr.set([up.x * ty, up.y * ty, up.z * ty, 0], 8);
    arr.set([fwd.x, fwd.y, fwd.z, 0], 12);
    arr.set([w, h, look.dbg, s], 16);
    arr.set([P.e, P.seam, P.squeeze, 1], 20);
    arr.set([...P.bob, RC], 24);
    arr.set([...lc, look.star], 28);
    arr.set([look.gain, look.kmin, look.kmax, look.scatter], 32);
    arr.set([look.albedo, look.rough, look.bump, look.key], 36);
    arr.set([look.seamW, look.fineW, look.heatDepth, P.bound], 40);
    const kd = nrm([-0.5, -0.35, 0.8]);
    arr.set([...kd, look.rim], 44);
    const a1 = 2 * Math.PI * s;
    arr.set([Math.cos(a1), Math.sin(a1), Math.cos(-2 * a1), Math.sin(-2 * a1)], 48);
    arr.set([look.steps, (2 * ty) / h, 80, look.halo], 52);
    arr.set([look.shafts, look.shaftReach, 0, 0], 56);
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / w, 1 / h, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    qi = 0;
    const compute = (pl: GPUComputePipeline, bgs: GPUBindGroup[], n: [number, number, number]) => {
      const c = enc.beginComputePass({ timestampWrites: tw() });
      c.setPipeline(pl);
      bgs.forEach((g, i) => c.setBindGroup(i, g));
      c.dispatchWorkgroups(...n);
      c.end();
    };
    if (!baked) {
      compute(pBake, [bgEmpty, bgRockOut], [BDIM[0] / 4, BDIM[0] / 4, BDIM[1] / 4]);
      compute(pBakeC, [bgEmpty, bgCoarseOut], [16, 16, 20]);
    }
    baked = true;
    compute(pWorld, [bgShadow, bgWorldOut], [WDIM / 4, WDIM / 4, WDIM / 4]);
    if (!(prof & 1)) compute(pShadow, [bgShadowW, bgShadowOut], [SHN / 8, SHN / 8, 1]);
    const draw = (target: GPUTexture, pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear") => {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 1] }], timestampWrites: pl === pMain ? tw() : undefined });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(3);
      r.end();
    };
    if (!(prof & 2)) draw(p.hdr, pMain, bgMain);
    p.downs.forEach((b, i) => draw(p.bl[i], pDown, b));
    p.ups.forEach((b, i) => draw(p.bl[LEVELS - 2 - i], pUp, b, "load"));
    const fr = enc.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    fr.setPipeline(pFinal);
    fr.setBindGroup(0, p.final);
    fr.draw(3);
    fr.end();
    if (timing && qset) {
      enc.resolveQuerySet(qset, 0, 2 * qi, qBuf, 0);
      enc.copyBufferToBuffer(qBuf, 0, qRead, 0, TQ * 16);
    }
    device.queue.submit([enc.finish()]);
    state.frame++;
    stats.update();
  };
  wrap.resize = () => {};
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    controls.dispose();
    device.destroy();
  };
  const step = async () => {
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  const probe = async () => {
    const keep = look.dbg;
    look.dbg = 3;
    device.queue.writeBuffer(countBuf, 0, new Uint32Array(8));
    wrap.render!({} as never);
    look.dbg = keep;
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(countBuf, 0, countRead, 0, 32);
    device.queue.submit([enc.finish()]);
    await countRead.mapAsync(GPUMapMode.READ);
    const c = [...new Uint32Array(countRead.getMappedRange().slice(0))];
    countRead.unmap();
    return { NF, NG, NSTR, rays: c[0], steps: c[1] / c[0], evals: c[2] / c[1], coarse: c[3] / c[1], fine: c[4] / c[1], maxSteps: c[5], inner: c[6], innerSteps: c[7] / c[6] };
  };
  // ms of the GPU in each pass of one frame: [world grid, depth map, picture] (or the first two too when it bakes)
  const gpuTimes = async () => {
    if (!qset) return [];
    timing = true;
    wrap.render!({} as never);
    timing = false;
    const n = qi;
    await qRead.mapAsync(GPUMapMode.READ);
    const t = new BigInt64Array(qRead.getMappedRange().slice(0));
    qRead.unmap();
    return Array.from({ length: n }, (_, k) => Number(t[2 * k + 1] - t[2 * k]) / 1e6);
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, probe, gpuTimes } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 10_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
