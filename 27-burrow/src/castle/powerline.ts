import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  TorusGeometry,
  Group,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  Quaternion,
  Vector3,
} from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Fn, attribute, cross, float, floor, instanceIndex, max, mix, normalWorld, normalize, positionLocal, sin, smoothstep, vec3, vec4 } from "three/tsl";
import { LOOP_LENGTH, LOOP_SECONDS, PYLON_SPACING, PYLON_X } from "./config";
import { U, type N } from "./globals";
import { worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";

/**
 * A high-voltage line running parallel to the road: lattice pylons every
 * PYLON_SPACING metres, world-anchored (instance k sits at a fixed world z),
 * and sagging conductors between them. Two spans per loop, so it loops.
 */
const SP = PYLON_SPACING;
const SPANS_PER_LOOP = LOOP_LENGTH / SP;
const K_START = -2; // a couple of pylons behind the camera
const K_COUNT = 58; // out to ~4.5 km

// cross-arms: [height, half span]; conductors hang INSULATOR below the tips
const ARMS: [number, number][] = [
  [23, 7.5],
  [29.5, 6.5],
  [36, 5.5],
];
const INSULATOR = 2.2;
const PEAK = 40.5;

/* ---------------------------------------------------------------- pylon mesh */

// per-vertex material id: steel, insulator (dark glazed porcelain), concrete footing
const STEEL = 0;
const INSUL = 1;
const CONCRETE = 2;
const tag = (g: BufferGeometry, m: number) => {
  const n = g.getAttribute("position").count;
  g.setAttribute("aMat", new BufferAttribute(new Float32Array(n).fill(m), 1));
  return g;
};

/** a steel member from a to b: a solid rectangular bar whose faces line up with the tower
 *  (legs: faces ±x / ±z; bracing: a flat face out of the tower face, edges along it). From
 *  the road we see two faces of every member, one in the light and one in shade: the crisp
 *  lit/dark split of the painted reference. `depth` < 1 makes flat bars (bracing). */
function beam(parts: BufferGeometry[], a: Vector3, b: Vector3, t: number, depth = 1) {
  const d = b.clone().sub(a);
  const len = d.length();
  const dir = d.clone().normalize();
  // legs/posts: u along the tower's z, so the faces are ±x / ±z; others: u out of the plane
  // the member lies in (with the up axis), v along that plane
  const ref = Math.abs(dir.y) > 0.9 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
  const u = new Vector3().crossVectors(dir, ref).normalize();
  const v = new Vector3().crossVectors(u, dir).normalize();
  const g = new BoxGeometry(t, len, t * depth);
  g.applyMatrix4(new Matrix4().makeBasis(u, dir, v).setPosition(a.clone().add(b).multiplyScalar(0.5)));
  parts.push(tag(g, STEEL));
}

/** a gusset band where bracing meets a leg */
function gusset(parts: BufferGeometry[], p: Vector3, t: number) {
  const g = new BoxGeometry(t * 1.45, 0.3, t * 1.45);
  g.translate(p.x, p.y, p.z);
  parts.push(tag(g, STEEL));
}

/** a string of glazed insulator discs hanging from `top`, ending in a little jumper loop */
function insulator(parts: BufferGeometry[], top: Vector3, length: number) {
  const rod = new CylinderGeometry(0.035, 0.035, length, 6);
  rod.translate(top.x, top.y - length / 2, top.z);
  parts.push(tag(rod, INSUL));
  const n = 11;
  for (let i = 0; i < n; i++) {
    const y = top.y - 0.25 - ((length - 0.45) * i) / (n - 1);
    const disc = new CylinderGeometry(0.2, 0.24, 0.07, 12);
    disc.translate(top.x, y, top.z);
    parts.push(tag(disc, INSUL));
  }
  // jumper: a loop of conductor below the string (along the line, z)
  const loop = new TorusGeometry(0.42, 0.035, 5, 14, Math.PI);
  loop.rotateY(Math.PI / 2);
  loop.rotateX(Math.PI);
  loop.translate(top.x, top.y - length, top.z);
  parts.push(tag(loop, STEEL));
}

/** half width of the tower body at height y: a flared base, a slim waist, a narrow head */
function hw(y: number) {
  const keys: [number, number][] = [
    [0, 4.2],
    [8, 2.4],
    [26, 1.15],
    [36, 0.9],
    [PEAK, 0.3],
  ];
  for (let i = 0; i < keys.length - 1; i++) {
    const [y0, w0] = keys[i];
    const [y1, w1] = keys[i + 1];
    if (y <= y1) return w0 + ((w1 - w0) * (y - y0)) / (y1 - y0);
  }
  return keys[keys.length - 1][1];
}

/** a cross-arm: a tapering box truss from the tower body out to the conductor tip */
function crossArm(parts: BufferGeometry[], y: number, span: number, s: number) {
  const root = hw(y);
  const tip = new Vector3(s * span, y, 0);
  const H = 1.9; // truss depth at the root
  const bz = 0.8; // half width at the root
  const chord = (dy: number, z: number) => [new Vector3(s * root, y + dy, z), tip.clone().add(new Vector3(0, dy * 0.12, z * 0.15))] as const;
  const chords = [chord(0, -bz), chord(0, bz), chord(H, -bz * 0.6), chord(H, bz * 0.6)];
  for (const [a, b] of chords) beam(parts, a, b, 0.24, 0.6);
  // zigzag lacing on the four faces
  const P = 5;
  const at = (c: readonly [Vector3, Vector3], t: number) => c[0].clone().lerp(c[1], t);
  const faces: [number, number][] = [
    [0, 1], // bottom
    [2, 3], // top
    [0, 2], // back
    [1, 3], // front
  ];
  for (const [i, j] of faces) {
    for (let k = 0; k < P; k++) {
      const t0 = k / P;
      const t1 = (k + 1) / P;
      beam(parts, at(chords[i], t0), at(chords[j], t1), 0.13, 0.5);
      if (k > 0) beam(parts, at(chords[i], t0), at(chords[j], t0), 0.11, 0.5);
    }
  }
  insulator(parts, tip, INSULATOR);
}

function pylonGeometry() {
  const parts: BufferGeometry[] = [];
  const P = (sx: number, y: number, sz: number) => new Vector3(sx * hw(y), y, sz * hw(y));
  const levels = [0, 4, 8, 11.5, 14.5, 17.5, 20.5, 23, 26, 29.5, 33, 36, PEAK];
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  // legs: heavy at the foot, lighter towards the head; concrete footings
  for (const [sx, sz] of corners) {
    for (let i = 0; i < levels.length - 1; i++) {
      const t = i < 3 ? 0.5 : i < 8 ? 0.4 : 0.32;
      beam(parts, P(sx, levels[i], sz), P(sx, levels[i + 1], sz), t);
      if (i > 0) gusset(parts, P(sx, levels[i], sz), t);
    }
    const foot = new BoxGeometry(1.3, 1.0, 1.3);
    foot.translate(sx * hw(0), 0.05, sz * hw(0));
    parts.push(tag(foot, CONCRETE));
  }
  // faces: horizontals + X bracing
  for (let f = 0; f < 4; f++) {
    const [ax, az] = corners[f];
    const [bx, bz] = corners[(f + 1) % 4];
    for (let i = 0; i < levels.length - 1; i++) {
      const y0 = levels[i];
      const y1 = levels[i + 1];
      if (y0 > 0) beam(parts, P(ax, y0, az), P(bx, y0, bz), 0.22, 0.45);
      beam(parts, P(ax, y0, az), P(bx, y1, bz), 0.2, 0.45);
      beam(parts, P(bx, y0, bz), P(ax, y1, az), 0.2, 0.45);
    }
  }
  for (const [y, span] of ARMS) for (const s of [-1, 1]) crossArm(parts, y, span, s);
  // earth-wire peak
  beam(parts, new Vector3(-1.5, PEAK - 0.6, 0), new Vector3(1.5, PEAK - 0.6, 0), 0.2);
  beam(parts, new Vector3(0, PEAK - 1.5, 0), new Vector3(0, PEAK + 0.5, 0), 0.22);

  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false)!;
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", merged.getAttribute("position"));
  g.setAttribute("normal", merged.getAttribute("normal"));
  g.setAttribute("aMat", merged.getAttribute("aMat"));
  g.instanceCount = K_COUNT;
  console.log(`[pylon] ${parts.length} parts, ${merged.getAttribute("position").count} verts`);
  return g;
}

/** world position of the foot of pylon `k` (relative index; 0 = the pylon at/behind the camera) */
const pylonBase = (k: N) => {
  const tc = floor(U.camPos.z.div(SP));
  const z = tc.sub(k).mul(SP);
  const dist = z.sub(U.camPos.z).abs();
  const y = terrainTSL(float(PYLON_X), z, dist).x.sub(0.3);
  return vec3(PYLON_X, y, z);
};

/* ---------------------------------------------------------------- conductors */

const NS = 40; // segments per span
const CONDUCTORS = ARMS.length * 2 + 1;

function cableGeometry() {
  const pos: number[] = [];
  for (let i = 0; i <= NS; i++) {
    const s = i / NS;
    pos.push(s, -1, 0, s, 1, 0);
  }
  const idx: number[] = [];
  for (let i = 0; i < NS; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.instanceCount = (K_COUNT - 1) * CONDUCTORS;
  return g;
}

/** attachment point of conductor c (0..6) in pylon-local space */
const attach = (c: N) => {
  const arm = floor(c.div(2));
  const side = c.mod(2).mul(2).sub(1);
  const span = select3(arm, ARMS[0][1], ARMS[1][1], ARMS[2][1]);
  const y = select3(arm, ARMS[0][0], ARMS[1][0], ARMS[2][0]).sub(INSULATOR);
  const isEarth = c.greaterThan(5.5);
  return isEarth.select(vec3(0, PEAK - 0.6, 0), vec3(side.mul(span), y, 0));
};
const select3 = (i: N, a: number, b: number, c: number) =>
  i.lessThan(0.5).select(float(a), i.lessThan(1.5).select(float(b), float(c)));

export function createPowerLine() {
  const group = new Group();
  group.name = "powerline";

  // pylons
  // painted steel: own cel shading (sunlit warm grey / deep navy shade), not the soft sky
  // ambient that washed the towers out; the scene's warm haze (fog) still applies
  const pm = new MeshBasicNodeMaterial();
  pm.positionNode = worldPosition(() => {
    const base = pylonBase(float(K_START).add(instanceIndex.toFloat()));
    const w = positionLocal.add(base);
    return vec3(w.x, w.y.sub(curvature(w)), w.z);
  });
  // art-directed key for the steel: the real sun's side, but raking across the towers
  // (as in the concept) instead of from behind the camera
  // (from the road we see the towers' left and front faces: left/top in the light, front in shade)
  const L = normalize(vec3(-0.82, 0.55, -0.12));
  pm.colorNode = Fn(() => {
    const n = normalize(normalWorld);
    const ndl = n.dot(L);
    const m = attribute("aMat", "float");
    // measured from the painted reference: sunlit faces warm beige, shaded faces a neutral
    // mid-dark grey (not navy, not black); up-facing shade picks up a touch of cool sky
    const sky = n.y.mul(0.5).add(0.5).clamp();
    const shade = mix(vec3(0.085, 0.087, 0.084), vec3(0.11, 0.12, 0.13), sky);
    const mid = vec3(0.2, 0.18, 0.15);
    const lit = vec3(0.47, 0.37, 0.26);
    const steel = mix(mix(shade, mid, smoothstep(0.0, 0.06, ndl)), lit, smoothstep(0.22, 0.3, ndl)).toVar();
    // weathering: painted steel darkens towards the foot (dust, ground bounce in shadow)
    steel.mulAssign(mix(0.78, 1, smoothstep(0, 9, positionLocal.y)));
    // glazed porcelain: near-black with a crisp sun glint on the rims
    const glint = smoothstep(0.55, 0.75, ndl);
    const insul = mix(vec3(0.02, 0.022, 0.03), vec3(0.3, 0.3, 0.32), glint);
    const concrete = mix(vec3(0.12, 0.12, 0.13), vec3(0.5, 0.48, 0.45), smoothstep(0.0, 0.2, ndl));
    const c = m.lessThan(0.5).select(steel, m.lessThan(1.5).select(insul, concrete));
    return vec4(c, 1);
  })();
  const pylons = new Mesh(pylonGeometry(), pm);
  pylons.frustumCulled = false;
  pylons.castShadow = true;
  pylons.receiveShadow = true;
  group.add(pylons);

  // conductors
  const cm = new MeshBasicNodeMaterial();
  cm.positionNode = worldPosition(() => {
    const i = instanceIndex.toFloat();
    const k = float(K_START).add(floor(i.div(CONDUCTORS)));
    const c = i.mod(CONDUCTORS);
    const off = attach(c);
    const a = pylonBase(k).add(off); // near end
    const b = pylonBase(k.add(1)).add(off); // far end
    const s = positionLocal.x;
    const bow = s.mul(float(1).sub(s)).mul(4);
    const isEarth = c.greaterThan(5.5);
    const sag = isEarth.select(float(2.4), float(3.4));
    // gentle sway; phase from the span's world index mod spans-per-loop → periodic
    const worldIdx = floor(U.camPos.z.div(SP)).sub(k);
    const ph = worldIdx.mod(SPANS_PER_LOOP).mul(1.9).add(c.mul(0.7));
    const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
    const sway = sin(T.mul(4).add(ph)).mul(0.28).mul(bow);
    const p = mix(a, b, s).sub(vec3(0, sag.mul(bow), 0)).add(vec3(sway, 0, 0));
    // camera-facing ribbon, never thinner than ~1px
    const toCam = U.camPos.sub(p);
    const dist = toCam.length();
    const side = normalize(cross(b.sub(a), toCam));
    const w = max(float(0.024), dist.mul(0.00095));
    const q = p.add(side.mul(positionLocal.y.mul(w).mul(0.5)));
    return vec3(q.x, q.y.sub(curvature(q)), q.z);
  });
  cm.colorNode = Fn(() => vec4(0.06, 0.065, 0.08, 1))();
  const cables = new Mesh(cableGeometry(), cm);
  cables.frustumCulled = false;
  group.add(cables);

  return group;
}
