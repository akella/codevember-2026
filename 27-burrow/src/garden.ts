/**
 * A miniature raked sand garden, repeating every lap along the race, framed in dark wood:
 *
 *  - the race winds through it (`wind`: the pack's path is the lanes moved across by a slow wave);
 *  - big charcoal rocks beside the path, two to four creatures tall, in cushions of dense moss (shells of strands);
 *    a few smooth pebbles;
 *  - the sand raked in long waves that part round every moss cushion and pebble as water round a post (the lines are
 *    the streamlines of a flow past them: the wave, less a doublet each), and rings raked round them;
 *  - over it all an unseen roof of slats: its long diagonal shadows (`sunlit`), soft as far as they fall.
 *
 * All of it is a function of x on the lap (positions wrap by the lap, waves fit a whole number of times), so a garden
 * that the creatures spoil and that is raked back over the lap comes round the same.
 *
 * For the bed (powder.ts): `rake` (the grooves' height), `mossAt`, `lift` (the moss cushions in the ground's height),
 * `outside` (beyond the frame), `sunlit` (the slats' shadow), `balls` (the rocks and pebbles, for shadows). For the
 * page: `meshes` (placed each frame by `place`), `windAt`/`slope` and `sunlitAt` for the creatures.
 */
import {
  abs,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { BoxGeometry, IcosahedronGeometry, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry, Vector3, Vector4 } from "three/webgpu";
import { height, heightNode } from "./ground";

export type GardenLight = { key: any; keyColour: any; sky: any; rimColour: any; rim: any; shade: any; haze: any };

/** a seeded random, the same garden every time */
const seeded = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

export type Stone = { x: number; z: number; a: number; b: number; h: number; yaw: number; colour: [number, number, number]; rings: number };
export type Rock = { x: number; z: number; a: number; b: number; h: number; yaw: number; seed: number };
export type Moss = { x: number; z: number; r: number; rag?: number[] };

const TAU = Math.PI * 2;

/** `side`: 1 or -1 to put every rock, moss and pebble on that side of the path (the far one, for an eye on the other) */
export function createGarden(lap: number, light: GardenLight, eye: any, opts: { side?: number; away?: number; tall?: number } = {}) {
  const rand = seeded(20261208);

  // ---- the path: the lanes, moved across by a slow wave (three a lap)
  const PATH_K = (TAU * 2) / lap;
  const PATH_A = 1.9;
  const windAt = (x: number) => PATH_A * Math.sin(PATH_K * x + 0.6);
  const slope = (x: number) => PATH_A * PATH_K * Math.cos(PATH_K * x + 0.6);
  const windNode = (x: any) => sin(x.mul(PATH_K).add(0.6)).mul(PATH_A);
  /** where the frame is (|z| from the middle) */
  const FRAME = 15.5;

  // ---- the layout, once a lap: rocks in moss, pebbles, beside the path (the creatures keep within 5.6 of it)
  const rocks: Rock[] = [];
  const stones: Stone[] = [];
  const moss: Moss[] = [];
  const beside = (x: number, side: number, away: number) => windAt(x) + side * (5.9 + (opts.away ?? 0) + away);
  const groups = 4;
  for (let g = 0; g < groups; g++) {
    const side = opts.side ?? (g % 2 === 0 ? 1 : -1);
    const x0 = ((g + 0.2 + rand() * 0.6) / groups) * lap;
    const a = 1.9 + rand() * 0.9;
    const z0 = beside(x0, side, a + 0.8 + rand() * 1.4);
    const main: Rock = { x: x0, z: z0, a, b: a * (0.6 + rand() * 0.25), h: (3.8 + rand() * 2.8) * (opts.tall ?? 1), yaw: rand() * Math.PI, seed: rand() * 100 };
    rocks.push(main);
    // one or two smaller ones leaning in to it
    const n = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < n; k++) {
      const ang = rand() * TAU;
      const a2 = 0.9 + rand() * 0.7;
      const dist = a + a2 * 0.8;
      let z2 = z0 + Math.sin(ang) * dist;
      const x2 = x0 + Math.cos(ang) * dist;
      // (never into the path)
      const near = side * (z2 - windAt(x2));
      if (near < 5.9 + a2) z2 += side * (5.9 + a2 - near);
      rocks.push({ x: x2, z: z2, a: a2, b: a2 * (0.65 + rand() * 0.3), h: (1.4 + rand() * 1.8) * (opts.tall ?? 1), yaw: rand() * Math.PI, seed: rand() * 100 });
    }
    // the moss cushion round them, more on the side away from the path
    moss.push({ x: x0 + side * 0.3, z: z0 + side * 0.9, r: a + 1.6 + rand() * 0.8 });
  }
  // a few moss islands of their own, and pebbles
  for (let k = 0; k < 3; k++) {
    const side = opts.side ?? (k % 2 === 0 ? -1 : 1);
    const x = ((k + 0.55 + rand() * 0.3) / 3) * lap;
    const r = 1.0 + rand() * 0.8;
    moss.push({ x, z: beside(x, side, r + 1 + rand() * 2.5), r });
  }
  const COLOURS: [number, number, number][] = [
    [0.55, 0.53, 0.52],
    [0.74, 0.68, 0.6],
    [0.62, 0.6, 0.58],
    [0.82, 0.77, 0.68],
  ];
  for (let k = 0; k < 7; k++) {
    const side = opts.side ?? (k % 2 === 0 ? 1 : -1);
    const x = ((k + 0.3 + rand() * 0.4) / 7) * lap;
    const a = 0.45 + rand() * 0.6;
    stones.push({ x, z: beside(x, side, a + 0.3 + rand() * 3.5), a, b: a * (0.62 + rand() * 0.3), h: a * (0.45 + rand() * 0.2), yaw: rand() * Math.PI, colour: COLOURS[Math.floor(rand() * 4)], rings: 3 + Math.floor(rand() * 3) });
  }
  // (nothing on top of anything else: pebbles moved along off moss)
  for (const s of stones)
    for (const m of moss) {
      const d = Math.hypot(s.x - m.x, s.z - m.z);
      const need = m.r * 1.3 + s.a + 1.2;
      if (d < need) s.x += (s.x >= m.x ? 1 : -1) * (need - d + 0.2);
    }

  for (const m of moss) {
    const amp = [0.12, 0.12, 0.08, 0.08, 0.045, 0.045];
    m.rag = amp.map((a) => a * (rand() * 2 - 1));
  }
  const u = {
    spacing: uniform(0.3),
    depth: uniform(0.05),
    /** how fast a spoilt patch is raked back (a second) */
    restore: uniform(0.12),
    /** the slats' shadows: how dark (0 none), how high the roof is */
    slats: uniform(0.9),
    roof: uniform(9),
    /** how unevenly it was raked (1 a steady hand) */
    wobble: uniform(1),
  };
  const wrapX = (dx: any) => dx.sub(floor(dx.div(lap).add(0.5)).mul(lap));
  const kA = (TAU * Math.max(1, Math.round(lap / 23))) / lap;
  const kB = (TAU * Math.max(1, Math.round(lap / 9.5))) / lap;

  /** a pebble's frame: how far out from its outline (metres) */
  const stoneFrame = (s: { x: number; z: number; a: number; b: number; yaw: number }, x: any, z: any) => {
    const dx = wrapX(x.sub(s.x));
    const dz = z.sub(s.z);
    const c = Math.cos(s.yaw);
    const sn = Math.sin(s.yaw);
    const ex = dx.mul(c).add(dz.mul(sn));
    const ez = dz.mul(c).sub(dx.mul(sn));
    const q = length(vec2(ex.div(s.a), ez.div(s.b)));
    const out = q.sub(1).mul(Math.sqrt(s.a * s.b));
    return { dx, dz, out };
  };
  /** the moss's outline: a circle made ragged */
  const mossOut = (m: Moss, x: any, z: any) => {
    const dx = wrapX(x.sub(m.x));
    const dz = z.sub(m.z);
    const d = length(vec2(dx, dz));
    // (ragged by a few waves round it, from the direction alone: cos and sin of k turns by multiplying, no noise;
    // it is read for every vertex, grain and cell, so it has to be cheap)
    const c1 = dx.div(max(d, 1e-3));
    const s1 = dz.div(max(d, 1e-3));
    const c2 = c1.mul(c1).sub(s1.mul(s1));
    const s2 = c1.mul(s1).mul(2);
    const c3 = c2.mul(c1).sub(s2.mul(s1));
    const s3 = s2.mul(c1).add(c2.mul(s1));
    const c5 = c3.mul(c2).sub(s3.mul(s2));
    const s5 = s3.mul(c2).add(c3.mul(s2));
    const ph = m.rag!;
    const rag = c2.mul(ph[0]).add(s2.mul(ph[1])).add(c3.mul(ph[2])).add(s3.mul(ph[3])).add(c5.mul(ph[4])).add(s5.mul(ph[5]));
    return { dx, dz, d, out: d.sub(m.r).sub(rag.mul(m.r)) };
  };

  /** the raked sand: its height here (metres; lines in waves, rings round each pebble and moss, 0 in them), and how
   * open it is to the sky (less right up against a pebble or the moss) */
  const kC = (TAU * Math.max(1, Math.round(lap / 2.3))) / lap;
  const kD = (TAU * Math.max(1, Math.round(lap / 0.83))) / lap;
  const raked = (x: any, z: any): { h: any; open: any; phase: any; inside: any } => {
    let psi: any = z.sub(windNode(x).mul(0.6)).sub(sin(x.mul(kA).add(0.7)).mul(1.2)).sub(sin(x.mul(kB).add(2.1)).mul(0.45));
    // (a hand on the rake: the tines wobble a little as it is pulled, and press in more and less)
    psi = psi.add(sin(x.mul(kC).add(z.mul(0.9))).mul(u.wobble.mul(0.045))).add(sin(x.mul(kD).sub(z.mul(2.3)).add(1.3)).mul(u.wobble.mul(0.018)));
    const press = sin(x.mul(kC).mul(0.37).add(z.mul(0.21)).add(0.4)).mul(0.22).add(sin(x.mul(kD).mul(0.29).sub(z.mul(0.53))).mul(0.12)).mul(u.wobble).add(1);
    // (pure expressions, no branches: read in vertex and fragment stages alike)
    let ringPhase: any = float(-1);
    let inside: any = float(0);
    let open: any = float(1);
    const obstacles: { R: number; dx: any; dz: any; out: any; rings: number }[] = [];
    for (const s of stones) {
      const f = stoneFrame(s, x, z);
      obstacles.push({ R: s.a + s.rings * 0.3, dx: f.dx, dz: f.dz, out: f.out, rings: s.rings });
    }
    for (const m of moss) {
      const dx = wrapX(x.sub(m.x));
      const dz = z.sub(m.z);
      // (round its own ragged edge, now that the edge is cheap: rings that follow the moss as a rake would)
      const out = mossOut(m, x, z).out.sub(0.04);
      obstacles.push({ R: m.r * 1.15 + 3 * 0.3, dx, dz, out, rings: 3 });
    }
    for (const o of obstacles) {
      const d2 = o.dx.mul(o.dx).add(o.dz.mul(o.dz));
      const R2 = o.R * o.R;
      psi = psi.sub(o.dz.mul(R2).div(max(d2, R2)));
      ringPhase = select(o.out.lessThan(u.spacing.mul(o.rings + 0.5)).and(o.out.greaterThan(-0.05)), max(o.out, 0).div(u.spacing), ringPhase);
      inside = max(inside, smoothstep(0.04, -0.02, o.out));
      open = open.mul(smoothstep(-0.05, 0.3, o.out).mul(0.3).add(0.7));
    }
    const phase = select(ringPhase.greaterThanEqual(0), ringPhase, psi.div(u.spacing));
    const f = fract(phase);
    const ridge = pow(cos(f.mul(TAU)).mul(0.5).add(0.5), 1.4);
    return { h: ridge.sub(0.5).mul(u.depth).mul(press).mul(inside.oneMinus()), open, phase, inside };
  };
  const rake = (x: any, z: any): any => raked(x, z).h;

  /** how much is moss here (0..1) */
  const mossAt = (x: any, z: any): any => {
    let m: any = float(0);
    for (const ms of moss) m = max(m, smoothstep(0.12, -0.25, mossOut(ms, x, z).out));
    return m;
  };
  /** how high the moss cushions lift the ground (metres) */
  const lift = (x: any, z: any): any => {
    let h: any = float(0);
    for (const ms of moss) {
      const o = mossOut(ms, x, z).out;
      h = max(h, pow(smoothstep(0.05, -ms.r * 0.7, o), 0.6).mul(Math.min(ms.r * 0.1, 0.35)).add(smoothstep(0.1, -0.15, o).mul(0.05)));
    }
    return h;
  };
  /** beyond the frame (0..1) */
  const outside = (z: any): any => smoothstep(FRAME - 0.1, FRAME + 0.1, abs(z));

  // ---- the slats overhead: their shadow, where the sun's ray through a point crosses the roof
  const ROOF_ANGLE = 0.62;
  const ca = Math.cos(ROOF_ANGLE);
  const sa = Math.sin(ROOF_ANGLE);
  // (the stripes across x fit a lap a whole number of times, and so do the ways they vary)
  const BANDS = Math.max(1, Math.round((lap * ca) / 3.6));
  const PERIOD = (lap * ca) / BANDS;
  const bandsAt = (x: number, z: number) => (x * ca + z * sa) / PERIOD;
  /** sun through the slats here (0..1), TSL; p world (or lap-local: the same) */
  const sunlit = (p: any): any => {
    const L = light.key;
    const q = p.add(L.mul(u.roof.sub(p.y).div(max(L.y, 0.05))));
    const s = q.x.mul(ca).add(q.z.mul(sa)).div(PERIOD);
    const th = s.mul(TAU / BANDS);
    const open = float(0.27).add(sin(th.mul(3).add(0.4)).mul(0.08)).add(sin(th.mul(7).add(2.0)).mul(0.05)).add(sin(th.mul(13).add(1.0)).mul(0.03));
    const w = max(u.roof.sub(p.y), 0.5).mul(0.012).div(PERIOD).add(0.006);
    const lit = smoothstep(open.add(w), open.sub(w), abs(fract(s).sub(0.5)));
    return mix(float(1).sub(u.slats), float(1), lit);
  };
  /** the same, on the CPU (`soft`: how far to blur it, metres, for a whole body) */
  const sunlitAt = (x: number, y: number, z: number, key: Vector3, soft = 0) => {
    const k = (u.roof.value - y) / Math.max(key.y, 0.05);
    const s = bandsAt(x + key.x * k, z + key.z * k);
    const th = (s * TAU) / BANDS;
    const open = 0.27 + 0.08 * Math.sin(th * 3 + 0.4) + 0.05 * Math.sin(th * 7 + 2.0) + 0.03 * Math.sin(th * 13 + 1.0);
    const w = (Math.max(u.roof.value - y, 0.5) * 0.012 + soft) / PERIOD + 0.006;
    const d = Math.abs(s - Math.floor(s) - 0.5);
    const t = Math.min(1, Math.max(0, (open + w - d) / (2 * w)));
    const lit = t * t * (3 - 2 * t);
    return 1 - u.slats.value + u.slats.value * lit;
  };

  // ---- meshes, each placed at its nearest copy to the eye
  const meshes: Mesh[] = [];
  const kinds: string[] = [];
  const placed: { x: number; z: number; mesh: Mesh; y: (x: number) => number; at?: any }[] = [];
  const balls: { at: any; lift: number; r: number }[] = [];
  /** painted light: the sun (through the slats), the sky in a colour of its own in the shade, never grey */
  const shadeOf = (base: any, n: any, wp: any, sunK = 1) => {
    const L = light.key;
    const lam = max(dot(n, L), 0);
    const lit = light.keyColour.mul(lam).mul(sunlit(wp)).mul(sunK);
    const amb = light.sky.mul(n.y.mul(0.4).add(0.6)).add(light.rimColour.mul(max(dot(n, light.rim), 0).mul(0.25)));
    return base.mul(lit.add(amb.mul(mix(vec3(1), light.shade, 0.8))));
  };
  /** a facet's normal from the pixels (rough stone reads by its facets), turned to face the eye */
  const facetNormal = (wp: any) => {
    const n = normalize(cross(dFdx(wp) as any, dFdy(wp) as any));
    return select(dot(n, eye.sub(wp)).lessThan(0), n.negate(), n);
  };

  // pebbles: smooth, lumpy a little, half sunk
  const pebble = new SphereGeometry(1, 64, 32);
  stones.forEach((s, i) => {
    const material = new MeshBasicNodeMaterial();
    const p = positionGeometry;
    const lump = mx_noise_float(p.mul(1.4).add(i * 3.1)).mul(0.07).add(mx_noise_float(p.mul(3.3).add(i)).mul(0.02));
    const q = p.mul(lump.add(1));
    const c = Math.cos(s.yaw);
    const sn = Math.sin(s.yaw);
    const lx = q.x.mul(s.a);
    const lz = q.z.mul(s.b);
    material.positionNode = vec3(lx.mul(c).sub(lz.mul(sn)), q.y.mul(s.h), lx.mul(sn).add(lz.mul(c)));
    const at = uniform(new Vector4());
    const wp: any = varying(at.xyz.add(material.positionNode as any));
    const nL = normalize(vec3(p.x.div(s.a), p.y.div(s.h), p.z.div(s.b)));
    const n = normalize(vec3(nL.x.mul(c).sub(nL.z.mul(sn)), nL.y, nL.x.mul(sn).add(nL.z.mul(c))).add(vec3(mx_noise_float(p.mul(6).add(i)), mx_noise_float(p.mul(6).add(i + 9)), mx_noise_float(p.mul(6).add(i + 17))).mul(0.12)));
    const base = vec3(...s.colour).mul(mx_noise_float(p.mul(9).add(i * 5)).mul(0.08).add(1)).mul(mx_noise_float(p.mul(40)).mul(0.05).add(1));
    const sunk = smoothstep(-0.2, 0.25, p.y).mul(0.45).add(0.55);
    let col: any = shadeOf(base, n, wp).mul(sunk);
    col = col.add(light.keyColour.mul(pow(max(dot(normalize(light.key.add(normalize(eye.sub(wp)))), n), 0), 30).mul(0.08)).mul(sunlit(wp)));
    material.colorNode = col;
    const mesh = new Mesh(pebble, material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    kinds.push("pebble");
    placed.push({ x: s.x, z: s.z, mesh, y: (x) => height(x, s.z) - s.h * 0.35, at });
    balls.push({ at, lift: s.h * 0.3, r: Math.min(Math.sqrt(s.a * s.b), s.h * 1.3) * 0.85 });
  });

  // rocks: charcoal, craggy (ridged noise on an icosphere), read by their facets; moss on their lower ledges
  const crag = new IcosahedronGeometry(1, 5);
  rocks.forEach((r) => {
    const material = new MeshBasicNodeMaterial();
    const s0 = r.seed;
    const c = Math.cos(r.yaw);
    const sn = Math.sin(r.yaw);
    const ridged = (q: any, f: number) => float(1).sub(abs(mx_noise_float(q.mul(f).add(s0))).mul(2)).pow(2);
    /** a point of the unit sphere, out to the rock's surface (local, metres) */
    const shape = (p: any): any => {
      const lumps = mx_noise_float(p.mul(0.9).add(s0)).mul(0.3).add(ridged(p, 1.7).mul(0.17)).add(ridged(p, 3.9).mul(0.07)).add(mx_noise_float(p.mul(8.5).add(s0)).mul(0.022));
      // (strata: a few planes cut across it, weathered)
      const strata = abs(fract(p.y.mul(2.2).add(p.x.mul(0.5)).add(s0)).sub(0.5)).mul(0.07);
      const q = p.mul(lumps.add(0.9).sub(strata));
      const taper = float(1).sub(max(p.y, 0).mul(0.35));
      const lx = q.x.mul(r.a).mul(taper);
      const lz = q.z.mul(r.b).mul(taper);
      const ly = q.y.mul(r.h * 0.5).add(r.h * 0.42);
      return vec3(lx.mul(c).sub(lz.mul(sn)), ly, lx.mul(sn).add(lz.mul(c)));
    };
    const p = positionGeometry;
    const here = shape(p);
    material.positionNode = here;
    // (its normal from two steps along the sphere: smooth, its crags in it)
    const t1 = normalize(cross(p, select(abs(p.y).lessThan(0.9), vec3(0, 1, 0), vec3(1, 0, 0))));
    const t2 = cross(p, t1);
    const e = 0.012;
    const nGeo = normalize(cross(shape(normalize(p.add(t1.mul(e)))).sub(here), shape(normalize(p.add(t2.mul(e)))).sub(here)));
    const vN: any = varying(select(dot(nGeo, here.sub(vec3(0, r.h * 0.42, 0))).lessThan(0), nGeo.negate(), nGeo));
    const at = uniform(new Vector4());
    const wp: any = varying(at.xyz.add(here));
    const vUp: any = varying(here.y.div(r.h));
    const grainN = vec3(mx_noise_float(wp.mul(11)), mx_noise_float(wp.mul(11).add(5)), mx_noise_float(wp.mul(11).add(9)));
    const n = normalize(normalize(vN).add(grainN.mul(0.16)));
    // charcoal, lighter in its grain and on its edges; moss where a ledge faces up, low down and in its folds
    const speck = mx_noise_float(wp.mul(23)).mul(0.5).add(0.5);
    const charcoal = mix(vec3(0.085, 0.085, 0.1), vec3(0.22, 0.21, 0.23), speck.pow(3)).mul(mx_noise_float(wp.mul(2.3).add(s0)).mul(0.25).add(1));
    const mossy = smoothstep(0.45, 0.8, n.y).mul(smoothstep(0.8, 0.2, vUp)).mul(smoothstep(-0.05, 0.3, mx_noise_float(wp.mul(1.6).add(s0))));
    const green = mix(vec3(0.1, 0.2, 0.04), vec3(0.4, 0.52, 0.1), mx_noise_float(wp.mul(30)).mul(0.5).add(0.5));
    const base = mix(charcoal, green, mossy);
    let col: any = shadeOf(base, n, wp, 1.15);
    col = col.mul(smoothstep(0.0, 0.2, vUp).mul(0.55).add(0.45));
    col = col.add(light.keyColour.mul(pow(max(dot(normalize(light.key.add(normalize(eye.sub(wp)))), n), 0), 16).mul(0.14).mul(mossy.oneMinus())).mul(sunlit(wp)));
    material.colorNode = col;
    const mesh = new Mesh(crag, material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    kinds.push("rock");
    placed.push({ x: r.x, z: r.z, mesh, y: (x) => height(x, r.z) - 0.15, at });
    balls.push({ at, lift: r.h * 0.3, r: Math.sqrt(r.a * r.b) * 0.9 });
    balls.push({ at, lift: r.h * 0.72, r: Math.sqrt(r.a * r.b) * 0.6 });
  });

  // moss: shells of strands over each cushion, tips lit, roots in the dark
  const SHELLS = 12;
  moss.forEach((m, i) => {
    const R = m.r * 1.35 + 0.3;
    const plane = new PlaneGeometry(2 * R, 2 * R, Math.ceil((2 * R) / 0.2), Math.ceil((2 * R) / 0.2));
    plane.rotateX(-Math.PI / 2);
    const g = new InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute("position", plane.getAttribute("position"));
    g.instanceCount = SHELLS;
    const material = new MeshBasicNodeMaterial();
    const at = uniform(new Vector4());
    const k: any = float(instanceIndex).add(1).div(SHELLS);
    const wx = at.x.add(positionGeometry.x);
    const wz = at.z.add(positionGeometry.z);
    const lx = wx.sub(at.x).add(m.x);
    const own = mossOut(m, lx, wz).out;
    const mask = smoothstep(0.12, -0.25, own);
    const len = float(0.2);
    // (hummocks: the strands longer in clumps)
    const hump = mx_noise_float(vec3(wx.mul(2.1), 1.3, wz.mul(2.1))).mul(0.35).add(mx_noise_float(vec3(wx.mul(5.3), 4.1, wz.mul(5.3))).mul(0.2)).add(0.5);
    const vHump: any = varying(hump);
    const ownLift = pow(smoothstep(0.05, -m.r * 0.7, own), 0.6).mul(Math.min(m.r * 0.1, 0.35)).add(smoothstep(0.1, -0.15, own).mul(0.05));
    const wy = heightNode(wx, wz).add(ownLift).add(k.mul(len).mul(mask.pow(0.5)).mul(hump.mul(1.4).add(0.3)));
    material.positionNode = vec3(positionGeometry.x, wy.sub(at.y), positionGeometry.z);
    const vW: any = varying(vec3(wx, wy, wz));
    const vMask: any = varying(mask);
    // strands: one in each little cell, leaning in tufts, thinner towards the tip
    const lean = vec2(mx_noise_float(vec3(vW.x.mul(2.2), 0, vW.z.mul(2.2))), mx_noise_float(vec3(vW.x.mul(2.2), 5, vW.z.mul(2.2)))).mul(k.mul(k).mul(0.05));
    const gq: any = vec2(vW.x, vW.z).sub(lean).div(0.055);
    // (strands scattered with no rows to them: the nearest of jittered points, and which one it is)
    const base0 = floor(gq);
    let near: any = float(9);
    let id: any = float(0);
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const cc = base0.add(vec2(ox, oy));
        const cid = cc.x.add(cc.y.mul(317)).add(i * 1013);
        const d = length(cc.add(vec2(hash(cid), hash(cid.add(7)))).sub(gq));
        id = select(d.lessThan(near), cid, id);
        near = min(near, d);
      }
    // (in clumps: cushions of tufts, hollows between)
    const clump = mx_noise_float(vec3(vW.x.mul(2.6), 1.3, vW.z.mul(2.6))).mul(0.5).add(0.5);
    const tall: any = hash(id.add(13)).mul(0.3).add(0.3).add(clump.mul(0.45));
    const radius = float(0.6).mul(pow(max(float(1).sub(k.div(tall)), 0), 0.7));
    const mk: any = vMask;
    const keep = near.lessThan(radius).or(instanceIndex.equal(0)).and(mk.greaterThan(0.08)).and(k.lessThan(tall.mul(mk.pow(0.5)).add(0.02)));
    material.opacityNode = select(keep, float(1), float(0));
    material.alphaTest = 0.5;
    const hue = hash(id.add(29));
    const tip = mix(vec3(0.17, 0.36, 0.08), vec3(0.55, 0.6, 0.2), hue.pow(2).mul(clump.mul(0.6).add(0.4)));
    const root = vec3(0.015, 0.05, 0.025);
    const base = mix(root, tip, pow(k.div(tall), 0.8));
    const nUp = normalize(facetNormal(vW).add(vec3(lean.x.mul(12), 0, lean.y.mul(12))));
    // (dark in the hollows between hummocks, and down among the strands)
    const col: any = shadeOf(base, nUp, vW, 1.1).mul(mix(float(0.5), float(1), pow(min(k.div(tall), 1), 1.2))).mul(smoothstep(0.1, 0.75, vHump).mul(0.45).add(0.55));
    material.colorNode = col;
    const mesh = new Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    kinds.push("moss");
    placed.push({ x: m.x, z: m.z, mesh, y: () => 0, at });
  });

  // the frame: dark wood along both sides, its grain along it
  const beam = new BoxGeometry(260, 0.5, 0.6, 1, 1, 1);
  for (const side of [-1, 1]) {
    const material = new MeshBasicNodeMaterial();
    const at = uniform(new Vector4());
    const wp: any = varying(at.xyz.add(positionGeometry));
    const n: any = facetNormal(wp);
    const grain = sin(wp.y.mul(60).add(wp.z.mul(40)).add(mx_noise_float(vec3(wp.x.mul(0.25), wp.y.mul(3), wp.z.mul(3))).mul(6))).mul(0.5).add(0.5);
    const base = mix(vec3(0.12, 0.06, 0.05), vec3(0.24, 0.12, 0.08), grain.pow(2).mul(0.7).add(mx_noise_float(wp.mul(vec3(0.6, 9, 9))).mul(0.15)));
    material.colorNode = shadeOf(base, n, wp, 1.1).add(light.keyColour.mul(pow(max(dot(normalize(light.key.add(normalize(eye.sub(wp)))), n), 0), 24).mul(0.06)).mul(sunlit(wp)));
    const mesh = new Mesh(beam, material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    kinds.push("frame");
    placed.push({ x: NaN, z: side * (FRAME + 0.3), mesh, y: () => 0.05, at });
  }

  /** each frame: every piece at its nearest copy to the eye */
  const place = (eyeX: number) => {
    for (const pc of placed) {
      const x = Number.isNaN(pc.x) ? eyeX : pc.x + lap * Math.round((eyeX - pc.x) / lap);
      const y = pc.y(x);
      pc.mesh.matrix.makeTranslation(x, y, pc.z);
      pc.mesh.matrixWorldNeedsUpdate = true;
      pc.at?.value.set(x, y, pc.z, 0);
    }
  };

  return { u, raked, kinds, stones, rocks, moss, rake, mossAt, lift, outside, sunlit, sunlitAt, windAt, slope, windNode, meshes, place, balls, FRAME };
}
