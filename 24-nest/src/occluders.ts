// What can stand between a firefly and a leaf, for shadow rays (src/bvh.ts): the nest's twigs and grass as
// capsules, the hazel's leaves and bark and the nest's core as triangles. Only what is within reach of the
// fireflies' light is kept, and what the page carves away for the nest's seat is left out as the shaders leave it.
import { buildTree } from "./bvh.ts";
import type { HazelData } from "./hazel.ts";
import type { NestData } from "./nest.ts";
import { ZT, nestSdfCPU } from "./space.ts";

const REACH = 1.0, // metres from the nest
  ABOUT = [0, 0, 0.1],
  BEND = 3e-4, // a run of segments becomes one capsule while it strays less than this from the straight
  RUN = 8,
  CORE = 0.005; // the core's vertices are gathered into cells this size: it is hidden in the wall

export function buildOccluders(nd: NestData, hd: HazelData, most = 2) {
  const t0 = performance.now();
  // ---- capsules: twigs and grass (the lining lies on the core, which shades for it)
  const P = nd.pts;
  const caps: number[] = [];
  const n = P.length / 4;
  const stray = (a: number, b: number) => {
    const ax = P[a * 4],
      ay = P[a * 4 + 1],
      az = P[a * 4 + 2];
    const dx = P[b * 4] - ax,
      dy = P[b * 4 + 1] - ay,
      dz = P[b * 4 + 2] - az;
    const dd = dx * dx + dy * dy + dz * dz || 1e-12;
    let worst = 0;
    for (let i = a + 1; i < b; i++) {
      const x = P[i * 4] - ax,
        y = P[i * 4 + 1] - ay,
        z = P[i * 4 + 2] - az;
      const t = (x * dx + y * dy + z * dz) / dd;
      worst = Math.max(worst, Math.hypot(x - dx * t, y - dy * t, z - dz * t));
    }
    return worst;
  };
  for (let a = 0; a < n; ) {
    const strand = nd.info[a] & 0xfffff;
    let end = a;
    while (!(nd.info[end] >>> 31)) end++;
    if (nd.cols[strand * 4 + 3] !== 2) {
      for (let i = a; i < end; ) {
        let j = i + 1;
        while (j < end && j - i < RUN && stray(i, j + 1) < BEND) j++;
        let r = 0;
        for (let k = i; k <= j; k++) r = Math.max(r, P[k * 4 + 3]);
        caps.push(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], r, P[j * 4] - P[i * 4], P[j * 4 + 1] - P[i * 4 + 1], P[j * 4 + 2] - P[i * 4 + 2], 0);
        i = j;
      }
    }
    a = end + 1;
  }
  const nc = caps.length / 8;
  const clo = new Float32Array(nc * 3),
    chi = new Float32Array(nc * 3);
  for (let i = 0; i < nc; i++)
    for (let c = 0; c < 3; c++) {
      const a = caps[i * 8 + c],
        b = a + caps[i * 8 + 4 + c],
        r = caps[i * 8 + 3];
      clo[i * 3 + c] = Math.min(a, b) - r;
      chi[i * 3 + c] = Math.max(a, b) + r;
    }

  // ---- triangles: v0 and kind (0 solid, 1 leaf), two edges with the first corner's uv, the uv's two edges
  const tris: number[] = [];
  const add = (pos: Float32Array, i0: number, i1: number, i2: number, kind: number, uv?: Float32Array) => {
    const x = pos[i0 * 3],
      y = pos[i0 * 3 + 1],
      z = pos[i0 * 3 + 2];
    const u0 = uv ? uv[i0 * 2] : 0,
      v0 = uv ? uv[i0 * 2 + 1] : 0;
    tris.push(x, y, z, kind, pos[i1 * 3] - x, pos[i1 * 3 + 1] - y, pos[i1 * 3 + 2] - z, u0, pos[i2 * 3] - x, pos[i2 * 3 + 1] - y, pos[i2 * 3 + 2] - z, v0);
    if (uv) tris.push(uv[i1 * 2] - u0, uv[i1 * 2 + 1] - v0, uv[i2 * 2] - u0, uv[i2 * 2 + 1] - v0);
    else tris.push(0, 0, 0, 0);
  };
  const mid = (pos: Float32Array, i0: number, i1: number, i2: number) => [0, 1, 2].map((c) => (pos[i0 * 3 + c] + pos[i1 * 3 + c] + pos[i2 * 3 + c]) / 3);
  const near = (m: number[]) => Math.hypot(m[0] - ABOUT[0], m[1] - ABOUT[1], m[2] - ABOUT[2]) < REACH;
  const inWall = (x: number, y: number, z: number, cup: boolean) => nestSdfCPU(x, y, z) < -0.01 || (cup && Math.hypot(x, y) < 0.1 && z > ZT - 0.03 && z < ZT + 0.25);
  const ix = hd.index;
  const [l0, lc] = hd.ranges.leaf,
    [b0, bc] = hd.ranges.bark;
  for (let t = l0; t < l0 + lc; t += 3) {
    const i0 = ix[t];
    if (!near(mid(hd.pos, i0, ix[t + 1], ix[t + 2]))) continue;
    if (inWall(hd.centre[i0 * 3], hd.centre[i0 * 3 + 1], hd.centre[i0 * 3 + 2], true)) continue;
    add(hd.pos, i0, ix[t + 1], ix[t + 2], 1, hd.uvs);
  }
  const leaves = tris.length / 16;
  for (let t = b0; t < b0 + bc; t += 3) {
    const m = mid(hd.pos, ix[t], ix[t + 1], ix[t + 2]);
    if (!near(m) || inWall(m[0], m[1], m[2], false)) continue;
    add(hd.pos, ix[t], ix[t + 1], ix[t + 2], 0);
  }
  const bark = tris.length / 16 - leaves;
  // the core, coarser: its vertices snapped to the middle of their cell's vertices, flat triangles dropped
  const core = nd.core;
  {
    const nv = core.pos.length / 3;
    const cellOf = new Map<number, number>();
    const to = new Uint32Array(nv);
    const sum: number[] = [];
    for (let v = 0; v < nv; v++) {
      const k = Math.floor(core.pos[v * 3] / CORE + 512) + 1024 * (Math.floor(core.pos[v * 3 + 1] / CORE + 512) + 1024 * Math.floor(core.pos[v * 3 + 2] / CORE + 512));
      let id = cellOf.get(k);
      if (id === undefined) {
        cellOf.set(k, (id = sum.length / 4));
        sum.push(0, 0, 0, 0);
      }
      to[v] = id;
      for (let c = 0; c < 3; c++) sum[id * 4 + c] += core.pos[v * 3 + c];
      sum[id * 4 + 3]++;
    }
    const cp = new Float32Array((sum.length / 4) * 3);
    for (let i = 0; i < sum.length / 4; i++) for (let c = 0; c < 3; c++) cp[i * 3 + c] = sum[i * 4 + c] / sum[i * 4 + 3];
    for (let t = 0; t < core.index.length; t += 3) {
      const a = to[core.index[t]],
        b = to[core.index[t + 1]],
        d = to[core.index[t + 2]];
      if (a !== b && b !== d && a !== d) add(cp, a, b, d, 0);
    }
  }
  const nt = tris.length / 16;
  const tlo = new Float32Array(nt * 3),
    thi = new Float32Array(nt * 3);
  for (let i = 0; i < nt; i++)
    for (let c = 0; c < 3; c++) {
      const a = tris[i * 16 + c],
        b = a + tris[i * 16 + 4 + c],
        d = a + tris[i * 16 + 8 + c];
      tlo[i * 3 + c] = Math.min(a, b, d);
      thi[i * 3 + c] = Math.max(a, b, d);
    }
  // one tree over both (two trees under one root fill the same space, and every ray walked both)
  const lo = new Float32Array((nc + nt) * 3),
    hi = new Float32Array((nc + nt) * 3),
    kinds = new Uint8Array(nc + nt);
  lo.set(clo);
  lo.set(tlo, nc * 3);
  hi.set(chi);
  hi.set(thi, nc * 3);
  kinds.fill(1, nc);
  const tree = buildTree(lo, hi, kinds, most);
  const capData = new Float32Array(nc * 8),
    triData = new Float32Array(nt * 16);
  let kc = 0,
    kt = 0;
  for (const i of tree.order)
    if (i < nc) capData.set(caps.slice(i * 8, i * 8 + 8), kc++ * 8);
    else triData.set(tris.slice((i - nc) * 16, (i - nc) * 16 + 16), kt++ * 16);

  console.log(`nest: shadow tree of ${nc} capsules, ${leaves} leaf + ${bark} bark + ${nt - leaves - bark} core triangles, ${tree.count} nodes, ${(performance.now() - t0).toFixed(0)} ms`);
  return { nodes: tree.nodes, nodeCount: tree.count, caps: capData, tris: triData };
}
