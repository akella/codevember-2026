// A bird of prey for canopy.html (a buzzard's build, dark, about 1.4 m across): a body and head, and two wings and a
// tail of separate feathers, posed on the CPU each frame (about 180 strips). Bird frame: x forward, y to its left,
// z up; metres.
//
// The wing is three bones (upper arm, forearm, hand) whose elevations swing with one beat, each later than the one
// before it (after 12-feather's heron), so the stroke runs out along the wing as a wave; on the upstroke the hand
// sweeps back and in and the outer primaries turn on their shafts and open slots between them. Everything is a
// function of the beat phase and of how much it flaps (`flap`, 0 a glide), so a whole number of beats loops.
//
// The feathers' shapes are cut in the fragment shader from their strip's uv (u across the vane, -1 leading edge,
// v along the shaft): rounded tips, the outer primaries notched to fingers, bars across the flight feathers. Lit by
// the page's look (the sun only where the shafts are), and where the sun is behind them the thin edges and tips glow
// warm, as the light comes through, with a little rim on top.
import {
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  dot,
  faceDirection,
  float,
  fract,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  pow,
  positionWorld,
  saturate,
  smoothstep,
  uniform,
  vec3,
  vec4,
  Discard,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  NodeMaterial,
  Vector3,
} from "three/webgpu";
import type { Look } from "./look.ts";

type V3 = [number, number, number];
type N3 = Node<"vec3">;
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const fract1 = (x: number) => x - Math.floor(x);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** turn `v` about the unit axis `k` by `a` (Rodrigues) */
const turn = (v: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot3(k, v) * (1 - c)));
};

/** a drawn outline (outline.html), bird frame from below, metres, y out from the middle (one side; mirrored):
 * `wing` from the leading edge at the body round the tip to the trailing edge at the body, `tail` from beside the
 * body round to the middle of its tip; the wrist and the hand's tip as shares of the half span, on the leading edge */
export type BirdOutline = {
  wing: [number, number][];
  tail: [number, number][];
  wrist: number;
  hand: number;
  body?: [number, number][]; // its half width from the bill's tip (y 0) back to the vent
};
/** the default body's half width along x (vent -0.15 .. bill 0.194): the spindle, the head, the bill */
export function defaultBodyWidth(x: number) {
  const u = (x + 0.15) / 0.29;
  const spindle = u < 0 || u > 1 ? 0 : 0.064 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, 0.1 + 0.8 * u))), 0.6) * (1 - (0.25 * Math.max(0, u - 0.75)) / 0.25);
  const ell = (c: number, rx: number, ry: number) => (Math.abs(x - c) < rx ? ry * Math.sqrt(1 - ((x - c) / rx) ** 2) : 0);
  return Math.max(spindle, ell(0.14, 0.042, 0.036), ell(0.178, 0.016, 0.009));
}
/** the half width of a body outline polygon (closed along the middle) at x: its widest crossing */
export function widthAlong(poly: [number, number][], x: number) {
  let w = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (xi > x !== xj > x) w = Math.max(w, Math.abs(yi + ((yj - yi) * (x - xi)) / (xj - xi)));
  }
  return w;
}

/** a smooth curve through `pts` (Catmull-Rom, centripetal), `per` samples a span */
export function splineOf(
  pts: [number, number][],
  per = 16,
): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  if (n < 2) return pts.slice();
  const P = (i: number) => pts[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = P(i - 1),
      p1 = P(i),
      p2 = P(i + 1),
      p3 = P(i + 2);
    const d = (a: [number, number], b: [number, number]) =>
      Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0,
      t1 = t0 + d(p0, p1),
      t2 = t1 + d(p1, p2),
      t3 = t2 + d(p2, p3);
    for (let k = 0; k < per; k++) {
      const t = t1 + ((t2 - t1) * k) / per;
      const L = (
        a: [number, number],
        b: [number, number],
        ta: number,
        tb: number,
      ): [number, number] => {
        const w = tb - ta < 1e-9 ? 0 : (t - ta) / (tb - ta);
        return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
      };
      const A1 = L(p0, p1, t0, t1),
        A2 = L(p1, p2, t1, t2),
        A3 = L(p2, p3, t2, t3);
      const B1 = L(A1, A2, t0, t2),
        B2 = L(A2, A3, t1, t3);
      out.push(L(B1, B2, t1, t2));
    }
  }
  out.push(pts[n - 1]);
  return out;
}
const inPoly = (poly: [number, number][], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      c = !c;
  }
  return c;
};
/** the polygon's crossings of the line at span `y`: the most forward and the most back (x) */
const crossings = (poly: [number, number][], y: number) => {
  let hi = -Infinity,
    lo = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y) {
      const x = xi + ((xj - xi) * (y - yi)) / (yj - yi);
      hi = Math.max(hi, x);
      lo = Math.min(lo, x);
    }
  }
  return { hi, lo };
};

export const flight = {
  amp: 1, // depth of the stroke
  lag: 1, // how far the forearm and hand trail the upper arm
  fold: 1, // how far the wing draws in on the way up
  open: 1, // the primaries' slots on the upstroke
  fingers: 1, // how far apart the outer primaries' tips stand
  dihedral: 0.12, // radians the gliding wing is raised
  fan: 1, // how wide the tail spreads in a glide
  curl: 0.55, // how much the outer primaries' shafts curve back (1/m), rounding the hand's leading edge
  crescent: 0.25, // how far back the hand is angled in a glide (radians, at the tip)
};

// strips: K + 1 rows of 2 vertices along the shaft
const K = 6;
type Feather = {
  kind: number; // 0 flight feather, 1 covert, 2 tail
  notch: number; // 0..1: how deeply the outer half narrows to a finger
  bars: number; // bars across it (0 none)
  col: V3; // its colour, underside
  top: V3; // and upper side
  lead: number; // the leading vane's share of the width (0.5 even)
};

/** `sunVis`: what reaches a place of the sun (the page's maps) */
export function createRaptor(look: Look, sunVis: (p: N3) => N3) {
  const U = {
    rim: uniform(1.4),
    glow: uniform(0.09), // how much sun comes through a feather
    dark: uniform(1),
    inLight: uniform(0.55), // the light through is the sun where it is, raised this far towards full (a look: the bird is
    // meant to glow, and in the wood the sun's maps often have it in a crown's shadow)
    gold: uniform(new Vector3(0.62, 0.4, 0.2)), // the colour the light comes through in
  };
  // ---- the feathers it has, and their buffers
  const F: Feather[] = [];
  const wingRows: { side: number; row: string; i: number; n: number }[] = [];
  const P10 = 10,
    S13 = 16,
    T4 = 4,
    GC = 18, // greater coverts, over primaries' and secondaries' roots
    UC = 18, // under coverts
    R12 = 12;
  const flightUnder: V3 = [0.075, 0.056, 0.042],
    flightTop: V3 = [0.045, 0.032, 0.022],
    covUnder: V3 = [0.06, 0.042, 0.03],
    covTop: V3 = [0.05, 0.035, 0.024];
  const hideRow = new URLSearchParams(location.search).get("hideRow") ?? ""; // (a check: rows left out, e.g. "UG")
  for (const side of [1, -1]) {
    const push = (row: string, n0: number, f: (i: number) => Feather) => {
      const n = hideRow.includes(row) ? 0 : n0;
      wingRows.push({ side, row, i: F.length, n });
      for (let i = 0; i < n; i++) F.push(f(i));
    };
    push("P", P10, (i) => ({
      kind: 0,
      notch: 0.55 * smooth(5, 8.5, i),
      bars: 11,
      col: flightUnder,
      top: flightTop,
      lead: 0.32,
    }));
    push("S", S13, () => ({
      kind: 0,
      notch: 0,
      bars: 9,
      col: flightUnder,
      top: flightTop,
      lead: 0.4,
    }));
    push("T", T4, () => ({
      kind: 1,
      notch: 0,
      bars: 3,
      col: covUnder,
      top: covTop,
      lead: 0.5,
    }));
    push("G", GC, () => ({
      kind: 1,
      notch: 0,
      bars: 0,
      col: covUnder,
      top: covTop,
      lead: 0.5,
    }));
    push("U", UC, () => ({
      kind: 1,
      notch: 0,
      bars: 0,
      col: [0.07, 0.05, 0.036],
      top: covTop,
      lead: 0.5,
    }));
  }
  const tail0 = F.length;
  for (let i = 0; i < R12; i++)
    F.push({
      kind: 2,
      notch: 0,
      bars: 10,
      col: [0.07, 0.05, 0.036],
      top: [0.035, 0.025, 0.018],
      lead: 0.5,
    });
  const nF = F.length;
  const nv = nF * (K + 1) * 2;
  const pos = new Float32Array(nv * 3),
    nrm = new Float32Array(nv * 3),
    uvs = new Float32Array(nv * 2),
    colU = new Float32Array(nv * 3),
    colT = new Float32Array(nv * 3),
    aux = new Float32Array(nv * 4);
  const index: number[] = [];
  for (let f = 0; f < nF; f++) {
    const b = f * (K + 1) * 2;
    // the right wing is mirrored: its strips wind the other way, so their fronts stay their upper sides
    // (the tail's strips wind the other way from the wings' laid side: so that every strip's winding agrees with the
    // normal `lay` gives it, and faceDirection tells its underside)
    const flip =
      f >= tail0 || wingRows.find((r) => f >= r.i && f < r.i + r.n)!.side < 0;
    for (let k = 0; k < K; k++) {
      const a = b + k * 2,
        c = a + 2;
      if (flip) index.push(a, a + 1, c, a + 1, c + 1, c);
      else index.push(a, c, a + 1, a + 1, c, c + 1);
    }
    for (let k = 0; k <= K; k++)
      for (let s = 0; s < 2; s++) {
        const v = b + k * 2 + s;
        uvs.set([s ? 1 : -1, k / K], v * 2);
        colU.set(F[f].col, v * 3);
        colT.set(F[f].top, v * 3);
        aux.set([F[f].kind, F[f].notch, F[f].bars, F[f].lead], v * 4);
      }
  }
  const geo = new BufferGeometry();
  const posA = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage),
    nrmA = new BufferAttribute(nrm, 3).setUsage(DynamicDrawUsage);
  geo.setAttribute("position", posA);
  geo.setAttribute("normal", nrmA);
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setAttribute("colU", new BufferAttribute(colU, 3));
  geo.setAttribute("colT", new BufferAttribute(colT, 3));
  geo.setAttribute("aux", new BufferAttribute(aux, 4));
  geo.setIndex(index);

  // ---- the wing's outline. The flight feathers' lengths are not set one by one but fitted, once, in the glide: each
  // is as long as it takes for its tip to reach one smooth outline (as an owl's from below: broad all along, the
  // trailing edge one convex curve from the body round to the tip, the leading edge rising a little to the wrist and
  // sweeping back from it, so the whole is a shallow crescent), and the wing reads as one shape, not a box of
  // secondaries with a fan of primaries stuck on. Bird frame, |y| out from the middle; the shoulder at `ys`.
  const wing = {
    ys: 0.055,
    xs: 0.06,
    yw: 0.4,
    xw: 0.085,
    a: 0.93,
    xt: -0.22,
    xr: -0.27,
    m: 2.5,
    n: 1.3,
    ...JSON.parse(new URLSearchParams(location.search).get("wing") ?? "{}"),
  };
  /** the leading edge's x at y: up from the shoulder to the wrist (level there), then curving back to the tip (an ellipse's quarter at `n` 2, sweeping back sooner below) */
  const leadAt0 = (y: number) => {
    if (y <= wing.yw) {
      const t = Math.max(0, (y - wing.ys) / (wing.yw - wing.ys));
      return wing.xs + (wing.xw - wing.xs) * (1 - (1 - t) * (1 - t));
    }
    const e = Math.min(1, (y - wing.yw) / (wing.a - wing.yw));
    return wing.xt + (wing.xw - wing.xt) * Math.sqrt(1 - Math.pow(e, wing.n));
  };
  /** the trailing edge's: from the root's chord round to the tip, fuller than an ellipse as `m` grows */
  const trailAt0 = (y: number) =>
    wing.xt -
    (wing.xt - wing.xr) *
      Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, y / wing.a), wing.m)));
  const insideAnalytic = (x: number, y: number) =>
    y < wing.a && x < leadAt0(y) && x > trailAt0(y);
  // or drawn (`setOutline`): the wing's polygon, closed along the body's middle; the tail's, closed by its mirror
  let drawn: {
    wing: [number, number][];
    tail: [number, number][] | null;
    o: BirdOutline;
  } | null = null;
  const insideWing = (x: number, y: number) =>
    drawn ? inPoly(drawn.wing, x, Math.abs(y)) : insideAnalytic(x, Math.abs(y));
  const leadAt = (y: number) => {
    if (!drawn) return leadAt0(y);
    const c = crossings(drawn.wing, y);
    return Number.isFinite(c.hi) ? c.hi : 0;
  };
  const trailAt = (y: number) => {
    if (!drawn) return trailAt0(y);
    const c = crossings(drawn.wing, y);
    return Number.isFinite(c.lo) ? c.lo : 0;
  };
  const insideTail = (x: number, y: number) =>
    drawn?.tail ? inPoly(drawn.tail, x, y) : true;
  const LEN = new Float32Array(nF); // fitted lengths (0: as laid)
  const FWD = new Float32Array(nF); // and how far coverts reach forward of the bone
  let measuring = false;
  const fitted = new Set(
    wingRows
      .filter((r) => "PST".includes(r.row))
      .flatMap((r) => Array.from({ length: r.n }, (_, i) => r.i + i)),
  );
  const isTail = (f: number) => f >= tail0;
  /** how far along a shaft from `root` (`along`, curling towards `side` as curl·s²) the outline is, in the bird's
   * plan: the last place inside it */
  const reach = (
    root: V3,
    along: V3,
    side: V3,
    curl: number,
    len: number,
    inside: (x: number, y: number) => boolean,
  ) => {
    let last = 0;
    for (let t = 0; t < 1.2; t += 0.002) {
      const p = add(add(root, mul(along, t)), mul(side, curl * t * t));
      if (inside(p[0], p[1])) last = t;
    }
    return last > 0.06 ? last : len;
  };

  /** lays feather `f`: root, along the shaft, the vane's side (towards the trailing edge), up, length, width, how far
   * its tip bends up, and how much its shaft curls back in its own plane (1/m: offset curl·s² at s along it) */
  const lay = (
    f: number,
    root: V3,
    along: V3,
    side: V3,
    up: V3,
    len: number,
    width: number,
    bend: number,
    curl = 0,
  ) => {
    if (measuring && fitted.has(f))
      LEN[f] = reach(root, along, side, curl, len, insideWing);
    if (measuring && isTail(f) && drawn?.tail)
      LEN[f] = reach(root, along, side, curl, len, insideTail);
    if (LEN[f] > 0) len = LEN[f];
    if (f < tail0) width *= WSCALE; // (a drawn wing larger than the default has broader feathers)
    const lead = F[f].lead;
    for (let k = 0; k <= K; k++) {
      const t = k / K;
      // the shaft bends up towards the tip as the air pushes it
      const sl = len * t;
      const c = add(
        add(add(root, mul(along, sl)), mul(up, bend * len * t * t)),
        mul(side, curl * sl * sl),
      );
      const slope = norm(
        add(add(along, mul(up, 2 * bend * t)), mul(side, 2 * curl * sl)),
      );
      const sd = norm(sub(side, mul(slope, dot3(side, slope))));
      const n = norm(cross(sd, slope));
      for (let s = 0; s < 2; s++) {
        const v = (f * (K + 1) + k) * 2 + s;
        const p = add(c, mul(sd, s ? width * (1 - lead) : -width * lead));
        pos.set(p, v * 3);
        nrm.set(n, v * 3);
      }
    }
  };

  // ---- the body: a spindle from the vent to the neck, a round head, the hooked bill (static)
  const body = (() => {
    const rings = 22,
      seg = 14;
    const bp: number[] = [],
      bn: number[] = [],
      bc: number[] = [],
      bi: number[] = [];
    const prof = (x: number): [number, number, number] => {
      // half width, half height, and how high its middle is, along x (-0.15 vent .. 0.14 neck)
      const u = (x + 0.15) / 0.29;
      const w =
        0.064 *
        Math.pow(
          Math.sin(Math.PI * Math.min(1, Math.max(0, 0.1 + 0.8 * u))),
          0.6,
        ) *
        (1 - (0.25 * Math.max(0, u - 0.75)) / 0.25);
      return [w, w * 0.92, 0.01 * Math.sin(Math.PI * u)];
    };
    const add3 = (p: V3, n: V3, c: V3) => {
      bp.push(...p);
      bn.push(...n);
      bc.push(...c);
    };
    for (let r = 0; r <= rings; r++) {
      const x = -0.15 + (0.29 * r) / rings;
      const [w, h, z0] = prof(x);
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const y = Math.cos(a) * w,
          z = Math.sin(a) * h + z0;
        const under = Math.sin(a) < 0;
        add3(
          [x, y, z],
          norm([0, Math.cos(a) / w, Math.sin(a) / h]),
          under ? [0.07, 0.05, 0.036] : [0.035, 0.025, 0.018],
        );
      }
    }
    for (let r = 0; r < rings; r++)
      for (let j = 0; j < seg; j++) {
        const a = r * (seg + 1) + j,
          b = a + seg + 1;
        bi.push(a, b, a + 1, a + 1, b, b + 1);
      }
    // head and bill as two small spheres squashed (enough at the distance it is seen)
    const sphere = (c: V3, r: V3, col: V3) => {
      const base = bp.length / 3;
      const st = 10,
        sl = 12;
      for (let i = 0; i <= st; i++)
        for (let j = 0; j <= sl; j++) {
          const th = (i / st) * Math.PI,
            ph = (j / sl) * Math.PI * 2;
          const d: V3 = [
            Math.cos(th),
            Math.sin(th) * Math.cos(ph),
            Math.sin(th) * Math.sin(ph),
          ];
          add3(
            add(c, [d[0] * r[0], d[1] * r[1], d[2] * r[2]]),
            norm([d[0] / r[0], d[1] / r[1], d[2] / r[2]]),
            col,
          );
        }
      for (let i = 0; i < st; i++)
        for (let j = 0; j < sl; j++) {
          const a = base + i * (sl + 1) + j,
            b = a + sl + 1;
          bi.push(a, a + 1, b, a + 1, b + 1, b);
        }
    };
    sphere([0.14, 0, 0.022], [0.042, 0.036, 0.034], [0.035, 0.026, 0.019]);
    sphere([0.178, 0, 0.012], [0.016, 0.009, 0.011], [0.04, 0.036, 0.03]);
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(bp), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(bn), 3));
    g.setAttribute("colU", new BufferAttribute(new Float32Array(bc), 3));
    g.setIndex(bi);
    return g;
  })();

  /** a body drawn as its half width along x (from below): rings round it, as tall as 0.92 of wide; dark above and
   * on the head (before the neck: its narrowest place behind the head, or the front 7 cm), the bill lighter */
  const bodyFrom = (poly: [number, number][]) => {
    const xs = poly.map((p) => p[0]);
    const x1 = Math.max(...xs), x0 = Math.min(...xs);
    const rings = 48, seg = 16;
    const wAt = (x: number) => Math.max(1e-4, widthAlong(poly, Math.min(x1 - 1e-5, Math.max(x0 + 1e-5, x))));
    let neck = x1 - 0.07, nw = Infinity;
    for (let x = x1 - 0.04; x > x1 - 0.16 && x > x0; x -= 0.005) if (wAt(x) < nw) ((nw = wAt(x)), (neck = x));
    if (nw >= 0.97 * Math.max(wAt(x1 - 0.02), wAt(x1 - 0.03))) neck = x1 - 0.07;
    const bp: number[] = [], bn: number[] = [], bc: number[] = [], bi: number[] = [];
    for (let r = 0; r <= rings; r++) {
      const x = x0 + ((x1 - x0) * r) / rings;
      const w = r === 0 || r === rings ? 1e-4 : wAt(x), h = w * 0.92;
      const dw = (wAt(x + 0.004) - wAt(x - 0.004)) / 0.008;
      const zc = 0.008 + 0.012 * smooth(neck - 0.04, neck + 0.02, x);
      const head = smooth(neck - 0.01, neck + 0.01, x), bill = smooth(x1 - 0.022, x1 - 0.012, x);
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        bp.push(x, Math.cos(a) * w, Math.sin(a) * h + zc);
        bn.push(...norm([-dw, Math.cos(a), Math.sin(a) / 0.92]));
        const base: V3 = Math.sin(a) < 0 ? [0.07, 0.05, 0.036] : [0.035, 0.025, 0.018];
        bc.push(...add(mul(add(mul(base, 1 - head), mul([0.035, 0.026, 0.019], head)), 1 - bill), mul([0.04, 0.036, 0.03], bill)));
      }
    }
    for (let r = 0; r < rings; r++)
      for (let j = 0; j < seg; j++) {
        const a = r * (seg + 1) + j, b = a + seg + 1;
        bi.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(bp), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(bn), 3));
    g.setAttribute("colU", new BufferAttribute(new Float32Array(bc), 3));
    g.setIndex(bi);
    return g;
  };

  // ---- how they are lit
  const shadeBird = (albedo: N3, n: N3, thin: Node<"float">) => {
    const L = look.lit(positionWorld, n, albedo.mul(U.dark), {
      rough: 0.7,
      spec: 0.3,
      specWeight: 0.25,
      envWeight: 0.03,
      open: false,
    });
    // the light through a feather from the sun behind it: golden, as much as the feather lets through (`thin`), and
    // far more looking towards the sun (thin vanes scatter it forward)
    const view = normalize(positionWorld.sub(cameraPosition));
    const ahead = pow(max(dot(view, look.U.sunDir), 0), 4)
      .mul(1.6)
      .add(0.4);
    const sunHere = mix(sunVis(positionWorld), vec3(1), U.inLight);
    const back = max(dot(n, look.U.sunDir).negate(), 0);
    const glowL = (look.U.sunE as unknown as N3)
      .mul(sunHere)
      .mul(vec3(U.gold))
      .mul(
        thin
          .mul(back)
          .mul(ahead)
          .mul(U.glow)
          .mul(1 / Math.PI),
      );
    L.direct = L.direct.add(glowL);
    // a rim where the eye looks towards the sun past an edge
    const v = normalize(positionWorld.sub(cameraPosition));
    const towards = pow(max(dot(v, look.U.sunDir), 0), 3);
    const edge = pow(float(1).sub(abs(dot(n, v))), 6);
    // (only where the sun reaches the bird: in a shaft)
    const rim = sunVis(positionWorld)
      .mul(look.U.sunE as unknown as N3)
      .mul(towards.mul(edge).mul(U.rim).mul(0.02))
      .mul(vec3(1, 0.8, 0.6));
    return { L, rim };
  };
  const feathers = new NodeMaterial();
  feathers.side = DoubleSide;
  feathers.alphaToCoverage = true;
  {
    const uvA = attribute<"vec2">("uv"),
      ax = attribute<"vec4">("aux");
    const u = uvA.x,
      v = uvA.y;
    const kind = ax.x,
      notch = ax.y,
      bars = ax.z,
      lead = ax.w;
    // the vane's half width at v, of the strip's (leading side narrower), rounded at the tip, notched
    // a rounded tip: the last fifth closes as a half ellipse
    const tip = saturate(
      float(1).sub(pow(max(v.sub(0.78), 0).div(0.22), 2)),
    ).sqrt();
    const root = smoothstep(0, 0.06, v);
    const finger = mix(
      float(1),
      float(0.42),
      smoothstep(0.38, 0.56, v).mul(notch),
    );
    // u -1..1 across the strip; the shaft lies at u0 (as the strip is laid, `lead` of the width before it)
    const u0 = lead.mul(2).sub(1);
    const across = select3(
      u.lessThan(u0),
      u0.sub(u).div(u0.add(1).max(1e-3)),
      u.sub(u0).div(float(1).sub(u0).max(1e-3)),
    );
    const lead2 = u.lessThan(u0);
    const half = tip
      .mul(root)
      .mul(finger)
      .mul(select3(lead2, float(0.9), float(1)));
    const n0 = normalize(attribute<"vec3">("normal")).mul(faceDirection);
    const under = attribute<"vec3">("colU"),
      top = attribute<"vec3">("colT");
    /** a value for flight feathers, coverts, tail */
    const byKind = (fl: number, co: number, ta: number) =>
      kind.lessThan(0.5).select(float(fl), kind.lessThan(1.5).select(float(co), float(ta)));
    feathers.colorNode = Fn(() => {
      const a = saturate(half.sub(across).mul(12).add(0.5));
      If(a.lessThan(0.01), () => Discard());
      // bars across flight and tail feathers, darker towards the tip; a pale edge
      const barred = mix(
        float(1),
        smoothstep(0.3, 0.7, fract(v.mul(bars).add(0.15)))
          .mul(0.22)
          .add(0.82),
        smoothstep(0.5, 1.5, bars).mul(
          faceDirection.lessThan(0).select(float(1), float(0.3)),
        ),
      );
      // flight feathers end in a dark band; coverts and tail a little
      // (the coverts none: their tips' dark band drew a hard line where the dark of the inner wing ends)
      const darkTip = mix(
        float(1),
        float(0.45),
        smoothstep(0.7, 0.95, v).mul(byKind(1, 0, 0.4)),
      );
      const n = normalWorldOf(n0);
      const upper = faceDirection.greaterThan(0);
      const col = upper.select(top, under).mul(barred).mul(darkTip);
      // what gets through: almost nothing where feathers lie stacked (coverts, roots), the most at the trailing
      // vane's edge and the tips of the flight and tail feathers, which stand alone
      // what gets through (as the owl's and eagle's flight feathers against the sun): all of a flight or tail
      // feather's vane where it is not under the coverts, a little more towards its free edge, less over the shaft;
      // its dark bars and dark tip show as shadows in it. Coverts lie stacked and let little through.
      const flightish = kind.lessThan(0.5).or(kind.greaterThan(1.5));
      const exposed = flightish.select(
        smoothstep(0.1, 0.9, v).mul(0.85).add(0.15),
        float(1),
      );
      const vaneT = smoothstep(0, 0.14, across)
        .mul(0.7)
        .add(0.3)
        .mul(smoothstep(0.2, 1, across).mul(0.6).add(0.4));
      const barsT = mix(
        float(1),
        float(0.62),
        smoothstep(0.25, 0.75, fract(v.mul(bars).add(0.15)))
          .mul(smoothstep(0.5, 1.5, bars))
          .mul(smoothstep(0.3, 0.45, v)),
      );
      const tipT = mix(
        float(1),
        float(0.3),
        smoothstep(0.84, 1, v).mul(byKind(1, 0, 0.5)),
      );
      // coverts lie stacked and let little through, but more towards their free tips, where they lie over little
      // more than one flight feather: as much there as the flight feather beside them, so the dark of the inner wing
      // fades out into the light through the flight feathers instead of ending on a line (as an owl's)
      const alone = byKind(1, 0, 0.8).add(
        kind
          .greaterThan(0.5)
          .and(kind.lessThan(1.5))
          .select(mix(float(0.12), float(0.6), smoothstep(0.3, 1, v)), float(0)),
      );
      const thin = exposed.mul(vaneT).mul(barsT).mul(tipT).mul(alone);
      const s = shadeBird(col, n, thin);
      if (VIEW === "thin") return vec4(vec3(thin), 1);
      if (VIEW === "back")
        return vec4(vec3(max(dot(n, look.U.sunDir).negate(), 0)), 1);
      // (no rim: on a strip every edge would catch it; the free edges glow through instead)
      return vec4(s.L.direct.add(s.L.amb), a);
    })();
  }
  const bodyMat = new NodeMaterial();
  bodyMat.side = DoubleSide;
  {
    // (a closed body: its normals already face out, whichever way its triangles wind)
    const n0 = normalize(attribute<"vec3">("normal"));
    bodyMat.colorNode = Fn(() => {
      const s = shadeBird(
        attribute<"vec3">("colU"),
        normalWorldOf(n0),
        float(0),
      );
      return vec4(s.L.direct.add(s.L.amb).add(s.rim), 1);
    })();
  }
  const group = new Group();
  const wingMesh = new Mesh(geo, feathers);
  wingMesh.frustumCulled = false;
  const bodyMesh = new Mesh(body, bodyMat);
  bodyMesh.frustumCulled = false;
  group.add(wingMesh, bodyMesh);

  // ---- the pose
  let SH = 0.055, // the shoulder, out from the middle
    SHX = 0.045; // and forward
  let TAIL_X = -0.13, // the tail's root, under the vent
    TAIL_W = 0.035; // and how wide its feathers' roots spread
  let BONES = [0.13, 0.2, 0.15];
  let WSCALE = 1;
  let GSW = [-0.22, 0.26, -0.08, -0.04]; // the glide's sweep at the four knots (set at refit)
  const TAILFAN = { glide: 0.68, flap: 0.3 }; // its spread (radians, the outer feather) gliding and flapping
  // Angles are held at four knots along the arm (0..3: upper arm, forearm, hand, and the tips beyond) and blended
  // smoothly between (as 12-feather's heron), so a feather's frame turns continuously along the wing instead of
  // stepping at the elbow and wrist; only the bones' joints are piecewise.
  const KNOT = [0.5, 1.5, 2.5, 3.2];
  const blend = (v: number[], a: number) => {
    if (a <= KNOT[0]) return v[0];
    for (let i = 0; i < 3; i++)
      if (a < KNOT[i + 1]) {
        const t = (a - KNOT[i]) / (KNOT[i + 1] - KNOT[i]);
        return lerp(v[i], v[i + 1], t * t * (3 - 2 * t));
      }
    return v[3];
  };
  const side = -1; // (both wings laid as the right one; the left is reflected after)
  /** the wing's way along the arm and its up, from sweep, elevation and twist */
  const frameOf = (sw: number, e: number, tw: number) => {
    const d = norm([
      Math.sin(sw) * Math.cos(e),
      side * Math.cos(sw) * Math.cos(e),
      Math.sin(e),
    ]);
    const back0 = norm(cross([0, 0, 1], d));
    const backS = side > 0 ? back0 : mul(back0, -1);
    return {
      d,
      up: turn(norm(cross(d, backS)).map((x) => x * side) as V3, d, tw * side),
    };
  };
  const inner = new Group(); // the body's own sway, inside the page's placing
  group.remove(wingMesh, bodyMesh);
  inner.add(wingMesh, bodyMesh);
  group.add(inner);

  /** `phase` the beat (radians), `flapping` 0 (glide) .. 1, `turnRate` the bank, `air` a slow second clock (radians)
   * that keeps a glide alive: a swell running out along the wings, the tail and body leaning with it */
  const pose = (phase: number, flapping: number, turnRate = 0, air = 0) => {
    const A = flight.amp * flapping;
    const glide = 1 - flapping;
    // the downstroke a little slower than the upstroke
    const ph = phase - 0.12 * (1 - Math.cos(phase));
    const lags = [0, 0.45, 1.0, 1.5].map((l) => l * flight.lag);
    const phs = lags.map((l) => ph - l);
    const amps = [0.36, 0.5, 0.6, 0.66].map((a) => a * A);
    const dh = flight.dihedral;
    const glideE = [dh, dh * 0.7, dh * 0.4 - 0.05, dh * 0.4 + 0.02];
    // the stroke mostly below the body's line (a deep, slow downstroke; a shallow upstroke): calm, as a big raptor's
    const meanE = [-0.04, -0.1, -0.16, -0.2].map((m) => m * A);
    const swell = (i: number, k: number) => Math.sin(air - i * 0.6) * k * glide;
    // drawn in on the way up: smooth all round (no kink where it starts), most just after the top
    const folds = phs.map(
      (p) => ((1 - Math.sin(p - 0.35)) / 2) ** 2 * flapping,
    );
    const E = phs.map(
      (p, i) =>
        glideE[i] +
        meanE[i] +
        amps[i] * Math.cos(p) +
        swell(i, [0.014, 0.028, 0.042, 0.06][i]),
    );
    // (an eagle's soaring wing: the leading edge nearly straight across, the hand out to the side; drawn back on the
    // way up)
    const SW = [
      GSW[0] + 0.05 * Math.sin(phs[0]) * flapping,
      GSW[1] - 0.3 * folds[1] * flight.fold,
      GSW[2] - 0.6 * folds[2] * flight.fold,
      GSW[3] - 0.7 * folds[3] * flight.fold + swell(3, 0.015),
    ];
    // leading edge down on the way down, up on the way up, more so towards the tip
    const TW = phs.map((p, i) => {
      const s = Math.sin(p) * flapping;
      return (
        -[0.08, 0.12, 0.18, 0.24][i] * s * (s < 0 ? 1.35 : 1) + swell(i, 0.01)
      );
    });
    for (const mirror of [1, -1]) {
      const tr = turnRate * mirror;
      const sw = SW.map((v, i) => v + [0, 0, 0.08, 0.1][i] * tr); // the outer wing swept forward into the turn
      const sh: V3 = [SHX, side * SH, 0.03];
      const joints: V3[] = [sh];
      for (let b = 0; b < 3; b++)
        joints.push(
          add(joints[b], mul(frameOf(sw[b], E[b], TW[b]).d, BONES[b])),
        );
      // along the arm, 0..3: the place on the bones, and the frame of the blended angles
      const at = (s: number) => {
        const b = Math.min(2, Math.floor(s));
        const f = frameOf(blend(sw, s), blend(E, s), blend(TW, s));
        return {
          p: add(
            joints[b],
            mul(sub(joints[b + 1], joints[b]), Math.min(1, s - b)),
          ),
          d: f.d,
          up: f.up,
        };
      };
      // the air's load at a place on the wing: up on the way down, less (it spills) on the way up; steady in a glide
      const loadAt = (s: number) =>
        Math.sin(ph - blend(lags, s + 0.5) - 0.4) * flapping +
        glide * (0.4 + 0.1 * Math.sin(air - s * 0.5));
      const pushAt = (s: number) => {
        const l = loadAt(s);
        return l * (0.75 + 0.25 * l);
      };
      const backOf = (d: V3, up: V3): V3 =>
        norm(cross(up, d)).map((x) => x * side) as V3;
      const rows = wingRows.filter((r) => r.side === mirror);
      for (const r of rows) {
        for (let i = 0; i < r.n; i++) {
          const f = r.i + i;
          const t = r.n > 1 ? i / (r.n - 1) : 0;
          if (r.row === "P") {
            // primaries from the wrist (P1, i 0) to the hand's tip (P10): from straight back to almost along the hand
            const s = 2 + 0.1 + 0.88 * t;
            const a = at(s);
            const back = backOf(a.d, a.up);
            const load = loadAt(s + 0.3);
            const spread =
              lerp(0.12, 1.56, 1 - Math.pow(1 - t, 1.7)) +
              0.06 * flight.fingers * smooth(0.5, 1, t) * (t - 0.75) * 4 +
              0.05 *
                flight.fingers *
                Math.max(0, load) ** 2 *
                smooth(0.5, 1, t);
            let along = norm(
              add(mul(back, Math.cos(spread)), mul(a.d, Math.sin(spread))),
            );
            let side_ = norm(cross(a.up, along)).map((x) => x * side) as V3;
            // slots: the outer ones turn on their shafts on the way up (the blinds open as the load comes off)
            const open = flight.open * folds[3] * 0.9 * smooth(0.4, 1, t);
            side_ = turn(side_, along, open * side);
            const up = norm(cross(along, side_)).map((x) => x * side) as V3;
            // fingers splay a little up and apart in a glide
            along = norm(
              add(
                along,
                mul(
                  up,
                  0.08 * flight.fingers * smooth(0.55, 1, t) * glide * 0.5 +
                    0.04 * smooth(0.55, 1, t),
                ),
              ),
            );
            const len =
              lerp(0.29, 0.45, smooth(0, 0.7, t)) - 0.06 * smooth(0.82, 1, t);
            const bend =
              (0.05 + 0.09 * pushAt(s + 0.3)) * (0.4 + 0.6 * t) + 0.03 * t;
            lay(
              f,
              add(a.p, mul(up, -0.0015 * i)),
              along,
              side_,
              up,
              len,
              lerp(0.09, 0.062, t),
              bend,
              flight.curl * smooth(0.25, 1, t),
            );
          } else if (r.row === "S") {
            // secondaries along the forearm, straight back, leaning out a little towards the wrist
            const s = 1 + 0.04 + 0.94 * t;
            const a = at(s);
            const back = backOf(a.d, a.up);
            const along = norm(add(back, mul(a.d, 0.12 * t)));
            const side_ = norm(cross(a.up, along)).map((x) => x * side) as V3;
            lay(
              f,
              add(a.p, mul(a.up, -0.003 - 0.0008 * i)),
              along,
              side_,
              a.up,
              0.3 + 0.025 * Math.sin(t * Math.PI),
              0.095,
              0.035 + 0.04 * pushAt(s),
            );
          } else if (r.row === "T") {
            // tertials, inner upper arm, back towards the body
            const a = at(0.35 + 0.6 * t);
            const back = backOf(a.d, a.up);
            const along = norm(add(back, mul(a.d, -0.25)));
            const side_ = norm(cross(a.up, along)).map((x) => x * side) as V3;
            lay(
              f,
              add(a.p, mul(a.up, 0.004)),
              along,
              side_,
              a.up,
              lerp(0.22, 0.27, t),
              0.075,
              0.04,
            );
          } else {
            // coverts over (G) and under (U) the roots of the flight feathers, along forearm and hand
            const a = at(0.2 + 2.7 * t);
            const back = backOf(a.d, a.up);
            const along = norm(add(back, mul(a.d, 0.25 * smooth(0.6, 1, t))));
            const side_ = norm(cross(a.up, along)).map((x) => x * side) as V3;
            const off = r.row === "G" ? 0.006 : -0.006;
            // (out to the leading edge: as far forward of the bone as the outline is, in the glide)
            if (measuring)
              FWD[f] = Math.max(
                0,
                (leadAt(Math.abs(a.p[1])) - a.p[0]) / Math.max(0.3, -back[0]) -
                  0.012,
              );
            const len =
              lerp(0.16, 0.13, t) * (r.row === "U" ? 1.1 : 1) * (1 + 0.24 * (fract1(Math.sin(i * 12.9898 + (r.row === "U" ? 3.1 : 0)) * 43758.5453) - 0.5)) + FWD[f];
            lay(
              f,
              add(add(a.p, mul(a.up, off)), mul(back, -0.012 - FWD[f])),
              along,
              side_,
              a.up,
              len,
              0.09,
              r.row === "G" ? 0.02 : -0.02,
            );
          }
        }
      }
      if (mirror > 0)
        for (const r of rows)
          for (let v = r.i * (K + 1) * 2; v < (r.i + r.n) * (K + 1) * 2; v++) {
            pos[v * 3 + 1] *= -1;
            nrm[v * 3 + 1] *= -1;
          }
    }
    // the tail: twelve, fanned more in a glide and as it turns, flexing against the bob, steering with the air
    const fan =
      TAILFAN.flap +
      (TAILFAN.glide - TAILFAN.flap + 0.05 * Math.sin(air)) *
        glide *
        flight.fan +
      0.1 * Math.abs(turnRate);
    const pitchT =
      -0.04 +
      0.035 * Math.sin(ph - 1.2) * flapping +
      0.02 * Math.sin(air + 1) * glide;
    const twistT = 0.04 * turnRate + 0.03 * Math.sin(air + 0.4) * glide;
    for (let i = 0; i < R12; i++) {
      const t = i / (R12 - 1) - 0.5;
      const a = t * 2 * fan + 0.04 * turnRate;
      const along: V3 = norm([
        -Math.cos(a),
        Math.sin(a),
        pitchT + twistT * t * 2,
      ]);
      const up: V3 = [0, 0, 1];
      const side_ = norm(cross(along, up)); // (so its normal is up, as the wings')
      lay(
        tail0 + i,
        [TAIL_X, t * TAIL_W, 0.005 - Math.abs(t) * 0.004 - 0.001 * i],
        along,
        side_,
        up,
        0.24 - 0.025 * Math.abs(t * 2),
        0.085,
        0.03,
      );
    }
    posA.needsUpdate = true;
    nrmA.needsUpdate = true;
    // the body rides the stroke (lowest half way down) and pitches a little with it; gliding it sinks a touch and
    // leans from side to side as the air shifts
    inner.position.z =
      -0.025 * flapping * Math.cos(ph - 0.3) +
      glide * (-0.006 + 0.006 * Math.sin(air + 0.8));
    inner.rotation.set(
      0.05 * Math.sin(air + 2) * glide,
      0.035 * Math.sin(ph + 0.7) * flapping - 0.01 * glide,
      0.015 * Math.sin(air * 0.5 + 1) * glide,
    );
  };
  /** fits the flight feathers' lengths to the outline (and the coverts out to its leading edge), in the glide; again
   * whenever the outline or the glide's sweep changes */
  const refit = () => {
    LEN.fill(0);
    FWD.fill(0);
    if (!drawn) {
      BONES = [0.13, 0.2, 0.15];
      GSW = [
        -0.22,
        0.26,
        -0.08 - flight.crescent * 0.5,
        -0.04 - flight.crescent,
      ];
      TAILFAN.glide = 0.68;
      TAILFAN.flap = 0.3;
    } else {
      // the arm laid under the drawn leading edge: the wrist and the hand's tip on it (a little behind, for the coverts),
      // the elbow bent back between shoulder and wrist (the bones keep their 0.13 : 0.2 ratio)
      const o = drawn.o;
      const span = Math.max(...drawn.wing.map((p) => p[1]));
      const tip = drawn.wing.reduce((a, p) => (p[1] > a[1] ? p : a));
      const cosE = Math.cos(flight.dihedral);
      const S: [number, number] = [SHX, SH];
      const W: [number, number] = [
        leadAt(o.wrist * span) - 0.012,
        o.wrist * span,
      ];
      const H: [number, number] = [
        leadAt(o.hand * span) - 0.015,
        o.hand * span,
      ];
      const ang = (a: [number, number], b: [number, number]) =>
        Math.atan2(b[0] - a[0], b[1] - a[1]);
      const dist = (a: [number, number], b: [number, number]) =>
        Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d = dist(S, W);
      const l1 = (d / 0.92) * (0.13 / 0.33),
        l2 = (d / 0.92) * (0.2 / 0.33);
      const A = Math.acos(
        Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))),
      );
      const sw0 = ang(S, W) - A;
      const E: [number, number] = [
        S[0] + l1 * Math.sin(sw0),
        S[1] + l1 * Math.cos(sw0),
      ];
      const lt = dist(H, tip);
      // (the tips' knot: aimed so the outer primary, curling back, ends at the drawn tip; its curl turns its chord
      // back by about atan(curl·length), and what is left is put right below by looking where it lands)
      GSW = [sw0, ang(E, W), ang(W, H), ang(H, tip) + Math.atan(flight.curl * lt)];
      BONES = [l1 / cosE, l2 / cosE, dist(W, H) / cosE];
      // the tail spread as wide as the drawing, its outer feather's vane at the edge
      if (drawn.tail) {
        // (from its back part only: by the body any outline is wide for its length)
        const tailLen = TAIL_X - Math.min(...drawn.tail.map((p) => p[0]));
        let widest = 0;
        for (const [x, y] of drawn.tail)
          if (x < TAIL_X - 0.55 * tailLen)
            widest = Math.max(
              widest,
              Math.atan2(Math.abs(y) - TAIL_W / 2, TAIL_X - x),
            );
        TAILFAN.glide = Math.max(0.15, widest - 0.16);
        TAILFAN.flap = TAILFAN.glide * 0.45;
      } else {
        TAILFAN.glide = 0.68;
        TAILFAN.flap = 0.3;
      }
    }
    WSCALE = drawn ? Math.max(0.7, Math.min(1.6, Math.max(...drawn.wing.map((p) => p[1])) / 0.93)) : 1;
    const measure = () => {
      LEN.fill(0);
      FWD.fill(0);
      measuring = true;
      pose(0, 0);
      measuring = false;
      pose(0, 0);
    };
    measure();
    if (drawn) {
      // the outer primary's leading tip, as laid, against the drawn tip (seen from the hand's tip): turn the tips'
      // knot by what it is off, and lay again
      const span = Math.max(...drawn.wing.map((p) => p[1]));
      const tip = drawn.wing.reduce((a, p) => (p[1] > a[1] ? p : a));
      const Hy = drawn.o.hand * span,
        H: [number, number] = [leadAt(Hy) - 0.015, Hy];
      const r = wingRows.find((w) => w.side === 1 && w.row === "P");
      if (r && r.n > 0) {
        const v = ((r.i + r.n - 1) * (K + 1) + K) * 2;
        for (let it = 0; it < 4; it++) {
          const at: [number, number] = [pos[v * 3], Math.abs(pos[v * 3 + 1])];
          const err = Math.atan2(tip[0] - H[0], tip[1] - H[1]) - Math.atan2(at[0] - H[0], at[1] - H[1]);
          if (Math.abs(err) < 0.004) break;
          GSW[3] += err;
          measure();
        }
      }
    }
  };
  /** builds the wing and tail to a drawn outline (null: the analytic one) */
  const defaultBody = bodyMesh.geometry;
  const setOutline = (o: BirdOutline | null) => {
    // the wing's shoulder where its leading edge meets the body, the tail's root a little before where it is drawn
    // from, the body as drawn
    SH = 0.055;
    SHX = 0.045;
    TAIL_X = -0.13;
    TAIL_W = 0.035;
    if (bodyMesh.geometry !== defaultBody) bodyMesh.geometry.dispose();
    bodyMesh.geometry = defaultBody;
    if (o && o.wing.length >= 3) {
      SH = Math.min(0.2, Math.max(0.03, o.wing[0][1] - 0.005));
      SHX = o.wing[0][0] - 0.015;
      if (o.tail?.length >= 2) {
        TAIL_X = o.tail[0][0] - 0.03;
        TAIL_W = Math.min(0.15, Math.max(0.01, o.tail[0][1] * 0.78));
      }
      if (o.body && o.body.length >= 3) {
        const b = splineOf(o.body);
        bodyMesh.geometry = bodyFrom([...b, ...b.slice().reverse().map(([x, y]) => [x, -y] as [number, number])]);
      }
    }
    if (!o || o.wing.length < 3) drawn = null;
    else {
      const w = splineOf(o.wing);
      const t = o.tail && o.tail.length >= 2 ? splineOf(o.tail) : null;
      drawn = {
        o,
        wing: [...w, [w[w.length - 1][0], 0], [w[0][0], 0]],
        tail: t
          ? [
              ...t,
              ...t
                .slice()
                .reverse()
                .map(([x, y]) => [x, -y] as [number, number]),
            ]
          : null,
      };
    }
    refit();
  };
  refit();
  return {
    group,
    pose,
    U,
    flight,
    wing,
    refit,
    setOutline,
    leadAt,
    trailAt,
    geometry: geo,
    featherCount: nF,
    tail0,
    K,
  };
}

const VIEW = new URLSearchParams(location.search).get("birdView"); // (a check: "thin", "back")
// (small TSL helpers)
const select3 = <T extends Node>(c: Node<"bool">, a: T, b: T) =>
  c.select(a, b) as T;
/** a normal in the bird's frame, to the world (the mesh is only turned and moved) */
const normalWorldOf = (n: N3) =>
  normalize(modelWorldMatrix.mul(vec4(n, 0)).xyz) as N3;
