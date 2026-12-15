// Alien matter: the blob's body and balance (pods.ts) built of tar instead of flesh. A lumpy body with lobes and
// drips, strands of it hanging off and draped over it in loops (chains that fall and swing), legs that are strands
// twisted together and parting here and there with a web across the gap, feet that splay into webbed toes, and every
// landing sending rivulets out over the floor that stay there (tar.ts paints them).
//
// It has no legs of its own. The floor has places it can stand on, a jittered triangular grid; it stands on six or so
// round where it is going, grows a leg out of the side of the body nearest a place when it needs one there (ahead, or
// in a gap), and takes back the one it has left furthest behind once the rest hold it. It never turns to go: it goes
// any way as it is.
//
// The thick of it goes into the skin's field as cones (skin.ts calls skinCaps), on a fine grid; the thin ends of the
// hanging strands are tubes.
import { Vector3 } from "three";
import { BODY, Chain, hull, inside, mulberry32, params, smooth } from "./creature.ts";
import { pod, PodCreature, PodLeg } from "./pods.ts";
import { bodyDist, type Emit } from "./skin.ts";
import { ground } from "./terrain.ts";

export const alien = {
  strands: 3, // strands twisted into a leg
  twist: 3.2, // rad per m
  rope: 0.6, // how far the strands are from the leg's axis where twisted tight, in strand radii
  part: 1, // how widely they part at a split
  web: 0.012, // blend between strands: the web across a split
  beads: 0.1, // swellings running down the strands
  flow: 1.4, // how fast they run, rad/s
  toes: 1, // toe length, x
  wet: 0.88, // how much of it is liquid-smooth (no wrinkles, a sharp coat)
  lumps: 2.4,
  spread: 1, // how far rivulets run, x
  // the walk: no legs of its own, only places on the floor it can stand on (a triangular grid, a little jittered);
  // it grows a leg to one when it needs it and takes back those it has left behind. It never turns to go
  grid: 0.46, // between places, m
  jitter: 0.12, // how far a place is off the grid, in spacings
  feet: 6, // how many it stands on
  grow: 0.5, // how long a leg takes to grow down onto its place, s
  drain: 0.4, // and to be taken back
  lead: 0.55, // where it will be in this many seconds is what the feet are placed round, s
  near: 1.45, // the distance it likes its feet at from there, m
  far: 1.95, // further than this a foot is left behind, if the rest hold it
};

const SQ3 = Math.sqrt(3) / 2;
// a place on the grid, jittered by a hash of its index
function place(i: number, j: number, out: number[]) {
  let h = (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  const a = (h & 65535) / 65536,
    b = (h >>> 16) / 65536;
  const s = alien.grid,
    J = alien.jitter * s;
  out[0] = (i + 0.5 * j) * s + (a - 0.5) * 2 * J;
  out[1] = j * s * SQ3 + (b - 0.5) * 2 * J;
  return out;
}
// every place within R of (x, z)
function placesNear(x: number, z: number, R: number, fn: (px: number, pz: number) => void) {
  const s = alien.grid,
    q = [0, 0];
  const j0 = Math.floor((z - R) / (s * SQ3)) - 1,
    j1 = Math.ceil((z + R) / (s * SQ3)) + 1;
  for (let j = j0; j <= j1; j++) {
    const i0 = Math.floor((x - R) / s - 0.5 * j) - 1,
      i1 = Math.ceil((x + R) / s - 0.5 * j) + 1;
    for (let i = i0; i <= i1; i++) {
      place(i, j, q);
      if (Math.hypot(q[0] - x, q[1] - z) <= R) fn(q[0], q[1]);
    }
  }
}

// a stretch of rivulet to paint: from a to b (xz), half widths, when its two ends are reached
export type Stroke = { ax: number; az: number; bx: number; bz: number; wa: number; wb: number; t0: number; t1: number };

type Eye = { at: number; half: number; amp: number };
type Foot = {
  toes: Float32Array[]; // per toe x, y, z, r, arrival time, per point, laid on the floor at landing
  at: number[]; // the foot where they were laid
  landT: number;
  liftT: number;
  lastLanded: number;
  wasSwing: boolean;
  eyes: Eye[];
  tw: number;
  ph: number;
  raw: Float32Array; // radius before the growing front
  strands: LegStrand[];
  gnd: number; // how much it stands on the floor, eased (1 planted)
};
type LegStrand = { th: number; tw: number; rho: number; r: number; ph: number; lag: number };
// how far the core is in under the shell's egg (march.ts reads the same)
export const CORE = 0.06;
type Root = { a: Vector3; t: Vector3; b?: Vector3; tb?: Vector3 }; // body-local surface points, and the way out

// a point on the egg's surface, body local, and its outward normal
function surf(u: Vector3, out: Vector3, nrm?: Vector3) {
  const { rx, ry, rz, flat } = BODY;
  const fy = u.y < 0 ? flat + (1 - flat) * smooth(-0.7, 0.35, u.y) : 1;
  out.set(u.x * rx, u.y * ry * fy, u.z * rz);
  if (nrm) nrm.set(out.x / (rx * rx), out.y / (ry * ry * fy * fy), out.z / (rz * rz)).normalize();
  return out;
}

export class AlienCreature extends PodCreature {
  // (declared, not initialised: they are set in build(), which runs inside the base constructor)
  declare alien: boolean;
  declare hairs: Chain[];
  declare roots: Root[];
  declare feet: Foot[];
  declare lobes: { a: Vector3; b: Vector3; r: number; k: number }[];
  declare drips: { a: Vector3; len: number; r: number; ph: number }[];
  declare crawl: Float32Array[]; // strands crawling over the body, body local: x, y, z, r, distance along, per point
  declare strokes: Stroke[];
  declare wet: number;
  declare lumps: number;

  build() {
    this.alien = true;
    this.hairs = [];
    this.roots = [];
    this.feet = [];
    this.lobes = [];
    this.drips = [];
    this.strokes = [];
    this.crawl = [];
    this.wet = alien.wet;
    this.lumps = alien.lumps;
    // its legs come down steeply onto their feet, as stilts do
    this.arrive = -0.75;
    super.build();
    const r = mulberry32(4242);
    for (const leg of this.legs as PodLeg[]) {
      const c = leg.chain,
        F = leg.F;
      // thin: a root that fans into the body, then the leg, a little thicker at the knee
      leg.r0 = 0.052 + r() * 0.014;
      for (let k = 0; k < c.n; k++) {
        const u = Math.min(1, k / F);
        let rad = leg.r0 * (0.7 + 0.3 * Math.pow(1 - u, 1.4)) * (1 + 0.12 * Math.exp(-(((u - 0.45) / 0.15) ** 2)));
        rad += 0.05 * Math.pow(Math.max(0, 1 - k / 5), 2);
        if (k > F) rad *= [0.9, 0.7, 0.5][k - F - 1] ?? 0.5;
        leg.prof[k] = rad;
      }
      leg.homeR += 0.3;
      const eyes: Eye[] = [];
      const ne = 1 + Math.floor(r() * 2.2);
      for (let e = 0; e < ne; e++) eyes.push({ at: 0.28 + 0.5 * r(), half: 0.06 + 0.06 * r(), amp: 0.6 + 0.7 * r() });
      // its strands: most twisting one way, a few the other, so they cross; thick and thin, near the axis and loose
      const tw = r() < 0.5 ? 1 : -1;
      const strands: LegStrand[] = [];
      const ns = 11 + Math.floor(r() * 5);
      for (let k = 0; k < ns; k++)
        strands.push({ th: (k / ns) * Math.PI * 2 + r() * 0.6, tw: (r() < 0.75 ? tw : -tw) * (0.6 + 0.8 * r()), rho: 0.2 + 1.1 * r(), r: 0.0045 + 0.009 * r() * r() + (k < 2 ? 0.006 : 0), ph: r() * 6.28, lag: r() });
      this.feet.push({ toes: [], at: leg.foot.slice(), landT: -10, liftT: -10, lastLanded: leg.landed, wasSwing: false, eyes, tw, ph: r() * 6.28, raw: new Float32Array(c.n), strands, gnd: 1 });
      this.applyLen(leg);
    }
    // hanging strands: rooted high on the body, falling over it and off it; a few loops rooted at both ends
    const u = new Vector3(),
      nrm = new Vector3();
    const tangent = (n: Vector3, turn: number) => {
      // down the surface, turned about the normal
      const t = new Vector3(0, -1, 0).addScaledVector(n, n.y).normalize();
      if (t.lengthSq() < 0.5) t.set(1, 0, 0);
      return t.applyAxisAngle(n, turn);
    };
    for (let h = 0; h < 21; h++) {
      const loop = h >= 15;
      const th = r() * Math.PI * 2,
        y = loop ? 0.2 + 0.6 * r() : 0.25 + 0.7 * r();
      u.set(Math.cos(th) * Math.sqrt(1 - y * y), y, Math.sin(th) * Math.sqrt(1 - y * y));
      const a = surf(u, new Vector3(), nrm);
      const t = tangent(nrm, (r() - 0.5) * 1.8);
      const root: Root = { a: a.clone().addScaledVector(nrm, -0.015), t: t.clone().addScaledVector(nrm, 0.25).normalize() };
      let n: number, seg: number;
      if (loop) {
        // the other end a little way round, the strand long enough to sag between
        const th2 = th + (r() < 0.5 ? 1 : -1) * (0.5 + 0.4 * r()),
          y2 = Math.max(-0.3, y - 0.1 - 0.35 * r());
        u.set(Math.cos(th2) * Math.sqrt(1 - y2 * y2), y2, Math.sin(th2) * Math.sqrt(1 - y2 * y2));
        const b = surf(u, new Vector3(), nrm);
        const chord = a.distanceTo(b);
        const len = chord * 1.35 + 0.18;
        n = Math.max(10, Math.round(len / 0.045) + 1);
        seg = len / (n - 1);
        root.b = b.clone().addScaledVector(nrm, -0.015);
        root.tb = tangent(nrm, (r() - 0.5) * 1.2)
          .addScaledVector(nrm, 0.25)
          .normalize();
      } else {
        n = 14 + Math.floor(r() * 12);
        seg = 0.048;
      }
      const c = new Chain(n, seg, r() * 100);
      c.inv[0] = c.inv[1] = 0;
      if (loop) c.inv[n - 1] = c.inv[n - 2] = 0;
      c.bodyFree = 2;
      c.bodyPad = 1;
      c.stick = 0.5;
      const r0 = loop ? 0.018 + 0.008 * r() : 0.02 + 0.014 * r();
      for (let k = 0; k < n; k++) {
        const s = k / (n - 1);
        // a loop thins to the middle; a hanging strand thins to its end, where a drop gathers
        let rad = loop ? r0 * (0.72 + 0.28 * Math.abs(2 * s - 1)) : r0 * Math.pow(1 - s, 0.6) + 0.004;
        if (!loop && k === n - 3) rad = Math.max(rad, 0.011);
        if (!loop && k === n - 2) rad = Math.max(rad, 0.012);
        if (!loop && k === n - 1) rad = 0.004;
        c.rad[k] = rad;
      }
      // laid out along the way out, falling
      const w = this.toWorld(root.a, new Vector3());
      const dir = root.t.clone().applyQuaternion(this.q);
      for (let k = 0; k < n; k++) {
        const p = w.clone().addScaledVector(dir, k * seg * 0.7);
        p.y -= k * seg * 0.5;
        c.pos.set([p.x, p.y, p.z], k * 3);
      }
      c.prev.set(c.pos);
      c.tgt.set(c.pos);
      this.hairs.push(c);
      this.chains.push(c);
      this.roots.push(root);
    }
    // lobes: the body is several masses run together
    for (let k = 0; k < 4; k++) {
      const th = r() * Math.PI * 2,
        y = -0.15 + 0.95 * r();
      u.set(Math.cos(th) * Math.sqrt(1 - y * y), y, Math.sin(th) * Math.sqrt(1 - y * y));
      const s = surf(u, new Vector3(), nrm);
      const rad = 0.13 + 0.09 * r();
      const a = s.clone().addScaledVector(nrm, -rad * (0.55 + 0.25 * r()));
      const b = a.clone().addScaledVector(tangent(nrm, (r() - 0.5) * 3), 0.1 + 0.15 * r());
      this.lobes.push({ a, b, r: rad, k: 0.16 });
    }
    this.growCrawl(r);
    // drips from underneath
    for (let k = 0; k < 7; k++) {
      const th = r() * Math.PI * 2,
        y = -0.45 - 0.45 * r();
      u.set(Math.cos(th) * Math.sqrt(1 - y * y), y, Math.sin(th) * Math.sqrt(1 - y * y));
      const s = surf(u, new Vector3(), nrm);
      this.drips.push({ a: s.addScaledVector(nrm, -0.03), len: 0.12 + 0.16 * r(), r: 0.045 + 0.025 * r(), ph: r() * 6.28 });
    }
    // it starts standing on places of the grid round it, the legs it does not need in the body
    const legs = this.legs as PodLeg[];
    legs.forEach((l) => this.tuck(l));
    for (let k = 0; k < alien.feet; k++) {
      const at = this.bestPlace();
      if (!at) break;
      this.reach(legs[k], at);
      legs[k].vis = 1;
      this.plant(legs[k], false);
      this.feet[k].gnd = 1;
    }
    for (const l of legs) this.applyLen(l);
    this.pose(0);
    this.targets();
    for (const l of legs) {
      l.chain.pos.set(l.chain.tgt);
      l.chain.prev.set(l.chain.tgt);
    }
    this.face = this.yaw();
  }

  // ---- the walk
  declare face: number;
  // it goes where its goal is, as the creature does, but never turns to: the way it faces only drifts
  intent(dt: number) {
    const P = params;
    if (P.moods) this.moods(dt);
    else Object.assign(this.mod, { speed: 1, height: 0, tempo: 1, lift: 1, swing: P.maxSwing, wig: 1 });
    const dx = this.goal[0] - this.pos.x,
      dz = this.goal[2] - this.pos.z;
    const dist = Math.hypot(dx, dz);
    let want = P.speed;
    if (this.pause > 0) {
      this.pause -= dt;
      want = 0;
      if (this.pause <= 0 && P.wander) this.pickGoal();
    } else if (dist < 0.8) {
      want = 0;
      this.pause = P.wander ? 1.5 + this.rnd() * 3 : 1e9;
    } else {
      // slowing as it comes, but not to nothing short of it
      want *= 0.3 + 0.7 * smooth(0.8, 2.0, dist);
      const t = this.time;
      const wob = P.moods ? 0.45 * Math.sin(t * 0.31 + 1.3) + 0.25 * Math.sin(t * 0.83 + 4.1) : 0;
      this.moveDir = Math.atan2(dx, dz) + wob * smooth(1.2, 3, dist);
    }
    want *= this.mod.speed;
    this.speedNow += (want - this.speedNow) * Math.min(1, dt * (this.mood === "scuttle" || this.mood === "freeze" ? 4 : 1.2));
    this.heading = this.face + 0.3 * Math.sin(this.time * 0.05);
    const err = this.heading - this.yaw();
    return Math.atan2(Math.sin(err), Math.cos(err));
  }

  // where the feet are placed round: where the body will be a little ahead
  centre() {
    return [this.pos.x + this.vel.x * alien.lead, this.pos.z + this.vel.z * alien.lead];
  }
  // the best free place for a new foot: in the widest gap between the feet it has, toward the way it goes, at the
  // distance it likes; none nearer than a hand to another foot
  bestPlace(): number[] | null {
    const [cx, cz] = this.centre();
    const legs = this.legs as PodLeg[];
    const taken = legs.filter((l) => !l.away);
    const angs = legs.filter((l) => !l.away && !l.leave).map((l) => Math.atan2(l.foot[2] - cz, l.foot[0] - cx));
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const am = Math.atan2(this.vel.z, this.vel.x);
    const mv = Math.min(1, sp / 0.25);
    let best: number[] | null = null,
      bs = -1e9;
    placesNear(cx, cz, alien.far, (px, pz) => {
      const d = Math.hypot(px - cx, pz - cz);
      if (d < alien.near - 0.45 || Math.hypot(px - this.pos.x, pz - this.pos.z) > alien.far + 0.1) return;
      for (const l of taken) if (Math.hypot(l.foot[0] - px, l.foot[2] - pz) < 0.32) return;
      const a = Math.atan2(pz - cz, px - cx);
      let gap = Math.PI;
      for (const b of angs) gap = Math.min(gap, Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))));
      const score = gap / Math.PI + 0.5 * mv * Math.cos(a - am) - 1.4 * Math.abs(d - alien.near);
      if (score > bs) ((bs = score), (best = [px, pz]));
    });
    return best;
  }
  // the widest gap between the feet round the centre, and the gap the way it goes falls in
  gaps() {
    const [cx, cz] = this.centre();
    const a = (this.legs as PodLeg[])
      .filter((l) => !l.away && !l.leave)
      .map((l) => Math.atan2(l.foot[2] - cz, l.foot[0] - cx))
      .sort((x, y) => x - y);
    if (a.length < 2) return { widest: Math.PI * 2, ahead: Math.PI };
    const am = Math.atan2(this.vel.z, this.vel.x);
    let widest = a[0] + Math.PI * 2 - a[a.length - 1],
      ahead = Math.PI;
    for (let i = 1; i < a.length; i++) widest = Math.max(widest, a[i] - a[i - 1]);
    for (const b of a) ahead = Math.min(ahead, Math.abs(Math.atan2(Math.sin(am - b), Math.cos(am - b))));
    return { widest, ahead };
  }
  // would the others hold it up without this one
  holds(self: PodLeg) {
    const rest = this.legs.filter((l) => !l.swing && l !== self).map((l) => [l.foot[0], l.foot[2]]);
    return inside(hull(rest), this.pos.x + this.vel.x * 0.15, this.pos.z + this.vel.z * 0.15) > params.margin;
  }

  // in the body: nothing of it out, its end tucked at its socket
  tuck(l: PodLeg) {
    l.away = true;
    l.swing = true;
    l.emerging = l.leave = false;
    l.vis = 0;
    l.awayT = 0;
  }
  // a leg grows out of the body onto the place, along the arch it will stand in
  reach(l: PodLeg, at: number[]) {
    const x = at[0],
      z = at[1];
    l.away = false;
    l.swing = true;
    l.emerging = true;
    l.leave = false;
    l.t = 0;
    l.dur = alien.grow * this.mod.tempo * (0.85 + 0.3 * this.rnd());
    l.vis = 0;
    l.liftNow = 0;
    l.foot = [x, ground(x, z) + l.prof[l.F], z];
    // out of the side of the body nearest the place
    const v = new Vector3(x - this.pos.x, 0, z - this.pos.z).applyQuaternion(this.q.clone().invert());
    l.phi = l.phi0 = l.sphi = Math.atan2(v.z, v.x);
    this.placeSocket(l);
    this.pose(0);
    const c = l.chain;
    const d = Math.hypot(l.foot[0] - c.pos[6], l.foot[1] - c.pos[7], l.foot[2] - c.pos[8]);
    l.len = l.lenNom = Math.min(pod.lmax, d * l.ratio + 0.04);
    this.applyLen(l);
    this.feet[l.i].toes = [];
    // laid along its arch at once: nothing of it shows until the front gets there
    this.targets();
    c.pos.set(c.tgt);
    c.prev.set(c.tgt);
  }
  plant(l: PodLeg, slap = true) {
    l.swing = false;
    l.emerging = false;
    l.vis = 1;
    l.liftNow = 0;
    l.landed = this.time;
    if (!slap) return;
    // it takes hold: the body settles toward it a little
    const loc = new Vector3(l.foot[0] - this.pos.x, 0, l.foot[2] - this.pos.z).normalize().applyQuaternion(this.q.clone().invert());
    this.jigV.x += loc.x * 0.1;
    this.jigV.z += loc.z * 0.1;
    this.jigV.y -= 0.2;
    this.squashV += 0.3;
  }
  let(l: PodLeg) {
    l.swing = true;
    l.leave = true;
    l.t = 0;
    l.dur = alien.drain * this.mod.tempo * (0.85 + 0.3 * this.rnd());
  }

  gait(dt: number) {
    this.roll(dt);
    const legs = this.legs as PodLeg[];
    const [cx, cz] = this.centre();
    const planted = legs.filter((l) => !l.swing);
    const growing = legs.filter((l) => l.swing && l.emerging);
    const leaving = legs.filter((l) => l.swing && l.leave);
    const free = legs.filter((l) => l.away);
    const o = { creep: 0, scuttle: -1, stalk: 0, freeze: 1 } as Record<string, number>;
    const want = Math.max(4, Math.min(7, alien.feet + (params.moods ? (o[this.mood] ?? 0) : 0)));
    const active = planted.length + growing.length;
    // let go of the foot furthest from where the body is going, once it is too far or one too many
    if (leaving.length < 2) {
      let worst: PodLeg | null = null,
        wd = 0;
      for (const l of planted) {
        if (this.time - l.landed < 0.3) continue;
        const d = Math.hypot(l.foot[0] - cx, l.foot[2] - cz);
        if (d > wd) ((wd = d), (worst = l));
      }
      if (worst) {
        const reach = Math.hypot(worst.foot[0] - this.pos.x, worst.foot[2] - this.pos.z);
        if (reach > alien.far + 0.45 || ((wd > alien.far || (active > want && wd > alien.near + 0.15)) && this.holds(worst))) this.let(worst);
      }
    }
    // grow one where it is needed: too few, a gap the way it goes, or one gap too wide
    if (free.length && growing.length < 2) {
      const g = this.gaps();
      const moving = this.speedNow > 0.05;
      if (active < want || (moving && g.ahead > 0.75) || g.widest > 2.3) {
        const at = this.bestPlace();
        if (at) this.reach(free[0], at);
      }
    }
    for (const l of legs) l.err = 0;
  }

  // a leg's state as time goes: growing out, standing, taken back, in the body
  roll(dt: number) {
    for (const l of this.legs as PodLeg[]) {
      const c = l.chain,
        f = this.feet[l.i];
      l.roll += dt;
      l.slack = 0;
      l.splat = 0;
      if (l.away) {
        l.vis = 0;
        l.awayT += dt;
        const k = Math.min(1, dt / 0.15);
        for (let q = 0; q < 3; q++) l.foot[q] += (c.pos[6 + q] - l.foot[q]) * k;
        l.len += (pod.lmin - l.len) * Math.min(1, dt / 0.2);
      } else {
        if (l.swing) {
          l.t += dt / l.dur;
          const t = Math.min(1, l.t);
          // out quickly and slowing as it reaches the floor; back in the same way
          if (l.emerging) l.vis = 1 - (1 - t) ** 2;
          else if (l.leave) l.vis = 1 - smooth(0, 1, t);
        }
        // as long as the way to its foot
        const d = Math.hypot(l.foot[0] - c.pos[6], l.foot[1] - c.pos[7], l.foot[2] - c.pos[8]);
        const want = Math.min(pod.lmax, d * l.ratio + 0.04);
        l.len += (want - l.len) * Math.min(1, dt / 0.12);
        if (!l.swing) {
          // its root slides round the body after the foot as the body goes over it, as a liquid would
          const v = new Vector3(l.foot[0] - this.pos.x, 0, l.foot[2] - this.pos.z).applyQuaternion(this.q.clone().invert());
          let da = Math.atan2(v.z, v.x) - l.sphi;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          l.sphi += da * Math.min(1, dt / 1.2);
          l.phi = l.phi0 = l.sphi;
        }
        if (l.swing && l.emerging && l.t >= 1) this.plant(l);
        else if (l.swing && l.leave && l.t >= 1) this.tuck(l);
      }
      f.gnd += ((l.swing ? 0 : 1) - f.gnd) * Math.min(1, dt / 0.12);
      this.applyLen(l);
    }
  }

  // strands crawling over the core (CORE in under the shell's egg): walked over its surface, bending as they go, a
  // little downhill as tar runs, some lifting off into an arch now and then
  growCrawl(r: () => number) {
    const L = this.lumps;
    const coreD = (x: number, y: number, z: number) => bodyDist(x, y, z, BODY.rx, BODY.ry, BODY.rz, BODY.flat, L) + CORE;
    const e = 0.004;
    const grad = (p: Vector3, out: Vector3) =>
      out.set(coreD(p.x + e, p.y, p.z) - coreD(p.x - e, p.y, p.z), coreD(p.x, p.y + e, p.z) - coreD(p.x, p.y - e, p.z), coreD(p.x, p.y, p.z + e) - coreD(p.x, p.y, p.z - e)).normalize();
    const n = new Vector3(),
      u = new Vector3();
    const onto = (p: Vector3) => {
      for (let it = 0; it < 4; it++) {
        const d = coreD(p.x, p.y, p.z);
        grad(p, n);
        p.addScaledVector(n, -d);
      }
      return grad(p, n);
    };
    for (let s = 0; s < 52; s++) {
      const th = r() * Math.PI * 2,
        y = -0.5 + 1.45 * r();
      const yc = Math.min(0.97, y);
      u.set(Math.cos(th) * Math.sqrt(1 - yc * yc), yc, Math.sin(th) * Math.sqrt(1 - yc * yc));
      const p = surf(u, new Vector3());
      onto(p);
      const dir = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const len = 0.4 + 1.2 * r();
      const r0 = 0.006 + 0.014 * r() * r();
      const step = 0.03;
      let bend = 0;
      // an arch off the surface somewhere along it
      const archAt = r() < 0.55 ? r() * len : -10,
        archH = 0.015 + 0.03 * r(),
        archW = 0.08 + 0.1 * r();
      const pts: number[] = [];
      for (let k = 0; k * step <= len; k++) {
        onto(p);
        // the way on, in the surface, turning; drawn a little down
        dir.addScaledVector(n, -dir.dot(n));
        dir.addScaledVector(new Vector3(0, -1, 0).addScaledVector(n, n.y), 0.08).normalize();
        bend += (r() - 0.5) * 0.5 - bend * 0.2;
        dir.applyAxisAngle(n, bend * 0.25);
        const sd = k * step;
        const lift = archH * Math.exp(-(((sd - archAt) / archW) ** 2));
        const rad = r0 * (0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, sd / len))) + 0.002;
        pts.push(p.x + n.x * (rad * 0.4 + lift), p.y + n.y * (rad * 0.4 + lift), p.z + n.z * (rad * 0.4 + lift), rad, sd);
        p.addScaledVector(dir, step);
      }
      if (pts.length > 10) this.crawl.push(new Float32Array(pts));
    }
  }

  // keep in reach of the floor's painted map
  pickGoal() {
    super.pickGoal();
    const d = Math.hypot(this.goal[0], this.goal[2]);
    if (d > 5) {
      this.goal[0] *= 5 / d;
      this.goal[2] *= 5 / d;
    }
  }

  // the pods' radii, and the radius before the growing front (the strands of a leg grow out one behind another)
  applyLen(leg: PodLeg) {
    super.applyLen(leg);
    const f = this.feet?.[leg.i];
    if (!f) return;
    const c = leg.chain;
    for (let k = 0; k < c.n; k++) {
      const fr = this.front(leg, k);
      f.raw[k] = fr > 0.05 ? c.rad[k] / fr : leg.prof[k];
    }
  }

  // the strands' roots ride the body (squashed with it); a strand's rest shape is its own, so it bends freely
  pose(dt: number) {
    super.pose(dt);
    if (!this.hairs) return;
    const sx = this.bodyR.rx / BODY.rx,
      sy = this.bodyR.ry / BODY.ry,
      sz = this.bodyR.rz / BODY.rz;
    const v = new Vector3(),
      l = new Vector3();
    const pin = (c: Chain, k: number, a: Vector3, t: Vector3, out: number) => {
      l.set(a.x * sx, a.y * sy, a.z * sz).addScaledVector(t, out);
      this.toWorld(l, v);
      c.pos[k * 3] = v.x;
      c.pos[k * 3 + 1] = v.y;
      c.pos[k * 3 + 2] = v.z;
    };
    this.hairs.forEach((c, h) => {
      const R = this.roots[h];
      pin(c, 0, R.a, R.t, 0);
      pin(c, 1, R.a, R.t, c.seg);
      if (R.b) {
        pin(c, c.n - 1, R.b, R.tb!, 0);
        pin(c, c.n - 2, R.b, R.tb!, c.seg);
      }
      c.tgt.set(c.pos);
    });
  }

  // the hanging strands lie on the body as it is drawn (lumps, lobes), not on the egg the legs keep out of, and
  // cling to it: tar is sticky
  chainsStep(h: number) {
    super.chainsStep(h);
    if (!this.hairs) return;
    const qi = this.q.clone().invert();
    const v = new Vector3();
    const R = this.bodyR;
    const sx = R.rx / BODY.rx,
      sy = R.ry / BODY.ry,
      sz = R.rz / BODY.rz;
    const lob = this.lobes.map((l) => [l.a.x * sx, l.a.y * sy, l.a.z * sz, l.b.x * sx, l.b.y * sy, l.b.z * sz, l.r]);
    const F = (x: number, y: number, z: number) => {
      let d = bodyDist(x, y, z, R.rx, R.ry, R.rz, BODY.flat, this.lumps);
      for (const L of lob) {
        const ex = L[3] - L[0],
          ey = L[4] - L[1],
          ez = L[5] - L[2];
        const t = Math.min(1, Math.max(0, ((x - L[0]) * ex + (y - L[1]) * ey + (z - L[2]) * ez) / (ex * ex + ey * ey + ez * ez)));
        const qx = x - L[0] - ex * t,
          qy = y - L[1] - ey * t,
          qz = z - L[2] - ez * t;
        d = Math.min(d, Math.sqrt(qx * qx + qy * qy + qz * qz) - L[6] * (1 - 0.15 * t));
      }
      return d;
    };
    const e = 0.01;
    for (const c of this.hairs) {
      for (let i = 0; i < c.n; i++) {
        if (!c.inv[i]) continue;
        const k = i * 3;
        v.set(c.pos[k] - this.pos.x, c.pos[k + 1] - this.pos.y, c.pos[k + 2] - this.pos.z).applyQuaternion(qi);
        // on the core, over the strands crawling on it
        const want = c.rad[i] * 0.6 + 0.02 - CORE;
        const d = F(v.x, v.y, v.z);
        if (d >= want) continue;
        const gx = F(v.x + e, v.y, v.z) - F(v.x - e, v.y, v.z),
          gy = F(v.x, v.y + e, v.z) - F(v.x, v.y - e, v.z),
          gz = F(v.x, v.y, v.z + e) - F(v.x, v.y, v.z - e);
        const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
        v.x += (gx / gl) * (want - d);
        v.y += (gy / gl) * (want - d);
        v.z += (gz / gl) * (want - d);
        v.applyQuaternion(this.q).add(this.pos);
        // sticky: most of its sliding over the body is lost
        const st = 0.6;
        c.pos[k] = c.prev[k] + (v.x - c.prev[k]) * (1 - st);
        c.pos[k + 1] = c.prev[k + 1] + (v.y - c.prev[k + 1]) * (1 - st);
        c.pos[k + 2] = c.prev[k + 2] + (v.z - c.prev[k + 2]) * (1 - st);
      }
    }
  }

  step(dt: number) {
    super.step(dt);
    // feet: landing lays toes and sends rivulets out; lifting peels them off
    (this.legs as PodLeg[]).forEach((l, i) => {
      const f = this.feet[i];
      if (l.swing && !f.wasSwing) f.liftT = this.time;
      f.wasSwing = l.swing;
      if (l.landed !== f.lastLanded) {
        f.lastLanded = l.landed;
        this.land(l, f);
      }
    });
  }

  // a foot comes down: toes along the first of the rivulets it sends out
  land(l: PodLeg, f: Foot) {
    const r = mulberry32((l.i * 7919 + Math.floor(this.time * 1000)) | 0);
    const [x, , z] = l.foot;
    let dx = x - this.pos.x,
      dz = z - this.pos.z;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    const base = Math.atan2(dz, dx);
    f.at = l.foot.slice();
    f.landT = this.time;
    f.toes = [];
    // how fast the tar runs out: quick at first, slowing as it spreads
    const v0 = 1.5,
      tau = 0.75 * alien.spread;
    const arrive = (s: number) => this.time - tau * Math.log(1 - Math.min(0.96, s / (v0 * tau)));
    // a splat where it lands
    const sp = 0.07 + 0.04 * r();
    this.strokes.push({ ax: x - 0.001, az: z, bx: x + 0.001, bz: z, wa: sp, wb: sp, t0: this.time, t1: this.time + 0.06 });
    const nt = 3 + (r() < 0.6 ? 1 : 0);
    for (let k = 0; k < nt; k++) {
      const back = k === 3;
      const ang = back ? base + Math.PI + (r() - 0.5) * 0.8 : base + (k - 1) * (0.6 + 0.25 * r()) + (r() - 0.5) * 0.3;
      const w0 = back ? 0.014 : 0.018 + 0.01 * r();
      const len = (back ? 0.25 + 0.25 * r() : 0.45 + 0.6 * r()) * alien.spread;
      const pts = this.rivulet(x, z, ang, w0, len, 0, 0, arrive, r);
      // the toe: the first of it, a ridge standing out of the floor
      const tl = (back ? 0.1 : 0.16 + 0.08 * r()) * alien.toes;
      const toe: number[] = [];
      for (let j = 0; j < pts.length; j += 4) {
        const s = pts[j + 3];
        if (s > tl) break;
        const rr = 0.042 - 0.024 * (s / tl);
        toe.push(pts[j], 0, pts[j + 2], rr, arrive(s));
      }
      if (toe.length >= 10) f.toes.push(new Float32Array(toe));
    }
  }

  // a rivulet: runs on, meandering and a little downhill, thinning, now and then forking; its strokes are queued with
  // the time its front reaches each end. Returns its points (x, 0, z, distance from the foot)
  rivulet(x: number, z: number, ang: number, w: number, len: number, s0: number, depth: number, arrive: (s: number) => number, r: () => number) {
    const step = 0.022;
    const n = Math.max(2, Math.round(len / step));
    const pts: number[] = [x, 0, z, s0];
    let a = ang,
      bend = (r() - 0.5) * 0.4;
    const ph = r() * 6.28;
    for (let i = 1; i <= n; i++) {
      bend += (r() - 0.5) * 0.35 - bend * 0.15;
      a += bend * 0.35;
      // downhill a little
      const e = 0.05;
      const gx = (ground(x + e, z) - ground(x - e, z)) / (2 * e),
        gz = (ground(x, z + e) - ground(x, z - e)) / (2 * e);
      const hx = Math.cos(a) - gx * 0.8,
        hz = Math.sin(a) - gz * 0.8;
      a = Math.atan2(hz, hx);
      const nx = x + Math.cos(a) * step,
        nz = z + Math.sin(a) * step;
      const u0 = (i - 1) / n,
        u1 = i / n;
      // thinning toward its end, lumpy along it
      const wd = (u: number, s: number) => w * (1 - 0.8 * Math.pow(u, 1.4)) * (1 + 0.22 * Math.sin(s * 55 + ph) * Math.sin(s * 23 + 2 * ph));
      const sa = s0 + (i - 1) * step,
        sb = s0 + i * step;
      this.strokes.push({ ax: x, az: z, bx: nx, bz: nz, wa: Math.max(0.0012, wd(u0, sa)), wb: Math.max(0.0012, wd(u1, sb)), t0: arrive(sa), t1: arrive(sb) });
      x = nx;
      z = nz;
      pts.push(x, 0, z, sb);
      if (depth < 2 && i > 3 && i < n - 4 && r() < 0.06 + 0.04 * (1 - depth)) {
        const side = r() < 0.5 ? 1 : -1;
        this.rivulet(x, z, a + side * (0.5 + 0.6 * r()), wd(u1, sb) * 0.7, (len - i * step) * (0.35 + 0.4 * r()), sb, depth + 1, arrive, r);
      }
    }
    return pts;
  }

  // the skin's own chains: none (it builds everything itself, below)
  skinChains() {
    return [];
  }

  // the field: a shell for the mesh (every part grown by MH, the egg as it is), and inside it, marched per pixel
  // (march.ts), the matter: strands, webs, the core under them. In world space
  skinCaps(emit: Emit) {
    const MH = 0.03;
    const sx = this.bodyR.rx / BODY.rx,
      sy = this.bodyR.ry / BODY.ry,
      sz = this.bodyR.rz / BODY.rz;
    const A = new Vector3(),
      Bv = new Vector3(),
      l = new Vector3();
    const W = (p: Vector3, out: Vector3) => this.toWorld(l.set(p.x * sx, p.y * sy, p.z * sz), out);
    // the marched parts come in groups (march.ts): a leg and its toes, a strand and its drop. Each carries its
    // group and how that group blends into the rest, as group + blend
    let gid = 1;
    const G = (rk: number) => gid + Math.min(0.95, rk);
    const both = (ax: number, ay: number, az: number, ra: number, bx: number, by: number, bz: number, rb: number, id: number, k: number, kf: number, g: number) => {
      emit(ax, ay, az, ra + MH, bx, by, bz, rb + MH, id, k, 0.004, 0);
      emit(ax, ay, az, ra, bx, by, bz, rb, id, kf, g, 0, true);
    };
    let id = 100;
    // lobes, each its own mass, under the strands
    for (const lb of this.lobes) {
      W(lb.a, A);
      W(lb.b, Bv);
      emit(A.x, A.y, A.z, lb.r, Bv.x, Bv.y, Bv.z, lb.r * 0.85, id, lb.k, 0, 0);
      emit(A.x, A.y, A.z, lb.r - 0.05, Bv.x, Bv.y, Bv.z, lb.r * 0.85 - 0.05, id++, 0, G(0.14), 0, true);
      gid++;
    }
    const t = this.time;
    // drips, slowly stretching and drawing back: a neck, and a drop gathering at its end
    for (const d of this.drips) {
      W(d.a, A);
      const len = d.len * (0.75 + 0.25 * Math.sin(t * 0.6 + d.ph));
      const bx = A.x,
        by = A.y - len,
        bz = A.z;
      const g = G(0.07);
      both(A.x, A.y, A.z, d.r * 0.7, bx, by + len * 0.4, bz, d.r * 0.22, id, 0.1, 0.06, g);
      both(bx, by + len * 0.4, bz, d.r * 0.22, bx, by + d.r * 0.3, bz, d.r * 0.45, id, 0.1, 0.06, g);
      both(bx, by + d.r * 0.3, bz, d.r * 0.45, bx, by + d.r * 0.1, bz, d.r * 0.4, id++, 0.1, 0.06, g);
      gid++;
    }
    // the strands crawling over the body
    for (const st of this.crawl) {
      let px = 0,
        py = 0,
        pz = 0,
        pr = 0;
      for (let j = 0; j < st.length; j += 5) {
        A.set(st[j], st[j + 1], st[j + 2]);
        W(A, Bv);
        const r = st[j + 3] * (1 + alien.beads * Math.sin(st[j + 4] * 14 - t * alien.flow + id));
        if (j > 0) emit(px, py, pz, pr, Bv.x, Bv.y, Bv.z, r, id, 0.016, G(0.016), 0, true);
        px = Bv.x;
        py = Bv.y;
        pz = Bv.z;
        pr = r;
      }
      id++;
      gid++;
    }
    // the hanging strands and loops: the chains as they hang
    this.hairs.forEach((c, h) => {
      for (let i = 0; i < c.n - 1; i++) {
        const a = i * 3,
          b = a + 3;
        both(c.draw[a], c.draw[a + 1], c.draw[a + 2], c.rad[i], c.draw[b], c.draw[b + 1], c.draw[b + 2], c.rad[i + 1], id, 0.05, i < 3 ? 0.05 : 0.014, G(i < 3 ? 0.07 : 0.03));
      }
      id++;
      gid++;
      if (this.roots[h].b) return;
      // a drop at its end
      const k = (c.n - 1) * 3,
        j = (c.n - 2) * 3;
      const x = c.draw[k],
        y = c.draw[k + 1],
        z = c.draw[k + 2];
      both(c.draw[j] * 0.5 + x * 0.5, c.draw[j + 1] * 0.5 + y * 0.5, c.draw[j + 2] * 0.5 + z * 0.5, 0.008, x, y, z, 0.013, id++, 0.02, 0.01, G(0.01));
      gid++;
    });
    const P = new Float64Array(64 * 3),
      arc = new Float64Array(64),
      Nn = new Float64Array(64 * 3),
      Bn = new Float64Array(64 * 3),
      env = new Float64Array(64);
    const sp = new Float64Array(64 * 4);
    (this.legs as PodLeg[]).forEach((leg, li) => {
      const f = this.feet[li];
      const c = leg.chain,
        F = leg.F;
      if (leg.vis < 0.002) return;
      const m = F + 1;
      for (let i = 0; i < m; i++) for (let q = 0; q < 3; q++) P[i * 3 + q] = c.draw[i * 3 + q];
      arc[0] = 0;
      for (let i = 1; i < m; i++) arc[i] = arc[i - 1] + Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]);
      const total = arc[m - 1];
      // frames carried along the leg
      let nx = 0,
        ny = 1,
        nz = 0;
      for (let i = 0; i < m; i++) {
        const a = Math.max(0, i - 1),
          b = Math.min(m - 1, i + 1);
        let tx = P[b * 3] - P[a * 3],
          ty = P[b * 3 + 1] - P[a * 3 + 1],
          tz = P[b * 3 + 2] - P[a * 3 + 2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        if (i === 0) {
          // start from the body's up, so the twist is the same from frame to frame
          const up = new Vector3(0, 1, 0).applyQuaternion(this.q);
          nx = up.x;
          ny = up.y;
          nz = up.z;
        }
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
      // the strands: round the axis, each at its own distance and twist, opening where the leg parts and where it
      // fans into the body, drawn in and pressed into the floor at the foot
      for (let k = 0; k < f.strands.length; k++) {
        const S = f.strands[k];
        // a strand lags the ones before it as the leg grows out
        const lag = 0.12 * S.lag;
        const vk = leg.vis >= 1 ? 1 : Math.max(0, (leg.vis - lag) / (1 - lag));
        const wf = Math.min(0.16, 0.05 + total * 0.12);
        for (let i = 0; i < m; i++) {
          const a = arc[i];
          let fr = 1;
          if (vk < 1) {
            const uu = (vk * (total + wf) - a) / wf;
            fr = uu <= 0 ? 0 : uu >= 1 ? 1 : Math.sqrt(uu * (2 - uu));
          }
          const toFoot = smooth(total - 0.18, total, a);
          // growing or draining, the strands come together to one tip at the front, so it is one finger of matter
          // that splits into strands behind it, never a ragged end
          const behind = leg.vis * (total + wf) - a;
          const conv = leg.vis >= 1 ? 1 : 1 - (1 - smooth(0, 0.35, behind)) * (1 - smooth(0.93, 1, leg.vis));
          const Rb = Math.min(f.raw[i], 0.07);
          const rs = S.r * fr * (1 + alien.beads * Math.sin(a * 18 + S.ph - t * alien.flow)) * (1 + 0.6 * Math.exp(-a / 0.15)) * (1 - (0.75 - 0.45 * f.gnd) * toFoot);
          let open = S.rho + 1.3 * Math.exp(-((a / 0.2) ** 2));
          for (const e of f.eyes) {
            const q = (a - e.at * total) / e.half;
            open += alien.part * e.amp * Math.exp(-q * q * 2) * S.rho;
          }
          open = Math.min(open, 2.4) * (1 - 0.45 * toFoot) * conv;
          const th = S.th + S.tw * alien.twist * a;
          const off = open * Rb;
          const cs = Math.cos(th) * off,
            sn = Math.sin(th) * off;
          const sink = f.gnd * toFoot * toFoot * c.rad[F] * 1.1;
          sp[i * 4] = P[i * 3] + Nn[i * 3] * cs + Bn[i * 3] * sn;
          sp[i * 4 + 1] = P[i * 3 + 1] + Nn[i * 3 + 1] * cs + Bn[i * 3 + 1] * sn - sink;
          sp[i * 4 + 2] = P[i * 3 + 2] + Nn[i * 3 + 2] * cs + Bn[i * 3 + 2] * sn;
          sp[i * 4 + 3] = rs;
          if (rs > 0.001) env[i] = Math.max(env[i], off + rs + sink * 0.5);
        }
        // rooted in the core: from inside the body out to where it leaves it
        if (sp[3] > 0.0015) {
          const dx = this.pos.x - sp[0],
            dy = this.pos.y - sp[1],
            dz = this.pos.z - sp[2];
          const dl = Math.hypot(dx, dy, dz) || 1;
          emit(sp[0] + (dx / dl) * 0.16, sp[1] + (dy / dl) * 0.16, sp[2] + (dz / dl) * 0.16, sp[3] * 1.4, sp[0], sp[1], sp[2], sp[3], id, 0.03, G(0.09), 0, true);
        }
        // drawn as a curve through its points (Catmull-Rom, a few pieces a span), not a line with a corner at each
        const SUB = 3;
        let px = sp[0],
          py = sp[1],
          pz = sp[2],
          pr = sp[3];
        for (let i = 1; i < m; i++) {
          const o = i * 4,
            q = o - 4;
          const q0 = Math.max(0, i - 2) * 4,
            o1 = Math.min(m - 1, i + 1) * 4;
          const skip = Math.max(sp[o + 3], sp[q + 3]) < 0.0015;
          const kb = 0.03 * Math.exp(-arc[i] / 0.15) + alien.web;
          for (let u = 1; u <= SUB; u++) {
            const tt = u / SUB,
              t2 = tt * tt,
              t3 = t2 * tt;
            const c0 = -0.5 * t3 + t2 - 0.5 * tt,
              c1 = 1.5 * t3 - 2.5 * t2 + 1,
              c2 = -1.5 * t3 + 2 * t2 + 0.5 * tt,
              c3 = 0.5 * t3 - 0.5 * t2;
            const x = c0 * sp[q0] + c1 * sp[q] + c2 * sp[o] + c3 * sp[o1],
              y = c0 * sp[q0 + 1] + c1 * sp[q + 1] + c2 * sp[o + 1] + c3 * sp[o1 + 1],
              z = c0 * sp[q0 + 2] + c1 * sp[q + 2] + c2 * sp[o + 2] + c3 * sp[o1 + 2];
            const rr = sp[q + 3] + (sp[o + 3] - sp[q + 3]) * tt;
            // into the body with a broad blend that narrows along the leg
            if (!skip) emit(px, py, pz, Math.max(pr, 0.0005), x, y, z, Math.max(rr, 0.0005), id, kb, G(0.14 * Math.exp(-arc[i] / 0.13) + 0.015), arc[i], true);
            px = x;
            py = y;
            pz = z;
            pr = rr;
          }
        }
        id++;
      }
      // the shell round them all
      for (let i = 1; i < m; i++) {
        if (Math.max(env[i], env[i - 1]) < 0.002) continue;
        // (blended into the body at least as broadly as the matter inside, so it holds the fillet too)
        const kb = 0.22 * Math.exp(-arc[i] / 0.22) + 0.02;
        emit(P[i * 3 - 3], P[i * 3 - 2], P[i * 3 - 1], env[i - 1] + MH, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], env[i] + MH, id, kb, 0.004, arc[i]);
      }
      id++;
      // the toes: laid on the floor where it landed, growing out with the rivulets; peeled off and hanging when it lifts
      const up = leg.swing ? 1 : 0;
      const peel = up ? smooth(0, 0.35, t - f.liftT) : 0;
      const fx = c.draw[F * 3],
        fy = c.draw[F * 3 + 1] - f.gnd * c.rad[F] * 1.1,
        fz = c.draw[F * 3 + 2];
      // only once the substance has got to the foot (a draining leg takes them back first)
      const tv = smooth(0.9, 1, leg.vis);
      for (const toe of f.toes) {
        if (tv < 0.02) break;
        const nn = toe.length / 5;
        let qx = fx,
          qy = fy,
          qz = fz,
          qr = 0.016 * (1 - 0.4 * peel) * tv;
        for (let j = 0; j < nn; j++) {
          const o = j * 5;
          const grown = smooth(toe[o + 4] - 0.03, toe[o + 4] + 0.05, t);
          if (grown <= 0.01) break;
          const sj = j / Math.max(1, nn - 1);
          // on the floor: sunk, so only a low ridge of it stands; lifted: drawn in under the foot, hanging, the tips last
          const lift = smooth(sj * 0.25, sj * 0.25 + 0.6, peel);
          const gx = toe[o],
            gz = toe[o + 2];
          const rr = toe[o + 3] * grown * (1 - 0.6 * lift) * tv;
          const gy = ground(gx, gz) - rr * 0.62;
          const hx = fx + (gx - f.at[0]) * 0.55,
            hz = fz + (gz - f.at[2]) * 0.55,
            hy = fy - 0.03 - 0.12 * sj;
          const x = gx + (hx - gx) * lift,
            y = gy + (hy - gy) * lift,
            z = gz + (hz - gz) * lift;
          if (rr > 0.003) both(qx, qy, qz, qr, x, y, z, rr, id, 0.04 + 0.1 * (1 - sj), (0.006 + 0.02 * (1 - sj)) * (1 - 0.6 * lift), G(0.015));
          qx = x;
          qy = y;
          qz = z;
          qr = rr;
        }
        id++;
      }
      gid++;
    });
  }
}

// what the alien page changes in the walk and the pods
export function alienWalk(params: { height: number; stepH: number }) {
  params.height = 0.72;
  params.stepH = 0.22;
  pod.lmax = 2.4;
  pod.fat = 0; // thin legs keep their radius: kept volume swells a drawn-back one into a ball
  pod.depth = 0.55;
  pod.splat = 0.3;
}
