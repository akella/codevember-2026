// Stairs flying in the clouds: the first take of the day (stairs.html), four flights in a ring that only join where
// the eye is, brought into the ascent page's clouds and light. The eye, the clouds and the sun are the ascent's and
// stay where they are; it is the ring of flights that turns, a quarter for every flight he climbs, slowing as he
// steps from the top of one to the foot of the next, which at that moment (and only then) lies behind it on the
// same line of sight. The flights' shadow through the clouds is worked out on the card every frame (live.ts).
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import * as TSL from "three/tsl";
import {
  Color,
  Data3DTexture,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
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
  RepeatWrapping,
  RenderPipeline,
  RGFormat,
  RGBAFormat,
  Vector4,
  Scene,
  Shape,
  SkinnedMesh,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { loadWalker } from "../stairs/walker";
import { GAIN, type Compose, type Light, type Place } from "../ascent/bake.worker";
import { makeLive, ROWS, type LiveIn } from "../ascent/live";
import { dimsOf, grid, sources, stack, stackLow, stackMax, toGrid, VIEW_T, type V3 } from "../ascent/plan";
import { AXIS, AZ0, FLIGHTS, H, LAMBDA, parts, RISE, RUN, STEPS, THETA, THICK, TREAD, turn, WID, XE, way } from "./plan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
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
  deck: -9.5, // where the low ones' bases are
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
  dwell: 0.85, // how far the ring's turning slows as he steps across (1: it stops for that moment)
  view: 9, // half its height, m
  across: 0, // its middle from the ring's: m to the right,
  height: -0.8, // and up
  step: 0.08, // m a step of the march in cloud
  haze: 0.7,
  hazeFrom: 2,
  hazeTo: 30,
  mono: 0.9, // how far toward one blue-grey (deeper blue in the shadows, near white in the lights)
  lift: 0.1, // a veil of the sky's colour over everything: nothing is darker than this lets it be
  back: 1, // soft clouds painted on the sky behind, where there would be none
  expose: 1,
  joints: 0.1, // the lines between the blocks
  // him
  walk: 1.25,
  stride: 0.9, // m a cycle on the landings
  lean: 7,
  stance: 0.05,
};

{
  const q = new URLSearchParams(location.search).get("clouds");
  if (q) look.cloudScale = +q;
}
// the clouds moving, their light kept up with them on the card (?live=0: as worked out once at the start, still)
const LIVE = new URLSearchParams(location.search).get("live") !== "0";
const AROUND = false; // (the wind going round the stone: the ascent's, for stone that stays where it is)
const frac = (x: number) => x - Math.floor(x);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const VIEW0 = look.view;
// where the ring's upright line stands, and the height of a flight's foot
const MID = new Vector3(-2, 1.2, -2);

const walker = await loadWalker();

// ---- the stone: a flight's side (bottom landing, steps, top landing, a sloping underside) pushed out across ----
function flightGeometry() {
  const s = new Shape();
  s.moveTo(-WID / 2, 0);
  s.lineTo(WID / 2, 0);
  for (let i = 1; i < STEPS; i++) {
    s.lineTo(WID / 2 + (i - 1) * TREAD, i * RISE);
    s.lineTo(WID / 2 + i * TREAD, i * RISE);
  }
  s.lineTo(XE, H);
  s.lineTo(XE + WID, H);
  s.lineTo(XE + WID, H - THICK);
  s.lineTo(XE, H - THICK);
  s.lineTo(WID / 2, -THICK);
  s.lineTo(-WID / 2, -THICK);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: WID, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -WID / 2);
  g.computeVertexNormals();
  return g;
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
  // and the ones that come up about the ring, for the flights to turn through (the ring's middle is at 0, -2.8)
  put(-8.5, -2.5, -7.5, 11);
  put(8.5, -3, -6.5, 11);
  put(0, -4, -13, 12);
  put(-7, -1.6, 4, 10);
  put(7.5, -2.2, 5, 10.5);
  put(0.5, -2.8, -3, 8.5); // in the middle of the ring, under the flights
  put(-6, 3.5, -17, 7.5, 1); // high, behind
  put(7.5, 2, -15, 7, 1);
  return out;
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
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
  // the flights as boxes, for their shadow through the clouds: where each is now, in the clouds' turned grid
  const NBOX = FLIGHTS * parts.length;
  const boxRows = Array.from({ length: 4 * NBOX }, () => new Vector4());
  const uBoxes = uniformArray(boxRows);
  const liveIn = { renderer, most: MOST, uTheir, srcLow, srcMax, maskTex, stoneTex, sunTex, flowTex, around: AROUND, uBoxes, boxes: NBOX } as LiveIn;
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

  // the stone: pale, in courses, each block a shade of its own. Drawn in a flight's own frame, so that it turns with
  // the flight; a landing's top is the same turned a quarter about its middle, since at the crossing one landing
  // takes the other's place
  const stone = new MeshLambertNodeMaterial();
  lit(
    stone,
    Fn(() => {
      const p = positionLocal;
      const n = abs(normalLocal);
      const top = n.y.greaterThan(0.5);
      const alongX = n.z.greaterThan(0.5);
      const onStairs = p.x.greaterThan(WID / 2 + 0.001).and(p.x.lessThan(XE - 0.001));
      // a landing: half metre squares about its middle
      const lx = p.x.sub(select(p.x.lessThan(WID / 2 + 0.001), 0.0, XE + WID / 2));
      // on a side: courses 0.3 high, blocks 0.6 long, every other course shifted half a block; a tread: one course,
      // blocks a metre across; a landing: 0.5 squares
      const size = select(top, select(onStairs, vec2(1.0, TREAD), vec2(0.5, 0.5)), vec2(0.6, 0.3));
      const a = select(top, select(onStairs, p.z, lx), select(alongX, p.x, p.z)).add(0.0007);
      const b = select(top, select(onStairs, p.x.sub(WID / 2), p.z), p.y).add(0.0007);
      const course = floor(b.div(size.y));
      const shift = select(top.and(onStairs.not()), 0.0, fract(course.mul(0.5)).mul(size.x));
      const cell = vec2(floor(a.add(shift).div(size.x)), course);
      const fa = fract(a.add(shift).div(size.x)).mul(size.x);
      const fb = fract(b.div(size.y)).mul(size.y);
      const da = min(fa, size.x.sub(fa));
      const db = min(fb, size.y.sub(fb));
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
      // (a landing's squares take their shade from what a quarter turn leaves alone)
      const mid = cell.add(0.5);
      const key = select(top.and(onStairs.not()), vec2(dot(mid, mid), abs(mid.x.mul(mid.y))), cell);
      const h = fract(dot(key, vec2(127.1, 311.7)).sin().mul(43758.5453));
      const base = vec3(0.5, 0.56, 0.66).mul(mix(0.94, 1.05, h));
      return base.mul(float(1).sub(line.mul(uJoints)));
    })(),
  );
  const ring = new Group();
  {
    const g = flightGeometry();
    for (let k = 0; k < FLIGHTS; k++) {
      // flight k: the first turned k quarters about the ring's upright line
      const m = new Mesh(g, stone);
      m.rotation.y = k * THETA;
      m.position.set(AXIS[0], 0, AXIS[1]).sub(new Vector3(AXIS[0], 0, AXIS[1]).applyAxisAngle(new Vector3(0, 1, 0), k * THETA));
      m.castShadow = true;
      m.receiveShadow = true;
      ring.add(m);
    }
  }
  scene.add(ring);

  // him
  walker.root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const old = m.material as any;
    const mat = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
    lit(mat, old.map ? T.texture(old.map).rgb : vec3(old.color?.r ?? 0.5, old.color?.g ?? 0.5, old.color?.b ?? 0.5), true);
    mat.depthNode = viewZToOrthographicDepth(positionView.z.add(uPull), uNearD, uFarD);
    m.material = mat;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
  });
  scene.add(walker.root);
  // His shadow has to be in both places too. Near the join a second him, unseen, stands at the other end of it and
  // throws the shadow he would have thrown there: as he steps across, the two change places and no shadow jumps.
  const ghosts: { mesh: SkinnedMesh; bind: Matrix4 }[] = [];
  walker.root.updateMatrixWorld(true);
  walker.root.traverse((o) => {
    const m = o as SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const unseen = new MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false });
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
  const uAround = uniform(0);
  const uCrisp = uniform(look.crisp);
  const uCrease = uniform(look.crease);
  const uSunG = uniform(new Vector3(0, 1, 0)); // toward the sun, in the clouds' turned grid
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
  const skyAt = (uv: any) => mix(vec3(0.6, 0.71, 0.83), vec3(0.42, 0.56, 0.74), smoothstep(0.75, -0.1, uv.y)).mul(1.05);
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
  const march = Fn(([uv]: any[]) => {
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
    const jit = fract(
      dot(uv.mul(vec2(1733.13, 2971.71)).fract().add(uv.yx.mul(911.7).fract()), vec2(33.33, 71.17))
        .sin()
        .mul(43758.5453),
    );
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
      // (read where the air here would be, had the stone not turned the wind)
      const fl = texture3DLevel(flowTex, q, 0).toVar();
      const p = AROUND ? here.add(vec3(fl.x, fl.y, fl.z).mul(uAround)) : here;
      const gone = float(1).toVar();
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
      return float(1)
        .sub(gone)
        .mul(texture3DLevel(maskTex, q, 0).r);
    };
    const t = tmin.add(jit.mul(uStep)).toVar();
    const Tr = float(1).toVar();
    const col = vec3(0).toVar();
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
      }).Else(() => {
        // the cloud here: what is stored is soft; the edge is cut from it, further in where the small cells say so
        // (where the stored cloud is below what any wear leaves, there is none: stride on without asking the cells)
        const raw = texture3DLevel(densR, q, 0).r;
        const D = float(0).toVar();
        If(raw.mul(raw).mul(GAIN).greaterThan(uEdge.x.mul(0.8)), () => {
          D.assign(cloudAt(p, true, mix(raw, own(p, q), uOwn)));
        });
        // (thin cloud is stepped through in longer steps: it is the cloud passed that has to be even, not the way)
        const ds = uStep.mul(float(0.6).div(D.add(0.2)).clamp(1, 2));
        If(D.greaterThan(0.004), () => {
          const a = float(1).sub(exp(D.mul(uThick).mul(ds).negate()));
          // How much cloud lies between here and the sun: the near part walked through the cloud as it is drawn, so
          // that each lump shades the next; the rest from the block worked out beforehand, read where the walk ends
          const near = float(0).toVar();
          let gone = 0;
          for (const len of [0.14, 0.3, 0.62]) {
            near.addAssign(cloudAt(p.add(uSunG.mul(gone + len / 2)), false).mul(len));
            gone += len;
          }
          const far = cloudToSun(p.add(uSunG.mul(gone)).sub(gmin).div(gsize));
          const sv = LIVE && live.shade ? texture3DLevel(live.shade, q, 0).r : float(1);
          const lv = texture3DLevel(lightR, q, 0);
          const sunHere = exp(near.mul(uCrisp).add(far.mul(uShade)).negate()).mul(sv);
          // (the light that has been about in the cloud gets into its creases too, only less)
          const crease = float(1).sub(uCrease.mul(float(1).sub(exp(near.mul(-1.6)))));
          const src = uSun
            .mul(sunHere.mul(uDirect).mul(toEye).add(lv.r.mul(uScatter).mul(crease)))
            .add(uSky.mul(lv.g.mul(uScatter).mul(crease.mul(0.5).add(0.5)).add(uAmbient)))
            .div(4 * Math.PI);
          col.addAssign(mix(src, bg, hazeAt(p)).mul(a).mul(Tr));
          Tr.mulAssign(float(1).sub(a));
        });
        // (through cloudless air longer strides, each of a different length: all the same, they drew rings where a
        // thin edge lay along them)
        t.addAssign(
          select(
            D.greaterThan(0.004),
            ds,
            uStep.mul(
              fract(jit.add(float(i).mul(0.618034)))
                .mul(0.9)
                .add(1.2),
            ),
          ),
        );
      });
    });
    return vec4(col, Tr);
  });

  // The clouds are marched at a fraction of the picture's size, each ray through the middle of one of the picture's
  // own pixels, and put back at full size: a pixel takes the rays about it that stopped at the same depth as it does
  // itself; where none did (along the stone's edges, about him) it is marched on its own.
  const uInvLow = uniform(new Vector2(1, 1));
  const cloudLow = rtt(march(screenUV.sub(uInvLow.mul(0.25))), null, null, { resolutionScale: look.cloudScale, depthBuffer: false });
  pipe.outputNode = Fn(() => {
    const uv = screenUV;
    const d = sceneDepth.sample(uv).r;
    const cl = vec4(0).toVar();
    if (look.cloudScale >= 1) cl.assign(march(uv));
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
        acc.addAssign(cloudLow.sample(at).mul(w));
        sum.addAssign(w);
      }
      If(sum.greaterThan(0.0), () => {
        cl.assign(acc.div(sum));
      }).Else(() => {
        cl.assign(march(uv));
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
    const backdrop = mix(skyAt(uv), mix(vec3(0.7, 0.79, 0.89), vec3(0.93, 0.96, 1.0), smoothstep(0.35, 0.95, b1.mul(0.6).add(b2.mul(0.4)))), puff.mul(uBack));
    const behind = select(d.lessThan(0.9999), mix(sceneCol.rgb, skyAt(uv), hazeAt(ro.add(rd.mul(tScene)))), backdrop);
    const c = cl.rgb.add(behind.mul(cl.a)).mul(uExpose).toVar();
    const lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // one hue: blue deepest in the shadows, almost white in the lights; and the veil
    c.assign(mix(c, mix(vec3(0.62, 0.88, 1.24), vec3(0.94, 1.0, 1.05), smoothstep(0.3, 0.98, lum)).mul(lum), uMono));
    return vec4(mix(c, vec3(0.55, 0.7, 0.87), uLift), 1);
  })();

  // ---- the worker ----
  const state = { hold: -1, frame: 0, pause: false, t: 0, busy: true, round: 0, ms: 0, warm: 0, source: false, baked: false, flow: true, last: 0 };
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
  let jobId = 0;
  let composed = "";
  let lighted = "";
  const sunDir = () => {
    const a = look.sunTurn * deg;
    const h = look.sunHeight * deg;
    return new Vector3(Math.cos(h) * Math.sin(a), Math.sin(h), Math.cos(h) * Math.cos(a));
  };
  const bake = () => {
    const ck = JSON.stringify([look.seed, look.deck, look.size, look.tall, look.edge0, look.edge1, look.clear, look.clearTo, look.behind]);
    const lk = JSON.stringify([ck, look.hold, look.under, look.stoneWhite, look.rounds, look.dirs, look.sunTurn, look.sunHeight]);
    // (moving: whatever was asked, the light is let settle before the picture counts)
    if (LIVE) {
      state.busy = true;
      state.warm = Math.min(state.warm, 30);
    }
    if (lk === lighted) return;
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
        bare: true,
      };
      worker.postMessage(job);
    }
    lighted = lk;
    const s = sunDir();
    const job: Light = { type: "light", id: ++jobId, hold: look.hold, sun: [s.x, s.y, s.z], rho: look.stoneWhite, under: look.under, rounds: LIVE ? 2 : look.rounds, dirs: look.dirs };
    worker.postMessage(job);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fill = (t: Data3DTexture, data: any) => {
    t.image.data = data;
    t.needsUpdate = true;
  };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "log") console.log(m.text);
    else if (m.type === "clouds") {
      fill(densTex, m.dens);
      fill(skipTex, m.skip);
      fill(whoTex, m.who);
      fill(maskTex, m.mask);
      placed = m.places as Place[];
      state.warm = 0;
    } else if (m.type === "stone") fill(stoneTex, m.tex);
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
      fill(lightTex, m.tex);
      state.round = m.round;
      if (m.round === m.of) {
        state.baked = true;
        if (!LIVE) state.busy = false;
      }
    }
  };

  // ---- his walk: how far along (S) for each moment of the clip's cycle (phase). On the stairs a cycle is two
  // treads, his feet landing in the middle of them; round the landing it is longer strides, stretched so that the
  // phase comes right at the next flight's first tread. A flight takes a whole number of half cycles, the ring of
  // four a whole number of cycles ----
  const gait = (() => {
    const st = 2 * TREAD;
    const pad = 0.15;
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const c = pt + ((st / walker.stride) * walker.at(lf.z, pt) + 0.06 - TREAD / 2) / st;
    const zone = [-pad, RUN + pad];
    const gap = [zone[1], zone[0] + way.total];
    const onStairs = (zone[1] - zone[0]) / st;
    const g = gap[1] - gap[0];
    const d = Math.max(0.5, Math.round((g / look.stride) * 2) / 2);
    const Nf = onStairs + d;
    const M = 4096;
    const ds = way.total / M;
    const rate = new Float32Array(M + 1);
    const plateau = (x: number, a: number, b: number) => {
      const ramp = Math.min(1.5, (b - a) / 2);
      return sstep(0, ramp, x - a) * sstep(0, ramp, b - x);
    };
    let area = 0;
    for (let i = 0; i < 400; i++) area += (plateau(gap[0] + ((i + 0.5) * g) / 400, gap[0], gap[1]) * g) / 400;
    const rA = 1 / st + (d - g / st) / area;
    const rateAt = (S: number) => {
      const x = zone[0] + ((((S - zone[0]) % way.total) + way.total) % way.total);
      return x > gap[0] && x < gap[1] ? 1 / st + (rA - 1 / st) * plateau(x, gap[0], gap[1]) : 1 / st;
    };
    // (the table starts where the stairs' pace does, where the phase is known: the first riser is at nothing)
    const S0 = zone[0];
    const P0 = S0 / st + c;
    const ph = new Float64Array(M + 1);
    for (let i = 0; i <= M; i++) rate[i] = rateAt(S0 + i * ds);
    ph[0] = 0;
    for (let i = 1; i <= M; i++) ph[i] = ph[i - 1] + 0.5 * (rate[i - 1] + rate[i]) * ds;
    const scale = Nf / ph[M]; // (the sums are near enough; made exact)
    for (let i = 0; i <= M; i++) ph[i] *= scale;
    const phaseOf = (S: number) => {
      const x = (S - S0) / way.total;
      const lap = Math.floor(x);
      const f = (x - lap) * M;
      const i = Math.min(M - 1, Math.floor(f));
      return P0 + lap * Nf + ph[i] + (ph[i + 1] - ph[i]) * (f - i);
    };
    const wayOf = (p: number) => {
      const x = (p - P0) / Nf;
      const lap = Math.floor(x);
      const v = (x - lap) * Nf;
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
      `flights: ${way.total.toFixed(2)} m a flight, ${Nf} cycles of his walk (${onStairs} on the stairs, ${d} round the landing at ${(g / d).toFixed(2)} m a cycle); ${((FLIGHTS * Nf * walker.duration) / look.walk).toFixed(1)} s round the ring`,
    );
    return { N: FLIGHTS * Nf, Nf, P0, phaseOf, wayOf, strideAt };
  })();

  // Where he is at a moment of the loop, and how far the ring has turned. The ring turns a quarter for each flight
  // climbed, slowest as he steps onto the next (then, and only then, the eye is where the two landings are one).
  // psi: the turn of the flight he is on, from its own frame to the world's
  const AZW = Math.PI / 4; // where round the eye is, in the world
  const UP = new Vector3(0, 1, 0);
  const whereAt = (t: number) => {
    const phase = gait.P0 + t * gait.N;
    const S = gait.wayOf(phase);
    const a = way.at(S);
    const climbed = (phase - gait.phaseOf(0)) / gait.Nf; // flights, whole as he steps onto each
    const phi = AZW - AZ0 - THETA * (climbed - 1 - (look.dwell * Math.sin(2 * Math.PI * climbed)) / (2 * Math.PI));
    return { ph: phase, S, a, phi, psi: phi + a.lap * THETA };
  };
  const toWorld = (x: number, y: number, z: number, psi: number) => {
    const v = turn([x - AXIS[0], z - AXIS[1]], psi);
    return new Vector3(MID.x + v[0], MID.y + y, MID.z + v[1]);
  };
  // his way through the air over one flight, for the clouds to keep clear of: from one crossing to the next (the
  // same curve every flight, since the ring has turned a quarter by then), in the clouds' turned grid
  function clearWay() {
    const t0 = (gait.phaseOf(0) - gait.P0) / gait.N;
    const pts: V3[] = [];
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const w = whereAt(t0 + ((i + (i ? (i < n ? 0 : -0.01) : 0.01)) / n) * (1 / FLIGHTS));
      const p = toWorld(w.a.x, way.floorU(w.S, true) - H * w.a.lap + 1, w.a.z, w.psi);
      pts.push(toGrid(p.x, p.y, p.z));
    }
    return pts.slice(1).map((b, i) => [pts[i], b] as [V3, V3]);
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbg: any = {};
  const place = (t: number) => {
    // the eye: down the diagonal, exactly
    // (turned away from it, if asked, and back: flat about the moment of the join, so that the join holds)
    const turned = 0;
    const rise = Math.min(86 * deg, Math.max(4 * deg, Math.atan(VIEW_T / Math.SQRT2) + look.tilt * deg));
    const fwd = new Vector3(-Math.cos(rise) * Q, -Math.sin(rise), -Math.cos(rise) * Q).applyAxisAngle(new Vector3(0, 1, 0), (turned + look.turn) * deg);
    if (look.turn === 0 && look.tilt === 0 && turned === 0) fwd.set(-1, -VIEW_T, -1).normalize();
    const right = new Vector3().crossVectors(fwd, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, fwd);
    eye.right.copy(right);
    eye.up.copy(up);
    const asp = width / height;
    const halfH = look.view / Math.min(1, asp);
    const halfW = halfH * asp;
    // (it turns about the middle of the stone; what it looks at is where that put it in the picture on the diagonal)
    const pivot = MID.clone().add(new Vector3(0, H / 2, 0));
    const target = pivot.clone().addScaledVector(right, look.across).addScaledVector(up, look.height).add(eye.pan);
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
    uCamPos.value.copy(cam.position);
    uCamR.value.copy(right);
    uCamU.value.copy(up);
    uCamF.value.copy(fwd);
    uHalf.value.set(halfW, halfH);
    // (the clouds' own picture is kept under 1.6 million rays, however big the window)
    if (look.cloudScale < 1) {
      const px = renderer.getDrawingBufferSize(new Vector2());
      const want = Math.min(look.cloudScale, Math.sqrt(1.6e6 / Math.max(1, px.x * px.y)));
      if (Math.abs(want - cloudLow.getResolutionScale()) > 0.004) cloudLow.setResolutionScale(want);
    }
    uInvLow.value.set(1 / Math.max(1, cloudLow.renderTarget.width), 1 / Math.max(1, cloudLow.renderTarget.height));
    uAimG.value.set((target.x - target.z) * Q, target.y, (target.x + target.z) * Q);
    {
      const h = Math.hypot(fwd.x, fwd.z);
      uAheadG.value.set(((fwd.x - fwd.z) * Q) / h, 0, ((fwd.x + fwd.z) * Q) / h);
    }
    uNear.value = cam.near;
    uNearD.value = cam.near;
    uFarD.value = cam.far;
    uFar.value = cam.far;

    const sd = sunDir();
    const mid = MID;
    sun.position.copy(mid).addScaledVector(sd, 80);
    sun.target.position.copy(mid);
    const sc = sun.shadow.camera;
    sc.left = -21;
    sc.right = 21;
    sc.top = 21;
    sc.bottom = -21;
    sc.near = 1;
    sc.far = 160; // (as the eye's own: his depth is written by the same rule in both, see uPull)
    sc.updateProjectionMatrix();
    sun.color.setRGB(1.0, 0.97, 0.93);
    sun.intensity = look.sun;
    uSun.value.set(1.0, 0.97, 0.93).multiplyScalar(look.sun);
    uSky.value.set(0.56, 0.72, 1.0).multiplyScalar(look.sky);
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
    uDirect.value = look.direct;
    uScatter.value = look.scatter;
    uHaze.value.set(look.haze, look.hazeFrom, look.hazeTo);
    uMono.value = look.mono;
    uLift.value = look.lift;
    uBack.value = look.back;
    uBackOff.value.set(-t, 0, t);
    uExpose.value = look.expose;

    // the clouds' edges seethe: the small cells drift through them, a whole number of their repeats in a lap
    uWearOff.value.set(-t * look.drift, -t * look.drift, 0);

    // him
    const { ph, S, a, phi, psi } = whereAt(t);
    // the ring, turned; and its flights as boxes, for their shadow through the clouds
    ring.rotation.y = phi;
    ring.position.copy(MID).sub(new Vector3(AXIS[0], 0, AXIS[1]).applyAxisAngle(UP, phi));
    for (let k = 0; k < FLIGHTS; k++)
      parts.forEach((pt, n) => {
        const at = phi + k * THETA;
        const o = 4 * (k * parts.length + n);
        const c = toWorld(pt.c[0], pt.c[1], pt.c[2], at);
        const co = Math.cos(pt.tilt);
        const si = Math.sin(pt.tilt);
        const ax = turn([co, 0], at);
        const ay = turn([-si, 0], at);
        const az = turn([0, 1], at);
        boxRows[o].set(...toGrid(c.x, c.y, c.z), pt.half[0]);
        boxRows[o + 1].set(...toGrid(ax[0], si, ax[1]), pt.half[1]);
        boxRows[o + 2].set(...toGrid(ay[0], co, ay[1]), pt.half[2]);
        boxRows[o + 3].set(...toGrid(az[0], 0, az[1]), 0);
      });
    const lapS = a.lap;
    const yOf = (v: number) => v - H * lapS; // (heights are kept unrolled, always rising; this brings one into his flight's frame)
    const probe = 0.06;
    const swing = (f0: number, f1: number, q: number) => {
      const h = 0.5 * (f1 - f0);
      const two = sstep(0.0, 0.2, q) + sstep(0.45, 0.7, q);
      return f0 + h * two + (Math.abs(h) > 1e-3 ? 0.035 * Math.sin(Math.PI * q) : 0);
    };
    const i = walker.idx(ph);
    const feet = walker.feet.map((ft) => {
      const sgAt = (p: number) => gait.strideAt(gait.wayOf(p)) / walker.stride;
      // on the ground: where it came down, plus how far the clip's own ankle has travelled over the ground since (it
      // does: forward as the foot rolls flat off its heel, and again as the heel comes up over the toes, 15 cm in all;
      // held dead still, the back leg is left too far behind, the hips sink to reach it and the front knee folds)
      const roll = (pa: number, to: number) => sgAt(pa) * (walker.at(ft.z, to) - walker.at(ft.z, ft.lastTouch[i]) + walker.stride * frac(to - ft.lastTouch[i]));
      if (ft.planted[i]) {
        const pa = ph - frac(ph - ft.lastTouch[i]);
        const pin = gait.wayOf(pa) + sgAt(pa) * walker.at(ft.z, ft.lastTouch[i]);
        return { Sf: pin + roll(pa, ph), floor: way.floorU(pin + probe) };
      }
      // in the air: from where it stood (the same place the planted branch gave it, so lifting off moves nothing) to
      // where it will be put down, as far along as the clip's own foot is between its lift-off and its touchdown
      const pl = ph - frac(ph - ft.lastLift[i]);
      const pn = ph + frac(ft.nextTouch[i] - ph);
      const pt = ph - frac(ph - ft.lastTouch[i]);
      const cl = gait.wayOf(pl) + sgAt(pl) * walker.at(ft.z, ft.lastLift[i]);
      const pin = gait.wayOf(pt) + sgAt(pt) * walker.at(ft.z, ft.lastTouch[i]);
      const sl = pin + roll(pt, ft.lastLift[i]);
      const sn = gait.wayOf(pn) + sgAt(pn) * walker.at(ft.z, ft.nextTouch[i]);
      const q = clamp((S + sgAt(ph) * walker.at(ft.z, ph) - cl) / Math.max(sn - cl, 1e-6), 0, 1);
      return { Sf: sl + (sn - sl) * q, floor: swing(way.floorU(pin + probe), way.floorU(sn + probe), q) };
    });
    const rootU = 0.5 * (feet[0].floor + feet[1].floor) - 0.01;
    const head = turn([a.hx, a.hz], psi);
    const yaw = Math.atan2(head[0], head[1]);
    walker.root.position.copy(toWorld(a.x, yOf(rootU), a.z, psi));
    walker.root.rotation.set(0, yaw, 0);
    walker.root.scale.setScalar(1);
    walker.root.updateMatrixWorld(true);
    walker.pose(ph, 0.6);
    const face = new Vector3(head[0], 0, head[1]);
    const spine = walker.bones.get("spine");
    if (spine) {
      const slope = (way.floorU(S + 0.5, true) - way.floorU(S - 0.5, true)) / (RISE / TREAD);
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
    const sgNow = gait.strideAt(S) / walker.stride;
    const kUp = sstep(0.5, 0.95, sgNow);
    const kDn = 0.45 + 0.55 * kUp;
    walker.feet.forEach((_, j) => {
      const p = walker.pitch(j);
      walker.tilt(j, (p > 0 ? kUp : kDn) * p - p);
      const so = walker.soles[j];
      if (so.tb !== so.fb) {
        so.tb.quaternion.copy(walker.restToe[j].clone().slerp(so.tb.quaternion, kDn));
        so.tb.updateMatrixWorld(true);
      }
    });
    const ANKLE = [72 * deg, 135 * deg]; // the least and most angle between shin and foot
    const goals = walker.feet.map((ft, j) => {
      // a foot is where it was put down on the way, wherever the way has turned since; one on the next flight, or
      // the last, is put where that flight is at the crossing as this one has it: on the same line of sight
      const fa = way.at(feet[j].Sf);
      const f = way.hop(fa, fa.lap - lapS);
      // (to his side: `stance` from the line he walks, with the clip's own sway about that. Up: standing on whichever
      // of heel, ball and toe is lowest as the foot is turned; the clip's clearance in the air)
      const lat = (j ? -1 : 1) * look.stance + 0.5 * (walker.at(ft.x, ph) - ft.side);
      return toWorld(f.x + f.hz * lat, yOf(feet[j].floor) + walker.standing(j) + walker.at(ft.clear, ph), f.z - f.hx * lat, psi);
    });
    // his hips come down as far as the longer-stretched leg needs to keep a little bend in it (as hips do: they are
    // lowest with both feet down and far apart), easing in so the drop has no corner
    let drop = 0;
    const _v = new Vector3();
    walker.feet.forEach((ft, j) => {
      const pa = ft.up.getWorldPosition(new Vector3());
      const want = 0.985 * (pa.distanceTo(ft.knee.getWorldPosition(_v)) + _v.distanceTo(ft.ankle.getWorldPosition(new Vector3())));
      const T = goals[j];
      const h2 = (T.x - pa.x) ** 2 + (T.z - pa.z) ** 2;
      const dy = pa.y - T.y;
      if (h2 + dy * dy > want * want && dy > 0) drop = Math.max(drop, dy - Math.sqrt(Math.max(want * want - h2, 0)));
    });
    drop = Math.min((drop * drop) / (drop + 0.02), 0.14);
    if (drop > 0) {
      walker.root.position.y -= drop;
      walker.root.updateMatrixWorld(true);
    }
    walker.feet.forEach((ft, j) => walker.ik(ft, goals[j], face, true));
    // and an ankle only bends so far: past that the foot goes with the shin (the heel comes up off the tread as the
    // knee goes on ahead of it), and the leg is solved again for the ankle's new height
    walker.feet.forEach((ft, j) => {
      const b = walker.ankleBend(j);
      const past = Math.max(ANKLE[0] - b, 0) - Math.max(b - ANKLE[1], 0); // toes too near the shin: more than nothing
      if (Math.abs(past) < 1e-4) return;
      const was = walker.standing(j);
      walker.tilt(j, -past);
      goals[j].y += walker.standing(j) - was;
      walker.ik(ft, goals[j], face, true);
    });
    // His light is read in both places while he is near a crossing, so that it does not jump there: the other place
    // is the flight's length along the sight line, further before he steps across and nearer after. Just after, he
    // is drawn nearer than he is, so that the landing he has left, in front, does not hide the foot still on it
    const toJoin = S - way.total * Math.round(S / way.total);
    uHopMix.value = 0.5 * (1 - sstep(0, 1.6, Math.abs(toJoin)));
    uHopOff.value.copy(fwd).multiplyScalar(LAMBDA * (toJoin < 0 ? 1 : -1));
    uPull.value = toJoin >= 0 ? (LAMBDA + 0.8) * (1 - sstep(0.6, 2.4, toJoin)) : 0;
    for (const g of ghosts) {
      g.mesh.visible = Math.abs(toJoin) < 4;
      g.mesh.matrix.makeTranslation(uHopOff.value.x, uHopOff.value.y, uHopOff.value.z).multiply(g.bind);
      g.mesh.matrixWorldNeedsUpdate = true;
    }
    const pr = walker.root.position
      .clone()
      .add(new Vector3(0, 0.9, 0))
      .project(cam);
    dbg = { S, ph, feet, drop, planted: walker.feet.map((ft) => ft.planted[i]), toJoin, phi, scr: [(pr.x + 1) / 2, (1 - pr.y) / 2] };
  };

  const gui = new GUI({ title: "flights" });
  gui.close();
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
    ["dwell", 0, 1, 0.01],
    ["breathe", 0, 1, 1],
    ["wind", 0, 1.5, 0.01],
    ["windTurn", -180, 180, 1],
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
    ["step", 0.05, 0.5, 0.01],
    ["ambient", 0, 3, 0.01],
    ["sink", 0, 1, 0.01],
    ["haze", 0, 1, 0.01],
    ["hazeFrom", -10, 20, 0.1],
    ["hazeTo", 5, 60, 0.1],
    ["mono", 0, 1, 0.01],
    ["lift", 0, 0.6, 0.01],
    ["back", 0, 1, 0.01],
    ["expose", 0.3, 3, 0.01],
    ["joints", 0, 0.4, 0.005],
    ["walk", 0.4, 2.5, 0.01],
    ["lean", -10, 25, 0.1],
    ["stance", 0, 0.15, 0.005],
  ] as [keyof typeof look, number, number, number][]) {
    gui.add(look, k, lo, hi, st).listen();
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  Object.assign(window, { __ana: { walker, place, way, look, state, refresh: bake, renderer, dbg: () => dbg, gait, eye, tex: { densTex, skipTex, sunTex, lightTex } } });
  bake();

  const clock0 = performance.now();
  wrap.render = () => {
    if (state.pause) return;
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
    setTheir(t, loopS);
    place(t);
    if (LIVE && state.source && placed.length) {
      // (a jump in the lap's time, as when a still is asked for: the light is let settle again before it counts)
      const jump = Math.abs(frac(t - state.last + 0.5) - 0.5);
      if (jump > 0.01) {
        state.warm = Math.min(state.warm, 30);
        state.busy = true;
      }
      state.last = t;
      live.step(state.warm < 120 ? 3 : 1);
      state.warm++;
      if (state.baked && state.flow && state.warm > 150) state.busy = false;
    }
    pipe.render();
    stats.update();
    // (frames are counted once the light is there: what waits on them waits for a finished picture)
    if (!state.busy || (!LIVE && state.round > 1)) state.frame++;
  };
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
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
    worker.terminate();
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
