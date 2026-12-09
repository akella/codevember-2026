import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NoColorSpace, SRGBColorSpace, TextureLoader } from "three/webgpu";
import {
  Fn,
  attribute,
  cameraViewMatrix,
  cross,
  floor,
  mix,
  normalize,
  pow,
  sin,
  texture,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { LOOP_LENGTH, LOOP_SECONDS } from "./config";
import { HOMESTEAD_TREES, K_COUNT, K_START, SITES } from "./cottages";
import { U } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";

/**
 * Italian cypresses as impostors: a 428k-triangle scanned-style tree (Sketchfab
 * "Italian Cipres" by ReyGuitta, CC-BY) baked in Blender into 4 views of
 * albedo (with AO) + camera-space normals. Drawn as upright cards that turn
 * to the camera; lit by our sun through the baked normals, blended with a
 * cylindrical "volume" normal so each tree shades like a rounded column.
 * World-anchored per loop-length tile, like the cottages.
 */
// card covers the ortho bake frame: 4.15 × 16.6 m for a 16 m tree, ground at -0.05
const BAKE_W = 4.15, BAKE_H = 16.6, BAKE_Y0 = -0.05, BAKE_TREE = 16;

// lone groups along field edges, in tile coords: [x, z, height]
const LONE: [number, number, number][] = [
  [-60, 95, 15], [-64.5, 99, 17.5], [-57, 101.5, 13],
  [70, 10, 16], [73.5, 14.5, 18.5],
  [-200, 30, 17], [-205, 25.5, 15], [-196, 21, 14],
  [132, 100, 17],
  [262, 40, 16], [265.5, 46, 18],
  [-118, 150, 16.5], [-121, 154, 14],
];

function slots() {
  const out: [number, number, number][] = [...LONE];
  for (const [sx, sz, yaw] of SITES)
    for (const [x, z, h] of HOMESTEAD_TREES) {
      // same rotation as the khata (cottages.ts rotY)
      const c = Math.cos(yaw), s = Math.sin(yaw);
      out.push([sx + x * c + z * s, sz + z * c - x * s, h]);
    }
  return out;
}

export function createCypresses() {
  const S = slots();
  const n = S.length * K_COUNT;
  const tree = new Float32Array(n * 4);
  const tile = new Float32Array(n);
  for (let k = 0; k < K_COUNT; k++)
    S.forEach(([x, z, h], i) => {
      const j = k * S.length + i;
      tree.set([x, z, h, (i * 7 + 3) % 4], j * 4);
      tile[j] = K_START + k;
    });
  const geo = new InstancedBufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  geo.setAttribute("aTree", new InstancedBufferAttribute(tree, 4));
  geo.setAttribute("aTile", new InstancedBufferAttribute(tile, 1));
  geo.instanceCount = n;

  const loader = new TextureLoader();
  const albedo = loader.load("./castle/cypress_albedo.webp");
  albedo.colorSpace = SRGBColorSpace;
  albedo.anisotropy = 8;
  const normals = loader.load("./castle/cypress_normal.webp");
  normals.colorSpace = NoColorSpace;

  const mat = new StylizedMaterial({ wrap: 0.35, translucency: 0.15, translucencyPower: 2, ambient: 1 }, { alphaTest: 0.5 });
  const vUv = varyingProperty("vec2", "vCyUv");
  const vRight = varyingProperty("vec3", "vCyRight");
  const vFace = varyingProperty("vec3", "vCyFace");
  const vU = varyingProperty("float", "vCyU");

  mat.positionNode = worldPosition(() => {
    const t = attribute("aTree", "vec4");
    const k = attribute("aTile", "float");
    const lp = attribute("position", "vec3");
    const tc = floor(U.camPos.z.div(LOOP_LENGTH));
    const z = tc.sub(k).mul(LOOP_LENGTH).add(t.y);
    const dist = z.sub(U.camPos.z).abs();
    const root = vec3(t.x, terrainTSL(t.x, z, dist).x.sub(0.2), z);
    const toCam = normalize(vec3(U.camPos.x.sub(t.x), 0, U.camPos.z.sub(z)));
    const right = normalize(cross(vec3(0, 1, 0), toCam));
    const s = t.z.div(BAKE_TREE);
    // a slow sway of the crown (whole cycles per loop → seamless)
    const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
    const sway = sin(T.mul(6).add(t.x.mul(0.13)).add(t.y.mul(0.07))).mul(0.12).mul(pow(lp.y, 2)).mul(s);
    const p = root
      .add(right.mul(lp.x.mul(BAKE_W).mul(s).add(sway)))
      .add(vec3(0, lp.y.mul(BAKE_H).add(BAKE_Y0).mul(s), 0));
    vUv.assign(vec2(t.w.add(lp.x.add(0.5)).div(4), lp.y));
    vRight.assign(right);
    vFace.assign(toCam);
    vU.assign(lp.x.mul(2));
    return vec3(p.x, p.y.sub(curvature(p)), p.z);
  });

  mat.normalNode = Fn(() => {
    const tn = texture(normals, vUv).xyz.mul(2).sub(1);
    const up = vec3(0, 1, 0);
    const leaf = vRight.mul(tn.x).add(up.mul(tn.y)).add(vFace.mul(tn.z));
    const cyl = vRight.mul(vU.mul(0.9)).add(vFace.mul(0.55)).add(up.mul(0.12));
    const n = normalize(mix(normalize(cyl), leaf, 0.45));
    return cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  })();

  mat.colorNode = Fn(() => {
    const c = texture(albedo, vUv);
    // a touch deeper and cooler than the bake: cypresses read as dark accents
    const col = c.rgb.mul(vec3(0.78, 0.86, 0.8));
    return vec4(col, c.a);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "cypresses";
  return mesh;
}
