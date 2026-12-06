// Stairs in the clouds. A man climbs two flights, crosses two bridges on the level, and is back at the foot of the
// first flight: the eye is orthographic and looks down the cube's diagonal, where going up a flight and coming toward
// the eye on the level are the same move in the picture. So the end of the second bridge and the foot of the first
// flight, which are 8 m apart, are one place on the screen, and he steps from one to the other there.
//
// The clouds are real ones (CloudPack's VDBs, as on day 21), put together off the main thread into one block that
// keeps clear of his way; the light in them is solved there too (bake.worker.ts) and read here while marching.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as TSL from "three/tsl";
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Data3DTexture,
  DirectionalLight,
  ExtrudeGeometry,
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
  Path,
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
import { GAIN, type Compose, type Flow, type Light, type Place } from "./bake.worker";
import { makeLive, ROWS, type LiveIn } from "./live";
import { boxes, dimsOf, DEEP, grid, K, niches, RISE, SLIDE, sources, stack, stackLow, stackMax, STEPS, tower, TREAD, VIEW_T, walls, way, type V3 } from "./plan";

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
  aroundFar: 2, // m: the furthest a cloud is taken aside
  aroundLate: 0.6, // m: the furthest it is held back at a face (more smears it along the stone)
  aroundPull: 0.25, // how fast the reading place may change from cell to cell (more draws clouds out into streaks)
  swing: 0, // degrees the eye turns away from the diagonal and back, once a lap (it is on it as he crosses the join)
  view: 13.4, // half its height, m
  across: -0.4, // its middle: m to the right,
  height: 6.5, // and up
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
  stride: 1.25, // m a cycle on the level
  lean: 7,
  stance: 0.05,
};

{
  const q = new URLSearchParams(location.search).get("clouds");
  if (q) look.cloudScale = +q;
}
// the clouds moving, their light kept up with them on the card (?live=0: as worked out once at the start, still)
const LIVE = new URLSearchParams(location.search).get("live") !== "0";
const AROUND = LIVE && new URLSearchParams(location.search).get("around") !== "0"; // (the wind going round the stone)
const frac = (x: number) => x - Math.floor(x);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const H2 = 2 * STEPS * RISE; // climbed in a lap

const walker = await loadWalker();

// ---- the stone ----
function stoneGeometry() {
  const parts: BufferGeometry[] = [];
  for (const b of boxes) {
    // (each a hair wider than it is: where two meet edge to edge, a line of sky showed between them)
    const g = new BoxGeometry(b[3] - b[0] + 0.004, b[4] - b[1], b[5] - b[2] + 0.004).toNonIndexed();
    g.translate((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    parts.push(g);
  }
  walls.forEach((w, wi) => {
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
    if (wi === 2)
      for (const n of niches) {
        const p = new Path();
        p.moveTo(n.z0, n.y0);
        p.lineTo(n.z1, n.y0);
        p.lineTo(n.z1, n.y1);
        if (n.arch) p.absarc((n.z0 + n.z1) / 2, n.y1, (n.z1 - n.z0) / 2, 0, Math.PI, false);
        p.lineTo(n.z0, n.y1);
        p.closePath();
        sh.holes.push(p);
      }
    const g = new ExtrudeGeometry(sh, { depth: w.b1 - w.b0, bevelEnabled: false, curveSegments: 28 });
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
  // and the ones that come up about the stone
  put(-7.5, -3.5, -15.5, 13); // behind the tower
  put(9, -4.5, -10, 12); // behind the right corner
  put(-1, -5, -3.5, 10.5); // in the court between the flights and the bridges
  put(-8, -6, 5.5, 11); // under the left bridge
  put(8.5, -7.5, 5, 12); // front right
  put(-6.5, 5.5, -18.5, 7.5, 1); // high, behind the tower
  put(7, 2.5, -16, 7, 1);
  put(2, -2.5, -14, 9);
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
  const liveIn = { renderer, most: MOST, uTheir, srcLow, srcMax, maskTex, stoneTex, sunTex, flowTex, around: AROUND } as LiveIn;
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

  // the stone: pale, in courses, each block a shade of its own
  const stone = new MeshLambertNodeMaterial();
  lit(
    stone,
    Fn(() => {
      const p = positionWorld;
      const n = abs(normalWorld);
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
      const base = vec3(0.5, 0.56, 0.66).mul(mix(0.94, 1.05, h));
      return base.mul(float(1).sub(line.mul(uJoints)));
    })(),
  );
  const stoneMesh = new Mesh(stoneGeometry(), stone);
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  scene.add(stoneMesh);
  // the tower's door and window open on the dark inside
  for (const nc of niches) {
    const hgt = nc.y1 - nc.y0 + (nc.arch ? (nc.z1 - nc.z0) / 2 : 0);
    const back = new Mesh(new BoxGeometry(0.02, hgt, nc.z1 - nc.z0 + 0.02), new MeshBasicNodeMaterial({ color: new Color(0.05, 0.065, 0.09) }));
    back.position.set(tower.x1 - 0.9 + 0.012, nc.y0 + hgt / 2, (nc.z0 + nc.z1) / 2);
    scene.add(back);
  }

  // him
  walker.root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const old = m.material as any;
    const mat = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
    lit(mat, old.map ? T.texture(old.map).rgb : vec3(old.color?.r ?? 0.5, old.color?.g ?? 0.5, old.color?.b ?? 0.5), true);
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
  const uAround = uniform(look.around);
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
          const sv = texture3DLevel(sunTex, q, 0);
          const lv = texture3DLevel(lightR, q, 0);
          const sunHere = exp(near.mul(uCrisp).add(far.mul(uShade)).negate()).mul(sv.g);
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
  const state = { hold: -1, frame: 0, pause: false, t: 0, busy: true, round: 0, ms: 0, warm: 0, source: false, baked: false, flow: false, last: 0 };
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
  const worker = new Worker(new URL("./bake.worker.ts", import.meta.url), { type: "module" });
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
    const k = `${look.windTurn} ${look.aroundFar} ${look.aroundLate} ${look.aroundPull}`;
    if (!AROUND || k === blown) return ((state.flow = true), undefined);
    blown = k;
    state.flow = false;
    worker.postMessage({ type: "flow", turn: look.windTurn * deg, far: look.aroundFar, late: look.aroundLate, pull: look.aroundPull } satisfies Flow);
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
      };
      worker.postMessage(job);
    }
    lighted = lk;
    const s = sunDir();
    const job: Light = { type: "light", id: ++jobId, hold: look.hold, sun: [s.x, s.y, s.z], rho: look.stoneWhite, under: look.under, rounds: LIVE ? 2 : look.rounds, dirs: look.dirs };
    worker.postMessage(job);
    blow();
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

  // ---- his walk: how far along (S) for each moment of the clip's cycle (phase). On the flights a cycle is two
  // treads, his feet landing in the middle of them; on the level it is a proper stride; the changes between are
  // stretched so that the phase comes right at the next flight, and whole at the end of the lap ----
  const gait = (() => {
    const st = 2 * TREAD;
    const top = (STEPS - 1) * TREAD;
    const pad = 0.6;
    const r1 = way.firstRiser;
    const r2 = way.pieces[2].s0 + way.firstRiser;
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const c = pt + ((st / walker.stride) * walker.at(lf.z, pt) + 0.06 - TREAD / 2) / st;
    const z1 = [r1 - pad, r1 + top + pad];
    const z2 = [r2 - pad, r2 + top + pad];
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
      `ascent: ${way.total.toFixed(2)} m round, ${N} cycles of his walk (${onStairs} on the flights, ${d1} and ${d2} between, ${(g2 / d2).toFixed(2)} m a cycle on the bridges); ${((N * walker.duration) / look.walk).toFixed(1)} s a lap`,
    );
    return { N, P0, phaseOf, wayOf, strideAt };
  })();
  const tJoin = (gait.phaseOf(way.firstRiser) - gait.P0) / gait.N; // when in the lap he crosses the join
  const hops = (S: number) => Math.floor((S - way.firstRiser) / way.total);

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
    const u = t - tJoin;
    const turned = look.swing * 1.54 * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u) ** 2;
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
    const pivot = new Vector3(-1.05, 4, -1.05);
    const aim0 = new Vector3(look.across * Q, look.height, -look.across * Q).sub(pivot);
    const r0 = new Vector3(1, 0, -1).normalize();
    const u0 = new Vector3(-1, 2 / VIEW_T, -1).normalize();
    const target = pivot.clone().addScaledVector(right, aim0.dot(r0)).addScaledVector(up, aim0.dot(u0)).add(eye.pan);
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
    uFar.value = cam.far;

    const sd = sunDir();
    const mid = new Vector3(-2, 0, -2);
    sun.position.copy(mid).addScaledVector(sd, 80);
    sun.target.position.copy(mid);
    const sc = sun.shadow.camera;
    sc.left = -21;
    sc.right = 21;
    sc.top = 21;
    sc.bottom = -21;
    sc.near = 1;
    sc.far = 170;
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
    uAround.value = look.around;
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
    const ph = gait.P0 + t * gait.N;
    const S = gait.wayOf(ph);
    const a = way.at(S);
    const lapS = Math.floor(S / way.total);
    const yOf = (v: number) => v - H2 * lapS + a.lift; // (heights are kept unrolled, always rising; this brings one into his lap)
    const myHops = hops(S);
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
    const yaw = Math.atan2(a.hx, a.hz);
    walker.root.position.set(a.x, yOf(rootU), a.z);
    walker.root.rotation.set(0, yaw, 0);
    walker.root.scale.setScalar(1);
    walker.root.updateMatrixWorld(true);
    walker.pose(ph, 0.6);
    const face = new Vector3(a.hx, 0, a.hz);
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
      // a foot is where it was put down on the way, wherever the way has turned since; one across the join from him
      // is drawn on his side of it
      const f = way.at(feet[j].Sf);
      const over = (hops(feet[j].Sf) - myHops) * SLIDE;
      // (to his side: `stance` from the line he walks, with the clip's own sway about that; the clip alone has his
      // feet twice as far apart, his legs resting wider than its. Up: standing on whichever of heel, ball and toe is
      // lowest as the foot is turned, so it comes down on its heel and leaves from its toes; the clip's clearance between)
      const lat = (j ? -1 : 1) * look.stance + 0.5 * (walker.at(ft.x, ph) - ft.side);
      return new Vector3(f.x + over + f.hz * lat, yOf(feet[j].floor) + walker.standing(j) + walker.at(ft.clear, ph), f.z + over - f.hx * lat);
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
    // his light is read in both places while he is near the join, so that it does not jump there
    const toJoin = S - way.firstRiser - way.total * Math.round((S - way.firstRiser) / way.total);
    uHopMix.value = 0.5 * (1 - sstep(0, 1.6, Math.abs(toJoin)));
    uHopOff.value.set(SLIDE, H2, SLIDE).multiplyScalar(toJoin < 0 ? -1 : 1);
    for (const g of ghosts) {
      g.mesh.visible = Math.abs(toJoin) < 4;
      g.mesh.matrix.makeTranslation(uHopOff.value.x, uHopOff.value.y, uHopOff.value.z).multiply(g.bind);
      g.mesh.matrixWorldNeedsUpdate = true;
    }
    const pr = walker.root.position
      .clone()
      .add(new Vector3(0, 0.9, 0))
      .project(cam);
    dbg = { S, ph, feet, drop, planted: walker.feet.map((ft) => ft.planted[i]), piece: a.piece, toJoin, scr: [(pr.x + 1) / 2, (1 - pr.y) / 2] };
  };

  const gui = new GUI({ title: "ascent" });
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
    ["swing", 0, 90, 1],
    ["breathe", 0, 1, 1],
    ["wind", 0, 1.5, 0.01],
    ["windTurn", -180, 180, 1],
    ["around", 0, 1, 0.01],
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
    const row = gui.add(look, k, lo, hi, st).listen();
    if (k === "windTurn" || k === "aroundFar" || k === "aroundLate" || k === "aroundPull") row.onFinishChange(() => blow());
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
      look.view += (13.4 - look.view) * 0.14;
      if (Math.abs(look.turn) + Math.abs(look.tilt) + eye.pan.length() + Math.abs(look.view - 13.4) < 0.01) {
        look.turn = look.tilt = 0;
        look.view = 13.4;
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
