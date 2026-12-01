// A river of lava through pahoehoe (river.html): ground and lava skin generated once into textures, a grid mesh lifted by
// them every frame, the skin carried down the channel by a flowmap (river.wgsl), then bloom and the finish of junction/post.wgsl.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera } from "three";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import riverCode from "./river.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const HDIM = [1600, 5400]; // as in river.wgsl
const SDIM = [1024, 6144];
export const look = {
  gain: 14,
  kmin: 900,
  kmax: 1210,
  crust: 1, // how much of the river has crusted over
  speed: 0.05, // of the lava where the channel is of middling width, units a second
  crown: 0.006, // the lava stands higher in the middle
  hotEdge: 1,
  plates: 110, // crust plates per unit
  crackW: 0.0012,
  chevrons: 140, // folds per unit
  albedo: 0.03,
  rough: 0.35,
  rockGlow: 1,
  sky: 1,
  key: 0.3,
  keyAz: 90,
  keyEl: 30,
  fog: 0.45,
  fov: 40,
  exposure: 1,
  bloom: 0.06,
  grain: 0.01,
  vignette: 0.5,
  mesh: 1, // density of the grid
  rafts: 9, // per unit
  raftShare: 0.3,
  waves: 0.004, // height of the folds where it runs fast
  draft: 0.006, // how deep the rafts sit
};
const ranges: Record<string, [number, number, number]> = {
  gain: [0.5, 80, 0.1], kmin: [500, 1100, 5], kmax: [1000, 1800, 5], crust: [0, 2, 0.01], speed: [0, 0.3, 0.001], crown: [0, 0.03, 0.0005], hotEdge: [0, 1, 0.01],
  plates: [5, 150, 1], crackW: [0.0002, 0.006, 0.0001], chevrons: [10, 500, 1], albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], rockGlow: [0, 5, 0.01], sky: [0, 5, 0.01], key: [0, 5, 0.01],
  keyAz: [-180, 180, 1], keyEl: [3, 89, 1], fog: [0, 2, 0.01], fov: [10, 90, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], mesh: [0.1, 2, 0.05], rafts: [2, 40, 0.1], raftShare: [0, 1, 0.01], waves: [0, 0.02, 0.0001], draft: [0, 0.02, 0.0001],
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
  const rm = await module(commonCode + riverCode, "river");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const texH = tex(HDIM[0], HDIM[1], "r32float", R_USE);
  const texAO = tex(HDIM[0], HDIM[1], "rgba8unorm", R_USE);
  const texSkin = tex(SDIM[0], SDIM[1], HDR, R_USE);
  const texSkin2 = tex(SDIM[0], SDIM[1], HDR, R_USE);
  const repeat = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "repeat" });
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const VF = GPUShaderStage.VERTEX | F;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      ...[1, 2, 3, 4].map((binding) => ({ binding, visibility: VF, texture: { sampleType: "float" as const } })),
      { binding: 5, visibility: VF, sampler: { type: "filtering" } },
      { binding: 6, visibility: VF, texture: { sampleType: "float" } },
      { binding: 7, visibility: VF, sampler: { type: "filtering" } },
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
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, vert: string, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState, depth = false, targets = 1) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: Array.from({ length: targets }, () => ({ format: fmt, blend })) },
      primitive: { topology: "triangle-list" },
      depthStencil: depth ? { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" } : undefined,
    });
  const pBakeH = pipe(rm, layout, "vsFull", "fsBakeH", "r32float");
  const pBakeAO = pipe(rm, layout, "vsFull", "fsBakeAO", "rgba8unorm");
  const pBakeSkin = pipe(rm, layout, "vsFull", "fsBakeSkin", HDR, undefined, false, 2);
  const pGround = pipe(rm, layout, "vsGround", "fsGround", HDR, undefined, true);
  const pDown = pipe(pm, postLayout, "vs", "fsDown", HDR);
  const pUp = pipe(pm, postLayout, "vs", "fsUp", HDR, ADD);
  const pFinal = pipe(pm, postLayout, "vs", "fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const UB = uniform(52);
  const bind = (h: GPUTexture, ao: GPUTexture, sk: GPUTexture, sk2: GPUTexture = dummy) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: UB } },
        { binding: 1, resource: h.createView() },
        { binding: 2, resource: ao.createView() },
        { binding: 3, resource: sk.createView() },
        { binding: 4, resource: lutTex.createView() },
        { binding: 5, resource: linear },
        { binding: 6, resource: sk2.createView() },
        { binding: 7, resource: repeat },
      ],
    });
  const bgNone = bind(dummy, dummy, dummy);
  const bgAO = bind(texH, dummy, dummy);
  const bgMain = bind(texH, texAO, texSkin, texSkin2);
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
  camera.position.set(0.1, -0.5, 0.62);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.0, 0.75, 0.0);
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
  const arr = new Float32Array(52);
  let bakeKey = "";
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
    // three's clip depth runs -1..1, WebGPU's 0..1
    proj.copy(camera.projectionMatrix);
    const e = proj.elements;
    for (let c = 0; c < 4; c++) e[c * 4 + 2] = 0.5 * e[c * 4 + 2] + 0.5 * e[c * 4 + 3];
    vp.multiplyMatrices(proj, camera.matrixWorldInverse);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    const nx = Math.round(640 * look.mesh);
    const ny = Math.round(2160 * look.mesh);
    arr.set(vp.elements, 0);
    arr.set([camera.position.x, camera.position.y, camera.position.z, state.simTime], 16);
    arr.set([look.gain, look.kmin, look.kmax, look.crust], 20);
    arr.set([look.speed, 0, look.crown, look.hotEdge], 24);
    arr.set([look.albedo, look.rough, look.rockGlow, look.sky], 28);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 32);
    arr.set([look.plates, look.crackW, look.chevrons, look.fog], 36);
    arr.set([nx, ny, 0, 0], 40);
    arr.set([look.rafts, look.raftShare, look.waves, look.draft], 44);
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / w, 1 / h, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const draw = (target: GPUTexture, pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear", n = 3, depth?: GPUTexture) => {
      const r = enc.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: "store", clearValue: [0.004, 0.004, 0.006, 1] }],
        depthStencilAttachment: depth ? { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } : undefined,
      });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(n);
      r.end();
    };
    // the ground and the skin, once (and again when a setting they are made with changes)
    const bk = `${look.plates} ${look.crackW} ${look.chevrons} ${look.rafts} ${look.raftShare}`;
    if (bk !== bakeKey) {
      if (!bakeKey) {
        draw(texH, pBakeH, bgNone);
        draw(texAO, pBakeAO, bgAO);
      }
      const r = enc.beginRenderPass({
        colorAttachments: [texSkin, texSkin2].map((t) => ({ view: t.createView(), loadOp: "clear" as const, storeOp: "store" as const, clearValue: [0, 0, 0, 0] })),
      });
      r.setPipeline(pBakeSkin);
      r.setBindGroup(0, bgNone);
      r.draw(3);
      r.end();
      bakeKey = bk;
    }
    draw(p.hdr, pGround, bgMain, "clear", 6 * (nx - 1) * (ny - 1), p.depth);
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
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, probe: async () => ({}) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 20_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
