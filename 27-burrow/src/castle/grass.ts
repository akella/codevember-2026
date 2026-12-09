import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
} from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cameraViewMatrix,
  cos,
  cross,
  faceDirection,
  float,
  floor,
  hash,
  instanceIndex,
  instancedArray,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { LOOP_SECONDS, NOISE_TILE, WIND_TILES_PER_LOOP } from "./config";
import { U, noiseNode, type N } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";
import { fieldTSL, roadTSL } from "./fields";
import { compactDraw } from "./compact";

export type GrassLOD = {
  count: number; // blades per side of the lattice
  size: number; // lattice extent in metres (must divide LOOP_LENGTH)
  segments: number;
  height: [number, number];
  width: [number, number];
  fadeIn: [number, number]; // distance where blades grow in
  fadeOut: [number, number]; // distance where blades shrink away
  center: N; // vec2 uniform – lattice wraps around this point
  flowers: boolean;
};

const WIND_DIR = (() => {
  const [x, z] = WIND_TILES_PER_LOOP;
  const l = Math.hypot(x, z);
  return [x / l, z / l];
})();

function bladeGeometry(segments: number) {
  const pos: number[] = [];
  for (let r = 0; r < segments; r++) {
    const t = r / segments;
    pos.push(-1, t, 0, 1, t, 0);
  }
  pos.push(0, 1, 0);
  const idx: number[] = [];
  for (let r = 0; r < segments - 1; r++) {
    const a = r * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const a = (segments - 1) * 2;
  idx.push(a, a + 1, a + 2);
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
}

/** Shared blade placement – also used by the flower layer. */
export const bladeRoot = (o: { count: number; size: number; center: N; seed: number }) => {
  const i = instanceIndex;
  const ix = i.mod(o.count).toFloat();
  const iz = i.div(o.count).toFloat();
  const r1 = hash(i.mul(8).add(o.seed));
  const r2 = hash(i.mul(8).add(o.seed + 1));
  const spacing = o.size / o.count;
  const base = vec2(ix.add(r1), iz.add(r2)).mul(spacing);
  // nearest periodic image of `base` around the centre point
  const k = floor(o.center.sub(base).div(o.size).add(0.5));
  return base.add(k.mul(o.size));
};

export function createGrass(o: GrassLOD) {
  const geo = bladeGeometry(o.segments);
  geo.instanceCount = o.count * o.count;

  const mat = new StylizedMaterial(
    { wrap: 0.45, translucency: 0.5, translucencyPower: 2.5, ambient: 0.95 },
    { side: DoubleSide },
  );

  const vT = varyingProperty("float", "vBladeT");
  const vVar = varyingProperty("vec4", "vBladeVar"); // clump, dry, gust, flower
  const vN = varyingProperty("vec3", "vBladeN");

  // ----- per blade, once per frame (compute): placement, culling, shape and wind. The vertex
  // shader only bends the blade along the stored spine.
  const count = o.count * o.count;
  const recA = instancedArray(count, "vec4"); // root.xyz, height (-1: not drawn)
  const recB = instancedArray(count, "vec4"); // blade facing dir.xz, width, bend angle
  const recC = instancedArray(count, "vec4"); // lean dir.xz, colour vars (clump, dry)
  const recD = instancedArray(count, "vec2"); // colour vars (gust, wheat)
  const draw = compactDraw(geo);
  const update = Fn(() => {
    const i = instanceIndex;
    const rnd = (k: number) => hash(i.mul(8).add(k));
    const xz = bladeRoot({ count: o.count, size: o.size, center: o.center, seed: 0 });
    const toCam = U.camPos.xz.sub(xz);
    const dist = toCam.length();

    const fade = smoothstep(o.fadeIn[0], o.fadeIn[1], dist).mul(float(1).sub(smoothstep(o.fadeOut[0], o.fadeOut[1], dist)));
    const inBand = fade.greaterThan(0.001);
    // cheap tests first: no terrain lookup for blades outside the band or the view
    const clip0 = U.viewProj.mul(vec4(xz.x, U.camPos.y.sub(1.5), xz.y, 1));
    const margin0 = clip0.w.mul(0.2).add(2.5);
    const roughlyVisible = inBand.and(clip0.w.greaterThan(-2)).and(abs(clip0.x).lessThan(clip0.w.add(margin0)));
    If(roughlyVisible, () => {
      const t = terrainTSL(xz.x, xz.y, dist);
      const root = vec3(xz.x, t.x, xz.y);
      // --- frustum test on the blade root (main camera, not shadow camera)
      const clip = U.viewProj.mul(vec4(root.add(vec3(0, 0.3, 0)), 1));
      const margin = clip.w.mul(0.12).add(0.8);
      const visible = clip.w
        .greaterThan(-1.0)
        .and(abs(clip.x).lessThan(clip.w.add(margin)))
        .and(abs(clip.y).lessThan(clip.w.add(margin)));
      If(visible, () => {
        // --- per-blade parameters
        const clump = noiseNode(xz.div(NOISE_TILE), 0);
        const big = noiseNode(xz.div(NOISE_TILE * 4), 0);
        // what grows here: road (bare ruts, grassy crown), sunflower rows (sparse
        // short weeds), wheat (tall golden stalks) or meadow
        const road = roadTSL(xz.x, xz.y);
        const fld = fieldTSL(xz.x, xz.y);
        const roadH = mix(float(1), road.y.mul(0.32), road.x);
        const fieldH = fld.z.add(fld.x.mul(0.35)).add(fld.y.mul(2.1));
        const h = mix(o.height[0], o.height[1], rnd(2))
          .mul(clump.r.mul(0.9).add(0.5))
          .mul(big.g.mul(0.5).add(0.75))
          .mul(roadH)
          .mul(fieldH)
          .mul(fade);
        const w = mix(o.width[0], o.width[1], rnd(3)).mul(fade.mul(0.6).add(0.4));
        // --- orientation: random yaw, biased to face the camera
        const yaw = rnd(4).mul(Math.PI * 2);
        const rdir = vec2(cos(yaw), sin(yaw));
        const camN = normalize(toCam.add(vec2(0.0001, 0)));
        const perp = vec2(camN.y.negate(), camN.x);
        const perpS = perp.mul(rdir.dot(perp).sign());
        const wdir2 = normalize(mix(rdir, perpS, 0.45));
        // --- wind
        const windDir = vec2(WIND_DIR[0], WIND_DIR[1]);
        const g = noiseNode(xz.add(U.wind).div(NOISE_TILE), 0);
        const gust = smoothstep(0.3, 0.85, g.r).mul(0.75).add(g.g.mul(0.25));
        const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
        const wave = xz.dot(windDir).mul(0.45);
        const sway = sin(T.mul(30).sub(wave).add(rnd(5).mul(1.5))).mul(0.1);
        const flutter = sin(T.mul(67).add(rnd(6).mul(6.28))).mul(0.05);
        const leanBase = rnd(7).mul(0.35).add(0.08);
        const lyaw = rnd(1).mul(Math.PI * 2);
        const lean = vec2(cos(lyaw), sin(lyaw))
          .mul(leanBase)
          .add(windDir.mul(gust.mul(0.95).add(0.12).add(sway)))
          .add(perp.mul(flutter));
        const a = min(lean.length(), 1.35);
        const ldir = lean.div(max(lean.length(), 0.0001));
        const slot = draw.claim();
        recA.element(slot).assign(vec4(root as N, h));
        recB.element(slot).assign(vec4(wdir2, w, a));
        recC.element(slot).assign(vec4(ldir, clump.g.mul(0.6).add(big.r.mul(0.6)).sub(0.1), rnd(10)));
        recD.element(slot).assign(vec2(gust, fld.y));
      });
    });
  })().compute(count);

  mat.positionNode = worldPosition(() => {
    const out = vec3(0).toVar();
    const A = recA.toAttribute();
    const B = recB.toAttribute();
    const C = recC.toAttribute();
    const D = recD.toAttribute();
    const root = A.xyz;
    const h = A.w;
    out.assign(root);
    vT.assign(0);
    vN.assign(vec3(0, 1, 0));
    vVar.assign(vec4(0));

    If(h.greaterThan(0), () => {
      const wdir = vec3(B.x, 0, B.y);
      const w = B.z;
      const a = B.w;
      const hor = vec3(C.x, 0, C.y);
      // --- quadratic bezier spine
      const p0 = root;
      const p1 = root.add(vec3(0, h.mul(0.55).mul(cos(a.mul(0.5))), 0)).add(hor.mul(h.mul(0.12).mul(sin(a))));
      const p2 = root.add(vec3(0, cos(a), 0).mul(h)).add(hor.mul(sin(a).mul(h)));
      const tt = positionLocal.y;
      const side = positionLocal.x;
      const it = float(1).sub(tt);
      const spine = p0.mul(it.mul(it)).add(p1.mul(it.mul(tt).mul(2))).add(p2.mul(tt.mul(tt)));
      const tangent = p1.sub(p0).mul(it.mul(2)).add(p2.sub(p1).mul(tt.mul(2)));
      const taper = it.pow(0.65);
      const pos = spine.add(wdir.mul(side.mul(w).mul(taper)));
      const n = normalize(cross(wdir, normalize(tangent)));
      const nRound = normalize(n.add(wdir.mul(side.mul(0.55))));
      out.assign(pos);
      vT.assign(tt);
      vN.assign(nRound);
      vVar.assign(vec4(C.z, C.w, D.x, D.y));
    });

    return vec3(out.x, out.y.sub(curvature(out)), out.z);
  });

  mat.normalNode = Fn(() => {
    const n = normalize(mix(vN.mul(faceDirection), vec3(0, 1, 0), 0.35));
    return cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  })();

  mat.colorNode = Fn(() => {
    const t = vT;
    const v = vVar;
    const base = vec3(0.012, 0.07, 0.004);
    const mid = mix(vec3(0.04, 0.22, 0.012), vec3(0.08, 0.27, 0.025), v.x.clamp());
    const tipA = vec3(0.17, 0.44, 0.035); // fresh green
    const tipB = vec3(0.34, 0.52, 0.05); // sunlit, a touch yellower
    const tip = mix(tipA, tipB, v.x.clamp());
    const c = mix(base, mid, smoothstep(0.0, 0.45, t)).toVar();
    c.assign(mix(c, tip, smoothstep(0.35, 1.0, t)));
    // a few dry tips
    const dry = v.y.greaterThan(0.93).select(1, 0);
    c.assign(mix(c, vec3(0.55, 0.5, 0.16), smoothstep(0.55, 1, t).mul(dry)));
    // wheat: golden stalks with pale ears
    const wheat = mix(vec3(0.26, 0.16, 0.03), vec3(0.72, 0.5, 0.1), smoothstep(0.1, 0.9, t));
    c.assign(mix(c, wheat.mul(v.y.mul(0.25).add(0.85)), v.w));
    // gusts bend blades and flash their lighter undersides
    c.mulAssign(v.z.mul(t).mul(0.35).add(1));
    return vec4(c, 1);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = "grass";
  mesh.userData.compute = [draw.reset, update];
  return mesh;
}
