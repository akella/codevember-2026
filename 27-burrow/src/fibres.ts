/**
 * A field of tall glass fibres for the burrowers to dive into: they part round a body going in, wrap it, close over
 * it, and carry its light up to their cut ends, so a swimmer under them is a travelling bulge of coloured light.
 *
 *  - Guides: a grid of strands fixed in the world and wrapped about the eye (as shore.ts's map), each eight points
 *    from a root on the ground up to the top. Verlet, two steps a frame: a spring back to their rest (leaning in a
 *    wind that repeats every lap), held straight a little, kept their length from the root up (follow the leader),
 *    pushed out of the bodies and dragged a little by them. Each guide also holds the light it carries: it picks up
 *    the glow of a body near it at once and lets it go over `afterglow` seconds.
 *  - Strands: many more, on a jittered lattice that repeats every lap, each its own length, lean and thickness; a
 *    strand moves as the four guides round its root moved (their displacement from rest, blended), then is pushed
 *    out of the bodies itself (no blending lets one through) and kept its length. Worked out every frame, culled to
 *    the view.
 *  - Drawn as ribbons turned to the eye, never thinner than a pixel (a thinner fibre is drawn a pixel wide and that
 *    much fainter, through the multisampling). Lit as glass threads: the moon's glint along them, light through
 *    them when it is behind, the night sky; darker (and bluer) down in the field, which the light from above
 *    reaches less; the burrowers' own light on them; and the light each carries, faint along it and bright at its
 *    cut end, where it is also a glint of its own (shore.ts's way of drawing points: discs of their own blur).
 */
import {
  abs,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  Fn,
  hash,
  instancedArray,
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
  sqrt,
  storage,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "three/webgpu";
import { heightNode } from "./ground";
import { env } from "./env";
import { makeGlints, type Lens } from "./glint";

export type FieldShape = {
  back: number;
  front: number;
  zMin: number;
  zMax: number;
  bodies: number;
  /** the ground repeats every this many metres along x: so do the strands and the wind */
  lap: number;
  /** seconds a lap (the wind's gusts repeat with it) */
  seconds: number;
  /** metres between strands (and so how many) */
  spacing?: number;
};

export type FieldLight = {
  moon: any;
  moonColour: any;
  sky: any;
  /** the burrowers' own light: where (xyz, w its size) and its colour times power */
  emitAt: any[];
  emitColour: any[];
};

/** points a strand */
const N = 8;
/** steps a frame */
const SUB = 2;

export function createFibres(shape: FieldShape, light: FieldLight, sceneViewZ: any, lens: Lens) {
  const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));
  const S = (k: number) => k / (N - 1);

  const u = {
    dt: uniform(1 / 60),
    eyeX: uniform(0),
    /** whole laps along x: the field works in coordinates from here (so it rounds the same every lap) */
    origin: uniform(0),
    viewProj: uniform(new Matrix4()),
    eye: uniform(new Vector3()),
    /** pixels a metre at one metre off (the screen's height over the view's) */
    pxPerUnit: uniform(1000),
    screen: uniform(new Vector2(1, 1)),
    /** how long they are (the ground is that far under the top) and how thick */
    length: uniform(2.6),
    thick: uniform(0.02),
    /** the spring back to rest (Hz), how fast a swing dies away, how straight they hold, how much a body drags them */
    spring: uniform(1.1),
    damping: uniform(0.35),
    straight: uniform(0.25),
    friction: uniform(0.5),
    /** the wind: how far it leans them at the top */
    wind: uniform(0.16),
    /** the light they carry: picked up how far past a body, how much, how long it stays */
    reach: uniform(0.55),
    carry: uniform(1),
    afterglow: uniform(0.9),
    /** their cut ends: how bright with what they carry, and the moon's glint in them */
    tip: uniform(1),
    sparkle: uniform(0.5),
    /** glass: its tint, and how dark it gets down in the field */
    glass: uniform(new Vector3(0.5, 0.82, 1.0)),
    deep: uniform(new Vector3(0.3, 0.14, 0.75)),
    density: uniform(1.3),
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
  };

  // the wind: gusts going along x, a whole number of them a lap's distance and a lap's time
  const windAt = (x: any, z: any): any => {
    const kx = Math.max(1, Math.round(shape.lap / 11));
    const kt = Math.max(1, Math.round(shape.seconds / 4.5));
    const ph = x
      .mul((2 * Math.PI * kx) / shape.lap)
      .sub(env.time.mul((2 * Math.PI * kt) / shape.seconds))
      .add(z.mul(0.31));
    const ph2 = x
      .mul((2 * Math.PI * kx * 3) / shape.lap)
      .sub(env.time.mul((2 * Math.PI * kt * 2) / shape.seconds))
      .sub(z.mul(0.53));
    const g = sin(ph).mul(0.6).add(sin(ph2).mul(0.25)).mul(0.5).add(0.5);
    return vec3(0.94, 0, 0.34).mul(u.wind.mul(g.mul(0.8).add(0.35)));
  };

  // ---- guides
  const gs = shape.lap / Math.round(shape.lap / 0.16);
  const GX = Math.ceil((shape.back + shape.front + 6) / gs);
  const gz0 = -7.5;
  const GZ = Math.ceil(16 / gs);
  const G = GX * GZ;
  const gPos = instancedArray(G * N, "vec4");
  const gPrev = instancedArray(G * N, "vec4");
  const gDisp = instancedArray(G * N, "vec4");
  const litInit = new Float32Array(G * 4);
  for (let i = 0; i < G; i++) litInit[i * 4 + 3] = -1e7;
  const gLit = instancedArray(litInit, "vec4"); // the light it carries, and the world column it holds now
  const gFirst = () => floor(u.eyeX.sub(shape.back + 3).div(gs));

  const guides = Fn(() => {
    const idx = instanceIndex;
    const i = float(idx.mod(uint(GX)));
    const j = float(idx.div(uint(GX)));
    const c0 = gFirst();
    const c = c0.add(fmod(i.sub(c0), GX));
    const x = c.sub(u.origin.div(gs).round()).add(0.5).mul(gs);
    const z = j.add(0.5).mul(gs).add(gz0);
    const L = u.length;
    const ground = heightNode(x, z).sub(L);
    const wind = windAt(x, z);
    const rest = (k: number) => vec3(x, ground.add(L.mul(S(k))), z).add(wind.mul(S(k) * S(k)));
    const lit = gLit.element(idx);
    const fresh = abs(lit.w.sub(c)).lessThan(0.5);
    const base = idx.mul(uint(N));
    const ps: any[] = [];
    const qs: any[] = [];
    for (let k = 0; k < N; k++) {
      ps.push(select(fresh, gPos.element(base.add(uint(k))).xyz.add(rest(0)), rest(k)).toVar());
      qs.push(select(fresh, gPrev.element(base.add(uint(k))).xyz.add(rest(0)), rest(k)).toVar());
    }
    const h = u.dt.div(SUB);
    const w0 = u.spring.mul(2 * Math.PI);
    const pull = w0.mul(w0).mul(h).mul(h);
    const keep = exp(w0.mul(u.damping).mul(2).mul(h).negate());
    const seg = L.div(N - 1);
    const sa = hash(uint(fmod(c, Math.round(shape.lap / gs))).add(uint(j).mul(uint(7919)))).mul(Math.PI * 2);
    const side = vec3(cos(sa), 0, sin(sa));
    for (let sub = 0; sub < SUB; sub++) {
      ps[0].assign(rest(0));
      for (let k = 1; k < N; k++) {
        const v = ps[k].sub(qs[k]).mul(keep);
        qs[k].assign(ps[k]);
        ps[k].addAssign(v.add(rest(k).sub(ps[k]).mul(pull)));
      }
      for (let it = 0; it < 2; it++) {
        for (let k = 1; k < N; k++) {
          if (k >= 2) {
            const on = ps[k - 1].add(normalize(ps[k - 1].sub(ps[k - 2])).mul(seg));
            ps[k].assign(mix(ps[k], on, u.straight));
          }
          const e = ps[k].sub(ps[k - 1]);
          ps[k].assign(ps[k - 1].add(e.div(max(length(e), 1e-5)).mul(seg)));
          for (const [b, at] of u.at.entries()) {
            // (pushed out along the body's normal, leaning a little to a side of its own: a fibre right under a
            // body falls the same way every time, so a small difference never becomes a different side)
            const d0 = ps[k].sub(at.xyz);
            const dl = length(d0);
            const dir = normalize(d0.add(side.mul(at.w.mul(0.12))));
            const out = at.xyz.add(dir.mul(at.w)).add(u.moving[b].xyz.mul(h).mul(u.friction));
            ps[k].assign(select(dl.lessThan(at.w), out, ps[k]));
          }
          ps[k].y.assign(max(ps[k].y, ground.add(0.02)));
        }
      }
    }
    // the light it picks up: a body's glow, when it is near any of it
    const inject = vec3(0).toVar();
    for (const [b, at] of u.at.entries()) {
      let dmin: any = length(ps[1].sub(at.xyz));
      for (let k = 2; k < N; k++) dmin = min(dmin, length(ps[k].sub(at.xyz)));
      inject.addAssign(light.emitColour[b].mul(smoothstep(at.w.add(u.reach), at.w.mul(0.85), dmin)));
    }
    const was = select(fresh, lit.xyz, vec3(0));
    const fading = was.mul(exp(u.dt.div(u.afterglow).negate()));
    const rising = mix(was, inject, float(1).sub(exp(u.dt.mul(-10))));
    lit.assign(vec4(max(fading, rising), c));
    for (let k = 0; k < N; k++) {
      gPos.element(base.add(uint(k))).assign(vec4(ps[k].sub(rest(0)), 0));
      gPrev.element(base.add(uint(k))).assign(vec4(qs[k].sub(rest(0)), 0));
      gDisp.element(base.add(uint(k))).assign(vec4(ps[k].sub(rest(k)), 0));
    }
  })().compute(G);

  // ---- strands
  const rs = shape.lap / Math.round(shape.lap / (shape.spacing ?? 0.07));
  const sPerLap = Math.round(shape.lap / rs);
  const SX = Math.ceil((shape.back + shape.front) / rs);
  const sz0 = shape.zMin - 2;
  const SZ = Math.ceil((shape.zMax - shape.zMin + 4) / rs);
  const STRANDS = SX * SZ;
  const sPos = instancedArray(STRANDS * N, "vec4");
  const sInfo = instancedArray(STRANDS, "vec4"); // the light it carries, its thickness (0: not drawn)
  const sTip = instancedArray(STRANDS, "vec4"); // its cut end's glint: colour, and how bright
  const sPosR = storage(sPos.value, "vec4", STRANDS * N).toReadOnly();
  const sInfoR = storage(sInfo.value, "vec4", STRANDS).toReadOnly();
  const sTipR = storage(sTip.value, "vec4", STRANDS).toReadOnly();
  const gDispR = storage(gDisp.value, "vec4", G * N).toReadOnly();
  const gLitR = storage(gLit.value, "vec4", G).toReadOnly();

  const strands = Fn(() => {
    const idx = instanceIndex;
    const ix = float(idx.mod(uint(SX)));
    const iz = float(idx.div(uint(SX)));
    const c0 = floor(u.eyeX.sub(shape.back).div(rs));
    const c = c0.add(fmod(ix.sub(c0), SX));
    const id = uint(fmod(c, sPerLap)).add(uint(iz).mul(uint(sPerLap)));
    const x = c.sub(u.origin.div(rs).round()).add(hash(id)).mul(rs);
    const z = iz.add(hash(id.add(uint(7919 * 13)))).mul(rs).add(sz0);
    const h1 = hash(id.add(uint(104729)));
    const h2 = hash(id.add(uint(1299709)));
    const h3 = hash(id.add(uint(15485863)));
    const h4 = hash(id.add(uint(2750159)));
    const L = u.length.mul(h1.mul(0.3).add(0.82));
    const ground = heightNode(x, z).sub(u.length);
    const a = h2.mul(Math.PI * 2);
    const lean = vec3(cos(a), 0, sin(a)).mul(h3.mul(h3).mul(0.5).add(0.06)).mul(u.length.div(2.6));
    const wind = windAt(x, z);
    // the four guides round it
    const fx = x.div(gs).sub(0.5);
    const fz = z.sub(gz0).div(gs).sub(0.5);
    const gx = floor(fx);
    const gz = floor(fz);
    const tx = fx.sub(gx);
    const tz = fz.sub(gz);
    const corner = (cx: any, cz: any) => {
      const inRows = cz.greaterThanEqual(0).and(cz.lessThan(GZ));
      const slot = uint(min(max(cz, 0), GZ - 1).mul(GX).add(fmod(cx, GX)));
      const held = abs(gLitR.element(slot).w.sub(cx)).lessThan(0.5);
      return { slot, w: select(inRows.and(held), float(1), float(0)) };
    };
    const g00 = corner(gx, gz);
    const g10 = corner(gx.add(1), gz);
    const g01 = corner(gx, gz.add(1));
    const g11 = corner(gx.add(1), gz.add(1));
    const w00 = float(1).sub(tx).mul(float(1).sub(tz)).mul(g00.w);
    const w10 = tx.mul(float(1).sub(tz)).mul(g10.w);
    const w01 = float(1).sub(tx).mul(tz).mul(g01.w);
    const w11 = tx.mul(tz).mul(g11.w);
    const blend = (read: (slot: any) => any) =>
      read(g00.slot).mul(w00).add(read(g10.slot).mul(w10)).add(read(g01.slot).mul(w01)).add(read(g11.slot).mul(w11));
    const ps: any[] = [];
    for (let k = 0; k < N; k++) {
      const s = S(k);
      const d = blend((slot) => gDispR.element(slot.mul(uint(N)).add(uint(k))).xyz);
      const p = vec3(x, ground.add(L.mul(s)), z)
        .add(lean.mul(s * s))
        .add(wind.mul(s * s))
        .add(d)
        .toVar();
      ps.push(p);
    }
    const seg = L.div(N - 1);
    for (let k = 1; k < N; k++) {
      const e = ps[k].sub(ps[k - 1]);
      ps[k].assign(ps[k - 1].add(e.div(max(length(e), 1e-5)).mul(seg)));
      for (const at of u.at) {
        const d = ps[k].sub(at.xyz);
        const dl = length(d);
        ps[k].assign(select(dl.lessThan(at.w), at.xyz.add(d.div(max(dl, 1e-4)).mul(at.w)), ps[k]));
      }
    }
    // in view? (round its middle, generously)
    const mid = ps[0].add(ps[N - 1]).mul(0.5);
    const clip: any = u.viewProj.mul(vec4(mid.add(vec3(u.origin, 0, 0)), 1));
    const rad = L.mul(0.6).add(0.3);
    const m = rad.mul(3);
    const seen = clip.w
      .greaterThan(rad.negate())
      .and(abs(clip.x).lessThan(clip.w.add(m)))
      .and(abs(clip.y).lessThan(clip.w.add(m)));
    const carried = blend((slot) => gLitR.element(slot).xyz)
      .mul(u.carry)
      .mul(pow(h4, 3).mul(2.2).add(0.35));
    const thick = u.thick.mul(h4.mul(0.9).add(0.55));
    sInfo.element(idx).assign(vec4(carried, select(seen, thick, float(0))));
    const base = idx.mul(uint(N));
    for (let k = 0; k < N; k++) sPos.element(base.add(uint(k))).assign(vec4(ps[k], 0));
    // its cut end: what it carries, and the moon in the cut face (only some are cut clean)
    const T = normalize(ps[N - 1].sub(ps[N - 2]));
    const V = normalize(u.eye.sub(ps[N - 1]));
    const H = normalize(light.moon.add(V));
    const clean = smoothstep(0.85, 1.0, hash(id.add(uint(48611))));
    const glint = light.moonColour.mul(pow(max(dot(H, T), 0), 600).mul(clean).mul(u.sparkle).mul(30));
    const tipLight = carried.mul(u.tip).mul(2.5).add(glint);
    const e = tipLight.x.add(tipLight.y).add(tipLight.z).add(1e-6);
    sTip.element(idx).assign(vec4(tipLight.div(e), select(seen, e, float(0))));
  })().compute(STRANDS);

  // ---- the ribbons
  const geometry = new InstancedBufferGeometry();
  {
    const corners: number[] = [];
    const index: number[] = [];
    for (let m = 0; m < N; m++) corners.push(m, -1, 0, m, 1, 0);
    for (let m = 0; m < N - 1; m++) {
      const a = m * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(corners), 3));
    geometry.setIndex(index);
    geometry.instanceCount = STRANDS;
  }
  const material = new MeshBasicNodeMaterial();
  {
    const mIdx = uint(positionGeometry.x);
    const side = positionGeometry.y;
    const info = sInfoR.element(instanceIndex);
    const base = instanceIndex.mul(uint(N));
    const p = sPosR.element(base.add(mIdx)).xyz.add(vec3(u.origin, 0, 0));
    const pa = sPosR.element(base.add(uint(max(float(mIdx).sub(1), 0)))).xyz;
    const pb = sPosR.element(base.add(uint(min(float(mIdx).add(1), N - 1)))).xyz;
    const T = normalize(pb.sub(pa));
    const s = float(mIdx).div(N - 1);
    const viewProj = cameraProjectionMatrix.mul(cameraViewMatrix);
    const clip: any = viewProj.mul(vec4(p, 1));
    const clipN: any = viewProj.mul(vec4(p.add(T.mul(0.05)), 1));
    const dir = clipN.xy.div(clipN.w).sub(clip.xy.div(clip.w)).mul(u.screen);
    const dl = length(dir);
    const along = select(dl.greaterThan(1e-6), dir.div(dl), vec2(0, 1));
    const perp = vec2(along.y.negate(), along.x);
    const thickAt = info.w.mul(float(1).sub(s.mul(0.2)));
    const wPx = thickAt.mul(u.pxPerUnit).div(max(clip.w, 0.05));
    const half = max(wPx, 1).mul(0.5).add(0.5);
    const shifted = clip.xy.add(perp.mul(side).mul(half).mul(2).div(u.screen).mul(clip.w));
    material.vertexNode = select(info.w.greaterThan(0).and(clip.w.greaterThan(0.05)), vec4(shifted, clip.z, clip.w), vec4(0, 0, 2, 1));
    const vP: any = varying(p);
    const vT: any = varying(T);
    const vS: any = varying(s);
    const vAcross: any = varying(side.mul(half));
    const vWide: any = varying(wPx);
    const vLit: any = varying(info.xyz);

    // shading: a glass thread
    const P = vP;
    const Tn: any = normalize(vT);
    const V = normalize(cameraPosition.sub(P));
    const Vp: any = normalize(V.sub(Tn.mul(dot(V, Tn))));
    const B = cross(Tn, Vp);
    // across it, as a round thread (seen when it is wide enough)
    const ac = clamp(vAcross.div(max(vWide.mul(0.5), 0.5)), -0.98, 0.98);
    const n = normalize(Vp.mul(sqrt(float(1).sub(ac.mul(ac)))).add(B.mul(ac)));
    const fres = pow(float(1).sub(abs(dot(n, V))), 4).mul(0.85).add(0.05);
    const glass = u.glass;
    // how far down in the field (the light from above gets there less, and bluer)
    const top = heightNode(P.x, P.z);
    const below = max(top.sub(P.y), 0);
    const open = exp(below.mul(u.density).negate());
    const shade = mix(u.deep, vec3(1), open);
    const kk = (l: any, Hv: any, sharp: number) => pow(sqrt(max(float(1).sub(dot(Tn, Hv).mul(dot(Tn, Hv))), 0)), sharp);
    const Lm = light.moon;
    const sinTL = sqrt(max(float(1).sub(dot(Tn, Lm).mul(dot(Tn, Lm))), 0));
    const Hm = normalize(Lm.add(V));
    const T2 = normalize(Tn.sub(n.mul(0.18)));
    const trt = pow(sqrt(max(float(1).sub(dot(T2, Hm).mul(dot(T2, Hm))), 0)), 28);
    const through = pow(max(dot(V.negate(), Lm), 0), 5);
    let c: any = light.moonColour
      .mul(open)
      .mul(glass.mul(sinTL.mul(0.1)).add(kk(Lm, Hm, 140).mul(fres.add(0.25)).mul(1.6)).add(glass.mul(trt).mul(0.5)).add(glass.mul(through).mul(1.4)));
    c = c.add(light.sky.mul(shade).mul(glass.mul(0.3).add(fres.mul(2.2))));
    // the burrowers' light on it (through the field, which takes some of it)
    for (let k = 0; k < light.emitAt.length; k++) {
      const a = light.emitAt[k];
      const Lv = a.xyz.sub(P);
      const d2 = dot(Lv, Lv);
      const d = sqrt(d2);
      const l = Lv.div(d);
      const E = light.emitColour[k].div(d2.add(a.w.mul(a.w))).mul(exp(max(d.sub(a.w), 0).mul(-0.45)));
      const hh = normalize(l.add(V));
      const sinT = sqrt(max(float(1).sub(dot(Tn, l).mul(dot(Tn, l))), 0));
      c = c.add(E.mul(glass.mul(sinT.mul(0.9)).add(kk(l, hh, 60).mul(fres.add(0.2)).mul(2.0)).add(glass.mul(pow(max(dot(V.negate(), l), 0), 4)).mul(1.0))));
    }
    // what it carries: faint along it, more towards the top, bright in the last centimetres
    const cap = smoothstep(0.975, 1.0, vS);
    c = c.add(vLit.mul(pow(vS, 4).mul(0.3).add(0.04).add(cap.mul(u.tip).mul(4))));
    // far off into the night
    const far = length(P.sub(cameraPosition));
    c = mix(light.sky.mul(0.6), c, exp(far.mul(-0.02)));
    material.colorNode = c;
    material.opacityNode = clamp(max(vWide, 1).mul(0.5).add(0.5).sub(abs(vAcross)), 0, 1).mul(min(vWide, 1));
    material.alphaToCoverage = true;
    material.side = DoubleSide;
  }
  const ribbons = new Mesh(geometry, material);
  ribbons.frustumCulled = false;

  const tips = makeGlints({
    count: STRANDS,
    at: (i) => vec4(sPosR.element(i.mul(uint(N)).add(uint(N - 1))).xyz.add(vec3(u.origin, 0, 0)), sTipR.element(i).w),
    colour: (i) => sTipR.element(i).xyz,
    lens,
    sceneViewZ,
    scale: 1,
  });

  // ---- the ground under them: dark, lit by what is down there with it
  const SEG = 0.25;
  const floorW = Math.round((shape.back + shape.front) / SEG) * SEG;
  const floorD = shape.zMax - shape.zMin + 6;
  const plane = new PlaneGeometry(floorW, floorD, Math.round(floorW / SEG), Math.round(floorD / SEG));
  plane.rotateX(-Math.PI / 2);
  const floorX = uniform(0);
  const ground = new MeshBasicNodeMaterial();
  {
    const lx = positionGeometry.x.add(floorX);
    const lz = positionGeometry.z.add((shape.zMin + shape.zMax) / 2);
    const y = heightNode(lx, lz).sub(u.length);
    ground.positionNode = vec3(positionGeometry.x, y, positionGeometry.z);
    const vW: any = varying(vec3(lx, y, lz));
    const albedo = vec3(0.05, 0.05, 0.11);
    let c: any = albedo.mul(light.sky.mul(u.deep).mul(0.6));
    for (let k = 0; k < light.emitAt.length; k++) {
      const a = light.emitAt[k];
      const Lv = a.xyz.sub(vW);
      const d2 = dot(Lv, Lv);
      c = c.add(light.emitColour[k].mul(albedo).mul(max(Lv.y.div(sqrt(d2)), 0)).mul(4).div(d2.add(a.w.mul(a.w))).mul(exp(sqrt(d2).mul(-0.45))));
    }
    // (a little grain)
    c = c.mul(mx_noise_float(vW.mul(9)).mul(0.25).add(0.9));
    ground.colorNode = c;
  }
  const floorMesh = new Mesh(plane, ground);
  floorMesh.frustumCulled = false;
  floorMesh.matrixAutoUpdate = false;

  const held = Array.from({ length: shape.bodies }, () => ({ x: 0, y: -99, z: 0, w: 0, v: new Vector4() }));
  const update = (renderer: WebGPURenderer, dt: number, eyeX: number, camera: any, size: Vector2) => {
    const bodies = held;
    u.dt.value = Math.max(dt, 0);
    u.eyeX.value = eyeX;
    const origin = Math.floor(eyeX / shape.lap) * shape.lap;
    u.origin.value = origin;
    bodies.forEach((b, i) => {
      u.at[i].value.set(b.x - origin, b.y, b.z, b.w);
      u.moving[i].value.copy(b.v);
    });
    camera.updateMatrixWorld();
    u.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.eye.value.copy(camera.position).sub(new Vector3(origin, 0, 0));
    u.screen.value.copy(size);
    u.pxPerUnit.value = size.y / (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180));
    const snapped = Math.round(eyeX / SEG) * SEG;
    floorX.value = snapped;
    floorMesh.matrix.makeTranslation(snapped, 0, 0);
    floorMesh.matrixWorldNeedsUpdate = true;
    if (dt > 0) renderer.compute(guides);
    renderer.compute(strands);
  };

  return {
    u,
    /** a body, in the world (the field takes it into its own coordinates) */
    body: (i: number, at: Vector4, v: Vector4) => {
      held[i].x = at.x;
      held[i].y = at.y;
      held[i].z = at.z;
      held[i].w = at.w;
      held[i].v.copy(v);
    },
    ribbons,
    tips: tips.mesh,
    floor: floorMesh,
    update,
    counts: { guides: G, strands: STRANDS, points: STRANDS * N },
  };
}
