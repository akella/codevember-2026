// A late-sixties fastback, built in code: long hood, short deck, the roof falling in one line to a kamm tail.
//
// The body is one smooth parametric surface P(x, seg, t): x runs along the car (front +x), and each station is a
// cross-section made of segments (floor, side, shoulder, belt deck, glass side, roof corner, roof/hood) whose sizes
// follow smooth curves in x. It is meshed on a grid whose columns are "keys", lines of x that may vary from row to
// row, so the edges of every window, gap and wheel arch lie exactly on grid lines: each cell of the grid is then wholly
// paint, glass, chrome, gap or a hole. Normals come from the surface itself (finite differences inside each patch), so
// shading is smooth where the surface is and sharp at creases (the cowl, the belt line).
//
// One BufferGeometry, groups in `ROLES` order, all in the car's own frame (metres, forward +x, up +y, ground y = 0).
import * as TSL from "three/tsl";
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DataUtils,
  DoubleSide,
  EquirectangularReflectionMapping,
  ExtrudeGeometry,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Path,
  PlaneGeometry,
  RGBAFormat,
  Shape,
  ShapeGeometry,
  ShapeUtils,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three/webgpu";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, float, mix, max, pow, dot, smoothstep, uv, uniform, abs, sin, length, fract } = T;

// ---------------------------------------------------------------------------------------------------------------------
// the sky the car reflects (golden hour, a low warm sun): the same formula on the CPU (for the reflection map) and in TSL

export const SUN_DIR = new Vector3(-0.75, 0.58, 0.33).normalize(); // the city's sun

const HORIZON = [0.95, 0.76, 0.58];
const ZENITH = [0.24, 0.42, 0.75];
const GLOW = [1.0, 0.62, 0.32];
const HAZE = [0.52, 0.44, 0.37];
const ASPHALT = [0.075, 0.07, 0.065];

/** The analytic sky as a TSL node: `dir` a normalised world direction, `sun` a vec3 node or uniform. */
export const skyColor = (dir: any, sun: any = uniform(SUN_DIR.clone())) =>
  Fn(() => {
    const y = dir.y;
    const up = max(y, 0.0);
    const s = mix(vec3(...HORIZON), vec3(...ZENITH), pow(up, 0.5)).toVar();
    const mu = max(dot(dir, sun), 0.0);
    s.addAssign(vec3(...GLOW).mul(pow(mu, 10.0).mul(0.6).add(pow(mu, 300.0).mul(1.2))));
    const ground = mix(vec3(...HAZE), vec3(...ASPHALT), smoothstep(0.0, 0.12, y.negate()));
    return mix(s, ground, smoothstep(0.0015, -0.0015, y));
  })();

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The reflection map: the sky above, a skyline of low buildings at the horizon, the road below; HDR, equirectangular. */
export function makeSkyTexture(sun = SUN_DIR, w = 1024, h = 512) {
  const data = new Uint16Array(w * h * 4);
  const tex = new DataTexture(data, w, h, RGBAFormat, HalfFloatType);
  tex.mapping = EquirectangularReflectionMapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  const fill = (sd: Vector3) => {
    const sunAz = Math.atan2(sd.z, sd.x);
    const c = [0, 0, 0];
    for (let j = 0; j < h; j++) {
      const v = (j + 0.5) / h;
      const el = (v - 0.5) * Math.PI;
      const dy = Math.sin(el);
      const ce = Math.cos(el);
      for (let i = 0; i < w; i++) {
        const u = (i + 0.5) / w;
        const az = (u - 0.5) * 2 * Math.PI;
        const dx = Math.cos(az) * ce;
        const dz = Math.sin(az) * ce;
        if (dy >= 0) {
          const k = Math.sqrt(dy);
          for (let q = 0; q < 3; q++) c[q] = HORIZON[q] + (ZENITH[q] - HORIZON[q]) * k;
          const mu = Math.max(dx * sd.x + dy * sd.y + dz * sd.z, 0);
          const g = Math.pow(mu, 10) * 0.6 + Math.pow(mu, 300) * 1.2 + (mu > 0.99996 ? 60 : 0);
          for (let q = 0; q < 3; q++) c[q] += GLOW[q] * g;
          // a skyline: blocks of building, lit when they face the sun (that is, when they stand away from it)
          const cell = Math.floor(((az + Math.PI) / (2 * Math.PI)) * 160);
          const r = hash1(cell);
          const top = 0.02 + 0.12 * r * r * (0.4 + 0.6 * hash1(cell + 17)) + (r > 0.9 ? 0.12 * hash1(cell + 3) : 0);
          if (el < top) {
            const lit = Math.max(0, -Math.cos(az - sunAz));
            const f = 0.5 + 0.5 * hash1(cell + 5);
            const base = [0.07, 0.075, 0.09];
            const warm = [0.85, 0.6, 0.42];
            const haze = 0.1 + 0.25 * (1 - el / top) * (1 - el / top);
            for (let q = 0; q < 3; q++) c[q] = (base[q] + warm[q] * lit * 0.5) * f * (1 - haze) + HORIZON[q] * haze;
            // rows of windows catching the light
            const win = (Math.floor(el * 900) % 3 === 0 ? 1 : 0) * (Math.floor(az * 1200) % 4 === 0 ? 1 : 0);
            if (win) for (let q = 0; q < 3; q++) c[q] *= 1.0 + lit * 1.2;
          }
        } else {
          const t = Math.min(1, Math.max(0, -dy / 0.12));
          const s = t * t * (3 - 2 * t);
          for (let q = 0; q < 3; q++) c[q] = HAZE[q] + (ASPHALT[q] - HAZE[q]) * s;
        }
        const o = (j * w + i) * 4;
        data[o] = DataUtils.toHalfFloat(c[0]);
        data[o + 1] = DataUtils.toHalfFloat(c[1]);
        data[o + 2] = DataUtils.toHalfFloat(c[2]);
        data[o + 3] = DataUtils.toHalfFloat(1);
      }
    }
    tex.needsUpdate = true;
  };
  fill(sun);
  return Object.assign(tex, { setSun: (s: Vector3) => fill(s) });
}

// ---------------------------------------------------------------------------------------------------------------------
// dimensions (metres)

const XF = 2.35; // front face
const XR = -2.35; // tail panel
const RCF = 0.13; // plan-view rounding of the front corners
const RCR = 0.13;
export const FRONT_AXLE = 1.42;
export const REAR_AXLE = -1.33; // wheelbase 2.75
export const WHEEL_R = 0.33;
export const TRACK = 0.765; // half track, wheel centre plane
const AR = 0.378; // wheel arch radius
const AY = 0.343; // arch centre height
const COWL = 0.5; // windshield base (a crease)
const RS = 0.04; // shoulder radius
const RF = 0.035; // roof corner radius
const TUCKB = 0.07; // how far the side tucks under at the rocker
const TUCKT = 0.016; // and in at the top
const YC = 0.9; // the character crease along the side, as a fraction of the side's height
const KC = 0.05; // how far the side above it leans in

// monotone cubic through points (Fritsch-Carlson), clamped outside
function mono(pts: number[][]) {
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// all these are functions of x, sorted by x
const Wsp = mono([
  [-2.35, 0.905],
  [-2.0, 0.925],
  [-1.33, 0.935],
  [-0.75, 0.912],
  [0, 0.904],
  [0.6, 0.908],
  [1.42, 0.917],
  [2.0, 0.912],
  [2.35, 0.905],
]);
const Hsp = mono([
  [-2.35, 0.93],
  [-2.0, 0.925],
  [-1.33, 0.905],
  [-0.6, 0.875],
  [0, 0.865],
  [0.5, 0.858],
  [1.42, 0.83],
  [2.0, 0.815],
  [2.35, 0.8],
]);
const Bsp = mono([
  [-2.35, 0.26],
  [-2.0, 0.25],
  [-1.33, 0.22],
  [-0.6, 0.2],
  [0.8, 0.2],
  [1.42, 0.225],
  [2.1, 0.24],
  [2.35, 0.235],
]);
const Thood = mono([
  [0.5, 0.91],
  [1.0, 0.882],
  [1.6, 0.855],
  [2.0, 0.84],
  [2.35, 0.826],
]);
const Tcab = mono([
  [-2.35, 0.992],
  [-2.3, 0.986],
  [-2.2, 0.968],
  [-2.05, 0.972],
  [-1.92, 0.992],
  [-1.7, 1.055],
  [-1.4, 1.125],
  [-1.1, 1.195],
  [-0.8, 1.255],
  [-0.55, 1.29],
  [-0.36, 1.302],
  [-0.22, 1.298],
  [-0.14, 1.285],
  [-0.08, 1.262],
  [0.1, 1.16],
  [0.3, 1.04],
  [0.5, 0.91],
]);
// greenhouse rise at the side, belt to roof edge
const GHsp = mono([
  [-2.35, 0],
  [-2.12, 0],
  [-2.0, 0.018],
  [-1.75, 0.088],
  [-1.4, 0.182],
  [-1.0, 0.282],
  [-0.6, 0.362],
  [-0.36, 0.376],
  [-0.12, 0.364],
  [0.19, 0.18],
  [0.5, 0],
]);
// how far the roof edge sits in from the belt (tumblehome)
const INsp = mono([
  [-2.35, 0],
  [-2.1, 0],
  [-1.85, 0.04],
  [-1.5, 0.1],
  [-1.0, 0.145],
  [-0.4, 0.155],
  [-0.12, 0.165],
  [0.5, 0],
]);

type Station = { x: number; W: number; H: number; Hs: number; B: number; Hd: number; T: number; Te: number; Bw: number; Cw: number };

function station(x: number): Station {
  let f = 0;
  let rh = 0;
  let rb = 0.04;
  if (x > XF - RCF) {
    const u = Math.min(1, (x - (XF - RCF)) / RCF);
    f = 1 - Math.sqrt(Math.max(0, 1 - u * u));
    rh = 0.045;
  } else if (x < XR + RCR) {
    const u = Math.min(1, (XR + RCR - x) / RCR);
    f = 1 - Math.sqrt(Math.max(0, 1 - u * u));
    rh = 0.015;
  }
  const rc = x > 0 ? RCF : RCR;
  const W = Wsp(x) - rc * f;
  const H = Hsp(x) - rh * f;
  const B = Bsp(x) + rb * f;
  const Hd = H + 0.006;
  const cab = x < COWL;
  const gh = cab ? Math.max(0, GHsp(x)) : 0;
  const Te = Hd + gh;
  let Tt = (cab ? Tcab(x) : Thood(x)) - rh * f;
  Tt = Math.max(Tt, Te + 0.012);
  const Bw = W - 0.11;
  const Cw = Bw - (cab ? Math.max(0, INsp(x)) : 0);
  return { x, W, H, Hs: H - RS, B, Hd, T: Tt, Te, Bw, Cw };
}

const zside = (s: Station, yn: number) => s.W - TUCKB * Math.pow(1 - yn, 2.4) - TUCKT * yn * yn * yn - KC * Math.max(0, yn - YC);

// the side scoop: a recess behind the door, deepening toward the rear wheel, under a crisp crease that turns down
// (its top edge follows a row of the grid and its end a column, so neither is drawn as stairs)
function scallop(x: number, yn: number) {
  if (x > 0.75 || x < -0.95) return 0;
  const top = 1 - smooth(0.7, 0.79, yn);
  const bot = smooth(0.15, 0.5, yn);
  const along = smooth(0.74, -0.2, x);
  const end = smooth(-0.93, -0.84, x);
  return 0.026 * along * top * bot * end;
}

type Seg = "A" | "B" | "C" | "D" | "E" | "F" | "G";
const SEGS: Seg[] = ["A", "B", "C", "D", "E", "F", "G"];

// a point of the right half's cross-section: [z, y]
function prof(s: Station, seg: Seg, t: number): [number, number] {
  switch (seg) {
    case "A":
      return [t * zside(s, 0), s.B];
    case "B": {
      const y = s.B + t * (s.Hs - s.B);
      return [zside(s, t) - scallop(s.x, t), y];
    }
    case "C": {
      const z1 = zside(s, 1);
      const p0 = [z1, s.Hs];
      const c = [z1, s.H];
      const p2 = [z1 - RS, s.H + 0.002];
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      const d = t * t;
      return [a * p0[0] + b * c[0] + d * p2[0], a * p0[1] + b * c[1] + d * p2[1]];
    }
    case "D": {
      const z1 = zside(s, 1) - RS;
      return [lerp(z1, s.Bw, t), lerp(s.H + 0.002, s.Hd, t)];
    }
    default: {
      // E, F, G: the greenhouse side, its corner, the roof (or the hood, where the greenhouse has no height)
      const pb = [s.Bw, s.Hd];
      const pc = [s.Cw, s.Te];
      const L = Math.hypot(pc[0] - pb[0], pc[1] - pb[1]);
      const d = L > 1e-7 ? [(pc[0] - pb[0]) / L, (pc[1] - pb[1]) / L] : [0, 1];
      const rF = Math.min(RF, 0.4 * L);
      const e = [pc[0] - d[0] * rF, pc[1] - d[1] * rF];
      const roof = (z: number) => s.Te + (s.T - s.Te) * (1 - (z / s.Cw) ** 2);
      if (seg === "E") {
        const bow = 0.008 * Math.min(1, L / 0.3) * Math.sin(Math.PI * t);
        return [lerp(pb[0], e[0], t) + d[1] * bow, lerp(pb[1], e[1], t) - d[0] * bow];
      }
      const g0 = [s.Cw - rF, roof(s.Cw - rF)];
      if (seg === "F") {
        const a = (1 - t) * (1 - t);
        const b = 2 * t * (1 - t);
        const c = t * t;
        return [a * e[0] + b * pc[0] + c * g0[0], a * e[1] + b * pc[1] + c * g0[1]];
      }
      const z = g0[0] * (1 - t);
      return [z, roof(z)];
    }
  }
}

function P(x: number, seg: Seg, t: number): [number, number, number] {
  const [z, y] = prof(station(x), seg, t);
  return [x, y, z];
}

// ---------------------------------------------------------------------------------------------------------------------
// keys: lines of x across the rows, rear to front, each with how many columns to the next and how they are spaced

// the arch's edge on a row: the circle crossed at the row's height over the axle, so the cut is symmetric and closes
// exactly on the row through the arch's top
const archKey = (cx: number, side: -1 | 1) => (seg: Seg, t: number) => {
  if (seg !== "A" && seg !== "B") return cx;
  const y = prof(station(cx), seg, t)[1];
  const h = AR * AR - (y - AY) ** 2;
  return h > 0 ? cx + side * Math.sqrt(h) : cx;
};
const at = (v: number) => () => v;
const kq0 = (seg: Seg, t: number) => (seg === "E" ? lerp(-0.9, -0.69, t) : seg === "F" || seg === "G" ? -0.69 : -0.9);

type Key = { name: string; f: (seg: Seg, t: number) => number; n: number; mode?: "circR" | "circF" };
const KEYS: Key[] = [
  { name: "end-r", f: at(XR), n: 7, mode: "circR" },
  { name: "r-corner", f: at(XR + RCR), n: 9 },
  { name: "lid-gap", f: at(-1.9), n: 1 }, // trunk lid front gap
  { name: "lid", f: at(-1.895), n: 2 },
  { name: "bl-chrome-b", f: at(-1.83), n: 1 }, // backlight bottom chrome
  { name: "bl-b", f: at(-1.815), n: 3 }, // backlight glass from here
  { name: "rarch-l0", f: at(REAR_AXLE - AR - 0.012), n: 12 }, // fixed keys either side of each arch keep the columns from shearing
  { name: "rarch-l", f: archKey(REAR_AXLE, -1), n: 1 }, // the arch (a hole)
  { name: "rarch-r", f: archKey(REAR_AXLE, 1), n: 12 },
  { name: "rarch-r0", f: at(REAR_AXLE + AR + 0.012), n: 6 },
  { name: "q-chrome", f: kq0, n: 1 }, // quarter window's rear chrome
  { name: "q", f: (s, t) => kq0(s, t) + 0.015, n: 7 }, // quarter glass
  { name: "bl-chrome-t", f: at(-0.66), n: 1 }, // backlight top chrome
  { name: "roof-r", f: at(-0.645), n: 3 },
  { name: "div", f: at(-0.555), n: 1 }, // door rear gap / glass divider
  { name: "door", f: at(-0.55), n: 12 },
  { name: "hdr-chrome", f: at(-0.135), n: 1 }, // windshield header chrome
  { name: "ws", f: at(-0.12), n: 17 }, // windshield
  { name: "cowl-chrome", f: at(COWL - 0.015), n: 1 }, // windshield bottom chrome
  { name: "cowl", f: at(COWL), n: 2 }, // cowl panel
  { name: "hood-gap", f: at(0.575), n: 1 },
  { name: "hood", f: at(0.58), n: 1 },
  { name: "door-gap-f", f: at(0.62), n: 1 },
  { name: "fender", f: at(0.625), n: 12 },
  { name: "farch-l0", f: at(FRONT_AXLE - AR - 0.012), n: 12 },
  { name: "farch-l", f: archKey(FRONT_AXLE, -1), n: 1 },
  { name: "farch-r", f: archKey(FRONT_AXLE, 1), n: 12 },
  { name: "farch-r0", f: at(FRONT_AXLE + AR + 0.012), n: 12 },
  { name: "nose", f: at(XF - RCF), n: 7, mode: "circF" },
  { name: "end-f", f: at(XF), n: 0 },
];
const K = Object.fromEntries(KEYS.map((k, i) => [k.name, i])) as Record<string, number>;

// rows: per segment, bands, each an explicit list of t (bands are where labels change)
const uni = (a: number, b: number, n: number) => [...Array(n + 1).keys()].map((i) => lerp(a, b, i / n));
// rows that pass right over the arches' tops, and a few under them, so the cut edges round off there
const archTops = [FRONT_AXLE, REAR_AXLE].map((cx) => {
  const st = station(cx);
  return (AY + AR - st.B) / (st.Hs - st.B);
});
const archRows = archTops.flatMap((t) => [t, t - 0.005, t - 0.013, t - 0.025]);
function withRows(base: number[], extra: number[]) {
  const ex = extra.filter((t) => t > base[0] + 0.002 && t < base[base.length - 1] - 0.002);
  const keep = base.filter((t, i) => i === 0 || i === base.length - 1 || ex.every((e) => Math.abs(e - t) > 0.004));
  return [...keep, ...ex].sort((a, b) => a - b);
}
const BANDS: Record<Seg, number[][]> = {
  A: [uni(0, 0.45, 1), uni(0.45, 0.62, 1), uni(0.62, 1, 2)],
  B: [
    uni(0, 0.09, 3),
    uni(0.09, 0.098, 1),
    withRows(uni(0.098, YC, 26), archRows),
    withRows(uni(YC, 1, 5), archRows),
  ],
  C: [uni(0, 1, 6)],
  D: [uni(0, 1, 3)],
  E: [uni(0, 0.05, 1), uni(0.05, 0.95, 10), uni(0.95, 1, 1)],
  F: [uni(0, 1, 4)],
  G: [uni(0, 0.006, 1), uni(0.006, 0.045, 1), uni(0.045, 0.3, 4), uni(0.3, 0.335, 1), uni(0.335, 1, 10)],
};

export const ROLES = ["paint", "wrap", "glass", "chrome", "trim", "gap", "tyre", "rim", "brake", "lamp", "tail", "signal", "interior"] as const;
export type Role = (typeof ROLES)[number];

// what each cell of the body is: by segment, band, key interval
function label(seg: Seg, band: number, k: number): Role | null {
  const door = k >= K.door && k <= K.hood;
  if (k === K["rarch-l"] || k === K["farch-l"]) {
    if (seg === "B") return null;
    if (seg === "A") return band === 2 ? null : "gap";
  }
  if (seg === "A") return "gap";
  if (seg === "B" || seg === "C" || seg === "D") {
    if (k === K.div || k === K["door-gap-f"]) return "gap";
    if (seg === "B" && band === 1 && door) return "gap";
    return "paint";
  }
  if (seg === "E") {
    if (k >= K.q && k <= K["cowl-chrome"]) {
      if (band !== 1) return "chrome";
      return k === K.div ? "trim" : "glass";
    }
    if (k === K["q-chrome"]) return "chrome";
    return "paint";
  }
  if (seg === "F") return k >= K["q-chrome"] && k <= K.door ? "chrome" : "paint";
  // G
  if (k >= K["hdr-chrome"] && k <= K["cowl-chrome"]) return band <= 1 || k !== K.ws ? "chrome" : "glass";
  if (k === K.cowl) return band === 4 ? "trim" : "paint";
  if (k === K["hood-gap"]) return "gap";
  if (k >= K.hood && band === 0) return "gap";
  if (k <= K["r-corner"] && band === 0) return "gap";
  if (k === K["lid-gap"]) return "gap";
  if (k >= K["bl-chrome-b"] && k <= K["bl-chrome-t"]) {
    if (band <= 2) return "paint";
    if (k === K["bl-chrome-b"] || k === K["bl-chrome-t"] || band === 3) return "chrome";
    return "glass";
  }
  return "paint";
}

// ---------------------------------------------------------------------------------------------------------------------
// accumulate triangles per role

export class Acc {
  parts = new Map<Role, { p: number[]; n: number[]; uv: number[]; i: number[] }>();
  get(r: Role) {
    let q = this.parts.get(r);
    if (!q) this.parts.set(r, (q = { p: [], n: [], uv: [], i: [] }));
    return q;
  }
  /** add a geometry (indexed or not) under a role, moved by m */
  geo(r: Role, g: BufferGeometry, m?: Matrix4) {
    const q = this.get(r);
    const base = q.p.length / 3;
    const pa = g.attributes.position;
    if (!g.attributes.normal) g.computeVertexNormals();
    const na = g.attributes.normal;
    const ua = g.attributes.uv;
    const nm = m ? new Matrix3().getNormalMatrix(m) : null;
    const v = new Vector3();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      if (m) v.applyMatrix4(m);
      q.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(na, i);
      if (nm) v.applyMatrix3(nm).normalize();
      q.n.push(v.x, v.y, v.z);
      q.uv.push(ua ? ua.getX(i) : 0, ua ? ua.getY(i) : 0);
    }
    const flip = m ? m.determinant() < 0 : false;
    const idx = g.index ? Array.from(g.index.array as ArrayLike<number>) : [...Array(pa.count).keys()];
    for (let i = 0; i < idx.length; i += 3) {
      if (flip) q.i.push(base + idx[i], base + idx[i + 2], base + idx[i + 1]);
      else q.i.push(base + idx[i], base + idx[i + 1], base + idx[i + 2]);
    }
  }
  build() {
    const p: number[] = [];
    const n: number[] = [];
    const u: number[] = [];
    const idx: number[] = [];
    const geo = new BufferGeometry();
    const order: Role[] = [];
    for (const r of ROLES) {
      const q = this.parts.get(r);
      if (!q || q.i.length === 0) continue;
      const base = p.length / 3;
      const start = idx.length;
      for (const x of q.p) p.push(x);
      for (const x of q.n) n.push(x);
      for (const x of q.uv) u.push(x);
      for (const i of q.i) idx.push(i + base);
      geo.addGroup(start, q.i.length, order.length);
      order.push(r);
    }
    geo.setAttribute("position", new Float32BufferAttribute(p, 3));
    geo.setAttribute("normal", new Float32BufferAttribute(n, 3));
    geo.setAttribute("uv", new Float32BufferAttribute(u, 2));
    geo.setIndex(idx);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return { geo, order };
  }
}

/** a grid of points [rows][cols] into triangles, normals from the mesh, faces turned to `out` (or as given) */
function gridGeo(rows: Vector3[][], closeU = false) {
  const g = new BufferGeometry();
  const p: number[] = [];
  const nc = rows[0].length;
  for (const r of rows) for (const v of r) p.push(v.x, v.y, v.z);
  const idx: number[] = [];
  const cols = closeU ? nc : nc - 1;
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < cols; j++) {
      const j1 = (j + 1) % nc;
      const a = i * nc + j;
      const b = i * nc + j1;
      const c = (i + 1) * nc + j;
      const d = (i + 1) * nc + j1;
      idx.push(a, b, c, b, d, c);
    }
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** flip the winding of a geometry */
function flipped(g: BufferGeometry) {
  const idx = g.index!.array as Uint32Array | Uint16Array;
  const a = Array.from(idx);
  for (let i = 0; i < a.length; i += 3) [a[i + 1], a[i + 2]] = [a[i + 2], a[i + 1]];
  g.setIndex(a);
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}

/** a surface of revolution about +z: profile [r, z] pairs; normals on the right of the direction of travel */
function lathe(profile: number[][], segs = 64, a0 = 0, a1 = Math.PI * 2) {
  const p: number[] = [];
  const n: number[] = [];
  const u: number[] = [];
  const idx: number[] = [];
  const m = profile.length;
  const pn: number[][] = [];
  for (let i = 0; i < m; i++) {
    const prev = profile[Math.max(0, i - 1)];
    const next = profile[Math.min(m - 1, i + 1)];
    let dr = next[0] - prev[0];
    let dz = next[1] - prev[1];
    // a repeated point is a crease: each copy takes its own side
    if (i < m - 1 && Math.hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1]) < 1e-9) {
      dr = profile[i][0] - prev[0];
      dz = profile[i][1] - prev[1];
    } else if (i > 0 && Math.hypot(profile[i - 1][0] - profile[i][0], profile[i - 1][1] - profile[i][1]) < 1e-9) {
      dr = next[0] - profile[i][0];
      dz = next[1] - profile[i][1];
    }
    const l = Math.hypot(dr, dz) || 1;
    pn.push([dz / l, -dr / l]);
  }
  for (let s = 0; s <= segs; s++) {
    const a = a0 + ((a1 - a0) * s) / segs;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    for (let i = 0; i < m; i++) {
      p.push(profile[i][0] * c, profile[i][0] * sn, profile[i][1]);
      n.push(pn[i][0] * c, pn[i][0] * sn, pn[i][1]);
      u.push(s / segs, i / (m - 1));
    }
  }
  for (let s = 0; s < segs; s++)
    for (let i = 0; i < m - 1; i++) {
      const a = s * m + i;
      const b = (s + 1) * m + i;
      // the face's normal is (d/da) x (d/di) or its reverse: pick by the profile normal
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setAttribute("normal", new Float32BufferAttribute(n, 3));
  g.setAttribute("uv", new Float32BufferAttribute(u, 2));
  g.setIndex(idx);
  return orient(g);
}

/** turn every triangle to agree with its vertex normals */
function orient(g: BufferGeometry) {
  const pa = g.attributes.position;
  const na = g.attributes.normal;
  const idx = Array.from(g.index!.array as ArrayLike<number>);
  const A = new Vector3();
  const B = new Vector3();
  const C = new Vector3();
  const N = new Vector3();
  const M = new Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    A.fromBufferAttribute(pa, idx[i]);
    B.fromBufferAttribute(pa, idx[i + 1]).sub(A);
    C.fromBufferAttribute(pa, idx[i + 2]).sub(A);
    N.crossVectors(B, C);
    M.fromBufferAttribute(na, idx[i]);
    M.add(B.fromBufferAttribute(na, idx[i + 1])).add(C.fromBufferAttribute(na, idx[i + 2]));
    if (N.dot(M) < 0) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  }
  g.setIndex(idx);
  return g;
}

const M4 = () => new Matrix4();
const T4 = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);

// ---------------------------------------------------------------------------------------------------------------------
// the body

type Grid = { pts: number[][][]; nrm: number[][][] };

function bodyPatches(acc: Acc) {
  const keyX = (seg: Seg, t: number) => {
    const xs = KEYS.map((k) => k.f(seg, t));
    for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1]);
    return xs;
  };
  const colX = (xs: number[], k: number, j: number) => {
    const K = KEYS[k];
    const a = xs[k];
    const b = xs[k + 1];
    const u = j / K.n;
    if (K.mode === "circF") return XF - RCF + RCF * Math.sin((u * Math.PI) / 2);
    if (K.mode === "circR") return XR + RCR - RCR * Math.sin(((1 - u) * Math.PI) / 2);
    return lerp(a, b, u);
  };
  const eps = 1e-4;
  const normal = (x: number, seg: Seg, t: number, ta = 0, tb = 1) => {
    // inside the patch's own pieces of surface: no difference across the cowl crease, or past the ends
    let x0 = x - eps;
    let x1 = x + eps;
    if (x0 < XR) x0 = XR;
    if (x1 > XF) x1 = XF;
    if (Math.abs(x - COWL) < eps * 1.5) {
      // the cowl column: each side gets its own normal, handled by the caller's `side`
    }
    const t0 = Math.max(ta, t - eps);
    const t1 = Math.min(tb, t + eps);
    const ax = P(x0, seg, t);
    const bx = P(x1, seg, t);
    const at0 = P(x, seg, t0);
    const at1 = P(x, seg, t1);
    const dx = [bx[0] - ax[0], bx[1] - ax[1], bx[2] - ax[2]];
    const dt = [at1[0] - at0[0], at1[1] - at0[1], at1[2] - at0[2]];
    const n = [dx[1] * dt[2] - dx[2] * dt[1], dx[2] * dt[0] - dx[0] * dt[2], dx[0] * dt[1] - dx[1] * dt[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    return l > 1e-14 ? [n[0] / l, n[1] / l, n[2] / l] : null;
  };
  const normalSided = (x: number, seg: Seg, t: number, side: number, ta: number, tb: number) => {
    // at the cowl crease, difference only on one side
    if (Math.abs(x - COWL) < 1e-9) return normal(x + side * eps, seg, t, ta, tb);
    return normal(x, seg, t, ta, tb);
  };

  const shell: { role: Role; grid: Grid; seg: Seg; k: number }[] = [];
  for (const seg of SEGS) {
    BANDS[seg].forEach((band, bi) => {
      const ts = band;
      const xsRows = ts.map((t) => keyX(seg, t));
      for (let k = 0; k < KEYS.length - 1; k++) {
        const role = label(seg, bi, k);
        if (role === null) continue;
        const n = KEYS[k].n;
        let wmax = 0;
        for (const xs of xsRows) wmax = Math.max(wmax, xs[k + 1] - xs[k]);
        if (wmax < 1e-5) continue;
        const pts: number[][][] = [];
        const nrm: number[][][] = [];
        ts.forEach((t, i) => {
          const xs = xsRows[i];
          const prow: number[][] = [];
          const nrow: number[][] = [];
          for (let j = 0; j <= n; j++) {
            const x = colX(xs, k, j);
            prow.push(P(x, seg, t));
            const side = k >= K.cowl ? 1 : -1; // patches in front of the cowl look forward for their normals
            nrow.push(normalSided(x, seg, t, side, ts[0], ts[ts.length - 1]) ?? [0, 1, 0]);
          }
          pts.push(prow);
          nrow.forEach((v, j) => {
            if (v[0] === 0 && v[1] === 1 && v[2] === 0 && j > 0) nrow[j] = nrow[j - 1];
          });
          nrm.push(nrow);
        });
        emitGrid(acc, role, pts, nrm, 0);
        // the inside of the cabin: door panels, pillars, headliner
        const cabin = k >= K["bl-chrome-b"] && k <= K.cowl && (seg !== "B" || bi >= 2) && seg !== "A";
        if (cabin && role !== "glass") shell.push({ role: "interior", grid: { pts, nrm }, seg, k });
      }
    });
  }
  for (const s of shell) emitGrid(acc, "interior", s.grid.pts, s.grid.nrm, -0.025);
}

// both halves of a patch grid; offset < 0 makes an inner shell facing in
function emitGrid(acc: Acc, role: Role, pts: number[][][], nrm: number[][][], offset: number) {
  const q = acc.get(role);
  for (const side of [1, -1]) {
    const base = q.p.length / 3;
    const nr = pts.length;
    const nc = pts[0].length;
    for (let i = 0; i < nr; i++)
      for (let j = 0; j < nc; j++) {
        const p = pts[i][j];
        const n = nrm[i][j];
        const o = offset;
        q.p.push(p[0] + n[0] * o, p[1] + n[1] * o, side * (p[2] + n[2] * o));
        const f = offset < 0 ? -1 : 1;
        q.n.push(n[0] * f, n[1] * f, side * n[2] * f);
        q.uv.push(p[0], p[1]);
      }
    const flip = (side < 0) !== offset < 0;
    for (let i = 0; i < nr - 1; i++)
      for (let j = 0; j < nc - 1; j++) {
        const a = base + i * nc + j;
        const b = a + 1;
        const c = a + nc;
        const d = c + 1;
        const tri = (x: number, y: number, z: number) => {
          // drop slivers of no area
          const P0 = pts[Math.floor((x - base) / nc)][(x - base) % nc];
          const P1 = pts[Math.floor((y - base) / nc)][(y - base) % nc];
          const P2 = pts[Math.floor((z - base) / nc)][(z - base) % nc];
          const u = [P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]];
          const v = [P2[0] - P0[0], P2[1] - P0[1], P2[2] - P0[2]];
          const cx = u[1] * v[2] - u[2] * v[1];
          const cy = u[2] * v[0] - u[0] * v[2];
          const cz = u[0] * v[1] - u[1] * v[0];
          if (cx * cx + cy * cy + cz * cz < 1e-14) return;
          if (flip) q.i.push(x, z, y);
          else q.i.push(x, y, z);
        };
        tri(a, b, c);
        tri(b, d, c);
      }
  }
}

// the closed outline of the body's end at x (both halves), as [z, y]
function endOutline(x: number) {
  const s = station(x);
  const half: number[][] = [];
  for (const seg of SEGS)
    for (const band of BANDS[seg])
      for (const t of band) {
        const p = prof(s, seg, t);
        const last = half[half.length - 1];
        if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-4) half.push(p);
      }
  // right half runs bottom centre -> top centre; the left half comes back down
  const out = half.map((p) => [p[0], p[1]]);
  for (let i = half.length - 2; i >= 1; i--) out.push([-half[i][0], half[i][1]]);
  return out;
}

function roundedRect(cx: number, cy: number, w: number, h: number, r: number, n = 6) {
  const pts: Vector2[] = [];
  const corners = [
    [cx + w / 2 - r, cy + h / 2 - r, 0],
    [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2],
    [cx - w / 2 + r, cy - h / 2 + r, Math.PI],
    [cx + w / 2 - r, cy - h / 2 + r, (3 * Math.PI) / 2],
  ];
  for (const [x, y, a0] of corners) for (let i = 0; i <= n; i++) pts.push(new Vector2(x + r * Math.cos(a0 + (i / n) * (Math.PI / 2)), y + r * Math.sin(a0 + (i / n) * (Math.PI / 2))));
  return pts;
}

/** a flat cap from an outline [z, y] (with holes) at x, facing `dir` (+1 forward, -1 back) */
function capGeo(outline: number[][], holes: Vector2[][], x: number, dir: number) {
  const contour = outline.map((p) => new Vector2(p[0], p[1]));
  if (ShapeUtils.isClockWise(contour)) contour.reverse();
  const hs = holes.map((h) => (ShapeUtils.isClockWise(h) ? h : [...h].reverse()));
  const tris = ShapeUtils.triangulateShape(contour, hs);
  const all = [...contour, ...hs.flat()];
  const p: number[] = [];
  const n: number[] = [];
  for (const v of all) {
    p.push(x, v.y, v.x);
    n.push(dir, 0, 0);
  }
  const idx: number[] = [];
  for (const t of tris) idx.push(t[0], t[1], t[2]);
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setAttribute("normal", new Float32BufferAttribute(n, 3));
  g.setIndex(idx);
  return orient(g);
}

/** walls of a hole: the outline [z, y] pushed back from x by depth, facing in toward the hole's middle */
function tunnelGeo(hole: Vector2[], x: number, depth: number) {
  const rows = [hole.map((v) => new Vector3(x, v.y, v.x)), hole.map((v) => new Vector3(x - depth, v.y, v.x))];
  const g = gridGeo(rows, true);
  // normals should point to the hole's centre
  let cz = 0;
  let cy = 0;
  for (const v of hole) {
    cz += v.x / hole.length;
    cy += v.y / hole.length;
  }
  const n = g.attributes.normal;
  const pa = g.attributes.position;
  const want = new Vector3();
  const have = new Vector3();
  let agree = 0;
  for (let i = 0; i < n.count; i++) {
    want.set(0, cy - pa.getY(i), cz - pa.getZ(i));
    have.fromBufferAttribute(n, i);
    agree += Math.sign(want.dot(have));
  }
  return agree < 0 ? flipped(g) : g;
}

// the plan outline of the body at height y (right half, z >= 0), from x0 forward round the nose to the middle (dir +1),
// or from x0 back round the tail (dir -1): points [x, z]
function planOutline(y: number, x0: number, dir: 1 | -1, n = 40) {
  const pts: number[][] = [];
  const xe = dir > 0 ? XF : XR;
  const rc = dir > 0 ? RCF : RCR;
  const zAt = (x: number) => {
    const s = station(x);
    const yn = (y - s.B) / (s.Hs - s.B);
    return zside(s, Math.min(1, Math.max(0, yn)));
  };
  const xc = xe - dir * rc;
  for (let i = 0; i <= n; i++) {
    const x = lerp(x0, xc, i / n);
    pts.push([x, zAt(x)]);
  }
  for (let i = 1; i <= 12; i++) {
    const x = xc + dir * rc * Math.sin(((i / 12) * Math.PI) / 2);
    pts.push([x, zAt(x)]);
  }
  const zf = zAt(xe);
  for (let i = 1; i <= 10; i++) pts.push([xe, zf * (1 - i / 10)]);
  return pts;
}

/** sweep a closed 2D profile [out, up] along a plan path [x, z] (right half, mirrored), at height y, out of the body */
function bumperGeo(path: number[][], y: number, profile: number[][], push: number) {
  // full path: mirror the right half
  const full = [...path, ...path.slice(0, -1).reverse().map((p) => [p[0], -p[1]])];
  const rows: Vector3[][] = [];
  const cx = path[path.length - 1][0] > path[0][0] ? XF - 1 : XR + 1;
  for (let i = 0; i < full.length; i++) {
    const a = full[Math.max(0, i - 1)];
    const b = full[Math.min(full.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // outward in plan: across the path, away from a point inside the car
    let nx = (b[1] - a[1]) / l;
    let nz = -(b[0] - a[0]) / l;
    if (nx * (full[i][0] - cx) + nz * full[i][1] < 0) {
      nx = -nx;
      nz = -nz;
    }
    // taper the ends into the body
    const e = Math.min(i, full.length - 1 - i) / 6;
    const sc = Math.min(1, 0.35 + 0.65 * e);
    rows.push(profile.map(([o, u]) => new Vector3(full[i][0] + nx * (o * sc + push), y + u * (0.6 + 0.4 * sc), full[i][1] + nz * (o * sc + push))));
  }
  return closeProfile(rows);
}

function closeProfile(rows: Vector3[][]) {
  // the grid closed around the profile (columns wrap), smooth normals
  const g = new BufferGeometry();
  const p: number[] = [];
  const nc = rows[0].length;
  for (const r of rows) for (const v of r) p.push(v.x, v.y, v.z);
  const idx: number[] = [];
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < nc; j++) {
      const j1 = (j + 1) % nc;
      idx.push(i * nc + j, i * nc + j1, (i + 1) * nc + j, i * nc + j1, (i + 1) * nc + j1, (i + 1) * nc + j);
    }
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the normals should point away from the profile's centre line
  const n = g.attributes.normal;
  let agree = 0;
  const c = new Vector3();
  const d = new Vector3();
  for (let i = 0; i < rows.length; i++) {
    c.set(0, 0, 0);
    for (const v of rows[i]) c.addScaledVector(v, 1 / nc);
    for (let j = 0; j < nc; j++) {
      d.copy(rows[i][j]).sub(c);
      agree += Math.sign(d.x * n.getX(i * nc + j) + d.y * n.getY(i * nc + j) + d.z * n.getZ(i * nc + j));
    }
  }
  return agree < 0 ? flipped(g) : g;
}

// the hood's surface height at (x, z), in front of the cowl
function hoodY(x: number, z: number) {
  const s = station(x);
  return s.Hd + (s.T - s.Hd) * (1 - Math.min(1, (z / s.Bw) ** 2));
}

// ---------------------------------------------------------------------------------------------------------------------
// the wheel: tyre, rim, brake, built round +z (outer face +z), centred at the origin

export function wheelParts(acc: Acc, m: Matrix4) {
  const tyre = [
    [0.19, -0.1],
    [0.205, -0.108],
    [0.235, -0.118],
    [0.27, -0.123],
    [0.3, -0.12],
    [0.318, -0.112],
    [0.327, -0.1],
    [0.331, -0.085],
    [0.332, -0.06],
    [0.332, -0.042],
    [0.324, -0.04],
    [0.324, -0.03],
    [0.332, -0.028],
    [0.333, 0],
    [0.332, 0.028],
    [0.324, 0.03],
    [0.324, 0.04],
    [0.332, 0.042],
    [0.332, 0.06],
    [0.331, 0.085],
    [0.327, 0.1],
    [0.318, 0.112],
    [0.3, 0.12],
    [0.27, 0.123],
    [0.235, 0.118],
    [0.205, 0.108],
    [0.19, 0.1],
  ];
  acc.geo("tyre", lathe(tyre, 72), m);
  // rim: the outer lip and the barrel
  const lip = [
    [0.192, 0.092],
    [0.201, 0.1],
    [0.206, 0.108],
    [0.204, 0.115],
    [0.196, 0.118],
    [0.186, 0.114],
    [0.18, 0.104],
    [0.177, 0.09],
    [0.176, -0.09],
    [0.19, -0.1],
  ];
  acc.geo("chrome", lathe(lip, 72), m);
  // five tapered spokes: a disc with five windows, extruded and bevelled
  const disc = new Shape();
  disc.absarc(0, 0, 0.178, 0, Math.PI * 2, false);
  for (let k = 0; k < 5; k++) {
    const c = (k / 5) * Math.PI * 2 + Math.PI / 5;
    const pts: Vector2[] = [];
    const r0 = 0.083;
    const r1 = 0.158;
    const half = (r: number) => Math.PI / 5 - (0.5 * lerp(0.05, 0.034, (r - r0) / (r1 - r0))) / r;
    for (let i = 0; i <= 10; i++) {
      const a = c - half(r1) + (2 * half(r1) * i) / 10;
      pts.push(new Vector2(r1 * Math.cos(a), r1 * Math.sin(a)));
    }
    for (let i = 1; i < 6; i++) {
      const r = lerp(r1, r0, i / 6);
      const a = c + half(r);
      pts.push(new Vector2(r * Math.cos(a), r * Math.sin(a)));
    }
    for (let i = 0; i <= 6; i++) {
      const a = c + half(r0) - (2 * half(r0) * i) / 6;
      pts.push(new Vector2(r0 * Math.cos(a), r0 * Math.sin(a)));
    }
    for (let i = 1; i < 6; i++) {
      const r = lerp(r0, r1, i / 6);
      const a = c - half(r);
      pts.push(new Vector2(r * Math.cos(a), r * Math.sin(a)));
    }
    // round the corners (Chaikin)
    let q = pts;
    for (let it = 0; it < 2; it++) {
      const nq: Vector2[] = [];
      for (let i = 0; i < q.length; i++) {
        const A = q[i];
        const B = q[(i + 1) % q.length];
        nq.push(A.clone().lerp(B, 0.25), A.clone().lerp(B, 0.75));
      }
      q = nq;
    }
    disc.holes.push(new Path(q.reverse()));
  }
  const spokes = new ExtrudeGeometry(disc, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1, curveSegments: 40 });
  spokes.translate(0, 0, 0.062);
  acc.geo("rim", spokes, m);
  // centre cap and lug nuts
  acc.geo(
    "chrome",
    lathe(
      [
        [0.054, 0.086],
        [0.052, 0.098],
        [0.045, 0.107],
        [0.03, 0.113],
        [0.0, 0.116],
      ],
      40,
    ),
    m,
  );
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + Math.PI / 5;
    const nut = new CylinderGeometry(0.011, 0.011, 0.02, 6).rotateX(Math.PI / 2).translate(0.068 * Math.cos(a), 0.068 * Math.sin(a), 0.094);
    acc.geo("chrome", nut, m);
  }
  // brake: disc and hat behind the spokes, a caliper over it
  const disc2 = new CylinderGeometry(0.152, 0.152, 0.024, 48).rotateX(Math.PI / 2).translate(0, 0, -0.005);
  acc.geo("brake", disc2, m);
  const hat = new CylinderGeometry(0.075, 0.075, 0.06, 32).rotateX(Math.PI / 2).translate(0, 0, 0.03);
  acc.geo("brake", hat, m);
  const cal = new RoundedBoxGeometry(0.11, 0.05, 0.06, 2, 0.012);
  cal.translate(0, 0.128, -0.005);
  acc.geo("trim", cal.applyMatrix4(new Matrix4().makeRotationZ(0.6)), m);
}

// ---------------------------------------------------------------------------------------------------------------------
// materials

export function makeMaterials(env: DataTexture) {
  const paint = new MeshPhysicalNodeMaterial({
    color: new Color(0.006, 0.042, 0.13),
    metalness: 0.55,
    roughness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMap: env,
    envMapIntensity: 1,
  });
  const glass = new MeshPhysicalNodeMaterial({
    color: new Color(0.01, 0.014, 0.016),
    metalness: 0,
    roughness: 0.02,
    envMap: env,
    envMapIntensity: 1.6,
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
  });
  glass.opacityNode = Fn(() => {
    const v = T.positionViewDirection;
    const ndv = abs(dot(T.normalView, v));
    return mix(float(1.0), float(0.62), pow(ndv, 0.6));
  })();
  const chrome = new MeshStandardNodeMaterial({ color: new Color(0.92, 0.92, 0.94), metalness: 1, roughness: 0.06, envMap: env });
  const rim = new MeshStandardNodeMaterial({ color: new Color(0.78, 0.78, 0.8), metalness: 1, roughness: 0.2, envMap: env });
  const tyre = new MeshStandardNodeMaterial({ color: new Color(0.022, 0.022, 0.024), metalness: 0, roughness: 0.82, envMap: env, envMapIntensity: 0.35 });
  const trim = new MeshStandardNodeMaterial({ color: new Color(0.018, 0.018, 0.02), metalness: 0, roughness: 0.5, envMap: env, envMapIntensity: 0.6 });
  const gap = new MeshStandardNodeMaterial({ color: new Color(0.003, 0.003, 0.004), metalness: 0, roughness: 1, envMapIntensity: 0 });
  const brake = new MeshStandardNodeMaterial({ color: new Color(0.25, 0.24, 0.23), metalness: 0.8, roughness: 0.45, envMap: env });
  const interior = new MeshStandardNodeMaterial({ color: new Color(0.028, 0.024, 0.022), metalness: 0, roughness: 0.65, envMap: env, envMapIntensity: 0.4 });
  // round headlamps: a faceted reflector behind a clear lens, lit a little at dusk
  const lamp = new MeshPhysicalNodeMaterial({ color: new Color(0.2, 0.2, 0.2), metalness: 0.3, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02, envMap: env });
  lamp.emissiveNode = Fn(() => {
    const d = length(uv().sub(0.5)).mul(2.0);
    const rings = sin(d.mul(60.0)).mul(0.5).add(0.5);
    const core = smoothstep(0.35, 0.0, d);
    return vec3(1.0, 0.92, 0.8).mul(core.mul(2.5).add(rings.mul(0.35).add(0.25).mul(float(1).sub(d.mul(0.5)))));
  })();
  const tail = new MeshStandardNodeMaterial({ color: new Color(0.25, 0.01, 0.005), metalness: 0, roughness: 0.15, envMap: env });
  tail.emissiveNode = Fn(() => {
    const ribs = sin(uv().y.mul(90.0)).mul(0.5).add(0.5);
    return vec3(1.0, 0.03, 0.015).mul(ribs.mul(0.6).add(0.7));
  })();
  const signal = new MeshStandardNodeMaterial({ color: new Color(0.5, 0.2, 0.02), metalness: 0, roughness: 0.15, envMap: env });
  signal.emissiveNode = vec3(0.6, 0.22, 0.0);
  // a vinyl wrap on a flat panel (the truck's box): satin, a thin coat
  const wrap = new MeshPhysicalNodeMaterial({ color: new Color(0.82, 0.83, 0.82), metalness: 0, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.12, envMap: env, envMapIntensity: 0.8 });
  return { paint, wrap, glass, chrome, trim, gap, tyre, rim, brake, lamp, tail, signal, interior };
}

// ---------------------------------------------------------------------------------------------------------------------

export type Car = ReturnType<typeof makeCar>;

/** The car. `wheels: false` leaves the wheels out of the geometry (use `car.wheel` to add spinning ones). */
export function makeCar(o: { wheels?: boolean; sun?: Vector3 } = {}) {
  const acc = new Acc();
  bodyPatches(acc);

  // nose: a flat panel with the grille opening, its walls, the grille, the lamps
  const grille = roundedRect(0, 0.605, 1.4, 0.235, 0.06);
  acc.geo("paint", capGeo(endOutline(XF), [grille], XF, 1));
  acc.geo("chrome", tunnelGeo(grille, XF, 0.014));
  const inner = grille.map((v) => v.clone());
  acc.geo("trim", tunnelGeo(inner, XF - 0.014, 0.08));
  acc.geo("trim", new PlaneGeometry(1.42, 0.25).rotateY(Math.PI / 2).translate(XF - 0.09, 0.605, 0));
  for (let i = -13; i <= 13; i++) {
    const z = i * 0.034;
    if (Math.abs(z) > 0.47) continue;
    acc.geo("trim", new RoundedBoxGeometry(0.04, 0.2, 0.006, 1, 0.002).translate(XF - 0.065, 0.605, z));
  }
  for (const y of [0.545, 0.605, 0.665]) acc.geo("chrome", new RoundedBoxGeometry(0.012, 0.008, 0.96, 1, 0.003).translate(XF - 0.04, y, 0));
  for (const s of [1, -1]) {
    const z = s * 0.585;
    const y = 0.605;
    const r = 0.088;
    // reflector bowl, lens, chrome ring
    acc.geo(
      "chrome",
      lathe(
        [
          [r + 0.004, 0],
          [r, -0.01],
          [0.07, -0.035],
          [0.03, -0.05],
          [0, -0.052],
        ],
        40,
      ),
      T4(XF - 0.03, y, z).multiply(M4().makeRotationY(Math.PI / 2)),
    );
    const lens = new SphereGeometry(0.5, 32, 8, 0, Math.PI * 2, 0, 0.36);
    // a shallow dome: scale it to the lamp, uv from its own disc
    lens.rotateX(Math.PI / 2);
    const lp = lens.attributes.position;
    const luv = lens.attributes.uv;
    for (let i = 0; i < lp.count; i++) luv.setXY(i, lp.getX(i) / (2 * 0.5 * Math.sin(0.36)) + 0.5, lp.getY(i) / (2 * 0.5 * Math.sin(0.36)) + 0.5);
    lens.translate(0, 0, -0.5 * Math.cos(0.36));
    lens.scale(r / (0.5 * Math.sin(0.36)), r / (0.5 * Math.sin(0.36)), 0.6);
    acc.geo("lamp", lens, T4(XF - 0.03, y, z).multiply(M4().makeRotationY(Math.PI / 2)));
    acc.geo("chrome", new TorusGeometry(r + 0.006, 0.009, 10, 48), T4(XF - 0.028, y, z).multiply(M4().makeRotationY(Math.PI / 2)));
    // turn signals in the valance
    const sig = new ShapeGeometry(new Shape(roundedRect(0, 0, 0.13, 0.03, 0.012)));
    acc.geo("signal", sig, T4(XF + 0.002, 0.315, s * 0.52).multiply(M4().makeRotationY(Math.PI / 2)));
    // side markers on the fenders
    acc.geo("signal", new RoundedBoxGeometry(0.07, 0.03, 0.01, 1, 0.004), T4(1.98, 0.62, s * (zAtSide(1.98, 0.62) + 0.002)));
    acc.geo("tail", new RoundedBoxGeometry(0.07, 0.03, 0.01, 1, 0.004), T4(-2.08, 0.7, s * (zAtSide(-2.08, 0.7) + 0.002)));
  }

  // tail panel, the three-bar lamps in a chrome bezel, a fuel cap between them
  acc.geo("paint", capGeo(endOutline(XR), [], XR, -1));
  {
    // shape x -> car z, shape y -> y, extrude +z -> car -x
    const toTail = new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, 1, 0), new Vector3(-1, 0, 0)).setPosition(XR, 0.715, 0);
    const frame = new Shape(roundedRect(0, 0, 1.4, 0.2, 0.035));
    frame.holes.push(new Path([...roundedRect(0, 0, 1.36, 0.165, 0.022)].reverse()));
    acc.geo("chrome", new ExtrudeGeometry(frame, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 1, curveSegments: 6 }), toTail);
    acc.geo("trim", new ShapeGeometry(new Shape(roundedRect(0, 0, 1.37, 0.17, 0.025))), toTail.clone().multiply(T4(0, 0, 0.003)));
    for (const s of [1, -1])
      for (const c of [0.36, 0.47, 0.58]) {
        const l = roundedRect(s * c, 0, 0.09, 0.132, 0.018);
        const lg = new ShapeGeometry(new Shape(l));
        const la = lg.attributes.position;
        const lu = lg.attributes.uv;
        for (let i = 0; i < la.count; i++) lu.setXY(i, la.getX(i), (la.getY(i) + 0.066) / 0.132);
        acc.geo("tail", lg, toTail.clone().multiply(T4(0, 0, 0.006)));
        const ring = new Shape(roundedRect(s * c, 0, 0.1, 0.142, 0.022));
        ring.holes.push(new Path([...l].reverse()));
        acc.geo("chrome", new ExtrudeGeometry(ring, { depth: 0.004, bevelEnabled: false, curveSegments: 4 }), toTail.clone().multiply(T4(0, 0, 0.004)));
      }
  }
  acc.geo("chrome", new CylinderGeometry(0.05, 0.05, 0.016, 32).rotateZ(Math.PI / 2).translate(XR - 0.01, 0.715, 0));
  // exhaust tips under the valance
  for (const s of [1, -1]) {
    acc.geo("chrome", new CylinderGeometry(0.036, 0.036, 0.16, 24, 1, true).rotateZ(Math.PI / 2).translate(XR + 0.05, 0.255, s * 0.5));
    acc.geo("chrome", flipped(new CylinderGeometry(0.031, 0.031, 0.16, 24, 1, true).rotateZ(Math.PI / 2).translate(XR + 0.05, 0.255, s * 0.5)));
    acc.geo("chrome", lathe([[0.031, 0], [0.0335, 0.002], [0.036, 0]], 24), T4(XR - 0.03, 0.255, s * 0.5).multiply(M4().makeRotationY(-Math.PI / 2)));
    acc.geo("gap", new CylinderGeometry(0.032, 0.032, 0.002, 20).rotateZ(Math.PI / 2).translate(XR + 0.0, 0.255, s * 0.5));
  }

  // bumpers: chrome blades following the plan outline, wrapping round the corners
  const blade = [
    [0.0, 0.06],
    [0.02, 0.066],
    [0.042, 0.055],
    [0.055, 0.025],
    [0.058, 0.0],
    [0.055, -0.025],
    [0.045, -0.048],
    [0.025, -0.058],
    [0.0, -0.055],
    [-0.01, 0.0],
  ];
  acc.geo("chrome", bumperGeo(planOutline(0.405, XF - 0.34, 1), 0.405, blade, -0.004));
  acc.geo("chrome", bumperGeo(planOutline(0.49, XR + 0.36, -1), 0.49, blade, -0.004));

  // hood scoop
  {
    const rows: Vector3[][] = [];
    const xa = 0.9;
    const xb = 1.38;
    for (let i = 0; i <= 16; i++) {
      const x = lerp(xa, xb, i / 16);
      const hs = 0.038 * smooth(xa, xb - 0.1, x);
      const ws = lerp(0.17, 0.2, i / 16);
      const row: Vector3[] = [];
      for (let j = 0; j <= 24; j++) {
        const u = lerp(-1, 1, j / 24);
        const sh = Math.pow(Math.max(0, 1 - Math.abs(u) ** 5), 0.45);
        const z = u * ws * (1 + 0.2 * (1 - sh));
        row.push(new Vector3(x, hoodY(x, z) + hs * sh - 0.001, z));
      }
      rows.push(row);
    }
    const g = gridGeo(rows);
    // face up
    const ny = g.attributes.normal;
    let up = 0;
    for (let i = 0; i < ny.count; i++) up += ny.getY(i);
    acc.geo("paint", up < 0 ? flipped(g) : g);
    // the open front
    const last = rows[rows.length - 1];
    const mouth: number[][] = last.map((v) => [v.z, v.y]);
    for (let j = last.length - 2; j >= 1; j--) mouth.push([last[j].z, hoodY(xb, last[j].z) - 0.001]);
    acc.geo("gap", capGeo(mouth, [], xb - 0.003, 1));
  }

  // wheel wells: liners following each arch's cut edge, and a wall inside
  for (const cx of [FRONT_AXLE, REAR_AXLE]) {
    const L = cx > 0 ? K["farch-l"] : K["rarch-l"];
    const left: number[][] = [];
    const right: number[][] = [];
    for (const band of BANDS.B)
      for (const t of band) {
        const xl = KEYS[L].f("B", t);
        const xr = KEYS[L + 1].f("B", t);
        if (xr - xl < 0.004) continue;
        const l = P(xl, "B", t);
        const r = P(xr, "B", t);
        if (left.length && Math.abs(left[left.length - 1][1] - l[1]) < 1e-5) continue;
        left.push(l);
        right.push(r);
      }
    const edge = [...left, ...right.reverse()];
    const zin = 0.5;
    for (const s of [1, -1]) {
      // a thin painted lip turning in, then the dark liner
      const lipRows = [edge.map((p) => new Vector3(p[0], p[1], s * p[2])), edge.map((p) => new Vector3(p[0], p[1], s * (p[2] - 0.018))), edge.map((p) => new Vector3(p[0], p[1], s * zin))];
      const toCentre = (g: BufferGeometry) => {
        const n = g.attributes.normal;
        const pa = g.attributes.position;
        let agree = 0;
        for (let i = 0; i < n.count; i++) agree += Math.sign((cx - pa.getX(i)) * n.getX(i) + (AY - pa.getY(i)) * n.getY(i));
        return agree < 0 ? flipped(g) : g;
      };
      acc.geo("paint", toCentre(gridGeo([lipRows[0], lipRows[1]])));
      acc.geo("gap", toCentre(gridGeo([lipRows[1], lipRows[2]])));
      const wall = capGeo(
        edge.map((p) => [p[0], p[1]]),
        [],
        0,
        1,
      );
      // capGeo builds in (z, y) at x: here the outline is (x, y) at z, so swap
      const wp = wall.attributes.position;
      for (let i = 0; i < wp.count; i++) wp.setXYZ(i, wp.getZ(i), wp.getY(i), s * zin);
      const wn = wall.attributes.normal;
      for (let i = 0; i < wn.count; i++) wn.setXYZ(i, 0, 0, s);
      acc.geo("gap", orient(wall));
    }
  }

  // the side scoops' intakes
  for (const s of [1, -1]) {
    const x = -0.865;
    const y = 0.56;
    const z = zAtSide(x, y) - 0.004;
    acc.geo("chrome", new RoundedBoxGeometry(0.075, 0.17, 0.018, 2, 0.012), T4(x, y, s * (z - 0.001)));
    acc.geo("gap", new RoundedBoxGeometry(0.06, 0.155, 0.02, 2, 0.008), T4(x, y, s * (z + 0.001)));
    for (const yy of [y - 0.045, y, y + 0.045]) acc.geo("chrome", new RoundedBoxGeometry(0.062, 0.007, 0.012, 1, 0.003), T4(x, yy, s * (z + 0.008)));
  }

  // mirrors, door handles
  for (const s of [1, -1]) {
    const mx = 0.36;
    const st = station(mx);
    const zb = zside(st, 1) - RS * 0.5;
    const head = new SphereGeometry(1, 24, 14);
    head.scale(0.065, 0.04, 0.05);
    acc.geo("chrome", head, T4(mx, st.H + 0.09, s * (zb + 0.06)));
    acc.geo("chrome", new CylinderGeometry(0.011, 0.016, 0.085, 12), T4(mx + 0.005, st.H + 0.04, s * (zb + 0.03)).multiply(M4().makeRotationX(-s * 0.6)));
    acc.geo("glass", new CylinderGeometry(0.036, 0.036, 0.002, 20).rotateZ(Math.PI / 2), T4(mx - 0.058, st.H + 0.09, s * (zb + 0.06)));
    const hx = -0.42;
    const hy = 0.825;
    acc.geo("chrome", new RoundedBoxGeometry(0.15, 0.026, 0.02, 2, 0.008), T4(hx, hy, s * (zAtSide(hx, hy) + 0.004)));
  }
  // wipers resting on the cowl
  for (const z of [-0.12, 0.42]) {
    const st = station(COWL + 0.03);
    acc.geo("trim", new RoundedBoxGeometry(0.012, 0.01, 0.46, 1, 0.003), T4(COWL + 0.025, st.T - 0.004 - 0.02 * Math.abs(z), z - 0.2).multiply(M4().makeRotationY(-0.08)));
  }

  interiorParts(acc);

  // wheels
  const wheelAcc = new Acc();
  wheelParts(wheelAcc, M4());
  const wheelCentres: Vector3[] = [];
  for (const x of [FRONT_AXLE, REAR_AXLE])
    for (const s of [1, -1]) {
      const c = new Vector3(x, WHEEL_R, s * TRACK);
      wheelCentres.push(c);
      if (o.wheels !== false) {
        const m = T4(c.x, c.y, c.z);
        if (s < 0) m.multiply(M4().makeRotationY(Math.PI));
        wheelParts(acc, m);
      }
    }

  const env = makeSkyTexture(o.sun ?? SUN_DIR);
  const materials = makeMaterials(env);
  const { geo, order } = acc.build();
  const list = order.map((r) => materials[r]);
  const w = wheelAcc.build();

  return {
    geometry: geo,
    materials: { ...materials, list },
    /** the role of each geometry group, in order */
    roles: order,
    length: XF - XR,
    width: 2 * Wsp(-1.33),
    height: Tcab(-0.36),
    wheelRadius: WHEEL_R,
    wheelbase: FRONT_AXLE - REAR_AXLE,
    /** one wheel, outer face +z, centred at its hub: for the right side use as is, the left side turned by pi about y */
    wheel: { geometry: w.geo, list: w.order.map((r) => materials[r]), centres: wheelCentres },
    /** the reflection map all the car's materials use: `env.setSun(dir)` redraws it for another sun */
    env,
  };
}

/** a soft dark patch under the car (its own mesh: it should not cast shadows) */
export function makeContactShadow(length = 4.7, width = 1.85) {
  const g = new PlaneGeometry(length + 1.2, width + 1.2).rotateX(-Math.PI / 2).translate(0, 0.004, 0);
  const m = new MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  m.opacityNode = Fn(() => {
    const q = abs(uv().sub(0.5)).mul(vec3(length + 1.2, width + 1.2, 0).xy);
    const d = length > 0 ? max(q.sub(vec3(length / 2 - 0.5, width / 2 - 0.35, 0).xy), 0.0) : q;
    const r = T.length(d);
    const body = float(1).sub(smoothstep(0.0, 0.55, r));
    // darker still right under the tyres
    const wheels = [FRONT_AXLE, REAR_AXLE].flatMap((x) => [-TRACK, TRACK].map((z) => [x, z]));
    const p = uv().sub(0.5).mul(vec3(length + 1.2, -(width + 1.2), 0).xy);
    let w = float(0);
    for (const [x, z] of wheels) w = max(w, float(1).sub(smoothstep(0.05, 0.32, T.length(p.sub(vec3(x, z, 0).xy).mul(vec3(1.0, 2.2, 0).xy)))));
    return body.mul(0.55).add(w.mul(0.35)).min(0.92);
  })();
  const mesh = new Mesh(g, m);
  mesh.renderOrder = 1;
  return mesh;
}

// the body side's z at (x, y), outside the scoop
function zAtSide(x: number, y: number) {
  const s = station(x);
  const yn = (y - s.B) / (s.Hs - s.B);
  const t = Math.min(1, Math.max(0, yn));
  return zside(s, t) - scallop(x, t);
}

function interiorParts(acc: Acc) {
  const box = (w: number, h: number, d: number, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, r);
  // floor, firewall, dash, package tray, rear bulkhead
  acc.geo("interior", box(2.1, 0.03, 1.66, 0.01), T4(-0.5, 0.3, 0));
  acc.geo("interior", box(0.03, 0.56, 1.6, 0.01), T4(0.47, 0.57, 0));
  acc.geo("interior", box(0.26, 0.14, 1.5, 0.05), T4(0.33, 0.79, 0));
  acc.geo("interior", box(0.07, 0.05, 0.48, 0.02), T4(0.22, 0.84, -0.37));
  acc.geo("interior", box(0.82, 0.03, 1.6, 0.01), T4(-1.45, 0.86, 0));
  acc.geo("interior", box(0.03, 0.56, 1.6, 0.01), T4(-1.32, 0.58, 0));
  // front buckets with headrests
  for (const z of [-0.37, 0.37]) {
    acc.geo("interior", box(0.5, 0.13, 0.48, 0.05), T4(-0.06, 0.46, z));
    acc.geo("interior", box(0.12, 0.6, 0.48, 0.05), T4(-0.36, 0.8, z).multiply(M4().makeRotationZ(0.3)));
    acc.geo("interior", box(0.09, 0.17, 0.26, 0.04), T4(-0.47, 1.13, z).multiply(M4().makeRotationZ(0.3)));
  }
  acc.geo("interior", box(0.55, 0.16, 0.2, 0.04), T4(-0.05, 0.42, 0));
  // rear bench
  acc.geo("interior", box(0.45, 0.13, 1.24, 0.05), T4(-0.98, 0.47, 0));
  acc.geo("interior", box(0.1, 0.46, 1.24, 0.05), T4(-1.2, 0.74, 0).multiply(M4().makeRotationZ(0.42)));
  // steering wheel, on the left
  const sw = T4(0.16, 0.95, -0.37).multiply(M4().makeRotationZ(-0.45)).multiply(M4().makeRotationY(-Math.PI / 2));
  acc.geo("interior", new TorusGeometry(0.19, 0.014, 8, 40), sw);
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + ((k - 1) * Math.PI) / 2.2;
    acc.geo("chrome", new RoundedBoxGeometry(0.18, 0.02, 0.008, 1, 0.004).translate(0.09, 0, 0).applyMatrix4(M4().makeRotationZ(a)), sw);
  }
  acc.geo("interior", new CylinderGeometry(0.025, 0.03, 0.4, 12).rotateX(Math.PI / 2).translate(0, 0, -0.2), sw);
}

/** for checking the construction */
export const _debug = { KEYS, BANDS, K, P, station, prof, archTops };
