// Magma, two flows (junction.html):  close up on a lava flow down a rock channel, built from the lava papers (see README.md).
// A thin viscous layer runs down the rock by its own weight (sim.wgsl); its temperature, the age of its crust and the
// stretching of its surface are carried with it; the picture (show.wgsl) ray marches the surface and shades the lava as a
// cracked crust over a body at the temperature of the flow, in the colour of a blackbody that hot.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "../cap";
import commonCode from "../common.wgsl?raw";
import simCode from "./sim.wgsl?raw";
import showCode from "./show.wgsl?raw";
import postCode from "./post.wgsl?raw";

// front.html: the same sim on an open plain, two lobes that advance and meet
const FRONT = location.pathname.includes("front");
const NX = 384; // cells across the rock
const NY = 640; // and along it
const LY = NY / NX; // the domain is 1 wide and LY long, flowing towards y = 0
const STRIDE = 64; // floats of one step's uniforms (256 bytes, for the dynamic offset)
const PX = 1024; // the plates' map
const PY = 1707;
const GX = 46; // the grid of cells the seeds of the plates are kept in
const GY = 76;
const CAP = 8192; // seeds
const GW = 192; // the map of the glow
const GH = 320;
const LEVELS = 6;

export const look = {
  // the flow
  speed: 1.6, // seconds of lava a second
  inflow: 0.07,
  inflow2: 0.06,
  surge: 0.45,
  nu0: 0.0012,
  beta: 5.5, // viscosity grows by e^beta from the hottest to the coldest
  gamma: 40, // how much the crust stiffens it
  delta0: 0.006, // crust thickness per root second
  coolCore: 0.05,
  tauC: 8,
  tear0: 1.2,
  tear1: 3.5,
  tearRate: 3,
  yieldS: 0.00012, // yield stress, as slope times depth
  warm: 45, // seconds run before the first frame
  // the plates
  seed: 3,
  cull: 0.04, // how fast crowded seeds die (a crack closing)
  crackW: 0.0011, // width of a crack on the ground, and
  crackOpen: 0.003, // how much wider it is made by being pulled (per 1/s)
  bevel: 1,
  tauS: 1.0,
  merge: 0.3, // share of the borders between plates that are not cracked at all
  floorT: 0.18,
  sub: 140, // finer cracks inside a plate, per metre of its own coordinates
  subW: 0.00045,
  ropes: 260, // folds per metre where the crust is squeezed
  ropeSq: 0.3, // squeeze rate (1/s) where they begin
  bump: 0.6,
  // the light
  gain: 1.7,
  kmin: 700,
  kmax: 1330,
  rim: 1.0,
  key: 0.25,
  ambient: 0.02,
  rockGlow: 0.12,
  // the picture
  fov: 40,
  exposure: 1,
  bloom: 0.22,
  haze: 1, // heat shimmer over the hot lava
  grain: 0.012,
  vignette: 0.6,
  detail: 1.5, // millions of pixels marched
};
const ranges: Record<string, [number, number, number]> = {
  speed: [0.1, 6, 0.05], inflow: [0.005, 0.2, 0.001], inflow2: [0.005, 0.2, 0.001], surge: [0, 1.2, 0.01], nu0: [0.0002, 0.006, 0.0001], beta: [0, 10, 0.1], gamma: [0, 200, 1], delta0: [0.001, 0.03, 0.0005], coolCore: [0, 0.4, 0.005], tauC: [1, 40, 0.5], tear0: [0.02, 5, 0.01], tear1: [0.05, 10, 0.01], tearRate: [0, 12, 0.1], yieldS: [0, 0.002, 0.00001], warm: [0, 120, 1],
  seed: [0, 99, 1], cull: [0, 0.5, 0.005], crackW: [0.0004, 0.01, 0.0002], crackOpen: [0, 0.03, 0.0005], bevel: [0, 4, 0.05], merge: [0, 0.9, 0.01], tauS: [0.3, 12, 0.1], floorT: [0, 0.5, 0.01], sub: [20, 400, 1], subW: [0.0001, 0.003, 0.00005], ropes: [20, 800, 1], ropeSq: [0.01, 3, 0.01], bump: [0, 3, 0.05],
  gain: [0.2, 40, 0.1], kmin: [500, 1100, 5], kmax: [1100, 1800, 5], rim: [0, 3, 0.05], key: [0, 3, 0.01], ambient: [0, 0.2, 0.002], rockGlow: [0, 4, 0.01],
  fov: [10, 80, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 2, 0.01], haze: [0, 6, 0.05], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1],
};
type Look = typeof look;
const restarts = new Set<keyof Look>(["seed", "warm"]);

// the rock's channel, as the shader has it (for the vent and the camera)
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const trunkX = (y: number) => 0.5 + 0.05 * Math.sin(2.3 * y + 0.5);
export const spread = (y: number) => 0.235 * smooth(0.9, 1.55, y);

// ---- the colour of a hot body: Planck through the CIE curves (Wyman et al. 2013), as a table over 600..1800 K ----
const lobe = (x: number, m: number, s1: number, s2: number) => Math.exp(-0.5 * ((x - m) / (x < m ? s1 : s2)) ** 2);
const cie = (l: number): [number, number, number] => [
  1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2),
  0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1),
  1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8),
];
const bodyXYZ = (kelvin: number): [number, number, number] => {
  const s: [number, number, number] = [0, 0, 0];
  for (let l = 380; l <= 780; l += 5) {
    const p = 1 / (l ** 5 * (Math.exp(1.4388e7 / (l * kelvin)) - 1));
    const c = cie(l);
    for (let k = 0; k < 3; k++) s[k] += p * c[k];
  }
  return s;
};
const makeLut = () => {
  const n = 512;
  const out = new Float32Array(n * 4);
  const norm = bodyXYZ(1450)[1];
  for (let i = 0; i < n; i++) {
    const [X, Y, Z] = bodyXYZ(600 + (i / (n - 1)) * 1200).map((v) => v / norm) as [number, number, number];
    out.set([Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z), Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z), Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z), 1], i * 4);
  }
  return out;
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  // ?set={"gain":6} starts with other look values (the shot tool uses it)
  if (FRONT) Object.assign(look, { warm: 28, inflow: 0.025, inflow2: 0.022, yieldS: 0.0005 });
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

  const module = async (code: string, name: string) => {
    const m = device.createShaderModule({ code, label: name });
    const info = await m.getCompilationInfo();
    for (const msg of info.messages) console.error(`magma: ${name}:${msg.lineNum}:${msg.linePos} ${msg.type}: ${msg.message}`);
    return m;
  };
  const simModule = await module(commonCode + simCode, "sim");
  const showModule = await module(commonCode + showCode, "show");
  const postModule = await module(postCode, "post");

  // ---- the sim's memory ----
  const N = NX * NY;
  const buf = (bytes: number) => device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const zh = buf(N * 8);
  const qf = buf(N * 8);
  const prop = [buf(N * 16), buf(N * 16)];
  const velb = buf(N * 8);
  const seedBuf = buf(CAP * 16);
  const gridBuf = buf(GX * GY * 5 * 4);
  const miscBuf = buf((CAP + 1) * 4);
  const MAXSTEPS = 64;
  const simUB = device.createBuffer({ size: STRIDE * 4 * MAXSTEPS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const S_USE = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
  const texS = tex(NX, NY, "rgba32float", S_USE);
  const texE = tex(NX, NY, HDR, S_USE);
  const texR = tex(PX, PY, HDR, S_USE);
  const texR2 = tex(PX, PY, HDR, S_USE);
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  const simLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true } },
      ...[1, 2, 3, 4, 5].map((binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" as const } })),
      { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format: "rgba32float" } },
      { binding: 7, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format: HDR } },
      { binding: 8, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format: HDR } },
      { binding: 9, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format: HDR } },
    ],
  });
  const seedLayout = device.createBindGroupLayout({
    entries: [0, 1, 2].map((binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" as const } })),
  });
  const simPL = device.createPipelineLayout({ bindGroupLayouts: [simLayout, seedLayout] });
  const compute = (entryPoint: string) => device.createComputePipeline({ layout: simPL, compute: { module: simModule, entryPoint } });
  const pTerrain = compute("terrainInit");
  const pFlux = compute("flux");
  const pHeight = compute("height");
  const pAdvance = compute("advance");
  const pPack = compute("pack");
  const pSeedInit = compute("seedInit");
  const pGridClear = compute("gridClear");
  const pSeedMove = compute("seedMove");
  const pSeedCull = compute("seedCull");
  const pSeedSpawn = compute("seedSpawn");
  const pPlates = compute("plates");
  const simBG = [0, 1].map((p) =>
    device.createBindGroup({
      layout: simLayout,
      entries: [
        { binding: 0, resource: { buffer: simUB, size: 256 } },
        { binding: 1, resource: { buffer: zh } },
        { binding: 2, resource: { buffer: qf } },
        { binding: 3, resource: { buffer: prop[p] } },
        { binding: 4, resource: { buffer: prop[1 - p] } },
        { binding: 5, resource: { buffer: velb } },
        { binding: 6, resource: texS.createView() },
        { binding: 7, resource: texE.createView() },
        { binding: 8, resource: texR.createView() },
        { binding: 9, resource: texR2.createView() },
      ],
    }),
  );
  const seedBG = device.createBindGroup({
    layout: seedLayout,
    entries: [
      { binding: 0, resource: { buffer: seedBuf } },
      { binding: 1, resource: { buffer: gridBuf } },
      { binding: 2, resource: { buffer: miscBuf } },
    ],
  });

  // ---- the picture's pipelines ----
  const showLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      ...[1, 2, 3, 4, 5, 6, 7, 9].map((binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" as const } })),
      { binding: 8, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const postLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" as const } })),
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const frag = (m: GPUShaderModule, layout: GPUBindGroupLayout, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module: m, entryPoint: "vs" },
      fragment: { module: m, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: "triangle-list" },
    });
  const pMarch = frag(showModule, showLayout, "fs", HDR);
  const pGlow = frag(postModule, postLayout, "fsGlow", HDR);
  const pBlur = frag(postModule, postLayout, "fsBlur", HDR);
  const pDown = frag(postModule, postLayout, "fsDown", HDR);
  const pUp = frag(postModule, postLayout, "fsUp", HDR, ADD);
  const pFinal = frag(postModule, postLayout, "fsFinal", format);

  const draw = (enc: GPUCommandEncoder, view: GPUTextureView, pipe: GPURenderPipeline, bind: GPUBindGroup, load: GPULoadOp = "clear") => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, bind);
    p.draw(3);
    p.end();
  };
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const postBind = (ub: GPUBuffer, a: GPUTexture | GPUTextureView, b?: GPUTexture | GPUTextureView, c?: GPUTexture | GPUTextureView) => {
    const v = (t?: GPUTexture | GPUTextureView) => (t === undefined ? dummy.createView() : "createView" in t ? t.createView() : t);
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

  // the glow map: what the lava gives out, blurred three times as wide each, for the rock to be lit by
  const gtex = () => tex(GW, GH, HDR, GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const [g0, gT, gNear, gMid, gFar] = [gtex(), gtex(), gtex(), gtex(), gtex()];
  const glowUB = uniform(20);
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
  const glowPasses: [GPUTexture, GPURenderPipeline, GPUBindGroup][] = [
    [g0, pGlow, postBind(glowUB, texS, texE, lutTex)],
    [gT, pBlur, postBind(blurUB[0], g0)],
    [gNear, pBlur, postBind(blurUB[1], gT)],
    [gT, pBlur, postBind(blurUB[2], gNear)],
    [gMid, pBlur, postBind(blurUB[3], gT)],
    [gT, pBlur, postBind(blurUB[4], gMid)],
    [gFar, pBlur, postBind(blurUB[5], gT)],
  ];

  const showUB = uniform(48);
  const marchBind = device.createBindGroup({
    layout: showLayout,
    entries: [
      { binding: 0, resource: { buffer: showUB } },
      { binding: 1, resource: texS.createView() },
      { binding: 2, resource: texR.createView() },
      { binding: 3, resource: texE.createView() },
      { binding: 4, resource: gNear.createView() },
      { binding: 5, resource: gMid.createView() },
      { binding: 6, resource: gFar.createView() },
      { binding: 7, resource: lutTex.createView() },
      { binding: 8, resource: linear },
      { binding: 9, resource: texR2.createView() },
    ],
  });

  // what depends on the size of the picture
  type Pics = {
    key: string;
    hdr: GPUTexture;
    bl: GPUTexture[];
    downs: GPUBindGroup[];
    ups: GPUBindGroup[];
    final: GPUBindGroup;
    finalUB: GPUBuffer;
    w: number;
    h: number;
  };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number, cw: number, ch: number) => {
    pics?.hdr.destroy();
    pics?.bl.forEach((t) => t.destroy());
    const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const hdr = tex(w, h, HDR, R_USE);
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
      // each level adds a third less than the one it falls on, so the glow is wide but doesn't swamp the picture
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / sizes[i][0], 1 / sizes[i][1], 0, 0, 1.0, 0, 0, 0, 1 / sizes[i - 1][0], 1 / sizes[i - 1][1], 0, 0]));
      ups.push(postBind(ub, bl[i]));
    }
    const finalUB = uniform(20);
    pics = { key, hdr, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB, w, h };
    void cw;
    void ch;
  };

  // ---- camera ----
  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 20);
  camera.up.set(0, 0, 1);
  if (FRONT) camera.position.set(0.47, 0.86, 0.27);
  else camera.position.set(0.5, 0.22, 0.85);
  const controls = new OrbitControls(camera, canvas);
  if (FRONT) controls.target.set(0.5, 1.27, 0.085);
  else controls.target.set(0.5, 1.0, 0.3);
  controls.enableDamping = true;
  controls.update();
  const [right, up, back] = [new Vector3(), new Vector3(), new Vector3()];

  // ---- running the sim ----
  const U = new Float32Array(STRIDE * MAXSTEPS);
  let simTime = 0;
  let parity = 0;
  const state = { frame: 0, simTime: 0, hold: null as number | null, steps: 0 };
  const ventY = LY - 0.12;
  let frameNo = 0;
  const fillU = (slot: number, t: number, dt: number, dtf: number) => {
    const surge = (ph: number) => Math.max(0.15, 1 + look.surge * (0.7 * Math.sin(t * 0.37 + ph) + 0.5 * Math.sin(t * 0.91 + 1.3 + ph) * Math.sin(t * 0.13 + 0.4 + ph)));
    U.set(
      [
        NX, NY, 1 / NX, t,
        dt, dtf, 1, look.nu0,
        look.beta, look.gamma, look.delta0, look.floorT,
        look.tauC, look.coolCore, look.tear0, look.tear1,
        look.inflow * surge(0), FRONT ? 0.28 : trunkX(ventY) - spread(ventY), FRONT ? LY - 0.06 : ventY, 0.05,
        FRONT ? 1 : 0, look.yieldS, look.tearRate, look.cull,
        look.inflow2 * surge(2.1), FRONT ? 0.74 : trunkX(ventY) + spread(ventY), FRONT ? LY - 0.12 : ventY, frameNo,
      ],
      slot * STRIDE,
    );
  };
  const groups = [Math.ceil(NX / 8), Math.ceil(NY / 8)] as const;
  const plateGroups = [Math.ceil(PX / 8), Math.ceil(PY / 8)] as const;
  const cells = GX * GY;
  const run = (n: number, adv: number, pack: boolean) => {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    // each frame is advected in steps short enough that the lava moves under a cell in one (the carried fields get noisy otherwise)
    const m = Math.max(1, Math.ceil(adv / 0.006));
    const dtf = adv / m;
    const sub = Math.max(1, Math.ceil(dtf / 0.003));
    let slot = 0;
    for (let s = 0; s < n; s++) {
      for (let a = 0; a < m; a++) {
        simTime += dtf;
        fillU(slot, simTime, dtf / sub, dtf);
        pass.setBindGroup(0, simBG[parity], [slot * 256]);
        pass.setBindGroup(1, seedBG);
        slot++;
        pass.setPipeline(pAdvance);
        pass.dispatchWorkgroups(...groups);
        for (let k = 0; k < sub; k++) {
          pass.setPipeline(pFlux);
          pass.dispatchWorkgroups(...groups);
          pass.setPipeline(pHeight);
          pass.dispatchWorkgroups(...groups);
          state.steps++;
        }
        parity ^= 1;
      }
      // the crust: its seeds carried over the whole frame's step, thinned where crowded, born where there is room
      frameNo++;
      fillU(slot, simTime, 0, adv);
      pass.setBindGroup(0, simBG[parity ^ 1], [slot * 256]);
      pass.setBindGroup(1, seedBG);
      slot++;
      pass.setPipeline(pGridClear);
      pass.dispatchWorkgroups(Math.ceil((cells * 5) / 64));
      pass.setPipeline(pSeedMove);
      pass.dispatchWorkgroups(CAP / 64);
      pass.setPipeline(pSeedCull);
      pass.dispatchWorkgroups(CAP / 64);
      pass.setPipeline(pSeedSpawn);
      pass.dispatchWorkgroups(Math.ceil(cells / 64));
      if (pack && s === n - 1) {
        pass.setPipeline(pPlates);
        pass.dispatchWorkgroups(...plateGroups);
        pass.setPipeline(pPack);
        pass.dispatchWorkgroups(...groups);
      }
    }
    pass.end();
    device.queue.writeBuffer(simUB, 0, U, 0, slot * STRIDE);
    device.queue.submit([enc.finish()]);
  };
  const restart = async () => {
    simTime = 0;
    parity = 0;
    frameNo = 0;
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    fillU(0, 0, 0.004, 0.004);
    pass.setBindGroup(0, simBG[0], [0]);
    pass.setBindGroup(1, seedBG);
    pass.setPipeline(pTerrain);
    pass.dispatchWorkgroups(...groups);
    pass.setPipeline(pSeedInit);
    pass.dispatchWorkgroups(CAP / 64);
    pass.end();
    device.queue.writeBuffer(simUB, 0, U, 0, STRIDE);
    device.queue.submit([enc.finish()]);
    const adv = look.speed / 60;
    let left = Math.round(look.warm / adv);
    while (left > 0) {
      const n = Math.min(8, left);
      run(n, adv, false);
      left -= n;
      if (left % 80 < 8) await device.queue.onSubmittedWorkDone();
    }
    run(1, look.speed / 60, true);
    await device.queue.onSubmittedWorkDone();
  };
  await restart();

  // ---- panel ----
  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  const changed = (k: string) => {
    if (restarts.has(k as keyof Look)) void restart();
    if (k === "fov") {
      camera.fov = look.fov;
      camera.updateProjectionMatrix();
    }
  };
  for (const k of Object.keys(look) as (keyof Look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st).onChange(() => changed(k));
  }
  gui.close();

  // ---- a frame ----
  const cap = frameCap(60);
  const pw = (v: number[], at: number, arr: Float32Array) => arr.set(v, at);
  const showArr = new Float32Array(48);
  const post20 = new Float32Array(20);
  wrap.render = () => {
    if (state.hold === null && !cap()) return;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h}`;
    if (pics?.key !== key) makePics(key, w, h, cw, ch);
    const p = pics!;

    controls.update();
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(right, up, back);
    const eye = camera.position;
    const tanHalf = Math.tan((look.fov * Math.PI) / 360);
    const fa = (v: Vector3, w = 0) => [v.x, v.y, v.z, w];
    pw(fa(eye, tanHalf), 0, showArr);
    pw(fa(right), 4, showArr);
    pw(fa(up), 8, showArr);
    pw(fa(back.clone().negate()), 12, showArr);
    pw([w, h, cw / ch, performance.now() / 1000], 16, showArr);
    pw([LY, 0.76, 1 / NX, 1 / LY], 20, showArr);
    const L = new Vector3(-0.7, -0.35, 0.55).normalize();
    pw([L.x, L.y, L.z, look.key], 24, showArr);
    pw([0.55, 0.65, 1.0, look.ambient], 28, showArr);
    pw([look.merge, look.crackW, look.crackOpen, look.tauS], 32, showArr);
    pw([look.gain, look.kmin, look.kmax, look.rim], 36, showArr);
    pw([look.bevel, look.bump, look.rockGlow, look.floorT], 40, showArr);
    pw([look.sub, look.subW, look.ropes, look.ropeSq], 44, showArr);
    device.queue.writeBuffer(showUB, 0, showArr);
    post20.set([0, 0, 0, 0, 0, 0, 0, 0, 1 / GW, 1 / GH, 0, 0, look.gain, look.kmin, look.kmax, look.tauS, 0.2, 0, look.floorT, 0]);
    device.queue.writeBuffer(glowUB, 0, post20);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / cw, 1 / ch, performance.now() / 1000 % 1000, look.haze, 0, 0, 0, 0, 0, 0, 0, 0]));

    if (!state.hold) run(1, look.speed / 60, true);
    else run(1, 0.00001, true);
    state.simTime = simTime;

    const enc = device.createCommandEncoder();
    for (const [target, pipe, bind] of glowPasses) draw(enc, target.createView(), pipe, bind);
    draw(enc, p.hdr.createView(), pMarch, marchBind);
    p.downs.forEach((b, i) => draw(enc, p.bl[i].createView(), pDown, b));
    p.ups.forEach((b, i) => draw(enc, p.bl[LEVELS - 2 - i].createView(), pUp, b, "load"));
    draw(enc, context.getCurrentTexture().createView(), pFinal, p.final);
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
  // numbers from the sim, to judge it without looking: depth, temperature and age along a few rows
  const probe = async () => {
    const read = async (src: GPUBuffer, bytes: number) => {
      const dst = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(src, 0, dst, 0, bytes);
      device.queue.submit([enc.finish()]);
      await dst.mapAsync(GPUMapMode.READ);
      const out = new Float32Array(dst.getMappedRange().slice(0));
      dst.destroy();
      return out;
    };
    const a = await read(zh, N * 8);
    const p = await read(prop[parity], N * 16);
    const qq = await read(qf, N * 8);
    const rows: Record<string, number[]> = {};
    for (const y of [0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6]) {
      const j = Math.round((y / LY) * NY);
      let wet = 0, hs = 0, hm = 0, T = 0, age = 0, eps = 0;
      for (let i = 0; i < NX; i++) {
        const k = j * NX + i;
        if (a[k * 2 + 1] > 0.0015) {
          wet++;
          hs += a[k * 2 + 1];
          hm = Math.max(hm, a[k * 2 + 1]);
          T += p[k * 4];
          age += p[k * 4 + 1];
          eps += Math.max(p[k * 4 + 2], p[k * 4 + 3]);
        }
      }
      const st: number[] = [];
      for (let i = 0; i < NX; i++) if (a[(j * NX + i) * 2 + 1] > 0.0015) st.push(p[(j * NX + i) * 4 + 2]);
      st.sort((x, z) => x - z);
      const sp: number[] = [];
      for (let i = 0; i < NX; i++) { const k = j * NX + i; if (a[k * 2 + 1] > 0.0015) sp.push(Math.hypot(qq[k * 2], qq[k * 2 + 1]) / a[k * 2 + 1]); }
      sp.sort((x, z) => x - z);
      console.log('magma: row', y, 'speed p50/p90', sp[Math.floor(sp.length * 0.5)]?.toFixed(3), sp[Math.floor(sp.length * 0.9)]?.toFixed(3), 'stretch p10/p50/p90', st[Math.floor(st.length * 0.1)]?.toFixed(2), st[Math.floor(st.length * 0.5)]?.toFixed(2), st[Math.floor(st.length * 0.9)]?.toFixed(2));
      rows[y] = [wet, +(hs / Math.max(1, wet)).toFixed(4), +hm.toFixed(4), +(T / Math.max(1, wet)).toFixed(3), +(age / Math.max(1, wet)).toFixed(2), +(eps / Math.max(1, wet)).toFixed(2)];
    }
    return rows; // [wet cells across, mean depth, max depth, mean T, mean age, mean strain]
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, changed, restart, probe, render: () => wrap.render!({} as never) } });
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
