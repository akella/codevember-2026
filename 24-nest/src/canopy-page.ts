// Under the beeches (canopy.html): the forest floor at morning, looking up through tall beeches into the sun, the
// haze cut into shafts by the crowns, and a bird of prey flying slowly through them on its way to a nest we do not
// see. The wood is src/forest.ts, the shafts src/shafts.ts, the bird src/raptor.ts.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { Fn, mod, sin, clamp, convertToTexture, dot, float, length, log2, mat3, max, mix, pass, positionWorldDirection, pow, screenUV, smoothstep, sRGBTransferOETF, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Frustum, Matrix4, Sphere, PerspectiveCamera, RenderPipeline, Scene, Vector3, WebGPURenderer } from "three/webgpu";
import type { Stand } from "./forest.ts";
import { createForest, loadForest, strip } from "./forest.ts";
import { createLook } from "./look.ts";
import type { BirdOutline } from "./raptor.ts";
import { createRaptor } from "./raptor.ts";
import { createAirLight } from "./airlight.ts";
import { droopForBird } from "./droop.ts";
import { createControls } from "./canopy-ui.ts";
import { createMotes } from "./motes.ts";
import { createShafts } from "./shafts.ts";
import { createLeafMap, createSolidMap } from "./sun.ts";

type V3 = Node<"vec3">;
export const LOOP = +(new URLSearchParams(location.search).get("loop") ?? 18); // seconds
const q = new URLSearchParams(location.search);
// (the page fills the window; `?portrait` is the 540 × 960 frame it was composed in, as the films of it were)
const WIDE = !q.has("portrait");

// ---- the light all round, as nine spherical harmonics (as blender/pano_web.py makes them): the sky through the
// crowns above (little of it open, more straight up), the crowns' green between, the litter below
function harmonics(env: (x: number, y: number, z: number) => [number, number, number]) {
  const A = [Math.PI, ...Array(3).fill((2 * Math.PI) / 3), ...Array(5).fill(Math.PI / 4)];
  const sh = Array.from({ length: 9 }, () => [0, 0, 0]);
  const N = 96;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < 2 * N; j++) {
      const lat = ((i + 0.5) / N - 0.5) * Math.PI,
        lon = ((j + 0.5) / (2 * N)) * Math.PI * 2;
      const x = Math.cos(lat) * Math.sin(lon),
        y = Math.cos(lat) * Math.cos(lon),
        z = Math.sin(lat);
      const dw = (Math.PI / N) * (Math.PI / N) * Math.cos(lat);
      const Y = [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
      const L = env(x, y, z);
      for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) sh[k][c] += A[k] * L[c] * Y[k] * dw;
    }
  return sh;
}
const forestEnv = (x: number, y: number, z: number): [number, number, number] => {
  void x;
  void y;
  if (z < 0) return [0.035, 0.03, 0.022];
  const open = 0.05 + 0.3 * z * z * z;
  const sky = [0.7, 0.82, 1.0].map((c) => c * 2.2),
    crown = [0.07, 0.12, 0.05];
  return [0, 1, 2].map((c) => crown[c] + (sky[c] - crown[c]) * open) as [number, number, number];
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setSize(width, height);
  renderer.setPixelRatio(pixelRatio);
  await renderer.init();

  const look = createLook({ x0: 1, k: 1, sh: harmonics(forestEnv) });
  look.U.fogDensity.value = 0; // the haze is the shafts' own
  const state = {
    time: 0,
    play: true,
    speed: 1,
    sunElevation: +(q.get("sunEl") ?? 55),
    sunAzimuth: 6,
    sun: 10,
    ambient: 0.9,
    exposure: -1.15,
    contrast: 1.5,
    haze: 0.02,
    airLeaves: 3,
    hazeHeight: 18,
    forward: 0.55,
    sunInHaze: 1.2,
    skyInHaze: 0.2,
    clear: +(q.get("clear") ?? 8), // metres of clear air before the haze
    sky: 1.2,
    bloom: 0.15,
    // colours of the look (the reference: teal shafts, black-green crowns, lime where the sun comes through)
    shaftTint: "#a8e8ff", // the sun in the haze
    hazeTint: "#3f93ad", // the sky in the haze
    deep: "#0b1c1f", // the wood far off, low down
    aureole: 0.5, // the broad glow about the sun in the sky
    shadows: "#bfe9f0", // the grade: dark parts multiplied by this
    lights: "#fff6e6", // and bright parts by this
    black: 0.025, // crushed to black below this
    saturation: 1.1,
    walk: true,
    sway: 1,
    view: 0,
    follow: 0.15,
    ringR: 1.2, // metres: the bird's ring about the line to the sun
    beats: 14, // wing beats a loop (slow: about 0.8 a second)
    flapShare: 0.5, // of each stretch spent flapping (the rest a glide)
    inspect: 0, // 1: the eye beside the bird (to judge it)
    inspectAz: 200,
    inspectEl: -30,
    inspectDist: 2.2,
  };
  const setSun = () => {
    const el = (state.sunElevation * Math.PI) / 180,
      az = (state.sunAzimuth * Math.PI) / 180;
    look.U.sunDir.value.set(Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el));
    look.U.sunE.value.setRGB(1, 0.96, 0.9).multiplyScalar(state.sun);
  };
  setSun();

  // ---- the wood and the sun through it
  const fd = await loadForest();
  // The wood repeats along y every P metres, and the eye walks P each loop (1 m/s), so the end of the loop is its
  // start: the same picture, one stretch on. The picture draws, of each tree, the copy that falls in a window about
  // the eye (nearer copies would show the repeat; the window's ends are behind the eye and past the haze). The sun's
  // maps are drawn once over one stretch: a place's light is that of the same place a stretch back, so every lookup
  // folds y into it first.
  const P = LOOP * +(q.get("pace") ?? 1);
  const home = { pos: new Vector3(0, -2.4, 1.6), at: new Vector3(0.6, +(q.get("aimY") ?? 13), 13.6) }; // (looking 40 degrees up)
  const gaps = (q.get("gaps") ?? "1,9,6;-8,2,3;9,14,3").split(";").filter(Boolean).map((g) => g.split(",").map(Number)) as [number, number, number][];
  const tile = strip(P, { gaps, seed: +(q.get("seed") ?? 7), tall: +(q.get("tall") ?? 20), mid: +(q.get("mid") ?? 12), low: +(q.get("low") ?? 34), laneTall: +(q.get("laneTall") ?? 4), laneMid: +(q.get("laneMid") ?? 6), laneLow: +(q.get("laneLow") ?? 5), kinds: fd.kinds, sun: look.U.sunDir.value.toArray() as [number, number, number] });
  // grown trees are grown as a wood grows them (bare bole, crown on top): nothing to cut
  if (fd.grown) for (const t of tile) t.lift = 0;
  // ---- the bird's path (it flies it below): a level ring about the line from the eye to the sun, `birdAt` metres
  // along it: seen from below at the sun's height it is nearly a circle round the sun, so the bird flies round the
  // brightest of the picture, dark on it. Carried forward with the eye, the ring becomes a weave along the way (to
  // the nest, somewhere ahead).
  const travel = (t: number) => (P * t) / LOOP;
  const C = home.pos.clone().addScaledVector(look.U.sunDir.value, +(q.get("birdAt") ?? 7));
  C.z = +(q.get("birdZ") ?? 7.3); // (on the line: below the crowns, over the lane, nearer than any trunk)
  C.y += +(q.get("birdAhead") ?? 0); // (nearer: higher in the picture)
  const ring = (t: number) => {
    const a = (t / LOOP) * Math.PI * 2;
    return new Vector3(C.x + state.ringR * Math.cos(a), C.y + travel(t) + state.ringR * 1.1 * Math.sin(a), C.z + 0.3 * Math.sin(2 * a + 0.7));
  };
  // a limb lying across that path is turned down about its base, whole, out of the bird's way (droop.ts: in a copy
  // of its tree; the bird's reach is its wings' and its stroke's, banked, measured over the loop); `?noDroop`
  if (fd.grown && !q.has("noDroop")) {
    const drooped = droopForBird({
      trees: fd.trees as never,
      stands: tile,
      P,
      loop: LOOP,
      bird: (t) => ring(t),
      reach: { x: 1.45, y: 0.7, zDown: 0.55, zUp: 0.75 },
      margin: 0.1, // (only what it would touch: limbs that only come near it are left)
      onNewKind: (k, from) => {
        for (const tier of ["tall", "mid", "low"] as const) if (fd.kinds[tier].includes(from)) fd.kinds[tier].push(k);
      },
    });
    if (q.has("droopLog")) console.log("nest: droop", JSON.stringify(drooped.map((d) => ({ x: d.stand.x, y: d.stand.y, limbs: d.limbs }))));
  }
  const copies = (k0: number, k1: number) => tile.flatMap((t) => Array.from({ length: k1 - k0 + 1 }, (_, i) => ({ ...t, y: t.y + (k0 + i) * P })));
  // the sun's maps: every tree that can shade a place of the stretch (y 0..P, up to the crowns' tops; the sun is
  // ahead and high, so the trees that shade it stand from a little behind to some 25 m ahead)
  const forest = createForest(fd, copies(-1, 3).filter((t) => t.y > -8 && t.y < P + 26), 110);
  forest.U.loop.value = LOOP;
  forest.U.stretch.value = P;
  const U0 = { openSoft: uniform(+(q.get("openSoft") ?? 0.35)), shadowSway: uniform(1.5) };
  // A crown's shadow sways with it: a sun lookup is shifted back by how far the wind has moved the crowns above it
  // (as forest.ts moves them, at the canopy's height), so the shafts and the dapples sway and drift with the leaves
  // (redrawing the maps each frame instead costs 16 ms)
  const swayAt = (p: V3) => {
    const t01 = forest.U.time.div(LOOP);
    const gust = sin(t01.mul(Math.PI * 4).sub(p.y.div(P).mul(Math.PI * 2)).sub(p.x.mul(0.13))).mul(0.45).add(0.55);
    const swing = sin(t01.mul(Math.PI * 6).sub(p.y.div(P).mul(Math.PI * 2)).sub(p.x.mul(0.2)).add(1.3)).mul(0.6).add(gust.sub(0.55).mul(0.8));
    return vec3(0.8, 0.6, 0).mul(forest.U.sway.mul(0.64).mul(swing).mul(U0.shadowSway));
  };
  const fold = (p: V3) => {
    const q = p.sub(swayAt(p));
    return vec3(q.x, mod(q.y, P), q.z);
  };
  // (the bark's map without the sway: trunks and limbs are in it, and a lookup shifted half a metre has a trunk
  // shadow itself, in blocky streaks along it that drift with the wind; they hardly sway anyway)
  const still = (p: V3) => vec3(p.x, mod(p.y, P), p.z);
  const centre = new Vector3(0, P / 2, 16);
  const leafMap = createLeafMap(look.U.sunDir, forest.leafParts, centre, 34, 45, 4096);
  leafMap.setLayers(0.05, 20);
  leafMap.bias.value = 0.04;
  const barkMap = createSolidMap(look.U.sunDir, forest.barkParts, centre, 34, 45, 4096, 0.03, false);
  // the sun in the air: from the maps, baked into a small volume read with one tap (`?airMaps`: the maps themselves);
  // its alpha how open a place is to the sky, for bark (built when first baked, so U may come later)
  const air = createAirLight({ view: leafMap.view, dir: look.U.sunDir, light: (p) => leafMap.one(p, 0.02, U.airLeaves).mul(barkMap.one(p)), open: (p) => leafMap.one(p, 1, U0.openSoft).g, outside: 0.02 });
  look.setVisibility(
    (p, own) => (q.has("novis") ? vec3(1) : leafMap.through(fold(p), own).mul(barkMap.lit(still(p)))),
    // (how open to the sky: one texel, its leaves counted softly; five round it cost 4.6 ms)
    (p) => (q.has("novis") ? vec3(1) : q.has("around") ? leafMap.around(fold(p), 1.5) : vec3(leafMap.one(fold(p), 1, U0.openSoft))),
    // bark (trunks come near the eye): its sky light from the air's volume, where it is the mean over 13 cm, as one
    // texel of the map (1.7 cm) showed on a trunk as blocks and streaks along the sun; `?hardBark` as the leaves have it
    (p, own) => (q.has("novis") ? vec3(1) : leafMap.through(fold(p), own).mul(barkMap.lit(still(p)))),
    (p) => (q.has("novis") ? vec3(1) : q.has("hardBark") ? vec3(leafMap.one(fold(p), 1, U0.openSoft)) : vec3(air.openAt(fold(p)))),
  );
  // the window the picture draws, by tier (from behind the eye on), and the wedge it sees (with a crown's reach)
  const FAR = +(q.get("lod") ?? 15); // metres ahead from which a tree turns, over 10 m, into its lighter copy
  const WINDOW = { tall: [-14, 76], mid: [-10, 62], low: [-6, 48] } as const;
  const ball = new Sphere();
  const shown = (eyeY: number, view?: Frustum) => {
    const out: (Stand & { far: boolean })[] = [];
    for (const t of tile) {
      const w = t.scale > 1.2 ? WINDOW.tall : t.scale > 0.6 ? WINDOW.mid : WINDOW.low;
      // its copies in [eye + w0, eye + w1) (whole stretches, so the window moves on by one when the eye has)
      const n = Math.round((w[1] - w[0]) / P);
      const base = eyeY + w[0];
      const y0 = base + ((((t.y - base) % P) + P) % P);
      for (let k = 0; k < n; k++) {
        const y = y0 + k * P;
        const ahead = y - eyeY;
        // out of the view altogether (a ball round the whole tree, roomy, against the eye's view)
        if (view) {
          ball.center.set(t.x, y, 8.5 * t.scale); // (Botaniq's beeches: up to 17 m of their own, crowns 8 m round)
          ball.radius = 13 * t.scale + 1;
          if (!view.intersectsSphere(ball)) continue;
        }
        // (coming in at the window's far end, dissolved: it is in the picture there, low down in the haze)
        const lod = Math.min(1, Math.max(0, (ahead - FAR) / 10));
        out.push({ ...t, y, lod, far: lod >= 1, gone: Math.min(1, Math.max(0, (ahead - (w[0] + n * P - 14)) / 14)) });
      }
    }
    // nearest first: what is behind fails the depth test before its leaves are lit
    return out.sort((p, q) => Math.hypot(p.x, p.y - eyeY) - Math.hypot(q.x, q.y - eyeY));
  };
  look.U.shade.value = 0.3;

  const scene = new Scene();
  scene.add(...forest.meshes(look));
  const bird = createRaptor(look, (p) => leafMap.through(fold(p)).mul(barkMap.lit(still(p))));
  // its outline as drawn in outline.html (public/bird-outline.json), and live while it is being drawn there
  fetch("./bird-outline.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((o: BirdOutline | null) => o && !q.has("analyticWing") && bird.setOutline(o))
    .catch(() => {});
  const outlineChannel = new BroadcastChannel("bird-outline");
  outlineChannel.onmessage = (e) => bird.setOutline(e.data as BirdOutline | null);
  bird.group.scale.setScalar(+(q.get("birdSize") ?? 1.2)); // a big buzzard, about 1.7 m across
  scene.add(bird.group);
  const U = {
    sky: uniform(state.sky),
    exposure: uniform(1),
    contrast: uniform(state.contrast),
    view: uniform(0),
    airLeaves: uniform(3), // how much darker a leaf is for the air than for what it lights (shafts come from gaps)
    hazeTint: uniform(new Color(state.hazeTint)),
    cool: uniform(new Color(state.shadows)), // the grade: shadows to teal
    warmHi: uniform(new Color(state.lights)), // highlights a little warm
    deep: uniform(new Color(state.deep)),
    aureole: uniform(state.aureole),
    black: uniform(state.black),
    saturation: uniform(state.saturation),
  };
  // the sky through the gaps: pale, white about the sun, the sun's own disc far brighter (it shows only in a few
  // pinholes of the crowns, and blooms)
  const sky = Fn(([d]: [V3]) => {
    const c = dot(d, look.U.sunDir);
    const base = mix(vec3(0.6, 0.72, 0.88), vec3(0.78, 0.86, 1.0), clamp(d.z, 0, 1)).mul(U.sky);
    const aureole = vec3(1, 0.97, 0.92).mul(pow(max(c, 0), 80).mul(1.2).mul(U.aureole).add(pow(max(c, 0), 1500).mul(30)));
    const disc = smoothstep(Math.cos(0.0062), Math.cos(0.0047), c).mul(4000);
    // low down, past the last trees: more wood, lost in its own haze
    const deep = (U.deep as unknown as V3).mul(U.sky);
    return mix(deep, base.add(aureole.mul(U.sky)).add(vec3(1, 0.96, 0.9).mul(disc)), smoothstep(0.25, 0.6, d.z));
  });
  scene.backgroundNode = q.get("skip")?.includes("sky") ? vec3(0.5, 0.6, 0.7) : sky(positionWorldDirection);

  const camera = new PerspectiveCamera(+(q.get("fov") ?? 86), width / height, 0.05, 300);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  camera.position.copy(home.pos);
  controls.target.copy(home.at);
  controls.update();
  controls.enabled = false;

  // ---- the picture
  const scenePass = pass(scene, camera, { samples: +(q.get("samples") ?? (pixelRatio >= 1.75 ? 2 : 4)) });
  const lit = scenePass.getTextureNode("output");
  const depth = scenePass.getTextureNode("depth");
  const airSun = (p: V3) => (q.has("airMaps") ? leafMap.one(fold(p), 0.02, U.airLeaves).mul(barkMap.one(fold(p))) : air.lightAt(fold(p)));
  const shafts = createShafts({ depth, sunDir: look.U.sunDir, sunE: look.U.sunE as unknown as V3, sunAt: airSun, sky: look.irradiance(vec3(0, 0, 1)).mul(1 / (4 * Math.PI)).mul(U.hazeTint as unknown as V3), P, loop: LOOP });
  const motes = createMotes({ P, loop: LOOP, sunDir: look.U.sunDir, sunE: look.U.sunE as unknown as V3, sunAt: airSun, count: +(q.get("motes") ?? 20000) });
  scene.add(motes.mesh);
  // (`?skip=shafts,bloom,sky`: parts left out, to measure what they cost)
  const SKIP = (q.get("skip") ?? "").split(",");
  const hdr = SKIP.includes("shafts") ? lit.rgb : shafts.apply(lit.rgb);
  const glow = SKIP.includes("bloom") ? null : bloom(convertToTexture(vec4(hdr, 1)), state.bloom, 0.7, 1.2);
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
    // (`view`: 1 the air's light alone, 2 the picture without it)
    const withGlow = glow ? hdr.add(glow.rgb) : hdr;
    const shown = SKIP.includes("shafts") ? withGlow : U.view.equal(3).select(vec3(shafts.half.sample(screenUV).a.div(40)), U.view.equal(4).select(vec3((depth as unknown as { sample: (u: Node) => { r: Node<"float"> } }).sample(screenUV).r.sub(0.99).mul(100)), U.view.equal(1).select(shafts.half.sample(screenUV).rgb, U.view.equal(2).select(lit.rgb, withGlow))));
    let a = sRGBTransferOETF(agx(shown) as V3) as V3;
    const lm = dot(a, vec3(0.2126, 0.7152, 0.0722));
    a = mix(vec3(lm), a, U.saturation);
    a = a.mul(mix(U.cool as unknown as V3, U.warmHi as unknown as V3, smoothstep(0.05, 0.7, lm)));
    a = max(a.sub(U.black), 0).div(float(1).sub(U.black));
    const r = length(screenUV.sub(0.5).mul(2));
    return vec4(a.mul(float(1).sub(pow(clamp(r.sub(0.5), 0, 1), 1.8).mul(0.35))), 1);
  });
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = finish();

  let mapsDirty = true,
    airDirty = true,
    airNext = 0,
    airAll = false;
  // winter's look, blended in as the leaves fall (over what the panel has): paler, colder haze and shafts, a cooler
  // and greyer grade, more light from the sky through the bare crowns
  let winterW = 0;
  const WINTER = { ambient: 1.0, exposure: -1.5, haze: 0.02, sunInHaze: 0.45, skyInHaze: 0.22, sky: 1.25, saturation: 0.82, shaftTint: "#dcecff", hazeTint: "#78a3b6", deep: "#1a2327", shadows: "#cddfe8", lights: "#f4f3f1" };
  const applyWinter = () => {
    const w = winterW;
    const mixN = (a: number, b: number) => a + (b - a) * w;
    const mixC = (a: string, b: string) => new Color(a).lerp(new Color(b), w);
    look.U.ambient.value = mixN(state.ambient, WINTER.ambient);
    U.exposure.value = Math.pow(2, mixN(state.exposure, WINTER.exposure));
    shafts.U.density.value = mixN(state.haze, WINTER.haze);
    shafts.U.sun.value = mixN(state.sunInHaze, WINTER.sunInHaze);
    shafts.U.skyGain.value = mixN(state.skyInHaze, WINTER.skyInHaze);
    U.sky.value = mixN(state.sky, WINTER.sky);
    U.saturation.value = mixN(state.saturation, WINTER.saturation);
    const st = mixC(state.shaftTint, WINTER.shaftTint);
    shafts.U.tint.value.set(st.r, st.g, st.b);
    (U.hazeTint.value as unknown as Color).copy(mixC(state.hazeTint, WINTER.hazeTint));
    (U.deep.value as unknown as Color).copy(mixC(state.deep, WINTER.deep));
    (U.cool.value as unknown as Color).copy(mixC(state.shadows, WINTER.shadows));
    (U.warmHi.value as unknown as Color).copy(mixC(state.lights, WINTER.lights));
  };
  const winterLook = (w: number) => {
    winterW = w;
    applyWinter();
  };
  const applyLook = () => {
    setSun();
    look.U.ambient.value = state.ambient;
    U.sky.value = state.sky;
    U.exposure.value = Math.pow(2, state.exposure);
    U.contrast.value = state.contrast;
    shafts.U.density.value = state.haze;
    if (U.airLeaves.value !== state.airLeaves) airDirty = true;
    U.airLeaves.value = state.airLeaves;
    shafts.U.height.value = state.hazeHeight;
    shafts.U.g.value = state.forward;
    shafts.U.sun.value = state.sunInHaze;
    shafts.U.skyGain.value = state.skyInHaze;
    shafts.U.clear.value = state.clear;
    { const c = new Color(state.shaftTint); shafts.U.tint.value.set(c.r, c.g, c.b); }
    (U.hazeTint.value as unknown as Color).set(state.hazeTint);
    (U.deep.value as unknown as Color).set(state.deep);
    (U.cool.value as unknown as Color).set(state.shadows);
    (U.warmHi.value as unknown as Color).set(state.lights);
    U.aureole.value = state.aureole;
    U.black.value = state.black;
    U.saturation.value = state.saturation;
    shafts.U.steps.value = (state as { steps?: number }).steps ?? 32;
    if (glow) glow.strength.value = state.bloom;
    controls.enabled = !state.walk;
    U.view.value = state.view;
    shafts.U.shadowed.value = (state as { shadowed?: number }).shadowed ?? 1;
    look.U.debug.value = (state as { debug?: number }).debug ?? 0;
    applyWinter();
    mapsDirty = true;
  };
  applyLook();

  const gui = new GUI({ title: "under the beeches" });
  // (the panel on the page but folded; the frame meter only with `?gui`, which opens the panel too; G hides and shows
  // both; none of it in `?clean`)
  const showPanel = q.has("gui") && !q.has("clean");
  if (q.has("clean")) gui.hide();
  else if (!showPanel) gui.close();
  const stats = new Stats();
  if (!showPanel) stats.dom.style.display = "none";
  if (!q.has("clean")) document.body.appendChild(stats.dom);
  window.addEventListener("keydown", (e) => {
    if (e.key !== "g" || e.target instanceof HTMLInputElement || q.has("clean")) return;
    const hidden = gui._hidden;
    if (hidden) gui.show();
    else gui.hide();
    stats.dom.style.display = hidden ? "" : "none";
  });
  const timeCtl = gui.add(state, "time", 0, LOOP, 0.01).name("time (s)");
  gui.add(state, "play");
  gui.add(state, "speed", 0, 3, 0.01);
  gui.add(state, "walk").name("walk (off: orbit)").onChange(applyLook);
  gui.add(state, "sway", 0, 3, 0.01).name("how far the walk goes");
  gui.add(state, "follow", 0, 1, 0.01).name("eye follows the bird");
  const bf = gui.addFolder("bird");
  bf.add(state, "beats", 6, 60, 1).name("beats a loop");
  bf.add(state, "flapShare", 0, 1, 0.01).name("flapping share");
  bf.add(bird.flight, "amp", 0, 2, 0.01).name("stroke");
  bf.add(bird.flight, "lag", 0, 2, 0.01).name("wave along the wing");
  bf.add(bird.flight, "fold", 0, 2, 0.01).name("fold on the upstroke");
  bf.add(bird.flight, "open", 0, 2, 0.01).name("slots on the upstroke");
  bf.add(bird.flight, "fingers", 0, 3, 0.01);
  bf.add(bird.flight, "fan", 0, 2, 0.01).name("tail fan");
  // the wing's outline (the flight feathers are fitted to it again as it changes)
  bf.add(bird.flight, "crescent", -0.2, 0.6, 0.01).name("hand swept back").onChange(bird.refit);
  bf.add(bird.flight, "curl", 0, 1.5, 0.01).name("primaries curl back").onChange(bird.refit);
  bf.add(bird.wing, "xr", -0.4, -0.15, 0.005).name("chord at the body").onChange(bird.refit);
  bf.add(bird.wing, "xt", -0.4, 0, 0.005).name("tip back").onChange(bird.refit);
  bf.add(bird.wing, "a", 0.7, 1.1, 0.005).name("half span").onChange(bird.refit);
  bf.add(bird.wing, "m", 1.5, 5, 0.05).name("trailing edge fullness").onChange(bird.refit);
  bf.add(bird.U.rim, "value", 0, 6, 0.01).name("rim");
  bf.add(bird.U.glow, "value", 0, 4, 0.01).name("light through feathers");
  bf.add(state, "inspect", 0, 1, 1).name("eye beside it");
  bf.add(state, "inspectAz", -180, 360, 1).name("from (az)");
  bf.add(state, "inspectEl", -89, 89, 1).name("from (el)");
  const lf = gui.addFolder("light");
  lf.add(state, "sunElevation", 30, 89, 0.5).name("sun elevation").onChange(applyLook);
  lf.add(state, "sunAzimuth", -180, 180, 0.5).name("sun azimuth").onChange(applyLook);
  lf.add(state, "sun", 0, 30, 0.1).onChange(applyLook);
  lf.add(state, "ambient", 0, 4, 0.01).onChange(applyLook);
  lf.add(state, "sky", 0, 10, 0.01).onChange(applyLook);
  lf.add(state, "haze", 0, 0.15, 0.001).onChange(applyLook);
  lf.add(state, "airLeaves", 1, 10, 0.1).name("leaves darker for the air").onChange(applyLook);
  lf.add(state, "hazeHeight", 2, 60, 0.5).name("haze thins over (m)").onChange(applyLook);
  lf.add(state, "forward", 0, 0.95, 0.01).name("haze glows towards the sun").onChange(applyLook);
  lf.add(state, "sunInHaze", 0, 4, 0.01).name("sun in the haze").onChange(applyLook);
  lf.add(state, "clear", 0, 12, 0.1).name("clear air near the eye (m)").onChange(applyLook);
  lf.add(state, "skyInHaze", 0, 4, 0.01).name("sky in the haze").onChange(applyLook);
  const pf = gui.addFolder("picture");
  pf.add(state, "exposure", -4, 4, 0.05).onChange(applyLook);
  pf.add(state, "contrast", 0.8, 1.6, 0.01).onChange(applyLook);
  pf.add(state, "bloom", 0, 1.5, 0.01).onChange(applyLook);
  pf.add(state, "saturation", 0, 2, 0.01).onChange(applyLook);
  lf.add(forest.U.sway, "value", 0, 2, 0.01).name("wind: crowns sway (m)");
  lf.add(forest.U.flutter, "value", 0, 1, 0.01).name("wind: leaves turn (rad)");
  lf.add(forest.U.sheen, "value", 0, 3, 0.01).name("leaves edge-on to the sun glow");

  // ---- the seasons: summer, autumn (the beeches turn, each at its own pace), winter (their leaves fall, but for the
  // dry ones the young keep), and back to summer (the leaves come again, green). Two values eased over 2.5 s each:
  // how far the leaves have turned, and how many have fallen (autumn's colour first, then the fall). The light
  // through the leaves goes golden as they turn; as they fall the sun's maps are drawn again every few frames and
  // the air's light baked again a few layers a frame
  const SEASONS = ["summer", "autumn", "winter"] as const;
  const s0 = +(q.get("season") ?? 0); // (0 summer, 1 autumn, 2 winter, or between)
  // (`at` the season it goes to; -1 held where it is: a season between two from the URL or the panel)
  const season = { turned: Math.min(1, s0), fallen: Math.max(0, Math.min(1, s0 - 1)), at: Number.isInteger(s0) ? Math.min(2, s0) : -1, was: performance.now(), settled: true };
  const goal = () => (season.at === -1 ? { turned: season.turned, fallen: season.fallen } : season.at === 1 ? { turned: 1, fallen: 0 } : season.at === 2 ? { turned: 1, fallen: 1 } : { turned: 0, fallen: 0 });
  const summerTakes = leafMap.takes.value.clone(),
    autumnTakes = new Vector3(1.05, 1.2, 3.1);
  const ease = (v: number) => v * v * (3 - 2 * v);
  let lastFallen = -1,
    mapsAt = 0;
  const showSeason = () => {
    forest.U.season.value = ease(season.turned);
    forest.U.winter.value = ease(season.fallen);
    leafMap.takes.value.copy(summerTakes).lerp(autumnTakes, ease(season.turned) * 0.75 * (1 - ease(season.fallen) * 0.6));
    winterLook(ease(season.fallen));
    motes.U.snow.value = ease(season.fallen);
  };
  showSeason();
  // the controls: the seasons at the top, fullscreen, the take that didn't make it (`canopy-ui.ts`); none in `?clean`
  const ui = q.has("clean")
    ? { setActive: (_s: number) => {} }
    : createControls({ onSeason: (s) => ((season.at = s), label()), onFullscreen: () => toggleFullscreen() });
  const label = () => ui.setActive(season.at);
  const turnSeason = () => ((season.at = (season.at + 1) % 3), label());
  label();
  /** (for the film) the season exactly: `turned` 0..1, `fallen` 0..1, with the sun's maps and the air's light made
   * again for it before the next frame */
  const holdSeason = (turned: number, fallen: number) => {
    if (season.turned === turned && season.fallen === fallen && season.at === -1) return;
    season.at = -1;
    season.turned = turned;
    season.fallen = fallen;
    showSeason();
    lastFallen = forest.U.winter.value;
    season.settled = true;
    mapsDirty = true;
    airAll = true;
  };
  const stepSeason = () => {
    const now = performance.now(),
      dt = Math.min(0.1, (now - season.was) / 1000);
    season.was = now;
    const g = goal();
    const step = dt / 2.5;
    const toward = (v: number, t: number) => (Math.abs(t - v) <= step ? t : v + Math.sign(t - v) * step);
    let moved = false;
    if (season.at === 0) {
      // spring: the leaves come back and their colour goes back together
      const nt = toward(season.turned, g.turned),
        nf = toward(season.fallen, g.fallen);
      moved = nt !== season.turned || nf !== season.fallen;
      season.turned = nt;
      season.fallen = nf;
    } else if (season.turned !== g.turned) {
      season.turned = toward(season.turned, g.turned);
      moved = true;
    } else if (season.fallen !== g.fallen) {
      season.fallen = toward(season.fallen, g.fallen);
      moved = true;
    }
    if (moved) {
      showSeason();
      season.settled = false;
      seasonCtl.updateDisplay();
    }
    // the sun's maps follow the fall (every eighth frame while it goes, and once it is done)
    const fallenNow = forest.U.winter.value;
    if (fallenNow !== lastFallen && (frame - mapsAt >= 8 || !moved)) {
      mapsDirty = true;
      mapsAt = frame;
      lastFallen = fallenNow;
    }
    if (!moved && !season.settled) {
      airDirty = true;
      season.settled = true;
    }
  };
  const sf = gui.addFolder("season");
  const seasonCtl = sf
    .add({ get value() { return season.turned + season.fallen; }, set value(v: number) { season.turned = Math.min(1, v); season.fallen = Math.max(0, Math.min(1, v - 1)); season.at = -1; showSeason(); season.settled = false; label(); } }, "value", 0, 2, 0.01)
    .name("summer .. autumn .. winter");
  sf.add({ turnSeason }, "turnSeason").name("turn the season");
  lf.add(forest.U.shy, "value", -2, 3, 0.01).name("crowns shy of each other (m)");
  lf.add(U0.shadowSway, "value", 0, 4, 0.01).name("shafts sway with the crowns");
  lf.add(shafts.U.mist, "value", 0, 1, 0.01).name("mist in patches");
  lf.add(shafts.U.mistSize, "value", 1, 15, 0.1).name("mist patch size (m)");
  lf.add(motes.U.gain, "value", 0, 5, 0.01).name("dust in the light");
  lf.add(motes.U.size, "value", 0.005, 0.08, 0.001).name("dust size (m)");
  pf.add(state, "black", 0, 0.15, 0.001).name("crush below").onChange(applyLook);
  pf.addColor(state, "shadows").name("grade: shadows").onChange(applyLook);
  pf.addColor(state, "lights").name("grade: lights").onChange(applyLook);
  lf.addColor(state, "shaftTint").name("sun in the haze (tint)").onChange(applyLook);
  lf.addColor(state, "hazeTint").name("sky in the haze (tint)").onChange(applyLook);
  lf.addColor(state, "deep").name("the wood far off").onChange(applyLook);
  lf.add(state, "aureole", 0, 3, 0.01).name("glow about the sun").onChange(applyLook);

  // ---- the bird: on ahead of us at our pace, weaving once round a loose ring a loop, flapping slowly in three
  // stretches, gliding between, banked into the turn
  // (its path, `ring`, is set out with the wood, above: the limbs in its way droop out of it)
  const flapAt = (t: number) => {
    // two stretches a loop, each easing (smoothly, no corner) into its beats and out into a long glide
    const T = LOOP / 2,
      s = ((t % T) + T) % T;
    const on = state.flapShare * T;
    const ease = (x: number) => {
      const c = Math.min(1, Math.max(0, x));
      return c * c * (3 - 2 * c);
    };
    return ease(s / 1.4) * (1 - ease((s - on) / 1.8));
  };
  const birdAt = (t: number) => {
    const p = ring(t),
      ahead = ring(t + 0.05),
      behind = ring(t - 0.05);
    const fwd = ahead.clone().sub(behind).normalize();
    // bank by how fast it turns (towards the inside), a little nose up while it flaps
    const turnV = ahead.clone().add(behind).sub(p.clone().multiplyScalar(2)).divideScalar(0.0025);
    const inward = turnV.clone().sub(fwd.clone().multiplyScalar(turnV.dot(fwd)));
    const flap = flapAt(t);
    const up0 = new Vector3(0, 0, 1);
    const side = new Vector3().crossVectors(up0, fwd).normalize(); // its left
    // (by the turn's sideways part only, signed, and softly held under 0.3: the path also curves up and down, so the
    // turn is never quite nought, and banking by its size with the side's sign flipped the bank in one frame)
    const bank = 0.3 * Math.tanh((inward.dot(side) * 0.25) / 0.3);
    const up = up0.clone().applyAxisAngle(fwd, -bank);
    fwd.add(up.clone().multiplyScalar(0.12 * flap)).normalize();
    const left = new Vector3().crossVectors(up, fwd).normalize();
    up.crossVectors(fwd, left).normalize();
    return { p, fwd, left, up, flap, turn: bank };
  };
  const placeBird = (t: number) => {
    const b = birdAt(t);
    if (state.inspect) {
      // above the wood, in the open sun, flying level towards it (so the eye's place is in the bird's own terms)
      b.p.set(0, 0, 45);
      b.fwd.set(0, 1, 0);
      b.left.set(-1, 0, 0);
      b.up.set(0, 0, 1);
    }
    bird.group.position.copy(b.p);
    bird.group.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(b.fwd, b.left, b.up));
    const phase = (t / LOOP) * state.beats * Math.PI * 2;
    bird.pose(phase, b.flap, b.turn, (t / LOOP) * Math.PI * 2 * 4); // (air: four slow swells a loop)
    return b;
  };

  // ---- the walk: on along the lane at an even pace (P a loop), swaying a little, looking up the same way, the head
  // a little unsteady and drawn after the bird
  const walk = (t: number, b: ReturnType<typeof birdAt>) => {
    const a = (t / LOOP) * Math.PI * 2,
      k = state.sway;
    const on = travel(t);
    camera.position.set(home.pos.x + 0.5 * k * Math.sin(a), home.pos.y + on + 0.25 * k * Math.sin(2 * a), home.pos.z + 0.04 * k * Math.sin(8 * a));
    const at = home.at.clone().add(new Vector3(1.2 * k * Math.sin(a + 0.6), on, 0.8 * k * Math.sin(2 * a + 1.1)));
    at.lerp(b.p, state.follow);
    if (state.inspect) {
      const az = (state.inspectAz * Math.PI) / 180,
        el = (state.inspectEl * Math.PI) / 180;
      const off = new Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)).multiplyScalar(state.inspectDist);
      camera.position.copy(b.p).add(off);
      camera.lookAt(b.p);
      return;
    }
    camera.lookAt(at);
  };

  const frustum = new Frustum();
  let frame = 0;
  const api = { frame: 0 };
  const render = () => {
    stepSeason();
    const b = placeBird(state.time);
    if (state.walk) walk(state.time, b);
    else controls.update();
    // (the wind moves the leaves the sun's maps are drawn with too: drawn again every `mapsEvery` frames, the shafts
    // shimmer and drift with it)
    const every = (state as { mapsEvery?: number }).mapsEvery ?? 0;
    if (mapsDirty || (every > 0 && frame % every === 0)) {
      // (always the wood as the wind has it at time 0: the shafts' lookups are shifted from that pose by the sway,
      // so maps drawn at another moment, as the season changed, left the shafts off by a gust and the loop jumped)
      forest.U.time.value = 0;
      leafMap.render(renderer);
      barkMap.render(renderer);
      mapsDirty = false;
      airDirty = true;
    }
    if (airDirty) {
      airDirty = false;
      airNext = 0;
    }
    // (a few layers a frame, so it never stalls a frame long)
    if (airNext < air.layers) {
      const all = frame < 3 || airAll;
      airAll = false;
      air.render(renderer, airNext, all ? air.layers : airNext + 8);
      airNext = all ? air.layers : airNext + 8;
    }
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    forest.show(shown(camera.position.y, frustum), frustum);
    forest.U.time.value = state.time;
    shafts.update(camera, renderer);
    shafts.U.time.value = state.time;
    motes.update(camera, state.time);
    pipeline.render();
    stats.update();
    api.frame = ++frame;
    // (the loader goes once the wood is drawn and its light baked)
    if (frame === 3) {
      const loader = document.getElementById("loader");
      loader?.classList.add("gone");
      setTimeout(() => loader?.remove(), 1000);
    }
  };
  /** where the bird is in the picture (0..1 across, down) and how wide (of the width) */
  const birdScreen = () => {
    const p = bird.group.position.clone().project(camera);
    const span = (1.8 / camera.position.distanceTo(bird.group.position)) / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, span, dist: camera.position.distanceTo(bird.group.position), z: bird.group.position.z };
  };
  window.__nest = { holdSeason, renderer, fd, air, motes, frustum, shown, scene, bird, birdScreen, placeBird, state, applyLook, camera, controls, look, shafts, forest, render: () => {
      // (as three's own loop does each frame: its post passes draw once a node frame)
      const r = renderer as unknown as { _nodes: { nodeFrame: { update(): void; frameId: number } }; info: { frame: number } };
      r._nodes.nodeFrame.update();
      r.info.frame = r._nodes.nodeFrame.frameId;
      render();
    }, device: (renderer.backend as unknown as { device: GPUDevice }).device, get frame() { return api.frame; } };

  let last = performance.now();
  wrap.render = ({ playhead, recording }) => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (recording) state.time = playhead * LOOP;
    else if (state.play) state.time = (state.time + dt * state.speed) % LOOP;
    timeCtl.updateDisplay();
    render();
  };
  // ---- the frame: portrait as composed (540 × 960 at twice the pixels), or any shape (fullscreen, `?wide`):
  // landscape looks a little higher with a narrower lens, so the sun stands in the upper third and no more of the
  // wood is drawn than in portrait; the pixels are held under CAP (the browser scales the picture up the rest)
  const CAP = +(q.get("cap") ?? 4.2e6);
  const PORTRAIT_AIM = home.at.z,
    portraitFov = camera.fov;
  // (the lens and the aim follow the shape: 86° tall in portrait 9:16, 64° square, 50° at 16:9, looking from
  // 38° up to 46°; between, in proportion)
  const portraitPitch = (Math.atan2(PORTRAIT_AIM - home.pos.z, home.at.y - home.pos.y) * 180) / Math.PI;
  const byAspect = (a: number, at: [number, number, number]) => {
    const k = [9 / 16, 1, 16 / 9];
    if (a <= k[0]) return at[0];
    if (a >= k[2]) return at[2];
    const i = a < k[1] ? 0 : 1;
    return at[i] + ((at[i + 1] - at[i]) * (a - k[i])) / (k[i + 1] - k[i]);
  };
  const frameTo = (w: number, h: number, ratio: number) => {
    const a = w / h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h);
    renderer.domElement.style.transform = "none";
    camera.aspect = a;
    camera.fov = byAspect(a, [portraitFov, +(q.get("fovS") ?? 64), +(q.get("fovL") ?? 50)]);
    const pitch = (byAspect(a, [portraitPitch, +(q.get("pitchS") ?? 43), +(q.get("pitchL") ?? 46)]) * Math.PI) / 180;
    home.at.z = home.pos.z + (home.at.y - home.pos.y) * Math.tan(pitch);
    camera.updateProjectionMatrix();
  };
  const capped = (w: number, h: number) => Math.min(window.devicePixelRatio, Math.sqrt(CAP / (w * h)));
  function toggleFullscreen() {
    return document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  }
  const fit = () => {
    if (document.fullscreenElement || WIDE) frameTo(window.innerWidth, window.innerHeight, capped(window.innerWidth, window.innerHeight));
    else frameTo(540, 960, +(q.get("dpr") ?? 2));
  };
  document.addEventListener("fullscreenchange", fit);
  window.addEventListener("resize", () => (document.fullscreenElement || WIDE) && fit());
  window.addEventListener("keydown", (e) => e.key === "f" && !(e.target instanceof HTMLInputElement) && toggleFullscreen());
  if (WIDE) fit();
  wrap.resize = ({ width, height }) => {
    if (document.fullscreenElement || WIDE) return fit();
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  wrap.unload = () => {
    outlineChannel.close();
    renderer.dispose();
    gui.destroy();
  };
};

const settings: SketchSettings = { mode: "webgpu", dimensions: WIDE ? null : [540, 960], pixelRatio: WIDE ? window.devicePixelRatio : +(q.get("dpr") ?? 2), animate: true, duration: LOOP * 1000, exportFps: 60, framesFormat: ["webm"] };
ssam(sketch, settings);
