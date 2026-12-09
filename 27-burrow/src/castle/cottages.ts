import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, IcosahedronGeometry, InstancedBufferGeometry, Mesh, SphereGeometry } from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  Fn,
  If,
  attribute,
  cameraViewMatrix,
  cos,
  float,
  floor,
  fract,
  instanceIndex,
  mix,
  normalize,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { LOOP_LENGTH, SUN_DIR } from "./config";
import { U, noiseNode, type N } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";

/**
 * Khutir homesteads: a whitewashed khata with a thick thatched hip roof, blue
 * window frames and a dark plinth, flanked by pyramidal poplars and a round
 * orchard tree. World-anchored like the pylons: a fixed set per loop-length
 * tile, so the layout repeats exactly every loop.
 */
// [x, z within the tile, yaw] — kept clear of the road (x≈11) and the power line (x=31)
export const SITES: [number, number, number][] = [
  [-78, 24, 0.25],
  [-150, 112, -0.35],
  [96, 64, 0.55],
  [-245, 70, 0.1],
  [175, 140, -0.45],
  [-330, 140, 0.6],
];
export const K_START = -1;
export const K_COUNT = 26; // tiles: out to ~4 km

/** cypress positions around each khata, in its local frame: [x, z, height] */
export const HOMESTEAD_TREES: [number, number, number][] = [
  [-6.5, -6, 16],
  [-3.5, -8.5, 19],
  [8.5, -5.5, 14],
];

/** the orchard tree beside each khata (local frame): position, crown centre height, lobes [x, y, z, r] */
const TREE_AT: [number, number] = [9.5, 5.5];
const CROWN_Y = 5.0;
const CROWN_LOBES: [number, number, number, number][] = [
  [0, 0, 0, 2.5],
  [-1.7, 0.7, 0.5, 1.9],
  [1.6, 0.9, -0.3, 2.0],
  [0.3, 2.0, 0.2, 1.8],
  [-0.8, -0.7, -1.6, 1.7],
  [1.3, -0.6, 1.5, 1.7],
  [-1.9, -0.5, 1.5, 1.4],
  [0.7, 1.4, -1.8, 1.5],
  [-0.5, 1.7, 1.6, 1.4],
  [2.4, -0.3, -1.3, 1.2],
];

// parts
const WALL = 0, PLINTH = 1, ROOF = 2, FRAME = 3, GLASS = 4, DOOR = 5, CHIMNEY = 6, POPLAR = 7, TREE = 8, TRUNK = 9;

function tag(g: BufferGeometry, part: number) {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute("uv");
  const n = ng.getAttribute("position").count;
  ng.setAttribute("part", new BufferAttribute(new Float32Array(n).fill(part), 1));
  return ng;
}
const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, part: number) =>
  tag(new BoxGeometry(sx, sy, sz).translate(x, y, z), part);

function hipRoof(L: number, D: number, h: number, rh: number, o: number) {
  const X = L / 2 + o, Z = D / 2 + o, r = Math.max(L / 2 - D / 2, 0.3);
  const A = [-X, h, Z], B = [X, h, Z], C = [X, h, -Z], Dd = [-X, h, -Z];
  const R1 = [-r, h + rh, 0], R2 = [r, h + rh, 0];
  const tris = [A, B, R2, A, R2, R1, C, Dd, R1, C, R1, R2, B, C, R2, Dd, A, R1];
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(tris.flat()), 3));
  g.computeVertexNormals();
  return tag(g, ROOF);
}

function homestead() {
  const L = 10, D = 5.6, H = 2.9;
  const parts: BufferGeometry[] = [];
  parts.push(box(L, H + 2.5, D, 0, (H - 2.5) / 2, 0, WALL)); // walls go 2.5 m into the ground for slopes
  parts.push(box(L + 0.12, 0.55, D + 0.12, 0, 0.12, 0, PLINTH));
  parts.push(box(L + 0.12, 2.5, D + 0.12, 0, -1.4, 0, PLINTH));
  parts.push(hipRoof(L, D, H, 3.4, 0.75));
  // windows on the long sides, door at the front
  for (const s of [1, -1]) {
    for (const wx of [-3.2, -0.9, 2.6]) {
      if (s === 1 && wx === -0.9) continue; // the door goes here
      parts.push(box(1.15, 1.25, 0.1, wx, 1.65, s * (D / 2 + 0.03), FRAME));
      parts.push(box(0.85, 0.95, 0.12, wx, 1.65, s * (D / 2 + 0.05), GLASS));
    }
  }
  parts.push(box(1.0, 2.0, 0.1, -0.9, 1.0, D / 2 + 0.04, DOOR));
  parts.push(box(0.8, 2.2, 0.8, 2.2, H + 2.6, -0.6, CHIMNEY));
  // pyramidal poplars behind the house, a round orchard tree to the side
  const poplar = (x: number, z: number, h: number) => {
    parts.push(tag(new CylinderGeometry(0.18, 0.28, 2.5, 6).translate(x, 1.0, z), TRUNK));
    parts.push(tag(new SphereGeometry(1, 10, 12).scale(1.5, h / 2, 1.5).translate(x, 1.6 + h / 2, z), POPLAR));
  };
  void poplar; // cypresses are impostors now (cypresses.ts), placed at HOMESTEAD_TREES
  // orchard tree: a trunk forking into two limbs under a cauliflower crown of overlapping lobes
  const [tx, tz] = TREE_AT;
  parts.push(tag(new CylinderGeometry(0.2, 0.34, 3.0, 7).translate(tx, 1.2, tz), TRUNK));
  for (const [ax, az] of [[0.5, 0.15], [-0.45, -0.2]]) {
    const limb = new CylinderGeometry(0.1, 0.16, 1.8, 5).translate(0, 0.9, 0);
    limb.rotateZ(-ax).rotateX(az).translate(tx, 2.5, tz);
    parts.push(tag(limb, TRUNK));
  }
  for (const [x, y, z, r] of CROWN_LOBES)
    parts.push(tag(new IcosahedronGeometry(r, 1).translate(tx + x, CROWN_Y + y, tz + z), TREE));

  const merged = mergeGeometries(parts, false)!;
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", merged.getAttribute("position"));
  g.setAttribute("normal", merged.getAttribute("normal"));
  g.setAttribute("part", merged.getAttribute("part"));
  g.instanceCount = K_COUNT * SITES.length;
  return g;
}

const pick = (i: N, f: (s: [number, number, number]) => number) =>
  SITES.reduceRight((acc: N, s, j) => i.lessThan(j + 0.5).select(float(f(s)), acc), float(f(SITES[SITES.length - 1])));

export function createCottages() {
  const mat = new StylizedMaterial({ wrap: 0.3, ambient: 1.05 });
  const vYaw = varyingProperty("float", "vCotYaw");
  const vSeed = varyingProperty("float", "vCotSeed");
  const rotY = (p: N, yaw: N) => vec3(p.x.mul(cos(yaw)).add(p.z.mul(sin(yaw))), p.y, p.z.mul(cos(yaw)).sub(p.x.mul(sin(yaw))));

  mat.positionNode = worldPosition(() => {
    const i = instanceIndex.toFloat();
    const site = i.mod(SITES.length);
    const k = float(K_START).add(floor(i.div(SITES.length)));
    const tc = floor(U.camPos.z.div(LOOP_LENGTH));
    const x = pick(site, (s) => s[0]);
    const z = tc.sub(k).mul(LOOP_LENGTH).add(pick(site, (s) => s[1]));
    const yaw = pick(site, (s) => s[2]);
    const dist = z.sub(U.camPos.z).abs();
    const y = terrainTSL(x, z, dist).x.sub(0.15);
    vYaw.assign(yaw);
    vSeed.assign(site.div(SITES.length));
    const w = rotY(attribute("position", "vec3"), yaw).add(vec3(x, y, z));
    return vec3(w.x, w.y.sub(curvature(w)), w.z);
  });
  mat.normalNode = Fn(() => {
    const n = attribute("normal", "vec3").toVar();
    const isTree = attribute("part", "float").greaterThan(TREE - 0.5).and(attribute("part", "float").lessThan(TREE + 0.5));
    // foliage: blend each lobe's normal with the direction from the crown centre, so the crown
    // is shaded as one soft mass with only a hint of the lobes
    const radial = normalize(attribute("position", "vec3").sub(vec3(TREE_AT[0], CROWN_Y + 0.4, TREE_AT[1])));
    n.assign(isTree.select(normalize(mix(n, radial, 0.6)), n));
    return cameraViewMatrix.mul(vec4(rotY(n, vYaw), 0)).xyz.normalize();
  })();

  mat.colorNode = Fn(() => {
    const part = attribute("part", "float");
    const lp = attribute("position", "vec3");
    const is = (p: number) => part.greaterThan(p - 0.5).and(part.lessThan(p + 0.5));
    // painted light: how squarely each face meets the sun (the wrap lighting alone leaves the
    // roof planes and walls nearly equal)
    // the key leans further sideways than the sun itself: with the sun behind-left of the usual
    // view, the true sun direction lights the front and the side equally and they merge
    const key = vec3(SUN_DIR[0] * 1.8, SUN_DIR[1], SUN_DIR[2] * 0.4).normalize();
    const ndl = rotY(attribute("normal", "vec3"), vYaw).dot(key);
    const lit = smoothstep(-0.3, 0.75, ndl);
    const c = vec3(0.92, 0.9, 0.84).toVar(); // whitewash
    c.mulAssign(mix(vec3(0.8, 0.84, 0.95), vec3(1.03, 1.0, 0.97), lit)); // shaded walls cool, sunlit warm
    // a little grime near the ground, and the deep thatch eave's shade along the top of the walls
    c.mulAssign(mix(0.82, 1, smoothstep(0.2, 1.6, lp.y)));
    c.mulAssign(mix(1, 0.55, smoothstep(2.0, 2.85, lp.y)));
    If(is(PLINTH), () => c.assign(vec3(0.2, 0.25, 0.42)));
    If(is(ROOF), () => {
      // thatch: golden straw with combed streaks and darker eaves
      const n = noiseNode(lp.xz.mul(vec2(0.15, 0.4)).add(vSeed.mul(7))).r;
      const streak = fract(lp.x.mul(2.3).add(lp.z.mul(2.3)).add(n.mul(2))).mul(0.18);
      // weathered golden-brown straw: clearly darker and warmer than the whitewash, so the roof
      // reads as its own mass and its sunlit and shaded planes separate
      const base = mix(vec3(0.26, 0.16, 0.06), vec3(0.42, 0.28, 0.1), n);
      const eave = smoothstep(2.9, 3.8, lp.y).mul(0.4).add(0.6);
      // the cut edge of the thick thatch: a dark band along the eave
      const edge = smoothstep(3.3, 3.0, lp.y);
      const shade = mix(vec3(0.62, 0.62, 0.72), vec3(1.18, 1.08, 0.92), lit); // sunlit planes golden, shaded ones cool
      c.assign(base.mul(float(1).sub(streak)).mul(eave).mul(shade).mul(mix(1, 0.45, edge)));
    });
    If(is(FRAME), () => c.assign(vec3(0.12, 0.3, 0.72)));
    If(is(GLASS), () => c.assign(vec3(0.04, 0.06, 0.1)));
    If(is(DOOR), () => c.assign(vec3(0.3, 0.18, 0.09)));
    If(is(CHIMNEY), () => c.assign(vec3(0.85, 0.8, 0.74)));
    If(is(POPLAR), () => c.assign(mix(vec3(0.03, 0.13, 0.025), vec3(0.08, 0.22, 0.04), smoothstep(0, 18, lp.y))));
    If(is(TREE), () => {
      // leaf clumps: noise patches, darker and bluer underneath and inside, sunny yellow-green on top
      const q = lp.sub(vec3(TREE_AT[0], CROWN_Y, TREE_AT[1]));
      const clump = noiseNode(lp.xy.mul(0.35).add(lp.z.mul(0.27)).add(vSeed.mul(5))).r;
      const top = smoothstep(-2.2, 2.8, q.y);
      const leaf = mix(vec3(0.025, 0.1, 0.045), vec3(0.11, 0.27, 0.04), top);
      c.assign(leaf.mul(mix(0.72, 1.15, clump)));
    });
    If(is(TRUNK), () => c.assign(vec3(0.16, 0.12, 0.08)));
    return vec4(c, 1);
  })();

  const mesh = new Mesh(homestead(), mat);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "cottages";
  return mesh;
}
