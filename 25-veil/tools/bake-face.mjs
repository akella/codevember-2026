// node tools/bake-face.mjs: the face from day 3 (03-melt/public/sdf/me-256, a field of signed distances: the
// front of a head, flat at the back and underneath) as a statue for the veil, in the same three files as
// tools/bake.mjs writes: public/face.mesh, .sdf and .json. The field is cut down to the face with a margin and
// moved so the face stands on y = 0, centred; it looks along +z. Its own units are kept (it is 1.42 of them
// tall): the page scales it. The mesh is made from the field itself (surface nets: a vertex in every cell the
// surface crosses, at the mean of the crossings on the cell's edges), so the stone and what the cloth feels agree.
import fs from "node:fs";
import zlib from "node:zlib";

const src = new URL("../../03-melt/public/sdf/", import.meta.url).pathname;
const out = new URL("../baked/", import.meta.url).pathname; // (tools/pack.mjs packs it into public/)
const meta = JSON.parse(fs.readFileSync(`${src}me-256.json`));
// day 3's packing: gzip, then two byte planes of deltas of half floats
const planes = zlib.gunzipSync(fs.readFileSync(`${src}me-256.field`));
const count = planes.length / 2;
const fromHalf = (h) => {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  return e === 0 ? s * m * 2 ** -24 : s * (1 + m / 1024) * 2 ** (e - 15);
};
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const toHalf = (v) => {
  f32[0] = v;
  const x = u32[0];
  const s = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 127 + 15;
  const m = (x >>> 13) & 0x3ff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7bff;
  return s | (e << 10) | m;
};
const whole = new Float32Array(count);
let last = 0;
for (let i = 0; i < count; i++) whole[i] = fromHalf((last = (last + ((planes[i] << 8) | planes[count + i])) & 0xffff));
const [NX, NY, NZ] = meta.dims;
const cell = meta.cell;

// the cells inside, and a margin round them
const lo = [NX, NY, NZ], hi = [0, 0, 0];
for (let z = 0; z < NZ; z++)
  for (let y = 0; y < NY; y++)
    for (let x = 0; x < NX; x++)
      if (whole[(z * NY + y) * NX + x] < 0) {
        const c = [x, y, z];
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], c[k]);
          hi[k] = Math.max(hi[k], c[k]);
        }
      }
const M = 6;
const from = lo.map((v) => Math.max(0, v - M));
const dims = hi.map((v, k) => Math.min(meta.dims[k] - 1, v + M) - from[k] + 1);
const [nx, ny, nz] = dims;
const f = new Float32Array(nx * ny * nz);
for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) f[(z * ny + y) * nx + x] = whole[((z + from[2]) * NY + y + from[1]) * NX + x + from[0]];
// sample (x, y, z) of the cut field is here, in the statue's own space: standing on y = 0 (where the field's
// lowest inside sample is, less half a cell), centred in x and z
const base = [((lo[0] + hi[0]) / 2) * cell, (lo[1] - 0.5) * cell, ((lo[2] + hi[2]) / 2) * cell];
const at = (k, i) => (i + from[k]) * cell - base[k];

// surface nets
const vertexOf = new Int32Array(nx * ny * nz).fill(-1);
const position = [];
const v = (x, y, z) => f[(z * ny + y) * nx + x];
for (let z = 0; z < nz - 1; z++)
  for (let y = 0; y < ny - 1; y++)
    for (let x = 0; x < nx - 1; x++) {
      let sx = 0, sy = 0, sz = 0, n = 0;
      const c = [v(x, y, z), v(x + 1, y, z), v(x, y + 1, z), v(x + 1, y + 1, z), v(x, y, z + 1), v(x + 1, y, z + 1), v(x, y + 1, z + 1), v(x + 1, y + 1, z + 1)];
      // the cell's twelve edges, as pairs of corners
      for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) {
        if (c[a] < 0 === c[b] < 0) continue;
        const t = c[a] / (c[a] - c[b]);
        sx += (a & 1) + t * ((b & 1) - (a & 1));
        sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
        sz += (a >> 2) + t * ((b >> 2) - (a >> 2));
        n++;
      }
      if (!n) continue;
      vertexOf[(z * ny + y) * nx + x] = position.length / 3;
      position.push(at(0, x + sx / n), at(1, y + sy / n), at(2, z + sz / n));
    }
const index = [];
const quad = (a, b, c, d, flip) => {
  if (a < 0 || b < 0 || c < 0 || d < 0) return;
  if (flip) index.push(a, c, b, a, d, c);
  else index.push(a, b, c, a, c, d);
};
const id = (x, y, z) => vertexOf[(z * ny + y) * nx + x];
for (let z = 1; z < nz - 1; z++)
  for (let y = 1; y < ny - 1; y++)
    for (let x = 1; x < nx - 1; x++) {
      const here = v(x, y, z) < 0;
      // an edge the surface crosses is shared by four cells: their vertices make a quad, facing out of the stone
      if (here !== v(x + 1, y, z) < 0) quad(id(x, y - 1, z - 1), id(x, y, z - 1), id(x, y, z), id(x, y - 1, z), !here);
      if (here !== v(x, y + 1, z) < 0) quad(id(x - 1, y, z - 1), id(x - 1, y, z), id(x, y, z), id(x, y, z - 1), !here);
      if (here !== v(x, y, z + 1) < 0) quad(id(x - 1, y - 1, z), id(x, y - 1, z), id(x, y, z), id(x - 1, y, z), !here);
    }
const V = position.length / 3, I = index.length;
// do the triangles face out? (their normals against the way the field rises)
let outward = 0;
for (let t = 0; t < I; t += 3 * 997) {
  const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
  const e1 = [0, 1, 2].map((k) => position[b + k] - position[a + k]), e2 = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const g = [0, 1, 2].map((k) => Math.round((position[a + k] + base[k]) / cell) - from[k]);
  const grad = [v(g[0] + 1, g[1], g[2]) - v(g[0] - 1, g[1], g[2]), v(g[0], g[1] + 1, g[2]) - v(g[0], g[1] - 1, g[2]), v(g[0], g[1], g[2] + 1) - v(g[0], g[1], g[2] - 1)];
  outward += Math.sign(n[0] * grad[0] + n[1] * grad[1] + n[2] * grad[2]);
}
const mlo = [1e9, 1e9, 1e9], mhi = [-1e9, -1e9, -1e9];
for (let i = 0; i < V; i++)
  for (let k = 0; k < 3; k++) {
    mlo[k] = Math.min(mlo[k], position[3 * i + k]);
    mhi[k] = Math.max(mhi[k], position[3 * i + k]);
  }
const quant = new Uint16Array(V * 3 + ((V * 3) % 2));
for (let i = 0; i < V * 3; i++) quant[i] = Math.round(((position[i] - mlo[i % 3]) / (mhi[i % 3] - mlo[i % 3])) * 65535);
const half = new Uint16Array(f.length);
for (let i = 0; i < f.length; i++) half[i] = toHalf(f[i]);
// (the page takes a field's samples to sit at its cells' middles, corner + (i + 0.5) cell)
const corner = [0, 1, 2].map((k) => at(k, 0) - 0.5 * cell);
fs.writeFileSync(`${out}face.mesh`, Buffer.concat([Buffer.from(quant.buffer), Buffer.from(new Uint32Array(index).buffer)]));
fs.writeFileSync(`${out}face.sdf`, Buffer.from(half.buffer));
fs.writeFileSync(`${out}face.json`, JSON.stringify({ vertices: V, indices: I, lo: mlo, hi: mhi, field: { dims, corner, cell } }));
console.log(`face: ${V} vertices, ${I / 3} triangles (${outward > 0 ? "facing out" : "FACING IN"}, ${outward}); field ${dims.join("x")} (${(half.byteLength / 1e6).toFixed(1)} MB); ${(mhi[0] - mlo[0]).toFixed(2)} wide, ${mhi[1].toFixed(2)} tall, ${(mhi[2] - mlo[2]).toFixed(2)} deep, from y ${mlo[1].toFixed(3)}`);
(await import("node:child_process")).execFileSync("node", [new URL("./pack.mjs", import.meta.url).pathname], { stdio: "inherit" });
