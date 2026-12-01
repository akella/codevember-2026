// The magma torus (torus.html): a ring of molten rock whose skin circulates round the tube, from a source line on the
// outer equator to a trench in the hole. The pattern of the skin is baked once over its material coordinates; every frame
// the skin over (u, v) is worked out from the age at each place (torus.wgsl fsSurf), its light blurred down for the rock to
// be lit by, then a grid mesh of the torus is lifted and shaded, then bloom and the finish of junction/post.wgsl.
// The loop is exact: everything is periodic in the phase of the loop, and the camera sways (or turns whole turns) with it.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera } from "three";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import torusCode from "./torus.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const MW = 4096; // the baked pattern, MW x MW/2
const SDIM = [3072, 1152]; // the skin now, round the ring x round the tube
const GLOWS = 4; // halvings of the skin's light
export const look = {
  loop: 10, // seconds
  gain: 16,
  kmin: 900,
  kmax: 1220,
  melt: 1.2, // temperature of the fresh melt (1 = kmax)
  R: 1,
  r: 0.42,
  tilt: 72, // of the ring, degrees
  src: 25, // degrees up from the outer equator, where the melt wells up
  camRoll: -20, // degrees, the picture turned
  fill: 1, // age at the sink, in loops
  slow: 0.1, // how much it slows toward the sink
  twist: 0.15, // turns round the ring over the trip
  wave: 0.16, // of the source line, radians
  thick: 0.03,
  crackW: 0.05, // in plate cells
  onset: 0.06, // of the trip
  cool: 0.22, // of the trip
  ridge: 0.012,
  trench: 0.03,
  folds: 0.018,
  foldK: 22, // folds per loop
  plates: 7, // per unit
  fineCracks: 1,
  spreadVar: 0.15,
  albedo: 0.03,
  rough: 0.35,
  rockGlow: 1,
  across: 1,
  sky: 0.6,
  key: 0.18,
  keyAz: 200,
  keyEl: 35,
  auto: 1, // camera moves with the loop
  turns: 0, // whole turns of the camera per loop
  sway: 10, // degrees, when not turning
  az: -40,
  elev: 18,
  dist: 7.7,
  fov: 32,
  exposure: 1,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.5,
  mesh: 1,
};
const ranges: Record<string, [number, number, number]> = {
  loop: [3, 40, 0.5], gain: [0.5, 80, 0.1], kmin: [500, 1100, 5], kmax: [1000, 1800, 5], melt: [0.5, 1.5, 0.01], R: [0.5, 2, 0.01], r: [0.1, 0.9, 0.01], tilt: [-90, 90, 1], src: [-90, 90, 1], camRoll: [-90, 90, 1],
  fill: [0.2, 1, 0.01], slow: [0, 0.6, 0.005], twist: [-1, 1, 0.01], wave: [0, 0.6, 0.01], thick: [0, 0.06, 0.0005], crackW: [0.005, 0.2, 0.001], onset: [0, 0.4, 0.005], cool: [0.02, 1, 0.005],
  ridge: [0, 0.05, 0.0005], trench: [0, 0.1, 0.001], folds: [0, 0.03, 0.0002], foldK: [4, 200, 1], plates: [2, 30, 0.1], fineCracks: [0, 1, 0.01], spreadVar: [0, 0.4, 0.01],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], rockGlow: [0, 5, 0.01], across: [0, 5, 0.01], sky: [0, 5, 0.01], key: [0, 5, 0.01], keyAz: [-180, 180, 1], keyEl: [-89, 89, 1],
  auto: [0, 1, 1], turns: [0, 3, 1], sway: [0, 90, 1], az: [-180, 180, 1], elev: [-89, 89, 1], dist: [2, 15, 0.05], fov: [10, 90, 0.5],
  exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], mesh: [0.2, 2, 0.05],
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
  const tm = await module(commonCode + torusCode, "torus");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number, sampleCount = 1) => device.createTexture({ size: [w, h], format: fmt, usage, sampleCount });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const texM = tex(MW, MW / 2, HDR, R_USE);
  const texA = tex(SDIM[0], SDIM[1], HDR, R_USE);
  const texB = tex(SDIM[0], SDIM[1], HDR, R_USE);
  const gsizes = Array.from({ length: GLOWS }, (_, i) => [SDIM[0] >> (i + 1), SDIM[1] >> (i + 1)]);
  const glows = gsizes.map(([w, h]) => tex(w, h, HDR, R_USE));
  const repeat = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const VF = GPUShaderStage.VERTEX | F;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      ...[1, 2, 3, 4].map((binding) => ({ binding, visibility: VF, texture: { sampleType: "float" as const } })),
      { binding: 5, visibility: VF, sampler: { type: "filtering" } },
      ...[6, 7].map((binding) => ({ binding, visibility: VF, texture: { sampleType: "float" as const } })),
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
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, vert: string, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState, depth = false, targets = 1, samples = 1) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: Array.from({ length: targets }, () => ({ format: fmt, blend })) },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: depth ? { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" } : undefined,
      multisample: { count: samples },
    });
  const MSAA = 4;
  const pBake = pipe(tm, layout, "vsFull", "fsBake", HDR);
  const pSurf = pipe(tm, layout, "vsFull", "fsSurf", HDR, undefined, false, 2);
  const pTorus = pipe(tm, layout, "vsTorus", "fsTorus", HDR, undefined, true, 1, MSAA);
  const pDown = pipe(pm, postLayout, "vs", "fsDown", HDR);
  const pUp = pipe(pm, postLayout, "vs", "fsUp", HDR, ADD);
  const pFinal = pipe(pm, postLayout, "vs", "fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const NU = 64;
  const UB = uniform(NU);
  const bind = (m: GPUTexture, a: GPUTexture, b: GPUTexture, g1: GPUTexture, g2: GPUTexture) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: UB } },
        { binding: 1, resource: m.createView() },
        { binding: 2, resource: a.createView() },
        { binding: 3, resource: b.createView() },
        { binding: 4, resource: lutTex.createView() },
        { binding: 5, resource: repeat },
        { binding: 6, resource: g1.createView() },
        { binding: 7, resource: g2.createView() },
      ],
    });
  const bgNone = bind(dummy, dummy, dummy, dummy, dummy);
  const bgSurf = bind(texM, dummy, dummy, dummy, dummy);
  const bgMain = bind(texM, texA, texB, glows[1], glows[3]);
  const postBind = (ub: GPUBuffer, a: GPUTexture, b?: GPUTexture, s: GPUSampler = linear) =>
    device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: a.createView() },
        { binding: 2, resource: (b ?? dummy).createView() },
        { binding: 3, resource: dummy.createView() },
        { binding: 4, resource: s },
      ],
    });
  // the skin's light halved down, wrapping round both ways
  const glowDowns = gsizes.map((s, i) => {
    const [srcW, srcH] = i === 0 ? SDIM : gsizes[i - 1];
    const ub = uniform(20);
    device.queue.writeBuffer(ub, 0, new Float32Array([1 / srcW, 1 / srcH, 0, 0, 0, 0, 0, 0, 1 / s[0], 1 / s[1], 0, 0]));
    return postBind(ub, i === 0 ? texB : glows[i - 1], undefined, repeat);
  });

  type Pics = { key: string; all: GPUTexture[]; hdr: GPUTexture; msaa: GPUTexture; depth: GPUTexture; bl: GPUTexture[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const hdr = tex(w, h, HDR, R_USE);
    const msaa = tex(w, h, HDR, GPUTextureUsage.RENDER_ATTACHMENT, MSAA);
    const depth = tex(w, h, "depth24plus", GPUTextureUsage.RENDER_ATTACHMENT, MSAA);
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
    pics = { key, all: [hdr, msaa, depth, ...bl], hdr, msaa, depth, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.05, 60);
  camera.up.set(0, 0, 1);
  const placeCamera = (azDeg: number) => {
    const az = (azDeg * Math.PI) / 180;
    const el = (look.elev * Math.PI) / 180;
    camera.position.set(look.dist * Math.cos(el) * Math.cos(az), look.dist * Math.cos(el) * Math.sin(az), look.dist * Math.sin(el));
  };
  placeCamera(look.az);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.update();
  controls.addEventListener("start", () => (look.auto = 0));
  const vp = new Matrix4();
  const proj = new Matrix4();

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st).listen();
  }
  gui.close();

  const state = { frame: 0, simTime: 0, hold: -1 }; // hold >= 0: the time stands there (for checking the loop)
  const arr = new Float32Array(NU);
  let bakeKey = "";
  let last = performance.now();
  const g = (x: number) => x + (look.slow * x ** 4) / 4;
  wrap.render = () => {
    const now = performance.now();
    state.simTime += Math.min(0.05, (now - last) / 1000);
    if (state.hold >= 0) state.simTime = state.hold;
    last = now;
    const phase = (state.simTime % look.loop) / look.loop;
    const [w, h] = [canvas.width, canvas.height];
    if (pics?.key !== `${w} ${h}`) makePics(`${w} ${h}`, w, h);
    const p = pics!;
    if (look.auto) {
      placeCamera(look.az + 360 * look.turns * phase + (look.turns ? 0 : look.sway * Math.sin(2 * Math.PI * phase)));
      controls.target.set(0, 0, 0);
    }
    controls.update();
    camera.rotateZ((look.camRoll * Math.PI) / 180);
    camera.fov = look.fov;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    proj.copy(camera.projectionMatrix);
    const e = proj.elements;
    for (let c = 0; c < 4; c++) e[c * 4 + 2] = 0.5 * e[c * 4 + 2] + 0.5 * e[c * 4 + 3];
    vp.multiplyMatrices(proj, camera.matrixWorldInverse);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    const nu = Math.round(1536 * look.mesh);
    const nv = Math.round(576 * look.mesh);
    // plates: round the ring, and per loop of material time (square where the skin moves at its middling speed)
    const midSpeed = (look.r * g(Math.PI)) / (look.fill * (1 + look.slow * (Math.PI / 2) ** 3));
    const n1u = Math.max(3, Math.round(look.plates * 2 * Math.PI * look.R));
    const n1t = Math.max(2, Math.round(look.plates * midSpeed));
    arr.set(vp.elements, 0);
    arr.set([camera.position.x, camera.position.y, camera.position.z, phase], 16);
    arr.set([look.R, look.r, (look.tilt * Math.PI) / 180, (look.src * Math.PI) / 180], 20);
    arr.set([look.gain, look.kmin, look.kmax, look.melt], 24);
    arr.set([look.fill, look.slow, look.twist, look.wave], 28);
    arr.set([look.thick, look.crackW, look.onset, look.cool], 32);
    arr.set([look.ridge, look.trench, look.folds, Math.round(look.foldK)], 36);
    arr.set([look.albedo, look.rough, look.rockGlow, look.sky], 40);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 44);
    arr.set([nu, nv, SDIM[0], SDIM[1]], 48);
    arr.set([n1u, n1t, Math.round(n1u * 2.6), Math.round(n1t * 2.6)], 52);
    arr.set([look.across, look.spreadVar, look.fineCracks, MW], 56);
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / w, 1 / h, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const draw = (target: GPUTexture, pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear") => {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(3);
      r.end();
    };
    const bk = `${n1u} ${n1t}`;
    if (bk !== bakeKey) {
      draw(texM, pBake, bgNone);
      bakeKey = bk;
    }
    {
      const r = enc.beginRenderPass({ colorAttachments: [texA, texB].map((t) => ({ view: t.createView(), loadOp: "clear" as const, storeOp: "store" as const, clearValue: [0, 0, 0, 0] })) });
      r.setPipeline(pSurf);
      r.setBindGroup(0, bgSurf);
      r.draw(3);
      r.end();
    }
    glowDowns.forEach((b, i) => draw(glows[i], pDown, b));
    {
      const r = enc.beginRenderPass({
        colorAttachments: [{ view: p.msaa.createView(), resolveTarget: p.hdr.createView(), loadOp: "clear", storeOp: "discard", clearValue: [0.0015, 0.0012, 0.0012, 1] }],
        depthStencilAttachment: { view: p.depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      r.setPipeline(pTorus);
      r.setBindGroup(0, bgMain);
      r.draw(6 * nu * nv);
      r.end();
    }
    p.downs.forEach((b, i) => draw(p.bl[i], pDown, b));
    p.ups.forEach((b, i) => draw(p.bl[LEVELS - 2 - i], pUp, b, "load"));
    draw(context.getCurrentTexture(), pFinal, p.final);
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
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, probe: async () => ({ phase: (state.simTime % look.loop) / look.loop }) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 10_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
