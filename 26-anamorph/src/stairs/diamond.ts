// A diamond of four flights of stairs in the sky, a man walking round it: up the two left sides, over the top, down
// the two right ones. The four flights are not joined: each lies in its own upright plane, one behind another, and
// the whole thing turns about the upright line through its middle. Seen straight along those planes' offset (from the
// front, and again from the back, mirrored) the four close into the diamond; in between they come apart. He takes
// half a turn over each flight, so he is at a corner each time it closes, and steps from one flight to the next
// there: metres apart, the same place in the picture. The eye is level at those two moments (and orthographic, unless
// lens is set), which is what makes the join exact.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  BufferGeometry,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardNodeMaterial,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Shape,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { loadWalker } from "./walker";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, mix, smoothstep, pow, max, positionWorld, uniform, mx_fractal_noise_float, mx_noise_float, normalWorld } = T;

const deg = Math.PI / 180;
const look = {
  steps: 14, // a flight's
  stepRise: 0.22,
  tread: 0.27, // m; one step of his a tread
  landing: 3, // treads long
  width: 1.3,
  thick: 0.35,
  sep: 2.6, // m between one flight's plane and the next
  order: 5, // which flight lies in which plane, of 24 ways: 5 (and its mirror 9) hides him least, 0 is like a screw
  tilt: 12, // degrees the eye rises by at the side views, to look down on the treads (level when the diamond closes)
  lens: 0, // degrees of view, top to bottom; 0 is orthographic (and only then is the join exact)
  view: 5.6, // half-height of the picture, m (more if the figure needs it: it is always all in the picture)
  lift: 0.7, // what the eye looks at, over the diamond's middle
  walk: 1.35,
  lean: 7,
  stance: 0.05, // m each foot is set out from where the clip has it
  sunTurn: 25,
  sunHeight: 55,
  fill: 1.3,
};

const sstep = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const frac = (x: number) => x - Math.floor(x);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

const walker = await loadWalker();

// ---- one flight, in its own frame: +x up the stairs, origin the middle of the bottom landing ----
const dims = () => ({ n: Math.round(look.steps), a: look.tread, r: look.stepRise, w: Math.round(look.landing) * look.tread, t: look.thick, wid: look.width });
const runOf = () => dims().w + (dims().n - 1) * dims().a; // landing middle to landing middle
const floorLocal = (x: number) => {
  const { n, a, r, w } = dims();
  return r * Math.min(n, Math.max(0, Math.floor((x - w / 2) / a) + 1));
};
// (the same without the steps: the line through their noses)
const rampLocal = (x: number) => {
  const { n, a, r, w } = dims();
  return r * clamp((x - w / 2) / a + 0.5, 0, n);
};
function flightGeometry() {
  const { n, a, r, w, t, wid } = dims();
  const H = n * r;
  const xe = w / 2 + (n - 1) * a;
  const s = new Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  for (let i = 1; i < n; i++) {
    s.lineTo(w / 2 + (i - 1) * a, i * r);
    s.lineTo(w / 2 + i * a, i * r);
  }
  s.lineTo(xe, H);
  s.lineTo(xe + w, H);
  s.lineTo(xe + w, H - t);
  const slope = r / a;
  const tv = t * Math.sqrt(1 + slope * slope);
  s.lineTo(w / 2 + (H - t + tv) / slope, H - t);
  s.lineTo(w / 2 + (tv - t) / slope, -t);
  s.lineTo(-w / 2, -t);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: wid, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -wid / 2);
  g.computeVertexNormals();
  return g;
}

// ---- the way round: four legs of one flight each, from the bottom corner: up to the left corner, up to the top,
// down to the right corner, down to the bottom. s is how far he has walked ----
const PERMS: number[][] = [];
{
  const go = (rest: number[], got: number[]) => {
    if (!rest.length) PERMS.push(got);
    rest.forEach((v, i) => go([...rest.slice(0, i), ...rest.slice(i + 1)], [...got, v]));
  };
  go([0, 1, 2, 3], []);
}
const way = () => {
  const { n, r } = dims();
  const L = runOf();
  const H = n * r;
  const SN = 4 * L;
  const p = PERMS[clamp(Math.round(look.order), 0, 23)];
  const z = p.map((v) => (v - 1.5) * look.sep);
  // each leg's flight: where its bottom landing is, which way it climbs; and which way he goes along it
  const legs = [
    { ox: 0, oy: 0, up: -1, dir: -1, x0: 0, rise: true },
    { ox: -L, oy: H, up: 1, dir: 1, x0: -L, rise: true },
    { ox: L, oy: H, up: -1, dir: 1, x0: 0, rise: false },
    { ox: 0, oy: 0, up: 1, dir: -1, x0: L, rise: false },
  ];
  const at = (s: number) => {
    const q = ((s % SN) + SN) % SN;
    const k = Math.min(3, Math.floor(q / L));
    return { k, x: q - k * L, q };
  };
  const height = (s: number, f: (x: number) => number) => {
    const { k, x } = at(s);
    return legs[k].oy + f(legs[k].rise ? x : L - x);
  };
  return { L, H, SN, z, legs, at, floorAt: (s: number) => height(s, floorLocal), rampAt: (s: number) => height(s, rampLocal) };
};
type Way = ReturnType<typeof way>;

// how much of the loop he is hidden behind a flight nearer the eye, for the planes as they are now (of his feet,
// middle and head, the share that cannot be seen)
const hiddenShare = () => {
  const W = way();
  const { n, a, r, w, t, wid } = dims();
  const { L, SN } = W;
  const slope = r / a;
  const inside = (x: number, y: number) => x > -w / 2 && x < L + w / 2 && y < floorLocal(x) && y > Math.min(Math.max((x - w / 2) * slope - t * Math.sqrt(1 + slope * slope), -t), n * r - t);
  const M = 720;
  let hid = 0;
  for (let m = 0; m < M; m++) {
    const S = ((m + 0.5) / M) * SN;
    const { k, x } = W.at(S);
    const lg = W.legs[k];
    const phi = (Math.PI * S) / L;
    const el = look.tilt * Math.sin(phi) ** 2 * deg;
    const e = [Math.cos(el) * Math.sin(phi), Math.sin(el), Math.cos(el) * Math.cos(phi)]; // toward the eye
    for (const h of [0.25, 1.0, 1.65]) {
      const p = [lg.x0 + lg.dir * x, W.floorAt(S) + h, W.z[k]];
      let covered = false;
      for (let j = 0; j < 4 && !covered; j++) {
        if (Math.abs(e[2]) < 1e-6) continue;
        // where the line to the eye is within flight j's width
        const t0 = (W.z[j] - wid / 2 - p[2]) / e[2];
        const t1 = (W.z[j] + wid / 2 - p[2]) / e[2];
        const ta = Math.max(Math.min(t0, t1), j === k ? 0.35 : 0.05); // (his own flight too: its stairs ahead of him, toward the eye)
        const tb = Math.max(t0, t1);
        for (let q = 0; q <= 8 && tb > ta && !covered; q++) {
          const tt = ta + ((tb - ta) * q) / 8;
          covered = inside(W.legs[j].up * (p[0] + e[0] * tt - W.legs[j].ox), p[1] + e[1] * tt - W.legs[j].oy);
        }
      }
      if (covered) hid++;
    }
  }
  return hid / (3 * M);
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();

  const scene = new Scene();
  // the sky, as a wide lens would see it from where the eye is (an orthographic eye sees one point of it): blue
  // going pale to a hazy horizon, clouds above and a floor of them below
  const camF = uniform(new Vector3(0, 0, -1));
  const camR = uniform(new Vector3(1, 0, 0));
  const camU = uniform(new Vector3(0, 1, 0));
  const uAsp = uniform(1);
  const hazeCol = vec3(0.7, 0.78, 0.88);
  scene.backgroundNode = Fn(() => {
    const q = T.screenUV.mul(2.0).sub(1.0);
    const d = camF
      .add(camR.mul(q.x.mul(uAsp).mul(0.7)))
      .add(camU.mul(q.y.negate().mul(0.7)))
      .normalize();
    const y = d.y;
    const above = mix(vec3(0.66, 0.76, 0.88), vec3(0.22, 0.42, 0.74), pow(smoothstep(0.0, 1.0, y), 0.6));
    const below = mix(hazeCol, vec3(0.3, 0.48, 0.76), pow(smoothstep(0.0, -0.9, y), 0.55));
    const col = mix(below, above, smoothstep(-0.01, 0.01, y)).toVar();
    const pb = d.xz.div(max(y.negate(), 0.04)).mul(0.9);
    const nb = mx_fractal_noise_float(vec3(pb, 1.7), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covB = smoothstep(0.5, 0.7, nb).mul(smoothstep(-0.02, -0.14, y));
    const shadeB = mix(vec3(0.64, 0.7, 0.82), vec3(0.98, 0.97, 0.95), smoothstep(0.55, 0.8, nb));
    col.assign(mix(col, shadeB, covB.mul(0.92)));
    const pa = d.xz.div(max(y, 0.03).add(0.06)).mul(0.8);
    const na = mx_fractal_noise_float(vec3(pa, 4.1), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covA = smoothstep(0.5, 0.72, na).mul(smoothstep(0.0, 0.06, y));
    const litA = mix(vec3(0.7, 0.74, 0.82), vec3(1.0, 0.99, 0.97), smoothstep(0.52, 0.85, na));
    col.assign(mix(col, litA, covA.mul(0.9)));
    return col;
  })();

  const sun = new DirectionalLight(new Color(1.0, 0.95, 0.86), 3.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const fillL = new DirectionalLight(new Color(1, 0.97, 0.93), 1);
  scene.add(fillL, fillL.target);
  scene.add(new HemisphereLight(new Color(0.6, 0.72, 0.95), new Color(0.7, 0.68, 0.64), 1.2));

  const stone = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  stone.colorNode = Fn(() => {
    const p = positionWorld;
    const n = mx_noise_float(p.mul(1.3)).mul(0.5).add(0.5);
    const f = mx_noise_float(p.mul(11.0)).mul(0.5).add(0.5);
    const base = mix(vec3(0.6, 0.57, 0.52), vec3(0.74, 0.71, 0.66), n.mul(0.6).add(f.mul(0.4)));
    return base.mul(mix(0.88, 1.06, smoothstep(0.3, 0.9, normalWorld.y)));
  })();

  scene.add(walker.root);
  // He is drawn where he is: in the plane of the flight he is on, in front of what is behind it and behind what is in
  // front. Nothing needs hiding at a corner: the two landings cover each other exactly then, and the flight that is
  // nearer slides off him as it comes into line.
  const world = new Group();
  scene.add(world);
  let geo: BufferGeometry | null = null;
  let W!: Way;
  let s0 = 0;
  let stride = 2 * look.tread;
  const speed = () => (look.walk * stride) / walker.duration; // m/s
  const build = () => {
    W = way();
    stride = 2 * look.tread;
    geo?.dispose();
    geo = flightGeometry();
    world.clear();
    W.legs.forEach((lg, k) => {
      const mesh = new Mesh(geo!, stone);
      mesh.position.set(lg.ox, lg.oy, W.z[k]);
      mesh.rotation.y = lg.up > 0 ? 0 : Math.PI;
      // (no shadows from the flights: thrown from one plane onto another they would give the gap away when the
      // diamond is closed, and his light would jump as he steps across; they take his)
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      world.add(mesh);
    });
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const sg = stride / walker.cycle;
    const { a, w, n } = dims();
    s0 = frac((stride * pt + sg * walker.at(lf.z, pt) + 0.06 - w / 2 - a / 2) / a) * a;
    console.log(
      `diamond: four flights of ${n} steps, ${W.L.toFixed(2)} m along and ${W.H.toFixed(2)} m up each (${((Math.atan2(look.stepRise, look.tread) * 180) / Math.PI).toFixed(0)} deg); planes at ${W.z.map((v) => v.toFixed(1)).join(" ")} m; ${(W.SN / speed()).toFixed(1)} s a loop, two turns`,
    );
  };
  build();

  const camO = new OrthographicCamera(-1, 1, 1, -1, 1, 600);
  const camP = new PerspectiveCamera(10, 1, 1, 1000);
  let cam: OrthographicCamera | PerspectiveCamera = camO;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbg: any = {};
  const place = (t: number) => {
    const { L, H, SN } = W;
    const S = frac(t + 0.5) * SN; // (the loop starts with him on top, the diamond closed)
    const { k, x } = W.at(S);
    const lg = W.legs[k];
    // (it turns the way that has him climb away from the eye and come down toward it: the other way, the stairs
    // ahead of him, rising toward a level eye, hide him for a quarter of the loop)
    // the eye: round the middle at a steady rate, half a turn a flight; from the front at the bottom and top corners,
    // from the back at the left and right ones
    const phi = (Math.PI * S) / L;
    const el = look.tilt * Math.sin(phi) ** 2 * deg;
    const u = new Vector3(-Math.cos(el) * Math.sin(phi), -Math.sin(el), -Math.cos(el) * Math.cos(phi));
    const right = new Vector3(Math.cos(phi), 0, -Math.sin(phi));
    const up = new Vector3().crossVectors(right, u);
    const target = new Vector3(0, H + look.lift, 0);
    const asp = width / height;
    // wide enough for the diamond from the front and for the four planes from the side
    const { w, wid } = dims();
    const view = Math.max(look.view, (Math.max(L + w / 2, 1.5 * look.sep + wid / 2) + 0.7) / asp);
    if (look.lens > 0.01) {
      const D = view / Math.tan((look.lens * deg) / 2);
      camP.fov = look.lens;
      camP.aspect = asp;
      camP.near = Math.max(1, D - 200);
      camP.far = D + 200;
      camP.position.copy(target).addScaledVector(u, -D);
      cam = camP;
    } else {
      camO.left = -view * asp;
      camO.right = view * asp;
      camO.top = view;
      camO.bottom = -view;
      camO.position.copy(target).addScaledVector(u, -300);
      cam = camO;
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(cam.position.clone().add(u));
    cam.updateProjectionMatrix();
    camF.value.copy(u);
    camR.value.copy(right);
    camU.value.copy(up);
    uAsp.value = asp;

    // him: where along the way, turned about at the left and right corners (through facing the eye), going straight
    // on over the top and the bottom
    let xw = lg.x0 + lg.dir * x;
    let yaw = (lg.dir * Math.PI) / 2;
    const tw = 0.36;
    for (const [Sc, xc, sgn] of [
      [L, -L, 1],
      [3 * L, L, -1],
    ]) {
      const d = S - Sc;
      if (Math.abs(d) < tw) xw = xc + sgn * ((d * d) / (2 * tw) + tw / 2); // (a rounded turn, not quite to the middle)
      if (Math.abs(d) < 0.5) yaw = (-sgn * Math.PI) / 2 - sgn * Math.PI * sstep(-0.5, 0.5, d);
    }
    const ph = (S + s0) / stride;
    const sg = stride / walker.cycle;
    const probe = 0.06;
    // a swinging foot's floor, from the tread it left to the one it lands on, two treads on, by how far along it is
    // (q): one tread's height as it passes the first nose (a quarter of the way), the other as it passes the second
    // (three quarters). Up, it has each before the nose; down, only after
    const swing = (f0: number, f1: number, q: number) => {
      const h = 0.5 * (f1 - f0);
      const two = h >= 0 ? sstep(0.0, 0.2, q) + sstep(0.45, 0.7, q) : sstep(0.25, 0.42, q) + sstep(0.78, 1.0, q);
      return f0 + h * two + (Math.abs(h) > 1e-3 ? 0.035 * Math.sin(Math.PI * q) : 0);
    };
    const floors = walker.feet.map((ft) => {
      const i = walker.idx(ph);
      if (ft.planted[i]) {
        const pt = ft.lastTouch[i];
        return W.floorAt(S - frac(ph - pt) * stride + sg * walker.at(ft.z, pt) + probe);
      }
      const pl = ft.lastLift[i];
      const pn = ft.nextTouch[i];
      const sl = S - frac(ph - pl) * stride + sg * walker.at(ft.z, pl);
      const sn = S + frac(pn - ph) * stride + sg * walker.at(ft.z, pn);
      const q = clamp((S + sg * walker.at(ft.z, ph) - sl) / Math.max(sn - sl, 1e-6), 0, 1);
      return swing(W.floorAt(sl + probe), W.floorAt(sn + probe), q);
    });
    const rootY = 0.5 * (floors[0] + floors[1]) - 0.04;
    walker.root.position.set(xw, rootY, W.z[k]);
    walker.root.rotation.set(0, yaw, 0);
    walker.root.scale.setScalar(1);
    walker.root.updateMatrixWorld(true);
    walker.pose(ph, 0.6);
    const fwd = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const spine = walker.bones.get("spine");
    if (spine) {
      // leaning into the climb, back a little on the way down
      const slope = (W.rampAt(S + 0.5) - W.rampAt(S - 0.5)) / (look.stepRise / look.tread);
      const lean = look.lean * (slope > 0 ? slope : 0.45 * slope);
      const qd = new Quaternion().setFromAxisAngle(new Vector3(fwd.z, 0, -fwd.x), lean * deg);
      const pw = spine.parent!.getWorldQuaternion(new Quaternion());
      const w = spine.getWorldQuaternion(new Quaternion()).premultiply(qd);
      spine.quaternion.copy(pw.invert().multiply(w));
      spine.updateMatrixWorld(true);
    }
    walker.feet.forEach((ft, j) => {
      const lift = walker.at(ft.y, ph) - ft.rest;
      // (the clip walks a line, ankles 6 cm either side of it: on stairs the feet are set a little wider)
      const tl = new Vector3(walker.at(ft.x, ph) + (j ? -1 : 1) * look.stance, floors[j] - rootY + ft.rest + lift, sg * walker.at(ft.z, ph));
      walker.ik(ft, walker.root.localToWorld(tl), fwd);
    });
    // (for looking at him closely: where he is in the picture, 0..1)
    cam.updateMatrixWorld();
    const pr = walker.root.position
      .clone()
      .add(new Vector3(0, 0.9, 0))
      .project(cam);
    dbg = { S, k, x, phi, scr: [(pr.x + 1) / 2, (1 - pr.y) / 2] };

    // the sun stands still; the eye goes whole turns in a loop, so the light repeats with it
    const sa = look.sunTurn * deg;
    const sh = look.sunHeight * deg;
    const sd = new Vector3(Math.cos(sh) * Math.sin(sa), Math.sin(sh), Math.cos(sh) * Math.cos(sa));
    const mid = new Vector3(0, H, 0);
    sun.position.copy(mid).addScaledVector(sd, 80);
    sun.target.position.copy(mid);
    const R = Math.max(L, H, 1.5 * look.sep) + 4;
    const sc = sun.shadow.camera;
    sc.left = -R;
    sc.right = R;
    sc.top = R;
    sc.bottom = -R;
    sc.near = 1;
    sc.far = 180;
    sc.updateProjectionMatrix();
    fillL.intensity = look.fill;
    fillL.position
      .copy(mid)
      .addScaledVector(u, -50)
      .add(new Vector3(0, 20, 0));
    fillL.target.position.copy(mid);
  };

  const gui = new GUI({ title: "diamond" });
  gui.close();
  for (const [k, lo, hi, st] of [
    ["steps", 6, 30, 1],
    ["stepRise", 0.1, 0.3, 0.005],
    ["tread", 0.2, 0.5, 0.005],
    ["landing", 2, 10, 1],
    ["width", 0.6, 3, 0.01],
    ["thick", 0.1, 1.5, 0.01],
    ["sep", 0, 12, 0.1],
    ["order", 0, 23, 1],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st).onFinishChange(build);
  for (const [k, lo, hi, st] of [
    ["tilt", -30, 30, 0.1],
    ["lens", 0, 40, 0.1],
    ["view", 2, 20, 0.01],
    ["lift", -3, 4, 0.01],
    ["walk", 0.4, 2.5, 0.01],
    ["lean", -10, 25, 0.1],
    ["stance", 0, 0.15, 0.005],
    ["sunTurn", -180, 180, 1],
    ["sunHeight", 5, 89, 1],
    ["fill", 0, 3, 0.01],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  const state = { hold: -1, frame: 0, pause: false, t: 0 };
  Object.assign(window, { __ana: { look, state, refresh: build, renderer, dbg: () => dbg, hiddenShare } }); // (hiddenShare: to compare the 24 orders)

  const clock0 = performance.now();
  wrap.render = () => {
    if (state.pause) return;
    const loopS = W.SN / speed();
    const t = state.hold >= 0 ? state.hold : frac((performance.now() - clock0) / 1000 / loopS);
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
