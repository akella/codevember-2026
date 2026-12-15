// The blob: the same heavy body and balance as the creature, but its arms are pseudopods it grows and takes back.
//
// A pod has a fixed number of points and a length that changes: every segment's rest length is the length over
// the count, so growing and shrinking is continuous (no point ever jumps from one place to another), and the
// arm keeps its volume, fattening as it shortens and thinning as it stretches. Its contact is always the same point,
// with a soft pad of three after it lying on the floor.
//
// Standing, a pod reels itself in as the body comes over it, and lets itself out as the body goes on. To step it
// lets go and is drawn back toward the body, often almost into it, its socket sliding round the body toward where
// it is going; then it grows out over the floor, hangs, and falls onto it with a slap: the pad spreads and swells
// and the body shudders. Slowly out, quickly down: "ooo-pts".
import { Vector3 } from "three";
import { BODY, Chain, Creature, Leg, mulberry32, params, smooth } from "./creature.ts";
import { ground } from "./terrain.ts";

export const pod = {
  n: 22,
  pad: 3,
  lmax: 1.8, // longest the arch may grow, m
  lmin: 0.14,
  reel: 0.2, // how quickly a standing pod takes up and lets out its length, s
  depth: 0.75, // how far back into the body a stepping pod is drawn
  slow: 1.5, // steps take this much longer than the creature's
  splat: 1,
  fat: 1, // how much it keeps its volume (0: radius fixed)
  slide: 0.4, // how far a socket slides round the body toward the step, rad
  active: 6, // how many pods it keeps out (moods add and take away); the rest are taken into the body
  awayMin: 0.8, // shortest time a pod stays in, s
};

export class PodLeg extends Leg {
  phi0 = 0;
  sphi = 0; // where the socket is now
  len = 1; // the arch's length, m
  lenNom = 1;
  r0 = 0.15;
  prof!: Float32Array; // radius along the pod at its nominal length
  splat = 0;
  depth = 0.5;
  leave = false; // this step takes it into the body
  awayT = 0;
  vis = 1; // how much of it is out of the body, 0 to 1: how far along it the growing front has got
  emerging = false; // this step is it growing out of the body
  emergeAt: number | null = null; // where round the body it will come out
}

export class PodCreature extends Creature {
  build() {
    const r = this.rnd;
    const NL = 8;
    const n = pod.n,
      F = n - 1 - pod.pad;
    for (let i = 0; i < NL; i++) {
      const phi = ((i + 0.5) / NL) * Math.PI * 2 + (r() - 0.5) * 0.22;
      const c = new Chain(n, 0.06, r() * 100);
      c.segs = new Float32Array(n - 1);
      const leg = new PodLeg(i, phi, c, F, 0);
      leg.phi0 = leg.sphi = phi;
      this.placeSocket(leg);
      const sock = this.socket(phi, new Vector3());
      leg.homeR = Math.hypot(sock.x, sock.z) + 0.75 + r() * 0.25;
      leg.ratio = 1.04 + r() * 0.05;
      c.inv[0] = c.inv[1] = c.inv[2] = 0;
      c.inv[F] = 0;
      c.bodyFree = 4;
      c.stick = 0.92;
      // a thick blunt finger flaring into the body, a soft pad at its end
      leg.r0 = 0.14 + r() * 0.04;
      leg.prof = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const u = Math.min(1, k / F);
        let rad = leg.r0 * (0.48 + 0.52 * Math.pow(1 - u, 1.3));
        rad += 0.05 * Math.pow(Math.max(0, 1 - k / 5), 2);
        if (k > F) rad *= [1.0, 0.8, 0.3][k - F - 1] ?? 0.3; // a rounded end
        leg.prof[k] = rad;
        c.rad[k] = rad;
      }
      const q = mulberry32(977 + i * 131);
      leg.tempo = 0.75 + q() * 0.6;
      leg.liftK = 0.6 + q() * 1.1;
      leg.lazy = 0.75 + q() * 0.7;
      leg.wig = 0.5 + q() * 1.0;
      leg.wigSpeed = 0.5 + q() * 0.8;
      this.legs.push(leg);
      this.chains.push(c);
    }
    const order = this.legs.slice().sort((a, b) => a.phi - b.phi);
    order.forEach((l, k) => (l.nbr = [order[(k + NL - 1) % NL].i, order[(k + 1) % NL].i]));

    this.pose(0);
    for (const leg of this.legs as PodLeg[]) {
      const h = this.home(leg, 0);
      const c = leg.chain;
      const d = Math.hypot(h[0] - c.pos[6], h[1] - c.pos[7], h[2] - c.pos[8]);
      leg.len = leg.lenNom = d * leg.ratio + 0.04;
      this.applyLen(leg);
      leg.foot = [h[0], ground(h[0], h[2]) + c.rad[leg.F], h[2]];
    }
    this.targets();
    for (const c of this.chains) {
      c.pos.set(c.tgt);
      c.prev.set(c.tgt);
    }
    this.pose(0);
  }

  // the arm as the creature's, but the pad its own: it goes on from the end, along the floor when down; lifted, it
  // turns down to point at the floor it is about to hit
  targets() {
    super.targets();
    for (const leg of this.legs as PodLeg[]) {
      const c = leg.chain,
        F = leg.F,
        t = c.tgt;
      let dx = t[F * 3] - t[F * 3 - 3],
        dz = t[F * 3 + 2] - t[F * 3 - 1];
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      const lift = leg.liftNow;
      let x = t[F * 3],
        y = t[F * 3 + 1],
        z = t[F * 3 + 2];
      for (let k = F + 1; k < c.n; k++) {
        const j = k - F;
        const down = lift * (0.5 + 0.35 * j);
        const h = Math.cos(Math.min(1.4, down)),
          v = -Math.sin(Math.min(1.4, down));
        const sl = c.segs![k - 1];
        x += dx * h * sl;
        y += v * sl;
        z += dz * h * sl;
        y = Math.max(y, ground(x, z) + c.rad[k]);
        t[k * 3] = x;
        t[k * 3 + 1] = y;
        t[k * 3 + 2] = z;
        c.tw[k] = 0.25;
      }
    }
  }

  placeSocket(leg: PodLeg) {
    const sock = this.socket(leg.sphi, new Vector3());
    leg.exitL.set(Math.cos(leg.sphi) * 0.94, -0.3, Math.sin(leg.sphi) * 0.94).normalize();
    leg.hipL.copy(sock).addScaledVector(leg.exitL, -2 * leg.chain.seg);
  }

  // how much of its radius node k has under the growing front: the substance ends in a rounded drop, a little
  // swollen behind its edge as a viscous finger is, and nothing beyond it
  front(leg: PodLeg, k: number) {
    if (leg.vis >= 1) return 1;
    const c = leg.chain;
    let arc = 0,
      total = 0;
    for (let i = 0; i < c.n - 1; i++) {
      if (i < k) arc += c.segs![i];
      total += c.segs![i];
    }
    const w = Math.min(0.16, 0.05 + total * 0.12);
    const u = (leg.vis * (total + w) - arc) / w;
    if (u <= 0) return 0;
    const cap = u >= 1 ? 1 : Math.sqrt(u * (2 - u));
    return cap * (1 + 0.3 * (1 - leg.vis) * Math.exp(-(((u - 1.3) / 0.8) ** 2)));
  }

  // rest lengths and radii from the pod's length
  applyLen(leg: PodLeg) {
    const c = leg.chain,
      F = leg.F;
    const L = Math.max(pod.lmin, Math.min(pod.lmax, leg.len));
    c.seg = L / (F - 2);
    // the pad is drawn into the end while it is up, and spreads when it comes down
    const padSeg = Math.min(0.07, 0.02 + L * 0.05) * (1 - 0.6 * leg.liftNow) * (1 + 0.6 * leg.splat * pod.splat);
    for (let i = 0; i < c.n - 1; i++) c.segs![i] = i < F ? c.seg : padSeg;
    // keeps its volume: shorter is fatter
    const s = Math.min(1.5, Math.max(0.8, Math.pow(leg.lenNom / L, 0.5 * pod.fat)));
    // mass flowing out along a pod as it grows: a swelling that runs from the body to the end over the step
    const flow = leg.swing ? leg.r0 * 0.3 * Math.sin(Math.PI * Math.min(1, leg.t / 0.85)) : 0;
    const at = leg.swing ? F * smooth(0.05, 0.85, leg.t) : 0;
    for (let k = 0; k < c.n; k++) {
      // the slap swells the pad and the end of the arm, a wave that runs back up it
      const near = Math.exp(-Math.max(0, F - k) / 3);
      const sw = 1 + 0.45 * leg.splat * pod.splat * near;
      // a broad fillet into the body over its first 30 cm, whatever its length: a short pod is a drip, not a stick
      // (the root itself stays its size: inside the body a fat root would take the body's skin for its own)
      const arc = Math.min(k, F) * c.seg;
      const flare = k < 3 ? 0 : 0.06 * Math.pow(Math.max(0, 1 - arc / 0.3), 2);
      const bulge = flow * Math.exp(-(((k - at) / 2.5) ** 2));
      const fat = s * smooth(2, 6, k) + (1 - smooth(2, 6, k));
      // taken in, it shrinks into the body and is gone
      c.rad[k] = (leg.prof[k] * fat * sw + flare + bulge) * this.front(leg, k);
    }
    // a short fat pod sinks into the body near its root (the skin fuses them), rather than tearing itself on it
    c.bodyFree = Math.min(F - 3, 3 + Math.ceil(0.22 / c.seg));
    c.bodyPad = 0.35;
    // the socket rides with the length: hip a little inside the body
    this.placeSocket(leg);
  }

  // standing: reel in and let out, so the arch keeps its shape as the body walks over it
  roll(dt: number) {
    this.manage(dt);
    for (const leg of this.legs as PodLeg[]) {
      // how far out along it the substance is: none in the body; growing out, it flows along the pod from the body
      // to the floor; going in it drains back from the end; a deep step drains part way and flows out again
      let g = 1;
      if (leg.away) g = 0;
      else if (leg.swing && leg.leave) g = 1 - smooth(0.04, 0.5, leg.t);
      else if (leg.swing && leg.emerging) g = Math.pow(smooth(0, 0.82, leg.t), 0.85);
      else if (leg.swing) g = 1 - 0.55 * smooth(0.5, 1.1, leg.depth) * Math.pow(Math.sin(Math.PI * Math.min(1, leg.t / 0.78)), 1.5);
      leg.vis += (g - leg.vis) * Math.min(1, dt / 0.05);
      leg.roll += dt;
      leg.slack = 0;
      // the slap swells in over a few frames and goes down slowly
      const age = this.time - leg.landed;
      leg.splat = leg.swing || age > 2 ? 0 : smooth(0, 0.07, age) * Math.exp(-age / 0.3);
      const c = leg.chain;
      if (!leg.swing) {
        const d = Math.hypot(leg.foot[0] - c.pos[6], leg.foot[1] - c.pos[7], leg.foot[2] - c.pos[8]);
        const want = Math.min(pod.lmax, d * leg.ratio + 0.04);
        leg.len += (want - leg.len) * Math.min(1, dt / pod.reel);
        // the socket creeps back to its place
        leg.sphi += (leg.phi0 - leg.sphi) * Math.min(1, dt / 1.5);
      }
      this.applyLen(leg);
    }
  }

  // how many pods are out: one more than wanted goes in at its next step; too few (or the support thin), the one
  // that has been in longest comes out where the pods are fewest, ahead of the way it is going
  wantLeave = false;
  lastChange = 0;
  target() {
    const o = { creep: 0, scuttle: 2, stalk: -1, freeze: -1 } as Record<string, number>;
    return Math.max(4, Math.min(8, pod.active + (params.moods ? (o[this.mood] ?? 0) : 0)));
  }
  manage(dt: number) {
    const legs = this.legs as PodLeg[];
    const out = legs.filter((l) => !l.away && !l.leave).length;
    const want = this.target();
    this.wantLeave = out > want && this.time - this.lastChange > 1.2;
    const away = legs.filter((l) => l.away);
    for (const l of away) l.awayT += dt;
    const thin = this.margin < 0.12;
    if ((out < want || thin) && away.length && !away.some((l) => l.emergeAt !== null)) {
      const l = away.sort((a, b) => b.awayT - a.awayT)[0];
      if (l.awayT > (thin ? 0.15 : pod.awayMin)) l.emergeAt = this.gapAngle(l);
    }
    for (const l of away) {
      if (l.emergeAt === null) continue;
      // the socket slides round under the skin to where it will come out
      let da = l.emergeAt - l.sphi;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      l.sphi += Math.sign(da) * Math.min(Math.abs(da), dt * 3);
      if (Math.abs(da) < 0.05) this.emerge(l);
    }
  }
  // the middle of the widest gap between the pods that are out, leaning toward the way it goes
  gapAngle(self: PodLeg) {
    const v = this.vel.clone().applyQuaternion(this.q.clone().invert());
    const av = Math.atan2(v.z, v.x),
      sp = Math.min(1, Math.hypot(v.x, v.z) / 0.3);
    const others = (this.legs as PodLeg[]).filter((l) => l !== self && (!l.away || l.emergeAt !== null)).map((l) => (l.away ? l.emergeAt! : l.phi0));
    let best = self.sphi,
      bs = -1e9;
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      let gap = Math.PI;
      for (const o of others) gap = Math.min(gap, Math.abs(Math.atan2(Math.sin(a - o), Math.cos(a - o))));
      const score = gap + 0.35 * sp * Math.cos(a - av);
      if (score > bs) ((bs = score), (best = a));
    }
    return best;
  }
  // neighbours round the ring among the pods that are out (or leaving), so "a neighbour is up" means one out there
  relink() {
    const order = this.legs.filter((l) => !l.away).sort((a, b) => a.phi - b.phi);
    const NL = order.length;
    for (const l of this.legs) l.nbr = [];
    order.forEach((q, k) => (q.nbr = [order[(k + NL - 1) % NL].i, order[(k + 1) % NL].i]));
  }
  // widest gap between the pods that would be left out, rad
  gapWithout(self: PodLeg) {
    const a = (this.legs as PodLeg[])
      .filter((l) => l !== self && !l.away && !l.leave)
      .map((l) => Math.atan2(Math.sin(l.phi0), Math.cos(l.phi0)))
      .sort((x, y) => x - y);
    if (a.length < 2) return Math.PI * 2;
    let g = a[0] + Math.PI * 2 - a[a.length - 1];
    for (let i = 1; i < a.length; i++) g = Math.max(g, a[i] - a[i - 1]);
    return g;
  }
  emerge(l: PodLeg) {
    l.away = false;
    l.emergeAt = null;
    l.phi = l.phi0 = l.sphi;
    this.relink();
    // a fresh step from where it lies tucked in
    l.from = l.foot.slice();
    this.stepShape(l, true);
    l.dur = Math.max(0.7, l.dur * pod.slow * 1.2);
    l.depth = 0.05;
    l.probe = false;
    l.emerging = true;
    l.vis = 0;
    l.t = 0;
    const h = this.home(l, params.stepDur * 0.5 + params.lead);
    l.to = [h[0], h[1] + l.chain.rad[l.F], h[2]];
    this.lastChange = this.time;
  }

  // the body is soft too: a slap or a drop flattens it and it springs back, it stretches as it goes, and it swells
  // as pods are taken into it
  squash = 0;
  squashV = 0;
  lastVy = 0;
  soft(dt: number) {
    if (!dt) return;
    const ay = (this.vel.y - this.lastVy) / dt;
    this.lastVy = this.vel.y;
    this.squashV += (-90 * this.squash - 7 * this.squashV - 0.012 * ay) * dt;
    this.squash = Math.max(-0.15, Math.min(0.22, this.squash + this.squashV * dt));
    let inside = 0;
    for (const l of this.legs as PodLeg[]) inside += Math.max(0, 1 - l.len / 0.5) + 1.5 * (1 - l.vis);
    const swell = 1 + 0.02 * inside;
    const fwd = 1 + 0.1 * Math.min(1, this.speedNow);
    const s = this.squash;
    this.bodyR.ry = (BODY.ry * (1 - s) * swell) / Math.sqrt(fwd);
    this.bodyR.rx = (BODY.rx * (1 + s * 0.5) * swell) / Math.sqrt(fwd);
    this.bodyR.rz = BODY.rz * (1 + s * 0.5) * swell * fwd;
  }
  step(dt: number) {
    super.step(dt);
    this.soft(dt);
  }

  liftOff(leg: Leg, lead: number, moving: boolean) {
    const l = leg as PodLeg;
    l.from = l.foot.slice();
    this.stepShape(l, moving);
    l.dur = Math.max(0.45, l.dur * pod.slow);
    // mostly drawn well back, now and then all the way in, now and then only lifted and put on
    const x = this.rnd();
    l.depth = pod.depth * (x < 0.25 ? 1.25 : x < 0.85 ? 0.55 + this.rnd() * 0.5 : 0.15);
    // one too many out: this one goes into the body
    if (this.wantLeave && this.gapWithout(l) < 1.9 && this.margin > 0.25) {
      l.leave = true;
      l.depth = 1.3;
      this.wantLeave = false;
      this.lastChange = this.time;
    }
    const h = this.home(l, lead);
    l.to = [h[0], h[1] + l.chain.rad[l.F], h[2]];
  }

  swingMove(leg: Leg, dt: number, lead: number) {
    const l = leg as PodLeg;
    const c = l.chain;
    if (l.away) {
      // in the body: its end tucked at the socket, as short as it goes
      const k = Math.min(1, dt / 0.15);
      for (let q = 0; q < 3; q++) l.foot[q] += (c.pos[6 + q] - l.foot[q]) * k;
      l.len += (pod.lmin - l.len) * Math.min(1, dt / 0.2);
      l.liftNow = 0.5;
      return;
    }
    if (l.leave && l.t >= 0.5) {
      l.leave = false;
      l.away = true;
      l.awayT = 0;
      this.relink();
      return;
    }
    l.t += dt / l.dur;
    if (l.t < 0.6 && !l.probe) {
      const h = this.home(l, lead * (1 - l.t));
      l.to = [h[0], h[1] + c.rad[l.F], h[2]];
    }
    const t = Math.min(1, l.t);
    const hx = c.pos[6],
      hy = c.pos[7],
      hz = c.pos[8];
    // over the floor: eased from where it was to where it goes, arriving over it before it falls
    const e = smooth(0, 0.8, t);
    const bx = l.from[0] + (l.to[0] - l.from[0]) * e,
      bz = l.from[2] + (l.to[2] - l.from[2]) * e;
    // drawn back toward the body most in the middle, out again after
    // a probe stays out, reaching; a step is drawn in
    const pull = Math.min(0.92, l.depth) * (l.probe ? 0.25 : 1) * Math.pow(Math.sin(Math.PI * Math.min(1, t / 0.78)), 1.5);
    const x = bx + (hx - bx) * pull,
      z = bz + (hz - bz) * pull;
    const gy = ground(x, z) + c.rad[l.F];
    // up slowly and tucked toward the socket, held, then let fall, faster and faster, onto the floor
    const hover = Math.min(l.h, l.probe ? 0.42 : 0.3) * smooth(0, 0.5, t);
    // (coming out of the body it starts from up at the socket)
    const lift0 = Math.max(0, l.from[1] - (ground(l.from[0], l.from[2]) + c.rad[l.F])) * (1 - smooth(0, 0.55, t));
    const yUp = gy + hover + Math.max(0, hy - gy) * pull * 0.6 + lift0;
    const f = Math.max(0, (t - 0.7) / 0.3);
    const y = yUp + (gy - yUp) * f * f;
    l.liftNow = Math.min(1, Math.max(0, (y - gy) / 0.25)) * (l.probe ? 1.4 : 1);
    l.foot = [x, Math.max(y, gy), z];
    // it grows to where its end is
    const d = Math.hypot(x - hx, y - hy, z - hz);
    const want = Math.max(pod.lmin, Math.min(pod.lmax, d * l.ratio + 0.03));
    l.len += (want - l.len) * Math.min(1, dt / 0.09);
    // drawn in, its socket slides round the body toward the step
    const v = new Vector3(l.to[0] - this.pos.x, 0, l.to[2] - this.pos.z).applyQuaternion(this.q.clone().invert());
    let da = Math.atan2(v.z, v.x) - l.phi0;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const sT = l.phi0 + Math.max(-pod.slide, Math.min(pod.slide, da));
    l.sphi += (sT - l.sphi) * Math.min(1, dt * 6 * pull);
    if (l.t >= 1) {
      l.swing = false;
      l.probe = false;
      l.emerging = false;
      l.liftNow = 0;
      l.foot = [x, gy, z];
      l.landed = this.time;
      // the slap: the pad spreads and swells, the body shudders toward it
      const k = 0.9 * pod.splat;
      const loc = new Vector3(x - this.pos.x, 0, z - this.pos.z).normalize().applyQuaternion(this.q.clone().invert());
      this.jigV.x += loc.x * k * 0.5;
      this.jigV.z += loc.z * k * 0.5;
      this.jigV.y -= k;
      this.squashV += 1.2 * pod.splat;
    }
  }
}
