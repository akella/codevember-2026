// Burrow, 1997: the night garden as a game on the grey console. The same sand as pixel.html (a height field that bulges
// over the creatures as they swim under it, slides off itself, takes and gives back the grains they throw), drawn as
// such a game was: 240 lines, the light worked out at the corners of each triangle and drawn across it, textures with
// no perspective in them so they slide and bend on big triangles, every corner snapped to a whole pixel (the wobble),
// fog for the far, and fifteen bits of colour with the console's 4x4 dither. The camera is a game's: low behind the
// lead creature, swinging round it and up over a lap, so the loop still repeats.
//
//   ?pix=3       screen pixels a picture pixel (default: about 240 lines)
//   ?raw         the picture before the 15-bit dither
//   ?step=3      sim cells between the sand's corners (bigger: chunkier sand)
//   ?snap=1      pixels the corners snap to (2: wobblier)
//   ?fov=55 ?orbit=1 ?dist=4.2   the camera
//   ?film&t=12   a frame at a time from that second (tools/film.mjs)

import {
  abs,
  atan,
  attribute,
  modelViewProjection,
  uv,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  cross,
  atomicAdd,
  atomicStore,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  normalWorld,
  pass,
  positionGeometry,
  positionWorld,
  pow,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  storage,
  texture,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  ClampToEdgeWrapping,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InterpolationSamplingType,
  Object3D,
  OctahedronGeometry,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Line,
  LineBasicNodeMaterial,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NoColorSpace,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsNodeMaterial,
  RenderPipeline,
  Scene,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { createGarden } from "./garden";

const QUERY = new URLSearchParams(location.search);
const num = (k: string, d: number) => +(QUERY.get(k) ?? d);
const TAU = Math.PI * 2;
/** a modulo for numbers that may be negative (the result from 0 to n) */
const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));

// ---- the world: a lap is one garden, the eye goes along it at the creatures' pace
const T = num("lap", 40);
const V = num("pace", 1.6);
const L = V * T;
const CS = L / Math.round(L / 0.05);
const PER_LAP = Math.round(L / CS);
const NX = 800; // the sand kept: 40 m along
const XB = 20; // of it behind the eye
const NZ = 520; // 26 m across
const Z0 = -17;
const N = NX * NZ;
const BED = 0.8;
const SPREAD = num("spread", 1.7);
const SCALE = 1e5; // sand on a cell, in whole numbers: metres x this
const POOL = 1 << 17;
const EMIT_MAX = 4096;

// ---- the eye: high, a long way back, never turning
const EYE_Y = num("up", 3.4);
const EYE_Z = num("back", 10.5);
const PITCH = (num("pitch", 9) * Math.PI) / 180;
const FOV = num("fov", 55);
const EYE_X0 = 0;
const LUNGE = num("lunge", 2.6);
const PLOUGH = num("plough", 3.2);

// ---- the burrowers: each swims under the top along the garden's way, and now and then comes up
type Ev = { at: number; kind: "leap" | "surf"; dur: number; h: number };
type Burrower = { r: number; lane: number; x0: number; ax: number; m: number; ph: number; ev: Ev[] };
const BURROWERS: Burrower[] = [
  { r: 0.42, lane: -0.5, x0: 1.5, ax: 1.4, m: 1, ph: 0.2, ev: [{ at: 3, kind: "leap", dur: 1.4, h: 1.7 }, { at: 15, kind: "surf", dur: 6, h: -0.12 }, { at: 27, kind: "leap", dur: 1.3, h: 1.4 }] },
  { r: 0.34, lane: 1.9, x0: -5, ax: 1.0, m: 2, ph: 1.3, ev: [{ at: 8, kind: "surf", dur: 5, h: -0.08 }, { at: 21, kind: "leap", dur: 1.2, h: 1.2 }, { at: 34, kind: "leap", dur: 1.1, h: 1.0 }] },
  { r: 0.38, lane: -2.6, x0: -1.5, ax: 1.6, m: 1, ph: 2.6, ev: [{ at: 0.5, kind: "surf", dur: 4.5, h: -0.1 }, { at: 11, kind: "leap", dur: 1.3, h: 1.5 }, { at: 31, kind: "surf", dur: 5, h: -0.14 }] },
  { r: 0.3, lane: 3.4, x0: 5.5, ax: 0.8, m: 3, ph: 0.7, ev: [{ at: 6, kind: "leap", dur: 1.0, h: 0.9 }, { at: 18.5, kind: "leap", dur: 1.05, h: 1.0 }, { at: 25, kind: "surf", dur: 6, h: -0.06 }] },
  { r: 0.36, lane: 0.9, x0: 7.5, ax: 1.2, m: 2, ph: 4.1, ev: [{ at: 13, kind: "surf", dur: 4, h: -0.1 }, { at: 23.5, kind: "leap", dur: 1.25, h: 1.3 }, { at: 37, kind: "leap", dur: 1.3, h: 1.4 }] },
];
const SIZE = num("size", 1.3);
for (const b of BURROWERS) b.r *= SIZE;
const NB = BURROWERS.length;

async function main() {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;image-rendering:pixelated;display:block";
  const PIX = num("pix", Math.max(1, Math.round(innerHeight / 240)));
  let W = Math.ceil(innerWidth / PIX);
  let H = Math.ceil(innerHeight / PIX);
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  await renderer.init();

  const camera = new PerspectiveCamera(FOV, W / H, 0.5, 600);
  const look = new Vector3(0, -Math.sin(PITCH), -Math.cos(PITCH));
  const scene = new Scene();

  // ---- the moon, low over the far side: it lights everything, from behind
  const key = uniform(new Vector3(0, 0.1, -1));
  const moonDir = uniform(new Vector3(0, 0.1, -1));
  const moonLight = vec3(1.0, 0.88, 0.68).mul(num("moonlight", 2.0));
  const skyLight = vec3(0.32, 0.44, 0.8).mul(num("sky", 0.3));

  // ---- the garden: its raked lines (the sand's first shape), its rocks and moss
  const eyeWorld = uniform(new Vector3());
  const gl = {
    key,
    keyColour: uniform(new Vector3(1.7, 1.5, 1.15)),
    sky: uniform(new Vector3(0.3, 0.4, 0.62)),
    rim: uniform(new Vector3(0, 0.4, -1).normalize()),
    rimColour: uniform(new Vector3(0.55, 0.6, 0.8)),
    shade: uniform(new Vector3(0.8, 0.8, 0.85)),
    haze: uniform(new Vector3(0, 0, 0)),
  };
  const garden = createGarden(L, gl as any, eyeWorld, { tall: num("tall", 0.6), side: -1, away: -1.5 });
  garden.u.slats.value = 0;
  garden.u.depth.value = num("depth", 0.065);
  garden.u.spacing.value = num("spacing", 0.45);
  garden.u.wobble.value = 0.6;
  // (the sand rises to the moss cushions, so they sit on it rather than on a slab)
  const rest = (x: any, z: any) => garden.raked(x, z).h.add(garden.lift(x, z));

  // ---- the sand: a column on each cell (x: its top, y: the cell of the world it is, z: the room bodies take in it,
  // w: how much of it is free to slide: what is on top of a body or all of it)
  const cellA = instancedArray(N, "vec4");
  const cellB = instancedArray(N, "vec4");
  const cellR = storage(cellA.value, "vec4", N).toReadOnly();
  const dep = instancedArray(N, "int").toAtomic();
  const depR = storage(dep.value, "int", N).toReadOnly();
  const U = {
    c0: uniform(0),
    slot0: uniform(0),
    base: uniform(0),
    lift: uniform(num("lift", 0.7)),
    dt: uniform(1 / 60),
    head: uniform(0),
    total: uniform(0),
    seed: uniform(0),
    time: uniform(0),
    camX: uniform(0),
    shift: uniform(0),
  };
  const bodyAt = BURROWERS.map(() => uniform(new Vector4(0, -50, 0, 0.3)));
  const bodyV = BURROWERS.map(() => uniform(new Vector4()));
  const bodyW = BURROWERS.map(() => uniform(new Vector4()));
  const bobAt = BURROWERS.map(() => uniform(new Vector4(0, -50, 0, 0)));

  const kOfSlot = (i: any) => fmod(i.sub(U.slot0).add(NX), NX);
  const slotOfK = (k: any) => fmod(U.slot0.add(k), NX);
  const xOfK = (k: any) => U.base.add(k.add(0.5).mul(CS));
  const zOfJ = (j: any) => j.add(0.5).mul(CS).add(Z0);
  /** the cell (index) under a place, and whether it is in the sand kept */
  const cellOf = (x: any, z: any) => {
    const k = floor(x.sub(U.base).div(CS));
    const j = floor(z.sub(Z0).div(CS));
    const ok = k.greaterThanEqual(0).and(k.lessThan(NX)).and(j.greaterThanEqual(0)).and(j.lessThan(NZ));
    const kc = clamp(k, 0, NX - 1);
    const jc = clamp(j, 0, NZ - 1);
    return { idx: uint(jc.mul(NX).add(slotOfK(kc))), ok };
  };
  /** the top of the sand at a place (between cells), and whether it is in the sand kept */
  const topAt = (buf: any, x: any, z: any) => {
    const fk = x.sub(U.base).div(CS).sub(0.5);
    const fj = z.sub(Z0).div(CS).sub(0.5);
    const k = floor(fk);
    const j = floor(fj);
    const tk = fk.sub(k);
    const tj = fj.sub(j);
    const ok = k.greaterThanEqual(0).and(k.lessThan(NX - 1)).and(j.greaterThanEqual(0)).and(j.lessThan(NZ - 1));
    const kc = clamp(k, 0, NX - 2);
    const jc = clamp(j, 0, NZ - 2);
    const at = (dk: number, dj: number) => buf.element(uint(jc.add(dj).mul(NX).add(slotOfK(kc.add(dk))))).x;
    return { h: mix(mix(at(0, 0), at(1, 0), tk), mix(at(0, 1), at(1, 1), tk), tj), ok };
  };

  // the top: new cells laid as raked; what fell on it and was thrown from it since; the room the bodies take
  const surfaceK = Fn(() => {
    const idx = instanceIndex;
    const i = float(idx.mod(uint(NX)));
    const j = float(idx.div(uint(NX)));
    const k = kOfSlot(i);
    const c = U.c0.add(k);
    const x = xOfK(k);
    const z = zOfJ(j);
    const here = cellA.element(idx);
    const fresh = abs(here.y.sub(c)).lessThan(0.5);
    const h = here.x.toVar();
    const oOld = here.z.toVar();
    If(fresh.not(), () => {
      h.assign(rest(x, z));
      oOld.assign(0);
    });
    h.addAssign(float(depR.element(idx)).div(SCALE));
    const occ = float(0).toVar();
    const top = float(-9).toVar();
    for (let b = 0; b < NB; b++) {
      // (the room it takes is spread wider and lower, as sand gives round a body: the same volume, a ball SPREAD
      // times as wide and SPREAD^3 times as thin)
      const B = bodyAt[b];
      const d = vec2(x, z).sub(B.xz);
      const R = B.w.mul(SPREAD);
      const half = sqrt(max(R.mul(R).sub(dot(d, d)), 0));
      const y0 = B.y.sub(half);
      const y1 = B.y.add(half);
      const o = clamp(min(h, y1).sub(y0), 0, half.mul(2)).mul(1 / SPREAD ** 3);
      occ.addAssign(o);
      top.assign(select(o.greaterThan(0), max(top, y1), top));
    }
    h.addAssign(occ.sub(oOld).mul(U.lift));
    const free = select(occ.greaterThan(0), max(h.sub(top), 0), h.add(BED));
    cellA.element(idx).assign(vec4(h, c, occ, free));
  })().compute(N);
  const clearK = Fn(() => {
    atomicStore(dep.element(instanceIndex), int(0));
  })().compute(N);
  // sliding: between neighbours steeper than sand stands, the higher gives to the lower (each side works out the same
  // amount, so none is made or lost)
  const STAND = 0.62 * CS;
  void 0;
  const slump = (src: any, dst: any) =>
    Fn(() => {
      const idx = instanceIndex;
      const i = float(idx.mod(uint(NX)));
      const j = float(idx.div(uint(NX)));
      const k = kOfSlot(i);
      const me = src.element(idx);
      const net = float(0).toVar();
      for (const [dk, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nk = k.add(dk);
        const nj = j.add(dj);
        const ok = nk.greaterThanEqual(0).and(nk.lessThan(NX)).and(nj.greaterThanEqual(0)).and(nj.lessThan(NZ));
        const n = src.element(uint(clamp(nj, 0, NZ - 1).mul(NX).add(slotOfK(clamp(nk, 0, NX - 1)))));
        const d = me.x.sub(n.x);
        const out = select(d.greaterThan(STAND), min(d.sub(STAND).mul(0.2), me.w.mul(0.24)), float(0));
        const inn = select(d.negate().greaterThan(STAND), min(d.negate().sub(STAND).mul(0.2), n.w.mul(0.24)), float(0));
        net.addAssign(select(ok, inn.sub(out), float(0)));
      }
      dst.element(idx).assign(vec4(me.x.add(net), me.y, me.z, max(me.w.add(net), 0)));
    })().compute(N);
  const slumpAB = slump(cellA, cellB);
  const slumpBA = slump(cellB, cellA);

  // ---- grains: thrown where a body breaks the top, in flight, landing back on it
  const gX = instancedArray(POOL, "vec4"); // where, life left
  const gV = instancedArray(POOL, "vec4"); // velocity, a number of its own
  const gXR = storage(gX.value, "vec4", POOL).toReadOnly();
  const gVR = storage(gV.value, "vec4", POOL).toReadOnly();
  const GRAIN = num("grain", 0.0014); // the sand a grain carries, as height on a cell (m)
  const GI = Math.round(GRAIN * SCALE);
  const GRAV = num("gravity", 7.5);
  const grainsK = Fn(() => {
    const i = instanceIndex;
    const X = gX.element(i);
    const Vv = gV.element(i);
    If(X.w.greaterThan(0), () => {
      const v = Vv.xyz.toVar();
      v.y.subAssign(U.dt.mul(GRAV));
      v.mulAssign(exp(U.dt.mul(-0.35)));
      const x = X.xyz.add(v.mul(U.dt)).toVar();
      const life = X.w.sub(U.dt).toVar();
      const s = topAt(cellR, x.x, x.z);
      If(s.ok.not(), () => {
        life.assign(0);
      }).ElseIf(x.y.lessThan(s.h).and(v.y.lessThan(0)), () => {
        const c = cellOf(x.x, x.z);
        atomicAdd(dep.element(c.idx), int(GI));
        life.assign(0);
      });
      X.assign(vec4(x, life));
      Vv.assign(vec4(v, Vv.w));
    });
  })().compute(POOL);
  const rebaseK = Fn(() => {
    const X = gX.element(instanceIndex);
    X.x.subAssign(U.shift);
  })().compute(POOL);
  const emitK = Fn(() => {
    const t = float(instanceIndex);
    If(t.lessThan(U.total), () => {
      // (which body this grain is of)
      let C: any = bodyAt[NB - 1];
      let Vb: any = bodyV[NB - 1];
      let Wt: any = bodyW[NB - 1];
      for (let b = NB - 2; b >= 0; b--) {
        const mine = t.lessThan(bodyW[b].w);
        C = select(mine, bodyAt[b], C);
        Vb = select(mine, bodyV[b], Vb);
        Wt = select(mine, bodyW[b], Wt);
      }
      const rnd = (m: number) => hash(t.mul(13).add(U.seed).add(m));
      const sum = Wt.x.add(Wt.y).add(Wt.z).max(1e-5);
      const pick: any = rnd(0).mul(sum);
      const exiting: any = pick.lessThan(Wt.x);
      const entering: any = pick.greaterThanEqual(Wt.x).and(pick.lessThan(Wt.x.add(Wt.y)));
      const r = C.w;
      const rho = sqrt(max(r.mul(r).sub(C.y.mul(C.y)), r.mul(r).mul(0.05)));
      const vh = vec2(Vb.x, Vb.z);
      const speedH = length(vh);
      const fwdA = select(speedH.greaterThan(0.05), atan(vh.y, vh.x), float(0));
      const theta = select(exiting.or(entering), rnd(1).mul(TAU), fwdA.add(rnd(1).sub(0.5).mul(2.6)));
      const rr = rho.mul(rnd(2).mul(0.25).add(0.92));
      const out = vec3(cos(theta), 0, sin(theta));
      const p = vec3(C.x, 0.02, C.z).add(out.mul(rr)).add(vec3(0, rnd(3).mul(0.06), 0));
      const sp = length(Vb.xyz);
      const fwd = vec3(vh.x, 0, vh.y).div(speedH.max(0.05));
      const vExit = Vb.xyz.mul(rnd(4).mul(0.5).add(0.45)).add(out.mul(rnd(5).mul(1.1).add(0.3).mul(sp).mul(0.3))).add(vec3(0, rnd(6).mul(0.8), 0));
      const vEnter = out.mul(rnd(5).mul(0.9).add(0.5).mul(sp).mul(0.45)).add(vec3(0, rnd(6).mul(0.9).add(0.4).mul(sp).mul(0.55), 0)).add(vec3(Vb.x, 0, Vb.z).mul(0.35));
      const vPlow = fwd.mul(rnd(4).mul(0.6).add(0.5).mul(speedH)).add(out.mul(rnd(5).mul(0.9).add(0.3).mul(speedH).mul(0.5))).add(vec3(0, rnd(6).mul(1.6).add(0.8).mul(speedH).mul(0.55), 0));
      const vel = select(exiting, vExit, select(entering, vEnter, vPlow)).add(vec3(rnd(7), rnd(8), rnd(9)).sub(0.5).mul(0.3));
      const slot = uint(fmod(U.head.add(t), POOL));
      gX.element(slot).assign(vec4(p, rnd(10).mul(2).add(4)));
      gV.element(slot).assign(vec4(vel, rnd(11)));
      const c = cellOf(p.x, p.z);
      If(c.ok, () => {
        atomicAdd(dep.element(c.idx), int(-GI));
      });
    });
  })().compute(EMIT_MAX);

  // ---- 1997: the light worked out at the corners of every triangle (and drawn across it flat in the screen), textures
  // that slide on the triangles as they did with no perspective in them, corners snapped to whole pixels, fog for the far
  const res = uniform(new Vector3(W, H, 0));
  const LIN = InterpolationSamplingType.LINEAR;
  const snapped = () =>
    Fn(() => {
      const c: any = modelViewProjection;
      const half = res.xy.mul(0.5).div(num("snap", 1));
      const xy: any = floor(c.xy.div(c.w).mul(half).add(0.5)).div(half).mul(c.w);
      return vec4(xy.x, xy.y, c.z, c.w);
    })();
  const flat = (n: any) => varying(n).setInterpolation(LIN);
  const FOG = vec3(0.011, 0.033, 0.061);
  const FOG_NEAR = num("fognear", 7);
  const FOG_FAR = num("fogfar", 34);
  const fogAt = (p: any) => smoothstep(FOG_NEAR, FOG_FAR, length(p.sub(cameraPosition)));
  const moonCol = vec3(1.0, 0.84, 0.6).mul(num("moonlight", 1.35));
  const ambCol = vec3(0.2, 0.28, 0.55).mul(num("sky", 0.55));
  const warm = vec3(1.0, 0.6, 0.24);
  const lamp = uniform(new Vector4(0, -50, 0, 0));
  const glowAt = (p: any, n: any) => {
    let g: any = float(0);
    for (const b of [...bobAt, lamp]) {
      const d = b.xyz.sub(p);
      g = g.add(b.w.div(dot(d, d).add(0.06)).mul(max(dot(n, normalize(d)), 0).mul(0.75).add(0.25)));
    }
    return warm.mul(g);
  };
  // the moon's shadows, at the corners: of the bodies (balls) and the rocks (ellipsoids, about)
  const rockAt = garden.rocks.map(() => uniform(new Vector4(0, -50, 0, 0)));
  const rockR = garden.rocks.map(() => uniform(new Vector4(1, 1, 1, 0)));
  const shadowAt = (p: any) => {
    let s: any = float(1);
    for (const b of bodyAt) {
      const d = b.xyz.sub(p);
      const t = dot(d, key);
      const miss = length(d.sub(key.mul(t)));
      s = s.mul(select(t.greaterThan(0.02), smoothstep(b.w.mul(0.7), b.w.mul(1.05), miss), float(1)));
    }
    rockAt.forEach((ra, i) => {
      const rr = rockR[i];
      const c = cos(ra.w);
      const sn = sin(ra.w);
      const rot = (v: any) => vec3(v.x.mul(c).sub(v.z.mul(sn)), v.y, v.x.mul(sn).add(v.z.mul(c)));
      const qv = rot(p.sub(ra.xyz)).div(rr.xyz);
      const dq = rot(key).div(rr.xyz);
      const t = max(dot(qv.negate(), dq).div(dot(dq, dq)), 0);
      s = s.mul(select(t.greaterThan(0), smoothstep(0.85, 1.0, length(qv.add(dq.mul(t)))), float(1)));
    });
    return s;
  };
  /** light at a corner: the moon (wrapped a little), the sky, the antenna lights and the lantern */
  const lightAt = (p: any, n: any, shade: any = float(1), wrap = 0.15) => {
    const lam = max(dot(n, key).add(wrap).div(1 + wrap), 0);
    return moonCol.mul(lam.mul(shade)).add(ambCol.mul(n.y.mul(0.3).add(0.7))).add(glowAt(p, n));
  };
  /** a material of the time: texture by uv drawn flat, light by corner, fogged by corner */
  type PS = { tex?: Texture | null; uv?: any; light: any; alpha?: boolean; fog?: boolean; side?: any; tint?: any };
  const psMat = (o: PS) => {
    const m = new MeshBasicNodeMaterial();
    if (o.side !== undefined) m.side = o.side;
    m.vertexNode = snapped();
    const vC: any = flat(o.light);
    const vF: any = o.fog === false ? float(0) : flat(fogAt(positionWorld));
    const t: any = o.tex ? texture(o.tex, flat(o.uv)) : vec4(1);
    const base = o.tint ? t.rgb.mul(o.tint) : t.rgb;
    m.colorNode = mix(base.mul(vC), FOG, vF);
    if (o.alpha) {
      m.opacityNode = t.a;
      m.alphaTest = 0.5;
    }
    return m;
  };

  // ---- the textures, drawn small at load (in the palette of the night)
  const mkTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, rnd: () => number) => void, repeat = true) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    let s = w * 7919 + h * 31;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    draw(g, rnd);
    const t = new CanvasTexture(c);
    t.magFilter = NearestFilter;
    t.minFilter = NearestFilter;
    t.generateMipmaps = false;
    t.colorSpace = SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
    return t;
  };
  const dot1 = (g: CanvasRenderingContext2D, x: number, y: number, c: string, w = 1, h = 1) => {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  };
  const SAND = ["#5d6b8f", "#7d88aa", "#9da6c4", "#bec3db", "#dcdcea", "#f1e6c8"];
  // the raked lines: one groove top to bottom (crest at the top edge), a few grains along
  const rakeTex = mkTex(32, 16, (g, rnd) => {
    for (let y = 0; y < 16; y++) {
      const r = Math.cos((TAU * (y + 0.5)) / 16) * 0.5 + 0.5;
      const i = r > 0.95 ? 5 : r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.22 ? 2 : 1;
      for (let x = 0; x < 32; x++) {
        const k = rnd();
        dot1(g, x, y, SAND[Math.max(0, Math.min(5, i + (k < 0.08 ? -1 : k > 0.96 ? 1 : 0)))]);
      }
    }
  });
  const churnTex = mkTex(32, 32, (g, rnd) => {
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const k = rnd();
      dot1(g, x, y, SAND[k < 0.08 ? 1 : k < 0.82 ? 2 : k < 0.97 ? 3 : 5]);
    }
  });
  const speckle = (cols: string[], weights: number[]) => (g: CanvasRenderingContext2D, rnd: () => number) => {
    const w = g.canvas.width;
    const h = g.canvas.height;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let k = rnd();
      let i = 0;
      while (i < weights.length - 1 && k > weights[i]) k -= weights[i++];
      dot1(g, x, y, cols[i]);
    }
  };
  const rockTex = mkTex(32, 32, (g, rnd) => {
    speckle(["#474f5c", "#6c7480", "#2b313c", "#979ca4", "#3a5a2e"], [0.5, 0.25, 0.15, 0.06, 0.04])(g, rnd);
    for (let k = 0; k < 5; k++) {
      let x = rnd() * 32;
      let y = rnd() * 32;
      for (let s = 0; s < 14; s++) {
        dot1(g, Math.floor(x) & 31, Math.floor(y) & 31, "#1f252e");
        x += rnd() * 2 - 0.6;
        y += rnd() * 2 - 1;
      }
    }
  });
  const mossTex = mkTex(32, 32, speckle(["#3a5a2e", "#5f7f3a", "#1f3524", "#8ea04f"], [0.42, 0.28, 0.18, 0.12]));
  const lampTex = mkTex(32, 32, speckle(["#6c7480", "#979ca4", "#474f5c", "#5f7f3a"], [0.5, 0.25, 0.18, 0.07]));
  const barkTex = mkTex(16, 32, (g, rnd) => {
    for (let x = 0; x < 16; x++) {
      const base = rnd() < 0.3 ? "#4a2e2a" : "#24161a";
      for (let y = 0; y < 32; y++) dot1(g, x, y, rnd() < 0.12 ? "#5e3a30" : base);
    }
  });
  const LEAF = ["#b84a2c", "#e07a3e", "#f0a861", "#7a2e22", "#d4683a"];
  const leafAt = (g: CanvasRenderingContext2D, cx: number, cy: number, c: string, s: number) => {
    // five points round a heart, a stalk
    const pts = [[0, -2], [-2, -1], [2, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, 1]];
    for (const [dx, dy] of pts) dot1(g, cx + dx * s, cy + dy * s, c, s, s);
    dot1(g, cx, cy + 2 * s, "#7a2e22", 1, s);
  };
  const clusterTex = mkTex(32, 32, (g, rnd) => {
    for (let k = 0; k < 26; k++) {
      const a = rnd() * TAU;
      const r = Math.sqrt(rnd()) * 12;
      leafAt(g, Math.round(16 + Math.cos(a) * r), Math.round(16 + Math.sin(a) * r * 0.85), LEAF[Math.floor(rnd() * LEAF.length)], rnd() < 0.3 ? 2 : 1);
    }
  }, false);
  const leafTex = mkTex(8, 8, (g) => leafAt(g, 3, 3, "#e07a3e", 1), false);
  const faceTex = mkTex(32, 32, (g) => {
    for (const ex of [10, 19]) {
      dot1(g, ex, 12, "#05080d", 3, 5);
      dot1(g, ex + 1, 11, "#05080d", 1, 7);
      dot1(g, ex, 12, "#fbf7ec");
    }
    dot1(g, 14, 19, "#05080d", 4, 1);
    dot1(g, 13, 18, "#05080d");
    dot1(g, 18, 18, "#05080d");
    for (const bx of [5, 23]) {
      dot1(g, bx, 18, "#e2848f", 4, 2);
      dot1(g, bx + 1, 17, "#e2848f", 2, 1);
    }
  }, false);
  const glowTex = mkTex(16, 16, (g) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const r = Math.hypot(x - 7.5, y - 7.5);
      const c = r < 1.6 ? "#fbf7ec" : r < 3.2 ? "#f0a861" : r < 5.2 ? "#a87440" : r < 7.4 ? "#3a2412" : null;
      if (c) dot1(g, x, y, c);
    }
  }, false);
  const moonTex = mkTex(32, 32, (g, rnd) => {
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const r = Math.hypot(x - 15.5, y - 15.5);
      if (r > 15) continue;
      const sea = Math.sin(x * 0.45 + 1) * Math.sin(y * 0.38 + 0.4) + Math.sin(x * 0.9 - y * 0.7) * 0.4 > 0.45;
      dot1(g, x, y, r > 14 ? "#e6c98e" : sea ? (rnd() < 0.2 ? "#bec3db" : "#dcdcea") : rnd() < 0.07 ? "#e6c98e" : "#f1e6c8");
    }
  }, false);
  const skyTex = mkTex(1024, 512, (g, rnd) => {
    g.scale(2, 2);
    // zenith at the top, the horizon half way down
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, "#05080d");
    gr.addColorStop(0.45, "#0b1622");
    gr.addColorStop(0.8, "#13243a");
    gr.addColorStop(1, "#1b3346");
    g.fillStyle = gr;
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = "#0b1622";
    g.fillRect(0, 128, 512, 128);
    for (let k = 0; k < 900; k++) {
      const y = Math.floor(Math.pow(rnd(), 0.8) * 224) / 2;
      dot1(g, Math.floor(rnd() * 1024) / 2, y, rnd() < 0.15 ? "#fbf7ec" : rnd() < 0.5 ? "#6a7f96" : "#bec3db", 0.5, 0.5);
    }
    for (let k = 0; k < 9; k++) {
      const x = Math.floor(rnd() * 512);
      const y = Math.floor(rnd() * 80) + 10;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) dot1(g, x + dx * 0.5, y + dy * 0.5, dx || dy ? "#bec3db" : "#fbf7ec", 0.5, 0.5);
    }
    // bands of cloud just over the horizon, lit on top from the moon
    for (let k = 0; k < 46; k++) {
      const x = rnd() * 512;
      const y = 96 + rnd() * 26;
      const w = 10 + rnd() * 40;
      const h = 2 + rnd() * 4;
      for (const dx of [-512, 0, 512]) {
        g.fillStyle = "#25485a";
        g.beginPath();
        g.ellipse(x + dx, y, w, h, 0, 0, TAU);
        g.fill();
        g.fillStyle = "#4a6478";
        g.beginPath();
        g.ellipse(x + dx, y - h * 0.45, w * 0.8, h * 0.45, 0, 0, TAU);
        g.fill();
      }
    }
  });
  skyTex.wrapT = ClampToEdgeWrapping;

  // ---- the sky: a dome round the eye, the moon a card on it, hills in two rings
  const camRight = uniform(new Vector3(1, 0, 0));
  const camUp = uniform(new Vector3(0, 1, 0));
  const MOON = new Vector3(num("moonx", 0.62), num("moony", 0.24), num("moonz", -0.72)).normalize();
  moonDir.value.copy(MOON);
  key.value.set(MOON.x, 0, MOON.z).normalize().setY(num("moonhigh", 0.55)).normalize();
  const sky = new Mesh(new SphereGeometry(300, 24, 12), psMat({ tex: skyTex, uv: uv(), light: vec3(1), fog: false, side: BackSide }));
  sky.renderOrder = -3;
  (sky.material as any).depthWrite = false;
  sky.frustumCulled = false;
  scene.add(sky);
  const moon = new Mesh(new PlaneGeometry(1, 1), psMat({ tex: moonTex, uv: uv(), light: vec3(1.25), fog: false, alpha: true }));
  moon.renderOrder = -2;
  (moon.material as any).depthWrite = false;
  scene.add(moon);
  const moonHalo = new Mesh(new PlaneGeometry(1, 1), (() => {
    const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.vertexNode = snapped();
    m.colorNode = texture(glowTex, flat(uv())).rgb.mul(vec3(0.16, 0.15, 0.13));
    (m as any).blending = AdditiveBlending;
    return m;
  })());
  moonHalo.renderOrder = -2;
  scene.add(moonHalo);
  const hills: Mesh[] = [];
  for (const [rad, hgt, sd, col] of [
    [230, 14, 1.3, vec3(0.018, 0.045, 0.07)],
    [170, 8, 4.1, vec3(0.008, 0.022, 0.036)],
  ] as [number, number, number, any][]) {
    const gm = new CylinderGeometry(rad, rad, 1, 72, 1, true);
    const p = gm.getAttribute("position") as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const top = p.getY(i) > 0;
      const h = hgt * (0.55 + 0.25 * Math.sin(a * 3 + sd) + 0.15 * Math.sin(a * 7 + sd * 2) + 0.08 * Math.sin(a * 17 + sd * 3));
      p.setY(i, top ? h : -6);
    }
    const m = psMat({ light: col, fog: false, side: DoubleSide });
    const mesh = new Mesh(gm, m);
    mesh.renderOrder = -1;
    mesh.frustumCulled = false;
    scene.add(mesh);
    hills.push(mesh);
  }

  // ---- the sand kept, every STEP cells a corner: its top from the field less the raked lines (they are in the
  // texture now), lit at the corners with the shadows of what stands in the moon
  const STEP = num("step", 3);
  const KS = Math.floor((NX - 1) / STEP) + 1;
  const JS = Math.floor((NZ - 1) / STEP) + 1;
  {
    const pos = new Float32Array(KS * JS * 3);
    for (let j = 0; j < JS; j++) for (let k = 0; k < KS; k++) pos.set([k * STEP, j * STEP, 0], (j * KS + k) * 3);
    const index = new Uint32Array((KS - 1) * (JS - 1) * 6);
    let q = 0;
    for (let j = 0; j < JS - 1; j++)
      for (let k = 0; k < KS - 1; k++) {
        const a = j * KS + k;
        index.set([a, a + KS, a + 1, a + 1, a + KS, a + KS + 1], q);
        q += 6;
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(new BufferAttribute(index, 1));
    const k = positionGeometry.x;
    const j = positionGeometry.y;
    const hAt = (dk: number, dj: number) => cellR.element(uint(clamp(j.add(dj), 0, NZ - 1).mul(NX).add(slotOfK(clamp(k.add(dk), 0, NX - 1))))).x;
    const x = xOfK(k);
    const z = zOfJ(j);
    const rk = garden.raked(x, z);
    const spoil = smoothstep(0.016, 0.04, abs(hAt(0, 0).sub(rk.h).sub(garden.lift(x, z))));
    const keep = float(1).sub(spoil);
    const sm = (dk: number, dj: number) => hAt(dk, dj).sub(garden.raked(xOfK(k.add(dk)), zOfJ(j.add(dj))).h.mul(keep));
    const p = vec3(x, sm(0, 0), z);
    const n = normalize(vec3(sm(-STEP, 0).sub(sm(STEP, 0)), CS * 2 * STEP, sm(0, -STEP).sub(sm(0, STEP))));
    const m = psMat({ light: lightAt(p, n, shadowAt(p), 0.05).mul(rk.open), tex: null });
    m.positionNode = p;
    const vUV: any = flat(vec2(x.mul(0.6), rk.phase));
    const vS: any = flat(max(spoil, rk.inside));
    const vC: any = flat(lightAt(p, n, shadowAt(p), 0.05).mul(rk.open.mul(0.6).add(0.4)));
    const t = select(vS.greaterThan(0.5), texture(churnTex, vUV.mul(vec2(1, 0.5))).rgb, texture(rakeTex, vUV).rgb);
    m.colorNode = mix((t as any).mul(vC), FOG, flat(fogAt(p)) as any);
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  // beyond it, the garden as raked out to the fog: big triangles, the texture sliding on them
  const farAt = uniform(new Vector3());
  {
    const g = new PlaneGeometry(160, 110, 80, 55);
    g.rotateX(-Math.PI / 2);
    const x = positionGeometry.x.add(farAt.x);
    const z = positionGeometry.z.add(farAt.z);
    const rk = garden.raked(x, z);
    const p = vec3(x, garden.lift(x, z).sub(0.01), z);
    const m = psMat({ tex: rakeTex, uv: vec2(x.mul(0.6), rk.phase), light: lightAt(p, vec3(0, 1, 0), float(1), 0.05).mul(rk.open) });
    m.positionNode = vec3(positionGeometry.x, p.y, positionGeometry.z);
    const w = positionWorld;
    const inKept = w.x.greaterThan(U.base.add(CS * STEP)).and(w.x.lessThan(U.base.add((NX - 1 - STEP) * CS))).and(w.z.greaterThan(Z0 + CS * STEP)).and(w.z.lessThan(Z0 + (NZ - 1 - STEP) * CS));
    m.opacityNode = select(inKept, float(0), float(1));
    m.alphaTest = 0.5;
    const far = new Mesh(g, m);
    far.frustumCulled = false;
    scene.add(far);
    (window as any).__far = far;
  }

  // ---- what stands in the garden, a copy kept near the eye
  type Placed = { obj: Object3D; x: number };
  const placed: Placed[] = [];
  const place = (obj: Object3D, x: number) => {
    placed.push({ obj, x });
    scene.add(obj);
  };
  const jitter = (geo: BufferGeometry, amt: number, seed: number) => {
    const p = geo.getAttribute("position") as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed) * 43758.5453;
      const f = 1 + amt * ((h - Math.floor(h)) * 2 - 1);
      p.setXYZ(i, x * f, y * f, z * f);
    }
    geo.computeVertexNormals();
    return geo;
  };
  const triUV = () => vec2(positionWorld.x.add(positionWorld.z).mul(1.1), positionWorld.y.mul(1.4));
  for (const [i, r] of garden.rocks.entries()) {
    const geo = jitter(new IcosahedronGeometry(1, 1).toNonIndexed(), 0.16, r.seed * 9.1 + i);
    geo.translate(0, 0.35, 0);
    const m = psMat({ tex: rockTex, uv: triUV(), light: lightAt(positionWorld, normalWorld, float(1), 0.1) });
    const mesh = new Mesh(geo, m);
    mesh.scale.set(r.a, r.h * 0.6, r.b);
    mesh.rotation.y = -r.yaw;
    mesh.position.set(0, -0.05, r.z);
    place(mesh, r.x);
  }
  for (const [i, s] of garden.stones.entries()) {
    const geo = jitter(new IcosahedronGeometry(1, 1).toNonIndexed(), 0.1, i * 3.3);
    const c = s.colour;
    const m = psMat({ tex: rockTex, uv: triUV(), light: lightAt(positionWorld, normalWorld, float(1), 0.1).mul(vec3(c[0], c[1], c[2]).mul(1.6)) });
    const mesh = new Mesh(geo, m);
    mesh.scale.set(s.a, s.h * 0.75, s.b);
    mesh.rotation.y = -s.yaw;
    mesh.position.set(0, 0, s.z);
    place(mesh, s.x);
  }
  for (const ms of garden.moss) {
    const geo = new SphereGeometry(1, 12, 4, 0, TAU, 0, Math.PI / 2);
    jitter(geo, 0.08, ms.x);
    const m = psMat({ tex: mossTex, uv: vec2(positionWorld.x, positionWorld.z).mul(1.6), light: lightAt(positionWorld, normalWorld, float(1), 0.3) });
    const mesh = new Mesh(geo, m);
    mesh.scale.set(ms.r * 1.08, Math.min(ms.r * 0.1, 0.35) + 0.09, ms.r * 1.08);
    mesh.position.set(0, -0.02, ms.z);
    place(mesh, ms.x);
  }
  // a stone lantern, its window lit
  const LANTERN = { x: num("lampx", 23), side: -4.4 };
  {
    const grp = new Group();
    const stone = psMat({ tex: lampTex, uv: triUV(), light: lightAt(positionWorld, normalWorld, float(1), 0.1) });
    const part = (geo: BufferGeometry, y: number) => {
      const mesh = new Mesh(geo.toNonIndexed(), stone);
      mesh.geometry.computeVertexNormals();
      mesh.position.y = y;
      grp.add(mesh);
    };
    part(new CylinderGeometry(0.34, 0.42, 0.14, 6), 0.07);
    part(new CylinderGeometry(0.11, 0.14, 0.62, 6), 0.45);
    part(new CylinderGeometry(0.32, 0.25, 0.1, 6), 0.8);
    part(new BoxGeometry(0.36, 0.3, 0.36), 1.0);
    part(new ConeGeometry(0.48, 0.26, 6), 1.28);
    part(new SphereGeometry(0.07, 5, 3), 1.45);
    const win = psMat({ light: vec3(2.6, 1.6, 0.6), fog: true });
    for (let k = 0; k < 4; k++) {
      const w = new Mesh(new PlaneGeometry(0.2, 0.17), win);
      const a = (k * Math.PI) / 2;
      w.position.set(Math.sin(a) * 0.185, 1.0, Math.cos(a) * 0.185);
      w.rotation.y = a;
      grp.add(w);
    }
    grp.scale.setScalar(1.35);
    grp.rotation.y = 0.4;
    place(grp, LANTERN.x);
    (grp as any).isLantern = true;
  }
  // maples: limbs as five-sided tubes, the leaves as cards that turn to the eye, a few always falling
  const cards = (n: number, tex: Texture, light: any) => {
    const pos = new Float32Array(n * 12);
    const corner = new Float32Array(n * 8);
    const size = new Float32Array(n * 8);
    const uvs = new Float32Array(n * 8);
    const index = new Uint32Array(n * 6);
    const C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < n; i++) {
      C.forEach(([cx, cy], v) => {
        corner.set([cx, cy], (i * 4 + v) * 2);
        uvs.set([(cx + 1) / 2, (cy + 1) / 2], (i * 4 + v) * 2);
      });
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("corner", new BufferAttribute(corner, 2));
    g.setAttribute("size", new BufferAttribute(size, 2));
    g.setAttribute("uv", new BufferAttribute(uvs, 2));
    g.setIndex(new BufferAttribute(index, 1));
    const cn: any = attribute("corner", "vec2");
    const sz: any = attribute("size", "vec2");
    const m = psMat({ tex, uv: uv(), light, alpha: true, side: DoubleSide });
    m.positionNode = positionGeometry.add(camRight.mul(cn.x.mul(sz.x))).add(camUp.mul(cn.y.mul(sz.y)));
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    const set = (i: number, x: number, y: number, z: number, w: number, h: number) => {
      for (let v = 0; v < 4; v++) {
        pos.set([x, y, z], (i * 4 + v) * 3);
        size.set([w, h], (i * 4 + v) * 2);
      }
    };
    const dirty = () => {
      g.getAttribute("position").needsUpdate = true;
      g.getAttribute("size").needsUpdate = true;
    };
    return { mesh, set, dirty };
  };
  type Faller = { cards: ReturnType<typeof cards>; leaves: { x: number; y: number; z: number; n: number; ph: number; sw: number }[] };
  const fallers: Faller[] = [];
  const MAPLES = [
    { x: num("maplex", 9), z: -5.6, seed: 3, h: 3.0 },
    { x: 41, z: 5.8, seed: 11, h: 2.6 },
  ];
  for (const mp of MAPLES) {
    const grp = new Group();
    let sd = mp.seed;
    const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
    const bark = psMat({ tex: barkTex, uv: vec2(atan(normalWorld.x, normalWorld.z).mul(0.5), positionWorld.y.mul(1.5)), light: lightAt(positionWorld, normalWorld, float(1), 0.2) });
    const tips: Vector3[] = [];
    const limb = (a: Vector3, dir: Vector3, len: number, r: number, depth: number) => {
      const b = a.clone().addScaledVector(dir, len);
      const geo = new CylinderGeometry(r * 0.7, r, len, 5, 1);
      geo.translate(0, len / 2, 0);
      const mesh = new Mesh(geo, bark);
      mesh.position.copy(a);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
      grp.add(mesh);
      if (depth === 0) {
        tips.push(b);
        return;
      }
      const kids = depth > 1 ? 3 : 2;
      for (let k = 0; k < kids; k++) {
        const d = dir.clone().add(new Vector3(rnd() * 1.6 - 0.8, rnd() * 0.6, rnd() * 1.6 - 0.8)).normalize();
        if (d.y < 0.15) d.setY(0.15).normalize();
        limb(b, d, len * (0.55 + rnd() * 0.2), r * 0.62, depth - 1);
      }
    };
    limb(new Vector3(0, -0.1, 0), new Vector3(0.25, 1, 0.05).normalize(), mp.h * 0.42, 0.16, 3);
    const NC = 30;
    const crown = cards(NC, clusterTex, ambCol.mul(1.4).add(moonCol.mul(0.45)));
    for (let i = 0; i < NC; i++) {
      const t = tips[i % tips.length];
      const s = 0.55 + rnd() * 0.5;
      crown.set(i, t.x + (rnd() - 0.5) * 0.9, t.y + (rnd() - 0.3) * 0.6, t.z + (rnd() - 0.5) * 0.9, s, s);
    }
    crown.dirty();
    grp.add(crown.mesh);
    const NL = 24;
    const fall = cards(NL, leafTex, ambCol.mul(1.6).add(moonCol.mul(0.6)));
    grp.add(fall.mesh);
    const leaves = Array.from({ length: NL }, () => {
      const t = tips[Math.floor(rnd() * tips.length)];
      return { x: t.x, y: t.y, z: t.z, n: 2 + Math.floor(rnd() * 4), ph: rnd(), sw: 0.6 + rnd() * 1.2 };
    });
    fallers.push({ cards: fall, leaves });
    grp.position.z = mp.z;
    place(grp, mp.x);
  }

  // ---- the burrowers: a ball of eighty triangles, a little lumpy, the face a texture that slides as they turn;
  // they stretch going up and squash coming down; a stalk, and a light on it with a glow card
  const ball = jitter(new IcosahedronGeometry(1, 1), 0.07, 5);
  const runners = BURROWERS.map((b) => {
    const centre = uniform(new Vector3());
    const faceDir = uniform(new Vector3(0, 0, 1));
    const faceRight = uniform(new Vector3(1, 0, 0));
    const scale = uniform(new Vector3(1, 1, 1));
    const N0 = normalWorld;
    const rel = positionWorld.sub(centre).div(scale.mul(b.r));
    const q = vec2(dot(rel, faceRight), rel.y.sub(0.05));
    const m = new MeshBasicNodeMaterial();
    m.vertexNode = snapped();
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const vC: any = flat(
      lightAt(positionWorld, N0, float(1), 0.5)
        .add(vec3(0.62, 0.66, 0.82).mul(max(dot(N0, toEye), 0).mul(num("fill", 0.9))))
        .add(moonCol.mul(pow(float(1).sub(max(dot(N0, toEye), 0)), 3).mul(0.6))),
    );
    const vQ: any = flat(q.mul(0.62).add(0.5));
    const vFront: any = flat(dot(rel, faceDir));
    const vF: any = flat(fogAt(positionWorld));
    const f: any = texture(faceTex, vQ);
    const fur = vec3(0.92, 0.9, 0.86).mul(vC);
    const feat = f.rgb.mul(mix(vec3(1), vC, 0.6));
    m.colorNode = mix(mix(fur, feat, f.a.mul(vFront.greaterThan(0.2))), FOG, vF);
    const body = new Mesh(ball, m);
    body.matrixAutoUpdate = false;
    body.frustumCulled = false;
    scene.add(body);
    const stalkG = new BufferGeometry();
    stalkG.setAttribute("position", new Float32BufferAttribute(new Float32Array(4 * 3), 3));
    const stalkM = new LineBasicNodeMaterial();
    stalkM.vertexNode = snapped();
    stalkM.colorNode = vec3(0.55, 0.55, 0.6);
    const stalk = new Line(stalkG, stalkM);
    stalk.frustumCulled = false;
    scene.add(stalk);
    const bob = new Mesh(new OctahedronGeometry(1, 0), psMat({ light: vec3(3, 2.2, 1.1), fog: false }));
    scene.add(bob);
    const haloM = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    haloM.vertexNode = snapped();
    haloM.colorNode = texture(glowTex, flat(uv())).rgb.mul(0.75);
    (haloM as any).blending = AdditiveBlending;
    const halo = new Mesh(new PlaneGeometry(2, 2), haloM);
    scene.add(halo);
    return { b, body, centre, faceDir, faceRight, scale, stalk, bob, halo, carry: 0 };
  });

  // ---- grains, a pixel each, golden in the moon
  {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(new Float32Array(POOL * 3), 3));
    const m = new PointsNodeMaterial();
    const X = gXR.element(vertexIndex);
    m.positionNode = select(X.w.greaterThan(0), X.xyz, vec3(0, -500, 0));
    const toCam = normalize(cameraPosition.sub(X.xyz));
    const back = pow(max(dot(toCam.negate(), key), 0), 4);
    const tint = gVR.element(vertexIndex).w;
    m.colorNode = mix(vec3(0.5, 0.36, 0.16).add(moonCol.mul(back.mul(0.8).add(0.12))).mul(tint.mul(0.5).add(0.7)), FOG, fogAt(X.xyz));
    const pts = new Points(g, m);
    pts.frustumCulled = false;
    scene.add(pts);
  }

  // ---- out: fifteen bits of colour, with the console's own dither
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const scenePass = pass(scene, camera, { samples: 0 });
  const rgb = scenePass.getTextureNode("output").rgb;
  const toned = vec3(1).sub(exp(rgb.mul(num("exposure", 1.35)).negate()));
  const srgb = pow(toned, vec3(1 / 2.2));
  const DITHER = [
    [-4, 0, -3, 1],
    [2, -2, 3, -1],
    [-3, 1, -4, 0],
    [3, -1, 2, -2],
  ];
  const sp = floor(screenUV.mul(res.xy));
  const dx = sp.x.mod(4);
  const dy = sp.y.mod(4);
  let dv: any = float(0);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) dv = select(dx.equal(x).and(dy.equal(y)), float(DITHER[y][x] * num("dither", 1)), dv);
  const c15 = floor(clamp(srgb.mul(255).add(dv), 0, 255).div(8)).mul(8 / 255);
  pipeline.outputNode = QUERY.has("raw") ? vec4(srgb, 1) : vec4(c15, 1);

  const resize = () => {
    W = Math.ceil(innerWidth / PIX);
    H = Math.ceil(innerHeight / PIX);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    res.value.set(W, H, 0);
  };
  resize();
  addEventListener("resize", resize);

  // ---- how they go
  const smooth = (a: number, b: number, x: number) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  const poseOf = (b: Burrower, tau: number) => {
    const x = V * tau + EYE_X0 + b.x0 + b.ax * Math.sin((TAU * b.m * tau) / T + b.ph);
    const z = garden.windAt(x) + b.lane;
    const cruise = -(b.r + 0.05) + 0.04 * Math.sin((TAU * 7 * tau) / T + b.ph * 3);
    let y = cruise;
    let ahead = 0;
    for (const e of b.ev) {
      // (it lunges on as it comes up, and drifts back over the lap, so it is where it was a lap on)
      const D = e.kind === "leap" ? LUNGE : PLOUGH;
      ahead += D * (smooth(0, 1, (tau - e.at) / e.dur) - tau / T);
      for (const at of [e.at, e.at - T, e.at + T]) {
        const u = (tau - at) / e.dur;
        if (u <= 0 || u >= 1) continue;
        y += e.kind === "leap" ? (e.h - cruise) * 4 * u * (1 - u) : (e.h - cruise) * smooth(0, 0.15, u) * (1 - smooth(0.85, 1, u));
      }
    }
    return new Vector3(x + ahead, y, garden.windAt(x + ahead) + b.lane);
  };

  // ---- each frame
  const film = { on: QUERY.has("film"), pending: false, done: null as null | (() => void) };
  const step = () =>
    new Promise<void>((done) => {
      film.pending = true;
      film.done = done;
    });
  let clock = num("t", 0);
  let lapsIn: number | null = null;
  let head = 0;
  let frame = 0;
  const carry = new Array(NB).fill(0);
  const KE = num("throw", 15000);
  const tmpV = new Vector3();
  const frameOnce = (dt: number) => {
    clock += dt * num("speed", 1);
    const K = Math.floor(clock / T);
    const tau = clock - K * T;
    if (lapsIn === null) lapsIn = K;
    while (lapsIn < K) {
      U.shift.value = L;
      renderer.compute(rebaseK);
      lapsIn++;
    }
    const camX = V * tau + EYE_X0;
    // the game's camera: low behind the lead, swinging round to its side and back, up and down, twice a lap (its
    // target the lead's way smoothed, so the lunges carry on ahead of it)
    const hero = runners[0].b;
    const tgt = new Vector3();
    for (let k = -4; k <= 4; k++) tgt.add(poseOf(hero, tau + k * 0.18));
    tgt.multiplyScalar(1 / 9);
    const heroNow = poseOf(hero, tau);
    const orbit = num("orbit", 1);
    const phi = orbit * (0.75 + 0.55 * Math.sin((TAU * tau) / T + 0.3) + 0.25 * Math.sin((TAU * 3 * tau) / T + 1.1));
    const dist = num("dist", 4.2) + 1.1 * Math.sin((TAU * 2 * tau) / T + 2.0);
    const up = num("up", 1.5) + 0.6 * Math.sin((TAU * 2 * tau) / T + 0.8);
    camera.position.set(tgt.x - Math.cos(phi) * dist, up, tgt.z + Math.sin(phi) * dist);
    camera.lookAt(new Vector3(tgt.x + 1.2, Math.max(heroNow.y, 0) * 0.45 + 0.15, tgt.z));
    camera.updateMatrixWorld();
    camRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
    camUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    eyeWorld.value.copy(camera.position);
    garden.place(camX);
    for (const pl of placed) pl.obj.position.x = pl.x + L * Math.round((camera.position.x - pl.x) / L);
    for (const pl of placed)
      if ((pl.obj as any).isLantern) {
        const lz = garden.windAt(pl.obj.position.x) + LANTERN.side;
        pl.obj.position.z = lz;
        lamp.value.set(pl.obj.position.x, 1.35, lz, num("lamp", 0.09));
      }
    farAt.value.set(Math.round(camera.position.x), 0, Math.round(camera.position.z));
    sky.position.copy(camera.position);
    for (const h of hills) h.position.set(camera.position.x, 0, camera.position.z);
    moon.position.copy(camera.position).addScaledVector(MOON, 250);
    moon.quaternion.copy(camera.quaternion);
    moon.scale.setScalar(num("moonsize", 30));
    moonHalo.position.copy(moon.position).addScaledVector(MOON, 1);
    moonHalo.quaternion.copy(camera.quaternion);
    moonHalo.scale.setScalar(num("moonsize", 30) * 2.0);
    for (const f of fallers) {
      f.leaves.forEach((lf, i) => {
        // (each falls a whole number of times a lap, drifting, turning over)
        const u = (((tau / T) * lf.n + lf.ph) % 1 + 1) % 1;
        const fall = Math.min(u / 0.8, 1);
        const y = lf.y * (1 - fall) + 0.02;
        const sway = Math.sin(TAU * (u * 3 * lf.sw + lf.ph)) * 0.5 * fall;
        const turn = Math.cos(TAU * (u * 5 * lf.sw));
        f.cards.set(i, lf.x + fall * 2.2 * lf.sw + sway, y, lf.z + Math.cos(TAU * u * 2 + i) * 0.4 * fall, 0.09 * (fall < 1 ? Math.abs(turn) * 0.8 + 0.2 : 1), 0.09);
      });
      f.cards.dirty();
    }
    garden.rocks.forEach((r, i) => {
      const x = r.x + L * Math.round((camera.position.x - r.x) / L);
      rockAt[i].value.set(x, r.h * 0.6 * 0.35 - 0.05, r.z, r.yaw);
      rockR[i].value.set(r.a * 0.95, r.h * 0.6 * 0.95, r.b * 0.95, 0);
    });
    const cl = Math.floor((camX - XB) / CS);
    const c0 = cl + K * PER_LAP;
    U.c0.value = c0;
    U.slot0.value = ((c0 % NX) + NX) % NX;
    U.base.value = cl * CS;
    U.dt.value = dt;
    U.time.value = tau;
    U.camX.value = camX;
    U.seed.value = (frame % 997) * 5003.0;

    // the bodies now, how fast, how much they throw
    let cum = 0;
    for (const [i, r] of runners.entries()) {
      const b = r.b;
      const p = poseOf(b, tau);
      const v = poseOf(b, tau + 0.004).sub(poseOf(b, tau - 0.004)).divideScalar(0.008);
      bodyAt[i].value.set(p.x, p.y, p.z, b.r);
      bodyV[i].value.set(v.x, v.y, v.z, 0);
      let n = 0;
      let wx = 0;
      let wy = 0;
      let wz = 0;
      if (Math.abs(p.y) < b.r) {
        const rho = Math.sqrt(b.r * b.r - p.y * p.y);
        const vh = Math.hypot(v.x, v.z);
        wx = Math.max(v.y, 0) * 1.0;
        wy = Math.max(-v.y, 0) * 0.9;
        wz = p.y < 0.1 * b.r ? vh * 0.45 : 0;
        const want = KE * rho * (wx + wy + wz) * dt + carry[i];
        n = Math.floor(want);
        carry[i] = want - n;
      }
      n = Math.min(n, EMIT_MAX - cum);
      cum += n;
      bodyW[i].value.set(wx, wy, wz, cum);
      // drawn: stretched as it goes up, squashed coming down, face round to where it goes and a little to us
      const st = Math.max(-0.22, Math.min(0.3, v.y * 0.1));
      r.scale.value.set(1 / Math.sqrt(1 + st), 1 + st, 1 / Math.sqrt(1 + st));
      r.centre.value.copy(p);
      const toCam = camera.position.clone().sub(p).setY(0).normalize();
      const go = new Vector3(v.x, 0, v.z);
      const fd = (go.length() > 0.1 ? go.normalize() : toCam.clone()).lerp(toCam, 0.72).normalize();
      r.faceDir.value.copy(fd);
      r.faceRight.value.set(-fd.z, 0, fd.x);
      r.body.matrix.makeScale(b.r * r.scale.value.x, b.r * r.scale.value.y, b.r * r.scale.value.z).setPosition(p);
      r.body.matrixWorldNeedsUpdate = true;
      const base = p.clone().add(new Vector3(0, b.r * 0.92 * r.scale.value.y, 0));
      const lag = tmpV.copy(v).multiplyScalar(-0.06).clampLength(0, b.r * 0.7);
      const tip = base.clone().add(new Vector3(0, b.r * 1.2, 0)).add(lag);
      const mid = base.clone().lerp(tip, 0.5).add(lag.clone().multiplyScalar(-0.3));
      const at = r.stalk.geometry.getAttribute("position") as BufferAttribute;
      [base, base.clone().lerp(mid, 0.6), mid.clone().lerp(tip, 0.5), tip].forEach((q, k) => at.setXYZ(k, q.x, q.y, q.z));
      at.needsUpdate = true;
      r.bob.position.copy(tip);
      r.bob.scale.setScalar(b.r * 0.14);
      r.halo.position.copy(tip);
      r.halo.quaternion.copy(camera.quaternion);
      r.halo.scale.setScalar(b.r * 0.75);
      bobAt[i].value.set(tip.x, tip.y, tip.z, num("glow", 0.05));
    }
    U.total.value = cum;
    U.head.value = head;
    renderer.compute(surfaceK);
    renderer.compute(clearK);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    if (cum > 0) renderer.compute(emitK);
    renderer.compute(grainsK);
    head = (head + cum) % POOL;
    frame++;
    pipeline.render();
  };
  (window as any).race = { film: { step }, camera, renderer, garden, runners, lap: T };
  let last = -1;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (film.on && !film.pending) return;
    const t = now / 1000;
    const dt = film.on ? 1 / 60 : last < 0 ? 1 / 60 : Math.min(t - last, 1 / 20);
    last = t;
    frameOnce(dt);
    if (film.on) {
      film.pending = false;
      const done = film.done;
      requestAnimationFrame(() => requestAnimationFrame(() => done?.()));
    }
  };
  requestAnimationFrame(loop);
}

main();
