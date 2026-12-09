/**
 * What the floors share: the burrowers' soft shadows on them, and the fixed ids their cells are hashed by.
 */
import { dot, float, floor, length, smoothstep } from "three/tsl";

/** the key's light on a point of the floor, with the bodies in its way (lit), and how open it is to the sky by them */
export const bodyShade = (at: any[], key: any, W: any) => {
  let lit: any = float(1);
  let open: any = float(1);
  for (const b of at) {
    const r = b.w.mul(0.8);
    const tw = b.xyz.sub(W);
    const tk = dot(tw, key);
    const perp = length(tw.sub(key.mul(tk)));
    const shadow = float(1)
      .sub(smoothstep(r.mul(0.45), r.mul(1.05).add(tk.mul(0.18)), perp))
      .mul(smoothstep(0, 0.4, tk));
    lit = lit.mul(float(1).sub(shadow.mul(0.7)));
    open = open.mul(float(1).sub(smoothstep(r.mul(2.4), r.mul(0.9), length(tw)).mul(0.35)));
  }
  return { lit, open };
};

const wrapped = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));

/**
 * A whole number for a cell (cx, cz) of a grid, to hash: positive and small enough for a float to hold exactly
 * (hash() takes it as a uint), repeating only every 2048 cells along the race. `salt` 0..7 gives others for the same cell.
 */
export const cellId = (cx: any, cz: any, salt: number) =>
  wrapped(cx, 2048).add(wrapped(cz, 512).mul(2048)).mul(8).add(salt);
