import { BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, Vector3 } from "three/webgpu";
import {
  Fn,
  If,
  abs,
  tan,
  attribute,
  float,
  floor,
  fract,
  max,
  mix,
  normalize,
  positionLocal,
  positionPrevious,
  pow,
  sin,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { SUN_DIR } from "./config";
import { noiseNode, type N } from "./globals";

/**
 * Layered, misty ridges on the horizon — painted-background style. Each layer
 * sits a little higher (in view angle) than the one in front so it peeks over,
 * has a crisp sunlit crest and fills with haze towards its foot.
 * They ride along with the rider (like the floating island): never closer.
 */
type Layer = { d: number; angle: number; amp: number; scale: number; seed: number; haze: number; green: [number, number, number] };
const LAYERS: Layer[] = [
  // near layers: sunlit yellow-green meadows; far layers: cool blue mountains (as in the concept)
  { d: 650, angle: 2.0, amp: 2.2, scale: 230, seed: 0.3, haze: 0.03, green: [0.3, 0.56, 0.04] },
  { d: 950, angle: 2.7, amp: 2.4, scale: 300, seed: 1.7, haze: 0.09, green: [0.24, 0.48, 0.05] },
  { d: 1400, angle: 3.2, amp: 2.6, scale: 400, seed: 2.9, haze: 0.18, green: [0.15, 0.38, 0.1] },
  { d: 2000, angle: 3.8, amp: 2.8, scale: 540, seed: 4.2, haze: 0.28, green: [0.1, 0.27, 0.22] },
  { d: 2900, angle: 4.4, amp: 3.1, scale: 720, seed: 5.6, haze: 0.34, green: [0.1, 0.24, 0.45] },
  { d: 4200, angle: 5.0, amp: 3.4, scale: 980, seed: 6.8, haze: 0.42, green: [0.2, 0.32, 0.6] },
];
const EYE_Y = 5; // ridge angles are measured from roughly the camera's height
const DEG = Math.PI / 180;

/** rolling ridge line: a few incommensurate sines, slightly ridged */
function ridge(x: number, s: number) {
  const a = Math.sin(x * 1.0 + s) * 0.5 + Math.sin(x * 2.37 + s * 2.1) * 0.28 + Math.sin(x * 5.1 + s * 3.3) * 0.12;
  const r = 1 - Math.abs(Math.sin(x * 0.61 + s * 1.3));
  return a * 0.75 + r * 0.45 - 0.2;
}

function buildGeometry() {
  const NX = 360;
  const pos: number[] = [];
  const layer: number[] = [];
  const below: number[] = []; // depth below the crest, in view-angle units (radians)
  const slope: number[] = [];
  const idx: number[] = [];
  LAYERS.forEach((L, li) => {
    const half = L.d * 1.7;
    const base = pos.length / 3;
    for (let i = 0; i <= NX; i++) {
      const x = -half + (2 * half * i) / NX;
      const u = x / L.scale;
      const top = EYE_Y + L.d * Math.tan((L.angle + L.amp * ridge(u, L.seed)) * DEG);
      const dy = (ridge(u + 0.01, L.seed) - ridge(u - 0.01, L.seed)) / 0.02; // d(ridge)/du, for flank shading
      // three rows: crest, start of the mist, deep foot (always below the horizon)
      for (const y of [top, top - L.d * 0.03, -L.d * 0.08]) {
        pos.push(x, y, -L.d);
        layer.push(li);
        below.push((top - y) / L.d);
        slope.push(dy);
      }
    }
    for (let i = 0; i < NX; i++) {
      for (let r = 0; r < 2; r++) {
        const a = base + i * 3 + r;
        const b = a + 3;
        idx.push(a, a + 1, b, b, a + 1, b + 1); // faces +z (towards the camera)
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("aLayer", new BufferAttribute(new Float32Array(layer), 1));
  g.setAttribute("aBelow", new BufferAttribute(new Float32Array(below), 1));
  g.setAttribute("aSlope", new BufferAttribute(new Float32Array(slope), 1));
  g.setIndex(idx);
  return g;
}

export function createFarHills() {
  const geo = buildGeometry();
  const offset = uniform(new Vector3());
  const mat = new MeshBasicNodeMaterial();
  mat.fog = false;
  const vInfo = varyingProperty("vec3", "vRidgeInfo"); // layer, below, slope
  const vXY = varyingProperty("vec2", "vRidgeXY");

  mat.positionNode = Fn(() => {
    vInfo.assign(vec3(attribute("aLayer", "float"), attribute("aBelow", "float"), attribute("aSlope", "float")));
    vXY.assign(positionLocal.xy);
    const wp = positionLocal.add(offset).toVar();
    positionPrevious.assign(wp);
    return wp;
  })();

  // distance haze: a sunlit, slightly green-gold veil on the near layers turning to clean sky
  // blue far away. Each end stays saturated (a linear blend of warm yellow and cool blue passes
  // through neutral grey, which is what made the far ridges read as grey fog)
  const hazeNear = vec3(0.62, 0.8, 0.62);
  const hazeFar = vec3(0.42, 0.66, 1.0);
  const sunSide = -Math.sign(SUN_DIR[0]); // sun from the left → flanks rising to the right face it
  mat.colorNode = Fn(() => {
    const li = vInfo.x;
    const pick = (f: (l: Layer) => number) =>
      LAYERS.reduceRight((acc: N, L, i) => li.lessThan(i + 0.5).select(float(f(L)), acc), float(f(LAYERS[LAYERS.length - 1])));
    const g = vec3(pick((L) => L.green[0]), pick((L) => L.green[1]), pick((L) => L.green[2]));
    const hz = pick((L) => L.haze);
    // sunlit vs. shaded flanks
    const lit = smoothstep(-0.6, 0.6, vInfo.z.mul(sunSide)).mul(0.35).add(0.8);
    const c = g.mul(lit).toVar();
    // woods & meadows on the nearer layers
    // patchwork painted along the contours: field strips, hedgerows, a few copses
    const nearL = float(1).sub(smoothstep(1.5, 3.5, li));
    const wob = noiseNode(vXY.div(vec2(420, 90)).add(li.mul(0.37))).r;
    const rows = vInfo.y.mul(li.mul(-14).add(150)).add(wob.mul(2.2));
    const strip = noiseNode(vec2(floor(rows), vXY.x.div(380)).mul(vec2(0.37, 1))).g;
    // fields alternate between sunlit yellow-green and deeper green, as in the concept
    c.assign(mix(c, c.mul(mix(vec3(0.82, 0.95, 1.2), vec3(1.25, 1.06, 0.6), strip)), nearL.mul(0.7)));
    const hedge = smoothstep(0.86, 0.95, fract(rows)).mul(nearL);
    const treeCol = mix(vec3(0.05, 0.2, 0.05), vec3(0.07, 0.22, 0.1), li.div(3)); // blue-green woods
    c.assign(mix(c, treeCol, hedge.mul(0.15)));

    // lone trees and small groups, at true size: each crown is a cluster of round lobes
    // (a cauliflower silhouette), lit from the upper left, darker and bluer than the meadow,
    // sitting on a short contact shadow
    const dL = pick((L) => L.d);
    const cellSize = vec2(40, 20);
    const cid = floor(vXY.div(cellSize));
    const hh = (k: number) => fract(sin(cid.x.mul(127.1).add(cid.y.mul(311.7)).add(li.mul(74.7)).add(k * 19.19)).mul(43758.5453));
    const nTrees = floor(pow(hh(1), 2).mul(3)).add(1); // mostly lone trees, some groups of 2–3
    const cc = cid.add(vec2(hh(2).mul(0.1).add(0.45), hh(3).mul(0.1).add(0.5))).mul(cellSize);
    // decided per tree group (not per pixel), so a crown is never cut: the crest height at the
    // group's own x (the same ridge() the mesh is built from), and the whole group clear below it
    const sd = pick((L) => L.seed);
    const u = cc.x.div(pick((L) => L.scale));
    const rdg = sin(u.add(sd))
      .mul(0.5)
      .add(sin(u.mul(2.37).add(sd.mul(2.1))).mul(0.28))
      .add(sin(u.mul(5.1).add(sd.mul(3.3))).mul(0.12))
      .mul(0.75)
      .add(float(1).sub(abs(sin(u.mul(0.61).add(sd.mul(1.3))))).mul(0.45))
      .sub(0.2);
    const crest = tan(pick((L) => L.angle).add(pick((L) => L.amp).mul(rdg)).mul(DEG)).mul(dL).add(EYE_Y);
    const ccBelow = crest.sub(cc.y).div(dL);
    const present = hh(0).lessThan(0.6).and(ccBelow.greaterThan(float(8.5).div(dL)) as N).and(li.lessThan(1.5));
    const Ld = normalize(vec3(-0.6, 0.62, 0.5));
    const leafLit = vec3(0.13, 0.3, 0.05);
    const leafSh = vec3(0.03, 0.1, 0.06);
    If(present, () => {
      for (let i = 0; i < 3; i++) {
        const on = nTrees.greaterThan(i + 0.5).select(float(1), float(0));
        const r = mix(4.5, 6.5, fract(hh(4).add(i * 0.37)));
        const ci = cc.add(vec2(float(i).sub(nTrees.sub(1).mul(0.5)).mul(r.mul(1.25)), fract(hh(5).add(i * 0.61)).sub(0.5).mul(r.mul(0.3))));
        // contact shadow: a flat ellipse at the foot, reaching a little to the right
        const qs = vXY.sub(ci).sub(vec2(r.mul(0.35), r.mul(-0.95))).div(vec2(r.mul(1.25), r.mul(0.3)));
        c.assign(mix(c, c.mul(vec3(0.45, 0.55, 0.62)), smoothstep(1.0, 0.75, qs.length()).mul(on).mul(0.8)));
        // crown: 4 lobes (big centre, upper-left, upper-right, low side); the nearest surface wins
        const zBest = float(-1).toVar();
        const nBest = vec3(0, 0, 1).toVar();
        const lobes: [number, number, number][] = [[0, 0, 1], [-0.42, 0.42, 0.62], [0.4, 0.36, 0.58], [0.55, -0.25, 0.55]];
        lobes.forEach(([ox, oy, rr], j) => {
          const jit = fract(hh(6).add(i * 0.29 + j * 0.53)).sub(0.5).mul(0.2);
          const q = vXY.sub(ci.add(vec2(ox + 0, oy).add(jit).mul(r))).div(r.mul(rr));
          const d2 = q.dot(q);
          const z = sqrt(max(float(1).sub(d2), 0)).mul(rr).add(rr * 0.02 - 1).add(d2.lessThan(1).select(float(1), float(-9)));
          If(z.greaterThan(zBest), () => {
            zBest.assign(z);
            nBest.assign(vec3(q.x, q.y, sqrt(max(float(1).sub(d2), 0))));
          });
        });
        const col = mix(leafSh, leafLit, smoothstep(0.3, 0.5, nBest.dot(Ld))).mul(lit);
        c.assign(mix(c, col, zBest.greaterThan(-1).select(on, float(0))));
      }
    });
    // haze: per-layer distance haze + mist pooling below each crest
    const mist = smoothstep(0.006, 0.05, vInfo.y).mul(li.mul(0.05).add(0.02)); // barely any on the near layers, thicker far
    // distance haze from green-gold (near) to sky blue (far); the valley mist is a lighter tint of
    // the same haze, so it lifts the feet of the ridges without greying them
    const haze = mix(hazeNear, hazeFar, smoothstep(0, 1, li.div(LAYERS.length - 1)));
    c.assign(mix(c, haze, hz));
    c.assign(mix(c, mix(haze, vec3(0.86, 0.94, 1.0), 0.45), mist));
    return vec4(c, 1);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = "ridges";
  return {
    mesh,
    /** ride along with the rider so the ridges keep their place on screen */
    update(riderZ: number) {
      offset.value.set(0, 0, riderZ);
    },
  };
}
