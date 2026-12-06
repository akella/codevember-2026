// Ways that only meet when he gets there. The ascent's man and clouds, but the stone is a frieze of separate pieces,
// flights and bridges, that streams past along the picture while he walks it the other way; the eye sways slowly from
// side to side, and each piece is so placed that it stands at the end of the one before only at one end of the sway:
// the moment he arrives there (plan.ts). He steps across and is, in fact, somewhere else.
//
// The clouds are the ascent's, put together and lit the same way; they keep their place while the stone goes through
// them, and the stone's shadow through them, worked out once for one period of the frieze, is read wherever it has
// got to.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as TSL from "three/tsl";
import {
  BoxGeometry,
  ConeGeometry,
  DataUtils,
  CylinderGeometry,
  LatheGeometry,
  BufferGeometry,
  Color,
  Data3DTexture,
  DirectionalLight,
  ExtrudeGeometry,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshStandardNodeMaterial,
  NearestFilter,
  NeutralToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  Quaternion,
  RedFormat,
  RenderTarget,
  RepeatWrapping,
  RenderPipeline,
  RGFormat,
  RGBAFormat,
  Vector4,
  Scene,
  Shape,
  ShapeGeometry,
  DataTexture,
  DoubleSide,
  BufferAttribute,
  SkinnedMesh,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { loadWalker, type Walker } from "../stairs/walker";
import { GAIN, type Compose, type Flow, type Light, type Place } from "../ascent/bake.worker";
import { makeLive, ROWS, type LiveIn } from "../ascent/live";
import { dimsOf, grid, sources, stack, stackLow, stackMax, toGrid, VIEW_T, wallAt, type V3 } from "../ascent/plan";
import { ALONG, boxes, basins, darks, DEEP, eyeWay, falls, flags, RILL, rills, roofs, hops, hopTurns, RISE, SWAY, TREAD, TURN, walls, way } from "./plan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
import { blueNoise } from "./blue";
import { ready as loaderReady, say as loaderSay } from "./loader";
const {
  Fn,
  uniformArray,
  int,
  rtt,
  vec2,
  vec3,
  vec4,
  float,
  uniform,
  texture3D,
  texture3DLevel,
  screenUV,
  screenCoordinate,
  Loop,
  Break,
  If,
  pass,
  mix,
  smoothstep,
  sqrt,
  exp,
  max,
  min,
  dot,
  positionWorld,
  normalWorld,
  positionLocal,
  normalLocal,
  positionView,
  viewZToOrthographicDepth,
  fract,
  floor,
  abs,
  fwidth,
  select,
} = T;

const deg = Math.PI / 180;
const look = {
  // the clouds
  seed: 3,
  deck: -10.5, // where the low ones' bases are
  size: 1.3, // of all of them
  tall: 1.1, // stretched upward
  edge0: 0.08, // their density from the files': nothing below this,
  edge1: 0.9, // all of it above this
  clear: 1.5, // m about his way with no cloud at all,
  clearTo: 3.4, // m at which they are whole again
  behind: 2.2, // how much nearer they may come behind him than in front
  wear: 0.1, // how far the small cells eat into their edges
  wearSize: 3.6, // m those repeat over
  fine: 0, // a second, finer size of them, of the first
  drift: 1, // repeats they drift by in a lap (whole, or the loop shows)
  own: 0.3, // how much of the clouds' own fine cells is read (0: only the block they are put together in)
  veil: 2.2, // how see-through their rims are: 1 none, 3 a lot (the cores stay thick)
  thick: 10, // 1/m at their densest
  // their light
  hold: 7, // how strongly they hold light in: 1/m, for the light that is worked out (apart from how thick they look)
  under: 0.8, // light from the clouds below the picture, of the sky's
  stoneWhite: 0.6, // what the stone throws back
  rounds: 64,
  dirs: 24,
  sunTurn: -35,
  sunHeight: 55,
  sun: 3.5,
  sky: 1.6,
  shade: 0.9, // how hard the clouds' own shadow is, 1/m of cloud,
  crisp: 2.2, // and the same for the last metre and a half before the light gets there
  crease: 0.25, // how much darker the scattered light is in their creases
  direct: 1, // the sun's own light in the clouds,
  scatter: 1.5,
  ambient: 1.0, // light the clouds have anyway, of the open sky's
  sink: 0.75, // how far what is deep below goes into the sky's colour // and what has been about in them
  bounce: 0.45, // the scattered light on the stone
  reach: 0.45, // m off a face that it is read at
  // the picture
  cloudScale: window.devicePixelRatio > 1.4 ? 0.5 : 1, // the clouds' picture, of the whole (set at load; ?clouds=)
  turn: 0, // degrees the eye is turned about the upright, away from the diagonal (drag; double click to go back)
  tilt: 0, // degrees it is raised above the diagonal's own 35.3 (drag)
  phase: 0.6, // how much more a cloud gives toward the eye looking into the sun than away from it (none on the diagonal)
  breathe: 1, // the clouds come and go: each forms, is whole at its own place, and thins away, once a lap
  wind: 0.3, // m/s they are carried meanwhile
  windTurn: 0, // which way, degrees from across the picture
  around: 1, // how far the clouds go round the stone and not through it (0: straight through)
  away: 0.9, // how much the clouds thin close to the stone (it keeps a little air about itself),
  awayTo: 1.8, // and how far from it they are whole again, m
  nook: 0.7, // how much darker the stone is where other stone stands close by
  aroundFar: 2, // m: the furthest a cloud is taken aside
  aroundLate: 0.6, // m: the furthest it is held back at a face (more smears it along the stone)
  aroundPull: 0.25, // how fast the reading place may change from cell to cell (more draws clouds out into streaks)
  sway: 1, // how far the eye sways, of what the stone is laid out for (at anything else the pieces do not meet)
  follow: 0.75, // how much of his drifting about the picture the eye goes with
  view: 11.5, // half its height, m
  across: 0, // its middle: m to the right,
  height: 0.6, // and up
  step: 0.12, // m a step of the march in cloud (0.08 before the clouds were gathered over frames: as good, a sixth dearer)
  stepThin: 2, // how many times longer in thin cloud (the thickest is stepped at `step`)
  stepAir: 1.2, // and, of `step`, in the clear air close about a cloud: this to 1.75 times this
  ask: 2, // of the clouds' edge: where what is stored is below it, their own fine cells are not asked
  even: 1, // a sample counted over the stride behind it (0: over the one ahead, as it was: edges fatter by a step)
  gather: 1, // the clouds' picture gathered over frames: each ray starts at another place in its step every frame
  govern: 1, // the picture made smaller where a frame's work does not fit the screen's beat, and 60 a second at most
  half: 1, // every other ray of the clouds sent each frame, the rest kept from the frames before
  held: 1, // what is kept of the frames before held to within what this frame found about each ray (0: not)
  fresh: 0.2, // of that picture, what a frame adds (1: nothing kept)
  blue: 1, // where a ray starts in its step, from a tile of blue noise (0: white, as it was)
  haze: 0.7,
  hazeFrom: 2,
  hazeTo: 30,
  mono: 0.9, // how far toward one blue-grey (deeper blue in the shadows, near white in the lights)
  paint: 1, // the insides of the arches painted red
  arch: 1, // that paint lit from behind through each arch, with the arch's own shadow in it (0: one flat glow)
  colour: 1, // how far what is warm (him, the flags) keeps its own colour out of that
  lift: 0.1, // a veil of the sky's colour over everything: nothing is darker than this lets it be
  back: 1, // soft clouds painted on the sky behind, where there would be none
  expose: 1,
  joints: 0.1, // the lines between the blocks
  // him
  walk: 1.25,
  stride: 1.25, // m a cycle on the level
  lean: 7,
  stance: 0.05,
};

// Two lights. Day: the sun high in front, everything one blue-grey. Dusk: the sun low behind the stone and a little to
// the right, warm; the shade violet; lamps lit behind the doors and windows. Each is colours, and what of the look's
// numbers goes with them (?light=day; the panel has both)
type Rgb = [number, number, number];
const LIGHTS = {
  day: {
    sun: [1.0, 0.97, 0.93] as Rgb,
    sky: [0.56, 0.72, 1.0] as Rgb,
    lo: [0.62, 0.88, 1.24] as Rgb, // the one hue: in the shadows,
    hi: [0.94, 1.0, 1.05] as Rgb, // and in the lights
    veil: [0.55, 0.7, 0.87] as Rgb,
    skyLow: [0.6, 0.71, 0.83] as Rgb,
    skyHigh: [0.42, 0.56, 0.74] as Rgb,
    puffLo: [0.7, 0.79, 0.89] as Rgb,
    puffHi: [0.93, 0.96, 1.0] as Rgb,
    stone: [0.5, 0.56, 0.66] as Rgb,
    rim: [0.2, 0.235, 0.3] as Rgb, // the channels' edges
    glow: [0, 0, 0] as Rgb, // the lamps within
    arch: 0.3, // the light through the arches on their paint
    halo: 0, // the sun's own glow in the sky behind
    look: { sunTurn: -35, sunHeight: 55, sun: 3.5, sky: 1.6, mono: 0.9, lift: 0.1, ambient: 1.0, phase: 0.6, bounce: 0.45 },
  },
  dusk: {
    sun: [1.0, 0.62, 0.38] as Rgb,
    sky: [0.5, 0.52, 0.86] as Rgb,
    lo: [0.72, 0.68, 1.0] as Rgb,
    hi: [1.06, 0.97, 0.9] as Rgb,
    veil: [0.62, 0.56, 0.7] as Rgb,
    skyLow: [0.98, 0.76, 0.66] as Rgb,
    skyHigh: [0.46, 0.47, 0.68] as Rgb,
    puffLo: [0.62, 0.56, 0.68] as Rgb,
    puffHi: [1.0, 0.84, 0.74] as Rgb,
    stone: [0.58, 0.57, 0.6] as Rgb,
    rim: [0.8, 0.56, 0.2] as Rgb,
    glow: [1.0, 0.42, 0.11] as Rgb,
    arch: 1,
    halo: 1,
    look: { sunTurn: -160, sunHeight: 22, sun: 6, sky: 1.3, mono: 0.3, lift: 0.08, ambient: 1.0, phase: 0.6, bounce: 0.45 },
  },
};
const lightNow = { name: (new URLSearchParams(location.search).get("light") === "day" ? "day" : "dusk") as keyof typeof LIGHTS };
let light = LIGHTS[lightNow.name];
Object.assign(look, light.look);

{
  const q = new URLSearchParams(location.search).get("clouds");
  if (q) look.cloudScale = +q;
}
// the clouds moving, their light kept up with them on the card (?live=0: as worked out once at the start, still)
const LIVE = new URLSearchParams(location.search).get("live") !== "0";
const AROUND = LIVE && new URLSearchParams(location.search).get("around") !== "0"; // (the wind going round the stone)
const IN_LIGHT = new URLSearchParams(location.search).get("stone") !== "0"; // (the stone in the clouds' light: it shades them and throws light back)
const frac = (x: number) => x - Math.floor(x);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const VIEW0 = look.view;
const COPIES = [-2, -1, 0, 1, 2]; // periods of the frieze that are drawn

const walker = await loadWalker();
const chaserW = await loadWalker();

// ---- the stone ----
function stoneGeometry() {
  const parts: BufferGeometry[] = [];
  for (const b of boxes) {
    // (each a hair wider than it is: where two meet edge to edge, a line of sky showed between them)
    const g = new BoxGeometry(b[3] - b[0] + 0.004, b[4] - b[1], b[5] - b[2] + 0.004).toNonIndexed();
    g.translate((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    g.setAttribute("paint", new BufferAttribute(new Float32Array(g.attributes.position.count), 1));
    g.setAttribute("arch", new BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4));
    parts.push(g);
  }
  walls.forEach((w) => {
    const sh = new Shape();
    sh.moveTo(w.a0, DEEP);
    for (const ar of [...w.arches].sort((a, b) => a.c - b.c)) {
      sh.lineTo(ar.c - ar.hw, DEEP);
      sh.lineTo(ar.c - ar.hw, ar.spring);
      sh.absarc(ar.c, ar.spring, ar.hw, Math.PI, 0, true);
      sh.lineTo(ar.c + ar.hw, DEEP);
    }
    sh.lineTo(w.a1, DEEP);
    sh.lineTo(w.a1, w.top);
    sh.lineTo(w.a0, w.top);
    sh.closePath();
    const g = new ExtrudeGeometry(sh, { depth: w.b1 - w.b0, bevelEnabled: false, curveSegments: 28 });
    {
      // (what of it is the inside of an arch: of its sides, not its top nor its two ends)
      const [P, N] = [g.attributes.position, g.attributes.normal];
      const paint = new Float32Array(P.count);
      // (and where in its arch each point of that is: across from the arch's middle, up from where it springs, in
      // from the wall's far face, with the arch's half width. All but the last run straight across a face, so the
      // light worked out from them at a pixel is the light at that pixel)
      const arch = new Float32Array(P.count * 4);
      const thick = w.b1 - w.b0;
      for (let i = 0; i < P.count; i++) {
        const side = Math.abs(N.getZ(i)) < 0.5;
        const top = P.getY(i) > w.top - 1e-3 && N.getY(i) > 0.9;
        const end = (Math.abs(P.getX(i) - w.a0) < 1e-3 || Math.abs(P.getX(i) - w.a1) < 1e-3) && Math.abs(N.getX(i)) > 0.9;
        paint[i] = side && !top && !end ? 1 : 0;
        const ar = w.arches.reduce((best, a) => (Math.abs(P.getX(i) - a.c) - a.hw < Math.abs(P.getX(i) - best.c) - best.hw ? a : best));
        arch.set([P.getX(i) - ar.c, P.getY(i) - ar.spring, w.along === "x" ? P.getZ(i) : thick - P.getZ(i), ar.hw], 4 * i);
      }
      g.setAttribute("paint", new BufferAttribute(paint, 1));
      g.setAttribute("arch", new BufferAttribute(arch, 4));
    }
    if (w.along === "x") g.translate(0, 0, w.b0);
    else {
      g.rotateY(-Math.PI / 2);
      g.translate(w.b1, 0, 0);
    }
    parts.push(g);
  });
  const all = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return all;
}

// ---- the clouds: where each goes, in the turned grid (across, up, toward the eye) ----
function clouds(): Place[] {
  let s = look.seed * 7919 + 13;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const out: Place[] = [];
  const put = (u: number, y: number, w: number, wide: number, j = 1.5) =>
    out.push({
      vol: Math.floor(rnd() * 6),
      at: [u + (rnd() - 0.5) * 2 * j, y + (rnd() - 0.5) * j, w + (rnd() - 0.5) * 2 * j],
      wide: wide * look.size * (0.9 + 0.25 * rnd()),
      turn: rnd() * 6.283,
      tall: look.tall * (0.9 + 0.3 * rnd()),
    });
  // a floor of them, low
  for (const w of [-21, -12, -3, 6]) for (const u of [-11.5, -1, 9.5]) put(u + (w % 2 ? 3 : 0), look.deck, w, 17, 2.5);
  // and the ones that come up about the frieze
  put(-10.5, -4, -12, 12);
  put(10, -4.5, -11, 12);
  put(0, -5.5, -15.5, 12);
  put(-9, -5.5, 3, 11);
  put(9.5, -6, 4, 11.5);
  put(0.5, -6.5, -4.5, 10);
  put(-6.5, 5.5, -19.5, 7.5, 1); // high, behind
  put(7, 3.5, -18, 7, 1);
  return out;
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  // (?profile: the card's own timers kept; ?aa=0: without the smoothing of edges; both for measuring with)
  const PROFILE = new URLSearchParams(location.search).has("profile");
  // (?count: the clouds' picture holds, in place of the clouds, how many times each ray did what: __ana.count())
  const COUNT = new URLSearchParams(location.search).has("count");
  const renderer = new WebGPURenderer({ canvas, antialias: new URLSearchParams(location.search).get("aa") !== "0", trackTimestamp: PROFILE });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  // The governor (look.govern, ?govern=0): what a frame's work takes is measured, and where it does not fit the
  // screen's beat, less of the picture is worked out: fewer rays of the clouds first, which are soft and show it
  // least, then fewer pixels of everything. Given back when there is time to spare. On a screen that beats faster
  // than 60 times a second only every second (third...) beat is drawn, so that the pace is even.
  const gov = {
    q: 1, // of the picture's work, what is done
    rays: 1, // of that: of the clouds' rays
    lin: 1, // and of the screen's pixel ratio
    ms: 0, // from a frame's start to the card having done with it, ms (it does not go under 10 or so: of use
    // only to see that the card is behind)
    beat: 1000 / 60, // the screen's own beat, ms
    every: 1, // drawn every so many beats
    fps: 60, // frames the card got through in the last half second, a second
    drawn: 0,
    done: 0,
    gaps: [] as number[], // between one frame being done with and the next
    work: [] as number[],
    settle: 0, // half seconds left alone after a change
    calm: 0, // half seconds in a row with every frame in time
    good: 1, // what it was before it was last raised
    raised: 0, // half seconds a raise is still watched for
    top: 2, // what was last found to be too much
    rest: 0, // half seconds until that is tried again
    patience: 20,
    steady: 0, // half seconds in time with all of the picture
    log: [] as (number | string)[][],
  };
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();

  const scene = new Scene();
  const cam = new OrthographicCamera(-1, 1, 1, -1, 1, 160);

  // ---- the blocks of numbers the worker fills ----
  const vol = (dims: V3, ch: 1 | 2 | 4, halfFloat = false, nearest = false) => {
    const n = dims[0] * dims[1] * dims[2] * ch;
    const t = new Data3DTexture(halfFloat ? new Uint16Array(n) : new Uint8Array(n), dims[0], dims[1], dims[2]);
    t.format = ch === 1 ? RedFormat : ch === 2 ? RGFormat : RGBAFormat;
    t.type = halfFloat ? HalfFloatType : UnsignedByteType;
    t.minFilter = t.magFilter = nearest ? NearestFilter : LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return t;
  };
  const densTex = vol(dimsOf(grid.cell), 1);
  const skipTex = vol(dimsOf(grid.light), 1, false, true);
  const whoTex = vol(dimsOf(grid.light), 4, false, true); // which clouds reach a cell
  const maskTex = vol(dimsOf(grid.light), 1); // where they may be
  const srcTex = vol(stack.size, 1); // the clouds' own files, stacked
  const MOST = 44;
  const their = Array.from({ length: ROWS * MOST }, () => new Vector4()); // each cloud's place: four rows
  const uTheir = uniformArray(their);
  const sunTex = vol(dimsOf(grid.sun), 2);
  const lightTex = vol(dimsOf(grid.light), 2, true);
  const srcLow = vol(stackLow.size, 1); // the files, coarser
  const srcMax = vol(stackMax.size, 1);
  const stoneTex = vol(dimsOf(grid.light), 4, false, true); // the stone in the light's cells
  // (filled in further down, before it is first used)
  const flowTex = vol(dimsOf(grid.light), 4, true); // the wind round the stone: how far aside to read the clouds
  flowTex.wrapS = RepeatWrapping;
  // the frieze's own shadow through the air, one period of it; and how far along it has slid, of a period
  const stoneSun = vol(dimsOf(grid.sun), 1);
  (stoneSun.image.data as Uint8Array).fill(255);
  stoneSun.wrapS = RepeatWrapping;
  const uSlide = uniform(0);
  stoneTex.minFilter = stoneTex.magFilter = LinearFilter;
  stoneTex.wrapS = RepeatWrapping;
  // the air the stone keeps about itself: how much less cloud there is close to it
  const haloTex = vol(dimsOf(grid.light), 1);
  haloTex.wrapS = RepeatWrapping;
  const uAway = uniform(new Vector3(look.away, 0.25, look.awayTo));
  const liveIn = { renderer, most: MOST, uTheir, srcLow, srcMax, maskTex, stoneTex, sunTex, flowTex, around: AROUND, stoneSun, uSlide, halo: haloTex, uAway } as LiveIn;
  const live = makeLive(liveIn);
  const densR = LIVE ? live.dens : densTex;
  const skipR = LIVE ? live.skip : skipTex;
  const whoR = LIVE ? live.who : whoTex;
  const who2R = LIVE ? live.who2 : null; // (the next four, where clouds crowd)
  const lightR = LIVE ? live.light : lightTex;
  // how much cloud the sun came through to a place, m
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cloudToSun = (uvw: any, level = true) => {
    if (LIVE) return level ? texture3DLevel(live.tau, uvw, 0).r : texture3D(live.tau, uvw).r;
    const r = level ? texture3DLevel(sunTex, uvw, 0).r : texture3D(sunTex, uvw).r;
    return r.mul(r).mul(16);
  };

  // something small to wear the clouds' edges with: cells within cells, repeating
  const NN = 64;
  const noiseTex = (() => {
    const d = new Uint8Array(NN * NN * NN);
    let s = 12345;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const layers = [4, 9].map((c) => ({ c, pts: Float32Array.from({ length: c * c * c * 3 }, rnd) }));
    for (let k = 0; k < NN; k++)
      for (let j = 0; j < NN; j++)
        for (let i = 0; i < NN; i++) {
          let v = 0;
          layers.forEach(({ c, pts }, li) => {
            const x = ((i + 0.5) / NN) * c;
            const y = ((j + 0.5) / NN) * c;
            const z = ((k + 0.5) / NN) * c;
            let best = 9;
            for (let dz = -1; dz <= 1; dz++)
              for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                  const cx = Math.floor(x) + dx;
                  const cy = Math.floor(y) + dy;
                  const cz = Math.floor(z) + dz;
                  const o = (((((cz % c) + c) % c) * c + (((cy % c) + c) % c)) * c + (((cx % c) + c) % c)) * 3;
                  best = Math.min(best, (cx + pts[o] - x) ** 2 + (cy + pts[o + 1] - y) ** 2 + (cz + pts[o + 2] - z) ** 2);
                }
            v += (li ? 0.38 : 0.62) * Math.min(1, Math.sqrt(best));
          });
          d[(k * NN + j) * NN + i] = Math.round(255 * v);
        }
    const t = new Data3DTexture(d, NN, NN, NN);
    t.format = RedFormat;
    t.type = UnsignedByteType;
    t.minFilter = t.magFilter = LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return t;
  })();

  const Q = Math.SQRT1_2;
  const gmin = vec3(...grid.min);
  const gsize = vec3(...grid.size);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toG = (p: any) => vec3(p.x.sub(p.z).mul(Q), p.y, p.x.add(p.z).mul(Q));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const uvwOf = (p: any) => toG(p).sub(gmin).div(gsize);

  const uSun = uniform(new Vector3(1, 1, 1));
  const uSky = uniform(new Vector3(1, 1, 1));
  const uBounce = uniform(look.bounce);
  const uReach = uniform(look.reach);
  const uJoints = uniform(look.joints);
  const uShade = uniform(look.shade);
  const uHopOff = uniform(new Vector3());
  const uHopMix = uniform(0);
  const uPull = uniform(0); // m nearer the eye he is drawn than he is
  const uPullC = uniform(0); // (and the one who comes after him)
  const uColour = uniform(look.colour);
  // the gap he is at: where his way crosses it and how high, and which way is over it (for what his shadow does there)
  const uJoinP = uniform(new Vector3());
  const uJoinD = uniform(new Vector2(1, 0));
  const uShadeDir = uniform(new Vector2()); // how far along the ground a shadow lies, for each metre up
  // the light's colours (LIGHTS)
  const uToneLo = uniform(new Vector3());
  const uToneHi = uniform(new Vector3());
  const uVeilC = uniform(new Vector3());
  const uSkyLow = uniform(new Vector3());
  const uSkyHigh = uniform(new Vector3());
  const uPuffLo = uniform(new Vector3());
  const uPuffHi = uniform(new Vector3());
  const uStoneC = uniform(new Vector3(0.5, 0.56, 0.66));
  const uRimC = uniform(new Vector3());
  const uGlow = uniform(new Vector3());
  const uHalo = uniform(new Vector3()); // where in the picture the sun's glow is, and how much of it
  const uPaint = uniform(look.paint);
  const uArch = uniform(new Vector2(look.arch, 1)); // the arches' paint lit from behind: how much, and how strong this light has it
  const uFlag = uniform(new Vector3()); // the lap so far, and the flags' waves in a lap
  const uFlagDir = uniform(new Vector3(1, 0, 0)); // the way the air goes past the stone
  const uNearD = uniform(1);
  const uFarD = uniform(160);

  // what a material has besides the sun: the scattered light read a little off its face; and the sun on it dimmed by
  // the clouds it came through
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lit = (m: MeshLambertNodeMaterial | MeshStandardNodeMaterial, albedo: any, hop = false) => {
    m.colorNode = albedo;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const around = (p: any) => {
      const l = texture3D(lightR, uvwOf(p));
      return uSun.mul(l.r).add(uSky.mul(l.g));
    };
    const p = positionWorld.add(normalWorld.mul(uReach));
    const ind = hop ? mix(around(p), around(p.add(uHopOff)), uHopMix) : around(p);
    m.emissiveNode = albedo.mul(ind).mul(uBounce.div(Math.PI));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const through = (q: any) => {
      return exp(cloudToSun(uvwOf(q), false).mul(uShade).negate());
    };
    const ps = positionWorld.add(normalWorld.mul(0.15));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    m.receivedShadowNode = Fn(([shadow]: any[]) => shadow.mul(hop ? mix(through(ps), through(ps.add(uHopOff)), uHopMix) : through(ps)));
  };

  // the stone: pale, in courses, each block a shade of its own (drawn in the frieze's own frame: it goes with it)
  const stone = new MeshLambertNodeMaterial();
  lit(
    stone,
    Fn(() => {
      const p = positionLocal;
      const n = abs(normalLocal);
      const top = n.y.greaterThan(0.5);
      const alongX = n.z.greaterThan(0.5);
      // on a wall: courses 0.3 high, blocks 0.6 long, every other course shifted half a block; on top: 0.6 squares
      const a = select(top, p.x, select(alongX, p.x, p.z)).add(0.0007);
      const b = select(top, p.z, p.y).add(0.0007);
      const course = floor(b.div(select(top, 0.6, 0.3)));
      const shift = select(top, 0.0, fract(course.mul(0.5)).mul(0.6));
      const cell = vec2(floor(a.add(shift).div(0.6)), course);
      const fa = fract(a.add(shift).div(0.6)).mul(0.6);
      const fb = fract(b.div(select(top, 0.6, 0.3))).mul(select(top, 0.6, 0.3));
      const da = min(fa, float(0.6).sub(fa));
      const db = min(fb, select(top, 0.6, 0.3).sub(fb));
      const wa = max(fwidth(a), 0.004);
      const wb = max(fwidth(b), 0.004);
      const line = max(
        float(1)
          .sub(smoothstep(0.0, wa.mul(1.2), da))
          .mul(float(0.012).div(wa).min(1.0)),
        float(1)
          .sub(smoothstep(0.0, wb.mul(1.2), db))
          .mul(float(0.012).div(wb).min(1.0)),
      );
      const h = fract(dot(cell, vec2(127.1, 311.7)).sin().mul(43758.5453));
      // (the insides of the arches are painted)
      const base = mix(uStoneC, vec3(0.5, 0.085, 0.06), T.attribute("paint", "float").mul(uPaint)).mul(mix(0.94, 1.05, h));
      return base.mul(float(1).sub(line.mul(uJoints)));
    })(),
  );
  // (and what stands close by shuts off some of the sky: from how far the nearest stone is from a point a little way
  // off the face, near and further, read in the stone's own frame)
  const uNook = uniform(look.nook);
  {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const open = (h: number): any => smoothstep(0.1, 0.8, texture3D(haloTex, uvwOf(positionWorld.add(normalWorld.mul(h))).add(vec3(uSlide, 0, 0))).r.mul(4 / h));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    stone.emissiveNode = (stone.emissiveNode as any).mul(mix(1.0, open(0.9).mul(open(2.2)).sqrt(), uNook));
    // the lamps within: their light out of each door over the floor before it, and a little on the paint of the arches
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let lamp: any = T.attribute("paint", "float")
      .mul(uPaint)
      .mul(float(0.3).mul(float(1).sub(uArch.x)));
    for (const d of darks.filter((e, i, all) => !e.arch && all.findIndex((o) => !o.arch && o.x === e.x) === i)) {
      const q = positionLocal.sub(vec3(d.x, d.y0 + 0.3, d.z + 0.75));
      lamp = lamp.add(exp(dot(q, q).div(-1.7)).mul(1.3));
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    stone.emissiveNode = (stone.emissiveNode as any).add((stone.colorNode as any).mul(uGlow).mul(lamp));
    // The paint of the arches, lit from behind (look.arch; at 0 it is the flat glow above, as it was). A light comes
    // through each arch from the wall's far side, from high up and a little from the eye's side, so that it falls
    // on the jamb we see: strongest at the far edge and going down toward the near one, deeper red up under the
    // crown, and cut by the arch's own far edge, whose shadow comes down the jamb aslant and softer the further in.
    // All of it from where the point is in its arch (stoneGeometry): no shadow map is as fine as this.
    {
      const A = T.attribute("arch", "vec4");
      const [ax, ay, sIn, hw] = [A.x, A.y, A.z, A.w];
      const [LA, LY] = [0.55, 1.25]; // the light, for each metre it comes through the wall: across, and down
      const upA = max(ay, 0.0);
      const r = max(sqrt(ax.mul(ax).add(upA.mul(upA))), 0.001);
      // (how squarely the paint faces it: the jamb on the eye's side does, the crown has its back to it)
      const faces = max(
        ax
          .negate()
          .mul(LA)
          .add(upA.negate().mul(LY))
          .div(r)
          .div(Math.hypot(LA, LY, 1)),
        0.0,
      );
      // (back along the light to the wall's far face: is that inside the arch's outline?)
      const ea = ax.add(sIn.mul(LA));
      const ey = max(ay.add(sIn.mul(LY)), 0.0);
      const inside = hw.sub(sqrt(ea.mul(ea).add(ey.mul(ey))));
      const soft = sIn.mul(0.16).add(0.025);
      const direct = faces.mul(smoothstep(soft.negate(), soft, inside)).mul(exp(sIn.div(-1.6)).mul(0.5).add(0.5));
      // (and what of it is about in the arch without falling on anything first: most at the far edge, least up
      // under the crown)
      const low = smoothstep(-0.1, 1.5, hw.sub(ay));
      const about = exp(sIn.div(-0.5)).mul(low.mul(0.7).add(0.3));
      const I = about.mul(0.5).add(direct.mul(1.7)).add(0.15);
      // (red where there is little of it, orange and then pale where there is a lot)
      const hue = mix(vec3(0.62, 0.075, 0.04), vec3(1.0, 0.5, 0.19), smoothstep(0.3, 1.7, I));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      stone.emissiveNode = (stone.emissiveNode as any).add(hue.mul(I).mul(T.attribute("paint", "float")).mul(uPaint).mul(uArch.x).mul(uArch.y));
    }
  }
  // ---- water (plan.ts): in a channel beside his way, and over every edge that channel comes to, down into the
  // clouds. A fall is a ribbon along the way a thing thrown off the lip would fall, its streaks a tiling noise read by how long the water there has been
  // falling less the clock: so they speed up as they drop, and a whole number of tiles goes by in a lap ----
  const FALL_G = 6;
  const uFall = uniform(new Vector3()); // the lap's seconds gone, and tiles a second for the two layers of streaks
  const uRun = uniform(new Vector2()); // tiles a second in the channels
  const fallTex = (() => {
    const [W, H] = [64, 256];
    const hash = (i: number, j: number, sd: number) => {
      const v = Math.sin(i * 127.1 + j * 311.7 + sd * 74.7) * 43758.5453;
      return v - Math.floor(v);
    };
    // (cx by cy cells across the whole picture, wrapping)
    const val = (u: number, v: number, cx: number, cy: number, sd: number) => {
      const [x, y] = [u * cx, v * cy];
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [sstep(0, 1, x - i), sstep(0, 1, y - j)];
      const at = (a: number, b: number) => hash((i + a) % cx, (j + b) % cy, sd);
      return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
    };
    const d = new Uint8Array(W * H * 4);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const [u, v] = [i / W, j / H];
        const o = 4 * (j * W + i);
        d[o] = 255 * (0.55 * val(u, v, 16, 5, 1) + 0.3 * val(u, v, 32, 11, 2) + 0.15 * val(u, v, 64, 24, 3)); // long streaks
        d[o + 1] = 255 * (0.6 * val(u, v, 8, 12, 4) + 0.4 * val(u, v, 16, 28, 5)); // lumps: where it tears
        d[o + 3] = 255;
      }
    const t = new DataTexture(d, W, H, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.magFilter = t.minFilter = LinearFilter;
    t.needsUpdate = true;
    return t;
  })();
  const fallGeos = falls.map((f) => {
    const [NS, NC] = [56, 6];
    const tMax = Math.sqrt((2 * (f.y - DEEP)) / FALL_G);
    const pos = new Float32Array((NS + 1) * (NC + 1) * 3);
    const uvs = new Float32Array((NS + 1) * (NC + 1) * 2);
    const idx: number[] = [];
    for (let a = 0; a <= NS; a++) {
      const tf = tMax * (a / NS) ** 1.5;
      for (let b = 0; b <= NC; b++) {
        const u = (2 * b) / NC - 1;
        const o = a * (NC + 1) + b;
        const side = (u * f.wide * (1 + 0.45 * tf)) / 2;
        // (it leaves the lip at the speed it ran in the channel, and bellies a little)
        const out = -0.04 + 1.3 * tf + 0.1 * (1 - u * u) * Math.min(1, tf * 3);
        pos[3 * o] = f.x + (f.out === "x" ? out : side);
        pos[3 * o + 1] = f.y + 0.014 - 0.5 * FALL_G * tf * tf;
        pos[3 * o + 2] = f.z + (f.out === "x" ? side : out);
        uvs[2 * o] = u;
        uvs[2 * o + 1] = tf;
        if (a < NS && b < NC) idx.push(o, o + NC + 1, o + 1, o + 1, o + NC + 1, o + NC + 2);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("uv", new BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  });
  // The channels: flat ribbons a hair off the stone, a dark rim to each side for the channel's walls (nothing is cut
  // into the stone). Across: -1..1; along: m the water has run, read less the clock like the falls
  const rillGeo = (() => {
    const pos: number[] = [];
    const nor: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const half = RILL.wide / 2 + 0.05;
    const quad = (c: number[][], n: V3, uv: number[][]) => {
      const o = pos.length / 3;
      for (let k = 0; k < 4; k++) {
        pos.push(c[k][0], c[k][1], c[k][2]);
        nor.push(...n);
        uvs.push(uv[k][0], uv[k][1]);
      }
      // (wound so that it faces the way its normal does: the sun is on it)
      const e = [0, 1, 2].map((k) => c[1][k] - c[0][k]);
      const f = [0, 1, 2].map((k) => c[2][k] - c[0][k]);
      const faces = (e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] > 0;
      if (faces) idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      else idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
    };
    rills.forEach((line, r) => {
      const lift = 0.012 + 0.003 * (r % 4);
      let run = 0;
      for (let k = 0; k + 1 < line.length; k++) {
        const [a, b] = [line[k], line[k + 1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (len < 1e-6) continue;
        // (a riser: across is x and it faces the eye; else across is the level way square to the run)
        const riser = Math.abs(b[1] - a[1]) > 1e-6;
        const alongX = Math.abs(b[0] - a[0]) > 1e-6;
        const w: V3 = riser || !alongX ? [half, 0, 0] : [0, 0, half];
        const n: V3 = riser ? [0, 0, 1] : [0, 1, 0];
        const at = (p: V3, sg: number) => [p[0] + sg * w[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + sg * w[2] + n[2] * lift];
        quad([at(a, -1), at(a, 1), at(b, 1), at(b, -1)], n, [
          [-1, run],
          [1, run],
          [1, run + len],
          [-1, run + len],
        ]);
        run += len;
      }
    });
    // (a basin: a square it wells up in, read by how far from its middle)
    for (const c of basins) {
      const [N, hb] = [6, 0.46];
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const corner = (a: number, b: number) => {
            const [dx, dz] = [((2 * a) / N - 1) * hb, ((2 * b) / N - 1) * hb];
            return { p: [c[0] + dx, c[1] + 0.024, c[2] + dz], uv: [(Math.max(Math.abs(dx), Math.abs(dz)) / hb) * 0.97, Math.hypot(dx, dz)] };
          };
          const q = [corner(i, j), corner(i, j + 1), corner(i + 1, j + 1), corner(i + 1, j)];
          quad(
            q.map((v) => v.p),
            [0, 1, 0],
            q.map((v) => v.uv),
          );
        }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
    g.setIndex(idx);
    return g;
  })();
  const rill = new MeshLambertNodeMaterial({ side: DoubleSide });
  {
    const fu = T.uv();
    // (long thin streaks, at some 1.2 m a second)
    const a = T.texture(fallTex, vec2(fu.x.mul(0.14), fu.y.mul(0.2).sub(uFall.x.mul(uRun.x))));
    const b = T.texture(fallTex, vec2(fu.x.mul(0.1).add(0.37), fu.y.mul(0.15).sub(uFall.x.mul(uRun.y)).add(0.5)));
    const streak = a.r.mul(0.6).add(b.r.mul(0.4));
    // (white on the risers, where it falls a step; in streaks where it runs)
    const white = smoothstep(0.5, 0.6, streak.add(abs(normalLocal.z).mul(0.2)));
    const wet = mix(vec3(0.2, 0.34, 0.54), vec3(0.86, 0.92, 1.0), white.mul(0.75));
    lit(rill, mix(wet, uRimC, smoothstep(0.76, 0.82, abs(fu.x))));
  }
  const water = new MeshLambertNodeMaterial({ side: DoubleSide });
  {
    const fu = T.uv();
    const a = T.texture(fallTex, vec2(fu.x.mul(0.33), fu.y.sub(uFall.x).mul(uFall.y)));
    const b = T.texture(fallTex, vec2(fu.x.mul(0.21).add(0.37), fu.y.sub(uFall.x).mul(uFall.z).add(0.5)));
    const streak = a.r.mul(0.6).add(b.r.mul(0.4));
    // (white where it is thick with air: in streaks, more of them the further it has fallen)
    const white = smoothstep(0.42, 0.62, streak.add(smoothstep(0.2, 2.2, fu.y).mul(0.16)));
    lit(water, mix(vec3(0.36, 0.5, 0.7), vec3(0.9, 0.94, 1.0), white));
    // (ragged at its sides, and torn open more and more on its way down)
    const side = float(1).sub(
      smoothstep(
        0.62,
        1.0,
        abs(fu.x).add(
          b.g
            .sub(0.5)
            .mul(0.7)
            .mul(smoothstep(0.0, 0.5, fu.y)),
        ),
      ),
    );
    const torn = smoothstep(
      0.0,
      0.08,
      a.g
        .mul(0.6)
        .add(b.g.mul(0.4))
        .sub(smoothstep(0.5, 2.6, fu.y).mul(0.47)),
    );
    water.opacityNode = side.mul(torn);
    water.alphaTest = 0.5;
  }
  // ---- flags: a pole on a top and a pennant from it, blown the way the air goes past the stone (which is the stone's
  // own going through the clouds, and the clouds' wind). All the cloth is one mesh: every corner of a pennant is kept
  // at its pole's top, with how far along and down the cloth it is, and put in its place on the card ----
  const poleGeo = mergeGeometries(flags.flatMap((f) => [new BoxGeometry(0.07, f.tall, 0.07).translate(f.x, f.y + f.tall / 2, f.z), new BoxGeometry(0.14, 0.14, 0.14).translate(f.x, f.y + f.tall + 0.05, f.z)]));
  const pole = new MeshLambertNodeMaterial();
  lit(pole, vec3(0.13, 0.14, 0.17));
  const clothGeo = new BufferGeometry();
  {
    const [NS, NV] = [14, 3];
    const pos: number[] = [];
    const uv: number[] = [];
    const fl: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];
    flags.forEach((f, n) => {
      const base = pos.length / 3;
      for (let i = 0; i <= NS; i++)
        for (let j = 0; j <= NV; j++) {
          pos.push(f.x, f.y + f.tall - 0.05, f.z);
          uv.push(i / NS, j / NV);
          fl.push(f.long, f.long * 0.36, frac(0.37 * n + 0.11));
          nrm.push(0.47, 0.75, 0.47); // (toward the eye and up: lit as cloth the light comes through, whichever way it hangs)
        }
      for (let i = 0; i < NS; i++)
        for (let j = 0; j < NV; j++) {
          const a = base + i * (NV + 1) + j;
          idx.push(a, a + NV + 1, a + 1, a + 1, a + NV + 1, a + NV + 2);
        }
    });
    clothGeo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    clothGeo.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    clothGeo.setAttribute("flag", new BufferAttribute(new Float32Array(fl), 3));
    clothGeo.setAttribute("normal", new BufferAttribute(new Float32Array(nrm), 3));
    clothGeo.setIndex(idx);
  }
  const cloth = new MeshLambertNodeMaterial({ side: DoubleSide });
  {
    const fl = T.attribute("flag", "vec3"); // how long, how deep at the pole, and where in its wave
    const fu = T.uv();
    const s = fu.x;
    // (waves run out along it, a whole number of them in a lap, bigger toward its free end)
    const at = s.mul(1.6).sub(uFlag.x.mul(uFlag.y)).add(fl.z).mul(6.2832);
    const at2 = s.mul(2.9).sub(uFlag.x.mul(uFlag.y).mul(2)).add(fl.z.mul(1.7)).mul(6.2832);
    const amp = s.mul(fl.x).mul(0.11);
    const aside = T.sin(at).mul(0.75).add(T.sin(at2).mul(0.25)).mul(amp);
    const across = vec3(uFlagDir.z.negate(), 0, uFlagDir.x);
    // (a pennant: as deep as it is at the pole, to a point; hanging a little, in so light a wind)
    const down = fl.y
      .mul(s.mul(0.5).add(fu.y.mul(float(1).sub(s))))
      .add(s.mul(s).mul(fl.x).mul(0.17))
      .add(T.sin(at2).mul(amp).mul(0.3));
    cloth.positionNode = positionLocal
      .add(uFlagDir.mul(s.mul(fl.x)))
      .add(across.mul(aside))
      .sub(vec3(0, down, 0));
    lit(cloth, vec3(0.82, 0.07, 0.028).mul(float(0.86).add(T.cos(at).mul(s).mul(0.2))));
  }
  // ---- roofs (plan.ts): a dome on a drum, spires on ledges, a hipped ridge on the gate. One mesh; each corner says
  // what it is of: 0 stone, 1 the roof's red, 2 gilt ----
  const roofGeo = (() => {
    const parts: BufferGeometry[] = [];
    const add = (g: BufferGeometry, tint: number, flat = false) => {
      let o = g.index ? g.toNonIndexed() : g;
      o.deleteAttribute("uv");
      if (flat) o.computeVertexNormals();
      o.setAttribute("tint", new BufferAttribute(new Float32Array(o.attributes.position.count).fill(tint), 1));
      parts.push(o);
    };
    // (triangles given as corners, each flat, turned to look away from c)
    const faces = (tris: number[][][], c: Vector3, tint: number) => {
      const pos: number[] = [];
      const [e, f, n, m] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
      for (const t of tris) {
        e.set(t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]);
        f.set(t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]);
        n.crossVectors(e, f);
        m.set((t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3).sub(c);
        for (const q of n.dot(m) > 0 ? t : [t[0], t[2], t[1]]) pos.push(q[0], q[1], q[2]);
      }
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
      g.computeVertexNormals();
      add(g, tint);
    };
    for (const r of roofs) {
      if (r.kind === "dome") {
        const R = 0.44 * Math.min(r.w, r.d);
        const hd = 0.2 * r.h;
        add(new CylinderGeometry(R, R, hd, 40).translate(r.x, r.y + hd / 2, r.z), 0);
        add(new CylinderGeometry(R + 0.07, R + 0.07, 0.1, 40).translate(r.x, r.y + hd - 0.05, r.z), 0);
        // (a little taller than round, coming to a blunt point)
        const prof: Vector2[] = [];
        for (let i = 0; i <= 20; i++) {
          const a = (i / 20) * (Math.PI / 2);
          prof.push(new Vector2(Math.max(R * 0.97 * Math.cos(a) ** 0.92, 1e-4), hd + (r.h - hd) * Math.sin(a)));
        }
        add(new LatheGeometry(prof, 48).translate(r.x, r.y, r.z), 1);
        add(new CylinderGeometry(0.1, 0.13, 0.16, 12).translate(r.x, r.y + r.h + 0.02, r.z), 2);
      } else if (r.kind === "spire") {
        const ledge = 0.16;
        add(new BoxGeometry(r.w + 0.3, ledge, r.d + 0.3).translate(r.x, r.y + ledge / 2, r.z), 0);
        const g = new ConeGeometry((r.w + 0.06) / Math.SQRT2, r.h - ledge, 4, 1).rotateY(Math.PI / 4);
        g.scale(1, 1, (r.d + 0.06) / (r.w + 0.06)).translate(r.x, r.y + ledge + (r.h - ledge) / 2, r.z);
        add(g, 1, true);
      } else {
        const [hx, hz] = [r.w / 2 + 0.1, r.d / 2 + 0.1];
        const longZ = hz > hx;
        const inset = Math.min(hx, hz);
        const [rx, rz] = longZ ? [0, hz - inset] : [hx - inset, 0];
        const [A, B, C, D] = [
          [r.x - hx, r.y, r.z - hz],
          [r.x + hx, r.y, r.z - hz],
          [r.x + hx, r.y, r.z + hz],
          [r.x - hx, r.y, r.z + hz],
        ];
        const [R1, R2] = [
          [r.x - rx, r.y + r.h, r.z - rz],
          [r.x + rx, r.y + r.h, r.z + rz],
        ];
        faces(
          longZ
            ? [
                [A, D, R2],
                [A, R2, R1],
                [C, B, R1],
                [C, R1, R2],
                [B, A, R1],
                [D, C, R2],
              ]
            : [
                [A, B, R2],
                [A, R2, R1],
                [C, D, R1],
                [C, R1, R2],
                [D, A, R1],
                [B, C, R2],
              ],
          new Vector3(r.x, r.y, r.z),
          1,
        );
      }
    }
    return mergeGeometries(parts, false)!;
  })();
  const roofMat = new MeshLambertNodeMaterial();
  {
    const tint = T.attribute("tint", "float");
    lit(roofMat, mix(mix(uStoneC, vec3(0.5, 0.085, 0.06), smoothstep(0.5, 0.6, tint)), vec3(0.85, 0.58, 0.16), smoothstep(1.5, 1.6, tint)));
  }
  const stoneGeo = stoneGeometry();
  const dark = new MeshBasicNodeMaterial();
  // (dark; or a lamp lit within, brightest low down)
  dark.colorNode = vec3(0.05, 0.065, 0.09).add(uGlow.mul(max(float(1.05).sub(positionLocal.y.mul(0.28)), 0.42)));
  const friezes = COPIES.map(() => {
    const m = new Mesh(stoneGeo, stone);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    // (the doors and windows open on the dark inside)
    for (const d of darks) {
      const sh = new Shape();
      const tall = d.y1 - d.y0;
      sh.moveTo(-d.wide / 2, 0);
      sh.lineTo(d.wide / 2, 0);
      sh.lineTo(d.wide / 2, tall);
      if (d.arch) sh.absarc(0, tall, d.wide / 2, 0, Math.PI, false);
      sh.lineTo(-d.wide / 2, tall);
      sh.closePath();
      const hole = new Mesh(new ShapeGeometry(sh, 16), dark);
      hole.position.set(d.x, d.y0, d.z);
      m.add(hole);
    }
    for (const g of fallGeos) {
      const w = new Mesh(g, water);
      w.receiveShadow = true;
      w.frustumCulled = false;
      m.add(w);
    }
    {
      const w = new Mesh(rillGeo, rill);
      w.receiveShadow = true;
      w.frustumCulled = false;
      m.add(w);
    }
    for (const [g, mt] of [
      [poleGeo, pole],
      [clothGeo, cloth],
      [roofGeo, roofMat],
    ] as const) {
      const w = new Mesh(g, mt);
      w.castShadow = true;
      w.receiveShadow = mt === roofMat;
      w.frustumCulled = false;
      m.add(w);
    }
    scene.add(m);
    return m;
  });

  // him
  walker.root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const old = m.material as any;
    const mat = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
    // (his own colours, but what he wears that is white is red: the one warm thing in the picture)
    // (one part of it at a time: the card's compiler falls over a part of several parts of what was read)
    const read = old.map ? T.texture(old.map) : null;
    const own = read ? vec3(read.r, read.g, read.b) : vec3(old.color?.r ?? 0.5, old.color?.g ?? 0.5, old.color?.b ?? 0.5);
    const lum = dot(own, vec3(0.2126, 0.7152, 0.0722));
    const most = max(max(own.r, own.g), own.b);
    const pale = smoothstep(0.3, 0.55, lum).mul(float(1).sub(smoothstep(0.14, 0.32, most.sub(min(min(own.r, own.g), own.b)).div(max(most, 1e-3)))));
    lit(mat, mix(own, vec3(0.82, 0.07, 0.028).mul(min(lum.div(0.7), 1.3)), pale.mul(uColour)), true);
    mat.depthNode = viewZToOrthographicDepth(positionView.z.add(uPull), uNearD, uFarD);
    m.material = mat;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
  });
  scene.add(walker.root);
  // (the one who comes after him: all but black)
  chaserW.root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const mat = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    lit(mat, vec3(0.035, 0.04, 0.055));
    mat.depthNode = viewZToOrthographicDepth(positionView.z.add(uPullC), uNearD, uFarD);
    m.material = mat;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
  });
  scene.add(chaserW.root);
  // His shadow has to be in both places too. Near the join a second him, unseen, stands at the other end of it and
  // throws the shadow he would have thrown there: as he steps across, the two change places and no shadow jumps.
  const ghosts: { mesh: SkinnedMesh; bind: Matrix4 }[] = [];
  walker.root.updateMatrixWorld(true);
  walker.root.traverse((o) => {
    const m = o as SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const unseen = new MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false });
    // (only as much of it as throws its shadow on the stone over the gap: what of his shadow has gone over the edge
    // he is at. The rest of it would lie on that piece's walls, with nobody there to throw it, while the gap is open)
    {
      const his = positionWorld.sub(uHopOff);
      const up = max(his.y.sub(uJoinP.y), 0.0);
      const lands = vec2(his.x.add(uShadeDir.x.mul(up)).sub(uJoinP.x), his.z.add(uShadeDir.y.mul(up)).sub(uJoinP.z));
      unseen.maskShadowNode = lands.x.mul(uJoinD.x).add(lands.y.mul(uJoinD.y)).greaterThan(0.0);
    }
    const g = new SkinnedMesh(m.geometry, unseen);
    g.bindMode = "detached";
    g.bind(m.skeleton, m.bindMatrix);
    g.castShadow = true;
    g.frustumCulled = false;
    g.matrixAutoUpdate = false;
    scene.add(g);
    ghosts.push({ mesh: g, bind: m.bindMatrix.clone() });
  });

  const sun = new DirectionalLight(new Color(1, 1, 1), 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  // ---- the picture: the scene, then the clouds marched over it up to what is in the way ----
  const uCamPos = uniform(new Vector3());
  const uCamR = uniform(new Vector3(1, 0, 0));
  const uCamU = uniform(new Vector3(0, 1, 0));
  const uCamF = uniform(new Vector3(0, 0, -1));
  const uHalf = uniform(new Vector2(1, 1));
  const uNear = uniform(1);
  const uFar = uniform(160);
  const uThick = uniform(look.thick);
  const uStep = uniform(look.step);
  const uDirect = uniform(look.direct);
  const uScatter = uniform(look.scatter);
  const uEdge = uniform(new Vector2(look.edge0, look.edge1));
  const uWear = uniform(new Vector2(look.wear, look.wearSize));
  const uWearOff = uniform(new Vector3());
  const uFine = uniform(look.fine);
  const uVeil = uniform(look.veil);
  const uOwn = uniform(look.own);
  const uAround = uniform(look.around);
  const uCrisp = uniform(look.crisp);
  const uCrease = uniform(look.crease);
  const uSunG = uniform(new Vector3(0, 1, 0)); // toward the sun, in the clouds' turned grid
  const uAsk = uniform(look.ask); // of the clouds' edge: where what is stored is below it, their own cells are not asked
  const uStepOut = uniform(new Vector2(look.stepThin, look.stepAir));
  // the clouds' picture over frames: how the rays start (x: blue noise, y: this frame's shift), what a frame adds
  const uJit = uniform(new Vector2(look.blue, 0));
  const uFresh = uniform(1);
  const uEven = uniform(look.even);
  const uHeld = uniform(look.held);
  const uOff = uniform(new Vector2()); // from a pixel of the clouds' picture to the pixel of the whole its ray goes through
  const uPrevPos = uniform(new Vector3());
  const uPrevR = uniform(new Vector3(1, 0, 0));
  const uPrevU = uniform(new Vector3(0, 1, 0));
  const uPrevHalf = uniform(new Vector2(1, 1));
  const uBlown = uniform(new Vector3()); // how far the wind has carried the clouds since the last frame
  const blueTex = (() => {
    const b = blueNoise(64);
    const d = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = Math.min(255, Math.floor(b[i] * 256));
    const t = new DataTexture(d, 64, 64, RGBAFormat, UnsignedByteType);
    t.minFilter = t.magFilter = NearestFilter;
    t.needsUpdate = true;
    return t;
  })();
  const uHold = uniform(look.hold);
  const uRho = uniform(look.stoneWhite);
  const uUnder = uniform(look.under);
  Object.assign(liveIn, { uEdge, uSunG, uHold, uRho, uUnder, uAround });
  const uAmbient = uniform(look.ambient);
  const uSink = uniform(look.sink);
  const uAimG = uniform(new Vector3()); // what the eye looks at, and its level heading, in the clouds' grid
  const uAheadG = uniform(new Vector3(0, 0, -1));
  const uPhase = uniform(new Vector3(0, 1, 0)); // strength, 1 / what it is on the diagonal
  const uHaze = uniform(new Vector3(look.haze, look.hazeFrom, look.hazeTo));
  const uMono = uniform(look.mono);
  const uExpose = uniform(look.expose);
  const uLift = uniform(look.lift);
  const uBack = uniform(look.back);
  const uBackOff = uniform(new Vector3());
  // the sky behind: pale, a little deeper toward the top
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const glowAt = (uv: any) => {
    const d = uv.sub(vec2(uHalo.x, uHalo.y));
    const r2 = dot(d, d);
    return vec3(1.0, 0.74, 0.5).mul(
      exp(r2.div(-0.012))
        .mul(0.9)
        .add(exp(r2.div(-0.16)).mul(0.28))
        .mul(uHalo.z),
    );
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const skyAt = (uv: any) =>
    mix(uSkyLow, uSkyHigh, smoothstep(0.75, -0.1, uv.y))
      .mul(1.05)
      .add(glowAt(uv));
  scene.backgroundNode = skyAt(screenUV);

  const scenePass = pass(scene, cam);
  const sceneCol = scenePass.getTextureNode("output");
  const sceneDepth = scenePass.getTextureNode("depth");
  const pipe = new RenderPipeline(renderer);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hazeAt = (g: any) => max(smoothstep(uHaze.y, uHaze.z, dot(g.sub(uAimG), uAheadG)).mul(uHaze.x), smoothstep(-5.0, -13.0, g.y).mul(uSink));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lobes = (c: any) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hg = (g: number) =>
      float(1 - g * g).div(
        float(1 + g * g)
          .sub(c.mul(2 * g))
          .pow(1.5),
      );
    return hg(0.55).mul(0.7).add(hg(-0.25).mul(0.3));
  };
  // a pixel's ray, in the clouds' grid
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rayOf = (uv: any) => {
    const ndc = uv.mul(2).sub(1);
    const roW = uCamPos.add(uCamR.mul(ndc.x.mul(uHalf.x))).add(uCamU.mul(ndc.y.negate().mul(uHalf.y)));
    return { ro: toG(roW), rd: toG(uCamF).add(vec3(1e-6, 1e-6, 1e-6)) };
  };
  // The clouds along the ray through a point of the picture, up to whatever stone or man is in the way: their light,
  // and how much of what is behind them still shows
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const march = Fn(([uv, pix]: any[]) => {
    const { ro, rd } = rayOf(uv);
    const tScene = uNear.add(sceneDepth.sample(uv).r.mul(uFar.sub(uNear)));
    const bg = skyAt(uv);
    const ta = gmin.sub(ro).div(rd);
    const tb = gmin.add(gsize).sub(ro).div(rd);
    const tlo = min(ta, tb);
    const thi = max(ta, tb);
    const tmin = max(max(tlo.x, tlo.y), max(tlo.z, 0));
    const tmax = min(min(min(thi.x, thi.y), thi.z), tScene);
    // (where a ray starts within its first step: different for every pixel, with no pattern to it)
    const white = fract(
      dot(uv.mul(vec2(1733.13, 2971.71)).fract().add(uv.yx.mul(911.7).fract()), vec2(33.33, 71.17))
        .sin()
        .mul(43758.5453),
    );
    // (or from the tile of blue noise, by the pixel; and moved on by the golden part of a step every frame, so that
    // over a few frames a ray has started all along its step)
    const jit = fract(mix(white, T.texture(blueTex).load(T.ivec2(pix.mod(64.0))).r, uJit.x).add(uJit.y));
    // the cloud at a place: two sizes of small cells wear the edge (the finer left out where only a shadow is wanted)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cloudAt = (p: any, fine: boolean, known?: any) => {
      const raw = known ?? texture3DLevel(densR, p.sub(gmin).div(gsize), 0).r;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let n: any = texture3DLevel(noiseTex, p.div(uWear.y).add(uWearOff), 0).r;
      if (fine)
        n = n.add(
          texture3DLevel(noiseTex, p.div(uWear.y.mul(0.29)).add(uWearOff.mul(3)).add(0.37), 0)
            .r.sub(0.5)
            .mul(uFine),
        );
      const wear = n.mul(uWear.x);
      // (a wide soft rim, thin as a veil at its outside: the power keeps the core thick and the rim see-through)
      return smoothstep(uEdge.x.add(wear), uEdge.y.add(wear), raw.mul(raw).mul(GAIN)).pow(uVeil);
    };
    // (a drop sends most of its light on the way it was going: the sun's own light, met once, is brighter looking
    // toward the sun; measured against the diagonal's, so that the picture from there is as it was)
    const toEye = mix(1.0, lobes(dot(rd.normalize(), uSunG)).mul(uPhase.y), uPhase.x);
    // The clouds as their files have them, three times as fine as the block they are put together in: each cell of
    // the light's grid knows which clouds reach it, and those are read in their own cells and joined as the block
    // joins them
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const own = (here: any, q: any) => {
      const ids = texture3DLevel(whoR, q, 0).mul(255).add(0.5).toVar();
      const gone = float(1).toVar();
      const got = float(0).toVar();
      // (the strongest of them comes first: none there, none at all, and nothing more to look up)
      If(ids.r.greaterThanEqual(1), () => {
        // (read where the air here would be, had the stone not turned the wind)
        const fl = texture3DLevel(flowTex, q.add(vec3(uSlide, 0, 0)), 0).toVar();
        const p = AROUND ? here.add(vec3(fl.x, fl.y, fl.z).mul(uAround)) : here;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const join = (list: any) => {
          for (const ch of ["r", "g", "b", "a"]) {
            const id = int(list[ch]);
            If(id.greaterThan(0), () => {
              const b = id.sub(1).mul(ROWS);
              const A = uTheir.element(b);
              const B = uTheir.element(b.add(1));
              const C = uTheir.element(b.add(2));
              const d = p.sub(A.xyz);
              const c = vec3(d.x.mul(B.x).add(d.z.mul(B.y)).mul(A.w).add(C.x.mul(0.5)), d.y.mul(B.z), d.z.mul(B.x).sub(d.x.mul(B.y)).mul(A.w).add(C.z.mul(0.5)));
              const lo = min(min(c.x, c.y), c.z);
              const hi = max(max(c.x.sub(C.x), c.y.sub(C.y)), c.z.sub(C.z));
              If(lo.greaterThan(0.5).and(hi.lessThan(-0.5)), () => {
                gone.mulAssign(float(1).sub(texture3DLevel(srcTex, c.add(vec3(0, 0, B.w)).div(vec3(...stack.size)), 0).r.mul(C.w)));
              });
            });
          }
        };
        join(ids);
        if (who2R) If(ids.a.greaterThan(1), () => join(texture3DLevel(who2R, q, 0).mul(255).add(0.5).toVar()));
        If(gone.lessThan(1), () => {
          got.assign(
            float(1)
              .sub(gone)
              .mul(texture3DLevel(maskTex, q, 0).r)
              .mul(
                float(1).sub(
                  float(1)
                    .sub(smoothstep(uAway.y, uAway.z, texture3DLevel(haloTex, q.add(vec3(uSlide, 0, 0)), 0).r.mul(4)))
                    .mul(uAway.x),
                ),
              ),
          );
        });
      });
      return got;
    };
    const t = tmin.add(jit.mul(uStep)).toVar();
    const Tr = float(1).toVar();
    const col = vec3(0).toVar();
    const nearWas = float(0).toVar();
    const behind = float(uStep).toVar(); // the stride that led to where the ray is
    const along = vec2(0).toVar(); // how far along the ray its cloud is, by what each bit of it shows: sum, and of what
    const tally = vec4(0).toVar(); // (?count) samples by a cloud, asks of the fine cells, of those that found cloud, strides
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Loop(420, ({ i }: any) => {
      If(t.greaterThanEqual(tmax).or(Tr.lessThan(0.02)), () => {
        Break();
      });
      const p = ro.add(rd.mul(t));
      const q = p.sub(gmin).div(gsize);
      // (empty air is crossed in strides: each cell knows how many cells it is from the nearest cloud)
      const away = texture3DLevel(skipR, q, 0).r.mul(255);
      If(away.greaterThan(1.5), () => {
        t.addAssign(away.sub(1).mul(grid.light * 0.98));
        behind.assign(uStep.mul(uStepOut.x));
        if (COUNT) tally.addAssign(vec4(0, 0, 0, 1));
      }).Else(() => {
        if (COUNT) tally.addAssign(vec4(1, 0, 0, 0));
        // the cloud here: what is stored is soft; the edge is cut from it, further in where the small cells say so
        // (where the stored cloud is too thin for its own cells to make anything of, there is none: stride on without
        // asking them. Asking is the dearest thing in the picture, and most of it used to be spent in the soft
        // margin about each cloud to be told "nothing": at twice the edge the picture is the same to the last bit
        // but one, at 0.8 of it a frame cost a tenth more)
        const raw = texture3DLevel(densR, q, 0).r;
        const D = float(0).toVar();
        If(raw.mul(raw).mul(GAIN).greaterThan(uEdge.x.mul(uAsk)), () => {
          D.assign(cloudAt(p, true, mix(raw, own(p, q), uOwn)));
          if (COUNT) tally.addAssign(vec4(0, 1, select(D.greaterThan(0.004), 1.0, 0.0), 0));
        });
        // (thin cloud is stepped through in longer steps: it is the cloud passed that has to be even, not the way)
        const ds = uStep.mul(float(0.6).div(D.add(0.2)).clamp(1, uStepOut.x));
        If(D.greaterThan(0.004), () => {
          // (the cloud found here stands for the stride that led here, not the one that follows. The one that follows
          // is as long as what is found here says, short in thick cloud and long in thin: counted over that, a thin
          // rim come upon out of thick cloud or clear air was counted for more of the ray than there was a chance
          // of landing in it, and every edge was the fatter by about a step, more the longer the steps)
          const a = float(1).sub(
            exp(
              D.mul(uThick)
                .mul(mix(ds, behind, uEven))
                .negate(),
            ),
          );
          // How much cloud lies between here and the sun: the near part walked through the cloud as it is drawn, so
          // that each lump shades the next; the rest from the block worked out beforehand, read where the walk ends
          // (a walk for every step that shows: one that adds under a fiftieth of the pixel takes the last one's)
          const near = float(0).toVar();
          let gone = 0;
          for (const len of [0.14, 0.3, 0.62]) gone += len;
          If(a.mul(Tr).greaterThanEqual(0.02), () => {
            let at = 0;
            for (const len of [0.14, 0.3, 0.62]) {
              near.addAssign(cloudAt(p.add(uSunG.mul(at + len / 2)), false).mul(len));
              at += len;
            }
            nearWas.assign(near);
          }).Else(() => {
            near.assign(nearWas);
          });
          const far = cloudToSun(p.add(uSunG.mul(gone)).sub(gmin).div(gsize));
          const sv = texture3DLevel(stoneSun, q.add(vec3(uSlide, 0, 0)), 0);
          const lv = texture3DLevel(lightR, q, 0);
          const sunHere = exp(near.mul(uCrisp).add(far.mul(uShade)).negate()).mul(sv.r);
          // (the light that has been about in the cloud gets into its creases too, only less)
          const crease = float(1).sub(uCrease.mul(float(1).sub(exp(near.mul(-1.6)))));
          const src = uSun
            .mul(sunHere.mul(uDirect).mul(toEye).add(lv.r.mul(uScatter).mul(crease)))
            .add(uSky.mul(lv.g.mul(uScatter).mul(crease.mul(0.5).add(0.5)).add(uAmbient)))
            .div(4 * Math.PI);
          col.addAssign(mix(src, bg, hazeAt(p)).mul(a).mul(Tr));
          along.addAssign(vec2(t, 1).mul(a.mul(Tr)));
          Tr.mulAssign(float(1).sub(a));
        });
        // (through cloudless air longer strides, each of a different length: all the same, they drew rings where a
        // thin edge lay along them)
        const on = select(
          D.greaterThan(0.004),
          ds,
          uStep.mul(
            fract(jit.add(float(i).mul(0.618034)))
              .mul(0.75)
              .add(1)
              .mul(uStepOut.y),
          ),
        );
        t.addAssign(on);
        behind.assign(on);
      });
    });
    // (?count=2: rays that ran out of steps before they were through, and how much could still be seen along them)
    if (COUNT && new URLSearchParams(location.search).get("count") === "2") {
      const out = select(t.lessThan(tmax).and(Tr.greaterThanEqual(0.02)), 1.0, 0.0);
      return vec4(out, out.mul(Tr), tally.x.add(tally.w), 0);
    }
    if (COUNT) return tally;
    // (two numbers in the fourth: what still shows through, in 4095 steps, and after the point how far off the cloud is)
    const far = select(along.y.greaterThan(1e-4), along.x.div(max(along.y, 1e-4)), 70.0);
    return vec4(col, floor(Tr.clamp(0, 1).mul(4095).add(0.5)).add(far.div(128).clamp(0, 0.999)));
  });

  // The clouds are marched at a fraction of the picture's size, each ray through the middle of one of the picture's
  // own pixels, and put back at full size: a pixel takes the rays about it that stopped at the same depth as it does
  // itself; where none did (along the stone's edges, about him) it is marched on its own.
  const uInvLow = uniform(new Vector2(1, 1));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const split = (m: any) => vec4(m.r, m.g, m.b, floor(m.a).div(4095));
  // Gathered over frames. Every frame each ray starts at another place in its step, and what it finds is added to
  // what the frames before found there: the grain of one frame averages out, so the steps can be longer. "There" is
  // where that bit of cloud was a frame ago: the eye sways and the wind carries the clouds, so the old picture is
  // read at the place the cloud on this ray (its middle, by what shows) had then. Where the stone or a figure
  // behind is not the one that was (it has moved on, he has stepped in), nothing of the old is kept.
  // And only every other ray is sent each frame, the ones between them the next (look.half): a ray that is not sent
  // keeps what was gathered for it; one with nothing kept (what stands behind it has changed) takes for that frame
  // what the rays about it found, and is sent itself the frame after.
  const histA = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const histB = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const uTurn = uniform(new Vector2(0, 1)); // whose turn it is (0 or 1), and 1 when every ray is sent every frame
  // (the rays sent are drawn into a picture half as wide, side by side: left in place in a picture of full width, with
  // the ones between skipped, the card would do the skipped ones' work all the same, since it shades in twos by twos)
  const cloudLow = rtt(
    Fn(() => {
      const at = floor(screenCoordinate.xy);
      const x = select(uTurn.y.greaterThan(0.5), at.x, at.x.mul(2).add(at.y.add(uTurn.x).mod(2.0)));
      const pix = vec2(x, at.y).add(0.5);
      return march(pix.mul(uInvLow).sub(uOff), pix);
    })(),
    2,
    2,
    { depthBuffer: false, type: FloatType },
  );
  const depthNow = rtt(vec4(sceneDepth.sample(screenUV.sub(uOff)).r, 0, 0, 1), null, null, { resolutionScale: Math.min(1, look.cloudScale), depthBuffer: false });
  const cloudNow = rtt(
    Fn(() => {
      const uvR = screenUV.sub(uOff);
      const px = T.ivec2(screenCoordinate.xy);
      // (was the ray of a pixel sent this frame, and where in the half picture is what it found)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sent = (q: any) => uTurn.y.greaterThan(0.5).or(float(q.x.add(q.y)).add(uTurn.x).mod(2.0).lessThan(0.5));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const found = (q: any) => cloudLow.load(T.ivec2(select(uTurn.y.greaterThan(0.5), q.x, q.x.div(2)), q.y));
      const has = sent(px);
      // (read from its own small picture: that is what is kept for the next frame, and it is only drawn if asked for)
      const d = depthNow.load(px).r;
      // (what this frame found on the rays about this one: the old is held to within that. Not all of the clouds
      // goes the way the wind does: their worn edges drift on their own, and the air kept clear about the stone
      // goes with the stone. Read where the wind would have had it, such a thing would trail behind itself.
      // And a ray that was not sent, with nothing kept for it either, takes what those about it found, of them the
      // ones stopped by the same thing as it would be)
      const lo = vec4(1e6).toVar();
      const hi = vec4(-1e6).toVar();
      const like = vec4(0).toVar(); // the sum of those stopped at its own depth: of how many, and of how many in all
      const any = vec4(0).toVar();
      const many = vec3(0).toVar(); // like it, in all, and the sum of how far off their cloud is
      const top = T.ivec2(vec2(1, 1).div(uInvLow).sub(0.5));
      for (const [i, j] of [
        [-1, -1],
        [0, -1],
        [1, -1],
        [-1, 0],
        [1, 0],
        [-1, 1],
        [0, 1],
        [1, 1],
      ]) {
        const q = T.clamp(px.add(T.ivec2(i, j)), T.ivec2(0, 0), top);
        If(sent(q), () => {
          const raw = found(q);
          const n = split(raw);
          lo.assign(min(lo, n));
          hi.assign(max(hi, n));
          any.addAssign(n);
          const same = select(abs(depthNow.load(q).r.sub(d)).lessThan(0.0019), 1.0, 0.0);
          like.addAssign(n.mul(same));
          many.addAssign(vec3(same, 1, fract(raw.a).mul(128)));
        });
      }
      const now = vec4(0, 0, 0, 1).toVar();
      const far = float(70).toVar();
      If(has, () => {
        const m = found(px);
        now.assign(split(m));
        far.assign(fract(m.a).mul(128));
      })
        .ElseIf(many.x.greaterThan(0.5), () => {
          now.assign(like.div(many.x));
          far.assign(many.z.div(many.y));
        })
        .ElseIf(many.y.greaterThan(0.5), () => {
          now.assign(any.div(many.y));
          far.assign(many.z.div(many.y));
        });
      lo.assign(min(lo, now));
      hi.assign(max(hi, now));
      const ndc = uvR.mul(2).sub(1);
      const was = uCamPos
        .add(uCamR.mul(ndc.x.mul(uHalf.x)))
        .add(uCamU.mul(ndc.y.negate().mul(uHalf.y)))
        .add(uCamF.mul(far))
        .sub(uBlown)
        .sub(uPrevPos);
      const pu = vec2(dot(was, uPrevR).div(uPrevHalf.x), dot(was, uPrevU).div(uPrevHalf.y).negate()).mul(0.5).add(0.5).add(uOff);
      const read = T.texture(histA.texture, pu).level(0);
      const old = mix(read, T.clamp(read, lo, hi), uHeld);
      const dOld = T.texture(histB.texture, pu).level(0).r;
      const kept = min(min(pu.x, pu.y), min(float(1).sub(pu.x), float(1).sub(pu.y)))
        .greaterThan(0.0)
        .and(abs(dOld.sub(d)).lessThan(0.0019));
      // (sent this frame: some of the new into the old. Not sent: all of the old, if there is any)
      const k = select(kept, select(has, uFresh, 0.0), 1.0);
      const flat = mix(old, now, k);
      // (what shows through is gathered as how much cloud is in the way, not as how much gets past it. A ray that
      // takes long steps finds a thin rim on some frames and misses it on others; the mean of "past it" over those
      // is more than gets past the mean cloud, and the rims came out the thinner the longer the steps. The light is
      // then scaled to the cloud there is)
      const thru = exp(mix(T.log(max(old.a, 0.018)), T.log(max(now.a, 0.018)), k));
      const even = vec4(
        vec3(flat.r, flat.g, flat.b).mul(
          float(1)
            .sub(thru)
            .div(max(float(1).sub(flat.a), 1e-4)),
        ),
        thru,
      );
      return even;
    })(),
    null,
    null,
    { resolutionScale: Math.min(1, look.cloudScale), depthBuffer: false },
  );
  pipe.outputNode = Fn(() => {
    const uv = screenUV;
    const d = sceneDepth.sample(uv).r;
    const cl = vec4(0).toVar();
    if (look.cloudScale >= 1) cl.assign(cloudNow.sample(uv));
    else {
      const c = uv.div(uInvLow).sub(0.5);
      const b = floor(c);
      const f = c.sub(b);
      const acc = vec4(0).toVar();
      const sum = float(0).toVar();
      for (const [i, j] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const at = b.add(vec2(i + 0.5, j + 0.5)).mul(uInvLow);
        const same = abs(sceneDepth.sample(at.sub(uInvLow.mul(0.25))).r.sub(d)).lessThan(0.0019);
        const w = select(same, max(0.02, (i ? f.x : float(1).sub(f.x)).mul(j ? f.y : float(1).sub(f.y))), 0.0);
        acc.addAssign(cloudNow.sample(at).mul(w));
        sum.addAssign(w);
      }
      If(sum.greaterThan(0.0), () => {
        cl.assign(acc.div(sum));
      }).Else(() => {
        cl.assign(split(march(uv, screenCoordinate.xy)));
      });
    }
    const { ro, rd } = rayOf(uv);
    const tScene = uNear.add(d.mul(uFar.sub(uNear)));
    // Behind everything, where the block of real clouds ends: soft ones painted on the sky, two sizes of the same
    // small cells read on a plane far off, lighter at their tops, drifting whole repeats in a lap
    const far = ro.add(rd.mul(60));
    const b1 = texture3DLevel(noiseTex, far.div(34).add(uBackOff), 0).r;
    const b2 = texture3DLevel(noiseTex, far.div(13).add(uBackOff.mul(2)).add(0.31), 0).r;
    const puff = smoothstep(
      0.38,
      0.7,
      b1
        .mul(0.72)
        .add(b2.mul(0.28))
        .add(smoothstep(0.2, 1.0, uv.y).mul(0.18)),
    );
    const backdrop = mix(skyAt(uv), mix(uPuffLo, uPuffHi, smoothstep(0.35, 0.95, b1.mul(0.6).add(b2.mul(0.4)))).add(glowAt(uv).mul(0.45)), puff.mul(uBack));
    const behind = select(d.lessThan(0.9999), mix(sceneCol.rgb, skyAt(uv), hazeAt(ro.add(rd.mul(tScene)))), backdrop);
    const c = cl.rgb.add(behind.mul(cl.a)).mul(uExpose).toVar();
    const lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // one hue: blue deepest in the shadows, almost white in the lights; and the veil
    // (but what is warm keeps its own colour: only he and the flags are)
    const warm = max(c.r, c.g)
      .sub(c.b)
      .div(max(max(max(c.r, c.g), c.b), 1e-3));
    c.assign(mix(c, mix(uToneLo, uToneHi, smoothstep(0.3, 0.98, lum)).mul(lum), uMono.mul(float(1).sub(smoothstep(0.1, 0.4, warm).mul(uColour)))));
    return vec4(mix(c, uVeilC, uLift), 1);
  })();

  // ---- the worker ----
  const state = {
    hold: -1,
    frame: 0,
    pause: false,
    t: 0,
    busy: true,
    round: 0,
    ms: 0,
    warm: 0,
    shown: false, // the cover has been told to go
    source: false,
    baked: false,
    flow: false,
    last: 0,
    cpu: { their: 0, place: 0, live: 0, render: 0 }, // ms of this thread a frame, smoothed
    gpu: { render: 0, compute: 0 }, // ms of the card's (?profile)
  };
  const skip = { live: false, flock: false, chaser: false }; // (for measuring: parts left out)
  let placed: Place[] = [];
  // Where each cloud is at a moment of the lap. Still: where it was put. Moving: each is there twice over, half a lap
  // apart; a cloud forms upwind of its place, is whole as it passes it, and thins away downwind, and by then the
  // other of the pair is forming. All of it once a lap, so that the lap repeats.
  const hash = (n: number) => frac(Math.sin(n * 12.9898 + 4.1) * 43758.5453);
  const setTheir = (t: number, loopS: number) => {
    const N = Math.min(placed.length, LIVE ? MOST >> 1 : MOST);
    const moving = LIVE && look.breathe > 0;
    const wa = look.windTurn * deg;
    for (let i = 0; i < MOST; i++) {
      const n = i % Math.max(1, N);
      const copy = N ? Math.floor(i / N) : 9;
      const C = their[ROWS * i + 2];
      if (!N || copy > (moving ? 1 : 0)) {
        C.w = 0;
        continue;
      }
      const pl = placed[n];
      // (the other of a pair is another cloud, turned another way: so the lap's two halves are not the same)
      const vol = copy ? (pl.vol + 1 + Math.floor(hash(n + 31) * (sources.length - 1))) % sources.length : pl.vol;
      const turn = pl.turn + copy * (1.3 + 3 * hash(n + 53));
      const sz = sources[vol].size;
      const s1 = sz[0] / pl.wide; // cells a metre
      let much = 1;
      let go = 0;
      if (moving) {
        const ph = frac(t + hash(n) + 0.5 * copy);
        const a = Math.min(1, ph / 0.3);
        const b = Math.min(1, (1 - ph) / 0.3);
        much = a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
        go = look.wind * loopS * (0.75 + 0.5 * hash(n + 77)) * (ph - 0.5);
      }
      their[ROWS * i].set(pl.at[0] + Math.cos(wa) * go, pl.at[1], pl.at[2] + Math.sin(wa) * go, s1);
      their[ROWS * i + 1].set(Math.cos(turn), Math.sin(turn), s1 / pl.tall, stack.from[vol]);
      C.set(sz[0], sz[1], sz[2], much);
      their[ROWS * i + 3].set(stackLow.from[vol], stackMax.from[vol], 0, 0);
    }
  };
  const worker = new Worker(new URL("../ascent/bake.worker.ts", import.meta.url), { type: "module" });
  // (and one for the wind round the stone alone: it is the longest of what is worked out at the start, and waits for none of the rest)
  const windWorker = AROUND ? new Worker(new URL("../ascent/bake.worker.ts", import.meta.url), { type: "module" }) : null;
  let jobId = 0;
  let composed = "";
  let lighted = "";
  const sunDir = () => {
    const a = look.sunTurn * deg;
    const h = look.sunHeight * deg;
    return new Vector3(Math.cos(h) * Math.sin(a), Math.sin(h), Math.cos(h) * Math.cos(a));
  };
  let blown = "";
  const blow = () => {
    const k = `${look.aroundFar} ${look.aroundLate} ${look.aroundPull}`;
    if (!AROUND || k === blown) return ((state.flow = true), undefined);
    blown = k;
    state.flow = false;
    // (the wind the stone meets is its own going through the clouds: along the picture)
    windWorker!.postMessage({ type: "flow", turn: 0, far: look.aroundFar, late: look.aroundLate, pull: look.aroundPull, stone: { boxes, walls }, wrap: true } satisfies Flow);
  };
  const bake = () => {
    const ck = JSON.stringify([look.seed, look.deck, look.size, look.tall, look.edge0, look.edge1, look.clear, look.clearTo, look.behind]);
    const lk = JSON.stringify([ck, look.hold, look.under, look.stoneWhite, look.rounds, look.dirs, look.sunTurn, look.sunHeight]);
    // (moving: whatever was asked, the light is let settle before the picture counts)
    if (LIVE) {
      state.busy = true;
      state.warm = Math.min(state.warm, 30);
    }
    if (lk === lighted) return blow();
    state.busy = true;
    state.baked = false;
    state.warm = 0;
    if (ck !== composed) {
      composed = ck;
      const job: Compose = {
        type: "compose",
        urls: sources.map((c) => c.name).map((c) => `${import.meta.env.BASE_URL}clouds/${c}.vol`),
        places: clouds(),
        edge: [look.edge0, look.edge1],
        clear: [look.clear, look.clearTo],
        behind: look.behind,
        segs: clearWay(),
        stone: { boxes, walls },
        wrap: true,
        lean: LIVE,
        eyes: [-1, -0.5, 0, 0.5, 1].map((f) => {
          const e = eyeWay(f * SWAY * look.sway);
          return toGrid(-e[0], -e[1], -e[2]);
        }),
      };
      worker.postMessage(job);
    }
    lighted = lk;
    const s = sunDir();
    const job: Light = { type: "light", id: ++jobId, hold: look.hold, sun: [s.x, s.y, s.z], rho: look.stoneWhite, under: look.under, rounds: LIVE ? 2 : look.rounds, dirs: look.dirs, lean: LIVE };
    worker.postMessage(job);
    blow();
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fill = (t: Data3DTexture, data: any) => {
    t.image.data = data;
    t.needsUpdate = true;
  };
  const heard = (e: MessageEvent) => {
    const m = e.data;
    if (m.type === "log") console.log(m.text);
    else if (m.type === "clouds") {
      // (the clouds laid out once, for the still take: moving, the card lays them out every frame)
      if (m.dens) {
        fill(densTex, m.dens);
        fill(skipTex, m.skip);
        fill(whoTex, m.who);
      }
      fill(maskTex, m.mask);
      placed = m.places as Place[];
      state.warm = 0;
    } else if (m.type === "stone") {
      // (the stone in the light's cells: read where it has slid to, a cell being stone by as much as it is full. And
      // how far each cell is from it, up to 4 m: the air about it that clouds thin in)
      if (IN_LIGHT) fill(stoneTex, m.tex);
      const [hx, hy, hz] = dimsOf(grid.light);
      const far = 4 / grid.light;
      const d = new Float32Array(hx * hy * hz);
      for (let o = 0; o < d.length; o++) d[o] = m.tex[4 * o + 3] >= 128 ? 0 : far;
      // (out from the stone a cell at a time, both ways through the block, twice: it repeats across the picture)
      for (let pass = 0; pass < 4; pass++) {
        const back = pass & 1;
        for (let a = 0; a < d.length; a++) {
          const o = back ? d.length - 1 - a : a;
          const i = o % hx;
          const j = Math.floor(o / hx) % hy;
          const k = Math.floor(o / (hx * hy));
          const sg = back ? 1 : -1;
          let v = d[o];
          for (let c = -1; c <= 1; c++)
            for (let b = -1; b <= 1; b++) {
              const kk = k + sg;
              const jj = j + c;
              if (kk < 0 || kk >= hz || jj < 0 || jj >= hy) continue;
              v = Math.min(v, d[(kk * hy + jj) * hx + ((i + b + hx) % hx)] + Math.hypot(1, c, b));
            }
          for (let b = -1; b <= 1; b++) {
            const jj = j + sg;
            if (jj < 0 || jj >= hy) continue;
            v = Math.min(v, d[(k * hy + jj) * hx + ((i + b + hx) % hx)] + Math.hypot(1, b));
          }
          v = Math.min(v, d[(k * hy + j) * hx + ((i + sg + hx) % hx)] + 1);
          d[o] = v;
        }
      }
      const out = new Uint8Array(d.length);
      for (let o = 0; o < d.length; o++) out[o] = Math.round((255 * Math.min(d[o], far)) / far);
      fill(haloTex, out);
    } else if (m.type === "shadow") fill(stoneSun, m.tex);
    else if (m.type === "flow") {
      fill(flowTex, m.tex);
      state.flow = true;
      state.warm = Math.min(state.warm, 30);
    } else if (m.type === "source") {
      fill(srcTex, m.block);
      fill(srcLow, m.low);
      fill(srcMax, m.most);
      state.source = true;
    } else if (m.id !== jobId) return;
    else if (m.type === "sun") fill(sunTex, m.tex);
    else if (m.type === "light") {
      if (m.tex) fill(lightTex, m.tex);
      state.round = m.round;
      if (m.round === m.of) {
        state.baked = true;
        if (!LIVE) {
          state.busy = false;
          loaderReady();
        }
      }
    }
  };

  worker.onmessage = heard;
  if (windWorker) windWorker.onmessage = heard;

  // ---- his walk: how far along (S) for each moment of the clip's cycle (phase). On the flights a cycle is two
  // treads, his feet landing in the middle of them; on the level it is a proper stride; the changes between are
  // stretched so that the phase comes right at the next flight, and whole at the end of the lap ----
  const gait = (() => {
    const st = 2 * TREAD;
    const pad = 0.6;
    const r1 = way.zones[0].first;
    const r2 = way.zones[1].first;
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const c = pt + ((st / walker.stride) * walker.at(lf.z, pt) + 0.06 - TREAD / 2) / st;
    const z1 = [r1 - pad, r1 + (way.zones[0].steps - 1) * TREAD + pad];
    const z2 = [r2 - pad, r2 + (way.zones[1].steps - 1) * TREAD + pad];
    const gaps = [
      [z1[1], z2[0]],
      [z2[1], z1[0] + way.total],
    ];
    const onStairs = (z1[1] - z1[0] + z2[1] - z2[0]) / st;
    const g1 = gaps[0][1] - gaps[0][0];
    const g2 = gaps[1][1] - gaps[1][0];
    const d1 = Math.max(0.5, Math.round((g1 / (g1 < 3 ? st : look.stride)) * 2) / 2);
    const N = Math.round(onStairs + d1 + g2 / look.stride);
    const d2 = N - onStairs - d1;
    // the rate of phase along the way, and its sum
    const M = 8192;
    const ds = way.total / M;
    const rate = new Float32Array(M + 1);
    const plateau = (x: number, a: number, b: number) => {
      const ramp = Math.min(1.5, (b - a) / 2);
      return sstep(0, ramp, x - a) * sstep(0, ramp, b - x);
    };
    const area = (a: number, b: number) => {
      let s = 0;
      for (let i = 0; i < 400; i++) s += plateau(a + ((i + 0.5) * (b - a)) / 400, a, b);
      return (s * (b - a)) / 400;
    };
    const rA = [1 / st + (d1 - g1 / st) / area(gaps[0][0], gaps[0][1]), 1 / st + (d2 - g2 / st) / area(gaps[1][0], gaps[1][1])];
    const rateAt = (S: number) => {
      const x = z1[0] + ((((S - z1[0]) % way.total) + way.total) % way.total);
      for (let k = 0; k < 2; k++) if (x > gaps[k][0] && x < gaps[k][1]) return 1 / st + (rA[k] - 1 / st) * plateau(x, gaps[k][0], gaps[k][1]);
      return 1 / st;
    };
    // (the table starts at the first flight's zone, where the phase is known)
    const S0 = z1[0];
    const P0 = (S0 - r1) / st + c;
    const ph = new Float64Array(M + 1);
    for (let i = 0; i <= M; i++) rate[i] = rateAt(S0 + i * ds);
    ph[0] = 0;
    for (let i = 1; i <= M; i++) ph[i] = ph[i - 1] + 0.5 * (rate[i - 1] + rate[i]) * ds;
    const scale = N / ph[M]; // (the sums are near enough; made exact)
    for (let i = 0; i <= M; i++) ph[i] *= scale;
    const phaseOf = (S: number) => {
      const x = (S - S0) / way.total;
      const lap = Math.floor(x);
      const f = (x - lap) * M;
      const i = Math.min(M - 1, Math.floor(f));
      return P0 + lap * N + ph[i] + (ph[i + 1] - ph[i]) * (f - i);
    };
    const wayOf = (p: number) => {
      const x = (p - P0) / N;
      const lap = Math.floor(x);
      const v = (x - lap) * N;
      let lo = 0;
      let hi = M;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (ph[mid] <= v) lo = mid;
        else hi = mid;
      }
      return S0 + lap * way.total + (lo + (v - ph[lo]) / Math.max(ph[hi] - ph[lo], 1e-12)) * ds;
    };
    const strideAt = (S: number) => 1 / (rateAt(S) * scale);
    console.log(
      `meet: ${way.total.toFixed(2)} m a period, ${N} cycles of his walk (${onStairs} on the flights, ${d1} and ${d2} between: ${(g1 / d1).toFixed(2)} and ${(g2 / d2).toFixed(2)} m a cycle); ${((N * walker.duration) / look.walk).toFixed(1)} s a lap`,
    );
    return { N, P0, phaseOf, wayOf, strideAt };
  })();
  // when in the lap he steps across each gap, and how far the eye is turned then; between them it goes from one to the
  // next and is still at both (and nearly still for a while about each, so that the two pieces hold together under him)
  const tHop = way.joins.map((j) => frac((gait.phaseOf(j) - gait.P0) / gait.N));
  const swayAt = (t: number) => {
    const n = tHop.length;
    let i = n - 1;
    for (let k = 0; k < n; k++) if (t >= tHop[k]) i = k;
    const a = tHop[i];
    const b = tHop[(i + 1) % n];
    const x = frac(t - a) / Math.max(frac(b - a), 1e-6);
    const e = x * x * x * (x * (x * 6 - 15) + 10);
    return look.sway * (hopTurns[i] + (hopTurns[(i + 1) % n] - hopTurns[i]) * e);
  };
  const viewAt = (t: number) => {
    const rise = Math.min(86 * deg, Math.max(4 * deg, Math.atan(VIEW_T / Math.SQRT2) + look.tilt * deg));
    const fwd = new Vector3(-Math.cos(rise) * Math.SQRT1_2, -Math.sin(rise), -Math.cos(rise) * Math.SQRT1_2).applyAxisAngle(new Vector3(0, 1, 0), swayAt(t) + look.turn * deg);
    const right = new Vector3().crossVectors(fwd, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, fwd);
    return { fwd, right, up };
  };
  // where he is at a moment of the lap: on the way, and in the picture's world, where the stone has slid back under him
  const ALONGV = new Vector3(...ALONG);
  const himAt = (t: number) => {
    const ph = gait.P0 + t * gait.N;
    const S = gait.wayOf(ph);
    const a = way.at(S);
    const off = new Vector3(...way.moved(way.crossed(S))).addScaledVector(ALONGV, -t);
    return { ph, S, a, off };
  };
  // what the eye turns about: the middle of where he goes
  const PIVOT = new Vector3(0.9, 1.4, -3.3);
  // His drift about the picture through a lap (he is slow on the flights and the stone is not), smoothed: the eye goes
  // with some of it
  const drift = (() => {
    const n = 360;
    const raw = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const h = himAt(t);
      const v = viewAt(t);
      const p = new Vector3(h.a.x, way.floorU(h.S, true) + 0.9, h.a.z).add(h.off).sub(PIVOT);
      raw[2 * i] = p.dot(v.right);
      raw[2 * i + 1] = p.dot(v.up);
    }
    const out = new Float32Array(2 * n);
    const sg = n * 0.055;
    for (let i = 0; i < n; i++) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      for (let d = -Math.ceil(3 * sg); d <= 3 * sg; d++) {
        const w = Math.exp((-0.5 * d * d) / (sg * sg));
        const j = (((i + d) % n) + n) % n;
        sx += w * raw[2 * j];
        sy += w * raw[2 * j + 1];
        sw += w;
      }
      out[2 * i] = sx / sw;
      out[2 * i + 1] = sy / sw;
    }
    return (t: number) => {
      const f = frac(t) * n;
      const i = Math.floor(f) % n;
      const j = (i + 1) % n;
      return [out[2 * i] + (out[2 * j] - out[2 * i]) * (f - Math.floor(f)), out[2 * i + 1] + (out[2 * j + 1] - out[2 * i + 1]) * (f - Math.floor(f))];
    };
  })();
  // his way through the air, for the clouds to keep clear of: in the clouds' turned grid, broken where he steps across
  function clearWay() {
    const out: [V3, V3][] = [];
    const n = 96;
    let last: V3 | null = null;
    let lastN = 0;
    for (let i = 0; i <= n; i++) {
      const h = himAt(Math.min(i / n, 0.9999));
      const p = toGrid(h.a.x + h.off.x, way.floorU(h.S, true) + h.off.y + 1, h.a.z + h.off.z);
      const c = way.crossed(h.S);
      if (last && c === lastN) out.push([last, p]);
      last = p;
      lastN = c;
    }
    return out;
  }

  // The eye in the hand: drag turns it about what it looks at, shift or the right button slides it, the wheel comes
  // closer, a double click lets it go back to the diagonal (where the stairs join)
  const eye = { pan: new Vector3(), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), perPx: 0.02, home: false, held: -1, x: 0, y: 0, slide: false };
  const onDown = (e: PointerEvent) => {
    eye.held = e.pointerId;
    eye.x = e.clientX;
    eye.y = e.clientY;
    eye.slide = e.shiftKey || e.button === 2;
    eye.home = false;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== eye.held) return;
    const dx = e.clientX - eye.x;
    const dy = e.clientY - eye.y;
    eye.x = e.clientX;
    eye.y = e.clientY;
    if (eye.slide) eye.pan.addScaledVector(eye.right, -dx * eye.perPx).addScaledVector(eye.up, dy * eye.perPx);
    else {
      look.turn = ((((look.turn - dx * 0.3 + 180) % 360) + 360) % 360) - 180;
      look.tilt = Math.min(50, Math.max(-31, look.tilt + dy * 0.3));
    }
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === eye.held) eye.held = -1;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    look.view = Math.min(30, Math.max(2, look.view * Math.exp(e.deltaY * 0.0015)));
  };
  const onHome = () => {
    eye.home = true;
  };
  const onMenu = (e: Event) => e.preventDefault();
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onHome);
  canvas.addEventListener("contextmenu", onMenu);
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";

  // A figure walking a way: where its feet are for a moment of its walk's cycle (each where it was put down, or on its
  // way to where it will be), its hips over them, and its legs solved to reach. tr: the way, and how far along it each
  // moment of the cycle is; off: where the way's own numbers are in the world just now
  type Track = { wayOf: (p: number) => number; strideAt: (S: number) => number; floorU: (q: number, ramp?: boolean) => number; at: (q: number) => { x: number; z: number; hx: number; hz: number } };
  const walkOn = (wk: Walker, tr: Track, ph: number, S: number, off: Vector3) => {
    const a = tr.at(S);
    const yOf = (v: number) => v + off.y; // (heights are kept unrolled, always rising; this brings one to where he is)
    const probe = 0.06;
    const swing = (f0: number, f1: number, q: number) => {
      const h = 0.5 * (f1 - f0);
      const two = sstep(0.0, 0.2, q) + sstep(0.45, 0.7, q);
      return f0 + h * two + (Math.abs(h) > 1e-3 ? 0.035 * Math.sin(Math.PI * q) : 0);
    };
    const i = wk.idx(ph);
    const feet = wk.feet.map((ft) => {
      const sgAt = (p: number) => tr.strideAt(tr.wayOf(p)) / wk.stride;
      // on the ground: where it came down, plus how far the clip's own ankle has travelled over the ground since (it
      // does: forward as the foot rolls flat off its heel, and again as the heel comes up over the toes, 15 cm in all;
      // held dead still, the back leg is left too far behind, the hips sink to reach it and the front knee folds)
      const roll = (pa: number, to: number) => sgAt(pa) * (wk.at(ft.z, to) - wk.at(ft.z, ft.lastTouch[i]) + wk.stride * frac(to - ft.lastTouch[i]));
      if (ft.planted[i]) {
        const pa = ph - frac(ph - ft.lastTouch[i]);
        const pin = tr.wayOf(pa) + sgAt(pa) * wk.at(ft.z, ft.lastTouch[i]);
        return { Sf: pin + roll(pa, ph), floor: tr.floorU(pin + probe) };
      }
      // in the air: from where it stood (the same place the planted branch gave it, so lifting off moves nothing) to
      // where it will be put down, as far along as the clip's own foot is between its lift-off and its touchdown
      const pl = ph - frac(ph - ft.lastLift[i]);
      const pn = ph + frac(ft.nextTouch[i] - ph);
      const pt = ph - frac(ph - ft.lastTouch[i]);
      const cl = tr.wayOf(pl) + sgAt(pl) * wk.at(ft.z, ft.lastLift[i]);
      const pin = tr.wayOf(pt) + sgAt(pt) * wk.at(ft.z, ft.lastTouch[i]);
      const sl = pin + roll(pt, ft.lastLift[i]);
      const sn = tr.wayOf(pn) + sgAt(pn) * wk.at(ft.z, ft.nextTouch[i]);
      const q = clamp((S + sgAt(ph) * wk.at(ft.z, ph) - cl) / Math.max(sn - cl, 1e-6), 0, 1);
      return { Sf: sl + (sn - sl) * q, floor: swing(tr.floorU(pin + probe), tr.floorU(sn + probe), q) };
    });
    const rootU = 0.5 * (feet[0].floor + feet[1].floor) - 0.01;
    const yaw = Math.atan2(a.hx, a.hz);
    wk.root.position.set(a.x + off.x, yOf(rootU), a.z + off.z);
    wk.root.rotation.set(0, yaw, 0);
    wk.root.scale.setScalar(1);
    wk.root.updateMatrixWorld(true);
    wk.pose(ph, 0.6);
    const face = new Vector3(a.hx, 0, a.hz);
    const spine = wk.bones.get("spine");
    if (spine) {
      const slope = (tr.floorU(S + 0.5, true) - tr.floorU(S - 0.5, true)) / (RISE / TREAD);
      const qd = new Quaternion().setFromAxisAngle(new Vector3(face.z, 0, -face.x), look.lean * slope * deg);
      const pw = spine.parent!.getWorldQuaternion(new Quaternion());
      const w = spine.getWorldQuaternion(new Quaternion()).premultiply(qd);
      spine.quaternion.copy(pw.invert().multiply(w));
      spine.updateMatrixWorld(true);
    }
    // His feet's pitch. The clip's is a long level stride's: toes 38 degrees up coming in to land on the heel, 70 down
    // leaving. On a flight a step is under half as long and the foot comes down on a tread from above: it lands flat,
    // and leaves with the heel less far up. (Kept as it was, the ankle was bent further than an ankle goes, and the
    // skin of the shin with it.)
    const sgNow = tr.strideAt(S) / wk.stride;
    const kUp = sstep(0.5, 0.95, sgNow);
    const kDn = 0.45 + 0.55 * kUp;
    wk.feet.forEach((_, j) => {
      const p = wk.pitch(j);
      wk.tilt(j, (p > 0 ? kUp : kDn) * p - p);
      const so = wk.soles[j];
      if (so.tb !== so.fb) {
        so.tb.quaternion.copy(wk.restToe[j].clone().slerp(so.tb.quaternion, kDn));
        so.tb.updateMatrixWorld(true);
      }
    });
    const ANKLE = [72 * deg, 135 * deg]; // the least and most angle between shin and foot
    const goals = wk.feet.map((ft, j) => {
      // a foot is where it was put down on the way, wherever the way has turned since; one across a gap from him is
      // drawn on his side of it (on the same line of sight, which is where it looks to be)
      const f = tr.at(feet[j].Sf);
      // (to his side: `stance` from the line he walks, with the clip's own sway about that; the clip alone has his
      // feet twice as far apart, his legs resting wider than its. Up: standing on whichever of heel, ball and toe is
      // lowest as the foot is turned, so it comes down on its heel and leaves from its toes; the clip's clearance between)
      const lat = (j ? -1 : 1) * look.stance + 0.5 * (wk.at(ft.x, ph) - ft.side);
      return new Vector3(f.x + off.x + f.hz * lat, yOf(feet[j].floor) + wk.standing(j) + wk.at(ft.clear, ph), f.z + off.z - f.hx * lat);
    });
    // his hips come down as far as the longer-stretched leg needs to keep a little bend in it (as hips do: they are
    // lowest with both feet down and far apart), easing in so the drop has no corner
    let drop = 0;
    const _v = new Vector3();
    wk.feet.forEach((ft, j) => {
      const pa = ft.up.getWorldPosition(new Vector3());
      const want = 0.985 * (pa.distanceTo(ft.knee.getWorldPosition(_v)) + _v.distanceTo(ft.ankle.getWorldPosition(new Vector3())));
      const T = goals[j];
      const h2 = (T.x - pa.x) ** 2 + (T.z - pa.z) ** 2;
      const dy = pa.y - T.y;
      if (h2 + dy * dy > want * want && dy > 0) drop = Math.max(drop, dy - Math.sqrt(Math.max(want * want - h2, 0)));
    });
    drop = Math.min((drop * drop) / (drop + 0.02), 0.14);
    if (drop > 0) {
      wk.root.position.y -= drop;
      wk.root.updateMatrixWorld(true);
    }
    wk.feet.forEach((ft, j) => wk.ik(ft, goals[j], face, true));
    // and an ankle only bends so far: past that the foot goes with the shin (the heel comes up off the tread as the
    // knee goes on ahead of it), and the leg is solved again for the ankle's new height
    wk.feet.forEach((ft, j) => {
      const b = wk.ankleBend(j);
      const past = Math.max(ANKLE[0] - b, 0) - Math.max(b - ANKLE[1], 0); // toes too near the shin: more than nothing
      if (Math.abs(past) < 1e-4) return;
      const was = wk.standing(j);
      wk.tilt(j, -past);
      goals[j].y += wk.standing(j) - was;
      wk.ik(ft, goals[j], face, true);
    });
    return { feet, drop, i };
  };
  const heroTrack: Track = { wayOf: gait.wayOf, strideAt: gait.strideAt, floorU: way.floorU, at: way.at };

  // ---- the one who comes after him. Out of the first tower's door a little after he has gone by it, round the corner
  // and along the bridge after him; and when he gets to its end the eye has turned, the next piece is no longer there,
  // and he stops at the edge. He waits there until the eye has swung back and the gap is shut again, half a lap late,
  // and goes on: over it, up the next flight (a little slower than the other, to be at its top as that gap shuts), on
  // to the second bridge and straight in at its tower's door, as the next one comes out of the next first tower.
  // From the bridge on his way is the other's own, walked late: he is where the other was at some earlier moment, so
  // his feet come down where the other's did, on every tread ----
  const chaser = (() => {
    const loopS = (gait.N * walker.duration) / look.walk;
    const K = way.knots[1].at; // (the first bridge's corner, on the way as it is kept: unrolled)
    const arc = (Math.PI / 2) * TURN;
    const a0 = 1.8 + 1.2 - TURN; // from inside the tower to where he begins to turn
    const Sb = way.legs[2].s0; // where the bridge's straight begins
    const Sin = Sb - arc - a0;
    const L4 = way.legs[4]; // the second flight's straight: he goes on along it, past where the other turns
    const Sx = way.legs[5].s0;
    const at = (q: number) => {
      if (q < Sb - arc) return { x: K[0], z: K[1] - TURN - (Sb - arc - q), hx: 0, hz: 1 };
      if (q < Sb) {
        const an = (q - (Sb - arc)) / TURN;
        return { x: K[0] + TURN * (1 - Math.cos(an)), z: K[1] - TURN + TURN * Math.sin(an), hx: Math.sin(an), hz: Math.cos(an) };
      }
      if (q < Sx) return way.at(q);
      return { x: L4.p[0] + L4.d[0] * (q - L4.s0), z: L4.p[1] + L4.d[1] * (q - L4.s0), hx: L4.d[0], hz: L4.d[1] };
    };
    const track: Track = { wayOf: gait.wayOf, strideAt: gait.strideAt, floorU: (q, ramp) => way.floorU(Math.max(q, Sb), ramp), at };
    // when in the lap the other is so far along
    const H = (S: number) => (gait.phaseOf(S) - gait.P0) / gait.N;
    // (he stands with both feet down: the two moments of his walk's cycle that have them furthest apart, one with each
    // foot in front; and stops at the last such moment the other had before the bridge's end)
    const stops = [0, 1].map((lead) => {
      let best = -1;
      let stop = 0;
      for (let k = 0; k < chaserW.N; k++) {
        if (!chaserW.feet[0].planted[k] || !chaserW.feet[1].planted[k]) continue;
        const p = k / chaserW.N;
        const apart = chaserW.at(chaserW.feet[lead].z, p) - chaserW.at(chaserW.feet[1 - lead].z, p);
        if (apart > best) {
          best = apart;
          stop = p;
        }
      }
      return stop;
    });
    const phEdge = gait.phaseOf(way.joins[1] - 0.3);
    const tauStop = (Math.max(...stops.map((q) => Math.floor(phEdge - q) + q)) - gait.P0) / gait.N;
    const corner = way.legs[1];
    const tOut = frac(H(corner.s0 + corner.len / 2)) + 1.4 / loopS;
    const tEnd = tHop[1] + 5.2 / loopS;
    const tau0 = H(Sin);
    const tShut = tHop[3] + (tHop[3] < tEnd ? 1 : 0); // the gap at the bridge's end, shut again
    const tGo = tShut - (2 * (tHop[1] - tauStop)) / 0.9;
    const tNext = tHop[0] + (tHop[0] < tShut ? 1 : 0); // and the one at the top of the flight after it
    const tIn = tOut + 1;
    const tauIn = H(Sx + TURN + 1.2 + 0.9 + 0.6); // (well inside the second tower's door)
    if (!(tOut < tEnd && tEnd < tGo && tShut < tNext && tNext < tIn)) console.warn("meet: the one who comes after has no time for his way");
    const herm = (u: number, u0: number, p0: number, m0: number, u1: number, p1: number, m1: number) => {
      const h = u1 - u0;
      const x = clamp((u - u0) / h, 0, 1);
      const [x2, x3] = [x * x, x * x * x];
      return p0 * (2 * x3 - 3 * x2 + 1) + m0 * h * (x3 - 2 * x2 + x) + p1 * (-2 * x3 + 3 * x2) + m1 * h * (x3 - x2);
    };
    // where on the way he is at a moment of the lap, and at what moment of his walk
    const whereAt = (t: number) => {
      const since = frac(t - tOut); // of a lap, since he came out
      const u = tOut + since;
      let tau: number;
      if (u < tEnd) {
        // (off at a walk at once: he is not seen before he is through the door; slowing to a stand at the end)
        const x = since / (tEnd - tOut);
        const k = 0.16;
        tau = tau0 + (tauStop - tau0) * (x < 1 - k ? x / (1 - k / 2) : 1 - ((1 - x) * (1 - x)) / (2 * k * (1 - k / 2)));
      } else if (u < tGo) tau = tauStop;
      else if (u < tShut) tau = herm(u, tGo, tauStop, 0, tShut, tHop[1], 0.9);
      else if (u < tNext) tau = herm(u, tShut, tHop[1], 0.9, tNext, tHop[2], 1);
      else tau = herm(u, tNext, tHop[2], 1, tIn, tauIn, 1.2);
      const ph = gait.P0 + tau * gait.N;
      // (whose lap he belongs to: the one he came out in, so after the lap's end he is a period back with his stone)
      return { S: gait.wayOf(ph), ph, lapsBack: t < tOut ? 1 : 0, since };
    };
    return { track, whereAt, Sb, tOut, tEnd, tGo, tShut, tNext, tauStop, H };
  })();
  // the gap nearest a place on the way: which, and how far past it (before it: less than nothing)
  const gapOf = (S: number) => {
    let near = 0;
    let toJoin = 1e9;
    way.joins.forEach((j, k) => {
      const d = S - j - way.total * Math.round((S - j) / way.total);
      if (Math.abs(d) < Math.abs(toJoin)) {
        toJoin = d;
        near = k;
      }
    });
    return { near, toJoin };
  };

  // ---- birds. A flock on one closed way through the air, once round in a lap, that twice comes down from behind and
  // goes through an arch under a bridge toward the eye. The way is points at moments, a curve through them; those
  // about an arch are given in the stone's own frame and put where the stone is at their moment, so the way goes
  // straight through the arch as it slides. A bird flies the way a little late, and so many metres on as the stone
  // slides in that time: so every one of them goes through the same hole. They draw together for an arch and spread
  // again after. One mesh, its corners worked out here every frame ----
  const flock = (() => {
    const N = 14;
    const BIG = 0.58; // (of a bird drawn 1.3 m from wing tip to wing tip)
    const loopS = (gait.N * walker.duration) / look.walk;
    const RV = new Vector3(Math.SQRT1_2, 0, -Math.SQRT1_2); // to the right in the picture
    const DV = new Vector3(Math.SQRT1_2, 0, Math.SQRT1_2); // toward the eye, level
    const knots: { t: number; p: Vector3 }[] = [];
    const inStone = (t: number, x: number, y: number, z: number) => knots.push({ t, p: new Vector3(x, y, z).addScaledVector(ALONGV, -t) });
    const inView = (t: number, r: number, d: number, y: number) => knots.push({ t, p: PIVOT.clone().addScaledVector(RV, r).addScaledVector(DV, d).setY(y) });
    const passes: number[] = [];
    // (through an arch at c, in the stone's frame, at the moment tp; then off to one side)
    const pass = (tp: number, c: V3, turn: number, from: number) => {
      const s = 1 / loopS;
      passes.push(tp);
      inStone(tp - 3.0 * s, c[0] + from, c[1] + 11.5, c[2] - 24);
      inStone(tp - 1.3 * s, c[0], c[1] + 0.7, c[2] - 10.5);
      inStone(tp, c[0], c[1], c[2]);
      inStone(tp + 1.0 * s, c[0] + 0.5 * turn, c[1] + 0.6, c[2] + 8);
      inStone(tp + 2.4 * s, c[0] + 7 * turn, c[1] + 5, c[2] + 17);
    };
    // the arches under the two bridges (plan.ts: walls along x)
    const under = walls.filter((w) => w.along === "x" && w.arches.length > 1);
    const hole = (w: (typeof walls)[number], k: number): V3 => [w.arches[k].c, w.arches[k].spring + w.arches[k].hw - 1.15, (w.b0 + w.b1) / 2];
    // (between the arches, wide round behind and above, out of the picture: so many m right, toward the eye, up)
    inView(0.01, 4, 24, 7);
    inView(0.1, 34, 8, 13);
    inView(0.2, 36, -34, 17);
    pass(0.37, hole(under[0], 1), -0.05, -2);
    inView(0.52, -22, -6, 12);
    inView(0.63, 4, -34, 16);
    inView(0.715, 27, -36, 15);
    pass(0.86, hole(under[1], 1), 1, -5.5);
    knots.sort((a, b) => a.t - b.t);
    const n = knots.length;
    const knot = (j: number) => {
      const a = knots[((j % n) + n) % n];
      return { t: a.t + Math.floor(j / n), p: a.p };
    };
    const [m1, m2] = [new Vector3(), new Vector3()];
    const at = (t: number, out: Vector3) => {
      const u = frac(t);
      let i = n - 1;
      while (i >= 0 && knots[i].t > u) i--;
      const [a, b, c, d] = [knot(i - 1), knot(i), knot(i + 1), knot(i + 2)];
      const h = c.t - b.t;
      const s = (u - b.t) / h;
      m1.subVectors(c.p, a.p).multiplyScalar(h / (c.t - a.t));
      m2.subVectors(d.p, b.p).multiplyScalar(h / (d.t - b.t));
      const [s2, s3] = [s * s, s * s * s];
      return out
        .copy(b.p)
        .multiplyScalar(2 * s3 - 3 * s2 + 1)
        .addScaledVector(m1, s3 - 2 * s2 + s)
        .addScaledVector(c.p, -2 * s3 + 3 * s2)
        .addScaledVector(m2, s3 - s2);
    };
    // each bird: how late (s), where in the flock across and up, its wings' beats in a lap and when it glides
    const birds = Array.from({ length: N }, (_, j) => ({
      late: (1.7 * (j + hash(j + 3))) / N,
      sx: Math.cos(6.283 * hash(j + 11)) * Math.sqrt(hash(j + 23)),
      sy: Math.sin(6.283 * hash(j + 11)) * Math.sqrt(hash(j + 23)),
      beats: 118 + Math.floor(22 * hash(j + 37)),
      glide: 9 + Math.floor(6 * hash(j + 41)),
      ph: hash(j + 53),
      sway: 5 + Math.floor(5 * hash(j + 67)),
    }));
    const TRIS = 15;
    const pos = new Float32Array(N * TRIS * 9);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(pos, 3));
    geo.setAttribute("normal", new BufferAttribute(new Float32Array(N * TRIS * 9), 3));
    const mat = new MeshLambertNodeMaterial({ side: DoubleSide });
    lit(mat, vec3(0.085, 0.1, 0.135));
    const mesh = new Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    const [P, A, B, f, r, up, acc, c] = Array.from({ length: 8 }, () => new Vector3());
    const cs = birds.map(() => new Vector3());
    const E = 0.25 / loopS; // (a quarter of a second each way, to tell which way it flies and how it turns)
    const update = (t: number) => {
      let o = 0;
      // (a corner: so far forward, to the side, up, of the bird)
      const put = (a: number, b: number, d: number) => {
        pos[o++] = c.x + BIG * (f.x * a + r.x * b + up.x * d);
        pos[o++] = c.y + BIG * (f.y * a + r.y * b + up.y * d);
        pos[o++] = c.z + BIG * (f.z * a + r.z * b + up.z * d);
      };
      const tri = (v: number[][]) => v.forEach((q) => put(q[0], q[1], q[2]));
      for (const [k, b] of birds.entries()) {
        const tb = t - b.late / loopS;
        at(tb, P);
        at(tb - E, A);
        at(tb + E, B);
        f.subVectors(B, A).normalize();
        // (it banks into its turns: up is against its weight and the turn together)
        acc
          .copy(A)
          .add(B)
          .addScaledVector(P, -2)
          .multiplyScalar(1 / (0.25 * 0.25));
        up.set(0, 9.8, 0).addScaledVector(acc, 0.9);
        up.addScaledVector(f, -up.dot(f)).normalize();
        r.crossVectors(f, up);
        let tight = 0;
        for (const tp of passes) {
          const d = ((frac(tb - tp + 0.5) - 0.5) * loopS) / 2.3;
          tight = Math.max(tight, Math.exp(-d * d));
        }
        const wide = 2.3 + (0.36 - 2.3) * tight;
        const wob = 0.3 * (1 - tight) * Math.sin(6.283 * (b.sway * t + b.ph));
        c.copy(P)
          .addScaledVector(ALONGV, -b.late / loopS)
          .addScaledVector(r, b.sx * wide + wob)
          .addScaledVector(up, b.sy * wide * 0.7);
        cs[k].copy(c);
        // wings: beating, with spells of gliding; the outer half a little behind the inner
        const g = sstep(-0.35, 0.25, Math.sin(6.283 * (b.glide * t + b.ph)));
        const amp = 0.62 * (0.12 + 0.88 * g);
        const phi = 6.283 * (b.beats * t + b.ph);
        const a1 = 0.14 + amp * Math.sin(phi);
        const a2 = a1 + 0.6 * amp * Math.sin(phi - 1.0);
        const [N0, BK, L, R, T, U] = [
          [0.27, 0, 0],
          [-0.22, 0, 0],
          [0, -0.06, 0],
          [0, 0.06, 0],
          [0, 0, 0.05],
          [0, 0, -0.05],
        ];
        tri([N0, R, T]);
        tri([N0, T, L]);
        tri([N0, L, U]);
        tri([N0, U, R]);
        tri([BK, T, R]);
        tri([BK, L, T]);
        tri([BK, U, L]);
        tri([BK, R, U]);
        tri([BK, [-0.43, -0.07, 0], [-0.43, 0.07, 0]]);
        for (const sg of [-1, 1]) {
          const e = [sg * (0.05 + 0.3 * Math.cos(a1)), 0.02 + 0.3 * Math.sin(a1)];
          const tip = [e[0] + sg * 0.32 * Math.cos(a2), e[1] + 0.32 * Math.sin(a2)];
          const [RL, RT, EL, ET, TP] = [
            [0.12, sg * 0.05, 0.02],
            [-0.1, sg * 0.05, 0.02],
            [0.11, e[0], e[1]],
            [-0.09, e[0], e[1]],
            [-0.1, tip[0], tip[1]],
          ];
          tri([RL, EL, ET]);
          tri([RL, ET, RT]);
          tri([EL, TP, ET]);
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals();
    };
    // (to check the way with: when in a lap any bird is within pad of stone, and of which)
    const hits = (pad = 0.45, n = 720) => {
      const out: string[] = [];
      // (the roofs and their flags as boxes)
      const solid = [...boxes, ...roofs.map((r) => [r.x - r.w / 2, r.y, r.z - r.d / 2, r.x + r.w / 2, r.y + r.h + 1.3, r.z + r.d / 2])];
      const inStoneAt = (x: number, y: number, z: number) => {
        for (let m = -3; m <= 3; m++) {
          const [px, pz] = [x - m * ALONG[0], z - m * ALONG[2]];
          for (let k = 0; k < solid.length; k++) {
            const b = solid[k];
            if (px > b[0] - pad && px < b[3] + pad && y < b[4] + pad && pz > b[2] - pad && pz < b[5] + pad) return `box ${k} [${b.map((v) => v.toFixed(1))}]`;
          }
          for (let k = 0; k < walls.length; k++) {
            const w = walls[k];
            const [a, bb] = w.along === "x" ? [px, pz] : [pz, px];
            if (bb < w.b0 - pad || bb > w.b1 + pad) continue;
            const mid = (w.b0 + w.b1) / 2;
            const q = (da: number, dy: number) => (w.along === "x" ? wallAt(w, a + da, y + dy, mid) : wallAt(w, mid, y + dy, a + da));
            if (q(0, 0) || q(pad, 0) || q(-pad, 0) || q(0, pad) || q(0, -pad)) return `wall ${k}`;
          }
        }
        return "";
      };
      for (let i = 0; i < n; i++) {
        const t = i / n;
        update(t);
        cs.forEach((q, k) => {
          const h = inStoneAt(q.x + ALONG[0] * t, q.y, q.z + ALONG[2] * t);
          if (h) out.push(`${t.toFixed(4)} bird ${k} ${h} y ${q.y.toFixed(1)}`);
        });
      }
      return out;
    };
    return { update, at, knots, mesh, hits, cs };
  })();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbg: any = {};
  const place = (t: number) => {
    // the eye: down the diagonal, swaying about the upright
    const { fwd, right, up } = viewAt(t);
    eye.right.copy(right);
    eye.up.copy(up);
    const asp = width / height;
    const halfH = look.view / Math.min(1, asp);
    const halfW = halfH * asp;
    const dr = drift(t);
    const target = PIVOT.clone()
      .addScaledVector(right, look.across + look.follow * dr[0])
      .addScaledVector(up, look.height + look.follow * dr[1])
      .add(eye.pan);
    eye.perPx = (2 * halfH) / Math.max(1, canvas.clientHeight);
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    cam.near = 1;
    cam.far = 160;
    cam.position.copy(target).addScaledVector(fwd, -70);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // (where the eye was a frame ago, for the clouds gathered over frames)
    uPrevPos.value.copy(uCamPos.value);
    uPrevR.value.copy(uCamR.value);
    uPrevU.value.copy(uCamU.value);
    uPrevHalf.value.copy(uHalf.value);
    uCamPos.value.copy(cam.position);
    uCamR.value.copy(right);
    uCamU.value.copy(up);
    uCamF.value.copy(fwd);
    uHalf.value.set(halfW, halfH);
    // (the clouds' own picture is kept under 1.6 million rays, however big the window)
    if (look.cloudScale < 1) {
      const px = renderer.getDrawingBufferSize(new Vector2());
      const want = Math.min(look.cloudScale, Math.sqrt((1.6e6 * gov.rays) / Math.max(1, px.x * px.y)));
      if (Math.abs(want - cloudNow.getResolutionScale()) > 0.004) for (const r of [cloudNow, depthNow]) r.setResolutionScale(want);
    }
    {
      // (the rays sent: all of the clouds' picture, or every other one, in a picture half as wide. The size the
      // clouds' picture is about to have, as three will work it out when it draws it)
      const px = renderer.getDrawingBufferSize(new Vector2());
      const [W, H] = [Math.floor(px.x * cloudNow.getResolutionScale()), Math.floor(px.y * cloudNow.getResolutionScale())];
      const w = uTurn.value.y > 0.5 ? W : Math.ceil(W / 2);
      if (cloudLow.renderTarget.width !== w || cloudLow.renderTarget.height !== H) cloudLow.setSize(w, H);
      uInvLow.value.set(1 / Math.max(1, W), 1 / Math.max(1, H));
    }
    if (look.cloudScale < 1) uOff.value.copy(uInvLow.value).multiplyScalar(0.25);
    else uOff.value.set(0, 0);
    uAimG.value.set((target.x - target.z) * Q, target.y, (target.x + target.z) * Q);
    {
      const h = Math.hypot(fwd.x, fwd.z);
      uAheadG.value.set(((fwd.x - fwd.z) * Q) / h, 0, ((fwd.x + fwd.z) * Q) / h);
    }
    uNear.value = cam.near;
    uFar.value = cam.far;
    uNearD.value = cam.near;
    uFarD.value = cam.far;
    // the frieze, slid back by as much of a period as the lap has gone
    friezes.forEach((m, i) => {
      m.position.copy(ALONGV).multiplyScalar(COPIES[i] - t);
      m.updateMatrixWorld(true);
    });
    uSlide.value = t;
    {
      const loopS = (gait.N * walker.duration) / look.walk;
      uFall.value.set(t * loopS, Math.round(loopS * 0.8) / loopS, Math.round(loopS * 0.5) / loopS);
      uRun.value.set(Math.round(loopS * 0.25) / loopS, Math.round(loopS * 0.16) / loopS);
      // (the air past the stone: the stone goes a period a lap to the left of the picture, the clouds their own way)
      const wa = look.windTurn * deg;
      const [wr, wd] = [Math.hypot(ALONG[0], ALONG[2]) / loopS + look.wind * Math.cos(wa), look.wind * Math.sin(wa)];
      uFlagDir.value.set((wr + wd) * Q, 0, (wd - wr) * Q).normalize();
      uFlag.value.set(t, Math.round(loopS * 1.1), 0);
    }

    const sd = sunDir();
    const mid = PIVOT.clone().setY(0);
    sun.position.copy(mid).addScaledVector(sd, 80);
    sun.target.position.copy(mid);
    const sc = sun.shadow.camera;
    sc.left = -24;
    sc.right = 24;
    sc.top = 24;
    sc.bottom = -24;
    sc.near = 1;
    sc.far = 160; // (as the eye's own: his depth is written by the same rule in both, see uPull)
    sc.updateProjectionMatrix();
    sun.color.setRGB(...light.sun);
    uToneLo.value.set(...light.lo);
    uToneHi.value.set(...light.hi);
    uVeilC.value.set(...light.veil);
    uSkyLow.value.set(...light.skyLow);
    uSkyHigh.value.set(...light.skyHigh);
    uPuffLo.value.set(...light.puffLo);
    uPuffHi.value.set(...light.puffHi);
    uStoneC.value.set(...light.stone);
    uRimC.value.set(...light.rim);
    uGlow.value.set(...light.glow);
    uPaint.value = look.paint;
    uArch.value.set(look.arch, light.arch);
    {
      // (the sun's glow: off the picture's middle the way the sun is, seen from the eye)
      const [sr, su] = [sd.dot(right), sd.dot(up)];
      const k = 0.42 / Math.max(Math.hypot(sr, su), 1e-3);
      uHalo.value.set(0.5 + sr * k, 0.5 - su * k, sd.dot(fwd) > 0 ? light.halo : 0);
    }
    sun.intensity = look.sun;
    uSun.value.set(...light.sun).multiplyScalar(look.sun);
    uSky.value.set(...light.sky).multiplyScalar(look.sky);
    uBounce.value = look.bounce;
    uShade.value = look.shade;
    uHold.value = look.hold;
    uRho.value = look.stoneWhite;
    uUnder.value = look.under;
    uReach.value = look.reach;
    uJoints.value = look.joints;
    uEdge.value.set(look.edge0, look.edge1);
    uWear.value.set(look.wear, look.wearSize);
    uFine.value = look.fine;
    uVeil.value = look.veil;
    uOwn.value = look.own;
    uAround.value = look.around;
    uAway.value.set(look.away, 0.25, look.awayTo);
    uNook.value = look.nook;
    uCrisp.value = look.crisp;
    uCrease.value = look.crease;
    uSunG.value.set((sd.x - sd.z) * Q, sd.y, (sd.x + sd.z) * Q);
    {
      const hg = (g: number, c: number) => (1 - g * g) / (1 + g * g - 2 * g * c) ** 1.5;
      const c = sd.dot(new Vector3(-1, -VIEW_T, -1).normalize());
      uPhase.value.set(look.phase, 1 / (0.7 * hg(0.55, c) + 0.3 * hg(-0.25, c)), 0);
    }
    uAmbient.value = look.ambient;
    uSink.value = look.sink;
    uThick.value = look.thick;
    uStep.value = look.step;
    uStepOut.value.set(look.stepThin, look.stepAir);
    uJit.value.x = look.blue;
    uEven.value = look.even;
    uHeld.value = look.held;
    uAsk.value = look.ask;
    uDirect.value = look.direct;
    uScatter.value = look.scatter;
    uHaze.value.set(look.haze, look.hazeFrom, look.hazeTo);
    uMono.value = look.mono;
    uColour.value = look.colour;
    uLift.value = look.lift;
    uBack.value = look.back;
    uBackOff.value.set(-t, 0, t);
    uExpose.value = look.expose;

    // the clouds' edges seethe: the small cells drift through them, a whole number of their repeats in a lap
    uWearOff.value.set(-t * look.drift, -t * look.drift, 0);

    // him
    const { ph, S, a, off } = himAt(t);
    const { feet, drop, i } = walkOn(walker, heroTrack, ph, S, off);
    // His light is read in both places while he is near a gap, so that it does not jump there. And while he is on the
    // further of the two pieces and still at the gap, he is drawn as near as the nearer one: or its top, which lies
    // over the further one's edge in the picture, would hide the foot he has there
    let near = 0;
    let toJoin = 1e9;
    way.joins.forEach((j, k) => {
      const d = S - j - way.total * Math.round((S - j) / way.total);
      if (Math.abs(d) < Math.abs(toJoin)) {
        toJoin = d;
        near = k;
      }
    });
    if (!skip.chaser) {
      const w = chaser.whereAt(t);
      // (before the bridge's straight he is on its piece already: one step across behind him)
      const offC = new Vector3(...way.moved(w.S < chaser.Sb ? 1 : way.crossed(w.S))).addScaledVector(ALONGV, -(t + w.lapsBack));
      walkOn(chaserW, chaser.track, w.ph, w.S, offC);
      // drawn nearer at a gap as the other is, but only while the gap is all but shut: he stands at one a long while
      const g = gapOf(w.S);
      const hc = new Vector3(...hops[g.near]);
      const shut = 1 - sstep(0.3, 2.5, Math.abs(swayAt(t) - look.sway * hopTurns[g.near]) / deg);
      uPullC.value = w.S > chaser.Sb && hc.dot(fwd) > 0 === g.toJoin >= 0 ? (hc.length() + 0.8) * (1 - sstep(0.7, 2.6, Math.abs(g.toJoin))) * shut : 0;
    }
    if (!skip.flock) flock.update(t);
    const hv = new Vector3(...hops[near]);
    const farther = hv.dot(fwd) > 0 === toJoin >= 0;
    uHopMix.value = 0.5 * (1 - sstep(0, 1.6, Math.abs(toJoin)));
    uHopOff.value.copy(hv).multiplyScalar(toJoin < 0 ? 1 : -1);
    uPull.value = farther ? (hv.length() + 0.8) * (1 - sstep(0.7, 2.6, Math.abs(toJoin))) : 0;
    {
      const j = way.at(S - toJoin);
      const side = toJoin < 0 ? 1 : -1;
      uJoinP.value.set(j.x + off.x, way.floorU(S - toJoin) + off.y, j.z + off.z);
      uJoinD.value.set(j.hx * side, j.hz * side);
      uShadeDir.value.set(-sd.x / sd.y, -sd.z / sd.y);
    }
    for (const g of ghosts) {
      g.mesh.visible = Math.abs(toJoin) < 4;
      g.mesh.matrix.makeTranslation(uHopOff.value.x, uHopOff.value.y, uHopOff.value.z).multiply(g.bind);
      g.mesh.matrixWorldNeedsUpdate = true;
    }
    const pr = walker.root.position
      .clone()
      .add(new Vector3(0, 0.9, 0))
      .project(cam);
    const pc = chaserW.root.position
      .clone()
      .add(new Vector3(0, 0.9, 0))
      .project(cam);
    dbg = { S, ph, feet, drop, planted: walker.feet.map((ft) => ft.planted[i]), leg: a.leg, toJoin, near, sway: swayAt(t) / deg, scr: [(pr.x + 1) / 2, (1 - pr.y) / 2], scrC: [(pc.x + 1) / 2, (1 - pc.y) / 2] };
  };

  const gui = new GUI({ title: "meet" });
  // (the two lights are also buttons at the top of the page, index.html: the one it is in is the one pressed)
  const lightButtons = [...document.querySelectorAll<HTMLButtonElement>("#lights button")];
  const setLight = (name: keyof typeof LIGHTS) => {
    lightNow.name = name;
    light = LIGHTS[name];
    Object.assign(look, light.look);
    bake();
    lightButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.light === name)));
    lightCtl.updateDisplay();
    // (and in the address, so that the page comes back as it was left)
    const u = new URL(location.href);
    if (name === "day") u.searchParams.set("light", "day");
    else u.searchParams.delete("light");
    history.replaceState(null, "", u);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lightCtl = (gui as any).add(lightNow, "name", Object.keys(LIGHTS)).name("light").onChange(setLight);
  lightButtons.forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.light === lightNow.name));
    b.onclick = () => b.dataset.light !== lightNow.name && setLight(b.dataset.light as keyof typeof LIGHTS);
  });
  gui.close();
  // (the panel and the frame meter only with `?gui`: over the picture they are in the way of the buttons)
  const PANEL = new URLSearchParams(location.search).has("gui");
  if (!PANEL) gui.hide();
  // (what the march costs against how grainy the clouds' edges are: most of a frame is this)
  {
    const fm = gui.addFolder("march (speed / grain)");
    fm.add(look, "step", 0.04, 0.4, 0.005).name("step in cloud, m").listen();
    fm.add(look, "stepThin", 1, 4, 0.05).name("longer in thin cloud, x").listen();
    fm.add(look, "stepAir", 0.5, 4, 0.05).name("in air by a cloud, x").listen();
    fm.add(look, "ask", 0, 4, 0.05).name("fine cells asked above").listen();
    fm.add(look, "gather", 0, 1, 1).name("gathered over frames").listen();
    fm.add(look, "fresh", 0.05, 1, 0.01).name("of it a frame adds").listen();
    fm.add(look, "held", 0, 1, 1).name("the old held to the new").listen();
    fm.add(look, "half", 0, 1, 1).name("half the rays a frame").listen();
    fm.add(look, "govern", 0, 1, 1).name("governor: hold the pace").listen();
    fm.add(gov, "q").name("of the picture, worked out").listen().disable();
    fm.add(gov, "ms").name("a frame's work, ms").listen().disable();
    fm.add(gov, "fps").name("frames a second").listen().disable();
    fm.add(look, "blue", 0, 1, 1).name("blue noise").listen();
    fm.add(look, "even", 0, 1, 1).name("counted over the stride behind").listen();
  }
  const fc = gui.addFolder("clouds (rebaked)");
  for (const [k, lo, hi, st] of [
    ["seed", 1, 99, 1],
    ["deck", -13, -4, 0.1],
    ["size", 0.5, 1.6, 0.01],
    ["tall", 0.6, 2.2, 0.01],
    ["edge0", 0, 0.5, 0.01],
    ["edge1", 0.1, 1, 0.01],
    ["clear", 0.5, 4, 0.05],
    ["clearTo", 1, 8, 0.05],
    ["behind", 0.5, 5, 0.05],
    ["hold", 0.5, 14, 0.1],
    ["under", 0, 1.5, 0.01],
    ["stoneWhite", 0, 0.9, 0.01],
    ["sunTurn", -180, 180, 1],
    ["sunHeight", 10, 85, 1],
  ] as [keyof typeof look, number, number, number][])
    fc.add(look, k, lo, hi, st).onFinishChange(() => bake());
  for (const [k, lo, hi, st] of [
    ["wear", 0, 0.8, 0.01],
    ["wearSize", 0.5, 12, 0.05],
    ["drift", 0, 4, 1],
    ["thick", 0.5, 30, 0.1],
    ["veil", 1, 4, 0.05],
    ["own", 0, 1, 0.01],
    ["sway", 0, 1.5, 0.01],
    ["follow", 0, 1, 0.01],
    ["breathe", 0, 1, 1],
    ["wind", 0, 1.5, 0.01],
    ["windTurn", -180, 180, 1],
    ["around", 0, 1, 0.01],
    ["away", 0, 1, 0.01],
    ["awayTo", 0.3, 4, 0.05],
    ["nook", 0, 1, 0.01],
    ["aroundFar", 0, 6, 0.05],
    ["aroundLate", 0, 4, 0.05],
    ["aroundPull", 0.05, 2, 0.01],
    ["turn", -180, 180, 0.5],
    ["tilt", -31, 50, 0.5],
    ["phase", 0, 1, 0.01],
    ["sun", 0, 8, 0.01],
    ["sky", 0, 5, 0.01],
    ["shade", 0.2, 8, 0.05],
    ["crisp", 0, 12, 0.05],
    ["crease", 0, 1, 0.01],
    ["fine", 0, 1.5, 0.01],
    ["direct", 0, 3, 0.01],
    ["scatter", 0, 3, 0.01],
    ["bounce", 0, 1.5, 0.01],
    ["reach", 0.05, 1.5, 0.01],
    ["view", 4, 24, 0.05],
    ["across", -10, 10, 0.05],
    ["height", -5, 16, 0.05],
    ["ambient", 0, 3, 0.01],
    ["sink", 0, 1, 0.01],
    ["haze", 0, 1, 0.01],
    ["hazeFrom", -10, 20, 0.1],
    ["hazeTo", 5, 60, 0.1],
    ["mono", 0, 1, 0.01],
    ["colour", 0, 1, 0.01],
    ["paint", 0, 1, 0.01],
    ["arch", 0, 1, 0.01],
    ["lift", 0, 0.6, 0.01],
    ["back", 0, 1, 0.01],
    ["expose", 0.3, 3, 0.01],
    ["joints", 0, 0.4, 0.005],
    ["walk", 0.4, 2.5, 0.01],
    ["lean", -10, 25, 0.1],
    ["stance", 0, 0.15, 0.005],
  ] as [keyof typeof look, number, number, number][]) {
    const row = gui.add(look, k, lo, hi, st).listen();
    if (k === "windTurn" || k === "aroundFar" || k === "aroundLate" || k === "aroundPull") row.onFinishChange(() => blow());
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  if (!PANEL) stats.dom.style.display = "none";
  // (G hides and shows both)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "g" || e.target instanceof HTMLInputElement) return;
    const hidden = stats.dom.style.display === "none";
    if (hidden) gui.show();
    else gui.hide();
    stats.dom.style.display = hidden ? "" : "none";
  };
  window.addEventListener("keydown", onKey);
  Object.assign(window, {
    __ana: {
      cloudNow,
      histA,
      live,
      skip,
      scene,
      sun,
      friezes,
      cloudLow,
      pipe,
      LIGHTS,
      setLight,
      walker,
      place,
      way,
      look,
      state,
      refresh: bake,
      renderer,
      dbg: () => dbg,
      gait,
      eye,
      tHop,
      swayAt,
      himAt,
      haloTex,
      stoneSun,
      chaser,
      flock,
      tex: { densTex, skipTex, sunTex, lightTex },
    },
  });
  bake();

  const clock0 = performance.now();
  const gathered = { t: 0, n: 0, ready: false };
  const frame = () => {
    const loopS = (gait.N * walker.duration) / look.walk;
    const t = state.hold >= 0 ? state.hold : frac((performance.now() - clock0) / 1000 / loopS);
    state.t = t;
    if (eye.home) {
      look.turn *= 0.86;
      look.tilt *= 0.86;
      eye.pan.multiplyScalar(0.86);
      look.view += (VIEW0 - look.view) * 0.14;
      if (Math.abs(look.turn) + Math.abs(look.tilt) + eye.pan.length() + Math.abs(look.view - VIEW0) < 0.01) {
        look.turn = look.tilt = 0;
        look.view = VIEW0;
        eye.pan.set(0, 0, 0);
        eye.home = false;
      }
    }
    const c0 = performance.now();
    setTheir(t, loopS);
    const c1 = performance.now();
    place(t);
    const c2 = performance.now();
    if (LIVE && state.source && placed.length && !skip.live) {
      // (a jump in the lap's time, as when a still is asked for: the light is let settle again before it counts)
      const jump = Math.abs(frac(t - state.last + 0.5) - 0.5);
      if (jump > 0.01) {
        state.warm = Math.min(state.warm, 30);
        state.busy = true;
      }
      state.last = t;
      live.step(state.warm < 120 ? 3 : 1);
      state.warm++;
      // Settled: against the picture long after, it is within its own grain 40 frames after the last of what is
      // worked out has come (each arrival puts `warm` back to 30 at most). Tools wait for that. The cover starts to
      // go half a second sooner: its word comes whole first, and by the time it fades the light has settled
      const there = state.baked && state.flow;
      if (there && state.warm > 80) state.busy = false;
      if (there && state.warm > 45 && !state.shown) {
        state.shown = true;
        // (once the card has drawn that far)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (renderer.backend as any).device.queue.onSubmittedWorkDone().then(loaderReady);
      } else if (!state.shown) loaderSay(there ? "the light settling" : "clouds gathering");
    }
    const c3 = performance.now();
    {
      // the clouds over frames: nothing kept on a first frame, across a jump in the lap's time, or when their
      // picture has changed size (the old one is then being made anew)
      const g = gathered;
      const rt = cloudNow.renderTarget;
      const step = frac(t - g.t + 0.5) - 0.5;
      // (the old picture is read by where on the screen, not by pixel: it may be of another size than the new)
      const keep = look.gather > 0 && g.ready && rt.width > 1 && Math.abs(step) < 0.01;
      // (a ray sent every other frame brings two frames' worth)
      uFresh.value = keep ? (look.half > 0 ? 1 - (1 - look.fresh) ** 2 : look.fresh) : 1;
      uTurn.value.set(g.n & 1, look.half > 0 && look.gather > 0 && !COUNT ? 0 : 1);
      uJit.value.y = look.gather > 0 ? (g.n * 0.6180339887) % 1 : 0;
      const far = LIVE && look.breathe > 0 ? look.wind * step * loopS : 0;
      const wa = look.windTurn * deg;
      const [gu, gw] = [Math.cos(wa) * far, Math.sin(wa) * far];
      uBlown.value.set((gu + gw) * Q, 0, (gw - gu) * Q);
      g.t = t;
      g.n++;
    }
    pipe.render();
    {
      const g = gathered;
      const rt = cloudNow.renderTarget;
      if (histA.width !== rt.width || histA.height !== rt.height) {
        histA.setSize(rt.width, rt.height);
        histB.setSize(rt.width, rt.height);
        renderer.initRenderTarget(histA);
        renderer.initRenderTarget(histB);
        g.ready = false;
      }
      if (rt.width > 1) {
        renderer.copyTextureToTexture(rt.texture, histA.texture);
        renderer.copyTextureToTexture(depthNow.renderTarget.texture, histB.texture);
        g.ready = true;
      }
    }
    {
      const c = state.cpu;
      const c4 = performance.now();
      c.their += 0.05 * (c1 - c0 - c.their);
      c.place += 0.05 * (c2 - c1 - c.place);
      c.live += 0.05 * (c3 - c2 - c.live);
      c.render += 0.05 * (c4 - c3 - c.render);
      if (PROFILE && state.frame % 8 === 0) {
        renderer.resolveTimestampsAsync("render").then((v) => v !== undefined && (state.gpu.render += 0.2 * (v - state.gpu.render)));
        renderer.resolveTimestampsAsync("compute").then((v) => v !== undefined && (state.gpu.compute += 0.2 * (v - state.gpu.compute)));
      }
    }
    stats.update();
    // (frames are counted once the light is there: what waits on them waits for a finished picture)
    if (!state.busy || (!LIVE && state.round > 1)) state.frame++;
  };
  const GOVERN = new URLSearchParams(location.search).get("govern") !== "0";
  // (how little of the picture may be left: a third of the clouds' rays, where they have a picture of their own to
  // be fewer in, and of the pixels down to a pixel ratio of about 1.1, or three quarters of it where it is 1)
  const RAYS_MIN = look.cloudScale < 1 ? 0.35 : 1;
  const PIX_MIN = Math.min(1, Math.max(0.3, (0.75 / pixelRatio) ** 2));
  const govern = (q: number) => {
    q = Math.min(1, Math.max(RAYS_MIN * PIX_MIN, q));
    gov.q = q;
    gov.rays = Math.max(q, RAYS_MIN);
    const lin = Math.round(Math.sqrt(q / gov.rays) * 40) / 40;
    if (lin !== gov.lin) {
      gov.lin = lin;
      renderer.setPixelRatio(pixelRatio * lin);
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gpuQueue = (renderer.backend as any).device.queue;
  const median = (a: number[], at = 0.5) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * at))];
  // The screen's beat. The browser calls with the time of the beat a frame is for, so the times of two calls are a
  // whole number of beats apart, however late the calls themselves come: the least they are apart is the beat.
  const beatProbe = { id: 0, last: 0, seen: [] as number[] };
  const onBeat = (ts: number) => {
    const d = ts - beatProbe.last;
    beatProbe.last = ts;
    if (d > 3 && d < 60) beatProbe.seen.push(d);
    if (beatProbe.seen.length >= 60) {
      const b = median(beatProbe.seen, 0.1);
      beatProbe.seen.length = 0;
      // (a slower beat is only believed at once at the start: later it is the card being behind, more likely than
      // the window having gone to a slower screen, which is taken up slowly)
      gov.beat = b < gov.beat * 1.05 ? Math.min(b, gov.beat * 1.05) : gov.beat + 0.1 * (b - gov.beat);
      // (60 a second, or the nearest the screen's beat divides into: 120 -> 60, 144 -> 72, 240 -> 60, 90 stays 90)
      gov.every = Math.max(1, Math.floor(1000 / 60 / gov.beat + 0.25));
    }
    beatProbe.id = requestAnimationFrame(onBeat);
  };
  beatProbe.id = requestAnimationFrame(onBeat);
  wrap.render = () => {
    if (state.pause) return;
    const now = performance.now();
    const on = GOVERN && look.govern > 0 && state.hold < 0;
    if (!on) {
      // (a held moment of the lap, as for a still or a film: all of the picture, every beat)
      if (gov.q < 1) govern(1);
      gov.gaps.length = gov.work.length = gov.done = 0;
      frame();
      return;
    }
    const budget = gov.beat * gov.every;
    // (not before so many beats have gone by since the last frame drawn: half a beat of leave for a call come early)
    if (now - gov.drawn < budget - gov.beat * 0.5) return;
    gov.drawn = now;
    frame();
    if (state.busy) {
      gov.gaps.length = gov.work.length = gov.done = 0;
      return;
    }
    // (when the card has done with this frame. One a beat as long as it keeps up; when it does not, they come as
    // far apart as a frame's work takes, which is how much there is to take off)
    gpuQueue.onSubmittedWorkDone().then(() => {
      const t = performance.now();
      if (gov.done > 0 && t - gov.done < 400) gov.gaps.push(t - gov.done);
      gov.done = t;
      gov.work.push(t - now);
    });
    if (gov.gaps.length < Math.round(500 / budget)) return;
    const gap = median(gov.gaps);
    const late = gov.gaps.filter((g) => g > budget * 1.5).length / gov.gaps.length;
    gov.fps = Math.round(gov.gaps.length / (gov.gaps.reduce((a, b) => a + b, 0) / 1000));
    gov.ms = +median(gov.work, 0.7).toFixed(1);
    gov.gaps.length = gov.work.length = 0;
    let did = "";
    if (gov.rest > 0) gov.rest--;
    else gov.top = 2;
    if (gov.settle > 0) {
      // (the frames just after a change are the card catching up, or its new pictures being made)
      gov.settle--;
      did = "settling";
    } else if (gap > budget * 1.12 || late > 0.12) {
      // Behind. What it was at is remembered as too much, and not tried again for a while, the while longer each
      // time (or it would go up and down for ever). If it had just been raised: back to what it was before.
      // Otherwise less of it: by as much as the frames come late, or by a seventh where only some do.
      gov.top = gov.q;
      gov.rest = gov.patience;
      gov.patience = Math.min(240, gov.patience * 2);
      gov.steady = 0;
      if (gov.raised > 0) {
        govern(gov.good);
        did = "back";
      } else if (gov.q > RAYS_MIN * PIX_MIN + 1e-6) {
        govern(gov.q * (gap > budget * 1.12 ? Math.min(0.88, Math.max(0.5, (budget * 0.8) / gap)) : 0.86));
        did = "less";
      }
      gov.settle = 1;
      gov.calm = gov.raised = 0;
    } else {
      if (gov.raised > 0) gov.raised--;
      gov.calm = late < 0.04 ? gov.calm + 1 : 0;
      // (a minute in time with all of the picture: whatever was in its way is gone, and the next is met afresh)
      if (gov.q >= 1 && ++gov.steady > 120) gov.patience = 20;
      // in time for two seconds, and not all of the picture: a fifth more, but short of what was found too much
      const more = Math.min(1, gov.q * 1.2);
      if (gov.calm >= 4 && gov.q < 1 && more < gov.top * 0.97) {
        gov.good = gov.q;
        govern(more);
        gov.raised = 4;
        gov.settle = 1;
        gov.calm = 0;
        did = "more";
      }
    }
    gov.log.push([+gap.toFixed(1), +late.toFixed(2), gov.ms, +gov.q.toFixed(3), did]);
    if (gov.log.length > 400) gov.log.shift();
  };
  // (for measuring: so many frames handed to the card one after another, and the time until it has done with them
  // all; ms a frame. The card works flat out meanwhile, and the screen's own beat, which frames a second are tied
  // to, has no part in it)
  const bench = async (n = 24) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const queue = (renderer.backend as any).device.queue;
    const was = state.pause;
    state.pause = true;
    // (all of the picture, whatever the governor had made of it)
    if (gov.q < 1) govern(1);
    await queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      // (three counts a new frame only once for each of the browser's: without this the scene, the shadow and the
      // clouds' own picture would be drawn for the first of these alone)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (renderer as any)._nodes.nodeFrame.update();
      frame();
    }
    await queue.onSubmittedWorkDone();
    const ms = (performance.now() - t0) / n;
    state.pause = was;
    return ms;
  };
  // (?count) the mean over the rays of the clouds' picture of what each did
  const count = async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rt = (cloudLow as any).renderTarget;
    const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, rt.width, rt.height)) as Uint16Array | Float32Array;
    const sum = [0, 0, 0, 0];
    const half = px instanceof Uint16Array;
    for (let i = 0; i < px.length; i++) sum[i & 3] += half ? DataUtils.fromHalfFloat(px[i]) : px[i];
    const n = px.length / 4;
    return { rays: n, byCloud: sum[0] / n, asks: sum[1] / n, found: sum[2] / n, strides: sum[3] / n };
  };
  Object.assign((window as unknown as { __ana: object }).__ana, { bench, count, gov, govern });
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    // (another size of window is another amount of work: what was too much may not be)
    gov.top = 2;
    gov.rest = 0;
    gov.patience = 20;
  };
  wrap.unload = () => {
    for (const [k, f] of [
      ["pointerdown", onDown],
      ["pointermove", onMove],
      ["pointerup", onUp],
      ["pointercancel", onUp],
      ["wheel", onWheel],
      ["dblclick", onHome],
      ["contextmenu", onMenu],
    ] as [string, EventListener][])
      canvas.removeEventListener(k, f);
    window.removeEventListener("keydown", onKey);
    cancelAnimationFrame(beatProbe.id);
    worker.terminate();
    windWorker?.terminate();
    renderer.dispose();
    gui.destroy();
    stats.dom.remove();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: window.devicePixelRatio,
  animate: true,
  duration: 10_000,
  exportFps: 60,
  framesFormat: ["webm"],
};
ssam(sketch, settings);
