// Portal, the sketch take of the vast page (vast.ts, kept as it was): the same walk, and two door frames stand on
// the lane. Between them the place is a pencil drawing, a new one every hold of 1/12 s, a little off the last: the
// tone laid in hatching of four directions, each stroke with its own lift and pressure, outlines from the depth
// drawn twice (firm and loose), all on a paper with tooth. A door is a window from one into the other: seen through
// its opening a thing is in the other style, and he walks into the drawing ahead of us and out of it again. All of
// it is the last pass: the scene is drawn as it was, and each pixel asks whether its ray went through a door.
// Portal, the vast take of the noir page (noir.ts, kept as it was): the space bigger and the man smaller in it (we
// walk further behind him), one giant set over the lane where he stops, on all the time, the rest in clusters of
// 10-15 with empty fog between, each cluster's cables gathering to a hub over it and the hubs wired on toward the
// giant, as nerves; on the floor lines from every cluster run to the spot beside it. The floor wetter, so the
// foreground holds the screens. The giant flicks over to another channel as he looks up at it.
// The noir take: darker, the sets' light only round the ones that
// are on, in cones out of their screens that the rain falls through (heavier, faster, seen in the light), the
// leads hanging in catenaries between the sets, off their backs and down to the floor.
// The TV take: the same walk through blue fog over the wet floor (doors.ts), but instead of doors old
// television sets hang all round, at every height, on cables that go up out of sight; most are on, showing bits
// of the other days' loops through a tube's glass (curved, lines, colour bleeding, snow between channels), a few
// stuck on snow or on no signal. Their light is baked as the doors' was (every screen a rectangle, light.ts); the
// sets near the lane have their light taken apart so it goes up and down with what they show. The one over the
// man where he stops is off until he looks up at it.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { gaussianBlur } from "three/examples/jsm/tsl/display/GaussianBlurNode.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  Bone,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  Data3DTexture,
  DoubleSide,
  FrontSide,
  HalfFloatType,
  Group,
  Matrix4,
  LinearFilter,
  LinearMipmapLinearFilter,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  MeshBasicNodeMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RedFormat,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SkinnedMesh,
  SRGBColorSpace,
  StorageTexture,
  Texture,
  TextureLoader,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { FROX, makeLight } from "./light.ts";
import { BEAM } from "./plan.ts";
import { NOISE, noiseVolume } from "./noise.ts";
import { DDIMS, EYE_H, GMIN, GSIZE, pathX, PERIOD, SDIMS } from "./plan.ts";
import { figure as figure0, STAND_Z as STAND_Z0, walked } from "./story.ts";
import { ATLAS, buildTv, CH, tvContent, type TvBuilt } from "./tvplan.ts";
import { loadWalker, turnWorld } from "./walker.ts";
import { loadHoodie, makeHoodie } from "./hoodie.ts";
import { clone as cloneRig } from "three/examples/jsm/utils/SkeletonUtils.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const {
  Fn,
  float,
  int,
  vec2,
  vec3,
  vec4,
  uniform,
  attribute,
  positionWorld,
  positionGeometry,
  positionView,
  normalWorld,
  cameraPosition,
  modelWorldMatrix,
  screenUV,
  texture,
  texture3D,
  uv,
  mrt,
  output,
  convertToTexture,
  instancedArray,
  varyingProperty,
  Discard,
  If,
  uniformArray,
} = T;
const { max, min, abs, dot, cross, normalize, mix, clamp, smoothstep, fract, floor, sin, cos, exp, step, length, pow, sqrt, log2, fwidth, reflect, perspectiveDepthToViewZ, cameraNear, cameraFar } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const query = new URLSearchParams(location.search);
// the loop's length in seconds (54, where the other pages take 36: he strolls; ?secs= to try another): his path in
// metres does not depend on it, only how fast he and we go down it; the rain's falls a loop are counted for 36 s and
// kept at the same speed
const LOOP = Number(query.get("secs")) || 54;
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);

const look = {
  // the place (changing these builds it again)
  seed: num("seed", 5),
  clusters: 34,
  perMin: 10,
  perMax: 15,
  sep: 9, // the least distance between clusters' middles, m
  floorShare: 0.3,
  floorLines: 2.5, // lines on the floor from each cluster to the giant
  giantW: 7, // m across
  giantY: 10,
  giantAhead: 7, // past where he stops
  giantSide: 1.2,
  giantBeam: 0.25,
  giantLight: 0.12, // how much of its light goes into the fog about it
  giantGain: 1, // its picture, against the rest's
  giantClip: 20, // what it shows before he looks up (hive; after: heroClip)
  lead: 7, // how far ahead of us he walks at the closest, m (noir: 4.2)
  onShare: 0.6,
  spread: 14,
  high: 20,
  grounded: 0.16,
  dyns: 12, // how many sets near the lane light the fog as their pictures change (besides the one over him)
  shaftShare: 0.35,
  turn: 1.1, // how far the sets turn off the walker's way
  tilt: 0.55, // how far the high ones tip down
  coneBack: 3.2, // the cone's lamp, behind the glass, in half widths (further: narrower)
  coneSoft: 0.25, // its size (softer edges)
  heroClip: 19,
  // the light (these bake it again)
  screenLight: 9,
  glowLight: 3,
  skyLight: 0.08,
  woodStop: 30,
  octA: 0.55,
  octB: 0.45,
  reach: 16,
  roofTop: 62,
  // the fog
  fog: 0.05,
  patches: 0.55,
  wisps: 0.9,
  groundFog: 1.2,
  groundY: 0.2,
  groundH: 1.2,
  wear: 0.35,
  albedo: 0.95,
  warm: "#c4d8ff", // the screens' light
  warmK: 1,
  warmDeep: 0.06,
  shafts: 24,
  shaftReach: 18,
  shaftNear: 3,
  shaftFar: 9,
  shaftFog: 1,
  haze: 0.22,
  shaftFloor: 1,
  drizzleShaft: 5,
  cold: "#5f86d0",
  coldK: 0.45,
  ambient: 0.003,
  jitter: 0.5,
  selfShade: 0.3,
  shadeK: 1.2,
  shadeUp: 0.8,
  // the sets
  screen: 2.4, // how bright the pictures are
  screenSat: 0.35, // how much colour they keep
  scan: 1, // the tube: lines, the grille, the bowing
  glitch: 1,
  caseK: 1,
  wellGlow: 0.15,
  sheen: 0.6,
  cableK: 1,
  cableSheen: 1.5,
  cablePx: 1, // the least a cable is drawn across, in pixels
  // the floor
  stone: 0.16,
  wet: 1.15,
  puddles: 0.95,
  rough: 0.22,
  streak: 2.2,
  ripple: 0.5,
  mirror: 3, // how much the wet floor gives back
  // the drizzle
  drops: 220000,
  drizzle: 0.6,
  falls: 10, // how many times a drop falls its 16 m a loop (10: ~4.4 m/s, a drizzle)
  rainLen: 0.1, // a drop's streak, m
  rainNear: 0.006, // how much the rain is seen out of the light
  rainFrom: 5, // the rain fades in from here (m from the eye)
  rainTo: 11, // to full here
  rainG: 0.7, // how much more the drops show with the light behind them
  rainGiant: 0.08, // how much the giant's wide cone lights them (1: as the others)
  rings: 2.2,
  him: 0.3,
  pocketX: 0.155, // where his wrists rest (his frame, metres), hands in the pockets: in front of the thighs, so the
  pocketY: 0.99, // forearms go forward out of sight and the sleeves end in the coat's front (further out, at the
  pocketZ: 0.19, // hips' sides, the long sleeves hung beside him with nothing in them)
  headDown: 9, // degrees
  posture: num("posture", 0), // how much of the 100STYLE actor's own set of upper back, collars, neck and head he keeps (theirs shrug
  // and push the head forward; 0 stands those as he rests, keeping only their motion through the step)
  droop: num("droop", 15), // then his collars let down this many degrees (as the Mixamo walk has them, near enough)
  bob: 0.6, // how much of the clip's rise and fall he keeps (the hooded figure)
  stride: num("stride", 1.2), // his steps lengthened by this, by leg IK (the 100STYLE walks step short)
  footSide: num("side", 0.25), // how much of the swinging foot's way out to the side is kept (that actor arcs it ~10 cm)
  kneeFrom: 45, // his swing knee: the bend past this many degrees...
  kneeKeep: 0.6, // ...kept this much
  cloth: num("cloth", 0.06), // his coat's grey (the cloth's colour, before `him`)
  coatWet: 2.5, // the lit haze mirrored in the wet coat at grazing angles
  coatGlint: 2.5, // the beams' glints on it
  coatSharp: 30,
  // the cones carry the pictures; pulses run along the cables to the giant
  project: 1, // 0: plain cones, 1: the picture in them
  projectK: 1, // its contrast (over 1 also brightens the cones on the whole)
  noiseLight: 0.12, // how much snow and no signal still stir their cones (they average out; 0: even)
  nerve: 2.5, // the pulses' brightness
  nerveShare: 0.3, // of the pulses that set out, how many are lit
  waves: 7, // a loop, on the whole (each cluster its own whole number about it, and its own start, so they keep their own time)
  waveSpread: 0.6, // how far a cluster's count strays from that (0: all the same speed)
  spacing: 12, // m between them along a cable
  tail: 0.8, // m of glow behind each
  beat: 0.25, // how much the giant brightens as they arrive
  // the glow: the fog's light scattered again, spread wide: a dim haze over the whole place for the web to stand out on
  glow: 9, // how much of it the fog carries
  glowReach: 8, // how far it spreads (m)
  cableGlow: 12, // how much of it the wet cables catch
  // the picture
  mono: 0.92, // the whole picture toward grey
  contrast: 1.6, // round a middle grey
  exposure: 1.5,
  bloom: 1.1,
  bloomR: 0.85,
  bloomThr: 0.75,
  grain: 0.04,
  fov: 60,
  pitch: 0.14,
  debug: 0,
};
type LookKey = keyof typeof look;

// the doors on the lane (z along it, in a period of 48 m): into the drawing at the first, out of it at the second
const DOOR = { w: 2.1, h: 3.2, post: 0.17, deep: 0.24, at: [num("doorA", 12), num("doorB", 39)] };
// the drawing
const sk = {
  holds: num("holds", 12), // drawings a second
  wobble: 1.1, // how far a drawing is off the last, px of an 800 px high picture
  gain: 6.5, // the scene's light, before
  gamma: 0.6, // its curve to paper (lower: more paper)
  air: 0.3, // how much the far fog is left as paper
  hatch: 1, // the strokes' size
  lines: 1.5, // the outlines' weight
  smudge: 1, // the rubbed tone under the darkest
  paper: "#f6f5f0",
  lead: "#0b0b0d",
};
const skRanges: Record<string, [number, number, number?]> = { holds: [2, 30, 1], wobble: [0, 4], gain: [0.3, 8], gamma: [0.2, 1], air: [0, 1], hatch: [0.5, 2.5], lines: [0, 2], smudge: [0, 1] };
const ranges: Partial<Record<LookKey, [number, number, number?]>> = {
  seed: [1, 99, 1],
  clusters: [0, 40, 1],
  perMin: [1, 30, 1],
  perMax: [1, 30, 1],
  sep: [2, 20, 0.1],
  floorShare: [0, 1, 0.01],
  floorLines: [0, 8, 0.1],
  giantW: [1, 14, 0.1],
  giantY: [4, 20, 0.1],
  giantAhead: [-4, 16, 0.1],
  giantSide: [-6, 6, 0.1],
  giantBeam: [0, 4, 0.01],
  giantLight: [0, 2, 0.01],
  giantGain: [0, 4, 0.01],
  giantClip: [0, 20, 1],
  lead: [3, 12, 0.1],
  onShare: [0, 1, 0.01],
  spread: [3, 22, 0.1],
  high: [0, 60, 0.1],
  grounded: [0, 1, 0.01],
  dyns: [0, 15, 1],
  shaftShare: [0, 1, 0.01],
  turn: [0, 2, 0.01],
  tilt: [0, 1.5, 0.01],
  coneBack: [0.5, 5, 0.01],
  coneSoft: [0, 1.5, 0.01],
  heroClip: [0, 20, 1],
  screenLight: [0, 30, 0.1],
  glowLight: [0, 40, 0.1],
  skyLight: [0, 6, 0.01],
  woodStop: [0, 100, 1],
  octA: [0, 0.9, 0.01],
  octB: [0.1, 0.9, 0.01],
  reach: [4, 24, 0.5],
  roofTop: [20, 62, 0.5],
  fog: [0, 0.4, 0.001],
  patches: [0, 1, 0.01],
  wisps: [0, 3, 0.01],
  groundFog: [0, 10, 0.05],
  groundY: [-1, 3, 0.01],
  groundH: [0.1, 5, 0.01],
  wear: [0, 1, 0.01],
  albedo: [0.3, 1, 0.01],
  warmK: [0, 4, 0.01],
  warmDeep: [0, 2, 0.01],
  shafts: [0, 12, 0.01],
  shaftReach: [2, 20, 0.1],
  shaftNear: [0, 20, 0.1],
  shaftFar: [0.5, 30, 0.1],
  shaftFog: [0, 3, 0.01],
  haze: [0, 1.5, 0.01],
  shaftFloor: [0, 4, 0.01],
  drizzleShaft: [0, 12, 0.01],
  coldK: [0, 4, 0.01],
  ambient: [0, 0.05, 0.0005],
  jitter: [0, 1, 0.01],
  selfShade: [0, 1, 0.01],
  shadeK: [0, 6, 0.01],
  shadeUp: [0, 3, 0.01],
  screen: [0, 10, 0.01],
  screenSat: [0, 1, 0.01],
  scan: [0, 2, 0.01],
  glitch: [0, 3, 0.01],
  caseK: [0, 3, 0.01],
  wellGlow: [0, 3, 0.01],
  sheen: [0, 3, 0.01],
  cableK: [0, 3, 0.01],
  cableSheen: [0, 6, 0.01],
  cablePx: [0, 3, 0.01],
  stone: [0, 0.5, 0.005],
  wet: [0, 1.5, 0.01],
  puddles: [0, 1, 0.01],
  rough: [0, 1, 0.01],
  streak: [0, 6, 0.01],
  ripple: [0, 3, 0.01],
  mirror: [0, 5, 0.01],
  drops: [0, 400000, 1000],
  drizzle: [0, 4, 0.01],
  rings: [0, 4, 0.01],
  falls: [1, 40, 1],
  rainLen: [0.02, 1, 0.01],
  rainNear: [0, 3, 0.01],
  rainFrom: [0, 15, 0.1],
  rainTo: [0.5, 20, 0.1],
  rainG: [0, 0.95, 0.01],
  rainGiant: [0, 1, 0.01],
  him: [0, 1, 0.01],
  cloth: [0, 0.5, 0.005],
  coatWet: [0, 10, 0.05],
  coatGlint: [0, 10, 0.05],
  coatSharp: [2, 200, 1],
  project: [0, 1, 0.01],
  projectK: [0.2, 4, 0.01],
  noiseLight: [0, 1, 0.01],
  nerve: [0, 20, 0.01],
  nerveShare: [0, 1, 0.01],
  waves: [1, 30, 1],
  waveSpread: [0, 1, 0.01],
  spacing: [2, 40, 0.1],
  tail: [0.1, 6, 0.01],
  beat: [0, 2, 0.01],
  glow: [0, 40, 0.01],
  glowReach: [1, 30, 0.1],
  cableGlow: [0, 40, 0.01],
  mono: [0, 1, 0.01],
  contrast: [0.5, 2, 0.01],
  exposure: [0.1, 6, 0.01],
  bloom: [0, 2, 0.01],
  bloomR: [0, 1, 0.01],
  bloomThr: [0, 4, 0.01],
  grain: [0, 0.3, 0.001],
  fov: [30, 100, 1],
  pitch: [-0.3, 0.8, 0.01],
  debug: [0, 3, 1],
};
const STRUCTURE: LookKey[] = ["seed", "clusters", "perMin", "perMax", "sep", "floorShare", "floorLines", "giantW", "giantY", "giantAhead", "giantSide", "giantBeam", "giantLight", "giantClip", "lead", "onShare", "spread", "high", "grounded", "dyns", "shaftShare", "heroClip", "turn", "tilt", "coneBack", "coneSoft"];
const RELIGHT: LookKey[] = ["screenLight", "glowLight", "skyLight", "woodStop", "octA", "octB", "reach", "roofTop", "fog", "patches", "wisps", "groundFog", "groundY", "groundH"];
const MAX_TV = 2400;
// (he walks further ahead of us than on the other pages: the same walk, shifted on)
const figure = (t: number) => {
  const f = figure0(t);
  return { ...f, z: f.z + look.lead - 4.2 };
};
const standZ = () => STAND_Z0 + look.lead - 4.2;

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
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
  const adapter = await navigator.gpu.requestAdapter();
  const most = adapter?.limits.maxStorageTexturesPerShaderStage ?? 4;
  if (most < 5) {
    say("this card cannot hold the light: it needs five storage textures per stage");
    return;
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false, requiredLimits: { maxStorageTexturesPerShaderStage: Math.min(most, 8) } });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  await renderer.init();

  const noiseData = noiseVolume(NOISE);
  const noiseTex = new Data3DTexture(noiseData, NOISE, NOISE, NOISE);
  noiseTex.format = RGBAFormat;
  noiseTex.type = UnsignedByteType;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = RepeatWrapping;
  noiseTex.minFilter = noiseTex.magFilter = LinearFilter;
  noiseTex.unpackAlignment = 1;
  noiseTex.needsUpdate = true;

  // ---- the channels: one picture of all the clips' frames; how bright each frame is on average (for the light)
  say("tuning in");
  const atlas = await new TextureLoader().loadAsync("./tv/atlas.jpg");
  atlas.colorSpace = SRGBColorSpace;
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.magFilter = LinearFilter;
  atlas.generateMipmaps = true;
  atlas.wrapS = atlas.wrapT = ClampToEdgeWrapping;
  const lumTab = new Float32Array(CH.n * CH.frames);
  {
    const cw = 16,
      chh = 12;
    const cv = document.createElement("canvas");
    cv.width = ATLAS.cols * cw;
    cv.height = ATLAS.rows * chh;
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.drawImage(atlas.image as CanvasImageSource, 0, 0, cv.width, cv.height);
    const px = g.getImageData(0, 0, cv.width, cv.height).data;
    const lin = (v: number) => Math.pow(v / 255, 2.2);
    for (let tile = 0; tile < CH.clips * CH.frames; tile++) {
      const tx = (tile % ATLAS.cols) * cw,
        ty = Math.floor(tile / ATLAS.cols) * chh;
      let sum = 0;
      for (let y = 0; y < chh; y++)
        for (let x = 0; x < cw; x++) {
          const i = ((ty + y) * cv.width + tx + x) * 4;
          sum += 0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]);
        }
      lumTab[tile] = sum / (cw * chh);
    }
    for (let f = 0; f < CH.frames; f++) {
      lumTab[CH.snow * CH.frames + f] = 0.45;
      lumTab[CH.bars * CH.frames + f] = 0.32;
      lumTab[CH.blank * CH.frames + f] = 0.6;
      lumTab[CH.off * CH.frames + f] = 0;
    }
  }
  // (the clips are mostly dark: a picture's light is raised a little toward the middle so that the dim ones still
  // light the fog, as a tube's glow does)
  for (let i = 0; i < CH.clips * CH.frames; i++) lumTab[i] = Math.min(1, 0.12 + Math.pow(lumTab[i], 0.75));
  const clipMean = Array.from({ length: CH.clips }, (_, c) => lumTab.subarray(c * CH.frames, (c + 1) * CH.frames).reduce((a, b) => a + b, 0) / CH.frames);

  // (the cones' picture: each cone's picture now, worked out once a frame into a 16 x 12 tile of its own (below); the
  // fog, the floor, him and the rain read it there)
  const PJ = { w: 16, h: 12, cols: 32, rows: Math.ceil(BEAM.max / 32) };
  const pjTex = new StorageTexture(PJ.w * PJ.cols, PJ.h * PJ.rows);
  pjTex.type = HalfFloatType;
  pjTex.format = RGBAFormat;
  pjTex.minFilter = pjTex.magFilter = LinearFilter;
  pjTex.wrapS = pjTex.wrapT = ClampToEdgeWrapping;
  pjTex.generateMipmaps = false;
  const tintAt = (at: N) => {
    const bi = int(at.w.add(0.5));
    const cx = float(bi.mod(PJ.cols)),
      cy = float(bi.div(PJ.cols));
    const u = cx.mul(PJ.w).add(clamp(at.x.mul(PJ.w), 0.5, PJ.w - 0.5)).div(PJ.w * PJ.cols);
    const v = cy.mul(PJ.h).add(clamp(at.y.mul(PJ.h), 0.5, PJ.h - 0.5)).div(PJ.h * PJ.rows);
    return texture(pjTex, vec2(u, v)).level(0).r;
  };
  const L = makeLight(renderer, noiseTex, { beamTint: tintAt, glow: true });
  const lin = (hex: string, k = 1) => {
    const c = new Color(hex);
    return new Vector3(c.r * k, c.g * k, c.b * k);
  };
  const uScreen = uniform(new Vector4()); // brightness, colour kept, tube, glitch
  const uCase = uniform(new Vector4()); // case, well glow, sheen, cable
  const uCable = uniform(new Vector4()); // glint
  const uHero = uniform(new Vector4(0, 1, 0, 0)); // the giant: how far on (0 off .. 1 on), its gain
  const refresh = () => {
    L.uA.value.set(look.fog, look.patches, look.wisps, look.groundFog);
    L.uB.value.set(look.groundY, look.groundH, 0, 0);
    L.uD.value.set(0, 0, look.wear, 4);
    L.uBake.value.set(look.screenLight, look.glowLight, look.skyLight, look.woodStop);
    L.uOct.value.set(look.octA, look.octB, look.reach, 0);
    L.uSlab.value.set(look.roofTop, 0, 0, 0);
    L.uWarm.value.copy(lin(look.warm, look.warmK));
    L.uCold.value.copy(lin(look.cold, look.coldK));
    L.uAmb.value.copy(lin(look.cold, look.ambient));
    uFloor.value.set(look.stone, look.wet, look.puddles, look.rough);
    uFloor2.value.set(look.ripple, look.rings, look.mirror, 0);
    uScreen.value.set(look.screen, look.screenSat, look.scan, look.glitch);
    uCase.value.set(look.caseK, look.wellGlow, look.sheen, look.cableK);
    uCable.value.set(look.cableSheen, look.cableGlow, 0, 0);
    L.uGlow.value.set(look.glow, look.glowReach, 0, 0);
    uProj.value.set(look.project, look.projectK, look.noiseLight, 0);
    uNerve.value.set(look.nerve, look.nerveShare, Math.round(look.waves), look.spacing);
    planPulses();
    uNerve2.value.set(look.tail, 0, 0, 0);
  };

  // ---- the scene
  const scene = new Scene();
  const mirrorScene = new Scene();
  const rainScene = new Scene();
  const camera = new PerspectiveCamera(look.fov, width / height, 0.05, FROX.far);
  const uShaftF = uniform(1);
  const uFloor = uniform(new Vector4());
  const uFloor2 = uniform(new Vector4());
  const uTime = uniform(0);
  const uPx = uniform(0.001); // how wide a pixel is, at a metre

  // what each set shows: the table (9 stretches each), the set's own numbers (where its stretches start, its light
  // slot, a seed, on), how bright each frame of each channel is
  const tableBuf = instancedArray(MAX_TV * CH.segs, "float");
  const tvBuf = instancedArray(MAX_TV, "vec4");
  const lumBuf = instancedArray(lumTab, "float");
  const hash = (v: N, k: number) => fract(sin(dot(v, vec2(12.9898, 78.233)).add(k)).mul(43758.5453));
  const tvNow = (ti: N) => {
    const info = tvBuf.element(int(ti)).toVar();
    const sec = uTime.mul(CH.seg * CH.segs).add(info.x).toVar();
    const segF = sec.div(CH.seg);
    const segI = floor(segF);
    const seg = segI.sub(floor(segI.div(CH.segs)).mul(CH.segs));
    const into = fract(segF).mul(CH.seg).toVar();
    const ch = tableBuf.element(int(ti).mul(CH.segs).add(int(seg))).toVar();
    const frame = min(floor(into.mul(CH.fps)), CH.frames - 1).toVar();
    // (a burst of snow as it changes channel; not the one over him)
    const burstLen = fract(info.z.mul(13.7)).mul(0.25).add(0.12);
    const burst = step(into, burstLen).mul(step(0.5, ti)).mul(step(ch, CH.off - 0.5)).toVar();
    const lum = mix(lumBuf.element(int(ch).mul(CH.frames).add(int(frame))), float(0.45), burst);
    // the one over him: off but while uHero is up
    const hero = step(abs(info.y), 0.5);
    return { info, sec, into, ch, frame, burst, lum: lum.mul(mix(float(1), uHero.x, hero)), hero };
  };

  // ---- the cones carry the picture: how bright the set's picture is where the ray crossed the glass, over how bright
  // it is on the whole (the cone's strength already goes with that), coarse: a projector through the fog
  const uProj = uniform(new Vector4()); // how much, contrast, snow's stir
  const projectAt = (at: N) => {
    const now = tvNow(at.z);
    const pv = vec2(at.x, at.y);
    const tile = now.ch.mul(CH.frames).add(now.frame);
    const col = tile.sub(floor(tile.div(ATLAS.cols)).mul(ATLAS.cols)),
      row = floor(tile.div(ATLAS.cols));
    const uvA = vec2(col.add(clamp(pv.x, 0.03, 0.97)).div(ATLAS.cols), float(ATLAS.rows - 1).sub(row).add(clamp(pv.y, 0.03, 0.97)).div(ATLAS.rows));
    // (the clip against its frame's own mean, unlifted: the frames' light was lifted toward the middle, which flattens it)
    const y = dot(texture(atlas, uvA).level(2.5).rgb, vec3(0.2126, 0.7152, 0.0722));
    const lifted = lumBuf.element(int(now.ch).mul(CH.frames).add(int(now.frame)));
    const raw = pow(max(lifted.sub(0.12), 0.002), 1 / 0.75);
    const r = y.div(max(raw, 0.01)).toVar();
    // snow and the bars: their grains are far finer than a cone and change thirty times a second, so in the light
    // they average out: nearly even, with a slow soft swell left over (noiseLight; whole in the loop, 180 steps of it)
    const q = now.sec.mul(5).toVar();
    const k0 = floor(q),
      k1 = k0.add(1),
      fq = smoothstep(0, 1, fract(q));
    const wrapK = (k: N) => k.sub(floor(k.div(CH.seg * CH.segs * 5)).mul(CH.seg * CH.segs * 5));
    const soft = (cell: N) => {
      const a = hash(cell.add(vec2(wrapK(k0).mul(7.3), wrapK(k0).mul(3.1))), 1.7);
      const b = hash(cell.add(vec2(wrapK(k1).mul(7.3), wrapK(k1).mul(3.1))), 1.7);
      return float(1).add(mix(a, b, fq).mul(2).sub(1).mul(uProj.z));
    };
    const snow = soft(floor(pv.mul(vec2(3, 2))));
    If(now.ch.greaterThan(CH.snow - 0.5), () => {
      r.assign(snow);
    });
    If(now.ch.greaterThan(CH.bars - 0.5), () => {
      r.assign(soft(vec2(0, floor(pv.y.mul(4)))));
    });
    If(now.ch.greaterThan(CH.blank - 0.5), () => {
      r.assign(1);
    });
    r.assign(mix(r, snow, now.burst));
    return mix(float(1), clamp(pow(max(r, 0), uProj.y), 0, 4), uProj.x);
  };

  const beamTiBuf = instancedArray(BEAM.max, "float"); // which set each cone is out of
  const uNB = uniform(0);
  const pjK = Fn(() => {
    const id = T.instanceIndex;
    const b = id.div(PJ.w * PJ.h),
      tx = id.mod(PJ.w),
      ty = id.div(PJ.w).mod(PJ.h);
    If(float(b).lessThan(uNB), () => {
      const ti = beamTiBuf.element(b);
      const val = projectAt(vec3(float(tx).add(0.5).div(PJ.w), float(ty).add(0.5).div(PJ.h), ti));
      T.textureStore(pjTex, T.uvec2(b.mod(PJ.cols).mul(PJ.w).add(tx), b.div(PJ.cols).mul(PJ.h).add(ty)), vec4(val, 0, 0, 1));
    });
  })().compute(BEAM.max * PJ.w * PJ.h);

  // the light a surface catches as a glint: the screens' light, from the way it mostly comes
  const sheenAt = (p: N, n: N, v: N, k: number) => {
    const q = p.add(n.mul(0.25)).sub(vec3(...GMIN)).div(vec3(...GSIZE));
    const la = texture3D(L.A, q).level(0).toVar();
    const l = normalize(vec3(la.y, la.z, la.w).add(1e-6));
    const r = reflect(v, n);
    const focus = clamp(length(vec3(la.y, la.z, la.w)).div(max(la.x, 1e-5)), 0, 1);
    return L.uWarm.mul(la.x.mul(pow(max(dot(r, l), 0), k)).mul(focus).mul(0.25));
  };

  // the cases: plastic and veneer, lit from the baked light; the bevel round the glass lit by the screen
  const makeCaseMat = (mirror: boolean) => {
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = Fn(() => {
      const p = positionWorld.mul(flip);
      const n = normalize(normalWorld).mul(flip);
      const v = normalize(p.sub(cameraPosition.mul(flip)));
      const alb = attribute("col", "vec3").toVar();
      const gl = attribute("glow", "vec2");
      const wearN = texture3D(noiseTex, positionGeometry.mul(1.3)).level(0).r;
      const a = alb.mul(mix(0.75, 1.15, wearN)).mul(uCase.x);
      const lit = a.mul(L.surfaceLight(p, n)).div(Math.PI).toVar();
      lit.addAssign(sheenAt(p, n, v, 24).mul(uCase.z).mul(mix(0.3, 1, wearN)));
      // the bevel: the screen's own light on it, as bright as the picture now
      If(gl.x.greaterThan(0.01), () => {
        const now = tvNow(gl.y);
        lit.addAssign(L.uWarm.mul(now.lum.mul(gl.x).mul(uCase.y).mul(uScreen.x).mul(0.5)));
      });
      return lit;
    })();
    m.side = FrontSide;
    return m;
  };
  const caseMat = makeCaseMat(false),
    caseMatM = makeCaseMat(true);

  // the screens: what the set shows now, through the tube
  const makeScreenMat = (mirror: boolean) => {
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = Fn(() => {
      const p = positionWorld.mul(flip);
      const n = normalize(normalWorld).mul(flip);
      const v = normalize(p.sub(cameraPosition.mul(flip)));
      const ti = attribute("tv", "float");
      const now = tvNow(ti);
      const seed = now.info.z;
      const q = uv().mul(2).sub(1).toVar();
      // the one over him, coming on or going off: a dot, a line, the picture opening out of it
      const on = mix(float(1), uHero.x, now.hero);
      const sx = smoothstep(0.0, 0.35, on),
        sy = smoothstep(0.3, 1.0, on);
      const qq = q.div(vec2(max(sx, 0.003), max(sy, 0.003)));
      // the glass bows out: the picture curves under it, its corners rounded and dim
      const bow = float(0.06).mul(uScreen.z);
      const qb = qq.mul(float(1).add(dot(qq, qq).mul(bow))).toVar();
      const rr = 0.14;
      const dbox = length(max(abs(qb).sub(1 - rr), 0)).sub(rr);
      const mask = float(1).sub(smoothstep(-0.03, 0.0, dbox));
      const pv = qb.mul(0.5).add(0.5).toVar();
      // a tracking fault now and then: the lines pulled sideways, a bright band rolling
      const glitch = step(0.9, hash(vec2(floor(now.sec.mul(2.5)), seed.mul(91)), 3.1)).mul(uScreen.w);
      const line = floor(pv.y.mul(120));
      pv.x.addAssign(hash(vec2(line, floor(now.sec.mul(30))), seed.mul(17)).sub(0.5).mul(0.035).mul(glitch));
      pv.x.addAssign(sin(pv.y.mul(9).add(now.sec.mul(3))).mul(0.006).mul(glitch));
      // the clip: its frame's tile in the atlas
      const tile = now.ch.mul(CH.frames).add(now.frame);
      const col = tile.sub(floor(tile.div(ATLAS.cols)).mul(ATLAS.cols)),
        row = floor(tile.div(ATLAS.cols));
      const at = (o: number) =>
        vec2(
          col.add(clamp(pv.x.add(o / ATLAS.w), 0.5 / ATLAS.w, 1 - 0.5 / ATLAS.w)).div(ATLAS.cols),
          float(ATLAS.rows - 1)
            .sub(row)
            .add(clamp(pv.y, 0.5 / ATLAS.h, 1 - 0.5 / ATLAS.h))
            .div(ATLAS.rows),
        );
      const lod = clamp(log2(max(max(fwidth(pv.x).mul(ATLAS.w), fwidth(pv.y).mul(ATLAS.h)), 1e-4)), 0, 3);
      const picture = vec3(texture(atlas, at(0.9)).level(lod).r, texture(atlas, at(0)).level(lod).g, texture(atlas, at(-0.9)).level(lod).b).toVar();
      // (a little blurred, as a tube is, more than the clip is sharp)
      picture.assign(mix(picture, texture(atlas, at(0)).level(lod.add(1)).rgb, 0.35));
      const grey = dot(picture, vec3(0.2126, 0.7152, 0.0722));
      picture.assign(mix(vec3(grey), picture, uScreen.y));
      // snow: grains changing thirty times a second, lines of it brighter and darker
      const tick = floor(now.sec.mul(30));
      const snowG = hash(floor(pv.mul(vec2(170, 130))).add(vec2(tick.mul(7.3), tick.mul(3.1))), 1.7);
      const snowL = hash(vec2(floor(pv.y.mul(60)), tick), 5.3);
      const snow = vec3(pow(snowG, 1.6).mul(mix(0.55, 1.15, snowL)));
      // no signal: bars of noise drawn out across
      const brow = floor(pv.y.mul(48).add(hash(vec2(tick, 2), 1).mul(0.0)));
      const streak = hash(vec2(brow, floor(pv.x.mul(mix(2, 9, hash(vec2(brow, 3), 2))).add(now.sec.mul(6)))), tick.mul(0.013).add(9));
      const bars = vec3(pow(streak, 2.2).mul(hash(vec2(brow, tick), 4).mul(0.6).add(0.5)));
      // a blank glow, a little uneven
      const blank = vec3(mix(0.5, 0.62, pv.y)).mul(float(0.96).add(hash(vec2(tick, seed), 6).mul(0.06)));
      const ch = now.ch;
      const show = picture.toVar();
      If(ch.greaterThan(CH.snow - 0.5), () => {
        show.assign(snow);
      });
      If(ch.greaterThan(CH.bars - 0.5), () => {
        show.assign(bars);
      });
      If(ch.greaterThan(CH.blank - 0.5), () => {
        show.assign(blank);
      });
      If(ch.greaterThan(CH.off - 0.5), () => {
        show.assign(vec3(0));
      });
      show.assign(mix(show, snow, now.burst));
      // the tube: lines (only where there are fewer of them than pixels, or they shimmer), the grille the same, a
      // slow brighter band rolling up, the corners dim
      const fy = fwidth(pv.y).mul(240),
        fx = fwidth(pv.x).mul(420);
      const lines = mix(float(1), sin(pv.y.mul(240 * Math.PI)).mul(0.5).add(0.5).mul(0.55).add(0.6), float(1).sub(smoothstep(0.25, 0.6, fy)).mul(min(uScreen.z, 1)));
      const tri = fract(pv.x.mul(420 / 3));
      const grille = mix(vec3(1), vec3(step(tri, 0.333), step(0.333, tri).mul(step(tri, 0.666)), step(0.666, tri)).mul(1.8).add(0.25), float(1).sub(smoothstep(0.2, 0.5, fx)).mul(min(uScreen.z, 1)).mul(0.7));
      const roll = float(1).add(smoothstep(0.75, 1, sin(pv.y.mul(2.2).sub(now.sec.mul(0.9)).add(seed.mul(30))).mul(0.5).add(0.5)).mul(0.12));
      const vig = float(1).sub(dot(qb, qb).mul(0.18));
      // phosphor: a little cold
      const tint = vec3(0.92, 1.0, 1.08);
      // (coming on: brighter as it is squeezed thin)
      const squeeze = mix(float(1), min(float(1).div(max(sy.mul(sx), 0.06)).pow(0.6), 5), now.hero);
      const glowCol = show
        .mul(lines)
        .mul(grille)
        .mul(roll)
        .mul(vig)
        .mul(tint)
        .mul(mask)
        .mul(uScreen.x)
        .mul(squeeze)
        .mul(mix(float(1), uHero.y, now.hero))
        .mul(mix(float(1), T.select(uHero.x.greaterThan(0.001), float(1), float(0)), now.hero));
      // the glass: dark grey-green, catching the light about and a glint of the brightest way
      const fres = float(0.04).add(pow(float(1).sub(clamp(dot(n, v.negate()), 0, 1)), 5).mul(0.6));
      const glass = vec3(0.025, 0.03, 0.03)
        .mul(L.surfaceLight(p, n))
        .div(Math.PI)
        .add(sheenAt(p, n, v, 60).mul(fres.mul(4)));
      return glass.add(glowCol);
    })();
    m.side = FrontSide;
    return m;
  };
  const screenMat = makeScreenMat(false),
    screenMatM = makeScreenMat(true);

  // the cables: ribbons turned to the eye, never thinner than a pixel; black rubber with a glint along it; the free
  // ends and the long spans sway a little (whole swings a loop)
  // the pulses: crests at whole steps of (distance to the giant / spacing + waves x time), so they run to it, a glow
  // behind each; which ones are lit, by the crest's number and the cluster (so a pulse may stop at a hub)
  const uNerve = uniform(new Vector4()); // brightness, share lit, waves a loop, spacing
  const uNerve2 = uniform(new Vector4()); // tail
  // (each cable keeps its own time, even beside another of the same cluster: its own whole count of crests a loop and
  // its own start, and which of its crests are lit, worked out here once so that the giant's beat can be told from the same table)
  const PR = { roots: 4096, k: 48 }; // (one row a cable)
  const rootTab = new Float32Array(PR.roots * 4),
    litTab = new Float32Array(PR.roots * PR.k);
  const rootBuf = instancedArray(rootTab, "vec4"),
    litBuf = instancedArray(litTab, "float");
  let pulseKey = "";
  function planPulses() {
    const key = [look.waves, look.waveSpread, look.nerveShare, look.seed].join();
    if (key === pulseKey) return;
    pulseKey = key;
    for (let r = 0; r < PR.roots; r++) {
      let h = (Math.imul(r + 1, 0x9e3779b1) ^ Math.imul(Math.round(look.seed) + 7, 0x85ebca6b)) >>> 0;
      const rnd = () => {
        h = (h + 0x6d2b79f5) >>> 0;
        let x = Math.imul(h ^ (h >>> 15), 1 | h);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
      };
      const w = Math.max(1, Math.min(PR.k, Math.round(look.waves * (1 + look.waveSpread * (rnd() * 2 - 1)))));
      rootTab.set([w, rnd(), 0, 0], r * 4);
      for (let k = 0; k < PR.k; k++) litTab[r * PR.k + k] = rnd() < look.nerveShare ? 1 : 0;
    }
    (rootBuf.value as { needsUpdate: boolean }).needsUpdate = true;
    (litBuf.value as { needsUpdate: boolean }).needsUpdate = true;
  }
  const pulseAt = () => {
    const nv = attribute("nv", "vec2");
    const slot = int(clamp(nv.y.add(1.5), 0, PR.roots - 1)).toVar();
    const rp = rootBuf.element(slot).toVar();
    const ph = nv.x.div(uNerve.w).add(uTime.mul(rp.x)).add(rp.y).toVar();
    const x = fract(ph).mul(uNerve.w);
    const lit = (k: N) => litBuf.element(slot.mul(PR.k).add(int(k.sub(floor(k.div(rp.x)).mul(rp.x)))));
    const k = floor(ph);
    const glow = exp(x.div(uNerve2.x).negate()).mul(lit(k)).add(smoothstep(uNerve.w.sub(0.25), uNerve.w, x).mul(lit(k.add(1))));
    return glow.mul(step(0, nv.x));
  };
  const makeCableMat = (mirror: boolean) => {
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const m = new MeshBasicNodeMaterial();
    m.positionNode = Fn(() => {
      const cab = attribute("cab", "vec4"); // side, radius, sway, phase
      const cs = attribute("cs", "vec2"); // along (0..1), free at the end
      const tg = attribute("tan", "vec3");
      const along = cs.x;
      const prof = mix(along.mul(float(1).sub(along)).mul(4), pow(along, 1.5), cs.y);
      const ph = cab.w.mul(Math.PI * 2);
      const sw = vec3(sin(uTime.mul(Math.PI * 2 * 9).add(ph)), 0, cos(uTime.mul(Math.PI * 2 * 6).add(ph.mul(1.7)))).mul(cab.z.mul(prof));
      const p = positionGeometry.add(sw.mul(smoothstep(0.02, 0.3, positionGeometry.y))).toVar();
      const pw = modelWorldMatrix.mul(vec4(p, 1)).xyz;
      const tw = normalize(tg.mul(flip));
      const toE = cameraPosition.sub(pw);
      const side = normalize(cross(tw, toE));
      const wide = max(cab.y.mul(2), length(toE).mul(uPx)).mul(float(1).add(min(pulseAt(), 1).mul(0.8)));
      return p.add(side.mul(flip).mul(cab.x.mul(wide).mul(0.5)));
    })();
    m.colorNode = Fn(() => {
      const cab = attribute("cab", "vec4");
      const tw = normalize(attribute("tan", "vec3"));
      const p = positionWorld.mul(flip);
      const ce = cameraPosition.mul(flip);
      const toE = ce.sub(p);
      const side = normalize(cross(tw, toE));
      const eyeN = normalize(toE.sub(tw.mul(dot(toE, tw))));
      const a = clamp(cab.x, -1, 1);
      const n = side.mul(a).add(eyeN.mul(sqrt(max(float(1).sub(a.mul(a)), 0)))).toVar();
      const v = normalize(p.sub(ce));
      const lit = vec3(0.05).mul(uCase.w).mul(L.surfaceLight(p, n)).div(Math.PI);
      // (wet rubber in a lit haze: it catches the haze, most at its edges)
      const fres = pow(float(1).sub(abs(dot(n, v))), 3);
      const haze = L.glowAt(p).mul(uCable.y).mul(fres.mul(0.8).add(0.2));
      return lit.add(sheenAt(p, n, v, 16).mul(uCable.x)).add(haze).add(L.uWarm.mul(pulseAt().mul(uNerve.x)));
    })();
    m.side = DoubleSide;
    return m;
  };
  const cableMat = makeCableMat(false),
    cableMatM = makeCableMat(true);

  // the floor: as on the door page (dark flags, water in the joints and puddles)
  const solidNode = texture3D(new Data3DTexture(new Uint8Array(1), 1, 1, 1));
  const floorParts = Fn(() => {
    const p = positionWorld;
    const row0 = floor(p.z.div(1.2));
    const row = row0.sub(floor(row0.div(40)).mul(40));
    const shift = fract(sin(row.mul(12.9898)).mul(43758.5));
    const wid = mix(0.6, 0.9, fract(sin(row.mul(78.233)).mul(12543.1)));
    const col = floor(p.x.div(wid).add(shift));
    const fx = fract(p.x.div(wid).add(shift)).mul(wid),
      fz = fract(p.z.div(1.2)).mul(1.2);
    const jd = min(min(fx, wid.sub(fx)), min(fz, float(1.2).sub(fz)));
    const joint = float(1).sub(smoothstep(0.004, 0.018, jd));
    const slab = fract(sin(row.mul(31.7).add(col.mul(57.1))).mul(9871.3));
    const q = vec3(p.x, 0.37, p.z);
    const grain = texture3D(noiseTex, q.div(1.5)).level(0).r;
    const low = texture3D(noiseTex, q.div(12))
      .level(0)
      .r.mul(0.7)
      .add(texture3D(noiseTex, q.div(4)).level(0).a.mul(0.3));
    const puddle = smoothstep(float(0.74).sub(uFloor.z.mul(0.3)), float(0.77).sub(uFloor.z.mul(0.3)), low)
      .max(joint.mul(0.85))
      .mul(min(uFloor.y, 1));
    return vec4(slab, grain, puddle, joint);
  });
  const floorMat = new MeshBasicNodeMaterial();
  floorMat.colorNode = Fn(() => {
    const p = positionWorld;
    const f = floorParts().toVar();
    const alb = vec3(0.9, 0.95, 1.0)
      .mul(uFloor.x)
      .mul(mix(0.7, 1.25, f.x))
      .mul(mix(0.75, 1.15, f.y))
      .toVar();
    alb.mulAssign(mix(1, 0.6, min(uFloor.y, 1)).mul(mix(1, 0.55, f.z)));
    const sw = vec3(p.x, 0, p.z)
      .sub(vec3(...GMIN))
      .div(vec3(...GSIZE));
    const wood = solidNode
      .sample(sw.add(vec3(0, 0.22 / GSIZE[1], 0)))
      .level(0)
      .r.mul(0.6)
      .add(
        solidNode
          .sample(sw.add(vec3(0, 0.5 / GSIZE[1], 0)))
          .level(0)
          .r.mul(0.4),
      );
    const ao = float(1).sub(clamp(wood.mul(1.4), 0, 0.85));
    const pb = vec3(p.x, 0.02, p.z);
    const pool = float(0).toVar();
    L.beamsAt(pb, L.cloud(pb.add(vec3(0, 0.3, 0)), false), (amt: N, dir: N) => {
      pool.addAssign(amt.mul(max(dir.y.negate(), 0)));
    });
    return alb.mul(L.floorLight(p).add(L.uWarm.mul(pool.mul(uShaftF)))).mul(ao).div(Math.PI);
  })();
  floorMat.mrtNode = mrt({
    refl: Fn(() => {
      const p = positionWorld;
      const f = floorParts().toVar();
      const toEye = cameraPosition.sub(p);
      const c = clamp(toEye.y.div(length(toEye)), 0, 1);
      const fres = float(0.02).add(pow(float(1).sub(c), 5).mul(0.98));
      const wetK = min(uFloor.y, 1.5);
      const amount = min(fres.mul(mix(0.5, 1, f.z)).mul(wetK).mul(uFloor2.z), 1);
      const q = vec3(p.x, 0.81, p.z).add(vec3(uTime.mul(4), 0, uTime.mul(-4)));
      const w1 = texture3D(noiseTex, q.div(4)).level(0),
        w2 = texture3D(
          noiseTex,
          vec3(p.x, 0.81, p.z)
            .add(vec3(uTime.mul(-3.6), 0, uTime.mul(-2.4)))
            .div(1.2)
            .add(0.5),
        ).level(0);
      const nudge = vec2(w1.r.sub(0.5).add(w2.g.sub(0.5).mul(0.6)), w1.a.sub(0.5).add(w2.r.sub(0.5).mul(0.6)))
        .mul(uFloor2.x)
        .mul(mix(0.4, 1, f.z))
        .div(length(toEye).add(2));
      const ring = (off: number, salt: number) => {
        const g = vec2(p.x, p.z).add(off).div(0.4);
        const cell = floor(g);
        const cz = cell.y.sub(floor(cell.y.div(120)).mul(120));
        const h = (k: number) =>
          fract(
            sin(
              cell.x
                .mul(127.1 + k)
                .add(cz.mul(311.7 + 3 * k))
                .add(salt),
            ).mul(43758.5453),
          );
        const at = fract(g)
          .sub(0.5)
          .sub(vec2(h(1), h(2)).sub(0.5).mul(0.45));
        const d = length(at).mul(0.4);
        const age = fract(h(3).add(uTime.mul(30)));
        const r = age.mul(0.15);
        const prof = sin(d.sub(r).mul(90))
          .mul(exp(d.sub(r).div(0.018).pow(2).negate()))
          .mul(float(1).sub(age).pow(2))
          .mul(step(h(4), 0.75));
        return at.div(max(length(at), 1e-4)).mul(prof);
      };
      const rings = ring(0, 0.0).add(ring(0.2, 17.3)).mul(uFloor2.y).mul(f.z).mul(0.06).div(length(toEye).mul(0.15).add(0.4));
      return vec4(amount, uFloor.w.mul(float(1).sub(f.z)), nudge.add(rings));
    })(),
  });
  const floorMesh = new Mesh(new PlaneGeometry(240, 240).rotateX(-Math.PI / 2), floorMat);
  floorMesh.frustumCulled = false;

  type Placed = { meshes: Mesh[]; built: TvBuilt };
  let placed: Placed | null = null;
  let solidTex: Data3DTexture | null = null;
  let feedRoots: number[] = [];
  const place = () => {
    placed?.meshes.forEach((m) => (m.parent?.remove(m), m.geometry.dispose()));
    const built = buildTv(look.seed, {
      tvs: 0,
      onShare: look.onShare,
      spread: look.spread,
      high: look.high,
      grounded: look.grounded,
      dyns: look.dyns,
      shaftShare: look.shaftShare,
      clipMean,
      hero: { z: standZ(), clip: look.heroClip },
      noir: { yaw: look.turn, tilt: look.tilt, cone: [look.coneBack * 0.8, look.coneBack * 1.25], coneR: look.coneSoft, leads: 4, swags: 0 },
      vast: {
        clusters: look.clusters,
        per: [Math.min(look.perMin, look.perMax), Math.max(look.perMin, look.perMax)],
        sep: look.sep,
        floorShare: look.floorShare,
        floorLines: look.floorLines,
        giant: { w: look.giantW, y: look.giantY, ahead: look.giantAhead, side: look.giantSide, beam: look.giantBeam, light: look.giantLight, clipA: look.giantClip },
      },
    });
    // what they show
    {
      const tb = tableBuf.value.array as Float32Array;
      tb.fill(CH.off);
      tb.set(built.table);
      tableBuf.value.needsUpdate = true;
      const fb = tvBuf.value.array as Float32Array;
      fb.fill(0);
      fb.set(built.tvFloat);
      tvBuf.value.needsUpdate = true;
    }
    const meshes: Mesh[] = [];
    const caseGeos = built.chunks.map((c) => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(c.pos), 3));
      g.setAttribute("normal", new BufferAttribute(new Float32Array(c.nrm), 3));
      g.setAttribute("col", new BufferAttribute(new Float32Array(c.col), 3));
      g.setAttribute("glow", new BufferAttribute(new Float32Array(c.glow), 2));
      g.computeBoundingSphere();
      return g;
    });
    const sg = new BufferGeometry();
    sg.setAttribute("position", new BufferAttribute(new Float32Array(built.screens.pos), 3));
    sg.setAttribute("normal", new BufferAttribute(new Float32Array(built.screens.nrm), 3));
    sg.setAttribute("uv", new BufferAttribute(new Float32Array(built.screens.uv), 2));
    sg.setAttribute("tv", new BufferAttribute(new Float32Array(built.screens.tv), 1));
    sg.computeBoundingSphere();
    // the cables as ribbons, in chunks along z by where each starts
    const CHK = 6;
    const parts = Array.from({ length: CHK }, () => ({ pos: [] as number[], tan: [] as number[], cab: [] as number[], cs: [] as number[], nv: [] as number[], idx: [] as number[] }));
    for (const [ci, c] of built.cables.entries()) {
      const z0 = ((c.pts[0][2] % PERIOD) + PERIOD) % PERIOD;
      const P = parts[Math.min(CHK - 1, Math.floor((z0 / PERIOD) * CHK))];
      const n = c.pts.length;
      const base = P.pos.length / 3;
      for (let i = 0; i < n; i++) {
        const a = c.pts[Math.max(0, i - 1)],
          b = c.pts[Math.min(n - 1, i + 1)];
        const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const l = Math.hypot(t[0], t[1], t[2]) || 1;
        for (const sd of [-1, 1]) {
          P.pos.push(...c.pts[i]);
          P.tan.push(t[0] / l, t[1] / l, t[2] / l);
          P.cab.push(sd, c.r, c.sway, c.phase);
          P.cs.push(i / (n - 1), c.hang);
          P.nv.push(c.g ? c.g[i] : -1, c.g ? Math.min(ci, PR.roots - 2) : -1);
        }
        if (i < n - 1) {
          const k = base + i * 2;
          P.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
      }
    }
    const cableGeos = parts
      .filter((P) => P.idx.length)
      .map((P) => {
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(new Float32Array(P.pos), 3));
        g.setAttribute("tan", new BufferAttribute(new Float32Array(P.tan), 3));
        g.setAttribute("cab", new BufferAttribute(new Float32Array(P.cab), 4));
        g.setAttribute("cs", new BufferAttribute(new Float32Array(P.cs), 2));
        g.setAttribute("nv", new BufferAttribute(new Float32Array(P.nv), 2));
        g.setIndex(new BufferAttribute(P.pos.length / 3 > 65535 ? new Uint32Array(P.idx) : new Uint16Array(P.idx), 1));
        g.computeBoundingSphere();
        if (g.boundingSphere) g.boundingSphere.radius += 0.5;
        return g;
      });
    const add = (g: BufferGeometry, mat: MeshBasicNodeMaterial, k: number, mirror: boolean) => {
      const m = new Mesh(g, mat);
      m.position.z = k * PERIOD;
      if (mirror) m.scale.y = -1;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      (mirror ? mirrorScene : scene).add(m);
      meshes.push(m);
    };
    for (const k of [-1, 0, 1, 2])
      for (const mirror of [false, true]) {
        for (const g of caseGeos) add(g, mirror ? caseMatM : caseMat, k, mirror);
        add(sg, mirror ? screenMatM : screenMat, k, mirror);
        for (const g of cableGeos) add(g, mirror ? cableMatM : cableMat, k, mirror);
      }
    solidTex?.dispose();
    solidTex = new Data3DTexture(built.solid, SDIMS[0], SDIMS[1], SDIMS[2]);
    solidTex.format = RedFormat;
    solidTex.type = UnsignedByteType;
    solidTex.wrapS = solidTex.wrapT = ClampToEdgeWrapping;
    solidTex.wrapR = RepeatWrapping;
    solidTex.minFilter = solidTex.magFilter = LinearFilter;
    solidTex.unpackAlignment = 1;
    solidTex.needsUpdate = true;
    solidNode.value = solidTex;
    L.setDynIdx(built.dynIdx, DDIMS);
    L.setBeams(built.beams, built.beamList);
    {
      const bt = beamTiBuf.value.array as Float32Array;
      bt.fill(0);
      for (let b = 0; b < built.nBeams; b++) bt[b] = built.beams[b * BEAM.vec4s * 4 + 20];
      beamTiBuf.value.needsUpdate = true;
      uNB.value = built.nBeams;
    }
    feedRoots = built.cables.flatMap((c, ci) => (c.g && Math.min(...c.g) < 0.5 ? [Math.min(ci, PR.roots - 2)] : []));
    placed = { meshes, built };
  };

  const state = { off: {} as Record<string, boolean>, hold: -1, frame: 0, pause: false, ready: false, busy: true, bakeMs: 0, placeMs: 0, counts: {} as Record<string, number> };
  const relight = async () => {
    const t = performance.now();
    const b = placed!.built;
    await L.bake(b.lights, b.nLights, solidTex!, (f) => say(`lighting ${Math.round(f * 100)}%`));
    state.bakeMs = performance.now() - t;
  };

  // ---- the door frames: two posts and a lintel each, across the lane
  {
    const makeFrameMat = (mirror: boolean) => {
      const flip = vec3(1, mirror ? -1 : 1, 1);
      const m = new MeshBasicNodeMaterial();
      m.colorNode = Fn(() => {
        const p = positionWorld.mul(flip);
        const n = normalize(normalWorld).mul(flip);
        const v = normalize(p.sub(cameraPosition.mul(flip)));
        const wearN = texture3D(noiseTex, positionGeometry.mul(vec3(2.6, 0.35, 2.6))).level(0).r;
        const a = vec3(0.2, 0.18, 0.16).mul(mix(0.6, 1.25, wearN)).mul(uCase.x);
        return a.mul(L.surfaceLight(p, n)).div(Math.PI).add(sheenAt(p, n, v, 24).mul(uCase.z).mul(mix(0.3, 1, wearN)));
      })();
      return m;
    };
    const mats = [makeFrameMat(false), makeFrameMat(true)];
    const parts = DOOR.at.flatMap((z) => {
      const yaw = Math.atan2(pathX(z + 0.5) - pathX(z - 0.5), 1);
      const box = (w: number, h: number, x: number, y: number) => {
        const g = new BoxGeometry(w, h, DOOR.deep);
        g.translate(x, y, 0);
        g.rotateY(yaw);
        g.translate(pathX(z), 0, z);
        return g;
      };
      const side = DOOR.w / 2 + DOOR.post / 2;
      return [box(DOOR.post, DOOR.h + DOOR.post, -side, (DOOR.h + DOOR.post) / 2), box(DOOR.post, DOOR.h + DOOR.post, side, (DOOR.h + DOOR.post) / 2), box(DOOR.w + DOOR.post * 2 + 0.12, DOOR.post, 0, DOOR.h + DOOR.post / 2)];
    });
    const frames = mergeGeometries(parts)!;
    for (const k of [-1, 0, 1, 2])
      for (const mirror of [false, true]) {
        const m = new Mesh(frames, mats[mirror ? 1 : 0]);
        m.position.z = k * PERIOD;
        if (mirror) m.scale.y = -1;
        m.frustumCulled = false;
        (mirror ? mirrorScene : scene).add(m);
      }
  }

  // ---- the picture
  scene.add(floorMesh);
  const scenePass = TSL.pass(scene, camera);
  scenePass.setMRT(mrt({ output, refl: vec4(0) }));
  const col = scenePass.getTextureNode("output");
  const reflInfo = scenePass.getTextureNode("refl");
  const viewZ = scenePass.getViewZNode();
  const sceneDepth = scenePass.getTextureNode("depth");
  const uBg = uniform(new Vector3());
  const mirrorPass = TSL.pass(mirrorScene, camera);
  mirrorPass.setResolutionScale(0.5);
  const mCol = mirrorPass.getTextureNode("output");
  const mViewZ = mirrorPass.getViewZNode();
  const reflected = convertToTexture(
    Fn(() => {
      const z = mViewZ.negate().max(FROX.near);
      const f = L.fogAt(screenUV, z, true).toVar();
      const surface = mix(mCol.rgb, uBg, step(FROX.far * 0.98, z));
      return vec4(surface.mul(f.a).add(f.rgb), 1);
    })(),
  );
  const uStreak = uniform(new Vector2(0.25, 2.2));
  const uDbg = uniform(0);
  const blurred = gaussianBlur(reflected, uStreak, 6, { resolutionScale: 0.5 });
  const fogged = Fn(() => {
    const z = viewZ.negate().max(FROX.near);
    const f = L.fogAt(screenUV, z).toVar();
    const isBg = step(FROX.far * 0.98, z);
    const r = reflInfo.sample(screenUV).toVar();
    const at = screenUV.add(r.zw.mul(0.3));
    const mirrored = mix(reflected.sample(at).rgb, blurred.getTextureNode().sample(at).rgb, clamp(r.y, 0, 1));
    const surface = mix(col.rgb, uBg, isBg).add(mirrored.mul(r.x));
    const out = vec4(surface.mul(f.a).add(f.rgb), 1).toVar();
    T.If(uDbg.equal(1), () => {
      out.assign(vec4(r.x, r.y, r.z.mul(20).add(0.5), 1));
    });
    T.If(uDbg.equal(3), () => {
      out.assign(vec4(col.rgb.mul(8), 1));
    });
    return out;
  })();
  const rainPass = TSL.pass(rainScene, camera);
  const rainCol = rainPass.getTextureNode("output");
  const withRain = Fn(() => vec4(fogged.rgb.add(rainCol.rgb), 1))();
  const glowN = bloom(withRain, look.bloom, look.bloomR, look.bloomThr);
  const pipe = new RenderPipeline(renderer);
  const uGrade = uniform(new Vector4(1, 0, 0, 0)); // exposure, time, mono, grain
  const uContrast = uniform(1);
  // the picture as the vast page shows it, less its grain
  const graded = convertToTexture(
    Fn(() => {
      const c = withRain.rgb.add(glowN.rgb).toVar();
      const q = screenUV.sub(0.5);
      c.mulAssign(float(1).sub(dot(q, q).mul(0.8)));
      // toward grey, as the old pictures are
      const g = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c.assign(mix(c, vec3(g).mul(vec3(0.94, 0.98, 1.06)), uGrade.z));
      c.assign(pow(max(c, 0).div(0.18), vec3(uContrast)).mul(0.18));
      return vec4(c.mul(uGrade.x), 1);
    })(),
  );

  // ---- the doors: which world a pixel shows. Its ray from the eye to what it hit: through a door's opening an
  // odd number of times, it is the other one than the eye's
  const uDoor = uniformArray(DOOR.at.map((z) => new Vector4(pathX(z), z, ...(() => {
    const yaw = Math.atan2(pathX(z + 0.5) - pathX(z - 0.5), 1);
    return [Math.sin(yaw), Math.cos(yaw)] as const;
  })())));
  const uWorld = uniform(0); // the eye's: 0 the place, 1 the drawing
  const uAll = uniform(query.has("all") ? 1 : 0); // ?all: the drawing everywhere
  const uRes = uniform(new Vector2(width, height));
  const NEAR = 0.05;
  const depthAt = (at: N) => perspectiveDepthToViewZ(sceneDepth.sample(at).r, float(NEAR), float(FROX.far)).negate();
  const worldOf = Fn(() => {
    const z = viewZ.negate().min(FROX.far);
    const dir = L.uFw.add(L.uRt.mul(screenUV.x.mul(2).sub(1))).add(L.uUp.mul(float(1).sub(screenUV.y.mul(2))));
    const e = L.uEye;
    const ray = dir.mul(z).toVar();
    const flips = float(0).toVar(),
      frame = float(0).toVar();
    for (let d = 0; d < DOOR.at.length; d++) {
      const D = vec4(uDoor.element(d)).toVar();
      const n = vec3(D.z, 0, D.w),
        tg = vec3(D.w, 0, D.z.negate());
      const kb = floor(e.z.sub(D.y).div(PERIOD));
      for (const j of [-1, 0, 1, 2]) {
        const c = vec3(D.x, 0, D.y.add(kb.add(j).mul(PERIOD)));
        const den = dot(ray, n);
        const sgl = dot(c.sub(e), n).div(den.add(step(abs(den), 1e-6)));
        const hit = e.add(ray.mul(sgl));
        const across = dot(hit.sub(c), tg);
        flips.addAssign(step(0, sgl).mul(step(sgl, 1)).mul(step(abs(across), DOOR.w / 2)).mul(step(0, hit.y)).mul(step(hit.y, DOOR.h)));
        // (is this pixel the frame itself? its posts' inner faces lie past the plane and would be seen "through" it)
        const rel = e.add(ray).sub(c);
        const pa = abs(dot(rel, tg)),
          py = e.y.add(ray.y);
        const inBox = step(abs(dot(rel, n)), DOOR.deep / 2 + 0.03)
          .mul(step(pa, DOOR.w / 2 + DOOR.post + 0.1))
          .mul(step(py, DOOR.h + DOOR.post + 0.03));
        frame.assign(max(frame, inBox.mul(max(step(DOOR.w / 2 - 0.03, pa), step(DOOR.h - 0.03, py)))));
      }
    }
    const odd = flips.sub(floor(flips.div(2)).mul(2)).mul(float(1).sub(frame));
    return max(abs(uWorld.sub(odd)), uAll);
  });

  // ---- the drawing: pencil on paper, from the picture and the depth
  const uSk = uniform(new Vector4()); // this drawing's own two numbers, wobble, strokes' size
  const uSk2 = uniform(new Vector4()); // gain, gamma, air, smudge
  const uSk3 = uniform(new Vector4()); // lines
  const uPaper = uniform(new Color()),
    uLead = uniform(new Color());
  const h21 = (q: N) => fract(sin(dot(q, vec2(127.1, 311.7))).mul(43758.5453));
  const vnoise = Fn(([q]: N[]) => {
    const i = floor(q),
      f = fract(q);
    const u = f.mul(f).mul(float(3).sub(f.mul(2)));
    return mix(mix(h21(i), h21(i.add(vec2(1, 0))), u.x), mix(h21(i.add(vec2(0, 1))), h21(i.add(vec2(1, 1))), u.x), u.y);
  });
  // (the uniforms are read into locals first: a part of a uniform taken inside a branch breaks Tint)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pencil = ({ uSk, uSk2, uSk3, uPaper, uLead, uRes }: Record<string, any>) => {
    // (everything is sized for a picture 800 px high)
    const S = uRes.y.div(800);
    const q = screenUV.mul(uRes).div(S).toVar();
    const px = vec2(S).div(uRes);
    const sd = vec2(uSk.x, uSk.y).toVar();
    // the hand: where this drawing reads the scene, a little off (two readings: a firm line and a loose one)
    const offA = vec2(vnoise(q.div(46).add(sd)), vnoise(q.div(46).add(vec2(sd.y, sd.x)).add(7.3))).sub(0.5).mul(uSk.z).mul(2);
    const offB = vec2(vnoise(q.div(24).add(sd.mul(1.7)).add(3.1)), vnoise(q.div(24).sub(sd).add(11.9))).sub(0.5).mul(uSk.z).mul(5);
    const atA = screenUV.add(offA.mul(px)),
      atB = screenUV.add(offB.mul(px));
    // the paper's tooth (the same sheet every time: 0 a hollow, 1 a peak)
    const tooth = vnoise(q.mul(0.85)).mul(0.55).add(vnoise(q.mul(vec2(0.3, 0.11))).mul(0.3)).add(vnoise(q.mul(2.3)).mul(0.15));
    // the tone to lay: 1 paper, 0 as dark as the lead goes; far fog is left lighter
    const lum = (at: N) => dot(graded.sample(at).rgb, vec3(0.2126, 0.7152, 0.0722));
    const toneOf = (l: N) => {
      const x = max(l.mul(uSk2.x), 0);
      return pow(x.div(x.add(1)), uSk2.y);
    };
    const zc = depthAt(atA).toVar();
    const far = smoothstep(6, 60, zc);
    // three kinds of pixel, drawn three ways (as in the pencil pictures the look was taken from): what stands (sets,
    // cables, him) is filled in dark, less so far off, its lit glass left as paper; the floor is mostly left as
    // paper; the fog behind everything is one soft tone
    const info = reflInfo.sample(atA).x;
    const isFloor = step(0.001, info);
    const isBack = step(FROX.far * 0.97, zc);
    const stands = float(1).sub(isFloor).mul(float(1).sub(isBack));
    const l0 = lum(atA).toVar();
    // (a thing's own tone is taken from it before the fog: lit fog in front of him would draw him pale)
    const own = dot(col.sample(atA).rgb, vec3(0.2126, 0.7152, 0.0722));
    const v = toneOf(l0).toVar();
    v.assign(mix(v, float(1), far.mul(uSk2.z).mul(float(1).sub(v))));
    v.assign(mix(v, float(1), isFloor.mul(0.72)));
    const dark = float(1).sub(v).toVar();
    // (the fog: only its darker reaches are shaded, the lit ones are bare paper)
    dark.assign(mix(dark, smoothstep(0.16, 0.62, dark).mul(0.42), isBack));
    // (what stands is black whatever the light on it, greyer with distance; its lit glass is paper)
    const solid = mix(float(0.97), float(0.34), smoothstep(14, 70, zc)).mul(float(1).sub(smoothstep(0.1, 0.4, own)));
    dark.assign(mix(dark, solid, stands));

    // hatching: four directions, each coming in as the tone darkens; a stroke bends, lifts and presses on its own
    const ink = float(0).toVar();
    const layer = (ang: number, gap: number, th: number, k: number) => {
      const dir = vec2(Math.cos(ang), Math.sin(ang)),
        nrm = vec2(-Math.sin(ang), Math.cos(ang));
      const g = uSk.w.mul(gap);
      // (the strokes are not ruled: the sheet is pushed about under them, a little, and each sits off its place)
      // (the big bends stay from one drawing to the next, nearly; the small ones are each drawing's own)
      const push = vnoise(q.div(150).add(sd.mul(0.004)).add(k * 5.1)).sub(0.5).mul(22).add(vnoise(q.div(37).add(sd.mul(0.03)).add(k * 2.7)).sub(0.5).mul(7));
      const u = dot(q, nrm).add(push).div(g);
      const id = floor(u),
        f = fract(u).sub(0.5);
      const r = h21(vec2(id, k * 17.3).add(sd));
      const along = dot(q, dir).div(g.mul(4.5)).add(r.mul(40));
      const lift = vnoise(vec2(along, id.mul(0.37).add(sd.x)));
      const press = vnoise(vec2(along.mul(0.45).add(3), id.mul(1.3).add(sd.y))).mul(0.45).add(0.55);
      const want = smoothstep(th, th + 0.2, dark);
      const wide = mix(0.1, 0.3, want).mul(press);
      const line = smoothstep(wide, wide.mul(0.3), abs(f.add(r.sub(0.5).mul(0.45))));
      const lim = want.mul(0.42).add(0.3);
      const on = float(1).sub(smoothstep(lim.sub(0.16), lim, lift));
      const laid = line.mul(on).mul(press).mul(mix(0.55, 1, want));
      // (light pressure leaves lead only on the tooth's peaks)
      const lead = smoothstep(0.12, 0.6, laid.mul(tooth.mul(1.3).add(0.35)));
      ink.assign(float(1).sub(float(1).sub(ink).mul(float(1).sub(lead.mul(0.85)))));
    };
    // (the first two run nearly the same way, as a hand shades a sky; the others cross them, for what is dark)
    layer(-0.95, 7.0, 0.2, 0);
    layer(-0.8, 5.6, 0.42, 1);
    layer(0.7, 4.6, 0.6, 2);
    layer(-0.1, 4.0, 0.76, 3);
    // under the darkest, tone rubbed in
    // under the darkest, a fill scribbled to and fro: close strokes one way, with slivers of paper left between
    const su = dot(q, vec2(0.74, 0.67)).add(vnoise(q.div(28).add(sd)).sub(0.5).mul(7)).div(2.9);
    const sliver = smoothstep(0.36, 0.5, abs(fract(su).sub(0.5))).mul(vnoise(vec2(floor(su).mul(0.71).add(sd.x), dot(q, vec2(-0.67, 0.74)).div(21))).mul(1.5).sub(0.35).clamp(0, 1));
    const rubbed = smoothstep(0.5, 0.86, dark).mul(uSk2.w).mul(tooth.mul(0.6).add(0.8)).min(1).mul(float(1).sub(sliver.mul(0.8)));

    // outlines: where the depth breaks (1/z is flat across a plane, so its second difference is the break) and
    // where the tone steps; lighter far off
    const edge = (at: N, r: N) => {
      const o = px.mul(r);
      const iz = (uvq: N) => float(1).div(depthAt(uvq));
      const c = iz(at),
        l = iz(at.sub(vec2(o.x, 0))),
        rr = iz(at.add(vec2(o.x, 0))),
        up = iz(at.sub(vec2(0, o.y))),
        dn = iz(at.add(vec2(0, o.y)));
      const brk = abs(l.add(rr).sub(c.mul(2))).add(abs(up.add(dn).sub(c.mul(2)))).div(c);
      const tx = toneOf(lum(at.add(vec2(o.x, 0)))).sub(toneOf(lum(at.sub(vec2(o.x, 0))))),
        ty = toneOf(lum(at.add(vec2(0, o.y)))).sub(toneOf(lum(at.sub(vec2(0, o.y)))));
      return max(smoothstep(0.03, 0.09, brk), smoothstep(0.1, 0.3, length(vec2(tx, ty))).mul(0.6));
    };
    const fade = mix(float(1), float(0.16), smoothstep(10, 42, zc));
    const bold = mix(float(2.3), float(1.2), smoothstep(4, 22, zc)); // near things get a heavier line
    const pressL = vnoise(q.div(15).add(sd)).mul(0.5).add(0.5);
    const firm = edge(atA, bold).mul(pressL.mul(0.3).add(0.7));
    const loose = edge(atB, float(1.4)).mul(float(1).sub(pressL).mul(0.6).add(0.25));
    const drawn = smoothstep(0.08, 0.5, max(firm, loose).mul(fade).mul(uSk3.x).mul(tooth.mul(0.6).add(0.6)));

    const all = float(1).sub(float(1).sub(ink).mul(float(1).sub(rubbed)).mul(float(1).sub(drawn.mul(0.95))));
    // (the page's tone curve comes after: the paper is written brighter than it is to come out as itself)
    const sheet = uPaper.mul(vnoise(q.div(90)).mul(0.035).add(0.975)).mul(tooth.mul(0.04).add(0.97)).mul(1.9);
    return mix(sheet, uLead, all.mul(0.99));
  };

  pipe.outputNode = Fn(() => {
    const c = graded.sample(screenUV).rgb.toVar();
    // a film's grain over it, changing every frame of the loop
    const px = floor(screenUV.mul(vec2(1600, 1000)));
    const gr = fract(sin(dot(px, vec2(12.9898, 78.233)).add(floor(uGrade.y.mul(2160)).mul(0.731))).mul(43758.5453)).sub(0.5);
    c.mulAssign(float(1).add(gr.mul(uGrade.w).mul(2)));
    const w = worldOf().toVar();
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const U = { uSk: vec4(uSk).toVar(), uSk2: vec4(uSk2).toVar(), uSk3: vec4(uSk3).toVar(), uPaper: vec3(uPaper).toVar(), uLead: vec3(uLead).toVar(), uRes: vec2(uRes).toVar() };
    If(w.greaterThan(0.5), () => {
      c.assign(pencil(U));
    });
    return vec4(c, 1);
  })();

  // ---- the panel
  let again = 0;
  const rebuild = (what: "all" | "light") => {
    state.busy = true;
    clearTimeout(again);
    again = window.setTimeout(async () => {
      if (what === "all") place();
      await relight();
      state.counts = placed!.built.counts;
      state.busy = false;
    }, 200);
  };
  const gui = new GUI({ title: "portal: sketch" });
  gui.close();
  for (const k of Object.keys(look) as LookKey[]) {
    const changed = () => (refresh(), STRUCTURE.includes(k) ? rebuild("all") : RELIGHT.includes(k) ? rebuild("light") : 0);
    if (typeof look[k] === "string") gui.addColor(look, k).onChange(changed);
    else if (ranges[k]) gui.add(look as unknown as Record<string, number>, k, ...(ranges[k] as [number, number, number])).onChange(changed);
  }
  {
    const f = gui.addFolder("the drawing");
    for (const k of Object.keys(sk) as (keyof typeof sk)[]) {
      if (typeof sk[k] === "string") f.addColor(sk, k);
      else f.add(sk as unknown as Record<string, number>, k, ...(skRanges[k] as [number, number, number]));
    }
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();

  // ---- grey | colour: the picture as it is graded (drained toward grey, the screens keeping a third of their
  // colour), or all of its colour: the warm light, the cold fog, the other days on the screens. ?colour starts so (a
  // film too: the switch itself is left out of ?clean pictures); c switches
  const grey = { mono: look.mono, screenSat: look.screenSat };
  const pill = document.createElement("div");
  pill.style.cssText =
    "position:fixed;top:14px;left:50%;transform:translateX(-50%);display:flex;gap:2px;padding:3px;border-radius:999px;background:rgba(10,14,22,0.55);backdrop-filter:blur(6px);font:12px/1 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;letter-spacing:0.06em;z-index:10;user-select:none";
  const opt = (label: string, on: boolean) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "border:0;border-radius:999px;padding:6px 12px;cursor:pointer;font:inherit;letter-spacing:inherit;background:transparent;color:#8fa3c4";
    b.onclick = () => setColour(on);
    pill.append(b);
    return b;
  };
  const bGrey = opt("grey", false),
    bColour = opt("colour", true);
  const setColour = (on: boolean) => {
    look.mono = on ? 0 : grey.mono;
    look.screenSat = on ? 1 : grey.screenSat;
    for (const [b, sel] of [
      [bGrey, !on],
      [bColour, on],
    ] as const) {
      b.style.background = sel ? "rgba(196,216,255,0.16)" : "transparent";
      b.style.color = sel ? "#dbe7ff" : "#8fa3c4";
    }
    refresh();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };
  setColour(query.has("colour") || query.has("color"));
  if (!query.has("clean")) document.body.append(pill);
  window.addEventListener("keydown", (e) => {
    if (e.key === "c" && !(e.target instanceof HTMLInputElement)) setColour(look.mono !== 0);
  });

  refresh();
  say("placing");
  const tp = performance.now();
  place();
  state.placeMs = performance.now() - tp;
  await relight();
  state.counts = placed!.built.counts;
  state.busy = false;
  state.ready = true;
  note?.remove();
  console.log(`portal vast: ${JSON.stringify(state.counts)}, place ${state.placeMs.toFixed(0)} ms, bake ${state.bakeMs.toFixed(0)} ms`);

  // ---- the giant: on all the time, but where it changes channel (as the loop comes round, and as he looks up at
  // it) the picture folds to a line and a dot and opens again on the next
  const sm = (a: number, b: number, x: number) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  const heroOn = (t: number) => {
    const tw = ((t % 1) + 1) % 1;
    let on = 1;
    for (const b of [0, 4 / CH.segs, 1]) {
      const d = tw - b;
      on = Math.min(on, d < 0 ? 1 - sm(-0.007, -0.0015, d) : sm(0.003, 0.016, d));
    }
    return on;
  };
  // ---- the sets whose light follows their picture: how bright each is now, as the screen will show it
  const fract1 = (x: number) => x - Math.floor(x);
  const dynAt = (t: number) => {
    const b = placed!.built;
    const hon = heroOn(t);
    // (as the pulses come in: a lit crest of a cable that ends at it, by the same table as the cables')
    let got = 0;
    for (const r of feedRoots) {
      const s = r + 1,
        w = rootTab[s * 4],
        ph = w * t + rootTab[s * 4 + 1];
      const k = Math.floor(ph);
      if (litTab[s * PR.k + (((k % w) + w) % w)]) got = Math.max(got, Math.exp(-((ph - k) * look.spacing) / look.tail));
    }
    const beat = 1 + look.beat * got;
    uHero.value.set(hon, look.giantGain * beat, 0, 0);
    for (const d of b.dyns) {
      const tv = b.tvs[d.tv];
      const { ch, frame, into } = tvContent(b.table, tv.offset, d.tv, t);
      const burstLen = fract1(Math.fround(tv.seed) * 13.7) * 0.25 + 0.12;
      const burst = d.tv > 0 && ch !== CH.off && into < burstLen;
      let lum = burst ? 0.45 : lumTab[ch * CH.frames + frame];
      if (d.tv === 0) lum *= hon * beat;
      L.uDynC.array[d.id].set(d.centre[0], d.centre[1], d.centre[2], 0);
      L.uDynO.array[d.id].set(lum, 0, 0, 0);
    }
  };

  // ---- him
  say("waking him");
  // (him: the hooded figure, made with Meshy and rigged there; ?him=scan for the scan the other pages walk)
  const himUrl = new URLSearchParams(location.search).get("him") === "scan" ? "./models/akella3.glb" : "./models/hoodie.glb";
  // his walk: HandsInPockets from 100STYLE (Ian Mason, CC BY 4.0), a cycle cut by tools/cycle.py, its steps
  // lengthened and its passing foot's arc to the side taken in (look.stride, look.footSide). ?walk= another of
  // public/motion/*.bvh, or `mixamo` for the Mixamo walk the other pages use; the cloth is baked to the default walk,
  // loop and dials, so it is left off under another walk
  const walkName = query.get("walk") ?? "HandsInPockets";
  const calm = Object.fromEntries(["spine2", "leftshoulder", "rightshoulder", "neck", "head"].map((k) => [k, look.posture]));
  const walker = await loadWalker(128, himUrl, walkName === "mixamo" ? undefined : `./motion/${walkName}.bvh`, walkName === "mixamo" ? {} : calm);
  const uHim = uniform(0.5);
  const himMats = new Map<string, MeshBasicNodeMaterial>();
  const himMat = (src: { map?: Texture | null; color?: Color }, mirror: boolean) => {
    const key = `${src.map?.uuid ?? "none"}${mirror}`;
    if (himMats.has(key)) return himMats.get(key)!;
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = Fn(() => {
      const p = positionWorld.mul(flip);
      const n = normalize(normalWorld).mul(flip);
      const tex = src.map ? texture(src.map, uv()).rgb : vec3(src.color?.r ?? 0.5, src.color?.g ?? 0.5, src.color?.b ?? 0.5);
      const grey = dot(tex, vec3(0.3, 0.5, 0.2));
      const alb = mix(vec3(grey), tex, 0.6).mul(uHim);
      const lit = float(0).toVar();
      L.beamsAt(p, L.cloud(p, false), (amt: N, dir: N) => {
        lit.addAssign(amt.mul(max(dot(n, dir).negate(), 0)));
      });
      return alb.mul(L.surfaceLight(p, n).add(L.uWarm.mul(lit.mul(uShaftF)))).div(Math.PI);
    })();
    himMats.set(key, m);
    return m;
  };
  walker.root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) m.material = himMat(m.material as unknown as { map?: Texture; color?: Color }, false);
  });
  walker.root.traverse((o) => (o as SkinnedMesh).isSkinnedMesh && (o as SkinnedMesh).skeleton.pose());
  const himBones: Object3D[] = [];
  walker.model.traverse((o) => (o as Bone).isBone && himBones.push(o));
  const restQ = himBones.map((b) => b.quaternion.clone());
  {
    const ft = walker.feet;
    let best = 0,
      bd = 1e9;
    for (let i = 0; i < walker.N; i++) {
      const d = Math.abs(ft[0].z[i] - ft[1].z[i]);
      if (d < bd) ((bd = d), (best = i));
    }
    walker.pose(best / walker.N, 0);
    himBones.forEach((b, i) => {
      if (/shoulder|arm|hand/i.test(b.name)) restQ[i] = b.quaternion.clone();
    });
  }
  // his hoodie, as simulated cloth (hoodie.ts); his own mesh keeps only what the cloth doesn't cover
  const hoodData = himUrl.includes("hoodie") && !query.has("nocloth") && !query.has("walk") ? await loadHoodie("./models/hoodie-cloth.bin").catch(() => null) : null;
  const uCloth = uniform(new Vector4(0.075, 0.08, 0.085, 0.35)); // colour (look.cloth), how much the inside keeps
  const uCoat = uniform(new Vector4(1, 1, 30, 0)); // wet sheen, glint, glint sharpness
  const hood = hoodData
    ? makeHoodie(hoodData, (p: N, n: N, inside: N) => {
        // a rain-wet coat: dark rubberised cloth, the beams caught as glints on the folds that face them, and the lit
        // haze mirrored at grazing angles, so the folds show even against the light
        const v = normalize(cameraPosition.sub(p));
        const r = reflect(v.negate(), n);
        const out = float(1).sub(inside);
        const lit = float(0).toVar(),
          glint = float(0).toVar();
        L.beamsAt(p, L.cloud(p, false), (amt: N, dir: N) => {
          lit.addAssign(amt.mul(max(dot(n, dir).negate(), 0)));
          glint.addAssign(amt.mul(pow(max(dot(r, dir.negate()), 0), uCoat.z)));
        });
        const nv = abs(dot(n, v));
        const fres = pow(float(1).sub(nv), 5).mul(0.95).add(0.05);
        const alb = uCloth.xyz.mul(uHim.mul(2)).mul(mix(float(1), uCloth.w, inside));
        const diffuse = alb.mul(L.surfaceLight(p, n).add(L.uWarm.mul(lit.mul(uShaftF)))).div(Math.PI);
        const spec = L.uWarm.mul(glint.mul(uShaftF).mul(fres).mul(uCoat.y).mul(uCoat.z.add(2).div(2 * Math.PI)));
        const sheen = L.glowAt(p).mul(L.uGlow.x).mul(fres).mul(uCoat.x);
        return diffuse.add(spec.add(sheen).mul(out));
      })
    : null;
  if (hood && hoodData) {
    walker.root.traverse((o) => {
      const m = o as SkinnedMesh;
      if (!m.isSkinnedMesh || !m.geometry.index) return;
      const idx = m.geometry.index.array;
      const keep = new Uint32Array(hoodData.bodyKeep.length * 3);
      hoodData.bodyKeep.forEach((t, i) => keep.set([idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]], 3 * i));
      m.geometry.setIndex(new BufferAttribute(keep, 1));
    });
    scene.add(hood.mesh);
  }
  scene.add(walker.root);
  const mirrorHim = new Group();
  mirrorHim.scale.y = -1;
  const himM = cloneRig(walker.root);
  himM.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) {
      const src = walker.root.getObjectByName(m.name) as Mesh | undefined;
      m.material = himMat(((src?.material ?? m.material) as unknown as { map?: Texture; color?: Color }) ?? {}, true);
    }
  });
  mirrorHim.add(himM);
  mirrorScene.add(mirrorHim);
  if (hood) {
    const mh = new Group();
    mh.scale.y = -1;
    mh.add(hood.mirrorMesh);
    mirrorScene.add(mh);
  }
  const himAll: Object3D[] = [],
    himAllM: Object3D[] = [];
  walker.root.traverse((o) => himAll.push(o));
  himM.traverse((o) => himAllM.push(o));
  // (whole cycles a period, so his steps come round with the place; the stride as `stride` lengthens it)
  const cycles = () => Math.round(PERIOD / (walker.stride * look.stride));
  // stride warping: each ankle's way forward and back under him stretched about its middle by k, the leg reaching it
  // by IK, the foot keeping its turn. The planted foot then goes back k times as fast, so k times as far a cycle.
  // And its way out to the side, from the line it stands on, kept only `side` of: some walkers swing the passing foot
  // round in an arc, which reads as a gait of its own
  const midZ = walker.feet.map((f) => f.z.reduce((a, b) => a + b, 0) / f.z.length);
  const _inv = new Matrix4(),
    _fw = new Vector3();
  const strideAt = (k: number, side: number) => {
    if (Math.abs(k - 1) < 1e-3 && Math.abs(side - 1) < 1e-3) return;
    const M = walker.root.matrixWorld;
    _inv.copy(M).invert();
    _fw.set(0, 0, 1).transformDirection(M);
    walker.feet.forEach((f, j) => {
      f.ankle.getWorldPosition(_T).applyMatrix4(_inv);
      _T.z = midZ[j] + (_T.z - midZ[j]) * k;
      _T.x = f.side + (_T.x - f.side) * side;
      walker.ik(f, _T.applyMatrix4(M), _fw, true);
    });
  };
  const _f = new Vector3(),
    _d = new Vector3(),
    _h = new Vector3(),
    _q = new Quaternion();
  const heroTv = () => new Vector3(...placed!.built.tvs[0].c);
  // his hands in his coat's pockets: each arm bent by IK so the wrist rests at the pocket (where the root frame puts
  // it, swaying a little with the step), the elbow back and out; the hand itself goes in out of sight. The head hangs
  // a little. (The hooded figure only; the scan keeps the clip's arms.)
  const pockets = himUrl.includes("hoodie") && !query.has("swing");
  const _m4 = new Matrix4();
  const _S = new Vector3(),
    _E = new Vector3(),
    _W = new Vector3(),
    _T = new Vector3(),
    _P = new Vector3(),
    _u = new Vector3(),
    _v = new Vector3(),
    _qa = new Quaternion();
  const aim = (b: Object3D, from: Vector3, to: Vector3, want: Vector3) => {
    _u.copy(to).sub(from).normalize();
    _v.copy(want).sub(from).normalize();
    turnWorld(b, _qa.setFromUnitVectors(_u, _v));
  };
  const pocketsAt = (t: number, still: number, up: number) => {
    const phase = ((walked(t) / PERIOD) * cycles()) % 1;
    const M = walker.root.matrixWorld;
    // the collars let down (each about his forward axis, outward end down), before the arms are set from them
    if (walkName !== "mixamo") {
      const fw = new Vector3(0, 0, 1).transformDirection(M);
      for (const [side, s] of [["left", -1], ["right", 1]] as const) {
        const c = walker.bones.get(`${side}shoulder`);
        if (c) turnWorld(c, _qa.setFromAxisAngle(fw, s * look.droop * (Math.PI / 180)));
      }
    }
    for (const side of ["left", "right"]) {
      const arm = walker.bones.get(`${side}arm`),
        fore = walker.bones.get(`${side}forearm`),
        hand = walker.bones.get(`${side}hand`);
      if (!arm || !fore || !hand) continue;
      arm.getWorldPosition(_S);
      const sx = Math.sign(_P.copy(_S).applyMatrix4(_m4.copy(M).invert()).x) || 1;
      // (the swing that is left: the arm opposite the leg, a couple of centimetres, none when he stands)
      const sw = Math.sin(2 * Math.PI * (phase + (sx > 0 ? 0 : 0.5))) * 0.02 * (1 - still);
      _T.set(sx * look.pocketX, look.pocketY, look.pocketZ + sw).applyMatrix4(M);
      fore.getWorldPosition(_E);
      hand.getWorldPosition(_W);
      const a = _S.distanceTo(_E),
        b = _E.distanceTo(_W);
      const toT = _P.copy(_T).sub(_S);
      const d = Math.min(Math.max(toT.length(), Math.abs(a - b) + 1e-3), a + b - 1e-3);
      const u = toT.normalize().clone();
      // elbow back and out
      const pole = new Vector3(sx * 0.5, 0, -1).transformDirection(M);
      pole.addScaledVector(u, -pole.dot(u)).normalize();
      const x = (a * a - b * b + d * d) / (2 * d);
      const elbow = _S.clone().addScaledVector(u, x).addScaledVector(pole, Math.sqrt(Math.max(a * a - x * x, 0)));
      aim(arm, _S, _E, elbow);
      fore.getWorldPosition(_E);
      hand.getWorldPosition(_W);
      aim(fore, _E, _W, _T.copy(_S).addScaledVector(u, d));
      // the hand on down into the pocket, along the forearm and a little in
      hand.getWorldPosition(_W);
      const hd = _W.clone().sub(_E).normalize();
      const down = new Vector3(0, -1, 0).addScaledVector(new Vector3(-sx, 0, 0).transformDirection(M), 0.25).normalize();
      const tip = hand.children.find((c) => (c as Bone).isBone);
      if (tip) {
        tip.getWorldPosition(_P);
        aim(hand, _W, _P, _W.clone().add(hd.add(down).normalize()));
      }
    }
    // a softer swing: the knee's bend over `kneeFrom` degrees kept only in part (the planted leg bends less than
    // that, so it stays where the clip put it)
    for (const side of ["left", "right"]) {
      const up = walker.bones.get(`${side}upleg`),
        leg = walker.bones.get(`${side}leg`),
        foot = walker.bones.get(`${side}foot`);
      if (!up || !leg || !foot) continue;
      up.getWorldPosition(_S);
      leg.getWorldPosition(_E);
      foot.getWorldPosition(_W);
      const a = _u.copy(_E).sub(_S).normalize(),
        b = _v.copy(_W).sub(_E).normalize();
      const bend = Math.acos(Math.min(1, Math.max(-1, a.dot(b)))) * (180 / Math.PI);
      if (bend <= look.kneeFrom) continue;
      const less = (bend - look.kneeFrom) * (1 - look.kneeKeep) * (Math.PI / 180);
      const axis = new Vector3().crossVectors(b, a).normalize();
      turnWorld(leg, _qa.setFromAxisAngle(axis, less));
    }
    // head a little down
    const neck = walker.bones.get("neck");
    if (neck) {
      const right = new Vector3(1, 0, 0).transformDirection(M);
      turnWorld(neck, _qa.setFromAxisAngle(right, look.headDown * (1 - up) * (Math.PI / 180)));
    }
  };
  const himAt = (t: number) => {
    const fg = figure(t);
    const x = pathX(fg.z);
    const yaw = Math.atan2(pathX(fg.z + 0.5) - pathX(fg.z - 0.5), 1);
    walker.root.position.set(x, 0, fg.z);
    walker.root.rotation.set(0, yaw, 0);
    walker.root.updateMatrixWorld(true);
    walker.pose(((walked(t) / PERIOD) * cycles()) % 1, (1 - fg.still) * (pockets ? look.bob : 1));
    walker.root.updateMatrixWorld(true);
    strideAt(1 + (look.stride - 1) * (1 - fg.still), 1 + (look.footSide - 1) * (1 - fg.still));
    if (fg.still > 0)
      himBones.forEach((b, i) => {
        b.quaternion.slerp(restQ[i], fg.still);
      });
    walker.root.updateMatrixWorld(true);
    if (fg.up > 0) {
      const head = walker.bones.get("head");
      if (head) {
        _f.set(Math.sin(yaw), 0, Math.cos(yaw));
        head.getWorldPosition(_h);
        _d.copy(heroTv()).sub(_h).normalize();
        const full = new Quaternion().setFromUnitVectors(_f, _d);
        for (const [name, share] of [
          ["spine2", 0.15],
          ["neck", 0.3],
          ["head", 0.45],
        ] as const) {
          const b = walker.bones.get(name);
          if (b) turnWorld(b, _q.identity().slerp(full, share * fg.up));
        }
      }
    }
    if (pockets) pocketsAt(t, fg.still, fg.up);
    for (let i = 0; i < himAll.length; i++) {
      himAllM[i].position.copy(himAll[i].position);
      himAllM[i].quaternion.copy(himAll[i].quaternion);
      himAllM[i].scale.copy(himAll[i].scale);
    }
    mirrorHim.updateMatrixWorld(true);
  };

  // ---- the rain: fine drops as streaks a pixel wide, in a 40 m box fixed to the world round the eye (so it repeats
  // with the walk), each falling 16 m `falls` times a loop. Seen only in the light: each drop's light is found once,
  // at its middle, in the vertex stage, and a drop that has none (out of every cone) is folded away to nothing, so
  // the dark ones cost no pixels; none nearer the eye than `rainFrom` (they only streak the picture there)
  const MAX_DROPS = 400000;
  const BOX = 40;
  const rainGeo = new BufferGeometry();
  {
    const end = new Float32Array(MAX_DROPS * 2),
      seedA = new Float32Array(MAX_DROPS * 8),
      pos = new Float32Array(MAX_DROPS * 6);
    let r = 12345;
    const rr = () => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0), r / 4294967296);
    for (let i = 0; i < MAX_DROPS; i++) {
      const sd = [rr(), rr(), rr(), rr()];
      end[i * 2 + 1] = 1;
      seedA.set(sd, i * 8);
      seedA.set(sd, i * 8 + 4);
    }
    rainGeo.setAttribute("position", new BufferAttribute(pos, 3));
    rainGeo.setAttribute("end", new BufferAttribute(end, 1));
    rainGeo.setAttribute("seed", new BufferAttribute(seedA, 4));
  }
  const uRain = uniform(new Vector4()); // brightness, in the cones, falls a loop, streak
  const uRainK = uniform(new Vector4()); // out of the cones, from, to, how forward the drops scatter
  const uPxR = uniform(0.001); // a pixel, across, at a metre
  const uRainG2 = uniform(new Vector4()); // how much the giant's cone lights the drops
  const uEyeR = uniform(new Vector3());
  const AXIS = new Vector3(0.06, 1, 0).normalize();
  const hgN = (c: N, g: N) => float(1).sub(g.mul(g)).div(4 * Math.PI).div(pow(float(1).add(g.mul(g)).sub(c.mul(g).mul(2)), 1.5));
  const vLit = varyingProperty("vec3", "vRainLit");
  const rainMat = new LineBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending });
  rainMat.positionNode = Fn(() => {
    const sd = attribute("seed", "vec4");
    const e = attribute("end", "float");
    const x0 = uEyeR.x.add(
      fract(sd.x.sub(uEyeR.x.div(BOX)).add(0.5))
        .sub(0.5)
        .mul(BOX),
    );
    const z0 = uEyeR.z.add(
      fract(sd.z.sub(uEyeR.z.div(BOX)).add(0.5))
        .sub(0.5)
        .mul(BOX),
    );
    const y = float(16).mul(float(1).sub(fract(sd.y.add(uTime.mul(uRain.z)))));
    const c = vec3(x0.add(y.mul(0.06)), y, z0).toVar();
    const toP = c.sub(cameraPosition);
    const dist = length(toP).toVar();
    const vd = toP.div(dist).toVar();
    // its light: the cones', most when they shine toward the eye through it; a little of the broad glow
    const shaft = float(0).toVar();
    // (the giant's cone, beam 0, is wide: lit by it as much as by the others the drops fill the picture)
    L.beamsAt(c, L.cloud(c, false), (amt: N, dir: N, id: N) => {
      shaft.addAssign(amt.mul(hgN(dot(dir, vd), uRainK.w)).mul(T.select(id.lessThan(1.5), uRainG2.x, float(1))));
    });
    const q = c.sub(vec3(...GMIN)).div(vec3(...GSIZE));
    const la = texture3D(L.A, q).level(0).toVar();
    const wv = normalize(vec3(la.y, la.z, la.w).add(1e-6));
    const lit = L.uWarm.mul(la.x.mul(hgN(dot(wv, vd), float(0.7))).mul(uRainK.x).add(shaft.mul(uRain.y)));
    // from a few metres out, to the edge of the box; a drop is far thinner than a pixel: its share of one
    const dxz = length(vec2(toP.x, toP.z));
    const fade = smoothstep(uRainK.y, uRainK.z, dist).mul(float(1).sub(smoothstep(BOX * 0.36, BOX * 0.48, dxz)));
    const cover = min(float(0.0025).div(dist.mul(uPxR)), 1);
    const got = lit.mul(uRain.x).mul(fade).mul(cover).mul(2.6).toVar();
    vLit.assign(got);
    const ax = vec3(AXIS.x, AXIS.y, AXIS.z);
    const p = c.add(ax.mul(e.sub(0.5).mul(mix(0.7, 1.3, sd.w)).mul(uRain.w)));
    return T.select(dot(got, vec3(1)).greaterThan(2e-4), p, vec3(0, -1000, 0));
  })();
  rainMat.colorNode = Fn(() => {
    const e = attribute("end", "float");
    const z = positionView.z.negate();
    const sz = perspectiveDepthToViewZ(sceneDepth.sample(screenUV).r, cameraNear, cameraFar).negate();
    If(z.greaterThan(sz), () => {
      Discard();
    });
    const tr = L.fogAt(screenUV, z).a;
    return vec4(vLit.mul(tr).mul(sin(e.mul(Math.PI))), 1);
  })();
  const rain = new LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  rainScene.add(rain);

  // ---- the walk
  const TAU = Math.PI * 2;
  const eye = new Vector3(),
    to = new Vector3();
  const frame = (t: number) => {
    const z = t * PERIOD;
    eye.set(pathX(z) + 0.012 * Math.sin(TAU * 20 * t), EYE_H + 0.02 * Math.sin(TAU * 40 * t), z);
    const ahead = z + 6;
    const lookUp = look.pitch + 0.06 * Math.sin(TAU * t + 0.4) + 0.04 * Math.sin(2 * TAU * t + 2.0);
    to.set(pathX(ahead) + 0.9 * Math.sin(TAU * t + 0.9) + 0.4 * Math.sin(3 * TAU * t), EYE_H + 6 * Math.tan(lookUp), ahead);
    camera.position.copy(eye);
    camera.lookAt(to);
    camera.fov = look.fov;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    const tanY = Math.tan((look.fov * Math.PI) / 360),
      tanX = tanY * camera.aspect;
    L.uEye.value.copy(eye);
    L.uRt.value.set(e[0] * tanX, e[1] * tanX, e[2] * tanX);
    L.uUp.value.set(e[4] * tanY, e[5] * tanY, e[6] * tanY);
    L.uFw.value.set(-e[8], -e[9], -e[10]);
    L.uWind.value.set(4 * t, -4 * t, 4 * t);
    L.uLook.value.set(look.albedo, look.warmDeep, look.jitter, look.selfShade);
    L.uShaftE.value.set(look.shaftNear, Math.max(look.shaftFar, look.shaftNear + 0.1), 0, 0);
    L.uShaft.value.set(look.shafts * look.screenLight * 2, look.shaftReach, look.shaftFog, look.haze);
    L.uShade.value.set(0.2 * look.shadeUp, look.shadeUp, 0.3 * look.shadeUp, look.shadeK);
    uBg.value.copy(lin(look.cold, 0.04));
    uGrade.value.set(look.exposure, t, look.mono, look.grain);
    uContrast.value = look.contrast;
    glowN.strength.value = look.bloom;
    glowN.radius.value = look.bloomR;
    glowN.threshold.value = look.bloomThr;
    uTime.value = t;
    {
      // a new drawing every hold; the loop holds a whole number of them
      const holds = Math.max(1, Math.round(LOOP * sk.holds));
      const hold = Math.floor((((t % 1) + 1) % 1) * holds + 1e-6);
      const rnd = (k: number) => {
        const x = Math.sin(hold * 12.9898 + k * 78.233) * 43758.5453;
        return x - Math.floor(x);
      };
      uSk.value.set(rnd(1) * 97, rnd(2) * 89, sk.wobble, sk.hatch);
      uSk2.value.set(sk.gain, sk.gamma, sk.air, sk.smudge);
      uSk3.value.set(sk.lines, 0, 0, 0);
      uPaper.value.set(sk.paper).convertSRGBToLinear();
      uLead.value.set(sk.lead).convertSRGBToLinear();
      uRes.value.set(width * pixelRatio, height * pixelRatio);
      // which world the eye is in: past the first door of the pair it is nearest, and not yet past the second
      const zr = ((eye.z % PERIOD) + PERIOD) % PERIOD;
      const sideOf = (d: number) => {
        const zd = DOOR.at[d];
        const dz = zr - zd - PERIOD * Math.round((zr - zd) / PERIOD);
        const yaw = Math.atan2(pathX(zd + 0.5) - pathX(zd - 0.5), 1);
        return { dz, past: (eye.x - pathX(zd)) * Math.sin(yaw) + dz * Math.cos(yaw) > 0 };
      };
      const A = sideOf(0),
        B = sideOf(1);
      uWorld.value = Math.abs(A.dz) < Math.abs(B.dz) ? (A.past ? 1 : 0) : B.past ? 0 : 1;
    }
    uDbg.value = look.debug;
    uPx.value = ((2 * tanY) / (height * pixelRatio)) * look.cablePx;
    uStreak.value.set(0.25 * look.streak * 0.3, look.streak);
    floorMesh.position.set(eye.x, 0, eye.z);
    floorMesh.updateMatrixWorld();
    dynAt(t);
    himAt(t);
    if (hood) hood.mesh.visible = !state.off.clothDraw && !state.off.him;
    if (hood) hood.mirrorMesh.visible = !state.off.clothMirror && !state.off.him;
    if (hood && !state.off.clothSim) {
      walker.root.updateMatrixWorld();
      hood.update(t, walker.root.matrixWorld);
    }
    uHim.value = look.him;
    uCloth.value.set(look.cloth * 0.94, look.cloth, look.cloth * 1.06, 0.35);
    uCoat.value.set(look.coatWet, look.coatGlint, look.coatSharp, 0);
    uEyeR.value.copy(eye);
    uRain.value.set(look.drizzle, look.drizzleShaft, Math.round((look.falls * LOOP) / 36), look.rainLen);
    uRainK.value.set(look.rainNear, look.rainFrom, Math.max(look.rainTo, look.rainFrom + 0.1), look.rainG);
    uPxR.value = (2 * tanY) / (height * pixelRatio);
    uRainG2.value.set(look.rainGiant, 0, 0, 0);
    uShaftF.value = look.shaftFloor;
    rainGeo.setDrawRange(0, Math.min(MAX_DROPS, Math.round(look.drops)) * 2);
    rain.visible = !state.off.rain;
    for (const m of placed!.meshes) {
      const mat = m.material;
      m.visible = !((state.off.cases && (mat === caseMat || mat === caseMatM)) || (state.off.screens && (mat === screenMat || mat === screenMatM)) || (state.off.cables && (mat === cableMat || mat === cableMatM)));
    }
    mirrorScene.visible = !state.off.mscene;
    walker.root.visible = mirrorHim.visible = !state.off.him;
    renderer.compute(pjK);
    if (hood && !state.off.clothSim) renderer.compute([hood.posK, hood.nrmK]);
    if (!state.off.glow) for (const k of L.glowK) renderer.compute(k);
    if (!state.off.frox) (!state.off.shaft && renderer.compute(L.shaftK), renderer.compute(L.froxK));
    if (!state.off.mirror) (!state.off.shaft && renderer.compute(L.shaftM), renderer.compute(L.froxM));
    if (!state.off.pipe) pipe.render();
    state.frame++;
  };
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
  Object.assign(window, { __portal: { look, state, refresh, rebuild, renderer, time, seconds: settings.duration / 1000, himAt, walker } });
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    renderer.dispose();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: LOOP * 1000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
