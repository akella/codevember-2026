// Off the main thread: the clouds put together into one block of density, the sun's shadow through them, and the
// light that has been scattered about in them and off the stone.
//
// The scattered light is worked out the plain way, by carrying radiance across the block in a set of directions over
// and over (each pass adds one more bounce), not by a network: nothing here moves, so it is done once.
import { boxes, walls, wallAt, wallBox, toGrid, fromGrid, grid, dimsOf, K, VIEW_T, type ArchWall, type Box, type V3, sources, stack, stackLow, stackMax } from "./plan";

export type Place = { vol: number; at: V3; wide: number; turn: number; tall: number };
// (segs: another way to keep clear of than the plan's, as stretches in the turned grid; bare: no stone of the plan's.
// stone: other stone than the plan's; wrap: it repeats across the picture, once every width of the block, and what is
// worked out about it repeats with it. eyes: the ways toward the eye that his way is kept clear along, when the eye turns)
export type Compose = {
  type: "compose";
  urls: string[];
  places: Place[];
  edge: [number, number];
  clear: [number, number];
  behind: number;
  segs?: [V3, V3][];
  bare?: boolean;
  stone?: { boxes: Box[]; walls: ArchWall[] };
  wrap?: boolean;
  eyes?: V3[];
  lean?: boolean; // only the stone and where clouds may be: for a page that makes its clouds itself, every frame
};
export type Light = { type: "light"; id: number; hold: number; sun: V3; rho: number; under: number; rounds: number; dirs: number; lean?: boolean };

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
const say = (s: string) => post({ type: "log", text: `bake ${s}` });

export const GAIN = 2.2; // of the files' densities
const ND = dimsOf(grid.cell);
const NS = dimsOf(grid.sun);
const NL = dimsOf(grid.light);
let dens: Uint8Array | null = null; // the clouds, at the finest
let densS: Float32Array; // 0..1, at the sun's grid
let solidS: Uint8Array;
let wraps = false; // the stone repeats across the block
let densL: Uint8Array; // at the light's
let cov: Float32Array; // how much of a light cell is stone
let norm: Float32Array; // which way out of the stone, for cells at its surface
let vols: { nx: number; ny: number; nz: number; data: Uint8Array }[] = [];
let got = "";

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The stone, in the sun's grid and the light's: what is solid, how much of each of the light's cells it fills, and which
// way is out of it. Once
function stoneIn(job: Pick<Compose, "stone" | "wrap" | "bare">) {
  const [sx, sy, sz] = NS;
  const [lx, ly, lz] = NL;
  if (!solidS) {
    solidS = new Uint8Array(sx * sy * sz);
    const hs = grid.sun;
    const fill = (b: Box, test: (x: number, y: number, z: number) => boolean) => {
      let u0 = 1e9;
      let u1 = -1e9;
      let w0 = 1e9;
      let w1 = -1e9;
      for (const x of [b[0], b[3]])
        for (const z of [b[2], b[5]]) {
          const g = toGrid(x, 0, z);
          u0 = Math.min(u0, g[0]);
          u1 = Math.max(u1, g[0]);
          w0 = Math.min(w0, g[2]);
          w1 = Math.max(w1, g[2]);
        }
      // (stone that repeats: wherever it is along the picture, it is put in as it falls in the block, round and round)
      const i0 = wraps ? Math.floor((u0 - grid.min[0]) / hs) : Math.max(0, Math.floor((u0 - grid.min[0]) / hs));
      const i1 = wraps ? Math.ceil((u1 - grid.min[0]) / hs) : Math.min(sx - 1, Math.ceil((u1 - grid.min[0]) / hs));
      const j0 = Math.max(0, Math.floor((b[1] - grid.min[1]) / hs));
      const j1 = Math.min(sy - 1, Math.ceil((b[4] - grid.min[1]) / hs));
      const k0 = Math.max(0, Math.floor((w0 - grid.min[2]) / hs));
      const k1 = Math.min(sz - 1, Math.ceil((w1 - grid.min[2]) / hs));
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const p = fromGrid(grid.min[0] + (i + 0.5) * hs, grid.min[1] + (j + 0.5) * hs, grid.min[2] + (k + 0.5) * hs);
            if (test(p[0], p[1], p[2])) solidS[(k * sy + j) * sx + (((i % sx) + sx) % sx)] = 1;
          }
    };
    wraps = !!job.wrap;
    if (!job.bare) {
      for (const b of job.stone?.boxes ?? boxes) fill(b, (x, y, z) => x > b[0] && x < b[3] && y > b[1] && y < b[4] && z > b[2] && z < b[5]);
      for (const w of job.stone?.walls ?? walls) fill(wallBox(w), (x, y, z) => wallAt(w, x, y, z));
    }
    cov = new Float32Array(lx * ly * lz);
    for (let k = 0; k < lz; k++)
      for (let j = 0; j < ly; j++)
        for (let i = 0; i < lx; i++) {
          let a = 0;
          for (let c = 0; c < 8; c++) a += solidS[((2 * k + (c >> 2)) * sy + 2 * j + ((c >> 1) & 1)) * sx + 2 * i + (c & 1)];
          cov[(k * ly + j) * lx + i] = a / 8;
        }
    // which way is out, from how the stone thins (smoothed over the cells around)
    norm = new Float32Array(lx * ly * lz * 3);
    const at = (i: number, j: number, k: number) => cov[(Math.min(lz - 1, Math.max(0, k)) * ly + Math.min(ly - 1, Math.max(0, j))) * lx + (wraps ? (i + lx) % lx : Math.min(lx - 1, Math.max(0, i)))];
    for (let k = 0; k < lz; k++)
      for (let j = 0; j < ly; j++)
        for (let i = 0; i < lx; i++) {
          const o = (k * ly + j) * lx + i;
          if (cov[o] < 0.5) continue;
          let gx = 0;
          let gy = 0;
          let gz = 0;
          for (let c = -1; c <= 1; c++)
            for (let b = -1; b <= 1; b++)
              for (let a = -1; a <= 1; a++) {
                const v = at(i + a, j + b, k + c);
                gx -= a * v;
                gy -= b * v;
                gz -= c * v;
              }
          const l = Math.hypot(gx, gy, gz);
          if (l < 0.6) continue; // (deep inside: no way out)
          norm[3 * o] = gx / l;
          norm[3 * o + 1] = gy / l;
          norm[3 * o + 2] = gz / l;
        }
  }
}

async function compose(job: Compose) {
  const t0 = performance.now();
  if (got !== job.urls.join()) {
    vols = await Promise.all(
      job.urls.map(async (u) => {
        const bytes = await new Response((await fetch(u)).body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        const [nx, ny, nz] = new Float32Array(bytes, 0, 4);
        return { nx, ny, nz, data: new Uint8Array(bytes, 16) };
      }),
    );
    got = job.urls.join();
    // the files as they are, stacked into one block for the page
    const [ax, ay] = stack.size;
    const block = new Uint8Array(ax * ay * stack.size[2]);
    vols.forEach((v, n) => {
      const want = sources[n].size;
      if (v.nx !== want[0] || v.ny !== want[1] || v.nz !== want[2]) say(`!! cloud ${n} is ${v.nx} x ${v.ny} x ${v.nz}, the plan says ${want.join(" x ")}`);
      for (let k = 0; k < v.nz; k++)
        for (let j = 0; j < v.ny; j++) {
          const o = (k * v.ny + j) * v.nx;
          block.set(v.data.subarray(o, o + v.nx), ((stack.from[n] + k) * ay + j) * ax);
        }
    });
    const coarser = (P: typeof stackLow, most: boolean) => {
      const [bx, by, bz] = P.size;
      const all = new Uint8Array(bx * by * bz);
      vols.forEach((v, n) => {
        const [mx, my, mz] = P.sizes[n];
        const sum = new Float32Array(mx * my * mz);
        const cnt = new Uint16Array(mx * my * mz);
        for (let k = 0; k < v.nz; k++)
          for (let j = 0; j < v.ny; j++) {
            const row = (k * v.ny + j) * v.nx;
            const to = (((k / P.f) | 0) * my + ((j / P.f) | 0)) * mx;
            for (let i = 0; i < v.nx; i++) {
              const q = v.data[row + i];
              const o = to + ((i / P.f) | 0);
              if (most) {
                if (q > sum[o]) sum[o] = q;
              } else {
                sum[o] += q;
                cnt[o]++;
              }
            }
          }
        for (let k = 0; k < mz; k++)
          for (let j = 0; j < my; j++)
            for (let i = 0; i < mx; i++) {
              let q = 0;
              if (most) {
                for (let c = Math.max(0, k - 1); c <= Math.min(mz - 1, k + 1); c++)
                  for (let b = Math.max(0, j - 1); b <= Math.min(my - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(mx - 1, i + 1); a++) q = Math.max(q, sum[(c * my + b) * mx + a]);
              } else q = sum[(k * my + j) * mx + i] / Math.max(1, cnt[(k * my + j) * mx + i]);
              all[((P.from[n] + k) * by + j) * bx + i] = Math.round(q);
            }
      });
      return all;
    };
    const low = coarser(stackLow, false);
    const most = coarser(stackMax, true);
    post({ type: "source", block, low, most }, [block.buffer, low.buffer, most.buffer]);
  }
  const [nx, ny, nz] = ND;
  const h = grid.cell;
  const out = new Uint8Array(job.lean ? 1 : nx * ny * nz);

  // where clouds may not be: about his way, and anywhere between it and the eye. At the light's grid, read smoothly
  const [lx, ly, lz] = NL;
  const keep = new Float32Array(lx * ly * lz);
  {
    const en = Math.hypot(VIEW_T, Math.SQRT2);
    const eyes: V3[] = job.eyes ?? [[0, VIEW_T / en, Math.SQRT2 / en]]; // toward the eye
    const segs: [V3, V3][] = job.segs ? job.segs.map(([a, b]) => [[...a], [...b]]) : [];
    for (let k = 0; k < 4 && !job.segs; k++) {
      const a = toGrid(...K[k]);
      const b = toGrid(...K[k + 1]);
      a[1] += 1;
      b[1] += 1;
      segs.push([a, b]);
    }
    // Seen along a way toward the eye his way is flat, and a stretch of it has a say only within `clear[1]` of itself
    // in that flat picture. So for each such way the stretches are sorted into squares of the picture, and a cell asks
    // those of its own square alone (asking all of them, every cell, was eight seconds of the page's start)
    const reach = job.clear[1] + 1e-3;
    const pre = eyes.map((e) => {
      const flat = (p: V3): V3 => {
        const d = p[0] * e[0] + p[1] * e[1] + p[2] * e[2];
        return [p[0] - e[0] * d, p[1] - e[1] * d, p[2] - e[2] * d];
      };
      // (two ways across it)
      const up: V3 = Math.abs(e[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const r: V3 = [up[1] * e[2] - up[2] * e[1], up[2] * e[0] - up[0] * e[2], up[0] * e[1] - up[1] * e[0]];
      const rl = Math.hypot(...r);
      const a1: V3 = [r[0] / rl, r[1] / rl, r[2] / rl];
      const a2: V3 = [e[1] * a1[2] - e[2] * a1[1], e[2] * a1[0] - e[0] * a1[2], e[0] * a1[1] - e[1] * a1[0]];
      const on = (p: V3) => [p[0] * a1[0] + p[1] * a1[1] + p[2] * a1[2], p[0] * a2[0] + p[1] * a2[1] + p[2] * a2[2]];
      const list = segs.map(([a, b]) => {
        const af = flat(a);
        const bf = flat(b);
        const d: V3 = [bf[0] - af[0], bf[1] - af[1], bf[2] - af[2]];
        const [x0, y0] = on(af);
        const [x1, y1] = on(bf);
        return { a, b, af, d, dd: Math.max(d[0] * d[0] + d[1] * d[1] + d[2] * d[2], 1e-9), box: [Math.min(x0, x1) - reach, Math.min(y0, y1) - reach, Math.max(x0, x1) + reach, Math.max(y0, y1) + reach] };
      });
      const x0 = Math.min(...list.map((s) => s.box[0]));
      const y0 = Math.min(...list.map((s) => s.box[1]));
      const bin = Math.max(reach, 0.5);
      const bw = Math.max(1, Math.ceil((Math.max(...list.map((s) => s.box[2])) - x0) / bin) + 1);
      const bh = Math.max(1, Math.ceil((Math.max(...list.map((s) => s.box[3])) - y0) / bin) + 1);
      const bins: (typeof list)[] = Array.from({ length: bw * bh }, () => []);
      for (const s of list)
        for (let by = Math.floor((s.box[1] - y0) / bin); by <= Math.floor((s.box[3] - y0) / bin); by++)
          for (let bx = Math.floor((s.box[0] - x0) / bin); bx <= Math.floor((s.box[2] - x0) / bin); bx++) bins[by * bw + bx].push(s);
      return { e, a1, a2, x0, y0, bin, bw, bh, bins };
    });
    const hl = grid.light;
    for (let k = 0; k < lz; k++)
      for (let j = 0; j < ly; j++)
        for (let i = 0; i < lx; i++) {
          const p0 = grid.min[0] + (i + 0.5) * hl;
          const p1 = grid.min[1] + (j + 0.5) * hl;
          const p2 = grid.min[2] + (k + 0.5) * hl;
          let m = 1;
          for (const E of pre) {
            const e = E.e;
            const d = p0 * e[0] + p1 * e[1] + p2 * e[2];
            const f0 = p0 - e[0] * d;
            const f1 = p1 - e[1] * d;
            const f2 = p2 - e[2] * d;
            const bx = Math.floor((f0 * E.a1[0] + f1 * E.a1[1] + f2 * E.a1[2] - E.x0) / E.bin);
            const by = Math.floor((f0 * E.a2[0] + f1 * E.a2[1] + f2 * E.a2[2] - E.y0) / E.bin);
            if (bx < 0 || by < 0 || bx >= E.bw || by >= E.bh) continue;
            for (const s of E.bins[by * E.bw + bx]) {
              const t = Math.min(1, Math.max(0, ((f0 - s.af[0]) * s.d[0] + (f1 - s.af[1]) * s.d[1] + (f2 - s.af[2]) * s.d[2]) / s.dd));
              const across = Math.hypot(f0 - s.af[0] - s.d[0] * t, f1 - s.af[1] - s.d[1] * t, f2 - s.af[2] - s.d[2] * t);
              if (across >= reach) continue;
              const c0 = s.a[0] + (s.b[0] - s.a[0]) * t;
              const c1 = s.a[1] + (s.b[1] - s.a[1]) * t;
              const c2 = s.a[2] + (s.b[2] - s.a[2]) * t;
              const near = (p0 - c0) * e[0] + (p1 - c1) * e[1] + (p2 - c2) * e[2];
              // (behind him they may come closer than in front, where none may be at all)
              m = Math.min(m, sstep(job.clear[0], job.clear[1], Math.hypot(across, Math.max(0, -near) * job.behind)));
            }
            if (m <= 0) break;
          }
          keep[(k * ly + j) * lx + i] = m;
        }
  }
  const keepAt = (u: number, y: number, w: number) => {
    const x = Math.min(lx - 1.001, Math.max(0, (u - grid.min[0]) / grid.light - 0.5));
    const yy = Math.min(ly - 1.001, Math.max(0, (y - grid.min[1]) / grid.light - 0.5));
    const z = Math.min(lz - 1.001, Math.max(0, (w - grid.min[2]) / grid.light - 0.5));
    const i = x | 0;
    const j = yy | 0;
    const k = z | 0;
    const fx = x - i;
    const fy = yy - j;
    const fz = z - k;
    const o = (k * ly + j) * lx + i;
    const s = lx * ly;
    const a = keep[o] * (1 - fx) + keep[o + 1] * fx;
    const b = keep[o + lx] * (1 - fx) + keep[o + lx + 1] * fx;
    const c = keep[o + s] * (1 - fx) + keep[o + s + 1] * fx;
    const d = keep[o + s + lx] * (1 - fx) + keep[o + s + lx + 1] * fx;
    return (a * (1 - fy) + b * fy) * (1 - fz) + (c * (1 - fy) + d * fy) * fz;
  };

  let who = new Uint8Array(0);
  let wide = new Uint8Array(0);
  let filled = 0;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = sstep(job.edge[0], job.edge[1], (i / 255) ** 2 * GAIN);
  // (a page that makes its clouds itself, every frame, wants none of this: it was ten seconds of its start)
  if (!job.lean) {
    // which clouds reach each of the light's cells: up to four, the most of them first (the page reads those there at
    // their own fineness)
    who = new Uint8Array(4 * lx * ly * lz);
    const much = new Uint8Array(4 * lx * ly * lz);
    const mine = new Uint8Array(lx * ly * lz);
    const R = Math.round(grid.light / grid.cell);
    job.places.forEach((pl, nth) => {
      mine.fill(0);
      const v = vols[pl.vol];
      const s = pl.wide / v.nx; // metres a voxel of the cloud's
      const sy = s * pl.tall;
      const co = Math.cos(pl.turn);
      const si = Math.sin(pl.turn);
      const rad = Math.hypot(pl.wide, v.nz * s) / 2;
      const i0 = Math.max(0, Math.floor((pl.at[0] - rad - grid.min[0]) / h));
      const i1 = Math.min(nx - 1, Math.ceil((pl.at[0] + rad - grid.min[0]) / h));
      const j0 = Math.max(0, Math.floor((pl.at[1] - grid.min[1]) / h));
      const j1 = Math.min(ny - 1, Math.ceil((pl.at[1] + v.ny * sy - grid.min[1]) / h));
      const k0 = Math.max(0, Math.floor((pl.at[2] - rad - grid.min[2]) / h));
      const k1 = Math.min(nz - 1, Math.ceil((pl.at[2] + rad - grid.min[2]) / h));
      const sx = v.nx;
      const sxy = v.nx * v.ny;
      const d = v.data;
      for (let k = k0; k <= k1; k++) {
        const w = grid.min[2] + (k + 0.5) * h - pl.at[2];
        for (let j = j0; j <= j1; j++) {
          const y = (grid.min[1] + (j + 0.5) * h - pl.at[1]) / sy - 0.5;
          if (y < 0 || y >= v.ny - 1) continue;
          const yj = y | 0;
          const fy = y - yj;
          for (let i = i0; i <= i1; i++) {
            const u = grid.min[0] + (i + 0.5) * h - pl.at[0];
            const a = (u * co + w * si) / s + v.nx / 2 - 0.5;
            const c = (-u * si + w * co) / s + v.nz / 2 - 0.5;
            if (a < 0 || c < 0 || a >= v.nx - 1 || c >= v.nz - 1) continue;
            const ai = a | 0;
            const ci = c | 0;
            const fa = a - ai;
            const fc = c - ci;
            const o = ci * sxy + yj * sx + ai;
            const q0 = d[o] * (1 - fa) + d[o + 1] * fa;
            const q1 = d[o + sx] * (1 - fa) + d[o + sx + 1] * fa;
            const q2 = d[o + sxy] * (1 - fa) + d[o + sxy + 1] * fa;
            const q3 = d[o + sxy + sx] * (1 - fa) + d[o + sxy + sx + 1] * fa;
            const q = ((q0 * (1 - fy) + q1 * fy) * (1 - fc) + (q2 * (1 - fy) + q3 * fy) * fc) / 255;
            if (q < 0.02) continue;
            // (kept as the files have it, the square root of the density, and soft: it is sharpened where it is read,
            // after being smoothed between cells, so that the edge is not made of cells)
            const at = (k * ny + j) * nx + i;
            out[at] = (255 - (255 - out[at]) * (1 - Math.min(1, q))) | 0;
            const lc = (((k / R) | 0) * ly + ((j / R) | 0)) * lx + ((i / R) | 0);
            const qb = Math.ceil(q * 255);
            if (qb > mine[lc]) mine[lc] = qb;
          }
        }
      }
      // (and the cells next to those: between the places asked there may be a wisp)
      const a0 = Math.max(0, ((i0 / R) | 0) - 1);
      const a1 = Math.min(lx - 1, ((i1 / R) | 0) + 1);
      const b0 = Math.max(0, ((j0 / R) | 0) - 1);
      const b1 = Math.min(ly - 1, ((j1 / R) | 0) + 1);
      const c0 = Math.max(0, ((k0 / R) | 0) - 1);
      const c1 = Math.min(lz - 1, ((k1 / R) | 0) + 1);
      for (let c = c0; c <= c1; c++)
        for (let b = b0; b <= b1; b++)
          for (let a = a0; a <= a1; a++) {
            let most = 0;
            for (let dc = -1; dc <= 1; dc++) {
              const cc = c + dc;
              if (cc < 0 || cc >= lz) continue;
              for (let db = -1; db <= 1; db++) {
                const bb = b + db;
                if (bb < 0 || bb >= ly) continue;
                for (let da = -1; da <= 1; da++) {
                  const aa = a + da;
                  if (aa < 0 || aa >= lx) continue;
                  const mv = mine[(cc * ly + bb) * lx + aa];
                  // (its own cell counts in full, the ones about it for a little less: only to put them in order)
                  const sc = da || db || dc ? Math.max(1, mv >> 1) * (mv ? 1 : 0) : mv;
                  if (sc > most) most = sc;
                }
              }
            }
            if (!most) continue;
            const o = 4 * ((c * ly + b) * lx + a);
            let slot = 4;
            while (slot > 0 && much[o + slot - 1] < most) slot--;
            if (slot > 3) continue;
            for (let q2 = 3; q2 > slot; q2--) {
              who[o + q2] = who[o + q2 - 1];
              much[o + q2] = much[o + q2 - 1];
            }
            who[o + slot] = nth + 1;
            much[o + slot] = most;
          }
    });
    // Smoothed: the files have wisps a cell wide, and read at this spacing those come out as combs. The big shapes
    // are theirs; the fine edge is cut on the page
    {
      const tmp = new Uint8Array(out.length);
      const pass = (from: Uint8Array, to: Uint8Array, st: number, n: number) => {
        for (let o = 0; o < from.length; o++) {
          const i = ((o / st) | 0) % n;
          const a = i > 0 ? from[o - st] : from[o];
          const b = i < n - 1 ? from[o + st] : from[o];
          to[o] = a | b | from[o] ? (a + 2 * from[o] + b + 2) >> 2 : 0;
        }
      };
      pass(out, tmp, 1, nx);
      pass(tmp, out, nx, ny);
      pass(out, tmp, nx * ny, nz);
      out.set(tmp);
    }
    // kept off his way; and what density a stored value stands for
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        const row = (k * ny + j) * nx;
        for (let i = 0; i < nx; i++) {
          const q = out[row + i];
          if (!q) continue;
          const m = keepAt(grid.min[0] + (i + 0.5) * h, grid.min[1] + (j + 0.5) * h, grid.min[2] + (k + 0.5) * h);
          // (and thinned away toward the sides of the block, so that it has no edge)
          const u = grid.min[0] + (i + 0.5) * h;
          const w = grid.min[2] + (k + 0.5) * h;
          const side = sstep(0, 2.5, Math.min(u - grid.min[0], grid.min[0] + grid.size[0] - u)) * sstep(0, 2.5, Math.min(w - grid.min[2], grid.min[2] + grid.size[2] - w));
          const val = Math.round(q * m * side);
          out[row + i] = val;
          if (lut[val] > 0.08) filled++;
        }
      }
  }
  dens = out;
  // where the clouds may be at all, for the page: off his way, and thinned toward the sides of the block
  const mask = new Uint8Array(lx * ly * lz);
  for (let k = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++) {
        const u = grid.min[0] + (i + 0.5) * grid.light;
        const w = grid.min[2] + (k + 0.5) * grid.light;
        const side = sstep(0, 2.5, Math.min(u - grid.min[0], grid.min[0] + grid.size[0] - u)) * sstep(0, 2.5, Math.min(w - grid.min[2], grid.min[2] + grid.size[2] - w));
        mask[(k * ly + j) * lx + i] = Math.round(255 * keep[(k * ly + j) * lx + i] * side);
      }

  // the same, coarser: for the sun's shadow and for the light
  const [sx, sy, sz] = NS;
  densS = new Float32Array(sx * sy * sz);
  densL = new Uint8Array(lx * ly * lz);
  if (!job.lean) {
    for (let k = 0; k < sz; k++)
      for (let j = 0; j < sy; j++)
        for (let i = 0; i < sx; i++) {
          let a = 0;
          for (let c = 0; c < 8; c++) a += lut[out[((2 * k + (c >> 2)) * ny + 2 * j + ((c >> 1) & 1)) * nx + 2 * i + (c & 1)]];
          densS[(k * sy + j) * sx + i] = a / 8;
        }
    const skip = new Uint8Array(lx * ly * lz);
    for (let k = 0; k < lz; k++)
      for (let j = 0; j < ly; j++)
        for (let i = 0; i < lx; i++) {
          let a = 0;
          let most = 0;
          for (let c = 0; c < 8; c++) {
            const v = densS[((2 * k + (c >> 2)) * sy + 2 * j + ((c >> 1) & 1)) * sx + 2 * i + (c & 1)];
            a += v;
            if (v > most) most = v;
          }
          densL[(k * ly + j) * lx + i] = Math.round((a / 8) * 255);
          skip[(k * ly + j) * lx + i] = most > 0 ? 255 : 0;
        }
    // How far, in cells, from each cell to the nearest with cloud in it (counting diagonals as one): the march strides
    // that far, less one, through empty air in a single step. Two passes, each taking the least of the neighbours
    // already done, plus one
    wide = new Uint8Array(skip.length);
    {
      const far = 255;
      for (let o = 0; o < skip.length; o++) wide[o] = skip[o] ? 0 : far;
      const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= lx || j >= ly || k >= lz ? far : wide[(k * ly + j) * lx + i]);
      for (let dir = 0; dir < 2; dir++)
        for (let kk = 0; kk < lz; kk++)
          for (let jj = 0; jj < ly; jj++)
            for (let ii = 0; ii < lx; ii++) {
              const i = dir ? lx - 1 - ii : ii;
              const j = dir ? ly - 1 - jj : jj;
              const k = dir ? lz - 1 - kk : kk;
              const o = (k * ly + j) * lx + i;
              let m = wide[o];
              if (!m) continue;
              const sg = dir ? 1 : -1;
              // (the thirteen neighbours that come before this one in the order of the pass)
              for (let c = -1; c <= 1; c++) for (let bq = -1; bq <= 1; bq++) m = Math.min(m, at(i + bq, j + c, k + sg) + 1);
              for (let bq = -1; bq <= 1; bq++) m = Math.min(m, at(i + bq, j + sg, k) + 1);
              m = Math.min(m, at(i + sg, j, k) + 1);
              wide[o] = m;
            }
    }
  }

  stoneIn(job);
  if (job.lean) say(`stone, and where clouds may be: ${(performance.now() - t0).toFixed(0)} ms`);
  else say(`clouds: ${job.places.length} in ${nx} x ${ny} x ${nz}, ${((100 * filled) / out.length).toFixed(1)}% filled, ${(performance.now() - t0).toFixed(0)} ms`);
  {
    // the stone as the light's cells have it, for the page: which way out of it, and how much of the cell it fills
    const st = new Uint8Array(4 * lx * ly * lz);
    for (let o = 0; o < lx * ly * lz; o++) {
      st[4 * o] = Math.round(norm[3 * o] * 127 + 128);
      st[4 * o + 1] = Math.round(norm[3 * o + 1] * 127 + 128);
      st[4 * o + 2] = Math.round(norm[3 * o + 2] * 127 + 128);
      st[4 * o + 3] = Math.round(cov[o] * 255);
    }
    post({ type: "stone", tex: st }, [st.buffer]);
  }
  if (job.lean) return post({ type: "clouds", mask, places: job.places }, [mask.buffer]);
  const copy = out.slice();
  post({ type: "clouds", dens: copy, skip: wide, who, mask, places: job.places, dims: ND, skipDims: NL }, [copy.buffer, wide.buffer, who.buffer, mask.buffer]);
}

// Carrying something across a grid in one direction, a slice at a time along the direction's longest part: what
// arrives at a cell is what left the four cells upstream of it in the slice before.
function stencil(n: V3, h: number, d: V3) {
  const ad = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])];
  const a = ad[0] >= ad[1] && ad[0] >= ad[2] ? 0 : ad[1] >= ad[2] ? 1 : 2;
  const b = (a + 1) % 3;
  const c = (a + 2) % 3;
  const sb = -d[b] / ad[a];
  const sc = -d[c] / ad[a];
  const ib = Math.floor(sb);
  const ic = Math.floor(sc);
  const fb = sb - ib;
  const fc = sc - ic;
  const st = [1, n[0], n[0] * n[1]];
  return { a, b, c, fwd: d[a] > 0, ib, ic, w0: (1 - fb) * (1 - fc), w1: fb * (1 - fc), w2: (1 - fb) * fc, w3: fb * fc, ds: h / ad[a], sa: st[a], sb: st[b], sc: st[c], na: n[a], nb: n[b], nc: n[c] };
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const half = (v: number) => {
  f32[0] = v;
  const x = u32[0];
  const e = (x >>> 23) & 0xff;
  if (e < 113) return 0;
  if (e > 142) return 0x7bff;
  return ((e - 112) << 10) | ((x >>> 13) & 0x3ff);
};

let lightId = 0;
async function light(job: Light) {
  if (!dens) return;
  const t0 = performance.now();
  const kk = job.hold; // how strongly the clouds hold light: what is left of their thickness once scattering straight on is taken as none
  // ---- the sun's shadow: through the clouds (softly) and the stone ----
  const [sx, sy, sz] = NS;
  const nS = sx * sy * sz;
  const sg = toGrid(...job.sun);
  const sl = Math.hypot(...sg);
  const S = stencil(NS, grid.sun, [-sg[0] / sl, -sg[1] / sl, -sg[2] / sl]);
  const tau = new Float32Array(nS);
  const vis = new Float32Array(nS);
  for (let s = 0; s < S.na; s++) {
    const ia = S.fwd ? s : S.na - 1 - s;
    const up = ia - (S.fwd ? 1 : -1);
    const upOk = up >= 0 && up < S.na;
    for (let jc = 0; jc < S.nc; jc++)
      for (let jb = 0; jb < S.nb; jb++) {
        const o = ia * S.sa + jb * S.sb + jc * S.sc;
        let t = 0;
        let v = 1;
        const b0 = jb + S.ib;
        const c0 = jc + S.ic;
        if (upOk && b0 >= 0 && b0 + 1 < S.nb && c0 >= 0 && c0 + 1 < S.nc) {
          const q = up * S.sa + b0 * S.sb + c0 * S.sc;
          t = S.w0 * tau[q] + S.w1 * tau[q + S.sb] + S.w2 * tau[q + S.sc] + S.w3 * tau[q + S.sb + S.sc];
          v = S.w0 * vis[q] + S.w1 * vis[q + S.sb] + S.w2 * vis[q + S.sc] + S.w3 * vis[q + S.sb + S.sc];
        }
        tau[o] = t + densS[o] * S.ds;
        vis[o] = solidS[o] ? 0 : v;
      }
  }
  const sunTex = new Uint8Array(nS * 2);
  const direct = new Float32Array(nS); // what of the sun gets to a cell
  for (let o = 0; o < nS; o++) direct[o] = Math.exp(-kk * tau[o]) * vis[o];
  // For the picture: how much cloud the sun came through (not how much of it is left: the page chooses how hard that
  // shadow is), smoothed over the cells around, which on their own show as stripes down the sun's way
  {
    const tmp = new Float32Array(nS);
    const pass = (from: Float32Array, to: Float32Array, st: number, n: number, period: number) => {
      for (let o = 0; o < nS; o++) {
        const i = Math.floor(o / st) % n;
        void period;
        to[o] = 0.5 * from[o] + 0.25 * (i > 0 ? from[o - st] : from[o]) + 0.25 * (i < n - 1 ? from[o + st] : from[o]);
      }
    };
    pass(tau, tmp, 1, sx, 0);
    pass(tmp, tau, sx, sy, 0);
    pass(tau, tmp, sx * sy, sz, 0);
    for (let o = 0; o < nS; o++) {
      sunTex[2 * o] = Math.round(255 * Math.sqrt(Math.min(1, tmp[o] / 16)));
      sunTex[2 * o + 1] = Math.round(255 * vis[o]);
    }
  }
  post({ type: "sun", id: job.id, tex: sunTex, dims: NS }, [sunTex.buffer]);
  // Stone that repeats across the picture and moves along it: its shadow through the air by itself, repeating as it
  // does, for the page to read wherever the stone has got to. A layer at a time down from the top, each cell taking
  // what the four cells up the sun's way had
  if (wraps && sg[1] > 0.2 * sl) {
    const sh = new Float32Array(nS).fill(1);
    const dx = sg[0] / sg[1];
    const dz = sg[2] / sg[1];
    for (let j = sy - 2; j >= 0; j--)
      for (let k = 0; k < sz; k++) {
        const z = k + dz;
        const k0 = Math.floor(z);
        const fz = z - k0;
        for (let i = 0; i < sx; i++) {
          const o = (k * sy + j) * sx + i;
          if (solidS[o]) {
            sh[o] = 0;
            continue;
          }
          const x = i + dx;
          const i0 = Math.floor(x);
          const fx = x - i0;
          let v = 0;
          for (let e = 0; e < 4; e++) {
            const kk = k0 + (e >> 1);
            const wt = (e & 1 ? fx : 1 - fx) * (e & 2 ? fz : 1 - fz);
            v += wt * (kk < 0 || kk >= sz ? 1 : sh[(kk * sy + j + 1) * sx + ((((i0 + (e & 1)) % sx) + sx) % sx)]);
          }
          sh[o] = v;
        }
      }
    const tex = new Uint8Array(nS);
    for (let o = 0; o < nS; o++) tex[o] = Math.round(255 * sh[o]);
    post({ type: "shadow", id: job.id, tex }, [tex.buffer]);
  }
  // (a page that solves the light itself wanted the stone's shadow, and has it)
  if (job.lean) return post({ type: "light", id: job.id, round: job.rounds, of: job.rounds });

  // ---- the scattered light ----
  const [lx, ly, lz] = NL;
  const n = lx * ly * lz;
  const solid = new Uint8Array(n);
  const dirL = new Float32Array(n);
  for (let k = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++) {
        let a = 0;
        let m = 0;
        for (let c = 0; c < 8; c++) {
          const q = ((2 * k + (c >> 2)) * sy + 2 * j + ((c >> 1) & 1)) * sx + 2 * i + (c & 1);
          if (!solidS[q]) {
            a += direct[q];
            m++;
          }
        }
        const o = (k * ly + j) * lx + i;
        dirL[o] = m ? a / m : 0;
        solid[o] = cov[o] >= 0.5 ? 1 : 0;
      }
  // the sun on the stone's faces, to be thrown back
  const eDir = new Float32Array(n);
  for (let k = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++) {
        const o = (k * ly + j) * lx + i;
        if (!solid[o]) continue;
        const nxn = norm[3 * o];
        const nyn = norm[3 * o + 1];
        const nzn = norm[3 * o + 2];
        if (nxn === 0 && nyn === 0 && nzn === 0) continue;
        const cs = (nxn * sg[0] + nyn * sg[1] + nzn * sg[2]) / sl;
        if (cs <= 0) continue;
        const a = Math.min(lx - 1, Math.max(0, Math.round(i + nxn * 1.2)));
        const b = Math.min(ly - 1, Math.max(0, Math.round(j + nyn * 1.2)));
        const c = Math.min(lz - 1, Math.max(0, Math.round(k + nzn * 1.2)));
        eDir[o] = cs * dirL[(c * ly + b) * lx + a];
      }
  const PI4 = 4 * Math.PI;
  const srcS = new Float32Array(n); // what a cell sends out, each way: of the sun's light, of the sky's
  const srcK = new Float32Array(n);
  for (let o = 0; o < n; o++) srcS[o] = solid[o] ? (job.rho / Math.PI) * eDir[o] : dirL[o] / PI4;
  const Ls = new Float32Array(n);
  const Lk = new Float32Array(n);
  const accS = new Float32Array(n);
  const accK = new Float32Array(n);
  const sumS = new Float32Array(n);
  const sumK = new Float32Array(n);
  const Ttab = new Float32Array(256);
  const skyIn = 1 / (2 * Math.PI);
  const tex = () => {
    const out = new Uint16Array(n * 2);
    return out;
  };
  let kept = 0;
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let it = 0; it < job.rounds; it++) {
    if (job.id !== lightId) return;
    accS.fill(0);
    accK.fill(0);
    // the directions: spread evenly, and turned differently each round so that none is favoured
    const ph = rnd() * 6.283;
    const tilt = rnd();
    for (let di = 0; di < job.dirs; di++) {
      const y = 1 - (2 * ((di + tilt) % job.dirs) + 1) / job.dirs;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const an = di * 2.399963 + ph;
      const d: V3 = [r * Math.cos(an), y, r * Math.sin(an)];
      const D = stencil(NL, grid.light, d);
      for (let q = 0; q < 256; q++) Ttab[q] = Math.exp((-kk * q * D.ds) / 255);
      const inK = d[1] < 0 ? skyIn : skyIn * job.under;
      for (let s = 0; s < D.na; s++) {
        const ia = D.fwd ? s : D.na - 1 - s;
        const up = ia - (D.fwd ? 1 : -1);
        const upOk = up >= 0 && up < D.na;
        for (let jc = 0; jc < D.nc; jc++) {
          const c0 = jc + D.ic;
          const cOk = upOk && c0 >= 0 && c0 + 1 < D.nc;
          for (let jb = 0; jb < D.nb; jb++) {
            const o = ia * D.sa + jb * D.sb + jc * D.sc;
            let us = 0;
            let uk = inK;
            const b0 = jb + D.ib;
            if (cOk && b0 >= 0 && b0 + 1 < D.nb) {
              const q = up * D.sa + b0 * D.sb + c0 * D.sc;
              us = D.w0 * Ls[q] + D.w1 * Ls[q + D.sb] + D.w2 * Ls[q + D.sc] + D.w3 * Ls[q + D.sb + D.sc];
              uk = D.w0 * Lk[q] + D.w1 * Lk[q + D.sb] + D.w2 * Lk[q + D.sc] + D.w3 * Lk[q + D.sb + D.sc];
            }
            if (solid[o]) {
              // stone: takes what comes at its face, sends its own out from it
              const dn = d[0] * norm[3 * o] + d[1] * norm[3 * o + 1] + d[2] * norm[3 * o + 2];
              if (dn < 0) {
                accS[o] -= us * dn;
                accK[o] -= uk * dn;
                Ls[o] = 0;
                Lk[o] = 0;
              } else if (dn > 0) {
                Ls[o] = srcS[o];
                Lk[o] = srcK[o];
              } else {
                Ls[o] = 0;
                Lk[o] = 0;
              }
            } else {
              const T = Ttab[densL[o]];
              const a = (us - srcS[o]) * T + srcS[o];
              const b = (uk - srcK[o]) * T + srcK[o];
              Ls[o] = a;
              Lk[o] = b;
              accS[o] += a;
              accK[o] += b;
            }
          }
        }
      }
    }
    // what each cell sends out next round; and the light there, kept as the mean of the later rounds
    const w = PI4 / job.dirs;
    const from = Math.floor(job.rounds * 0.6);
    if (it === from) {
      sumS.fill(0);
      sumK.fill(0);
      kept = 0;
    }
    kept++;
    for (let o = 0; o < n; o++) {
      if (solid[o]) {
        srcS[o] = (job.rho / Math.PI) * (eDir[o] + accS[o] * w);
        srcK[o] = (job.rho / Math.PI) * accK[o] * w;
      } else {
        const ms = accS[o] / job.dirs;
        const mk = accK[o] / job.dirs;
        srcS[o] = 0.997 * (dirL[o] / PI4 + ms);
        srcK[o] = 0.997 * mk;
        if (it < from) {
          sumS[o] = ms * PI4;
          sumK[o] = mk * PI4;
        } else {
          sumS[o] += ms * PI4;
          sumK[o] += mk * PI4;
        }
      }
    }
    if (it % 6 === 5 || it === job.rounds - 1 || it === 1) {
      const div = it < from ? 1 : kept;
      const out = tex();
      for (let k = 0; k < lz; k++)
        for (let j = 0; j < ly; j++)
          for (let i = 0; i < lx; i++) {
            const o = (k * ly + j) * lx + i;
            let a = sumS[o] / div;
            let b = sumK[o] / div;
            if (solid[o]) {
              // (in stone: what the air beside it has, so that reading near a face is not darkened)
              a = 0;
              b = 0;
              let m = 0;
              for (let c = 0; c < 6; c++) {
                const ii = i + (c === 0 ? 1 : c === 1 ? -1 : 0);
                const jj = j + (c === 2 ? 1 : c === 3 ? -1 : 0);
                const kq = k + (c === 4 ? 1 : c === 5 ? -1 : 0);
                if (ii < 0 || jj < 0 || kq < 0 || ii >= lx || jj >= ly || kq >= lz) continue;
                const q = (kq * ly + jj) * lx + ii;
                if (solid[q]) continue;
                a += sumS[q] / div;
                b += sumK[q] / div;
                m++;
              }
              if (m) {
                a /= m;
                b /= m;
              }
            }
            out[2 * o] = half(a);
            out[2 * o + 1] = half(b);
          }
      post({ type: "light", id: job.id, tex: out, dims: NL, round: it + 1, of: job.rounds }, [out.buffer]);
      // (a breath, so that a newer job can stop this one)
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  {
    // (how much light the clouds hold, for judging the settings)
    let m = 0,
      fs = 0,
      fk = 0,
      top = 0,
      dd = 0,
      f0 = 0;
    for (let o = 0; o < n; o++) {
      if (solid[o] || densL[o] < 128) continue;
      m++;
      fs += sumS[o] / kept;
      fk += sumK[o] / kept;
      f0 += dirL[o];
      dd += densL[o] / 255;
      top = Math.max(top, sumS[o] / kept);
    }
    say(`in cloud (${m} cells, density ${(dd / m).toFixed(2)}): sun direct ${(f0 / m).toFixed(2)}, scattered ${(fs / m).toFixed(2)} (most ${top.toFixed(2)}), sky ${(fk / m).toFixed(2)}`);
  }
  say(`light: ${job.rounds} rounds of ${job.dirs} directions in ${lx} x ${ly} x ${lz}, ${(performance.now() - t0).toFixed(0)} ms`);
}

// ---- The wind around the stone, as a map: for each cell of the light's grid, how far from itself to read the
// clouds, so that clouds drifting straight through the block are seen going round what stands in it.
//
// A steady wind u that goes round the stone (the flow with no spin and no squeeze that is the plain wind far off and
// slides along every face: one potential, relaxed on the grid, for each of the two level ways the wind can blow, and
// any wind is a mix of the two). The air at x now was upwind in the plain wind a while ago, so what is at x is the
// plain drifting cloud field read at D(x) = x + the sum, back along the way the air came, of (plain wind - u). That
// sum is the map; it does not change with time, so the lap repeats as it did. Air that crawls past a face is very
// late (the sum grows without end at the face the wind meets head on), so it is held within `far`.
// (stone, wrap: asked of a worker that has not been told of the stone, one kept for the wind alone so that it is
// worked out alongside the rest)
export type Flow = { type: "flow"; turn: number; far: number; late: number; pull: number; stone?: Compose["stone"]; wrap?: boolean };
const halfS = (v: number) => (v < 0 ? 0x8000 | half(-v) : half(v));
let psi: [Float32Array, Float32Array] | null = null;
function flow(job: Flow) {
  if (!cov && job.stone) stoneIn(job);
  if (!cov) return;
  const t0 = performance.now();
  const [lx, ly, lz] = NL;
  const sxy = lx * ly;
  const n = sxy * lz;
  const solid = new Uint8Array(n);
  for (let o = 0; o < n; o++) solid[o] = cov[o] >= 0.5 ? 1 : 0;
  // (stone that repeats across the picture: the block's two sides that way are each other's neighbours)
  const east = (o: number, i: number) => (i + 1 < lx ? o + 1 : o + 1 - lx);
  const west = (o: number, i: number) => (i > 0 ? o - 1 : o - 1 + lx);
  const step6 = (o: number, i: number, d: number) => (d === 1 ? east(o, i) : d === -1 ? west(o, i) : o + d);
  const iLo = wraps ? 0 : 1;
  const iHi = wraps ? lx : lx - 1;
  if (!psi) {
    const solve = (vx: number, vz: number) => {
      const p = new Float32Array(n);
      const cnt = new Uint8Array(n);
      const rhs = new Float32Array(n);
      const open = new Uint8Array(n);
      for (let k = 0, o = 0; k < lz; k++)
        for (let j = 0; j < ly; j++)
          for (let i = 0; i < lx; i++, o++) {
            if (solid[o]) continue;
            let c = 0;
            let b = 0;
            let m = 0;
            // (a side open to air, in the block or past its edge where the wind is the plain one, lets air through)
            const nb = (inside: boolean, q: number, bit: number, ve: number) => {
              if (inside && solid[q]) return;
              c++;
              b += ve;
              if (inside) m |= bit;
            };
            nb(wraps || i + 1 < lx, east(o, i), 1, vx);
            nb(wraps || i > 0, west(o, i), 2, -vx);
            nb(j + 1 < ly, o + lx, 4, 0);
            if (j > 0) nb(true, o - lx, 8, 0); // (the block's floor is shut: the wind does not dive out under it)
            nb(k + 1 < lz, o + sxy, 16, vz);
            nb(k > 0, o - sxy, 32, -vz);
            cnt[o] = c;
            rhs[o] = b;
            open[o] = m;
          }
      for (let it = 0; it < 140; it++) {
        const back = it & 1;
        for (let a = 0; a < n; a++) {
          const o = back ? n - 1 - a : a;
          const c = cnt[o];
          if (!c) continue;
          const m = open[o];
          let q = rhs[o];
          if (m & 3) {
            const i = o % lx;
            if (m & 1) q += p[east(o, i)];
            if (m & 2) q += p[west(o, i)];
          }
          if (m & 4) q += p[o + lx];
          if (m & 8) q += p[o - lx];
          if (m & 16) q += p[o + sxy];
          if (m & 32) q += p[o - sxy];
          p[o] += 1.88 * (q / c - p[o]);
        }
      }
      return p;
    };
    psi = [solve(1, 0), solve(0, 1)];
    say(`wind: two potentials round the stone in ${(performance.now() - t0).toFixed(0)} ms`);
  }
  const t1 = performance.now();
  const vx = Math.cos(job.turn);
  const vz = Math.sin(job.turn);
  const [pu, pw] = psi;
  const P = (o: number) => vx * pu[o] + vz * pw[o];
  const u = new Float32Array(3 * n);
  const order = new Uint32Array(n);
  const key = new Float32Array(n);
  let fluid = 0;
  for (let k = 0, o = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++, o++) {
        if (solid[o]) continue;
        const me = P(o);
        // (through each side: nothing into stone, the plain wind and the potential's slope into air)
        const side = (inside: boolean, q: number, v: number, sg: number) => (inside ? (solid[q] ? 0 : v + sg * (P(q) - me)) : v - sg * me);
        u[3 * o] = 0.5 * (side(wraps || i + 1 < lx, east(o, i), vx, 1) + side(wraps || i > 0, west(o, i), vx, -1));
        u[3 * o + 1] = 0.5 * (side(j + 1 < ly, o + lx, 0, 1) + (j > 0 ? side(true, o - lx, 0, -1) : 0));
        u[3 * o + 2] = 0.5 * (side(k + 1 < lz, o + sxy, vz, 1) + side(k > 0, o - sxy, vz, -1));
        key[o] = vx * i + vz * k;
        order[fluid++] = o;
      }
  const list = order.subarray(0, fluid).sort((a, b) => key[a] - key[b]); // (upwind first: each cell reads cells already done)
  const w = new Float32Array(3 * n);
  const got = [0, 0, 0];
  const read = (x: number, y: number, z: number) => {
    const i0 = Math.floor(x);
    const j0 = Math.floor(y);
    const k0 = Math.floor(z);
    const fx = x - i0;
    const fy = y - j0;
    const fz = z - k0;
    let a = 0;
    let b = 0;
    let c = 0;
    let m = 0;
    for (let e = 0; e < 8; e++) {
      let i = i0 + (e & 1);
      if (wraps) i = (i + lx) % lx;
      const j = j0 + ((e >> 1) & 1);
      const k = k0 + (e >> 2);
      const wt = (e & 1 ? fx : 1 - fx) * (e & 2 ? fy : 1 - fy) * (e & 4 ? fz : 1 - fz);
      // (past the block's edge the wind is plain, nothing to add; stone has no say)
      if (i < 0 || j < 0 || k < 0 || i >= lx || j >= ly || k >= lz) {
        m += wt;
        continue;
      }
      const q = (k * ly + j) * lx + i;
      if (solid[q]) continue;
      m += wt;
      a += wt * w[3 * q];
      b += wt * w[3 * q + 1];
      c += wt * w[3 * q + 2];
    }
    if (m > 1e-4) ((got[0] = a / m), (got[1] = b / m), (got[2] = c / m));
    else got[0] = got[1] = got[2] = 0;
  };
  // (round and round, where the stone repeats: what a cloud was put aside by is forgotten over some 16 m, so that going
  // round comes to rest and the map repeats as the stone does)
  const keeps = wraps ? 0.97 : 1;
  for (let sweep = 0; sweep < (wraps ? 5 : 3); sweep++)
    for (let a = 0; a < fluid; a++) {
      const o = list[a];
      const i = o % lx;
      const j = Math.floor(o / lx) % ly;
      const k = Math.floor(o / sxy);
      const ux = u[3 * o];
      const uy = u[3 * o + 1];
      const uz = u[3 * o + 2];
      const tau = 1 / Math.max(Math.hypot(ux, uy, uz), 0.3); // (a cell back along the wind there; less where it crawls)
      read(i - ux * tau, j - uy * tau, k - uz * tau);
      w[3 * o] = keeps * (got[0] + (vx - ux) * tau);
      w[3 * o + 1] = keeps * (got[1] - uy * tau);
      w[3 * o + 2] = keeps * (got[2] + (vz - uz) * tau);
    }
  // held within bounds (in cells here): how far aside within `far`, how late within `late`. The lateness is what smears
  // a cloud into streaks along a face, the going aside is what takes it round, so the first is held much tighter
  const W = job.far / grid.light;
  const L = job.late / grid.light;
  let most = 0;
  let sum = 0;
  for (let a = 0; a < fluid; a++) {
    const o = list[a];
    const along = w[3 * o] * vx + w[3 * o + 2] * vz;
    const sx = w[3 * o] - along * vx;
    const sy = w[3 * o + 1];
    const sz = w[3 * o + 2] - along * vz;
    const f = 1 / Math.sqrt(1 + (sx * sx + sy * sy + sz * sz) / (W * W));
    const al = along / Math.sqrt(1 + (along * along) / (L * L));
    w[3 * o] = sx * f + al * vx;
    w[3 * o + 1] = sy * f;
    w[3 * o + 2] = sz * f + al * vz;
    const l = Math.hypot(w[3 * o], w[3 * o + 1], w[3 * o + 2]);
    most = Math.max(most, l);
    sum += l;
  }
  // and its slope held: where the reading place changes faster from cell to cell than `pull` (cells a cell), a cloud is
  // drawn out that many times thinner along the stone, into streaks; there the map is smoothed until it does not
  {
    const nb6 = [1, -1, lx, -lx, sxy, -sxy];
    // (a cell is looked at again only if it, or one beside it, changed in the pass before: nothing else can have
    // become steep. Looking at all of them every pass, 240 times, was most of three seconds)
    const inner = new Uint8Array(n);
    for (let k = 1; k < lz - 1; k++) for (let j = 1; j < ly - 1; j++) for (let i = iLo; i < iHi; i++) if (!solid[(k * ly + j) * lx + i]) inner[(k * ly + j) * lx + i] = 1;
    let todo = new Uint32Array(n);
    let then = new Uint32Array(n);
    let count = 0;
    for (let o = 0; o < n; o++) if (inner[o]) todo[count++] = o;
    const stamp = new Int32Array(n).fill(-1);
    const at = new Uint32Array(n);
    const to = new Float32Array(3 * n);
    let steep = 0;
    for (let pass = 0; pass < 240; pass++) {
      steep = 0;
      for (let t = 0; t < count; t++) {
        const o = todo[t];
        const i = o % lx;
        let worst = 0;
        let m = 0;
        let a = 0;
        let b = 0;
        let c = 0;
        for (let e = 0; e < 6; e++) {
          const q = step6(o, i, nb6[e]);
          if (solid[q]) continue;
          const dx = w[3 * q] - w[3 * o];
          const dy = w[3 * q + 1] - w[3 * o + 1];
          const dz = w[3 * q + 2] - w[3 * o + 2];
          worst = Math.max(worst, dx * dx + dy * dy + dz * dz);
          m++;
          a += w[3 * q];
          b += w[3 * q + 1];
          c += w[3 * q + 2];
        }
        if (!m || (pass > 1 && worst <= job.pull * job.pull)) continue; // (the first two passes smooth it all)
        at[steep] = o;
        to[3 * steep] = 0.3 * w[3 * o] + (0.7 * a) / m;
        to[3 * steep + 1] = 0.3 * w[3 * o + 1] + (0.7 * b) / m;
        to[3 * steep + 2] = 0.3 * w[3 * o + 2] + (0.7 * c) / m;
        steep++;
      }
      if (!steep) break;
      let next = 0;
      for (let t = 0; t < steep; t++) {
        const o = at[t];
        w[3 * o] = to[3 * t];
        w[3 * o + 1] = to[3 * t + 1];
        w[3 * o + 2] = to[3 * t + 2];
        const i = o % lx;
        for (let e = -1; e < 6; e++) {
          const q = e < 0 ? o : step6(o, i, nb6[e]);
          if (!inner[q] || stamp[q] === pass) continue;
          stamp[q] = pass;
          then[next++] = q;
        }
      }
      [todo, then] = [then, todo];
      count = next;
    }
    say(`wind: ${steep} cells still steeper than ${job.pull}`);
  }
  // into the stone a little way, so that reading between cells at a face finds the air's own answer; then smoothed
  const has = new Uint8Array(n);
  for (let o = 0; o < n; o++) has[o] = solid[o] ? 0 : 1;
  const nbs = [1, -1, lx, -lx, sxy, -sxy];
  for (let pass = 0; pass < 3; pass++) {
    const next: number[] = [];
    for (let k = 1, o = 0; k < lz - 1; k++)
      for (let j = 1; j < ly - 1; j++)
        for (let i = iLo; i < iHi; i++) {
          o = (k * ly + j) * lx + i;
          if (has[o]) continue;
          let m = 0;
          let a = 0;
          let b = 0;
          let c = 0;
          for (const d of nbs) {
            const q = step6(o, i, d);
            if (has[q] === 1) {
              m++;
              a += w[3 * q];
              b += w[3 * q + 1];
              c += w[3 * q + 2];
            }
          }
          if (!m) continue;
          w[3 * o] = a / m;
          w[3 * o + 1] = b / m;
          w[3 * o + 2] = c / m;
          next.push(o);
        }
    for (const o of next) has[o] = 1;
  }
  const fin = new Float32Array(3 * n);
  const inner = (i: number, j: number, k: number) => (wraps || (i > 0 && i < lx - 1)) && j > 0 && j < ly - 1 && k > 0 && k < lz - 1;
  for (let k = 0, o = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++, o++)
        for (let c = 0; c < 3; c++) {
          let a = 2 * w[3 * o + c];
          let m = 2;
          if (inner(i, j, k))
            for (const d of nbs) {
              const q = step6(o, i, d);
              if (has[q]) {
                a += w[3 * q + c];
                m++;
              }
            }
          fin[3 * o + c] = a / m;
        }
  // with it, how much the reading place differs across a cell (m, from its middle to a corner): what lists the
  // clouds reaching a cell reads them at its middle only, and has to allow for the rest of it
  const out = new Uint16Array(4 * n);
  for (let k = 0, o = 0; k < lz; k++)
    for (let j = 0; j < ly; j++)
      for (let i = 0; i < lx; i++, o++) {
        let spread = 0;
        if (inner(i, j, k))
          for (let ax = 0; ax < 3; ax++) {
            let far = 0;
            for (const d of [nbs[2 * ax], nbs[2 * ax + 1]]) {
              const q = step6(o, i, d);
              far = Math.max(far, Math.hypot(fin[3 * q] - fin[3 * o], fin[3 * q + 1] - fin[3 * o + 1], fin[3 * q + 2] - fin[3 * o + 2]));
            }
            spread += 0.5 * far;
          }
        for (let c = 0; c < 3; c++) out[4 * o + c] = halfS(fin[3 * o + c] * grid.light);
        out[4 * o + 3] = half(spread * grid.light);
      }
  post({ type: "flow", tex: out }, [out.buffer]);
  say(`wind: read up to ${(most * grid.light).toFixed(2)} m aside (mean ${((sum / fluid) * grid.light).toFixed(2)} m), ${(performance.now() - t1).toFixed(0)} ms`);
}

let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<Compose | Light | Flow>) => {
  const job = e.data;
  if (job.type === "light") lightId = job.id;
  chain = chain.then(() => (job.type === "compose" ? compose(job) : job.type === "flow" ? flow(job) : light(job))).catch((err) => say(`failed: ${err?.message ?? err}`));
};
