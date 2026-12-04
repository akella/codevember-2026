// Veil, in a hall. The same veil and row of statues (run.ts), in a long gallery: an arcade behind the statues with
// a low sun beyond it, so the light comes through the arches towards the eye; a polished marble floor that
// mirrors it all; dust in the air that shows the shafts. The veil is lit from behind, and what comes through it
// is warm, warmer and darker through every fold more; where the cloth is pulled taut its weave opens and it
// hides less. The statues are marble: the sun gets a little way into them (their distance fields say how much
// stone it has to cross).
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { unveil } from "./loader.ts";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  hash,
  ivec2,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  mx_fractal_noise_float,
  normalLocal,
  normalize,
  outputStruct,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  saturate,
  screenCoordinate,
  screenUV,
  select,
  smoothstep,
  sqrt,
  step,
  texture,
  texture3D,
  textureLoad,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  BufferAttribute,
  BoxGeometry,
  BufferGeometry,
  Color,
  Data3DTexture,
  DoubleSide,
  ExtrudeGeometry,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  ACESFilmicToneMapping,
  AgXToneMapping,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  NoBlending,
  NodeMaterial,
  Path,
  PerspectiveCamera,
  PlaneGeometry,
  QuadMesh,
  RedFormat,
  RenderPipeline,
  RenderTarget,
  RepeatWrapping,
  Scene,
  Shape,
  SphereGeometry,
  CylinderGeometry,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { createLight } from "./light.ts";
import { bakeShut, bakeStone, createRun } from "./run.ts";
import { balls, row, show } from "./show.ts";
import { cloth } from "./sim.ts";

type V3 = Node<"vec3">;
type N = Node<"float">;

const query = new URLSearchParams(location.search);
// here the veil's rear is let go as it passes Venus: it falls and is dragged over her (?release=0: as the studio's)
cloth.letGo = true;
show.release = Number(query.get("release") ?? 0.8);
cloth.lee = Number(query.get("lee") ?? 1);
cloth.heavy = Number(query.get("heavy") ?? 0.5);
if (query.has("n")) {
  cloth.nx = Number(query.get("n"));
  cloth.ny = Math.round((cloth.nx * 0.75) / 4) * 4;
}
const LAYERS = Number(query.get("layers") ?? 4); // of cloth the eye sees through, front to back
const MIRRORED = 2; // and the floor
const MAX_PIXELS = Number(query.get("pixels") ?? 6.5e6);
const RES = query.has("res") ? Number(query.get("res")) : 0;
// ?off=air,bloom,mirror,marrow,soft leaves parts of the picture out, to see what each costs
const OFF = new Set((query.get("off") ?? "").split(","));

// the arcade: a wall behind the statues with one arch to every statue's place along the row
// (eye: the round window in a pier, its radius and how high its middle is)
const ARC = { z: -3.4, thick: 0.9, open: 2.3, spring: 3.7, tall: 9, eye: 0.8, eyeY: 4.6 };
// which piers have one: "gap" the pier whose beam crosses the gap with no balls in it, "all", "none"
const EYES = query.get("eyes") ?? "gap";

const look = {
  exposure: 0.78,
  tone: "soft", // how brightness past white is brought into the picture (see TONES; "soft" is this page's own)
  bendFrom: 0.4, // soft: light is shown as it is up to here (1 is white)...
  whiteAt: 4.5, // ...and from there bent over, so that this much is white
  contrast: 1.15, // > 1: darks deeper and lights higher, about a middle grey
  // the sun, beyond the arcade
  key: 4.6,
  keyColor: "#fff3e2", // nearly white: the warmth is left to what the light goes through
  keyAzimuth: -150, // behind the statues and to the left
  keyElevation: 24,
  wide: 0.02, // its size: how soft the edges of shadows and shafts are
  // the light from all round: the sky through the arches, the floor's own glow, what little comes from the eye's side
  ambient: 0.42,
  sky: "#dbe6ef",
  ground: "#e6e8e8",
  fill: "#c4cfd8",
  occlude: 0.5,
  crease: 1, // how much of the light from all round a statue's folds and hollows lose
  // the veil
  cloth: "#fbfbf9",
  opacity: 0.42, // of one layer, seen square on
  hem: 0.92,
  thin: 0.5, // how much less it hides where it is pulled taut
  taut: 0.004, // the stretch (of its springs, over their rest) that counts as taut
  reflect: 0.7, // of the sun, off the lit side
  transmit: 1.1, // and through to the other
  through: "#f7ecd6", // the colour of light after one layer of it
  keeps: 0.3, // and how much one layer holds back besides
  back: 0.8, // of the light from all round, how much of what falls on its far side comes through too
  sheen: 0.3,
  shine: 0.1,
  gloss: 14,
  // the marble of the statues
  stone: "#f4f2ed",
  glow: 0.5, // how much of the sun that gets through shows
  marrow: 0.03, // m of stone red light gets through (blue far less)
  // the hall
  wall: "#f3f4f2",
  floor: "#dde2e3",
  vein: "#8a9196",
  polish: 0.22, // how much the floor mirrors looked at from above; all of it at a glance
  outside: "#a6c6ee", // out of doors: the sky low down,
  zenith: "#5b8fd6", // and higher up: a real blue, so that a white veil shows in front of it
  below: "#6f9bd8", // and under the horizon: the floor ends at the arcade, and past its edge is the sea, far down, in haze
  ledge: 0.5, // m of floor beyond the arcade's outer face
  outsideGlow: 1.2,
  outsideSun: 0.06, // how much of the sun the air out there throws back (all of it would leave the arches blank white)
  haze: 0.009, // 1/m: dust in the air
  shafts: 4.2, // how bright the sun is in it
  beam: 8, // and how much more in the beam from a pier's round window (as if the dust were thicker there)
  beamOnVeil: 3, // and how much more of that beam the veil shows (in flight it lies nearly along the sun's rays)
  hazeColor: "#566068",
  bloom: 0.05,
  bloomThreshold: 2.2,
  vignette: 0.3,
  film: 0.012,
  // the eye
  behind: 1.1,
  z: 0, // how far the place it looks at is from the row's line, towards the eye
  height: 1.5,
  yaw: -28,
  pitch: 3,
  distance: 6.4,
  fov: 30,
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  renderer.toneMapping = NoToneMapping; // (see `tone`)
  await renderer.init();

  const camera = new PerspectiveCamera(look.fov, width / height, 0.1, 160);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;

  // (the face is the front of a head only: here it is turned to the eye, which looks down the hall from behind the
  // veil; and Venus stands facing the veil as it comes, a quarter turn from how the studio has her)
  const run = await createRun(renderer, query, { face: -0.5, venus: -Math.PI / 2 });
  const { statues, NX, NY, posTex, norTex, lap, F, P } = run;

  // ---- the light
  const light = createLight({ period: P, kinds: statues.length, taps: [5, 9] });
  const U = {
    key: uniform(new Vector3()),
    sky: uniform(new Vector3()),
    ground: uniform(new Vector3()),
    fill: uniform(new Vector3()),
    cloth: uniform(new Vector3()),
    through: uniform(new Vector3()),
    stone: uniform(new Vector3()),
    marrow: uniform(new Vector3()),
    wall: uniform(new Vector3()),
    floor: uniform(new Vector3()),
    vein: uniform(new Vector3()),
    outside: uniform(new Vector3()),
    zenith: uniform(new Vector3()),
    below: uniform(new Vector3()),
    hazeColor: uniform(new Vector3()),
    opacity: uniform(look.opacity),
    hem: uniform(look.hem),
    thin: uniform(look.thin),
    taut: uniform(look.taut),
    reflect: uniform(look.reflect),
    transmit: uniform(look.transmit),
    back: uniform(look.back),
    outsideSun: uniform(look.outsideSun),
    sheen: uniform(look.sheen),
    shine: uniform(look.shine),
    gloss: uniform(look.gloss),
    occlude: uniform(look.occlude),
    crease: uniform(look.crease),
    glow: uniform(look.glow),
    polish: uniform(look.polish),
    contrast: uniform(look.contrast),
    exposure: uniform(look.exposure),
    bendFrom: uniform(look.bendFrom),
    whiteAt: uniform(look.whiteAt),
    ownTone: uniform(1),
    haze: uniform(look.haze),
    shafts: uniform(look.shafts),
    beam: uniform(look.beam),
    beamOnVeil: uniform(look.beamOnVeil),
    beamX: uniform(0), // where along the row the round window is whose beam the eye is by
    vignette: uniform(look.vignette),
    film: uniform(look.film),
    tick: uniform(0),
    openAt: uniform(0), // where along the row the arches are (the middle of one)
    // the eye, for the pass that draws the air: where it is, and its three directions (the two across scaled to the picture's edges)
    eye: uniform(new Vector3()),
    ahead: uniform(new Vector3()),
    right: uniform(new Vector3()),
    up: uniform(new Vector3()),
    sunIn: statues.map(() => uniform(new Vector3())),
    balls: balls.z.map(() => uniform(new Vector4())), // each ball's middle, and its radius
    under: uniform(0), // 1 while the floor's mirror image is being drawn // the way to the sun in each statue's own space
  };
  const L = light.U.dir;

  // ---- the arcade, as the sun meets it
  const bayOf = (x: N, every: number): N => x.sub(float(every).mul(x.div(every).round()));
  const bay = (x: N): N => bayOf(x, row.gap);
  // < 0 inside an arch, at a place on the wall
  const arch = (x: N, y: N): N => {
    const u = abs(bay(x.sub(U.openAt)));
    return mix(length(vec2(u, y.sub(ARC.spring))).sub(ARC.open / 2), u.sub(ARC.open / 2), step(y, ARC.spring));
  };
  // the piers' round windows: a pier stands half a bay on from its arch, and (as the arches are placed) the sun
  // through its middle crosses the veil's way half way between two statues. Pier j is the one after arch j
  const N_STATUES = Math.round(P / row.gap);
  const hasEye = (j: number) => EYES === "all" || (EYES === "gap" && (((j % N_STATUES) + N_STATUES) % N_STATUES) === N_STATUES - 1);
  const eyeEvery = EYES === "all" ? row.gap : P;
  const eyeFrom = EYES === "all" ? row.gap / 2 : P - row.gap / 2;
  // < 0 inside one, at a place on the wall
  const eye = (x: N, y: N): N => (EYES === "none" ? float(1e3) : length(vec2(bayOf(x.sub(U.openAt).sub(eyeFrom), eyeEvery), y.sub(ARC.eyeY))).sub(ARC.eye));
  // 1 where the sun reaches a place through the arcade: through an arch, or a round window, and through the same
  // one at both faces of the wall (the wall is thick and the sun slanting: what a round window lets by is where
  // two circles overlap, a pointed leaf of light)
  const throughArcade = (p: V3, by: "all" | "arches" | "eyes" = "all"): N => {
    const t1 = float(ARC.z).sub(p.z).div(L.z.min(-0.02)), t2 = float(ARC.z - ARC.thick).sub(p.z).div(L.z.min(-0.02));
    const q1 = p.add(L.mul(t1)), q2 = p.add(L.mul(t2));
    const inRoom = step(ARC.z, p.z);
    const both = (at: (x: N, y: N) => N): N => mix(at(q2.x, q2.y), max(at(q1.x, q1.y), at(q2.x, q2.y)), inRoom);
    const d = by === "all" ? min(both(arch), both(eye)) : by === "arches" ? both(arch) : both(eye);
    const soft = t2.max(0).mul(light.U.wide).add(0.012);
    const open = smoothstep(soft.negate(), soft, d).oneMinus();
    // (beyond the wall it is out of doors; and a sun this side of the wall is not the arcade's affair)
    return mix(float(1), open, step(ARC.z - ARC.thick, p.z).mul(step(L.z, -0.02)));
  };
  // 1 where no ball is between a place and the sun (each has a row of itself too, a lap apart)
  const pastBalls = (p: V3): N => {
    let clear: N = float(1);
    for (const b of U.balls) {
      const d = vec3(bayOf(b.x.sub(p.x), P), b.y.sub(p.y), b.z.sub(p.z));
      const along = dot(d, L);
      const off = length(d.sub(L.mul(along)));
      const soft = along.max(0).mul(light.U.wide).add(0.006);
      clear = clear.mul(mix(float(1), smoothstep(b.w.sub(soft), b.w.add(soft), off), step(0, along)));
    }
    return clear;
  };
  const sunAt = (p: V3): N => throughArcade(p).mul(pastBalls(p));
  // the light from all round: the floor's warm glow from below, the sky from above and through the arches, a little from the eye's side
  const ambient = (n: V3): V3 => mix(U.ground, U.sky, n.y.mul(0.5).add(0.5)).mul(max(n.z.negate(), 0).mul(0.6).add(0.7)).add(U.fill.mul(max(n.z, 0)));
  // the sky at a height on the far plane that stands for out of doors: pale along the horizon, blue above it
  // (palest along the horizon, which for an eye at a standing height is about that high on the far backdrop)
  const skyAt = (y: N): V3 => mix(mix(U.outside, U.below, smoothstep(1.5, -6, y)), U.zenith, smoothstep(1, 9, y)).mul(mix(float(1), float(0.8), smoothstep(9, 45, y)));
  const shaded = (lit: V3): N => mix(float(1), dot(lit, vec3(0.3, 0.5, 0.2)), U.occlude);
  // 1 / distance in front of the eye: 0 is "nothing here"
  const nearness = () => float(1).div(positionView.z.negate());
  const withNearness = (colour: Node) => outputStruct(colour, vec4(nearness(), 0, 0, 1));
  // (the floor's mirror image is drawn by an eye turned inside out, which turns faces round: so no material here
  // asks which way a face looks, and each works out its own normal)
  const normalOut = () => normalize(varying(normalLocal.transformDirection(modelWorldMatrix), "vOut"));

  // ---- the row: marble statues
  const solidScene = new Scene();
  statues.forEach((s, k) => {
    const f = s.field;
    const volume = new Data3DTexture(f.data, f.dims[0], f.dims[1], f.dims[2]);
    volume.format = RedFormat;
    volume.type = HalfFloatType;
    volume.minFilter = volume.magFilter = LinearFilter;
    volume.unpackAlignment = 1;
    volume.needsUpdate = true;
    const size = f.dims.map((d) => d * f.cell);
    bakeShut(s.geometry, f, s.scale);
    bakeStone(s.geometry, f, s.scale, [0, 1, 0]); // (the sun's own way when the look is first set, below)
    const mat = new NodeMaterial();
    mat.side = DoubleSide;
    mat.fragmentNode = withNearness(Fn(() => {
      const n = normalOut();
      const turn = light.turnHere();
      // what the statue's own shape does to its light is worked out once, at its vertices (run.ts): how much stone
      // the sun crosses to get here, and how shut in the place is from the light all round. (`?off=baked` works
      // both out at every pixel instead, as it was: twelve looks into the field)
      let stone: N, shut: N;
      if (OFF.has("baked")) {
        const from = positionLocal.sub(normalize(normalLocal).mul(0.006 / s.scale));
        const depths = [0.008, 0.02, 0.035, 0.055, 0.08, 0.11, 0.15];
        stone = float(0);
        depths.forEach((d, i) => {
          const wide = d - (i ? depths[i - 1] : 0);
          const q = from.add(U.sunIn[k].mul(d / s.scale));
          const uvw = q.sub(vec3(f.corner[0], f.corner[1], f.corner[2])).div(vec3(size[0], size[1], size[2]));
          stone = stone.add(saturate(texture3D(volume, uvw).r.mul(s.scale).negate().div(wide).add(0.5)).mul(wide));
        });
        const out = normalize(normalLocal);
        shut = float(0);
        [0.012, 0.03, 0.06, 0.11, 0.19].forEach((d, i) => {
          const q = positionLocal.add(out.mul(d / s.scale));
          const uvw = q.sub(vec3(f.corner[0], f.corner[1], f.corner[2])).div(vec3(size[0], size[1], size[2]));
          shut = shut.add(saturate(float(d).sub(texture3D(volume, uvw).r.mul(s.scale)).div(d)).mul(0.5 ** i));
        });
      } else {
        stone = varying(attribute("stone", "float"), "vStone");
        shut = varying(attribute("shut", "float"), "vShut");
      }
      if (OFF.has("marrow")) stone = float(0);
      const open = OFF.has("crease") ? float(1) : saturate(shut.mul(U.crease).mul(0.62)).oneMinus();
      const facing = max(dot(n, L), 0);
      const here = light.through(positionWorld, turn).mul(light.clear(positionWorld.add(n.mul(0.004)), turn, OFF.has("soft"))).mul(sunAt(positionWorld));
      // the light that went in on the far side: what reached the stone there, less what the stone took (blue first)
      const entry = positionWorld.add(L.mul(stone.add(0.03)));
      const within = light.through(entry, turn).mul(light.clear(entry, turn, true)).mul(sunAt(entry)).mul(exp(stone.div(U.marrow).negate()));
      const sun = U.key.mul(here.mul(facing).add(within.mul(facing.oneMinus()).mul(U.glow)));
      return vec4(U.stone.mul(sun.add(ambient(n).mul(shaded(here.max(within))).mul(open))), 1);
    })());
    const shadow = light.addSolid(k, s.geometry);
    shadow.position.set(s.x, 0, s.z);
    shadow.rotation.y = s.turn;
    shadow.scale.setScalar(s.scale);
    light.U.solidAt[k].value.set(s.x, s.height / 2, s.z);
    // three repeats of the row are drawn: the one the camera is in and its neighbours
    for (const p of [-1, 0, 1]) {
      const m = new Mesh(s.geometry, mat);
      m.position.set(s.x + p * P, 0, s.z);
      m.rotation.y = s.turn;
      m.scale.setScalar(s.scale);
      solidScene.add(m);
    }
  });

  // ---- stone, drawn once: a 10 m square of marble, its veins (red) and its cloudiness (green). The floor's
  // slabs and the walls are cut from it
  const stoneTarget = new RenderTarget(2048, 2048, { depthBuffer: false, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, wrapS: RepeatWrapping, wrapT: RepeatWrapping });
  {
    const m = new NodeMaterial();
    m.fragmentNode = Fn(() => {
      const flat = vec3(uv().mul(10), 0);
      // veins: thin lines where a wandering field crosses nothing, a second fainter set across them
      const wander = mx_fractal_noise_float(flat.mul(0.33).add(vec3(3.1, 7.7, 0)), 3, 2, 0.55);
      const veins = smoothstep(0.045, 0.0, abs(mx_fractal_noise_float(flat.mul(0.42).add(wander.mul(1.6)), 4, 2.1, 0.55))).add(smoothstep(0.03, 0.0, abs(mx_fractal_noise_float(flat.mul(1.1).add(wander.mul(2.3)).add(11), 3, 2, 0.5))).mul(0.4));
      const cloud = mx_fractal_noise_float(flat.mul(0.7), 4, 2, 0.5).mul(0.5).add(0.5);
      return vec4(veins, cloud, 0, 1);
    })();
    renderer.setRenderTarget(stoneTarget);
    new QuadMesh(m).render(renderer);
    renderer.setRenderTarget(null);
  }

  // ---- the hall: the arcade, the world outside it, the floor
  const wallMat = new NodeMaterial();
  wallMat.side = DoubleSide;
  wallMat.fragmentNode = withNearness(Fn(() => {
    const n = normalOut();
    const p = positionWorld;
    // courses of stone, faintly, and the stone's own unevenness
    const course = smoothstep(0.0, 0.012, abs(p.y.div(0.62).fract().sub(0.5)).sub(0.488)).oneMinus();
    const grain = texture(stoneTarget.texture, vec2(p.x.add(p.z), p.y).mul(0.13)).g.mul(0.3).add(0.85);
    const sun = U.key.mul(sunAt(p.add(n.mul(0.01)))).mul(max(dot(n, L), 0));
    // the floor's sunlit stripes glow up the wall's foot
    const lift = exp(p.y.negate().div(2.2)).mul(0.5).add(1);
    return vec4(U.wall.mul(grain).mul(course.mul(0.12).oneMinus()).mul(sun.add(ambient(n).mul(lift))), 1);
  })());
  // a bay of it: an arch, and half a pier either side; a pier's round window is a half round bite out of each
  // of the two bays that meet at its middle
  const wallGeoFor = (left: boolean, right: boolean) => {
    const g = row.gap / 2, r = ARC.eye, y = ARC.eyeY;
    const wallShape = new Shape();
    // (it starts under the floor, so no face of it lies in the floor's own plane)
    wallShape.moveTo(-g, -0.3);
    wallShape.lineTo(g, -0.3);
    if (right) {
      wallShape.lineTo(g, y - r);
      wallShape.absarc(g, y, r, -Math.PI / 2, Math.PI / 2, true);
    }
    wallShape.lineTo(g, ARC.tall);
    wallShape.lineTo(-g, ARC.tall);
    if (left) {
      wallShape.lineTo(-g, y + r);
      wallShape.absarc(-g, y, r, Math.PI / 2, -Math.PI / 2, true);
    }
    wallShape.closePath();
    const hole = new Path();
    hole.moveTo(ARC.open / 2, -0.2);
    hole.lineTo(ARC.open / 2, ARC.spring);
    hole.absarc(0, ARC.spring, ARC.open / 2, 0, Math.PI, false);
    hole.lineTo(-ARC.open / 2, -0.2);
    hole.closePath();
    wallShape.holes.push(hole);
    return new ExtrudeGeometry(wallShape, { depth: ARC.thick, bevelEnabled: false, curveSegments: 40 });
  };
  const wallGeos = new Map<string, ExtrudeGeometry>();
  const wallGeoOf = (bay: number) => {
    const left = hasEye(bay - 1), right = hasEye(bay);
    const key = `${left}${right}`;
    if (!wallGeos.has(key)) wallGeos.set(key, wallGeoFor(left, right));
    return wallGeos.get(key)!;
  };
  // each pier has a plinth at its foot and a moulding where the arches spring from
  const pier = row.gap - ARC.open;
  const plinth = new BoxGeometry(pier + 0.14, 0.75, ARC.thick + 0.14).translate(row.gap / 2, 0.375 - 0.3, ARC.thick / 2);
  const impost = new BoxGeometry(pier + 0.1, 0.2, ARC.thick + 0.1).translate(row.gap / 2, ARC.spring - 0.1, ARC.thick / 2);
  const walls: Mesh[] = [];
  for (let k = -5; k <= Math.round(P / row.gap) + 5; k++)
    for (const g of [wallGeoOf(k), plinth, impost]) {
      const m = new Mesh(g, wallMat);
      m.userData.bay = k;
      m.frustumCulled = false;
      solidScene.add(m);
      walls.push(m);
    }
  // out of doors: a bright haze, brightest low down
  const outMat = new NodeMaterial();
  outMat.side = DoubleSide;
  outMat.fragmentNode = withNearness(Fn(() => {
    const towards = max(dot(normalize(positionWorld.sub(cameraPosition)), L), 0);
    return vec4(skyAt(positionWorld.y).mul(pow(towards, 6).mul(0.5).add(0.85)), 1);
  })());
  const out = new Mesh(new PlaneGeometry(400, 240), outMat);
  out.position.set(0, 0, -50);
  out.frustumCulled = false;
  solidScene.add(out);

  // ---- the picture's targets: the solid things, then the veil layer by layer, each with how near it is
  const target = () => {
    const t = new RenderTarget(1, 1, { count: 2, type: HalfFloatType, depthBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
    t.textures[1].type = FloatType;
    t.textures[1].format = RedFormat;
    t.textures[1].minFilter = t.textures[1].magFilter = NearestFilter;
    return t;
  };
  const solidTarget = target();
  const layerTargets = Array.from({ length: LAYERS }, target);
  // the floor's mirror image, at half the size: the same again, seen from under the floor
  const mirrorSolid = target();
  const mirrorLayers = Array.from({ length: MIRRORED }, target);
  const airTarget = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
  const sizeTargets = () => {
    const size = renderer.getDrawingBufferSize(new Vector3() as never) as unknown as { x: number; y: number };
    const scale = RES > 0 ? RES : Math.min(1, Math.sqrt(MAX_PIXELS / (size.x * size.y)));
    const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
    for (const t of [solidTarget, ...layerTargets]) t.setSize(w, h);
    for (const t of [mirrorSolid, ...mirrorLayers, airTarget]) t.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
  };
  sizeTargets();

  // ---- the holes and the balls
  // how far a place on the floor is from the middle of the nearest hole
  const holeAt = (p: V3): N => {
    const dx = bayOf(p.x.sub(balls.x), P);
    let d: N = float(1e3);
    for (const z of balls.z) d = min(d, length(vec2(dx, p.z.sub(z))));
    return d;
  };
  // a ball: the floor's marble, polished
  const ballMat = new NodeMaterial();
  ballMat.side = DoubleSide;
  ballMat.fragmentNode = withNearness(Fn(() => {
    const p = positionWorld;
    // (in the floor's mirror image there is no ball under the floor)
    Discard(U.under.greaterThan(0.5).and(p.y.lessThan(0)));
    const n = normalOut();
    const turn = light.turnHere();
    // its veins: the stone seen along the ball's own three axes, each where the ball faces that way
    const o = normalize(normalLocal);
    const w = pow(abs(o), vec3(4));
    const cut = texture(stoneTarget.texture, o.yz.mul(0.07).add(0.31)).mul(w.x).add(texture(stoneTarget.texture, o.zx.mul(0.07).add(0.52)).mul(w.y)).add(texture(stoneTarget.texture, o.xy.mul(0.07).add(0.73)).mul(w.z)).div(w.x.add(w.y).add(w.z));
    const marble = mix(U.floor.mul(cut.g.mul(0.3).add(0.85)), U.vein, saturate(cut.r.mul(0.6)));
    const lit = light.through(p, turn).mul(light.clear(p, turn, true)).mul(sunAt(p.add(n.mul(0.004))));
    const V = normalize(cameraPosition.sub(p));
    // under the floor only what comes down the hole lights it
    const down = smoothstep(-0.5, 0.02, p.y);
    const matte = marble.mul(U.key.mul(lit).mul(max(dot(n, L), 0)).add(ambient(n))).mul(down);
    // polish. The sun's own glint; and the hall, mirrored: what the ball shows of it is worked out, not drawn (the
    // arcade's wall and the bright outdoors through its arches, the floor with its stripes of sun, the dim near side)
    const glint = pow(max(dot(n, normalize(L.add(V))), 0), 180).mul(2.5);
    const R = n.mul(dot(n, V).mul(2)).sub(V);
    const onWall = p.add(R.mul(float(ARC.z).sub(p.z).div(R.z.min(-1e-3))));
    const outdoors = smoothstep(-0.03, 0.03, min(arch(onWall.x, onWall.y), eye(onWall.x, onWall.y))).oneMinus().mul(step(0, onWall.y));
    const wallSeen = mix(U.wall.mul(ambient(vec3(0, 0, 1))), mix(U.outside, U.zenith, smoothstep(0, 0.16, R.y)), outdoors);
    const onFloor = p.add(R.mul(p.y.negate().div(R.y.min(-1e-3))));
    const floorSeen = U.floor.mul(U.key.mul(sunAt(vec3(onFloor.x, 0.01, onFloor.z))).mul(L.y.max(0)).add(ambient(vec3(0, 1, 0))));
    const seen = mix(mix(U.fill, wallSeen, step(R.z, 0)), floorSeen, step(R.y, 0));
    const mirrors = mix(U.polish.mul(0.4), float(0.8), pow(float(1).sub(max(dot(n, V), 0)), 3));
    return vec4(matte.mul(mirrors.mul(0.6).oneMinus()).add(U.key.mul(lit).mul(glint)).add(seen.mul(mirrors).mul(down)), 1);
  })());
  const ballGeo = new SphereGeometry(balls.r, 64, 40);
  // (a ball is drawn in the lap the eye is in and in the ones either side)
  const ballMeshes = balls.z.map(() =>
    [-1, 0, 1].map((lapOff) => {
      const m = new Mesh(ballGeo, ballMat);
      m.userData.lap = lapOff;
      solidScene.add(m);
      return m;
    }),
  );
  // a hole's shaft: the same stone, going dark with depth, sunlit where the sun gets down it
  const shaftMat = new NodeMaterial();
  shaftMat.side = DoubleSide;
  shaftMat.fragmentNode = withNearness(Fn(() => {
    const p = positionWorld;
    const n = normalOut();
    // the sun reaches a place on the shaft's wall if its ray came in through the hole's mouth
    const mouth = p.add(L.mul(p.y.negate().div(L.y.max(0.05))));
    const sun = step(holeAt(mouth), balls.hole).mul(sunAt(vec3(mouth.x, 0.01, mouth.z))).mul(max(dot(n, L), 0));
    const dim = exp(p.y.div(0.3));
    return vec4(U.floor.mul(0.8).mul(U.key.mul(sun).add(ambient(vec3(0, 1, 0)).mul(dim).mul(0.6))), 1);
  })());
  const shaftGeo = new CylinderGeometry(balls.hole, balls.hole, 2, 48, 1, true).translate(0, -1, 0);
  const shafts: Mesh[] = [];
  for (const z of balls.z)
    for (const lapOff of [-1, 0, 1]) {
      const m = new Mesh(shaftGeo, shaftMat);
      m.position.set(balls.x + lapOff * P, 0, z);
      solidScene.add(m);
      shafts.push(m);
    }

  // ---- the floor: polished marble
  const floorMat = new NodeMaterial();
  floorMat.fragmentNode = withNearness(Fn(() => {
    const p = positionWorld;
    // the holes the balls come out of
    const hole = holeAt(p);
    Discard(hole.lessThan(balls.hole));
    const turn = light.turnHere();
    const lit = light.through(p, turn).mul(light.clear(p, turn, OFF.has("soft"))).mul(sunAt(p));
    // slabs 2.5 m square, each cut from somewhere else in the stone (so veins stop at the joints, as they do),
    // the same slabs again every lap
    const slab = vec2(p.x, p.z).div(2.5);
    const which = slab.floor();
    const across = float(P / 2.5);
    const id = which.x.sub(across.mul(which.x.div(across).floor())).mul(131).add(which.y.add(64).mul(71)).toUint();
    const cut = vec2(hash(id), hash(id.add(7))).mul(0.75);
    const stone = texture(stoneTarget.texture, cut.add(slab.fract().mul(0.25)));
    const near = min(slab.fract(), slab.fract().oneMinus()).mul(2.5); // m to the slab's edge
    const joint = smoothstep(0.004, 0.0, min(near.x, near.y));
    const marble = mix(U.floor.mul(stone.g.mul(0.3).add(0.85)), U.vein, saturate(stone.r.mul(0.6)).add(joint.mul(0.25)).min(1));
    // (a hole's lip is a little dark: less of the sky gets to it)
    const lip = smoothstep(balls.hole, balls.hole + 0.05, hole).mul(0.35).add(0.65);
    const matte = marble.mul(U.key.mul(lit).mul(L.y.max(0)).add(ambient(vec3(0, 1, 0)).mul(shaded(lit)).mul(lip)));
    // the mirror image: what is behind the veil's layers there, and they over it
    const back = texture(mirrorSolid.textures[0], screenUV);
    const image = mix(U.hazeColor, back.rgb, back.a).toVar();
    for (let k = MIRRORED - 1; k >= 0; k--) {
      const l = texture(mirrorLayers[k].textures[0], screenUV);
      image.assign(mix(image, l.rgb, l.a));
    }
    // polished stone mirrors little looked at from above and nearly all at a glance
    const cosine = max(dot(normalize(cameraPosition.sub(p)), vec3(0, 1, 0)), 0);
    const mirrors = mix(U.polish, float(1), pow(cosine.oneMinus(), 3));
    return vec4(matte.mul(mirrors.mul(0.6).oneMinus()).add(image.mul(mix(vec3(1), marble.div(U.floor.max(0.01)), 0.35)).mul(mirrors)), 1);
  })());
  // (it ends a little beyond the arcade: through the arches there is sky down to the threshold, not a plain of
  // sunlit floor to the horizon)
  const floorEnd = ARC.z - ARC.thick - look.ledge;
  const floor = new Mesh(new PlaneGeometry(400, 80 - floorEnd), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = (80 + floorEnd) / 2;
  floor.frustumCulled = false;
  solidScene.add(floor);

  // ---- the veil: one grid, drawn once for every layer the eye peels, and again for the floor's image
  const grid = new BufferGeometry();
  {
    const cell = new Float32Array(NX * NY * 2);
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) cell.set([x, y], (y * NX + x) * 2);
    const index = new Uint32Array((NX - 1) * (NY - 1) * 6);
    let o = 0;
    for (let y = 0; y < NY - 1; y++)
      for (let x = 0; x < NX - 1; x++) {
        const a = y * NX + x;
        // the diagonals alternate so the triangles don't lean
        if ((x + y) % 2) index.set([a, a + 1, a + NX, a + 1, a + NX + 1, a + NX], o);
        else index.set([a, a + NX + 1, a + NX, a, a + 1, a + NX + 1], o);
        o += 6;
      }
    grid.setAttribute("position", new BufferAttribute(new Float32Array(NX * NY * 3), 3));
    grid.setAttribute("cell", new BufferAttribute(cell, 2));
    grid.setIndex(new BufferAttribute(index, 1));
  }
  const here = () => ivec2(screenCoordinate.xy);
  const cellOf = () => ivec2(attribute("cell", "vec2"));
  const placed = textureLoad(posTex, cellOf());
  const normalOf = () => varying(textureLoad(norTex, cellOf()).xyz, "vVeilNormal");
  // what a ray of the sun loses crossing the cloth here (in layers crossed square on): more at a slant
  const crossed = () => float(1).div(max(abs(dot(normalize(normalOf()), L)), 0.5));
  light.addVeil(grid, placed.xyz, crossed());
  // one layer of the veil: behind `solid` there is nothing of it, nor in front of the layer `before`
  const veilLayer = (solid: RenderTarget, before: RenderTarget | null) => {
    const m = new NodeMaterial();
    m.side = DoubleSide;
    m.blending = NoBlending;
    m.positionNode = placed.xyz;
    m.fragmentNode = withNearness(Fn(() => {
      const near = nearness();
      Discard(near.lessThan(textureLoad(solid.textures[1], here()).r));
      if (before) Discard(near.greaterThanEqual(textureLoad(before.textures[1], here()).r.mul(1 - 2e-5)));
      const cell = varying(attribute("cell", "vec2"), "vVeilCell");
      const taut = smoothstep(0, U.taut, varying(placed.w, "vVeilTaut"));
      const p = positionWorld;
      const V = normalize(cameraPosition.sub(p));
      const n0 = normalize(normalOf());
      const n = n0.mul(dot(n0, V).sign()); // the side towards the eye
      const nv = abs(dot(n0, V));
      // a thin weave hides more the more it is turned from the eye, and less where it is pulled open; the hem is
      // rolled, and hides most
      const edge = min(min(cell.x, cell.y), min(float(NX - 1).sub(cell.x), float(NY - 1).sub(cell.y)));
      const weave = mix(U.hem, U.opacity.mul(taut.mul(U.thin).oneMinus()), smoothstep(0.6, 1.6, edge));
      const alpha = float(1).sub(pow(float(1).sub(weave), float(1).div(nv.max(0.2))));
      const turn = light.turnHere();
      const own = crossed();
      const sun = EYES === "none" ? sunAt(p) : throughArcade(p, "arches").add(throughArcade(p, "eyes").mul(U.beamOnVeil)).mul(pastBalls(p));
      const lit = light.through(p, turn, own).mul(light.clear(p, turn, true)).mul(sun);
      const facing = dot(n, L);
      // the sun off the lit side; and from the far side through the cloth, coloured by it as by every fold before
      const off = U.cloth.mul(max(facing, 0)).mul(U.reflect);
      const through = pow(U.through, vec3(own)).mul(max(facing.negate(), 0).pow(0.6)).mul(U.transmit).mul(taut.mul(0.35).add(1));
      const fuzz = pow(float(1).sub(nv), 3).mul(U.sheen);
      const half = normalize(L.add(V));
      const shine = pow(max(dot(n, half), 0), U.gloss).mul(U.shine).mul(max(facing, 0).sign());
      // out of the sun it is lit from all round, and from both sides: what falls on the far side comes through it
      // too, so in a pier's shade it is still a white cloth, lighter than the wall behind it
      const around = ambient(n).add(ambient(n.negate()).mul(U.back));
      const c = U.key.mul(lit).mul(off.add(through).add(shine)).add(U.cloth.mul(around)).mul(fuzz.add(1));
      return vec4(c, alpha);
    })());
    const mesh = new Mesh(grid, m);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    return scene;
  };
  const layerScenes = layerTargets.map((_, k) => veilLayer(solidTarget, k ? layerTargets[k - 1] : null));
  const mirrorScenes = mirrorLayers.map((_, k) => veilLayer(mirrorSolid, k ? mirrorLayers[k - 1] : null));

  // ---- the air: along each line of sight, how much sun the dust on it catches, and how much it hides
  const airMat = new NodeMaterial();
  airMat.fragmentNode = Fn(() => {
    const ray = U.ahead.add(U.right.mul(screenUV.x.mul(2).sub(1))).add(U.up.mul(screenUV.y.mul(-2).add(1))).toVar();
    const reach = float(1).div(texture(solidTarget.textures[1], screenUV).r.max(1 / 60)).toVar(); // how far ahead the line of sight ends
    const long = length(ray);
    // the hall's part of it, up to the arcade's far face: there the sun comes in shafts, and has to be looked for
    // step by step. Beyond is out of doors, sunlit all the way, and summed in one go
    const toWall = float(ARC.z - ARC.thick).sub(U.eye.z).div(ray.z.min(-1e-4));
    const indoors = min(reach, mix(reach, toWall, step(ray.z, -1e-4))).toVar();
    const STEPS = 16;
    const jitter = hash(screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(1319)).toUint());
    // dust throws most of what it catches onwards, so a shaft is brightest looked up towards the sun
    const towards = dot(ray.div(long), L);
    const g = 0.62;
    const onward = float(1 - g * g).div(pow(float(1 + g * g).sub(towards.mul(2 * g)), 1.5)).mul(0.25);
    const thick = U.haze.mul(long); // how much the air hides, for each metre ahead
    const sum = float(0).toVar();
    for (let i = 0; i < STEPS; i++) {
      const z = indoors.mul(float(i).add(jitter).div(STEPS));
      const p = U.eye.add(ray.mul(z));
      // (a round window's beam is too thin for steps this long: it is summed on its own, below)
      const sun = throughArcade(p, "arches").mul(pastBalls(p)).toVar();
      // (the veil and the statues are only asked about where the arcade lets the sun in at all)
      If(sun.greaterThan(0.004), () => {
        sun.mulAssign(light.throughAir(p).mul(light.clearAir(p)));
      });
      sum.addAssign(sun.mul(exp(thick.mul(z).negate())));
    }
    const inHall = sum.mul(indoors.div(STEPS)).mul(thick).toVar();
    // the beam from a round window, exactly: taken back along the sun's way to the middle of the wall, a line of
    // sight is a straight line there too, and the beam is all that lands in the leaf two circles share (taken
    // for an ellipse). So where the line of sight is in the beam is two roots, and what the dust there throws
    // is its length in between; three looks along it say what of it the veil, the statues and the balls leave
    if (EYES !== "none") {
      const zc = ARC.z - ARC.thick / 2;
      const k = L.xy.div(L.z.min(-0.02));
      const shift = length(k).mul(ARC.thick);
      const narrow = normalize(k), wide = vec2(narrow.y.negate(), narrow.x);
      const a = float(ARC.eye).sub(shift.mul(0.5)).max(0.01), b = sqrt(float(ARC.eye * ARC.eye).sub(shift.mul(shift).mul(0.25)).max(1e-4));
      const u1 = ray.xy.sub(k.mul(ray.z));
      const p1 = vec2(dot(u1, narrow).div(a), dot(u1, wide).div(b));
      // (the beam begins at the wall)
      const toMiddle = mix(float(1e3), float(zc).sub(U.eye.z).div(ray.z.min(-1e-4)), step(ray.z, -1e-4));
      for (const m of [-1, 0, 1]) {
        const u0 = U.eye.xy.add(k.mul(float(zc).sub(U.eye.z))).sub(vec2(U.beamX.add(m * eyeEvery), ARC.eyeY));
        const p0 = vec2(dot(u0, narrow).div(a), dot(u0, wide).div(b));
        const A = dot(p1, p1).max(1e-6), B = dot(p0, p1), C = dot(p0, p0).sub(1);
        const disc = B.mul(B).sub(A.mul(C));
        If(disc.greaterThan(0), () => {
          const root = sqrt(disc);
          const lo = B.negate().sub(root).div(A).max(0), hi = B.negate().add(root).div(A).min(reach).min(toMiddle);
          If(hi.greaterThan(lo), () => {
            const kept = float(0).toVar();
            for (let i = 0; i < 3; i++) {
              const p = U.eye.add(ray.mul(mix(lo, hi, float(i).add(jitter).div(3))));
              kept.addAssign(light.throughAir(p).mul(light.clearAir(p)).mul(pastBalls(p)));
            }
            inHall.addAssign(kept.div(3).mul(hi.sub(lo)).mul(thick).mul(exp(thick.mul(lo.add(hi)).mul(-0.5))).mul(U.beam).mul(step(shift, ARC.eye * 2)));
          });
        });
      }
    }
    const beyond = exp(thick.mul(indoors).negate()).sub(exp(thick.mul(reach).negate()));
    const kept = exp(thick.mul(reach).negate());
    return vec4(U.key.mul(inHall.add(beyond.mul(U.outsideSun))).mul(onward).mul(U.shafts).add(U.hazeColor.mul(kept.oneMinus())), kept);
  })();
  const air = new QuadMesh(airMat);

  // ---- the picture: the layers over the solid things, the air over all, then the finish
  const picture = Fn(() => {
    const solid = texture(solidTarget.textures[0], screenUV);
    const c = mix(U.outside, solid.rgb, solid.a).toVar();
    for (let k = LAYERS - 1; k >= 0; k--) {
      const l = texture(layerTargets[k].textures[0], screenUV);
      c.assign(mix(c, l.rgb, l.a));
    }
    // (the air was drawn at half size and with a different start to every pixel's steps: four reads spread that)
    const px = vec2(1).div(vec2(airTarget.width, airTarget.height));
    const a = texture(airTarget.texture, screenUV.add(px.mul(vec2(0.75, 0.25))))
      .add(texture(airTarget.texture, screenUV.add(px.mul(vec2(-0.25, 0.75)))))
      .add(texture(airTarget.texture, screenUV.add(px.mul(vec2(-0.75, -0.25)))))
      .add(texture(airTarget.texture, screenUV.add(px.mul(vec2(0.25, -0.75)))))
      .mul(0.25);
    return OFF.has("air") ? vec4(c, 1) : vec4(c.mul(a.a).add(a.rgb), 1);
  })();
  const glow = bloom(picture, look.bloom, 0.6, look.bloomThreshold);
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputNode = Fn(() => {
    const dark = float(1).sub(U.vignette.mul(smoothstep(0.3, 1.05, length(screenUV.sub(0.5).mul(vec2(1.1, 1.3))))));
    const noise = hash(screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(3571)).add(U.tick.mul(7919)).toUint()).sub(0.5);
    // more contrast, about a middle grey: darks deeper, lights (which the tone mapping then rolls off) higher
    const lit = (OFF.has("bloom") ? picture.rgb : picture.rgb.add(glow.rgb)).max(0);
    // (by its brightness, so colours keep their hue and do not go more vivid)
    const firm = lit.mul(pow(dot(lit, vec3(0.2126, 0.7152, 0.0722)).div(0.18).max(1e-4), U.contrast.sub(1)));
    const graded = firm.mul(dark).mul(noise.mul(U.film).mul(4).add(1));
    // "soft": the shape of Khronos' neutral curve (a straight line, then a hyperbola leaving it at the same slope,
    // worked on the brightest channel so hues hold, paling towards white as it bends), but bending from much lower
    // and reaching white much later. Neutral's bend is from 0.76 and squeezes all the sunlit stone (1 to 2.5 here)
    // into the last few shades before white
    const x = graded.mul(U.exposure);
    const peak = max(x.r, max(x.g, x.b)).max(1e-5);
    const top = U.bendFrom.oneMinus().pow2().div(U.whiteAt.sub(1)).add(1); // where the hyperbola levels off: so that whiteAt comes to 1
    const bent = top.sub(top.sub(U.bendFrom).pow2().div(peak.add(top).sub(U.bendFrom.mul(2))));
    const shown = select(peak.greaterThan(U.bendFrom), bent, peak).min(1);
    const pale = float(1).sub(float(1).div(peak.sub(shown).mul(0.15).add(1)));
    const soft = mix(x.mul(shown.div(peak)), vec3(shown), pale);
    return vec4(select(U.ownTone.greaterThan(0.5), soft, graded), 1);
  })();

  // (soft is worked out above, so the renderer is asked for none)
  const TONES: Record<string, number> = { soft: NoToneMapping, neutral: NeutralToneMapping, agx: AgXToneMapping, aces: ACESFilmicToneMapping, linear: LinearToneMapping };
  const refresh = () => {
    renderer.toneMappingExposure = look.exposure;
    const tone = TONES[look.tone] ?? NoToneMapping;
    U.ownTone.value = tone === NoToneMapping ? 1 : 0;
    if (renderer.toneMapping !== tone) {
      renderer.toneMapping = tone as typeof renderer.toneMapping;
      pipeline.needsUpdate = true;
    }
    const tint = (to: Vector3, c: string, by = 1) => {
      const k = new Color(c);
      to.set(k.r * by, k.g * by, k.b * by);
    };
    tint(U.key.value, look.keyColor, look.key);
    tint(U.sky.value, look.sky, look.ambient);
    tint(U.ground.value, look.ground, look.ambient);
    tint(U.fill.value, look.fill, look.ambient * 1.5);
    tint(U.cloth.value, look.cloth);
    tint(U.through.value, look.through);
    tint(U.stone.value, look.stone);
    tint(U.wall.value, look.wall);
    tint(U.floor.value, look.floor);
    tint(U.vein.value, look.vein);
    tint(U.outside.value, look.outside, look.outsideGlow);
    tint(U.zenith.value, look.zenith, look.outsideGlow);
    tint(U.below.value, look.below, look.outsideGlow);
    tint(U.hazeColor.value, look.hazeColor);
    // (red gets furthest through marble, blue hardly at all: what comes through is gold)
    U.marrow.value.set(look.marrow, look.marrow * 0.74, look.marrow * 0.4);
    for (const k of ["opacity", "hem", "thin", "taut", "reflect", "transmit", "back", "outsideSun", "sheen", "shine", "gloss", "occlude", "crease", "glow", "polish", "contrast", "exposure", "bendFrom", "whiteAt", "haze", "shafts", "beam", "beamOnVeil", "vignette", "film"] as const) U[k].value = look[k];
    // what the sun loses to a layer of the veil: its colour's share, and a share of all of it besides
    const t = U.through.value;
    light.U.takes.value.set(-Math.log(t.x * (1 - look.keeps)), -Math.log(t.y * (1 - look.keeps)), -Math.log(t.z * (1 - look.keeps)));
    light.U.wide.value = look.wide;
    const az = (look.keyAzimuth * Math.PI) / 180, el = (look.keyElevation * Math.PI) / 180;
    const dir = light.U.dir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    // the arches stand where the sun through them falls on the statues
    U.openAt.value = dir.z < -0.02 ? (dir.x / dir.z) * ARC.z : 0;
    for (const m of walls) m.position.set(U.openAt.value + m.userData.bay * row.gap, 0, ARC.z - ARC.thick);
    statues.forEach((s, k) => {
      const was = U.sunIn[k].value.clone();
      const now = U.sunIn[k].value.set(Math.cos(s.turn) * dir.x - Math.sin(s.turn) * dir.z, dir.y, Math.sin(s.turn) * dir.x + Math.cos(s.turn) * dir.z);
      // (the sun has moved: the stone it crosses to each vertex is counted again)
      if (was.distanceTo(now) > 1e-6) bakeStone(s.geometry, s.field, s.scale, now.toArray());
    });
    glow.strength.value = look.bloom;
    glow.threshold.value = look.bloomThreshold;
    light.redraw();
  };
  refresh();

  // ---- the laps (run.ts), and the eye, which keeps beside the veil; all is drawn in the lap's own frame, which
  // jumps back a lap's length each lap
  const state = { hold: -1, frame: 0, g: 0 };
  const ctl = { manual: false, follow: true };
  let lastLap = 0, lastX = 0;
  const subject = (f: number) => lap.xAt(f + 1) - look.behind;
  const pose = (g: number) => {
    const j = Math.floor(g / F), f = g - j * F;
    run.bring(f + 1);
    const x = subject(f);
    if (j !== lastLap) {
      // a new lap: everything is back a lap's length, and the eye goes back with it
      const back = (lastLap - j) * P;
      lastX += back;
      camera.position.x += back;
      controls.target.x += back;
    }
    if (ctl.follow) {
      camera.position.x += x - lastX;
      controls.target.x += x - lastX;
    }
    lastX = x;
    lastLap = j;
    balls.z.forEach((_, i) => {
      const at = lap.ballAt(i, f + 1);
      U.balls[i].value.set(at[0], at[1], at[2], balls.on ? balls.r : 0);
      // it turns as it flies (a turn and a bit from hole to hole)
      const s = (f + 1 - lap.throws[i].top) * lap.dt;
      for (const m of ballMeshes[i]) {
        m.position.set(at[0] + m.userData.lap * P, at[1], at[2]);
        m.rotation.set(1.9 * s + i, 0.4 * i, 1.3 * s);
        m.visible = balls.on && at[1] > -balls.r - 0.4;
      }
    });
  };
  const frameUp = () => {
    const yaw = (look.yaw * Math.PI) / 180, pitch = (look.pitch * Math.PI) / 180;
    controls.target.set(lastX, look.height, look.z);
    camera.position.set(lastX + look.distance * Math.sin(yaw) * Math.cos(pitch), look.height + look.distance * Math.sin(pitch), look.z + look.distance * Math.cos(yaw) * Math.cos(pitch));
    camera.fov = look.fov;
    camera.updateProjectionMatrix();
  };
  lastX = subject(0);
  // a view of one's own, kept in this browser (see "keep this view" below): the eye as the look's numbers, which
  // say where it is from the veil, so they hold at any moment of the lap
  const KEPT = "veil-hall-eye";
  type Eye = Pick<typeof look, "yaw" | "pitch" | "distance" | "height" | "behind" | "z" | "fov">;
  const eyeOf = (l: Eye): Eye => ({ yaw: l.yaw, pitch: l.pitch, distance: l.distance, height: l.height, behind: l.behind, z: l.z, fov: l.fov });
  const eye0 = eyeOf(look);
  const eyeNow = (): Eye => {
    const d = camera.position.clone().sub(controls.target);
    return { yaw: +((Math.atan2(d.x, d.z) * 180) / Math.PI).toFixed(2), pitch: +((Math.asin(d.y / d.length()) * 180) / Math.PI).toFixed(2), distance: +d.length().toFixed(3), height: +controls.target.y.toFixed(3), behind: +(look.behind + lastX - controls.target.x).toFixed(3), z: +controls.target.z.toFixed(3), fov: look.fov };
  };
  const eyeTo = (e: Eye) => {
    lastX += look.behind - e.behind; // what it follows is that much further back
    Object.assign(look, e);
    frameUp();
  };
  const eyeKept = (): Eye | null => {
    try {
      const e = JSON.parse(localStorage.getItem(KEPT) ?? "null");
      return e && Object.keys(eye0).every((k) => Number.isFinite(e[k])) ? eyeOf(e) : null;
    } catch {
      return null;
    }
  };
  eyeTo(query.has("eye0") ? eye0 : (eyeKept() ?? eye0));

  const gui = new GUI({ title: "veil" });
  gui.close();
  const lg = gui.addFolder("sun").close();
  lg.add(look, "exposure", 0.2, 3, 0.01);
  lg.add(look, "tone", ["soft", "neutral", "agx", "aces", "linear"]);
  lg.add(look, "bendFrom", 0.05, 0.9, 0.01).name("soft: bends from");
  lg.add(look, "whiteAt", 1.5, 12, 0.1).name("soft: white at");
  lg.add(look, "contrast", 0.7, 1.8, 0.01);
  lg.add(look, "key", 0, 20, 0.05);
  lg.addColor(look, "keyColor");
  lg.add(look, "keyAzimuth", -180, 180, 1);
  lg.add(look, "keyElevation", 5, 89, 1);
  lg.add(look, "wide", 0, 0.2, 0.002);
  lg.add(look, "ambient", 0, 3, 0.01);
  lg.addColor(look, "sky");
  lg.addColor(look, "ground");
  lg.addColor(look, "fill");
  lg.add(look, "occlude", 0, 1, 0.01);
  const vg = gui.addFolder("veil").close();
  vg.addColor(look, "cloth");
  vg.add(look, "opacity", 0.02, 1, 0.01);
  vg.add(look, "hem", 0, 1, 0.01);
  vg.add(look, "thin", 0, 1, 0.01).name("thinner where taut");
  vg.add(look, "taut", 0.0005, 0.03, 0.0005);
  vg.add(look, "reflect", 0, 1.5, 0.01);
  vg.add(look, "transmit", 0, 3, 0.01);
  vg.addColor(look, "through");
  vg.add(look, "keeps", 0, 0.9, 0.01);
  vg.add(look, "back", 0, 2, 0.01).name("lit from behind");
  vg.add(look, "sheen", 0, 2, 0.01);
  vg.add(look, "shine", 0, 1, 0.01);
  vg.add(look, "gloss", 2, 80, 1);
  const sg = gui.addFolder("marble").close();
  sg.addColor(look, "stone");
  sg.add(look, "glow", 0, 2, 0.01);
  sg.add(look, "marrow", 0.005, 0.3, 0.005);
  sg.add(look, "crease", 0, 2, 0.01).name("folds lose light");
  const hg = gui.addFolder("hall").close();
  hg.addColor(look, "wall");
  hg.addColor(look, "floor");
  hg.addColor(look, "vein");
  hg.add(look, "polish", 0, 1, 0.01);
  hg.addColor(look, "outside");
  hg.addColor(look, "zenith").name("sky above");
  hg.addColor(look, "below").name("and under the horizon");
  hg.add(look, "outsideGlow", 0, 10, 0.05);
  hg.add(look, "outsideSun", 0, 1, 0.01).name("sun in the air outside");
  hg.add(look, "haze", 0, 0.15, 0.001);
  hg.add(look, "shafts", 0, 5, 0.01);
  hg.add(look, "beam", 0, 20, 0.1).name("round window's beam");
  hg.add(look, "beamOnVeil", 0, 10, 0.1).name("and on the veil");
  hg.addColor(look, "hazeColor");
  hg.add(look, "bloom", 0, 2, 0.01);
  hg.add(look, "bloomThreshold", 0, 4, 0.01);
  hg.add(look, "vignette", 0, 1, 0.01);
  hg.add(look, "film", 0, 0.1, 0.001);
  const eg = gui.addFolder("eye").close();
  eg.add(look, "fov", 10, 70, 1).onChange(frameUp);
  eg.add(look, "yaw", -180, 180, 1).onChange(frameUp);
  eg.add(look, "pitch", -30, 80, 1).onChange(frameUp);
  eg.add(look, "distance", 1, 30, 0.1).onChange(frameUp);
  eg.add(look, "height", 0, 3, 0.01).onChange(frameUp);
  eg.add(look, "behind", -2, 4, 0.05);
  eg.add(ctl, "follow");
  const shown = () => eg.controllersRecursive().forEach((c) => c.updateDisplay());
  const eyeDo = {
    keep: () => {
      const e = eyeNow();
      eyeTo(e); // (the sliders then say what was kept)
      localStorage.setItem(KEPT, JSON.stringify(e));
      console.log("veil: eye", JSON.stringify(e));
      navigator.clipboard?.writeText(JSON.stringify(e)).catch(() => {});
      shown();
    },
    back: () => (eyeTo(eyeKept() ?? eye0), shown()),
    forget: () => (localStorage.removeItem(KEPT), eyeTo(eye0), shown()),
  };
  eg.add(eyeDo, "keep").name("keep this view (c)");
  eg.add(eyeDo, "back").name("back to the kept view (v)");
  eg.add(eyeDo, "forget").name("forget it: the page's own");
  // (the lap is flown again from its start when the balls come or go)
  hg.add(balls, "on").name("balls").onChange(() => (run.state.age = -1));
  gui.onChange(refresh);

  // c: the view is kept (in this browser: it is the view the page opens with from then on), and goes to the console
  // and the clipboard as the look's numbers; v: back to it
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "c") eyeDo.keep();
    if (e.key === "v") eyeDo.back();
  });

  // (the panel on the page but folded, the frame meter only with `?gui`, which opens the panel too; G hides and
  // shows both; none of it in `?clean`)
  const showPanel = query.has("gui") && !query.has("clean");
  if (query.has("clean")) {
    gui.hide();
    document.getElementById("pages")?.remove();
  } else if (!showPanel) gui.close();
  const stats = new Stats();
  stats.dom.id = "stats";
  if (!showPanel) stats.dom.style.display = "none";
  if (!query.has("clean")) document.body.appendChild(stats.dom);
  window.addEventListener("keydown", (e) => {
    if (e.key !== "g" || e.target instanceof HTMLInputElement || query.has("clean")) return;
    const hidden = gui._hidden;
    if (hidden) gui.show();
    else gui.hide();
    stats.dom.style.display = hidden ? "" : "none";
  });

  // the eye under the floor, looking up: the same picture turned over
  const under = new PerspectiveCamera();
  under.matrixAutoUpdate = false;
  under.matrixWorldAutoUpdate = false;
  const over = new Matrix4().makeScale(1, -1, 1);
  const across = new Vector3(), upward = new Vector3();

  // a frame's drawing, in its parts (tools/time.mjs times each on its own)
  const steps = {
    light: () => {
      light.U.centre.value.set(controls.target.x, 1.4, 0);
      light.render(renderer);
      renderer.setClearColor(0x000000, 0);
    },
    mirror: () => {
      under.fov = camera.fov;
      under.aspect = camera.aspect;
      under.near = camera.near;
      under.far = camera.far;
      under.updateProjectionMatrix();
      under.matrixWorld.multiplyMatrices(over, camera.matrixWorld);
      under.matrixWorldInverse.copy(under.matrixWorld).invert();
      if (OFF.has("mirror")) return;
      floor.visible = false;
      for (const m of shafts) m.visible = false;
      U.under.value = 1;
      renderer.setRenderTarget(mirrorSolid);
      renderer.render(solidScene, under);
      for (let k = 0; k < MIRRORED; k++) {
        renderer.setRenderTarget(mirrorLayers[k]);
        renderer.render(mirrorScenes[k], under);
      }
      floor.visible = true;
      for (const m of shafts) m.visible = true;
      U.under.value = 0;
    },
    solid: () => {
      renderer.setRenderTarget(solidTarget);
      renderer.render(solidScene, camera);
    },
    layers: () => {
      for (let k = 0; k < LAYERS; k++) {
        renderer.setRenderTarget(layerTargets[k]);
        renderer.render(layerScenes[k], camera);
      }
    },
    air: () => {
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      U.eye.value.copy(camera.position);
      camera.getWorldDirection(U.ahead.value);
      across.setFromMatrixColumn(camera.matrixWorld, 0);
      upward.setFromMatrixColumn(camera.matrixWorld, 1);
      U.right.value.copy(across).multiplyScalar(tan * camera.aspect);
      U.up.value.copy(upward).multiplyScalar(tan);
      // the round window whose beam crosses the veil's way nearest where the eye looks (and the ones either side)
      const first = U.openAt.value + eyeFrom;
      const across0 = (light.U.dir.value.x / Math.min(light.U.dir.value.z, -0.02)) * ARC.z;
      U.beamX.value = first + eyeEvery * Math.round((controls.target.x + across0 - first) / eyeEvery);
      if (OFF.has("air")) return;
      renderer.setRenderTarget(airTarget);
      air.render(renderer);
    },
    finish: () => {
      renderer.setRenderTarget(null);
      pipeline.render();
    },
  };
  const draw = () => {
    U.tick.value = (U.tick.value + 1) % 4096;
    controls.update();
    // (the floor stops the eye going under it)
    camera.position.y = Math.max(camera.position.y, 0.08);
    camera.updateMatrixWorld();
    for (const step of Object.values(steps)) step();
    stats.update();
    state.frame++;
  };

  Object.assign(window, { __veil: { renderer, camera, controls, look, cloth, show, balls, lap, F, state, ctl, refresh, frameUp, run, light, pose, draw, steps, sim: run.sim } });

  // a frame of the veil is a sixtieth of a second, whatever the screen's own rate
  let last = performance.now(), owed = 0;
  wrap.render = ({ recording }) => {
    if (ctl.manual) {
      // a test is driving
    } else if (state.hold >= 0) {
      pose(Math.round(state.hold * F) % F);
    } else if (recording) {
      pose(state.g++);
    } else {
      const now = performance.now();
      owed = Math.min(owed + now - last, 50);
      last = now;
      if (owed < 1000 / 60 - 1.5) return;
      owed = Math.max(0, owed - 1000 / 60);
      pose(state.g++);
    }
    draw();
    unveil(run.device);
  };
  wrap.resize = ({ width, height }) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    sizeTargets();
  };
  wrap.unload = () => renderer.dispose();
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: window.devicePixelRatio,
  animate: true,
  duration: 20_000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch, settings);
