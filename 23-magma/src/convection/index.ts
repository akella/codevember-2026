// Magma convection as a living cross-section (convection.html). A real 2D Boussinesq convection at high Prandtl number
// runs on the GPU (sim.wgsl: vorticity carried and spun up by buoyancy, stream function from a multigrid Poisson solve
// each step, MacCormack advection of temperature and dyes on a 6x finer grid), heated through a floor with flaring vents
// and cooled through a roof that crusts over.
// It is shown as a block cut out of the ground (convection.wgsl): the section glows through the blackbody table, the
// side face carries the flow round the corner, the top is the lake's crust cracking over the upwellings. Then bloom and
// the finish of junction/post.wgsl.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera } from "three";
import { makeLut } from "../lut";
import simCode from "./sim.wgsl?raw";
import showCode from "./convection.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
// the flow grid (cells), and the scalars R times finer
const NX = 96;
const NY = 144;
const R = 6;
const FX = NX * R;
const FY = NY * R;
const MG = 5; // multigrid levels: 96x144 .. 6x9
const GX = 24; // glow patches
const GY = 36;
export const look = {
  gain: 16,
  kCold: 650,
  kHot: 1450,
  gamma: 1.1,
  streak: 2, // how much the dyes show in the glow
  banding: 1, // fine flow banding along the isotherms
  depth: 0.015, // how deep into the section its glow is gathered (world units)
  absorb: 0.8, // and how quickly the deeper layers fade
  solidDark: 0.5, // how much darker the solid shreds are
  buoy: 0.005, // buoyancy (cells per step^2 per unit of temperature)
  visc: 0.2, // viscosity, cells^2 per step
  diff: 0.12, // heat diffusion per step, in fine texels
  dt: 1.2,
  steps: 5, // per frame
  roofT: 0, // temperature the roof holds
  floorT: 0.8, // and the floor
  spots: 0.5, // how much hotter the vents in the floor are
  cool: 0.00001, // loss of heat through the whole melt, per step
  heat: 0.02, // how fast the layer on the floor takes the floor's temperature
  chill: 0.01, // and the layer under the roof the roof's
  layer: 0.012, // how thick those layers are (of the height)
  noSlip: 1, // walls that hold the melt (1) or let it slide (0)
  floorNoise: 0.15,
  floorFreq: 7,
  solidRate: 0.05,
  meltRate: 0.03,
  solidus: 0.3,
  melt: 0.55,
  inject: 0.25,
  crustRelax: 0.05,
  crustT: 0.4,
  crustMax: 60,
  crackW: 0.035,
  plates: 13,
  jag: 0.4,
  albedo: 0.03,
  rough: 0.4,
  rockGlow: 1,
  sky: 0.6,
  key: 0.25,
  keyAz: 140,
  keyEl: 35,
  groundGlow: 40,
  fov: 30,
  exposure: 1,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.5,
  warm: 5000, // steps run before the first frame
  debug: 0,
  cycles: 1, // multigrid V-cycles per solve
};
const ranges: Record<string, [number, number, number]> = {
  gain: [0.5, 80, 0.1], kCold: [500, 1000, 5], kHot: [1000, 1800, 5], gamma: [0.3, 3, 0.01], streak: [0, 4, 0.01], banding: [0, 3, 0.01], depth: [0, 0.2, 0.001], absorb: [0, 3, 0.01], solidDark: [0, 1.5, 0.01],
  buoy: [0.00002, 0.01, 0.00001], visc: [0, 0.24, 0.001], diff: [0.01, 0.24, 0.001], dt: [0.1, 3, 0.01], steps: [0, 8, 1], floorNoise: [0, 0.6, 0.01], roofT: [-1, 0.5, 0.01], floorT: [0, 1.5, 0.01], spots: [0, 1, 0.01], cool: [0, 0.005, 0.00001], heat: [0, 0.2, 0.001], chill: [0, 0.2, 0.001], layer: [0.002, 0.06, 0.001], noSlip: [0, 1, 1], floorFreq: [1, 30, 0.1],
  solidRate: [0, 0.5, 0.001], meltRate: [0, 0.3, 0.001], solidus: [0, 1, 0.01], melt: [0, 1, 0.01], inject: [0, 1, 0.01], crustRelax: [0.001, 0.5, 0.001],
  crustT: [0, 1, 0.01], crustMax: [4, 120, 1], crackW: [0.005, 0.3, 0.001], plates: [1, 40, 0.1], jag: [0, 1, 0.01],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], rockGlow: [0, 5, 0.01], sky: [0, 5, 0.01], key: [0, 5, 0.01], keyAz: [-180, 180, 1], keyEl: [3, 89, 1],
  groundGlow: [0, 5, 0.01], fov: [10, 90, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], warm: [0, 5000, 1], debug: [0, 2, 1], cycles: [1, 6, 1],
};
// the block, in world units (z up): the cell is W wide and H tall, D deep, on a floor of rock F thick
const BW = (NX / NY) * 1.0;
const BH = 1.0;
const BD = 0.32;
const BF = 0.07;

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
  const device = await adapter.requestDevice({ requiredFeatures: ["float32-filterable"] });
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
  const [mgPart, fieldPart] = simCode.split("// ---- the fields ----");
  const consts = `const NX = ${NX}u;\nconst NY = ${NY}u;\nconst R = ${R}u;\nconst FX = ${FX}u;\nconst FY = ${FY}u;\n`;
  const mgm = await module(mgPart, "mg");
  // the field part needs the noise helpers and the struct-free bits only; prepend the sizes
  const fm = await module(consts + fieldPart, "fields");
  const sm = await module(showCode, "show");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const S_USE = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const F0 = tex(FX, FY, "rgba32float", S_USE);
  const F1 = tex(FX, FY, "rgba32float", S_USE);
  const F2 = tex(FX, FY, "rgba32float", S_USE);
  const V = tex(NX + 1, NY + 1, "rgba32float", S_USE);
  const Wa = tex(NX + 1, NY + 1, "r32float", S_USE);
  const Wb = tex(NX + 1, NY + 1, "r32float", S_USE);
  const G = tex(GX, GY, "rgba32float", S_USE);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  // multigrid storage: every level of a field one after another
  const lv: { nx: number; ny: number; off: number }[] = [];
  let total = 0;
  for (let l = 0; l < MG; l++) {
    const nx = NX >> l;
    const ny = NY >> l;
    lv.push({ nx, ny, off: total });
    total += (nx + 1) * (ny + 1);
  }
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const buf = (bytes: number, usage = SB) => device.createBuffer({ size: bytes, usage });
  const psi = buf(total * 4);
  const rhs = buf(total * 4);
  const resid = buf(total * 4);
  const crust = buf(FX * 2 * 16);
  // level parameters, one slot (256 bytes) per level and colour
  const lvUB = buf(MG * 2 * 256, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  for (let l = 0; l < MG; l++)
    for (let c = 0; c < 2; c++) {
      const a = new ArrayBuffer(32);
      const ui = new Uint32Array(a);
      const f = new Float32Array(a);
      const co = lv[Math.min(l + 1, MG - 1)];
      ui.set([lv[l].nx, lv[l].ny, lv[l].off, c, co.nx, co.ny, co.off]);
      f[7] = 4 ** l;
      device.queue.writeBuffer(lvUB, (l * 2 + c) * 256, a);
    }
  const C = GPUShaderStage.COMPUTE;
  const mgLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: C, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 32 } },
      { binding: 1, visibility: C, buffer: { type: "storage" } },
      { binding: 2, visibility: C, buffer: { type: "storage" } },
      { binding: 3, visibility: C, buffer: { type: "storage" } },
    ],
  });
  const mgPipe = (entryPoint: string) => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [mgLayout] }), compute: { module: mgm, entryPoint } });
  const pSmooth = mgPipe("mgSmooth");
  const pResid = mgPipe("mgResid");
  const pRestrict = mgPipe("mgRestrict");
  const pProlong = mgPipe("mgProlong");
  const mgBind = (phi: GPUBuffer) =>
    device.createBindGroup({
      layout: mgLayout,
      entries: [
        { binding: 0, resource: { buffer: lvUB, size: 32 } },
        { binding: 1, resource: { buffer: phi } },
        { binding: 2, resource: { buffer: rhs } },
        { binding: 3, resource: { buffer: resid } },
      ],
    });
  const bgPsi = mgBind(psi);

  // the field kernels, each with its own bind group (auto layouts)
  const SU = buf(96, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  type Res = Record<number, GPUBindingResource>;
  const kernel = (m: GPUShaderModule, entryPoint: string, res: Res) => {
    const pipeline = device.createComputePipeline({ layout: "auto", compute: { module: m, entryPoint } });
    const bg = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: Object.entries(res).map(([b, resource]) => ({ binding: +b, resource })) });
    return { pipeline, bg };
  };
  const v = (t: GPUTexture) => t.createView();
  const kInit = kernel(fm, "kInit", { 0: { buffer: SU }, 3: v(F0) });
  const kOmega = [
    kernel(fm, "kOmega", { 0: { buffer: SU }, 1: v(F0), 4: v(V), 6: linear, 7: { buffer: rhs }, 8: { buffer: psi }, 10: v(Wa), 11: v(Wb) }),
    kernel(fm, "kOmega", { 0: { buffer: SU }, 1: v(F0), 4: v(V), 6: linear, 7: { buffer: rhs }, 8: { buffer: psi }, 10: v(Wb), 11: v(Wa) }),
  ];
  const kVel = kernel(fm, "kVel", { 0: { buffer: SU }, 5: v(V), 8: { buffer: psi } });
  const kAdvF = kernel(fm, "kAdvF", { 0: { buffer: SU }, 1: v(F0), 3: v(F1), 4: v(V), 6: linear });
  const kAdvB = kernel(fm, "kAdvB", { 0: { buffer: SU }, 1: v(F0), 2: v(F1), 3: v(F2), 4: v(V), 6: linear });
  const kDiff = kernel(fm, "kDiff", { 0: { buffer: SU }, 1: v(F2), 3: v(F0) });
  const kCrust = kernel(fm, "kCrust", { 0: { buffer: SU }, 1: v(F0), 4: v(V), 6: linear, 9: { buffer: crust } });
  const kCrustCopy = kernel(fm, "kCrustCopy", { 9: { buffer: crust } });
  const kCrustInit = kernel(fm, "kCrustInit", { 9: { buffer: crust } });

  // the picture
  const UB = buf(52 * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const kGlow = kernel(sm, "kGlow", { 0: { buffer: UB }, 1: v(F0), 2: v(lutTex), 3: linear, 6: v(G) });
  const pMain = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: sm, entryPoint: "vsFull" },
    fragment: { module: sm, entryPoint: "fsMain", targets: [{ format: HDR }] },
    primitive: { topology: "triangle-list" },
  });
  const bgMain = device.createBindGroup({
    layout: pMain.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: UB } },
      { binding: 1, resource: v(F0) },
      { binding: 2, resource: v(lutTex) },
      { binding: 3, resource: linear },
      { binding: 4, resource: { buffer: crust } },
      { binding: 5, resource: v(G) },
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
  const postPipe = (entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [postLayout] }),
      vertex: { module: pm, entryPoint: "vs" },
      fragment: { module: pm, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: "triangle-list" },
    });
  const pDown = postPipe("fsDown", HDR);
  const pUp = postPipe("fsUp", HDR, ADD);
  const pFinal = postPipe("fsFinal", format);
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
  camera.position.set(0.95, -2.65, 1.75);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.04, 0.12, 0.43);
  controls.enableDamping = true;
  controls.update();
  const vp = new Matrix4();
  const proj = new Matrix4();
  const ivp = new Matrix4();

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  const state = { frame: 0, simTime: 0, steps: 0 };
  const writeSim = () => {
    device.queue.writeBuffer(
      SU,
      0,
      new Float32Array([
        look.buoy, look.dt, look.diff, state.steps * look.dt,
        look.floorNoise, look.floorFreq, look.solidRate, look.meltRate,
        look.solidus, look.melt, look.inject, look.crustRelax,
        look.crustT, look.crustMax, 0.37, look.visc,
        look.roofT, look.floorT, look.spots, look.cool,
        look.heat, look.chill, look.layer, look.noSlip,
      ]),
    );
  };
  const wg = (n: number, s = 8) => Math.ceil(n / s);
  const run = (pass: GPUComputePassEncoder, k: { pipeline: GPUComputePipeline; bg: GPUBindGroup }, x: number, y = 1, s = 8) => {
    pass.setPipeline(k.pipeline);
    pass.setBindGroup(0, k.bg);
    pass.dispatchWorkgroups(wg(x, s), y === 1 ? 1 : wg(y, s));
  };
  const mg = (pass: GPUComputePassEncoder, p: GPUComputePipeline, bg: GPUBindGroup, l: number, c: number, nodesOf = l) => {
    pass.setPipeline(p);
    pass.setBindGroup(0, bg, [(l * 2 + c) * 256]);
    pass.dispatchWorkgroups(wg(lv[nodesOf].nx + 1), wg(lv[nodesOf].ny + 1));
  };
  const smooth = (pass: GPUComputePassEncoder, bg: GPUBindGroup, l: number, n: number) => {
    for (let i = 0; i < n; i++) {
      mg(pass, pSmooth, bg, l, 0);
      mg(pass, pSmooth, bg, l, 1);
    }
  };
  const vcycle = (pass: GPUComputePassEncoder, bg: GPUBindGroup) => {
    for (let l = 0; l < MG - 1; l++) {
      smooth(pass, bg, l, 1);
      mg(pass, pResid, bg, l, 0);
      mg(pass, pRestrict, bg, l, 0, l + 1);
    }
    smooth(pass, bg, MG - 1, 6);
    for (let l = MG - 2; l >= 0; l--) {
      mg(pass, pProlong, bg, l, 0);
      smooth(pass, bg, l, 1);
    }
  };
  const simStep = (pass: GPUComputePassEncoder) => {
    run(pass, kOmega[state.steps & 1], NX + 1, NY + 1);
    state.steps++;
    for (let c = 0; c < look.cycles; c++) vcycle(pass, bgPsi);
    run(pass, kVel, NX + 1, NY + 1);
    run(pass, kAdvF, FX, FY);
    run(pass, kAdvB, FX, FY);
    run(pass, kDiff, FX, FY);
    run(pass, kCrust, FX, 1, 64);
    run(pass, kCrustCopy, FX, 1, 64);
  };
  const simulate = (enc: GPUCommandEncoder, n: number) => {
    const pass = enc.beginComputePass();
    for (let i = 0; i < n; i++) simStep(pass);
    pass.end();
  };

  // start: a noisy layer, then run it on until the convection has forgotten how it began
  let warming = true;
  const warmUp = async () => {
    writeSim();
    let enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    run(pass, kInit, FX, FY);
    run(pass, kCrustInit, FX, 1, 64);
    pass.end();
    device.queue.submit([enc.finish()]);
    const chunk = 25;
    for (let done = 0; done < look.warm; done += chunk) {
      writeSim();
      enc = device.createCommandEncoder();
      simulate(enc, chunk);
      device.queue.submit([enc.finish()]);
      if ((done / chunk) % 4 === 3) await device.queue.onSubmittedWorkDone();
    }
    await device.queue.onSubmittedWorkDone();
    warming = false;
  };
  const warmed = warmUp();

  const arr = new Float32Array(52);
  let last = performance.now();
  wrap.render = () => {
    if (warming) return;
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
    proj.copy(camera.projectionMatrix);
    const e = proj.elements;
    for (let c = 0; c < 4; c++) e[c * 4 + 2] = 0.5 * e[c * 4 + 2] + 0.5 * e[c * 4 + 3];
    vp.multiplyMatrices(proj, camera.matrixWorldInverse);
    ivp.copy(vp).invert();
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    arr.set(ivp.elements, 0);
    arr.set([camera.position.x, camera.position.y, camera.position.z, state.simTime], 16);
    arr.set([look.gain, look.kCold, look.kHot, look.gamma], 20);
    arr.set([look.albedo, look.rough, look.rockGlow, look.sky], 24);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 28);
    arr.set([BW, BH, BD, BF], 32);
    arr.set([look.crackW, look.plates, look.streak, look.solidDark], 36);
    arr.set([1 / w, 1 / h, look.groundGlow, look.jag], 40);
    arr.set([look.debug, 0, 0, 0], 44);
    arr.set([look.banding, look.depth, look.absorb, 0], 48);
    device.queue.writeBuffer(UB, 0, arr);
    writeSim();
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / w, 1 / h, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const n = Math.round(look.steps);
    simulate(enc, n);
    const gp = enc.beginComputePass();
    run(gp, kGlow, GX, GY);
    gp.end();
    const draw = (target: GPUTexture, pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear") => {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(3);
      r.end();
    };
    draw(p.hdr, pMain, bgMain);
    p.downs.forEach((b, i) => draw(p.bl[i], pDown, b));
    p.ups.forEach((b, i) => draw(p.bl[LEVELS - 2 - i], pUp, b, "load"));
    const fr = enc.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    fr.setPipeline(pFinal);
    fr.setBindGroup(0, p.final);
    fr.draw(3);
    fr.end();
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
    await warmed;
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  // the largest speed in the flow (cells per step) and the range of temperature, read back
  const probe = async () => {
    const read = async (t: GPUTexture, w: number, h: number) => {
      const bpr = Math.ceil((w * 16) / 256) * 256;
      const b = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: bpr }, [w, h]);
      device.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ);
      const f = new Float32Array(b.getMappedRange().slice(0));
      b.destroy();
      return { f, stride: bpr / 4 };
    };
    const vv = await read(V, NX + 1, NY + 1);
    let umax = 0;
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) umax = Math.max(umax, Math.hypot(vv.f[j * vv.stride + i * 4], vv.f[j * vv.stride + i * 4 + 1]));
    const ff = await read(F0, FX, FY);
    let tmin = 9, tmax = -9, tsum = 0, smax = 0;
    for (let j = 0; j < FY; j += 4)
      for (let i = 0; i < FX; i += 4) {
        const T = ff.f[j * ff.stride + i * 4];
        tmin = Math.min(tmin, T);
        tmax = Math.max(tmax, T);
        tsum += T;
        smax = Math.max(smax, ff.f[j * ff.stride + i * 4 + 3]);
      }
    const cb = device.createBuffer({ size: FX * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const ce = device.createCommandEncoder();
    ce.copyBufferToBuffer(crust, 0, cb, 0, FX * 16);
    device.queue.submit([ce.finish()]);
    await cb.mapAsync(GPUMapMode.READ);
    const cf = new Float32Array(cb.getMappedRange().slice(0));
    cb.destroy();
    const col = (k: number) => Array.from({ length: 16 }, (_, i) => +cf[i * Math.floor(FX / 16) * 4 + k].toFixed(3));
    return { crustX: col(0), crustC: col(1), crustT: col(2), crustDiv: col(3), umax, tmin, tmax, tmean: tsum / ((FX / 4) * (FY / 4)), smax, steps: state.steps };
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, probe } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 20_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
