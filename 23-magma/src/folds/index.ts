// Pāhoehoe folding out of a gap in black rock (folds.html). Every frame the lava's skin is evaluated over a field texture
// from an analytic flow and its deformation (folds.wgsl): ropes where it is squeezed, cracks where it is stretched, the
// temperature from its age. A grid mesh is lifted by the field and the rock (baked once), lit by the blurred glow, then
// bloom and the finish of junction/post.wgsl. Loops exactly every `period` seconds.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera } from "three";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import foldsCode from "./folds.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const HDIM = [1440, 1840]; // as in folds.wgsl
const FDIM = [1536, 1920];
const GDIM = [256, 320];
export const look = {
  gain: 16,
  kFresh: 1250, // kelvin of the skin as it forms
  kCore: 1230, // of the lava under it, in grooves and cracks
  kEnv: 640, // what the skin cools toward
  tSkin: 7, // seconds for the skin to cool
  kGroove: 1040, // what the grooves and cracks cool toward
  tGroove: 15,
  tCrack: 40,
  period: 30, // seconds of the loop
  gap: 0.05, // half width of the gap
  fan: 7, // how fast the fan widens
  slow: 0.8, // how much it slows beyond the widening
  edges: 0.35, // how much slower at the edges
  lanes: 0.08, // faster lanes in the flow
  speed: 0.03, // in the gap, units a second
  skinAt: -0.1, // where the skin forms (y; the gap opens at 0)
  mouth: 0.05, // rounding of the mouth
  meander: 0.03,
  lambda0: 0.006, // wavelength of the first folds
  ratio: 2.5, // of the wavelengths of the next folds
  age0: 0.8, // seconds before the first folds
  foldAmp: 1,
  cap: 0.5, // most height for a wavelength
  warp: 1.5,
  octaves: 3,
  lean: 0.55, // how far the crests lean downstream (0 upright)
  creaseP: 0.4, // exponent of the lobe profile: lower is fuller lobes, tighter creases
  hotW: 0.0004, // half width of the hot line deep in a crease
  wallDepth: 0.0011, // how far up the crease walls the glow reaches
  tuck: 0.75, // shadow under the overhang of each crest
  splits: 0.5, // crests split open where the skin is stretched sideways
  brittle: 12, // seconds before the skin cracks instead of thinning
  crackSp: 0.4,
  yieldS: 0.1,
  crackShare: 0.05,
  crackDepth: 0.0015,
  albedo: 0.03,
  rough: 0.32,
  rockGlow: 1,
  sky: 1,
  key: 0.5,
  keyAz: -90,
  keyEl: 25,
  fog: 0.3,
  grooveSharp: 5,
  grooveLight: 0.7,
  silver: 1,
  slope: 0.05,
  debug: 0,
  fov: 40,
  exposure: 1,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.5,
  mesh: 1.5,
};
const ranges: Record<string, [number, number, number]> = {
  gain: [0.5, 80, 0.1], kFresh: [800, 1700, 5], kCore: [800, 1700, 5], kEnv: [500, 1000, 5], tSkin: [0.3, 40, 0.1], kGroove: [600, 1300, 5], tGroove: [1, 200, 1], tCrack: [1, 200, 1], period: [5, 120, 1],
  gap: [0.01, 0.15, 0.001], fan: [0, 15, 0.1], slow: [0, 5, 0.01], edges: [0, 0.65, 0.01], lanes: [0, 0.3, 0.001], speed: [0.002, 0.2, 0.001], skinAt: [-0.16, 0.1, 0.001], mouth: [0.005, 0.2, 0.001], meander: [0, 0.2, 0.001],
  lambda0: [0.001, 0.03, 0.0005], ratio: [1.3, 3.5, 0.01], age0: [0.2, 30, 0.1], foldAmp: [0, 2, 0.01], cap: [0, 1, 0.01], warp: [0, 2, 0.01], octaves: [0, 5, 1], lean: [0, 1, 0.01], creaseP: [0.15, 1.5, 0.01], hotW: [0.0001, 0.002, 0.00005], wallDepth: [0.0002, 0.01, 0.0001], tuck: [0, 1, 0.01], splits: [0, 2, 0.01],
  brittle: [0, 60, 0.1], crackSp: [0.03, 0.5, 0.005], yieldS: [0, 2, 0.01], crackShare: [0, 1, 0.01], crackDepth: [0, 0.01, 0.0001],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], rockGlow: [0, 5, 0.01], sky: [0, 5, 0.01], key: [0, 5, 0.01], keyAz: [-180, 180, 1], keyEl: [3, 89, 1], fog: [0, 2, 0.01],
  grooveSharp: [0.5, 20, 0.1], grooveLight: [0, 2, 0.01], silver: [0, 3, 0.01], slope: [0, 0.3, 0.001], debug: [0, 1, 1],
  fov: [10, 90, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], mesh: [0.2, 2, 0.05],
};

// the flow of folds.wgsl on the CPU, for what is the same everywhere: where each fold octave starts on the axis, its strain
// there and its whole number of folds a loop, and the stretch across when the skin turns brittle
const flowConsts = () => {
  const e = look.mouth, a = look.fan, c = look.slow, V0 = look.speed, w0 = look.gap;
  const hsm = (y: number) => 0.5 * (Math.sqrt(y * y + e * e) + y);
  const Wd = (y: number) => w0 * (1 + a * hsm(y));
  const cxd = (y: number) => look.meander * Math.sin(2.3 * y + 0.4) * hsm(y);
  const vAxis = (y: number) => V0 / ((1 + a * hsm(y)) * (1 + c * hsm(y)));
  const prof = (q: number) => {
    const qc = Math.min(1.2, Math.max(-1.2, q));
    return 1 - look.edges * qc * qc + look.lanes * (0.6 * Math.sin(4.7 * qc + 0.8) + 0.4 * Math.sin(10.3 * qc + 2.1)) * (1 - 0.5 * qc * qc);
  };
  const Tc = (y: number) => {
    const S = Math.sqrt(y * y + e * e);
    const Ih = 0.5 * (0.5 * y * y + 0.5 * (y * S + e * e * Math.asinh(y / e)));
    const Ih2 = 0.25 * ((2 / 3) * y * y * y + e * e * y + (2 / 3) * S * S * S);
    return (y + (a + c) * Ih + a * c * Ih2) / V0;
  };
  const t0 = Tc(look.skinAt);
  const matX = (x: number, y: number) => {
    const q = (x - cxd(y)) / Wd(y);
    return [(-V0 * (Tc(y) - t0)) / prof(q), w0 * q];
  };
  const strain = (x: number, y: number) => {
    const d = 0.0015;
    const [a1, b1] = matX(x + d, y), [a2, b2] = matX(x - d, y), [a3, b3] = matX(x, y + d), [a4, b4] = matX(x, y - d);
    const gx = [(a1 - a2) / (2 * d), (b1 - b2) / (2 * d)];
    const gy = [(a3 - a4) / (2 * d), (b3 - b4) / (2 * d)];
    const A = gx[0] ** 2 + gx[1] ** 2, B = gx[0] * gy[0] + gx[1] * gy[1], C = gy[0] ** 2 + gy[1] ** 2;
    const m = 0.5 * (A + C), r = Math.sqrt(0.25 * (A - C) ** 2 + B * B);
    return { ec: 0.5 * Math.log(m + r), et: -0.5 * Math.log(Math.max(m - r, 1e-8)) };
  };
  const axisAt = (age: number) => {
    let y = look.skinAt + age * V0 * 0.5;
    for (let k = 0; k < 8; k++) y -= (Tc(y) - t0 - age) * vAxis(y);
    return y;
  };
  const octs = Array.from({ length: 5 }, (_, i) => {
    const lam = look.lambda0 * look.ratio ** i;
    const age = look.age0 * look.ratio ** (2 * i);
    const y = axisAt(age);
    return { lam, age, n: Math.max(1, Math.round((vAxis(y) * look.period) / lam)), ec: strain(cxd(y), y).ec, qs: Wd(y) / (2.5 * lam) };
  });
  const yb = axisAt(look.brittle);
  return { octs, etB: strain(cxd(yb), yb).et };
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
  const fm = await module(commonCode + foldsCode, "folds");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const texRock = tex(HDIM[0], HDIM[1], "r32float", R_USE);
  const texAO = tex(HDIM[0], HDIM[1], "rgba8unorm", R_USE);
  const texFH = tex(FDIM[0], FDIM[1], "rgba32float", R_USE);
  const texFN = tex(FDIM[0], FDIM[1], "rgba32float", R_USE);
  const texFB = tex(FDIM[0], FDIM[1], HDR, R_USE);
  const glowA = tex(GDIM[0], GDIM[1], HDR, R_USE);
  const glowB = tex(GDIM[0], GDIM[1], HDR, R_USE);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const VF = GPUShaderStage.VERTEX | F;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, texture: { sampleType: "float" } },
      { binding: 2, visibility: VF, sampler: { type: "filtering" } },
      ...[3, 4, 5, 6, 7, 8].map((binding) => ({ binding, visibility: VF, texture: { sampleType: "float" as const } })),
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
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, vert: string, entryPoint: string, fmts: GPUTextureFormat[], blend?: GPUBlendState, depth = false) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: fmts.map((format) => ({ format, blend })) },
      primitive: { topology: "triangle-list" },
      depthStencil: depth ? { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" } : undefined,
    });
  const pRock = pipe(fm, layout, "vsFull", "fsBakeRock", ["r32float"]);
  const pAO = pipe(fm, layout, "vsFull", "fsBakeAO", ["rgba8unorm"]);
  const pField = pipe(fm, layout, "vsFull", "fsField", ["rgba32float", HDR]);
  const pGrad = pipe(fm, layout, "vsFull", "fsGrad", ["rgba32float"]);
  const pEmit = pipe(fm, layout, "vsFull", "fsEmit", [HDR]);
  const pBlurH = pipe(fm, layout, "vsFull", "fsBlurH", [HDR]);
  const pBlurV = pipe(fm, layout, "vsFull", "fsBlurV", [HDR]);
  const pBlurH2 = pipe(fm, layout, "vsFull", "fsBlurH2", [HDR]);
  const pBlurV2 = pipe(fm, layout, "vsFull", "fsBlurV2", [HDR]);
  const pGround = pipe(fm, layout, "vsGround", "fsGround", [HDR], undefined, true);
  const pDown = pipe(pm, postLayout, "vs", "fsDown", [HDR]);
  const pUp = pipe(pm, postLayout, "vs", "fsUp", [HDR], ADD);
  const pFinal = pipe(pm, postLayout, "vs", "fsFinal", [format]);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const NU = 112;
  const UB = uniform(NU);
  type T6 = [GPUTexture, GPUTexture, GPUTexture, GPUTexture, GPUTexture, GPUTexture];
  const bind = (t: Partial<T6>) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: UB } },
        { binding: 1, resource: lutTex.createView() },
        { binding: 2, resource: linear },
        ...[0, 1, 2, 3, 4, 5].map((i) => ({ binding: i + 3, resource: (t[i] ?? dummy).createView() })),
      ],
    });
  // rock, ao, field height, field (height + gradient), field (age, groove, crack, light), glow
  const bgNone = bind([]);
  const bgAO = bind([texRock]);
  const bgGrad = bind([undefined, undefined, texFH]);
  const bgEmit = bind([texRock, undefined, undefined, texFN, texFB]);
  const bgBlurH = bind([undefined, undefined, undefined, undefined, undefined, glowA]);
  const bgBlurV = bind([undefined, undefined, undefined, undefined, undefined, glowB]);
  const bgMain = bind([texRock, texAO, texFH, texFN, texFB, glowA]);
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

  type Pics = { key: string; all: GPUTexture[]; hdr: GPUTexture; depth: GPUTexture; bl: GPUTexture[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const hdr = tex(w, h, HDR, R_USE);
    const depth = tex(w, h, "depth24plus", GPUTextureUsage.RENDER_ATTACHMENT);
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
    pics = { key, all: [hdr, depth, ...bl], hdr, depth, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 30);
  camera.up.set(0, 0, 1);
  camera.position.set(0.0, 0.95, 0.62);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.0, 0.25, 0.0);
  controls.enableDamping = true;
  controls.update();
  const vp = new Matrix4();
  const proj = new Matrix4();

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  const state = { frame: 0, simTime: 0 };
  const arr = new Float32Array(NU);
  let bakeKey = "";
  let last = performance.now();
  wrap.render = (props?: { playhead?: number; exporting?: boolean }) => {
    const now = performance.now();
    state.simTime += Math.min(0.05, (now - last) / 1000);
    last = now;
    // when ssam records, follow its playhead so the film is the loop
    const t = props?.exporting && props.playhead !== undefined ? props.playhead * look.period : state.simTime % look.period;
    const [w, h] = [canvas.width, canvas.height];
    if (pics?.key !== `${w} ${h}`) makePics(`${w} ${h}`, w, h);
    const p = pics!;
    controls.update();
    camera.fov = look.fov;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // three's clip depth runs -1..1, WebGPU's 0..1
    proj.copy(camera.projectionMatrix);
    const e = proj.elements;
    for (let c = 0; c < 4; c++) e[c * 4 + 2] = 0.5 * e[c * 4 + 2] + 0.5 * e[c * 4 + 3];
    vp.multiplyMatrices(proj, camera.matrixWorldInverse);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    const nx = Math.round(900 * look.mesh);
    const ny = Math.round(1150 * look.mesh);
    arr.set(vp.elements, 0);
    arr.set([camera.position.x, camera.position.y, camera.position.z, t], 16);
    arr.set([look.gain, look.kFresh, look.kCore, look.kEnv], 20);
    arr.set([look.tSkin, look.tGroove, look.tCrack, look.period], 24);
    arr.set([look.gap, look.fan, look.slow, look.edges], 28);
    arr.set([look.speed, look.skinAt, look.mouth, look.meander], 32);
    arr.set([look.lambda0, look.ratio, look.age0, look.foldAmp], 36);
    arr.set([look.cap, look.warp, look.octaves, look.lean], 40);
    arr.set([look.crackSp, look.yieldS, look.crackShare, look.crackDepth], 44);
    arr.set([look.albedo, look.rough, look.rockGlow, look.sky], 48);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 52);
    arr.set([look.fog, look.grooveSharp, look.grooveLight, look.silver], 56);
    arr.set([nx, ny, look.debug, look.slope], 60);
    const fc = flowConsts();
    arr.set([look.kGroove, look.brittle, look.lanes, fc.etB], 64);
    fc.octs.forEach((o, i) => {
      arr.set([o.lam, o.age, o.n, o.ec], 68 + 4 * i);
      arr.set([o.qs, 0, 0, 0], 88 + 4 * i);
    });
    arr.set([look.creaseP, look.hotW, look.wallDepth, look.tuck], 108);
    arr[89] = look.splits; // (octB[0].y)
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / w, 1 / h, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const draw = (targets: GPUTexture[], pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear", n = 3, depth?: GPUTexture) => {
      const r = enc.beginRenderPass({
        colorAttachments: targets.map((tg) => ({ view: tg.createView(), loadOp: load, storeOp: "store" as const, clearValue: [0.004, 0.004, 0.006, 1] })),
        depthStencilAttachment: depth ? { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } : undefined,
      });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(n);
      r.end();
    };
    // the rock, once (and again when the shape of the flow changes)
    const bk = `${look.gap} ${look.fan} ${look.mouth} ${look.meander} ${look.slope}`;
    if (bk !== bakeKey) {
      draw([texRock], pRock, bgNone);
      draw([texAO], pAO, bgAO);
      bakeKey = bk;
    }
    draw([texFH, texFB], pField, bgNone);
    draw([texFN], pGrad, bgGrad);
    draw([glowA], pEmit, bgEmit);
    draw([glowB], pBlurH, bgBlurH);
    draw([glowA], pBlurV, bgBlurV);
    draw([glowB], pBlurH2, bgBlurH);
    draw([glowA], pBlurV2, bgBlurV);
    draw([p.hdr], pGround, bgMain, "clear", 6 * (nx - 1) * (ny - 1), p.depth);
    p.downs.forEach((b, i) => draw([p.bl[i]], pDown, b));
    p.ups.forEach((b, i) => draw([p.bl[LEVELS - 2 - i]], pUp, b, "load"));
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
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, probe: async () => ({}) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: look.period * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
