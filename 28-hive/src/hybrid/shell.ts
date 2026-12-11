// A hull of triangles round everything a ray can meet, made once from the volume of distances: the surface
// "a little way out from the flesh and the skins", by surface nets. It is never seen. It is drawn first, only
// for how far away it is in every pixel, and the march begins there (shell.wgsl, march.wgsl) instead of
// feeling its way from the eye. "A little way out" is what makes that safe: the flesh swells with the pulse and
// is wrinkled in the picture, so the hull is taken outside the furthest either can push it; and a skin thinner
// than a cell of the volume falls between the cells' middles, so skins are taken a whole cell fatter.
import { DIMS, VOX, BOX_MIN, PERIOD } from "./build.ts";

// (the volume holds 16 bit floats)
export const HALF = new Float32Array(65536);
for (let h = 0; h < 65536; h++) {
  const e = (h >> 10) & 31,
    m = h & 1023,
    v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15);
  HALF[h] = h & 32768 ? -v : v;
}

export type ShellOpts = { breathe: number; wrinkle: number; skinTh: number };

/** how far out of the flesh, and of a skin's faces, the hull is taken */
export const margins = (o: ShellOpts) => {
  const push = 1.55 * o.wrinkle; // the most the wrinkles push out (march.wgsl, rough)
  return { flesh: push / (1 + push / 0.2) + 0.025, skin: 0.065 };
};

/** the volume as the card has it, read back a slab at a time, and made into "how far outside the hull" */
export async function hullField(device: GPUDevice, vol: GPUTexture, o: ShellOpts) {
  const [nx, ny, nz] = DIMS,
    DEEP = 64,
    m = margins(o);
  const F = new Float32Array(nx * ny * nz);
  const buf = device.createBuffer({ size: nx * ny * DEEP * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  for (let z = 0; z < nz; z += DEEP) {
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: vol, origin: [0, 0, z] }, { buffer: buf, bytesPerRow: nx * 8, rowsPerImage: ny }, [nx, ny, DEEP]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const d = new Uint16Array(buf.getMappedRange());
    for (let i = 0, o4 = 0, at = z * nx * ny; i < nx * ny * DEEP; i++, o4 += 4, at++) {
      const swell = 0.6 * Math.abs(HALF[d[o4 + 3]]) * o.breathe;
      const flesh = HALF[d[o4]] - swell - m.flesh;
      const skin = Math.max(Math.abs(HALF[d[o4 + 1]]) - o.skinTh - swell, HALF[d[o4 + 2]]) - m.skin;
      F[at] = Math.min(flesh, skin);
    }
    buf.unmap();
  }
  buf.destroy();
  return F;
}

/** surface nets: a corner in every cell the surface goes through, a quad across every edge of the grid that
 *  crosses it, wound so that its front is to the air. One length of the tunnel, made to meet its own copy a
 *  period on (the cells of the first layer are there again as a last one). slices[k]: where in the indices the
 *  quads of slice k begin; they lie between z = (k - 0.5) and (k + 1.5) cells */
export function surfaceNets(F: Float32Array) {
  const [nx, ny, nz] = DIMS,
    sy = nx,
    sz = nx * ny;
  const S = new Uint8Array(F.length);
  for (let i = 0; i < F.length; i++) S[i] = F[i] < 0 ? 1 : 0;
  const cell = new Int32Array(sz * (nz + 1)).fill(-1);
  let pos = new Float32Array(3 << 18),
    nv = 0;
  const put = (x: number, y: number, z: number) => {
    if (nv * 3 + 3 > pos.length) {
      const more = new Float32Array(pos.length * 2);
      more.set(pos);
      pos = more;
    }
    pos[nv * 3] = x;
    pos[nv * 3 + 1] = y;
    pos[nv * 3 + 2] = z;
    return nv++;
  };
  // the 12 edges of a cell, as pairs of its corners (corner c is at x = c & 1, y = (c >> 1) & 1, z = c >> 2)
  const EA = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3],
    EB = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];
  const f = new Float32Array(8);
  for (let k = 0; k < nz; k++) {
    const k1 = (k + 1) % nz;
    for (let j = 0; j < ny - 1; j++) {
      const a0 = k * sz + j * sy,
        a1 = k1 * sz + j * sy;
      for (let i = 0; i < nx - 1; i++) {
        const p = a0 + i,
          q = a1 + i;
        const n = S[p] + S[p + 1] + S[p + sy] + S[p + sy + 1] + S[q] + S[q + 1] + S[q + sy] + S[q + sy + 1];
        if (n === 0 || n === 8) continue;
        f[0] = F[p];
        f[1] = F[p + 1];
        f[2] = F[p + sy];
        f[3] = F[p + sy + 1];
        f[4] = F[q];
        f[5] = F[q + 1];
        f[6] = F[q + sy];
        f[7] = F[q + sy + 1];
        let x = 0,
          y = 0,
          z = 0,
          c = 0;
        for (let e = 0; e < 12; e++) {
          const a = EA[e],
            b = EB[e],
            fa = f[a],
            fb = f[b];
          if (fa < 0 === fb < 0) continue;
          const t = fa / (fa - fb);
          x += (a & 1) + t * ((b & 1) - (a & 1));
          y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
          z += (a >> 2) + t * ((b >> 2) - (a >> 2));
          c++;
        }
        cell[k * sz + j * sy + i] = put(BOX_MIN[0] + (i + 0.5 + x / c) * VOX, BOX_MIN[1] + (j + 0.5 + y / c) * VOX, BOX_MIN[2] + (k + 0.5 + z / c) * VOX);
      }
    }
  }
  for (let o = 0, top = nz * sz; o < sz; o++) {
    const v = cell[o];
    if (v >= 0) cell[top + o] = put(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2] + PERIOD);
  }
  let idx = new Uint32Array(6 << 18),
    ni = 0;
  const quad = (a: number, b: number, c: number, d: number, solidBelow: number) => {
    if (ni + 6 > idx.length) {
      const more = new Uint32Array(idx.length * 2);
      more.set(idx);
      idx = more;
    }
    if (solidBelow) ((idx[ni++] = a), (idx[ni++] = b), (idx[ni++] = c), (idx[ni++] = a), (idx[ni++] = c), (idx[ni++] = d));
    else ((idx[ni++] = a), (idx[ni++] = c), (idx[ni++] = b), (idx[ni++] = a), (idx[ni++] = d), (idx[ni++] = c));
  };
  // (the quads come out slice by slice along the tunnel: where each slice's begin is kept, so that only the
  // stretch ahead of the eye need be drawn)
  const slices = new Uint32Array(nz + 2);
  for (let k = 0; k <= nz; k++) {
    slices[k] = ni;
    const kk = (k % nz) * sz; // the slice of the grid
    const c1 = k * sz, // the layer of cells from this slice on
      c0 = c1 - sz; // and the one before it
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const p = kk + j * sy + i,
          o = j * sy + i,
          s = S[p];
        // along x: the four cells round it are a step back in y and in z
        if (k > 0 && j > 0 && s !== S[p + 1]) quad(cell[c0 + o - sy], cell[c0 + o], cell[c1 + o], cell[c1 + o - sy], s);
        // along y: a step back in z and in x
        if (k > 0 && i > 0 && s !== S[p + sy]) quad(cell[c0 + o - 1], cell[c1 + o - 1], cell[c1 + o], cell[c0 + o], s);
        // along z: a step back in x and in y
        if (k < nz && i > 0 && j > 0 && s !== S[((k + 1) % nz) * sz + j * sy + i]) quad(cell[c1 + o - sy - 1], cell[c1 + o - sy], cell[c1 + o], cell[c1 + o - 1], s);
      }
  }
  slices[nz + 1] = ni;
  return { positions: pos.subarray(0, nv * 3), indices: idx.subarray(0, ni), slices };
}
