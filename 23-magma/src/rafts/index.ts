// Magma from above with floating rafts of crust (rafts.html): a still for now, built for motion. The rafts are objects in a
// buffer (placed here, largest first, without overlaps); rafts.wgsl stamps them into a height field, lays the lava skin round
// them, blurs the lava's glow to light their sides, and shades it all; then bloom and the finish from junction/post.wgsl.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { frameCap } from "../cap";
import { makeLut } from "../lut";
import commonCode from "../common.wgsl?raw";
import raftsCode from "./rafts.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const CAP = 3000;
export const look = {
  gain: 20,
  kmin: 900,
  kmax: 1230,
  open: 0.8, // bright patches where the skin is torn
  plates: 14, // crust fragments per unit
  crackW: 0.004, // gap between fragments
  sub: 0.7, // how much the smaller fragments fill in
  wrinkles: 220, // streaks per unit
  crackT: 0.8, // open lava
  skinT: 0.5, // lava just uncovered
  seam: 0.7, // hot lava pushed up round the rafts
  skinSheen: 0.5,
  albedo: 0.03,
  sheen: 0.6,
  relief: 1.5,
  rockGlow: 0.35,
  raftH: 0.09, // height of a raft for its size
  key: 3.2,
  keyAz: 135,
  keyEl: 24,
  sky: 0.4,
  seed: 1,
  tries: 4000,
  biggest: 0.09,
  smallest: 0.006,
  exposure: 1,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.4,
  flow: 0.022, // mean speed, screen heights a second
  flowDir: -75, // degrees
  period: 5, // seconds the flowmap runs before it starts over
  spin: 1, // how much the eddies turn the rafts
  draft: 0.35, // how deep a raft floats, of its height
  bob: 0.22, // how much it rises and sinks and rocks
  sinkSmall: 3.5, // the small ones bob more, under and up again
  detail: 2.5, // millions of pixels drawn, at most; the picture is scaled up to the canvas
};
const ranges: Record<string, [number, number, number]> = {
  gain: [0.2, 10, 0.05], kmin: [400, 1100, 5], kmax: [900, 1800, 5], open: [0, 1.5, 0.01], plates: [2, 60, 0.5], crackW: [0.0005, 0.015, 0.0001], sub: [0, 1, 0.01], wrinkles: [0, 600, 1],
  crackT: [0, 1.2, 0.01], skinT: [0, 0.8, 0.01], seam: [0, 2, 0.01], skinSheen: [0, 3, 0.01], albedo: [0.01, 0.5, 0.005], sheen: [0, 3, 0.01], relief: [0, 3, 0.01], rockGlow: [0, 4, 0.01],
  raftH: [0, 0.3, 0.005], key: [0, 8, 0.01], keyAz: [-180, 180, 1], keyEl: [3, 89, 1], sky: [0, 4, 0.01], seed: [1, 99, 1], tries: [10, 20000, 10], biggest: [0.01, 0.3, 0.001], smallest: [0.002, 0.05, 0.0005],
  exposure: [0.1, 6, 0.01], bloom: [0, 2, 0.01], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], flow: [0, 0.2, 0.001], flowDir: [-180, 180, 1], period: [0.5, 20, 0.1], spin: [0, 4, 0.01], draft: [0, 1.5, 0.01], bob: [0, 1, 0.01], sinkSmall: [0, 8, 0.05], detail: [0.2, 8, 0.1],
};

const f16 = (h: number) => {
  const e = (h >> 10) & 31;
  const m = h & 1023;
  const v = e === 0 ? m * 2 ** -24 : e === 31 ? Infinity : (1 + m / 1024) * 2 ** (e - 15);
  return h & 0x8000 ? -v : v;
};
const mulberry = (a: number) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// darts from the biggest size down to the smallest, kept where they overlap nothing, denser in some places than others
const placeRafts = (aspect: number) => {
  const rnd = mulberry(look.seed * 7919);
  const [hx, hy] = [aspect / 2 + 0.1, 0.6];
  const out: number[][] = [];
  const dens = (x: number, y: number) => 0.55 + 0.45 * Math.sin(x * 4.1 + 1.3 + Math.sin(y * 3.3)) * Math.cos(y * 2.7 - 0.4);
  for (let t = 0; t < look.tries && out.length < CAP; t++) {
    const s = look.biggest * Math.pow(look.smallest / look.biggest, Math.pow(t / look.tries, 0.6));
    const x = (rnd() * 2 - 1) * hx;
    const y = (rnd() * 2 - 1) * hy;
    if (rnd() > dens(x, y)) continue;
    const gap = 0.15 * s + 0.003;
    if (out.some((r) => Math.hypot(r[0] - x, r[1] - y) < (r[3] + s) * 0.92 + gap)) continue;
    out.push([x, y, rnd() * Math.PI * 2, s, rnd() * 100, s * look.raftH, s > 0.03 && rnd() < 0.4 ? 0.75 : 0, 0]);
  }
  return out;
};

// the flow over the surface, as in rafts.wgsl: (velocity, vorticity)
const MODES = [
  [3.1, 1.7, 0.11, 0.3],
  [-2.3, 4.4, -0.07, 1.9],
  [5.7, -3.2, 0.15, 4.1],
];
const meanFlow = () => {
  const a = (look.flowDir * Math.PI) / 180;
  return [Math.cos(a) * look.flow, Math.sin(a) * look.flow];
};
const flowV = (x: number, y: number, t: number) => {
  const U = meanFlow();
  const v = [U[0], U[1], 0];
  for (const [kx, ky, om, ph0] of MODES) {
    const k = Math.hypot(kx, ky);
    const A = (0.45 * Math.hypot(U[0], U[1])) / k;
    const ph = kx * x + ky * y + om * t + ph0;
    v[0] += A * ky * Math.cos(ph);
    v[1] -= A * kx * Math.cos(ph);
    v[2] += A * k * k * Math.sin(ph);
  }
  return v;
};
type Raft = { x: number; y: number; a: number; s: number; seed: number; H: number; crack: number; w1: number; p1: number; w2: number; p2: number };
// the rafts float: carried by the flow at their middle, turned by its eddies, pushed apart where they touch, and taken
// round from one edge of the field to the other off screen; each floats at a level that rises and falls and tilts
const stepRafts = (rafts: Raft[], aspect: number, t: number, dt: number, out: Float32Array) => {
  for (const r of rafts) {
    const [vx, vy, wz] = flowV(r.x, r.y, t);
    r.x += vx * dt;
    r.y += vy * dt;
    r.a += 0.5 * wz * dt * look.spin;
  }
  for (let i = 0; i < rafts.length; i++) {
    const a = rafts[i];
    for (let j = i + 1; j < rafts.length; j++) {
      const b = rafts[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const m = (a.s + b.s) * 0.85;
      const d2 = dx * dx + dy * dy;
      if (d2 >= m * m || d2 < 1e-12) continue;
      const d = Math.sqrt(d2);
      const push = Math.min((m - d) * 0.3, 0.002);
      const [ma, mb] = [a.s * a.s, b.s * b.s];
      a.x -= (dx / d) * push * (mb / (ma + mb));
      a.y -= (dy / d) * push * (mb / (ma + mb));
      b.x += (dx / d) * push * (ma / (ma + mb));
      b.y += (dy / d) * push * (ma / (ma + mb));
    }
  }
  const [hx, hy] = [aspect / 2 + 0.12, 0.62];
  rafts.forEach((r, i) => {
    if (r.x < -hx) r.x += 2 * hx;
    if (r.x > hx) r.x -= 2 * hx;
    if (r.y < -hy) r.y += 2 * hy;
    if (r.y > hy) r.y -= 2 * hy;
    const amp = look.bob * (r.s < 0.025 ? look.sinkSmall : 1);
    const level = (look.draft + amp * Math.sin(r.w1 * t + r.p1)) * r.H;
    const tilt = 0.6 * look.bob * r.H;
    out.set([r.x, r.y, r.a, r.s, r.seed, r.H, r.crack, 0, level, tilt * Math.cos(r.w2 * t + r.p2), tilt * Math.sin(r.w2 * t * 1.3 + r.p2), 0], i * 12);
  });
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
  const rm = await module(commonCode + raftsCode, "rafts");
  const pm = await module(postCode, "post");

  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const VF = GPUShaderStage.VERTEX | F;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, buffer: { type: "read-only-storage" } },
      ...[2, 3, 4].map((binding) => ({ binding, visibility: F, texture: { sampleType: "float" as const } })),
      { binding: 5, visibility: F, sampler: { type: "filtering" } },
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
  const MAX: GPUBlendState = { color: { operation: "max", srcFactor: "one", dstFactor: "one" }, alpha: { operation: "max", srcFactor: "one", dstFactor: "one" } };
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState, vert = "vs", strip = false) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: strip ? "triangle-strip" : "triangle-list" },
    });
  const pRaft = pipe(rm, layout, "fsRaft", HDR, MAX, "vsRaft", true);
  const pLava = pipe(rm, layout, "fsLava", HDR);
  const pEmit = pipe(rm, layout, "fsEmit", HDR);
  const pSkin = pipe(rm, layout, "fsSkin", HDR);
  const pShade = pipe(rm, layout, "fsShade", HDR);
  const pBlur = pipe(pm, postLayout, "fsBlur", HDR);
  const pDown = pipe(pm, postLayout, "fsDown", HDR);
  const pUp = pipe(pm, postLayout, "fsUp", HDR, ADD);
  const pFinal = pipe(pm, postLayout, "fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const UB = uniform(44);
  const raftBuf = device.createBuffer({ size: CAP * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bind = (a: GPUTexture, b?: GPUTexture) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: UB } },
        { binding: 1, resource: { buffer: raftBuf } },
        { binding: 2, resource: a.createView() },
        { binding: 3, resource: (b ?? dummy).createView() },
        { binding: 4, resource: lutTex.createView() },
        { binding: 5, resource: linear },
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

  type Pics = { key: string; all: GPUTexture[]; skin: GPUTexture; bake: number[]; raft: GPUTexture; H: GPUTexture; eA: GPUTexture; eB: GPUTexture; hdr: GPUTexture; bl: GPUTexture[]; binds: Record<string, GPUBindGroup>; blurs: GPUBindGroup[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    const raft = tex(w, h, HDR, R_USE);
    const H = tex(w, h, HDR, R_USE);
    const [qw, qh] = [Math.max(1, w >> 2), Math.max(1, h >> 2)];
    const eA = tex(qw, qh, HDR, R_USE);
    const eB = tex(qw, qh, HDR, R_USE);
    const hdr = tex(w, h, HDR, R_USE);
    const sizes: [number, number][] = [];
    let [sw, sh] = [w, h];
    for (let i = 0; i < LEVELS; i++) {
      [sw, sh] = [Math.max(1, sw >> 1), Math.max(1, sh >> 1)];
      sizes.push([sw, sh]);
    }
    const bl = sizes.map(([a, b]) => tex(a, b, HDR, R_USE));
    // the glow: blurred across, then down, twice, the second time wider
    const blurs = [
      [1, 0, 1.5],
      [0, 1, 1.5],
      [1, 0, 4],
      [0, 1, 4],
    ].map(([dx, dy, st], i) => {
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / qw, 1 / qh, dx, dy, st, 0, 0, 0, 1 / qw, 1 / qh, 0, 0]));
      return postBind(ub, i % 2 === 0 ? eA : eB);
    });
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
    // the skin's texture: the view and a margin for the flowmap to read from, at the view's own texel
    const tx = 1 / h;
    const [bx, by] = [w / h / 2 + 0.15, 0.65];
    const skin = tex(Math.ceil((2 * bx) / tx), Math.ceil((2 * by) / tx), HDR, R_USE);
    const bake = [-bx, -by, skin.width * tx, skin.height * tx, tx, tx, 0, 0];
    const binds = { raft: bind(dummy), skin: bind(dummy), lava: bind(raft, skin), emit: bind(H), shade: bind(H, eA) };
    pics = { key, skin, bake, all: [raft, H, eA, eB, hdr, skin, ...bl], raft, H, eA, eB, hdr, bl, binds, blurs, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  const state = { frame: 0, simTime: 0, count: 0 };
  const cap = frameCap(60);
  const arr = new Float32Array(44);
  let raftKey = "";
  let skinKey = "";
  let rafts: Raft[] = [];
  const raftArr = new Float32Array(CAP * 12);
  wrap.render = () => {
    if (!cap()) return;
    const dt = 1 / 60;
    state.simTime += dt;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h}`;
    if (pics?.key !== key) makePics(key, w, h);
    const p = pics!;
    const rk = `${look.seed} ${look.tries} ${look.biggest} ${look.smallest} ${look.raftH} ${(w / h).toFixed(3)}`;
    if (rk !== raftKey) {
      raftKey = rk;
      const rnd = mulberry(look.seed * 31 + 5);
      rafts = placeRafts(w / h).map(([x, y, a, s, seed, H, crack]) => ({ x, y, a, s, seed, H, crack, w1: 0.2 + 0.35 * rnd(), p1: rnd() * 7, w2: 0.15 + 0.3 * rnd(), p2: rnd() * 7 }));
      state.count = rafts.length;
    }
    stepRafts(rafts, w / h, state.simTime, dt, raftArr);
    device.queue.writeBuffer(raftBuf, 0, raftArr, 0, rafts.length * 12);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    arr.set([0, 0, 1, w / h], 0);
    arr.set([w, h, state.simTime, 0], 4);
    arr.set([look.gain, look.kmin, look.kmax, look.open], 8);
    arr.set([look.plates, look.crackW, look.sub, look.wrinkles], 12);
    arr.set([look.albedo, look.sheen, look.relief, look.rockGlow], 16);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.key], 20);
    arr.set([look.sky, look.raftH, look.seam, look.skinSheen], 24);
    arr.set([look.crackT, look.skinT, 0, 0], 28);
    arr.set([...meanFlow(), state.simTime, look.period], 32);
    arr.set(p.bake, 36);
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / cw, 1 / ch, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const draw = (view: GPUTexture, pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear", n = 3, inst = 1) => {
      // the rafts' height clears to -1: no rock there at all
      const clearValue = pl === pRaft ? [-1, 0, 0, 0] : [0, 0, 0, 0];
      const r = enc.beginRenderPass({ colorAttachments: [{ view: view.createView(), loadOp: load, storeOp: "store", clearValue }] });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(n, inst);
      r.end();
    };
    const sk = `${key} ${look.open} ${look.plates} ${look.crackW} ${look.sub} ${look.wrinkles} ${look.crackT} ${look.skinT} ${look.flowDir}`;
    if (sk !== skinKey) draw(p.skin, pSkin, p.binds.skin);
    skinKey = sk;
    draw(p.raft, pRaft, p.binds.raft, "clear", 4, state.count);
    draw(p.H, pLava, p.binds.lava);
    draw(p.eA, pEmit, p.binds.emit);
    p.blurs.forEach((b, i) => draw(i % 2 === 0 ? p.eB : p.eA, pBlur, b));
    draw(p.hdr, pShade, p.binds.shade);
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
    device.destroy();
  };
  // values under a pixel, for checking: the height field and the shaded picture
  const peek = async (x = 0.5, y = 0.5) => {
    const p = pics!;
    const out: Record<string, number[]> = {};
    for (const [name, t, bytes] of [["H", p.H, 8], ["raft", p.raft, 8], ["hdr", p.hdr, 8]] as [string, GPUTexture, number][]) {
      const buf = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: t, origin: [Math.floor(t.width * x), Math.floor(t.height * y)] }, { buffer: buf, bytesPerRow: 256 }, [1, 1]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const raw = buf.getMappedRange().slice(0, bytes);
      out[name] = bytes === 16 ? [...new Float32Array(raw)] : [...new Uint16Array(raw)].map(f16);
      buf.destroy();
    }
    return out;
  };
  const step = async () => {
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  Object.assign(window, { __magma: { look, state, device, step, probe: async (x = 0.5, y = 0.5) => ({ rafts: state.count, ...(await peek(x, y)) }) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: 20_000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
