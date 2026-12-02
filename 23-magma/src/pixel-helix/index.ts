import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  OrthographicCamera,
  PCFShadowMap,
  Scene,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { createPixelPipeline } from "./pixel/pipeline";
import { createPetals } from "./scene/atmosphere";
import { H0, LOOP, P, PERIOD, PERIOD_SCALE } from "./scene/helix";
import { createLamps } from "./scene/lamp";
import { createStream } from "./scene/stream";
import { createProps } from "./scene/props";
import { createRunner } from "./scene/runner";
import { createRamp } from "./scene/ramp";
import { uApex, uFlex, uGlide, uLoop, uWave, uWind } from "./scene/shared";

/** Vertical resolution of the pixel art, in art pixels. */
const ROWS = 240;
/**
 * How often the spiral is re-posed, per loop. Between poses the zoom is
 * applied to the finished picture instead, so no art pixel changes because
 * of camera motion: lava and wind still animate, but nothing shimmers.
 *
 * The trade: while a pose is held the art pixels shrink with the picture
 * (by 1.49^(1/n) over a hold), and each re-pose re-samples the whole image
 * once. Fewer = calmer, but a bigger jump in pixel size when it happens.
 *
 *   12   every 4 s, pixels shrink ~5% per hold (default)
 *   1    once per loop, at the loop point; pixels shrink by a third
 *   192  every animation tick: constant pixel size, constant re-sampling
 *   0    every display frame, the original behaviour: maximum shimmer
 */
const REDRAWS_PER_LOOP = 12;
/**
 * Seconds over which a new pose fades in over the old one. Both show the
 * same picture in the same place (the camera is orthographic, so the
 * on-screen zoom is exact), only sampled on pixel grids of different size;
 * the fade turns that re-sampling from a snap into a soft refocus. 0 = snap.
 */
const REPOSE_FADE = 0.7;
/** World units visible from top to bottom of the frame. */
const VIEW_HEIGHT = 13.4;
/**
 * Light is a single number per pixel (it picks a swatch on the surface's
 * palette ramp), so only the balance of the lights matters:
 * t = ambient + sky * (0.5 + 0.5 * n.y) + sun * max(n.l, 0) * shadow.
 */
const LIGHT = { ambient: 0.16, sky: 0.22, sun: 0.56 };
/** Breeze in units/s (x, z); gusts swell it `gusts` times per loop. */
const WIND = {
  base: [1.25, 0.4],
  gust: 0.55,
  gusts: Math.round(LOOP.seconds / 4),
  fps: 8,
};
/**
 * Where along the spiral the lava wave's front is when the loop starts. It
 * then runs exactly one period downstream per loop, which is also exactly how
 * far the zoom carries the spiral the other way: the front holds its height
 * on screen, circling the tower, as if the camera were following it down.
 */
const WAVE_START = 0;
/**
 * How many scaled copies of the built period to stack, towards the apex
 * (negative) and down into the mist (positive). Enough that neither end of
 * the stack is ever in frame.
 */
const COPIES = { from: -3, to: 3 };
type View = {
  position: [number, number, number];
  target: [number, number, number];
  zoom: number;
};
/**
 * The framing the sketch opens with, and the one the loop is recorded from:
 * looking down from about thirty degrees, far enough round that the gaps
 * between turns open onto the far side of the spiral. Press C in the page to
 * save a different one (see `applyView`).
 */
const DEFAULT_VIEW: View = {
  position: [-2.814, 19.586, 33.095],
  target: [0.556, 0.718, -0.61],
  zoom: 1.146,
};
/**
 * Recording mode: add `?rec=1024` to the address for a square canvas of that
 * many pixels at a pixel ratio of 1, exporting H.264 mp4 (what Twitter wants)
 * instead of webm. Cmd+Shift+S then records exactly one loop into ./output.
 * The canvas is scaled to fit the window while it records; the file is not.
 */
const REC = Number(new URLSearchParams(location.search).get("rec")) || 0;
/**
 * A square frame is narrower than a window, so it gets a framing of its own:
 * the same shot, pulled back until the palms fit. Press C to replace it.
 */
const START_VIEW: View = REC
  ? { ...DEFAULT_VIEW, zoom: DEFAULT_VIEW.zoom * 0.87 }
  : DEFAULT_VIEW;
/** Where a saved view is kept; one per page and shape of frame. */
const VIEW_KEY = `pixel-art:helicoid:view${REC ? ":square" : ""}`;

/** World height of the cone's apex: puts the scale-1 turn near eye level. */
const APEX_Y = H0 + 1;

const sketch: Sketch<"webgpu"> = async ({
  wrap,
  canvas,
  width,
  height,
  pixelRatio,
}) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }

  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  // alpha 0 is how the resolve pass knows "nothing was drawn here"
  renderer.setClearColor(new Color(0x000000), 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();
  canvas.style.imageRendering = "pixelated";

  // Orthographic, like the isometric reference, and for a hard reason too:
  // without perspective there is no parallax, so shrinking the spiral about
  // its apex is *exactly* a 2D scale of its picture about the apex's place
  // on screen. That is what lets a held pose be zoomed on screen for seconds
  // and then be swapped for a fresh one with nothing moving. (Under a
  // perspective camera the same trick drifts, and jumps at every swap.)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 220);
  const frame = (w: number, h: number) => {
    camera.top = VIEW_HEIGHT / 2;
    camera.bottom = -VIEW_HEIGHT / 2;
    camera.right = (VIEW_HEIGHT / 2) * (w / h);
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
  };
  frame(width, height);
  const twin = camera.clone(); // see the re-pose hand-over in `render`

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minZoom = 0.4;
  controls.maxZoom = 3;

  // ---- the view: orbit to frame a shot, then keep it ------------------------
  //
  //   C        save the current view (it is restored on every load, so it
  //            survives reloads, hot reloads and the start of a recording)
  //   Shift+C  forget it and go back to the view the sketch starts with
  //
  // Saving also prints the view to the console in the shape of DEFAULT_VIEW,
  // to paste in above when a framing should become the sketch's own.
  const applyView = (view: View) => {
    camera.position.fromArray(view.position);
    controls.target.fromArray(view.target);
    camera.zoom = view.zoom;
    camera.updateProjectionMatrix();
    controls.update();
  };
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const currentView = (): View => ({
    position: camera.position.toArray().map(round) as View["position"],
    target: controls.target.toArray().map(round) as View["target"],
    zoom: round(camera.zoom),
  });
  const savedView = (): View | null => {
    try {
      const view = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
      return view?.position?.length === 3 && view?.target?.length === 3
        ? { ...START_VIEW, ...view }
        : null;
    } catch {
      return null;
    }
  };
  applyView(savedView() ?? START_VIEW);

  const note = document.createElement("div");
  note.style.cssText =
    "position:fixed;left:12px;bottom:12px;padding:6px 10px;border-radius:4px;" +
    "background:#111c24;color:#dcf1e6;font:12px/1.3 ui-monospace,monospace;" +
    "opacity:0;transition:opacity .25s;pointer-events:none;z-index:10";
  document.body.appendChild(note);
  let noteTimer = 0;
  const say = (text: string) => {
    note.textContent = text;
    note.style.opacity = "1";
    clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => (note.style.opacity = "0"), 1800);
  };
  const onViewKey = (ev: KeyboardEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.key.toLowerCase() !== "c")
      return;
    if (ev.shiftKey) {
      localStorage.removeItem(VIEW_KEY);
      applyView(START_VIEW);
      say("view reset to default");
    } else {
      const view = currentView();
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
      console.log(`const DEFAULT_VIEW: View = ${JSON.stringify(view)};`);
      say("view saved");
    }
  };
  window.addEventListener("keydown", onViewKey);

  const scene = new Scene();

  // three's Lambert divides by pi, so intensities are pre-multiplied by it:
  // a white surface then reads back exactly the light value described above.
  // Daylight is green and lava light is red: not colours anyone sees, but
  // the two channels the materials read them back from (see shared.ts).
  const DAY = 0x00ff00;
  const key = new DirectionalLight(DAY, LIGHT.sun * Math.PI);
  key.position.set(9, 16, 12);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = key.shadow.camera.bottom = -16;
  key.shadow.camera.right = key.shadow.camera.top = 16;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 60;
  key.shadow.bias = -0.0015;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  // the same daylight once more in blue, where the sun casts no shadows
  const OPEN = 0x0000ff;
  const openSun = new DirectionalLight(OPEN, LIGHT.sun * Math.PI);
  openSun.position.copy(key.position);
  scene.add(openSun);
  scene.add(new AmbientLight(DAY | OPEN, LIGHT.ambient * Math.PI));
  scene.add(new HemisphereLight(DAY | OPEN, 0x000000, LIGHT.sky * Math.PI));

  // Petals hang in a group pivoted on the apex, so the glide between ticks
  // (which scales the picture about that point) can be cancelled for them:
  // they are not part of the spiral and should not ride its zoom.
  const apex = new Vector3(0, APEX_Y, 0);
  uApex.value = APEX_Y;
  const petals = new Group();
  petals.position.copy(apex);
  const petalCloud = createPetals();
  petalCloud.position.copy(apex).negate();
  petals.add(petalCloud);
  scene.add(petals);

  // The spiral: one period of geometry, instanced at k^(N*m) about the apex.
  // Copy m+1 is copy m scaled by exactly one loop's worth of zoom.
  const period = new Group();
  period.add(createRamp(), createStream(), createProps());
  const spiral = new Group();
  spiral.position.y = APEX_Y;
  for (let m = COPIES.from; m <= COPIES.to; m++) {
    const copy = m === 0 ? period : period.clone(); // shares geometry + materials
    copy.scale.setScalar(Math.pow(PERIOD_SCALE, m));
    spiral.add(copy);
  }
  // the fox runs in the spiral's own space, so it takes the zoom with it
  const runner = await createRunner();
  spiral.add(runner.group);
  // ...and so do the lamps that ride the lava
  const lamps = createLamps();
  spiral.add(lamps.group);
  scene.add(spiral);

  // `?ss=1` (for the notes' figures): one sample per art pixel instead of a vote
  const ss = Number(new URLSearchParams(location.search).get("ss")) || undefined;
  const pipeline = createPixelPipeline(renderer, {
    rows: ROWS,
    orthographic: true,
    ...(ss ? { samples: ss } : {}),
  });
  // Dev handle for the console: tune the view, or pin `playhead` to scrub.
  const debug = {
    camera,
    controls,
    scene,
    pipeline,
    key,
    spiral,
    lamps,
    runner,
    redraws: REDRAWS_PER_LOOP,
    fade: REPOSE_FADE,
  } as {
    redraws: number;
    fade: number;
    playhead?: number;
    afterRender?: () => void;
  };
  if (import.meta.env.DEV) (window as any).__scene = debug;
  pipeline.resize(camera);

  const ticks = LOOP.seconds * LOOP.fps;
  let drawn = 0;
  wrap.render = (props) => {
    const playhead = debug.playhead ?? props.playhead;
    // Pulling the camera back is the same picture as shrinking the spiral
    // towards its apex, and the second one leaves petals and lights alone.
    // After one loop every copy sits exactly where its smaller neighbour was.
    const tick = Math.floor(playhead * ticks) / ticks;
    uLoop.value = tick;
    uWave.value = (WAVE_START + PERIOD * tick) % PERIOD;
    // (the frame after the last is the first: fold it, so the two run on
    // identical numbers and not merely equivalent ones)
    const wave = WAVE_START + PERIOD * (tick % 1);
    runner.update(wave, tick % 1);
    // The spiral only takes the zoom in steps: it holds a pose, and the rest
    // of the zoom (`glide`) is applied to the finished picture on screen.
    const zoomAt = (phase: number) => Math.pow(P.k, -LOOP.turns * phase);
    const fold = (pose: number) => ((pose % 1) + 1) % 1;
    const n = debug.redraws;
    const hold = n > 0 ? Math.floor(playhead * n) : 0;
    lamps.place(wave, tick % 1, zoomAt(fold(n > 0 ? hold / n : playhead)));
    // wind: one vector for the whole scene, swelling and easing in gusts,
    // sampled on the foliage clock so plants move as held frames
    const windTicks = LOOP.seconds * WIND.fps;
    const held = Math.floor(playhead * windTicks) / windTicks;
    uWind.value = held;
    const gust =
      1 + WIND.gust * Math.sin(held * WIND.gusts * Math.PI * 2 - Math.PI / 2);
    const wx = WIND.base[0] * gust;
    const wz = WIND.base[1] * gust;
    const soft = 1 / (1 + Math.hypot(wx, wz)); // strong wind bends, never folds
    uFlex.value.set(wx * soft, wz * soft);

    controls.update();

    const drawPose = (pose: number, slot: number, view = camera) => {
      const glide = zoomAt(playhead - pose);
      // A pose one whole loop away is the same picture (every copy stands
      // where its neighbour stood), so fold it into 0..1. The frames either
      // side of the loop point then run on identical numbers, not merely
      // equivalent ones, and match to the last bit.
      const scale = zoomAt(fold(pose));
      spiral.scale.setScalar(scale);
      // things three would only bring up to date once per frame
      spiral.updateMatrixWorld();
      lamps.fit(spiral);
      runner.fit();
      // things that are not the spiral must not ride its on-screen zoom
      petals.scale.setScalar(1 / glide);
      uGlide.value = glide;
      pipeline.draw(scene, view, key.position, slot);
      return glide;
    };

    if (n <= 0) {
      // no holding: re-pose every display frame
      pipeline.fit(camera, apex, 1);
      drawPose(playhead, 1);
      pipeline.present(1, 1, 1);
    } else {
      const into = playhead * n - hold; // 0..1 through the current hold
      // Just after a re-pose the outgoing pose is still drawn, a little
      // further along its own zoom, and the new one fades in over it.
      const fade = Math.min(1, (debug.fade * n) / LOOP.seconds);
      const k = fade > 0 ? Math.min(1, into / fade) : 1;
      const mix = k * k * (3 - 2 * k);
      pipeline.fit(camera, apex, zoomAt((1 + fade) / n));
      // The outgoing pose is drawn through a twin of the camera. three.js
      // refreshes a shadow map once per camera per frame, so a second draw
      // through the same camera would be lit with the first pose's shadows,
      // a tenth of the way out of place.
      twin.copy(camera);
      const outgoing = mix < 1 ? drawPose((hold - 1) / n, 0, twin) : 1;
      const incoming = drawPose(hold / n, 1);
      pipeline.present(outgoing, incoming, mix);
    }
    debug.afterRender?.();
    // the loader (in the page) goes once the first picture is done on the card
    // (`?loader` keeps it, to look at)
    if (++drawn === 1 && !new URLSearchParams(location.search).has("loader"))
      (renderer.backend as any).device?.queue.onSubmittedWorkDone().then(() => {
        const l = document.getElementById("loader");
        l?.classList.add("done");
        setTimeout(() => l?.remove(), 1300);
      });
  };

  wrap.resize = ({ width, height }) => {
    frame(width, height);
    renderer.setSize(width, height);
    pipeline.resize(camera);
  };

  wrap.unload = () => {
    window.removeEventListener("keydown", onViewKey);
    note.remove();
    pipeline.dispose();
    renderer.dispose();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  ...(REC ? { dimensions: [REC, REC] as [number, number] } : {}),
  pixelRatio: REC ? 1 : window.devicePixelRatio,
  animate: true,
  duration: LOOP.seconds * 1000,
  playFps: 60,
  exportFps: 60,
  framesFormat: [REC ? "mp4" : "webm"],
};

ssam(sketch, settings);
