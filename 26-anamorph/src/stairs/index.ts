// Stairs in the sky: flights of stone stairs floating apart, a man climbing them, a camera that never stops turning.
// When he reaches the top of a flight the next one lines up with it, but only from where the camera is at that moment:
// it floats some way behind (lambda along the view), which an orthographic camera cannot show. He steps across; the
// camera turns on and the join comes apart behind him. Each flight is the last turned theta about one upright axis (and
// raised `rise`), and the camera turns theta a flight, so the picture repeats every flight. With no rise it is a ring
// of flights he climbs for ever (Penrose); with a rise, a tower.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { loadWalker } from "./walker";
import * as TSL from "three/tsl";
import {
  AnimationMixer,
  Box3,
  Bone,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardNodeMaterial,
  Object3D,
  OrthographicCamera,
  PCFShadowMap,
  Quaternion,
  Scene,
  Shape,
  SkinnedMesh,
  Vector3,
  WebGPURenderer,
  ACESFilmicToneMapping,
} from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, float, mix, smoothstep, pow, max, positionWorld, uniform, mx_fractal_noise_float, mx_noise_float, normalWorld } = T;

const deg = Math.PI / 180;
const look = {
  flights: 4, // in the ring (no rise): the turn a flight is 360 / flights
  turn: 90, // degrees a flight when there is a rise (a tower)
  rise: 0, // m the next flight's foot is above this one's: 0 is the endless ring
  steps: 11,
  stepRise: 0.2,
  width: 1.5,
  thick: 0.45,
  elevation: 32, // degrees the camera looks down
  azimuth: 35, // where round the camera is at a crossing
  view: 7.5, // half-height of the view, m
  walk: 1, // walking speed, times the clip's own
  hold: -1,
};

const walker = await loadWalker();

// ---- the layout: flight 0 in its own frame, then the turn that takes it to the next ----
function layout() {
  const n = look.steps;
  const r = look.stepRise;
  const a = walker.cycle / 2; // a tread for each step he takes
  const w = look.width;
  const H = n * r;
  const ring = look.rise <= 0;
  const theta = ring ? (2 * Math.PI) / Math.round(look.flights) : look.turn * deg;
  const el = look.elevation * deg;
  const d0 = new Vector3(-Math.cos(el) * Math.sin(look.azimuth * deg), -Math.sin(el), -Math.cos(el) * Math.cos(look.azimuth * deg));
  const rise = ring ? 0 : look.rise;
  const lambda = (H - rise) / Math.sin(el); // how far behind along the view the next flight floats
  const B0 = new Vector3(0, 0, 0);
  const A0 = new Vector3(w + (n - 1) * a, H, 0);
  const B1 = A0.clone().addScaledVector(d0, lambda);
  // S x = R (x - c) + c + (0, rise, 0) with S B0 = B1: (I - R) c = B1 - R B0 (horizontally)
  const cs = Math.cos(theta);
  const sn = Math.sin(theta);
  // R about y: (x, z) -> (c x + s z, -s x + c z)
  const rx = B1.x - (cs * B0.x + sn * B0.z);
  const rz = B1.z - (-sn * B0.x + cs * B0.z);
  // (I - R) = [[1 - c, -s], [s, 1 - c]]
  const det = (1 - cs) * (1 - cs) + sn * sn;
  const cx = ((1 - cs) * rx + sn * rz) / det;
  const cz = (-sn * rx + (1 - cs) * rz) / det;
  const c = new Vector3(cx, 0, cz);
  return { n, r, a, w, H, theta, el, rise, lambda, c, ring, A0, B0 };
}
type Lay = ReturnType<typeof layout>;

// a flight: its side profile (bottom landing, steps, top landing, a sloping underside) pushed out across its width
function flightGeometry(L: Lay) {
  const { n, r, a, w, H } = L;
  const t = look.thick;
  const s = new Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  for (let i = 1; i < n; i++) {
    s.lineTo(w / 2 + (i - 1) * a, i * r);
    s.lineTo(w / 2 + i * a, i * r);
  }
  const xe = w / 2 + (n - 1) * a;
  s.lineTo(xe, H);
  s.lineTo(xe + w, H);
  s.lineTo(xe + w, H - t);
  s.lineTo(xe, H - t);
  s.lineTo(w / 2, -t);
  s.lineTo(-w / 2, -t);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -w / 2);
  g.computeVertexNormals();
  return g;
}

// his way over flight 0 in a period: the second half of the turn on the bottom landing, the stairs, the first half of
// the turn on the top landing (where the crossing is). Returns position, heading and distance walked
function pathOf(L: Lay) {
  const { a, w, n, H, theta } = L;
  const X = new Vector3(1, 0, 0);
  const rotY = (v: Vector3, s: number) => v.clone().applyAxisAngle(new Vector3(0, 1, 0), s);
  const eIn = rotY(X, -theta); // the way the last flight went, in this one's frame
  const eOut = rotY(X, theta);
  const rr = w / 2;
  const Cb = new Vector3(0, 0, 0);
  const Ct = new Vector3(w + (n - 1) * a, H, 0);
  // a turn on a landing from entering along e1 to leaving along e2, about the inner corner
  const turnArc = (C: Vector3, e1: Vector3, e2: Vector3) => {
    const Q = C.clone().addScaledVector(e1, -rr).addScaledVector(e2, rr);
    const v0 = C.clone().addScaledVector(e1, -rr).sub(Q); // from Q to the entry
    const v1 = C.clone().addScaledVector(e2, rr).sub(Q);
    const ang = Math.acos(Math.max(-1, Math.min(1, v0.dot(v1) / (v0.length() * v1.length()))));
    const axis = new Vector3().crossVectors(v0, v1).normalize();
    return { Q, v0, ang, axis, len: ang * rr };
  };
  const bot = turnArc(Cb, eIn, X);
  const top = turnArc(Ct, X, eOut);
  const half = bot.len / 2;
  const stairLen = (n - 1) * a;
  const total = half + stairLen + top.len / 2;
  const at = (s: number) => {
    const p = new Vector3();
    const dir = new Vector3();
    if (s < half) {
      const u = (half + s) / bot.len;
      const v = bot.v0.clone().applyAxisAngle(bot.axis, u * bot.ang);
      p.copy(bot.Q).add(v);
      dir.copy(bot.axis).cross(v).normalize();
    } else if (s < half + stairLen) {
      const x = s - half;
      p.set(w / 2 + x, 0, 0);
      // up the stairs: the hips rise with the steps, eased at both ends
      const k = x / stairLen;
      p.y = H * k;
      dir.copy(X);
    } else {
      const u = (s - half - stairLen) / top.len;
      const v = top.v0.clone().applyAxisAngle(top.axis, u * top.ang);
      p.copy(top.Q).add(v);
      dir.copy(top.axis).cross(v).normalize();
    }
    return { p, dir };
  };
  return { at, total };
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();

  const scene = new Scene();
  // the sky all round: blue overhead going pale to the horizon, a floor of cloud below, soft clouds about
  // the sky all round: an orthographic camera looks the same way from every pixel, so the sky is a dome round the
  // scene, its colour by the direction from the middle; blue overhead going pale to the horizon, clouds, a floor of them
  // (so: the direction is made from the screen and the camera's axes, as a wide lens would see it)
  const camF = uniform(new Vector3(0, 0, -1));
  const camR = uniform(new Vector3(1, 0, 0));
  const camU = uniform(new Vector3(0, 1, 0));
  const uAsp = uniform(1);
  scene.backgroundNode = Fn(() => {
    const q = T.screenUV.mul(2.0).sub(1.0);
    const d = camF.add(camR.mul(q.x.mul(uAsp).mul(0.75))).add(camU.mul(q.y.negate().mul(0.75))).normalize();
    const y = d.y;
    // above: blue going pale to the horizon; below (where an eye looking down mostly sees): haze at the horizon
    // deepening to a clear blue straight down, high in the air
    const above = mix(vec3(0.62, 0.74, 0.88), vec3(0.2, 0.4, 0.72), pow(smoothstep(0.0, 1.0, y), 0.6));
    const below = mix(vec3(0.66, 0.76, 0.88), vec3(0.24, 0.44, 0.74), pow(smoothstep(0.0, -0.9, y), 0.55));
    const col = mix(below, above, smoothstep(-0.01, 0.01, y)).toVar();
    // clouds below, seen from over them: cumulus on a far plane, white tops, blue-grey shade, thinning to the horizon
    const pb = d.xz.div(max(y.negate(), 0.04)).mul(0.9);
    const nb = mx_fractal_noise_float(vec3(pb, 1.7), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covB = smoothstep(0.52, 0.7, nb).mul(smoothstep(-0.03, -0.18, y));
    const shadeB = mix(vec3(0.62, 0.68, 0.8), vec3(0.98, 0.97, 0.95), smoothstep(0.55, 0.8, nb));
    col.assign(mix(col, shadeB, covB.mul(0.9)));
    // and a few above
    const pa = d.xz.div(max(y, 0.04).add(0.1)).mul(1.2);
    const na = mx_fractal_noise_float(vec3(pa, 4.1), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covA = smoothstep(0.55, 0.75, na).mul(smoothstep(0.02, 0.12, y));
    col.assign(mix(col, vec3(0.97, 0.96, 0.95), covA.mul(0.85)));
    return col;
  })();
  const sunDir = new Vector3(-0.55, 0.75, 0.38).normalize();
  const sun = new DirectionalLight(new Color(1.0, 0.94, 0.84), 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  scene.add(new HemisphereLight(new Color(0.55, 0.7, 0.95), new Color(0.6, 0.56, 0.5), 1.1));

  const stone = new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  stone.colorNode = Fn(() => {
    const p = positionWorld;
    const n = mx_noise_float(p.mul(1.7)).mul(0.5).add(0.5);
    const f = mx_noise_float(p.mul(9.0)).mul(0.5).add(0.5);
    const base = mix(vec3(0.62, 0.58, 0.52), vec3(0.76, 0.72, 0.66), n.mul(0.7).add(f.mul(0.3)));
    // treads a little paler (worn), undersides darker
    return base.mul(mix(0.9, 1.06, smoothstep(0.3, 0.9, normalWorld.y)));
  })();
  void float;

  const world = new Group();
  scene.add(world);
  scene.add(walker.root);

  let L = layout();
  let path = pathOf(L);
  let period = 1; // seconds a flight (set by build)
  const flights: Mesh[] = [];
  const build = () => {
    L = layout();
    path = pathOf(L);
    for (const f of flights) {
      world.remove(f);
      f.geometry.dispose();
    }
    flights.length = 0;
    const g = flightGeometry(L);
    // the ring: all of them; a tower: enough below and above to fill the view
    const ks = L.ring ? [...Array(Math.round(look.flights)).keys()] : [...Array(13).keys()].map((i) => i - 6);
    for (const k of ks) {
      const m = new Mesh(g, stone);
      m.castShadow = true;
      m.receiveShadow = true;
      // S^k: turn k theta about the axis through c, raised k rise
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), k * L.theta);
      m.quaternion.copy(q);
      m.position.copy(L.c).sub(L.c.clone().applyQuaternion(q)).add(new Vector3(0, k * L.rise, 0));
      flights.push(m);
      world.add(m);
    }
    // a whole number of strides a flight, so the walk repeats with the picture
    const strides = Math.max(1, Math.round(path.total / walker.cycle));
    const speed = 1.15 * look.walk; // m/s
    period = path.total / speed;
    stridesPer = strides;
    console.log(`stairs: ${flights.length} flights, theta ${(L.theta / deg).toFixed(1)}, lambda ${L.lambda.toFixed(2)} m, ring radius ${Math.hypot(L.c.x, L.c.z).toFixed(2)} m, ${period.toFixed(2)} s a flight, ${strides} strides`);
  };
  let stridesPer = 1;
  build();

  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
  const target = new Vector3();
  const place = (t: number) => {
    // t: 0..1 through a flight. Camera azimuth reaches the crossing's at t = 1; it turns theta a flight
    const az = look.azimuth * deg + L.theta * (t - 1);
    const el = L.el;
    const d = new Vector3(-Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az));
    target.set(L.c.x, L.H * 0.5 + L.rise * t, L.c.z);
    cam.position.copy(target).addScaledVector(d, -200);
    camF.value.copy(d);
    camR.value.crossVectors(d, new Vector3(0, 1, 0)).normalize();
    camU.value.crossVectors(camR.value, d);
    uAsp.value = width / height;
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    const asp = width / height;
    const v = look.view;
    cam.left = -v * asp;
    cam.right = v * asp;
    cam.top = v;
    cam.bottom = -v;
    cam.updateProjectionMatrix();
    // him: along the way; just after a crossing he is still drawn at the last flight's depth (slid along the view,
    // which the camera cannot see) so its landing, in front, does not hide him; that slides away as he climbs
    const s = t * path.total;
    const { p, dir } = path.at(s);
    const back = 1 - smoothstep01(0.0, 0.45, t);
    p.addScaledVector(d, -L.lambda * back);
    walker.root.position.copy(p);
    walker.root.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
    walker.pose((t * stridesPer) % 1);
    // the sun follows the camera round, so the light on the picture repeats with it
    const sd = sunDir.clone().applyAxisAngle(new Vector3(0, 1, 0), az);
    sun.position.copy(target).addScaledVector(sd, 60);
    sun.target.position.copy(target);
    const R = Math.hypot(L.c.x, L.c.z) + L.w + 8;
    const sc = sun.shadow.camera;
    sc.left = -R;
    sc.right = R;
    sc.top = R;
    sc.bottom = -R;
    sc.near = 1;
    sc.far = 140;
    sc.updateProjectionMatrix();
  };
  const smoothstep01 = (a: number, b: number, x: number) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };

  const gui = new GUI({ title: "stairs" });
  gui.close();
  gui.add(look, "flights", 3, 8, 1).onFinishChange(build);
  gui.add(look, "turn", 30, 180, 1).onFinishChange(build);
  gui.add(look, "rise", 0, 3, 0.01).onFinishChange(build);
  gui.add(look, "steps", 4, 20, 1).onFinishChange(build);
  gui.add(look, "stepRise", 0.1, 0.4, 0.01).onFinishChange(build);
  gui.add(look, "width", 0.8, 3, 0.01).onFinishChange(build);
  gui.add(look, "thick", 0.1, 1.5, 0.01).onFinishChange(build);
  gui.add(look, "elevation", 10, 60, 0.1).onFinishChange(build);
  gui.add(look, "azimuth", -180, 180, 0.1).onFinishChange(build);
  gui.add(look, "view", 2, 30, 0.01);
  gui.add(look, "walk", 0.3, 2, 0.01).onFinishChange(build);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  const state = { hold: -1, frame: 0, pause: false, t: 0 };
  Object.assign(window, { __ana: { look, state, refresh: build, renderer, layout: () => L } });

  const clock0 = performance.now();
  wrap.render = () => {
    if (state.pause) return;
    // time in flights: one flight a period, for ever (the picture repeats every flight)
    const t = state.hold >= 0 ? state.hold : (((performance.now() - clock0) / 1000 / period) % 1);
    state.t = t;
    place(t);
    renderer.render(scene, cam);
    stats.update();
    state.frame++;
  };
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    renderer.dispose();
    gui.destroy();
    stats.dom.remove();
  };
  void Object3D;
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
