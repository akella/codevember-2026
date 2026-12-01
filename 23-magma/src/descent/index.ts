// Lava descending in folds, again and again, each descent twice as big (descent.html). The scene is self-similar about a
// point far upstream, so the camera flying from c to 2c in one loop sees the same picture again: an exact infinite loop.
// The rock over one level is baked once (descent.wgsl fsBake, fsAO); the lava and its travelling folds are evaluated live
// while a full-screen pass marches the height field; then bloom and the finish of junction/post.wgsl.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import code from "./descent.wgsl?raw";
import postCode from "../junction/post.wgsl?raw";

const LEVELS = 6;
const RW = 6144, RH = 2048, SW = 2048, RPL = 512, NL = 5; // as in descent.wgsl
export const look = {
  period: 14, // seconds of the loop (the camera flies one level)
  hold: -1, // loop phase to hold at (0..1), -1 runs
  m: 1, // octaves per level (each level is 2^m times the one before)
  A: 0.4, // depth of the first plateau under the origin line
  fd: 0.6, // where along the level the descent starts
  S0: 0.1, // half width of the channel over the distance from the origin
  B: 0.12, // share of the drop taken by the plateau's slope
  bankH: 0.012,
  lavaDepth: 0.0,
  relief: 0.5,
  folds: 16, // folds per level
  foldAmp: 1.7,
  alpha: 0.6, // how much the folds stretch on the descent and bunch at its foot
  lean: 0.55, // crest leans downstream (1 upright)
  creaseP: 0.4, // lower: fuller lobes, tighter creases
  bow: 0.035,
  wrinkle: 0.5,
  albedo: 1.0,
  rough: 0.33,
  crumple: 1.0,
  shadow: 1.0,
  sunAz: 160, // degrees from +x (90 = from downstream, against the camera)
  sunEl: 28,
  sun: 2.0,
  sky: 0.35,
  gain: 2.2,
  rockGlow: 1.0,
  fog: 0.5,
  creaseGlow: 0.45,
  stretchGlow: 0.1,
  edgeGlow: 0.2,
  footGlow: 0.15,
  camH: 0.33, // height of the camera over the plateau, over its distance from the origin
  pitch: 18,
  sway: 0.0,
  back: 1, // 1: the camera looks back up the flow as it goes down
  lookAhead: 0.5, // the camera turns toward where the channel is this far on (levels)
  fov: 50,
  exposure: 1.0,
  bloom: 0.05,
  grain: 0.01,
  vignette: 0.5,
  debug: 0,
  budget: 2.0, // megapixels the picture is made at, at most
  march: 0, // 1: ray march the height field instead of drawing it as a mesh
  meshW: 1024, // columns of the mesh
  meshR: 384, // its rows a level
};
const ranges: Record<string, [number, number, number]> = {
  period: [3, 60, 0.5], hold: [-1, 1, 0.001], m: [1, 2, 1], A: [0.05, 0.6, 0.005], fd: [0.2, 0.85, 0.01], S0: [0.05, 0.5, 0.005], B: [0, 0.5, 0.01], bankH: [0, 0.1, 0.001], lavaDepth: [0, 0.05, 0.001], relief: [0, 3, 0.01],
  folds: [3, 16, 1], foldAmp: [0, 3, 0.01], alpha: [0, 0.9, 0.01], lean: [0, 1, 0.01], creaseP: [0.15, 1.5, 0.01], bow: [0, 0.2, 0.001], wrinkle: [0, 4, 0.01],
  albedo: [0.2, 3, 0.01], rough: [0.05, 1, 0.01], crumple: [0, 3, 0.01], shadow: [0, 1, 0.01], sunAz: [-180, 180, 1], sunEl: [3, 89, 1], sun: [0, 10, 0.01], sky: [0, 3, 0.01],
  gain: [0, 20, 0.01], rockGlow: [0, 5, 0.01], fog: [0, 2, 0.01], creaseGlow: [0, 3, 0.01], stretchGlow: [0, 3, 0.01], edgeGlow: [0, 3, 0.01], footGlow: [0, 3, 0.01],
  camH: [0.02, 0.6, 0.001], pitch: [0, 89, 0.5], sway: [0, 0.2, 0.001], back: [0, 1, 1], lookAhead: [0.05, 2, 0.01], fov: [15, 100, 0.5], exposure: [0.1, 6, 0.01], bloom: [0, 1, 0.005], grain: [0, 0.08, 0.001], vignette: [0, 1.5, 0.01], debug: [0, 1, 1], budget: [0.3, 8, 0.1], march: [0, 1, 1], meshW: [256, 4096, 1], meshR: [64, 2048, 1],
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const given = new URLSearchParams(location.search).get("set");
  if (given) Object.assign(look, JSON.parse(given));
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU is not available");
  if (!adapter.features.has("float32-filterable")) throw new Error("needs float32-filterable");
  const device = await adapter.requestDevice({ requiredFeatures: ["float32-filterable"] });
  device.addEventListener("uncapturederror", (e) => console.error("magma: gpu error", (e as GPUUncapturedErrorEvent).error.message));
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const HDR: GPUTextureFormat = "rgba16float";
  const module = async (src: string, name: string) => {
    const m = device.createShaderModule({ code: src, label: name });
    for (const msg of (await m.getCompilationInfo()).messages) console.error(`magma: ${name}:${msg.lineNum}:${msg.linePos} ${msg.type}: ${msg.message}`);
    return m;
  };
  const dm = await module(code, "descent");
  const pm = await module(postCode, "post");

  const R_USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const tex = (w: number, h: number, fmt: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format: fmt, usage });
  const dummy = tex(1, 1, HDR, GPUTextureUsage.TEXTURE_BINDING);
  const texH = tex(RW, RH, "r32float", R_USE);
  const texI = tex(RW, RH, "rgba8unorm", R_USE);
  const texA = tex(RW, RH, "r8unorm", R_USE);
  const texD = tex(RW, RH, "rgba8unorm", R_USE);
  const texM = tex(RW, RH, "rgba16float", R_USE);
  const texS = tex(SW, RPL * NL, "r32float", R_USE);
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const along = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "repeat" });
  const F = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: F, texture: { sampleType: "unfilterable-float" as const } })),
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
    ],
  });
  // r32float is filterable here (float32-filterable), so declare the main pass's textures as float
  const VF = GPUShaderStage.VERTEX | F;
  const layoutMain = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: VF, texture: { sampleType: "float" as const } })),
      { binding: 4, visibility: VF, sampler: { type: "filtering" } },
      { binding: 5, visibility: VF, texture: { sampleType: "float" } },
      { binding: 6, visibility: VF, sampler: { type: "filtering" } },
      { binding: 7, visibility: VF, texture: { sampleType: "float" } },
      { binding: 8, visibility: VF, texture: { sampleType: "float" } },
    ],
  });
  const postLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      ...[1, 2, 3].map((binding) => ({ binding, visibility: F, texture: { sampleType: "float" as const } })),
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
    ],
  });
  const ADD: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const pipe = (m: GPUShaderModule, l: GPUBindGroupLayout, vert: string, entryPoint: string, fmts: GPUTextureFormat[], blend?: GPUBlendState, depth = false) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [l] }),
      vertex: { module: m, entryPoint: vert },
      fragment: { module: m, entryPoint, targets: fmts.map((format) => ({ format, blend })) },
      primitive: { topology: "triangle-list" },
      depthStencil: depth ? { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" } : undefined,
    });
  const pBake = pipe(dm, layout, "vsFull", "fsBake", ["r32float", "rgba8unorm", "rgba8unorm", "rgba16float"]);
  const pAO = pipe(dm, layout, "vsFull", "fsAO", ["r8unorm"]);
  const pMain = pipe(dm, layoutMain, "vsFull", "fsMain", [HDR]);
  const pMesh = pipe(dm, layoutMain, "vsMesh", "fsMesh", [HDR], undefined, true);
  const pDump = pipe(dm, layoutMain, "vsFull", "fsDump", ["rgba32float", "rgba8unorm"]);
  const pDump2 = pipe(dm, layoutMain, "vsFull", "fsDump2", ["rgba32float", "rgba32float"]);
  const pSurf = pipe(dm, layoutMain, "vsFull", "fsSurf", ["r32float"]);
  const pDown = pipe(pm, postLayout, "vs", "fsDown", [HDR]);
  const pUp = pipe(pm, postLayout, "vs", "fsUp", [HDR], ADD);
  const pFinal = pipe(pm, postLayout, "vs", "fsFinal", [format]);
  const uniform = (floats: number) => device.createBuffer({ size: floats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const NU = 84;
  const UB = uniform(NU);
  const bgOf = (l: GPUBindGroupLayout, t: GPUTexture[]) =>
    device.createBindGroup({
      layout: l,
      entries: [
        { binding: 0, resource: { buffer: UB } },
        ...[0, 1, 2].map((i) => ({ binding: i + 1, resource: (t[i] ?? dummy).createView() })),
        { binding: 4, resource: along },
        ...(t.length > 3 ? [{ binding: 5, resource: t[3].createView() }, { binding: 6, resource: linear }, { binding: 7, resource: t[4].createView() }, { binding: 8, resource: t[5].createView() }] : []),
      ],
    });
  const d1 = tex(1, 1, "r32float", GPUTextureUsage.TEXTURE_BINDING);
  const bgBake = bgOf(layout, [d1, d1, d1]);
  const bgAO = bgOf(layout, [texH, d1, d1]);
  const dRG = tex(1, 1, "r32float", GPUTextureUsage.TEXTURE_BINDING);
  const bgSurf = bgOf(layoutMain, [texH, texI, texA, dRG, texD, texM]);
  const bgMain = bgOf(layoutMain, [texH, texI, texA, texS, texD, texM]);
  const postBind = (ub: GPUBuffer, a: GPUTexture, b?: GPUTexture) =>
    device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: a.createView() },
        { binding: 2, resource: (b ?? dummy).createView() },
        { binding: 3, resource: dummy.createView() },
        { binding: 4, resource: linear },
      ],
    });

  type Pics = { key: string; all: GPUTexture[]; hdr: GPUTexture; depth: GPUTexture; bl: GPUTexture[]; downs: GPUBindGroup[]; ups: GPUBindGroup[]; final: GPUBindGroup; finalUB: GPUBuffer };
  let pics: Pics | undefined;
  const makePics = (key: string, w: number, h: number) => {
    pics?.all.forEach((t) => t.destroy());
    const hdr = tex(w, h, HDR, R_USE);
    const depth = tex(w, h, "depth24plus", GPUTextureUsage.RENDER_ATTACHMENT);
    const sizes: [number, number][] = [];
    let [sw, sh] = [w, h];
    for (let i = 0; i < LEVELS; i++) {
      [sw, sh] = [Math.max(1, sw >> 1), Math.max(1, sh >> 1)];
      sizes.push([sw, sh]);
    }
    const bl = sizes.map(([a, b]) => tex(a, b, HDR, R_USE));
    const downs = sizes.map((s, i) => {
      const [srcW, srcH] = i === 0 ? [w, h] : sizes[i - 1];
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / srcW, 1 / srcH, 0, 0, 0, 0, 0, 0, 1 / s[0], 1 / s[1], 0, 0]));
      return postBind(ub, i === 0 ? hdr : bl[i - 1]);
    });
    const ups: GPUBindGroup[] = [];
    for (let i = LEVELS - 1; i >= 1; i--) {
      const ub = uniform(20);
      device.queue.writeBuffer(ub, 0, new Float32Array([1 / sizes[i][0], 1 / sizes[i][1], 0, 0, 1.0, 0, 0, 0, 1 / sizes[i - 1][0], 1 / sizes[i - 1][1], 0, 0]));
      ups.push(postBind(ub, bl[i]));
    }
    const finalUB = uniform(20);
    pics = { key, all: [hdr, depth, ...bl], hdr, depth, bl, downs, ups, final: postBind(finalUB, hdr, bl[0]), finalUB };
  };

  const camera = new PerspectiveCamera(look.fov, 1, 0.002, 200);
  camera.up.set(0, 0, 1);
  const vp = new Matrix4();
  const ivp = new Matrix4();
  const proj = new Matrix4();
  const vpw = new Matrix4();

  const stats = new Stats();
  stats.dom.id = "stats";
  document.body.appendChild(stats.dom);
  const gui = new GUI();
  for (const k of Object.keys(look) as (keyof typeof look)[]) {
    const [lo, hi, st] = ranges[k];
    gui.add(look, k, lo, hi, st);
  }
  gui.close();

  const state = { frame: 0, simTime: 0, phase: 0 };
  const arr = new Float32Array(NU);
  let bakeKey = "";
  let last = performance.now();
  wrap.render = (props?: { playhead?: number; exporting?: boolean }) => {
    const now = performance.now();
    state.simTime += Math.min(0.05, (now - last) / 1000);
    last = now;
    // when ssam records, follow its playhead so the film is the loop
    const ph = look.hold >= 0 ? look.hold : props?.exporting && props.playhead !== undefined ? props.playhead : (state.simTime / look.period) % 1;
    state.phase = ph;
    // the picture is made at most `budget` megapixels and scaled up in the finish (past ~2 MP this pass falls off a cliff)
    const [cw, ch] = [canvas.width, canvas.height];
    const kb = Math.min(1, Math.sqrt((look.budget * 1e6) / (cw * ch)));
    const [w, h] = [Math.round(cw * kb), Math.round(ch * kb)];
    if (pics?.key !== `${w} ${h}`) makePics(`${w} ${h}`, w, h);
    const p = pics!;
    // the camera: c(phase) = 2^(m phase) c0(phase), with c0 periodic, so phase 1 is phase 0 scaled up
    const sc = 2 ** (look.m * ph);
    // it follows the channel's centre (chan() in descent.wgsl), a little behind where it is
    const cen = (f: number) => look.S0 * (0.45 * Math.sin(2 * Math.PI * f + 1) + 0.15 * Math.sin(4 * Math.PI * f + 2.5));
    const sw = look.sway * Math.sin(2 * Math.PI * ph) + cen(ph);
    const eye = new Vector3(sw * sc, sc, (-look.A + look.camH) * sc);
    const pitch = (look.pitch * Math.PI) / 180;
    // it looks back up the flow (back = 1) or down it, turned toward the channel's centre lookAhead levels away
    const la = look.back ? -look.lookAhead : look.lookAhead;
    const fb = (((ph + la) % 1) + 1) % 1;
    const yT = sc * 2 ** (look.m * la);
    const hx = cen(fb) * yT - eye.x, hy = yT - eye.y;
    const hl = Math.hypot(hx, hy);
    camera.position.copy(eye);
    camera.lookAt(eye.clone().add(new Vector3((hx / hl) * Math.cos(pitch), (hy / hl) * Math.cos(pitch), -Math.sin(pitch))));
    camera.fov = look.fov;
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    ivp.copy(vp).invert();
    // three's clip depth runs -1..1, WebGPU's 0..1
    proj.copy(camera.projectionMatrix);
    const pe = proj.elements;
    for (let c = 0; c < 4; c++) pe[c * 4 + 2] = 0.5 * pe[c * 4 + 2] + 0.5 * pe[c * 4 + 3];
    vpw.multiplyMatrices(proj, camera.matrixWorldInverse);
    const az = (look.sunAz * Math.PI) / 180;
    const el = (look.sunEl * Math.PI) / 180;
    arr.set(ivp.elements, 0);
    arr.set([eye.x, eye.y, eye.z, ph], 16);
    arr.set([look.m, look.A, look.fd, look.S0], 20);
    arr.set([look.B, look.bankH, look.lavaDepth, look.relief], 24);
    arr.set([look.folds, look.foldAmp, ph * 1.0, look.alpha], 28);
    arr.set([look.lean, look.creaseP, look.bow, look.wrinkle], 32);
    arr.set([look.albedo, look.rough, look.crumple, look.shadow], 36);
    arr.set([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), look.sun], 40);
    arr.set([look.sky, look.gain, look.rockGlow, look.fog], 44);
    arr.set([look.creaseGlow, look.stretchGlow, look.edgeGlow, look.footGlow], 48);
    // the surface bake starts a level behind the camera's
    arr.set([w, h, look.debug, Math.floor(Math.log2(eye.y) / look.m) - (look.back ? NL - 1 : 1)], 52);
    const gw = Math.round(look.meshW), gr = Math.round(look.meshR);
    arr.set([gw, gr * NL + 1, gr, 0], 56);
    arr.set(vpw.elements, 60);
    device.queue.writeBuffer(UB, 0, arr);
    device.queue.writeBuffer(p.finalUB, 0, new Float32Array([0, 0, 0, 0, look.bloom, look.exposure, look.grain, look.vignette, 1 / cw, 1 / ch, (state.frame % 997) * 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const draw = (targets: GPUTexture[], pl: GPURenderPipeline, b: GPUBindGroup, load: GPULoadOp = "clear") => {
      const r = enc.beginRenderPass({ colorAttachments: targets.map((tg) => ({ view: tg.createView(), loadOp: load, storeOp: "store" as const, clearValue: [0, 0, 0, 1] })) });
      r.setPipeline(pl);
      r.setBindGroup(0, b);
      r.draw(3);
      r.end();
    };
    const bk = `${look.m} ${look.A} ${look.fd} ${look.S0} ${look.B} ${look.bankH} ${look.relief} ${look.crumple}`;
    if (bk !== bakeKey) {
      draw([texH, texI, texD, texM], pBake, bgBake);
      draw([texA], pAO, bgAO);
      bakeKey = bk;
    }
    draw([texS], pSurf, bgSurf);
    if (look.march) draw([p.hdr], pMain, bgMain);
    else {
      const r = enc.beginRenderPass({
        colorAttachments: [{ view: p.hdr.createView(), loadOp: "clear", storeOp: "store", clearValue: [0.0175, 0.004, 0.002, 1] }],
        depthStencilAttachment: { view: p.depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      r.setPipeline(pMesh);
      r.setBindGroup(0, bgMain);
      r.draw(6 * (gw - 1) * gr * NL);
      r.end();
    }
    p.downs.forEach((b, i) => draw([p.bl[i]], pDown, b));
    p.ups.forEach((b, i) => draw([p.bl[LEVELS - 2 - i]], pUp, b, "load"));
    const fr = enc.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    fr.setPipeline(pFinal);
    fr.setBindGroup(0, p.final);
    fr.draw(3);
    fr.end();
    device.queue.submit([enc.finish()]);
    state.frame++;
    stats.update();
  };
  wrap.resize = () => {};
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    device.destroy();
  };
  const step = async () => {
    const t0 = performance.now();
    wrap.render!({} as never);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - t0;
  };
  // this frame's surface on a grid of DW x DRL a level over the NL levels from rs.w, for blender/descent.py
  const DW = 2048, DRL = 512;
  const dump = async () => {
    const DH = DRL * NL;
    // two passes (a colour attachment set may hold 32 bytes a pixel): a = rock z, lava z, heat, occ; b = rock tone, cavity,
    // crumbly, seams; c = the folds' phases + wavelength; d = their amplitudes + stretch
    const fmt = { a: "rgba32float", b: "rgba8unorm", c: "rgba32float", d: "rgba32float" } as const;
    const T: Record<string, GPUTexture> = {}, Bf: Record<string, GPUBuffer> = {};
    const enc = device.createCommandEncoder();
    for (const k of Object.keys(fmt) as (keyof typeof fmt)[]) {
      const bp = fmt[k] === "rgba8unorm" ? 4 : 16;
      T[k] = tex(DW, DH, fmt[k], GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC);
      Bf[k] = device.createBuffer({ size: DW * DH * bp, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    }
    for (const [p, ks] of [[pDump, ["a", "b"]], [pDump2, ["c", "d"]]] as const) {
      const r = enc.beginRenderPass({ colorAttachments: ks.map((k) => ({ view: T[k].createView(), loadOp: "clear" as const, storeOp: "store" as const, clearValue: [0, 0, 0, 0] })) });
      r.setPipeline(p);
      r.setBindGroup(0, bgMain);
      r.draw(3);
      r.end();
    }
    for (const k of Object.keys(fmt) as (keyof typeof fmt)[]) enc.copyTextureToBuffer({ texture: T[k] }, { buffer: Bf[k], bytesPerRow: DW * (fmt[k] === "rgba8unorm" ? 4 : 16) }, [DW, DH]);
    device.queue.submit([enc.finish()]);
    await Promise.all(Object.values(Bf).map((b) => b.mapAsync(GPUMapMode.READ)));
    const out: Record<string, Uint8Array> = {};
    for (const k of Object.keys(fmt)) {
      out[k] = new Uint8Array(Bf[k].getMappedRange().slice(0));
      Bf[k].destroy();
      T[k].destroy();
    }
    const t = new Vector3();
    camera.getWorldDirection(t);
    const meta = {
      DW, DRL, NL, i0: arr[55], m: look.m, SMAX: 0.8, SIG: 1.5, eye: camera.position.toArray(), dir: t.toArray(), up: camera.up.toArray(),
      fov: camera.fov, aspect: camera.aspect, sun: [arr[40], arr[41], arr[42], arr[43]], sky: look.sky, phase: state.phase, look: { ...look },
    };
    return { meta, ...out };
  };
  // the shot tools move a camera and its controls; here the camera is the loop's, so they are stand-ins
  const controls = { target: new Vector3(), update: () => {} };
  Object.assign(window, { __magma: { look, state, device, camera, controls, step, dump, probe: async () => ({ phase: state.phase }) } });
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: Math.min(window.devicePixelRatio, 2), animate: true, duration: look.period * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch as Sketch<"webgpu">, settings);
