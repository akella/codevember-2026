// The reef's things, each made once in metres about its own foot (y up) and drawn as many times as it is placed.
// Every vertex carries aV = (tip, ao, part, sway): how near the end of a branch it is (tips are paler), how open it is
// to the light (made here from where it sits in the colony), which part it is (inner walls, spines, stalks...), and how
// much of the swaying it takes (0 at the root).
import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector3 } from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

export type Rnd = () => number;
export const rng = (seed: number): Rnd => {
  let s = Math.floor(seed * 2147483646) % 2147483646 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const v3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const UP = v3(0, 1, 0);

// smooth value noise in 3D (for lumps), the same everywhere for a seed
function hash3(i: number, j: number, k: number, s: number) {
  const h = Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + s * 19.19) * 43758.5453;
  return h - Math.floor(h);
}
export function noise3(x: number, y: number, z: number, s = 0) {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z);
  const f = x - i,
    g = y - j,
    h = z - k;
  const u = f * f * (3 - 2 * f),
    v = g * g * (3 - 2 * g),
    w = h * h * (3 - 2 * h);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (di: number, dj: number, dk: number) => hash3(i + di, j + dj, k + dk, s);
  return (
    L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1
  );
}
export const fbm3 = (x: number, y: number, z: number, s = 0, oct = 3) => {
  let a = 0,
    f = 1,
    amp = 0.5;
  for (let o = 0; o < oct; o++, f *= 2.03, amp *= 0.5) a += noise3(x * f, y * f, z * f, s + o * 7.3) * amp;
  return a;
};

// a mesh being built: positions, normals, aV, and triangles that face the way their corners' normals do
export class Geo {
  p: number[] = [];
  n: number[] = [];
  v: number[] = [];
  i: number[] = [];
  get count() {
    return this.p.length / 3;
  }
  add(p: Vector3, n: Vector3, a = 0, b = 1, c = 0, d = 0) {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.v.push(a, b, c, d);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number) {
    const P = this.p,
      N = this.n;
    const ax = P[b * 3] - P[a * 3],
      ay = P[b * 3 + 1] - P[a * 3 + 1],
      az = P[b * 3 + 2] - P[a * 3 + 2];
    const bx = P[c * 3] - P[a * 3],
      by = P[c * 3 + 1] - P[a * 3 + 1],
      bz = P[c * 3 + 2] - P[a * 3 + 2];
    const fx = ay * bz - az * by,
      fy = az * bx - ax * bz,
      fz = ax * by - ay * bx;
    const sx = N[a * 3] + N[b * 3] + N[c * 3],
      sy = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1],
      sz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    if (fx * sx + fy * sy + fz * sz < 0) this.i.push(a, c, b);
    else this.i.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  merge(o: Geo) {
    const k = this.count;
    this.p.push(...o.p);
    this.n.push(...o.n);
    this.v.push(...o.v);
    for (const x of o.i) this.i.push(x + k);
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute("aV", new BufferAttribute(new Float32Array(this.v), 4));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

// a tube along points with a radius at each, capped with a rounded end; at(k) gives aV for ring k
export function tube(g: Geo, pts: Vector3[], rad: number[], sides: number, at: (k: number) => [number, number, number, number], cap = true) {
  const N = pts.length;
  const T = pts.map((_, k) => pts[Math.min(k + 1, N - 1)].clone().sub(pts[Math.max(k - 1, 0)]).normalize());
  let nr = Math.abs(T[0].y) < 0.9 ? v3(0, 1, 0).cross(T[0]).normalize() : v3(1, 0, 0).cross(T[0]).normalize();
  const rings: number[] = [];
  for (let k = 0; k < N; k++) {
    nr = nr.clone().addScaledVector(T[k], -nr.dot(T[k])).normalize();
    const b = T[k].clone().cross(nr);
    const a = at(k);
    rings.push(g.count);
    for (let s = 0; s < sides; s++) {
      const t = (s / sides) * Math.PI * 2;
      const d = nr.clone().multiplyScalar(Math.cos(t)).addScaledVector(b, Math.sin(t));
      g.add(pts[k].clone().addScaledVector(d, rad[k]), d, a[0], a[1], a[2], a[3]);
    }
  }
  for (let k = 0; k + 1 < N; k++)
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides;
      g.quad(rings[k] + s, rings[k + 1] + s, rings[k + 1] + s1, rings[k] + s1);
    }
  if (cap) {
    const a = at(N - 1);
    const tip = g.add(pts[N - 1].clone().addScaledVector(T[N - 1], rad[N - 1] * 0.9), T[N - 1], a[0], a[1], a[2], a[3]);
    for (let s = 0; s < sides; s++) g.tri(rings[N - 1] + s, rings[N - 1] + ((s + 1) % sides), tip);
  }
}

// a surface over a grid of (s, t) in 0..1, its normal from the grid; at(s, t) gives aV
function sheet(g: Geo, ns: number, nt: number, f: (s: number, t: number) => Vector3, at: (s: number, t: number) => [number, number, number, number], flip = false) {
  const base = g.count;
  const e = 1e-3;
  for (let j = 0; j <= nt; j++)
    for (let i = 0; i <= ns; i++) {
      const s = i / ns,
        t = j / nt;
      const p = f(s, t);
      const ds = f(Math.min(1, s + e), t).sub(f(Math.max(0, s - e), t));
      const dt = f(s, Math.min(1, t + e)).sub(f(s, Math.max(0, t - e)));
      const n = ds.cross(dt);
      if (!(n.lengthSq() > 1e-14)) n.set(0, 1, 0);
      n.normalize();
      if (flip) n.negate();
      const a = at(s, t);
      g.add(p, n, a[0], a[1], a[2], a[3]);
    }
  const W = ns + 1;
  for (let j = 0; j < nt; j++) for (let i = 0; i < ns; i++) g.quad(base + j * W + i, base + j * W + i + 1, base + (j + 1) * W + i + 1, base + (j + 1) * W + i);
}

const randDir = (rnd: Rnd) => {
  const z = rnd() * 2 - 1,
    a = rnd() * Math.PI * 2,
    r = Math.sqrt(1 - z * z);
  return v3(r * Math.cos(a), z, r * Math.sin(a));
};
const perp = (d: Vector3, rnd: Rnd) => randDir(rnd).cross(d).normalize();

// ---------------------------------------------------------------------------------------------------------------
// branching corals: staghorn (long antlers from a few trunks) and a bushy cushion of short upright fingers

type Branch = { pts: Vector3[]; rad: number[]; gen: number };
export function branching(seed: number, kind: "stag" | "bush", lo = false) {
  const rnd = rng(seed);
  const list: Branch[] = [];
  const stag = kind === "stag";
  const grow = (p0: Vector3, dir: Vector3, r0: number, len: number, gen: number) => {
    const seg = stag ? 0.15 : gen === 0 ? 0.07 : 0.06;
    const n = Math.max(2, Math.round(len / seg));
    const rTip = stag ? 0.018 : 0.014;
    const pts = [p0.clone()];
    const rad = [r0];
    const p = p0.clone();
    const d = dir.clone();
    for (let k = 1; k <= n; k++) {
      d.addScaledVector(UP, stag ? 0.09 : gen === 0 ? 0.0 : 0.15).addScaledVector(randDir(rnd), stag ? 0.12 : 0.1).normalize();
      if (!stag && gen === 0) d.y = Math.min(d.y, 0.35);
      p.addScaledVector(d, len / n);
      pts.push(p.clone());
      rad.push(r0 + (rTip - r0) * (k / n));
      if (stag) {
        if (gen < 2 && k < n - 1 && rnd() < (gen === 0 ? 0.42 : 0.3)) {
          const cd = d.clone().applyAxisAngle(perp(d, rnd), 0.55 + 0.35 * rnd());
          grow(p, cd, rad[k] * 0.8, len * ((n - k) / n) * (0.55 + 0.3 * rnd()) + 0.1, gen + 1);
        }
      } else if (gen === 0) {
        // fingers stand up off the low base branches, two or three per step
        const m = 1 + Math.floor(rnd() * 2);
        for (let q = 0; q < m; q++) {
          const cd = v3(0, 1, 0).addScaledVector(randDir(rnd), 0.35).normalize();
          const off = perp(d, rnd).multiplyScalar(rad[k] * 0.6);
          grow(p.clone().add(off), cd, 0.018, 0.07 + 0.11 * rnd() * (1 - 0.5 * (k / n)) + 0.04 * (1 - k / n), 1);
        }
      }
    }
    list.push({ pts, rad, gen });
  };
  if (stag) {
    const m = 6 + Math.floor(rnd() * 4);
    for (let b = 0; b < m; b++) {
      const az = (b / m) * Math.PI * 2 + rnd() * 0.6;
      const el = 0.35 + 0.65 * rnd();
      const dir = v3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      grow(v3((rnd() - 0.5) * 0.2, 0, (rnd() - 0.5) * 0.2), dir, 0.042, 0.55 + 0.5 * rnd(), 0);
    }
  } else {
    const m = 6 + Math.floor(rnd() * 3);
    for (let b = 0; b < m; b++) {
      const az = (b / m) * Math.PI * 2 + rnd() * 0.5;
      grow(v3(0, 0.02, 0), v3(Math.cos(az), 0.25 + 0.2 * rnd(), Math.sin(az)).normalize(), 0.03, 0.32 + 0.18 * rnd(), 0);
    }
  }
  // how high and wide the colony is, for its light
  let H = 0,
    R = 0;
  for (const b of list) for (const p of b.pts) (H = Math.max(H, p.y)), (R = Math.max(R, Math.hypot(p.x, p.z)));
  const g = new Geo();
  for (const [bi, b] of list.entries()) {
    if (lo && !stag && b.gen === 1 && bi % 2) continue;
    const total = b.pts.reduce((a, p, k) => a + (k ? p.distanceTo(b.pts[k - 1]) : 0), 0);
    let along = 0;
    const dist: number[] = b.pts.map((p, k) => (along += k ? p.distanceTo(b.pts[k - 1]) : 0));
    if (lo && stag && b.gen === 2) continue;
    const sides = lo ? 3 : stag ? (b.gen === 0 ? 6 : 5) : b.gen === 0 ? 5 : 4;
    const pts = lo && b.pts.length > 3 ? b.pts.filter((_, k) => k % 2 === 0 || k === b.pts.length - 1) : b.pts;
    const rad = lo && b.pts.length > 3 ? b.rad.filter((_, k) => k % 2 === 0 || k === b.pts.length - 1) : b.rad;
    const dist2 = lo && b.pts.length > 3 ? dist.filter((_, k) => k % 2 === 0 || k === b.pts.length - 1) : dist;
    tube(g, pts, rad.map((r) => (lo ? r * 1.15 : r)), sides, (k) => {
      const p = pts[k];
      const tip = clamp(1 - (total - dist2[k]) / (stag ? 0.16 : 0.06));
      const open = Math.sqrt(clamp(p.y / H)) * 0.7 + 0.3 * clamp(Math.hypot(p.x, p.z) / R);
      return [tip * (b.gen === 0 && !stag ? 0 : 1), 0.25 + 0.75 * open, b.gen, 0];
    });
  }
  return { geo: g.geometry(), H, R };
}

// a table coral: a short stalk under a wide flat plate, ragged at the edge, cupped a little; sometimes a second tier
export function table(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const h = 0.32;
  const stalk = [v3(0, -0.05, 0), v3(0.02, h * 0.5, 0.01), v3(0.0, h + 0.02, 0)];
  tube(g, stalk, [0.09, 0.07, 0.08], lo ? 4 : 7, (k) => [0, 0.15 + 0.1 * k, 2, 0], false);
  const plate = (cx: number, cy: number, cz: number, R0: number, tilt: number) => {
    const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
    const Rt = (t: number) => R0 * (1 + 0.1 * Math.sin(t * 3 + ph[0]) + 0.06 * Math.sin(t * 7 + ph[1]) + 0.03 * Math.sin(t * 13 + ph[2]));
    const at = (r: number, t: number, top: boolean) => {
      const R = Rt(t);
      const s = r / R;
      const y = cy + 0.09 * s * s - 0.02 + tilt * s * Math.cos(t) * R;
      return v3(cx + Math.cos(t) * r, y + (top ? 0.03 + 0.03 * (1 - s) : -0.03 - 0.02 * (1 - s)), cz + Math.sin(t) * r);
    };
    const NA = lo ? 16 : 40,
      NR = lo ? 2 : 6;
    for (const top of [true, false]) {
      sheet(
        g,
        NA,
        NR,
        (a, b) => {
          const t = a * Math.PI * 2;
          return at(Math.pow(Math.max(b, 0.02), 0.8) * Rt(t), t, top);
        },
        (a, b) => [b, top ? 0.75 + 0.25 * b : 0.4 + 0.15 * b, top ? 1 : 0, 0],
        !top,
      );
    }
    // the rim between them
    const base = g.count;
    for (let i = 0; i <= NA; i++) {
      const t = (i / NA) * Math.PI * 2;
      const o = v3(Math.cos(t), 0, Math.sin(t));
      g.add(at(Rt(t), t, true), o, 1, 0.8, 1, 0);
      g.add(at(Rt(t), t, false), o, 1, 0.5, 1, 0);
    }
    for (let i = 0; i < NA; i++) g.quad(base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
  };
  plate(0, h, 0, 0.75 + 0.2 * rnd(), 0.05 * (rnd() - 0.5));
  return g.geometry();
}

// a dome: a brain coral (smooth, its grooves are painted) or a boulder coral (lumpy)
export function dome(seed: number, lumpy: boolean, lo = false) {
  const rnd = rng(seed);
  const s0 = rnd() * 100;
  const g = new Geo();
  const NA = lo ? 12 : 30,
    NP = lo ? 5 : 13;
  const f = (a: number, b: number) => {
    const th = a * Math.PI * 2;
    const ph = b * Math.PI * 0.56; // a little past the equator, into the sand
    const d = v3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    const n = lumpy ? 0.2 * fbm3(d.x * 1.6, d.y * 1.6, d.z * 1.6, s0, 3) + 0.05 * noise3(d.x * 6, d.y * 6, d.z * 6, s0) : 0.06 * fbm3(d.x * 1.3, d.y * 1.3, d.z * 1.3, s0, 2);
    const r = 1 + n;
    return v3(d.x * r, d.y * r * (lumpy ? 0.8 : 0.7) - 0.08, d.z * r);
  };
  sheet(
    g,
    NA,
    NP,
    (a, b) => f(a, b),
    (_a, b) => [0, 1 - 0.65 * smooth(0.55, 1, b), 0, 0],
    false,
  );
  // close the top (the grid's first row is a single point, so it is already closed)
  return mergeClose(g.geometry());
}

// weld corners that meet (the seam of a grid that goes round), and smooth the normals there
function mergeClose(geo: BufferGeometry) {
  geo.deleteAttribute("normal");
  const m = mergeVertices(geo, 1e-4);
  m.computeVertexNormals();
  return m;
}

// foliose plates and lettuce: a whorl of thin ruffled leaves, upright near the middle and spreading out at the edge
export function plates(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  // tiers of broad shelves, each a fan of a circle, cupped up at the edge and gently waved
  const m = 4 + Math.floor(rnd() * 3);
  for (let L = 0; L < m; L++) {
    const az = (L / m) * Math.PI * 2 + rnd() * 0.8;
    const rise = 0.12 + 0.35 * rnd();
    const R = 0.4 + 0.35 * rnd();
    const half = 0.7 + 0.5 * rnd();
    const nr = 2 + Math.floor(rnd() * 2);
    const ph = rnd() * 6.28;
    const base = v3((rnd() - 0.5) * 0.15, 0.03 + rnd() * 0.25, (rnd() - 0.5) * 0.15);
    sheet(
      g,
      lo ? 6 : 14,
      lo ? 2 : 5,
      (a, b) => {
        const t = az + (a - 0.5) * 2 * half;
        const r = (0.05 + 0.95 * b) * R * (1 + 0.12 * Math.sin(a * 7 + ph));
        const wave = 0.035 * b * b * Math.sin((a - 0.5) * nr * 6.28 + ph);
        return v3(base.x + Math.cos(t) * r, base.y + r * Math.tan(rise) + 0.12 * b * b * R + wave, base.z + Math.sin(t) * r);
      },
      (_a, b) => [b, 0.4 + 0.6 * b, 0, b * 0.15],
    );
  }
  return g.geometry();
}

// a sea fan: a net of fine branches in one plane (x, y), cupped a little; ribbons facing z, lit through
export function fan(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const segs: [Vector3, Vector3, number, number][] = [];
  // the outline it fills: wider than tall, round at the top
  const inside = (p: Vector3) => p.y > 0 && (p.x / 0.95) ** 2 + ((p.y - 0.3) / 0.75) ** 2 < 1;
  const grow = (p: Vector3, ang: number, w: number, gen: number) => {
    let a = ang;
    const q = p.clone();
    const n = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      a += (rnd() - 0.5) * 0.3;
      // pulled a little outward from the foot, so the net spreads to fill the outline
      const radial = Math.atan2(q.x, q.y + 0.1);
      a += (radial - a) * 0.08;
      const step = (lo ? 0.07 : 0.045) + 0.03 * rnd();
      const nq = q.clone().add(v3(Math.sin(a) * step, Math.cos(a) * step, 0));
      if (!inside(nq)) return;
      segs.push([q.clone(), nq.clone(), w, gen]);
      q.copy(nq);
      w *= 0.95;
    }
    if (gen < (lo ? 5 : 8) && segs.length < (lo ? 160 : 900)) {
      const spread = 0.3 + 0.35 * rnd();
      grow(q, a - spread * (0.4 + 0.2 * rnd()), w * 0.85, gen + 1);
      grow(q, a + spread * (0.4 + 0.2 * rnd()), w * 0.85, gen + 1);
    }
  };
  // a short trunk, then the main limbs spread across the fan
  const trunk = v3(0, 0.12, 0);
  segs.push([v3(0, -0.04, 0), trunk.clone(), 0.035, 0]);
  const m = 4 + Math.floor(rnd() * 2);
  for (let k = 0; k < m; k++) grow(trunk, -1.15 + (2.3 * (k + 0.5)) / m + (rnd() - 0.5) * 0.2, 0.024, 1);
  // the net closes up: twigs that end near another branch join it
  const tipsAt = segs.slice();
  for (const e of tipsAt) {
    if (rnd() > (lo ? 0.0 : 0.6)) continue;
    for (let t = 0; t < 6; t++) {
      const o = tipsAt[Math.floor(rnd() * tipsAt.length)];
      const d = o[1].distanceTo(e[1]);
      if (d > 0.025 && d < 0.08) {
        segs.push([e[1].clone(), o[1].clone(), Math.min(e[2], o[2]) * 0.8, 9]);
        break;
      }
    }
  }
  const cup = (p: Vector3) => p.clone().setZ(0.18 * p.x * p.x + 0.06 * p.y * p.y + 0.02 * Math.sin(p.y * 9));
  for (const [a, b, w, gen] of segs) {
    const A = cup(a),
      B = cup(b);
    const d = B.clone().sub(A);
    const side = v3(-d.y, d.x, 0).normalize().multiplyScalar(Math.max(w, 0.007) * (lo ? 0.8 : 0.5));
    const nA = v3(-0.36 * A.x, -0.12 * A.y, 1).normalize();
    const nB = v3(-0.36 * B.x, -0.12 * B.y, 1).normalize();
    const ta = clamp(a.length() / 1.0),
      tb = clamp(b.length() / 1.0);
    const i0 = g.add(A.clone().sub(side), nA, ta, 0.9, gen / 9, ta);
    const i1 = g.add(A.clone().add(side), nA, ta, 0.9, gen / 9, ta);
    const i2 = g.add(B.clone().add(side), nB, tb, 0.9, gen / 9, tb);
    const i3 = g.add(B.clone().sub(side), nB, tb, 0.9, gen / 9, tb);
    g.quad(i0, i1, i2, i3);
  }
  // the web between the branches: a sheet over the outline, its holes cut in the shader (part 2)
  const c0 = v3(0, 0.42, 0);
  const cn = v3(0, 0, 1);
  const ci = g.add(cup(c0).setZ(cup(c0).z - 0.004), cn, 0, 0.9, 2, 0.2);
  const ring: number[] = [];
  const NR = lo ? 14 : 28;
  for (let k = 0; k < NR; k++) {
    const t = -Math.PI + (k / NR) * Math.PI * 2;
    const p = v3(0.9 * Math.sin(t), Math.max(0.06, 0.3 + 0.7 * Math.cos(t)), 0);
    const q = cup(p);
    q.z -= 0.004;
    const r = clamp(p.length());
    ring.push(g.add(q, v3(-0.36 * p.x, -0.12 * p.y, 1).normalize(), r, 0.9, 2, r));
  }
  for (let k = 0; k < NR; k++) g.tri(ci, ring[k], ring[(k + 1) % NR]);
  return g.geometry();
}

// tube sponges: a few tall open tubes from one foot, flaring a little at the rim, dark inside
export function tubes(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const m = 3 + Math.floor(rnd() * 4);
  for (let k = 0; k < m; k++) {
    const lean = v3((rnd() - 0.5) * 0.5, 1, (rnd() - 0.5) * 0.5).normalize();
    const h = 0.35 + 0.7 * rnd();
    const r0 = 0.06 + 0.06 * rnd();
    const foot = v3((rnd() - 0.5) * 0.15, -0.05, (rnd() - 0.5) * 0.15);
    const N = lo ? 2 : 4;
    const S = lo ? 5 : 8;
    const ring = (t: number) => foot.clone().addScaledVector(lean, h * t).add(v3(0, 0, 0)).addScaledVector(v3(lean.x, 0, lean.z), 0.15 * t * t);
    const R = (t: number) => r0 * (0.8 + 0.35 * t + 0.25 * smooth(0.8, 1, t));
    const outer: number[] = [],
      inner: number[] = [];
    for (let j = 0; j <= N; j++) {
      const t = j / N;
      const c = ring(t);
      for (let s = 0; s < S; s++) {
        const a = (s / S) * Math.PI * 2;
        const d = v3(Math.cos(a), 0, Math.sin(a));
        const lump = 1 + 0.08 * Math.sin(a * 3 + t * 7 + k);
        outer.push(g.add(c.clone().addScaledVector(d, R(t) * lump), d, t, 0.45 + 0.55 * t, 0, t * 0.1));
      }
    }
    for (let j = 2; j <= N; j++) {
      const t = j / N;
      const c = ring(t);
      for (let s = 0; s < S; s++) {
        const a = (s / S) * Math.PI * 2;
        const d = v3(Math.cos(a), 0, Math.sin(a));
        inner.push(g.add(c.clone().addScaledVector(d, R(t) * 0.78), d.clone().negate(), t, 0.15 * t, 1, t * 0.1));
      }
    }
    for (let j = 0; j < N; j++) for (let s = 0; s < S; s++) g.quad(outer[j * S + s], outer[(j + 1) * S + s], outer[(j + 1) * S + ((s + 1) % S)], outer[j * S + ((s + 1) % S)]);
    for (let j = 0; j < N - 2; j++) for (let s = 0; s < S; s++) g.quad(inner[j * S + s], inner[(j + 1) * S + s], inner[(j + 1) * S + ((s + 1) % S)], inner[j * S + ((s + 1) % S)]);
    // the lip
    const top = N * S,
      itop = (N - 2) * S;
    const c = ring(1);
    const lip: number[] = [];
    for (let s = 0; s < S; s++) {
      const a = (s / S) * Math.PI * 2;
      const d = v3(Math.cos(a), 0, Math.sin(a));
      lip.push(g.add(c.clone().addScaledVector(d, R(1) * 0.9).addScaledVector(lean, 0.012), lean, 1, 1, 0, 0.1));
    }
    for (let s = 0; s < S; s++) {
      const s1 = (s + 1) % S;
      g.quad(outer[top + s], lip[s], lip[s1], outer[top + s1]);
      g.quad(lip[s], inner[itop + s], inner[itop + s1], lip[s1]);
    }
  }
  return g.geometry();
}

// a barrel sponge: a big ridged vase, open on top and dark down inside
export function barrel(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const S = lo ? 10 : 28,
    N = lo ? 4 : 9;
  const ph = rnd() * 6;
  const prof = (t: number) => 0.2 + 0.32 * Math.pow(t, 0.8) + 0.18 * Math.pow(t, 6) + 0.03 * Math.sin(t * 7);
  const ridge = (a: number, t: number) => 1 + 0.08 * Math.pow(Math.abs(Math.sin(a * 6 + ph + t * 0.8)), 0.6) - 0.04 + 0.1 * noise3(Math.cos(a) * 1.5, t * 2, Math.sin(a) * 1.5, ph);
  const H = 0.95;
  const outer: number[] = [];
  for (let j = 0; j <= N; j++) {
    const t = j / N;
    for (let s = 0; s < S; s++) {
      const a = (s / S) * Math.PI * 2;
      const r = prof(t) * ridge(a, t);
      const p = v3(Math.cos(a) * r, t * H - 0.06, Math.sin(a) * r);
      outer.push(g.add(p, v3(Math.cos(a), 0.15, Math.sin(a)).normalize(), t, 0.35 + 0.65 * t, 0, 0));
    }
  }
  const inner: number[] = [];
  const NI = lo ? 1 : 4;
  for (let j = 0; j <= NI; j++) {
    const t = 1 - (j / NI) * 0.6;
    for (let s = 0; s < S; s++) {
      const a = (s / S) * Math.PI * 2;
      const r = prof(t) * 0.8;
      inner.push(g.add(v3(Math.cos(a) * r, t * H - 0.06, Math.sin(a) * r), v3(-Math.cos(a), 0, -Math.sin(a)), t, 0.1 * (1 - j / NI), 1, 0));
    }
  }
  for (let j = 0; j < N; j++) for (let s = 0; s < S; s++) g.quad(outer[j * S + s], outer[(j + 1) * S + s], outer[(j + 1) * S + ((s + 1) % S)], outer[j * S + ((s + 1) % S)]);
  for (let j = 0; j < NI; j++) for (let s = 0; s < S; s++) g.quad(inner[j * S + s], inner[(j + 1) * S + s], inner[(j + 1) * S + ((s + 1) % S)], inner[j * S + ((s + 1) % S)]);
  for (let s = 0; s < S; s++) g.quad(outer[N * S + s], outer[N * S + ((s + 1) % S)], inner[(s + 1) % S], inner[s]);
  // the bottom of the inside
  const c = g.add(v3(0, (1 - 0.6) * H - 0.06, 0), v3(0, 1, 0), 0.4, 0, 1, 0);
  for (let s = 0; s < S; s++) g.tri(inner[NI * S + s], inner[NI * S + ((s + 1) % S)], c);
  return g.geometry();
}

// a soft coral tree: a pale translucent trunk forking into branches that end in tight clusters of polyps
export function softTree(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const blob = new IcosahedronGeometry(1, 0);
  const bp = blob.attributes.position;
  const H = 0.75;
  const grow = (p: Vector3, d: Vector3, r: number, len: number, gen: number) => {
    const n = 3;
    const pts = [p.clone()];
    const rad = [r];
    const q = p.clone();
    const dd = d.clone();
    for (let k = 1; k <= n; k++) {
      dd.addScaledVector(UP, 0.15).addScaledVector(randDir(rnd), 0.2).normalize();
      q.addScaledVector(dd, len / n);
      pts.push(q.clone());
      rad.push(r * (1 - 0.25 * (k / n)));
    }
    tube(g, pts, rad, lo ? 3 : 5, (k) => [0, 0.5 + 0.5 * clamp(pts[k].y / H), 0, clamp(pts[k].y / H) ** 1.5], gen >= 2);
    if (gen < 2) {
      const m = 2 + Math.floor(rnd() * 2);
      for (let c = 0; c < m; c++) grow(q, dd.clone().applyAxisAngle(perp(dd, rnd), 0.5 + 0.4 * rnd()), rad[n] * 0.75, len * 0.75, gen + 1);
    } else {
      // the polyps: a tight bunch of little balls
      const nb = lo ? 2 : 5 + Math.floor(rnd() * 3);
      for (let b = 0; b < nb; b++) {
        const c = q.clone().addScaledVector(randDir(rnd), 0.035 + 0.02 * rnd()).addScaledVector(dd, 0.02);
        const br = (0.028 + 0.016 * rnd()) * (lo ? 1.7 : 1);
        const base = g.count;
        const sw = clamp(c.y / H) ** 1.5;
        for (let i = 0; i < bp.count; i++) {
          const d = v3(bp.getX(i), bp.getY(i), bp.getZ(i));
          g.add(c.clone().addScaledVector(d, br), d, 1, 0.6 + 0.4 * clamp(c.y / H), 1, sw);
        }
        for (let i = 0; i < bp.count; i += 3) g.tri(base + i, base + i + 1, base + i + 2);
      }
    }
  };
  grow(v3(0, -0.03, 0), v3(0, 1, 0), 0.045, 0.32, 0);
  return g.geometry();
}

// sea whips: a bunch of long thin rods from one foot, bending as they rise
export function whips(seed: number, lo = false) {
  const rnd = rng(seed);
  const g = new Geo();
  const m = 6 + Math.floor(rnd() * 6);
  for (let k = 0; k < m; k++) {
    const d = v3((rnd() - 0.5) * 0.7, 1, (rnd() - 0.5) * 0.7).normalize();
    const len = 0.5 + 0.8 * rnd();
    const pts: Vector3[] = [];
    const n = 7;
    const q = v3((rnd() - 0.5) * 0.06, -0.02, (rnd() - 0.5) * 0.06);
    for (let j = 0; j <= n; j++) {
      pts.push(q.clone());
      d.addScaledVector(v3(d.x, 0, d.z), 0.12).addScaledVector(randDir(rnd), 0.05).normalize();
      q.addScaledVector(d, len / n);
    }
    const pp = lo ? pts.filter((_, j) => j % 2 === 1 || j === 0) : pts;
    tube(g, pp, pp.map((_, j) => 0.013 * (1 - 0.5 * (j / (pp.length - 1)))), lo ? 3 : 4, (j) => [j / (pp.length - 1), 0.5 + 0.5 * (j / (pp.length - 1)), 0, (j / (pp.length - 1)) ** 1.6]);
  }
  return g.geometry();
}

// an anemone: a short column, an oral disc, and many tentacles swollen at their tips
export function anemone(seed: number) {
  const rnd = rng(seed);
  const g = new Geo();
  const col = [v3(0, -0.03, 0), v3(0, 0.05, 0), v3(0, 0.09, 0)];
  tube(g, col, [0.09, 0.08, 0.1], 10, (k) => [0, 0.3 + 0.2 * k, 2, 0], false);
  // the disc
  const c = g.add(v3(0, 0.095, 0), v3(0, 1, 0), 0, 0.5, 3, 0);
  const ring: number[] = [];
  for (let s = 0; s < 10; s++) {
    const a = (s / 10) * Math.PI * 2;
    ring.push(g.add(v3(Math.cos(a) * 0.12, 0.09, Math.sin(a) * 0.12), v3(0, 1, 0), 0, 0.5, 3, 0));
  }
  for (let s = 0; s < 10; s++) g.tri(c, ring[s], ring[(s + 1) % 10]);
  const nT = 60;
  for (let t = 0; t < nT; t++) {
    const rr = 0.02 + 0.08 * Math.sqrt(rnd());
    const a = rnd() * Math.PI * 2;
    const base = v3(Math.cos(a) * rr, 0.09, Math.sin(a) * rr);
    const d = v3(Math.cos(a) * (0.3 + rr * 4), 1, Math.sin(a) * (0.3 + rr * 4)).normalize();
    const len = 0.16 + 0.1 * rnd();
    const pts: Vector3[] = [];
    const q = base.clone();
    for (let j = 0; j <= 4; j++) {
      pts.push(q.clone());
      d.addScaledVector(v3(Math.cos(a), -0.25, Math.sin(a)), 0.16).addScaledVector(randDir(rnd), 0.1).normalize();
      q.addScaledVector(d, len / 4);
    }
    tube(g, pts, [0.009, 0.008, 0.007, 0.0075, 0.009], 3, (j) => [j / 4, 0.55 + 0.45 * (j / 4), 1, (j / 4) ** 1.3]);
  }
  return g.geometry();
}

// sea grass: a tuft of long narrow blades curving out
export function grass(seed: number) {
  const rnd = rng(seed);
  const g = new Geo();
  const m = 10 + Math.floor(rnd() * 8);
  for (let k = 0; k < m; k++) {
    const a = rnd() * Math.PI * 2;
    const lean = 0.1 + 0.4 * rnd();
    const len = 0.25 + 0.5 * rnd();
    const w = 0.012 + 0.01 * rnd();
    const foot = v3(Math.cos(a) * 0.06 * rnd(), -0.02, Math.sin(a) * 0.06 * rnd());
    const out = v3(Math.cos(a), 0, Math.sin(a));
    const side = v3(-Math.sin(a), 0, Math.cos(a));
    sheet(
      g,
      1,
      5,
      (s, t) => foot.clone().addScaledVector(UP, len * t * (1 - lean * 0.4 * t)).addScaledVector(out, len * lean * t * t).addScaledVector(side, (s - 0.5) * w * (1 - 0.6 * t)),
      (_s, t) => [t, 0.4 + 0.6 * t, 0, t ** 1.5],
    );
  }
  return g.geometry();
}

// a sea urchin: a flattened ball bristling with long spines
export function urchin(seed: number) {
  const rnd = rng(seed);
  const g = new Geo();
  const ball = mergeVertices(new IcosahedronGeometry(0.06, 1).deleteAttribute("normal").deleteAttribute("uv"));
  const bp = ball.attributes.position;
  const base = g.count;
  for (let i = 0; i < bp.count; i++) {
    const p = v3(bp.getX(i), bp.getY(i) * 0.75 + 0.03, bp.getZ(i));
    g.add(p, p.clone().sub(v3(0, 0.03, 0)).normalize(), 0, 0.6, 0, 0);
  }
  const idx = ball.index!;
  for (let i = 0; i < idx.count; i += 3) g.tri(base + idx.getX(i), base + idx.getX(i + 1), base + idx.getX(i + 2));
  const n = 56;
  for (let k = 0; k < n; k++) {
    const y = 1 - (k / (n - 1)) * 1.2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = k * 2.39996;
    const d = v3(Math.cos(a) * r, y, Math.sin(a) * r).add(randDir(rnd).multiplyScalar(0.15)).normalize();
    const root = v3(d.x * 0.055, d.y * 0.04 + 0.03, d.z * 0.055);
    const tip = root.clone().addScaledVector(d, 0.11 + 0.09 * rnd());
    const p1 = perp(d, rnd);
    const p2 = d.clone().cross(p1);
    const ids: number[] = [];
    for (let s = 0; s < 3; s++) {
      const t = (s / 3) * Math.PI * 2;
      const o = p1.clone().multiplyScalar(Math.cos(t)).addScaledVector(p2, Math.sin(t));
      ids.push(g.add(root.clone().addScaledVector(o, 0.005), o, 0, 0.6, 1, 0));
    }
    const ti = g.add(tip, d, 1, 1, 1, 0);
    for (let s = 0; s < 3; s++) g.tri(ids[s], ids[(s + 1) % 3], ti);
  }
  return g.geometry();
}

// a starfish: five plump arms, flat below
export function starfish(seed: number) {
  const rnd = rng(seed);
  const g = new Geo();
  const ph = rnd() * 6;
  const R = (t: number) => 0.035 + 0.115 * Math.pow(0.5 + 0.5 * Math.cos(t * 5), 1.6) * (1 + 0.08 * Math.sin(t * 3 + ph));
  sheet(
    g,
    60,
    4,
    (a, b) => {
      const t = a * Math.PI * 2;
      const r = R(t) * b;
      const h = 0.028 * Math.sqrt(Math.max(0, 1 - b * b)) * (0.5 + 0.5 * (R(t) / 0.15)) + 0.004;
      const curl = 0.01 * Math.sin(t * 5 + ph) * b;
      return v3(Math.cos(t) * r, h + curl, Math.sin(t) * r);
    },
    (_a, b) => [b, 0.8, 0, 0],
    false,
  );
  return mergeClose(g.geometry());
}

// a conch-ish shell: a tube wound on a cone, growing as it goes
export function shell(seed: number) {
  const rnd = rng(seed);
  void rnd;
  const g = new Geo();
  const pts: Vector3[] = [];
  const rad: number[] = [];
  const n = 26;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const a = t * Math.PI * 2 * 3.2;
    const gr = Math.pow(t, 1.6);
    pts.push(v3(Math.cos(a) * 0.05 * gr, 0.02 + 0.12 * (1 - t) * 0.6 + 0.02 * gr, Math.sin(a) * 0.05 * gr).applyAxisAngle(v3(1, 0, 0), 1.2));
    rad.push(0.004 + 0.045 * gr);
  }
  tube(g, pts, rad, 8, (k) => [k / n, 0.7, 0, 0]);
  return g.geometry();
}

// a giant clam: two wavy-lipped valves gaping, the bright mantle between them
export function clam(seed: number) {
  const rnd = rng(seed);
  void rnd;
  const g = new Geo();
  const L = 0.32,
    Wd = 0.16;
  for (const sgn of [1, -1]) {
    sheet(
      g,
      16,
      5,
      (a, b) => {
        const x = (a - 0.5) * 2 * L * Math.sin(Math.PI * (0.15 + 0.7 * b) * 0.5 + 0.3);
        const wave = 0.02 * Math.sin(a * Math.PI * 10) * b;
        const z = sgn * (Wd * b * (1 - 0.3 * b) + 0.015);
        return v3(x, 0.12 * b + wave, z * (1 - Math.pow(Math.abs(a - 0.5) * 2, 3) * 0.5));
      },
      (_a, b) => [b, 0.5 + 0.5 * b, 0, 0],
      sgn < 0,
    );
  }
  // the mantle: a wavy fat lip along the gape
  sheet(
    g,
    20,
    3,
    (a, b) => {
      const x = (a - 0.5) * 2 * L * 0.92;
      const ang = b * Math.PI;
      const env = Math.sin(Math.PI * a);
      const w = 0.03 + 0.06 * env;
      return v3(x, 0.115 + 0.03 * env + Math.sin(ang) * 0.03 * env + 0.01 * Math.sin(a * 40), Math.cos(ang) * w * (1 + 0.2 * Math.sin(a * 23)));
    },
    (a, b) => [a, 0.9, 1, b],
  );
  return g.geometry();
}

// a piece of rubble or a small rock: a lumpy ball, flat below
export function lump(seed: number, detail = 1, amp = 0.35) {
  const s0 = seed * 31.7;
  const ico = new IcosahedronGeometry(1, detail);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const g = mergeVertices(ico);
  const p = g.attributes.position;
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    v.multiplyScalar(1 + amp * fbm3(v.x * 1.2, v.y * 1.2, v.z * 1.2, s0, 3));
    if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.2;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const n = p.count;
  const av = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) av.set([0, 0.6 + 0.4 * smooth(-0.3, 0.8, p.getY(i)), 0, 0], i * 4);
  g.setAttribute("aV", new BufferAttribute(av, 4));
  return g;
}
