// The ring of flights and the way up them, as plain numbers.
//
// Four equal flights, each the last one turned a quarter about one upright line. Seen down the cube's diagonal (the
// ascent page's eye, orthographic) from one particular side, the top landing of a flight covers the bottom landing of
// the next, which floats LAMBDA further along the line of sight and a whole flight lower. He steps across at that
// moment, and has climbed for ever.
import { VIEW_T } from "../ascent/plan";

export const TREAD = 0.3;
export const RISE = 0.15;
export const STEPS = 16; // risers a flight
export const WID = 2.0; // of flights and their square landings
export const THICK = 0.5; // of the slab under the steps
export const FLIGHTS = 4;
export const AZ0 = (35 * Math.PI) / 180; // where round a flight the eye is when its top landing covers the next one's foot

export const H = STEPS * RISE;
export const RUN = (STEPS - 1) * TREAD;
export const XE = WID / 2 + RUN; // where the top landing begins
export const THETA = (2 * Math.PI) / FLIGHTS;
export const EL = Math.atan(VIEW_T / Math.SQRT2); // how steeply the eye looks down
export const LAMBDA = H / Math.sin(EL); // how far along the sight line the next flight is

type V2 = [number, number];
// about the upright: (x, z) -> (c x + s z, -s x + c z), as three turns about +y
export const turn = (v: V2, a: number): V2 => [v[0] * Math.cos(a) + v[1] * Math.sin(a), -v[0] * Math.sin(a) + v[1] * Math.cos(a)];

// the eye's way at the crossing, level part, in the flight's own frame (x along the run, z across)
const D0: V2 = [-Math.cos(EL) * Math.sin(AZ0) * LAMBDA, -Math.cos(EL) * Math.cos(AZ0) * LAMBDA];
// The upright line the ring turns about: the next flight is this one turned THETA about it, and its foot (the turned
// origin) has to be the top landing's middle moved D0 on: (I - R) c = B1 - R B0, with B0 the origin
export const AXIS: V2 = (() => {
  const B1: V2 = [WID + RUN + D0[0], D0[1]];
  const cs = Math.cos(THETA);
  const sn = Math.sin(THETA);
  const det = (1 - cs) * (1 - cs) + sn * sn;
  return [((1 - cs) * B1[0] + sn * B1[1]) / det, (-sn * B1[0] + (1 - cs) * B1[1]) / det];
})();

// ---- the way: how far he has walked to where he is, in the frame of the flight he is on. Up the stairs, then a
// quarter turn on the top landing about its inner corner, to the edge the next flight leaves from ----
const RR = WID / 2;
const ARC = (Math.PI / 2) * RR;
const EO: V2 = turn([1, 0], THETA); // the way the next flight goes
export const way = (() => {
  const total = RUN + ARC;
  // the floor under a walked distance, unrolled: it only ever goes up, a flight a lap. ramp: without the steps
  const floorU = (q: number, ramp = false) => {
    const lap = Math.floor(q / total);
    const x = q - lap * total;
    return H * lap + RISE * (ramp ? Math.min(STEPS, Math.max(0, x / TREAD + 0.5)) : Math.min(STEPS, Math.floor(x / TREAD + 1e-9) + 1));
  };
  const at = (q: number) => {
    const lap = Math.floor(q / total);
    const u = q - lap * total;
    if (u < RUN) return { x: WID / 2 + u, z: 0, hx: 1, hz: 0, lap, u };
    const a = (u - RUN) / RR;
    return { x: XE + RR * (Math.sin(a) + EO[0] * (1 - Math.cos(a))), z: RR * EO[1] * (1 - Math.cos(a)), hx: Math.cos(a) + EO[0] * Math.sin(a), hz: EO[1] * Math.sin(a), lap, u };
  };
  // a place on a flight `by` flights on from this one (1 or -1), as it lies in this one's frame at the crossing:
  // on the same sight line, a flight higher or lower (the height is the unrolled floor's, which already has that)
  const hop = (p: { x: number; z: number; hx: number; hz: number }, by: number) => {
    if (!by) return p;
    if (by > 0) {
      const v = turn([p.x - AXIS[0], p.z - AXIS[1]], THETA);
      const h = turn([p.hx, p.hz], THETA);
      return { x: v[0] + AXIS[0] - D0[0], z: v[1] + AXIS[1] - D0[1], hx: h[0], hz: h[1] };
    }
    const v = turn([p.x + D0[0] - AXIS[0], p.z + D0[1] - AXIS[1]], -THETA);
    const h = turn([p.hx, p.hz], -THETA);
    return { x: v[0] + AXIS[0], z: v[1] + AXIS[1], hx: h[0], hz: h[1] };
  };
  return { total, floorU, at, hop, run: RUN, arc: ARC };
})();

// ---- a flight as three boxes, for its shadow through the air: the two landings and the slab the steps are cut in.
// Each: its middle, its half sizes, and how far its long way is tilted up (about the flight's z) ----
export const parts: { c: [number, number, number]; half: [number, number, number]; tilt: number }[] = (() => {
  const slope = Math.atan2(H, RUN);
  const deep = (THICK + RISE / 2) * Math.cos(slope); // the slab's thickness square to its run
  const mid: [number, number] = [WID / 2 + RUN / 2, H / 2 - THICK];
  return [
    { c: [0, -THICK / 2, 0], half: [WID / 2, THICK / 2, WID / 2], tilt: 0 },
    { c: [XE + WID / 2, H - THICK / 2, 0], half: [WID / 2, THICK / 2, WID / 2], tilt: 0 },
    { c: [mid[0] - (Math.sin(slope) * deep) / 2, mid[1] + (Math.cos(slope) * deep) / 2, 0], half: [Math.hypot(RUN, H) / 2, deep / 2, WID / 2], tilt: slope },
  ];
})();
