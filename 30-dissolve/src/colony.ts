// Colony (colony.html): the tar takes the figure as veins take a leaf, from the foot up.
//
// Space colonization (Runions et al., the way leaf veins and trees are grown), on the figure's skin. The free skin is
// a scatter of points. Every free point pulls on the vein node nearest it, if that is within reach; a node that is
// pulled grows a new node a step on, the way the pulls add up to, put back on the skin by the figure's field; and free
// points a vein has come close to are taken, and pull no more. So the veins grow toward what is still bare, fork
// where the bare skin lies to both sides, keep an even distance from each other, and stop when nothing is left: a
// front that climbs from the puddle at the foot to the top of the head, in an order that is not random at all.
// All of it is worked out when the page starts, every node with the time the tip gets to it.
//
// Then the ends are joined: a vein's last node grows on into the nearest vein that is not its own stem, so the tree
// becomes a net of closed cells. Where two veins face each other across a hollow (the waist, the neck, a fold) a
// tendon is drawn tight between them through the air. A vein is as thick as what it feeds (the pipe model: its
// radius to a power is the sum of its children's), counted as they grow, so the stems at the foot swell while the tips
// climb. The film (human.ts) spreads from every vein to the next, and closes the cells.
//
// Being a function of time alone, it also runs backwards: taken, held, and drawn back down into the puddle.
import { smooth } from "./creature.ts";
import { alien } from "./alien.ts";
import { humanCast, humanDist, humanOnto, humanSnap, NEVER } from "./human.ts";
import type { Emit } from "./skin.ts";
import { ground } from "./terrain.ts";
import { PuddleCreature } from "./puddle.ts";
import { MH } from "./wrap.ts";

export const colony = {
  rate: 1, // how fast it all goes
  speed: 0.14, // the tips, m/s
  seeds: 7, // veins out of the puddle
  space: 0.034, // free skin nearer a vein than this is taken, m: the veins come to lie about twice this apart
  reach: 0.1, // how far off free skin pulls on a vein, m: nearer, and the veins wander and fork more
  step: 0.018, // between a vein's nodes, m
  thin: 0.0015, // a tip's radius, m
  pipe: 0.42, // a vein feeding n tips is this power of n thicker
  thick: 0.021, // and no thicker than this, m
  film: 7, // the film closes a cell in about this long, s
  joins: 1, // ends grown on into the next vein
  tendons: 70, // drawn tight across hollows
  // alive
  beat: 1.6, // its pulse, s
  pulse: 0.3, // how much a vein swells as a beat passes up it
  surge: 0.8, // the tips go on by beats: 0 evenly, 1 stopping dead between
  writhe: 1, // the veins shift on the skin
  feelers: 160, // hairs that stand off the veins and feel about
  loop: true, // taken, then drawn back down, and again
  hold: 5, // s it stays taken
  back: 2.2, // how much faster it goes back down
};

const START = 2.2; // s before the first vein leaves the puddle
const MAXN = 16384;

type Tendon = { a: number; b: number; t0: number; r: number; sag: number; ph: number };

export class ColonyCreature extends PuddleCreature {
  // the nodes: where (world, lifted off the skin by what it will be thick), its stem, when its tip gets there
  declare vn: number;
  declare vp: Float32Array;
  declare vpar: Int32Array;
  declare vborn: Float32Array;
  declare vid: Int32Array;
  declare vlen: Float32Array; // how far along its vein from the foot, m
  declare vcnt: Float32Array;
  declare vr: Float32Array;
  declare vjoin: Int32Array; // an end's node, grown on into this one (-1: none)
  declare vroot: Float32Array; // per seed: where it leaves the floor, world
  declare nseed: number;
  declare tendons: Tendon[];
  declare endT: number; // when it is all taken
  declare vmid: Float32Array; // a node's piece from its stem, where it must bend over the skin: up to 3 points between
  declare vmk: Uint8Array;
  declare vnw: Float32Array; // the skin's normal at a node, and the way across its vein there (world)
  declare vsw: Float32Array;
  declare vd: Float32Array; // how far a node is moved from where it lies, as last drawn
  declare feelers: { i: number; len: number; r: number; ph: number; t0: number }[];
  declare life: number; // a clock that only goes forward: what moves by itself
  declare tg: number; // the clock the growing goes by: the time, in beats
  declare pump: number; // the pulse's clock: forward as it climbs, back as it is drawn down
  declare way: number; // 1 up, -1 back down
  declare held: number;

  pool() {
    this.spill();
    this.plan = [];
    this.way = 1;
    this.held = 0;
    this.grow();
  }

  step(dt: number) {
    dt *= colony.rate;
    if (dt <= 0) return;
    if (this.way > 0) {
      this.time += dt;
      if (colony.loop && this.time > this.endT + colony.hold) this.way = -1;
    } else {
      this.time = Math.max(START * 0.6, this.time - dt * colony.back);
      if (this.time <= START * 0.6) {
        // (a moment as a puddle, then up again)
        this.held += dt;
        if (this.held > 1.2) ((this.held = 0), (this.way = 1));
      }
    }
    // the tips go on with each beat and wait between, and the film with them
    this.life = (this.life ?? 0) + dt;
    this.pump = (this.pump ?? 0) + dt * (this.way > 0 ? 1 : -1.6);
    const w = (2 * Math.PI) / colony.beat;
    this.tg = this.time + (this.way * colony.surge * Math.sin(this.life * w)) / w;
    this.human.sync(this.tg);
  }

  // the veins, all of them, with their times
  grow() {
    const H = this.human,
      r = this.rw;
    const P = H.pos,
      NR = H.geometry.attributes.normal.array as Float32Array;
    const dk = colony.space,
      di = colony.reach,
      D = colony.step;
    // ---- the free skin: one vertex kept from every cell of a grid a little finer than the veins will lie
    const key = (x: number, y: number, z: number, c: number) => (Math.floor(x / c) + 512) | ((Math.floor(y / c) + 512) << 10) | ((Math.floor(z / c) + 512) << 20);
    const ax: number[] = [],
      an: number[] = [];
    {
      const seen = new Set<number>();
      const c = dk * 0.55;
      for (let v = 0; v < P.length / 3; v++) {
        const x = P[v * 3],
          y = P[v * 3 + 1],
          z = P[v * 3 + 2];
        // (not what it stands on)
        if (y < 0.014 && NR[v * 3 + 1] < -0.4) continue;
        // (nor the bottom of a crack between two folds: a vein in there is under the skin to the eye)
        if (humanDist(x + NR[v * 3] * 0.012, y + NR[v * 3 + 1] * 0.012, z + NR[v * 3 + 2] * 0.012) < 0.006) continue;
        const k = key(x, y, z, c);
        if (seen.has(k)) continue;
        seen.add(k);
        // (unevenly: evenly spread points draw veins as straight as a rake)
        if (r() < 0.4) continue;
        ax.push(x, y, z);
        an.push(NR[v * 3], NR[v * 3 + 1], NR[v * 3 + 2]);
      }
    }
    const NA = ax.length / 3;
    const alive = new Uint8Array(NA).fill(1);
    const best = new Float32Array(NA).fill(1e9); // how near its nearest node is
    const bestN = new Int32Array(NA).fill(-1);
    const acell = new Map<number, number[]>();
    for (let a = 0; a < NA; a++) {
      const k = key(ax[a * 3], ax[a * 3 + 1], ax[a * 3 + 2], di);
      let c = acell.get(k);
      if (!c) acell.set(k, (c = []));
      c.push(a);
    }
    // ---- the nodes (the figure's frame while they grow)
    const px = new Float32Array(MAXN * 3),
      pn = new Float32Array(MAXN * 3);
    const par = new Int32Array(MAXN).fill(-1),
      it = new Float32Array(MAXN),
      kids = new Uint8Array(MAXN),
      seed = new Int32Array(MAXN);
    let N = 0;
    const NC = 0.04;
    const ncell = new Map<number, number[]>();
    const nearNode = (x: number, y: number, z: number) => {
      const ci = Math.floor(x / NC),
        cj = Math.floor(y / NC),
        ck = Math.floor(z / NC);
      let bd = 1e9;
      for (let k = ck - 1; k <= ck + 1; k++)
        for (let j = cj - 1; j <= cj + 1; j++)
          for (let i = ci - 1; i <= ci + 1; i++) {
            const c = ncell.get((i + 512) | ((j + 512) << 10) | ((k + 512) << 20));
            if (!c) continue;
            for (const q of c) bd = Math.min(bd, Math.hypot(px[q * 3] - x, px[q * 3 + 1] - y, px[q * 3 + 2] - z));
          }
      return bd;
    };
    const add = (p: number[], n: number[], parent: number, iter: number, sd: number) => {
      const i = N++;
      px.set(p, i * 3);
      pn.set(n, i * 3);
      par[i] = parent;
      it[i] = iter;
      seed[i] = sd;
      if (parent >= 0) kids[parent]++;
      const k = key(p[0], p[1], p[2], NC);
      let c = ncell.get(k);
      if (!c) ncell.set(k, (c = []));
      c.push(i);
      // the free skin round it: taken if near (and facing the same way: not the other side of a fold), else it may
      // pull on this node from now on
      const ci = Math.floor(p[0] / di),
        cj = Math.floor(p[1] / di),
        ck = Math.floor(p[2] / di);
      for (let kk = ck - 1; kk <= ck + 1; kk++)
        for (let j = cj - 1; j <= cj + 1; j++)
          for (let ii = ci - 1; ii <= ci + 1; ii++) {
            const cl = acell.get((ii + 512) | ((j + 512) << 10) | ((kk + 512) << 20));
            if (!cl) continue;
            for (const a of cl) {
              if (!alive[a]) continue;
              const dx = ax[a * 3] - p[0],
                dy = ax[a * 3 + 1] - p[1],
                dz = ax[a * 3 + 2] - p[2];
              const d = Math.hypot(dx, dy, dz);
              if (d > di) continue;
              if (an[a * 3] * n[0] + an[a * 3 + 1] * n[1] + an[a * 3 + 2] * n[2] < -0.25) continue;
              if (d < dk) alive[a] = 0;
              else if (d < best[a]) ((best[a] = d), (bestN[a] = i));
            }
          }
      return i;
    };
    // onto the skin: by the field first (it knows the way from afar), then onto the mesh itself, exactly
    const onto = (p: number[], nn: number[]) => {
      humanOnto(p, nn);
      humanSnap(p, nn);
    };
    const mid = [0, 0, 0],
      mn = [0, 0, 0];
    // a step from node i to q lies on the skin all the way: its middle is not over a gap or under a ridge
    const lies = (i: number, p: number[], tol: number) => {
      mid[0] = (px[i * 3] + p[0]) / 2;
      mid[1] = (px[i * 3 + 1] + p[1]) / 2;
      mid[2] = (px[i * 3 + 2] + p[2]) / 2;
      const d = humanSnap(mid, mn);
      return d >= 0 && d < tol;
    };
    // out of the puddle onto the foot, all round it
    const c0 = H.middle(0.03, [0, 0, 0]);
    const q = [0, 0, 0],
      n = [0, 0, 0];
    const delay: number[] = [];
    const roots: number[] = [];
    const a0 = r() * 6.28;
    for (let s = 0; s < colony.seeds; s++) {
      const a = a0 + ((s + 0.6 * (r() - 0.5)) / colony.seeds) * Math.PI * 2;
      if (!humanCast([c0[0] + Math.cos(a) * 0.9, 0.018 + 0.012 * r(), c0[2] + Math.sin(a) * 0.9], [-Math.cos(a), 0, -Math.sin(a)], q)) continue;
      onto(q, n);
      const sd = delay.length;
      add(q, n, -1, 0, sd);
      delay.push(1.6 * r());
      const w = H.toWorld([q[0] + Math.cos(a) * 0.07, 0, q[2] + Math.sin(a) * 0.07], [0, 0, 0]);
      roots.push(w[0], ground(w[0], w[2]) - 0.012, w[2]);
      this.mounds.push({ x: w[0], y: ground(w[0], w[2]), z: w[2], r: 0.085 + 0.04 * r(), t0: 0.6 + delay[sd] * 0.5, ph: r() * 6.28 });
    }
    this.nseed = N;
    // ---- growing
    const sum = new Float32Array(MAXN * 3);
    const flag = new Uint8Array(MAXN);
    const touched: number[] = [];
    for (let iter = 1; iter < 900 && N < MAXN - 64; iter++) {
      touched.length = 0;
      for (let a = 0; a < NA; a++) {
        if (!alive[a]) continue;
        const i = bestN[a];
        if (i < 0) continue;
        const dx = ax[a * 3] - px[i * 3],
          dy = ax[a * 3 + 1] - px[i * 3 + 1],
          dz = ax[a * 3 + 2] - px[i * 3 + 2];
        const l = Math.hypot(dx, dy, dz) || 1;
        sum[i * 3] += dx / l;
        sum[i * 3 + 1] += dy / l;
        sum[i * 3 + 2] += dz / l;
        if (!flag[i]) ((flag[i] = 1), touched.push(i));
      }
      if (!touched.length) break;
      let made = 0;
      for (const i of touched) {
        flag[i] = 0;
        let sx = sum[i * 3],
          sy = sum[i * 3 + 1],
          sz = sum[i * 3 + 2];
        sum[i * 3] = sum[i * 3 + 1] = sum[i * 3 + 2] = 0;
        if (kids[i] >= 3 || N >= MAXN - 64) continue;
        // along the skin
        const nx = pn[i * 3],
          ny = pn[i * 3 + 1],
          nz = pn[i * 3 + 2];
        const dn = sx * nx + sy * ny + sz * nz;
        sx -= nx * dn;
        sy -= ny * dn;
        sz -= nz * dn;
        let l = Math.hypot(sx, sy, sz);
        if (l < 0.2) continue; // (pulled every way at once: it waits)
        sx /= l;
        sy /= l;
        sz /= l;
        // (a little of the way it came by, so a vein does not zigzag)
        const pa = par[i];
        if (pa >= 0) {
          const ix = px[i * 3] - px[pa * 3],
            iy = px[i * 3 + 1] - px[pa * 3 + 1],
            iz = px[i * 3 + 2] - px[pa * 3 + 2];
          const il = Math.hypot(ix, iy, iz) || 1;
          sx += (0.15 * ix) / il;
          sy += (0.15 * iy) / il;
          sz += (0.15 * iz) / il;
          l = Math.hypot(sx, sy, sz) || 1;
          sx /= l;
          sy /= l;
          sz /= l;
        }
        // a whole step; where that would leave the skin (a fold's edge, a gap between two sheets) half a step, to
        // go round; and if that does not lie either, not at all: a vein does not jump
        let ok = false;
        for (const st of [D, D * 0.5]) {
          q[0] = px[i * 3] + sx * st;
          q[1] = px[i * 3 + 1] + sy * st;
          q[2] = px[i * 3 + 2] + sz * st;
          onto(q, n);
          const sl = Math.hypot(q[0] - px[i * 3], q[1] - px[i * 3 + 1], q[2] - px[i * 3 + 2]);
          if (sl < st * 0.5 || sl > st * 1.6) continue;
          if (!lies(i, q, st * 0.22)) continue;
          if (humanDist(q[0] + n[0] * 0.012, q[1] + n[1] * 0.012, q[2] + n[2] * 0.012) < 0.006) continue;
          ok = true;
          break;
        }
        if (!ok || q[1] < 0.006 || nearNode(q[0], q[1], q[2]) < D * 0.45) continue;
        add(q, n, i, iter, seed[i]);
        made++;
      }
      if (!made) break;
    }
    // ---- its corners rounded: every node toward the middle of its stem and what grows from it, and back on the skin
    {
      const cx = new Float32Array(N * 3),
        cn = new Uint8Array(N);
      for (let pass = 0; pass < 2; pass++) {
        cx.fill(0);
        cn.fill(0);
        for (let i = 0; i < N; i++) {
          const pa = par[i];
          if (pa < 0) continue;
          for (let d = 0; d < 3; d++) cx[pa * 3 + d] += px[i * 3 + d];
          cn[pa]++;
        }
        for (let i = this.nseed; i < N; i++) {
          const pa = par[i];
          if (!cn[i]) continue;
          for (let d = 0; d < 3; d++) q[d] = 0.5 * px[i * 3 + d] + 0.25 * px[pa * 3 + d] + (0.25 * cx[i * 3 + d]) / cn[i];
          onto(q, n);
          px.set(q, i * 3);
          pn.set(n, i * 3);
        }
      }
    }
    // ---- stubs: a side shoot that came to nothing (a node or two beside a stem that went on) is dropped
    const dead = new Uint8Array(N);
    {
      const hgt = new Uint8Array(N);
      for (let i = N - 1; i >= 0; i--) if (par[i] >= 0) hgt[par[i]] = Math.max(hgt[par[i]], Math.min(254, hgt[i] + 1));
      for (let i = 0; i < N; i++) {
        const pa = par[i];
        if (pa < 0) continue;
        if (dead[pa] || (hgt[i] < 2 && hgt[pa] > hgt[i] + 1)) {
          dead[i] = 1;
          if (!dead[pa]) kids[pa]--;
        }
      }
    }
    // ---- when, how thick in the end, and the ends joined to the next vein
    const dtI = D / colony.speed;
    const born = new Float32Array(N),
      len = new Float32Array(N),
      cnt = new Float32Array(N).fill(1),
      id = new Int32Array(N),
      join = new Int32Array(N).fill(-1);
    let ids = 0;
    const firstKid = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const pa = par[i];
      born[i] = dead[i] ? 1e9 : START + delay[seed[i]] + it[i] * dtI * (1 + 0.12 * Math.sin(seed[i] * 2.1));
      if (pa < 0) {
        id[i] = ids++;
        continue;
      }
      len[i] = len[pa] + Math.hypot(px[i * 3] - px[pa * 3], px[i * 3 + 1] - px[pa * 3 + 1], px[i * 3 + 2] - px[pa * 3 + 2]);
      // (its stem's first child carries the stem's strand on; the others start their own)
      id[i] = firstKid[pa] ? ids++ : id[pa];
      firstKid[pa] = 1;
    }
    for (let i = N - 1; i >= 0; i--) {
      if (dead[i]) cnt[i] = 0;
      else if (par[i] >= 0) cnt[par[i]] += cnt[i];
    }
    const rad = (c: number) => Math.min(colony.thick, colony.thin * Math.pow(c, colony.pipe));
    if (colony.joins > 0) {
      const anc = new Set<number>();
      for (let i = this.nseed; i < N; i++) {
        if (kids[i] || dead[i]) continue;
        if (r() > colony.joins) continue;
        anc.clear();
        for (let a = i, k = 0; a >= 0 && k < 10; a = par[a], k++) anc.add(a);
        let bj = -1,
          bd = dk * 2.6;
        const x = px[i * 3],
          y = px[i * 3 + 1],
          z = px[i * 3 + 2];
        const ci = Math.floor(x / NC),
          cj = Math.floor(y / NC),
          ck = Math.floor(z / NC);
        for (let k = ck - 2; k <= ck + 2; k++)
          for (let j = cj - 2; j <= cj + 2; j++)
            for (let ii = ci - 2; ii <= ci + 2; ii++) {
              const cl = ncell.get((ii + 512) | ((j + 512) << 10) | ((k + 512) << 20));
              if (!cl) continue;
              for (const o of cl) {
                if (anc.has(o) || dead[o]) continue;
                const d = Math.hypot(px[o * 3] - x, px[o * 3 + 1] - y, px[o * 3 + 2] - z);
                if (d >= bd || pn[o * 3] * pn[i * 3] + pn[o * 3 + 1] * pn[i * 3 + 1] + pn[o * 3 + 2] * pn[i * 3 + 2] < 0.2) continue;
                // (over the skin, not through the figure or the air)
                if (Math.abs(humanDist((px[o * 3] + x) / 2, (px[o * 3 + 1] + y) / 2, (px[o * 3 + 2] + z) / 2)) > 0.012) continue;
                bd = d;
                bj = o;
              }
            }
        join[i] = bj;
      }
    }
    // ---- into the world, lifted off the skin by a part of its thickness
    const wp = new Float32Array(N * 3),
      wn = new Float32Array(N * 3),
      ws = new Float32Array(N * 3),
      wm = new Float32Array(N * 9),
      mk = new Uint8Array(N);
    const w3 = [0, 0, 0];
    let end = 0;
    const lift = (i: number) => 0.001 + 0.3 * rad(cnt[i]);
    // a point between a node and its stem, on the skin, lifted as they are; how far the skin was from the straight
    const between = (i: number, u: number, out: number[]) => {
      const pa = par[i];
      for (let d = 0; d < 3; d++) out[d] = px[pa * 3 + d] + (px[i * 3 + d] - px[pa * 3 + d]) * u;
      const dev = humanSnap(out, mn);
      const l = lift(pa) + (lift(i) - lift(pa)) * u;
      for (let d = 0; d < 3; d++) out[d] += mn[d] * l;
      H.toWorld(out, out);
      return dev;
    };
    let bent = 0;
    for (let i = 0; i < N; i++) {
      const l = lift(i);
      H.toWorld([px[i * 3] + pn[i * 3] * l, px[i * 3 + 1] + pn[i * 3 + 1] * l, px[i * 3 + 2] + pn[i * 3 + 2] * l], w3);
      wp.set(w3, i * 3);
      H.dirToWorld([pn[i * 3], pn[i * 3 + 1], pn[i * 3 + 2]], w3);
      wn.set(w3, i * 3);
      if (dead[i]) continue;
      const pa = par[i];
      if (pa >= 0) {
        // across the vein: the normal turned against the way it runs
        const dx = px[i * 3] - px[pa * 3],
          dy = px[i * 3 + 1] - px[pa * 3 + 1],
          dz = px[i * 3 + 2] - px[pa * 3 + 2];
        const sx = pn[i * 3 + 1] * dz - pn[i * 3 + 2] * dy,
          sy = pn[i * 3 + 2] * dx - pn[i * 3] * dz,
          sz = pn[i * 3] * dy - pn[i * 3 + 1] * dx;
        const sl = Math.hypot(sx, sy, sz) || 1;
        H.dirToWorld([sx / sl, sy / sl, sz / sl], w3);
        ws.set(w3, i * 3);
        // where the skin bends under the piece, it is laid in two or four
        if (between(i, 0.5, q) > 0.001) {
          const a = [0, 0, 0],
            b = [0, 0, 0];
          const fine = between(i, 0.25, a) > 0.0008;
          const fine2 = between(i, 0.75, b) > 0.0008;
          if (fine || fine2) {
            wm.set(a, i * 9);
            wm.set(q, i * 9 + 3);
            wm.set(b, i * 9 + 6);
            mk[i] = 3;
          } else {
            wm.set(q, i * 9);
            mk[i] = 1;
          }
          bent++;
        }
      }
      end = Math.max(end, born[i]);
      this.need(px[i * 3], px[i * 3 + 1], px[i * 3 + 2], born[i] - 0.6);
    }
    // ---- the film: from every vein to the next
    for (let i = this.nseed; i < N; i++) {
      const pa = par[i];
      if (dead[i]) continue;
      H.stain(px[pa * 3], px[pa * 3 + 1], px[pa * 3 + 2], born[pa] + 0.5, px[i * 3], px[i * 3 + 1], px[i * 3 + 2], born[i] + 0.5, dk * 1.7, colony.film);
    }
    // (and what no vein came near, a fold's inside, later and from further off)
    for (let i = this.nseed; i < N; i += 2) if (!dead[i]) H.stain(px[i * 3], px[i * 3 + 1], px[i * 3 + 2], born[i] + colony.film, px[i * 3], px[i * 3 + 1], px[i * 3 + 2], born[i] + colony.film, 0.16, colony.film * 2.5);
    {
      // whatever is left, with the last of it
      const C = H.cover;
      for (let v = 0; v < C.length; v++) if (C[v] >= NEVER) ((C[v] = end + colony.film * (0.5 + r())), H.taken++);
    }
    // ---- tendons: two veins that see each other across a hollow, drawn together through the air
    this.tendons = [];
    {
      const used = new Set<number>();
      const mids = new Set<number>();
      for (let tries = 0; tries < 30000 && this.tendons.length < colony.tendons; tries++) {
        const a = this.nseed + Math.floor(r() * (N - this.nseed));
        if (used.has(a) || dead[a]) continue;
        // out along its normal and a little aside: what is there to hold on to
        const reachT = 0.07 + 0.22 * r();
        q[0] = px[a * 3] + pn[a * 3] * reachT * 0.5 + (r() - 0.5) * reachT;
        q[1] = px[a * 3 + 1] + pn[a * 3 + 1] * reachT * 0.5 + (r() - 0.5) * reachT;
        q[2] = px[a * 3 + 2] + pn[a * 3 + 2] * reachT * 0.5 + (r() - 0.5) * reachT;
        const ci = Math.floor(q[0] / NC),
          cj = Math.floor(q[1] / NC),
          ck = Math.floor(q[2] / NC);
        let b = -1,
          bd = 1e9;
        for (let k = ck - 1; k <= ck + 1; k++)
          for (let j = cj - 1; j <= cj + 1; j++)
            for (let ii = ci - 1; ii <= ci + 1; ii++) {
              const cl = ncell.get((ii + 512) | ((j + 512) << 10) | ((k + 512) << 20));
              if (!cl) continue;
              for (const o of cl) {
                if (used.has(o) || dead[o]) continue;
                const d = Math.hypot(px[o * 3] - q[0], px[o * 3 + 1] - q[1], px[o * 3 + 2] - q[2]);
                if (d < bd) ((bd = d), (b = o));
              }
            }
        if (b < 0 || b === a) continue;
        const L = Math.hypot(px[b * 3] - px[a * 3], px[b * 3 + 1] - px[a * 3 + 1], px[b * 3 + 2] - px[a * 3 + 2]);
        if (L < 0.06 || L > 0.34) continue;
        // its chord clear of the figure all the way, and well off it in the middle
        let clear = true,
          off = 0;
        for (let k = 1; k < 8 && clear; k++) {
          const u = k / 8;
          const d = humanDist(px[a * 3] + (px[b * 3] - px[a * 3]) * u, px[a * 3 + 1] + (px[b * 3 + 1] - px[a * 3 + 1]) * u, px[a * 3 + 2] + (px[b * 3 + 2] - px[a * 3 + 2]) * u);
          if (d < 0.004) clear = false;
          off = Math.max(off, d);
        }
        if (!clear || off < 0.016 + 0.08 * L) continue;
        const mk = key((px[a * 3] + px[b * 3]) / 2, (px[a * 3 + 1] + px[b * 3 + 1]) / 2, (px[a * 3 + 2] + px[b * 3 + 2]) / 2, 0.035);
        if (mids.has(mk)) continue;
        mids.add(mk);
        used.add(a);
        used.add(b);
        // from the one that was there first, once the other is too
        const [from, to] = born[a] <= born[b] ? [a, b] : [b, a];
        const t0 = Math.max(born[a], born[b]) + 0.4 + 2.5 * r();
        this.tendons.push({ a: from, b: to, t0, r: 0.0014 + 0.0026 * r() * r(), sag: 0.01 + 0.05 * r(), ph: r() * 6.28 });
        end = Math.max(end, t0 + 1);
      }
    }
    // ---- feelers: hairs standing off the veins, spread over the figure
    this.feelers = [];
    {
      const taken = new Set<number>();
      for (let tries = 0; tries < 20000 && this.feelers.length < colony.feelers; tries++) {
        const i = this.nseed + Math.floor(r() * (N - this.nseed));
        if (dead[i]) continue;
        const k = key(px[i * 3], px[i * 3 + 1], px[i * 3 + 2], 0.05);
        if (taken.has(k)) continue;
        taken.add(k);
        this.feelers.push({ i, len: 0.018 + 0.04 * r() * r(), r: 0.0009 + 0.0009 * r(), ph: r() * 6.28, t0: born[i] + 0.2 + 1.5 * r() });
      }
    }
    this.vmid = wm;
    this.vmk = mk;
    this.vnw = wn;
    this.vsw = ws;
    this.vd = new Float32Array(N * 3);
    this.vn = N;
    this.vp = wp;
    this.vpar = par.slice(0, N);
    this.vborn = born;
    this.vid = id;
    this.vlen = len;
    this.vcnt = new Float32Array(N);
    this.vr = new Float32Array(N);
    this.vjoin = join;
    this.vroot = new Float32Array(roots);
    this.endT = end + colony.film;
    this.stats.strands = ids;
    console.log(
      `dissolve colony: ${N} nodes, ${NA} free points (${alive.reduce((s, v) => s + v, 0)} left), ${this.tendons.length} tendons, ${this.feelers.length} feelers, ${bent} pieces bent over the skin, taken at ${this.endT.toFixed(1)} s`,
    );
  }

  // ---- the field
  skinCaps(emit: Emit) {
    this.ids = { id: 5000, gid: 3000, caps: 0 };
    this.flush();
    this.emitFigure(emit);
    this.emitMounds(emit);
    this.ids.gid++;
    this.emitVeins(emit);
    this.stats.caps = this.ids.caps;
  }

  emitVeins(emit: Emit) {
    const t = this.tg ?? this.time,
      life = this.life ?? 0,
      pump = this.pump ?? 0,
      I = this.ids;
    const N = this.vn,
      P = this.vp,
      par = this.vpar,
      born = this.vborn,
      cnt = this.vcnt,
      R = this.vr,
      D = this.vd,
      nw = this.vnw,
      sw = this.vsw,
      len = this.vlen,
      vid = this.vid;
    const dtI = colony.step / colony.speed;
    const W = colony.writhe;
    // the head of a growing vein is a drop, drawn out to a thread behind it
    const tipR = colony.thin * 1.9;
    // how much each feeds by now (a node counts as it comes), and so how thick it is
    cnt.fill(0);
    for (let i = N - 1; i >= 0; i--) {
      const age = t - born[i];
      if (age <= 0) continue;
      cnt[i] += smooth(0, 1.4, age);
      if (par[i] >= 0) cnt[par[i]] += cnt[i];
    }
    for (let i = 0; i < N; i++) {
      const age = t - born[i];
      if (age <= -dtI) {
        R[i] = 0;
        continue;
      }
      const c = cnt[i];
      let rr = 0;
      if (c > 0) {
        // the pulse: a swelling that goes up every vein from the foot, all in one beat
        const beat = (0.5 + 0.5 * Math.sin((len[i] / 0.32 - pump / colony.beat) * 6.2832)) ** 3;
        rr = Math.min(colony.thick, colony.thin * Math.pow(c, colony.pipe));
        rr = rr * (1 + alien.beads * Math.min(1, c / 40) * Math.sin(len[i] * 30 - life * alien.flow * 1.5 + vid[i])) * (1 + colony.pulse * beat) + 0.0016 * colony.pulse * beat * Math.min(1, c / 4);
      }
      const a0 = Math.max(0, age);
      R[i] = Math.max(rr, tipR * (1 - smooth(0, 3 * dtI, a0)));
      // where it is just now: every vein shifts a little on the skin, a slow wave along it, the thick ones less; and
      // its newest part is lifted and feels from side to side before it lies down
      const fresh = 1 - smooth(0, 6 * dtI, a0);
      const a = 0.0032 * W * Math.min(1, len[i] / 0.12) * (1 - 0.6 * Math.min(1, rr / colony.thick));
      const sd = a * (0.6 * Math.sin(len[i] * 24 - life * 1.4 + vid[i] * 1.7) + 0.4 * Math.sin(len[i] * 9 + life * 0.8 + vid[i])) + 0.006 * W * fresh * Math.sin(life * 3.3 - len[i] * 40 + vid[i]);
      const up = a * 0.35 * (0.5 + 0.5 * Math.sin(len[i] * 14 - life * 1.9 + vid[i])) + 0.0045 * W * fresh * (0.6 + 0.4 * Math.sin(life * 4.3 - len[i] * 30 + vid[i]));
      D[i * 3] = sw[i * 3] * sd + nw[i * 3] * up;
      D[i * 3 + 1] = sw[i * 3 + 1] * sd + nw[i * 3 + 1] * up;
      D[i * 3 + 2] = sw[i * 3 + 2] * sd + nw[i * 3 + 2] * up;
    }
    const base = I.id;
    const k = 0.009,
      g = this.G(0.012);
    // out of the puddle
    for (let s = 0; s < this.nseed; s++) {
      if (R[s] <= 0) continue;
      emit(this.vroot[s * 3], this.vroot[s * 3 + 1], this.vroot[s * 3 + 2], R[s] * 2.2 + 0.004, P[s * 3], P[s * 3 + 1], P[s * 3 + 2], R[s], base + vid[s], 0.03, this.G(0.06), 0, true);
      emit(this.vroot[s * 3], this.vroot[s * 3 + 1], this.vroot[s * 3 + 2], R[s] * 2.2 + 0.004 + MH, P[s * 3], P[s * 3 + 1], P[s * 3 + 2], R[s] + MH, base + vid[s], 0.03, 0.004, 0);
      I.caps += 2;
    }
    const pts = new Float32Array(15);
    for (let i = this.nseed; i < N; i++) {
      // the tip is on its way to this node from its stem for one step's time
      const f = (t - born[i]) / dtI + 1;
      if (f <= 0) continue;
      const pa = par[i];
      // the piece: straight, or over the points where the skin bends under it
      const m = this.vmk[i],
        segs = m + 1;
      for (let d = 0; d < 3; d++) {
        pts[d] = P[pa * 3 + d] + D[pa * 3 + d];
        pts[segs * 3 + d] = P[i * 3 + d] + D[i * 3 + d];
        for (let j = 0; j < m; j++) pts[(j + 1) * 3 + d] = this.vmid[i * 9 + j * 3 + d] + D[pa * 3 + d] + ((D[i * 3 + d] - D[pa * 3 + d]) * (j + 1)) / segs;
      }
      const ff = Math.min(1, f);
      const ra = Math.max(R[pa], 0.0005),
        rb = f >= 1 ? Math.max(R[i], 0.0005) : tipR;
      for (let j = 0; j < segs; j++) {
        const u0 = j / segs;
        if (ff <= u0) break;
        const e = Math.min(1, (ff - u0) * segs);
        const o = j * 3;
        emit(
          pts[o],
          pts[o + 1],
          pts[o + 2],
          ra + ((rb - ra) * u0) / ff,
          pts[o] + (pts[o + 3] - pts[o]) * e,
          pts[o + 1] + (pts[o + 4] - pts[o + 1]) * e,
          pts[o + 2] + (pts[o + 5] - pts[o + 2]) * e,
          ra + ((rb - ra) * (u0 + e / segs)) / ff,
          base + vid[i],
          k,
          g,
          0,
          true,
        );
        I.caps++;
      }
      // an end grows on into the next vein
      const j = this.vjoin[i];
      if (j >= 0) {
        const fj = smooth(0, 1, (t - Math.max(born[i], born[j]) - 0.3) / (dtI * 2.5));
        if (fj > 0) {
          const o = segs * 3;
          emit(
            pts[o],
            pts[o + 1],
            pts[o + 2],
            Math.max(R[i], 0.0005),
            pts[o] + (P[j * 3] + D[j * 3] - pts[o]) * fj,
            pts[o + 1] + (P[j * 3 + 1] + D[j * 3 + 1] - pts[o + 1]) * fj,
            pts[o + 2] + (P[j * 3 + 2] + D[j * 3 + 2] - pts[o + 2]) * fj,
            Math.max(R[i] * (0.4 + 0.6 * fj), 0.0005),
            base + vid[i],
            k,
            g,
            0,
            true,
          );
          I.caps++;
        }
      }
    }
    I.id = base + 4096;
    // the feelers: a hair off the vein with a drop at its end, swaying, its end after its middle
    for (const F of this.feelers) {
      const gr = smooth(0, 1.2, t - F.t0);
      if (gr <= 0) continue;
      const i = F.i * 3;
      const L = F.len * gr;
      // (along the vein: the normal turned against the way across)
      const ax = nw[i + 1] * sw[i + 2] - nw[i + 2] * sw[i + 1],
        ay = nw[i + 2] * sw[i] - nw[i] * sw[i + 2],
        az = nw[i] * sw[i + 1] - nw[i + 1] * sw[i];
      const s1 = 0.3 * W * Math.sin(life * 1.7 + F.ph),
        c1 = 0.3 * W * Math.cos(life * 1.3 + F.ph * 2),
        s2 = 0.75 * W * Math.sin(life * 1.7 + F.ph - 0.9),
        c2 = 0.75 * W * Math.cos(life * 1.3 + F.ph * 2 - 0.9);
      const x0 = P[i] + D[i],
        y0 = P[i + 1] + D[i + 1],
        z0 = P[i + 2] + D[i + 2];
      const x1 = x0 + (nw[i] + sw[i] * s1 + ax * c1) * L * 0.5,
        y1 = y0 + (nw[i + 1] + sw[i + 1] * s1 + ay * c1) * L * 0.5,
        z1 = z0 + (nw[i + 2] + sw[i + 2] * s1 + az * c1) * L * 0.5;
      const x2 = x1 + (nw[i] + sw[i] * s2 + ax * c2) * L * 0.5,
        y2 = y1 + (nw[i + 1] + sw[i + 1] * s2 + ay * c2) * L * 0.5,
        z2 = z1 + (nw[i + 2] + sw[i + 2] * s2 + az * c2) * L * 0.5;
      emit(x0, y0, z0, F.r * 1.6 + 0.0006, x1, y1, z1, F.r * 0.7, I.id, 0.006, g, 0, true);
      emit(x1, y1, z1, F.r * 0.7, x2, y2, z2, F.r * (0.6 + 1.1 * gr), I.id, 0.006, g, 0, true);
      I.caps += 2;
      if (F.len > 0.02) {
        emit(x0, y0, z0, MH + 0.004, x2, y2, z2, MH + 0.004, I.id, 0.02, 0.004, 0);
        I.caps++;
      }
      I.id++;
    }
    // the tendons: shot across, thin in the middle, hanging a little, never quite still
    const M = 5;
    const q0 = [0, 0, 0],
      q1 = [0, 0, 0];
    for (const T of this.tendons) {
      const f = smooth(0, 0.55, t - T.t0);
      if (f <= 0) continue;
      const a = T.a * 3,
        b = T.b * 3;
      const ax = P[a] + D[a],
        ay = P[a + 1] + D[a + 1],
        az = P[a + 2] + D[a + 2],
        bx = P[b] + D[b],
        by = P[b + 1] + D[b + 1],
        bz = P[b + 2] + D[b + 2];
      const L = Math.hypot(bx - ax, by - ay, bz - az);
      // (taut as it lands, then it gives a little; and it draws tight again with every beat)
      const sag = T.sag * L * smooth(0.5, 3, t - T.t0) * (1 - 0.45 * colony.pulse * (0.5 + 0.5 * Math.sin((pump / colony.beat) * 6.2832 + T.ph)));
      const sway = 0.004 + 0.012 * L * W;
      let pr = 0;
      for (let i = 0; i <= M; i++) {
        const u = (i / M) * f;
        const bow = 4 * u * (1 - u);
        q1[0] = ax + (bx - ax) * u + sway * bow * Math.sin(life * 0.8 + T.ph);
        q1[1] = ay + (by - ay) * u - sag * bow;
        q1[2] = az + (bz - az) * u + sway * bow * Math.cos(life * 0.7 + T.ph);
        // thick where it holds on, a thread between
        const rr = T.r * (0.45 + 0.55 * Math.abs(2 * u - 1) ** 1.6) + 0.004 * Math.exp(-(Math.min(u, 1 - u) * L) / 0.012) * (u < 0.5 || f >= 1 ? 1 : 0);
        if (i > 0) {
          emit(q0[0], q0[1], q0[2], pr, q1[0], q1[1], q1[2], i === M && f < 1 ? 0.0005 : rr, I.id, 0.014, g, 0, true);
          I.caps++;
        }
        q0[0] = q1[0];
        q0[1] = q1[1];
        q0[2] = q1[2];
        pr = rr;
      }
      // (its shell: one piece, fat enough for its bow)
      const fat = T.r + MH + sag + sway + 0.004;
      emit(ax, ay, az, fat, ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f, fat, I.id, 0.02, 0.004, 0);
      I.caps++;
      I.id++;
    }
    I.gid++;
  }
}
