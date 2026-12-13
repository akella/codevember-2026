// Portal, pond: a girl runs with a kite over hills of long grass. In every hollow lies a small pond, still as glass,
// that she runs across, each step leaving rings; in the middle of each pond stands an old door, open, and through
// it is the other time of day: from the evening, night; from the night, evening. She steps through and the eye
// follows her through, into the other time, and the door behind them now shows the time they left, its light lying
// on the water. Over the next hill is the next pond.
//
// Both times are the same place drawn twice in every material; which one a pixel shows is found from where the
// thing is seen from: the time the eye is in, turned over once for every door's opening the line from the eye
// to the thing goes through. She is in one time only, and where she is seen in the other she is not drawn. The land repeats every pond, so the loop is exact: two ponds, one
// evening and one night. The water is a mirror (the scene drawn again upside down) bent by rings that are a closed
// form of her footfalls. The eye goes through a door only through its opening, so nothing jumps as it does.
// ?orbit: the eye by hand. ?clean: no panel. ?secs=: the loop's length. ?gait=elated|neutral|quick.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import * as TSL from "three/tsl";
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  Color,
  ClampToEdgeWrapping,
  Data3DTexture,
  DataTexture,
  DoubleSide,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  Matrix4,
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SphereGeometry,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGPURenderer,
  QuadMesh,
  RenderTarget,
  HalfFloatType,
  IcosahedronGeometry,
  CylinderGeometry,
  InstancedMesh,
  Quaternion,
  Vector2,
} from "three/webgpu";
import { gaussianBlur } from "three/examples/jsm/tsl/display/GaussianBlurNode.js";
import { NOISE, noiseVolume } from "./noise.ts";
import { createSky } from "./meadowsky.ts";
import { createRunner } from "./pondgirl.ts";
import { createCel, low } from "./egret/shade.ts";
import { createHeron } from "./egret/heron.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, attribute, float, vec2, vec3, vec4, uniform, uniformArray, texture, positionGeometry, positionWorld, normalWorld, instanceIndex, texture3D, varyingProperty, pass, select, screenUV, cameraPosition, reflector } = T;
const { max, min, abs, dot, normalize, mix, clamp, smoothstep, step, fract, floor, sin, cos, length, sqrt, mod, exp, pow, atan, reflect, sign } = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);
// the painted take (index.html, or ?style=paint on pond.html): a field of yellow flowers among dark bushes and cypresses under a
// slate storm, and the picture laid on in strokes
const PAINT = (globalThis as any).PORTAL_STYLE === "paint" || query.get("style") === "paint";
const TAU = Math.PI * 2;
// framing in windows narrower than the 16:9 the shots were made for (`?fit=0` keeps the plain lens): below
// aspect FIT_FROM the lens opens FIT_OPEN of the way back to 16:9's width, and she is kept within FIT_KEEP of the
// half frame
const WIDE = 16 / 9,
  FIT_FROM = num("fit", 1.6),
  FIT_OPEN = num("open", 0.4),
  FIT_KEEP = num("keep", 0.6);
type V3 = [number, number, number];

// ---- the place (metres). She runs along +x on the line z = 0. The ground repeats every SPAN: a pond round
// x = k·SPAN, a hill's crest half way to the next. A door stands in each pond in the plane x = k·SPAN; its opening
// is |z| < W/2, 0 < y < H. The water's top is y = 0
const SPAN = 40,
  HILL = 3.8,
  DEEP = 0.45,
  POND = 6.4; // the pond's radius
const DOOR = { w: 1.2, h: 2.55, post: 0.15, deep: 0.15, lintel: 0.2, open: 1.85 };
const SECS = num("secs", 30); // the loop: two ponds
const X0 = -SPAN / 2; // where she is as it begins: on a crest
const SPEED = (2 * SPAN) / SECS;
const SUN_AZ = num("sun", 0.3),
  SUN_EL = 0.26; // nearly ahead of her: it shines through each door back along her way
const SUN = new Vector3(Math.cos(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), Math.sin(SUN_AZ) * Math.cos(SUN_EL)).normalize();
// a low moon behind her, for the night: it edges her hair
const MOON = new Vector3(-Math.cos(0.5) * Math.cos(0.42), Math.sin(0.42), -Math.sin(0.5) * Math.cos(0.42)).normalize();
const WIND: V3 = [-1.5, 0, 0.9]; // against her and a little across
const D_SKY = 30; // how far off the sky is, for the wave to reach it
// grass: n × n blades on a jittered grid that goes along with the eye; each blade belongs to its place in the
// world, and the places repeat with the ground
const CELL = 0.08,
  SIDE = 640,
  REACH = (CELL * SIDE) / 2,
  FAR_CELL = 0.4, // (SPAN over a cell must be whole, for the pattern to repeat with the ground)
  FAR_SIDE = Math.round(num("farGrass", 300));
const MOTE_CELL = 1.6,
  MOTE_SIDE = 40,
  MOTES_EACH = 3;
const FEET = 16; // footfalls whose rings are still on the water
// the egrets: a loose V that crosses the evening once a loop, high over the next pond, beating BEATS times a loop
const BIRDS = 7,
  BEATS = Math.round(SECS * 1.6);
const FLOCK = Array.from({ length: BIRDS }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin((i + 1) * 127.1 + n * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const rank = Math.ceil(i / 2),
    side = i === 0 ? 0 : i % 2 ? 1 : -1;
  return { back: rank * 1.9 + (r(1) - 0.5) * 0.8, side: side * rank * 1.5 + (r(2) - 0.5) * 0.5, lift: (r(3) - 0.5) * 0.9, phase: r(4) * TAU, size: 1.15 + r(5) * 0.2 };
});
// where the flock is: s 0..1 over the evening (u .75 .. 1.25), crossing from her right to her left above the
// next pond; x is kept between the doors on either side of the evening, so the birds stay in the evening
const flockAt = (u: number) => {
  const s = (((u - 0.75) % 1) + 1) % 1 / 0.5;
  if (s >= 1) return null;
  const x = 66 + 8 * s - (u < 0.5 ? 2 * SPAN : 0);
  return { s, at: new Vector3(x, 7.5 + 1.8 * Math.sin(Math.PI * s), 46 - 92 * s), fwd: new Vector3(8, 0, -92).normalize() };
};
// far doors on the hills about (?far=1): the other time shows in each, warm in the night, dark in the evening
const FAR = (() => {
  const out: { x: number; z: number; yaw: number }[] = [];
  for (let i = 0; i < 9; i++) {
    const r = (n: number) => {
      const x = Math.sin((i + 3) * 78.233 + n * 12.9898) * 43758.5453;
      return x - Math.floor(x);
    };
    const sideZ = i % 2 ? 1 : -1;
    out.push({ x: r(1) * 2 * SPAN, z: sideZ * (24 + r(2) * 70), yaw: (r(3) - 0.5) * 1.4 });
  }
  return out;
})();

const smoothJS = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// the ground's height: the same thing twice, here and on the card
const heightJS = (x: number, z: number) => {
  const th = (TAU * x) / SPAN;
  const ridge = HILL * Math.pow(0.5 - 0.5 * Math.cos(th), 1.6);
  const zz = z * z,
    az = Math.abs(z);
  const side = (0.0125 * zz) / (1 + zz / 256);
  const far = 7 * smoothJS(30, 90, az) * (0.62 + 0.38 * Math.sin(th + az * 0.07) * Math.sin(az * 0.05 + 1.3));
  const bumps = 0.14 * Math.sin(2 * th + z * 0.45 + 1.0) + 0.09 * Math.sin(3 * th - z * 0.8 + 2.0) + 0.3 * Math.sin(th + z * 0.13 + 4.0) * smoothJS(4, 14, az);
  const land = ridge + side + far + bumps - DEEP;
  // the pond: a round bowl with an uneven rim, let into the land
  const xi = x - SPAN * Math.floor(x / SPAN + 0.5);
  const r = Math.hypot(xi, z);
  const rr = r * (1 + 0.1 * Math.sin(xi * 0.9 + 1.0) * Math.cos(z * 0.8) + 0.07 * Math.sin(z * 1.3 + xi * 0.5 + 2.0));
  const bowl = DEEP * Math.pow(rr / POND, 2.2) - DEEP;
  return bowl + (land - bowl) * smoothJS(4.5, 11, r);
};
const height = Fn(([p]: N[]) => {
  const th = p.x.mul(TAU / SPAN);
  const ridge = pow(float(0.5).sub(cos(th).mul(0.5)), 1.6).mul(HILL);
  const zz = p.y.mul(p.y),
    az = abs(p.y);
  const side = zz.mul(0.0125).div(zz.div(256).add(1));
  const far = smoothstep(30, 90, az)
    .mul(7)
    .mul(
      sin(th.add(az.mul(0.07)))
        .mul(sin(az.mul(0.05).add(1.3)))
        .mul(0.38)
        .add(0.62),
    );
  const bumps = sin(th.mul(2).add(p.y.mul(0.45)).add(1.0))
    .mul(0.14)
    .add(sin(th.mul(3).sub(p.y.mul(0.8)).add(2.0)).mul(0.09))
    .add(
      sin(th.add(p.y.mul(0.13)).add(4.0))
        .mul(0.3)
        .mul(smoothstep(4, 14, az)),
    );
  const land = ridge.add(side).add(far).add(bumps).sub(DEEP);
  const xi = p.x.sub(floor(p.x.div(SPAN).add(0.5)).mul(SPAN));
  const r = length(vec2(xi, p.y));
  const rr = r.mul(
    sin(xi.mul(0.9).add(1.0))
      .mul(cos(p.y.mul(0.8)))
      .mul(0.1)
      .add(sin(p.y.mul(1.3).add(xi.mul(0.5)).add(2.0)).mul(0.07))
      .add(1),
  );
  const bowl = pow(rr.div(POND), 2.2).mul(DEEP).sub(DEEP);
  return mix(bowl, land, smoothstep(4.5, 11, r));
});

const look = {
  fov: 42,
  bloom: 0.55,
  bloomAt: 0.92,
  expose: 1.9, // how bright the evening is seen from the night
  rings: 1,
  ripple: 1,
  mirror: 1,
  streak: 1,
  doorLight: 1,
  air: 1,
  motes: 1,
  seeds: 0.45,
  haze: 1,
  wind: 1,
};
type LookKey = keyof typeof look;
// choices to compare: her hair in the night, and the evening's clouds (?hair=, ?clouds=)
const HAIRS = { moon: 1, soft: 0.35, natural: 0 } as const;
const CLOUDS = { toon: 0, soft: 1, high: 2 } as const;
const pick: { hair: string; clouds: string; far: boolean } = { hair: query.get("hair") ?? "soft", clouds: query.get("clouds") ?? "soft", far: query.get("far") === "1" };
const ranges: Record<LookKey, [number, number, number]> = {
  fov: [20, 80, 1],
  bloom: [0, 2, 0.01],
  bloomAt: [0, 2, 0.01],
  expose: [1, 4, 0.05],
  rings: [0, 3, 0.05],
  ripple: [0, 3, 0.05],
  mirror: [0, 1, 0.01],
  streak: [0, 3, 0.05],
  doorLight: [0, 3, 0.05],
  air: [0, 3, 0.05],
  motes: [0, 3, 0.05],
  seeds: [0, 1, 0.05],
  haze: [0, 2, 0.05],
  wind: [0, 2, 0.01],
};

// ---- the eye's way: at times through the loop, where it is from her (along her way, above its own ground,
// across) and what it looks at from her (along, above her ground, across). Few keys and long moves: it looks at
// her, near enough to see the dress and the hair, and moves round her slowly. At each door it comes in behind her
// and goes through after her, through the middle of the opening. The keys are joined by a cubic and then the
// whole way is smoothed over a second (so nothing turns sharply), and the start-up check says how fast it turns
const KEYS: [number, V3, V3][] = [
  [0.0, [-3.4, 1.7, -2.0], [6, 0.4, 0.4]], // on the crest, behind her: the pond and its door below
  [0.1, [-2.0, 1.25, -3.4], [2.0, 0.95, 0]], // beside her down the hill
  [0.17, [-3.0, 1.2, -1.6], [3.5, 0.95, 0]], // in behind her, onto the water
  [0.215, [-3.0, 1.25, -0.4], [4.0, 0.95, 0]],
  [0.25, [-3.0, 1.3, 0.0], [4.0, 0.95, 0]], // she goes through,
  [0.29, [-2.8, 1.3, 0.0], [4.0, 0.95, 0]], // and the eye after her
  [0.315, [-2.7, 1.35, 0.4], [3.5, 0.95, 0]],
  [0.375, [-1.6, 1.45, 3.9], [0.6, 1.0, 0]], // out to her side, in the night
  [0.455, [2.3, 1.15, 4.1], [-0.2, 1.0, 0]], // ahead of her, looking back: the door alight behind her
  [0.525, [-0.4, 1.6, 4.4], [1.4, 1.0, 0]], // she runs past, up to the crest
  [0.6, [-2.8, 1.6, 2.6], [3.5, 0.85, 0]], // behind her: the next pond, its door alight, below
  [0.67, [-2.8, 0.75, 1.6], [4.0, 1.0, 0]], // low behind her: she runs into the light on the water
  [0.715, [-3.0, 1.25, 0.4], [4.0, 0.95, 0]],
  [0.75, [-3.0, 1.3, 0.0], [4.0, 0.95, 0]], // through,
  [0.79, [-2.8, 1.3, 0.0], [4.0, 0.95, 0]], // and after her
  [0.815, [-2.7, 1.35, -0.4], [3.5, 0.95, 0]],
  [0.86, [-3.4, 0.9, -5.8], [-1.0, 2.6, 0]], // out behind her and low: she and her kite against the sky,
  [0.9, [-2.9, 0.85, -6.2], [-1.3, 2.8, 0]], // held
  [0.95, [-3.4, 1.6, -2.6], [4.0, 0.7, 0]], // and up to the crest behind her
];
const herX = (u: number) => X0 + 2 * SPAN * u;
// the keys joined: (eye along from her, eye height above the ground under it, eye across, look along from her,
// look height above her ground, look across), at a time
const keyed = (u: number) => {
  const n = KEYS.length;
  let i = n - 1;
  while (i > 0 && KEYS[i][0] > u) i--;
  const key = (j: number) => {
    const w = Math.floor(j / n);
    const k = KEYS[j - w * n];
    return { t: k[0] + w, v: [...k[1], ...k[2]] };
  };
  const [k0, k1, k2, k3] = [key(i - 1), key(i), key(i + 1), key(i + 2)];
  const h = k2.t - k1.t,
    f = (u - k1.t) / h;
  const h00 = 2 * f ** 3 - 3 * f ** 2 + 1,
    h10 = f ** 3 - 2 * f ** 2 + f,
    h01 = -2 * f ** 3 + 3 * f ** 2,
    h11 = f ** 3 - f ** 2;
  return k1.v.map((_, e) => {
    const m1 = ((k2.v[e] - k0.v[e]) / (k2.t - k0.t)) * h,
      m2 = ((k3.v[e] - k1.v[e]) / (k3.t - k1.t)) * h;
    return h00 * k1.v[e] + h10 * m1 + h01 * k2.v[e] + h11 * m2;
  });
};
// sampled finely in the world (heights over the ground made absolute first, so the ground's bumps are smoothed too)
// and smoothed round the loop
const WAY = (() => {
  const N = 3600,
    sigma = num("calm", 0.7) / SECS; // seconds of smoothing
  const raw = Array.from({ length: N }, (_, i) => {
    const u = i / N,
      x = herX(u);
    const k = keyed(u);
    const ey = Math.max(heightJS(x + k[0], k[2]), 0) + Math.max(0.3, k[1]);
    const ly = Math.max(heightJS(x, 0), 0) + k[4];
    return [k[0], ey, k[2], k[3], ly, k[5]];
  });
  const r = Math.ceil(3 * sigma * N);
  const wts = Array.from({ length: 2 * r + 1 }, (_, j) => Math.exp(-0.5 * ((j - r) / (sigma * N)) ** 2));
  const sum = wts.reduce((a, b) => a + b, 0);
  return raw.map((_, i) =>
    raw[0].map((__, e) => {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += raw[(((i + j) % N) + N) % N][e] * wts[j + r];
      return acc / sum;
    }),
  );
})();
const camAt = (t: number) => {
  const u = ((t % 1) + 1) % 1;
  const N = WAY.length,
    q = u * N,
    i = Math.floor(q),
    f = q - i;
  const a = WAY[i % N],
    b = WAY[(i + 1) % N];
  const v = a.map((av, e) => av + (b[e] - av) * f);
  const x = herX(t);
  // (a hand holds it, slowly)
  const w = TAU * t;
  const pos = new Vector3(x + v[0] + 0.03 * Math.sin(w * 3 + 1), v[1] + 0.02 * Math.sin(w * 4), v[2] + 0.03 * Math.sin(w * 2 + 2));
  pos.y = Math.max(pos.y, Math.max(heightJS(pos.x, pos.z), 0) + 0.25);
  const target = new Vector3(x + v[3], v[4], v[5]);
  return { pos, look: target };
};
// how it moves: the fastest turn of the view, the fastest the eye goes past her, the most it looks down
{
  const dt = 1 / 30,
    steps = SECS * 30;
  let turn = 0,
    slide = 0,
    down = 0,
    turnAt = 0,
    downAt = 0;
  for (let i = 0; i < steps; i++) {
    const a = camAt(i / steps),
      b = camAt((i + 1) / steps);
    const da = a.look.clone().sub(a.pos).normalize(),
      db = b.look.clone().sub(b.pos).normalize();
    const w = (Math.acos(Math.min(1, da.dot(db))) * 180) / Math.PI / dt;
    if (w > turn) [turn, turnAt] = [w, i / steps];
    const ra = a.pos.x - herX(i / steps),
      rb = b.pos.x - herX((i + 1) / steps);
    slide = Math.max(slide, Math.hypot(rb - ra, b.pos.z - a.pos.z) / dt);
    const pitch = (Math.asin(da.y) * 180) / Math.PI;
    if (pitch < down) [down, downAt] = [pitch, i / steps];
  }
  console.log(`portal pond: the eye turns at most ${turn.toFixed(0)}°/s (at ${turnAt.toFixed(3)}), moves round her at most ${slide.toFixed(1)} m/s, looks down at most ${(-down).toFixed(0)}° (at ${downAt.toFixed(3)})`);
}
// (it may go from one side of a door to the other only through the middle of its opening: found once, by walking
// its way)
{
  const STEPS = 6000;
  let a = camAt(0).pos,
    low = 9;
  const ways: string[] = [];
  for (let i = 1; i <= STEPS; i++) {
    const b = camAt(i / STEPS).pos;
    for (let k = -1; k <= 3; k++) {
      const dx = k * SPAN;
      if ((a.x - dx) * (b.x - dx) < 0) {
        const s = (dx - a.x) / (b.x - a.x);
        const z = a.z + (b.z - a.z) * s,
          y = a.y + (b.y - a.y) * s;
        const ok = Math.abs(z) < DOOR.w / 2 - 0.25 && y > 0.35 && y < DOOR.h - 0.35;
        ways.push(`${(i / STEPS).toFixed(3)} at z ${z.toFixed(2)} y ${y.toFixed(2)}${ok ? "" : " (NOT through the middle)"}`);
      }
    }
    low = Math.min(low, b.y - Math.max(heightJS(b.x, b.z), 0));
    a = b;
  }
  console.log(`portal pond: the eye goes through doors at ${ways.join(", ")}; never lower than ${low.toFixed(2)} m over the ground`);
}
// the time of day on this side of the doors, from where along the way (evening before the first door)
const worldOfX = (x: number) => 1 - (((Math.floor(x / SPAN) % 2) + 2) % 2);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height: tall, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  // (index.html's loader: how far the start has got, as the light in its word; words only if it cannot start.
  // pond.html has a plain line of text instead)
  const note = document.getElementById("note"),
    loader = document.getElementById("loader");
  const STAGES: Record<string, number> = { "painting clouds": 0.15, "feathering egrets": 0.35, "a wind in her hair": 0.55, drawing: 0.85 };
  const say = (text: string) => {
    if (note) note.textContent = text;
    if (loader && STAGES[text] !== undefined) loader.style.setProperty("--p", `${Math.round(12 + 88 * STAGES[text])}%`);
  };
  if (!navigator.gpu) {
    say("this needs WebGPU: Chrome, Edge or Safari 26");
    if (loader) (loader.classList.add("stuck"), (loader.querySelector(".not")!.textContent = "this needs WebGPU: Chrome, Edge or Safari 26"));
    return;
  }
  // (?gpu: the card times its own passes, for tools/budget.mjs)
  const renderer = new WebGPURenderer({ canvas, antialias: true, trackTimestamp: query.has("gpu") });
  // (no more than PIXELS drawn, 6.5 million: on a 6K screen the ratio comes down a little and the browser
  // scales it up; ?pixels= sets the budget, in millions)
  const PIXELS = num("pixels", 6.5) * 1e6;
  const ratioFor = (w: number, h: number) => Math.max(0.5, Math.min(pixelRatio, Math.sqrt(PIXELS / (w * h))));
  renderer.setPixelRatio(ratioFor(width, tall));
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
  // the noise over the ground: p in metres, one repeat every `size` metres (a whole fraction of SPAN)
  const over = (p: N, size: number, slice: number) => texture3D(noiseTex, vec3(p.x.div(size), p.y.div(size), slice)).level(0);

  const uTime = uniform(0); // the loop, 0..1
  const uBase = uniform(0); // the time of day the eye is in (0 evening, 1 night)
  const uDoors = uniform(new Vector4()); // the four doors nearest the eye (x)
  const uExpo = uniform(new Vector4(1, 1, 0, 0)); // how bright the evening and the night are to this eye; the eye's own time
  const uEye = uniform(new Vector3()); // the eye (not the mirror's)
  const uRight = uniform(new Vector3(1, 0, 0)),
    uUp = uniform(new Vector3(0, 1, 0));
  const uHer = uniform(new Vector4()); // where she is: x, her ground, z; -
  const uLook = uniform(new Vector4(1, 1, 1, 1)); // door light, air, motes, haze
  const uWater = uniform(new Vector4(1, 1, 1, 1)); // rings, ripple, mirror, streak
  const uWind = uniform(1);
  const uSeeds = uniform(0.45);
  const uHair = uniform(1),
    uCloud = uniform(0);
  const uFeet = uniformArray(Array.from({ length: FEET }, () => new Vector4(0, 0, 99, 0))); // x, z, age (s), strength
  const sunV = vec3(SUN.x, SUN.y, SUN.z),
    moonV = vec3(MOON.x, MOON.y, MOON.z);
  const lin = (hex: string) => {
    const c = new Color(hex);
    return vec3(c.r, c.g, c.b);
  };
  // a colour of the pond, or of the painted take
  const pc = (pond: string, paint: string) => lin(PAINT ? paint : pond);
  const hash22 = Fn(([p]: N[]) => {
    const a = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar();
    a.addAssign(dot(a, vec3(a.y, a.z, a.x).add(33.33)));
    return fract(vec2(a.x.add(a.y), a.x.add(a.z)).mul(vec2(a.z, a.y)));
  });

  // ---- which time of day a point shows (0 evening .. 1 night)
  const timeAt = Fn(([p]: N[]) => {
    const w = uBase.toVar();
    // seen through a door's opening: the other
    const e = cameraPosition;
    for (let i = 0; i < 4; i++) {
      const dx = uDoors.element(i);
      const a = e.x.sub(dx),
        b = p.x.sub(dx);
      const t = a.div(a.sub(b));
      const q = mix(e, p, t);
      const hit = step(a.mul(b), 0)
        .mul(step(abs(q.z), DOOR.w / 2))
        .mul(step(abs(q.y), DOOR.h));
      w.assign(abs(w.sub(hit)));
    }
    return w;
  });

  // ---- the light of a door in the night: the evening behind it shines out of both its faces
  const WARM = lin("#ffb060");
  const doorTo = (p: N, i: number) => vec3(uDoors.element(i), DOOR.h * 0.45, 0).sub(p);
  // (she stands in it: a post where she is)
  const herShade = (p: N, L: N) => {
    const a = vec2(p.x, p.z),
      b = vec2(L.x, L.z);
    const ab = b.sub(a);
    const t = clamp(dot(vec2(uHer.x, uHer.z).sub(a), ab).div(max(dot(ab, ab), 1e-4)), 0, 1);
    const off = length(a.add(ab.mul(t)).sub(vec2(uHer.x, uHer.z)));
    const y = mix(p.y, L.y, t).sub(uHer.y);
    return float(1)
      .sub(smoothstep(0.1, 0.26, off))
      .mul(step(0.02, t))
      .mul(step(t, 0.98))
      .mul(step(-0.05, y))
      .mul(step(y, 1.42));
  };
  const doorLight = Fn(([p, n]: N[]) => {
    const sum = float(0).toVar();
    for (let i = 1; i < 3; i++) {
      const to = doorTo(p, i);
      const d = length(to);
      const dir = to.div(d);
      const beam = pow(abs(dir.x), 1.4).mul(0.92).add(0.08);
      const facing = smoothstep(-0.25, 0.35, dot(n, dir));
      const fall = float(1).div(d.mul(d).div(6).add(1));
      sum.addAssign(beam.mul(facing).mul(fall).mul(float(1).sub(herShade(p, vec3(uDoors.element(i), DOOR.h * 0.45, 0)).mul(0.85))));
    }
    return sum.mul(uLook.x);
  });
  // and in the air between the eye and a point: the glow of a light in thin mist has a closed form along a line
  const doorAir = Fn(([p]: N[]) => {
    const o = cameraPosition;
    const ray = p.sub(o);
    const far = length(ray);
    const dir = ray.div(far);
    const sum = float(0).toVar();
    for (let i = 1; i < 3; i++) {
      const L = vec3(uDoors.element(i), DOOR.h * 0.45, 0);
      const b = dot(L.sub(o), dir);
      const h = sqrt(max(dot(L.sub(o), L.sub(o)).sub(b.mul(b)), 0.12));
      const glow = atan(far.sub(b).div(h))
        .add(atan(b.div(h)))
        .div(h);
      const q = o.add(dir.mul(clamp(b, 0, far)));
      const beam = abs(q.x.sub(L.x)).div(length(q.sub(L)).add(0.35));
      // (the glow is in the night: only where the line of sight is in the night there; and not in the eye's face
      // as it goes through)
      const near = smoothstep(0.4, 2.2, length(L.sub(o)));
      sum.addAssign(glow.mul(beam.mul(beam).mul(0.8).add(0.2)).mul(timeAt(q.add(vec3(sign(o.x.sub(L.x)).mul(0.3), 0, 0)))).mul(near));
    }
    return sum.mul(0.055).mul(uLook.y);
  });

  // ---- the two skies, in a direction
  say("painting clouds");
  const sky = createSky(renderer, (Math.atan2(SUN.z, SUN.x) * 180) / Math.PI);
  sky.bake();
  const hash3 = (c: N, k: number) => fract(sin(dot(c, vec3(127.1 + k * 31.7, 311.7 + k * 17.3, 74.7 + k * 53.1))).mul(43758.5453));
  // procedural noise for the clouds (no pictures): value noise, its sum over octaves, and the distance to the
  // nearest of a scatter of points (cells)
  const h21 = (p: N) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
  const vnoise2 = (p: N) => {
    const i = floor(p),
      f = fract(p);
    const u = f.mul(f).mul(float(3).sub(f.mul(2)));
    return mix(mix(h21(i), h21(i.add(vec2(1, 0))), u.x), mix(h21(i.add(vec2(0, 1))), h21(i.add(vec2(1, 1))), u.x), u.y);
  };
  const fbm2 = (p: N, octaves: number) => {
    let sum: N = float(0),
      amp = 0.5,
      q: N = p;
    for (let i = 0; i < octaves; i++) {
      sum = sum.add(vnoise2(q).mul(amp));
      q = vec2(q.x.mul(1.6).sub(q.y.mul(1.2)), q.x.mul(1.2).add(q.y.mul(1.6))).add(vec2(5.2, 1.3));
      amp *= 0.5;
    }
    return sum.div(1 - Math.pow(0.5, octaves));
  };
  const cells2 = (p: N) => {
    const i = floor(p),
      f = fract(p);
    let d: N = float(4);
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++) {
        const c = i.add(vec2(x, y));
        const o = vec2(h21(c), h21(c.add(vec2(17.3, 9.1))));
        d = min(d, length(vec2(x, y).add(o).sub(f)));
      }
    return d;
  };
  const skies = (d: N) => {
    const s = sky.read(d);
    const up = max(s.up, 0);
    const flat = normalize(vec2(d.x, d.z).add(vec2(1e-5, 0)));
    const toSun = dot(flat, normalize(vec2(SUN.x, SUN.z))).mul(0.5).add(0.5);
    // the evening: gold round the sun, rose away from it, blue overhead
    const low = mix(pc("#e7a2a6", "#a3b3d6"), pc("#ffd088", "#f8e4ba"), pow(toSun, 1.6));
    const mid = mix(pc("#c98bb0", "#6075ae"), pc("#ff9d5c", "#b9b8c0"), pow(toSun, 1.3));
    const high = mix(pc("#3f58a8", "#3a5195"), pc("#6c7fc2", "#4d66a6"), toSun);
    const air = mix(mix(low, mid, smoothstep(0.0, 0.16, up)), high, smoothstep(0.1, 0.62, up)).toVar();
    const sunAng = dot(d, sunV);
    air.addAssign(pc("#ffcf8a", "#ffe2b0").mul(pow(max(sunAng, 0), 24).mul(0.55)));
    air.assign(mix(air, vec3(2.6, 2.2, 1.5), smoothstep(0.9994, 0.9997, sunAng)));
    // the clouds, three ways. toon: the panorama's cumulus cut into three flat tones. soft: the same cumulus
    // shaded smoothly, their edges thinning, a gold lining where the sun is behind them. high: a sheet of small
    // high cloud in rows over the whole sky, lit from below by the low sun, and the far bank kept soft
    const isToon = float(1).sub(min(uCloud, 1)),
      isSoft = float(1).sub(abs(uCloud.sub(1))).max(0),
      isHigh = max(uCloud.sub(1), 0);
    const toward = pow(max(sunAng, 0), 3);
    // (for the soft clouds: where on the panorama, in degrees, to wear their edges and mottle their light)
    const azEl = vec2(atan(d.z, d.x).mul(57.2958), s.el);
    const wear = fbm2(azEl.mul(0.22), 4).sub(0.5),
      mottle = fbm2(azEl.mul(0.6).add(vec2(31, 7)), 3).sub(0.5);
    const cloud = (f: N, light: N, depth: number) => {
      const lit = mix(pc("#ffd9b0", "#aab8d8"), pc("#fff3cf", "#fff0d0"), toSun);
      const toon = mix(lin("#8b6c9f"), lin("#e9967a"), smoothstep(0.24, 0.26, light)).toVar();
      toon.assign(mix(toon, lit, smoothstep(0.4, 0.42, light)));
      const fe = f.add(wear.mul(2.6));
      const L = smoothstep(0.02, 0.7, light.add(mottle.mul(0.22)));
      const soft = mix(mix(pc("#6e5a96", "#2a3a6c"), pc("#d98a8c", "#4b62a0"), smoothstep(0.0, 0.5, L)), lit, smoothstep(0.42, 1.0, L)).toVar();
      // (thin edges glow: gold toward the sun, rose away from it)
      const thin = float(1).sub(smoothstep(0.0, 1.8, fe));
      soft.addAssign(mix(pc("#e88a8a", "#7083b8"), pc("#ffc270", "#ffe0a6"), toward.min(1)).mul(thin).mul(toward.mul(1.2).add(0.25)));
      const tone = mix(toon, soft, isToon.oneMinus()).toVar();
      tone.assign(mix(tone, low, depth));
      const edge = mix(smoothstep(0.0, 0.08, f), smoothstep(-0.1, 1.6, fe), isToon.oneMinus());
      return { tone, alpha: edge.mul(s.band) };
    };
    const a = cloud(s.far, s.farLight, 0.45);
    const b = cloud(s.near, s.nearLight, 0.0);
    // the high sheet: the sky's directions laid on a plane far overhead; its noise repeats once a loop, so its
    // drift is exact
    const sheet = (() => {
      const lift = max(d.y, 0.04);
      const q = vec2(d.x, d.z).div(lift);
      // (far toward the horizon the cells are finer than a pixel: there it is only their average)
      const far = smoothstep(5, 14, float(1).div(lift));
      const cover = smoothstep(0.3, 0.62, fbm2(q.mul(0.3).add(vec2(3, 11)), 4));
      const warp = vec2(fbm2(q.mul(1.6), 3), fbm2(q.mul(1.6).add(vec2(8, 2)), 3)).sub(0.5).mul(0.3);
      // cloudlets in loose rows across the wind: cells squeezed along it
      const w = q.add(warp).mul(vec2(2.6, 4.2));
      const lump = float(1).sub(cells2(w));
      const grain = fbm2(q.mul(7), 2);
      const v = lump.mul(0.75).add(grain.mul(0.25));
      const thr = float(0.78).sub(cover.mul(0.42));
      const dens = mix(smoothstep(thr, thr.add(0.14), v), cover.mul(0.45), far).mul(cover);
      const fade = smoothstep(0.03, 0.2, d.y);
      // lit from below by the low sun: gold toward it, rose, then lilac away; each cloudlet brighter at its rim
      const rim = smoothstep(0.75, 0.45, v).mul(0.25);
      const tone = mix(mix(lin("#a275a6"), lin("#f0937e"), pow(toSun, 1.2)), lin("#ffd38e"), toward.mul(1.3).min(1)).mul(float(0.88).add(rim));
      return { tone, alpha: dens.mul(fade).mul(0.95) };
    })();
    const withBank = mix(mix(air, a.tone, a.alpha), b.tone, b.alpha.mul(isHigh.oneMinus()));
    const evening = mix(withBank, sheet.tone, sheet.alpha.mul(isHigh)).toVar();
    if (PAINT) {
      // the painted take's storm: heavy masses of cloud overhead, laid on a plane like the high sheet; darker in
      // the middle, pale where they thin, warm on the sun's side; the low bank still in front of them
      const lift = max(d.y, 0.03);
      const q = vec2(d.x, d.z).div(lift);
      const far = smoothstep(4, 12, float(1).div(lift));
      const n = fbm2(q.mul(0.16).add(vec2(7, 3)), 5);
      const n2 = fbm2(q.mul(0.55).add(vec2(2, 9)), 3);
      const body = n.add(n2.sub(0.5).mul(0.3));
      const dens = mix(smoothstep(0.48, 0.63, body), float(0.4), far);
      const thin = smoothstep(0.62, 0.47, body);
      const tone = mix(lin("#22305e"), lin("#4a5f9a"), smoothstep(0.35, 0.72, n2)).toVar();
      tone.assign(mix(tone, mix(lin("#8b9cc8"), lin("#f0e2c2"), toward.mul(1.4).min(1)), thin.mul(0.7)));
      const alpha = dens.mul(smoothstep(0.03, 0.18, d.y)).mul(0.92).mul(float(1).sub(b.alpha.mul(0.9)));
      evening.assign(mix(evening, tone, alpha));
    }
    // the night: a lighter sea-blue along the horizon, stars, the milky way; the same clouds, dark, their rims pale
    const dusk = mix(mix(lin("#2a6a94"), lin("#143a80"), smoothstep(0.0, 0.2, up)), lin("#070c33"), smoothstep(0.12, 0.7, up)).toVar();
    const cell = d.mul(150);
    const id = floor(cell);
    const at = vec3(hash3(id, 0), hash3(id, 1), hash3(id, 2));
    const big = hash3(id, 3);
    const off = length(fract(cell).sub(at.mul(0.6).add(0.2)));
    const twinkle = sin(uTime.mul(TAU).mul(floor(big.mul(9)).add(6)).add(big.mul(40)))
      .mul(0.3)
      .add(0.7);
    const star = smoothstep(big.mul(big).mul(0.16).add(0.03), 0.0, off).mul(step(0.55, hash3(id, 4))).mul(twinkle);
    const band = d.x.mul(0.42).add(d.y.mul(0.55)).sub(d.z.mul(0.72));
    const dust = texture3D(noiseTex, d.mul(1.4)).level(0);
    const way = exp(band.mul(band).mul(-14)).mul(dust.r.mul(1.2).add(0.15));
    dusk.addAssign(lin("#5d6fd0").mul(way.mul(0.5)));
    dusk.addAssign(lin("#d58fb8").mul(way.mul(smoothstep(0.55, 0.8, dust.g)).mul(0.25)));
    dusk.addAssign(
      vec3(1.0, 0.96, 0.9)
        .mul(star)
        .mul(big.mul(2.4).add(0.5))
        .mul(way.mul(1.5).add(1)),
    );
    const ncloud = (f: N, light: N, depth: number) => {
      const tone = mix(lin("#0a1a44"), lin("#17336e"), smoothstep(0.24, 0.26, light)).toVar();
      tone.assign(mix(tone, lin("#3d62a6"), smoothstep(0.4, 0.42, light)));
      tone.assign(mix(tone, lin("#1d4f84"), depth));
      return { tone, alpha: smoothstep(0.0, 0.08, f).mul(s.band) };
    };
    // the moon, a little warm, with a ring of haze
    const moonAng = dot(d, moonV);
    dusk.addAssign(lin("#8fa8e6").mul(pow(max(moonAng, 0), 60).mul(0.35)));
    dusk.assign(mix(dusk, vec3(1.5, 1.45, 1.3), smoothstep(0.99955, 0.9997, moonAng)));
    const na = ncloud(s.far, s.farLight, 0.5);
    const nb = ncloud(s.near, s.nearLight, 0.0);
    const nsheet = mix(lin("#14275a"), lin("#3a5590"), pow(max(moonAng, 0), 2).mul(0.7).add(0.15));
    const night = mix(mix(mix(dusk, na.tone, na.alpha), nb.tone, nb.alpha.mul(isHigh.oneMinus())), nsheet, sheet.alpha.mul(isHigh).mul(0.8));
    return { evening, night };
  };
  // far things sink into the air
  const hazeE = (c: N, p: N) => {
    const toSun = dot(normalize(p.sub(cameraPosition)), sunV).mul(0.5).add(0.5);
    return mix(c, mix(pc("#d79aa0", "#6f82ae"), pc("#ffc98a", "#e9d6ae"), toSun.mul(toSun)), smoothstep(14, 230, length(p.sub(cameraPosition))).mul(0.8).mul(uLook.w));
  };
  const hazeN = (c: N, p: N) => mix(c, lin("#1c4f86"), smoothstep(10, 210, length(p.sub(cameraPosition))).mul(0.85).mul(uLook.w));
  // the picture's colour from a thing's colour in the evening and in the night
  // (the night's colour is worked out only where the night shows: the glow of the doors in the air and the
  // sun's shaft are dear, and most of a frame in the evening has no night in it)
  const finish = (evening: N, night: N, p: N, o: { haze?: boolean; at?: N } = {}) =>
    Fn(() => {
      const w = timeAt(o.at ?? p).toVar();
      const e = o.haze === false ? evening : hazeE(evening, p);
      const c = e.mul(uExpo.x).toVar();
      T.If(w.greaterThan(0), () => {
        const n = (o.haze === false ? night : hazeN(night, p)).add(WARM.mul(doorAir(p))).add(SUNLIT.mul(shaft(p)));
        c.assign(mix(c, n.mul(uExpo.y), w));
      });
      return c;
    })();

  // ---- the evening sun on a thing: is it hidden by a hill? (the ground walked towards the sun)
  const sunShade = Fn(([p]: N[]) => {
    const s = float(0).toVar();
    const flat = normalize(vec2(SUN.x, SUN.z));
    const rise = SUN.y / Math.hypot(SUN.x, SUN.z);
    for (const d of [1.2, 2.8, 5, 8, 12, 17, 24, 33]) {
      const q = vec2(p.x, p.z).add(flat.mul(d));
      s.assign(max(s, smoothstep(0.0, 0.25 + d * 0.02, max(height(q), 0).sub(p.y.add(rise * d)))));
    }
    return s;
  });
  // her own shadow in the sun: a post, and a wider band for the skirt
  const herSunShade = (o: N) => {
    const run = Math.hypot(SUN.x, SUN.z);
    const flat = vec2(SUN.x / run, SUN.z / run);
    const rel = vec2(uHer.x, uHer.z).sub(vec2(o.x, o.z));
    const along = dot(rel, flat),
      off = abs(rel.x.mul(flat.y).sub(rel.y.mul(flat.x)));
    const high = o.y.add(along.mul(SUN.y / run)).sub(uHer.y);
    const post = float(1).sub(smoothstep(0.09, 0.17, off)).mul(step(high, 1.42));
    const skirt = float(1).sub(smoothstep(0.2, 0.28, off)).mul(step(0.42, high)).mul(step(high, 0.9));
    return max(post, skirt).mul(step(0, along)).mul(step(-0.05, high));
  };

  // ---- the evening sun through a door into the night. A point is in it if the way from it to the sun goes
  // through the opening: along that way s metres to the door's plane, and where it meets the plane
  const SUNLIT = vec3(1.0, 0.7, 0.36);
  const beamAt = (q: N, dx: N) => {
    const along = dx.sub(q.x).div(SUN.x);
    return vec3(along, q.z.add(along.mul(SUN.z)), q.y.add(along.mul(SUN.y)));
  };
  const doorSun = Fn(([p]: N[]) => {
    const sum = float(0).toVar();
    for (let i = 1; i < 3; i++) {
      const dx = uDoors.element(i);
      const b = beamAt(p, dx);
      const soft = b.x.mul(0.014).add(0.02); // the sun is not a point: the edge softens with distance
      const inZ = float(1).sub(smoothstep(soft.negate(), soft, abs(b.y).sub(DOOR.w / 2)));
      const inY = smoothstep(soft.negate(), soft, b.z).mul(float(1).sub(smoothstep(soft.negate(), soft, b.z.sub(DOOR.h))));
      // she stands in it
      const hers = herSunShade(p).mul(step(uHer.x, dx.add(0.4)));
      sum.addAssign(step(0, b.x).mul(inZ).mul(inY).mul(exp(b.x.div(-16))).mul(float(1).sub(hers)));
    }
    return sum.mul(uLook.x);
  });
  // and in the air: (s, z, y at the door) are linear in place, so the beam is a box in them and the lit part of a
  // line of sight is found exactly
  const shaft = Fn(([p]: N[]) => {
    const o = cameraPosition;
    const ray = p.sub(o);
    const sum = float(0).toVar();
    const safe = (x: N) => sign(x).add(step(abs(x), 0).mul(1)).mul(max(abs(x), 1e-5));
    for (let i = 1; i < 3; i++) {
      const dx = uDoors.element(i);
      const a = beamAt(o, dx),
        b = beamAt(p, dx);
      const lo = vec4(0, -DOOR.w / 2, 0, 0.02),
        hi = vec4(30, DOOR.w / 2, DOOR.h, 1e4);
      const from = vec4(a, o.y),
        step4 = vec4(b.sub(a), ray.y);
      const inv = vec4(1).div(vec4(safe(step4.x), safe(step4.y), safe(step4.z), safe(step4.w)));
      const t1 = lo.sub(from).mul(inv),
        t2 = hi.sub(from).mul(inv);
      const near = min(t1, t2),
        far = max(t1, t2);
      const t0 = max(max(max(near.x, near.y), max(near.z, near.w)), 0),
        tEnd = min(min(min(far.x, far.y), min(far.z, far.w)), 1);
      const lit = max(tEnd.sub(t0), 0).mul(length(ray));
      const mid = mix(a, b, t0.add(tEnd).mul(0.5));
      // (rays in it: the same along the beam, different across)
      const rays = texture3D(noiseTex, vec3(mid.y.mul(0.9), mid.z.mul(0.9), mid.x.mul(0.03).add(uTime.mul(2)))).level(0);
      // (and no hard edge above or below, seen from the side)
      const across = smoothstep(0.0, 0.7, mid.z).mul(smoothstep(DOOR.h, DOOR.h - 0.7, mid.z));
      // (the beam is in the night: counted only if the line of sight is in the night where it crosses it)
      const there = timeAt(o.add(ray.mul(t0.add(tEnd).mul(0.5))));
      sum.addAssign(lit.mul(exp(max(mid.x, 0).div(-9))).mul(rays.r.mul(1.5).add(rays.a.mul(0.7)).mul(0.9).add(0.1)).mul(across.mul(0.85).add(0.15)).mul(there));
    }
    // (dust shines most when one looks up the beam)
    const toSun = max(dot(normalize(ray), sunV), 0);
    return sum.mul(0.2).mul(pow(toSun, 3).mul(1.6).add(0.16)).mul(uLook.y);
  });

  // ---- colours
  // the grass by a value 0..1, cut hard like gouache: in the low sun, and under the stars
  const GE = PAINT
    ? [lin("#141e0e"), lin("#2a3d17"), lin("#4c661d"), lin("#82992a"), lin("#bcc23e")]
    : [lin("#1f3b2c"), lin("#3a5a2a"), lin("#6f8a2c"), lin("#c2a93a"), lin("#ffd978")];
  const GN = [lin("#061a3a"), lin("#0c2d55"), lin("#12466a"), lin("#1f6a80"), lin("#5aa9a6")];
  const five = (C: N[], w: N) => {
    let c: N = mix(C[0], C[1], smoothstep(0.2, 0.24, w));
    c = mix(c, C[2], smoothstep(0.42, 0.46, w));
    c = mix(c, C[3], smoothstep(0.64, 0.68, w));
    return mix(c, C[4], smoothstep(0.86, 0.9, w));
  };
  // the wind over the hill at a blade's root
  const N_SWELL = Math.max(1, Math.round(SECS / 2 / 6.4)) * 2,
    N_RIPPLE = Math.max(1, Math.round(SECS / 2 / 2.5)) * 2,
    N_SHIVER = Math.max(1, Math.round(SECS / 2 / 0.75)) * 2;
  const windAt = (base: N, big: N, small: N, own: N) => {
    const t = uTime.mul(TAU);
    const swell = sin(dot(base, vec2((TAU / SPAN) * 3, 0.33)).add(t.mul(N_SWELL)).add(big.a.mul(4)));
    const ripple = sin(dot(base, vec2((TAU / SPAN) * 9, -1.1)).add(t.mul(N_RIPPLE)).add(small.r.mul(5)));
    const gust = swell.mul(0.35).add(ripple.mul(0.15)).add(0.5);
    const shiver = sin(t.mul(N_SHIVER).add(own.mul(40))).mul(0.05);
    return { gust, lean: gust.mul(0.55).add(0.16).add(shiver).mul(uWind) };
  };
  // the worn way she runs: 1 on it
  const wayMask = (p: N) => {
    const n = over(p, 8, 0.43);
    const off = abs(p.y.add(n.a.sub(0.5).mul(0.9)));
    return float(1).sub(smoothstep(0.22, 0.6, off.add(n.r.sub(0.5).mul(0.4))));
  };

  const scene = new Scene();
  const camera = new PerspectiveCamera(look.fov, width / tall, 0.05, 1200);

  // ---- the ground
  {
    const geo = new PlaneGeometry(440, 360, 440, 300);
    geo.rotateX(-Math.PI / 2);
    geo.translate(20, 0, 0);
    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = Fn(() => {
      const p = positionGeometry;
      return vec3(p.x, height(vec2(p.x, p.z)), p.z);
    })();
    mat.colorNode = Fn(() => {
      const p = vec2(positionWorld.x, positionWorld.z);
      const big = over(p, 8, 0.37),
        small = over(p, 2.5, 0.71),
        patch = over(p, 40, 0.11);
      const e = 0.5;
      const hx = height(p.add(vec2(e, 0))).sub(height(p.sub(vec2(e, 0)))),
        hz = height(p.add(vec2(0, e))).sub(height(p.sub(vec2(0, e))));
      const n = normalize(vec3(hx.negate(), 2 * e, hz.negate()));
      const at = vec3(p.x, positionWorld.y.add(0.1), p.y);
      const shade = max(sunShade(at), herSunShade(at));
      const facing = smoothstep(-0.05, 0.3, dot(n, sunV));
      const way = wayMask(p).mul(smoothstep(-0.05, 0.25, positionWorld.y));
      const far = smoothstep(REACH * 0.7, REACH * 0.98, length(p.sub(vec2(uEye.x, uEye.z))));
      const wet = smoothstep(0.22, -0.02, positionWorld.y);
      const v = mix(float(0.16), float(0.44), far).add(big.r.sub(0.5).mul(0.4)).add(patch.r.sub(0.5).mul(0.7)).sub(wet.mul(0.18));
      const ragged = small.r.sub(0.5).mul(0.12);
      const eg = five(GE, v.add(facing.mul(0.34)).sub(shade.mul(0.34)).add(ragged));
      const ed = mix(lin("#6b4a36"), lin("#c08a4c"), facing.mul(float(1).sub(shade)).mul(smoothstep(0.42, 0.5, small.r)));
      const dl = doorLight(at, n).mul(0.5);
      const ng = mix(mix(five(GN, v.mul(0.9).add(n.y.sub(0.9).mul(1.5)).add(ragged)), five(GE, v.sub(0.1)).mul(vec3(0.3, 0.38, 0.5)), smoothstep(0.05, 0.08, dl)), five(GE, v.add(0.2)).mul(vec3(1.05, 0.9, 0.66)), smoothstep(0.17, 0.23, dl));
      const nd = mix(lin("#141f44"), lin("#27406f"), smoothstep(0.42, 0.5, small.r)).add(WARM.mul(doorLight(at, n)).mul(0.6));
      const sunIn = doorSun(at);
      // under the water: its bed, darker with depth
      const bed = smoothstep(0.0, -0.3, positionWorld.y);
      const evening = mix(mix(eg, ed, way.mul(0.9)), lin("#3a3a2c"), bed);
      const night = mix(mix(mix(ng, nd, way.mul(0.9)), mix(five(GE, v.add(0.34)), lin("#c08a4c"), way.mul(0.9)).mul(vec3(1.15, 0.9, 0.6)), sunIn), lin("#07102c"), bed);
      return finish(evening, night, positionWorld);
    })();
    const ground = new Mesh(geo, mat);
    ground.frustumCulled = false;
    ground.name = "ground";
    // drawn first and from both sides: the mirror's eye is under the hills, and without the ground's underside in
    // the way every blade above it would be drawn there, layer on layer (18 ms of a 27 ms frame)
    mat.side = DoubleSide;
    ground.renderOrder = -0.5;
    scene.add(ground);
  }

  // ---- what a blade needs to know of the hill it stands on, kept in a picture: how it faces the sun, and whether a
  // hill hides the sun from it. (Found from the ground's height twelve times over, it was 20 ms of a 27 ms frame:
  // the card works a blade's colour out only if the blade is in sight, and the mirror's eye sees far more of them)
  const LAND = { nx: 256, nz: 640, z0: -44, deep: 88 };
  const landTex = (() => {
    const { nx, nz, z0, deep } = LAND;
    const data = new Uint8Array(nx * nz * 4);
    const run = Math.hypot(SUN.x, SUN.z);
    const fx = SUN.x / run,
      fz = SUN.z / run,
      rise = SUN.y / run;
    const e = 0.6;
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = ((i + 0.5) / nx) * SPAN,
          z = z0 + ((j + 0.5) / nz) * deep;
        const n = new Vector3(heightJS(x - e, z) - heightJS(x + e, z), 2 * e, heightJS(x, z - e) - heightJS(x, z + e)).normalize();
        const y = Math.max(heightJS(x, z), 0) + 0.15;
        let shade = 0;
        for (const d of [1.2, 2.8, 5, 8, 12, 17, 24, 33]) shade = Math.max(shade, smoothJS(0, 0.25 + d * 0.02, Math.max(heightJS(x + fx * d, z + fz * d), 0) - (y + rise * d)));
        const o = (j * nx + i) * 4;
        data[o] = Math.round(255 * smoothJS(-0.05, 0.3, n.dot(SUN)));
        data[o + 1] = Math.round(255 * shade);
        data[o + 3] = 255;
      }
    const tex = new DataTexture(data, nx, nz, RGBAFormat, UnsignedByteType);
    tex.wrapS = RepeatWrapping;
    tex.wrapT = ClampToEdgeWrapping;
    tex.minFilter = tex.magFilter = LinearFilter;
    tex.needsUpdate = true;
    return tex;
  })();

  // ---- the grass, and reeds where the ground meets the water. Two fields: fine blades round the eye, and out to
  // FAR_REACH coarser ones; where one gives way to the other blades drop out of one and come into the other, so
  // nothing is seen to grow
  const makeGrass = (cell: number, count: number, far: boolean) => {
    const reach = (cell * count) / 2;
    const geo = new InstancedBufferGeometry();
    // rows up the blade, narrowing to a point (three near, where bends are seen; two far)
    // (the same rows in both: a far blade is one of the near ones, and must be the same shape where they swap)
    const ys = [0, 0.36, 0.7];
    const rows = ys.map((y) => [-(1 - y * y * 0.9), y, 0, 1 - y * y * 0.9, y, 0]).flat();
    geo.setAttribute("position", new BufferAttribute(new Float32Array([...rows, 0, 1, 0]), 3));
    const index: number[] = [];
    for (let r = 0; r < ys.length - 1; r++) index.push(2 * r, 2 * r + 1, 2 * r + 2, 2 * r + 1, 2 * r + 3, 2 * r + 2);
    const top = 2 * (ys.length - 1);
    index.push(top, top + 1, top + 2);
    if (PAINT && query.get("heads") !== "0") {
      // a flower head on the blades that flower: a lobed disc that faces the eye (z = 1 marks its corners)
      const pos = geo.getAttribute("position").array as Float32Array;
      const first = pos.length / 3;
      // (five corners at uneven distances: a blob, not a disc)
      const head: number[] = [];
      const RIM = 5;
      for (let k = 0; k < RIM; k++) head.push(Math.cos((k / RIM) * TAU), Math.sin((k / RIM) * TAU), 1);
      geo.setAttribute("position", new BufferAttribute(new Float32Array([...pos, ...head]), 3));
      for (let k = 1; k < RIM - 1; k++) index.push(first, first + k, first + k + 1);
    }
    geo.setIndex(index);
    geo.instanceCount = count * count;
    const vUp = varyingProperty("float", "vBladeUp"),
      vRand = varyingProperty("vec4", "vBladeRand"),
      vField = varyingProperty("vec4", "vBladeField"), // sun's shade, gust, patch, door light
      vLand = varyingProperty("vec4", "vBladeLand"), // facing the sun, reed, back-lit, -
      vHead = varyingProperty("vec3", "vBladeHead"); // a flower's head: 1 on it; where on it
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.positionNode = Fn(() => {
      const id = float(instanceIndex);
      const g = vec2(mod(id, count), floor(id.div(count)));
      // the cell of the world this blade stands in. The far field is not other grass: each of its cells (RATIO x
      // RATIO fine ones) draws one chosen fine blade, the same blade the near field draws there, so where one field
      // hands it to the other nothing changes but who draws it
      const RATIO = Math.round(FAR_CELL / CELL);
      const chosen = (C: N) => floor(hash22(vec2(mod(C.x, SPAN / FAR_CELL), C.y).add(vec2(13.1, 7.7))).mul(RATIO));
      let cellAt: N, kept: N;
      if (far) {
        const C = g.add(floor(vec2(uEye.x, uEye.z).div(FAR_CELL)).sub(count / 2));
        cellAt = C.mul(RATIO).add(chosen(C));
        kept = float(1);
      } else {
        cellAt = g.add(floor(vec2(uEye.x, uEye.z).div(CELL)).sub(count / 2));
        const C = floor(cellAt.div(RATIO));
        const off = cellAt.sub(C.mul(RATIO)).sub(chosen(C));
        kept = step(abs(off.x).add(abs(off.y)), 0.5);
      }
      const key = vec2(mod(cellAt.x, SPAN / CELL), cellAt.y);
      const r1 = hash22(key),
        r2 = hash22(key.add(vec2(311.3, 173.9))),
        r3 = hash22(key.add(vec2(71.7, 19.1)));
      const base = cellAt.add(r1).mul(CELL);
      const ground = height(base);
      const big = over(base, 8, 0.37),
        small = over(base, 2.5, 0.71),
        patch = over(base, 40, 0.11);
      const eyeFlat = length(base.sub(vec2(uEye.x, uEye.z)));
      const way = wayMask(base);
      // (with distance the blades that are not kept grow thin and go, a few at a time, while the kept ones widen to
      // cover for them; at SWAP the far field takes the kept ones over. Nothing gets shorter, so nothing is seen
      // to grow)
      const r4 = hash22(key.add(vec2(5.5, 9.9)));
      const handover = smoothstep(REACH * 0.55, REACH * 0.9, eyeFlat);
      const SWAP = REACH * 0.92;
      const mine = far ? step(SWAP, eyeFlat) : float(1).sub(step(SWAP, eyeFlat));
      const thin = mix(clamp(r4.x.sub(handover).mul(6), 0, 1), mix(1, 2.1, handover), kept);
      const keep = mine.mul(step(1e-3, thin)).mul(far ? step(r4.y, float(1).sub(smoothstep(reach * 0.75, reach * 0.97, eyeFlat))) : 1);
      const reed = smoothstep(0.3, 0.02, ground).mul(step(0.55, r3.x));
      const alive = smoothstep(-0.16, -0.04, ground).mul(mix(step(0.0, ground), float(1), reed));
      // (the painted take: which blades flower, in drifts, and they stand a little taller)
      const r5 = hash22(key.add(vec2(41.3, 77.1)));
      const drift = clamp(float(0.5).add(patch.r.sub(0.5).mul(2.8)).add(big.r.sub(0.5).mul(1.1)), 0.05, 0.9);
      const flower = PAINT ? step(r5.x, drift).mul(float(1).sub(reed)).mul(float(1).sub(way)) : float(0);
      const hb = mix(0.26, 0.56, r2.x)
        .mul(flower.mul(0.3).add(1))
        .mul(mix(0.6, 1.35, big.r))
        .mul(keep)
        .mul(mix(1, 0.14, way))
        .mul(reed.mul(1.2).add(1))
        .mul(alive)
        // (none against the lens)
        .mul(smoothstep(0.7, 2.3, length(vec3(base.x, max(ground, 0).add(0.2), base.y).sub(uEye))));
      const { gust, lean } = windAt(base, big, small, r1.x);
      const tip = vec2(WIND[0], WIND[2])
        .div(Math.hypot(WIND[0], WIND[2]))
        .mul(lean)
        .add(r1.sub(0.5).mul(0.4))
        .mul(hb);
      const phi = r3.x.mul(TAU);
      const across = vec2(cos(phi), sin(phi));
      const up = positionGeometry.y,
        side = positionGeometry.x;
      const root = vec3(base.x, ground, base.y);
      const eye = length(root.sub(uEye));
      const wide = mix(0.02, 0.036, r3.y)
        .mul(thin)
        .mul(float(1).add(smoothstep(7, 30, eye).mul(2.2)))
        .mul(mix(1, 0.7, reed));
      // bent along an arc that keeps the blade's length: the more it leans, the more it turns over
      const m = length(tip).div(max(hb, 1e-4));
      const dir = tip.div(max(length(tip), 1e-5));
      const A = clamp(m.mul(1.25), 0.001, 1.45);
      const out = float(1).sub(cos(A.mul(up))).div(A).mul(hb),
        rise = sin(A.mul(up)).div(A).mul(hb);
      const flat = base.add(dir.mul(out)).add(across.mul(side).mul(wide));
      // the head: at the tip, a lobed disc facing the eye, its size the blade's own (wider far off, like the blades)
      const outT = float(1).sub(cos(A)).div(A).mul(hb),
        riseT = sin(A).div(A).mul(hb);
      const tipAt = vec3(base.x, ground, base.y).add(vec3(dir.x.mul(outT), riseT, dir.y.mul(outT)));
      const isHead = positionGeometry.z;
      // (atan(0, 0) is NaN on the card; kept off it, should a corner ever sit in the middle)
      const lobe = sin(atan(positionGeometry.y, positionGeometry.x.add(1e-5)).mul(2).add(r5.y.mul(40)))
        .mul(0.3)
        .add(0.85)
        .mul(length(positionGeometry.xy));
      const turn = r5.y.mul(TAU);
      const hx = cos(turn).mul(positionGeometry.x).sub(sin(turn).mul(positionGeometry.y)),
        hy = sin(turn).mul(positionGeometry.x).add(cos(turn).mul(positionGeometry.y));
      const hsize = mix(0.022, 0.042, r3.y)
        .mul(min(thin, 1.6))
        .mul(float(1).add(smoothstep(3, 30, eye).mul(3.2)))
        .mul(flower)
        .mul(step(0.01, hb));
      const headAt = tipAt
        .add(vec3(0, hsize.mul(0.5), 0))
        .add(uRight.mul(hx).add(uUp.mul(hy.mul(0.8))).mul(lobe.div(max(length(positionGeometry.xy), 1e-4)).mul(hsize)));
      vHead.assign(vec3(isHead.mul(step(1e-4, hsize)), hx, hy));
      const land = texture(landTex, vec2(base.x.div(SPAN), base.y.sub(LAND.z0).div(LAND.deep))).level(0);
      const at = vec3(base.x, max(ground, 0).add(0.15), base.y);
      vUp.assign(up);
      vRand.assign(vec4(r1.x, r2.y, r3.y, 0));
      vField.assign(vec4(far ? land.g : max(land.g, herSunShade(at)), gust, big.r.sub(0.5).mul(0.5).add(patch.r.sub(0.5).mul(0.7)), doorLight(at.add(vec3(0, 0.2, 0)), vec3(0, 1, 0))));
      // (a blade between the eye and the low sun lets it through)
      const through = pow(max(dot(normalize(vec3(base.x, 0, base.y).sub(vec3(uEye.x, 0, uEye.z))), normalize(vec3(SUN.x, 0, SUN.z))), 0), 3);
      vLand.assign(vec4(land.r, reed, through, doorSun(at.add(vec3(0, 0.2, 0)))));
      return mix(vec3(flat.x, ground.add(rise), flat.y), headAt, isHead);
    })();
    mat.colorNode = Fn(() => {
      const shade = vField.x,
        gust = vField.y;
      if (PAINT) {
        // a head: lemon in the sun, mustard in the shade, cut in three; under the stars a dark sea-green, and in
        // the door's light the colours it has in the evening
        const lit = float(1).sub(shade);
        const w = float(0.28)
          .add(lit.mul(0.3))
          .add(vHead.z.mul(0.14))
          .sub(vHead.y.mul(0.06))
          .add(vLand.x.mul(0.12).mul(lit))
          .add(vLand.z.mul(0.22).mul(lit))
          .add(vField.z.mul(0.4))
          .add(vRand.x.sub(0.5).mul(0.3));
        const fe = mix(mix(mix(lin("#4a4c12"), lin("#9c8f14"), smoothstep(0.3, 0.34, w)), lin("#dcc81e"), smoothstep(0.48, 0.52, w)), lin("#f6e94e"), smoothstep(0.68, 0.72, w));
        const dl = vField.w.mul(1.15);
        const fn = mix(mix(mix(lin("#12344a"), lin("#1f4c5c"), smoothstep(0.5, 0.54, w)), fe.mul(vec3(0.32, 0.4, 0.45)), smoothstep(0.05, 0.08, dl)), fe.mul(vec3(1.05, 0.86, 0.56)), smoothstep(0.17, 0.23, dl));
        const hn = mix(fn, fe.mul(vec3(1.2, 1.0, 0.6)), vLand.w);
        const h = step(0.5, vHead.x);
        // (the blade's own colours, as in the pond; one finish for both)
        {
          const v = vUp.mul(0.46).add(0.05).add(vField.z).add(gust.sub(0.5).mul(0.4).mul(vUp)).add(vRand.x.sub(0.5).mul(0.24));
          const evening = five(GE, v.add(vLand.x.mul(0.3).mul(lit)).sub(shade.mul(0.3)).add(vLand.z.mul(vUp).mul(0.42).mul(lit)));
          const dl2 = vField.w.mul(vUp.mul(0.7).add(0.45));
          const full = five(GE, v.add(0.26).add(vUp.mul(0.24))).mul(vec3(1.05, 0.84, 0.56));
          const half = five(GE, v.sub(0.08).add(vUp.mul(0.1))).mul(vec3(0.3, 0.38, 0.5));
          const dark = five(GN, v.mul(0.92).add(vUp.mul(0.08)));
          const sunny = five(GE, v.add(0.34).add(vUp.mul(0.3))).mul(vec3(1.25, 1.0, 0.62));
          const nightB = mix(mix(mix(dark, half, smoothstep(0.05, 0.08, dl2)), full, smoothstep(0.17, 0.23, dl2)), sunny, vLand.w);
          return finish(mix(evening, fe, h), mix(nightB, hn, h), positionWorld);
        }
      }
      const v = vUp.mul(0.46).add(0.05).add(vField.z).add(gust.sub(0.5).mul(0.4).mul(vUp)).add(vRand.x.sub(0.5).mul(0.24));
      const lit = float(1).sub(shade);
      const evening = five(GE, v.add(vLand.x.mul(0.3).mul(lit)).sub(shade.mul(0.3)).add(vLand.z.mul(vUp).mul(0.42).mul(lit)));
      // in the door's light a blade shows the colours it has in the evening, in two cut steps: lit, and half lit
      const dl = vField.w.mul(vUp.mul(0.7).add(0.45));
      const full = five(GE, v.add(0.26).add(vUp.mul(0.24))).mul(vec3(1.05, 0.84, 0.56));
      const half = five(GE, v.sub(0.08).add(vUp.mul(0.1))).mul(vec3(0.3, 0.38, 0.5));
      const dark = five(GN, v.mul(0.92).add(vUp.mul(0.08)));
      const sunny = five(GE, v.add(0.34).add(vUp.mul(0.3))).mul(vec3(1.25, 1.0, 0.62));
      const night = mix(mix(mix(dark, half, smoothstep(0.05, 0.08, dl)), full, smoothstep(0.17, 0.23, dl)), sunny, vLand.w);
      return finish(evening, night, positionWorld);
    })();
    const grass = new Mesh(geo, mat);
    grass.frustumCulled = false;
    grass.name = far ? "grass far" : "grass";
    scene.add(grass);
  };
  makeGrass(CELL, SIDE, false);
  makeGrass(FAR_CELL, FAR_SIDE, true);

  // ---- the painted take: dark bushes in the flowers, and cypresses on the hills. Placed once over one SPAN and
  // repeated with the ground; away from the ponds and from the eye's way
  if (PAINT) {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    // a bush: lumps of a rough ball, flattened below
    const lumps: IcosahedronGeometry[] = [];
    for (let k = 0; k < 6; k++) {
      const r = 0.45 + rnd() * 0.4;
      const g = new IcosahedronGeometry(r, 1);
      const a = rnd() * TAU,
        d = k === 0 ? 0 : 0.45 + rnd() * 0.35;
      g.translate(Math.cos(a) * d, 0.15 + rnd() * 0.35 + (k === 0 ? 0.25 : 0), Math.sin(a) * d * 0.8);
      lumps.push(g);
    }
    const bushGeo = mergeGeometries(lumps)!;
    {
      const P = bushGeo.getAttribute("position");
      for (let i = 0; i < P.count; i++) P.setY(i, Math.max(P.getY(i), -0.05));
      bushGeo.computeVertexNormals();
    }
    // a cypress: a tall flame, a little uneven
    const cyp = new CylinderGeometry(1, 1, 1, 9, 10, false);
    {
      const P = cyp.getAttribute("position");
      for (let i = 0; i < P.count; i++) {
        const h = P.getY(i) + 0.5;
        const w = Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(h, 0.75) * 1.0)), 0.9) * (1 + 0.12 * Math.sin(h * 23 + Math.atan2(P.getZ(i), P.getX(i)) * 3));
        P.setXYZ(i, P.getX(i) * w * 0.5, h, P.getZ(i) * w * 0.5);
      }
      cyp.computeVertexNormals();
    }
    const spots: { x: number; z: number; s: number; tall: number; cy: boolean }[] = [];
    const free = (x: number, z: number, r: number) => {
      const xi = x - SPAN * Math.floor(x / SPAN + 0.5);
      return Math.hypot(xi, z) > 13 + r && Math.abs(z) > 8 + r && heightJS(x, z) > 0.1 && spots.every((o) => Math.hypot(o.x - x, o.z - z) > (o.s + r) * 0.8);
    };
    // bushes in clumps
    for (let c = 0; c < 26; c++) {
      const cx = rnd() * SPAN,
        cz = (rnd() < 0.5 ? -1 : 1) * (9 + Math.pow(rnd(), 1.4) * 60);
      const n = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const x = cx + (rnd() - 0.5) * 6,
          z = cz + (rnd() - 0.5) * 4;
        const sz = (0.8 + rnd() * 1.1) * (1 + Math.max(0, Math.abs(z) - 20) * 0.02);
        if (free(x, z, sz)) spots.push({ x, z, s: sz, tall: 0.7 + rnd() * 0.5, cy: false });
      }
    }
    // cypresses, alone or in twos and threes, further off
    for (let c = 0; c < 9; c++) {
      const cx = rnd() * SPAN,
        cz = (rnd() < 0.5 ? -1 : 1) * (16 + rnd() * 55);
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        const x = cx + (rnd() - 0.5) * 5,
          z = cz + (rnd() - 0.5) * 3;
        if (free(x, z, 1)) spots.push({ x, z, s: 1.1 + rnd() * 0.5, tall: 6 + rnd() * 5, cy: true });
      }
    }
    const shadeOf = (variety: N) =>
      Fn(() => {
        const n = normalize(normalWorld);
        const p = positionWorld;
        const g = over(vec2(p.x, p.z).add(vec2(p.y.mul(0.7), 0)), 2.5, 0.29);
        const facing = dot(n, sunV);
        // (cut in three, like the flowers; a little light from the sky on top; the sun's side rims)
        const w = float(0.3)
          .add(facing.mul(0.38))
          .add(n.y.mul(0.12))
          .add(g.r.sub(0.5).mul(0.5))
          .add(variety);
        const evening = mix(mix(lin("#121a10"), lin("#2c3a1c"), smoothstep(0.34, 0.38, w)), lin("#5f6d30"), smoothstep(0.58, 0.62, w));
        const dl = doorLight(p, n);
        const nightC = mix(mix(lin("#040b1e"), lin("#0b2140"), smoothstep(0.38, 0.42, w)), evening.mul(vec3(1.1, 0.85, 0.55)), smoothstep(0.12, 0.2, dl.mul(0.6)));
        // (their own haze: only part of the way, and toward a slate blue, so that far off they stay dark shapes
        // against the sky instead of paling into it)
        const dist = length(p.sub(cameraPosition));
        const eveningH = mix(evening, lin("#34457a"), smoothstep(20, 220, dist).mul(0.5).mul(uLook.w));
        return finish(eveningH, hazeN(nightC, p).add(SUNLIT.mul(doorSun(p)).mul(0.3)), p, { haze: false });
      })();
    const place = (geo: any, list: typeof spots, name: string) => {
      const copies = 10;
      const mat = new MeshBasicNodeMaterial();
      const own = hash22(vec2(float(instanceIndex), 3.7));
      mat.colorNode = shadeOf(own.x.sub(0.5).mul(0.14));
      const mesh = new InstancedMesh(geo, mat, list.length * copies);
      const m = new Matrix4(),
        q = new Quaternion(),
        sc = new Vector3(),
        at = new Vector3();
      let i = 0;
      for (let k = -4; k < copies - 4; k++)
        for (const o of list) {
          const x = o.x + k * SPAN;
          q.setFromAxisAngle(new Vector3(0, 1, 0), (o.x * 12.9898 + o.z * 78.233) % TAU);
          if (o.cy) sc.set(o.s, o.tall, o.s);
          else sc.set(o.s, o.s * o.tall, o.s * 0.9);
          at.set(x, heightJS(x, o.z) - (o.cy ? 0.3 : 0.2 * o.s), o.z);
          mesh.setMatrixAt(i++, m.compose(at, q, sc));
        }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.name = name;
      scene.add(mesh);
    };
    place(bushGeo, spots.filter((o) => !o.cy), "bushes");
    place(cyp, spots.filter((o) => o.cy), "cypresses");
  }

  // ---- the doors: old boards, a frame and a leaf standing open
  {
    const parts: BoxGeometry[] = [];
    const { w, h, post, deep, lintel } = DOOR;
    const box = (c: V3, half: V3) => new BoxGeometry(half[0] * 2, half[1] * 2, half[2] * 2).translate(c[0], c[1], c[2]);
    parts.push(box([0, h / 2 - 0.3, w / 2 + post / 2], [deep / 2, h / 2 + 0.3, post / 2]));
    parts.push(box([0, h / 2 - 0.3, -(w / 2 + post / 2)], [deep / 2, h / 2 + 0.3, post / 2]));
    parts.push(box([0, h + lintel / 2, 0], [deep * 0.62, lintel / 2, w / 2 + post + 0.07]));
    parts.push(box([0, -0.02, 0], [deep * 0.75, 0.035, w / 2 + post + 0.03])); // the sill, at the water's top
    // the leaf, swung open towards where she comes from; hung on the post away from the side the eye goes by
    const leafOn = (side: number) => {
      const leaf = box([0, h / 2, -side * (w / 2 - 0.02)], [0.022, h / 2 - 0.02, w / 2 - 0.02]);
      const knob = box([0.05, h * 0.36, -side * (w - 0.16)], [0.035, 0.04, 0.04]);
      for (const g of [leaf, knob]) {
        g.rotateY(side * DOOR.open);
        g.translate(deep / 2, 0, (side * w) / 2);
      }
      return [leaf, knob];
    };
    const frameOnly = mergeGeometries(parts);
    const all = mergeGeometries([-2, -1, 0, 1, 2, 3, 4].map((k) => mergeGeometries([frameOnly, ...leafOn(k % 2 === 0 ? 1 : -1)]).translate(k * SPAN, 0, 0)));
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = Fn(() => {
      const p = positionWorld;
      const x = p.x.sub(floor(p.x.div(SPAN).add(0.5)).mul(SPAN));
      const lintelPart = step(DOOR.h, p.y);
      const along = mix(p.y, p.z, lintelPart),
        a = mix(p.z, p.y, lintelPart);
      const grain = texture3D(noiseTex, vec3(along.mul(0.12), a.mul(1.9).add(x.mul(0.7)), x.mul(1.9).add(0.2))).level(0);
      // boards a hand wide, each its own tone; pale paint worn off them in streaks, most near the water
      const board = floor(a.mul(6.5));
      const gap = float(1).sub(smoothstep(0.02, 0.06, abs(fract(a.mul(6.5)).sub(0.5)).mul(-1).add(0.5)));
      const own = fract(sin(board.mul(127.1)).mul(43758.5)).sub(0.5);
      const lit = smoothstep(-0.05, 0.14, dot(normalWorld, sunV));
      const worn = smoothstep(0.46, 0.6, grain.r.add(smoothstep(1.1, 0.0, p.y).mul(0.25)).add(own.mul(0.2)));
      const paintE = mix(lin("#8f8aa6"), lin("#fff0d2"), lit),
        woodE = mix(lin("#4b3a46"), lin("#c9965f"), lit);
      const evening = mix(paintE, woodE, worn).mul(own.mul(0.16).add(1)).mul(float(1).sub(gap.mul(0.45)));
      // in the night: pale boards under the stars, and the faces that look into the opening catch the evening
      const inner = max(smoothstep(0.5, 0.9, normalWorld.z.mul(p.z.sign().negate())).mul(step(abs(x), DOOR.deep)), smoothstep(0.5, 0.9, normalWorld.y.negate()).mul(step(DOOR.h - 0.05, p.y)));
      const night = mix(lin("#4a5f96"), lin("#1c2748"), worn)
        .mul(own.mul(0.16).add(1))
        .mul(float(1).sub(gap.mul(0.45)))
        .add(WARM.mul(inner).mul(1.5))
        .add(WARM.mul(doorLight(p, normalWorld)).mul(0.9));
      return finish(evening, night, p);
    })();
    const doors = new Mesh(all, mat);
    doors.frustumCulled = false;
    doors.name = "doors";
    scene.add(doors);

    // the far doors: frames alone, the opening a pane of the other time. Laid over three periods of the times
    const panes: BoxGeometry[] = [];
    const farParts: BoxGeometry[] = [];
    const m4 = new Matrix4();
    for (let k = -1; k <= 2; k++)
      for (const d of FAR) {
        const x = d.x + k * 2 * SPAN;
        const y = Math.min(heightJS(x - 0.5, d.z), heightJS(x + 0.5, d.z), heightJS(x, d.z - 0.7), heightJS(x, d.z + 0.7));
        m4.makeRotationY(Math.PI / 2 + d.yaw).setPosition(x, y, d.z);
        farParts.push(frameOnly.clone().applyMatrix4(m4) as BoxGeometry);
        panes.push(box([0, h / 2, 0], [0.01, h / 2, w / 2]).applyMatrix4(m4) as BoxGeometry);
      }
    const farFrames = new Mesh(mergeGeometries(farParts), mat);
    const paneMat = new MeshBasicNodeMaterial();
    paneMat.colorNode = Fn(() => {
      const p = positionWorld;
      // seen from the evening: the night, deep blue, a star or two; from the night: the evening, warm and bright
      const star = step(0.985, fract(sin(dot(floor(vec2(p.y, p.z.add(p.x)).mul(9)), vec2(12.9, 78.2))).mul(43758.5)));
      const evening = mix(lin("#14224f"), lin("#2b4f8f"), smoothstep(0, DOOR.h, p.y)).add(vec3(star).mul(0.8));
      const night = mix(lin("#ffcf8f"), lin("#ff9e6a"), smoothstep(0, DOOR.h, p.y)).mul(2.2);
      return finish(evening, night, p);
    })();
    const farPanes = new Mesh(mergeGeometries(panes), paneMat);
    for (const m of [farFrames, farPanes]) {
      m.frustumCulled = false;
      m.name = "far";
      scene.add(m);
    }
  }

  // ---- the sky
  // the evening sky is a function of the direction alone (the night twinkles, so it is drawn live): it is painted
  // once into a panorama, and again when the clouds are changed, and the dome reads it. ?liveSky draws it all live
  const PANO = { w: 3072, h: 1536 };
  const pano = new RenderTarget(PANO.w, PANO.h, { type: HalfFloatType, depthBuffer: false, generateMipmaps: false });
  pano.texture.wrapS = RepeatWrapping;
  pano.texture.minFilter = LinearFilter;
  pano.texture.magFilter = LinearFilter;
  const panoDir = (q: N) => {
    const lon = q.x.sub(0.5).mul(TAU),
      lat = q.y.sub(0.5).mul(Math.PI);
    return vec3(cos(lat).mul(cos(lon)), T.sin(lat), cos(lat).mul(T.sin(lon)));
  };
  const panoAt = (d: N) => vec2(atan(d.z, d.x).div(TAU).add(0.5), T.asin(clamp(d.y, -1, 1)).div(Math.PI).add(0.5));
  const panoPaint = new MeshBasicNodeMaterial();
  panoPaint.colorNode = Fn(() => vec4(skies(panoDir(T.uv())).evening, 1))();
  const panoQuad = new QuadMesh(panoPaint);
  const LIVE_SKY = query.has("liveSky");
  let panoClouds = -1;
  const paintSky = () => {
    if (LIVE_SKY || panoClouds === uCloud.value) return;
    panoClouds = uCloud.value;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(pano);
    panoQuad.render(renderer);
    renderer.setRenderTarget(was);
  };
  const dome = new Mesh(new SphereGeometry(900, 64, 32), new MeshBasicNodeMaterial());
  {
    const mat = dome.material as MeshBasicNodeMaterial;
    mat.side = BackSide;
    mat.depthWrite = false;
    mat.colorNode = Fn(() => {
      const d = normalize(positionWorld.sub(cameraPosition));
      const s = skies(d);
      const far = cameraPosition.add(d.mul(D_SKY));
      const evening = LIVE_SKY ? s.evening : texture(pano.texture, panoAt(d)).level(0).rgb;
      return finish(evening, s.night, far, { haze: false });
    })();
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    dome.name = "sky";
    scene.add(dome);
  }

  // ---- motes: dust of gold in the low sun, fireflies in the night
  {
    const geo = new InstancedBufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = MOTE_SIDE * MOTE_SIDE * MOTES_EACH;
    const vMote = varyingProperty("vec4", "vMote"); // its own number, its blink, how far, the night's share
    const vAt = varyingProperty("vec3", "vMoteAt");
    const vSun = varyingProperty("float", "vMoteSun");
    const mat = new MeshBasicNodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.blending = AdditiveBlending;
    mat.positionNode = Fn(() => {
      const id = float(instanceIndex);
      const cellId = floor(id.div(MOTES_EACH)),
        which = mod(id, MOTES_EACH);
      const g = vec2(mod(cellId, MOTE_SIDE), floor(cellId.div(MOTE_SIDE)));
      const origin = floor(vec2(uEye.x, uEye.z).div(MOTE_CELL)).sub(MOTE_SIDE / 2);
      const cellAt = g.add(origin);
      const key = vec2(mod(cellAt.x, SPAN / MOTE_CELL), cellAt.y).add(which.mul(17.3));
      const r1 = hash22(key),
        r2 = hash22(key.add(vec2(91.7, 43.1))),
        r3 = hash22(key.add(vec2(13.1, 77.7)));
      const t = uTime.mul(TAU);
      // it wanders: whole turns in a loop, so it is back where it began
      const wa = floor(r3.x.mul(5)).add(2).mul(2),
        wb = floor(r3.y.mul(6)).add(3).mul(2);
      const drift = vec3(sin(t.mul(wa).add(r1.x.mul(40))), sin(t.mul(wb).add(r2.x.mul(40))).mul(0.5), cos(t.mul(wa).add(r2.y.mul(40)))).mul(0.55);
      const base = cellAt.add(r1).mul(MOTE_CELL);
      const ground = max(height(base), 0);
      const rise = pow(r2.x, 1.6).mul(2.4).add(0.15);
      const at = vec3(base.x, ground.add(rise), base.y).add(drift);
      const eye = length(at.sub(uEye));
      const blink = smoothstep(0.1, 0.6, sin(t.mul(floor(r3.x.mul(7)).add(4).mul(2)).add(r1.y.mul(50))));
      const edge = float(1)
        .sub(smoothstep((MOTE_CELL * MOTE_SIDE) / 2 - 5, (MOTE_CELL * MOTE_SIDE) / 2 - 1, length(base.sub(vec2(uEye.x, uEye.z)))))
        .mul(smoothstep(0.5, 1.6, length(at.sub(uEye)))); // (none in the eye's face)
      const w = timeAt(at);
      vMote.assign(vec4(r2.y, blink.mul(edge), eye, w));
      vAt.assign(at);
      vSun.assign(doorSun(at));
      // a firefly is a point with a halo; dust is smaller
      const size = mix(float(0.012), mix(0.05, 0.11, r2.y), w).mul(edge).mul(float(1).add(smoothstep(6, 30, eye).mul(0.8)));
      return at.add(uRight.mul(positionGeometry.x).add(uUp.mul(positionGeometry.y)).mul(size));
    })();
    mat.colorNode = Fn(() => {
      const q = vec2(positionGeometry.x, positionGeometry.y);
      const r = length(q);
      const night = vMote.w;
      // night: a hot core and a soft halo, yellow-green; evening: a speck of gold where the sun is behind it
      const fly = exp(r.mul(r).mul(-26)).mul(3.2).add(exp(r.mul(-4.5)).mul(0.22)).mul(smoothstep(1.0, 0.7, r)).mul(vMote.y.mul(0.85).add(0.15));
      const tint = mix(lin("#ffe27a"), lin("#c9ff8a"), vMote.x);
      const toSun = pow(max(dot(normalize(vAt.sub(cameraPosition)), sunV), 0), 4);
      const dust = smoothstep(1.0, 0.2, r).mul(toSun.mul(1.6).add(0.12));
      // (in the sun that comes through a door, a firefly is a mote of gold)
      const c = mix(lin("#ffd38a").mul(dust).mul(uExpo.x), mix(tint.mul(fly), vec3(1.6, 1.1, 0.55).mul(smoothstep(1.0, 0.1, r)).mul(1.6), vSun).mul(uExpo.y), night);
      return c.mul(uLook.z);
    })();
    const motes = new Mesh(geo, mat);
    motes.frustumCulled = false;
    motes.name = "motes";
    motes.renderOrder = 5;
    scene.add(motes);
  }

  // ---- the egrets (day 12's, feather by feather): white, warm where the low sun is on them, rose underneath;
  // seen only in the evening
  say("feathering egrets");
  low.on.value = 0;
  const cel = createCel();
  Object.assign(cel, { fill: lin("#fff3e2"), wing: lin("#fbf0e6"), under: lin("#c89cb0"), pale: lin("#e8d7d8"), cap: lin("#fff3e2"), ink: lin("#6d5470"), linePx: float(0), strokes: float(0.25) });
  // (they are specks: each is drawn light, three are posed and the other four are copies sharing their meshes, and
  // they are left out of the water's mirror. ?egrets=full: every bird posed, in full detail, and in the mirror)
  const FULL_BIRDS = query.get("egrets") === "full";
  const POSED = FULL_BIRDS ? BIRDS : 3;
  const EGRET_LAYER = 1;
  const posed: ReturnType<typeof createHeron>[] = [];
  const flock = FLOCK.map((f, i) => {
    const src = i < POSED ? createHeron(cel, { lite: !FULL_BIRDS }) : null;
    if (src) posed.push(src);
    const bird = src ?? posed[i % POSED];
    const group = src ? bird.group : bird.group.clone();
    if (src)
      bird.group.traverse((o) => {
      const m = (o as Mesh).material as MeshBasicNodeMaterial | undefined;
      if (!m || !m.colorNode) return;
      const own = m.colorNode;
      m.mrtNode = null;
      m.colorNode = Fn(() => {
        timeAt(positionWorld).greaterThan(0.5).discard();
        return hazeE(own.mul(vec3(1.05, 0.95, 0.88)), positionWorld).mul(uExpo.x);
      })();
    });
    if (!FULL_BIRDS) group.traverse((o) => o.layers.set(EGRET_LAYER));
    const place = new Object3D();
    place.add(group);
    place.name = "egret";
    scene.add(place);
    return { ...f, bird, place, poses: src !== null };
  });

  // (one beat baked, played back by all the posed ones: they always flap, so it is all their motion)
  const beatTable = FULL_BIRDS ? null : posed[0].bake(48);

  // ---- dandelion seeds, carried on the wind past her: the air moves one period back along her way each loop,
  // so the seeds laid in it are where they began when the loop comes round
  {
    const PC = 2.5,
      PS = 36;
    const geo = new InstancedBufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = PS * PS;
    const vSeed = varyingProperty("vec4", "vSeed"); // its turn, how much of it there is, the night's share, door sun
    const vSeedAt = varyingProperty("vec3", "vSeedAt");
    const mat = new MeshBasicNodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = DoubleSide;
    mat.positionNode = Fn(() => {
      const id = float(instanceIndex);
      const g = vec2(mod(id, PS), floor(id.div(PS)));
      const flow = vec2(uTime.mul(-SPAN), 0);
      const eyeA = vec2(uEye.x, uEye.z).sub(flow);
      const cellAt = g.add(floor(eyeA.div(PC)).sub(PS / 2));
      const key = vec2(mod(cellAt.x, SPAN / PC), cellAt.y).add(vec2(5.3, 2.9));
      const r1 = hash22(key),
        r2 = hash22(key.add(vec2(31.7, 12.3))),
        r3 = hash22(key.add(vec2(7.7, 63.1)));
      const keep = step(r3.y, uSeeds);
      const base = cellAt.add(r1).mul(PC).add(flow);
      const t = uTime.mul(TAU);
      const k1 = floor(r3.x.mul(4)).add(3),
        k2 = floor(r2.x.mul(5)).add(4);
      const bob = vec3(sin(t.mul(k1).add(r1.x.mul(40))).mul(0.35), sin(t.mul(k2).add(r2.y.mul(40))).mul(0.3), cos(t.mul(k1).add(r3.y.mul(40))).mul(0.45));
      const ground = max(height(base), 0);
      const at = vec3(base.x, ground.add(pow(r2.y, 1.3).mul(2.8)).add(0.3), base.y).add(bob);
      const eye = length(at.sub(uEye));
      const fade = keep
        .mul(smoothstep(0.25, 0.9, eye))
        .mul(float(1).sub(smoothstep((PC * PS) / 2 - 8, (PC * PS) / 2 - 2, length(base.sub(vec2(uEye.x, uEye.z))))));
      // (a pappus rides upright, its parachute over its seed: only a lean of its own and a rock as it bobs, which
      // turns over whole numbers of times a loop)
      const rock = r1.y.sub(0.5).mul(0.6).add(sin(t.mul(k1).add(r1.x.mul(40)).add(0.8)).mul(0.28)).add(sin(t.mul(k2.add(3)).add(r3.y.mul(9))).mul(0.1));
      vSeed.assign(vec4(rock, fade, timeAt(at), doorSun(at)));
      vSeedAt.assign(at);
      const size = mix(0.05, 0.075, r1.x).mul(fade);
      return at.add(uRight.mul(positionGeometry.x).add(uUp.mul(positionGeometry.y)).mul(size));
    })();
    // a pappus seen side on: a fan of fine hairs round a point, tufted at their ends; a stalk below, a seed at its foot
    const shape = Fn(() => {
      const a = vSeed.x;
      const q0 = vec2(positionGeometry.x, positionGeometry.y);
      const q = vec2(q0.x.mul(cos(a)).sub(q0.y.mul(sin(a))), q0.x.mul(sin(a)).add(q0.y.mul(cos(a)))).toVar();
      // (the head a dome of fine hairs on top of a long beak; the seed at the beak's foot)
      const head = q.sub(vec2(0, 0.42));
      const r = length(head);
      const ang = atan(head.y, head.x);
      const n = 44;
      const across = abs(fract(ang.mul(n / TAU).add(r.mul(0.6))).sub(0.5)).mul(TAU / n).mul(r);
      const upper = smoothstep(-0.55, 0.05, head.y.div(max(r, 1e-3)));
      const reach = float(0.5).add(sin(ang.mul(7).add(a.mul(3))).mul(0.04));
      const hairs = smoothstep(0.012, 0.002, across).mul(smoothstep(reach, reach.sub(0.08), r)).mul(smoothstep(0.02, 0.1, r)).mul(upper).mul(0.4);
      const dome = smoothstep(reach, reach.sub(0.25), r).mul(upper).mul(0.12);
      const tufts = exp(r.sub(reach.sub(0.03)).div(0.05).pow(2).negate()).mul(upper).mul(0.35);
      const stalk = smoothstep(0.016, 0.004, abs(q.x)).mul(step(q.y, 0.42)).mul(step(-0.78, q.y)).mul(0.6);
      const seed = smoothstep(0.1, 0.06, length(q.sub(vec2(0, -0.84)).mul(vec2(2.6, 1)))).mul(0.75);
      return clamp(hairs.add(dome).add(tufts).add(stalk).add(seed), 0, 1);
    });
    mat.colorNode = Fn(() => {
      const toSun = pow(max(dot(normalize(vSeedAt.sub(cameraPosition)), sunV), 0), 3);
      // in the evening: pale, and lit through where the sun is behind it; in the night: a little moonlight, gold in
      // the door's sun
      const evening = mix(lin("#efe4d8"), lin("#fff0c8").mul(2.4), toSun);
      const night = lin("#8ea6d8").mul(0.55).add(vec3(1.6, 1.1, 0.55).mul(vSeed.w).mul(1.8));
      return mix(hazeE(evening, vSeedAt).mul(uExpo.x), hazeN(night, vSeedAt).mul(uExpo.y), vSeed.z);
    })();
    mat.opacityNode = Fn(() => shape().mul(vSeed.y))();
    const seeds = new Mesh(geo, mat);
    seeds.frustumCulled = false;
    seeds.name = "seeds";
    seeds.renderOrder = 6;
    scene.add(seeds);
  }

  // ---- the girl
  say("a wind in her hair");
  const EVE_LIT = vec3(1.1, 0.96, 0.82),
    EVE_SHADE = vec3(0.6, 0.47, 0.6);
  const paint = (o: { albedo: N; p: N; n: N; soft?: N; glow?: N }) =>
    Fn(() => {
      const view = normalize(cameraPosition.sub(o.p));
      const soft = o.soft ?? float(1);
      // (how much of this is hair: the locks are, and the scalp painted on her body, so both take the same light)
      const g = o.glow ?? float(0);
      const lit = smoothstep(-0.03, 0.1, dot(o.n, sunV)).mul(soft).mul(float(1).sub(sunShade(o.p)));
      // the low sun behind her edges her with light
      const rim = pow(float(1).sub(abs(dot(o.n, view))), 3)
        .mul(smoothstep(-0.3, 0.4, dot(view, sunV).negate()))
        .mul(float(1).sub(sunShade(o.p)));
      const evening = o.albedo.mul(mix(EVE_SHADE, EVE_LIT, lit)).add(lin("#ffb46a").mul(rim).mul(mix(0.5, 0.9, g)));
      // in the night she keeps her colours, cooler; the door's light is warm on the side that faces it
      const sky = smoothstep(-0.4, 0.7, o.n.y);
      const door = doorLight(o.p, o.n);
      // the moon behind her edges her, her hair most, so that one sees it move against the dark: an edge, and
      // a sheen where a lock turns the moon to the eye
      const edge = pow(float(1).sub(abs(dot(o.n, view))), 2);
      const behind = smoothstep(-0.5, 0.6, dot(view, moonV).negate());
      const sheen = pow(max(dot(o.n, normalize(view.add(moonV))), 0), 24);
      const moonlit = lin("#8fb2f0").mul(edge.mul(behind.mul(0.8).add(0.25)).add(sheen.mul(0.16)).mul(mix(0.3, 0.9, g))).mul(uHair);
      const night = o.albedo
        .mul(mix(vec3(0.36, 0.44, 0.8), vec3(0.62, 0.72, 1.02), sky))
        .mul(mix(float(1), uHair.mul(0.25).add(1), g))
        // (the door's warm light: on her hair only as much as the hair choice says, or black hair goes brown)
        .add(o.albedo.add(mix(float(0.08), uHair.mul(0.08), g)).mul(WARM).mul(smoothstep(0.02, 0.2, door).mul(1.15)))
        .add(o.albedo.mul(EVE_LIT).mul(vec3(1.25, 0.95, 0.7)).mul(doorSun(o.p)).mul(smoothstep(-0.2, 0.25, dot(o.n, sunV)).mul(0.8).add(0.2)))
        .add(moonlit);
      // she is in one time only: where she is seen in the other (beside a door, or in it from the wrong side) she
      // is not there
      const mine = float(1).sub(fract(floor(o.p.x.div(SPAN)).mul(0.5)).mul(2));
      abs(timeAt(o.p).sub(mine)).greaterThan(0.5).discard();
      return finish(evening, night, o.p);
    })();
  const girl = await createRunner({
    url: "./models/girl.glb",
    gait: `./motion/run-${query.get("gait") ?? "kite-a"}.json`,
    x0: X0,
    span: SPAN,
    secs: SECS / 2,
    ground: heightJS,
    wind: WIND,
    gusts: Math.max(1, Math.round(SECS / 2 / 5)),
    // the kite comes down behind her as she nears a door, and goes through it a second after her
    kiteDip: (up) => smoothJS(0.42, 0.485, up) * (1 - smoothJS(0.585, 0.64, up)),
    paint,
    lin,
    say,
  });
  girl.group.name = "girl";
  scene.add(girl.group);

  // ---- the water: a mirror, bent by the rings of her steps and by the wave's own ring
  // (the mirror is broken by rings and ripples: a little under half the picture's resolution is enough)
  const mirror = reflector({ resolutionScale: num("mirror", 0.42) });
  mirror.target.rotateX(-Math.PI / 2);
  // (the eye sees the egrets' layer; the mirror's own camera, copied from the eye once, does not)
  camera.layers.enable(EGRET_LAYER);
  mirror.reflector.getVirtualCamera(camera).layers.disable(EGRET_LAYER);
  scene.add(mirror.target);
  {
    const one = new PlaneGeometry(22, 20, 1, 1);
    one.rotateX(-Math.PI / 2);
    const all = mergeGeometries([-2, -1, 0, 1, 2, 3, 4].map((k) => one.clone().translate(k * SPAN, 0, 0)));
    const mat = new MeshBasicNodeMaterial();
    // rings: slope (x, z), the bright line of their crests, their height
    const rings = Fn(([p]: N[]) => {
      const sum = vec4(0).toVar();
      const K = TAU / 0.3;
      for (let i = 0; i < FEET; i++) {
        const f = uFeet.element(i);
        const rel = p.sub(vec2(f.x, f.y));
        const r = max(length(rel), 1e-3);
        const age = f.z;
        const reach = age.mul(1.25).add(0.06);
        const wide = age.mul(0.2).add(0.1);
        const env = exp(r.sub(reach).div(wide).pow(2).negate())
          .mul(f.w)
          .mul(exp(age.mul(-0.55)))
          .mul(smoothstep(0.0, 0.1, age))
          .div(sqrt(reach.mul(1.4).add(0.6)));
        const th = r.sub(reach).mul(K);
        const slope = sin(th).mul(env).mul(-1);
        sum.addAssign(vec4(rel.div(r).mul(slope), smoothstep(0.72, 0.97, cos(th)).mul(env), cos(th).mul(env)));
      }
      return sum.mul(uWater.x);
    });
    mat.colorNode = Fn(() => {
      const p = vec2(positionWorld.x, positionWorld.z);
      const ground = height(p);
      const depth = ground.negate();
      depth.lessThan(-0.005).discard();
      const ring = rings(p);
      // the wind's own small ripples, less in the lee of the banks
      const t = uTime.mul(TAU);
      const open = smoothstep(0.02, 0.3, depth);
      const w1 = over(p.add(vec2(sin(t.mul(2)), cos(t.mul(2))).mul(0.25)), 2.5, 0.31),
        w2 = over(p.sub(vec2(cos(t.mul(4)), sin(t.mul(4))).mul(0.12)), 1, 0.63);
      const small = vec2(w1.r.sub(w1.a), w1.g.sub(0.5)).mul(0.5).add(vec2(w2.r.sub(0.5), w2.a.sub(0.5)).mul(0.35)).mul(0.07).mul(uWater.y).mul(open);
      const slope = ring.xy.mul(0.9).add(small);
      const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
      const view = normalize(cameraPosition.sub(positionWorld));
      const dist = length(cameraPosition.sub(positionWorld));
      const w = timeAt(positionWorld);
      // the mirror: read where the bent normal sends the eye; a few reads up and down draw lights out into paths
      const bend = slope.mul(float(0.55).div(dist.mul(0.22).add(1)));
      const uvm = vec2(float(1).sub(screenUV.x), screenUV.y).add(vec2(bend.x.add(bend.y).mul(0.5), bend.y.sub(bend.x).mul(0.2).add(length(bend).mul(0.3))));
      const tap = (dy: number) => mirror.sample(uvm.add(vec2(0, dy).mul(uWater.w).mul(float(0.5).add(w1.b.mul(1.2))).mul(float(1).div(dist.mul(0.12).add(1))))).rgb;
      const m0 = tap(0);
      const paths = max(max(tap(0.012), tap(-0.012)), max(tap(0.03), tap(-0.03)));
      const seen = mix(m0, max(m0, paths), 0.55);
      const fres = mix(0.5, 1.0, pow(float(1).sub(max(dot(view, n), 0)), 2.5)).mul(uWater.z);
      const bodyE = mix(lin("#3d6468"), lin("#27474f"), smoothstep(0.0, 0.4, depth)),
        bodyN = mix(lin("#0d2a55"), lin("#061433"), smoothstep(0.0, 0.4, depth));
      const body = mix(bodyE.mul(uExpo.x), bodyN.mul(uExpo.y), w);
      const c = mix(body, seen, fres).toVar();
      // the rings' crests: pale in the evening; in the night they hold light, warm where the door's reaches them
      const door = doorLight(vec3(p.x, 0.05, p.y), vec3(0, 1, 0));
      const glowN = mix(lin("#9fd4ff"), lin("#ffd9a0"), smoothstep(0.03, 0.25, door)).mul(1.5);
      c.addAssign(mix(lin("#fff1dc").mul(0.5).mul(uExpo.x), glowN.mul(uExpo.y), w).mul(ring.z));
      // light on the water is a path of glitter: where a ripple turns the door's opening, or the low sun, to the eye
      const tilt = normalize(vec3(slope.x.mul(-3.2), 1, slope.y.mul(-3.2)));
      const back = reflect(view.negate(), tilt);
      const path = float(0).toVar();
      for (let i = 1; i < 3; i++) {
        const dx = uDoors.element(i).sub(positionWorld.x);
        const t = dx.div(sign(back.x).mul(max(abs(back.x), 1e-4)));
        const q = positionWorld.add(back.mul(t));
        path.addAssign(
          step(0, t)
            .mul(float(1).sub(smoothstep(DOOR.w * 0.42, DOOR.w * 0.62, abs(q.z))))
            .mul(float(1).sub(smoothstep(DOOR.h * 0.9, DOOR.h * 1.25, q.y)))
            .mul(step(0, q.y))
            .mul(float(1).div(t.mul(0.05).add(1)))
            // (only if what is seen through that door is the evening)
            
        );
      }
      // (from the night, every door shows the evening)
      c.addAssign(vec3(1.7, 1.25, 0.75).mul(path).mul(w).mul(uLook.x));
      c.addAssign(WARM.mul(door).mul(0.1).mul(w));
      // the sun through a door lies on the night's water as a bar of light, and glitters where one looks up it
      const bar = doorSun(positionWorld.add(vec3(0, 0.03, 0)));
      const sparkle = smoothstep(0.985, 0.9985, dot(back, sunV));
      c.addAssign(SUNLIT.mul(bar).mul(w).mul(sparkle.mul(2.6).add(float(0.2).add(length(slope).mul(6)))));
      const sunPath = smoothstep(0.9972, 0.9992, dot(back, sunV)).mul(float(1).sub(sunShade(positionWorld.add(vec3(0, 0.05, 0)))));
      c.addAssign(vec3(1.9, 1.5, 0.95).mul(sunPath).mul(float(1).sub(w)).mul(uExpo.x));
      // a pale line where the water meets the bank
      const edge = smoothstep(0.0, 0.012, depth).mul(float(1).sub(smoothstep(0.02, 0.05, depth.add(small.x.mul(0.6)))));
      c.assign(mix(c, mix(lin("#fff3df").mul(uExpo.x), lin("#8fc4ff").mul(uExpo.y), w), edge.mul(0.65)));
      return c;
    })();
    const water = new Mesh(all, mat);
    water.frustumCulled = false;
    water.name = "water";
    scene.add(water);
  }

  // ---- the picture, and its glow
  const pipe = new RenderPipeline(renderer);
  const drawn = pass(scene, camera);
  const picture = drawn.getTextureNode("output");
  const uBloom = uniform(new Vector4(look.bloom, 0.6, look.bloomAt, 0));
  const glow = bloom(picture, look.bloom, 0.55, look.bloomAt);
  // the painted take: the picture laid on in strokes. An anisotropic Kuwahara filter (Kyprianidis et al. 2009, with
  // the polynomial sector weights of 2011): at each pixel the colours of eight sectors of an ellipse drawn out along
  // the edges there, each sector's mean weighted by how even it is, so flat areas fill with the even colour and
  // edges stay sharp. The edges' way comes from the structure tensor of the picture, smoothed
  const uBrush = uniform(num("brush", 4));
  const uFull = uniform(new Vector2(1, 1)); // the picture's size in pixels
  const uStretch = uniform(num("stretch", 0.5)); // how far a stroke draws out along an edge (1: up to twice as long)
  const painted = (() => {
    if (!PAINT || query.get("brush") === "0") return null;
    // (it is all done at half the picture's size, then brought back up guided by the picture itself, below: at
    // full size it was 20 ms of a 25 ms frame on a 6K screen. A half-size pixel's centre is the corner of four
    // full ones, so a read there averages them)
    const uv0 = T.uv();
    const texel = vec2(2).div(uFull);
    const at = (o: N) => min(picture.sample(uv0.add(o.mul(texel))).rgb, 1.5);
    const tensorNode = Fn(() => {
      const a = (x: number, y: number) => at(vec2(x, y));
      const fx = a(1, -1)
        .add(a(1, 0).mul(2))
        .add(a(1, 1))
        .sub(a(-1, -1))
        .sub(a(-1, 0).mul(2))
        .sub(a(-1, 1))
        .div(4);
      const fy = a(-1, 1)
        .add(a(0, 1).mul(2))
        .add(a(1, 1))
        .sub(a(-1, -1))
        .sub(a(0, -1).mul(2))
        .sub(a(1, -1))
        .div(4);
      return vec4(dot(fx, fx), dot(fy, fy), dot(fx, fy), 1);
    })();
    const tensor = gaussianBlur(T.rtt(tensorNode, null, null, { resolutionScale: 0.5 }), null, 2);
    const paintNode = Fn(() => {
      const t = tensor.toVar();
      const E = t.x,
        G = t.y,
        F = t.z;
      const disc = sqrt(E.sub(G).mul(E.sub(G)).add(F.mul(F).mul(4)));
      const l1 = E.add(G).add(disc).mul(0.5),
        l2 = E.add(G).sub(disc).mul(0.5);
      const v = vec2(l1.sub(E), F.negate());
      const dir = select(length(v).greaterThan(1e-7), normalize(v), vec2(0, 1)).toVar();
      const A = select(l1.add(l2).greaterThan(1e-7), l1.sub(l2).div(l1.add(l2)), float(0));
      // (the stroke's size, in half-size pixels, grows with the picture, gently)
      const r = uBrush.mul(sqrt(max(uFull.y.div(1000), 1))).mul(0.5);
      const a = r.mul(clamp(A.mul(uStretch).add(1), 0.1, 2)),
        b = r.mul(clamp(float(1).div(A.mul(uStretch).add(1)), 0.1, 2));
      const cs = dir.x,
        sn = dir.y.negate();
      const mx = T.int(T.ceil(sqrt(a.mul(a).mul(cs).mul(cs).add(b.mul(b).mul(sn).mul(sn))))),
        my = T.int(T.ceil(sqrt(a.mul(a).mul(sn).mul(sn).add(b.mul(b).mul(cs).mul(cs)))));
      const zeta = float(1).div(r),
        zc = 0.58;
      const eta = zeta.add(Math.cos(zc)).div(Math.sin(zc) * Math.sin(zc));
      // (four sectors, or eight: ?sectors=8 looks the same here and costs half again)
      const SECT = num("sectors", 4) === 8 ? 8 : 4;
      const m = Array.from({ length: SECT }, () => vec4(0).toVar()),
        sq = Array.from({ length: SECT }, () => vec3(0).toVar());
      T.Loop({ start: my.negate(), end: my, condition: "<=", type: "int" }, { start: mx.negate(), end: mx, condition: "<=", type: "int" }, ({ i, j }: any) => {
        const ox = float(j),
          oy = float(i);
        const vx = ox.mul(cs).sub(oy.mul(sn)).mul(float(0.5).div(a)),
          vy = ox.mul(sn).add(oy.mul(cs)).mul(float(0.5).div(b));
        T.If(vx.mul(vx).add(vy.mul(vy)).lessThanEqual(0.25), () => {
          const c = at(vec2(ox, oy));
          const ws: N[] = [];
          const sect = (px: N, py: N, k0: number) => {
            const vxx = zeta.sub(eta.mul(px).mul(px)),
              vyy = zeta.sub(eta.mul(py).mul(py));
            const z0 = max(py.add(vxx), 0),
              z1 = max(px.negate().add(vyy), 0),
              z2 = max(py.negate().add(vxx), 0),
              z3 = max(px.add(vyy), 0);
            const st = SECT / 4;
            ws[k0] = z0.mul(z0);
            ws[k0 + st] = z1.mul(z1);
            ws[k0 + 2 * st] = z2.mul(z2);
            ws[k0 + 3 * st] = z3.mul(z3);
          };
          sect(vx, vy, 0);
          const h = Math.SQRT1_2;
          if (SECT === 8) sect(vx.sub(vy).mul(h), vx.add(vy).mul(h), 1);
          let sum: N = float(0);
          for (const w of ws) sum = sum.add(w);
          const g = T.exp(vx.mul(vx).add(vy.mul(vy)).mul(-3.125)).div(max(sum, 1e-6));
          for (let k = 0; k < SECT; k++) {
            const wk = ws[k].mul(g);
            m[k].addAssign(vec4(c.mul(wk), wk));
            sq[k].addAssign(c.mul(c).mul(wk));
          }
        });
      });
      const out = vec4(0).toVar();
      for (let k = 0; k < SECT; k++) {
        const n = max(m[k].w, 1e-5);
        const mean = m[k].rgb.div(n);
        const dev = abs(sq[k].div(n).sub(mean.mul(mean)));
        const s2 = dev.r.add(dev.g).add(dev.b);
        const w = float(1).div(pow(s2.mul(8000), 4).add(1));
        out.addAssign(vec4(mean.mul(w), w));
      }
      // (where every sector is uneven, about a speck, the weights are all tiny: divide by them as they are)
      const col = out.rgb.div(max(out.w, 1e-30)).toVar();
      // the bristles: streaks of noise laid along the stroke's way, and a little grain of the paper
      const px = uv0.div(texel);
      const along = dot(px, dir),
        across = dot(px, vec2(dir.y.negate(), dir.x));
      const streak = vnoise2(vec2(along.div(5), across.div(0.8))).sub(0.5);
      col.mulAssign(float(1).add(streak.mul(0.09).mul(A.mul(0.6).add(0.4))));
      return vec4(col, 1);
    })();
    const half = T.rtt(paintNode, null, null, { resolutionScale: 0.5 });
    // back up to full size: each pixel takes the painted colours of the four half-size pixels round it, each
    // the more as the picture there was the colour the picture is here; so an edge stays where it is, sharp
    return Fn(() => {
      const u = T.uv();
      const hp = uFull.mul(0.5);
      const p = u.mul(hp).sub(0.5);
      const i0 = floor(p),
        f = fract(p);
      const here = min(picture.sample(u).rgb, 1.5);
      const sum = vec3(0).toVar(),
        wsum = float(0).toVar();
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const q = i0.add(vec2(dx, dy)).add(0.5).div(hp);
        const bw = (dx ? f.x : f.x.oneMinus()).mul(dy ? f.y : f.y.oneMinus());
        const ref = min(picture.sample(q).rgb, 1.5);
        const d = here.sub(ref);
        const w = bw.mul(T.exp(dot(d, d).mul(-60))).add(bw.mul(1e-3));
        sum.addAssign(half.sample(q).rgb.mul(w));
        wsum.addAssign(w);
      }
      const col = sum.div(wsum).toVar();
      // a little grain of the paper, and a touch more colour, as paint has
      const grain = vnoise2(u.mul(uFull).div(2.2)).sub(0.5);
      col.mulAssign(grain.mul(0.035).add(1));
      const lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      return mix(vec3(lum), col, 1.04);
    })();
  })();
  pipe.outputNode = Fn(() => {
    const c = (painted ?? picture.rgb).add(glow.rgb.mul(uBloom.x)).toVar();
    // the corners fall off a little
    const q = screenUV.sub(0.5);
    c.mulAssign(float(1).sub(dot(q, q).mul(0.42)));
    // (what is brighter than paper rolls off instead of clipping)
    const over1 = max(c.sub(0.82), 0);
    c.assign(min(c, 0.82).add(over1.div(over1.mul(2.2).add(1)).mul(0.42)));
    return vec4(c, 1);
  })();

  // ---- the panel
  const state = { frame: 0, hold: -1, pause: false, ready: false, busy: false, ms: 0, off: {} as Record<string, boolean>, cpu: [0, 0], gpu: 0, view: null as null | ((t: number) => { pos: number[]; look: number[] }) };
  const gui = new GUI({ title: PAINT ? "portal: paint" : "portal: pond" });
  gui.close();
  gui.add(pick, "hair", Object.keys(HAIRS));
  gui.add(pick, "clouds", Object.keys(CLOUDS));
  gui.add(pick, "far").name("far doors");
  for (const k of Object.keys(look) as LookKey[]) gui.add(look, k, ...ranges[k]);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();
  const orbit = query.has("orbit") ? new OrbitControls(camera, canvas) : null;
  if (orbit) {
    camera.position.set(-8, 3, -6);
    orbit.target.set(0, 1.2, 0);
    orbit.enableDamping = true;
  }

  // her middle (between hips and head) seen from the eye, as tangents across and up; past about 60% of the half
  // width or height it is squeezed back in (L tanh(t / L): nearly nothing near the middle, smooth everywhere) and
  // the eye turned by the difference. Both the eye's path and her run are functions of the loop time, so the
  // turn is too, and the loop stays exact.
  const mid = new Vector3();
  const keepHerIn = () => {
    // not her hips and head themselves: they bob with every stride, and so did the eye. Her place on her line, at
    // the height their middle keeps on average (1.04 m) over the ground or the water (a soft max, no kink at the bank)
    const gx = girl.state.x,
      ground = heightJS(gx, 0);
    mid.set(gx, 0.5 * (ground + Math.sqrt(ground * ground + 0.01)) + 1.04, 0);
    camera.worldToLocal(mid);
    if (mid.z > -0.5) return;
    const ty = Math.tan((camera.fov * Math.PI) / 360),
      tx = ty * camera.aspect;
    const squeeze = (t: number, half: number) => {
      const L = half * FIT_KEEP;
      return Math.atan(t) - Math.atan(L * Math.tanh(t / L));
    };
    camera.rotateY(-squeeze(mid.x / -mid.z, tx));
    camera.rotateX(squeeze(mid.y / -mid.z, ty));
    camera.updateMatrixWorld();
  };
  const frame = (t: number) => {
    const u = ((t % 1) + 1) % 1;
    const c0 = performance.now();
    // the eye
    if (orbit) orbit.update();
    else {
      const c = state.view ? state.view(u) : null;
      const at = c ? { pos: new Vector3().fromArray(c.pos), look: new Vector3().fromArray(c.look) } : camAt(u);
      camera.position.copy(at.pos);
      camera.lookAt(at.look);
    }
    // the shots are framed for 16:9; a narrower window (a square film, a phone) opens the lens part of the way
    // back to that width and below turns the eye toward her when she nears its edge
    const aspect = width / tall,
      narrow = aspect < FIT_FROM;
    camera.fov = narrow ? (2 * Math.atan(Math.tan((look.fov * Math.PI) / 360) * (1 + (WIDE / aspect - 1) * FIT_OPEN)) * 180) / Math.PI : look.fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // her
    girl.update(u * 2, camera.position);
    if (narrow && !orbit) keepHerIn();
    const gx = girl.state.x;
    uHer.value.set(gx, Math.max(heightJS(gx, 0), 0), 0, 0);
    // the time of day the eye is in, from the side of the doors it is on; and how bright each time is to it, eased
    // over the metre either side of a door so that going through into the light is a glare that settles
    const cx = camera.position.x;
    uBase.value = worldOfX(cx);
    const kd = Math.round(cx / SPAN),
      ease = smoothJS(-1.1, 1.1, cx - kd * SPAN);
    const eyeNight = kd % 2 === 0 ? ease : 1 - ease;
    uExpo.value.set(1 + (look.expose - 1) * eyeNight, 0.86 + 0.14 * eyeNight, eyeNight, 0);
    const k0 = Math.round(camera.position.x / SPAN);
    const side = camera.position.x > k0 * SPAN ? 1 : -1;
    uDoors.value.set((k0 - side) * SPAN, k0 * SPAN, (k0 + side) * SPAN, (k0 + 2 * side) * SPAN); // (the light comes from the 2nd and 3rd)
    // her footfalls on the water: the last few of each foot
    {
      const secs = u * SECS,
        each = SECS / 2 / girl.cycles;
      let n = 0;
      for (const f of girl.footfalls) {
        const lastK = Math.floor(secs / each - f.phase);
        for (let j = 0; j < FEET / girl.footfalls.length; j++) {
          const when = (lastK - j + f.phase) * each;
          const x = X0 + SPEED * when + f.z,
            z = -f.x;
          uFeet.array[n++].set(x, z, secs - when, heightJS(x, z) < -0.012 ? 1 : 0);
        }
      }
    }
    dome.position.copy(camera.position);
    dome.updateMatrixWorld();
    uEye.value.copy(camera.position);
    uRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
    uUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    uLook.value.set(look.doorLight, look.air, look.motes, look.haze);
    uWater.value.set(look.rings, look.ripple, look.mirror, look.streak);
    uWind.value = look.wind;
    uSeeds.value = look.seeds;
    scene.getObjectsByProperty("name", "far").forEach((m) => (m.visible = pick.far));
    // the flock
    const F = state.off.egret ? null : flockAt(u);
    flock.forEach((f) => {
      f.place.visible = F !== null;
      if (!F) return;
      const side = new Vector3(-F.fwd.z, 0, F.fwd.x);
      f.place.position.copy(F.at).addScaledVector(F.fwd, -f.back).addScaledVector(side, f.side);
      f.place.position.y += f.lift + 0.25 * Math.sin(u * TAU * 3 + f.phase);
      f.place.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(F.fwd, new Vector3(0, 1, 0), new Vector3().crossVectors(F.fwd, new Vector3(0, 1, 0)).normalize()));
      f.place.scale.setScalar(f.size);
      if (!state.off.egretMove && f.poses) {
        if (beatTable) f.bird.play(beatTable, u * BEATS * TAU + f.phase);
        else f.bird.update(u * BEATS * TAU + f.phase, 1, u * 4 * TAU + f.phase);
      }
    });
    uHair.value = HAIRS[pick.hair as keyof typeof HAIRS] ?? 1;
    uCloud.value = CLOUDS[pick.clouds as keyof typeof CLOUDS] ?? 0;
    paintSky();
    uBloom.value.set(look.bloom, 0.6, look.bloomAt, 0);
    glow.threshold.value = look.bloomAt;
    uTime.value = u;
    // (parts left out for timing, by name; put back as they were after)
    const hidden = scene.children.filter((o) => o.visible && o.name !== "egret" && state.off[o.name]);
    hidden.forEach((o) => (o.visible = false));
    const c1 = performance.now();
    renderer.getDrawingBufferSize(uFull.value);
    pipe.render();
    hidden.forEach((o) => (o.visible = true));
    state.cpu = [c1 - c0, performance.now() - c1];
    state.frame++;
  };
  say("drawing");
  frame(0);
  state.ready = true;
  note?.remove();
  // (the loader lets go: the word fills, it fades over the picture, and is taken away after)
  loader?.style.setProperty("--p", "100%");
  setTimeout(() => loader?.classList.add("done"), 350);
  setTimeout(() => loader?.remove(), 1800);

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
    let js = 0,
      enc = 0,
      gpu = 0;
    for (let i = 0; i < n; i++) {
      frame(t);
      js += state.cpu[0];
      enc += state.cpu[1];
      await dev.queue.onSubmittedWorkDone();
      if (query.has("gpu")) gpu += (await renderer.resolveTimestampsAsync("render")) ?? 0;
    }
    state.pause = false;
    // (the page's own work and three's encoding, on the CPU; the card's passes, timed by the card)
    state.cpu = [js / n, enc / n];
    state.gpu = gpu / n;
    return (performance.now() - t1) / n;
  };
  Object.assign(window, { __portal: { look, pick, state, renderer, time, seconds: SECS, camera, orbit, girl, flock, camAt, heightJS, scene, pipe, mirror, refresh: () => 0, rebuild: () => 0 } });
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    tall = h;
    renderer.setPixelRatio(ratioFor(w, h));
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
