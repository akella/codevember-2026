// What stands about the city besides buildings: palms (avenues, the promenade, yards), round trees (parks, yards,
// plazas), street lights, machinery on the roofs, parked cars, and the pier with its wheel. All instanced.
import * as TSL from "three/tsl";
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Group,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Shape,
  TorusGeometry,
  Vector3,
} from "three/webgpu";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BLOCK, K, LOT, STREET, type Lot, type PlanOpts } from "./plan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { vec3, float, fract, mix, smoothstep, select, sin, dot, attribute, positionWorld, abs, mx_noise_float } = T;

const tag = (g: BufferGeometry, k: number) => {
  const n = g.attributes.position.count;
  g.setAttribute("aPart", new Float32BufferAttribute(new Float32Array(n).fill(k), 1));
  if (!g.attributes.uv) g.setAttribute("uv", new Float32BufferAttribute(new Float32Array(n * 2), 2));
  return g.index ? g.toNonIndexed() : g;
};

// a palm, 1 m tall (scaled per instance): a leaning, tapering trunk and a crown of drooping fronds
function palmGeometry() {
  const parts: BufferGeometry[] = [];
  const seg = 7;
  const P: number[] = [];
  const ring = 5;
  const at = (t: number) => new Vector3(0.06 * t * t, t, 0); // a gentle lean
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg;
    const t1 = (i + 1) / seg;
    const r0 = 0.028 * (1 - 0.45 * t0);
    const r1 = 0.028 * (1 - 0.45 * t1);
    const a = at(t0);
    const b = at(t1);
    for (let k = 0; k < ring; k++) {
      const u0 = (k / ring) * Math.PI * 2;
      const u1 = ((k + 1) / ring) * Math.PI * 2;
      const p = (c: Vector3, r: number, u: number) => [c.x + Math.cos(u) * r, c.y, c.z + Math.sin(u) * r];
      P.push(...p(a, r0, u0), ...p(b, r1, u0), ...p(b, r1, u1), ...p(a, r0, u0), ...p(b, r1, u1), ...p(a, r0, u1));
    }
  }
  const trunk = new BufferGeometry();
  trunk.setAttribute("position", new Float32BufferAttribute(P, 3));
  trunk.computeVertexNormals();
  parts.push(tag(trunk, 0));
  // fronds: many, each an arching strip folded along its rib (cut into leaflets by the material), drooping more the
  // lower and older it is; a few dead ones hanging down the trunk
  const top = at(1);
  const nf = 22;
  let fr = 9;
  const rr = () => ((fr = (fr * 16807) % 2147483647) / 2147483647);
  for (let f = 0; f < nf; f++) {
    const yaw = (f / nf) * Math.PI * 2 * 3.0 + rr() * 0.5; // three turns of a spiral
    const tier = f / nf; // 0: the youngest, standing up; 1: the oldest, hanging
    const lift = 0.55 - 0.9 * tier + 0.15 * rr();
    const L = 0.3 + 0.08 * rr() - (tier > 0.9 ? 0.05 : 0);
    const Q: number[] = [];
    const U: number[] = [];
    const n = 8;
    const pt = (t: number, side: number) => {
      const out = t * L * Math.cos(lift * 0.6);
      const up = Math.sin(lift) * t * L - t * t * L * (0.45 + 0.4 * tier);
      const w = 0.075 * Math.sin(Math.min(1, t * 1.25 + 0.08) * Math.PI) * (1 - 0.35 * t);
      const fold = Math.abs(side) * w * 0.45;
      const x = Math.cos(yaw) * out - Math.sin(yaw) * side * w;
      const z = Math.sin(yaw) * out + Math.cos(yaw) * side * w;
      return [top.x + x, top.y + up - fold, top.z + z];
    };
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      for (const [s0, s1] of [
        [-1, 0],
        [0, 1],
      ]) {
        const a = pt(t0, s0);
        const b = pt(t1, s0);
        const c = pt(t1, s1);
        const d = pt(t0, s1);
        Q.push(...a, ...b, ...c, ...a, ...c, ...d);
        U.push(t0, s0, t1, s0, t1, s1, t0, s0, t1, s1, t0, s1);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(Q, 3));
    g.setAttribute("uv", new Float32BufferAttribute(U, 2));
    g.computeVertexNormals();
    parts.push(tag(g, tier > 0.92 ? 2 : 1));
  }
  return mergeGeometries(parts)!;
}

// a round tree, 1 m tall: a short trunk and a lumpy crown of a few blobs
function treeGeometry() {
  const trunk = tag(new CylinderGeometry(0.035, 0.05, 0.5, 5).translate(0, 0.25, 0), 0);
  const blob = (x: number, y: number, z: number, r: number, seed: number) => {
    const ico = new IcosahedronGeometry(1, 1);
    ico.deleteAttribute("normal");
    ico.deleteAttribute("uv");
    const g = mergeVertices(ico);
    const p = g.attributes.position;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const d = 1 + 0.18 * Math.sin(v.x * 5 + seed) * Math.sin(v.y * 4 + seed * 2) * Math.sin(v.z * 6 + seed * 3);
      v.multiplyScalar(r * d).add(new Vector3(x, y, z));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return tag(g, 1);
  };
  return mergeGeometries([trunk, blob(0, 0.62, 0, 0.3, 1), blob(0.16, 0.55, 0.08, 0.22, 2), blob(-0.12, 0.7, -0.1, 0.22, 3), blob(0.02, 0.82, 0.12, 0.18, 4)])!;
}

// a plane tree, 1 m tall: a tall pale trunk forking, a broad crown of many lumps lifted clear of the street
function planeTreeGeometry() {
  const trunk = tag(new CylinderGeometry(0.022, 0.032, 0.55, 5).translate(0, 0.275, 0), 0);
  const parts = [trunk];
  let sd = 5;
  const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + r();
    const rad = k === 0 ? 0 : 0.17 + 0.08 * r();
    const ico = new IcosahedronGeometry(1, 1);
    ico.deleteAttribute("normal");
    ico.deleteAttribute("uv");
    const g = mergeVertices(ico);
    const p = g.attributes.position;
    const v = new Vector3();
    const R = k === 0 ? 0.24 : 0.17 + 0.06 * r();
    const c = new Vector3(Math.cos(a) * rad, 0.7 + 0.12 * r() + (k === 0 ? 0.08 : 0), Math.sin(a) * rad);
    const s1 = r() * 10;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const d = 1 + 0.22 * Math.sin(v.x * 5 + s1) * Math.sin(v.y * 4 + s1 * 2) * Math.sin(v.z * 6 + s1 * 3);
      v.set(v.x * R * d, v.y * R * d * 0.78, v.z * R * d).add(c);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    parts.push(tag(g, 1));
  }
  return mergeGeometries(parts)!;
}

// a street light, 1 m = 1 m: pole, arm, head
function lampGeometry() {
  return mergeGeometries([
    tag(new CylinderGeometry(0.07, 0.11, 8, 5).translate(0, 4, 0), 0),
    tag(new BoxGeometry(2.2, 0.1, 0.12).translate(1.0, 7.9, 0), 0),
    tag(new BoxGeometry(0.7, 0.16, 0.32).translate(2.0, 7.82, 0), 2),
  ])!;
}

// a car, 4.5 m, front at +x: a side profile extruded and bevelled, with wheels
export function carGeometry() {
  const s = new Shape();
  const pts: [number, number][] = [
    [-2.25, 0.32],
    [-2.28, 0.72],
    [-2.12, 0.92],
    [-1.35, 0.98],
    [-0.95, 1.4],
    [0.35, 1.44],
    [0.95, 1.0],
    [2.05, 0.88],
    [2.25, 0.62],
    [2.22, 0.32],
  ];
  s.moveTo(...pts[0]);
  for (const p of pts.slice(1)) s.lineTo(...p);
  s.closePath();
  const body = new ExtrudeGeometry(s, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: 2, steps: 1 });
  body.translate(0, 0, -0.81);
  const wheels = [-1.38, 1.38].flatMap((x) => [-0.84, 0.84].map((z) => tag(new CylinderGeometry(0.33, 0.33, 0.24, 10).rotateX(Math.PI / 2).translate(x, 0.33, z), 3)));
  return mergeGeometries([tag(body, 0), ...wheels])!;
}

export function makeProps(o: PlanOpts, lots: Lot[], grid: { N: number; bx0: number; bz0: number; nb: number; centre: [number, number] }, coast: (x: number, z: number) => number, sky: any) {
  const group = new Group();
  let s = 23;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const M = new Matrix4();
  const Q = new Quaternion();
  const Y = new Vector3(0, 1, 0);
  const mk = (geo: BufferGeometry, mat: MeshStandardNodeMaterial, list: Matrix4[], extra?: Float32Array, n = 4) => {
    if (extra) geo.setAttribute("aProp", new InstancedBufferAttribute(extra, n));
    const m = new InstancedMesh(geo, mat, Math.max(1, list.length));
    list.forEach((mm, i) => m.setMatrixAt(i, mm));
    m.count = list.length;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
    return m;
  };
  const aPart = attribute("aPart", "float");
  const aProp = attribute("aProp", "vec4");
  const hazeOut = (mat: MeshStandardNodeMaterial) => {
    mat.outputNode = TSL.Fn(() => {
      const hz = sky.haze();
      return TSL.vec4(mix(T.output.rgb, hz.col, hz.f), T.output.a);
    })();
  };

  // ---- palms ----
  const palms: Matrix4[] = [];
  const palmInfo: number[] = [];
  const addPalm = (x: number, z: number, h: number) => {
    Q.setFromAxisAngle(Y, rnd() * Math.PI * 2);
    M.compose(new Vector3(x, 0, z), Q, new Vector3(h, h, h));
    palms.push(M.clone());
    palmInfo.push(rnd(), rnd(), 0, 0);
  };
  const [cbx, cbz] = grid.centre;
  const NB = grid.nb;
  const x0 = (cbx - NB) * BLOCK;
  const x1 = (cbx + NB) * BLOCK;
  const z0 = (cbz - NB) * BLOCK;
  const z1 = (cbz + NB) * BLOCK;
  // avenues (every third street both ways) get palms on both sidewalks
  for (let k = cbx - NB; k <= cbx + NB; k++) {
    if (((k % 3) + 3) % 3 !== 0) continue;
    for (const side of [-8.6, 8.6])
      for (let z = z0; z < z1; z += 13) {
        const zz = z + rnd() * 2;
        const local = ((zz % BLOCK) + BLOCK) % BLOCK;
        if (local < 12 || local > 88) continue; // not in the crossings
        const x = k * BLOCK + side;
        if (coast(x, zz) > -30) continue;
        addPalm(x, zz, 9 + 7 * rnd());
      }
  }
  for (let k = cbz - NB; k <= cbz + NB; k++) {
    if (((k % 3) + 3) % 3 !== 0 || k === o.heroStreet) continue;
    for (const side of [-8.6, 8.6])
      for (let x = x0; x < x1; x += 13) {
        const xx = x + rnd() * 2;
        const local = ((xx % BLOCK) + BLOCK) % BLOCK;
        if (local < 12 || local > 88) continue;
        const z = k * BLOCK + side;
        if (coast(xx, z) > -30) continue;
        addPalm(xx, z, 9 + 7 * rnd());
      }
  }
  // the promenade: a long line of tall palms, and a looser one on the sand
  {
    const [dx, dz] = o.downtown;
    const [nx, nz] = o.seaDir;
    for (let a = -3200; a < 3200; a += 11) {
      const wav = 70 * Math.sin(a * 0.0021 + 0.7) + 28 * Math.sin(a * 0.0063 + 2.1);
      for (const [off, keep] of [
        [-23, 1],
        [-2, 0.25],
      ] as const) {
        if (rnd() > keep) continue;
        const d = o.coastAt + wav + off;
        const x = dx + nx * d - nz * a;
        const z = dz + nz * d + nx * a;
        if (x < x0 || x > x1 || z < z0 || z > z1) continue;
        addPalm(x, z, 13 + 9 * rnd());
      }
    }
  }
  // yards, parks and plazas
  const trees: Matrix4[] = [];
  const treeInfo: number[] = [];
  const addTree = (x: number, z: number, h: number) => {
    Q.setFromAxisAngle(Y, rnd() * Math.PI * 2);
    M.compose(new Vector3(x, 0, z), Q, new Vector3(h * (0.9 + 0.3 * rnd()), h, h * (0.9 + 0.3 * rnd())));
    trees.push(M.clone());
    treeInfo.push(rnd(), rnd(), 0, 0);
  };
  for (const L of lots) {
    if (L.kind === K.yard) {
      if (rnd() < 0.5) addPalm(L.x + (rnd() - 0.5) * 14, L.z + L.face * (rnd() * 6 - 4), 7 + 6 * rnd());
      if (rnd() < 0.6) addTree(L.x + (rnd() - 0.5) * 14, L.z + (rnd() - 0.5) * 10, 6 + 5 * rnd());
    } else if (L.kind === K.house) {
      if (rnd() < 0.5) addTree(L.x + (rnd() < 0.5 ? -7 : 7), L.z + L.face * 7.5, 5 + 4 * rnd());
    } else if (L.kind === K.park) {
      const n = 3 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) (rnd() < 0.3 ? addPalm : addTree)(L.x + (rnd() - 0.5) * 18, L.z + (rnd() - 0.5) * 18, 8 + 8 * rnd());
    } else if (L.kind === K.plaza) {
      for (const [a, b] of [
        [-6, -6],
        [6, -6],
        [-6, 6],
        [6, 6],
      ])
        if (rnd() < 0.7) addTree(L.x + a, L.z + b, 6 + 3 * rnd());
    }
  }
  // ---- plane trees down both sidewalks of every Eixample street (the avenues have palms), 1.6 m out from the
  // fronts, every 7 m or so; none along the hero's street, where the camera flies ----
  const planes: Matrix4[] = [];
  const planeInfo: number[] = [];
  {
    const avenueX = (x: number) => (((Math.round(x / BLOCK) % 3) + 3) % 3 === 0);
    for (const L of lots) {
      if (L.kind !== K.ring && L.kind !== K.court && L.kind !== K.mural) continue;
      const i = ((L.cx % 4) + 4) % 4;
      const j = ((L.cz % 4) + 4) % 4;
      const lines: [number, number, number, number][] = []; // fixed axis value, along from, along to, axis (0: z fixed)
      if (j === 0) lines.push([L.z - LOT / 2 - 1.6, L.x - LOT / 2, L.x + LOT / 2, 0]);
      if (j === 3) lines.push([L.z + LOT / 2 + 1.6, L.x - LOT / 2, L.x + LOT / 2, 0]);
      if (i === 0) lines.push([L.x - LOT / 2 - 1.6, L.z - LOT / 2, L.z + LOT / 2, 1]);
      if (i === 3) lines.push([L.x + LOT / 2 + 1.6, L.z - LOT / 2, L.z + LOT / 2, 1]);
      for (const [f, a0, a1, ax] of lines) {
        const streetC = Math.round(f / BLOCK) * BLOCK;
        if (ax === 0 && Math.abs(streetC - o.heroStreet * BLOCK) < 1) continue;
        if (ax === 0 ? avenueX(streetC + BLOCK * 3) && false : false) continue;
        // the avenues keep their palms
        if ((((Math.round(streetC / BLOCK) % 3) + 3) % 3 === 0) && Math.round(streetC / BLOCK) !== o.heroStreet) continue;
        for (let a = a0 + 3.5; a < a1; a += 7) {
          // not round the cut corners
          const loc = ((a % BLOCK) + BLOCK) % BLOCK;
          if (loc < 19 || loc > 81) continue;
          const x = ax === 0 ? a + (rnd() - 0.5) : f;
          const z = ax === 0 ? f : a + (rnd() - 0.5);
          if (coast(x, z) > -30) continue;
          const h = 11 + 5 * rnd();
          Q.setFromAxisAngle(Y, rnd() * Math.PI * 2);
          M.compose(new Vector3(x, 0, z), Q, new Vector3(h * (0.85 + 0.3 * rnd()), h, h * (0.85 + 0.3 * rnd())));
          planes.push(M.clone());
          planeInfo.push(0.4 + 0.5 * rnd(), rnd() * 0.75, 1, 0);
        }
      }
    }
  }
  const palmMat = new MeshStandardNodeMaterial({ roughness: 0.75, side: 2 });
  palmMat.alphaTest = 0.5;
  palmMat.opacityNode = TSL.Fn(() => {
    // leaflets: narrow blades angled out from the rib, thinning to the frond's tip
    const uvp = T.uv();
    const t = uvp.x;
    const sd = abs(uvp.y);
    const blade = fract(t.mul(38.0).sub(sd.mul(2.2)));
    const keep = smoothstep(0.62, 0.5, blade).mul(smoothstep(1.0, 0.82, sd.add(t.mul(t).mul(0.35)))).max(select(sd.lessThan(0.08), 1.0, 0.0));
    return select(aPart.greaterThan(0.5), keep, 1.0);
  })();
  palmMat.colorNode = TSL.Fn(() => {
    const k = aProp.x;
    const frond = mix(vec3(0.08, 0.14, 0.045), vec3(0.18, 0.24, 0.08), k).mul(mix(0.75, 1.1, fract(positionWorld.y.mul(1.7))));
    const dry = mix(frond, vec3(0.45, 0.36, 0.18), select(aProp.y.greaterThan(0.85).or(aPart.greaterThan(1.5)), 0.75, 0.0)).mul(mix(0.7, 1.05, T.uv().x));
    const bark = mix(vec3(0.33, 0.27, 0.2), vec3(0.45, 0.38, 0.3), fract(positionWorld.y.mul(2.6)).mul(0.6).add(k.mul(0.4)));
    return select(aPart.greaterThan(0.5), dry, bark);
  })();
  // light through the fronds
  palmMat.emissiveNode = select(aPart.greaterThan(0.5), vec3(0.02, 0.03, 0.006), vec3(0));
  hazeOut(palmMat);
  const palmMesh = mk(palmGeometry(), palmMat, palms, new Float32Array(palmInfo));
  const treeMat = new MeshStandardNodeMaterial({ roughness: 0.85 });
  treeMat.colorNode = TSL.Fn(() => {
    const k = aProp.x;
    const leaf = mix(mix(vec3(0.12, 0.2, 0.06), vec3(0.24, 0.3, 0.1), k), vec3(0.42, 0.34, 0.12), select(aProp.y.greaterThan(0.8), 0.5, 0.0));
    // clumps of leaves: big lumps and small gaps, darker under the crown and inside it
    const n = mx_noise_float(positionWorld.mul(1.8)).mul(0.5).add(0.5);
    const fine = mx_noise_float(positionWorld.mul(7.0)).mul(0.5).add(0.5);
    const under = smoothstep(-0.6, 0.6, T.normalWorld.y).mul(0.45).add(0.55);
    const foliage = leaf.mul(mix(0.6, 1.25, n)).mul(mix(0.55, 1.1, smoothstep(0.25, 0.75, fine))).mul(under);
    // plane trees' bark: pale, flaking in patches
    const bark = select(aProp.z.greaterThan(0.5), mix(vec3(0.48, 0.44, 0.34), vec3(0.62, 0.6, 0.5), smoothstep(0.4, 0.6, mx_noise_float(positionWorld.mul(3.0)).mul(0.5).add(0.5))), vec3(0.28, 0.22, 0.17));
    return select(aPart.greaterThan(0.5), foliage, bark);
  })();
  treeMat.emissiveNode = select(aPart.greaterThan(0.5), vec3(0.02, 0.03, 0.005), vec3(0));
  hazeOut(treeMat);
  mk(treeGeometry(), treeMat, trees, new Float32Array(treeInfo));
  mk(planeTreeGeometry(), treeMat, planes, new Float32Array(planeInfo));
  console.log(`city: ${planes.length} street trees`);

  // ---- street lights along every street ----
  const lamps: Matrix4[] = [];
  for (let k = cbx - NB; k <= cbx + NB; k++)
    for (let z = z0 + 30; z < z1; z += 38)
      for (const side of [-1, 1]) {
        const x = k * BLOCK + side * 9.3;
        const zz = z + (side > 0 ? 19 : 0);
        if (coast(x, zz) > -30) continue;
        Q.setFromAxisAngle(Y, side > 0 ? Math.PI : 0);
        M.compose(new Vector3(x, 0, zz), Q, new Vector3(1, 1, 1));
        lamps.push(M.clone());
      }
  for (let k = cbz - NB; k <= cbz + NB; k++)
    for (let x = x0 + 30; x < x1; x += 38)
      for (const side of [-1, 1]) {
        const z = k * BLOCK + side * 9.3;
        const xx = x + (side > 0 ? 19 : 0);
        if (coast(xx, z) > -30) continue;
        Q.setFromAxisAngle(Y, side > 0 ? Math.PI / 2 : -Math.PI / 2);
        M.compose(new Vector3(xx, 0, z), Q, new Vector3(1, 1, 1));
        lamps.push(M.clone());
      }
  const lampMat = new MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.6 });
  lampMat.colorNode = select(aPart.greaterThan(1.5), vec3(0.8, 0.78, 0.7), vec3(0.22, 0.23, 0.24));
  hazeOut(lampMat);
  mk(lampGeometry(), lampMat, lamps);

  // ---- parked cars, in the parking lots' stalls ----
  const parked: Matrix4[] = [];
  const parkedInfo: number[] = [];
  for (const L of lots) {
    if (L.kind !== K.parking) continue;
    for (const row of [-5.9, 5.9])
      for (let i = 0; i < 7; i++) {
        if (rnd() < 0.35) continue;
        const x = L.x - LOT / 2 + 1.3 + i * 2.6 + 0.0;
        if (x > L.x + LOT / 2 - 1.2) continue;
        const z = L.z + row;
        Q.setFromAxisAngle(Y, Math.PI / 2 + (row > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.06);
        M.compose(new Vector3(x, 0, z), Q, new Vector3(0.97, 1, 0.97));
        parked.push(M.clone());
        parkedInfo.push(rnd(), rnd(), 0, 0);
      }
  }
  const carMat = makeCarMaterial(sky, "aProp");
  hazeOut(carMat);
  mk(carGeometry(), carMat, parked, new Float32Array(parkedInfo));

  // ---- roof machinery: placed again whenever heights change ----
  const roofMat = new MeshStandardNodeMaterial({ roughness: 0.7, metalness: 0.2 });
  roofMat.colorNode = mix(vec3(0.6, 0.6, 0.58), vec3(0.78, 0.77, 0.74), fract(positionWorld.x.mul(0.37).add(positionWorld.z.mul(0.21))));
  hazeOut(roofMat);
  const roofGeo = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const roofMesh = new InstancedMesh(roofGeo, roofMat, lots.length * 3);
  roofMesh.castShadow = roofMesh.receiveShadow = true;
  roofMesh.frustumCulled = false;
  roofMesh.count = 0;
  group.add(roofMesh);
  function placeRoofs(heightOf: (L: Lot) => number, footOf: (L: Lot) => [number, number, number]) {
    let n = 0;
    let r = 91;
    const rr = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    for (const L of lots) {
      if (L.deep === 2 || L.kind === K.house || L.kind === K.mural || L.kind === K.ring || L.kind === K.court) continue;
      const h = heightOf(L);
      if (h < 6) continue;
      const [sx, sz, zc] = footOf(L);
      const k = 1 + Math.floor(rr() * 3);
      for (let i = 0; i < k && n < roofMesh.instanceMatrix.count; i++) {
        const big = false; // (a big plant room read as a black box on every tower)
        const w = big ? sx * 0.45 : 1.4 + 2 * rr();
        const d = big ? sz * 0.45 : 1.2 + 2.2 * rr();
        const hh = big ? 4 + 3 * rr() : 1.0 + 1.4 * rr();
        const top = h > 60 && L.kind === K.tower && L.sub === 1 ? h : h; // setbacks put the roof lower in the middle: keep to the top tier
        const lim = L.kind === K.tower && (L.sub === 1 || L.sub === 3) ? 0.2 : 0.35;
        M.makeScale(w, hh, d).setPosition(L.x + (rr() - 0.5) * sx * lim, top, zc + (rr() - 0.5) * sz * lim);
        roofMesh.setMatrixAt(n++, M);
      }
    }
    roofMesh.count = n;
    roofMesh.instanceMatrix.needsUpdate = true;
  }

  // ---- the pier: a deck on pilings out to sea, a wheel at its end ----
  {
    const [dx, dz] = o.downtown;
    const [nx, nz] = o.seaDir;
    const a = 260; // along the shore from downtown's line
    const wav = 70 * Math.sin(a * 0.0021 + 0.7) + 28 * Math.sin(a * 0.0063 + 2.1);
    const base = new Vector3(dx + nx * (o.coastAt + wav - 26) - nz * a, 0, dz + nz * (o.coastAt + wav - 26) + nx * a);
    const len = 340;
    const yaw = Math.atan2(-nz, nx); // +x of the pier's frame out along seaDir
    const pier = new Group();
    pier.position.copy(base);
    pier.rotation.y = yaw;
    const wood = new MeshStandardNodeMaterial({ roughness: 0.85 });
    wood.colorNode = mix(vec3(0.38, 0.3, 0.22), vec3(0.5, 0.42, 0.32), fract(positionWorld.x.mul(1.3).add(positionWorld.z.mul(0.7))));
    hazeOut(wood);
    const deck = new InstancedMesh(new BoxGeometry(1, 1, 1), wood, 1);
    deck.setMatrixAt(0, new Matrix4().makeScale(len, 0.8, 18).setPosition(len / 2, 6.6, 0));
    deck.castShadow = deck.receiveShadow = true;
    const pil: Matrix4[] = [];
    for (let x = 4; x < len; x += 9) for (const zz of [-8, -2.7, 2.7, 8]) pil.push(new Matrix4().makeScale(1, 1, 1).setPosition(x, 3, zz));
    const piles = new InstancedMesh(new CylinderGeometry(0.35, 0.4, 7, 6), wood, pil.length);
    pil.forEach((mm, i) => piles.setMatrixAt(i, mm));
    piles.castShadow = true;
    const white = new MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0.3 });
    white.colorNode = vec3(0.92, 0.9, 0.86);
    hazeOut(white);
    const wheel = new Group();
    wheel.position.set(len - 45, 7 + 27, 0);
    wheel.add(new InstancedMesh(new TorusGeometry(25, 0.45, 6, 64), white, 1));
    const spokes = new InstancedMesh(new BoxGeometry(50, 0.3, 0.3), white, 12);
    for (let i = 0; i < 12; i++) spokes.setMatrixAt(i, new Matrix4().makeRotationZ((i / 12) * Math.PI));
    wheel.add(spokes);
    const cabs = new InstancedMesh(tag(new BoxGeometry(2.4, 2.6, 2.4), 0), makeCarMaterial(sky, "aProp"), 24);
    cabs.geometry.setAttribute("aProp", new InstancedBufferAttribute(new Float32Array(Array.from({ length: 96 }, (_, i) => (i % 4 === 0 ? ((i / 4) % 6) / 6 : 0.5))), 4));
    for (let i = 0; i < 24; i++) {
      const t = (i / 24) * Math.PI * 2;
      cabs.setMatrixAt(i, new Matrix4().makeTranslation(Math.cos(t) * 25, Math.sin(t) * 25 - 1.6, 0));
    }
    wheel.add(cabs);
    const legs = new InstancedMesh(new BoxGeometry(0.6, 36, 0.6), white, 4);
    [
      [-9, -6],
      [9, -6],
      [-9, 6],
      [9, 6],
    ].forEach(([xx, zz], i) => legs.setMatrixAt(i, new Matrix4().makeRotationZ(xx > 0 ? 0.25 : -0.25).setPosition(len - 45 + xx * 0.5, 7 + 17, zz)));
    for (const m of [...wheel.children, legs] as InstancedMesh[]) m.castShadow = true;
    // a building at the pier's foot and one at its end
    const hut = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), white, 2);
    hut.setMatrixAt(0, new Matrix4().makeScale(30, 7, 16).setPosition(len - 12, 7, 0));
    hut.setMatrixAt(1, new Matrix4().makeScale(20, 6, 14).setPosition(40, 7, 0));
    hut.castShadow = true;
    pier.add(deck, piles, wheel, legs, hut);
    group.add(pier);
  }

  return { group, placeRoofs, palms: palmMesh };
}

// cars: body colour from a real-world mix (white, black, silver, grey, red, blue, a few bright), windows dark
export function makeCarMaterial(sky: any, attr: string) {
  const m = new MeshStandardNodeMaterial({ roughness: 0.3, metalness: 0.4 });
  const a = attribute(attr, "vec4");
  const part = attribute("aPart", "float");
  const k = fract(a.x.mul(1.0));
  const c0 = vec3(0.85, 0.85, 0.83);
  const pick = (k: any) =>
    select(k.lessThan(0.22), c0, select(k.lessThan(0.4), vec3(0.03, 0.03, 0.035), select(k.lessThan(0.56), vec3(0.5, 0.52, 0.54), select(k.lessThan(0.68), vec3(0.22, 0.23, 0.24), select(k.lessThan(0.78), vec3(0.45, 0.04, 0.03), select(k.lessThan(0.88), vec3(0.04, 0.12, 0.32), select(k.lessThan(0.94), vec3(0.85, 0.6, 0.1), vec3(0.1, 0.4, 0.42))))))));
  const y = T.positionLocal.y;
  const win = smoothstep(0.98, 1.02, y).mul(smoothstep(1.42, 1.36, y));
  m.colorNode = select(part.greaterThan(2.5), vec3(0.03), mix(pick(k), vec3(0.03, 0.04, 0.05), win));
  m.roughnessNode = select(part.greaterThan(2.5), float(0.9), mix(0.28, 0.05, win));
  m.emissiveNode = TSL.Fn(() => {
    const V = T.normalize(positionWorld.sub(T.cameraPosition));
    const R = T.reflect(V, T.normalWorld);
    const f = T.pow(float(1).sub(dot(T.normalWorld, V.negate()).clamp(0, 1)), 4.0).mul(0.7).add(0.05);
    return sky.sky(R.normalize()).mul(f).mul(select(part.greaterThan(2.5), 0.0, 0.5));
  })();
  return m;
}

export { abs, sin, STREET };
