/**
 * How a burrower moves: a pure function of time, so any moment can be had without playing up to it.
 *
 * One hop, u from 0 to 1 of its period:
 *   0.00 under    swims along under the top of the pile, a tuft of its fur showing, feathers thrown off it
 *   0.28 rise     pops up, stretched by the hurry, and wobbles
 *   0.36 peek     looks this way and that
 *   0.44 crouch   sinks and squashes, eyes screwed shut, trembling with it (anticipation)
 *   0.52 launch   stretched along its flight at once; eyes wide, mouth an O
 *   ...  flight   a parabola; laughing at the top, some of them turning a somersault; looking down as it falls
 *   0.90 dive     into the pile stretched, slowed by it, a wobble as it stops; back to swimming
 * Forward it goes at the race's pace on average, but unevenly: slow when it peeks and crouches, fast in the air.
 */
import { Vector3 } from "three/webgpu";
import type { Expression } from "./creature/face";
import { height } from "./ground";

export type Runner = {
  colour: string;
  /** its lane (z) and where it is in the race (x at the start) */
  lane: number;
  x0: number;
  /** seconds a hop */
  period: number;
  /** where in its hop it starts */
  phase: number;
  /** how high its hops go (centre above the pile) */
  hop: number;
  /** every how many hops it turns a somersault (0: never) */
  flips: number;
  /** keeps its eyes wide and mouth an O all the way up (a scaredy-cat that does it anyway) */
  scared?: boolean;
  size: number;
  /**
   * Its own run instead of the same hop over and over: hops one after another, repeating every so many seconds
   * (the sum of theirs) and so many metres (theirs). Then period, phase, hop and flips are not read.
   */
  script?: Hop[];
};

/**
 * One hop of a scripted run: so long under the top (swimming; long, it is a tunnel) and so long out of it (rising,
 * peeking, crouching, the flight, the dive), so far forward in each, so high, so many somersaults.
 * Under, it goes from the speed it dived with to the speed it rises at, and covers what is left in a dash between.
 */
export type Hop = { under: number; show: number; dUnder: number; dShow: number; hop: number; flips: number };

export const PACE = 3.2;
const U = { rise: 0.28, peek: 0.36, crouch: 0.44, launch: 0.52, land: 0.9 };
/** how far under the top the centre swims, and how far over it it comes to peek and to crouch */
const DEEP = 1.0;
const PEEK = 0.22;
const CROUCH = 0.05;

// forward speed over a hop, relative; integrated once and made to cover one hop's distance
const SPEED: [number, number][] = [
  [0, 1],
  [0.26, 0.95],
  [0.32, 0.4],
  [0.42, 0.12],
  [0.5, 0],
  [0.52, 0],
  [0.535, 1.75],
  [0.86, 1.45],
  [0.93, 0.85],
  [1, 1],
];
const TABLE = 1024;
const progress = (() => {
  const speed = (u: number) => {
    for (let k = 1; k < SPEED.length; k++)
      if (u <= SPEED[k][0]) {
        const [a, va] = SPEED[k - 1];
        const [b, vb] = SPEED[k];
        return va + ((vb - va) * (u - a)) / (b - a);
      }
    return 1;
  };
  const g = new Float32Array(TABLE + 1);
  for (let i = 1; i <= TABLE; i++) g[i] = g[i - 1] + (speed((i - 0.5) / TABLE) / TABLE);
  for (let i = 0; i <= TABLE; i++) g[i] /= g[TABLE];
  return (u: number) => {
    const f = u * TABLE;
    const i = Math.min(Math.floor(f), TABLE - 1);
    return g[i] + (g[i + 1] - g[i]) * (f - i);
  };
})();
/** what share of a plain hop's way is gone under the top (before it rises) */
export const UNDER_SHARE = progress(0.28);
/** the way out of the top, u from U.rise to 1, as a share of what is gone out of it */
const shown = (u: number) => (progress(u) - UNDER_SHARE) / (1 - UNDER_SHARE);

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const outBack = (t: number, k = 1.8) => 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2;
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Expression keys over a hop: eyes, mouth, blush, squeeze, wince, round, look x, look y. */
type Keys = [number, number[]][];
const FACE: Keys = [
  [0.0, [0, 0.1, 0.7, 0.2, 0, 0, 0, 0]],
  [0.29, [0, 0.1, 0.7, 0.2, 0, 0, 0, 0]],
  [0.33, [1, 0.25, 0.8, 0, 0, 0, 0, 0]],
  [0.37, [1, 0.2, 0.8, 0, 0, 0, -1, 0.2]],
  [0.405, [1, 0.2, 0.8, 0, 0, 0, 1, 0.2]],
  [0.435, [1, 0.3, 0.8, 0, 0, 0, 0, 0]],
  [0.47, [0, 0.05, 1, 1, 1, 0, 0, 0]],
  [0.515, [0, 0.05, 1, 1, 1, 0, 0, 0]],
  [0.535, [1, 0.75, 1, 0, 0, 1, 0, 0.4]],
  [0.6, [0, 1, 1, 0.7, 0, 0, 0, 0]],
  [0.75, [0, 1, 1, 0.7, 0, 0, 0, 0]],
  [0.81, [1, 0.6, 1, 0, 0, 0.5, 0, -1]],
  [0.885, [1, 0.5, 1, 0, 0, 0.6, 0, -1]],
  [0.91, [0, 0.05, 1, 1, 1, 0, 0, 0]],
  [0.97, [0, 0.1, 0.8, 0.3, 0.3, 0, 0, 0]],
  [1.0, [0, 0.1, 0.7, 0.2, 0, 0, 0, 0]],
];
const SCARED: Keys = FACE.map(([u, v]) =>
  u > 0.53 && u < 0.885 ? [u, [1, 0.85, 1, 0, 0, 1, 0, u < 0.75 ? 0.6 : -1]] : [u, v],
);
const keyed = (keys: Keys, u: number) => {
  for (let k = 1; k < keys.length; k++)
    if (u <= keys[k][0]) {
      const [a, va] = keys[k - 1];
      const [b, vb] = keys[k];
      const t = smooth(a, b, u);
      return va.map((x, i) => x + (vb[i] - x) * t);
    }
  return keys[keys.length - 1][1];
};

export type Pose = {
  /** the middle of its body, world */
  at: Vector3;
  /** stretch along `axis` (squash below 1), the volume kept */
  stretch: number;
  axis: Vector3;
  /** its turn in the plane of the race (lean and somersault, radians, positive tips its top back) */
  tip: number;
  /** a turn of its head (radians, about up), peeking about */
  look: number;
  face: Expression;
  /** how hard it throws feathers about now */
  kick: number;
  /** where it is in its hop, and which hop */
  u: number;
  hop: number;
};

/** Where its centre is at time t (no deformation): enough to take speeds from. */
/** Where a scripted runner is in its run at t: which hop, how far into it, and where that hop starts. */
const locate = (script: Hop[], t: number) => {
  const L = script.reduce((s, h) => s + h.under + h.show, 0);
  const D = script.reduce((s, h) => s + h.dUnder + h.dShow, 0);
  const n = Math.floor(t / L);
  let tau = t - n * L;
  let x = n * D;
  for (let k = 0; k < script.length; k++) {
    const h = script[k];
    if (tau < h.under + h.show || k === script.length - 1) {
      const prev = script[(k + script.length - 1) % script.length];
      return { h, prev, k, hop: n * script.length + k, tau, x };
    }
    tau -= h.under + h.show;
    x += h.dUnder + h.dShow;
  }
  throw new Error("empty script");
};
/** how fast it goes forward out of the top, m/s, at u of hop h */
const showSpeed = (h: Hop, u: number) => {
  const e = 1e-3;
  const a = Math.max(U.rise, u - e);
  const b = Math.min(1, u + e);
  return ((h.dShow * (shown(b) - shown(a))) / (b - a)) * ((1 - U.rise) / h.show);
};

/** where a scripted runner's run has it at t = 0, which x0 is put in place of */
const starts = new WeakMap<Runner, number>();
const startOf = (r: Runner) => {
  let x = starts.get(r);
  if (x === undefined) {
    starts.set(r, 0);
    x = scriptedCentre(r, 0, new Vector3()).at.x - r.x0;
    starts.set(r, x);
  }
  return x;
};

/** Scripted: as centre, from its script. */
const scriptedCentre = (r: Runner, t: number, out: Vector3) => {
  // (phase, for a scripted runner: seconds ahead in its run; it starts at x0 all the same)
  const { h, prev, hop, tau, x: x0 } = locate(r.script!, t + r.phase);
  const z = r.lane;
  const s = r.size;
  const top = (xx: number) => height(xx, z);
  const P = h.show / (1 - U.rise);
  const X0 = r.x0 + x0 - startOf(r);
  let x: number;
  let y: number;
  let u: number;
  if (tau < h.under) {
    // under: from the dive's speed to the rise's (a cubic: the dash in the middle is what is over)
    const A = h.under;
    const k = tau / A;
    const v0 = showSpeed(prev, 1) * A;
    const v1 = showSpeed(h, U.rise) * A;
    const h00 = 2 * k ** 3 - 3 * k * k + 1;
    const h10 = k ** 3 - 2 * k * k + k;
    const h01 = -2 * k ** 3 + 3 * k * k;
    const h11 = k ** 3 - k * k;
    x = X0 + h.dUnder * h01 + v0 * h10 + v1 * h11;
    // a long one goes deeper in the middle, out of sight but for what it pushes up
    const deeper = Math.max(0, A - 1.2) * 0.12;
    const env = Math.sin(Math.PI * k);
    y = top(x) - (DEEP + Math.min(deeper, 0.45) * env * env) * s + 0.07 * s * env * Math.sin(tau * Math.PI * 2 * 1.3);
    u = U.rise * k;
    return { at: out.set(x, y, z), u, hop, P, h, tau, under: true, sinceLand: tau + (1 - U.land) * (prev.show / (1 - U.rise)) };
  }
  u = U.rise + ((tau - h.under) / h.show) * (1 - U.rise);
  const xAt = (uu: number) => X0 + h.dUnder + h.dShow * shown(uu);
  x = xAt(u);
  if (u < U.peek) {
    const k = (u - U.rise) / (U.peek - U.rise);
    y = top(x) + (-DEEP + (PEEK + DEEP) * outBack(k)) * s;
  } else if (u < U.crouch) {
    const k = (u - U.peek) / (U.crouch - U.peek);
    y = top(x) + (PEEK + 0.03 * Math.sin(k * Math.PI * 2)) * s;
  } else if (u < U.launch) {
    const k = (u - U.crouch) / (U.launch - U.crouch);
    y = top(x) + (PEEK + (CROUCH - PEEK) * inOut(k)) * s;
  } else {
    const xL = xAt(U.launch);
    const xE = xAt(U.land);
    const y0 = top(xL) + CROUCH * s;
    const y1 = top(xE) - 0.35 * s;
    const T = (U.land - U.launch) * P;
    const g = (8 * h.hop) / (T * T);
    const vy0 = (y1 - y0) / T + (g * T) / 2;
    if (u < U.land) {
      const tt = (u - U.launch) * P;
      y = y0 + vy0 * tt - 0.5 * g * tt * tt;
    } else {
      const k = (u - U.land) / (1 - U.land);
      const m0 = (vy0 - g * T) * (1 - U.land) * P;
      const yEnd = top(x) - DEEP * s;
      const h00 = 2 * k ** 3 - 3 * k * k + 1;
      const h10 = k ** 3 - 2 * k * k + k;
      y = yEnd + (y1 - yEnd) * h00 + m0 * h10;
    }
  }
  return { at: out.set(x, y, z), u, hop, P, h, tau, under: false, sinceLand: 0 };
};

const centre = (r: Runner, t: number, out = new Vector3()) => {
  if (r.script) return scriptedCentre(r, t, out);
  const f = t / r.period + r.phase;
  const n = Math.floor(f);
  const u = f - n;
  const D = PACE * r.period;
  const xAt = (uu: number) => r.x0 + D * (n - r.phase + progress(uu));
  const x = xAt(u);
  const z = r.lane;
  const s = r.size;
  const top = (xx: number) => height(xx, z);
  let y: number;
  if (u < U.rise) {
    y = top(x) - DEEP * s + 0.07 * s * Math.sin(u * Math.PI * 2 * 3);
  } else if (u < U.peek) {
    const k = (u - U.rise) / (U.peek - U.rise);
    y = top(x) + (-DEEP + (PEEK + DEEP) * outBack(k)) * s;
  } else if (u < U.crouch) {
    const k = (u - U.peek) / (U.crouch - U.peek);
    y = top(x) + (PEEK + 0.03 * Math.sin(k * Math.PI * 2)) * s;
  } else if (u < U.launch) {
    const k = (u - U.crouch) / (U.launch - U.crouch);
    y = top(x) + (PEEK + (CROUCH - PEEK) * inOut(k)) * s;
  } else {
    // the flight: from the crouch to just under the top, falling as from its height
    const xL = xAt(U.launch);
    const xE = xAt(U.land);
    const y0 = top(xL) + CROUCH * s;
    const y1 = top(xE) - 0.35 * s;
    const T = (U.land - U.launch) * r.period;
    const g = (8 * r.hop) / (T * T);
    const vy0 = (y1 - y0) / T + (g * T) / 2;
    if (u < U.land) {
      const tt = (u - U.launch) * r.period;
      y = y0 + vy0 * tt - 0.5 * g * tt * tt;
    } else {
      // the dive: from the fall's speed to a stop deep in the pile (a Hermite curve; it sinks a little past and comes back)
      const k = (u - U.land) / (1 - U.land);
      const m0 = (vy0 - g * T) * (1 - U.land) * r.period;
      const yEnd = top(x) - DEEP * s;
      const h00 = 2 * k ** 3 - 3 * k * k + 1;
      const h10 = k ** 3 - 2 * k * k + k;
      y = yEnd + (y1 - yEnd) * h00 + m0 * h10;
    }
  }
  const tau = u * r.period;
  return { at: out.set(x, y, z), u, hop: n, P: r.period, h: null as Hop | null, tau, under: u < U.rise, sinceLand: (u + (1 - U.land)) * r.period };
};

const a = new Vector3();
const b = new Vector3();
const vel = new Vector3();
const UP = new Vector3(0, 1, 0);

export function pose(r: Runner, t: number): Pose {
  const dt = 1 / 120;
  const c = centre(r, t, new Vector3());
  const { at, u, hop } = c;
  centre(r, t - dt, a);
  centre(r, t + dt, b);
  vel.subVectors(b, a).divideScalar(2 * dt);
  const speed = vel.length();
  const P = c.P;
  const flips = c.h ? c.h.flips : r.flips && hop % r.flips === 0 ? 1 : 0;

  // squash and stretch
  let stretch = 1;
  let axis = UP.clone();
  if (u < U.rise) {
    stretch = 1 + 0.05 * Math.sin(c.h ? c.tau * Math.PI * 2 * 1.6 : u * Math.PI * 2 * 4);
    axis.set(1, 0.25, 0).normalize();
    // just stopped diving: the wobble of that
    const tt = c.sinceLand;
    stretch *= 1 - 0.12 * Math.exp(-7 * tt) * Math.sin(18 * tt);
  } else if (u < U.peek) {
    const k = (u - U.rise) / (U.peek - U.rise);
    stretch = 1 + 0.24 * Math.sin(Math.PI * Math.min(k * 1.3, 1));
  } else if (u < U.crouch) {
    const tt = (u - U.peek) * P;
    stretch = 1 - 0.12 * Math.exp(-6 * tt) * Math.sin(17 * tt);
  } else if (u < U.launch) {
    const k = (u - U.crouch) / (U.launch - U.crouch);
    const tt = (u - U.crouch) * P;
    stretch = 1 - 0.27 * inOut(k) + 0.025 * Math.sin(tt * 75) * k * k;
  } else {
    const tt = (u - U.launch) * P;
    const byFlight = 1 + Math.min(0.022 * speed, 0.3);
    // snapped from the crouch to the stretch in a few hundredths, past it and back
    const snap = 1 - Math.exp(-tt * 45);
    stretch = 0.73 + (byFlight - 0.73) * snap + 0.16 * Math.exp(-7 * tt) * Math.sin(24 * tt);
    if (u >= U.land) {
      const k = (u - U.land) / (1 - U.land);
      stretch = 1 + (stretch - 1) * (1 - smooth(0.2, 0.9, k));
    }
    if (speed > 0.3) axis = vel.clone().normalize();
    axis.lerp(UP, 1 - smooth(1, 4, speed)).normalize();
  }

  // the turn: leaning into the launch and back for the landing; now and then a whole somersault
  let tip = 0;
  if (u >= U.crouch && u < U.launch) tip = 0.18 * inOut((u - U.crouch) / (U.launch - U.crouch));
  if (u >= U.launch) {
    const k = (u - U.launch) / (U.land - U.launch);
    // leaning back a little going up, more coming down: eased over the top (a step there turned it 10 degrees in a frame)
    tip = 0.18 * Math.exp(-k * 8) - 0.35 * Math.sin(Math.PI * Math.min(k, 1)) * (0.5 + 0.5 * smooth(0.25, 0.75, k));
    if (flips) tip -= Math.PI * 2 * flips * inOut(smooth(0.06, 0.86, k));
  }
  // peeking: a look one way and the other
  let look = 0;
  if (u >= U.peek - 0.02 && u < U.crouch + 0.02) {
    const k = (u - (U.peek - 0.02)) / (U.crouch - U.peek + 0.04);
    look = 0.5 * Math.sin(k * Math.PI * 2) * Math.sin(k * Math.PI);
  }

  const e = keyed(r.scared ? SCARED : FACE, u);
  const face: Expression = {
    eyes: e[0],
    mouth: e[1],
    blush: e[2],
    squeeze: e[3],
    wince: e[4],
    round: e[5],
    lookX: e[6] + look * 1.2,
    lookY: e[7],
  };

  // the feathers it throws: a little as it swims, a burst as it leaps and as it dives
  // (tunnelling, harder: it heaves the top up as it goes)
  let kick = c.h && c.h.under > 1.5 && c.under ? 0.9 : 0.5;
  if (u > U.rise && u < U.peek) kick = 1.8;
  if (u > U.launch && u < U.launch + 0.05) kick = 4;
  if (u > U.land - 0.04 && u < U.land + 0.06) kick = 3.6;

  return { at, stretch, axis, tip, look, face, kick, u, hop };
}

/** Its velocity at t (world), for what trails it. */
export const velocity = (r: Runner, t: number, out = new Vector3()) => {
  const dt = 1 / 120;
  centre(r, t - dt, a);
  centre(r, t + dt, b);
  return out.subVectors(b, a).divideScalar(2 * dt);
};
