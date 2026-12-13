// Portal: a walk down a canyon of blue cloud with doors in its walls at every height, some of them open on warm
// lit rooms, the light of each pouring out into the mist. Three.js (WebGPU): the doors are meshes, each room a
// quad at the back of its frame that is a room only when seen through it (interior mapping). The light of the
// place is baked once into a volume (light.ts); the mist is a grid of froxels walked every frame and laid over
// the picture by depth.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { gaussianBlur } from "three/examples/jsm/tsl/display/GaussianBlurNode.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  Data3DTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  AdditiveBlending,
  Bone,
  Texture,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  Object3D,
  Quaternion,
  SkinnedMesh,
  PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { FROX, makeLight } from "./light.ts";
import { NOISE, noiseVolume } from "./noise.ts";
import { build, DDIMS, DYN, EYE_H, GMIN, GSIZE, pathX, PERIOD, SDIMS, type Built, type Swing } from "./plan.ts";
import { figure, STAND_Z, STOP, walked } from "./story.ts";
import { loadWalker, turnWorld } from "./walker.ts";
import { clone as cloneRig } from "three/examples/jsm/utils/SkeletonUtils.js";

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
  uniformArray,
  attribute,
  positionWorld,
  positionGeometry,
  positionView,
  normalWorld,
  cameraPosition,
  screenUV,
  texture,
  texture3D,
  uv,
  mrt,
  output,
  convertToTexture,
  Discard,
  If,
} = T;
const { max, min, abs, dot, cross, normalize, mix, clamp, smoothstep, fract, floor, sin, cos, exp, select, step, length, pow, perspectiveDepthToViewZ, cameraNear, cameraFar } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);

const look = {
  // the place (changing these builds it again)
  seed: num("seed", 7),
  doors: 800,
  litShare: 0.36,
  spread: 16, // how far out from the walk they go, m
  high: 52, // and how high (as far up as the fog lets one see)
  glows: 4,
  grounded: 0.3, // the share of them standing on the floor
  swings: 10, // how many doors swing open or shut as we come (besides the one over him)
  // the light (these bake it again)
  doorLight: 4.5,
  glowLight: 14,
  skyLight: 0.3,
  woodStop: 30,
  octA: 0.55,
  octB: 0.45,
  reach: 11,
  roofTop: 62,
  // the fog
  fog: 0.06,
  patches: 0.55,
  wisps: 0.9,
  groundFog: 1.2,
  groundY: 0.2,
  groundH: 1.2,
  wear: 0.35,
  albedo: 0.95,
  warm: "#ffb070",
  warmK: 1,
  warmDeep: 0.1,
  // the shafts: each lit room's lamp seen through its doorway, a beam with edges
  shafts: 7,
  shaftShare: 0.4, // how many lit rooms throw a strong shaft (these place it again)
  shaftReach: 20,
  shaftNear: 3, // the shafts in the fog fade in from here (m from the eye)
  shaftFar: 9, // to full here
  shaftFog: 1,
  haze: 0.3, // how much of the doorways' broad glow the fog keeps
  shaftFloor: 1,
  drizzleShaft: 8, // how much more the drops in a shaft catch of it
  cold: "#5f92ee",
  coldK: 1,
  ambient: 0.014,
  jitter: 0.5,
  selfShade: 0.3,
  shadeK: 1.2,
  shadeUp: 0.8,
  // the doors and rooms
  roomLight: 3.5,
  roomAmb: 0.25,
  paintK: 1,
  // the floor: dark stone, wet, standing water in places
  stone: 0.16,
  wet: 1,
  puddles: 0.5,
  rough: 0.55, // how blurred the stone between the puddles reflects
  streak: 2.2, // how far up and down a blurred reflection runs
  ripple: 0.5,
  // the drizzle: seen only where light crosses it, and rings on the puddles
  drops: 22000,
  drizzle: 1,
  rings: 1,
  // him
  him: 0.55, // how pale his clothes are
  // the picture
  exposure: 1.0,
  bloom: 0.35,
  bloomR: 0.5,
  bloomThr: 0.8,
  fov: 58,
  pitch: 0.12,
  speed: 1,
  debug: 0,
};
type LookKey = keyof typeof look;
const ranges: Partial<Record<LookKey, [number, number, number?]>> = {
  seed: [1, 99, 1],
  doors: [0, 1500, 1],
  litShare: [0, 1, 0.01],
  spread: [3, 22, 0.1],
  high: [0, 60, 0.1],
  glows: [0, 20, 1],
  grounded: [0, 1, 0.01],
  swings: [0, 15, 1],
  shafts: [0, 12, 0.01],
  shaftShare: [0, 1, 0.01],
  shaftReach: [2, 20, 0.1],
  shaftNear: [0, 20, 0.1],
  shaftFar: [0.5, 30, 0.1],
  shaftFog: [0, 3, 0.01],
  haze: [0, 1.5, 0.01],
  shaftFloor: [0, 4, 0.01],
  drizzleShaft: [0, 12, 0.01],
  drops: [0, 40000, 100],
  drizzle: [0, 4, 0.01],
  rings: [0, 4, 0.01],
  him: [0, 1, 0.01],
  stone: [0, 0.5, 0.005],
  wet: [0, 1.5, 0.01],
  puddles: [0, 1, 0.01],
  rough: [0, 1, 0.01],
  streak: [0, 6, 0.01],
  ripple: [0, 3, 0.01],
  doorLight: [0, 30, 0.1],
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
  coldK: [0, 4, 0.01],
  ambient: [0, 0.05, 0.0005],
  jitter: [0, 1, 0.01],
  selfShade: [0, 1, 0.01],
  shadeK: [0, 6, 0.01],
  shadeUp: [0, 3, 0.01],
  roomLight: [0, 30, 0.1],
  roomAmb: [0, 1, 0.01],
  paintK: [0, 2, 0.01],
  exposure: [0.1, 6, 0.01],
  bloom: [0, 2, 0.01],
  bloomR: [0, 1, 0.01],
  bloomThr: [0, 4, 0.01],
  fov: [30, 100, 1],
  pitch: [-0.3, 0.8, 0.01],
  speed: [0, 2, 0.01],
  debug: [0, 3, 1],
};
const STRUCTURE: LookKey[] = ["seed", "doors", "litShare", "spread", "high", "glows", "grounded", "swings", "shaftShare"];
const RELIGHT: LookKey[] = ["doorLight", "glowLight", "skyLight", "woodStop", "octA", "octB", "reach", "roofTop", "fog", "patches", "wisps", "groundFog", "groundY", "groundH"];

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
  // (the light bake writes five volumes at once: more than the four storage textures WebGPU promises, so ask for
  // what the card has)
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

  const t0 = performance.now();
  const noiseData = noiseVolume(NOISE);
  const noiseTex = new Data3DTexture(noiseData, NOISE, NOISE, NOISE);
  noiseTex.format = RGBAFormat;
  noiseTex.type = UnsignedByteType;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = RepeatWrapping;
  noiseTex.minFilter = noiseTex.magFilter = LinearFilter;
  noiseTex.unpackAlignment = 1;
  noiseTex.needsUpdate = true;
  const noiseMs = performance.now() - t0;

  const L = makeLight(renderer, noiseTex);
  const lin = (hex: string, k = 1) => {
    const c = new Color(hex);
    return new Vector3(c.r * k, c.g * k, c.b * k);
  };
  const refresh = () => {
    L.uA.value.set(look.fog, look.patches, look.wisps, look.groundFog);
    L.uB.value.set(look.groundY, look.groundH, 0, 0);
    L.uD.value.set(0, 0, look.wear, 4);
    L.uBake.value.set(look.doorLight, look.glowLight, look.skyLight, look.woodStop);
    L.uOct.value.set(look.octA, look.octB, look.reach, 0);
    L.uSlab.value.set(look.roofTop, 0, 0, 0);
    L.uWarm.value.copy(lin(look.warm, look.warmK));
    L.uCold.value.copy(lin(look.cold, look.coldK));
    L.uAmb.value.copy(lin(look.cold, look.ambient));
    uRoom.value.set(look.roomLight, look.roomAmb, look.paintK, 0);
    uFloor.value.set(look.stone, look.wet, look.puddles, look.rough);
    uFloor2.value.set(look.ripple, look.rings, 0, 0);
  };

  // ---- the scene
  const scene = new Scene();
  const mirrorScene = new Scene();
  const rainScene = new Scene();
  const camera = new PerspectiveCamera(look.fov, width / height, 0.05, FROX.far);
  const uRoom = uniform(new Vector4()); // room light, room ambient, paint
  const uShaftF = uniform(1); // how much the shafts light the floor and him
  const uFloor = uniform(new Vector4()); // stone, wet, puddles, rough
  const uFloor2 = uniform(new Vector4()); // ripple, -, -, -
  const uTime = uniform(0);
  // everything is drawn twice: as it is, and turned over under the floor for what the floor reflects. The turned
  // copies are lit where they really are (their world place turned back up)

  // the swinging leaves: each turned about its hinge (a pivot and the door's up) by how far it is from where it was
  // built; the attribute `sw` is the swing's id + 1 on a leaf's triangles, 0 elsewhere
  const uSwP = uniformArray(Array.from({ length: DYN.max }, () => new Vector4())); // pivot, turn
  const uSwA = uniformArray(Array.from({ length: DYN.max }, () => new Vector4())); // axis
  const turnAbout = (v: N, k: N, a: N) =>
    v
      .mul(cos(a))
      .add(cross(k, v).mul(sin(a)))
      .add(k.mul(dot(k, v)).mul(float(1).sub(cos(a))));
  const swingOf = () => {
    const sw = attribute("sw", "float");
    const id = int(max(sw.sub(1), 0));
    const P = uSwP.element(id);
    return { P: P.xyz, a: P.w.mul(step(0.5, sw)), k: uSwA.element(id).xyz };
  };
  // the doors: painted wood, lit only from the baked light
  const makeDoorMat = (mirror: boolean) => {
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const doorMat = new MeshBasicNodeMaterial();
    doorMat.positionNode = Fn(() => {
      const { P, a, k } = swingOf();
      return turnAbout(positionGeometry.sub(P), k, a).add(P);
    })();
    doorMat.colorNode = Fn(() => {
      const p = positionWorld.mul(flip);
      const sw = swingOf();
      const n = turnAbout(normalize(normalWorld).mul(flip), sw.k, sw.a);
      const alb = attribute("col", "vec3").toVar();
      // the paint worn: a little darker in places, by a noise fixed to the wood
      const wearN = texture3D(noiseTex, positionGeometry.mul(0.45)).level(0).r;
      const grain = texture3D(noiseTex, positionGeometry.mul(vec3(0.6, 7.0, 0.6))).level(0).a;
      const a = alb
        .mul(mix(0.75, 1.1, wearN))
        .mul(mix(0.92, 1.04, grain))
        .mul(uRoom.z);
      return a.mul(L.surfaceLight(p, n)).div(Math.PI);
    })();
    doorMat.side = FrontSide;
    return doorMat;
  };
  const doorMat = makeDoorMat(false),
    doorMatM = makeDoorMat(true);

  // the rooms: each quad looks into a box behind it, lit by its lamp, or by a door at its back open on brighter light
  const makeRoomMat = (mirror: boolean) => {
    const flip = vec3(1, mirror ? -1 : 1, 1);
    const roomMat = new MeshBasicNodeMaterial();
    roomMat.colorNode = Fn(() => {
      const O = attribute("ro", "vec3"),
        X = normalize(attribute("rx", "vec3")),
        Y = normalize(attribute("ry", "vec3"));
      const Z = cross(X, Y);
      const size = attribute("rsize", "vec4"); // w, h, depth, width
      const li = attribute("rlight", "vec4"); // height, floor, offset, power
      const lj = attribute("rkind", "vec4"); // kind, warm, seed, lit
      const rel = positionGeometry.sub(O);
      const lp = vec3(dot(rel, X), dot(rel, Y), dot(rel, Z)).toVar();
      const vw = normalize(positionWorld.sub(cameraPosition)).mul(flip);
      const ld = vec3(dot(vw, X), dot(vw, Y), dot(vw, Z)).toVar();
      const D = size.z,
        RW = size.w,
        RH = li.x,
        fl = li.y,
        off = li.z;
      const lo = vec3(off.sub(RW.mul(0.5)), fl.negate(), D.negate());
      const hi = vec3(off.add(RW.mul(0.5)), RH.sub(fl), 0.0);
      const inv = vec3(1).div(ld.add(vec3(1e-6)));
      const tA = lo.sub(lp).mul(inv),
        tB = hi.sub(lp).mul(inv);
      const tF = max(tA, tB);
      const t = min(min(tF.x, tF.y), tF.z);
      const h = lp.add(ld.mul(t)).toVar();
      // which wall: the one whose exit came first
      const isX = step(tF.x, min(tF.y, tF.z));
      const isY = step(tF.y, min(tF.x, tF.z)).mul(float(1).sub(isX));
      const isZ = float(1).sub(isX).sub(isY);
      const nf = vec3(isX.mul(ld.x.sign().negate()), isY.mul(ld.y.sign().negate()), isZ).toVar();
      const floorHit = isY.mul(step(ld.y, 0));
      const ceilHit = isY.mul(step(0, ld.y));
      // colours: cream walls, a wood floor of boards, a white ceiling
      const seed = lj.z;
      const wall = mix(vec3(0.82, 0.72, 0.58), vec3(0.7, 0.62, 0.55), fract(seed.mul(7.13)));
      const board = fract(h.x.mul(5.5).add(seed.mul(13.0)));
      const wood = vec3(0.42, 0.28, 0.17)
        .mul(mix(0.75, 1.1, fract(sin(floor(h.x.mul(5.5)).mul(91.3).add(seed.mul(40))).mul(437.5))))
        .mul(smoothstep(0.0, 0.04, board).mul(0.3).add(0.7));
      const alb = mix(mix(wall, wood, floorHit), vec3(0.85, 0.82, 0.78), ceilHit).toVar();
      // a skirting board, darker
      alb.mulAssign(
        mix(0.6, 1.0, smoothstep(0.1, 0.13, h.y.add(fl)))
          .add(floorHit.mul(0.4))
          .min(1),
      );
      const warmC = mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.78, 0.55), lj.y);
      // the lamp: up under the ceiling halfway in; kind 1 also a doorway in the back wall, light beyond
      const lampP = vec3(off, RH.sub(fl).sub(0.35), D.mul(-0.5));
      const toL = lampP.sub(h);
      const dl2 = dot(toL, toL);
      const lamp = max(dot(nf, toL.div(dl2.sqrt())), 0)
        .div(dl2.add(0.3))
        .mul(2.2);
      const kind = lj.x;
      const backX = off.add(RW.mul(0.25).mul(fract(seed.mul(3.7)).sub(0.5)));
      const backP = vec3(backX, float(1.0).sub(fl).add(fl), D.negate().add(0.05));
      const toB = backP.sub(h);
      const db2 = dot(toB, toB);
      const back = max(dot(nf, toB.div(db2.sqrt())), 0)
        .div(db2.add(0.6))
        .mul(5.0)
        .mul(step(0.5, kind));
      const glow = lamp.add(back).add(uRoom.y).mul(li.w).mul(uRoom.x);
      // the back doorway itself, bright: and in a corridor the far end
      const inBack = isZ
        .mul(step(abs(h.x.sub(backX)), 0.45))
        .mul(step(h.y.add(fl), 2.05))
        .mul(step(0.5, kind));
      const shine = inBack.mul(li.w).mul(uRoom.x).mul(1.8);
      // corners darker (light reaches them less)
      const ex = min(h.x.sub(lo.x), hi.x.sub(h.x)),
        ey = min(h.y.sub(lo.y), hi.y.sub(h.y)),
        ez = min(h.z.sub(lo.z), hi.z.sub(h.z));
      const edges = isX
        .mul(min(ey, ez))
        .add(isY.mul(min(ex, ez)))
        .add(isZ.mul(min(ex, ey)));
      const ao = smoothstep(0.0, 0.6, edges).mul(0.5).add(0.5);
      const lit = alb
        .mul(glow)
        .mul(ao)
        .mul(warmC)
        .add(warmC.mul(vec3(1.0, 0.92, 0.85)).mul(shine));
      // unlit rooms: only the cold light from the doorway
      const dark = alb
        .mul(L.surfaceLight(positionWorld.mul(flip), normalize(cross(X, Y))))
        .mul(0.25)
        .div(Math.PI);
      return mix(dark, lit, lj.w);
    })();
    roomMat.side = FrontSide;
    return roomMat;
  };
  const roomMat = makeRoomMat(false),
    roomMatM = makeRoomMat(true);

  // the floor: dark flags of stone in rows, water standing in the joints and in shallow puddles. Its colour is the
  // stone lit (the doorways' light from the floor's own map); what it reflects is added in the picture, from
  // `refl`: how much (Fresnel, more on water), how blurred, and the ripple's nudge
  const solidNode = texture3D(new Data3DTexture(new Uint8Array(1), 1, 1, 1));
  const floorParts = Fn(() => {
    const p = positionWorld;
    // slabs 1.2 m along the walk (40 to a period, so it loops), 0.6..0.9 across, rows staggered
    // (the row counted round the period, so the floor repeats with everything else)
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
    // the stone's grain and wear, fixed to it; the puddles where the floor is low (tiles of 12 m: 4 to a period)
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
    // wet stone is darker, standing water more so
    alb.mulAssign(mix(1, 0.6, min(uFloor.y, 1)).mul(mix(1, 0.55, f.z)));
    // dark where a door stands on it (how much wood is just above)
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
    // the shafts where they come down on it: their pools, with edges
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
      const amount = fres.mul(mix(0.5, 1, f.z)).mul(wetK);
      // the puddles shiver: small waves drifting on tiles of 4 m and 1.2 m, whole tiles a loop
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
      // rings where the drizzle falls in the puddles: cells of 40 cm (120 to a period), a ring in each every 1.2 s at
      // its own moment, two layers of them a little apart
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

  type Placed = { meshes: Mesh[]; built: Built };
  let placed: Placed | null = null;
  let solidTex: Data3DTexture | null = null;
  const place = () => {
    placed?.meshes.forEach((m) => (m.parent?.remove(m), m.geometry.dispose()));
    const built = build(look.seed, {
      doors: look.doors,
      litShare: look.litShare,
      spread: look.spread,
      high: look.high,
      glows: look.glows,
      grounded: look.grounded,
      swings: look.swings,
      shaftShare: look.shaftShare,
      hero: { z: STAND_Z, open: STOP.still + 0.008, shut: 0.8 },
    });
    const meshes: Mesh[] = [];
    const geos = built.chunks.map((c) => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(c.pos), 3));
      g.setAttribute("normal", new BufferAttribute(new Float32Array(c.nrm), 3));
      g.setAttribute("col", new BufferAttribute(new Float32Array(c.col), 3));
      g.setAttribute("sw", new BufferAttribute(new Float32Array(c.sw), 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      return g;
    });
    const r = built.rooms;
    const rg = new BufferGeometry();
    rg.setAttribute("position", new BufferAttribute(new Float32Array(r.pos), 3));
    rg.setAttribute("ro", new BufferAttribute(new Float32Array(r.o), 3));
    rg.setAttribute("rx", new BufferAttribute(new Float32Array(r.x), 3));
    rg.setAttribute("ry", new BufferAttribute(new Float32Array(r.y), 3));
    rg.setAttribute("rsize", new BufferAttribute(new Float32Array(r.size), 4));
    const l8 = new Float32Array(r.light);
    const n = l8.length / 8;
    const la = new Float32Array(n * 4),
      lb = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) (la.set(l8.subarray(i * 8, i * 8 + 4), i * 4), lb.set(l8.subarray(i * 8 + 4, i * 8 + 8), i * 4));
    rg.setAttribute("rlight", new BufferAttribute(la, 4));
    rg.setAttribute("rkind", new BufferAttribute(lb, 4));
    rg.computeBoundingSphere();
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
        for (const g of geos) add(g, mirror ? doorMatM : doorMat, k, mirror);
        add(rg, mirror ? roomMatM : roomMat, k, mirror);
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
    placed = { meshes, built };
  };

  const state = { off: {} as Record<string, boolean>, hold: -1, frame: 0, pause: false, ready: false, busy: true, bakeMs: 0, placeMs: 0, counts: {} as Record<string, number> };
  const relight = async () => {
    const t = performance.now();
    const b = placed!.built;
    await L.bake(b.lights, b.nLights, solidTex!, (f) => say(`lighting ${Math.round(f * 100)}%`));
    state.bakeMs = performance.now() - t;
  };

  // ---- the picture: the scene, the froxels over it by depth, a glow, the film curve
  scene.add(floorMesh);
  const scenePass = TSL.pass(scene, camera);
  scenePass.setMRT(mrt({ output, refl: vec4(0) }));
  const col = scenePass.getTextureNode("output");
  const reflInfo = scenePass.getTextureNode("refl");
  const viewZ = scenePass.getViewZNode();
  const sceneDepth = scenePass.getTextureNode("depth");
  const uBg = uniform(new Vector3());
  // what the floor reflects: the turned-over copies, drawn at half size, with the fog of the way back up over them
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
  // the stone between the puddles reflects blurred, and longer up and down than across, as wet streets do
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
    // (debug views: 1 the reflection's amount, blur and nudge; 2 sharp | blurred; 3 the floor unlit by reflection)
    T.If(uDbg.equal(1), () => {
      out.assign(vec4(r.x, r.y, r.z.mul(20).add(0.5), 1));
    });
    T.If(uDbg.equal(2), () => {
      out.assign(vec4(mix(reflected.sample(screenUV).rgb, blurred.getTextureNode().sample(screenUV).rgb, step(0.5, screenUV.x)), 1));
    });
    T.If(uDbg.equal(3), () => {
      out.assign(vec4(col.rgb.mul(8), 1));
    });
    return out;
  })();
  // the drizzle, drawn on its own (it reads the scene's depth and the fog itself) and added over the fog
  const rainPass = TSL.pass(rainScene, camera);
  const rainCol = rainPass.getTextureNode("output");
  const withRain = Fn(() => vec4(fogged.rgb.add(rainCol.rgb), 1))();
  const glowN = bloom(withRain, look.bloom, look.bloomR, look.bloomThr);
  const pipe = new RenderPipeline(renderer);
  const uGrade = uniform(new Vector3(1, 0, 0)); // exposure, time, -
  pipe.outputNode = Fn(() => {
    const c = withRain.rgb.add(glowN.rgb).toVar();
    const q = screenUV.sub(0.5);
    c.mulAssign(float(1).sub(dot(q, q).mul(0.7)));
    return vec4(c.mul(uGrade.x), 1);
  })();

  // ---- the panel
  let again = 0;
  const rebuild = (what: "all" | "light") => {
    state.busy = true;
    clearTimeout(again);
    again = window.setTimeout(async () => {
      if (what === "all") place();
      await relight();
      state.busy = false;
    }, 200);
  };
  const gui = new GUI({ title: "portal" });
  gui.close();
  for (const k of Object.keys(look) as LookKey[]) {
    const changed = () => (refresh(), STRUCTURE.includes(k) ? rebuild("all") : RELIGHT.includes(k) ? rebuild("light") : 0);
    if (typeof look[k] === "string") gui.addColor(look, k).onChange(changed);
    else if (ranges[k]) gui.add(look as unknown as Record<string, number>, k, ...(ranges[k] as [number, number, number])).onChange(changed);
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();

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
  console.log(`portal: ${JSON.stringify(state.counts)}, noise ${noiseMs.toFixed(0)} ms, place ${state.placeMs.toFixed(0)} ms, bake ${state.bakeMs.toFixed(0)} ms`);

  // ---- the swinging doors, at t
  const sm = (a: number, b: number, x: number) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  const wrap1 = (t: number) => ((t % 1) + 1) % 1;
  const openAt = (sw: Swing, t: number) => {
    const u = wrap1(t - sw.open),
      span = wrap1(sw.shut - sw.open);
    return sm(0, sw.dur, u) * (1 - sm(span, span + sw.dur, u));
  };
  const swingAt = (t: number) => {
    for (const sw of placed!.built.swings) {
      const ang = openAt(sw, t) * sw.angle;
      uSwP.array[sw.id].set(sw.pivot[0], sw.pivot[1], sw.pivot[2], sw.sign * (ang - sw.angle));
      uSwA.array[sw.id].set(sw.axis[0], sw.axis[1], sw.axis[2], 0);
      L.uDynC.array[sw.id].set(sw.centre[0], sw.centre[1], sw.centre[2], 0);
      // (how much of its light gets out: about as the gap seen from in front)
      L.uDynO.array[sw.id].set(Math.sin(Math.min(ang, 1.4)) / Math.sin(Math.min(sw.angle, 1.4)), ang, 0, 0);
    }
  };

  // ---- him: the user's scan walking ahead of us, lit by the place's light like the doors; and his turned-over
  // copy for the floor (every bone copied across a frame)
  say("waking him");
  const walker = await loadWalker();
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
  // his rest (standing, arms down): what he eases to when he stops
  walker.root.traverse((o) => (o as SkinnedMesh).isSkinnedMesh && (o as SkinnedMesh).skeleton.pose());
  const himBones: Object3D[] = [];
  walker.model.traverse((o) => (o as Bone).isBone && himBones.push(o));
  const restQ = himBones.map((b) => b.quaternion.clone());
  // standing: legs, hips and back as at rest (straight), arms as they hang in his walk where his feet pass each
  // other (the scan rests in a T)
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
  const himAll: Object3D[] = [],
    himAllM: Object3D[] = [];
  walker.root.traverse((o) => himAll.push(o));
  himM.traverse((o) => himAllM.push(o));
  const cycles = Math.round(PERIOD / walker.stride);
  const _f = new Vector3(),
    _d = new Vector3(),
    _h = new Vector3(),
    _q = new Quaternion();
  const heroDoor = () => {
    const d = placed!.built.doors[0];
    return new Vector3(...d.o).addScaledVector(new Vector3(...d.Y), d.h / 2);
  };
  const himAt = (t: number) => {
    const fg = figure(t);
    const x = pathX(fg.z);
    const yaw = Math.atan2(pathX(fg.z + 0.5) - pathX(fg.z - 0.5), 1);
    walker.root.position.set(x, 0, fg.z);
    walker.root.rotation.set(0, yaw, 0);
    walker.root.updateMatrixWorld(true);
    walker.pose(((walked(t) / PERIOD) * cycles) % 1, 1 - fg.still);
    // standing: eased to his rest
    if (fg.still > 0)
      himBones.forEach((b, i) => {
        b.quaternion.slerp(restQ[i], fg.still);
      });
    walker.root.updateMatrixWorld(true);
    // looking up at the door: the spine a little, the neck, the head most
    if (fg.up > 0) {
      const head = walker.bones.get("head");
      if (head) {
        _f.set(Math.sin(yaw), 0, Math.cos(yaw));
        head.getWorldPosition(_h);
        _d.copy(heroDoor()).sub(_h).normalize();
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
    for (let i = 0; i < himAll.length; i++) {
      himAllM[i].position.copy(himAll[i].position);
      himAllM[i].quaternion.copy(himAll[i].quaternion);
      himAllM[i].scale.copy(himAll[i].scale);
    }
    mirrorHim.updateMatrixWorld(true);
  };

  // ---- the drizzle: thin streaks falling through a box round the eye (fixed to the world, 24 m across, so it
  // repeats with the walk), each falling 16 m six times a loop; lit only by the light where it is, as the fog is,
  // most when the light is behind it; drawn on its own and added after the fog, each streak dimmed by the fog
  // between it and the eye, hidden behind what is nearer
  const MAX_DROPS = 40000;
  const rainGeo = new BufferGeometry();
  {
    const corner = new Float32Array(MAX_DROPS * 12),
      seedA = new Float32Array(MAX_DROPS * 24),
      pos = new Float32Array(MAX_DROPS * 18);
    let r = 12345;
    const rr = () => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0), r / 4294967296);
    const cs = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
    for (let i = 0; i < MAX_DROPS; i++) {
      const sd = [rr(), rr(), rr(), rr()];
      for (let v = 0; v < 6; v++) {
        corner.set([cs[v * 2], cs[v * 2 + 1]], (i * 6 + v) * 2);
        seedA.set(sd, (i * 6 + v) * 4);
      }
    }
    rainGeo.setAttribute("position", new BufferAttribute(pos, 3));
    rainGeo.setAttribute("corner", new BufferAttribute(corner, 2));
    rainGeo.setAttribute("seed", new BufferAttribute(seedA, 4));
  }
  const uRain = uniform(new Vector4()); // brightness, -, -, -
  const uEyeR = uniform(new Vector3());
  const AXIS = new Vector3(0.06, 1, 0).normalize();
  const hgN = (c: N, g: number) => float((1 - g * g) / (4 * Math.PI)).div(pow(float(1 + g * g).sub(c.mul(2 * g)), 1.5));
  const rainMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending });
  rainMat.positionNode = Fn(() => {
    const sd = attribute("seed", "vec4");
    const c = attribute("corner", "vec2");
    const B = 24;
    const x0 = uEyeR.x.add(
      fract(sd.x.sub(uEyeR.x.div(B)).add(0.5))
        .sub(0.5)
        .mul(B),
    );
    const z0 = uEyeR.z.add(
      fract(sd.z.sub(uEyeR.z.div(B)).add(0.5))
        .sub(0.5)
        .mul(B),
    );
    const y = float(16).mul(float(1).sub(fract(sd.y.add(uTime.mul(6)))));
    const p = vec3(x0.add(y.mul(0.06)), y, z0).toVar();
    const ax = vec3(AXIS.x, AXIS.y, AXIS.z);
    const toEye = cameraPosition.sub(p);
    const side = normalize(cross(ax, toEye));
    const wid = max(0.0025, length(toEye).mul(0.0009));
    return p.add(ax.mul(c.y.sub(0.5).mul(mix(0.07, 0.13, sd.w)))).add(side.mul(c.x.sub(0.5).mul(wid)));
  })();
  rainMat.colorNode = Fn(() => {
    const c = attribute("corner", "vec2");
    const p = positionWorld;
    const toP = p.sub(cameraPosition);
    const dist = length(toP);
    const vd = toP.div(dist);
    const q = p.sub(vec3(...GMIN)).div(vec3(...GSIZE));
    const la = texture3D(L.A, q).level(0).toVar();
    const lb = texture3D(L.B, q).level(0).toVar();
    const ds = L.dynAt(p);
    const wv = normalize(vec3(la.y, la.z, la.w).add(1e-6)),
      cv = normalize(vec3(lb.y, lb.z, lb.w).add(1e-6));
    const warm = la.x.mul(hgN(dot(wv, vd), 0.7)).add(ds.reduce((acc: N, d: N) => acc.add(d.W.mul(hgN(dot(d.l, vd), 0.7))), float(0)));
    const cold = lb.x.mul(hgN(dot(cv, vd), 0.5));
    const shaft = float(0).toVar();
    L.beamsAt(p, L.cloud(p, false), (amt: N, dir: N) => {
      shaft.addAssign(amt.mul(hgN(dot(dir, vd), 0.75)));
    });
    const lit = L.uWarm.mul(warm.mul(L.uShaft.w).add(shaft.mul(uRain.y))).add(L.uCold.mul(cold));
    const across = float(1).sub(abs(c.x.mul(2).sub(1)));
    const along = sin(c.y.mul(Math.PI));
    const dxz = length(vec2(toP.x, toP.z));
    const fade = float(1)
      .sub(smoothstep(8.5, 11.8, dxz))
      .mul(smoothstep(0.3, 1.0, dist));
    const z = positionView.z.negate();
    const sz = perspectiveDepthToViewZ(sceneDepth.sample(screenUV).r, cameraNear, cameraFar).negate();
    If(z.greaterThan(sz), () => {
      Discard();
    });
    const tr = L.fogAt(screenUV, z).a;
    const wid = max(0.0025, dist.mul(0.0009));
    return vec4(lit.mul(uRain.x).mul(across).mul(along).mul(fade).mul(tr).mul(float(0.0025).div(wid)).mul(2.4), 1);
  })();
  const rain = new Mesh(rainGeo, rainMat);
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
    const lookUp = look.pitch + 0.06 * Math.sin(TAU * t + 0.4) + 0.04 * Math.sin(2 * TAU * t + 2.0) 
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
    // the wear drifts one whole tile of itself a loop, so it comes back
    L.uWind.value.set(4 * t, -4 * t, 4 * t);
    L.uLook.value.set(look.albedo, look.warmDeep, look.jitter, look.selfShade);
    L.uShaftE.value.set(look.shaftNear, Math.max(look.shaftFar, look.shaftNear + 0.1), 0, 0);
    L.uShaft.value.set(look.shafts * look.doorLight * 2, look.shaftReach, look.shaftFog, look.haze);
    L.uShade.value.set(0.2 * look.shadeUp, look.shadeUp, 0.3 * look.shadeUp, look.shadeK);
    uBg.value.copy(lin(look.cold, 0.04));
    uGrade.value.set(look.exposure, t, 0);
    uTime.value = t;
    uDbg.value = look.debug;
    uStreak.value.set(0.25 * look.streak * 0.3, look.streak);
    floorMesh.position.set(eye.x, 0, eye.z);
    floorMesh.updateMatrixWorld();
    swingAt(t);
    himAt(t);
    uHim.value = look.him;
    uEyeR.value.copy(eye);
    uRain.value.set(look.drizzle, look.drizzleShaft, 0, 0);
    uShaftF.value = look.shaftFloor;
    rainGeo.setDrawRange(0, Math.min(MAX_DROPS, Math.round(look.drops)) * 6);
    rain.visible = !state.off.rain;
    mirrorScene.visible = !state.off.mscene;
    walker.root.visible = mirrorHim.visible = !state.off.him;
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
    await (renderer.backend as any).device.queue.onSubmittedWorkDone();
    frame(t);
    await (renderer.backend as any).device.queue.onSubmittedWorkDone();
    const t1 = performance.now();
    for (let i = 0; i < n; i++) {
      frame(t);
      await (renderer.backend as any).device.queue.onSubmittedWorkDone();
    }
    state.pause = false;
    return (performance.now() - t1) / n;
  };
  Object.assign(window, { __portal: { look, state, refresh, rebuild, renderer, time, seconds: settings.duration / 1000 } });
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
  duration: 36_000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
