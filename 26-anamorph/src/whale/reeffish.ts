// Reef fish over the reef, in schools: tangs and parrotfish roaming along it, butterflyfish in pairs, Moorish idols,
// garibaldi, clouds of anthias and chromis hovering over the coral heads, clownfish in the anemones. Nothing is
// simulated: where a fish is, is a sum of turns that are whole numbers of turns of the loop (a school's round, the
// fish's own wander, its tail's beat), so it all comes round exactly over `period`, and it faces the way it is going.
import * as TSL from "three/tsl";
import { Color, DoubleSide, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicNodeMaterial, Sphere, Vector3 } from "three/webgpu";
import { Geo, rng } from "./reefgeo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, vec2, vec3, float, mix, smoothstep, sin, cos, abs, max, normalize, cross, clamp, length, select, cameraPosition, positionWorld, varyingProperty, dot, sign, mx_noise_float, pow } = T;

const TAU = Math.PI * 2;
// the fish are drawn this much bigger than they are: they are small at the mural's distance
const SIZE = 1.5;

// a fish a length of 1 along +x, the nose at +0.5, its back up, thin in z. aV: part (0 body, 1 tail, 2 dorsal,
// 3 anal, 4 pectoral), then the place on the fish as (along 0 nose .. 1 tail, how high on its side -1..1)
function fishGeo(NX: number, NA: number) {
  const g = new Geo();
  const prof = (x: number) => {
    // depth of the body along it: blunt nose, deepest ahead of the middle, thin at the tail's root
    const u = (x + 0.5) / 0.82; // 0 at the tail root (x=-0.32), 1 at the nose
    const t = Math.min(1, Math.max(0, (x + 0.32) / 0.82));
    void u;
    return Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.04)), 0.75) * (0.35 + 0.65 * Math.pow(t, 0.35));
  };
  const H = 0.15,
    W = 0.065;
  const rings: number[] = [];
  for (let i = 0; i <= NX; i++) {
    const x = -0.32 + (0.82 * i) / NX;
    const p = Math.max(prof(x), 0.08);
    rings.push(g.count);
    for (let a = 0; a < NA; a++) {
      const th = (a / NA) * TAU;
      const y = Math.sin(th) * H * p,
        z = Math.cos(th) * W * p;
      const n = new Vector3(0, Math.sin(th) / H, Math.cos(th) / W).normalize();
      if (i === NX) n.set(1, 0, 0);
      g.add(new Vector3(x, y, z), n, 0, (0.5 - x) / 1.0, Math.sin(th), 0);
    }
  }
  for (let i = 0; i < NX; i++) for (let a = 0; a < NA; a++) g.quad(rings[i] + a, rings[i + 1] + a, rings[i + 1] + ((a + 1) % NA), rings[i] + ((a + 1) % NA));
  const nose = g.add(new Vector3(0.505, 0, 0), new Vector3(1, 0, 0), 0, 0, 0, 0);
  for (let a = 0; a < NA; a++) g.tri(rings[NX] + a, rings[NX] + ((a + 1) % NA), nose);
  const tailRoot = g.add(new Vector3(-0.33, 0, 0), new Vector3(-1, 0, 0), 0, 0.83, 0, 0);
  for (let a = 0; a < NA; a++) g.tri(rings[0] + a, rings[0] + ((a + 1) % NA), tailRoot);
  // fins, flat in the fish's middle plane (both sides drawn)
  const fin = (pts: [number, number][], part: number, quads: number[][]) => {
    const ids = pts.map(([x, y]) => g.add(new Vector3(x, y, 0), new Vector3(0, 0, 1), part, (0.5 - x) / 1.0, y / H, 0));
    for (const q of quads) (q.length === 4 ? g.quad(ids[q[0]], ids[q[1]], ids[q[2]], ids[q[3]]) : g.tri(ids[q[0]], ids[q[1]], ids[q[2]]));
  };
  // tail: forked
  fin(
    [
      [-0.3, 0.03],
      [-0.3, -0.03],
      [-0.5, 0.17],
      [-0.42, 0.0],
      [-0.5, -0.17],
    ],
    1,
    [
      [0, 2, 3],
      [0, 3, 1],
      [1, 3, 4],
    ],
  );
  // dorsal: along the back
  const db: [number, number][] = [];
  for (let k = 0; k <= 4; k++) {
    const x = 0.2 - (0.48 * k) / 4;
    const y = H * Math.max(prof(x), 0.08) * 0.92;
    db.push([x, y], [x - 0.04, y + 0.07 * Math.sin((Math.PI * (k + 0.5)) / 5.2) + 0.02]);
  }
  fin(
    db,
    2,
    [0, 1, 2, 3].map((k) => [k * 2, k * 2 + 1, k * 2 + 3, k * 2 + 2]),
  );
  // anal: below toward the tail
  const ab: [number, number][] = [];
  for (let k = 0; k <= 2; k++) {
    const x = -0.02 - (0.26 * k) / 2;
    const y = -H * Math.max(prof(x), 0.08) * 0.92;
    ab.push([x, y], [x - 0.04, y - 0.06 * Math.sin((Math.PI * (k + 0.5)) / 3.2) - 0.01]);
  }
  fin(
    ab,
    3,
    [0, 1].map((k) => [k * 2, k * 2 + 1, k * 2 + 3, k * 2 + 2]),
  );
  // pectorals: small flaps off each side
  for (const s of [1, -1]) {
    const a = g.add(new Vector3(0.22, -0.02, s * W * 0.9), new Vector3(0, 1, 0), 4, 0.28, -0.1, s);
    const b = g.add(new Vector3(0.1, 0.0, s * W * 1.9), new Vector3(0, 1, 0), 4, 0.4, 0, s);
    const c = g.add(new Vector3(0.1, -0.06, s * W * 1.7), new Vector3(0, 1, 0), 4, 0.4, -0.3, s);
    g.tri(a, b, c);
  }
  return g.geometry();
}

// the kinds: [body depth, thickness, fin size, length m (min, max), tail beat turns per loop]
const SPECIES = {
  yellowTang: 0,
  blueTang: 1,
  butterfly: 2,
  clown: 3,
  anthias: 4,
  chromis: 5,
  parrot: 6,
  idol: 7,
  garibaldi: 8,
  fusilier: 9,
} as const;
const SHAPE: [number, number, number][] = [
  [2.0, 0.9, 1.5],
  [1.55, 0.9, 1.1],
  [1.9, 0.8, 1.4],
  [1.25, 1.2, 1.1],
  [1.05, 1.0, 1.3],
  [1.35, 1.0, 1.0],
  [1.2, 1.25, 0.8],
  [2.3, 0.75, 2.2],
  [1.45, 1.1, 1.0],
  [1.05, 0.95, 0.8],
];

type Opt = {
  x0: number;
  x1: number;
  zFace: number;
  period: number;
  topH: (x: number, u: number) => number;
  anemones: Vector3[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shade: (albedo: any, N: any, ao: any, thin?: any, gloss?: any, wrap?: number) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  uTau: any;
};

export function makeReefFish(o: Opt) {
  const rnd = rng(0.913);
  const P = o.period;
  const zF = o.zFace;
  // what each fish is: school centre and round, its place in the school and its wander, size and beat
  type F = { c: Vector3; sp: number; R: Vector3; k: number; ph: number; off: Vector3; wob: number; kw: number; phf: number; size: number; beat: number; face: number };
  const big: F[] = [];
  const small: F[] = [];
  // the reef's top under a point (the fish keep clear of it)
  const ground = (x: number, z: number) => (z > zF + 0.3 ? 0 : o.topH(x, zF - z));
  const turnsFor = (speed: number, R: number) => Math.max(1, Math.round((speed * P) / (TAU * Math.max(R, 0.5))));
  // a school that goes round an ellipse along the reef, lifted so that nowhere on it is it in the reef
  const roam = (list: F[], sp: number, n: number, x: number, u: number, Rx: number, Rz: number, spread: number, size: [number, number], speed: number, lift: [number, number]) => {
    const k = turnsFor(speed, Rx) * (rnd() < 0.5 ? 1 : -1);
    const ph = rnd();
    const cz = zF - u;
    let y = 0;
    for (let s = 0; s < 32; s++) {
      const a = (s / 32) * TAU;
      y = Math.max(y, ground(x + Rx * Math.cos(a), cz + Rz * Math.sin(a)));
    }
    const c = new Vector3(x, y + lift[0] + (lift[1] - lift[0]) * rnd() + spread * 0.4, cz);
    for (let i = 0; i < n; i++) {
      const off = new Vector3((rnd() - 0.5) * 2, (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 1.4).multiplyScalar(spread);
      list.push({ c, sp, R: new Vector3(Rx, 0.3 + 0.5 * rnd(), Rz), k, ph, off, wob: 0.15 + 0.3 * rnd(), kw: 3 + Math.floor(rnd() * 5), phf: rnd(), size: size[0] + (size[1] - size[0]) * rnd(), beat: Math.round(P * (2 + 1.2 * rnd())), face: 0 });
    }
  };
  // a cloud hovering over one place, each fish going its own small round, facing mostly into the current (along x)
  const hover = (list: F[], sp: number, n: number, c: Vector3, rad: Vector3, size: [number, number], face: number) => {
    for (let i = 0; i < n; i++) {
      const off = new Vector3((rnd() - 0.5) * 2 * rad.x, rnd() * rad.y, (rnd() - 0.5) * 2 * rad.z);
      const r = 0.15 + 0.5 * rnd();
      list.push({ c, sp, R: new Vector3(r, 0.1 + 0.2 * rnd(), r * 0.6), k: (3 + Math.floor(rnd() * 6)) * (rnd() < 0.5 ? 1 : -1), ph: rnd(), off, wob: 0.1 + 0.2 * rnd(), kw: 7 + Math.floor(rnd() * 8), phf: rnd(), size: size[0] + (size[1] - size[0]) * rnd(), beat: Math.round(P * (3 + 2 * rnd())), face });
    }
  };
  // roaming schools along the reef, some of them out in front of its foot
  for (let x = o.x0 + 6; x < o.x1 - 6; x += 5 + 9 * rnd()) {
    const r = rnd();
    const u = -4 + 12 * rnd();
    if (r < 0.24) roam(big, SPECIES.yellowTang, 6 + Math.floor(rnd() * 12), x, u, 5 + 10 * rnd(), 1 + 2 * rnd(), 1.3, [0.18, 0.26], 1.6 + rnd(), [0.6, 2.5]);
    else if (r < 0.44) roam(big, SPECIES.blueTang, 4 + Math.floor(rnd() * 9), x, u, 5 + 10 * rnd(), 1 + 2 * rnd(), 1.4, [0.22, 0.3], 1.8 + rnd(), [0.6, 2.8]);
    else if (r < 0.58) roam(big, SPECIES.butterfly, 2, x, u, 2 + 3 * rnd(), 1 + rnd(), 0.35, [0.15, 0.21], 0.8 + 0.6 * rnd(), [0.3, 1.4]);
    else if (r < 0.68) roam(big, SPECIES.parrot, 1 + Math.floor(rnd() * 3), x, u, 8 + 10 * rnd(), 1.5 + 2 * rnd(), 1.5, [0.45, 0.75], 1.5 + rnd(), [0.4, 1.8]);
    else if (r < 0.78) roam(big, SPECIES.idol, 2 + Math.floor(rnd() * 3), x, u, 4 + 6 * rnd(), 1 + 2 * rnd(), 0.8, [0.18, 0.24], 1 + rnd(), [0.5, 2.0]);
    else if (r < 0.86) roam(big, SPECIES.garibaldi, 1 + Math.floor(rnd() * 3), x, u, 2 + 4 * rnd(), 1 + rnd(), 0.8, [0.24, 0.32], 0.9 + 0.5 * rnd(), [0.3, 1.4]);
    else roam(big, SPECIES.fusilier, 25 + Math.floor(rnd() * 40), x, 4 + 14 * rnd(), 10 + 12 * rnd(), 2 + 4 * rnd(), 2.8, [0.2, 0.28], 3 + 2 * rnd(), [2.5, 6.0]);
  }
  // and some close in front of the foot, low, where the eye riding by sees them big
  for (let x = o.x0 + 3; x < o.x1 - 3; x += 9 + 10 * rnd()) {
    const r = rnd();
    const u = -1 - 4 * rnd();
    if (r < 0.3) roam(big, SPECIES.yellowTang, 3 + Math.floor(rnd() * 6), x, u, 3 + 6 * rnd(), 0.8 + rnd(), 0.9, [0.2, 0.26], 1.2 + rnd(), [0.3, 1.2]);
    else if (r < 0.55) roam(big, SPECIES.blueTang, 2 + Math.floor(rnd() * 4), x, u, 3 + 6 * rnd(), 0.8 + rnd(), 0.9, [0.24, 0.3], 1.4 + rnd(), [0.3, 1.4]);
    else if (r < 0.7) roam(big, SPECIES.parrot, 1, x, u, 4 + 6 * rnd(), 0.8 + rnd(), 0.5, [0.5, 0.75], 1.2 + rnd(), [0.2, 0.9]);
    else if (r < 0.85) roam(big, SPECIES.butterfly, 2, x, u, 1.5 + 2 * rnd(), 0.6 + rnd(), 0.3, [0.16, 0.21], 0.7 + 0.5 * rnd(), [0.2, 1.0]);
    else roam(big, SPECIES.idol, 2, x, u, 2 + 3 * rnd(), 0.6 + rnd(), 0.5, [0.18, 0.24], 0.9 + 0.5 * rnd(), [0.3, 1.2]);
  }
  // clouds of anthias and chromis over the coral heads
  for (let x = o.x0 + 4; x < o.x1 - 4; x += 7 + 12 * rnd()) {
    const u = 0.5 + 12 * rnd();
    const c = new Vector3(x, o.topH(x, u) + 0.4 + 0.5 * rnd(), zF - u);
    if (rnd() < 0.55) hover(small, SPECIES.anthias, 40 + Math.floor(rnd() * 60), c, new Vector3(2.5 + 2 * rnd(), 2.5 + 2 * rnd(), 1.5 + rnd()), [0.08, 0.12], rnd() < 0.5 ? 1 : -1);
    else hover(small, SPECIES.chromis, 25 + Math.floor(rnd() * 40), c, new Vector3(1.5 + 1.5 * rnd(), 1.2 + rnd(), 1.2), [0.07, 0.1], rnd() < 0.5 ? 1 : -1);
  }
  // clownfish, two or three in each anemone
  for (const a of o.anemones) {
    const n = 2 + Math.floor(rnd() * 2);
    for (let i = 0; i < n; i++) {
      const r = 0.08 + 0.12 * rnd();
      small.push({ c: a.clone(), sp: SPECIES.clown, R: new Vector3(r, 0.05, r), k: (4 + Math.floor(rnd() * 4)) * (rnd() < 0.5 ? 1 : -1), ph: rnd(), off: new Vector3(0, 0.03 + 0.08 * rnd(), 0), wob: 0.05, kw: 9 + Math.floor(rnd() * 6), phf: rnd(), size: 0.08 + 0.04 * rnd(), beat: Math.round(P * 3.5), face: 0 });
    }
  }

  const uTau = o.uTau;
  const make = (list: F[], NX: number, NA: number, far: number) => {
    const geo = fishGeo(NX, NA);
    const n = list.length;
    const A = new Float32Array(n * 4),
      B = new Float32Array(n * 4),
      Cc = new Float32Array(n * 4),
      D = new Float32Array(n * 4);
    list.forEach((f, i) => {
      A.set([f.c.x, f.c.y, f.c.z, f.sp], i * 4);
      B.set([f.R.x, f.R.y, f.R.z, f.k], i * 4);
      Cc.set([f.off.x, f.off.y, f.off.z, f.ph * TAU + f.face * 0], i * 4);
      D.set([f.size, f.wob, f.kw + f.phf * 0.999, f.beat + (f.face > 0 ? 0.25 : f.face < 0 ? 0.75 : 0)], i * 4);
    });
    const all = [A, B, Cc, D];
    const names = ["fA", "fB", "fC", "fD"];
    const live = all.map((arr, k) => {
      const at = new InstancedBufferAttribute(new Float32Array(arr.length), 4);
      at.setUsage(DynamicDrawUsage);
      geo.setAttribute(names[k], at);
      return at;
    });
    // each fish keeps within this of its school's middle
    const S = new Float32Array(n * 4);
    list.forEach((f, i) => S.set([f.c.x + f.off.x, f.c.y + f.off.y, f.c.z + f.off.z, Math.max(f.R.x, f.R.z) + f.wob + f.size + 0.5], i * 4));
    const fA = attribute("fA", "vec4"),
      fB = attribute("fB", "vec4"),
      fC = attribute("fC", "vec4"),
      fD = attribute("fD", "vec4");
    const aV = attribute("aV", "vec4");
    const raw = attribute("position", "vec3");
    const nrm = attribute("normal", "vec3");
    const sp = fA.w;
    const vN = varyingProperty("vec3", "reefFishN");
    // the shape of a kind: depth, thickness, fins
    const shapeOf = (k: number) => SHAPE[k];
    const pickV = (vals: number[]) => {
      let r = float(vals[0]);
      for (let i = 1; i < vals.length; i++) r = select(sp.greaterThan(i - 0.5), float(vals[i]), r);
      return r;
    };
    const depth = pickV(SHAPE.map((s) => s[0])),
      thick = pickV(SHAPE.map((s) => s[1])),
      finK = pickV(SHAPE.map((s) => s[2]));
    void shapeOf;
    const where = (tau: any) => {
      const k = fB.w;
      const a = tau.mul(k).add(fC.w);
      const kw = T.floor(fD.z);
      const pf = abs(fD.z.sub(kw)).mul(TAU);
      const w = tau.mul(kw).add(pf);
      const round = vec3(cos(a).mul(fB.x), sin(a.mul(2.0).add(1.3)).mul(fB.y), sin(a).mul(fB.z));
      const wander = vec3(sin(w), sin(w.mul(2.0).add(pf.mul(1.3))).mul(0.4), cos(w.mul(1.0).add(0.4))).mul(fD.y);
      return fA.xyz.add(round).add(fC.xyz).add(wander);
    };
    const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
    mat.positionNode = Fn(() => {
      const e = 0.004;
      const now = where(uTau).toVar();
      const v = where(uTau.add(e)).sub(where(uTau.sub(e))).toVar();
      // which way it faces: where it is going, with a pull into the current for the hovering ones
      const fr = fD.w.sub(T.floor(fD.w));
      const dir = select(fr.greaterThan(0.5), float(-1), select(fr.greaterThan(0.1), float(1), float(0)));
      const pull = vec3(dir.mul(e * 3.0), 0, abs(dir).mul(e * 0.4));
      const going = normalize(v.add(pull).add(vec3(1e-6, 0, 0))).toVar();
      const up = clamp(going.y, -0.6, 0.6);
      const flat = normalize(vec2(going.x, going.z).add(vec2(1e-5, 0)));
      const lv = up.mul(up).oneMinus().sqrt();
      const ahead = vec3(flat.x.mul(lv), up, flat.y.mul(lv)).toVar();
      const aside = normalize(cross(ahead, vec3(0, 1, 0))).toVar();
      const above = cross(aside, ahead).toVar();
      // the body bends in a wave running to the tail
      const back = float(0.5).sub(raw.x);
      const beat = sin(uTau.mul(T.floor(fD.w)).sub(back.mul(6.0)).add(fC.w.mul(3.0)));
      const tailward = smoothstep(0.25, 1.0, back);
      const part = aV.x;
      const fins = select(part.greaterThan(1.5).and(part.lessThan(3.5)), finK, float(1));
      const ly = raw.y.mul(depth).mul(fins);
      const lz = raw.z.mul(thick).add(beat.mul(tailward.mul(tailward)).mul(0.09)).add(beat.mul(0.008));
      // pectorals flutter
      const flut = select(part.greaterThan(3.5), sin(uTau.mul(T.floor(fD.w).add(7.0)).add(aV.w.mul(1.5))).mul(0.02), float(0));
      const local = vec3(raw.x, ly.add(flut), lz);
      const n = nrm;
      vN.assign(normalize(ahead.mul(n.x).add(above.mul(n.y.div(depth))).add(aside.mul(n.z.div(thick)))));
      const pos = now.add(ahead.mul(local.x).add(above.mul(local.y)).add(aside.mul(local.z)).mul(fD.x.mul(SIZE)));
      return select(length(fA.xyz.sub(cameraPosition)).greaterThan(far), fA.xyz, pos);
    })();
    // the paint, by kind, from the place on the fish (x along, y up the side, in the fish's own units)
    mat.colorNode = Fn(() => {
      const x = raw.x,
        y = raw.y.div(0.15); // -1 belly .. 1 back
      const part = aV.x;
      const finP = part.greaterThan(0.5);
      const eyeD = length(vec2(x.sub(0.37), y.sub(0.2)));
      const eye = smoothstep(0.03, 0.022, eyeD).mul(select(finP, float(0), float(1)));
      const ring = smoothstep(0.045, 0.035, eyeD).mul(select(finP, float(0), float(1)));
      const belly = smoothstep(0.2, -0.8, y);
      const c = vec3(0).toVar();
      const hex = (h: string) => {
        const k = new Color(h);
        return vec3(k.r, k.g, k.b);
      };
      // yellow tang
      const yt = mix(hex("#ffd400"), hex("#fff2a0"), belly.mul(0.3)).toVar();
      yt.assign(mix(yt, hex("#ffffff"), smoothstep(0.02, 0.0, length(vec2(x.add(0.28), y.sub(0.0)))).mul(select(finP, float(0), float(1)))));
      // blue tang: royal blue, the black palette, a yellow tail
      const palette = smoothstep(0.1, 0.0, abs(y.sub(0.35).sub(x.mul(0.6)).add(sin(x.mul(9.0)).mul(0.1)))).mul(smoothstep(-0.3, 0.1, x));
      const loop = smoothstep(0.12, 0.05, abs(length(vec2(x.add(0.05).mul(1.4), y.sub(0.1))).sub(0.35))).mul(smoothstep(0.1, -0.2, x));
      const bt = mix(hex("#1a4fe0"), hex("#0a0a22"), clamp(palette.add(loop), 0, 1)).toVar();
      bt.assign(select(part.greaterThan(0.5).and(part.lessThan(1.5)), hex("#ffd000"), bt));
      bt.assign(select(part.greaterThan(3.5), hex("#ffd000"), bt));
      // butterflyfish: white, yellow behind and on the fins, a black bar through the eye, a spot by the tail
      const yb = smoothstep(0.05, -0.15, x.sub(y.mul(0.15)));
      const bf = mix(hex("#f8f4e8"), hex("#ffc800"), clamp(yb.add(select(finP, float(1), float(0))), 0, 1)).toVar();
      bf.assign(mix(bf, hex("#111111"), smoothstep(0.035, 0.02, abs(x.sub(0.37).add(y.mul(0.05)))).mul(select(finP, float(0), float(1)))));
      bf.assign(mix(bf, hex("#111111"), smoothstep(0.05, 0.035, length(vec2(x.add(0.2), y.sub(0.65))))));
      // clownfish: orange, three white bars edged in black, black edges to the fins
      const bars = abs(x.sub(0.28)).lessThan(0.04).or(abs(x.sub(0.03)).lessThan(0.05)).or(abs(x.add(0.27)).lessThan(0.03));
      const edge = abs(x.sub(0.28)).lessThan(0.055).or(abs(x.sub(0.03)).lessThan(0.065)).or(abs(x.add(0.27)).lessThan(0.045));
      const cl = select(bars, hex("#ffffff"), select(edge, hex("#151010"), hex("#ff5a00"))).toVar();
      cl.assign(select(finP.and(abs(y).greaterThan(1.2).or(x.lessThan(-0.45))), hex("#151010"), cl));
      // anthias: orange-pink, a yellow flush and a lilac stripe under the eye
      const an = mix(hex("#ff6a5a"), hex("#ff9a40"), belly.mul(0.6)).toVar();
      an.assign(mix(an, hex("#c070ff"), smoothstep(0.05, 0.0, abs(y.add(x.mul(0.9)).sub(0.3))).mul(smoothstep(0.15, 0.3, x))));
      an.assign(select(finP, mix(hex("#ff4a7a"), hex("#ffd040"), smoothstep(0.0, 1.0, abs(y).sub(0.8))), an));
      // chromis: blue green, paler below
      const ch = mix(hex("#40a8ff"), hex("#9ff0e0"), belly).toVar();
      // parrotfish: green and teal scales edged in pink, a pink and green face
      const scl = abs(sin(x.mul(70.0))).mul(abs(sin(y.mul(12.0)))).toVar();
      const pa = mix(hex("#20c090"), hex("#ff80a0"), smoothstep(0.6, 0.9, scl)).toVar();
      pa.assign(mix(pa, hex("#40e0ff"), smoothstep(0.02, 0.0, abs(y.sub(x.mul(1.5)).add(0.3))).mul(smoothstep(0.25, 0.35, x))));
      pa.assign(select(finP, mix(hex("#ff7090"), hex("#30d0b0"), smoothstep(-0.4, -0.5, x)), pa));
      // Moorish idol: white and yellow with two broad black bars, an orange snout
      const id = mix(hex("#ffffff"), hex("#ffe040"), smoothstep(0.0, -0.25, x)).toVar();
      id.assign(select(abs(x.sub(0.25)).lessThan(0.07).or(abs(x.add(0.12)).lessThan(0.08)), hex("#0c0c0c"), id));
      id.assign(select(x.greaterThan(0.44), hex("#ff8a20"), id));
      id.assign(select(part.greaterThan(0.5).and(part.lessThan(1.5)), hex("#101010"), id));
      // garibaldi: all bright orange
      const ga = mix(hex("#ff5a00"), hex("#ff8a10"), belly.mul(0.5)).toVar();
      // fusilier: blue above, pale below, a yellow band along the back into a yellow tail
      const fu = mix(hex("#2a6ae8"), hex("#e8f0ff"), smoothstep(0.1, -0.4, y)).toVar();
      fu.assign(mix(fu, hex("#ffd820"), smoothstep(0.12, 0.0, abs(y.sub(0.45))).mul(smoothstep(0.3, -0.1, x))));
      fu.assign(select(part.greaterThan(0.5).and(part.lessThan(1.5)), hex("#ffd820"), fu));
      c.assign(yt);
      c.assign(select(sp.greaterThan(0.5), bt, c));
      c.assign(select(sp.greaterThan(1.5), bf, c));
      c.assign(select(sp.greaterThan(2.5), cl, c));
      c.assign(select(sp.greaterThan(3.5), an, c));
      c.assign(select(sp.greaterThan(4.5), ch, c));
      c.assign(select(sp.greaterThan(5.5), pa, c));
      c.assign(select(sp.greaterThan(6.5), id, c));
      c.assign(select(sp.greaterThan(7.5), ga, c));
      c.assign(select(sp.greaterThan(8.5), fu, c));
      // the eye: dark with a gold ring
      c.assign(mix(c, hex("#d0a040"), ring.mul(0.6)));
      c.assign(mix(c, vec3(0.01), eye));
      // a little scale shimmer and darker back
      const sh = mx_noise_float(vec3(x.mul(60.0), y.mul(10.0), fA.w));
      c.mulAssign(sh.mul(0.06).add(1.0).mul(mix(float(1), float(0.82), smoothstep(0.6, 1.0, y))));
      const V = normalize(cameraPosition.sub(positionWorld));
      const N = normalize(vN).toVar();
      N.mulAssign(sign(dot(N, V).add(1e-5)));
      const fin = select(finP, float(0.8), float(0.15));
      const fresnel = pow(float(1).sub(abs(dot(N, V))), 3.0);
      return o.shade(c, N, float(0.9), fin, float(0.45), 0.5).add(vec3(0.1, 0.2, 0.25).mul(fresnel).mul(0.35));
    })();
    const mesh = new InstancedMesh(geo, mat, n);
    mesh.frustumCulled = false;
    mesh.count = 0;
    // only those in view and near enough are drawn, sorted out again for each camera that draws them
    const frustum = new Frustum();
    const pv = new Matrix4();
    const sph = new Sphere();
    let last = "";
    mesh.onBeforeRender = (_r, _s, camera) => {
      const e = camera.matrixWorld.elements,
        pe = camera.projectionMatrix.elements;
      const key = `${e.map((v) => v.toFixed(3)).join()}|${pe[0].toFixed(4)},${pe[5].toFixed(4)},${pe[8].toFixed(4)},${pe[9].toFixed(4)}`;
      if (key === last) return;
      last = key;
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv);
      const far2 = far * far;
      let j = 0;
      for (let i = 0; i < n; i++) {
        sph.center.set(S[i * 4], S[i * 4 + 1], S[i * 4 + 2]);
        sph.radius = S[i * 4 + 3];
        if (sph.center.distanceToSquared(camera.position) > far2 || !frustum.intersectsSphere(sph)) continue;
        for (let k = 0; k < 4; k++) (live[k].array as Float32Array).set(all[k].subarray(i * 4, i * 4 + 4), j * 4);
        j++;
      }
      mesh.count = j;
      for (const at of live) {
        at.clearUpdateRanges();
        at.addUpdateRange(0, Math.max(1, j) * 4);
        at.needsUpdate = true;
      }
    };
    return { mesh, tris: geo.index!.count / 3 };
  };
  const Bm = make(big, 12, 10, 260);
  const Sm = make(small, 7, 6, 140);
  return { meshes: [Bm.mesh, Sm.mesh], count: big.length + small.length, trisEach: [Bm.tris, Sm.tris], drawn: () => Bm.mesh.count * Bm.tris + Sm.mesh.count * Sm.tris };
}
