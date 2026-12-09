import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  SRGBColorSpace,
  TextureLoader,
} from "three/webgpu";
import {
  Fn,
  If,
  abs,
  attribute,
  cameraViewMatrix,
  cos,
  cross,
  float,
  hash,
  instanceIndex,
  instancedArray,
  mix,
  normalize,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { LOOP_SECONDS, NOISE_TILE, WIND_TILES_PER_LOOP } from "./config";
import { U, noiseNode, type N } from "./globals";
import { bladeRoot } from "./grass";
import { StylizedMaterial, worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";
import { fieldTSL, roadTSL } from "./fields";
import { compactDraw } from "./compact";

const atlas = new TextureLoader().load("./castle/flowers_atlas.webp");
atlas.colorSpace = SRGBColorSpace;
atlas.anisotropy = 4;

// UV rects in the Botaniq flower atlas (bottom-left origin)
const DAISY = [0.0, 0.404, 0.316, 0.707];
const YELLOW = [0.01, 0.727, 0.283, 0.99];

function flowerGeometry() {
  // part 0: stem (2 segments + tip), part 1: head quad
  const pos: number[] = [];
  const part: number[] = [];
  const uv: number[] = [];
  for (const t of [0, 0.5]) {
    pos.push(-1, t, 0, 1, t, 0);
    part.push(0, 0);
    uv.push(0, 0, 0, 0);
  }
  pos.push(0, 1, 0);
  part.push(0);
  uv.push(0, 0);
  for (const [x, y] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    pos.push(x, y, 0);
    part.push(1);
    uv.push((x + 1) / 2, (y + 1) / 2);
  }
  const idx = [0, 1, 2, 1, 3, 2, 2, 3, 4, 5, 6, 7, 6, 8, 7];
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("part", new BufferAttribute(new Float32Array(part), 1));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  return g;
}

export function createFlowers(o: {
  count: number;
  size: number;
  center: N;
  fade: [number, number];
  headSize: [number, number];
  density: number;
}) {
  const geo = flowerGeometry();
  geo.instanceCount = o.count * o.count;

  const mat = new StylizedMaterial(
    { wrap: 0.5, translucency: 0.35, translucencyPower: 2, ambient: 1.1 },
    { side: DoubleSide, alphaTest: 0.5 },
  );

  const vUv = varyingProperty("vec2", "vFlowerUv");
  const vKind = varyingProperty("vec2", "vFlowerKind"); // part, yellow
  const vN = varyingProperty("vec3", "vFlowerN");

  // ----- per flower, once per frame (compute)
  const count = o.count * o.count;
  const recA = instancedArray(count, "vec4"); // root.xyz, stem height (-1: not drawn)
  const recB = instancedArray(count, "vec4"); // lean.xz, head radius, head rotation + 10·yellow
  const draw = compactDraw(geo);
  const update = Fn(() => {
    const i = instanceIndex;
    const rnd = (k: number) => hash(i.mul(8).add(k + 3000));
    const xz = bladeRoot({ count: o.count, size: o.size, center: o.center, seed: 3000 });
    const toCam = U.camPos.xz.sub(xz);
    const dist = toCam.length();
    const fade = float(1).sub(smoothstep(o.fade[0], o.fade[1], dist));

    // flowers grow in patches
    const patch = noiseNode(xz.div(NOISE_TILE * 2), 0);
    // meadows & field margins, plus an occasional one on the grassy strip between the ruts
    // (in small clusters, never in the wheel tracks)
    const fld = fieldTSL(xz.x, xz.y);
    const rd = roadTSL(xz.x, xz.y);
    const offRoad = rd.x.lessThan(0.3);
    const onCrown = rd.y.greaterThan(0.8);
    const pMeadow = smoothstep(0.45, 0.75, patch.g).mul(o.density).add(o.density * 0.12).mul(fld.z);
    const pCrown = smoothstep(0.4, 0.8, patch.b).mul(0.28).add(0.03);
    const keep = rnd(0)
      .lessThan(offRoad.select(pMeadow, onCrown.select(pCrown, float(0))))
      .and(fade.greaterThan(0.01));

    const t = terrainTSL(xz.x, xz.y, dist);
    const root = vec3(xz.x, t.x, xz.y);
    const clip = U.viewProj.mul(vec4(root, 1));
    const visible = keep
      .and(clip.w.greaterThan(-1))
      .and(abs(clip.x).lessThan(clip.w.mul(1.1).add(1)))
      .and(abs(clip.y).lessThan(clip.w.mul(1.1).add(1)));

    If(visible, () => {
      const h = mix(0.22, 0.46, rnd(1)).mul(fade.mul(0.5).add(0.5));
      const r = mix(o.headSize[0], o.headSize[1], rnd(2)).mul(fade);
      // wind lean (same field as grass)
      const [wx, wz] = WIND_TILES_PER_LOOP;
      const wl = Math.hypot(wx, wz);
      const windDir = vec2(wx / wl, wz / wl);
      const g = noiseNode(xz.add(U.wind).div(NOISE_TILE), 0);
      const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
      const sway = sin(T.mul(30).sub(xz.dot(windDir).mul(0.45)).add(rnd(3).mul(2))).mul(0.08);
      const lean = windDir.mul(smoothstep(0.3, 0.85, g.r).mul(0.5).add(0.08).add(sway));
      const slot = draw.claim();
      recA.element(slot).assign(vec4(root, h));
      recB.element(slot).assign(vec4(lean, r, rnd(4).mul(6.28).add(rnd(5).lessThan(0.22).select(float(10), float(0)))));
    });
  })().compute(count);

  mat.positionNode = worldPosition(() => {
    const out = vec3(0).toVar();
    const A = recA.toAttribute();
    const B = recB.toAttribute();
    const root = A.xyz;
    const h = A.w;
    out.assign(root);
    vKind.assign(vec2(0));
    vUv.assign(vec2(0));
    vN.assign(vec3(0, 1, 0));

    If(h.greaterThan(0), () => {
      const lean = B.xy;
      const r = B.z;
      const yellow = B.w.greaterThan(5);
      const rot = yellow.select(B.w.sub(10), B.w);
      const toCam = U.camPos.xz.sub(root.xz);
      const top = root.add(vec3(lean.x, 1, lean.y).mul(h));

      const camDir = normalize(vec3(toCam.x, 0, toCam.y));
      const side = normalize(cross(vec3(0, 1, 0), camDir));
      const lp = attribute("position", "vec3");
      const part = attribute("part", "float");

      // stem: thin ribbon from root to the head
      const tt = lp.y;
      const stem = mix(root, top, tt).add(side.mul(lp.x.mul(0.006)));
      // head: disc facing up, tilted towards the camera
      const hn = normalize(vec3(0, 1, 0).add(camDir.mul(0.9)).add(vec3(lean.x, 0, lean.y)));
      const ax = normalize(cross(hn, camDir.add(vec3(0.001, 0, 0))));
      const ay = normalize(cross(ax, hn));
      const ux = ax.mul(cos(rot)).add(ay.mul(sin(rot)));
      const uy = cross(hn, ux);
      const head = top.add(ux.mul(lp.x.mul(r))).add(uy.mul(lp.y.mul(r))).add(hn.mul(0.01));

      const isHead = part.greaterThan(0.5);
      out.assign(isHead.select(head, stem));
      vN.assign(isHead.select(hn, normalize(camDir)));
      vKind.assign(vec2(part, yellow.select(float(1), float(0))));
      vUv.assign(attribute("uv", "vec2"));
    });

    return vec3(out.x, out.y.sub(curvature(out)), out.z);
  });

  mat.normalNode = cameraViewMatrix.mul(vec4(vN, 0)).xyz.normalize();

  const atlasUv = Fn(() => {
    const d = vec4(...DAISY);
    const y = vec4(...YELLOW);
    const rect = mix(d, y, vKind.y);
    return mix(rect.xy, rect.zw, vUv);
  });

  mat.colorNode = Fn(() => {
    const tex = texture(atlas, atlasUv());
    const stem = vec3(0.05, 0.25, 0.02);
    const isHead = vKind.x.greaterThan(0.5);
    // daisies are pushed brighter than the photo texture (stylised whites)
    const headCol = tex.rgb.mul(mix(vec3(1.25, 1.22, 1.15), vec3(1.2, 1.05, 0.5), vKind.y));
    return vec4(isHead.select(headCol, stem), isHead.select(tex.a, float(1)));
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = "flowers";
  mesh.userData.compute = [draw.reset, update];
  return mesh;
}
