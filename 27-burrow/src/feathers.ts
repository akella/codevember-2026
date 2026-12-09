/**
 * A field of down feathers, as many as the card will take, on the GPU: a layer of them lying under the rolling
 * top of the pile (ground.ts), thickest at the top. The creatures' bodies are spheres that plough through it:
 * a feather they reach is pushed out of them, and if it was near the top it is thrown, with the body's speed and
 * a kick of its own, tumbling. In the air a feather is all drag: it slows to drifting, flutters, and when it
 * comes down onto the pile it lies on top of it.
 *
 * Nothing in the pile touches anything else in it. A feather under the top is never seen, so where it is matters
 * only to whether it is thrown; a thrown one comes to rest on the top, so where bodies have been the pile seems
 * stirred, not emptied. The field is a strip about the eye: what falls behind it is laid down again ahead.
 */
import {
  abs,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  fwidth,
  cameraPosition,
} from "three/tsl";
import {
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "three/webgpu";
import { env } from "./env";
import { height, heightNode } from "./ground";

export type FieldShape = {
  count: number;
  /** how far behind and ahead of the eye's x the strip reaches */
  back: number;
  front: number;
  zMin: number;
  zMax: number;
  /** how many bodies plough it */
  bodies: number;
  /** how deep the layer of feathers goes under the top */
  deep: number;
};

export type FieldLight = { key: any; keyColour: any; sky: any; haze: any };

/** Pastels, most of them white and the palest pink. */
const PALETTE: [number, number, number, number][] = [
  // r, g, b, share
  [1.0, 0.95, 0.96, 0.3],
  [1.0, 0.84, 0.9, 0.3],
  [1.0, 0.72, 0.82, 0.14],
  [1.0, 0.8, 0.72, 0.1],
  [0.88, 0.8, 1.0, 0.1],
  [0.8, 0.9, 1.0, 0.06],
];

const rotX = (v: any, a: any) => vec3(v.x, v.y.mul(cos(a)).sub(v.z.mul(sin(a))), v.y.mul(sin(a)).add(v.z.mul(cos(a))));
const rotY = (v: any, a: any) => vec3(v.x.mul(cos(a)).add(v.z.mul(sin(a))), v.y, v.z.mul(cos(a)).sub(v.x.mul(sin(a))));
const rotZ = (v: any, a: any) => vec3(v.x.mul(cos(a)).sub(v.y.mul(sin(a))), v.x.mul(sin(a)).add(v.y.mul(cos(a))), v.z);

export function createFeathers(shape: FieldShape, light: FieldLight) {
  const N = shape.count;
  const span = shape.back + shape.front;
  const rnd = (() => {
    let s = 12345;
    return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  })();
  const pos0 = new Float32Array(N * 4);
  const ang0 = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const x = -shape.back + rnd() * span;
    const z = shape.zMin + rnd() * (shape.zMax - shape.zMin);
    const depth = shape.deep * rnd() ** 2.2;
    pos0.set([x, height(x, z) - depth, z, 0], i * 4);
    const tilt = 1.1 + depth;
    ang0.set([rnd() * Math.PI * 2, (rnd() - 0.5) * tilt, (rnd() - 0.5) * tilt, depth], i * 4);
  }
  const pos = instancedArray(pos0, "vec4");
  const vel = instancedArray(N, "vec4");
  const ang = instancedArray(ang0, "vec4");
  const spin = instancedArray(N, "vec4");

  const u = {
    dt: uniform(1 / 60),
    time: uniform(0),
    eyeX: uniform(0),
    wind: uniform(new Vector3(-0.4, 0, 0.15)),
    gravity: uniform(9),
    flutter: uniform(5),
    deep: uniform(shape.deep),
    /** how fast the pile closes where it was parted (1/s) */
    heal: uniform(1.5),
    /** each body: where (xyz) and how far it reaches into the pile (w); how it moves (xyz) and how hard it kicks (w) */
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
  };

  const step = Fn(() => {
    const i = instanceIndex;
    const P = pos.element(i);
    const V = vel.element(i);
    const A = ang.element(i);
    const S = spin.element(i);
    const p = P.xyz.toVar();
    const flying = P.w.toVar();
    const v = V.xyz.toVar();
    const a = A.toVar();
    const s = S.xyz.toVar();
    const r1 = hash(i.add(7));
    const r2 = hash(i.add(19));
    const r3 = hash(i.add(31));
    for (let k = 0; k < shape.bodies; k++) {
      const b = u.at[k];
      const m = u.moving[k];
      const d = p.sub(b.xyz);
      const dist = length(d).toVar();
      If(dist.lessThan(b.w), () => {
        const n = d.div(max(dist, 1e-3)).toVar();
        p.assign(b.xyz.add(n.mul(b.w)));
        const top = heightNode(p.x, p.z);
        // pushed aside, it still lies in the pile, not on the air where the body left it
        p.assign(vec3(p.x, min(p.y, top.add(r2.mul(0.07))), p.z));
        // only the top of the pile is thrown, and of that only so much as the body is kicking now
        const chance = min(m.w.div(4), 1).mul(0.8).add(0.08);
        If(p.y.greaterThan(top.sub(0.35)).and(hash(float(i).add(u.time.mul(977).floor())).lessThan(chance)), () => {
          const vn = dot(m.xyz, n);
          const along = m.xyz.sub(n.mul(vn));
          const speed = length(m.xyz);
          const out = max(vn, 0).mul(0.9).add(m.w.mul(r1.mul(0.8).add(0.3)));
          const up = speed.mul(0.2).add(m.w.mul(0.6)).mul(r2.mul(0.9).add(0.4));
          v.assign(n.mul(out).add(along.mul(0.35)).add(vec3(0, up, 0)));
          flying.assign(1);
          s.assign(vec3(r1.sub(0.5), r2.sub(0.5), r3.sub(0.5)).mul(m.w.mul(5).add(5)));
        });
      });
    }
    If(flying.lessThan(0.5), () => {
      // at rest it goes back to its depth in the pile, slowly: where a body went through, the pile closes again
      const want = heightNode(p.x, p.z).sub(a.w);
      p.assign(vec3(p.x, mix(p.y, want, min(u.dt.mul(u.heal), 1)), p.z));
    });
    If(flying.greaterThan(0.5), () => {
      const dt = u.dt;
      v.assign(v.add(vec3(0, u.gravity.mul(dt).negate(), 0)));
      // drag towards the air's own drift: a feather soon falls no faster than about a body a second
      const drag = mix(float(2.2), float(4.2), r3);
      v.assign(v.add(u.wind.sub(v).mul(min(drag.mul(dt), 1))));
      // and flutters: a swing to and fro as it falls
      const f = r2.mul(3).add(3.5);
      const ph = r1.mul(6.283);
      v.assign(
        v.add(
          vec3(cos(u.time.mul(f).add(ph)), 0, sin(u.time.mul(f.mul(0.83)).add(ph.mul(1.7))))
            .mul(u.flutter)
            .mul(dt),
        ),
      );
      p.assign(p.add(v.mul(dt)));
      a.assign(vec4(a.xyz.add(s.mul(dt)), a.w));
      s.assign(s.mul(exp(dt.mul(-1.2))));
      const h = heightNode(p.x, p.z);
      const lift = r2.mul(0.07);
      If(v.y.lessThan(0).and(p.y.lessThan(h.add(lift))), () => {
        // down: on top of the pile (or, if it never got out of it, where it is)
        p.assign(vec3(p.x, select(p.y.greaterThan(h.sub(0.3)), h.add(lift), p.y), p.z));
        flying.assign(0);
        v.assign(vec3(0, 0, 0));
        s.assign(vec3(0, 0, 0));
        a.assign(vec4(a.x, a.y.mul(0.3), a.z.mul(0.3), lift.negate()));
      });
    });
    // fallen behind the strip: laid down again ahead, untouched
    If(p.x.lessThan(u.eyeX.sub(shape.back)), () => {
      const x = p.x.add(span);
      const depth = pow(r3, 2.2).mul(u.deep);
      p.assign(vec3(x, heightNode(x, p.z).sub(depth), p.z));
      flying.assign(0);
      v.assign(vec3(0, 0, 0));
      s.assign(vec3(0, 0, 0));
      a.assign(vec4(a.x, r1.sub(0.5).mul(1.1), r2.sub(0.5).mul(1.1), depth));
    });
    P.assign(vec4(p, flying));
    V.assign(vec4(v, 0));
    A.assign(a);
    S.assign(vec4(s, 0));
  })().compute(N);

  // ---- drawing: a cupped blade per feather, its outline, barbs and downy base in the fragment

  const plane = new PlaneGeometry(1, 1, 2, 5);
  const geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute("position", plane.getAttribute("position"));
  geometry.instanceCount = N;

  const material = new MeshBasicNodeMaterial();
  const i = instanceIndex;
  const P = pos.element(i);
  const A = ang.element(i);
  const r1 = hash(i.add(7));
  const r2 = hash(i.add(19));
  const r3 = hash(i.add(31));
  const r4 = hash(i.add(43));
  const size = mix(float(0.2), float(0.36), r1);
  const wide = mix(float(0.3), float(0.44), r2);
  const across = positionGeometry.x.mul(2);
  const along = positionGeometry.y.add(0.5);
  const fly = P.w;
  const ph = r1.mul(6.283);
  const fr = r2.mul(3).add(3.5);
  // cupped: its ends rise; in the air it flexes
  const cup = mix(float(0.1), float(0.8), r3).add(sin(env.time.mul(11).add(ph)).mul(0.25).mul(fly));
  const arch = mix(float(0.02), float(0.12), r4);
  const lc = along.sub(0.5);
  const local = vec3(
    across.mul(size).mul(wide).mul(0.5),
    lc.mul(lc).mul(size).mul(cup).add(across.mul(across).mul(arch).mul(size)),
    lc.mul(size),
  );
  const nLocal = normalize(vec3(across.mul(arch).mul(-4).div(wide), 1, lc.mul(cup).mul(-2)));
  const pitch = A.y.add(sin(env.time.mul(fr).add(ph)).mul(0.6).mul(fly));
  const roll = A.z.add(cos(env.time.mul(fr.mul(0.8)).add(ph)).mul(0.5).mul(fly));
  const turn = (q: any) => rotY(rotX(rotZ(q, roll), pitch), A.x);
  const world = P.xyz.add(turn(local));
  material.positionNode = world;
  const vW = varying(world, "vFW");
  const vN = varying(turn(nLocal), "vFN");
  const vUV = varying(vec2(across, along), "vFUV");
  const vId = varying(vec4(r1, r2, r3, r4), "vFId");

  // the shape
  const uu = abs(vUV.x);
  const t = vUV.y;
  // blade: an oval from a short bare quill to a round tip
  const blade = sqrt(max(float(1).sub(pow(t.sub(0.52).div(0.47), 2)), 0));
  const quill = float(0.07).mul(float(1).sub(smoothstep(0.0, 0.12, t)));
  // barbs slant towards the tip; each its own length, so the edge is ragged, and here and there the vane parts
  const b = t.mul(26).sub(uu.mul(7));
  const cell = floor(b);
  const fray = hash(cell.add(vId.x.mul(97))).mul(mix(float(0.2), float(0.6), smoothstep(0.55, 0.05, t)));
  const parted = smoothstep(0.7, 0.8, hash(cell.mul(1.7).add(vId.y.mul(53))))
    .mul(smoothstep(0.35, 0.1, abs(fract(b).sub(0.5))))
    .mul(smoothstep(0.35, 0.8, uu));
  const edge = max(blade.sub(fray), quill).sub(uu);
  const fw = max(fwidth(edge), 1e-4);
  const downy = smoothstep(0.5, 0.05, t); // the fluffy base is thin, half seen through
  const alpha = smoothstep(fw.negate(), fw, edge)
    .mul(float(1).sub(parted))
    .mul(mix(float(1), float(0.4), downy))
    // between the barbs, a little light through
    .mul(mix(float(0.7), float(1), smoothstep(0.1, 0.35, abs(fract(b.mul(2)).sub(0.5)))).add(float(1).sub(smoothstep(0.03, 0.06, uu))).min(1));
  material.opacityNode = alpha;
  material.alphaTest = 0.5;
  material.alphaToCoverage = true;
  material.side = DoubleSide;

  // colour: one of the pastels, the shaft a touch brighter, the barbs faintly lined
  let albedo: any = vec3(PALETTE[0][0], PALETTE[0][1], PALETTE[0][2]);
  let acc = PALETTE[0][3];
  for (const [r, g, bb, share] of PALETTE.slice(1)) {
    albedo = select(vId.z.greaterThan(acc), vec3(r, g, bb), albedo);
    acc += share;
  }
  const shaft = float(1).sub(smoothstep(0.015, 0.045, uu)).mul(smoothstep(0.02, 0.1, t)).mul(smoothstep(0.95, 0.8, t));
  const lines = smoothstep(0.2, 0.5, abs(fract(b.mul(2)).sub(0.5)));
  albedo = albedo.mul(mix(float(0.86), float(1), lines)).mul(float(1).add(shaft.mul(0.12)));

  // light: the haze from above, the key wrapped round, the key through the feather from behind; darker and pinker
  // down in the pile; the bodies' shadows and their shade
  const toEye = normalize(cameraPosition.sub(vW));
  const n0 = normalize(vN);
  const n = select(dot(n0, toEye).greaterThan(0), n0, n0.negate());
  const key = light.key;
  // thin: what lights one side comes through to the other, warmer
  const front = max(dot(n, key).mul(0.8).add(0.2), 0);
  const through = max(dot(n, key).negate(), 0).mul(0.6);
  const under = heightNode(vW.x, vW.z).sub(vW.y);
  const buried = smoothstep(-0.02, 0.5, under);
  let open: any = float(1).sub(buried.mul(0.62));
  let lit: any = float(1).sub(buried.mul(0.85));
  for (let k = 0; k < shape.bodies; k++) {
    const c = u.at[k];
    const r = c.w.mul(0.85);
    const tw = c.xyz.sub(vW);
    const tk = dot(tw, key);
    const perp = length(tw.sub(key.mul(tk)));
    const shadow = float(1)
      .sub(smoothstep(r.mul(0.5), r.mul(1.05).add(tk.mul(0.15)), perp))
      .mul(smoothstep(0, 0.4, tk));
    lit = lit.mul(float(1).sub(shadow.mul(0.72)));
    open = open.mul(float(1).sub(smoothstep(r.mul(2.3), r.mul(0.9), length(tw)).mul(0.4)));
  }
  const tint = mix(vec3(1, 1, 1), vec3(1, 0.78, 0.86), buried);
  const hemi = mix(float(0.75), float(1.0), n.y.mul(0.5).add(0.5));
  let colour: any = albedo
    .mul(tint)
    .mul(0.66)
    .mul(light.sky.mul(hemi).mul(open).add(light.keyColour.mul(front.add(through)).mul(lit).mul(open.mul(0.5).add(0.5))));
  const dist = length(cameraPosition.sub(vW));
  colour = mix(colour, light.haze, smoothstep(18, 42, dist).mul(0.8));
  material.colorNode = colour;

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;

  // under the feathers, so the gaps between them show feather-coloured shade and never the sky
  const bed = (() => {
    const g = new PlaneGeometry(span + 8, shape.zMax - shape.zMin + 4, 160, 40);
    const m = new MeshBasicNodeMaterial();
    const x = positionGeometry.x.add(u.eyeX).add((shape.front - shape.back) / 2);
    const z = positionGeometry.y.negate().add((shape.zMin + shape.zMax) / 2);
    const y = heightNode(x, z).sub(0.3);
    const w = vec3(x, y, z);
    m.positionNode = w;
    const vw = varying(w, "vBedW");
    const d = length(cameraPosition.sub(vw));
    // the pile's insides: feathers in their own shade, a little mottled
    const mottle = hash(floor(vec2(x, z).mul(9)).dot(vec2(1, 113))).mul(0.12).add(0.88);
    m.colorNode = mix(vec3(1.0, 0.76, 0.86).mul(light.sky.add(light.keyColour.mul(0.25))).mul(0.6).mul(mottle), light.haze, smoothstep(18, 42, d).mul(0.8));
    const bedMesh = new Mesh(g, m);
    bedMesh.frustumCulled = false;
    return bedMesh;
  })();

  let started = false;
  const update = (renderer: WebGPURenderer, dt: number, time: number, eyeX: number) => {
    u.dt.value = Math.min(dt, 1 / 30);
    u.time.value = time;
    u.eyeX.value = eyeX;
    started = true;
    renderer.compute(step);
  };
  return { mesh, bed, update, uniforms: u, get started() { return started; } };
}
