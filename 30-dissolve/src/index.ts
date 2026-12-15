// Dissolve: a black creature of roots walking on a white floor. Its walk is simulated (creature.ts): a heavy body
// balanced on what its planted feet can push, a gait that keeps it balanced, legs of springy chains pulled toward
// an IK arch, roots dragging on the ground. Drawn in three.js (WebGPU): tubes rebuilt each frame, wet black skin.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import * as TSL from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector3,
  VSMShadowMap,
  WebGPURenderer,
} from "three/webgpu";
import { Creature, params } from "./creature.ts";
import { floorGeometry, floorMaterial, tarFloorMaterial, GroundShade, skinLook, skinMaterial, studioScene, uRough, uSkin, uSpecAA } from "./look.ts";
import { rayGround } from "./terrain.ts";
import { Skin } from "./skin.ts";
import { Tubes } from "./tubes.ts";
import { pod, PodCreature } from "./pods.ts";
import { melt, Melt } from "./melt.ts";
import { alien, AlienCreature, alienWalk, CORE } from "./alien.ts";
import { Matter } from "./march.ts";
import { TarFloor } from "./tar.ts";
import { wrap as wrapLook, WrapCreature } from "./wrap.ts";
import { loadFigure } from "./human.ts";
import { puddle, PuddleCreature } from "./puddle.ts";
import { colony, ColonyCreature } from "./colony.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { uniform, transformNormalToView } = T;

const query = new URLSearchParams(location.search);
// blob.html (or ?blob): the arms are pseudopods it grows and takes back
// wrap.html: the matter without legs, taking a white figure
// puddle.html: no mass, the tar comes up out of a puddle under the figure
// colony.html: the same puddle, but the tar takes the skin as veins take a leaf, from the foot up
const COLONY = query.has("colony") || location.pathname.endsWith("colony.html");
const PUDDLE = COLONY || query.has("puddle") || location.pathname.endsWith("puddle.html");
const WRAP = PUDDLE || query.has("wrap") || location.pathname.endsWith("wrap.html");
const ALIEN = WRAP || query.has("alien") || location.pathname.endsWith("alien.html");
const BLOB = ALIEN || query.has("blob") || location.pathname.endsWith("blob.html");
// (there the film is slower: the strands are everywhere long before the skin is all taken)
if (PUDDLE) ((wrapLook.film = 110), (wrapLook.reach = 0.034));
const BG = new Color(0.8, 0.8, 0.81);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  if (!navigator.gpu) {
    if (note) note.textContent = "this needs WebGPU: Chrome, Edge or Safari 26";
    return;
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = VSMShadowMap;
  await renderer.init();

  const scene = new Scene();
  scene.background = BG;
  scene.fog = new Fog(BG, 14, 36);
  const pmrem = new PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(studioScene(), 0.02);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 1;

  const camera = new PerspectiveCamera(32, width / height, 0.05, 200);
  camera.position.set(4.2, 3.4, 5.6);
  // the alien seen low, from nearer the floor its tar runs over
  if (ALIEN) camera.position.set(4.4, 1.5, 5.6);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, ALIEN ? 0.55 : 0.4, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 1.5;
  controls.maxDistance = 20;

  const key = new DirectionalLight(0xffffff, 2.2);
  key.position.set(-5, 7, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = sc.bottom = -4;
  sc.right = sc.top = 4;
  sc.near = 0.5;
  sc.far = 25;
  key.shadow.radius = 10;
  key.shadow.blurSamples = 16;
  key.shadow.bias = -0.0005;
  scene.add(key, key.target);
  // the floor's fill: diffuse only, so the black skin keeps its dark studio reflections
  const fill = new HemisphereLight(0xffffff, 0x9a9a9e, 1.6);
  scene.add(fill);

  // ---- the creature
  if (ALIEN) alienWalk(params);
  if (WRAP) await loadFigure("./figure.bin");
  const creature = new (COLONY ? ColonyCreature : PUDDLE ? PuddleCreature : WRAP ? WrapCreature : ALIEN ? AlienCreature : BLOB ? PodCreature : Creature)(Number(query.get("seed") ?? 3));
  const human = WRAP ? (creature as WrapCreature).human : null;
  if (human) {
    scene.add(human.mesh);
    // seen whole, from its front, the mass coming in from the left
    const h = human.at;
    controls.target.set(h[0] - (PUDDLE ? 0 : 0.12), h[1] + (PUDDLE ? 1.02 : 0.95), h[2]);
    const d = human.dirToWorld([0.25, 0, 1], [0, 0, 0]);
    const far = PUDDLE ? 3.7 : 3.5;
    camera.position.set(h[0] + d[0] * far, h[1] + 1.1, h[2] + d[2] * far);
    controls.minDistance = 0.4;
  }
  // the soft dark it leaves on the floor, and how lit the floor is at a point (for what reflects it)
  const shade = new GroundShade(creature.chains.reduce((s, c) => s + c.n, 0));
  const uAO = uniform(1.4);
  const floorLit = Object.assign((xz: unknown) => T.exp(shade.occAt(xz).mul(uAO).negate()), { center: shade.center });
  // the thick of it is one fused surface built on the GPU each frame; the thin roots are tubes
  // alien matter is thin strands: a finer grid (only the bricks in use are kept, so it costs what the surface does)
  // (the figure stands in the grid too, taller than it was and off to one side)
  const skin = new Skin(renderer, creature, ALIEN ? { h: Number(query.get("h") ?? 0.012), thick: 0.016, size: PUDDLE ? [3.84, 2.72, 3.84] : WRAP ? [5.12, 4.48, 5.12] : undefined } : {});
  const body = new Mesh(
    skin.geometry,
    skinMaterial({
      dom: skin.nodes.skin.xyz,
      body: skin.nodes.local,
      bodyW: skin.nodes.skin.w,
      wet: skin.nodes.wet,
      ao: skin.nodes.ao,
      floor: floorLit,
      position: skin.nodes.pos,
      normal: transformNormalToView(skin.nodes.nrm).normalize(),
      smooth: ALIEN,
    }),
  );
  body.castShadow = true;
  body.frustumCulled = false;
  // the alien's mesh is a shell: what is inside it is marched per pixel in compute (march.ts), and the shell's own
  // pixels show what that found, or nothing
  const mar = ALIEN ? new Matter(skin, human?.mesh) : null;
  if (mar) {
    const m = body.material as unknown as Record<string, unknown>;
    m.normalNode = transformNormalToView(mar.nodes.normal).normalize();
    m.clearcoatNormalNode = m.normalNode;
    m.aoNode = T.mul(skin.nodes.ao, mar.nodes.ao);
    m.clearcoatNode = T.mul(m.aoNode as unknown, m.aoNode as unknown);
    m.maskNode = mar.nodes.mask;
    m.maskShadowNode = mar.nodes.shadowMask;
    // the sun on the matter is shadowed by the matter itself, from the light's march, not by the shell's map
    body.receiveShadow = true;
    m.receivedShadowNode = () => mar.nodes.shadow;
    if (query.has("mnrm")) m.emissiveNode = T.vec3(mar.nodes.normal.mul(0.5).add(0.5));
    if (query.has("mao")) m.emissiveNode = T.vec3(mar.nodes.ao);
    if (query.has("msh")) m.emissiveNode = T.vec3(mar.nodes.shadow);
    // ?mdbg: the whole shell, red where the march found nothing inside it
    if (query.has("mdbg")) {
      m.maskNode = T.bool(true);
      m.emissiveNode = mar.nodes.mask.select(T.vec3(0), T.vec3(0.8, 0.05, 0));
    }
  }
  const tubes = new Tubes(ALIEN ? [] : creature.chains, new Map(skin.parts.map((p) => [p.chain, p.end])));
  // dissolving: it stops, melts to a pool, and gathers back
  const dis = new Melt(creature);
  if (query.has("nomelt") || ALIEN) melt.auto = false;
  tubes.eat = (x, y, z) => dis.eatenAt(x, y, z);
  tubes.update();
  const legs = new Mesh(tubes.geometry, skinMaterial({ floor: floorLit, smooth: ALIEN, wet: ALIEN ? T.float(alien.wet) : undefined }));
  legs.castShadow = true;
  legs.visible = !ALIEN;
  legs.frustumCulled = false;
  scene.add(body, legs);

  // the alien leaves tar on the floor
  const tar = ALIEN ? new TarFloor() : null;
  const floor = new Mesh(floorGeometry(80, 400), tar ? tarFloorMaterial(shade, uAO, tar, human && PUDDLE ? human.uTime : undefined) : floorMaterial(shade, uAO));
  floor.receiveShadow = true;
  scene.add(floor);

  // debug: support polygon and centre of mass
  const dbgGeo = new BufferGeometry();
  const dbgPos = new Float32Array(64 * 3);
  dbgGeo.setAttribute("position", new BufferAttribute(dbgPos, 3));
  const dbg = new LineSegments(dbgGeo, new LineBasicMaterial({ color: 0xd04020, depthTest: false }));
  dbg.frustumCulled = false;
  dbg.renderOrder = 10;
  dbg.visible = query.has("debug");
  scene.add(dbg);

  // click the floor to send it there
  let down = [0, 0];
  canvas.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
  canvas.addEventListener("pointerup", (e) => {
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    const ndc = new Vector3(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera);
    const d = ndc.sub(camera.position).normalize();
    const hit = rayGround([camera.position.x, camera.position.y, camera.position.z], [d.x, d.y, d.z]);
    if (hit && !WRAP) creature.goto(hit[0], hit[2]);
  });

  // the puddle's taking of the figure, from the start
  const again = () => {
    (creature as PuddleCreature).again();
    if (tar) {
      tar.active = [];
      tar.fresh = true;
    }
  };

  // ---- gui
  const gui = new GUI({ title: "dissolve" });
  gui.close();
  const fw = gui.addFolder("walk");
  fw.add(params, "speed", 0, 1.5, 0.01);
  fw.add(params, "stepDur", 0.15, 1, 0.01);
  fw.add(params, "stepH", 0, 0.6, 0.01);
  fw.add(params, "stepThr", 0.05, 0.8, 0.01);
  fw.add(params, "lead", 0, 1, 0.01);
  fw.add(params, "maxSwing", 1, 6, 1);
  fw.add(params, "margin", -0.3, 0.4, 0.01);
  fw.add(params, "height", 0.3, 1.2, 0.01);
  fw.add(params, "lean", 0, 0.5, 0.01);
  fw.add(params, "moods").name("moods (creep, scuttle, freeze, stalk)");
  fw.add(params, "sway", 0, 20, 0.1).name("weight to the holding feet");
  fw.add(params, "leanIn", 0, 0.5, 0.01).name("lean into a landed arm");
  fw.add(params, "roll", 0, 0.3, 0.005).name("roll of its own");
  fw.add(params, "wave", 0, 0.2, 0.005).name("writhing");
  fw.add(params, "coil", 0, 2, 0.01).name("tip coil");
  fw.add(params, "wander");
  if (BLOB) {
    const fp = gui.addFolder("pods");
    fp.add(pod, "slow", 0.5, 3, 0.01).name("slowness");
    fp.add(pod, "depth", 0, 1.2, 0.01).name("drawn back in");
    fp.add(pod, "reel", 0.05, 1, 0.01).name("reel time");
    fp.add(pod, "splat", 0, 2, 0.01).name("slap");
    fp.add(pod, "fat", 0, 1.5, 0.01).name("keeps volume");
    fp.add(pod, "slide", 0, 1, 0.01).name("socket slide");
    fp.add(pod, "lmax", 0.8, 2.2, 0.01).name("longest");
    fp.add(pod, "active", 3, 8, 1).name("pods out");
    fp.add(pod, "awayMin", 0, 4, 0.05).name("time in the body");
  }
  if (ALIEN) {
    const fa = gui.addFolder("alien matter");
    fa.add(alien, "twist", 0, 8, 0.1).name("strands twist, rad/m");
    fa.add(alien, "rope", 0.2, 1.5, 0.01).name("twisted tight");
    fa.add(alien, "part", 0, 2, 0.01).name("parting");
    fa.add(alien, "web", 0, 0.08, 0.001).name("web between");
    fa.add(alien, "beads", 0, 0.3, 0.005);
    fa.add(alien, "flow", 0, 5, 0.05).name("beads run");
    fa.add(alien, "toes", 0, 2, 0.01).name("toe length");
    fa.add(alien, "spread", 0.2, 2.5, 0.01).name("rivulets run");
    fa.add(alien, "grid", 0.25, 1, 0.01).name("places apart, m");
    fa.add(alien, "jitter", 0, 0.45, 0.01).name("places off the grid");
    fa.add(alien, "feet", 4, 7, 1).name("feet it stands on");
    fa.add(alien, "grow", 0.15, 1.5, 0.01).name("a leg grows, s");
    fa.add(alien, "drain", 0.15, 1.5, 0.01).name("a leg drains, s");
    fa.add(alien, "near", 0.9, 2, 0.01).name("feet out, m");
    fa.add(alien, "far", 1.2, 2.4, 0.01).name("left behind past, m");
    fa.add(alien, "wet", 0, 1, 0.01).onChange((v: number) => ((creature as AlienCreature).wet = v));
    fa.add(alien, "lumps", 0, 5, 0.05).onChange((v: number) => ((creature as AlienCreature).lumps = v));
  }
  if (COLONY) {
    const fc = gui.addFolder("colony");
    fc.add(colony, "rate", 0, 4, 0.01).name("speed of it all");
    fc.add(colony, "speed", 0.03, 0.5, 0.005).name("tips, m/s (again)");
    fc.add(colony, "seeds", 1, 16, 1).name("veins out of the puddle (again)");
    fc.add(colony, "space", 0.015, 0.09, 0.001).name("veins apart, m (again)");
    fc.add(colony, "reach", 0.05, 0.4, 0.005).name("pull of bare skin, m (again)");
    fc.add(colony, "thin", 0.0006, 0.004, 0.0001).name("tip radius, m");
    fc.add(colony, "pipe", 0.2, 0.6, 0.005).name("stems thicker by");
    fc.add(colony, "thick", 0.005, 0.05, 0.001).name("thickest, m");
    fc.add(colony, "film", 1, 30, 0.1).name("film closes, s (again)");
    fc.add(colony, "joins", 0, 1, 0.01).name("ends joined (again)");
    fc.add(colony, "tendons", 0, 300, 1).name("tendons (again)");
    fc.add(colony, "beat", 0.5, 5, 0.01).name("pulse, s");
    fc.add(colony, "pulse", 0, 1, 0.01).name("veins swell with it");
    fc.add(colony, "surge", 0, 1, 0.01).name("tips go by beats");
    fc.add(colony, "writhe", 0, 3, 0.01).name("veins shift and feel");
    fc.add(colony, "feelers", 0, 600, 1).name("feelers (again)");
    fc.add(colony, "loop").name("and back down");
    fc.add(colony, "hold", 0, 30, 0.1).name("s held");
    fc.add(colony, "back", 0.3, 6, 0.01).name("back down, x faster");
    fc.add({ again: () => again() }, "again");
  } else if (PUDDLE) {
    const fp = gui.addFolder("puddle");
    fp.add(puddle, "rate", 0, 4, 0.01).name("speed of it all");
    fp.add(puddle, "ropes", 0, 24, 1).name("ropes (again)");
    fp.add(puddle, "gap", 0.5, 10, 0.1).name("s between them (again)");
    fp.add(puddle, "stiff", 2, 30, 0.1).name("stiffness, radii");
    fp.add(puddle, "fling", 0, 4, 0.01).name("throw themselves off");
    fp.add(puddle, "far", 0.2, 3, 0.01).name("how far out");
    fp.add(puddle, "thick", 0.4, 2.5, 0.01).name("thickness (again)");
    fp.add(puddle, "strings", 0, 2, 0.01).name("strings to the skin");
    fp.add(puddle, "drips", 0, 3, 0.01);
    fp.add(puddle, "sway", 0, 4, 0.01);
    fp.add(puddle, "size", 0.2, 2, 0.01).name("puddle, m (again)");
    fp.add(wrapLook, "crawl", 0.03, 0.5, 0.005).name("strands creep, m/s");
    fp.add(wrapLook, "every", 0.05, 1, 0.01).name("a new strand every, s");
    fp.add(wrapLook, "reach", 0.02, 0.12, 0.001).name("film spreads, m");
    fp.add(wrapLook, "film", 2, 120, 0.5).name("film takes, s");
    fp.add({ again: () => again() }, "again");
  } else if (WRAP) {
    const fwr = gui.addFolder("wrap");
    fwr.add(wrapLook, "rate", 0, 4, 0.01).name("speed of it all");
    fwr.add(wrapLook, "crawl", 0.03, 0.5, 0.005).name("strands creep, m/s");
    fwr.add(wrapLook, "every", 0.05, 1, 0.01).name("a new strand every, s");
    fwr.add(wrapLook, "reach", 0.02, 0.12, 0.001).name("film spreads, m");
    fwr.add(wrapLook, "film", 2, 120, 0.5).name("film takes, s");
    fwr.add(wrapLook, "loops", 0, 60, 1).name("loops in the air");
    fwr.add(wrapLook, "arch", 0, 3, 0.01).name("strands stand off");
    fwr.add(wrapLook, "thin", 0.1, 1, 0.01).name("bundles thin to");
    fwr.add({ again: () => location.reload() }, "again");
  }
  const fd = gui.addFolder("dissolve");
  fd.add(dis, "trigger").name("dissolve / gather (d)");
  fd.add(melt, "auto").name("by itself");
  fd.add(melt, "every", 4, 60, 1).name("s between");
  fd.add(melt, "hold", 0, 10, 0.1).name("s as a pool");
  fd.add(melt, "back", 1, 10, 0.1).name("s to gather");
  fd.add(melt, "spread", 0, 5, 0.05).name("top to floor, s");
  fd.add(melt, "noise", 0, 2, 0.05).name("unevenness, s");
  fd.add(melt, "rate", 0.02, 0.5, 0.01).name("eaten, m/s");
  fd.add(melt, "accel", 0, 1, 0.01).name("and faster");
  fd.add(melt, "visc", 0, 1, 0.01).name("viscosity");
  fd.add(melt, "cohesion", 0, 40, 0.5);
  fd.add(melt, "stick", 0, 1, 0.01).name("floor stick");
  fd.add(melt, "sag", 0, 0.8, 0.01).name("slump");
  fd.add(melt, "adhere", 0, 15, 0.1).name("cling, m/s²");
  fd.add(melt, "drag", 0, 10, 0.1).name("drag along it");
  fd.add(melt, "smooth", 0, 1, 0.01).name("smooth drawn");
  window.addEventListener("keydown", (e) => {
    if (e.key === "d") dis.trigger();
  });
  const fb = gui.addFolder("body").close();
  for (const k of ["grip", "mu", "kp", "kd", "kr", "kw", "kv", "jiggle"] as const) fb.add(params, k, 0, k.startsWith("k") ? 120 : 2, 0.01);
  const fl = gui.addFolder("legs").close();
  fl.add(params, "tone", 0, 0.6, 0.005);
  fl.add(params, "tailTone", 0, 0.3, 0.005);
  fl.add(params, "drag", 0, 10, 0.1);
  fl.add(params, "iters", 1, 20, 1);
  const fs = gui.addFolder("skin").close();
  const skinSync = () => {
    uSkin.value.set(skinLook.lumps, skinLook.wrinkles, skinLook.fine, 0);
    uRough.value.set(skinLook.rough, skinLook.roughVar, skinLook.coatRough, skinLook.albedo);
  };
  fs.add(skinLook, "lumps", 0, 0.03, 0.0001).onChange(skinSync);
  fs.add(skinLook, "wrinkles", 0, 0.02, 0.0001).onChange(skinSync);
  fs.add(skinLook, "fine", 0, 0.005, 0.0001).onChange(skinSync);
  fs.add(skinLook, "rough", 0, 1, 0.01).onChange(skinSync);
  fs.add(skinLook, "roughVar", 0, 1, 0.01).onChange(skinSync);
  fs.add(skinLook, "coatRough", 0, 0.5, 0.005).onChange(skinSync);
  fs.add(skinLook, "albedo", 0, 0.2, 0.001).onChange(skinSync);
  fs.add(uAO, "value", 0, 4, 0.01).name("ground dark");
  fs.add(dbg, "visible").name("debug");

  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;left:0;bottom:0;";
  if (!query.has("clean")) document.body.appendChild(stats.dom);
  if (query.has("clean")) gui.hide();

  const state = { frame: 0, pause: false, follow: !WRAP, ms: 0 };
  const follow = new Vector3().copy(creature.pos);
  const last = { skin: -1, sun: -1 };
  const frame = (dt: number) => {
    const t0 = performance.now();
    if (dt > 0) dis.update(dt, skin.capData, skin.nCaps);
    if (dt > 0 && !dis.frozen) creature.step(dt);
    tubes.update();
    // wrap, once the mass has stopped: all of it moves slowly, and the matter is built on one frame and the light's
    // march of it done on the next, by turns (unless time has jumped, as it does between stills)
    const turns = WRAP && (creature as WrapCreature).arrived >= 0;
    const odd = (state.frame & 1) === 1;
    const doSkin = !turns || odd || Math.abs(creature.time - last.skin) > 0.05;
    const doSun = !turns || !odd || Math.abs(creature.time - last.sun) > 0.05;
    if (doSkin) {
      last.skin = creature.time;
      body.position.copy(creature.pos);
      body.quaternion.copy(creature.q);
      skin.update(creature, (ch, i, out) => tubes.normalAt(ch, i, out), dis);
      if (mar) {
        const u = mar.uniforms;
        u.uBody.value.set(creature.bodyR.rx, creature.bodyR.ry, creature.bodyR.rz, 0.5);
        u.uCore.value.set((creature as AlienCreature).lumps, CORE, 0, 0);
        u.uJig.value.set(creature.jig.x, creature.jig.y, creature.jig.z, 1 + 0.012 * Math.sin(creature.time * 1.4));
      }
      skin.build();
    }
    if (doSun) last.sun = creature.time;
    shade.update(creature, dis);
    // the camera keeps its place relative to the creature, eased
    if (state.follow) {
      const want = new Vector3(creature.pos.x, creature.pos.y - 0.35, creature.pos.z);
      const d = want.sub(follow).multiplyScalar(Math.min(1, dt * 2.0));
      follow.add(d);
      camera.position.add(d);
      controls.target.add(d);
    }
    controls.update();
    // the shadow camera follows in whole texels, or its texels swim over everything and the shadows shimmer
    {
      const dir = new Vector3(-5, 7, 4).normalize();
      const right = new Vector3().crossVectors(dir, new Vector3(0, 1, 0)).normalize();
      const up = new Vector3().crossVectors(right, dir);
      const tex = (sc.right - sc.left) / key.shadow.mapSize.x;
      const p = human ? new Vector3(human.at[0], human.at[1] + 0.8, human.at[2]) : creature.pos;
      const a = Math.round(p.dot(right) / tex) * tex,
        b = Math.round(p.dot(up) / tex) * tex,
        c = p.dot(dir);
      const snapped = right.multiplyScalar(a).addScaledVector(up, b).addScaledVector(dir, c);
      key.target.position.copy(snapped);
      key.position.copy(snapped).add(new Vector3(-5, 7, 4));
    }
    if (dbg.visible) {
      let k = 0;
      const s = creature.support;
      const line = (a: number[], b: number[]) => {
        if (k > 60) return;
        dbgPos.set([a[0], a[1], a[2], b[0], b[1], b[2]], k * 3);
        k += 2;
      };
      for (let i = 0; i < s.length; i++) line([s[i][0], 0.02, s[i][1]], [s[(i + 1) % s.length][0], 0.02, s[(i + 1) % s.length][1]]);
      // feet to body
      for (const l of creature.legs) line([creature.pos.x, creature.pos.y, creature.pos.z], [l.foot[0], l.foot[1], l.foot[2]]);
      line([creature.pos.x, creature.pos.y, creature.pos.z], [creature.pos.x, creature.pos.y - 2, creature.pos.z]);
      for (let i = k; i < 64; i++) dbgPos[i * 3] = dbgPos[i * 3 + 1] = dbgPos[i * 3 + 2] = 0;
      dbgGeo.attributes.position.needsUpdate = true;
    }
    if (tar) tar.update(renderer, creature.time, (creature as AlienCreature).strokes);
    renderer.setRenderTarget(shade.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(shade.scene, shade.cam);
    renderer.setRenderTarget(null);
    if (mar) mar.update(renderer, camera, body, key, doSun);
    renderer.render(scene, camera);
    state.ms = performance.now() - t0;
    state.frame++;
  };
  // settle before the first picture
  if (!WRAP) for (let i = 0; i < 90; i++) creature.step(1 / 60);
  if (note) note.remove();

  Object.assign(window, {
    __dissolve: {
      tar,
      mar,
      human,
      uSpecAA,
      scene,
      body,
      legs,
      floor,
      key,
      skin,
      shade,
      uAO,
      tubes,
      creature,
      dis,
      melt,
      params,
      state,
      frame,
      renderer,
      camera,
      controls,
      skinLook,
      skinSync,
    },
  });

  wrap.render = () => {
    if (state.pause) return;
    frame(1 / 60);
    stats.update();
  };
  wrap.resize = ({ width: w, height: h }) => {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    renderer.dispose();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 60_000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
