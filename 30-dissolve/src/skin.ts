// The fused skin on the GPU (skin.wgsl): the CPU turns the creature into cones in the body's frame and finds the
// bricks of the grid each one is near; the GPU builds the surface there and draws it with an indirect draw whose
// count it wrote itself. The mesh lives in the body's frame, so the body itself never shimmers.
import * as TSL from "three/tsl";
import { BufferGeometry, IndirectStorageBufferAttribute, Quaternion, StorageBufferAttribute, Vector3, Vector4, type WebGPURenderer } from "three/webgpu";
import { BODY, type Chain, type Creature } from "./creature.ts";
import { eaten, FILM, melt, POOL, type Melt } from "./melt.ts";
import code from "./skin.wgsl?raw";
import { ground, groundNormal } from "./terrain.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { Fn, storage, vertexIndex, varying, vec4, uniform } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

// the grid, in the body's frame: 4.1 x 2.6 x 4.1 m, cells of h (a multiple of 8 cells each way). Only the bricks in
// use are stored, so a fine grid costs what its surface does, not its volume
export type Grid = { h: number; nx: number; ny: number; nz: number; ox: number; oy: number; oz: number };
export function grid(h: number, size = [4.096, 2.56, 4.096]): Grid {
  const n = (m: number) => Math.round(m / h / 8) * 8;
  const nx = n(size[0]),
    ny = n(size[1]),
    nz = n(size[2]);
  return { h, nx, ny, nz, ox: (-nx * h) / 2, oy: (-ny * h) / 2, oz: (-nz * h) / 2 };
}
const B = 8;
const MAXV = 1 << 19;
const MAXT = 1 << 20;
const MAXCAPS = 32768;
const MAXBRICKS = 16384;
const MAXLIST = 1 << 21;
const PARAMS = 176;

// the egg's field as skin.wgsl's body() has it (without the wobble), for finding the bricks near its surface
const WAVES = [
  [3.1, 1.2, -2.0, 0.02],
  [-1.7, 4.2, 2.3, 0.016],
  [4.6, -2.1, 1.1, 0.012],
  [-3.3, -1.4, 4.4, 0.012],
  [6.2, 3.0, -4.1, 0.008],
  [-5.1, 5.5, -2.7, 0.007],
  [2.2, -6.8, 5.0, 0.006],
  [7.7, 1.9, 6.1, 0.005],
];
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export function bodyDist(x: number, y: number, z: number, rx: number, ry0: number, rz: number, flat: number, lumps: number) {
  const ry = ry0 * (flat + (1 - flat) * sstep(-0.7 * ry0, 0.35 * ry0, y));
  const ax = x / rx,
    ay = y / ry,
    az = z / rz;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az),
    k1 = Math.sqrt((ax * ax) / (rx * rx) + (ay * ay) / (ry * ry) + (az * az) / (rz * rz)) || 1e-9;
  const l = Math.sqrt(x * x + y * y + z * z) || 1e-9;
  let lump = 0;
  for (let i = 0; i < 8; i++) {
    const w = WAVES[i];
    lump += Math.sin((x * w[0] + y * w[1] + z * w[2]) / l + i * 1.7) * w[3];
  }
  return (k0 * (k0 - 1)) / k1 - lump * lumps * (0.4 + 0.6 * sstep(-0.6, 0.6, y / l));
}

// a creature that builds its own parts of the field (alien.ts): cones in world space, each with its chain id, its blend
// with the other chains, its blend between its own cones, and where along it the skin is
// For a fine part kin is its group and how its group blends into the rest: group + blend (under 1).
// fine: not part of the mesh's field but of the matter marched inside it per pixel (march.ts); listed after the
// mesh's own in every brick
export type Emit = (ax: number, ay: number, az: number, ra: number, bx: number, by: number, bz: number, rb: number, id: number, k: number, kin: number, arc: number, fine?: boolean) => void;
export type SkinSource = { alien?: boolean; skinChains?(): Chain[]; skinCaps?(emit: Emit): void; wet?: number; lumps?: number };

export type Part = {
  chain: Chain;
  id: number;
  end: number;
  k0: number;
  k1: number;
  kin?: number; // blend between its own cones (0: plain union)
};

export class Skin {
  device: GPUDevice;
  geometry = new BufferGeometry();
  nodes: { pos: N; nrm: N; ao: N; skin: N; local: N; wet: N };
  g: Grid;
  thick: number; // cones thinner than this are left to the tubes
  slot: Int32Array;
  parts: Part[] = [];
  vbuf: StorageBufferAttribute;
  tbuf: StorageBufferAttribute;
  ind: IndirectStorageBufferAttribute;
  params = new ArrayBuffer(PARAMS);
  shift = [0, 0, 0]; // debug: moves the sampling grid, to see how much the picture depends on it
  capData = new Float32Array(MAXCAPS * 16);
  brickData = new Uint32Array(MAXBRICKS * 4);
  listData = new Uint32Array(MAXLIST);
  gpu!: {
    params: GPUBuffer;
    caps: GPUBuffer;
    bricks: GPUBuffer;
    lists: GPUBuffer;
    counter: GPUBuffer;
    read: GPUBuffer;
    pool: GPUBuffer;
  };
  pipes!: Record<"mapBricks" | "evalPoints" | "findCells" | "prep" | "makeVerts" | "makeQuads" | "finish", { pipe: GPUComputePipeline; group: GPUBindGroup }>;
  frame = 0;
  nBricks = 0;
  nCaps = 0;
  stats = { verts: 0, tris: 0, bricks: 0, caps: 0, list: 0 };
  // per brick, scratch
  bcount: Uint16Array;
  touched: number[] = [];
  colLo: Float32Array;
  colHi: Float32Array;
  poolOn = false;
  mark: Uint8Array;
  bands: boolean; // only bricks near some surface (fine grids, where the volume would be too many)
  near: Uint8Array;
  nearList: number[] = [];
  vis = new Int32Array(1 << 21); // each part's bricks this frame (brick << 1 | near its own surface)
  visOfs = new Int32Array(MAXCAPS + 1);
  dispatch!: GPUBuffer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  march: { caps: N; bricks: N; lists: N; map: N; grid: any; dims: any };
  nHull = 0; // caps of the mesh's own field; the rest are only marched
  fineData = new Float32Array(MAXCAPS * 16);
  passes = ["mapBricks", "evalPoints", "makeVerts", "makeQuads"]; // (to time them apart)
  bodyCache = { n: -1, r: [0, 0, 0], lumps: 1, list: new Int32Array(1 << 16) };

  constructor(renderer: WebGPURenderer, c: Creature & SkinSource, opts: { h?: number; thick?: number; size?: number[] } = {}) {
    const G = (this.g = grid(opts.h ?? 0.016, opts.size));
    this.thick = opts.thick ?? 0.05;
    const nb3 = (G.nx / B) * (G.ny / B) * (G.nz / B);
    this.slot = new Int32Array(nb3);
    this.bcount = new Uint16Array(nb3);
    this.mark = new Uint8Array(nb3);
    this.near = new Uint8Array(nb3);
    this.bands = !!c.alien;
    this.colLo = new Float32Array((G.nx / B) * (G.nz / B));
    this.colHi = new Float32Array((G.nx / B) * (G.nz / B));
    const THICK = this.thick;
    const backend = renderer.backend as unknown as {
      device: GPUDevice;
      get(o: unknown): { buffer: GPUBuffer };
    };
    this.device = backend.device;
    // which parts of which chains are thick enough for the field
    let id = 1;
    // an alien builds its legs itself; its free strands are chains like any
    if (c.alien)
      for (const ch of c.skinChains!()) {
        let end = 2;
        while (end < ch.n - 1 && ch.rad[end] >= THICK) end++;
        if (end >= 3) this.parts.push({ chain: ch, id: id++, end, k0: 0.05, k1: 0.02, kin: 0.006 });
      }
    for (const leg of c.alien ? [] : c.legs) {
      const ch = leg.chain;
      let end = 3;
      while (end < ch.n - 1 && end < 17 && ch.rad[end] >= THICK) end++;
      // a fat pod (many cones overlapping at every point) gets a plain union: a smooth one bulges at every joint
      this.parts.push({ chain: ch, id: id++, end, k0: 0.18, k1: 0.035, kin: ch.segs ? 0 : 0.012 });
      for (const b of leg.branches) {
        if (b.level !== 1 || b.rad[0] < THICK) continue;
        let e = 1;
        while (e < b.n - 1 && b.rad[e] >= THICK) e++;
        if (e >= 2) this.parts.push({ chain: b, id: id++, end: e, k0: 0.06, k1: 0.03 });
      }
    }

    // buffers three owns (so materials can read them), touched once by a compute so they exist on the GPU
    this.vbuf = new StorageBufferAttribute(new Float32Array(MAXV * 12), 4);
    this.tbuf = new StorageBufferAttribute(new Uint32Array(MAXT * 3), 1);
    this.ind = new IndirectStorageBufferAttribute(new Uint32Array([0, 1, 0, 0]), 1);
    const vs = storage(this.vbuf, "vec4", MAXV * 3);
    const ts = storage(this.tbuf, "uint", MAXT * 3);
    const is = storage(this.ind, "uint", 4);
    // and what the march inside the surface reads: the parts, the bricks, their lists, the brick map
    const capA = new StorageBufferAttribute(new Float32Array(MAXCAPS * 16), 4),
      brickA = new StorageBufferAttribute(new Uint32Array(MAXBRICKS * 4), 4),
      listA = new StorageBufferAttribute(new Uint32Array(MAXLIST), 1),
      mapA = new StorageBufferAttribute(new Uint32Array(nb3), 1);
    const cs = storage(capA, "vec4", MAXCAPS * 4),
      bs4 = storage(brickA, "uvec4", MAXBRICKS),
      ls = storage(listA, "uint", MAXLIST),
      ms = storage(mapA, "uint", nb3);
    renderer.compute(
      Fn(() => {
        vs.element(0).assign(vec4(0));
        ts.element(0).assign(0);
        is.element(0).assign(0);
        cs.element(0).assign(vec4(0));
        bs4.element(0).assign(T.uvec4(0));
        ls.element(0).assign(0);
        ms.element(0).assign(0);
      })().compute(1),
    );
    const vb = backend.get(this.vbuf).buffer,
      tb = backend.get(this.tbuf).buffer,
      ib = backend.get(this.ind).buffer;
    this.march = {
      caps: cs.toReadOnly(),
      bricks: bs4.toReadOnly(),
      lists: ls.toReadOnly(),
      map: ms.toReadOnly(),
      grid: uniform(new Vector4(G.ox, G.oy, G.oz, B * G.h)),
      dims: uniform(new Vector4(G.nx / B, G.ny / B, G.nz / B, 0)),
    };

    const d = this.device;
    const U = GPUBufferUsage;
    const buf = (size: number, usage: number) => d.createBuffer({ size, usage });
    const sdf = buf(MAXBRICKS * 729 * 4, U.STORAGE);
    const cellIdx = buf(MAXBRICKS * 512 * 4, U.STORAGE);
    const brickMap = backend.get(mapA).buffer;
    const cellList = buf(MAXV * 16, U.STORAGE);
    this.dispatch = buf(16, U.STORAGE | U.INDIRECT);
    this.gpu = {
      params: buf(PARAMS, U.UNIFORM | U.COPY_DST),
      caps: backend.get(capA).buffer,
      bricks: backend.get(brickA).buffer,
      lists: backend.get(listA).buffer,
      counter: buf(32, U.STORAGE | U.COPY_DST | U.COPY_SRC),
      read: buf(16, U.COPY_DST | U.MAP_READ),
      pool: buf(POOL.n * POOL.n * 8 + FILM.nx * FILM.ny * FILM.nz * 4, U.STORAGE | U.COPY_DST),
    };
    const module = d.createShaderModule({ code });
    const all: Record<number, GPUBuffer> = {
      0: this.gpu.params,
      1: this.gpu.caps,
      2: this.gpu.bricks,
      3: this.gpu.lists,
      4: sdf,
      5: cellIdx,
      6: this.gpu.counter,
      7: vb,
      8: tb,
      9: ib,
      10: this.gpu.pool,
      11: brickMap,
      12: cellList,
      13: this.dispatch,
    };
    const make = (entry: string, uses: number[]) => {
      const pipe = d.createComputePipeline({
        layout: "auto",
        compute: { module, entryPoint: entry },
      });
      const group = d.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: uses.map((b) => ({
          binding: b,
          resource: { buffer: all[b] },
        })),
      });
      return { pipe, group };
    };
    this.pipes = {
      mapBricks: make("mapBricks", [0, 2, 11]),
      evalPoints: make("evalPoints", [0, 1, 2, 3, 4, 5, 10]),
      findCells: make("findCells", [0, 2, 4, 6, 12]),
      prep: make("prep", [0, 6, 13]),
      makeVerts: make("makeVerts", [0, 1, 2, 3, 5, 6, 7, 10, 12]),
      makeQuads: make("makeQuads", [0, 2, 4, 5, 6, 8, 11]),
      finish: make("finish", [0, 6, 9]),
    };

    // the drawn mesh: vertices pulled from the buffers by index
    this.geometry.setDrawRange(0, MAXT * 3);
    this.geometry.setIndirect(this.ind);
    const base = ts.element(vertexIndex).mul(3);
    this.nodes = {
      pos: vs.element(base).xyz,
      nrm: varying(vs.element(base.add(1)).xyz, "vSkinN"),
      ao: varying(vs.element(base.add(1)).w, "vSkinAO"),
      skin: varying(vs.element(base.add(2)), "vSkinM"),
      local: varying(vs.element(base).xyz, "vSkinP"),
      wet: varying(vs.element(base).w, "vSkinWet"),
    };
  }

  // CPU side: cones and bricks
  melt?: Melt;
  update(c: Creature & SkinSource, nodeN: (ch: Chain, i: number, out: number[]) => void, m?: Melt) {
    const GRID = this.g;
    this.melt = m;
    const melting = !!m && m.t >= 0;
    const qi = new Quaternion().copy(c.q).invert();
    const v = new Vector3();
    const cd = this.capData;
    let n = 0;
    const toLocal = (x: number, y: number, z: number) => v.set(x - c.pos.x, y - c.pos.y, z - c.pos.z).applyQuaternion(qi);
    // body
    cd.set([c.bodyR.rx, c.bodyR.ry, c.bodyR.rz, BODY.flat, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0.1, 1, 0], 0);
    n = 1;
    // once eaten through, a cone is left out (eaten where its slumped ends came from)
    const ue = new Vector3();
    const eatAt = (o: number) => {
      m!.unsag(ue.set(cd[o], cd[o + 1], cd[o + 2]));
      return eaten(ue.x, ue.y, ue.z, m!.t, m!.yF, m!.yT);
    };
    const gone = (o: number) => melting && eatAt(o) > cd[o + 3] + 0.03 && eatAt(o + 4) > cd[o + 7] + 0.03;
    const nn = [0, 0, 0];
    for (const p of this.parts) {
      const ch = p.chain;
      for (let i = 0; i < p.end && n < MAXCAPS; i++) {
        const o = n * 16;
        toLocal(ch.draw[i * 3], ch.draw[i * 3 + 1], ch.draw[i * 3 + 2]);
        cd[o] = v.x;
        cd[o + 1] = v.y;
        cd[o + 2] = v.z;
        cd[o + 3] = ch.rad[i];
        toLocal(ch.draw[i * 3 + 3], ch.draw[i * 3 + 4], ch.draw[i * 3 + 5]);
        cd[o + 4] = v.x;
        cd[o + 5] = v.y;
        cd[o + 6] = v.z;
        cd[o + 7] = ch.rad[i + 1];
        nodeN(ch, i, nn);
        v.set(nn[0], nn[1], nn[2]).applyQuaternion(qi);
        cd[o + 8] = v.x;
        cd[o + 9] = v.y;
        cd[o + 10] = v.z;
        cd[o + 11] = ch.arc[i];
        cd[o + 12] = p.id;
        const u = Math.min(1, i / 16);
        cd[o + 13] = p.k0 + (p.k1 - p.k0) * u * u * (3 - 2 * u);
        cd[o + 14] = 0;
        cd[o + 15] = p.kin ?? 0.012;
        if (!gone(o)) n++;
      }
    }
    // the parts an alien builds itself
    let nf = 0;
    if (c.skinCaps) {
      const w = new Vector3();
      const fd = this.fineData;
      c.skinCaps((ax, ay, az, ra, bx, by, bz, rb, cid, k, kin, arc, fine) => {
        if (n + nf >= MAXCAPS) return;
        const cd = fine ? fd : this.capData;
        const o = (fine ? nf++ : n++) * 16;
        toLocal(ax, ay, az);
        cd[o] = v.x;
        cd[o + 1] = v.y;
        cd[o + 2] = v.z;
        cd[o + 3] = ra;
        w.copy(v);
        toLocal(bx, by, bz);
        cd[o + 4] = v.x;
        cd[o + 5] = v.y;
        cd[o + 6] = v.z;
        cd[o + 7] = rb;
        // a normal for the skin's coordinate round it: any one square to it
        w.sub(v).normalize();
        const up = Math.abs(w.y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const d = up[0] * w.x + up[1] * w.y + up[2] * w.z;
        const nx = up[0] - d * w.x,
          ny = up[1] - d * w.y,
          nz = up[2] - d * w.z;
        const nl = Math.hypot(nx, ny, nz) || 1;
        cd[o + 8] = nx / nl;
        cd[o + 9] = ny / nl;
        cd[o + 10] = nz / nl;
        cd[o + 11] = arc;
        cd[o + 12] = cid;
        cd[o + 13] = k;
        cd[o + 14] = 0;
        cd[o + 15] = kin;
      });
    }

    // the liquid: one particle a cap
    const s = melt.spacing;
    const R = 1.85 * s,
      Tq = 0.75;
    const rs = R * Math.sqrt(1 - Math.cbrt(Tq));
    const us = (rs * rs) / (R * R);
    const slope = 1 / ((3 * (1 - us) * (1 - us) * 2 * rs) / (R * R));
    const curve = (R - rs - Tq * slope) / (Tq * Tq);
    if (melting) {
      const L = m!.local;
      for (let i = 0; i < m!.nDraw && n < MAXCAPS; i++) {
        if (m!.weight[i] < 0.01) continue; // all in the pool (or not out yet)
        const o = n * 16;
        cd[o] = cd[o + 4] = L[i * 3];
        cd[o + 1] = cd[o + 5] = L[i * 3 + 1];
        cd[o + 2] = cd[o + 6] = L[i * 3 + 2];
        cd[o + 3] = cd[o + 7] = R;
        cd[o + 12] = 999;
        cd[o + 13] = 0.0;
        cd[o + 14] = 2;
        cd[o + 15] = m!.weight[i];
        n++;
      }
      // and the pool, one cap for all of it
      if (n < MAXCAPS) {
        const o = n * 16;
        cd.fill(0, o, o + 16);
        cd[o + 12] = 998;
        cd[o + 14] = 3;
        n++;
      }
      // and the film
      if (m!.filmOn && n < MAXCAPS) {
        const o = n * 16;
        cd.fill(0, o, o + 16);
        cd[o + 12] = 997;
        cd[o + 14] = 4;
        n++;
      }
    }
    // the fine parts after all the mesh's
    this.nHull = n;
    if (nf) {
      nf = Math.min(nf, MAXCAPS - n);
      this.capData.set(this.fineData.subarray(0, nf * 16), n * 16);
      n += nf;
    }
    this.nCaps = n;
    this.poolOn = melting;

    // bricks: count, then fill, caps in order so each list is grouped by chain
    const { h, ox, oy, oz } = GRID;
    const bx = GRID.nx / B,
      by = GRID.ny / B,
      bz = GRID.nz / B;
    const bs = B * h;
    const half = bs * 0.5 * Math.sqrt(3);
    const cnt = this.bcount;
    for (const t of this.touched) cnt[t] = 0;
    this.touched.length = 0;
    const sy = melting ? m!.sy : 1,
      wide = 1 + (melting ? m!.sagB : 0),
      yF = m?.yF ?? 0;
    const ub = new Vector3();
    const visit = (k: number, fn: (b: number, core: boolean) => void) => {
      const o = k * 16;
      if (cd[o + 14] === 2) {
        // a drop: the bricks its kernel reaches, plainly
        const px = cd[o],
          py = cd[o + 1],
          pz = cd[o + 2];
        const r = cd[o + 3] + 2 * h,
          rr = (r + half) * (r + half);
        const i0 = Math.max(0, Math.floor((px - r - ox) / bs)),
          i1 = Math.min(bx - 1, Math.floor((px + r - ox) / bs));
        const j0 = Math.max(0, Math.floor((py - r - oy) / bs)),
          j1 = Math.min(by - 1, Math.floor((py + r - oy) / bs));
        const k0 = Math.max(0, Math.floor((pz - r - oz) / bs)),
          k1 = Math.min(bz - 1, Math.floor((pz + r - oz) / bs));
        for (let kk = k0; kk <= k1; kk++) {
          const dz = oz + (kk + 0.5) * bs - pz;
          for (let j = j0; j <= j1; j++) {
            const dy = oy + (j + 0.5) * bs - py;
            for (let i = i0; i <= i1; i++) {
              const dx = ox + (i + 0.5) * bs - px;
              if (dx * dx + dy * dy + dz * dz <= rr) fn(i + bx * (j + by * kk), true);
            }
          }
        }
        return;
      }
      if (cd[o + 14] === 4) {
        // the film: bricks over cells with some liquid
        const F = FILM,
          g = m!.film,
          b = m!.filmBox,
          sl = F.nx * F.ny;
        const mk = this.mark;
        const list: number[] = [];
        for (let kk = b[0]; kk <= b[1]; kk++)
          for (let j = b[4]; j <= b[5]; j++)
            for (let i = b[2]; i <= b[3]; i++) {
              if (g[i + F.nx * j + sl * kk] < 0.02) continue;
              const x = F.ox + (i + 0.5) * F.c,
                y = F.oy + (j + 0.5) * F.c,
                z = F.oz + (kk + 0.5) * F.c;
              for (let dz = -1; dz <= 1; dz += 2)
                for (let dy = -1; dy <= 1; dy += 2)
                  for (let dx = -1; dx <= 1; dx += 2) {
                    const bi = Math.floor((x + dx * F.c - ox) / bs),
                      bj = Math.floor((y + dy * F.c - oy) / bs),
                      bk = Math.floor((z + dz * F.c - oz) / bs);
                    if (bi < 0 || bj < 0 || bk < 0 || bi >= bx || bj >= by || bk >= bz) continue;
                    const id = bi + bx * (bj + by * bk);
                    if (!mk[id]) {
                      mk[id] = 1;
                      list.push(id);
                    }
                  }
            }
        for (const id of list) {
          mk[id] = 0;
          fn(id, true);
        }
        return;
      }
      if (cd[o + 14] === 3) {
        // the pool: the columns of bricks over cells with some layer, as high as it is
        const pm = m!.poolMap,
          N = POOL.n,
          pc = POOL.size / N;
        const cl = this.colLo,
          ch = this.colHi;
        cl.fill(1e9);
        ch.fill(-1e9);
        for (let kk = 0; kk < N; kk++)
          for (let i = 0; i < N; i++) {
            const g = i + N * kk;
            if (pm[g * 2 + 1] < -0.003) continue;
            const x = -POOL.size / 2 + (i + 0.5) * pc,
              z = -POOL.size / 2 + (kk + 0.5) * pc;
            const ylo = pm[g * 2] - 0.05,
              yhi = pm[g * 2] + Math.max(0, pm[g * 2 + 1]) + 0.05;
            const i0 = Math.max(0, Math.floor((x - pc - ox) / bs)),
              i1 = Math.min(bx - 1, Math.floor((x + pc - ox) / bs));
            const k0 = Math.max(0, Math.floor((z - pc - oz) / bs)),
              k1 = Math.min(bz - 1, Math.floor((z + pc - oz) / bs));
            for (let c2 = k0; c2 <= k1; c2++)
              for (let c1 = i0; c1 <= i1; c1++) {
                const cc = c1 + bx * c2;
                if (ylo < cl[cc]) cl[cc] = ylo;
                if (yhi > ch[cc]) ch[cc] = yhi;
              }
          }
        for (let c2 = 0; c2 < bz; c2++)
          for (let c1 = 0; c1 < bx; c1++) {
            const cc = c1 + bx * c2;
            if (ch[cc] < cl[cc]) continue;
            const j0 = Math.max(0, Math.floor((cl[cc] - oy) / bs)),
              j1 = Math.min(by - 1, Math.floor((ch[cc] - oy) / bs));
            for (let j = j0; j <= j1; j++) fn(c1 + bx * (j + by * c2), true);
          }
        return;
      }
      let lo: number[], hi: number[];
      const body = cd[o + 14] === 1;
      if (body && melting && m!.t > m!.tEnd) return;
      // a marched part also carries its group's blend into the rest (march.ts): where that fills in, the part is
      // within 1.25 of it
      const rk = k >= this.nHull ? 1.25 * (cd[o + 15] - Math.floor(cd[o + 15])) : 0;
      const mg = Math.max(cd[o + 13], rk) + 2 * h;
      // a smooth union moves the surface by at most a quarter of its blend: a brick further than that (and its own
      // half diagonal) from the part's own surface holds none of it
      // (the group's blend only widens how far the part is listed, not which bricks count as near a surface)
      const band = half + 0.012 + 0.25 * cd[o + 13];
      if (body) {
        const r = Math.max(cd[0], cd[1], cd[2]) * 1.08 + 0.06 + mg;
        // slumped: lower, wider
        lo = [-r * wide, yF + (-r - yF) * sy, -r * wide];
        hi = [r * wide, yF + (r - yF) * sy, r * wide];
      } else {
        const r = Math.max(cd[o + 3], cd[o + 7]) + mg;
        lo = [Math.min(cd[o], cd[o + 4]) - r, Math.min(cd[o + 1], cd[o + 5]) - r, Math.min(cd[o + 2], cd[o + 6]) - r];
        hi = [Math.max(cd[o], cd[o + 4]) + r, Math.max(cd[o + 1], cd[o + 5]) + r, Math.max(cd[o + 2], cd[o + 6]) + r];
      }
      if (body && bands) {
        // the egg's bricks only change as it squashes: kept until its radii move by more than the band has to spare
        const bc = this.bodyCache;
        if (bc.n >= 0 && Math.abs(bc.r[0] - cd[0]) + Math.abs(bc.r[1] - cd[1]) + Math.abs(bc.r[2] - cd[2]) < 0.006 && bc.lumps === (c.lumps ?? 1)) {
          for (let e = 0; e < bc.n; e++) fn(bc.list[e] >> 1, (bc.list[e] & 1) === 1);
          return;
        }
        bc.n = 0;
        bc.r = [cd[0], cd[1], cd[2]];
        bc.lumps = c.lumps ?? 1;
        const keep = fn;
        fn = (b: number, core: boolean) => {
          if (bc.n < bc.list.length) bc.list[bc.n++] = (b << 1) | (core ? 1 : 0);
          keep(b, core);
        };
        // coarse to fine: groups of 4^3 bricks first, only those that may hold some of the band looked into
        const I0 = Math.max(0, Math.floor((lo[0] - ox) / bs)) >> 2,
          I1 = Math.min(bx - 1, Math.floor((hi[0] - ox) / bs)) >> 2;
        const J0 = Math.max(0, Math.floor((lo[1] - oy) / bs)) >> 2,
          J1 = Math.min(by - 1, Math.floor((hi[1] - oy) / bs)) >> 2;
        const K0 = Math.max(0, Math.floor((lo[2] - oz) / bs)) >> 2,
          K1 = Math.min(bz - 1, Math.floor((hi[2] - oz) / bs)) >> 2;
        const Hs = 4 * half * 1.25;
        for (let KK = K0; KK <= K1; KK++)
          for (let JJ = J0; JJ <= J1; JJ++)
            for (let II = I0; II <= I1; II++) {
              const dS = bodyDist(ox + (II * 4 + 2) * bs, oy + (JJ * 4 + 2) * bs, oz + (KK * 4 + 2) * bs, cd[0], cd[1], cd[2], cd[3], c.lumps ?? 1);
              if (dS < -band - Hs || dS > half + mg + Hs) continue;
              for (let kk = KK * 4; kk < Math.min(bz, KK * 4 + 4); kk++)
                for (let j = JJ * 4; j < Math.min(by, JJ * 4 + 4); j++)
                  for (let i = II * 4; i < Math.min(bx, II * 4 + 4); i++) {
                    const dB = bodyDist(ox + (i + 0.5) * bs, oy + (j + 0.5) * bs, oz + (kk + 0.5) * bs, cd[0], cd[1], cd[2], cd[3], c.lumps ?? 1);
                    if (dB < -band - 0.006 || dB > half + mg + 0.006) continue;
                    // (cached with its band: the body's blend radius does not change)
                    fn(i + bx * (j + by * kk), dB < band + 0.006);
                  }
            }
        return;
      }
      const i0 = Math.max(0, Math.floor((lo[0] - ox) / bs)),
        i1 = Math.min(bx - 1, Math.floor((hi[0] - ox) / bs));
      const j0 = Math.max(0, Math.floor((lo[1] - oy) / bs)),
        j1 = Math.min(by - 1, Math.floor((hi[1] - oy) / bs));
      const k0 = Math.max(0, Math.floor((lo[2] - oz) / bs)),
        k1 = Math.min(bz - 1, Math.floor((hi[2] - oz) / bs));
      for (let kk = k0; kk <= k1; kk++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const cx = ox + (i + 0.5) * bs,
              cy = oy + (j + 0.5) * bs,
              cz = oz + (kk + 0.5) * bs;
            let core = true;
            if (body && bands) {
              // the surface can only be near its own band; the band out to its blend only matters where something
              // else's surface is (and the inside, where nothing shows, not at all)
              const dB = bodyDist(cx, cy, cz, cd[0], cd[1], cd[2], cd[3], c.lumps ?? 1);
              if (dB < -band || dB > half + mg) continue;
              core = dB < band;
            } else if (body) {
              // only the shell of the egg (looked for where the slumped flesh came from, the brick as big there)
              if (melting) m!.unsag(ub.set(cx, cy, cz));
              else ub.set(cx, cy, cz);
              const rx = ub.x,
                ry = ub.y,
                rz = ub.z;
              const e = Math.hypot(rx / cd[0], ry / (cd[1] * (ry < 0 ? BODY.flat : 1)), rz / cd[2]);
              const dist = (e - 1) * Math.min(cd[0], cd[1] * BODY.flat, cd[2]);
              const hr = half / sy;
              if (Math.abs(dist) > hr + mg + 0.08 && dist < 0) continue;
              if (dist > hr + mg + 0.08) continue;
            } else {
              // distance from the brick's centre to the cone's axis
              const ax = cd[o],
                ay = cd[o + 1],
                az = cd[o + 2];
              const ex = cd[o + 4] - ax,
                ey = cd[o + 5] - ay,
                ez = cd[o + 6] - az;
              const l2 = ex * ex + ey * ey + ez * ez || 1;
              const t = Math.min(1, Math.max(0, ((cx - ax) * ex + (cy - ay) * ey + (cz - az) * ez) / l2));
              const qx = cx - ax - ex * t,
                qy = cy - ay - ey * t,
                qz = cz - az - ez * t;
              const dd = Math.sqrt(qx * qx + qy * qy + qz * qz);
              if (bands) {
                const d = dd - (cd[o + 3] + (cd[o + 7] - cd[o + 3]) * t);
                if (d < -band || d > mg + half) continue;
                // that was the brick as a ball; as the box it is, it is often out of reach after all (a thin strand
                // is listed in a third fewer bricks). Measured at a few places along the part, and let off by what
                // could lie between them
                if (d > mg) {
                  const hb = bs / 2;
                  let near = 1e9;
                  for (let q = 0; q < 4; q++) {
                    const u = q === 0 ? t : (q - 1) / 2;
                    const px = Math.max(Math.abs(ax + ex * u - cx) - hb, 0),
                      py = Math.max(Math.abs(ay + ey * u - cy) - hb, 0),
                      pz = Math.max(Math.abs(az + ez * u - cz) - hb, 0);
                    near = Math.min(near, Math.sqrt(px * px + py * py + pz * pz) - (cd[o + 3] + (cd[o + 7] - cd[o + 3]) * u));
                  }
                  if (near > mg + Math.sqrt(l2) / 4) continue;
                }
                core = d < band;
                // a group's broad blend only meets the body near the body: further out only its own reach counts
                if (rk > cd[o + 13] && d > cd[o + 13] + 2 * h + 2 * half && bodyDist(cx, cy, cz, cd[0], cd[1], cd[2], cd[3], c.lumps ?? 1) > rk + half) continue;
              } else if (dd > Math.max(cd[o + 3], cd[o + 7]) + mg + half) continue;
            }
            fn(i + bx * (j + by * kk), core);
          }
    };
    // banded (alien): first the bricks some surface is near, then every part that reaches into those
    const bands = this.bands && !melting;
    const near = this.near;
    for (const b of this.nearList) near[b] = 0;
    this.nearList.length = 0;
    // every part's bricks found once, then counted and filled from the list
    const V = this.vis,
      vo = this.visOfs;
    let ne = 0;
    for (let k = 0; k < n; k++) {
      vo[k] = ne;
      visit(k, (b, core) => {
        if (ne < V.length) V[ne++] = (b << 1) | (core ? 1 : 0);
      });
    }
    vo[n] = ne;
    if (bands)
      for (let e = 0; e < ne; e++) {
        const b = V[e] >> 1;
        if (V[e] & 1 && !near[b]) {
          near[b] = 1;
          this.nearList.push(b);
        }
      }
    for (let e = 0; e < ne; e++) {
      const b = V[e] >> 1;
      if (bands && !(V[e] & 1) && !near[b]) continue;
      if (cnt[b] === 0) this.touched.push(b);
      cnt[b]++;
    }
    // offsets
    let total = 0;
    const bd = this.brickData;
    let nb = 0;
    for (const b of this.touched) {
      if (nb >= MAXBRICKS) break;
      const i = b % bx,
        j = Math.floor(b / bx) % by,
        kk = Math.floor(b / (bx * by));
      bd[nb * 4] = i | (j << 10) | (kk << 20);
      bd[nb * 4 + 1] = total;
      bd[nb * 4 + 2] = 0;
      bd[nb * 4 + 3] = 0;
      total += cnt[b];
      this.slot[b] = nb;
      nb++;
    }
    const slot = this.slot;
    const fill = this.listData;
    for (let k = 0; k < n; k++)
      for (let e = vo[k]; e < vo[k + 1]; e++) {
        const b = V[e] >> 1;
        if (bands && !(V[e] & 1) && !near[b]) continue;
        const s = slot[b];
        if (s >= nb) continue;
        const at = bd[s * 4 + 1] + bd[s * 4 + 2];
        if (at < MAXLIST) fill[at] = k;
        bd[s * 4 + 2]++;
        if (k >= this.nHull) bd[s * 4 + 3]++;
      }
    // z: how many of a brick's list are the mesh's (the first), w: how many after them are only marched
    for (let s = 0; s < nb; s++) bd[s * 4 + 2] -= bd[s * 4 + 3];
    this.nBricks = nb;
    this.stats.bricks = nb;
    this.stats.caps = n;
    this.stats.list = total;

    // the stamp the brick map is read by (never 0, which an unwritten entry has)
    this.frame = (this.frame % 65535) + 1;
    this.march.dims.value.w = this.frame;
    const pf = new Float32Array(this.params),
      pu = new Uint32Array(this.params);
    pf.set([ox + this.shift[0], oy + this.shift[1], oz + this.shift[2], h], 0);
    pu.set([GRID.nx, GRID.ny, GRID.nz, this.frame], 4);
    const rowThreads = 65535 * 64;
    pu.set([nb, MAXV, MAXT, rowThreads], 8);
    pf.set([c.jig.x, c.jig.y, c.jig.z, 1 + 0.012 * Math.sin(c.time * 1.4)], 12);
    // the ground as a plane in the body's frame
    const gn = [0, 1, 0];
    groundNormal(c.pos.x, c.pos.z, gn);
    const nl = new Vector3(gn[0], gn[1], gn[2]).applyQuaternion(qi);
    const gl = new Vector3(0, ground(c.pos.x, c.pos.z) - c.pos.y, 0).applyQuaternion(qi);
    pf.set([nl.x, nl.y, nl.z, nl.dot(gl)], 16);
    pf.set([melting ? m!.t : -1, m?.yF ?? 0, m?.yT ?? 1, melting ? 1 : 0], 20);
    pf.set([melt.spread, melt.noise, melt.rate, melt.accel], 24);
    pf.set([1 / (R * R), Tq, slope, curve], 28);
    pf.set([rs, R - rs, 0.045, sy], 32);
    pf.set([sy, melting ? m!.sagB : 0, m?.Rb ?? 1, 0], 36);
    pf.set([c.wet ?? 0, c.lumps ?? 1, 0, 0], 40);
  }

  // GPU side: build
  build() {
    const d = this.device,
      q = d.queue;
    q.writeBuffer(this.gpu.params, 0, this.params);
    q.writeBuffer(this.gpu.caps, 0, this.capData, 0, this.nCaps * 16);
    q.writeBuffer(this.gpu.bricks, 0, this.brickData, 0, this.nBricks * 4);
    q.writeBuffer(this.gpu.lists, 0, this.listData, 0, Math.min(MAXLIST, this.stats.list));
    q.writeBuffer(this.gpu.counter, 0, new Uint32Array(8));
    if (this.poolOn && this.melt) {
      const m = this.melt;
      q.writeBuffer(this.gpu.pool, 0, m.poolMap);
      // the film, only the slab of it in use
      const b = m.filmBox,
        sl = FILM.nx * FILM.ny;
      if (m.filmOn) q.writeBuffer(this.gpu.pool, POOL.n * POOL.n * 8 + b[0] * sl * 4, m.film, b[0] * sl, (b[1] - b[0] + 1) * sl);
    }
    const enc = d.createCommandEncoder();
    const pass = enc.beginComputePass();
    const run = (name: keyof typeof this.pipes, threads: number) => {
      const p = this.pipes[name];
      pass.setPipeline(p.pipe);
      pass.setBindGroup(0, p.group);
      const groups = Math.ceil(threads / 64);
      if (groups <= 65535) pass.dispatchWorkgroups(Math.max(1, groups));
      else pass.dispatchWorkgroups(65535, Math.ceil(groups / 65535));
    };
    if (this.nBricks > 0) {
      const on = this.passes;
      if (on.includes("mapBricks")) run("mapBricks", this.nBricks);
      if (on.includes("evalPoints")) run("evalPoints", this.nBricks * 729);
      if (on.includes("makeVerts")) {
        run("findCells", this.nBricks * 512);
        run("prep", 1);
        pass.setPipeline(this.pipes.makeVerts.pipe);
        pass.setBindGroup(0, this.pipes.makeVerts.group);
        pass.dispatchWorkgroupsIndirect(this.dispatch, 0);
      }
      if (on.includes("makeQuads")) run("makeQuads", this.nBricks * 512);
    }
    pass.setPipeline(this.pipes.finish.pipe);
    pass.setBindGroup(0, this.pipes.finish.group);
    pass.dispatchWorkgroups(1);
    pass.end();
    q.submit([enc.finish()]);
  }

  // how many vertices and triangles were made (for checks)
  async count() {
    const d = this.device;
    const enc = d.createCommandEncoder();
    enc.copyBufferToBuffer(this.gpu.counter, 0, this.gpu.read, 0, 16);
    d.queue.submit([enc.finish()]);
    await this.gpu.read.mapAsync(GPUMapMode.READ);
    const a = new Uint32Array(this.gpu.read.getMappedRange().slice(0));
    this.gpu.read.unmap();
    this.stats.verts = a[2];
    this.stats.tris = a[3];
    return { ...this.stats, rawVerts: a[0], rawTris: a[1] };
  }
}
