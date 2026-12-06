// A way that never joins up until he gets there, as plain numbers: used by the page and by the worker.
//
// The eye is the ascent's (orthographic, down the cube's diagonal) but sways about the upright, SWAY to each side. The
// stone is a frieze that repeats every PERIOD along the picture's level line and streams past; he walks it the other
// way, always to the right, and stays about the middle.
//
// A period is four pieces. Two have a flight on them, climbing away from the eye (up to the right in the picture); two
// are level bridges coming toward it (down to the right). No two touch. The top of a flight ends in the air, and the
// bridge that goes on from it floats FAR further along the line of sight the eye has at one end of its sway, so lower
// too: only at that end of the sway does it stand where the flight leaves off. The bridge's own end is NEAR short of
// the next flight's landing along the line of sight at the other end of the sway. He is at each as it closes.
//
// Every time, the piece he leaves is the nearer one going away from the eye, or the further one coming toward it: so
// the nearer one's top always covers the further one's front wall, and the two look like one.
import { fromGrid, grid, VIEW_T, type ArchWall, type Box, type V3 } from "../ascent/plan";

export const TREAD = 0.3;
export const RISE = 0.15;
export const WID = 2.4; // of flights, bridges and landings
export const DEEP = -22; // where the stone ends, far below the clouds' tops
export const TURN = 0.7; // the radius he turns a corner with
export const PERIOD = grid.size[0]; // m along the picture's level line: the clouds' block is one period wide
export const SWAY = (15 * Math.PI) / 180;
export const EL = Math.atan(VIEW_T / Math.SQRT2); // how steeply the eye looks down

const Q = Math.SQRT1_2;
const HALF = WID / 2;
// the eye's way when it is turned th about the upright (as three turns about +y)
export const eyeWay = (th: number): V3 => {
  const c = -Math.cos(EL) * Q;
  return [c * Math.cos(th) + c * Math.sin(th), -Math.sin(EL), -c * Math.sin(th) + c * Math.cos(th)];
};
export const ALONG: V3 = [PERIOD * Q, 0, -PERIOD * Q]; // a period, in the world

// ---- the two halves of a period: a flight piece, then a bridge piece ----
// steps: risers of the flight. far: how far along the sight line the bridge is from the flight's top. top: m of level
// stone after the last riser, to where it ends. on: from where the bridge begins to the middle of its corner. lead:
// from where the bridge ends to the middle of the next flight's landing. share: of the bridges' length that is this one's
const halves = [
  { steps: 16, far: 9.0, top: 0.8, lead: 2.2, share: 0.54, near: 5.0 },
  { steps: 12, far: 7.6, top: 1.0, lead: 1.8, share: 0.46, near: 0 }, // (near: worked out, so that he ends as high as he began)
];
const CLIMB = halves.reduce((s, h) => s + h.steps * RISE, 0);
halves[1].near = halves.reduce((s, h) => s + h.far, 0) - halves[0].near - CLIMB / Math.sin(EL);
// the steps across: each a move along the eye's way as it is then
export const hops: V3[] = [];
for (const h of halves) {
  const a = eyeWay(-SWAY);
  const b = eyeWay(SWAY);
  hops.push([a[0] * h.far, a[1] * h.far, a[2] * h.far], [-b[0] * h.near, -b[1] * h.near, -b[2] * h.near]);
}
export const hopTurns = [-SWAY, SWAY, -SWAY, SWAY];
// what is left to walk for a lap to come out a period on: so much along +x (the bridges), so much along -z (the rest)
const HSUM = hops.reduce((s, h) => [s[0] + h[0], s[1] + h[1], s[2] + h[2]], [0, 0, 0]);
const WALK_X = ALONG[0] - HSUM[0];
const WALK_Z = -(ALONG[2] - HSUM[2]);
const flightLen = (n: number) => HALF + (n - 1) * TREAD; // from a landing's middle to the last riser
const ON = (WALK_Z - halves.reduce((s, h) => s + flightLen(h.steps) + h.top, 0)) / halves.length;
if (ON < HALF + 0.05) throw new Error(`meet: no room for the bridges' corners (${ON.toFixed(2)} m)`);

// where the first landing's middle is (so that he keeps about the middle of the clouds' block)
const ORIGIN: V3 = [1.77, 1, 2.47];

// ---- the way, unrolled (as if no step across moved him): knots, with a corner at each ----
type Leg = { s0: number; len: number; kind: "line" | "arc"; p: [number, number]; d: [number, number]; e?: [number, number] };
type Zone = { first: number; steps: number; base: number }; // a flight: where along the way its first riser is, unrolled height at its foot
export const way = (() => {
  const legs: Leg[] = [];
  const zones: Zone[] = [];
  const joins: number[] = []; // where along the way each step across is
  const arc = (Math.PI / 2) * TURN;
  const AWAY: [number, number] = [0, -1];
  const BACK: [number, number] = [1, 0];
  let s = 0;
  let k: [number, number] = [ORIGIN[0], ORIGIN[2]]; // the knot: the middle of a flight's landing
  let y = ORIGIN[1];
  const knots: { at: [number, number]; y: number }[] = [];
  const line = (from: [number, number], d: [number, number], len: number) => {
    legs.push({ s0: s, len, kind: "line", p: from, d });
    s += len;
  };
  const corner = (c: [number, number], d: [number, number], e: [number, number]) => {
    legs.push({ s0: s, len: arc, kind: "arc", p: [c[0] - d[0] * TURN, c[1] - d[1] * TURN], d, e });
    s += arc;
  };
  halves.forEach((h) => {
    // away from the eye: out of the landing's corner, up the flight, along its top, across, and on to the bridge's corner
    const zl = flightLen(h.steps) + h.top + ON;
    const xl = h.share * WALK_X;
    knots.push({ at: [k[0], k[1]], y });
    zones.push({ first: s + HALF - TURN, steps: h.steps, base: y });
    joins.push(s + flightLen(h.steps) + h.top - TURN);
    line([k[0], k[1] - TURN], AWAY, zl - 2 * TURN);
    k = [k[0], k[1] - zl];
    y += h.steps * RISE;
    knots.push({ at: [k[0], k[1]], y });
    corner(k, AWAY, BACK);
    // toward it: along the bridge, across, and on to the next landing's corner
    joins.push(s + xl - h.lead - TURN);
    line([k[0] + TURN, k[1]], BACK, xl - 2 * TURN);
    k = [k[0] + xl, k[1]];
    corner(k, BACK, AWAY);
  });
  const total = s;
  const lapMove: [number, number] = [k[0] - ORIGIN[0], k[1] - ORIGIN[2]]; // (unrolled: a lap's walking, without the steps across)
  // the floor under a walked distance, unrolled: it only ever goes up. ramp: without the steps, the line through their noses
  const floorU = (q: number, ramp = false) => {
    const lap = Math.floor(q / total);
    const u = q - lap * total;
    let h = ORIGIN[1];
    for (const z of zones) {
      const x = u - z.first;
      if (x < 0) break;
      h = z.base + RISE * (ramp ? Math.min(z.steps, x / TREAD + 0.5) : Math.min(z.steps, Math.floor(x / TREAD + 1e-9) + 1));
    }
    return CLIMB * lap + h;
  };
  // where he is and which way he faces, unrolled
  const at = (q: number) => {
    const lap = Math.floor(q / total);
    const u = q - lap * total;
    let i = legs.length - 1;
    while (i > 0 && u < legs[i].s0) i--;
    const lg = legs[i];
    const t = u - lg.s0;
    let x: number;
    let z: number;
    let hx: number;
    let hz: number;
    if (lg.kind === "line") {
      x = lg.p[0] + lg.d[0] * t;
      z = lg.p[1] + lg.d[1] * t;
      [hx, hz] = lg.d;
    } else {
      const a = t / TURN;
      const e = lg.e!;
      x = lg.p[0] + TURN * (lg.d[0] * Math.sin(a) + e[0] * (1 - Math.cos(a)));
      z = lg.p[1] + TURN * (lg.d[1] * Math.sin(a) + e[1] * (1 - Math.cos(a)));
      hx = lg.d[0] * Math.cos(a) + e[0] * Math.sin(a);
      hz = lg.d[1] * Math.cos(a) + e[1] * Math.sin(a);
    }
    return { x: x + lap * lapMove[0], z: z + lap * lapMove[1], hx, hz, leg: i, lap };
  };
  // how many steps across are behind a walked distance, and what they come to
  const crossed = (q: number) => {
    const lap = Math.floor(q / total);
    const u = q - lap * total;
    let n = 0;
    while (n < joins.length && u >= joins[n]) n++;
    return lap * joins.length + n;
  };
  const moved = (n: number): V3 => {
    const lap = Math.floor(n / hops.length);
    const out: V3 = [lap * HSUM[0], lap * HSUM[1], lap * HSUM[2]];
    for (let i = 0; i < n - lap * hops.length; i++) for (let c = 0; c < 3; c++) out[c] += hops[i][c];
    return out;
  };
  return { legs, zones, joins, knots, total, floorU, at, crossed, moved };
})();

// ---- the stone of one period, where it really is: boxes, and walls with arches through them ----
export const boxes: Box[] = [];
export const walls: ArchWall[] = [];
// Water. A channel runs beside his way, on his right, the whole way round: so it joins up across a step across just
// as his way does, and only then. It rises in a basin in each bridge's corner and runs both ways from there: along
// the bridge to its end, and back along the bridge's beginning; and in the picture, on over the gaps, down the flights
// and along the landings' stubs, to go over the front of each landing. In fact every piece has its own: the bridge's
// goes over its two ends into the clouds, which are just the faces the next piece covers when it stands there, and
// each flight's begins at the edge of its stone.
// rills: the middle of the channel as points one after another, the way the water runs (level runs, and risers)
// falls: where it goes over an edge: the middle of the lip, and which way the face there looks
// basins: where it rises
export const RILL = { off: 0.78, wide: 0.4 }; // m right of his way's middle, and across
export const rills: V3[][] = [];
export const falls: { x: number; y: number; z: number; wide: number; out: "x" | "z" }[] = [];
export const basins: V3[] = [];
// the one who comes after him: out of the first tower's door, round the corner and along the bridge to where it ends
// (the door's middle, the corner's, the height, and how far along +x the bridge goes on from the corner's middle)
export const chase = { x: 0, z: 0, y: 0, door: 0, len: 0 };
// dark openings: a door or a window, as a flat piece just off the face it is in (the face looks along +z)
export const darks: { x: number; y0: number; y1: number; z: number; wide: number; arch: boolean }[] = [];
// roofs: what a top has on it. A dome on a round drum, a spire (four-sided, on a ledge), or a ridge (a hipped roof
// along x or z). x, z: its middle; y: the top it stands on; w, d: across x and z; h: how high in all
export const roofs: { kind: "dome" | "spire" | "ridge"; x: number; y: number; z: number; w: number; d: number; h: number }[] = [];
// flags: a pole from a roof's top, so tall, and a pennant so long from it (the wind takes it the way the clouds go by)
export const flags: { x: number; y: number; z: number; tall: number; long: number }[] = [];
const roof = (kind: "dome" | "spire" | "ridge", x: number, y: number, z: number, w: number, d: number, h: number, pole: number, long: number) => {
  roofs.push({ kind, x, y, z, w, d, h });
  flags.push({ x, y: y + h, z, tall: pole, long });
};
{
  const span = (n: number, l0: number, l1: number, top: number) => {
    const out = [];
    const each = (l1 - l0) / n;
    for (let i = 0; i < n; i++) out.push({ c: l0 + each * (i + 0.5), hw: each / 2 - 0.5, spring: top - 0.9 - (each / 2 - 0.5) });
    return out;
  };
  halves.forEach((h, i) => {
    // (everything before this half's first step across has had 2 i of them; the bridge one more)
    const m0 = way.moved(2 * i);
    const m1 = way.moved(2 * i + 1);
    const m2 = way.moved(2 * i + 2);
    const ka = way.knots[2 * i];
    const kb = way.knots[2 * i + 1];
    // the flight piece: the stub he came in on, the landing, the steps, the top
    {
      const [x, z] = [ka.at[0] + m0[0], ka.at[1] + m0[2]];
      const y = ka.y + m0[1];
      const prev = halves[(i + halves.length - 1) % halves.length];
      boxes.push([x - prev.lead, DEEP, z - HALF, x + HALF, y, z + HALF]);
      for (let j = 1; j < h.steps; j++) boxes.push([x - HALF, DEEP, z - HALF - j * TREAD, x + HALF, y + j * RISE, z - HALF - (j - 1) * TREAD]);
      const zr = z - flightLen(h.steps);
      boxes.push([x - HALF, DEEP, zr - h.top, x + HALF, y + h.steps * RISE, zr]);
      // the water: from the far end of the top, down every step, across the landing and over its front; and along
      // the stub into that
      const xr = x + RILL.off;
      const down: V3[] = [[xr, y + h.steps * RISE, zr - h.top]];
      for (let j = h.steps; j >= 1; j--) {
        const zj = z - HALF - (j - 1) * TREAD; // (the riser under tread j)
        down.push([xr, y + j * RISE, zj], [xr, y + (j - 1) * RISE, zj]);
      }
      down.push([xr, y, z + HALF]);
      rills.push(down, [
        [x - prev.lead, y, z + RILL.off],
        [xr - RILL.wide / 2, y, z + RILL.off],
      ]);
      falls.push({ x: xr, y, z: z + HALF, wide: RILL.wide * 1.5, out: "z" });
    }
    // the bridge piece: its beginning, its corner, a wall with arches, its end
    {
      const [x, z] = [kb.at[0] + m1[0], kb.at[1] + m1[2]];
      const y = kb.y + m1[1];
      const len = h.share * WALK_X - h.lead; // from the corner's middle to where it ends
      boxes.push([x - HALF, DEEP, z - HALF, x + HALF, y, z + ON]);
      {
        const [xr, zr] = [x + RILL.off, z + RILL.off];
        basins.push([xr, y, zr]);
        rills.push(
          [
            [xr, y, zr],
            [xr, y, z + ON],
          ],
          [
            [xr, y, zr],
            [x + len, y, zr],
          ],
        );
        falls.push({ x: xr, y, z: z + ON, wide: RILL.wide, out: "z" }, { x: x + len, y, z: zr, wide: RILL.wide, out: "x" });
      }
      const n = Math.max(1, Math.round((len - HALF - 0.6) / 3.6));
      walls.push({ along: "x", a0: x + HALF, a1: x + len, b0: z - HALF, b1: z + HALF, top: y, arches: span(n, x + HALF, x + len - 0.6, y) });
      // a tower beyond its corner (further from the eye than anywhere he walks: it never stands in front of him), with
      // a door onto the landing he turns on, and a window
      const tall = i ? 7.8 : 6.2;
      const t = { x0: x - 1.65, x1: x + 1.65, z0: z - HALF - 3.3, z1: z - HALF, top: y + tall };
      boxes.push([t.x0, DEEP, t.z0, t.x1, t.top, t.z1 - 0.9]);
      walls.push({ along: "x", a0: t.x0, a1: t.x1, b0: t.z1 - 0.9, b1: t.z1, top: t.top, arches: [{ c: x, hw: 0.6, spring: y + 1.9 }] });
      boxes.push([x - 0.62, DEEP, t.z1 - 0.9, x + 0.62, y, t.z1 - 0.004]); // (the door's own floor, through the wall)
      darks.push({ x, y0: y, y1: y + 2.5, z: t.z1 - 0.9 + 0.012, wide: 1.2, arch: false });
      if (i) roof("spire", x, t.top, (t.z0 + t.z1) / 2, 3.3, 3.3, 3.3, 1.2, 1.5);
      else roof("dome", x, t.top, (t.z0 + t.z1) / 2, 3.3, 3.3, 2.3, 1.2, 1.4);
      darks.push({ x, y0: y, y1: y + 2.5, z: t.z1 - 0.9 - 0.012, wide: 1.2, arch: false }); // (and from within: what is in there is not seen)
      darks.push({ x, y0: y + tall - 3.4, y1: y + tall - 1.8, z: t.z1 + 0.012, wide: 0.9, arch: true });
      // and on the longer bridge a gate across it, that he walks through
      if (!i) {
        Object.assign(chase, { x, z, y, door: t.z1, len });
        const gx = x + 0.47 * len;
        roof("ridge", gx, y + 4.3, z, 0.7, 2 * HALF + 1, 0.75, 1.1, 1.0);
        walls.push({ along: "z", a0: z - HALF - 0.5, a1: z + HALF + 0.5, b0: gx - 0.35, b1: gx + 0.35, top: y + 4.3, arches: [{ c: z, hw: 1.1, spring: y + 1.9 }] }); // (wide enough for the water to go through beside him)
      }
    }
    void m2;
  });
  // pieces that stand apart, each a block with a short flight down from it and a landing: low ones in front (their tops
  // far below where he is in the picture), others behind. Placed in the clouds' turned grid: across, top, toward the eye
  const piece = (u: number, top: number, w: number, n: number, axis: 0 | 1, wide = 1.5) => {
    const [bx, , bz] = fromGrid(u, 0, w);
    boxes.push([bx - wide, DEEP, bz - wide, bx + wide, top, bz + wide]);
    if (w < 0) roof("spire", bx, top, bz, 2 * wide, 2 * wide, 1.5, 1.0, 1.1);
    for (let j = 1; j <= n; j++) {
      const a0 = wide + (j - 1) * TREAD;
      boxes.push(axis ? [bx - wide, DEEP, bz + a0, bx + 0.6, top - j * RISE, bz + a0 + TREAD] : [bx + a0, DEEP, bz - wide, bx + a0 + TREAD, top - j * RISE, bz + 0.6]);
    }
    const a1 = wide + n * TREAD;
    boxes.push(axis ? [bx - wide, DEEP, bz + a1, bx + 0.6, top - (n + 1) * RISE, bz + a1 + 1.8] : [bx + a1, DEEP, bz - wide, bx + a1 + 1.8, top - (n + 1) * RISE, bz + 0.6]);
  };
  piece(5, -2.2, 7.5, 6, 0);
  piece(21.5, -3.4, 9, 8, 1, 1.8);
  piece(13, 3.2, -18.5, 8, 1);
  piece(29, 1.4, -17, 6, 0, 1.8);
}
// the same stone a period on, any number of them
export const shifted = (b: Box, n: number): Box => [b[0] + n * ALONG[0], b[1], b[2] + n * ALONG[2], b[3] + n * ALONG[0], b[4], b[5] + n * ALONG[2]];
