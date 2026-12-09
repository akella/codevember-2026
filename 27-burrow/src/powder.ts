/**
 * A bed of powder so fine it is nearly weightless, for the burrowers to dive into: a dive throws up a crown of it,
 * a rise lifts a cap of it off them, and the hole they leave falls in after them.
 *
 *  - The bed: a height map fixed in the world and wrapped about the eye (as shore.ts's), how far the top is moved.
 *    A body through the top presses it down to its underside; the walls of what is left slump to the angle the
 *    powder stands at (any steeper and it slides), and the whole heals as the dust settles back. It forgets in a
 *    few seconds, so a lap that repeats repeats it too.
 *  - The burst: MLS-MPM (Hu et al. 2018) on a grid of 10 cm cells that goes with the pack. Grains are laid at the
 *    line where a body meets the top, given the speed the body pushes them with (out and up, faster nearer the top,
 *    so the sheet curls; more in some directions, so its rim breaks into fingers), and from then on they push each
 *    other through the grid: a particle hands its momentum and its affine motion to the 27 nodes round it, the grid
 *    is pushed out of the bed and the bodies and pulled down, and each particle takes back its share. A powder bears
 *    being squeezed but not pulled (its volume is held to at most what it was), so the sheets thin and tear into
 *    threads instead of holding together like a liquid. Integer atomics on the grid: the same sum whatever order the
 *    particles add in, so the same frame every lap.
 *  - Three sizes: grains (the sheets, in the MPM), clumps (thrown on their own, ballistic, heavier), and dust (light
 *    enough to be carried by the grains' grid while there is one, then hanging in the air and sinking slowly).
 *  - Light: the sun through all of it, from a volume of how much powder lies between each cell and the sun (worked
 *    out every frame from the grid's mass); grains and dust scatter it mostly onwards, so the crown glows with the sun
 *    behind it; the lanterns light it from within, dimmed by what is between. The bed is in the burst's shadow.
 */
import {
  abs,
  cross,
  dFdx,
  dFdy,
  fract,
  Loop,
  screenCoordinate,
  screenUV,
  texture3D,
  textureStore,
  uvec3,
  cameraViewMatrix as viewMatrixNode,
  atomicAdd,
  atomicStore,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  storage,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  ClampToEdgeWrapping,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  RGBAFormat,
  Storage3DTexture,
  BufferAttribute,
  BufferGeometry,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "three/webgpu";
import { env } from "./env";
import { makeGlints, type Lens } from "./glint";
import type { createGarden } from "./garden";
import { heightNode } from "./ground";

export type PowderOptions = {
  /** a raked garden on the bed: its patterns (spoilt where the bed is disturbed, raked back slowly), moss, stones */
  garden?: ReturnType<typeof createGarden>;
  /** the sand's colour (default the pale powder) */
  sand?: [number, number, number];
  /**
   * Seen at three scales: where it is dense, a volume (the grid's mass, ray marched with the sun through it, so it
   * hides what is behind it); the grains round its edges as lit specks of solid matter; a few of them, and the dust,
   * as glints that catch the sun only at some angles (`fog` of what this returns, for the page's post)
   */
  volume?: boolean;
};

export type PowderShape = { back: number; front: number; zMin: number; zMax: number; bodies: number; lap: number; seconds: number };
export type PowderLight = {
  key: any;
  keyColour: any;
  rim: any;
  rimColour: any;
  sky: any;
  haze: any;
  lanterns: { at: any[]; colour: any[] };
  tone: { shade: any; lit: any };
};

/** grains in the burst, dust in the air */
const POOL = 1 << 19;
const DUST = 1 << 17;
/** the most laid in one frame */
const SPAWN = 16384;
const DUST_SPAWN = 8192;
/** the grid: cells, and how many each way (x goes with the pack) */
const DX = 0.1;
const GX = 200;
const GY = 36;
const GZ = 140;
const CELLS = GX * GY * GZ;
const OY = -1.4;
const OZ = -7;
/** substeps a frame */
const SUB = 2;
/** fixed point for the grid's sums */
const SCALE = 1 << 18;
/** the shadow volume, at half the grid's resolution */
const HX = GX / 2;
const HY = GY / 2;
const HZ = GZ / 2;

/** A body as the powder sees it: where (w its radius), how fast, the ground's top under it, which lap, and how much
 * of what was left on it it lost this frame (0..1 of a full coat) */
export type Body = { at: Vector4; v: Vector3; top: number; lap: number; shed: number };

/** A ground grid in the xz plane (y up), spacing `seg` within w x d about its middle, growing by a tenth a row
 * beyond, out to 120 m each way along x and 70 m across; z centred on `zMid` (its rows are offsets from it). */
function farGrid(w: number, d: number, seg: number, zMid: number) {
  const axis = (half: number, far: number) => {
    const out: number[] = [];
    for (let x = -half; x <= half + 1e-6; x += seg) out.push(x);
    let step = seg;
    let x = half;
    while (x < far) {
      step *= 1.1;
      x += step;
      out.push(x);
      out.unshift(-x);
    }
    return out;
  };
  const xs = axis(w / 2, 120);
  const zs = axis(d / 2, 70);
  void zMid;
  const pos = new Float32Array(xs.length * zs.length * 3);
  let k = 0;
  for (const z of zs) for (const x of xs) {
    pos[k++] = x;
    pos[k++] = 0;
    pos[k++] = z;
  }
  const idx: number[] = [];
  const W = xs.length;
  for (let j = 0; j < zs.length - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function createPowder(shape: PowderShape, light: PowderLight, sceneViewZ: any, lens: Lens, options: PowderOptions = {}) {
  const garden = options.garden;
  const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));
  const INV = 1 / DX;

  const u = {
    dt: uniform(1 / 60),
    frame: uniform(0, "uint"),
    eyeX: uniform(0),
    /** whole laps along x: the powder works in coordinates from here (so it rounds the same every lap) */
    origin: uniform(0),
    originC: uniform(0),
    /** the eye, in those coordinates */
    eye: uniform(new Vector3()),
    gridO: uniform(new Vector3(0, OY, OZ)),
    pxPerUnit: uniform(1000),
    screen: uniform(new Vector2(1, 1)),
    /** how stiffly it bears being squeezed (its sound speed squared), how it falls, the air's drag */
    stiff: uniform(40),
    splash: uniform(3),
    shedding: uniform(1),
    fastest: uniform(6),
    riseMost: uniform(9),
    gravity: uniform(9),
    air: uniform(0.3),
    /** sand: how much a squeezed lump of it holds together (its shear damped, 0 a liquid), how long a landed grain
     * lies before it sinks in, how many are clods, how many of the grains are drawn as solid specks */
    friction: uniform(0.7),
    free: uniform(0.5),
    lie: uniform(1.1),
    /** how much a grain thrown up goes its own way (m/s, each way): less, and the sand keeps its sheets */
    scatter: uniform(0.5),
    /** how few grains about it (grid mass) and a grain leaves the grid to fly on its own */
    loose: uniform(+(new URLSearchParams(location.search).get("loose") ?? 1.0)),
    clods: uniform(0.035),
    solid: uniform(0.55),
    /** how hard a body throws it, how much of it, and the dust with it */
    throwing: uniform(1),
    amount: uniform(1),
    dust: uniform(1),
    /** how readily the hole falls in, and how fast the bed heals */
    collapse: uniform(18),
    heal: uniform(0.3),
    /** what a body leaves in the top: the rim round its hole (a share of how deep it went in), the bulge over a
     * swimmer and the furrow its tunnel leaves (body radii), how fast the top falls into the tunnel */
    rim: uniform(0.22),
    bulge: uniform(0.2),
    sag: uniform(0.16),
    cave: uniform(2.5),
    /** (volume) how dense the volume is for the grid's mass, the mass over which a grain stops showing on its
     * own, how many of the grains glint, and how sharply a glint catches the sun */
    fog: uniform(0.5),
    edgeFrom: uniform(1.6),
    edgeTo: uniform(6),
    sparkle: uniform(0.12),
    facet: uniform(40),
    invViewProj: uniform(new Matrix4()),
    camFwd: uniform(new Vector3(0, 0, -1)),
    /** their shadows on the bed, and how dark the hollows of it are */
    shadows: uniform(1),
    hollows: uniform(1),
    /** how much the powder dims the light through it */
    thickness: uniform(0.12),
    /** how bright the volume's sunlight is (its scattering), apart from its shadow */
    fogLight: uniform(1),
    /** a backlit grain: how much light it sends on (it glows golden against the sun, not a dark speck) */
    grainGlow: uniform(0),
    /** how much the grains' sizes vary: 0 as they were, 1 dust to grit */
    sizeSpread: uniform(0),
    /** loose sand on the ground (where it was thrown up and fell back): glints as the grains in the air do */
    looseGlint: uniform(0),
    /** a lantern under the sand: how much of its light comes up through it, and from how deep (m) */
    underGlow: uniform(0),
    underDepth: uniform(0.35),
    /** a grain that lands lays this much on the top where it fell (m a grain, on a 10 cm cell): 0 and it fades away,
     * more and what was thrown up builds the ground it falls on */
    pile: uniform(0),
    /** sizes */
    grain: uniform(0.012),
    /** how bright a grain is, drawn as light */
    shine: uniform(0.35),
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
    /** what to lay this frame, for each body: first thread, how many, 1 dive or 2 rise, how hard */
    lay: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
    layDust: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
    head: uniform(0, "uint"),
    headDust: uniform(0, "uint"),
    total: uniform(0, "uint"),
    totalDust: uniform(0, "uint"),
  };
  const powder = vec3(...(options.sand ?? [0.97, 0.9, 0.84]));

  // ---- the bed
  const cs = shape.lap / Math.round(shape.lap / 0.1);
  const perLap = Math.round(shape.lap / cs);
  const x0 = shape.back + 4;
  const W = Math.ceil((shape.back + shape.front + 8) / cs);
  const zLow = shape.zMin - 3;
  const cz = 0.1;
  const R = Math.ceil((shape.zMax - shape.zMin + 6) / cz);
  const bedInit = new Float32Array(W * R * 4);
  for (let i = 0; i < W * R; i++) bedInit[i * 4 + 3] = -1e7;
  const bedA = instancedArray(bedInit, "vec4"); // how far the top is moved, -, -, the world column in it now
  const bedB = instancedArray(bedInit.slice(), "vec4");
  const bedR = storage(bedA.value, "vec4", W * R).toReadOnly();
  // (grains landed on each cell since the last step: whole numbers, so the sums are the same whatever the order)
  const deposit = instancedArray(W * R, "int").toAtomic();
  const depositR = storage(deposit.value, "int", W * R).toReadOnly();
  void perLap;
  const firstColumn = () => floor(u.eyeX.sub(x0).div(cs));
  const bedIndex = (cx: any, cz2: any) => uint(min(max(cz2, 0), R - 1).mul(W).add(fmod(cx, W)));
  const bedStep = (src: any, dst: any, takes = false) =>
    Fn(() => {
      const idx = instanceIndex;
      const i = float(idx.mod(uint(W)));
      const j = float(idx.div(uint(W)));
      const c0 = firstColumn();
      const c = c0.add(fmod(i.sub(c0), W));
      const x = c.sub(u.originC).add(0.5).mul(cs);
      const z = j.add(0.5).mul(cz).add(zLow);
      const here = src.element(idx);
      const fresh = abs(here.w.sub(c)).lessThan(0.5);
      const off = select(fresh, here.x, float(0)).toVar();
      // (how deep the tunnel a swimmer left under here is, that the top falls into after it)
      const tunnel = select(fresh, here.y, float(0)).toVar();
      // (how spoilt the raked pattern is here: 1 where a body went through, raked back over seconds)
      const spoilt = select(fresh, here.z, float(0)).toVar();
      spoilt.mulAssign(exp(u.dt.mul(0.5).mul(garden ? garden.u.restore : 0.1).negate()));
      const h = u.dt.mul(0.5);
      // slumping: between neighbours steeper than the powder stands, it slides down
      const stand = 0.65 * cs;
      const k = min(u.collapse.mul(h), 0.22);
      const moved = float(0).toVar();
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = src.element(bedIndex(c.add(dx), j.add(dz)));
        const ok = abs(n.w.sub(c.add(dx))).lessThan(0.5).and(j.add(dz).greaterThanEqual(0)).and(j.add(dz).lessThan(R));
        const d = select(ok, n.x, float(0)).sub(off);
        moved.addAssign(select(d.greaterThan(0), max(d.sub(stand), 0), min(d.add(stand), 0)).mul(k));
      }
      off.addAssign(moved);
      if (takes) {
        // (what fell here since: laid on the top, and the raked pattern gone under it)
        const fell = float(depositR.element(idx));
        If(fresh, () => {
          off.addAssign(fell.mul(u.pile));
          spoilt.assign(max(spoilt, min(fell.mul(u.pile).mul(40), 1)));
        });
      }
      off.mulAssign(exp(h.mul(u.heal).negate()));
      tunnel.mulAssign(exp(h.mul(u.heal).negate()));
      // behind a swimmer the top sinks into its tunnel: a furrow along its way
      If(off.greaterThan(tunnel.negate()), () => {
        off.assign(mix(off, tunnel.negate(), min(h.mul(u.cave), 1)));
      });
      // pressed down to the underside of a body going through the top; a low mound over one swimming under it
      const ground = heightNode(x, z);
      for (const b of u.at) {
        const r = length(vec2(x, z).sub(b.xz));
        const rad = b.w;
        const dy = b.y.sub(ground);
        spoilt.assign(max(spoilt, smoothstep(rad.mul(select(dy.lessThan(rad.negate()), float(1.25), float(2.0))), rad.mul(0.5), r).mul(smoothstep(rad.add(1.6), rad, dy.negate()))));
        If(abs(dy).lessThan(rad).and(r.lessThan(rad)), () => {
          const under = b.y.sub(sqrt(max(rad.mul(rad).sub(r.mul(r)), 0))).sub(ground);
          off.assign(min(off, max(under, -1.2)));
        }).ElseIf(abs(dy).lessThan(rad).and(r.lessThan(rad.mul(2.2))), () => {
          // what it pushes aside heaps up round the hole: a rim, as high as a share of how deep it goes in
          const deep = min(max(rad.sub(dy), 0), rad.mul(1.6));
          const rim = exp(r.sub(rad.mul(1.12)).div(rad.mul(0.32)).pow(2).negate()).mul(deep).mul(u.rim);
          If(rim.greaterThan(off), () => {
            off.assign(mix(off, rim, min(h.mul(6), 1)));
          });
        }).ElseIf(dy.lessThan(0), () => {
          // swimming under: the top bulges over it (but a hole it went in by stays a hole), and its tunnel is left
          const over = smoothstep(rad.add(1.4), rad, dy.negate());
          const want = exp(r.div(rad.mul(1.15)).pow(2).negate()).mul(rad).mul(u.bulge).mul(over);
          If(want.greaterThan(off).and(off.greaterThan(-0.04)), () => {
            off.assign(mix(off, want, min(h.mul(8), 1)));
          });
          tunnel.assign(max(tunnel, exp(r.div(rad.mul(0.8)).pow(2).negate()).mul(rad).mul(u.sag).mul(over)));
        });
      }
      dst.element(idx).assign(vec4(off, tunnel, spoilt, c));
    })().compute(W * R);
  const bedAB = bedStep(bedA, bedB, true);
  const clearDeposit = Fn(() => {
    atomicStore(deposit.element(instanceIndex), int(0));
  })().compute(W * R);
  const bedBA = bedStep(bedB, bedA);
  const bedAt = (x: any, z: any, buf: any, part: "x" | "z" = "x"): any => {
    // (the fraction from the small local number; the whole laps' columns added as a whole number after: added
    // first, a float would round differently every lap)
    const fxL = x.div(cs).sub(0.5);
    const fz = z.sub(zLow).div(cz).sub(0.5);
    const ixL = floor(fxL);
    const ix = ixL.add(u.originC);
    const iz = floor(fz);
    const tx = fxL.sub(ixL);
    const tz = fz.sub(iz);
    const read = (cx: any, czz: any) => {
      const v = buf.element(bedIndex(cx, czz));
      return select(abs(v.w.sub(cx)).lessThan(0.5).and(czz.greaterThanEqual(0)).and(czz.lessThan(R)), part === "x" ? v.x : v.z, float(0));
    };
    return mix(mix(read(ix, iz), read(ix.add(1), iz), tx), mix(read(ix, iz.add(1)), read(ix.add(1), iz.add(1)), tx), tz);
  };
  const topAt = (x: any, z: any): any => {
    const t = heightNode(x, z).add(bedAt(x, z, bedR));
    return garden ? t.add(garden.lift(x, z)) : t;
  };

  // ---- the grains
  const pX = instancedArray(POOL, "vec4"); // where, and how long it has left
  const pV = instancedArray(POOL, "vec4"); // its velocity, and its volume (J; below 0: a clump, on its own)
  const pC0 = instancedArray(POOL, "vec4"); // its affine motion (APIC), by rows
  const pC1 = instancedArray(POOL, "vec4");
  const pC2 = instancedArray(POOL, "vec4");
  const pInfo = instancedArray(POOL, "vec4"); // its seed, size, tint
  const pCol = instancedArray(POOL, "vec4"); // its light, this frame
  const pXR = storage(pX.value, "vec4", POOL).toReadOnly();
  const pVR = storage(pV.value, "vec4", POOL).toReadOnly();
  const pInfoR = storage(pInfo.value, "vec4", POOL).toReadOnly();
  const pColR = storage(pCol.value, "vec4", POOL).toReadOnly();
  // (volume: the light on a grain apart from the sun, and the sun through to it)
  const pSee = instancedArray(POOL, "vec4");
  const pSeeR = storage(pSee.value, "vec4", POOL).toReadOnly();

  const grid = instancedArray(CELLS * 4, "int").toAtomic();
  const gridRead = storage(grid.value, "int", CELLS * 4).toReadOnly();
  const gridV = instancedArray(CELLS, "vec4"); // velocity and mass, after the grid's step
  const gridVR = storage(gridV.value, "vec4", CELLS).toReadOnly();
  // the grains flying free of the grid, counted in its cells (for the volume and its shadow only: nothing pushes on them)
  const loose = instancedArray(CELLS, "int").toAtomic();
  const looseR = storage(loose.value, "int", CELLS).toReadOnly();
  const sunT = instancedArray(HX * HY * HZ, "float");
  const sunTR = storage(sunT.value, "float", HX * HY * HZ).toReadOnly();

  const nodeOf = (b: any) => uint(b.x.add(b.y.mul(GX)).add(b.z.mul(GX * GY)));
  const weights = (fx: any) => [
    float(1.5).sub(fx).pow(2).mul(0.5),
    float(0.75).sub(fx.sub(1).pow(2)),
    fx.sub(0.5).pow(2).mul(0.5),
  ];

  // lay what this frame throws up: at the line where a body meets the top, with the speed it pushes it with
  const layer = (dust: boolean) =>
    Fn(() => {
      const t = instanceIndex;
      const total = dust ? u.totalDust : u.total;
      If(t.lessThan(total), () => {
        const lay = dust ? u.layDust : u.lay;
        const tf = float(t);
        // whose
        const k = float(0).toVar();
        const kind = float(0).toVar();
        const hard = float(0).toVar();
        for (let b = 0; b < shape.bodies; b++) {
          const L = lay[b];
          If(tf.greaterThanEqual(L.x).and(tf.lessThan(L.x.add(L.y))), () => {
            k.assign(b);
            kind.assign(L.z);
            hard.assign(L.w);
          });
        }
        const pick = (arr: any[]) => {
          let out: any = arr[arr.length - 1];
          for (let b = arr.length - 2; b >= 0; b--) out = select(k.equal(b), arr[b], out);
          return out;
        };
        const at = pick(u.at);
        const mv = pick(u.moving);
        const seed = u.frame.mul(uint(dust ? 7919 : 104729)).add(t.mul(uint(31)));
        const r = (n: number) => hash(seed.add(uint(n * 2654435761 >>> 8)));
        const top = heightNode(at.x, at.z);
        const rad = at.w;
        const a = r(1).mul(Math.PI * 2);
        const out = vec3(cos(a), 0, sin(a));
        const speed = abs(mv.y).mul(0.33).add(length(mv.xz).mul(0.1)).mul(u.throwing);
        void hard;
        // (more thrown in some directions: the crown's rim breaks into fingers)
        const fingers = mx_noise_float(vec3(cos(a).mul(2.2), sin(a).mul(2.2), u.frame.toFloat().mul(0.0)).add(at.xz.x.mul(0.37)))
          .mul(0.35)
          .add(1);
        const p = vec3(0).toVar();
        const v = vec3(0).toVar();
        If(kind.lessThan(1.5), () => {
          // a dive: from the ring round it, out and up, the topmost fastest (so the sheet curls over)
          const dy = top.sub(at.y);
          const rc = sqrt(max(rad.mul(rad).sub(dy.mul(dy)), rad.mul(rad).mul(0.08)));
          const depth = r(2).pow(1.5).mul(0.22);
          const rho = rc.add(r(3).mul(0.16)).add(0.02);
          p.assign(vec3(at.x, top.add(0.02).add(depth.mul(0.35)), at.z).add(out.mul(rho)));
          const lift = float(1).sub(depth.mul(1.3)).mul(fingers);
          v.assign(
            out
              .mul(depth.mul(1.4).add(0.42))
              .mul(speed)
              .add(vec3(0, lift.mul(0.95).add(0.15), 0).mul(speed))
              .add(vec3(mv.x, 0, mv.z).mul(0.35)),
          );
        }).ElseIf(kind.lessThan(2.5), () => {
          // a rise: lifted off its back and thrown off its shoulders, a skirt of it pouring off as it comes out
          const cosMax = clamp(top.sub(at.y).div(rad), -0.2, 0.95);
          const cy = mix(cosMax, float(1), r(2).pow(0.7));
          const sy = sqrt(max(float(1).sub(cy.mul(cy)), 0));
          const n = vec3(out.x.mul(sy), cy, out.z.mul(sy));
          const q = at.xyz.add(n.mul(rad.add(r(3).mul(0.18))));
          p.assign(vec3(q.x, max(q.y, top.add(0.02)), q.z));
          // (what it carries up, no faster than u.riseMost: the rest falls off it, outwards from where it sat)
          const carried = mv.xyz.mul(r(4).mul(0.3).add(0.2));
          const kept = carried.mul(min(float(1), u.riseMost.div(max(length(carried), 1e-4))));
          v.assign(kept.add(n.mul(r(5).mul(1.8).add(0.6)).mul(fingers)).add(out.mul(sy.mul(1.2).mul(speed).mul(0.25))));
        }).Else(() => {
          // shed: what was left on it falls off in flight, from its upper side, at its speed less a little
          const cy = r(2).mul(1.1).sub(0.1);
          const sy = sqrt(max(float(1).sub(cy.mul(cy)), 0));
          const n = vec3(out.x.mul(sy), cy, out.z.mul(sy));
          p.assign(at.xyz.add(n.mul(rad.mul(0.92).add(r(3).mul(0.12)))));
          // (it lets go: it keeps a part of the body's speed, never much, so it trails behind and under it)
          const kept = mv.xyz.mul(r(4).mul(0.35).add(0.2));
          const capped = kept.mul(min(float(1), u.riseMost.mul(0.5).div(max(length(kept), 1e-4))));
          v.assign(capped.add(n.mul(r(5).mul(0.7).add(0.1))).add(vec3(r(12), r(13), r(14)).sub(0.5).mul(u.scatter)));
        });
        if (dust) {
          const slot = u.headDust.add(t).mod(uint(DUST));
          dX.element(slot).assign(vec4(p.add(vec3(r(6), r(7), r(8)).sub(0.5).mul(0.1)), r(9).mul(2).add(2.2)));
          dV.element(slot).assign(vec4(v.mul(r(10).mul(0.5).add(0.25)), r(11).pow(3).mul(2).add(0.2)));
        } else {
          const slot = u.head.add(t).mod(uint(POOL));
          const clump = r(6).lessThan(u.clods);
          pX.element(slot).assign(vec4(p, select(clump, float(2.5), r(7).mul(1.0).add(1.6))));
          // (a share of what a rise throws flies free of the grid from the start, as loose sand does: in the MPM
          // only the sheet near the body, where grains still push on each other; -1 a clod, -2 a free grain)
          const free = kind.greaterThan(1.5).and(kind.lessThan(2.5)).and(r(15).lessThan(u.free));
          pV.element(slot).assign(vec4(select(clump, v.mul(r(8).mul(0.3).add(0.75)), v), select(clump, float(-1), select(free, float(-2), float(1)))));
          pC0.element(slot).assign(vec4(0));
          pC1.element(slot).assign(vec4(0));
          pC2.element(slot).assign(vec4(0));
          const size = select(clump, r(9).mul(0.6).add(0.7), r(9).pow(u.sizeSpread.mul(2).add(2)).mul(u.sizeSpread.mul(1.6).add(0.9)).add(float(0.6).sub(u.sizeSpread.mul(0.38))));
          pInfo.element(slot).assign(vec4(r(10), size, r(11), 0));
        }
      });
    })().compute(dust ? DUST_SPAWN : SPAWN);

  // ---- dust (declared here for the layer above)
  const dX = instancedArray(DUST, "vec4"); // where, how long it has left
  const dV = instancedArray(DUST, "vec4"); // velocity, how bright
  const dCol = instancedArray(DUST, "vec4");
  const dXR = storage(dX.value, "vec4", DUST).toReadOnly();
  const dColR = storage(dCol.value, "vec4", DUST).toReadOnly();

  // when the origin moves on a lap, what is in the air moves back by one (the same frame every lap)
  const rebaseGrains = Fn(() => {
    const X = pX.element(instanceIndex);
    X.x.subAssign(shape.lap);
  })().compute(POOL);
  const rebaseDust = Fn(() => {
    const X = dX.element(instanceIndex);
    X.x.subAssign(shape.lap);
  })().compute(DUST);
  const layGrains = layer(false);
  const layDust = layer(true);

  const clear = Fn(() => {
    atomicStore(grid.element(instanceIndex), int(0));
  })().compute(CELLS * 4);

  const h = u.dt.div(SUB);
  const clearLoose = Fn(() => {
    atomicStore(loose.element(instanceIndex), int(0));
  })().compute(CELLS);

  const p2g = Fn(() => {
    const i = instanceIndex;
    const X = pX.element(i);
    const V = pV.element(i);
    If(X.w.greaterThan(0).and(V.w.greaterThan(0)), () => {
      const g = X.xyz.sub(u.gridO).mul(INV);
      const base = floor(g.sub(0.5));
      const inside = base.x
        .greaterThanEqual(0)
        .and(base.y.greaterThanEqual(0))
        .and(base.z.greaterThanEqual(0))
        .and(base.x.lessThan(GX - 2))
        .and(base.y.lessThan(GY - 2))
        .and(base.z.lessThan(GZ - 2));
      If(inside, () => {
        const fx = g.sub(base);
        const w = weights(fx);
        const stress = h.mul(-4 * INV * INV).mul(u.stiff).mul(V.w.sub(1));
        const C0 = pC0.element(i).xyz;
        const C1 = pC1.element(i).xyz;
        const C2 = pC2.element(i).xyz;
        const vel = V.xyz;
        for (let a = 0; a < 3; a++)
          for (let b = 0; b < 3; b++)
            for (let c = 0; c < 3; c++) {
              const dpos = vec3(a, b, c).sub(fx).mul(DX);
              const wt = w[a].x.mul(w[b].y).mul(w[c].z);
              const mom = vel.add(vec3(dot(C0, dpos), dot(C1, dpos), dot(C2, dpos))).add(dpos.mul(stress)).mul(wt).mul(SCALE);
              const node = nodeOf(base.add(vec3(a, b, c))).mul(uint(4));
              atomicAdd(grid.element(node), int(mom.x));
              atomicAdd(grid.element(node.add(uint(1))), int(mom.y));
              atomicAdd(grid.element(node.add(uint(2))), int(mom.z));
              atomicAdd(grid.element(node.add(uint(3))), int(wt.mul(SCALE)));
            }
      });
    });
  })().compute(POOL);

  const gridStep = Fn(() => {
    const n = instanceIndex;
    const m = float(gridRead.element(n.mul(uint(4)).add(uint(3)))).div(SCALE);
    const out = gridV.element(n);
    If(m.greaterThan(1e-5), () => {
      const v = vec3(
        float(gridRead.element(n.mul(uint(4)))),
        float(gridRead.element(n.mul(uint(4)).add(uint(1)))),
        float(gridRead.element(n.mul(uint(4)).add(uint(2)))),
      )
        .div(SCALE)
        .div(m)
        .toVar();
      v.y.subAssign(h.mul(u.gravity));
      const ix = float(n.mod(uint(GX)));
      const iy = float(n.div(uint(GX)).mod(uint(GY)));
      const iz = float(n.div(uint(GX * GY)));
      const pos = u.gridO.add(vec3(ix, iy, iz).mul(DX));
      // the bed: nothing goes into it, and what slides on it drags
      If(pos.y.lessThan(topAt(pos.x, pos.z)), () => {
        v.y.assign(max(v.y, 0));
        v.x.mulAssign(0.35);
        v.z.mulAssign(0.35);
      });
      // the bodies: pushed out of them, carried along with them
      for (const [b, at] of u.at.entries()) {
        const d = pos.sub(at.xyz);
        const dl = length(d);
        If(dl.lessThan(at.w), () => {
          const nn = d.div(max(dl, 1e-4));
          const vb = u.moving[b].xyz;
          const vr = v.sub(vb);
          v.assign(vb.add(vr.sub(nn.mul(min(dot(vr, nn), 0)))));
        });
      }
      // (nothing in it faster than this: a body bursting up at 20 m/s would throw its cap out of sight)
      const sp = length(v);
      out.assign(vec4(v.mul(min(float(1), u.fastest.div(max(sp, 1e-5)))), m));
    }).Else(() => {
      out.assign(vec4(0));
    });
  })().compute(CELLS);

  const g2p = Fn(() => {
    const i = instanceIndex;
    const X = pX.element(i);
    const V = pV.element(i);
    If(X.w.greaterThan(0), () => {
      const x = X.xyz.toVar();
      const v = V.xyz.toVar();
      const J = V.w.toVar();
      const g = x.sub(u.gridO).mul(INV);
      const base = floor(g.sub(0.5));
      const inside = base.x
        .greaterThanEqual(0)
        .and(base.y.greaterThanEqual(0))
        .and(base.z.greaterThanEqual(0))
        .and(base.x.lessThan(GX - 2))
        .and(base.y.lessThan(GY - 2))
        .and(base.z.lessThan(GZ - 2));
      If(J.greaterThan(0).and(inside), () => {
        const fx = g.sub(base);
        const w = weights(fx);
        const nv = vec3(0).toVar();
        const around = float(0).toVar();
        const C0 = vec3(0).toVar();
        const C1 = vec3(0).toVar();
        const C2 = vec3(0).toVar();
        for (let a = 0; a < 3; a++)
          for (let b = 0; b < 3; b++)
            for (let c = 0; c < 3; c++) {
              const dpos = vec3(a, b, c).sub(fx).mul(DX);
              const wt = w[a].x.mul(w[b].y).mul(w[c].z);
              const node4 = gridV.element(nodeOf(base.add(vec3(a, b, c))));
              const gv = node4.xyz;
              nv.addAssign(gv.mul(wt));
              around.addAssign(node4.w.mul(wt));
              const k = wt.mul(4 * INV * INV);
              C0.addAssign(dpos.mul(gv.x.mul(k)));
              C1.addAssign(dpos.mul(gv.y.mul(k)));
              C2.addAssign(dpos.mul(gv.z.mul(k)));
            }
        J.assign(clamp(J.mul(float(1).add(h.mul(C0.x.add(C1.y).add(C2.z)))), 0.6, 1.0));
        // (sand: where it is squeezed it does not flow, its grains lock: the part of its motion that is not
        // squeezing or spreading is damped, so a pressed lump moves as one and only loose grains fly free)
        const iso = C0.x.add(C1.y).add(C2.z).div(3);
        const lock = float(1).sub(u.friction.mul(smoothstep(0.995, 0.88, J)));
        C0.assign(vec3(iso, 0, 0).add(C0.sub(vec3(iso, 0, 0)).mul(lock)));
        C1.assign(vec3(0, iso, 0).add(C1.sub(vec3(0, iso, 0)).mul(lock)));
        C2.assign(vec3(0, 0, iso).add(C2.sub(vec3(0, 0, iso)).mul(lock)));
        v.assign(nv.mul(exp(h.mul(u.air).negate())));
        pC0.element(i).assign(vec4(C0, 0));
        pC1.element(i).assign(vec4(C1, 0));
        pC2.element(i).assign(vec4(C2, 0));
        // (on its own, nothing pushing on it, not packed: it flies free of the grid from here, as it would anyway;
        // only the sheets and the heaps, where grains bear on each other, are worth the grid's time)
        J.assign(select(around.lessThan(u.loose).and(J.greaterThan(0.995)), float(-2), J));
      }).Else(() => {
        // a clump, or out of the grid: on its own (a grain still in the air's drag)
        const clod = J.lessThan(-0.5).and(J.greaterThan(-1.5));
        v.y.subAssign(h.mul(select(clod, float(9), u.gravity)));
        v.mulAssign(exp(h.mul(select(clod, float(0.15), u.air)).negate()));
      });
      x.addAssign(v.mul(h));
      const life = X.w.sub(h).toVar();
      // landed: it stays where it fell, and fades into the bed
      const top = topAt(x.x, x.z);
      If(x.y.lessThan(top.add(0.008)).and(v.y.lessThanEqual(0)), () => {
        // (the first time down: it is laid on the top there)
        If(X.w.greaterThan(u.lie.add(0.02)), () => {
          const cx = floor(x.x.div(cs)).add(u.originC);
          const cz2 = floor(x.z.sub(zLow).div(cz));
          If(cz2.greaterThanEqual(0).and(cz2.lessThan(R)), () => {
            atomicAdd(deposit.element(bedIndex(cx, cz2)), int(1));
          });
        });
        x.y.assign(top.add(0.008));
        v.assign(vec3(0));
        life.assign(min(life, u.lie));
        J.assign(select(J.greaterThan(0), float(-2), J));
      });
      X.assign(vec4(x, life));
      V.assign(vec4(v, J));
    });
  })().compute(POOL);

  const splatLoose = Fn(() => {
    const i = instanceIndex;
    const X = pX.element(i);
    const V = pV.element(i);
    // (in the air, out of the grid's sums: a clod or a free grain; not one lying on the bed)
    If(X.w.greaterThan(0).and(V.w.lessThan(0)).and(dot(V.xyz, V.xyz).greaterThan(1e-6)), () => {
      const g = floor(X.xyz.sub(u.gridO).mul(INV));
      const ok = g.x.greaterThanEqual(0).and(g.y.greaterThanEqual(0)).and(g.z.greaterThanEqual(0)).and(g.x.lessThan(GX)).and(g.y.lessThan(GY)).and(g.z.lessThan(GZ));
      If(ok, () => {
        atomicAdd(loose.element(nodeOf(g)), int(1));
      });
    });
  })().compute(POOL);

  // ---- the sun through it: how much lies between each (shadow) cell and the sun
  const massAt = (p: any): any => {
    const g: any = floor(p.sub(u.gridO).mul(INV));
    const ok = g.x
      .greaterThanEqual(0)
      .and(g.y.greaterThanEqual(0))
      .and(g.z.greaterThanEqual(0))
      .and(g.x.lessThan(GX))
      .and(g.y.lessThan(GY))
      .and(g.z.lessThan(GZ));
    const node = nodeOf(min(max(g, vec3(0)), vec3(GX - 1, GY - 1, GZ - 1)));
    return select(ok, gridVR.element(node).w.add(float(looseR.element(node))), float(0));
  };
  const shadow = Fn(() => {
    const n = instanceIndex;
    const ix = float(n.mod(uint(HX)));
    const iy = float(n.div(uint(HX)).mod(uint(HY)));
    const iz = float(n.div(uint(HX * HY)));
    const p = u.gridO.add(vec3(ix, iy, iz).add(0.5).mul(DX * 2));
    const L = light.key;
    const tau = float(0).toVar();
    for (let s = 1; s <= 20; s++) tau.addAssign(massAt(p.add(L.mul(s * 0.18))));
    sunT.element(n).assign(exp(tau.mul(u.thickness).mul(-0.18 / 0.1)));
  })().compute(HX * HY * HZ);
  const sunAt = (p: any): any => {
    const g = p.sub(u.gridO).div(DX * 2).sub(0.5);
    const b = floor(g);
    const f = g.sub(b);
    const read = (dx: number, dy: number, dz: number) => {
      const c = b.add(vec3(dx, dy, dz));
      const ok = c.x
        .greaterThanEqual(0)
        .and(c.y.greaterThanEqual(0))
        .and(c.z.greaterThanEqual(0))
        .and(c.x.lessThan(HX))
        .and(c.y.lessThan(HY))
        .and(c.z.lessThan(HZ));
      const cc = min(max(c, vec3(0)), vec3(HX - 1, HY - 1, HZ - 1));
      return select(ok, sunTR.element(uint(cc.x.add(cc.y.mul(HX)).add(cc.z.mul(HX * HY)))), float(1));
    };
    const x0 = mix(read(0, 0, 0), read(1, 0, 0), f.x);
    const x1 = mix(read(0, 1, 0), read(1, 1, 0), f.x);
    const x2 = mix(read(0, 0, 1), read(1, 0, 1), f.x);
    const x3 = mix(read(0, 1, 1), read(1, 1, 1), f.x);
    const T = mix(mix(x0, x1, f.y), mix(x2, x3, f.y), f.z);
    // (the volume ends at the grid's sides: its shadow fades out over the last metre there, not cut off in a line)
    const q = p.sub(u.gridO);
    const edge = smoothstep(0, 1, q.x)
      .mul(smoothstep(GX * DX, GX * DX - 1, q.x))
      .mul(smoothstep(0, 1, q.z))
      .mul(smoothstep(GZ * DX, GZ * DX - 1, q.z));
    const through = mix(float(1), T, edge);
    // (and the garden's slats overhead)
    return garden ? through.mul(garden.sunlit(p)) : through;
  };

  // the light a speck of it gives off: the sun through it (mostly onwards), the sky, the lanterns from within
  const hg = (g: number, c: any) => float(1 - g * g).div(pow(float(1 + g * g).sub(c.mul(2 * g)), 1.5));
  const lit = (p: any, tint: any, solid: any = float(0)): any => {
    const T = sunAt(p);
    const V = normalize(u.eye.sub(p));
    const c = dot(light.key.negate(), V).negate();
    // (fine powder: onwards, a little back; a solid grain of sand: its lit side seen from the sun's side, so it is
    // bright with the sun behind us and a dark speck against it)
    const phase = mix(hg(0.62, c).mul(0.75).add(hg(-0.25, c).mul(0.25)), hg(-0.35, c).mul(0.9).add(0.15), solid);
    let col: any = light.keyColour.mul(T).mul(phase.mul(0.6).add(0.12)).mul(mix(light.tone.shade, light.tone.lit, T));
    col = col.add(light.sky.mul(T.mul(0.4).add(0.6))).add(light.rimColour.mul(0.08));
    for (let k = 0; k < light.lanterns.at.length; k++) {
      const a = light.lanterns.at[k];
      const d = a.xyz.sub(p.add(vec3(u.origin, 0, 0)));
      const d2 = dot(d, d);
      const through = massAt(p.add(d.mul(0.33))).add(massAt(p.add(d.mul(0.66))));
      col = col.add(light.lanterns.colour[k].mul(a.w).div(d2.add(0.3)).mul(exp(through.mul(u.thickness).mul(-2.5))).mul(0.6));
    }
    return col.mul(powder).mul(mix(vec3(1), vec3(1.0, 0.86, 0.9), tint));
  };
  /** the light on a speck apart from the sun's: the sky (less in the powder's shadow), the lanterns, through it */
  const ambient = (p: any, T: any): any => {
    let col: any = light.sky.mul(T.mul(0.4).add(0.6)).add(light.rimColour.mul(0.08));
    for (let k = 0; k < light.lanterns.at.length; k++) {
      const a = light.lanterns.at[k];
      const d = a.xyz.sub(p.add(vec3(u.origin, 0, 0)));
      const d2 = dot(d, d);
      col = col.add(light.lanterns.colour[k].mul(a.w).div(d2.add(0.3)).mul(0.6));
    }
    return col.mul(powder);
  };
  const shadeGrains = Fn(() => {
    const i = instanceIndex;
    const X = pXR.element(i);
    If(X.w.greaterThan(0), () => {
      const info = pInfoR.element(i);
      const clod = abs(pVR.element(i).w.add(1)).lessThan(0.5);
      const solid = select(info.x.lessThan(u.solid).or(clod), float(1), float(0));
      if (options.volume) {
        // (inside the dense part a grain is the volume's; it shows on its own only towards the edges; a clod always)
        const m = massAt(X.xyz);
        const edge = select(clod, float(1), float(1).sub(smoothstep(u.edgeFrom, u.edgeTo, m)));
        const T = sunAt(X.xyz);
        pCol.element(i).assign(vec4(lit(X.xyz, info.z, solid), edge));
        pSee.element(i).assign(vec4(ambient(X.xyz, T), T));
      } else pCol.element(i).assign(vec4(lit(X.xyz, info.z, solid), solid));
    });
  })().compute(POOL);

  // ---- the dense part, as a volume: the grid's mass and the sun through it, ray marched in the page's post
  const fogTex = new Storage3DTexture(GX, GY, GZ);
  fogTex.format = RGBAFormat;
  fogTex.type = HalfFloatType;
  fogTex.minFilter = fogTex.magFilter = LinearFilter;
  fogTex.wrapS = fogTex.wrapT = fogTex.wrapR = ClampToEdgeWrapping;
  const fillFog = Fn(() => {
    const n = instanceIndex;
    const ix = n.mod(uint(GX));
    const iy = n.div(uint(GX)).mod(uint(GY));
    const iz = n.div(uint(GX * GY));
    const m = gridVR.element(n).w.add(float(looseR.element(n)));
    const p = u.gridO.add(vec3(float(ix), float(iy), float(iz)).add(0.5).mul(DX));
    textureStore(fogTex, uvec3(ix, iy, iz), vec4(m, sunAt(p), 0, 1));
  })().compute(CELLS);
  const STEPS = 56;
  const BOX = new Vector3(GX * DX, GY * DX, GZ * DX);
  /** (for the page, in an RTT) what the volume adds along each pixel's ray up to the scene, and what it lets through */
  const fog = Fn(() => {
    const ndc = vec2(screenUV.x.mul(2).sub(1), screenUV.y.mul(-2).add(1));
    const w4 = u.invViewProj.mul(vec4(ndc.x, ndc.y, 1, 1));
    const farW = vec3(w4.x, w4.y, w4.z).div(w4.w);
    const ro = u.eye;
    const rd = normalize(farW.sub(vec3(u.origin, 0, 0)).sub(ro));
    const tScene = sceneViewZ.negate().div(max(dot(rd, u.camFwd), 1e-3));
    const safe = vec3(
      select(abs(rd.x).lessThan(1e-5), float(1e-5), rd.x),
      select(abs(rd.y).lessThan(1e-5), float(1e-5), rd.y),
      select(abs(rd.z).lessThan(1e-5), float(1e-5), rd.z),
    );
    const ta = u.gridO.sub(ro).div(safe);
    const tb = u.gridO.add(vec3(BOX.x, BOX.y, BOX.z)).sub(ro).div(safe);
    const lo = min(ta, tb);
    const hi = max(ta, tb);
    const t0 = max(max(max(lo.x, lo.y), lo.z), 0.2);
    const t1 = min(min(min(hi.x, hi.y), hi.z), tScene);
    const Lc = vec3(0).toVar();
    const Tv = float(1).toVar();
    If(t1.greaterThan(t0), () => {
      const dt = t1.sub(t0).div(STEPS);
      const pc = screenCoordinate;
      const jit = fract(fract(pc.x.mul(0.06711056).add(pc.y.mul(0.00583715))).mul(52.9829189));
      const cosT = dot(rd, light.key);
      const phase = hg(0.55, cosT).mul(0.7).add(hg(-0.3, cosT).mul(0.3));
      const sunC = light.keyColour.mul(phase.mul(0.7).add(0.1)).mul(u.fogLight);
      Loop(STEPS, ({ i }: any) => {
        const t = t0.add(float(i).add(jit).mul(dt));
        const p = ro.add(rd.mul(t));
        const smp = (texture3D as any)(fogTex, p.sub(u.gridO).div(vec3(BOX.x, BOX.y, BOX.z))).level(0).toVar();
        const dens = smp.x;
        If(dens.greaterThan(0.02), () => {
          const Ts = smp.y;
          const a = exp(dens.mul(u.fog).mul(dt).negate());
          const S = sunC.mul(Ts).mul(mix(light.tone.shade, light.tone.lit, Ts)).mul(powder).add(ambient(p, Ts));
          Lc.addAssign(S.mul(Tv).mul(a.oneMinus()));
          Tv.mulAssign(a);
        });
      });
    });
    return vec4(Lc, Tv);
  })();

  // ---- dust: carried by the grains' grid where there is one, then hanging, sinking slowly
  const dustStep = Fn(() => {
    const i = instanceIndex;
    const X = dX.element(i);
    const V = dV.element(i);
    If(X.w.greaterThan(0), () => {
      const dt = u.dt;
      const x = X.xyz.toVar();
      const v = V.xyz.toVar();
      const g = floor(x.sub(u.gridO).mul(INV));
      const ok = g.x
        .greaterThanEqual(0)
        .and(g.y.greaterThanEqual(0))
        .and(g.z.greaterThanEqual(0))
        .and(g.x.lessThan(GX))
        .and(g.y.lessThan(GY))
        .and(g.z.lessThan(GZ));
      const cell = gridVR.element(nodeOf(min(max(g, vec3(0)), vec3(GX - 1, GY - 1, GZ - 1))));
      const carried = select(ok, smoothstep(0.05, 0.6, cell.w), float(0));
      v.assign(mix(v.mul(exp(dt.mul(-2.4))), cell.xyz, carried.mul(float(1).sub(exp(dt.mul(-8))))));
      // (stirring in the air: noise that repeats every lap, as everything)
      const th = x.x.mul((2 * Math.PI) / shape.lap);
      const Rl = shape.lap / (2 * Math.PI);
      const q = vec3(cos(th).mul(Rl), sin(th).mul(Rl), x.z).mul(0.9).add(vec3(0, x.y.mul(0.9), 0));
      const tt = env.time.mul((2 * Math.PI * 3) / shape.seconds);
      const stir = vec3(mx_noise_float(q.add(vec3(cos(tt), sin(tt), 0))), mx_noise_float(q.add(vec3(5.2, cos(tt), sin(tt)))), mx_noise_float(q.add(vec3(sin(tt), 1.7, cos(tt)))));
      v.addAssign(stir.mul(dt.mul(0.9)).add(vec3(0, dt.mul(-0.18), 0)));
      x.addAssign(v.mul(dt));
      const life = X.w.sub(dt).toVar();
      const top = topAt(x.x, x.z);
      If(x.y.lessThan(top.add(0.01)).and(v.y.lessThanEqual(0)), () => {
        x.y.assign(top.add(0.01));
        v.assign(vec3(0));
        life.assign(min(life, 0.3));
      });
      X.assign(vec4(x, life));
      V.assign(vec4(v, V.w));
      dCol.element(i).assign(vec4(lit(x, float(0.3)), 0));
    });
  })().compute(DUST);

  // ---- drawn: grains as round specks in the scene (through the multisampling), dust as glints after the lens
  const quad = new PlaneGeometry(2, 2);
  const grainGeometry = new InstancedBufferGeometry();
  grainGeometry.index = quad.index;
  grainGeometry.setAttribute("position", quad.getAttribute("position"));
  grainGeometry.instanceCount = POOL;
  const grainMaterial = new MeshBasicNodeMaterial();
  {
    const X = pXR.element(instanceIndex);
    const info = pInfoR.element(instanceIndex);
    const viewProj = cameraProjectionMatrix.mul(cameraViewMatrix);
    const clip: any = viewProj.mul(vec4(X.xyz.add(vec3(u.origin, 0, 0)), 1));
    const solidOne = info.x.lessThan(u.solid);
    const clod = abs(pVR.element(instanceIndex).w.add(1)).lessThan(0.5);
    const size = u.grain.mul(info.y).mul(select(clod, float(1), float(options.volume ? 0.75 : 0.55)));
    const rPx = size.mul(u.pxPerUnit).div(max(clip.w, 0.05));
    const drawn = max(rPx, 0.6).add(0.75);
    const corner = vec2(positionGeometry.x, positionGeometry.y);
    const shifted = clip.xy.add(corner.mul(drawn).mul(2).div(u.screen).mul(clip.w));
    const shown = clod.or(solidOne);
    grainMaterial.vertexNode = select(X.w.greaterThan(0).and(clip.w.greaterThan(0.1)).and(shown), vec4(shifted, clip.z, clip.w), vec4(0, 0, 2, 1));
    const vC: any = varying(corner.mul(drawn));
    const vR: any = varying(max(rPx, 0.6));
    const vCover: any = varying(min(rPx.div(0.6), 1).pow(2).mul(smoothstep(0, 0.3, X.w)));
    const vCol: any = varying(pColR.element(instanceIndex).xyz);
    grainMaterial.colorNode = vCol;
    grainMaterial.opacityNode = clamp(vR.add(0.5).sub(length(vC)), 0, 1).mul(vCover).mul(0.92);
    if (options.volume) {
      // (a speck of solid matter: a little ball lit by the sun from its side, its shade the sky's; seen at the edges)
      const see = pSeeR.element(instanceIndex);
      const vAmb: any = varying(see.xyz);
      const vSun: any = varying(light.keyColour.mul(see.w).mul(powder));
      const vL: any = varying(normalize(viewMatrixNode.mul(vec4(light.key, 0)).xyz));
      // (looking at it against the sun: a grain of quartz sends the light on through and round it, golden)
      const toGrain = normalize(X.xyz.sub(u.eye));
      const vOn: any = varying(vSun.mul(hg(0.6, dot(toGrain, light.key))).mul(u.grainGlow));
      const vEdge: any = varying(pColR.element(instanceIndex).w);
      const q = vC.div(max(vR, 0.6));
      const nz = sqrt(max(float(1).sub(dot(q, q)), 0));
      const nV = vec3(q.x, q.y, nz);
      const lam = max(dot(nV, vL), 0);
      grainMaterial.colorNode = vSun.mul(lam).mul(mix(light.tone.shade, light.tone.lit, lam)).add(vAmb.mul(nz.mul(0.35).add(0.65))).add(vOn.mul(float(1).sub(nz.mul(0.5))));
      grainMaterial.opacityNode = clamp(vR.add(0.5).sub(length(vC)), 0, 1).mul(vCover).mul(vEdge);
    }
    grainMaterial.alphaToCoverage = true;
  }
  const grains = new Mesh(grainGeometry, grainMaterial);
  grains.frustumCulled = false;

  /** how much a tumbling facet throws the sun to the eye now: its own facet, turning as its life runs down */
  const flash = (seed: any, life: any, world: any): any => {
    // (one number out)
    const r = (k: number) => hash(seed.mul(1000).add(k)).mul(2).sub(1);
    const a = life.mul(r(4).mul(9));
    const f0 = vec3(r(1), r(2), r(3));
    const fc = normalize(vec3(f0.x.mul(cos(a)).sub(f0.z.mul(sin(a))), f0.y, f0.x.mul(sin(a)).add(f0.z.mul(cos(a)))).add(vec3(0, 1e-4, 0)));
    const H = normalize(light.key.add(normalize(cameraPosition.sub(world))));
    return pow(abs(dot(fc, H)), u.facet);
  };
  // (the grains: light, streaked along their flight for a frame's shutter, so the sheets show their curves)
  const fine = makeGlints({
    count: POOL,
    at: (i) => {
      const X = pXR.element(i);
      const alive = X.w.greaterThan(0).and(pVR.element(i).w.greaterThan(0).or(pVR.element(i).w.lessThan(-1.5)));
      const info = pInfoR.element(i);
      const glow = select(info.x.lessThan(u.solid), float(0.25), float(1));
      const world: any = X.xyz.add(vec3(u.origin, 0, 0));
      if (options.volume) {
        // (a few of them only, round the edges, and each only when a face of it turns the sun to us: it tumbles)
        const mine = info.x.greaterThan(float(1).sub(u.sparkle));
        const f = flash(info.x.mul(91.7), X.w, world);
        const b: any = smoothstep(0, 0.35, X.w).mul(u.shine).mul(info.y).mul(pColR.element(i).w).mul(f.mul(6).add(0.04));
        return vec4(world, select(alive.and(mine), b, float(0)));
      }
      return vec4(world, select(alive, smoothstep(0, 0.35, X.w).mul(u.shine).mul(info.y).mul(glow), float(0)));
    },
    colour: (i) => pColR.element(i).xyz,
    vel: (i) => pVR.element(i).xyz,
    exposure: 1 / 60,
    lens,
    sceneViewZ,
    least: 0.8,
    cull: 0.0008,
  });
  const dust = makeGlints({
    count: DUST,
    at: (i) => {
      const X = dXR.element(i);
      const world: any = X.xyz.add(vec3(u.origin, 0, 0));
      const f: any = options.volume ? flash(float(i).mul(0.618), X.w, world).mul(10).add(0.15) : float(1);
      return vec4(world, select(X.w.greaterThan(0), smoothstep(0, 0.8, X.w).mul(u.dust).mul(0.012).mul(f), float(0)) as any);
    },
    colour: (i) => dColR.element(i).xyz,
    lens,
    sceneViewZ,
    least: 1.2,
    cull: 0.0004,
  });

  // ---- the bed's top
  const SEG = 0.1;
  const bedW = Math.round(36 / SEG) * SEG;
  const bedD = shape.zMax - shape.zMin + 2;
  // (with a garden the ground goes on to the mist: fine near the race, coarser out from it, one mesh so no seam)
  const plane = garden ? farGrid(bedW, bedD, SEG, (shape.zMin + shape.zMax) / 2) : new PlaneGeometry(bedW, bedD, Math.round(bedW / SEG), Math.round(bedD / SEG));
  if (!garden) plane.rotateX(-Math.PI / 2);
  const bedX = uniform(0);
  const bedMaterial = new MeshBasicNodeMaterial();
  {
    const lx = positionGeometry.x.add(bedX);
    const lz = positionGeometry.z.add((shape.zMin + shape.zMax) / 2);
    const lxL = lx.sub(u.origin);
    const y = topAt(lxL, lz);
    const e = 0.1;
    const xa = topAt(lxL.add(e), lz);
    const xb = topAt(lxL.sub(e), lz);
    const za = topAt(lxL, lz.add(e));
    const zb = topAt(lxL, lz.sub(e));
    const dX2 = xa.sub(xb);
    const dZ2 = za.sub(zb);
    bedMaterial.positionNode = vec3(positionGeometry.x, y, positionGeometry.z);
    const vN = varying(normalize(vec3(dX2.negate(), e * 2, dZ2.negate())));
    // (hollows: where the top curves up round a point, a pit's floor, a furrow, less of the sky gets in; rims more)
    const curve = xa.add(xb).add(za).add(zb).sub(y.mul(4)).div(e * e);
    const vHollow: any = varying(clamp(curve.mul(0.045), -0.35, 0.6));
    const vW: any = varying(vec3(lx, y, lz));
    // (the moss's outline, worked out at the vertices: fine enough at their spacing, and its noise is dear)
    const vMoss: any = garden ? varying(garden.mossAt(lxL, lz)) : float(0);
    bedMaterial.colorNode = Fn(() => {
    const p = vW;
    // (soft grain, repeating every lap)
    const Rl = shape.lap / (2 * Math.PI);
    const th = p.x.mul((2 * Math.PI) / shape.lap);
    const cyl = (scale: number, salt: number) => vec3(cos(th).mul(Rl), sin(th).mul(Rl), p.z.add(salt)).mul(scale);
    let n: any = normalize(vN.add(vec3(mx_noise_float(cyl(6, 1)), 0, mx_noise_float(cyl(6, 7))).mul(0.06)));
    const n0 = () => vN;
    let albedo: any = powder.mul(mx_noise_float(cyl(30, 3)).mul(0.06).add(0.97));
    let groove: any = float(1);
    const contact = float(1).toVar();
    const sparkle = float(0).toVar();
    if (garden) {
      // the raked garden: its grooves in the shading (finer than the mesh), gone where the bed was spoilt and under
      // moss, faded out where a groove is too fine for the pixels; moss in tufts; scuffs where they went through
      const gx = p.x.sub(u.origin);
      const gz = p.z;
      const spoil = clamp(bedAt(gx, gz, bedR, "z"), 0, 1);
      const mossy = vMoss;
      const px = length(p.sub(cameraPosition)).div(u.pxPerUnit);
      const fade = float(1).sub(smoothstep(0.05, 0.17, px.div(garden.u.spacing)));
      const beyond = garden.outside(gz);
      const amp = fade.mul(spoil.oneMinus()).mul(mossy.oneMinus()).mul(beyond.oneMinus());
      // the grooves as a bump: the rake's height once here, its slope from the pixels beside (screen derivatives)
      const rk = garden.raked(gx, gz);
      const h0 = rk.h.mul(amp);
      contact.assign(mix(float(1), rk.open, beyond.oneMinus()));
      const dpx: any = dFdx(p);
      const dpy: any = dFdy(p);
      const r1 = cross(dpy, vN);
      const r2 = cross(vN, dpx);
      const det = dot(dpx, r1);
      const bumped = normalize(vN.mul(abs(det)).sub(r1.mul(dFdx(h0)).add(r2.mul(dFdy(h0))).mul(select(det.lessThan(0), float(-1), float(1)))));
      const grain = mx_noise_float(cyl(150, 41));
      const scuffed = vec3(grain, 0, mx_noise_float(cyl(150, 43))).mul(fade.mul(0.05).add(spoil.mul(0.18)));
      const mossN = vec3(0).toVar();
      const mossCol = vec3(0).toVar();
      If(mossy.greaterThan(0.004), () => {
        const t1 = mx_noise_float(cyl(13, 21));
        const t2 = mx_noise_float(cyl(46, 23));
        mossN.assign(vec3(t1.mul(0.7).add(t2.mul(0.5)), 0, t2.mul(0.6).sub(t1.mul(0.3))).mul(mossy));
        const green = mix(vec3(0.17, 0.3, 0.08), vec3(0.45, 0.56, 0.16), smoothstep(-0.35, 0.55, t1.add(t2.mul(0.6))));
        mossCol.assign(green.mul(smoothstep(-0.55, 0.45, t2).mul(0.45).add(0.55)));
      });
      n = normalize(bumped.add(scuffed).add(mossN));
      // (the troughs a little darker: less sky gets down into them)
      groove = float(1).sub(float(0.5).sub(h0.div(garden.u.depth.mul(max(amp, 1e-3)))).mul(0.22).mul(amp));
      // (the sand's own grain: two sizes of speck in its colour, a few crystals that catch the sun)
      const speck = mx_noise_float(cyl(420, 51));
      const sand = powder.mul(grain.mul(0.07).mul(fade).add(1)).mul(speck.mul(0.09).add(1)).mul(mx_noise_float(cyl(9, 53)).mul(0.05).add(1));
      const cell = floor(vec3(gx, p.y, gz).mul(300));
      const glintId = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
      const V0 = normalize(cameraPosition.sub(p));
      const facet = normalize(n.add(vec3(fract(glintId.mul(7.13)), fract(glintId.mul(3.71)), fract(glintId.mul(5.37))).sub(0.5).mul(1.2)));
      sparkle.assign(select(glintId.greaterThan(0.985), pow(max(dot(facet, normalize(light.key.add(V0))), 0), 60).mul(6), float(0)).mul(beyond.oneMinus()).mul(mossy.oneMinus()));
      // (sand that was thrown up and fell back lies loose: its grains catch the light from behind as the flying ones do)
      const looseOnes = select(glintId.greaterThan(float(1).sub(spoil.mul(0.25))), float(1), float(0));
      sparkle.addAssign(looseOnes.mul(hg(0.6, dot(V0.negate(), light.key))).mul(u.looseGlint).mul(fract(glintId.mul(17.3)).mul(0.8).add(0.2)));
      // (beyond the frame: dark gravel)
      const gravel = vec3(0.16, 0.15, 0.17).mul(grain.mul(0.35).add(1));
      albedo = mix(mix(sand, mossCol, mossy), gravel, beyond);
    }
    const L = light.key;
    // the bodies' shadows (balls of fur: soft, softer the further the shadow falls) and their nearness
    const pL = p.sub(vec3(u.origin, 0, 0));
    let shade: any = float(1);
    let near: any = float(1);
    for (const at of u.at) {
      const v = at.xyz.sub(pL);
      const t = dot(v, L);
      const across = length(v.sub(L.mul(t)));
      const rad = at.w;
      shade = shade.mul(select(t.greaterThan(0).and(at.y.greaterThan(pL.y.sub(rad.mul(0.6)))), smoothstep(rad.mul(0.45), rad.mul(1.05).add(t.mul(0.1)), across), float(1)));
      const d = max(length(v), rad);
      near = near.mul(float(1).sub(rad.mul(rad).div(d.mul(d)).mul(max(dot(n0(), v.div(d)), 0)).mul(0.75)));
    }
    if (garden)
      for (const ball of garden.balls) {
        const v = ball.at.xyz.add(vec3(0, ball.lift, 0)).sub(p);
        const t = dot(v, L);
        const across = length(v.sub(L.mul(t)));
        shade = shade.mul(select(t.greaterThan(0), smoothstep(ball.r * 0.55, float(ball.r * 1.02).add(t.mul(0.06)), across), float(1)));
        const d = max(length(v), ball.r);
        near = near.mul(float(1).sub(float(ball.r * ball.r).div(d.mul(d)).mul(max(dot(n0(), v.div(d)), 0)).mul(0.8)));
      }
    shade = mix(float(1), shade, u.shadows);
    const T = sunAt(p.add(vec3(u.origin.negate(), 0.05, 0))).mul(shade);
    const open = mix(float(1), float(1).sub(vHollow).mul(near), u.hollows).mul(groove);
    // (sand is matte, not waxy: lit by how it faces the sun, a little brighter looking down the sun's way, as dusty
    // ground is; a soft wrap only off the garden)
    const V = normalize(cameraPosition.sub(p));
    const wrap = garden
      ? clamp(dot(n, L), 0, 1).mul(pow(max(dot(V, L), 0), 3).mul(0.25).add(0.95))
      : clamp(dot(n, L).mul(0.6).add(0.4), 0, 1);
    let c: any = light.keyColour.mul(wrap.mul(T)).mul(mix(light.tone.shade, light.tone.lit, wrap.mul(T)));
    c = c.mul(mix(float(1), open, 0.5)).add(light.sky.mul(n.y.mul(0.35).add(0.65)).mul(open)).add(light.rimColour.mul(max(dot(n, light.rim), 0).mul(0.15)));
    for (let k = 0; k < light.lanterns.at.length; k++) {
      const a = light.lanterns.at[k];
      const d = a.xyz.sub(p);
      const d2 = dot(d, d);
      c = c.add(light.lanterns.colour[k].mul(a.w).mul(max(dot(n, d.div(sqrt(d2))), 0)).div(d2.add(0.3)));
    }
    // (a lantern under the sand: its light comes up through it, a soft glow over where it is, fading with depth)
    for (let k = 0; k < light.lanterns.at.length; k++) {
      const a = light.lanterns.at[k];
      const d = a.xyz.sub(p);
      const deep = max(d.y.negate(), 0);
      const r2 = d.x.mul(d.x).add(d.z.mul(d.z));
      c = c.add(light.lanterns.colour[k].mul(a.w).mul(u.underGlow).mul(exp(deep.div(u.underDepth).negate())).div(r2.add(deep.mul(deep)).add(0.08)).mul(smoothstep(0, 0.05, deep)));
    }
    c = c.mul(albedo).mul(contact);
    if (garden) c = c.add(light.keyColour.mul(sparkle).mul(T));
    // far off into the haze
    const far = length(p.sub(cameraPosition));
    c = mix(light.haze.mul(garden ? 1 : 0.55), c, exp(far.mul(garden ? -0.011 : -0.03)));
    return c;
    })();
  }
  const bed = new Mesh(plane, bedMaterial);
  bed.frustumCulled = false;
  bed.matrixAutoUpdate = false;

  // ---- each frame: what to lay, from where the bodies cross the top
  let head = 0;
  let lapsIn: number | null = null;
  let headDust = 0;
  const RATE = 110000;
  const DUST_RATE = 14000;
  const SHED = 16000;
  const plan = (bodies: Body[], dt: number) => {
    let total = 0;
    let totalDust = 0;
    bodies.forEach((b, k) => {
      const r = b.at.w;
      const dy = b.top - b.at.y;
      let kind = 0;
      if (b.v.y < -1 && dy > -0.8 * r && dy < r) kind = 1;
      if (b.v.y > 1 && dy > -0.6 * r && dy < r) kind = 2;
      const hard = Math.min(1.1, Math.abs(b.v.y) / 7);
      let n = kind ? Math.floor(RATE * u.amount.value * hard * dt * (kind === 2 ? u.splash.value : 1)) : 0;
      let nd = kind ? Math.floor(DUST_RATE * u.dust.value * hard * dt) : 0;
      // (clear of the top, what is left on it falls off: as much as it lost this frame)
      if (!kind && dy < -0.9 * r && b.shed > 0) {
        kind = 3;
        n = Math.floor(SHED * u.shedding.value * b.shed);
        nd = Math.floor(SHED * 0.12 * u.dust.value * b.shed);
      }
      const a = Math.min(n, SPAWN - total);
      const ad = Math.min(nd, DUST_SPAWN - totalDust);
      u.lay[k].value.set(total, a, kind, hard);
      u.layDust[k].value.set(totalDust, ad, kind, hard);
      total += a;
      totalDust += ad;
    });
    u.total.value = total;
    u.totalDust.value = totalDust;
    u.head.value = head;
    u.headDust.value = headDust;
    head = (head + total) % POOL;
    headDust = (headDust + totalDust) % DUST;
    return total + totalDust;
  };

  const skip = new Set<string>();
  const update = (
    renderer: WebGPURenderer,
    dt: number,
    eyeX: number,
    frame: number,
    camera: any,
    size: Vector2,
    bodies: Body[],
  ) => {
    u.dt.value = Math.max(dt, 0);
    u.frame.value = frame >>> 0;
    // (the ring is long enough that a slot is never laid again while its grain is still in the air: the grains' sums
    // on the grid do not depend on their order, so which slot each lap uses does not matter)
    u.eyeX.value = eyeX;
    const K = Math.floor(eyeX / shape.lap);
    if (lapsIn === null) lapsIn = K;
    while (lapsIn < K) {
      renderer.compute(rebaseGrains);
      renderer.compute(rebaseDust);
      lapsIn++;
    }
    const origin = K * shape.lap;
    u.origin.value = origin;
    u.originC.value = Math.round(origin / cs);
    u.eye.value.copy(camera.position).sub(new Vector3(origin, 0, 0));
    // (across, the grid goes with the garden's path, a whole cell at a time)
    const across = garden ? Math.round(garden.windAt(eyeX - 2) / DX) * DX : 0;
    u.gridO.value.set(Math.floor((eyeX - 12) / DX) * DX - origin, OY, OZ + across);
    bodies.forEach((b, i) => {
      // (its x is within its lap: whole laps are added here, as exact multiples)
      u.at[i].value.set(b.at.x + (b.lap - K) * shape.lap, b.at.y, b.at.z, b.at.w);
      u.moving[i].value.set(b.v.x, b.v.y, b.v.z, 0);
    });
    u.screen.value.copy(size);
    u.pxPerUnit.value = size.y / (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180));
    const snapped = Math.round((eyeX + 2) / SEG) * SEG;
    bedX.value = snapped;
    bed.matrix.makeTranslation(snapped, 0, 0);
    bed.matrixWorldNeedsUpdate = true;
    if (dt > 0) {
      if (!skip.has("bedAB")) renderer.compute(bedAB);
      renderer.compute(clearDeposit);
      if (!skip.has("bedBA")) renderer.compute(bedBA);
      if (plan(bodies, dt) > 0) {
        if (!skip.has("layGrains")) renderer.compute(layGrains);
        if (!skip.has("layDust")) renderer.compute(layDust);
      }
      for (let s = 0; s < SUB; s++) {
        if (!skip.has("clear")) renderer.compute(clear);
        if (!skip.has("p2g")) renderer.compute(p2g);
        if (!skip.has("gridStep")) renderer.compute(gridStep);
        if (!skip.has("g2p")) renderer.compute(g2p);
      }
      if (!skip.has("dustStep")) renderer.compute(dustStep);
    }
    if (!skip.has("loose")) {
      renderer.compute(clearLoose);
      renderer.compute(splatLoose);
    }
    if (!skip.has("shadow")) renderer.compute(shadow);
    if (!skip.has("shadeGrains")) renderer.compute(shadeGrains);
    if (options.volume) {
      if (!skip.has("fillFog")) renderer.compute(fillFog);
      const vp = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      u.invViewProj.value.copy(vp).invert();
      camera.getWorldDirection(u.camFwd.value);
    }
  };

  return { u, skip, bed, grains, fine: fine.mesh, dust: dust.mesh, debug: { pX, pV, pInfo, bedA, gridV }, fog, update, counts: { pool: POOL, dust: DUST, cells: CELLS } };
}
