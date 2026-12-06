// The city's plan: what stands on each 20 m lot. Blocks are 100 m apart with 20 m streets, 4 x 4 lots a block. Lots
// pair up front to back into parcels that face a street (houses take a parcel: house in front, yard and pool behind).
// Districts by distance from downtown (around the whale's towers) and from the coast (out past downtown, the far side
// from the first swap point, so the sea is on the horizon behind the shadow whale and never under its towers).
import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType } from "three/webgpu";

export const BLOCK = 100;
export const STREET = 20;
export const LOT = 20;

export const K = { open: 0, house: 1, yard: 2, shop: 3, flats: 4, office: 5, tower: 6, park: 7, parking: 8, plaza: 9, mural: 10, ring: 11, court: 12 } as const;
// ring: a lot in the ring of buildings round an Eixample block (built by city/blocks.ts, h the most its parcels may
// rise, sub its floors); court: the courtyard inside the ring

export type Lot = {
  x: number;
  z: number;
  cx: number; // cell index in the plan's grid
  cz: number;
  kind: number;
  seed: number;
  h: number; // planned height
  sub: number; // which variant of its kind
  face: number; // houses: +1 faces +z, -1 faces -z
  pool: number;
  deep: number; // 1: a building over both lots of the parcel (this is the front one), 2: the covered back lot
  coast: number; // signed distance to the shore (positive out to sea)
  down: number; // distance from downtown's centre
};

export type PlanOpts = {
  centre: [number, number]; // in blocks
  nb: number; // blocks each way
  downtown: [number, number]; // x, z
  seaDir: [number, number]; // unit, from downtown out to sea
  coastAt: number; // m from downtown to the shore
  heroStreet: number;
  heroX: number;
  corridor: { z: number; x0: number; x1: number; half: number; cap: number }; // kept low under the flight
};

// the shore: a line across seaDir, waved
export function coastFn(o: PlanOpts) {
  const [dx, dz] = o.downtown;
  const [nx, nz] = o.seaDir;
  return (x: number, z: number) => {
    const px = x - dx;
    const pz = z - dz;
    const along = -px * nz + pz * nx;
    return px * nx + pz * nz - o.coastAt - 70 * Math.sin(along * 0.0021 + 0.7) - 28 * Math.sin(along * 0.0063 + 2.1);
  };
}

export function makePlan(o: PlanOpts) {
  const [cbx, cbz] = o.centre;
  const NB = o.nb;
  const N = NB * 8; // cells each way
  const bx0 = cbx - NB;
  const bz0 = cbz - NB;
  const coast = coastFn(o);
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const lots: Lot[] = [];
  const grid: Lot[] = new Array(N * N);
  const mBlock = Math.floor(o.heroX / BLOCK);
  // whole blocks that are something else than housing: a few parks, a few with modern slabs and offices
  for (let bx = bx0; bx < cbx + NB; bx++)
    for (let bz = bz0; bz < cbz + NB; bz++) {
      const B: Lot[][] = [];
      for (let i = 0; i < 4; i++) {
        B.push([]);
        for (let j = 0; j < 4; j++) {
          const x = bx * BLOCK + STREET / 2 + LOT * (i + 0.5);
          const z = bz * BLOCK + STREET / 2 + LOT * (j + 0.5);
          // face: which street the lot is on (houses' old meaning kept: +1 faces +z, -1 faces -z)
          B[i].push({ x, z, cx: (bx - bx0) * 4 + i, cz: (bz - bz0) * 4 + j, kind: K.open, seed: rnd(), h: 0, sub: 0, face: j >= 2 ? 1 : -1, pool: 0, deep: 0, coast: coast(x, z), down: Math.hypot(x - o.downtown[0], z - o.downtown[1]) });
        }
      }
      const all = B.flat();
      const dmin = Math.min(...all.map((L) => L.down));
      const cmax = Math.max(...all.map((L) => L.coast));
      const r = rnd();
      const assign = (L: Lot, kind: number, h: number, sub = 0) => {
        L.kind = kind;
        L.h = h;
        L.sub = sub;
      };
      const ring = (i: number, j: number) => i === 0 || i === 3 || j === 0 || j === 3;
      // along the coast from downtown's line, for the beachfront towers
      const [nx, nz] = o.seaDir;
      const bcx = bx * BLOCK + BLOCK / 2 - o.downtown[0];
      const bcz = bz * BLOCK + BLOCK / 2 - o.downtown[1];
      const alongShore = Math.abs(-bcx * nz + bcz * nx);
      const onHero = bz === o.heroStreet - 1 && bx === mBlock;
      if (dmin < 360 && !onHero) {
        // downtown: free-standing towers on their lots, offices, plazas with pools between them (Benidorm)
        for (const L of all) {
          if (L.coast > -28) continue;
          const q = rnd();
          const fall = Math.exp(-L.down / 260);
          if (q < 0.5) assign(L, K.tower, 45 + 40 * rnd() + 230 * fall * Math.pow(rnd(), 2.0), Math.floor(rnd() * 5));
          else if (q < 0.7) assign(L, K.office, 24 + 50 * rnd(), Math.floor(rnd() * 2));
          else {
            assign(L, K.plaza, 0);
            L.pool = rnd() < 0.4 ? 1 : 0;
          }
        }
      } else if (cmax > -200 && alongShore < 1500 && !onHero) {
        // the beachfront: a line of tall white towers facing the sea, lower and sparser away from downtown
        const fade = Math.max(0, 1 - alongShore / 1500);
        for (const L of all) {
          if (L.coast > -28) continue;
          const q = rnd();
          const front = L.coast > -110;
          if (q < (front ? 0.55 : 0.35)) assign(L, K.tower, 30 + (40 + 110 * fade) * Math.pow(rnd(), 0.8), 5 + Math.floor(rnd() * 3));
          else if (q < 0.72) assign(L, K.flats, 14 + 18 * rnd());
          else {
            assign(L, K.plaza, 0);
            L.pool = rnd() < 0.5 ? 1 : 0;
          }
        }
      } else if (cmax > -28) {
        // blocks the shore cuts: low beach buildings on what is left
        for (const L of all) if (L.coast < -40) assign(L, K.flats, 10 + 10 * rnd());
      } else if (r < 0.03 && !onHero) {
        for (const L of all) assign(L, K.park, 0);
      } else if (r < 0.07 && !onHero) {
        // a block of the sixties: slabs of flats and an office or two, open ground between
        for (const L of all) {
          const q = rnd();
          if (q < 0.45) assign(L, K.flats, 16 + 22 * rnd());
          else if (q < 0.6) assign(L, K.office, 20 + 30 * rnd(), Math.floor(rnd() * 2));
          else assign(L, K.plaza, 0);
        }
      } else {
        // the Eixample: a ring of buildings round each block, a courtyard inside; floors fewer away from downtown
        const floors = dmin < 900 ? 7 + Math.floor(rnd() * 2) : dmin < 1500 ? 6 + Math.floor(rnd() * 2) : 5 + Math.floor(rnd() * 2);
        const hMax = 4.6 + (floors + 1) * 3.15 + 1.6; // a floor of slack: parcels vary
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 4; j++) {
            const L = B[i][j];
            if (ring(i, j)) {
              assign(L, K.ring, hMax, floors);
              // now and then a tower of the seventies on a corner, nearer downtown
              const corner = (i === 0 || i === 3) && (j === 0 || j === 3);
              if (corner && dmin < 800 && rnd() < 0.05) assign(L, K.tower, 50 + 30 * rnd(), Math.floor(rnd() * 5));
            } else assign(L, K.court, 0, floors);
          }
        // the mural's block: its row on the hero's street is a market hall, whose long street wall takes the painting;
        // the courtyard behind it is the market's roof
        if (onHero) {
          for (let i = 0; i < 4; i++) {
            assign(B[i][3], K.mural, 14 + 2 * rnd());
            if (i === 1 || i === 2) assign(B[i][2], K.court, 0, floors);
          }
        }
      }
      for (const L of all) {
        lots.push(L);
        grid[L.cx * N + L.cz] = L;
      }
    }

  // the plan as a texture the ground reads: kind, seed, flags (pool, face, deep), coast
  const data = new Uint8Array(N * N * 4);
  const tex = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  tex.magFilter = tex.minFilter = NearestFilter;
  const write = () => {
    for (const L of lots) {
      const k = (L.cz * N + L.cx) * 4;
      data[k] = L.kind * 16;
      data[k + 1] = Math.floor(L.seed * 255);
      data[k + 2] = (L.pool ? 1 : 0) + (L.face > 0 ? 2 : 0) + (L.deep ? 4 : 0) + (L.h > 0 ? 8 : 0);
      data[k + 3] = Math.min(255, Math.floor(L.h));
    }
    tex.needsUpdate = true;
  };
  write();
  return { lots, grid, N, bx0, bz0, tex, write, coast };
}
