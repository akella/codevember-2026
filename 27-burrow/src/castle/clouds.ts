import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, SRGBColorSpace, TextureLoader, Vector3 } from "three/webgpu";
import {
  Fn,
  attribute,
  cross,
  float,
  mix,
  normalize,
  positionLocal,
  positionPrevious,
  sin,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { U, type N } from "./globals";

/**
 * Painted cumulus: camera-facing (upright) cards cut from Meshy-generated paintings
 * (public/castle/clouds_atlas.webp, two shapes side by side, flat bases on the tile's bottom).
 * Each card picks a shape, may be mirrored and stretched, so 2 paintings give 8 looks.
 * They ride with the rider, far beyond the ridges, and drift once per loop.
 */
// [x, base y, z, width, shape (0|1), mirror (0|1), stretch] relative to the rider
const CLOUDS_RAW: [number, number, number, number, number, number, number][] = [
  [-1500, 150, -4200, 2400, 0, 0, 1.15],
  [-2800, 120, -3600, 1800, 1, 1, 1.05],
  [-350, 230, -5200, 2300, 1, 0, 0.95],
  [900, 160, -4800, 2000, 0, 1, 1.0],
  [2200, 120, -3800, 1700, 1, 0, 1.2],
  [3300, 100, -3000, 1400, 0, 0, 1.25],
  [-3600, 80, -2600, 1300, 0, 1, 1.25],
  [450, 560, -3700, 900, 1, 1, 0.9],
  [-2000, 680, -4400, 1100, 0, 0, 0.85],
  [2600, 720, -4600, 1000, 1, 0, 0.85],
  [-700, 950, -5600, 1400, 0, 1, 0.7],
  [-3100, 300, -900, 1400, 1, 0, 1.0],
  [3300, 260, -700, 1500, 0, 1, 1.0],
  // a line of small cumulus drifting in front of the island's underside (island: x −220,
  // ~2.1 km): it tells how high and how far away the island hangs
  [-560, 150, -1850, 300, 1, 0, 0.85],
  [-380, 140, -1870, 380, 0, 1, 0.8],
  [-170, 160, -1840, 340, 1, 1, 0.9],
  [20, 145, -1860, 300, 0, 0, 0.85],
  [180, 150, -1880, 240, 1, 0, 0.95],
];
// one instanced draw is not depth-sorted: order back to front once (they move with the rider,
// so the order from the camera never changes)
const CLOUDS = [...CLOUDS_RAW].sort((p, q) => p[2] - q[2]);
/** atlas tiles: cloud aspect (h/w), width and height as fractions of the tile, bottom padding */
const TILES = [
  { aspect: 0.5749, wf: 0.9844, hf: 0.5654 },
  { aspect: 0.5239, wf: 0.9834, hf: 0.5156 },
];
const PAD_V = 8 / 1024;

export function createClouds() {
  const tex = new TextureLoader().load("./castle/clouds_atlas.webp");
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;

  const geo = new InstancedBufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  const a0 = new Float32Array(CLOUDS.length * 4);
  const a1 = new Float32Array(CLOUDS.length * 4);
  CLOUDS.forEach(([x, y, z, w, shape, mirror, stretch], i) => {
    a0.set([x, y, z, w], i * 4);
    a1.set([shape, mirror, TILES[shape].aspect * stretch, i * 7.31 + 1.3], i * 4);
  });
  geo.setAttribute("aCloud", new InstancedBufferAttribute(a0, 4));
  geo.setAttribute("aCloud2", new InstancedBufferAttribute(a1, 4));
  geo.instanceCount = CLOUDS.length;

  const offset = uniform(new Vector3());
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  mat.fog = false;
  const vUv = varyingProperty("vec2", "vCloudUv");

  mat.positionNode = Fn(() => {
    const c = attribute("aCloud", "vec4");
    const c2 = attribute("aCloud2", "vec4");
    const T = U.phase.mul(Math.PI * 2);
    const center = c.xyz.add(offset).add(vec3(sin(T.add(c2.w)).mul(25), 0, 0));
    const toCam = U.camPos.sub(center);
    const right = normalize(cross(vec3(0, 1, 0), toCam));
    const w = c.w.mul(0.5);
    const h = c.w.mul(c2.z);
    // atlas uv: tile = shape, optionally mirrored; v from the flat base upwards
    const shape = c2.x;
    const wf = shape.lessThan(0.5).select(float(TILES[0].wf), float(TILES[1].wf));
    const hf = shape.lessThan(0.5).select(float(TILES[0].hf), float(TILES[1].hf));
    const lx = c2.y.greaterThan(0.5).select(positionLocal.x.negate(), positionLocal.x);
    vUv.assign(vec2(shape.add(0.5).add(lx.mul(wf).mul(0.5)).mul(0.5), positionLocal.y.mul(hf).add(PAD_V)));
    const wp = center.add(right.mul(positionLocal.x.mul(w))).add(vec3(0, positionLocal.y.mul(h), 0)).toVar();
    positionPrevious.assign(wp); // see worldPosition(): r187 would use the raw quad otherwise
    return wp;
  })();

  mat.colorNode = Fn(() => {
    const t = texture(tex, vUv) as N;
    // painted whites pushed a little past 1: in HDR the sunlit tops become real highlights
    const col = t.rgb.mul(1.12).toVar();
    // a touch of aerial haze
    col.assign(mix(col, vec3(0.72, 0.84, 1.0), 0.1));
    return vec4(col, t.a);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  mesh.name = "clouds";
  return {
    mesh,
    update(riderZ: number) {
      offset.value.set(0, 0, riderZ);
    },
  };
}
