/**
 * The pile: pastel balls of plush, piled up and giggling, before a pink haze full of bubbles.
 *
 * One bake (bake/mochi.py: white plush, lit and seen from all round) worn by every ball, each in its own colour.
 * Their faces are a layer of their own (creature/face.ts). In a pile they act on each other three ways, none of
 * which the networks know: a neighbour's body presses the fur aside where they touch, its bulk shades the
 * light (soft occlusion, its shadow from the key), and its colour comes back off it, as a lamp of its colour
 * from its direction (lamps cost nothing: they are folded into the networks' last layer on the CPU).
 *
 *   ?subject=fluff  a stand-in coat until mochi is baked
 */
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { dof } from "three/examples/jsm/tsl/display/DepthOfFieldNode.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import {
  float,
  floor,
  fract,
  hash,
  length,
  max,
  mix,
  pass,
  screenUV,
  select,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  Color,
  Group,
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
import { createFace, type Expression } from "./creature/face";
import { createCoat, NEAR } from "./creature/fur";
import { load } from "./creature/load";
import { env } from "./env";

const QUERY = new URLSearchParams(location.search);

/** Each ball: where (world), how big (body radius), its colour (times the white plush), its temper. */
const BALLS: { at: [number, number, number]; size: number; colour: string; giggle: number; eyes?: number }[] = [
  { at: [0.1, 1.55, -0.4], size: 1.0, colour: "#ffffff", giggle: 1.0 },
  { at: [-2.45, 1.0, -1.3], size: 0.95, colour: "#ffd9e4", giggle: 0.7 },
  { at: [2.45, 0.85, -1.1], size: 0.95, colour: "#fff4f7", giggle: 1.3 },
  { at: [-1.35, -0.55, 0.75], size: 0.98, colour: "#ffb3d4", giggle: 0.9 },
  { at: [1.2, -0.65, 0.65], size: 0.98, colour: "#ffc9dc", giggle: 1.1 },
  { at: [-3.4, -0.9, -0.2], size: 0.9, colour: "#f7b0d8", giggle: 0.8 },
  { at: [-0.75, -2.45, 2.55], size: 1.05, colour: "#bfe6ff", giggle: 1.2 },
  { at: [2.3, -2.45, 2.35], size: 1.0, colour: "#9fe3f2", giggle: 0.6 },
];

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: pixelRatio < 2 });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  await renderer.init();

  const camera = new PerspectiveCamera(24, width / height, 0.5, 200);
  const controls = new OrbitControls(camera, canvas);
  /** Tall windows see the pile low in a tall haze, as the reference; wide ones come closer so it fills them. */
  const frameFor = (aspect: number) => {
    const wide = Math.min(1, Math.max(0, (aspect - 0.7) / 1.0));
    camera.position.set(0, 2.4 - 1.4 * wide, 18 - 4.2 * wide);
    controls.target.set(0, 1.9 - 1.5 * wide, 0);
  };
  frameFor(width / height);
  controls.enableDamping = true;
  controls.update();

  const scene = new Scene();
  const data = await load(QUERY.get("subject") ?? "mochi");

  // ---- light: soft and bright; a warm-pink key above in front, a lilac rim behind, a pink haze

  const look = {
    key: new Vector3(0.2, 0.45, 0.9),
    keyColour: new Color(1.0, 0.93, 0.95),
    keyPower: 2.6,
    rim: new Vector3(-0.4, 0.5, -0.8),
    rimColour: new Color(0.9, 0.82, 1.0),
    rimPower: 2.0,
    sky: new Color(1.0, 0.82, 0.9),
    skyPower: 0.9,
    bounce: 1.0,
  };
  const u = { key: uniform(new Vector3()), keyColour: uniform(new Vector3()), sky: uniform(new Vector3()) };
  const sky = new Vector3();
  const setLight = () => {
    u.key.value.copy(look.key).normalize();
    u.keyColour.value.set(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower);
    sky.set(look.sky.r, look.sky.g, look.sky.b).multiplyScalar(look.skyPower);
    u.sky.value.copy(sky);
  };
  setLight();

  // ---- the haze, with bubbles: three layers of soft discs with bright rims, drifting up

  const bubbles = (): any => {
    const aspect = uniform(width / height);
    const uv = vec2(screenUV.x.mul(aspect), screenUV.y.oneMinus());
    // pink in the middle, peach on the right, lilac on the left, paler up
    let c: any = mix(vec3(0.95, 0.62, 0.86), vec3(1.0, 0.72, 0.66), smoothstep(0.1, 0.95, screenUV.x));
    c = mix(c, vec3(1.0, 0.86, 0.92), smoothstep(0.35, 1.1, uv.y).mul(0.6));
    for (const [scale, speed, amount] of [
      [5, 0.012, 0.35],
      [8, 0.02, 0.25],
      [3, 0.007, 0.3],
    ] as const) {
      const p = uv.mul(scale).add(vec2(0, env.time.mul(speed * scale)));
      const cell = floor(p);
      const f = fract(p).sub(0.5);
      const id = cell.x.add(cell.y.mul(57.0)).add(scale * 13);
      const there = hash(id).greaterThan(0.68);
      const off = vec2(hash(id.add(1)), hash(id.add(2))).sub(0.5).mul(0.5);
      const r = hash(id.add(3)).pow(2).mul(0.3).add(0.1);
      const dist = length(f.sub(off)).div(r);
      const disc = float(1).sub(smoothstep(0.82, 1.0, dist));
      const ring = smoothstep(0.6, 0.95, dist).mul(disc);
      const tint = mix(vec3(1, 1, 1), vec3(0.85, 0.95, 1.0), sin(dist.mul(9).add(hash(id.add(4)).mul(6))).mul(0.5).add(0.5));
      const glow = disc.mul(0.25).add(ring.mul(0.6)).mul(amount);
      c = mix(c, c.add(tint.mul(0.6)), glow.mul(select(there, float(1), float(0))));
    }
    return { colour: c, aspect };
  };
  const haze = bubbles();
  scene.backgroundNode = haze.colour;

  // ---- the balls

  const coat = createCoat(data, BALLS.length, { pile: true });
  coat.pile.occlusion.value = 0.55;
  coat.pile.shadow.value = 0.4;
  const faces = createFace({ key: u.key, keyColour: u.keyColour, sky: u.sky });
  const proxyScene = new Scene();
  const proxyGeometry = new SphereGeometry(1, 32, 16);
  const proxyMaterial = new MeshBasicNodeMaterial();
  const balls = BALLS.map((b, i) => {
    const c = new Color(b.colour);
    const creature = coat.spawn({
      colour: new Vector3(c.r, c.g, c.b),
      colour2: new Vector3(c.r, c.g, c.b),
      axis: new Vector3(0, 1, 0),
      patch: new Vector4(5, 6, 0, 1),
      fluff: new Vector3(1, 1, 1),
      pear: 0,
      seed: i * 37,
    });
    const body = creature.group;
    const face = faces.make();
    body.add(face.mesh);
    const stand = new Group();
    stand.position.fromArray(b.at);
    stand.add(body);
    scene.add(stand);
    // its stand-in for depth (the hairs write none): a sphere at its fur's reach
    const proxy = new Mesh(proxyGeometry, proxyMaterial);
    proxyScene.add(proxy);
    return { ...b, creature, body, stand, face, proxy, colour3: new Vector3(c.r, c.g, c.b), tilt: new Vector2((i * 0.37) % 0.3 - 0.15, (i * 0.61) % 0.3 - 0.15) };
  });

  // ---- each frame: where the neighbours are to each, and the lamps it is lit by

  const inverse = new Matrix4();
  const tmp = new Vector3();
  const centre = (b: (typeof balls)[number]) => b.body.getWorldPosition(new Vector3());
  const neighbours = () => {
    const at = balls.map(centre);
    balls.forEach((b, i) => {
      inverse.copy(b.body.matrixWorld).invert();
      const s = b.size;
      const order = balls
        .map((o, j) => ({ j, d: at[i].distanceTo(at[j]) }))
        .filter((o) => o.j !== i)
        .sort((a, c) => a.d - c.d)
        .slice(0, NEAR);
      order.forEach(({ j }, k) => {
        tmp.copy(at[j]).applyMatrix4(inverse);
        // pressed out of its body (a little beyond its skin), shaded by its fur's whole reach
        b.creature.state.near[k].set(tmp.x, tmp.y, tmp.z, (balls[j].size * 1.03) / s);
        b.creature.state.shade[k].set(tmp.x, tmp.y, tmp.z, (balls[j].size * 1.18) / s);
      });
    });
    return at;
  };
  const lampsOf = (i: number, at: Vector3[]) => {
    const key = { dir: look.key.clone().normalize(), colour: new Vector3(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower) };
    const rim = { dir: look.rim.clone().normalize(), colour: new Vector3(look.rimColour.r, look.rimColour.g, look.rimColour.b).multiplyScalar(look.rimPower) };
    const out = [key, rim];
    // the two nearest throw back their colour: as much as they fill of its sky, as lit as a white wall in the haze
    const near = balls
      .map((o, j) => ({ j, d: at[i].distanceTo(at[j]) }))
      .filter((o) => o.j !== i)
      .sort((a, c) => a.d - c.d)
      .slice(0, 2);
    for (const { j, d } of near) {
      const fill = Math.min(1, ((balls[j].size * 1.2) / d) ** 2);
      const bright = look.skyPower + look.keyPower * 0.35;
      out.push({ dir: at[j].clone().sub(at[i]).normalize(), colour: balls[j].colour3.clone().multiplyScalar(fill * bright * look.bounce) });
    }
    return out;
  };

  // ---- post: depth of field from the stand-ins, a little bloom

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const hdr = scenePass.getTextureNode("output");
  const proxyPass = pass(proxyScene, camera);
  const focus = uniform(18.5);
  const autoFocus = { on: true };
  const focal = uniform(6);
  const bokeh = uniform(QUERY.has("sharp") ? 0 : 2.0);
  const blurred: any = dof(hdr, proxyPass.getViewZNode(), focus, focal, bokeh);
  const glow = bloom(blurred, 0.25, 0.5, 1.6);
  pipeline.outputNode = vec4(blurred.rgb.add(glow.rgb), 1);

  // ---- panel

  const gui = new GUI();
  if (QUERY.has("clean")) gui.hide();
  const lf = gui.addFolder("light");
  lf.add(look, "keyPower", 0, 5).name("key").onChange(setLight);
  lf.add(look, "rimPower", 0, 5).name("rim");
  lf.add(look, "skyPower", 0, 2).name("haze").onChange(setLight);
  lf.add(look, "bounce", 0, 2).name("colour off neighbours");
  lf.add(renderer, "toneMappingExposure", 0.3, 3).name("exposure");
  const pf = gui.addFolder("pile");
  pf.add(coat.pile.occlusion, "value", 0, 2).name("occlusion");
  pf.add(coat.pile.shadow, "value", 0, 1).name("shadow (key's share)");
  pf.add(coat.pile.soft, "value", 0.02, 0.6).name("shadow softness");
  const df = gui.addFolder("lens");
  df.add(autoFocus, "on").name("focus on the top ball");
  df.add(focus, "value", 5, 30).name("focus");
  df.add(focal, "value", 0.5, 10).name("sharp depth");
  df.add(bokeh, "value", 0, 8).name("bokeh");
  const ff = gui.addFolder("faces");
  ff.add(faces.look.fuzz, "value", 0, 0.03).name("fuzzy edges");
  gui.close();
  (window as any).pile = { coat, balls, look, camera, controls, focus };

  // ---- run

  const size = new Vector2();
  const still = QUERY.has("still");
  let frame = 0;
  wrap.render = ({ time }) => {
    const t = still ? 0 : time / 1000;
    env.time.value = t;
    for (const [i, b] of balls.entries()) {
      // a giggle: quick small bounces in bouts, the mouth opening with them; between bouts a smile
      const bout = Math.max(0, Math.sin(t * 0.45 * b.giggle + i * 1.7));
      const shake = Math.sin(t * 11 * (0.9 + 0.2 * b.giggle) + i) * bout;
      const breath = Math.sin(t * 1.4 + i);
      const squash = 0.02 * breath + 0.035 * shake;
      b.stand.scale.setScalar(b.size);
      b.body.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);
      b.body.position.y = -squash * 0.9;
      // facing the eye, tipped a little each its own way, rocking as it laughs
      b.stand.lookAt(camera.position);
      b.stand.rotateX(b.tilt.x - 0.08);
      b.stand.rotateY(b.tilt.y);
      b.stand.rotateZ(0.05 * Math.sin(t * 0.7 + i) + 0.04 * shake);
      const expression: Expression = {
        eyes: b.eyes ?? 0,
        mouth: 0.55 + 0.45 * bout * Math.abs(Math.sin(t * 11 + i)),
        blush: 1,
        squeeze: bout,
      };
      b.face.set(expression);
      b.proxy.position.copy(b.stand.position);
      b.proxy.scale.setScalar(b.size * 1.18);
    }
    scene.updateMatrixWorld();
    const at = neighbours();
    // focus on the top ball (its front), along the way the camera looks
    if (autoFocus.on) {
      camera.getWorldDirection(tmp);
      focus.value = at[0].clone().sub(camera.position).dot(tmp) - balls[0].size;
    }
    controls.update();
    renderer.getDrawingBufferSize(size);
    for (const b of balls) coat.frame(b.creature, camera, size);
    // light: all of them at first, then three a frame (light changes slowly)
    const each = frame < 2 ? balls.length : 3;
    for (let k = 0; k < each; k++) {
      const i = (frame * 3 + k) % balls.length;
      const lamps = lampsOf(i, at);
      coat.light(renderer, balls[i].creature, lamps, sky);
    }
    frame++;
    pipeline.render();
  };
  wrap.resize = ({ width, height }) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    frameFor(width / height);
    controls.update();
    haze.aspect.value = width / height;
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
  duration: 20_000,
};
ssam(sketch, settings);
