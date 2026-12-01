import {
  Fn,
  dFdx,
  dFdy,
  dot,
  exp2,
  float,
  floor,
  log2,
  max,
  sqrt,
  texture3D,
  uniform,
  vec3,
} from "three/tsl";
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
} from "three/webgpu";

/**
 * Surface-stable fractal dithering, after Rune Skovbo Johansen's Dither3D
 * (https://github.com/runevision/Dither3D). Reimplemented from the idea; none
 * of that project's code is used here.
 *
 * An ordinary dither threshold is looked up by screen pixel, so the pattern
 * stays glued to the glass while the scene slides underneath it. Here the
 * threshold is looked up by a point *on the surface*, so the dots travel
 * with the stone. The catch is scale: a pattern fixed to a surface would
 * shrink to mush as the surface recedes. So the pattern is fractal. As a
 * surface gets smaller on screen dots are removed, and once three quarters
 * of them are gone what is left is exactly the full pattern at twice the
 * size, and the cycle starts again. Dot spacing on screen stays put; no dot
 * ever appears while its neighbours are disappearing.
 */

/** Dots along one side of the repeating tile. Must be a power of two. */
const DOTS = 4;
const TEXELS_PER_DOT = 16;

/**
 * Distance between dots where the dither is half and half, in art pixels.
 * A dot is then about 0.8x this across; under ~2.5 dots stop resolving.
 */
export const uDotSpacing = uniform(3);
/** Width of the dithered zone between two ramp steps, in steps (0..1). */
export const uBandDither = uniform(0.7);
/** Samples per art pixel per axis, set by the pipeline. */
export const uSupersample = uniform(1);

/**
 * The order dots are added in. Its one job: the first quarter of the dots
 * must be the dots at even lattice points, in the same order as the whole
 * pattern at half the resolution. That is what makes "a quarter of the dots"
 * identical to "all of the dots, one level coarser".
 */
function rank(x: number, y: number, n: number): number {
  if (n === 1) return 0;
  // even/even first, then the centres between them, then the rest
  const quarter = [
    [0, 3],
    [2, 1],
  ][x & 1][y & 1];
  return quarter * ((n * n) / 4) + rank(x >> 1, y >> 1, n / 2);
}

/**
 * One layer per dot count. A texel holds "how early would a dot growing from
 * its centre reach me", normalised so that thresholding a layer at 1 - c
 * lights exactly the fraction c of it, whatever the dot count. That keeps the
 * dither's brightness honest while dots come and go.
 */
function createPattern() {
  const size = DOTS * TEXELS_PER_DOT;
  const total = DOTS * DOTS;
  const dots: [number, number][] = [];
  for (let y = 0; y < DOTS; y++)
    for (let x = 0; x < DOTS; x++)
      dots[rank(x, y, DOTS)] = [x / DOTS, y / DOTS];

  const data = new Uint8Array(size * size * total);
  const dist = new Float32Array(size * size);
  const order = new Uint32Array(size * size);
  for (let layer = 0; layer < total; layer++) {
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const u = (i + 0.5) / size;
        const v = (j + 0.5) / size;
        let best = Infinity;
        for (let d = 0; d <= layer; d++) {
          // the tile repeats, so measure around the edges too
          let du = Math.abs(u - dots[d][0]);
          let dv = Math.abs(v - dots[d][1]);
          du = Math.min(du, 1 - du);
          dv = Math.min(dv, 1 - dv);
          best = Math.min(best, du * du + dv * dv);
        }
        dist[j * size + i] = best;
      }
    for (let k = 0; k < order.length; k++) order[k] = k;
    order.sort((a, b) => dist[a] - dist[b]);
    const base = layer * size * size;
    for (let k = 0; k < order.length; k++)
      data[base + order[k]] = Math.round(255 * (1 - (k + 0.5) / order.length));
  }

  const tex = new Data3DTexture(data, size, size, total);
  tex.format = RedFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.wrapR = ClampToEdgeWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

const pattern = createPattern();

/**
 * Dither threshold in 0..1 for a point on a surface.
 *
 * `p` is a 2D coordinate that is glued to the surface and roughly uniform in
 * scale (think "metres along the wall"). It must not jump across seams, or
 * the seam must fall on a power of two.
 *
 * `coverage` is how much of the brighter swatch the dither is about to show
 * here (0..1). Below a half, a plain threshold would shrink the dots until
 * they slip between pixels and vanish. Instead the dots keep their size and
 * get *sparser*: a faint tint is a few full-size dots far apart, which is
 * also what an ordered Bayer dither looks like.
 */
export const fractalThreshold = Fn(([p, coverage]: [any, any]) => {
  // How much surface one art pixel covers. Singular values rather than
  // fwidth: a wall seen at a slant stretches the pattern in one direction
  // only, and we want the *least* stretched one, so slanted dots squash
  // instead of ballooning.
  const dx = dFdx(p).mul(uSupersample);
  const dy = dFdy(p).mul(uSupersample);
  const q = dot(dx, dx).add(dot(dy, dy));
  const r = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
  const root = sqrt(max(q.mul(q).sub(r.mul(r).mul(4)), 0));
  const perPixel = sqrt(max(q.sub(root).mul(0.5), 1e-12));

  // Which octave of the pattern puts its dots no further apart than asked,
  // and how far we are towards the next one.
  // Constant dot area means spacing grows as 1/sqrt(coverage): a quarter of
  // the coverage is the same dots, twice as far apart.
  const spread = sqrt(float(0.5).div(max(coverage, 0.02))).clamp(1, 5);
  const octave = log2(perPixel.mul(uDotSpacing).mul(spread).mul(DOTS));
  const level = floor(octave);
  const toNext = octave.sub(level);

  // Thin the dots out as the next octave approaches: 4^-t of them leaves the
  // spacing on screen unchanged, and reaches a quarter exactly at the jump.
  const count = exp2(toNext.mul(-2)).mul(DOTS * DOTS);
  const tile = p.mul(exp2(level.negate()));
  return texture3D(pattern, vec3(tile, count.sub(0.5).div(DOTS * DOTS))).r;
});
