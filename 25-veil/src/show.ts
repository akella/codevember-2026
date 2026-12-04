// What happens, and when. The veil goes down a row of statues that repeats for ever, led by a few places on its
// front edge: slower past each statue, so it drapes and slides over, quicker between. One lap is one repeat of the
// row. Everything here repeats with the lap: the guides' path and pace, how they stray, and (in veil.wgsl) the
// gusts, which are fixed to a frame that travels a lap's length in a lap's time.
import type { Ball, Bear, Home, Lead } from "./sim.ts";

export const row = {
  gap: 5, // m between one statue and the next
  period: 10, // m: the row repeats (two statues)
};

export const show = {
  speed: 0.25, // simulated seconds per second: slow motion
  cruise: 3.2, // m/s, the guides between statues
  slow: 0.62, // how much of that they lose passing a statue
  slowLead: 1.2, // m past the statue where they are slowest (the veil trails behind them)
  slowWidth: 1.5, // m
  seam: -1.2, // where the guides are when a lap begins, m (the first statue stands at 0): the veil in the open, between two
  home: 1.0, // s before a lap's end that the veil starts being steered into the shape the next lap begins with
  homeHard: 4, // how hard: the rate of the spring that draws it there is this over the time left
  homeBelieve: 0.15, // s: within this of the end the start's own motion is followed too, not only its shape
  bear: 1.6, // 1/s: how firmly the whole sheet is borne along behind its front edge (0: only the guides lead it)
  bearLong: 0.9, // how much of its length the place it is borne to leaves it
  bearWide: 0.8, // and of its width
  // passing the first statue the sheet's rear may be let go (a page asks for it: 0 here, the studio does not): it
  // falls instead of riding the wind up, and the front drags it over the stone
  release: 0, // how much of the hold the rear loses, 0..1
  releaseFrom: -0.8, // m: where the guides are, from the statue, as the hold begins to go...
  releaseTo: 3.0, // ...and when it is whole again
  releaseEase: 0.7, // m of the way over which it goes, and comes back
  reach: 4, // cells of the sheet a guide pinches
  wander: 0.07, // m the guides stray
  // the guides: across the front edge (v: 0 the low side), and where each goes (y up, z towards the eye). The
  // edge passes over the statues' heads, lower on the eye's side: the veil is drawn over them like a hood, and
  // nothing of it goes round a statue to be caught
  guides: [
    { v: 0.1, y: 1.95, z: 0.55 },
    { v: 0.5, y: 2.48, z: 0.05 },
    { v: 0.9, y: 2.75, z: -0.45 },
  ],
};

// Three balls come up out of holes in the floor, in a line across the veil's way between the first statue and the
// second, one after another as the veil goes over; each is thrown straight up, meets the cloth near the top of
// its throw, and falls back into its hole.
export const balls = {
  on: true,
  x: 2.5, // m along the row (half way between two statues)
  z: [0.55, 0, -0.55], // across it, the nearest the eye first (the veil there is little more than a metre wide)
  r: 0.18,
  hole: 0.235,
  rest: -0.75, // where a ball's middle is while it waits, under the floor
  top: [2.05, 2.6, 2.3], // how high each one's middle gets: a little into where the veil is then
  past: [0.5, 1.15, 1.75], // each is at the top of its throw when the guides are this far past the holes
  gravity: 9.81, // theirs (the veil's is its own)
};

export type Lap = ReturnType<typeof makeLap>;

/** The lap's timetable: where the guides lead at each frame. nx, ny: the sheet's grid; width: its width in metres */
export function makeLap(nx: number, ny: number, width: number, fps = 60) {
  const dt = show.speed / fps;
  const P = row.period;
  const speedAt = (x: number) => {
    const r = x - show.slowLead;
    const q = (r - row.gap * Math.round(r / row.gap)) / show.slowWidth;
    return show.cruise * (1 - show.slow * Math.exp(-q * q));
  };
  // the time each small step of the way takes, and so where the guides are at any time
  const STEPS = 20000;
  const when = new Float64Array(STEPS + 1);
  for (let k = 0; k < STEPS; k++) when[k + 1] = when[k] + P / STEPS / speedAt(show.seam + ((k + 0.5) * P) / STEPS);
  // a whole number of frames a lap: the pace gives a little so that it is
  const frames = 2 * Math.round(when[STEPS] / dt / 2);
  const seconds = frames * dt;
  const xs = new Float64Array(frames);
  for (let f = 0, k = 0; f < frames; f++) {
    const t = (f / frames) * when[STEPS];
    while (k < STEPS - 1 && when[k + 1] < t) k++;
    xs[f] = show.seam + ((k + (t - when[k]) / (when[k + 1] - when[k])) * P) / STEPS;
  }
  /** Where the guides are along the row at frame f of the lap (any whole f: before 0 and past the end too) */
  const xAt = (f: number) => {
    const lap = Math.floor(f / frames);
    return xs[f - lap * frames] + lap * P;
  };

  // the sheet at the very start: flat, a plane through the guides' line, trailing back from the front edge
  const G = show.guides;
  const lo = G[0], hi = G[G.length - 1];
  const el = Math.hypot(hi.y - lo.y, hi.z - lo.z);
  const e = [(hi.y - lo.y) / el, (hi.z - lo.z) / el]; // along the front edge, in y and z
  const mid = [(lo.y + hi.y) / 2, (lo.z + hi.z) / 2];
  const length = (nx - 1) * (width / (ny - 1));
  /** The flat sheet behind the guides' place at frame f */
  const place = (f: number) => (u: number, v: number) => [xAt(f) - (length - u), mid[0] + (v - width / 2) * e[0], mid[1] + (v - width / 2) * e[1]];

  // `drawn`: 0 has the guides where the flat sheet has them, 1 in their places
  const leadsAt = (f: number, drawn = 1): number[][] => {
    const x = xAt(f);
    const a = (2 * Math.PI * f) / frames;
    const k = Math.min(1, Math.max(0, drawn));
    const ease = k * k * (3 - 2 * k);
    return G.map((g, i) => {
      const flat = [mid[0] + (g.v - 0.5) * width * e[0], mid[1] + (g.v - 0.5) * width * e[1]];
      // they stray a whole number of times a lap
      const wy = show.wander * Math.sin(5 * a + 2.1 * i + 0.4), wz = show.wander * Math.sin(3 * a + 1.7 * i + 2.0), wx = show.wander * Math.sin(4 * a + 2.9 * i);
      return [x + wx * ease, flat[0] + (g.y - flat[0]) * ease + wy * ease, flat[1] + (g.z - flat[1]) * ease + wz * ease];
    });
  };
  /** The guides over frame f (from f to f + 1) */
  const leads = (f: number, drawn = 1, drawnNext = drawn): Lead[] => {
    const a = leadsAt(f, drawn), b = leadsAt(f + 1, drawnNext);
    return G.map((g, i) => ({ u: nx - 2, v: g.v * (ny - 1), reach: show.reach, firm: 1, a: a[i], b: b[i] }));
  };
  const ramp = (a: number, b: number, x: number) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  /** How much of its hold the sheet's rear has lost at frame f (the same every lap) */
  const freeAt = (f: number) => {
    const x = xAt(f) - P * Math.round(xAt(f) / P); // the guides, from the first statue
    return show.release * ramp(show.releaseFrom, show.releaseFrom + show.releaseEase, x) * (1 - ramp(show.releaseTo - show.releaseEase, show.releaseTo, x));
  };
  /** The sheet's bearing over frame f */
  const bear = (f: number): Bear | undefined => (show.bear > 0 ? { rate: show.bear, long: show.bearLong, wide: show.bearWide, free: freeAt(f), from: xAt(f), to: xAt(f + 1), mid, edge: e } : undefined);
  // the balls' throws: each a frame it is at its top, and how long it is in the air either side of that
  const throws = balls.z.map((_, i) => {
    let top = 0;
    while (top < frames && xs[top] < balls.x + balls.past[i]) top++;
    const half = Math.sqrt((2 * (balls.top[i] - balls.rest)) / balls.gravity); // s, up or down
    return { top, half };
  });
  /** Where ball i's middle is at frame f (any f: the same every lap) */
  const ballAt = (i: number, f: number) => {
    const s = (f - throws[i].top) * dt; // s since the top of its throw
    const y = Math.abs(s) < throws[i].half ? balls.top[i] - 0.5 * balls.gravity * s * s : balls.rest;
    return [balls.x, y, balls.z[i]];
  };
  /** The balls over frame f, for the sim */
  const ballsOver = (f: number): Ball[] => (balls.on ? balls.z.map((_, i) => ({ a: ballAt(i, f), b: ballAt(i, f + 1), r: balls.r })) : []);
  /** The steering home over frame f, if it has begun */
  const home = (f: number): Home | undefined => {
    const left = (frames - f) * dt;
    if (left > show.home || show.home <= 0) return undefined;
    return { left, over: show.home, hard: show.homeHard, believe: show.homeBelieve, from: xAt(f) - xAt(0), to: xAt(f + 1) - xAt(0), speed: (xAt(frames + 1) - xAt(frames - 1)) / (2 * dt) };
  };
  return { dt, frames, seconds, xAt, place, leads, leadsAt, home, bear, ballAt, ballsOver, throws };
}
