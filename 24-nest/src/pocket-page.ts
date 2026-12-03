// Birds build a nest from space itself: pocket.html (src/pocket.ts). The stage is the forest of index.ts without
// the nest; the hazel and the far wood go through the pocket's warp.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { cameraPosition } from "three/tsl";
import { Matrix4, Quaternion, Vector3 } from "three/webgpu";
import { PERCHES, SECONDS, createBird, pocket, pocketRay, pocketU, poseAt } from "./pocket.ts";
import { buildStage, loadStage } from "./stage.ts";

const LOOP = SECONDS * PERCHES.length;

const sketch: Sketch<"webgpu"> = async (props) => {
  const { wrap } = props;
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const L = await loadStage(props);
  const bird = createBird(L.look);
  const S = buildStage(L, {
    title: "pocket",
    hazel: { carve: false, warp: pocket },
    meshes: () => [bird.mesh],
    background: (d) => L.panoAt(pocketRay(d, cameraPosition)),
  });
  const state = { time: 0, play: true, speed: 1, reach: 1.0, spreadUp: 0.55 };
  const f = S.gui.addFolder("pocket");
  const timeCtl = f.add(state, "time", 0, LOOP, 0.01).name("time (s)");
  f.add(state, "play");
  f.add(state, "speed", 0, 2, 0.01);
  f.add(state, "reach", 0.1, 1.5, 0.01).name("reach (m)");
  f.add(state, "spreadUp", 0.2, 1, 0.01).name("spread up the sides");

  const m = new Matrix4(),
    q = new Quaternion();
  const apply = () => {
    const p = poseAt(state.time);
    pocketU.B.value.copy(p.B);
    pocketU.pull.value = p.pull;
    pocketU.reach.value = state.reach * p.reach;
    pocketU.spreadUp.value = state.spreadUp;
    pocketU.open.value = p.open;
    pocketU.shell.value = p.shell;
    pocketU.layer.value = p.layer;
    bird.U.flap.value = p.flap;
    bird.U.flapTip.value = p.flapTip;
    bird.U.fold.value = p.fold;
    // the bird's frame: forward along dir, up z, banked and pitched
    const fwd = p.dir.clone().normalize();
    const left = new Vector3(0, 0, 1).cross(fwd).normalize();
    const up = fwd.clone().cross(left);
    m.makeBasis(fwd, left, up);
    q.setFromRotationMatrix(m);
    q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), p.bank));
    q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -p.pitch));
    bird.mesh.quaternion.copy(q);
    bird.mesh.position.copy(p.pos);
    bird.mesh.scale.setScalar(Math.max(p.scale * 1.25, 1e-4));
    bird.mesh.visible = p.scale > 1e-3;
  };
  window.__nest = { state, look: L.look, applyLook: () => (S.applyLook(), apply()), camera: S.camera, controls: S.controls, poseAt, get frame() { return S.api.frame; } };

  // the view: from outside the reach, looking down into the pocket; it glides to the next perch as a bird comes
  const OFFSET = new Vector3(...(L.q.get("eye") ?? "0,-0.85,0.7").split(",").map(Number));
  const aimAt = (T: number) => {
    const k = Math.floor(T / SECONDS) % PERCHES.length;
    const t = T - Math.floor(T / SECONDS) * SECONDS;
    const from = PERCHES[(k + PERCHES.length - 1) % PERCHES.length],
      to = PERCHES[k];
    const e = Math.min(1, Math.max(0, (t - 0.3) / 2.6));
    return from.clone().lerp(to, e * e * (3 - 2 * e)).add(new Vector3(0, 0, 0.04));
  };
  const aimed = aimAt(state.time);
  S.controls.target.copy(aimed);
  S.camera.position.copy(aimed).add(OFFSET);
  S.controls.update();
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
    // move the view with the perch, keeping what the person did to it
    const a = aimAt(state.time);
    const d = a.clone().sub(S.controls.target);
    S.controls.target.add(d);
    S.camera.position.add(d);
    S.render();
  };
  wrap.resize = ({ width, height }) => S.resize(width, height);
  wrap.unload = () => S.dispose();
};

const settings: SketchSettings = { mode: "webgpu", pixelRatio: window.devicePixelRatio, animate: true, duration: LOOP * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch, settings);
