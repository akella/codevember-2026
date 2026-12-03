// The nest as frozen trajectories: every strand is the path a bird once flew, frozen. Each strand's path is closed
// into a loop: from its tip (its last point) out along a parametric flight up into a vortex ring above the bush and
// round it, and back down into its start (its first point), then along the strand itself to the tip again. The
// strand is a window of the loop as long as the strand; at rest the window is the strand. When the window slides
// along the loop the twig slithers out of its own place tip first, flies the ring, comes back in at its start and
// slides home, exactly into its old shape. Nothing is simulated: where every point is follows from the time.
//
// The flight, for a bird going from tip T to start S, in cylinders about the nest's axis: round by whole turns
// plus the angle from T to S, out to a ring of radius `ringR` at height `ringH` and back, winding about the ring's
// core (`thick`, `wind`) like smoke in a vortex ring, with a still field of waves (`flutter`) laid over it. At both
// ends it blends into the straight line along the strand's own tangent, so the twig leaves and lands smoothly.
//
// The first to leave (the top of the nest) come back last, so the nest rebuilds from the inside out; they fly the
// longer and make up the time with more turns, so all fly at about the same speed. A compute pass measures each
// flight and picks its turns whenever the ring changes.
import { Fn, Loop, atan, attribute, clamp, cos, float, floor, fract, instanceIndex, instancedArray, length, max, min, mix, mod, mx_noise_float, positionWorld, round, select, sin, smoothstep, uint, uniform, varyingProperty, vec2, vec3, vec4 } from "three/tsl";
import type { ComputeNode, Node, WebGPURenderer } from "three/webgpu";
import { BufferAttribute } from "three/webgpu";
import type { Motion, NestData, Points } from "./nest.ts";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;
const TAU = Math.PI * 2;

export function createFlight(data: NestData) {
  const N = data.cols.length / 4;
  // the strands: where each starts, how many points, how long it is
  const start = new Uint32Array(N),
    count = new Uint32Array(N);
  for (let j = 0, s = -1; j < data.info.length; j++) {
    if ((data.info[j] >>> 30) & 1) start[++s] = j;
    count[s]++;
  }
  const P = data.pts;
  const rnd = (i: number, k: number) => {
    const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const strand = new Float32Array(N * 4),
    random = new Float32Array(N * 4),
    lengths = new Float32Array(N);
  const key = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = start[i],
      n = count[i];
    let l = 0;
    for (let k = 1; k < n; k++) l += Math.hypot(P[(a + k) * 4] - P[(a + k - 1) * 4], P[(a + k) * 4 + 1] - P[(a + k - 1) * 4 + 1], P[(a + k) * 4 + 2] - P[(a + k - 1) * 4 + 2]);
    lengths[i] = l;
    const t = (a + n - 1) * 4;
    // the top of the nest goes first; a little shuffle so it frays instead of peeling in a level line
    key[i] = -(P[t + 2] + 0.035 * rnd(i, 7));
    for (let c = 0; c < 4; c++) random[i * 4 + c] = rnd(i, c);
  }
  const order = [...key.keys()].sort((x, y) => key[x] - key[y]);
  order.forEach((i, r) => {
    strand[i * 4] = start[i];
    strand[i * 4 + 1] = count[i];
    strand[i * 4 + 2] = lengths[i];
    strand[i * 4 + 3] = r / (N - 1); // 0 leaves first
  });
  const rank = (i: number) => strand[i * 4 + 3];

  const SA = instancedArray(strand, "vec4").setName("flightStrands").toReadOnly();
  const SR = instancedArray(random, "vec4").setName("flightRandom").toReadOnly();
  const FL = instancedArray(new Float32Array(N * 2), "vec2").setName("flightLength"); // flight length, turns

  const U = {
    time: uniform(0), // seconds into the cycle
    rest: uniform(3), // seconds still, split between the start and the end of the cycle
    spread: uniform(4), // seconds over which they leave (and over which they come back)
    flight: uniform(10), // seconds the last to leave is away
    ramp: uniform(0.14), // of a bird's time, speeding up (and slowing down)
    speed: uniform(0.32), // m/s, cruising
    ringR: uniform(0.24),
    ringH: uniform(0.26), // above the nest's rim
    thick: uniform(0.09), // the ring's core
    wind: uniform(2), // turns about the core a turn about the axis (whole, so the streams close)
    rise: uniform(0.22), // metres of flight to climb from the nest to the ring
    flutter: uniform(0.012),
    spread3: uniform(0.25), // how much the flocks' rings differ in radius
    flocks: uniform(4),
    band: uniform(0.015), // how wide a flock's stream is
    strays: uniform(0.03), // the share that fly on their own
  };
  const cycle = () => U.rest.value + 2 * U.spread.value + U.flight.value;

  // the bird's own numbers
  const leaves = (r: F) => U.rest.mul(0.5).add(U.spread.mul(r));
  const away = (r: F) => U.flight.add(U.spread.mul(2).mul(r.oneMinus()));

  /** a point of the flight from T to S, at q (0..1 of it) */
  const ring = (q: F, T: V3, S: V3, turns: F, r4: V4) => {
    const thT = atan(T.y, T.x),
      thS = atan(S.y, S.x);
    const dth = fract(thS.sub(thT).div(TAU)).add(turns).mul(TAU);
    const qa = clamp(U.rise.div(U.ringR.mul(dth).add(U.rise.mul(2))), 0.02, 0.45);
    const e = smoothstep(0, qa, q).mul(smoothstep(1, float(1).sub(qa), q));
    // the bird's flock: flocks wind round the ring's core as streams fixed in space (their phase about the core
    // goes with the angle about the axis, not with how far the bird has come), so birds flow along them
    const flock = floor(r4.x.mul(U.flocks));
    const fr = fract(flock.mul(0.618034)); // flocks spaced round the core
    // a stray flies a ring of its own, at any phase about the core
    const stray = fract(r4.y.mul(7.31)).lessThan(U.strays);
    const R = U.ringR.mul(float(1).add(U.spread3.mul(select(stray, r4.y, fract(flock.mul(0.4142))).sub(0.5))));
    // across a stream birds crowd its middle: (2u - 1)^3
    const across = (u: F) => u.mul(2).sub(1).pow(3);
    const rho = select(stray, U.thick.mul(r4.z.mul(1.2).add(0.2)), U.thick.mul(fract(flock.mul(0.3183)).mul(0.6).add(0.4)).add(across(r4.z).mul(U.band)));
    const th0 = thT.add(dth.mul(q));
    const phi = select(stray, r4.w.mul(TAU), fr.mul(TAU).add(across(r4.w).mul(U.band).div(U.thick.max(0.01)))).add(th0.mul(U.wind));
    const r = mix(mix(length(T.xy), length(S.xy), q), R.add(rho.mul(cos(phi))), e);
    const z = mix(mix(T.z, S.z, q), U.ringH.add(0.048).add(rho.mul(sin(phi))), e);
    const th = th0;
    const p = vec3(r.mul(cos(th)), r.mul(sin(th)), z);
    // a still field of waves the birds pass through
    const w = vec3(sin(p.y.mul(23).add(p.z.mul(17)).add(r4.x.mul(6))), sin(p.z.mul(19).add(p.x.mul(29)).add(r4.y.mul(6))), sin(p.x.mul(21).add(p.y.mul(13)).add(r4.z.mul(6))));
    return p.add(w.mul(U.flutter.mul(e)));
  };

  // area under a speed that rises as sin^2 over `r`, holds, and falls: 0..1 over x 0..1
  const ease = (x: F, r: F) => {
    const up = (y: F) => y.mul(0.5).sub(sin(y.mul(Math.PI).div(r)).mul(r.div(TAU)));
    const a = select(x.lessThan(r), up(x), select(x.lessThan(r.oneMinus()), r.mul(0.5).add(x.sub(r)), r.oneMinus().sub(up(x.oneMinus()))));
    return a.div(r.oneMinus());
  };

  const motion = (Pn: Points) => {
    const pt = (i: Node<"uint">) => Pn.element(i);
    const ends = (a: Node<"uint">, n: Node<"uint">) => {
      const T = pt(a.add(n).sub(uint(1))).xyz.toVar();
      const S = pt(a).xyz.toVar();
      const dT = T.sub(pt(a.add(n).sub(uint(2))).xyz).normalize().toVar();
      const dS = pt(a.add(uint(1))).xyz.sub(S).normalize().toVar();
      return { T, S, dT, dS };
    };

    // measure every flight; pick the turns that make it about as long as the time it has asks for
    const measure = Fn(() => {
      const i = instanceIndex;
      const A = SA.element(i).toVar();
      const r4 = SR.element(i).toVar();
      const { T, S } = ends(uint(A.x), uint(A.y));
      const len = (turns: F) => {
        const sum = float(0).toVar();
        const last = vec3(T).toVar();
        Loop(64, ({ i: k }) => {
          const p = ring(float(k).add(1).div(64), T, S, turns, r4).toVar();
          sum.addAssign(length(p.sub(last)));
          last.assign(p);
        });
        return sum;
      };
      const l0 = len(float(0)).toVar();
      const per = max(len(float(1)).sub(l0), 0.05).toVar();
      const want = U.speed.mul(U.ramp.oneMinus()).mul(away(A.w)).sub(A.z);
      const turns = max(round(want.sub(l0).div(per)), 0).toVar();
      FL.element(i).assign(vec2(len(turns), turns));
    })().compute(N) as unknown as ComputeNode;

    // per strand, once a vertex: where its window of the loop is now
    const memo = new WeakMap<object, ReturnType<typeof perStrand>>();
    const perStrand = (s: Node<"uint">) => {
      const A = SA.element(s).toVar();
      const a0 = uint(A.x).toVar(),
        n = uint(A.y).toVar();
      const ell = A.z;
      const fl = FL.element(s).toVar();
      const Lf = fl.x;
      const loop = ell.add(Lf).toVar();
      const x = clamp(U.time.sub(leaves(A.w)).div(away(A.w)), 0, 1);
      const a = select(x.greaterThanEqual(1), float(0), loop.mul(ease(x, U.ramp))).toVar();
      return { A, a0, n, ell, fl, Lf, loop, a, r4: SR.element(s).toVar(), ...ends(a0, n) };
    };
    const get = (s: Node<"uint">) => {
      let v = memo.get(s);
      if (!v) memo.set(s, (v = perStrand(s)));
      return v;
    };

    /** the loop at sigma metres from the strand's start */
    const loopAt = (v: ReturnType<typeof perStrand>, sigma: F) => {
      const sg = mod(sigma, v.loop).toVar();
      // on the strand: between its points
      const f = clamp(sg.div(v.ell).mul(float(v.n).sub(1)), 0, float(v.n).sub(1)).toVar();
      const i0 = uint(floor(f)).toVar();
      const i1 = select(i0.add(uint(1)).lessThan(v.n), i0.add(uint(1)), i0);
      const onStrand = mix(pt(v.a0.add(i0)).xyz, pt(v.a0.add(i1)).xyz, f.sub(floor(f)));
      // in flight
      const s = sg.sub(v.ell).max(0).toVar();
      const o = ring(s.div(v.Lf), v.T, v.S, v.fl.y, v.r4).toVar();
      const b = 0.05;
      o.assign(mix(v.T.add(v.dT.mul(s)), o, smoothstep(0, b, s)));
      const back = v.Lf.sub(s);
      o.assign(mix(v.S.sub(v.dS.mul(back)), o, smoothstep(0, b, back)));
      const flying = sg.greaterThan(v.ell);
      const air = select(flying, smoothstep(0, 0.06, min(s, back)), float(0));
      return { p: select(flying, o, onStrand), air };
    };

    const at = (j: Node<"uint">, s: Node<"uint">) => {
      const v = get(s);
      const k = float(j.sub(v.a0));
      const sigma = v.a.add(v.ell.mul(k).div(float(v.n).sub(1)));
      const { p, air } = loopAt(v, sigma);
      return { p: vec4(p, 1), air };
    };

    // the core goes where the strands about it have gone: each vertex follows its nearest point
    const vGone = varyingProperty("float", "vCoreGone");
    const coreVertex = () => {
      const s = uint(attributeFloat("coreStrand"));
      const k = attributeFloat("coreAt");
      const v = perStrand(s);
      const sk = v.ell.mul(k).div(float(v.n).sub(1));
      vGone.assign(select(v.a.greaterThan(sk).and(v.a.add(v.ell).lessThan(v.loop.add(sk))), float(1), float(0)));
    };
    const coreGone = () => vGone.greaterThan(mx_noise_float(positionWorld.mul(260)).mul(0.4).add(0.5));
    const m: Motion = { at, coreVertex, coreGone, coreAttributes: coreAttributes(data.core.pos) };
    built.measure = measure;
    return m;
  };
  const built: { measure?: ComputeNode } = {};

  /** the core's own attributes: the strand and point nearest each of its vertices */
  const coreAttributes = (corePos: Float32Array) => {
    const h = 0.006;
    const cell = (x: number) => Math.floor(x / h);
    const grid = new Map<string, number[]>();
    const n = P.length / 4;
    for (let j = 0; j < n; j++) {
      const k = `${cell(P[j * 4])},${cell(P[j * 4 + 1])},${cell(P[j * 4 + 2])}`;
      let l = grid.get(k);
      if (!l) grid.set(k, (l = []));
      l.push(j);
    }
    const nv = corePos.length / 3;
    const cs = new Float32Array(nv),
      ck = new Float32Array(nv);
    for (let v = 0; v < nv; v++) {
      const x = corePos[v * 3],
        y = corePos[v * 3 + 1],
        z = corePos[v * 3 + 2];
      let best = -1,
        bd = Infinity;
      for (let reach = 1; best < 0 && reach < 4; reach++)
        for (let dx = -reach; dx <= reach; dx++)
          for (let dy = -reach; dy <= reach; dy++)
            for (let dz = -reach; dz <= reach; dz++) {
              const l = grid.get(`${cell(x) + dx},${cell(y) + dy},${cell(z) + dz}`);
              if (l)
                for (const j of l) {
                  const d = (P[j * 4] - x) ** 2 + (P[j * 4 + 1] - y) ** 2 + (P[j * 4 + 2] - z) ** 2;
                  if (d < bd) (bd = d), (best = j);
                }
            }
      const s = data.info[Math.max(best, 0)] & 0xfffff;
      cs[v] = s;
      ck[v] = Math.max(best, 0) - start[s];
    }
    return { coreStrand: new BufferAttribute(cs, 1), coreAt: new BufferAttribute(ck, 1) };
  };

  /** how many are away at a time (CPU, for the camera) */
  const airborne = (t: number) => {
    let k = 0;
    const rest = U.rest.value,
      sp = U.spread.value,
      fl = U.flight.value;
    for (let i = 0; i < N; i += 7) {
      const r = rank(i);
      const d = rest / 2 + sp * r;
      if (t > d && t < d + fl + 2 * sp * (1 - r)) k++;
    }
    return k / Math.ceil(N / 7);
  };

  const measure = (renderer: WebGPURenderer) => {
    if (built.measure) renderer.compute(built.measure);
  };
  return { U, motion, measure, cycle, airborne, count: N };
}

const attributeFloat = (name: string) => attribute<"float">(name, "float");
