// Burrow, in felt: a stop-motion short on a tabletop. A wooden tray of grit raked as a zen garden, river pebbles with
// flock moss, a clay lantern with a bulb in it, a wire maple twig with felt leaves, a painted night on a card behind;
// and needle-felted wool balls swimming through the grit, bulging it over them as they go under, ploughing it, leaping
// out of it. Shot a frame at a time: twelve a second, each held, and between frames everything has been touched by hand
// (the balls a little off where they were, their fibres stirred, the lights a hair brighter or dimmer), and the sand
// they throw is clumps of grit on wires, swapped for other clumps every frame.
//
// The grit is a height field (as in pixel.ts): a column on each 4 cm cell; a body takes room in the columns over it,
// which comes up as a bulge; steep sand slides; grains thrown where a body breaks the top carry sand off and give it
// back where they land. It is drawn whole, its grains in the shading.
//
//   ?fps=12        frames a second (each held)        ?boil=1       how much is touched between frames
//   ?focus, ?bokeh the lens                           ?film&t=12    a frame at a time from that second
//   ?sharp         no lens blur                       ?lap=20

import {
  abs,
  atan,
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
  fract,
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
  normalGeometry,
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
  transformNormalToView,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedBufferGeometry,
  LatheGeometry,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Quaternion,
  RenderPipeline,
  Scene,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
  ACESFilmicToneMapping,
  BoxGeometry,
} from "three/webgpu";
import { dof } from "three/examples/jsm/tsl/display/DepthOfFieldNode.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const QUERY = new URLSearchParams(location.search);
const num = (k: string, d: number) => (QUERY.has(k) && QUERY.get(k) !== "" ? Number(QUERY.get(k)) : d);
const TAU = Math.PI * 2;
const FPS = num("fps", 12);
const BOIL = num("boil", 1);
const T = num("lap", 20);

// ---- the tray: its sand, in cells
const TX = 10; // inside, along
const TZ = 6.4; // inside, across
const CS = 0.04;
const NX = Math.round(TX / CS);
const NZ = Math.round(TZ / CS);
const N = NX * NZ;
const X0 = -TX / 2;
const Z0 = -TZ / 2;
const BED = 0.8;
const SPREAD = num("spread", 1.7);
const SCALE = 1e5;
const POOL = 1 << 15;
const EMIT_MAX = 2048;
const WALL = 0.32; // the tray's sides stand this far over the sand

// a seeded random for building things (so the set is the same every time)
let seedB = 12345;
const rand = () => ((seedB = (seedB * 1664525 + 1013904223) >>> 0) / 4294967296);
const h1 = (a: number, b = 0) => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

// ---- the things on the sand
const ROCKS = [
  { x: -2.5, z: -2.0, r: 0.62, h: 0.42, yaw: 0.4, tone: 0 },
  { x: -1.85, z: -2.35, r: 0.34, h: 0.26, yaw: 1.2, tone: 1 },
  { x: 1.7, z: -2.45, r: 0.44, h: 0.3, yaw: 2.1, tone: 2 },
  { x: 4.15, z: 1.75, r: 0.5, h: 0.36, yaw: 0.9, tone: 1 },
  { x: 3.7, z: 2.3, r: 0.24, h: 0.17, yaw: 0.2, tone: 0 },
];
const LANTERN = { x: 3.75, z: -2.25 };
const TWIG = { x: -4.4, z: -2.75 };

// ---- the felt ones: each goes round its own closed way in the tray, mostly with its back out, now and then under
// (a bulge going over it) and now and then up and out
type Ev = { at: number; kind: "leap" | "dive"; dur: number; h: number };
type Felt = { r: number; way: (u: number) => [number, number]; turns: number; ph: number; ev: Ev[]; wool: [number, number, number] };
const ellipse = (cx: number, cz: number, ax: number, az: number, dir = 1) => (u: number): [number, number] => [cx + ax * Math.cos(dir * TAU * u), cz + az * Math.sin(dir * TAU * u)];
const eight = (cx: number, cz: number, ax: number, az: number) => (u: number): [number, number] => [cx + ax * Math.sin(TAU * u), cz + az * Math.sin(2 * TAU * u)];
const FELTS: Felt[] = [
  { r: 0.46, way: ellipse(0.1, 0.45, 3.2, 1.45), turns: 1, ph: 0.05, wool: [0.95, 0.92, 0.86], ev: [{ at: 3.2, kind: "leap", dur: 1.25, h: 1.25 }, { at: 7.5, kind: "dive", dur: 3.5, h: 0 }, { at: 14.2, kind: "leap", dur: 1.15, h: 1.0 }] },
  { r: 0.33, way: ellipse(-0.6, 0.1, 1.9, 0.9, -1), turns: 2, ph: 0.4, wool: [0.93, 0.9, 0.84], ev: [{ at: 1.0, kind: "dive", dur: 2.5, h: 0 }, { at: 6.0, kind: "leap", dur: 0.95, h: 0.8 }, { at: 16.5, kind: "leap", dur: 0.9, h: 0.7 }] },
  { r: 0.38, way: eight(1.2, 0.1, 3.3, 1.3), turns: 1, ph: 0.6, wool: [0.96, 0.9, 0.88], ev: [{ at: 4.6, kind: "dive", dur: 3.0, h: 0 }, { at: 10.6, kind: "leap", dur: 1.1, h: 1.0 }, { at: 18.6, kind: "dive", dur: 2.4, h: 0 }] },
  { r: 0.29, way: ellipse(-3.25, 1.55, 0.85, 0.75), turns: 2, ph: 0.2, wool: [0.94, 0.93, 0.9], ev: [{ at: 2.4, kind: "leap", dur: 0.85, h: 0.65 }, { at: 9.0, kind: "dive", dur: 2.6, h: 0 }, { at: 12.8, kind: "leap", dur: 0.85, h: 0.7 }] },
];
const NB = FELTS.length;
const poseOf = (b: Felt, tau: number) => {
  let u = b.ph + (b.turns * tau) / T;
  const shallow = -b.r * 0.5;
  const deep = -(b.r + 0.07);
  let y = shallow + 0.03 * Math.sin((TAU * 9 * tau) / T + b.ph * 7);
  for (const e of b.ev) {
    const D = e.kind === "leap" ? 0.1 : 0.05; // (a lunge round the way, paid back over the lap)
    u += D * (smooth(0, 1, (tau - e.at) / e.dur) - tau / T);
    for (const at of [e.at, e.at - T, e.at + T]) {
      const s = (tau - at) / e.dur;
      if (s <= 0 || s >= 1) continue;
      if (e.kind === "leap") y += (e.h - y) * 4 * s * (1 - s);
      else y += (deep - y) * smooth(0, 0.2, s) * (1 - smooth(0.8, 1, s));
    }
  }
  const [x, z] = b.way(u);
  return new Vector3(x, y, z);
};

async function main() {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;display:block";
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, num("dpr", 1.5)));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = num("exposure", 0.95);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  await renderer.init();

  const scene = new Scene();
  const camera = new PerspectiveCamera(num("fov", 30), innerWidth / innerHeight, 0.2, 80);
  {
    const pm = new PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = num("env", 0.14);
  }

  // ---- the lights of a small studio: a warm key with a soft shadow, a cool fill, a rim from behind
  const key = new DirectionalLight(0xffdcb0, num("key", 2.6));
  key.position.set(-8, 4.6, 3.5);
  key.castShadow = !QUERY.has("noshadow");
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -10;
  key.shadow.camera.right = 10;
  key.shadow.camera.top = 9;
  key.shadow.camera.bottom = -9;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 30;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 4;
  scene.add(key, key.target);
  const keyDir = uniform(key.position.clone().normalize());
  const fill = new HemisphereLight(0x8ea6dd, 0x3a2c22, num("fill", 0.32));
  scene.add(fill);
  const rim = new DirectionalLight(0xbcd0ff, num("rim", 1.1));
  rim.position.set(5, 4, -7);
  scene.add(rim);

  // ---- the raked sand at rest: straight lines across the tray, rings round each rock
  const RAKE = num("rake", 0.21);
  const DEPTH = num("rakedepth", 0.065);
  const rockU = ROCKS.map((r) => new Vector4(r.x, r.z, r.r, 0));
  const rest = (x: any, z: any) => {
    let w: any = float(0);
    let ring: any = float(0);
    for (const r of rockU) {
      const d = length(vec2(x.sub(r.x), z.sub(r.y)));
      const k = smoothstep(r.z + 1.0, r.z + 0.6, d);
      const ringH = cos(d.sub(r.z).div(RAKE).mul(TAU)).mul(0.5).add(0.5);
      ring = ring.add(ringH.mul(k));
      w = w.add(k);
    }
    const lineH = cos(z.div(RAKE).mul(TAU).add(mx_noise_float(vec2(x.mul(0.6), z.mul(0.6))).mul(0.6))).mul(0.5).add(0.5);
    const wc = clamp(w, 0, 1);
    const h = mix(lineH, ring.div(max(w, 1e-3)), wc);
    // (and the sand a touch higher towards the sides, where the rake turned)
    const edge = smoothstep(TX / 2 - 0.5, TX / 2, abs(x)).add(smoothstep(TZ / 2 - 0.5, TZ / 2, abs(z))).mul(0.03);
    return h.mul(DEPTH).sub(DEPTH * 0.5).add(edge);
  };

  // ---- the sand's sim
  const cellA = instancedArray(N, "vec4");
  const cellB = instancedArray(N, "vec4");
  const cellR = storage(cellA.value, "vec4", N).toReadOnly();
  const dep = instancedArray(N, "int").toAtomic();
  const depR = storage(dep.value, "int", N).toReadOnly();
  const U = {
    lift: uniform(num("lift", 0.7)),
    heal: uniform(num("heal", 0.08)),
    dt: uniform(1 / 60),
    head: uniform(0),
    total: uniform(0),
    seed: uniform(0),
    frame: uniform(0),
    boil: uniform(BOIL),
    init: uniform(1),
  };
  const bodyAt = FELTS.map(() => uniform(new Vector4(0, -50, 0, 0.3)));
  const bodyV = FELTS.map(() => uniform(new Vector4()));
  const bodyW = FELTS.map(() => uniform(new Vector4()));
  const xOfK = (k: any) => k.add(0.5).mul(CS).add(X0);
  const zOfJ = (j: any) => j.add(0.5).mul(CS).add(Z0);
  const cellOf = (x: any, z: any) => {
    const k = floor(x.sub(X0).div(CS));
    const j = floor(z.sub(Z0).div(CS));
    const ok = k.greaterThanEqual(0).and(k.lessThan(NX)).and(j.greaterThanEqual(0)).and(j.lessThan(NZ));
    return { idx: uint(clamp(j, 0, NZ - 1).mul(NX).add(clamp(k, 0, NX - 1))), ok };
  };
  const topAt = (buf: any, x: any, z: any) => {
    const fk = x.sub(X0).div(CS).sub(0.5);
    const fj = z.sub(Z0).div(CS).sub(0.5);
    const k = floor(fk);
    const j = floor(fj);
    const tk = fk.sub(k);
    const tj = fj.sub(j);
    const ok = k.greaterThanEqual(0).and(k.lessThan(NX - 1)).and(j.greaterThanEqual(0)).and(j.lessThan(NZ - 1));
    const kc = clamp(k, 0, NX - 2);
    const jc = clamp(j, 0, NZ - 2);
    const at = (dk: number, dj: number) => buf.element(uint(jc.add(dj).mul(NX).add(kc.add(dk)))).x;
    return { h: mix(mix(at(0, 0), at(1, 0), tk), mix(at(0, 1), at(1, 1), tk), tj), ok };
  };
  const surfaceK = Fn(() => {
    const idx = instanceIndex;
    const k = float(idx.mod(uint(NX)));
    const j = float(idx.div(uint(NX)));
    const x = xOfK(k);
    const z = zOfJ(j);
    const here = cellA.element(idx);
    const r0 = rest(x, z);
    const h = here.x.toVar();
    const oOld = here.z.toVar();
    If(U.init.greaterThan(0.5), () => {
      h.assign(r0);
      oOld.assign(0);
    });
    h.addAssign(float(depR.element(idx)).div(SCALE));
    // (left alone, the grit is put back as raked, slowly, as an animator would between shots: so the film of a lap
    // comes round to itself)
    const bare = h.sub(oOld.mul(U.lift));
    const healed = bare.add(r0.sub(bare).mul(U.heal.mul(U.dt)));
    const occ = float(0).toVar();
    const top = float(-9).toVar();
    for (let b = 0; b < NB; b++) {
      const B = bodyAt[b];
      const d = vec2(x, z).sub(B.xz);
      const R = B.w.mul(SPREAD);
      const half = sqrt(max(R.mul(R).sub(dot(d, d)), 0));
      const y0 = B.y.sub(half);
      const y1 = B.y.add(half);
      const o = clamp(min(healed, y1).sub(y0), 0, half.mul(2)).mul(1 / SPREAD ** 3);
      occ.addAssign(o);
      top.assign(select(o.greaterThan(0), max(top, y1), top));
    }
    const hn = healed.add(occ.mul(U.lift));
    const free = select(occ.greaterThan(0), max(hn.sub(top), 0), hn.add(BED));
    cellA.element(idx).assign(vec4(hn, 0, occ, free));
  })().compute(N);
  const clearK = Fn(() => {
    atomicStore(dep.element(instanceIndex), int(0));
  })().compute(N);
  const STAND = 0.62 * CS;
  const slump = (src: any, dst: any) =>
    Fn(() => {
      const idx = instanceIndex;
      const k = float(idx.mod(uint(NX)));
      const j = float(idx.div(uint(NX)));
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
        const n = src.element(uint(clamp(nj, 0, NZ - 1).mul(NX).add(clamp(nk, 0, NX - 1))));
        const d = me.x.sub(n.x);
        const out = select(d.greaterThan(STAND), min(d.sub(STAND).mul(0.2), me.w.mul(0.24)), float(0));
        const inn = select(d.negate().greaterThan(STAND), min(d.negate().sub(STAND).mul(0.2), n.w.mul(0.24)), float(0));
        net.addAssign(select(ok, inn.sub(out), float(0)));
      }
      dst.element(idx).assign(vec4(me.x.add(net), me.y, me.z, max(me.w.add(net), 0)));
    })().compute(N);
  const slumpAB = slump(cellA, cellB);
  const slumpBA = slump(cellB, cellA);

  const gX = instancedArray(POOL, "vec4");
  const gV = instancedArray(POOL, "vec4");
  const gXR = storage(gX.value, "vec4", POOL).toReadOnly();
  const GRAIN = num("grain", 0.0016);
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
  const emitK = Fn(() => {
    const t = float(instanceIndex);
    If(t.lessThan(U.total), () => {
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
      const slot = uint(U.head.add(t).mod(POOL));
      gX.element(slot).assign(vec4(p, rnd(10).mul(2).add(4)));
      gV.element(slot).assign(vec4(vel, rnd(11)));
      const c = cellOf(p.x, p.z);
      If(c.ok, () => {
        atomicAdd(dep.element(c.idx), int(-GI));
      });
    });
  })().compute(EMIT_MAX);

  // ---- the grit, drawn: its grains in the shading (each a jittered cell: a bump, a colour of its own, dark between)
  const GR = num("grain_size", 0.03);
  const grit = (p: any) => {
    const q = p.xz.div(GR);
    const c = floor(q);
    // (nearest and next nearest, kept without branches: this is read in a material, not a kernel)
    let f1: any = float(9);
    let f2: any = float(9);
    let idB: any = float(0);
    let off: any = vec2(0);
    for (let dj = -1; dj <= 1; dj++)
      for (let dk = -1; dk <= 1; dk++) {
        const cc = c.add(vec2(dk, dj));
        // (kept positive: hash() takes it as a whole number, and every negative one is 0)
        const id = cc.x.add(1000).mul(127.1).add(cc.y.add(1000).mul(311.7));
        const jit = vec2(hash(id), hash(id.add(17.3))).mul(0.8).add(0.1);
        const d = cc.add(jit).sub(q);
        const dd = length(d);
        const nearer = dd.lessThan(f1);
        f2 = select(nearer, f1, min(f2, dd));
        idB = select(nearer, id, idB);
        off = select(nearer, d, off);
        f1 = min(f1, dd);
      }
    return { f1, f2, id: idB, off };
  };
  const contact = (p: any) => {
    // (a soft darkening under and round each ball: the light the sand doesn't get from the room)
    let a: any = float(1);
    for (const B of bodyAt) {
      const d = B.xyz.sub(p);
      const dd = dot(d, d);
      a = a.mul(float(1).sub(B.w.mul(B.w).div(dd.add(B.w.mul(B.w).mul(0.6))).mul(0.55).mul(smoothstep(-0.3, 0.6, d.y.add(B.w)))));
    }
    return clamp(a, 0, 1);
  };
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
    const m = new MeshStandardNodeMaterial();
    const k = positionGeometry.x;
    const j = positionGeometry.y;
    const hAt = (dk: number, dj: number) => cellR.element(uint(clamp(j.add(dj), 0, NZ - 1).mul(NX).add(clamp(k.add(dk), 0, NX - 1)))).x;
    m.positionNode = vec3(xOfK(k), hAt(0, 0), zOfJ(j));
    const nField: any = varying(normalize(vec3(hAt(-1, 0).sub(hAt(1, 0)), CS * 2, hAt(0, -1).sub(hAt(0, 1)))));
    const gr = grit(positionWorld);
    const R = 0.45;
    const inside = clamp(gr.f1.div(R), 0, 1);
    const bulge = sqrt(max(float(1).sub(inside.mul(inside)), 0));
    const tilt = gr.off.mul(-1).normalize().mul(inside).mul(num("bump", 0.55));
    const n = normalize(normalize(nField).add(vec3(tilt.x, 0, tilt.y).mul(bulge.mul(0.5).add(0.5))));
    m.normalNode = transformNormalToView(n);
    const crevice = smoothstep(0.0, 0.22, gr.f2.sub(gr.f1));
    const v = hash(gr.id.add(3.1));
    const tone = select(v.lessThan(0.07), vec3(0.32, 0.3, 0.29), select(v.greaterThan(0.93), vec3(1.0, 0.97, 0.92), mix(vec3(0.74, 0.69, 0.6), vec3(0.86, 0.82, 0.74), hash(gr.id.add(8.7)))));
    m.colorNode = tone.mul(crevice.mul(0.45).add(0.55)).mul(contact(positionWorld));
    m.roughnessNode = float(0.92);
    m.aoNode = crevice.mul(0.5).add(0.5);
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    scene.add(mesh);
  }

  // ---- the tray, the table
  const woodMat = (base: [number, number, number], along: "x" | "z") => {
    const m = new MeshStandardNodeMaterial();
    const p = positionWorld;
    const a = along === "x" ? p.x : p.z;
    const b = along === "x" ? p.z : p.x;
    const ring = fract(mx_noise_float(vec3(a.mul(0.25), b.mul(3), p.y.mul(3))).mul(4).add(p.y.mul(6)).add(b.mul(2)));
    const streak = mx_noise_float(vec3(a.mul(0.6), b.mul(28), p.y.mul(28))).mul(0.5).add(0.5);
    const c = vec3(...base).mul(mix(0.78, 1.08, smoothstep(0.2, 0.8, ring))).mul(streak.mul(0.25).add(0.85));
    m.colorNode = c;
    m.roughnessNode = float(0.62);
    return m;
  };
  {
    const TH = 0.28;
    const Hh = BED + WALL;
    const yC = WALL - Hh / 2;
    const mk = (w: number, d: number, x: number, z: number, along: "x" | "z") => {
      const mesh = new Mesh(new BoxGeometry(w, Hh, d), woodMat([0.56, 0.38, 0.22], along));
      mesh.position.set(x, yC, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    };
    mk(TX + 2 * TH, TH, 0, -TZ / 2 - TH / 2, "x");
    mk(TX + 2 * TH, TH, 0, TZ / 2 + TH / 2, "x");
    mk(TH, Hh, -TX / 2 - TH / 2, 0, "z");
    mk(TH, Hh, TX / 2 + TH / 2, 0, "z");
    // the table: a painted board with a cloth runner under the tray
    const table = new Mesh(new PlaneGeometry(40, 17), (() => {
      const m = new MeshStandardNodeMaterial();
      const p = positionWorld;
      const fib = mx_noise_float(vec3(p.x.mul(18), p.z.mul(2), 0)).mul(0.5).add(0.5);
      const fib2 = mx_noise_float(vec3(p.x.mul(2), p.z.mul(18), 4)).mul(0.5).add(0.5);
      const cloth = abs(p.z).lessThan(TZ / 2 + 1.4);
      const c = select(cloth, vec3(0.52, 0.47, 0.42).mul(fib.mul(fib2).mul(0.35).add(0.8)), vec3(0.3, 0.2, 0.14).mul(mx_noise_float(vec3(p.x.mul(0.3), p.z.mul(9), 2)).mul(0.2).add(0.9)));
      m.colorNode = c;
      m.roughnessNode = select(cloth, float(0.95), float(0.5));
      return m;
    })());
    table.rotation.x = -Math.PI / 2;
    table.position.set(0, -BED - 0.001, -1.5);
    table.receiveShadow = true;
    scene.add(table);
    const edge = new Mesh(new BoxGeometry(40, 0.5, 0.2), new MeshStandardNodeMaterial({ color: 0x2a1c12, roughness: 0.6 }));
    edge.position.set(0, -BED - 0.25, -10);
    scene.add(edge);
    const floor0 = new Mesh(new PlaneGeometry(80, 60), new MeshStandardNodeMaterial({ color: 0x0b0b0d, roughness: 1 }));
    floor0.rotation.x = -Math.PI / 2;
    floor0.position.y = -7;
    scene.add(floor0);
  }

  // ---- the painted night behind, on a card: brush strokes, a paper moon, dabs of stars
  {
    const c = document.createElement("canvas");
    c.width = 2048;
    c.height = 1024;
    const g = c.getContext("2d")!;
    const grd = g.createLinearGradient(0, 0, 0, 1024);
    grd.addColorStop(0, "#0e1b33");
    grd.addColorStop(0.6, "#22466a");
    grd.addColorStop(1, "#5c7f95");
    g.fillStyle = grd;
    g.fillRect(0, 0, 2048, 1024);
    seedB = 99;
    for (let k = 0; k < 900; k++) {
      const y = rand() * 1024;
      const x = rand() * 2048;
      const l = 60 + rand() * 220;
      g.strokeStyle = `rgba(${rand() < 0.5 ? "20,40,80" : "70,110,150"},${0.05 + rand() * 0.08})`;
      g.lineWidth = 6 + rand() * 18;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + l * 0.3, y - 10 + rand() * 20, x + l * 0.7, y - 10 + rand() * 20, x + l, y + rand() * 10 - 5);
      g.stroke();
    }
    for (let k = 0; k < 220; k++) {
      g.fillStyle = `rgba(255,240,210,${0.4 + rand() * 0.6})`;
      const r = 1.5 + rand() * 3.5;
      g.beginPath();
      g.arc(rand() * 2048, rand() * 620, r, 0, TAU);
      g.fill();
    }
    // clouds, dabbed
    for (let k = 0; k < 7; k++) {
      const cx = rand() * 2048;
      const cy = 380 + rand() * 300;
      for (let n = 0; n < 40; n++) {
        g.fillStyle = `rgba(${140 + rand() * 40},${160 + rand() * 40},${185 + rand() * 30},${0.08 + rand() * 0.1})`;
        g.beginPath();
        g.ellipse(cx + (rand() - 0.5) * 360, cy + (rand() - 0.5) * 60, 30 + rand() * 60, 12 + rand() * 20, 0, 0, TAU);
        g.fill();
      }
    }
    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    const m = new MeshBasicNodeMaterial({ map: tex });
    const card = new Mesh(new PlaneGeometry(36, 18), m);
    card.position.set(0, 5, -16);
    scene.add(card);
    // the paper moon, on a wire in front of the card
    const mc = document.createElement("canvas");
    mc.width = mc.height = 256;
    const mg = mc.getContext("2d")!;
    mg.fillStyle = "#f3e3bd";
    mg.beginPath();
    mg.arc(128, 128, 120, 0, TAU);
    mg.fill();
    for (let k = 0; k < 14; k++) {
      mg.fillStyle = `rgba(190,170,140,${0.15 + rand() * 0.2})`;
      mg.beginPath();
      mg.arc(60 + rand() * 140, 60 + rand() * 140, 10 + rand() * 30, 0, TAU);
      mg.fill();
    }
    const mt = new CanvasTexture(mc);
    mt.colorSpace = SRGBColorSpace;
    const moon = new Mesh(new PlaneGeometry(3.2, 3.2), Object.assign(new MeshBasicNodeMaterial({ map: mt, transparent: true }), {}));
    moon.position.set(3.8, 2.6, -14.5);
    scene.add(moon);
    // a light stand at the side of the set
    const stand = new Group();
    const pole = new Mesh(new CylinderGeometry(0.06, 0.06, 9, 8), new MeshStandardNodeMaterial({ color: 0x111111, roughness: 0.5 }));
    pole.position.y = 3.6;
    const box = new Mesh(new BoxGeometry(2.4, 1.8, 0.6), new MeshStandardNodeMaterial({ color: 0x151515, roughness: 0.8 }));
    box.position.set(0.6, 8.2, 0);
    box.rotation.set(0.3, 0.6, 0.2);
    stand.add(pole, box);
    stand.position.set(-13, -BED, -9);
    scene.add(stand);
  }

  // ---- shells of fibres over a shape: for felt and for flock moss
  const shells = (geo: BufferGeometry, n: number, len: number, mat: (k: any, fib: any) => MeshStandardNodeMaterial | MeshPhysicalNodeMaterial, freq: number, salt: number, boilU: any) => {
    const g = new InstancedBufferGeometry();
    g.index = geo.index;
    g.setAttribute("position", geo.getAttribute("position"));
    g.setAttribute("normal", geo.getAttribute("normal"));
    g.instanceCount = n;
    const k: any = float(instanceIndex).add(1).div(n);
    const p = positionGeometry.add(normalGeometry.mul(k.mul(len)));
    // (fibres: a noise pulled long one way and then another, so it reads as tangled strands, not dots)
    const q = positionGeometry.mul(freq).add(boilU);
    const f1 = mx_noise_float(vec3(q.x.mul(0.35), q.y, q.z.mul(1.4)).add(salt));
    const f2 = mx_noise_float(vec3(q.x.mul(1.3), q.y.mul(0.3), q.z).add(salt + 5.5));
    const fib = max(f1, f2).mul(0.5).add(0.5);
    const m = mat(k, fib);
    m.positionNode = p;
    m.opacityNode = select(fib.greaterThan(k.mul(0.42).add(0.42)), float(1), float(0));
    m.alphaTest = 0.5;
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    // (not shadowed: a shadow map over fuzz shells breaks into facets)
    mesh.receiveShadow = false;
    return mesh;
  };
  // (IcosahedronGeometry's detail is linear, and it comes unindexed: merged, so the normals are smooth)
  const lumpy = (detail: number, amp: number, s: number, smoothN = true) => {
    const g0 = new IcosahedronGeometry(1, detail);
    g0.deleteAttribute("normal");
    g0.deleteAttribute("uv");
    const g = smoothN ? mergeVertices(g0) : g0;
    const p = g.getAttribute("position") as BufferAttribute;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      const n = Math.sin(v.x * 3.1 + s) * Math.sin(v.y * 2.7 + s * 2) * Math.sin(v.z * 3.3 + s * 3) + 0.5 * Math.sin(v.x * 6.3 + v.z * 5.1 + s);
      v.multiplyScalar(1 + amp * n);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  };

  // ---- rocks (river pebbles) and moss (flock pads)
  for (const [i, r] of ROCKS.entries()) {
    const g = lumpy(14, 0.08, i * 2.3 + 1);
    const m = new MeshStandardNodeMaterial();
    const p = positionWorld;
    const base = [
      [0.42, 0.4, 0.38],
      [0.33, 0.31, 0.3],
      [0.5, 0.46, 0.41],
    ][r.tone] as [number, number, number];
    const speck = mx_noise_float(p.mul(22)).mul(0.5).add(0.5);
    const vein = smoothstep(0.02, 0.0, abs(mx_noise_float(p.mul(2.2).add(i))));
    m.colorNode = vec3(...base).mul(speck.mul(0.3).add(0.82)).add(vec3(0.25).mul(vein));
    m.roughnessNode = mix(float(0.42), float(0.7), speck);
    const mesh = new Mesh(g, m);
    mesh.scale.set(r.r, r.h, r.r * 0.8);
    mesh.rotation.y = r.yaw;
    mesh.position.set(r.x, r.h * 0.35, r.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    // flock moss round its foot (not round every one)
    if (i === 1 || i === 4) continue;
    const pad = lumpy(10, 0.18, i * 5.1);
    const padM = () => {
      const pm = new MeshStandardNodeMaterial();
      pm.colorNode = mix(vec3(0.06, 0.1, 0.03), vec3(0.2, 0.3, 0.08), mx_noise_float(positionWorld.mul(9)).mul(0.5).add(0.5));
      pm.roughnessNode = float(1);
      return pm;
    };
    const holder = new Group();
    const base0 = new Mesh(pad, padM());
    base0.receiveShadow = true;
    base0.castShadow = true;
    holder.add(base0);
    holder.add(
      shells(pad, 8, 0.12, (k) => {
        const pm = new MeshStandardNodeMaterial();
        pm.colorNode = mix(vec3(0.05, 0.09, 0.03), vec3(0.26, 0.38, 0.1), k).mul(mx_noise_float(positionGeometry.mul(4).add(i)).mul(0.3).add(0.85));
        pm.roughnessNode = float(1);
        return pm;
      }, 34, i, vec3(0)),
    );
    holder.scale.set(r.r * 1.9, 0.07, r.r * 1.5);
    holder.rotation.y = r.yaw + 0.5;
    holder.position.set(r.x - r.r * 0.3, 0.0, r.z + r.r * 0.35);
    scene.add(holder);
  }

  // ---- the clay lantern, a bulb inside
  let lanternLight: PointLight;
  {
    const clay = () => {
      const m = new MeshStandardNodeMaterial();
      const p = positionWorld;
      // (thumbed: dents a finger wide)
      const thumb = mx_noise_float(p.mul(9)).mul(0.5).add(0.5);
      m.colorNode = vec3(0.56, 0.52, 0.47).mul(thumb.mul(0.22).add(0.84));
      m.roughnessNode = float(0.85);
      return m;
    };
    const L = new Group();
    const lathe = (pts: [number, number][], seg = 7) => {
      const g = new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), seg);
      const p = g.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (1 + (h1(i, 3) - 0.5) * 0.04), p.getY(i), p.getZ(i) * (1 + (h1(i, 4) - 0.5) * 0.04));
      g.computeVertexNormals();
      const m = new Mesh(g, clay());
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };
    L.add(lathe([[0, 0], [0.42, 0], [0.44, 0.12], [0.3, 0.16], [0.22, 0.2], [0.16, 0.26], [0.15, 0.85], [0.3, 0.9], [0.34, 1.0], [0, 1.0]], 8));
    // the firebox: four posts round a window
    const box = new Group();
    for (let q = 0; q < 4; q++) {
      const post = new Mesh(new BoxGeometry(0.09, 0.36, 0.09), clay());
      const a = (q / 4) * TAU + Math.PI / 4;
      post.position.set(Math.cos(a) * 0.22, 1.18, Math.sin(a) * 0.22);
      post.castShadow = true;
      box.add(post);
    }
    const glow = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicNodeMaterial({ color: 0xffb060 }));
    (glow.material as any).colorNode = vec3(3.2, 1.9, 0.75);
    glow.position.y = 1.18;
    box.add(glow);
    L.add(box);
    L.add(lathe([[0, 1.34], [0.62, 1.36], [0.56, 1.44], [0.32, 1.56], [0.12, 1.66], [0.1, 1.76], [0.14, 1.82], [0.08, 1.9], [0, 1.92]], 6));
    const s = 0.75;
    L.scale.setScalar(s);
    L.position.set(LANTERN.x, -0.02, LANTERN.z);
    L.rotation.y = 0.3;
    scene.add(L);
    lanternLight = new PointLight(0xffa955, num("lamp", 4), 5, 1.4);
    lanternLight.position.set(LANTERN.x, 1.18 * s, LANTERN.z);
    scene.add(lanternLight);
  }

  // ---- the maple twig: a bent wire, felt leaves on it, a few fallen
  {
    const wire = new MeshStandardNodeMaterial({ color: 0x3b2618, roughness: 0.6 });
    const twig = new Group();
    const branch = (pts: Vector3[], r: number) => {
      const t = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts), 24, r, 6, false), wire);
      t.castShadow = true;
      twig.add(t);
    };
    const trunk = [new Vector3(0, -0.3, 0), new Vector3(0.1, 1.2, 0.1), new Vector3(0.5, 2.6, 0.3), new Vector3(1.6, 3.5, 0.6), new Vector3(3.2, 3.9, 0.9)];
    branch(trunk, 0.06);
    const side1 = [new Vector3(0.5, 2.6, 0.3), new Vector3(1.0, 2.7, 1.2), new Vector3(1.9, 2.5, 1.8)];
    const side2 = [new Vector3(1.6, 3.5, 0.6), new Vector3(2.2, 3.1, 0.2), new Vector3(2.9, 2.85, -0.2)];
    branch(side1, 0.035);
    branch(side2, 0.035);
    const leafShape = new Shape();
    const lobes = 5;
    for (let q = 0; q <= lobes * 2; q++) {
      const a = Math.PI / 2 + (q / (lobes * 2)) * TAU;
      const rr = q % 2 === 0 ? 1 : 0.42;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr * 0.95;
      if (q === 0) leafShape.moveTo(x, y);
      else leafShape.lineTo(x, y);
    }
    const leafG = new ExtrudeGeometry(leafShape, { depth: 0.06, bevelEnabled: false });
    const COLS = [
      [0.78, 0.2, 0.08],
      [0.88, 0.38, 0.1],
      [0.92, 0.55, 0.16],
      [0.62, 0.14, 0.08],
    ];
    const leafM = COLS.map((c) => {
      const m = new MeshStandardNodeMaterial({ side: DoubleSide });
      m.colorNode = vec3(c[0], c[1], c[2]).mul(mx_noise_float(positionWorld.mul(30)).mul(0.25).add(0.88));
      m.roughnessNode = float(1);
      return m;
    });
    seedB = 7;
    const along = [trunk, side1, side2];
    for (let q = 0; q < 26; q++) {
      const cv = new CatmullRomCurve3(along[q % 3]);
      const p = cv.getPoint(0.35 + rand() * 0.65);
      const leaf = new Mesh(leafG, leafM[q % 4]);
      leaf.scale.setScalar(0.24 + rand() * 0.1);
      leaf.position.copy(p).add(new Vector3((rand() - 0.5) * 0.3, (rand() - 0.6) * 0.25, (rand() - 0.5) * 0.3));
      leaf.rotation.set(rand() * 1.5 - 0.3, rand() * TAU, rand() * 0.8);
      leaf.castShadow = true;
      twig.add(leaf);
    }
    twig.position.set(TWIG.x, 0, TWIG.z);
    twig.scale.setScalar(0.62);
    twig.rotation.y = -0.5;
    scene.add(twig);
    for (let q = 0; q < 6; q++) {
      const leaf = new Mesh(leafG, leafM[q % 4]);
      leaf.scale.setScalar(0.16);
      leaf.rotation.set(-Math.PI / 2 + (rand() - 0.5) * 0.3, 0, rand() * TAU);
      leaf.position.set(TWIG.x + 0.6 + rand() * 1.6, 0.03, TWIG.z + 0.5 + rand() * 0.9);
      leaf.receiveShadow = true;
      scene.add(leaf);
    }
  }

  // ---- the felt ones
  const BALL = lumpy(20, 0.035, 0);
  const SHELL = lumpy(14, 0.035, 0);
  type Puppet = { b: Felt; root: Group; squash: Group; unsquash: Group; body: Group; aerial: Group; boilU: any; centreU: any; strays: LineSegments; strayBase: Float32Array; led: PointLight };
  const puppets: Puppet[] = FELTS.map((b, i) => {
    const root = new Group();
    const squash = new Group();
    const unsquash = new Group();
    const body = new Group();
    root.add(squash);
    squash.add(unsquash);
    unsquash.add(body);
    scene.add(root);
    const boilU = uniform(new Vector3());
    const centreU = uniform(new Vector3());
    const wool = new Vector3(...b.wool);
    const woolMat = (k: any) => {
      const m = new MeshPhysicalNodeMaterial();
      const p = positionGeometry;
      const tint = mx_noise_float(p.mul(5).add(i * 3)).mul(0.5).add(0.5);
      m.colorNode = vec3(wool.x, wool.y, wool.z).mul(tint.mul(0.08).add(0.92)).mul(mix(float(0.62), float(1), k));
      m.roughnessNode = float(1);
      m.sheen = 1;
      m.sheenRoughness = 0.5;
      (m as any).sheenColor.set(0xfff4e6);
      return m;
    };
    const core = new Mesh(BALL, woolMat(float(0.55)));
    core.castShadow = true;
    core.receiveShadow = true;
    body.add(core);
    body.add(shells(SHELL, 12, 0.14, (k) => woolMat(k), 26, i * 11, boilU));
    // stray fibres: short curls standing off it, a few long
    const NF = 260;
    const base = new Float32Array(NF * 4 * 3);
    seedB = 31 + i * 101;
    for (let f = 0; f < NF; f++) {
      const n = new Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
      const t = new Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).cross(n).normalize();
      const len = 0.05 + Math.pow(rand(), 4) * 0.2;
      let p = n.clone().multiplyScalar(1.02);
      const dirv = n.clone().multiplyScalar(0.6).add(t).normalize();
      for (let s = 0; s < 2; s++) {
        const q = p.clone().add(dirv.clone().multiplyScalar(len / 2));
        dirv.add(new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.9)).normalize();
        base.set([p.x, p.y, p.z, q.x, q.y, q.z], (f * 4 + s * 2) * 3);
        p = q;
      }
    }
    const sg = new BufferGeometry();
    sg.setAttribute("position", new Float32BufferAttribute(base.slice(), 3));
    const sm = new LineBasicNodeMaterial();
    // (lit as the wool is: bright on the lamp's side, dim on the other)
    const lum = dot(normalize(positionWorld.sub(centreU)), keyDir).mul(0.5).add(0.5);
    sm.colorNode = vec3(wool.x, wool.y, wool.z).mul(mix(float(0.18), float(1.0), lum.mul(lum)));
    const strays = new LineSegments(sg, sm);
    strays.frustumCulled = false;
    body.add(strays);
    // the face: bead eyes, felt cheeks, a stitched mouth
    const bead = new MeshPhysicalNodeMaterial({ color: 0x050505, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
    for (const s of [-1, 1]) {
      const e = new Mesh(new SphereGeometry(0.11, 16, 12), bead);
      e.position.set(0.9, 0.24, s * 0.32).normalize().multiplyScalar(1.1);
      body.add(e);
      const cheek = new Mesh(new SphereGeometry(0.13, 14, 10), new MeshStandardNodeMaterial({ color: 0xe8848a, roughness: 1 }));
      cheek.scale.set(0.35, 0.75, 1);
      cheek.position.set(0.72, -0.08, s * 0.62).normalize().multiplyScalar(1.1);
      cheek.lookAt(cheek.position.clone().multiplyScalar(2));
      cheek.rotateY(Math.PI / 2);
      body.add(cheek);
    }
    const mouth = new Mesh(new TorusGeometry(0.1, 0.022, 6, 14, Math.PI), new MeshStandardNodeMaterial({ color: 0x3a1d18, roughness: 0.9 }));
    mouth.position.set(1.0, 0.02, 0).normalize().multiplyScalar(1.12);
    mouth.rotation.set(0, Math.PI / 2, Math.PI);
    body.add(mouth);
    // the aerial: a bent wire, a felt bead at the end with a light in it
    const aerial = new Group();
    aerial.position.set(-0.2, 0.96, 0);
    const curve = new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(-0.05, 0.35, 0), new Vector3(-0.22, 0.7, 0), new Vector3(-0.45, 0.9, 0)]);
    const wire = new Mesh(new TubeGeometry(curve, 16, 0.018, 5, false), new MeshStandardNodeMaterial({ color: 0x8a8a8a, metalness: 0.8, roughness: 0.35 }));
    wire.castShadow = true;
    aerial.add(wire);
    const bobM = new MeshStandardNodeMaterial();
    bobM.colorNode = vec3(1.0, 0.62, 0.28);
    bobM.emissiveNode = vec3(2.4, 1.3, 0.45).mul(mx_noise_float(positionGeometry.mul(20)).mul(0.2).add(0.8));
    bobM.roughnessNode = float(1);
    const bob = new Mesh(new SphereGeometry(0.13, 16, 12), bobM);
    bob.position.set(-0.45, 0.9, 0);
    aerial.add(bob);
    body.add(aerial);
    const led = new PointLight(0xffa04a, num("led", 0.6), 2.4, 1.6);
    scene.add(led);
    return { b, root, squash, unsquash, body, aerial, boilU, centreU, strays, strayBase: base, led };
  });

  // ---- the thrown sand: clumps of grit (a clump for so many grains), on wires when high, a new clump every frame
  const NCL = 900;
  const STRIDE = Math.floor(POOL / NCL);
  const FR = uniform(0); // the held frame, for the swaps
  const lumpG = lumpy(2, 0.32, 4, false);
  const clumpAt = (i: any) => gXR.element(uint(i).mul(STRIDE));
  {
    const g = new InstancedBufferGeometry();
    g.index = lumpG.index;
    g.setAttribute("position", lumpG.getAttribute("position"));
    g.setAttribute("normal", lumpG.getAttribute("normal"));
    g.instanceCount = NCL;
    const m = new MeshStandardNodeMaterial();
    const id = float(instanceIndex);
    const X = clumpAt(instanceIndex);
    const sw = hash(id.add(FR.mul(7.31)));
    const a1 = sw.mul(TAU);
    const a2 = hash(id.add(FR.mul(3.17)).add(9)).mul(TAU);
    const rot = (v: any) => {
      const c1 = cos(a1);
      const s1 = sin(a1);
      const c2 = cos(a2);
      const s2 = sin(a2);
      const y1 = vec3(v.x.mul(c1).sub(v.z.mul(s1)), v.y, v.x.mul(s1).add(v.z.mul(c1)));
      return vec3(y1.x, y1.y.mul(c2).sub(y1.z.mul(s2)), y1.y.mul(s2).add(y1.z.mul(c2)));
    };
    const size = hash(id.add(1.7)).mul(0.035).add(0.025).mul(sw.mul(0.5).add(0.75));
    const alive = X.w.greaterThan(0);
    m.positionNode = select(alive, rot(positionGeometry.mul(vec3(1, 0.75, 1)).mul(size)).add(X.xyz), vec3(0, -50, 0));
    m.normalNode = transformNormalToView(rot(normalGeometry));
    m.colorNode = mix(vec3(0.72, 0.64, 0.5), vec3(0.9, 0.84, 0.72), hash(id.add(FR)));
    m.roughnessNode = float(0.95);
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    scene.add(mesh);
    // the wires: from the sand up to some of the clumps in the air
    const wg = new InstancedBufferGeometry();
    const cyl = new CylinderGeometry(0.006, 0.006, 1, 4, 1, true);
    cyl.translate(0, 0.5, 0);
    wg.index = cyl.index;
    wg.setAttribute("position", cyl.getAttribute("position"));
    wg.setAttribute("normal", cyl.getAttribute("normal"));
    wg.instanceCount = NCL;
    const wm = new MeshStandardNodeMaterial();
    const ground = topAt(cellR, X.x, X.z).h;
    const tall = X.y.sub(ground);
    const wired = alive.and(hash(id.add(0.37)).lessThan(num("wires", 0.12))).and(tall.greaterThan(0.06));
    wm.positionNode = select(wired, vec3(positionGeometry.x.add(X.x), positionGeometry.y.mul(tall).add(ground), positionGeometry.z.add(X.z)), vec3(0, -50, 0));
    wm.colorNode = vec3(0.32, 0.33, 0.35);
    wm.roughnessNode = float(0.3);
    wm.metalnessNode = float(0.8);
    const wmesh = new Mesh(wg, wm);
    wmesh.frustumCulled = false;
    scene.add(wmesh);
  }

  // ---- the lens, the stock
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: num("samples", 4) });
  const hdr = scenePass.getTextureNode("output");
  const focus = uniform(10);
  const focal = uniform(num("focal", 2.2));
  const bokeh = uniform(QUERY.has("sharp") ? 0 : num("bokeh", 2.2));
  const lens: any = dof(hdr, scenePass.getViewZNode(), focus, focal, bokeh);
  const flick = uniform(1);
  const px = screenUV.mul(vec2(innerWidth, innerHeight));
  const grainN = hash(floor(px.x).add(floor(px.y).mul(4099)).add(FR.mul(7919))).sub(0.5).mul(num("grainfilm", 0.035));
  const vig = float(1).sub(pow(length(screenUV.sub(0.5).mul(vec2(1.1, 1.3))), 2.4).mul(0.85));
  const graded = lens.rgb.mul(flick).mul(vig).mul(vec3(1.02, 1.0, 0.96)).add(grainN);
  pipeline.outputNode = vec4(graded, 1);

  // ---- each frame: the clock goes on, but the world is moved only on the frames shot (FPS a second), and between
  // those it is held; on each shot, everything a hand touched is a little off
  const film = { on: QUERY.has("film"), pending: false, done: null as null | (() => void) };
  const step = () =>
    new Promise<void>((done) => {
      film.pending = true;
      film.done = done;
    });
  let clock = 0;
  let simClock = 0;
  let shot = -1;
  let head = 0;
  let substep = 0;
  const carry = new Array(NB).fill(0);
  const KE = num("throw", 15000);
  const SUB = 1 / 60;
  const lastPose = FELTS.map(() => new Vector3());
  const lapFrames = Math.round(T * FPS);
  const simOnce = (tau: number) => {
    let cum = 0;
    for (let i = 0; i < NB; i++) {
      const b = FELTS[i];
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
        wx = Math.max(v.y, 0);
        wy = Math.max(-v.y, 0) * 0.9;
        wz = p.y < 0.1 * b.r ? vh * 0.3 : 0;
        const want = KE * rho * (wx + wy + wz) * SUB + carry[i];
        n = Math.floor(want);
        carry[i] = want - n;
      }
      n = Math.min(n, EMIT_MAX - cum);
      cum += n;
      bodyW[i].value.set(wx, wy, wz, cum);
    }
    U.total.value = cum;
    U.head.value = head;
    U.seed.value = (substep % Math.round(T * 60)) * 5003.0;
    U.dt.value = SUB;
    renderer.compute(surfaceK);
    U.init.value = 0;
    renderer.compute(clearK);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    if (cum > 0) renderer.compute(emitK);
    renderer.compute(grainsK);
    head = (head + cum) % POOL;
    substep++;
  };
  const up = new Vector3(0, 1, 0);
  const qa = new Quaternion();
  const pose = (tau: number, f: number) => {
    const j = (a: number, s = 1) => (h1(f % lapFrames, a) - 0.5) * 2 * s * BOIL;
    // the camera on its rig: a slow move round the tray over the lap, nudged a hair each frame
    const az = 0.22 * Math.sin((TAU * tau) / T + 0.5);
    const el = 0.3 + 0.05 * Math.sin((TAU * 2 * tau) / T);
    const dist = num("dist", 7.4) + 0.8 * Math.sin((TAU * tau) / T + 2.0);
    const hero = poseOf(FELTS[0], tau);
    const look = new Vector3(hero.x * 0.5, 0.15, hero.z * 0.35 - 0.1);
    camera.position.set(look.x + Math.sin(az) * dist * Math.cos(el), look.y + Math.sin(el) * dist, look.z + Math.cos(az) * dist * Math.cos(el));
    camera.position.add(new Vector3(j(1, 0.006), j(2, 0.006), j(3, 0.006)));
    camera.lookAt(look);
    camera.updateMatrixWorld();
    // focus pulled to the hero
    focus.value = camera.position.distanceTo(hero) * Math.cos(0) ;
    // the lights: the bulbs not quite the same each frame
    flick.value = 1 + j(4, 0.022);
    key.intensity = num("key", 2.6) * (1 + j(5, 0.015));
    lanternLight.intensity = num("lamp", 4) * (1 + j(6, 0.08));
    FR.value = f % lapFrames;
    for (const [i, P] of puppets.entries()) {
      const b = P.b;
      const p = poseOf(b, tau);
      const v = poseOf(b, tau + 0.02).sub(poseOf(b, tau - 0.02)).divideScalar(0.04);
      const sp = v.length();
      // plasticine: long along the way it goes when fast, short and wide as it comes down into the sand
      const along = sp > 0.01 ? v.clone().divideScalar(sp) : up.clone();
      const into = p.y < 0.2 && v.y < -1 ? 1 : 0;
      const s = 1 + Math.min(0.32, Math.max(0, sp - 1.4) * 0.07) - into * 0.15;
      qa.setFromUnitVectors(up, along);
      P.squash.quaternion.copy(qa);
      P.squash.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      P.unsquash.quaternion.copy(qa).invert();
      P.root.position.copy(p).add(new Vector3(j(10 + i, 0.012), j(20 + i, 0.008), j(30 + i, 0.012)));
      // the face: round to where it goes, and a little to us
      const toCam = camera.position.clone().sub(p).setY(0).normalize();
      const head2 = new Vector3(v.x, 0, v.z);
      if (head2.lengthSq() < 1e-6) head2.set(1, 0, 0);
      head2.normalize().multiplyScalar(0.65).add(toCam.multiplyScalar(0.35)).normalize();
      const yaw = Math.atan2(-head2.z, head2.x);
      P.body.rotation.set(j(40 + i, 0.04), yaw + j(50 + i, 0.05), j(60 + i, 0.04) - Math.max(-0.3, Math.min(0.3, v.y * 0.08)));
      P.body.scale.setScalar(b.r * (1 + j(70 + i, 0.015)));
      // the aerial lags behind and is bent a little differently each frame
      P.aerial.rotation.set(j(80 + i, 0.12), 0, Math.max(-0.5, Math.min(0.6, sp * 0.08)) + j(90 + i, 0.1));
      // the fibres stirred
      P.boilU.value.set(j(100 + i, 0.18), j(110 + i, 0.18), j(120 + i, 0.18));
      const at = P.strays.geometry.getAttribute("position") as BufferAttribute;
      const arr = at.array as Float32Array;
      for (let q = 0; q < arr.length; q += 6) {
        const fq = q / 6;
        const w = BOIL * 0.025;
        for (let c = 0; c < 3; c++) {
          arr[q + c] = P.strayBase[q + c];
          arr[q + 3 + c] = P.strayBase[q + 3 + c] + (h1(fq * 3 + c, (f % lapFrames) + 1) - 0.5) * w * (fq % 2 ? 2 : 1);
        }
      }
      at.needsUpdate = true;
      lastPose[i].copy(p);
      P.centreU.value.copy(P.root.position);
      const tip = new Vector3(-0.45, 0.9, 0);
      P.aerial.updateMatrixWorld(true);
      P.led.position.copy(P.aerial.localToWorld(tip));
    }
  };
  const frameOnce = (dt: number) => {
    clock += dt;
    // shoot a frame when its time comes: the sim is brought up to that moment in sixtieths, then all is posed
    const f = Math.floor(clock * FPS + 1e-6);
    if (f === shot) return false;
    shot = f;
    const tShot = f / FPS;
    while (simClock + SUB <= tShot + 1e-9) {
      simClock += SUB;
      const K = Math.floor(simClock / T);
      simOnce(simClock - K * T);
    }
    const K = Math.floor(tShot / T);
    pose(tShot - K * T, f);
    pipeline.render();
    return true;
  };
  // (start a few laps in, so what is on the sand has come round to itself)
  const t0 = num("t", 0) + num("warm", 2) * T;
  while (simClock + SUB <= t0) {
    simClock += SUB;
    simOnce(simClock % T);
  }
  clock = t0;
  (window as any).race = { film: { step }, camera, renderer, lap: T, puppets };
  let last = -1;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (film.on && !film.pending) return;
    const t = now / 1000;
    const dt = film.on ? 1 / 60 : last < 0 ? 1 / 60 : Math.min(t - last, 1 / 10);
    last = t;
    const drew = frameOnce(dt);
    if (film.on) {
      if (!drew) pipeline.render();
      film.pending = false;
      const done = film.done;
      requestAnimationFrame(() => requestAnimationFrame(() => done?.()));
    }
  };
  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    shot = -1;
  });
  requestAnimationFrame(loop);
}

main();
