// Fireflies weave the nest (fireflies.html): thousands of small lights, each one a real light that casts the twigs'
// shadows. No light is drawn into a shadow map: there are too many. Instead every pixel keeps one firefly it thinks
// matters most to it, a "reservoir" (ReSTIR, Bitterli et al. 2020), and asks one shadow ray a frame whether that
// firefly really reaches it.
//
// A frame:
//   1. the fireflies move (CPU, closed paths: along a strand of the nest, spiralling round it, then out along the
//      vortex flight of src/flight.ts and back to the strand's start; every path closes in the loop's time);
//   2. a grid over the space picks, for each cell, a handful of fireflies in proportion to what they give the cell
//      (so a pixel proposes lights near it, not any of thousands);
//   3. the surfaces the eye sees go into a buffer (how far, which way they face, what they let through);
//   4. each pixel draws a few candidates from its cell, then looks at what it kept last frame and what a few
//      neighbours kept, and keeps one of them all, by weight. One ray through the shadow tree (src/bvh.ts) tells
//      what is left of that light on the way, and a light found dark is remembered as dark;
//   5. the light of the kept firefly is averaged over a few frames, and the forest's own materials read it as they
//      are drawn (look.setExtra): what falls on the front, what comes through from behind, and the gloss.
import { Discard, Fn, If, Loop, abs, atomicAdd, attribute, cameraFar, cameraNear, cameraPosition, clamp, cos, cross, dot, float, exp, floor, fract, instanceIndex, instancedArray, int, ivec2, length, max, min, mix, normalize, pass, perspectiveDepthToViewZ, positionWorld, screenCoordinate, screenUV, select, sin, smoothstep, sqrt, texture, textureLoad, textureStore, uint, uniform, varyingProperty, vec2, vec3, vec4 } from "three/tsl";
import type { Camera, ComputeNode, Node, Texture } from "three/webgpu";
import { AdditiveBlending, BufferAttribute, Color, DoubleSide, FloatType, HalfFloatType, InstancedBufferGeometry, Mesh, NearestFilter, NoBlending, NodeMaterial, RGBAFormat, RenderTarget, Scene, StorageTexture, Vector2, Vector3 } from "three/webgpu";
import type { NestData } from "./nest.ts";
import { buildOccluders } from "./occluders.ts";
import type { Loaded } from "./stage.ts";
import type { Surface } from "./sun.ts";
import { mesh } from "./sun.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type A = any;
type V3 = Node<"vec3">;
type F = Node<"float">;
const TAU = Math.PI * 2;
// a loop that runs while a condition holds (three writes a `while` for a bool; its types do not say so)
const While = Loop as unknown as (condition: Node<"bool">, body: () => void) => void;

export const LOOP = 24; // seconds
const GD = 16, // the grid's cells a side
  SLOTS = 8, // fireflies a cell keeps
  CELLS = GD * GD * GD,
  GRID_A = 0.25, // metres: the grid is finest at its centre and takes in all of space (x / (|x| + a))
  GRID_C = [0, 0.02, 0.1];

// ---- small packings: a float32 holds 24 bits exactly
const packN = (n: V3) => {
  const p = n.xy.div(abs(n.x).add(abs(n.y)).add(abs(n.z)));
  const sg = vec2(select(p.x.greaterThanEqual(0), float(1), float(-1)), select(p.y.greaterThanEqual(0), float(1), float(-1)));
  const e = select(n.z.greaterThanEqual(0), p, vec2(1).sub(abs(p.yx)).mul(sg)).mul(0.5).add(0.5);
  return floor(e.x.mul(4095).add(0.5)).add(floor(e.y.mul(4095).add(0.5)).mul(4096));
};
const unpackN = (f: F) => {
  const b = floor(f.div(4096));
  const e = vec2(f.sub(b.mul(4096)), b).div(4095).mul(2).sub(1);
  const z = float(1).sub(abs(e.x)).sub(abs(e.y));
  const t = max(z.negate(), 0);
  return normalize(vec3(e.x.add(select(e.x.greaterThanEqual(0), t.negate(), t)), e.y.add(select(e.y.greaterThanEqual(0), t.negate(), t)), z));
};
const pack3 = (c: V3) => {
  const q = floor(clamp(c, 0, 1).mul(255).add(0.5));
  return q.x.add(q.y.mul(256)).add(q.z.mul(65536));
};
const unpack3 = (f: F) => {
  const b = floor(f.div(65536));
  const g = floor(f.sub(b.mul(65536)).div(256));
  return vec3(f.sub(b.mul(65536)).sub(g.mul(256)), g, b).div(255);
};

const lum = (x: V3) => dot(x, vec3(0.3, 0.6, 0.1));

// ---- the fireflies' paths (CPU)
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const fr = (x: number) => x - Math.floor(x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const flightDefaults = {
  ringR: 0.2,
  ringH: 0.02, // above the nest's rim: low, so they fly through the leaves about the nest
  thick: 0.09,
  wind: 2,
  rise: 0.16,
  flutter: 0.014,
  spread3: 0.5,
  flocks: 5,
  band: 0.02,
  strays: 0.35,
};
type Flight = typeof flightDefaults;

type Fly = {
  weaver: boolean;
  a0: number; // its strand's first point, and how many
  n: number;
  T: number[]; // the strand's tip and start, and the ways it runs there
  S: number[];
  dT: number[];
  dS: number[];
  turns: number;
  r4: number[];
  Lf: number;
  k: number; // loops of its path in the page's loop
  phase: number;
  share: number; // of its time on the strand
  spin: number;
  spin0: number;
  beats: number; // flashes in the page's loop
  beat0: number;
  size: number;
  drift: number[];
};

/** `still`: takes a place of a moving forest back to where it grows. The shadow tree is of the forest at rest, so
 * the rays start from there (a leaf blown a little aside would else lie in its own shadow). */
export function createFireflies(L: Loaded, nd: NestData, most = 4096, still: (p: V3) => V3 = (p) => p) {
  const { renderer, hd } = L;
  const P = nd.pts;

  // ---- the lights
  const lb = new Float32Array(most * 4), // where, and how strong (W/sr)
    lv = new Float32Array(most * 4); // where it was a shutter ago, and how bright it shows (0..1)
  const LB = instancedArray(lb, "vec4").setName("fireLights");
  const LV = instancedArray(lv, "vec4").setName("fireWas");

  const fp: Flight = { ...flightDefaults };
  const ring = (q: number, f: Fly) => {
    const { T, S, r4 } = f;
    const thT = Math.atan2(T[1], T[0]),
      thS = Math.atan2(S[1], S[0]);
    const dth = (fr((thS - thT) / TAU) + f.turns) * TAU;
    const qa = Math.min(Math.max(fp.rise / (fp.ringR * dth + fp.rise * 2), 0.02), 0.45);
    const e = sstep(0, qa, q) * (1 - sstep(1 - qa, 1, q));
    const flock = Math.floor(r4[0] * fp.flocks);
    const stray = fr(r4[1] * 7.31) < fp.strays;
    const R = fp.ringR * (1 + fp.spread3 * ((stray ? r4[1] : fr(flock * 0.4142)) - 0.5));
    const across = (u: number) => (2 * u - 1) ** 3;
    const rho = stray ? fp.thick * (r4[2] * 1.2 + 0.2) : fp.thick * (fr(flock * 0.3183) * 0.6 + 0.4) + across(r4[2]) * fp.band;
    const th = thT + dth * q;
    const phi = (stray ? r4[3] * TAU : fr(flock * 0.618034) * TAU + (across(r4[3]) * fp.band) / Math.max(fp.thick, 0.01)) + th * fp.wind;
    const r = lerp(lerp(Math.hypot(T[0], T[1]), Math.hypot(S[0], S[1]), q), R + rho * Math.cos(phi), e);
    const z = lerp(lerp(T[2], S[2], q), fp.ringH + 0.048 + rho * Math.sin(phi), e);
    const p = [r * Math.cos(th), r * Math.sin(th), z];
    const k = fp.flutter * e;
    return [p[0] + k * Math.sin(p[1] * 23 + p[2] * 17 + r4[0] * 6), p[1] + k * Math.sin(p[2] * 19 + p[0] * 29 + r4[1] * 6), p[2] + k * Math.sin(p[0] * 21 + p[1] * 13 + r4[2] * 6)];
  };
  const pt = (j: number) => [P[j * 4], P[j * 4 + 1], P[j * 4 + 2]];
  const unit = (v: number[]) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };

  // the strands a firefly may take: twigs and grass mostly, some of the lining so the cup glows too
  const strands: [number, number][][] = [[], []];
  for (let a = 0; a < P.length / 4; ) {
    let end = a;
    while (!(nd.info[end] >>> 31)) end++;
    const kind = nd.cols[(nd.info[a] & 0xfffff) * 4 + 3];
    if (end - a > 12) strands[kind === 2 ? 1 : 0].push([a, end - a + 1]);
    a = end + 1;
  }
  let seed = 20261124;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const flies: Fly[] = [];
  for (let i = 0; i < most; i++) {
    const weaver = rnd() < 0.82;
    const set = strands[rnd() < 0.14 ? 1 : 0];
    const [a0, n] = set[Math.floor(rnd() * set.length)];
    const T = pt(a0 + n - 1),
      S = pt(a0);
    const k = [1, 2, 2, 2, 3, 3][Math.floor(rnd() * 6)];
    flies.push({
      weaver,
      a0,
      n,
      T,
      S,
      dT: unit(T.map((x, c) => x - pt(a0 + n - 2)[c])),
      dS: unit(pt(a0 + 1).map((x, c) => x - S[c])),
      turns: 3 - k,
      r4: [rnd(), rnd(), rnd(), rnd()],
      Lf: 1,
      k,
      phase: rnd(),
      share: 0.34 + 0.2 * rnd(),
      spin: Math.round(3 + rnd() * 5) * (rnd() < 0.5 ? -1 : 1),
      spin0: rnd() * TAU,
      beats: Math.round(9 + rnd() * 12),
      beat0: rnd(),
      size: 0.55 + 0.9 * rnd() * rnd(),
      drift: [rnd(), rnd(), rnd(), rnd(), rnd(), rnd()],
    });
  }
  /** the flights' lengths, again when the ring changes */
  const measure = () => {
    for (const f of flies) {
      let last = f.T,
        l = 0;
      for (let s = 1; s <= 24; s++) {
        const p = ring(s / 24, f);
        l += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
        last = p;
      }
      f.Lf = l;
    }
  };
  measure();

  const state = { gap: 0.0022, sync: 0, duty: 0.32, power: 0.004, shutter: 1 / 200, wander: 1, exact: false };
  /** for profiling: passes to leave out (the picture is then wrong) */
  const skip = { grid: false, surfaces: false, restir: false, shade: false };
  let smoothing = 3; // passes of the smoothing (0..3)
  const ease = (x: number, r: number) => {
    const up = (y: number) => y * 0.5 - (Math.sin((y * Math.PI) / r) * r) / TAU;
    return (x < r ? up(x) : x < 1 - r ? r * 0.5 + (x - r) : 1 - r - up(1 - x)) / (1 - r);
  };
  /** where firefly `f` is at `time`, and how far out in the air (0 on its strand) */
  const where = (f: Fly, time: number, out: number[]) => {
    if (!f.weaver) {
      // a drifter: it wanders the wood about the bush on a closed curve
      const t = (time / LOOP) * TAU,
        d = f.drift;
      const w = state.wander;
      out[0] = (d[0] - 0.5) * 0.5 + w * (0.55 * Math.sin(t * f.k + d[3] * TAU) + 0.08 * Math.sin(t * 5 + d[4] * 40));
      out[1] = 0.3 + (d[1] - 0.5) * 0.5 + w * (0.45 * Math.sin(t * (f.k === 1 ? 2 : 1) + d[4] * TAU) + 0.08 * Math.sin(t * 4 + d[5] * 40));
      out[2] = 0.08 + (d[2] - 0.5) * 0.3 + w * (0.16 * Math.sin(t * 3 + d[5] * TAU) + 0.04 * Math.sin(t * 7 + d[3] * 40));
      out[3] = 1;
      return;
    }
    const tau = fr((time / LOOP) * f.k + f.phase);
    if (tau < f.share) {
      // on the strand, a few millimetres off it and round it
      const u = tau / f.share;
      const x = u * (f.n - 1);
      const i0 = Math.min(Math.floor(x), f.n - 2);
      const j = f.a0 + i0,
        w = x - i0;
      const t = unit([P[j * 4 + 4] - P[j * 4], P[j * 4 + 5] - P[j * 4 + 1], P[j * 4 + 6] - P[j * 4 + 2]]);
      const px = lerp(P[j * 4], P[j * 4 + 4], w),
        py = lerp(P[j * 4 + 1], P[j * 4 + 5], w),
        pz = lerp(P[j * 4 + 2], P[j * 4 + 6], w);
      // outward from the nest's axis, square to the strand
      let ref = [px, py, 0.3 * (pz - 0.03)];
      const along = ref[0] * t[0] + ref[1] * t[1] + ref[2] * t[2];
      ref = unit([ref[0] - t[0] * along, ref[1] - t[1] * along, ref[2] - t[2] * along]);
      const b = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
      const ang = f.spin0 + f.spin * u * TAU;
      const off = (lerp(P[j * 4 + 3], P[j * 4 + 7], w) + state.gap) * sstep(0, 0.05, u) * (1 - sstep(0.95, 1, u));
      const c = Math.cos(ang) * off,
        s = Math.sin(ang) * off;
      out[0] = px + ref[0] * c + b[0] * s;
      out[1] = py + ref[1] * c + b[1] * s;
      out[2] = pz + ref[2] * c + b[2] * s;
      out[3] = 0;
      return;
    }
    const q = ease((tau - f.share) / (1 - f.share), 0.14);
    const o = ring(q, f);
    const s = q * f.Lf,
      back = f.Lf - s;
    const k0 = sstep(0, 0.05, s),
      k1 = sstep(0, 0.05, back);
    for (let c = 0; c < 3; c++) {
      let v = lerp(f.T[c] + f.dT[c] * s, o[c], k0);
      v = lerp(f.S[c] - f.dS[c] * back, v, k1);
      out[c] = v;
    }
    out[3] = sstep(0, 0.06, Math.min(s, back));
  };
  const here = [0, 0, 0, 0],
    was = [0, 0, 0, 0];
  /** all of them at `time`; the first `count` are lit */
  const move = (time: number, count: number) => {
    for (let i = 0; i < most; i++) {
      const f = flies[i];
      if (i >= count) {
        lb[i * 4 + 3] = 0;
        lv[i * 4 + 3] = 0;
        continue;
      }
      where(f, time, here);
      where(f, time - state.shutter, was);
      // flashes in flight, a longer glow on the strand; in step round the ring as `sync` rises
      const duty = lerp(Math.min(state.duty * 2.2, 0.9), state.duty, here[3]);
      const wave = fr((Math.atan2(here[1], here[0]) / TAU) * 2);
      const x = fr((time / LOOP) * f.beats + lerp(f.beat0, wave, state.sync));
      const pulse = x < duty ? Math.sin((Math.PI * x) / duty) ** 2 : 0;
      const bright = pulse * f.size * lerp(0.7, 1, here[3]);
      lb.set(here, i * 4);
      lb[i * 4 + 3] = bright * state.power;
      lv.set(was, i * 4);
      lv[i * 4 + 3] = bright;
    }
    LB.value.needsUpdate = true;
    LV.value.needsUpdate = true;
  };

  // ---- sizes: the light is worked out on a coarser grid than the picture where the picture is large (a ray a
  // pixel is what costs), and each fragment of the forest takes it from the pixels about it that are as far away
  const full = renderer.getDrawingBufferSize(new Vector2());
  const budget = +(L.q.get("light") ?? 1.1) * 1e6;
  const scale = Math.min(1, Math.sqrt(budget / (full.x * full.y)));
  const W = Math.max(Math.round(full.x * scale), 8),
    H = Math.max(Math.round(full.y * scale), 8);

  const camU = () => ({ pos: uniform(new Vector3()), f: uniform(new Vector3(0, 1, 0)), r: uniform(new Vector3(1, 0, 0)), u: uniform(new Vector3(0, 0, 1)) });
  const U = {
    count: uniform(1536, "uint"),
    frame: uniform(0, "uint"),
    width: uniform(W, "uint"),
    res: uniform(new Vector2(W, H)),
    scale: uniform(new Vector2(W / full.x, H / full.y)), // the light's pixels a pixel of the picture
    cam: camU(),
    prev: camU(),
    candidates: uniform(8, "uint"),
    spatial: uniform(1, "uint"),
    radius: uniform(14), // pixels a neighbour may be away
    rays: uniform(1), // 2: test the newcomer and the kept one every frame
    faint: uniform(3e-4), // irradiance below which a light is not worth a ray
    lost: uniform(1), // frames' worth a kept firefly counts for once it has gone dark
    neighbour: uniform(1), // and how many frames' worth a neighbour's reservoir may count for
    history: uniform(40), // how many frames' worth of candidates a pixel may remember (0: none)
    useGrid: uniform(1),
    filter: uniform(2, "int"), // neighbours each way whose fireflies a pixel also lights itself by
    stride: uniform(1, "int"),
    blend: uniform(0.12), // of a new frame in the averaged light
    reach: uniform(0.14), // metres over which the night air takes a firefly's light to 1/e
    r0: uniform(0.008), // a firefly is never nearer than this, for its light (it is not a point)
    lightR: uniform(0.003), // and its rays stop this short of it
    bias: uniform(0.0004),
    leafT: uniform(new Vector3(0.2, 0.36, 0.07)), // what a leaf lets through
    spark: uniform(4),
    sparkFloor: uniform(0.03),
    most: uniform(40),
    mostGloss: uniform(4), // and of its glint // irradiance kept, at most (a firefly sitting on a twig)
    pixel: uniform(0.001), // one of the light's pixels a metre away
    spriteR: uniform(0.0011),
    glow: uniform(40),
    tintA: uniform(new Color(0.72, 1.0, 0.2)),
    tintB: uniform(new Color(1.0, 0.72, 0.22)),
    view: uniform(0), // 1: the fireflies' light alone, on white
    sigmaL: uniform(4), // how unlike a neighbour's light may be, in this pixel's noise
    fresh: uniform(1), // how noisy a pixel seen in few frames counts as
    probe: uniform(0, "int"), // for profiling: 1 no rays, 2 no candidates, 3 no neighbours, 4 leaves without their alpha
  };
  const tint = (i: Node<"uint">) => mix(U.tintA as unknown as V3, U.tintB as unknown as V3, fract(float(i).mul(0.618034)).pow(3));

  // ---- the buffers
  const surfaceTarget = () => new RenderTarget(W, H, { type: FloatType, format: RGBAFormat, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
  const store = (type: typeof FloatType | typeof HalfFloatType) => {
    const t = new StorageTexture(W, H);
    t.type = type;
    t.format = RGBAFormat;
    t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    return t;
  };
  const G = [surfaceTarget(), surfaceTarget()]; // distance from the eye, normal, (roughness, what comes through), -
  const R = [store(FloatType), store(FloatType)]; // the firefly kept, its weight, how many it stands for, what the way leaves of it
  const E = [0, 1].map(() => [store(HalfFloatType), store(HalfFloatType), store(HalfFloatType)]); // front, back, gloss

  const cells = instancedArray(new Uint32Array(CELLS * SLOTS), "uint").setName("fireCells");
  const sums = instancedArray(new Float32Array(CELLS), "float").setName("fireSums");

  const oc = buildOccluders(nd, hd, +(L.q.get("leaf") ?? 2));
  const NODES = instancedArray(oc.nodes, "vec4").setName("fireTree").toReadOnly();
  const CAPS = instancedArray(oc.caps, "vec4").setName("fireCaps").toReadOnly();
  const TRIS = instancedArray(oc.tris, "vec4").setName("fireTris").toReadOnly();
  const total = oc.nodeCount;
  // for profiling (probe 5): nodes visited, capsules tested, triangles tested, rays
  const STATS = instancedArray(new Uint32Array(4), "uint").setName("fireStats").toAtomic();

  // ---- the eye, now and a frame ago
  type Cam = ReturnType<typeof camU>;
  const rayOf = (c: Cam, px: A) => {
    const ndc = vec2(px).add(0.5).div(U.res).mul(2).sub(1);
    return normalize(c.f.add(c.r.mul(ndc.x)).sub(c.u.mul(ndc.y)));
  };
  const pixelOf = (c: Cam, p: V3) => {
    const v = p.sub(c.pos);
    const z = dot(v, c.f);
    const at = vec2(dot(v, c.r).div(dot(c.r, c.r)), dot(v, c.u).div(dot(c.u, c.u)).negate()).div(max(z, 1e-6));
    return { at: at.mul(0.5).add(0.5).mul(U.res), z };
  };
  const setCam = (c: Cam, camera: Camera & { fov?: number; aspect?: number }) => {
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    const ty = Math.tan((((camera as A).fov as number) * Math.PI) / 360);
    c.pos.value.set(e[12], e[13], e[14]);
    c.r.value.set(e[0], e[1], e[2]).multiplyScalar(ty * (camera as A).aspect);
    c.u.value.set(e[4], e[5], e[6]).multiplyScalar(ty);
    c.f.value.set(-e[8], -e[9], -e[10]);
  };

  // ---- the grid
  const toGrid = (p: V3) => {
    const x = p.sub(vec3(...GRID_C));
    return x.div(abs(x).add(GRID_A)).mul(0.5).add(0.5);
  };
  const cellOf = (u: V3) => {
    const c = clamp(floor(u.mul(GD)), 0, GD - 1);
    return uint(c.x).add(uint(c.y).mul(uint(GD))).add(uint(c.z).mul(uint(GD * GD)));
  };
  const cellAt = (cell: Node<"uint">) => {
    const c = vec3(float(cell.mod(uint(GD))), float(cell.div(uint(GD)).mod(uint(GD))), float(cell.div(uint(GD * GD))));
    const t = c.add(0.5).div(GD).mul(2).sub(1);
    const k = float(1).div(float(1).sub(abs(t)));
    const half = k.mul(k).mul(GRID_A / GD);
    return { centre: t.mul(k).mul(GRID_A).add(vec3(...GRID_C)), h2: dot(half, half) };
  };
  const cellWeight = (lp: A, g: ReturnType<typeof cellAt>) => {
    const d = lp.xyz.sub(g.centre);
    const d2 = max(dot(d, d), g.h2);
    return lp.w.div(d2).mul(exp(sqrt(d2).sub(sqrt(g.h2)).div(U.reach).negate()));
  };
  const grid = Fn(() => {
    const cell = instanceIndex;
    const g = cellAt(cell);
    const centre = g.centre.toVar(),
      h2 = g.h2.toVar();
    const gg = { centre, h2 };
    const sum = float(0).toVar();
    Loop({ start: uint(0), end: U.count, type: "uint", condition: "<" }, ({ i }: A) => {
      sum.addAssign(cellWeight(LB.element(i), gg));
    });
    sums.element(cell).assign(sum);
    // SLOTS of them, evenly through the running total (so they spread over what matters)
    const xi = fract(sin(float(cell).mul(12.9898).add(float(U.frame.mod(uint(4096))).mul(78.233))).mul(43758.5453));
    const k = uint(0).toVar(),
      acc = float(0).toVar(),
      next = xi.div(SLOTS).mul(sum).toVar(),
      lastPick = uint(0).toVar();
    Loop({ start: uint(0), end: U.count, type: "uint", condition: "<" }, ({ i }: A) => {
      acc.addAssign(cellWeight(LB.element(i), gg));
      While(k.lessThan(uint(SLOTS)).and(acc.greaterThanEqual(next)).and(sum.greaterThan(0)), () => {
        cells.element(cell.mul(uint(SLOTS)).add(k)).assign(i);
        lastPick.assign(i);
        k.addAssign(uint(1));
        next.assign(float(k).add(xi).div(SLOTS).mul(sum));
      });
    });
    While(k.lessThan(uint(SLOTS)), () => {
      cells.element(cell.mul(uint(SLOTS)).add(k)).assign(lastPick);
      k.addAssign(uint(1));
    });
  })().compute(CELLS) as unknown as ComputeNode;

  // ---- a light at a surface
  const lightAt = (p: V3, n: V3, lp: A) => {
    const d = lp.xyz.sub(p);
    const d2 = dot(d, d);
    const l = d.div(sqrt(max(d2, 1e-12)));
    return { l, cos: dot(n, l), fall: lp.w.div(max(d2, U.r0.mul(U.r0))).mul(exp(sqrt(d2).div(U.reach).negate())) };
  };
  /** how much a firefly matters to a surface, before shadows: what a pixel picks by */
  const wanted = (p: V3, n: V3, back: F, lp: A) => {
    const a = lightAt(p, n, lp);
    return a.fall.mul(max(a.cos, 0).mul(back.oneMinus()).add(max(a.cos.negate(), 0).mul(back)));
  };

  // ---- the shadow ray: what is left of a light on its way from `to` to `o`
  const hitCapsule = (o: V3, rd: V3, tmax: F, c0: A, c1: A) => {
    const ba = c1.xyz,
      oa = o.sub(c0.xyz).toVar(),
      r = c0.w;
    const baba = dot(ba, ba).toVar(),
      bard = dot(ba, rd).toVar(),
      baoa = dot(ba, oa).toVar(),
      rdoa = dot(rd, oa),
      oaoa = dot(oa, oa);
    const a = baba.sub(bard.mul(bard)),
      b = baba.mul(rdoa).sub(baoa.mul(bard)),
      c = baba.mul(oaoa).sub(baoa.mul(baoa)).sub(r.mul(r).mul(baba));
    const h = b.mul(b).sub(a.mul(c)).toVar();
    const t = b.negate().sub(sqrt(max(h, 0))).div(max(a, 1e-12)).toVar();
    const y = baoa.add(t.mul(bard)).toVar();
    const onBody = y.greaterThan(0).and(y.lessThan(baba));
    const ocv = select(y.lessThanEqual(0), oa, oa.sub(ba)).toVar();
    const b2 = dot(rd, ocv).toVar();
    const h2 = b2.mul(b2).sub(dot(ocv, ocv).sub(r.mul(r))).toVar();
    const t2 = b2.negate().sub(sqrt(max(h2, 0)));
    const tt = select(onBody, t, select(h2.greaterThan(0), t2, float(-1)));
    // a ray that starts inside the capsule leaves it without a hit: a strand does not shade itself
    return h.greaterThanEqual(0).and(tt.greaterThan(0)).and(tt.lessThan(tmax));
  };
  const through = (o: V3, to: V3) => {
    const d = to.sub(o);
    const len = length(d).toVar();
    const rd = d.div(max(len, 1e-9)).toVar();
    const tmax = len.sub(U.lightR).toVar();
    const safe = (x: F) => select(abs(x).lessThan(1e-7), float(1e-7), x);
    const inv = vec3(1).div(vec3(safe(rd.x), safe(rd.y), safe(rd.z))).toVar();
    const T = vec3(1).toVar();
    const i = int(0).toVar();
    const nodes = uint(0).toVar(),
      ncap = uint(0).toVar(),
      ntri = uint(0).toVar();
    While(i.lessThan(int(total)).and(tmax.greaterThan(0)), () => {
      nodes.addAssign(uint(1));
      const a = NODES.element(i.mul(2)).toVar(),
        b = NODES.element(i.mul(2).add(1)).toVar();
      const t0 = a.xyz.sub(o).mul(inv),
        t1 = b.xyz.sub(o).mul(inv);
      const tn = min(t0, t1),
        tf = max(t0, t1);
      const near = max(max(tn.x, tn.y), max(tn.z, 0)),
        far = min(min(tf.x, tf.y), min(tf.z, tmax));
      If(near.lessThanEqual(far), () => {
        If(b.w.greaterThanEqual(0), () => {
          const info = int(b.w).toVar();
          const cnt = info.shiftRight(int(1)).bitAnd(int(7));
          const first = info.shiftRight(int(4)).toVar();
          If(info.bitAnd(int(1)).equal(int(0)), () => {
            ncap.addAssign(uint(cnt));
            Loop({ start: int(0), end: cnt, type: "int", condition: "<" }, ({ i: k }: A) => {
              const at = first.add(k).mul(2);
              If(hitCapsule(o, rd, tmax, CAPS.element(at), CAPS.element(at.add(1))), () => {
                T.assign(vec3(0));
              });
            });
          }).Else(() => {
            ntri.addAssign(uint(cnt));
            Loop({ start: int(0), end: cnt, type: "int", condition: "<" }, ({ i: k }: A) => {
              const at = first.add(k).mul(4);
              const q0 = TRIS.element(at).toVar(),
                q1 = TRIS.element(at.add(1)).toVar(),
                q2 = TRIS.element(at.add(2)).toVar();
              const pv = cross(rd, q2.xyz).toVar();
              const det = dot(q1.xyz, pv).toVar();
              const idet = float(1).div(select(abs(det).lessThan(1e-14), float(1e-14), det));
              const tv = o.sub(q0.xyz).toVar();
              const u = dot(tv, pv).mul(idet).toVar();
              const qv = cross(tv, q1.xyz).toVar();
              const v = dot(rd, qv).mul(idet).toVar();
              const t = dot(q2.xyz, qv).mul(idet);
              If(abs(det).greaterThan(1e-14).and(u.greaterThanEqual(0)).and(v.greaterThanEqual(0)).and(u.add(v).lessThanEqual(1)).and(t.greaterThan(0)).and(t.lessThan(tmax)), () => {
                If(q0.w.lessThan(0.5), () => {
                  T.assign(vec3(0));
                }).Else(() => {
                  const q3 = TRIS.element(at.add(3));
                  const uv = vec2(q1.w, q2.w).add(q3.xy.mul(u)).add(q3.zw.mul(v));
                  If(U.probe.equal(int(4)).or((texture(hd.leaf, uv) as A).level(0).a.greaterThan(0.5)), () => {
                    T.mulAssign(U.leafT);
                  });
                });
              });
            });
          });
          i.assign(select(T.x.add(T.y).add(T.z).lessThan(0.02), int(total), int(a.w)));
        }).Else(() => {
          i.addAssign(1);
        });
      }).Else(() => {
        i.assign(int(a.w));
      });
    });
    If(U.probe.equal(int(5)), () => {
      atomicAdd(STATS.element(0), nodes);
      atomicAdd(STATS.element(1), ncap);
      atomicAdd(STATS.element(2), ntri);
      atomicAdd(STATS.element(3), uint(1));
    });
    return T;
  };

  // Threads go over the light in 8 x 8 tiles, not along rows: a SIMD group then covers a small patch of one place,
  // whose pixels draw from the same cells and send their rays the same way through the tree together. (Pixels past
  // the edge of the last tiles are outside the textures: their loads read nothing and their stores are dropped.)
  const TILES_X = Math.ceil(W / 8),
    PIXELS = TILES_X * Math.ceil(H / 8) * 64;
  const pixelAt = () => {
    const t = instanceIndex.div(uint(64)),
      k = instanceIndex.mod(uint(64));
    return ivec2(int(t.mod(uint(TILES_X)).mul(uint(8)).add(k.mod(uint(8)))), int(t.div(uint(TILES_X)).mul(uint(8)).add(k.div(uint(8)))));
  };
  const inFrame = (q: A) => q.x.greaterThanEqual(0).and(q.y.greaterThanEqual(0)).and(q.x.lessThan(U.res.x)).and(q.y.lessThan(U.res.y));

  // ---- what each pixel keeps
  // One shadow ray a pixel a frame. A pixel that holds a firefly takes turns: one frame it tries newcomers, the
  // next it checks that the one it holds is still seen (it has moved). A newcomer is tested before it may compete:
  // taken untested, a hidden one pushed out the firefly that was seen and left the pixel dark for twenty frames.
  // Coming every other frame, the newcomers count double.
  const restir = (c: number) =>
    Fn(() => {
      const Gc = G[c].texture,
        Gp = G[1 - c].texture,
        Rp = R[1 - c],
        Ro = R[c];
      const px = pixelAt().toVar();
      const g = textureLoad(Gc, px).toVar();
      const out = vec4(-1, 0, 0, 0).toVar();
      If(g.x.greaterThan(0), () => {
        const s = uint(instanceIndex).mul(uint(9781)).add(U.frame.mul(uint(26699))).add(uint(1)).toVar();
        const rnd = () => {
          s.assign(s.mul(uint(747796405)).add(uint(2891336453)));
          const w = s.shiftRight(s.shiftRight(uint(28)).add(uint(4))).bitXor(s).mul(uint(277803737));
          return float(w.shiftRight(uint(22)).bitXor(w))
            .mul(1 / 4294967296)
            .toVar();
        };
        rnd();
        rnd();
        const p = U.cam.pos.add(rayOf(U.cam, px).mul(g.x)).toVar();
        const n = unpackN(g.y).toVar();
        const back = floor(g.z.div(256)).div(255).toVar();
        const lit = (T: A) => T.x.add(T.y).add(T.z).greaterThan(0);

        // what this place kept a frame ago
        const was = pixelOf(U.prev, p);
        const wasAt = was.at.toVar();
        const seenBefore = inFrame(wasAt).and(was.z.greaterThan(0)).and(U.history.greaterThan(0));
        const yH = uint(0).toVar(),
          wH = float(0).toVar(), // its weight as it was kept
          mH = float(0).toVar(),
          TH = vec3(0).toVar();
        If(seenBefore, () => {
          const q = ivec2(floor(wasAt)).toVar();
          const gq = textureLoad(Gp, q).toVar();
          const dp = U.prev.pos.add(rayOf(U.prev, q).mul(gq.x)).sub(p);
          If(gq.x.greaterThan(0).and(length(dp).lessThan(g.x.mul(0.02).add(0.002))).and(dot(unpackN(gq.y), n).greaterThan(0.5)), () => {
            const rq = textureLoad(Rp, q).toVar();
            mH.assign(min(rq.z, U.history.mul(float(U.candidates))));
            yH.assign(uint(max(rq.x, 0)));
            wH.assign(select(rq.x.greaterThanEqual(0), rq.y, float(0)));
            TH.assign(unpack3(rq.w));
          });
        });
        const pH = wanted(p, n, back, LB.element(yH)).toVar();
        const holds = pH.mul(wH).greaterThan(U.faint).toVar();
        const turn = px.x.add(px.y).add(int(U.frame)).bitAnd(int(1)).equal(int(0));
        const tries = holds.not().or(turn).or(U.rays.greaterThan(1.5)).toVar();

        // candidates: from this place's cell of the grid, or any firefly at all
        const yN = uint(0).toVar(),
          wN = float(0).toVar(),
          mN = float(U.candidates).toVar();
        const up = toGrid(p).toVar();
        const nAll = float(U.count);
        If(tries.and(U.probe.notEqual(int(2))), () => {
          Loop({ start: uint(0), end: U.candidates, type: "uint", condition: "<" }, () => {
            const cell = cellOf(up.add(vec3(rnd(), rnd(), rnd()).sub(0.5).div(GD))).toVar();
            const fromGrid = cells.element(cell.mul(uint(SLOTS)).add(uint(min(rnd().mul(SLOTS), SLOTS - 1))));
            const any = uint(min(rnd().mul(nAll), nAll.sub(1)));
            const li = select(U.useGrid.greaterThan(0.5), fromGrid, any).toVar();
            const lp = LB.element(li).toVar();
            const chance = select(U.useGrid.greaterThan(0.5), cellWeight(lp, cellAt(cell)).div(max(sums.element(cell), 1e-30)), float(1).div(nAll)).toVar();
            const w = select(chance.greaterThan(0), wanted(p, n, back, lp).div(max(chance, 1e-30)), float(0)).toVar();
            wN.addAssign(w);
            If(rnd().mul(wN).lessThan(w), () => {
              yN.assign(li);
            });
          });
        });

        // the rays: one a pixel, to its newcomer or to its kept firefly, all in the same walk through the tree (as
        // two turns of a loop, one for each kind, each turn walked the tree with only half a SIMD group's pixels
        // awake: twice the time). With `rays` 2 a second turn tests the kept one too.
        const TN = vec3(0).toVar();
        const two = U.rays.greaterThan(1.5);
        Loop({ start: int(0), end: select(two, int(2), int(1)), type: "int", condition: "<" }, ({ i }: A) => {
          const newcomer = i.equal(int(0)).and(tries);
          // too faint to see is not worth a ray
          const worth = (select(newcomer, wN.div(mN).greaterThan(U.faint), holds.and(i.equal(int(1)).or(tries.not()))) as unknown as Node<"bool">).and(U.probe.notEqual(int(1)));
          If(worth, () => {
            const lp = LB.element(select(newcomer, yN, yH)).toVar();
            const Tt = through(origin(p, n, g.x, lp.xyz), lp.xyz);
            If(newcomer, () => {
              TN.assign(Tt);
            }).Else(() => {
              TH.assign(Tt);
            });
          });
        });

        // one of them, by weight
        const y = uint(yN).toVar(),
          T = vec3(TN).toVar(),
          wsum = select(lit(TN), wN.mul(select(holds.and(U.rays.lessThan(1.5)), float(2), float(1))), float(0)).toVar(),
          m = float(mN).toVar();
        const take = (li: A, w: A, Tl: A) => {
          wsum.addAssign(w);
          If(rnd().mul(wsum).lessThan(w), () => {
            y.assign(li);
            T.assign(Tl);
          });
        };
        // the kept one counts for the frames behind it; one that has just gone dark, for much less, so the pixel
        // finds another light soon
        const stillLit = holds.and(lit(TH));
        m.addAssign(select(stillLit, mH, min(mH, mN.mul(U.lost))));
        take(yH, select(stillLit, pH.mul(wH).mul(mH), float(0)), TH);

        // 4. what a few neighbours kept: untested here, so each stands for few candidates (taken at its full count
        // it darkens every place whose neighbours are in shadow; it did, by 14%). If one is taken, next frame tests it.
        Loop({ start: uint(0), end: U.spatial, type: "uint", condition: "<" }, () => {
          const ang = rnd().mul(TAU),
            rad = sqrt(rnd()).mul(U.radius);
          const qf = wasAt.add(vec2(cos(ang), sin(ang)).mul(rad)).toVar();
          If(inFrame(qf).and(seenBefore).and(U.probe.notEqual(int(3))), () => {
            const q = ivec2(floor(qf)).toVar();
            const gq = textureLoad(Gp, q).toVar();
            const dp = U.prev.pos.add(rayOf(U.prev, q).mul(gq.x)).sub(p).toVar();
            const flat = abs(dot(dp, n)).lessThan(g.x.mul(0.01).add(0.001));
            If(gq.x.greaterThan(0).and(flat).and(length(dp).lessThan(g.x.mul(0.25))).and(dot(unpackN(gq.y), n).greaterThan(0.8)), () => {
              const rq = textureLoad(Rp, q).toVar();
              const mq = min(rq.z, U.neighbour.mul(float(U.candidates))).toVar();
              const li = uint(max(rq.x, 0)).toVar();
              m.addAssign(mq);
              take(li, select(rq.x.greaterThanEqual(0), wanted(p, n, back, LB.element(li)).mul(rq.y).mul(mq), float(0)), unpack3(rq.w));
            });
          });
        });
        const wy = wanted(p, n, back, LB.element(y)).toVar();
        const weight = select(wy.greaterThan(0).and(lit(T)), wsum.div(max(m.mul(wy), 1e-30)), float(0));
        out.assign(vec4(float(y), weight as A, m, pack3(T)));
      });
      textureStore(Ro, px, out);
    })().compute(PIXELS) as unknown as ComputeNode;

  /** adds firefly `li`'s light at a surface to what falls on its front, its back, and its gloss; `k`: what is left
   * of the light on the way (times the weight it was picked with) */
  const lobes = (at: { p: V3; n: V3; rough: F; view: V3; ef: A; eb: A; sp: A }, li: Node<"uint">, k: V3) => {
    const { p, n, rough, view } = at;
    const a = lightAt(p, n, LB.element(li));
    const Lc = tint(li).mul(a.fall).mul(k).toVar();
    at.ef.addAssign(Lc.mul(max(a.cos, 0)));
    at.eb.addAssign(Lc.mul(max(a.cos.negate(), 0)));
    // GGX of F0 4%, as look.ts has it
    const v = view.negate();
    const hv = normalize(v.add(a.l));
    const al = rough.mul(rough);
    const a2 = al.mul(al);
    const nh = max(dot(n, hv), 0);
    const dd = nh.mul(nh).mul(a2.sub(1)).add(1);
    const D = a2.div(dd.mul(dd).mul(Math.PI));
    const nv = max(dot(n, v), 1e-3),
      nl = max(a.cos, 0);
    const kk = al.mul(0.5);
    const Gs = nv.div(nv.mul(kk.oneMinus()).add(kk)).mul(nl.div(nl.mul(kk.oneMinus()).add(kk)));
    const fres = float(0.04).add(float(0.96).mul(float(1).sub(max(dot(v, hv), 0)).pow(5)));
    at.sp.addAssign(Lc.mul(fres.mul(D).mul(Gs).div(nv.mul(4)).mul(nl)));
  };
  const origin = (p: V3, n: V3, dist: F, to: V3) => still(p).add(n.mul(select(dot(n, to.sub(p)).greaterThanEqual(0), float(1), float(-1)).mul(U.bias.add(dist.mul(0.0006)))));

  /** the truth, for checking: every firefly at every pixel, each with its own ray (slow) */
  const exact = (c: number) =>
    Fn(() => {
      const px = pixelAt().toVar();
      const g = textureLoad(G[c].texture, px).toVar();
      const ef = vec3(0).toVar(),
        eb = vec3(0).toVar(),
        sp = vec3(0).toVar();
      If(g.x.greaterThan(0), () => {
        const view = rayOf(U.cam, px).toVar();
        const p = U.cam.pos.add(view.mul(g.x)).toVar();
        const n = unpackN(g.y).toVar();
        const rough = g.z.sub(floor(g.z.div(256)).mul(256)).div(255).toVar();
        const back = floor(g.z.div(256)).div(255).toVar();
        Loop({ start: uint(0), end: U.count, type: "uint", condition: "<" }, ({ i }: A) => {
          const lp = LB.element(i).toVar();
          If(wanted(p, n, back, lp).greaterThan(1e-4), () => {
            const T = through(origin(p, n, g.x, lp.xyz), lp.xyz);
            lobes({ p, n, rough, view, ef, eb, sp }, i, T);
          });
        });
        ef.assign(min(ef, vec3(U.most)));
        eb.assign(min(eb, vec3(U.most)));
        sp.assign(min(sp, vec3(U.most)));
      });
      textureStore(E[c][0], px, vec4(ef, 1));
      textureStore(E[c][1], px, vec4(eb, 1));
      textureStore(E[c][2], px, vec4(sp, 1));
    })().compute(PIXELS) as unknown as ComputeNode;

  const shade = (c: number) =>
    Fn(() => {
      const px = pixelAt().toVar();
      const g = textureLoad(G[c].texture, px).toVar();
      const ef = vec3(0).toVar(),
        eb = vec3(0).toVar(),
        sp = vec3(0).toVar();
      // how many frames this place has been seen (in the alpha of the front's light), and the mean of its light's
      // brightness and of its square over them (in the back's and the gloss's): how noisy it still is
      const age = float(1).toVar(),
        m1 = float(0).toVar(),
        m2 = float(0).toVar();
      If(g.x.greaterThan(0), () => {
        const view = rayOf(U.cam, px).toVar();
        const p = U.cam.pos.add(view.mul(g.x)).toVar();
        const n = unpackN(g.y).toVar();
        const rough = g.z.sub(floor(g.z.div(256)).mul(256)).div(255).toVar();
        // its own firefly, and those its neighbours kept, each lit as this place would be lit by it: the choice of
        // light and its shadow are shared over a few pixels, the falloff and the facing stay this pixel's own
        const taps = float(0).toVar();
        const span = { start: U.filter.negate(), end: U.filter.add(int(1)), type: "int", condition: "<" } as const;
        Loop(span, span, ({ i, j }: A) => {
          const q = px.add(ivec2(i, j).mul(U.stride)).toVar();
          const own = i.equal(int(0)).and(j.equal(int(0)));
          const gq = textureLoad(G[c].texture, q).toVar();
          const dp = U.cam.pos.add(rayOf(U.cam, q).mul(gq.x)).sub(p);
          const like = gq.x.greaterThan(0).and(abs(dot(dp, n)).lessThan(g.x.mul(0.004).add(0.0006))).and(dot(unpackN(gq.y), n).greaterThan(0.9));
          If(own.or(like.and(inFrame(vec2(q)))), () => {
            const rq = textureLoad(R[c], q).toVar();
            // (a bell, not a box: a bright sample must not show as a square)
            const wt = exp(float(i.mul(i).add(j.mul(j))).div(float(U.filter.mul(U.filter)).mul(0.7).add(0.2)).negate()).toVar();
            taps.addAssign(wt);
            If(rq.y.greaterThan(0).and(rq.x.greaterThanEqual(0)), () => {
              lobes({ p, n, rough, view, ef, eb, sp }, uint(rq.x), unpack3(rq.w).mul(rq.y).mul(wt));
            });
          });
        });
        ef.divAssign(taps);
        eb.divAssign(taps);
        sp.divAssign(taps);
        ef.assign(min(ef, vec3(U.most)));
        eb.assign(min(eb, vec3(U.most)));
        sp.assign(min(sp, vec3(U.mostGloss)));
        // what the same place had a frame ago
        const was = pixelOf(U.prev, p);
        const q = ivec2(floor(was.at)).toVar();
        const seen = float(0).toVar();
        If(inFrame(was.at).and(was.z.greaterThan(0)), () => {
          const gq = textureLoad(G[1 - c].texture, q);
          const dp = U.prev.pos.add(rayOf(U.prev, q).mul(gq.x)).sub(p);
          seen.assign(select(gq.x.greaterThan(0).and(length(dp).lessThan(g.x.mul(0.02).add(0.002))), float(1), float(0)));
        });
        const e0 = textureLoad(E[1 - c][0], q).toVar(),
          e1 = textureLoad(E[1 - c][1], q).toVar(),
          e2 = textureLoad(E[1 - c][2], q).toVar();
        const ef0 = e0.rgb,
          eb0 = e1.rgb,
          sp0 = e2.rgb;
        // the frames seen so far count alike, until there are enough that the newest takes `blend` (fresh from
        // behind something, the first frame does not linger as it did when it was blended in at 12%)
        age.assign(select(seen.greaterThan(0), min(e0.a.add(1), float(1).div(U.blend)), float(1)));
        const keep = float(1).sub(float(1).div(age)).toVar();
        // a frame may be only so many times brighter than what the place has had: one rare bright sample is
        // a spark for a dozen frames otherwise (0: no such limit)
        const had = lum(ef0).add(lum(eb0)),
          has = lum(ef).add(lum(eb));
        const hold = select(U.spark.greaterThan(0).and(keep.greaterThan(0)), min(had.mul(U.spark).add(U.sparkFloor).div(max(has, 1e-9)), 1), float(1)).toVar();
        const holdG = select(U.spark.greaterThan(0).and(keep.greaterThan(0)), min(lum(sp0).mul(U.spark).add(U.sparkFloor.mul(0.1)).div(max(lum(sp), 1e-9)), 1), float(1));
        ef.assign(ef.mul(hold));
        eb.assign(eb.mul(hold));
        const l = lum(ef).add(lum(eb));
        m1.assign(mix(l, e1.a, keep));
        m2.assign(mix(l.mul(l), e2.a, keep));
        ef.assign(mix(ef, ef0, keep));
        eb.assign(mix(eb, eb0, keep));
        sp.assign(mix(sp.mul(holdG), sp0, keep));
      });
      textureStore(E[c][0], px, vec4(ef, age));
      textureStore(E[c][1], px, vec4(eb, m1));
      textureStore(E[c][2], px, vec4(sp, m2));
    })().compute(PIXELS) as unknown as ComputeNode;

  // ---- the light smoothed over each surface (after SVGF, Schied et al. 2017): three passes of a 5 x 5 kernel at
  // steps of 1, 2 and 4 pixels, each neighbour weighed by how near it lies to this pixel's plane, how alike it
  // faces, and how alike its light is, measured against how noisy this pixel still is: where the light is settled
  // little is smoothed, where it is fresh or flickers, a lot. The history keeps the light unsmoothed.
  const D = [0, 1].map(() => [store(HalfFloatType), store(HalfFloatType), store(HalfFloatType)]); // front, back, gloss; the front's alpha: the noise
  const atrous = (c: number, src: StorageTexture[], dst: StorageTexture[], step: number, firstPass: boolean) =>
    Fn(() => {
      const px = pixelAt().toVar();
      const g = textureLoad(G[c].texture, px).toVar();
      const ef = vec3(0).toVar(),
        eb = vec3(0).toVar(),
        sp = vec3(0).toVar(),
        noise = float(0).toVar();
      If(g.x.greaterThan(0), () => {
        const p = U.cam.pos.add(rayOf(U.cam, px).mul(g.x)).toVar();
        const n = unpackN(g.y).toVar();
        // the variance of the brightness at a pixel: from its moments on the first pass (much larger while few
        // frames have been seen: two of them say nothing), then what the pass before left
        const varAt = (q: A) => {
          if (!firstPass) return textureLoad(src[0], q).a;
          const a0 = textureLoad(src[0], q).a,
            a1 = textureLoad(src[1], q).a,
            a2 = textureLoad(src[2], q).a;
          const young = max(float(4).sub(a0), 0).div(3);
          return max(a2.sub(a1.mul(a1)), 0).add(a1.mul(a1).mul(young).mul(U.fresh));
        };
        const c0 = textureLoad(src[0], px).toVar();
        const lp = lum(c0.rgb).add(lum(textureLoad(src[1], px).rgb)).toVar();
        const sigma = sqrt(varAt(px)).mul(U.sigmaL).add(lp.mul(0.02)).add(1e-4).toVar();
        const sum = float(0).toVar(),
          sum2 = float(0).toVar();
        const span = { start: int(-2), end: int(3), type: "int", condition: "<" } as const;
        Loop(span, span, ({ i, j }: A) => {
          const q = px.add(ivec2(i, j).mul(step)).toVar();
          const gq = textureLoad(G[c].texture, q).toVar();
          If(gq.x.greaterThan(0).and(inFrame(vec2(q))), () => {
            const dp = U.cam.pos.add(rayOf(U.cam, q).mul(gq.x)).sub(p);
            // the B-spline's taps: 3/8 in the middle, 1/4 next, 1/16 at the ends
            const tap = (x: A) => select(x.mul(x).equal(int(4)), float(1 / 16), select(x.mul(x).equal(int(1)), float(1 / 4), float(3 / 8)));
            const k = tap(i).mul(tap(j));
            const a = textureLoad(src[0], q).toVar(),
              b = textureLoad(src[1], q).rgb.toVar(),
              s2 = textureLoad(src[2], q).rgb;
            const plane = abs(dot(dp, n)).div(g.x.mul(0.003).add(0.0004));
            const facing = max(dot(unpackN(gq.y), n), 0).pow(32);
            const light = abs(lum(a.rgb).add(lum(b)).sub(lp)).div(sigma);
            const w = k.mul(facing).mul(exp(plane.add(light).negate())).toVar();
            sum.addAssign(w);
            sum2.addAssign(w.mul(w));
            ef.addAssign(a.rgb.mul(w));
            eb.addAssign(b.mul(w));
            sp.addAssign(s2.mul(w));
            noise.addAssign(varAt(q).mul(w.mul(w)));
          });
        });
        const inv = float(1).div(max(sum, 1e-12));
        ef.mulAssign(inv);
        eb.mulAssign(inv);
        sp.mulAssign(inv);
        noise.mulAssign(inv.mul(inv));
      });
      textureStore(dst[0], px, vec4(ef, noise));
      textureStore(dst[1], px, vec4(eb, 1));
      textureStore(dst[2], px, vec4(sp, 1));
    })().compute(PIXELS) as unknown as ComputeNode;
  const smooth = [0, 1].map((c) => [atrous(c, E[c], D[0], 1, true), atrous(c, D[0], D[1], 2, false), atrous(c, D[1], D[0], 4, false)]);

  const passes = [0, 1].map((c) => ({ restir: restir(c), shade: shade(c), exact: null as ComputeNode | null }));

  // ---- the surfaces the eye sees
  const seen = new Scene();
  const setSurfaces = (surfaces: Surface[]) => {
    for (const s of surfaces) {
      const m = new NodeMaterial();
      m.blending = NoBlending;
      m.fragmentNode = Fn(() => {
        if (s.cut) If(s.cut(), () => Discard());
        const p = s.at ? s.at() : positionWorld;
        return vec4(length(p.sub(cameraPosition)), packN(s.normal()), floor(clamp(s.back(), 0, 1).mul(255).add(0.5)).mul(256).add(Math.round(s.rough * 255)), 1);
      })();
      seen.add(mesh(s, m));
    }
  };

  // ---- the forest reads it
  const now = E[0].map((t) => texture(t as Texture));
  const seenNow = texture(G[0].texture);
  const light = ({ p, front, back, gloss }: { p: V3; front: V3; back?: V3; gloss: F }) => {
    // (plain expressions: this runs where the materials are made, outside any shader function, and nothing
    // assigned there is kept)
    let ef: V3, eb: V3, sp: V3;
    if (scale === 1) {
      const px = ivec2(floor(screenCoordinate.xy));
      ef = (now[0] as A).load(px).rgb;
      eb = (now[1] as A).load(px).rgb;
      sp = (now[2] as A).load(px).rgb;
    } else {
      // the four pixels of the light about this fragment, each by how near it is and how like in distance
      const at = screenCoordinate.xy.mul(U.scale).sub(0.5);
      const base = floor(at);
      const f = at.sub(base);
      const d = length(p.sub(cameraPosition));
      let sum: F = float(0);
      ef = eb = sp = vec3(0);
      for (const [ox, oy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const q = ivec2(base).add(ivec2(ox, oy));
        const gd = (seenNow as A).load(q).x as F;
        const like = exp(abs(gd.sub(d)).div(d.mul(0.004).add(0.0008)).negate()).mul(select(gd.greaterThan(0), float(1), float(0)));
        const w = (ox ? f.x : f.x.oneMinus()).mul(oy ? f.y : f.y.oneMinus()).add(0.03).mul(like.add(1e-5));
        sum = sum.add(w);
        ef = ef.add((now[0] as A).load(q).rgb.mul(w));
        eb = eb.add((now[1] as A).load(q).rgb.mul(w));
        sp = sp.add((now[2] as A).load(q).rgb.mul(w));
      }
      ef = ef.div(sum);
      eb = eb.div(sum);
      sp = sp.div(sum);
    }
    let c = front.mul(ef).mul(1 / Math.PI);
    if (back) c = c.add(back.mul(eb).mul(1 / Math.PI));
    c = c.add(sp.mul(gloss));
    return mix(c, ef.add(eb).mul(0.5 / Math.PI), U.view.equal(1).select(float(1), float(0))) as V3;
  };

  // ---- the fireflies themselves, drawn after the lens: each a capsule from where it was to where it is, as wide
  // as the lens blurs it at its distance (a flat disc when out of focus, as a photograph has them), and hidden
  // where the forest is nearer. As bright in all as its lamp, whatever size it is drawn.
  const quad = new InstancedBufferGeometry();
  quad.setAttribute("position", new BufferAttribute(new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]), 3));
  quad.setIndex([0, 2, 1, 1, 2, 3]);
  quad.instanceCount = most;
  const glowScene = new Scene();
  const glow = (camera: Camera, lensU: { depth: A; cocK: A; focus: A; most: A; pixel: A }) => {
    // how far the forest is at this pixel
    const forest = perspectiveDepthToViewZ(lensU.depth.sample(screenUV).r, cameraNear, cameraFar).negate();
    const vAt = varyingProperty("vec3", "vFireAt"); // along, across, length
    const vHalf = varyingProperty("vec2", "vFireHalf"); // half width, distance from the eye's plane
    const vCol = varyingProperty("vec4", "vFireCol");
    const sprite = new NodeMaterial();
    sprite.side = DoubleSide;
    sprite.transparent = true;
    sprite.blending = AdditiveBlending;
    sprite.depthTest = false;
    sprite.depthWrite = false;
    sprite.positionNode = Fn(() => {
      const corner = attribute<"vec3">("position");
      const a = LV.element(instanceIndex).toVar(),
        b = LB.element(instanceIndex).toVar();
      const ab = b.xyz.sub(a.xyz);
      const len = length(ab).toVar();
      const to = normalize(cameraPosition.sub(b.xyz)).toVar();
      const t = select(len.greaterThan(1e-6), ab.div(max(len, 1e-6)), normalize(cross(to, vec3(0, 0, 1)))).toVar();
      const side = normalize(cross(t, to));
      const z = max(dot(b.xyz.sub(cameraPosition), U.cam.f), 1e-3).toVar();
      const blur = min(abs(lensU.cocK.mul(z.sub(lensU.focus)).div(z)), lensU.most);
      const half = (max(max(U.spriteR, lensU.pixel.mul(z).mul(0.75)), blur.mul(lensU.pixel).mul(z)) as unknown as F).toVar();
      const lit = select(a.w.greaterThan(0.004), float(1), float(0));
      const along = mix(half.negate(), len.add(half), corner.x);
      vAt.assign(vec3(along, corner.y.mul(half), len));
      vHalf.assign(vec2(half, z));
      // the lamp's light over the capsule's area
      const area = half.mul(half).mul(Math.PI).add(half.mul(len).mul(2));
      vCol.assign(vec4(tint(instanceIndex).mul(a.w).mul(U.glow).mul(U.spriteR.mul(U.spriteR).mul(Math.PI).div(area)), lit));
      return a.xyz.add(t.mul(along)).add(side.mul(corner.y.mul(half))).mul(lit);
    })();
    const dAxis = length(vec2(vAt.x.sub(clamp(vAt.x, 0, vAt.z)), vAt.y));
    sprite.colorNode = Fn(() => {
      If(vCol.w.lessThan(0.5).or(vHalf.y.greaterThan(forest.add(0.004))), () => {
        Discard();
      });
      // a soft disc, brighter at its middle
      const k = dAxis.div(vHalf.x);
      return vec4(vCol.rgb.mul(float(0.55).add(exp(k.mul(k).mul(-4)).mul(0.9))), smoothstep(1, 0.45, k));
    })();
    const sprites = new Mesh(quad, sprite);
    sprites.frustumCulled = false;
    glowScene.add(sprites);
    return (pass(glowScene, camera).getTextureNode() as A).rgb as V3;
  };

  // ---- a frame
  let cur = 0,
    first = true;
  /** `frame`: which random numbers this frame draws (the same again a loop later, for a film that closes) */
  const before = (camera: Camera, pixel: number, frame?: number) => {
    setCam(U.cam, camera as A);
    if (first) setCam(U.prev, camera as A);
    first = false;
    U.pixel.value = pixel / U.scale.value.y;
    U.frame.value = frame ?? (U.frame.value + 1) % 1048576;
    if (!skip.grid) renderer.compute(grid);
    const target = renderer.getRenderTarget();
    const was = renderer.getClearColor(new Color()),
      wasAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(G[cur]);
    if (!skip.surfaces) renderer.render(seen, camera);
    renderer.setClearColor(was, wasAlpha);
    renderer.setRenderTarget(target);
    if (state.exact) renderer.compute((passes[cur].exact ??= exact(cur)));
    else {
      if (!skip.restir) renderer.compute(passes[cur].restir);
      if (!skip.shade) renderer.compute(passes[cur].shade);
    }
    for (let k = 0; k < smoothing; k++) renderer.compute(smooth[cur][k]);
    const shown = smoothing === 0 ? E[cur] : D[(smoothing - 1) % 2];
    now.forEach((nd2, k) => (nd2.value = shown[k] as Texture));
    seenNow.value = G[cur].texture;
    setCam(U.prev, camera as A);
    cur = 1 - cur;
  };

  /** for the page's sky after the lens: the way the eye looks at this pixel of the picture, and 1 where nothing
   * of the forest is in the way */
  const skyAt = (depth: A) => {
    const ndc = screenUV.mul(2).sub(1);
    const dir = normalize(U.cam.f.add(U.cam.r.mul(ndc.x)).sub(U.cam.u.mul(ndc.y)));
    const open = select(perspectiveDepthToViewZ(depth.sample(screenUV).r, cameraNear, cameraFar).negate().greaterThan(100), float(1), float(0));
    return { dir, open };
  };

  /** the picture changed size: the light keeps its own */
  const resize = () => {
    const s = renderer.getDrawingBufferSize(new Vector2());
    U.scale.value.set(W / s.x, H / s.y);
  };
  console.log(`nest: fireflies' light at ${W} x ${H} (${(scale * 100).toFixed(0)}% of the picture)`);
  /** probe 5's counts so far: nodes, capsules, triangles, rays */
  const stats = async () => new Uint32Array(await renderer.getArrayBufferAsync(STATS.value as A));
  return { U, state, skip, stats, setSmoothing: (k: number) => (smoothing = Math.max(0, Math.min(3, Math.round(k)))), flight: fp, measure, move, lights: lb, light, glow, skyAt, setSurfaces, before, resize, size: [W, H], scale, most };
}
