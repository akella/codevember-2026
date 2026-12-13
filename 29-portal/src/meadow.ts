// Portal, meadow: a weathered gate standing alone on a hill of long grass under towering cumulus, egrets flying
// a long loop through it. The place exists in two styles at once: painted, as a frame of hand-painted animation
// (flat tones of gouache, cel birds), and inked, as a page of manga (paper, black line, dot tone). The gate is a
// window from one into the other: seen past it a thing is in the eye's own style, seen through its opening in the
// other; an eye that goes through is in the other world and the gate then shows the one it left. A bird in the
// opening is cut at the plane.
// One scene, drawn once, in both styles at the same time: every material puts its painted colour in the picture
// and its inked value on a second sheet. The window is a pane of glass in the gate, drawn after everything else
// with the depth test on: wherever it is in front of what was drawn, it turns a mark over on a third sheet, and
// the last pass shows the other style there. The pane is made of shards: once a loop it cracks from one point,
// bursts, hangs in the air (each shard still a window), and is drawn back and sealed (src/meadowglass.ts).
// The grass is 740,000 blades placed and bent in the vertex stage; the sky is day 12's baked cumulus taken all
// the way round; the birds are day 12's egrets of separate feathers; contours are laid on in the last pass.
// ?orbit: the eye by hand. ?clean: no panel. ?secs=: the loop's length.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as TSL from "three/tsl";
import {
  AddEquation,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  Color,
  BlendMode,
  CustomBlending,
  MaterialBlending,
  Data3DTexture,
  DoubleSide,
  InstancedBufferGeometry,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NoToneMapping,
  Object3D,
  OneMinusDstAlphaFactor,
  OneMinusDstColorFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SphereGeometry,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { NOISE, noiseVolume } from "./noise.ts";
import { createSky } from "./meadowsky.ts";
import { createCel, DEPTH_SCALE, low } from "./egret/shade.ts";
import { createHeron } from "./egret/heron.ts";
import { createMacaw, MACAW_SIZE } from "./egret/macaw.ts";
import { createGirl } from "./meadowgirl.ts";
import { growTree, type TreeForm } from "./meadowtree.ts";
import { makeGlass } from "./meadowglass.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, If, attribute, float, vec2, vec3, vec4, uniform, uniformArray, positionGeometry, positionLocal, positionWorld, positionView, normalWorld, instanceIndex, texture3D, varyingProperty, mrt, output, pass, select, screenCoordinate, screenUV, cameraPosition, cameraProjectionMatrix, cameraViewMatrix } = T;
const { max, min, abs, dot, normalize, mix, clamp, smoothstep, step, fract, floor, sin, cos, length, sqrt, mod, cross, fwidth } = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);
const TAU = Math.PI * 2;
type V3 = [number, number, number];

// ---- the place (metres). The gate stands in the plane x = 0; its opening is |z| < W/2, 0 < y < H
const W = 3.0,
  H = 4.2,
  POST = 0.34, // a post's width
  HX = 0.14, // half the gate's depth
  LINTEL = 0.36;
const BOXES: [V3, V3][] = [
  [
    [0, H / 2 - 0.2, W / 2 + POST / 2],
    [HX, H / 2 + 0.2, POST / 2],
  ],
  [
    [0, H / 2 - 0.2, -(W / 2 + POST / 2)],
    [HX, H / 2 + 0.2, POST / 2],
  ],
  [
    [0, H + LINTEL / 2, 0],
    [HX * 1.3, LINTEL / 2, W / 2 + POST + 0.24],
  ],
];
const SUN = new Vector3(-0.42, 0.74, -0.52).normalize();
const SECS = num("secs", 46);
// whole numbers of everything that repeats, so the loop closes: the wind's swells, ripples and shivers
const N_SWELL = Math.max(1, Math.round((SECS * 5) / 32)),
  N_RIPPLE = Math.max(1, Math.round((SECS * 13) / 32)),
  N_SHIVER = Math.max(1, Math.round((SECS * 43) / 32));
// grass: n × n blades on a jittered grid over a square of side 2·REACH (those outside the disc shrink to nothing)
const REACH = 24,
  SIDE = 860,
  FLOWERS = 180; // and flowers, n × n over the same square, kept only in their drifts
// the egrets' way: an ellipse that touches the gate's middle, x = A sin θ, z = B (1 - cos θ), flown LAPS times a loop
const BIRDS = 9, // seven egrets and two macaws
  MACAWS = [2, 6],
  WAY_A = 11,
  WAY_B = 7,
  LAPS = Math.max(1, Math.round((SECS * 5) / 46)),
  BEATS = Math.round(SECS * 1.75);

// the ground's height. Level round the gate, rising towards +z, falling away to the sea towards -z and to both sides
const smoothJS = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const heightJS = (x: number, z: number) => {
  const pad = smoothJS(2.2, 11, Math.hypot(x, z));
  const up = 0.2 * z - (z > 0 ? 0.0028 : 0.004) * z * z;
  const bumps = 0.35 * Math.sin(0.31 * x + 1.7) * Math.sin(0.27 * z + 0.6) + 0.2 * Math.sin(0.13 * x - 0.11 * z + 4.0);
  return pad * (up - 0.0035 * x * x + bumps);
};
const height = Fn(([p]: N[]) => {
  const pad = smoothstep(2.2, 11, length(p));
  const z = p.y;
  const up = z.mul(0.2).sub(select(z.greaterThan(0), float(0.0028), float(0.004)).mul(z).mul(z));
  const bumps = sin(p.x.mul(0.31).add(1.7))
    .mul(sin(z.mul(0.27).add(0.6)))
    .mul(0.35)
    .add(sin(p.x.mul(0.13).sub(z.mul(0.11)).add(4.0)).mul(0.2));
  return pad.mul(up.sub(p.x.mul(p.x).mul(0.0035)).add(bumps));
});

const look = {
  // ink
  dot: 5.2, // the dot screen's pitch, pixels
  overhead: 0.1, // how light the inked sky is overhead (0 black)
  low: 0.97, // and at the horizon
  cloudShade: 0.74,
  tufts: 0.5, // how much of the grass is drawn at all
  line: 1.7, // contour width, pixels
  wobble: 1.3,
  boil: 6, // redraws a second
  // paint
  outline: 1.15, // the painted world's contour
  haze: 0.5,
  wind: 1,
  gBase: 0.04, // the greens: a blade's value at its root,
  gUp: 0.46, // what it gains to its tip,
  gPatch: 0.9, // and how far the hill's light and dark patches move it
  flecks: 0.85, // sun let through a crown
  fov: 46,
};
type LookKey = keyof typeof look;
const ranges: Partial<Record<LookKey, [number, number, number]>> = {
  dot: [2, 12, 0.1],
  overhead: [0, 1, 0.01],
  low: [0, 1, 0.01],
  cloudShade: [0, 1, 0.01],
  tufts: [0, 1, 0.01],
  line: [0, 4, 0.05],
  wobble: [0, 4, 0.05],
  boil: [0, 12, 1],
  outline: [0, 3, 0.05],
  haze: [0, 1, 0.01],
  wind: [0, 2, 0.01],
  gBase: [-0.3, 0.5, 0.01],
  gUp: [0, 1, 0.01],
  gPatch: [0, 1.5, 0.01],
  flecks: [0, 1, 0.01],
  fov: [25, 80, 1],
};

// ---- the girl: past the gate, beside the way, turned to the opening
const GIRL_AT: [number, number] = [num("girlX", 3.4), num("girlZ", 1.7)];
const GIRL = { at: [GIRL_AT[0], heightJS(GIRL_AT[0], GIRL_AT[1]), GIRL_AT[1]] as V3, yaw: Math.atan2(0 - GIRL_AT[0], 0.4 - GIRL_AT[1]), tall: 1.42 };

// ---- the trees: one great one behind the gate, where the opening shows it from the front
const TREES: TreeForm[] = [
  { seed: 7, at: [13, heightJS(13, -1.5), -1.5], fork: 2.6, trunkR: 0.55, lean: [0.7, 0, 0.5], crownAt: 8.5, crown: [6.0, 3.5, 5.6], clumps: 17, clumpR: [1.3, 2.0], squash: 0.74, dab: [0.15, 0.3], density: 46 },
];

// ---- the eye's way: a place and where it looks, every SECS/23; heights are above the ground. It stays in the
// inked world and sees the painted one through the glass: one whole turn round the gate (front, round the
// downhill post, the back, round the uphill post), then in front of it as the glass cracks and bursts (20.5 s
// of 46), through the empty gate among the shards, towards the tree, back round the uphill post, and slowly
// across the front as the shards come home. It goes through low and to the downhill side: the birds go high
const KEYS: [V3, V3][] = [
  [[-9.4, 2.1, -1.0], [1.5, 2.6, -0.2]],
  [[-8.3, 2.2, -4.2], [1, 2.5, 0]],
  [[-3, 2.5, -8.5], [0.5, 2.4, 0]],
  [[4, 2.5, -8], [0, 2.3, 0]],
  [[7.5, 2.3, -3.5], [0, 2.3, 0]],
  [[7.5, 2.3, 2.5], [0, 2.3, 0]],
  [[4, 2.7, 7.5], [0, 2.3, 0]],
  [[-2.5, 2.8, 8], [1, 2.5, 0]],
  [[-7, 2.4, 4.5], [1.5, 2.6, -0.2]],
  [[-8.2, 2.0, 0.8], [2, 2.5, -0.2]],
  [[-6, 1.7, -0.8], [5, 2.6, -0.6]],
  [[-2, 1.4, -0.9], [12, 4.0, -1.4]],
  [[2.5, 1.4, -1.0], [13, 5.0, -1.5]],
  [[6, 1.9, 1.0], [13, 5.5, -1.5]],
  [[7.5, 2.4, 5.5], [10, 4.2, -3]],
  [[3.5, 2.8, 9], [0, 2.4, 0]],
  [[-2.5, 2.9, 9.8], [0.5, 2.4, 0]],
  [[-6.5, 2.7, 8.5], [0.5, 2.4, 0]],
  [[-8.2, 2.5, 6.8], [0.5, 2.4, 0]],
  [[-9.2, 2.3, 5.0], [0.8, 2.4, 0]],
  [[-9.7, 2.2, 3.3], [1, 2.5, 0]],
  [[-9.8, 2.1, 1.8], [1.2, 2.5, -0.1]],
  [[-9.7, 2.1, 0.4], [1.4, 2.6, -0.2]],
];
const camAt = (t: number) => {
  const n = KEYS.length;
  const u = (((t % 1) + 1) % 1) * n;
  const i = Math.floor(u),
    f = u - i;
  const at = (which: 0 | 1) => {
    const k = (j: number) => KEYS[(i + j + n) % n][which];
    const [a, b, c, d] = [k(-1), k(0), k(1), k(2)];
    return new Vector3(...([0, 1, 2].map((e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * f + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * f * f + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * f * f * f)) as V3));
  };
  const pos = at(0);
  pos.y += heightJS(pos.x, pos.z);
  return { pos, look: at(1) };
};
// ---- the glass in the gate, and when the eye goes through any of it (found once, by walking the way): each time
// it is in the other world. It begins in the inked one
const glass = makeGlass({ W, H, impact: [1.35, 0.1], seed: 5, secs: SECS, eyeAt: (t) => camAt(t).pos });
const FLIPS: number[] = [];
{
  const STEPS = 6000;
  let a = camAt(0).pos;
  for (let i = 1; i <= STEPS; i++) {
    const b = camAt(i / STEPS).pos;
    if (glass.hit(a, b, (i - 0.5) / STEPS) % 2) FLIPS.push((i - 0.5) / STEPS);
    a = b;
  }
}
const worldAt = (t: number) => (1 + FLIPS.filter((c) => c <= (((t % 1) + 1) % 1)).length) % 2;

// ---- the egrets' way
const wayAt = (u: number, side: number, lift: number) => {
  const th = u * TAU;
  const spread = 0.35 + 0.65 * Math.sin(th / 2) ** 2; // they close up to go through
  // (the way's outward normal in the plan, to set a bird to one side of it)
  const tx = WAY_A * Math.cos(th),
    tz = WAY_B * Math.sin(th);
  const tl = Math.hypot(tx, tz);
  const x = WAY_A * Math.sin(th) + (tz / tl) * side * spread,
    z = WAY_B * (1 - Math.cos(th)) - (tx / tl) * side * spread;
  const y = 2.95 + 2.7 * Math.sin(th / 2) ** 2 + lift * spread;
  return new Vector3(x, y, z);
};
// the whole flock is set round its way so that no bird ever comes close to the eye: of 96 settings, the one whose
// nearest pass is furthest
const flockAt = (i: number) => {
  const r = Math.sin((i + 1) * 127.1 + 311.7) * 43758.5453;
  return (i + (r - Math.floor(r) - 0.5) * 0.7) / BIRDS;
};
let SHIFT = 0;
{
  let best = -1;
  for (let k = 0; k < 96; k++) {
    let nearest = 1e9;
    for (let j = 0; j < 640 && nearest > best; j++) {
      const t = j / 640;
      const eye = camAt(t).pos;
      for (let i = 0; i < BIRDS; i++) nearest = Math.min(nearest, wayAt((flockAt(i) + k / 96 + t * LAPS) % 1, 0, 0).distanceTo(eye));
    }
    if (nearest > best) {
      best = nearest;
      SHIFT = k / 96;
    }
  }
  console.log(`portal meadow: no bird within ${best.toFixed(1)} m of the eye`);
}
const FLOCK = Array.from({ length: BIRDS }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin((i + 1) * 127.1 + n * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const macaw = MACAWS.includes(i);
  return { at: flockAt(i) + SHIFT, side: (r(2) - 0.5) * 2.0, lift: (r(3) - 0.5) * 1.4, phase: r(4) * TAU, size: macaw ? MACAW_SIZE * (0.97 + r(5) * 0.06) : 0.94 + r(5) * 0.12, glides: !macaw && r(6) > 0.25, macaw };
});

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height: tall, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  const say = (text: string) => note && (note.textContent = text);
  if (!navigator.gpu) {
    say("this needs WebGPU: Chrome, Edge or Safari 26");
    return;
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, tall, false);
  renderer.toneMapping = NoToneMapping; // the colours are chosen, not exposed
  await renderer.init();
  flattenSwizzles(renderer);

  const noiseTex = new Data3DTexture(noiseVolume(NOISE), NOISE, NOISE, NOISE);
  noiseTex.format = RGBAFormat;
  noiseTex.type = UnsignedByteType;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = RepeatWrapping;
  noiseTex.minFilter = noiseTex.magFilter = LinearFilter;
  noiseTex.unpackAlignment = 1;
  noiseTex.needsUpdate = true;
  // the noise over the ground: p in metres, one repeat every `size` metres
  const over = (p: N, size: number, slice: number) => texture3D(noiseTex, vec3(p.x.div(size), p.y.div(size), slice)).level(0);

  const uWorld = uniform(0); // the eye's world (0: painted, 1: inked)
  const uTime = uniform(0); // the loop, 0..1
  const uInk = uniform(new Vector4()); // dot pitch, overhead, low, cloud shade
  const uInk2 = uniform(new Vector4()); // tufts, line, wobble, boil
  const uPaint = uniform(new Vector4()); // outline, haze, wind, unit
  const uGrass = uniform(new Vector4()); // the greens' value: at the root, gained up the blade, by the patch; and the flecks of sun under a tree
  const uRight = uniform(new Vector3(1, 0, 0)), // the eye's right and up, for what turns to face it
    uUp = uniform(new Vector3(0, 1, 0));
  const uBirds = uniformArray(Array.from({ length: BIRDS }, () => new Vector4())); // where each is, and its heading
  const sunV = vec3(SUN.x, SUN.y, SUN.z);
  const lin = (hex: string) => {
    const c = new Color(hex);
    return vec3(c.r, c.g, c.b);
  };

  // ---- ink: paper, black, and a screen of dots between. L: 1 paper .. 0 black
  const PAPER = lin("#f7f4ea"),
    BLACK = lin("#15141a");
  const tone = Fn(([L]: N[]) => {
    const q = screenCoordinate.xy.div(uInk.x);
    // (the screen is turned 45°)
    const g = vec2(q.x.add(q.y), q.x.sub(q.y)).mul(0.7071);
    const aa = float(0.75).div(uInk.x);
    const ink = clamp(float(1).sub(L), 0, 1);
    // black dots on paper while less than half is ink; past that, paper dots on black, between the first
    const dark = float(1).sub(smoothstep(sqrt(ink.div(Math.PI)).sub(aa), sqrt(ink.div(Math.PI)).add(aa), length(fract(g).sub(0.5))));
    const gap = sqrt(float(1).sub(ink).div(Math.PI));
    const lit = float(1).sub(smoothstep(gap.sub(aa), gap.add(aa), length(fract(g.add(0.5)).sub(0.5))));
    const v = select(ink.lessThan(0.5), float(1).sub(dark), lit);
    return mix(mix(v, float(1), smoothstep(0.94, 0.985, L)), float(0), smoothstep(0.06, 0.015, L));
  });
  const page = (v: N) => mix(BLACK, PAPER, v);
  const hash22 = Fn(([p]: N[]) => {
    const a = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar();
    a.addAssign(dot(a, vec3(a.y, a.z, a.x).add(33.33)));
    return fract(vec2(a.x.add(a.y), a.x.add(a.z)).mul(vec2(a.z, a.y)));
  });

  say("growing a tree");
  const trees = TREES.map((f) => growTree(f, [SUN.x, SUN.y, SUN.z]));
  // under a tree: its clumps (flattened balls) and its trunk between a point and the sun
  const treeShade = Fn(([o]: N[]) => {
    const s = float(0).toVar();
    const flat = normalize(vec2(SUN.x, SUN.z));
    const run = Math.hypot(SUN.x, SUN.z);
    for (const t of trees) {
      const q = vec3(...t.centre).sub(o);
      const b = dot(q, sunV);
      If(b.greaterThan(0).and(dot(q, q).sub(b.mul(b)).lessThan(t.bound * t.bound)), () => {
        for (const c of t.clumps) {
          const d: V3 = [SUN.x / c.r[0], SUN.y / c.r[1], SUN.z / c.r[2]];
          const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
          const e = o.sub(vec3(...c.c)).div(vec3(...c.r));
          const k = dot(e, vec3(...d)).negate().div(dd);
          s.assign(max(s, float(1).sub(smoothstep(0.7, 1.0, length(e.add(vec3(...d).mul(k))))).mul(step(0, k))));
        }
      });
      const rel = vec2(t.trunk.x, t.trunk.z).sub(vec2(o.x, o.z));
      const along = dot(rel, flat),
        off = abs(rel.x.mul(flat.y).sub(rel.y.mul(flat.x)));
      const high = o.y.add(along.mul(SUN.y / run));
      s.assign(max(s, float(1).sub(smoothstep(t.trunk.r * 0.8, t.trunk.r * 1.1, off)).mul(step(0, along)).mul(step(high, t.trunk.top))));
    }
    return s;
  });

  // ---- shadow: is the sun hidden from p by the gate, a tree, or a bird overhead? (1 hidden)
  const hitBox = (o: N, c: V3, h: V3) => {
    const lo = vec3(c[0] - h[0], c[1] - h[1], c[2] - h[2]).sub(o).div(sunV);
    const hi = vec3(c[0] + h[0], c[1] + h[1], c[2] + h[2]).sub(o).div(sunV);
    const a = min(lo, hi),
      b = max(lo, hi);
    return step(max(max(a.x, max(a.y, a.z)), 0), min(b.x, min(b.y, b.z)));
  };
  // (her own shadow: a post for her and a wider one for the skirt)
  const girlShade = (o: N) => {
    const run = Math.hypot(SUN.x, SUN.z);
    const flat = vec2(SUN.x / run, SUN.z / run);
    const rel = vec2(GIRL.at[0], GIRL.at[2]).sub(vec2(o.x, o.z));
    const along = dot(rel, flat),
      off = abs(rel.x.mul(flat.y).sub(rel.y.mul(flat.x)));
    const high = o.y.add(along.mul(SUN.y / run)).sub(GIRL.at[1]);
    const post = float(1).sub(smoothstep(0.1, 0.17, off)).mul(step(high, GIRL.tall));
    const skirt = float(1).sub(smoothstep(0.2, 0.28, off)).mul(step(0.42, high)).mul(step(high, 0.9));
    return max(post, skirt).mul(step(0, along)).mul(step(-0.05, high));
  };
  const shadowBase = Fn(([o]: N[]) => {
    const s = float(0).toVar();
    for (const [c, h] of BOXES) s.assign(max(s, hitBox(o, c, h)));
    for (let i = 0; i < BIRDS; i++) {
      const b = uBirds.element(i);
      const up = b.y.sub(o.y);
      const q = o.add(sunV.mul(up.div(sunV.y)));
      const d = vec2(q.x.sub(b.x), q.z.sub(b.z));
      // along the bird and across it: a body and two wings
      const f = vec2(cos(b.w), sin(b.w));
      const along = dot(d, f),
        across = dot(d, vec2(f.y.negate(), f.x));
      const body = length(vec2(along.add(0.1).div(0.5), across.div(0.1)));
      const wings = length(vec2(along.div(0.17), across.div(0.72)));
      s.assign(max(s, float(1).sub(smoothstep(0.85, 1.0, min(body, wings))).mul(step(0.3, up))));
    }
    // (the sun comes down through a crown in flecks)
    const fleck = smoothstep(0.6, 0.66, over(vec2(o.x, o.z), 2.1, 0.27).g).mul(uGrass.w);
    s.assign(max(s, treeShade(o).mul(float(1).sub(fleck))));
    return s;
  });
  const shadowAt = Fn(([o]: N[]) => max(shadowBase(o), girlShade(o)));

  // ---- colours of the painted world
  const G = [lin("#0b463f"), lin("#17663d"), lin("#2f8a3a"), lin("#6fb03c"), lin("#cfe26a")];
  const LEAF = [lin("#0a3835"), lin("#13573a"), lin("#267a37"), lin("#58a338"), lin("#a9d054")];
  const five = (C: N[], w: N) => {
    let c: N = mix(C[0], C[1], smoothstep(0.2, 0.24, w));
    c = mix(c, C[2], smoothstep(0.42, 0.46, w));
    c = mix(c, C[3], smoothstep(0.64, 0.68, w));
    return mix(c, C[4], smoothstep(0.86, 0.9, w));
  };
  const DIRT = lin("#b99a63"),
    DIRT2 = lin("#8f7446");
  const SKYC = { zenith: lin("#1957b5"), horizon: lin("#74b6ee"), light: lin("#ffffff"), mid: lin("#dfeaf8"), shade: lin("#9fc2ea"), sea: lin("#2c67bd") };
  // tones of green by a value 0..1, cut hard like gouache; `ragged` breaks the cuts up
  const greens = (v: N, ragged: N) => five(G, v.add(ragged));
  // the wind over the hill at a blade's root: long swells and quick ripples across them, and each blade's own shiver
  const windAt = (base: N, big: N, small: N, own: N) => {
    const t = uTime.mul(TAU);
    const swell = sin(dot(base, vec2(0.44, 0.33)).sub(t.mul(N_SWELL)).add(big.a.mul(4)));
    const ripple = sin(dot(base, vec2(-0.6, 1.5)).sub(t.mul(N_RIPPLE)).add(small.r.mul(5)));
    const gust = swell.mul(0.35).add(ripple.mul(0.15)).add(0.5);
    const shiver = sin(t.mul(N_SHIVER).add(own.mul(40))).mul(0.05);
    return { gust, lean: gust.mul(0.55).add(0.16).add(shiver).mul(uPaint.z) };
  };
  // far things sink into the air
  const hazed = (c: N, p: N) => mix(c, SKYC.horizon, smoothstep(18, 160, length(p.sub(cameraPosition))).mul(uPaint.y));
  // the worn way through the gate: 1 on it
  const wayMask = (p: N) => {
    const n = over(p, 7, 0.43);
    const off = abs(p.y.add(n.a.sub(0.5).mul(1.1)));
    return float(1)
      .sub(smoothstep(0.3, 0.75, off.add(n.r.sub(0.5).mul(0.5))))
      .mul(float(1).sub(smoothstep(6, 11, abs(p.x))));
  };

  const scene = new Scene();
  const camera = new PerspectiveCamera(look.fov, width / tall, 0.05, 900);

  // ---- the ground
  {
    const geo = new PlaneGeometry(320, 320, 256, 256);
    geo.rotateX(-Math.PI / 2);
    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = Fn(() => {
      const p = positionGeometry;
      return vec3(p.x, height(vec2(p.x, p.z)), p.z);
    })();
    const both = Fn(() => {
      const p = vec2(positionWorld.x, positionWorld.z);
      const big = over(p, 9, 0.37),
        small = over(p, 2.3, 0.71);
      const shade = shadowAt(vec3(p.x, positionWorld.y.add(0.12), p.y));
      const way = wayMask(p);
      // under the blades: their roots' tone; beyond them: what the blades would come to from afar
      const far = smoothstep(REACH * 0.72, REACH * 0.98, length(p));
      const v = mix(uGrass.x.add(0.08), uGrass.x.add(uGrass.y.mul(0.75)), far)
        .add(big.r.sub(0.5).mul(0.45))
        .add(over(p, 31, 0.11).r.sub(0.5).mul(uGrass.z))
        .sub(shade.mul(0.4));
      const grass = greens(v, small.r.sub(0.5).mul(0.12));
      const dirt = mix(DIRT2, DIRT, smoothstep(0.42, 0.5, small.r.add(shade.mul(-0.3))));
      const painted = hazed(mix(grass, dirt, way.mul(0.9)), positionWorld);
      // inked: paper, a tone in the shade, a few specks on the way
      const speck = step(0.8, over(p, 0.6, 0.13).g).mul(way).mul(0.8);
      const inked = mix(float(1).sub(speck), tone(float(0.3)), shade);
      return vec4(painted, inked);
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w) });
    const ground = new Mesh(geo, mat);
    ground.frustumCulled = false;
    scene.add(ground);
  }

  // ---- the grass
  {
    const geo = new InstancedBufferGeometry();
    // (x: which side of the blade, y: how far up it)
    geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -0.75, 0.5, 0, 0.75, 0.5, 0, 0, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    geo.instanceCount = SIDE * SIDE;
    const vUp = varyingProperty("float", "vBladeUp"),
      vRand = varyingProperty("vec4", "vBladeRand"),
      vField = varyingProperty("vec4", "vBladeField"); // shade, gust, clump, tuft
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.positionNode = Fn(() => {
      const id = float(instanceIndex);
      const g = vec2(mod(id, SIDE), floor(id.div(SIDE)));
      const r1 = hash22(g),
        r2 = hash22(g.add(vec2(311.3, 173.9))),
        r3 = hash22(g.add(vec2(71.7, 19.1)));
      const base = g
        .add(r1)
        .mul((2 * REACH) / SIDE)
        .sub(REACH);
      const ground = height(base);
      const big = over(base, 9, 0.37),
        small = over(base, 2.3, 0.71);
      const far = length(base);
      const way = wayMask(base);
      const hb = mix(0.3, 0.62, r2.x)
        .mul(mix(0.6, 1.35, big.r))
        .mul(float(1).sub(smoothstep(REACH * 0.8, REACH, far)))
        .mul(mix(1, 0.16, way))
        // (trodden where she stands)
        .mul(mix(0.3, 1, smoothstep(0.25, 0.85, length(base.sub(vec2(GIRL.at[0], GIRL.at[2]))))));
      const { gust, lean } = windAt(base, big, small, r1.x);
      const tip = vec2(0.8, 0.6)
        .mul(lean)
        .add(r1.sub(0.5).mul(0.4))
        .mul(hb);
      const phi = r3.x.mul(TAU);
      const across = vec2(cos(phi), sin(phi));
      const up = positionGeometry.y,
        side = positionGeometry.x;
      // (wider far off, where a blade would be thinner than a pixel)
      const eye = length(vec3(base.x, ground, base.y).sub(cameraPosition));
      const wide = mix(0.02, 0.036, r3.y)
        .mul(float(1).add(smoothstep(7, 30, eye).mul(2.2)));
      const flat = base.add(tip.mul(up).mul(up)).add(across.mul(side).mul(wide));
      vUp.assign(up);
      vRand.assign(vec4(r1.x, r2.y, r3.y, 0));
      vField.assign(vec4(shadowAt(vec3(base.x, ground.add(0.12), base.y)), gust, big.r.sub(0.5).mul(0.5).add(over(base, 31, 0.11).r.sub(0.5).mul(uGrass.z)), small.g));
      return vec3(flat.x, ground.add(hb.mul(up).mul(float(1).sub(lean.mul(up).mul(0.3)))), flat.y);
    })();
    const both = Fn(() => {
      const shade = vField.x,
        gust = vField.y;
      const v = vUp
        .mul(uGrass.y)
        .add(uGrass.x)
        .add(vField.z)
        .add(gust.sub(0.5).mul(0.42).mul(vUp))
        .add(vRand.x.sub(0.5).mul(0.24))
        .sub(shade.mul(0.42));
      const painted = hazed(greens(v, float(0)), positionWorld);
      // inked: most blades are left as paper; here and there a tuft is drawn, and in shade nearly all of them
      const tuft = smoothstep(0.42, 0.7, vField.w).mul(0.55).add(0.03).mul(uInk2.x.mul(2));
      const drawn = step(vRand.y, mix(tuft, float(0.93), shade));
      return vec4(painted, float(1).sub(drawn));
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w) });
    const grass = new Mesh(geo, mat);
    grass.frustumCulled = false;
    scene.add(grass);
  }

  // ---- flowers in drifts: poppies, buttercups, and daisies anywhere. A stalk that leans with the grass and a
  // head turned to the eye
  {
    const geo = new InstancedBufferGeometry();
    // (stalk: x which side, y how far up, z 0; head: x, y round its middle, z 1)
    const P: number[] = [-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0, 0, 0, 1];
    const I: number[] = [0, 1, 2, 1, 3, 2];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU,
        rr = k % 2 ? 0.86 : 1;
      P.push(Math.cos(a) * rr, Math.sin(a) * rr, 1);
      I.push(4, 5 + k, 5 + ((k + 1) % 10));
    }
    geo.setAttribute("position", new BufferAttribute(new Float32Array(P), 3));
    geo.setIndex(I);
    geo.instanceCount = FLOWERS * FLOWERS;
    const vFlower = varyingProperty("vec4", "vFlower"), // kind (0 poppy, 1 buttercup, 2 daisy), head, shade, how far
      vPetal = varyingProperty("vec2", "vPetal");
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.positionNode = Fn(() => {
      const id = float(instanceIndex);
      const g = vec2(mod(id, FLOWERS), floor(id.div(FLOWERS)));
      const r1 = hash22(g.add(vec2(57.1, 91.3))),
        r2 = hash22(g.add(vec2(13.7, 201.9))),
        r3 = hash22(g.add(vec2(171.3, 33.3)));
      const base = g
        .add(r1)
        .mul((2 * REACH) / FLOWERS)
        .sub(REACH);
      const ground = height(base);
      const big = over(base, 9, 0.37),
        small = over(base, 2.3, 0.71),
        drift = over(base, 15, 0.83);
      const red = step(0.62, drift.r).mul(step(0.78, r2.x)),
        yellow = step(0.64, drift.g).mul(step(0.72, r3.x)).mul(float(1).sub(red)),
        white = step(0.975, r2.y).mul(float(1).sub(red)).mul(float(1).sub(yellow));
      const keep = max(red, max(yellow, white))
        .mul(float(1).sub(step(0.3, wayMask(base))))
        .mul(float(1).sub(smoothstep(REACH * 0.75, REACH * 0.95, length(base))));
      const hb = mix(0.42, 0.7, r2.y).mul(mix(0.6, 1.35, big.r)).mul(keep);
      const { lean } = windAt(base, big, small, r1.x);
      const tip = vec2(0.8, 0.6).mul(lean).mul(0.8).add(r1.sub(0.5).mul(0.3)).mul(hb);
      const head = positionGeometry.z;
      const up = mix(positionGeometry.y, float(1), head);
      const stem = vec3(base.x.add(tip.x.mul(up).mul(up)), ground.add(hb.mul(up).mul(float(1).sub(lean.mul(up).mul(0.3)))), base.y.add(tip.y.mul(up).mul(up)));
      const eye = length(vec3(base.x, ground, base.y).sub(cameraPosition));
      const size = mix(0.04, 0.058, r3.y).mul(mix(mix(float(1.35), float(0.75), yellow), float(1), white)).mul(keep);
      const thick = float(0.006).mul(float(1).add(smoothstep(7, 30, eye).mul(2))).mul(keep);
      const off = mix(uRight.mul(positionGeometry.x).mul(thick), uRight.mul(positionGeometry.x).add(uUp.mul(positionGeometry.y)).mul(size), head);
      vFlower.assign(vec4(yellow.add(white.mul(2)), head, shadowAt(vec3(base.x, ground.add(0.3), base.y)), eye));
      vPetal.assign(vec2(positionGeometry.x, positionGeometry.y).mul(head));
      return stem.add(off);
    })();
    const eyeOf = (c: N) => step(length(vPetal), c);
    const both = Fn(() => {
      const kind = vFlower.x;
      const petal = mix(mix(lin("#e4402c"), lin("#f7cd3a"), step(0.5, kind)), lin("#fdf9ee"), step(1.5, kind));
      const heart = mix(mix(lin("#2a1420"), lin("#e9a820"), step(0.5, kind)), lin("#f1c232"), step(1.5, kind));
      let c: N = mix(G[1], mix(petal, heart, eyeOf(float(0.34))), vFlower.y);
      c = mix(c, c.mul(vec3(0.5, 0.58, 0.72)), vFlower.z.mul(0.85));
      // inked: an empty ring (the contour pass draws it), a black heart in the poppies
      const inked = mix(float(0), float(1).sub(eyeOf(float(0.3)).mul(float(1).sub(step(0.5, kind)))), vFlower.y);
      return vec4(hazed(c, positionWorld), inked);
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(vFlower.y.mul(float(1).sub(smoothstep(6, 12, vFlower.w))), 0.5, positionView.z.negate().div(DEPTH_SCALE), 0) });
    const flowers = new Mesh(geo, mat);
    flowers.frustumCulled = false;
    scene.add(flowers);
  }

  // ---- the trees: bark in three browns, a dark heart to each clump, and the dabs of leaf
  for (const [ti, t] of trees.entries()) {
    const form = TREES[ti];
    {
      const mat = new MeshBasicNodeMaterial();
        const both = Fn(() => {
        const p = positionWorld;
        const grain = texture3D(noiseTex, vec3(p.x.mul(0.9), p.y.mul(0.08), p.z.mul(0.9))).level(0);
        const facing = dot(normalWorld, sunV);
        const open = float(1).sub(smoothstep(0.3, 0.55, attribute("shade", "float")));
        const lit = smoothstep(0.0, 0.08, facing.add(grain.r.sub(0.5).mul(0.6))).mul(open);
        const mid = smoothstep(-0.55, -0.47, facing.add(grain.b.sub(0.5).mul(0.5)));
        let c: N = mix(lin("#241c2c"), lin("#58402f"), mid);
        c = mix(c, lin("#a57e52"), lit);
        c = mix(c, lin("#2e2229"), smoothstep(0.6, 0.66, grain.g).mul(0.55));
        const moss = smoothstep(form.at[1] + 1.3, form.at[1] + 0.1, p.y).mul(smoothstep(0.42, 0.56, grain.a));
        c = mix(c, mix(G[0], G[2], lit), moss.mul(0.8));
        // inked: black away from the sun with the bark scratched out of it, bark lines on paper towards it
        const lines = float(1).sub(smoothstep(0.03, 0.07, abs(fract(grain.r.mul(6)).sub(0.5))));
        const inked = mix(lines.mul(0.8), float(1).sub(lines.mul(0.75)), lit);
        return vec4(hazed(c, p), inked);
      })().toVar();
      mat.colorNode = both.xyz;
      mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, 0.9, positionView.z.negate().div(DEPTH_SCALE), 0) });
      scene.add(new Mesh(t.wood, mat));
    }
    {
      const mat = new MeshBasicNodeMaterial();
        mat.colorNode = hazed(LEAF[0], positionWorld);
      // (a depth written negative says: a thing with contours in the inked world only)
      mat.mrtNode = mrt({ ink: vec4(0), mask: vec4(1, attribute("part", "float"), positionView.z.div(DEPTH_SCALE), 0) });
      scene.add(new Mesh(t.cores, mat));
    }
    {
      const vLeaf = varyingProperty("vec3", "vLeaf"); // tone, its own number, its clump's
      const mat = new MeshBasicNodeMaterial();
      mat.side = DoubleSide;
      mat.positionNode = Fn(() => {
        const c = positionGeometry,
          corner = attribute("corner", "vec2"),
          data = attribute("data", "vec4"); // size, tone, its own number, its clump's
        const t2 = uTime.mul(TAU);
        // the crown rides the same swells as the grass, more at the top; each dab turns a little on its own
        const where = dot(vec2(c.x, c.z), vec2(0.44, 0.33));
        const sway = sin(where.sub(t2.mul(N_SWELL)))
          .mul(0.6)
          .add(sin(where.mul(2.3).sub(t2.mul(N_RIPPLE)).add(data.z.mul(6))).mul(0.4));
        const high = smoothstep(form.at[1] + form.fork, form.at[1] + form.crownAt + form.crown[1], c.y);
        const push = vec3(0.8, 0, 0.6).mul(sway).mul(0.12).mul(uPaint.z).mul(high.mul(0.7).add(0.3));
        const ang = data.z.mul(TAU).add(sin(t2.mul(N_SHIVER).add(data.z.mul(50))).mul(0.3).mul(uPaint.z));
        const cs = vec2(corner.x.mul(cos(ang)).sub(corner.y.mul(sin(ang))), corner.x.mul(sin(ang)).add(corner.y.mul(cos(ang))));
        // (and the light on it flickers as it turns)
        vLeaf.assign(vec3(data.y.add(sin(t2.mul(N_RIPPLE).add(data.z.mul(70))).mul(0.035)), data.z, data.w));
        return c.add(push).add(uRight.mul(cs.x).add(uUp.mul(cs.y)).mul(data.x));
      })();
        const both = Fn(() => {
        const painted = hazed(five(LEAF, vLeaf.x), positionWorld);
        // inked: paper in the light, a tone on the turn, black underneath with a leaf left white here and there
        const dark = step(vLeaf.x, 0.3),
          turn = step(vLeaf.x, 0.5);
        const inked = mix(mix(float(1), tone(float(0.5)), turn), step(0.88, vLeaf.y), dark);
        return vec4(painted, inked);
      })().toVar();
      mat.colorNode = both.xyz;
      mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, vLeaf.z, positionView.z.div(DEPTH_SCALE), 0) });
      const leaves = new Mesh(t.leaves, mat);
      leaves.frustumCulled = false;
      scene.add(leaves);
    }
    console.log(`portal meadow: a tree of ${t.clumps.length} clumps, ${t.dabs} dabs`);
  }

  // ---- the gate: old timber under worn white paint
  {
    const parts = BOXES.map(([c, h]) => new BoxGeometry(h[0] * 2, h[1] * 2, h[2] * 2).translate(c[0], c[1], c[2]));
    const mat = new MeshBasicNodeMaterial();
    const both = Fn(() => {
      const p = positionWorld;
      // the grain runs up the posts and along the lintel
      const lintel = step(H, p.y);
      const along = mix(p.y, p.z, lintel),
        a = mix(p.z, p.y, lintel);
      const grain = texture3D(noiseTex, vec3(along.mul(0.11), a.mul(1.9), p.x.mul(1.9).add(0.2))).level(0);
      const lit = smoothstep(-0.05, 0.12, dot(normalWorld, sunV));
      // paint gone: in streaks, and near the ground
      const worn = smoothstep(0.52, 0.6, grain.r.add(smoothstep(1.1, 0.0, p.y).mul(0.22)).add(grain.b.sub(0.5).mul(0.3)));
      const paint = mix(lin("#b4bccd"), lin("#f3efe2"), lit);
      const wood = mix(lin("#57545c"), lin("#9a8a70"), lit);
      const moss = smoothstep(0.75, 0.1, p.y).mul(smoothstep(0.4, 0.6, grain.a)).mul(0.6);
      const painted = hazed(mix(mix(paint, wood, worn), G[1], moss), p);
      // inked: grain as lines; the side away from the sun goes black, with the grain scratched out of it
      const lines = float(1).sub(smoothstep(0.03, 0.06, abs(fract(grain.r.mul(7)).sub(0.5))));
      const inked = mix(lines.mul(0.85), float(1).sub(lines.mul(0.8).mul(worn.mul(0.6).add(0.4))), lit);
      return vec4(painted, inked);
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, 0.95, positionView.z.negate().div(DEPTH_SCALE), 0) });
    scene.add(new Mesh(mergeGeometries(parts), mat));
  }

  // ---- the sky
  say("painting clouds");
  const sky = createSky(renderer, (Math.atan2(SUN.z, SUN.x) * 180) / Math.PI);
  sky.bake();
  const dome = new Mesh(new SphereGeometry(400, 64, 32), new MeshBasicNodeMaterial());
  {
    const mat = dome.material as MeshBasicNodeMaterial;
    mat.side = BackSide;
    mat.depthWrite = false;
    const d = normalize(positionLocal);
    mat.colorNode = sky.painted(d, SKYC);
    mat.mrtNode = mrt({ ink: vec4(sky.inked(d, { tone, linePx: uInk2.y, overhead: uInk.y, low: uInk.z, shade: uInk.w, sea: float(0.9) })) });
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    scene.add(dome);
  }

  // ---- the egrets: one cel for all, whose colours are the world's at each pixel
  say("feathering egrets");
  low.on.value = 0;
  const cel = createCel();
  {
    const lum = (c: N) => dot(c, vec3(0.3, 0.6, 0.1));
    Object.assign(cel, { fill: lin("#fbf8ee"), wing: lin("#f2f4f6"), under: lin("#b7cdea"), pale: lin("#dfe6f0"), cap: lin("#fbf8ee"), ink: lin("#3a4c6e"), sheet: float(0) });
    // and as ink would have it, in greys (1 paper): bill left pale, legs black
    cel.twin = { ...cel, fill: vec3(1), wing: vec3(1), under: vec3(tone(float(0.7))), pale: vec3(1), cap: vec3(1), ink: vec3(0), bare: (c: N) => vec3(step(0.3, lum(c))) };
  }
  // the macaws: red, a band of yellow on the wing, blue flight feathers; in ink the red is a dot tone, the yellow
  // paper and the blue black
  const celM = createCel();
  {
    const lum = (c: N) => dot(c, vec3(0.3, 0.6, 0.1));
    const RED = lin("#d3241b"),
      YELLOW = lin("#f3c318"),
      BLUE = lin("#1c4fb8");
    Object.assign(celM, { fill: RED, wing: RED, under: lin("#7d1220"), underWing: float(0.55), pale: lin("#12276a"), cap: RED, ink: lin("#3a1420"), sheet: float(0) });
    celM.dye = (cls: N, plain: N) => mix(mix(plain, YELLOW, step(0.5, cls)), BLUE, step(1.5, cls));
    celM.twin = {
      ...celM,
      fill: vec3(tone(float(0.5))),
      wing: vec3(tone(float(0.5))),
      under: vec3(tone(float(0.25))),
      pale: vec3(0),
      cap: vec3(tone(float(0.5))),
      ink: vec3(0),
      bare: (c: N) => vec3(step(0.3, lum(c))),
      dye: (cls: N, plain: N) => mix(mix(plain, vec3(1), step(0.5, cls)), vec3(0.04), step(1.5, cls)),
    };
  }
  const flock = FLOCK.map((f) => {
    const bird = f.macaw ? createMacaw(celM) : createHeron(cel);
    const place = new Object3D();
    place.add(bird.group);
    scene.add(place);
    return { ...f, bird, place };
  });

  // ---- the girl
  say("a wind in her hair");
  const girl = await createGirl({
    url: "./models/girl.glb",
    at: GIRL.at,
    yaw: GIRL.yaw,
    secs: SECS,
    swell: N_SWELL,
    ripple: N_RIPPLE,
    windTo: [0.8, 0.6],
    wind: num("wind", 2.3),
    shade: (p: N) => shadowBase(p),
    tone: (L: N) => tone(L),
    hazed,
    sunV,
    lin,
    depthScale: DEPTH_SCALE,
    say,
  });
  scene.add(girl.group);

  // ---- the glass. Each shard is where src/meadowglass.ts says it is this frame (a place and a turn)
  const uShardAt = uniformArray(Array.from({ length: glass.count }, () => new Vector4()));
  const uShardTurn = uniformArray(Array.from({ length: glass.count }, () => new Vector4(0, 0, 0, 1)));
  const uCrack = uniform(0); // how far the cracks have run
  const shardAt = Fn(() => {
    const i = attribute("shard", "float").toInt();
    const q = uShardTurn.element(i);
    const v = positionGeometry.sub(attribute("pivot", "vec3"));
    const k = cross(q.xyz, v).mul(2);
    return uShardAt.element(i).xyz.add(v).add(k.mul(q.w)).add(cross(q.xyz, k));
  });
  {
    // the window itself: nothing in the picture, only a mark turned over on the sheet (twice is none) wherever
    // the glass is in front of what was drawn
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.blending = CustomBlending;
    mat.blendEquation = mat.blendEquationAlpha = AddEquation;
    mat.blendSrc = OneMinusDstColorFactor;
    mat.blendDst = OneMinusSrcColorFactor;
    mat.blendSrcAlpha = OneMinusDstAlphaFactor;
    mat.blendDstAlpha = OneMinusSrcAlphaFactor;
    mat.positionNode = shardAt();
    // (glass nearer than the near plane is still glass: the eye goes through it)
    mat.vertexNode = Fn(() => {
      const c = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(shardAt(), 1));
      return vec4(c.x, c.y, max(c.z, c.w.mul(1e-5)), c.w);
    })();
    mat.colorNode = vec3(0);
    mat.opacityNode = float(0);
    mat.mrtNode = mrt({ ink: vec4(0), mask: vec4(0, 0, 0, 1) });
    const pane = new Mesh(glass.geometry, mat);
    pane.frustumCulled = false;
    pane.renderOrder = 10;
    scene.add(pane);
  }
  {
    // its cracks: a line just inside each shard's outline, there once the cracks have run that far
    const vRim = varyingProperty("vec3", "vRim"); // distance to the outline; where on the pane (y, z)
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.positionNode = Fn(() => {
      vRim.assign(vec3(attribute("edge", "float"), positionGeometry.y, positionGeometry.z));
      return shardAt();
    })();
    mat.colorNode = Fn(() => {
      const wide = fwidth(vRim.x).mul(uInk2.y).mul(uPaint.w).mul(0.75);
      const run = length(vec2(vRim.y.sub(glass.impact[0]), vRim.z.sub(glass.impact[1]))).div(glass.far);
      step(vRim.x, wide).mul(step(run, uCrack)).lessThan(0.5).discard();
      return lin("#22324f");
    })();
    mat.mrtNode = mrt({ ink: vec4(0) });
    const rims = new Mesh(glass.geometry, mat);
    rims.frustumCulled = false;
    scene.add(rims);
  }
  console.log(`portal meadow: a pane of ${glass.count} shards`);

  // ---- the picture in both styles, the sheet, and the last pass: which style each pixel shows, and its contours
  const pipe = new RenderPipeline(renderer);
  const drawn = pass(scene, camera);
  {
    // (the sheets are blended as the picture is, or the glass would wipe them where it should only turn a mark over)
    const sheets = mrt({ output, ink: vec4(0), mask: vec4(0) });
    sheets.setBlendMode("ink", new BlendMode(MaterialBlending));
    sheets.setBlendMode("mask", new BlendMode(MaterialBlending));
    drawn.setMRT(sheets);
  }
  const picture = drawn.getTextureNode("output");
  const inkSheet = drawn.getTextureNode("ink");
  const sheet = drawn.getTextureNode("mask");
  const uPx = uniform(new Vector4()); // a pixel in screen units (x, y), the boil's number, the pixel ratio
  pipe.outputNode = Fn(() => {
    const hash = (q: N) => fract(sin(dot(q, vec2(127.1, 311.7))).mul(43758.5453));
    const vn = (q: N) => {
      const i = floor(q);
      const f = fract(q);
      const u = f.mul(f).mul(float(3).sub(f.mul(2)));
      return mix(mix(hash(i), hash(i.add(vec2(1, 0))), u.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), u.x), u.y);
    };
    const px = vec2(uPx.x, uPx.y),
      unit = uPx.w,
      boil = uPx.z;
    // the eye's world, or the other where glass is in front
    const worldIn = (m: N) => abs(uWorld.sub(m.w));
    const world = worldIn(sheet.sample(screenUV));
    // (a thing whose depth was written negative has contours in the inked world only)
    const thing = (m: N) => m.x.mul(mix(float(1), worldIn(m), step(m.z, -1e-6)));
    // a hand does not put a line down twice in the same place: every redraw nudges it (the inked world's more)
    const cell = screenUV.div(px).div(unit).div(26);
    const stray = vec2(vn(cell.add(boil.mul(13.7))), vn(cell.add(boil.mul(7.3)).add(31.4)))
      .sub(0.5)
      .mul(2)
      .mul(uInk2.z)
      .mul(mix(0.35, 1, world))
      .mul(unit)
      .mul(px);
    const at = screenUV.add(stray);
    const here = sheet.sample(at);
    const brush = mix(uPaint.x, uInk2.y, world)
      .mul(unit)
      .mul(mix(0.75, 1.2, vn(cell.mul(0.6).add(boil.mul(3.1)))));
    // an edge pixel is only partly a thing, and what the sheet holds there is thinned: divide by the cover
    const part = (m: N) => m.y.div(max(m.x, 0.001));
    const depth = (m: N) => abs(m.z).div(max(m.x, 0.001)).mul(DEPTH_SCALE);
    let near: N = float(0);
    let front: N = float(0);
    const tap = (a: number, reach: number) => {
      const there = sheet.sample(at.add(vec2(Math.cos(a), Math.sin(a)).mul(brush).mul(reach).mul(px)));
      near = max(near, thing(there));
      // a part that passes in front of another, by a real gap in depth, gets the line too
      const nearer = smoothstep(0.05, 0.1, depth(here).sub(depth(there)));
      front = max(
        front,
        smoothstep(0.04, 0.08, abs(part(there).sub(part(here))))
          .mul(nearer)
          .mul(step(0.5, thing(there))),
      );
    };
    for (let i = 0; i < 8; i++) tap((i / 8) * TAU, 1);
    for (let i = 0; i < 4; i++) tap(((i + 0.5) / 4) * TAU, 0.5);
    const inside = smoothstep(0.35, 0.65, thing(here));
    const contour = max(smoothstep(0.3, 0.6, near).mul(float(1).sub(inside)), front.mul(inside));
    const c = mix(picture.sample(screenUV).rgb, page(inkSheet.sample(screenUV).x), world).toVar();
    c.assign(mix(c, mix(lin("#2c3f63"), BLACK, world), contour.mul(mix(0.85, 1, world))));
    return vec4(c, 1);
  })();

  // ---- the panel
  // (view: for looking at a thing from close, a function of the frame's time giving the eye, what it looks at and its world)
  const state = { frame: 0, hold: -1, pause: false, ready: false, world: 1, ms: 0, view: null as null | ((t: number) => { pos: number[]; look: number[]; world?: number }) };
  const gui = new GUI({ title: "portal: meadow" });
  gui.close();
  for (const k of Object.keys(look) as LookKey[]) if (ranges[k]) gui.add(look, k, ...(ranges[k] as [number, number, number]));
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();
  // ?orbit: the eye by hand (drag, wheel); it changes world when it goes through the opening
  const orbit = query.has("orbit") ? new OrbitControls(camera, canvas) : null;
  if (orbit) {
    camera.position.set(-10, 2.6, -3.5);
    orbit.target.set(0, 2.2, 0);
    orbit.enableDamping = true;
  }
  const last = new Vector3().copy(camera.position);
  const shardP = new Vector3(),
    shardQ = new Quaternion();
  const basis = new Matrix4();
  const UP = new Vector3(0, 1, 0);

  const frame = (t: number) => {
    girl.update(t);
    // the flock
    flock.forEach((f, i) => {
      const u = (((f.at + t * LAPS) % 1) + 1) % 1;
      const p = wayAt(u, f.side, f.lift);
      const e = 0.002;
      const a = wayAt(u - e, f.side, f.lift),
        b = wayAt(u + e, f.side, f.lift);
      const fwd = b.clone().sub(a).normalize();
      // it leans into the turn, more where the way bends more
      const bend = b.clone().sub(p).normalize().sub(p.clone().sub(a).normalize()).length() / e;
      const roll = Math.min(0.5, bend * 0.045);
      const right0 = new Vector3().crossVectors(fwd, UP).normalize();
      const up0 = new Vector3().crossVectors(right0, fwd);
      const right = right0
        .clone()
        .multiplyScalar(Math.cos(roll))
        .addScaledVector(up0, -Math.sin(roll));
      const up = up0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(right0, Math.sin(roll));
      f.place.position.copy(p);
      f.place.quaternion.setFromRotationMatrix(basis.makeBasis(fwd, up, right));
      f.place.scale.setScalar(f.size);
      // it rides the air through the gate and beats its wings the rest of the way
      const away = Math.min(u, 1 - u);
      const flap = f.glides ? smoothJS(0.05, 0.13, away) : 1;
      // (a macaw beats faster, and all the way)
      f.bird.update(t * (f.macaw ? Math.round(BEATS * 1.35) : BEATS) * TAU + f.phase, flap, t * N_SWELL * TAU + f.phase);
      uBirds.array[i].set(p.x, p.y, p.z, Math.atan2(fwd.z, fwd.x));
    });

    if (orbit) {
      orbit.update();
      // through glass since the last frame?
      if (glass.hit(last, camera.position, t) % 2) state.world = 1 - state.world;
      last.copy(camera.position);
    } else {
      const c = camAt(t);
      camera.position.copy(c.pos);
      camera.lookAt(c.look);
      state.world = worldAt(t);
      if (state.view) {
        const v = state.view(t);
        camera.position.fromArray(v.pos);
        camera.lookAt(v.look[0], v.look[1], v.look[2]);
        state.world = v.world ?? 0;
      }
    }
    camera.fov = look.fov;
    camera.aspect = width / tall;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    dome.position.copy(camera.position);
    dome.updateMatrixWorld();
    for (let i = 0; i < glass.count; i++) {
      glass.poseAt(i, t, shardP, shardQ);
      uShardAt.array[i].set(shardP.x, shardP.y, shardP.z, 0);
      uShardTurn.array[i].set(shardQ.x, shardQ.y, shardQ.z, shardQ.w);
    }
    uCrack.value = glass.crackAt(t);
    uRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
    uUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    uGrass.value.set(look.gBase, look.gUp, look.gPatch, look.flecks);
    uWorld.value = state.world;
    uTime.value = t;
    const unit = (tall * pixelRatio) / 800;
    // the hand redraws `boil` times a second
    const k = look.boil > 0 ? Math.floor(t * SECS * look.boil) % Math.round(SECS * look.boil) : 0;
    uInk.value.set(look.dot * unit, look.overhead, look.low, look.cloudShade);
    uInk2.value.set(look.tufts, look.line, look.wobble, k);
    uPaint.value.set(look.outline, look.haze, look.wind, unit);
    uPx.value.set(1 / (width * pixelRatio), 1 / (tall * pixelRatio), k, unit);
    cel.linePx.value = 1.3 * unit;
    cel.boil.value = k;
    pipe.render();
    state.frame++;
  };
  say("drawing");
  frame(0);
  state.ready = true;
  note?.remove();
  console.log(`portal meadow: the eye goes through glass ${FLIPS.length} times${FLIPS.length ? " (" + FLIPS.map((c) => c.toFixed(3)).join(", ") + ")" : ""}${FLIPS.length % 2 ? ": odd, the loop will not close" : ""}`);

  wrap.render = ({ playhead }) => {
    if (state.pause) return;
    frame(state.hold >= 0 ? state.hold : playhead);
    stats.update();
  };
  const time = async (t: number, n = 30) => {
    state.pause = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dev = (renderer.backend as any).device;
    await dev.queue.onSubmittedWorkDone();
    frame(t);
    await dev.queue.onSubmittedWorkDone();
    const t1 = performance.now();
    for (let i = 0; i < n; i++) {
      frame(t);
      await dev.queue.onSubmittedWorkDone();
    }
    state.pause = false;
    return (performance.now() - t1) / n;
  };
  Object.assign(window, { __portal: { look, state, renderer, time, seconds: SECS, camera, orbit, glass, flock, girl, GIRL } });
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    tall = h;
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    sky.target.dispose();
    renderer.dispose();
  };
};

// Chromium with unsafe-webgpu off chokes on three's `v.xy.x` (see day 4)
function flattenSwizzles(renderer: WebGPURenderer) {
  const { device } = renderer.backend as unknown as { device?: GPUDevice };
  if (!device) return;
  const create = device.createShaderModule.bind(device);
  const flat = (_: string, first: string, second: string) => `.${first["xyzw".indexOf(second)]}`;
  device.createShaderModule = (descriptor) => create({ ...descriptor, code: descriptor.code.replace(/\.([xyzw]{2,4})\.([xyzw])\b/g, flat) });
}

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: SECS * 1000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
