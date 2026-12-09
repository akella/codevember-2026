/**
 * The top of the feather pile: low rolling mounds, the same in the page (where the creatures swim under it and
 * where the feathers settle) and on the card (where they are drawn and shaded).
 */
import { sin } from "three/tsl";

const WAVES: [number, number, number, number][] = [
  // amplitude, along x, along z, phase
  [0.24, 0.29, 0.61, 0.0],
  [0.17, 0.47, -0.37, 1.3],
  [0.09, 0.93, 0.81, 2.1],
  [0.05, 1.7, -1.3, 0.4],
];

/**
 * Makes the ground repeat every X metres along the race (call before anything is built from it): each wave's run
 * along x is moved to the nearest that fits a whole number of times into X. A run that loops in time, its pack
 * going X metres a lap, then comes round to the same ground.
 */
export const repeatEvery = (X: number) => {
  for (const w of WAVES) w[1] = (Math.max(1, Math.round((w[1] * X) / (2 * Math.PI))) * 2 * Math.PI) / X;
};

/** Makes the mounds lower (times k; call before anything is built from them): a page whose ground is nearly flat. */
export const flatten = (k: number) => {
  for (const w of WAVES) w[0] *= k;
};

export const height = (x: number, z: number) => {
  let h = 0;
  for (const [a, kx, kz, p] of WAVES) h += a * Math.sin(kx * x + kz * z + p);
  return h;
};

export const heightNode = (x: any, z: any): any => {
  let h: any = null;
  for (const [a, kx, kz, p] of WAVES) {
    const w = sin(x.mul(kx).add(z.mul(kz)).add(p)).mul(a);
    h = h ? h.add(w) : w;
  }
  return h;
};
