// One 64³ volume of smooth noise that repeats on every side, four kinds in the four channels. The cloud is read
// from it at several sizes (each a whole fraction of the walk's period, so the walk still loops):
//   r: soft value noise, a few sizes together (the big shapes)
//   g: puffs: one minus the distance to the nearest of scattered points, three sizes (billows, cauliflower edges)
//   b: the same, finer (the edge worn away)
//   a: soft value noise of one size, another seed (where loose clouds float)
export const NOISE = 64;

const hash = (x: number, y: number, z: number, s: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 1911520717);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function value(x: number, y: number, z: number, n: number, s: number) {
  const fx = x * n,
    fy = y * n,
    fz = z * n,
    ix = Math.floor(fx),
    iy = Math.floor(fy),
    iz = Math.floor(fz);
  const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const u = q(fx - ix),
    v = q(fy - iy),
    w = q(fz - iz);
  const at = (a: number, b: number, c: number) => hash((ix + a) % n, (iy + b) % n, (iz + c) % n, s);
  const lo = (at(0, 0, 0) * (1 - u) + at(1, 0, 0) * u) * (1 - v) + (at(0, 1, 0) * (1 - u) + at(1, 1, 0) * u) * v;
  const hi = (at(0, 0, 1) * (1 - u) + at(1, 0, 1) * u) * (1 - v) + (at(0, 1, 1) * (1 - u) + at(1, 1, 1) * u) * v;
  return lo * (1 - w) + hi * w;
}

// 1 at a scattered point, falling to 0 about a cell away; n cells a side
function puffs(x: number, y: number, z: number, n: number, s: number) {
  const fx = x * n,
    fy = y * n,
    fz = z * n,
    ix = Math.floor(fx),
    iy = Math.floor(fy),
    iz = Math.floor(fz);
  let best = 9;
  for (let c = -1; c <= 1; c++)
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        const cx = ix + a,
          cy = iy + b,
          cz = iz + c;
        const wx = ((cx % n) + n) % n,
          wy = ((cy % n) + n) % n,
          wz = ((cz % n) + n) % n;
        const dx = cx + hash(wx, wy, wz, s) - fx,
          dy = cy + hash(wx, wy, wz, s + 7) - fy,
          dz = cz + hash(wx, wy, wz, s + 13) - fz;
        best = Math.min(best, dx * dx + dy * dy + dz * dz);
      }
  return Math.max(0, 1 - Math.sqrt(best));
}

export function noiseVolume(N = NOISE) {
  const data = new Uint8Array(N * N * N * 4);
  for (let k = 0, i = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let x = 0; x < N; x++, i += 4) {
        const a = x / N,
          b = j / N,
          c = k / N;
        data[i] = 255 * (value(a, b, c, 4, 1) * 0.55 + value(a, b, c, 8, 2) * 0.3 + value(a, b, c, 16, 3) * 0.15);
        data[i + 1] = 255 * Math.min(1, puffs(a, b, c, 4, 11) * 0.6 + puffs(a, b, c, 8, 12) * 0.28 + puffs(a, b, c, 16, 13) * 0.12);
        data[i + 2] = 255 * Math.min(1, puffs(a, b, c, 8, 21) * 0.6 + puffs(a, b, c, 16, 22) * 0.4);
        data[i + 3] = 255 * value(a, b, c, 4, 31);
      }
  return data;
}

/** the volume read on the CPU as the card reads it (trilinear, repeating), one channel, 0..1 */
export function sampler(data: Uint8Array, N = NOISE) {
  return (u: number, v: number, w: number, ch: number) => {
    const fx = u * N - 0.5,
      fy = v * N - 0.5,
      fz = w * N - 0.5;
    const ix = Math.floor(fx),
      iy = Math.floor(fy),
      iz = Math.floor(fz);
    const tx = fx - ix,
      ty = fy - iy,
      tz = fz - iz;
    const m = (a: number) => ((a % N) + N) % N;
    const at = (a: number, b: number, c: number) => data[((m(iz + c) * N + m(iy + b)) * N + m(ix + a)) * 4 + ch] / 255;
    const lo = (at(0, 0, 0) * (1 - tx) + at(1, 0, 0) * tx) * (1 - ty) + (at(0, 1, 0) * (1 - tx) + at(1, 1, 0) * tx) * ty;
    const hi = (at(0, 0, 1) * (1 - tx) + at(1, 0, 1) * tx) * (1 - ty) + (at(0, 1, 1) * (1 - tx) + at(1, 1, 1) * tx) * ty;
    return lo * (1 - tz) + hi * tz;
  };
}
