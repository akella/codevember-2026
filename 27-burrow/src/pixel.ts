// Burrow in pixels: an old game's night in a raked garden. The creatures swim under the sand and the sand shows it: a
// bulge goes along over each one, sliding off itself as sand does, so a ridge and a furrow are left behind; they come
// up, plough along with their faces out, leap and dive, and what they throw falls back as heaps where it lands. The
// picture is drawn small (about 240 lines), in five greys with an ordered dither, and blown up square.
//
// The sand is a height field, not a pile of grains: a column of sand on each 5 cm cell. A body under the top takes up
// room in the columns over it (the part of it inside the sand), and that room is added to the top as it comes and
// taken away as it goes; between, the sand slides wherever it is steeper than it can stand. Grains are thrown only
// where a body breaks the top, and each takes its sand from where it left and gives it back where it falls (whole
// numbers on the cells, so the sums do not depend on the order). Each lap the eye has moved on one garden; the cells
// are kept by their place in the world, so the film of a lap repeats.
//
//   ?pix=3       screen pixels a picture pixel (default: about 240 lines)
//   ?raw         the picture before the palette
//   ?lift=0.7    how much of the room a body takes comes up to the top
//   ?film&t=12   a frame at a time from that second (tools/film.mjs)

import {
  abs,
  atan,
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
  BoxGeometry,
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
const FOV = num("fov", 34);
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
  const MOON_UV = { x: num("moonx", 0.74), y: num("moony", 0.15) };
  const key = uniform(new Vector3(0, 0.1, -1));
  const moonDir = uniform(new Vector3(0, 0.1, -1));
  const keyFromMoon = () => {
    camera.position.set(0, EYE_Y, EYE_Z);
    camera.lookAt(camera.position.clone().add(look));
    camera.updateMatrixWorld();
    const p = new Vector3(MOON_UV.x * 2 - 1, 1 - MOON_UV.y * 2, 0.5).unproject(camera);
    const d = p.sub(camera.position).normalize();
    moonDir.value.copy(d);
    key.value.set(d.x, 0, d.z).normalize().setY(num("moonhigh", 0.5)).normalize();
  };
  keyFromMoon();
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
  for (const m of garden.meshes) if (!((m.geometry as any) instanceof BoxGeometry)) scene.add(m);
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

  // ---- light on the sand and on what is on it
  const glowAt = (p: any, n: any) => {
    let g: any = float(0);
    for (const b of bobAt) {
      const d = b.xyz.sub(p);
      const d2 = dot(d, d);
      g = g.add(b.w.div(d2.add(0.12)).mul(max(dot(n, normalize(d)), 0).mul(0.7).add(0.3)));
    }
    return vec3(1.0, 0.78, 0.42).mul(g);
  };
  // the moon's shadows, worked out for each point: of the bodies (balls) and the rocks (ellipsoids, about)
  const rockAt = garden.rocks.map(() => uniform(new Vector4(0, -50, 0, 0)));
  const rockR = garden.rocks.map(() => uniform(new Vector4(1, 1, 1, 0)));
  const shadowAt = (p: any) => {
    let s: any = float(1);
    for (const b of bodyAt) {
      const d = b.xyz.sub(p);
      const t = dot(d, key);
      const miss = length(d.sub(key.mul(t)));
      s = s.mul(select(t.greaterThan(0.02), smoothstep(b.w.mul(0.6), b.w.mul(1.15), miss), float(1)));
    }
    rockAt.forEach((ra, i) => {
      const rr = rockR[i];
      const c = cos(ra.w);
      const sn = sin(ra.w);
      const rot = (v: any) => vec3(v.x.mul(c).sub(v.z.mul(sn)), v.y, v.x.mul(sn).add(v.z.mul(c)));
      const qv = rot(p.sub(ra.xyz)).div(rr.xyz);
      const dq = rot(key).div(rr.xyz);
      const t = max(dot(qv.negate(), dq).div(dot(dq, dq)), 0);
      const miss = length(qv.add(dq.mul(t)));
      s = s.mul(select(t.greaterThan(0), smoothstep(0.8, 1.08, miss), float(1)));
    });
    return s;
  };
  const sandLit = (p: any, n: any, open: any) => {
    const lam = max(dot(n, key), 0).mul(shadowAt(p));
    const amb = skyLight.mul(n.y.mul(0.35).add(0.65)).mul(open);
    const far = smoothstep(25, 140, length(p.sub(cameraPosition)));
    const c = vec3(0.7, 0.72, 0.86).mul(moonLight.mul(lam).add(amb)).add(glowAt(p, n).mul(0.8));
    return mix(c, vec3(0.06, 0.12, 0.2), far.mul(0.75));
  };

  // the sand kept: a vertex on every cell, its top from the field
  {
    const pos = new Float32Array(N * 3);
    for (let j = 0; j < NZ; j++) for (let k = 0; k < NX; k++) pos.set([k, j, 0], (j * NX + k) * 3);
    const index = new Uint32Array((NX - 1) * (NZ - 1) * 6);
    let q = 0;
    for (let j = 0; j < NZ - 1; j++)
      for (let k = 0; k < NX - 1; k++) {
        const a = j * NX + k;
        index.set([a, a + NX, a + 1, a + 1, a + NX, a + NX + 1], q);
        q += 6;
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(new BufferAttribute(index, 1));
    const m = new MeshBasicNodeMaterial();
    const k = positionGeometry.x;
    const j = positionGeometry.y;
    const hAt = (dk: number, dj: number) => cellR.element(uint(clamp(j.add(dj), 0, NZ - 1).mul(NX).add(slotOfK(clamp(k.add(dk), 0, NX - 1))))).x;
    m.positionNode = vec3(xOfK(k), hAt(0, 0), zOfJ(j));
    const n = normalize(vec3(hAt(-1, 0).sub(hAt(1, 0)), CS * 2, hAt(0, -1).sub(hAt(0, 1))));
    const G = Math.round(garden.u.spacing.value / CS / 2);
    const nBroad = normalize(vec3(hAt(-G, 0).sub(hAt(G, 0)), CS * 2 * G, hAt(0, -G).sub(hAt(0, G))));
    const wp = vec3(xOfK(k), hAt(0, 0), zOfJ(j));
    const dist = length(wp.sub(cameraPosition));
    const vN: any = varying(normalize(mix(n, nBroad, smoothstep(num("finefrom", 13), num("fineto", 22), dist))));
    m.colorNode = sandLit(positionWorld, normalize(vN), float(1));
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  // beyond it, the garden as raked, out to the hills
  {
    const g = new PlaneGeometry(420, 320, 1, 1);
    g.rotateX(-Math.PI / 2);
    g.translate(0, -0.005, -150);
    const m = new MeshBasicNodeMaterial();
    const p = positionWorld;
    const inKept = p.x.greaterThan(U.base.add(CS)).and(p.x.lessThan(U.base.add((NX - 1) * CS))).and(p.z.greaterThan(Z0 + CS)).and(p.z.lessThan(Z0 + (NZ - 1) * CS));
    const e = 0.03;
    const fade = float(1).sub(smoothstep(14, 24, length(p.sub(cameraPosition)))).mul(0.6);
    const h0 = rest(p.x, p.z);
    const n = normalize(vec3(h0.sub(rest(p.x.add(e), p.z)).mul(fade), e, h0.sub(rest(p.x, p.z.add(e))).mul(fade)));
    m.colorNode = sandLit(p, n, float(1));
    m.opacityNode = select(inKept, float(0), float(1));
    m.alphaTest = 0.5;
    const far = new Mesh(g, m);
    far.frustumCulled = false;
    scene.add(far);
    (window as any).__far = far;
  }

  // ---- the burrowers, drawn: round, fuzzy at the edge, a face to us, a stalk with a light on it
  const camRight = uniform(new Vector3(1, 0, 0));
  const camUp = uniform(new Vector3(0, 1, 0));
  const ball = new IcosahedronGeometry(1, 4);
  const runners = BURROWERS.map((b, i) => {
    const centre = uniform(new Vector3());
    const facing = uniform(0.3);
    const m = new MeshBasicNodeMaterial();
    const N0 = normalWorld;
    const Vw = normalize(cameraPosition.sub(positionWorld));
    const rim = float(1).sub(max(dot(N0, Vw), 0));
    const fuzz = mx_noise_float(N0.mul(7).add(i * 3.7)).mul(0.5).add(0.5);
    m.opacityNode = select(rim.greaterThan(fuzz.mul(0.22).add(0.74)), float(0), float(1));
    m.alphaTest = 0.5;
    const lam = dot(N0, key).mul(0.5).add(0.5);
    const lit = moonLight.mul(lam.mul(0.3)).add(vec3(0.72, 0.78, 1.0).mul(max(dot(N0, Vw), 0).mul(0.5).add(0.5))).add(moonLight.mul(pow(rim, 2.5).mul(0.6))).add(glowAt(positionWorld, N0).mul(0.5));
    // the face, on the side to us, a little round to where it goes
    const rel = positionWorld.sub(centre).div(b.r);
    const q = vec2(dot(rel, camRight), dot(rel, camUp));
    const fc = vec2(facing.mul(0.22), 0.02);
    const eyeL = length(q.sub(fc.add(vec2(-0.3, 0.1))));
    const eyeR = length(q.sub(fc.add(vec2(0.3, 0.1))));
    const eyes = min(eyeL, eyeR).lessThan(0.15);
    const mq = q.sub(fc.add(vec2(0, 0.12)));
    const mouth = abs(length(mq).sub(0.24)).lessThan(0.07).and(mq.y.lessThan(-0.12)).and(abs(mq.x).lessThan(0.16));
    const blush = min(length(q.sub(fc.add(vec2(-0.52, -0.12)))), length(q.sub(fc.add(vec2(0.52, -0.12))))).lessThan(0.16);
    const front = dot(N0, Vw).greaterThan(0.35);
    let col: any = vec3(0.95, 0.93, 0.9).mul(lit);
    col = select(front.and(blush), col.mul(vec3(1.0, 0.55, 0.6)), col);
    col = select(front.and(eyes.or(mouth)), vec3(0.015, 0.02, 0.045), col);
    m.colorNode = col;
    const body = new Mesh(ball, m);
    body.matrixAutoUpdate = false;
    scene.add(body);
    // stalk and light
    const stalkG = new BufferGeometry();
    stalkG.setAttribute("position", new Float32BufferAttribute(new Float32Array(4 * 3), 3));
    const stalk = new Line(stalkG, Object.assign(new LineBasicNodeMaterial(), { colorNode: vec3(0.75, 0.75, 0.8) }));
    stalk.frustumCulled = false;
    scene.add(stalk);
    const bob = new Mesh(new IcosahedronGeometry(1, 2), Object.assign(new MeshBasicNodeMaterial(), { colorNode: vec3(4, 3.3, 1.9) }));
    scene.add(bob);
    const haloM = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    {
      const uvq = positionGeometry.xy;
      haloM.colorNode = vec3(1, 0.78, 0.4).mul(pow(max(float(1).sub(length(uvq)), 0), 2).mul(0.55));
      haloM.opacityNode = float(1);
      (haloM as any).blending = 2; // additive
    }
    const halo = new Mesh(new PlaneGeometry(2, 2), haloM);
    scene.add(halo);
    return { b, body, centre, facing, stalk, bob, halo, carry: 0, tip: new Vector3() };
  });

  // ---- grains drawn as single pixels, bright against the moon
  {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(new Float32Array(POOL * 3), 3));
    const m = new PointsNodeMaterial();
    const X = gXR.element(vertexIndex);
    m.positionNode = select(X.w.greaterThan(0), X.xyz, vec3(0, -500, 0));
    const toCam = normalize(cameraPosition.sub(X.xyz));
    const back = pow(max(dot(toCam.negate(), key), 0), 6);
    const tint = gVR.element(vertexIndex).w;
    m.colorNode = vec3(0.55, 0.42, 0.26).add(moonLight.mul(back.mul(0.9).add(0.2))).mul(tint.mul(0.5).add(0.7));
    const pts = new Points(g, m);
    pts.frustumCulled = false;
    scene.add(pts);
  }

  // ---- the sky, by direction (the eye turns now): the moon, stars a pixel each, bands of cloud, hills going by slowly
  const res = uniform(new Vector3(W, H, 0));
  const pixA = uniform(1);
  {
    const ndc = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2)));
    const vv: any = cameraProjectionMatrixInverse.mul(vec4(ndc, 1, 1));
    const vd: any = normalize(cameraWorldMatrix.mul(vec4(vv.xyz.div(vv.w), 0)).xyz);
    const el: any = vd.y;
    const az: any = atan(vd.x, vd.z.negate());
    const md: any = moonDir;
    const right: any = normalize(cross(md, vec3(0, 1, 0)));
    const upv: any = cross(right, md);
    const MR = num("moonsize", 0.062);
    const dm: any = vec2(dot(vd, right), dot(vd, upv)).div(Math.sin(MR));
    const rq = length(dm);
    const nz = sqrt(max(float(1).sub(rq.mul(rq)), 0));
    const sp = vec3(dm.x, dm.y, nz);
    const seas = smoothstep(0.05, 0.35, mx_noise_float(sp.mul(1.7).add(vec3(2.3, 0.1, 1.2))).add(mx_noise_float(sp.mul(4)).mul(0.3)));
    const moonA = mix(float(1.1), float(0.62), seas).add(mx_noise_float(sp.mul(12)).mul(0.1)).mul(nz.pow(0.3).mul(0.3).add(0.7));
    const disc = rq.lessThan(1).and(dot(vd, md).greaterThan(0));
    const out = max(rq.sub(1), 0);
    const halo = exp(out.mul(-2.2)).mul(0.07).add(exp(out.mul(-0.5)).mul(0.035));
    const cell = floor(vec2(az, el).div(pixA));
    const h1 = hash(cell.x.add(cell.y.mul(4099)).add(2e5));
    const tw = sin(U.time.mul(hash(cell.x.mul(7).add(cell.y)).mul(3).add(1)).add(h1.mul(60))).mul(0.35).add(0.65);
    const star = select(h1.greaterThan(0.993).and(el.greaterThan(0.03)), hash(cell.x.mul(3).add(cell.y.mul(17))).mul(0.5).add(0.45).mul(tw), float(0));
    let big: any = float(0);
    const BIG = [
      [-0.42, 0.21],
      [-0.2, 0.15],
      [0.02, 0.24],
      [0.33, 0.12],
      [0.12, 0.17],
      [-0.55, 0.13],
      [0.5, 0.2],
    ];
    BIG.forEach(([bx, by], i) => {
      const d = floor(vec2(az.sub(bx), el.sub(by)).div(pixA).add(0.5));
      const arm = abs(d.x).add(abs(d.y));
      const crossed = select(d.x.equal(0).or(d.y.equal(0)), smoothstep(3.5, 0.5, arm), float(0));
      big = max(big, crossed.mul(sin(U.time.mul(0.7 + i * 0.23).add(i)).mul(0.25).add(0.85)));
    });
    const cl = mx_noise_float(vec2(az.mul(5).add(U.time.mul(0.003)), el.mul(38)).add(vec2(0, 3.1)));
    const cl2 = mx_noise_float(vec2(az.mul(18).add(U.time.mul(0.005)), el.mul(110)));
    const band = smoothstep(0.035, 0.07, el).mul(smoothstep(0.26, 0.14, el));
    const cloud = smoothstep(0.22, 0.48, cl.add(cl2.mul(0.35))).mul(band);
    const nearMoon = exp(length(vd.sub(md)).mul(-5));
    const ridge = (shift: number, height: number, k: number, sd: number) => {
      const a2 = az.add(U.camX.mul(shift));
      return mx_noise_float(vec2(a2.mul(k), sd)).mul(0.5).add(0.55).mul(height).add(mx_noise_float(vec2(a2.mul(k * 4), sd + 7)).mul(height * 0.2));
    };
    const hillFar = el.lessThan(ridge(0.0006, 0.04, 9, 1.3));
    const hillNear = el.lessThan(ridge(0.0016, 0.022, 16, 5.1));
    let c: any = mix(vec3(0.05, 0.13, 0.17), vec3(0.008, 0.02, 0.04), smoothstep(0.0, 0.3, el));
    c = c.add(vec3(1, 0.9, 0.7).mul(halo));
    c = mix(c, mix(vec3(0.14, 0.2, 0.28), vec3(0.38, 0.4, 0.42), nearMoon), cloud);
    c = c.add(vec3(1, 0.92, 0.75).mul(star.add(big)));
    c = select(disc, vec3(1.0, 0.92, 0.72).mul(moonA), c);
    c = select(hillFar, vec3(0.035, 0.08, 0.11), c);
    c = select(hillNear, vec3(0.02, 0.05, 0.075), c);
    scene.backgroundNode = c;
  }

  // ---- the old game: a small palette (or five greys), an ordered dither, square pixels; a branch over the corner
  const MONO = QUERY.get("palette") === "mono";
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const scenePass = pass(scene, camera, { samples: num("samples", 4) });
  const rgb = scenePass.getTextureNode("output").rgb;
  const px = floor(screenUV.mul(res.xy));
  const bit = (v: any, l: number) => floor(v.div(2 ** l)).mod(2);
  let bay: any = float(0);
  for (let l = 0; l < 2; l++) {
    const xi = bit(px.x, l);
    const yi = bit(px.y, l);
    bay = bay.add(abs(xi.sub(yi)).mul(2).add(yi).mul(4 ** (1 - l)));
  }
  bay = bay.add(0.5).div(16);
  const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const PAL: number[][] = MONO
    ? [
        [0.03, 0.03, 0.035],
        [0.17, 0.17, 0.18],
        [0.38, 0.38, 0.38],
        [0.66, 0.65, 0.63],
        [0.95, 0.94, 0.9],
      ]
    : [
        // night: navy to teal; the blue-grey of clouds; lavender sand; the moon's cream, gold, amber; moss; stone;
        // maple; pink; white, black
        "#05080d", "#0b1622", "#13243a", "#1b3346", "#25485a", "#34606f",
        "#4a6478", "#6a7f96",
        "#4b5778", "#5d6b8f", "#7d88aa", "#9da6c4", "#bec3db", "#dcdcea",
        "#f1e6c8", "#e6c98e", "#d4a45a", "#a87440",
        "#1f3524", "#3a5a2e", "#5f7f3a", "#8ea04f",
        "#2b313c", "#474f5c", "#6c7480", "#979ca4",
        "#7a2e22", "#b84a2c", "#e07a3e", "#f0a861",
        "#e2848f", "#fbf7ec",
      ].map(hex);
  let out: any;
  let rawOut: any;
  if (MONO) {
    const lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    const tone = pow(float(1).sub(exp(lum.mul(num("exposure", 1.5)).negate())), 1 / num("gamma", 1.25));
    const q = clamp(floor(tone.mul(PAL.length - 1).add(bay)), 0, PAL.length - 1);
    out = vec3(...(PAL[0] as [number, number, number]));
    for (let i = 1; i < PAL.length; i++) out = select(q.greaterThanEqual(i), vec3(...(PAL[i] as [number, number, number])), out);
    rawOut = vec3(tone);
  } else {
    // (each pixel to the nearest of the palette, after a nudge from the dither: flat where it can be, dithered between
    // two near colours where it must)
    const toned = vec3(1).sub(exp(rgb.mul(num("exposure", 1.4)).negate()));
    const srgb = pow(toned, vec3(1 / 2.2));
    const c = srgb.add(bay.sub(0.5).mul(num("dither", 0.085)));
    let best: any = float(9);
    out = vec3(0);
    for (const pc of PAL) {
      const d = c.sub(vec3(pc[0], pc[1], pc[2]));
      const e = dot(d.mul(d), vec3(0.3, 0.5, 0.2));
      out = select(e.lessThan(best), vec3(pc[0], pc[1], pc[2]), out);
      best = min(best, e);
    }
    rawOut = srgb;
  }
  // the overlay (branch, leaves), drawn in the palette's own colours
  const ov = document.createElement("canvas");
  const og = ov.getContext("2d")!;
  const ovTex = new CanvasTexture(ov);
  ovTex.magFilter = NearestFilter;
  ovTex.minFilter = NearestFilter;
  ovTex.generateMipmaps = false;
  ovTex.colorSpace = NoColorSpace;
  const ovS: any = texture(ovTex, vec2(screenUV.x, screenUV.y.oneMinus()));
  out = mix(out, ovS.rgb, ovS.a);
  pipeline.outputNode = QUERY.has("raw") ? vec4(rawOut, 1) : vec4(out, 1);

  const css = (c: number[]) => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
  const INK = MONO
    ? { bark: css(PAL[1]), barkLit: css(PAL[2]), leaf: [css(PAL[3]), css(PAL[4])], leafDark: css(PAL[2]), heart: css(PAL[2]) }
    : { bark: "#24161a", barkLit: "#4a2e2a", leaf: ["#b84a2c", "#e07a3e", "#f0a861", "#7a2e22"], leafDark: "#7a2e22", heart: "#f0a861" };
  let branch: HTMLCanvasElement | null = null;
  const drawBranch = () => {
    const c = document.createElement("canvas");
    c.width = W + 40;
    c.height = H;
    const g = c.getContext("2d")!;
    let sd = 7;
    const rand = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
    const S = H / 240;
    const tufts: [number, number, number][] = [];
    const limb = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
      let px0 = x;
      let py0 = y;
      const steps = Math.max(2, Math.round(len));
      for (let k = 0; k < steps; k++) {
        a += (rand() - 0.5) * 0.25;
        px0 += Math.cos(a);
        py0 += Math.sin(a);
        const ww = Math.max(1, w * (1 - (k / steps) * 0.5));
        g.fillStyle = INK.bark;
        g.fillRect(Math.round(px0 - ww / 2), Math.round(py0 - ww / 2), Math.ceil(ww), Math.ceil(ww));
        g.fillStyle = INK.barkLit;
        g.fillRect(Math.round(px0 - ww / 2), Math.round(py0 - ww / 2), Math.ceil(ww), 1);
        if (depth > 0 && k > 3 && rand() < 0.07) limb(px0, py0, a + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.6), len * (0.35 + rand() * 0.3), ww * 0.6, depth - 1);
        if (depth < 2 && rand() < (MONO ? 0.16 : 0.32)) tufts.push([px0 + (rand() - 0.5) * 8 * S, py0 + (rand() - 0.3) * 7 * S, rand()]);
      }
      tufts.push([px0, py0, rand()]);
    };
    limb(-4, 2 * S, 0.42, 120 * S, 6 * S, 3);
    limb(-4, 28 * S, 0.12, 60 * S, 4 * S, 2);
    for (const [bx, by, r] of tufts) {
      const x = Math.round(bx);
      const y = Math.round(by);
      if (MONO) {
        const big = r > 0.45 ? 2 : 1;
        g.fillStyle = INK.leaf[0];
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) g.fillRect(x + dx * big - (big - 1), y + dy * big - (big - 1), big, big);
        g.fillStyle = INK.leaf[1];
        for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0]]) g.fillRect(x + dx * big - (big - 1), y + dy * big - (big - 1), 1, 1);
        g.fillStyle = INK.heart;
        g.fillRect(x, y, 1, 1);
      } else {
        // a maple leaf: five points, a darker underside, a light edge on top
        const col = INK.leaf[Math.floor(r * 3.999)];
        const sc = r > 0.5 ? 2 : 1;
        const pts = [[0, -2], [-2, -1], [2, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [-1, 0], [1, 0], [0, 1], [-2, 0], [2, 0]];
        g.fillStyle = INK.leafDark;
        for (const [dx, dy] of pts) g.fillRect(x + dx * sc, y + dy * sc + 1, sc, sc);
        g.fillStyle = col;
        for (const [dx, dy] of pts) g.fillRect(x + dx * sc, y + dy * sc, sc, sc);
        g.fillStyle = INK.heart;
        g.fillRect(x, y - 2 * sc, sc, 1);
      }
    }
    return c;
  };
  const PETALS = Array.from({ length: 16 }, (_, i) => ({ x0: (i * 0.37) % 1, y0: (i * 0.61) % 1, cx: 1 + (i % 3), cy: 2 + (i % 4), sw: 0.5 + (i % 5) * 0.3 }));
  const view = { yaw: 0, lift: 0 };
  const drawOverlay = (tau: number) => {
    if (!branch) branch = drawBranch();
    og.clearRect(0, 0, W, H);
    // (the branch is near: it slides against the turning garden behind it)
    og.drawImage(branch, Math.round(-20 - view.yaw * 120), Math.round(view.lift * 4));
    for (const [i, p] of PETALS.entries()) {
      const u = tau / T;
      const x = ((((p.x0 + p.cx * u * 0.5) % 1) + 1) % 1) * (W * 0.7) + Math.sin(TAU * (u * 8 * p.sw + i * 0.3)) * 4 - view.yaw * 60;
      const y = ((((p.y0 + p.cy * u) % 1) + 1) % 1) * H;
      og.fillStyle = MONO ? css(PAL[i % 3 === 0 ? 4 : 3]) : INK.leaf[i % 4];
      og.fillRect(Math.round(x), Math.round(y), i % 2 ? 2 : 1, MONO ? 1 : 2);
    }
    ovTex.needsUpdate = true;
  };
  const resize = () => {
    W = Math.ceil(innerWidth / PIX);
    H = Math.ceil(innerHeight / PIX);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    ov.width = W;
    ov.height = H;
    branch = null;
    res.value.set(W, H, 0);
    pixA.value = (FOV * Math.PI) / 180 / H;
  };
  keyFromMoon();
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
    // the eye swings round the garden's way and up and down over a lap: the garden turns in perspective, the moon
    // goes over with it, the near branch slides against it
    const sway = num("sway", 1);
    view.yaw = sway * num("yaw", 0.17) * Math.sin((TAU * 2 * tau) / T + 0.4);
    view.lift = sway * 0.9 * Math.sin((TAU * 2 * tau) / T + 1.9);
    const dolly = sway * 1.8 * Math.sin((TAU * tau) / T + 0.7);
    const arm = new Vector3(0, EYE_Y + view.lift, EYE_Z + dolly).applyAxisAngle(new Vector3(0, 1, 0), view.yaw);
    camera.position.set(camX, 0, 0).add(arm);
    camera.lookAt(camera.position.clone().add(look.clone().applyAxisAngle(new Vector3(0, 1, 0), view.yaw)));
    camera.updateMatrixWorld();
    camRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
    camUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    eyeWorld.value.copy(camera.position);
    garden.place(camX);
    garden.rocks.forEach((r, i) => {
      const x = r.x + L * Math.round((camX - r.x) / L);
      rockAt[i].value.set(x, r.h * 0.42, r.z, r.yaw);
      rockR[i].value.set(r.a * 0.9, r.h * 0.5, r.b * 0.9, 0);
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
      // drawn
      r.centre.value.copy(p);
      r.facing.value = Math.max(-1, Math.min(1, v.x / 2));
      r.body.matrix.makeScale(b.r, b.r, b.r).setPosition(p);
      r.body.matrixWorldNeedsUpdate = true;
      const base = p.clone().add(new Vector3(0, b.r * 0.92, 0));
      const lag = tmpV.copy(v).multiplyScalar(-0.05).clampLength(0, b.r * 0.6);
      const tip = base.clone().add(new Vector3(0, b.r * 1.3, 0)).add(lag);
      const mid = base.clone().lerp(tip, 0.5).add(lag.clone().multiplyScalar(-0.3));
      const at = r.stalk.geometry.getAttribute("position") as BufferAttribute;
      [base, base.clone().lerp(mid, 0.6), mid.clone().lerp(tip, 0.5), tip].forEach((q, k) => at.setXYZ(k, q.x, q.y, q.z));
      at.needsUpdate = true;
      const br = b.r * 0.16;
      r.bob.position.copy(tip);
      r.bob.scale.setScalar(br);
      r.halo.position.copy(tip);
      r.halo.quaternion.copy(camera.quaternion);
      r.halo.scale.setScalar(b.r * 1.1);
      bobAt[i].value.set(tip.x, tip.y, tip.z, num("glow", 0.06));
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
    drawOverlay(tau);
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
