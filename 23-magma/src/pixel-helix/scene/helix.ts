import { Vector3 } from "three/webgpu";

// Shared maths for the spiral ramp. Everything in the scene (stone, lava,
// plants, vines, rocks) is placed in "ramp space":
//   t – angle travelled around the axis (radians, grows downstream)
//   s – radial offset from the channel centreline (+ = outwards)
//   h – height above the nominal floor
//
// The ramp is a *self-similar* conical helix: every turn is the previous one
// scaled by `P.k` about the cone's apex (the origin). So scaling the whole
// thing by k^-N maps turn j+N exactly onto turn j — which is what lets the
// camera pull away forever and still loop.
export const TAU = Math.PI * 2;

export const LOOP = {
  turns: 3, // N: content repeats (scaled) every N turns; one loop zooms out N turns
  seconds: 48,
  fps: 12, // animation is held on these ticks, like hand-drawn sprites
};

// The proportions of a helicoid rather than of a stacked tower: a slim ramp
// with a tall pitch and only a little growth per turn. The gap between one
// turn and the next is three times the thickness of the slab, so from the
// side you look straight through it at the far half of the same turn, and
// can follow the stream (and the lava) the whole way round.
export const P = {
  k: 1.14, // growth per turn: the least that still lets a fall land on the turn below
  pitch: 4.8, // vertical drop per turn, at scale 1
  r0: 3.3, // centreline radius at scale 1
  hw: 1.25, // half width of the stone slab
  wallT: 0.28, // outer wall thickness
  wallH: 0.46, // outer wall height
  rimH: 0.2, // inner kerb height
  floorHW: 0.91, // half width of the walkable floor
  lavaY: -0.05, // lava surface height
};

/** Angular length of the one period of content that actually gets built. */
export const PERIOD = LOOP.turns * TAU;
/** Scale between one period copy and the next. */
export const PERIOD_SCALE = Math.pow(P.k, LOOP.turns);
/** Depth of the scale-1 turn below the apex. */
export const H0 = P.pitch / (P.k - 1);

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smoothstep = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const gauss = (x: number, sigma: number) =>
  Math.exp(-(x * x) / (2 * sigma * sigma));

/** Shortest signed angular distance, modulo the period. */
export const wrap = (d: number) => d - PERIOD * Math.round(d / PERIOD);
/**
 * Snap a frequency so `sin(harm(f) * t)` closes over the period. Without this
 * the walls and the lava would not line up where two period copies meet.
 */
export const harm = (f: number) =>
  Math.max(1, Math.round(f * LOOP.turns)) / LOOP.turns;

/** Local scale of the ramp at angle t. */
export const sigma = (t: number) => Math.pow(P.k, t / TAU);

export function point(t: number, s: number, h: number, out = new Vector3()) {
  const g = sigma(t);
  const r = (P.r0 + s) * g;
  return out.set(Math.cos(t) * r, (h - H0) * g, Math.sin(t) * r);
}
export const radialDir = (t: number, out = new Vector3()) =>
  out.set(Math.cos(t), 0, Math.sin(t));
/** Downstream direction (the spiral widens and sinks as it turns). */
export function tangentDir(t: number, out = new Vector3()) {
  const e = Math.log(P.k) / TAU;
  return out
    .set(
      -Math.sin(t) * P.r0 + e * Math.cos(t) * P.r0,
      -e * H0,
      Math.cos(t) * P.r0 + e * Math.sin(t) * P.r0,
    )
    .normalize();
}

/** Where radial offset `s` on one turn sits on the turn below / above it. */
export const toLower = (s: number) => (P.r0 + s) / P.k - P.r0;
export const toUpper = (s: number) => (P.r0 + s) * P.k - P.r0;

// ---- falls ----------------------------------------------------------------

/** Angles where a turn spills over its wall onto the turn below. */
export const FALL_TS = [...Array(LOOP.turns).keys()].map(
  (i) => (i + [0.2, 0.42, 0.65][i % 3]) * TAU,
);

const FALL_G = 12;
const FALL_V0 = 0.12; // barely thrown: the turn below is only just wider
const FALL_DROP = P.pitch - P.lavaY * (P.k - 1);
const FALL_DUR = Math.sqrt((2 * FALL_DROP) / FALL_G);
/** Radial offset, on the lower turn, where a fall touches down. */
export const LAND_S = toLower(P.hw + 0.05 + FALL_V0 * FALL_DUR);

/** Gaussian bump around every fall's lip: 1 at the lip, `width` radians wide. */
export const fallNear = (t: number, width: number) =>
  Math.min(
    1,
    FALL_TS.reduce((acc, f) => acc + gauss(wrap(t - f), width), 0),
  );
/** Same, around every landing spot (one turn downstream of a lip). */
export const landNear = (t: number, width: number) => fallNear(t - TAU, width);

// ---- lava river -------------------------------------------------------------

/** Centre of the meandering lava stream. */
export function lavaS(t: number) {
  let s =
    0.4 * Math.sin(harm(1.7) * t + 0.9) + 0.1 * Math.sin(harm(4.3) * t + 2.0);
  // swing out to each notch in the wall, and meet each fall on the turn below
  for (const f of FALL_TS) {
    s += (P.floorHW - 0.28 - s) * gauss(wrap(t - f), 0.24);
    s += (LAND_S - 0.05 - s) * gauss(wrap(t - f - TAU), 0.3);
  }
  return s;
}
export const lavaW = (t: number) => 0.31 + 0.06 * Math.sin(harm(3.1) * t + 1.0);
export const lavaInner = (t: number) => lavaS(t) - lavaW(t);
export const lavaOuter = (t: number) =>
  lerp(lavaS(t) + lavaW(t), P.hw + 0.05, fallNear(t, 0.085));
/** Signed distance to the lava band across the channel (negative = inside). */
export const lavaDist = (t: number, s: number) =>
  Math.max(lavaInner(t) - s, s - lavaOuter(t));

/** 1 inside the gap in the outer wall that lets the lava through. */
export const notch = (t: number) =>
  Math.max(
    ...FALL_TS.map((f) => 1 - smoothstep(0.1, 0.2, Math.abs(wrap(t - f)))),
  );

export const wallHeight = (t: number) =>
  lerp(
    P.wallH +
      0.09 * Math.sin(harm(5.3) * t + 1.0) +
      0.05 * Math.sin(harm(17.0) * t),
    -0.1,
    notch(t),
  );

/** Floor height: a shallow river bed carved under the lava. */
export const bed = (t: number, s: number) =>
  -0.13 * smoothstep(0.3, -0.1, lavaDist(t, s));

/** Underside of the slab is a shallow vault. */
export const under = (s: number) => -0.3 - 0.25 * (s / P.hw) * (s / P.hw);

/** Is the turn above hanging over this spot? */
export const hasCeiling = (s: number) => s < toLower(P.hw) + 0.05;

/**
 * The lavafalls, in the coordinates of the built period. A fall that starts
 * on the last turn lands in the *next* copy; `landing` is that same spot
 * folded back into this copy, so every copy shows every splash.
 */
export const FALLS = FALL_TS.map((ft) => {
  const g = sigma(ft);
  const origin = point(ft, P.hw + 0.05, P.lavaY);
  const out = radialDir(ft);
  const touchdown = origin
    .clone()
    .addScaledVector(out, FALL_V0 * FALL_DUR * g)
    .setY(origin.y - FALL_DROP * g);
  const folds = ft + TAU >= PERIOD ? 1 / PERIOD_SCALE : 1;
  return {
    t: ft,
    scale: g,
    origin,
    out,
    v0: FALL_V0 * g,
    g: FALL_G * g,
    drop: FALL_DROP * g,
    landing: touchdown.multiplyScalar(folds),
    landingScale: g * P.k * folds,
  };
});

// ---- deterministic randomness ---------------------------------------------

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
