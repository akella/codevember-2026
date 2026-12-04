// Veil. A sheet of chiffon comes down a row of statues on the wind, slides over one, flies on to the next. Real
// cloth on the GPU (veil.wgsl), slowed down. It lets light through and is seen through: the eye's view is peeled
// front to back, layer by layer of cloth, and the key light keeps count of how much cloth it has passed (light.ts).
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { unveil } from "./loader.ts";
import { fetchPacked, unpackField, unpackMesh, unpackStart } from "./packed.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import {
  Discard,
  Fn,
  abs,
  attribute,
  cameraPosition,
  dot,
  float,
  hash,
  ivec2,
  length,
  max,
  min,
  mix,
  normalWorld,
  normalize,
  outputStruct,
  positionView,
  positionWorld,
  pow,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture,
  textureLoad,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NeutralToneMapping,
  NoBlending,
  NodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  RedFormat,
  RenderPipeline,
  RenderTarget,
  Scene,
  StorageTexture,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { createLight } from "./light.ts";
import { makeLap, row, show } from "./show.ts";
import type { Field, Standing } from "./sim.ts";
import { cloth, fieldTextures, startTextures, VeilSim } from "./sim.ts";

type V3 = Node<"vec3">;
type N = Node<"float">;

const query = new URLSearchParams(location.search);
if (query.has("n")) {
  cloth.nx = Number(query.get("n"));
  cloth.ny = Math.round((cloth.nx * 0.75) / 4) * 4;
}
const LAYERS = Number(query.get("layers") ?? 4); // of cloth the eye sees through, front to back
// the picture is drawn at most this many pixels big, and stretched to the screen (?res= sets the scale outright)
const MAX_PIXELS = Number(query.get("pixels") ?? 6.5e6);
const RES = query.has("res") ? Number(query.get("res")) : 0;

const look = {
  // the light
  exposure: 0.85,
  key: 2.6,
  keyColor: "#fff3e4",
  keyAzimuth: -60, // from the eye's left
  keyElevation: 40,
  sky: "#aab0b8", // the light from all round, from above
  ground: "#8d8478", // and from below
  ambient: 0.45,
  occlude: 0.6, // how much of the light from all round is lost where the key is
  wide: 0.14, // the key's size: how soft the statues' shadows are
  // the veil
  cloth: "#f6f3ee",
  opacity: 0.2, // of one layer, seen square on
  hem: 0.9,
  reflect: 0.75, // of the key, off the lit side
  transmit: 0.55, // and through to the other
  sheen: 0.35,
  shine: 0.12, // silk's highlight
  gloss: 14, // and how tight it is
  keeps: 1.2, // how much of the key one layer holds back
  warm: 0.15, // and how much more of the blue than the red
  // the statues and the room
  stone: "#c9c4bb",
  back: "#9d978d",
  backEdge: "#6f6a61",
  shade: 0.38, // how dark a full shadow on the floor is
  vignette: 0.25,
  film: 0.012,
  // the eye: it keeps `behind` the guides (where the middle of the veil is), looking at `height`
  behind: 1.1,
  height: 1.7,
  yaw: -20, // round the veil from square on; < 0 looks back the way it came
  pitch: 4,
  distance: 5,
  fov: 30,
};

const storageTexture = (w: number, h: number) => {
  const t = new StorageTexture(w, h);
  t.format = RGBAFormat;
  t.type = FloatType;
  t.minFilter = t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  return t;
};

// the statues there are, and the row made of them (?row=venus,neptune: any of them, in any order, up to three kinds)
const CAST: Record<string, { turn: number; height: number }> = {
  venus: { turn: 0, height: 2.12 },
  neptune: { turn: -1.0, height: 2.12 }, // turned to face the wind, his trident on the far side
  face: { turn: 0.3, height: 1.7 }, // the front of a head, a piece of a colossus: lower than the others, so the veil comes down over all of it, and turned from the key so the light rakes across it
};
const ROW = (query.get("row") ?? "venus,neptune").split(",").filter((n) => n in CAST).slice(0, 3);
row.period = row.gap * ROW.length;
const STATUES = ROW.map((name, k) => ({ name, x: k * row.gap, z: 0, turn: CAST[name].turn, height: CAST[name].height }));

async function loadStatue(name: string) {
  const [meta, mesh, sdf] = await Promise.all([fetch(`./${name}.json`).then((r) => r.json()), fetchPacked(`./${name}.meshz`), fetchPacked(`./${name}.sdfz`)]);
  if (!mesh || !sdf) throw new Error(`veil: ${name} is not there`);
  const V = meta.vertices as number, I = meta.indices as number;
  const { quant: q, index } = unpackMesh(mesh, V, I);
  const position = new Float32Array(V * 3);
  for (let i = 0; i < V * 3; i++) position[i] = meta.lo[i % 3] + (q[i] / 65535) * (meta.hi[i % 3] - meta.lo[i % 3]);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  const field: Field = { data: unpackField(sdf, meta.field.dims), dims: meta.field.dims, corner: meta.field.corner, cell: meta.field.cell };
  return { geometry, field, tall: meta.hi[1] as number };
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  renderer.toneMapping = NeutralToneMapping;
  await renderer.init();
  const backend = renderer.backend as unknown as { device?: GPUDevice; get(t: unknown): { texture: GPUTexture } };
  if (!backend.device) throw new Error("the veil needs WebGPU");
  const device = backend.device;

  const camera = new PerspectiveCamera(look.fov, width / height, 0.1, 120);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;

  const statues = await Promise.all(STATUES.map((s) => loadStatue(s.name)));
  // each is scaled to the height it is to stand
  const sized = STATUES.map((s, k) => ({ ...s, scale: s.height / statues[k].tall }));
  const standing: Standing[] = sized.map((s) => ({ at: [s.x, 0, s.z], scale: s.scale, turn: s.turn, on: true }));

  // ---- the sims: the veil, and one more that keeps the state every lap starts from
  const NX = cloth.nx, NY = cloth.ny;
  const fields = statues.map((s) => s.field);
  const volumes = fieldTextures(device, fields);
  const start = startTextures(device, NX, NY);
  const posTex = storageTexture(NX, NY), norTex = storageTexture(NX, NY);
  renderer.initTexture(posTex);
  renderer.initTexture(norTex);
  const sim = new VeilSim(device, cloth, backend.get(posTex).texture, backend.get(norTex).texture, fields, volumes, start);
  const canon = new VeilSim(device, cloth, backend.get(posTex).texture, backend.get(norTex).texture, fields, volumes, start);
  const veil = { sim, posTex, norTex, meshes: [] as Mesh[], age: -1 };
  const lap = makeLap(NX, NY, canon.width);
  const F = lap.frames, P = row.period;
  const drive = (f: number, drawn = 1, drawnNext = drawn) => ({ leads: lap.leads(f, drawn, drawnNext), statues: standing, period: P, lap: lap.seconds, bear: lap.bear(f) });

  // ---- the light
  const light = createLight({ period: row.period, kinds: STATUES.length });
  const U = {
    key: uniform(new Vector3()),
    sky: uniform(new Vector3()),
    ground: uniform(new Vector3()),
    cloth: uniform(new Vector3()),
    stone: uniform(new Vector3()),
    back: uniform(new Vector3()),
    backEdge: uniform(new Vector3()),
    opacity: uniform(look.opacity),
    hem: uniform(look.hem),
    reflect: uniform(look.reflect),
    transmit: uniform(look.transmit),
    sheen: uniform(look.sheen),
    shine: uniform(look.shine),
    gloss: uniform(look.gloss),
    occlude: uniform(look.occlude),
    stoneAmbient: uniform(1.5),
    keeps: uniform(look.keeps),
    shade: uniform(look.shade),
    vignette: uniform(look.vignette),
    film: uniform(look.film),
    tick: uniform(0),
  };
  const L = light.U.dir;
  const ambient = (n: V3): V3 => mix(U.ground, U.sky, n.y.mul(0.5).add(0.5));
  // the light from all round is cut too where the key is: what stands in the key's way stands in some of the sky's
  const shaded = (lit: V3): N => mix(float(1), dot(lit, vec3(0.3, 0.5, 0.2)), U.occlude);
  const backdrop = (): V3 => mix(U.back, U.backEdge, smoothstep(0.1, 1.0, length(screenUV.sub(vec2(0.5, 0.45)).mul(vec2(1.25, 1.5)))));
  // 1 / distance in front of the eye: 0 is "nothing here", so an empty picture is infinitely far
  const nearness = () => float(1).div(positionView.z.negate());

  // ---- the row: statues and the floor
  const solidScene = new Scene();
  const stoneMat = new NodeMaterial();
  // (a material here writes two things, its colour and its nearness: the struct is made outside the function)
  const withNearness = (colour: Node) => outputStruct(colour, vec4(nearness(), 0, 0, 1));
  stoneMat.fragmentNode = withNearness(Fn(() => {
    const n = normalize(normalWorld);
    const turn = light.turnHere();
    const lit = light.through(positionWorld, turn).mul(light.clear(positionWorld.add(n.mul(0.004)), turn));
    const facing = dot(n, L);
    // stone is lit a little round the corner (marble lets light in), and the floor throws some back up
    const c = U.stone.mul(U.key.mul(lit).mul(max(facing.add(0.35).div(1.35), 0)).add(ambient(n).mul(shaded(lit)).mul(U.stoneAmbient)));
    return vec4(c, 1);
  })());
  const statueMeshes: Mesh[][] = sized.map((s, k) => {
    statues[k].geometry.computeBoundingSphere();
    const shadow = light.addSolid(k, statues[k].geometry);
    for (const m of [shadow]) {
      m.position.set(s.x, 0, s.z);
      m.rotation.y = s.turn;
      m.scale.setScalar(s.scale);
    }
    light.U.solidAt[k].value.set(s.x, s.height / 2, s.z);
    // three periods of the row are drawn: the one the camera is in and its neighbours
    return [-1, 0, 1].map((p) => {
      const m = new Mesh(statues[k].geometry, stoneMat);
      m.position.set(s.x + p * row.period, 0, s.z);
      m.rotation.y = s.turn;
      m.scale.setScalar(s.scale);
      solidScene.add(m);
      return m;
    });
  });
  const floorMat = new NodeMaterial();
  floorMat.fragmentNode = withNearness(Fn(() => {
    const turn = light.turnHere();
    const lit = light.through(positionWorld, turn).mul(light.clear(positionWorld, turn));
    // a paper sweep: the floor is the backdrop, and only shadows tell it from the wall
    const far = smoothstep(9, 26, length(positionWorld.sub(cameraPosition)));
    const c = backdrop().mul(mix(mix(vec3(1).sub(U.shade), vec3(1), lit), vec3(1), far));
    return vec4(c, 1);
  })());
  const floor = new Mesh(new PlaneGeometry(120, 60), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.frustumCulled = false;
  solidScene.add(floor);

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
  const sizeTargets = () => {
    const size = renderer.getDrawingBufferSize(new Vector3() as never) as unknown as { x: number; y: number };
    const scale = RES > 0 ? RES : Math.min(1, Math.sqrt(MAX_PIXELS / (size.x * size.y)));
    const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
    for (const t of [solidTarget, ...layerTargets]) t.setSize(w, h);
  };
  sizeTargets();

  // ---- the veil: one grid per sim, drawn once for every layer the eye peels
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
  const layerScenes = Array.from({ length: LAYERS }, () => new Scene());
  const here = () => ivec2(screenCoordinate.xy);
  {
    const v = veil;
    const cellOf = () => ivec2(attribute("cell", "vec2"));
    const place = textureLoad(v.posTex, cellOf()).xyz;
    const normalOf = () => varying(textureLoad(v.norTex, cellOf()).xyz, "vVeilNormal");
    // what a ray of the key loses crossing the cloth here: more where it crosses at a slant
    const keepsOf = () => U.keeps.div(max(abs(dot(normalize(normalOf()), L)), 0.3));
    v.meshes.push(...light.addVeil(grid, place, keepsOf()));
    for (let k = 0; k < LAYERS; k++) {
      const m = new NodeMaterial();
      m.side = DoubleSide;
      m.blending = NoBlending;
      m.positionNode = place;
      m.fragmentNode = withNearness(Fn(() => {
        const near = nearness();
        // behind something solid, or not behind the layer before: not this layer's
        Discard(near.lessThan(textureLoad(solidTarget.textures[1], here()).r));
        if (k > 0) Discard(near.greaterThanEqual(textureLoad(layerTargets[k - 1].textures[1], here()).r.mul(1 - 2e-5)));
        const cell = varying(attribute("cell", "vec2"), "vVeilCell");
        const V = normalize(cameraPosition.sub(positionWorld));
        const n0 = normalize(normalOf());
        const n = n0.mul(dot(n0, V).sign()); // the side towards the eye
        const nv = abs(dot(n0, V));
        // a thin weave hides more the more it is turned from the eye; the hem is rolled, and hides most
        const edge = min(min(cell.x, cell.y), min(float(NX - 1).sub(cell.x), float(NY - 1).sub(cell.y)));
        const thin = mix(U.hem, U.opacity, smoothstep(0.6, 1.6, edge));
        const alpha = float(1).sub(pow(float(1).sub(thin), float(1).div(nv.max(0.2))));
        const turn = light.turnHere();
        const own = keepsOf();
        const lit = light.through(positionWorld, turn, own).mul(light.clear(positionWorld, turn, true));
        const facing = dot(n, L);
        const key = U.key.mul(lit).mul(max(facing, 0).mul(U.reflect).add(max(facing.negate(), 0).mul(U.transmit)));
        const fuzz = pow(float(1).sub(nv), 3).mul(U.sheen);
        // silk's own shine: broad, along the folds that face half way between the key and the eye
        const half = normalize(L.add(V));
        const shine = pow(max(dot(n, half), 0), U.gloss).mul(U.shine).mul(max(facing, 0).sign());
        const c = U.cloth.mul(key.add(ambient(n).mul(shaded(lit)))).mul(fuzz.add(1)).add(U.key.mul(lit).mul(shine));
        return vec4(c, alpha);
      })());
      const mesh = new Mesh(grid, m);
      mesh.frustumCulled = false;
      layerScenes[k].add(mesh);
      v.meshes.push(mesh);
    }
  }

  // ---- the picture: the layers over the solid things over the backdrop, then the finish
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputNode = Fn(() => {
    const solid = texture(solidTarget.textures[0], screenUV);
    const c = mix(backdrop(), solid.rgb, solid.a).toVar();
    for (let k = LAYERS - 1; k >= 0; k--) {
      const l = texture(layerTargets[k].textures[0], screenUV);
      c.assign(mix(c, l.rgb, l.a));
    }
    const dark = float(1).sub(U.vignette.mul(smoothstep(0.3, 1.05, length(screenUV.sub(0.5).mul(vec2(1.1, 1.3))))));
    const noise = hash(screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(3571)).add(U.tick.mul(7919)).toUint()).sub(0.5);
    return vec4(c.mul(dark).mul(noise.mul(U.film).mul(4).add(1)), 1);
  })();

  const refresh = () => {
    renderer.toneMappingExposure = look.exposure;
    const tint = (to: Vector3, c: string, by = 1) => {
      const k = new Color(c);
      to.set(k.r * by, k.g * by, k.b * by);
    };
    tint(U.key.value, look.keyColor, look.key);
    tint(U.sky.value, look.sky, look.ambient);
    tint(U.ground.value, look.ground, look.ambient);
    tint(U.cloth.value, look.cloth);
    tint(U.stone.value, look.stone);
    tint(U.back.value, look.back);
    tint(U.backEdge.value, look.backEdge);
    for (const k of ["opacity", "hem", "reflect", "transmit", "sheen", "shine", "gloss", "occlude", "keeps", "shade", "vignette", "film"] as const) U[k].value = look[k];
    light.U.takes.value.set(1 - look.warm * 0.5, 1, 1 + look.warm * 0.5);
    light.U.wide.value = look.wide;
    const az = (look.keyAzimuth * Math.PI) / 180, el = (look.keyElevation * Math.PI) / 180;
    light.U.dir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    light.redraw();
  };
  refresh();

  // ---- the laps. The veil goes on for ever down a row that repeats, but its sim does not: each lap it is put
  // back into the same kept state (the canon), and over the last moments of a lap it is steered into that state
  // (veil.wgsl, "coming home"), so nothing shows where one lap ends and the next begins. Every lap being the
  // same lap, the film of one repeats exactly.
  const state = { hold: -1, frame: 0, g: 0, baked: false };
  const ctl = { manual: false, follow: true, home: true };
  const keepStart = async () => {
    const { pos, vel } = await canon.read();
    start.fill(pos, vel);
    veil.age = -1;
    return { pos, vel };
  };
  /** From a flat sheet: a moment to gather, `laps` laps, and where it is then is the start of every lap. Flown
   *  with no statues in the way, so the start is the veil as the open air shapes it, with no twist left in it
   *  from the last thing it met */
  const settle = async (laps = 0) => {
    const open = standing.map((s) => ({ ...s, on: false }));
    const pre = Math.round(1.2 / lap.dt);
    const from = -laps * F - pre;
    canon.reset(lap.place(from));
    const drawn = (f: number) => (f - from) / (pre * 0.7);
    for (let f = from; f < 0; f++) {
      canon.time = f * lap.dt;
      canon.advance(lap.dt, { ...drive(f, drawn(f), drawn(f + 1)), statues: open }, false);
      if ((f - from) % 6 === 5) await device.queue.onSubmittedWorkDone();
    }
    await keepStart();
  };
  /** The canon as a file's worth of numbers (tools/bake-start.mjs keeps it as public/start.bin) */
  const canonOut = async () => {
    const { pos, vel } = await canon.read();
    const out = new Float32Array(4 + NX * NY * 6);
    out.set([NX, NY, F, 0]);
    for (let i = 0; i < NX * NY; i++) {
      out.set([pos[4 * i], pos[4 * i + 1], pos[4 * i + 2]], 4 + 3 * i);
      out.set([vel[4 * i], vel[4 * i + 1], vel[4 * i + 2]], 4 + 3 * NX * NY + 3 * i);
    }
    return out;
  };
  {
    const kept = query.has("fresh") ? null : await fetchPacked("./start.binz");
    const a = kept && kept.length === 4 * (4 + NX * NY * 6) ? unpackStart(kept) : null;
    // (the start is the veil in the open air where a lap begins: it does for any row)
    if (a && a[0] === NX && a[1] === NY) {
      const n = NX * NY, w = 1 / canon.mass;
      const pos = new Float32Array(n * 4), vel = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        pos.set([a[4 + 3 * i], a[5 + 3 * i], a[6 + 3 * i], w], 4 * i);
        vel.set([a[4 + 3 * (n + i)], a[5 + 3 * (n + i)], a[6 + 3 * (n + i)], 0], 4 * i);
      }
      canon.load(pos, vel);
      start.fill(pos, vel);
      state.baked = true;
    } else {
      // nothing kept for this grid and timetable: a start made here, of a veil that has only just unfurled
      console.warn("veil: no kept start for this veil, making one");
      await settle(0);
    }
  }
  /** The veil `steps` frames on from the canon */
  const bring = (steps: number) => {
    if (veil.age < 0 || veil.age > steps) {
      sim.restore(canon);
      veil.age = 0;
    }
    while (veil.age < steps) {
      const f = veil.age;
      sim.time = f * lap.dt;
      sim.advance(lap.dt, { ...drive(f), home: ctl.home ? lap.home(f) : undefined }, veil.age === steps - 1);
      veil.age++;
    }
  };
  // the eye keeps beside the veil; all is drawn in the lap's own frame, which jumps back a lap's length each lap
  let lastLap = 0, lastX = 0;
  const subject = (f: number) => lap.xAt(f + 1) - look.behind;
  const pose = (g: number) => {
    const j = Math.floor(g / F), f = g - j * F;
    bring(f + 1);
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
  };
  /** The eye put where the look says, beside the veil as it is now */
  const frameUp = () => {
    const yaw = (look.yaw * Math.PI) / 180, pitch = (look.pitch * Math.PI) / 180;
    controls.target.set(lastX, look.height, 0);
    camera.position.set(lastX + look.distance * Math.sin(yaw) * Math.cos(pitch), look.height + look.distance * Math.sin(pitch), look.distance * Math.cos(yaw) * Math.cos(pitch));
    camera.fov = look.fov;
    camera.updateProjectionMatrix();
  };
  lastX = subject(0);
  frameUp();

  const gui = new GUI({ title: "veil, in a studio" });
  gui.close();
  const lg = gui.addFolder("light").close();
  lg.add(look, "exposure", 0.2, 3, 0.01);
  lg.add(look, "key", 0, 8, 0.01);
  lg.addColor(look, "keyColor");
  lg.add(look, "keyAzimuth", -180, 180, 1);
  lg.add(look, "keyElevation", 5, 89, 1);
  lg.add(look, "ambient", 0, 3, 0.01);
  lg.addColor(look, "sky");
  lg.addColor(look, "ground");
  lg.add(look, "occlude", 0, 1, 0.01);
  lg.add(look, "wide", 0, 0.3, 0.005);
  const vg = gui.addFolder("veil").close();
  vg.addColor(look, "cloth");
  vg.add(look, "opacity", 0.02, 1, 0.01);
  vg.add(look, "hem", 0, 1, 0.01);
  vg.add(look, "reflect", 0, 1.5, 0.01);
  vg.add(look, "transmit", 0, 1.5, 0.01);
  vg.add(look, "sheen", 0, 2, 0.01);
  vg.add(look, "shine", 0, 1, 0.01);
  vg.add(look, "gloss", 2, 80, 1);
  vg.add(look, "keeps", 0, 3, 0.01);
  vg.add(look, "warm", 0, 1, 0.01);
  const rg = gui.addFolder("room").close();
  rg.addColor(look, "stone");
  rg.addColor(look, "back");
  rg.addColor(look, "backEdge");
  rg.add(look, "shade", 0, 1, 0.01);
  rg.add(look, "vignette", 0, 1, 0.01);
  rg.add(look, "film", 0, 0.1, 0.001);
  const eg = gui.addFolder("eye").close();
  eg.add(look, "fov", 10, 70, 1).onChange(frameUp);
  eg.add(look, "yaw", -180, 180, 1).onChange(frameUp);
  eg.add(look, "pitch", -30, 80, 1).onChange(frameUp);
  eg.add(look, "distance", 1, 30, 0.1).onChange(frameUp);
  eg.add(look, "height", 0, 3, 0.01).onChange(frameUp);
  eg.add(look, "behind", -2, 4, 0.05);
  const cg = gui.addFolder("cloth").close();
  cg.add(cloth, "gravity", 0, 10, 0.1);
  cg.add(cloth, "air", 0, 4, 0.05);
  cg.add(cloth, "airAlong", 0, 4, 0.05);
  cg.add(cloth, "bend", 0, 600, 1);
  cg.add(cloth, "friction", 0, 1.5, 0.01);
  cg.add(cloth, "gust", 0, 4, 0.05);
  cg.add(cloth, "gustScale", 0.1, 4, 0.05);
  cg.add(cloth, "guideSoft", 0, 60, 0.5);
  cg.add(ctl, "follow");
  cg.add(ctl, "home").name("steer home");
  cg.add({ settle: () => settle(1) }, "settle").name("fly a lap for a new start");
  gui.onChange(refresh);

  // c: where the eye is, to the console and the clipboard (as the look's numbers)
  window.addEventListener("keydown", (e) => {
    if (e.key !== "c" || e.metaKey || e.ctrlKey) return;
    const d = camera.position.clone().sub(controls.target);
    const eye = { yaw: +((Math.atan2(d.x, d.z) * 180) / Math.PI).toFixed(2), pitch: +((Math.asin(d.y / d.length()) * 180) / Math.PI).toFixed(2), distance: +d.length().toFixed(3), height: +controls.target.y.toFixed(3), behind: +(look.behind + lastX - controls.target.x).toFixed(3), z: +controls.target.z.toFixed(3), fov: look.fov };
    console.log("veil: eye", JSON.stringify(eye));
    navigator.clipboard?.writeText(JSON.stringify(eye)).catch(() => {});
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

  const draw = () => {
    U.tick.value = (U.tick.value + 1) % 4096;
    controls.update();
    light.U.centre.value.set(controls.target.x, 1.4, 0);
    light.render(renderer);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(solidTarget);
    renderer.render(solidScene, camera);
    for (let k = 0; k < LAYERS; k++) {
      renderer.setRenderTarget(layerTargets[k]);
      renderer.render(layerScenes[k], camera);
    }
    renderer.setRenderTarget(null);
    pipeline.render();
    stats.update();
    state.frame++;
  };

  const probe = async () => {
    const { pos, vel } = await sim.read();
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    let fast = 0, bad = 0;
    for (let i = 0; i < NX * NY; i++) {
      for (let a = 0; a < 3; a++) {
        const p = pos[4 * i + a];
        if (!Number.isFinite(p)) bad++;
        lo[a] = Math.min(lo[a], p);
        hi[a] = Math.max(hi[a], p);
      }
      fast = Math.max(fast, Math.hypot(vel[4 * i], vel[4 * i + 1], vel[4 * i + 2]));
    }
    // the longest of the grid's springs along the veil, over its rest length
    let stretch = 0;
    for (let y = 0; y < NY; y++)
      for (let x = 0; x + 1 < NX; x++) {
        const a = 4 * (y * NX + x);
        stretch = Math.max(stretch, Math.hypot(pos[a] - pos[a + 4], pos[a + 1] - pos[a + 5], pos[a + 2] - pos[a + 6]) / sim.d);
      }
    return { age: veil.age, stretch: +stretch.toFixed(2), lo: lo.map((v) => +v.toFixed(2)), hi: hi.map((v) => +v.toFixed(2)), fast: +fast.toFixed(2), bad, subs: sim.subs };
  };
  /** How far the veil at a lap's end is from the start of the next, m: root mean square, and the worst */
  const seam = async () => {
    bring(F);
    const [a, b] = [await sim.read(), await canon.read()];
    let sum = 0, worst = 0, vsum = 0;
    for (let i = 0; i < NX * NY; i++) {
      const d = Math.hypot(a.pos[4 * i] - P - b.pos[4 * i], a.pos[4 * i + 1] - b.pos[4 * i + 1], a.pos[4 * i + 2] - b.pos[4 * i + 2]);
      sum += d * d;
      worst = Math.max(worst, d);
      vsum += (a.vel[4 * i] - b.vel[4 * i]) ** 2 + (a.vel[4 * i + 1] - b.vel[4 * i + 1]) ** 2 + (a.vel[4 * i + 2] - b.vel[4 * i + 2]) ** 2;
    }
    return { rms: Math.sqrt(sum / (NX * NY)), worst, speed: Math.sqrt(vsum / (NX * NY)) };
  };

  Object.assign(window, { __veil: { renderer, camera, controls, look, cloth, show, lap, F, state, ctl, refresh, frameUp, veil, sim, canon, light, settle, canonOut, pose, bring, probe, seam, draw } });

  // a frame of the veil is a sixtieth of a second, whatever the screen's own rate
  let last = performance.now(), owed = 0;
  wrap.render = ({ recording }) => {
    if (ctl.manual) {
      // a test is driving
    } else if (state.hold >= 0) {
      // a still: the lap replayed to that moment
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
    unveil(backend.device!);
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
