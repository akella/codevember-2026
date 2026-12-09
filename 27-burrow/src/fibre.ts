/**
 * The race at night, in a field of tall glass fibres (fibres.ts): the same five plush burrowers and the same lap as
 * dusk.ts, but they dive into the fibres, which part round them, wrap them and close over them, and carry each one's
 * light up to their cut ends: a swimmer under them is a travelling bulge of its own colour. They glow, each its own
 * colour (their lanterns'), more down in the fibres than in the air.
 *
 *   the light on them    lamps folded into the networks' last layer: the moon behind, the fibres round them (the page
 *                        keeps its own account of what they have lit, for this), each other's glow
 *   the cut ends         glints after the lens, each a disc of its own blur
 *   the loop             all of it is a function of the lap: the light the fibres carry goes in a second, their
 *                        swing dies away, the wind and the strands repeat every lap
 *
 *   ?orbit             a free eye
 *   ?t=12              start at that second (and with ?still, stay there)
 *   ?spacing=0.07      metres between fibres
 */
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { dof } from "three/examples/jsm/tsl/display/DepthOfFieldNode.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import { mix, pass, perspectiveDepthToViewZ, screenUV, smoothstep, uniform, vec3, vec4 } from "three/tsl";
import {
  Color,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { createFace } from "./creature/face";
import { createCoat, NEAR } from "./creature/fur";
import { load } from "./creature/load";
import { env } from "./env";
import { createFibres } from "./fibres";
import { height } from "./ground";
import { PACE, pose, velocity } from "./hop";
import { HERO, LAP, LEAP_LANDS, RUNS } from "./runs";

const QUERY = new URLSearchParams(location.search);
const T = Math.PI * 2;
/** under the sand they swim this much deeper than in the balls (the sand hides them; the balls let them show) */
const SINK = 1.35;
/** each one's own light: its lantern's */
const GLOWS = RUNS.map((r) => r.lantern);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height: H, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, H);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  await renderer.init();

  const camera = new PerspectiveCamera(36, width / H, 0.2, 120);
  const controls = QUERY.has("orbit") ? new OrbitControls(camera, canvas) : null;
  const scene = new Scene();
  const glints = new Scene();
  const data = await load("mochi");

  // ---- light: the night, a moon low behind, and their own

  const look = {
    moon: new Vector3(0.45, 0.5, -0.75),
    moonColour: new Color(0.42, 0.55, 1.0),
    moonPower: 0.35,
    sky: new Color(0.3, 0.38, 1.0),
    skyPower: 0.05,
    /** how much the fibres lit round them light them */
    fromBelow: 0.6,
    /** how bright they glow: in their fur, and on the fibres and each other */
    glow: 0.7,
    glowLight: 1.6,
  };
  const u = {
    moon: uniform(new Vector3()),
    moonColour: uniform(new Vector3()),
    sky: uniform(new Vector3()),
  };
  const sky = new Vector3();
  const setLight = () => {
    u.moon.value.copy(look.moon).normalize();
    u.moonColour.value.set(look.moonColour.r, look.moonColour.g, look.moonColour.b).multiplyScalar(look.moonPower);
    sky.set(look.sky.r, look.sky.g, look.sky.b).multiplyScalar(look.skyPower);
    u.sky.value.copy(sky);
  };
  setLight();
  const emitAt = RUNS.map(() => uniform(new Vector4(0, -99, 0, 1)));
  const emitColour = RUNS.map(() => uniform(new Vector3()));

  // the night: deep blue, paler low down
  scene.backgroundNode = mix(vec3(0.012, 0.018, 0.055), vec3(0.003, 0.005, 0.02), smoothstep(0.2, 0.9, screenUV.y.oneMinus()));

  const scenePass = pass(scene, camera, { samples: +(QUERY.get("samples") ?? 4) });

  // ---- the fibres

  const strip = {
    back: 24,
    front: 24,
    zMin: -14,
    zMax: 12,
    bodies: RUNS.length,
    lap: PACE * LAP,
    seconds: LAP,
    spacing: +(QUERY.get("spacing") ?? 0.055),
  };
  // (what the scene drew, where a glint is on the screen: not the pass's own node, which reads at the mesh's uv)
  const sceneViewZ = perspectiveDepthToViewZ(scenePass.getTextureNode("depth").sample(screenUV).r, uniform(camera.near), uniform(camera.far));
  const focus = uniform(16);
  const lens = { focus, sharp: uniform(3), aperture: uniform(22), screen: uniform(new Vector2(1, 1)) };
  const field = createFibres(strip, { moon: u.moon, moonColour: u.moonColour, sky: u.sky, emitAt, emitColour }, sceneViewZ, lens);
  scene.add(field.ribbons, field.floor);
  glints.add(field.tips);

  // ---- the burrowers

  const coat = createCoat(data, RUNS.length, { pile: true, floating: true, springy: true, glowing: true });
  coat.pile.occlusion.value = 0.5;
  coat.pile.shadow.value = 0.35;
  coat.floating.shade.value = 0.3;
  coat.floating.over.value = 0.6;
  coat.paint.amount.value = 1;
  coat.glowCycle.value = LAP;
  // (their shade deep blue, the night's, not dusk's lilac)
  coat.paint.cast.value.set(0.4, 0.42, 1.0);
  const faceLight = { key: u.moon, keyColour: u.moonColour, sky: u.sky };
  const faces = createFace(faceLight);
  const proxyGeometry = new SphereGeometry(1, 24, 12);
  const proxyMaterial = new MeshBasicNodeMaterial();
  proxyMaterial.colorWrite = false;
  proxyMaterial.transparent = true;
  proxyMaterial.depthWrite = true;

  const runners = RUNS.map((r, i) => {
    const c = new Color(r.colour).lerp(new Color(1, 1, 1), 0.35);
    const creature = coat.spawn({
      colour: new Vector3(c.r, c.g, c.b),
      colour2: new Vector3(c.r, c.g, c.b),
      axis: new Vector3(0, 1, 0),
      patch: new Vector4(5, 6, 0, 1),
      fluff: new Vector3(1, 1, 1),
      pear: 0,
      seed: i * 37,
    });
    const group = creature.group;
    group.matrixAutoUpdate = false;
    const face = faces.make();
    group.add(face.mesh);
    scene.add(group);
    const proxy = new Mesh(proxyGeometry, proxyMaterial);
    proxy.matrixAutoUpdate = false;
    proxy.renderOrder = 20;
    scene.add(proxy);
    return {
      r,
      creature,
      group,
      face,
      proxy,
      colour: new Vector3(c.r, c.g, c.b),
      own: new Vector3(...GLOWS[i]),
      pose: pose(r, 0),
      // its coat's springs (the lag, and the puff)
      sway: new Vector3(),
      swayV: new Vector3(),
      puff: 0,
      puffV: 0,
      // how much it glows (0..1), and which side of the top it was last frame
      glow: 0,
      above: false,
      // its own light, as it falls on things
      light: new Vector3(),
    };
  });

  // ---- the eye

  // Round the pack once a lap: the sun at our back as they run away from it (lit full face), past their side (the
  // terminator), to ahead of them looking back into it (the light through their fluff), which is when the leap
  // comes; there it comes down by the sand in the show-off's lane, just past where it lands, looking back and up
  // at it, wider, and goes back up after.
  const follow = { x: 0, v: 0, z: 0, zv: 0, d: -1, dv: 0 };
  const aim = { at: new Vector3(), v: new Vector3(), set: false };
  const lead = () => runners.reduce((s, b) => s + b.pose.at.x, 0) / runners.length;
  const FRONT = LEAP_LANDS - LAP / 2;
  const turnAt = (c: number) => -0.2 - 0.95 * Math.cos(((c - FRONT) * T) / LAP) + 0.04 * Math.sin((c * T * 3) / LAP + 1.3);
  const needed = (turn: number) => {
    const mid = lead();
    const rx = Math.cos(turn);
    const rz = -Math.sin(turn);
    const across = runners.reduce(
      (m, b) => Math.max(m, Math.abs((b.pose.at.x - mid) * rx + (b.pose.at.z - follow.z) * rz) + b.r.size * 1.7),
      0,
    );
    const half = Math.atan(Math.tan(((camera.fov / 2) * Math.PI) / 180) * camera.aspect);
    // (the whole pack in the picture, the overtaking is the story; and none of them nearer than 8 m)
    const fit = Math.min(Math.max((across / Math.tan(half)) * 0.95 + 2, 14), 23);
    const rx2 = Math.sin(turn);
    const rz2 = Math.cos(turn);
    const nearest = runners.reduce((m, b) => Math.max(m, (b.pose.at.x - mid) * rx2 + (b.pose.at.z - follow.z) * rz2), 0);
    return Math.max(fit, nearest + 11.5);
  };
  const damp = (at: number, v: number, want: number, w: number, dt: number) => {
    v += (w * w * (want - at) - 2 * w * v) * dt;
    return [at + v * dt, v];
  };
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  /** how far down by the sand the eye is (0..1), and when this lap's leap lands */
  const dipAt = (c: number) => {
    const landsAt = LEAP_LANDS + LAP * Math.round((c - LEAP_LANDS) / LAP);
    const k = c - landsAt;
    return { w: smooth(-2.6, -1.3, k) * (1 - smooth(0.25, 1.9, k)), landsAt, since: k };
  };
  const arcAt = new Vector3();
  const arcLook = new Vector3();
  const dipLook = new Vector3();
  const place = (dt: number) => {
    [follow.x, follow.v] = damp(follow.x, follow.v, lead(), 2.2, dt);
    const midZ = runners.reduce((s, b) => s + b.pose.at.z, 0) / runners.length;
    [follow.z, follow.zv] = damp(follow.z, follow.zv, midZ, 1.0, dt);
    const dip = dipAt(clock);
    camera.fov = 36 + 12 * dip.w;
    camera.updateProjectionMatrix();
    const turn = turnAt(clock);
    const want = needed(turn);
    if (follow.d < 0) follow.d = want;
    [follow.d, follow.dv] = damp(follow.d, follow.dv, want, 0.9, dt);
    if (controls) return;
    const reach = follow.d * (1 + 0.04 * Math.sin((clock * T) / LAP + 2.0));
    const rise =
      reach * (0.42 - 0.14 * Math.max(turn, 0)) + 0.5 * Math.sin((clock * T * 2) / LAP + 1.0) + 0.08 * Math.sin((clock * T * 4) / LAP + 0.4);
    const cx = follow.x + (2 * follow.v) / 2.2 + 0.4 * Math.sin((clock * T * 3) / LAP + 0.7);
    const cz = follow.z;
    arcAt.set(cx + reach * Math.sin(turn), 0.9 + rise, cz + reach * Math.cos(turn));
    arcLook.set(cx, 1.15 + 0.15 * Math.sin((clock * T * 5) / LAP), cz);
    // down by the sand: just past where the leap lands, in its lane, looking back up at it and the pack
    const hero = runners[HERO];
    const xLand = pose(hero.r, dip.landsAt).at.x;
    const dx = xLand + 6.2 + 0.85 * PACE * dip.since;
    const dz = hero.r.lane + 2.0;
    const low = new Vector3(dx, height(dx, dz) + 1.7 + Math.max(0, dip.since) * 1.2, dz);
    dipLook.set(follow.x * 0.5 + hero.pose.at.x * 0.5, Math.max(1.3, 0.4 + hero.pose.at.y * 0.55), midZ * 0.5 + hero.pose.at.z * 0.5);
    if (!aim.set) {
      aim.at.copy(dipLook);
      aim.set = true;
    }
    // (panned after it as a hand would, not locked to it)
    aim.v.addScaledVector(aim.at.clone().sub(dipLook).multiplyScalar(-36).addScaledVector(aim.v, -12), dt);
    aim.at.addScaledVector(aim.v, dt);
    camera.position.lerpVectors(arcAt, low, dip.w);
    camera.lookAt(arcLook.clone().lerp(aim.at, dip.w));
  };

  // ---- post: the scene through the lens, the glints (their own blur) over it, and the bloom of all of it

  const pipeline = new RenderPipeline(renderer);
  const hdr = scenePass.getTextureNode("output");
  const focal = uniform(11);
  const bokeh = uniform(QUERY.has("sharp") ? 0 : 1.5);
  const blurred: any = dof(hdr, scenePass.getViewZNode(), focus, focal, bokeh);
  const glintPass = pass(glints, camera, { samples: 0 });
  const both = blurred.rgb.add(glintPass.getTextureNode("output").rgb);
  const bloomStrength = { value: 0.55 };
  const glow = bloom(both, bloomStrength.value, 0.35, 0.55);
  pipeline.outputNode = vec4(both.add(glow.rgb), 1);

  // ---- panel

  const clockSpeed = { value: 1 };
  const squash = { value: +(QUERY.get("squash") ?? 0.6) };
  const springs = { coat: 1 };
  const gui = new GUI();
  if (QUERY.has("clean")) gui.hide();
  gui.add(clockSpeed, "value", 0, 1.5).name("speed (0.2: slow motion)");
  gui.add(squash, "value", 0, 1.2).name("squash & stretch");
  gui.add(springs, "coat", 0, 2).name("fur springiness");
  const ff = gui.addFolder("fibres");
  ff.add(field.u.length, "value", 1, 4).name("length (m)");
  ff.add(field.u.thick, "value", 0.003, 0.05).name("thickness (m)");
  ff.add(field.u.spring, "value", 0.2, 4).name("spring back (Hz)");
  ff.add(field.u.damping, "value", 0.02, 2).name("damping");
  ff.add(field.u.straight, "value", 0, 0.9).name("stiffness");
  ff.add(field.u.friction, "value", 0, 1.5).name("dragged along");
  ff.add(field.u.wind, "value", 0, 0.6).name("wind");
  const lf = gui.addFolder("light");
  lf.add(field.u.carry, "value", 0, 4).name("light they carry");
  lf.add(field.u.reach, "value", 0, 2).name("picked up from (m)");
  lf.add(field.u.afterglow, "value", 0.1, 4).name("afterglow (s)");
  lf.add(field.u.tip, "value", 0, 4).name("cut ends");
  lf.add(field.u.sparkle, "value", 0, 4).name("moon in the cut ends");
  lf.add(field.u.density, "value", 0, 4).name("dark down in them");
  lf.add(look, "glow", 0, 3).name("their glow");
  lf.add(look, "glowLight", 0, 6).name("their light on things");
  lf.add(look, "fromBelow", 0, 4).name("fibres on them");
  lf.add(look, "moonPower", 0, 1.5).name("moon").onChange(setLight);
  lf.add(look, "skyPower", 0, 0.3).name("sky").onChange(setLight);
  lf.add(renderer, "toneMappingExposure", 0.3, 3).name("exposure");
  const df = gui.addFolder("lens");
  df.add(focal, "value", 0.5, 25).name("sharp depth");
  df.add(lens.sharp, "value", 0, 15).name("sharp depth (cut ends)");
  df.add(lens.aperture, "value", 0, 60).name("cut end blur");
  df.add(bokeh, "value", 0, 6).name("bokeh");
  gui.close();
  const film = { on: QUERY.has("film"), pending: false, done: null as null | (() => void) };
  const step = () =>
    new Promise<void>((done) => {
      film.pending = true;
      film.done = done;
    });
  (window as any).race = { runners, camera, field, coat, look, setLight, renderer, clockSpeed, springs, lap: LAP, film: { step } };

  // ---- each frame

  const m = new Matrix4();
  const s = new Matrix4();
  const rot = new Matrix4();
  const tmp = new Matrix4();
  const inv = new Matrix4();
  const m3 = new Matrix3();
  const v = new Vector3();
  const acc = new Vector3();
  const toEye = new Vector3();
  const size = new Vector2();
  const still = QUERY.has("still");
  let clock = +(QUERY.get("t") ?? 0);
  let last = -1;
  let frameCount = 0;
  const parts = { coats: true, post: true, sim: true, relight: +(QUERY.get("relight") ?? 3) };

  const stretchAlong = (out: Matrix4, a: Vector3, k: number) => {
    const c = 1 / Math.sqrt(k);
    const d = k - c;
    out.set(
      c + d * a.x * a.x, d * a.x * a.y, d * a.x * a.z, 0,
      d * a.y * a.x, c + d * a.y * a.y, d * a.y * a.z, 0,
      d * a.z * a.x, d * a.z * a.y, c + d * a.z * a.z, 0,
      0, 0, 0, 1,
    );
    return out;
  };

  // What the fibres round them give off, for their lamps from below. The fibres' light is on the card and read back
  // late, so the page keeps its own account: every few frames each body down in them lights those round it, a source
  // of its own colour that goes as a guide's light does (fibres.ts: afterglow).
  type Source = { at: Vector3; t: number; colour: Vector3 };
  const sources: Source[] = [];
  const lightUp = (b: (typeof runners)[number]) => {
    const at = b.pose.at;
    const top = height(at.x, at.z);
    // (only what is among the fibres: under the top, or just over it)
    const among = Math.min(1, Math.max(0, (top + b.r.size - at.y) / (b.r.size * 1.5)));
    if (among > 0) sources.push({ at: at.clone(), t: clock, colour: b.light.clone().multiplyScalar(among * field.u.carry.value) });
  };
  const below = (at: Vector3) => {
    const colour = new Vector3();
    const dir = new Vector3();
    const top = height(at.x, at.z);
    const tau = field.u.afterglow.value;
    for (const src of sources) {
      const a = clock - src.t;
      const dx = src.at.x - at.x;
      const dz = src.at.z - at.z;
      const dy = Math.min(src.at.y, top - 0.5) - at.y;
      const d2 = dx * dx + dy * dy + dz * dz;
      const w = (Math.exp(-a / tau) * 0.06) / (d2 + 0.8);
      colour.addScaledVector(src.colour, w);
      const k = (w * (src.colour.x + src.colour.y + src.colour.z)) / Math.sqrt(d2 + 1e-4);
      dir.x += k * dx;
      dir.y += k * Math.min(dy, -0.3);
      dir.z += k * dz;
    }
    if (dir.lengthSq() < 1e-12) dir.set(0, -1, 0);
    return { dir: dir.normalize(), colour: colour.multiplyScalar(look.fromBelow) };
  };

  const lampsFor = (b: (typeof runners)[number]) => {
    const at = b.pose.at;
    const lamps = [{ dir: look.moon.clone().normalize(), colour: u.moonColour.value.clone() }];
    lamps.push(below(at));
    // the others' glow
    for (const o of runners) {
      if (o === b) continue;
      const d = o.pose.at.clone().sub(at);
      const d2 = d.lengthSq();
      lamps.push({ dir: d.normalize(), colour: o.light.clone().multiplyScalar(1 / (d2 + 0.5)) });
    }
    return lamps;
  };

  wrap.render = ({ time }) => {
    const now = time / 1000;
    if (profiling) return;
    if (film.on && !film.pending) return;
    const dt = film.on ? 1 / 60 : last < 0 ? 1 / 60 : Math.min(now - last, 1 / 20);
    last = now;
    frameOnce(dt);
    if (film.on) {
      film.pending = false;
      const done = film.done;
      requestAnimationFrame(() => requestAnimationFrame(() => done?.()));
    }
  };
  const frameOnce = (dt: number) => {
    if (!still) clock += dt * clockSpeed.value;
    const t = clock;
    const sdt = dt * clockSpeed.value;
    env.time.value = t;

    for (const [i, b] of runners.entries()) {
      const p = pose(b.r, t);
      const sz = b.r.size;
      const top = height(p.at.x, p.at.z);
      if (p.at.y < top) p.at.y = top - (top - p.at.y) * SINK;
      b.pose = p;
      toEye.set(camera.position.x - p.at.x, 0, camera.position.z - p.at.z).normalize();
      const yaw = Math.atan2(toEye.x, toEye.z) + 0.3 + p.look;
      rot.makeRotationY(yaw).premultiply(tmp.makeRotationZ(p.tip));
      const stretch = 1 + (p.stretch - 1) * squash.value;
      stretchAlong(s, p.axis, stretch);
      m.makeScale(sz, sz, sz).premultiply(rot).premultiply(s).setPosition(p.at);
      b.group.matrix.copy(m);
      b.group.matrixWorldNeedsUpdate = true;
      b.proxy.matrix.makeScale(sz * 1.12, sz * 1.12, sz * 1.12).premultiply(s).setPosition(p.at);
      b.proxy.matrixWorldNeedsUpdate = true;
      b.face.set(p.face);

      // the coat's springs (as dusk.ts)
      velocity(b.r, t, v);
      velocity(b.r, t + 1 / 60, acc).sub(v).multiplyScalar(60);
      const hard = acc.length();
      acc.y += 9;
      const want = v.clone().multiplyScalar(-0.018).add(acc.clone().multiplyScalar(-0.0025));
      if (want.length() > 0.22) want.setLength(0.22);
      if (sdt > 0) {
        const w = 15 / Math.max(springs.coat, 0.05);
        const z = 0.3;
        b.swayV.addScaledVector(want.clone().sub(b.sway).multiplyScalar(w * w).addScaledVector(b.swayV, -2 * z * w), sdt);
        b.sway.addScaledVector(b.swayV, sdt);
        if (b.sway.length() > 0.3) b.sway.setLength(0.3);
        const puffWant = Math.min(Math.max((hard - 14) * 0.004, 0), 0.12) * springs.coat;
        const pw = 12;
        b.puffV += (pw * pw * (puffWant - b.puff) - 2 * 0.28 * pw * b.puffV) * sdt;
        b.puff = Math.min(Math.max(b.puff + b.puffV * sdt, -0.05), 0.16);
      }
      inv.copy(m).invert();
      m3.setFromMatrix4(inv);
      b.creature.state.sway.copy(b.sway).multiplyScalar(springs.coat > 0 ? 1 : 0).applyMatrix3(m3);
      b.creature.state.puff = b.puff / sz;
      b.creature.state.down.set(0, -1, 0).transformDirection(inv);
      b.creature.state.floor = (p.at.y - top) / sz;

      // its glow: it gathers as it crouches, shines in the air, brightest down in the fibres (whose light it is)
      const up = (p.at.y - top) / sz;
      const target = up < -0.3 ? 1 : up > 0.3 && p.u > 0.5 && p.u < 0.95 ? 0.75 : p.u > 0.42 && p.u <= 0.52 ? 0.45 : 0.6;
      if (sdt > 0) b.glow += (target - b.glow) * (1 - Math.exp(-sdt * (target > b.glow ? 7 : 2.2)));
      b.creature.state.glow.copy(b.own).multiplyScalar(b.glow * look.glow);
      b.light.copy(b.own).multiplyScalar(b.glow * look.glowLight);
      emitAt[i].value.set(p.at.x, p.at.y, p.at.z, sz * 0.9);
      emitColour[i].value.copy(b.light);
      if (sdt > 0 && frameCount % 3 === 0) lightUp(b);

      field.body(i, new Vector4(p.at.x, p.at.y, p.at.z, sz * 1.1 * Math.max(1, stretch * 0.9)), new Vector4(v.x, v.y, v.z, p.kick));
    }
    while (sources.length && clock - sources[0].t > 6 * field.u.afterglow.value) sources.shift();
    for (const b of runners) {
      inv.copy(b.group.matrix).invert();
      let k = 0;
      for (const o of runners) {
        if (o === b || k >= NEAR) continue;
        const at = o.pose.at.clone().applyMatrix4(inv);
        b.creature.state.near[k].set(at.x, at.y, at.z, (o.r.size * 1.02) / b.r.size);
        b.creature.state.shade[k].set(at.x, at.y, at.z, (o.r.size * 1.15) / b.r.size);
        k++;
      }
      // its face: by the fibres round it and the others' light
      const faceAt = new Vector3(0, 0.1, 1.1).applyMatrix4(b.group.matrix);
      const e = below(faceAt).colour.multiplyScalar(0.5);
      for (const o of runners) if (o !== b) e.addScaledVector(o.light, 0.5 / (o.pose.at.distanceToSquared(faceAt) + 0.5));
      b.face.extra.value.copy(e);
    }

    place(dt);
    controls?.update();
    scene.updateMatrixWorld();

    // focus on the pack; low down, on the show-off
    camera.getWorldDirection(toEye);
    const mid = new Vector3();
    for (const b of runners) mid.add(b.pose.at);
    mid.divideScalar(runners.length);
    const onPack = mid.sub(camera.position).dot(toEye);
    const onHero = runners[HERO].pose.at.clone().sub(camera.position).dot(toEye);
    focus.value = onPack + (Math.max(onHero, 1.5) - onPack) * 0.85 * dipAt(clock).w;

    renderer.getDrawingBufferSize(size);
    lens.screen.value.copy(size);
    if (parts.sim) field.update(renderer, sdt, follow.x, camera, size);
    for (const b of runners) b.group.visible = b.proxy.visible = parts.coats;
    if (parts.coats) for (const b of runners) coat.frame(b.creature, camera, size);
    const each = !parts.coats ? 0 : frameCount < 2 ? runners.length : parts.relight;
    for (let k = 0; k < each; k++) {
      const b = runners[(frameCount * parts.relight + k) % runners.length];
      coat.light(renderer, b.creature, lampsFor(b), sky);
    }
    frameCount++;
    if (parts.post) pipeline.render();
    else renderer.render(scene, camera);
  };

  let profiling = false;
  const profile = async (off: Partial<typeof parts> = {}, n = 20) => {
    const keep = { ...parts };
    Object.assign(parts, off);
    profiling = true;
    const device = (renderer.backend as any).device;
    for (let w = 0; w < 4; w++) {
      for (let i = 0; i < 4; i++) frameOnce(1 / 60);
      await device.queue.onSubmittedWorkDone();
      await new Promise((r) => setTimeout(r, 50));
    }
    let best = 1e9;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) frameOnce(1 / 60);
      await device.queue.onSubmittedWorkDone();
      best = Math.min(best, (performance.now() - t0) / n);
    }
    Object.assign(parts, keep);
    profiling = false;
    return best;
  };
  (window as any).race.profile = profile;
  wrap.resize = ({ width, height }) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };
  wrap.unload = () => {
    gui.destroy();
    renderer.dispose();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 60_000,
};
ssam(sketch, settings);
