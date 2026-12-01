import {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  cos,
  exp,
  float,
  fract,
  mix,
  mx_noise_float,
  positionLocal,
  select,
  sin,
  smoothstep,
  step,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  Vector3,
} from "three/webgpu";
import { RAMP } from "../pixel/ramps";
import {
  FALLS,
  H0,
  LOOP,
  P,
  PERIOD,
  TAU,
  lavaInner,
  lavaOuter,
  lerp,
  mulberry32,
  point,
  tangentDir,
} from "./helix";
import {
  WAVE,
  behindWave,
  cycles,
  emissiveOutput,
  lampCast,
  lampShinesThrough,
  lavaAt,
  ringNoise,
  uFlex,
  uLoop,
  uWave,
  waveFlood,
} from "./shared";

// The stream that runs down the spiral. It is water: a narrow teal channel,
// thin falls through the notches. Once per period a slug of lava comes down
// it, and where the two meet, steam.

const UP = new Vector3(0, 1, 0);

// ---- river ----------------------------------------------------------------

function riverGeometry() {
  const nt = LOOP.turns * 160;
  const nc = 10;
  const cols = nc + 1;
  const pos = new Float32Array((nt + 1) * cols * 3);
  const uvs = new Float32Array((nt + 1) * cols * 2);
  const across = new Float32Array((nt + 1) * cols);
  const p = new Vector3();
  for (let i = 0; i <= nt; i++) {
    const t = (PERIOD * i) / nt;
    const a = lavaInner(t) - 0.12;
    const b = Math.min(lavaOuter(t) + 0.12, P.hw + 0.06);
    for (let j = 0; j < cols; j++) {
      const k = j / nc;
      const s = lerp(a, b, k);
      point(t, s, P.lavaY, p);
      const o = i * cols + j;
      pos.set([p.x, p.y, p.z], o * 3);
      uvs.set([t, k * 2 - 1], o * 2);
      across[o] = s; // where the stream runs, so the surge can spread it
    }
  }
  const index: number[] = [];
  for (let i = 0; i < nt; i++)
    for (let j = 0; j < nc; j++) {
      const a = i * cols + j;
      index.push(a + 1, a, a + cols, a + 1, a + cols, a + cols + 1);
    }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setAttribute("aAcross", new BufferAttribute(across, 1));
  geo.setIndex(index);
  return geo;
}

/**
 * One layer of noise flowing downstream. `perTurn` = how many times the
 * pattern repeats per turn, `speed` = turns per second it travels. Both get
 * rounded to whole numbers of repeats per period and of laps per loop, so the
 * layer tiles across period copies *and* returns to its start when the loop
 * does. `freq` is the look: noise cycles per world unit along the flow.
 */
const flowLayer = (
  perTurn: number,
  speed: number,
  freq: number,
  across: any,
  seed: number,
) => {
  const N = LOOP.turns;
  const waves = Math.round(perTurn * N);
  const laps = Math.max(1, Math.round((speed * LOOP.seconds * waves) / N));
  const theta = uv()
    .x.mul(waves / N)
    .sub(cycles(laps));
  return ringNoise(theta, (freq * P.r0 * N) / waves, across, seed);
};

function riverMaterial() {
  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  mat.fog = false;

  // The surge. Where the lava is passing, the stream swells out of its bed
  // until it runs from wall to wall, and stands a little proud of the banks.
  const surge = waveFlood(behindWave(uv().x));
  const aAcross = attribute("aAcross", "float");
  // this turn's own scale, read back off the geometry: the vertex sits at
  // radius (r0 + across) * scale from the axis
  const flat = vec3(positionLocal.x, 0, positionLocal.z);
  const turnScale = flat.length().div(aAcross.add(P.r0));
  const spread = uv()
    .y.mul(P.floorHW * 0.98)
    .sub(aAcross)
    .mul(surge);
  mat.positionNode = positionLocal
    .add(flat.normalize().mul(spread).mul(turnScale))
    .add(vec3(0, surge.mul(0.15).mul(turnScale), 0));

  // The stream is its own light: a value picks the swatch directly, on the
  // water ramp or the lava ramp.
  mat.outputNode = Fn(() => {
    const v = uv().y;
    const centre = abs(v).oneMinus();

    // The edge between water and lava is not a ruled line: where exactly the
    // front is depends on where you are across the stream, and on the bed.
    const ragged = mx_noise_float(vec3(v.mul(2.4), uv().x.mul(1.6), 3.3));
    const d = behindWave(uv().x.sub(ragged.mul(0.14)));
    const isLava = lavaAt(d);

    // churned up where a fall leaves the channel and where one lands
    let splash: any = float(0);
    let spill: any = float(0);
    for (const f of FALLS) {
      const land = positionLocal
        .sub(uniform(f.landing.clone()))
        .div(f.landingScale);
      const lip = positionLocal.sub(uniform(f.origin.clone())).div(f.scale);
      splash = splash.add(exp(land.lengthSq().mul(-2.2)).mul(0.55));
      spill = spill.add(exp(lip.lengthSq().mul(-3.0)).mul(0.3));
    }

    // -- water: quick, dark in the middle, light streaks, foam at the banks
    const wWarp = flowLayer(3.5, 0.05, 0.7, v.mul(1.2), 11);
    const wBody = flowLayer(
      7.5,
      0.055,
      1.1,
      v.mul(2.0).add(wWarp.mul(0.8)),
      12,
    );
    const wStreak = flowLayer(
      11,
      0.06,
      0.8,
      v.mul(7.0).add(wWarp.mul(2.5)),
      13,
    );
    // it boils where the lava is about to arrive, and again where it closes
    // back in over the hot bed behind the slug
    const boil = smoothstep(PERIOD - 0.55, PERIOD, d)
      .add(smoothstep(WAVE.body + 0.7, WAVE.body, d).mul(isLava.oneMinus()))
      .mul(wStreak.mul(0.5).add(0.75));
    const water = float(0.3)
      .add(wBody.mul(0.2))
      .add(wStreak.mul(0.3))
      .add(smoothstep(0.3, 0.0, centre).mul(0.22))
      .add(splash.mul(0.8))
      .add(spill.mul(0.5))
      .add(boil.mul(0.5));

    // -- lava: slow and thick, hottest at its leading edge, crusting over
    // towards its tail
    const lWarp = flowLayer(3.5, 0.008, 0.7, v.mul(1.2), 1);
    const lBody = flowLayer(7.5, 0.009, 1.1, v.mul(2.0).add(lWarp.mul(0.8)), 2);
    const lStreak = flowLayer(11, 0.01, 0.8, v.mul(7.0).add(lWarp.mul(2.5)), 3);
    const lava = smoothstep(0.0, 0.3, centre)
      .mul(0.72)
      .add(lBody.mul(0.34))
      .add(lStreak.mul(0.3))
      .add(spill)
      .add(exp(d.mul(-4.0)).mul(0.4))
      .sub(smoothstep(WAVE.body * 0.45, WAVE.body, d).mul(0.5));

    return emissiveOutput(
      mix(float(RAMP.water), float(RAMP.lava), isLava),
      mix(water, lava, isLava),
    );
  })();
  return mat;
}

// ---- falls ----------------------------------------------------------------

type FallSpec = {
  at: number; // angle along the spiral of the notch it pours through
  origin: Vector3;
  dir: Vector3; // horizontal launch direction
  across: Vector3; // horizontal, spans the sheet's width
  scale: number; // local scale of the ramp at the lip
  v0: number;
  g: number;
  drop: number;
  w0: number;
  w1: number;
  seed: number;
};

function fallMesh(spec: FallSpec) {
  const rows = 40;
  const nc = 6;
  const cols = nc + 1;
  const dur = Math.sqrt((2 * spec.drop) / spec.g);
  const pos = new Float32Array((rows + 1) * cols * 3);
  const uvs = new Float32Array((rows + 1) * cols * 2);
  const c = new Vector3();
  const prev = new Vector3();
  const p = new Vector3();
  let len = 0;
  for (let i = 0; i <= rows; i++) {
    const k = i / rows;
    const tau = dur * k;
    c.copy(spec.origin)
      .addScaledVector(spec.dir, spec.v0 * tau)
      .addScaledVector(UP, -0.5 * spec.g * tau * tau);
    if (i > 0) len += c.distanceTo(prev);
    prev.copy(c);
    const w = lerp(spec.w0, spec.w1, Math.sqrt(k)) * spec.scale;
    for (let j = 0; j < cols; j++) {
      const x = (j / nc) * 2 - 1;
      // the sheet bellies outwards in the middle
      p.copy(c)
        .addScaledVector(spec.across, x * w)
        .addScaledVector(spec.dir, 0.12 * spec.scale * (1 - x * x));
      const o = i * cols + j;
      pos.set([p.x, p.y, p.z], o * 3);
      // length in scale-1 units, so every fall carries the same pattern
      uvs.set([x, len / spec.scale], o * 2);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < nc; j++) {
      const a = i * cols + j;
      index.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setIndex(index);

  // Falling noise: repeats every `span` units down the sheet and drops
  // `laps` spans per loop.
  const falling = (
    span: number,
    freq: number,
    across: any,
    seed: number,
    speed = 3.2,
  ) => {
    const laps = Math.max(1, Math.round((speed * LOOP.seconds) / span));
    const theta = uv()
      .y.mul(TAU / span)
      .sub(cycles(laps));
    return ringNoise(theta, (freq * span) / TAU, across, seed);
  };

  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  mat.fog = false;
  mat.outputNode = Fn(() => {
    const x = uv().x;
    const y = uv().y;
    // ragged edges that travel down with the flow
    const ragged = falling(1.5, 2.2, x.mul(2.0), spec.seed + 9);

    // A thin ribbon of water most of the time. When the lava reaches this
    // notch the whole surge pours through, and the fall fills out. The lava
    // takes a moment to get down the sheet, so the top turns first.
    const d = behindWave(float(spec.at));
    const surge = waveFlood(d);
    const reached = d.sub(y.mul(0.07));
    const isLava = step(0, reached).mul(step(reached, WAVE.body));
    const half = mix(float(0.5), float(0.86), surge);
    If(abs(x).greaterThan(ragged.mul(0.16).add(half)), () => {
      Discard();
    });

    // water: pale and fast
    const water = float(0.6)
      .add(falling(3.0, 0.55, x.mul(3.2), spec.seed + 20).mul(0.36))
      .add(falling(1.5, 1.6, x.mul(9.0), spec.seed + 25).mul(0.22));
    // lava: bright (it stays in the top half of the ramp, so it reads as
    // light and not as a striped column) and slower
    const lava = float(0.72)
      .add(falling(3.0, 0.55, x.mul(3.2), spec.seed, 1.4).mul(0.34))
      .add(falling(1.5, 1.6, x.mul(9.0), spec.seed + 5, 1.4).mul(0.18))
      .sub(x.mul(x).mul(0.2))
      .add(exp(y.mul(-2.5)).mul(0.2));

    return emissiveOutput(
      mix(float(RAMP.water), float(RAMP.lava), isLava),
      mix(water, lava, isLava),
    );
  })();

  return new Mesh(geo, mat);
}

// ---- particles --------------------------------------------------------------

/** A little octahedron: at this resolution, a dot or a small puff. */
const OCTA = (() => {
  const V = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const F = [
    [0, 2, 4],
    [2, 1, 4],
    [1, 3, 4],
    [3, 0, 4],
    [2, 0, 5],
    [1, 2, 5],
    [3, 1, 5],
    [0, 3, 5],
  ];
  return F.flatMap((f) => f.map((i) => V[i]));
})();

/** Whole lifetimes per loop closest to `life` seconds: no pop at the loop point. */
const livesFor = (life: number) => Math.max(1, Math.round(LOOP.seconds / life));

/**
 * What happens where a fall lands: spray, always, in whatever is falling;
 * and a column of steam for as long as that is lava going into water.
 */
function landings() {
  const rng = mulberry32(11);
  const pos: number[] = [];
  const org: number[] = [];
  const vel: number[] = [];
  const par: number[] = [];
  const at: number[] = [];
  const add = (
    o: Vector3,
    v: Vector3,
    life: number,
    grav: number,
    size: number,
    scale: number,
    fallAt: number,
    steam: number,
  ) => {
    const seed = rng();
    for (const c of OCTA) {
      pos.push(c[0] * size * scale, c[1] * size * scale, c[2] * size * scale);
      org.push(o.x, o.y, o.z);
      vel.push(v.x * scale, v.y * scale, v.z * scale);
      par.push(seed, livesFor(life), grav * scale);
      at.push(fallAt, steam);
    }
  };
  for (const f of FALLS) {
    const g = f.landingScale;
    const near = (spread: number) =>
      f.landing
        .clone()
        .add(
          new Vector3(
            (rng() - 0.5) * spread * g,
            0.05 * g,
            (rng() - 0.5) * spread * g,
          ),
        );
    // spray crown
    for (let i = 0; i < 80; i++) {
      const a = rng() * TAU;
      const r = 0.25 + rng() * 1.1;
      add(
        near(0.3),
        new Vector3(Math.cos(a) * r, 1.0 + rng() * 2.4, Math.sin(a) * r),
        0.45 + rng() * 0.5,
        7,
        0.04 + rng() * 0.03,
        g,
        f.t,
        0,
      );
    }
    // steam column
    for (let i = 0; i < 46; i++) {
      add(
        near(0.9),
        new Vector3(
          (rng() - 0.5) * 0.3,
          0.5 + rng() * 0.7,
          (rng() - 0.5) * 0.3,
        ),
        1.4 + rng() * 1.6,
        0,
        0.05 + rng() * 0.06,
        g,
        f.t,
        1,
      );
    }
  }

  const geo = new BufferGeometry();
  const f32 = (a: number[], n: number) =>
    new BufferAttribute(new Float32Array(a), n);
  geo.setAttribute("position", f32(pos, 3));
  geo.setAttribute("aOrigin", f32(org, 3));
  geo.setAttribute("aVel", f32(vel, 3));
  geo.setAttribute("aParams", f32(par, 3));
  geo.setAttribute("aAt", f32(at, 2));

  const aOrigin = attribute("aOrigin", "vec3");
  const aVel = attribute("aVel", "vec3");
  const aParams = attribute("aParams", "vec3"); // seed, lives per loop, gravity
  const aAt = attribute("aAt", "vec2"); // the fall's angle, 1 for steam
  const k = fract(uLoop.mul(aParams.y).add(aParams.x.mul(7.0)));
  const age = k.mul(float(LOOP.seconds).div(aParams.y));
  const isSteam = aAt.y;
  // lava is coming down this fall (allowing for the time it takes to drop)
  const d = behindWave(aAt.x);
  const pouring = step(0.2, d).mul(step(d, WAVE.body + 0.25));

  // spray shrinks as it flies; steam swells as it rises, and is only there
  // while lava is pouring
  const size = mix(
    k.mul(0.75).oneMinus(),
    k
      .mul(1.7)
      .add(0.5)
      .mul(smoothstep(1.0, 0.75, k))
      .mul(pouring),
    isSteam,
  );
  const mat = new MeshBasicNodeMaterial();
  mat.fog = false;
  mat.positionNode = aOrigin
    .add(aVel.mul(age))
    .add(vec3(0, aParams.z.mul(age).mul(age).mul(-0.5), 0))
    .add(vec3(uFlex.x, 0, uFlex.y).mul(age).mul(isSteam).mul(0.5))
    .add(positionLocal.mul(size));
  mat.outputNode = emissiveOutput(
    select(
      isSteam.greaterThan(0.5),
      float(RAMP.steam),
      mix(float(RAMP.water), float(RAMP.lava), pouring),
    ),
    mix(float(0.98).sub(k.mul(0.5)), float(0.95).sub(k.mul(0.6)), isSteam),
  );

  const mesh = new Mesh(geo, mat);
  // particles fly outside the bounds of their (tiny, piled-up) source geometry
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Steam and embers that belong to the lava itself. They are not scattered
 * along the spiral waiting for the wave: they are placed relative to the
 * front, in the shader, so all of them are always where the action is.
 *
 * A puff is born at a set distance behind the front and then stays where it
 * was born (the front moves on without it) while it rises and drifts.
 */
function waveParticles() {
  const rng = mulberry32(23);
  const pos: number[] = [];
  const slot: number[] = [];
  const move: number[] = [];
  const add = (
    behind: number,
    across: number,
    kind: number,
    rise: number,
    life: number,
    size: number,
  ) => {
    const seed = rng();
    for (const c of OCTA) {
      pos.push(c[0], c[1], c[2]);
      slot.push(behind, across, seed, kind);
      move.push(rise, livesFor(life), size);
    }
  };
  const anywhere = () => (rng() * 2 - 1) * P.floorHW * 0.92;
  // steam where the front pushes into the water...
  for (let i = 0; i < 120; i++)
    add(
      lerp(-0.3, 0.14, rng()),
      anywhere(),
      0,
      0.7 + rng() * 1.1,
      1.4 + rng() * 1.6,
      0.045 + rng() * 0.06,
    );
  // ...and, thinner, where the water closes back in behind the slug
  for (let i = 0; i < 70; i++)
    add(
      WAVE.body + lerp(-0.2, 0.55, rng()),
      anywhere() * 0.6,
      0,
      0.5 + rng() * 0.8,
      1.4 + rng() * 1.6,
      0.04 + rng() * 0.05,
    );
  // embers off the lava in between
  for (let i = 0; i < 130; i++)
    add(
      lerp(0.05, WAVE.body * 0.85, rng()),
      anywhere(),
      1,
      0.25 + rng() * 0.5,
      1.6 + rng() * 2.2,
      0.03 + rng() * 0.02,
    );

  const geo = new BufferGeometry();
  const f32 = (a: number[], n: number) =>
    new BufferAttribute(new Float32Array(a), n);
  geo.setAttribute("position", f32(pos, 3));
  // (lit materials want a normal; which way it points makes no difference)
  geo.setAttribute(
    "normal",
    f32(
      pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  geo.setAttribute("aSlot", f32(slot, 4));
  geo.setAttribute("aMove", f32(move, 3));

  const aSlot = attribute("aSlot", "vec4"); // behind front, across, seed, 1 = ember
  const aMove = attribute("aMove", "vec3"); // rise speed, lives per loop, size
  const isEmber = aSlot.w;
  const k = fract(uLoop.mul(aMove.y).add(aSlot.z.mul(7.0)));
  const age = k.mul(float(LOOP.seconds).div(aMove.y));

  // where it was born: the front was `speed * age` further back then
  const speed = PERIOD / LOOP.seconds;
  const t = uWave.sub(aSlot.x).sub(age.mul(speed));
  // the spiral itself, evaluated in the shader (see helix.ts `point`)
  const turnScale = exp(t.mul(Math.log(P.k) / TAU));
  const radius = aSlot.y.add(P.r0).mul(turnScale);
  const born = vec3(
    cos(t).mul(radius),
    float(P.lavaY + 0.12 - H0).mul(turnScale),
    sin(t).mul(radius),
  );

  const size = mix(
    // steam swells, then thins to nothing
    k
      .mul(1.9)
      .add(0.45)
      .mul(smoothstep(1.0, 0.7, k)),
    // embers just dwindle
    k.mul(0.75).oneMinus(),
    isEmber,
  ).mul(smoothstep(0.0, 0.06, k));
  const drift = age.mul(isEmber.oneMinus()).mul(0.55);
  // Lit, though it shades nothing itself: the only light it reads back is
  // the lava lamps', which shine straight through a puff of steam. Steam in
  // their light is warm, steam in the shadow of a wall or a palm stays grey,
  // so where the front pushes through the plants its steam is cut into
  // shafts.
  const mat = new MeshLambertNodeMaterial();
  lampShinesThrough(mat, float(1));
  // (each puff has its own idea of "lit", so the warm part of the steam
  // frays out into the grey instead of ending at a line)
  const lampLit = lampCast().greaterThan(aSlot.z.mul(0.5).add(0.6));
  mat.fog = false;
  mat.positionNode = born
    .add(
      vec3(uFlex.x.mul(drift), aMove.x.mul(age), uFlex.y.mul(drift)).mul(
        turnScale,
      ),
    )
    .add(positionLocal.mul(aMove.z).mul(size).mul(turnScale));
  mat.outputNode = emissiveOutput(
    mix(
      select(lampLit, float(RAMP.ember), float(RAMP.steam)),
      float(RAMP.lava),
      isEmber,
    ),
    mix(float(1.0).sub(k.mul(0.5)), float(0.98).sub(k.mul(0.55)), isEmber),
  );

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false; // positions come from the shader, not the buffer
  mesh.receiveShadow = true;
  return mesh;
}

/** One period of stream: the river, a fall per turn, and what they throw up. */
export function createStream() {
  const group = new Group();
  group.add(new Mesh(riverGeometry(), riverMaterial()));

  // one turn -> the turn below, through a notch in the wall
  FALLS.forEach((f, i) =>
    group.add(
      fallMesh({
        at: f.t,
        origin: f.origin,
        dir: f.out,
        across: tangentDir(f.t).setY(0).normalize(),
        scale: f.scale,
        v0: f.v0,
        g: f.g,
        drop: f.drop,
        w0: 0.42,
        w1: 0.3,
        seed: 2 + i * 13,
      }),
    ),
  );

  group.add(landings(), waveParticles());
  return group;
}
