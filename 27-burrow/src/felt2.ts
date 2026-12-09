// Burrow, in felt, with grains: the stop-motion tray of felt.ts, its grit made of grains you can see. The sand under is
// still a height field (a column on each 4 cm cell, bodies taking room in it), but what is seen on top is a carpet of
// real grains, each lying where it was put until the sand under it moves or a body comes, then falling, rolling, being
// shoved, and coming to rest again: a mound over a digger is grains running off it, not a skin being stretched. A
// grain left away from its place is covered over where it lies and comes up again where it was, so the raking heals.
// The grit thrown is grains too, bouncing and coming to rest and covered over in their turn.
//
// A pond lies in a hollow of the tray: a wave sim on a grid, the water drawn with what is behind it bent through it,
// tinted by its depth, a mirror of the set on it; the key light gathered by its ripples into caustics on the sand.
// The hero tunnels towards it (its light glowing through the thin sand over it), bursts out into the water, swims across,
// climbs out dripping, picks up grit on its wet wool, and shakes it all off, the wet grit darkening the sand.
//
// A lap repeats exactly: the state of the lap's start is kept, and over the last second and a half everything is
// steered home to it (grains far from where they were go under and come up there).
//
//   ?fps=12 ?boil=1 ?lap=20 ?film&t=12 ?sharp     as felt.ts
//   ?glow=2.5 ?glowdepth=0.12                       the hero's light through the sand
//   ?caustic=0.35 ?wavec=1.3 ?wavedamp=0.7         the pond          ?refl=0  no mirror on the water
//   ?gsp=0.032 ?layers=2                           the carpet of grains (spacing, layers)

import {
  abs,
  atan,
  atomicAdd,
  atomicStore,
  cameraPosition,
  clamp,
  cos,
  cross,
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
  normalView,
  pass,
  positionGeometry,
  positionWorld,
  pow,
  reflector,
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
  viewportSafeUV,
  viewportSharedTexture,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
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

// ---- the pond: a hollow in the grit with water in it
const POND = { x: -0.6, z: 1.25, ax: 1.6, az: 0.95 };
const YW = num("water", -0.14); // the water's level (the raked sand is at 0)
const PD = 0.5; // how deep the hollow is
const BANK0 = -0.8; // (the bank runs from here, inside the rim, to BANK1 outside it: gentler than the sand will stand)
const BANK1 = 0.5;
// (roughly the distance from the pond's rim: the ellipse's value over its gradient; < 0 inside)
const pondD = (x: number, z: number) => {
  const u = (x - POND.x) / POND.ax;
  const v = (z - POND.z) / POND.az;
  const e = Math.hypot(u, v);
  const g = Math.hypot(u / POND.ax, v / POND.az) / Math.max(e, 1e-4);
  return Math.max((e - 1) / Math.max(g, 1e-4), -2);
};
const basin = (x: number, z: number) => -PD * (1 - smooth(BANK0, BANK1, pondD(x, z)));
// the top of what is at (x, z): the sand, or the water over it
const pondDT = (x: any, z: any) => {
  const u = x.sub(POND.x).div(POND.ax);
  const v = z.sub(POND.z).div(POND.az);
  const e = length(vec2(u, v));
  const g = length(vec2(u.div(POND.ax), v.div(POND.az))).div(max(e, 1e-4));
  return max(e.sub(1).div(max(g, 1e-4)), -2);
};
const inPondT = (x: any, z: any) => pondDT(x, z).lessThan(BANK1 - 0.05);
const topOf = (x: number, z: number) => Math.max(basin(x, z), basin(x, z) < YW ? YW : -9);

// ---- the things on the sand
const ROCKS = [
  { x: -2.6, z: -1.9, r: 0.62, h: 0.42, yaw: 0.4, tone: 0 },
  { x: -1.95, z: -2.3, r: 0.34, h: 0.26, yaw: 1.2, tone: 1 },
  { x: 1.5, z: -2.45, r: 0.44, h: 0.3, yaw: 2.1, tone: 2 },
  { x: 4.3, z: 1.0, r: 0.45, h: 0.33, yaw: 0.9, tone: 1 },
  { x: 4.0, z: 2.5, r: 0.22, h: 0.16, yaw: 0.2, tone: 0 },
  { x: -1.95, z: 1.95, r: 0.26, h: 0.2, yaw: 2.6, tone: 2 }, // at the water's edge
];
const LANTERN = { x: 3.75, z: -2.25 };
const TWIG = { x: -4.4, z: -2.75 };

// ---- the felt ones. The three others go round their own closed ways as in felt.ts; the hero is keyed by hand, through
// the lap of its story: ploughing, a leap, a tunnel to the pond, out into the water, across, out, the shake, home
type Ev = { at: number; kind: "leap" | "dive"; dur: number; h: number };
type Mode = "sh" | "dp" | "pk" | "fl" | "st";
type Key = { t: number; x: number; z: number; m: Mode; arc?: number };
type Felt = { r: number; way: (u: number) => [number, number]; turns: number; ph: number; ev: Ev[]; wool: [number, number, number]; keys?: Key[] };
const ellipse = (cx: number, cz: number, ax: number, az: number, dir = 1) => (u: number): [number, number] => [cx + ax * Math.cos(dir * TAU * u), cz + az * Math.sin(dir * TAU * u)];
const LS = T / 20; // (the story is timed for a 20 s lap)
const HERO_KEYS: Key[] = (
  [
    { t: 0.0, x: 3.15, z: -0.35, m: "sh" },
    { t: 1.4, x: 2.25, z: -0.45, m: "sh" },
    { t: 2.7, x: 1.3, z: -0.6, m: "sh" },
    { t: 3.6, x: 0.55, z: -0.75, m: "sh", arc: 1.0 },
    { t: 4.7, x: -0.75, z: -0.9, m: "dp" },
    { t: 5.9, x: -1.8, z: -0.55, m: "dp" },
    { t: 7.0, x: -2.4, z: 0.3, m: "dp" },
    { t: 7.8, x: -2.3, z: 0.95, m: "dp" },
    { t: 8.35, x: -1.9, z: 1.12, m: "pk" },
    { t: 8.9, x: -1.45, z: 1.22, m: "fl" },
    { t: 10.2, x: -0.6, z: 1.5, m: "fl" },
    { t: 11.5, x: 0.35, z: 1.35, m: "fl" },
    { t: 12.2, x: 1.0, z: 1.05, m: "st" },
    { t: 12.75, x: 1.5, z: 0.85, m: "st" },
    { t: 13.2, x: 1.85, z: 0.68, m: "st" },
    { t: 14.3, x: 1.85, z: 0.68, m: "st" },
    { t: 15.0, x: 2.55, z: 0.5, m: "st" },
    { t: 15.9, x: 3.25, z: 0.45, m: "sh" },
    { t: 17.2, x: 3.95, z: 0.15, m: "sh" },
    { t: 18.6, x: 3.9, z: -0.3, m: "sh" },
  ] as Key[]
).map((k) => ({ ...k, t: k.t * LS }));
const FELTS: Felt[] = [
  { r: 0.46, way: ellipse(0, 0, 1, 1), turns: 1, ph: 0.05, wool: [0.95, 0.92, 0.86], ev: [], keys: HERO_KEYS },
  { r: 0.33, way: ellipse(2.55, -1.65, 0.85, 0.38, -1), turns: 2, ph: 0.4, wool: [0.93, 0.9, 0.84], ev: [{ at: 1.0, kind: "dive", dur: 2.5, h: 0 }, { at: 6.0, kind: "leap", dur: 0.95, h: 0.8 }, { at: 16.5, kind: "leap", dur: 0.9, h: 0.7 }] },
  { r: 0.38, way: ellipse(2.7, 1.95, 0.9, 0.4), turns: 1, ph: 0.6, wool: [0.96, 0.9, 0.88], ev: [{ at: 4.6, kind: "dive", dur: 3.0, h: 0 }, { at: 10.6, kind: "leap", dur: 1.1, h: 1.0 }, { at: 18.6, kind: "dive", dur: 2.4, h: 0 }] },
  { r: 0.29, way: ellipse(-3.85, 0.4, 0.6, 0.95), turns: 2, ph: 0.2, wool: [0.94, 0.93, 0.9], ev: [{ at: 2.4, kind: "leap", dur: 0.85, h: 0.65 }, { at: 9.0, kind: "dive", dur: 2.6, h: 0 }, { at: 12.8, kind: "leap", dur: 0.85, h: 0.7 }] },
];
const NB = FELTS.length;
const keyY = (k: Key, r: number) => (k.m === "sh" ? -0.5 * r : k.m === "dp" ? -0.9 * r : k.m === "pk" ? YW + 1.0 * r : k.m === "fl" ? YW + 0.25 * r : basin(k.x, k.z) + 0.8 * r);
const keyed = (b: Felt, tau: number) => {
  const K = b.keys!;
  const n = K.length;
  let i = n - 1;
  for (let q = 0; q < n; q++) if (K[q].t <= tau) i = q;
  const k0 = K[i];
  const k1 = K[(i + 1) % n];
  const t0 = k0.t;
  const t1 = i + 1 < n ? k1.t : T + K[0].t;
  const dt = t1 - t0;
  const s = (tau - t0) / dt;
  // (tangents from the neighbours, by time; none where it stops, so it stops)
  const tan = (q: number) => {
    const k = K[(q + n) % n];
    if (k.m === "st") return [0, 0];
    const a = K[(q - 1 + n) % n];
    const c = K[(q + 1) % n];
    let ta = a.t;
    let tc = c.t;
    if (q - 1 < 0) ta -= T;
    if (q + 1 >= n) tc += T;
    return [(c.x - a.x) / (tc - ta), (c.z - a.z) / (tc - ta)];
  };
  const m0 = tan(i);
  const m1 = tan(i + 1);
  const h00 = 2 * s ** 3 - 3 * s * s + 1;
  const h10 = s ** 3 - 2 * s * s + s;
  const h01 = -2 * s ** 3 + 3 * s * s;
  const h11 = s ** 3 - s * s;
  const x = h00 * k0.x + h10 * dt * m0[0] + h01 * k1.x + h11 * dt * m1[0];
  const z = h00 * k0.z + h10 * dt * m0[1] + h01 * k1.z + h11 * dt * m1[1];
  const y0 = keyY(k0, b.r);
  const y1 = keyY(k1, b.r);
  const e = smooth(0, 1, s);
  let y = y0 + (y1 - y0) * e;
  if (k0.arc) y += 4 * k0.arc * s * (1 - s);
  if (k0.m === "st" && k1.m === "st") y += 4 * 0.12 * Math.min(1, Math.hypot(k1.x - k0.x, k1.z - k0.z) / 0.3) * s * (1 - s);
  const wsh = (k0.m === "sh" ? 1 - e : 0) + (k1.m === "sh" ? e : 0);
  const wfl = (k0.m === "fl" ? 1 - e : 0) + (k1.m === "fl" ? e : 0);
  y += wsh * 0.03 * Math.sin((TAU * 9 * tau) / T + b.ph * 7) + wfl * 0.012 * Math.sin((TAU * 14 * tau) / T);
  return new Vector3(x, y, z);
};
const poseOf = (b: Felt, tau: number) => {
  tau = ((tau % T) + T) % T;
  if (b.keys) return keyed(b, tau);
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
// the hero's lap, as numbers over it: how wet its wool is, how much grit is on it, the shake
const pw = (pts: [number, number][], tau: number) => {
  tau = (((tau / LS) % 20) + 20) % 20;
  for (let q = 0; q < pts.length - 1; q++) {
    const [a, va] = pts[q];
    const [b, vb] = pts[q + 1];
    if (tau >= a && tau <= b) return va + ((vb - va) * (tau - a)) / Math.max(b - a, 1e-6);
  }
  return pts[pts.length - 1][1];
};
const WET: [number, number][] = [[0, 0], [7.85, 0], [8.1, 1], [12.2, 1], [13.2, 0.85], [14.3, 0.3], [19, 0], [20, 0]];
const STUCK: [number, number][] = [[0, 0.3], [3.6, 0.35], [4.7, 0.5], [7.8, 1], [8.4, 1], [9.6, 0.06], [12.2, 0.06], [13.15, 0.7], [14.1, 0.08], [15.9, 0.1], [20, 0.3]];
const shakeOf = (tau: number) => {
  const t = (((tau / LS) % 20) + 20) % 20;
  return smooth(13.2, 13.35, t) * (1 - smooth(14.1, 14.3, t));
};
// the grit on the hero's wool: where each grain is, on it (more underneath and in front, where it pushes)
const NS_STUCK = 420;
const STUCK_DIRS: Vector3[] = (() => {
  const out: Vector3[] = [];
  seedB = 777;
  while (out.length < NS_STUCK) {
    const d = new Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
    if (d.lengthSq() > 1 || d.lengthSq() < 0.01) continue;
    d.normalize();
    if (d.y > 0.3 && rand() < 0.6) continue;
    if (d.x < -0.3 && rand() < 0.3) continue;
    out.push(d);
  }
  return out;
})();
// (a shake is frame by frame: one way on one frame, the other on the next)
const shakeAngle = (tau: number) => shakeOf(tau) * 0.42 * (Math.floor(tau * FPS + 1e-6) % 2 ? 1 : -1);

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
    scene.environmentIntensity = num("env", 0.09);
  }

  // ---- the lights of a small studio: a warm key with a soft shadow, a cool fill, a rim from behind
  const key = new DirectionalLight(0xffdcb0, num("key", 1.6));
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
  const fill = new HemisphereLight(0x8ea6dd, 0x3a2c22, num("fill", 0.22));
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
    // (rings round the pond too, raked along its bank)
    const pd = pondDT(x, z);
    const kP = smoothstep(BANK1 + 0.9, BANK1 + 0.3, pd);
    ring = ring.add(cos(pd.div(RAKE).mul(TAU)).mul(0.5).add(0.5).mul(kP));
    w = w.add(kP);
    const lineH = cos(z.div(RAKE).mul(TAU).add(mx_noise_float(vec2(x.mul(0.6), z.mul(0.6))).mul(0.6))).mul(0.5).add(0.5);
    const wc = clamp(w, 0, 1);
    const h = mix(lineH, ring.div(max(w, 1e-3)), wc);
    // (and the sand a touch higher towards the sides, where the rake turned)
    const edge = smoothstep(TX / 2 - 0.5, TX / 2, abs(x)).add(smoothstep(TZ / 2 - 0.5, TZ / 2, abs(z))).mul(0.03);
    // the hollow: the raking dies away down its bank, smooth under the water
    const bank = smoothstep(BANK0, BANK1, pd);
    return h.mul(DEPTH).sub(DEPTH * 0.5).add(edge).mul(smoothstep(BANK0 + 0.5, BANK1, pd)).add(bank.sub(1).mul(PD));
  };

  // ---- the sand's sim
  const cellA = instancedArray(N, "vec4"); // (height, how wet, room taken by bodies, sand free to slide)
  const cellB = instancedArray(N, "vec4");
  const cellR = storage(cellA.value, "vec4", N).toReadOnly();
  const dep = instancedArray(N, "int").toAtomic();
  const depR = storage(dep.value, "int", N).toReadOnly();
  const wetDep = instancedArray(N, "int").toAtomic();
  const wetDepR = storage(wetDep.value, "int", N).toReadOnly();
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
    ginit: uniform(1),
    steer: uniform(0), // (over the end of a lap, how far to steer each step to the lap's start; 1 on the last)
    shedN: uniform(0),
    shedAt: uniform(0),
  };
  const bodyAt = FELTS.map(() => uniform(new Vector4(0, -50, 0, 0.3)));
  const bodyV = FELTS.map(() => uniform(new Vector4()));
  const bodyW = FELTS.map(() => uniform(new Vector4()));
  const bodyS = FELTS.map(() => uniform(new Vector4())); // (the top of what it is in, and what it throws: 0 grit, 1 wet grit, 2 water)
  const xOfK = (k: any) => k.add(0.5).mul(CS).add(X0);
  const zOfJ = (j: any) => j.add(0.5).mul(CS).add(Z0);
  const cellOf = (x: any, z: any) => {
    const k = floor(x.sub(X0).div(CS));
    const j = floor(z.sub(Z0).div(CS));
    const ok = k.greaterThanEqual(0).and(k.lessThan(NX)).and(j.greaterThanEqual(0)).and(j.lessThan(NZ));
    return { idx: uint(clamp(j, 0, NZ - 1).mul(NX).add(clamp(k, 0, NX - 1))), ok };
  };
  const bilerp = (buf: any, x: any, z: any, x0: number, z0: number, cs: number, nx: number, nz: number) => {
    const fk = x.sub(x0).div(cs).sub(0.5);
    const fj = z.sub(z0).div(cs).sub(0.5);
    const k = floor(fk);
    const j = floor(fj);
    const tk = fk.sub(k);
    const tj = fj.sub(j);
    const ok = k.greaterThanEqual(0).and(k.lessThan(nx - 1)).and(j.greaterThanEqual(0)).and(j.lessThan(nz - 1));
    const kc = clamp(k, 0, nx - 2);
    const jc = clamp(j, 0, nz - 2);
    const at = (dk: number, dj: number) => buf.element(uint(jc.add(dj).mul(nx).add(kc.add(dk))));
    return { v: mix(mix(at(0, 0), at(1, 0), tk), mix(at(0, 1), at(1, 1), tk), tj) as any, ok };
  };
  const topAt = (buf: any, x: any, z: any) => {
    const b = bilerp(buf, x, z, X0, Z0, CS, NX, NZ);
    return { h: b.v.x, wet: b.v.y, ok: b.ok };
  };
  // the sand's normal, from the cells
  const slopeN = (x: any, z: any) => {
    const e = CS;
    const hx0 = topAt(cellR, x.sub(e), z).h;
    const hx1 = topAt(cellR, x.add(e), z).h;
    const hz0 = topAt(cellR, x, z.sub(e)).h;
    const hz1 = topAt(cellR, x, z.add(e)).h;
    return normalize(vec3(hx0.sub(hx1), 2 * e, hz0.sub(hz1)));
  };
  const WET_TAU = num("drying", 3.5);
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
    const wet = here.y.toVar();
    If(U.init.greaterThan(0.5), () => {
      h.assign(r0);
      oOld.assign(0);
      wet.assign(0);
    });
    h.addAssign(float(depR.element(idx)).div(SCALE));
    // (left alone, the grit is put back as raked, slowly, as an animator would between shots)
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
    // wet: what lands wet darkens it, and it dries; under the water, and a little up from it, it is wet through
    const wn = wet.mul(exp(U.dt.mul(-1 / WET_TAU))).add(float(wetDepR.element(idx)).div(SCALE));
    const soaked = smoothstep(YW + 0.035, YW - 0.004, hn).mul(select(inPondT(x, z), float(1), float(0)));
    cellA.element(idx).assign(vec4(hn, clamp(max(wn, soaked), 0, 1), occ, free));
  })().compute(N);
  const clearK = Fn(() => {
    atomicStore(dep.element(instanceIndex), int(0));
    atomicStore(wetDep.element(instanceIndex), int(0));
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

  // ---- the pond's water: heights and their speeds on a grid over the hollow
  const WX0 = POND.x - POND.ax - 0.55;
  const WZ0 = POND.z - POND.az - 0.55;
  const WNX = 256;
  const WS = (2 * (POND.ax + 0.55)) / WNX;
  const WNZ = Math.ceil((2 * (POND.az + 0.55)) / WS);
  const WN = WNX * WNZ;
  const wA = instancedArray(WN, "vec4"); // (height, its speed, room taken by bodies, water here)
  const wB = instancedArray(WN, "vec4");
  const wN = instancedArray(WN, "vec4"); // (slopes along x and z, light gathered on the floor, height): for drawing
  const wNR = storage(wN.value, "vec4", WN).toReadOnly();
  const rip = instancedArray(WN, "int").toAtomic();
  const ripR = storage(rip.value, "int", WN).toReadOnly();
  const waveCellOf = (x: any, z: any) => {
    const k = floor(x.sub(WX0).div(WS));
    const j = floor(z.sub(WZ0).div(WS));
    const ok = k.greaterThanEqual(1).and(k.lessThan(WNX - 1)).and(j.greaterThanEqual(1)).and(j.lessThan(WNZ - 1));
    return { idx: uint(clamp(j, 0, WNZ - 1).mul(WNX).add(clamp(k, 0, WNX - 1))), ok };
  };
  const waterAt = (x: any, z: any) => bilerp(wNR, x, z, WX0, WZ0, WS, WNX, WNZ);
  const WC = num("wavec", 1.3);
  const WDAMP = num("wavedamp", 0.7);
  const WSUB = 4;
  const WDT = 1 / 60 / WSUB;
  const DISPLACE = num("displace", 0.6);
  const RIP = 1e5;
  const waveK = (src: any, dst: any) =>
    Fn(() => {
      const idx = instanceIndex;
      const k = float(idx.mod(uint(WNX)));
      const j = float(idx.div(uint(WNX)));
      const x = k.add(0.5).mul(WS).add(WX0);
      const z = j.add(0.5).mul(WS).add(WZ0);
      const me = src.element(idx);
      const s = topAt(cellR, x, z);
      const wet = s.h.lessThan(YW - 0.004).and(inPondT(x, z)).and(k.greaterThan(0)).and(k.lessThan(WNX - 1)).and(j.greaterThan(0)).and(j.lessThan(WNZ - 1));
      // (the bank reflects: a dry neighbour counts as level with this one)
      const sum = float(0).toVar();
      for (const [dk, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = src.element(uint(clamp(j.add(dj), 0, WNZ - 1).mul(WNX).add(clamp(k.add(dk), 0, WNX - 1))));
        sum.addAssign(select(n.w.greaterThan(0.5), n.x, me.x));
      }
      const lap = sum.sub(me.x.mul(4)).div(WS * WS);
      const v = me.y.add(lap.mul(WC * WC * WDT)).mul(Math.exp(-WDAMP * WDT));
      // a body in the water pushes it aside: as it takes room in a column, the water there is lifted, and runs off
      const o = float(0).toVar();
      for (let b = 0; b < NB; b++) {
        const B = bodyAt[b];
        const d = vec2(x, z).sub(B.xz);
        const R = B.w.mul(1.05);
        const half = sqrt(max(R.mul(R).sub(dot(d, d)), 0));
        const top = min(B.y.add(half), YW);
        o.addAssign(max(top.sub(max(B.y.sub(half), s.h)), 0).mul(select(half.greaterThan(0), float(1), float(0))));
      }
      const h = clamp(me.x.add(v.mul(WDT)).add(o.sub(me.z).mul(DISPLACE)), -0.06, 0.06);
      dst.element(idx).assign(select(wet, vec4(h, v, o, 1), vec4(0, 0, o, 0)));
    })().compute(WN);
  const waveAB = waveK(wA, wB);
  const waveBA = waveK(wB, wA);
  const ripK = Fn(() => {
    const e = wA.element(instanceIndex);
    e.x.addAssign(float(ripR.element(instanceIndex)).div(RIP).mul(e.w));
  })().compute(WN);
  const ripClearK = Fn(() => {
    atomicStore(rip.element(instanceIndex), int(0));
  })().compute(WN);
  // for drawing: the water's slopes, and how its ripples gather the key's light on the floor (the area a patch of
  // light is squeezed to, by the lens each ripple makes; one over it is how bright it is)
  const CAUSTIC = num("caustic", 0.9);
  const waterLookK = Fn(() => {
    const idx = instanceIndex;
    const k = float(idx.mod(uint(WNX)));
    const j = float(idx.div(uint(WNX)));
    const x = k.add(0.5).mul(WS).add(WX0);
    const z = j.add(0.5).mul(WS).add(WZ0);
    const me = wA.element(idx);
    const at = (dk: number, dj: number) => {
      const n = wA.element(uint(clamp(j.add(dj), 0, WNZ - 1).mul(WNX).add(clamp(k.add(dk), 0, WNX - 1))));
      return select(n.w.greaterThan(0.5), n.x, me.x);
    };
    const hL = at(-1, 0);
    const hR = at(1, 0);
    const hD = at(0, -1);
    const hU = at(0, 1);
    const hx = hR.sub(hL).div(2 * WS);
    const hz = hU.sub(hD).div(2 * WS);
    const hxx = hR.add(hL).sub(me.x.mul(2)).div(WS * WS);
    const hzz = hU.add(hD).sub(me.x.mul(2)).div(WS * WS);
    const hxz = at(1, 1).sub(at(1, -1)).sub(at(-1, 1)).add(at(-1, -1)).div(4 * WS * WS);
    const depth = max(float(YW).sub(topAt(cellR, x, z).h), 0);
    const a = depth.mul(CAUSTIC);
    const J = float(1).add(a.mul(hxx)).mul(float(1).add(a.mul(hzz))).sub(a.mul(hxz).mul(a.mul(hxz)));
    const c = select(me.w.greaterThan(0.5), float(1).div(max(abs(J), 0.2)), float(1));
    wN.element(idx).assign(vec4(hx, hz, c, me.x));
  })().compute(WN);

  // ---- the grit thrown, and water: grains (and drops) in the air, each bouncing where it comes down, lying a while,
  // and covered over; what a grain carries is taken from the sand where it is thrown and given back where it lands
  const gX = instancedArray(POOL, "vec4"); // (where, life left)
  const gV = instancedArray(POOL, "vec4"); // (speed, what it is: 0 grit, 1 wet grit, 2 water; +10 once it has landed)
  const gXR = storage(gX.value, "vec4", POOL).toReadOnly();
  const gVR = storage(gV.value, "vec4", POOL).toReadOnly();
  const GRAIN = num("grain", 0.0016);
  const GI = Math.round(GRAIN * SCALE);
  const GRAV = num("gravity", 7.5);
  const SIT = 0.35; // (how far over the sand a grain's middle sits, in its radius)
  const REST_T = num("rest", 2.2);
  const SINK_T = 0.7;
  const WET_DROP = Math.round(0.22 * SCALE);
  const WET_GRAIN = Math.round(0.3 * SCALE);
  const DROP_IMP = Math.round(num("drop", 0.0012) * RIP);
  const PLOP = Math.round(0.0005 * RIP);
  const sprayR = (id: any) => hash(id.mul(0.71).add(3)).mul(0.009).add(0.011);
  const grainsK = Fn(() => {
    const i = instanceIndex;
    const X = gX.element(i);
    const Vv = gV.element(i);
    If(X.w.greaterThan(0), () => {
      const tag = Vv.w.toVar();
      const landed = Vv.w.greaterThanEqual(10);
      const kind = floor(Vv.w.mod(10));
      const rg = sprayR(float(i));
      const v = Vv.xyz.toVar();
      const x0 = X.xyz;
      v.y.subAssign(U.dt.mul(GRAV));
      v.mulAssign(exp(U.dt.mul(-0.35)));
      // (in the water a grain drifts down slowly)
      const s0 = topAt(cellR, x0.x, x0.z);
      If(x0.y.lessThan(YW).and(s0.h.lessThan(YW)).and(kind.lessThan(1.5)).and(inPondT(x0.x, x0.z)), () => {
        v.mulAssign(exp(U.dt.mul(-7)));
        v.y.addAssign(U.dt.mul(GRAV * 0.75));
      });
      const x = x0.add(v.mul(U.dt)).toVar();
      const life = X.w.sub(U.dt).toVar();
      const s = topAt(cellR, x.x, x.z);
      const pondHere = inPondT(x.x, x.z).and(s.h.lessThan(YW));
      If(s.ok.not(), () => {
        life.assign(0);
      })
        .ElseIf(kind.greaterThan(1.5), () => {
          // a drop: into the water, a ripple; onto the sand, a dark spot
          If(pondHere.and(x.y.lessThan(YW)), () => {
            const w = waveCellOf(x.x, x.z);
            If(w.ok, () => {
              atomicAdd(rip.element(w.idx), int(-DROP_IMP));
            });
            life.assign(0);
          }).ElseIf(x.y.lessThan(s.h), () => {
            atomicAdd(wetDep.element(cellOf(x.x, x.z).idx), int(WET_DROP));
            life.assign(0);
          });
        })
        .Else(() => {
          If(pondHere.and(x0.y.greaterThanEqual(YW)).and(x.y.lessThan(YW)), () => {
            const w = waveCellOf(x.x, x.z);
            If(w.ok, () => {
              atomicAdd(rip.element(w.idx), int(-PLOP));
            });
          });
          const sink = select(landed, clamp(float(1).sub(life.div(SINK_T)), 0, 1), float(0));
          const floorY = s.h.add(rg.mul(SIT)).sub(sink.mul(rg).mul(3));
          If(x.y.lessThan(floorY), () => {
            If(tag.lessThan(10), () => {
              const c = cellOf(x.x, x.z);
              atomicAdd(dep.element(c.idx), int(GI));
              If(kind.greaterThan(0.5), () => {
                atomicAdd(wetDep.element(c.idx), int(WET_GRAIN));
              });
              tag.addAssign(10);
              life.assign(min(life, REST_T));
            });
            x.y.assign(floorY);
            const n = slopeN(x.x, x.z);
            const vn = dot(v, n);
            If(vn.lessThan(0), () => {
              v.subAssign(n.mul(vn.mul(1.3)));
              v.mulAssign(0.55);
            });
            If(length(v).lessThan(0.12), () => {
              v.assign(vec3(0));
            });
          });
        });
      // (never came down: what it carried is put back where it is)
      If(life.lessThanEqual(0).and(tag.lessThan(10)).and(kind.lessThan(1.5)).and(s.ok), () => {
        atomicAdd(dep.element(cellOf(x.x, x.z).idx), int(GI));
      });
      X.assign(vec4(x, life));
      Vv.assign(vec4(v, tag));
    });
  })().compute(POOL);
  const emitK = Fn(() => {
    const t = float(instanceIndex);
    If(t.lessThan(U.total), () => {
      let C: any = bodyAt[NB - 1];
      let Vb: any = bodyV[NB - 1];
      let Wt: any = bodyW[NB - 1];
      let S: any = bodyS[NB - 1];
      for (let b = NB - 2; b >= 0; b--) {
        const mine = t.lessThan(bodyW[b].w);
        C = select(mine, bodyAt[b], C);
        Vb = select(mine, bodyV[b], Vb);
        Wt = select(mine, bodyW[b], Wt);
        S = select(mine, bodyS[b], S);
      }
      const rnd = (m: number) => hash(t.mul(13).add(U.seed).add(m));
      const sum = Wt.x.add(Wt.y).add(Wt.z).max(1e-5);
      const pick: any = rnd(0).mul(sum);
      const exiting: any = pick.lessThan(Wt.x);
      const entering: any = pick.greaterThanEqual(Wt.x).and(pick.lessThan(Wt.x.add(Wt.y)));
      const r = C.w;
      const rel = C.y.sub(S.x);
      const rho = sqrt(max(r.mul(r).sub(rel.mul(rel)), r.mul(r).mul(0.05)));
      const vh = vec2(Vb.x, Vb.z);
      const speedH = length(vh);
      const fwdA = select(speedH.greaterThan(0.05), atan(vh.y, vh.x), float(0));
      const theta = select(exiting.or(entering), rnd(1).mul(TAU), fwdA.add(rnd(1).sub(0.5).mul(2.6)));
      const rr = rho.mul(rnd(2).mul(0.25).add(0.92));
      const out = vec3(cos(theta), 0, sin(theta));
      const p = vec3(C.x, S.x.add(0.02), C.z).add(out.mul(rr)).add(vec3(0, rnd(3).mul(0.06), 0));
      const sp = length(Vb.xyz);
      const fwd = vec3(vh.x, 0, vh.y).div(speedH.max(0.05));
      const vExit = Vb.xyz.mul(rnd(4).mul(0.5).add(0.45)).add(out.mul(rnd(5).mul(1.1).add(0.3).mul(sp).mul(0.3))).add(vec3(0, rnd(6).mul(0.8), 0));
      const vEnter = out.mul(rnd(5).mul(0.9).add(0.5).mul(sp).mul(0.45)).add(vec3(0, rnd(6).mul(0.9).add(0.4).mul(sp).mul(0.55), 0)).add(vec3(Vb.x, 0, Vb.z).mul(0.35));
      const vPlow = fwd.mul(rnd(4).mul(0.6).add(0.5).mul(speedH)).add(out.mul(rnd(5).mul(0.9).add(0.3).mul(speedH).mul(0.5))).add(vec3(0, rnd(6).mul(1.6).add(0.8).mul(speedH).mul(0.55), 0));
      const vel = select(exiting, vExit, select(entering, vEnter, vPlow)).add(vec3(rnd(7), rnd(8), rnd(9)).sub(0.5).mul(0.3));
      const slot = uint(U.head.add(t).mod(POOL));
      gX.element(slot).assign(vec4(p, rnd(10).mul(2).add(4)));
      gV.element(slot).assign(vec4(vel, S.y.add(rnd(11).mul(0.98))));
      const c = cellOf(p.x, p.z);
      If(c.ok.and(S.y.lessThan(1.5)), () => {
        atomicAdd(dep.element(c.idx), int(-GI));
      });
    });
  })().compute(EMIT_MAX);
  // what the hands put in the air between frames (grit shaken off, drops): written here, and put in the pool
  const SHED_MAX = 96;
  const shedX = instancedArray(SHED_MAX, "vec4");
  const shedV = instancedArray(SHED_MAX, "vec4");
  const shedK = Fn(() => {
    const t = float(instanceIndex);
    If(t.lessThan(U.shedN), () => {
      const slot = uint(U.shedAt.add(t).mod(POOL));
      gX.element(slot).assign(shedX.element(instanceIndex));
      gV.element(slot).assign(shedV.element(instanceIndex));
    });
  })().compute(SHED_MAX);

  // ---- the carpet: the top grains of the tray, each with a place of its own
  const SP = num("gsp", 0.032);
  const GXN = Math.floor(TX / SP);
  const GZN = Math.floor(TZ / SP);
  const LAYERS = num("layers", 2);
  const NG = GXN * GZN * LAYERS;
  const cP = instancedArray(NG, "vec4"); // (where, state: 0 lying, 1 moving, 2-3 going home, 4-5 going to the lap's start)
  const cV = instancedArray(NG, "vec4"); // (speed, how long it has been still)
  const cQ = instancedArray(NG, "vec4"); // (which way up: a quaternion)
  const cH = instancedArray(NG, "vec4"); // (its place, its radius, its own number)
  const cPR = storage(cP.value, "vec4", NG).toReadOnly();
  const cQR = storage(cQ.value, "vec4", NG).toReadOnly();
  const cHR = storage(cH.value, "vec4", NG).toReadOnly();
  {
    const a = cH.value.array as Float32Array;
    seedB = 4242;
    let q = 0;
    for (let L = 0; L < LAYERS; L++)
      for (let j = 0; j < GZN; j++)
        for (let k = 0; k < GXN; k++) {
          const o = L * 0.5;
          const x = X0 + (k + o + 0.5 + (rand() - 0.5) * 0.8) * SP;
          const z = Z0 + (j + o + 0.5 + (rand() - 0.5) * 0.8) * SP;
          a.set([Math.min(Math.max(x, X0 + 0.02), -X0 - 0.02), Math.min(Math.max(z, Z0 + 0.02), -Z0 - 0.02), SP * (0.34 + 0.26 * rand()), rand() * 1000], q * 4);
          q++;
        }
  }
  // (the lap's start, kept: see below)
  const cellK = instancedArray(N, "vec4");
  const wK = instancedArray(WN, "vec4");
  const gXK = instancedArray(POOL, "vec4");
  const gVK = instancedArray(POOL, "vec4");
  const cPK = instancedArray(NG, "vec4");
  const cVK = instancedArray(NG, "vec4");
  const cQK = instancedArray(NG, "vec4");
  const qmul = (a: any, b: any) => vec4(b.xyz.mul(a.w).add(a.xyz.mul(b.w)).add(cross(a.xyz, b.xyz)), a.w.mul(b.w).sub(dot(a.xyz, b.xyz)));
  const qrot = (q: any, v: any) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
  const MU = num("mu", 0.62);
  const HOME_IDLE = 1.4;
  const SINKV = 0.05;
  const SINKV_K = 0.16;
  const carpetK = Fn(() => {
    const i = instanceIndex;
    const Pp = cP.element(i);
    const Vp = cV.element(i);
    const Qp = cQ.element(i);
    const Hh = cH.element(i);
    const r = Hh.z;
    If(U.ginit.greaterThan(0.5), () => {
      const s = topAt(cellR, Hh.x, Hh.y);
      Pp.assign(vec4(Hh.x, s.h.add(r.mul(SIT)), Hh.y, 0));
      Vp.assign(vec4(0));
      const fi = float(i);
      const u1 = hash(fi.mul(3).add(1));
      const u2 = hash(fi.mul(5).add(2)).mul(TAU);
      const u3 = hash(fi.mul(7).add(3)).mul(TAU);
      const a = sqrt(float(1).sub(u1));
      const b = sqrt(u1);
      Qp.assign(vec4(a.mul(sin(u2)), a.mul(cos(u2)), b.mul(sin(u3)), b.mul(cos(u3))));
    }).Else(() => {
      const x = Pp.xyz.toVar();
      const v = Vp.xyz.toVar();
      const st = Pp.w.toVar();
      const tm = Vp.w.toVar();
      const q = Qp.toVar();
      const s = topAt(cellR, x.x, x.z);
      const floorY = s.h.add(r.mul(SIT));
      If(st.lessThan(0.5), () => {
        // lying: it stays where it is, until the sand under it goes or comes up, or a body is at it
        const near = float(0).toVar();
        for (let b = 0; b < NB; b++) near.assign(max(near, select(length(x.sub(bodyAt[b].xyz)).lessThan(bodyAt[b].w.mul(1.12).add(r)), float(1), float(0))));
        If(abs(x.y.sub(floorY)).greaterThan(r.mul(0.45)).or(near.greaterThan(0.5)), () => {
          st.assign(1);
          tm.assign(0);
        }).Else(() => {
          tm.addAssign(U.dt);
          If(tm.greaterThan(HOME_IDLE).and(length(x.xz.sub(Hh.xy)).greaterThan(SP * 1.1)), () => {
            st.assign(2);
          });
        });
      })
        .ElseIf(st.lessThan(1.5), () => {
          // moving: it falls, is shoved, rolls, and comes to rest
          v.y.subAssign(U.dt.mul(GRAV));
          If(x.y.lessThan(YW).and(s.h.lessThan(YW)).and(inPondT(x.x, x.z)), () => {
            v.mulAssign(exp(U.dt.mul(-7)));
            v.y.addAssign(U.dt.mul(GRAV * 0.75));
          });
          x.addAssign(v.mul(U.dt));
          for (let b = 0; b < NB; b++) {
            const B = bodyAt[b];
            const d = x.sub(B.xyz);
            const dist = length(d);
            const R = B.w.mul(1.06).add(r);
            If(dist.lessThan(R).and(dist.greaterThan(1e-5)), () => {
              const n = d.div(dist);
              x.assign(B.xyz.add(n.mul(R)));
              const vn = dot(v.sub(bodyV[b].xyz), n);
              If(vn.lessThan(0), () => {
                v.subAssign(n.mul(vn.mul(1.35)));
              });
            });
          }
          x.x.assign(clamp(x.x, X0 + 0.015, -X0 - 0.015));
          x.z.assign(clamp(x.z, Z0 + 0.015, -Z0 - 0.015));
          const fl = topAt(cellR, x.x, x.z).h.add(r.mul(SIT));
          If(x.y.lessThan(fl), () => {
            x.y.assign(fl);
            const n = slopeN(x.x, x.z);
            const vn = dot(v, n);
            If(vn.lessThan(0), () => {
              v.subAssign(n.mul(vn.mul(1.12)));
              // (dry friction: as much as it is pressed, no more)
              const vt = v.sub(n.mul(dot(v, n)));
              const vtl = length(vt);
              v.subAssign(vt.mul(min(vtl, vn.negate().mul(MU)).div(max(vtl, 1e-6))));
            });
            // it rolls as it goes
            const w = cross(n, v).div(r);
            const wl = length(w);
            If(wl.greaterThan(1e-3), () => {
              const ang = wl.mul(U.dt).mul(0.5);
              q.assign(normalize(qmul(vec4(w.div(wl).mul(sin(ang)), cos(ang)), q)));
            });
            If(length(v).lessThan(0.07), () => {
              tm.addAssign(U.dt);
            }).Else(() => {
              tm.assign(0);
            });
            If(tm.greaterThan(0.12), () => {
              st.assign(0);
              v.assign(vec3(0));
              tm.assign(0);
            });
          }).Else(() => {
            tm.assign(0);
            // (tumbling in the air)
            const ax = normalize(vec3(hash(float(i).mul(3).add(11)), hash(float(i).mul(3).add(12)), hash(float(i).mul(3).add(13))).sub(0.5));
            const ang = length(v).div(r).mul(U.dt).mul(0.2);
            q.assign(normalize(qmul(vec4(ax.mul(sin(ang)), cos(ang)), q)));
          });
        })
        .ElseIf(st.lessThan(2.5), () => {
          // left off its place: covered over where it is, it comes up again at home
          x.y.subAssign(U.dt.mul(SINKV));
          If(x.y.lessThan(s.h.sub(r.mul(1.3))), () => {
            x.assign(vec3(Hh.x, topAt(cellR, Hh.x, Hh.y).h.sub(r.mul(1.3)), Hh.y));
            st.assign(3);
          });
        })
        .ElseIf(st.lessThan(3.5), () => {
          x.y.addAssign(U.dt.mul(SINKV));
          If(x.y.greaterThanEqual(floorY), () => {
            x.y.assign(floorY);
            st.assign(0);
            tm.assign(0);
          });
        })
        .ElseIf(st.lessThan(4.5), () => {
          // (at the end of a lap: under, to come up where it was when the lap began)
          x.y.subAssign(U.dt.mul(SINKV_K));
          If(x.y.lessThan(s.h.sub(r.mul(1.3))), () => {
            const K = cPK.element(i);
            x.assign(vec3(K.x, topAt(cellR, K.x, K.z).h.sub(r.mul(1.3)), K.z));
            st.assign(5);
          });
        })
        .Else(() => {
          const K = cPK.element(i);
          x.y.addAssign(U.dt.mul(SINKV_K));
          If(x.y.greaterThanEqual(K.y), () => {
            x.assign(K.xyz);
            st.assign(K.w);
            v.assign(cVK.element(i).xyz);
            tm.assign(cVK.element(i).w);
            q.assign(cQK.element(i));
          });
        });
      Pp.assign(vec4(x, st));
      Vp.assign(vec4(v, tm));
      Qp.assign(q);
    });
  })().compute(NG);

  // ---- the lap kept: its start, and the steering home to it over its end
  const kept: [any, any, number][] = [
    [cellA, cellK, N],
    [wA, wK, WN],
    [gX, gXK, POOL],
    [gV, gVK, POOL],
    [cP, cPK, NG],
    [cV, cVK, NG],
    [cQ, cQK, NG],
  ];
  const copyK = (dst: any, src: any, n: number) =>
    Fn(() => {
      dst.element(instanceIndex).assign(src.element(instanceIndex));
    })().compute(n);
  const saveKs = kept.map(([live, k, n]) => copyK(k, live, n));
  const loadKs = kept.map(([live, k, n]) => copyK(live, k, n));
  const steerKs = kept.slice(0, 4).map(([live, k, n]) =>
    Fn(() => {
      const e = live.element(instanceIndex);
      e.assign(mix(e, k.element(instanceIndex), U.steer));
    })().compute(n),
  );
  const carpetSteerK = Fn(() => {
    const i = instanceIndex;
    const Pp = cP.element(i);
    const Vp = cV.element(i);
    const Qp = cQ.element(i);
    const K = cPK.element(i);
    const KV = cVK.element(i);
    const KQ = cQK.element(i);
    If(U.steer.greaterThan(0.999), () => {
      Pp.assign(K);
      Vp.assign(KV);
      Qp.assign(KQ);
    }).ElseIf(Pp.w.lessThan(3.5), () => {
      // near where it was: eased there; far: it goes under, and comes up there
      If(length(Pp.xyz.sub(K.xyz)).lessThan(cHR.element(i).z.mul(0.5)), () => {
        Pp.assign(vec4(mix(Pp.xyz, K.xyz, U.steer), Pp.w));
        Vp.assign(mix(Vp, KV, U.steer));
        const kq = select(dot(Qp, KQ).lessThan(0), KQ.negate(), KQ);
        Qp.assign(normalize(mix(Qp, kq, U.steer)));
      }).Else(() => {
        Pp.w.assign(4);
      });
    });
  })().compute(NG);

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
  // what the sand and every grain on it get besides the lamps: the hero's light through the sand over it (only where
  // the sand is over the bead: a little goes through a thin cover, spread wider the thicker it is), and under the water,
  // the key's light gathered by the ripples
  const glowAt = FELTS.map(() => uniform(new Vector4(0, -50, 0, 0)));
  const GLOW_D = num("glowdepth", 0.12);
  const keyI = uniform(num("key", 1.6));
  const keyCol = vec3(1.0, 0.86, 0.69);
  const extras = (p: any, n: any, albedo: any) => {
    let g: any = float(0);
    for (const G of glowAt) {
      const t = p.y.sub(G.y);
      const tt = max(t, 0);
      const d = p.xz.sub(G.xz);
      const s2 = tt.mul(tt).mul(0.5).add(0.0025);
      g = g.add(G.w.mul(exp(tt.negate().div(GLOW_D))).div(dot(d, d).div(s2).add(1)).mul(smoothstep(0.0, 0.025, t)));
    }
    const glow = vec3(1.0, 0.4, 0.09).mul(g).mul(albedo.mul(0.5).add(0.25));
    const depth = max(float(YW).sub(p.y), 0);
    const L = keyDir;
    const at = p.xz.add(L.xz.div(L.y).mul(depth).mul(0.75));
    const w = waterAt(at.x, at.y);
    const under = smoothstep(0.0, 0.02, depth).mul(select(inPondT(p.x, p.z).and(w.ok), float(1), float(0)));
    const c = select(w.ok, w.v.z, float(1));
    const caustic = albedo.mul(keyCol).mul(keyI).mul(max(dot(n, L), 0)).mul(c.sub(1)).mul(under).mul(0.55);
    return glow.add(caustic);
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
    const cAt = (dk: number, dj: number) => cellR.element(uint(clamp(j.add(dj), 0, NZ - 1).mul(NX).add(clamp(k.add(dk), 0, NX - 1))));
    const hAt = (dk: number, dj: number) => cAt(dk, dj).x;
    m.positionNode = vec3(xOfK(k), hAt(0, 0), zOfJ(j));
    const nField: any = varying(normalize(vec3(hAt(-1, 0).sub(hAt(1, 0)), CS * 2, hAt(0, -1).sub(hAt(0, 1)))));
    const wetV: any = varying(cAt(0, 0).y);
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
    // (seen through the carpet, the sand under is darker: it is the gaps between grains)
    const albedo = tone.mul(crevice.mul(0.15).add(0.62)).mul(mix(float(1), float(0.55), wetV));
    m.colorNode = albedo.mul(contact(positionWorld));
    m.roughnessNode = mix(float(0.92), float(0.5), wetV);
    m.aoNode = float(0.75);
    m.emissiveNode = extras(positionWorld, n, albedo);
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

  // ---- the grains: one shape, a pebble, turned and sized and coloured for each
  const PEBBLE = lumpy(num("gdetail", 1), 0.16, 2.3);
  const PSHAPE = vec3(1, 0.72, 0.86);
  const gritTone = (id: any) => {
    const v = hash(id.add(3.1));
    // (river grit: mostly a warm grey-buff, some darker, a few rusty, a very few white quartz)
    const base = mix(vec3(0.5, 0.46, 0.4), vec3(0.72, 0.67, 0.58), hash(id.add(8.7)));
    return select(v.lessThan(0.12), vec3(0.24, 0.23, 0.22), select(v.greaterThan(0.95), vec3(0.95, 0.93, 0.88), select(v.lessThan(0.22), vec3(0.55, 0.4, 0.3), base)));
  };
  const grainMesh = (count: number, at: (i: any) => { p: any; q: any; r: any; show: any; wet: any; id: any }) => {
    const g = new InstancedBufferGeometry();
    g.index = PEBBLE.index;
    g.setAttribute("position", PEBBLE.getAttribute("position"));
    g.setAttribute("normal", PEBBLE.getAttribute("normal"));
    g.instanceCount = count;
    const m = new MeshStandardNodeMaterial();
    const G = at(instanceIndex);
    m.positionNode = select(G.show, qrot(G.q, positionGeometry.mul(PSHAPE).mul(G.r)).add(G.p), vec3(0, -50, 0));
    const nW = normalize(qrot(G.q, normalGeometry.div(PSHAPE)));
    m.normalNode = transformNormalToView(nW);
    const wet: any = varying(G.wet);
    const albedo = gritTone(G.id).mul(mix(float(1), float(0.52), wet));
    const pc: any = varying(G.p);
    m.colorNode = albedo.mul(contact(pc));
    m.roughnessNode = mix(float(0.78), float(0.38), wet);
    m.emissiveNode = extras(pc, nW, albedo);
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  grainMesh(NG, (i) => {
    const P = cPR.element(i);
    const H = cHR.element(i);
    return { p: P.xyz, q: cQR.element(i), r: H.z, show: float(1).greaterThan(0), wet: topAt(cellR, P.x, P.z).wet, id: float(i) };
  });
  const FR = uniform(0); // the held frame, for the swaps
  const randQ = (s: any) => {
    const u1 = hash(s);
    const u2 = hash(s.add(1.3)).mul(TAU);
    const u3 = hash(s.add(2.7)).mul(TAU);
    const a = sqrt(float(1).sub(u1));
    const b = sqrt(u1);
    return vec4(a.mul(sin(u2)), a.mul(cos(u2)), b.mul(sin(u3)), b.mul(cos(u3)));
  };
  grainMesh(POOL, (i) => {
    const X = gXR.element(i);
    const Vv = gVR.element(i);
    const kind = floor(Vv.w.mod(10));
    const id = float(i);
    // (in the air, a grain is turned a new way each frame; lying, it keeps still)
    const spin = select(Vv.w.greaterThanEqual(10), float(0), FR);
    return { p: X.xyz, q: randQ(id.mul(7).add(spin.mul(131))), r: sprayR(id), show: X.w.greaterThan(0).and(kind.lessThan(1.5)), wet: select(kind.greaterThan(0.5), float(1), topAt(cellR, X.x, X.z).wet), id: id.add(5000) };
  });
  // drops: clear beads, the set bent through them
  {
    const g = new InstancedBufferGeometry();
    const bead = new IcosahedronGeometry(1, 2);
    g.setAttribute("position", bead.getAttribute("position"));
    g.setAttribute("normal", bead.getAttribute("normal"));
    g.instanceCount = POOL;
    const m = new MeshStandardNodeMaterial({ transparent: true });
    const X = gXR.element(instanceIndex);
    const Vv = gVR.element(instanceIndex);
    const id = float(instanceIndex);
    const show = X.w.greaterThan(0).and(Vv.w.mod(10).greaterThanEqual(2));
    // (a little drawn out along the way it goes)
    const sp = length(Vv.xyz);
    const along = Vv.xyz.div(max(sp, 1e-4));
    const pg = positionGeometry;
    const stretch = along.mul(dot(pg, along).mul(min(sp.mul(0.08), 0.8)));
    const rd = hash(id.mul(0.37).add(9)).mul(0.012).add(0.012);
    m.positionNode = select(show, pg.add(stretch).mul(rd).add(X.xyz), vec3(0, -50, 0));
    m.colorNode = vec3(0.9, 0.95, 1.0);
    m.roughnessNode = float(0.05);
    m.metalnessNode = float(0);
    // (and a bright rim, where a bead bends the lamps' light at us)
    const rim = pow(float(1).sub(abs(normalView.z)), 3);
    m.backdropNode = viewportSharedTexture(viewportSafeUV(screenUV.add(normalView.xy.mul(-0.02)))).rgb.mul(vec3(0.8, 0.92, 1.0)).add(rim.mul(0.35)).add(0.04);
    m.backdropAlphaNode = float(1);
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  // ---- the water: the set seen through it, bent by its ripples and darker and greener the deeper it is, the set
  // mirrored on it, more so at a glance
  {
    const pos = new Float32Array(WN * 3);
    for (let j = 0; j < WNZ; j++) for (let k = 0; k < WNX; k++) pos.set([k, j, 0], (j * WNX + k) * 3);
    const index = new Uint32Array((WNX - 1) * (WNZ - 1) * 6);
    let q = 0;
    for (let j = 0; j < WNZ - 1; j++)
      for (let k = 0; k < WNX - 1; k++) {
        const a = j * WNX + k;
        index.set([a, a + WNX, a + 1, a + 1, a + WNX, a + WNX + 1], q);
        q += 6;
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(new BufferAttribute(index, 1));
    const m = new MeshStandardNodeMaterial({ transparent: true });
    const k = positionGeometry.x;
    const j = positionGeometry.y;
    const W = wNR.element(uint(j.mul(WNX).add(k)));
    m.positionNode = vec3(k.add(0.5).mul(WS).add(WX0), W.w.add(YW), j.add(0.5).mul(WS).add(WZ0));
    const nW: any = varying(normalize(vec3(W.x.negate(), 1, W.y.negate())));
    m.normalNode = transformNormalToView(nW);
    const p = positionWorld;
    const depth = max(float(YW).sub(topAt(cellR, p.x, p.z).h), 0);
    const bend = normalView.xy.mul(-1).mul(depth.mul(0.55).add(0.01));
    const through = viewportSharedTexture(viewportSafeUV(screenUV.add(bend))).rgb;
    const absorb = exp(vec3(2.4, 1.0, 0.85).mul(depth).mul(-3.2));
    const body = vec3(0.012, 0.035, 0.04).mul(float(1).sub(absorb));
    const V = normalize(cameraPosition.sub(p));
    const cosV = max(dot(nW, V), 0);
    const fres = pow(float(1).sub(cosV), 5).mul(0.97).add(0.03);
    let mirror: any = vec3(0);
    if (num("refl", 1) > 0) {
      const R = reflector({ resolutionScale: num("reflres", 1) });
      R.target.rotateX(-Math.PI / 2);
      R.target.position.y = YW;
      scene.add(R.target);
      R.uvNode = (R.uvNode as any).add(nW.xz.mul(0.04));
      mirror = R.rgb;
    }
    // (the edge, where the water is thin: a bright line where it climbs the grains)
    const edge = smoothstep(0.012, 0.0, depth).mul(0.06);
    m.backdropNode = mix(through.mul(absorb).add(body), mirror, fres).add(edge);
    m.backdropAlphaNode = float(1);
    m.colorNode = vec3(1);
    m.roughnessNode = float(0.04);
    m.metalnessNode = float(0);
    // (where the sand is over the water, it isn't there)
    m.opacityNode = select(inPondT(p.x, p.z).and(depth.greaterThan(0)), float(1), float(0));
    m.alphaTest = 0.5;
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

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
    mesh.position.set(r.x, basin(r.x, r.z) + r.h * 0.35, r.z);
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
    holder.position.set(r.x - r.r * 0.3, basin(r.x - r.r * 0.3, r.z + r.r * 0.35), r.z + r.r * 0.35);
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
    lanternLight = new PointLight(0xffa955, num("lamp", 6), 5, 1.4);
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
  type Puppet = { b: Felt; root: Group; squash: Group; unsquash: Group; body: Group; aerial: Group; boilU: any; centreU: any; wetU: any; strays: LineSegments; strayBase: Float32Array; led: PointLight; stuck: InstancedMesh | null };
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
    const wetU = uniform(0);
    const wool = new Vector3(...b.wool);
    const woolMat = (k: any) => {
      const m = new MeshPhysicalNodeMaterial();
      const p = positionGeometry;
      const tint = mx_noise_float(p.mul(5).add(i * 3)).mul(0.5).add(0.5);
      // (wet wool is darker, and its fibres lie together and shine a little)
      m.colorNode = vec3(wool.x, wool.y, wool.z).mul(tint.mul(0.08).add(0.92)).mul(mix(float(0.62), float(1), k)).mul(mix(vec3(1), vec3(0.42, 0.44, 0.48), wetU));
      m.roughnessNode = mix(float(1), float(0.5), wetU);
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
    const led = new PointLight(0xffa04a, num("led", 1), 2.4, 1.6);
    scene.add(led);
    // grit caught in its wool (the hero's): grains on it, as many shown as the story says
    let stuck: InstancedMesh | null = null;
    if (b.keys) {
      const sm2 = new MeshStandardNodeMaterial();
      const tone = gritTone(float(instanceIndex).add(9000));
      sm2.colorNode = tone.mul(mix(float(1), float(0.55), wetU));
      sm2.roughnessNode = mix(float(0.8), float(0.4), wetU);
      stuck = new InstancedMesh(PEBBLE, sm2, NS_STUCK);
      const M = new Matrix4();
      const qq = new Quaternion();
      seedB = 777;
      const dirs = STUCK_DIRS;
      for (let q = 0; q < NS_STUCK; q++) {
        qq.setFromEuler(new Euler(rand() * TAU, rand() * TAU, rand() * TAU));
        const rr = (0.012 + rand() * 0.008) / b.r;
        M.compose(dirs[q].clone().multiplyScalar(1.03), qq, new Vector3(rr, rr * 0.72, rr * 0.86));
        stuck.setMatrixAt(q, M);
      }
      stuck.castShadow = true;
      stuck.count = 0;
      body.add(stuck);
    }
    return { b, root, squash, unsquash, body, aerial, boilU, centreU, wetU, strays, strayBase: base, led, stuck };
  });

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
  let steps = 0; // (sixtieths simulated, counted, so a lap is always the same steps)
  let shot = -1;
  let head = 0;
  let carry = new Array(NB).fill(0);
  const KE = num("throw", 15000);
  const KW = num("splash", 9000);
  const SUB = 1 / 60;
  const lapSteps = Math.round(T * 60);
  const lapFrames = Math.round(T * FPS);
  const WARM = num("warm", 2);
  const STEER = Math.round(num("steer", 1.6) * 60);
  let haveK = false;
  let keptHead = 0;
  let keptCarry = carry.slice();
  const DIST = num("dist", 7.4);
  const camRig = (tau: number) => {
    const az = 0.22 * Math.sin((TAU * tau) / T + 0.5);
    const el = num("el", 0.5) + 0.05 * Math.sin((TAU * 2 * tau) / T);
    const dist = DIST + 0.8 * Math.sin((TAU * tau) / T + 2.0);
    const hero = poseOf(FELTS[0], tau);
    const look = new Vector3(hero.x * 0.42 + POND.x * 0.2, 0.08, hero.z * 0.32 + POND.z * 0.3 - 0.2);
    const pos = new Vector3(look.x + Math.sin(az) * dist * Math.cos(el), look.y + Math.sin(el) * dist, look.z + Math.cos(az) * dist * Math.cos(el));
    return { pos, look, hero };
  };
  // which way a felt one faces: where it goes (or is about to), and a little to us; the hero shakes
  const facing = (i: number, tau: number) => {
    const b = FELTS[i];
    const p = poseOf(b, tau);
    let v = poseOf(b, tau + 0.12).sub(poseOf(b, tau - 0.12));
    v.y = 0;
    if (v.lengthSq() < 1e-4) v = poseOf(b, tau + 0.9).sub(poseOf(b, tau - 0.9)).setY(0);
    if (v.lengthSq() < 1e-8) v.set(1, 0, 0);
    const toCam = camRig(tau).pos.sub(p).setY(0).normalize();
    const h = v.normalize().multiplyScalar(0.65).add(toCam.multiplyScalar(0.35)).normalize();
    return Math.atan2(-h.z, h.x) + (i === 0 ? shakeAngle(tau) : 0);
  };
  // the grit on the hero's wool: where each grain is, on it (more underneath and in front, where it pushes)
  const NS = NS_STUCK;
  const stuckDirs = STUCK_DIRS;
  const shedXA = shedX.value.array as Float32Array;
  const shedVA = shedV.value.array as Float32Array;
  const up = new Vector3(0, 1, 0);
  const shedFor = (tau: number, inLap: number) => {
    const b = FELTS[0];
    let ns = 0;
    const p = poseOf(b, tau);
    const v = poseOf(b, tau + 0.004).sub(poseOf(b, tau - 0.004)).divideScalar(0.008);
    const yaw = facing(0, tau);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const toW = (d: Vector3) => new Vector3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy);
    const wet = pw(WET, tau);
    const shake = shakeOf(tau);
    const sgn = Math.sign(shakeAngle(tau + SUB) - shakeAngle(tau)) || 1;
    const inWater = basin(p.x, p.z) < YW && p.y < YW + b.r * 0.5;
    const rnd = (k: number, s: number) => h1(inLap * 131 + k, s);
    const put = (pos: Vector3, vel: Vector3, life: number, kind: number) => {
      if (ns >= SHED_MAX) return;
      shedXA.set([pos.x, pos.y, pos.z, life], ns * 4);
      shedVA.set([vel.x, vel.y, vel.z, kind + rnd(ns, 91) * 0.98], ns * 4);
      ns++;
    };
    // grit coming off: shaken off, or washed off in the water
    const n0 = Math.floor(pw(STUCK, tau) * NS);
    const n1 = Math.floor(pw(STUCK, tau + SUB) * NS);
    for (let q = n1; q < n0; q++) {
      const dW = toW(stuckDirs[q]);
      const pos = p.clone().addScaledVector(dW, b.r * 1.03);
      let vel: Vector3;
      if (inWater) vel = v.clone().multiplyScalar(0.4).addScaledVector(dW, 0.08);
      else vel = v.clone().addScaledVector(dW, 0.35 + rnd(q, 1) * 0.6).addScaledVector(up.clone().cross(dW), 2.4 * sgn * shake).addScaledVector(up, 0.8 * shake);
      put(pos, vel, 4 + rnd(q, 2), wet > 0.3 ? 1 : 0);
    }
    // drops: dripping off it out of the water, flung off it in the shake
    if (wet > 0.04 && !inWater) {
      const rate = 22 * wet + 640 * shake * wet;
      const count = Math.floor(rate * SUB + rnd(0, 3));
      for (let q = 0; q < count; q++) {
        const d = new Vector3(rnd(q, 4) * 2 - 1, rnd(q, 5) * 2 - 1, rnd(q, 6) * 2 - 1).normalize();
        if (shake < 0.1) d.y = -Math.abs(d.y) - 0.4;
        else d.y *= 0.5;
        d.normalize();
        const pos = p.clone().addScaledVector(d, b.r * 1.02);
        const vel = shake < 0.1 ? v.clone().multiplyScalar(0.8).add(new Vector3(0, -0.2, 0)) : d.clone().multiplyScalar(0.9 + rnd(q, 7)).addScaledVector(up.clone().cross(d), 2.8 * sgn).addScaledVector(up, 0.9 + rnd(q, 8));
        put(pos, vel, 3, 2);
      }
    }
    return ns;
  };
  const simOnce = (tau: number, inLap: number) => {
    let cum = 0;
    for (let i = 0; i < NB; i++) {
      const b = FELTS[i];
      const p = poseOf(b, tau);
      const v = poseOf(b, tau + 0.004).sub(poseOf(b, tau - 0.004)).divideScalar(0.008);
      bodyAt[i].value.set(p.x, p.y, p.z, b.r);
      bodyV[i].value.set(v.x, v.y, v.z, 0);
      const sand = basin(p.x, p.z);
      const inW = sand < YW;
      const top = inW ? YW : sand;
      const rel = p.y - top;
      const kind = inW ? 2 : i === 0 && pw(WET, tau) > 0.3 ? 1 : 0;
      let n = 0;
      let wx = 0;
      let wy = 0;
      let wz = 0;
      if (Math.abs(rel) < b.r) {
        const rho = Math.sqrt(b.r * b.r - rel * rel);
        const vh = Math.hypot(v.x, v.z);
        wx = Math.max(v.y, 0);
        wy = Math.max(-v.y, 0) * 0.9;
        wz = rel < 0.1 * b.r ? vh * 0.3 : 0;
        const want = (inW ? KW : KE) * rho * (wx + wy + wz) * SUB + carry[i];
        n = Math.floor(want);
        carry[i] = want - n;
      }
      n = Math.min(n, EMIT_MAX - cum);
      cum += n;
      bodyW[i].value.set(wx, wy, wz, cum);
      bodyS[i].value.set(top, kind, 0, 0);
    }
    U.total.value = cum;
    U.head.value = head;
    U.seed.value = inLap * 5003.0;
    U.dt.value = SUB;
    renderer.compute(surfaceK);
    U.init.value = 0;
    renderer.compute(clearK);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    renderer.compute(slumpAB);
    renderer.compute(slumpBA);
    if (cum > 0) renderer.compute(emitK);
    const ns = shedFor(tau, inLap);
    if (ns > 0) {
      shedX.value.needsUpdate = true;
      shedV.value.needsUpdate = true;
      U.shedN.value = ns;
      U.shedAt.value = (head + cum) % POOL;
      renderer.compute(shedK);
    }
    renderer.compute(grainsK);
    renderer.compute(ripK);
    renderer.compute(ripClearK);
    for (let w = 0; w < WSUB / 2; w++) {
      renderer.compute(waveAB);
      renderer.compute(waveBA);
    }
    renderer.compute(carpetK);
    U.ginit.value = 0;
    // over the end of a lap, everything steered home to how the lap began, the last step all the way
    if (haveK && inLap >= lapSteps - STEER) {
      U.steer.value = 1 / (lapSteps - inLap);
      for (const k of steerKs) renderer.compute(k);
      renderer.compute(carpetSteerK);
    }
    head = (head + cum + ns) % POOL;
  };
  const advance = () => {
    const lap = Math.floor(steps / lapSteps);
    const inLap = steps % lapSteps;
    if (inLap === 0 && lap >= WARM) {
      if (!haveK) {
        for (const k of saveKs) renderer.compute(k);
        keptHead = head;
        keptCarry = carry.slice();
        haveK = true;
      } else {
        for (const k of loadKs) renderer.compute(k);
        head = keptHead;
        carry = keptCarry.slice();
      }
    }
    simOnce(inLap * SUB, inLap);
    steps++;
  };
  const qa = new Quaternion();
  const pose = (tau: number, f: number) => {
    const j = (a: number, s = 1) => (h1(f % lapFrames, a) - 0.5) * 2 * s * BOIL;
    // the camera on its rig: a slow move round the tray over the lap, nudged a hair each frame
    const rig = camRig(tau);
    camera.position.copy(rig.pos).add(new Vector3(j(1, 0.006), j(2, 0.006), j(3, 0.006)));
    camera.lookAt(rig.look);
    camera.updateMatrixWorld();
    focus.value = camera.position.distanceTo(rig.hero);
    // the lights: the bulbs not quite the same each frame
    flick.value = 1 + j(4, 0.022);
    key.intensity = num("key", 1.6) * (1 + j(5, 0.015));
    keyI.value = key.intensity;
    lanternLight.intensity = num("lamp", 6) * (1 + j(6, 0.08));
    FR.value = f % lapFrames;
    for (const [i, P] of puppets.entries()) {
      const b = P.b;
      const p = poseOf(b, tau);
      const v = poseOf(b, tau + 0.02).sub(poseOf(b, tau - 0.02)).divideScalar(0.04);
      const sp = v.length();
      // plasticine: long along the way it goes when fast, short and wide as it comes down into the sand
      const along = sp > 0.01 ? v.clone().divideScalar(sp) : up.clone();
      const into = p.y < 0.2 && v.y < -1 ? 1 : 0;
      const shake = i === 0 ? shakeOf(tau) : 0;
      const s = 1 + Math.min(0.32, Math.max(0, sp - 1.4) * 0.07) - into * 0.15 - shake * 0.06 * (f % 2);
      qa.setFromUnitVectors(up, along);
      P.squash.quaternion.copy(qa);
      P.squash.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      P.unsquash.quaternion.copy(qa).invert();
      P.root.position.copy(p).add(new Vector3(j(10 + i, 0.012), j(20 + i, 0.008), j(30 + i, 0.012)));
      const yaw = facing(i, tau);
      P.body.rotation.set(j(40 + i, 0.04) + shake * 0.12 * (f % 2 ? 1 : -1), yaw + j(50 + i, 0.05), j(60 + i, 0.04) - Math.max(-0.3, Math.min(0.3, v.y * 0.08)));
      P.body.scale.setScalar(b.r * (1 + j(70 + i, 0.015)));
      // the aerial lags behind and is bent a little differently each frame; laid back along it when it goes deep,
      // flung about in the shake
      const lay = smooth(-0.55 * b.r, -0.85 * b.r, p.y) * 1.35;
      P.aerial.rotation.set(j(80 + i, 0.12) + shake * 0.5 * (f % 2 ? 1 : -1), 0, Math.max(-0.5, Math.min(0.6, sp * 0.08)) + lay + j(90 + i, 0.1));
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
      P.centreU.value.copy(P.root.position);
      P.wetU.value = i === 0 ? pw(WET, tau) : 0;
      if (P.stuck) P.stuck.count = Math.floor(pw(STUCK, tau) * NS);
      const tip = new Vector3(-0.45, 0.9, 0);
      P.root.updateMatrixWorld(true);
      const bob = P.aerial.localToWorld(tip);
      P.led.position.copy(bob);
      // the bead's light: out in the air, a lamp; under the sand, only what comes through it
      const out = smooth(0.08, 0.14, bob.y - basin(bob.x, bob.z));
      P.led.intensity = num("led", 1) * Math.max(out, bob.y < YW + 0.05 && basin(bob.x, bob.z) < YW ? 1 : 0);
      glowAt[i].value.set(bob.x, bob.y, bob.z, num("glow", 30));
    }
  };
  const frameOnce = (dt: number) => {
    clock += dt;
    // shoot a frame when its time comes: the sim is brought up to that moment in sixtieths, then all is posed
    const f = Math.floor(clock * FPS + 1e-6);
    if (f === shot) return false;
    shot = f;
    const tShot = f / FPS;
    while ((steps + 1) * SUB <= tShot + 1e-9) advance();
    pose((f % lapFrames) / FPS, f);
    renderer.compute(waterLookK);
    pipeline.render();
    return true;
  };
  // (start a few laps in, so what is on the sand has come round to itself)
  const t0 = num("t", 0) + WARM * T;
  while ((steps + 1) * SUB <= t0 + 1e-9) advance();
  clock = t0;
  (window as any).race = { film: { step }, camera, renderer, lap: T, puppets, cellA, glowAt, NX, X0, Z0, CS };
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
