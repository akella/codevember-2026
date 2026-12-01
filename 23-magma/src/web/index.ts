// Magma as a red web (web.html): realistic black pillow rocks and stylised lava, a net of red strands between them. A still:
// a small path tracer in web.wgsl adds one sample per pixel each frame and the picture is the average, which starts over
// whenever the camera or a setting changes.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PerspectiveCamera, Vector3 } from "three";
import code from "./web.wgsl?raw";

export const look = {
  glow: 1.3, // of the strands
  strand: 0.0026, // radius of the big strands
  cells: 22, // per unit
  fine: 0.6, // share of the cells with a finer net in them
  sag: 0.004,
  warp: 1.5,
  height: 0.014, // of the net over the floor
  lower: 0, // the thinner net under it
  albedo: 0.028,
  rough: 0.34,
  grain: 0.00045,
  pits: 1,
  sky: 0.55,
  key: 4,
  keyAz: 110, // degrees, 90 = from straight ahead
  keyEl: 42,
  keySize: 0.2, // radians
  aperture: 0.009,
  focus: 0.62,
  fov: 30,
  exposure: 1.1,
  vignette: 0.5,
  grainFilm: 0.01,
  spp: 600, // samples a pixel, then it stops
  detail: 1, // millions of pixels traced, at most
};
const ranges: Record<string, [number, number, number]> = {
  glow: [0, 6, 0.01], strand: [0.0005, 0.008, 0.0001], cells: [5, 80, 0.5], fine: [0, 1, 0.01], sag: [0, 0.015, 0.0005], warp: [0, 2, 0.01], height: [0.003, 0.04, 0.0005], lower: [0, 1.5, 0.01],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], grain: [0, 0.002, 0.00001], pits: [0, 3, 0.01], sky: [0, 3, 0.01], key: [0, 12, 0.01], keyAz: [-180, 180, 1], keyEl: [3, 89, 1], keySize: [0.01, 1, 0.01],
  aperture: [0, 0.04, 0.0005], focus: [0.1, 3, 0.005], fov: [10, 80, 0.5], exposure: [0.1, 6, 0.01], vignette: [0, 1.5, 0.01], grainFilm: [0, 0.08, 0.001], spp: [1, 4000, 1], detail: [0.1, 4, 0.05],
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
  const device = await adapter.requestDevice({ requiredFeatures: ["float32-filterable"], requiredLimits: { maxTextureDimension2D: 8192 } });
  device.addEventListener("uncapturederror", (e) => console.error("magma: gpu error", (e as GPUUncapturedErrorEvent).error.message));
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code, label: "web" });
  for (const msg of (await module.getCompilationInfo()).messages) console.error(`magma: web:${msg.lineNum}:${msg.linePos} ${msg.type}: ${msg.message}`);

  const F = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      { binding: 1, visibility: F, texture: { sampleType: "unfilterable-float" } },
      { binding: 2, visibility: F, texture: { sampleType: "float", viewDimension: "3d" } },
      { binding: 3, visibility: F, texture: { sampleType: "float" } },
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
    ],
  });
  // the baked scene: the smooth rock in voxels, the nets in a strip along the channel (sizes as in web.wgsl)
  const rockTex = device.createTexture({ size: [340, 660, 90], dimension: "3d", format: "r32float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const webTex = device.createTexture({ size: [1200, 6600], format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const lin = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });
  const bakeRock = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "bakeRock" } });
  const bakeWeb = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "bakeWeb" } });
  const pipe = (entryPoint: string, fmt: GPUTextureFormat) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint, targets: [{ format: fmt }] },
      primitive: { topology: "triangle-list" },
    });
  const pTrace = pipe("fsTrace", "rgba32float");
  const pShow = pipe("fsShow", format);
  const UB = device.createBuffer({ size: 48 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bakeBind = (p: GPUComputePipeline, binding: number, t: GPUTexture) => [
    device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: binding ? [{ binding: 0, resource: { buffer: UB } }] : [] }),
    device.createBindGroup({ layout: p.getBindGroupLayout(1), entries: [{ binding, resource: t.createView() }] }),
  ];
  const rockBinds = bakeBind(bakeRock, 0, rockTex);
  const webBinds = bakeBind(bakeWeb, 1, webTex);
  let rockBaked = false;
  let webKey = "";

  // two sums, each frame reads one and writes the other
  type Acc = { key: string; tex: GPUTexture[]; bind: GPUBindGroup[] };
  let acc: Acc | undefined;
  const makeAcc = (key: string, w: number, h: number) => {
    acc?.tex.forEach((t) => t.destroy());
    const tex = [0, 1].map(() => device.createTexture({ size: [w, h], format: "rgba32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }));
    const bind = tex.map((t) =>
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: UB } },
          { binding: 1, resource: t.createView() },
          { binding: 2, resource: rockTex.createView() },
          { binding: 3, resource: webTex.createView() },
          { binding: 4, resource: lin },
        ],
      }),
    );
    acc = { key, tex, bind };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.01, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(0.06, -0.18, 0.52);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.15, 0.32, 0.0);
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

  const state = { frame: 0, simTime: 0, spp: 0, pause: false };
  const arr = new Float32Array(48);
  let lastKey = "";
  const render = (forced = false) => {
    if (state.pause && !forced) return;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const sizeKey = `${w} ${h}`;
    if (acc?.key !== sizeKey) makeAcc(sizeKey, w, h);
    controls.update();
    camera.fov = look.fov;
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const key = sizeKey + JSON.stringify(look) + camera.matrixWorld.elements.map((e) => e.toFixed(5)).join();
    if (key !== lastKey) {
      lastKey = key;
      state.spp = 0;
    }
    state.frame++;
    if (state.spp >= look.spp) return void stats.update();
    camera.matrixWorld.extractBasis(right, up, back);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    const v4 = (v: Vector3, w4 = 0) => [v.x, v.y, v.z, w4];
    arr.set(v4(camera.position, Math.tan((look.fov * Math.PI) / 360)), 0);
    arr.set(v4(right), 4);
    arr.set(v4(up), 8);
    arr.set(v4(back.clone().negate()), 12);
    arr.set([w, h, cw / ch, state.spp], 16);
    arr.set([look.aperture, look.focus, 0, 0], 20);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 24);
    arr.set([look.glow, look.strand, look.cells, look.fine], 28);
    arr.set([look.albedo, look.rough, look.grain, look.pits], 32);
    arr.set([look.sky, look.keySize, look.lower, look.exposure], 36);
    arr.set([look.sag, look.warp, look.height, 0], 40);
    arr.set([cw, ch, look.vignette, look.grainFilm], 44);
    device.queue.writeBuffer(UB, 0, arr);
    const a = acc!;
    const read = state.spp % 2;
    const enc = device.createCommandEncoder();
    const bake = (p: GPUComputePipeline, b: GPUBindGroup[], n: number[]) => {
      const c = enc.beginComputePass();
      c.setPipeline(p);
      b.forEach((g, i) => c.setBindGroup(i, g));
      c.dispatchWorkgroups(...(n as [number, number, number]));
      c.end();
    };
    if (!rockBaked) bake(bakeRock, rockBinds, [85, 165, 23]);
    rockBaked = true;
    const wk = `${look.cells} ${look.warp} ${look.fine}`;
    if (wk !== webKey) bake(bakeWeb, webBinds, [150, 825, 1]);
    webKey = wk;
    const pass = (view: GPUTextureView, p: GPURenderPipeline, bind: GPUBindGroup) => {
      const r = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      r.setPipeline(p);
      r.setBindGroup(0, bind);
      r.draw(3);
      r.end();
    };
    pass(a.tex[1 - read].createView(), pTrace, a.bind[read]);
    pass(context.getCurrentTexture().createView(), pShow, a.bind[1 - read]);
    device.queue.submit([enc.finish()]);
    state.spp++;
    stats.update();
  };
  wrap.render = () => render();
  // one sample, timed on the GPU (for tools/webprof.mjs)
  const step = async () => {
    const t0 = performance.now();
    render(true);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  wrap.resize = () => {};
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    controls.dispose();
    device.destroy();
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, probe: async () => ({ spp: state.spp }), step, render: () => render(true) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 20_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
