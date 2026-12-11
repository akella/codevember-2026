// Hive: a walk down a tunnel of flesh that never ends. Tendons from wall to wall, sacs hanging from the roof
// and lying in clutches, windows of skin with something lit behind them; a pulse of light and of swelling
// running down it. In raw WebGPU: build.ts lays the place out as lists, bake.wgsl makes a volume of distances
// of them, light.wgsl a volume of the light of every sac and window, march.wgsl walks rays through both.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import bakeCode from "./bake.wgsl?raw";
import fibreCode from "./fibre.wgsl?raw";
import { BOX_MIN, BOX_SIZE, build, DIMS, eyeAt, GLINT, K_AIR, K_FLOOR, K_WALL, PERIOD, REACH, SLAB, VOX } from "./build.ts";
import lightCode from "./light.wgsl?raw";
import marchCode from "./march.wgsl?raw";
import postCode from "./post.wgsl?raw";

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);

// what can be turned; a "#" is a colour. They reach the shaders as one struct, in this order.
const look = {
  // the place (changing these builds it again)
  seed: num("seed", 3),
  windows: 22,
  tendons: 30,
  hangers: 11,
  clusters: 4,
  // the light (the first three work it out again)
  winLight: 9,
  podLight: 0.8,
  spread: 0.985,
  bounce: 3.5,
  ambient: 0.008,
  light: "#ff8a3c",
  deep: "#b8103a",
  lightBase: 0.22,
  lightPulse: 1.2,
  beats: 6,
  waves: 2,
  breathe: 1,
  // flesh
  flesh: "#7a2a22",
  fleshB: "#2e1020",
  sss: "#ff3212",
  sssK: 0.35,
  thinDepth: 0.07,
  rough: 0.16,
  specK: 1.0,
  reflK: 1.0,
  aoK: 0.9,
  wrinkle: 0.028,
  strung: 1, // how much of the strands' grain the flesh takes (0: wrinkled every way, as it was)
  fibres: 4, // of the noise to a metre across a strand: eight times that many fibres
  fibreLong: 0.07, // and along it, as a share of that
  fibreDeep: 0.5,
  cordDeep: 0.9,
  sinew: "#d9a48c",
  sinewK: 0.85,
  sheen: 0.5,
  sheenTight: 24,
  // skins
  skinTh: 0.016,
  skinTint: "#f5a05e",
  skinDense: 1.5,
  skinGlow: 0.7,
  winGlow: 1.6,
  skinClear: 0.55,
  skinSpec: 1.2,
  veinK: 2.6,
  cellsIn: 36,
  cellBend: 0.07,
  // air and water
  fog: 0.024,
  fogRed: 0.6,
  glow: 0.2,
  mist: 0.2,
  mistH: 0.45,
  inner: 0.9,
  innerGlow: 0.25,
  water: 1,
  ripple: 0.07,
  murk: 1.6,
  // the picture
  exposure: 1.7,
  bloom: 0.45,
  bloomThr: 0.9,
  grain: 0.035,
  vignette: 0.5,
  fov: 64,
  stepK: 0.8,
  res: 1,
};
type LookKey = keyof typeof look;
const ranges: Partial<Record<LookKey, [number, number, number?]>> = {
  seed: [1, 99, 1],
  windows: [0, 40, 1],
  tendons: [0, 60, 1],
  hangers: [0, 30, 1],
  clusters: [0, 12, 1],
  winLight: [0, 30, 0.1],
  podLight: [0, 6, 0.01],
  spread: [0.9, 0.998, 0.001],
  bounce: [0, 3, 0.01],
  ambient: [0, 0.05, 0.0005],
  lightBase: [0, 2, 0.01],
  lightPulse: [0, 4, 0.01],
  beats: [0, 12, 1],
  waves: [-4, 4, 1],
  breathe: [0, 3, 0.01],
  sssK: [0, 5, 0.01],
  thinDepth: [0.03, 0.4, 0.005],
  rough: [0.03, 0.6, 0.005],
  specK: [0, 8, 0.01],
  reflK: [0, 4, 0.01],
  aoK: [0, 3, 0.01],
  wrinkle: [0, 0.08, 0.001],
  strung: [0, 1, 0.01],
  fibres: [1, 12, 0.1],
  fibreLong: [0.01, 0.5, 0.005],
  fibreDeep: [0, 1.5, 0.01],
  cordDeep: [0, 2, 0.01],
  sinewK: [0, 1, 0.01],
  sheen: [0, 3, 0.01],
  sheenTight: [2, 120, 1],
  skinTh: [0.004, 0.05, 0.001],
  skinDense: [0, 4, 0.01],
  skinGlow: [0, 5, 0.01],
  winGlow: [0, 5, 0.01],
  skinClear: [0, 1, 0.01],
  skinSpec: [0, 4, 0.01],
  veinK: [0, 8, 0.01],
  cellsIn: [8, 120, 1],
  cellBend: [0, 0.3, 0.005],
  fog: [0, 0.15, 0.001],
  fogRed: [0, 1, 0.01],
  glow: [0, 2, 0.01],
  mist: [0, 1, 0.005],
  mistH: [0.05, 2, 0.01],
  inner: [0, 4, 0.01],
  innerGlow: [0, 3, 0.01],
  water: [0, 1, 1],
  ripple: [0, 1, 0.005],
  murk: [0, 6, 0.01],
  exposure: [0.1, 6, 0.01],
  bloom: [0, 3, 0.01],
  bloomThr: [0, 4, 0.01],
  grain: [0, 0.2, 0.001],
  vignette: [0, 1.5, 0.01],
  fov: [30, 100, 1],
  stepK: [0.4, 1, 0.01],
  res: [0.25, 2, 0.05],
};
const STRUCTURE: LookKey[] = ["seed", "windows", "tendons", "hangers", "clusters", "waves"];
const RELIGHT: LookKey[] = ["winLight", "podLight", "spread"];
const keys = Object.keys(look) as LookKey[];

const lookStruct = () => {
  const fields: string[] = [],
    colours: string[] = [];
  for (const k of keys) {
    if (typeof look[k] === "string") {
      fields.push(`${k}_r: f32, ${k}_g: f32, ${k}_b: f32`);
      colours.push(`fn C_${k}() -> vec3f { return vec3f(U.${k}_r, U.${k}_g, U.${k}_b); }`);
    } else fields.push(`${k}: f32`);
  }
  return `struct Look { ${fields.join(", ")} }\n@group(0) @binding(1) var<uniform> U: Look;\n${colours.join("\n")}\n`;
};
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const packLook = () => {
  const out: number[] = [];
  for (const k of keys) {
    const v = look[k];
    if (typeof v === "string") {
      const n = parseInt(v.slice(1), 16);
      out.push(linear(((n >> 16) & 255) / 255), linear(((n >> 8) & 255) / 255), linear((n & 255) / 255));
    } else out.push(v);
  }
  while (out.length % 4) out.push(0);
  return new Float32Array(out);
};
/** the part of a shader file meant for one use: `#ifdef NAME` … `#endif` kept for that name, dropped for others */
const part = (code: string, name: string) => {
  let on = true;
  return code
    .split("\n")
    .map((line) => {
      const m = line.match(/^#ifdef (\w+)/);
      if (m) return ((on = m[1] === name), "");
      if (line.startsWith("#endif")) return ((on = true), "");
      return on ? line : "";
    })
    .join("\n");
};

// smooth noise that repeats, four kinds in the four channels: r a few sizes together, g, b and a one size each
function noiseVolume(N = 64) {
  const hash = (x: number, y: number, z: number, s: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 1911520717);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const one = (x: number, y: number, z: number, n: number, s: number) => {
    const fx = x * n,
      fy = y * n,
      fz = z * n,
      ix = Math.floor(fx),
      iy = Math.floor(fy),
      iz = Math.floor(fz);
    const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const u = q(fx - ix),
      v = q(fy - iy),
      w = q(fz - iz);
    const at = (a: number, b: number, c: number) => hash((ix + a) % n, (iy + b) % n, (iz + c) % n, s);
    const lo = (at(0, 0, 0) * (1 - u) + at(1, 0, 0) * u) * (1 - v) + (at(0, 1, 0) * (1 - u) + at(1, 1, 0) * u) * v;
    const hi = (at(0, 0, 1) * (1 - u) + at(1, 0, 1) * u) * (1 - v) + (at(0, 1, 1) * (1 - u) + at(1, 1, 1) * u) * v;
    return lo * (1 - w) + hi * w;
  };
  const data = new Uint8Array(N * N * N * 4);
  for (let k = 0, i = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let x = 0; x < N; x++, i += 4) {
        const a = x / N,
          b = j / N,
          c = k / N;
        data[i] = 255 * (one(a, b, c, 4, 1) * 0.5 + one(a, b, c, 8, 2) * 0.3 + one(a, b, c, 16, 3) * 0.2);
        data[i + 1] = 255 * one(a, b, c, 8, 4);
        data[i + 2] = 255 * one(a, b, c, 8, 5);
        data[i + 3] = 255 * one(a, b, c, 4, 6);
      }
  return data;
}

// cells that repeat: K scattered points a side; r how far to the nearest wall between two cells (1 = 0.6 of a
// cell), g a number of the cell's own
function cellVolume(N = 64, K = 4) {
  let s = 12345;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pts = new Float32Array(K * K * K * 4);
  for (let k = 0, i = 0; k < K; k++) for (let j = 0; j < K; j++) for (let x = 0; x < K; x++, i += 4) pts.set([x + rnd(), j + rnd(), k + rnd(), rnd()], i);
  const n = pts.length / 4,
    data = new Uint8Array(N * N * N * 4),
    near = (d: number) => d - K * Math.round(d / K);
  const rx = new Float32Array(n),
    ry = new Float32Array(n),
    rz = new Float32Array(n);
  for (let k = 0, o = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let x = 0; x < N; x++, o += 4) {
        const px = ((x + 0.5) / N) * K,
          py = ((j + 0.5) / N) * K,
          pz = ((k + 0.5) / N) * K;
        let best = 1e9,
          m = 0;
        for (let i = 0; i < n; i++) {
          const a = (rx[i] = near(pts[i * 4] - px)),
            b = (ry[i] = near(pts[i * 4 + 1] - py)),
            c = (rz[i] = near(pts[i * 4 + 2] - pz)),
            d = a * a + b * b + c * c;
          if (d < best) ((best = d), (m = i));
        }
        let edge = 1e9;
        for (let i = 0; i < n; i++) {
          if (i === m) continue;
          const a = rx[i] - rx[m],
            b = ry[i] - ry[m],
            c = rz[i] - rz[m],
            l = Math.hypot(a, b, c);
          if (l > 2.4) continue;
          edge = Math.min(edge, (0.5 * ((rx[i] + rx[m]) * a + (ry[i] + ry[m]) * b + (rz[i] + rz[m]) * c)) / l);
        }
        data[o] = Math.min(255, (edge / 0.6) * 255);
        data[o + 1] = pts[m * 4 + 3] * 255;
        data[o + 3] = 255;
      }
  return data;
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  const say = (text: string) => note && (note.textContent = text);
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    say("this needs WebGPU: Chrome, Edge or Safari 26");
    return;
  }
  const device = await adapter.requestDevice();
  device.lost.then((info) => {
    console.error(`gpu: device lost (${info.reason || "unknown"}) ${info.message}`);
    document.body.insertAdjacentHTML("beforeend", `<div id="note">the graphics card dropped this page: reload</div>`);
  });
  device.addEventListener("uncapturederror", (e) => console.error("gpu:", (e as GPUUncapturedErrorEvent).error.message));
  const context = canvas.getContext("webgpu") as GPUCanvasContext;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });

  const shader = (name: string, code: string) => {
    const m = device.createShaderModule({ code, label: name });
    m.getCompilationInfo().then((info) => info.messages.forEach((msg) => console.warn(`${name} ${msg.lineNum}:${msg.linePos} ${msg.message}`)));
    return m;
  };
  const ubo = (size: number) => device.createBuffer({ size: Math.ceil(size / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const store = (data: Float32Array | Uint32Array) => {
    const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>);
    return b;
  };
  const volume = (dims: readonly number[]) => device.createTexture({ size: [...dims], dimension: "3d", format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const group = (pipeline: GPUComputePipeline | GPURenderPipeline, entries: [number, GPUBindingResource | GPUBuffer][], index = 0) =>
    device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries: entries.map(([binding, r]) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });

  // ---- the volumes
  const LDIMS = DIMS.map((n) => n / 2);
  const vol = volume(DIMS),
    lit = [0, 1, 2, 3].map(() => volume(LDIMS)),
    seep = [volume(LDIMS), volume(LDIMS)],
    lightNow = volume(LDIMS),
    grainTex = volume(LDIMS);
  const NOISE = 64;
  const noise = device.createTexture({ size: [NOISE, NOISE, NOISE], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: noise }, noiseVolume(NOISE), { bytesPerRow: NOISE * 4, rowsPerImage: NOISE }, [NOISE, NOISE, NOISE]);
  const cellTex = device.createTexture({ size: [NOISE, NOISE, NOISE], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: cellTex }, cellVolume(NOISE), { bytesPerRow: NOISE * 4, rowsPerImage: NOISE }, [NOISE, NOISE, NOISE]);
  const sVol = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "repeat" });
  const sRep = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const sFlat = device.createSampler({ magFilter: "linear", minFilter: "linear" });

  // ---- the place into the volume of distances
  const bakePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("bake", bakeCode), entryPoint: "main" } });
  const bakeU = ubo(96),
    bakeData = new ArrayBuffer(96),
    bf = new Float32Array(bakeData),
    bu = new Uint32Array(bakeData);
  const fibrePipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: shader("fibre", fibreCode), entryPoint: "main" } });
  const fibreU = ubo(48),
    fibreData = new ArrayBuffer(48),
    ff = new Float32Array(fibreData),
    fu = new Uint32Array(fibreData);
  const state = { hold: -1, frame: 0, pause: false, ready: false, busy: true, bakeMs: 0, lightMs: 0, ms: 0, counts: {} as Record<string, number> };
  let emitBuf: GPUBuffer | null = null,
    nearBuf: GPUBuffer | null = null,
    nEmit = 0;
  const bake = async () => {
    const t0 = performance.now();
    const scene = build(look.seed, { windows: look.windows, tendons: look.tendons, hangers: look.hangers, clusters: look.clusters, waves: look.waves });
    state.counts = scene.counts;
    const bufs = [scene.spheres, scene.caps, scene.slabStart, scene.slabList, scene.pods, scene.windows].map(store);
    emitBuf = store(scene.emitters);
    nearBuf = store(scene.glints);
    nEmit = scene.nEmit;
    bf.set([...BOX_MIN, PERIOD, ...BOX_SIZE, VOX], 0);
    bu.set([...DIMS, 0, scene.nSph, scene.nPod, scene.nWin, SLAB], 8);
    bf.set([K_AIR, K_FLOOR, K_WALL, REACH, look.skinTh], 16);
    const bg = group(bakePipe, [[0, bakeU], ...bufs.map((b, i) => [i + 1, b] as [number, GPUBuffer]), [7, vol.createView()]]);
    const DEEP = 32;
    for (let z = 0; z < DIMS[2]; z += DEEP) {
      bu[11] = z;
      device.queue.writeBuffer(bakeU, 0, bakeData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(bakePipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(DIMS[0] / 4, DIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      say(`growing ${Math.round((100 * (z + DEEP)) / DIMS[2])}%`);
    }
    // the grain, in the coarser volume
    const grain = [scene.axes, scene.grainStart, scene.grainList].map(store);
    ff.set([...BOX_MIN, PERIOD, ...BOX_SIZE], 0);
    fu.set([SLAB / 2, ...LDIMS, 0], 7);
    const fg = group(fibrePipe, [[0, fibreU], ...grain.map((b, i) => [i + 1, b] as [number, GPUBuffer]), [4, grainTex.createView()]]);
    for (let z = 0; z < LDIMS[2]; z += DEEP) {
      fu[11] = z;
      device.queue.writeBuffer(fibreU, 0, fibreData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(fibrePipe);
      pass.setBindGroup(0, fg);
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
    }
    await device.queue.onSubmittedWorkDone();
    [...bufs, ...grain].forEach((b) => b.destroy());
    state.bakeMs = performance.now() - t0;
  };

  // ---- the light of it
  const lightU = ubo(64),
    lightData = new ArrayBuffer(64),
    lf = new Float32Array(lightData),
    lu = new Uint32Array(lightData);
  const [gatherPipe, spreadPipe, mixPipe] = await Promise.all(
    (["GATHER", "SPREAD", "MIX"] as const).map((name) =>
      device.createComputePipelineAsync({ layout: "auto", compute: { module: shader(name.toLowerCase(), part(lightCode, name)), entryPoint: { GATHER: "gather", SPREAD: "spread", MIX: "blend" }[name] } }),
    ),
  );
  const litViews = lit.map((t) => t.createView());
  const ins = litViews.map((v, i) => [3 + i, v] as [number, GPUTextureView]);
  const spreadBG = [0, 1].map((k) => group(spreadPipe, [[0, lightU], [1, vol.createView()], [2, sVol], ...ins, [7, seep[k].createView()], [8, seep[1 - k].createView()]]));
  const mixU = ubo(32);
  const mixBG = [group(mixPipe, [[0, lightU], ...ins, [7, seep[0].createView()], [8, lightNow.createView()]]), group(mixPipe, [[0, mixU]], 1)];
  const relight = async () => {
    const t0 = performance.now();
    lf.set([...BOX_MIN, PERIOD, ...BOX_SIZE], 0);
    lu.set([nEmit, ...LDIMS, 0], 7);
    lf.set([look.winLight, look.podLight, look.spread, 1 - look.spread], 12);
    const bg = group(gatherPipe, [[0, lightU], [1, vol.createView()], [2, sVol], [3, emitBuf!], ...litViews.map((v, i) => [4 + i, v] as [number, GPUTextureView])]);
    const DEEP = 16;
    for (let z = 0; z < LDIMS[2]; z += DEEP) {
      lu[11] = z;
      device.queue.writeBuffer(lightU, 0, lightData);
      const enc = device.createCommandEncoder(),
        pass = enc.beginComputePass();
      pass.setPipeline(gatherPipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, DEEP / 4);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      say(`lighting ${Math.round((100 * (z + DEEP)) / LDIMS[2])}%`);
    }
    for (let round = 0; round < 12; round++) {
      const enc = device.createCommandEncoder();
      for (let k = 0; k < 8; k++) {
        const pass = enc.beginComputePass();
        pass.setPipeline(spreadPipe);
        pass.setBindGroup(0, spreadBG[k % 2]);
        pass.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, LDIMS[2] / 4);
        pass.end();
      }
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    state.lightMs = performance.now() - t0;
  };

  // ---- the picture
  const marchModule = shader("march", lookStruct() + marchCode);
  const marchPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: marchModule, entryPoint: "vs" },
    fragment: { module: marchModule, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
  });
  const frameU = ubo(144),
    frameData = new Float32Array(36);
  const lookU = ubo(keys.length * 16);
  let marchBG: GPUBindGroup;
  const bindMarch = () =>
    (marchBG = group(marchPipe, [
      [0, frameU],
      [1, lookU],
      [2, vol.createView()],
      [3, lightNow.createView()],
      [4, noise.createView()],
      [5, sVol],
      [6, sRep],
      [7, cellTex.createView()],
      [8, emitBuf!],
      [9, nearBuf!],
      [10, grainTex.createView()],
    ]));

  const postModule = shader("post", part(postCode, "FINAL"));
  const postPipe = (entry: string, to: GPUTextureFormat, add = false) =>
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: postModule, entryPoint: "vs" },
      fragment: { module: postModule, entryPoint: entry, targets: [{ format: to, blend: add ? { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } } : undefined }] },
    });
  const [downPipe, upPipe, lastPipe] = await Promise.all([postPipe("down", "rgba16float"), postPipe("up", "rgba16float", true), postPipe("last", format)]);
  const LEVELS = 6;
  type Step = { pipe: GPURenderPipeline; u: GPUBuffer; bg: GPUBindGroup; to: GPUTextureView | null; size: number[]; texel: number[]; first: number };
  let hdr: GPUTexture | null = null,
    glow: GPUTexture[] = [],
    steps: Step[] = [],
    drawn = [1, 1];
  const fit = (w: number, h: number) => {
    const cw = Math.max(2, Math.round(w * pixelRatio)),
      ch = Math.max(2, Math.round(h * pixelRatio));
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    // (the march is the cost: never more than about 1.1 million rays, unless asked)
    const scale = look.res * Math.min(1, Math.sqrt(num("rays", 1.1e6) / (cw * ch)));
    drawn = [Math.max(8, Math.round(cw * scale)), Math.max(8, Math.round(ch * scale))];
    hdr?.destroy();
    glow.forEach((t) => t.destroy());
    steps.forEach((s) => s.u.destroy());
    const target = (size: number[]) => device.createTexture({ size, format: "rgba16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    hdr = target(drawn);
    glow = Array.from({ length: LEVELS }, (_, i) => target([Math.max(1, drawn[0] >> (i + 1)), Math.max(1, drawn[1] >> (i + 1))]));
    const size = (t: GPUTexture) => [t.width, t.height];
    const step = (pipe: GPURenderPipeline, from: GPUTexture, to: GPUTexture | null, first = 0, extra: [number, GPUBindingResource][] = []): Step => {
      const u = ubo(48);
      return { pipe, u, bg: group(pipe, [[0, u], [1, from.createView()], [2, sFlat], ...extra]), to: to ? to.createView() : null, size: to ? size(to) : [cw, ch], texel: size(from).map((n) => 1 / n), first };
    };
    steps = [];
    for (let i = 0; i < LEVELS; i++) steps.push(step(downPipe, i ? glow[i - 1] : hdr, glow[i], i ? 0 : 1));
    for (let i = LEVELS - 1; i > 0; i--) steps.push(step(upPipe, glow[i], glow[i - 1]));
    steps.push(step(lastPipe, hdr, null, 0, [[3, glow[0].createView()]]));
  };

  const refresh = () => device.queue.writeBuffer(lookU, 0, packLook());
  let again = 0;
  const rebuild = (what: "all" | "light") => {
    state.busy = true;
    clearTimeout(again);
    again = window.setTimeout(async () => {
      if (what === "all") (await bake(), bindMarch());
      await relight();
      state.busy = false;
    }, 200);
  };

  const gui = new GUI({ title: "hive" });
  gui.close();
  for (const k of keys) {
    const changed = () => (STRUCTURE.includes(k) || k === "skinTh" ? rebuild("all") : RELIGHT.includes(k) ? rebuild("light") : k === "res" ? fit(width, height) : 0, refresh());
    if (typeof look[k] === "string") gui.addColor(look, k).onChange(changed);
    else if (ranges[k]) gui.add(look as unknown as Record<string, number>, k, ...(ranges[k] as [number, number, number])).onChange(changed);
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();

  fit(width, height);
  refresh();
  await bake();
  bindMarch();
  await relight();
  state.busy = false;
  state.ready = true;
  note?.remove();
  console.log(`hive: ${JSON.stringify(state.counts)}, bake ${state.bakeMs.toFixed(0)} ms, light ${state.lightMs.toFixed(0)} ms`);
  Object.assign(window, { __hive: { look, state, refresh, rebuild, fit: () => fit(width, height), device } });

  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: number[]) => a.map((v) => v / Math.hypot(...a));
  const TAU = Math.PI * 2;
  const bump = (x: number) => (0.5 + 0.5 * Math.cos(TAU * x)) ** 2;
  let waiting = false;

  const frame = (t: number) => {
    if (!hdr) return;
    // the walk: one length of the tunnel a loop, a footfall's rise and sway, a slow look about
    const z = t * PERIOD,
      eye = eyeAt(z);
    eye[1] += 0.016 * Math.sin(TAU * 34 * t);
    eye[0] += 0.012 * Math.sin(TAU * 17 * t);
    const ahead = eyeAt(z + 5);
    const to = [ahead[0] + 0.9 * Math.sin(TAU * t + 0.6) + 0.4 * Math.sin(2 * TAU * t), 1.85 + 0.4 * Math.sin(2 * TAU * t + 1.0), ahead[2]];
    const fw = unit([to[0] - eye[0], to[1] - eye[1], to[2] - eye[2]]);
    const rt = unit(cross(fw, [0, 1, 0])),
      up = cross(rt, fw);
    const tanFov = Math.tan((look.fov * Math.PI) / 360);
    frameData.set([
      ...eye,
      t,
      ...fw,
      tanFov,
      ...rt,
      drawn[0] / drawn[1],
      ...up,
      state.frame,
      ...drawn,
      PERIOD,
      look.beats * t,
      ...BOX_MIN,
      (2 * tanFov) / drawn[1],
      ...BOX_SIZE,
      70,
      nEmit,
      GLINT.far,
      0,
      0,
      ...GLINT.n,
      GLINT.cell,
    ]);
    device.queue.writeBuffer(frameU, 0, frameData);
    const w = [0, 1, 2, 3].map((g) => look.lightBase + look.lightPulse * bump(look.beats * t - g / 4 - 0.06));
    device.queue.writeBuffer(mixU, 0, new Float32Array([...w, look.bounce, look.ambient, 0, 0]));

    const enc = device.createCommandEncoder();
    const mix = enc.beginComputePass();
    mix.setPipeline(mixPipe);
    mix.setBindGroup(0, mixBG[0]);
    mix.setBindGroup(1, mixBG[1]);
    mix.dispatchWorkgroups(LDIMS[0] / 4, LDIMS[1] / 4, LDIMS[2] / 4);
    mix.end();
    const draw = (pipe: GPURenderPipeline, bg: GPUBindGroup, to: GPUTextureView, keep = false) => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: to, loadOp: keep ? "load" : "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    };
    draw(marchPipe, marchBG, hdr.createView());
    for (const s of steps) {
      device.queue.writeBuffer(s.u, 0, new Float32Array([...s.size, ...s.texel, look.bloomThr, look.bloom / LEVELS, look.exposure, look.grain, look.vignette, t, s.first, 0]));
      draw(s.pipe, s.bg, s.to ?? context.getCurrentTexture().createView(), s.pipe === upPipe);
    }
    device.queue.submit([enc.finish()]);
    state.frame++;
  };
  wrap.render = ({ playhead }) => {
    if (state.pause) return;
    frame(state.hold >= 0 ? state.hold : playhead);
    if (!waiting) {
      waiting = true;
      const t0 = performance.now();
      device.queue.onSubmittedWorkDone().then(() => {
        state.ms = state.ms ? state.ms * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;
        waiting = false;
      });
    }
    stats.update();
  };
  /** what a frame at t costs the card, in ms: drawn one at a time, each waited for (the running figure in
   *  state.ms is only good under 16 ms: over that, frames queue and it reads several times too high) */
  const time = async (t: number, n = 30) => {
    state.pause = true;
    await device.queue.onSubmittedWorkDone();
    frame(t);
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      frame(t);
      await device.queue.onSubmittedWorkDone();
    }
    state.pause = false;
    return (performance.now() - t0) / n;
  };
  Object.assign((window as unknown as { __hive: object }).__hive, { time, seconds: settings.duration / 1000 });
  wrap.resize = ({ width: w, height: h }) => ((width = w), (height = h), fit(w, h));
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    device.destroy();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 20_000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
