// A Californian rocky reef under a kelp forest, where the coral reef was: a low row of boulders whose fronts stand in the
// mural wall's plane (z = zFace, facing +z), so riding beside the fish they stream by exactly as the wall will after the
// swap; behind them rock scattered over the sand, the kelp (kelp.ts) rising from it; purple urchins in the cracks. Colour kept low: grey and brown rock, a little coralline mauve and olive turf, the kelp's gold.
// Lit by the ocean's sun with caustics dancing over whatever faces up, darker underneath; all motion repeats over `period`.
import * as TSL from "three/tsl";
import { mergeVertices, mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { type BufferGeometry, ConeGeometry, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, Vector3 } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, float, mix, smoothstep, pow, abs, max, attribute, positionWorld, normalWorld, uniform, mx_noise_float, mx_fractal_noise_float } = T;

// caustics: the bright net the surface throws down, at two sizes, drifting; repeats over `period`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function caustics(p: any, t: any, period: number) {
  const w = (2 * Math.PI) / period;
  // a loop in time: walk a circle in the noise's third axis
  const a = t.mul(w * 3);
  const ring = vec2(T.cos(a), T.sin(a)).mul(1.6);
  const c1 = float(1).sub(abs(mx_noise_float(T.vec3(p.mul(0.45).add(ring.x), ring.y))));
  const c2 = float(1).sub(abs(mx_noise_float(T.vec3(p.mul(0.9).add(vec2(ring.y, 3.0)), ring.x.add(5.0)))));
  return pow(c1, 9.0).mul(0.65).add(pow(c2, 12.0).mul(0.45));
}

// a smooth hash noise for shaping the rocks on the CPU
function noise3(x: number, y: number, z: number, seed: number) {
  const h = (i: number, j: number, k: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + seed * 19.3) * 43758.5453;
    return s - Math.floor(s);
  };
  const fx = Math.floor(x),
    fy = Math.floor(y),
    fz = Math.floor(z);
  const ux = x - fx,
    uy = y - fy,
    uz = z - fz;
  const sx = ux * ux * (3 - 2 * ux),
    sy = uy * uy * (3 - 2 * uy),
    sz = uz * uz * (3 - 2 * uz);
  let v = 0;
  for (let a = 0; a < 2; a++)
    for (let b = 0; b < 2; b++)
      for (let c = 0; c < 2; c++) v += h(fx + a, fy + b, fz + c) * (a ? sx : 1 - sx) * (b ? sy : 1 - sy) * (c ? sz : 1 - sz);
  return v * 2 - 1;
}

// a boulder of unit size: a lumpy, flattened ball with flat-ish faces, sunk a little (y from about -0.2)
function boulder(seed: number) {
  const ico = new IcosahedronGeometry(1, 4);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const g = mergeVertices(ico);
  const p = g.attributes.position;
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 1 + 0.38 * noise3(v.x * 1.1, v.y * 1.1, v.z * 1.1, seed) + 0.14 * noise3(v.x * 3.2, v.y * 3.2, v.z * 3.2, seed + 1) + 0.05 * noise3(v.x * 8, v.y * 8, v.z * 8, seed + 2);
    v.multiplyScalar(r);
    // broken rock: cut by a few planes (each point pushed back inside them), so it has faces and edges
    for (let k = 0; k < 7; k++) {
      const a = seed * 13.1 + k * 2.39;
      const n = new Vector3(Math.cos(a) * Math.sin(k * 1.7 + seed), Math.cos(k * 1.7 + seed) * 0.7, Math.sin(a) * Math.sin(k * 1.7 + seed)).normalize();
      const d = 0.72 + 0.2 * Math.abs(Math.sin(seed * 7 + k * 3.1));
      const e = v.dot(n) - d;
      if (e > 0) v.addScaledVector(n, -e * 0.85);
    }
    v.y = v.y * 0.62 + 0.18;
    if (v.y < -0.15) v.y = -0.15 + (v.y + 0.15) * 0.2;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// a sea urchin of unit radius: a ball of spines
function urchin() {
  const parts: BufferGeometry[] = [new IcosahedronGeometry(0.55, 1)];
  const dirs = new IcosahedronGeometry(1, 2);
  const pa = dirs.attributes.position;
  const seen = new Set<string>();
  const v = new Vector3();
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i).normalize();
    const k = v.toArray().map((a) => a.toFixed(3)).join();
    if (seen.has(k) || v.y < -0.3) continue;
    seen.add(k);
    const spine = new ConeGeometry(0.04, 1.0, 3).translate(0, 0.5 + 0.45, 0);
    spine.applyQuaternion(new Quaternion().setFromUnitVectors(up, v));
    parts.push(spine);
  }
  for (const g of parts) {
    g.deleteAttribute("uv");
    if (!g.attributes.normal) g.computeVertexNormals();
  }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

export type Forest = ReturnType<typeof makeForest>;

export function makeForest(o: { x0: number; x1: number; zFace: number; period: number; back?: number; avoid?: (x: number, z: number) => boolean }) {
  const group = new Group();
  const uTime = uniform(0);
  const sun = uniform(new Vector3(-0.2, 1, 0.15).normalize());
  const zF = o.zFace;
  let s = 29;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const M = new Matrix4();
  const Q = new Quaternion();
  const Y = new Vector3(0, 1, 0);

  // ---- the boulders: a front row in the wall's plane, rock scattered behind ----
  type R = { x: number; z: number; r: number; h: number; yaw: number; k: number };
  const rocks: R[] = [];
  for (let x = o.x0; x < o.x1; ) {
    const r = 0.9 + 2.4 * Math.pow(rnd(), 1.4);
    const h = r * (0.55 + 0.5 * rnd());
    // its front (the near side, +z) on the face: centre r behind it, pushed back a little more for the small ones
    rocks.push({ x: x + r, z: zF - r * 0.92, r, h, yaw: rnd() * 6.28, k: Math.floor(rnd() * 5) });
    // a second rank behind the first, here and there
    if (rnd() < 0.6) {
      const r2 = 1.2 + 2.6 * rnd();
      rocks.push({ x: x + r + (rnd() - 0.5) * 2, z: zF - 2 * r - r2 * 0.6 - rnd() * 2, r: r2, h: r2 * (0.6 + 0.6 * rnd()), yaw: rnd() * 6.28, k: Math.floor(rnd() * 5) });
    }
    x += r * (1.5 + 0.6 * rnd());
  }
  const back = o.back ?? 220;
  const wide = 300;
  for (let i = 0; i < 900; i++) {
    const r = 0.8 + 3.2 * Math.pow(rnd(), 2);
    const z = zF - 6 - Math.pow(rnd(), 0.8) * back;
    rocks.push({ x: o.x0 - wide + rnd() * (o.x1 - o.x0 + 2 * wide), z, r, h: r * (0.4 + 0.6 * rnd()), yaw: rnd() * 6.28, k: Math.floor(rnd() * 5) });
  }
  // rock on the near side as well, off the camera's way
  for (let i = 0; i < 700; i++) {
    const r = 0.8 + 3.2 * Math.pow(rnd(), 2);
    const z = zF + 28 + Math.pow(rnd(), 0.8) * back;
    const x = o.x0 - wide + rnd() * (o.x1 - o.x0 + 2 * wide);
    const h = r * (0.4 + 0.6 * rnd());
    const yaw = rnd() * 6.28;
    const k = Math.floor(rnd() * 5);
    if (o.avoid?.(x, z)) continue;
    rocks.push({ x, z, r, h, yaw, k });
  }
  const shapes = [0, 1, 2, 3, 4].map((k) => boulder(k * 3.7 + 1));
  const rockMat = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const aR = attribute("aRock", "vec4"); // seed, -, -, -
  rockMat.colorNode = Fn(() => {
    const p = positionWorld;
    const n = mx_fractal_noise_float(p.mul(0.35), 3, 2.0, 0.5).mul(0.5).add(0.5);
    const fine = mx_noise_float(p.mul(2.2)).mul(0.5).add(0.5);
    const up = smoothstep(0.1, 0.8, normalWorld.y);
    // rock: grey to brown by the stone
    const stone = mix(vec3(0.1, 0.095, 0.085), vec3(0.17, 0.14, 0.11), aR.x).mul(mix(0.7, 1.15, fine));
    // coralline crust (a pale dusty mauve) in patches on the sides, olive turf on top
    const crust = vec3(0.3, 0.19, 0.21).mul(mix(0.8, 1.1, fine));
    const turf = mix(vec3(0.08, 0.09, 0.035), vec3(0.15, 0.13, 0.05), fine);
    const col = mix(stone, crust, smoothstep(0.55, 0.7, n).mul(float(1).sub(up.mul(0.6))).mul(0.8)).toVar();
    col.assign(mix(col, turf, up.mul(smoothstep(0.35, 0.6, n.add(fine.mul(0.3)))).mul(0.85)));
    // darker underneath and in the cracks
    return col.mul(mix(0.45, 1.0, smoothstep(-0.6, 0.3, normalWorld.y)));
  })();
  rockMat.emissiveNode = Fn(() => {
    const up = max(normalWorld.y, 0.0);
    return vec3(0.4, 0.62, 0.6).mul(caustics(positionWorld.xz, uTime, o.period).mul(up).mul(0.22));
  })();
  shapes.forEach((g, k) => {
    const list = rocks.filter((r) => r.k === k);
    const info = new Float32Array(list.length * 4);
    const mesh = new InstancedMesh(g, rockMat, list.length);
    list.forEach((r, i) => {
      Q.setFromAxisAngle(Y, r.yaw);
      M.compose(new Vector3(r.x, 0, r.z), Q, new Vector3(r.r, r.h, r.r));
      mesh.setMatrixAt(i, M);
      info.set([rnd(), 0, 0, 0], i * 4);
    });
    g.setAttribute("aRock", new InstancedBufferAttribute(info, 4));
    mesh.frustumCulled = false;
    group.add(mesh);
  });

  // ---- urchins in the gaps of the front row ----
  const urch = urchin();
  const uList: Matrix4[] = [];
  for (const r of rocks) {
    if (r.z < zF - 12 || rnd() > 0.5) continue;
    for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) {
      const a = rnd() * 6.28;
      const sz = 0.07 + 0.05 * rnd();
      Q.setFromAxisAngle(Y, rnd() * 6.28);
      M.compose(new Vector3(r.x + Math.cos(a) * r.r * 1.05, sz * 0.6, r.z + Math.abs(Math.sin(a)) * r.r * 1.02), Q, new Vector3(sz, sz, sz));
      uList.push(M.clone());
    }
  }
  const urchMat = new MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, color: 0x1e0c22 });
  urchMat.colorNode = vec3(0.09, 0.03, 0.1).mul(mix(0.8, 1.3, mx_noise_float(positionWorld.mul(5.0)).mul(0.5).add(0.5)));
  const urchins = new InstancedMesh(urch, urchMat, uList.length);
  uList.forEach((m, i) => urchins.setMatrixAt(i, m));
  urchins.frustumCulled = false;
  group.add(urchins);


  // ---- the kelp forest's floor plan, for kelp.ts: where the rocks are (holdfasts on them), how far back it goes ----
  const heightAt = (x: number, z: number) => {
    let h = 0;
    for (const r of rocks) {
      const dx = (x - r.x) / r.r;
      const dz = (z - r.z) / r.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < 1) h = Math.max(h, r.h * (0.8 * Math.sqrt(1 - d2)));
    }
    return h;
  };

  return {
    group,
    rocks,
    heightAt,
    light: { sun },
    update(sec: number) {
      uTime.value = sec;
    },
  };
}
