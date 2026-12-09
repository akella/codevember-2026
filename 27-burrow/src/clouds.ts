/**
 * The wool as a cartoon cloud: billows on billows (round domes of three sizes, each smoothly the highest of a
 * jittered grid's, the small ones sitting on the big), the way a cumulus is drawn. It is read by its light:
 * wrapped round each billow so the shade stays soft, a warm pink band where the light goes in under the
 * surface and comes back out, coloured shade (lilac, not grey) deep in the creases, and a bright fuzzy edge
 * where a billow turns away from the eye. A few thin shells of fibres above it make that edge soft.
 *
 * The dent map is the wool's (wool.ts): a body pressing in flattens the billows as well as lowering them.
 */
import {
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  hash,
  instanceIndex,
  max,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  pow,
  smoothstep,
  sqrt,
  uniform,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from "three/webgpu";
import { bodyShade, cellId } from "./floorlight";
import { heightNode } from "./ground";
import type { FloorKit } from "./wool";

/** the octaves: cell size, and the seed of its grid */
const OCTAVES: [number, number, number][] = [
  // size, seed, how tall for its size
  [2.8, 0, 1.0],
  [1.1, 3, 0.7],
  [0.42, 6, 0.4],
];

/**
 * Billows of one size at P (xz): the height (in world units), its slope, and how high on its own dome the point
 * is (1 on top, 0 at its foot, so 0 in a crease). Each dome is a sphere's cap, a little flattened; neighbours are
 * joined by a smooth maximum, and the slope and height on the dome are mixed by the same weight.
 */
const billows = (P: any, s: number, seed: number) => {
  const cell = floor(P.div(s));
  let H: any = null;
  let G: any = null;
  let O: any = null;
  const k = 0.14 * s;
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const c = cell.add(vec2(dx, dz));
      const h = (n: number) => hash(cellId(c.x, c.y, seed + n));
      const centre = c.add(0.5).add(vec2(h(0), h(1)).sub(0.5).mul(0.75)).mul(s);
      const r = h(2).mul(0.5).add(0.62).mul(s);
      const d = P.sub(centre);
      const q = max(r.mul(r).sub(dot(d, d)), 0);
      const hi = sqrt(q).mul(0.9);
      const gi = d.mul(-0.9).div(max(sqrt(q), r.mul(0.25)));
      const oi = sqrt(q).div(r);
      if (!H) {
        H = hi;
        G = gi;
        O = oi;
        continue;
      }
      // the smooth maximum of the two (polynomial), and its weight
      const w = clamp(hi.sub(H).div(k).mul(0.5).add(0.5), 0, 1);
      H = mix(H, hi, w).add(w.mul(w.oneMinus()).mul(k));
      G = mix(G, gi, w);
      O = mix(O, oi, w);
    }
  return { h: H, slope: G, on: O };
};

export function createClouds(kit: FloorKit) {
  const { u, shape, light, moved, spanX } = kit;
  /** how tall the billows are, and how far they are let down so their mean is about the ground's */
  const amp = uniform(0.5);
  const sink = uniform(0.8);
  const fuzz = uniform(0.07);
  /** pressed flat where a body is in the wool */
  const flatten = (dent: any) => clamp(float(1).add(dent.mul(0.8)), 0.25, 1.2);
  /** the cloud's top at a point, of the octaves given (the vertices take the two big ones, the pixels all three) */
  const top = (x: any, z: any, octaves = 2) => {
    const P = vec2(x, z);
    let b: any = float(0);
    for (const [s, seed, tall] of OCTAVES.slice(0, octaves)) b = b.add(billows(P, s, seed).h.mul(tall));
    const dent = moved(x, z);
    return heightNode(x, z).add(dent).add(b.mul(amp).sub(sink).mul(flatten(dent)));
  };

  // the mesh: a grid moved along with the eye a whole vertex at a time, so its lumps do not crawl
  const cols = 520;
  const rows = 210;
  const spanZ = shape.zMax - shape.zMin + 2;
  const dx = spanX / cols;
  const grid = new PlaneGeometry(spanX, spanZ, cols, rows);
  const gx = () => positionGeometry.x.add(floor(u.eyeX.div(dx)).mul(dx)).add((shape.front - shape.back) / 2);
  const gz = () => positionGeometry.y.negate().add((shape.zMin + shape.zMax) / 2);

  /** the ground's and the dents' slope (smooth, at the vertices) */
  const baseSlope = (x: any, z: any) => {
    const e = 0.12;
    const f = (a: any, b: any) => heightNode(a, b).add(moved(a, b));
    return vec2(f(x.add(e), z).sub(f(x.sub(e), z)), f(x, z.add(e)).sub(f(x, z.sub(e)))).div(e * 2);
  };

  /** its light, for a normal N at W, `on` how high on its billows it is (0 in the creases), and the dent there */
  const shade = (N: any, W: any, on: any, dent: any) => {
    const L = light.key;
    const V = normalize(cameraPosition.sub(W));
    const { lit, open } = bodyShade(u.at, L, W);
    const ndl = dot(N, L);
    const wrap = clamp(ndl.add(0.3).div(1.3), 0, 1);
    const crease = mix(float(0.2), float(1), pow(clamp(on, 0, 1), 1.1)).mul(mix(float(0.72), float(1), smoothstep(-0.6, 0, dent)));
    const rimDir = light.rim ?? vec3(0.4, 0.4, -0.8);
    const rimColour = light.rimColour ?? light.sky;
    const facing = clamp(dot(N, V), 0, 1);
    const edge = pow(float(1).sub(facing), 2.5);
    const albedo = vec3(1.0, 0.9, 0.93).mul(0.47);
    // coloured shade: lilac and pink in the creases, as a painter would
    const shadeTint = mix(vec3(0.66, 0.46, 0.9), vec3(1.0, 0.86, 0.92), crease);
    const ambient = light.sky.mul(mix(float(0.3), float(0.85), N.y.mul(0.5).add(0.5))).mul(crease).mul(open).mul(shadeTint);
    const direct = light.keyColour.mul(pow(wrap, 1.8)).mul(lit).mul(mix(float(0.35), float(0.8), crease));
    // the light that goes in under the top and comes back out just past where it turns away: warm, pink
    const band = smoothstep(0.08, 0.38, wrap).mul(smoothstep(0.72, 0.4, wrap));
    const through = light.keyColour.mul(vec3(1.0, 0.5, 0.62)).mul(band.mul(0.32)).mul(lit);
    // the bright fuzzy edge where a billow turns from the eye, brightest against the rim light
    const sheen = rimColour
      .mul(clamp(dot(N, rimDir).add(0.6), 0, 1.4))
      .add(light.sky.mul(0.5))
      .mul(edge.mul(0.9))
      .mul(mix(float(0.35), float(1), crease));
    let c: any = albedo.mul(ambient.add(direct).add(through).add(sheen));
    const dist = W.sub(cameraPosition).length();
    c = mix(c, light.haze, smoothstep(20, 46, dist).mul(0.75));
    return c;
  };

  // ---- the cloud: shaded a pixel at a time, with all three sizes of billow
  const solid = new MeshBasicNodeMaterial();
  {
    const x = gx();
    const z = gz();
    const y = top(x, z);
    const w = vec3(x, y, z);
    solid.positionNode = w;
    const vW = varying(w, "vCloudW");
    const vBase = varying(baseSlope(x, z), "vCloudBase");
    const vDent = varying(moved(x, z), "vCloudDent");
    const P = vW.xz;
    let slope: any = vBase;
    let on: any = float(1);
    const weights = [0.55, 0.33, 0.12];
    const fl = flatten(vDent);
    let onSum: any = float(0);
    for (const [i, [s, seed, tall]] of OCTAVES.entries()) {
      const b = billows(P, s, seed);
      slope = slope.add(b.slope.mul(amp.mul(tall)).mul(fl));
      onSum = onSum.add(b.on.mul(weights[i]));
      if (i === 0) on = b.on;
    }
    // the crease is the big billows' and the small ones' together
    on = mix(on, onSum, 0.6);
    // fibres too fine to be shapes: they only tilt the light a little
    const grain = vec2(mx_noise_float(vec3(P.mul(9), 1.3)), mx_noise_float(vec3(P.mul(9), 7.9))).mul(0.04);
    const N = normalize(vec3(slope.x.add(grain.x).negate(), 1, slope.y.add(grain.y).negate()));
    solid.colorNode = shade(N, vW, on, vDent);
  }
  const solidMesh = new Mesh(grid, solid);
  solidMesh.frustumCulled = false;

  // ---- its soft edge: a few shells of fibres just above it, lit at their vertices (cheap; they are thin)
  const F = 4;
  const fuzzGeometry = new InstancedBufferGeometry();
  fuzzGeometry.index = grid.index;
  fuzzGeometry.setAttribute("position", grid.getAttribute("position"));
  fuzzGeometry.instanceCount = F;
  const shells = new MeshBasicNodeMaterial();
  {
    // outermost first
    const t = float(1).sub(float(instanceIndex).div(F));
    const x = gx();
    const z = gz();
    const s2 = baseSlope(x, z);
    let slope: any = s2;
    let on: any = float(1);
    const dent = moved(x, z);
    for (const [i, [s, seed, tall]] of OCTAVES.slice(0, 2).entries()) {
      const b = billows(vec2(x, z), s, seed);
      slope = slope.add(b.slope.mul(amp.mul(tall)).mul(flatten(dent)));
      if (i === 0) on = b.on;
    }
    const N = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const W = vec3(x, top(x, z), z).add(N.mul(fuzz.mul(t)));
    shells.positionNode = W;
    const vW = varying(W, "vFuzzW");
    const vT = varying(t, "vFuzzT");
    const vK = varying(float(instanceIndex), "vFuzzK");
    shells.colorNode = varying(shade(N, W, on, dent).mul(1.04), "vFuzzColour") as any;
    const P = vW.xz;
    const fibre = mx_noise_float(vec3(P.mul(34), vK.mul(1.9)))
      .mul(0.6)
      .add(mx_noise_float(vec3(P.mul(13), vK.mul(0.7).add(4))).mul(0.4))
      .mul(0.5)
      .add(0.5);
    // fewer fibres the further out; none far off, where they would only be grain
    const far = smoothstep(34, 16, vW.sub(cameraPosition).length());
    shells.opacityNode = smoothstep(vT.mul(0.35).add(0.45), vT.mul(0.35).add(0.55), fibre).mul(far);
    shells.alphaTest = 0.5;
    shells.alphaToCoverage = true;
  }
  const fuzzMesh = new Mesh(fuzzGeometry, shells);
  fuzzMesh.frustumCulled = false;

  return {
    meshes: [fuzzMesh, solidMesh],
    /** the top the tufts land on */
    surface: (x: any, z: any) => top(x, z),
    uniforms: { cloudHeight: amp, cloudSink: sink, fuzz },
  };
}
