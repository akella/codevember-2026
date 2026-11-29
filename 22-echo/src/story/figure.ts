// The story, as one life of one man, written out as a table of poses for the tracer.
//
// The glass in front of him (z = a) is not a mirror: it is a window into the next room, which is this room a whole
// loop of the story late, and so on for ever (the room behind him, through z = -a, is this one a loop ahead). What
// makes it look like a mirror is his past: until the ball hits him he was doing, mirrored, what he will do `delay`
// seconds after it. So the man through the glass, a loop behind, is his reflection `delay` late, right up to the
// moment the ball he throws through the glass hits him in the back. From then on that man lives the story himself.
//
//   0         hit in the back while walking away from the glass behind him; his own ball, a reflection's, goes out
//   ..        stumbles, looks back, steps to the ball, picks it up, goes to his spot
//   toss      throws it straight up and catches it; `delay` later the man in the glass does
//   ..        walks to the glass, a palm on it, the ball held up beside it, waits for his reflection to come
//   leave     just before its palm reaches his, turns away and walks back to his spot, glancing back once
//   throw     turns, throws the ball through the glass; it hits the man there in the back as he walks away (he is
//             still doing what this one did `delay` ago) at T, a loop on
//
// The time W of the room as the tracer sees it: from 0 on it is this; before 0 it is the room mirrored (z -> -z,
// left for right) as it is `T - delay` later, plus the ball that the man a room behind threw coming in.

export type V = [number, number, number];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.sqrt(dot(a, a));
const norm = (a: V): V => mul(a, 1 / (len(a) || 1));
const mix = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bump = (t: number, c: number, w: number) => Math.exp(-(((t - c) / w) ** 2));
const window_ = (t: number, a: number, b: number, fade = 0.3) => smooth(a - fade, a, t) * (1 - smooth(b, b + fade, t));
const hermite = (p0: V, v0: V, p1: V, v1: V, dur: number, u: number): V => {
  const u2 = u * u;
  const u3 = u2 * u;
  return add(
    add(mul(p0, 2 * u3 - 3 * u2 + 1), mul(v0, dur * (u3 - 2 * u2 + u))),
    add(mul(p1, -2 * u3 + 3 * u2), mul(v1, dur * (u3 - u2))),
  );
};
// roll (about z), then pitch (lean forward, about x), then yaw (about y)
const turn = (v: V, yaw: number, pitch = 0, roll = 0): V => {
  const [cr, sr] = [Math.cos(roll), Math.sin(roll)];
  let [x, y, z] = [v[0] * cr - v[1] * sr, v[0] * sr + v[1] * cr, v[2]];
  const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
  [y, z] = [y * cp - z * sp, y * sp + z * cp];
  const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
  return [x * cy + z * sy, y, -x * sy + z * cy];
};
// a root, a target, two lengths and which way the joint bends
const reach = (root: V, target: V, l1: number, l2: number, pole: V): [V, V] => {
  const d = sub(target, root);
  const dist = clamp(len(d), 1e-3, l1 + l2 - 1e-4);
  const dir = norm(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const side = norm(sub(pole, mul(dir, dot(pole, dir))));
  return [add(add(root, mul(dir, a)), mul(side, h)), add(root, mul(dir, dist))];
};
// a walk: speeds up over the first `k` of it, steady, slows over the last
const walkEase = (u: number, k = 0.3) => {
  const v = 1 / (1 - k);
  if (u < k) return (v * u * u) / (2 * k);
  if (u > 1 - k) return 1 - (v * (1 - u) * (1 - u)) / (2 * k);
  return v * (u - k / 2);
};

export type Story = {
  apothem: number; // the glass in front is at z = apothem, the one behind at -apothem
  delay: number; // how late his reflection is
  flight: number; // how long the ball flies through the glass
  gravity: number;
  ball: number; // its radius
  air: number; // how long it is up when he throws it straight up
  spot: number; // how far from the glass he stands
  lane: number; // x of the line he walks on
  rate: number; // poses a second in the table
  dims?: Partial<Dims>; // the body's proportions (a mannequin's if not given)
};
// lengths of the body, metres: legs and arms, and heights above the pelvis
export type Dims = {
  thigh: number;
  shin: number;
  ankle: number; // ankle above the floor
  hipHalf: number;
  hipDrop: number; // hip joints below the pelvis
  upperArm: number;
  foreArm: number;
  shoulderHalf: number;
  shoulderUp: number;
  chestUp: number;
  neckUp: number;
  neckTopUp: number;
  headUp: number; // middle of the head above the top of the neck
  toe: number;
  heel: number;
  palm: number; // wrist to the middle of the palm (0: the hand is a ball at the wrist)
};
export const MANNEQUIN: Dims = {
  thigh: 0.46, shin: 0.44, ankle: 0.085, hipHalf: 0.1, hipDrop: 0.02, upperArm: 0.29, foreArm: 0.27, shoulderHalf: 0.19,
  shoulderUp: 0.5, chestUp: 0.42, neckUp: 0.58, neckTopUp: 0.66, headUp: 0.1, toe: 0.14, heel: 0.06, palm: 0,
};
// joints and frames of a pose (X is his +x side, Y up, Z forward); a rig is posed from these
export type Joints = Record<string, V>;
export const CAPS = 19; // 17 of the body, two balls
const BODY = 17;
type Cap = [V, V, number];
type Ball = { p: V; r: number; glow: number };
type Foot = { g: V; yaw: number; lift: number; pitch: number };
type Step = { foot: 0 | 1; t0: number; t1: number; to: [number, number]; yaw: number; lift: number };
type Seg = { t0: number; t1: number; p0: [number, number]; p1: [number, number]; y0: number; y1: number; v0?: [number, number] };

export const makeStory = (o: Story) => {
  const D: Dims = { ...MANNEQUIN, ...o.dims };
  const stand = D.ankle + 0.935 * (D.thigh + D.shin) + D.hipDrop;
  const a = o.apothem;
  const d = o.delay;
  const r = o.ball;
  const X = o.lane;
  const G: V = [0, -o.gravity, 0];
  const zS = a - o.spot; // his spot
  const zG = a - 0.42; // where he stands with a palm on the glass
  const mirrorZ = (p: V): V => [p[0], p[1], -p[2]]; // the room's own mirror image, about its middle
  const throughGlass = (p: V): V => [p[0], p[1], 2 * a - p[2]]; // where his reflection would be

  // ---- when
  const t = {
    stumble: 0.85,
    look: 1.3,
    toBall: 1.8,
    crouch: 1.8,
    grab: 2.3,
    rise0: 2.35,
    rise1: 2.9,
    toSpot: 3.8,
    toss: 4.2,
    caught: 0,
    echoToss: 0,
    curious: 0,
    toGlass0: 0,
    toGlass1: 0,
    press: 0,
    leave: 0,
    turn1: 0,
    glance: 0,
    back1: 0,
    turn2: 0,
    throw: 0,
  };
  t.caught = t.toss + o.air;
  t.echoToss = t.toss + d;
  t.curious = t.echoToss + o.air + 0.25;
  t.toGlass0 = t.curious + 0.35;
  t.toGlass1 = t.toGlass0 + 2.1;
  t.press = t.toGlass1 + 0.35;
  t.leave = t.press + d - 0.3; // his reflection's palm reaches the glass at press + delay
  t.turn1 = t.leave + 0.5;
  t.glance = t.turn1 + 0.75;
  t.back1 = t.turn1 + 2.0;
  t.turn2 = t.back1 + 0.45;
  t.throw = t.turn2 + 0.5;
  // the ball must reach the man in the glass while he is still walking back (he is `delay` behind)
  const F = Math.min(o.flight, d - 1.05);
  const T = t.throw + F;
  const L = T - d; // the moment of the walk back that the man in the glass is at when it hits him

  // ---- where he is: the floor under his pelvis and which way he faces
  const segs: Seg[] = [];
  const seg = (t0: number, t1: number, p0: [number, number], p1: [number, number], y0: number, y1: number, v0?: [number, number]) =>
    segs.push({ t0, t1, p0, p1, y0, y1, v0 });
  const spot: [number, number] = [X, zS];
  const glass: [number, number] = [X, zG];
  const thrown: [number, number] = [X, zS + 0.16];
  const TAU = 2 * Math.PI;
  seg(t.toSpot, t.toGlass0, spot, spot, 0, 0);
  seg(t.toGlass0, t.toGlass1, spot, glass, 0, 0);
  seg(t.toGlass1, t.leave, glass, glass, 0, 0);
  seg(t.leave, t.turn1, glass, glass, 0, Math.PI);
  seg(t.turn1, t.back1, glass, spot, Math.PI, Math.PI);
  seg(t.back1, t.turn2, spot, spot, Math.PI, TAU);
  seg(t.turn2, t.throw - 0.08, spot, thrown, TAU, TAU);
  seg(t.throw - 0.08, 1e9, thrown, thrown, TAU, TAU);
  const sorted = () => segs.sort((p, q) => p.t0 - q.t0);
  const segAt = (tau: number) => {
    let s = segs[0];
    for (const q of segs) if (q.t0 <= tau) s = q;
    return s;
  };
  const rootOf = (tau: number) => {
    const s = segAt(tau);
    const u = clamp((tau - s.t0) / (s.t1 - s.t0));
    let p: V;
    if (s.v0) {
      p = hermite([s.p0[0], 0, s.p0[1]], [s.v0[0], 0, s.v0[1]], [s.p1[0], 0, s.p1[1]], [0, 0, 0], s.t1 - s.t0, u);
    } else {
      const e = walkEase(u);
      p = [s.p0[0] + (s.p1[0] - s.p0[0]) * e, 0, s.p0[1] + (s.p1[1] - s.p0[1]) * e];
    }
    return { p, yaw: s.y0 + (s.y1 - s.y0) * smooth(0, 1, u) };
  };
  const root = (tau: number) => (tau < 0 ? rootOf(0) : rootOf(tau));
  const at = (tau: number, v: V): V => add(root(tau).p, turn(v, root(tau).yaw));

  // ---- the feet: each step lifts a foot from where it was and puts it down beside where he will be
  const steps: Step[] = [];
  const beside = (tau: number, foot: 0 | 1): [number, number] => {
    const q = root(tau);
    const s = turn([foot ? D.hipHalf : -D.hipHalf, 0, 0], q.yaw);
    return [q.p[0] + s[0], q.p[2] + s[2]];
  };
  const step = (foot: 0 | 1, t0: number, t1: number, land: number, lift = 0.08) =>
    steps.push({ foot, t0, t1, to: beside(land, foot), yaw: root(land).yaw, lift });
  const walk = (t0: number, t1: number, n: number, lead: 0 | 1) => {
    const dt = (t1 - t0) / n;
    for (let i = 0; i < n; i++) {
      const f = ((lead + i) % 2) as 0 | 1;
      step(f, t0 + i * dt, t0 + (i + 1) * dt - 0.07, Math.min(t1, t0 + (i + 1.5) * dt));
    }
    step(((lead + n) % 2) as 0 | 1, t1 - 0.04, t1 + 0.3, t1, 0.04); // the trailing foot comes alongside
  };
  const pivot = (t0: number, t1: number, first: 0 | 1) => {
    const m = (t0 + t1) / 2;
    step(first, t0, m, t1, 0.06);
    step((1 - first) as 0 | 1, m, t1 + 0.05, t1, 0.06);
  };
  walk(t.toGlass0, t.toGlass1, 4, 1);
  pivot(t.leave, t.turn1, 1);
  walk(t.turn1, t.back1, 4, 0);
  pivot(t.back1, t.turn2, 0);
  step(0, t.throw - 0.42, t.throw - 0.1, t.throw, 0.06); // the step into the throw
  step(1, t.throw + 0.7, t.throw + 1.05, t.throw + 1.1, 0.04);
  let init: Foot[] = [
    { g: [X - 0.1, 0, 0], yaw: 0, lift: 0, pitch: 0 },
    { g: [X + 0.1, 0, 0], yaw: 0, lift: 0, pitch: 0 },
  ];
  const footAt = (tau: number, foot: 0 | 1): Foot => {
    let cur = init[foot];
    for (const s of steps) {
      if (s.foot !== foot) continue;
      if (tau >= s.t1) {
        cur = { g: [s.to[0], 0, s.to[1]], yaw: s.yaw, lift: 0, pitch: 0 };
      } else if (tau > s.t0) {
        const u = (tau - s.t0) / (s.t1 - s.t0);
        const e = smooth(0, 1, u);
        const to: V = [s.to[0], 0, s.to[1]];
        const far = len(sub(to, cur.g));
        return {
          g: mix(cur.g, to, e),
          yaw: cur.yaw + (s.yaw - cur.yaw) * e,
          lift: s.lift * Math.min(1, far / 0.3 + 0.3) * Math.sin(Math.PI * u),
          pitch: 0.5 * Math.sin(Math.PI * u) * (1 - u) - 0.25 * bump(u, 0.9, 0.12),
        };
      } else break;
    }
    return cur;
  };
  const sortSteps = () => steps.sort((p, q) => p.t0 - q.t0);
  sortSteps();
  const swinging = (tau: number) => {
    let m = 0;
    for (const s of steps) if (tau > s.t0 && tau < s.t1) m = Math.max(m, Math.sin((Math.PI * (tau - s.t0)) / (s.t1 - s.t0)));
    return m;
  };

  // ---- the torso
  const crouch = (tau: number) => smooth(t.crouch, t.grab, tau) - smooth(t.rise0, t.rise1, tau);
  const stumble = (tau: number) => bump(tau, 0.22, 0.2) * (tau > 0 ? 1 : 0) + 0.5 * smooth(0, 0.08, tau) * (1 - smooth(0.25, 0.9, tau));
  const lean = (tau: number) => window_(tau, t.press + 0.7, t.leave - 0.25, 0.5);
  const throwing = (tau: number) => window_(tau, t.throw - 0.3, t.throw + 0.25, 0.3);
  const pelvisAt = (tau: number): V => {
    const q = root(tau);
    const breathe = 0.004 * Math.sin(tau * 1.9);
    const y = stand + 0.022 * swinging(tau) - 0.52 * ((D.thigh + D.shin) / 0.9) * crouch(tau) - 0.06 * stumble(tau) - 0.03 * lean(tau) - 0.03 * throwing(tau) + breathe;
    const fwd = turn([0, 0, 0.05 * lean(tau) - 0.12 * crouch(tau)], q.yaw);
    return [q.p[0] + fwd[0], y, q.p[2] + fwd[2]];
  };
  const pitchAt = (tau: number) =>
    0.05 + 0.04 * swinging(tau) + 1.05 * crouch(tau) + 0.45 * stumble(tau) + 0.12 * lean(tau) + 0.18 * bump(tau, t.throw + 0.05, 0.22) - 0.08 * bump(tau, t.throw - 0.25, 0.18);

  // the man a room on, while he is still a reflection: where his head is
  const echoHead = (tau: number): V => {
    const q = root(tau - d);
    return throughGlass([q.p[0], 1.6, q.p[2]]);
  };

  // ---- the ball, after it hits him: falls off his back, bounces, rolls to a stop
  const pelvisL = mirrorZ(pelvisAt(L));
  const hitAt = add(pelvisL, turn([0, 0.8 * D.chestUp, -(0.125 + 0.85 * r)], 0, pitchAt(L)));
  const rel: V = at(t.throw, [0.26, 1.15, 0.42]); // where he lets go
  const target: V = add(hitAt, [0, 0, 2 * a]);
  const v0 = mul(sub(sub(target, rel), mul(G, 0.5 * F * F)), 1 / F);
  const flight = (s: number): V => add(add(rel, mul(v0, s)), mul(G, 0.5 * s * s));
  const sim: V[] = [];
  const HZ = 240;
  {
    let p = hitAt;
    let v: V = [0.55, 0.55, 1.45];
    let rolling = false;
    for (let i = 0; i <= (t.grab + 1) * HZ; i++) {
      sim.push(p);
      if (!rolling) {
        v = add(v, mul(G, 1 / HZ));
        p = add(p, mul(v, 1 / HZ));
        if (p[1] < r) {
          p = [p[0], r, p[2]];
          if (Math.abs(v[1]) < 0.5) {
            rolling = true;
            v = [v[0], 0, v[2]];
          } else v = [v[0] * 0.75, -v[1] * 0.4, v[2] * 0.75];
        }
      } else {
        const sp = Math.hypot(v[0], v[2]);
        const ns = Math.max(0, sp - 1.8 / HZ);
        if (sp > 0) v = [(v[0] * ns) / sp, 0, (v[2] * ns) / sp];
        p = add(p, mul(v, 1 / HZ));
      }
    }
  }
  const simAt = (tau: number) => sim[Math.min(sim.length - 1, Math.max(0, Math.round(tau * HZ)))];
  const Q = simAt(t.grab);

  // ---- the first seconds, now that it is known where he is hit and where the ball stops
  const hitRoot = root(L);
  const e = 0.01;
  const vl = sub(root(L + e).p, root(L - e).p);
  const hitP: [number, number] = [hitRoot.p[0], -hitRoot.p[2]];
  const stumbled: [number, number] = [hitP[0], hitP[1] + 0.8];
  const yB = clamp(Math.atan2(Q[0] - stumbled[0], Q[2] - stumbled[1]), -1.2, 1.2);
  const off = turn([0.22, 0, 0.36], yB);
  const byBall: [number, number] = [Q[0] - off[0], Q[2] - off[2]];
  seg(0, t.stumble, hitP, stumbled, 0, 0, [vl[0] / (2 * e), -vl[2] / (2 * e)]);
  seg(t.stumble, t.look, stumbled, stumbled, 0, 0);
  seg(t.look, t.toBall, stumbled, byBall, 0, yB);
  seg(t.toBall, t.rise1, byBall, byBall, yB, yB);
  seg(t.rise1, t.toSpot, byBall, spot, yB, 0);
  sorted();
  // the feet he is hit on: his own mirrored, left for right, as they were at L
  const fl = footAt(L, 0);
  const fr = footAt(L, 1);
  const mirrorFoot = (f: Foot): Foot => ({ g: mirrorZ(f.g), yaw: Math.PI - f.yaw, lift: 0, pitch: 0 });
  init = [mirrorFoot(fr), mirrorFoot(fl)];
  const rear = (init[0].g[2] < init[1].g[2] ? 0 : 1) as 0 | 1;
  step(rear, 0.0, 0.32, 0.45, 0.07);
  step((1 - rear) as 0 | 1, 0.27, 0.6, 0.75, 0.07);
  step(rear, 0.55, 0.85, 0.85, 0.05);
  walk(t.look, t.toBall, 1, 1);
  walk(t.rise1, t.toSpot, 2, 0);
  sortSteps();

  // ---- the ball in his hands, in his own frame (right, height, forward), from when he picks it up to when he lets go
  const offGrab = turn(sub(Q, root(t.grab).p), -root(t.grab).yaw);
  const carry: V = [0.2, 1.0, 0.24];
  const held: V = [0.12, 1.1, 0.3];
  const up: V = [0.12, 1.2, 0.3]; // where he lets go of it, straight up, and catches it
  const vy = (o.gravity * o.air) / 2;
  const atGlass: V = [0.3, 1.38, a - zG - 0.13];
  const relLocal = turn(sub(rel, root(t.throw).p), -root(t.throw).yaw);
  type Key = { t: number; p: V; v?: V };
  const keys: Key[] = [
    { t: t.grab, p: offGrab },
    { t: t.rise1, p: [0.18, 1.05, 0.28] },
    { t: t.toSpot, p: held },
    { t: t.toss - 0.28, p: [0.12, 0.98, 0.3] },
    { t: t.toss, p: up, v: [0, vy, 0] },
    { t: t.caught, p: up, v: [0, -vy * 0.35, 0] },
    { t: t.caught + 0.35, p: held },
    { t: t.toGlass0, p: held },
    { t: t.toGlass0 + 0.5, p: carry },
    { t: t.toGlass1, p: carry },
    { t: t.press, p: atGlass },
    { t: t.leave, p: atGlass },
    { t: t.leave + 0.4, p: carry },
    { t: t.turn2, p: carry },
    { t: t.throw - 0.3, p: [0.3, 0.84, -0.26] },
    { t: t.throw - 0.12, p: [0.29, 0.8, 0.14], v: [0, 1.4, 3.2] },
    { t: t.throw, p: relLocal, v: turn(v0, -root(t.throw).yaw) },
  ];
  const inHands = (tau: number): V => {
    if (tau > t.toss && tau < t.caught) {
      const s = tau - t.toss;
      return add(up, [0, vy * s - 0.5 * o.gravity * s * s, 0]);
    }
    let i = 0;
    while (i < keys.length - 2 && tau > keys[i + 1].t) i++;
    const [k0, k1] = [keys[i], keys[i + 1]];
    const dur = k1.t - k0.t;
    return hermite(k0.p, k0.v ?? [0, 0, 0], k1.p, k1.v ?? [0, 0, 0], dur, clamp((tau - k0.t) / dur));
  };
  // the ball he has (null before he is hit, or when it is out of the room)
  const ballAt = (tau: number): V => {
    if (tau < t.grab) return simAt(tau);
    if (tau < t.throw) return at(tau, inHands(tau));
    return flight(tau - t.throw);
  };
  const isHeld = (tau: number) => tau >= t.grab && tau < t.throw;
  const crossing = { t: t.throw + (a - rel[2]) / v0[2], at: [0, 0, 0] as V };
  crossing.at = flight(crossing.t - t.throw);

  // ---- where he looks
  const P1 = add(hitAt, [0, -0.05, 2 * a]); // the man in the glass, where the ball hits him
  const looks: [number, (tau: number) => V][] = [
    [0, (u) => at(u, [0, 0.35, 2.2])],
    [0.5, (u) => [X - 0.6, 1.5, root(u).p[2] - 4]],
    [1.05, (u) => ballAt(u)],
    [t.rise1 - 0.15, (u) => echoHead(u)],
    [t.toss - 0.35, (u) => ballAt(u)],
    [t.caught + 0.1, (u) => throughGlass(ballAt(u - d))],
    [t.curious, (u) => echoHead(u)],
    [t.leave + 0.1, (u) => at(u, [0, 0.9, 3])],
    [t.glance, (u) => echoHead(u)],
    [t.glance + 0.75, (u) => at(u, [0, 0.9, 3])],
    [t.back1 - 0.1, (u) => add(throughGlass(root(u - d).p), [0, 1.3, 0])],
    [t.throw + 0.15, (u) => ballAt(u)],
    [T - 0.25, () => P1],
    [T + 2.5, () => [X, 1.5, a + 4]],
  ];
  const gazeAt = (tau: number): V => {
    let i = 0;
    while (i < looks.length - 1 && tau >= looks[i + 1][0]) i++;
    const cur = looks[i][1](tau);
    if (i === 0) return cur;
    return mix(looks[i - 1][1](tau), cur, smooth(looks[i][0], looks[i][0] + 0.35, tau));
  };

  // ---- the whole body at a moment of his story (tau >= 0)
  // a ball of a hand holds it from under and behind; a real one puts its palm under it
  const under: V = D.palm ? [0, -r, -0.01] : [0, -(r + 0.032), -0.03];
  const over: V = D.palm ? [0.01, 0.55 * r, -0.85 * r] : [0.02, 0.04, -(r + 0.03)];
  const grip = (yaw: number, tau = 1e9) => turn(mix(over, under, smooth(t.grab + 0.1, t.rise1, tau)), yaw);
  const core = (tau: number): Joints => {
    const q = root(tau);
    const yaw = q.yaw;
    const pitch = pitchAt(tau);
    const pelvis = pelvisAt(tau);
    const headGuess = add(pelvis, turn([0, D.neckTopUp + D.headUp, 0], yaw, pitch));
    const gaze = gazeAt(tau);
    // turn the shoulders when he looks far round
    const toGaze = turn(sub(gaze, headGuess), -yaw);
    const around = Math.atan2(toGaze[0], toGaze[2]);
    const twist = Math.sign(around) * clamp(Math.abs(around) - 1.15, 0, 0.6) - 0.35 * bump(tau, t.throw - 0.28, 0.16) + 0.25 * bump(tau, t.throw + 0.05, 0.15);
    const roll = 0.04 * bump(tau, t.throw, 0.2);
    const tor = (v: V) => add(pelvis, turn(v, yaw + twist, pitch, roll));
    const upv = turn([0, 1, 0], yaw + twist, pitch, roll);
    const chest = tor([0, D.chestUp, 0]);
    const shR = tor([D.shoulderHalf, D.shoulderUp, 0]);
    const shL = tor([-D.shoulderHalf, D.shoulderUp, 0]);
    const neck = tor([0, D.neckUp, 0]);
    const neckTop = tor([0, D.neckTopUp, 0.01]);
    const head = add(neckTop, mul(upv, D.headUp));
    // the head turns toward what he looks at, as far as a neck goes
    const loc = turn(norm(sub(gaze, head)), -(yaw + twist));
    const hy = clamp(Math.atan2(loc[0], loc[2]), -1.3, 1.3);
    const hp = clamp(Math.asin(clamp(loc[1], -1, 1)), -0.8, 0.7);
    const look = turn([Math.sin(hy) * Math.cos(hp), Math.sin(hp), Math.cos(hy) * Math.cos(hp)], yaw + twist);
    const tilt = 0.3 * bump(tau, t.curious + 0.2, 0.35) + 0.12 * lean(tau) - 0.1 * bump(tau, t.glance + 0.35, 0.3);
    let hup = norm(sub(upv, mul(look, dot(upv, look))));
    hup = add(mul(hup, Math.cos(tilt)), mul(cross(look, hup), Math.sin(tilt)));

    // feet and how far apart they are front to back, which swings the arms
    const feet = [footAt(tau, 0), footAt(tau, 1)];
    const fwd = turn([0, 0, 1], yaw);
    const gait = clamp((dot(sub(feet[1].g, feet[0].g), fwd) / 0.32) * (1 - crouch(tau)), -1, 1);
    const sw = (sh: V, side: number, s: number) => add(sh, turn([0.05 * side, -0.55, 0.15 * s + 0.02], yaw + twist * 0.5));
    // the right hand: flung out when he is hit, reaching for the ball, holding it, following the throw through
    const ball = ballAt(tau);
    let hR = sw(shR, 1, gait);
    hR = mix(hR, at(tau, [0.42, 1.2, 0.3]), stumble(tau) * 0.8);
    hR = mix(hR, add(Q, grip(yaw, tau)), smooth(t.crouch - 0.1, t.grab, tau) * (tau < t.grab + 0.05 ? 1 : 0));
    if (isHeld(tau)) {
      if (tau > t.toss && tau < t.caught) {
        const u = (tau - t.toss) / (t.caught - t.toss);
        hR = add(add(at(tau, up), grip(yaw)), [0, -0.07 * Math.sin(Math.PI * u), 0]);
      } else hR = add(ball, grip(yaw, tau));
    } else if (tau >= t.throw) {
      const follow = add(add(rel, grip(yaw)), mul(norm(v0), 0.3 * smooth(t.throw, t.throw + 0.25, tau)));
      hR = mix(follow, sw(shR, 1, gait), smooth(t.throw + 0.35, t.throw + 1.0, tau));
    }
    // the left: flung out, on its knee, flat on the glass, out for balance in the throw
    let hL = sw(shL, -1, -gait);
    hL = mix(hL, at(tau, [-0.4, 1.15, 0.38]), stumble(tau));
    hL = mix(hL, at(tau, [-0.16, 0.58, 0.3]), crouch(tau));
    const palm: V = [X - 0.19, 1.47, a - (D.palm ? 0.004 : 0.05)];
    hL = mix(hL, palm, window_(tau, t.press, t.leave + 0.1, 0.45));
    hL = mix(hL, at(tau, [-0.3, 1.28, 0.42]), throwing(tau));
    const raised = (h: V) => smooth(1.15, 1.6, h[1]);
    const poleR = turn(norm(mix([0.5, -0.6, -0.6], [1, 0.1, -0.2], raised(hR))), yaw + twist);
    const poleL = turn(norm(mix([-0.5, -0.6, -0.6], [-1, -0.2, -0.3], raised(hL))), yaw + twist);
    // which way the hands point and face: under the ball, over it to pick it up, flat on the glass, or hanging
    const bodyF = turn([0, 0, 1], yaw + twist);
    const bodyX = turn([1, 0, 0], yaw + twist);
    const upw: V = [0, 1, 0];
    const pickW = smooth(t.crouch - 0.1, t.grab, tau) * (1 - smooth(t.grab + 0.1, t.rise1, tau));
    const holdW = isHeld(tau) ? smooth(t.grab + 0.1, t.rise1, tau) : tau >= t.throw ? 1 - smooth(t.throw + 0.1, t.throw + 0.6, tau) : 0;
    const glassW = window_(tau, t.press, t.leave + 0.1, 0.45);
    const kneeW = crouch(tau);
    const aimR = (forearm: V) => {
      let dir = forearm;
      let face = mul(bodyX, -1);
      dir = norm(mix(dir, norm(add(mul(bodyF, 0.85), [0, 0.15, 0])), holdW));
      face = norm(mix(face, upw, holdW));
      dir = norm(mix(dir, norm(add(mul(bodyF, 0.55), [0, -0.8, 0])), pickW));
      face = norm(mix(face, norm(add(mul(bodyF, 0.5), [0, -0.85, 0])), pickW));
      return { dir, face, w: Math.max(holdW, pickW) };
    };
    const aimL = (forearm: V) => {
      let dir = forearm;
      let face = bodyX;
      dir = norm(mix(dir, norm(add(mul(bodyF, 0.6), [0, -0.75, 0])), kneeW));
      face = norm(mix(face, [0, -1, 0], kneeW));
      dir = norm(mix(dir, norm([0.12, 1, 0.04]), glassW));
      face = norm(mix(face, [0, 0, 1], glassW));
      return { dir, face, w: Math.max(glassW, kneeW * 0.5) };
    };
    // with a real hand the targets are where the palm goes, so the wrist is a palm's length back
    const wrist = (target: V, aim: { dir: V; face: V; w: number }) =>
      D.palm ? sub(target, mul(add(mul(aim.dir, D.palm), mul(aim.face, 0.018)), aim.w)) : target;
    const guessR = aimR(norm(sub(hR, shR)));
    const guessL = aimL(norm(sub(hL, shL)));
    const [eR, wR] = reach(shR, wrist(hR, guessR), D.upperArm, D.foreArm, poleR);
    const [eL, wL] = reach(shL, wrist(hL, guessL), D.upperArm, D.foreArm, poleL);
    const handR = aimR(norm(sub(wR, eR)));
    const handL = aimL(norm(sub(wL, eL)));

    // legs: hip to ankle, the knee forward over the foot
    const hipYaw = yaw + twist * 0.3;
    const hipR = add(pelvis, turn([D.hipHalf, -D.hipDrop, 0], hipYaw));
    const hipL = add(pelvis, turn([-D.hipHalf, -D.hipDrop, 0], hipYaw));
    const leg = (hip: V, f: Foot, side: number) => {
      const ff = turn([0, 0, 1], f.yaw);
      const ankle = add(f.g, [0, D.ankle + f.lift, 0]);
      const [cp, sp] = [Math.cos(f.pitch), Math.sin(f.pitch)];
      const upw: V = [0, 1, 0];
      const toe = add(add(ankle, mul(ff, D.toe * cp)), mul(upw, -(D.ankle - 0.04) - D.toe * sp));
      const heel = add(add(ankle, mul(ff, -D.heel * cp)), mul(upw, -(D.ankle - 0.045) + D.heel * sp));
      const pole = add(ff, turn([0.12 * side, 0, 0], f.yaw));
      const [k, an] = reach(hip, ankle, D.thigh, D.shin, pole);
      return { k, an, heel, toe, pole, ff };
    };
    const lR = leg(hipR, feet[1], 1);
    const lL = leg(hipL, feet[0], -1);
    return {
      pelvis, chest, neck, neckTop, head, look, hup, shR, eR, wR, shL, eL, wL, poleR, poleL,
      handDirR: handR.dir, palmR: handR.face, handDirL: handL.dir, palmL: handL.face,
      hipR, kR: lR.k, aR: lR.an, heelR: lR.heel, toeR: lR.toe, kpR: lR.pole, footR: lR.ff,
      hipL, kL: lL.k, aL: lL.an, heelL: lL.heel, toeL: lL.toe, kpL: lL.pole, footL: lL.ff,
      hipX: turn([1, 0, 0], hipYaw), hipY: [0, 1, 0], hipZ: turn([0, 0, 1], hipYaw),
      chestX: turn([1, 0, 0], yaw + twist, pitch, roll), chestY: upv, chestZ: turn([0, 0, 1], yaw + twist, pitch, roll),
      waist: tor([0, 0.1, 0]),
    };
  };
  // the mannequin made of those joints
  const capsOf = (J: Joints): Cap[] => [
    [add(J.head, add(mul(J.look, -0.035), mul(J.hup, 0.035))), add(J.head, add(mul(J.look, 0.03), mul(J.hup, -0.04))), 0.09],
    [J.neck, J.neckTop, 0.045],
    [J.waist, J.chest, 0.125],
    [J.shR, J.shL, 0.075],
    [J.hipR, J.hipL, 0.11],
    [J.shR, J.eR, 0.048],
    [J.eR, J.wR, 0.04],
    [J.wR, J.wR, 0.048],
    [J.shL, J.eL, 0.048],
    [J.eL, J.wL, 0.04],
    [J.wL, J.wL, 0.048],
    [J.hipR, J.kR, 0.075],
    [J.kR, J.aR, 0.052],
    [J.heelR, J.toeR, 0.042],
    [J.hipL, J.kL, 0.075],
    [J.kL, J.aL, 0.052],
    [J.heelL, J.toeL, 0.042],
  ];
  // the mirror image, left for right (so it is a whole body again): points and directions mirrored, and the +x
  // side's direction turned round since the sides swapped
  const VECTORS = new Set(["look", "hup", "poleR", "poleL", "handDirR", "handDirL", "palmR", "palmL", "kpR", "kpL", "footR", "footL", "hipY", "hipZ", "chestY", "chestZ"]);
  const mirrorJoints = (J: Joints): Joints => {
    const out: Joints = {};
    for (const [k, v] of Object.entries(J)) {
      const to = k.endsWith("R") ? k.slice(0, -1) + "L" : k.endsWith("L") ? k.slice(0, -1) + "R" : k;
      out[to] = k.endsWith("X") ? mul(mirrorZ(v), -1) : mirrorZ(v);
    }
    return out;
  };
  // just after the hit, ease out of the mirrored walk he was in
  const pose = (tau: number): Joints => {
    const now = core(tau);
    if (tau > 0.3) return now;
    const was = mirrorJoints(core(L + tau));
    const w = smooth(0, 0.3, tau);
    const out: Joints = {};
    for (const k of Object.keys(now)) out[k] = VECTORS.has(k) || k.endsWith("X") ? norm(mix(was[k], now[k], w)) : mix(was[k], now[k], w);
    return out;
  };

  const inside = (p: V) => Math.abs(p[2]) <= a + r;
  // the room at time W (any): his pose (mirrored or not) and the balls in it
  const scene = (W: number): { J: Joints; mirrored: boolean; balls: Ball[] } => {
    if (W >= 0) {
      const balls: Ball[] = [];
      const b = ballAt(W);
      if (inside(b)) balls.push({ p: b, r, glow: 1 });
      if (W < 0.2) {
        // the ball he was holding was a reflection's: it goes out
        const u = W / 0.2;
        balls.push({ p: mirrorZ(ballAt(L + W)), r: r * Math.sqrt(1 - u), glow: 1 + 5 * (1 - u) });
      }
      return { J: pose(W), mirrored: false, balls };
    }
    const later = scene(W + T - d);
    const balls = later.balls.map((b) => ({ ...b, p: mirrorZ(b.p) }));
    // the ball the man a room behind threw, coming in through the glass behind
    if (W + T >= t.throw) {
      const p = sub(flight(W + T - t.throw), [0, 0, 2 * a]);
      if (inside(p)) balls.push({ p, r, glow: 1 });
    }
    return { J: mirrorJoints(later.J), mirrored: !later.mirrored, balls };
  };
  const room = (W: number): { caps: Cap[]; balls: Ball[] } => {
    const s = scene(W);
    return { caps: capsOf(s.J), balls: s.balls };
  };
  // the table: from W0 (where W wraps by 2(T - delay) below -2(T - delay)) to 3 loops on, held after that
  const P = 2 * (T - d);
  const W0 = -2 * P;
  const W1 = 3 * T;
  const table = () => {
    const n = Math.ceil((W1 - W0) * o.rate) + 1;
    const out = new Float32Array(n * CAPS * 8);
    let last: V[] = [
      [0, -50, 0],
      [0, -50, 0],
    ];
    for (let i = 0; i < n; i++) {
      const { caps, balls } = room(W0 + i / o.rate);
      caps.forEach(([p, q, rr], k) => out.set([...p, rr, ...q, 0], (i * CAPS + k) * 8));
      // keep each ball in the slot it was in (the two are drawn alike, so only moving matters)
      const dist = (b: Ball, s: number) => len(sub(b.p, last[s]));
      let slot: (Ball | null)[] = [null, null];
      if (balls.length === 2) slot = dist(balls[0], 0) + dist(balls[1], 1) <= dist(balls[1], 0) + dist(balls[0], 1) ? [balls[0], balls[1]] : [balls[1], balls[0]];
      else if (balls.length === 1) slot = dist(balls[0], 0) <= dist(balls[0], 1) ? [balls[0], null] : [null, balls[0]];
      slot.forEach((b, s) => {
        const p = b ? b.p : last[s];
        out.set([...p, b ? b.r : 0, ...p, b ? b.glow : 0], (i * CAPS + BODY + s) * 8);
        last[s] = p;
      });
    }
    return out;
  };

  // what happens on the glass in front (in its own time: the glass behind is it a loop later): palms and the ball
  // going through, as (x, y, when, how long held, kind) — kind 1 a palm, 2 the ball
  const glassEvents = () => {
    type E = { wall: 0 | 4; t: number; x: number; y: number; hold: number; kind: number };
    const base: E[] = [
      { wall: 0, t: t.press, x: X - 0.19, y: 1.47, hold: t.leave - t.press, kind: 1 },
      { wall: 0, t: crossing.t, x: crossing.at[0], y: crossing.at[1], hold: 0, kind: 2 },
      { wall: 4, t: crossing.t - T, x: crossing.at[0], y: crossing.at[1], hold: 0, kind: 2 },
    ];
    const all = [...base];
    let wave = base;
    for (let level = 0; level < 3; level++) {
      wave = wave.filter((e) => e.t < L).map((e) => ({ ...e, wall: (4 - e.wall) as 0 | 4, t: e.t - (T - d) }));
      all.push(...wave);
    }
    const out: E[] = [];
    for (const e of all) {
      const ft = e.wall === 0 ? e.t : e.t + T;
      if (!out.some((q) => Math.abs(q.t - ft) < 1e-3 && q.kind === e.kind)) out.push({ ...e, t: ft });
    }
    return out.sort((p, q) => Math.abs(p.t - T / 2) - Math.abs(q.t - T / 2));
  };

  return { T, L, P, W0, W1, times: t, flight: F, crossing, hit: hitAt, rest: Q, room, scene, mirrorJoints, table, glassEvents, root, dims: D };
};
