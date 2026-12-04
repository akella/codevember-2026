// node tools/bake.mjs [cell=0.008]: the statues the veil slides over, from the scans day 7 keeps
// (07-hollow/public/sdf/<name>.mesh and .sdf, in metres, standing on y = 0), written for this page:
//   baked/<name>.mesh   positions as 16-bit steps of the bounding box, then the triangles (u32)
//   baked/<name>.sdf    the distance to the surface (half floats, x fastest, < 0 inside), for the cloth
//   baked/<name>.json   counts, the box, and the field's corner, cell and size
// Day 7's field has 1.4 cm cells, which rounds a nose off. Here the distance is measured to the triangles
// themselves near the surface (three cells either side), and day 7's field is only asked which side a place is on
// when it is too far from any triangle to tell, and how far when no triangle is near at all.
import fs from "node:fs";

const cell = +(process.argv[2] ?? 0.008);
const src = new URL("../../07-hollow/public/sdf/", import.meta.url).pathname;
const out = new URL("../baked/", import.meta.url).pathname; // (tools/pack.mjs packs it into public/)
const BAND = 3; // cells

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
const fromHalf = (h) => {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  return e === 0 ? s * m * 2 ** -24 : s * (1 + m / 1024) * 2 ** (e - 15);
};

for (const name of ["venus", "neptune"]) {
  const t0 = Date.now();
  const mesh = fs.readFileSync(`${src}${name}.mesh`);
  const V = mesh.readUInt32LE(4), I = mesh.readUInt32LE(8);
  const P = new Float32Array(mesh.buffer.slice(mesh.byteOffset + 12, mesh.byteOffset + 12 + V * 12));
  const index = new Uint32Array(mesh.buffer.slice(mesh.byteOffset + 12 + V * 28, mesh.byteOffset + 12 + V * 28 + I * 4));
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let v = 0; v < V; v++)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], P[3 * v + a]);
      hi[a] = Math.max(hi[a], P[3 * v + a]);
    }

  // day 7's field, read between its cell centres
  const old = fs.readFileSync(`${src}${name}.sdf`);
  const od = [4, 8, 12].map((o) => old.readUInt32LE(o));
  const olo = [16, 20, 24].map((o) => old.readFloatLE(o)), ohi = [28, 32, 36].map((o) => old.readFloatLE(o));
  const coarse = new Float32Array(od[0] * od[1] * od[2]);
  for (let i = 0; i < coarse.length; i++) coarse[i] = fromHalf(old.readUInt16LE(40 + 2 * i));
  const coarseAt = (x, y, z) => {
    const g = [x, y, z].map((p, a) => Math.min(od[a] - 1.001, Math.max(0, ((p - olo[a]) / (ohi[a] - olo[a])) * od[a] - 0.5)));
    const i = g.map(Math.floor), f = g.map((v, a) => v - i[a]);
    const at = (dx, dy, dz) => coarse[((i[2] + dz) * od[1] + i[1] + dy) * od[0] + i[0] + dx];
    const mix = (a, b, t) => a + (b - a) * t;
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), f[0]), mix(at(0, 1, 0), at(1, 1, 0), f[0]), f[1]), mix(mix(at(0, 0, 1), at(1, 0, 1), f[0]), mix(at(0, 1, 1), at(1, 1, 1), f[0]), f[1]), f[2]);
  };

  const margin = cell * (BAND + 2);
  const corner = lo.map((v) => v - margin);
  const dims = hi.map((v, a) => Math.ceil((v + margin - corner[a]) / cell));
  const [nx, ny, nz] = dims;
  const best = new Float32Array(nx * ny * nz).fill(1e9); // squared distance to the nearest triangle
  const side = new Float32Array(nx * ny * nz); // (place - nearest point) . that triangle's normal
  const reach = BAND * cell;
  for (let t = 0; t < I; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const ax = P[a], ay = P[a + 1], az = P[a + 2];
    const abx = P[b] - ax, aby = P[b + 1] - ay, abz = P[b + 2] - az;
    const acx = P[c] - ax, acy = P[c + 1] - ay, acz = P[c + 2] - az;
    let nxv = aby * acz - abz * acy, nyv = abz * acx - abx * acz, nzv = abx * acy - aby * acx;
    const nl = Math.hypot(nxv, nyv, nzv);
    if (nl < 1e-14) continue;
    nxv /= nl;
    nyv /= nl;
    nzv /= nl;
    const d00 = abx * abx + aby * aby + abz * abz, d01 = abx * acx + aby * acy + abz * acz, d11 = acx * acx + acy * acy + acz * acz;
    const x0 = Math.max(0, Math.floor((Math.min(ax, P[b], P[c]) - reach - corner[0]) / cell - 0.5)), x1 = Math.min(nx - 1, Math.ceil((Math.max(ax, P[b], P[c]) + reach - corner[0]) / cell - 0.5));
    const y0 = Math.max(0, Math.floor((Math.min(ay, P[b + 1], P[c + 1]) - reach - corner[1]) / cell - 0.5)), y1 = Math.min(ny - 1, Math.ceil((Math.max(ay, P[b + 1], P[c + 1]) + reach - corner[1]) / cell - 0.5));
    const z0 = Math.max(0, Math.floor((Math.min(az, P[b + 2], P[c + 2]) - reach - corner[2]) / cell - 0.5)), z1 = Math.min(nz - 1, Math.ceil((Math.max(az, P[b + 2], P[c + 2]) + reach - corner[2]) / cell - 0.5));
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = corner[0] + (x + 0.5) * cell - ax, py = corner[1] + (y + 0.5) * cell - ay, pz = corner[2] + (z + 0.5) * cell - az;
          // the nearest point of the triangle, as a + ab s + ac u (Ericson, Real-Time Collision Detection 5.1.5)
          const d1 = abx * px + aby * py + abz * pz, d2 = acx * px + acy * py + acz * pz;
          let s, u;
          if (d1 <= 0 && d2 <= 0) (s = 0), (u = 0);
          else {
            const d3 = d1 - d00, d4 = d2 - d01;
            if (d3 >= 0 && d4 <= d3) (s = 1), (u = 0);
            else {
              const vc = d1 * d4 - d3 * d2;
              if (vc <= 0 && d1 >= 0 && d3 <= 0) (s = d1 / (d1 - d3)), (u = 0);
              else {
                const d5 = d1 - d01, d6 = d2 - d11;
                if (d6 >= 0 && d5 <= d6) (s = 0), (u = 1);
                else {
                  const vb = d5 * d2 - d1 * d6;
                  if (vb <= 0 && d2 >= 0 && d6 <= 0) (s = 0), (u = d2 / (d2 - d6));
                  else {
                    const va = d3 * d6 - d5 * d4;
                    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                      u = (d4 - d3) / (d4 - d3 + (d5 - d6));
                      s = 1 - u;
                    } else {
                      const den = 1 / (va + vb + vc);
                      s = vb * den;
                      u = vc * den;
                    }
                  }
                }
              }
            }
          }
          const ex = px - abx * s - acx * u, ey = py - aby * s - acy * u, ez = pz - abz * s - acz * u;
          const dd = ex * ex + ey * ey + ez * ez;
          const k = (z * ny + y) * nx + x;
          const facing = ex * nxv + ey * nyv + ez * nzv;
          // on an edge two triangles are as near as each other: the one the place faces more squarely says which side
          if (dd < best[k] * 0.9999 - 1e-12 || (dd <= best[k] * 1.0001 + 1e-12 && Math.abs(facing) > Math.abs(side[k]))) {
            best[k] = Math.min(dd, best[k]);
            side[k] = facing;
          }
        }
  }
  const half = new Uint16Array(nx * ny * nz);
  let near = 0, disagree = 0, sure = 0;
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const k = (z * ny + y) * nx + x;
        const c = coarseAt(corner[0] + (x + 0.5) * cell, corner[1] + (y + 0.5) * cell, corner[2] + (z + 0.5) * cell);
        let d;
        if (best[k] < 1e8) {
          const dist = Math.sqrt(best[k]);
          // the triangle's own word for the side where it is plain, day 7's where the place is far enough for it to know
          let sign = side[k] >= 0 ? 1 : -1;
          if (Math.abs(c) > 0.02) {
            sure++;
            if (sign !== Math.sign(c)) disagree++;
            sign = Math.sign(c);
          }
          d = Math.min(dist, reach) * sign;
          near++;
        } else d = Math.sign(c) * Math.max(Math.abs(c), reach);
        half[k] = toHalf(d);
      }
  // the base stands on the floor: nothing gets under it
  const quant = new Uint16Array(V * 3 + ((V * 3) % 2));
  for (let v = 0; v < V; v++) for (let a = 0; a < 3; a++) quant[3 * v + a] = Math.round(((P[3 * v + a] - lo[a]) / (hi[a] - lo[a])) * 65535);
  fs.writeFileSync(`${out}${name}.mesh`, Buffer.concat([Buffer.from(quant.buffer), Buffer.from(index.buffer, index.byteOffset, I * 4)]));
  fs.writeFileSync(`${out}${name}.sdf`, Buffer.from(half.buffer));
  fs.writeFileSync(`${out}${name}.json`, JSON.stringify({ vertices: V, indices: I, lo, hi, field: { dims, corner, cell } }));
  console.log(
    `${name}: ${V} vertices, ${I / 3} triangles; field ${dims.join("x")} (${(half.byteLength / 1e6).toFixed(1)} MB), ${((100 * near) / half.length).toFixed(0)}% within ${BAND} cells; sides disagree with day 7's in ${disagree} of ${sure}; ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
}
(await import("node:child_process")).execFileSync("node", [new URL("./pack.mjs", import.meta.url).pathname], { stdio: "inherit" });
