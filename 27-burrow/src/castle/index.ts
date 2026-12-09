import { onProgress, progress, whenIdle } from "./loading"; // first: listens before any texture starts
import { createRangeSwitch } from "./rangeSwitch";
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import {
  Color,
  DirectionalLight,
  HalfFloatType,
  RenderTarget,
  Vector2,
  HemisphereLight,
  Matrix4,
  NoToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { updateCamera, bakeCameraPath } from "./cameraRig";
import { createCastle } from "./castle";
import { createFarHills } from "./farHills";
import { createIsland } from "./island";
import { createIslandMatte } from "./islandMatte";
import { createClouds } from "./clouds";
import { DEBUG, HDR_PREVIEW, SIZE, LOOP_LENGTH, LOOP_SECONDS, NOISE_TILE, QUALITY, WIND_TILES_PER_LOOP } from "./config";
import { createFlowers } from "./flowers";
import { U, type N } from "./globals";
import { createGrass } from "./grass";
import { createPost, POST } from "./post";
import { createRider } from "./rider";
import { createPollen } from "./pollen";
import { createFogNode, createSky } from "./sky";
import { createTerrain } from "./terrain";
import { createPowerLine } from "./powerline";
import { createSunflowers, loadSunflowerModel } from "./sunflowers";
import { createCottages } from "./cottages";
import { mix } from "three/tsl";
import { createCypresses } from "./cypresses";

const Q = {
  high: { g0: 720, g1: 640, samples: 4 },
  mid: { g0: 560, g1: 480, samples: 4 },
  low: { g0: 400, g1: 360, samples: 1 },
}[QUALITY as "high" | "mid" | "low"] ?? { g0: 720, g1: 640, samples: 4 };

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }

  // ?hdr → rgba16float canvas with 'extended' tone mapping (EDR on macOS)
  // ?prof: GPU timestamps per pass + CPU time per frame → window.__prof()
  const PROF = new URLSearchParams(location.search).has("prof");
  const renderer = new WebGPURenderer({ canvas, antialias: false, trackTimestamp: PROF, ...(HDR_PREVIEW ? { outputType: HalfFloatType } : {}) } as N);
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  await renderer.init();

  const camera = new PerspectiveCamera(52, width / height, 0.1, 30000);
  const scene = new Scene();
  scene.background = new Color(0x2040c0);
  scene.fogNode = createFogNode();

  // ---------------------------------------------------------------- lights
  const sun = new DirectionalLight(new Color(1.0, 0.95, 0.84), 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const SH = 60;
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 500 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  const hemi = new HemisphereLight(new Color(0.34, 0.52, 1.0), new Color(0.16, 0.2, 0.06), 1.15);
  scene.add(hemi);

  // ---------------------------------------------------------------- world
  scene.add(createSky());
  scene.add(createTerrain());
  scene.add(createPowerLine());
  scene.add(createCottages());
  scene.add(createCypresses());
  scene.add(
    createGrass({
      count: Q.g0,
      size: LOOP_LENGTH / 3,
      segments: 4,
      height: [0.13, 0.4],
      width: [0.03, 0.05],
      fadeIn: [-1, 0],
      fadeOut: [17, 25],
      center: U.grassCenter0,
      flowers: false,
    }),
  );
  scene.add(
    createGrass({
      count: Q.g1,
      size: LOOP_LENGTH,
      segments: 2,
      height: [0.17, 0.45],
      width: [0.08, 0.14],
      fadeIn: [15, 23],
      fadeOut: [95, 140],
      center: U.grassCenter1,
      flowers: false,
    }),
  );
  scene.add(
    createFlowers({ count: 260, size: LOOP_LENGTH / 3, center: U.grassCenter0, fade: [20, 26], headSize: [0.018, 0.03], density: 0.5 }),
  );
  scene.add(
    createFlowers({ count: 300, size: LOOP_LENGTH, center: U.grassCenter1, fade: [70, 110], headSize: [0.05, 0.08], density: 0.3 }),
  );
  // sunflowers, all on one planting grid with per-plant seeds, so hand-overs never move a plant:
  // the GLB plant near, then the same plant with simplified triangles (identical vertices and
  // posing → instant, invisible switches), and atlas cards only where heads are a few pixels
  const sfModel = await loadSunflowerModel();
  const camPath = bakeCameraPath();
  // each LOD's lattice only spans its own distance band inside the view (fov 50°, ±13° yaw over
  // the loop), centred that far ahead of the camera: c0 is 12 m ahead, c1 62 m
  const ahead = (m: number) => mix(U.grassCenter0, U.grassCenter1, (m - 12) / 50);
  const sunflowers = [
    createSunflowers({ stride: 1, rows: 54, perRow: 80, center: U.grassCenter0, near: [-1, -1], far: [13, 17], hardOut: true, shadows: true }, sfModel, "model", camPath),
    createSunflowers({ stride: 1, rows: 91, perRow: 75, center: ahead(19.5), near: [13, 17], far: [26, 32], hardIn: true, hardOut: true, shadows: true }, sfModel, "lod1", camPath),
    createSunflowers({ stride: 1, rows: 148, perRow: 120, center: ahead(33), near: [26, 32], far: [44, 52], hardIn: true, shadows: true }, sfModel, "lod2", camPath),
    createSunflowers({ stride: 1, rows: 285, perRow: 240, center: ahead(70), near: [44, 52], far: [95, 115], thinNext: true, shadows: false }, sfModel, "cards", camPath),
    createSunflowers({ stride: 2, rows: 228, perRow: 245, center: U.grassCenter1, near: [95, 115], far: [135, 160], shadows: false }, sfModel, "cards", camPath),
  ];
  sunflowers.forEach((m) => scene.add(m));
  scene.add(createPollen());
  // per-instance state of all instanced vegetation, recomputed every frame (see setState)
  const vegCompute: N[] = [];
  scene.traverse((o) => o.userData.compute && vegCompute.push(...o.userData.compute));
  const farHills = createFarHills();
  scene.add(farHills.mesh);
  // matte painting by default; ?island3d brings back the procedural rock + 3D castle
  const island = new URLSearchParams(location.search).has("island3d") ? createIsland(createCastle()) : createIslandMatte();
  const islandIs3D = island.children.length > 1;
  scene.add(island);
  const clouds = createClouds();
  scene.add(clouds.mesh);

  const rider = createRider();
  scene.add(rider.root);

  // ---------------------------------------------------------------- post
  const { pipeline, hdrPipeline } = createPost(renderer, scene, camera, Q.samples, HDR_PREVIEW);

  // ---------------------------------------------------------------- debug
  const stats = new Stats();
  document.body.appendChild(stats.dom);
  if (!DEBUG) stats.dom.style.display = "none";
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enabled = false;
  let freeCam = false;
  let paused = false;
  let seekOffset = 0; // debug: jump to a playhead and keep playing
  let seekReq: number | null = null;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "o") {
      freeCam = !freeCam;
      controls.enabled = freeCam;
      if (freeCam) controls.target.copy(rider.root.position).add(new Vector3(0, 1, 0));
    }
    if (e.key === "p") paused = !paused;
    if (e.key === "f") stats.dom.style.display = stats.dom.style.display === "none" ? "" : "none";
    if (e.key === "H") void exportHDR("hlg"); // shift+h: HDR (HLG) export of one loop
    if (e.key === "V") void exportVideo(); // shift+v: SDR H.264 export of one loop at the canvas size
  };
  window.addEventListener("keydown", onKey);
  // expose for console tweaking
  /** debug: pause and render exactly playhead p (with a warm-up frame for motion vectors) */
  const renderAt = (p: number) => {
    paused = true;
    setState(p - 1 / 60 / LOOP_SECONDS, loops);
    pipeline.render();
    setState(p, loops);
    pipeline.render();
    lastPlayhead = p;
  };
  Object.assign(window, { scene, camera, renderer, U, POST, rider, __exportRiderForBake: () => import("./bakeExport").then((m) => m.exportRiderForBake(rider)), __renderAt: renderAt, __refresh: () => paused && lastPlayhead >= 0 && renderAt(lastPlayhead), __seek: (p: number) => (seekReq = p), __exportHDR: (t: "hlg" | "pq" = "hlg", limit?: number) => exportHDR(t, limit) });

  // ---------------------------------------------------------------- loop state
  // Distance is unwrapped (never jumps back) so motion vectors stay continuous
  // across the loop seam; the world is periodic so frame 0 == frame N anyway.
  let loops = 0;
  let lastPlayhead = -1;
  const sunDir = new Vector3();
  const lightView = new Matrix4();
  const fwd = new Vector3();

  function setState(playhead: number, loopIndex: number) {
    const distance = (loopIndex + playhead) * LOOP_LENGTH;
    const loopTime = playhead * LOOP_SECONDS;
    rider.update(distance, playhead, loopTime);
    if (!freeCam) updateCamera(camera, playhead, rider.state.pos, rider.state.forward);
    else controls.update();
    // debug: window.__cam = [x, y, z, fov?] puts the camera in rider space, looking at the rider
    rider.root.updateMatrixWorld(true);
    const dc = (window as unknown as { __cam?: number[] }).__cam;
    if (dc) {
      camera.position.set(dc[0], dc[1], dc[2]).applyMatrix4(rider.root.matrixWorld);
      camera.lookAt(new Vector3(0, 0.9, 0).applyMatrix4(rider.root.matrixWorld));
      if (dc[3]) camera.fov = dc[3];
      camera.updateProjectionMatrix();
    }
    // debug: window.__camW = [px, py, pz, tx, ty, tz, fov?] — world-space camera and target
    const dw = (window as unknown as { __camW?: number[] }).__camW;
    if (dw) {
      camera.position.set(dw[0], dw[1], dw[2]);
      camera.lookAt(dw[3], dw[4], dw[5]);
      if (dw[6]) camera.fov = dw[6];
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();

    // uniforms
    U.camPos.value.copy(camera.position);
    U.rider.value.copy(rider.state.pos);
    U.time.value = loopTime;
    U.phase.value = playhead;
    U.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // wind scroll: whole tiles per loop → periodic
    const [wx, wz] = WIND_TILES_PER_LOOP;
    U.wind.value.set(-wx * NOISE_TILE * playhead, -wz * NOISE_TILE * playhead);
    // grass lattices are centred ahead of the camera
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    U.grassCenter0.value.set(camera.position.x + fwd.x * 12, camera.position.z + fwd.z * 12);
    U.grassCenter1.value.set(camera.position.x + fwd.x * 62, camera.position.z + fwd.z * 62);

    // floating island + castle: always ~1.8 km ahead, never reachable; a slow
    // periodic bob (one cycle per loop) keeps the loop seamless
    const bob = Math.sin(playhead * Math.PI * 2);
    island.position.set(-220, islandIs3D ? 450 + bob * 6 : 360 + bob * 6, rider.state.pos.z - 2100);
    if (islandIs3D) island.rotation.set(bob * 0.006, 0.35 + Math.cos(playhead * Math.PI * 2) * 0.01, 0);
    else {
      // painted card: always square to the camera (yaw only), with a faint sway
      const yaw = Math.atan2(camera.position.x - island.position.x, camera.position.z - island.position.z);
      island.rotation.set(0, yaw, bob * 0.004);
    }
    farHills.update(rider.state.pos.z);
    clouds.update(rider.state.pos.z);

    // shadow camera follows the rider, snapped to shadow texels (no shimmering)
    sunDir.copy(U.sunDir.value);
    // (snapped in loop-local space so every loop gets the identical texel grid)
    const loopOrigin = new Vector3(0, 0, -loopIndex * LOOP_LENGTH);
    const target = rider.state.pos.clone().addScaledVector(fwd, 18).sub(loopOrigin);
    lightView.lookAt(sunDir, new Vector3(0, 0, 0), new Vector3(0, 1, 0));
    const inv = lightView.clone().invert();
    const t = target.clone().applyMatrix4(inv);
    const texel = (2 * SH) / sun.shadow.mapSize.x;
    t.x = Math.round(t.x / texel) * texel;
    t.y = Math.round(t.y / texel) * texel;
    t.applyMatrix4(lightView).add(loopOrigin);
    sun.target.position.copy(t);
    sun.position.copy(t).addScaledVector(sunDir, 220);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();

    // per-instance vegetation state for this frame (placement, culling, fades, wind)
    renderer.compute(vegCompute);
  }

  // ---------------------------------------------------------------- HDR export
  // Renders one loop frame by frame (not tied to rAF, so a background tab can't
  // stall it), encodes HLG/PQ BT.2020 in the shader, reads back half floats and
  // streams them to ffmpeg through the dev server (vite-plugin-hdr.ts).
  let hdrBusy = false;
  async function exportHDR(transfer: "hlg" | "pq" = "hlg", limit = LOOP_SECONDS * 60) {
    const frames = LOOP_SECONDS * 60; // always one loop at 60 fps; `limit` renders just the first N (tests)
    if (hdrBusy) return;
    hdrBusy = true;
    const size = renderer.getDrawingBufferSize(new Vector2());
    const [w, h] = [size.x, size.y];
    const rt = new RenderTarget(w, h, { type: HalfFloatType, depthBuffer: false });
    const hp = hdrPipeline(transfer);
    const overlay = Object.assign(document.createElement("div"), {
      style: "position:fixed;left:12px;top:12px;font:13px monospace;color:#fff;background:#000a;padding:6px 10px;z-index:9",
    });
    document.body.appendChild(overlay);
    const d = new Date();
    const name = `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}-${d.getHours()}.${d.getMinutes()}.${d.getSeconds()}`;
    await fetch("/__hdr/start", { method: "POST", body: JSON.stringify({ width: w, height: h, fps: 60, transfer, name }) });
    const renderTo = () => {
      renderer.setRenderTarget(rt);
      hp.render();
      renderer.setRenderTarget(null);
    };
    const t0 = performance.now();
    // warm-up on the previous frame so frame 0 has valid motion vectors
    POST.frame.value = frames - 1;
    setState((frames - 1) / frames, -1);
    renderTo();
    for (let f = 0; f < Math.min(limit, frames); f++) {
      await tick(); // see exportVideo: one render per animation tick keeps motion vectors right
      POST.frame.value = f;
      setState(f / frames, 0);
      renderTo();
      const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
      await fetch("/__hdr/frame", { method: "POST", body: px as BufferSource });
      if (f % 10 === 0) {
        const el = (performance.now() - t0) / 1000;
        overlay.textContent = `HDR ${transfer.toUpperCase()} export  ${f}/${frames}  ${el.toFixed(0)}s (eta ${((el / (f + 1)) * (frames - f)).toFixed(0)}s)`;
      }
    }
    const r = await (await fetch("/__hdr/end", { method: "POST" })).json();
    console.log("[hdr] export finished", r);
    overlay.textContent = `HDR export ${r.code === 0 ? "done" : "FAILED"}: ${r.file}`;
    setTimeout(() => overlay.remove(), 8000);
    rt.dispose();
    hdrBusy = false;
    lastPlayhead = -1; // re-sync the live loop
  }

  /**
   * SDR film of one loop at the canvas size (?size=1024 for a square): the picture as shown,
   * rendered frame by frame at 60 fps into an 8-bit target (the graded output is already in
   * display space), read back and streamed to ffmpeg (vite-plugin-castle.ts, "sdr" → H.264).
   * Not drawImage(canvas): a WebGPU canvas hands back whatever was last presented, which
   * lags the render by a frame or more.
   */
  // what the renderer's animation tick does before each frame: advance the node frame (motion
  // vectors keep their "previous" matrices per node frame). Done by hand so a film does not
  // wait on requestAnimationFrame, which the browser throttles in a window that is not in front.
  const tick = async () => {
    const r = renderer as unknown as { _nodes: { nodeFrame: { update(): void; frameId: number } }; info: { autoReset: boolean; reset(): void; frame: number } };
    if (r.info.autoReset) r.info.reset();
    r._nodes.nodeFrame.update();
    r.info.frame = r._nodes.nodeFrame.frameId;
  };
  async function exportVideo(limit = LOOP_SECONDS * 60) {
    const frames = LOOP_SECONDS * 60;
    if (hdrBusy) return;
    hdrBusy = true;
    const size = renderer.getDrawingBufferSize(new Vector2());
    const [w, h] = [size.x, size.y];
    const rt = new RenderTarget(w, h, { depthBuffer: false });
    const overlay = Object.assign(document.createElement("div"), {
      style: "position:fixed;left:12px;top:12px;font:13px monospace;color:#fff;background:#000a;padding:6px 10px;z-index:9",
    });
    document.body.appendChild(overlay);
    const d = new Date();
    const name = `ride-${w}x${h}-${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}-${d.getHours()}.${d.getMinutes()}.${d.getSeconds()}`;
    await fetch("/__hdr/start", { method: "POST", body: JSON.stringify({ width: w, height: h, fps: 60, transfer: "sdr", name }) });
    const renderTo = () => {
      renderer.setRenderTarget(rt);
      pipeline.render();
      renderer.setRenderTarget(null);
    };
    const t0 = performance.now();
    POST.frame.value = frames - 1;
    setState((frames - 1) / frames, -1); // warm-up: frame 0 gets valid motion vectors
    renderTo();
    for (let f = 0; f < Math.min(limit, frames); f++) {
      // three keeps the "previous" matrices for motion vectors per animation tick, not per
      // render: wait for a tick, or a frame rendered in the same tick blurs against a stale one
      await tick();
      POST.frame.value = f;
      setState(f / frames, 0);
      renderTo();
      const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
      await fetch("/__hdr/frame", { method: "POST", body: px as BufferSource });
      if (f % 10 === 0) {
        const el = (performance.now() - t0) / 1000;
        overlay.textContent = `film ${w}×${h}  ${f}/${frames}  ${el.toFixed(0)}s (eta ${((el / (f + 1)) * (frames - f)).toFixed(0)}s)`;
      }
    }
    const r = await (await fetch("/__hdr/end", { method: "POST" })).json();
    console.log("[film] export finished", r);
    overlay.textContent = `film ${r.code === 0 ? "done" : "FAILED"}: ${r.file}`;
    setTimeout(() => overlay.remove(), 8000);
    rt.dispose();
    hdrBusy = false;
    lastPlayhead = -1;
    return r;
  }
  /** a still at `playhead` as a JPEG, saved by the dev server into output/castle-bake/<name> (notes pictures) */
  async function still(playhead: number, name: string, quality = 0.9) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const [w, h] = [size.x, size.y];
    const rt = new RenderTarget(w, h, { depthBuffer: false });
    const frames = LOOP_SECONDS * 60;
    const was = hdrBusy;
    hdrBusy = true;
    for (const p of [playhead - 1 / frames, playhead]) {
      await tick();
      POST.frame.value = Math.round(p * frames);
      setState(((p % 1) + 1) % 1, 0);
      renderer.setRenderTarget(rt);
      pipeline.render();
      renderer.setRenderTarget(null);
    }
    const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
    rt.dispose();
    hdrBusy = was;
    lastPlayhead = -1;
    const cv = Object.assign(document.createElement("canvas"), { width: w, height: h });
    cv.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, w * h * 4), w, h), 0, 0);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/jpeg", quality));
    return (await fetch(`/__save?name=${encodeURIComponent(name)}`, { method: "POST", body: blob })).json();
  }
  Object.assign(window, { __exportVideo: exportVideo, __still: still });

  const prof = { cpu: [] as number[], gpu: {} as Record<string, number[]> };
  const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
  Object.assign(window, {
    __prof: () => {
      const r: Record<string, number> = { cpu: +median(prof.cpu).toFixed(2) };
      for (const [k, v] of Object.entries(prof.gpu)) r[k] = +median(v).toFixed(2);
      prof.cpu.length = 0;
      prof.gpu = {};
      return r;
    },
  });
  wrap.render = ({ playhead: ph, frame }) => {
    if (hdrBusy) return;
    if (seekReq !== null) {
      seekOffset = seekReq - ph;
      seekReq = null;
    }
    const playhead = (((ph + seekOffset) % 1) + 1) % 1;
    if (paused && lastPlayhead >= 0) {
      pipeline.render();
      return;
    }
    // detect loop wrap vs. discontinuous jumps (export start, scrubbing)
    if (lastPlayhead >= 0) {
      const dp = playhead - lastPlayhead;
      // a natural wrap is a small forward step across 1→0; any other big step
      // (export restarting at 0, scrubbing) is a jump that needs a warm-up
      const wrapped = dp < -0.5 && dp + 1 < 0.05;
      if (wrapped) loops++;
      else if (Math.abs(dp) > 0.05) {
        // warm-up render one frame earlier so motion vectors are valid
        setState(playhead - 1 / 60 / LOOP_SECONDS, loops);
        pipeline.render();
      }
    }
    if (loops > 60) loops = 0; // keep float precision; costs one blurry frame every 20 minutes
    lastPlayhead = playhead;
    POST.frame.value = frame;
    const c0 = performance.now();
    setState(playhead, loops);
    pipeline.render();
    if (PROF) {
      prof.cpu.push(performance.now() - c0);
      void (async () => {
        const be = (renderer as N).backend;
        await renderer.resolveTimestampsAsync("render");
        await renderer.resolveTimestampsAsync("compute");
        for (const [kind, key] of [["render", "render"], ["compute", "compute"]] as const) {
          const pool = be.timestampQueryPool?.[key];
          if (!pool) continue;
          for (const [uid, ms] of pool.timestamps as Map<string, number>) (prof.gpu[kind + ":" + uid] ??= []).push(ms);
        }
      })();
    }
    stats.update();
  };

  createRangeSwitch(() => paused && lastPlayhead >= 0 && renderAt(lastPlayhead));

  // the page's loader (index.html): progress from three's loading manager, gone once the rider,
  // the cloth and every texture are in and the first frames have been drawn
  const loader = document.getElementById("loader");
  if (loader) {
    let clothIn = 0;
    const setP = () => loader.style.setProperty("--p", `${Math.round(Math.max(0.08, progress() * 0.75 + clothIn * 0.25) * 100)}%`);
    onProgress(setP);
    setP();
    rider.clothReady.then(() => ((clothIn = 1), setP()));
    Promise.all([rider.clothReady, rider.skinReady, Promise.race([whenIdle(), new Promise((r) => setTimeout(r, 15000))])])
      .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      .then(() => {
        loader.style.setProperty("--p", "100%");
        loader.classList.add("done");
        setTimeout(() => loader.remove(), 1600);
      });
  }

  wrap.resize = ({ width, height }) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };

  wrap.unload = () => {
    window.removeEventListener("keydown", onKey);
    renderer.dispose();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  dimensions: SIZE, // fills the window; ?size=1024 for a square film
  // fullscreen: about as many pixels as 1080p (the frame budget was measured there), sharper on
  // small high-dpi windows, never above the screen's own density
  pixelRatio: SIZE ? 1 : Math.min(devicePixelRatio, Math.max(1, Math.sqrt(2.3e6 / (innerWidth * innerHeight)))),
  animate: true,
  duration: LOOP_SECONDS * 1000,
  // no playFps throttle: on 120Hz displays a 60fps throttle drops to ~48fps
  playFps: undefined,
  exportFps: 60,
  framesFormat: ["mp4"],
};

ssam(sketch, settings);
