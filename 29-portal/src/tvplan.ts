// The place for the TV take, from a seed: old television sets all round the walk, hanging in the fog on cables from
// somewhere far above, at every height, a few stacked on the wet floor, most of them on. Everything repeats every
// PERIOD metres along z, as the doors do (plan.ts), so the walk loops.
// Out of here come: the sets as triangles (in chunks along z), their screens as curved quads that know which set
// they are, the cables as polylines (drawn as ribbons that face the eye), the solid parts for the light, and the
// lights: every screen that is on a rectangle shining out of its front.
// The channels: the loop is 9 stretches of 4 s; on each a set shows one thing (one of the clips, snow, the bars of
// no signal, a blank glow, or nothing), from a table made here; each set's stretches start at its own moment.
import { beamGrid, BEAM, CHUNKS, DYN, dynGrid, EYE_H, pathX, PERIOD, solidGrid, type BeamIn, type V3 } from "./plan.ts";

export const CH = { clips: 21, frames: 40, fps: 10, seg: 4, segs: 9, snow: 21, bars: 22, blank: 23, off: 24, n: 25 };
export const ATLAS = { cols: 25, rows: 34, w: 160, h: 120 };
const CLEAR = 1.5;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => mul(a, 1 / Math.hypot(...a));
const lerp3 = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t));

export type Tv = {
  c: V3; // the screen's middle, on the glass
  X: V3;
  Y: V3;
  Z: V3; // out of the screen
  a: number; // the screen's half width, half height
  b: number;
  // the case: bezel each side, top, bottom; a panel of knobs on the right (0 for none); front box depth; the tube
  // behind it
  bs: number;
  bt: number;
  bb: number;
  panel: number;
  df: number;
  dr: number;
  colour: V3;
  standing: boolean;
  on: boolean;
  bright: number;
  offset: number; // where its stretches start, s
  dyn: number; // its light slot's id (its light goes with its picture every frame), -1 baked
  seed: number;
  antenna: boolean;
};
export type Cable = { pts: V3[]; r: number; sway: number; phase: number; hang: number; g?: number[]; root?: number }; // hang: 0 tied at both ends, 1 free at the far one
// (g, the vast take's: how far each point is from the giant along the cables, for the pulses that run to it; root,
// the cluster it belongs to)
export type DynTv = { id: number; slot: number; centre: V3; tv: number };
export type TvBuilt = ReturnType<typeof buildTv>;
/** the noir take: sets turned further off the walker's way and tipped down (so their cones are seen from the side
 *  and come down on the floor), the cones' lamps further back and softer, the leads hanging in catenaries */
export type Noir = { yaw: number; tilt: number; cone: [number, number]; coneR: number; leads: number; swags: number };
/** the vast take: one giant set over the lane where he stops, the rest in clusters of 10-15 with empty space
 *  between, each cluster's cables gathering to a hub over it and the hubs wired on toward the giant, as nerves */
export type Vast = { clusters: number; per: [number, number]; sep: number; floorShare: number; giant: { w: number; y: number; ahead: number; side: number; beam: number; light: number; clipA: number }; floorLines: number };

/** a cable of `slack` times the straight length hanging between A and B: a true catenary, points even along it
 *  (straight down if they are one over the other) */
export function catenary(A: V3, B: V3, slack: number, n: number): V3[] {
  const dx = B[0] - A[0],
    dz = B[2] - A[2];
  const h = Math.hypot(dx, dz),
    v = B[1] - A[1];
  const L = Math.max(slack, 1.0005) * Math.hypot(h, v);
  const pts: V3[] = [];
  if (h < 1e-3) {
    // (a loop straight down and back up: half each way)
    const low = Math.min(A[1], B[1]) - (L - Math.abs(v)) / 2;
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * L;
      const down = A[1] - low;
      const y = s < down ? A[1] - s : low + (s - down);
      pts.push([A[0], Math.max(y, 0.012), A[2]]);
    }
    return pts;
  }
  // a: 2a sinh(h / 2a) = sqrt(L^2 - v^2), found by halving on log a
  const target = Math.sqrt(L * L - v * v);
  let lo = Math.log(h * 1e-3),
    hi = Math.log(h * 1e3);
  for (let k = 0; k < 80; k++) {
    const m = (lo + hi) / 2,
      a = Math.exp(m);
    const f = 2 * a * Math.sinh(h / (2 * a)) - target;
    if (!isFinite(f) || f > 0) lo = m;
    else hi = m;
  }
  const a = Math.exp((lo + hi) / 2);
  const x0 = h / 2 - a * Math.asinh(v / (2 * a * Math.sinh(h / (2 * a))));
  const s0 = a * Math.sinh(-x0 / a);
  const total = a * Math.sinh((h - x0) / a) - s0;
  const y0 = A[1] - a * Math.cosh(-x0 / a);
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * total;
    const x = x0 + a * Math.asinh((s + s0) / a);
    const y = a * Math.cosh((x - x0) / a) + y0;
    const u = x / h;
    pts.push([A[0] + dx * u, Math.max(y, 0.012), A[2] + dz * u]);
  }
  return pts;
}

export function buildTv(
  seed: number,
  opts: { tvs: number; onShare: number; spread: number; high: number; grounded: number; dyns: number; shaftShare: number; clipMean: number[]; hero: { z: number; clip: number }; noir?: Noir; vast?: Vast },
) {
  let s = seed * 7919 + 104729;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
  const range = (a: number, b: number) => a + (b - a) * rnd();
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

  const tvs: Tv[] = [];
  const wrapDz = (dz: number) => dz - PERIOD * Math.round(dz / PERIOD);
  const radius = (t: Tv) => Math.hypot(t.a + t.bs + t.panel, t.b + t.bb, (t.df + t.dr) * 0.6);
  const near = (c: V3, r: number) => tvs.some((t) => Math.hypot(t.c[0] - c[0], t.c[1] - c[1], wrapDz(t.c[2] - c[2])) < r + radius(t) + 0.12);
  const inWay = (c: V3, r: number) => {
    if (c[1] - r > EYE_H + 2.6) return false;
    for (let dz = -r; dz <= r; dz += 0.2) if (Math.abs(c[0] - pathX(c[2] + dz)) - r < CLEAR) return true;
    return false;
  };
  const cases: V3[] = [
    [0.035, 0.035, 0.038],
    [0.05, 0.05, 0.052],
    [0.08, 0.08, 0.078],
    [0.13, 0.125, 0.12],
    [0.22, 0.2, 0.17],
    [0.16, 0.1, 0.06],
  ];
  const caseW = [3, 3, 2.5, 1.5, 0.8, 0.8];
  const caseOf = () => {
    let u = rnd() * caseW.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cases.length; i++) if ((u -= caseW[i]) <= 0) return cases[i];
    return cases[0];
  };
  const make = (c: V3, n: V3, w: number, roll: number, standing: boolean, force: Partial<Tv> = {}): Tv => {
    let X = unit(cross([0, 1, 0], n));
    let Y = cross(n, X);
    const cr = Math.cos(roll),
      sr = Math.sin(roll);
    [X, Y] = [add(mul(X, cr), mul(Y, sr)), add(mul(X, -sr), mul(Y, cr))];
    const a = w / 2,
      b = a * range(0.72, 0.8);
    const bs = w * range(0.05, 0.11);
    const panel = rnd() < 0.3 ? w * range(0.2, 0.3) : 0;
    const t: Tv = {
      c,
      X,
      Y,
      Z: n,
      a,
      b,
      bs,
      bt: bs * range(0.9, 1.3),
      bb: panel ? bs : bs * range(1.1, 2.4),
      panel,
      df: w * range(0.22, 0.36),
      dr: w * range(0.35, 0.6),
      colour: caseOf(),
      standing,
      on: rnd() < opts.onShare,
      bright: range(0.7, 1.25),
      offset: rnd() * CH.seg,
      dyn: -1,
      seed: rnd(),
      antenna: rnd() < 0.22,
      ...force,
    };
    return t;
  };

  const wd = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], wrapDz(a[2] - b[2]));
  type Cluster = { c: V3; r: number; floor: boolean; members: number[]; hub: V3; face: V3 };
  const clusters: Cluster[] = [];
  if (opts.vast) placeVast(opts.vast);
  else {
    // the set over the man where he stops: big, a few metres up, turned down to him and to us. Off until he looks up
    {
      const z = opts.hero.z + 2.4;
      const c: V3 = [pathX(z) + 0.9, 4.4, z];
      const head: V3 = [pathX(opts.hero.z), 1.7, opts.hero.z - 3];
      tvs.push(make(c, unit(sub(head, c)), 1.7, 0.04, false, { on: true, bright: 1.1, colour: cases[1], panel: 0, antenna: false }));
    }
    // the rest: hanging, most low, thinning with height; turned toward where the walker comes from, more or less,
    // tipped toward his eye, a few hung crooked
    for (let k = 0, tries = 0; k < opts.tvs && tries < opts.tvs * 40; tries++) {
      const z = rnd() * PERIOD;
      const side = rnd() < 0.5 ? -1 : 1;
      const standing = rnd() < opts.grounded;
      const x = pathX(z) + side * (CLEAR + 0.5 + Math.pow(rnd(), standing ? 1.4 : 0.85) * opts.spread);
      const w = 0.55 + 0.9 * Math.pow(rnd(), 1.5);
      const back = z - range(6, 16);
      const to: V3 = [pathX(back) + range(-3, 3), EYE_H + range(-1, 2), back];
      let y: number;
      if (standing) y = 0; // set below, by its own size
      else y = 0.9 + Math.pow(rnd(), 1.3) * opts.high;
      const c0: V3 = [x, y, z];
      const n0 = unit(sub(to, c0));
      const yaw = opts.noir ? range(-opts.noir.yaw, opts.noir.yaw) : range(-0.5, 0.5);
      const cy = Math.cos(yaw),
        sy = Math.sin(yaw);
      let ny = standing ? range(-0.05, 0.12) : n0[1] * range(0.3, 0.8) + range(-0.1, 0.1);
      if (opts.noir && !standing && y > 2.2) ny -= opts.noir.tilt * range(0.3, 1.2) * Math.min(1, (y - 2.2) / 4);
      const n = unit([n0[0] * cy + n0[2] * sy, ny, -n0[0] * sy + n0[2] * cy]);
      const t = make(c0, n, w, standing ? range(-0.02, 0.02) : rnd() < 0.3 ? range(-0.25, 0.25) : range(-0.05, 0.05), standing);
      if (standing) {
        // on its foot on the floor (the case's bottom), the screen's middle above it
        t.c = [x, t.b + t.bb + 0.02, z];
      }
      const r = radius(t);
      if (inWay(t.c, r) || near(t.c, r)) continue;
      tvs.push(t);
      k++;
      // some on the floor have another on top, smaller, a little turned
      if (standing && rnd() < 0.45) {
        const w2 = w * range(0.6, 0.95);
        const yaw2 = range(-0.35, 0.35);
        const n2 = unit([n[0] * Math.cos(yaw2) + n[2] * Math.sin(yaw2), range(-0.05, 0.1), -n[0] * Math.sin(yaw2) + n[2] * Math.cos(yaw2)]);
        const top = make([0, 0, 0], n2, w2, range(-0.03, 0.03), true);
        const below = t.c[1] + t.b + t.bt;
        top.c = add([x, below + top.b + top.bb + 0.01, z], mul(n, range(-0.1, 0.05)));
        tvs.push(top);
        k++;
      }
    }
  }
  function placeVast(V: Vast) {
    const nl = opts.noir!;
    // the giant: over the lane a few metres past where he stops, high, turned back down the lane to him and to us
    {
      const z = opts.hero.z + V.giant.ahead;
      const c: V3 = [pathX(z) + V.giant.side, V.giant.y, z];
      const aim: V3 = [pathX(z - 14), 0.6, z - 14];
      tvs.push(make(c, unit(sub(aim, c)), V.giant.w, 0.015, false, { on: true, bright: 1.1, colour: cases[1], panel: 0, antenna: false }));
    }
    const G = tvs[0];
    // where the clusters go: far apart, either side, some on the floor, the rest at every height
    for (let k = 0, tries = 0; k < V.clusters && tries < 6000; tries++) {
      const z = rnd() * PERIOD;
      const side = rnd() < 0.5 ? -1 : 1;
      const floor = rnd() < V.floorShare;
      const r = floor ? range(1.4, 2.4) : range(1.6, 3);
      const x = pathX(z) + side * (CLEAR + 1 + r + Math.pow(rnd(), 0.8) * opts.spread);
      if (Math.abs(x) > 22 - r) continue;
      const y = floor ? 0 : 2.4 + r * 0.6 + Math.pow(rnd(), 1.3) * opts.high;
      const c: V3 = [x, y, z];
      if (clusters.some((o) => wd(o.c, c) < V.sep) || wd(G.c, c) < V.sep * 0.8 + V.giant.w * 0.5) continue;
      // the way it faces: back along the lane, more or less, turned off it by its own amount
      const back = z - range(8, 16);
      const to: V3 = [pathX(back) + range(-3, 3), EYE_H + range(-1, 2), back];
      const n0 = unit(sub(to, c));
      const yaw = range(-nl.yaw, nl.yaw) * 0.8;
      const face: V3 = [n0[0] * Math.cos(yaw) + n0[2] * Math.sin(yaw), n0[1], -n0[0] * Math.sin(yaw) + n0[2] * Math.cos(yaw)];
      clusters.push({ c, r, floor, members: [], hub: [0, 0, 0], face });
      k++;
    }
    const turned = (f: V3, yaw: number, ny: number): V3 => unit([f[0] * Math.cos(yaw) + f[2] * Math.sin(yaw), ny, -f[0] * Math.sin(yaw) + f[2] * Math.cos(yaw)]);
    for (const cl of clusters) {
      const want = V.per[0] + Math.floor(rnd() * (V.per[1] - V.per[0] + 1));
      if (!cl.floor) {
        for (let tries = 0; cl.members.length < want && tries < want * 60; tries++) {
          const d: V3 = [range(-1, 1), range(-1, 1), range(-1, 1)];
          if (Math.hypot(...d) > 1) continue;
          // (wider, the longer it takes to fit them)
          const rr = cl.r * (1 + tries / (want * 40));
          const p: V3 = add(cl.c, [d[0] * rr, d[1] * rr * 0.8, d[2] * rr]);
          const w = 0.55 + 0.9 * Math.pow(rnd(), 1.5);
          let ny = cl.face[1] * range(0.3, 0.8) + range(-0.1, 0.1);
          if (p[1] > 2.2) ny -= nl.tilt * range(0.3, 1.2) * Math.min(1, (p[1] - 2.2) / 4);
          const t = make(p, turned(cl.face, range(-0.35, 0.35), ny), w, rnd() < 0.3 ? range(-0.25, 0.25) : range(-0.05, 0.05), false);
          const r = radius(t);
          if (t.c[1] - t.b - t.bb < 0.5 || inWay(t.c, r) || near(t.c, r)) continue;
          cl.members.push(tvs.length);
          tvs.push(t);
        }
      } else {
        // a heap: stacks of one to three on the floor, close together
        for (let tries = 0; cl.members.length < want && tries < want * 60; tries++) {
          const ang = rnd() * Math.PI * 2,
            rr = Math.sqrt(rnd()) * cl.r * (1 + tries / (want * 40));
          const x = cl.c[0] + Math.cos(ang) * rr,
            z = cl.c[2] + Math.sin(ang) * rr;
          const w = 0.6 + 0.8 * Math.pow(rnd(), 1.3);
          const n = turned(cl.face, range(-0.4, 0.4), range(-0.05, 0.12));
          const t = make([x, 0, z], n, w, range(-0.02, 0.02), true);
          t.c = [x, t.b + t.bb + 0.02, z];
          const r = radius(t);
          if (inWay(t.c, r) || near(t.c, r)) continue;
          cl.members.push(tvs.length);
          tvs.push(t);
          let below = t;
          for (let h = 0; h < 2 && cl.members.length < want && rnd() < 0.6; h++) {
            const yaw2 = range(-0.35, 0.35);
            const n2 = turned(below.Z, yaw2, range(-0.05, 0.1));
            const top = make([0, 0, 0], n2, below.a * 2 * range(0.6, 0.95), range(-0.03, 0.03), true);
            top.c = add([x, below.c[1] + below.b + below.bt + top.b + top.bb + 0.01, z], mul(below.Z, range(-0.1, 0.05)));
            cl.members.push(tvs.length);
            tvs.push(top);
            below = top;
          }
        }
      }
    }
    // each one's hub, over it, where its cables gather (once all the sets are in: not in one of another cluster)
    for (const cl of clusters) {
      const top = Math.max(...cl.members.map((i) => tvs[i].c[1] + tvs[i].b + tvs[i].bt), cl.c[1]);
      cl.hub = [cl.c[0] + range(-0.8, 0.8), top + range(3, 6.5), cl.c[2] + range(-0.8, 0.8)];
      for (let k = 0; k < 40 && near(cl.hub, 0.3); k++) cl.hub[1] += 0.5;
    }
  }
  // ---- the channels: a table of what each set shows on each of the 9 stretches
  const table = new Uint8Array(tvs.length * CH.segs);
  tvs.forEach((t, i) => {
    const habit = rnd(); // most change channel, a few are stuck on snow, on the bars, on a blank glow
    for (let k = 0; k < CH.segs; k++) {
      let ch: number;
      if (!t.on) ch = CH.off;
      else if (habit < 0.1) ch = CH.snow;
      else if (habit < 0.15) ch = CH.bars;
      else if (habit < 0.2) ch = CH.blank;
      else {
        const u = rnd();
        ch = u < 0.78 ? Math.floor(rnd() * CH.clips) : u < 0.88 ? CH.snow : u < 0.94 ? CH.bars : CH.blank;
      }
      table[i * CH.segs + k] = ch;
    }
  });
  // the one over him shows one clip the whole time (it is off till he looks up: that is the page's to say)
  // (the vast take's giant is on all the time: one clip, and on the stretch he looks up at it, another)
  for (let k = 0; k < CH.segs; k++) table[k] = opts.vast && k < 4 ? opts.vast.giant.clipA : opts.hero.clip;
  tvs[0].offset = 0;
  const contentMean = (ch: number) => (ch < CH.clips ? opts.clipMean[ch] : ch === CH.snow ? 0.45 : ch === CH.bars ? 0.32 : ch === CH.blank ? 0.6 : 0);

  // ---- the sets whose light goes with their picture: the one over him first, then big ones on near the lane and
  // low, each far enough from the others of its light slot
  const dyns: DynTv[] = [];
  const wrapDist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], wrapDz(a[2] - b[2]));
  const addDyn = (i: number) => {
    const t = tvs[i];
    const slot = [0, 1, 2, 3].find((sl) => dyns.every((o) => o.slot !== sl || wrapDist(o.centre, t.c) > DYN.sep));
    if (slot === undefined || dyns.length >= DYN.max) return;
    t.dyn = dyns.length;
    dyns.push({ id: dyns.length, slot, centre: add(t.c, mul(t.Z, 0.02)), tv: i });
  };
  addDyn(0);
  const cands = tvs.map((t, i) => [t, i] as const).filter(([t, i]) => i > 0 && t.on && t.a > 0.3 && Math.abs(t.c[0] - pathX(t.c[2])) < 9 && t.c[1] < 10);
  for (let k = 0; k < cands.length * 3 && dyns.length < 1 + opts.dyns; k++) {
    const [t, i] = pick(cands);
    if (t.dyn < 0) addDyn(i);
  }

  // ---- triangles: the cases (chunks along z), the screens (one mesh)
  type Mesh = { pos: number[]; nrm: number[]; col: number[]; glow: number[] };
  const chunks: Mesh[] = Array.from({ length: CHUNKS }, () => ({ pos: [], nrm: [], col: [], glow: [] }));
  const screens = { pos: [] as number[], nrm: [] as number[], uv: [] as number[], tv: [] as number[] };
  const solids: { c: V3; X: V3; Y: V3; Z: V3; half: V3; ti: number }[] = [];
  const tvFloat = new Float32Array(tvs.length * 4); // per set: offset, dyn id, seed, on

  tvs.forEach((t, ti) => {
    tvFloat.set([t.offset, t.dyn, t.seed, t.on ? 1 : 0], ti * 4);
    const mz = ((t.c[2] % PERIOD) + PERIOD) % PERIOD;
    const m = chunks[Math.min(CHUNKS - 1, Math.floor((mz / PERIOD) * CHUNKS))];
    const W = (v: V3): V3 => add(t.c, add(mul(t.X, v[0]), add(mul(t.Y, v[1]), mul(t.Z, v[2]))));
    const quad = (a: V3, b: V3, e: V3, f: V3, colour: V3, glow = 0) => {
      let n = unit(cross(sub(b, a), sub(f, a)));
      if (!isFinite(n[0])) n = [0, 1, 0];
      for (const v of [a, b, e, a, e, f]) {
        m.pos.push(...v);
        m.nrm.push(...n);
        m.col.push(...colour);
        m.glow.push(glow, ti);
      }
    };
    // a six-sided solid from its eight corners (local), -z face first: 0..3 at the back, 4..7 at the front, each
    // counter-clockwise seen from the front: (-,-) (+,-) (+,+) (-,+)
    const hexa = (k: V3[], colour: V3, skipFront = false, glow = 0) => {
      const P = k.map(W);
      if (!skipFront) quad(P[4], P[5], P[6], P[7], colour, glow);
      quad(P[1], P[0], P[3], P[2], colour);
      quad(P[5], P[1], P[2], P[6], colour);
      quad(P[0], P[4], P[7], P[3], colour);
      quad(P[7], P[6], P[2], P[3], colour);
      quad(P[0], P[1], P[5], P[4], colour);
    };
    const box = (lo: V3, hi: V3, colour: V3, solid = false, glow = 0) => {
      hexa(
        [
          [lo[0], lo[1], lo[2]],
          [hi[0], lo[1], lo[2]],
          [hi[0], hi[1], lo[2]],
          [lo[0], hi[1], lo[2]],
          [lo[0], lo[1], hi[2]],
          [hi[0], lo[1], hi[2]],
          [hi[0], hi[1], hi[2]],
          [lo[0], hi[1], hi[2]],
        ],
        colour,
        false,
        glow,
      );
      if (solid) {
        const mid: V3 = mul(add(lo, hi), 0.5);
        solids.push({ c: W(mid), X: t.X, Y: t.Y, Z: t.Z, half: mul(sub(hi, lo), 0.5), ti });
      }
    };
    const { a, b, bs, bt, bb, panel, df, dr } = t;
    const C = t.colour,
      dark: V3 = mul(C, 0.6);
    const L = -a - bs,
      R = a + bs + panel,
      B = -b - bb,
      Tp = b + bt;
    const rim = 0.012; // the case's front stands this far proud of the glass's edge
    // the front: four bars round the screen, and between them and the glass a bevel going in to it (lit by the
    // screen, a little darker)
    const wb = bs * 0.5;
    box([L, B, -df * 0.5], [-a - wb, Tp, rim], C);
    box([a + wb, B, -df * 0.5], [R, Tp, rim], C);
    box([-a - wb, b + wb, -df * 0.5], [a + wb, Tp, rim], C);
    box([-a - wb, B, -df * 0.5], [a + wb, -b - wb, rim], C);
    const G: V3[] = [
      [-a, -b, -0.02],
      [a, -b, -0.02],
      [a, b, -0.02],
      [-a, b, -0.02],
    ];
    const F: V3[] = G.map((g) => [g[0] + Math.sign(g[0]) * wb, g[1] + Math.sign(g[1]) * wb, rim]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad(W(G[j]), W(G[i]), W(F[i]), W(F[j]), dark, 1);
    }
    // the box behind the front, and the tube's back, tapering
    box([L + 0.005, B + 0.005, -df], [R - 0.005, Tp - 0.005, -df * 0.5], C, true);
    solids.push({ c: W([(L + R) / 2, (B + Tp) / 2, -df * 0.25]), X: t.X, Y: t.Y, Z: t.Z, half: [(R - L) / 2, (Tp - B) / 2, df * 0.25], ti });
    const sx0 = (R - L) * 0.46,
      sy0 = (Tp - B) * 0.44,
      sx1 = (R - L) * range(0.2, 0.28),
      sy1 = (Tp - B) * range(0.2, 0.28);
    const mx = (L + R) / 2 + (panel ? -panel * 0.3 : 0),
      my = (B + Tp) / 2 + (Tp - B) * range(-0.04, 0.06);
    const z0 = -df,
      z1 = -df - dr;
    hexa(
      [
        [mx - sx1, my - sy1, z1],
        [mx + sx1, my - sy1, z1],
        [mx + sx1, my + sy1, z1],
        [mx - sx1, my + sy1, z1],
        [mx - sx0, my - sy0, z0],
        [mx + sx0, my - sy0, z0],
        [mx + sx0, my + sy0, z0],
        [mx - sx0, my + sy0, z0],
      ],
      dark,
      true,
    );
    solids.push({ c: W([mx, my, z0 - dr * 0.4]), X: t.X, Y: t.Y, Z: t.Z, half: [sx0 * 0.75, sy0 * 0.75, dr * 0.4], ti });
    // knobs: on the panel, or along the bottom
    const knob: V3 = [0.09, 0.09, 0.085];
    if (panel) {
      const kx = a + bs + panel / 2;
      for (const ky of [b * 0.5, b * 0.05]) box([kx - 0.035, ky - 0.035, rim], [kx + 0.035, ky + 0.035, rim + 0.04], knob);
      // a grille under them
      for (let g = 0; g < 5; g++) {
        const gy = -b * 0.35 - g * 0.035;
        box([kx - panel * 0.32, gy - 0.008, rim], [kx + panel * 0.32, gy + 0.008, rim + 0.004], dark);
      }
    } else if (bb > bs * 1.5) {
      for (const kx of [a * 0.55, a * 0.8]) box([kx - 0.025, -b - bb * 0.55 - 0.02, rim], [kx + 0.025, -b - bb * 0.55 + 0.02, rim + 0.03], knob);
    }
    // rabbit ears on some
    if (t.antenna) {
      const base: V3 = [mx, Tp, z0 * 0.7];
      for (const sgn of [-1, 1]) {
        const len = range(0.35, 0.6);
        const ang = sgn * range(0.3, 0.6);
        const tip: V3 = add(base, [Math.sin(ang) * len, Math.cos(ang) * len, range(-0.1, 0.05)]);
        const u = unit(sub(tip, base));
        const side = unit(cross(u, [0, 0, 1]));
        const r = 0.005;
        const P = (v: V3, s1: number, s2: number) => add(v, add(mul(side, s1 * r), mul([0, 0, 1] as V3, s2 * r)));
        hexa([P(base, -1, -1), P(base, 1, -1), P(tip, 1, -1), P(tip, -1, -1), P(base, -1, 1), P(base, 1, 1), P(tip, 1, 1), P(tip, -1, 1)], knob);
      }
      box([mx - 0.05, Tp, z0 * 0.7 - 0.04], [mx + 0.05, Tp + 0.03, z0 * 0.7 + 0.04], dark);
    }
    // a foot for those on the floor
    if (t.standing) box([L + 0.04, B - 0.02, -df * 0.9], [R - 0.04, B, -0.02], dark);

    // the screen: a grid bulging out, uv 0..1 across it
    const GX = 8,
      GY = 6,
      bulge = Math.min(a, b) * 0.09;
    const sp = (i: number, j: number): [V3, V3] => {
      const u = i / GX,
        v = j / GY;
      const x = (u * 2 - 1) * a,
        y = (v * 2 - 1) * b;
      const xn = u * 2 - 1,
        yn = v * 2 - 1;
      const z = -0.02 + bulge * (1 - xn * xn) * (1 - yn * yn);
      // the normal of the bulge
      const dzdx = (bulge * -2 * xn * (1 - yn * yn)) / a,
        dzdy = (bulge * -2 * yn * (1 - xn * xn)) / b;
      const nl = unit([-dzdx, -dzdy, 1]);
      return [W([x, y, z]), unit(add(mul(t.X, nl[0]), add(mul(t.Y, nl[1]), mul(t.Z, nl[2]))))];
    };
    for (let j = 0; j < GY; j++)
      for (let i = 0; i < GX; i++)
        for (const [di, dj] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
          [1, 1],
          [0, 1],
        ]) {
          const [p, n] = sp(i + di, j + dj);
          screens.pos.push(...p);
          screens.nrm.push(...n);
          screens.uv.push((i + di) / GX, (j + dj) / GY);
          screens.tv.push(ti);
        }
  });

  // (the vast take's hubs: a dark box where each cluster's cables gather)
  for (const cl of clusters) {
    const mz = ((cl.hub[2] % PERIOD) + PERIOD) % PERIOD;
    const m = chunks[Math.min(CHUNKS - 1, Math.floor((mz / PERIOD) * CHUNKS))];
    const h = range(0.16, 0.26),
      col: V3 = [0.05, 0.05, 0.05];
    const P = (sx: number, sy: number, sz: number): V3 => add(cl.hub, [sx * h, sy * h * 0.8 - h * 0.2, sz * h]);
    const faces: [V3, V3, V3, V3][] = [
      [P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)],
      [P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1)],
      [P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)],
      [P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)],
      [P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1)],
      [P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)],
    ];
    for (const [a, b, e, f] of faces) {
      const n = unit(cross(sub(b, a), sub(f, a)));
      for (const v of [a, b, e, a, e, f]) (m.pos.push(...v), m.nrm.push(...n), m.col.push(...col), m.glow.push(0, 0));
    }
  }

  // ---- the cables. Hubs high up, where the cables from the sets below gather and go on up out of sight; each
  // hanging set held from its top by one or two to the nearest hub over it (or straight up, high ones); power leads
  // out of the backs: across to a neighbour, sagging, or hanging free, or along the floor
  const cables: Cable[] = [];
  const TOP = 78;
  const sag = (A: V3, Bp: V3, depth: number, n: number): V3[] => {
    const pts: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const p = lerp3(A, Bp, u);
      p[1] -= 4 * depth * u * (1 - u);
      p[1] = Math.max(p[1], 0.012);
      pts.push(p);
    }
    return pts;
  };
  const laneClear = (pts: V3[]) => pts.every((p) => p[1] < 0.05 || p[1] > EYE_H + 1.6 || Math.abs(p[0] - pathX(p[2])) > 0.9);
  if (opts.vast) vastCables(opts.vast);
  else oldCables();
  function oldCables() {
  const hubs: V3[] = [];
  for (let k = 0; k < 44; k++) {
    const z = ((k + rnd()) / 44) * PERIOD;
    const side = k % 2 ? -1 : 1;
    hubs.push([pathX(z) + side * range(3.5, opts.spread + 2), range(14, 44), z]);
  }
  // hubs on up, a few cables each, spreading, some thick
  for (const h of hubs) {
    const n = 2 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const top: V3 = [h[0] + range(-6, 6), TOP, h[2] + range(-6, 6)];
      cables.push({ pts: sag(h, top, range(0.2, 1.5), 24), r: range(0.015, 0.035), sway: 0, phase: 0, hang: 0 });
    }
  }
  // and strung between hubs, sagging across (some over the lane, high)
  for (let i = 0; i < 26; i++) {
    const h1 = pick(hubs);
    const h2 = pick(hubs);
    const d = Math.hypot(h1[0] - h2[0], wrapDz(h1[2] - h2[2]));
    if (d < 3 || d > 16) continue;
    const h2w: V3 = [h2[0], h2[1], h1[2] + wrapDz(h2[2] - h1[2])];
    const pts = sag(h1, h2w, range(1.5, 4) * (d / 10), 28);
    if (pts.some((p) => p[1] < 7)) continue;
    cables.push({ pts, r: range(0.01, 0.022), sway: range(0.05, 0.15), phase: rnd(), hang: 0 });
  }
  // the noir take's leads: hanging in catenaries. To a neighbour (deep or shallow), a loop off its own back, down
  // to the floor some way off (the rest lying on it), now and then straight down
  const backOf = (o: Tv): V3 => add(o.c, add(mul(o.Z, -o.df - o.dr * 0.5), mul(o.Y, -o.b * 0.4)));
  const noirLeads = (t: Tv, ti: number, W: (v: V3) => V3, backZ: number) => {
    const nl = opts.noir!;
    const leads = 1 + Math.floor(rnd() * nl.leads);
    for (let i = 0; i < leads; i++) {
      const A = W([range(-0.4, 0.4) * t.a, -t.b * range(0.1, 0.7), backZ]);
      const u = rnd();
      let pts: V3[] | null = null;
      let sway = 0.03,
        hang = 0;
      if (u < 0.5) {
        const others = tvs.filter((o, oi) => oi !== ti && Math.hypot(o.c[0] - t.c[0], o.c[1] - t.c[1], wrapDz(o.c[2] - t.c[2])) < 7);
        if (others.length) {
          const o = pick(others);
          const Bp = backOf(o);
          Bp[2] = t.c[2] + wrapDz(Bp[2] - t.c[2]);
          pts = catenary(A, Bp, rnd() < 0.3 ? range(1.4, 2.2) : range(1.04, 1.25), 28);
          sway = 0.05;
        }
      } else if (u < 0.72 && !t.standing) {
        // a loop off its own back: out of one side, back into the other
        const B = W([range(-0.4, 0.4) * t.a + (rnd() < 0.5 ? -1 : 1) * t.a * 0.5, -t.b * range(0.1, 0.7), backZ - range(0, 0.15)]);
        const drop = range(0.4, Math.min(3, Math.max(0.5, A[1] - 0.3)));
        pts = catenary(A, B, (Math.hypot(...sub(B, A)) + 2 * drop) / Math.max(Math.hypot(...sub(B, A)), 0.05), 24);
        sway = 0.06;
      } else if (u < 0.92) {
        // down to the floor some way off, and on along it a little
        const ang = rnd() * Math.PI * 2,
          far = range(1, 3) + A[1] * range(0.3, 0.9);
        const F: V3 = [A[0] + Math.cos(ang) * far, 0.012, A[2] + Math.sin(ang) * far];
        pts = catenary(A, F, range(1.05, 1.35), 28);
        const dir = unit([Math.cos(ang), 0, Math.sin(ang)]);
        let p = F;
        for (let k = 0; k < 6; k++) {
          const turn = range(-0.5, 0.5);
          const d2 = unit([dir[0] * Math.cos(turn) - dir[2] * Math.sin(turn), 0, dir[0] * Math.sin(turn) + dir[2] * Math.cos(turn)]);
          p = add(p, mul(d2, range(0.2, 0.4)));
          pts.push([...p]);
        }
      }
      if (!pts) {
        const len = range(0.8, 5);
        pts = [];
        for (let k = 0; k <= 16; k++) pts.push([A[0] + Math.sin(k * 0.6 + ti) * 0.01, Math.max(A[1] - (len * k) / 16, 0.012), A[2] + Math.cos(k * 0.8 + ti) * 0.01]);
        hang = 1;
        sway = range(0.04, 0.12);
      }
      if (laneClear(pts)) cables.push({ pts, r: range(0.006, 0.013), sway, phase: rnd(), hang });
    }
  };
  tvs.forEach((t, ti) => {
    const W = (v: V3): V3 => add(t.c, add(mul(t.X, v[0]), add(mul(t.Y, v[1]), mul(t.Z, v[2]))));
    const topY = t.b + t.bt;
    const backZ = -t.df - t.dr * 0.5;
    if (!t.standing) {
      // held: from the top of the case, one or two
      const n = t.a > 0.32 || rnd() < 0.5 ? 2 + (rnd() < 0.3 ? 1 : 0) : 1;
      const above = hubs
        .map((h) => ({ h, d: Math.hypot(h[0] - t.c[0], wrapDz(h[2] - t.c[2])) }))
        .filter(({ h }) => h[1] > t.c[1] + 4)
        .sort((p, q) => p.d - q.d)[0];
      for (let i = 0; i < n; i++) {
        const ax = n > 1 ? (i / (n - 1) - 0.5) * 2 * (t.a + t.bs) * 0.7 : 0;
        const A = W([ax, topY, -t.df * 0.4]);
        let B: V3;
        if (above && above.d < 9 && rnd() < 0.85) B = add([above.h[0], above.h[1], t.c[2] + wrapDz(above.h[2] - t.c[2])], [range(-0.4, 0.4), range(-0.3, 0.3), range(-0.4, 0.4)]);
        else B = [A[0] + range(-1.5, 1.5), TOP, A[2] + range(-1.5, 1.5)];
        const len = Math.hypot(...sub(B, A));
        cables.push({ pts: sag(A, B, len * range(0.005, 0.03), Math.max(8, Math.min(32, Math.round(len / 1.2)))), r: range(0.008, 0.016), sway: 0.02, phase: rnd(), hang: 0 });
      }
    }
    if (opts.noir) {
      noirLeads(t, ti, W, backZ);
      return;
    }
    // power leads out of the back
    const leads = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < leads; i++) {
      const A = W([range(-0.3, 0.3) * t.a, -t.b * range(0.2, 0.6), backZ]);
      const u = rnd();
      let pts: V3[] | null = null;
      let hang = 0,
        sway = 0;
      if (u < 0.45) {
        // across to a neighbour's back, sagging
        const others = tvs.filter((o, oi) => oi !== ti && Math.hypot(o.c[0] - t.c[0], o.c[1] - t.c[1], wrapDz(o.c[2] - t.c[2])) < 4.5);
        if (others.length) {
          const o = pick(others);
          const Bp = add(o.c, add(mul(o.Z, -o.df - o.dr * 0.5), mul(o.Y, -o.b * 0.4)));
          Bp[2] = t.c[2] + wrapDz(Bp[2] - t.c[2]);
          const len = Math.hypot(...sub(Bp, A));
          pts = sag(A, Bp, len * range(0.15, 0.4), 20);
          sway = 0.04;
        }
      }
      if (!pts) {
        // free: back out a little, then down, hanging; what reaches the floor lies along it
        const len = t.standing ? range(1.5, 5) : range(0.8, 8);
        const out = add(A, add(mul(t.Z, -range(0.1, 0.3)), [range(-0.1, 0.1), -0.1, range(-0.1, 0.1)]));
        pts = [A, out];
        let left = len - 0.3;
        let p: V3 = [...out];
        let dir: V3 = unit([range(-1, 1), 0, range(-1, 1)]);
        const steps = 22;
        const stepL = len / steps;
        for (let k = 0; k < steps && left > 0; k++) {
          if (p[1] > 0.02) {
            // hanging: straight down, curling a little at the end
            p = add(p, [Math.sin(k * 0.7 + ti) * 0.01, -stepL, Math.cos(k * 0.9 + ti) * 0.01]);
            if (p[1] < 0.012) p[1] = 0.012;
          } else {
            // on the floor: wandering on
            const turn = range(-0.6, 0.6);
            dir = unit([dir[0] * Math.cos(turn) - dir[2] * Math.sin(turn), 0, dir[0] * Math.sin(turn) + dir[2] * Math.cos(turn)]);
            p = add(p, mul(dir, stepL));
          }
          pts.push([...p]);
          left -= stepL;
        }
        hang = 1;
        sway = t.standing ? 0 : range(0.04, 0.12);
      }
      if (pts && laneClear(pts)) cables.push({ pts, r: range(0.006, 0.012), sway, phase: rnd(), hang });
    }
  });

  // (noir: more swags strung between sets near each other, across, sagging)
  if (opts.noir)
    for (let i = 0, tries = 0; i < opts.noir.swags && tries < opts.noir.swags * 6; tries++) {
      const t = pick(tvs);
      const o = pick(tvs);
      if (t === o || t.standing || o.standing) continue;
      const A = add(t.c, mul(t.Y, t.b + t.bt * 0.5)),
        B0 = add(o.c, mul(o.Y, o.b + o.bt * 0.5));
      const B: V3 = [B0[0], B0[1], t.c[2] + wrapDz(B0[2] - t.c[2])];
      const d = Math.hypot(...sub(B, A));
      if (d < 1.5 || d > 9) continue;
      const pts = catenary(add(A, mul(t.Z, -t.df * 0.6)), add(B, mul(o.Z, -o.df * 0.6)), range(1.03, 1.4), 30);
      if (!laneClear(pts)) continue;
      cables.push({ pts, r: range(0.006, 0.012), sway: range(0.04, 0.1), phase: rnd(), hang: 0 });
      i++;
    }
  }
  function vastCables(V: Vast) {
    const G = tvs[0];
    const GW = (v: V3): V3 => add(G.c, add(mul(G.X, v[0]), add(mul(G.Y, v[1]), mul(G.Z, v[2]))));
    const near1 = (A: V3, B: V3): V3 => [B[0], B[1], A[2] + wrapDz(B[2] - A[2])];
    // (what the cables must not go through: the sets' solid boxes, in 2 m columns along x and z (z wrapped); a cable
    // may go into the sets it is plugged into, those with a box by either of its ends)
    const CELL = 2,
      NZ = PERIOD / CELL;
    const cols = new Map<number, number[]>();
    const key = (i: number, k: number) => i * 1000 + (((k % NZ) + NZ) % NZ);
    solids.forEach((b, bi) => {
      const ext = (ax: 0 | 1 | 2) => Math.abs(b.X[ax]) * b.half[0] + Math.abs(b.Y[ax]) * b.half[1] + Math.abs(b.Z[ax]) * b.half[2];
      const ex = ext(0) + 0.05,
        ez = ext(2) + 0.05;
      for (let i = Math.floor((b.c[0] - ex) / CELL); i <= Math.floor((b.c[0] + ex) / CELL); i++)
        for (let k = Math.floor((b.c[2] - ez) / CELL); k <= Math.floor((b.c[2] + ez) / CELL); k++) {
          const kk = key(i, k);
          if (!cols.has(kk)) cols.set(kk, []);
          cols.get(kk)!.push(bi);
        }
    });
    const inBox = (p: V3, bi: number, m: number) => {
      const b = solids[bi];
      const d: V3 = [p[0] - b.c[0], p[1] - b.c[1], wrapDz(p[2] - b.c[2])];
      return Math.abs(dot(d, b.X)) < b.half[0] + m && Math.abs(dot(d, b.Y)) < b.half[1] + m && Math.abs(dot(d, b.Z)) < b.half[2] + m;
    };
    const boxesAt = (p: V3) => cols.get(key(Math.floor(p[0] / CELL), Math.floor(p[2] / CELL))) ?? [];
    // (a cable may start in the box of the set it is plugged into (the tube's back, the case's top), and end in the
    // one it goes to; but once out of it it may go into no box, not even another of the same set's: a lead off a
    // set's back swinging round through its own case and screen)
    const clear = (pts: V3[]) => {
      const ownOf = (e: V3) => {
        const o = new Set<number>();
        for (const bi of boxesAt(e)) if (inBox(e, bi, 0.04)) o.add(bi);
        return o;
      };
      const ownA = ownOf(pts[0]),
        ownB = ownOf(pts[pts.length - 1]);
      const samples: V3[] = [];
      // (every 10 cm along it: the long ones are drawn in pieces of metres, a set is thinner than that)
      for (let i = 0; i < pts.length; i++) {
        samples.push(pts[i]);
        if (i < pts.length - 1) {
          const n = Math.ceil(Math.hypot(...sub(pts[i + 1], pts[i])) / 0.1);
          for (let k = 1; k < n; k++) samples.push(lerp3(pts[i], pts[i + 1], k / n));
        }
      }
      // what each sample is inside of
      const inside = samples.map((p) => {
        const tis = new Set<number>();
        for (const bi of boxesAt(p)) if (inBox(p, bi, 0.03)) tis.add(bi);
        return tis;
      });
      // from the start: in its own set until it leaves it, then never again; the same from the end
      // (and only near the plug: a cable coming into its end box through the box's far side is through the set)
      const PLUG = 0.6;
      const leftAt = (own: Set<number>, order: number[], e: V3) => {
        for (const i of order) if (Math.hypot(...sub(samples[i], e)) > PLUG || ![...inside[i]].some((bi) => own.has(bi))) return i;
        return order[order.length - 1];
      };
      const idx = samples.map((_, i) => i);
      const aOut = leftAt(ownA, idx, pts[0]),
        bOut = leftAt(ownB, [...idx].reverse(), pts[pts.length - 1]);
      for (let i = 0; i < samples.length; i++)
        for (const ti of inside[i]) {
          const okA = ownA.has(ti) && i < aOut,
            okB = ownB.has(ti) && i > bOut;
          if (!okA && !okB) return false;
        }
      return true;
    };
    const hang = (A: V3, B: V3, slack: [number, number], n: number) => {
      for (let k = 0; k < 6; k++) {
        const pts = catenary(A, near1(A, B), k < 5 ? range(slack[0], slack[1]) : 1.002, n);
        if (laneClear(pts) && clear(pts)) return pts;
      }
      return null;
    };
    const push = (pts: V3[] | null, r: number, sway: number, hang = 0, g?: number[], root = -1) => {
      if (!pts || !clear(pts)) return false;
      cables.push({ pts, r, sway, phase: rnd(), hang, g, root });
      return true;
    };
    // (the distance to the giant along a cable that runs from its first point to its last, where it is `end` on)
    const arc = (pts: V3[]) => {
      const s = [0];
      for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(...sub(pts[i], pts[i - 1])));
      return s;
    };
    const toward = (pts: V3[], end: number) => {
      const s = arc(pts);
      const L = s[s.length - 1];
      return s.map((v) => end + L - v);
    };
    const backOf = (o: Tv): V3 => add(o.c, add(mul(o.Z, -o.df - o.dr * 0.5), mul(o.Y, -o.b * 0.4)));
    // the giant: held from its top by a fan of thick ones going up out of sight
    for (let i = 0; i < 7; i++) {
      const A = GW([(i / 6 - 0.5) * 2 * G.a * 0.9, G.b + G.bt, -G.df * 0.4]);
      push(
        Array.from({ length: 25 }, (_, k): V3 => {
          const u = k / 24;
          return [A[0] + (i / 6 - 0.5) * 14 * u, A[1] + (TOP - A[1]) * u, A[2] + range(-0.05, 0.05) + 6 * (rnd() - 0.5) * u * u];
        }),
        range(0.025, 0.05),
        0,
      );
    }
    // the hubs: each up out of sight on a few, and on toward the giant: to the nearest hub nearer it, or to it once
    // close, in bundles of two or three a little apart (so it all gathers to the giant, as nerves do)
    const gBack = GW([0, -G.b * 0.2, -G.df - G.dr * 0.77]);
    const dG = (p: V3) => wd(p, G.c);
    // (nearest the giant first, so that a hub's parent has its distance before it)
    const D = new Map<Cluster, number>();
    const order = [...clusters].sort((p, q) => dG(p.hub) - dG(q.hub));
    for (const cl of order) {
      const h = cl.hub;
      const ci = clusters.indexOf(cl);
      const up = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < up; i++) {
        const top: V3 = [h[0] + range(-5, 5), TOP, h[2] + range(-5, 5)];
        const len = Math.hypot(...sub(top, h));
        push(sag(h, top, len * range(0.005, 0.02), 24), range(0.015, 0.03), 0);
      }
      const mine = dG(h);
      const closer = clusters.filter((o) => o !== cl && dG(o.hub) < mine - 3).map((o) => ({ o, d: wd(o.hub, h) + 0.6 * dG(o.hub) }));
      closer.sort((p, q) => p.d - q.d);
      const toGiant = mine < 16 || !closer.length || wd(closer[0].o.hub, h) > mine;
      const n = 2 + (rnd() < 0.5 ? 1 : 0);
      // (into the giant's back from behind it; from in front, into its top; whichever goes clear)
      const hz = dot(sub(near1(G.c, h), G.c), G.Z);
      const intoGiant = (): V3[] => {
        const back = add(gBack, add(mul(G.X, range(-0.6, 0.6) * G.a), mul(G.Y, range(-0.5, 0.5) * G.b)));
        const top = GW([range(-0.85, 0.85) * G.a, G.b + G.bt - 0.02, -G.df * range(0.3, 0.9)]);
        // (the top only from a hub over it: a cable rising to it would come up through the case)
        const tops = h[1] > top[1] + 1 ? [top] : [];
        return hz > 0 ? [...tops, back] : [back, ...tops];
      };
      const Dp = toGiant ? 0 : D.get(closer[0].o) ?? dG(closer[0].o.hub);
      let Dme = -1;
      for (let i = 0; i < n; i++) {
        let pts: V3[] | null = null;
        if (toGiant) for (const B of intoGiant()) if (!pts) pts = hang(h, B, [1.01, 1.06], 40);
        if (!toGiant) pts = hang(h, add(closer[0].o.hub, [range(-0.15, 0.15), range(-0.1, 0.1), range(-0.15, 0.15)]), [1.01, 1.06], 40);
        const g = pts ? toward(pts, Dp) : undefined;
        if (push(pts, range(0.014, 0.028), 0.04, 0, g, ci) && Dme < 0) Dme = g![0];
      }
      D.set(cl, Dme >= 0 ? Dme : Dp + wd(h, toGiant ? G.c : closer[0].o.hub) * 1.05);
      // and across to one more, sagging deeper: the web between
      const other = clusters.filter((o) => o !== cl && (toGiant || o !== closer[0].o)).sort((p, q) => wd(p.hub, h) - wd(q.hub, h))[0];
      if (other && wd(other.hub, h) < 20) push(hang(h, other.hub, [1.03, 1.12], 40), range(0.01, 0.02), 0.06);
    }
    // each cluster's sets: held from the hub over them, their leads gathering to it too, some to a neighbour, a few
    // hanging free; those on the floor led up to it
    for (const cl of clusters) {
      const ci = clusters.indexOf(cl),
        Dh = D.get(cl)!;
      for (const ti of cl.members) {
        const t = tvs[ti];
        const W = (v: V3): V3 => add(t.c, add(mul(t.X, v[0]), add(mul(t.Y, v[1]), mul(t.Z, v[2]))));
        const backZ = -t.df - t.dr * 0.5;
        if (!t.standing) {
          const n = t.a > 0.32 ? 2 : 1;
          for (let i = 0; i < n; i++) {
            const ax = n > 1 ? (i - 0.5) * 2 * (t.a + t.bs) * 0.7 : 0;
            const A = W([ax, t.b + t.bt, -t.df * 0.4]);
            const B = add(cl.hub, [range(-0.12, 0.12), range(-0.15, 0.05), range(-0.12, 0.12)]);
            const pts = sag(A, B, Math.hypot(...sub(B, A)) * range(0.004, 0.02), 16);
            push(pts, range(0.007, 0.013), 0.02, 0, toward(pts, Dh), ci);
          }
        }
        const leads = 1 + (rnd() < 0.5 ? 1 : 0);
        for (let i = 0; i < leads; i++) {
          const A = W([range(-0.4, 0.4) * t.a, -t.b * range(0.1, 0.7), backZ]);
          const u = rnd();
          if (u < (t.standing ? 0.75 : 0.55)) {
            const pts = hang(A, add(cl.hub, [range(-0.1, 0.1), -0.1, range(-0.1, 0.1)]), t.standing ? [1.01, 1.08] : [1.05, 1.45], 28);
            push(pts, range(0.006, 0.012), 0.05, 0, pts ? toward(pts, Dh) : undefined, ci);
          }
          else if (u < 0.85) {
            const o = tvs[pick(cl.members)];
            if (o !== t) push(hang(A, backOf(o), [1.05, 1.6], 24), range(0.006, 0.012), 0.05);
          } else if (!t.standing) {
            const len = range(0.6, Math.min(4, A[1] - 0.1));
            const pts: V3[] = [];
            for (let k = 0; k <= 16; k++) pts.push([A[0] + Math.sin(k * 0.6 + ti) * 0.01, Math.max(A[1] - (len * k) / 16, 0.012), A[2] + Math.cos(k * 0.8 + ti) * 0.01]);
            push(pts, range(0.006, 0.012), range(0.04, 0.12), 1);
          }
        }
      }
    }
    // on the floor: lines from every cluster to the spot under the giant, wandering a little but going there, and
    // from the giant down to it
    const F0: V3 = [pathX(G.c[2]) + (V.giant.side >= 0 ? 1 : -1) * 3.6, 0.012, G.c[2] - 1];
    const floorLine = (A: V3, B0: V3, wob: number) => {
      const B: V3 = near1(A, B0);
      const d = Math.hypot(B[0] - A[0], B[2] - A[2]);
      const n = Math.max(4, Math.round(d / 0.5));
      const side = unit([-(B[2] - A[2]), 0, B[0] - A[0]]);
      const f1 = range(0.5, 1.5),
        f2 = range(2, 4),
        p1 = rnd() * 6,
        p2 = rnd() * 6;
      const pts: V3[] = [];
      for (let k = 0; k <= n; k++) {
        const u = k / n;
        const off = wob * Math.sin(u * Math.PI) * (Math.sin(u * f1 * Math.PI * 2 + p1) + 0.35 * Math.sin(u * f2 * Math.PI * 2 + p2));
        pts.push([A[0] + (B[0] - A[0]) * u + side[0] * off, 0.012, A[2] + (B[2] - A[2]) * u + side[2] * off]);
      }
      return pts;
    };
    // (from the giant down to the spot: pulses run up them into it)
    let dF0 = 0,
      nF0 = 0;
    for (let i = 0; i < 9; i++) {
      const A = GW([range(-0.8, 0.8) * G.a, -G.b - G.bb, -G.df * range(0.3, 0.9)]);
      const ang = rnd() * Math.PI * 2;
      const Dd = add(F0, [Math.cos(ang) * range(0.3, 1.5), 0, Math.sin(ang) * range(0.3, 1.5)]);
      const pts = hang(A, Dd, [1.02, 1.15], 30);
      const g = pts ? arc(pts) : undefined;
      if (push(pts, range(0.012, 0.025), 0.03, 0, g, -1)) ((dF0 += g![g!.length - 1]), nF0++);
    }
    dF0 = nF0 ? dF0 / nF0 : Math.hypot(...sub(G.c, F0));
    for (const cl of clusters) {
      const ci = clusters.indexOf(cl);
      const k = Math.round(V.floorLines * range(0.5, 1.5));
      for (let i = 0; i < k; i++) {
        let A: V3;
        let drop: V3[] | null = null;
        if (cl.floor) A = add([cl.c[0], 0.012, cl.c[2]], [range(-1, 1) * cl.r, 0, range(-1, 1) * cl.r]);
        else {
          // down from the hub first
          const Dd: V3 = [cl.hub[0] + range(-2, 2), 0.012, cl.hub[2] + range(-2, 2)];
          drop = hang(cl.hub, Dd, [1.02, 1.12], 30);
          if (!drop) continue;
          A = Dd;
        }
        // (a few tries: one that lies through a heap on the way is drawn again, wandering otherwise)
        let start = dF0 + Math.hypot(A[0] - F0[0], wrapDz(A[2] - F0[2])) * 1.1;
        for (let k = 0; k < 6; k++) {
          const line = floorLine(A, add(F0, [range(-1.2, 1.2), 0, range(-1.2, 1.2)]), range(0.3, 1.4) + k * 0.3);
          if (clear(line)) {
            const g = toward(line, dF0);
            push(line, range(0.008, 0.018), 0, 0, g, ci);
            start = g[0];
            break;
          }
        }
        if (drop) push(drop, range(0.008, 0.016), 0.03, 0, toward(drop, start), ci);
      }
    }
  }
  const solid = solidGrid(solids);

  // ---- the lights: every screen that is on, a rectangle on its glass shining out of the front. A baked one is as
  // bright as its pictures are on average; one with a slot is baked at full, and scaled by its picture every frame
  const lights: number[] = [];
  const beamIn: BeamIn[] = [];
  const beams: number[] = [];
  tvs.forEach((t, ti) => {
    if (!t.on) return;
    let mean = 0;
    for (let k = 0; k < CH.segs; k++) mean += contentMean(table[ti * CH.segs + k]) / CH.segs;
    const power = (t.dyn >= 0 ? t.bright : t.bright * mean) * (ti === 0 && opts.vast ? opts.vast.giant.light : 1);
    if (power <= 0.01) return;
    const d = t.dyn >= 0 ? dyns[t.dyn] : null;
    const c = add(t.c, mul(t.Z, 0.005));
    lights.push(...c, power, ...mul(t.X, t.a), 0, ...mul(t.Y, t.b), d ? d.id : 0.5, ...t.Z, d ? -(d.slot + 1) : 0);
    // a beam from some: a lamp behind the glass (the tube's gun), seen through the screen
    if (beams.length / (BEAM.vec4s * 4) >= BEAM.max) return;
    if (ti !== 0 && (t.seed * 5.77) % 1 >= opts.shaftShare) return;
    const dl = opts.noir ? t.a * range(opts.noir.cone[0], opts.noir.cone[1]) : t.a * range(1.1, 1.6);
    const L = add(c, mul(t.Z, -dl));
    const R = t.a * (opts.noir ? opts.noir.coneR : 0.25);
    const bp = ti === 0 && opts.vast ? t.bright * opts.vast.giant.beam : power;
    beams.push(...L, bp, ...c, t.a, ...t.X, t.b, ...t.Y, R, ...t.Z, d ? d.id : -1, ti, 0, 0, -1, 1, 0, dl, d ? 1 : 0); // (b5.x: the set, for a page that projects its picture)
    beamIn.push({ L, c, X: t.X, Y: t.Y, Z: t.Z, hw: t.a, hh: t.b, R, dl, amt: bp });
  });
  const nScreenLights = lights.length / 16;
  const dynIdx = dynGrid(dyns);
  const bg = beamGrid(beamIn);

  const counts = {
    tvs: tvs.length,
    on: tvs.filter((t) => t.on).length,
    standing: tvs.filter((t) => t.standing).length,
    lights: nScreenLights,
    dyns: dyns.length,
    beams: beamIn.length,
    beamCellsOver: bg.over,
    beamMost: bg.most,
    cables: cables.length,
    cablePoints: cables.reduce((a, c) => a + c.pts.length, 0),
    triangles: chunks.reduce((a, m) => a + m.pos.length / 9, 0) + screens.pos.length / 9,
    solids: solids.length,
    clusters: clusters.length,
  };
  return { tvs, table, tvFloat, chunks, screens, cables, solid, lights: new Float32Array(lights), nLights: nScreenLights, counts, dyns, dynIdx, beams: new Float32Array(beams), nBeams: beamIn.length, beamList: bg.list };
}

/** what set `ti` shows at loop time t (0..1): the channel, the frame of it, and how far into its stretch (s) */
export function tvContent(table: Uint8Array, offset: number, ti: number, t: number) {
  const sec = (((t % 1) + 1) % 1) * CH.seg * CH.segs + offset;
  const segF = sec / CH.seg;
  const seg = Math.floor(segF) % CH.segs;
  const into = (segF - Math.floor(segF)) * CH.seg;
  const ch = table[ti * CH.segs + seg];
  const frame = Math.min(CH.frames - 1, Math.floor(into * CH.fps));
  return { ch, frame, into, seg };
}
