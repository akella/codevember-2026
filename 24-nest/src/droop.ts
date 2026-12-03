// Limbs that droop out of the bird's way (canopy.html). The bird keeps one path through the wood, a loop long; where
// a tree's limb lies across it, it flew through that limb's leaves. Such a tree gets a copy of its own in which each
// limb in the way sags, whole, with all that grows from it, the least that clears the bird (a low beech limb hangs
// so): lowered by k·r² out from its base, so it keeps its reach over the way and still crosses in front of the bird,
// under it now, bending smoothly from nothing at its base; every other tree is left as it is.
import type { Stand } from "./forest.ts";

type V3 = [number, number, number];
type Tree = {
  pos: Float32Array;
  nrm: Float32Array;
  card: Float32Array;
  foot: number[];
  vBranch?: Int32Array;
  branches?: { parent: number; base: V3; order: number }[];
  [k: string]: unknown;
};

/** the bird's box at a moment: its middle, and how far it reaches to each side (x), along (y) and up and down (z) */
export type BirdBox = (t: number) => { x: number; y: number; z: number };

export function droopForBird(o: {
  trees: Tree[];
  stands: Stand[];
  P: number; // the stretch the wood repeats over
  loop: number; // seconds
  bird: BirdBox;
  reach: { x: number; y: number; zDown: number; zUp: number }; // the bird's half extents about its middle
  margin?: number;
  baseClear?: number; // how far a sagging branch's base must be from the bird (else its parent sags instead)
  onNewKind: (k: number, from: number) => void; // (a copy of tree `from` was added as kind `k`)
}) {
  const margin = o.margin ?? 0.3;
  const T = Array.from({ length: Math.round(o.loop / 0.05) }, (_, i) => o.bird(i * 0.05));
  const xs = T.map((b) => b.x),
    zs = T.map((b) => b.z);
  const x0 = Math.min(...xs) - o.reach.x - margin,
    x1 = Math.max(...xs) + o.reach.x + margin;
  const z0 = Math.min(...zs) - o.reach.zDown - margin,
    z1 = Math.max(...zs) + o.reach.zUp + margin;
  const wrap = (d: number) => d - o.P * Math.round(d / o.P);
  /** a place in the bird's way at some moment */
  const inWay = (x: number, y: number, z: number, grow = 0) => {
    if (x < x0 - grow || x > x1 + grow || z < z0 - grow || z > z1 + grow) return false;
    for (const b of T)
      if (Math.abs(x - b.x) < o.reach.x + margin + grow && Math.abs(z - b.z) < (z < b.z ? o.reach.zDown : o.reach.zUp) + margin + grow && Math.abs(wrap(y - b.y)) < o.reach.y + margin + grow) return true;
    return false;
  };
  const report: { stand: Stand; limbs: { branch: number; sag: number }[] }[] = [];
  for (const s of o.stands) {
    const tree = o.trees[s.kind];
    if (!tree.vBranch || !tree.branches) continue;
    if (Math.abs(s.x - (x0 + x1) / 2) > (x1 - x0) / 2 + 16 * s.scale) continue;
    const c = Math.cos(s.turn),
      si = Math.sin(s.turn);
    const toWorld = (p: V3): V3 => {
      const lx = p[0] - tree.foot[0],
        ly = p[1] - tree.foot[1];
      return [s.x + s.scale * (c * lx - si * ly), s.y + s.scale * (si * lx + c * ly), s.scale * p[2]];
    };
    const B = tree.branches,
      vb = tree.vBranch;
    const nv = tree.pos.length / 3;
    // a working copy, turned as we go
    const pos = tree.pos.slice(),
      nrm = tree.nrm.slice(),
      card = tree.card.slice();
    const at = (v: number): V3 => {
      // (a leaf by its card's hub: the card goes whole)
      const leaf = card[v * 4 + 3] > -0.5;
      return leaf ? [card[v * 4], card[v * 4 + 1], card[v * 4 + 2]] : [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    };
    const offending = () => {
      const hit = new Set<number>();
      for (let v = 0; v < nv; v++) {
        const w = toWorld(at(v));
        if (inWay(w[0], w[1], w[2])) hit.add(vb[v]);
      }
      return hit;
    };
    // what grows from each branch (its own and its descendants' vertices)
    const kids = B.map(() => [] as number[]);
    B.forEach((b, i) => b.parent >= 0 && kids[b.parent].push(i));
    const own = B.map(() => [] as number[]);
    for (let v = 0; v < nv; v++) if (vb[v] >= 0) own[vb[v]].push(v);
    const under = (id: number): number[] => {
      const out: number[] = [];
      const stack = [id];
      while (stack.length) {
        const b = stack.pop()!;
        for (const v of own[b]) out.push(v);
        stack.push(...kids[b]);
      }
      return out;
    };
    const limbs: { branch: number; sag: number }[] = [];
    for (let pass = 0; pass < 4; pass++) {
      const hit = offending();
      if (!hit.size) break;
      // each branch in the way, up to the first of its ancestors whose base is clear of the bird (a sag from a base
      // in its way would not clear it): the smallest that does, so the rest of the limb stays as it grew (and
      // whatever passed between the eye and the bird still does), never the trunk
      const roots = new Set<number>();
      for (const id of hit) {
        let b = id;
        while (B[b].parent > 0 && inWay(...toWorld(B[b].base), o.baseClear ?? 0)) b = B[b].parent;
        if (B[b].parent < 0) continue;
        roots.add(b);
      }
      // (only the outermost: a root under another is turned with it)
      for (const r of [...roots]) {
        let p = B[r].parent;
        while (p >= 0) {
          if (roots.has(p)) {
            roots.delete(r);
            break;
          }
          p = B[p].parent;
        }
      }
      for (const r of roots) {
        const vs = under(r);
        const base = B[r].base;
        // it sags: each place lowered by k·r², r how far out from the limb's base it is, so it keeps its reach over
        // the way (and still passes between the eye and the bird, now under it) and bends smoothly from nothing at
        // its base; a leaf by its card's hub, so the card goes whole
        const rOf = (p: V3) => Math.hypot(p[0] - base[0], p[1] - base[1]);
        let rMax = 0;
        for (const v of vs) rMax = Math.max(rMax, rOf(at(v)));
        if (rMax < 0.3) continue;
        const sagged = (p: V3, k: number): V3 => [p[0], p[1], p[2] - k * rOf(p) ** 2];
        const clearAt = (k: number) => vs.every((v) => !inWay(...toWorld(sagged(at(v), k))));
        // (the least that clears: up to 4 own metres at its farthest, in 2.5 cm steps there)
        let k = 0;
        for (let drop = 0.025; drop <= 4; drop += 0.025)
          if (clearAt(drop / rMax ** 2)) {
            k = (drop + 0.1) / rMax ** 2; // (and 10 cm more, so it is not grazed)
            break;
          }
        if (!k) continue;
        for (const v of vs) {
          const leaf = card[v * 4 + 3] > -0.5;
          const hub: V3 = [card[v * 4], card[v * 4 + 1], card[v * 4 + 2]];
          const dz = k * rOf(leaf ? hub : [pos[v * 3], pos[v * 3 + 1], 0]) ** 2;
          pos[v * 3 + 2] -= dz;
          card[v * 4 + 2] -= leaf ? dz : k * rOf(hub) ** 2;
          // (its slope tilts the bark's normals a little: dz/dr = 2kr, about the horizontal across)
          if (!leaf) {
            const dx = pos[v * 3] - base[0],
              dy = pos[v * 3 + 1] - base[1];
            const n: V3 = [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]];
            const g = 2 * k; // (gradient of the drop: 2k·(dx, dy))
            const m: V3 = [n[0] + n[2] * g * dx, n[1] + n[2] * g * dy, n[2]];
            const l = Math.hypot(...m) || 1;
            nrm.set([m[0] / l, m[1] / l, m[2] / l], v * 3);
          }
        }
        limbs.push({ branch: r, sag: +(k * rMax * rMax * s.scale).toFixed(2) });
      }
    }
    if (!limbs.length) continue;
    const k = o.trees.length;
    o.trees.push({ ...tree, pos, nrm, card });
    o.onNewKind(k, s.kind);
    s.kind = k;
    report.push({ stand: s, limbs });
  }
  return report;
}
