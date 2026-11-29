// Echo: a light echo. A star inside a cloud of dust flares once a loop, and its flash is seen coming back off the
// dust, later the further round it had to go, so a shell of light sweeps out through the cloud and shows it a sheet
// at a time (as Hubble saw round V838 Monocerotis in 2002). The light of the star is a loop, the dust stands still,
// so the picture loops exactly. See echo.wgsl.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Color, PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "./cap.ts";
import echoCode from "./echo.wgsl?raw";
import showCode from "./show.wgsl?raw";

const LOOP = 12; // seconds; the star flares once in each
const DUST = 256; // voxels a side
const DEPTH = 128; // of the light's way in from the star
const CURVE = 2048; // samples of the star's light over a loop
const GLOWS = 7;
type V3 = [number, number, number];

export const look = {
  // the dust
  seed: 3,
  swirl: 2.6,
  warp: 1.5,
  sheets: 14,
  hole: 0.16,
  edge: 0.88,
  shells: 0.3,
  shellCount: 4,
  fine: 0.85,
  // its light
  speed: 1, // of light: radii of the cloud a loop
  thick: 2.5,
  forward: 0.2,
  bright: 16,
  near: 0.1,
  falloff: 1.4,
  ambient: 0,
  dustTone: "#fff4ea",
  // the outburst
  flare: 0.01,
  second: 0.3,
  third: 0.1,
  redden: 1,
  // the stars
  star: 6,
  starSize: 1.3,
  spikes: 1,
  spikeLength: 40,
  spikeTurn: 45,
  stars: 1,
  // the eye
  fov: 15,
  far: 9,
  // the picture
  exposure: 1,
  bloom: 0.04,
  spread: 0.85,
  colour: 1.05,
  grain: 0.02,
  vignette: 0.5,
  detail: 1.2, // millions of pixels marched
  steps: 220,
};
const ranges: Record<string, [number, number, number]> = {
  seed: [1, 99, 1], swirl: [0.3, 5, 0.05], warp: [0, 3, 0.05], sheets: [1, 30, 0.5], hole: [0, 0.6, 0.01], edge: [0.3, 0.98, 0.01], shells: [0, 1, 0.01], shellCount: [1, 12, 0.5], fine: [0, 1, 0.01],
  speed: [0.2, 4, 0.01], thick: [0, 20, 0.1], forward: [-0.5, 0.95, 0.01], bright: [0, 80, 0.1], near: [0.01, 0.5, 0.01], falloff: [0, 3, 0.01], ambient: [0, 0.2, 0.001],
  flare: [0.004, 0.2, 0.001], second: [0, 2, 0.01], third: [0, 2, 0.01], redden: [0, 4, 0.05],
  star: [0, 40, 0.1], starSize: [0.5, 5, 0.05], spikes: [0, 4, 0.01], spikeLength: [2, 300, 1], spikeTurn: [0, 90, 1], stars: [0, 5, 0.01],
  fov: [4, 60, 0.5], far: [2, 30, 0.1],
  exposure: [0.1, 6, 0.01], bloom: [0, 0.6, 0.005], spread: [0.3, 1.2, 0.01], colour: [0, 2, 0.01], grain: [0, 0.1, 0.005], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1], steps: [32, 600, 1],
};
const regrow = new Set(["seed", "swirl", "warp", "sheets", "hole", "edge", "shells", "shellCount", "fine"]);
const recurve = new Set(["flare", "second", "third", "redden"]);

// the colour of a body this hot, at the brightness of one (red, green and blue taken at a wavelength each)
const body = (kelvin: number): V3 => {
  const planck = (l: number) => 1 / (l ** 5 * (Math.exp(1.4388e-2 / (l * kelvin)) - 1));
  const c = [610e-9, 550e-9, 465e-9].map(planck);
  const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => v / y) as V3;
};

// the star's light over a loop: an outburst of three peaks, each redder than the last and each going redder as it
// fades (so the echo is blue at its outer edge and red behind), then its running sum, for the mean over any while
const lightCurve = () => {
  const peaks = [
    { at: 0, rise: 0.003, fall: look.flare, power: 1, hot: 12000, cool: 6000 },
    { at: 0.06, rise: 0.01, fall: look.flare * 1.8, power: look.second, hot: 7000, cool: 4200 },
    { at: 0.15, rise: 0.025, fall: look.flare * 4, power: look.third, hot: 4500, cool: 2700 },
  ];
  const out = new Float32Array((CURVE + 1) * 8);
  let most = 0;
  for (let i = 0; i < CURVE; i++) {
    const phase = i / CURVE;
    const rgb = [0, 0, 0];
    for (const p of peaks) {
      const x0 = (((phase - p.at) % 1) + 1) % 1;
      for (let k = 0; k < 4; k++) {
        const x = x0 + k;
        const v = p.power * (1 - Math.exp(-x / p.rise)) * Math.exp(-x / p.fall);
        const kelvin = p.cool + (p.hot - p.cool) * Math.exp(-(x * look.redden) / (p.fall * 2));
        body(kelvin).forEach((c, j) => (rgb[j] += v * c));
      }
    }
    out.set([...rgb, 1], i * 4);
    most = Math.max(most, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
  }
  for (let i = 0; i < CURVE * 4; i++) if (i % 4 < 3) out[i] /= most;
  out.copyWithin(CURVE * 4, 0, 4);
  const sum = (CURVE + 1) * 4;
  for (let i = 0; i < CURVE; i++)
    for (let j = 0; j < 3; j++) out[sum + (i + 1) * 4 + j] = out[sum + i * 4 + j] + (out[i * 4 + j] + out[(i + 1) * 4 + j]) / 2 / CURVE;
  return out;
};

const tone = (hex: string, power = 1) => new Color(hex).toArray().map((v) => v * power);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU is not available");
  const device = await adapter.requestDevice();
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const HDR: GPUTextureFormat = "rgba16float";
  const echoModule = device.createShaderModule({ code: echoCode });
  const showModule = device.createShaderModule({ code: showCode });
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const paint = (m: GPUShaderModule, entryPoint: string, format: GPUTextureFormat, add = false, vertex = "vert") =>
    device.createRenderPipeline({
      layout: "auto",
      vertex: { module: m, entryPoint: vertex },
      fragment: { module: m, entryPoint, targets: [{ format, blend: add ? ADD : undefined }] },
    });
  const dustPipe = paint(echoModule, "makeDust", "r16float", false, "slice");
  const depthPipe = paint(echoModule, "makeDepth", "r16float", false, "slice");
  const marchPipe = paint(echoModule, "march", HDR);
  const starPipe = device.createComputePipeline({ layout: "auto", compute: { module: echoModule, entryPoint: "shineStar" } });
  const downPipe = paint(showModule, "down", HDR);
  const upPipe = paint(showModule, "up", HDR, true);
  const showPipe = paint(showModule, "frag", format);

  const data = new Float32Array(12 * 4);
  const params = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const shown = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const curve = device.createBuffer({ size: (CURVE + 1) * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const starlight = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
  const lin = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const volume = (n: number) =>
    device.createTexture({ size: [n, n, n], dimension: "3d", format: "r16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
  const dust = volume(DUST);
  const depth = volume(DEPTH);
  type Bound = GPUBuffer | GPUTextureView | GPUTexture | GPUSampler;
  const bind = (of: GPURenderPipeline | GPUComputePipeline, entries: Record<number, Bound>) =>
    device.createBindGroup({
      layout: of.getBindGroupLayout(0),
      entries: Object.entries(entries).map(([binding, e]) => ({
        binding: +binding,
        resource: e instanceof GPUBuffer ? { buffer: e } : e instanceof GPUTexture ? e.createView() : e,
      })),
    });

  const state = { frame: 0, hold: null as number | null, time: 0, made: 0 };
  const put = (slot: number, ...v: number[]) => data.set(v, slot * 4);
  const settings = () => {
    put(5, 1, look.thick, look.steps, look.speed);
    put(6, look.forward, look.bright, look.near, look.ambient);
    put(7, ...tone(look.dustTone), look.stars);
    put(8, look.swirl, look.warp, look.sheets, look.hole);
    put(9, look.shells, look.shellCount, look.seed, look.fine);
    put(10, look.edge, 0, 0, 0);
    put(11, DUST, DEPTH, state.frame, look.falloff);
  };

  // the dust, a slice after another, then how deep in it the star's light has to go to each place
  const slices = (pipe: GPURenderPipeline, to: GPUTexture, entries: Record<number, Bound>) => {
    const n = to.depthOrArrayLayers;
    const bound = bind(pipe, entries);
    const view = to.createView({ dimension: "3d" });
    for (let z0 = 0; z0 < n; z0 += 32) {
      const encoder = device.createCommandEncoder();
      for (let z = z0; z < Math.min(n, z0 + 32); z++) {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view, depthSlice: z, loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bound);
        pass.draw(3, 1, 0, z);
        pass.end();
      }
      device.queue.submit([encoder.finish()]);
    }
  };
  const makeDust = async () => {
    const t0 = performance.now();
    settings();
    device.queue.writeBuffer(params, 0, data);
    slices(dustPipe, dust, { 0: params });
    slices(depthPipe, depth, { 0: params, 1: lin, 2: dust });
    await device.queue.onSubmittedWorkDone();
    state.made = performance.now() - t0;
  };
  const makeCurve = () => device.queue.writeBuffer(curve, 0, lightCurve());
  makeCurve();
  await makeDust();

  let pics: { key: string; marched: GPUTextureView; glows: GPUTextureView[]; down: GPUBindGroup[]; up: GPUBindGroup[]; show: GPUBindGroup; all: GPUTexture[] } | null = null;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const all: GPUTexture[] = [];
    const tex = (w: number, h: number) => {
      const t = device.createTexture({
        size: [Math.max(1, w), Math.max(1, h)],
        format: HDR,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      all.push(t);
      return t.createView();
    };
    const marched = tex(w, h);
    const gl = Array.from({ length: GLOWS }, (_, i) => tex(w >> (i + 1), h >> (i + 1)));
    pics = {
      key,
      marched,
      glows: gl,
      all,
      down: gl.map((_, i) => bind(downPipe, { 1: i ? gl[i - 1] : marched, 2: lin })),
      up: gl.slice(1).map((g) => bind(upPipe, { 0: shown, 1: g, 2: lin })),
      show: bind(showPipe, { 0: shown, 1: marched, 2: lin, 3: gl[0], 4: starlight }),
    };
  };
  const marchBind = bind(marchPipe, { 0: params, 1: lin, 2: dust, 3: depth, 4: curve });
  const starBind = bind(starPipe, { 0: params, 1: lin, 2: dust, 4: curve, 5: starlight });

  const camera = new PerspectiveCamera(look.fov, 1, 0.1, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const placeEye = () => {
    camera.position.set(0, 0, look.far);
    controls.target.set(0, 0, 0);
    controls.update();
  };
  placeEye();

  const stats = new Stats();
  document.body.append(stats.dom);
  const gui = new GUI();
  const folders: Record<string, (keyof typeof look)[]> = {
    dust: ["seed", "swirl", "warp", "sheets", "hole", "edge", "shells", "shellCount", "fine"],
    light: ["speed", "thick", "forward", "bright", "near", "falloff", "ambient", "dustTone"],
    outburst: ["flare", "second", "third", "redden"],
    stars: ["star", "starSize", "spikes", "spikeLength", "spikeTurn", "stars"],
    eye: ["fov", "far"],
    picture: ["exposure", "bloom", "spread", "colour", "grain", "vignette", "detail", "steps"],
  };
  const changed = (k: string) => {
    if (regrow.has(k)) makeDust();
    if (recurve.has(k)) makeCurve();
    if (k === "far") placeEye();
  };
  for (const [name, keys] of Object.entries(folders)) {
    const f = gui.addFolder(name).close();
    for (const k of keys) {
      const c = typeof look[k] === "string" ? f.addColor(look, k) : f.add(look, k as "seed", ...((ranges[k] ?? []) as [number, number, number]));
      if (regrow.has(k)) c.onFinishChange(() => changed(k));
      else c.onChange(() => changed(k));
    }
  }
  const play = { pause: false, side: () => (camera.position.set(look.far, 0, 0), controls.update()), front: placeEye };
  gui.add(play, "pause");
  gui.add(play, "front");
  gui.add(play, "side");
  gui.close();

  const cap = frameCap(60);
  let clock = 0;
  let before = performance.now();
  const [right, up, fore, eye] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  wrap.render = () => {
    if (state.hold === null && !cap()) return;
    const now = performance.now();
    if (!play.pause) clock += Math.min(0.1, (now - before) / 1000);
    before = now;
    const t = (((state.hold ?? clock) % LOOP) + LOOP) % LOOP;
    state.time = t;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h} ${cw} ${ch}`;
    if (pics?.key !== key) makePics(key, w, h);

    controls.update();
    const aspect = cw / ch;
    const half = Math.tan((look.fov * Math.PI) / 360) * Math.max(1, 1 / aspect);
    eye.copy(camera.position);
    fore.copy(controls.target).sub(eye).normalize();
    right.crossVectors(fore, new Vector3(0, 1, 0));
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    up.crossVectors(right, fore);
    settings();
    put(0, w, h, (2 * half) / h, t / LOOP);
    put(1, ...eye.toArray(), eye.length());
    put(2, ...right.clone().multiplyScalar(half * aspect).toArray(), 0);
    put(3, ...up.clone().multiplyScalar(half).toArray(), 0);
    put(4, ...fore.toArray(), 0);
    device.queue.writeBuffer(params, 0, data);

    // where the star is on the screen
    const toStar = eye.clone().negate();
    const z = toStar.dot(fore);
    const sx = (toStar.dot(right) / (z * half * aspect)) * 0.5 + 0.5;
    const sy = 0.5 - (toStar.dot(up) / (z * half)) * 0.5;
    const pr = cw / canvas.clientWidth || 1;
    device.queue.writeBuffer(
      shown,
      0,
      new Float32Array([
        cw, ch, look.exposure, look.grain,
        state.hold === null ? state.frame % 64 : 0, look.vignette, look.bloom, look.spread,
        sx * cw, sy * ch, z > 0 ? look.star : 0, look.starSize * pr,
        look.spikes, look.spikeLength * pr, (look.spikeTurn * Math.PI) / 180, look.colour,
      ]),
    );

    const p = pics!;
    const encoder = device.createCommandEncoder();
    const lone = encoder.beginComputePass();
    lone.setPipeline(starPipe);
    lone.setBindGroup(0, starBind);
    lone.dispatchWorkgroups(1);
    lone.end();
    const draw = (to: GPUTextureView, pipe: GPURenderPipeline, bound: GPUBindGroup, load = false) => {
      const r = encoder.beginRenderPass({ colorAttachments: [{ view: to, loadOp: load ? "load" : "clear", storeOp: "store" }] });
      r.setPipeline(pipe);
      r.setBindGroup(0, bound);
      r.draw(3);
      r.end();
    };
    draw(p.marched, marchPipe, marchBind);
    p.down.forEach((b, i) => draw(p.glows[i], downPipe, b));
    for (let i = GLOWS - 2; i >= 0; i--) draw(p.glows[i], upPipe, p.up[i], true);
    draw(context.getCurrentTexture().createView(), showPipe, p.show);
    device.queue.submit([encoder.finish()]);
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
  Object.assign(window, { __echo: { look, state, changed, device, camera, controls, render: () => wrap.render!({} as never) } });
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: LOOP * 1000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch as Sketch<"webgpu">, settings);
