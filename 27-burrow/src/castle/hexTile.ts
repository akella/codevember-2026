import { dFdx, dFdy, float, floor, fract, pow, sin, vec2, vec3 } from "three/tsl";
import type { Texture } from "three/webgpu";
import { texture } from "three/tsl";
import type { N } from "./globals";

/**
 * Hex-tiling (Mikkelsen 2022, "Practical Real-Time Hex-Tiling", after Heitz & Neyret):
 * the plane is covered by a hexagonal grid; each hex samples the texture with its own
 * random offset, and every pixel blends the 3 hexes around it. Weights are sharpened by
 * the texture's height, so stones win over dust at the seams instead of blurring into mud.
 * 3 taps per map, no precomputation; explicit gradients keep mips seam-free.
 *
 * Loop-safe: `period` is how many texture tiles fit in one loop along the grid's y axis.
 * The hex scale is chosen so one period spans a whole number of skewed-grid rows, and the
 * per-hex hash wraps with it, so the pattern repeats exactly once per loop.
 */
const SCALE = 0.75; // hexes per tile ≈ 1/(0.58·SCALE): ~1.3 tiles across a hex

export type HexGrid = { uv: [N, N, N]; w: N; dx: N; dy: N };

/** g: grid coordinate in texture tiles, (non-periodic axis, periodic axis); uvOf maps a
 *  grid coordinate back to the texture's uv (lets callers swap axes) */
export function hexGrid(g: N, period: number, uvOf: (g: N) => N): HexGrid {
  const k = 2 * Math.sqrt(3) * SCALE;
  const rows = Math.round(1.1547005 * k * period); // = 3·period: integer by construction
  const p = g.mul(k);
  const skew = vec2(p.x, p.y.mul(1.1547005).sub(p.x.mul(0.57735027)));
  const base = floor(skew);
  const f = fract(skew);
  const z = float(1).sub(f.x).sub(f.y);
  const up = z.greaterThan(0);
  const w = up.select(vec3(z, f.y, f.x), vec3(z.negate(), float(1).sub(f.y), float(1).sub(f.x)));
  const v1 = up.select(base, base.add(vec2(1, 1)));
  const v2 = base.add(vec2(up.select(float(0), float(1)), up.select(float(1), float(0))));
  const v3 = base.add(vec2(up.select(float(1), float(0)), up.select(float(0), float(1))));
  const offset = (v: N) => {
    const id = vec2(v.x, v.y.mod(rows).add(rows).mod(rows));
    const h = (a: number, b: number) => fract(sin(id.x.mul(a).add(id.y.mul(b))).mul(43758.5453));
    return vec2(h(127.1, 311.7), h(269.5, 183.3));
  };
  const uv = uvOf(g);
  return {
    uv: [uv.add(offset(v1)), uv.add(offset(v2)), uv.add(offset(v3))],
    w,
    dx: dFdx(uv),
    dy: dFdy(uv),
  };
}

const tap = (t: Texture, uv: N, G: HexGrid) => (texture(t, uv) as N).grad(G.dx, G.dy);

/** blend weights for the 3 hexes (normalised): Mikkelsen's sharp power falloff, so most of a
 *  hex shows one undistorted tap, with height as a mild bias (stones poke through at seams).
 *  A plain max-height pick would brighten every seam: the max of two random heights is
 *  above average, so seams fill with pebbles and outline the hexes. */
export function hexWeights(G: HexGrid, height: Texture, sharpness = 6, heightBias = 0.6) {
  const h = vec3(tap(height, G.uv[0], G).r, tap(height, G.uv[1], G).r, tap(height, G.uv[2], G).r);
  // (pure expressions: this runs outside a TSL Fn, where .toVar()/assign are not recorded)
  const Wr = pow(G.w, vec3(sharpness)).mul(h.mul(heightBias).add(1 - heightBias / 2));
  const W = Wr.div(Wr.x.add(Wr.y).add(Wr.z).max(1e-6));
  return { W, h: h.dot(W) };
}

/** blend 3 taps of a texture with the hex weights */
export function hexBlend(t: Texture, G: HexGrid, W: N): N {
  return tap(t, G.uv[0], G).mul(W.x).add(tap(t, G.uv[1], G).mul(W.y)).add(tap(t, G.uv[2], G).mul(W.z));
}
