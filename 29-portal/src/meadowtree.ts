// A tree as a painter of backgrounds would put it down (meadow.html): a stout trunk forking into limbs, and a crown
// of rounded clumps, each clump a few hundred dabs of leaf that turn to face the eye. Every dab is one flat tone,
// chosen here from where it sits: how it faces the sun, whether another clump stands between it and the sun, how
// deep in the crown it is. Limbs are grown to the clumps (the nearest clump first, each from the nearest wood), and
// are as thick as what they carry.
import { BufferAttribute, BufferGeometry } from "three/webgpu";

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const had = (a: V3, b: V3): V3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const over = (a: V3, b: V3): V3 => [a[0] / b[0], a[1] / b[1], a[2] / b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type TreeForm = {
  seed: number;
  at: V3; // the foot, on the ground
  fork: number; // how high the trunk forks
  trunkR: number;
  lean: V3; // where the trunk's top is off the foot (x, z used)
  crownAt: number; // the crown's middle, above the foot
  crown: V3; // its radii
  clumps: number;
  clumpR: [number, number]; // a clump's radius at the crown's top and at its skirt
  squash: number; // a clump's height over its width
  dab: [number, number]; // a dab's radius
  density: number; // dabs to a square metre of clump
};
export type Clump = { c: V3; r: V3; part: number };

export function growTree(f: TreeForm, sun: V3) {
  let s = f.seed | 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const centre: V3 = [f.at[0], f.at[1] + f.crownAt, f.at[2]];

  // ---- the clumps: spread evenly over the crown's upper shell (each new one the furthest from those there)
  const clumps: Clump[] = [];
  {
    const cands: V3[] = [];
    for (let i = 0; i < 900; i++) {
      const y = -0.14 + 1.14 * rnd(),
        phi = rnd() * Math.PI * 2,
        q = Math.sqrt(1 - y * y);
      cands.push([q * Math.cos(phi), y, q * Math.sin(phi)]);
    }
    const place = (d: V3) => {
      const t = (d[1] + 0.14) / 1.14;
      const r = (f.clumpR[1] + (f.clumpR[0] - f.clumpR[1]) * Math.pow(t, 0.8)) * (0.85 + 0.3 * rnd());
      // (some stand out of the crown and some sit back in it, so its outline is lobed)
      const out = 0.86 + 0.26 * rnd();
      const reach: V3 = [Math.max(f.crown[0] * out - r * 0.9, 0.3), Math.max(f.crown[1] * out - r * f.squash * 0.9, 0.3), Math.max(f.crown[2] * out - r * 0.9, 0.3)];
      return { c: add(centre, had(d, reach)), r: [r, r * f.squash, r] as V3 };
    };
    const picked: V3[] = [[0.15, 0.97, 0.1]];
    while (picked.length < f.clumps) {
      let best = cands[0],
        far = -1;
      for (const c of cands) {
        let near = 1e9;
        for (const p of picked) near = Math.min(near, len(had(sub(c, p), f.crown)));
        if (near > far) {
          far = near;
          best = c;
        }
      }
      picked.push(best);
    }
    picked.forEach((d, i) => clumps.push({ ...place(d), part: 0.12 + 0.1 * (i % 8) }));
    // and two in the middle, so that the sky does not show through the crown
    for (const o of [
      [0.8, 0.5, -0.6],
      [-0.9, 0.2, 0.7],
    ] as V3[]) {
      const r = f.clumpR[1] * 1.05;
      clumps.push({ c: add(centre, o), r: [r, r * f.squash, r], part: 0.12 + 0.1 * (clumps.length % 8) });
    }
  }

  // ---- the wood: nodes, each with the one it grew from
  type Node = { p: V3; parent: number; dir: V3; tips: number; r: number; trunk: boolean };
  const nodes: Node[] = [];
  const top: V3 = [f.at[0] + f.lean[0], f.at[1] + f.fork, f.at[2] + f.lean[2]];
  {
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // (it leaves the ground upright and leans as it goes)
      const p: V3 = [f.at[0] + f.lean[0] * t * t, f.at[1] - 0.3 + (f.fork + 0.3) * t, f.at[2] + f.lean[2] * t * t];
      nodes.push({ p, parent: i - 1, dir: [0, 1, 0], tips: 0, r: 0, trunk: true });
    }
    for (let i = 1; i <= n; i++) nodes[i].dir = norm(sub(nodes[i].p, nodes[i - 1].p));
  }
  const firstLimb = nodes.length;
  const order = clumps.map((_, i) => i).sort((a, b) => len(sub(clumps[a].c, top)) - len(sub(clumps[b].c, top)));
  for (const ci of order) {
    const C = clumps[ci].c;
    // from the nearest wood that is not above it (never from the trunk below its top)
    let from = firstLimb - 1,
      best = 1e9;
    for (let i = firstLimb - 1; i < nodes.length; i++) {
      const to = sub(C, nodes[i].p);
      const d = len(to) + (to[1] < 0 ? 4 : 0) + (dot(norm(to), nodes[i].dir) < -0.1 ? 3 : 0);
      if (d < best) {
        best = d;
        from = i;
      }
    }
    const P = nodes[from].p,
      L = len(sub(C, P));
    if (L < 0.5) {
      nodes[from].tips += 0;
      continue;
    }
    // a bow: it leaves outward, towards its clump, and turns up into the clump's middle
    const flatTo = norm([C[0] - P[0], 0, C[2] - P[2]]);
    const lead = norm(add(add(mul(nodes[from].dir, 0.3), [0, 0.3, 0]), mul(flatTo, 0.6)));
    const K = add(P, mul(lead, L * 0.45));
    const steps = Math.max(2, Math.round(L / 0.9));
    let prev = from;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const p = add(add(mul(P, (1 - t) * (1 - t)), mul(K, 2 * t * (1 - t))), mul(C, t * t));
      nodes.push({ p, parent: prev, dir: norm(sub(p, nodes[prev].p)), tips: 0, r: 0, trunk: false });
      prev = nodes.length - 1;
    }
    // what it carries, all the way down
    for (let i = prev; i >= 0; i = nodes[i].parent) nodes[i].tips++;
  }
  for (const n of nodes) n.r = 0.07 * Math.pow(Math.max(1, n.tips), 0.6);
  // the trunk: no thinner than asked, and it spreads into the ground
  for (let i = 0; i < firstLimb; i++) {
    const h = nodes[i].p[1] - f.at[1];
    nodes[i].r = Math.max(nodes[i].r, f.trunkR * (1 - 0.18 * (h / f.fork))) * (1 + 0.9 * Math.exp(-Math.max(h, 0) / 0.45));
  }

  // is the sun hidden from p by a clump (not `own`)? 0..1
  const hidden = (p: V3, own: number) => {
    let sh = 0;
    for (let j = 0; j < clumps.length; j++) {
      if (j === own) continue;
      const q = over(sub(p, clumps[j].c), clumps[j].r),
        d = over(sun, clumps[j].r);
      const t = -dot(q, d) / dot(d, d);
      if (t <= 0) continue;
      sh = Math.max(sh, 1 - smooth(0.55, 1.0, len(add(q, mul(d, t)))));
    }
    return sh;
  };

  // the trunk closes over its fork in a short cone (the limbs leave from inside it)
  nodes.push({ p: add(top, mul(nodes[firstLimb - 1].dir, 0.7)), parent: firstLimb - 1, dir: nodes[firstLimb - 1].dir, tips: 0, r: 0.1, trunk: true });

  // ---- wood as tapering tubes
  const wood = new BufferGeometry();
  {
    const SIDES = 8;
    const pos: number[] = [],
      nrm: number[] = [],
      shade: number[] = [],
      idx: number[] = [];
    for (let i = 1; i < nodes.length; i++) {
      const b = nodes[i],
        a = nodes[b.parent];
      const d = norm(sub(b.p, a.p));
      const u = norm(Math.abs(d[1]) < 0.95 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0])),
        v = cross(d, u);
      // (a child starts no thicker than its parent, and a little into it)
      const ra = Math.min(a.r, b.trunk ? a.r : b.r * 1.25),
        rb = b.r;
      const A = sub(a.p, mul(d, ra * 0.5));
      const base = pos.length / 3;
      const sa = hidden(a.p, -1),
        sb = hidden(b.p, -1);
      for (let k = 0; k < SIDES; k++) {
        const ang = (k / SIDES) * Math.PI * 2;
        const n = add(mul(u, Math.cos(ang)), mul(v, Math.sin(ang)));
        pos.push(...add(A, mul(n, ra)), ...add(b.p, mul(n, rb)));
        nrm.push(...n, ...n);
        shade.push(sa, sb);
      }
      for (let k = 0; k < SIDES; k++) {
        const k1 = (k + 1) % SIDES;
        idx.push(base + 2 * k, base + 2 * k1, base + 2 * k + 1, base + 2 * k1, base + 2 * k1 + 1, base + 2 * k + 1);
      }
    }
    wood.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    wood.setAttribute("normal", new BufferAttribute(new Float32Array(nrm), 3));
    wood.setAttribute("shade", new BufferAttribute(new Float32Array(shade), 1));
    wood.setIndex(idx);
  }

  // ---- a dark heart in every clump, so that nothing shows between the dabs
  const cores = new BufferGeometry();
  {
    const pos: number[] = [],
      part: number[] = [],
      idx: number[] = [];
    const U = 10,
      V = 7;
    for (const c of clumps) {
      const base = pos.length / 3;
      for (let j = 0; j <= V; j++)
        for (let i = 0; i <= U; i++) {
          const th = (j / V) * Math.PI,
            ph = (i / U) * Math.PI * 2;
          const d: V3 = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
          pos.push(...add(c.c, had(d, mul(c.r, 0.74))));
          part.push(c.part);
        }
      for (let j = 0; j < V; j++)
        for (let i = 0; i < U; i++) {
          const a = base + j * (U + 1) + i,
            b = a + U + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
    }
    cores.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    cores.setAttribute("part", new BufferAttribute(new Float32Array(part), 1));
    cores.setIndex(idx);
  }

  // ---- the dabs: each a rounded, slightly lobed oval about its middle, turned to the eye when drawn
  const RIM = 8;
  const leaves = new BufferGeometry();
  {
    const pos: number[] = [],
      corner: number[] = [],
      data: number[] = [],
      idx: number[] = [];
    clumps.forEach((c, ci) => {
      const area = 4 * Math.PI * c.r[0] * c.r[0] * (0.5 + 0.5 * f.squash);
      const n = Math.round(area * f.density);
      for (let k = 0; k < n; k++) {
        const y = 1 - 2 * rnd(),
          phi = rnd() * Math.PI * 2,
          q = Math.sqrt(1 - y * y);
        // (fewer underneath)
        if (y < -0.45 && rnd() > 0.35) continue;
        const d: V3 = [q * Math.cos(phi), y, q * Math.sin(phi)];
        const p = add(c.c, had(d, mul(c.r, 0.84 + 0.22 * rnd())));
        // one deep inside another clump is never seen
        let inside = 0,
          buried = false;
        for (let j = 0; j < clumps.length; j++) {
          if (j === ci) continue;
          const e = len(over(sub(p, clumps[j].c), clumps[j].r));
          if (e < 0.7) buried = true;
          if (e < 0.95) inside++;
        }
        if (buried) continue;
        const n1 = norm(over(d, c.r)),
          n2 = norm(over(sub(p, centre), f.crown));
        const lit = dot(norm(add(mul(n1, 0.65), mul(n2, 0.5))), sun);
        let tone = (0.5 + 0.5 * lit) * 0.8 + 0.12 + 0.08 * n1[1];
        tone -= 0.32 * hidden(p, ci);
        tone -= 0.08 * Math.min(inside, 2);
        tone += (rnd() - 0.5) * 0.13;
        // (underneath, the light off the grass: never all one dark)
        tone = Math.max(tone, 0.08 + 0.2 * rnd() * rnd());
        const size = f.dab[0] + (f.dab[1] - f.dab[0]) * rnd();
        const rand = rnd();
        const base = pos.length / 3;
        for (let v = 0; v <= RIM; v++) {
          pos.push(...p);
          if (v === 0) corner.push(0, 0);
          else {
            const a = ((v - 1) / RIM) * Math.PI * 2,
              rr = (v - 1) % 2 === 0 ? 1 : 0.8;
            corner.push(Math.cos(a) * rr, Math.sin(a) * rr * 0.74);
          }
          data.push(size, tone, rand, c.part);
        }
        for (let v = 0; v < RIM; v++) idx.push(base, base + 1 + v, base + 1 + ((v + 1) % RIM));
      }
    });
    leaves.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    leaves.setAttribute("corner", new BufferAttribute(new Float32Array(corner), 2));
    leaves.setAttribute("data", new BufferAttribute(new Float32Array(data), 4));
    leaves.setIndex(idx);
  }

  const bound = Math.max(f.crown[0], f.crown[1], f.crown[2]) + 0.6;
  return { wood, cores, leaves, clumps, centre, bound, trunk: { x: f.at[0] + f.lean[0] * 0.5, z: f.at[2] + f.lean[2] * 0.5, top: f.at[1] + f.fork + 1.5, r: f.trunkR * 1.05 }, dabs: leaves.index!.count / (3 * RIM) };
}
