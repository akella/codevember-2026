/**
 * The dusk race's five runs, each its own over one lap (LAP seconds, PACE·LAP metres), so the whole film repeats.
 * Who they are:
 *   white   steady: the same hop every time
 *   pink    small and quick: pulls ahead for half the lap, then tires and drops back
 *   blue    the acrobat: a somersault every third hop
 *   lilac   the scaredy-cat: timid little hops, falls behind, then burrows: a long tunnel under the balls (its lantern
 *           skimming the top like a periscope), pops up ahead of them all and looks about, astonished
 *   yellow  the show-off, nearest the eye: hangs back, then one huge leap with a double somersault over the pack
 *           that lands just in front of the lens (the eye comes down to meet it), and drifts back for the rest of the lap
 */
import { repeatEvery } from "./ground";
import { type Hop, PACE, type Runner, UNDER_SHARE } from "./hop";

export const LAP = 28;
// (the ground comes round every lap, so they are on the same ground each time round: whoever imports this gets it)
repeatEvery(PACE * LAP);

type Step = {
  /** seconds, as a plain hop of that period */
  P: number;
  /** how far, against a plain hop's PACE·P */
  f?: number;
  /** how high (centre above the top) */
  h: number;
  flips?: number;
  /** seconds more under the top (a tunnel), and metres gained in it beyond its pace */
  tunnel?: number;
  gainUnder?: number;
  /** metres gained in the air beyond the pace */
  gainShow?: number;
};

const build = (steps: Step[]): Hop[] => {
  const hops = steps.map((s) => {
    const D = PACE * s.P * (s.f ?? 1);
    const tunnel = s.tunnel ?? 0;
    return {
      under: 0.28 * s.P + tunnel,
      show: 0.72 * s.P,
      dUnder: D * UNDER_SHARE + PACE * tunnel + (s.gainUnder ?? 0),
      dShow: D * (1 - UNDER_SHARE) + (s.gainShow ?? 0),
      hop: s.h,
      flips: s.flips ?? 0,
    };
  });
  // to the lap exactly: LAP seconds, PACE·LAP metres
  const T = hops.reduce((a, h) => a + h.under + h.show, 0);
  const D = hops.reduce((a, h) => a + h.dUnder + h.dShow, 0);
  for (const h of hops) {
    h.under *= LAP / T;
    h.show *= LAP / T;
    h.dUnder *= (PACE * LAP) / D;
    h.dShow *= (PACE * LAP) / D;
  }
  return hops;
};
const times = <T>(n: number, f: (k: number) => T) => Array.from({ length: n }, (_, k) => f(k));

const white = build(times(11, () => ({ P: LAP / 11, h: 3.0 })));

const pink = build(times(13, (k) => ({ P: LAP / 13, h: 2.4, f: k < 6 ? 1.06 : 1 - (6 * 0.06) / 7 })));

const blue = build(times(10, (k) => ({ P: 2.8, h: k % 3 === 1 ? 3.9 : 3.3, flips: k % 3 === 1 ? 1 : 0 })));

const lilacBehind = 4 * 2.4 * 0.15 * PACE;
const lilac = build([
  ...times(4, () => ({ P: 2.4, h: 2.2, f: 0.85 })),
  { P: 2.4, h: 2.6, tunnel: 2.6, gainUnder: lilacBehind + 2.8 },
  ...times(5, () => ({ P: 13.4 / 5, h: 2.6, f: 1 - 2.8 / (PACE * 13.4) })),
]);

const yellowBehind = 2 * 2.6 * 0.15 * PACE;
const yellowAhead = 6.0;
const yellow = build([
  ...times(3, () => ({ P: 2.6, h: 3.4 })),
  ...times(2, () => ({ P: 2.6, h: 3.0, f: 0.85 })),
  { P: 4.2, h: 5.0, flips: 2, gainShow: yellowBehind + yellowAhead },
  // (tired after that: lower, shorter, dropping back to where it began)
  ...times(4, () => ({ P: (LAP - 13 - 4.2) / 4, h: 2.7, f: 1 - yellowAhead / (PACE * (LAP - 13 - 4.2)) })),
]);

/** where in the lap (seconds) the giant leap lands: when the eye is down by the balls to meet it */
export const LEAP_LANDS = (() => {
  let t = 0;
  for (let k = 0; k < 5; k++) t += yellow[k].under + yellow[k].show;
  const g = yellow[5];
  return t + g.under + ((0.9 - 0.28) / (1 - 0.28)) * g.show;
})();

/** each runner, and its lantern's colour */
export const RUNS: (Runner & { lantern: [number, number, number] })[] = [
  { colour: "#ffffff", lane: 0.2, x0: 0, period: 1, phase: 0.9, hop: 0, flips: 0, size: 0.95, script: white, lantern: [1.0, 0.72, 0.38] },
  { colour: "#ffb3d4", lane: -1.9, x0: 2.4, period: 1, phase: 1.5, hop: 0, flips: 0, size: 0.88, script: pink, lantern: [1.0, 0.42, 0.62] },
  { colour: "#a9dcff", lane: 2.3, x0: -2.6, period: 1, phase: 0.45, hop: 0, flips: 0, size: 1.0, script: blue, lantern: [0.45, 0.8, 1.0] },
  { colour: "#e6d9ff", lane: -4.0, x0: 3.0, period: 1, phase: 1.9, hop: 0, flips: 0, size: 0.9, scared: true, script: lilac, lantern: [0.72, 0.52, 1.0] },
  { colour: "#ffe3a0", lane: 4.4, x0: -3.0, period: 1, phase: 0, hop: 0, flips: 0, size: 1.05, script: yellow, lantern: [1.0, 0.6, 0.22] },
];
export const HERO = 4;
