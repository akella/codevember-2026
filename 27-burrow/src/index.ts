/**
 * Burrow: a ball of white fluff with pink stalks, every hair drawn and lit by small networks that learnt its light
 * from Cycles (bake/, the pipeline of christmasxp's creatures and spitevember/20-cocoon).
 *
 * This first page is the creature alone in a pink studio, to judge it by.
 *   ?orbit  turn the camera by hand (on by default)
 */
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import {
  cameraPosition,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  normalWorld,
  pass,
  positionGeometry,
  positionWorld,
  pow,
  screenUV,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import {
  AgXToneMapping,
  NeutralToneMapping,
  CatmullRomCurve3,
  Color,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RenderPipeline,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { createCoat } from "./creature/fur";
import { load } from "./creature/load";
import { env } from "./env";

const QUERY = new URLSearchParams(location.search);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }

  const renderer = new WebGPURenderer({ canvas, antialias: pixelRatio < 2 });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = QUERY.get("tone") === "agx" ? AgXToneMapping : NeutralToneMapping;
  renderer.toneMappingExposure = 1.12;
  await renderer.init();

  const camera = new PerspectiveCamera(28, width / height, 0.1, 200);
  camera.position.set(0.4, 0.55, 8.6);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.42, 0);
  controls.enableDamping = true;
  // ?view=front: where Cycles' look picture of that name was taken from (bake/fluff.py SHOTS), to compare
  const SHOTS: Record<string, [number[], number, number[]]> = {
    front: [[0, 0.1, 1], 9.0, [0, 0.45, 0]],
    three: [[0.55, 0.16, 1], 9.0, [0, 0.45, 0]],
    face: [[0.1, 0.05, 1], 4.6, [0, -0.05, 0.4]],
    rim: [[-0.7, 0.12, -0.45], 9.0, [0, 0.45, 0]],
  };
  const shot = SHOTS[QUERY.get("view") ?? ""];
  if (shot) {
    const [way, r, at] = shot;
    controls.target.fromArray(at);
    camera.position.fromArray(way).normalize().multiplyScalar(r).add(controls.target);
  }
  const still = QUERY.has("still");
  controls.update();

  const scene = new Scene();
  const data = await load(new URLSearchParams(location.search).get("subject") ?? "fluff");
  const { head } = data;
  const GROUND = head.ground;

  // ---- light: a soft warm-white key high behind on the left, a rosy fill in front, a pink haze all round

  // Lamp strengths in the bake's units: a training softbox (900 W, 3 m, 9 m off) is 1, and a lamp of P watts at
  // d metres is P / 900 * (9 / d)^2 of it. These are bake/fluff.py's look lights: "studio" its first, "ref" (as the
  // reference: a smaller, harder key further behind, little fill, a deep pink room) LOOK=ref.
  const LOOKS = {
    studio: { key: [-0.55, 0.75, -0.55], keyPower: 2.34, fillPower: 0.38, sky: [1.0, 0.84, 0.88], skyPower: 0.9, floor: [0.93, 0.66, 0.74],
      hazeLow: [0.96, 0.78, 0.84], hazeHigh: [1.0, 0.93, 0.95] },
    ref: { key: [-0.45, 0.62, -0.75], keyPower: 3.42, fillPower: 0.24, sky: [1.0, 0.66, 0.78], skyPower: 0.75, floor: [0.95, 0.48, 0.62],
      hazeLow: [1.0, 0.62, 0.74], hazeHigh: [0.9, 0.93, 0.95] },
  };
  const chosen = LOOKS[(QUERY.get("light") as keyof typeof LOOKS) ?? "ref"] ?? LOOKS.ref;
  const look = {
    key: new Vector3(...(chosen.key as [number, number, number])),
    keyColour: new Color(1.0, 0.96, 0.95),
    keyPower: chosen.keyPower,
    fill: new Vector3(0.45, 0.25, 1.0),
    fillColour: new Color(1.0, 0.8, 0.86),
    fillPower: chosen.fillPower,
    sky: new Color(...(chosen.sky as [number, number, number])),
    skyPower: chosen.skyPower,
  };
  const lamps = [
    { dir: new Vector3(), colour: new Vector3() },
    { dir: new Vector3(), colour: new Vector3() },
  ];
  const sky = new Vector3();
  const u = {
    key: uniform(new Vector3()),
    keyColour: uniform(new Vector3()),
    fill: uniform(new Vector3()),
    fillColour: uniform(new Vector3()),
    sky: uniform(new Vector3()),
  };
  const setLight = () => {
    lamps[0].dir.copy(look.key).normalize();
    lamps[0].colour.set(look.keyColour.r, look.keyColour.g, look.keyColour.b).multiplyScalar(look.keyPower);
    lamps[1].dir.copy(look.fill).normalize();
    lamps[1].colour.set(look.fillColour.r, look.fillColour.g, look.fillColour.b).multiplyScalar(look.fillPower);
    sky.set(look.sky.r, look.sky.g, look.sky.b).multiplyScalar(look.skyPower);
    u.key.value.copy(lamps[0].dir);
    u.keyColour.value.copy(lamps[0].colour);
    u.fill.value.copy(lamps[1].dir);
    u.fillColour.value.copy(lamps[1].colour);
    u.sky.value.copy(sky);
  };
  setLight();

  // ---- the studio: a pink floor fading into a pale haze

  const floorColour = uniform(new Vector3(...(chosen.floor as [number, number, number])));
  const floor = new Mesh(new PlaneGeometry(200, 200), new MeshBasicNodeMaterial());
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = GROUND;
  {
    const m = floor.material as MeshBasicNodeMaterial;
    const r = length(positionWorld.xz);
    // under the fluff: its shade, soft, a little towards the side away from the key
    const off = positionWorld.xz.add(vec3(u.key).xz.mul(0.9));
    const contact = float(1).sub(exp(length(off).div(1.35).pow(2).negate()).mul(0.5)).mul(
      float(1).sub(exp(r.div(1.0).pow(2).negate()).mul(0.45)),
    );
    const lit = u.sky.mul(1.15).add(u.keyColour.mul(max(u.key.y, 0))).add(u.fillColour.mul(max(u.fill.y, 0)));
    const surface = floorColour.mul(lit).mul(contact).mul(0.95);
    // far off it goes into the haze
    const haze = smoothstep(4, 26, length(positionWorld.sub(cameraPosition)));
    m.colorNode = mix(surface, hazeColour(), haze);
  }
  scene.add(floor);
  function hazeColour(): any {
    // pale, a little brighter up and on the key's side
    const up = screenUV.y.oneMinus();
    const [l, h] = [chosen.hazeLow, chosen.hazeHigh];
    return mix(vec3(l[0], l[1], l[2]), vec3(h[0], h[1], h[2]), smoothstep(0.25, 1.0, up)).mul(
      float(0.9).add(screenUV.x.oneMinus().mul(0.18)),
    );
  }
  scene.backgroundNode = hazeColour();

  // ---- the creature

  const coat = createCoat(data, 1);
  const creature = coat.spawn({
    colour: new Vector3(1, 1, 1),
    colour2: new Vector3(1, 1, 1),
    axis: new Vector3(0, 1, 0),
    patch: new Vector4(5, 6, 0, 1),
    fluff: new Vector3(1, 1, 1),
    pear: 0,
    seed: 0,
  });
  const body = creature.group;
  const stand = new Group();
  stand.add(body);
  scene.add(stand);

  // eyes: glossy dark beads with a deep red iris, showing the key, the fill and the pink room
  const FORWARD = new Vector3(0, 0, 1);
  const V = normalize(cameraPosition.sub(positionWorld));
  const glint = (L: any, colour: any, tight: number) =>
    colour.mul(pow(max(dot(normalWorld, normalize(L.add(V))), 0), tight));
  const eyeMaterial = new MeshBasicNodeMaterial();
  {
    const z = positionGeometry.z; // 1 at the middle of its front
    const iris = vec3(0.065, 0.014, 0.02);
    const base = mix(
      mix(iris.mul(0.3), iris, smoothstep(0.35, 0.72, z)),
      vec3(0.006, 0.003, 0.004),
      smoothstep(0.86, 0.9, z),
    );
    const facing = max(dot(normalWorld, V), 0);
    const fresnel = float(0.03).add(pow(float(1).sub(facing), 5).mul(0.5));
    // what the bead mirrors: the haze, brighter above, darker below where the fluff is
    const R = normalize(V.negate().reflect(normalWorld));
    const room = mix(vec3(0.3, 0.2, 0.23), vec3(1.0, 0.9, 0.93), smoothstep(-0.1, 0.8, R.y)).mul(u.sky);
    eyeMaterial.colorNode = base
      .mul(u.sky.add(u.keyColour.mul(0.3)))
      .add(room.mul(fresnel))
      .add(glint(u.key, u.keyColour, 900).mul(30))
      .add(glint(u.fill, u.fillColour, 500).mul(12));
  }
  const partMaterial = (colour: number[]) => {
    const m = new MeshBasicNodeMaterial();
    const lambert = (L: any) => max(dot(normalWorld, L).add(0.3).div(1.3), 0);
    m.colorNode = vec3(colour[0], colour[1], colour[2])
      .mul(u.sky.mul(1.2).add(u.keyColour.mul(lambert(u.key))).add(u.fillColour.mul(lambert(u.fill))))
      .add(glint(u.fill, u.fillColour, 80).mul(0.15));
    return m;
  };
  const ball = new SphereGeometry(1, 48, 24);
  const eyes: Mesh[] = [];
  for (const part of head.parts ?? []) {
    const isEye = part.kind === "eye";
    const m = new Mesh(ball, isEye ? eyeMaterial : partMaterial(part.colour));
    m.position.fromArray(part.at);
    m.quaternion.setFromUnitVectors(FORWARD, new Vector3().fromArray(part.way).normalize());
    m.scale.set(part.radius, part.radius, part.radius * part.flat);
    body.add(m);
    if (isEye) eyes.push(m);
  }
  if (head.mouth) {
    const curve = new CatmullRomCurve3(head.mouth.map((p) => new Vector3().fromArray(p)));
    body.add(new Mesh(new TubeGeometry(curve, 48, 0.0075, 6), partMaterial([0.04, 0.02, 0.02])));
  }

  // ---- post: a little bloom, then AgX

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const hdr = scenePass.getTextureNode("output");
  // (only what is brighter than the white room: glints in the eyes, the lit rim)
  const glow = bloom(hdr, QUERY.get("bloom") === "0" ? 0 : 0.35, 0.5, 2.2);
  pipeline.outputNode = vec4(hdr.rgb.add(glow.rgb), 1);

  // ---- panel

  const gui = new GUI();
  if (QUERY.has("clean")) gui.hide();
  coat.uniforms.blush.value.set(1, 0.74, 0.8);
  const lightFolder = gui.addFolder("light");
  lightFolder.add(look, "keyPower", 0, 4).name("key").onChange(setLight);
  lightFolder.add(look, "fillPower", 0, 2).name("fill").onChange(setLight);
  lightFolder.add(look, "skyPower", 0, 2).name("haze").onChange(setLight);
  lightFolder.add(renderer, "toneMappingExposure", 0.2, 3).name("exposure");
  const coatFolder = gui.addFolder("coat");
  coatFolder.add(coat.uniforms.gain, "value", 0.2, 3).name("gain");
  coatFolder.add(coat.uniforms.crisp, "value", 0, 1).name("hair to hair");
  coatFolder.add(coat.uniforms.rootShade, "value", 0, 1).name("darker roots");
  coatFolder.add(coat.uniforms.cover, "value", 0.2, 1).name("hair opacity");
  coatFolder.add(coat.breeze.amp, "value", 0, 0.3).name("breeze");
  coatFolder.addColor({ blush: "#ffbdcc" }, "blush").onChange((c: string) => {
    const col = new Color(c);
    coat.uniforms.blush.value.set(col.r, col.g, col.b);
  });
  coatFolder.add(coat.uniforms.blushFrom, "value", 0.85, 0.99).name("blush reach (lower = wider)");
  gui.close();
  (window as any).burrow = { coat, creature, look, setLight, camera, controls };

  // ---- each frame

  const size = new Vector2();
  wrap.render = ({ time }) => {
    const t = still ? 0 : time / 1000;
    env.time.value = t;
    // it breathes, and looks about a little
    const breath = Math.sin(t * 1.6);
    stand.position.y = 0;
    body.scale.set(1 + 0.012 * breath, 1 - 0.014 * breath, 1 + 0.012 * breath);
    body.position.y = GROUND * 0.014 * breath; // (its base stays on the floor)
    stand.rotation.y = 0.18 * Math.sin(t * 0.37) + 0.06 * Math.sin(t * 1.13);
    stand.rotation.x = 0.03 * Math.sin(t * 0.53);
    // a blink now and then
    const blinkPhase = (t % 4.3) / 4.3;
    const lid = blinkPhase > 0.96 ? Math.sin(((blinkPhase - 0.96) / 0.04) * Math.PI) : 0;
    for (const e of eyes) e.scale.y = (head.parts!.find((p) => p.kind === "eye")!.radius) * (1 - 0.85 * lid);

    controls.update();
    renderer.getDrawingBufferSize(size);
    coat.frame(creature, camera, size);
    coat.light(renderer, creature, lamps, sky);
    pipeline.render();
  };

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

// no playFps: ssam's frame limiter drops frames on a 120 Hz display
const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 20_000,
};

ssam(sketch, settings);
