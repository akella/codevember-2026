// Two worlds, one camera move, as a loop. Flying up over a city, the towers of one district line up into a whale; at that
// moment the picture belongs to both worlds, and the camera goes on under water. Later it falls in beside a fish in a
// school, and at the second swap the fish is a blue car with a fish on its side, the ocean a mural on the wall behind it;
// the camera follows the car a little, rises over the roofs, and the climb becomes the next dive at the whale.
//
// How a swap is exact: both worlds share one frame of metres, so one camera works in both. At a swap time the camera
// stands at a swap point C. Each world is drawn once from C (a "snapshot", wider than the view so the camera can turn).
// Around it every pixel is put back where it came from in its own world (depth) and looked up in the other world's
// snapshot from C. The world we come from shows mix(own, other snapshot, b), the world we go to mix(other snapshot, own, b):
// at C these are the same picture for any b, so changing worlds then is invisible, and around it each world wears the
// other's picture, stuck to its own surfaces. Turning the camera has no parallax, and things moving with the camera have
// none either, so the second swap rides with the fish and the car at one speed.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  DepthTexture,
  DirectionalLight,
  HalfFloatType,
  Matrix4,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  QuadMesh,
  RenderTarget,
  SkinnedMesh,
  Vector3,
  Vector2,
  WebGPURenderer,
} from "three/webgpu";
import { makeCity, BLOCK, NB } from "./city";
import { makeAtlas } from "./city/atlas";
import { makeOcean } from "./ocean";
import { makePages } from "./pages";
import { loadSaba, makeSchool } from "./fish";
import { caustics, makeForest } from "./forest";
import { makeKelp } from "./kelp";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, texture, uniform, screenUV, vec2, vec3, vec4, mix, smoothstep, select, mx_noise_float, perspectiveDepthToViewZ, abs, max, If, dot, floor, fract, sin, float } = T;

const deg = Math.PI / 180;
const DURATION = 54; // seconds, the whole loop
// times are story seconds: 0 is the camera starting to rise off the car's street, and the loop's first frame is `start`
const look = {
  hold: -1, // playhead to hold, -1 plays
  start: 3, // story second shown at the loop's first frame (on the way up over the city)
  swap1: 20, // city -> ocean, at the shadow whale
  swap2: 0, // ocean -> city: worked out from the way down (distance and speeds), the fish becoming the car
  window: 1.7, // dissolve half-width, seconds
  spread: 0.55, // how unevenly the picture turns over (noise, stuck to the world)
  lead: 0.7, // how far ahead the whale turns over
  speed: 75, // m/s through the first swap point, aimed at the whale's nose
  slow: 16, // m/s it brakes to just after the swap, hanging back so the whole whale stays in view as it swims off
  slowIn: 3, // seconds braking to that
  watch: 4, // seconds held at it, watching the whale go and the pages part
  up: 4, // seconds speeding up from it down the way to the floor
  peak: 120, // m/s on down the line under water (high over open water it hardly reads as fast)
  brake: 5.5, // seconds braking to the hero's speed
  besideHold: 4, // seconds beside the fish before the second swap
  arc: 250, // m: the radius the line bends level with, near the floor
  level: 60, // m of level run before the hero
  lookAhead: 260, // m along the way ahead the camera looks, under water
  follow: 2.5, // seconds with the car before the parting look
  partLen: 4.2, // the parting look: slowing as the car drives on, craning up and back to see the whole mural
  partBack: 40,
  partUp: 19,
  partSlow: 1.5,
  liftLen: 110, // m flown while rising out of the street
  roofLen: 160, // m (at least) low over the roofs
  roofY: 55, // m up over the roofs (they are up to ~45 m)
  roofPitch: 14, // degrees down it looks over the roofs
  climbLen: 460, // m flown (along the street) climbing to the crest
  crestSpeed: 35, // m/s over the crest, into the dive
  crestEase: 3, // seconds it eases to that
  h0: 4, // m added to the height in the flight's speed (speed ~ height + h0)
  vmax: 150, // m/s, the most it flies at over the city
  glance: -10, // degrees: a look away and back while pulling back (minus is right)
  overshoot: 230, // m past and over the nose the dive aims: the way down then clears the whale (~140 m from its axis) as it swims across
  lead_in: 3, // seconds the dive runs from crest speed to full speed at the swap
  roll: 1, // how hard the camera banks
  whaleLength: 460,
  whaleY: 170,
  swimSpeed: 18, // m/s along its heading, after the swap
  swimStart: 2.5, // seconds the whale takes to get going from the swap
  swimRate: 1, // swim cycle speed
  flip: 0,
  camAz: 15, // where the first swap point is, seen from the whale
  camEl: 40,
  camDist: 560,
  fov: 50,
  heroSpeed: 13, // m/s, the fish and the car
  heroLength: 4.6, // m: the saba, whole, on the truck's box (4.6 x 2.2 m, seen from the side camera a little smaller)
  heroY: 2.1, // m: the fish's middle, the middle of the box's side
  heroX: 278, // where the car is at the second swap, along its street (near the block's end, so the mural runs on ahead)
  heroStreet: 8, // which street (z = 100 n), driving toward -x in its outer lane
  camSide: 8, // the camera beside the fish and car: how far to the side,
  camUp: 0.3, // how far up,
  camBack: 0.4, // how far behind
  smooth: 1, // seconds: how much the camera's path is smoothed
  bank: 0, // how much the camera leans into turns over the city (off: the path has no turns now)
  lights: 0.25,
  bloomCity: 1,
  bloomOcean: 0.6,
  cityOnWhale: 0.85, // how much of the city the whale wears at the swap
  cityStays: 0.55, // and keeps
  fadeTo: 5, // seconds the whale takes to go from buildings to skin
  buildingsHold: 3.5, // seconds the whale swims as the buildings, whole
  pageNear: 320, // nearest a page is at the swap (metres): farther pages part more slowly
  pageBias: 0.7, // under 1 puts more pages far off
  pagePace: 0.55, // how fast the pages drift and turn to paper
  glow: 1, // lit windows glowing on the whale
  carve: 2.5, // how deep the city's lines cut into the whale's skin
  ink: 1, // newsprint on the pages
  fog: 0.0013,
  floorFog: 0.015, // extra fog down by the floor, fading over ~22 m of height
  rays: 1, // shafts of sunlight under water
  view: 0, // 0 final, 1 city alone, 2 ocean alone, 3 whale outline over the city
  side: 0, // 0 by time, 1 city, 2 ocean
  free: 0, // orbit the camera yourself
  model: "whale",
};
const views = { final: 0, "city alone": 1, "ocean alone": 2, "outline over city": 3 };
const story = (t: number) => (((t * DURATION + look.start) % DURATION) + DURATION) % DURATION;
const playheadOf = (sec: number) => ((((sec - look.start) / DURATION) % 1) + 1) % 1;

// cubic through keyed values with Catmull-Rom slopes over uneven times
function keyed<V extends number | Vector3>(keys: [number, V][], t: number): V {
  const n = keys.length;
  if (t <= keys[0][0]) return clone(keys[0][1]);
  if (t >= keys[n - 1][0]) return clone(keys[n - 1][1]);
  let i = 0;
  while (keys[i + 1][0] < t) i++;
  const [t0, p0] = keys[i];
  const [t1, p1] = keys[i + 1];
  const slope = (k: number): V => {
    const a = keys[Math.max(0, k - 1)];
    const b = keys[Math.min(n - 1, k + 1)];
    return scale(sub(b[1], a[1]), 1 / (b[0] - a[0]));
  };
  const h = t1 - t0;
  const u = (t - t0) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const m0 = scale(slope(i), h);
  const m1 = scale(slope(i + 1), h);
  return add(add(scale(p0, 2 * u3 - 3 * u2 + 1), scale(m0, u3 - 2 * u2 + u)), add(scale(p1, -2 * u3 + 3 * u2), scale(m1, u3 - u2)));
}
function clone<V>(v: V): V {
  return (typeof v === "number" ? v : (v as unknown as Vector3).clone()) as V;
}
function add<V>(a: V, b: V): V {
  return (typeof a === "number" ? (a as number) + (b as number) : (a as unknown as Vector3).clone().add(b as unknown as Vector3)) as V;
}
function sub<V>(a: V, b: V): V {
  return (typeof a === "number" ? (a as number) - (b as number) : (a as unknown as Vector3).clone().sub(b as unknown as Vector3)) as V;
}
function scale<V>(a: V, s: number): V {
  return (typeof a === "number" ? (a as number) * s : (a as unknown as Vector3).clone().multiplyScalar(s)) as V;
}
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const params = new URLSearchParams(location.search);
  if (params.get("model")) look.model = params.get("model")!;
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  await renderer.init();
  flattenSwizzles(renderer);

  const camera = new PerspectiveCamera(look.fov, width / height, 2, 20000);
  const snapCam = new PerspectiveCamera(90, 1, 2, 20000);

  // render targets: the view (colour + depth), the snapshots from both swap points, the whale's outline (and its depth),
  // the hero car's depth from the second swap point
  const rt = (w: number, h: number) => new RenderTarget(w, h, { type: HalfFloatType, depthTexture: new DepthTexture(w, h) });
  let main = rt(canvas.width, canvas.height);
  const SNAP = 2048;
  const snapCity = rt(SNAP, SNAP);
  const snapOcean = rt(SNAP, SNAP);
  const snap2City = rt(SNAP, SNAP);
  const snap2Ocean = rt(SNAP, SNAP);
  const muralRT = new RenderTarget(4096, 1536, { type: HalfFloatType });
  const muralCam = new PerspectiveCamera(90, 1, 2, 20000);
  const muralView = uniform(new Matrix4());
  const muralProj = uniform(new Matrix4());
  const MASK = 1024;
  const mask = new RenderTarget(MASK, MASK, { depthTexture: new DepthTexture(MASK, MASK) });
  const carMask = new RenderTarget(MASK, MASK, { depthTexture: new DepthTexture(MASK, MASK) });
  const snapView = uniform(new Matrix4());
  const snapProj = uniform(new Matrix4());
  const snap2View = uniform(new Matrix4());
  const snap2Proj = uniform(new Matrix4());
  const sNear = uniform(snapCam.near);
  const sFar = uniform(snapCam.far);
  const uK = uniform(0.6); // how much city the whale wears now
  const uGlow = uniform(1);
  const uInk = uniform(1);
  const uCarve = uniform(2.5);
  const uFull = uniform(1);
  const uPageAge = uniform(0);
  const uArtOn = uniform(1);
  const uCarAt = uniform(new Matrix4());
  const skin = { citySnap: snapCity.texture, whaleDepth: mask.depthTexture!, snapView, snapProj, sNear, sFar, k: uK, glow: uGlow, carve: uCarve, full: uFull };
  const art = { ocean: snap2Ocean.texture, carDepth: carMask.depthTexture!, view: snap2View, proj: snap2Proj, near: sNear, far: sFar, on: uArtOn, carAt: uCarAt, mural: muralRT.texture, muralView, muralProj };
  const school = makeSchool(80, await loadSaba("./models/saba.glb"), look.heroLength);
  let ocean = await makeOcean(`./models/${look.model}.glb`, look.whaleLength, skin, DURATION);
  const oceanSun = v3(-200, 1000, 150); // as ocean.ts places it; turned with the whale
  const uPageGo = uniform(1.9); // page age at which they start to go (age = seconds after the swap x pagePace)
  let pages = makePages({ citySnap: snapCity.texture, snapView, snapProj, age: uPageAge, fogDensity: ocean.fogDensity, water: ocean.water, ink: uInk, goAt: uPageGo });

  // ---- the move ----
  // The whole loop lies in one upright plane along the hero's street. The whale and its swap point are turned together
  // (the suns with them, so the shadow whale casts the same shadow) until the dive's line, seen from above, runs exactly
  // along the street, and placed so that line, bent level near the floor, comes down beside the hero. Under water the
  // camera flies on down that line past the whale to the fish; in the city it pulls back up the same line looking ahead,
  // eases to a stop beyond the swap point and plunges in again. s is the distance along that path from the swap point.
  const Y = v3(0, 1, 0);
  const heroDir = () => v3(-1, 0, 0);
  const heroLaneZ = () => look.heroStreet * BLOCK - 5.8;
  // from the whale's centre: its heading, the swap point, and the aim just over and past its nose, turned by `turn`
  const rel = (turn: number) => {
    const a = look.camAz * deg;
    const e = look.camEl * deg;
    const h = v3(look.flip ? -1 : 1, 0, 0).applyAxisAngle(Y, turn);
    const c = v3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a))
      .multiplyScalar(look.camDist)
      .applyAxisAngle(Y, turn);
    const aim = h
      .clone()
      .multiplyScalar(look.whaleLength * 0.47 + look.overshoot)
      .add(v3(0, look.overshoot * 0.6, 0));
    return { h, c, aim };
  };
  // a run whose speed goes from a to b with zero acceleration at both ends (smootherstep), over T seconds: distance at x
  const run = (a: number, b: number, T: number, x: number) => {
    const u = Math.min(Math.max(x / T, 0), 1);
    return T * (a * u + (b - a) * u * u * u * u * (2.5 - 3 * u + u * u)) + Math.max(0, x - T) * b;
  };
  type Plan = ReturnType<typeof makePlan>;
  const makePlan = () => {
    const r0 = rel(0);
    const d0 = r0.aim.clone().sub(r0.c);
    const turn = -Math.PI / 2 - Math.atan2(d0.x, d0.z); // the line's heading onto -x
    const { h, c, aim } = rel(turn);
    const dir = aim.clone().sub(c).normalize();
    dir.z = 0; // (it is 0 up to rounding)
    dir.normalize();
    const alpha = Math.asin(-dir.y); // how steeply the line goes down
    const R = look.arc;
    const yL = look.heroY + look.camUp; // the level run: beside the hero
    const zL = heroLaneZ() + look.camSide;
    const Cy = look.whaleY + c.y;
    // the arc's centre (horizontal distance from the swap point along -x), touching the line and the level run
    const uc = (Cy - yL - R + R / Math.cos(alpha)) / Math.tan(alpha);
    const sT = (uc - R * Math.sin(alpha)) / Math.cos(alpha); // where the line meets the arc
    const sL = sT + R * alpha; // where the arc meets the level run
    const sB = sL + look.level; // beside the hero at the second swap
    const C = v3(look.heroX + look.camBack + uc + look.level, Cy, zL);
    const W = C.clone().sub(c);
    W.y = look.whaleY;
    const P = (s: number) => {
      if (s <= sT) return C.clone().add(dir.clone().multiplyScalar(s));
      if (s <= sL) {
        const ang = alpha - (s - sT) / R;
        return v3(C.x - (uc - R * Math.sin(ang)), yL + R - R * Math.cos(ang), zL);
      }
      return v3(C.x - (uc + s - sL), yL, zL);
    };
    // under water: full speed through the swap, braking to `slow` and holding it while the whale swims off whole in
    // view, then up to `peak` on down the way, on at it, braking to the hero's speed, then beside it
    const S1 = look.swap1;
    const v1 = look.speed;
    const vsl = look.slow;
    const vp = look.peak;
    const vh = look.heroSpeed;
    const [t1, t2, t3] = [look.slowIn, look.watch, look.up];
    const d123 = (t1 * (v1 + vsl)) / 2 + t2 * vsl + (t3 * (vsl + vp)) / 2;
    const cruise = (sB - d123 - (look.brake * (vp + vh)) / 2 - look.besideHold * vh) / vp;
    const S2 = S1 + t1 + t2 + t3 + Math.max(0, cruise) + look.brake + look.besideHold;
    const oceanS = (sec: number) => {
      const x = sec - S1;
      let d = run(v1, vsl, t1, Math.min(x, t1));
      d += Math.max(0, Math.min(x - t1, t2)) * vsl;
      d += run(vsl, vp, t3, Math.max(0, Math.min(x - t1 - t2, t3)));
      const x4 = x - t1 - t2 - t3;
      d += Math.max(0, Math.min(x4, cruise)) * vp;
      d += run(vp, vh, look.brake, Math.max(0, x4 - cruise));
      return d;
    };
    // in the city, which need not lie where the ocean does: only at each swap must the two line up (the same at the
    // whale, shifted along the street at the car). With the car on the same street but further on, the camera leaves it
    // flying forward: up out of the street, low over the roofs, a climb that crests into the dive's line. The car is
    // put where that flight starts; `shift` (along x) takes city to ocean at the second swap.
    const lead = look.lead_in;
    const vc = look.crestSpeed;
    const sTop = (-lead * (vc + v1)) / 2; // where the dive's run starts on the line, entered at vc
    const Pb = P(sTop);
    const tP = S2 + look.follow; // the parting look starts
    const Tp = look.partLen;
    const tA = tP + Tp; // the flight starts
    const vs = look.partSlow;
    const dxOf = (p: number) => run(vh, vs, Tp / 2, Math.min(p, Tp / 2)) + run(vs, vh, Tp / 2, Math.max(0, p - Tp / 2));
    const dxP = dxOf(Tp);
    const tTop = S1 - lead + DURATION;
    const u1 = look.liftLen;
    const uC = look.climbLen;
    const carXof = (Lr: number) => Pb.x + u1 + Lr + uC + vh * look.follow + dxP - look.camBack;
    const want = ((look.heroX % BLOCK) + BLOCK) % BLOCK;
    const Lr = look.roofLen + ((((want - carXof(look.roofLen)) % BLOCK) + BLOCK) % BLOCK); // as far along its block as the fish
    const uE = u1 + Lr + uC;
    const carX = carXof(Lr);
    const shift = look.heroX - carX;
    const tanA = Math.tan(alpha);
    // height over u, the distance flown along -x from where the car is left
    const y0 = yL + look.partUp; // where the parting look leaves it
    const yOf = (u: number) => {
      if (u < u1) return y0 + (look.roofY - y0) * smootherJS(0, u1, u);
      if (u < u1 + Lr) return look.roofY;
      const w = Math.min(1, (u - u1 - Lr) / uC);
      const w2 = w * w;
      const w3 = w2 * w;
      return (2 * w3 - 3 * w2 + 1) * look.roofY + (-2 * w3 + 3 * w2) * Pb.y + (w3 - w2) * uC * -tanA;
    };
    const zOf = (u: number) => zL + look.partBack * (1 - smootherJS(0, u1 + Lr * 0.6, u));
    const Q = (u: number) => v3(Pb.x + uE - u, yOf(u), zOf(u));
    // arc length along it, so speeds are true speeds
    const du = 0.5;
    const arcU: number[] = [0];
    for (let u = du; u <= uE + du / 2; u += du) arcU.push(arcU[arcU.length - 1] + Math.hypot(du, yOf(u) - yOf(u - du), zOf(u) - zOf(u - du)));
    const total = arcU[arcU.length - 1];
    const uOfArc = (a: number) => {
      let lo = 0;
      let hi = arcU.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (arcU[m] < a) lo = m;
        else hi = m;
      }
      const f = (a - arcU[lo]) / Math.max(1e-9, arcU[hi] - arcU[lo]);
      return (lo + Math.min(1, Math.max(0, f))) * du;
    };
    // faster the higher it is (the city passing by at an even pace), easing to vc over the crest
    const V = (a: number, r: number) => {
      const v = r * (yOf(uOfArc(a)) + look.h0);
      return v / Math.pow(1 + Math.pow(v / look.vmax, 4), 0.25);
    };
    const fly = (r: number) => {
      const dt = 1 / 240;
      const out: number[] = [];
      let a = 0;
      for (let t = tA; t < tTop + dt / 2; t += dt) {
        out.push(a);
        const k = smootherJS(tA, tA + 3, t);
        const c = smootherJS(tTop - look.crestEase, tTop, t);
        a += ((vh * (1 - k) + k * V(a, r)) * (1 - c) + vc * c) * dt;
      }
      return out;
    };
    let lo = 0.001;
    let hi = 5;
    for (let i = 0; i < 50; i++) {
      const m = (lo + hi) / 2;
      const p = fly(m);
      if (p[p.length - 1] < total) lo = m;
      else hi = m;
    }
    const flyTable = fly(hi);
    const cityPos = (sec: number) => {
      if (sec >= S1 - lead && sec < S1) return P(sTop + run(vc, v1, lead, sec - (S1 - lead))); // the dive's run
      const t = sec < S1 ? sec + DURATION : sec;
      if (t < tP) return null; // beside the car
      if (t < tA) {
        // the parting look: slowing as the car goes on, up and back off the street, the mural in view
        const p = t - tP;
        const w = smootherJS(0, Tp, p);
        return v3(Pb.x + uE + dxP - dxOf(p), yL + look.partUp * w, zL + look.partBack * w);
      }
      const x = Math.min((t - tA) * 240, flyTable.length - 1.001);
      const i = Math.floor(x);
      const f = x - i;
      return Q(uOfArc(flyTable[i] * (1 - f) + flyTable[i + 1] * f));
    };
    // ocean minus city, along x: nothing at the whale, `shift` at the car, changing over in the middle of the way down
    // (only the ocean is on screen then); held past each swap by more than the smoothing reaches
    const shiftAt = (sec: number) => {
      if (sec >= S1 && sec < S2) return shift * smootherJS(S1 + 5, S2 - 6, sec);
      return sec >= S1 - 5 && sec < S1 ? 0 : shift;
    };
    const sAt = oceanS;
    return { turn, h, C, W, dir, P, S1, S2, sB, tA, tP, tTop, lead, sAt, cityPos, shiftAt, carX, shift, r: hi, cruise };
  };
  let plan: Plan = makePlan();
  look.swap2 = plan.S2;
  // the city, with the car (and its mural) where the flight out starts; the reef at the fish, in the ocean
  const cityCarX = plan.carX;
  // downtown where the first swap camera sees the ground through the whale; the sea beyond it, out the way it looks
  const cityFlight: Vector3[] = [];
  for (let t = 0; t < DURATION; t += 0.05) {
    if (t >= plan.S1 && t < plan.S2) continue;
    const p = plan.cityPos(t);
    if (p) cityFlight.push(p);
  }
  const groundSeen = plan.C.clone().add(
    plan.W.clone()
      .sub(plan.C)
      .multiplyScalar(plan.C.y / (plan.C.y - plan.W.y)),
  );
  const seaWay = v3(plan.W.x - plan.C.x, 0, plan.W.z - plan.C.z).normalize();
  const atlas = await makeAtlas();
  const city = makeCity({
    atlas,
    duration: DURATION,
    heroStreet: look.heroStreet,
    heroX: cityCarX,
    skipZ: [Math.floor(cityCarX / BLOCK), Math.floor(cityCarX / BLOCK) + 1],
    art,
    centre: [Math.max(9, Math.floor(plan.carX / BLOCK) - NB + 3), 8], // the mural block (at the car) well inside the city
    downtown: [groundSeen.x, groundSeen.z],
    seaDir: [seaWay.x, seaWay.z],
    flight: cityFlight,
  });
  console.log(`city: downtown at ${groundSeen.x.toFixed(0)}, ${groundSeen.z.toFixed(0)}; sea toward ${seaWay.x.toFixed(2)}, ${seaWay.z.toFixed(2)}; ${cityFlight.length} flight points`);
  // a rocky reef under a kelp forest where the fish swims: its front row of boulders in the mural's plane
  // where the camera comes down low (in the ocean's frame), and the lane beside the wall: nothing grows there
  const lowWay: [number, number][] = [];
  for (let sl = 0; sl <= plan.sB; sl += 2) {
    const p = plan.P(sl);
    if (p.y < 70) lowWay.push([p.x + plan.shift, p.z]);
  }
  const avoid = (x: number, z: number) => (z > city.mural.z - 2 && z < city.mural.z + 28) || lowWay.some(([px, pz]) => Math.hypot(x - px, z - pz) < 24);
  const reef = makeForest({ x0: city.mural.x0 + plan.shift - 140, x1: city.mural.x1 + plan.shift + 520, zFace: city.mural.z, period: DURATION, avoid });
  // giant kelp behind the reef, thickest along the mural, so the wall's upper part is a kelp forest toward the light
  const kelp = makeKelp({
    x0: city.mural.x0 + plan.shift - 140,
    x1: city.mural.x1 + plan.shift + 520,
    zFace: city.mural.z,
    period: DURATION,
    floorAt: (x, z) => reef.heightAt(x, z),
    dense: [city.mural.x0 + plan.shift - 60, city.mural.x1 + plan.shift + 140],
    avoid,
  });
  console.log(`kelp: ${kelp.count} plants`);
  ocean.scene.add(pages.mesh, school.mesh, reef.group, kelp.mesh);
  const whaleCentre = () => plan.W.clone();
  const heading = () => plan.h.clone();
  // the whale starts from rest at the swap: x^2 / (x + r) seconds of swimming after x seconds (speed 0 at the swap, then full)
  const swum = (sec: number) => {
    const x = Math.max(0, sec - look.swap1);
    return (x * x) / (x + look.swimStart);
  };
  const follow = (sec: number) => heading().multiplyScalar(swum(sec) * look.swimSpeed);
  const dive = () => ({ C: plan.C.clone(), dir: plan.dir.clone() });
  // the hero, fish then car: one straight run along its street at one speed. The fish keeps to it under water; the car
  // keeps driving round the loop, jumping back only while the city is not drawn (just after the first swap)
  const heroPath = (s: number) => v3(look.heroX, 0, heroLaneZ()).add(heroDir().multiplyScalar(look.heroSpeed * (s - look.swap2)));
  const carAt = (sec: number) => heroPath(sec < look.swap1 + 3 ? sec + DURATION : sec).add(v3(-plan.shift, 0, 0)); // in the city
  const fishMid = (sec: number) => heroPath(sec).add(v3(0, look.heroY, 0));
  // beside the hero: the fish until the second swap, the car after it and on round the loop
  const beside = (sec: number) => {
    const c = sec >= look.swap1 && sec < look.swap2 ? fishMid(sec) : carAt(sec).add(v3(0, look.heroY, 0));
    return {
      pos: c
        .clone()
        .add(heroDir().multiplyScalar(-look.camBack))
        .add(v3(0, look.camUp, look.camSide)),
      target: c.add(heroDir().multiplyScalar(0.8)).add(v3(0, 0.45, 0)),
    };
  };
  // in the city's frame all round (the ocean's stretch shifted back by shiftAt): continuous, so it can be smoothed
  const underAt = (sec: number) => sec >= plan.S1 && sec < plan.S2;
  const rawPos = (sec: number): Vector3 => {
    if (underAt(sec)) return plan.P(plan.sAt(sec)).add(v3(-plan.shiftAt(sec), 0, 0));
    return plan.cityPos(sec) ?? beside(sec).pos;
  };
  // where it looks, as a direction: blends of directions toward things, so a target never swings through the camera
  const dirTo = (from: Vector3, p: Vector3) => p.clone().sub(from).normalize();
  // turn (heading) and tilt blended apart, so opposite looks pan round instead of tipping through straight down
  const blend = (a: Vector3, b: Vector3, w: number) => {
    const ya = Math.atan2(a.x, a.z);
    let yb = Math.atan2(b.x, b.z);
    while (yb - ya > Math.PI) yb -= 2 * Math.PI;
    while (yb - ya < -Math.PI) yb += 2 * Math.PI;
    const y = ya + (yb - ya) * w;
    const p = Math.asin(Math.max(-1, Math.min(1, a.y))) * (1 - w) + Math.asin(Math.max(-1, Math.min(1, b.y))) * w;
    return v3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
  };
  const rawDir = (sec: number, pos: Vector3): Vector3 => {
    const { S1, S2, tA, tP, tTop, lead } = plan;
    const W = whaleCentre();
    if (sec >= S1 && sec < S2) {
      // at the whale through the swap, then ahead down the way it is going, at the floor it is coming to; then at the fish
      const s = plan.sAt(sec);
      const ahead = dirTo(pos, plan.P(s + look.lookAhead));
      const whale = dirTo(pos, W.add(follow(sec)).add(heading().multiplyScalar(look.whaleLength * 0.2 * smootherJS(S1, S1 + 3, sec))));
      const w0 = S1 + look.slowIn + look.watch;
      const on = blend(whale, ahead, smootherJS(w0 - 1.5, w0 + look.up + 1.0, sec));
      return blend(on, dirTo(pos, beside(sec).target), smootherJS(S2 - look.besideHold - 2.8, S2 - look.besideHold + 0.2, sec));
    }
    // the city: at the car, then ahead and a little down over the roofs (a glance aside), round to the whale by the crest
    if (sec >= S1 - lead && sec < S1) return dirTo(pos, W);
    const t = sec < S1 ? sec + DURATION : sec;
    const ahead = v3(-Math.cos(look.roofPitch * deg), -Math.sin(look.roofPitch * deg), 0);
    // after the car, a parting look at the whole mural, then ahead
    const M = city.mural;
    const mural = dirTo(pos, v3((M.x0 + M.x1) / 2, M.top * 0.42, M.z));
    let d = blend(dirTo(pos, beside(sec).target), mural, smootherJS(tP - 0.4, tP + 1.8, t));
    d = blend(d, ahead, smootherJS(tA - 2.2, tA + 3.0, t));
    d = blend(d, dirTo(pos, W), smootherJS(tTop - 7, tTop - 0.5, t));
    const glance = Math.sin(Math.PI * smootherJS(tA + 2, tTop - 6, t)) * look.glance * deg;
    return d.applyAxisAngle(Y, glance);
  };
  const rawRoll = (sec: number) => {
    const R = look.roll;
    const S1 = look.swap1;
    return keyed(
      [
        [0, 0],
        [S1 - 4, 0],
        [S1 - 2.4, -4 * R],
        [S1, 6 * R],
        [S1 + 3, 8 * R],
        [S1 + 8, 0],
        [DURATION, 0],
      ],
      sec,
    );
  };
  // the whole loop sampled, then smoothed by a Gaussian in time (wrapping round), with banking into turns over the city
  // added from the smoothed path. Straight runs at one speed come out unchanged, so the hero stays locked beside us.
  const HZ = 120;
  let table: { pos: Float32Array; dir: Float32Array; roll: Float32Array; shift: Float32Array } | null = null;
  let tableKey = "";
  const buildTable = () => {
    const n = Math.round(DURATION * HZ);
    const P = new Float32Array(n * 3);
    const Dd = new Float32Array(n * 3);
    const Rr = new Float32Array(n);
    const pts: Vector3[] = [];
    for (let i = 0; i < n; i++) pts.push(rawPos(i / HZ));
    for (let i = 0; i < n; i++) {
      const d = rawDir(i / HZ, underAt(i / HZ) ? pts[i].clone().add(v3(plan.shiftAt(i / HZ), 0, 0)) : pts[i]);
      P.set([pts[i].x, pts[i].y, pts[i].z], i * 3);
      Dd.set([d.x, d.y, d.z], i * 3);
      Rr[i] = rawRoll(i / HZ);
    }
    const smooth = (src: Float32Array, k: number, sigma: number) => {
      const r = Math.ceil(sigma * 3 * HZ);
      const w: number[] = [];
      for (let j = -r; j <= r; j++) w.push(Math.exp(-0.5 * (j / HZ / sigma) ** 2));
      const sum = w.reduce((a, b) => a + b, 0);
      const out = new Float32Array(src.length);
      for (let i = 0; i < n; i++)
        for (let c = 0; c < k; c++) {
          let acc = 0;
          for (let j = -r; j <= r; j++) acc += src[((i + j + n * 4) % n) * k + c] * w[j + r];
          out[i * k + c] = acc / sum;
        }
      return out;
    };
    const sp = smooth(P, 3, look.smooth);
    const sd = smooth(Dd, 3, look.smooth * 1.3);
    // the ocean's offset, smoothed as the path is, so ocean camera = smoothed path in the ocean's own frame exactly
    const Sh = new Float32Array(n);
    for (let i = 0; i < n; i++) Sh[i] = plan.shiftAt(i / HZ);
    const ssh = smooth(Sh, 1, look.smooth);
    // bank: turning about the vertical at speed, a = v x yaw rate, rolled into the turn (over the city only)
    const bank = new Float32Array(n);
    const at = (i: number) => v3(sp[((i + n) % n) * 3], sp[((i + n) % n) * 3 + 1], sp[((i + n) % n) * 3 + 2]);
    const runFrom = look.swap1 - look.lead_in;
    for (let i = 0; i < n; i++) {
      const v = at(i + 1)
        .sub(at(i - 1))
        .multiplyScalar(HZ / 2);
      const a = at(i + 1)
        .add(at(i - 1))
        .sub(at(i).multiplyScalar(2))
        .multiplyScalar(HZ * HZ);
      const hv = Math.hypot(v.x, v.z);
      const lat = hv > 1 ? (v.z * a.x - v.x * a.z) / hv : 0;
      const sec = i / HZ;
      const city = sec < runFrom ? smootherJS(0, 2, sec) * (1 - smootherJS(runFrom - 3, runFrom, sec)) : 0;
      bank[i] = Rr[i] + city * look.bank * (Math.atan(lat / 9.8) / deg);
    }
    const sr = smooth(bank, 1, look.smooth * 1.3);
    table = { pos: sp, dir: sd, roll: sr, shift: ssh };
  };
  const sampleKeys = [
    "start",
    "swap1",
    "speed",
    "slow",
    "slowIn",
    "watch",
    "up",
    "peak",
    "brake",
    "besideHold",
    "arc",
    "level",
    "lookAhead",
    "follow",
    "partLen",
    "partBack",
    "partUp",
    "partSlow",
    "h0",
    "vmax",
    "liftLen",
    "roofLen",
    "roofY",
    "roofPitch",
    "climbLen",
    "crestSpeed",
    "crestEase",
    "glance",
    "overshoot",
    "lead_in",
    "roll",
    "whaleLength",
    "whaleY",
    "swimSpeed",
    "swimStart",
    "flip",
    "camAz",
    "camEl",
    "camDist",
    "heroSpeed",
    "heroX",
    "heroStreet",
    "camSide",
    "camUp",
    "camBack",
    "smooth",
    "bank",
  ] as const;
  const ensureTable = () => {
    const key = sampleKeys.map((k) => look[k]).join(",");
    if (key !== tableKey || !table) {
      tableKey = key;
      plan = makePlan();
      look.swap2 = plan.S2;
      city.setTurn(plan.turn);
      ocean.scene.traverse((o) => {
        if ((o as DirectionalLight).isDirectionalLight) o.position.copy(oceanSun).applyAxisAngle(Y, plan.turn);
      });
      reef.light.sun.value.copy(oceanSun).normalize().applyAxisAngle(Y, plan.turn);
      buildTable();
    }
    return table!;
  };
  function shotS(sec: number) {
    const tb = ensureTable();
    const n = tb.roll.length;
    const x = (((sec * HZ) % n) + n) % n;
    const i0 = Math.floor(x);
    const i1 = (i0 + 1) % n;
    const f = x - i0;
    const lerp3 = (a: Float32Array) => v3(a[i0 * 3] * (1 - f) + a[i1 * 3] * f, a[i0 * 3 + 1] * (1 - f) + a[i1 * 3 + 1] * f, a[i0 * 3 + 2] * (1 - f) + a[i1 * 3 + 2] * f);
    const pos = lerp3(tb.pos);
    const dir = lerp3(tb.dir).normalize();
    return { pos, target: pos.clone().add(dir.multiplyScalar(100)), roll: tb.roll[i0] * (1 - f) + tb.roll[i1] * f, shift: tb.shift[i0] * (1 - f) + tb.shift[i1] * f };
  }
  const shot = (t: number) => shotS(story(t));
  const place = (cam: PerspectiveCamera, s: { pos: Vector3; target: Vector3; roll: number }) => {
    cam.position.copy(s.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(s.target);
    cam.rotateZ(s.roll * deg);
    cam.updateMatrixWorld(true);
  };

  // both worlds at a time: the whale's place and pose, the school, the cars, and the time-driven looks
  const poseWorlds = (sec: number) => {
    city.update(sec, look.lights, carAt(sec));
    ocean.update(sec);
    school.update(sec, fishMid(look.swap2), heroDir(), look.swap2, look.heroSpeed);
    reef.update(sec);
    kelp.update(sec);
    ocean.holder.position.copy(whaleCentre()).add(follow(sec));
    ocean.holder.rotation.y = plan.turn + (look.flip ? Math.PI : 0);
    // the swim cycle holds the swap's pose before it and eases in after, the same way
    ocean.mixer.setTime(((look.swap1 + swum(sec)) * look.swimRate) % ocean.clipLength);
    ocean.fogDensity.value = look.fog;
    ocean.floorFog.value = look.floorFog;
    ocean.holder.updateMatrixWorld(true);
    const after = Math.max(0, sec - look.swap1);
    // the whale holds the whole city for a while, then its skin comes through, the city settling into carved lines
    const settle = smoothstepJS(look.buildingsHold, look.buildingsHold + look.fadeTo, after);
    uFull.value = 1 - settle;
    uK.value = look.cityOnWhale + (look.cityStays - look.cityOnWhale) * settle;
    uPageAge.value = after * look.pagePace;
    const pm = pages.mesh.material as MeshBasicNodeMaterial;
    const pw = uPageAge.value < 1.2;
    if (pm.depthWrite !== pw) {
      pm.depthWrite = pw;
      pm.needsUpdate = true; // the depth state is part of the pipeline
    }
    pages.mesh.visible = uPageAge.value < uPageGo.value + 2.8; // all gone (seed x 1.2 + 1.4 fade)
    uGlow.value = look.glow;
    uCarve.value = look.carve;
    uInk.value = look.ink;
  };
  // the snapshot camera stands at a swap point looking as the view does, wide enough to cover the view turned any way
  const placeSnap = (sec: number) => {
    const halfDiag = Math.tan((look.fov * deg) / 2) * Math.hypot(camera.aspect, 1) * 1.06;
    snapCam.fov = (2 * Math.atan(halfDiag)) / deg;
    snapCam.aspect = 1;
    snapCam.updateProjectionMatrix();
    const s = shotS(sec);
    place(snapCam, s);
    return s;
  };

  // ---- the bake: the whale's outline from the first swap point, the city laid out to it, the snapshots ----
  let baking = false;
  async function bake() {
    if (baking) return;
    baking = true;
    poseWorlds(look.swap1);
    const s = placeSnap(look.swap1);

    // the outline: the whale alone, white on black
    const o = ocean.scene;
    const keep = { bg: o.backgroundNode, fog: o.fogNode };
    o.backgroundNode = null;
    o.fogNode = null;
    for (const m of [ocean.floor, ocean.specks, ocean.motes, pages.mesh, school.mesh, reef.group, kelp.mesh]) m.visible = false;
    const white = new MeshBasicNodeMaterial();
    white.colorNode = vec4(1, 1, 1, 1);
    o.overrideMaterial = white;
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(mask);
    renderer.render(o, snapCam);
    renderer.setRenderTarget(null);
    o.overrideMaterial = null;
    o.backgroundNode = keep.bg;
    o.fogNode = keep.fog;
    for (const m of [ocean.floor, ocean.specks, ocean.motes, pages.mesh, school.mesh, reef.group, kelp.mesh]) m.visible = true;
    const px = (await renderer.readRenderTargetPixelsAsync(mask, 0, 0, MASK, MASK)) as Uint8Array;
    const at = (x: number, y: number) => px[(y * MASK + x) * 4] > 127;
    // which way the rows run: whichever order puts more of the posed whale's own vertices inside
    const pts: Vector3[] = [];
    ocean.holder.traverse((o) => {
      const m = o as SkinnedMesh;
      if (!m.isMesh || !m.geometry.attributes.position) return;
      const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 150))) pts.push(m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld));
    });
    const score = (flip: boolean) =>
      pts.reduce((a, p) => {
        const q = p.clone().project(snapCam);
        const ix = Math.min(MASK - 1, Math.max(0, Math.floor((q.x * 0.5 + 0.5) * MASK)));
        let iy = Math.min(MASK - 1, Math.max(0, Math.floor((q.y * 0.5 + 0.5) * MASK)));
        if (flip) iy = MASK - 1 - iy;
        return a + (at(ix, iy) ? 1 : 0);
      }, 0);
    const flipRows = score(true) > score(false);
    const pv = new Vector3();
    const inside = (x: number, y: number, z: number) => {
      pv.set(x, y, z).project(snapCam);
      if (pv.z > 1 || Math.abs(pv.x) > 1 || Math.abs(pv.y) > 1) return false;
      const ix = Math.floor((pv.x * 0.5 + 0.5) * MASK);
      let iy = Math.floor((pv.y * 0.5 + 0.5) * MASK);
      if (flipRows) iy = MASK - 1 - iy;
      return at(Math.min(MASK - 1, ix), Math.min(MASK - 1, iy));
    };
    const towers = city.layout(inside);
    city.captureEnv(renderer);
    console.log(`bake: ${towers} towers in the whale, rows ${flipRows ? "top down" : "bottom up"} (${score(flipRows)}/${pts.length} whale points inside)`);

    // first swap: the city (without the second swap's pictures, which are not made yet and are specks from here), then the
    // whale's skin and the pages, then the ocean
    uArtOn.value = 0;
    renderer.setRenderTarget(snapCity);
    renderer.render(city.scene, snapCam);
    uArtOn.value = 1;
    snapView.value.copy(snapCam.matrixWorldInverse);
    snapProj.value.copy(snapCam.projectionMatrix);
    ocean.keepSkin();
    const th = Math.tan((look.fov * deg) / 2);
    const nPages = pages.layout(snapCam, [th * camera.aspect, th], (p) => inside(p.x, p.y, p.z), s.pos.distanceTo(whaleCentre()), dive().dir, look.pageNear, look.pageBias, ocean.skinPoints());
    console.log(`bake: ${nPages} pages`);
    uPageAge.value = 0;
    uFull.value = 1;
    uK.value = look.cityOnWhale;
    renderer.setRenderTarget(snapOcean);
    renderer.render(ocean.scene, snapCam);

    // second swap: the ocean, then the hero car's depth alone, then the city wearing the ocean on the car and the wall
    poseWorlds(look.swap2);
    placeSnap(look.swap2);
    snap2View.value.copy(snapCam.matrixWorldInverse);
    snap2Proj.value.copy(snapCam.projectionMatrix);
    snapCam.position.x += plan.shift;
    snapCam.updateMatrixWorld(true);
    renderer.setRenderTarget(snap2Ocean);
    renderer.render(ocean.scene, snapCam);
    snapCam.position.x -= plan.shift;
    snapCam.updateMatrixWorld(true);
    // the mural's picture: from the same point, so the same rays (it matches the snapshot where both reach), but looking
    // square at the wall, so it lies on it undistorted, and wide enough for the whole block
    {
      const M = city.mural;
      const E = snapCam.position;
      const dW = E.z - M.z;
      const tx0 = (M.x0 - E.x) / dW;
      const tx1 = (M.x1 - E.x) / dW;
      const ty0 = (0 - E.y) / dW;
      const ty1 = (M.top - E.y) / dW;
      const tw = Math.max(-tx0, tx1);
      const thh = Math.max(-ty0, ty1);
      const K = 1000;
      muralCam.position.copy(E);
      muralCam.up.set(0, 1, 0);
      muralCam.lookAt(E.x, E.y, E.z - 1);
      muralCam.fov = (2 * Math.atan(thh)) / deg;
      muralCam.setViewOffset(2 * tw * K, 2 * thh * K, (tx0 + tw) * K, (thh - ty1) * K, (tx1 - tx0) * K, (ty1 - ty0) * K);
      muralCam.updateMatrixWorld(true);
      muralView.value.copy(muralCam.matrixWorldInverse);
      muralProj.value.copy(muralCam.projectionMatrix);
      muralCam.position.x += plan.shift;
      muralCam.updateMatrixWorld(true);
      // the mural is the reef and its fish: the drifting pages are left out of it (they fade in the dissolve)
      // and the hero fish too: it is on the truck, which drives on past the wall (a painted copy would stay behind)
      pages.mesh.visible = false;
      ocean.motes.visible = false;
      school.showHero(false);
      renderer.setRenderTarget(muralRT);
      renderer.render(ocean.scene, muralCam);
      school.showHero(true);
      ocean.motes.visible = true;
      pages.mesh.visible = true;
    }
    snapCam.layers.set(2);
    city.scene.overrideMaterial = white;
    renderer.setRenderTarget(carMask);
    renderer.render(city.scene, snapCam);
    city.scene.overrideMaterial = null;
    snapCam.layers.set(0);
    uCarAt.value.copy(city.hero.matrixWorld);
    renderer.setRenderTarget(snap2City);
    renderer.render(city.scene, snapCam);
    renderer.setRenderTarget(null);
    baking = false;
    state.baked++;
  }

  // ---- the swap pass: whichever swap is nearer ----
  const projInv = uniform(new Matrix4());
  const camWorld = uniform(new Matrix4());
  const passView = uniform(new Matrix4());
  const passProj = uniform(new Matrix4());
  const uSide = uniform(0); // 1 when this world is the one the swap goes to
  const uS = uniform(-9); // (sec - swap) / window
  const uSpread = uniform(0.5);
  const uLead = uniform(0.7);
  const uView = uniform(0);
  const uHeroC = uniform(new Vector3()); // the hero's room in the current world: centre, half size
  const uHeroH = uniform(new Vector3());
  const uHeroD = uniform(new Vector3()); // how far it has gone since the second swap
  const uHeroOn = uniform(0);
  // light through the water: shafts from the surface, faded in after the first swap and out before the second (both
  // swaps stay exact)
  const uRays = uniform(0);
  const uSunO = uniform(new Vector3(0, 1, 0)); // toward the sun, under water
  const uSec = uniform(0);
  const tCur = texture(main.texture);
  const tDepth = texture(main.depthTexture);
  const tOther = texture(snapOcean.texture);
  const tOwnDepth = texture(snapCity.depthTexture);
  const tMask = texture(mask.texture);
  const uBloom = uniform(1);
  const uGrade = uniform(1);
  const uGrainT = uniform(0);
  const uRes = uniform(new Vector2(1, 1));
  const glow = bloom(tCur, 0.32, 0.55, 0.9);
  const post = new MeshBasicNodeMaterial();
  post.colorNode = Fn(() => {
    const uv = screenUV;
    const cur = tCur.sample(uv).rgb;
    const d = tDepth.sample(uv).x;
    // back to the world, then into the swap camera
    const ndc = vec3(uv.x.mul(2).sub(1), uv.y.mul(-2).add(1), d);
    const vv = projInv.mul(vec4(ndc, 1));
    const world0 = camWorld.mul(vec4(vv.xyz.div(vv.w), 1)).xyz;
    // on the hero (the truck, or the fish before it), the other picture rides with it: the truck and the fish move
    // together, so where it was at the swap is where it is now less how far it has gone; elsewhere it stays put
    // (feathered at the room's walls, so the ground under it stretches across instead of breaking at an edge)
    const dh = abs(world0.sub(uHeroC));
    const fe = smoothstep(uHeroH, uHeroH.sub(0.8), dh);
    const onHero = fe.x.mul(fe.y).mul(fe.z).mul(uHeroOn);
    const world = vec4(world0.sub(uHeroD.mul(onHero)), 1);
    const sv = passView.mul(world);
    const clip = passProj.mul(sv);
    const n2 = clip.xy.div(clip.w);
    const uvT = vec2(n2.x.mul(0.5).add(0.5), n2.y.mul(-0.5).add(0.5));
    const inFrame = clip.w.greaterThan(0).and(uvT.x.greaterThan(0)).and(uvT.x.lessThan(1)).and(uvT.y.greaterThan(0)).and(uvT.y.lessThan(1));
    // seen from the swap point? compare with what the swap point saw of this same world
    const ds = tOwnDepth.sample(uvT).x;
    const zs = perspectiveDepthToViewZ(ds, sNear, sFar);
    const sky = d.greaterThan(0.99999);
    const skyS = ds.greaterThan(0.99999);
    const seen = select(sky, skyS, sv.z.greaterThan(zs.sub(abs(zs).mul(0.04).add(0.3))));
    const valid = inFrame.and(seen);
    const other = tOther.sample(uvT).rgb;
    const m = tMask.sample(uvT).x;
    // when each spot turns over: the window's place, unevenly by noise stuck to the world, the whale first
    const nz = mx_noise_float(vec3(uvT.mul(5.0), 0.0))
      .mul(0.6)
      .add(mx_noise_float(vec3(uvT.mul(23.0), 3.0)).mul(0.4));
    const G = uSpread.mul(0.5).add(uLead.mul(0.5)).add(0.55);
    const gg = uS.mul(G).add(nz.mul(uSpread)).add(m.sub(0.5).mul(uLead));
    const b = smoothstep(-0.5, 0.5, gg);
    const inWin = abs(uS).lessThan(1);
    const out = cur.toVar();
    If(inWin.and(valid), () => {
      out.assign(select(uSide.greaterThan(0.5), mix(other, cur, b), mix(cur, other, b)));
    });
    If(uView.greaterThan(2.5), () => {
      out.assign(mix(cur, vec3(0.1, 0.5, 1.0).mul(max(cur.r, 0.2)).mul(2.0), m.mul(select(inFrame, 0.6, 0.0))));
    });
    // the camera's finish: glow round the bright, a touch more colour, warm lights and cool shade in the city, the corners
    // darker
    // shafts of sun: march the view ray (to what it hits, or 700 m into open water), at each step the surface's caustic
    // net projected down along the sun; each shaft fades with depth below the surface and with distance
    If(uRays.greaterThan(0.001), () => {
      const camP = camWorld.mul(vec4(0, 0, 0, 1)).xyz;
      const toP = world0.sub(camP);
      const dist = select(d.greaterThan(0.99999), float(700.0), T.min(T.length(toP), 700.0));
      const dir = T.normalize(toP);
      const N = 36;
      const stepL = dist.div(N);
      const jit = fract(sin(dot(floor(uv.mul(uRes)), vec2(12.9898, 78.233))).mul(43758.5453));
      const acc = T.float(0).toVar();
      const Ys = 900.0;
      const slope = vec2(uSunO.x, uSunO.z).div(uSunO.y);
      T.Loop(N, ({ i }: { i: any }) => {
        const tt = float(i).add(jit).mul(stepL);
        const q = camP.add(dir.mul(tt));
        const up = T.max(float(Ys).sub(q.y), 0.0);
        const c = vec2(q.x, q.z).add(slope.mul(up)).mul(0.035);
        const net = caustics(c, uSec, DURATION);
        const shaft = smoothstep(0.12, 0.6, net);
        acc.addAssign(shaft.mul(T.exp(tt.mul(-0.004))).mul(T.exp(up.mul(-0.0012))));
      });
      const ray = acc.mul(stepL).mul(0.0026);
      out.addAssign(vec3(0.5, 0.8, 0.82).mul(ray).mul(uRays));
    });
    out.addAssign(glow.rgb.mul(uBloom));
    // film: a warm halation round the brightest things, the blacks lifted a little toward a warm grey
    out.addAssign(glow.rgb.mul(vec3(0.35, 0.12, 0.05)).mul(uBloom));
    out.assign(out.mul(0.985).add(vec3(0.005, 0.0042, 0.0035)));
    const lum = dot(out, vec3(0.2126, 0.7152, 0.0722));
    out.assign(mix(vec3(lum), out, mix(1.0, 1.12, uGrade)));
    const tone = mix(vec3(0.94, 1.0, 1.06), vec3(1.05, 1.0, 0.93), smoothstep(0.02, 0.6, lum));
    out.mulAssign(mix(vec3(1.0), tone, uGrade));
    const vq = uv.sub(0.5).mul(vec2(1.0, 0.75));
    out.mulAssign(mix(1.0, 0.72, smoothstep(0.2, 0.75, dot(vq, vq).mul(2.0))));
    // grain: new each frame, a little stronger in the mid-tones, as on negative film
    const px = floor(uv.mul(uRes));
    const gr = fract(sin(dot(px.add(uGrainT.mul(vec2(37.1, 91.7))), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
    const lum2 = dot(out, vec3(0.2126, 0.7152, 0.0722));
    out.mulAssign(gr.mul(mix(0.03, 0.075, smoothstep(0.0, 0.25, lum2).mul(smoothstep(2.5, 0.4, lum2)))).add(1.0));
    return vec4(out, 1);
  })();
  const quad = new QuadMesh(post);

  // ---- page ----
  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  const gui = new GUI({ title: "whale" });
  const state = { frame: 0, hold: -1, baked: 0, t: 0, sec: 0 };
  const rebake = () => void bake();
  gui.add(look, "hold", -1, 1, 0.001).name("hold (-1 plays)");
  gui.add(look, "view", views);
  gui.add(look, "side", { "by time": 0, city: 1, ocean: 2 });
  gui
    .add(look, "free", 0, 1, 1)
    .name("free camera")
    .onChange((v: number) => {
      controls.enabled = !!v;
      if (v) controls.target.copy(whaleCentre());
    });
  const fs = gui.addFolder("swaps");
  fs.add(look, "start", 0, DURATION, 0.1);
  fs.add(look, "swap1", 15, 28, 0.01).onFinishChange(rebake);
  fs.add(look, "window", 0.2, 6, 0.01);
  fs.add(look, "spread", 0, 2, 0.01);
  fs.add(look, "lead", 0, 2, 0.01);
  fs.add(look, "speed", 0, 400, 1);
  fs.add(look, "overshoot", -200, 300, 1);
  fs.add(look, "lead_in", 1, 8, 0.01);
  fs.add(look, "roll", -3, 3, 0.01);
  const fp = gui.addFolder("swap point (rebakes)");
  for (const [k, lo, hi] of [
    ["camAz", -180, 180],
    ["camEl", 5, 89],
    ["camDist", 200, 2000],
    ["fov", 15, 90],
    ["whaleY", 40, 500],
    ["whaleLength", 100, 900],
  ] as const)
    fp.add(look, k, lo, hi, 0.1).onFinishChange(async () => {
      if (k === "whaleLength") await swapModel();
      else rebake();
    });
  fp.add(look, "flip", 0, 1, 1).onFinishChange(rebake);
  fp.add(look, "model", ["whale", "orca"]).onFinishChange(() => swapModel());
  const fb = gui.addFolder("way back (rebakes)");
  for (const [k, lo, hi] of [
    ["slow", 5, 60],
    ["slowIn", 1, 6],
    ["watch", 0, 10],
    ["up", 1, 8],
    ["peak", 20, 250],
    ["brake", 1, 15],
    ["besideHold", 3, 8],
    ["arc", 50, 800],
    ["level", 10, 300],
    ["lookAhead", 30, 800],
    ["follow", 0, 10],
    ["partLen", 0, 8],
    ["partBack", 0, 80],
    ["partUp", 0, 50],
    ["partSlow", 0, 13],
    ["h0", 0, 200],
    ["vmax", 20, 400],
    ["liftLen", 20, 400],
    ["roofLen", 0, 800],
    ["roofY", 20, 200],
    ["roofPitch", -10, 45],
    ["climbLen", 150, 1500],
    ["crestSpeed", 5, 100],
    ["crestEase", 0.5, 8],
    ["glance", -40, 40],
  ] as const)
    fb.add(look, k, lo, hi, 0.1).onFinishChange(rebake);
  fb.add(look, "heroSpeed", 4, 30, 0.1).onFinishChange(rebake);
  fb.add(look, "camSide", 3, 20, 0.1).onFinishChange(rebake);
  fb.add(look, "camUp", 0, 6, 0.01).onFinishChange(rebake);
  fb.add(look, "camBack", -6, 6, 0.01).onFinishChange(rebake);
  fb.add(look, "smooth", 0.05, 3, 0.01);
  fb.add(look, "bank", 0, 3, 0.01);
  const fo = gui.addFolder("old world in the new");
  fo.add(look, "cityOnWhale", 0, 1, 0.01).onFinishChange(rebake);
  fo.add(look, "cityStays", 0, 1, 0.01);
  fo.add(look, "buildingsHold", 0, 10, 0.1);
  fo.add(look, "fadeTo", 0.1, 12, 0.1);
  fo.add(look, "pagePace", 0.05, 2, 0.01);
  fo.add(look, "pageNear", 40, 1200, 1).onFinishChange(rebake);
  fo.add(look, "pageBias", 0.2, 3, 0.01).onFinishChange(rebake);
  fo.add(look, "glow", 0, 4, 0.01);
  fo.add(look, "carve", 0, 6, 0.01).onFinishChange(rebake);
  fo.add(look, "ink", 0, 1, 0.01);
  const fw = gui.addFolder("worlds");
  fw.add(look, "swimSpeed", 0, 60, 0.1);
  fw.add(look, "swimRate", 0, 3, 0.01);
  fw.add(look, "swimStart", 0.1, 8, 0.1);
  fw.add(look, "lights", 0, 2, 0.01).onFinishChange(rebake);
  fw.add(look, "fog", 0, 0.004, 0.00001).onFinishChange(rebake);
  fw.add(look, "floorFog", 0, 0.04, 0.0005);
  gui.add({ rebake }, "rebake");
  // watching one part: loop a stretch of story seconds (it may wrap round the loop's end), or hold one
  const part = { from: 0, to: 0, at: -1 };
  const parts: Record<string, () => [number, number]> = {
    whole: () => [0, 0],
    s1: () => [look.swap1 - 7, look.swap1 + 9],
    s2: () => [look.swap2 - 7, look.swap2 + 8],
    city: () => [look.swap2 + 3, look.swap1 - 2],
  };
  const watch = (k: string) => {
    [part.from, part.to] = parts[k]();
    part.at = -1;
    clock0 = performance.now();
  };
  let clock0 = performance.now();
  const fwt = gui.addFolder("watch");
  fwt.add({ "whole loop": () => watch("whole") }, "whole loop");
  fwt.add({ "first swap": () => watch("s1") }, "first swap");
  fwt.add({ "second swap": () => watch("s2") }, "second swap");
  fwt.add({ "over the city": () => watch("city") }, "over the city");
  fwt.add(state, "sec").name("story second").listen().disable();
  const pp = params.get("part");
  if (pp && parts[pp]) watch(pp);
  else if (pp && /^[\d.]+-[\d.]+$/.test(pp)) [part.from, part.to] = pp.split("-").map(Number) as [number, number];
  if (params.get("at")) part.at = +params.get("at")!;
  async function swapModel() {
    ocean = await makeOcean(`./models/${look.model}.glb`, look.whaleLength, skin, DURATION);
    pages = makePages({ citySnap: snapCity.texture, snapView, snapProj, age: uPageAge, fogDensity: ocean.fogDensity, water: ocean.water, ink: uInk, goAt: uPageGo });
    ocean.scene.add(pages.mesh, school.mesh, reef.group, kelp.mesh);
    await bake();
  }
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  // (the panel and the frame meter only with `?gui`: the page is linked from the day's main one, as a film to watch)
  if (!params.has("gui")) {
    gui.hide();
    stats.dom.style.display = "none";
  }
  const credit = document.createElement("div");
  credit.style.cssText = "position:fixed;bottom:6px;right:10px;font:11px system-ui;color:#fff8;pointer-events:none";
  const showCredit = () => {
    const c = ocean.credit;
    credit.textContent = c ? `${c.title} by ${c.author?.replace(/\s*\(.*\)/, "")}, ${c.license?.replace(/\s*\(.*\)/, "")}` : "";
  };
  document.body.append(credit);
  Object.assign(window, {
    __whale: {
      look,
      state,
      bake,
      camera,
      renderer,
      controls,
      shot,
      shotS,
      story,
      playheadOf,
      duration: DURATION,
      watch,
      city,
      get plan() {
        return plan;
      },
      whaleCentre: () => whaleCentre(),
      heading: () => heading(),
    },
  });

  await bake();
  showCredit();

  wrap.render = ({ playhead }) => {
    if (baking) return;
    const t = state.hold >= 0 ? state.hold : look.hold >= 0 ? look.hold : playhead;
    let sec = story(t);
    if (state.hold < 0 && look.hold < 0) {
      if (part.at >= 0) sec = part.at;
      else if (part.from !== part.to) {
        const len = (((part.to - part.from) % DURATION) + DURATION) % DURATION;
        sec = (part.from + (((performance.now() - clock0) / 1000) % len)) % DURATION;
      }
    }
    state.t = t;
    state.sec = sec;
    poseWorlds(sec);
    const inOceanAt = (x: number) => {
      const forced = look.view === 1 || look.view === 3 ? 0 : look.view === 2 ? 1 : look.side ? look.side - 1 : -1;
      return forced >= 0 ? forced === 1 : underAt(x);
    };
    if (!look.free) {
      camera.fov = look.fov;
      camera.updateProjectionMatrix();
      const sh = shotS(sec);
      if (inOceanAt(sec)) {
        sh.pos.x += sh.shift;
        sh.target.x += sh.shift;
      }
      place(camera, sh);
    } else controls.update();
    camera.updateMatrixWorld(true);
    // which world, and which swap is near
    const under = sec >= look.swap1 && sec < look.swap2;
    const forced = look.view === 1 || look.view === 3 ? 0 : look.view === 2 ? 1 : look.side ? look.side - 1 : -1;
    const inOcean = forced >= 0 ? forced === 1 : under;
    const first = Math.abs(sec - look.swap1) < Math.abs(sec - look.swap2);
    const S = first ? look.swap1 : look.swap2;
    uSide.value = first === inOcean ? 1 : 0; // the first swap goes to the ocean, the second to the city
    uS.value = look.view === 0 ? (sec - S) / look.window : -9;
    uSpread.value = look.spread;
    uLead.value = first ? look.lead : 0;
    uView.value = look.view;
    const snaps = first ? { city: snapCity, ocean: snapOcean, view: snapView, proj: snapProj } : { city: snap2City, ocean: snap2Ocean, view: snap2View, proj: snap2Proj };
    tOther.value = inOcean ? snaps.city.texture : snaps.ocean.texture;
    tOwnDepth.value = inOcean ? snaps.ocean.depthTexture : snaps.city.depthTexture;
    passView.value.copy(snaps.view.value);
    // the second snapshots are in the city's frame; from the ocean, shift back into it first
    if (!first && inOcean) passView.value.multiply(new Matrix4().makeTranslation(-plan.shift, 0, 0));
    passProj.value.copy(snaps.proj.value);
    uHeroOn.value = first ? 0 : 1;
    uRays.value = inOcean ? smootherJS(look.swap1 + 0.6, look.swap1 + 3.5, sec) * (1 - smootherJS(look.swap2 - 3.0, look.swap2 - 0.4, sec)) * look.rays : 0;
    uSec.value = sec;
    uSunO.value.copy(oceanSun).normalize().applyAxisAngle(Y, plan.turn);
    if (!first) {
      uHeroD.value.copy(heroDir()).multiplyScalar(look.heroSpeed * (sec - look.swap2));
      // the truck's room, turned to drive along -x, about the truck in the city and about the fish in the ocean (which
      // it holds whole), so the whole truck and the whole fish ride together through the dissolve
      const hb = city.heroBox;
      uHeroC.value.copy(inOcean ? heroPath(sec) : carAt(sec)).add(v3(-hb.mid, hb.height / 2, 0));
      uHeroH.value.set(hb.halfLen + 0.8, hb.height / 2 + 0.6, hb.halfWidth + 0.6);
    }
    projInv.value.copy(camera.projectionMatrixInverse);
    camWorld.value.copy(camera.matrixWorld);
    uBloom.value = inOcean ? look.bloomOcean : look.bloomCity;
    uGrade.value = inOcean ? 0 : 1;
    uGrainT.value = Math.round(sec * 30) % 997;
    uRes.value.set(canvas.width, canvas.height);
    renderer.setRenderTarget(main);
    renderer.render(inOcean ? ocean.scene : city.scene, camera);
    renderer.setRenderTarget(null);
    quad.render(renderer);
    stats.update();
    showCredit();
    state.frame++;
  };
  wrap.resize = ({ width: w, height: h }) => {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    main.dispose();
    main = rt(canvas.width, canvas.height);
    tCur.value = main.texture;
    tDepth.value = main.depthTexture;
    rebake();
  };
  wrap.unload = () => {
    renderer.dispose();
    gui.destroy();
    stats.dom.remove();
    credit.remove();
  };
};

// Chromium's Tint fails on a swizzle of a swizzle (v.xy.x) that three writes in places; flatten them (see day 4)
function flattenSwizzles(renderer: WebGPURenderer) {
  const { device } = renderer.backend as unknown as { device?: GPUDevice };
  if (!device) return;
  const create = device.createShaderModule.bind(device);
  const flat = (_: string, first: string, second: string) => `.${first["xyzw".indexOf(second)]}`;
  device.createShaderModule = (descriptor) => create({ ...descriptor, code: descriptor.code.replace(/\.([xyzw]{2,4})\.([xyzw])\b/g, flat) });
}

function smootherJS(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * t * (t * (6 * t - 15) + 10);
}

function smoothstepJS(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: window.devicePixelRatio,
  animate: true,
  duration: DURATION * 1000,
  exportFps: 60,
  framesFormat: ["webm"],
};
ssam(sketch, settings);
