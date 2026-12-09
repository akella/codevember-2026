import { BufferAttribute, BufferGeometry, Color, DataTexture, DataUtils, DoubleSide, HalfFloatType, Mesh, NearestFilter, RGBAFormat, UnsignedByteType } from "three/webgpu";
import {
  Fn,
  cameraViewMatrix,
  cos,
  sin,
  faceDirection,
  float,
  floor,
  fract,
  int,
  ivec2,
  mix,
  mod,
  modelWorldMatrix,
  positionPrevious,
  smoothstep,
  textureLoad,
  uniform,
  uv,
  varyingProperty,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import { LOOP_SECONDS } from "./config";
import type { N } from "./globals";
import { StylizedMaterial } from "./lighting";

/**
 * Baked cloth (Blender cloth sim → vertex animation texture). Every vertex's position and
 * normal for every frame of one seamless period live in two textures (x = vertex, y = frame);
 * the vertex shader fetches the two frames around the playhead and blends them. Positions are
 * in the rider's body space (+y up, −z forward), exactly as the sim saw the posed body.
 *
 *   <base>.json  {nVerts, nFrames, nNormalFrames, period, posMin/Max, offsets, objects, …}
 *   <base>.bin   gzip: indices u16 | uv f32×2 | pos u16 deltas (byte planes) | nrm int8 deltas
 *                (format: tools/pack_cloth.py)
 */
export type ClothColors = { outer: string; inner: string; scarf: string; stripe: string };
export const DEFAULT_COLORS: ClothColors = { outer: "#a8382c", inner: "#d9a441", scarf: "#1c1b1e", stripe: "#a8382c" }; // red cloak, black scarf

export async function loadClothVat(base: string) {
  const meta = await (await fetch(`${base}.json`)).json();
  const { nVerts: nV, nFrames: nF, nNormalFrames: nFN, period, nIndices, offsets, posMin, posMax } = meta;
  // one gzip stream (see tools/pack_cloth.py), unpacked natively; the host's own encoding is irrelevant
  const res = await fetch(`${base}.bin`);
  const buf = await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const index = new Uint16Array(buf, offsets.index, nIndices);
  const uvs = new Float32Array(buf, offsets.uv, nV * 2);

  // positions: undo the per-frame deltas (u16, wrapping) and the quantisation → half floats
  const n3 = nV * 3;
  const lo8 = new Uint8Array(buf, offsets.pos, nF * n3);
  const hi8 = new Uint8Array(buf, offsets.pos + nF * n3, nF * n3);
  const pos = new Uint16Array(nV * nF * 4);
  const p0 = new Float32Array(nV * 3); // frame 0 as the base attribute (bounds + vertex count)
  const acc = new Uint16Array(n3);
  const scale = [0, 1, 2].map((k) => (posMax[k] - posMin[k]) / 65535);
  for (let f = 0, j = 0; f < nF; f++)
    for (let v = 0; v < nV; v++)
      for (let k = 0; k < 3; k++, j++) {
        const a = j % n3;
        acc[a] += lo8[j] | (hi8[j] << 8); // Uint16Array arithmetic wraps like the encoder's int16
        const x = posMin[k] + acc[a] * scale[k];
        pos[(f * nV + v) * 4 + k] = DataUtils.toHalfFloat(x);
        if (f === 0) p0[v * 3 + k] = x;
      }
  // normals + fold: per-frame int8 deltas, at nFN frames per period
  const dn = new Int8Array(buf, offsets.nrm, nFN * nV * 4);
  const nrm = new Uint8Array(nFN * nV * 4);
  for (let j = 0, m = nV * 4; j < dn.length; j++) nrm[j] = (j < m ? 0 : nrm[j - m]) + dn[j];

  const tex = (data: Uint16Array | Uint8Array, h: number, type: number) => {
    const t = new DataTexture(data, nV, h, RGBAFormat, type as never);
    t.magFilter = t.minFilter = NearestFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  };
  const posTex = tex(pos, nF, HalfFloatType);
  const nrmTex = tex(nrm, nFN, UnsignedByteType);

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(p0, 3));
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setIndex(new BufferAttribute(index, 1));
  meta.objects.forEach((o: { iStart: number; iCount: number }, i: number) => geo.addGroup(o.iStart, o.iCount, i));
  geo.computeBoundingSphere();
  // collar centre (cloak vertices on uv.y = 1, frame 0): origin of the spatial wave field
  const neck = [0, 0, 0];
  let nn = 0;
  for (let i = 0; i < meta.objects[0].vCount; i++)
    if (Math.abs(uvs[i * 2 + 1] - 1) < 1e-4) {
      for (let k = 0; k < 3; k++) neck[k] += p0[i * 3 + k];
      nn++;
    }
  const NECK = vec3(...(neck.map((v) => v / Math.max(nn, 1)) as [number, number, number]));

  const T = uniform(0); // loop time (s)
  const DT = 1 / 60;
  const vN = varyingProperty("vec3", "vClothN");
  const vFold = varyingProperty("float", "vClothFold"); // > 0: valley seen from the stored normal's side

  const colors = {
    outer: uniform(new Color()),
    inner: uniform(new Color()),
    scarf: uniform(new Color()),
    stripe: uniform(new Color()),
  };
  /** set any of the colours (CSS hex, sRGB) */
  const setColors = (c: Partial<ClothColors>) => {
    // colour management is off in this project: convert the sRGB picks to linear by hand
    for (const [k, hex] of Object.entries(c)) if (hex) (colors as N)[k].value.copy(new Color(hex).convertSRGBToLinear());
  };
  setColors(DEFAULT_COLORS);

  /** blended fetch of a vertex's baked position, normal and fold term at time t */
  const sample = (t: N) => {
    const f = fract(t.div(period)).mul(nF);
    const f0 = floor(f);
    const a = f.sub(f0);
    const f1 = mod(f0.add(1), float(nF));
    const vi = int(vertexIndex);
    const c0 = ivec2(vi, int(f0 as N));
    const c1 = ivec2(vi, int(f1 as N));
    const p = mix(textureLoad(posTex, c0).xyz, textureLoad(posTex, c1).xyz, a);
    // normals + fold term are stored at a lower frame rate (lighting only)
    const g = fract(t.div(period)).mul(nFN);
    const g0 = floor(g);
    const n = mix(
      textureLoad(nrmTex, ivec2(vi, int(g0 as N))),
      textureLoad(nrmTex, ivec2(vi, int(mod(g0.add(1), float(nFN)) as N))),
      g.sub(g0),
    ).mul(2).sub(1);
    return { p, n: n.xyz.normalize(), fold: n.w };
  };

  /**
   * Travelling ripples on top of the bake — what makes cloth read as light: waves run from the
   * attached edge towards the free edge, growing with distance from it. Displacement is along the
   * baked normal; the normal is tilted by the wave slope so the ripples catch the light. Every
   * wave makes whole cycles per loop (cycles / LOOP_SECONDS), so the loop stays seamless.
   *   s: distance along the fabric from the attached edge (m), across: 0..1 across it,
   *   amp: amplitude (m) at this point, waves: [wavelength m, cycles per loop, weight, skew]
   */
  const W = (cycles: number) => (2 * Math.PI * cycles) / LOOP_SECONDS;
  const FLOW = vec3(0, -0.35, 1).normalize(); // the cloth streams back (+z) and a little down
  type Wave = [number, number, number, number];
  const waveSum = (s: N, t: N, across: N, waves: Wave[]) => {
    let d: N = float(0);
    let slope: N = float(0);
    for (const [len, cyc, w, skew] of waves) {
      const k = (2 * Math.PI) / len;
      const ph = s.mul(k).sub(t.mul(W(cyc))).add(across.mul(skew));
      d = d.add(sin(ph).mul(w));
      slope = slope.add(cos(ph).mul(w * k));
    }
    return { d, slope };
  };
  const waveCloak = uniform(1); // 0 = pure bake
  const waveScarf = uniform(1);
  const CLOAK_LEN = 0.9;
  /**
   * lift: long flag-like waves moving the whole sheet along one fixed direction, so the hem rises
   * and falls together instead of the cloth swelling and shrinking along its normals. It is a
   * field in space (distance behind the neck along FLOW, and sideways), not along each garment:
   * the same air moves cloak, hood and scarf, so where they lie on top of each other they rise
   * together and keep the bake's clearance.
   * ripple: short waves along the baked normal, per garment (texture + light play).
   */
  const LIFT_DIR = vec3(0, 1, 0.35).normalize(); // perpendicular to FLOW, in the vertical plane
  const LIFT: Wave[] = [
    [1.45, 22, 0.72, 0.9],
    [0.82, 36, 0.28, -1.6],
  ];
  const LIFT_MAX = 0.14;
  const ripple = (b: ReturnType<typeof sample>, t: N, s: N, across: N, amp: N, waves: Wave[]) => {
    const r = waveSum(s, t, across, waves);
    const tan = FLOW.sub(b.n.mul(b.n.dot(FLOW))).normalize();
    const rel = b.p.sub(NECK);
    const dist = rel.dot(FLOW).max(0);
    const l = waveSum(dist, t, rel.x.mul(1.2).add(0.5), LIFT);
    const liftAmp = smoothstep(0.08, 0.95, dist).mul(LIFT_MAX).mul(waveCloak);
    const p = b.p.add(b.n.mul(r.d.mul(amp))).add(LIFT_DIR.mul(l.d.mul(liftAmp)));
    const n = b.n.sub(tan.mul(r.slope.mul(amp).add(l.slope.mul(liftAmp).mul(LIFT_DIR.dot(b.n)))));
    const fold = b.fold.sub(r.d.mul(amp).mul(6)); // a ripple bulging along +n is a crest seen from that side
    return { p, n: n.normalize(), fold };
  };
  const cloakRipple = (t: N) => {
    const b = sample(t);
    const y = uv().y;
    const s = float(1).sub(y).mul(CLOAK_LEN); // collar (uv.y = 1) → hem (0)
    // the hood (uv.y > 1) only takes the shared lift; short ripples kept under the bake's ~2.5 cm
    // scarf clearance together with the scarf's own
    const amp = y.greaterThan(1).select(float(0), smoothstep(0.08, 0.5, s).mul(s.mul(0.02).add(0.01)).mul(waveCloak));
    return ripple(b, t, s, uv().x, amp, [
      [0.55, 60, 0.6, 2.2],
      [0.31, 104, 0.4, -3.1],
    ]);
  };
  const scarfRipple = (t: N) => {
    const b = sample(t);
    const y = uv().y;
    // long tail: uv.y 0.1 → 0.62 over 2.3 m, short tail: 0.62 → 0.95 over 1.4 m, wrap below 0.1
    const long = y.lessThan(0.62);
    const s = long.select(y.sub(0.1).div(0.52).mul(2.3), y.sub(0.62).div(0.33).mul(1.4)).max(0);
    // over the cloak (first ~1 m) the scarf only ripples gently; past the hem it flutters freely
    const free = mix(0.3, 1, smoothstep(0.7, 1.2, s));
    const amp = y.lessThan(0.1).select(float(0), smoothstep(0.05, 0.6, s).mul(s.mul(0.012).add(0.012)).mul(free).mul(waveScarf));
    return ripple(b, t, s, uv().x, amp, [
      [0.42, 110, 0.6, 1.4],
      [0.23, 170, 0.4, -2.0],
    ]);
  };
  const positionFor = (fn: (t: N) => ReturnType<typeof ripple>) =>
    Fn(() => {
      positionPrevious.assign(fn(T.sub(DT)).p); // real cloth motion → motion blur
      const r = fn(T);
      vN.assign(r.n);
      vFold.assign(r.fold);
      return r.p;
    })();
  const normalNode = cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(vN.mul(faceDirection), 0))).xyz.normalize();

  /** painted fold shading from the baked curvature: valleys darker and cooler, crests a touch lighter */
  const foldGain = uniform(1.3);
  const folds = (c: N, amount: number) => {
    const valley = vFold.mul(faceDirection).mul(foldGain); // as seen from the side being drawn
    const deep = smoothstep(0.0, 0.32, valley);
    const crest = smoothstep(0.0, 0.32, valley.negate());
    c.mulAssign(float(1).sub(deep.mul(0.5 * amount)).add(crest.mul(0.14 * amount)));
    c.assign(mix(c, c.mul(vec3(0.9, 0.96, 1.14)), deep.mul(0.6 * amount)));
  };

  // wool cloak (+ hood, uv.y > 1): outer colour outside, lining inside, darker trim along hem,
  // front edges and the hood's collar seam
  const cloakM = new StylizedMaterial({ wrap: 0.5, translucency: 0.25, translucencyPower: 2, ambient: 1.0 }, { side: DoubleSide });
  cloakM.positionNode = positionFor(cloakRipple);
  cloakM.normalNode = normalNode;
  cloakM.colorNode = Fn(() => {
    // the bake's face winding puts the front face on the inside of the cloak
    // (the hood, uv.y > 1, is a closed bag: only its outside is ever seen)
    const y = uv().y;
    const c = (faceDirection.lessThan(0).or(y.greaterThan(1)).select(colors.outer, colors.inner) as N).toVar();
    const hem = smoothstep(0.035, 0.025, y);
    const edge = smoothstep(0.015, 0.008, uv().x.min(float(1).sub(uv().x))).mul(y.lessThan(1).select(1, 0));
    const seam = smoothstep(1.0, 1.02, y).mul(smoothstep(1.045, 1.035, y)).add(smoothstep(1.28, 1.3, y).mul(smoothstep(1.325, 1.315, y)));
    c.mulAssign(mix(1, 0.7, hem.max(edge).max(seam)));
    folds(c, 1);
    return vec4(c, 1);
  })();
  // knitted scarf: red, two cream bands near each tail end, faint ribs along the length
  const scarfM = new StylizedMaterial({ wrap: 0.55, translucency: 0.35, translucencyPower: 2, ambient: 1.0 }, { side: DoubleSide });
  scarfM.positionNode = positionFor(scarfRipple);
  scarfM.normalNode = normalNode;
  scarfM.colorNode = Fn(() => {
    const v = uv().y;
    const c = vec3(colors.scarf as N).toVar();
    const band = (lo: number, hi: number) => smoothstep(lo, lo + 0.003, v).mul(smoothstep(hi, hi - 0.003, v));
    // tail ends: long tail v ∈ [0.1, 0.62], short tail v ∈ [0.62, 0.95]
    const stripes = band(0.585, 0.595).add(band(0.603, 0.609)).add(band(0.915, 0.925)).add(band(0.933, 0.939));
    c.assign(mix(c, colors.stripe, stripes.min(1)));
    const rib = fract(uv().x.mul(7)).sub(0.5).abs().mul(2);
    c.mulAssign(mix(0.9, 1.04, rib));
    folds(c, 0.6);
    return vec4(c, 1);
  })();

  const mesh = new Mesh(geo, [cloakM, scarfM]);
  mesh.name = "clothVat";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, T, meta, colors, setColors, foldGain, waveCloak, waveScarf };
}
