/**
 * The race: four plush burrowers swimming through a field of cotton wool (or down feathers, ?floor=feathers), popping up, peeking, crouching and
 * leaping out of it, laughing at the top, diving back in; feathers thrown up by them drift down again. The eye
 * keeps up with them from the side.
 *
 * Each is the one bake (bake/mochi.py) in its own colour, its face a layer of its own (creature/face.ts), how it
 * moves a pure function of time (hop.ts). On top of the bake: squash and stretch along its flight (a matrix that
 * keeps its volume), its fur trailing behind as it moves (the coat's `sway`), darker near the feathers it sits in
 * (the coat's `floating`), shaded by the others (its `pile`), and lit from below by the feathers.
 *
 *   ?floor=clouds      the wool as a cartoon cloud, billows on billows (clouds.ts)
 *   ?floor=poms        a pit of soft balls, each simulated (pit.ts)
 *   ?floor=ivory       the same pit, nearly all ivory, of many stuffs: pom-pom, felt, satin, gloss, some translucent
 *   ?floor=feathers    down feathers instead of wool; ?feathers=140000 how many
 *   ?shells=24         layers of the wool
 *   ?orbit             a free eye instead of the following one
 *   ?t=12              start at that second (and with ?still, stay there)
 */
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { dof } from "three/examples/jsm/tsl/display/DepthOfFieldNode.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import { float, floor, fract, hash, length, mix, pass, screenUV, select, sin, smoothstep, uniform, vec2, vec3, vec4 } from "three/tsl";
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
import { createFeathers } from "./feathers";
import { createPit } from "./pit";
import { createWool, type FloorLook } from "./wool";
import { height } from "./ground";
import { pose, type Runner, velocity } from "./hop";

const QUERY = new URLSearchParams(location.search);

const RUNNERS: Runner[] = [
  { colour: "#ffffff", lane: 0.2, x0: 0, period: 2.5, phase: 0.05, hop: 3.0, flips: 0, size: 0.95 },
  { colour: "#ffb3d4", lane: -1.9, x0: 2.4, period: 2.3, phase: 0.45, hop: 2.5, flips: 0, size: 0.88 },
  { colour: "#a9dcff", lane: 2.3, x0: -2.6, period: 2.7, phase: 0.72, hop: 3.8, flips: 2, size: 1.0 },
  { colour: "#e6d9ff", lane: -4.0, x0: 4.2, period: 2.4, phase: 0.22, hop: 2.8, flips: 0, size: 0.9, scared: true },
  // the fifth, at the back: warm among the cool ones, the highest jumper, a somersault every third hop
  { colour: "#ffe3a0", lane: -6.2, x0: -4.6, period: 2.6, phase: 0.9, hop: 3.4, flips: 3, size: 1.05 },
].slice(0, +(QUERY.get("runners") ?? 5));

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

  const camera = new PerspectiveCamera(30, width / H, 0.3, 120);
  const controls = QUERY.has("orbit") ? new OrbitControls(camera, canvas) : null;
  const scene = new Scene();
  const data = await load("mochi");

  // ---- light

  const kind = QUERY.get("floor") ?? "wool";
  const ivory = kind === "ivory";
  const look = {
    // from the side, a little in front: a terminator down each creature, and the light through its fluff at the edge
    key: new Vector3(-0.9, 0.45, 0.15),
    keyColour: new Color(1.0, 0.94, 0.95),
    keyPower: 2.8,
    rim: new Vector3(0.5, 0.45, -0.8),
    rimColour: new Color(0.9, 0.82, 1.0),
    rimPower: 1.6,
    sky: new Color(1.0, 0.8, 0.88),
    skyPower: 0.55,
    /** what the feathers throw back up at them */
    bounce: 0.45,
    haze: new Color(0.98, 0.8, 0.86),
  };
  if (ivory) {
    // (a cream day for the ivory: less pink in the air, the light a touch warmer)
    look.haze.setRGB(0.97, 0.9, 0.84);
    look.sky.setRGB(1.0, 0.9, 0.86);
    look.keyColour.setRGB(1.0, 0.95, 0.9);
    look.rimColour.setRGB(0.88, 0.86, 1.0);
    look.keyPower = 2.4;
    look.skyPower = 0.42;
  }
  const u = {
    key: uniform(new Vector3()),
    keyColour: uniform(new Vector3()),
    rim: uniform(new Vector3()),
    rimColour: uniform(new Vector3()),
    sky: uniform(new Vector3()),
    haze: uniform(new Vector3()),
  };
  const sky = new Vector3();
  const setLight = () => {
    u.key.value.copy(look.key).normalize();
    u.keyColour.value.set(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower);
    u.rim.value.copy(look.rim).normalize();
    u.rimColour.value.set(look.rimColour.r, look.rimColour.g, look.rimColour.b).multiplyScalar(look.rimPower);
    sky.set(look.sky.r, look.sky.g, look.sky.b).multiplyScalar(look.skyPower);
    u.sky.value.copy(sky);
    u.haze.value.set(look.haze.r, look.haze.g, look.haze.b);
  };
  setLight();

  // ---- the sky: the haze at the horizon, paler above, with bubbles drifting

  const aspect = uniform(width / H);
  {
    const uv = vec2(screenUV.x.mul(aspect), screenUV.y.oneMinus());
    let c: any = mix(u.haze, ivory ? vec3(0.96, 0.84, 0.76) : vec3(1.0, 0.78, 0.72), smoothstep(0.35, 0.95, uv.y));
    c = mix(c, ivory ? vec3(0.86, 0.84, 0.96) : vec3(0.9, 0.74, 1.0), smoothstep(0.7, 0.0, screenUV.x).mul(smoothstep(0.35, 1.0, uv.y)).mul(0.7));
    for (const [scale, speed, amount] of [
      [5, 0.012, 0.3],
      [8, 0.02, 0.22],
      [3, 0.007, 0.26],
    ] as const) {
      const p = uv.mul(scale).add(vec2(env.time.mul(-0.05 * scale), env.time.mul(speed * scale)));
      const cell = floor(p);
      const f = fract(p).sub(0.5);
      const id = cell.x.add(cell.y.mul(57.0)).add(scale * 13);
      const there = select(hash(id).greaterThan(0.7), float(1), float(0));
      const off = vec2(hash(id.add(1)), hash(id.add(2))).sub(0.5).mul(0.5);
      const r = hash(id.add(3)).pow(2).mul(0.3).add(0.1);
      const dist = length(f.sub(off)).div(r);
      const disc = float(1).sub(smoothstep(0.82, 1.0, dist));
      const ring = smoothstep(0.6, 0.95, dist).mul(disc);
      const glow = disc.mul(0.25).add(ring.mul(0.6)).mul(amount).mul(smoothstep(0.3, 0.6, uv.y));
      c = mix(c, c.add(vec3(0.6, 0.6, 0.6)), glow.mul(there));
    }
    scene.backgroundNode = c;
  }

  // ---- the feathers

  // (reaching well back: the eye looks back along the race at one end of its swing)
  const strip = { back: 24, front: 24, zMin: -14, zMax: 12, bodies: RUNNERS.length };
  const feathers = kind === "feathers";
  const field: { meshes: Mesh[]; uniforms: any; update: (r: WebGPURenderer, dt: number, t: number, x: number) => void } = kind === "poms" || ivory
    ? (() => {
        const p = createPit(strip, u, { ivory });
        scene.add(...p.meshes);
        return { meshes: p.meshes, uniforms: p.uniforms, update: (r: WebGPURenderer, dt: number, t: number, x: number) => p.update(r, dt, t, x, camera) };
      })()
    : feathers
    ? (() => {
        const f = createFeathers({ ...strip, count: +(QUERY.get("feathers") ?? 140000), deep: 0.9 }, u);
        scene.add(f.bed, f.mesh);
        f.mesh.name = "tufts";
        f.bed.name = "shells";
        return { meshes: [f.bed, f.mesh], uniforms: f.uniforms, update: (r: WebGPURenderer, dt: number, t: number, x: number) => f.update(r, dt, t, x) };
      })()
    : (() => {
        const w = createWool({ ...strip, shells: +(QUERY.get("shells") ?? 24), thick: 0.55, tufts: 6000 }, u, kind as FloorLook);
        w.uniforms.tear.value = 3;
        scene.add(...w.meshes);
        return { meshes: w.meshes, uniforms: w.uniforms, update: (r: WebGPURenderer, dt: number, t: number, x: number) => w.update(r, dt, t, x, camera) };
      })();

  // ---- the burrowers

  const coat = createCoat(data, RUNNERS.length, { pile: true, floating: true });
  coat.pile.occlusion.value = 0.5;
  coat.pile.shadow.value = 0.35;
  coat.floating.shade.value = 0.45;
  coat.floating.over.value = 0.6;
  // their shade painted, a deeper colour of their own, not the networks' grey
  coat.paint.amount.value = 1;
  const faces = createFace({ key: u.key, keyColour: u.keyColour, sky: u.sky });
  const proxyGeometry = new SphereGeometry(1, 24, 12);
  const proxyMaterial = new MeshBasicNodeMaterial();
  proxyMaterial.colorWrite = false;
  proxyMaterial.transparent = true;
  proxyMaterial.depthWrite = true;
  const runners = RUNNERS.map((r, i) => {
    const c = new Color(r.colour);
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
    // its stand-in in the depth the lens blurs by (the hairs write none); drawn last, so it hides nothing
    const proxy = new Mesh(proxyGeometry, proxyMaterial);
    proxy.matrixAutoUpdate = false;
    proxy.renderOrder = 20;
    scene.add(proxy);
    return { r, creature, group, face, proxy, sway: new Vector3(), pose: pose(r, 0) };
  });

  // ---- the eye: alongside the race, a little behind and above it, catching up smoothly

  // It frames the pack: aimed at the middle of it, and as far off as puts them all in the picture with room to spare
  // (further in a narrow picture than a wide one), both followed smoothly. Over that a slow drift, as if handheld by
  // someone walking alongside: round the pack a little either way, up and down, on periods that never line up (all of
  // it a function of the clock, so a film is the same each time).
  const follow = { x: 0, v: 0, z: 0, zv: 0, d: -1, dv: 0 };
  const lead = () => runners.reduce((s, b) => s + b.pose.at.x, 0) / runners.length;
  const T = Math.PI * 2;
  // round the pack through most of a half turn and back, every 28 s, so the sun goes round them as we watch (they
  // keep their faces to us): from behind and to the left of them with the sun at our back (lit full face), past the
  // side (the terminator down their middles), to ahead of them looking back into it (lit from behind, the light
  // through the fluff at their edges). The far end is at 8.5 s + 28k, the near at 22.5 s + 28k.
  const ARC = 28;
  const turnAt = (c: number) =>
    -0.2 - 0.95 * Math.cos(((c - 8.5) * T) / ARC) + 0.04 * Math.sin((c * T) / 9.5 + 1.3);
  /** how far off it must be for all of them to be in the picture: their spread across it, as the eye looks along `turn` */
  const needed = (turn: number) => {
    const mid = lead();
    const rx = Math.cos(turn);
    const rz = -Math.sin(turn);
    const across = runners.reduce(
      (m, b) => Math.max(m, Math.abs((b.pose.at.x - mid) * rx + (b.pose.at.z - follow.z) * rz) + b.r.size * 1.7),
      0,
    );
    const half = Math.atan(Math.tan(((camera.fov / 2) * Math.PI) / 180) * camera.aspect);
    // (two thirds of it: close enough to see the light on them, the ones at the ends in and out of the picture)
    return Math.min(Math.max((across / Math.tan(half)) * 0.66 + 1.5, 10.5), 17);
  };
  const damp = (at: number, v: number, want: number, w: number, dt: number) => {
    v += (w * w * (want - at) - 2 * w * v) * dt;
    return [at + v * dt, v];
  };
  const place = (dt: number) => {
    // critically damped
    [follow.x, follow.v] = damp(follow.x, follow.v, lead(), 2.2, dt);
    const midZ = runners.reduce((s, b) => s + b.pose.at.z, 0) / runners.length;
    [follow.z, follow.zv] = damp(follow.z, follow.zv, midZ, 1.0, dt);
    const turn = turnAt(clock);
    const want = needed(turn);
    if (follow.d < 0) follow.d = want;
    [follow.d, follow.dv] = damp(follow.d, follow.dv, want, 0.9, dt);
    if (controls) return;
    const reach = follow.d * (1 + 0.04 * Math.sin((clock * T) / 31 + 2.0));
    // (lower looking into the sun, so they stand against the bright sky)
    const rise = reach * (0.25 - 0.06 * Math.max(turn, 0)) + 0.5 * Math.sin((clock * T) / 19 + 1.0) + 0.08 * Math.sin((clock * T) / 7 + 0.4);
    // (following something that keeps going, a critically damped follower trails it by 2v/w: that is put back)
    const cx = follow.x + (2 * follow.v) / 2.2 + 0.4 * Math.sin((clock * T) / 23 + 0.7);
    const cz = follow.z;
    camera.position.set(cx + reach * Math.sin(turn), 0.9 + rise, cz + reach * Math.cos(turn));
    camera.lookAt(cx, 1.15 + 0.15 * Math.sin((clock * T) / 13), cz);
  };

  // ---- post: depth of field (the feathers' depth and the stand-ins'), a little bloom

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: +(QUERY.get("samples") ?? 4) });
  const hdr = scenePass.getTextureNode("output");
  const focus = uniform(16);
  const focal = uniform(11);
  const bokeh = uniform(QUERY.has("sharp") ? 0 : 1.5);
  const blurred: any = dof(hdr, scenePass.getViewZNode(), focus, focal, bokeh);
  const glow = bloom(blurred, 0.2, 0.5, 1.6);
  pipeline.outputNode = vec4(blurred.rgb.add(glow.rgb), 1);

  // ---- panel

  const clockSpeed = { value: 1 };
  /** how much of hop.ts's squash and stretch they show (1: all of it) */
  const squash = { value: +(QUERY.get("squash") ?? 0.6) };
  const gui = new GUI();
  if (QUERY.has("clean")) gui.hide();
  gui.add(clockSpeed, "value", 0, 1.5).name("speed (0.2: slow motion)");
  gui.add(squash, "value", 0, 1.2).name("squash & stretch");
  const lf = gui.addFolder("light");
  lf.add(look, "keyPower", 0, 5).name("key").onChange(setLight);
  lf.add(look, "rimPower", 0, 5).name("rim");
  lf.add(look, "skyPower", 0, 2).name("haze").onChange(setLight);
  lf.add(look, "bounce", 0, 2).name("from the feathers");
  lf.add(renderer, "toneMappingExposure", 0.3, 3).name("exposure");
  lf.add(coat.paint.amount, "value", 0, 1).name("fur shade painted");
  lf.add(coat.paint.ref, "value", 0.3, 4).name("fur fully lit from");
  const ff = gui.addFolder(kind);
  const fu = field.uniforms;
  ff.add(fu.gravity, "value", 1, 25).name("gravity");
  if ("flutter" in fu) ff.add(fu.flutter, "value", 0, 20).name("flutter");
  if ("heal" in fu) ff.add(fu.heal, "value", 0, 6).name("springs back");
  if ("throwing" in fu) ff.add(fu.throwing, "value", 0, 4).name("flinging");
  if ("bounce" in fu) ff.add(fu.bounce, "value", 0, 1).name("bounce");
  if ("colourful" in fu) ff.add(fu.colourful, "value", 0, 1).name("colourful");
  if (ivory) ff.add(fu.shine, "value", 0, 2).name("gloss");
  if (ivory) ff.add(fu.translucency, "value", 0, 2).name("translucency");
  if ("occlusion" in fu) ff.add(fu.occlusion, "value", 0, 2).name("contact shade");
  if ("puffHeight" in field.uniforms) ff.add((field.uniforms as any).puffHeight, "value", 0, 1).name("puffs");
  if ("tear" in field.uniforms) ff.add((field.uniforms as any).tear, "value", 0, 10).name("tufts torn off");
  const df = gui.addFolder("lens");
  df.add(focal, "value", 0.5, 25).name("sharp depth");
  df.add(bokeh, "value", 0, 6).name("bokeh");
  gui.close();
  // ?film: the clock stands still until asked for a frame (race.film.step()), which is then exactly 1/60 s on,
  // so a film taken a frame at a time plays smoothly however slowly the frames are made
  const film = { on: QUERY.has("film"), pending: false, done: null as null | (() => void) };
  const step = () =>
    new Promise<void>((done) => {
      film.pending = true;
      film.done = done;
    });
  (window as any).race = { runners, camera, field, coat, look, setLight, renderer, clockSpeed, film: { step } };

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
  /** what is drawn and worked out (race.profile turns them off one at a time) */
  const parts = { shells: true, tufts: true, coats: true, post: true, sim: true, relight: +(QUERY.get("relight") ?? 2) };

  /** a stretch by k along the unit axis a, and 1/sqrt(k) across it */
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

  const lampsFor = (b: (typeof runners)[number]) => {
    const kc = new Vector3(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower);
    const rc = new Vector3(look.rimColour.r, look.rimColour.g, look.rimColour.b).multiplyScalar(look.rimPower);
    // the feathers below, lit: as much as they fill of its sky below (all of it, sitting in them; less, high up)
    const up = Math.max(0, b.pose.at.y - height(b.pose.at.x, b.r.lane));
    const fill = 1 / (1 + 0.25 * up * up);
    const bc = (ivory ? new Vector3(1, 0.94, 0.86) : new Vector3(1, 0.88, 0.92)).multiplyScalar((look.skyPower + look.keyPower * look.key.clone().normalize().y * 0.6) * look.bounce * fill);
    return [
      { dir: look.key.clone().normalize(), colour: kc },
      { dir: look.rim.clone().normalize(), colour: rc },
      { dir: new Vector3(0, -1, 0), colour: bc },
    ];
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
    env.time.value = t;

    for (const [i, b] of runners.entries()) {
      const p = pose(b.r, t);
      b.pose = p;
      const sz = b.r.size;
      // facing: towards the eye, turned a little the way it is going, and its peeking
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

      // its fur trails: behind as it moves, and the other way to how it is pushed (free fall pushes it no way)
      velocity(b.r, t, v);
      velocity(b.r, t + 1 / 60, acc).sub(v).multiplyScalar(60).add(new Vector3(0, 9, 0).multiplyScalar(1));
      const want = v.clone().multiplyScalar(-0.018).add(acc.multiplyScalar(-0.0025));
      if (want.length() > 0.2) want.setLength(0.2);
      b.sway.lerp(want, 1 - Math.exp(-dt * 10));
      inv.copy(m).invert();
      m3.setFromMatrix4(inv);
      b.creature.state.sway.copy(b.sway).applyMatrix3(m3);
      // darker towards the feathers it is in
      b.creature.state.down.set(0, -1, 0).transformDirection(inv);
      b.creature.state.floor = (p.at.y - height(p.at.x, b.r.lane)) / sz;

      // the feathers see it as a sphere at its fur's reach, moving
      field.uniforms.at[i].value.set(p.at.x, p.at.y, p.at.z, sz * 1.15 * Math.max(1, stretch * 0.9));
      field.uniforms.moving[i].value.set(v.x, v.y, v.z, p.kick);
    }
    // the others, as they press and shade each one, in its frame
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
    }

    place(dt);
    controls?.update();
    scene.updateMatrixWorld();
    if (parts.sim) field.update(renderer, dt * clockSpeed.value, t, follow.x);

    // focus on the pack
    camera.getWorldDirection(toEye);
    const mid = new Vector3();
    for (const b of runners) mid.add(b.pose.at);
    mid.divideScalar(runners.length);
    focus.value = mid.sub(camera.position).dot(toEye);

    renderer.getDrawingBufferSize(size);
    for (const b of runners) b.group.visible = b.proxy.visible = parts.coats;
    if (parts.coats) for (const b of runners) coat.frame(b.creature, camera, size);
    // their light: so many a frame, in turn (all of them at first)
    const each = !parts.coats ? 0 : frameCount < 2 ? runners.length : parts.relight;
    for (let k = 0; k < each; k++) {
      const b = runners[(frameCount * parts.relight + k) % runners.length];
      coat.light(renderer, b.creature, lampsFor(b), sky);
    }
    frameCount++;
    for (const mesh of field.meshes) mesh.visible = parts[mesh.name as "shells" | "tufts"] ?? true;
    if (parts.post) pipeline.render();
    else renderer.render(scene, camera);
  };

  // what a frame costs on the card, part by part: race.profile({ shells: false }) gives the GPU ms a frame with
  // that part off (frames made back to back, the best of three: whatever else uses the card only ever adds)
  let profiling = false;
  const profile = async (off: Partial<typeof parts> = {}, n = 20) => {
    const keep = { ...parts };
    Object.assign(parts, off);
    profiling = true;
    const device = (renderer.backend as any).device;
    // (a part turned on or off may build its pipelines on its first frames: those are not counted)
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
    aspect.value = width / height;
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
