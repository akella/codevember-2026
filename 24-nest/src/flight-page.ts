// Nest as frozen trajectories (flight.html): the scene of index.ts, but every strand of the nest is the frozen path
// of a bird. Their tips come alive, the nest unravels into a vortex above the hazel and winds itself back
// (src/flight.ts). The cycle loops exactly.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { ao } from "three/examples/jsm/tsl/display/GTAONode.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { Fn, abs, asin, atan, clamp, convertToTexture, dot, exp, float, hash, length, log2, mat3, max, mix, mrt, output, pass, pow, positionWorldDirection, screenCoordinate, screenUV, select, sRGBTransferOETF, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { LinearFilter, PerspectiveCamera, Quaternion, RenderPipeline, Scene, TextureLoader, Vector3, WebGPURenderer } from "three/webgpu";
import { createHazel, loadHazel } from "./hazel.ts";
import { lens } from "./lens.ts";
import type { Pano } from "./look.ts";
import { createLook } from "./look.ts";
import { createFlight } from "./flight.ts";
import { createNest, loadNest } from "./nest.ts";
import { createCasterMap, createLeafMap, createSolidMap, loadCasters } from "./sun.ts";

declare global {
  interface Window {
    __nest: unknown;
  }
}

const EYE = new Vector3(0, -0.42, 0.36),
  AT = new Vector3(0, 0.03, -0.01);
const LENS = 0.035,
  SENSOR = 0.036;

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const q = new URLSearchParams(location.search);
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  await renderer.init();

  const [nd, hd, cast, pano, panoTex] = await Promise.all([
    loadNest(),
    loadHazel(),
    loadCasters("casters.bin"),
    fetch("pano.json").then((r) => r.json() as Promise<Pano>),
    new TextureLoader().loadAsync("pano.webp"),
  ]);
  panoTex.flipY = false;
  panoTex.generateMipmaps = false;
  panoTex.minFilter = LinearFilter;
  panoTex.needsUpdate = true;

  const look = createLook(pano);
  const flight = createFlight(nd);
  const nest = createNest(nd, look.sun.dir, flight.motion);
  const hazel = createHazel(hd);

  // the sun's maps: the leaves (deep opacity), the bark (depth), the nest alone (depth, fine)
  const wide = new Vector3(0, 0.1, -0.35);
  const leafMap = createLeafMap(look.U.sunDir, hazel.leafParts, wide, 1.3, 3, 2048);
  const barkMap = createSolidMap(look.U.sunDir, hazel.barkParts, wide, 1.3, 3, 2048, 0.004, false);
  // the nest's map holds the vortex too
  const NEST_REACH = 0.42;
  const nestMap = createSolidMap(look.U.sunDir, nest.shadowParts, new Vector3(0, 0, 0.12), NEST_REACH, 1.2, 2048, 0.0005);
  nest.U.texel.value = (2 * NEST_REACH) / 2048;
  // the thicket and saplings behind, in the sun's way: a leaf card lets by about two thirds (half of it is gap)
  const casterMap = createCasterMap(look.U.sunDir, [
    { geometry: cast.leaf, keeps: 0.35 },
    { geometry: cast.bark, keeps: 4 },
  ], wide, 1.3, 1024, 0.05);
  const dbg = q.get("only");
  if (dbg === "cast") look.setVisibility((p) => casterMap.shade(p, leafMap.takes), () => vec3(1));
  else if (dbg === "leafsun") look.setVisibility((p, own) => leafMap.through(p, own), () => vec3(1));
  else look.setVisibility(
    (p, own) => leafMap.through(p, own).mul(barkMap.lit(p)).mul(nestMap.lit(p)).mul(casterMap.shade(p, leafMap.takes)),
    (p, own) => leafMap.around(p, 0.06, own),
  );

  const scene = new Scene();
  const { strands, core } = nest.meshes(look);
  const { leaves, bark } = hazel.meshes(look);
  scene.add(strands, core, leaves, bark);
  const hide = (q.get("hide") ?? "").split(",");
  strands.visible = !hide.includes("strands");
  core.visible = !hide.includes("core");
  leaves.visible = !hide.includes("leaves");
  bark.visible = !hide.includes("bark");

  // the far wood and haze: linear radiance, log-encoded (pano_web.py)
  const panoAt = (d: Node<"vec3">) => {
    const lon = atan(d.x, d.y);
    const lat = asin(clamp(d.z, -1, 1));
    const y = texture(panoTex, vec2(lon.div(Math.PI * 2).add(0.5), float(0.5).sub(lat.div(Math.PI)))).rgb;
    return exp(y.mul(Math.log1p(pano.k / pano.x0))).sub(1).mul(pano.x0);
  };
  scene.backgroundNode = panoAt(positionWorldDirection);

  const camera = new PerspectiveCamera(50, width / height, 0.01, 200);
  camera.up.set(0, 0, 1);
  camera.position.copy(EYE);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(AT);
  controls.enableDamping = true;
  controls.minDistance = 0.15;
  controls.maxDistance = 2.5;
  controls.update();

  const stats = new Stats();
  if (!q.has("clean")) document.body.appendChild(stats.dom);

  const state = {
    sunElevation: 24,
    sunAzimuth: 12,
    sun: 9,
    exposure: 0.8,
    contrast: 1.2, // AgX "Medium High Contrast"
    ambient: 0.5,
    shade: 0.25,
    leafBack: 0.3,
    nestAmbient: 0.9,
    nestGloss: 2.5,
    leafDensity: 1,
    occlusion: 1,
    fstop: 2.8,
    fog: 0.16,
    bloom: 0.2,
    grade: 1,
    time: 0, // seconds into the cycle
    play: true,
    rest: 3,
    spread: 4,
    flight: 10,
    speed: 0.32,
    ringR: 0.24,
    ringH: 0.26,
    thick: 0.09,
    wind: 2,
    flocks: 4,
    band: 0.015,
    strays: 0.03,
    flutter: 0.012,
    follow: true, // the camera draws back while they fly
  };
  const U = {
    exposure: uniform(Math.pow(2, state.exposure)),
    contrast: uniform(state.contrast),
    occlusion: uniform(1),
    cocK: uniform(10), // blur radius in pixels for a thing at infinity
    focus: uniform(0.58),
    most: uniform(24),
    grade: uniform(1),
    warm: uniform(new Vector3(1.04, 0.97, 0.88)), // white balance before AgX, towards Blender's
    frame: uniform(0),
  };

  // ---- the picture: sun-lit + occluded ambient, lens, bloom, AgX, the grade of blender/grade.py
  const scenePass = pass(scene, camera, { samples: 4 });
  scenePass.setMRT(mrt({ output, amb: vec4(0) }));
  const lit = scenePass.getTextureNode("output");
  const amb = scenePass.getTextureNode("amb");
  const depth = scenePass.getTextureNode("depth");
  const viewZ = scenePass.getViewZNode();
  const gtao = ao(depth, null as unknown as Node, camera);
  gtao.resolutionScale = 0.5;
  gtao.radius.value = 0.04;
  gtao.thickness.value = 0.5;
  gtao.samples.value = 8;
  const occl = mix(float(1), gtao.getTextureNode().sample(screenUV).r, U.occlusion);
  const hdr = lit.rgb.add(amb.rgb.mul(occl));
  const z = viewZ.negate();
  const coc = U.cocK.mul(z.sub(U.focus)).div(max(z, 1e-3)) as Node<"float">;
  const sharp = lens(hdr, coc, U.most, 64);
  const glow = bloom(convertToTexture(sharp), state.bloom, 0.6, 1.0);
  const withGlow = sharp.rgb.add(glow.rgb).mul(U.warm);

  // AgX with a look: contrast about mid grey in its log space, before the curve
  const agx = Fn(([c]: [Node<"vec3">]) => {
    const inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    const toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.088), vec3(0.0433, 0.0113, 0.8956));
    const fromRec2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
    const lo = -12.47393,
      hi = 4.026069;
    let x = inset.mul(toRec2020.mul(c.mul(U.exposure)));
    x = clamp(log2(max(x, vec3(1e-10))).sub(lo).div(hi - lo), 0, 1);
    const grey = (Math.log2(0.18) - lo) / (hi - lo);
    x = clamp(x.sub(grey).mul(U.contrast).add(grey), 0, 1);
    // the AgX sigmoid (polynomial fit)
    const x2 = x.mul(x),
      x4 = x2.mul(x2);
    const curve = x4
      .mul(x2)
      .mul(15.5)
      .sub(x4.mul(x).mul(40.14))
      .add(x4.mul(31.96))
      .sub(x2.mul(x).mul(6.868))
      .add(x2.mul(0.4298))
      .add(x.mul(0.1191))
      .sub(0.00232);
    const y = pow(max(vec3(0), outset.mul(curve)), vec3(2.2));
    return clamp(fromRec2020.mul(y), 0, 1);
  });
  const finish = Fn(() => {
    let a = (sRGBTransferOETF(agx(withGlow) as Node<"vec3">) as Node<"vec3">).toVar() as Node<"vec3">;
    const k = U.grade;
    const L = dot(a, vec3(0.2126, 0.7152, 0.0722));
    const t = clamp(L.mul(1.6), 0, 1);
    a = a.mul(pow(mix(vec3(0.93, 1, 1.02), vec3(1.06, 1, 0.88), t), vec3(k)));
    a = clamp(a, 0, 1);
    a = a.sub(a.sub(a.mul(a)).mul(a.mul(2).sub(1)).mul(k.mul(0.12)));
    const r = length(screenUV.sub(0.5).mul(2));
    a = a.mul(float(1).sub(k.mul(0.28).mul(pow(clamp(r.sub(0.45), 0, 1), 1.6))));
    const n = hash(screenCoordinate.xy.add(vec2(U.frame.mul(17.13), U.frame.mul(3.7))).dot(vec2(1, 4096)))
      .add(hash(screenCoordinate.yx.add(U.frame).dot(vec2(1, 4093))))
      .sub(1);
    a = a.add(n.mul(k).mul(0.012).mul(float(0.5).add(L.oneMinus().mul(0.5))));
    return vec4(clamp(a, 0, 1), 1);
  });
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const only = q.get("only");
  look.U.debug.value = only === "sun" || only === "cast" || only === "leafsun" ? 1 : only === "open" ? 2 : 0;
  pipeline.outputNode =
    only === "raw" ? vec4(lit.rgb, 1) : only === "lit" || only === "sun" || only === "open" || only === "cast" || only === "leafsun" ? vec4(sRGBTransferOETF(lit.rgb) as Node<"vec3">, 1) : only === "amb" ? vec4(sRGBTransferOETF(amb.rgb) as Node<"vec3">, 1) : only === "ao" ? vec4(vec3(occl), 1) : only === "coc" ? vec4(clamp(coc.div(U.most), 0, 1), clamp(coc.div(U.most).negate(), 0, 1), 0, 1) : only === "sharp" ? vec4(sRGBTransferOETF(agx(hdr) as Node<"vec3">) as Node<"vec3">, 1) : finish();

  // ---- the camera: at rest the shot of index.ts, drawn back and up while the birds are out
  const restAt = AT.clone(),
    restEye = EYE.clone();
  const wideAt = new Vector3(0, 0.05, 0.2),
    wideEye = new Vector3(0, -0.72, 0.58);
  let out = 0; // smoothed share of birds away
  // the person's own turn and zoom of the view, kept as the shot moves under it
  const userTurn = new Quaternion();
  let userZoom = 1;
  const shotNow = { at: restAt.clone(), eye: restEye.clone() };
  const applyCamera = (k: number) => {
    // what the person did since the last frame
    const off = camera.position.clone().sub(controls.target);
    const base = shotNow.eye.clone().sub(shotNow.at).applyQuaternion(userTurn).multiplyScalar(userZoom);
    userTurn.premultiply(new Quaternion().setFromUnitVectors(base.clone().normalize(), off.clone().normalize()));
    userZoom *= off.length() / base.length();
    const e = k * k * (3 - 2 * k);
    shotNow.at.copy(restAt).lerp(wideAt, e);
    shotNow.eye.copy(restEye).lerp(wideEye, e);
    controls.target.copy(shotNow.at);
    camera.position.copy(shotNow.eye).sub(shotNow.at).applyQuaternion(userTurn).multiplyScalar(userZoom).add(shotNow.at);
  };

  let flightDirty = true;
  const applyFlight = () => {
    flight.U.rest.value = state.rest;
    flight.U.spread.value = state.spread;
    flight.U.flight.value = state.flight;
    flight.U.speed.value = state.speed;
    flight.U.ringR.value = state.ringR;
    flight.U.ringH.value = state.ringH;
    flight.U.thick.value = state.thick;
    flight.U.wind.value = state.wind;
    flight.U.flutter.value = state.flutter;
    flight.U.flocks.value = state.flocks;
    flight.U.band.value = state.band;
    flight.U.strays.value = state.strays;
    flightDirty = true;
    sunDirty = true;
  };

  let sunDirty = true,
    lightDirty = true;
  const applyLook = () => {
    look.setSun(state.sunElevation, state.sunAzimuth);
    look.U.sunE.value.setRGB(1, 0.72, 0.42).multiplyScalar(state.sun);
    look.U.ambient.value = state.ambient;
    look.U.shade.value = state.shade;
    look.U.leafBack.value = state.leafBack;
    look.U.nestAmbient.value = state.nestAmbient;
    look.U.nestGloss.value = state.nestGloss;
    leafMap.takes.value.set(1.8, 1.1, 3.0).multiplyScalar(state.leafDensity);
    look.U.fogDensity.value = state.fog;
    U.exposure.value = Math.pow(2, state.exposure);
    U.contrast.value = state.contrast;
    U.occlusion.value = state.occlusion;
    U.grade.value = state.grade;
    glow.strength.value = state.bloom;
    sunDirty = true;
    lightDirty = true;
  };
  applyLook();
  applyFlight();

  // the lens: thin lens of 35 mm at f/fstop on a 36 mm sensor across the short side, focused on the nest
  const setLens = (w: number, h: number) => {
    const aspect = w / h;
    const halfShort = Math.atan(SENSOR / 2 / LENS);
    camera.fov = (2 * (aspect >= 1 ? halfShort : Math.atan(Math.tan(halfShort) / aspect)) * 180) / Math.PI;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const H = h * renderer.getPixelRatio();
    nest.U.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / H;
  };
  const setFocus = () => {
    // on the nest at rest, on the ring's near side while they fly
    const ringNear = new Vector3(0, -state.ringR * 0.6, state.ringH + 0.05);
    const s = camera.position.distanceTo(new Vector3(0, 0, 0).lerp(ringNear, out));
    U.focus.value = s;
    const A = LENS / state.fstop;
    const short = Math.min(renderer.domElement.width, renderer.domElement.height);
    U.cocK.value = ((A * LENS) / Math.max(s - LENS, 1e-3) / SENSOR) * short * 0.5;
    // nearer than the focus a thing blurs more than at infinity: allow two and a half times that
    U.most.value = Math.min(U.cocK.value * 2.5, 48);
  };
  setLens(width, height);

  const gui = new GUI({ title: "nest" });
  if (q.has("clean")) gui.hide();
  const light = gui.addFolder("light");
  light.add(state, "sunElevation", 2, 80, 0.5).name("sun elevation").onChange(applyLook);
  light.add(state, "sunAzimuth", -180, 180, 0.5).name("sun azimuth").onChange(applyLook);
  light.add(state, "sun", 0, 20, 0.1).onChange(applyLook);
  light.add(state, "ambient", 0, 3, 0.01).onChange(applyLook);
  light.add(state, "shade", 0, 1, 0.01).name("ambient deep in the bush").onChange(applyLook);
  light.add(state, "leafBack", 0, 1, 0.01).name("haze through leaves").onChange(applyLook);
  light.add(state, "nestAmbient", 0, 4, 0.01).name("ambient on the nest").onChange(applyLook);
  light.add(state, "nestGloss", 0, 6, 0.01).name("gloss on the nest").onChange(applyLook);
  light.add(state, "occlusion", 0, 1, 0.01).onChange(applyLook);
  light.add(state, "leafDensity", 0.2, 4, 0.01).name("leaf density").onChange(applyLook);
  light.add(state, "fog", 0, 1, 0.01).onChange(applyLook);
  const pic = gui.addFolder("picture");
  pic.add(state, "exposure", -3, 3, 0.05).onChange(applyLook);
  pic.add(state, "contrast", 0.8, 1.6, 0.01).onChange(applyLook);
  pic.add(state, "fstop", 1, 22, 0.1).name("f-stop");
  pic.add(state, "bloom", 0, 1, 0.01).onChange(applyLook);
  pic.add(state, "grade", 0, 1, 0.01).onChange(applyLook);
  const fl = gui.addFolder("flight");
  const timeCtl = fl.add(state, "time", 0, 60, 0.01).name("time (s)").onChange(() => (sunDirty = true));
  fl.add(state, "play");
  const cyc = () => timeCtl.max(flight.cycle()).updateDisplay();
  fl.add(state, "rest", 0, 10, 0.1).name("seconds at rest").onChange(() => (applyFlight(), cyc()));
  fl.add(state, "spread", 0, 10, 0.1).name("seconds leaving").onChange(() => (applyFlight(), cyc()));
  fl.add(state, "flight", 2, 30, 0.1).name("seconds away").onChange(() => (applyFlight(), cyc()));
  fl.add(state, "speed", 0.05, 1, 0.01).name("speed (m/s)").onChange(applyFlight);
  fl.add(state, "ringR", 0.05, 0.5, 0.005).name("ring radius").onChange(applyFlight);
  fl.add(state, "ringH", 0, 0.5, 0.005).name("ring height").onChange(applyFlight);
  fl.add(state, "thick", 0, 0.2, 0.002).name("ring core").onChange(applyFlight);
  fl.add(state, "wind", -4, 4, 1).name("winding").onChange(applyFlight);
  fl.add(state, "flutter", 0, 0.05, 0.001).onChange(applyFlight);
  fl.add(state, "flocks", 1, 40, 1).onChange(applyFlight);
  fl.add(state, "band", 0, 0.1, 0.001).name("stream width").onChange(applyFlight);
  fl.add(state, "strays", 0, 1, 0.01).onChange(applyFlight);
  fl.add(state, "follow").name("camera follows");
  cyc();

  window.__nest = { state, look, U, flight, applyLook: () => (applyLook(), applyFlight()), camera, controls, frame: 0 };
  const api = window.__nest as { frame: number };

  let last = performance.now();
  wrap.render = () => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (flightDirty) {
      flight.measure(renderer);
      flightDirty = false;
    }
    if (state.play) {
      state.time = (state.time + dt) % flight.cycle();
      timeCtl.updateDisplay();
    }
    flight.U.time.value = state.time;
    const away = flight.airborne(state.time);
    if (away > 0 || state.play) sunDirty = true;
    out += ((state.follow ? Math.min(1, away * 3) : 0) - out) * Math.min(1, dt * 1.5);
    if (api.frame < 2) out = state.follow ? Math.min(1, away * 3) : 0;
    applyCamera(out);
    controls.update();
    setFocus();
    // the hazel's maps only when the light changes; the nest's every frame while they fly
    if (lightDirty) {
      leafMap.render(renderer);
      casterMap.render(renderer);
      barkMap.render(renderer);
      lightDirty = false;
    }
    if (sunDirty) {
      nestMap.render(renderer);
      sunDirty = false;
    }
    U.frame.value = (U.frame.value + 1) % 1000;
    pipeline.render();
    stats.update();
    api.frame++;
  };
  wrap.resize = ({ width, height }) => {
    renderer.setSize(width, height);
    setLens(width, height);
  };
  wrap.unload = () => {
    renderer.dispose();
    gui.destroy();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: window.devicePixelRatio,
  animate: true,
  duration: 10_000,
  exportFps: 60,
  framesFormat: ["webm"],
};

ssam(sketch, settings);
