// Magma, ray marched (march.html): two lava flows joining, with no simulation at all: an analytic channel, a steady flow whose
// crust is laid in the coordinates the flow carries (time of flight along streamlines), marched per pixel (march.wgsl).
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "../cap";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import marchCode from "./march.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
export const look = {
  speed: 0.06, // m/s in the middle of a flow
  cooling: 6, // seconds for the surface to cool by e
  plates: 34,
  crackW: 0.0012,
  gain: 1.7,
  kmin: 700,
  kmax: 1330,
  crustT: 0.62,
  ropes: 70, // folds per metre of lava
  relief: 0.0018,
  rockGlow: 0.5,
  key: 0.25,
  seam: 0.8,
  shear: 0.55, // how much slower the edges run than the middle
  depth: 0.026,
  ropeAmp: 1,
  fov: 40,
  exposure: 1,
  bloom: 0.22,
  grain: 0.012,
  vignette: 0.6,
  detail: 1.2,
};
const ranges: Record<string, [number, number, number]> = {
  speed: [0.005, 0.3, 0.001], cooling: [0.5, 40, 0.1], plates: [5, 120, 1], crackW: [0.0002, 0.006, 0.0001], gain: [0.2, 20, 0.1], kmin: [500, 1100, 5], kmax: [1100, 1800, 5], crustT: [0.2, 1, 0.01],
  ropes: [5, 300, 1], relief: [0, 0.01, 0.0001], rockGlow: [0, 4, 0.01], key: [0, 3, 0.01], seam: [0, 2, 0.01], shear: [0, 1, 0.01], depth: [0.005, 0.06, 0.001], ropeAmp: [0, 3, 0.01],
  fov: [10, 80, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 2, 0.01], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1],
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
  const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has("float32-filterable") ? ["float32-filterable"] : [] });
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
  const marchModule = await module(commonCode + marchCode, "march");
  const postModule = await module(postCode, "post");

  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const F = GPUShaderStage.FRAGMENT;
  const marchLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      { binding: 1, visibility: F, texture: { sampleType: "unfilterable-float" } },
      { binding: 2, visibility: F, sampler: { type: "non-filtering" } },
    ],
  });
  const nearest = device.createSampler({});
  const postLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: F, texture: { sampleType: "float" as const } })),
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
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
  const pMarch = frag(marchModule, marchLayout, "fs", HDR);
  const pDown = frag(postModule, postLayout, "fsDown", HDR);
  const pUp = frag(postModule, postLayout, "fsUp", HDR, ADD);
  const pFinal = frag(postModule, postLayout, "fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const marchUB = uniform(36);
  const marchBG = device.createBindGroup({
    layout: marchLayout,
    entries: [
      { binding: 0, resource: { buffer: marchUB } },
      { binding: 1, resource: lutTex.createView() },
      { binding: 2, resource: nearest },
    ],
  });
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
  const draw = (enc: GPUCommandEncoder, view: GPUTextureView, pipe: GPURenderPipeline, bind: GPUBindGroup, load: GPULoadOp = "clear") => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, bind);
    p.draw(3);
    p.end();
  };
  type Pics = { key: string; hdr: GPUTexture; bl: GPUTexture[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    if (pics) [pics.hdr, ...pics.bl].forEach((t) => t.destroy());
    const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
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
    pics = { key, hdr, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(0.5, 0.22, 0.85);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.5, 1.0, 0.3);
  controls.enableDamping = true;
  controls.update();
  const [right, up, back] = [new Vector3(), new Vector3(), new Vector3()];

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st).onChange(() => {
      if (k === "fov") camera.fov = look.fov;
    });
  }
  gui.close();

  const state = { frame: 0, simTime: 0, hold: null as number | null };
  const cap = frameCap(60);
  const arr = new Float32Array(36);
  let last = performance.now();
  wrap.render = () => {
    if (state.hold === null && !cap()) return;
    const now = performance.now();
    if (state.hold === null) state.simTime += Math.min(0.05, (now - last) / 1000);
    else state.simTime = state.hold;
    last = now;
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
    const v4 = (v: Vector3, w = 0) => [v.x, v.y, v.z, w];
    arr.set(v4(camera.position, Math.tan((look.fov * Math.PI) / 360)), 0);
    arr.set(v4(right), 4);
    arr.set(v4(up), 8);
    arr.set(v4(back.clone().negate()), 12);
    arr.set([w, h, cw / ch, state.simTime], 16);
    arr.set([look.speed, look.cooling, look.plates, look.crackW], 20);
    arr.set([look.gain, look.kmin, look.kmax, look.crustT], 24);
    arr.set([look.ropes, look.relief, look.rockGlow, look.key], 28);
    arr.set([look.seam, look.shear, look.depth, look.ropeAmp], 32);
    device.queue.writeBuffer(marchUB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / cw, 1 / ch, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    draw(enc, p.hdr.createView(), pMarch, marchBG);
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
  Object.assign(window, { __magma: { look, state, device, camera, controls, probe: async () => ({}), render: () => wrap.render!({} as never) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 20_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
