// Magma, particles (particles.html): the same Y of two channels as junction.html, but the lava is particles in 3D, so it can fold,
// drape and pile up. Position based fluid on the GPU (sim.wgsl) with a viscosity and a heat that go with each particle; drawn as a
// smoothed surface of spheres (draw.wgsl), shaded in the colour of a blackbody at the particle's temperature.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "../cap";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import simCode from "./sim.wgsl?raw";
import drawCode from "./draw.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";
import splatCode from "../splats/splat.wgsl?raw";
import sortCode from "../splats/sort.wgsl?raw";

// splats.html draws the same sim as gaussian splats instead of a smoothed surface
const STYLE = location.pathname.includes("splats") ? "splats" : "surface";
const SN = 262144; // splats sorted (a power of two above CAP)

const TX = 512;
const TY = 870;
const LY = TY / TX;
const CAP = 170000;
const SP = 0.005; // spacing of the particles at rest
const H = 2 * SP; // reach of the kernels
const GRID = 80 * 136 * 24;
const GW = 192;
const GH = 326;
const LEVELS = 6;

export const look = {
  // the flow
  speed: 1.6,
  sub: 2, // steps a frame
  iter: 1, // density solves a step
  gravity: 3,
  damp: 0.6,
  ground: 30, // drag on the rock
  xHot: 0.3, // smoothing of velocity, hot and cold
  xCold: 0.92,
  conduct: 0.025,
  cool: 0.8,
  cohesion: 0.3,
  relax: 2000,
  floorT: 0.18,
  jmax: 2.5, // the crust is renewed where its coordinates are stretched past this (Frobenius norm of material over ground)
  jmin: 0.12, // or its area has shrunk to less than this
  life: 8, // seconds a crust lasts before it breaks
  crustT: 0.6, // below this temperature a particle has a crust
  // the vents
  inflow: 0.1, // m/s
  depth: 0.024,
  width: 0.055,
  surge: 0.35,
  warm: 34,
  // the light
  gain: 1.7,
  kmin: 700,
  kmax: 1330,
  key: 0.25,
  ambient: 0.02,
  rockGlow: 0.12,
  glow: 0.01,
  bump: 0.6,
  // the picture
  plates: 20, // per unit of ground
  crackW: 0.0016,
  crackT: 0.95,
  plateDim: 0.55, // plates' temperature against what they carry
  spray: 0.5, // particles thinner than this share of the rest density are not drawn
  radius: 0.0062,
  // splats only
  stretch: 6, // longer along the flow, per m/s
  flatten: 0.35,
  crustAlpha: 0.95,
  hotAlpha: 0.45,
  splatSize: 0.8,
  splatCrack: 2.5, // cracks wider than on the surface, so a splat falls in them
  smooth: 7,
  tol: 0.012,
  fov: 40,
  exposure: 1,
  bloom: 0.22,
  grain: 0.012,
  vignette: 0.6,
  detail: 1.5,
};
const ranges: Record<string, [number, number, number]> = {
  speed: [0.1, 6, 0.05], sub: [1, 8, 1], iter: [1, 6, 1], gravity: [0.2, 20, 0.1], damp: [0, 10, 0.05], ground: [0, 200, 1], xHot: [0, 1, 0.01], xCold: [0, 1, 0.01], conduct: [0, 0.4, 0.005], cool: [0, 6, 0.05], cohesion: [0, 1, 0.01], relax: [10, 50000, 10], floorT: [0, 0.5, 0.01],
  inflow: [0.02, 0.4, 0.005], depth: [0.01, 0.06, 0.001], width: [0.02, 0.07, 0.001], surge: [0, 1, 0.01], warm: [0, 60, 1],
  gain: [0.2, 40, 0.1], kmin: [500, 1100, 5], kmax: [1100, 1800, 5], key: [0, 3, 0.01], ambient: [0, 0.2, 0.002], rockGlow: [0, 4, 0.01], glow: [0, 0.1, 0.001], bump: [0, 3, 0.05],
  plates: [5, 150, 1], crackW: [0.0003, 0.01, 0.0001], crackT: [0.3, 1.3, 0.01], plateDim: [0.1, 1, 0.01], jmax: [1.5, 30, 0.1], jmin: [0, 1, 0.01], life: [1, 60, 0.5], crustT: [0.2, 0.95, 0.01], spray: [0, 0.8, 0.01], radius: [0.003, 0.012, 0.0001], stretch: [0, 40, 0.1], flatten: [0.05, 1, 0.01], crustAlpha: [0, 1, 0.01], hotAlpha: [0, 1, 0.01], splatSize: [0.3, 4, 0.01], splatCrack: [0.5, 8, 0.1], smooth: [0, 16, 1], tol: [0.002, 0.05, 0.001], fov: [10, 80, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 2, 0.01], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1],
};
type Look = typeof look;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const trunkX = (y: number) => 0.5 + 0.05 * Math.sin(2.3 * y + 0.5);
const spread = (y: number) => 0.235 * smoothstep(0.9, 1.55, y);

// the sum of the kernel over a lattice of the particles' spacing: the density they are at rest
const restDensity = () => {
  const k = 315 / (64 * Math.PI * H ** 9);
  let s = 0;
  for (let i = -4; i <= 4; i++)
    for (let j = -4; j <= 4; j++)
      for (let l = -4; l <= 4; l++) {
        const d2 = (i * i + j * j + l * l) * SP * SP;
        if (d2 < H * H) s += k * (H * H - d2) ** 3;
      }
  return s;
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
  if (!adapter.features.has("float32-filterable")) throw new Error("float32-filterable is needed");
  const device = await adapter.requestDevice({ requiredFeatures: ["float32-filterable"] });
  device.addEventListener("uncapturederror", (e) => console.error("magma: gpu error", (e as GPUUncapturedErrorEvent).error.message));
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const HDR: GPUTextureFormat = "rgba16float";
  const F32: GPUTextureFormat = "rgba32float";

  const module = async (code: string, name: string) => {
    const m = device.createShaderModule({ code, label: name });
    const info = await m.getCompilationInfo();
    for (const msg of info.messages) console.error(`magma: ${name}:${msg.lineNum}:${msg.linePos} ${msg.type}: ${msg.message}`);
    return m;
  };
  const simModule = await module(commonCode + simCode, "sim");
  const drawModule = await module(commonCode + drawCode, "draw");
  const postModule = await module(postCode, "post");

  // ---- the sim's memory ----
  const buf = (bytes: number, extra = 0) => device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra });
  const pos = buf(CAP * 16);
  const pos2 = buf(CAP * 16);
  const vel = buf(CAP * 16);
  const vel2 = buf(CAP * 16);
  const lam = buf(CAP * 4);
  const gridBuf = buf(GRID * 17 * 4);
  const hgt = buf(TX * TY * 4);
  const mtl = buf(CAP * 16);
  const simUB = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, F32, GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummyH = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const dummyF = tex(1, 1, F32, GPUTextureUsage.TEXTURE_BINDING);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  const simLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" as const } })),
    ],
  });
  const simPL = device.createPipelineLayout({ bindGroupLayouts: [simLayout] });
  const compute = (entryPoint: string) => device.createComputePipeline({ layout: simPL, compute: { module: simModule, entryPoint } });
  const pTerrain = compute("terrainInit");
  const pClear = compute("gridClear");
  const pPredict = compute("predict");
  const pLambda = compute("lambda");
  const pDelta = compute("delta");
  const pApply = compute("apply");
  const pFinal = compute("finalize");
  const pVisc = compute("visc");
  const simBG = device.createBindGroup({
    layout: simLayout,
    entries: [
      { binding: 0, resource: { buffer: simUB } },
      { binding: 1, resource: { buffer: pos } },
      { binding: 2, resource: { buffer: pos2 } },
      { binding: 3, resource: { buffer: vel } },
      { binding: 4, resource: { buffer: vel2 } },
      { binding: 5, resource: { buffer: lam } },
      { binding: 6, resource: { buffer: gridBuf } },
      { binding: 7, resource: { buffer: hgt } },
      { binding: 8, resource: { buffer: mtl } },
    ],
  });

  // ---- the picture's pipelines ----
  const V_F = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const F = GPUShaderStage.FRAGMENT;
  const drawLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: V_F, buffer: { type: "uniform" } },
      { binding: 1, visibility: V_F, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: F, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: F, texture: { sampleType: "float" } },
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
      { binding: 5, visibility: F, texture: { sampleType: "float" } },
      { binding: 6, visibility: F, texture: { sampleType: "float" } },
      { binding: 7, visibility: F, texture: { sampleType: "float" } },
      { binding: 8, visibility: F, texture: { sampleType: "unfilterable-float" } },
      { binding: 9, visibility: F, texture: { sampleType: "unfilterable-float" } },
      { binding: 10, visibility: F, texture: { sampleType: "unfilterable-float" } },
      { binding: 11, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 12, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
    ],
  });
  const postLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: F, texture: { sampleType: "float" as const } })),
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
    ],
  });
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const frag = (m: GPUShaderModule, layout: GPUBindGroupLayout, vsName: string, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState, strip = false, depth = false) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module: m, entryPoint: vsName },
      fragment: { module: m, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: strip ? "triangle-strip" : "triangle-list" },
      depthStencil: depth ? { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" } : undefined,
    });
  const pSplat = frag(drawModule, drawLayout, "vsGlow", "fsGlow", HDR, ADD, true);
  const pRock = frag(drawModule, drawLayout, "vs", "fsRock", F32);
  const pPart = frag(drawModule, drawLayout, "vsPart", "fsPart", F32, undefined, true, true);
  const pSmH = frag(drawModule, drawLayout, "vs", "fsSmoothH", F32);
  const pSmV = frag(drawModule, drawLayout, "vs", "fsSmoothV", F32);
  const pShade = frag(drawModule, drawLayout, "vs", "fsShade", HDR);
  const pBlur = frag(postModule, postLayout, "vs", "fsBlur", HDR);
  const pDown = frag(postModule, postLayout, "vs", "fsDown", HDR);
  const pUp = frag(postModule, postLayout, "vs", "fsUp", HDR, ADD);
  const pFinalP = frag(postModule, postLayout, "vs", "fsFinal", format);

  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // ---- the splats: sort by distance, then draw back to front ----
  const sortModule = await module(sortCode, "sort");
  const splatModule = await module(commonCode + splatCode, "splat");
  const keyBuf = device.createBuffer({ size: SN * 4, usage: GPUBufferUsage.STORAGE });
  const valBuf = device.createBuffer({ size: SN * 4, usage: GPUBufferUsage.STORAGE });
  const stages: [number, number][] = [];
  for (let k = 2; k <= SN; k <<= 1) for (let j = k >> 1; j > 0; j >>= 1) stages.push([k, j]);
  const sortUB = device.createBuffer({ size: 256 * (stages.length + 1), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  {
    const u = new Uint32Array(64 * (stages.length + 1));
    u.set([0, 0, SN, CAP], 0);
    stages.forEach(([k, j], i) => u.set([k, j, SN, CAP], 64 * (i + 1)));
    device.queue.writeBuffer(sortUB, 0, u);
  }
  const eyeUB = uniform(4);
  const C = GPUShaderStage.COMPUTE;
  const sortLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: C, buffer: { type: "uniform", hasDynamicOffset: true } },
      { binding: 1, visibility: C, buffer: { type: "storage" } },
      { binding: 2, visibility: C, buffer: { type: "storage" } },
      { binding: 3, visibility: C, buffer: { type: "read-only-storage" } },
      { binding: 4, visibility: C, buffer: { type: "uniform" } },
    ],
  });
  const sortPL = device.createPipelineLayout({ bindGroupLayouts: [sortLayout] });
  const pKeys = device.createComputePipeline({ layout: sortPL, compute: { module: sortModule, entryPoint: "makeKeys" } });
  const pBitonic = device.createComputePipeline({ layout: sortPL, compute: { module: sortModule, entryPoint: "bitonic" } });
  const sortBG = device.createBindGroup({
    layout: sortLayout,
    entries: [
      { binding: 0, resource: { buffer: sortUB, size: 16 } },
      { binding: 1, resource: { buffer: keyBuf } },
      { binding: 2, resource: { buffer: valBuf } },
      { binding: 3, resource: { buffer: pos2 } },
      { binding: 4, resource: { buffer: eyeUB } },
    ],
  });
  const VS = GPUShaderStage.VERTEX;
  const splatLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: V_F, buffer: { type: "uniform" } },
      ...[1, 2, 3, 4].map((binding) => ({ binding, visibility: VS, buffer: { type: "read-only-storage" as const } })),
      { binding: 5, visibility: V_F, texture: { sampleType: "float" } },
      { binding: 6, visibility: V_F, sampler: { type: "filtering" } },
      { binding: 7, visibility: F, texture: { sampleType: "unfilterable-float" } },
    ],
  });
  const OVER: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } };
  const splatPL = device.createPipelineLayout({ bindGroupLayouts: [splatLayout] });
  const pCopy = device.createRenderPipeline({ layout: splatPL, vertex: { module: splatModule, entryPoint: "vs" }, fragment: { module: splatModule, entryPoint: "fsCopy", targets: [{ format: HDR }] } });
  const pSplatDraw = device.createRenderPipeline({
    layout: splatPL,
    vertex: { module: splatModule, entryPoint: "vsSplat" },
    fragment: { module: splatModule, entryPoint: "fsSplat", targets: [{ format: HDR, blend: OVER }] },
    primitive: { topology: "triangle-strip" },
  });
  const splatUB = uniform(88);
  const splatBGs = new Map<GPUTexture, GPUBindGroup>();
  const splatBG = (rock: GPUTexture) => {
    let g = splatBGs.get(rock);
    if (!g) {
      g = device.createBindGroup({
        layout: splatLayout,
        entries: [
          { binding: 0, resource: { buffer: splatUB } },
          { binding: 1, resource: { buffer: pos2 } },
          { binding: 2, resource: { buffer: vel } },
          { binding: 3, resource: { buffer: mtl } },
          { binding: 4, resource: { buffer: valBuf } },
          { binding: 5, resource: lutTex.createView() },
          { binding: 6, resource: linear },
          { binding: 7, resource: rock.createView() },
        ],
      });
      splatBGs.set(rock, g);
    }
    return g;
  };

  const postBind = (ub: GPUBuffer, a: GPUTexture | GPUTextureView, b?: GPUTexture | GPUTextureView, c?: GPUTexture | GPUTextureView) => {
    const v = (t?: GPUTexture | GPUTextureView) => (t === undefined ? dummyH.createView() : "createView" in t ? t.createView() : t);
    return device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: v(a) },
        { binding: 2, resource: v(b) },
        { binding: 3, resource: v(c) },
        { binding: 4, resource: linear },
      ],
    });
  };
  const draw = (enc: GPUCommandEncoder, view: GPUTextureView, pipe: GPURenderPipeline, bind: GPUBindGroup, load: GPULoadOp = "clear", clear: GPUColor = [0, 0, 0, 1]) => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load, storeOp: "store", clearValue: clear }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, bind);
    p.draw(3);
    p.end();
  };

  // the glow map
  const gtex = () => tex(GW, GH, HDR, GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const [g0, gT, gNear, gMid, gFar] = [gtex(), gtex(), gtex(), gtex(), gtex()];
  const blurUB = [
    [1, 0, 2],
    [0, 1, 2],
    [1, 0, 6],
    [0, 1, 6],
    [1, 0, 14],
    [0, 1, 14],
  ].map(([dx, dy, stride]) => {
    const ub = uniform(20);
    device.queue.writeBuffer(ub, 0, new Float32Array([1 / GW, 1 / GH, dx, dy, stride, 0, 0, 0, 1 / GW, 1 / GH, 0, 0]));
    return ub;
  });
  const blurPasses: [GPUTexture, GPUBindGroup][] = [
    [gT, postBind(blurUB[0], g0)],
    [gNear, postBind(blurUB[1], gT)],
    [gT, postBind(blurUB[2], gNear)],
    [gMid, postBind(blurUB[3], gT)],
    [gT, postBind(blurUB[4], gMid)],
    [gFar, postBind(blurUB[5], gT)],
  ];

  const drawUB = uniform(64);
  const drawBG = (rock?: GPUTexture, part?: GPUTexture, sm?: GPUTexture) =>
    device.createBindGroup({
      layout: drawLayout,
      entries: [
        { binding: 0, resource: { buffer: drawUB } },
        { binding: 1, resource: { buffer: pos2 } },
        { binding: 2, resource: { buffer: hgt } },
        { binding: 3, resource: lutTex.createView() },
        { binding: 4, resource: linear },
        { binding: 5, resource: gNear.createView() },
        { binding: 6, resource: gMid.createView() },
        { binding: 7, resource: gFar.createView() },
        { binding: 8, resource: (rock ?? dummyF).createView() },
        { binding: 9, resource: (part ?? dummyF).createView() },
        { binding: 10, resource: (sm ?? dummyF).createView() },
        { binding: 11, resource: { buffer: vel } },
        { binding: 12, resource: { buffer: mtl } },
      ],
    });

  type Pics = {
    key: string;
    hdr: GPUTexture;
    bl: GPUTexture[];
    rock: GPUTexture;
    part: GPUTexture;
    s1: GPUTexture;
    s2: GPUTexture;
    depth: GPUTexture;
    bgPlain: GPUBindGroup;
    bgPart: GPUBindGroup;
    bgH: GPUBindGroup;
    bgV: GPUBindGroup;
    bgShade: GPUBindGroup;
    downs: GPUBindGroup[];
    ups: GPUBindGroup[];
    final: GPUBindGroup;
    finalUB: GPUBuffer;
  };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    if (pics) [pics.hdr, ...pics.bl, pics.rock, pics.part, pics.s1, pics.s2, pics.depth].forEach((t) => t.destroy());
    const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const hdr = tex(w, h, HDR, R_USE);
    const [rock, part, s1, s2] = [0, 1, 2, 3].map(() => tex(w, h, F32, R_USE));
    const depth = tex(w, h, "depth32float", GPUTextureUsage.RENDER_ATTACHMENT);
    const sizes: [number, number][] = [];
    let [sw, sh] = [w, h];
    for (let i = 0; i < LEVELS; i++) {
      [sw, sh] = [Math.max(1, sw >> 1), Math.max(1, sh >> 1)];
      sizes.push([sw, sh]);
    }
    const bl = sizes.map(([a, b]) => tex(a, b, HDR, R_USE));
    const downs: GPUBindGroup[] = [];
    const ups: GPUBindGroup[] = [];
    for (let i = 0; i < LEVELS; i++) {
      const [srcW, srcH] = i === 0 ? [w, h] : sizes[i - 1];
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / srcW, 1 / srcH, 0, 0, 0, 0, 0, 0, 1 / sizes[i][0], 1 / sizes[i][1], 0, 0]));
      downs.push(postBind(ub, i === 0 ? hdr : bl[i - 1]));
    }
    for (let i = LEVELS - 1; i >= 1; i--) {
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / sizes[i][0], 1 / sizes[i][1], 0, 0, 1.0, 0, 0, 0, 1 / sizes[i - 1][0], 1 / sizes[i - 1][1], 0, 0]));
      ups.push(postBind(ub, bl[i]));
    }
    const finalUB = uniform(20);
    pics = {
      key, hdr, bl, rock, part, s1, s2, depth,
      bgPlain: drawBG(),
      bgPart: drawBG(rock),
      bgH: drawBG(rock, part),
      bgV: drawBG(undefined, undefined, s1),
      bgShade: drawBG(rock, undefined, s2),
      downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB,
    };
  };

  // ---- camera ----
  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(0.5, 0.22, 0.85);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.5, 1.0, 0.3);
  controls.enableDamping = true;
  controls.update();
  const [right, up, back] = [new Vector3(), new Vector3(), new Vector3()];

  // ---- the sim ----
  const RHO0 = restDensity();
  const simArr = new Float32Array(24);
  const state = { frame: 0, simTime: 0, hold: null as number | null, steps: 0, emitted: 0 };
  let ring = 0;
  let owed = 0;
  let simTime = 0;
  let heights = new Float32Array(TX * TY);
  const hCpu = (x: number, y: number) => {
    const i = Math.min(TX - 1, Math.max(0, Math.round(x * TX - 0.5)));
    const j = Math.min(TY - 1, Math.max(0, Math.round(y * TX - 0.5)));
    return heights[j * TX + i];
  };
  const ventY = LY - 0.1;
  const vents = () => [trunkX(ventY) - spread(ventY), trunkX(ventY) + spread(ventY)];
  // slices of lava laid across each vent, one a spacing of travel
  const emit = (adv: number) => {
    owed += look.inflow * adv;
    const outP: number[] = [];
    const outV: number[] = [];
    const surge = (ph: number) => Math.max(0.3, 1 + look.surge * (0.7 * Math.sin(simTime * 0.37 + ph) + 0.5 * Math.sin(simTime * 0.91 + 1.3 + ph) * Math.sin(simTime * 0.13 + 0.4 + ph)));
    while (owed >= SP) {
      owed -= SP;
      vents().forEach((vx, vi) => {
        const layers = Math.max(1, Math.round((look.depth * surge(vi * 2.1)) / SP));
        const nx = Math.floor(look.width / SP);
        for (let a = -nx; a <= nx; a++) {
          const x = vx + a * SP;
          const h = hCpu(x, ventY);
          for (let l = 0; l < layers; l++) {
            const j = () => (Math.random() - 0.5) * SP * 0.1;
            outP.push(x + j(), ventY + owed + j(), h + SP * (0.55 + l), 1);
            outV.push(0, -look.inflow, -0.02, 0);
          }
        }
      });
    }
    const n = outP.length / 4;
    if (!n) return;
    const P = new Float32Array(outP);
    const Vv = new Float32Array(outV);
    let done = 0;
    while (done < n) {
      const k = Math.min(n - done, CAP - ring);
      const sl = (a: Float32Array) => a.subarray(done * 4, (done + k) * 4);
      // position in pos (heat in w of pos2)
      const p0 = sl(P).slice();
      for (let q = 0; q < k; q++) p0[q * 4 + 3] = 0;
      device.queue.writeBuffer(pos, ring * 16, p0);
      device.queue.writeBuffer(pos2, ring * 16, sl(P).slice());
      device.queue.writeBuffer(vel, ring * 16, sl(Vv).slice());
      ring = (ring + k) % CAP;
      done += k;
    }
    state.emitted += n;
  };
  const writeSim = (dt: number) => {
    simArr.set([
      dt, look.gravity, SP, H,
      RHO0, look.relax, look.cohesion, look.ground,
      look.xHot, look.xCold, look.conduct, look.cool,
      look.damp, look.floorT, 0.12, SP * 0.55,
      CAP, 0.3, 0.62, look.crustT,
      look.life, look.jmax, look.jmin, 0,
    ]);
    device.queue.writeBuffer(simUB, 0, simArr);
  };
  const stepsOf = (adv: number, frames: number) => {
    const dtS = adv / look.sub;
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, simBG);
    const cap = Math.ceil(CAP / 64);
    for (let f = 0; f < frames; f++) {
      for (let s = 0; s < look.sub; s++) {
        pass.setPipeline(pClear);
        pass.dispatchWorkgroups(Math.ceil(GRID / 64));
        pass.setPipeline(pPredict);
        pass.dispatchWorkgroups(cap);
        for (let it = 0; it < look.iter; it++) {
          pass.setPipeline(pLambda);
          pass.dispatchWorkgroups(cap);
          pass.setPipeline(pDelta);
          pass.dispatchWorkgroups(cap);
          pass.setPipeline(pApply);
          pass.dispatchWorkgroups(cap);
        }
        pass.setPipeline(pFinal);
        pass.dispatchWorkgroups(cap);
        pass.setPipeline(pVisc);
        pass.dispatchWorkgroups(cap);
        state.steps++;
      }
    }
    pass.end();
    device.queue.submit([enc.finish()]);
    void dtS;
  };
  const advance = (adv: number) => {
    emit(adv);
    simTime += adv;
    writeSim(adv / look.sub);
    stepsOf(adv, 1);
  };
  const readBack = async (src: GPUBuffer, bytes: number) => {
    const dst = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(src, 0, dst, 0, bytes);
    device.queue.submit([enc.finish()]);
    await dst.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(dst.getMappedRange().slice(0));
    dst.destroy();
    return out;
  };
  const restart = async () => {
    simTime = 0;
    ring = 0;
    owed = 0;
    state.emitted = 0;
    const dead = new Float32Array(CAP * 4);
    for (let i = 0; i < CAP; i++) dead[i * 4] = -10;
    device.queue.writeBuffer(pos, 0, dead);
    device.queue.writeBuffer(pos2, 0, dead);
    device.queue.writeBuffer(vel, 0, new Float32Array(CAP * 4));
    device.queue.writeBuffer(vel2, 0, new Float32Array(CAP * 4));
    writeSim(0.005);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, simBG);
    pass.setPipeline(pTerrain);
    pass.dispatchWorkgroups(Math.ceil(TX / 8), Math.ceil(TY / 8));
    pass.end();
    device.queue.submit([enc.finish()]);
    heights = await readBack(hgt, TX * TY * 4);
    const adv = look.speed / 60;
    let left = Math.round(look.warm / adv);
    while (left > 0) {
      advance(adv);
      left--;
      if (left % 30 === 0) await device.queue.onSubmittedWorkDone();
    }
    await device.queue.onSubmittedWorkDone();
  };
  await restart();

  // ---- panel ----
  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  const changed = (k: string) => {
    if (k === "fov") {
      camera.fov = look.fov;
      camera.updateProjectionMatrix();
    }
  };
  for (const k of Object.keys(look) as (keyof Look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st).onChange(() => changed(k));
  }
  gui.add({ restart: () => void restart() }, "restart");
  gui.close();

  // ---- a frame ----
  const cap = frameCap(60);
  const arr = new Float32Array(64);
  const sarr = new Float32Array(88);
  const vp = new Matrix4();
  wrap.render = () => {
    if (state.hold === null && !cap()) return;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h}`;
    if (pics?.key !== key) makePics(key, w, h);
    const p = pics!;

    controls.update();
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(right, up, back);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const eye = camera.position;
    const tanHalf = Math.tan((look.fov * Math.PI) / 360);
    const L = new Vector3(-0.7, -0.35, 0.55).normalize();
    const v4 = (v: Vector3, w = 0) => [v.x, v.y, v.z, w];
    arr.set(v4(eye, tanHalf), 0);
    arr.set(v4(right), 4);
    arr.set(v4(up), 8);
    arr.set(v4(back.clone().negate()), 12);
    arr.set([w, h, cw / ch, look.plateDim], 16);
    arr.set([LY, 0.5, 1 / TX, 1 / LY], 20);
    arr.set([L.x, L.y, L.z, look.key], 24);
    arr.set([0.55, 0.65, 1.0, look.ambient], 28);
    arr.set([look.gain, look.kmin, look.kmax, look.glow], 32);
    arr.set([look.bump, look.rockGlow, look.floorT, look.radius], 36);
    arr.set([8, look.smooth, look.tol, look.spray], 40);
    arr.set([look.plates, look.crackW, look.crustT + 0.0, look.crackT], 44);
    arr.set(vp.elements, 48);
    device.queue.writeBuffer(drawUB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / cw, 1 / ch, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));

    if (!state.hold) advance(look.speed / 60);
    state.simTime = simTime;

    const enc = device.createCommandEncoder();
    // the glow the lava gives out
    {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: g0.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pSplat);
      pass.setBindGroup(0, p.bgPlain);
      pass.draw(4, CAP);
      pass.end();
    }
    for (let i = 0; i < blurPasses.length; i++) draw(enc, blurPasses[i][0].createView(), pBlur, blurPasses[i][1]);
    draw(enc, p.rock.createView(), pRock, p.bgPlain, "clear", [0, 0, 0, 1e9]);
    if (STYLE === "splats") {
      sarr.set(arr);
      sarr.set(camera.matrixWorldInverse.elements, 64);
      sarr.set([look.stretch, look.flatten, look.crustAlpha, look.hotAlpha], 80);
      sarr.set([h / 2 / tanHalf, look.splatSize, look.splatCrack, 0], 84);
      device.queue.writeBuffer(splatUB, 0, sarr);
      device.queue.writeBuffer(eyeUB, 0, new Float32Array([eye.x, eye.y, eye.z, 0]));
      const cp = enc.beginComputePass();
      cp.setBindGroup(0, sortBG, [0]);
      cp.setPipeline(pKeys);
      cp.dispatchWorkgroups(SN / 256);
      cp.setPipeline(pBitonic);
      stages.forEach((_, i) => {
        cp.setBindGroup(0, sortBG, [256 * (i + 1)]);
        cp.dispatchWorkgroups(SN / 256);
      });
      cp.end();
      const bg = splatBG(p.rock);
      draw(enc, p.hdr.createView(), pCopy, bg);
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: p.hdr.createView(), loadOp: "load", storeOp: "store" }] });
      pass.setPipeline(pSplatDraw);
      pass.setBindGroup(0, bg);
      pass.draw(4, CAP);
      pass.end();
    } else {
      {
        const pass = enc.beginRenderPass({
          colorAttachments: [{ view: p.part.createView(), loadOp: "clear", storeOp: "store", clearValue: [1e9, 0, 0, 0] }],
          depthStencilAttachment: { view: p.depth.createView(), depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 },
        });
        pass.setPipeline(pPart);
        pass.setBindGroup(0, p.bgPart);
        pass.draw(4, CAP);
        pass.end();
      }
      draw(enc, p.s1.createView(), pSmH, p.bgH, "clear", [1e9, 0, 0, 0]);
      draw(enc, p.s2.createView(), pSmV, p.bgV, "clear", [1e9, 0, 0, 0]);
      draw(enc, p.hdr.createView(), pShade, p.bgShade);
    }
    p.downs.forEach((b, i) => draw(enc, p.bl[i].createView(), pDown, b));
    p.ups.forEach((b, i) => draw(enc, p.bl[LEVELS - 2 - i].createView(), pUp, b, "load"));
    draw(enc, context.getCurrentTexture().createView(), pFinalP, p.final);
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
  // numbers from the sim: how many particles live, how fast, how hot
  const probe = async () => {
    const a = await readBack(pos2, CAP * 16);
    const v = await readBack(vel, CAP * 16);
    let n = 0, sp = 0, T = 0, hot = 0, cold = 0, ymin = 9, ymax = 0;
    const zs: number[] = [];
    for (let i = 0; i < CAP; i++) {
      if (a[i * 4] < -5) continue;
      n++;
      sp += Math.hypot(v[i * 4], v[i * 4 + 1], v[i * 4 + 2]);
      T += a[i * 4 + 3];
      if (a[i * 4 + 3] > 0.6) hot++;
      if (a[i * 4 + 3] < 0.3) cold++;
      ymin = Math.min(ymin, a[i * 4 + 1]);
      ymax = Math.max(ymax, a[i * 4 + 1]);
      zs.push(a[i * 4 + 2] - 0.17 * a[i * 4 + 1]);
    }
    zs.sort((x, y) => x - y);
    return { alive: n, meanSpeed: +(sp / n).toFixed(4), meanT: +(T / n).toFixed(3), hot, cold, ymin: +ymin.toFixed(3), ymax: +ymax.toFixed(3), rho0: RHO0, zq: [0.02, 0.5, 0.98].map((q) => +zs[Math.floor(zs.length * q)]?.toFixed(3)) };
  };
  // everything a renderer needs, as base64 float32: particles (x y z T), crust coordinates (mx my age frozen), density, the rock's height
  const dump = async () => {
    const b64 = (a: Float32Array) => {
      let s = "";
      const u = new Uint8Array(a.buffer);
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(s);
    };
    const [a, m, v, h] = [await readBack(pos2, CAP * 16), await readBack(mtl, CAP * 16), await readBack(vel, CAP * 16), await readBack(hgt, TX * TY * 4)];
    return { cap: CAP, tx: TX, ty: TY, pos: b64(a), mtl: b64(m), vel: b64(v), hgt: b64(h), time: simTime };
  };
  Object.assign(window, { __magma: { dump, look, state, device, camera, controls, changed, restart, probe, render: () => wrap.render!({} as never) } });
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 20_000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch as Sketch<"webgpu">, settings);
