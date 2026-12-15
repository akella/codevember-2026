// A skin as loose triangles, kept by cell, to find the nearest point of it: what the threads are wound on.
export class Soup {
  P: Float32Array; // vertices
  I: Uint32Array; // triangles
  N: Float32Array; // the vertices' normals (their faces', by area)
  area: Float32Array; // running sum of the triangles' areas
  cell: number;
  cells = new Map<number, number[]>();
  // what the last snap found: the triangle and where in it
  tri = -1;
  u = 0;
  v = 0;
  w = 0;

  constructor(P: Float32Array, I: Uint32Array, cell = 0.03) {
    this.P = P;
    this.I = I;
    this.cell = cell;
    this.N = new Float32Array(P.length);
    this.area = new Float32Array(I.length / 3);
    const N = this.N;
    let sum = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3,
        b = I[t + 1] * 3,
        c = I[t + 2] * 3;
      const i0 = Math.floor(Math.min(P[a], P[b], P[c]) / cell),
        i1 = Math.floor(Math.max(P[a], P[b], P[c]) / cell),
        j0 = Math.floor(Math.min(P[a + 1], P[b + 1], P[c + 1]) / cell),
        j1 = Math.floor(Math.max(P[a + 1], P[b + 1], P[c + 1]) / cell),
        k0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / cell),
        k1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / cell);
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const key = (i + 512) | ((j + 512) << 10) | ((k + 512) << 20);
            let l = this.cells.get(key);
            if (!l) this.cells.set(key, (l = []));
            l.push(t);
          }
      const ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      for (const q of [a, b, c]) {
        N[q] += nx;
        N[q + 1] += ny;
        N[q + 2] += nz;
      }
      sum += Math.hypot(nx, ny, nz) / 2;
      this.area[t / 3] = sum;
    }
    for (let v = 0; v < N.length; v += 3) {
      const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
      N[v] /= l;
      N[v + 1] /= l;
      N[v + 2] /= l;
    }
  }

  // a point of the skin, any of it as likely as any other (r: three numbers in 0..1)
  sample(r0: number, r1: number, r2: number, p: number[], n: number[]) {
    const A = this.area;
    const want = r0 * A[A.length - 1];
    let lo = 0,
      hi = A.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (A[mid] < want) lo = mid + 1;
      else hi = mid;
    }
    let u = r1,
      v = r2;
    if (u + v > 1) ((u = 1 - u), (v = 1 - v));
    this.tri = lo * 3;
    this.u = 1 - u - v;
    this.v = u;
    this.w = v;
    this.read(p, n);
  }

  // p and n from the triangle and place last found
  read(p: number[], n: number[]) {
    const P = this.P,
      N = this.N,
      I = this.I;
    const a = I[this.tri] * 3,
      b = I[this.tri + 1] * 3,
      c = I[this.tri + 2] * 3;
    for (let q = 0; q < 3; q++) {
      p[q] = P[a + q] * this.u + P[b + q] * this.v + P[c + q] * this.w;
      n[q] = N[a + q] * this.u + N[b + q] * this.v + N[c + q] * this.w;
    }
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= l;
    n[1] /= l;
    n[2] /= l;
  }

  // p moved to the nearest point of the skin (in place), its normal there into n; how far it was moved (-1: none
  // within three cells, p left alone). With `facing`, only triangles whose own normal is not against it
  snap(p: number[], n: number[], facing?: number[]) {
    const T = this.cells,
      P = this.P,
      I = this.I,
      TC = this.cell;
    const ci = Math.floor(p[0] / TC),
      cj = Math.floor(p[1] / TC),
      ck = Math.floor(p[2] / TC);
    let bd = 1e9,
      bt = -1,
      bu = 0,
      bv = 0,
      bw = 0;
    for (let R = 1; R <= 3; R++) {
      for (let k = ck - R; k <= ck + R; k++)
        for (let j = cj - R; j <= cj + R; j++)
          for (let i = ci - R; i <= ci + R; i++) {
            if (R > 1 && Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) < R) continue;
            const l = T.get((i + 512) | ((j + 512) << 10) | ((k + 512) << 20));
            if (!l) continue;
            for (const t of l) {
              const a = I[t] * 3,
                b = I[t + 1] * 3,
                c = I[t + 2] * 3;
              const abx = P[b] - P[a],
                aby = P[b + 1] - P[a + 1],
                abz = P[b + 2] - P[a + 2],
                acx = P[c] - P[a],
                acy = P[c + 1] - P[a + 1],
                acz = P[c + 2] - P[a + 2];
              if (facing) {
                const nx = aby * acz - abz * acy,
                  ny = abz * acx - abx * acz,
                  nz = abx * acy - aby * acx;
                if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) continue;
              }
              let x = p[0] - P[a],
                y = p[1] - P[a + 1],
                z = p[2] - P[a + 2];
              const d1 = abx * x + aby * y + abz * z,
                d2 = acx * x + acy * y + acz * z;
              let u = 1,
                v = 0,
                w = 0;
              if (!(d1 <= 0 && d2 <= 0)) {
                x = p[0] - P[b];
                y = p[1] - P[b + 1];
                z = p[2] - P[b + 2];
                const d3 = abx * x + aby * y + abz * z,
                  d4 = acx * x + acy * y + acz * z;
                if (d3 >= 0 && d4 <= d3) ((u = 0), (v = 1));
                else {
                  const vc = d1 * d4 - d3 * d2;
                  if (vc <= 0 && d1 >= 0 && d3 <= 0) ((v = d1 / (d1 - d3)), (u = 1 - v));
                  else {
                    x = p[0] - P[c];
                    y = p[1] - P[c + 1];
                    z = p[2] - P[c + 2];
                    const d5 = abx * x + aby * y + abz * z,
                      d6 = acx * x + acy * y + acz * z;
                    if (d6 >= 0 && d5 <= d6) ((u = 0), (w = 1));
                    else {
                      const vb = d5 * d2 - d1 * d6;
                      if (vb <= 0 && d2 >= 0 && d6 <= 0) ((w = d2 / (d2 - d6)), (u = 1 - w));
                      else {
                        const va = d3 * d6 - d5 * d4;
                        if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) ((w = (d4 - d3) / (d4 - d3 + (d5 - d6))), (v = 1 - w), (u = 0));
                        else {
                          const den = 1 / (va + vb + vc);
                          v = vb * den;
                          w = vc * den;
                          u = 1 - v - w;
                        }
                      }
                    }
                  }
                }
              }
              const qx = P[a] * u + P[b] * v + P[c] * w - p[0],
                qy = P[a + 1] * u + P[b + 1] * v + P[c + 1] * w - p[1],
                qz = P[a + 2] * u + P[b + 2] * v + P[c + 2] * w - p[2];
              const d = qx * qx + qy * qy + qz * qz;
              if (d < bd) ((bd = d), (bt = t), (bu = u), (bv = v), (bw = w));
            }
          }
      if (bt >= 0 && Math.sqrt(bd) <= R * TC) break;
    }
    if (bt < 0) return -1;
    this.tri = bt;
    this.u = bu;
    this.v = bv;
    this.w = bw;
    this.read(p, n);
    return Math.sqrt(bd);
  }
}
