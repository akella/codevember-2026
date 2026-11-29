// Echo, the story: a man in a room of old mirrors throws a ball up and his reflection does the same, late. He goes
// to the glass, puts his palm on it and waits for his reflection's palm; just before it comes he walks away, turns
// and throws the ball through the glass, and it hits his reflection in the back, which is still walking away, being
// late. The eye goes through after the ball; the man it hit stumbles, picks it up, and it begins again a room on.
// See figure.ts for how that is one life written as a table, and story.wgsl for the room.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Color, PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "../cap.ts";
import { makeStory } from "./figure.ts";
import traceCode from "./story.wgsl?raw";
import showCode from "../show.wgsl?raw";

const GLOWS = 7;

export const look = {
  // the story
  delay: 2.5, // how late his reflection is
  flight: 1.3,
  gravity: 5,
  ball: 0.1,
  air: 1.3, // how long the ball is up when he throws it straight up
  spot: 3, // how far from the glass he stands
  lane: -0.1,
  // the glasses: the two of the story (tint), and the six round the sides, each `sideStep` later than the last
  tint: 0.88,
  sideTint: 0.72,
  sideStep: 1.7,
  bounces: 12,
  ripple: 0.0016,
  rippleSpeed: 1.1,
  rippleWave: 0.2,
  rippleLife: 1.8,
  rippleWidth: 0.3,
  printWhite: 1.1,
  printFade: 3,
  printSize: 0.062,
  // the room
  apothem: 4,
  ceiling: 6.5,
  archWidth: 1.35,
  archFoot: 2.8,
  frame: 0.07,
  bronze: 0.7,
  // light
  ballPower: 2.4,
  ballGlow: 14,
  ballTone: "#ffd9a8",
  sky: 2.2,
  skyTone: "#9a86b8",
  skyWide: 1.8,
  ambient: 0.03,
  polish: 0.55,
  bodyTone: "#e9e4dc",
  sheen: 0.35,
  // the eye: following the story (and through the glass with the ball), or free
  travel: true,
  fov: 46,
  // the picture
  exposure: 1,
  bloom: 0.08,
  spread: 0.85,
  colour: 1,
  grain: 0.02,
  vignette: 0.6,
  detail: 1.2,
  samples: 1,
};
const ranges: Record<string, [number, number, number]> = {
  delay: [1.5, 4, 0.05], flight: [0.6, 2.5, 0.01], gravity: [1, 12, 0.1], ball: [0.04, 0.2, 0.005], air: [0.6, 2, 0.01], spot: [1.5, 3.5, 0.01], lane: [-1, 1, 0.01],
  tint: [0.5, 1, 0.005], sideTint: [0, 1, 0.005], sideStep: [0, 4, 0.05], bounces: [0, 24, 1],
  ripple: [0, 0.01, 0.0001], rippleSpeed: [0.2, 4, 0.01], rippleWave: [0.02, 0.5, 0.005], rippleLife: [0.2, 5, 0.05], rippleWidth: [0.05, 1.5, 0.01],
  printWhite: [0, 2, 0.01], printFade: [0.2, 10, 0.1], printSize: [0.02, 0.12, 0.001],
  apothem: [3, 6, 0.05], ceiling: [3, 12, 0.1], archWidth: [0.4, 2, 0.01], archFoot: [0.5, 5, 0.05], frame: [0, 0.3, 0.005], bronze: [0, 2, 0.01],
  ballPower: [0, 10, 0.01], ballGlow: [0, 60, 0.1], sky: [0, 4, 0.01], skyWide: [0.3, 3, 0.01], ambient: [0, 0.2, 0.001], polish: [0, 1, 0.01], sheen: [0, 2, 0.01],
  fov: [20, 100, 1],
  exposure: [0.1, 6, 0.01], bloom: [0, 0.6, 0.005], spread: [0.3, 1.2, 0.01], colour: [0, 2, 0.01], grain: [0, 0.1, 0.005], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1], samples: [1, 4, 1],
};
const retell = new Set(["delay", "flight", "gravity", "ball", "air", "spot", "lane", "apothem"]);
const RATE = 60;

const tone = (hex: string, power = 1) => new Color(hex).toArray().map((v) => v * power);
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU is not available");
  const device = await adapter.requestDevice();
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

  const data = new Float32Array(37 * 4);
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

  const state = { frame: 0, hold: null as number | null, time: 0, made: 1, loop: 0 };
  let poses: GPUBuffer;
  let traceBind: GPUBindGroup;
  let story = makeStory({ ...look, rate: RATE });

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
    const X = look.lane;
    const hz = story.hit[2];
    const Q = story.rest;
    keys = [
      { t: 0, p: v3(X + 1.0, 1.55, hz - 2.6), q: v3(X, 1.2, hz + 1.5) },
      { t: 1.0, p: v3(X + 1.9, 1.45, hz - 2.0), q: v3(X + 0.3, 1.0, hz + 1.5) },
      { t: s.grab, p: v3(Q[0] + 2.0, 1.35, Q[2] - 2.0), q: v3(Q[0] - 0.3, 0.75, Q[2] + 0.3) },
      { t: s.toss + 0.5, p: v3(X + 2.4, 1.45, zS - 2.5), q: v3(X - 0.3, 1.8, a) },
      { t: s.echoToss + 0.7, p: v3(X + 2.1, 1.55, zS - 1.7), q: v3(X - 0.25, 1.9, a + 0.8) },
      { t: s.press + 0.4, p: v3(X + 2.0, 1.55, a - 2.6), q: v3(X - 0.35, 1.45, a + 0.3) },
      { t: s.leave, p: v3(X + 1.9, 1.55, a - 2.4), q: v3(X - 0.25, 1.45, a + 0.4) },
      { t: s.glance + 0.2, p: v3(X + 2.2, 1.6, zS - 1.7), q: v3(X, 1.35, a) },
      { t: s.throw - 0.15, p: v3(X + 1.3, 1.75, zS - 2.9), q: v3(X, 1.5, a + 2.2) },
      { t: s.throw + 0.6, p: v3(X + 0.9, 1.75, zS - 0.6), q: v3(X, 1.4, a + 3.5) },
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

  const retellAll = () => {
    story = makeStory({ ...look, rate: RATE });
    const table = story.table();
    poses?.destroy();
    poses = device.createBuffer({ size: table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(poses, 0, table);
    traceBind = bind(tracePipe, { 0: params, 1: poses });
    makeKeys();
    state.loop = story.T;
  };
  retellAll();

  let pics: { key: string; traced: GPUTextureView; glows: GPUTextureView[]; down: GPUBindGroup[]; up: GPUBindGroup[]; show: GPUBindGroup; all: GPUTexture[] } | null = null;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const all: GPUTexture[] = [];
    const tex = (w: number, h: number) => {
      const t = device.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: HDR, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      all.push(t);
      return t.createView();
    };
    const traced = tex(w, h);
    const gl = Array.from({ length: GLOWS }, (_, i) => tex(w >> (i + 1), h >> (i + 1)));
    pics = {
      key,
      traced,
      glows: gl,
      all,
      down: gl.map((_, i) => bind(downPipe, { 1: i ? gl[i - 1] : traced, 2: lin })),
      up: gl.slice(1).map((g) => bind(upPipe, { 0: shown, 1: g, 2: lin })),
      show: bind(showPipe, { 0: shown, 1: traced, 2: lin, 3: gl[0], 4: noStar }),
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
    story: ["delay", "flight", "gravity", "ball", "air", "spot", "lane"],
    glass: ["tint", "sideTint", "sideStep", "bounces", "ripple", "rippleSpeed", "rippleWave", "rippleLife", "rippleWidth", "printWhite", "printFade", "printSize"],
    room: ["apothem", "ceiling", "archWidth", "archFoot", "frame", "bronze"],
    light: ["ballPower", "ballGlow", "ballTone", "sky", "skyTone", "skyWide", "ambient", "polish", "bodyTone", "sheen"],
    eye: ["travel", "fov"],
    picture: ["exposure", "bloom", "spread", "colour", "grain", "vignette", "detail", "samples"],
  };
  const changed = (k: string) => {
    if (retell.has(k)) retellAll();
  };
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
      if (eye.z > a) {
        eye.z -= 2 * a;
        W -= T;
      }
    } else fore.copy(controls.target).sub(camera.position).normalize();
    right.crossVectors(fore, new Vector3(0, 1, 0)).normalize();
    up.crossVectors(right, fore);
    const side = (k: number) => look.sideStep * [0, 1, 2, 3, 0, 3.5, 2.5, 1.5][k];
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
    // on the glass: palms, the ball, and the eye going through
    const events = story.glassEvents().slice(0, 7);
    for (let i = 0; i < 8; i++) {
      const e = events[i];
      if (i === 7 && look.travel) {
        const p = eyeAt(crossAt).p;
        put(17 + i, p.x, p.y, crossAt, 2);
        put(25 + i, 0, 0.35, 0, 0);
      } else if (e) {
        put(17 + i, e.x, e.y, e.t, e.kind);
        put(25 + i, e.hold, e.kind === 2 ? 0.75 : 0.25, 0, 0);
      } else {
        put(17 + i, 0, 0, 0, 0);
        put(25 + i, 0, 0, 0, 0);
      }
    }
    device.queue.writeBuffer(params, 0, data);
    device.queue.writeBuffer(
      shown,
      0,
      new Float32Array([cw, ch, look.exposure * lift, look.grain, state.hold === null ? state.frame % 64 : 0, look.vignette, look.bloom, look.spread, 0, 0, 0, 1, 0, 1, 0, look.colour]),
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
    draw(p.traced, tracePipe, traceBind);
    p.down.forEach((b, i) => draw(p.glows[i], downPipe, b));
    for (let i = GLOWS - 2; i >= 0; i--) draw(p.glows[i], upPipe, p.up[i], true);
    draw(context.getCurrentTexture().createView(), showPipe, p.show);
    device.queue.submit([encoder.finish()]);
    state.frame++;
    stats.update();
  };
  wrap.resize = () => {};
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    controls.dispose();
    device.destroy();
  };
  Object.assign(window, { __echo: { look, state, changed, device, camera, controls, story: () => story, render: () => wrap.render!({} as never) } });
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
