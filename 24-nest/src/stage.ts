// The forest of index.ts as a stage other pages put their own things on: the hazel, the far wood (the Cycles
// panorama), the low sun through the deep opacity map of the leaves, the lens, AgX and the grade of
// blender/grade.py. (index.ts and flight-page.ts keep their own copies; the pages after them use this.)
//
// Two steps, because the page's own things need the look before the hazel's materials are made:
//   const L = await loadStage(props)   renderer, the look, the data
//   ... the page makes its things with L.look (and may L.look.setExtra a light of its own) ...
//   const S = buildStage(L, { ... })   the maps, the scene, the picture, the panel
// and then calls S.render() each frame.

import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { ao } from "three/examples/jsm/tsl/display/GTAONode.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { Fn, asin, atan, clamp, convertToTexture, dot, exp, float, hash, length, log2, mat3, max, mix, mrt, output, pass, pow, positionWorldDirection, screenCoordinate, screenUV, sRGBTransferOETF, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node, Object3D } from "three/webgpu";
import { LinearFilter, PerspectiveCamera, RenderPipeline, Scene, TextureLoader, Vector3, WebGPURenderer } from "three/webgpu";
import type { HazelOptions } from "./hazel.ts";
import { createHazel, loadHazel } from "./hazel.ts";
import { lens } from "./lens.ts";
import type { Pano } from "./look.ts";
import { createLook } from "./look.ts";
import type { Part } from "./sun.ts";
import { createCasterMap, createLeafMap, createSolidMap, loadCasters } from "./sun.ts";

type V3 = Node<"vec3">;
declare global {
  interface Window {
    __nest: unknown;
  }
}

export const EYE = new Vector3(0, -0.42, 0.36),
  AT = new Vector3(0, 0.03, -0.01);
const LENS = 0.035,
  SENSOR = 0.036;

export async function loadStage({ canvas, width, height, pixelRatio }: { canvas: HTMLCanvasElement; width: number; height: number; pixelRatio: number }) {
  const q = new URLSearchParams(location.search);
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  await renderer.init();
  const [hd, cast, pano, panoTex] = await Promise.all([loadHazel(), loadCasters("casters.bin"), fetch("pano.json").then((r) => r.json() as Promise<Pano>), new TextureLoader().loadAsync("pano.webp")]);
  panoTex.flipY = false;
  panoTex.generateMipmaps = false;
  panoTex.minFilter = LinearFilter;
  panoTex.needsUpdate = true;
  const look = createLook(pano);
  // the far wood and haze along a direction: linear radiance, log-encoded (pano_web.py)
  const panoAt = (d: V3) => {
    const lon = atan(d.x, d.y);
    const lat = asin(clamp(d.z, -1, 1));
    const y = texture(panoTex, vec2(lon.div(Math.PI * 2).add(0.5), float(0.5).sub(lat.div(Math.PI)))).rgb;
    return exp(y.mul(Math.log1p(pano.k / pano.x0))).sub(1).mul(pano.x0);
  };
  return { q, renderer, look, hd, cast, pano, panoAt, width, height };
}
export type Loaded = Awaited<ReturnType<typeof loadStage>>;

export type StageOptions = {
  title: string;
  hazel?: HazelOptions;
  nest?: { parts: Part[]; centre: Vector3; reach: number }; // into a fine sun map of its own
  meshes?: (hazel: ReturnType<typeof createHazel>) => Object3D[];
  background?: (dir: V3) => V3; // the far wood along a view direction (defaults to the panorama)
  /** light a place gets of the sun, times what the stage's maps give (a nest's own map, say) */
  sunVisibility?: (p: V3, own?: Node<"float">) => Node<"vec3">;
  /** the radiance after the lens, before bloom: for a glow of the page's own */
  addLight?: (hdr: V3, viewZ: Node<"float">, lens: { camera: PerspectiveCamera; depth: Node; cocK: Node<"float">; focus: Node<"float">; most: Node<"float">; pixel: Node<"float"> }) => V3;
  /** each frame, once the camera has moved and before the picture is drawn (passes of the page's own) */
  before?: () => void;
  /** samples a pixel (4; `?samples=` overrides) */
  samples?: number;
  /** ambient occlusion (true; `?ao=0` leaves it out) */
  ao?: boolean;
};

export function buildStage(L: Loaded, o: StageOptions) {
  const { q, renderer, look, hd, cast } = L;
  const hazel = createHazel(hd, o.hazel);
  const wide = new Vector3(0, 0.1, -0.35);
  const leafMap = createLeafMap(look.U.sunDir, hazel.leafParts, wide, 1.3, 3, 2048);
  const barkMap = createSolidMap(look.U.sunDir, hazel.barkParts, wide, 1.3, 3, 2048, 0.004, false);
  const nestMap = o.nest ? createSolidMap(look.U.sunDir, o.nest.parts, o.nest.centre, o.nest.reach, 1.2, 2048, 0.0005) : null;
  const nestTexel = o.nest ? (2 * o.nest.reach) / 2048 : 0;
  const casterMap = createCasterMap(look.U.sunDir, [
    { geometry: cast.leaf, keeps: 0.35 },
    { geometry: cast.bark, keeps: 4 },
  ], wide, 1.3, 1024, 0.05);
  look.setVisibility(
    (p, own) => {
      let v = leafMap.through(p, own).mul(barkMap.lit(p)).mul(casterMap.shade(p, leafMap.takes));
      if (nestMap) v = v.mul(nestMap.lit(p));
      if (o.sunVisibility) v = v.mul(o.sunVisibility(p, own));
      return v;
    },
    (p, own) => leafMap.around(p, 0.06, own),
  );

  const scene = new Scene();
  const { leaves, bark } = hazel.meshes(look);
  scene.add(leaves, bark, ...(o.meshes?.(hazel) ?? []));
  scene.backgroundNode = (o.background ?? L.panoAt)(positionWorldDirection);

  const camera = new PerspectiveCamera(50, L.width / L.height, 0.01, 200);
  camera.up.set(0, 0, 1);
  camera.position.copy(EYE);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(AT);
  controls.enableDamping = true;
  controls.minDistance = 0.15;
  controls.maxDistance = 4;
  controls.update();

  const stats = new Stats();
  if (!q.has("clean")) document.body.appendChild(stats.dom);

  const state = {
    sunElevation: 24,
    sunAzimuth: 12,
    sun: 9,
    exposure: 0.8,
    contrast: 1.2,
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
  };
  const U = {
    exposure: uniform(Math.pow(2, state.exposure)),
    contrast: uniform(state.contrast),
    occlusion: uniform(1),
    cocK: uniform(10),
    focus: uniform(0.58),
    most: uniform(24),
    grade: uniform(1),
    warm: uniform(new Vector3(1.04, 0.97, 0.88)),
    frame: uniform(0),
    pixel: uniform(0.001), // the size of a pixel one metre from the eye
    nestTexel: uniform(nestTexel),
  };

  // ---- the picture
  const scenePass = pass(scene, camera, { samples: +(q.get("samples") ?? o.samples ?? 4) });
  scenePass.setMRT(mrt({ output, amb: vec4(0) }));
  const lit = scenePass.getTextureNode("output");
  const amb = scenePass.getTextureNode("amb");
  const depth = scenePass.getTextureNode("depth");
  const viewZ = scenePass.getViewZNode();
  let occl: Node<"float"> = float(1);
  if (q.has("ao") ? q.get("ao") !== "0" : o.ao !== false) {
    const gtao = ao(depth, null as unknown as Node, camera);
    gtao.resolutionScale = 0.5;
    gtao.radius.value = 0.04;
    gtao.thickness.value = 0.5;
    gtao.samples.value = 8;
    occl = mix(float(1), gtao.getTextureNode().sample(screenUV).r, U.occlusion);
  }
  const hdr = lit.rgb.add(amb.rgb.mul(occl));
  const z = viewZ.negate();
  const coc = U.cocK.mul(z.sub(U.focus)).div(max(z, 1e-3)) as Node<"float">;
  const sharp = lens(hdr, coc, U.most, 64);
  const withOwn = o.addLight ? o.addLight(sharp.rgb, viewZ as unknown as Node<"float">, { camera, depth, cocK: U.cocK, focus: U.focus, most: U.most, pixel: U.pixel }) : sharp.rgb;
  const glow = bloom(convertToTexture(vec4(withOwn, 1)), state.bloom, 0.6, 1.0);
  const withGlow = withOwn.add(glow.rgb).mul(U.warm);

  const agx = Fn(([c]: [V3]) => {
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
    const x2 = x.mul(x),
      x4 = x2.mul(x2);
    const curve = x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232);
    const y = pow(max(vec3(0), outset.mul(curve)), vec3(2.2));
    return clamp(fromRec2020.mul(y), 0, 1);
  });
  const finish = Fn(() => {
    let a = (sRGBTransferOETF(agx(withGlow) as V3) as V3).toVar() as V3;
    const k = U.grade;
    const Lm = dot(a, vec3(0.2126, 0.7152, 0.0722));
    const t = clamp(Lm.mul(1.6), 0, 1);
    a = a.mul(pow(mix(vec3(0.93, 1, 1.02), vec3(1.06, 1, 0.88), t), vec3(k)));
    a = clamp(a, 0, 1);
    a = a.sub(a.sub(a.mul(a)).mul(a.mul(2).sub(1)).mul(k.mul(0.12)));
    const r = length(screenUV.sub(0.5).mul(2));
    a = a.mul(float(1).sub(k.mul(0.28).mul(pow(clamp(r.sub(0.45), 0, 1), 1.6))));
    const n = hash(screenCoordinate.xy.add(vec2(U.frame.mul(17.13), U.frame.mul(3.7))).dot(vec2(1, 4096)))
      .add(hash(screenCoordinate.yx.add(U.frame).dot(vec2(1, 4093))))
      .sub(1);
    a = a.add(n.mul(k).mul(0.012).mul(float(0.5).add(Lm.oneMinus().mul(0.5))));
    return vec4(clamp(a, 0, 1), 1);
  });
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = q.get("only") === "lit" ? vec4(sRGBTransferOETF(lit.rgb) as V3, 1) : finish();

  let lightDirty = true,
    nestDirty = true;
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
    lightDirty = true;
    nestDirty = true;
  };
  applyLook();

  const setLens = (w: number, h: number) => {
    const aspect = w / h;
    const halfShort = Math.atan(SENSOR / 2 / LENS);
    camera.fov = (2 * (aspect >= 1 ? halfShort : Math.atan(Math.tan(halfShort) / aspect)) * 180) / Math.PI;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    U.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (h * renderer.getPixelRatio());
  };
  /** focus the lens `s` metres from the eye (default: on the orbit's target) */
  let focusAt: number | null = null;
  const setFocus = () => {
    const s = focusAt ?? camera.position.distanceTo(controls.target);
    U.focus.value = s;
    const A = LENS / state.fstop;
    const short = Math.min(renderer.domElement.width, renderer.domElement.height);
    U.cocK.value = ((A * LENS) / Math.max(s - LENS, 1e-3) / SENSOR) * short * 0.5;
    U.most.value = Math.min(U.cocK.value * 2.5, 48);
  };
  setLens(L.width, L.height);

  const gui = new GUI({ title: o.title });
  if (q.has("clean")) gui.hide();
  const light = gui.addFolder("light");
  light.close();
  light.add(state, "sunElevation", -10, 80, 0.5).name("sun elevation").onChange(applyLook);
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
  pic.close();
  pic.add(state, "exposure", -6, 3, 0.05).onChange(applyLook);
  pic.add(state, "contrast", 0.8, 1.6, 0.01).onChange(applyLook);
  pic.add(state, "fstop", 1, 22, 0.1).name("f-stop");
  pic.add(state, "bloom", 0, 1, 0.01).onChange(applyLook);
  pic.add(state, "grade", 0, 1, 0.01).onChange(applyLook);

  const api = { frame: 0 };
  const render = () => {
    controls.update();
    setFocus();
    if (lightDirty) {
      leafMap.render(renderer);
      casterMap.render(renderer);
      barkMap.render(renderer);
      lightDirty = false;
    }
    if (nestDirty && nestMap) {
      nestMap.render(renderer);
      nestDirty = false;
    }
    U.frame.value = (U.frame.value + 1) % 1000;
    o.before?.();
    pipeline.render();
    stats.update();
    api.frame++;
  };
  const resize = (w: number, h: number) => {
    renderer.setSize(w, h);
    setLens(w, h);
  };
  return {
    scene,
    camera,
    controls,
    hazel,
    gui,
    state,
    U,
    look,
    applyLook,
    render,
    resize,
    api,
    viewZ,
    /** the sun's maps of the hazel again (the sun moved), or of the nest (it moved) */
    sunMoved: () => ((lightDirty = true), (nestDirty = true)),
    nestMoved: () => (nestDirty = true),
    focus: (s: number | null) => (focusAt = s),
    dispose: () => {
      renderer.dispose();
      gui.destroy();
    },
  };
}
export type Stage = ReturnType<typeof buildStage>;
