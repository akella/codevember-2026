// The figure (wrap.html): a smooth white statue, standing. It comes baked (tools/figure.py, from any model of a body):
// one watertight skin, its field of distances on a grid, so the alien's strands can crawl over it by the field alone,
// and balls inside it touching the skin, which grown a little are the shell those strands are marched in. Every vertex
// carries the time the tar gets to it (`cover`): the strands lead, and a film spreads from each over the skin behind
// it (wrap.ts sets the times, the material here shows them: white skin, then black under a wet coat, with a lip where
// the film ends).
import * as TSL from "three/tsl";
import { BufferAttribute, BufferGeometry, Mesh, MeshPhysicalNodeMaterial } from "three/webgpu";
import { ground } from "./terrain.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;

export const NEVER = 1e4; // a vertex the tar has no time for yet

type Figure = {
  pos: Float32Array;
  idx: Uint32Array;
  lo: number[];
  hi: number[];
  // the field: d[x + nx * (y + ny * z)], m, kept from -deep to far
  d: Float32Array;
  glo: number[];
  cell: number;
  nx: number;
  ny: number;
  nz: number;
  far: number;
  balls: Float32Array; // x, y, z, r
  // the middle of it at each height (5 cm slabs): x, z
  axis: Float32Array;
};
let FIG: Figure;
export const figure = () => FIG;

export async function loadFigure(url: string) {
  const buf = await (await fetch(url)).arrayBuffer();
  const hl = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const at = (name: string) => 4 + hl + head.parts[name][0];
  const q = new Uint16Array(buf, at("pos"), head.verts * 3);
  const pos = new Float32Array(head.verts * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = head.lo[i % 3] + (q[i] / 65535) * (head.hi[i % 3] - head.lo[i % 3]);
  const g = head.grid;
  const raw = new Uint8Array(buf, at("sdf"), head.parts.sdf[1]);
  const d = new Float32Array(raw.length);
  // 8 bits, finer near the skin: the signed square root of the distance
  const vlo = -Math.sqrt(g.deep / g.far);
  for (let i = 0; i < d.length; i++) {
    const v = (raw[i] / 255) * (1 - vlo) + vlo;
    d[i] = Math.sign(v) * v * v * g.far;
  }
  const slabs = Math.ceil(head.hi[1] / 0.05) + 1;
  const axis = new Float32Array(slabs * 2),
    cnt = new Float32Array(slabs);
  for (let v = 0; v < head.verts; v++) {
    const s = Math.max(0, Math.min(slabs - 1, Math.floor(pos[v * 3 + 1] / 0.05)));
    axis[s * 2] += pos[v * 3];
    axis[s * 2 + 1] += pos[v * 3 + 2];
    cnt[s]++;
  }
  for (let s = 0; s < slabs; s++) {
    axis[s * 2] /= cnt[s] || 1;
    axis[s * 2 + 1] /= cnt[s] || 1;
  }
  FIG = {
    pos,
    idx: new Uint32Array(buf, at("idx"), head.tris * 3),
    lo: head.lo,
    hi: head.hi,
    d,
    glo: g.lo,
    cell: g.cell,
    nx: g.dims[0],
    ny: g.dims[1],
    nz: g.dims[2],
    far: g.far,
    balls: new Float32Array(buf, at("balls"), head.balls * 4),
    axis,
  };
  return FIG;
}

// distance to the figure, in its own frame (no further than `far` from it, then the way to the grid added)
export function humanDist(x: number, y: number, z: number) {
  const F = FIG;
  let gx = (x - F.glo[0]) / F.cell,
    gy = (y - F.glo[1]) / F.cell,
    gz = (z - F.glo[2]) / F.cell;
  let out = 0;
  const mx = F.nx - 1.001,
    my = F.ny - 1.001,
    mz = F.nz - 1.001;
  if (gx < 0) ((out += gx * gx), (gx = 0));
  else if (gx > mx) ((out += (gx - mx) ** 2), (gx = mx));
  if (gy < 0) ((out += gy * gy), (gy = 0));
  else if (gy > my) ((out += (gy - my) ** 2), (gy = my));
  if (gz < 0) ((out += gz * gz), (gz = 0));
  else if (gz > mz) ((out += (gz - mz) ** 2), (gz = mz));
  const i = Math.floor(gx),
    j = Math.floor(gy),
    k = Math.floor(gz);
  const fx = gx - i,
    fy = gy - j,
    fz = gz - k;
  const D = F.d,
    sx = F.nx,
    sz = F.nx * F.ny;
  const o = i + sx * j + sz * k;
  const a = D[o] + (D[o + 1] - D[o]) * fx,
    b = D[o + sx] + (D[o + sx + 1] - D[o + sx]) * fx,
    c = D[o + sz] + (D[o + sz + 1] - D[o + sz]) * fx,
    e = D[o + sz + sx] + (D[o + sz + sx + 1] - D[o + sz + sx]) * fx;
  const lo = a + (b - a) * fy,
    hi = c + (e - c) * fy;
  return lo + (hi - lo) * fz + (out > 0 ? Math.sqrt(out) * F.cell : 0);
}
const E = 0.004;
export function humanGrad(x: number, y: number, z: number, out: number[]) {
  const gx = humanDist(x + E, y, z) - humanDist(x - E, y, z),
    gy = humanDist(x, y + E, z) - humanDist(x, y - E, z),
    gz = humanDist(x, y, z + E) - humanDist(x, y, z - E);
  const l = Math.hypot(gx, gy, gz) || 1;
  out[0] = gx / l;
  out[1] = gy / l;
  out[2] = gz / l;
  return out;
}
// p put on the surface (in place), or `off` out from it; its normal there in n
export function humanOnto(p: number[], n: number[], off = 0) {
  for (let it = 0; it < 3; it++) {
    const d = humanDist(p[0], p[1], p[2]) - off;
    humanGrad(p[0], p[1], p[2], n);
    p[0] -= n[0] * d;
    p[1] -= n[1] * d;
    p[2] -= n[2] * d;
  }
  return humanGrad(p[0], p[1], p[2], n);
}
// where a ray from o along d (a unit) first meets the skin, into p; false if it misses
export function humanCast(o: number[], d: number[], p: number[]) {
  let t = 0;
  for (let i = 0; i < 80 && t < 3; i++) {
    p[0] = o[0] + d[0] * t;
    p[1] = o[1] + d[1] * t;
    p[2] = o[2] + d[2] * t;
    const dist = humanDist(p[0], p[1], p[2]);
    if (dist < 0.0006) return true;
    t += dist;
  }
  return false;
}

// ---- the skin itself. The baked field is a grid of 8 mm cells: it rounds every edge sharper than that, and what is
// laid by it alone cuts through a fold's ridge or hangs over its hollow. So, for what must lie on the skin exactly, the
// nearest point of the mesh: its triangles are kept by cell
const TC = 0.016;
let TRI: Map<number, number[]> | null = null;
let VN: Float32Array;
function triangles() {
  if (TRI) return TRI;
  const P = FIG.pos,
    I = FIG.idx;
  TRI = new Map();
  VN = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3,
      b = I[t + 1] * 3,
      c = I[t + 2] * 3;
    const i0 = Math.floor(Math.min(P[a], P[b], P[c]) / TC),
      i1 = Math.floor(Math.max(P[a], P[b], P[c]) / TC),
      j0 = Math.floor(Math.min(P[a + 1], P[b + 1], P[c + 1]) / TC),
      j1 = Math.floor(Math.max(P[a + 1], P[b + 1], P[c + 1]) / TC),
      k0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / TC),
      k1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / TC);
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const key = (i + 512) | ((j + 512) << 10) | ((k + 512) << 20);
          let l = TRI.get(key);
          if (!l) TRI.set(key, (l = []));
          l.push(t);
        }
    // the vertices' normals: their faces', by area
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
      VN[q] += nx;
      VN[q + 1] += ny;
      VN[q + 2] += nz;
    }
  }
  for (let v = 0; v < VN.length; v += 3) {
    const l = Math.hypot(VN[v], VN[v + 1], VN[v + 2]) || 1;
    VN[v] /= l;
    VN[v + 1] /= l;
    VN[v + 2] /= l;
  }
  return TRI;
}
// p moved to the nearest point of the skin (in place), its normal there into n; how far it was moved (-1: no skin
// within 5 cm, p left alone)
export function humanSnap(p: number[], n: number[]) {
  const T = triangles(),
    P = FIG.pos,
    I = FIG.idx;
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
          // (only the shell of cells this round adds)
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
    // (nothing nearer can lie in cells not looked at yet)
    if (bt >= 0 && Math.sqrt(bd) <= R * TC) break;
  }
  if (bt < 0) return -1;
  const a = I[bt] * 3,
    b = I[bt + 1] * 3,
    c = I[bt + 2] * 3;
  for (let q = 0; q < 3; q++) {
    p[q] = P[a + q] * bu + P[b + q] * bv + P[c + q] * bw;
    n[q] = VN[a + q] * bu + VN[b + q] * bv + VN[c + q] * bw;
  }
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  n[0] /= l;
  n[1] /= l;
  n[2] /= l;
  return Math.sqrt(bd);
}

export const humanLook = { skin: 0.64, rough: 0.5, lip: 1, patch: 16, damp: 5, ragged: 1, edge: 1.1 };
// (the page's own, before the figure is made)
if (location.pathname.endsWith("puddle.html") || new URLSearchParams(location.search).has("puddle")) humanLook.patch = 34;
// (colony.html: the film closes cell by cell behind the veins, no place holding out)
if (location.pathname.endsWith("colony.html") || new URLSearchParams(location.search).has("colony")) ((humanLook.patch = 1.2), (humanLook.damp = 1.4), (humanLook.ragged = 0.3), (humanLook.edge = 0.3));

export class Human {
  geometry = new BufferGeometry();
  mesh: Mesh;
  pos: Float32Array; // vertices, own frame
  cover: Float32Array; // when the tar reaches each, s
  uTime = T.uniform(0);
  // where it stands, and turned how far about y
  at = [0, 0, 0];
  yaw = 0.35;
  private cs = 1;
  private sn = 0;
  // vertices by cell, for what is near a point
  private cellSize = 0.06;
  private cells = new Map<number, number[]>();
  private open: number[] = []; // vertices the tar has not been given a time for

  height: number;

  constructor() {
    const m = FIG;
    this.height = m.hi[1];
    this.pos = m.pos;
    this.cover = new Float32Array(m.pos.length / 3).fill(NEVER);
    this.geometry.setAttribute("position", new BufferAttribute(m.pos, 3));
    this.geometry.setAttribute("cover", new BufferAttribute(this.cover, 1));
    this.geometry.setIndex(new BufferAttribute(m.idx, 1));
    this.geometry.computeVertexNormals();
    for (let v = 0; v < this.cover.length; v++) {
      const k = this.key(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push(v);
      this.open.push(v);
    }
    // a level place to stand, near the middle of the floor
    let best = 1e9;
    for (let x = -1.5; x <= 1.5; x += 0.1)
      for (let z = -1.5; z <= 1.5; z += 0.1) {
        const g = Math.hypot(ground(x + 0.1, z) - ground(x - 0.1, z), ground(x, z + 0.1) - ground(x, z - 0.1)) + 0.02 * Math.hypot(x, z);
        if (g < best) ((best = g), (this.at = [x, 0, z]));
      }
    this.at[1] = ground(this.at[0], this.at[2]) - 0.012;
    this.cs = Math.cos(this.yaw);
    this.sn = Math.sin(this.yaw);
    this.mesh = new Mesh(this.geometry, this.material());
    this.mesh.position.set(this.at[0], this.at[1], this.at[2]);
    this.mesh.rotation.y = this.yaw;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }
  private key(x: number, y: number, z: number) {
    const s = this.cellSize;
    return (Math.floor(x / s) + 64) | ((Math.floor(y / s) + 64) << 8) | ((Math.floor(z / s) + 64) << 16);
  }
  // own frame to the world's and back (out may be the same array)
  toWorld(p: ArrayLike<number>, out: number[], o = 0) {
    const x = p[o],
      z = p[o + 2];
    out[0] = this.at[0] + x * this.cs + z * this.sn;
    out[1] = this.at[1] + p[o + 1];
    out[2] = this.at[2] - x * this.sn + z * this.cs;
    return out;
  }
  toLocal(p: ArrayLike<number>, out: number[]) {
    const x = p[0] - this.at[0],
      z = p[2] - this.at[2];
    out[0] = x * this.cs - z * this.sn;
    out[1] = p[1] - this.at[1];
    out[2] = x * this.sn + z * this.cs;
    return out;
  }
  // the middle of it at a height (own frame), into out
  middle(y: number, out: number[]) {
    const A = FIG.axis;
    const s = Math.max(0, Math.min(A.length / 2 - 1, Math.floor(y / 0.05)));
    out[0] = A[s * 2];
    out[1] = y;
    out[2] = A[s * 2 + 1];
    return out;
  }
  dirToWorld(d: ArrayLike<number>, out: number[]) {
    const x = d[0],
      z = d[2];
    out[0] = x * this.cs + z * this.sn;
    out[1] = d[1];
    out[2] = -x * this.sn + z * this.cs;
    return out;
  }

  // tar along a piece of strand from a (at time ta) to b (at tb), own frame: it gets to the skin within reach of it
  // later the further off, each vertex in its own time
  stain(ax: number, ay: number, az: number, ta: number, bx: number, by: number, bz: number, tb: number, reach: number, spread: number) {
    const s = this.cellSize;
    const i0 = Math.floor((Math.min(ax, bx) - reach) / s),
      i1 = Math.floor((Math.max(ax, bx) + reach) / s);
    const j0 = Math.floor((Math.min(ay, by) - reach) / s),
      j1 = Math.floor((Math.max(ay, by) + reach) / s);
    const k0 = Math.floor((Math.min(az, bz) - reach) / s),
      k1 = Math.floor((Math.max(az, bz) + reach) / s);
    const ex = bx - ax,
      ey = by - ay,
      ez = bz - az;
    const l2 = ex * ex + ey * ey + ez * ez || 1;
    const P = this.pos,
      C = this.cover;
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const c = this.cells.get((i + 64) | ((j + 64) << 8) | ((k + 64) << 16));
          if (!c) continue;
          for (const v of c) {
            const px = P[v * 3] - ax,
              py = P[v * 3 + 1] - ay,
              pz = P[v * 3 + 2] - az;
            const u = Math.min(1, Math.max(0, (px * ex + py * ey + pz * ez) / l2));
            const d = Math.hypot(px - ex * u, py - ey * u, pz - ez * u);
            if (d > reach) continue;
            const tv = ta + (tb - ta) * u + Math.pow(d / reach, 1.4) * spread;
            if (tv < C[v]) {
              if (C[v] >= NEVER) this.taken++;
              C[v] = tv;
            }
          }
        }
    this.dirty = true;
  }
  dirty = false;
  taken = 0; // vertices the tar has a time for
  // a vertex the tar has no time for yet, at random (-1: none left), and how many are left
  bare(rnd: () => number) {
    const o = this.open;
    for (let tries = 0; tries < 40 && o.length; tries++) {
      const k = Math.floor(rnd() * o.length);
      const v = o[k];
      if (this.cover[v] < NEVER) {
        o[k] = o[o.length - 1];
        o.pop();
        continue;
      }
      return v;
    }
    return -1;
  }
  get left() {
    return this.open.length;
  }
  reset() {
    this.cover.fill(NEVER);
    this.taken = 0;
    this.open.length = 0;
    for (let v = 0; v < this.cover.length; v++) this.open.push(v);
    this.dirty = true;
  }
  sync(time: number) {
    this.uTime.value = time;
    if (!this.dirty) return;
    this.dirty = false;
    (this.geometry.attributes.cover as BufferAttribute).needsUpdate = true;
  }

  private material() {
    const { attribute, positionLocal, positionView, normalView, smoothstep, mix, vec3, float, cross, dot, abs, sign, max, normalize } = T;
    const m = new MeshPhysicalNodeMaterial();
    // (read at the centroid: next to skin with no time yet the times are ten thousand seconds apart across one
    // triangle, and a multisampled pixel just off the triangle's edge would read far outside them, as tar)
    const tv = T.varying(attribute("cover", "float")).setInterpolation("perspective", "centroid");
    // the film's edge is ragged: every place takes it a little sooner or later
    const n1 = T.mx_noise_float(positionLocal.mul(34)),
      n2 = T.mx_noise_float(positionLocal.mul(120));
    // (and in patches: whole places hold out, others go early)
    const n0 = T.mx_noise_float(positionLocal.mul(7.5).add(3.7));
    // (a triangle with a corner that has no time yet has none: its times would run from soon to never across it,
    // and the film's edge and the wet before it would be drawn as a hair line there)
    const known = T.fwidth(tv).lessThan(300);
    const age = known.select(
      this.uTime
        .sub(tv)
        .add(n0.mul(humanLook.patch))
        .add(n1.mul(3.2 * humanLook.ragged))
        .add(n2.mul(0.9 * humanLook.ragged)),
      float(-1e3),
    );
    const c = smoothstep(0, humanLook.edge, age).toVar();
    // before it comes the skin wets and greys a little
    const damp = smoothstep(-humanLook.damp, 0, age).mul(float(1).sub(c));
    const skin = vec3(humanLook.skin, humanLook.skin * 0.985, humanLook.skin * 0.96);
    m.colorNode = mix(skin.mul(float(1).sub(damp.mul(0.35))), vec3(0.004), c);
    m.roughnessNode = mix(float(humanLook.rough).sub(damp.mul(0.2)), float(0.16), c);
    m.metalnessNode = float(0);
    m.clearcoatNode = c;
    m.clearcoatRoughnessNode = float(0.07);
    m.sheenNode = vec3(float(1).sub(c).mul(0.25));
    m.sheenRoughnessNode = float(0.5);
    // the film has a thickness: a lip where it ends, wrinkles in it
    const hgt = c.mul(0.0016).add(c.mul(n2).mul(0.0005)).mul(humanLook.lip);
    const dpx = T.dFdx(positionView),
      dpy = T.dFdy(positionView);
    const r1 = cross(dpy, normalView),
      r2 = cross(normalView, dpx);
    const det = dot(dpx, r1);
    const g = r1
      .mul(T.dFdx(hgt))
      .add(r2.mul(T.dFdy(hgt)))
      .mul(sign(det));
    m.normalNode = normalize(normalView.mul(max(abs(det), 1e-12)).sub(g));
    return m;
  }
}
