// Puddle (puddle.html): no mass comes to the figure. Tar seeps out from under it into a puddle, heaps up against its
// foot, and throws ropes up onto it.
//
// A rope is a path laid out whole when it starts, with the time its tip gets to each point (as wrap.ts's strands are).
// What shapes it is the figure's field of distances alone, and one rule: it cannot bend tighter than a few of its own
// radii. So it is always in one of three ways of going:
//   crawling  on the skin, up to the height it is after and then round the figure. Thick, it cannot follow a hollow
//             (the waist, the neck) and spans it, taut; thin, it lies in every fold
//   thrown    it gathers, then leaves the skin and sails out on its own way, sagging a little
//   seeking   it turns back in toward the skin, as tightly as it can, and comes down along it
// and where it comes down it sets off crawling again. Loops are what that leaves in the air.
// Along it grows the rest: thinner ropes off its crawling stretches, a fan of fine strands webbed together where it
// lands, strings from its loops down to the skin, drops hanging off them. The film on the skin spreads from wherever
// any of it touches, and strands are sent to what is still bare (wrap.ts), until the figure is taken.
import { Vector3 } from "three";
import { mulberry32, smooth } from "./creature.ts";
import { alien, AlienCreature } from "./alien.ts";
import { figure, humanCast, humanDist, humanGrad, humanOnto } from "./human.ts";
import type { Emit } from "./skin.ts";
import { ground } from "./terrain.ts";
import { MH, wrap, WrapCreature } from "./wrap.ts";

export const puddle = {
  rate: 1, // how fast it all goes
  size: 0.75, // how far the puddle runs out from the figure's foot, m
  ropes: 15, // thrown up out of the puddle
  gap: 3.2, // s between them
  first: 4, // when the first goes, s
  stiff: 9, // a rope cannot bend tighter than this many of its radii
  fling: 1, // how readily they throw themselves off the skin
  far: 1, // and how far out
  thick: 1,
  sway: 1, // what is in the air moves
  strings: 1, // from the loops to the skin
  drips: 1,
};

const CRAWL = 0,
  FLY = 1,
  SEEK = 2;
const DS = 0.02; // between a rope's points, m
const PT = 7; // a point: x, y, z (world), radius, when its tip gets there, how far off the skin, how far along
const MAXP = 512;

type Drip = { i: number; len: number; r: number; ph: number; t0: number };
// (spans: its stretches through the air, from point a to b, and how far each is pulled tight once it has landed;
// root: the point of another rope it hangs from, moved with it; disp: how far its own points are from where they
// were laid, as last drawn)
type Rope = {
  pts: Float32Array;
  n: number;
  t0: number;
  ph: number;
  strands: number;
  tw: number;
  depth: number;
  eyes: number[][];
  drips: Drip[];
  spans: number[][];
  root?: { rope: Rope; i: number };
  disp: Float32Array;
  keep: Uint8Array;
};
type RopeOpt = { len: number; r: number; t0: number; aim: number; hand: number; depth: number; ti: number; mode: number; fly: number; v0?: number; rhoS?: number; root?: { rope: Rope; i: number } };
type Mound = { x: number; y: number; z: number; r: number; t0: number; ph: number };

// distance to the figure and the way out from it (into n), anywhere: its baked field near it, and beyond what that
// field knows (it is kept to 16 cm) the nearest of the balls inside it
const nb = [0, 0, 0];
function field(x: number, y: number, z: number, n: number[]) {
  const d = humanDist(x, y, z);
  if (d < 0.09) {
    humanGrad(x, y, z, n);
    return d;
  }
  const B = figure().balls;
  let bd = 1e9,
    bi = 0;
  for (let b = 0; b < B.length; b += 4) {
    const dd = Math.hypot(x - B[b], y - B[b + 1], z - B[b + 2]) - B[b + 3];
    if (dd < bd) ((bd = dd), (bi = b));
  }
  nb[0] = x - B[bi];
  nb[1] = y - B[bi + 1];
  nb[2] = z - B[bi + 2];
  const l = Math.hypot(nb[0], nb[1], nb[2]) || 1;
  const f = smooth(0.09, 0.14, d);
  if (f < 1) {
    humanGrad(x, y, z, n);
    n[0] += (nb[0] / l - n[0]) * f;
    n[1] += (nb[1] / l - n[1]) * f;
    n[2] += (nb[2] / l - n[2]) * f;
    const m = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= m;
    n[1] /= m;
    n[2] /= m;
    return d;
  }
  n[0] = nb[0] / l;
  n[1] = nb[1] / l;
  n[2] = nb[2] / l;
  return Math.max(d, bd);
}

// dir turned toward want, by no more than max rad (and with ease, by no more than that part of what is left to turn)
function turn(dir: Vector3, want: Vector3, max: number, ease = 1) {
  const c = Math.min(1, Math.max(-1, dir.dot(want)));
  const a = Math.acos(c);
  if (a < 1e-4) return;
  max = Math.min(max, a * ease);
  if (a > 3.0) {
    // (straight back: any way round)
    dir.x += 0.1 * want.z;
    dir.y += 0.1;
    dir.z -= 0.1 * want.x;
    dir.normalize();
    return;
  }
  const f = Math.min(1, max / a);
  const s = Math.sin(a);
  dir
    .multiplyScalar(Math.sin((1 - f) * a) / s)
    .addScaledVector(want, Math.sin(f * a) / s)
    .normalize();
}

export class PuddleCreature extends WrapCreature {
  declare ropes: Rope[];
  declare mounds: Mound[];
  declare plan: { t: number; a: number; out: number; aim: number; len: number; r: number; hand: number }[];
  declare thrown: number;
  declare foot: number[]; // the middle of the figure's foot on the floor, world
  declare footR: (a: number) => number; // how far the foot reaches from there, that way round

  build() {
    this.setup();
    const H = this.human;
    this.arrived = 0;
    // (the fine strands on the skin go into the film once it has spread from them: black on black, they only cost)
    this.sink = 40;
    this.ropes = [];
    this.mounds = [];
    this.thrown = 0;
    AlienCreature.prototype.build.call(this);
    // nothing of the walker is left: its body is a pea inside the figure's chest, only there to carry the grid
    this.legs = [];
    this.feet = [];
    this.hairs = [];
    this.roots = [];
    this.chains = [];
    this.lobes = [];
    this.drips = [];
    this.crawl = [];
    this.bodyR.rx = this.bodyR.ry = this.bodyR.rz = 0.03;
    const mid = H.toWorld(H.middle(1.15, [0, 0, 0]), [0, 0, 0]);
    this.pos.set(mid[0], mid[1], mid[2]);
    this.vel.set(0, 0, 0);
    this.jig.set(0, 0, 0);
    this.q.identity();
    this.pool();
  }

  // all of it from the start, differently
  declare round: number;
  again() {
    this.round = (this.round ?? 0) + 1;
    this.human.reset();
    this.trees = [];
    this.loops = [];
    this.px = [];
    this.py = [];
    this.pz = [];
    this.pt = [];
    this.ptree = [];
    this.pcell = new Map();
    this.ballT.fill(1e9);
    this.stats = { strands: 0, caps: 0 };
    this.acc = 0;
    this.ropes = [];
    this.mounds = [];
    this.thrown = 0;
    this.time = 0;
    this.strokes.length = 0;
    this.pending = [];
    this.rw = mulberry32(90210 + 7919 * this.round);
    this.pool();
  }

  // the puddle: tar out from under the foot, and heaps of it against the foot
  spill() {
    const H = this.human,
      r = this.rw;
    const c = H.middle(0.03, [0, 0, 0]);
    this.foot = H.toWorld([c[0], 0, c[2]], [0, 0, 0]);
    // the foot's outline: cast in from outside at every angle
    const NA = 48;
    const rb = new Float32Array(NA);
    const p = [0, 0, 0],
      n = [0, 0, 0];
    for (let i = 0; i < NA; i++) {
      const a = (i / NA) * Math.PI * 2;
      rb[i] = humanCast([c[0] + Math.cos(a) * 0.9, 0.03, c[2] + Math.sin(a) * 0.9], [-Math.cos(a), 0, -Math.sin(a)], p) ? Math.hypot(p[0] - c[0], p[2] - c[2]) : 0.2;
    }
    this.footR = (a: number) => {
      const f = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * NA;
      const i = Math.floor(f) % NA;
      return rb[i] + (rb[(i + 1) % NA] - rb[i]) * (f - Math.floor(f));
    };
    const W = (a: number, rad: number, out: number[]) => H.toWorld([c[0] + Math.cos(a) * rad, 0, c[2] + Math.sin(a) * rad], out);
    const q0 = [0, 0, 0],
      q1 = [0, 0, 0];
    // it seeps out from under the foot all round, then runs on in tongues that fork
    for (let i = 0; i < NA; i++) {
      const a = (i / NA) * Math.PI * 2;
      W(a, rb[i] - 0.04, q0);
      W(a, rb[i] + 0.1 + 0.06 * r(), q1);
      const t0 = 0.2 + 1.2 * r();
      this.strokes.push({ ax: q0[0], az: q0[2], bx: q1[0], bz: q1[2], wa: 0.07, wb: 0.05 + 0.03 * r(), t0, t1: t0 + 2.5 + 2 * r() });
    }
    const NT = 17;
    for (let i = 0; i < NT; i++) {
      const a = ((i + r() * 0.7) / NT) * Math.PI * 2;
      W(a, this.footR(a) + 0.04, q0);
      // (the angle in the world: the figure is turned)
      W(a, this.footR(a) + 0.3, q1);
      const aw = Math.atan2(q1[2] - q0[2], q1[0] - q0[0]);
      const t0 = 1 + 3 * r();
      const len = puddle.size * (0.45 + 0.75 * r());
      const sp = 0.07 + 0.05 * r();
      // quick out of the foot, slower and slower
      const arrive = (s: number) => t0 + s / sp + ((s / 0.45) ** 2 * 5) / (sp / 0.09);
      this.rivulet(q0[0], q0[2], aw + (r() - 0.5) * 0.5, 0.075 + 0.06 * r(), len, 0, 0, arrive, r);
    }
    // heaps of it against the foot
    const NM = 10;
    for (let i = 0; i < NM; i++) {
      const a = ((i + r()) / NM) * Math.PI * 2;
      W(a, this.footR(a) + 0.02 + 0.07 * r(), q0);
      this.mounds.push({ x: q0[0], y: ground(q0[0], q0[2]), z: q0[2], r: 0.08 + 0.07 * r(), t0: 1.5 + 5 * r(), ph: r() * 6.28 });
    }
  }

  // the puddle, and what is to come out of it when
  pool() {
    this.spill();
    const H = this.human,
      r = this.rw;
    const c = H.middle(0.03, [0, 0, 0]);
    const p = [0, 0, 0],
      n = [0, 0, 0];
    // it wets the foot, from the floor up: where the film and the first strands start
    const ti = this.tree();
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5 * r()) / 16) * Math.PI * 2;
      if (!humanCast([c[0] + Math.cos(a) * 0.9, 0.02 + 0.02 * r(), c[2] + Math.sin(a) * 0.9], [-Math.cos(a), 0, -Math.sin(a)], p)) continue;
      humanOnto(p, n);
      const t0 = 3 + 5 * r();
      H.stain(p[0], p[1], p[2], t0, p[0], p[1], p[2], t0, 0.13, wrap.film * 0.7);
      this.mark(p, t0, ti);
      this.need(p[0], p[1], p[2], 0);
    }
    // the ropes: round the figure by the golden angle, the first to its hips and the later ones higher
    this.plan = [];
    const a0 = 1.9 + r();
    let t = puddle.first;
    for (let i = 0; i < puddle.ropes; i++) {
      const u = i / Math.max(1, puddle.ropes - 1);
      const aim = H.height * Math.min(1.02, 0.3 + 0.75 * Math.pow(u, 0.8) + 0.12 * (r() - 0.5));
      this.plan.push({ t, a: a0 + i * 2.39996 + (r() - 0.5) * 0.5, out: 0.02 + 0.12 * r() * r(), aim, len: aim + 0.7 + 1.1 * r(), r: (0.007 + 0.007 * r()) * puddle.thick, hand: r() < 0.5 ? 1 : -1 });
      t += puddle.gap * (0.65 + 0.7 * r());
    }
  }

  tree() {
    this.trees.push({ strands: [] });
    return this.trees.length - 1;
  }
  // a point of a strand on the skin (the figure's frame): what a later strand may start from
  mark(p: number[], t: number, ti: number) {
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
  }

  step(dt: number) {
    dt *= puddle.rate;
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    while (this.thrown < this.plan.length && t >= this.plan[this.thrown].t - 1.6) this.trunk(this.plan[this.thrown++]);
    // (late, and slowly: the ropes have the figure long before the skin is all taken)
    if (t > 35 && this.px.length) this.fill(dt * 0.35);
    this.human.sync(t);
  }

  // a rope out of the puddle: the tar heaps up where it will leave, then it goes
  trunk(P: { t: number; a: number; out: number; aim: number; len: number; r: number; hand: number }) {
    const H = this.human,
      r = this.rw;
    const c = H.middle(0.03, [0, 0, 0]);
    const rad = this.footR(P.a) + P.out;
    const p = [c[0] + Math.cos(P.a) * rad, -0.012, c[2] + Math.sin(P.a) * rad];
    const w = H.toWorld(p, [0, 0, 0]);
    this.mounds.push({ x: w[0], y: ground(w[0], w[2]), z: w[2], r: 0.07 + P.r * 2.5, t0: P.t - 1.6, ph: r() * 6.28 });
    // some climb straight up the foot
    if (r() < 0.35) {
      const q = [0, 0, 0],
        n = [0, 0, 0];
      if (humanCast([c[0] + Math.cos(P.a) * 0.9, 0.02, c[2] + Math.sin(P.a) * 0.9], [-Math.cos(P.a), 0, -Math.sin(P.a)], q)) {
        humanOnto(q, n);
        const up = new Vector3(n[2] * P.hand * 0.3, 1, -n[0] * P.hand * 0.3);
        this.rope(q, up, { len: P.len, r: P.r, t0: P.t, aim: P.aim, hand: P.hand, depth: 0, ti: this.tree(), mode: CRAWL, fly: 0 });
        return;
      }
    }
    // up, leaning in to the figure and round it
    const d = new Vector3(-Math.cos(P.a) * (0.2 + 0.3 * r()) - Math.sin(P.a) * P.hand * 0.4 * r(), 1, -Math.sin(P.a) * (0.2 + 0.3 * r()) + Math.cos(P.a) * P.hand * 0.4 * r());
    this.rope(p, d, { len: P.len, r: P.r, t0: P.t, aim: P.aim, hand: P.hand, depth: 0, ti: this.tree(), mode: FLY, fly: 0.08 + 0.25 * r(), v0: 1.3 });
  }

  // a rope from p (the figure's frame) setting off along d: laid out whole, and what grows from it with it
  rope(p0: number[], d0: Vector3, o: RopeOpt) {
    const H = this.human,
      r = this.rw;
    const p = p0.slice(),
      n = [0, 0, 0];
    const dir = d0.clone().normalize();
    const nv = new Vector3(),
      w = new Vector3(),
      want = new Vector3(),
      kick = dir.clone();
    let mode = o.mode,
      fly = o.fly;
    const nk = Math.max(6, Math.round(o.len / DS));
    const wind = 0.2 + 0.5 * r();
    // some end in the air, hanging
    const loose = o.depth === 1 && r() < 0.1;
    let hang = false;
    let rhoS = o.rhoS ?? (0.09 + 0.2 * r()) * puddle.far;
    // (in the air it goes in an arc, about this)
    const swirl = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    let arc = (r() < 0.5 ? 1 : -1) * (0.6 + 2.4 * r());
    let lam = 0.1 + 0.25 * r(); // how gently it comes round, seeking
    const spans: number[][] = [];
    let spanA = o.mode === CRAWL ? -1 : 0;
    // (and never quite evenly: it wavers as it goes, a thin one more)
    let wb1 = 0,
      wb2 = 0;
    const waver = 5 * Math.min(2, Math.max(0.6, Math.sqrt(0.006 / o.r)));
    let bend = 0,
      t = o.t0,
      flings = 0,
      sinceLand = 0,
      crawled = 0,
      v0 = o.v0 ?? 1;
    const maxFl = o.depth === 0 ? 3 : o.depth === 1 ? 2 : 0;
    const W: number[] = [],
      L: number[] = [],
      lands: number[] = [];
    const lp = [0, 0, 0],
      wp = [0, 0, 0];
    let lt = t,
      lon = false;
    // (it goes on past its length until it has come down; one that has been in the air too long gives up and hangs)
    let until = 0,
      air = 0;
    for (let k = 0; (k <= nk || k < until) && k < MAXP - 1; k++) {
      const s = k * DS,
        u = Math.min(1, s / o.len);
      const rad = o.r * (0.25 + 0.75 * Math.pow(1 - u, 0.8)) + 0.0008;
      const d = field(p[0], p[1], p[2], n);
      nv.set(n[0], n[1], n[2]);
      const rest = rad * 0.45;
      const on = d < rest + 0.006;
      if (mode !== CRAWL && on && k > 3 && !hang) {
        mode = CRAWL;
        lands.push(k);
        sinceLand = 0;
        if (spanA >= 0 && k - spanA > 3) spans.push([spanA, k, 0, t, 0.05]);
        spanA = -1;
      }
      if (mode === FLY && !hang) {
        fly -= DS;
        if (fly <= 0) mode = SEEK;
      }
      if (mode === CRAWL) air = 0;
      else if (!hang) {
        air += DS;
        until = Math.min(k + 2, nk + 150);
        if (air > 1.3 && mode === SEEK && o.depth < 2) {
          hang = true;
          mode = FLY;
          kick.copy(dir);
          until = Math.max(until, k + 22);
        }
      }
      H.toWorld(p, wp);
      W.push(wp[0], wp[1], wp[2], rad, t, Math.max(0, d - rest), s);
      L.push(p[0], p[1], p[2]);
      // where it lies on the skin the film spreads from it, wider from a thicker one, and later strands may start
      if (on) {
        if (lon) H.stain(lp[0], lp[1], lp[2], lt + 4, p[0], p[1], p[2], t + 4, Math.min(0.06, wrap.reach * (0.8 + rad / 0.008)), wrap.film);
        if ((k & 1) === 0) this.mark(p, t, o.ti);
      }
      lon = on;
      lp[0] = p[0];
      lp[1] = p[1];
      lp[2] = p[2];
      lt = t;
      if (d < 0.05) this.need(p[0], p[1], p[2], t - 0.5);

      // ---- which way now, and how tightly it may turn to it
      let rho: number, v: number;
      // its way along the skin (or what would be, out here)
      w.copy(dir).addScaledVector(nv, -dir.dot(nv));
      if (w.lengthSq() < 1e-4) w.set(0, 1, 0).addScaledVector(nv, -n[1]);
      w.normalize();
      if (mode === CRAWL) {
        // up and round the figure to the height it is after, then only round it; wandering as it goes
        const cl = smooth(o.aim, o.aim - 0.25, p[1]);
        want.copy(w);
        want.x += n[2] * o.hand * wind * (1.3 - 0.75 * cl);
        want.z -= n[0] * o.hand * wind * (1.3 - 0.75 * cl);
        want.y += 0.4 * cl;
        want.addScaledVector(nv, -want.dot(nv)).normalize();
        bend += (r() - 0.5) * 0.3 - bend * 0.08;
        want.applyAxisAngle(nv, bend * 0.9);
        // and held to the skin
        want.addScaledVector(nv, -0.9 * Math.min(1, Math.max(-1, (d - rest) / 0.03))).normalize();
        rho = puddle.stiff * rad;
        v = wrap.crawl * (o.depth === 0 ? 1.5 : 1.2) * (0.45 + 0.55 * Math.exp(-crawled / 0.7)) * (0.8 + 0.4 * r());
        crawled += DS;
        sinceLand += DS;
        const left = o.len - s;
        if (loose && u > 0.72) {
          // off the skin for good: out, over, and down
          hang = true;
          mode = FLY;
          kick
            .copy(w)
            .multiplyScalar(0.5)
            .addScaledVector(nv, 0.7 + 0.5 * r());
          kick.y += 0.3;
          kick.normalize();
        } else if (flings < maxFl && sinceLand > 0.16 && left > 0.45 && p[1] > 0.22 * H.height && r() < (puddle.fling * DS * (0.6 + 1.2 * smooth(0.45, 0.8, p[1] / H.height))) / (o.depth === 0 ? 0.38 : 0.5)) {
          // it throws itself off: out from the skin, on the way it was going and up, further about the head
          flings++;
          mode = FLY;
          spanA = k;
          lam = 0.14 + 0.3 * r();
          const head = p[1] > 0.72 * H.height ? 1 : 0;
          fly = Math.min(0.6, (0.14 + 0.42 * r() * (1 + 0.6 * head)) * puddle.far, left * 0.3);
          rhoS = Math.min(0.32, (0.09 + 0.2 * r()) * puddle.far * (1 + 0.4 * head));
          swirl.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
          arc = (r() < 0.5 ? 1 : -1) * (0.6 + 2.4 * r());
          kick
            .copy(w)
            .multiplyScalar(0.7)
            .addScaledVector(nv, 0.45 + 0.7 * r());
          kick.y += 0.1 + 0.35 * r() + 0.45 * smooth(0.5, 0.8, p[1] / H.height);
          // (and aside)
          const sd = (r() - 0.5) * 0.7;
          kick.x += (n[1] * w.z - n[2] * w.y) * sd;
          kick.y += (n[2] * w.x - n[0] * w.z) * sd;
          kick.z += (n[0] * w.y - n[1] * w.x) * sd;
          kick.normalize();
          // gathering itself first
          t += 0.3 + 0.5 * r();
          v0 = 1;
        }
      } else if (mode === FLY) {
        // on its own way, sagging
        kick.applyAxisAngle(swirl, arc * DS);
        arc *= Math.exp(-DS / 0.22);
        kick.y -= DS * (hang ? 9 : 0.35);
        kick.normalize();
        want.copy(kick);
        rho = 0.05 + rad * 4;
        v = (hang ? 0.35 : 1.05) * v0;
      } else {
        // back to the skin: straight at it from far off, along it as it comes near
        const a = Math.min(1, Math.max(0.12, (d - rest) / 0.1));
        want.copy(w).multiplyScalar(1 - a + 0.25);
        want.addScaledVector(nv, -a);
        want.x += n[2] * o.hand * 0.1;
        want.z -= n[0] * o.hand * 0.1;
        want.y -= 0.25 * a;
        want.normalize();
        rho = Math.max(rhoS, rad * 5);
        v = 0.8;
      }
      turn(dir, want, DS / rho, mode === SEEK ? DS / lam : 1);
      if (mode !== CRAWL) {
        wb1 += (r() - 0.5) * 0.5 - wb1 * 0.12;
        wb2 += (r() - 0.5) * 0.5 - wb2 * 0.12;
        dir.applyAxisAngle(nv, wb1 * waver * DS);
        w.crossVectors(dir, nv);
        if (w.lengthSq() > 1e-4) dir.applyAxisAngle(w.normalize(), wb2 * waver * DS);
        if (mode === FLY) kick.copy(dir);
      }
      t += DS / v;
      p[0] += dir.x * DS;
      p[1] += dir.y * DS;
      p[2] += dir.z * DS;
      // not through the skin, nor the floor
      const d2 = humanDist(p[0], p[1], p[2]);
      if (d2 < rest) {
        humanGrad(p[0], p[1], p[2], n);
        p[0] += n[0] * (rest - d2);
        p[1] += n[1] * (rest - d2);
        p[2] += n[2] * (rest - d2);
        const dn = dir.x * n[0] + dir.y * n[1] + dir.z * n[2];
        if (dn < 0) {
          dir.x -= n[0] * dn;
          dir.y -= n[1] * dn;
          dir.z -= n[2] * dn;
          dir.normalize();
        }
      }
      if (k > 4 && p[1] < rad * 0.5) {
        if (hang) break;
        p[1] = rad * 0.5;
        if (dir.y < 0) ((dir.y = 0), dir.normalize());
      }
    }
    const N = W.length / PT;
    // the corners of its walk rounded off
    for (let pass = 0; pass < 2; pass++) {
      const a = W.slice(),
        b = L.slice();
      for (let i = 1; i < N - 1; i++)
        for (let q = 0; q < 3; q++) {
          W[i * PT + q] = 0.25 * a[i * PT - PT + q] + 0.5 * a[i * PT + q] + 0.25 * a[i * PT + PT + q];
          L[i * 3 + q] = 0.25 * b[i * 3 - 3 + q] + 0.5 * b[i * 3 + q] + 0.25 * b[i * 3 + 3 + q];
        }
    }
    // a thick one is strands twisted together, parting here and there
    const strands = o.depth === 0 ? (o.r > 0.0115 ? 3 : o.r > 0.0085 ? 2 : 1) : 1;
    const eyes: number[][] = [];
    if (strands > 1) for (let e = 0; e < 2 + Math.floor(r() * 3); e++) eyes.push([(0.12 + 0.8 * r()) * N * DS, 0.04 + 0.07 * r(), 0.8 + 1.4 * r()]);
    const R: Rope = {
      pts: new Float32Array(W),
      n: N,
      t0: o.t0,
      ph: r() * 6.28,
      strands,
      tw: (r() < 0.5 ? 1 : -1) * (14 + 14 * r()),
      depth: o.depth,
      eyes,
      drips: [],
      spans,
      root: o.root,
      disp: new Float32Array(N * 3),
      keep: new Uint8Array(N),
    };
    // a stretch through the air is pulled tight once it has landed, some nearly straight, some left hanging loose:
    // as far as its chord clears the figure
    for (const sp of spans) {
      const [a, b] = sp;
      const want = r() < 0.5 ? 0.18 * r() : 0.4 + 0.55 * r();
      let f = 0;
      for (const tryF of [1, 0.75, 0.5, 0.25]) {
        let ok = true;
        for (let i = a + 2; i < b - 1 && ok; i++) {
          const u = (i - a) / (b - a);
          const x = L[i * 3] + (L[a * 3] + (L[b * 3] - L[a * 3]) * u - L[i * 3]) * tryF,
            y = L[i * 3 + 1] + (L[a * 3 + 1] + (L[b * 3 + 1] - L[a * 3 + 1]) * u - L[i * 3 + 1]) * tryF,
            z = L[i * 3 + 2] + (L[a * 3 + 2] + (L[b * 3 + 2] - L[a * 3 + 2]) * u - L[i * 3 + 2]) * tryF;
          if (humanDist(x, y, z) < 0.003 || y < 0.01) ok = false;
        }
        if (ok) {
          f = tryF;
          break;
        }
      }
      // (a short one may be taut, a tendon across a hollow; a long one stays a loop)
      const chord = Math.hypot(L[b * 3] - L[a * 3], L[b * 3 + 1] - L[a * 3 + 1], L[b * 3 + 2] - L[a * 3 + 2]);
      sp[2] = Math.min(f, want, 1 - 0.85 * smooth(0.2, 0.7, chord));
      // (a string hangs slacker than a rope)
      sp[4] = o.depth === 2 ? 0.1 + 0.1 * r() : 0.03 + 0.05 * r();
      // thinner in its middle than where it holds on
      for (let i = a + 1; i < b; i++) W[i * PT + 3] *= 0.5 + 0.5 * Math.abs((2 * (i - a)) / (b - a) - 1) ** 1.5;
    }
    // which of its points are drawn: where it runs nearly straight, pieces up to four points long do
    {
      const K = R.keep;
      K[0] = K[N - 1] = 1;
      for (const sp of spans) K[sp[0]] = K[sp[1]] = 1;
      const maxSpan = strands > 1 ? 2 : 4;
      let j = 0;
      for (let i = 1; i < N - 1; i++) {
        let ok = !K[i] && i + 1 - j <= maxSpan;
        const ax = W[j * PT],
          ay = W[j * PT + 1],
          az = W[j * PT + 2];
        const ex = W[i * PT + PT] - ax,
          ey = W[i * PT + PT + 1] - ay,
          ez = W[i * PT + PT + 2] - az;
        const l2 = ex * ex + ey * ey + ez * ez || 1;
        for (let q = j + 1; q <= i && ok; q++) {
          const px = W[q * PT] - ax,
            py = W[q * PT + 1] - ay,
            pz = W[q * PT + 2] - az;
          const u = (px * ex + py * ey + pz * ez) / l2;
          if (Math.hypot(px - ex * u, py - ey * u, pz - ez * u) > 0.0006 + 0.12 * W[q * PT + 3]) ok = false;
        }
        if (!ok) {
          K[i] = 1;
          j = i;
        }
      }
    }
    this.ropes.push(R);
    this.stats.strands++;
    const tA = (i: number) => W[i * PT + 4];
    const at = (i: number) => [L[i * 3], L[i * 3 + 1], L[i * 3 + 2]];
    // its way at a point, and the angle of that from the way up in the skin there (what creep() counts from)
    const way = (i: number, out: Vector3) => out.set(L[i * 3 + 3] - L[i * 3 - 3], L[i * 3 + 4] - L[i * 3 - 2], L[i * 3 + 5] - L[i * 3 - 1]).normalize();
    const heading = (i: number) => {
      const q = at(i);
      humanOnto(q, n);
      nv.set(n[0], n[1], n[2]);
      const up = new Vector3(0, 1, 0).addScaledVector(nv, -n[1]);
      if (up.lengthSq() < 0.01) up.set(1, 0, 0).addScaledVector(nv, -n[0]);
      up.normalize();
      way(i, w).addScaledVector(nv, -w.dot(nv)).normalize();
      return Math.atan2(nv.dot(up.clone().cross(w)), up.dot(w));
    };
    // where it came down: a fan of fine strands over the skin, webbed where they part
    for (const k of lands) {
      if (k < 1 || k > N - 2) continue;
      const h = heading(k);
      const m = o.depth === 0 ? 2 + Math.floor(r() * 3) : o.depth === 1 ? 2 : 1;
      for (let j = 0; j < m; j++) {
        const f = m > 1 ? j / (m - 1) - 0.5 : 0;
        this.creep(o.ti, at(k), h + f * 1.7 + (r() - 0.5) * 0.3, null, (o.depth === 2 ? 0.08 : 0.16) + 0.34 * r(), 0.002 + (o.depth === 0 ? 0.0045 : 0.003) * r(), tA(k) + 0.15 + 0.2 * j, 0.03, 5 + 12 * r());
      }
    }
    if (o.depth > 1) return R;
    // along it: thinner ropes and strands off where it crawls; strings and drops from where it is in the air
    let next = 0.1 + 0.15 * r();
    for (let i = 3; i < N - 3; i++) {
      next -= DS;
      if (next > 0) continue;
      const off = W[i * PT + 5],
        rad = W[i * PT + 3];
      if (off < 0.006) {
        const h = heading(i);
        const side = r() < 0.5 ? 1 : -1;
        if (o.depth === 0) {
          const q = at(i);
          way(i, w).applyAxisAngle(nv, side * (0.5 + 0.7 * r()));
          this.rope(q, w, { len: 0.45 + 0.9 * r(), r: rad * (0.36 + 0.22 * r()), t0: tA(i) + 0.5 + r(), aim: q[1] + (r() - 0.3) * 0.6, hand: side, depth: 1, ti: o.ti, mode: CRAWL, fly: 0 });
          next = 0.22 + 0.3 * r();
        } else {
          this.creep(o.ti, at(i), h + side * (0.4 + 0.7 * r()), null, 0.15 + 0.4 * r(), 0.0018 + 0.003 * r(), tA(i) + 0.4 + r(), 0, 4 + 12 * r());
          next = 0.25 + 0.35 * r();
        }
      } else if (off > 0.06) {
        const q = at(i);
        const x = r();
        if (x < 0.22 * puddle.strings) {
          // a string let down to the skin, some time after
          field(q[0], q[1], q[2], n);
          w.set(-n[0] * 0.6 + (r() - 0.5) * 0.9, -n[1] * 0.6 - 0.7 - 0.5 * r(), -n[2] * 0.6 + (r() - 0.5) * 0.9);
          this.rope(q, w, {
            len: off + 0.2 + 0.4 * r(),
            r: Math.min(rad * 0.6, 0.0016 + 0.0022 * r()),
            t0: tA(i) + 1.5 + 7 * r(),
            aim: 0,
            hand: side0(r),
            depth: 2,
            ti: o.ti,
            mode: SEEK,
            fly: 0,
            rhoS: 0.04 + 0.1 * r(),
            root: { rope: R, i },
          });
        } else if (x < 0.22 * puddle.strings + 0.25 * puddle.drips) {
          R.drips.push({ i, len: 0.04 + 0.2 * r() * r(), r: 0.002 + 0.0025 * r(), ph: r() * 6.28, t0: tA(i) + 2 + 10 * r() });
        }
        next = 0.07 + 0.14 * r();
      } else next = 0.04;
    }
    return R;
  }

  // ---- the field
  skinCaps(emit: Emit) {
    this.ids = { id: 5000, gid: 3000, caps: 0 };
    this.flush();
    this.emitFigure(emit);
    this.emitMounds(emit);
    this.emitRopes(emit);
    this.ids.id += 1000;
    this.ids.gid += 1000;
    this.emitTrees(emit);
    this.stats.caps = this.ids.caps;
  }

  emitMounds(emit: Emit) {
    const t = this.time,
      I = this.ids;
    for (const m of this.mounds) {
      const g = smooth(m.t0, m.t0 + 2.2, t);
      if (g <= 0) continue;
      const rr = m.r * g * (1 + 0.07 * Math.sin(t * 0.8 + m.ph));
      // (most of it under the floor: a low swelling)
      const y = m.y - rr * 0.74;
      emit(m.x, y, m.z, rr + MH, m.x, y + 0.002, m.z, rr + MH, I.id, 0.05, 0.004, 0);
      emit(m.x, y, m.z, rr, m.x, y + 0.002, m.z, rr, I.id, 0.03, this.G(0.07), 0, true);
      I.id++;
      I.caps += 2;
    }
    I.gid++;
  }

  private sx = new Float64Array(MAXP * 3);
  private sr = new Float64Array(MAXP);
  private sn = new Float64Array(MAXP * 3);
  private sb = new Float64Array(MAXP * 3);
  emitRopes(emit: Emit) {
    const t = this.time,
      I = this.ids;
    const X = this.sx,
      Rr = this.sr,
      Nn = this.sn,
      Bn = this.sb;
    const A = puddle.sway * 0.03;
    for (const R of this.ropes) {
      if (R.t0 > t) continue;
      const P = R.pts;
      let m = 0;
      while (m < R.n && P[m * PT + 4] <= t) m++;
      if (m < 2) continue;
      for (let i = 0; i < m; i++) {
        const o = i * PT;
        const age = t - P[o + 4],
          s = P[o + 6];
        // the tip a tapering finger, a little swollen behind its end; a thick one fills as the tar is drawn up it
        const g = smooth(0, 0.9, age);
        let rr = P[o + 3] * g * (1 + 0.5 * Math.exp(-(((age - 0.5) / 0.3) ** 2)) * (1 - g * 0.5));
        if (R.depth === 0) rr *= (0.6 + 0.4 * smooth(0, 35, age)) * (1 + 1.8 * Math.exp(-s / 0.1));
        rr *= 1 + (R.depth === 0 ? 1.6 : 1) * alien.beads * Math.sin(s * (R.depth === 0 ? 16 : 26) + R.ph - t * alien.flow);
        Rr[i] = rr;
        // what is in the air moves, as one with what is near it
        const x = P[o],
          y = P[o + 1],
          z = P[o + 2];
        const a = A * smooth(0.015, 0.3, P[o + 5]);
        X[i * 3] = x + a * Math.sin(t * 0.7 + y * 2.1 + x * 1.3);
        X[i * 3 + 1] = y + a * 0.5 * Math.sin(t * 0.9 + x * 2.3 + z * 1.1);
        X[i * 3 + 2] = z + a * Math.cos(t * 0.6 + y * 1.7 + z * 1.9);
      }
      // hung from another: its root goes where that one's point has gone, the rest of it less and less to its landing
      if (R.root) {
        const D = R.root.rope.disp,
          ri = R.root.i * 3;
        const e = R.spans.length ? R.spans[0][1] : R.n - 1;
        for (let i = 0; i < m && i < e; i++) {
          const f = 1 - i / e,
            o = i * PT;
          X[i * 3] += (P[o] + D[ri] - X[i * 3]) * f;
          X[i * 3 + 1] += (P[o + 1] + D[ri + 1] - X[i * 3 + 1]) * f;
          X[i * 3 + 2] += (P[o + 2] + D[ri + 2] - X[i * 3 + 2]) * f;
        }
      }
      // landed, a stretch through the air is drawn tight
      for (const sp of R.spans) {
        const [a, b, f0, tl, sag] = sp;
        if (b >= m || f0 <= 0) continue;
        const f = f0 * smooth(tl + 0.3, tl + 5.5, t);
        if (f <= 0) continue;
        const len = Math.hypot(X[b * 3] - X[a * 3], X[b * 3 + 1] - X[a * 3 + 1], X[b * 3 + 2] - X[a * 3 + 2]);
        for (let i = a + 1; i < b; i++) {
          const u = (i - a) / (b - a);
          for (let q = 0; q < 3; q++) X[i * 3 + q] += (X[a * 3 + q] + (X[b * 3 + q] - X[a * 3 + q]) * u - (q === 1 ? sag * len * 4 * u * (1 - u) : 0) - X[i * 3 + q]) * f;
        }
      }
      for (let i = 0; i < m; i++) for (let q = 0; q < 3; q++) R.disp[i * 3 + q] = X[i * 3 + q] - P[i * PT + q];
      const S = R.strands;
      if (S === 1) {
        let j = 0;
        for (let i = 1; i < m; i++) {
          if (!R.keep[i] && i < m - 1) continue;
          if (Math.max(Rr[i], Rr[j]) >= 0.0009) {
            emit(X[j * 3], X[j * 3 + 1], X[j * 3 + 2], Math.max(Rr[j], 0.0005), X[i * 3], X[i * 3 + 1], X[i * 3 + 2], Math.max(Rr[i], 0.0005), I.id, 0.012, this.G(0.016), P[i * PT + 6], true);
            I.caps++;
          }
          j = i;
        }
        I.id++;
      } else {
        // a frame carried along it, for the strands to turn round
        let nx = 1,
          ny = 0,
          nz = 0;
        for (let i = 0; i < m; i++) {
          const a = Math.max(0, i - 1),
            c = Math.min(m - 1, i + 1);
          let tx = X[c * 3] - X[a * 3],
            ty = X[c * 3 + 1] - X[a * 3 + 1],
            tz = X[c * 3 + 2] - X[a * 3 + 2];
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
        }
        for (let j = 0; j < S; j++) {
          let px = 0,
            py = 0,
            pz = 0,
            pr = 0;
          for (let i = 0; i < m; i++) {
            if (!R.keep[i] && i < m - 1) continue;
            const s = P[i * PT + 6];
            let open = alien.rope;
            for (const e of R.eyes) {
              const q = (s - e[0]) / e[1];
              open += alien.part * e[2] * Math.exp(-q * q * 2);
            }
            // (together at the tip)
            open *= smooth(0, 0.25, t - P[i * PT + 4]);
            const rs = Rr[i] * (S === 3 ? 0.6 : 0.72);
            const off = rs * Math.min(open, 3.2);
            const th = (j / S) * Math.PI * 2 + R.tw * s + R.ph;
            const cs = Math.cos(th) * off,
              sn = Math.sin(th) * off;
            const x = X[i * 3] + Nn[i * 3] * cs + Bn[i * 3] * sn,
              y = X[i * 3 + 1] + Nn[i * 3 + 1] * cs + Bn[i * 3 + 1] * sn,
              z = X[i * 3 + 2] + Nn[i * 3 + 2] * cs + Bn[i * 3 + 2] * sn;
            if (i > 0 && Math.max(rs, pr) > 0.0009) {
              // (it flows out of the heap it leaves)
              emit(px, py, pz, Math.max(pr, 0.0005), x, y, z, Math.max(rs, 0.0005), I.id, alien.web + 0.03 * Math.exp(-s / 0.12), this.G(0.016 + 0.07 * Math.exp(-s / 0.1)), s, true);
              I.caps++;
            }
            px = x;
            py = y;
            pz = z;
            pr = rs;
          }
          I.id++;
        }
      }
      // its shell, where the figure's is not round it: a chord every three points, fat enough for the bow between
      for (let i = 3; i < m + 2; i += 3) {
        const b = Math.min(i, m - 1),
          a = Math.max(0, i - 3);
        if (b <= a) break;
        let off = 0,
          e = 0;
        for (let q = a; q <= b; q++) {
          off = Math.max(off, P[q * PT + 5]);
          e = Math.max(e, Rr[q]);
        }
        if (S > 1) e *= 2.6;
        if (off + e < 0.02) continue;
        emit(X[a * 3], X[a * 3 + 1], X[a * 3 + 2], e + MH + 0.004, X[b * 3], X[b * 3 + 1], X[b * 3 + 2], e + MH + 0.004, I.id, 0.02, 0.004, 0);
        I.caps++;
      }
      // drops hanging off it, slowly let down: a neck, and the drop at its end
      for (const D of R.drips) {
        if (D.i >= m || D.t0 > t) continue;
        const len = D.len * smooth(0, 9, t - D.t0) * (0.85 + 0.15 * Math.sin(t * 0.5 + D.ph));
        if (len < 0.004) continue;
        const x = X[D.i * 3],
          y = X[D.i * 3 + 1],
          z = X[D.i * 3 + 2];
        const g = this.G(0.02);
        emit(x, y, z, D.r * 0.8, x, y - len, z, D.r * 0.3, I.id, 0.012, g, 0, true);
        emit(x, y - len, z, D.r * 0.3, x, y - len - D.r, z, D.r * 0.95, I.id, 0.012, g, 0, true);
        emit(x, y, z, D.r + MH, x, y - len - D.r, z, D.r + MH, I.id, 0.02, 0.004, 0);
        I.caps += 3;
      }
      I.id++;
      I.gid++;
    }
  }
}

const side0 = (r: () => number) => (r() < 0.5 ? 1 : -1);
