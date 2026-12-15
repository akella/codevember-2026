// Wrap (wrap.html): the alien matter as a mass without legs, coming over the floor to a white figure and taking it.
//
// It creeps up, stops short, and throws bundles of strands through the air onto the figure: the feet first, then up
// it. Where a bundle lands, strands set off crawling over the skin (walked over the figure's field of distances, so
// they lie on it and wind round it), forking, every one laid out when it starts with the time its front gets to each
// point. Which way they go is decided by what is still bare: again and again a bare place is picked and a strand sent
// to it from the nearest one already there, so the skin fills from where it was first touched. A film spreads from
// every strand over the skin beside it (human.ts shows it), and when no skin is without a time, it is all taken.
// Meanwhile strands lift off into loops through the air, and the mass shrinks as it goes over.
//
// All of it is the alien's matter (march.ts): fine parts in groups, a shell round them for the mesh. The shell of what
// lies on the figure is the figure itself, grown a few centimetres.
import { Vector3 } from "three";
import { BODY, mulberry32, smooth } from "./creature.ts";
import { alien, AlienCreature } from "./alien.ts";
import { figure, Human, humanCast, humanDist, humanGrad, humanOnto } from "./human.ts";
import type { Emit } from "./skin.ts";
import { ground } from "./terrain.ts";

export const wrap = {
  rate: 1, // how fast it all goes
  size: 0.72, // the mass, against the walker's body
  from: 2.7, // where it starts, m from the figure
  stop: 1.0, // how near it comes
  speed: 0.34, // creeping, m/s
  crawl: 0.11, // strands over the skin, m/s
  every: 0.5, // a new strand this often, s
  reach: 0.048, // how far the film spreads from a strand, m
  film: 50, // and how long it takes to, s
  loops: 34, // strands that lift off into the air
  thin: 0.4, // what is left of a bundle's thickness once the mass has poured over it
  arch: 1, // how far the crawling ones stand off the skin here and there
};

export const MH = 0.03; // the shell round a part in the air
export const MHF = 0.065; // the shell round the figure: the strands on it, and their arches

type Strand = { th: number; tw: number; rho: number; r: number; ph: number; lag: number };
type Bridge = { a: number[]; n: number[]; t0: number; dur: number; R: number; lift: number; ph: number; strands: Strand[]; eyes: number[][] };
type Crawler = { pts: Float32Array; n: number; t0: number; ph: number; web?: number };
type Tree = { strands: Crawler[]; k?: number };
type Loop = { p: number[][]; r: number; t0: number; dur: number; ph: number; free: boolean; amp: number };

// where bundles land: how far round the figure from the side the mass is on (rad), how high up it (of its height),
// and when after the mass stops
const LAND: [number, number, number][] = [
  [0.1, 0.03, 0.2],
  [-0.7, 0.04, 2.2],
  [0.5, 0.15, 5],
  [-0.25, 0.26, 9],
  [1.0, 0.2, 13],
  [-0.9, 0.35, 18],
  [0.3, 0.44, 24],
  [-0.5, 0.52, 31],
  [0.9, 0.6, 39],
  [0.0, 0.7, 48],
];

export class WrapCreature extends AlienCreature {
  declare human: Human;
  declare bridges: Bridge[];
  declare trees: Tree[];
  declare loops: Loop[];
  declare arrived: number; // when it stopped (-1: still coming)
  declare landed: number; // how many bundles have been thrown
  declare dirTo: number[]; // the way to the figure, world xz
  declare lastStroke: number[];
  declare acc: number;
  declare loopAcc: number;
  declare rw: () => number;
  // every point a strand has on the skin, in the figure's frame, by cell: what a new strand starts from
  declare px: number[];
  declare py: number[];
  declare pz: number[];
  declare pt: number[];
  declare ptree: number[];
  declare pcell: Map<number, number[]>;
  declare stats: { strands: number; caps: number };
  declare ballT: Float32Array; // when each of the figure's balls is first needed as shell

  // the figure, and what is kept of the strands on it
  setup() {
    this.human = new Human();
    this.bridges = [];
    this.trees = [];
    this.loops = [];
    this.arrived = -1;
    this.landed = 0;
    this.acc = 0;
    this.loopAcc = 0;
    this.rw = mulberry32(90210);
    this.px = [];
    this.py = [];
    this.pz = [];
    this.pt = [];
    this.ptree = [];
    this.pcell = new Map();
    this.stats = { strands: 0, caps: 0 };
    this.ballT = new Float32Array(figure().balls.length / 4).fill(1e9);
  }

  build() {
    this.setup();
    // it comes from the figure's front, on its -x side
    const H = this.human;
    const d = H.dirToWorld([-0.75, 0, 0.66], [0, 0, 0]);
    this.dirTo = [-d[0], -d[2]];
    const x = H.at[0] + d[0] * wrap.from,
      z = H.at[2] + d[2] * wrap.from;
    this.sizeNow(0);
    this.pos.set(x, ground(x, z) + this.bodyR.ry * BODY.flat * 0.8, z);
    this.lastStroke = [x, z];
    super.build();
    // no legs, and nothing hanging on it that would read as legs
    this.legs = [];
    this.feet = [];
    this.hairs = [];
    this.roots = [];
    this.chains = [];
  }

  // the mass goes over onto the figure: it is smaller as the figure is taken
  sizeNow(gone: number) {
    const s = wrap.size * (1 - 0.5 * gone);
    this.bodyR.rx = BODY.rx * s;
    this.bodyR.ry = BODY.ry * s * 0.92;
    this.bodyR.rz = BODY.rz * s;
  }

  step(dt: number) {
    dt *= wrap.rate;
    if (dt <= 0) return;
    const H = this.human;
    const t = this.time;
    const before = this.vel.clone();
    // creeping: it gathers and pours itself forward, slower as it comes near
    const dist = Math.hypot(H.at[0] - this.pos.x, H.at[2] - this.pos.z);
    let v = 0;
    if (this.arrived < 0) {
      const pulse = 0.55 + 0.45 * Math.sin(t * 2.3) ** 2;
      v = wrap.speed * pulse * (0.25 + 0.75 * smooth(wrap.stop, wrap.stop + 0.7, dist));
      if (dist <= wrap.stop + 0.004) {
        this.arrived = t;
        v = 0;
      }
    }
    this.vel.set(this.dirTo[0] * v, 0, this.dirTo[1] * v);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const gone = H.taken / H.cover.length;
    this.sizeNow(gone * smooth(0, 1, gone));
    // stretched the way it goes, and sagging between pulses
    const st = 1 + 0.5 * v;
    this.bodyR.rx *= 1 + (st - 1) * Math.abs(this.dirTo[0]);
    this.bodyR.rz *= 1 + (st - 1) * Math.abs(this.dirTo[1]);
    this.bodyR.ry /= Math.sqrt(st);
    this.pos.y = ground(this.pos.x, this.pos.z) + this.bodyR.ry * BODY.flat * 0.8;
    // tar where it has been
    if (Math.hypot(this.pos.x - this.lastStroke[0], this.pos.z - this.lastStroke[1]) > 0.035) {
      const w = this.bodyR.rx * (0.62 + 0.14 * Math.sin(t * 3.1) + 0.08 * Math.sin(t * 7.7));
      this.strokes.push({ ax: this.lastStroke[0], az: this.lastStroke[1], bx: this.pos.x, bz: this.pos.z, wa: w, wb: w, t0: t, t1: t + 0.3 });
      if (this.rw() < 0.3) this.runOut(this.pos.x, this.pos.z, Math.atan2(this.dirTo[1], this.dirTo[0]) + (this.rw() < 0.5 ? 1 : -1) * (1.1 + 0.9 * this.rw()), 0.3 + 0.5 * this.rw(), this.bodyR.rx * 0.6);
      this.lastStroke = [this.pos.x, this.pos.z];
    }
    // the body wobbles behind its own lurching
    const acc = this.vel.clone().sub(before).divideScalar(dt);
    this.jigV
      .addScaledVector(this.jig, -140 * dt)
      .addScaledVector(this.jigV, -7 * dt)
      .addScaledVector(acc, -2.2 * dt);
    this.jig.addScaledVector(this.jigV, dt);
    this.jig.clampLength(0, 0.08);
    const h = dt / 2;
    for (let s = 0; s < 2; s++) {
      this.pose(h);
      this.chainsStep(h);
    }
    this.smoothDraw();
    this.time += dt;
    this.grow(dt, dist);
    H.sync(this.time);
  }

  // a rivulet over the floor from (x, z), starting `off` out from it
  runOut(x: number, z: number, ang: number, len: number, off: number) {
    const t = this.time;
    const v0 = 1.2,
      tau = 0.9;
    const arrive = (s: number) => t - tau * Math.log(1 - Math.min(0.96, s / (v0 * tau)));
    this.rivulet(x + Math.cos(ang) * off, z + Math.sin(ang) * off, ang, 0.014 + 0.012 * this.rw(), len * alien.spread, 0, 0, arrive, this.rw);
  }

  // ---- what grows when
  grow(dt: number, dist: number) {
    const H = this.human,
      t = this.time,
      r = this.rw;
    // bundles: the first as it comes into reach, the rest by the clock from when it stops
    const since = this.arrived < 0 ? (dist < wrap.stop + 0.3 ? 0.12 : -1) : t - this.arrived + 0.12;
    while (this.landed < LAND.length && since >= LAND[this.landed][2]) {
      const L = LAND[this.landed++];
      // from outside it, in toward its middle at that height, onto the skin
      const a = Math.atan2(0.66, -0.75) + L[0];
      const mid = H.middle(L[1] * H.height, [0, 0, 0]);
      const p = [0, 0, 0],
        n = [0, 0, 0];
      if (!humanCast([mid[0] + Math.cos(a) * 0.7, mid[1], mid[2] + Math.sin(a) * 0.7], [-Math.cos(a), 0, -Math.sin(a)], p)) continue;
      humanOnto(p, n);
      this.throw(p, n);
    }
    if (this.arrived < 0 || !this.px.length) return;
    this.fill(dt);
    // loops into the air, once some of it is taken
    if (t - this.arrived > 14 && this.loops.length < wrap.loops) {
      this.loopAcc += dt;
      if (this.loopAcc > 2.2) {
        this.loopAcc = 0;
        this.lift();
      }
    }
  }

  // strands to what is bare: a bare place is picked, and a strand sent to it from the nearest one already there
  fill(dt: number) {
    const H = this.human,
      t = this.time,
      r = this.rw;
    this.acc += dt;
    let guard = 0;
    while (this.acc > wrap.every && guard++ < 4) {
      this.acc -= wrap.every;
      if (!H.left) break;
      let best = -1,
        from = -1,
        bd = 1e9;
      for (let k = 0; k < 10; k++) {
        const v = H.bare(r);
        if (v < 0) break;
        const q = this.nearest(H.pos[v * 3], H.pos[v * 3 + 1], H.pos[v * 3 + 2], t);
        if (q[0] >= 0 && q[1] < bd) ((bd = q[1]), (best = v), (from = q[0]));
      }
      if (best < 0) continue;
      const tgt = [H.pos[best * 3], H.pos[best * 3 + 1], H.pos[best * 3 + 2]];
      const len = Math.min(1.0, bd * 1.3 + 0.12 + 0.4 * r());
      this.creep(this.ptree[from], [this.px[from], this.py[from], this.pz[from]], null, tgt, len, 0.002 + 0.0055 * r() * r(), Math.max(t, this.pt[from]) + 0.1);
    }
  }

  // the nearest point a strand has reached by now: [index, distance]
  nearest(x: number, y: number, z: number, t: number): [number, number] {
    const s = 0.1;
    const ci = Math.floor(x / s),
      cj = Math.floor(y / s),
      ck = Math.floor(z / s);
    let best = -1,
      bd = 0.55;
    for (let k = ck - 5; k <= ck + 5; k++)
      for (let j = cj - 5; j <= cj + 5; j++)
        for (let i = ci - 5; i <= ci + 5; i++) {
          const c = this.pcell.get((i + 64) | ((j + 64) << 8) | ((k + 64) << 16));
          if (!c) continue;
          for (const q of c) {
            if (this.pt[q] > t) continue;
            const d = Math.hypot(this.px[q] - x, this.py[q] - y, this.pz[q] - z);
            if (d < bd) ((bd = d), (best = q));
          }
        }
    return [best, bd];
  }

  // a bundle thrown from the mass onto the figure at p (its frame), and strands crawling off from where it lands
  throw(p: number[], n: number[]) {
    const H = this.human,
      r = this.rw;
    const a = H.toWorld(p, [0, 0, 0]),
      nw = H.dirToWorld(n, [0, 0, 0]);
    const d = Math.hypot(a[0] - this.pos.x, a[1] - this.pos.y, a[2] - this.pos.z);
    const strands: Strand[] = [];
    const ns = 3 + Math.floor(r() * 3);
    const tw = r() < 0.5 ? 1 : -1;
    for (let k = 0; k < ns; k++)
      strands.push({ th: (k / ns) * Math.PI * 2 + r() * 0.7, tw: (r() < 0.8 ? tw : -tw) * (0.5 + 0.9 * r()), rho: 0.25 + 1.0 * r(), r: 0.003 + 0.005 * r() * r() + (k < 1 ? 0.004 : 0), ph: r() * 6.28, lag: r() });
    const eyes: number[][] = [];
    for (let e = 0; e < 1 + Math.floor(r() * 2); e++) eyes.push([0.3 + 0.45 * r(), 0.05 + 0.06 * r(), 0.6 + 0.8 * r()]);
    const dur = 0.5 + d / 1.3;
    const b: Bridge = { a, n: nw, t0: this.time, dur, R: 0.018 + 0.014 * r(), lift: 0.12 + 0.3 * Math.max(0, a[1] - this.pos.y) + 0.12 * r(), ph: r() * 6.28, strands, eyes };
    this.bridges.push(b);
    const land = this.time + dur * 0.96;
    // the figure's feet: tar runs out over the floor from where it is taken hold of
    if (p[1] < 0.2) for (let k = 0; k < 4; k++) this.later(land, a[0], a[2], r() * 6.28, 0.25 + 0.4 * r());
    const tree: Tree = { strands: [] };
    this.trees.push(tree);
    const ti = this.trees.length - 1;
    H.stain(p[0], p[1], p[2], land + 0.3, p[0], p[1], p[2], land + 0.3, wrap.reach * 1.5, wrap.film * 0.6);
    this.need(p[0], p[1], p[2], this.time);
    // off in all directions over the skin, mostly up it
    const m = 3 + Math.floor(r() * 3);
    const turn0 = r() * 6.28;
    for (let k = 0; k < m; k++) this.creep(ti, p, turn0 + (k / m) * 6.28 + (r() - 0.5) * 0.8, null, 0.35 + 0.65 * r(), 0.004 + 0.005 * r(), land + 0.15 * k);
  }
  // the figure's balls round a point are shell from t on
  need(x: number, y: number, z: number, t: number) {
    const B = figure().balls,
      bt = this.ballT;
    for (let b = 0; b < bt.length; b++) {
      if (bt[b] <= t) continue;
      const rr = B[b * 4 + 3] + 0.045;
      const dx = B[b * 4] - x,
        dy = B[b * 4 + 1] - y,
        dz = B[b * 4 + 2] - z;
      if (dx * dx + dy * dy + dz * dz < rr * rr) bt[b] = t;
    }
  }
  declare pending: { t: number; x: number; z: number; a: number; len: number }[];
  later(t: number, x: number, z: number, a: number, len: number) {
    (this.pending ??= []).push({ t, x, z, a, len });
  }

  // a strand over the skin from p (the figure's frame): toward tgt, or off at `turn` about the normal from the way up.
  // Laid out whole, with when its front gets to each point
  creep(ti: number, p0: number[], turn: number | null, tgt: number[] | null, len: number, r0: number, t0: number, web = 0, curl = 0) {
    const H = this.human,
      r = this.rw;
    const p = p0.slice(),
      n = [0, 0, 0];
    humanOnto(p, n);
    const dir = new Vector3(),
      nv = new Vector3(),
      w = new Vector3();
    nv.set(n[0], n[1], n[2]);
    // the way up, in the skin
    dir.set(0, 1, 0).addScaledVector(nv, -n[1]);
    if (dir.lengthSq() < 0.01) dir.set(1, 0, 0).addScaledVector(nv, -n[0]);
    dir.normalize();
    if (turn !== null) dir.applyAxisAngle(nv, turn);
    else if (tgt)
      dir
        .set(tgt[0] - p[0], tgt[1] - p[1], tgt[2] - p[2])
        .addScaledVector(nv, -dir.dot(nv))
        .normalize();
    const step = 0.03;
    const hand = r() < 0.5 ? 1 : -1;
    const wind = 0.25 + 0.5 * r(); // how much it winds round the limb it is on
    let bend = 0;
    const archAt = r() < 0.5 ? (0.15 + 0.7 * r()) * len : -10,
      archH = (0.004 + 0.013 * r()) * wrap.arch,
      archW = 0.05 + 0.07 * r();
    const reach = wrap.reach * (0.75 + 0.5 * r());
    const out: number[] = [];
    const wp = [0, 0, 0],
      lp = [0, 0, 0];
    let t = t0,
      lt = t0;
    const tree = this.trees[ti];
    const nk = Math.max(4, Math.round(len / step));
    for (let k = 0; k <= nk; k++) {
      humanOnto(p, n);
      nv.set(n[0], n[1], n[2]);
      dir.addScaledVector(nv, -dir.dot(nv));
      const sd = k * step;
      if (tgt) {
        // toward the bare place until nearly there, then on as it likes
        w.set(tgt[0] - p[0], tgt[1] - p[1], tgt[2] - p[2]);
        const far = w.length();
        w.addScaledVector(nv, -w.dot(nv)).normalize();
        if (far > 0.04) dir.addScaledVector(w, 0.45 * smooth(0.03, 0.15, far));
      } else {
        if (curl) {
          // a tendril: straight at first, curling in tighter to its tip
          dir.applyAxisAngle(nv, hand * curl * step * (0.2 + 1.7 * (sd / len) ** 2));
        } else {
          // round the limb, and a little up
          w.set(0, 1, 0)
            .cross(nv)
            .multiplyScalar(hand * wind * 0.12);
          dir.add(w).y += 0.03;
        }
      }
      dir.normalize();
      bend += (r() - 0.5) * 0.6 - bend * 0.22;
      dir.applyAxisAngle(nv, bend * (curl ? 0.1 : 0.3));
      const lift = archH * Math.exp(-(((sd - archAt) / archW) ** 2));
      const rad = r0 * (1 - 0.6 * (sd / (nk * step))) + 0.0012;
      const off = rad * 0.5 + lift;
      H.toWorld([p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off], wp);
      out.push(wp[0], wp[1], wp[2], rad, t);
      // what a later strand may start from, and the film it spreads
      const q = this.px.length;
      this.px.push(p[0]);
      this.py.push(p[1]);
      this.pz.push(p[2]);
      this.pt.push(t);
      this.ptree.push(ti);
      const key = (Math.floor(p[0] / 0.1) + 64) | ((Math.floor(p[1] / 0.1) + 64) << 8) | ((Math.floor(p[2] / 0.1) + 64) << 16);
      let c = this.pcell.get(key);
      if (!c) this.pcell.set(key, (c = []));
      c.push(q);
      if (k > 0) H.stain(lp[0], lp[1], lp[2], lt + 3, p[0], p[1], p[2], t + 3, reach, wrap.film);
      lp[0] = p[0];
      lp[1] = p[1];
      lp[2] = p[2];
      lt = t;
      this.need(p[0], p[1], p[2], t - 0.5);
      // slower as it gets longer
      t += step / (wrap.crawl * (0.5 + 0.5 * Math.exp(-sd / 0.45)) * (0.8 + 0.4 * r()));
      p[0] += dir.x * step;
      p[1] += dir.y * step;
      p[2] += dir.z * step;
      // (not into the floor)
      if (p[1] < 0.012) break;
    }
    // the corners of its walk rounded off
    const n5 = out.length / 5;
    for (let pass = 0; pass < 2; pass++) {
      const src = out.slice();
      for (let i = 1; i < n5 - 1; i++) for (let q = 0; q < 3; q++) out[i * 5 + q] = 0.25 * src[i * 5 - 5 + q] + 0.5 * src[i * 5 + q] + 0.25 * src[i * 5 + 5 + q];
    }
    tree.strands.push({ pts: new Float32Array(out), n: n5, t0, ph: r() * 6.28, web });
    this.stats.strands++;
  }

  // a strand lifts off the skin into the air and comes down somewhere else on it, or ends out there
  lift() {
    const H = this.human,
      r = this.rw,
      t = this.time;
    const N = this.px.length;
    let a = -1;
    for (let k = 0; k < 30; k++) {
      const q = Math.floor(r() * N);
      if (this.pt[q] > t) continue;
      if (this.py[q] < 0.5 * H.height && r() < 0.7) continue;
      a = q;
      break;
    }
    if (a < 0) return;
    const A = [this.px[a], this.py[a], this.pz[a]];
    const free = r() < 0.12;
    const head = A[1] > 0.8 * H.height;
    let B: number[] | null = null;
    if (!free)
      for (let k = 0; k < 40; k++) {
        const q = Math.floor(r() * N);
        if (this.pt[q] > t) continue;
        const d = Math.hypot(this.px[q] - A[0], this.py[q] - A[1], this.pz[q] - A[2]);
        if (d < (head ? 0.3 : 0.18) || d > (head ? 0.95 : 0.7)) continue;
        B = [this.px[q], this.py[q], this.pz[q]];
        break;
      }
    const nA = humanGrad(A[0], A[1], A[2], [0, 0, 0]).slice();
    const hgt = Math.min(0.4, 0.1 + 0.3 * r() * r() + (head ? 0.12 + 0.2 * r() : 0));
    const side = [r() - 0.5, 0.2 * (r() - 0.5), r() - 0.5];
    const P1 = [A[0] + nA[0] * hgt + side[0] * hgt, A[1] + nA[1] * hgt + hgt * 0.7, A[2] + nA[2] * hgt + side[2] * hgt];
    let P2: number[], P3: number[];
    if (B) {
      const nB = humanGrad(B[0], B[1], B[2], [0, 0, 0]);
      P2 = [B[0] + nB[0] * hgt * 0.9 - side[0] * hgt * 0.5, B[1] + nB[1] * hgt * 0.9 + hgt * 0.5, B[2] + nB[2] * hgt * 0.9 - side[2] * hgt * 0.5];
      P3 = [B[0] - nB[0] * 0.003, B[1] - nB[1] * 0.003, B[2] - nB[2] * 0.003];
    } else {
      // out, over, and hanging down
      const out = Math.min(hgt, 0.16);
      P1[1] = A[1] + nA[1] * out + out * 0.5;
      P2 = [A[0] + nA[0] * out * 1.6 + side[0] * out, A[1] + out * 0.2, A[2] + nA[2] * out * 1.6 + side[2] * out];
      P3 = [P2[0] + side[0] * 0.04, Math.max(0.05, A[1] - 0.25 - 0.5 * r()), P2[2] + side[2] * 0.04];
    }
    const pts = [[A[0] - nA[0] * 0.003, A[1] - nA[1] * 0.003, A[2] - nA[2] * 0.003], P1, P2, P3].map((q) => H.toWorld(q, [0, 0, 0]));
    const span = Math.hypot(pts[3][0] - pts[0][0], pts[3][1] - pts[0][1], pts[3][2] - pts[0][2]) + 2 * hgt;
    this.loops.push({ p: pts, r: 0.0025 + 0.0045 * r() * r(), t0: t, dur: 0.8 + span / 0.45, ph: r() * 6.28, free: !B, amp: 0.02 + 0.03 * r() });
  }

  // ---- the field
  declare ids: { id: number; gid: number; caps: number };
  G(rk: number) {
    return this.ids.gid + Math.min(0.95, rk);
  }
  skinCaps(emit: Emit) {
    super.skinCaps(emit);
    this.ids = { id: 5000, gid: 3000, caps: 0 };
    this.flush();
    this.emitFigure(emit);
    this.emitBridges(
      emit,
      () => this.ids.id++,
      () => this.ids.gid++,
      (rk) => this.G(rk),
    );
    this.ids.id += 1000;
    this.ids.gid += 1000;
    this.emitTrees(emit);
    this.emitLoops(emit);
    this.stats.caps = this.ids.caps;
  }
  // floor tar waiting for its time
  flush() {
    const t = this.time;
    if (this.pending?.length) {
      const keep = [];
      for (const q of this.pending) {
        if (q.t > t) keep.push(q);
        else this.runOut(q.x, q.z, q.a, q.len, 0.03);
      }
      this.pending = keep;
    }
  }
  // the figure's shell, where anything is on it
  emitFigure(emit: Emit) {
    const t = this.time,
      H = this.human;
    const a = [0, 0, 0];
    const B = figure().balls,
      bt = this.ballT;
    for (let b = 0; b < bt.length; b++) {
      if (bt[b] > t) continue;
      H.toWorld(B, a, b * 4);
      emit(a[0], a[1], a[2], B[b * 4 + 3] + MHF, a[0], a[1] + 0.002, a[2], B[b * 4 + 3] + MHF, 4000, 0.008, 0.004, 0);
    }
  }
  // the strands on the skin, tree by tree
  sink = 0; // a strand on the skin is taken into the film this long after it was laid, s (0: never)
  emitTrees(emit: Emit) {
    const t = this.time,
      I = this.ids;
    for (const tree of this.trees) {
      for (const s of tree.strands) {
        if (s.t0 > t) continue;
        const P = s.pts;
        let pr = 0;
        for (let i = 0; i < s.n; i++) {
          const o = i * 5;
          if (P[o + 4] > t) break;
          // the tip a tapering finger, a little swollen behind its end
          const age = t - P[o + 4];
          const g = smooth(0, 0.9, age) * (this.sink ? 1 - smooth(this.sink, this.sink + 18, age) : 1);
          const rr = P[o + 3] * g * (1 + 0.5 * Math.exp(-(((age - 0.5) / 0.3) ** 2)) * (1 - g * 0.5)) * (1 + alien.beads * Math.sin(i * 0.4 + s.ph - t * alien.flow * 0.6));
          if (i > 0 && Math.max(rr, pr) > 0.0009) {
            // (webbed to its neighbours where a fan of them sets off)
            const kk = (tree.k ?? 0.012) + (s.web ? s.web * Math.exp(-i * 0.6) : 0);
            emit(P[o - 5], P[o - 4], P[o - 3], Math.max(pr, 0.0005), P[o], P[o + 1], P[o + 2], Math.max(rr, 0.0005), I.id, kk, this.G(kk), 0, true);
            I.caps++;
          }
          pr = rr;
        }
        I.id++;
      }
      I.gid++;
    }
  }
  // the loops
  emitLoops(emit: Emit) {
    const t = this.time,
      I = this.ids;
    const q0 = [0, 0, 0],
      q1 = [0, 0, 0];
    for (const L of this.loops) {
      const v = Math.min(1, (t - L.t0) / L.dur);
      if (v <= 0) continue;
      const M = 32;
      const front = (1 - (1 - v) ** 2) * 1.08;
      let pr = 0;
      // (its shell in longer pieces than the strand itself: a chord every four, fat enough to hold the bow between)
      const h0 = [0, 0, 0];
      let hi = -1;
      for (let i = 0; i <= M; i++) {
        const u = i / M;
        if (u > front) break;
        bez(L.p, u, q1);
        // it sways, most in its middle (or at its free end)
        const sw = L.amp * (L.free ? u * u : Math.sin(Math.PI * u));
        q1[0] += sw * Math.sin(t * 0.7 + L.ph + u * 2);
        q1[1] += sw * 0.5 * Math.sin(t * 0.9 + L.ph * 2);
        q1[2] += sw * Math.cos(t * 0.6 + L.ph + u * 2);
        const tip = smooth(0, 0.1, front - u);
        // thinner in the middle; a drop at a free end
        let rr = L.r * (0.55 + 0.45 * Math.abs(2 * u - 1) ** 1.5) * tip * (1 + alien.beads * Math.sin(u * 14 + L.ph - t * alien.flow));
        if (L.free) rr = L.r * (1 - 0.6 * u) * tip + (v >= 1 ? 0.005 * Math.exp(-(((1 - u) / 0.06) ** 2)) : 0);
        if (i > 0 && Math.max(rr, pr) > 0.0009) {
          emit(q0[0], q0[1], q0[2], Math.max(pr, 0.0005), q1[0], q1[1], q1[2], Math.max(rr, 0.0005), I.id, 0.014, this.G(0.02), 0, true);
          I.caps++;
        }
        if (hi < 0) ((h0[0] = q1[0]), (h0[1] = q1[1]), (h0[2] = q1[2]), (hi = i));
        else if (i - hi === 4 || i === M || (i + 1) / M > front) {
          emit(h0[0], h0[1], h0[2], 0.012 + MH, q1[0], q1[1], q1[2], 0.012 + MH, I.id, 0.01, 0.004, 0);
          I.caps++;
          h0[0] = q1[0];
          h0[1] = q1[1];
          h0[2] = q1[2];
          hi = i;
        }
        q0[0] = q1[0];
        q0[1] = q1[1];
        q0[2] = q1[2];
        pr = rr;
      }
      I.id++;
      I.gid++;
    }
  }

  // the bundles through the air: strands round a curve from inside the mass to the skin, as the alien's legs are made
  emitBridges(emit: Emit, nextId: () => number, nextG: () => number, G: (rk: number) => number) {
    const t = this.time;
    const H = this.human;
    const M = 42;
    const P = new Float64Array((M + 1) * 3),
      arc = new Float64Array(M + 1),
      Nn = new Float64Array((M + 1) * 3),
      Bn = new Float64Array((M + 1) * 3),
      env = new Float64Array(M + 1),
      sp = new Float64Array((M + 1) * 4);
    const q = [0, 0, 0],
      loc = [0, 0, 0];
    for (const b of this.bridges) {
      const vis = Math.min(1, (t - b.t0) / b.dur);
      if (vis <= 0) continue;
      const grown = 1 - (1 - vis) ** 2;
      // once it has landed the mass pours over it, and it thins
      const thin = 1 - (1 - wrap.thin) * smooth(4, 40, t - b.t0 - b.dur);
      // from inside the mass, out and over, down onto the skin along its normal
      let ux = b.a[0] - this.pos.x,
        uy = b.a[1] - this.pos.y,
        uz = b.a[2] - this.pos.z;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const R0 = this.bodyR.rx;
      const sway = 0.03;
      const c0 = [this.pos.x + ux * R0 * 0.45, this.pos.y + Math.max(0, uy) * R0 * 0.3 + 0.03, this.pos.z + uz * R0 * 0.45];
      const c1 = [
        this.pos.x + ux * (R0 + 0.28) + sway * Math.sin(t * 0.7 + b.ph),
        this.pos.y + b.lift + uy * 0.25 + sway * 0.6 * Math.sin(t * 0.9 + b.ph * 2),
        this.pos.z + uz * (R0 + 0.28) + sway * Math.cos(t * 0.6 + b.ph),
      ];
      const c2 = [b.a[0] + b.n[0] * 0.2 + 0.6 * sway * Math.sin(t * 0.8 + b.ph * 3), b.a[1] + b.n[1] * 0.2 + 0.1 + b.lift * 0.3, b.a[2] + b.n[2] * 0.2 + 0.6 * sway * Math.cos(t * 0.75 + b.ph)];
      const c3 = [b.a[0] - b.n[0] * 0.004, b.a[1] - b.n[1] * 0.004, b.a[2] - b.n[2] * 0.004];
      const ctl = [c0, c1, c2, c3];
      for (let i = 0; i <= M; i++) {
        bez(ctl, i / M, q);
        P[i * 3] = q[0];
        P[i * 3 + 1] = q[1];
        P[i * 3 + 2] = q[2];
        arc[i] = i ? arc[i - 1] + Math.hypot(q[0] - P[i * 3 - 3], q[1] - P[i * 3 - 2], q[2] - P[i * 3 - 1]) : 0;
      }
      const total = arc[M];
      let nx = 0,
        ny = 1,
        nz = 0;
      for (let i = 0; i <= M; i++) {
        const a = Math.max(0, i - 1),
          c = Math.min(M, i + 1);
        let tx = P[c * 3] - P[a * 3],
          ty = P[c * 3 + 1] - P[a * 3 + 1],
          tz = P[c * 3 + 2] - P[a * 3 + 2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        const d = nx * tx + ny * ty + nz * tz;
        nx -= d * tx;
        ny -= d * ty;
        nz -= d * tz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        Nn[i * 3] = nx;
        Nn[i * 3 + 1] = ny;
        Nn[i * 3 + 2] = nz;
        Bn[i * 3] = ty * nz - tz * ny;
        Bn[i * 3 + 1] = tz * nx - tx * nz;
        Bn[i * 3 + 2] = tx * ny - ty * nx;
        env[i] = 0;
      }
      const wf = Math.min(0.16, 0.05 + total * 0.12);
      const id0 = nextId();
      for (const S of b.strands) {
        const lag = 0.1 * S.lag;
        const vk = grown >= 1 ? 1 : Math.max(0, (grown - lag) / (1 - lag));
        for (let i = 0; i <= M; i++) {
          const a = arc[i];
          let fr = 1;
          if (vk < 1) {
            const uu = (vk * (total + wf) - a) / wf;
            fr = uu <= 0 ? 0 : uu >= 1 ? 1 : Math.sqrt(uu * (2 - uu));
          }
          const behind = grown * (total + wf) - a;
          const conv = grown >= 1 ? 1 : 1 - (1 - smooth(0, 0.3, behind)) * (1 - smooth(0.93, 1, grown));
          // fanning out of the mass, and splaying over the skin where it lands
          const toEnd = total - a;
          let open = S.rho * (1 + 1.4 * Math.exp(-((a / 0.2) ** 2)) + 1.6 * Math.exp(-((toEnd / 0.09) ** 2)));
          for (const e of b.eyes) {
            const w = (a - e[0] * total) / e[1];
            open += alien.part * e[2] * Math.exp(-w * w * 2) * S.rho;
          }
          open = Math.min(open, 3.2) * conv;
          const rs = S.r * thin * fr * (1 + alien.beads * Math.sin(a * 18 + S.ph - t * alien.flow)) * (1 + 0.6 * Math.exp(-a / 0.15)) * (1 - 0.35 * smooth(0.15, 0, toEnd));
          const th = S.th + S.tw * alien.twist * a;
          const off = open * b.R;
          const cs = Math.cos(th) * off,
            sn = Math.sin(th) * off;
          let x = P[i * 3] + Nn[i * 3] * cs + Bn[i * 3] * sn,
            y = P[i * 3 + 1] + Nn[i * 3 + 1] * cs + Bn[i * 3 + 1] * sn,
            z = P[i * 3 + 2] + Nn[i * 3 + 2] * cs + Bn[i * 3 + 2] * sn;
          // not through the skin: the end of it lies on it
          if (toEnd < 0.16) {
            H.toLocal([x, y, z], loc);
            const dd = humanDist(loc[0], loc[1], loc[2]);
            const want = rs * 0.5;
            if (dd < want) {
              x += b.n[0] * (want - dd);
              y += b.n[1] * (want - dd);
              z += b.n[2] * (want - dd);
            }
          }
          sp[i * 4] = x;
          sp[i * 4 + 1] = y;
          sp[i * 4 + 2] = z;
          sp[i * 4 + 3] = rs;
          if (rs > 0.001) env[i] = Math.max(env[i], off + rs);
        }
        const id = nextId();
        for (let i = 1; i <= M; i++) {
          const o = i * 4,
            p = o - 4;
          if (Math.max(sp[o + 3], sp[p + 3]) < 0.0012) continue;
          const kb = 0.03 * Math.exp(-arc[i] / 0.15) + alien.web;
          emit(sp[p], sp[p + 1], sp[p + 2], Math.max(sp[p + 3], 0.0005), sp[o], sp[o + 1], sp[o + 2], Math.max(sp[o + 3], 0.0005), id, kb, G(0.13 * Math.exp(-arc[i] / 0.14) + 0.015), arc[i], true);
        }
      }
      // the shell round them, in pieces of three
      for (let i = 3; i <= M; i += 3) {
        const e = Math.max(env[i], env[i - 1], env[i - 2], env[i - 3]);
        if (e < 0.002) continue;
        emit(P[i * 3 - 9], P[i * 3 - 8], P[i * 3 - 7], e + MH + 0.006, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], e + MH + 0.006, id0, 0.2 * Math.exp(-arc[i] / 0.22) + 0.02, 0.004, arc[i]);
      }
      nextG();
    }
  }
}

// a point on a cubic curve
export function bez(c: number[][], u: number, out: number[]) {
  const v = 1 - u;
  const b0 = v * v * v,
    b1 = 3 * v * v * u,
    b2 = 3 * v * u * u,
    b3 = u * u * u;
  for (let d = 0; d < 3; d++) out[d] = b0 * c[0][d] + b1 * c[1][d] + b2 * c[2][d] + b3 * c[3][d];
  return out;
}
