// Stairs in the air, a man climbing, seen from the side by an eye that circles one upright axis at a steady rate and
// rises steadily: a turntable, nothing in it moving. He walks straight, always the same way. Each flight lasts about
// half a turn, so he climbs up to the right, the stairs swing end-on, and he climbs up to the left. When he reaches a
// top landing the eye is roughly before or behind him, and the next flight is the last one's straight run on, moved
// along the eye's line of sight and scaled about the eye by how far it moved (he takes the size of the flight he is
// on): through a real lens its landing covers the same pixels as the one he stands on, at that moment and no other.
// How far it is moved is chosen to bring its middle back to the axis, which is what keeps him in the picture without
// the eye following him. Around hang other flights that never line up.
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
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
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
const { Fn, vec3, mix, smoothstep, pow, max, positionWorld, positionView, cameraNear, cameraFar, viewZToPerspectiveDepth, uniform, mx_fractal_noise_float, mx_noise_float, normalWorld, fog, rangeFogFactor } = T;

const deg = Math.PI / 180;
const look = {
  seed: 5,
  flights: 8, // in a loop (even: half a turn of the eye each)
  steps: 14, // a flight's, about
  cross: 24, // degrees off dead ahead / dead behind the eye may be at a crossing: what makes the flights differ
  scatter: 1.0, // m a flight's middle may miss the axis by, along his way
  stepRise: 0.19,
  tread: 0.3, // m; one step of his a tread
  landing: 5, // treads long
  width: 1.3,
  thick: 0.35,
  elevation: 4, // degrees the eye looks down
  tilt: -9, // the eye's circle leans: lower before him, higher behind (which also buys headroom under the next flight but one)
  lens: 14, // degrees of view, top to bottom: small is near orthographic
  view: 5.6, // half-height of the picture at the axis, m
  lift: 1.0, // what the eye looks at, over his feet
  others: 70, // flights that never line up, in a loop's height
  spread: 90, // how far out they hang, m
  walk: 1.35,
  lean: 7,
  sunTurn: 20,
  sunHeight: 58,
  fill: 0.9,
  haze: 1,
};

const sstep = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const frac = (x: number) => x - Math.floor(x);
const mod = (i: number, n: number) => ((i % n) + n) % n;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const Y = new Vector3(0, 1, 0);

const walker = await loadWalker();

// ---- one flight, in its own frame at its own size: +x up the stairs, origin the middle of the bottom landing ----
const dims = () => ({ a: look.tread, r: look.stepRise, w: Math.round(look.landing) * look.tread, t: look.thick, wid: look.width });
const runOf = (n: number) => dims().w + (n - 1) * dims().a; // landing middle to landing middle
const floorLocal = (n: number, x: number) => {
  const { a, r, w } = dims();
  return r * Math.min(n, Math.max(0, Math.floor((x - w / 2) / a) + 1));
};
const underLocal = (n: number, x: number) => {
  const { a, r, w, t } = dims();
  const slope = r / a;
  return Math.min(Math.max((x - w / 2) * slope - t * Math.sqrt(1 + slope * slope), -t), n * r - t);
};
const insideLocal = (n: number, x: number, y: number, z: number, grow = 0) => {
  const { a, w, wid } = dims();
  if (Math.abs(z) > wid / 2 + grow || x < -w / 2 - grow || x > w / 2 + (n - 1) * a + w + grow) return false;
  return y <= floorLocal(n, x) + grow && y >= underLocal(n, x) - grow;
};
function flightGeometry(n: number) {
  const { a, r, w, t, wid } = dims();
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

// a placed flight: world = O + s Ry(yaw) local
type Placed = { n: number; s: number; yaw: number; O: Vector3 };
const toLocal = (f: Placed, p: Vector3, out: Vector3) => {
  out.copy(p).sub(f.O);
  if (f.yaw) out.applyAxisAngle(Y, -f.yaw);
  return out.multiplyScalar(1 / f.s);
};
const _l = new Vector3();
const _l2 = new Vector3();
const insideWorld = (f: Placed, p: Vector3, grow = 0) => {
  toLocal(f, p, _l);
  return insideLocal(f.n, _l.x, _l.y, _l.z, grow / f.s);
};
// does the flight stand between the eye and a point (it hides it)?
const hides = (f: Placed, eye: Vector3, p: Vector3) => {
  const { a, w, t, wid, r } = dims();
  toLocal(f, eye, _l);
  const ex = _l.x;
  const ey = _l.y;
  const ez = _l.z;
  toLocal(f, p, _l2);
  const ea = [ex, ey, ez];
  const da = [_l2.x - ex, _l2.y - ey, _l2.z - ez];
  const lo = [-w / 2, -t, -wid / 2];
  const hi = [w / 2 + (f.n - 1) * a + w, f.n * r, wid / 2];
  let t0 = 0;
  let t1 = 0.985;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(da[i]) < 1e-9) {
      if (ea[i] < lo[i] || ea[i] > hi[i]) return false;
      continue;
    }
    const ta = (lo[i] - ea[i]) / da[i];
    const tb = (hi[i] - ea[i]) / da[i];
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
    if (t0 > t1) return false;
  }
  for (let i = 0; i <= 10; i++) {
    const u = t0 + ((t1 - t0) * i) / 10;
    if (insideLocal(f.n, ex + da[0] * u, ey + da[1] * u, ez + da[2] * u)) return true;
  }
  return false;
};
// is any of the flight in the near part of the picture's cone (where a real lens makes it huge)?
const _m = new Vector3();
const nearLens = (f: Placed, eye: Vector3, u: Vector3, D: number) => {
  const tn = Math.tan((look.lens * deg) / 2) * 2.2;
  const L = runOf(f.n);
  for (let k = 0; k <= 6; k++) {
    const x = (L * k) / 6;
    _m.set(x, floorLocal(f.n, x), 0).multiplyScalar(f.s);
    if (f.yaw) _m.applyAxisAngle(Y, f.yaw);
    _m.add(f.O).sub(eye);
    const z = _m.dot(u);
    if (z < -3 * f.s || z > 0.6 * D) continue;
    const perp = Math.sqrt(Math.max(0, _m.lengthSq() - z * z));
    if (perp < Math.max(z, 0) * tn + 2.5 * f.s) return true;
  }
  return false;
};

// ---- the plan: the flights he climbs in a loop, the eye's steady way round, and where each flight has to be ----
const K = 240;
function plan(ns: number[], jit: number[]) {
  const N = ns.length;
  const { r } = dims();
  const S = [0];
  const Yb = [0];
  for (let j = 0; j < N; j++) {
    S.push(S[j] + runOf(ns[j]));
    Yb.push(Yb[j] + ns[j] * r);
  }
  const SN = S[N]; // what he walks in a loop, at his own size (he walks at a steady pace, so this is also the time)
  const YN = Yb[N];
  const locate = (s: number) => {
    const p = Math.floor(s / SN);
    const x = s - p * SN;
    let j = 0;
    while (j < N - 1 && x >= S[j + 1]) j++;
    return { i: p * N + j, j, p, x: x - S[j] };
  };
  // his floor, unrolled (his own space): one staircase for ever
  const floorAt = (s: number) => {
    const { j, p, x } = locate(s);
    return p * YN + Yb[j] + floorLocal(ns[j], x);
  };
  const D = look.view / Math.tan((look.lens * deg) / 2);
  // the eye's turn: half a turn a flight on the whole; crossing j comes with the eye dead ahead (even) or dead behind
  // (odd), give or take dev(j)
  const omega = (N * Math.PI) / SN;
  let phi0 = 0;
  for (let j = 0; j < N; j++) phi0 -= (omega * S[j + 1] - Math.PI / 2 - Math.PI * j) / N;
  const dev = (j: number) => phi0 + omega * S[j + 1] - Math.PI / 2 - Math.PI * j;
  // the eye's way: round an upright axis (which may drift a little, steadily), rising with him, smoothed
  const cs = { Delta: new Vector3(0, YN, 0), ax: 0, az: 0, c: new Float32Array(K) };
  const cAt = (x: number) => {
    const u = frac(x / SN) * K;
    const i = Math.floor(u);
    return cs.c[i % K] * (1 - (u - i)) + cs.c[(i + 1) % K] * (u - i);
  };
  const axisAt = (s: number) => new Vector3(cs.ax + (cs.Delta.x * s) / SN, (cs.Delta.y * s) / SN + cAt(s), cs.az + (cs.Delta.z * s) / SN);
  const eyeAt = (s: number) => {
    const phi = phi0 + omega * s;
    const el = (look.elevation + look.tilt * Math.sin(phi)) * deg;
    const u = new Vector3(-Math.cos(el) * Math.sin(phi), -Math.sin(el), -Math.cos(el) * Math.cos(phi));
    const right = new Vector3(Math.cos(phi), 0, -Math.sin(phi));
    const up = new Vector3().crossVectors(right, u);
    const target = axisAt(s);
    target.y += look.lift;
    return { eye: target.clone().addScaledVector(u, -D), u, right, up, phi };
  };
  // the flights, one after another: each next one scaled about the eye (where it is as he gets to the landing) by
  // sigma, chosen so its middle comes back to the axis (b: a little before or past it, to close the sizes in a loop)
  const chain = (b: number) => {
    // (flight 0 follows the loop's last crossing, an odd one: its middle where that rule puts it)
    const O = [new Vector3(b + jit[N - 1] - runOf(ns[0]) / 2, 0, 0)];
    const sc = [1];
    const sig: number[] = [];
    const gap: number[] = [];
    for (let j = 0; j < N; j++) {
      const e = eyeAt(S[j + 1]).eye;
      const s = sc[j];
      const W = O[j].clone().add(new Vector3(runOf(ns[j]) * s, ns[j] * r * s, 0));
      const Ln = runOf(ns[(j + 1) % N]);
      const Xt = jit[j] + (j % 2 === 0 ? -b : b); // the axis stands at x 0: it drifts, if at all, only sideways
      let sg = (Xt - e.x) / (W.x - e.x + (s * Ln) / 2);
      if (!Number.isFinite(sg)) sg = 1;
      sg = clamp(sg, 0.6, 1.7);
      const Wn = e.clone().addScaledVector(W.clone().sub(e), sg);
      sig.push(sg);
      sc.push(s * sg);
      gap.push(Wn.distanceTo(W));
      O.push(Wn);
    }
    return { O, sc, sig, gap };
  };
  let ch = chain(0);
  let err = 0;
  let rounds = 0;
  for (; rounds < 60; rounds++) {
    // b: the sizes come round to where they began
    let b0 = 0;
    let f0 = Math.log(chain(b0).sc[N]);
    let b1 = 0.3;
    for (let it = 0; it < 12 && Math.abs(f0) > 1e-10; it++) {
      const f1 = Math.log(chain(b1).sc[N]);
      if (Math.abs(f1 - f0) < 1e-14) break;
      const b2 = clamp(b1 - (f1 * (b1 - b0)) / (f1 - f0), -4, 4);
      b0 = b1;
      f0 = f1;
      b1 = b2;
    }
    ch = chain(Math.abs(f0) < 1e-10 ? b0 : b1);
    // the eye follows what came out: the loop's shift, the axis through the middle of his way, his height smoothed
    const nd = ch.O[N].clone().sub(ch.O[0]);
    const py = new Float32Array(K);
    let mz = 0;
    for (let k = 0; k < K; k++) {
      const s = (k / K) * SN;
      const { j, x } = locate(s);
      mz += (ch.O[j].z - (nd.z * k) / K) / K;
      py[k] = ch.O[j].y + ch.sc[j] * floorLocal(ns[j], x) - (nd.y * k) / K;
    }
    const c2 = new Float32Array(K);
    const sm = Math.round((2.6 / SN) * K);
    for (let k = 0; k < K; k++) {
      let a = 0;
      let wsum = 0;
      for (let d = -3 * sm; d <= 3 * sm; d++) {
        const wg = Math.exp((-0.5 * d * d) / (sm * sm));
        a += wg * py[mod(k + d, K)];
        wsum += wg;
      }
      c2[k] = a / wsum;
    }
    err = nd.distanceTo(cs.Delta) + Math.abs(mz - cs.az);
    for (let k = 0; k < K; k++) err = Math.max(err, Math.abs(c2[k] - cs.c[k]));
    cs.Delta.copy(nd);
    cs.az = mz;
    cs.c.set(c2);
    if (err < 1e-7) break;
  }
  ch = chain(0);
  {
    // (once more with the settled eye, b found again)
    let b0 = 0;
    let f0 = Math.log(ch.sc[N]);
    let b1 = 0.3;
    for (let it = 0; it < 12 && Math.abs(f0) > 1e-12; it++) {
      const f1 = Math.log(chain(b1).sc[N]);
      if (Math.abs(f1 - f0) < 1e-15) break;
      const b2 = clamp(b1 - (f1 * (b1 - b0)) / (f1 - f0), -4, 4);
      b0 = b1;
      f0 = f1;
      b1 = b2;
    }
    ch = chain(Math.abs(f0) < 1e-12 ? b0 : b1);
  }
  const { O, sc, sig, gap } = ch;
  const Delta = cs.Delta;
  // flight i (any whole number: the loop goes on both ways)
  const flight = (i: number) => {
    const j = mod(i, N);
    const p = Math.floor(i / N);
    return { n: ns[j], s: sc[j], yaw: 0, O: O[j].clone().addScaledVector(Delta, p), bs: p * SN + S[j], by: p * YN + Yb[j], sig: sig[j], gap: gap[j] };
  };
  // a point of his space, on flight i, in the world
  const toWorld = (i: number, q: Vector3) => {
    const f = flight(i);
    return new Vector3(q.x - f.bs, q.y - f.by, q.z).multiplyScalar(f.s).add(f.O);
  };
  return { N, ns, S, Yb, SN, YN, D, sig, sc, O, Delta, locate, floorAt, eyeAt, axisAt, flight, toWorld, dev, err, rounds };
}
type Plan = ReturnType<typeof plan>;

// how bad a plan is: flights standing in his way, flights hiding him, him out of the picture, the axis drifting
const tally = { way: 0, hid: 0, lens: 0, out: 0 };
function cost(P: Plan, note = false) {
  const { a } = dims();
  let bad = 0;
  const tl = { way: 0, hid: 0, lens: 0, out: 0 };
  if (!(P.err < 1e-4)) bad += 1000;
  for (let j = 0; j < P.N; j++) if (Math.abs(P.dev(j)) > look.cross * deg * 1.25) bad += 30;
  bad += Math.round(4 * Math.max(0, Math.hypot(P.Delta.x, P.Delta.z) - 1.5));
  const fl: (Placed & { i: number })[] = [];
  for (let i = -2 * P.N; i < 3 * P.N; i++) fl.push({ ...P.flight(i), i });
  const q = new Vector3();
  // his way over each flight, against every other flight
  for (let j = 0; j < P.N; j++) {
    const L = runOf(P.ns[j]);
    for (let x = -0.4; x <= L + 0.4; x += a) {
      const fy = floorLocal(P.ns[j], x);
      for (const h of [0.35, 1.0, 1.9])
        for (const z of [-0.4, 0.4]) {
          q.set(x + P.S[j], fy + h + P.Yb[j], z);
          const w = P.toWorld(j, q);
          for (const f of fl) if (f.i !== j && insideWorld(f, w, 0.15)) ((bad += 4), tl.way++);
        }
    }
  }
  // him, seen from the eye, through the loop
  const M = 240;
  const v = new Vector3();
  for (let k = 0; k < M; k++) {
    const s = ((k + 0.5) / M) * P.SN;
    const { i, x } = P.locate(s);
    const L = runOf(P.ns[mod(i, P.N)]);
    const ey = P.eyeAt(s);
    for (const f of fl) if (f.i !== i && nearLens(f, ey.eye, ey.u, P.D)) ((bad += 1), tl.lens++);
    for (const h of [0.25, 1.0, 1.65]) {
      const w = P.toWorld(i, q.set(s, P.floorAt(s) + h, 0));
      if (h === 1.0) {
        v.copy(w).sub(ey.eye);
        const z = v.dot(ey.u);
        if (Math.abs((v.dot(ey.right) / z) * P.D) > look.view * 0.62 || Math.abs((v.dot(ey.up) / z) * P.D) > look.view * 0.5) ((bad += 2), tl.out++);
      }
      for (const f of fl) {
        // the landing he has just left or is coming to covers his feet by design, and the stairs he has just stepped
        // onto may rise before him toward the eye: there he is drawn in front
        if ((f.i === i || f.i === i - 1) && x < 2.4) continue;
        if (f.i === i + 1 && x > L - 2.4) continue;
        if (f.i === i && h < 0.9) continue; // (his own treads are under his feet)
        if (hides(f, ey.eye, w)) ((bad += 1), tl.hid++);
      }
    }
  }
  if (note) Object.assign(tally, tl);
  return bad;
}

function makePlan() {
  const N = Math.max(2, 2 * Math.round(look.flights / 2));
  const { a, w } = dims();
  let best: Plan | null = null;
  let bc = Infinity;
  const R = rng(look.seed * 7919 + 13);
  let tries = 0;
  const wn = Math.PI / runOf(Math.round(look.steps));
  for (; tries < 120 && bc > 0; tries++) {
    // how far off dead ahead / behind the eye is to be at each crossing; the flights' lengths follow from that
    const dl: number[] = [];
    for (let j = 0; j < N; j++) dl.push((R() * 2 - 1) * look.cross * deg);
    const ns: number[] = [];
    for (let j = 0; j < N; j++) ns.push(Math.max(4, Math.round(((Math.PI + dl[j] - dl[mod(j - 1, N)]) / wn - w) / a + 1)));
    // a whole number of his walk's cycles in a loop: an even number of treads
    if (ns.reduce((acc, n) => acc + n + Math.round(look.landing) - 1, 0) % 2) ns[0] += 1;
    const jit: number[] = [];
    for (let j = 0; j < N; j++) jit.push((R() * 2 - 1) * look.scatter);
    const P = plan(ns, jit);
    const c = cost(P);
    if (c < bc) ((bc = c), (best = P));
  }
  cost(best!, true);
  return { P: best!, cost: bc, tries };
}

// the flights that never line up: hung about the axis, any way round, bigger far off; none in his way, none ever
// between the eye and him, none near the lens
function makeOthers(P: Plan) {
  const R = rng(look.seed * 104729 + 7);
  const out: Placed[] = [];
  const M = 120;
  const sights: { eye: Vector3; u: Vector3; pts: Vector3[] }[] = [];
  for (let k = 0; k < M; k++) {
    const s = ((k + 0.5) / M) * P.SN;
    const { i } = P.locate(s);
    const ey = P.eyeAt(s);
    sights.push({ eye: ey.eye, u: ey.u, pts: [0.2, 1.0, 1.7].map((h) => P.toWorld(i, new Vector3(s, P.floorAt(s) + h, 0))) });
  }
  const walked: Placed[] = [];
  for (let i = -P.N; i < 2 * P.N; i++) walked.push(P.flight(i));
  const { r } = dims();
  const mid = (f: Placed, k: number) => {
    const L = runOf(f.n);
    const x = (L * k) / 6;
    return new Vector3(x, floorLocal(f.n, x) - 0.1, 0).multiplyScalar(f.s).applyAxisAngle(Y, f.yaw).add(f.O);
  };
  const shifted = (f: Placed, p: number): Placed => ({ ...f, O: f.O.clone().addScaledVector(P.Delta, p) });
  let tries = 0;
  while (out.length < look.others && tries < look.others * 60) {
    tries++;
    const c = P.axisAt(R() * P.SN);
    const rad = 9 + Math.pow(R(), 0.8) * (look.spread - 9);
    const th = R() * Math.PI * 2;
    const n = Math.round(6 + R() * 16);
    const sc = (0.6 + R() * 0.9) * (1 + rad / 45);
    const yaw = R() * Math.PI * 2;
    const ctr = new Vector3(c.x + Math.cos(th) * rad, c.y, c.z + Math.sin(th) * rad);
    const f: Placed = { n, s: sc, yaw, O: new Vector3() };
    f.O.copy(ctr).sub(new Vector3(runOf(n) / 2, (n * r) / 2, 0).multiplyScalar(sc).applyAxisAngle(Y, yaw));
    let ok = true;
    for (let p = -2; p <= 2 && ok; p++) {
      const g = shifted(f, p);
      for (const sg of sights) {
        if (nearLens(g, sg.eye, sg.u, P.D)) ok = false;
        else for (const w of sg.pts) if (hides(g, sg.eye, w)) ok = false;
        if (!ok) break;
      }
      // clear of the flights he climbs, and of the others already hung
      for (const wf of walked) {
        if (!ok) break;
        for (let k = 0; k <= 6 && ok; k++) if (insideWorld(g, mid(wf, k), 1.2 * wf.s) || insideWorld(wf, mid(g, k), 1.2 * g.s)) ok = false;
      }
      for (const of of out) {
        if (!ok) break;
        for (let k = 0; k <= 6 && ok; k++) if (insideWorld(g, mid(of, k), 0.5 * g.s) || insideWorld(of, mid(g, k), 0.5 * g.s)) ok = false;
      }
    }
    if (ok) out.push(f);
  }
  return out;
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
  // the sky, as a wider lens than the picture's would see it (through the picture's own narrow one it would be a
  // blur racing past): blue going pale to a hazy horizon, clouds above and a floor of them below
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
  // air between: the far flights go pale, which is what says they are far
  const uHazeNear = uniform(60);
  const uHazeFar = uniform(700);
  scene.fogNode = fog(hazeCol, rangeFogFactor(uHazeNear, uHazeFar));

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
  // near a crossing he is drawn nearer than he is, along the line of sight: only his depth moves, so the landing in
  // front of the one he stands on does not hide him (the shadow pass has its own material and is not moved)
  const uPull = uniform(0);
  walker.model.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const old = m.material as MeshStandardMaterial;
    const nm = new MeshStandardNodeMaterial();
    for (const k of ["map", "color", "roughness", "metalness", "normalMap", "normalScale", "roughnessMap", "metalnessMap", "emissive", "emissiveMap", "aoMap", "side", "alphaTest", "transparent", "opacity"] as const)
      if ((old as never)[k] !== undefined) (nm as never as Record<string, unknown>)[k] = (old as never)[k];
    nm.depthNode = viewZToPerspectiveDepth(positionView.z.add(uPull), cameraNear, cameraFar);
    m.material = nm;
  });

  const world = new Group();
  scene.add(world);
  const geos = new Map<number, BufferGeometry>();
  const geo = (n: number) => {
    if (!geos.has(n)) geos.set(n, flightGeometry(n));
    return geos.get(n)!;
  };
  let P!: Plan;
  const WIN = 3;
  const items: { f: Placed; meshes: Mesh[] }[] = [];
  let s0 = 0;
  let stride = 2 * look.tread;
  const speed = () => (look.walk * stride) / walker.duration; // m/s at his own size
  const build = () => {
    const t0 = performance.now();
    const made = makePlan();
    P = made.P;
    const t1 = performance.now();
    const others = makeOthers(P);
    stride = 2 * look.tread;
    for (const g of geos.values()) g.dispose();
    geos.clear();
    world.clear();
    // the world repeats every Delta, both ways for ever: each flight is drawn at the copies nearest the eye, shrunk
    // away to nothing at the window's ends (deep in the haze), so the picture depends only on where in a period the
    // eye is and the loop closes exactly
    items.length = 0;
    const add = (f: Placed) => {
      const meshes: Mesh[] = [];
      for (let m = 0; m < 2 * WIN + 1; m++) {
        const mesh = new Mesh(geo(f.n), stone);
        mesh.rotation.y = f.yaw;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        world.add(mesh);
        meshes.push(mesh);
      }
      items.push({ f, meshes });
    };
    for (let j = 0; j < P.N; j++) add(P.flight(j));
    for (const f of others) add(f);
    const lf = walker.feet[0];
    const pt = lf.nextTouch[0];
    const sg = stride / walker.cycle;
    const { a, w } = dims();
    s0 = frac((stride * pt + sg * walker.at(lf.z, pt) + 0.06 - w / 2 - a / 2) / a) * a;
    console.log(
      `climb: steps ${P.ns.join(" ")}; sizes ${P.sc
        .slice(0, P.N)
        .map((x) => x.toFixed(2))
        .join(
          " ",
        )}; eye off ahead/behind by ${P.ns.map((_, j) => (P.dev(j) / deg).toFixed(0)).join(" ")} deg; moved ${P.sig.map((x, j) => ((x > 1 ? 1 : -1) * P.flight(j).gap).toFixed(1)).join(" ")} m; a loop rises ${P.Delta.y.toFixed(1)} m, the axis drifts ${Math.hypot(P.Delta.x, P.Delta.z).toFixed(2)} m; eye ${P.D.toFixed(0)} m off; settled to ${P.err.toExponential(1)} in ${P.rounds} rounds; cost ${made.cost} (in his way ${tally.way}, hidden ${tally.hid}, near the lens ${tally.lens}, out of the picture ${tally.out}) after ${made.tries} tries (${(t1 - t0).toFixed(0)} ms); ${others.length} others (${(performance.now() - t1).toFixed(0)} ms); ${(P.SN / speed()).toFixed(1)} s a loop`,
    );
  };
  build();

  const cam = new PerspectiveCamera(look.lens, width / height, 2, 1500);
  const fwd = new Vector3(1, 0, 0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbg: any = {};
  const place = (t: number) => {
    const S = frac(t) * P.SN;
    const { i, x } = P.locate(S);
    const f = P.flight(i);
    // the eye: on its steady way, whatever he does
    const e = P.eyeAt(S);
    cam.position.copy(e.eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(cam.position.clone().add(e.u));
    cam.fov = look.lens;
    cam.aspect = width / height;
    cam.updateProjectionMatrix();
    camF.value.copy(e.u);
    camR.value.copy(e.right);
    camU.value.copy(e.up);
    uAsp.value = width / height;
    uHazeNear.value = P.D * 0.8;
    uHazeFar.value = P.D * 0.8 + 260 / Math.max(look.haze, 1e-3);

    const dl2 = P.Delta.lengthSq();
    for (const it of items) {
      const t0 = (it.f.O.dot(P.Delta) - cam.position.dot(P.Delta)) / dl2;
      const p0 = Math.ceil(-t0 - WIN);
      it.meshes.forEach((mesh, m) => {
        const pp = p0 + m;
        const k = 1 - sstep(WIN - 0.6, WIN, Math.abs(t0 + pp));
        mesh.visible = k > 1e-4;
        mesh.position.copy(it.f.O).addScaledVector(P.Delta, pp);
        mesh.scale.setScalar(it.f.s * Math.max(k, 1e-4));
      });
    }

    // him: the walk bent into a climb, a step a tread
    const ph = (S + s0) / stride;
    const sg = stride / walker.cycle;
    const probe = 0.06;
    const floors = walker.feet.map((ft) => {
      const k = walker.idx(ph);
      if (ft.planted[k]) {
        const pt = ft.lastTouch[k];
        return P.floorAt(S - frac(ph - pt) * stride + sg * walker.at(ft.z, pt) + probe);
      }
      const pl = ft.lastLift[k];
      const pn = ft.nextTouch[k];
      const dl = frac(ph - pl);
      const dn = frac(pn - ph);
      const u = dl / Math.max(dl + dn, 1e-6);
      const f0 = P.floorAt(S - dl * stride + sg * walker.at(ft.z, pl) + probe);
      const f1 = P.floorAt(S + dn * stride + sg * walker.at(ft.z, pn) + probe);
      return f0 + (f1 - f0) * sstep(0.0, 0.55, u) + (f1 > f0 + 1e-3 ? 0.05 * Math.sin(Math.PI * u) : 0);
    });
    const rootY = 0.5 * (floors[0] + floors[1]) - 0.04;
    walker.root.position.copy(P.toWorld(i, new Vector3(S, rootY, 0)));
    walker.root.rotation.set(0, Math.PI / 2, 0);
    walker.root.scale.setScalar(f.s);
    walker.root.updateMatrixWorld(true);
    walker.pose(ph, 0.6);
    const spine = walker.bones.get("spine");
    if (spine) {
      const qd = new Quaternion().setFromAxisAngle(new Vector3(0, 0, -1), look.lean * deg);
      const pw = spine.parent!.getWorldQuaternion(new Quaternion());
      const w = spine.getWorldQuaternion(new Quaternion()).premultiply(qd);
      spine.quaternion.copy(pw.invert().multiply(w));
      spine.updateMatrixWorld(true);
    }
    walker.feet.forEach((ft, j) => {
      const lift = walker.at(ft.y, ph) - ft.rest;
      const tl = new Vector3(walker.at(ft.x, ph), floors[j] - rootY + ft.rest + lift, sg * walker.at(ft.z, ph));
      walker.ik(ft, walker.root.localToWorld(tl), fwd);
    });
    // drawn in front of the nearer of the two landings at a crossing: after one onto a farther flight, before one
    // onto a nearer flight
    const L = runOf(f.n);
    const win = 2.4;
    const prev = P.flight(i - 1);
    let pull = 0;
    if (prev.sig > 1) pull = Math.max(pull, (prev.gap + 0.4 * f.s) * (1 - sstep(win * 0.5, win, x)));
    if (f.sig < 1) pull = Math.max(pull, (f.gap + 0.4 * f.s) * (1 - sstep(win * 0.5, win, L - x)));
    uPull.value = pull;
    dbg = { S, i, x, pull, s: f.s };

    // the sun stands still; the eye goes whole turns in a loop, so the light repeats with it
    const sa = look.sunTurn * deg;
    const sh = look.sunHeight * deg;
    const sd = new Vector3(Math.cos(sh) * Math.sin(sa), Math.sin(sh), Math.cos(sh) * Math.cos(sa));
    const at = P.axisAt(S);
    sun.position.copy(at).addScaledVector(sd, 120);
    sun.target.position.copy(at);
    const R = 34;
    const sc = sun.shadow.camera;
    sc.left = -R;
    sc.right = R;
    sc.top = R;
    sc.bottom = -R;
    sc.near = 1;
    sc.far = 260;
    sc.updateProjectionMatrix();
    fillL.intensity = look.fill;
    fillL.position
      .copy(at)
      .addScaledVector(e.u, -50)
      .add(new Vector3(0, 20, 0));
    fillL.target.position.copy(at);
  };

  const gui = new GUI({ title: "climb" });
  gui.close();
  for (const [k, lo, hi, st] of [
    ["seed", 0, 99, 1],
    ["flights", 2, 16, 2],
    ["steps", 6, 30, 1],
    ["cross", 0, 45, 0.5],
    ["scatter", 0, 4, 0.01],
    ["stepRise", 0.1, 0.3, 0.005],
    ["tread", 0.2, 0.5, 0.005],
    ["landing", 2, 10, 1],
    ["width", 0.6, 3, 0.01],
    ["thick", 0.1, 1.5, 0.01],
    ["elevation", -20, 40, 0.1],
    ["tilt", -30, 30, 0.1],
    ["lens", 1, 60, 0.1],
    ["view", 2, 20, 0.01],
    ["lift", -3, 4, 0.01],
    ["others", 0, 200, 1],
    ["spread", 20, 300, 1],
    ["walk", 0.4, 2.5, 0.01],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st).onFinishChange(build);
  for (const [k, lo, hi, st] of [
    ["lean", -10, 25, 0.1],
    ["sunTurn", -180, 180, 1],
    ["sunHeight", 5, 89, 1],
    ["fill", 0, 3, 0.01],
    ["haze", 0, 3, 0.01],
  ] as [keyof typeof look, number, number, number][])
    gui.add(look, k, lo, hi, st);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  const state = { hold: -1, frame: 0, pause: false, t: 0 };
  Object.assign(window, { __ana: { look, state, refresh: build, renderer, plan: () => P, dbg: () => dbg } });

  const clock0 = performance.now();
  wrap.render = () => {
    if (state.pause) return;
    const loopS = P.SN / speed();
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
