// The breathing planet (planet.html): a black planet of crust plates over magma, swelling with each breath so the cracks
// between the plates open and glow; some plates tilt, turn and sink, the hole skins over and new crust rises. The plates
// (a weighted spherical Voronoi) and their cube lookup are made here once; each frame every plate gets its rigid transform
// and its crack widths, from periodic functions of the loop phase, so the whole thing loops exactly. planet.wgsl marches it.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { makeLut } from "../lut";
import planetCode from "./planet.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const MAXN = 12; // neighbours a plate can have (as in planet.wgsl)
const LS = 192; // lookup cube face size
const DYN = 8; // vec4 per plate of what changes every frame
export const look = {
  period: 9, // seconds of the loop
  breaths: 1, // per loop
  breath: 0.022, // the radius swells by this much
  gap: 0.004, // half width of an ordinary crack
  rift: 0.065, // and of the great rifts at the inhale
  sinkers: 11, // plates that go down and come back each loop
  sink: 0.11,
  bevel: 0.007,
  relief: 1,
  crack: 1, // fine cracks in the plates
  skin: 1, // crust forming on open melt
  gain: 16,
  kmin: 880,
  kmax: 1260,
  albedo: 0.03,
  rough: 0.42,
  rockGlow: 1,
  underGlow: 1, // the red-hot underside of the slabs
  hotEdge: 1,
  key: 0.35,
  keyAz: 140,
  keyEl: 35,
  rim: 1,
  stars: 1,
  sway: 8, // degrees the planet turns back and forth over a loop
  turns: 0, // and whole turns it makes in a loop
  fov: 30,
  exposure: 1,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.45,
};
const ranges: Record<string, [number, number, number]> = {
  period: [3, 30, 0.5], breaths: [1, 4, 1], breath: [0, 0.08, 0.001], gap: [0, 0.015, 0.0001], rift: [0, 0.06, 0.0005], sinkers: [0, 30, 1], sink: [0, 0.2, 0.001],
  bevel: [0.0005, 0.02, 0.0005], relief: [0, 3, 0.01], crack: [0, 2, 0.01], skin: [0, 1.5, 0.01], gain: [0.5, 80, 0.1], kmin: [500, 1100, 5], kmax: [1000, 1800, 5],
  albedo: [0.005, 0.3, 0.001], rough: [0.05, 1, 0.01], rockGlow: [0, 5, 0.01], underGlow: [0, 2, 0.01], hotEdge: [0, 3, 0.01], key: [0, 5, 0.01], keyAz: [-180, 180, 1], keyEl: [-89, 89, 1],
  rim: [0, 5, 0.01], stars: [0, 3, 0.01], sway: [0, 45, 0.5], turns: [-3, 3, 1], fov: [10, 90, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01],
};

// ---------------------------------------------------------------- the plates, once
type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mulberry = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const R0 = 1;
const makePlates = (seed: number) => {
  const rnd = mulberry(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const C: V3[] = [];
  const W: number[] = [];
  // dart throwing with a radius of its own for every plate, so big and small plates mix; the weights follow the radius
  // (a power diagram on the sphere: the score dot(d, c) + w is about 1 - (angle^2 - 2w) / 2)
  const rad: number[] = [];
  for (let tries = 0; tries < 20000 && C.length < 110; tries++) {
    const c = norm([gauss(), gauss(), gauss()]);
    const r = 0.11 + 0.34 * rnd() ** 1.6;
    let ok = true;
    for (let i = 0; i < C.length && ok; i++) if (Math.acos(Math.min(1, dot(c, C[i]))) < (r + rad[i]) * 0.62) ok = false;
    if (!ok) continue;
    C.push(c);
    rad.push(r);
    W.push(0.5 * r * r * 0.55 + (rnd() - 0.5) * 0.008);
  }
  // fragmented zones: clusters of small plates
  for (let c = 0; c < 4; c++) {
    const cc = norm([gauss(), gauss(), gauss()]);
    const n = 3 + Math.floor(rnd() * 4);
    for (let m = 0; m < n; m++) {
      const t1 = norm(cross(cc, norm([gauss(), gauss(), gauss()])));
      const s = 0.05 + rnd() * 0.15;
      C.push(norm([cc[0] + t1[0] * s, cc[1] + t1[1] * s, cc[2] + t1[2] * s]));
      W.push(0.004 + rnd() * 0.004);
    }
  }
  const N = C.length;
  // the lookup: four nearest (by weighted score) for every texel of a cube; and who borders whom
  const look4 = new Uint8Array(6 * LS * LS * 4);
  const pair = new Map<number, number>();
  const cover = new Array(N).fill(0);
  const sc = new Float64Array(N);
  const idx = new Int32Array(N);
  for (let f = 0; f < 6; f++)
    for (let y = 0; y < LS; y++)
      for (let x = 0; x < LS; x++) {
        const a = ((x + 0.5) / LS) * 2 - 1;
        const b = ((y + 0.5) / LS) * 2 - 1;
        const s = f % 2 === 0 ? 1 : -1;
        const d = norm(f < 2 ? [s, a, b] : f < 4 ? [a, s, b] : [a, b, s]);
        for (let i = 0; i < N; i++) {
          sc[i] = dot(d, C[i]) + W[i];
          idx[i] = i;
        }
        // partial sort for the top four
        for (let k = 0; k < 4; k++) {
          let bi = k;
          for (let i = k + 1; i < N; i++) if (sc[idx[i]] > sc[idx[bi]]) bi = i;
          [idx[k], idx[bi]] = [idx[bi], idx[k]];
        }
        const o = ((y * 6 * LS) + f * LS + x) * 4;
        for (let k = 0; k < 4; k++) look4[o + k] = idx[k];
        cover[idx[0]]++;
        const [i0, i1] = [Math.min(idx[0], idx[1]), Math.max(idx[0], idx[1])];
        pair.set(i0 * 1024 + i1, (pair.get(i0 * 1024 + i1) ?? 0) + 1);
        // near a triple point the third one borders too
        if (sc[idx[1]] - sc[idx[2]] < 0.01) {
          for (const j of [idx[0], idx[1]]) {
            const [a0, a1] = [Math.min(j, idx[2]), Math.max(j, idx[2])];
            pair.set(a0 * 1024 + a1, (pair.get(a0 * 1024 + a1) ?? 0) + 1);
          }
        }
      }
  const nb: [number, number][][] = Array.from({ length: N }, () => []);
  for (const [key, cnt] of pair) {
    const i = Math.floor(key / 1024);
    const j = key % 1024;
    nb[i].push([j, cnt]);
    nb[j].push([i, cnt]);
  }
  for (const l of nb) l.sort((a, b) => b[1] - a[1]);
  const planes = new Float32Array(N * MAXN * 4);
  const info = new Float32Array(N * 8);
  const nbr: number[][] = [];
  for (let i = 0; i < N; i++) {
    const list = nb[i].slice(0, MAXN).map((e) => e[0]);
    nbr.push(list);
    list.forEach((j, k) => {
      const dd: V3 = [C[i][0] - C[j][0], C[i][1] - C[j][1], C[i][2] - C[j][2]];
      const l = Math.hypot(...dd);
      planes.set([dd[0] / l, dd[1] / l, dd[2] / l, ((W[i] - W[j]) * R0) / l], (i * MAXN + k) * 4);
    });
    info.set([...C[i], list.length], i * 8);
    info.set([R0 + 0.003 + rnd() * 0.011, R0 - 0.055 - rnd() * 0.02, 0.04 + rnd() * 0.16, 0.5 + rnd()], i * 8 + 4);
  }
  // the great rifts: boundaries that lie along three great circles open wide at the inhale, in a wave along each
  const axes: V3[] = [0, 1, 2].map(() => norm([gauss(), gauss(), gauss()]));
  const hp = (i: number, j: number, s: number) => mulberry(Math.min(i, j) * 7919 + Math.max(i, j) * 104729 + s)();
  const gapW: number[][] = [];
  const riftA: number[][] = [];
  const riftD: number[][] = [];
  for (let i = 0; i < N; i++) {
    gapW.push(nbr[i].map((j) => 0.5 + hp(i, j, 1)));
    riftA.push([]);
    riftD.push([]);
    for (const j of nbr[i]) {
      const mid = norm([C[i][0] + C[j][0], C[i][1] + C[j][1], C[i][2] + C[j][2]]);
      let amp = 0;
      let del = 0;
      axes.forEach((ax, k) => {
        if (Math.abs(dot(mid, ax)) < 0.14) {
          // where along the circle: the opening travels round it
          const e1 = norm(cross(ax, [0.3, 0.5, 0.8]));
          const e2 = cross(ax, e1);
          const ang = Math.atan2(dot(mid, e2), dot(mid, e1));
          const a = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(ang * 2 + k * 2.1))) * (1 - Math.abs(dot(mid, ax)) / 0.14) ** 0.5;
          if (a > amp) {
            amp = a;
            del = 0.12 * Math.sin(ang + k);
          }
        }
      });
      riftA[i].push(amp);
      riftD[i].push(del);
    }
  }
  // the plates that sink and come back: not touching each other, not the smallest
  const order = Array.from({ length: N }, (_, i) => i).sort(() => rnd() - 0.5);
  const sinkers: number[] = [];
  const taken = new Set<number>();
  for (const i of order) {
    if (cover[i] < 900 || taken.has(i)) continue;
    sinkers.push(i);
    taken.add(i);
    nbr[i].forEach((j) => taken.add(j));
  }
  const per = C.map(() => ({ axis: [0, 0, 1] as V3, o1: rnd(), o2: rnd(), sgn: rnd() < 0.5 ? -1 : 1, off: rnd() }));
  per.forEach((p, i) => (p.axis = norm(cross(C[i], norm([gauss(), gauss(), gauss()])))));
  sinkers.forEach((i, k) => (per[i].off = (k + 0.5 * rnd()) / sinkers.length));
  return { N, C, planes, info, look4, nbr, gapW, riftA, riftD, sinkers, per };
};

// rotation about an axis, row major
const rotM = (a: V3, t: number) => {
  const [x, y, z] = a;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
};
const mul3 = (A: number[], B: number[]) => {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
  return o;
};
const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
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
  const sm = await module(planetCode, "planet");
  const pm = await module(postCode, "post");

  const P = makePlates(23);
  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const lutTex = tex(512, 1, "rgba32float", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lutTex }, makeLut(), { bytesPerRow: 512 * 16 }, [512, 1]);
  const lookTex = tex(6 * LS, LS, "rgba8uint", GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
  device.queue.writeTexture({ texture: lookTex }, P.look4, { bytesPerRow: 6 * LS * 4 }, [6 * LS, LS]);
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const storage = (data: Float32Array<ArrayBuffer>) => {
    const b = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const planesB = storage(P.planes);
  const infoB = storage(P.info);
  const dynArr = new Float32Array(P.N * DYN * 4);
  const dynB = storage(dynArr);
  const planesDArr = new Float32Array(P.planes.length);
  const planesDB = storage(planesDArr);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const F = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: F, buffer: { type: "read-only-storage" as const } })),
      { binding: 4, visibility: F, texture: { sampleType: "uint" } },
      { binding: 5, visibility: F, texture: { sampleType: "float" } },
      { binding: 6, visibility: F, sampler: { type: "filtering" } },
      { binding: 7, visibility: F, buffer: { type: "read-only-storage" } },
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
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, vert: string, entryPoint: string, fmt: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: [{ format: fmt, blend }] },
      primitive: { topology: "triangle-list" },
    });
  const pPlanet = pipe(sm, layout, "vsFull", "fsPlanet", HDR);
  const pDown = pipe(pm, postLayout, "vs", "fsDown", HDR);
  const pUp = pipe(pm, postLayout, "vs", "fsUp", HDR, ADD);
  const pFinal = pipe(pm, postLayout, "vs", "fsFinal", format);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const UB = uniform(52);
  const bgMain = device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: UB } },
      { binding: 1, resource: { buffer: planesB } },
      { binding: 2, resource: { buffer: infoB } },
      { binding: 3, resource: { buffer: dynB } },
      { binding: 4, resource: lookTex.createView() },
      { binding: 5, resource: lutTex.createView() },
      { binding: 6, resource: linear },
      { binding: 7, resource: { buffer: planesDB } },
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

  const camera = new PerspectiveCamera(look.fov, 1, 0.1, 40);
  camera.up.set(0, 0, 1);
  camera.position.set(0.6, -7.9, 2.4);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.update();
  const vp = new Matrix4();
  const proj = new Matrix4();
  const ivp = new Matrix4();
  const spinM = new Matrix4();
  const eye = new Vector3();
  const keyV = new Vector3();

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  // every plate's transform and crack widths at a phase of the loop
  const animate = (ph: number) => {
    const TAU = Math.PI * 2;
    const breath = 0.5 - 0.5 * Math.cos(TAU * ph * look.breaths);
    const R = R0 + look.breath * breath;
    const nSink = Math.min(look.sinkers, P.sinkers.length);
    let maxTilt = 0.02;
    for (let i = 0; i < P.N; i++) {
      const pp = P.per[i];
      const c = P.C[i];
      const o = i * DYN * 4;
      let tilt = 0.018 * Math.sin(TAU * (ph + pp.o1));
      let sink = 0.0025 * Math.sin(TAU * (2 * ph + pp.o2));
      let spin = 0;
      let heatTop = 0;
      let holeT = 0;
      let holeSkin = 0;
      const k = P.sinkers.indexOf(i);
      if (k >= 0 && k < nSink) {
        // down: it tips, turns and goes under; the hole is hot, then skins over; then it rises again as new crust
        const s = (((ph + pp.off) % 1) + 1) % 1;
        sink = look.sink * (ss(0.3, 0.58, s) - ss(0.7, 0.95, s));
        tilt = pp.sgn * 0.34 * ss(0.14, 0.48, s) * (1 - ss(0.58, 0.68, s));
        spin = pp.sgn * 0.2 * ss(0.3, 0.56, s) * (1 - ss(0.58, 0.7, s));
        maxTilt = Math.max(maxTilt, Math.abs(tilt) + Math.abs(spin) * 0.3);
        const age = Math.max(s - 0.42, 0);
        holeT = ss(0.36, 0.46, s) * (0.45 + 0.6 * Math.exp(-age / 0.12)) * (1 - ss(0.9, 0.98, s));
        holeSkin = ss(0.44, 0.8, s);
        heatTop = ss(0.62, 0.72, s) * (1 - ss(0.76, 1.0, s));
      }
      const rot = mul3(rotM(c, spin), rotM(pp.axis, tilt));
      // q = M (p - pivot - t) + pivot, M = rot transposed
      const M = [rot[0], rot[3], rot[6], rot[1], rot[4], rot[7], rot[2], rot[5], rot[8]];
      const pv: V3 = [c[0] * R0, c[1] * R0, c[2] * R0];
      const lift = R - R0 - sink;
      const pt: V3 = [pv[0] + c[0] * lift, pv[1] + c[1] * lift, pv[2] + c[2] * lift];
      for (let r = 0; r < 3; r++) {
        const row: V3 = [M[r * 3], M[r * 3 + 1], M[r * 3 + 2]];
        dynArr.set([...row, pv[r] - dot(row, pt)], o + r * 4);
      }
      dynArr.set([heatTop, holeT, holeSkin, sink], o + 12);
      const g = P.gapW[i];
      for (let n = 0; n < MAXN; n++) {
        let v = 0;
        if (n < g.length) {
          const open = 0.5 - 0.5 * Math.cos(TAU * (ph * look.breaths - P.riftD[i][n]));
          v = look.gap * g[n] * (0.95 + 0.5 * breath) + look.rift * P.riftA[i][n] * open * open;
        }
        dynArr[o + 16 + n] = v;
        const pi = (i * MAXN + n) * 4;
        planesDArr.set([P.planes[pi], P.planes[pi + 1], P.planes[pi + 2], P.planes[pi + 3] - v], pi);
      }
    }
    return { breath, R, maxTilt };
  };

  const state = { frame: 0, simTime: 0, phase: 0, hold: false }; // hold: only step() draws (for timing)
  let forced = false;
  const arr = new Float32Array(52);
  let last = performance.now();
  wrap.render = () => {
    if (state.hold && !forced) return;
    const now = performance.now();
    state.simTime += Math.min(0.05, (now - last) / 1000);
    last = now;
    const ph = (state.simTime / look.period) % 1;
    state.phase = ph;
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
    // the planet turns a little back and forth: rays go into its frame
    const sw = ((look.sway * Math.PI) / 180) * Math.sin(2 * Math.PI * ph) + 2 * Math.PI * Math.round(look.turns) * ph;
    spinM.makeRotationZ(-sw);
    ivp.copy(vp).invert().premultiply(spinM);
    eye.copy(camera.position).applyMatrix4(spinM);
    const az = (look.keyAz * Math.PI) / 180;
    const el = (look.keyEl * Math.PI) / 180;
    keyV.set(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)).applyMatrix4(spinM);
    const { breath, R, maxTilt } = animate(ph);
    device.queue.writeBuffer(dynB, 0, dynArr);
    device.queue.writeBuffer(planesDB, 0, planesDArr);
    const heat = 0.5 + 0.5 * Math.sin(2 * Math.PI * ph * look.breaths - Math.PI / 2 - 0.5);
    const flowA = 2 * Math.PI * ph;
    arr.set(ivp.elements, 0);
    arr.set([eye.x, eye.y, eye.z, ph], 16);
    arr.set([look.gain, look.kmin, look.kmax, heat], 20);
    arr.set([R, R0, 0.02, look.bevel], 24);
    arr.set([look.albedo, look.rough, look.rockGlow, look.key], 28);
    arr.set([keyV.x, keyV.y, keyV.z, look.hotEdge], 32);
    arr.set([Math.cos(flowA) * 0.8, Math.sin(flowA) * 0.8, look.crack, look.relief], 36);
    arr.set([1 / w, 1 / h, look.rim, look.stars], 40);
    arr.set([breath, P.N, look.underGlow, look.skin], 44);
    arr.set([R + 0.024 + maxTilt * 0.3, 0, 0, 0], 48);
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
    draw(p.hdr, pPlanet, bgMain);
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
    forced = true;
    wrap.render!({} as never);
    forced = false;
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  // jump to a phase of the loop (for stills)
  const at = (ph: number) => {
    state.simTime = ph * look.period;
  };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, at, probe: async () => ({ plates: P.N, sinkers: P.sinkers.length, phase: state.phase }) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: look.period * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
