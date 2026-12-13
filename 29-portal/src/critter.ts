// A small fox of clay, made here: round cones (a body, a neck, a head with a snout and two big ears, four legs of two
// parts, a bushy tail) melted together as a distance field, turned into a mesh once by surface nets, each vertex
// bound to the two parts nearest it. It trots: the parts' turns through one cycle of the gait are worked out here
// (feet planted for a share of the cycle and going back under it exactly as fast as it goes forward, legs by two-bone
// IK) and kept in a small table the vertex shader reads, so any number of them walk at any phase for nothing.
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RepeatWrapping, RGBAFormat } from "three/webgpu";

type V = [number, number, number];
type Q = [number, number, number, number];
export type Prim = { bone: number; a: V; b: V; ra: number; rb: number; k: number };

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V): V => mul(a, 1 / (len(a) || 1));
const qmul = (a: Q, b: Q): Q => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qrot = (q: Q, v: V): V => {
  const u: V = [q[0], q[1], q[2]];
  const t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q[3])), cross(u, t));
};
const qaxis = (axis: V, ang: number): Q => {
  const s = Math.sin(ang / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(ang / 2)];
};
// the shortest turn that takes one direction onto another
const qfrom = (a: V, b: V): Q => {
  const u = norm(a),
    v = norm(b);
  const c = cross(u, v),
    w = 1 + dot(u, v);
  if (w < 1e-6) return [1, 0, 0, 0];
  const n = Math.hypot(c[0], c[1], c[2], w);
  return [c[0] / n, c[1] / n, c[2] / n, w / n];
};

// ---- the fox as it stands (metres; +z forward, +y up, the floor at 0)
const HIP: V = [0, 0.25, -0.13],
  CHEST: V = [0, 0.262, 0.115],
  NECK0: V = [0, 0.285, 0.125],
  NECK1: V = [0, 0.385, 0.212];
const EAR = (s: number): [V, V] => [
  [s * 0.036, 0.44, 0.212],
  [s * 0.066, 0.565, 0.18],
];
const LEG = {
  f: { top: [0.052, 0.228, 0.105] as V, mid: [0.052, 0.128, 0.082] as V, paw: [0.052, 0.024, 0.105] as V },
  h: { top: [0.058, 0.228, -0.135] as V, mid: [0.058, 0.124, -0.178] as V, paw: [0.058, 0.024, -0.135] as V },
};
const TAIL: V[] = [
  [0, 0.272, -0.185],
  [0, 0.305, -0.295],
  [0, 0.365, -0.39],
  [0, 0.455, -0.44],
];
const side = (p: V, s: number): V => [p[0] * s, p[1], p[2]];

export const BONES = 14; // body, neck, head, four legs of two, three of tail
const B = { body: 0, neck: 1, head: 2, leg: (i: number, part: number) => 3 + i * 2 + part, tail: (i: number) => 11 + i };
// legs: 0 front left, 1 front right, 2 hind left, 3 hind right (left is +x)
const LEGS = [
  { ...LEG.f, s: 1, at: 0.0 },
  { ...LEG.f, s: -1, at: 0.5 },
  { ...LEG.h, s: 1, at: 0.56 },
  { ...LEG.h, s: -1, at: 0.06 },
].map((l) => ({ top: side(l.top, l.s), mid: side(l.mid, l.s), paw: side(l.paw, l.s), at: l.at }));

export const PRIMS: Prim[] = [
  { bone: B.body, a: HIP, b: CHEST, ra: 0.07, rb: 0.08, k: 0.03 },
  { bone: B.neck, a: NECK0, b: NECK1, ra: 0.056, rb: 0.044, k: 0.03 },
  { bone: B.head, a: [0, 0.405, 0.222], b: [0, 0.396, 0.262], ra: 0.062, rb: 0.056, k: 0.02 },
  { bone: B.head, a: [0, 0.388, 0.275], b: [0, 0.372, 0.345], ra: 0.04, rb: 0.019, k: 0.018 },
  { bone: B.head, a: EAR(1)[0], b: EAR(1)[1], ra: 0.03, rb: 0.007, k: 0.012 },
  { bone: B.head, a: EAR(-1)[0], b: EAR(-1)[1], ra: 0.03, rb: 0.007, k: 0.012 },
  ...LEGS.flatMap((l, i) => [
    { bone: B.leg(i, 0), a: l.top, b: l.mid, ra: 0.038, rb: 0.027, k: 0.028 },
    { bone: B.leg(i, 1), a: l.mid, b: l.paw, ra: 0.027, rb: 0.021, k: 0.014 },
    { bone: B.leg(i, 1), a: l.paw, b: add(l.paw, [0, -0.003, 0.03]), ra: 0.023, rb: 0.02, k: 0.012 },
  ]),
  ...[0, 1, 2].map((i) => ({ bone: B.tail(i), a: TAIL[i], b: TAIL[i + 1], ra: [0.03, 0.047, 0.043][i], rb: [0.047, 0.043, 0.012][i], k: 0.022 })),
];

/** how far p is from a round cone (its radius going evenly from ra to rb) */
export const coneD = (p: V, a: V, b: V, ra: number, rb: number) => {
  const pa = sub(p, a),
    ba = sub(b, a);
  const h = Math.min(1, Math.max(0, dot(pa, ba) / Math.max(dot(ba, ba), 1e-9)));
  return len(sub(pa, mul(ba, h))) - (ra + (rb - ra) * h);
};
export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const fieldAt = (p: V, prims: Prim[]) => fieldXYZ(p[0], p[1], p[2], prims);
// (the same without making arrays: this is called for every node of the mesh's grid)
const fieldXYZ = (x: number, y: number, z: number, prims: Prim[]) => {
  let d = 9;
  for (const q of prims) {
    const ax = q.a[0],
      ay = q.a[1],
      az = q.a[2];
    const bx = q.b[0] - ax,
      by = q.b[1] - ay,
      bz = q.b[2] - az;
    const px = x - ax,
      py = y - ay,
      pz = z - az;
    const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / Math.max(bx * bx + by * by + bz * bz, 1e-9)));
    const dd = Math.hypot(px - bx * h, py - by * h, pz - bz * h) - (q.ra + (q.rb - q.ra) * h);
    d = smin(d, dd, q.k);
  }
  return d;
};

// ---- the trot. Each part's turn as p -> q p + t, for a phase 0..1 of the cycle; `stride` is how far it goes in one
export const GAIT = { duty: 0.56, lift: 0.038 };
type Xf = { q: Q; rest: V; now: V }; // p -> q (p - rest) + now
const apply = (x: Xf, p: V): V => add(qrot(x.q, sub(p, x.rest)), x.now);
const under = (parent: Xf, rest: V, q: Q): Xf => ({ q: qmul(parent.q, q), rest, now: apply(parent, rest) });
export function poseAt(phase: number, stride: number): Xf[] {
  const TAU = Math.PI * 2;
  const out: Xf[] = new Array(BONES);
  // the body: up and down twice a cycle, a little pitch and roll with it
  const bob = 0.007 * Math.cos(2 * TAU * phase + 0.6);
  const bq = qmul(qaxis([1, 0, 0], 0.025 * Math.sin(2 * TAU * phase)), qaxis([0, 0, 1], 0.035 * Math.sin(TAU * phase)));
  const body: Xf = { q: bq, rest: HIP, now: add(HIP, [0, bob - 0.018, 0]) };
  out[B.body] = body;
  const neck = under(body, NECK0, qaxis([1, 0, 0], 0.07 * Math.sin(2 * TAU * phase + 1.2)));
  out[B.neck] = neck;
  out[B.head] = under(neck, NECK1, qmul(qaxis([1, 0, 0], -0.08 * Math.sin(2 * TAU * phase + 1.0)), qaxis([0, 1, 0], 0.05 * Math.sin(TAU * phase + 0.4))));
  // the tail: a wave going down it
  let parent = body;
  for (let i = 0; i < 3; i++) {
    const q = qmul(qaxis([0, 1, 0], (0.16 + 0.1 * i) * Math.sin(TAU * phase - 0.9 * i)), qaxis([1, 0, 0], 0.06 * Math.sin(2 * TAU * phase - 0.7 * i)));
    parent = under(parent, TAIL[i], q);
    out[B.tail(i)] = parent;
  }
  // the legs: the paw stands where the floor is for `duty` of the cycle, going back as fast as the fox goes on, then
  // swings forward lifted; the leg reaches it by IK, the joint bent backward
  LEGS.forEach((l, i) => {
    const u = (((phase + l.at) % 1) + 1) % 1;
    const reach = stride * GAIT.duty;
    let dz: number,
      dy = 0;
    if (u < GAIT.duty) dz = reach * (0.5 - u / GAIT.duty);
    else {
      const w = (u - GAIT.duty) / (1 - GAIT.duty);
      const e = w * w * (3 - 2 * w);
      dz = reach * (e - 0.5);
      dy = GAIT.lift * Math.sin(Math.PI * w) ** 1.3;
    }
    const top = apply(body, l.top);
    const paw = add(l.paw, [0, dy, dz]);
    const l1 = len(sub(l.mid, l.top)),
      l2 = len(sub(l.paw, l.mid));
    const to = sub(paw, top);
    const d = Math.min(Math.max(len(to), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const dir = norm(to);
    let pole: V = [0, 0, -1];
    pole = norm(sub(pole, mul(dir, dot(pole, dir))));
    const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const mid = add(add(top, mul(dir, x)), mul(pole, Math.sqrt(Math.max(l1 * l1 - x * x, 0))));
    const end = add(top, mul(dir, d));
    out[B.leg(i, 0)] = { q: qfrom(sub(l.mid, l.top), sub(mid, top)), rest: l.top, now: top };
    out[B.leg(i, 1)] = { q: qfrom(sub(l.paw, l.mid), sub(end, mid)), rest: l.mid, now: mid };
  });
  return out;
}
/** the fox's round cones as posed, in its own frame (for the shadows' distance volume) */
export const primsAt = (phase: number, stride: number) => {
  const x = poseAt(phase, stride);
  return PRIMS.map((p) => ({ a: apply(x[p.bone], p.a), b: apply(x[p.bone], p.b), ra: p.ra, rb: p.rb, k: p.k }));
};

/** the table the vertex shader reads: a row a phase, two texels a part (the turn as a quaternion; the shift) */
export function gaitTexture(stride: number, phases = 64) {
  const data = new Uint16Array(phases * BONES * 2 * 4); // half floats: every card can filter those
  for (let r = 0; r < phases; r++) {
    const xs = poseAt(r / phases, stride);
    xs.forEach((x, b) => {
      const q: Q = x.q[3] < 0 ? [-x.q[0], -x.q[1], -x.q[2], -x.q[3]] : x.q;
      const t = sub(x.now, qrot(q, x.rest));
      data.set(q.map(DataUtils.toHalfFloat), (r * BONES * 2 + b * 2) * 4);
      data.set([t[0], t[1], t[2], 0].map(DataUtils.toHalfFloat), (r * BONES * 2 + b * 2 + 1) * 4);
    });
  }
  const tex = new DataTexture(data, BONES * 2, phases, RGBAFormat, HalfFloatType);
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = RepeatWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** the mesh: surface nets over the standing fox's field at `cell` metres; `skin`: the two parts a vertex follows
 *  (their numbers, and how much of the first) */
export function critterGeometry(cell = 0.006) {
  const lo: V = [-0.13, -0.012, -0.5],
    hi: V = [0.13, 0.6, 0.39];
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1,
    ny = Math.ceil((hi[1] - lo[1]) / cell) + 1,
    nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const f = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        f[i + nx * (j + ny * k)] = fieldXYZ(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell, PRIMS);
      }
  const at = (i: number, j: number, k: number) => f[i + nx * (j + ny * k)];
  const cx = nx - 1,
    cy = ny - 1;
  const vert = new Int32Array(cx * cy * (nz - 1)).fill(-1);
  const pos: number[] = [];
  const C = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const E = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        let neg = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = at(i + C[c][0], j + C[c][1], k + C[c][2]);
          if (v[c] < 0) neg++;
        }
        if (neg === 0 || neg === 8) continue;
        let sx = 0,
          sy = 0,
          sz = 0,
          n = 0;
        for (const [a, b] of E) {
          if (v[a] < 0 === v[b] < 0) continue;
          const t = v[a] / (v[a] - v[b]);
          sx += C[a][0] + (C[b][0] - C[a][0]) * t;
          sy += C[a][1] + (C[b][1] - C[a][1]) * t;
          sz += C[a][2] + (C[b][2] - C[a][2]) * t;
          n++;
        }
        vert[i + cx * (j + cy * k)] = pos.length / 3;
        pos.push(lo[0] + (i + sx / n) * cell, lo[1] + (j + sy / n) * cell, lo[2] + (k + sz / n) * cell);
      }
  const grad = (p: V): V => {
    const e = 0.002;
    return norm([fieldAt([p[0] + e, p[1], p[2]], PRIMS) - fieldAt([p[0] - e, p[1], p[2]], PRIMS), fieldAt([p[0], p[1] + e, p[2]], PRIMS) - fieldAt([p[0], p[1] - e, p[2]], PRIMS), fieldAt([p[0], p[1], p[2] + e], PRIMS) - fieldAt([p[0], p[1], p[2] - e], PRIMS)]);
  };
  const nv = pos.length / 3;
  const nrm = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) nrm.set(grad([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]), 3 * i);
  // a quad round every grid edge the surface crosses, between the four cells that share it
  const idx: number[] = [];
  const cv = (i: number, j: number, k: number) => vert[i + cx * (j + cy * k)];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < cy; j++)
      for (let i = 1; i < cx; i++) {
        const s = at(i, j, k) < 0;
        if (s !== at(i + 1, j, k) < 0) quad(cv(i, j - 1, k - 1), cv(i, j, k - 1), cv(i, j, k), cv(i, j - 1, k), !s);
        if (s !== at(i, j + 1, k) < 0) quad(cv(i - 1, j, k - 1), cv(i - 1, j, k), cv(i, j, k), cv(i, j, k - 1), !s);
        if (s !== at(i, j, k + 1) < 0) quad(cv(i - 1, j - 1, k), cv(i, j - 1, k), cv(i, j, k), cv(i - 1, j, k), !s);
      }
  // (which way round: checked against the field's slope, in case the table above is the other way)
  {
    const P = (i: number): V => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    let out = 0;
    const n = Math.min(idx.length / 3, 300);
    for (let t = 0; t < n; t++) {
      const a = P(idx[3 * t]),
        b = P(idx[3 * t + 1]),
        c = P(idx[3 * t + 2]);
      if (dot(cross(sub(b, a), sub(c, a)), grad(a)) > 0) out++;
    }
    if (out < n / 2) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
  // skin: the two parts nearest, the nearer the more
  const skin = new Float32Array(nv * 4);
  const dB = new Float32Array(BONES);
  for (let i = 0; i < nv; i++) {
    const p: V = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    dB.fill(9);
    for (const q of PRIMS) dB[q.bone] = Math.min(dB[q.bone], coneD(p, q.a, q.b, q.ra, q.rb));
    let b0 = 0,
      b1 = 0;
    for (let b = 1; b < BONES; b++) if (dB[b] < dB[b0]) b0 = b;
    b1 = b0 === 0 ? 1 : 0;
    for (let b = 0; b < BONES; b++) if (b !== b0 && dB[b] < dB[b1]) b1 = b;
    const w1 = Math.exp(-(dB[b1] - dB[b0]) / 0.014);
    skin.set([b0, b1, 1 / (1 + w1), 0], 4 * i);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(nrm, 3));
  g.setAttribute("skin", new BufferAttribute(skin, 4));
  g.setIndex(nv > 65535 ? new BufferAttribute(new Uint32Array(idx), 1) : new BufferAttribute(new Uint16Array(idx), 1));
  return g;
}
