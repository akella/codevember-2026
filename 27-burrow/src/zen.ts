/**
 * The race through a miniature raked sand garden (garden.ts on powder.ts): the same five plush burrowers and lap as
 * dusk.ts, in white sand raked in long waves and in rings round stones, beside cushions of moss, in soft daylight.
 * The garden is all order and they are none: every dive and rise throws the sand about (MPM, as powder.html) and
 * spoils the raking in a trail behind them, which is raked back, slowly, by the time the lap comes round.
 *
 *   ?orbit             a free eye
 *   ?t=12              start at that second (and with ?still, stay there)
 *   ?relight=3         coats relit a frame
 */
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { dof } from "three/examples/jsm/tsl/display/DepthOfFieldNode.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import {
  abs,
  convertToTexture,
  cross,
  rtt,
  dot,
  exp,
  float,
  floor,
  fract,
  hash,
  length,
  max,
  mix,
  normalize,
  pass,
  perspectiveDepthToViewZ,
  positionGeometry,
  pow,
  screenUV,
  select,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteNodeMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { createFace } from "./creature/face";
import { createCoat, NEAR } from "./creature/fur";
import { load } from "./creature/load";
import { env } from "./env";
import { createGarden } from "./garden";
import { type Body, createPowder } from "./powder";
import { flatten, height } from "./ground";
import { PACE, pose, velocity } from "./hop";
import { HERO, LAP, LEAP_LANDS, RUNS as FULL_SIZE } from "./runs";

// (a garden is nearly flat: the mounds of the other pages, low)
flatten(0.18);

const QUERY = new URLSearchParams(location.search);
const T = Math.PI * 2;
/** smaller here, the garden the big thing; the pack drawn in closer (lanes and places in it), the run the same */
const SMALL = +(new URLSearchParams(location.search).get("small") ?? 0.65);
const CLOSER = 0.5 + 0.5 * SMALL;
const FULL_FUR_PX = +(new URLSearchParams(location.search).get("furpx") ?? 260);
const SAND_STEP = +(new URLSearchParams(location.search).get("sandstep") ?? 1 / 60);
const RUNS = FULL_SIZE.map((r) => ({ ...r, size: r.size * SMALL, lane: r.lane * CLOSER, x0: r.x0 * CLOSER }));
/** the coats here: saturated against the pale sand and the charcoal, the show-off kept white */
const FUR = ["#fff6ea", "#ff5c9d", "#36a9ff", "#9a7bff", "#ffb21c"];

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height: H, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, H);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.82;
  await renderer.init();

  const camera = new PerspectiveCamera(36, width / H, 0.2, 120);
  const controls = QUERY.has("orbit") ? new OrbitControls(camera, canvas) : null;
  const scene = new Scene();
  const data = await load("mochi");

  // ---- light: soft daylight, a sun low enough to rake the grooves into light and shade, a cool sky in the shadows

  const look = {
    key: new Vector3(-0.75, 0.42, 0.5),
    keyColour: new Color(1.0, 0.85, 0.68),
    keyPower: 2.6,
    rim: new Vector3(0.5, 0.5, -0.75),
    rimColour: new Color(0.7, 0.76, 1.0),
    rimPower: 0.5,
    sky: new Color(0.7, 0.72, 1.0),
    skyPower: 0.3,
    bounce: 0.7,
    haze: new Color(0.93, 0.92, 0.95),
    /** a lantern's power: a white wall a metre off comes out this bright */
    lantern: 0.8,
    /** how much brighter a lantern is out of the sun (1 + this, in full shade) */
    shadeGlow: 1.4,
    /** the neighbours' colour off their sides */
    neighbours: 0.5,
  };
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
  const lanternColour = RUNS.map((r) => new Vector3(...r.lantern));
  const lanterns = {
    at: RUNS.map(() => uniform(new Vector4(0, -99, 0, 0))),
    colour: RUNS.map((_, i) => uniform(lanternColour[i].clone())),
  };

  // ---- the sky: a pale mist the garden fades into, a little brighter towards the sun

  const aspect = uniform(width / H);
  const sunAt = uniform(new Vector2(0.5, 2));
  {
    const uvs = vec2(screenUV.x.mul(aspect), screenUV.y.oneMinus());
    let c: any = mix(vec3(0.93, 0.92, 0.95), vec3(0.78, 0.8, 0.92), smoothstep(0.35, 1.0, uvs.y));
    const toSun = length(vec2(screenUV.x.sub(sunAt.x).mul(aspect), screenUV.y.sub(sunAt.y)));
    c = c.add(vec3(1.0, 0.9, 0.75).mul(exp(toSun.mul(-3)).mul(0.25)));
    scene.backgroundNode = c;
  }

  // ---- the powder

  const strip = { back: 24, front: 24, zMin: -17, zMax: 17, bodies: RUNS.length, lap: PACE * LAP, seconds: LAP };
  const tone = { shade: uniform(new Vector3(0.5, 0.52, 0.9)), lit: uniform(new Vector3(1.0, 0.94, 0.86)) };
  const scenePass = pass(scene, camera, { samples: +(QUERY.get("samples") ?? 4) });
  const sceneViewZ = perspectiveDepthToViewZ(scenePass.getTextureNode("depth").sample(screenUV).r, uniform(camera.near), uniform(camera.far));
  const focus = uniform(16);
  const lens = { focus, sharp: uniform(4), aperture: uniform(10), screen: uniform(new Vector2(1, 1)) };
  const glints = new Scene();
  const eyeWorld = uniform(new Vector3());
  const garden = createGarden(PACE * LAP, { ...u, shade: tone.shade }, eyeWorld);
  const powder = createPowder(strip, { ...u, lanterns, tone }, sceneViewZ, lens, { garden, sand: [0.9, 0.85, 0.77], volume: !QUERY.has("novolume") });
  scene.add(powder.bed, powder.grains, ...garden.meshes);
  glints.add(powder.fine, powder.dust);

  // ---- the burrowers

  const coat = createCoat(data, RUNS.length, { pile: true, floating: true, springy: true, powdered: true });
  coat.pile.occlusion.value = 0.5;
  coat.pile.shadow.value = 0.35;
  coat.floating.shade.value = 0.45;
  coat.floating.over.value = 0.6;
  coat.paint.amount.value = 1;
  const faces = createFace({ key: u.key, keyColour: u.keyColour, sky: u.sky });
  const proxyGeometry = new SphereGeometry(1, 24, 12);
  const proxyMaterial = new MeshBasicNodeMaterial();
  proxyMaterial.colorWrite = false;
  proxyMaterial.transparent = true;
  proxyMaterial.depthWrite = true;

  // a stalk: a tube along a cubic from its root (in the fur) to its lantern, every ring placed on the card
  const tube = new CylinderGeometry(1, 1, 1, 7, 20, true);
  const bobGeometry = new SphereGeometry(1, 20, 12);
  const makeStalk = (i: number, size: number) => {
    const p = [0, 1, 2, 3].map(() => uniform(new Vector3()));
    const t = positionGeometry.y.add(0.5);
    const s = t.oneMinus();
    const at = p[0].mul(s.mul(s).mul(s)).add(p[1].mul(s.mul(s).mul(t).mul(3))).add(p[2].mul(s.mul(t).mul(t).mul(3))).add(p[3].mul(t.mul(t).mul(t)));
    const along = normalize(
      p[1].sub(p[0]).mul(s.mul(s).mul(3)).add(p[2].sub(p[1]).mul(s.mul(t).mul(6))).add(p[3].sub(p[2]).mul(t.mul(t).mul(3))).add(vec3(0, 1e-5, 0)),
    );
    const ref = select(abs(along.y).lessThan(0.9), vec3(0, 1, 0), vec3(1, 0, 0));
    const side = normalize(cross(along, ref));
    const other = cross(along, side);
    const nrm = side.mul(positionGeometry.x).add(other.mul(positionGeometry.z));
    const radius = mix(float(0.075), float(0.035), t).mul(size);
    const material = new MeshBasicNodeMaterial();
    material.positionNode = at.add(nrm.mul(radius));
    const own = vec3(...lanternColour[i].toArray());
    const body = new Color(FUR[i]);
    // pink-ish where it leaves the fur, the lantern's colour towards it; lit softly, and by the lantern near it
    const base = mix(vec3(body.r, body.g, body.b).mul(vec3(1.0, 0.72, 0.82)), own, smoothstep(0.4, 1, t));
    const wrapped = max(dot(nrm, u.key).add(0.5).div(1.5), 0);
    const near = exp(t.oneMinus().mul(-6)).mul(2.2);
    material.colorNode = base.mul(u.sky.mul(1.2).add(u.keyColour.mul(wrapped).mul(0.6)).add(own.mul(near)));
    const stalk = new Mesh(tube, material);
    stalk.frustumCulled = false;
    // the lantern, and its glow round it
    const bobMaterial = new MeshBasicNodeMaterial();
    // (brighter in the shade: they come into their own out of the sun)
    const glow = uniform(1);
    bobMaterial.colorNode = own.mul(6).add(vec3(1.2)).mul(glow);
    const bob = new Mesh(bobGeometry, bobMaterial);
    bob.matrixAutoUpdate = false;
    const haloMaterial = new SpriteNodeMaterial();
    const d = length(uv().sub(0.5)).mul(2);
    haloMaterial.colorNode = own.mul(pow(max(float(1).sub(d), 0), 2.6).mul(2.2)).mul(glow.mul(0.5).add(0.5));
    haloMaterial.blending = AdditiveBlending;
    haloMaterial.transparent = true;
    haloMaterial.depthWrite = false;
    const halo = new Sprite(haloMaterial);
    scene.add(stalk, bob, halo);
    return { p, stalk, bob, halo, glow };
  };

  // Under the top they swim deeper than the pit's lap has them (by SINK times as far down), so the powder closes over
  // them and only their lanterns show; diving and rising are as quick as they need to be for that.
  const sink = { value: +(QUERY.get("sink") ?? 1.8) };
  const sunkPose = (r: (typeof RUNS)[number], t: number) => {
    const p = pose(r, t);
    // (the race winds through the garden)
    p.at.z += garden.windAt(p.at.x);
    const top = height(p.at.x, p.at.z);
    if (p.at.y < top) p.at.y = top - (top - p.at.y) * sink.value;
    return p;
  };
  const sunkVelocity = (r: (typeof RUNS)[number], t: number, out: Vector3) => {
    const e = 1 / 240;
    return out.copy(sunkPose(r, t + e).at).sub(sunkPose(r, t - e).at).divideScalar(2 * e);
  };
  /** the powder left on them: shown on the coat (`on` 0 for none), lost at `loses` a second in the air */
  const coating = { on: 1, loses: 0.9 };

  const runners = RUNS.map((r, i) => {
    const c = new Color(FUR[i]);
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
    const stalk = makeStalk(i, r.size);
    return {
      r,
      creature,
      group,
      face,
      proxy,
      stalk,
      colour: new Vector3(c.r, c.g, c.b),
      pose: pose(r, 0),
      // its coat's springs (the lag, and the puff), and its lantern's
      sway: new Vector3(),
      swayV: new Vector3(),
      puff: 0,
      puffV: 0,
      tip: new Vector3(NaN, 0, 0),
      tipV: new Vector3(),
      lantern: new Vector3(),
      // how much powder is left on it (0..1), and how much it lost this frame
      coated: 0,
      shed: 0,
      // the sun through the slats on it (0..1), and how bright its lantern is for it
      sun: 1,
      glow: 1,
    };
  });

  // ---- the eye

  // Round the pack once a lap: the sun at our back as they run away from it (lit full face), past their side (the
  // terminator), to ahead of them looking back into it (the light through their fluff), which is when the leap
  // comes; there it comes down by the balls in the show-off's lane, just past where it lands, looking back and up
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
    const fit = Math.min(Math.max((across / Math.tan(half)) * 1.1 + 4, 24), 34);
    const rx2 = Math.sin(turn);
    const rz2 = Math.cos(turn);
    const nearest = runners.reduce((m, b) => Math.max(m, (b.pose.at.x - mid) * rx2 + (b.pose.at.z - follow.z) * rz2), 0);
    return Math.max(fit, nearest + 16);
  };
  const damp = (at: number, v: number, want: number, w: number, dt: number) => {
    v += (w * w * (want - at) - 2 * w * v) * dt;
    return [at + v * dt, v];
  };
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  /** how far down by the balls the eye is (0..1), and when this lap's leap lands */
  const dipAt = (c: number) => {
    const landsAt = LEAP_LANDS + LAP * Math.round((c - LEAP_LANDS) / LAP);
    const k = c - landsAt;
    return { w: smooth(-2.6, -1.3, k) * (1 - smooth(0.25, 1.9, k)), landsAt, since: k };
  };
  /** how high the eye is: tan of its angle down (0.84 is 40 degrees) */
  const ELEVATE = +(QUERY.get("elevate") ?? 0.84);
  const arcAt = new Vector3();
  const arcLook = new Vector3();
  const dipLook = new Vector3();
  const place = (dt: number) => {
    [follow.x, follow.v] = damp(follow.x, follow.v, lead(), 2.2, dt);
    const midZ = runners.reduce((s, b) => s + b.pose.at.z, 0) / runners.length;
    [follow.z, follow.zv] = damp(follow.z, follow.zv, midZ, 1.0, dt);
    const dip = dipAt(clock);
    camera.fov = 24 + 20 * dip.w;
    camera.updateProjectionMatrix();
    const turn = turnAt(clock);
    const want = needed(turn);
    if (follow.d < 0) follow.d = want;
    [follow.d, follow.dv] = damp(follow.d, follow.dv, want, 0.9, dt);
    if (controls) return;
    const reach = follow.d * (1 + 0.04 * Math.sin((clock * T) / LAP + 2.0));
    const rise =
      reach * (ELEVATE - 0.1 * Math.max(turn, 0)) + 1.2 * Math.sin((clock * T * 2) / LAP + 1.0) + 0.1 * Math.sin((clock * T * 4) / LAP + 0.4);
    const cx = follow.x + (2 * follow.v) / 2.2 + 0.4 * Math.sin((clock * T * 3) / LAP + 0.7);
    const cz = follow.z;
    arcAt.set(cx + reach * Math.sin(turn), 0.9 + rise, cz + reach * Math.cos(turn));
    arcLook.set(cx, 0.6 + 0.15 * Math.sin((clock * T * 5) / LAP), cz);
    // down by the balls: just past where the leap lands, in its lane, looking back up at it and the pack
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

  // ---- post

  const pipeline = new RenderPipeline(renderer);
  const hdr = scenePass.getTextureNode("output");
  const focal = uniform(11);
  const bokeh = uniform(QUERY.has("sharp") ? 0 : 1.5);
  // the dense powder as a volume over the scene (marched at half the pixels), then the lens
  const fogged: any = QUERY.has("novolume")
    ? hdr
    : (() => {
        const f: any = rtt(powder.fog, null, null, { resolutionScale: 0.5 });
        return convertToTexture(vec4(hdr.rgb.mul(f.a).add(f.rgb), 1));
      })();
  const blurred: any = dof(fogged, scenePass.getViewZNode(), focus, focal, bokeh);
  const glintPass = pass(glints, camera, { samples: 0 });
  const both = blurred.rgb.add(glintPass.getTextureNode("output").rgb);
  const glow = bloom(both, 0.35, 0.5, 1.4);
  pipeline.outputNode = vec4(both.add(glow.rgb), 1);

  // ---- panel

  const clockSpeed = { value: 1 };
  const squash = { value: +(QUERY.get("squash") ?? 0.6) };
  const springs = { coat: 1, lantern: 1 };
  const gui = new GUI();
  if (QUERY.has("clean")) gui.hide();
  gui.add(clockSpeed, "value", 0, 1.5).name("speed (0.2: slow motion)");
  gui.add(squash, "value", 0, 1.2).name("squash & stretch");
  gui.add(springs, "coat", 0, 2).name("fur springiness");
  gui.add(springs, "lantern", 0, 2).name("stalk springiness");
  const lf = gui.addFolder("light");
  lf.add(look, "keyPower", 0, 5).name("sun").onChange(setLight);
  lf.add(look, "rimPower", 0, 5).name("sky rim").onChange(setLight);
  lf.add(look, "skyPower", 0, 2).name("sky").onChange(setLight);
  lf.add(look, "lantern", 0, 8).name("lanterns");
  lf.add(look, "bounce", 0, 2).name("from the powder");
  lf.add(powder.u.thickness, "value", 0, 0.5).name("powder in the light's way");
  lf.add(look, "neighbours", 0, 2).name("from each other");
  lf.add(renderer, "toneMappingExposure", 0.3, 3).name("exposure");
  const pf = gui.addFolder("powder");
  pf.add(powder.u.throwing, "value", 0, 2).name("how hard it is thrown");
  pf.add(powder.u.amount, "value", 0, 2).name("how much of it");
  pf.add(powder.u.dust, "value", 0, 3).name("dust");
  pf.add(powder.u.gravity, "value", 0, 12).name("weight");
  pf.add(powder.u.air, "value", 0, 4).name("air drag");
  pf.add(powder.u.stiff, "value", 2, 120).name("stiffness");
  pf.add(powder.u.collapse, "value", 0, 40).name("hole falls in");
  pf.add(powder.u.heal, "value", 0, 3).name("bed heals");
  pf.add(powder.u.grain, "value", 0.003, 0.04).name("grain size");
  pf.add(powder.u.friction, "value", 0, 1).name("sand holds together");
  pf.add(powder.u.solid, "value", 0, 1).name("solid grains");
  pf.add(powder.u.clods, "value", 0, 0.15).name("clods");
  pf.add(powder.u.lie, "value", 0.1, 3).name("landed grains lie");
  pf.add(powder.u.free, "value", 0, 1).name("flung free of the grid");
  pf.add(sink, "value", 1, 3).name("how deep they swim");
  pf.add(powder.u.rim, "value", 0, 0.6).name("rim round a hole");
  pf.add(powder.u.bulge, "value", 0, 0.6).name("bulge over a swimmer");
  pf.add(powder.u.sag, "value", 0, 0.5).name("furrow it leaves");
  pf.add(powder.u.cave, "value", 0, 8).name("how fast it caves in");
  pf.add(powder.u.shadows, "value", 0, 1).name("their shadows");
  pf.add(powder.u.hollows, "value", 0, 2).name("dark hollows");
  pf.add(powder.u.splash, "value", 0, 4).name("splash coming out");
  pf.add(powder.u.riseMost, "value", 1, 16).name("fastest off a rise");
  pf.add(coating, "on", 0, 1).name("powder left on them");
  pf.add(coating, "loses", 0.1, 4).name("how fast it falls off");
  pf.add(powder.u.shedding, "value", 0, 4).name("falling off them");
  pf.add(coat.powderLook.amount, "value", 0, 1).name("how white it leaves them");
  pf.add(coat.powderLook.reach, "value", -1, 1).name("how far down it goes");
  const gf = gui.addFolder("garden");
  gf.add(garden.u.spacing, "value", 0.08, 0.5).name("groove spacing");
  gf.add(garden.u.depth, "value", 0, 0.08).name("groove depth");
  gf.add(garden.u.restore, "value", 0, 1).name("raked back");
  gf.add(powder.u.fog, "value", 0, 3).name("dense powder (volume)");
  gf.add(powder.u.edgeFrom, "value", 0, 10).name("grains show from");
  gf.add(powder.u.edgeTo, "value", 0, 20).name("grains hidden at");
  gf.add(powder.u.sparkle, "value", 0, 1).name("glinting share");
  gf.add(powder.u.facet, "value", 2, 200).name("glint sharpness");
  const df = gui.addFolder("lens");
  df.add(focal, "value", 0.5, 25).name("sharp depth");
  df.add(bokeh, "value", 0, 6).name("bokeh");
  df.add(lens.sharp, "value", 0, 15).name("sharp depth (dust)");
  df.add(lens.aperture, "value", 0, 60).name("dust blur");
  gui.close();
  const film = { on: QUERY.has("film"), pending: false, done: null as null | (() => void) };
  const step = () =>
    new Promise<void>((done) => {
      film.pending = true;
      film.done = done;
    });
  (window as any).race = { runners, camera, field: powder, coat, look, setLight, renderer, clockSpeed, springs, lap: LAP, film: { step } };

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
  const bodies: Body[] = RUNS.map(() => ({ at: new Vector4(), v: new Vector3(), top: 0, lap: 0, shed: 0 }));
  const still = QUERY.has("still");
  let clock = +(QUERY.get("t") ?? 0);
  let last = -1;
  let frameCount = 0;
  const parts = { shells: true, coats: true, post: true, sim: true, garden: true, rocks: true, moss: true, skip: "", relight: +(QUERY.get("relight") ?? 3) };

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

  // the powder's colour: what it throws back up
  const BALLS = new Vector3(0.9, 0.85, 0.77);
  const lanternOn = (at: Vector3, j: number) => {
    const d2 = runners[j].lantern.distanceToSquared(at);
    return lanternColour[j].clone().multiplyScalar((look.lantern * runners[j].glow) / (d2 + 0.3));
  };
  const lampsFor = (b: (typeof runners)[number]) => {
    const kc = new Vector3(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower * b.sun);
    const rc = new Vector3(look.rimColour.r, look.rimColour.g, look.rimColour.b).multiplyScalar(look.rimPower);
    const key = look.key.clone().normalize();
    const at = b.pose.at;
    // from below: the balls, lit by the sky and the sun, and by the lanterns' pools on them, as much as they fill
    // of its sky below (all of it, in them; less, high up)
    const top = height(at.x, at.z);
    const up = Math.max(0, at.y - top);
    const fill = 1 / (1 + 0.25 * up * up);
    const under = new Vector3(at.x, top, at.z);
    const pools = new Vector3();
    runners.forEach((_, j) => pools.add(lanternOn(under, j)));
    const bc = sky
      .clone()
      .multiplyScalar(0.8)
      .add(kc.clone().multiplyScalar(key.y * 0.6))
      .add(pools.multiplyScalar(0.5))
      .multiply(BALLS)
      .multiplyScalar(look.bounce * fill);
    const lamps = [
      { dir: key, colour: kc },
      { dir: look.rim.clone().normalize(), colour: rc },
      { dir: new Vector3(0, -1, 0), colour: bc },
    ];
    // the lanterns: its own just over it, the others where they are
    for (const [j, o] of runners.entries()) lamps.push({ dir: o.lantern.clone().sub(at).normalize(), colour: lanternOn(at, j) });
    // its neighbours: their colour, lit, off the sides they turn to it
    for (const o of runners) {
      if (o === b) continue;
      const d = o.pose.at.clone().sub(at);
      const dist = d.length();
      d.divideScalar(dist);
      const theirs = Math.max(0, -d.dot(key));
      const light = sky.clone().add(kc.clone().multiplyScalar(theirs * 0.6));
      const share = (o.r.size / Math.max(dist, o.r.size + 0.2)) ** 2;
      lamps.push({ dir: d, colour: o.colour.clone().multiply(light).multiplyScalar(share * look.neighbours) });
    }
    return lamps;
  };

  /** its lantern's stalk: a damped spring from where the body would hold it */
  const ROOT = new Vector3(0, 0.95, -0.12);
  const REST = new Vector3(0, 2.0, 0.5);
  const stalkStep = (b: (typeof runners)[number], dt: number) => {
    const sz = b.r.size;
    const root = ROOT.clone().applyMatrix4(b.group.matrix);
    const rest = REST.clone().applyMatrix4(b.group.matrix);
    const up = new Vector3(0, 1, 0).transformDirection(b.group.matrix).multiplyScalar(sz);
    if (Number.isNaN(b.tip.x)) b.tip.copy(rest);
    const w = 11 / Math.max(springs.lantern, 0.05);
    const z = 0.22;
    const n = 4;
    const h = dt / n;
    for (let k = 0; k < n; k++) {
      const a = rest.clone().sub(b.tip).multiplyScalar(w * w).addScaledVector(b.tipV, -2 * z * w).add(new Vector3(0, -3, 0));
      b.tipV.addScaledVector(a, h);
      b.tip.addScaledVector(b.tipV, h);
    }
    // as long as the stalk, give or take
    const len = REST.clone().sub(ROOT).length() * sz;
    const d = b.tip.clone().sub(root);
    const dl = d.length();
    const kept = Math.min(Math.max(dl, len * 0.6), len * 1.05);
    if (dl > 1e-6 && kept !== dl) {
      b.tip.copy(root).addScaledVector(d, kept / dl);
      b.tipV.multiplyScalar(0.9);
    }
    const p1 = root.clone().addScaledVector(up, 0.38);
    const p2 = p1.clone().lerp(b.tip, 0.55).addScaledVector(up, 0.12);
    b.stalk.p[0].value.copy(root);
    b.stalk.p[1].value.copy(p1);
    b.stalk.p[2].value.copy(p2);
    b.stalk.p[3].value.copy(b.tip);
    const r = 0.15 * sz;
    b.stalk.bob.matrix.makeScale(r, r, r).setPosition(b.tip);
    b.stalk.bob.matrixWorldNeedsUpdate = true;
    b.stalk.halo.position.copy(b.tip);
    b.stalk.halo.scale.setScalar(1.8 * sz);
    b.lantern.copy(b.tip);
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

    const lapFrames = Math.round(LAP * 60);
    const atFrame = Math.round(clock * 60);
    const lapIndex = Math.floor(atFrame / lapFrames);
    const lapTime = (atFrame - lapIndex * lapFrames) / 60;
    for (const [i, b] of runners.entries()) {
      const p = sunkPose(b.r, t);
      b.pose = p;
      const sz = b.r.size;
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

      // the coat's springs: its lag (behind as it moves, the other way to how it is pushed) overshoots and settles;
      // and a hard push (a launch, a landing) puffs it out
      sunkVelocity(b.r, t, v);
      sunkVelocity(b.r, t + 1 / 60, acc).sub(v).multiplyScalar(60);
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
      b.creature.state.floor = (p.at.y - height(p.at.x, p.at.z)) / sz;

      // (for the powder: where it is at the very frame of the lap, and in which lap, so each lap hands it the same
      // numbers to the last bit; a sim that tears amplifies any difference)
      const pl = sunkPose(b.r, lapTime);
      const rad = sz * 1.1 * Math.max(1, (1 + (pl.stretch - 1) * squash.value) * 0.9);
      bodies[i].at.set(pl.at.x, pl.at.y, pl.at.z, rad);
      // (the speed it throws the powder with is the pit lap's: sunk, it crosses the top faster, and the throw is tuned
      // to that lap)
      velocity(b.r, lapTime, bodies[i].v);
      bodies[i].v.z += garden.slope(pl.at.x) * bodies[i].v.x;
      bodies[i].top = height(pl.at.x, pl.at.z);
      bodies[i].lap = lapIndex;
      // the powder left on it: a full coat while any of it is in the powder, then lost in flight (faster the harder
      // it is thrown about); what it loses falls off it (the powder's `shed`)
      const out = (pl.at.y - bodies[i].top) / rad;
      if (sdt > 0) {
        const before = b.coated;
        if (out < 0.9) b.coated = 1;
        else b.coated *= Math.exp(-sdt * coating.loses * (1 + hard * 0.01));
        b.shed = Math.max(before - b.coated, 0);
      } else b.shed = 0;
      bodies[i].shed = b.shed;
      b.creature.state.powder = b.coated * coating.on;
    }
    for (const b of runners) {
      if (sdt > 0) stalkStep(b, sdt);
      else stalkStep(b, 0);
    }
    {
      const key = look.key.clone().normalize();
      for (const b of runners) {
        const sz = b.r.size;
        b.sun = garden.sunlitAt(b.pose.at.x, b.pose.at.y + sz * 0.4, b.pose.at.z, key, sz * 0.45);
        const atTip = Number.isNaN(b.tip.x) ? b.sun : garden.sunlitAt(b.tip.x, b.tip.y, b.tip.z, key, 0.1);
        b.glow = 1 + look.shadeGlow * (1 - atTip);
        b.stalk.glow.value = b.glow;
      }
    }
    runners.forEach((b, j) => lanterns.at[j].value.set(b.lantern.x, b.lantern.y, b.lantern.z, look.lantern * b.glow));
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
      // its face, by the lanterns (its own over it the most)
      const faceAt = new Vector3(0, 0.1, 1.1).applyMatrix4(b.group.matrix);
      const e = new Vector3();
      runners.forEach((_, j) => e.add(lanternOn(faceAt, j)));
      b.face.extra.value.copy(e.multiplyScalar(0.45));
    }

    place(dt);
    controls?.update();
    scene.updateMatrixWorld();

    // the sun on the screen, for its glow in the sky
    const sun = camera.position.clone().addScaledVector(look.key.clone().normalize(), 100).project(camera);
    const ahead = look.key.clone().normalize().dot(camera.getWorldDirection(toEye)) > 0;
    sunAt.value.set(sun.x * 0.5 + 0.5, ahead ? 0.5 - sun.y * 0.5 : 3);

    // focus on the pack; down by the balls, on the show-off
    camera.getWorldDirection(toEye);
    const mid = new Vector3();
    for (const b of runners) mid.add(b.pose.at);
    mid.divideScalar(runners.length);
    const onPack = mid.sub(camera.position).dot(toEye);
    const onHero = runners[HERO].pose.at.clone().sub(camera.position).dot(toEye);
    focus.value = onPack + (Math.max(onHero, 1.5) - onPack) * 0.85 * dipAt(clock).w;

    renderer.getDrawingBufferSize(size);
    lens.screen.value.copy(size);
    const lapFrame = (Math.round(clock * 60) % Math.round(LAP * 60) + Math.round(LAP * 60)) % Math.round(LAP * 60);
    eyeWorld.value.copy(camera.position);
    garden.place(follow.x);
    powder.skip.clear();
    for (const k of parts.skip.split(",")) if (k) powder.skip.add(k);
    // (the sand never steps more than a 60th of a second: past that it is unstable, and an unstable sand is a slow
    // one, every grain kept on the grid; so a slow frame never makes the next one slower)
    if (parts.sim) powder.update(renderer, Math.min(sdt, SAND_STEP), follow.x, lapFrame, camera, size, bodies);
    for (const b of runners) b.group.visible = b.proxy.visible = parts.coats;
    garden.meshes.forEach((m, i) => (m.visible = parts.garden && (garden.kinds[i] !== "rock" || parts.rocks) && (garden.kinds[i] !== "moss" || parts.moss)));
    if (parts.coats)
      for (const b of runners) {
        // (as many hairs as it has pixels for: small and far off, a share of them, each wider; the same fur to the eye)
        const px = (b.r.size * size.y) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(camera.position.distanceTo(b.pose.at), 0.5);
        if (coat.setShare(b.creature, Math.min(1, (px / FULL_FUR_PX) ** 2))) coat.light(renderer, b.creature, lampsFor(b), sky);
        coat.frame(b.creature, camera, size);
      }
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
  (window as any).race.parts = parts;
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
