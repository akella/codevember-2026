// The masonry and the way round it, as plain numbers: used by the page (to build what is drawn) and by the worker
// (to know where stone is when it works out the light, and where clouds may not go).
//
// The eye is orthographic and fixed, up the diagonal (1, t, 1). Two flights climb away from it, the first along -z
// (up to the right in the picture), the second along -x (up to the left); two level bridges come back toward it,
// along +z and +x. A level walk toward the eye goes down the picture, so the four close: the end of the second
// bridge stands SLIDE x (1, t, 1) from the foot of the first flight, on the same line of sight, nearer and higher.
// He steps from one to the other there and has climbed two flights to where he started.

export const TREAD = 0.3;
export const RISE = 0.15;
export const WID = 2.4; // of flights, bridges and landings
export const STEPS = 16; // risers a flight
export const SLIDE = 4.8; // m along x and z between the two ends of the way (a whole number of treads)
export const DEEP = -22; // where the piers end, far below the clouds' tops
export const TURN = 0.7; // the radius he turns a corner with: makes a corner 7 treads long

const H = STEPS * RISE;
const RUN = (STEPS - 1) * TREAD;
const HALF = WID / 2;
const LEG = HALF + RUN + HALF;
// what the eye's height over the diagonal has to be for the two ends to line up
export const VIEW_T = (2 * H) / SLIDE;

export type V3 = [number, number, number];
export const K: V3[] = [
  [0, 0, 0],
  [0, H, -LEG],
  [-LEG, 2 * H, -LEG],
  [-LEG, 2 * H, SLIDE],
  [SLIDE, 2 * H, SLIDE],
];

// ---- stone: boxes [x0, y0, z0, x1, y1, z1], and walls with arches through them ----
export type Box = [number, number, number, number, number, number];
export type ArchWall = { along: "x" | "z"; a0: number; a1: number; b0: number; b1: number; top: number; arches: { c: number; hw: number; spring: number }[] };
export const boxes: Box[] = [];
export const walls: ArchWall[] = [];

const pier = (c: V3, top = c[1]) => boxes.push([c[0] - HALF, DEEP, c[2] - HALF, c[0] + HALF, top, c[2] + HALF]);
// the first flight, along -z from the edge of the landing at K0
for (let i = 1; i < STEPS; i++) boxes.push([-HALF, DEEP, -HALF - i * TREAD, HALF, i * RISE, -HALF - (i - 1) * TREAD]);
pier(K[0]); // (its own foot: behind the near landing in the picture)
pier(K[1]);
// the second, along -x from the landing at K1
for (let i = 1; i < STEPS; i++) boxes.push([-HALF - i * TREAD, DEEP, K[1][2] - HALF, -HALF - (i - 1) * TREAD, H + i * RISE, K[1][2] + HALF]);
pier(K[2]);
pier(K[3]);
pier(K[4]);
// the two bridges: walls down into the clouds with tall arches through them
{
  const span = (n: number, l0: number, l1: number) => {
    const out = [];
    const each = (l1 - l0) / n;
    for (let i = 0; i < n; i++) out.push({ c: l0 + each * (i + 0.5), hw: each / 2 - 0.55, spring: 2 * H - 1.1 - (each / 2 - 0.55) });
    return out;
  };
  walls.push({ along: "z", a0: K[2][2] + HALF, a1: K[3][2] - HALF, b0: K[2][0] - HALF, b1: K[2][0] + HALF, top: 2 * H, arches: span(2, K[2][2] + HALF, K[3][2] - HALF) });
  walls.push({ along: "x", a0: K[3][0] + HALF, a1: K[4][0] - HALF, b0: K[3][2] - HALF, b1: K[3][2] + HALF, top: 2 * H, arches: span(2, K[3][0] + HALF, K[4][0] - HALF) });
}
// the tower the second flight climbs to: a door at the landing, a window high up
export const tower = { x0: K[2][0] - HALF - 3.3, x1: K[2][0] - HALF, z0: K[2][2] - 1.65, z1: K[2][2] + 1.65, top: 2 * H + 8 };
boxes.push([tower.x0, DEEP, tower.z0, tower.x1 - 0.9, tower.top, tower.z1]); // (its body, behind the wall the holes are in)
walls.push({ along: "z", a0: tower.z0, a1: tower.z1, b0: tower.x1 - 0.9, b1: tower.x1, top: tower.top, arches: [] });
export const niches = [
  { z0: K[2][2] - 0.6, z1: K[2][2] + 0.6, y0: 2 * H, y1: 2 * H + 2.5, arch: true }, // door
  { z0: K[2][2] - 0.45, z1: K[2][2] + 0.45, y0: 2 * H + 4.4, y1: 2 * H + 6.4, arch: false }, // window
];
// two pieces that stand apart: a block with a short flight to the right, a platform low on the left
{
  const bx = 6.3;
  const bz = -9.3;
  boxes.push([bx - 1.5, DEEP, bz - 1.5, bx + 1.5, -0.9, bz + 1.5]);
  for (let i = 1; i <= 6; i++) boxes.push([bx - 1.5, DEEP, bz + 1.5 + (i - 1) * TREAD, bx + 0.3, -0.9 - i * RISE, bz + 1.5 + i * TREAD]);
  boxes.push([bx - 1.5, DEEP, bz + 1.5 + 6 * TREAD, bx + 1.5, -0.9 - 7 * RISE, bz + 1.5 + 6 * TREAD + 1.8]);
  const cx = -4.2;
  const cz = 12.6;
  boxes.push([cx - 1.8, DEEP, cz - 1.2, cx + 1.8, -3.0, cz + 1.2]);
  for (let i = 1; i <= 5; i++) boxes.push([cx + 1.8 + (i - 1) * TREAD, DEEP, cz - 1.2, cx + 1.8 + i * TREAD, -3.0 - i * RISE, cz + 0.6]);
  boxes.push([cx - 3.0, DEEP, cz - 1.2, cx - 1.8, -1.8, cz + 0.3]);
}

// and one more, far off: a block, a flight down from it toward the eye, a landing
{
  const piece = (bx: number, bz: number, top: number, n: number, axis: 0 | 1) => {
    boxes.push([bx - 1.5, DEEP, bz - 1.5, bx + 1.5, top, bz + 1.5]);
    for (let i = 1; i <= n; i++) {
      const a0 = 1.5 + (i - 1) * TREAD;
      boxes.push(axis ? [bx - 1.5, DEEP, bz + a0, bx + 0.6, top - i * RISE, bz + a0 + TREAD] : [bx + a0, DEEP, bz - 1.5, bx + a0 + TREAD, top - i * RISE, bz + 0.6]);
    }
    const a1 = 1.5 + n * TREAD;
    boxes.push(axis ? [bx - 1.5, DEEP, bz + a1, bx + 0.6, top - (n + 1) * RISE, bz + a1 + 1.8] : [bx + a1, DEEP, bz - 1.5, bx + a1 + 1.8, top - (n + 1) * RISE, bz + 0.6]);
  };
  piece(-5.4, -18.6, 3.3, 8, 1);
}

// is this point in the wall (its arches and, for the tower's, its door and window, left open)?
export function wallAt(w: ArchWall, x: number, y: number, z: number) {
  const a = w.along === "x" ? x : z;
  const b = w.along === "x" ? z : x;
  if (a < w.a0 || a > w.a1 || b < w.b0 || b > w.b1 || y > w.top || y < DEEP) return false;
  for (const ar of w.arches) {
    const d = Math.abs(a - ar.c);
    if (d < ar.hw && y < ar.spring + Math.sqrt(ar.hw * ar.hw - d * d)) return false;
  }
  if (w === walls[2]) for (const n of niches) if (a > n.z0 && a < n.z1 && y > n.y0 && y < n.y1 + (n.arch ? Math.sqrt(Math.max(0, 0.36 - (a - (n.z0 + n.z1) / 2) ** 2)) : 0)) return false;
  return true;
}
export const wallBox = (w: ArchWall): Box => (w.along === "x" ? [w.a0, DEEP, w.b0, w.a1, w.top, w.b1] : [w.b0, DEEP, w.a0, w.b1, w.top, w.a1]);

// ---- the way: how far he has walked (s) to where he is. Straights between corners turned on a circle of TURN ----
type Piece = { s0: number; len: number; kind: "line" | "arc"; p: V3; d: [number, number]; e?: [number, number]; rise: number; hop: boolean };
export const way = (() => {
  const dirs: [number, number][] = [
    [0, -1],
    [-1, 0],
    [0, 1],
    [1, 0],
  ];
  const arc = (Math.PI / 2) * TURN;
  const pieces: Piece[] = [];
  let s = 0;
  for (let k = 0; k < 4; k++) {
    const d = dirs[k];
    const e = dirs[(k + 1) % 4];
    const from = K[k];
    const to = K[k + 1];
    const len = Math.hypot(to[0] - from[0], to[2] - from[2]) - 2 * TURN;
    // (a leg starts TURN past its corner, on the landing, and ends TURN before the next)
    pieces.push({ s0: s, len, kind: "line", p: [from[0] + d[0] * TURN, from[1], from[2] + d[1] * TURN], d, rise: to[1] - from[1], hop: false });
    s += len;
    pieces.push({ s0: s, len: arc, kind: "arc", p: [to[0] - d[0] * TURN, to[1], to[2] - d[1] * TURN], d, e, rise: 0, hop: k === 3 });
    s += arc;
  }
  const total = s;
  // the floor under a walked distance, unrolled: it only ever goes up, by two flights a lap (flat on landings and
  // bridges, steps on the flights). ramp: the same without the steps, the line through their noses
  const r0 = HALF - TURN; // from a leg's start to its first riser
  const floorU = (q: number, ramp = false) => {
    const lap = Math.floor(q / total);
    const u = q - lap * total;
    const step = (x: number) => RISE * (ramp ? Math.min(STEPS, Math.max(0, x / TREAD + 0.5)) : Math.min(STEPS, Math.floor(x / TREAD + 1e-9) + 1));
    const x0 = u - r0;
    const x1 = u - pieces[2].s0 - r0;
    return 2 * H * lap + (x0 < 0 ? 0 : x1 < 0 ? step(x0) : H + step(x1));
  };
  // where he is and which way he faces. The last corner is turned on the near landing, at the end of the second
  // bridge; coming out of it, onto the first flight's first tread, he is put back by the slide (after: true)
  const at = (q: number) => {
    const u = ((q % total) + total) % total;
    let i = pieces.length - 1;
    while (i > 0 && u < pieces[i].s0) i--;
    const pc = pieces[i];
    const t = u - pc.s0;
    let x: number;
    let z: number;
    let hx: number;
    let hz: number;
    if (pc.kind === "line") {
      x = pc.p[0] + pc.d[0] * t;
      z = pc.p[2] + pc.d[1] * t;
      [hx, hz] = pc.d;
    } else {
      const a = t / TURN;
      const e = pc.e!;
      x = pc.p[0] + TURN * (pc.d[0] * Math.sin(a) + e[0] * (1 - Math.cos(a)));
      z = pc.p[2] + TURN * (pc.d[1] * Math.sin(a) + e[1] * (1 - Math.cos(a)));
      hx = pc.d[0] * Math.cos(a) + e[0] * Math.sin(a);
      hz = pc.d[1] * Math.cos(a) + e[1] * Math.sin(a);
    }
    // on the near side of the slide: the last corner, and the first of the first leg up to the first riser
    const near = i === 7 || (i === 0 && t < HALF - TURN) ? 1 : 0;
    const back = near && i === 0 ? 1 : 0;
    return { x: x + back * SLIDE, z: z + back * SLIDE, lift: back * 2 * H, hx, hz, near, piece: i, t };
  };
  return { pieces, total, floorU, at, firstRiser: r0 };
})();

// ---- the grids the clouds and their light live in: turned 45 degrees about the upright, so one axis runs across the
// picture (u) and one into it (w) ----
const Q = Math.SQRT1_2;
export const toGrid = (x: number, y: number, z: number): V3 => [(x - z) * Q, y, (x + z) * Q];
export const fromGrid = (u: number, y: number, w: number): V3 => [(u + w) * Q, y, (w - u) * Q];
export const grid = {
  min: [-16, -13, -26] as V3,
  size: [32, 34, 40] as V3,
  cell: 0.125, // of the clouds' shape
  sun: 0.25, // of the sun's shadow through them
  light: 0.5, // of the scattered light
};
export const dimsOf = (cell: number): V3 => [Math.round(grid.size[0] / cell), Math.round(grid.size[1] / cell), Math.round(grid.size[2] / cell)];

// The clouds' own files (public/clouds), and their sizes in cells: they are stacked along z into one block, so that
// the page can read any of them at their own fineness
export const sources: { name: string; size: V3 }[] = [
  { name: "01", size: [261, 86, 135] },
  { name: "03", size: [239, 83, 162] },
  { name: "05", size: [231, 81, 164] },
  { name: "06", size: [227, 76, 155] },
  { name: "07", size: [237, 89, 153] },
  { name: "09", size: [227, 88, 138] },
];
export const stack = (() => {
  const from: number[] = [];
  let z = 0;
  for (const c of sources) {
    from.push(z);
    z += c.size[2];
  }
  return { from, size: [Math.max(...sources.map((c) => c.size[0])), Math.max(...sources.map((c) => c.size[1])), z] as V3 };
})();

// the same files made coarser for what does not need them fine: a quarter as fine (the mean), for the clouds as the
// light sees them; a sixteenth (the most in each cell, and in the cells about it), to tell where a cloud is at all
const pile = (f: number) => {
  const sizes = sources.map((c) => c.size.map((v) => Math.ceil(v / f)) as V3);
  const from: number[] = [];
  let z = 0;
  for (const c of sizes) {
    from.push(z);
    z += c[2];
  }
  return { f, sizes, from, size: [Math.max(...sizes.map((c) => c[0])), Math.max(...sizes.map((c) => c[1])), z] as V3 };
};
export const stackLow = pile(4);
export const stackMax = pile(16);
