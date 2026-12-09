import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { Fn, attribute, cameraPosition, float, fract, max, mix, normalWorld, normalize, positionWorld, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import { SUN_DIR } from "./config";
import { noiseNode } from "./globals";
import { rng } from "./noise";
import { skyColor } from "./sky";

/**
 * The floating island: an inverted, eroded rock cone with a grassy domed top,
 * hanging greenery around the rim and a long pointed tip. Painterly lighting
 * (own lambert with blue-lilac shade) so it matches the castle on top.
 */
const R = 340; // top radius
const H = 300; // depth of the rock body

/** smooth 3D value noise + fbm, for the rock's shape (CPU side) */
function makeNoise(seed: number) {
  const r = rng(seed);
  const P = Array.from({ length: 512 }, () => r());
  const hsh = (x: number, y: number, z: number) => P[(((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0) % 512];
  const sm = (t: number) => t * t * (3 - 2 * t);
  const vn = (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = sm(x - xi), v = sm(y - yi), w = sm(z - zi);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    const c = (dx: number, dy: number, dz: number) => hsh(xi + dx, yi + dy, zi + dz);
    return l(
      l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
      l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
      w,
    );
  };
  return (x: number, y: number, z: number, oct = 4) => {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let o = 0; o < oct; o++) {
      s += vn(x * f + o * 17.3, y * f, z * f) * a;
      n += a;
      a *= 0.5;
      f *= 2.03;
    }
    return s / n;
  };
}

function islandGeometry() {
  const fbm = makeNoise(11);
  const SEG = 220;
  const RINGS = 90;
  const CAP = 18;
  const pos: number[] = [];
  const kind: number[] = []; // 0 rock, 1 grass top
  const vv: number[] = [];
  const cav: number[] = []; // crevice (<0) vs. bulge (>0), for painted occlusion
  const CLIFF = 0.2; // near-vertical earthy band under the rim
  // underside: v = 0 at the rim … 1 at the tip
  for (let j = 0; j <= RINGS; j++) {
    const v = Math.pow(j / RINGS, 1.15);
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const cx = Math.cos(a), cz = Math.sin(a);
      let rad: number;
      if (v < CLIFF) rad = 1 - 0.1 * (v / CLIFF);
      else {
        const t = (v - CLIFF) / (1 - CLIFF);
        rad = 0.9 * Math.pow(1 - t, 1.25) * (1 + 0.32 * Math.sin(Math.PI * Math.pow(t, 0.8)));
      }
      // big lobes + rocky detail; detail grows with depth
      const big = fbm(cx * 1.6, cz * 1.6, v * 1.5, 3) - 0.5;
      const det = fbm(cx * 6, cz * 6, v * 7, 4) - 0.5;
      const ledge = Math.sin(v * 38 + big * 6) * 0.015 * (v > 0.02 ? 1 : 0);
      rad *= 1 + big * 0.5 * Math.min(v * 4, 1) + det * 0.22 * Math.min(v * 6, 1) + ledge;
      // hanging spurs: some angles drop much further (stalactite-like)
      const spurN = fbm(cx * 3.2 + 9, cz * 3.2, 0.5, 3);
      const spur = Math.pow(Math.max(spurN - 0.5, 0) * 2.2, 1.6);
      const drop = spur * 120 * Math.pow(Math.max(v - 0.3, 0) / 0.7, 1.3);
      const y = -H * v - drop + (v > 0.02 ? det * 14 : 0);
      pos.push(cx * rad * R, y, cz * rad * R);
      kind.push(0);
      vv.push(v);
      cav.push(det * 2 + big * 0.6);
    }
  }
  const capBase = pos.length / 3;
  // top cap: gentle dome, slightly bumpy
  for (let j = 0; j <= CAP; j++) {
    const t = 1 - j / CAP; // 1 at the rim … 0 at the centre
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const rad = R * t * (1 + (j === 0 ? 0 : Math.sin(a * 6 + t * 5) * 0.02));
      const y = 14 * (1 - t * t) + Math.sin(a * 4 + t * 9) * 2 * t;
      pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
      kind.push(1);
      vv.push(-t);
      cav.push(0);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < RINGS; j++) {
    for (let i = 0; i < SEG; i++) {
      const a = j * SEG + i;
      const b = j * SEG + ((i + 1) % SEG);
      const c = a + SEG;
      const d = b + SEG;
      idx.push(a, b, c, b, d, c);
    }
  }
  for (let j = 0; j < CAP; j++) {
    for (let i = 0; i < SEG; i++) {
      const a = capBase + j * SEG + i;
      const b = capBase + j * SEG + ((i + 1) % SEG);
      const c = a + SEG;
      const d = b + SEG;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("kind", new BufferAttribute(new Float32Array(kind), 1));
  g.setAttribute("aV", new BufferAttribute(new Float32Array(vv), 1));
  g.setAttribute("aCav", new BufferAttribute(new Float32Array(cav), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createIsland(castle: Group) {
  const mat = new MeshBasicNodeMaterial();
  mat.fog = false;
  const L = normalize(vec3(...SUN_DIR));
  mat.colorNode = Fn(() => {
    const n = normalize(normalWorld);
    const kind = attribute("kind", "float");
    const v = attribute("aV", "float");
    const p = positionWorld;
    const nz = noiseNode(vec2(p.x, p.z).div(90)).r;
    const nf = noiseNode(vec2(p.x.add(p.z.mul(0.6)), p.y).div(vec2(60, 40))).g;
    const ndl = n.dot(L);
    const lit = smoothstep(-0.32, -0.12, ndl).mul(0.55).add(smoothstep(0.1, 0.3, ndl).mul(0.45)); // two-step cel light
    // rock: warm earth in the sun, lilac in the shade, darker strata
    const strata = smoothstep(0.4, 0.6, fract(p.y.div(26).add(nz.mul(0.6)))).mul(0.18);
    const rockLit = mix(vec3(0.66, 0.46, 0.3), vec3(0.8, 0.62, 0.42), nf);
    const rockSh = mix(vec3(0.15, 0.14, 0.3), vec3(0.24, 0.21, 0.4), nf);
    const cavity = smoothstep(-0.35, 0.15, attribute("aCav", "float"));
    const rock = mix(rockSh, rockLit, lit.mul(cavity.mul(0.6).add(0.4))).mul(float(1).sub(strata)).mul(cavity.mul(0.45).add(0.55));
    // hanging greenery: streaks dripping down from the rim
    const drip = noiseNode(vec2(p.x.mul(0.7).add(p.z.mul(0.7)).div(22), 0.5)).b;
    const dripLen = drip.mul(drip).mul(0.45).add(0.05);
    const green = smoothstep(dripLen.add(0.02), dripLen, v);
    const leafLit = mix(vec3(0.22, 0.45, 0.06), vec3(0.35, 0.56, 0.1), nf);
    const leafSh = vec3(0.06, 0.16, 0.12);
    const leaves = mix(leafSh, leafLit, lit);
    const side = mix(rock, leaves, green.clamp());
    // grassy top
    const top = mix(vec3(0.18, 0.4, 0.06), vec3(0.32, 0.52, 0.1), nz).mul(lit.mul(0.3).add(0.75));
    const c = kind.greaterThan(0.5).select(top, side).toVar();
    // darker towards the tip (less sky light), a little aerial haze
    c.mulAssign(mix(1, 0.7, smoothstep(0.3, 1, max(v, 0))));
    const dir = normalize(p.sub(cameraPosition));
    c.assign(mix(c, skyColor(vec3(dir.x, max(dir.y, 0.02), dir.z)), 0.14));
    return vec4(c, 1);
  })();

  const island = new Mesh(islandGeometry(), mat);
  island.frustumCulled = false;
  island.name = "island";

  const g = new Group();
  g.name = "floatingIsland";
  g.add(island);
  castle.scale.setScalar(0.66);
  castle.position.set(0, 8, -40);
  g.add(castle);
  return g;
}
