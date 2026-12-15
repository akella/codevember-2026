// The thin parts drawn as tapering tubes, all in one geometry rebuilt on the CPU each frame: each chain from its
// start node on (the thick part before it belongs to the fused skin, skin.ts). Between nodes the line is a
// Catmull-Rom curve (SUB rings a segment); the rings are carried along the whole chain by parallel transport, and
// the frames at the nodes are kept so the skin's cones use the same ones. The `mat` attribute is where on the
// creature's skin a vertex is (arc length, and the ring at its radius), the same coordinate the skin uses.
import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from "three";
import type { Chain } from "./creature.ts";

const SUB = 2;
const R = 14;
const OVERLAP = 3; // nodes of tube hidden inside the skin, thinner there

export class Tubes {
  geometry = new BufferGeometry();
  chains: Chain[];
  starts: number[];
  pos: Float32Array;
  nor: Float32Array;
  rings: number[] = [];
  frames = new Map<Chain, Float32Array>(); // normal at each node
  eat: ((x: number, y: number, z: number) => number) | null = null; // depth eaten at a world point (melting)
  eaten = new Float32Array(64);
  constructor(chains: Chain[], starts: Map<Chain, number>) {
    this.chains = chains;
    this.starts = chains.map((c) => (starts.has(c) ? Math.max(0, starts.get(c)! - OVERLAP) : 0));
    let verts = 0,
      tris = 0;
    chains.forEach((c, ci) => {
      const m = (c.n - 1 - this.starts[ci]) * SUB + 1;
      this.rings.push(m);
      verts += m * (R + 1);
      tris += (m - 1) * R * 2;
      this.frames.set(c, new Float32Array(c.n * 3));
    });
    this.pos = new Float32Array(verts * 3);
    this.nor = new Float32Array(verts * 3);
    const mat = new Float32Array(verts * 4);
    const index = new Uint32Array(tris * 3);
    let v = 0,
      t = 0;
    chains.forEach((c, ci) => {
      const m = this.rings[ci];
      const k0 = this.starts[ci] * SUB;
      for (let k = 0; k < m; k++) {
        const f = (k0 + k) / SUB;
        const i = Math.min(c.n - 2, Math.floor(f));
        const u = f - i;
        const arc = c.arc[i] + (c.arc[i + 1] - c.arc[i]) * u;
        const r = this.radius(c, ci, k0 + k);
        for (let j = 0; j <= R; j++) {
          const th = (j / R) * Math.PI * 2;
          const q = (v + k * (R + 1) + j) * 4;
          mat[q] = arc * 0.45;
          mat[q + 1] = Math.cos(th) * r;
          mat[q + 2] = Math.sin(th) * r;
          mat[q + 3] = r;
        }
      }
      for (let k = 0; k < m - 1; k++)
        for (let j = 0; j < R; j++) {
          const a = v + k * (R + 1) + j,
            b = a + R + 1;
          index[t++] = a;
          index[t++] = a + 1;
          index[t++] = b;
          index[t++] = a + 1;
          index[t++] = b + 1;
          index[t++] = b;
        }
      v += m * (R + 1);
    });
    const pa = new BufferAttribute(this.pos, 3);
    const na = new BufferAttribute(this.nor, 3);
    pa.setUsage(DynamicDrawUsage);
    na.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("position", pa);
    this.geometry.setAttribute("normal", na);
    this.geometry.setAttribute("mat", new BufferAttribute(mat, 4));
    this.geometry.setIndex(new BufferAttribute(index, 1));
  }

  // ring radius: the chain's, eased thinner where it is still inside the skin
  radius(c: Chain, ci: number, ring: number) {
    const f = ring / SUB;
    const i = Math.min(c.n - 2, Math.floor(f));
    const u = f - i;
    let r = c.rad[i] + (c.rad[i + 1] - c.rad[i]) * u;
    if (this.eat) r = Math.max(0, r - (this.eaten[i] + (this.eaten[i + 1] - this.eaten[i]) * u));
    const s = this.starts[ci];
    if (!s) return r;
    // it comes out of the skin and ends a little outside it, swallowing the skin's round end: the two cross
    // once along a line and never lie on one surface
    const into = Math.min(1, (f - s) / OVERLAP);
    return r * Math.min(1.015, 0.88 + 0.18 * into);
  }

  normalAt(c: Chain, i: number, out: number[]) {
    const f = this.frames.get(c)!;
    out[0] = f[i * 3];
    out[1] = f[i * 3 + 1];
    out[2] = f[i * 3 + 2];
  }

  update() {
    const P = this.pos,
      Nn = this.nor;
    let v = 0;
    const pt = new Float64Array(3),
      tg = new Float64Array(3);
    let nx = 0,
      ny = 0,
      nz = 0;
    this.chains.forEach((c, ci) => {
      const m = this.rings[ci];
      const k0 = this.starts[ci] * SUB;
      const p = c.draw;
      const fr = this.frames.get(c)!;
      const node = (i: number, d: number) => p[Math.max(0, Math.min(c.n - 1, i)) * 3 + d];
      const total = (c.n - 1) * SUB + 1;
      if (this.eat) for (let i = 0; i < c.n; i++) this.eaten[i] = this.eat(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      for (let kk = 0; kk < total; kk++) {
        const f = kk / SUB;
        const i = Math.min(c.n - 2, Math.floor(f));
        const u = f - i;
        // Catmull-Rom point and tangent
        const u2 = u * u,
          u3 = u2 * u;
        for (let d = 0; d < 3; d++) {
          const p0 = node(i - 1, d),
            p1 = node(i, d),
            p2 = node(i + 1, d),
            p3 = node(i + 2, d);
          pt[d] = 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
          tg[d] = 0.5 * (-p0 + p2 + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * u + 3 * (-p0 + 3 * p1 - 3 * p2 + p3) * u2);
        }
        let tl = Math.hypot(tg[0], tg[1], tg[2]) || 1;
        const tx = tg[0] / tl,
          ty = tg[1] / tl,
          tz = tg[2] / tl;
        if (kk === 0) {
          // first normal: perpendicular to the tangent, from world up (or x when nearly vertical)
          let rx = 0,
            ry = 1,
            rz = 0;
          if (Math.abs(ty) > 0.9) {
            rx = 1;
            ry = 0;
          }
          const d = rx * tx + ry * ty + rz * tz;
          nx = rx - d * tx;
          ny = ry - d * ty;
          nz = rz - d * tz;
        } else {
          const d = nx * tx + ny * ty + nz * tz;
          nx -= d * tx;
          ny -= d * ty;
          nz -= d * tz;
        }
        tl = Math.hypot(nx, ny, nz) || 1;
        nx /= tl;
        ny /= tl;
        nz /= tl;
        if (kk % SUB === 0) {
          const ni = kk / SUB;
          fr[ni * 3] = nx;
          fr[ni * 3 + 1] = ny;
          fr[ni * 3 + 2] = nz;
        }
        if (kk < k0) continue;
        const k = kk - k0;
        if (k >= m) continue;
        const bx = ty * nz - tz * ny,
          by = tz * nx - tx * nz,
          bz = tx * ny - ty * nx;
        const r = this.radius(c, ci, kk);
        const slope = (c.rad[i + 1] - c.rad[i]) / c.seg;
        for (let j = 0; j <= R; j++) {
          const th = (j / R) * Math.PI * 2;
          const cs = Math.cos(th),
            sn = Math.sin(th);
          const ox = nx * cs + bx * sn,
            oy = ny * cs + by * sn,
            oz = nz * cs + bz * sn;
          const q = (v + k * (R + 1) + j) * 3;
          P[q] = pt[0] + ox * r;
          P[q + 1] = pt[1] + oy * r;
          P[q + 2] = pt[2] + oz * r;
          let ax = ox - tx * slope,
            ay = oy - ty * slope,
            az = oz - tz * slope;
          const al = Math.hypot(ax, ay, az) || 1;
          ax /= al;
          ay /= al;
          az /= al;
          Nn[q] = ax;
          Nn[q + 1] = ay;
          Nn[q + 2] = az;
        }
      }
      v += m * (R + 1);
    });
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }
}
