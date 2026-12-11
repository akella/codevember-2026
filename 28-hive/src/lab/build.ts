// The hive, as lists of simple things: the air (balls that run into each other, the tunnel), strands (chains of
// tapering capsules: tendons from wall to wall, their roots, the cords the sacs hang by, veins over the windows),
// sacs (thin skins with something dark inside and a light), windows (bowls cut into the wall behind a drum skin
// of the wall's own surface, a light at the back), and the lights. bake.wgsl turns the lists into a volume of
// distances; everything here repeats every PERIOD along z, so the walk through it loops.
export const PERIOD = 32; // metres along the tunnel
export const DIMS = [192, 128, 448] as const; // cells of the volume
export const VOX = PERIOD / DIMS[2];
export const BOX_MIN = [(-DIMS[0] * VOX) / 2, -1.6, 0] as const;
export const BOX_SIZE = [DIMS[0] * VOX, DIMS[1] * VOX, PERIOD] as const;
export const SLAB = 8; // cells along z in one slab of the strands' lists
export const REACH = 1.5; // no stored distance is longer than this (a strand is looked for only this far off)
export const GLINT = { cell: 2, far: 7, n: [Math.ceil((DIMS[0] * VOX) / 2), Math.ceil((DIMS[1] * VOX) / 2), PERIOD / 2] }; // a coarse grid of which lights are near
export const K_AIR = 1.0,
  K_FLOOR = 0.6,
  K_WALL = 0.35;

const K1 = (Math.PI * 2) / PERIOD;
type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const wrapZ = (dz: number) => dz - PERIOD * Math.round(dz / PERIOD);
/** b seen from a, by the nearest way round the loop */
const apart = (a: V3, b: V3): V3 => [b[0] - a[0], b[1] - a[1], wrapZ(b[2] - a[2])];

/** the middle of the tunnel */
export const pathX = (z: number) => 1.1 * Math.sin(K1 * z) + 0.5 * Math.sin(2 * K1 * z + 1.3);
/** where the eye is when it is z along (the walk; index.ts adds the steps) */
export const eyeAt = (z: number): V3 => [0.55 * pathX(z), 1.62, z];

// ---- the same field as bake.wgsl's cave0, for finding walls to hang things on
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const wob = (x: number, y: number, z: number) =>
  0.25 * Math.sin(0.9 * x + 2 * K1 * z + 1.0) * Math.sin(0.8 * y + 2.0) + 0.18 * Math.sin(1.7 * y + 3 * K1 * z + 4.0) * Math.sin(1.3 * x - 0.5) + 0.1 * Math.sin(2.3 * x + 5 * K1 * z + 0.7) * Math.sin(2.1 * y + 1.1);
const floorH = (x: number, z: number) => -0.08 + 0.13 * Math.sin(0.9 * x + 2 * K1 * z + 0.3) + 0.09 * Math.sin(1.7 * x - 3 * K1 * z + 2.1) + 0.06 * Math.sin(2.9 * x + 5 * K1 * z + 4.0);

export type Scene = ReturnType<typeof build>;

export function build(seed = 1, opts: { windows?: number; tendons?: number; hangers?: number; clusters?: number; waves?: number; grubs?: boolean; drips?: number; webs?: number } = {}) {
  const want = { windows: 22, tendons: 30, hangers: 16, clusters: 6, waves: 2, grubs: true, drips: 0, webs: 0, ...opts };
  let s = (seed * 2654435761) >>> 0;
  const rnd = (lo = 0, hi = 1) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return lo + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo);
  };
  const rnd3 = (): V3 => {
    for (;;) {
      const v: V3 = [rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)];
      if (dot(v, v) < 1 && dot(v, v) > 0.01) return v;
    }
  };

  // ---- the air
  const halfX = BOX_SIZE[0] / 2,
    top = BOX_MIN[1] + BOX_SIZE[1];
  const spheres: number[] = [];
  const ball = (x: number, y: number, z: number, r: number) => {
    r = Math.min(r, halfX - 0.55 - Math.abs(x), top - 0.6 - y);
    spheres.push(x, y, ((z % PERIOD) + PERIOD) % PERIOD, r);
  };
  for (let i = 0; i < 16; i++) {
    const z = i * 2 + rnd(-0.5, 0.5);
    ball(pathX(z) + rnd(-0.7, 0.7), 1.9 + rnd(-0.3, 0.9), z, 3.0 + rnd(0, 0.9) + (rnd() < 0.2 ? 0.5 : 0));
  }
  for (let i = 0; i < 6; i++) {
    const z = rnd(0, PERIOD),
      side = rnd() < 0.5 ? -1 : 1;
    ball(pathX(z) + side * rnd(2.8, 3.8), rnd(0.8, 2.6), z, rnd(1.4, 2.1));
  }
  const nSph = spheres.length / 4;
  const cave0 = (p: V3) => {
    let air = 1e9;
    for (let i = 0; i < nSph; i++) {
      const dz = wrapZ(p[2] - spheres[i * 4 + 2]);
      air = smin(air, Math.hypot(p[0] - spheres[i * 4], p[1] - spheres[i * 4 + 1], dz) - spheres[i * 4 + 3], K_AIR);
    }
    return smin(-air + wob(p[0], p[1], p[2]), p[1] - floorH(p[0], p[2]), K_FLOOR);
  };
  const grad = (p: V3): V3 => {
    const e = 0.02;
    return norm([cave0([p[0] + e, p[1], p[2]]) - cave0([p[0] - e, p[1], p[2]]), cave0([p[0], p[1] + e, p[2]]) - cave0([p[0], p[1] - e, p[2]]), cave0([p[0], p[1], p[2] + e]) - cave0([p[0], p[1], p[2] - e])]);
  };
  /** the wall met going from o along d: where, and its normal (into the air) */
  const trace = (o: V3, d: V3, far = 14) => {
    let t = 0;
    for (let i = 0; i < 200 && t < far; i++) {
      const p = add(o, mul(d, t));
      const h = cave0(p);
      if (h < 0.008) return { at: p, n: grad(p), t };
      t += h * 0.7;
    }
    return null;
  };

  // ---- strands: chains of capsules. A chain is one smooth thing (its pieces are joined with a plain min, so
  // they do not swell where they meet); chains melt into each other and into the walls
  const caps: number[] = []; // a.xyz ra, b.xyz rb, chain, melt, 0, 0
  let chains = 0;
  /** grain: how far round it the flesh takes its grain from this strand (0: it gives none) */
  /** from: how far along it its first point counts as being (the pulse that runs down a strand goes by this:
   *  march.wgsl, fn nodeAt) */
  const chain = (pts: V3[], radii: number[], melt: number, grain = 0.4, from = 0) => {
    for (let i = 0; i + 1 < pts.length; i++) caps.push(...pts[i], radii[i], ...pts[i + 1], radii[i + 1], chains, melt, 0, 0);
    chains++;
    if (grain > 0) axis(pts, radii, grain, undefined, from);
  };
  // ---- the grain of the flesh: fibres run along a strand, and turn about it as they go. Each strand is kept
  // again as a line with a frame carried along it (frames: one direction across, at each point), so that a
  // place near it can be told where it is across the strand and how far along (fibre.wgsl)
  const axes: number[] = []; // a.xyz along, b.xyz along, across at a + radius, across at b + radius, strand, reach, 0, 0
  let strandsWithGrain = 0;
  const axis = (pts: V3[], radii: number[], reach: number, frames?: V3[], from = 0) => {
    const n = pts.length,
      spin = rnd(-1.6, 1.6);
    let e: V3 | null = null,
      along = from;
    const across: V3[] = [];
    for (let i = 0; i < n; i++) {
      const tan = norm(sub(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]));
      if (frames) across.push(frames[i]);
      else {
        e = e ?? cross(tan, rnd3());
        e = norm(sub(e, mul(tan, dot(e, tan))));
        const a = i ? spin * len(sub(pts[i], pts[i - 1])) : 0;
        e = add(mul(e, Math.cos(a)), mul(cross(tan, e), Math.sin(a)));
        across.push(e);
      }
    }
    for (let i = 0; i + 1 < n; i++) {
      const L = len(sub(pts[i + 1], pts[i]));
      axes.push(...pts[i], along, ...pts[i + 1], along + L, ...across[i], radii[i], ...across[i + 1], radii[i + 1], strandsWithGrain, reach, 0, 0);
      along += L;
    }
    strandsWithGrain++;
  };
  const bezier = (a: V3, c: V3, b: V3, t: number): V3 => add(add(mul(a, (1 - t) * (1 - t)), mul(c, 2 * t * (1 - t))), mul(b, t * t));

  // ---- windows
  const windows: number[] = []; // a.xyz R, n.xyz bulge
  const emitters: number[] = []; // pos.xyz radius, power, phase, kind (0 window, 1 sac), 0
  type Win = { hit: V3; a: V3; n: V3; R: number; o: V3 };
  const wins: Win[] = [];
  const phaseAt = (z: number) => ((((want.waves * z) / PERIOD) % 1) + 1) % 1;
  const tryWindow = (o: V3, d: V3, R: number) => {
    const h = trace(o, d);
    if (!h) return false;
    const a = sub(h.at, mul(h.n, 0.35 * R));
    if (Math.abs(a[0]) + R > halfX - 0.3 || a[1] + R > top - 0.3 || h.at[1] - 0.6 * R < 0.35) return false;
    if (cave0(sub(a, mul(h.n, R))) > -0.35) return false; // the bowl would come out into another chamber
    for (const w of wins) if (len(apart(a, w.a)) < R + w.R + 0.1) return false;
    wins.push({ hit: h.at, a, n: h.n, R, o });
    return true;
  };
  const sightFrom = (z: number): V3 => [pathX(z), 1.8, z];
  const wallDir = (): V3 => {
    const th = rnd(0.1, 0.9) * Math.PI;
    return norm([Math.cos(th), Math.sin(th) * rnd(0.5, 1), rnd(-0.45, 0.45)]);
  };
  const big = Math.round(want.windows * 0.3);
  for (let n = 0; n < 300 && wins.length < big; n++) tryWindow(sightFrom(rnd(0, PERIOD)), wallDir(), rnd(1.0, 1.5));
  // (small ones crowd round the big ones, with only a rim between them, as cells do)
  for (let n = 0; n < 900 && wins.length < want.windows; n++) {
    const R = rnd(0.4, 0.85);
    if (wins.length && rnd() < 0.8) {
      const w = wins[Math.floor(rnd() * Math.min(wins.length, big + 4))];
      const tan = norm(cross(w.n, rnd3()));
      const q = add(w.hit, mul(tan, 0.94 * (w.R + R) + rnd(0.14, 0.3)));
      tryWindow(w.o, norm(apart(w.o, q)), R);
    } else tryWindow(sightFrom(rnd(0, PERIOD)), wallDir(), R);
  }
  for (const w of wins) {
    const bulge = rnd(0.04, 0.12) * w.R;
    windows.push(...w.a, w.R, ...w.n, bulge);
    emitters.push(...sub(w.a, mul(w.n, 0.2 * w.R)), 0.3 * w.R, w.R * w.R, phaseAt(w.a[2]), 0, 0);
    // veins over the skin, where the cells of a few scattered points meet
    const Rm = 0.94 * w.R,
      sites: number[][] = [];
    const count = Math.round(1.5 + w.R * 3.2);
    for (let n = 0; n < 60 && sites.length < count; n++) {
      const r = Math.sqrt(rnd()) * 0.82,
        an = rnd(0, Math.PI * 2),
        c = [r * Math.cos(an), r * Math.sin(an)];
      if (sites.every((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) > 0.55)) sites.push(c);
    }
    const e1 = norm(cross(w.n, Math.abs(w.n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
      e2 = cross(w.n, e1);
    const lift = (x: number, y: number): V3 => {
      let p = add(w.hit, add(mul(e1, x * Rm), mul(e2, y * Rm)));
      for (let k = 0; k < 3; k++) p = sub(p, mul(grad(p), cave0(p)));
      return add(p, mul(w.n, bulge * Math.max(0, 1 - x * x - y * y)));
    };
    for (let i = 0; i < sites.length; i++)
      for (let j = i + 1; j < sites.length; j++) {
        // the line halfway between two points, kept where no third point is nearer, and inside the rim
        const m = [(sites[i][0] + sites[j][0]) / 2, (sites[i][1] + sites[j][1]) / 2];
        const dx = sites[j][0] - sites[i][0],
          dy = sites[j][1] - sites[i][1],
          L = Math.hypot(dx, dy);
        const dir = [-dy / L, dx / L];
        let lo = -3,
          hi = 3;
        for (let k = 0; k < sites.length && lo < hi; k++) {
          if (k === i || k === j) continue;
          // |x − si|² ≤ |x − sk|²  with x = m + t·dir
          const ax = sites[k][0] - sites[i][0],
            ay = sites[k][1] - sites[i][1];
          const c0 = ((sites[k][0] + sites[i][0]) / 2 - m[0]) * ax + ((sites[k][1] + sites[i][1]) / 2 - m[1]) * ay;
          const c1 = dir[0] * ax + dir[1] * ay;
          if (Math.abs(c1) < 1e-6) {
            if (c0 < 0) lo = hi;
          } else if (c1 > 0) hi = Math.min(hi, c0 / c1);
          else lo = Math.max(lo, c0 / c1);
        }
        const bq = m[0] * dir[0] + m[1] * dir[1],
          cq = m[0] * m[0] + m[1] * m[1] - 1.06 * 1.06,
          disc = bq * bq - cq;
        if (disc <= 0) continue;
        lo = Math.max(lo, -bq - Math.sqrt(disc));
        hi = Math.min(hi, -bq + Math.sqrt(disc));
        if (hi - lo < 0.08) continue;
        const pieces = Math.max(2, Math.ceil(((hi - lo) * Rm) / 0.3));
        const pts: V3[] = [],
          radii: number[] = [],
          thick = 0.04 + 0.022 * w.R;
        for (let k = 0; k <= pieces; k++) {
          const t = mix(lo, hi, k / pieces),
            x = m[0] + t * dir[0],
            y = m[1] + t * dir[1];
          pts.push(lift(x, y));
          radii.push(thick * (0.8 + 0.9 * Math.pow(Math.min(1, Math.hypot(x, y)), 3)));
        }
        chain(pts, radii, 0.07, 0.15);
      }
  }
  const onWindow = (p: V3, room = 0.25) => wins.some((w) => len(apart(p, w.hit)) < 0.94 * w.R + room);
  /** a cord that creeps along the wall from `from` towards `dir`: kept on the surface, a little sunk into it */
  const crawl = (from: V3, dir: V3, steps: number, stride: number, r0: number, r1: number, wander: number, melt: number, grain: number, stop: (p: V3, k: number) => boolean = () => false) => {
    let p = from,
      d = dir;
    const pts: V3[] = [],
      radii: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        r = mix(r0, r1, t);
      for (let it = 0; it < 2; it++) p = sub(p, mul(grad(p), cave0(p) - r * 0.25));
      if (k > 1 && stop(p, k)) break;
      pts.push(p);
      radii.push(r);
      const n = grad(p);
      d = add(d, mul(rnd3(), wander));
      d = norm(sub(d, mul(n, dot(d, n))));
      p = add(p, mul(d, stride));
    }
    if (pts.length > 2) chain(pts, radii, melt, grain);
    return pts;
  };
  // a lip round every window
  for (const w of wins) {
    const e1 = norm(cross(w.n, Math.abs(w.n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
      e2 = cross(w.n, e1),
      Rm = 0.97 * w.R;
    const pts: V3[] = [],
      radii: number[] = [],
      n = Math.max(10, Math.round(w.R * 14)),
      r = 0.05 + 0.035 * w.R,
      a0 = rnd(0, 6.28);
    for (let k = 0; k <= n; k++) {
      const an = a0 + (k / n) * Math.PI * 2;
      let p = add(w.hit, add(mul(e1, Rm * Math.cos(an)), mul(e2, Rm * Math.sin(an))));
      for (let it = 0; it < 3; it++) p = sub(p, mul(grad(p), cave0(p) - r * 0.2));
      pts.push(p);
      radii.push(r * (0.8 + 0.4 * Math.sin(an * 3 + a0)));
    }
    chain(pts, radii, 0.1);
  }
  // ribs: round the tunnel from the foot of one wall over the roof to the foot of the other
  for (let i = 0, n = Math.round(PERIOD / 2.3); i < n; i++) {
    const z = ((i + rnd(0.15, 0.85)) * PERIOD) / n,
      side = rnd() < 0.5 ? -1 : 1;
    const h = trace([pathX(z), 0.7, z], norm([side, -0.15, 0]));
    if (!h) continue;
    let d = cross(h.n, [0, 0, 1]);
    if (d[1] < 0) d = mul(d, -1);
    const thick = rnd(0.09, 0.17);
    crawl(h.at, norm(d), 64, 0.26, thick * 0.9, thick * 0.9, 0.06, 0.28, 0.9, (p, k) => (k > 14 && p[1] < 0.25) || onWindow(p, -0.05));
  }

  // ---- tendons, from wall to wall (and to the floor), thin in the middle, rooted at both ends
  const eyeClear = (p: V3, room: number) => {
    const e = eyeAt(p[2]);
    return p[1] > 3.1 || Math.hypot(p[0] - e[0], p[1] - e[1]) > room;
  };
  // ---- webs: skin stretched in a fork. Flat, three-cornered, the corner in the fork; its free side is drawn
  // in, as the skin between fingers is. (What they could hang between is noted here as the tendons are made;
  // which are made is settled last, with numbers of their own, so that the place is the same with them or without)
  const forks: { a: V3; b: V3; c: V3 }[] = [];
  const spans: { at: (t: number) => V3; L: number; feet: { at: V3; n: V3 }[] }[] = [];
  let tendons = 0;
  for (let n = 0; n < 900 && tendons < want.tendons; n++) {
    const z = rnd(0, PERIOD),
      o: V3 = [pathX(z), 2.0, z];
    const th1 = rnd(-0.2, 1.2) * Math.PI,
      th2 = th1 + rnd(0.3, 0.85) * Math.PI * (rnd() < 0.5 ? -1 : 1);
    const dirOf = (th: number): V3 => norm([Math.cos(th), Math.sin(th), rnd(-0.55, 0.55)]);
    const h1 = trace(o, dirOf(th1)),
      h2 = trace(o, dirOf(th2));
    if (!h1 || !h2 || onWindow(h1.at) || onWindow(h2.at)) continue;
    const span = sub(h2.at, h1.at),
      L = len(span);
    if (L < 1.6 || L > 8.5) continue;
    const thick = rnd() < 0.22;
    const ctrl = add(add(mul(add(h1.at, h2.at), 0.5), mul(rnd3(), 0.1 * L)), [0, -0.07 * L, 0]);
    const rEnd = rnd(0.16, 0.28) * (thick ? 1.7 : 1),
      rMid = rnd(0.045, 0.08) * (thick ? 2.4 : 1);
    const at = (t: number) => bezier(h1.at, ctrl, h2.at, t);
    // (thin in the middle, thick where it goes into the wall, and knotted here and there along the way)
    const knots = Array.from({ length: Math.round(rnd(1, 3.4)) }, () => [rnd(0.18, 0.82), rnd(0.25, 0.6), rnd(0.02, 0.05)]);
    const radius = (t: number) => (rMid + (rEnd - rMid) * Math.pow(Math.abs(2 * t - 1), 2.6)) * (1 + knots.reduce((a, k) => a + k[1] * Math.exp(-(((t - k[0]) / k[2]) ** 2)), 0));
    let ok = cave0(at(0.5)) > 0.35;
    for (let k = 1; k < 12 && ok; k++) ok = eyeClear(at(k / 12), 1.05 + rMid + (thick ? 0.5 : 0));
    if (!ok) continue;
    // a tendon is a few cords laid together with a slow twist, apart at the ends where they go into the wall
    const tin = 0.35 / L,
      cords = thick ? 4 : rMid > 0.065 ? 3 : 1, // (cords thinner than a cell of the volume come out as lumps: a thin tendon is one strand, its cords in the grain)
      twist = rnd(0.6, 1.6) * Math.PI * (rnd() < 0.5 ? -1 : 1),
      turn0 = rnd(0, 6.28);
    const side0 = norm(cross(sub(h2.at, h1.at), rnd3()));
    for (let c = 0; c < cords; c++) {
      const pts: V3[] = [],
        radii: number[] = [];
      for (let k = 0; k <= 14; k++) {
        const t = mix(-tin, 1 + tin, k / 14),
          tc = Math.min(1, Math.max(0, t));
        const tan = norm(sub(at(tc + 0.02), at(tc - 0.02)));
        const n1 = norm(sub(side0, mul(tan, dot(side0, tan)))),
          n2 = cross(tan, n1);
        const an = turn0 + (c / cords) * Math.PI * 2 + twist * tc,
          r = radius(tc);
        const off = cords > 1 ? r * 0.5 + rEnd * 0.9 * Math.pow(Math.abs(2 * tc - 1), 5) : 0;
        pts.push(add(at(t), add(mul(n1, off * Math.cos(an)), mul(n2, off * Math.sin(an)))));
        radii.push(r * (cords > 2 ? 0.62 : 1));
      }
      chain(pts, radii, 0.045, 0);
    }
    // (the cords have one grain between them, the tendon's, turning as they turn about each other)
    const mid: V3[] = [],
      wide: number[] = [],
      turned: V3[] = [];
    for (let k = 0; k <= 14; k++) {
      const t = mix(-tin, 1 + tin, k / 14),
        tc = Math.min(1, Math.max(0, t));
      const tan = norm(sub(at(tc + 0.02), at(tc - 0.02)));
      const n1 = norm(sub(side0, mul(tan, dot(side0, tan)))),
        n2 = cross(tan, n1);
      mid.push(at(t));
      wide.push(cords > 1 ? radius(tc) * 1.12 + rEnd * 0.9 * Math.pow(Math.abs(2 * tc - 1), 5) : radius(tc));
      turned.push(add(mul(n1, Math.cos(turn0 + twist * tc)), mul(n2, Math.sin(turn0 + twist * tc))));
    }
    axis(mid, wide, 0.4, turned);
    tendons++;
    spans.push({ at, L, feet: [h1, h2] });
    for (const end of [0, 1]) {
      const roots = thick ? 3 : rnd() < 0.7 ? 2 : 1;
      for (let r = 0; r < roots; r++) {
        const t0 = rnd(0.1, 0.26),
          t = end ? 1 - t0 : t0,
          from = at(t),
          to = end ? h2.at : h1.at;
        const d = norm(add(norm(sub(to, from)), mul(rnd3(), 0.75)));
        const h = trace(from, d, 3.2);
        if (!h || h.t < 0.3 || onWindow(h.at, 0.1)) continue;
        const bend = add(add(from, mul(d, h.t * 0.5)), mul(rnd3(), 0.12 * h.t));
        const tip = add(h.at, mul(d, 0.3)),
          r0 = radius(t) * 0.85,
          r1 = rEnd * rnd(0.45, 0.7);
        const rp: V3[] = [],
          rr: number[] = [];
        for (let k = 0; k <= 5; k++) {
          rp.push(bezier(from, bend, tip, k / 5));
          rr.push(mix(r0 * 0.75, r1, Math.pow(k / 5, 2)) + (k === 0 ? r0 * 0.25 : 0));
        }
        chain(rp, rr, 0.2);
        forks.push({ a: from, b: at(end ? t + 0.8 * (1 - t) : 0.2 * t), c: bezier(from, bend, tip, 0.8) });
        // and on along the wall, forking once
        const runs = crawl(h.at, d, Math.round(rnd(6, 13)), 0.2, r1 * 0.75, 0.025, 0.3, 0.12, 0.5, (p) => onWindow(p, 0));
        if (runs.length > 5 && rnd() < 0.7) crawl(runs[3], norm(add(sub(runs[3], runs[2]), mul(rnd3(), 0.9))), Math.round(rnd(5, 9)), 0.2, r1 * 0.5, 0.02, 0.3, 0.1, 0.4, (p) => onWindow(p, 0));
      }
      // the tendon's own foot spreads out too
      const foot = end ? h2 : h1;
      for (let r = 0; r < 3; r++) {
        const out = norm(sub(mul(rnd3(), 1), mul(foot.n, 0)));
        crawl(foot.at, norm(sub(out, mul(foot.n, dot(out, foot.n)))), Math.round(rnd(5, 10)), 0.2, rEnd * 0.5, 0.025, 0.28, 0.14, 0.5, (p) => onWindow(p, 0));
      }
    }
  }

  // ---- sacs: hanging from the roof by a cord, and lying in clutches at the foot of the walls
  const pods: number[] = []; // c.xyz rx, ry neck swell 0
  const sacs: { c: V3; r: number }[] = [];
  const sac = (c: V3, rx: number, ry: number, neck: number, power: number) => {
    // something dark and curled inside, low in the sac, the light above it: which way it lies is all that is
    // said of it here. It moves, so it is no part of the flesh that is baked: march.wgsl, fn grubOf. (grubs
    // false: as it was, a still one in the bake)
    const turn = rnd(0, Math.PI * 2),
      cs = Math.cos(turn),
      sn = Math.sin(turn);
    pods.push(...c, rx, ry, neck, 0.09 * rx, turn);
    sacs.push({ c, r: Math.max(rx, ry) });
    const put = (x: number, y: number, z: number): V3 => [c[0] + (x * cs - z * sn) * rx, c[1] + y * ry, c[2] + (x * sn + z * cs) * rx];
    if (!want.grubs) chain([put(-0.3, -0.5, 0.05), put(0.05, -0.36, 0.12), put(0.3, -0.1, 0), put(0.2, 0.14, -0.14)], [0.3 * rx, 0.27 * rx, 0.2 * rx, 0.17 * rx], 0.1, 0);
    emitters.push(...add(c, [0, 0.22 * ry, 0]), 0.24 * rx, power * (rx / 0.35) ** 2, phaseAt(c[2]), 1, 0);
  };
  const sacClear = (c: V3, r: number) => sacs.every((q) => len(apart(c, q.c)) > r + q.r + 0.25);
  let hangers = 0;
  for (let n = 0; n < 600 && hangers < want.hangers; n++) {
    const z = rnd(0, PERIOD),
      side = rnd() < 0.5 ? -1 : 1;
    const up = trace([eyeAt(z)[0] + side * rnd(0.95, 3.1), 2.0, z], norm([rnd(-0.15, 0.15), 1, rnd(-0.15, 0.15)]));
    if (!up || onWindow(up.at, 0.1)) continue;
    const rx = rnd(0.24, 0.44),
      ry = rx * rnd(1.25, 1.6),
      neck = rnd(0.3, 0.55);
    const hi = Math.min(3.7, up.at[1] - ry - neck - 0.7);
    if (hi < 1.3) continue;
    const c: V3 = [up.at[0] + rnd(-0.2, 0.2), rnd(1.15, hi), up.at[2] + rnd(-0.2, 0.2)];
    if (cave0(c) < rx + 0.3 || Math.abs(c[0] - eyeAt(c[2])[0]) < rx + 0.8 || !sacClear(c, ry)) continue;
    sac(c, rx, ry, neck, 1);
    hangers++;
    const tip: V3 = [c[0], c[1] + ry + neck * 0.8, c[2]],
      root = add(up.at, [0, 0.35, 0]);
    const bend = add(mul(add(tip, root), 0.5), [rnd(-0.12, 0.12), 0, rnd(-0.12, 0.12)]);
    const pts: V3[] = [],
      radii: number[] = [];
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      pts.push(bezier(root, bend, tip, t));
      radii.push(0.045 + 0.1 * Math.pow(1 - t, 3) + 0.02 * Math.pow(t, 3));
    }
    // (counted from the sac back up the cord: what runs down it gets to the sac as the sac's own light comes up)
    let cord = 0;
    for (let k = 0; k < 7; k++) cord += len(sub(pts[k + 1], pts[k]));
    chain(pts, radii, 0.16, 0.3, -cord);
  }
  for (let cl = 0, n = 0; n < 200 && cl < want.clusters; n++) {
    const z = rnd(0, PERIOD),
      side = rnd() < 0.5 ? -1 : 1;
    const h = trace([eyeAt(z)[0] + side * 1.2, 1.4, z], norm([side * rnd(0.7, 1), -rnd(0.3, 0.75), rnd(-0.4, 0.4)]));
    if (!h || onWindow(h.at, 0.4)) continue;
    const t1 = norm(cross(h.n, [0.3, 0.2, 1])),
      t2 = cross(h.n, t1);
    const eggs = Math.round(rnd(3, 6));
    let laid = 0;
    for (let i = 0; i < eggs; i++) {
      const r = rnd(0.2, 0.4),
        an = i * 2.4 + rnd(0, 0.5),
        far = 0.36 * Math.sqrt(i) + (i ? 0.12 : 0);
      let c = add(h.at, add(mul(t1, far * Math.cos(an)), mul(t2, far * Math.sin(an))));
      for (let k = 0; k < 3; k++) c = sub(c, mul(grad(c), cave0(c) - 0.5 * r));
      if (Math.abs(c[0] - eyeAt(c[2])[0]) < r + 0.85 || !sacs.every((q) => len(apart(c, q.c)) > (r + q.r) * 0.82)) continue;
      sac(c, r, r * rnd(1.0, 1.25), 0, 0.55);
      laid++;
    }
    if (laid) cl++;
  }

  // ---- which strands each slab of the volume has to look at (and which grain)
  const slabs = DIMS[2] / SLAB,
    deep = SLAB * VOX;
  const bySlab = (count: number, span: (i: number) => [number, number]) => {
    const lists: number[][] = Array.from({ length: slabs }, () => []);
    for (let i = 0; i < count; i++) {
      const [z0, z1] = span(i),
        lo = Math.floor(z0 / deep),
        hi = Math.floor(z1 / deep);
      for (let k = lo; k <= hi && k < lo + slabs; k++) lists[((k % slabs) + slabs) % slabs].push(i);
    }
    const start = new Uint32Array(slabs + 1);
    lists.forEach((l, i) => (start[i + 1] = start[i] + l.length));
    const list = new Uint32Array(Math.max(1, start[slabs]));
    lists.forEach((l, i) => list.set(l, start[i]));
    return { start, list };
  };
  const nCap = caps.length / 12,
    nAxis = axes.length / 20;
  const { start: slabStart, list: slabList } = bySlab(nCap, (i) => {
    const r = Math.max(caps[i * 12 + 3], caps[i * 12 + 7]) + REACH + K_WALL;
    return [Math.min(caps[i * 12 + 2], caps[i * 12 + 6]) - r, Math.max(caps[i * 12 + 2], caps[i * 12 + 6]) + r];
  });
  const grain = bySlab(nAxis, (i) => {
    const r = Math.max(axes[i * 20 + 11], axes[i * 20 + 15]) + axes[i * 20 + 17] + 0.3;
    return [Math.min(axes[i * 20 + 2], axes[i * 20 + 6]) - r, Math.max(axes[i * 20 + 2], axes[i * 20 + 6]) + r];
  });

  // ---- which lights are near enough to each coarse cell to show in something wet there
  const [gx, gy, gz] = GLINT.n,
    near: number[][] = [];
  for (let k = 0; k < gz; k++)
    for (let j = 0; j < gy; j++)
      for (let i = 0; i < gx; i++) {
        const lo: V3 = [BOX_MIN[0] + i * GLINT.cell, BOX_MIN[1] + j * GLINT.cell, k * GLINT.cell],
          list: number[] = [];
        for (let e = 0; e < emitters.length / 8; e++) {
          const d = apart(add(lo, [GLINT.cell / 2, GLINT.cell / 2, GLINT.cell / 2]), [emitters[e * 8], emitters[e * 8 + 1], emitters[e * 8 + 2]]);
          const out = d.map((v) => Math.max(0, Math.abs(v) - GLINT.cell / 2));
          if (Math.hypot(out[0], out[1], out[2]) < GLINT.far) list.push(e);
        }
        near.push(list);
      }
  const glints = new Uint32Array(
    near.length +
      1 +
      Math.max(
        1,
        near.reduce((a, l) => a + l.length, 0),
      ),
  );
  near.forEach((l, i) => ((glints[i + 1] = glints[i] + l.length), glints.set(l, near.length + 1 + glints[i])));

  // ---- drips: from under the hanging sacs and from the roof, where there is open water below to fall into
  // (asked for last, so the place is the same with them or without). x, how high, z, when in the loop;
  // how many a loop, how big, 0, 0
  const drips: number[] = [];
  const drip = (x: number, y: number, z: number, size: number) => {
    if (cave0([x, 0.04, z]) < 0.25 || y < 0.5) return false;
    drips.push(x, y, ((z % PERIOD) + PERIOD) % PERIOD, rnd(), Math.floor(rnd(2, 4.999)), size, 0, 0);
    return true;
  };
  if (want.drips > 0) {
    for (let i = 0; i < pods.length; i += 8) if (pods[i + 5] > 0) drip(pods[i], pods[i + 1] - pods[i + 4] - 0.01, pods[i + 2], rnd(1, 1.5));
    for (let n = 0, made = 0; n < 40 * want.drips && made < want.drips; n++) {
      const z = rnd(0, PERIOD);
      const x = eyeAt(z)[0] + rnd(-2.6, 2.6);
      const up = trace([x, 1.2, z], [0, 1, 0]);
      if (!up || up.at[1] < 1.6 || onWindow(up.at, 0.2)) continue;
      if (drip(x, up.at[1] - 0.02, z, rnd(0.7, 1.2))) made++;
    }
  }
  // ---- the webs that are made: a.xyz and how far its free side is drawn in, b.xyz 0, c.xyz 0
  const webs: number[] = [];
  if (want.webs > 0) {
    let ws = ((seed + 77) * 2246822519) >>> 0;
    const wr = (lo = 0, hi = 1) => {
      ws = (ws + 0x6d2b79f5) >>> 0;
      let t = Math.imul(ws ^ (ws >>> 15), 1 | ws);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return lo + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo);
    };
    // between a tendon and the wall it comes out of: from its foot, a good way up it, and straight back to the
    // wall from there. A fin, as from an arm to the body
    for (const sp of spans)
      for (const end of [0, 1]) {
        const foot = sp.feet[end],
          up = Math.min(0.45, wr(1.5, 2.6) / sp.L),
          b = sp.at(end ? 1 - up : up);
        const back = trace(b, mul(foot.n, -1), 3);
        if (back && back.t > 0.4) forks.push({ a: foot.at, b, c: sub(back.at, mul(back.n, 0.06)) });
      }
    // and between two tendons where they all but touch, on the two sides where they part at the lesser angle
    for (let i = 0; i < spans.length; i++)
      for (let j = i + 1; j < spans.length; j++) {
        const A = spans[i],
          B = spans[j];
        let best = 1e9,
          ta = 0,
          tb = 0;
        for (let u = 3; u <= 21; u++)
          for (let v = 3; v <= 21; v++) {
            const d = len(apart(A.at(u / 24), B.at(v / 24)));
            if (d < best) ((best = d), (ta = u / 24), (tb = v / 24));
          }
        if (best > 0.3) continue;
        const pa = A.at(ta),
          pb = add(pa, apart(pa, B.at(tb))),
          shift = sub(pb, B.at(tb)),
          x = mul(add(pa, pb), 0.5);
        for (const sa of [-1, 1])
          for (const sb of [-1, 1]) {
            const b = A.at(ta + (sa * 1.1) / A.L),
              c = add(B.at(tb + (sb * 1.1) / B.L), shift);
            const out = norm(add(norm(sub(b, x)), norm(sub(c, x))));
            forks.push({ a: sub(x, mul(out, 0.2)), b, c });
          }
      }
    // (how far a place is from any flesh: the wall, and every strand)
    const fleshAt = (p: V3) => {
      let d = cave0(p);
      for (let i = 0; i < caps.length && d > 0; i += 12) {
        const a: V3 = [caps[i], caps[i + 1], caps[i + 2]],
          pa = apart(a, p),
          ba: V3 = [caps[i + 4] - a[0], caps[i + 5] - a[1], caps[i + 6] - a[2]];
        const h = Math.min(1, Math.max(0, dot(pa, ba) / Math.max(dot(ba, ba), 1e-8)));
        d = Math.min(d, len(sub(pa, mul(ba, h))) - mix(caps[i + 3], caps[i + 7], h));
      }
      return d;
    };
    const order = forks.map((f) => ({ f, k: wr() })).sort((x, y) => x.k - y.k);
    for (const { f } of order) {
      if (webs.length / 12 >= want.webs) break;
      const e1 = sub(f.b, f.a),
        e2 = sub(f.c, f.a),
        l1 = len(e1),
        l2 = len(e2);
      if (l1 < 0.5 || l2 < 0.5 || l1 > 3.4 || l2 > 3.4) continue;
      const cos = dot(e1, e2) / (l1 * l2);
      if (cos > 0.97 || cos < -0.2) continue;
      const mid = mul(add(add(f.a, f.b), f.c), 1 / 3);
      if (onWindow(mid, 0.1) || ![mid, f.b, f.c].every((q) => eyeClear(q, 1.0))) continue;
      // (and well clear of every sac and window: their skins and a web's must not be neighbours in the volume, bake.wgsl)
      const on = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5], [0.34, 0.33, 0.33]].map(([u, v, w]) => add(add(mul(f.a, u), mul(f.b, v)), mul(f.c, w)));
      if (on.some((q) => sacs.some((sc) => len(apart(q, sc.c)) < sc.r + 0.75) || wins.some((w) => len(apart(q, w.a)) < w.R + 0.5))) continue;
      // (enough of it in the open: of six places on it, clear of its free side, how many are in air)
      let open = 0;
      for (const [u, v] of [[0.3, 0.3], [0.5, 0.2], [0.2, 0.5], [0.42, 0.42], [0.62, 0.22], [0.22, 0.62]]) if (fleshAt(add(f.a, add(mul(e1, u), mul(e2, v)))) > 0.07) open++;
      if (open < 4) continue;
      const wide = len(sub(f.c, f.b)),
        high = len(cross(e1, e2)) / wide; // (the corner's height over the free side)
      webs.push(...f.a, Math.min(wr(0.16, 0.3) * wide, 0.4 * high), ...f.b, 0, ...f.c, 0);
    }
  }
  const nWeb = webs.length / 12;
  const web = bySlab(nWeb, (i) => {
    const zs = [webs[i * 12 + 2], webs[i * 12 + 6], webs[i * 12 + 10]];
    return [Math.min(...zs) - 0.3, Math.max(...zs) + 0.3];
  });
  // (where each slab's list starts, and after those the lists: one buffer, the bake has no room for two)
  const webLists = new Uint32Array(web.start.length + web.list.length);
  webLists.set(web.start);
  webLists.set(web.list, web.start.length);
  const some = (a: number[], n: number) => new Float32Array(a.length ? a : new Array(n).fill(0));
  return {
    webs: some(webs, 12),
    nWeb,
    webLists,
    spheres: some(spheres, 4),
    nSph,
    caps: some(caps, 12),
    nCap,
    pods: some(pods, 8),
    nPod: pods.length / 8,
    windows: some(windows, 8),
    nWin: windows.length / 8,
    drips: some(drips, 8),
    nDrip: drips.length / 8,
    emitters: some(emitters, 8),
    nEmit: emitters.length / 8,
    slabStart,
    slabList,
    glints,
    axes: some(axes, 20),
    grainStart: grain.start,
    grainList: grain.list,
    counts: { windows: wins.length, tendons, hangers, sacs: sacs.length, strands: chains, capsules: nCap, webs: nWeb, forks: forks.length },
  };
}
