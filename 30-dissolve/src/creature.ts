// The creature: a heavy body held up only by what its planted feet can push, and legs that are chains of points.
//
// Body. A rigid body with mass and inertia, under gravity. Each step its controller asks for the push and twist
// that would bring it to the height, tilt, heading and speed it wants (a wrench); that is shared among the
// planted feet by least squares, then every foot's share is cut back to what a foot on the ground can give: it
// pushes and only grips a little, and slides past friction. What is left is applied. When the centre of mass
// leaves the support of the planted feet the twist it needs cannot be made, and it tips: that is its balance.
//
// Gait. A foot steps when it has fallen too far behind its home under the moving body, if its neighbours are down,
// not too many are up, and the rest still hold the body (the centre over their polygon). Urgent steps go anyway.
//
// Legs. Position based dynamics: points joined by distances, under gravity, kept out of the ground (with
// friction, so roots stick and drag) and out of the body. Muscle tone pulls each leg toward an arch fitted to its
// length between the socket and the foot (the IK), so what is seen is the arch plus everything physics adds.
// Roots and side legs hang from the legs with a weak pull to a rest shape in their parent's frame.
import { Matrix4, Quaternion, Vector3 } from "three";
import { ground, groundNormal } from "./terrain.ts";

export const params = {
  speed: 0.45,
  turn: 0.9,
  stepDur: 0.6,
  stepH: 0.16,
  stepThr: 0.3,
  lead: 0.32,
  maxSwing: 3,
  margin: 0.1,
  grip: 0.08,
  mu: 1.0,
  height: 0.44,
  tone: 0.12,
  tailTone: 0.04,
  rootTone: 0.03,
  drag: 2.2,
  iters: 8,
  substeps: 2,
  kp: 22,
  kd: 5.5,
  kr: 17,
  kw: 4.5,
  kv: 3.5,
  lean: 0.1,
  jiggle: 1,
  wander: true,
  wave: 0.06,
  waveSpeed: 1.3,
  waveK: 5,
  coil: 1,
  noRope: false,
  moods: true,
  sway: 7,
  roll: 0.09,
  leanIn: 0.16,
  humpSoft: 0.06, // how gently the arch takes up spare length near taut
};

export const BODY = { rx: 0.6, ry: 0.55, rz: 0.66, flat: 0.5 };
export const GRAV = 9.81;
export const SEG = 0.075;
const BSEG = 0.05;

export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Chain {
  n: number;
  seg: number;
  pos: Float32Array;
  draw: Float32Array; // pos smoothed along the chain, for drawing only: kinks at joints show on a mirror coat
  prev: Float32Array;
  tgt: Float32Array;
  tw: Float32Array;
  rad: Float32Array;
  inv: Float32Array;
  arc: Float32Array; // arc length from the root, m
  contact: Uint8Array;
  segs: Float32Array | null = null; // rest length of each segment, when they differ
  parent: Chain | null = null;
  at = 0;
  level = 0;
  // rest shape, for branches: turned aside, tilted down, curling, tip curling up
  side = 0;
  tilt = 0;
  curl = 0;
  tipCurl = 0;
  stick = 0.8;
  seed: number;
  bodyFree = 0; // nodes below this are not pushed out of the body
  bodyPad = 1; // how much of a node's radius it is kept out of the body by
  constructor(n: number, seg: number, seed: number) {
    this.n = n;
    this.seg = seg;
    this.seed = seed;
    this.pos = new Float32Array(n * 3);
    this.draw = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.tgt = new Float32Array(n * 3);
    this.tw = new Float32Array(n);
    this.rad = new Float32Array(n);
    this.inv = new Float32Array(n).fill(1);
    this.arc = new Float32Array(n);
    this.contact = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.arc[i] = i * seg;
  }
}

export class Leg {
  i: number;
  phi: number;
  hipL = new Vector3(); // root node 0, body local
  exitL = new Vector3();
  chain: Chain;
  F: number; // the node planted on the ground: chosen at each lift so the arch over the ground stays low
  Fnom: number; // the nominal one, that the radius and the branches are laid out by
  ratio = 1.25; // arch length over the straight distance from socket to foot, at landing
  homeR: number;
  swing = false;
  foot = [0, 0, 0];
  from = [0, 0, 0];
  to = [0, 0, 0];
  t = 0;
  dur = 0.4;
  h = 0.25;
  landed = 0;
  err = 0;
  roll = 0; // time since the contact last rolled
  slack = 0; // nodes of arm the contact could not take up, rolled in as far as it may
  load = 1; // how much of the body this foot will take: eased in after landing, eased off before a step
  nbr: number[] = [];
  branches: Chain[] = [];
  // its own character, so no two arms move alike
  tempo = 1; // how long its steps take
  liftK = 1; // how high it lifts
  lazy = 1; // how far behind it lets itself fall before stepping
  wig = 1; // how much it writhes, and how fast
  wigSpeed = 1;
  // this step's shape
  bow = 0; // sideways bow of the path, metres
  over = 0; // overshoot past the place, pulled back as it lands
  snap = 0; // 0 eases out, 1 throws itself out and hangs before landing
  probe = false; // a high reach that feels the air
  liftNow = 0; // how far up it is, 0 to 1
  hump = NaN; // the arch's hump, eased
  away = false; // taken into the body (pods)
  constructor(i: number, phi: number, chain: Chain, F: number, homeR: number) {
    this.i = i;
    this.phi = phi;
    this.chain = chain;
    this.F = F;
    this.Fnom = F;
    this.homeR = homeR;
  }
  get archLen() {
    return (this.F - 2) * this.chain.seg;
  }
}

// solves the 6x6 system a x = b in place (gaussian elimination with pivoting)
function solve6(a: Float64Array, b: Float64Array) {
  for (let c = 0; c < 6; c++) {
    let p = c;
    for (let r = c + 1; r < 6; r++) if (Math.abs(a[r * 6 + c]) > Math.abs(a[p * 6 + c])) p = r;
    if (p !== c) {
      for (let k = 0; k < 6; k++) [a[c * 6 + k], a[p * 6 + k]] = [a[p * 6 + k], a[c * 6 + k]];
      [b[c], b[p]] = [b[p], b[c]];
    }
    const d = a[c * 6 + c];
    for (let r = c + 1; r < 6; r++) {
      const f = a[r * 6 + c] / d;
      for (let k = c; k < 6; k++) a[r * 6 + k] -= f * a[c * 6 + k];
      b[r] -= f * b[c];
    }
  }
  for (let r = 5; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < 6; k++) s -= a[r * 6 + k] * b[k];
    b[r] = s / a[r * 6 + r];
  }
}

// convex hull (xz) of points, counter-clockwise
export function hull(pts: number[][]): number[][] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: number[][] = [],
    up: number[][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// signed distance of point inside a ccw hull (positive inside)
export function inside(h: number[][], x: number, z: number): number {
  if (h.length < 3) return -1;
  let d = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i],
      b = h[(i + 1) % h.length];
    const ex = b[0] - a[0],
      ez = b[1] - a[1];
    const l = Math.hypot(ex, ez) || 1;
    // inward normal of a ccw edge is (-ez, ex): the nearest edge decides
    d = Math.min(d, ((x - a[0]) * -ez + (z - a[1]) * ex) / l);
  }
  return d;
}

export class Creature {
  pos = new Vector3(0, 1, 0);
  vel = new Vector3();
  q = new Quaternion();
  w = new Vector3();
  mass = 40;
  Ib = new Vector3();
  legs: Leg[] = [];
  chains: Chain[] = []; // in solve order: legs, then branches by level
  time = 0;
  // intent
  goal = [3, 0, 2];
  speedNow = 0;
  pause = 0;
  // mood: creeping, scuttling, frozen still, stalking high; each sets these, eased
  mood = "creep";
  moodT = 2;
  mod = { speed: 1, height: 0, tempo: 1, lift: 1, swing: 3, wig: 1 };
  modT = { speed: 1, height: 0, tempo: 1, lift: 1, swing: 3, wig: 1 };
  heading = 0;
  // the way it goes, if not the way it faces (null: it goes where it faces)
  moveDir: number | null = null;
  // body wobble, body local
  jig = new Vector3();
  jigV = new Vector3();
  lastVel = new Vector3();
  // the body's radii as drawn (a blob squashes them)
  bodyR = { rx: BODY.rx, ry: BODY.ry, rz: BODY.rz };
  // what the feet did, for drawing
  support: number[][] = [];
  com = [0, 0];
  margin = 0;
  rnd: () => number;
  // how steeply an arm comes down onto its contact (the y of its direction there, before normalising)
  arrive = -0.12;

  constructor(seed = 3) {
    this.rnd = mulberry32(seed);
    const { rx, ry, rz } = BODY;
    const m = this.mass;
    this.Ib.set((m / 5) * (ry * ry + rz * rz), (m / 5) * (rx * rx + rz * rz), (m / 5) * (rx * rx + ry * ry));
    this.pos.set(0, ground(0, 0) + params.height, 0);
    this.build();
    this.smoothDraw();
  }

  socket(phi: number, out: Vector3) {
    const { rx, ry, rz, flat } = BODY;
    const u = new Vector3(Math.cos(phi), -0.3, Math.sin(phi)).normalize();
    out.set(u.x * rx, u.y * ry * (flat + (1 - flat) * smooth(-0.7, 0.35, u.y)), u.z * rz);
    return out;
  }

  build() {
    const r = this.rnd;
    // eight arms, tapering all the way from a thick base to a fine tip
    const NL = 8;
    for (let i = 0; i < NL; i++) {
      const phi = ((i + 0.5) / NL) * Math.PI * 2 + (r() - 0.5) * 0.22;
      const archLen = 1.2 + r() * 0.2;
      const total = 2.6 + r() * 0.5;
      const F = Math.round(archLen / SEG) + 2;
      const n = Math.round(total / SEG) + 1;
      const c = new Chain(n, SEG, r() * 100);
      const leg = new Leg(i, phi, c, F, 0);
      const sock = this.socket(phi, new Vector3());
      // out sideways and a little down, to fall to the floor and meet it along its length
      leg.exitL.set(Math.cos(phi) * 0.94, -0.3, Math.sin(phi) * 0.94).normalize();
      leg.hipL.copy(sock).addScaledVector(leg.exitL, -2 * SEG);
      leg.homeR = Math.hypot(sock.x, sock.z) + 0.8 + r() * 0.2;
      leg.ratio = 1.03 + r() * 0.05;
      c.inv[0] = c.inv[1] = c.inv[2] = 0;
      c.inv[F] = 0;
      c.bodyFree = 4;
      c.stick = 0.92;
      const rRoot = 0.13 + r() * 0.04;
      for (let k = 0; k < n; k++) {
        const u = k / (n - 1);
        let rad = rRoot * Math.pow(1 - u, 0.85) + 0.004;
        rad += 0.035 * Math.pow(Math.max(0, 1 - k / 5), 2);
        c.rad[k] = rad;
      }
      // character from its own stream, so the shape of the creature stays what it was
      const q = mulberry32(977 + i * 131);
      leg.tempo = 0.7 + q() * 0.75;
      leg.liftK = 0.55 + q() * 1.3;
      leg.lazy = 0.7 + q() * 0.8;
      leg.wig = 0.5 + q() * 1.2;
      leg.wigSpeed = 0.6 + q() * 1.1;
      this.legs.push(leg);
      this.chains.push(c);
    }
    // neighbours round the ring
    const order = this.legs.slice().sort((a, b) => a.phi - b.phi);
    order.forEach((l, k) => (l.nbr = [order[(k + NL - 1) % NL].i, order[(k + 1) % NL].i]));

    // a few fine curling tendrils near the tips, nothing that reads as another leg
    const lvl2: Chain[] = [];
    for (const leg of this.legs) {
      const c = leg.chain;
      const nT = Math.floor(r() * 3);
      for (let s = 0; s < nT; s++) {
        const at = Math.round(c.n * (0.55 + r() * 0.3));
        const len = 0.14 + r() * 0.2;
        const nb = Math.max(4, Math.round(len / BSEG) + 1);
        const b = new Chain(nb, BSEG, r() * 100);
        b.parent = c;
        b.at = at;
        b.side = (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.7);
        b.tilt = -0.05;
        b.curl = (r() - 0.5) * 0.4;
        b.tipCurl = 3 + r() * 2;
        b.level = 1;
        b.stick = 0.85;
        b.inv[0] = 0;
        const r0 = c.rad[at] * 0.7;
        for (let k = 0; k < nb; k++) b.rad[k] = Math.max(0.003, r0 * Math.pow(1 - k / (nb - 1), 0.9));
        b.tw.fill(params.rootTone * 2);
        leg.branches.push(b);
        this.chains.push(b);
      }
    }
    this.chains.push(...lvl2);

    // first pose: every leg planted at home, its chain laid along its target
    this.pose(0);
    for (const leg of this.legs) {
      const h = this.home(leg, 0);
      this.setF(leg, this.chooseF(leg, h));
      leg.foot = [h[0], ground(h[0], h[2]) + leg.chain.rad[leg.F], h[2]];
    }
    this.targets();
    for (const c of this.chains) {
      if (c.parent) this.branchTargets(c);
      c.pos.set(c.tgt);
      c.prev.set(c.tgt);
    }
    this.pose(0);
  }

  // body local -> world
  toWorld(l: Vector3, out: Vector3) {
    return out.copy(l).applyQuaternion(this.q).add(this.pos);
  }
  yaw(): number {
    const f = new Vector3(0, 0, 1).applyQuaternion(this.q);
    return Math.atan2(f.x, f.z);
  }

  // where a leg's foot belongs under the body, with lead seconds of the body's motion added
  home(leg: Leg, lead: number): number[] {
    const yw = this.yaw();
    const a = leg.phi;
    // body local (cos a, 0, sin a) turned by yaw about y (forward +z)
    const lx = Math.cos(a) * leg.homeR,
      lz = Math.sin(a) * leg.homeR;
    const c = Math.cos(yw),
      s = Math.sin(yw);
    const rx = lx * c + lz * s,
      rz = -lx * s + lz * c;
    // turning: rotate the offset by w.y * lead
    const ang = this.w.y * lead;
    const ca = Math.cos(ang),
      sa = Math.sin(ang);
    const x = this.pos.x + rx * ca + rz * sa + this.vel.x * lead;
    const z = this.pos.z - rx * sa + rz * ca + this.vel.z * lead;
    return [x, ground(x, z), z];
  }

  // which node to plant at target so the arch is `ratio` times the straight way from the socket
  chooseF(leg: Leg, target: number[]): number {
    const c = leg.chain;
    const d = Math.hypot(target[0] - c.pos[6], target[1] - c.pos[7], target[2] - c.pos[8]);
    // slack for the stride the body will make over the foot while it stands
    const L = d * leg.ratio + 0.05;
    return this.clampF(leg, Math.round(L / SEG) + 2);
  }
  // how far along the arm the contact may be: not into the body, and the last nodes kept free to coil
  clampF(leg: Leg, F: number) {
    return Math.max(Math.max(8, leg.Fnom - 9), Math.min(Math.min(leg.chain.n - 8, leg.Fnom + 12), F));
  }
  setF(leg: Leg, F: number) {
    const c = leg.chain;
    if (F === leg.F) return;
    c.inv[leg.F] = 1;
    for (let d = 0; d < 3; d++) c.prev[leg.F * 3 + d] = c.pos[leg.F * 3 + d];
    leg.F = F;
    c.inv[F] = 0;
  }

  pose(_dt: number) {
    // root nodes ride the body
    const v = new Vector3(),
      e = new Vector3();
    for (const leg of this.legs) {
      const c = leg.chain;
      e.copy(leg.exitL).applyQuaternion(this.q);
      this.toWorld(leg.hipL, v);
      for (let k = 0; k < 3; k++) {
        c.pos[k * 3] = v.x + e.x * c.seg * k;
        c.pos[k * 3 + 1] = v.y + e.y * c.seg * k;
        c.pos[k * 3 + 2] = v.z + e.z * c.seg * k;
      }
      c.pos[leg.F * 3] = leg.foot[0];
      c.pos[leg.F * 3 + 1] = leg.foot[1];
      c.pos[leg.F * 3 + 2] = leg.foot[2];
    }
  }

  // ---- intent: wander from goal to goal, resting between
  setMood(m: string) {
    const r = this.rnd;
    this.mood = m;
    const T = this.modT;
    if (m === "creep")
      (Object.assign(T, {
        speed: 0.55 + r() * 0.3,
        height: 0,
        tempo: 1,
        lift: 1,
        swing: 3,
        wig: 1,
      }),
        (this.moodT = 2 + r() * 3));
    if (m === "scuttle")
      (Object.assign(T, {
        speed: 1.5 + r() * 0.4,
        height: -0.08,
        tempo: 0.62,
        lift: 0.7,
        swing: 4,
        wig: 0.6,
      }),
        (this.moodT = 0.8 + r() * 1.6));
    if (m === "freeze")
      (Object.assign(T, {
        speed: 0,
        height: -0.04 - r() * 0.06,
        tempo: 1,
        lift: 1,
        swing: 1,
        wig: 2.2,
      }),
        (this.moodT = 0.5 + r() * 1.8));
    if (m === "stalk")
      (Object.assign(T, {
        speed: 0.3 + r() * 0.15,
        height: 0.1 + r() * 0.06,
        tempo: 1.5,
        lift: 2,
        swing: 3,
        wig: 1.4,
      }),
        (this.moodT = 2 + r() * 3));
  }
  moods(dt: number) {
    this.moodT -= dt;
    if (this.moodT <= 0) {
      const x = this.rnd();
      // a burst is often followed by a freeze, as if listening
      const next = this.mood === "scuttle" && x < 0.6 ? "freeze" : x < 0.35 ? "creep" : x < 0.6 ? "scuttle" : x < 0.8 ? "stalk" : "freeze";
      this.setMood(next === this.mood ? "creep" : next);
    }
    // speed lurches: fast to start a burst and to stop dead, slower otherwise
    const M = this.mod,
      T = this.modT;
    const fast = this.mood === "scuttle" || this.mood === "freeze";
    const k = Math.min(1, dt * (fast ? 5 : 1.5));
    for (const key of ["speed", "height", "tempo", "lift", "wig"] as const) M[key] += (T[key] - M[key]) * k;
    M.swing = T.swing;
  }

  intent(dt: number) {
    const P = params;
    if (P.moods) this.moods(dt);
    else
      Object.assign(this.mod, {
        speed: 1,
        height: 0,
        tempo: 1,
        lift: 1,
        swing: P.maxSwing,
        wig: 1,
      });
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
      want *= smooth(0.8, 2.0, dist);
      // it doesn't go straight: the way it heads wanders about the way to its goal
      const t = this.time;
      const wob = P.moods ? 0.45 * Math.sin(t * 0.31 + 1.3) + 0.25 * Math.sin(t * 0.83 + 4.1) : 0;
      this.heading = Math.atan2(dx, dz) + wob * smooth(1.2, 3, dist);
    }
    want *= this.mod.speed;
    let err = this.heading - this.yaw();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    want *= Math.max(0.15, Math.cos(err));
    this.speedNow += (want - this.speedNow) * Math.min(1, dt * (this.mood === "scuttle" || this.mood === "freeze" ? 4 : 1.2));
    return err;
  }
  pickGoal() {
    const r = this.rnd;
    for (let k = 0; k < 20; k++) {
      const a = r() * Math.PI * 2,
        d = 2.5 + r() * 5;
      const x = this.pos.x + Math.sin(a) * d,
        z = this.pos.z + Math.cos(a) * d;
      if (Math.hypot(x, z) < 9) {
        this.goal = [x, 0, z];
        return;
      }
    }
    this.goal = [0, 0, 0];
  }
  goto(x: number, z: number) {
    this.goal = [x, 0, z];
    this.pause = 0;
  }

  // ---- gait
  // a standing arm rolls on its contact: as the body walks over it the arch would bunch into a hump or pull taut,
  // so the planted node moves one along the arm (toward the tip when taut, toward the body when slack), pinned
  // where that node already lies on the floor. The arm feeds through the contact as an octopus arm does
  roll(dt: number) {
    for (const leg of this.legs) {
      leg.roll += dt;
      if (leg.swing) continue;
      const c = leg.chain;
      const k = leg.F * 3;
      const d = Math.hypot(c.pos[k] - c.pos[6], c.pos[k + 1] - c.pos[7], c.pos[k + 2] - c.pos[8]);
      const want = (d * leg.ratio + 0.05) / SEG + 2;
      let F = leg.F;
      // taut rolls at once; slack waits a little, so the contact doesn't flicker
      if (want > F + 0.8) F++;
      else if (want < F - 0.8 && leg.roll > 0.06) F--;
      F = this.clampF(leg, F);
      leg.slack = Math.max(0, F - 0.8 - want);
      if (F === leg.F) continue;
      const x = c.pos[F * 3],
        z = c.pos[F * 3 + 2];
      this.setF(leg, F);
      leg.foot = [x, ground(x, z) + c.rad[F], z];
      leg.roll = 0;
    }
  }

  gait(dt: number) {
    this.roll(dt);
    const P = params;
    const moving = this.speedNow > 0.05 || Math.abs(this.w.y) > 0.15;
    const lead = P.stepDur * 0.5 + P.lead;
    let up = 0;
    for (const leg of this.legs) {
      if (leg.swing) this.swingMove(leg, dt, lead);
      if (leg.swing && !leg.away) up++;
    }
    // candidates: stance feet far from where they should be
    const hipW = new Vector3();
    const cand: Leg[] = [];
    for (const leg of this.legs) {
      if (leg.swing) continue;
      const h = this.home(leg, lead);
      leg.err = Math.hypot(leg.foot[0] - h[0], leg.foot[2] - h[2]);
      this.toWorld(leg.hipL, hipW);
      const reach = Math.hypot(leg.foot[0] - hipW.x, leg.foot[1] - hipW.y, leg.foot[2] - hipW.z) / (leg.archLen + 2 * leg.chain.seg);
      if (reach > 0.97) leg.err += (reach - 0.97) * 4;
      // an arm the body has walked over bunches up: better lifted and put ahead
      leg.err += Math.min(0.2, leg.slack * SEG * 1.5);
      const thr = (moving ? P.stepThr : 0.09) * leg.lazy;
      if (leg.err > thr && this.time - leg.landed > 0.12) cand.push(leg);
    }
    cand.sort((a, b) => b.err - a.err);
    const cx = this.pos.x + this.vel.x * 0.15,
      cz = this.pos.z + this.vel.z * 0.15;
    for (const leg of cand) {
      if (up >= (moving ? this.mod.swing : 1)) break;
      if (this.mood === "freeze" && leg.err < P.stepThr * 2.5) continue;
      // never a whole side at once: a neighbour up waits, unless this foot is very far behind
      const urgent = leg.err > P.stepThr * 2.2;
      if (leg.err < P.stepThr * 3.5 && leg.nbr.some((j) => this.legs[j].swing && !this.legs[j].away)) continue;
      const rest = this.legs.filter((l) => !l.swing && l !== leg).map((l) => [l.foot[0], l.foot[2]]);
      // never a lift that leaves the body over nothing; a hurried one may cut the margin, not cross it
      const m = inside(hull(rest), cx, cz);
      if (m < (urgent ? 0.02 : P.margin)) continue;
      leg.swing = true;
      leg.t = 0;
      this.liftOff(leg, lead, moving);
      up++;
    }
    this.fidget(dt, up);
  }

  // one frame of a lifted foot's way through the air
  swingMove(leg: Leg, dt: number, lead: number) {
    leg.t += dt / leg.dur;
    if (leg.t < 0.7 && !leg.probe) {
      const h = this.home(leg, lead * (1 - leg.t));
      leg.to = [h[0], h[1] + leg.chain.rad[leg.F], h[2]];
    }
    // the node it will plant keeps up with where it will land, one at a time, so it arrives fitting
    {
      const want = this.chooseF(leg, leg.to);
      if (want !== leg.F) {
        const F = leg.F + Math.sign(want - leg.F);
        const c = leg.chain;
        c.inv[leg.F] = 1;
        leg.F = F;
        c.inv[F] = 0;
      }
    }
    if (leg.t >= 1) {
      leg.swing = false;
      leg.probe = false;
      leg.liftNow = 0;
      leg.foot = leg.to.slice();
      leg.landed = this.time;
    } else {
      const t = leg.t;
      // along: eased, or thrown out fast to hang over the place before coming down; past it, and back
      const e0 = smooth(0.08, 0.85, t);
      const thrown = 1 - Math.pow(1 - smooth(0.05, 0.6, t), 3);
      let eh = e0 + (thrown - e0) * leg.snap;
      eh += leg.over * Math.sin(Math.PI * smooth(0.45, 1, t));
      const ax = leg.to[0] - leg.from[0],
        az = leg.to[2] - leg.from[2];
      const al = Math.hypot(ax, az) || 1;
      const bw = leg.bow * Math.sin(Math.PI * Math.min(1, eh));
      const x = leg.from[0] + ax * eh - (az / al) * bw;
      const z = leg.from[2] + az * eh + (ax / al) * bw;
      const base = leg.from[1] + (leg.to[1] - leg.from[1]) * Math.min(1, eh);
      // up quickly, hovering, then dropped onto the floor
      const up = smooth(0, 0.3, t) * (1 - smooth(0.72, 0.96, t) ** (1.5 - leg.snap));
      const lift = leg.h * up * (1 + 0.15 * Math.sin(t * 17 + leg.chain.seed) * leg.snap);
      leg.liftNow = Math.min(1, up * (leg.probe ? 1.6 : 1));
      leg.foot = [x, Math.max(base + lift, ground(x, z) + leg.chain.rad[leg.F]), z];
    }
  }

  // a foot leaves the ground for where it will land
  liftOff(leg: Leg, lead: number, moving: boolean) {
    {
      // plant a different point of the leg if that keeps the arch low: the rest lies on the ground
      const h0 = this.home(leg, lead);
      this.setF(leg, this.chooseF(leg, h0));
      const c = leg.chain,
        k = leg.F * 3;
      leg.foot = [c.pos[k], c.pos[k + 1], c.pos[k + 2]];
    }
    leg.from = leg.foot.slice();
    this.stepShape(leg, moving);
    const h = this.home(leg, lead);
    leg.to = [h[0], h[1] + leg.chain.rad[leg.F], h[2]];
  }

  // every step its own: how long, how high, how it is thrown, bowed, overshot
  stepShape(leg: Leg, moving: boolean) {
    const P = params,
      r = this.rnd,
      M = this.mod;
    leg.dur = P.stepDur * leg.tempo * M.tempo * (0.7 + r() * 0.6) * (moving ? 1 : 1.3);
    leg.h = P.stepH * leg.liftK * M.lift * (0.5 + r() * 0.9) * (moving ? 1 : 0.8);
    leg.snap = r() ** 1.5;
    leg.bow = (r() - 0.5) * 0.5 * leg.liftK;
    leg.over = 0.04 + r() * 0.14;
    leg.probe = false;
    if (P.moods && r() < 0.1) {
      // now and then it feels the air: higher, slower, more curled
      leg.probe = true;
      leg.h *= 2.6;
      leg.dur *= 1.7;
    }
  }
  // standing about, an arm shifts or lifts to feel the air and comes down near where it was
  fidget(dt: number, up: number) {
    if (!params.moods || up > 0 || this.speedNow > 0.05 || this.rnd() > dt * (this.mood === "freeze" ? 0.25 : 0.9)) return;
    const leg = this.legs[Math.floor(this.rnd() * this.legs.length)];
    if (leg.swing || leg.nbr.some((j) => this.legs[j].swing && !this.legs[j].away)) return;
    const rest = this.legs.filter((l) => !l.swing && l !== leg).map((l) => [l.foot[0], l.foot[2]]);
    if (inside(hull(rest), this.pos.x, this.pos.z) < params.margin) return;
    leg.swing = true;
    leg.t = 0;
    leg.from = leg.foot.slice();
    this.stepShape(leg, false);
    leg.probe = true;
    leg.h = params.stepH * leg.liftK * (1.5 + this.rnd() * 2.5);
    leg.dur = params.stepDur * (1.2 + this.rnd() * 1.4);
    const h = this.home(leg, 0);
    const a = this.rnd() * Math.PI * 2,
      d = 0.1 + this.rnd() * 0.25;
    const x = h[0] + Math.cos(a) * d,
      z = h[2] + Math.sin(a) * d;
    leg.to = [x, ground(x, z) + leg.chain.rad[leg.F], z];
  }

  // ---- shape targets for the legs (the IK arch and the tail)
  targets() {
    const P = params;
    const S = 32;
    const cp = new Float64Array((S + 1) * 3),
      cl = new Float64Array(S + 1);
    const e = new Vector3();
    for (const leg of this.legs) {
      const c = leg.chain;
      const F = leg.F;
      const p0 = [c.pos[6], c.pos[7], c.pos[8]];
      const p3 = leg.foot;
      for (let k = 0; k < 9; k++) c.tgt[k] = c.pos[k];
      for (let q = 0; q < 3; q++) c.tgt[F * 3 + q] = p3[q];
      e.copy(leg.exitL).applyQuaternion(this.q);
      let ox = p3[0] - this.pos.x,
        oz = p3[2] - this.pos.z;
      const ol = Math.hypot(ox, oz) || 1;
      ox /= ol;
      oz /= ol;
      // the arm falls from the body and meets the floor along it: it arrives near level, going outward
      const a = [ox, this.arrive, oz];
      const al = Math.hypot(a[0], a[1], a[2]);
      a[0] /= al;
      a[1] /= al;
      a[2] /= al;
      const L = leg.archLen;
      // handles a fixed share of the chord; spare length goes into a hump (both inner points raised), never a fold
      const chord = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
      const h1 = 0.36 * chord,
        h2 = 0.3 * chord;
      const curve = (s: number) => {
        const H = s * L * 0.5;
        const p1 = [p0[0] + e.x * h1, p0[1] + e.y * h1 + H, p0[2] + e.z * h1];
        const p2 = [p3[0] - a[0] * h2, p3[1] - a[1] * h2 + H * 0.8, p3[2] - a[2] * h2];
        let len = 0;
        for (let k = 0; k <= S; k++) {
          const t = k / S,
            u = 1 - t;
          const b0 = u * u * u,
            b1 = 3 * u * u * t,
            b2 = 3 * u * t * t,
            b3 = t * t * t;
          for (let d = 0; d < 3; d++) cp[k * 3 + d] = b0 * p0[d] + b1 * p1[d] + b2 * p2[d] + b3 * p3[d];
          if (k) len += Math.hypot(cp[k * 3] - cp[k * 3 - 3], cp[k * 3 + 1] - cp[k * 3 - 2], cp[k * 3 + 2] - cp[k * 3 - 1]);
          cl[k] = len;
        }
        return len;
      };
      // the hump that takes up the spare length grows as its square root: near taut a millimetre of slack moves
      // the middle of the arm by centimetres, and the arm shakes. So the spare length is softened to grow from
      // nothing as its square (the hump then linearly), and the hump is eased over a few frames
      let lo = 0,
        hi = 1.5;
      const len0 = curve(0);
      const spare = L - len0;
      if (spare > 0) {
        const Lw = len0 + (spare * spare) / (spare + params.humpSoft * L + 1e-9);
        for (let it = 0; it < 14; it++) {
          const m = (lo + hi) / 2;
          if (curve(m) < Lw) lo = m;
          else hi = m;
        }
      }
      leg.hump = Number.isNaN(leg.hump) ? lo : leg.hump + (lo - leg.hump) * 0.3;
      const len = curve(leg.hump);
      const scale = len / L; // > 1 when stretched past its length
      // a slow bending wave travels out along every arm, more when it is up
      const lifted = leg.liftNow;
      const sx = -oz,
        sz = ox;
      // each arm writhes at its own pace, two waves that drift in and out of step
      const ws = P.waveSpeed * leg.wigSpeed,
        tt = this.time;
      const wave = (k: number) => 0.7 * Math.sin(c.seed + tt * ws - k * SEG * P.waveK) + 0.45 * Math.sin(c.seed * 2.3 + tt * ws * 1.73 - k * SEG * P.waveK * 1.6);
      const amp = P.wave * leg.wig * this.mod.wig * (1 + 2.5 * lifted);
      let j = 0;
      for (let k = 3; k < F; k++) {
        const d = (k - 2) * c.seg * scale;
        while (j < S - 1 && cl[j + 1] < d) j++;
        const f = Math.min(1, Math.max(0, (d - cl[j]) / (cl[j + 1] - cl[j] || 1)));
        for (let q = 0; q < 3; q++) c.tgt[k * 3 + q] = cp[j * 3 + q] + (cp[j * 3 + 3 + q] - cp[j * 3 + q]) * f;
        const w = amp * 0.5 * smooth(3, F, k) * (1 - smooth(F - 4, F, k));
        c.tgt[k * 3] += sx * wave(k) * w;
        c.tgt[k * 3 + 2] += sz * wave(k) * w;
        c.tw[k] = P.tone;
      }
      // past the foot the arm lies along the floor, swaying, its tip coiling in a spiral; lifted, it curls
      // up off the floor from the foot and the coil tightens, to unroll onto the floor as it lands
      let fx = ox,
        fz = oz;
      let x = p3[0],
        y = p3[1],
        z = p3[2];
      const nt = c.n - F - 1;
      const bend = 0.04 * Math.sin(c.seed);
      const side = Math.sin(c.seed * 7.1) > 0 ? 1 : -1;
      const rise = 0.35 + 0.25 * Math.sin(c.seed * 3.3) + 0.4 * lifted; // how far the coil stands off the floor
      // the coil breathes; in a freeze the tips twitch
      const twitch = this.mood === "freeze" ? 0.9 * Math.max(0, Math.sin(tt * 9.3 + c.seed * 5)) ** 6 : 0;
      const coil = (1.6 + 0.6 * Math.sin(c.seed * 1.7 + tt * 0.4 * leg.wigSpeed) + 3.2 * lifted + twitch + (leg.probe ? 1.5 * lifted : 0)) * P.coil;
      let th = 0;
      for (let k = 1; k <= nt; k++) {
        const u = k / nt;
        const cs = Math.cos(bend + wave(F + k) * amp * 0.06 * (1 + 3 * u)),
          sn = Math.sin(bend + wave(F + k) * amp * 0.06 * (1 + 3 * u));
        [fx, fz] = [fx * cs - fz * sn, fx * sn + fz * cs];
        // coil angle grows toward the tip, as a spiral does
        const lo = 0.5 - 0.3 * lifted;
        th += (coil * smooth(lo, 1, u) * 4.5) / (nt * (1 - lo) + 1);
        const up = 0.25 * lifted * (1 - smooth(0, 0.4, u)) - 0.04;
        // the turned plane: forward x (up and to the side)
        const px = -fz * side * (1 - rise),
          pz = fx * side * (1 - rise),
          py = rise;
        const pl = Math.hypot(px, py, pz) || 1;
        const ct = Math.cos(th),
          st = Math.sin(th);
        let dx = fx * ct + (px / pl) * st,
          dy = up + (py / pl) * st,
          dz = fz * ct + (pz / pl) * st;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;
        const sl = c.segs ? c.segs[F + k - 1] : c.seg;
        x += dx * sl;
        y += dy * sl;
        z += dz * sl;
        const idx = F + k;
        const g = ground(x, z) + c.rad[idx];
        if (y < g) y = g;
        c.tgt[idx * 3] = x;
        c.tgt[idx * 3 + 1] = y;
        c.tgt[idx * 3 + 2] = z;
        c.tw[idx] = (leg.swing ? P.tailTone * 3 : P.tailTone) * (1 + 2 * smooth(0.6, 1, u));
      }
    }
  }

  // rest shape of a branch in its parent's frame at the node it grows from
  branchTargets(b: Chain) {
    const p = b.parent!;
    const at = b.at;
    const i0 = Math.max(0, at - 1),
      i1 = Math.min(p.n - 1, at + 1);
    let tx = p.pos[i1 * 3] - p.pos[i0 * 3],
      ty = p.pos[i1 * 3 + 1] - p.pos[i0 * 3 + 1],
      tz = p.pos[i1 * 3 + 2] - p.pos[i0 * 3 + 2];
    let l = Math.hypot(tx, ty, tz) || 1;
    tx /= l;
    ty /= l;
    tz /= l;
    // side axis: tangent x up
    let sx = -tz,
      sz = tx;
    l = Math.hypot(sx, sz) || 1;
    sx /= l;
    sz /= l;
    // heading in the ground plane, turned aside
    let hx = tx,
      hz = tz;
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl;
    hz /= hl;
    let ang = b.side;
    let pitch = b.tilt;
    let x = p.pos[at * 3],
      y = p.pos[at * 3 + 1],
      z = p.pos[at * 3 + 2];
    b.tgt[0] = x;
    b.tgt[1] = y;
    b.tgt[2] = z;
    for (let k = 1; k < b.n; k++) {
      const u = k / (b.n - 1);
      ang += b.curl;
      pitch += (b.tipCurl * smooth(0.6, 1, u)) / (b.n * 0.4);
      // a branch hanging from high up comes down to the ground, then runs along it
      const g = ground(x, z) + b.rad[k];
      const pt = y - g > 0.05 ? pitch : Math.max(pitch, -0.05);
      const ca = Math.cos(ang),
        sa = Math.sin(ang);
      const dx = hx * ca + sx * sa,
        dz = hz * ca + sz * sa;
      x += dx * Math.cos(pt) * b.seg;
      z += dz * Math.cos(pt) * b.seg;
      y += Math.sin(pt) * b.seg;
      const g2 = ground(x, z) + b.rad[k];
      if (y < g2) y = g2;
      b.tgt[k * 3] = x;
      b.tgt[k * 3 + 1] = y;
      b.tgt[k * 3 + 2] = z;
    }
  }

  // ---- body: wanted wrench, shared among planted feet, cut to what feet can give
  body(h: number, yawErr: number) {
    const P = params;
    const m = this.mass;
    const planted = this.legs.filter((l) => !l.swing);
    // where it wants to be
    let gy = 0,
      nx = 0,
      ny = 0,
      nz = 0;
    const nn = [0, 0, 0];
    const off = [
      [0, 0],
      [0.7, 0],
      [-0.7, 0],
      [0, 0.7],
      [0, -0.7],
    ];
    for (const [ax, az] of off) {
      gy += ground(this.pos.x + ax, this.pos.z + az);
      groundNormal(this.pos.x + ax, this.pos.z + az, nn);
      nx += nn[0];
      ny += nn[1];
      nz += nn[2];
    }
    gy /= off.length;
    const yT = gy + P.height + this.mod.height;
    const fwdW = new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const mv = this.moveDir ?? this.yaw();
    const vT = new Vector3(Math.sin(mv), 0, Math.cos(mv)).multiplyScalar(this.speedNow);
    const upT = new Vector3(nx, ny, nz)
      .normalize()
      .lerp(new Vector3(0, 1, 0), 0.4)
      .addScaledVector(vT, -P.lean);
    // it leans into an arm that has just come down and taken hold, and rolls a little of its own accord
    const t = this.time;
    for (const l of planted) {
      const age = t - l.landed;
      if (age > 1.2) continue;
      const dx = l.foot[0] - this.pos.x,
        dz = l.foot[2] - this.pos.z;
      const dl = Math.hypot(dx, dz) || 1;
      const pull = P.leanIn * smooth(0, 0.12, age) * Math.exp(-age / 0.4) * (P.moods ? 1 : 0);
      upT.x += (dx / dl) * pull;
      upT.z += (dz / dl) * pull;
    }
    upT.x += P.roll * (Math.sin(t * 0.73 + 0.4) + 0.5 * Math.sin(t * 1.9 + 2.2));
    upT.z += P.roll * (Math.sin(t * 0.57 + 1.9) + 0.5 * Math.sin(t * 1.37 + 0.3));
    upT.normalize();
    // target orientation from up and heading
    const zT = fwdW.clone().addScaledVector(upT, -fwdW.dot(upT)).normalize();
    const xT = new Vector3().crossVectors(upT, zT);
    const qT = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(xT, upT, zT));
    const qe = qT.clone().multiply(this.q.clone().invert());
    if (qe.w < 0) qe.set(-qe.x, -qe.y, -qe.z, -qe.w);
    const eRot = new Vector3(qe.x, qe.y, qe.z).multiplyScalar(2);
    const wT = new Vector3(0, Math.max(-P.turn, Math.min(P.turn, yawErr * 1.6)), 0);
    // the wanted push
    const Fd = new Vector3(vT.x - this.vel.x, 0, vT.z - this.vel.z).multiplyScalar(m * P.kv);
    // weight goes over the feet that hold it: toward the middle of the loaded feet, away from those lifting
    {
      let sx = 0,
        sz = 0,
        sw = 0,
        ax = 0,
        az = 0,
        na = 0;
      for (const l of this.legs) {
        // (a leg in the body, or still growing out to its place, has no weight to take off)
        if (l.away || (l as { emerging?: boolean }).emerging) continue;
        ax += l.foot[0];
        az += l.foot[2];
        na++;
        if (l.swing) continue;
        sx += l.foot[0] * l.load;
        sz += l.foot[2] * l.load;
        sw += l.load;
      }
      if (sw > 0.5) {
        let ox = sx / sw - ax / na,
          oz = sz / sw - az / na;
        const ol = Math.hypot(ox, oz);
        if (ol > 0.3) ((ox *= 0.3 / ol), (oz *= 0.3 / ol));
        Fd.x += m * P.sway * ox;
        Fd.z += m * P.sway * oz;
      }
    }
    Fd.y = m * (GRAV + P.kp * (yT - this.pos.y) - P.kd * this.vel.y);
    // the wanted twist, world: I_w (kr e - kw (w - wT))
    const want = eRot.multiplyScalar(P.kr).addScaledVector(this.w.clone().sub(wT), -P.kw);
    const Td = this.applyI(want);
    // share it
    const n = planted.length;
    const Fr = new Vector3(),
      Tr = new Vector3();
    this.support = hull(planted.map((l) => [l.foot[0], l.foot[2]]));
    if (n > 0) {
      const r: number[][] = planted.map((l) => [l.foot[0] - this.pos.x, l.foot[1] - this.pos.y, l.foot[2] - this.pos.z]);
      const gripF = P.grip * m * GRAV;
      // active set: share the wanted push by weighted least squares among the free feet; a foot whose share it
      // cannot give (a pull, too much, slipping) is held at what it can give and the rest is shared again among
      // the others. Plain least squares asks the far feet to pull, and clamping that alone turns the twist round
      const fixed = new Uint8Array(n);
      const out = new Float64Array(n * 3);
      const A = new Float64Array(36),
        y = new Float64Array(6);
      for (let pass = 0; pass < 4; pass++) {
        A.fill(0);
        y.set([Fd.x, Fd.y, Fd.z, Td.x, Td.y, Td.z]);
        let free = 0;
        for (let i = 0; i < n; i++) {
          const [x, yy, z] = r[i];
          if (fixed[i]) {
            const fx = out[i * 3],
              fy = out[i * 3 + 1],
              fz = out[i * 3 + 2];
            y[0] -= fx;
            y[1] -= fy;
            y[2] -= fz;
            y[3] -= yy * fz - z * fy;
            y[4] -= z * fx - x * fz;
            y[5] -= x * fy - yy * fx;
            continue;
          }
          free++;
          const X = [
            [0, -z, yy],
            [z, 0, -x],
            [-yy, x, 0],
          ];
          // weighted: sum of w G G^T, so a foot with little load is asked for little
          const w = Math.max(0.02, planted[i].load);
          for (let a = 0; a < 3; a++) {
            A[a * 6 + a] += w;
            for (let b = 0; b < 3; b++) {
              A[a * 6 + 3 + b] += w * X[b][a];
              A[(3 + a) * 6 + b] += w * X[a][b];
              let sum = 0;
              for (let k = 0; k < 3; k++) sum += X[a][k] * X[b][k];
              A[(3 + a) * 6 + 3 + b] += w * sum;
            }
          }
        }
        if (!free) break;
        for (let a = 0; a < 6; a++) A[a * 7] += 1e-3;
        solve6(A, y);
        let changed = false;
        for (let i = 0; i < n; i++) {
          if (fixed[i]) continue;
          const [x, yy, z] = r[i];
          const l = planted[i];
          const w = Math.max(0.02, l.load);
          // f = G_i^T y = y_f - r x y_t
          let fx = w * (y[0] - (yy * y[5] - z * y[4])),
            fy = w * (y[1] - (z * y[3] - x * y[5])),
            fz = w * (y[2] - (x * y[4] - yy * y[3]));
          groundNormal(l.foot[0], l.foot[2], nn);
          let fn = fx * nn[0] + fy * nn[1] + fz * nn[2];
          let tx = fx - fn * nn[0],
            ty = fy - fn * nn[1],
            tz = fz - fn * nn[2];
          const fc = Math.min(Math.max(fn, -gripF * l.load), (0.3 + 2.2 * l.load) * m * GRAV);
          let hit = fc !== fn;
          fn = fc;
          const tl = Math.hypot(tx, ty, tz),
            tmax = P.mu * (fn + gripF);
          if (tl > tmax) {
            const sc = tmax / tl;
            tx *= sc;
            ty *= sc;
            tz *= sc;
            hit = true;
          }
          out[i * 3] = fn * nn[0] + tx;
          out[i * 3 + 1] = fn * nn[1] + ty;
          out[i * 3 + 2] = fn * nn[2] + tz;
          if (hit && pass < 3) {
            fixed[i] = 1;
            changed = true;
          }
        }
        if (!changed) break;
      }
      for (let i = 0; i < n; i++) {
        const [x, yy, z] = r[i];
        const fx = out[i * 3],
          fy = out[i * 3 + 1],
          fz = out[i * 3 + 2];
        Fr.x += fx;
        Fr.y += fy;
        Fr.z += fz;
        Tr.x += yy * fz - z * fy;
        Tr.y += z * fx - x * fz;
        Tr.z += x * fy - yy * fx;
      }
    }
    // a leg stretched past its reach pulls the body back toward its foot, at the socket
    const hip = new Vector3(),
      hipV = new Vector3();
    for (const l of planted) {
      this.toWorld(l.hipL, hip);
      const dx = l.foot[0] - hip.x,
        dy = l.foot[1] - hip.y,
        dz = l.foot[2] - hip.z;
      const d = Math.hypot(dx, dy, dz);
      const over = d - (l.archLen + 2 * l.chain.seg) * 1.12;
      if (over > 0 && !params.noRope) {
        // a damped rope, and no stronger than the creature's weight and a half
        hipV.copy(this.w).cross(hip.clone().sub(this.pos)).add(this.vel);
        const away = -(hipV.x * dx + hipV.y * dy + hipV.z * dz) / d;
        const k = Math.min(1.5 * m * GRAV, m * (120 * over + 12 * Math.max(0, away))) / d;
        const f = new Vector3(dx * k, dy * k, dz * k);
        Fr.add(f);
        Tr.add(hip.sub(this.pos).cross(f));
      }
    }
    // the body's own bottom on the ground
    const bottom = this.pos.y - BODY.ry * BODY.flat - ground(this.pos.x, this.pos.z);
    if (bottom < 0) Fr.y += m * (-bottom * 600 - this.vel.y * 30);
    this.margin = inside(this.support, this.pos.x, this.pos.z);
    this.com = [this.pos.x, this.pos.z];
    // integrate
    this.vel.addScaledVector(Fr, h / m);
    this.vel.y -= GRAV * h;
    this.vel.multiplyScalar(1 - 0.3 * h);
    const Iw = this.applyI(this.w);
    const gyro = this.w.clone().cross(Iw);
    this.w.add(this.applyIinv(Tr.sub(gyro)).multiplyScalar(h));
    this.w.multiplyScalar(1 - 1.0 * h);
    this.pos.addScaledVector(this.vel, h);
    const dq = new Quaternion(this.w.x * h * 0.5, this.w.y * h * 0.5, this.w.z * h * 0.5, 0).multiply(this.q);
    this.q.set(this.q.x + dq.x, this.q.y + dq.y, this.q.z + dq.z, this.q.w + dq.w).normalize();
  }
  applyI(v: Vector3) {
    const l = v.clone().applyQuaternion(this.q.clone().invert());
    l.multiply(this.Ib);
    return l.applyQuaternion(this.q);
  }
  applyIinv(v: Vector3) {
    const l = v.clone().applyQuaternion(this.q.clone().invert());
    l.divide(this.Ib);
    return l.applyQuaternion(this.q);
  }

  // ---- chains
  chainsStep(h: number) {
    const P = params;
    const damp = Math.exp(-P.drag * h);
    const g = GRAV * h * h;
    const qi = this.q.clone().invert();
    const v = new Vector3();
    const { rx, ry, rz } = BODY;
    for (const c of this.chains) {
      const { pos, prev, inv, n } = c;
      // root of a branch rides its parent
      if (c.parent) {
        const pp = c.parent.pos,
          a = c.at * 3;
        pos[0] = pp[a];
        pos[1] = pp[a + 1];
        pos[2] = pp[a + 2];
      }
      for (let i = 0; i < n; i++) {
        if (!inv[i]) continue;
        const k = i * 3;
        for (let d = 0; d < 3; d++) {
          const x = pos[k + d];
          pos[k + d] += (x - prev[k + d]) * damp;
          prev[k + d] = x;
        }
        pos[k + 1] -= g;
        // muscle tone toward the shape
        const w = c.tw[i];
        if (w > 0) for (let d = 0; d < 3; d++) pos[k + d] += (c.tgt[k + d] - pos[k + d]) * w;
      }
      for (let it = 0; it < P.iters; it++) {
        // lengths
        for (let i = 0; i < n - 1; i++) {
          const a = i * 3,
            b = a + 3;
          const wa = inv[i],
            wb = inv[i + 1];
          const ws = wa + wb;
          if (!ws) continue;
          const dx = pos[b] - pos[a],
            dy = pos[b + 1] - pos[a + 1],
            dz = pos[b + 2] - pos[a + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          const s = (d - (c.segs ? c.segs[i] : c.seg)) / d / ws;
          pos[a] += dx * s * wa;
          pos[a + 1] += dy * s * wa;
          pos[a + 2] += dz * s * wa;
          pos[b] -= dx * s * wb;
          pos[b + 1] -= dy * s * wb;
          pos[b + 2] -= dz * s * wb;
        }
        // a little stiffness against bending: second neighbours kept at their rest-shape distance
        for (let i = 0; i < n - 2; i++) {
          const a = i * 3,
            b = a + 6;
          const wa = inv[i],
            wb = inv[i + 2];
          const ws = wa + wb;
          if (!ws) continue;
          const two = c.segs ? c.segs[i] + c.segs[i + 1] : 2 * c.seg;
          // the rest shape's straightness (its chord over its path), not its size: where the shape is squeezed shorter
          // than the arm, the size would let the arm crumple into beads; the straightness keeps it one smooth bow
          const t = c.tgt,
            m = a + 3;
          const path = Math.hypot(t[m] - t[a], t[m + 1] - t[a + 1], t[m + 2] - t[a + 2]) + Math.hypot(t[b] - t[m], t[b + 1] - t[m + 1], t[b + 2] - t[m + 2]);
          const chord = Math.hypot(t[b] - t[a], t[b + 1] - t[a + 1], t[b + 2] - t[a + 2]);
          const rest = path > 1e-6 ? two * Math.min(1, chord / path) : two;
          const dx = pos[b] - pos[a],
            dy = pos[b + 1] - pos[a + 1],
            dz = pos[b + 2] - pos[a + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          if (d >= rest) continue;
          const s = ((d - rest) / d / ws) * 0.25;
          pos[a] += dx * s * wa;
          pos[a + 1] += dy * s * wa;
          pos[a + 2] += dz * s * wa;
          pos[b] -= dx * s * wb;
          pos[b + 1] -= dy * s * wb;
          pos[b + 2] -= dz * s * wb;
        }
        // out of the body (an ellipsoid grown by the node's radius) and out of the ground
        for (let i = 0; i < n; i++) {
          if (!inv[i]) continue;
          const k = i * 3;
          if (i >= c.bodyFree || c.parent) {
            v.set(pos[k] - this.pos.x, pos[k + 1] - this.pos.y, pos[k + 2] - this.pos.z).applyQuaternion(qi);
            const r = c.rad[i] * c.bodyPad;
            const ex = v.x / (rx + r),
              ey = v.y / ((v.y < 0 ? ry * BODY.flat : ry) + r),
              ez = v.z / (rz + r);
            const e = Math.hypot(ex, ey, ez);
            if (e < 1) {
              v.multiplyScalar(1 / Math.max(e, 0.05)).applyQuaternion(this.q);
              pos[k] = this.pos.x + v.x;
              pos[k + 1] = this.pos.y + v.y;
              pos[k + 2] = this.pos.z + v.z;
            }
          }
          const gy = ground(pos[k], pos[k + 2]) + c.rad[i];
          c.contact[i] = 0;
          if (pos[k + 1] < gy) {
            pos[k + 1] = gy;
            c.contact[i] = 1;
          }
        }
      }
      // friction: contact nodes lose most of their sliding
      for (let i = 0; i < n; i++) {
        if (!inv[i] || !c.contact[i]) continue;
        const k = i * 3;
        const s = c.stick;
        pos[k] = prev[k] + (pos[k] - prev[k]) * (1 - s);
        pos[k + 2] = prev[k + 2] + (pos[k + 2] - prev[k + 2]) * (1 - s);
      }
    }
  }

  // what is drawn: the points smoothed twice by (1 2 1)/4 along each chain, its root and ends held
  smoothDraw() {
    for (const c of this.chains) {
      const d = c.draw,
        n = c.n;
      d.set(c.pos);
      const tmp = new Float32Array(n * 3);
      for (let pass = 0; pass < 2; pass++) {
        tmp.set(d);
        for (let i = c.parent ? 1 : 3; i < n - 1; i++) for (let q = 0; q < 3; q++) d[i * 3 + q] = 0.25 * tmp[i * 3 - 3 + q] + 0.5 * tmp[i * 3 + q] + 0.25 * tmp[i * 3 + 3 + q];
      }
      for (let i = 3; i < n; i++) d[i * 3 + 1] = Math.max(d[i * 3 + 1], ground(d[i * 3], d[i * 3 + 2]) + c.rad[i] * 0.9);
    }
  }

  step(dt: number) {
    const P = params;
    const yawErr = this.intent(dt);
    this.gait(dt);
    const thr = this.speedNow > 0.05 ? P.stepThr : 0.09;
    // a foot about to step hands its share on, but only while enough others are holding fully
    const holding = this.legs.filter((l) => !l.swing && l.err <= thr * 0.7).length;
    for (const leg of this.legs) {
      const want = leg.swing ? 0 : leg.err > thr * 0.7 ? (holding >= 4 ? 0.3 : 0.75) : 1;
      leg.load += (want - leg.load) * Math.min(1, dt / (want < leg.load ? 0.12 : 0.2));
      if (leg.swing) leg.load = 0;
      const st = leg.swing ? 0.45 : 0.92;
      leg.chain.stick = st;
      for (const b of leg.branches) b.stick = st * 0.95;
    }
    const h = dt / P.substeps;
    for (let s = 0; s < P.substeps; s++) {
      this.body(h, yawErr);
      this.pose(h);
      if (s === 0) {
        this.targets();
        for (const c of this.chains) if (c.parent) this.branchTargets(c);
      }
      this.chainsStep(h);
    }
    // the body wobbles behind its own acceleration
    const acc = this.vel.clone().sub(this.lastVel).divideScalar(dt);
    this.lastVel.copy(this.vel);
    acc.applyQuaternion(this.q.clone().invert());
    const k = 140,
      cd = 7;
    this.jigV
      .addScaledVector(this.jig, -k * dt)
      .addScaledVector(this.jigV, -cd * dt)
      .addScaledVector(acc, -2.2 * P.jiggle * dt);
    this.jig.addScaledVector(this.jigV, dt);
    this.jig.clampLength(0, 0.08);
    this.smoothDraw();
    this.time += dt;
  }
}
