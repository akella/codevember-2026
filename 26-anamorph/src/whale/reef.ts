// A coral reef along the line where the city has its mural wall. Its foot stands in the wall's plane (z = zFace, facing
// +z), so riding beside the fish the reef streams by exactly as the wall will after the swap, and the wall painted with it
// from the swap point stays right from anywhere along the street. Behind its foot the reef rises as a slope facing the
// street, spurs and grooves running down it, to a crest some metres up, and falls away behind.
//
// What is in it: a body of reef rock crusted in a mosaic of colour, and on it, each made once and drawn many times
// (reefgeo.ts): staghorn and bushy acropora, table corals, brain and boulder corals, foliose plates, sea fans, tube and
// barrel sponges, soft coral trees, sea whips, anemones; on the sand in front sea grass, urchins, starfish, shells,
// clams and rubble; and reef fish over it all (reeffish.ts).
//
// Drawing it: every kind has a near mesh and (for the big ones) a far one with fewer triangles. Just before each is drawn,
// for whichever camera is drawing (the view, a snapshot, the mural's camera), the things of that kind inside its view are
// sorted into them by distance, and those far off or out of view are left out.
//
// The light is its own (and is the ocean's, as ocean.ts has it, at the far edges of the sand bed): a sun from high in
// front, its caustics dancing over everything, shadows and crevice dark from a height map of the reef, light through the
// thin parts, a wrap of light round the soft ones. Everything that moves repeats exactly over `period`.
import * as TSL from "three/tsl";
import {
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DataUtils,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  RGFormat,
  Sphere,
  Vector3,
  type Camera,
} from "three/webgpu";
import { anemone, barrel, branching, clam, dome, fan, fbm3, Geo, grass, lump, noise3, plates, rng, shell, softTree, starfish, table, tubes, urchin, whips } from "./reefgeo";
import { makeReefFish } from "./reeffish";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, uniform, vec2, vec3, float, mix, smoothstep, sin, cos, abs, max, min, pow, dot, normalize, clamp, length, sqrt, select, cameraPosition, positionWorld, normalWorld, texture, mx_noise_float, dFdx, dFdy, cross, sign, fract, floor, uniformArray, int } = T;

const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothJS = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const n1 = (x: number, s: number) => noise3(x, 0.37, 0.71, s);
const n2 = (x: number, y: number, s: number) => noise3(x, y, 0.53, s);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ReefOpts = { x0: number; x1: number; zFace: number; period: number; fish?: boolean; zoo?: boolean; triBudget?: number; water?: (dir: any) => any };

export function makeReef(o: ReefOpts) {
  const group = new Group();
  const uTau = uniform(0); // 2 pi sec / period: everything that moves goes round in whole turns of this
  const uSec = uniform(0); // plain seconds, only for matching the ocean's own sand glint far off
  const L = o.x1 - o.x0;
  const zF = o.zFace;
  const rnd = rng(0.4127);

  // ---------------------------------------------------------------------------------------------------------------
  // the shape: the foot's height along x, and the reef's height at depth u behind the foot

  const bommies: [number, number, number, number][] = []; // x, u, radius, height
  for (let x = o.x0; x < o.x1; x += 8 + 12 * rnd()) bommies.push([x, 20 + 35 * rnd(), 3 + 6 * rnd(), 1.5 + 4 * rnd()]);
  for (let x = o.x0; x < o.x1; x += 18 + 24 * rnd()) bommies.push([x, 4 + 9 * rnd(), 1.5 + 2.5 * rnd(), 0.8 + 1.6 * rnd()]);
  const channel = (x: number) => smoothJS(0.45, 0.65, n1(x * 0.009, 4)) * 0.6;
  const footH = (x: number) => (1.1 + 0.5 * n1(x * 0.09, 1) + 0.3 * n1(x * 0.31, 2)) * (1 - channel(x));
  const crestH = (x: number) => (6.5 + 2.2 * n1(x * 0.015, 3) + 1.2 * n1(x * 0.055, 13)) * (1 - channel(x));
  const crestU = (x: number) => 15 + 4 * n1(x * 0.021, 14);
  const topH = (x: number, u: number) => {
    const hf = footH(x),
      hc = crestH(x),
      uc = crestU(x);
    let h: number;
    if (u <= uc) {
      const t = clamp01((u - 0.6) / (uc - 0.6));
      h = hf + (hc - hf) * (0.6 * t * t * (3 - 2 * t) + 0.4 * t);
    } else h = hc - (hc - 2.5) * smoothJS(uc, uc + 24, u);
    // spurs and grooves down the slope
    const spur = Math.sin((x * TAU) / 10.5 + 2.6 * n1(x * 0.05, 6) + u * 0.07);
    h += 0.75 * spur * smoothJS(1.5, 5, u) * (1 - smoothJS(uc - 2, uc + 6, u));
    for (const [bx, bu, br, bh] of bommies) {
      const d2 = ((x - bx) ** 2 + (u - bu) ** 2) / (br * br);
      if (d2 < 4) h += bh * Math.exp(-d2 * 1.6);
    }
    h += 0.45 * n2(x * 0.16, u * 0.16, 7) + 0.2 * n2(x * 0.5, u * 0.5, 8);
    // the back edge, ragged, falling to the sand
    const e = 58 + 8 * n1(x * 0.02, 9);
    return Math.max(0, h * (1 - smoothJS(e - 12, e + 5, u)));
  };

  // ---------------------------------------------------------------------------------------------------------------
  // the body: a fine mesh for the foot and the slope, a coarse one for the back

  const body = new Geo();
  const surf: { p: Vector3; n: Vector3; u: number }[] = []; // places to grow things on
  const FINE_U = 21;
  {
    const dx = 0.5;
    const nx = Math.ceil((L + 8) / dx);
    const faceRows = 9;
    const topU: number[] = [];
    for (let u = 0.6; u < FINE_U; u += u < 3 ? 0.32 : 0.48) topU.push(u);
    const rows = faceRows + 2 + topU.length;
    const P: Vector3[] = [];
    const U: number[] = [];
    for (let i = 0; i < nx; i++) {
      const x = o.x0 - 4 + i * dx;
      const fh = footH(x);
      const ov = 0.5 + 0.5 * n1(x * 0.07, 10);
      // the sand apron, the foot (bulging out a little above the sand), then the slope
      const col: [number, number][] = [
        [-1.6, -0.2],
        [-0.95, 0.02],
      ];
      for (let k = 0; k < faceRows; k++) {
        const a = (k + 1) / faceRows;
        col.push([-0.55 * (1 - a) ** 2.5 + 0.45 * a - 0.35 * ov * Math.sin(Math.PI * a) ** 2 * a, a * fh]);
      }
      for (const u of topU) col.push([u, topH(x, u)]);
      for (const [u, y] of col) {
        P.push(new Vector3(x, y, zF - u));
        U.push(u);
      }
    }
    // lumps and undercuts: push out and in along the surface, more on the foot
    const tmp = new Geo();
    for (let k = 0; k < P.length; k++) tmp.add(P[k], new Vector3(0, 1, 0));
    for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < rows; j++) tmp.i.push(i * rows + j, (i + 1) * rows + j, (i + 1) * rows + j + 1, i * rows + j, (i + 1) * rows + j + 1, i * rows + j + 1);
    const g0 = tmp.geometry();
    g0.computeVertexNormals();
    const nrm = g0.attributes.normal;
    const ns = new Vector3();
    for (let k = 0; k < P.length; k++) {
      const p = P[k];
      ns.fromBufferAttribute(nrm, k);
      if (ns.y < 0) ns.negate();
      const onFace = 1 - smoothJS(0.3, 1.5, U[k]);
      const amp = 0.25 + 0.2 * onFace;
      const d = amp * fbm3(p.x * 0.5, p.y * 0.5, p.z * 0.5, 11, 3) + 0.09 * noise3(p.x * 1.9, p.y * 1.9, p.z * 1.9, 12);
      if (U[k] > -0.9) p.addScaledVector(ns, d);
    }
    for (let k = 0; k < P.length; k++) body.add(P[k], new Vector3(0, 1, 0), U[k], 1, 0, 0);
    for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < rows; j++) body.i.push(i * rows + j, (i + 1) * rows + j, (i + 1) * rows + j + 1, i * rows + j, (i + 1) * rows + j + 1, i * rows + j + 1);
    // the back, coarse; tucked under the fine mesh where they overlap
    const base = body.count;
    const dxb = 1.3;
    const nxb = Math.ceil((L + 8) / dxb);
    const backU: number[] = [];
    for (let u = FINE_U - 1.2; u < 72; u += 1.3) backU.push(u);
    for (let i = 0; i < nxb; i++) {
      const x = o.x0 - 4 + i * dxb;
      for (const u of backU) body.add(new Vector3(x, topH(x, u) - 0.25 * (1 - smoothJS(FINE_U - 0.5, FINE_U + 1, u)), zF - u), new Vector3(0, 1, 0), u, 1, 0, 0);
    }
    const rb = backU.length;
    for (let i = 0; i + 1 < nxb; i++) for (let j = 0; j + 1 < rb; j++) body.i.push(base + i * rb + j, base + (i + 1) * rb + j, base + (i + 1) * rb + j + 1, base + i * rb + j, base + (i + 1) * rb + j + 1, base + i * rb + j + 1);
  }
  const bodyGeo = body.geometry();
  bodyGeo.computeVertexNormals();
  {
    // the grids' winding: make them face up and out
    const n = bodyGeo.attributes.normal;
    let up = 0;
    for (let k = 0; k < n.count; k += 97) up += n.getY(k);
    if (up < 0) {
      const idx = bodyGeo.index!;
      for (let k = 0; k < idx.count; k += 3) {
        const a = idx.getX(k + 1);
        idx.setX(k + 1, idx.getX(k + 2));
        idx.setX(k + 2, a);
      }
      bodyGeo.computeVertexNormals();
    }
    const pa = bodyGeo.attributes.position;
    const av = bodyGeo.attributes.aV;
    const nn = bodyGeo.attributes.normal;
    for (let k = 0; k < pa.count; k++) {
      const u = av.getX(k);
      if (u < -0.9 || u > FINE_U - 0.5) continue;
      surf.push({ p: new Vector3(pa.getX(k), pa.getY(k), pa.getZ(k)), n: new Vector3(nn.getX(k), nn.getY(k), nn.getZ(k)), u });
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // the height map: the reef's top seen from above (body and everything on it), for shadows and crevices

  const HM = { x0: o.x0 - 30, w: L + 60, u0: -30, d: 120, res: 0.5 };
  const hmW = Math.ceil(HM.w / HM.res),
    hmH = Math.ceil(HM.d / HM.res);
  const hmax = new Float32Array(hmW * hmH);
  const stamp = (x: number, u: number, r: number, h: number, soft = 1, base = 0) => {
    const i0 = Math.floor((x - r - HM.x0) / HM.res),
      i1 = Math.ceil((x + r - HM.x0) / HM.res);
    const j0 = Math.floor((u - r - HM.u0) / HM.res),
      j1 = Math.ceil((u + r - HM.u0) / HM.res);
    for (let j = Math.max(0, j0); j <= Math.min(hmH - 1, j1); j++)
      for (let i = Math.max(0, i0); i <= Math.min(hmW - 1, i1); i++) {
        const cx = HM.x0 + (i + 0.5) * HM.res,
          cu = HM.u0 + (j + 0.5) * HM.res;
        const d = Math.hypot(cx - x, cu - u) / r;
        if (d > 1) continue;
        const v = base + (h - base) * soft * (1 - d * d);
        const k = j * hmW + i;
        if (v > hmax[k]) hmax[k] = v;
      }
  };
  {
    const pa = bodyGeo.attributes.position;
    for (let k = 0; k < pa.count; k++) {
      const x = pa.getX(k),
        y = pa.getY(k),
        u = zF - pa.getZ(k);
      const i = Math.floor((x - HM.x0) / HM.res),
        j = Math.floor((u - HM.u0) / HM.res);
      if (i < 0 || j < 0 || i >= hmW || j >= hmH) continue;
      if (y > hmax[j * hmW + i]) hmax[j * hmW + i] = y;
    }
    for (let j = 0; j < hmH; j++)
      for (let i = 0; i < hmW; i++) {
        const u = HM.u0 + (j + 0.5) * HM.res;
        if (u < 0.8) continue;
        const x = HM.x0 + (i + 0.5) * HM.res;
        if (x < o.x0 - 4 || x > o.x1 + 4) continue;
        hmax[j * hmW + i] = Math.max(hmax[j * hmW + i], topH(x, u) - 0.15);
      }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // placing: each kind of thing has its own list; an occupancy grid keeps the big ones from piling into each other

  type Inst = { p: Vector3; q: Quaternion; s: Vector3; c1: Color; c2: Color; yaw: number };
  const kinds: Record<string, Inst[]> = {};
  const occ = new Map<number, [number, number, number][]>();
  const free = (x: number, z: number, r: number, k = 0.75) => {
    for (let a = Math.floor(x - r - 2); a <= Math.floor(x + r + 2); a++)
      for (let b = Math.floor(z - r - 2); b <= Math.floor(z + r + 2); b++) {
        const l = occ.get(a * 8192 + b);
        if (l) for (const [ox, oz, orr] of l) if (Math.hypot(ox - x, oz - z) < (orr + r) * k) return false;
      }
    return true;
  };
  const take = (x: number, z: number, r: number) => {
    const key = Math.floor(x) * 8192 + Math.floor(z);
    if (!occ.has(key)) occ.set(key, []);
    occ.get(key)!.push([x, z, r]);
  };
    const jitter = (c: Color, k = 0.12) => {
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    return new Color().setHSL((hsl.h + (rnd() - 0.5) * k * 0.3 + 1) % 1, clamp01(hsl.s * (1 + (rnd() - 0.5) * k)), clamp01(hsl.l * (1 + (rnd() - 0.5) * k * 1.5)));
  };
  // palettes, as pairs (body, tips or second colour)
  const PAL: Record<string, [string, string][]> = {
    stag: [
      ["#c9a06a", "#f0ecff"],
      ["#b8905a", "#d0f0ff"],
      ["#a88a60", "#e0c0ff"],
      ["#b86fc9", "#f4d0ff"],
      ["#e48aa8", "#fff0f6"],
      ["#7fb3c9", "#d8f6ff"],
      ["#c8b25a", "#9fe8ff"],
      ["#d98a52", "#ffe2b0"],
      ["#a8c070", "#f0ffc0"],
    ],
    bush: [
      ["#a89060", "#e0f0ff"],
      ["#8a9a58", "#d0ffb0"],
      ["#8a63c8", "#4fd6ff"],
      ["#d6648f", "#ffe0ec"],
      ["#7fbf55", "#e9ffb0"],
      ["#3f9fae", "#b7fff4"],
      ["#c78bdc", "#ffc2f1"],
      ["#d9b04a", "#7ef0ff"],
    ],
    table: [
      ["#c2a46e", "#eaf6ff"],
      ["#a8b878", "#f0ffe0"],
      ["#c98fb5", "#ffeaf6"],
      ["#9ab866", "#f0ffd1"],
      ["#b89870", "#d0f0ff"],
    ],
    brain: [
      ["#b8a060", "#5c7c2f"],
      ["#a8b070", "#5c7c2f"],
      ["#d7b45a", "#5c7c2f"],
      ["#9fc85a", "#4c6a8a"],
      ["#e2905c", "#6a3f2a"],
      ["#c8a7d8", "#5a3f7a"],
      ["#7ecfc0", "#2e5f63"],
      ["#e8d070", "#8a5a30"],
    ],
    boulder: [
      ["#a08a60", "#c6b07a"],
      ["#8a8a5a", "#b8b080"],
      ["#b89a6a", "#d6c07a"],
      ["#9a7fb8", "#cfa9e8"],
      ["#b8c46a", "#e8e07a"],
      ["#d48a7a", "#f0b8a0"],
      ["#7aa8b8", "#b8e0e8"],
    ],
    plates: [
      ["#d07a3c", "#ffd49a"],
      ["#6fbf9a", "#d2fff0"],
      ["#b05f9a", "#ffc0ee"],
      ["#c9b04a", "#fff2a8"],
      ["#7a8fd0", "#cfe0ff"],
    ],
    fan: [
      ["#9a3fb8", "#e08aff"],
      ["#c8326a", "#ff8ab8"],
      ["#e0603a", "#ffb07a"],
      ["#e8b030", "#fff07a"],
      ["#6f3fc8", "#b89aff"],
      ["#d8306a", "#ffa0c0"],
    ],
    tubes: [
      ["#f0c020", "#fff27a"],
      ["#9a4fd0", "#e0b0ff"],
      ["#f07a30", "#ffc080"],
      ["#e85a8a", "#ffb0d0"],
      ["#4fa8e8", "#bfe8ff"],
    ],
    barrel: [
      ["#9a4a48", "#e8906a"],
      ["#8a5a3a", "#f0b080"],
      ["#7a3a5a", "#d08aa0"],
      ["#6a4a7a", "#c0a0e0"],
    ],
    soft: [
      ["#ff4f8a", "#ffd8e8"],
      ["#ff7a3a", "#ffe0c8"],
      ["#c85aff", "#f0d8ff"],
      ["#ffd040", "#fff8d8"],
      ["#ff3a4a", "#ffd0d0"],
    ],
    whips: [
      ["#e8502a", "#ffb060"],
      ["#c83a8a", "#ff90d0"],
      ["#e8c030", "#fff090"],
      ["#8a4ad0", "#d0a0ff"],
    ],
    anemone: [
      ["#5fd070", "#ff4fd0"],
      ["#e8d0a0", "#b0ff70"],
      ["#ff7a9a", "#ffe0f0"],
      ["#70c8ff", "#e8ffff"],
    ],
    grass: [
      ["#4f8a2a", "#b8d050"],
      ["#3a7a3a", "#a0c840"],
      ["#5a8a20", "#d0c860"],
    ],
    urchin: [
      ["#2a1a30", "#6a2a7a"],
      ["#1a1a22", "#3a2a4a"],
      ["#7a1a1a", "#e05a3a"],
    ],
    starfish: [
      ["#e8502a", "#ffb060"],
      ["#3a6ae0", "#80b0ff"],
      ["#d03a5a", "#ffa0a0"],
      ["#e89a30", "#fff0a0"],
    ],
    shell: [
      ["#e8d0b0", "#ff9a8a"],
      ["#d0b090", "#fff0e0"],
    ],
    clam: [
      ["#3a8ae8", "#40ffd0"],
      ["#7a4ae0", "#40d0ff"],
      ["#30b0a0", "#d0ff60"],
    ],
    rubble: [
      ["#d8d0c0", "#c890a0"],
      ["#b8b0a0", "#d0a0b8"],
      ["#c8c0b0", "#a0a878"],
    ],
  };
  const UP = new Vector3(0, 1, 0);
  const put = (kind: string, p: Vector3, scale: Vector3 | number, opts: { up?: Vector3; yaw?: number; r?: number; h?: number; soft?: number } = {}) => {
    const s = typeof scale === "number" ? new Vector3(scale, scale, scale) : scale;
    const yaw = opts.yaw ?? rnd() * TAU;
    const q = new Quaternion().setFromAxisAngle(UP, yaw);
    if (opts.up) q.premultiply(new Quaternion().setFromUnitVectors(UP, opts.up.clone().normalize()));
    // colour by zone: neighbours of a kind mostly share a colour, as stands of one coral do
    const pal = PAL[kind];
    const z = n2(p.x * 0.045, (zF - p.z) * 0.06, kind.length * 3.7 + kind.charCodeAt(0)) * 0.5 + 0.5;
    const pi = rnd() < 0.7 ? Math.min(pal.length - 1, Math.max(0, Math.floor((z * 1.3 - 0.15) * pal.length))) : Math.floor(rnd() * pal.length);
    const [a, b] = pal[pi];
    (kinds[kind] ??= []).push({ p: p.clone(), q, s, c1: jitter(new Color(a)), c2: jitter(new Color(b), 0.08), yaw });
    if (opts.h) stamp(p.x, zF - p.z, opts.r ?? s.x, p.y + opts.h, opts.soft ?? 1, p.y);
  };
  // density along the reef: patches thick and thin, so it is not even
  const lush = (x: number, u: number) => 0.6 + 0.4 * n2(x * 0.05, u * 0.05, 21) + 0.25 * n2(x * 0.17, u * 0.17, 22);
  type S = { p: Vector3; n: Vector3; u: number };
  const slope = surf.filter((s) => s.n.y > 0.45 && s.u > 0.2);
  const foot = surf.filter((s) => s.n.z > 0.4 && s.u < 1.0 && s.p.y > 0.3);
  const anyOf = <V>(a: V[]) => a[Math.floor(rnd() * a.length)];
  const backAt = (x: number, u: number): S => {
    const y = topH(x, u);
    const e = 0.3;
    const gx = (topH(x + e, u) - topH(x - e, u)) / (2 * e),
      gu = (topH(x, u + e) - topH(x, u - e)) / (2 * e);
    return { p: new Vector3(x, y, zF - u), n: new Vector3(-gx, 1, gu).normalize(), u };
  };
  const backPt = (): S | null => {
    const s = backAt(o.x0 + rnd() * L, FINE_U + Math.pow(rnd(), 1.2) * 38);
    return s.p.y > 0.4 ? s : null;
  };
  const slopePt = (): S => anyOf(slope);
  // and each kind grows in stands of its own, so from above the reef is patches, not confetti
  let standSeed = 40;
  const tryPlace = (n: number, from: () => S | null, f: (s: S) => boolean, stands = 0.85) => {
    let made = 0;
    const sd = standSeed++;
    for (let t = 0; t < n * 10 && made < n; t++) {
      const s = from();
      if (!s) continue;
      const stand = smoothJS(-0.3, 0.35, n2(s.p.x * 0.04, s.u * 0.055, sd) + 0.35 * n2(s.p.x * 0.13, s.u * 0.13, sd + 0.5));
      if (rnd() > lush(s.p.x, s.u) * (1 - stands + stands * stand)) continue;
      if (f(s)) made++;
    }
  };
  const per = L / 800; // the counts are for an 800 m reef
  const C = (n: number) => Math.round(n * per);
  const upish = (n: Vector3, k: number) => n.clone().lerp(UP, k);
  // a colony that wants room: kind, how many, from where, its scale range, its radius and height (of scale 1),
  // how close others may come (of the radii), how upright it grows
  const colony = (kind: string, n: number, from: () => S | null, sc: [number, number], r: number, h: number, k: number, up: number, soft = 1, sink = 0.05) =>
    tryPlace(n, from, (s) => {
      const c = sc[0] + (sc[1] - sc[0]) * rnd();
      if (!free(s.p.x, s.p.z, r * c, k)) return false;
      take(s.p.x, s.p.z, r * c);
      const ys = c * (0.8 + 0.4 * rnd());
      put(kind, s.p.clone().addScaledVector(s.n, -sink * c), new Vector3(c * (0.9 + 0.2 * rnd()), ys, c * (0.9 + 0.2 * rnd())), { up: upish(s.n, up), h: h * ys, r: r * c, soft });
      return true;
    });

  // the slope, big things first
  colony("table", C(300), () => { const s = slopePt(); return s.u > 4 ? s : null; }, [1.0, 2.0], 0.85, 0.42, 0.75, 0.85, 0.85, 0.06);
  colony("brain", C(800), slopePt, [0.5, 1.5], 1.0, 0.55, 0.7, 0.5);
  colony("boulder", C(800), slopePt, [0.6, 1.7], 1.0, 0.6, 0.7, 0.5);
  colony("barrel", C(170), slopePt, [0.8, 1.6], 0.55, 1.2, 0.8, 0.85);
  colony("stag", C(2600), slopePt, [1.1, 2.2], 0.7, 0.75, 0.45, 0.75, 0.6);
  colony("bush", C(1700), slopePt, [1.1, 2.0], 0.42, 0.3, 0.5, 0.4);
  colony("plates", C(1200), slopePt, [1.0, 2.0], 0.5, 0.35, 0.45, 0.2);
  colony("tubes", C(800), slopePt, [0.9, 1.8], 0.25, 0.7, 0.45, 0.65);
  colony("soft", C(1000), slopePt, [0.9, 1.9], 0.25, 0.6, 0.4, 0.7);
  colony("whips", C(600), slopePt, [1.0, 1.9], 0.3, 0.9, 0.4, 0.85);
  // sea fans stand square to the current: facing the street, more or less
  tryPlace(C(700), slopePt, (s) => {
    const c = 1.3 + 1.8 * rnd() * (0.5 + 0.5 * smoothJS(2, 12, s.u));
    if (!free(s.p.x, s.p.z, 0.25 * c, 0.5)) return false;
    take(s.p.x, s.p.z, 0.25 * c);
    put("fan", s.p.clone().addScaledVector(s.n, -0.05), new Vector3(c * (0.9 + 0.3 * rnd()), c, c), { yaw: (rnd() - 0.5) * 0.9, up: upish(s.n, 0.85) });
    return true;
  });
  // the foot: shelves of plates out of it, sponges, starfish
  tryPlace(C(650), () => anyOf(foot), (s) => {
    const c = 0.7 + 0.8 * rnd();
    put("plates", s.p.clone().addScaledVector(s.n, -0.12), new Vector3(c, c * 0.6, c), { up: upish(s.n, 0.65) });
    return true;
  });
  tryPlace(C(380), () => anyOf(foot), (s) => {
    put("tubes", s.p.clone().addScaledVector(s.n, -0.05), 0.6 + 0.6 * rnd(), { up: upish(s.n, 0.6) });
    return true;
  });
  // crusts and small heads grown out of the face, half sunk in it, and soft corals hanging off it
  tryPlace(C(520), () => anyOf(foot), (s) => {
    const c = 0.35 + 0.5 * rnd();
    put(rnd() < 0.5 ? "brain" : "boulder", s.p.clone().addScaledVector(s.n, -0.35 * c), new Vector3(c, c * 0.7, c), { up: upish(s.n, 0.3) });
    return true;
  });
  tryPlace(C(300), () => anyOf(foot), (s) => {
    put("soft", s.p.clone().addScaledVector(s.n, -0.05), 0.5 + 0.5 * rnd(), { up: upish(s.n, 0.75) });
    return true;
  });
  // anemones in the open low on the slope
  const anemones: Vector3[] = [];
  tryPlace(C(110), slopePt, (s) => {
    if (s.u > 8) return false;
    const c = 0.9 + 0.9 * rnd();
    if (!free(s.p.x, s.p.z, 0.2 * c, 0.8)) return false;
    take(s.p.x, s.p.z, 0.2 * c);
    put("anemone", s.p.clone(), c, { up: upish(s.n, 0.6) });
    anemones.push(s.p.clone().add(new Vector3(0, 0.16 * c, 0)));
    return true;
  });
  tryPlace(C(90), slopePt, (s) => {
    if (s.u > 10) return false;
    put("clam", s.p.clone().addScaledVector(s.n, -0.04), 0.9 + 0.9 * rnd(), { up: upish(s.n, 0.5) });
    return true;
  });
  const low = surf.filter((q) => q.u < 12);
  for (let t = 0; t < C(700); t++) {
    const s = anyOf(low);
    put("urchin", s.p.clone().addScaledVector(s.n, -0.02), 0.8 + 0.8 * rnd(), { up: s.n });
  }
  for (let t = 0; t < C(160); t++) {
    const s = anyOf(foot);
    put("starfish", s.p.clone().addScaledVector(s.n, 0.0), 0.8 + 0.5 * rnd(), { up: s.n });
  }
  // the back: bigger, sparser, for the view from above
  colony("table", C(320), backPt, [1.0, 2.2], 0.85, 0.42, 0.8, 0.9, 0.85, 0.06);
  colony("brain", C(320), backPt, [0.8, 2.2], 1.0, 0.55, 0.8, 0.6);
  colony("boulder", C(380), backPt, [0.8, 2.4], 1.0, 0.6, 0.8, 0.6);
  colony("stag", C(700), backPt, [1.0, 1.8], 0.7, 0.75, 0.55, 0.8, 0.6);
  colony("bush", C(300), backPt, [1.0, 1.8], 0.42, 0.3, 0.6, 0.5);
  colony("barrel", C(50), backPt, [0.9, 1.6], 0.65, 0.9, 0.8, 0.8);
  colony("plates", C(300), backPt, [1.0, 1.8], 0.5, 0.35, 0.6, 0.3);
  colony("soft", C(220), backPt, [1.0, 1.8], 0.25, 0.6, 0.5, 0.8);
  tryPlace(C(160), backPt, (s) => {
    put("fan", s.p.clone(), 1.2 + 1.4 * rnd(), { yaw: (rnd() - 0.5) * 1.2 });
    return true;
  });
  // the sand in front: rubble thickest at the foot, grass in meadows, starfish, shells, a few urchins
  const sandPt = (umin: number, umax: number) => {
    const u = umin + (umax - umin) * Math.pow(rnd(), 1.6);
    return { p: new Vector3(o.x0 + rnd() * L, 0, zF - u), n: UP.clone(), u };
  };
  for (let t = 0; t < C(2200); t++) {
    const s = sandPt(-1.2, -14);
    if (rnd() > 0.2 + 0.8 * Math.exp(s.u * 0.3)) continue;
    const c = 0.04 + 0.14 * Math.pow(rnd(), 2);
    put("rubble", s.p.clone().add(new Vector3(0, -0.01, 0)), new Vector3(c * (1 + rnd()), c * 0.7, c));
  }
  for (let t = 0; t < C(900); t++) {
    const s = sandPt(-0.8, -16);
    if (rnd() > 0.2 + 0.8 * smoothJS(-0.1, 0.5, n2(s.p.x * 0.06, s.u * 0.1, 31))) continue;
    put("grass", s.p, 0.8 + 0.9 * rnd());
  }
  for (let t = 0; t < C(90); t++) put("starfish", sandPt(-0.8, -10).p, 0.8 + 0.7 * rnd());
  for (let t = 0; t < C(90); t++) put("shell", sandPt(-0.6, -9).p, 0.8 + 0.8 * rnd());
  for (let t = 0; t < C(60); t++) put("urchin", sandPt(-0.7, -6).p, 0.8 + 0.6 * rnd());

  // a row of one of each, out on the sand past the reef's end, to look at
  if (o.zoo) {
    const names = ["stag", "bush", "table", "brain", "boulder", "plates", "fan", "tubes", "barrel", "soft", "whips", "anemone", "grass", "urchin", "starfish", "shell", "clam", "rubble"];
    names.forEach((k, i) => {
      const big = ["stag", "bush", "table", "brain", "boulder", "plates", "fan", "barrel", "soft", "whips", "tubes"].includes(k);
      put(k, new Vector3(o.x1 + 30 + i * 2.6, 0, zF + 2), big ? 1.2 : 3, { yaw: 0.3 });
    });
  }

  // the height map, blurred once into its second channel (for the broad dark among things)
  const hblur = new Float32Array(hmW * hmH);
  {
    const tmp = new Float32Array(hmW * hmH);
    const R = 4;
    for (let j = 0; j < hmH; j++)
      for (let i = 0; i < hmW; i++) {
        let a = 0;
        for (let k = -R; k <= R; k++) a += hmax[j * hmW + Math.min(hmW - 1, Math.max(0, i + k))];
        tmp[j * hmW + i] = a / (2 * R + 1);
      }
    for (let j = 0; j < hmH; j++)
      for (let i = 0; i < hmW; i++) {
        let a = 0;
        for (let k = -R; k <= R; k++) a += tmp[Math.min(hmH - 1, Math.max(0, j + k)) * hmW + i];
        hblur[j * hmW + i] = a / (2 * R + 1);
      }
  }
  const hdata = new Uint16Array(hmW * hmH * 2);
  for (let k = 0; k < hmW * hmH; k++) {
    hdata[k * 2] = DataUtils.toHalfFloat(hmax[k]);
    hdata[k * 2 + 1] = DataUtils.toHalfFloat(hblur[k]);
  }
  const hTex = new DataTexture(hdata, hmW, hmH, RGFormat, HalfFloatType);
  hTex.magFilter = LinearFilter;
  hTex.minFilter = LinearFilter;
  hTex.wrapS = hTex.wrapT = ClampToEdgeWrapping;
  hTex.needsUpdate = true;

  // ---------------------------------------------------------------------------------------------------------------
  // the light

  const uSun = uniform(new Vector3(-0.55, 0.76, 0.34).normalize());
  const uSunCol = uniform(new Color(1.0, 0.94, 0.84).multiplyScalar(0.95));
  const uSky = uniform(new Color(0.32, 0.6, 0.7).multiplyScalar(0.26));
  const uGround = uniform(new Color(0.55, 0.5, 0.4).multiplyScalar(0.3));
  const uCaustic = uniform(1.0);
  const uHaze = uniform(0.011); // per metre, on top of the scene's fog: the water between the eye and the reef
  const uHazeMax = uniform(0.4);
  const water = o.water ?? ((d: any) => mix(vec3(0.01, 0.07, 0.11), vec3(0.06, 0.32, 0.42), pow(smoothstep(-0.6, 1.0, d.y), 1.6))); // eslint-disable-line @typescript-eslint/no-explicit-any
  const tH = texture(hTex);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const heightAt = (p: any) => tH.sample(vec2(p.x.sub(HM.x0).div(HM.w), float(zF).sub(p.z).sub(HM.u0).div(HM.d)));

  // caustics: a tileable interference pattern (after Dave Hoskins' "Tileable Water Caustic"), its clocks whole turns
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const causticTile = Fn(([q]: any[]) => {
    const p = q.mul(TAU).mod(TAU).sub(250.0);
    const i = vec2(p).toVar();
    const c = float(1).toVar();
    const inten = 0.005;
    const K = [-9, -4, -2, 2, 3];
    for (let n = 0; n < 5; n++) {
      const t = uTau.mul(K[n]).add(n * 1.7);
      i.assign(p.add(vec2(cos(t.sub(i.x)).add(sin(t.add(i.y))), sin(t.sub(i.y)).add(cos(t.add(i.x))))));
      const a = p.x.mul(inten);
      const b = sin(i.x.add(t));
      const cc = p.y.mul(inten);
      const d = cos(i.y.add(t));
      c.addAssign(abs(b.mul(d)).div(sqrt(a.mul(a).mul(d.mul(d)).add(cc.mul(cc).mul(b.mul(b)))).add(1e-6)));
    }
    c.divAssign(5);
    c.assign(float(1.17).sub(pow(c, 1.4)));
    return pow(abs(c), 7.0);
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const causticAt = Fn(([p]: any[]) => {
    // where the light came down: follow the ray up to a plane above
    const q = p.xz.sub(uSun.xz.mul(p.y.div(uSun.y)));
    const a = causticTile(vec2(q.x.mul(0.21).add(q.y.mul(0.05)), q.y.mul(0.21).sub(q.x.mul(0.05))));
    const b = causticTile(vec2(q.x.mul(0.083).sub(q.y.mul(0.06)), q.y.mul(0.083).add(q.x.mul(0.06))).add(0.37));
    const dist = length(p.sub(cameraPosition));
    const fade = float(1).sub(smoothstep(70.0, 220.0, dist));
    return a.mul(0.6).add(b.mul(0.55)).mul(fade).add(float(1).sub(fade).mul(0.2));
  });
  // shadow: walk toward the sun over the height map
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shadowAt = Fn(([p, n]: any[]) => {
    const o0 = p.add(n.mul(0.3));
    const occ = float(0).toVar();
    for (const s of [0.35, 0.8, 1.5, 2.6, 4.2, 6.5, 9.5]) {
      const q = o0.add(uSun.mul(s));
      const h = heightAt(q).x;
      occ.assign(max(occ, smoothstep(0.0, 0.6, h.sub(q.y))));
    }
    return float(1).sub(occ.mul(0.88));
  });
  // crevices: how far a point sits below the reef around it, looked for a metre off the surface
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const creviceAt = Fn(([p, n]: any[]) => {
    const q = p.add(n.mul(0.4));
    const h = heightAt(q);
    const below = max(h.y.sub(q.y), 0.0).add(max(h.x.sub(q.y), 0.0).mul(0.6));
    return float(1).sub(clamp(below.mul(0.7), 0.0, 0.8));
  });
  // bumps from a height: turn the normal by how the height changes across the pixel
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bump = (N: any, h: any, k: number | any) => {
    const dpx = dFdx(positionWorld),
      dpy = dFdy(positionWorld);
    const dhx = dFdx(h).mul(k),
      dhy = dFdy(h).mul(k);
    const r1 = cross(dpy, N),
      r2 = cross(N, dpx);
    const det = dot(dpx, r1);
    const grad = sign(det).mul(r1.mul(dhx).add(r2.mul(dhy)));
    return normalize(abs(det).mul(N).sub(grad));
  };
  // how a point of the reef is lit: wrapped sun with its caustics and shadow, light through thin parts, sky and sand
  // light, a soft highlight
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shade = (albedo: any, N: any, ao: any, thin: any = 0, gloss: any = 0.15, wrap = 0.35) => {
    const P = positionWorld;
    const ndl = dot(N, uSun);
    const sh = shadowAt(P, N);
    const cr = creviceAt(P, N);
    const ca = causticAt(P).mul(uCaustic);
    const lit = clamp(ndl.add(wrap).div(1 + wrap), 0.0, 1.0);
    const direct = uSunCol.mul(lit.mul(sh)).mul(ca.mul(1.5).add(0.6));
    const through = uSunCol.mul(max(ndl.negate(), 0.0).mul(0.7).add(0.3)).mul(float(thin).mul(sh.mul(0.6).add(0.4))).mul(ca.mul(0.8).add(0.6)).mul(0.6);
    const sky = mix(uGround, uSky, N.y.mul(0.5).add(0.5)).mul(ao).mul(cr);
    const V = normalize(cameraPosition.sub(P));
    const Hh = normalize(V.add(uSun));
    const spec = pow(max(dot(N, Hh), 0.0), 36.0).mul(gloss).mul(sh).mul(ca.mul(1.5).add(0.5));
    const col = albedo.mul(direct.mul(cr.mul(0.6).add(0.4)).add(sky).add(through)).add(uSunCol.mul(spec));
    // the water's own haze over distance, a little bluer and thicker than the scene's fog, and no more than so much
    const d = P.sub(cameraPosition);
    const k = float(1).sub(T.exp(length(d).mul(uHaze).negate())).mul(uHazeMax);
    return mix(col, water(normalize(d)), k);
  };

  // the per-instance colours and where each thing is (for the sway)
  const aC = attribute("aC", "vec4"); // colour 1, seed
  const aD = attribute("aD", "vec4"); // colour 2, scale
  const aI = attribute("aI", "vec4"); // where, yaw
  const aV = attribute("aV", "vec4"); // tip, ao, part, sway
  const raw = attribute("position", "vec3");
  // the surge: back and forth across the reef and a little along it, every few seconds, the same everywhere but late
  // with distance along x. In world metres: in r187 the instance's place is already in positionLocal when the
  // positionNode is built, so the sway is added to that
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const surge = (w: any, amp: number) => {
    const ph = aI.x.mul(0.11).add(aC.w.mul(2.0));
    const a = sin(uTau.mul(8).add(ph)).mul(0.75).add(sin(uTau.mul(13).add(ph.mul(1.3)).add(1.0)).mul(0.25));
    const b = sin(uTau.mul(11).add(ph.mul(0.7)).add(2.0));
    return vec3(b.mul(0.35), 0, a).mul(w.mul(amp).mul(aD.w));
  };
  const placed = T.positionLocal;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type MatOpts = { color: any; normal?: any; thin?: any; gloss?: any; wrap?: number; ao?: any; side?: boolean; position?: any };
  const reefMat = (m: MatOpts) => {
    const mat = new MeshBasicNodeMaterial();
    if (m.side) mat.side = DoubleSide;
    const N = m.normal ?? normalWorld;
    mat.colorNode = Fn(() => shade(m.color, N, m.ao ?? aV.y, m.thin ?? 0, m.gloss ?? 0.15, m.wrap ?? 0.35))();
    if (m.position) mat.positionNode = m.position;
    return mat;
  };
  const col1 = aC.xyz,
    col2 = aD.xyz;

  // ---------------------------------------------------------------------------------------------------------------
  // the reef rock: a mosaic of crusts and small coral heads (coralline pinks and purples, turf, sponges), each a low
  // dome, cracked between; from far off this is the reef where nothing is drawn on it

  const crust = uniformArray(
    ["#a8707a", "#8a6a8a", "#7a7a48", "#9a8460", "#a87048", "#a89450", "#62805a", "#4a7470", "#6a5a44", "#8a847a", "#b88898", "#6a7498", "#8a7a58", "#7a7466", "#946e6e", "#64703e"].map((h) => new Color(h)),
    "color",
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hash2 = (p: any) => fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cells = Fn(([q]: any[]) => {
    const ip = floor(q),
      fp = fract(q);
    const d1 = float(8).toVar(),
      d2 = float(8).toVar(),
      id = vec2(0).toVar();
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const g = vec2(i, j);
        const r = g.add(hash2(ip.add(g)).mul(0.85)).sub(fp);
        const d = dot(r, r);
        const lt = d.lessThan(d1);
        d2.assign(select(lt, d1, min(d2, d)));
        id.assign(select(lt, ip.add(g), id));
        d1.assign(min(d1, d));
      }
    return T.vec4(sqrt(d1), sqrt(d2), id);
  });
  {
    const P = positionWorld;
    const N0 = normalWorld;
    const big = mx_noise_float(P.mul(0.11));
    const mid = mx_noise_float(P.mul(0.75).add(2.0));
    const mid2 = mx_noise_float(P.mul(1.9).add(5.0));
    const fine = mx_noise_float(P.mul(13.0));
    const pores = abs(mx_noise_float(P.mul(34.0)));
    // rock, its crevices dark
    const rock = mix(vec3(0.34, 0.3, 0.24), vec3(0.48, 0.42, 0.32), mid2.mul(0.5).add(0.5));
    // turf on what faces up, coralline pink and purple on what faces out, and patches of encrusting colour
    const up = smoothstep(0.5, 0.95, N0.y);
    const turf = mix(vec3(0.26, 0.3, 0.14), vec3(0.4, 0.38, 0.18), fine.mul(0.5).add(0.5));
    const coralline = mix(vec3(0.6, 0.34, 0.42), vec3(0.46, 0.32, 0.5), big.mul(0.5).add(0.5));
    const idx = int(floor(fract(big.mul(2.7).add(mid.mul(0.6)).add(3.0)).mul(15.99)));
    const patch = crust.element(idx);
    const patchOn = smoothstep(0.15, 0.35, mid2.add(mid.mul(0.5)));
    const base = mix(mix(rock, coralline, smoothstep(-0.2, 0.3, mid).mul(float(1).sub(up)).mul(0.75)), turf, up.mul(smoothstep(-0.3, 0.3, mid.negate())).mul(0.75));
    const c0 = mix(base, patch, patchOn.mul(0.7));
    const crev = smoothstep(-0.6, 0.0, mid.add(mid2.mul(0.5)).add(fine.mul(0.15)));
    const h = mid.mul(0.35).add(mid2.mul(0.25)).add(fine.mul(0.08)).add(pores.mul(0.05)).add(patchOn.mul(0.08));
    const N = bump(N0, h, 0.5);
    // down at the sand the rock is sandy
    const sandy = smoothstep(0.45, 0.0, P.y);
    const c = mix(c0.mul(pores.mul(0.2).add(0.85)).mul(crev.mul(0.55).add(0.45)), vec3(0.55, 0.5, 0.4), sandy.mul(0.7));
    group.add(new Mesh(bodyGeo, reefMat({ color: c, normal: N, ao: float(1), gloss: 0.08 })));
  }

  // the sand bed under and round the reef, fading out to the ocean's own sand far off
  {
    const W0 = o.x0 - 260,
      W1 = o.x1 + 260;
    const geo = new PlaneGeometry(W1 - W0, 440, 64, 16).rotateX(-Math.PI / 2).translate((W0 + W1) / 2, 0.03, zF - 60);
    const P = positionWorld;
    const p2 = P.xz;
    const nn = mx_noise_float(vec3(p2.mul(0.06), 1.0));
    const warp = mx_noise_float(vec3(p2.mul(0.25), 3.0));
    // ripples, running along the reef, bending
    const rip = sin(p2.x.mul(0.35).add(p2.y.mul(2.6)).add(warp.mul(2.2)).add(nn.mul(5.0)));
    const rip2 = sin(p2.x.mul(1.9).sub(p2.y.mul(4.1)).add(warp.mul(3.0)));
    const grain = mx_noise_float(vec3(p2.mul(14.0), 2.0));
    const h = rip.mul(0.5).add(rip2.mul(0.12)).add(grain.mul(0.05));
    const N = bump(vec3(0, 1, 0), h, 0.06);
    // how near the reef: the bed's own look there, the ocean's sand far off (ocean.ts, its formula and light)
    const u = float(zF).sub(P.z);
    const nearX = smoothstep(float(o.x0 - 220), float(o.x0 - 40), P.x).mul(smoothstep(float(o.x1 + 220), float(o.x1 + 40), P.x));
    const near = nearX.mul(smoothstep(-170.0, -40.0, u)).mul(smoothstep(260.0, 90.0, u));
    const patches = smoothstep(0.1, 0.6, mx_noise_float(vec3(p2.mul(0.09), 5.0)).add(nn.mul(0.3)));
    const debris = smoothstep(0.55, 0.85, mx_noise_float(vec3(p2.mul(3.0), 7.0))).mul(smoothstep(-9.0, -1.0, u));
    const col0 = mix(vec3(0.5, 0.45, 0.35), vec3(0.6, 0.55, 0.44), rip.mul(0.25).add(0.5).add(grain.mul(0.2)));
    const col1s = mix(col0, vec3(0.34, 0.34, 0.24), patches.mul(0.35));
    const col = mix(col1s, vec3(0.66, 0.62, 0.56), debris.mul(0.5));
    const on = mx_noise_float(vec3(p2.mul(0.004), 0)).mul(0.5).add(0.5);
    const orip = sin(p2.x.mul(0.09).add(p2.y.mul(0.03)).add(on.mul(6.0))).mul(0.5).add(0.5);
    const oceanSand = mix(vec3(0.12, 0.14, 0.12), vec3(0.2, 0.2, 0.17), orip.mul(0.5).add(on.mul(0.5)));
    const oceanLit = oceanSand.mul(vec3(0.75, 0.95, 1.0).mul((3.2 * 0.97) / Math.PI).add(vec3(0.35, 0.65, 0.8).mul(1.4 / Math.PI)));
    const oc = abs(mx_noise_float(vec3(p2.mul(0.012), uSec.mul(0.25)))).oneMinus();
    const oceanGlint = vec3(0.25, 0.6, 0.65).mul(pow(oc, 10.0).mul(0.35));
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = Fn(() => mix(oceanLit.add(oceanGlint), shade(col, N, float(1), 0, 0.05, 0.1), near))();
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -4;
    group.add(new Mesh(geo, mat));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // the things' looks

  const rp = raw; // rest position, in the thing's own metres
  const seed = aC.w;
  const tip = aV.x,
    part = aV.z;
  const mats: Record<string, MeshBasicNodeMaterial> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const polyps = (k: number) => mx_noise_float(rp.mul(k).add(seed.mul(50.0)));
  {
    const h = polyps(70);
    const c = mix(col1, col2, smoothstep(0.2, 1.0, tip)).mul(h.mul(0.12).add(0.95));
    mats.stag = reefMat({ color: c, normal: bump(normalWorld, h, 0.004), gloss: 0.12, wrap: 0.45 });
  }
  {
    const h = polyps(90);
    const c = mix(col1, col2, smoothstep(0.0, 0.9, tip)).mul(h.mul(0.1).add(0.95));
    mats.bush = reefMat({ color: c, normal: bump(normalWorld, h, 0.003), gloss: 0.12, wrap: 0.45 });
  }
  {
    // the top a pile of tiny branch ends, the rim pale, below dark
    const dots = sin(rp.x.mul(160.0).add(sin(rp.z.mul(37.0)))).mul(sin(rp.z.mul(160.0).add(sin(rp.x.mul(41.0)))));
    const ring = sin(length(rp.xz).mul(45.0)).mul(0.5).add(0.5);
    const top = mix(col1, col1.mul(0.6).add(col2.mul(0.5)), smoothstep(0.8, 1.0, tip)).mul(dots.mul(0.08).add(ring.mul(0.06)).add(0.92));
    // below: the plate's own colour, a little darker, the sun coming through its thin edge and the sand's light up under it
    const c = mix(col1.mul(0.8).add(col2.mul(0.1)), top, part);
    mats.table = reefMat({ color: c, normal: bump(normalWorld, dots.mul(0.5).add(ring), 0.004), gloss: 0.1, thin: 0.45, wrap: 0.5 });
  }
  {
    // meandering valleys: the contour lines of a smooth noise field
    const q = rp.mul(3.0).add(seed.mul(30.0));
    const w1 = mx_noise_float(q.mul(0.9));
    const w2 = mx_noise_float(q.mul(1.1).add(9.0));
    const lab = sin(rp.x.mul(55.0).add(rp.z.mul(19.0)).add(w1.mul(14.0)).add(sin(rp.y.mul(30.0).add(w2.mul(8.0))).mul(3.0)));
    // the valleys fade to their mean where they get finer than a pixel, or they shimmer
    const ridge = mix(float(0.55), smoothstep(-0.4, 0.6, lab), clamp(float(1.6).sub(T.fwidth(lab).mul(0.9)), 0.0, 1.0));
    const valley = col1.mul(0.62).add(col2.mul(0.12));
    const blot = mx_noise_float(rp.mul(2.0).add(seed.mul(9.0))).mul(0.1).add(1.0);
    const c = mix(valley, col1, ridge).mul(blot).mul(mx_noise_float(rp.mul(40.0)).mul(0.06).add(0.97));
    mats.brain = reefMat({ color: c, normal: bump(normalWorld, ridge, 0.018), gloss: 0.2, wrap: 0.15 });
  }
  {
    const pores = abs(mx_noise_float(rp.mul(30.0).add(seed.mul(20.0))));
    const knobs = mx_noise_float(rp.mul(7.0).add(seed.mul(5.0)));
    const blot = smoothstep(-0.1, 0.5, mx_noise_float(rp.mul(1.3).add(seed.mul(10.0))));
    const c = mix(col1, col2, blot.mul(0.35)).mul(pores.mul(0.25).add(0.82)).mul(knobs.mul(0.12).add(1.0));
    mats.boulder = reefMat({ color: c, normal: bump(normalWorld, pores.mul(0.4).add(knobs), 0.025), gloss: 0.1, wrap: 0.15 });
  }
  {
    const rings = sin(tip.mul(70.0).add(mx_noise_float(rp.mul(6.0)).mul(3.0))).mul(0.5).add(0.5);
    const c = mix(col1, col2, smoothstep(0.7, 1.0, tip)).mul(rings.mul(0.12).add(0.9));
    mats.plates = reefMat({ color: c, normal: bump(normalWorld, rings, 0.004), thin: 0.6, side: true, wrap: 0.5, position: placed.add(surge(aV.w, 0.03)) });
  }
  {
    const web = part.greaterThan(1.5);
    const c = mix(col1, col2, smoothstep(0.3, 1.0, tip)).mul(select(web, float(0.8), float(1)));
    // the fan leans with the surge from its foot, the edge more
    const m = reefMat({ color: c, thin: 1.0, side: true, gloss: 0.05, wrap: 0.6, position: placed.add(surge(aV.w.mul(aV.w), 0.09)) });
    const q = rp.xy.mul(24.0);
    const cl = cells(q.add(seed.mul(13.0)));
    const e = cl.y.sub(cl.x);
    const fw = T.fwidth(q.x).add(T.fwidth(q.y));
    const strand = smoothstep(fw.add(0.09), max(float(0.09).sub(fw), 0.0), e);
    const cover = mix(strand, float(0.4), smoothstep(0.15, 0.6, fw));
    const dither = fract(sin(dot(T.screenCoordinate.xy, vec2(12.9898, 78.233))).mul(43758.5453));
    m.opacityNode = select(web, select(cover.greaterThan(dither), float(1), float(0)), float(1));
    m.alphaTest = 0.5;
    mats.fan = m;
  }
  {
    const pores = abs(mx_noise_float(rp.mul(40.0).add(seed.mul(9.0))));
    const outer = mix(col1, col2, smoothstep(0.85, 1.0, tip)).mul(pores.mul(0.3).add(0.8));
    const c = mix(outer, col1.mul(0.22), part);
    mats.tubes = reefMat({ color: c, normal: bump(normalWorld, pores, 0.006), side: true, thin: 0.3, wrap: 0.45, position: placed.add(surge(aV.w, 0.03)) });
  }
  {
    const ang = T.atan(rp.z, rp.x);
    const ridges = smoothstep(0.2, 0.9, abs(sin(ang.mul(9.0).add(mx_noise_float(rp.mul(3.0)).mul(2.5)).add(rp.y.mul(2.0)))));
    const knobs = abs(mx_noise_float(rp.mul(22.0)));
    const c = mix(col1.mul(ridges.mul(0.35).add(0.65)).mul(knobs.mul(0.2).add(0.9)), col1.mul(0.4), part);
    mats.barrel = reefMat({ color: c, normal: bump(normalWorld, ridges.add(knobs.mul(0.3)), 0.02), side: true, gloss: 0.06 });
  }
  {
    const c = mix(col2, col1, part);
    mats.soft = reefMat({ color: c, thin: mix(0.6, 0.35, part), wrap: 0.7, gloss: 0.1, position: placed.add(surge(aV.w, 0.08)) });
  }
  {
    const c = mix(col1, col2, smoothstep(0.6, 1.0, tip));
    mats.whips = reefMat({ color: c, thin: 0.4, wrap: 0.5, position: placed.add(surge(aV.w, 0.15)) });
  }
  {
    // tentacles from the base colour to bright tips, the column dark
    const t = smoothstep(0.7, 1.0, tip);
    const tent = mix(col1, col2, t);
    const c = select(part.lessThan(0.5), col1, select(part.lessThan(1.5), tent, col1.mul(0.4).add(col2.mul(0.1))));
    // the tentacles writhe: the surge plus each its own wiggle
    const wig = vec3(sin(uTau.mul(23).add(rp.x.mul(60.0))), 0, cos(uTau.mul(19).add(rp.z.mul(60.0)))).mul(aV.w.mul(0.025).mul(aD.w));
    mats.anemone = reefMat({ color: c, thin: 0.5, wrap: 0.7, gloss: 0.3, position: placed.add(surge(aV.w, 0.05)).add(wig) });
  }
  {
    const c = mix(col1, col2, tip).mul(sin(rp.y.mul(300.0)).mul(0.03).add(0.97));
    mats.grass = reefMat({ color: c, thin: 0.7, side: true, wrap: 0.5, position: placed.add(surge(aV.w, 0.12)) });
  }
  mats.urchin = reefMat({ color: mix(col1, col2, tip.mul(0.7)), gloss: 0.5 });
  {
    const dots = smoothstep(0.35, 0.6, abs(mx_noise_float(rp.mul(90.0).add(seed.mul(7.0)))));
    mats.starfish = reefMat({ color: mix(col1, col2, dots.mul(0.6)), normal: bump(normalWorld, dots, 0.003), wrap: 0.4 });
  }
  {
    const bands = sin(tip.mul(60.0)).mul(0.5).add(0.5);
    mats.shell = reefMat({ color: mix(col1, col1.mul(0.55).add(vec3(0.15, 0.08, 0.03)), bands.mul(0.5)), gloss: 0.4 });
  }
  {
    const spots = smoothstep(0.2, 0.5, abs(mx_noise_float(rp.mul(55.0))));
    const mantle = mix(col2, col1, spots).mul(1.1);
    const valve = vec3(0.62, 0.6, 0.55).mul(sin(rp.x.mul(80.0)).mul(0.1).add(0.9));
    mats.clam = reefMat({ color: select(part.greaterThan(0.5), mantle, valve), side: true, gloss: 0.45, thin: part.mul(0.3) });
  }
  {
    const n = mx_noise_float(rp.mul(6.0).add(seed.mul(13.0)));
    mats.rubble = reefMat({ color: mix(col1, col2, smoothstep(0.0, 0.5, n).mul(0.6)).mul(0.85), normal: bump(normalWorld, n, 0.02) });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // the things' meshes: near and far, filled for each camera that draws them

  // kind: [near geometry, far geometry or none, nearer than this is near (m), farther than this is not drawn (m)]
  const tiers: Record<string, [BufferGeometry, BufferGeometry | null, number, number]> = {
    stag: [branching(0.31, "stag").geo, branching(0.31, "stag", true).geo, 45, 300],
    bush: [branching(0.77, "bush").geo, branching(0.77, "bush", true).geo, 35, 200],
    table: [table(0.2), table(0.2, true), 45, 360],
    brain: [dome(0.5, false), dome(0.5, false, true), 45, 360],
    boulder: [dome(0.9, true), dome(0.9, true, true), 45, 360],
    plates: [plates(0.4), plates(0.4, true), 40, 260],
    fan: [fan(0.66), fan(0.66, true), 50, 330],
    tubes: [tubes(0.13), tubes(0.13, true), 40, 240],
    barrel: [barrel(0.4), barrel(0.4, true), 45, 330],
    soft: [softTree(0.71), softTree(0.71, true), 40, 240],
    whips: [whips(0.23), whips(0.23, true), 40, 240],
    anemone: [anemone(0.52), null, 70, 70],
    grass: [grass(0.18), null, 80, 80],
    urchin: [urchin(0.6), null, 60, 60],
    starfish: [starfish(0.3), null, 60, 60],
    shell: [shell(0.1), null, 50, 50],
    clam: [clam(0.2), null, 70, 70],
    rubble: [lump(0.8, 1, 0.4), null, 70, 70],
  };
  type Tier = { list: Inst[]; near: InstancedMesh; far: InstancedMesh | null; dNear: number; dFar: number; M: Float32Array; A: Float32Array; S: Float32Array };
  const drawn: Tier[] = [];
  const m4 = new Matrix4();
  const mk = (geo: BufferGeometry, mat: MeshBasicNodeMaterial, n: number, name: string) => {
    const g = geo.clone();
    for (const a of ["aC", "aD", "aI"]) {
      const at = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
      at.setUsage(DynamicDrawUsage);
      g.setAttribute(a, at);
    }
    const mesh = new InstancedMesh(g, mat, n);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.name = name;
    return mesh;
  };
  for (const [kind, list] of Object.entries(kinds)) {
    const [gN, gF, dNear, dFar] = tiers[kind];
    const n = list.length;
    const M = new Float32Array(n * 16),
      A = new Float32Array(n * 12),
      S = new Float32Array(n * 4);
    gN.computeBoundingSphere();
    const bs = gN.boundingSphere!;
    const c = new Vector3();
    list.forEach((it, k) => {
      m4.compose(it.p, it.q, it.s);
      m4.toArray(M, k * 16);
      A.set([it.c1.r, it.c1.g, it.c1.b, rnd(), it.c2.r, it.c2.g, it.c2.b, (it.s.x + it.s.y + it.s.z) / 3, it.p.x, it.p.y, it.p.z, it.yaw], k * 12);
      c.copy(bs.center).applyMatrix4(m4);
      S.set([c.x, c.y, c.z, bs.radius * Math.max(it.s.x, it.s.y, it.s.z) * 1.1], k * 4);
    });
    const t: Tier = { list, near: mk(gN, mats[kind], n, kind), far: gF ? mk(gF, mats[kind], n, kind + "-far") : null, dNear, dFar, M, A, S };
    drawn.push(t);
    group.add(t.near);
    if (t.far) group.add(t.far);
  }
  // sort the things into the near and far meshes for a camera; done again only when a different camera (or this one
  // moved) draws
  const frustum = new Frustum();
  const pv = new Matrix4();
  const sph = new Sphere();
  let lastKey = "";
  const selected = { near: 0, far: 0, tris: 0, scale: 1, farScale: 1 };
  const TRI_BUDGET = o.triBudget ?? 950_000; // the coral's, not counting the rock (about 230k) and the fish
  const fill = (camera: Camera) => {
    const e = camera.matrixWorld.elements,
      pe = camera.projectionMatrix.elements;
    const key = `${e[12].toFixed(3)},${e[13].toFixed(3)},${e[14].toFixed(3)},${e[8].toFixed(4)},${e[9].toFixed(4)},${e[10].toFixed(4)},${e[4].toFixed(4)},${pe[0].toFixed(4)},${pe[5].toFixed(4)},${pe[8].toFixed(4)},${pe[9].toFixed(4)}`;
    if (key === lastKey) return;
    lastKey = key;
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    const cx = e[12],
      cy = e[13],
      cz = e[14];
    selected.near = selected.far = selected.tris = 0;
    // a budget of triangles for the coral: where the eye sees too many near ones (along the reef, low), the near ring
    // shrinks until they fit
    const tri = (m: InstancedMesh | null) => (m ? (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3 : 0);
    const estimate = (sc: number, sf: number) => {
      let tris = 0;
      for (const t of drawn) {
        const dN2 = (t.dNear * sc) ** 2,
          dF2 = (t.dFar * sf) ** 2;
        const tn = tri(t.near),
          tf = t.far ? tri(t.far) : tn;
        for (let k = 0; k < t.list.length; k++) {
          const d2 = (t.S[k * 4] - cx) ** 2 + (t.S[k * 4 + 1] - cy) ** 2 + (t.S[k * 4 + 2] - cz) ** 2;
          if (d2 > dF2) continue;
          sph.center.set(t.S[k * 4], t.S[k * 4 + 1], t.S[k * 4 + 2]);
          sph.radius = t.S[k * 4 + 3];
          if (!frustum.intersectsSphere(sph)) continue;
          tris += d2 < dN2 || !t.far ? tn : tf;
        }
      }
      return tris;
    };
    // first the near ring shrinks, then (once it is small) the far one
    let sc = 1,
      sf = 1;
    for (let it = 0; it < 8; it++) {
      const tris = estimate(sc, sf);
      if (tris <= TRI_BUDGET) break;
      const k = Math.max(0.6, Math.sqrt(TRI_BUDGET / tris) * 0.95);
      if (sc > 0.4) sc = Math.max(0.4, sc * k);
      else sf *= k;
    }
    selected.scale = sc;
    selected.farScale = sf;
    for (const t of drawn) {
      let nN = 0,
        nF = 0;
      const nm = t.near.instanceMatrix.array as Float32Array;
      const fm = t.far ? (t.far.instanceMatrix.array as Float32Array) : null;
      const na = [t.near.geometry.attributes.aC.array, t.near.geometry.attributes.aD.array, t.near.geometry.attributes.aI.array] as Float32Array[];
      const fa = t.far ? ([t.far.geometry.attributes.aC.array, t.far.geometry.attributes.aD.array, t.far.geometry.attributes.aI.array] as Float32Array[]) : null;
      const n = t.list.length;
      const dN2 = (t.dNear * sc) ** 2,
        dF2 = (t.dFar * sf) ** 2;
      for (let k = 0; k < n; k++) {
        const sx = t.S[k * 4],
          sy = t.S[k * 4 + 1],
          sz = t.S[k * 4 + 2];
        const d2 = (sx - cx) ** 2 + (sy - cy) ** 2 + (sz - cz) ** 2;
        if (d2 > dF2) continue;
        sph.center.set(sx, sy, sz);
        sph.radius = t.S[k * 4 + 3];
        if (!frustum.intersectsSphere(sph)) continue;
        const near = d2 < dN2 || !t.far;
        const j = near ? nN++ : nF++;
        const mm = near ? nm : fm!;
        const aa = near ? na : fa!;
        mm.set(t.M.subarray(k * 16, k * 16 + 16), j * 16);
        aa[0].set(t.A.subarray(k * 12, k * 12 + 4), j * 4);
        aa[1].set(t.A.subarray(k * 12 + 4, k * 12 + 8), j * 4);
        aa[2].set(t.A.subarray(k * 12 + 8, k * 12 + 12), j * 4);
      }
      const flag = (m: InstancedMesh, count: number) => {
        m.count = count;
        if (!count) return;
        const im = m.instanceMatrix;
        im.clearUpdateRanges();
        im.addUpdateRange(0, count * 16);
        im.needsUpdate = true;
        for (const a of ["aC", "aD", "aI"]) {
          const at = m.geometry.attributes[a] as InstancedBufferAttribute;
          at.clearUpdateRanges();
          at.addUpdateRange(0, count * 4);
          at.needsUpdate = true;
        }
      };
      flag(t.near, nN);
      if (t.far) flag(t.far, nF);
      selected.near += nN;
      selected.far += nF;
      selected.tris += nN * (t.near.geometry.index!.count / 3) + (t.far ? nF * (t.far.geometry.index!.count / 3) : 0);
    }
  };
  for (const t of drawn) {
    t.near.onBeforeRender = (_r, _s, camera) => fill(camera);
    if (t.far) t.far.onBeforeRender = (_r, _s, camera) => fill(camera);
  }

  // the fish
  const fish = o.fish === false ? null : makeReefFish({ x0: o.x0, x1: o.x1, zFace: zF, period: o.period, topH, anemones, shade, uTau });
  if (fish) for (const m of fish.meshes) group.add(m);

  const counts = Object.fromEntries(drawn.map((t) => [t.near.name, t.list.length]));
  return {
    group,
    stats: { counts, things: drawn.reduce((a, t) => a + t.list.length, 0), bodyTris: bodyGeo.index!.count / 3, fish: fish ? fish.count : 0, selected, fishTris: () => (fish ? fish.drawn() : 0) },
    light: { sun: uSun, sunColor: uSunCol, sky: uSky, ground: uGround, caustic: uCaustic, haze: uHaze, hazeMax: uHazeMax },
    // the reef's height at a point (body only)
    heightAt: (x: number, z: number) => topH(x, zF - z),
    update(sec: number) {
      uSec.value = sec;
      uTau.value = ((((sec % o.period) + o.period) % o.period) / o.period) * TAU;
    },
  };
}
