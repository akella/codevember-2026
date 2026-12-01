import {
  Fn,
  cos,
  float,
  floor,
  int,
  max,
  mix,
  mod,
  mx_noise_float,
  normalView,
  diffuseColor,
  output,
  positionWorld,
  sin,
  smoothstep,
  sqrt,
  step,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from "three/tsl";
import { MeshLambertNodeMaterial, Vector2, Vector4 } from "three/webgpu";
import { fractalThreshold, uBandDither } from "../pixel/fractal-dither";
import { STEPS } from "../pixel/ramps";
import { LOOP, PERIOD } from "./helix";

type N = any; // TSL nodes are dynamically typed; keep the helpers readable.

// ---- clocks ---------------------------------------------------------------

/**
 * Loop phase, 0..1 over one loop, driven by ssam's playhead (so exports are
 * deterministic) and snapped to the animation frame rate: hand-animated pixel
 * art holds each frame for a few ticks, and smooth 60fps motion gives the
 * trick away.
 *
 * Nothing in the scene reads wall-clock time. Every animation is some whole
 * number of cycles of this phase, which is what makes the loop seamless.
 */
export const uLoop = uniform(0);

/** Angle that completes exactly `n` revolutions per loop. */
export const cycles = (n: number) => uLoop.mul(Math.round(n) * Math.PI * 2);
/** Whole cycles per loop that come closest to `hz` cycles per second. */
export const perLoop = (hz: number) =>
  Math.max(1, Math.round(hz * LOOP.seconds));

/**
 * Foliage runs on its own, slower clock (8 held frames a second), as
 * ink-studio does: plants read as painted cels rather than simulated cloth.
 */
export const uWind = uniform(0);
export const windCycles = (n: number) => uWind.mul(Math.round(n) * Math.PI * 2);
/**
 * This frame's wind, saturated: v / (1 + |v|). Plants lean by this, so a
 * breeze bends them almost linearly and a gust cannot fold them flat.
 */
export const uFlex = uniform(new Vector2(0.5, 0.15));

/**
 * Noise that scrolls and still loops. Scrolling noise is not periodic, so the
 * scroll axis is bent into a circle of radius `r` and `theta` walks around it:
 * any whole number of revolutions lands back on the same values.
 */
export const ringNoise = (theta: N, r: number, across: N, seed = 0) =>
  mx_noise_float(
    vec3(
      cos(theta)
        .mul(r)
        .add(seed * 3.1),
      sin(theta)
        .mul(r)
        .add(seed * 1.7),
      across,
    ),
  );

// ---- the lava wave ----------------------------------------------------------
//
// The stream is water. Once per period a slug of lava comes down it, slowly:
// it floods the floor from wall to wall, burns every plant it passes, and
// leaves bare scorched stone; the water closes in behind it, and some way
// further back the green returns. Everything about a point's state follows
// from one number: how far behind the wave front it is.

/** Lengths of the wave's stages, in radians along the spiral. */
export const WAVE = {
  body: 1.7, // length of the slug of lava itself
  ahead: 0.35, // plants start to glow this far before the front arrives
  burn: 0.5, // ...and are gone this far behind it
  bare: 2.1, // then nothing grows for this long
  regrow: 3.6, // and this is how long growing back takes
};
/** Angle of the wave front along the spiral, within the built period. */
export const uWave = uniform(0);

/**
 * Radians by which a point at angle `t` trails the wave front: 0 at the
 * front, growing behind it, and just under one period right before the
 * *next* front arrives (every copy of the period has its own wave).
 */
export const behindWave = (t: N) => {
  const d = uWave.sub(t);
  return d.sub(floor(d.div(PERIOD)).mul(PERIOD));
};
/** 1 where the stream is lava: from the front back to the end of the slug. */
export const lavaAt = (d: N) => step(d, WAVE.body);
/** Height of the surge: a steep leading edge and a long tail. */
export const waveFlood = (d: N) =>
  smoothstep(0.0, 0.16, d).mul(smoothstep(1.9, 0.5, d));
/** Heat thrown by the wave, including the glow that runs ahead of it. */
export const waveHeat = (d: N) =>
  max(waveFlood(d), smoothstep(PERIOD - WAVE.ahead, PERIOD, d).mul(0.6));
/** 0 untouched -> 1 burnt out. Only meaningful close behind the front. */
export const waveBurn = (d: N) => d.div(WAVE.burn).clamp(0, 1);
/** 0 bare -> 1 fully grown back. `sooner` (radians) starts it earlier. */
export const waveGrowth = (d: N, sooner = 0) =>
  d
    .sub(WAVE.burn + WAVE.bare - sooner)
    .div(WAVE.regrow)
    .clamp(0, 1);

// ---- what the wave does to a leaf --------------------------------------------
//
// A plant is built from flakes (a triangle, or a whole round dab of leaf).
// Each flake exists twice: as a piece of the plant's mesh (scene/props.ts),
// and as a splat (scene/splats.ts) that takes over while it burns and that
// brings it back when it regrows. Both read the same clocks, from here, so
// the hand-over between them happens at the same instant in the same place.

/** Distance from its root, at scale 1, of the furthest thing any plant grows. */
export const REACH = 4.4;
/**
 * How far behind the front (radians) a plant's burning is over: the last
 * spark has gone out, and what happens next is growing back.
 */
export const ASH_END = 1.7;
/**
 * A flake's mesh shrinks away between these two moments on its burn clock
 * (see `flakeClocks`), as its splat takes over.
 */
export const FLAKE_GONE = [0.1, 0.3];
/** How far the front of new growth runs ahead of its tail, up a plant. */
export const GROW_LEAD = 1.5;

/**
 * Where a flake is in its life, from the angle its plant stands at, how far
 * along the plant it sits (0 root .. 1 the tip of the tallest tree) and its
 * own random number.
 *
 *   d  radians behind the wave front
 *   x  burning: 0 when it catches (tips first, each flake in its own time),
 *      1 about a second and a half later
 *   g  growing back: below 0 not yet, 0..1 while it unfolds, above 1 done.
 *      The front of the growth runs up the plant from its root.
 */
export const flakeClocks = (plantT: N, along: N, dice: N) => {
  const d = behindWave(plantT);
  const caught = along.oneMinus().mul(0.25).add(dice.mul(0.4));
  const x = d.sub(caught).div(0.6);
  const g = d
    .sub(WAVE.burn + WAVE.bare)
    .div(WAVE.regrow)
    .mul(1 + GROW_LEAD)
    .sub(along.mul(GROW_LEAD));
  return { d, x, g };
};

/**
 * How far a point on a plant leans downwind, in units of `uFlex`, after
 * ink-studio's airflow model. `sway` = (reach, phase): reach was baked per
 * vertex as (distance from the root)^2, a cantilever pinned at the base and
 * free at the tip. The plant leans by reach * flex and nods around that
 * lean; it never swings back past upright, which is what makes it read as
 * wind instead of as a pendulum. The tip lags the base, so a wave runs up
 * each stem. Whole numbers of nods per loop keep the loop closed.
 */
export const windLean = (sway: N) => {
  const reach = sway.x.mul(0.5);
  const phase = sway.y.sub(sqrt(sway.x.min(1.5)).mul(1.4));
  const nod = sin(windCycles(perLoop(0.375)).add(phase))
    .mul(0.34)
    .add(
      sin(windCycles(perLoop(0.69)).add(phase.mul(1.81)).add(0.85)).mul(0.16),
    )
    .add(0.5);
  return reach.mul(nod);
};

// ---- dither ---------------------------------------------------------------

const BAYER = uniformArray(
  [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
    (v) => (v + 0.5) / 16,
  ),
);

/** 4x4 ordered-dither threshold in [0,1) for a pixel coordinate. */
export const bayer4 = Fn(([p]: [N]) => {
  const x = int(mod(p.x, 4));
  const y = int(mod(p.y, 4));
  return BAYER.element(y.mul(4).add(x));
});

/** World height of the cone's apex, the point everything zooms about. */
export const uApex = uniform(0);
/** How much of the zoom is being applied on screen rather than in the pose. */
export const uGlide = uniform(1);

// ---- what materials write ---------------------------------------------------
//
// Materials do not output colour. They output the *ingredients* of a pixel-art
// decision, and the resolve pass (pixel/pipeline.ts) makes the decision:
//
//   r  palette ramp id (+64 when the surface is its own light source);
//      its fraction may carry the surface's own dither threshold
//   g  light value t: 0 = darkest swatch of the ramp, 1 = lightest
//   b  lava light received, kept separate so it can swap the ramp to "ember"
//   a  1 - fog (0 is reserved for "nothing drawn here")
//
// Light is a number, not a colour, which leaves the colour channels of
// three's own lighting free to carry two of them at once. The sky and the
// sun are pure green, the lamps that ride the lava are pure red, and the lit
// result of a white surface then holds both, each with its own shadows:
//
//   output.g  daylight         output.r  lava light
//   output.b  daylight again, but with no shadows from the sun: foliage is
//             lit by its normals alone (see props.ts), yet it does need the
//             shadows the lava throws, and a mesh cannot take one light's
//             shadows and refuse another's

/**
 * How much of the lava's glow surfaces still work out for themselves, without
 * shadows: the soft fill from the whole length of the slug. The rest of the
 * warm light comes from the lamps (scene/lamp.ts), which do cast shadows;
 * too much fill and there is nowhere left for those shadows to fall.
 */
export const LAMP_FILL = 0.4;

/**
 * The lamps, as the materials need them. Two things about a light have to
 * follow the spiral's scale, its power and its range, and three refreshes
 * both only once per *frame*; around a re-pose one frame holds two draws of
 * the spiral at two different scales (see index.ts). So the light itself is
 * given a generous range that holds for the whole frame, and the real one is
 * applied here, from numbers that are set for every draw:
 *
 *   LAMPS[i]      where lamp i is in the world, and how far it carries
 *   LAMP_RANGE[i] the range three is using for it this frame
 *   uLampGain     the scale the spiral is being drawn at
 */
export const LAMPS = [0, 1, 2].map(() => new Vector4(0, 0, 0, 1));
export const LAMP_RANGE = LAMPS.map(() => new Vector4(1, 0, 0, 0));
const uLamps = uniformArray(LAMPS) as N;
const uLampRange = uniformArray(LAMP_RANGE) as N;
export const uLampGain = uniform(1);

/**
 * The lava light the lamps cast on this fragment: three's own lit result
 * (red channel, shadows included), made independent of the spiral's scale and
 * faded out smoothly towards the limit of the lamp's reach.
 */
export const lampCast = Fn(() => {
  let best: N = float(0);
  let fix: N = float(0);
  for (let i = 0; i < LAMPS.length; i++) {
    const lamp = uLamps.element(i);
    const far = positionWorld.sub(lamp.xyz).length();
    // the falloff wanted: gone, smoothly, at the lamp's reach
    const x = far.div(lamp.w).min(1);
    const mine = x.mul(x).oneMinus();
    const wanted = mine.mul(mine);
    // the falloff three applied (its range window), to take back out
    const y = far.div(uLampRange.element(i).x).min(1);
    const theirs = y.mul(y).mul(y).mul(y).oneMinus();
    const applied = theirs.mul(theirs).max(0.05);
    // the lamp that matters here is the one this fragment is deepest inside
    const nearer = step(best, wanted);
    fix = mix(fix, wanted.div(applied), nearer);
    best = max(best, wanted);
  }
  return output.r.mul(uLampGain).mul(fix);
});

/**
 * Let lava light shine *through* a material. `amount` (0..1, per fragment)
 * is how much of it ignores which way the surface faces: a leaf glows when
 * the fire is behind it, where a stone would stay dark. Daylight keeps its
 * ordinary Lambert falloff. The lamps' shadows still apply, so a lit crown
 * is cut by the shadow of whatever stands between it and the lava.
 */
export const lampShinesThrough = (
  material: MeshLambertNodeMaterial,
  amount: N,
) => {
  material.setupLightingModel = function () {
    const model = MeshLambertNodeMaterial.prototype.setupLightingModel.call(
      this,
    ) as any;
    model.direct = ({ lightDirection, lightColor, reflectedLight }: any) => {
      const facing = normalView.dot(lightDirection);
      const hard = facing.clamp();
      const through = mix(hard, facing.abs().mul(0.55).add(0.45), amount);
      // lava light is the red channel, daylight the other two
      reflectedLight.directDiffuse.addAssign(
        vec3(through, hard, hard)
          .mul(lightColor)
          .mul(diffuseColor.rgb)
          .mul(1 / Math.PI),
      );
    };
    return model;
  };
};

/** Marks a ramp id as self-lit: no rim ink, no ember swap. */
export const EMISSIVE = 64;

/**
 * Lower turns sink into the dusk instead of ending: the spiral is endless,
 * and this is what hides the fact that only a few copies of it exist.
 */
export const fogKeep = max(
  smoothstep(
    -15.5,
    -6.5,
    // The fog belongs to the world, not to the spiral. While a pose is held
    // the picture is zoomed on screen instead (see index.ts), so the height
    // a surface *appears* at is its own height scaled about the apex.
    positionWorld.y.sub(uApex).mul(uGlide).add(uApex),
  ),
  0.02,
);

/**
 * A lit surface. `output` is three's own Lambert result for a white surface:
 * daylight in green and lava light in red (see above), shadows included.
 */
export const surfaceOutput = ({
  ramp,
  bias = 0,
  lamp = 0,
  floorLight = 0,
  shift = 0,
  ditherAt,
  open = 0,
}: {
  /** Palette ramp id. */
  ramp: N;
  /** Smooth nudge to the light value (a fraction of the whole ramp). */
  bias?: N;
  /**
   * Lava light the surface works out for itself (the glow of the slug right
   * beside it, a leaf that is alight), on top of what the lamps cast on it.
   */
  lamp?: N;
  /** Minimum light value. */
  floorLight?: N;
  /**
   * Whole swatches to step up or down, applied after dithering. This is how
   * texture is painted: a brick is one swatch lighter, mortar one darker.
   * It never dithers, so it must be a whole number.
   */
  shift?: N;
  /**
   * 2D coordinate glued to the surface. Given one, the surface dithers with
   * dots that live at those coordinates instead of with the screen-space
   * pattern (see pixel/fractal-dither.ts). The threshold rides in the
   * fraction of the ramp id; a fraction of 0 means "none supplied".
   */
  ditherAt?: N;
  /** 1 = the sun casts no shadows on this surface (0..1, per fragment). */
  open?: N;
}) => {
  const day = open === 0 ? output.g : mix(output.g, output.b, open);
  const smooth = max(day, floorLight).add(bias);
  // What the lamps cast is compressed at the top: right beside the lava it
  // is several times brighter than anything else, and uncompressed it would
  // bleach everything near the front to the palest ember swatch.
  const cast = lampCast().toVar();
  const glow = float(lamp).add(cast.div(cast.mul(0.7).add(1)));
  // ids arrive through vertex interpolation, which can land a hair under
  // the integer: snap them, since the fraction now carries meaning
  let id: N = floor(float(ramp).add(0.5));
  if (ditherAt !== undefined) {
    // How far into the dithered zone around the nearest ramp step we are:
    // 0 = all the darker swatch, 1 = all the brighter one. Only the smooth
    // light counts. Dots are a few pixels across and can shade a gradient,
    // but they cannot draw detail finer than themselves.
    const t = smooth.add(glow).mul(STEPS);
    const coverage = t
      .sub(floor(t.add(0.5)))
      .div(max(uBandDither, 0.05))
      .add(0.5)
      .clamp(0, 1);
    const threshold = fractalThreshold(ditherAt, coverage);
    id = id.add(threshold.clamp(0, 1).mul(0.875).add(0.0625));
  }
  // a whole-swatch shift is exactly 1/STEPS of light: it moves the band
  // without moving where the pixel sits inside the dithered zone
  const light = smooth.add(float(shift).div(STEPS)).max(0.01);
  return vec4(id, light, glow, fogKeep);
};

/**
 * A surface that is its own light: `t` picks the swatch directly. `ramp` may
 * be decided per fragment (the stream is water here and lava there).
 */
export const emissiveOutput = (ramp: N, t: N) =>
  vec4(floor(float(ramp).add(0.5)).add(EMISSIVE), t, 0, fogKeep);
