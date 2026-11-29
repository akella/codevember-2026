// Echo, the story with a person: the same story (see ../story) told by a rigged character (any Mixamo-named .glb
// in the project folder; pick one in the GUI) in a lighter room. The character's mesh is traced piece by piece, each
// piece in its bone's frame at the ray's own time (model.ts); shadows still come from the mannequin's capsules.
//
// A man in a room of old mirrors throws a ball up and his reflection does the same, late. He goes
// to the glass, puts his palm on it and waits for his reflection's palm; just before it comes he walks away, turns
// and throws the ball through the glass, and it hits his reflection in the back, which is still walking away, being
// late. The eye goes through after the ball; the man it hit stumbles, picks it up, and it begins again a room on.
// See figure.ts for how that is one life written as a table, and story.wgsl for the room.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Color, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { clipNames, loadClip, sampleClip } from "./clips.ts";
import { makeAct } from "./act.ts";
import type { Clips, PerfEvents } from "./act.ts";
import { frameCap } from "../cap.ts";
import { makeStory } from "../story/figure.ts";
import { loadModel, MAJOR, POSE, textureLayers } from "./model.ts";
import type { Model } from "./model.ts";
import traceCode from "./person.wgsl?raw";
import showCode from "../show.wgsl?raw";
import skinCode from "./skin.wgsl?raw";
import veinCode from "./veins.wgsl?raw";

const GLOWS = 7;
// every .glb in the project folder is a character to pick while working; the build ships only akella3 (see vite.config.ts)
const MODELS = import.meta.glob("/*.glb", { query: "?url", import: "default", eager: true }) as Record<string, string>;
const modelNames = Object.keys(MODELS).map((k) => k.replace(/^\/|\.glb$/g, ""));

export const look = {
  // (?model=name picks one from the address)
  model: [new URLSearchParams(location.search).get("model"), "akella3", "akella2", "swimsuit", "person"].find((k) => k && modelNames.includes(k)) ?? modelNames[0],
  preview: "", // a clip to look at on its own, the character standing in the middle (shot times are clip seconds)
  previewYaw: 90, // which way it faces, degrees
  acted: true, // acted with the Mixamo clips in motion/ (or the hand-keyed choreography)
  performance: true, // acted by the filmed performance (motion/GV Echo.fbx + .events.json) when there is one
  actDelay: 3.2, // how late the reflection is when acted (the clips take longer)
  actFlight: 1.0,
  mesh: true, // the character, or the mannequin
  meshDepth: 8, // how many glasses deep a reflection still shows the character (beyond, the mannequin)
  skinSheen: 0.15,
  skinned: true, // skinned up close (as it is and through one glass), or rigid pieces everywhere
  // the story
  delay: 2.5, // how late his reflection is
  flight: 1.3,
  gravity: 5,
  ball: 0.1,
  air: 1.3, // how long the ball is up when he throws it straight up
  spot: 3, // how far from the glass he stands
  lane: -0.1,
  // the glasses: the two of the story (tint), and the six round the sides, `sideStep` apart, later toward the front
  tint: 0.9,
  sideTint: 0.78,
  sideStep: 1.7,
  bounces: 12,
  ripple: 0.0016,
  rippleSpeed: 1.1,
  rippleWave: 0.2,
  rippleLife: 1.8,
  rippleWidth: 0.3,
  printWhite: 1.1,
  printFade: 5, // seconds the print takes to mist away once the hand is off
  printSize: 0.035, // half the width of the palm in the print on the glass
  // the room
  apothem: 4,
  ceiling: 6.5,
  archWidth: 1.35,
  archFoot: 2.8,
  frame: 0.07,
  bronze: 0.9,
  // light
  ballPower: 1.6,
  ballGlow: 9,
  airGlow: false, // the balls light the room's air (a glow round them in it), as hazy as ballAir says
  ballAir: 0.003, // how hazy the air is for the balls' light
  ballBounce: 0.25, // how much of a ball's light the polished floor gives back up
  ballTone: "#ffd9a8",
  sky: 5.5,
  skyTone: "#f3e7d8",
  skyWide: 2.4,
  ambient: 0.1,
  polish: 0.35,
  bodyTone: "#e9e4dc",
  sheen: 0.35,
  stone: "#8a8178", // the walls
  ceilingLight: 0.8,
  marble: "#cfc8bd", // the floor
  veins: "#7d7670",
  veinsShow: 0.7,
  wallVeins: 0, // veins on the walls too
  veinGold: 0, // how much the veins are gold (a metal: mirrors, gold)
  shaft: 0, // the skylight's light in the air
  shaftDust: 0,
  shaftStreaks: 0,
  skyHeld: 0, // how much the skylight lights only what is under it
  metal: "#f2a15f", // the frames and inlays
  frameMirror: 0, // how much the frames mirror
  wallMirror: 0, // how polished the walls are
  // the eye: following the story (and through the glass with the ball), or free
  travel: true,
  fov: 46,
  // the picture
  exposure: 1,
  bloom: 0.05,
  spread: 0.85,
  colour: 1,
  grain: 0.02,
  vignette: 0.45,
  detail: 0.85, // millions of pixels traced (then scaled to the screen): 1.2 is sharper, at about 15 ms a frame against 11 on an M1 Max
  samples: 1,
};
// the two rooms: the light one, and a dark one of black marble veined with gold, lit from a skylight
const LIGHT = Object.fromEntries(
  ["tint", "sideTint", "bronze", "ballPower", "ballGlow", "ballTone", "sky", "skyTone", "skyWide", "ambient", "polish", "stone", "ceilingLight", "marble", "veins", "veinsShow",
    "wallVeins", "veinGold", "shaft", "shaftDust", "shaftStreaks", "skyHeld", "metal", "frameMirror", "wallMirror", "exposure", "bloom", "vignette"].map((k) => [k, look[k as keyof typeof look]]),
);
const DARK: Partial<typeof look> = {
  tint: 0.88, sideTint: 0.74, bronze: 1.25, ballPower: 2.6, ballGlow: 16, ballTone: "#ffd4a0",
  sky: 3.2, skyTone: "#ffd9a6", skyWide: 1.0, ambient: 0.012, polish: 0.75,
  stone: "#17120f", ceilingLight: 0.35, marble: "#0b0908", veins: "#a37a45", veinsShow: 1,
  wallVeins: 1, veinGold: 0.7, shaft: 0.04, shaftDust: 0.35, shaftStreaks: 0.9, skyHeld: 0.9, metal: "#e8b66c", frameMirror: 0.5, wallMirror: 0.12,
  exposure: 1.0, bloom: 0.1, vignette: 0.6,
};
const ROOMS: Record<string, Partial<typeof look>> = { dark: DARK, light: LIGHT as Partial<typeof look> };
const room = { room: new URLSearchParams(location.search).get("room") === "light" ? "light" : "dark" };
Object.assign(look, ROOMS[room.room]);
const ranges: Record<string, [number, number, number]> = {
  delay: [1.5, 4, 0.05], flight: [0.6, 2.5, 0.01], gravity: [1, 12, 0.1], ball: [0.04, 0.2, 0.005], air: [0.6, 2, 0.01], spot: [1.5, 3.5, 0.01], lane: [-1, 1, 0.01],
  tint: [0.5, 1, 0.005], sideTint: [0, 1, 0.005], sideStep: [0, 4, 0.05], bounces: [0, 24, 1],
  ripple: [0, 0.01, 0.0001], rippleSpeed: [0.2, 4, 0.01], rippleWave: [0.02, 0.5, 0.005], rippleLife: [0.2, 5, 0.05], rippleWidth: [0.05, 1.5, 0.01],
  printWhite: [0, 2, 0.01], printFade: [0.2, 10, 0.1], printSize: [0.02, 0.12, 0.001],
  apothem: [3, 6, 0.05], ceiling: [3, 12, 0.1], archWidth: [0.4, 2, 0.01], archFoot: [0.5, 5, 0.05], frame: [0, 0.3, 0.005], bronze: [0, 2, 0.01],
  ballPower: [0, 10, 0.01], ballGlow: [0, 60, 0.1], ballAir: [0, 0.2, 0.001], ballBounce: [0, 0.6, 0.01], sky: [0, 4, 0.01], skyWide: [0.3, 3, 0.01], ambient: [0, 0.2, 0.001], polish: [0, 1, 0.01], sheen: [0, 2, 0.01],
  fov: [20, 100, 1],
  exposure: [0.1, 6, 0.01], bloom: [0, 0.6, 0.005], spread: [0.3, 1.2, 0.01], colour: [0, 2, 0.01], grain: [0, 0.1, 0.005], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1], samples: [1, 4, 1],
};
const retell = new Set(["delay", "flight", "gravity", "ball", "air", "spot", "lane", "apothem", "acted", "performance", "actDelay", "actFlight"]);
ranges.actDelay = [2.5, 5, 0.05];
ranges.actFlight = [0.6, 2, 0.01];
ranges.meshDepth = [0, 12, 1];
ranges.skinSheen = [0, 1, 0.01];
ranges.ceilingLight = [0, 3, 0.01];
ranges.veinsShow = [0, 1.5, 0.01];
Object.assign(ranges, { wallVeins: [0, 1, 0.01], veinGold: [0, 1, 0.01], shaft: [0, 0.4, 0.001], shaftDust: [0, 1, 0.01], shaftStreaks: [0, 1, 0.01], skyHeld: [0, 1, 0.01], frameMirror: [0, 0.95, 0.01], wallMirror: [0, 0.6, 0.01] });
const RATE = 60;

const tone = (hex: string, power = 1) => new Color(hex).toArray().map((v) => v * power);
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    const note = document.getElementById("loaderNote");
    if (note) note.textContent = "this needs WebGPU: Chrome, Edge or Safari 26";
    throw new Error("WebGPU is not available");
  }
  // (the tracer reads nine storage buffers, one more than a device gets by default)
  const want = (k: string) => (k in adapter.limits ? { [k]: (adapter.limits as unknown as Record<string, number>)[k] } : {});
  const device = await adapter.requestDevice({ requiredLimits: { ...want("maxStorageBuffersPerShaderStage"), ...want("maxStorageBuffersInFragmentStage") } });
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const HDR: GPUTextureFormat = "rgba16float";
  const traceModule = device.createShaderModule({ code: traceCode });
  const showModule = device.createShaderModule({ code: showCode });
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const paint = (m: GPUShaderModule, entryPoint: string, format: GPUTextureFormat, add = false) =>
    device.createRenderPipeline({
      layout: "auto",
      vertex: { module: m, entryPoint: "vert" },
      fragment: { module: m, entryPoint, targets: [{ format, blend: add ? ADD : undefined }] },
    });
  const tracePipe = paint(traceModule, "frag", HDR);
  const downPipe = paint(showModule, "down", HDR);
  const upPipe = paint(showModule, "up", HDR, true);
  const showPipe = paint(showModule, "frag", format);
  const smoothPipe = paint(showModule, "fxaa", HDR);
  const skinModule = device.createShaderModule({ code: skinCode });
  const skinPipe = device.createComputePipeline({ layout: "auto", compute: { module: skinModule, entryPoint: "skin" } });
  const refitPipe = device.createComputePipeline({ layout: "auto", compute: { module: skinModule, entryPoint: "refit" } });
  const SLOTS = 9;
  // the marble's veins, worked out once (veins.wgsl): the floor, and the eight walls
  const floorVeins = device.createTexture({ size: [2048, 1024], format: "rg8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
  const wallVeins = device.createTexture({ size: [1024, 2048, 8], format: "rg8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
  {
    const m = device.createShaderModule({ code: veinCode });
    const pipe = device.createRenderPipeline({ layout: "auto", vertex: { module: m, entryPoint: "vert" }, fragment: { module: m, entryPoint: "frag", targets: [{ format: "rg8unorm" }] } });
    const enc = device.createCommandEncoder();
    for (let l = 0; l < 9; l++) {
      const [w, h] = l ? [1024, 2048] : [2048, 1024];
      const uni = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
      new Float32Array(uni.getMappedRange()).set([l, w, h, 0]);
      uni.unmap();
      const view = l ? wallVeins.createView({ dimension: "2d", baseArrayLayer: l - 1, arrayLayerCount: 1 }) : floorVeins.createView();
      const r = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      r.setPipeline(pipe);
      r.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uni } }] }));
      r.draw(3);
      r.end();
    }
    device.queue.submit([enc.finish()]);
  }
  const skinUni = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const data = new Float32Array(49 * 4);
  const params = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const shown = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const noStar = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
  const lin = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  type Bound = GPUBuffer | GPUTextureView | GPUSampler;
  const bind = (of: GPURenderPipeline, entries: Record<number, Bound>) =>
    device.createBindGroup({
      layout: of.getBindGroupLayout(0),
      entries: Object.entries(entries).map(([binding, e]) => ({ binding: +binding, resource: e instanceof GPUBuffer ? { buffer: e } : e })),
    });

  const state = { frame: 0, hold: null as number | null, time: 0, made: 0, loop: 0, film: false }; // (film: held frame by frame, the grain still moving)
  let poses: GPUBuffer;
  let mats: GPUBuffer;
  let traceBind: GPUBindGroup | null = null;
  let model: Model = await loadModel(MODELS[`/${look.model}.glb`]);
  let meshBufs: { nodes: GPUBuffer; tris: GPUBuffer; attrs: GPUBuffer; pieces: GPUBuffer; skin: GPUTexture } | null = null;
  type SkinBufs = { verts: GPUBuffer; posed: GPUBuffer; tris: GPUBuffer; rest: GPUBuffer; boxes: GPUBuffer; order: GPUBuffer; levels: GPUBuffer[] };
  let skinBufs: SkinBufs | null = null;
  let skinBinds: { skin: GPUBindGroup; refit: GPUBindGroup[] } | null = null;
  const storage = (a: Float32Array | Uint32Array) => {
    const b = device.createBuffer({ size: Math.max(16, a.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, a as Float32Array<ArrayBuffer>);
    return b;
  };
  const upload = () => {
    if (meshBufs) Object.values(meshBufs).forEach((b) => b.destroy());
    const size = 1024;
    const levels = Math.log2(size) + 1;
    const skin = device.createTexture({ size: [size, size, model.materials.length], format: "rgba8unorm-srgb", mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    for (let lv = 0; lv < levels; lv++) {
      const s = size >> lv;
      textureLayers(model, s).forEach((img, layer) => {
        device.queue.writeTexture({ texture: skin, mipLevel: lv, origin: [0, 0, layer] }, img.data, { bytesPerRow: s * 4 }, [s, s, 1]);
      });
    }
    // a material's colour times its texture: put the colour into the layer
    meshBufs = {
      nodes: storage(model.nodes),
      tris: storage(model.tris),
      attrs: storage(model.attrs),
      pieces: storage(new Uint32Array(model.pieces.flatMap((p) => [p.bone, p.root, p.count, 0]))),
      skin,
    };
    if (skinBufs) [...Object.values(skinBufs).filter((b) => b instanceof GPUBuffer), ...skinBufs.levels].forEach((b) => (b as GPUBuffer).destroy());
    const sk = model.skin;
    const big = (bytes: number) => device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE });
    skinBufs = {
      verts: storage(sk.verts),
      posed: big(SLOTS * sk.count * 32),
      tris: storage(sk.tris),
      rest: storage(sk.nodes),
      boxes: big(SLOTS * sk.nodes.byteLength),
      order: storage(sk.order),
      levels: sk.levels.map(([at, count]) => {
        const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(b, 0, new Uint32Array([at, count, 0, 0]));
        return b;
      }),
    };
    console.log(`echo: ${look.model}: ${model.triangles} triangles in ${model.pieces.length} pieces, ${model.height.toFixed(2)} m, dims ${JSON.stringify(model.dims, (k, v) => (typeof v === "number" ? +v.toFixed(3) : v))}`);
  };
  upload();
  let story = makeStory({ ...look, rate: RATE, dims: model.dims });
  let preview: Awaited<ReturnType<typeof loadClip>> | null = null;
  const CAST: Record<string, string> = {
    hit: "Standing React Large Back (1)", look: "Look Over Shoulder Mixamo", walk: "Standard Walk", pick: "Picking Up Mixamo",
    idle: "Looking Around Mixamo", turn: "Walking Turn 180", throw: "Throwing",
  };
  if (clipNames.includes("Petting Mixamo")) CAST.touch = "Petting Mixamo";
  // a filmed performance of the whole story (rigging: GVHMR takes, stitched) and the moments of its beats
  const PERF_EVENTS = import.meta.glob("/motion/*.events.json", { eager: true, import: "default" }) as Record<string, PerfEvents>;
  if (clipNames.includes("GV Echo") && PERF_EVENTS["/motion/GV Echo.events.json"]) CAST.perf = "GV Echo";
  let cast: Clips | null = null;
  let lastAct: ReturnType<typeof makeAct> | null = null;
  // the Mixamo clips are only for acting by hand (no performance, or performance off): played as acted, the take
  // stands in for each of them, nothing of them is used, and the 5 MB of them are fetched only when first needed
  const hasPerf = !!CAST.perf;
  let castFull = false;
  const loadCast = async () => {
    const full = !(look.performance && hasPerf);
    if (cast && (castFull || !full)) return;
    try {
      const want = Object.entries(CAST).filter(([k]) => (full ? !(k === "perf" && cast?.perf) : k === "perf"));
      const got = Object.fromEntries(await Promise.all(want.map(async ([k, n]) => [k, await loadClip(n)] as const)));
      const perf = got.perf ?? cast?.perf;
      cast = (full ? { ...got, perf } : { hit: perf, look: perf, walk: perf, pick: perf, idle: perf, turn: perf, throw: perf, perf }) as Clips;
      if (cast.perf) cast.events = PERF_EVENTS["/motion/GV Echo.events.json"];
      castFull = full;
    } catch (e) {
      console.warn("echo: no clips, acting by hand", e);
    }
  };
  await loadCast();
  const skinSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });

  // ---- the eye's way through one loop: from behind him as he is hit, round to his side as he throws the ball up and
  // as he waits at the glass, behind him as he throws, and through the glass after the ball to behind the man it hits,
  // which is where it began, a room on (so the keys repeat a room on and a loop later)
  type Key = { t: number; p: Vector3; q: Vector3 };
  let keys: Key[] = [];
  let crossAt = 0;
  const makeKeys = () => {
    const a = look.apothem;
    const s = story.times;
    const zS = a - look.spot;
    const hz = story.hit[2];
    const Q = story.rest;
    // (he is in the lane, unless a performance has him elsewhere: then the keys go with where he is at each)
    const perf = lastAct?.spot !== undefined;
    const xAt = (t: number) => (perf ? lastAct!.scene(t).pose.hips.x : look.lane);
    const zAt = (t: number) => (perf ? lastAct!.scene(t).pose.hips.z : zS);
    // (and the eye is kept inside the room, an octagon: off the walls and out of the corners)
    const inRoom = (p: Vector3) => {
      const m = a - 0.3;
      p.x = Math.max(-m, Math.min(m, p.x));
      p.z = Math.max(-m, Math.min(m, p.z));
      const c = a * Math.SQRT2 - 0.45;
      const over = (Math.abs(p.x) + Math.abs(p.z) - c) / 2;
      if (over > 0) [p.x, p.z] = [p.x - Math.sign(p.x) * over, p.z - Math.sign(p.z) * over];
      return p;
    };
    const key = (t: number, p: (x: number, z: number) => Vector3, q: (x: number, z: number) => Vector3) => {
      const [x, z] = [xAt(t), zAt(t)];
      return { t, p: inRoom(p(x, z)), q: q(x, z) };
    };
    const t0 = 0;
    keys = [
      key(t0, (X) => v3(X + 0.9, 1.55, Math.max(-a + 0.25, hz - 2.2)), (X) => v3(X, 1.2, hz + 1.5)),
      key(1.0, (X) => v3(X + 1.9, 1.45, Math.max(-a + 0.4, hz - 1.8)), (X) => v3(X + 0.3, 1.0, hz + 1.5)),
      { t: s.grab, p: inRoom(v3(Q[0] + 2.0, 1.35, Q[2] - 2.0)), q: v3(Q[0] - 0.3, 0.75, Q[2] + 0.3) },
      key(s.toss + 0.5, (X, z) => v3(X + 2.4, 1.45, z - 2.5), (X) => v3(X - 0.3, 1.8, a)),
      key(s.echoToss + 0.7, (X, z) => v3(X + 2.1, 1.55, z - 1.7), (X) => v3(X - 0.25, 1.9, a + 0.8)),
      key(s.press + 0.4, (X) => v3(X + 2.0, 1.55, a - 2.6), (X) => v3(X - 0.35, 1.45, a + 0.3)),
      key(s.leave, (X) => v3(X + 1.9, 1.55, a - 2.4), (X) => v3(X - 0.25, 1.45, a + 0.4)),
      key(s.glance + 0.2, (X, z) => v3(X + 2.2, 1.6, z - 1.7), (X) => v3(X, 1.35, a)),
      key(s.throw - 0.15, (X, z) => v3(X + 1.3, 1.75, z - 2.9), (X) => v3(X, 1.5, a + 2.2)),
      key(s.throw + 0.6, (X, z) => v3(X + 0.9, 1.75, z - 0.6), (X) => v3(X, 1.4, a + 3.5)),
    ];
    crossAt = 0;
    for (let i = 0; i <= 2000; i++) {
      const tt = (i / 2000) * story.T;
      if (eyeAt(tt).p.z > a) {
        crossAt = tt;
        break;
      }
    }
  };
  const keyAt = (i: number): Key => {
    const n = keys.length;
    const lap = Math.floor(i / n);
    const k = keys[((i % n) + n) % n];
    const s = v3(0, 0, 2 * look.apothem * lap);
    return { t: k.t + lap * story.T, p: k.p.clone().add(s), q: k.q.clone().add(s) };
  };
  const eyeAt = (tt: number) => {
    let i = 0;
    while (keyAt(i + 1).t <= tt) i++;
    while (keyAt(i).t > tt) i--;
    const [k0, k1, km, kp] = [keyAt(i), keyAt(i + 1), keyAt(i - 1), keyAt(i + 2)];
    const dt = k1.t - k0.t;
    const u = (tt - k0.t) / dt;
    const her = (a: Vector3, b: Vector3, ma: Vector3, mb: Vector3) => {
      const [u2, u3] = [u * u, u * u * u];
      return a
        .clone()
        .multiplyScalar(2 * u3 - 3 * u2 + 1)
        .addScaledVector(ma, dt * (u3 - 2 * u2 + u))
        .addScaledVector(b, -2 * u3 + 3 * u2)
        .addScaledVector(mb, dt * (u3 - u2));
    };
    const slope = (a: Key, b: Key, f: "p" | "q") => b[f].clone().sub(a[f]).divideScalar(b.t - a.t);
    return {
      p: her(k0.p, k1.p, slope(km, k1, "p"), slope(k0, kp, "p")),
      q: her(k0.q, k1.q, slope(km, k1, "q"), slope(k0, kp, "q")),
    };
  };

  let spotOwn: number | null = null;
  let lastPosed: { table: Float32Array; bones: Float32Array } | null = null;
  const retellAll = () => {
    story = makeStory({ ...look, rate: RATE, dims: model.dims });
    const t0 = performance.now();
    const act = look.acted && cast ? makeAct({ ...look, delay: look.actDelay, flight: look.actFlight }, model, look.performance ? cast : { ...cast, perf: undefined }) : null;
    lastAct = act;
    // a performance says where he stands (the camera goes by it); the story's own spot is back without one
    if (act?.spot !== undefined) {
      spotOwn ??= look.spot;
      look.spot = act.spot;
    } else if (spotOwn !== null) {
      look.spot = spotOwn;
      spotOwn = null;
    }
    if (act) story = { ...story, T: act.T, L: act.L, P: act.P, W0: act.W0, W1: act.W1, times: { ...story.times, ...act.times }, hit: act.hit, rest: act.rest, glassEvents: act.glassEvents, crossing: act.crossing };
    const table = act ? new Float32Array((Math.ceil((act.W1 - act.W0) * RATE) + 1) * 19 * 8) : story.table();
    poses?.destroy();
    poses = device.createBuffer({ size: table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(poses, 0, table);
    // the character's bones at the same moments as the table
    const n = table.length / (19 * 8);
    const bones = new Float32Array(n * POSE.length * 12);
    if (preview) {
      // the clip alone: W is its time
      const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (look.previewYaw * Math.PI) / 180);
      const q = POSE.map(() => new Quaternion());
      const h = new Vector3();
      const k = model.restHips / preview.restHips;
      for (let i = 0; i < n; i++) {
        sampleClip(preview, story.W0 + i / RATE, q, h);
        q.forEach((d, j) => j < MAJOR.length && d.premultiply(yaw));
        h.set(h.x * k, h.y * k, h.z * k).applyAxisAngle(new Vector3(0, 1, 0), (look.previewYaw * Math.PI) / 180);
        model.poseDelta(q, h);
        model.write(false, bones, i * POSE.length * 12);
        model.caps().forEach(([p0, p1, r], c) => table.set([...p0, r, ...p1, 0], (i * 19 + c) * 8));
        for (const b of [17, 18]) table.set([0, -50, 0, 0, 0, -50, 0, 0], (i * 19 + b) * 8);
      }
      device.queue.writeBuffer(poses, 0, table);
    } else if (act) {
      const last = [new Vector3(0, -50, 0), new Vector3(0, -50, 0)];
      for (let i = 0; i < n; i++) {
        const s = act.scene(act.W0 + i / RATE);
        model.poseDelta(s.pose.q, s.pose.hips);
        model.write(s.mirrored, bones, i * POSE.length * 12);
        const z = s.mirrored ? -1 : 1;
        model.caps().forEach(([p0, p1, r], c) => table.set([p0[0], p0[1], p0[2] * z, r, p1[0], p1[1], p1[2] * z, 0], (i * 19 + c) * 8));
        // the balls, each kept in the slot it was in
        const bs = s.balls.map((b) => ({ ...b, v: new Vector3(...b.p) }));
        const dist = (j: number, sl: number) => bs[j].v.distanceTo(last[sl]);
        let slot: (number | null)[] = [null, null];
        if (bs.length >= 2) slot = dist(0, 0) + dist(1, 1) <= dist(1, 0) + dist(0, 1) ? [0, 1] : [1, 0];
        else if (bs.length === 1) slot = dist(0, 0) <= dist(0, 1) ? [0, null] : [null, 0];
        slot.forEach((j, sl) => {
          const b = j === null ? null : bs[j];
          const p = b ? b.v : last[sl];
          table.set([p.x, p.y, p.z, b ? b.r : 0, p.x, p.y, p.z, b ? b.glow : 0], (i * 19 + 17 + sl) * 8);
          last[sl] = p.clone();
        });
      }
      device.queue.writeBuffer(poses, 0, table);
    } else
    for (let i = 0; i < n; i++) {
      const s = story.scene(story.W0 + i / RATE);
      model.pose(s.mirrored ? story.mirrorJoints(s.J) : s.J, s.mirrored, bones, i * POSE.length * 12);
    }
    console.log(`echo: posed ${n} moments in ${(performance.now() - t0).toFixed(0)} ms`);
    lastPosed = { table, bones };
    mats?.destroy();
    mats = storage(bones);
    const m = meshBufs!;
    traceBind = device.createBindGroup({
      layout: tracePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: poses } },
        { binding: 2, resource: { buffer: mats } },
        { binding: 3, resource: { buffer: m.nodes } },
        { binding: 4, resource: { buffer: m.tris } },
        { binding: 5, resource: { buffer: m.attrs } },
        { binding: 6, resource: { buffer: m.pieces } },
        { binding: 7, resource: m.skin.createView({ dimension: "2d-array" }) },
        { binding: 8, resource: skinSampler },
        { binding: 9, resource: { buffer: skinBufs!.posed } },
        { binding: 10, resource: { buffer: skinBufs!.boxes } },
        { binding: 11, resource: { buffer: skinBufs!.tris } },
        { binding: 12, resource: floorVeins.createView() },
        { binding: 13, resource: wallVeins.createView({ dimension: "2d-array" }) },
      ],
    });
    const sb = skinBufs!;
    skinBinds = {
      skin: bind(skinPipe as unknown as GPURenderPipeline, { 0: skinUni, 1: mats, 2: sb.verts, 3: sb.posed }),
      refit: sb.levels.map((l) => bind(refitPipe as unknown as GPURenderPipeline, { 0: skinUni, 3: sb.posed, 4: sb.tris, 5: sb.rest, 6: sb.boxes, 7: sb.order, 8: l })),
    };
    state.made++;
    makeKeys();
    state.loop = story.T;
  };
  retellAll();

  let pics: { key: string; traced: GPUTextureView; smoothed: GPUTextureView; smooth: GPUBindGroup; glows: GPUTextureView[]; down: GPUBindGroup[]; up: GPUBindGroup[]; show: GPUBindGroup; all: GPUTexture[] } | null = null;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const all: GPUTexture[] = [];
    const tex = (w: number, h: number) => {
      const t = device.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: HDR, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      all.push(t);
      return t.createView();
    };
    const traced = tex(w, h);
    const smoothed = tex(w, h);
    const gl = Array.from({ length: GLOWS }, (_, i) => tex(w >> (i + 1), h >> (i + 1)));
    pics = {
      key,
      traced,
      smoothed,
      smooth: bind(smoothPipe, { 1: traced, 2: lin }),
      glows: gl,
      all,
      down: gl.map((_, i) => bind(downPipe, { 1: i ? gl[i - 1] : traced, 2: lin })),
      up: gl.slice(1).map((g) => bind(upPipe, { 0: shown, 1: g, 2: lin })),
      show: bind(showPipe, { 0: shown, 1: smoothed, 2: lin, 3: gl[0], 4: noStar }),
    };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.1, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const placeEye = () => {
    camera.position.set(2.2, 1.5, -2.5);
    controls.target.set(-0.2, 1.4, 2.5);
    controls.update();
  };
  placeEye();

  const stats = new Stats();
  document.body.append(stats.dom);
  const gui = new GUI();
  const folders: Record<string, (keyof typeof look)[]> = {
    character: ["acted", "performance", "actDelay", "actFlight", "mesh", "skinned", "meshDepth", "skinSheen"],
    story: ["delay", "flight", "gravity", "ball", "air", "spot", "lane"],
    glass: ["tint", "sideTint", "sideStep", "bounces", "ripple", "rippleSpeed", "rippleWave", "rippleLife", "rippleWidth", "printWhite", "printFade", "printSize"],
    room: ["apothem", "ceiling", "archWidth", "archFoot", "frame", "bronze"],
    light: ["ballPower", "ballGlow", "ballTone", "airGlow", "ballAir", "ballBounce", "sky", "skyTone", "skyWide", "skyHeld", "shaft", "shaftDust", "shaftStreaks", "ambient", "polish", "bodyTone", "sheen"],
    stone: ["stone", "ceilingLight", "marble", "veins", "veinsShow", "wallVeins", "veinGold", "metal", "frameMirror", "wallMirror"],
    eye: ["travel", "fov"],
    picture: ["exposure", "bloom", "spread", "colour", "grain", "vignette", "detail", "samples"],
  };
  const changed = async (k: string) => {
    if (k === "preview" || k === "previewYaw") {
      state.made = 0;
      preview = look.preview ? await loadClip(look.preview) : null;
      if (preview) console.log(`echo: ${preview.name}: ${preview.duration.toFixed(2)} s, hips rest ${preview.restHips.toFixed(2)} m`);
      retellAll();
    }
    if (k === "model") {
      model = await loadModel(MODELS[`/${look.model}.glb`]);
      upload();
      retellAll();
    }
    if (k === "performance") await loadCast();
    if (retell.has(k)) retellAll();
  };
  gui.add(look, "model", modelNames).onChange(() => changed("model"));
  gui.add(look, "preview", ["", ...clipNames]).onChange(() => changed("preview"));
  gui.add(room, "room", Object.keys(ROOMS)).onChange(() => {
    Object.assign(look, ROOMS[room.room]);
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  });
  for (const [name, ks] of Object.entries(folders)) {
    const f = gui.addFolder(name).close();
    for (const k of ks) {
      const loose = look as unknown as Record<string, number>;
      const c =
        typeof look[k] === "string"
          ? f.addColor(loose, k)
          : typeof look[k] === "boolean"
            ? f.add(loose, k)
            : f.add(loose, k, ...((ranges[k] ?? []) as [number, number, number]));
      c.onChange(() => changed(k));
    }
  }
  const play = { pause: false, eye: placeEye };
  gui.add(play, "pause");
  gui.add(play, "eye");
  gui.close();

  const cap = frameCap(60);
  let clock = 0;
  let before = performance.now();
  const [right, up, fore] = [new Vector3(), new Vector3(), new Vector3()];
  wrap.render = () => {
    if (state.hold === null && !cap()) return;
    const now = performance.now();
    if (!play.pause) clock += Math.min(0.1, (now - before) / 1000);
    before = now;
    const T = story.T;
    const a = look.apothem;
    const t = (((state.hold ?? clock) % T) + T) % T;
    state.time = t;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h} ${cw} ${ch}`;
    if (pics?.key !== key) makePics(key, w, h);

    controls.update();
    const aspect = cw / ch;
    const halfH = Math.tan((look.fov * Math.PI) / 360) * Math.max(1, 1.4 / aspect);
    const eye = camera.position.clone();
    let W = t;
    // the eye's own light: dimmed by the glass it is looking through, then not, as it goes through; so it is brought
    // up a little as it comes to the glass and let down as it passes
    let lift = 1;
    if (look.travel) {
      const e = eyeAt(t);
      eye.copy(e.p);
      fore.copy(e.q).sub(e.p).normalize();
      lift = 1 + (1 / look.tint - 1) * Math.min(1, Math.max(0, (t - (crossAt - 1.4)) / 1.4)) * (t < crossAt ? 1 : 0);
      // in the room ahead (or behind) it sees that room: this one a loop late (or early)
      while (eye.z > a) {
        eye.z -= 2 * a;
        W -= T;
      }
      while (eye.z < -a) {
        eye.z += 2 * a;
        W += T;
      }
    } else fore.copy(controls.target).sub(camera.position).normalize();
    right.crossVectors(fore, new Vector3(0, 1, 0)).normalize();
    up.crossVectors(right, fore);
    // (latest next to the glass in front, so that the side mirrors there toss after the man in it has caught his ball,
    // not before him; earliest by the glass behind)
    const side = (k: number) => look.sideStep * [0, 3.5, 2.5, 1.5, 0, 1, 2, 3][k];
    const put = (slot: number, ...v: number[]) => data.set(v, slot * 4);
    put(0, w, h, W, T);
    put(1, ...eye.toArray(), 0);
    put(2, ...right.clone().multiplyScalar(halfH * aspect).toArray(), 0);
    put(3, ...up.clone().multiplyScalar(halfH).toArray(), 0);
    put(4, ...fore.toArray(), 0);
    put(5, side(0), side(1), side(2), side(3));
    put(6, side(4), side(5), side(6), side(7));
    put(7, a, look.sideTint, look.ceiling, look.bounces);
    put(8, look.archWidth, look.archFoot, look.frame, look.tint);
    put(9, look.ballPower, look.sky, look.ambient, look.polish);
    put(10, ...tone(look.ballTone), look.ballGlow);
    put(11, ...tone(look.skyTone), look.skyWide);
    put(12, ...tone(look.bodyTone), look.sheen);
    put(13, state.frame, look.samples, look.ripple, look.bronze);
    put(14, story.W0, RATE, -story.P, story.P);
    put(15, look.printWhite, look.printFade, look.printSize, 0);
    put(16, look.rippleSpeed, look.rippleWave, look.rippleLife, look.rippleWidth);
    put(41, ...tone(look.stone), look.ceilingLight);
    put(42, ...tone(look.marble), look.veinsShow);
    put(43, ...tone(look.veins), 1);
    put(44, model.pieces.length, look.mesh ? 1 : 0, look.skinSheen, look.meshDepth);
    put(46, look.wallVeins, look.veinGold, look.shaft, look.skyHeld);
    put(47, ...tone(look.metal), look.frameMirror);
    put(48, look.wallMirror, look.shaftDust, look.shaftStreaks, look.airGlow ? look.ballAir : 0);
    put(45, model.skin.count, model.skin.nodes.length / 8, look.skinned ? 1 : 0, look.ballBounce);
    // the moments the skinned mesh is wanted at: the eye's, and through each glass once (the two of the story a loop
    // on and back, the side mirrors each its delay late)
    const slotTimes = [W, ...Array.from({ length: 8 }, (_, k) => (k === 0 ? W - T : k === 4 ? W + T : W - side(k)))];
    device.queue.writeBuffer(skinUni, 0, new Float32Array([...slotTimes, 0, 0, 0, story.W0, RATE, -story.P, story.P]));
    device.queue.writeBuffer(skinUni, 64, new Uint32Array([model.skin.count, model.skin.nodes.length / 8, SLOTS, 0]));
    // on the glass: palms, the ball, and the eye going through
    const events = story.glassEvents().slice(0, 11);
    for (let i = 0; i < 12; i++) {
      const e = events[i];
      if (i === 11 && look.travel) {
        const p = eyeAt(crossAt).p;
        put(17 + i, p.x, p.y, crossAt, 2);
        put(29 + i, 0, 0.35, 0, 0);
      } else if (e) {
        put(17 + i, e.x, e.y, e.t, e.kind);
        put(29 + i, e.hold, e.kind === 2 ? 0.75 : 0.25, 0, 0);
      } else {
        put(17 + i, 0, 0, 0, 0);
        put(29 + i, 0, 0, 0, 0);
      }
    }
    device.queue.writeBuffer(params, 0, data);
    device.queue.writeBuffer(
      shown,
      0,
      new Float32Array([cw, ch, look.exposure * lift, look.grain, state.hold === null || state.film ? state.frame % 64 : 0, look.vignette, look.bloom, look.spread, 0, 0, 0, 1, 0, 1, 0, look.colour]),
    );

    const p = pics!;
    const encoder = device.createCommandEncoder();
    const draw = (to: GPUTextureView, pipe: GPURenderPipeline, bound: GPUBindGroup, load = false) => {
      const r = encoder.beginRenderPass({ colorAttachments: [{ view: to, loadOp: load ? "load" : "clear", storeOp: "store" }] });
      r.setPipeline(pipe);
      r.setBindGroup(0, bound);
      r.draw(3);
      r.end();
    };
    if (look.skinned && look.mesh) {
      const cp = encoder.beginComputePass();
      cp.setPipeline(skinPipe);
      cp.setBindGroup(0, skinBinds!.skin);
      cp.dispatchWorkgroups(Math.ceil(model.skin.count / 64), SLOTS);
      cp.setPipeline(refitPipe);
      model.skin.levels.forEach(([, count], i) => {
        cp.setBindGroup(0, skinBinds!.refit[i]);
        cp.dispatchWorkgroups(Math.ceil(count / 64), SLOTS);
      });
      cp.end();
    }
    draw(p.traced, tracePipe, traceBind!);
    draw(p.smoothed, smoothPipe, p.smooth);
    p.down.forEach((b, i) => draw(p.glows[i], downPipe, b));
    for (let i = GLOWS - 2; i >= 0; i--) draw(p.glows[i], upPipe, p.up[i], true);
    draw(context.getCurrentTexture().createView(), showPipe, p.show);
    device.queue.submit([encoder.finish()]);
    state.frame++;
    stats.update();
    // the loader (in the page) goes once the first picture is done on the card
    if (state.frame === 1)
      device.queue.onSubmittedWorkDone().then(() => {
        const l = document.getElementById("loader");
        l?.classList.add("done");
        setTimeout(() => l?.remove(), 1600);
      });
  };
  wrap.resize = () => {};
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    controls.dispose();
    device.destroy();
  };
  Object.assign(window, { __echo: { look, room, ROOMS, state, changed, device, camera, controls, story: () => story, model: () => model, act: () => lastAct, posed: () => lastPosed, clips: { loadClip, sampleClip, MAJOR, Quaternion, Vector3 }, render: () => wrap.render!({} as never) } });
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 18000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch as Sketch<"webgpu">, settings);
