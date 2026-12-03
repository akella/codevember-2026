// Fireflies weave the nest: fireflies.html (src/fireflies.ts). The stage of index.ts at night, the nest still,
// and a few thousand lights that each cast the twigs' shadows.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { dot, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Vector3 } from "three/webgpu";
import { breeze, breezeU } from "./breeze.ts";
import { LOOP, createFireflies } from "./fireflies.ts";
import { moonU, nightSky } from "./moon.ts";
import { createNest, loadNest } from "./nest.ts";
import { setWarp } from "./space.ts";
import { buildStage, loadStage } from "./stage.ts";

const MOON = new Color(0.62, 0.76, 1.0),
  NIGHT = new Color(0.018, 0.034, 0.11);

const uStars = uniform(0.5);

const sketch: Sketch<"webgpu"> = async (props) => {
  const { wrap } = props;
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const [L, nd] = await Promise.all([loadStage(props), loadNest()]);
  const look = L.look;
  setWarp("none", 0);
  // where a blown place grows: the place less the breeze there, and once more with the breeze at that guess
  // (one step left leaves a third of a millimetre off, enough to put them in their own shadow now and then)
  const fire = createFireflies(L, nd, 4096, (p) => p.sub(breeze(p.sub(breeze(p)))));
  let seed: number | undefined; // set while a film is recorded
  look.setExtra(fire.light);
  const nest = createNest(nd, look.sun.dir);
  const REACH = 0.3;
  const S = buildStage(L, {
    title: "fireflies",
    // on a fine screen two samples a pixel are as many a point of the page as four were on a coarse one
    samples: window.devicePixelRatio >= 1.75 ? 2 : 4,
    // the ambient it darkens is the night sky's, next to nothing
    ao: false,
    hazel: { warp: (p) => p.add(breeze(p)) },
    nest: { parts: nest.shadowParts, centre: new Vector3(0, 0, 0.05), reach: REACH },
    meshes: () => {
      const { strands, core } = nest.meshes(look);
      return [strands, core];
    },
    // the far wood by night: grey, in the night's blue. The stars go on after the lens (through it, focused on the
    // nest, each one came out as a ring of dots)
    background: (d) => vec3(dot(L.panoAt(d), vec3(0.2126, 0.7152, 0.0722))).mul(look.U.ambTint as unknown as Node<"vec3">),
    before: () => fire.before(S.camera, S.U.pixel.value, seed),
    addLight: (hdr, _viewZ, lens) => {
      const sky = fire.skyAt(lens.depth);
      return hdr.add(fire.glow(lens.camera, lens)).add(nightSky(vec3(0), sky.dir, vec3(0)).mul(sky.open).mul(uStars));
    },
  });
  nest.U.texel.value = (2 * REACH) / 2048;
  fire.setSurfaces([...S.hazel.surfaces(), ...nest.surfaces(fire.U.pixel)]);
  S.camera.position.set(0.05, -0.6, 0.3);
  S.controls.target.set(0, 0.04, 0.07);
  S.controls.update();

  const state = {
    time: 0,
    play: true,
    speed: 1,
    count: 1200,
    power: 1.0,
    moon: 0.1,
    night: 0.35,
    stars: 0.5,
    lift: 1.0,
    candidates: 8,
    neighbours: 1,
    radius: 14,
    history: 40,
    neighbour: 1,
    faint: 3e-4,
    rays: 1,
    lost: 1,
    grid: true,
    blend: 0.12,
    filter: 1,
    smooth: 3,
    sigma: 4,
    spark: 4,
    stride: 1,
    reach: 0.22,
    exact: false,
    view: "picture",
    sway: 4,
    breeze: 1,
    flutter: 1,
    size: 1.1,
    glow: 40,
    shutter: 200,
  };
  moonU.day.value = 0;
  moonU.stars.value = 1;
  S.state.sunElevation = 34;
  S.state.sunAzimuth = -38;
  S.state.bloom = 0.22;

  const g = S.gui;
  const f = g.addFolder("fireflies");
  const timeCtl = f.add(state, "time", 0, LOOP, 0.01).name("time (s)");
  f.add(state, "play");
  f.add(state, "speed", 0, 3, 0.01);
  f.add(state, "count", 1, fire.most, 1).name("how many");
  f.add(state, "power", 0, 6, 0.01).name("their light");
  f.add(fire.state, "sync", 0, 1, 0.01).name("flash in step");
  f.add(fire.state, "duty", 0.05, 1, 0.01).name("flash length");
  f.add(fire.state, "wander", 0, 2, 0.01).name("drifters' range");
  f.add(state, "size", 0.3, 4, 0.01).name("their size (mm)");
  f.add(state, "glow", 0, 200, 1).name("their own glow");
  f.add(state, "shutter", 20, 500, 1).name("shutter (1/s)");
  f.add(state, "sway", 0, 30, 0.1).name("camera sway (deg)");
  f.add(state, "breeze", 0, 5, 0.01);
  f.add(state, "flutter", 0, 5, 0.01).name("leaf flutter");
  f.add(state, "reach", 0.02, 3, 0.01).name("how far it carries (m)");
  f.add(state, "moon", 0, 2, 0.01).name("moonlight");
  f.add(state, "night", 0, 4, 0.01).name("night sky's light");
  f.add(state, "stars", 0, 3, 0.01);
  f.add(state, "lift", 0, 5, 0.05).name("night exposure (stops)");
  const fl = g.addFolder("flight");
  fl.close();
  const ringCtl = (k: keyof typeof fire.flight, a: number, b: number, s: number, name: string) => fl.add(fire.flight, k, a, b, s).name(name).onChange(fire.measure);
  ringCtl("ringR", 0.05, 0.6, 0.005, "ring radius");
  ringCtl("ringH", -0.1, 0.5, 0.005, "ring height");
  ringCtl("thick", 0, 0.3, 0.005, "ring thickness");
  ringCtl("wind", 0, 5, 1, "winding");
  ringCtl("flocks", 1, 12, 1, "streams");
  ringCtl("band", 0, 0.1, 0.001, "stream width");
  ringCtl("strays", 0, 1, 0.01, "strays");
  ringCtl("flutter", 0, 0.05, 0.001, "flutter");
  const r = g.addFolder("sampling");
  r.close();
  r.add(state, "grid").name("candidates from the grid");
  r.add(state, "candidates", 1, 64, 1).name("candidates a frame");
  r.add(state, "history", 0, 80, 1).name("frames remembered");
  r.add(state, "neighbours", 0, 8, 1).name("neighbours asked");
  r.add(state, "neighbour", 0, 20, 0.5).name("a neighbour's say (frames)");
  r.add(state, "radius", 1, 40, 1).name("how far (px)");
  r.add(state, "filter", 0, 3, 1).name("shared with pixels round (each way)");
  r.add(state, "stride", 1, 4, 1).name("their spacing (px)");
  r.add(state, "smooth", 0, 3, 1).name("smoothing passes");
  r.add(state, "sigma", 0.5, 16, 0.1).name("smoothing across light (x noise)");
  r.add(state, "spark", 0, 16, 0.5).name("brighter than before, at most (x)");
  r.add(state, "blend", 0.02, 1, 0.01).name("new frame's share");
  r.add(state, "rays", 1, 2, 1).name("shadow rays a pixel");
  r.add(state, "exact").name("the truth instead (slow, 96 fireflies)");
  r.add(state, "view", ["picture", "light alone"]);

  const apply = () => {
    fire.state.power = 0.004 * state.power;
    // the truth asks every firefly at every pixel: with more than a hundred the GPU would not come back
    const count = state.exact ? Math.min(state.count, 96) : state.count;
    fire.U.count.value = count;
    fire.U.candidates.value = state.candidates;
    fire.U.spatial.value = state.neighbours;
    fire.U.radius.value = state.radius;
    fire.U.history.value = state.history;
    fire.U.neighbour.value = state.neighbour;
    fire.U.faint.value = state.faint;
    fire.U.rays.value = state.rays;
    fire.U.lost.value = state.lost;
    fire.U.useGrid.value = state.grid ? 1 : 0;
    fire.U.blend.value = state.blend;
    fire.U.filter.value = state.filter;
    fire.U.spark.value = state.spark;
    fire.U.stride.value = state.stride;
    fire.setSmoothing(state.smooth);
    fire.U.sigmaL.value = state.sigma;
    fire.U.reach.value = state.reach;
    fire.state.exact = state.exact;
    fire.U.probe.value = (state as { probe?: number }).probe ?? 0;
    fire.U.view.value = state.view === "picture" ? 0 : 1;
    fire.U.spriteR.value = state.size * 1e-3;
    fire.U.glow.value = state.glow;
    fire.state.shutter = 1 / state.shutter;
    look.U.sunE.value.copy(MOON).multiplyScalar(state.moon);
    look.U.ambTint.value.copy(NIGHT).multiplyScalar(state.night);
    uStars.value = state.stars;
    S.U.warm.value.set(0.88, 0.97, 1.18);
    S.U.exposure.value = Math.pow(2, S.state.exposure + state.lift);
    nest.U.pixel.value = S.U.pixel.value;
    fire.move(state.time, count);
    breezeU.phase.value = state.time / LOOP;
    breezeU.strength.value = state.breeze;
    breezeU.flutter.value = state.flutter;
  };
  S.applyLook();
  window.__nest = { state, fire, look, applyLook: () => (S.applyLook(), apply()), camera: S.camera, controls: S.controls, render: () => {
      // (as three's own loop does each frame: its post passes draw once a node frame)
      const r = L.renderer as unknown as { _nodes: { nodeFrame: { update(): void; frameId: number } }; info: { frame: number } };
      r._nodes.nodeFrame.update();
      r.info.frame = r._nodes.nodeFrame.frameId;
      apply();
      S.render();
    }, device: (L.renderer.backend as unknown as { device: GPUDevice }).device, get frame() { return S.api.frame; } };

  // the eye sways a little about what it looks at, once a loop; whoever orbits keeps their own view under it
  let swayed = 0;
  const up = new Vector3(0, 0, 1);
  const sway = () => {
    const a = ((state.sway * Math.PI) / 180) * Math.sin((state.time / LOOP) * Math.PI * 2);
    S.camera.position.sub(S.controls.target).applyAxisAngle(up, a - swayed).add(S.controls.target);
    swayed = a;
  };

  let last = performance.now();
  wrap.render = ({ playhead, frame, recording }) => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (recording) {
      // a film: the time from the frame, and the same random numbers a loop later
      state.time = playhead * LOOP;
      seed = frame % Math.round(LOOP * 60);
    } else {
      seed = undefined;
      if (state.play) state.time = (state.time + dt * state.speed) % LOOP;
    }
    timeCtl.updateDisplay();
    sway();
    apply();
    S.render();
  };
  wrap.resize = ({ width, height }) => {
    S.resize(width, height);
    fire.resize();
  };
  wrap.unload = () => S.dispose();
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: window.devicePixelRatio, animate: true, duration: LOOP * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch, settings);
