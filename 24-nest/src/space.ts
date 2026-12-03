// The nest's own space, as in blender/nestgeo.py: the bowl SDF the strands walk on, and the Mobius turn that
// everts it (lift to S^3 about C, rotate the (z, w) plane by `turn`, project back). Z is up, as in Blender.
import { Fn, If, atan, clamp, cos, dot, float, length, max, sin, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Vector4 } from "three/webgpu";

type V3 = Node<"vec3">;
type F = Node<"float">;

export const R = 0.13,
  HB = 0.072,
  ZC = 0.0,
  ZT = 0.048,
  RI = 0.09,
  DI = 0.074,
  ZI = 0.058;
export const C = [0, 0, 0.02] as const,
  S = 0.085;
// nestgeo._WAVES (rng seed 3): direction, phase, amplitude
const WAVES: [number[], number, number][] = [
  [[18.368272092466643, -23.000985281827635, 3.7628896205320097], 3.657724072592423, 0.006],
  [[-6.7897393816566876, -3.2339574463464884, -30.299791937208763], 1.0036396006647648, 0.004],
  [[-26.821605364523194, 103.01298501599136, 6.999385010065574], 3.246678567410028, 0.002],
  [[-15.470807998324272, -36.742549035992255, -58.033280316281676], 6.008227162135207, 0.0012],
];

const smax = (a: F, b: F, k: number) => {
  const h = clamp(float(0.5).sub(b.sub(a).mul(0.5 / k)), 0, 1);
  return a.add(b.sub(a).mul(h.oneMinus())).add(h.mul(h.oneMinus()).mul(k));
};
const ellip = (p: V3, c: number[], ax: number[]) => {
  const q = p.sub(vec3(...c)).div(vec3(...ax));
  const k0 = length(q);
  const k1 = length(q.div(vec3(...ax)));
  return k0.mul(k0.sub(1)).div(max(k1, 1e-9));
};

/** signed distance to the nest's solid (negative inside the wall) */
export const nestSdf = Fn(([p]: [V3]) => {
  const o0 = ellip(p, [0, 0, ZC], [R, R * 0.96, HB]);
  const rim = p.z.sub(ZT).sub(sin(atan(p.y, p.x).mul(3).add(1)).mul(0.004));
  const o = smax(o0, rim, 0.035);
  const cup = ellip(p, [0.004, -0.003, ZI], [RI, RI * 0.97, DI]);
  let f = smax(o, cup.negate(), 0.028);
  for (const [k, ph, a] of WAVES) f = f.add(sin(dot(p, vec3(...k)).add(ph)).mul(a));
  return f;
}).setLayout({ name: "nestSdf", type: "float", inputs: [{ name: "p", type: "vec3" }] });

/** the same on the CPU */
export function nestSdfCPU(x: number, y: number, z: number): number {
  const ell = (c: number[], ax: number[]) => {
    const q = [(x - c[0]) / ax[0], (y - c[1]) / ax[1], (z - c[2]) / ax[2]];
    const k0 = Math.hypot(q[0], q[1], q[2]);
    const k1 = Math.hypot(q[0] / ax[0], q[1] / ax[1], q[2] / ax[2]);
    return (k0 * (k0 - 1)) / Math.max(k1, 1e-9);
  };
  const sm = (a: number, b: number, k: number) => {
    const h = Math.min(Math.max(0.5 - ((b - a) * 0.5) / k, 0), 1);
    return a + (b - a) * (1 - h) + h * (1 - h) * k;
  };
  const o = sm(ell([0, 0, ZC], [R, R * 0.96, HB]), z - ZT - Math.sin(Math.atan2(y, x) * 3 + 1) * 0.004, 0.035);
  let f = sm(o, -ell([0.004, -0.003, ZI], [RI, RI * 0.97, DI]), 0.028);
  for (const [k, ph, a] of WAVES) f += Math.sin(x * k[0] + y * k[1] + z * k[2] + ph) * a;
  return f;
}

// ---- what can be done to the nest's space. Each takes a phase of 0..360 degrees and is the identity at both ends.
// One shader function `warp(p, kind, A, B)` holds them all, and each one's inverse is the same kind with other
// numbers in A and B, so the same function moves the strands (forward) and carves the hazel (inverse).
//   evert      rotate S^3 in the (z, w) plane: the cup's air goes out to infinity and back. The point sent to
//              infinity comes down the axis through the open cup (0..180, nothing tears) and goes back up through
//              the floor (180..360, which must tear: any closed path of that point crosses the bowl somewhere).
//   clifford   rotate (x, y) and (z, w) together, an isoclinic turn of S^3: it everts while it twists, the strands
//              sliding along Hopf circles; at 180 it is the antipodal map, u -> -u/|u|^2.
//   loxodrome  a Mobius spiral about two fixed points on the axis (one in the cup's air, one in the floor): out by k
//              and round by the phase, and back.
//   hyperbolic the nest drifts in a Poincare ball (20 cm about the centre) out towards its horizon on a circle, and
//              back, shrinking and bending as it goes (Mobius addition).
//   twist      wrung like a towel: a turn about the x axis that grows along it; not conformal, for contrast.
export const KINDS = ["none", "evert", "clifford", "loxodrome", "hyperbolic", "twist"] as const;
export type Kind = (typeof KINDS)[number];
const LOX_A = 0.06, // fixed points at C +- LOX_A z
  HYP_R = 0.12;

export const warpU = {
  kind: uniform(0, "int"),
  A: uniform(new Vector4()),
  B: uniform(new Vector4()),
  Ai: uniform(new Vector4()), // the inverse's numbers
  Bi: uniform(new Vector4()),
  still: uniform(1), // 1 when the nest is as built (the hazel is then also cleared over the cup)
};

// numbers of a kind at a phase (radians), forward or inverse
function params(kind: Kind, ph: number, inverse: boolean): [number[], number[]] {
  const g = inverse ? -1 : 1;
  switch (kind) {
    case "evert":
    case "clifford":
      return [[Math.cos(ph), g * Math.sin(ph), 0, 0], [0, 0, 0, 0]];
    case "loxodrome": {
      const k = Math.exp(1.3 * Math.sin(ph / 2));
      return [[inverse ? 1 / k : k, Math.cos(ph), g * Math.sin(ph), 0], [0, 0, 0, 0]];
    }
    case "hyperbolic": {
      const r = 0.9 * Math.sin(ph / 2);
      return [[g * r * Math.cos(ph), g * r * Math.sin(ph), g * r * 0.35 * Math.sin(ph * 2), 0], [0, 0, 0, 0]];
    }
    case "twist":
      return [[g * 14 * Math.sin(ph), 0, 0, 0], [0, 0, 0, 0]];
  }
  return [[1, 0, 0, 0], [0, 0, 0, 0]];
}
export function setWarp(kind: Kind, phaseDeg: number) {
  const ph = (phaseDeg * Math.PI) / 180;
  warpU.kind.value = KINDS.indexOf(kind);
  const [a, b] = params(kind, ph, false);
  const [ai, bi] = params(kind, ph, true);
  warpU.A.value.fromArray(a);
  warpU.B.value.fromArray(b);
  warpU.Ai.value.fromArray(ai);
  warpU.Bi.value.fromArray(bi);
  const m = ((phaseDeg % 360) + 360) % 360;
  warpU.still.value = kind === "none" || Math.min(m, 360 - m) < 0.5 ? 1 : 0;
}

// xyz: the mapped point, w: how much lengths grow there (lambda)
const warpFn = Fn(([p, kind, A, B]: [V3, Node<"int">, Node<"vec4">, Node<"vec4">]) => {
  const out = vec4(p, 1).toVar();
  If(kind.equal(1).or(kind.equal(2)), () => {
    // S^3: lift, rotate, drop
    const u = p.sub(vec3(...C)).div(S);
    const q = dot(u, u);
    const X = vec4(u.mul(2), q.sub(1)).div(q.add(1)).toVar();
    If(kind.equal(2), () => {
      const x = A.x.mul(X.x).sub(A.y.mul(X.y));
      const y = A.y.mul(X.x).add(A.x.mul(X.y));
      X.x.assign(x);
      X.y.assign(y);
    });
    const z = A.x.mul(X.z).sub(A.y.mul(X.w));
    const w = A.y.mul(X.z).add(A.x.mul(X.w));
    const v = vec3(X.x, X.y, z).div(max(float(1).sub(w), 1e-9));
    out.assign(vec4(v.mul(S).add(vec3(...C)), dot(v, v).add(1).div(q.add(1))));
  })
    .ElseIf(kind.equal(3), () => {
      // inversion in the sphere about the lower fixed point through the upper one, a similarity about the upper
      // one, inversion back
      const lo = vec3(C[0], C[1], C[2] - LOX_A),
        hi = vec3(C[0], C[1], C[2] + LOX_A);
      const r2 = 4 * LOX_A * LOX_A;
      const d0 = p.sub(lo);
      const l0 = float(r2).div(max(dot(d0, d0), 1e-12));
      const y = lo.add(d0.mul(l0)).sub(hi);
      const yr = vec3(A.y.mul(y.x).sub(A.z.mul(y.y)), A.z.mul(y.x).add(A.y.mul(y.y)), y.z).mul(A.x).add(hi);
      const d1 = yr.sub(lo);
      const l1 = float(r2).div(max(dot(d1, d1), 1e-12));
      out.assign(vec4(lo.add(d1.mul(l1)), l0.mul(A.x).mul(l1)));
    })
    .ElseIf(kind.equal(4), () => {
      // a (+) x in the ball of radius HYP_R about the centre
      const x = p.sub(vec3(...C)).div(HYP_R);
      const a = A.xyz;
      const ax = dot(a, x),
        aa = dot(a, a),
        xx = dot(x, x);
      const den = max(ax.mul(2).add(1).add(aa.mul(xx)), 1e-9);
      const y = a.mul(ax.mul(2).add(1).add(xx)).add(x.mul(float(1).sub(aa))).div(den);
      out.assign(vec4(y.mul(HYP_R).add(vec3(...C)), float(1).sub(aa).div(den)));
    })
    .ElseIf(kind.equal(5), () => {
      // wrung like a towel: a turn about the x axis that grows along it
      const t = p.x.mul(A.x);
      const c = cos(t),
        s = sin(t);
      const y = p.y,
        z = p.z.sub(C[2]);
      out.assign(vec4(p.x, c.mul(y).sub(s.mul(z)), s.mul(y).add(c.mul(z)).add(C[2]), 1));
    });
  return out;
}).setLayout({
  name: "warp",
  type: "vec4",
  inputs: [
    { name: "p", type: "vec3" },
    { name: "kind", type: "int" },
    { name: "A", type: "vec4" },
    { name: "B", type: "vec4" },
  ],
});
/** the nest's space as the chosen transformation has it now */
export const evert = (p: V3) => warpFn(p, warpU.kind, warpU.A, warpU.B);
/** where a point of the transformed space came from */
export const unevert = (p: V3) => warpFn(p, warpU.kind, warpU.Ai, warpU.Bi);

// the same on the CPU, for fitting the camera to the transformed nest
export function warpCPU(p: number[], kind: Kind, phaseDeg: number): number[] {
  const [A] = params(kind, (phaseDeg * Math.PI) / 180, false);
  if (kind === "evert" || kind === "clifford") {
    const u = [(p[0] - C[0]) / S, (p[1] - C[1]) / S, (p[2] - C[2]) / S];
    const q = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    const X = [(2 * u[0]) / (q + 1), (2 * u[1]) / (q + 1), (2 * u[2]) / (q + 1), (q - 1) / (q + 1)];
    if (kind === "clifford") {
      const x = A[0] * X[0] - A[1] * X[1],
        y = A[1] * X[0] + A[0] * X[1];
      X[0] = x;
      X[1] = y;
    }
    const z = A[0] * X[2] - A[1] * X[3],
      w = A[1] * X[2] + A[0] * X[3];
    const d = Math.max(1 - w, 1e-9);
    return [C[0] + (S * X[0]) / d, C[1] + (S * X[1]) / d, C[2] + (S * z) / d];
  }
  if (kind === "loxodrome") {
    const lo = [C[0], C[1], C[2] - LOX_A],
      hi = [C[0], C[1], C[2] + LOX_A];
    const r2 = 4 * LOX_A * LOX_A;
    const inv = (v: number[]) => {
      const d = [v[0] - lo[0], v[1] - lo[1], v[2] - lo[2]];
      const l = r2 / Math.max(d[0] * d[0] + d[1] * d[1] + d[2] * d[2], 1e-12);
      return [lo[0] + d[0] * l, lo[1] + d[1] * l, lo[2] + d[2] * l];
    };
    const y = inv(p).map((v, i) => v - hi[i]);
    const yr = [(A[1] * y[0] - A[2] * y[1]) * A[0] + hi[0], (A[2] * y[0] + A[1] * y[1]) * A[0] + hi[1], y[2] * A[0] + hi[2]];
    return inv(yr);
  }
  if (kind === "hyperbolic") {
    const x = [(p[0] - C[0]) / HYP_R, (p[1] - C[1]) / HYP_R, (p[2] - C[2]) / HYP_R];
    const a = A.slice(0, 3);
    const ax = a[0] * x[0] + a[1] * x[1] + a[2] * x[2],
      aa = a[0] * a[0] + a[1] * a[1] + a[2] * a[2],
      xx = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
    const den = Math.max(1 + 2 * ax + aa * xx, 1e-9);
    return [0, 1, 2].map((i) => ((a[i] * (1 + 2 * ax + xx) + x[i] * (1 - aa)) / den) * HYP_R + C[i]);
  }
  if (kind === "twist") {
    const t = p[0] * A[0];
    const y = p[1],
      z = p[2] - C[2];
    return [p[0], Math.cos(t) * y - Math.sin(t) * z, Math.sin(t) * y + Math.cos(t) * z + C[2]];
  }
  return p;
}

/** ambient occlusion by the nest's own solid at a point of its space with normal n: deeper in the wall is darker,
 * and a few steps along the normal find the cup's walls (Quilez's SDF occlusion) */
export const nestOcclusion = Fn(([p, n]: [V3, V3]) => {
  const d0 = nestSdf(p);
  const inWall = clamp(float(1).add(d0.div(0.016)), 0.3, 1);
  const occ = float(0).toVar();
  for (let i = 1; i <= 5; i++) {
    const h = 0.004 + 0.012 * i;
    occ.addAssign(max(float(h).sub(nestSdf(p.add(n.mul(h)))), 0).mul(Math.pow(0.8, i)));
  }
  return inWall.mul(clamp(float(1).sub(occ.mul(6)), 0.15, 1));
}).setLayout({
  name: "nestOcclusion",
  type: "float",
  inputs: [
    { name: "p", type: "vec3" },
    { name: "n", type: "vec3" },
  ],
});
