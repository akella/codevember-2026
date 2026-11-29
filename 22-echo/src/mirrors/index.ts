// Echo, the mirror room: a mannequin throws a glowing ball to his reflection in a mirror that shows the room half a
// loop late; it catches, throws back, and he catches what he threw. The other mirrors are late by other amounts, and
// every bounce adds its mirror's delay, so the room is full of him at every moment of the throw. See mirrors.wgsl
// and figure.ts.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Color, PerspectiveCamera, Vector3 } from "three";
import { frameCap } from "../cap.ts";
import { makeThrow } from "./figure.ts";
import traceCode from "./mirrors.wgsl?raw";
import showCode from "../show.wgsl?raw";

const SAMPLES = 600; // poses a loop
const GLOWS = 7;

export const look = {
  // the throw
  loop: 6,
  hold: 2,
  gravity: 1.6, // low: a lantern more than a ball, it floats from room to room
  ball: 0.1,
  // the mirrors: the one he throws into is `front` of a loop late, the one behind him the rest of a loop; going round
  // the room from the front each is `step` loops later
  front: 0.5,
  step: 0.125,
  bounces: 10,
  tint: 0.9,
  // the glass he throws through rings where the ball goes
  ripple: 0.0007,
  rippleSpeed: 1.1,
  rippleWave: 0.2,
  rippleLife: 1.6,
  rippleWidth: 0.3,
  // the room
  apothem: 5,
  mirror: 2.4, // how far in front of him the glass is
  side: -0.9, // how far left of the middle of the room he stands (away from the eye's way round)
  ceiling: 7.5,
  archWidth: 1.8,
  archFoot: 3.1,
  frame: 0.07,
  bronze: 0.7,
  // light
  ballPower: 2.2,
  ballGlow: 14,
  ballTone: "#ffd9a8",
  sky: 2.6,
  skyTone: "#9a86b8",
  skyWide: 2.2,
  ambient: 0.03,
  polish: 0.55,
  bodyTone: "#e9e4dc",
  sheen: 0.35,
  // the eye: still, or going after the ball through the glass and on through the room behind it into the next,
  // which is the first again (two loops of the throw)
  travel: true,
  orbit: 10.55, // how far from O it goes (everyone it passes is 13.4 off, the glass it goes through 12.07 ± 1.8)
  outward: 0.55, // how much it looks out toward them
  eyeRing: true, // the glass rings where it goes through too
  fov: 50,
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
  loop: [2, 12, 0.1], hold: [0.6, 2, 0.01], gravity: [1, 12, 0.1], ball: [0.04, 0.2, 0.005],
  front: [0.05, 0.95, 0.005], step: [0, 0.5, 0.005], bounces: [0, 24, 1], tint: [0.5, 1, 0.005],
  ripple: [0, 0.01, 0.0001], rippleSpeed: [0.2, 4, 0.01], rippleWave: [0.02, 0.5, 0.005], rippleLife: [0.2, 5, 0.05], rippleWidth: [0.05, 1.5, 0.01],
  apothem: [3, 8, 0.05], mirror: [1.2, 4, 0.05], side: [-1.5, 1.5, 0.01], ceiling: [3, 12, 0.1], archWidth: [0.4, 2, 0.01], archFoot: [0.5, 5, 0.05], frame: [0, 0.3, 0.005], bronze: [0, 2, 0.01],
  ballPower: [0, 10, 0.01], ballGlow: [0, 60, 0.1], sky: [0, 4, 0.01], skyWide: [0.3, 3, 0.01], ambient: [0, 0.2, 0.001], polish: [0, 1, 0.01], sheen: [0, 2, 0.01],
  fov: [20, 100, 1], orbit: [10.4, 13.6, 0.01], outward: [-1, 1, 0.01],
  exposure: [0.1, 6, 0.01], bloom: [0, 0.6, 0.005], spread: [0.3, 1.2, 0.01], colour: [0, 2, 0.01], grain: [0, 0.1, 0.005], vignette: [0, 1.5, 0.01], detail: [0.1, 4, 0.1], samples: [1, 4, 1],
};
const rethrow = new Set(["loop", "hold", "gravity", "ball", "mirror", "side", "apothem", "front"]);

const tone = (hex: string, power = 1) => new Color(hex).toArray().map((v) => v * power);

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

  const data = new Float32Array(21 * 4);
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

  const state = { frame: 0, hold: null as number | null, time: 0, made: 1 };
  let poses: GPUBuffer;
  let traceBind: GPUBindGroup;
  let thrown = makeThrow(look);
  const rethrowAll = () => {
    thrown = makeThrow(look);
    const table = thrown.table(SAMPLES);
    poses?.destroy();
    poses = device.createBuffer({ size: table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(poses, 0, table);
    traceBind = bind(tracePipe, { 0: params, 1: poses });
  };
  rethrowAll();

  // the mirror he throws into (0, straight ahead) is `front` of a loop late, the one behind him (4) and the one back
  // to his right (3) the rest of a loop; the others go round by `step`
  const delays = () =>
    Array.from({ length: 8 }, (_, k) =>
      look.loop * (k === 0 ? look.front : k === 4 || k === 3 ? 1 - look.front : 0.5 + look.step * (k < 4 ? k : k - 8)),
    );

  // the travelling eye goes round a point O off to his right, where the lines of the mirror in front (0) and the one
  // back to his right (3) meet, at 45°. Through 0, then through 3 as it is seen in the room behind 0, is the room
  // turned a quarter about O and late by a whole loop: itself. So the eye comes in through 3, passes him as he
  // throws, goes through 0 after the ball, past his reflection, and out through the reflection of 3 in a loop: a
  // sector of the octagon a mirror, and after four loops it is round and home. Everyone it passes is the same way
  // from O (his image, every time), so a circle a little inside them keeps clear of them all
  const centre = () => new Vector3(look.apothem * (1 + Math.SQRT2), 0, look.mirror);
  const sweep = (t: number) => Math.PI * (1.25 - (0.5 * t) / look.loop);
  const travel = (t: number) => {
    const O = centre();
    const th = sweep(t);
    const a = (2 * Math.PI * t) / look.loop;
    const pos = new Vector3(O.x + look.orbit * Math.cos(th), 2.4 + 0.15 * Math.sin(a - 0.6), O.z + look.orbit * Math.sin(th));
    const along = new Vector3(Math.sin(th), 0, -Math.cos(th));
    const out = new Vector3(Math.cos(th), 0, Math.sin(th));
    const ahead = along.addScaledVector(out, look.outward).setY(-0.17 - 0.04 * Math.sin(a - 0.6)).normalize();
    return { pos, ahead, th };
  };
  // put the eye back into the room he is in: before it reaches the glass in front it is in it; after, in the room
  // behind the glass, which is it reflected and `front` of a loop late
  const unfold = (pos: Vector3, dirs: Vector3[], th: number) => {
    if (th > Math.PI) return { delay: 0 };
    pos.z = 2 * look.mirror - pos.z;
    dirs.forEach((d) => (d.z = -d.z));
    return { delay: look.front * look.loop };
  };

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
    camera.position.set(-2.0, 0.9, -3.2);
    controls.target.set(0.4, 1.9, 1.8);
    controls.update();
  };
  placeEye();

  const stats = new Stats();
  document.body.append(stats.dom);
  const gui = new GUI();
  const folders: Record<string, (keyof typeof look)[]> = {
    throw: ["loop", "hold", "gravity", "ball"],
    mirrors: ["front", "step", "bounces", "tint", "ripple", "rippleSpeed", "rippleWave", "rippleLife", "rippleWidth"],
    room: ["apothem", "mirror", "side", "ceiling", "archWidth", "archFoot", "frame", "bronze"],
    light: ["ballPower", "ballGlow", "ballTone", "sky", "skyTone", "skyWide", "ambient", "polish", "bodyTone", "sheen"],
    eye: ["travel", "orbit", "outward", "eyeRing", "fov"],
    picture: ["exposure", "bloom", "spread", "colour", "grain", "vignette", "detail", "samples"],
  };
  const changed = (k: string) => {
    if (rethrow.has(k)) rethrowAll();
  };
  for (const [name, keys] of Object.entries(folders)) {
    const f = gui.addFolder(name).close();
    for (const k of keys) {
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
    const t = (((state.hold ?? clock) % look.loop) + look.loop) % look.loop;
    state.time = t;
    const [cw, ch] = [canvas.width, canvas.height];
    const share = Math.min(1, Math.sqrt((look.detail * 1e6) / (cw * ch)));
    const [w, h] = [Math.max(16, Math.round(cw * share)), Math.max(16, Math.round(ch * share))];
    const key = `${w} ${h} ${cw} ${ch}`;
    if (pics?.key !== key) makePics(key, w, h);

    controls.update();
    const aspect = cw / ch;
    const half = Math.tan((look.fov * Math.PI) / 360) * Math.max(1, 1.4 / aspect);
    const eyeAt = camera.position.clone();
    let late = 0;
    let sweepNow = 0;
    if (look.travel) {
      const { pos, ahead, th } = travel(t);
      eyeAt.copy(pos);
      fore.copy(ahead);
      sweepNow = th;
    } else fore.copy(controls.target).sub(camera.position).normalize();
    right.crossVectors(fore, new Vector3(0, 1, 0)).normalize();
    up.crossVectors(right, fore);
    if (look.travel) late = unfold(eyeAt, [fore, right, up], sweepNow).delay;
    const d = delays();
    const put = (slot: number, ...v: number[]) => data.set(v, slot * 4);
    put(0, w, h, t - late, look.loop);
    put(1, ...eyeAt.toArray(), 0);
    put(2, ...right.clone().multiplyScalar(half * aspect).toArray(), 0);
    put(3, ...up.clone().multiplyScalar(half).toArray(), 0);
    put(4, ...fore.toArray(), 0);
    put(5, ...d.slice(0, 4));
    put(6, ...d.slice(4));
    put(7, look.apothem, look.mirror - look.apothem, look.ceiling, look.bounces);
    put(8, look.archWidth, look.archFoot, look.frame, look.tint);
    put(9, look.ballPower, look.sky, look.ambient, look.polish);
    put(10, ...tone(look.ballTone), look.ballGlow);
    put(11, ...tone(look.skyTone), look.skyWide);
    put(12, ...tone(look.bodyTone), look.sheen);
    put(13, state.frame, look.samples, look.ripple, look.bronze);
    const f = look.front * look.loop;
    const [ah, bh] = [thrown.ahead, thrown.behind];
    // rings on the glass: where each ball goes through (across the panel from its middle, up, when, which mirror),
    // and where the travelling eye does
    const C = new Vector3(0, 0, look.mirror - look.apothem);
    const across = (p: Vector3, k: number) => {
      const a = (k * Math.PI) / 4;
      return p.clone().sub(C).dot(new Vector3(Math.cos(a), 0, -Math.sin(a)));
    };
    const at = (v: number[]) => new Vector3(v[0], v[1], v[2]);
    put(14, across(at(ah.at), 0), ah.at[1], ah.t, 0);
    put(15, across(at(ah.at), 0), ah.at[1], ah.t - f, 0);
    put(16, across(at(bh.at).setZ(look.mirror - 2 * look.apothem), 4), bh.at[1], bh.t, 4);
    put(17, across(at(bh.at).setZ(look.mirror - 2 * look.apothem), 4), bh.at[1], bh.t - f, 4);
    const eyeRing = look.travel ? look.eyeRing : 0;
    const through0 = travel(look.loop * 0.5).pos;
    const through3 = travel(0).pos;
    put(18, across(through0, 0), through0.y, look.loop * 0.5, eyeRing ? 0 : -1);
    put(19, across(through3, 3), through3.y, 0, eyeRing ? 3 : -1);
    put(20, look.rippleSpeed, look.rippleWave, look.rippleLife, look.rippleWidth);
    device.queue.writeBuffer(params, 0, data);
    device.queue.writeBuffer(
      shown,
      0,
      new Float32Array([cw, ch, look.exposure, look.grain, state.hold === null ? state.frame % 64 : 0, look.vignette, look.bloom, look.spread, 0, 0, 0, 1, 0, 1, 0, look.colour]),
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
  Object.assign(window, { __echo: { look, state, changed, device, camera, controls, thrown: () => thrown, render: () => wrap.render!({} as never) } });
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 6000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch as Sketch<"webgpu">, settings);
