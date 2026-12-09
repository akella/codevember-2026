import { SUN_DIR } from "./config";
import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  Path,
  Shape,
  SphereGeometry,
  Matrix4,
  Vector3,
  Euler,
  Quaternion,
} from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  Fn,
  abs,
  attribute,
  float,
  fract,
  max,
  mix,
  normalWorld,
  normalize,
  positionLocal,
  smoothstep,
  vec3,
  vec4,
  cameraPosition,
  positionWorld,
} from "three/tsl";
import { rng } from "./noise";
import { skyColor } from "./sky";

// Element "kinds" select facade patterns in the shader
const K_WALL = 0; // plain stone with courses
const K_GOTHIC = 1; // vertical panelling + lancet windows
const K_ROOF = 2; // spires, domes, cones (smooth, bright)
const K_HOUSE = 3; // small city houses

type Part = { geo: BufferGeometry; kind: number };

function tagged(geo: BufferGeometry, kind: number, m: Matrix4): Part {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute("uv");
  g.applyMatrix4(m);
  const n = g.getAttribute("position").count;
  g.setAttribute("kind", new Float32BufferAttribute(new Float32Array(n).fill(kind), 1));
  return { geo: g, kind };
}

const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0) =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, ry, 0)), new Vector3(sx, sy, sz));

function tower(parts: Part[], x: number, y: number, z: number, r: number, h: number, roof: "spire" | "dome" | "crown", r1 = rng(1)) {
  parts.push(tagged(new CylinderGeometry(r, r * 1.04, h, 20, 1, true), K_GOTHIC, M(x, y + h / 2, z)));
  // corbelled ring
  parts.push(tagged(new CylinderGeometry(r * 1.15, r, r * 0.35, 20, 1), K_WALL, M(x, y + h + r * 0.17, z)));
  const top = y + h + r * 0.35;
  if (roof === "spire") {
    const sh = r * (3 + r1() * 3);
    parts.push(tagged(new ConeGeometry(r * 1.05, sh, 20), K_ROOF, M(x, top + sh / 2, z)));
    // pinnacles around the spire
    const np = 6;
    for (let i = 0; i < np; i++) {
      const a = (i / np) * Math.PI * 2 + 0.3;
      const pr = r * 0.16;
      parts.push(tagged(new ConeGeometry(pr, r * 1.4, 6), K_ROOF, M(x + Math.cos(a) * r, top + r * 0.7, z + Math.sin(a) * r)));
    }
  } else if (roof === "dome") {
    parts.push(tagged(new CylinderGeometry(r * 0.85, r * 0.85, r * 0.6, 20, 1), K_GOTHIC, M(x, top + r * 0.3, z)));
    parts.push(tagged(new SphereGeometry(r * 0.88, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), K_ROOF, M(x, top + r * 0.6, z, 1, 1.25, 1)));
    parts.push(tagged(new ConeGeometry(r * 0.12, r * 1.6, 8), K_ROOF, M(x, top + r * 0.6 + r * 1.1 + r * 0.8, z)));
  } else {
    // crenellated crown
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      parts.push(tagged(new BoxGeometry(r * 0.35, r * 0.4, r * 0.25), K_WALL, M(x + Math.cos(a) * r, top + r * 0.2, z + Math.sin(a) * r, 1, 1, 1, -a)));
    }
  }
}

function archFacade(parts: Part[], w: number, h: number, archW: number, archH: number, depth: number, x: number, y: number, z: number) {
  const r = archW / 2;
  const sh = archH - r; // springing height of the round arch
  const s = new Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h);
  s.lineTo(-w / 2, h);
  s.lineTo(-w / 2, 0);
  const hole = new Path();
  hole.moveTo(-r, 0);
  hole.lineTo(-r, sh);
  hole.absarc(0, sh, r, Math.PI, 0, true);
  hole.lineTo(r, 0);
  hole.lineTo(-r, 0);
  s.holes.push(hole);
  parts.push(tagged(new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 40 }), K_GOTHIC, M(x, y, z - depth / 2)));
  // concentric, stepped arch rings radiating from the opening (the reference's signature)
  for (let k = 0; k < 6; k++) {
    const ro = r + 1.2 + k * 3.4;
    const ri = ro - 2.2;
    const band = new Shape();
    band.moveTo(-ro, 0);
    band.lineTo(-ro, sh);
    band.absarc(0, sh, ro, Math.PI, 0, true);
    band.lineTo(ro, 0);
    band.lineTo(ri, 0);
    band.lineTo(ri, sh);
    band.absarc(0, sh, ri, 0, Math.PI, false);
    band.lineTo(-ri, 0);
    band.lineTo(-ro, 0);
    const d = 1.2 + (6 - k) * 0.9;
    parts.push(tagged(new ExtrudeGeometry(band, { depth: d, bevelEnabled: false, curveSegments: 40 }), K_WALL, M(x, y, z + depth / 2 - 0.3)));
  }
}

function buildCastle() {
  const r = rng(777);
  const parts: Part[] = [];

  // ---- the mound the city is built on
  parts.push(tagged(new CylinderGeometry(260, 420, 70, 40, 3), K_WALL, M(0, 35, 0)));
  parts.push(tagged(new CylinderGeometry(170, 255, 55, 40, 2), K_WALL, M(0, 70 + 27, -20)));
  parts.push(tagged(new CylinderGeometry(110, 165, 45, 32, 2), K_WALL, M(0, 125 + 22, -40)));

  // ---- terraces: crenellated rings with towers
  const rings = [
    { r: 262, y: 70, n: 16, th: 22, tr: 9 },
    { r: 172, y: 125, n: 12, th: 26, tr: 10 },
    { r: 112, y: 170, n: 9, th: 30, tr: 9 },
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.n; i++) {
      const a = Math.PI * (0.05 + (0.9 * i) / (ring.n - 1)); // front half only (facing us)
      const x = Math.cos(a) * ring.r;
      const z = Math.sin(a) * ring.r - (ring.y > 100 ? (ring.y > 150 ? 40 : 20) : 0);
      tower(parts, x, ring.y - 6, z, ring.tr * (0.8 + r() * 0.4), ring.th * (0.8 + r() * 0.6), r() < 0.4 ? "spire" : r() < 0.5 ? "dome" : "crown", r);
      // merlons along the ring
      for (let m = 0; m < 6; m++) {
        const b = a + (m / 6) * ((0.9 * Math.PI) / (ring.n - 1));
        parts.push(tagged(new BoxGeometry(4, 4, 3), K_WALL, M(Math.cos(b) * ring.r, ring.y + 2, Math.sin(b) * ring.r - (ring.y > 100 ? (ring.y > 150 ? 40 : 20) : 0), 1, 1, 1, -b)));
      }
    }
  }

  // ---- the cascading city: hundreds of small houses on the terraces
  for (let i = 0; i < 520; i++) {
    const lvl = r();
    const tier = lvl < 0.5 ? 0 : lvl < 0.82 ? 1 : 2;
    const R = [[262, 410], [172, 255], [112, 165]][tier];
    const Y = [0, 70, 125][tier];
    const H = [70, 55, 45][tier];
    const a = Math.PI * (0.02 + r() * 0.96);
    const t = r();
    const rad = R[0] + (R[1] - R[0]) * t;
    const y = Y + H * (1 - t) - 2;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad - [0, 20, 40][tier];
    const w = 6 + r() * 12;
    const hh = 6 + r() * 16;
    const d = 6 + r() * 10;
    parts.push(tagged(new BoxGeometry(w, hh, d), K_HOUSE, M(x, y + hh / 2, z, 1, 1, 1, -a + Math.PI / 2)));
    if (r() < 0.55) {
      parts.push(tagged(new ConeGeometry(Math.max(w, d) * 0.62, hh * 0.7, 4), K_ROOF, M(x, y + hh + hh * 0.35, z, 1, 1, 1, -a + Math.PI / 4)));
    } else if (r() < 0.25) {
      parts.push(tagged(new SphereGeometry(Math.min(w, d) * 0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), K_ROOF, M(x, y + hh, z)));
    }
  }

  // ---- the cathedral keep with the giant arch
  const KY = 168;
  archFacade(parts, 230, 240, 96, 178, 18, 0, KY, 30);
  // side masses (leave the passage behind the arch open so the sky shows through)
  parts.push(tagged(new BoxGeometry(66, 250, 110), K_GOTHIC, M(-82, KY + 125, -32)));
  parts.push(tagged(new BoxGeometry(66, 270, 110), K_GOTHIC, M(82, KY + 135, -32)));
  // upper bridge over the arch & gallery
  parts.push(tagged(new BoxGeometry(100, 40, 90), K_GOTHIC, M(0, KY + 222, -30)));
  parts.push(tagged(new BoxGeometry(236, 7, 22), K_WALL, M(0, KY + 243, 30)));
  // buttress fins on the facade
  for (let i = -4; i <= 4; i++) {
    if (Math.abs(i) < 3) continue;
    parts.push(tagged(new BoxGeometry(4, 240, 10), K_WALL, M(i * 26, KY + 120, 40)));
    parts.push(tagged(new ConeGeometry(3.2, 24, 6), K_ROOF, M(i * 26, KY + 252, 40)));
  }
  // great towers flanking the keep
  tower(parts, -112, KY - 10, 20, 22, 230, "spire", r);
  tower(parts, 112, KY - 10, 20, 24, 250, "dome", r);
  tower(parts, -70, KY + 200, -30, 14, 70, "spire", r);
  tower(parts, 70, KY + 220, -30, 15, 80, "spire", r);
  tower(parts, 0, KY + 190, -60, 26, 120, "spire", r);
  tower(parts, -150, KY - 40, 70, 15, 120, "dome", r);
  tower(parts, 150, KY - 40, 70, 13, 140, "spire", r);
  tower(parts, -40, KY + 170, -90, 12, 160, "spire", r);
  tower(parts, 40, KY + 170, -95, 11, 190, "spire", r);
  // a forest of thin spires behind
  for (let i = 0; i < 26; i++) {
    const x = (r() - 0.5) * 300;
    const z = -40 - r() * 120;
    const h = 60 + r() * 200;
    tower(parts, x, KY + r() * 60, z, 4 + r() * 7, h, r() < 0.75 ? "spire" : "dome", r);
  }

  return mergeGeometries(parts.map((p) => p.geo), false)!;
}

export function createCastle() {
  const geo = buildCastle();
  const mat = new MeshBasicNodeMaterial();
  mat.fog = false;

  // painterly lighting from the scene sun, lilac sky-lit shadows
  const L = normalize(vec3(...SUN_DIR));
  mat.colorNode = Fn(() => {
    const n = normalize(normalWorld);
    const kind = attribute("kind", "float");
    const p = positionLocal;
    const ndl = n.dot(L);
    const lit = smoothstep(0.05, 0.45, ndl);
    const sky = n.y.mul(0.5).add(0.5);
    const shadowCol = mix(vec3(0.3, 0.34, 0.62), vec3(0.52, 0.58, 0.9), sky);
    const sunCol = vec3(1.0, 0.98, 0.95);
    const c = mix(shadowCol, sunCol, lit).toVar();

    // facade detail
    const isGothic = abs(kind.sub(K_GOTHIC)).lessThan(0.5);
    const isHouse = abs(kind.sub(K_HOUSE)).lessThan(0.5);
    const isRoof = abs(kind.sub(K_ROOF)).lessThan(0.5);
    const hx = p.x.add(p.z);
    const panel = smoothstep(0.42, 0.5, abs(fract(hx.div(3.2)).sub(0.5))).mul(0.25);
    const winU = abs(fract(hx.div(9)).sub(0.5));
    const winV = fract(p.y.div(26));
    const lancet = smoothstep(0.16, 0.12, winU).mul(smoothstep(0.15, 0.2, winV)).mul(smoothstep(0.85, 0.75, winV));
    const course = smoothstep(0.9, 0.97, fract(p.y.div(13))).mul(0.18);
    const houseWin = smoothstep(0.3, 0.2, abs(fract(hx.div(3.5)).sub(0.5))).mul(smoothstep(0.3, 0.2, abs(fract(p.y.div(5)).sub(0.5))));
    const dark = isGothic.select(panel.add(lancet.mul(0.7)).add(course), isHouse.select(houseWin.mul(0.55), course.mul(0.6)));
    c.mulAssign(float(1).sub(dark.mul(mix(0.5, 1, lit))));
    // terracotta roofs and spires
    c.assign(isRoof.select(c.mul(vec3(0.95, 0.42, 0.24)), c));

    // ambient occlusion with height & a bright, hazy foot (the city dissolves into mist)
    const wp = positionWorld;
    const ao = smoothstep(-20, 160, p.y).mul(0.35).add(0.65);
    c.mulAssign(ao);
    const dir = normalize(wp.sub(cameraPosition));
    const haze = skyColor(vec3(dir.x, max(dir.y, 0).mul(0.3), dir.z));
    const hz = smoothstep(80, -10, p.y).mul(0.15).add(0.16);
    return vec4(mix(c, haze, hz), 1);
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = "castle";
  const g = new Group();
  g.add(mesh);
  return g;
}

