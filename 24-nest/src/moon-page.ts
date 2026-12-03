// Even celestial objects need somewhere to sleep: moon.html (src/moon.ts). The stage of index.ts with the nest,
// the orb, and a day that goes round.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import type { Node } from "three/webgpu";
import { Vector3 } from "three/webgpu";
import { LOOP, REST, createOrb, dayAt, halo, moonU, nestMotion, nightSky, orbLight } from "./moon.ts";
import { createNest, loadNest } from "./nest.ts";
import { buildStage, loadStage } from "./stage.ts";

const sketch: Sketch<"webgpu"> = async (props) => {
  const { wrap } = props;
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const [L, nd] = await Promise.all([loadStage(props), loadNest()]);
  const look = L.look;
  look.setExtra(orbLight);
  const nest = createNest(nd, look.sun.dir, nestMotion);
  const orb = createOrb(look);
  const REACH = 0.3;
  const S = buildStage(L, {
    title: "moon",
    nest: { parts: nest.shadowParts, centre: new Vector3(0, 0, 0.05), reach: REACH },
    meshes: () => {
      const { strands, core } = nest.meshes(look);
      return [strands, core, orb];
    },
    background: (d) => nightSky(L.panoAt(d), d, look.U.ambTint as unknown as Node<"vec3">),
    addLight: halo,
  });
  nest.U.texel.value = (2 * REACH) / 2048;
  // a lower eye than index.ts, so the sky over the haze is in the picture
  S.camera.position.set(0, -0.56, 0.25);
  S.controls.target.set(0, 0.06, 0.05);
  S.controls.update();

  const state = { time: 0, play: true, speed: 1, mist: 0.12, nightLift: 1.6 };
  const f = S.gui.addFolder("day");
  const timeCtl = f.add(state, "time", 0, LOOP, 0.01).name("time (s)");
  f.add(state, "play");
  f.add(state, "speed", 0, 3, 0.01);
  f.add(state, "mist", 0, 2, 0.01).name("night mist");
  f.add(state, "nightLift", 0, 4, 0.05).name("night exposure (stops)");

  let lastDir = new Vector3();
  const apply = () => {
    const d = dayAt(state.time);
    moonU.orb.value.copy(d.pos);
    moonU.orbR.value = d.radius;
    moonU.orbL.value.copy(d.orbL);
    moonU.sunness.value = d.sunness;
    moonU.pointI.value.copy(d.pointI);
    moonU.close.value = d.close;
    // the mist is a night's: the day burns it off
    // the mist is the night's: the sun shut in glows through the weave, and the day is clear
    moonU.mist.value = state.mist * (1 - d.sunness) * (1 - d.day);
    moonU.day.value = d.day;
    moonU.stars.value = d.stars;
    S.U.warm.value.copy(d.warm);
    orb.position.copy(d.pos);
    orb.scale.setScalar(d.radius);
    look.U.sunDir.value.copy(d.sunDir);
    look.U.sunE.value.copy(d.dirE);
    look.U.ambTint.value.copy(d.ambTint);
    S.U.exposure.value = Math.pow(2, S.state.exposure + state.nightLift * (1 - d.day));
    // the maps follow the sun every frame while its light counts (by steps they blinked), the nest's as it closes
    if (d.sunDir.distanceTo(lastDir) > 1e-4 && d.dirE.r + d.dirE.g + d.dirE.b > 0.05) {
      S.sunMoved();
      lastDir = d.sunDir.clone();
    }
    if (d.close > 0 && d.close < 1) S.nestMoved();
    // the camera's frame, for the halo
    S.camera.updateMatrixWorld();
    moonU.orbView.value.copy(d.pos).applyMatrix4(S.camera.matrixWorldInverse);
    const ty = Math.tan((S.camera.fov * Math.PI) / 360);
    moonU.tanHalf.value.set(ty * S.camera.aspect, ty, 0);
    nest.U.pixel.value = S.U.pixel.value;
    // focus: on the nest, on the orb while it is in the sky
    S.focus(S.camera.position.distanceTo(d.pos.distanceTo(REST) > 0.5 ? REST.clone().lerp(d.pos, 0.15) : REST));
  };
  window.__nest = { state, look, applyLook: () => (S.applyLook(), apply()), camera: S.camera, controls: S.controls, dayAt, get frame() { return S.api.frame; } };

  let last = performance.now();
  wrap.render = () => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (state.play) {
      state.time = (state.time + dt * state.speed) % LOOP;
      timeCtl.updateDisplay();
    }
    apply();
    S.render();
  };
  wrap.resize = ({ width, height }) => S.resize(width, height);
  wrap.unload = () => S.dispose();
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: window.devicePixelRatio, animate: true, duration: LOOP * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch, settings);
