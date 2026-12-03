// Beeches grown in code (canopy.html), after Botaniq's Fagus sylvatica as measured (tools: scratchpad anatomy):
// one trunk piece from the ground, 8-10 main limbs rising 25-55 degrees from it through the crown, then side shoots
// alternating left and right, each order shorter (about 0.55 of what is left of its parent) and lying flatter, as
// a beech lays its twigs in plates; thickness by the pipe model (a branch is as thick as all it carries, r^2.5
// summed). Leaves are Botaniq's own card: one spray of four leaves on a twig from its atlas, a fan of four triangles
// about a hub, its stem end set on a twig, roughly level, a little folded. 30-40k sprays on a Botaniq tree; here as
// many as the twigs carry (`leaves` scales it).
//
// Grown as a wood grows them: a tall tree is a long clear bole and a crown on top (no cut needed), the middle tier
// and the saplings flatter and lower. Returns what forest.ts draws (the same as a tree loaded from a .bin).

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** turn `v` about unit `k` by `a` */
const turn = (v: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};
const perp = (d: V3): V3 => norm(Math.abs(d[2]) < 0.9 ? cross(d, [0, 0, 1]) : cross(d, [1, 0, 0]));

export type BeechForm = {
  thin?: number; // twigs thinner (radius) fade out of the lighter, far copies (0: none)
  seed: number;
  height: number; // own metres to the top of the leader
  bole: number; // share of the height that is bare trunk
  trunkLean: number; // radians the trunk wanders
  limbs: number; // main limbs
  limbUp: [number, number]; // their angle from the vertical at the crown's top and at its base (radians)
  crown: number; // the crown's radius (own metres) at its widest
  flat: number; // 0..1: how much side shoots lie level (saplings in shade: plates)
  fork: number; // share of the crown's height at which the trunk ends in its fork
  orders: number; // how many orders of branching below the limbs
  leaves: number; // sprays on the whole tree (Botaniq 30-42k), spread evenly over its leafy twigs
  spray: [number, number]; // a spray's size, metres stem to tip
  tipR: number; // a twig's radius at its tip (metres)
  shell: number; // metres of the crown's outside that carry leaves
  trunkR: number; // the trunk's radius at the foot (metres)
  clump: number; // metres across a clump of leaves
  holes: number; // 0..1: how much of the crown is holes between clumps
  bareLimb: number; // share of a limb's length, from its base, that carries no shoots
  arch: number; // how much a limb turns outward per metre as it goes
};

export const FORMS: Record<"tall" | "mid" | "low", Omit<BeechForm, "seed">> = {
  tall: { height: 16, bole: 0.6, fork: 0.25, trunkLean: 0.05, limbs: 7, limbUp: [0.3, 0.7], crown: 6, flat: 0.35, orders: 4, leaves: 18000, spray: [0.14, 0.24], tipR: 0.0035, shell: 4, trunkR: 0.3, clump: 1.1, holes: 0.3, bareLimb: 0.45, arch: 0.12 },
  mid: { height: 13, bole: 0.3, fork: 0.35, trunkLean: 0.08, limbs: 7, limbUp: [0.45, 1.0], crown: 5.5, flat: 0.6, orders: 4, leaves: 9000, spray: [0.13, 0.22], tipR: 0.0035, shell: 3, trunkR: 0.22, clump: 0.9, holes: 0.35, bareLimb: 0.35, arch: 0.15 },
  low: { height: 12, bole: 0.08, fork: 0.5, trunkLean: 0.1, limbs: 8, limbUp: [0.6, 1.25], crown: 5.5, flat: 0.8, orders: 3, leaves: 5000, spray: [0.13, 0.22], tipR: 0.0035, shell: 3, trunkR: 0.11, clump: 0.8, holes: 0.35, bareLimb: 0.25, arch: 0.18 },
};

type Branch = { order: number; pts: V3[]; dirs: V3[]; r: number[]; kids: { at: number; b: Branch }[]; leafy: boolean; gen?: number };

// Botaniq's card on its atlas: the spray's stem end S, the hub H where the leaves meet, and the leaf tips L, T, R
// (u, v); laid with the stem at the origin, v along the spray, u across
const UV = { S: [0.514, 0.018], H: [0.504, 0.356], L: [0.05, 0.413], T: [0.347, 0.972], R: [1.006, 0.719] } as const;
const FAN = ["S", "R", "T", "L"] as const; // round the hub

export function growBeech(form: BeechForm) {
  let s = form.seed | 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (a: number, b: number) => a + (b - a) * rnd();
  const H = form.height,
    base = H * form.bole;
  // the crown: a vase, from the bole's top (narrow, where the limbs leave the trunk) widening to 70% of the way up,
  // then rounding over a flattish top
  const cz0 = base,
    cz1 = H;
  const crownR = (z: number) => {
    const t = (z - cz0) / (cz1 - cz0);
    if (t < -0.05 || t > 1.02) return 0;
    const w = t < 0.7 ? 0.3 + 0.7 * Math.sin((Math.PI / 2) * Math.max(0, t / 0.7)) : Math.sqrt(Math.max(0, 1 - ((t - 0.7) / 0.32) ** 2));
    return form.crown * w + 0.4;
  };
  const inside = (p: V3, slack = 1) => Math.hypot(p[0], p[1]) <= crownR(p[2]) * slack;
  // leaves keep to the crown's outer shell (`form.shell` metres deep, out to the side or up to the top): inside it
  // is shaded, bare branches; a few stay in it
  // and come in clumps, with holes the sky shows through: a smooth noise over the crown (cells `form.clump` metres),
  // a spray kept where it is over `form.holes`
  const cellH = (x: number, y: number, z: number) => ((Math.imul(x * 73856093 ^ y * 19349663 ^ z * 83492791 ^ form.seed * 2654435761, 0x9e3779b1) >>> 0) / 4294967296);
  const noise = (p: V3) => {
    const q = p.map((v) => v / form.clump) as V3;
    const f = q.map(Math.floor),
      t = q.map((v, i) => {
        const u = v - f[i];
        return u * u * (3 - 2 * u);
      });
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const dx = c & 1,
        dy = (c >> 1) & 1,
        dz = c >> 2;
      sum += cellH(f[0] + dx, f[1] + dy, f[2] + dz) * (dx ? t[0] : 1 - t[0]) * (dy ? t[1] : 1 - t[1]) * (dz ? t[2] : 1 - t[2]);
    }
    return sum;
  };
  // (no outer shell: the crown is the limbs' own clouds of leaves, at their ends, which leave the limbs bare and
  // the sky between them; the noise breaks each cloud into clumps)
  const inShell = (p: V3) => noise(p) > form.holes;

  // ---- the trunk: up through the crown to the top, wandering a little
  const trunk: Branch = { order: 0, pts: [[0, 0, 0]], dirs: [], r: [], kids: [], leafy: false };
  {
    let d: V3 = norm([range(-1, 1) * form.trunkLean, range(-1, 1) * form.trunkLean, 1]);
    let p: V3 = [0, 0, 0];
    const step = 0.5;
    const fork = cz0 + (cz1 - cz0) * form.fork;
    for (let z = 0; z < fork; z += step) {
      d = norm(add(d, [range(-1, 1) * form.trunkLean * 0.3, range(-1, 1) * form.trunkLean * 0.3, 0.06]));
      p = add(p, mul(d, step));
      trunk.pts.push(p);
    }
    trunk.leafy = true;
  }
  const dirsOf = (b: Branch) => {
    b.dirs = b.pts.map((_, i) => norm(sub(b.pts[Math.min(i + 1, b.pts.length - 1)], b.pts[Math.max(i - 1, 0)])));
  };
  dirsOf(trunk);

  // ---- a shoot: from `p` along `d` for `len`, bending as its order bends, stopping at the crown's edge
  const grow = (order: number, p0: V3, d0: V3, len: number): Branch => {
    const b: Branch = { order, pts: [p0], dirs: [], r: [], kids: [], leafy: false };
    const seg = order >= 2 ? Math.max(0.14, Math.min(0.5, len / 5)) : Math.max(0.08, Math.min(0.5, len / 7));
    let d = d0,
      p = p0;
    const lift = order === 1 ? 0.02 : 0.04; // shoots level out
    const wander = order === 1 ? 0.04 : 0.25;
    // a limb arches: out from the trunk as it goes (the crown's weight and the light at its edge), and sways slowly
    // from side to side
    const ph = range(0, 6.28),
      wav = range(0.6, 1.1);
    for (let l = 0; l < len; l += seg) {
      // level out (plates), rise a little towards the light, wander
      const level = order >= 2 ? form.flat * 0.35 * seg : 0;
      let bend: V3 = [0, 0, 0];
      if (order === 1) {
        const out = norm([p[0] - p0[0] + d0[0] * 0.3, p[1] - p0[1] + d0[1] * 0.3, 0]);
        const side = norm(cross(d, [0, 0, 1]));
        bend = add(mul(out, form.arch * seg * (l / len)), mul(side, 0.25 * seg * Math.sin(ph + l * wav)));
      }
      d = norm(add(add(d, bend), [range(-1, 1) * wander * seg, range(-1, 1) * wander * seg, lift * seg - d[2] * level]));
      const q = add(p, mul(d, seg));
      if (order >= 2 && !inside(q, 1.1) && l > len * 0.3) break;
      if (order === 1 && !inside(q, 1.25) && l > len * 0.5) break;
      p = q;
      b.pts.push(p);
    }
    dirsOf(b);
    return b;
  };
  // children of `b`: alternating sides, from `from` of its length to near its end
  const ORDER_LEN = [0, 1, 0.55, 0.5, 0.45, 0.4];
  const SPACE = [0, 0.55, 0.45, 0.28, 0.17, 0.11]; // metres between side shoots, by the child's order
  const branchOut = (b: Branch) => {
    // a limb forks first: one or two rising limbs of its own from its middle (twice down), then its side shoots
    if (b.order === 1 && (b.gen ?? 0) < 1 && b.pts.length > 4) {
      const n0 = b.pts.length;
      const nf = rnd() < 0.3 ? 1 : 2;
      for (let f = 0; f < nf; f++) {
        const i = Math.floor(n0 * range(0.3, 0.6));
        const d = b.dirs[i];
        const cd = norm(turn(turn(d, perp(d), range(0.3, 0.55)), d, range(0, Math.PI * 2)));
        const k = grow(1, b.pts[i], cd, Math.min(8, (n0 - i) * 0.5 * range(0.9, 1.3)));
        if (k.pts.length < 3) continue;
        k.gen = (b.gen ?? 0) + 1;
        b.kids.push({ at: i, b: k });
        branchOut(k);
      }
    }
    const order = b.order + 1;
    if (order > form.orders + 1) {
      b.leafy = true;
      return;
    }
    const n = b.pts.length;
    if (n < 3) {
      b.leafy = true;
      return;
    }
    // length along
    const cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(...sub(b.pts[i], b.pts[i - 1])));
    const L = cum[n - 1];
    let side = rnd() < 0.5 ? 1 : -1;
    // (a limb's inner part stays bare: its shoots, and so its leaves, are on its outer part)
    const from = b.order === 1 ? form.bareLimb : 0.12;
    for (let at = L * from + SPACE[order] * rnd(); at < L * 0.95; at += SPACE[order] * range(0.7, 1.3)) {
      let i = 1;
      while (i < n - 1 && cum[i] < at) i++;
      const p = b.pts[i],
        d = b.dirs[i];
      // the side, in the level (a beech's shoots spread in plates): across the parent, alternating
      const across = perp(d);
      const ang = range(0.7, 1.05); // 40-60 degrees from the parent
      side = -side;
      let cd = norm(add(mul(d, Math.cos(ang)), mul(across, side * Math.sin(ang))));
      cd = norm([cd[0], cd[1], cd[2] * (1 - form.flat * 0.6) + range(-0.1, 0.15)]);
      const left = L - at;
      const len = Math.min(left * ORDER_LEN[order] * range(0.75, 1.15) + 0.15, 4);
      if (len < 0.12) continue;
      const k = grow(order, p, cd, len);
      if (k.pts.length < 2) continue;
      b.kids.push({ at: i, b: k });
      branchOut(k);
    }
    b.leafy = order >= form.orders || b.leafy;
  };
  // the limbs: from the trunk's top fork and the bole's top below it, in a spiral, the upper ones steeper, each long
  // enough to reach the crown's edge or top
  const nL = form.limbs;
  const top = trunk.pts.length - 1;
  for (let k = 0; k < nL; k++) {
    const t = k / Math.max(nL - 1, 1); // 0 the lowest, 1 at the fork
    const atTop = k >= nL - 3; // the last three are the trunk's own fork
    const i = atTop ? top : Math.max(1, Math.round(top * (1 - (1 - t) * 0.35)));
    const a = k * 2.39996 + range(-0.3, 0.3);
    const up = (form.limbUp[1] + (form.limbUp[0] - form.limbUp[1]) * t) * range(0.85, 1.15);
    const d: V3 = norm([Math.cos(a) * Math.sin(up), Math.sin(a) * Math.sin(up), Math.cos(up)]);
    const p = trunk.pts[i];
    const len = Math.min((cz1 - p[2]) / Math.max(Math.cos(up), 0.35), (form.crown * 1.1) / Math.max(Math.sin(up), 0.25)) * range(0.85, 1.05);
    const limb = grow(1, p, d, len);
    limb.gen = 0;
    trunk.kids.push({ at: i, b: limb });
    branchOut(limb);
  }

  // ---- thickness: the pipe model, from the tips in
  const P = 2.4;
  const thick = (b: Branch): number => {
    const n = b.pts.length;
    const add_ = new Float64Array(n);
    for (const k of b.kids) add_[k.at] += Math.pow(thick(k.b), P);
    b.r = new Array(n);
    let acc = Math.pow(form.tipR, P);
    for (let i = n - 1; i >= 0; i--) {
      acc += add_[i];
      b.r[i] = Math.pow(acc, 1 / P);
    }
    return b.r[0];
  };
  thick(trunk);
  // to the trunk's own thickness: the thick parts scaled up to it, twigs left as they are; a little flare at the foot
  {
    const r0 = trunk.r[0],
      k = form.trunkR / r0;
    const scale = (b: Branch) => {
      b.r = b.r.map((r) => r * (1 + (k - 1) * Math.sqrt(r / r0)));
      for (const c of b.kids) scale(c.b);
    };
    scale(trunk);
    trunk.r = trunk.r.map((r, i) => r * (1 + 0.45 * Math.exp(-trunk.pts[i][2] / 0.6)));
  }

  // ---- the mesh
  const pos: number[] = [],
    nrm: number[] = [],
    uvs: number[] = [],
    leafIdx: number[] = [],
    barkIdx: number[] = [],
    barkR: number[] = []; // per bark triangle: the twig's radius there
  const cards: number[] = []; // per leaf vertex: hub xyz, 0 (keep filled later)
  const cardOf: number[] = []; // vertex -> card index, -1 bark
  let nCards = 0;
  const THIN = form.thin ?? 0.012; // twigs thinner than this (radius) the farthest copies leave out
  const tube = (b: Branch) => {
    const n = b.pts.length;
    // (the finest leafy twigs are left to the sprays, whose picture has its own stem)
    if (n < 2 || (b.leafy && b.order >= form.orders && b.r[0] < 0.007)) return;
    const sides = b.r[0] > 0.12 ? 10 : b.r[0] > 0.04 ? 7 : b.r[0] > 0.012 ? 5 : 3;
    const vrep = 4 * 2 * Math.PI * Math.max(b.r[0], 0.02); // the bark texture is four times as long as round
    let ax = perp(b.dirs[0]);
    let s0 = 0;
    const first = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const d = b.dirs[i];
      ax = norm(sub(ax, mul(d, dot(ax, d)))); // carried along (no twist)
      const by = cross(d, ax);
      if (i > 0) s0 += Math.hypot(...sub(b.pts[i], b.pts[i - 1]));
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const nn = add(mul(ax, Math.cos(a)), mul(by, Math.sin(a)));
        const p = add(b.pts[i], mul(nn, b.r[i]));
        pos.push(...p);
        nrm.push(...nn);
        uvs.push(j / sides, s0 / vrep);
        cardOf.push(-1);
        // (a thin twig's "hub" is its own middle: the lighter copies draw it in to that, gone by the time they leave
        // it out; thicker bark is its own hub and stays)
        const hubAt = b.r[i] < THIN ? b.pts[i] : p;
        cards.push(hubAt[0], hubAt[1], hubAt[2], -101);
      }
    }
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < sides; j++) {
        const a = first + i * (sides + 1) + j,
          c = a + sides + 1;
        barkIdx.push(a, c, a + 1, a + 1, c, c + 1);
        barkR.push(b.r[i], b.r[i]);
      }
  };
  const spray = (at: V3, d: V3, sideV: V3, size: number) => {
    // its plane: along the spray, across it level-ish, tilted at random; the hub a little up out of the plane
    const along = d;
    let across = norm(sub(sideV, mul(along, dot(sideV, along))));
    across = turn(across, along, range(-0.5, 0.5));
    let up = norm(cross(along, across));
    if (up[2] < 0) up = mul(up, -1);
    const fold = size * range(0.06, 0.16);
    const place = (k: keyof typeof UV) => {
      const [u, v] = UV[k];
      const p = add(add(at, mul(along, (v - UV.S[1]) * size)), mul(across, (u - UV.S[0]) * size));
      return k === "H" ? add(p, mul(up, fold)) : p;
    };
    const hub = place("H");
    const vi = pos.length / 3;
    for (const k of ["H", ...FAN] as const) {
      const p = place(k);
      pos.push(...p);
      nrm.push(...up);
      uvs.push(UV[k][0], UV[k][1]);
      cardOf.push(nCards);
      cards.push(hub[0], hub[1], hub[2], 0);
    }
    for (let f = 0; f < 4; f++) leafIdx.push(vi, vi + 1 + f, vi + 1 + ((f + 1) % 4));
    nCards++;
  };
  const lengthOf = (b: Branch) => {
    let L = 0;
    for (let i = 1; i < b.pts.length; i++) L += Math.hypot(...sub(b.pts[i], b.pts[i - 1]));
    return L;
  };
  // the outer part of each leafy shoot; the trunk's only near its top
  const leafyFrom = (b: Branch, L: number) => (b.order === 0 ? L - 1.2 : L * (b.order <= 2 ? 0.55 : 0.2));
  let leafyLength = 0,
    tips = 0;
  const measure = (b: Branch) => {
    if (b.leafy) {
      const L = lengthOf(b);
      if (L >= 0.05) {
        // (the share of its leafy part in the shell, by its points)
        const n = b.pts.length;
        let inS = 0;
        for (const p of b.pts) if (inShell(p)) inS++;
        leafyLength += (L - Math.max(0, leafyFrom(b, L))) * (inS / n);
        if (inShell(b.pts[n - 1])) tips++;
      }
    }
    for (const k of b.kids) measure(k.b);
  };
  measure(trunk);
  const step = leafyLength / Math.max(form.leaves - tips, 1);
  const leaves = (b: Branch) => {
    if (!b.leafy) return;
    const n = b.pts.length;
    const cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(...sub(b.pts[i], b.pts[i - 1])));
    const L = cum[n - 1];
    if (L < 0.05) return;
    let side = 1;
    const from = leafyFrom(b, L);
    for (let at = Math.max(0, from) + step * rnd(); at < L; at += step * range(0.7, 1.3)) {
      let i = 1;
      while (i < n - 1 && cum[i] < at) i++;
      const f = (at - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-6);
      const p = add(b.pts[i - 1], mul(sub(b.pts[i], b.pts[i - 1]), Math.min(1, f)));
      const d = b.dirs[i];
      side = -side;
      if (!inShell(p)) continue;
      const across = perp(d);
      const ang = range(0.6, 1.2);
      let sd = norm(add(mul(d, Math.cos(ang)), mul(across, side * Math.sin(ang))));
      sd = norm([sd[0], sd[1], sd[2] * 0.4 + range(-0.15, 0.2)]);
      spray(p, sd, mul(across, side), range(form.spray[0], form.spray[1]));
    }
    // and a spray at its very tip
    if (inShell(b.pts[n - 1])) spray(b.pts[n - 1], b.dirs[n - 1], perp(b.dirs[n - 1]), range(form.spray[0], form.spray[1]));
  };
  // (which branch each vertex is of, and each branch's parent, base and order: so a limb can be turned whole, with
  // what grows from it, as canopy.html does to the low limbs the bird flies through)
  const vBranch: number[] = [];
  const branches: { parent: number; base: V3; order: number }[] = [];
  const walk = (b: Branch, parent: number) => {
    const id = branches.length;
    branches.push({ parent, base: b.pts[0], order: b.order });
    const v0 = pos.length / 3;
    tube(b);
    leaves(b);
    for (let v = v0; v < pos.length / 3; v++) vBranch[v] = id;
    for (const k of b.kids) walk(k.b, id);
  };
  walk(trunk, -1);

  // ---- as forest.ts wants it
  const nV = pos.length / 3;
  const P32 = new Float32Array(pos),
    N32 = new Float32Array(nrm),
    U32 = new Float32Array(uvs);
  const card = new Float32Array(cards);
  // the lighter copy keeps 40% of the cards, by a hash of the card's number
  const keep = new Uint8Array(nCards);
  for (let c = 0; c < nCards; c++) keep[c] = (Math.imul(c ^ 0x9e3779b9, 0x85ebca6b) >>> 0) / 4294967296 < 0.4 ? 1 : 0;
  for (let v = 0; v < nV; v++) if (cardOf[v] >= 0) card[v * 4 + 3] = keep[cardOf[v]];
  const index = new Uint32Array(leafIdx.length + barkIdx.length);
  index.set(leafIdx, 0);
  index.set(barkIdx, leafIdx.length);
  const farLeaf: number[] = [];
  // (as two triangles across its four corners, not four about its hub: the same picture, as its uvs go with its
  // place, but for the hub's small fold, which is not seen 25 m off)
  for (let c = 0; c < nCards; c++)
    if (keep[c]) {
      const h = leafIdx[c * 12];
      farLeaf.push(h + 1, h + 2, h + 3, h + 1, h + 3, h + 4);
    }
  // the lighter copy (drawn once the morph to it is done) without the thin twigs either, by then drawn in to
  // nothing (at 25 m a twig of 1.2 cm is about a pixel across; two thirds of the bark's triangles are thinner)
  const farBark: number[] = [];
  for (let i = 0; i < barkR.length; i++) if (barkR[i] >= THIN) farBark.push(barkIdx[i * 3], barkIdx[i * 3 + 1], barkIdx[i * 3 + 2]);
  const near = { leaf: new Uint32Array(leafIdx), bark: new Uint32Array(barkIdx) },
    far = { leaf: new Uint32Array(farLeaf), bark: new Uint32Array(farBark) };
  // the trunk's line, every half metre (for the crown's dome cut, which grown trees do not need)
  const axis: number[] = [];
  for (let k = 0; k < 40; k++) {
    const z = k * 0.5;
    let i = 0;
    while (i < trunk.pts.length - 1 && trunk.pts[i][2] < z) i++;
    axis.push(trunk.pts[i][0], trunk.pts[i][1]);
  }
  let hi = 0;
  for (let v = 0; v < nV; v++) hi = Math.max(hi, P32[v * 3 + 2]);
  return {
    pos: P32,
    nrm: N32,
    uvs: U32,
    card,
    index,
    ranges: { leaf: [0, leafIdx.length], bark: [leafIdx.length, barkIdx.length] } as Record<"leaf" | "bark", [number, number]>,
    foot: [0, 0],
    axis,
    sets: [near, far, near, far],
    barkR: new Float32Array(barkR),
    vBranch: new Int32Array(vBranch),
    branches,
    stats: { vertices: nV, cards: nCards, barkTris: barkIdx.length / 3, height: hi, trunkR: trunk.r[0] },
  };
}
