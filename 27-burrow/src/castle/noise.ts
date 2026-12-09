import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  UnsignedByteType,
} from "three/webgpu";

// Seeded PRNG (mulberry32) so the world is identical on every reload.
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Periodic 2D gradient noise: lattice wraps every `period` cells, so the
// texture tiles seamlessly.
function makePeriodicNoise(period: number, seed: number) {
  const r = rng(seed);
  const g: number[] = [];
  for (let i = 0; i < period * period; i++) {
    const a = r() * Math.PI * 2;
    g.push(Math.cos(a), Math.sin(a));
  }
  const grad = (ix: number, iy: number, fx: number, fy: number) => {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    const k = (y * period + x) * 2;
    return g[k] * fx + g[k + 1] * fy;
  };
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (u: number, v: number) => {
    // u,v in [0,1)
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const n00 = grad(ix, iy, fx, fy);
    const n10 = grad(ix + 1, iy, fx - 1, fy);
    const n01 = grad(ix, iy + 1, fx, fy - 1);
    const n11 = grad(ix + 1, iy + 1, fx - 1, fy - 1);
    const sx = fade(fx);
    const sy = fade(fy);
    const a = n00 + (n10 - n00) * sx;
    const b = n01 + (n11 - n01) * sx;
    return a + (b - a) * sy; // ~[-0.7, 0.7]
  };
}

function fbm(period: number, octaves: number, seed: number) {
  const layers = Array.from({ length: octaves }, (_, o) =>
    makePeriodicNoise(period << o, seed + o * 101),
  );
  return (u: number, v: number) => {
    let s = 0;
    let amp = 0.5;
    let norm = 0;
    for (const n of layers) {
      s += n(u, v) * amp;
      norm += amp;
      amp *= 0.5;
    }
    return s / norm;
  };
}

/**
 * RGBA tileable noise. Each channel has a different base frequency:
 *  R: large blobs, G: medium, B: small, A: fine (all tileable over NOISE_TILE metres).
 */
export function createNoiseTexture(size = 256) {
  const chans = [fbm(3, 4, 11), fbm(6, 4, 23), fbm(12, 3, 37), fbm(24, 2, 51)];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      for (let c = 0; c < 4; c++) {
        const n = chans[c](u, v) * 1.6 + 0.5;
        data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(n * 255)));
      }
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
