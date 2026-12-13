// What happens in a loop (t from 0 to 1, 36 s): a man walks ahead of us down the lane; at a little before the
// middle he slows, stops and looks up at a door above him that opens, its light coming down on him; then he walks
// on, a little faster than us, until he is as far ahead as he was. He goes 48 m a loop on average, as we do, so
// where he is from us repeats, and so does where he is in the world (one period on).
import { PERIOD } from "./plan.ts";

export const LOOP_S = 36;
const V = PERIOD / LOOP_S; // our pace, m/s

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const wrap = (t: number) => ((t % 1) + 1) % 1;

// the stop: slowing, standing, going again
export const STOP = { slow: 0.4, still: 0.445, go: 0.53, walking: 0.575 };
const stopK = (t: number) => smooth(STOP.slow, STOP.still, t) * (1 - smooth(STOP.go, STOP.walking, t));
// the catching up: a little faster than us from after the stop round to before the next (it wraps)
const fastK = (t: number) => {
  const u = wrap(t - 0.6); // 0 at 0.6, through 1 (= 0.6 again)
  return smooth(0, 0.08, u) * (1 - smooth(0.7, 0.78, u));
};

const N = 4096;
const tab = (() => {
  let a = 0,
    b = 0;
  for (let i = 0; i < N; i++) ((a += stopK((i + 0.5) / N)), (b += fastK((i + 0.5) / N)));
  const extra = (V * a) / b; // how much faster than us, while catching up, so that it all comes out even
  const rel = new Float64Array(N + 1);
  const speed = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    speed[i] = V * (1 - stopK(t)) + extra * fastK(t);
    if (i) rel[i] = rel[i - 1] + ((speed[i - 1] + speed[i]) / 2 - V) * (LOOP_S / N);
  }
  // as far ahead at the closest as this
  const lo = Math.min(...rel);
  for (let i = 0; i <= N; i++) rel[i] += 4.2 - lo;
  return { rel, speed, extra };
})();
const lerpTab = (a: Float64Array, t: number) => {
  const u = wrap(t) * N;
  const i = Math.floor(u),
    f = u - i;
  return a[i] * (1 - f) + a[Math.min(N, i + 1)] * f;
};

/** where he is along z, how fast he goes (m/s), how still he stands (0 walking .. 1 standing), how far he looks up */
export function figure(t: number) {
  const tw = wrap(t);
  const z = tw * PERIOD + lerpTab(tab.rel, tw);
  const speed = lerpTab(tab.speed, tw);
  const still = stopK(tw);
  const up = smooth(STOP.still - 0.01, STOP.still + 0.04, tw) * (1 - smooth(STOP.go - 0.005, STOP.walking - 0.01, tw));
  return { z, speed, still, up, ahead: lerpTab(tab.rel, tw) };
}
/** how far he has walked since t = 0 (for the phase of his steps): z less where he started */
export const walked = (t: number) => figure(t).z - figure(0).z + Math.floor(t) * PERIOD;

/** where he stands still, in the middle of the stop */
export const STAND_Z = figure((STOP.still + STOP.go) / 2).z;

/** the door over him: how open (0..1) at t; it opens as he looks up and shuts once we are past */
export const heroOpen = (t: number) => {
  const tw = wrap(t);
  return smooth(STOP.still + 0.008, STOP.still + 0.06, tw) * (1 - smooth(0.8, 0.85, tw));
};

/** the eye looks up with him */
export const lookUpWith = (t: number) => {
  const tw = wrap(t);
  return smooth(STOP.still - 0.005, STOP.still + 0.06, tw) * (1 - smooth(STOP.go + 0.01, 0.66, tw));
};
