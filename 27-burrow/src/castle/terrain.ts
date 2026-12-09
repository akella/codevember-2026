import { BufferAttribute, BufferGeometry, Mesh, NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader } from "three/webgpu";
import {
  Fn,
  cameraViewMatrix,
  cos,
  exp,
  float,
  mix,
  normalize,
  select,
  sin,
  smoothstep,
  vec3,
  vec4,
  varyingProperty,
  positionLocal,
} from "three/tsl";
import { max, texture, vec2 } from "three/tsl";
import { CURVATURE_R, LOOP_LENGTH, NOISE_TILE, PATH_X } from "./config";
import { fieldTSL, roadTSL } from "./fields";
import { U, noiseNode, type N } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";
import { hexBlend, hexGrid, hexWeights } from "./hexTile";

/* ------------------------------------------------------------------------ */
/*  Height field. Periodic in Z with period LOOP_LENGTH.                      */
/*  JS and TSL versions MUST stay in sync.                                    */
/* ------------------------------------------------------------------------ */

const W = (Math.PI * 2) / LOOP_LENGTH;
export const HILL_AMP = 8.5;
const HILL_SKEW = 0.55;

// [amplitude, z-harmonic (integer!), x-wavenumber, phase]
const UNDUL: [number, number, number, number][] = [
  [1.25, 2, 0.035, 0.7],
  [0.8, 3, -0.06, 2.1],
  [0.45, 5, 0.11, 4.0],
  [0.28, 7, -0.17, 1.3],
  [0.16, 11, 0.27, 5.2],
  [0.09, 17, -0.39, 3.3],
  [0.9, 0, 0.021, 0.4],
];
const UNDUL_LAMBDA = UNDUL.map(([, n, kx]) => (Math.PI * 2) / Math.hypot(n * W, kx));

// side profile: the valley opens gently both ways (tanh: bounded, smooth)
const SIDE_A = 5;
const SIDE_W = 130;
const sideJS = (x: number) => SIDE_A * Math.tanh(x / SIDE_W);
const sideDJS = (x: number) => {
  const t = Math.tanh(x / SIDE_W);
  return (SIDE_A / SIDE_W) * (1 - t * t);
};

/** returns [height, dh/dx, dh/dz] */
export function terrainJS(x: number, z: number): [number, number, number] {
  const ph = W * z;
  const s = ph + HILL_SKEW * Math.sin(ph);
  let h = HILL_AMP * (0.5 - 0.5 * Math.cos(s));
  let dz = HILL_AMP * 0.5 * Math.sin(s) * W * (1 + HILL_SKEW * Math.cos(ph));
  let dx = sideDJS(x);
  h += sideJS(x);
  for (const [a, n, kx, p] of UNDUL) {
    const arg = n * W * z + kx * x + p;
    h += a * Math.sin(arg);
    const c = a * Math.cos(arg);
    dx += c * kx;
    dz += c * n * W;
  }
  return [h, dx, dz];
}
export const heightJS = (x: number, z: number) => terrainJS(x, z)[0];

/** TSL: vec3(h, dh/dx, dh/dz). High-frequency terms fade with `dist` (LOD). */
export const terrainTSL = Fn(([x, z, dist]: N[]) => {
  const ph = z.mul(W);
  const s = ph.add(sin(ph).mul(HILL_SKEW));
  const h = float(0.5).sub(cos(s).mul(0.5)).mul(HILL_AMP).toVar();
  const dz = sin(s)
    .mul(HILL_AMP * 0.5 * W)
    .mul(cos(ph).mul(HILL_SKEW).add(1))
    .toVar();
  const e2 = exp(x.div(SIDE_W / 2).clamp(-40, 40));
  const th = e2.sub(1).div(e2.add(1)); // tanh(x / SIDE_W)
  h.addAssign(th.mul(SIDE_A));
  const dx = float(1).sub(th.mul(th)).mul(SIDE_A / SIDE_W).toVar();
  UNDUL.forEach(([a, n, kx, p], i) => {
    const lod = float(1).sub(smoothstep(UNDUL_LAMBDA[i] * 5, UNDUL_LAMBDA[i] * 10, dist));
    const arg = z.mul(n * W).add(x.mul(kx)).add(p);
    const amp = lod.mul(a);
    h.addAssign(sin(arg).mul(amp));
    const c = cos(arg).mul(amp);
    dx.addAssign(c.mul(kx));
    dz.addAssign(c.mul(n * W));
  });
  return vec3(h, dx, dz);
});

/* rider path / road centre line (periodic) ------------------------------ */
export const pathXJS = (z: number) =>
  PATH_X + 3.2 * Math.sin(W * z + 1.0) + 1.1 * Math.sin(2 * W * z + 2.5);
export const pathXTSL = (z: N) =>
  sin(z.mul(W).add(1.0)).mul(3.2).add(sin(z.mul(2 * W).add(2.5)).mul(1.1)).add(PATH_X);

/** planetary curvature drop relative to the main camera */
export const curvature = (p: N) => {
  const d = p.xz.sub(U.camPos.xz);
  return d.dot(d).div(2 * CURVATURE_R);
};

export const terrainNormal = (t: N) => normalize(vec3(t.y.negate(), 1, t.z.negate()));

/* ------------------------------------------------------------------------ */
/*  Ground mesh: polar grid centred on the camera (positions in the shader).  */
/* ------------------------------------------------------------------------ */

export function createTerrain() {
  const RINGS = 300;
  const SEGS = 420;
  const RMAX = 7000;
  const pos = new Float32Array((RINGS + 1) * SEGS * 3);
  for (let i = 0; i <= RINGS; i++) {
    const r = RMAX * Math.pow(i / RINGS, 2.7);
    for (let j = 0; j < SEGS; j++) {
      const a = (j / SEGS) * Math.PI * 2;
      const k = (i * SEGS + j) * 3;
      pos[k] = Math.cos(a) * r;
      pos[k + 1] = 0;
      pos[k + 2] = Math.sin(a) * r;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < RINGS; i++) {
    for (let j = 0; j < SEGS; j++) {
      const a = i * SEGS + j;
      const b = i * SEGS + ((j + 1) % SEGS);
      const c = (i + 1) * SEGS + j;
      const d = (i + 1) * SEGS + ((j + 1) % SEGS);
      idx.push(a, b, c, b, d, c); // CCW seen from above
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setIndex(idx);

  const vT = varyingProperty("vec3", "vTerrain"); // h, dhdx, dhdz
  const vW = varyingProperty("vec3", "vTerrainWorld");
  const mat = new StylizedMaterial({ wrap: 0.3, ambient: 1 });

  mat.positionNode = worldPosition(() => {
    const xz = positionLocal.xz.add(U.camPos.xz);
    const dist = positionLocal.xz.length();
    const t = terrainTSL(xz.x, xz.y, dist);
    vT.assign(t);
    const p = vec3(xz.x, t.x, xz.y);
    vW.assign(p);
    return vec3(p.x, p.y.sub(curvature(p)), p.z);
  });

  // the road = two Poly Haven scans (CC0) layered: "Dry Ground Rocks" (fine, pale, cracked
  // dust) as the base, with the stones of "Rocky Trail 02" pushed up through it. Different
  // tile sizes and a swapped axis break up the repeats; both tile a whole number of times
  // per loop (160 m / 1.6 = 100, 160 m / 2 = 80), so the road stays periodic.
  const load = (f: string, srgb: boolean) => {
    const t = new TextureLoader().load(`./castle/road/${f}`);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = 16;
    return t;
  };
  const rockDiffuse = load("diffuse.webp", true);
  const rockNormal = load("normal.webp", false);
  const rockHeight = load("height.webp", false);
  const dryDiffuse = load("dry_diffuse.webp", true);
  const dryNormal = load("dry_normal.webp", false);
  const dryHeight = load("dry_height.webp", false);
  // hex-tiled (no visible repeats): each scan gets its own hex grid, loop-periodic along z;
  // the dry scan's uv axes are swapped against the rock's to break any shared alignment
  const dryG = hexGrid(vW.xz.div(1.6), LOOP_LENGTH / 1.6, (g) => vec2(g.y, g.x));
  const dryHW = hexWeights(dryG, dryHeight);
  const rockG = hexGrid(vW.xz.div(2), LOOP_LENGTH / 2, (g) => g);
  const rockHW = hexWeights(rockG, rockHeight);
  const dryUv = vec2(vW.z, vW.x).div(1.6); // plain uv, only for the blurred (mip 6) dust tone
  /** where the stony scan shows through: its raised stones, fewer in the compacted wheel
   *  tracks, more on the crown edges and verges, in patchy stretches along the road */
  const stoneMask = (r: N) => {
    const hR = rockHW.h;
    const patches = noiseNode(vW.xz.div(vec2(9, 23))).b;
    const verge = mix(1.35, 1, smoothstep(0.2, 0.7, r.x)); // stones gather along the edges
    const amount = mix(1, 0.35, r.z).mul(smoothstep(0.25, 0.65, patches).mul(0.7).add(0.3)).mul(verge);
    return smoothstep(0.47, 0.6, hR.add(amount.sub(1).mul(0.25))).mul(amount.clamp(0, 1));
  };

  mat.normalNode = Fn(() => {
    const n = terrainNormal(vT).toVar();
    const r = roadTSL(vW.x, vW.z);
    const dist = vW.xz.sub(U.camPos.xz).length();
    // pebbles + cracks catch the light; flattened in the compacted ruts, faded with distance
    const st = stoneMask(r);
    const tnDry = hexBlend(dryNormal, dryG, dryHW.W).xy.mul(2).sub(1).yx; // uv axes swapped → swap back
    const tnRock = hexBlend(rockNormal, rockG, rockHW.W).xy.mul(2).sub(1);
    const tn = mix(tnDry.mul(0.8), tnRock, st);
    const k = r.x.mul(float(1).sub(r.z.mul(0.6))).mul(float(1).sub(smoothstep(25, 70, dist))).mul(1.3);
    n.assign(normalize(n.add(vec3((tn as N).x, 0, (tn as N).y.negate()).mul(k))));
    return cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  })();

  mat.colorNode = Fn(() => {
    const p = vW;
    const dist = p.xz.sub(U.camPos.xz).length();
    const n0 = noiseNode(p.xz.div(NOISE_TILE * 4)); // huge patches (160m tile)
    const n1 = noiseNode(p.xz.div(NOISE_TILE));
    const n2 = noiseNode(p.xz.div(6));
    const f = fieldTSL(p.x, p.z);
    const far = smoothstep(22, 95, dist);

    // meadow: dark under the blades, averaged blade colour at distance
    const under = vec3(0.014, 0.065, 0.005);
    const meadow = mix(vec3(0.07, 0.2, 0.008), vec3(0.2, 0.33, 0.016), n0.r.mul(1.4).sub(0.2).clamp());
    const gust = noiseNode(p.xz.add(U.wind).div(NOISE_TILE)).r;
    const clumps = n1.r.mul(0.55).add(0.65).mul(n1.b.mul(0.3).add(0.85));
    const meadowLit = meadow.mul(smoothstep(0.3, 0.85, gust).mul(0.3).add(0.9)).mul(clumps);
    const cMeadow = mix(under, meadowLit, far);

    // sunflower field: dark soil + leaves up close, a sea of yellow heads far away
    const soil = mix(vec3(0.07, 0.05, 0.025), vec3(0.03, 0.09, 0.012), n2.g);
    const heads = mix(vec3(0.04, 0.1, 0.008), vec3(0.6, 0.34, 0.01), smoothstep(0.35, 0.72, n2.r.mul(0.5).add(n1.g.mul(0.5))));
    const cSun = mix(soil, heads, smoothstep(30, 110, dist));

    // wheat: warm gold, lighter where the wind turns the ears
    const wheatFar = mix(vec3(0.45, 0.27, 0.04), vec3(0.66, 0.45, 0.08), smoothstep(0.3, 0.8, gust).mul(0.6).add(n1.r.mul(0.4)));
    const cWheat = mix(vec3(0.18, 0.12, 0.04), wheatFar, far);

    // soil only where the plants actually stand (they need f.x > 0.4–0.75): the field's
    // fringe stays meadow instead of showing bare dirt
    const sunW = smoothstep(0.45, 0.75, f.x);
    const c = cMeadow.mul(f.z.add(f.x.sub(sunW))).add(cSun.mul(sunW)).add(cWheat.mul(f.y)).toVar();

    // dirt road with two worn ruts
    const r = roadTSL(p.x, p.z);
    // pale summer dust (tinted to the concept's road: G/R 0.69, B/R 0.41) with stones in it;
    // the wheel tracks are compacted: smoother, a touch darker
    const st = stoneMask(r);
    const dry = hexBlend(dryDiffuse, dryG, dryHW.W).rgb.mul(vec3(1.13, 1.32, 1.66));
    const drySoft = (texture(dryDiffuse, dryUv) as N).level(float(6)).rgb.mul(vec3(1.13, 1.32, 1.66));
    const rock = hexBlend(rockDiffuse, rockG, rockHW.W).rgb.mul(vec3(1.45, 1.64, 1.7));
    const dust = mix(dry, mix(dry, drySoft, 0.55).mul(0.86), r.z);
    const hgt = max(dryHW.h, rockHW.h);
    const dirt = mix(dust, rock, st).mul(mix(0.82, 1, smoothstep(0.1, 0.55, r.x)));
    const road = mix(dirt, c, r.y.mul(0.8)); // grassy crown keeps the ground colour
    // crumbly verges: grass reaches into the low spots of the road edge
    const edge = smoothstep(0.25, 0.75, r.x.add(hgt.sub(0.5).mul(0.9)));
    c.assign(mix(c, road, edge));
    return vec4(c, 1);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = "terrain";
  return mesh;
}
