// Stairs seen from the side, turning: a column of identical straight flights hangs in the sky and the view goes round
// it half a turn each flight, so the man climbs bottom left to top right, the column swings, and he climbs bottom right
// to top left, always up. He walks straight, the same way, for ever: each flight is the last one's straight run on,
// slid back along the line of sight at the moment the view looks down the flights end-on, which an orthographic camera
// cannot see. With `stack` 1 the slide takes each flight back over the one below, so they stand in a column and he
// steps from the right end of one to the left end of the next without anyone seeing how.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  OrthographicCamera,
  PCFShadowMap,
  Quaternion,
  Scene,
  Shape,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { loadWalker } from "./walker";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, mix, smoothstep, pow, max, positionWorld, positionView, cameraNear, cameraFar, viewZToOrthographicDepth, uniform, mx_fractal_noise_float, mx_noise_float, normalWorld } = T;

const deg = Math.PI / 180;
const look = {
  steps: 16,
  stepRise: 0.19,
  tread: 0.3, // m; one step of his a tread
  landing: 5, // treads long
  width: 1.3,
  thick: 0.35,
  elevation: 10, // degrees the camera looks down along a flight
  elCross: 0, // and at a crossing (0: level, so each flight slides straight back and they stand evenly)
  cross: 90, // where round the view is at a crossing (90: down the flights)
  stack: 1, // how far back the next flight slides, in flight lengths (1: a column; 0: one straight stair)
  turnShare: 0.34, // share of a flight the half turn takes, around the crossing
  drift: 0.18, // share of the turn (and the rise) spread over the rest of the flight
  view: 6.4, // half-height of the view, m
  lift: 1.6, // the eye's height over the middle of a flight
  walk: 1.35, // pace, times the clip's own
  lean: 7, // degrees he leans into the climb
  sunTurn: 20, // the sun's azimuth: from the side of the flights, so their shadows fall clear of the ones below
  sunHeight: 58,
  fill: 0.9, // a light from the eye, so he is never a black figure against the sky
  follow: 0,
};

const smoother = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * u * (u * (u * 6 - 15) + 10);
};
const sstep = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const frac = (x: number) => x - Math.floor(x);

const walker = await loadWalker();

function layout() {
  const a = look.tread;
  const r = look.stepRise;
  const n = Math.round(look.steps);
  const w = Math.round(look.landing) * a;
  const H = n * r;
  const xe = w / 2 + (n - 1) * a;
  const L = xe + w / 2; // bottom landing's middle to top landing's middle: his way over one flight
  const el = look.elCross * deg;
  const phc = look.cross * deg;
  const dirAt = (phi: number, e: number) => new Vector3(-Math.cos(e) * Math.sin(phi), -Math.sin(e), -Math.cos(e) * Math.cos(phi));
  const dAt = (phi: number) => dirAt(phi, el);
  // crossing j (flight j-1 to flight j): the view's azimuth there, and how far along it flight j is slid back
  const phiOf = (j: number) => phc + Math.PI * j;
  const lam = (j: number) => {
    const d = dAt(phiOf(j));
    return Math.abs(d.x) > 1e-3 ? (-look.stack * L) / d.x : 0;
  };
  const step = (j: number) => new Vector3(L, H, 0).addScaledVector(dAt(phiOf(j)), lam(j));
  const D2 = step(1).add(step(2));
  const S1 = step(1);
  // flight j's origin: the middle of its bottom landing, at its floor
  const origin = (j: number) => {
    const i = Math.floor(j / 2);
    const o = D2.clone().multiplyScalar(i);
    if (j - 2 * i === 1) o.add(S1);
    return o;
  };
  // his floor, unrolled: as if the flights ran on straight (they do, in his own frame)
  const local = (x: number) => r * Math.min(n, Math.max(0, Math.floor((x - w / 2) / a) + 1));
  const floorAt = (s: number) => {
    const k = Math.floor(s / L);
    return k * H + local(s - k * L);
  };
  return { a, r, n, w, H, xe, L, el, phc, dAt, dirAt, phiOf, lam, origin, floorAt };
}
type Lay = ReturnType<typeof layout>;

// a flight: bottom landing, steps, top landing, a slab under, pushed out across its width
function flightGeometry(L: Lay) {
  const { n, r, a, w, H, xe } = L;
  const t = look.thick;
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
  // the underside: parallel to the line of the steps' inner corners, y = (x - w/2) r/a, a slab t thick
  const slope = r / a;
  const tv = t * Math.sqrt(1 + slope * slope);
  s.lineTo(w / 2 + (H - t + tv) / slope, H - t);
  s.lineTo(w / 2 + (tv - t) / slope, -t);
  s.lineTo(-w / 2, -t);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: look.width, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -look.width / 2);
  g.computeVertexNormals();
  return g;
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
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();

  const scene = new Scene();
  // the sky: an orthographic camera sees one direction from every pixel, so the sky is drawn as a wide lens would
  // see it from the camera's axes; blue going pale to a hazy horizon, clouds above and a floor of them below
  const camF = uniform(new Vector3(0, 0, -1));
  const camR = uniform(new Vector3(1, 0, 0));
  const camU = uniform(new Vector3(0, 1, 0));
  const uAsp = uniform(1);
  scene.backgroundNode = Fn(() => {
    const q = T.screenUV.mul(2.0).sub(1.0);
    const d = camF.add(camR.mul(q.x.mul(uAsp).mul(0.7))).add(camU.mul(q.y.negate().mul(0.7))).normalize();
    const y = d.y;
    const above = mix(vec3(0.66, 0.76, 0.88), vec3(0.22, 0.42, 0.74), pow(smoothstep(0.0, 1.0, y), 0.6));
    const below = mix(vec3(0.7, 0.78, 0.88), vec3(0.3, 0.48, 0.76), pow(smoothstep(0.0, -0.9, y), 0.55));
    const col = mix(below, above, smoothstep(-0.01, 0.01, y)).toVar();
    const pb = d.xz.div(max(y.negate(), 0.04)).mul(0.9);
    const nb = mx_fractal_noise_float(vec3(pb, 1.7), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covB = smoothstep(0.5, 0.7, nb).mul(smoothstep(-0.02, -0.14, y));
    const shadeB = mix(vec3(0.64, 0.7, 0.82), vec3(0.98, 0.97, 0.95), smoothstep(0.55, 0.8, nb));
    col.assign(mix(col, shadeB, covB.mul(0.92)));
    // cumulus above: flat-bottomed, lit tops, the far ones crowding to the horizon
    const pa = d.xz.div(max(y, 0.03).add(0.06)).mul(0.8);
    const na = mx_fractal_noise_float(vec3(pa, 4.1), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const covA = smoothstep(0.5, 0.72, na).mul(smoothstep(0.0, 0.06, y));
    const litA = mix(vec3(0.7, 0.74, 0.82), vec3(1.0, 0.99, 0.97), smoothstep(0.52, 0.85, na));
    col.assign(mix(col, litA, covA.mul(0.9)));
    return col;
  })();

  const sun = new DirectionalLight(new Color(1.0, 0.95, 0.86), 3.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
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
  // near a crossing he is drawn nearer than he is, along the view (the camera cannot see that): only his depth moves,
  // so the landing in front of the one he stands on does not hide him and his shadow stays at his feet. The shadow
  // pass draws with its own material, so it is not moved
  const uPull = uniform(0);
  walker.model.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const old = m.material as MeshStandardMaterial;
    const nm = new MeshStandardNodeMaterial();
    for (const k of ["map", "color", "roughness", "metalness", "normalMap", "normalScale", "roughnessMap", "metalnessMap", "emissive", "emissiveMap", "aoMap", "side", "alphaTest", "transparent", "opacity"] as const)
      if ((old as never)[k] !== undefined) (nm as never as Record<string, unknown>)[k] = (old as never)[k];
    nm.depthNode = viewZToOrthographicDepth(positionView.z.add(uPull), cameraNear, cameraFar);
    m.material = nm;
  });
  const world = new Group();
  scene.add(world);
  const K = 5;
  const flights: Mesh[] = [];
  let L = layout();
  let s0 = 0;
  let stride = 2 * L.a;
  const build = () => {
    L = layout();
    stride = 2 * L.a; // a whole walk cycle: two steps, two treads
    for (const f of flights) {
      world.remove(f);
      f.geometry.dispose();
    }
    flights.length = 0;
    const g = flightGeometry(L);
    for (let i = -K; i <= K; i++) {
      const m = new Mesh(g, stone);
      m.castShadow = true;
      m.receiveShadow = true;
      flights.push(m);
      world.add(m);
    }
    // the walk's phase so his left foot comes down with its middle on the middle of a tread (the right then does too)
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const sig = stride / walker.cycle;
    const probe = 0.06;
    s0 = frac((stride * pt + sig * walker.at(lf.z, pt) + probe - L.w / 2 - L.a / 2) / L.a) * L.a;
    console.log(
      `climb: flight ${L.L.toFixed(2)} m long, ${L.H.toFixed(2)} m high; slides ${L.lam(0).toFixed(2)} / ${L.lam(1).toFixed(2)} m; spacing ${(L.origin(1).y - L.origin(0).y).toFixed(2)} / ${(L.origin(2).y - L.origin(1).y).toFixed(2)} m; ${(L.L / L.a).toFixed(2)} treads a flight; ${(2 * L.L / speed()).toFixed(2)} s a loop`,
    );
  };
  const speed = () => (look.walk * stride) / walker.duration; // m/s
  build();

  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 800);
  const target = new Vector3();
  const fwd = new Vector3(1, 0, 0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbg: any = {};
  // where he is at tau (his feet's level, unrolled onto his flight), for following him
  const followAt = (tau: number) => {
    const k = Math.floor(tau);
    const S = tau * L.L;
    return L.origin(k).add(new Vector3(S - k * L.L, L.floorAt(S) - k * L.H, 0));
  };
  const place = (tau: number) => {
    const { L: Lf, H, dirAt, phiOf, lam, origin, floorAt } = L;
    // the view: the half turn around crossing m, a little of it spread through the flight
    const m = Math.floor(tau + 0.5);
    const v = tau + 0.5 - m;
    const q = look.turnShare;
    const G = look.drift * v + (1 - look.drift) * smoother((v - 0.5 + q / 2) / q);
    const phi = phiOf(m) + Math.PI * (G - 0.5);
    // the tilt: down along a flight, level at the crossing
    const nearX = 1 - smoother(Math.abs(v - 0.5) / (q / 2));
    const d = dirAt(phi, (look.elevation + (look.elCross - look.elevation) * nearX) * deg);
    const ctr = (j: number) => origin(j).add(new Vector3(Lf / 2, H / 2 + look.lift, 0));
    target.copy(ctr(m - 1)).lerp(ctr(m), G);
    // (follow: the eye on him instead, for looking closely)
    if (look.follow > 0) target.lerp(followAt(tau).add(new Vector3(0, 1.0, 0)), look.follow);
    cam.position.copy(target).addScaledVector(d, -300);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    const asp = width / height;
    cam.left = -look.view * asp;
    cam.right = look.view * asp;
    cam.top = look.view;
    cam.bottom = -look.view;
    cam.updateProjectionMatrix();
    camF.value.copy(d);
    camR.value.crossVectors(d, new Vector3(0, 1, 0)).normalize();
    camU.value.crossVectors(camR.value, d);
    uAsp.value = asp;

    for (let i = 0; i < flights.length; i++) flights[i].position.copy(origin(m - 1 + i - K));

    // him: walked S along his own straight way; on flight k
    const S = tau * Lf;
    const k = Math.floor(tau);
    const P = (S + s0) / stride;
    const sig = stride / walker.cycle;
    const probe = 0.06;
    const floors = walker.feet.map((f) => {
      const i = walker.idx(P);
      if (f.planted[i]) {
        const pt = f.lastTouch[i];
        const xs = S - frac(P - pt) * stride + sig * walker.at(f.z, pt);
        return floorAt(xs + probe);
      }
      const pl = f.lastLift[i];
      const pn = f.nextTouch[i];
      const dl = frac(P - pl);
      const dn = frac(pn - P);
      const xl = S - dl * stride + sig * walker.at(f.z, pl);
      const xn = S + dn * stride + sig * walker.at(f.z, pn);
      const u = dl / Math.max(dl + dn, 1e-6);
      const f0 = floorAt(xl + probe);
      const f1 = floorAt(xn + probe);
      // up early, to clear the nosing, and a little arc over it
      return f0 + (f1 - f0) * sstep(0.0, 0.55, u) + (f1 > f0 + 1e-3 ? 0.05 * Math.sin(Math.PI * u) : 0);
    });
    const rootY = 0.5 * (floors[0] + floors[1]) - 0.04;
    // just after a crossing onto the flight behind (or just before one onto the flight in front) he is drawn slid
    // toward us along the view to the other's landing, where he really is: its nearer landing must not hide him
    const dc = tau - m;
    const win = q * 0.6;
    const lm = lam(m);
    let pull = 0;
    if (dc < 0 && lm < 0) pull = -lm * (1 - sstep(0, win, -dc));
    if (dc >= 0 && lm > 0) pull = lm * (1 - sstep(0, win, dc));
    const base = origin(k);
    walker.root.position.set(base.x + S - k * Lf, base.y + rootY - k * H, base.z);
    uPull.value = pull;
    walker.root.rotation.set(0, Math.PI / 2, 0);
    dbg = { tau, m, k, pull, rootY, floors, base: base.toArray().map((x) => +x.toFixed(2)), pos: walker.root.position.toArray().map((x) => +x.toFixed(2)), o: [origin(m - 1), origin(m)].map((o) => o.toArray().map((x) => +x.toFixed(2))) };
    walker.root.updateMatrixWorld(true);
    walker.pose(P, 0.6);
    // lean into the climb
    const spine = walker.bones.get("spine");
    if (spine) {
      const axis = new Vector3(0, 0, 1).applyQuaternion(walker.root.quaternion).cross(new Vector3(0, 1, 0)).negate().normalize();
      const qd = new Quaternion().setFromAxisAngle(axis, look.lean * deg);
      const pw = spine.parent!.getWorldQuaternion(new Quaternion());
      const w = spine.getWorldQuaternion(new Quaternion()).premultiply(qd);
      spine.quaternion.copy(pw.invert().multiply(w));
      spine.updateMatrixWorld(true);
    }
    // the feet on their treads
    fwd.set(1, 0, 0);
    walker.feet.forEach((f, j) => {
      const lift = walker.at(f.y, P) - f.rest;
      const tl = new Vector3(walker.at(f.x, P), floors[j] - rootY + f.rest + lift, sig * walker.at(f.z, P));
      walker.ik(f, walker.root.localToWorld(tl), fwd);
    });

    // the sun stands still; the view goes a whole turn in a loop, so the light repeats with it
    const sa = look.sunTurn * deg;
    const sh = look.sunHeight * deg;
    const sd = new Vector3(Math.cos(sh) * Math.sin(sa), Math.sin(sh), Math.cos(sh) * Math.cos(sa));
    sun.position.copy(target).addScaledVector(sd, 60);
    sun.target.position.copy(target);
    fillL.intensity = look.fill;
    fillL.position.copy(target).addScaledVector(d, -50).add(new Vector3(0, 20, 0));
    fillL.target.position.copy(target);
    const R = 14;
    const sc = sun.shadow.camera;
    sc.left = -R;
    sc.right = R;
    sc.top = R;
    sc.bottom = -R;
    sc.near = 1;
    sc.far = 140;
    sc.updateProjectionMatrix();
  };

  const gui = new GUI({ title: "climb" });
  gui.close();
  for (const [k, lo, hi, st] of [
    ["steps", 4, 30, 1],
    ["stepRise", 0.1, 0.3, 0.005],
    ["tread", 0.2, 0.5, 0.005],
    ["landing", 2, 10, 1],
    ["width", 0.6, 3, 0.01],
    ["thick", 0.1, 1.5, 0.01],
    ["elevation", -20, 40, 0.1],
    ["elCross", -20, 40, 0.1],
    ["cross", 0, 180, 0.1],
    ["stack", -1, 1.5, 0.01],
    ["walk", 0.4, 2.5, 0.01],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st).onFinishChange(build);
  for (const [k, lo, hi, st] of [
    ["turnShare", 0.05, 1, 0.01],
    ["drift", 0, 1, 0.01],
    ["view", 2, 20, 0.01],
    ["lift", -3, 4, 0.01],
    ["lean", -10, 25, 0.1],
    ["sunTurn", -180, 180, 1],
    ["sunHeight", 5, 89, 1],
    ["fill", 0, 3, 0.01],
    ["follow", 0, 1, 0.01],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  const state = { hold: -1, frame: 0, pause: false, t: 0 };
  Object.assign(window, { __ana: { look, state, refresh: build, renderer, layout: () => L, dbg: () => dbg } });

  const clock0 = performance.now();
  wrap.render = () => {
    if (state.pause) return;
    // the loop is two flights (a whole turn); hold is 0..1 of it
    const loopS = (2 * L.L) / speed();
    const t = state.hold >= 0 ? state.hold : frac((performance.now() - clock0) / 1000 / loopS);
    state.t = t;
    place(2 * t);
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
