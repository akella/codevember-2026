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
  acos,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  clamp,
  fwidth,
  min,
  mx_noise_float,
  sin,
  sqrt,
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
  PlaneGeometry,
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
import { HERO as FULL_HERO, LAP, LEAP_LANDS, RUNS as FULL_SIZE } from "./runs";

// (a garden is nearly flat: the mounds of the other pages, low)
flatten(0.18);

const QUERY = new URLSearchParams(location.search);
const T = Math.PI * 2;
/** smaller here, the garden the big thing; the pack drawn in closer (lanes and places in it), the run the same */
const SMALL = +(new URLSearchParams(location.search).get("small") ?? 0.75);
const CLOSER = 0.5 + 0.5 * SMALL;
const FULL_FUR_PX = +(new URLSearchParams(location.search).get("furpx") ?? 260);
const SAND_STEP = +(new URLSearchParams(location.search).get("sandstep") ?? 1 / 60);
/** only two of them here, the show-off and one more: the sand is what is watched */
const PICK = (new URLSearchParams(location.search).get("pick") ?? `${FULL_HERO},0`).split(",").map(Number);
const RUNS = PICK.map((i) => FULL_SIZE[i]).map((r) => ({ ...r, size: r.size * SMALL, lane: r.lane * CLOSER, x0: r.x0 * CLOSER }));
const HERO = Math.max(0, PICK.indexOf(FULL_HERO));
/** the coats here: saturated against the pale sand and the charcoal, the show-off kept white */
const FUR = PICK.map((i) => ["#fff6ea", "#ff5c9d", "#36a9ff", "#9a7bff", "#ffb21c"][i]);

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
  const data = await load("mochi");

  // ---- light: soft daylight, a sun low enough to rake the grooves into light and shade, a cool sky in the shadows

  // a sun just over the far side, beyond the action and towards the eye: what is thrown up glows against the dark,
  // the raked ground is cut into light and long shadow; a little cool sky in the shadows, no more
  const look = {
    // (the moon: low over the far side of the garden, straight ahead of the eye)
    key: new Vector3(0.0, +(QUERY.get("moonup") ?? 0.11), -1),
    keyColour: new Color(1, 1, 1),
    keyPower: +(QUERY.get("moonlight") ?? 3.2),
    rim: new Vector3(-0.6, 0.35, 0.7),
    rimColour: new Color(1, 1, 1),
    rimPower: 0.04,
    sky: new Color(1, 1, 1),
    skyPower: +(QUERY.get("sky") ?? 0.05),
    bounce: 0.35,
    haze: new Color(0.01, 0.01, 0.01),
    /** a lantern's power: a white wall a metre off comes out this bright */
    lantern: 0.8,
    /** how much brighter a lantern is out of the sun (1 + this, in full shade) */
    shadeGlow: 1.4,
    /** the neighbours' colour off their sides */
    neighbours: 0.5,
    fill: +(QUERY.get("fill") ?? 1),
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
  // the moon, huge (a long lens), its seas and craters; a little light round it; stars, fixed on the screen as the
  // eye never turns
  const screenPx = uniform(new Vector2(1, 1));
  const MOON_R = +(QUERY.get("moonsize") ?? 0.15);
  {
    const ndc = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2)));
    const vv: any = cameraProjectionMatrixInverse.mul(vec4(ndc, 1, 1));
    const vd: any = normalize(cameraWorldMatrix.mul(vec4(vv.xyz.div(vv.w), 0)).xyz);
    const k: any = u.key;
    const right: any = normalize(cross(k, vec3(0, 1, 0)));
    const up: any = cross(right, k);
    const q: any = vec2(dot(vd, right), dot(vd, up)).div(Math.sin(MOON_R));
    const rq: any = length(q);
    const facing = dot(vd, k).greaterThan(0);
    const nz = sqrt(max(float(1).sub(rq.mul(rq)), 0));
    const sp: any = vec3(q.x, q.y, nz);
    const seas = smoothstep(0.02, 0.32, mx_noise_float(sp.mul(1.5).add(vec3(3.1, 0.4, 1.7))).add(mx_noise_float(sp.mul(3.4)).mul(0.35)));
    const craters = mx_noise_float(sp.mul(11)).mul(0.12).add(mx_noise_float(sp.mul(27)).mul(0.06));
    const albedo = mix(float(1), float(0.42), seas).add(craters.mul(1.6));
    const disc = smoothstep(1.0, 0.996, rq).mul(select(facing, float(1), float(0)));
    const moon = albedo.mul(pow(nz, 0.35).mul(0.35).add(0.65)).mul(+(QUERY.get("moonbright") ?? 1.15));
    const out = max(rq.sub(1), 0);
    const halo = exp(out.mul(-4)).mul(0.07).add(exp(out.mul(-0.7)).mul(0.022)).mul(select(facing, float(1), float(0)));
    // (stars: one in a few cells of the screen, small)
    const px = screenUV.mul(screenPx);
    const STAR = 11;
    const cell = floor(px.div(STAR));
    const id = cell.x.add(cell.y.mul(4096));
    const at = cell.add(vec2(hash(id.mul(3).add(1)), hash(id.mul(3).add(2))).mul(0.8).add(0.1)).mul(STAR);
    const star = smoothstep(1.4, 0.6, length(px.sub(at))).mul(select(hash(id.mul(3)).greaterThan(0.965), float(1), float(0)));
    const starL = star.mul(hash(id.mul(5).add(4)).mul(0.6).add(0.3)).mul(disc.oneMinus()).mul(smoothstep(0.0, 0.08, vd.y));
    const c: any = vec3(float(0.008).add(halo).add(moon.mul(disc)).add(starL));
    scene.backgroundNode = c;
  }
  // (the ground beyond the garden, black, to the horizon)
  const farGround = new Mesh(new PlaneGeometry(6000, 6000), new MeshBasicNodeMaterial({ color: 0x000000 }));
  farGround.rotation.x = -Math.PI / 2;
  farGround.position.y = -0.3;
  scene.add(farGround);

  // ---- the powder

  const strip = { back: 24, front: 24, zMin: -17, zMax: 17, bodies: RUNS.length, lap: PACE * LAP, seconds: LAP };
  // (warm where the low sun is on it, a deep cool blue where it is not)
  const tone = { shade: uniform(new Vector3(0.6, 0.6, 0.6)), lit: uniform(new Vector3(1, 1, 1)) };
  const scenePass = pass(scene, camera, { samples: +(QUERY.get("samples") ?? 4) });
  const sceneViewZ = perspectiveDepthToViewZ(scenePass.getTextureNode("depth").sample(screenUV).r, uniform(camera.near), uniform(camera.far));
  const focus = uniform(16);
  const lens = { focus, sharp: uniform(4), aperture: uniform(10), screen: uniform(new Vector2(1, 1)) };
  const glints = new Scene();
  const eyeWorld = uniform(new Vector3());
  const garden = createGarden(PACE * LAP, { ...u, shade: tone.shade }, eyeWorld, { side: -1, away: 3 });
  const powder = createPowder(strip, { ...u, lanterns, tone }, sceneViewZ, lens, { garden, sand: [0.9, 0.85, 0.77], volume: !QUERY.has("novolume") });
  scene.add(powder.bed, powder.grains, ...garden.meshes);
  // (no roof here, the low sun all along; more of what a rise throws kept in the sand's grid, together, in sheets and
  // crowns, and thrown less every which way)
  garden.u.slats.value = 0;
  garden.u.depth.value = +(QUERY.get("depth") ?? 0.022);
  garden.u.wobble.value = +(QUERY.get("wobble") ?? 2.5);
  // the sand illuminated, not luminous: the volume's light down, its shadow deeper (dark inside, lit at its edges);
  // the grains smaller and of every size, sending the light on golden when it is behind them; what fell back on the
  // ground glinting as they do; a lantern under the sand glowing up through it
  powder.u.fogLight.value = +(QUERY.get("foglight") ?? 0.4);
  powder.u.thickness.value = +(QUERY.get("thick") ?? 0.3);
  powder.u.grainGlow.value = +(QUERY.get("glow") ?? 0.12);
  powder.u.grain.value = +(QUERY.get("grain") ?? 0.008);
  powder.u.sizeSpread.value = +(QUERY.get("spread") ?? 0.8);
  powder.u.looseGlint.value = +(QUERY.get("loose") ?? 0.5);
  powder.u.underGlow.value = +(QUERY.get("under") ?? 0.6);
  powder.u.fog.value = +(QUERY.get("fog") ?? 0.18);
  powder.u.free.value = +(QUERY.get("free") ?? 0.12);
  powder.u.scatter.value = +(QUERY.get("scatter") ?? 0.12);
  // the ground keeps what is done to it: it bulges over one digging under it, its holes and furrows stay, what is
  // thrown up lies where it falls and builds it, and nobody rakes it back
  powder.u.bulge.value = +(QUERY.get("bulge") ?? 0.55);
  powder.u.heal.value = +(QUERY.get("heal") ?? 0);
  powder.u.pile.value = +(QUERY.get("pile") ?? 0.00015);
  garden.u.restore.value = +(QUERY.get("restore") ?? 0);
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
    bobMaterial.colorNode = own.mul(2.4).add(vec3(0.35)).mul(glow);
    const bob = new Mesh(bobGeometry, bobMaterial);
    bob.matrixAutoUpdate = false;
    const haloMaterial = new SpriteNodeMaterial();
    const d = length(uv().sub(0.5)).mul(2);
    haloMaterial.colorNode = own.mul(pow(max(float(1).sub(d), 0), 2.6).mul(0.7)).mul(glow.mul(0.5).add(0.5));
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

  // ---- the show: one dive and rise a lap, staged. Found from the show-off's own run: its highest leap, the dive it
  // comes down into, where it comes up. The rest of the lap the eye goes along beside them, wide; it comes down low
  // and close for the leap, and time slows as it goes into the sand and again as it comes up out of it. All of it a
  // function of the lap's time (no springs), so the lap repeats.
  const stage = (() => {
    const r = runners[HERO].r;
    const n = Math.round(LAP * 60);
    const deep = Array.from({ length: n }, (_, f) => {
      const p = sunkPose(r, f / 60);
      return (p.at.y - height(p.at.x, p.at.z)) / r.size;
    });
    const at = (f: number) => deep[((f % n) + n) % n];
    let top = 0;
    for (let f = 0; f < n; f++) if (deep[f] > deep[top]) top = f;
    let leap = top;
    while (at(leap - 1) > 0.6) leap--;
    let dive = top;
    while (at(dive) > -0.6) dive++;
    let rise = dive;
    while (at(rise) < -0.6) rise++;
    let out = rise;
    while (at(out) < 0.6) out++;
    // (how far along the race runs a second, on average: the wide eye goes at that, not at the hops)
    let drift = 0;
    for (let f = 0; f < n; f += 6) drift += sunkPose(r, f / 60).at.x - PACE * (f / 60);
    drift /= Math.ceil(n / 6);
    const s = { leap: leap / 60, top: top / 60, dive: dive / 60, rise: rise / 60, out: out / 60, drift };
    console.log("[crown] staged:", JSON.stringify(s, (_, v) => (typeof v === "number" ? +v.toFixed(2) : v)));
    return s;
  })();
  /** signed time (s) from a moment in the lap to now, the nearest way round */
  const since = (c: number, t: number) => {
    const d = (((t - c) % LAP) + LAP) % LAP;
    return d > LAP / 2 ? d - LAP : d;
  };
  const bump = (x: number, w: number) => Math.exp(-((x / w) ** 2));
  /** how much the eye is on the one event (0 wide, 1 staged) */
  const stagedAt = (t: number) => smooth(-2.8, -0.6, since(stage.leap, t)) * (1 - smooth(0.9, 3.4, since(stage.out, t)));
  /** how fast the lap's time goes now: slow round the event, slowest as it goes in and as it comes out */
  const PACE_BASE = +(QUERY.get("speed") ?? 0.9);
  const SLOWEST = +(QUERY.get("slowest") ?? 0.18);
  const paceAt = (t: number) => {
    const slow = Math.max(bump(since(stage.dive - 0.06, t), 0.5), bump(since(stage.rise + 0.2, t), 0.6), 0.55 * bump(since(stage.top, t), 0.35));
    const w = stagedAt(t);
    return PACE_BASE * (1 - 0.45 * w) * (1 - (1 - SLOWEST / (PACE_BASE * 0.55)) * slow);
  };
  const aimAt = new Vector3();
  // ---- the eye: it goes along beside them at the race's pace and never turns, so the moon stays where it is and
  // the ground slides under it; put so that the show-off's highest leap goes up across the moon
  const TRUCK_FOV = +(QUERY.get("fov") ?? 34);
  const TRUCK_UP = +(QUERY.get("up") ?? 1.4);
  const TRUCK_BACK = +(QUERY.get("back") ?? 10.5);
  const truckLook = (() => {
    const k = look.key.clone().normalize();
    const flat = new Vector3(k.x, 0, k.z).normalize();
    const el = Math.asin(k.y) - (+(QUERY.get("tilt") ?? 7) * Math.PI) / 180;
    return flat.multiplyScalar(Math.cos(el)).setY(Math.sin(el));
  })();
  const truckOff = (() => {
    const k = look.key.clone().normalize();
    const top = sunkPose(runners[HERO].r, stage.top).at;
    const ez = TRUCK_BACK;
    const ex = top.x - (k.x / k.z) * (top.z - ez);
    return ex - PACE * stage.top;
  })();
  const truckAt = (t: number) => new Vector3(PACE * t + truckOff, TRUCK_UP, TRUCK_BACK);
  const shotAt = (t: number) => {
    // wide: beside the race, at its average pace, a little behind, low enough to see the sand against the dark
    const wx = PACE * t + stage.drift + 1.0;
    const wz = garden.windAt(wx) + RUNS[HERO].lane * 0.5;
    const wTop = height(wx, wz);
    const wideEye = new Vector3(wx - 3.4, wTop + EYE_UP + 0.35 * Math.sin((t * T * 2) / LAP), wz + EYE_BACK);
    const wideAim = new Vector3(wx + 0.8, wTop + 0.45, wz - 1.5);
    // staged: on the show-off itself, down low and closer, nearest as it comes up; looking along the top of the
    // sand, so what it throws up stands against the dark
    const hero = sunkPose(runners[HERO].r, t).at;
    const top = height(hero.x, hero.z);
    const lift = Math.max(0, hero.y - top);
    const sAim = new Vector3(hero.x + 0.6, top + 0.5 + 0.75 * lift, hero.z);
    // (far enough that the crown it throws is all in the picture; a little nearer as it comes up)
    const near = 11.5 + 0.35 * lift - 1.2 * bump(since(stage.dive, t), 0.9) - 1.6 * bump(since(stage.rise + 0.3, t), 1.0);
    const sEye = new Vector3(hero.x - 3.0, top + 1.4 + 0.35 * lift, hero.z + near);
    const w = stagedAt(t);
    const eye = wideEye.lerp(sEye, w);
    const aim = wideAim.lerp(sAim, w);
    // (never in the ground)
    eye.y = Math.max(eye.y, height(eye.x, eye.z) + 0.6);
    return { eye, aim, fov: 30 - 4 * w };
  };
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
  const EYE_UP = +(QUERY.get("up") ?? 3.2);
  const EYE_BACK = +(QUERY.get("back") ?? 11);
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
    if (!QUERY.has("arc")) {
      const e = truckAt(clock);
      camera.fov = TRUCK_FOV;
      camera.updateProjectionMatrix();
      camera.position.copy(e);
      camera.lookAt(e.clone().add(truckLook));
      aimAt.copy(sunkPose(runners[HERO].r, clock).at);
    }
  };

  // ---- post

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const hdr = scenePass.getTextureNode("output");
  const fogged: any = QUERY.has("novolume")
    ? hdr
    : (() => {
        const f: any = rtt(powder.fog, null, null, { resolutionScale: 0.5 });
        return convertToTexture(vec4(hdr.rgb.mul(f.a).add(f.rgb), 1));
      })();
  const glintPass = pass(glints, camera, { samples: 0 });
  const both: any = fogged.rgb.add(glintPass.getTextureNode("output").rgb);
  void bloom;
  void dof;
  const focal = uniform(11);
  const bokeh = uniform(0);

  // ---- in ink: the picture drawn in dots of one size, as a pen stipples. Its tone, smoothed, says how many dots a
  // patch has: dark, white dots on black; light, black dots on white. The dots belong to the ground they lie on:
  // each row of them slides as the ground under that row does when the eye goes along, so they stay put on it (and
  // on the sky, which does not move). What is finer than the dots (a grain, a hair, a star, an edge) is drawn as it
  // is, white where it is lighter than round it, black where darker.
  const ink = {
    exposure: uniform(+(QUERY.get("exposure") ?? 1.3)),
    gamma: uniform(+(QUERY.get("gamma") ?? 0.75)),
    cell: uniform(1),
    radius: uniform(+(QUERY.get("dot") ?? 0.42)),
    detail: uniform(+(QUERY.get("detail") ?? 0.16)),
    low: uniform(+(QUERY.get("low") ?? 0.04)),
    high: uniform(+(QUERY.get("high") ?? 0.92)),
    press: uniform(+(QUERY.get("press") ?? 1.2)),
    camX: uniform(0),
    eyeY: uniform(TRUCK_UP),
    groundY: uniform(0),
    tanHalf: uniform(1),
  };
  const CELL_CSS = +(QUERY.get("cell") ?? 3);
  // (the tone, pressed towards its ends as a pen drawing is: night is black, what the moon lights is lit)
  const toneOf = (c: any): any => {
    const t = pow(float(1).sub(exp(dot(c, vec3(0.2126, 0.7152, 0.0722)).mul(ink.exposure).negate())), ink.gamma);
    return pow(smoothstep(ink.low, ink.high, t), ink.press);
  };
  /** the order the dots of a patch come in as it darkens: spread evenly (an 8 x 8 Bayer order, a little shuffled) */
  const bit = (v: any, l: number) => floor(v.div(2 ** l)).mod(2);
  const order = (x: any, y: any): any => {
    let b: any = float(0);
    for (let l = 0; l < 3; l++) {
      const xi = bit(x, l);
      const yi = bit(y, l);
      b = b.add(abs(xi.sub(yi)).mul(2).add(yi).mul(4 ** (2 - l)));
    }
    return b;
  };
  const toneFull: any = toneOf(both);
  const toneSoft: any = rtt(vec4(vec3(toneFull), 1), null, null, { resolutionScale: 0.5 });
  const P: any = screenUV.mul(screenPx);
  const C: any = ink.cell;
  const j0: any = floor(P.y.div(C));
  const rowShift = (jr: any): any => {
    const yc = jr.add(0.5).mul(C);
    const a = float(1).sub(yc.div(screenPx.y).mul(2)).mul(ink.tanHalf);
    const dy: any = cameraWorldMatrix.mul(vec4(0, a, -1, 0)).y;
    const along = ink.groundY.sub(ink.eyeY).div(min(dy, -1e-4));
    const ppu = screenPx.y.div(ink.tanHalf.mul(2)).div(along);
    return select(dy.lessThan(-1e-4), ink.camX.mul(ppu), float(0));
  };
  let white: any = float(0);
  let black: any = float(0);
  for (let dj = -1; dj <= 1; dj++) {
    const jr: any = j0.add(dj);
    const off = rowShift(jr);
    const k0 = floor(P.x.add(off).div(C));
    for (let dk = -1; dk <= 1; dk++) {
      const kr = k0.add(dk);
      const seed: any = (kr as any).add(jr.mul(8191)).mul(4);
      const at: any = vec2((kr as any).add(hash(seed.add(1)).mul(0.9).add(0.05)).mul(C).sub(off), jr.add(hash(seed.add(2)).mul(0.9).add(0.05)).mul(C));
      const tp = toneSoft.sample(at.div(screenPx)).r;
      const rank = mix(order(kr.add(1e5), jr.add(1e5)).add(hash(seed)).div(64), hash(seed.add(5)), 0.3);
      const rad = C.mul(ink.radius).mul(hash(seed.add(3)).mul(0.3).add(0.85));
      const cover = clamp(rad.sub(length(P.sub(at))).add(0.5), 0, 1);
      const isWhite = tp.lessThan(0.5).and(rank.lessThan(tp.mul(2)));
      const isBlack = tp.greaterThanEqual(0.5).and(rank.lessThan(float(1).sub(tp).mul(2)));
      white = max(white, select(isWhite, cover, float(0)));
      black = max(black, select(isBlack, cover, float(0)));
    }
  }
  const tHere: any = toneSoft.sample(screenUV).r;
  const edgeW = max(fwidth(tHere).mul(0.7), 0.004);
  let paperOn: any = smoothstep(float(0.5).sub(edgeW), float(0.5).add(edgeW), tHere);
  paperOn = mix(paperOn, float(1), white);
  paperOn = mix(paperOn, float(0), black);
  const fine = toneFull.sub(tHere);
  paperOn = mix(paperOn, float(1), smoothstep(ink.detail, ink.detail.add(0.08), fine));
  paperOn = mix(paperOn, float(0), smoothstep(ink.detail, ink.detail.add(0.08), fine.negate()));
  const paper = vec3(0.95, 0.94, 0.91);
  const inkC = vec3(0.03, 0.03, 0.035);
  pipeline.outputNode = QUERY.has("raw") ? vec4(vec3(toneFull), 1) : vec4(mix(inkC, paper, paperOn), 1);

  // ---- panel

  // (slowed: the sand is what is watched, and it takes its time; the sand's own physics slowed with it)
  const clockSpeed = { value: +(QUERY.get("speed") ?? 0.45) };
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
  // (for looking at: how deep the show-off is under the top, over a lap at 30 a second)
  (window as any).depthLog = () =>
    Array.from({ length: Math.round(LAP * 30) }, (_, f) => {
      const p = sunkPose(runners[HERO].r, f / 30);
      return +((p.at.y - height(p.at.x, p.at.z)) / runners[HERO].r.size).toFixed(2);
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
    // (a soft cool fill from our side, so their faces read with the sun behind them)
    lamps.push({ dir: camera.position.clone().sub(at).normalize(), colour: new Vector3(0.16, 0.2, 0.32).multiplyScalar(look.fill) });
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
    if (!QUERY.has("arc")) clockSpeed.value = paceAt(clock);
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
    if (!QUERY.has("arc")) focus.value = aimAt.clone().sub(camera.position).dot(toEye);

    renderer.getDrawingBufferSize(size);
    screenPx.value.copy(size);
    ink.cell.value = CELL_CSS * renderer.getPixelRatio();
    ink.tanHalf.value = Math.tan((camera.fov * Math.PI) / 360);
    ink.eyeY.value = camera.position.y;
    // (the eye's way along, within a lap: the dots start again where the lap does, as everything else does)
    const lapLen = PACE * LAP;
    ink.camX.value = (((camera.position.x - truckOff) % lapLen) + lapLen) % lapLen;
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
