import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CurvePath,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LineCurve3,
  Matrix4,
  Mesh,
  Path,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  type Curve,
} from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Fn, float, fract, mix, smoothstep, uniform, uv, vec3 } from "three/tsl";
import { StylizedMaterial, type StylizedOptions } from "./lighting";

/**
 * A vintage city roadster, built procedurally (bike local space: forward −z, up +y, right +x,
 * ground at y = 0). Static parts are merged per material; the wheels, the crank set and the
 * pedals are separate groups so the rider can drive them.
 */
export const WHEEL_R = 0.34; // tyre outer radius

// key points (the rider's pose is fitted to these)
const REAR = new Vector3(0, WHEEL_R, 0.52);
const FRONT = new Vector3(0, WHEEL_R, -0.53);
const BB = new Vector3(0, 0.3, 0.07);
const HEAD_ANGLE = (20 * Math.PI) / 180; // steering axis from vertical
const AXIS = new Vector3(0, -Math.cos(HEAD_ANGLE), -Math.sin(HEAD_ANGLE)); // down & forward
const HEAD_B = new Vector3(0, 0.7, -0.351);
const HEAD_T = HEAD_B.clone().addScaledVector(AXIS, -0.16);
const SEAT_C = new Vector3(0, 0.805, 0.24); // seat cluster (top of the seat tube)
const SADDLE = new Vector3(0, 0.95, 0.285); // top of the saddle, at the rider's sit bones
const STEM_T = HEAD_T.clone().addScaledVector(AXIS, -0.11);
const CRANK_R = 0.17;
const RING_R = 0.1;
const COG_R = 0.038;
const DRIVE_X = 0.058; // chain line

const mat = (hex: number, o: StylizedOptions = {}) => {
  const m = new StylizedMaterial({ wrap: 0.3, ambient: 1.0, ...o });
  m.color = new Color(hex).convertSRGBToLinear();
  return m;
};

const _q = new Quaternion();
/** a (tapered) round tube from a to b */
function rod(a: Vector3, b: Vector3, r0: number, r1 = r0, seg = 10) {
  const d = b.clone().sub(a);
  const g = new CylinderGeometry(r1, r0, d.length(), seg, 1, false);
  g.translate(0, d.length() / 2, 0);
  _q.setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
  g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(_q).setPosition(a));
  return g;
}
function tube(curve: Curve<Vector3>, r: number, seg = 24, radial = 8) {
  return new TubeGeometry(curve, seg, r, radial, false);
}
const curve = (...p: Vector3[]) => new CatmullRomCurve3(p, false, "centripetal");
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const clean = (g: BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") n.deleteAttribute(k);
  if (!n.getAttribute("uv")) n.setAttribute("uv", new BufferAttribute(new Float32Array(n.getAttribute("position").count * 2), 2));
  return n;
};
const merge = (parts: BufferGeometry[]) => mergeGeometries(parts.map(clean))!;

/** a disc with teeth (chainring / cog), lying in the YZ plane (axis = x) */
function toothed(rOut: number, teeth: number, thick: number, holes: { r: number; n: number; size: number } | null, inner: number) {
  const s = new Shape();
  const N = teeth * 4;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const k = i % 4;
    const r = k === 1 || k === 2 ? rOut : rOut - 0.007;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  if (inner > 0) {
    const h = new Path();
    h.absarc(0, 0, inner, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  if (holes) {
    for (let i = 0; i < holes.n; i++) {
      const a = (i / holes.n) * Math.PI * 2 + Math.PI / holes.n;
      const h = new Path();
      h.absarc(Math.cos(a) * holes.r, Math.sin(a) * holes.r, holes.size, 0, Math.PI * 2, true);
      s.holes.push(h);
    }
  }
  const g = new ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -thick / 2);
  g.rotateY(Math.PI / 2); // disc normal → x
  return g;
}

/** a mudguard: a shallow C-profile strip on an arc around the wheel (angles from +z, towards +y) */
function fender(center: Vector3, a0: number, a1: number) {
  const R = WHEEL_R + 0.028;
  const W = 0.032; // half width
  const NA = 48;
  const NW = 6;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NA; i++) {
    const a = a0 + ((a1 - a0) * i) / NA;
    for (let j = 0; j <= NW; j++) {
      const s = (j / NW) * 2 - 1;
      const r = R - s * s * 0.012; // edges curl in towards the tyre
      pos.push(center.x + s * W, center.y + Math.sin(a) * r, center.z + Math.cos(a) * r);
    }
  }
  for (let i = 0; i < NA; i++)
    for (let j = 0; j < NW; j++) {
      const a = i * (NW + 1) + j;
      idx.push(a, a + NW + 1, a + 1, a + 1, a + NW + 1, a + NW + 2);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // double the strip (inside face) so it reads from below too
  const back = g.clone();
  const bi = back.getIndex()!;
  for (let t = 0; t < bi.count; t += 3) {
    const a = bi.getX(t + 1);
    bi.setX(t + 1, bi.getX(t + 2));
    bi.setX(t + 2, a);
  }
  const bp = back.getAttribute("position");
  const bn = back.getAttribute("normal");
  for (let i = 0; i < bp.count; i++) {
    // pull the inner face in a hair, flip its normal
    bp.setXYZ(i, bp.getX(i) - bn.getX(i) * 0.002, bp.getY(i) - bn.getY(i) * 0.002, bp.getZ(i) - bn.getZ(i) * 0.002);
    bn.setXYZ(i, -bn.getX(i), -bn.getY(i), -bn.getZ(i));
  }
  return [g, back];
}
const onArc = (c: Vector3, a: number, r: number, x = 0) => V(c.x + x, c.y + Math.sin(a) * r, c.z + Math.cos(a) * r);

function wheel() {
  const steel: BufferGeometry[] = [];
  const rubber: BufferGeometry[] = [];
  const tyre = new TorusGeometry(WHEEL_R - 0.024, 0.024, 12, 72);
  tyre.rotateY(Math.PI / 2);
  rubber.push(tyre);
  // rim: a box-section hoop with braking flats
  for (const s of [-1, 1]) {
    const flat = new TorusGeometry(WHEEL_R - 0.05, 0.0055, 6, 72);
    flat.rotateY(Math.PI / 2);
    flat.translate(s * 0.011, 0, 0);
    steel.push(flat);
  }
  const bed = new TorusGeometry(WHEEL_R - 0.058, 0.009, 6, 72);
  bed.rotateY(Math.PI / 2);
  steel.push(bed);
  // hub with flanges
  steel.push(rod(V(-0.05, 0, 0), V(0.05, 0, 0), 0.016, 0.016, 12));
  for (const s of [-1, 1]) steel.push(rod(V(s * 0.034 - 0.003, 0, 0), V(s * 0.034 + 0.003, 0, 0), 0.03, 0.03, 16));
  // 32 spokes, crossed (tangential) lacing: each leaves the flange tangentially
  const n = 32;
  const rimR = WHEEL_R - 0.062;
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1;
    const lead = i % 4 < 2 ? 1 : -1;
    const aRim = (i / n) * Math.PI * 2;
    const aHub = aRim + lead * ((3 * 2 * Math.PI) / n) * 0.9; // "3-cross"
    const a = V(side * 0.034, Math.sin(aHub) * 0.026, Math.cos(aHub) * 0.026);
    const b = V(side * 0.004, Math.sin(aRim) * rimR, Math.cos(aRim) * rimR);
    steel.push(rod(a, b, 0.0013, 0.0013, 4));
  }
  // valve
  steel.push(rod(V(0, rimR, 0.01), V(0, rimR - 0.035, 0.01), 0.003));
  return { steel: merge(steel), rubber: merge(rubber) };
}

export function createBicycle() {
  const group = new Group();
  group.name = "bicycle";

  const paint = mat(0x1b1f27, { specular: 0.55, shininess: 48, wrap: 0.25 });
  const chrome = mat(0xaeb4bf, { specular: 0.9, shininess: 64, wrap: 0.2 });
  const darkSteel = mat(0x3b3f46, { specular: 0.5, shininess: 40 });
  const rubberM = mat(0x1e1d1c, { specular: 0.08, shininess: 12 });
  const leather = mat(0x6e4024, { specular: 0.28, shininess: 22 });
  const grip = mat(0x5b3520, { specular: 0.15, shininess: 18 });
  const red = mat(0xc8241a, { specular: 0.6, shininess: 40, ambient: 1.3 });
  const lens = mat(0xfff2cf, { specular: 1, shininess: 80, ambient: 2.0 });

  const P: Record<string, BufferGeometry[]> = { paint: [], chrome: [], dark: [], rubber: [], leather: [], grip: [], red: [], lens: [] };

  // ---------------------------------------------------------------- frame
  const sc = SEAT_C;
  P.paint.push(rod(BB, sc, 0.0155, 0.014)); // seat tube
  P.paint.push(rod(sc.clone().add(V(0, -0.012, -0.01)), HEAD_T.clone().add(V(0, -0.025, 0.01)), 0.0135)); // top tube
  P.paint.push(rod(BB, HEAD_B.clone().add(V(0, 0.02, -0.005)), 0.018, 0.016)); // down tube
  P.paint.push(rod(HEAD_B.clone().addScaledVector(AXIS, 0.015), HEAD_T.clone().addScaledVector(AXIS, -0.012), 0.02)); // head tube
  P.paint.push(rod(V(-0.04, BB.y, BB.z), V(0.04, BB.y, BB.z), 0.022, 0.022, 14)); // bottom-bracket shell
  for (const s of [-1, 1]) {
    // chain stays (pinched behind the bottom bracket) and seat stays
    P.paint.push(tube(curve(V(s * 0.03, BB.y, BB.z + 0.02), V(s * 0.05, 0.31, 0.2), V(s * 0.062, REAR.y, REAR.z - 0.01)), 0.0085, 16, 7));
    P.paint.push(rod(sc.clone().add(V(s * 0.016, -0.025, 0.012)), V(s * 0.062, REAR.y + 0.012, REAR.z - 0.004), 0.0075, 0.007, 7));
    // dropouts
    P.paint.push(new BoxGeometry(0.006, 0.04, 0.05).translate(s * 0.064, REAR.y, REAR.z));
  }
  // head lugs & seat cluster
  P.chrome.push(rod(HEAD_T.clone().addScaledVector(AXIS, -0.012), HEAD_T.clone().addScaledVector(AXIS, -0.03), 0.0215)); // headset cup
  P.chrome.push(rod(HEAD_B.clone().addScaledVector(AXIS, 0.015), HEAD_B.clone().addScaledVector(AXIS, 0.03), 0.0215));

  // fork: crown, then two blades curving forward to the axle (rake)
  const crown = HEAD_B.clone().addScaledVector(AXIS, 0.045);
  P.chrome.push(new BoxGeometry(0.11, 0.022, 0.035).translate(crown.x, crown.y, crown.z));
  for (const s of [-1, 1]) {
    const top = crown.clone().add(V(s * 0.047, -0.01, 0));
    const mid = crown.clone().addScaledVector(AXIS, 0.22).add(V(s * 0.05, 0, 0));
    const low = FRONT.clone().add(V(s * 0.052, 0.07, 0.02));
    P.paint.push(tube(curve(top, mid, low, FRONT.clone().add(V(s * 0.052, 0, -0.004))), 0.011, 20, 8));
  }

  // seat post + sprung leather saddle
  P.chrome.push(rod(sc.clone().add(V(0, -0.04, -0.013)), SADDLE.clone().add(V(0, -0.075, -0.012)), 0.0125));
  {
    const s = new Shape(); // top view (x across, y = −z along): nose at the front
    const pts: [number, number][] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40; // 0 nose → 1 rear
      const w = 0.022 + Math.pow(Math.sin(t * Math.PI * 0.5), 2.2) * 0.088 - Math.pow(Math.max(0, t - 0.92) / 0.08, 2) * 0.03;
      pts.push([w, t * 0.245 - 0.13]); // shape y → bike z after the rotation: nose at −z
    }
    s.moveTo(-pts[0][0], pts[0][1]);
    for (const [x, y] of pts) s.lineTo(x, y);
    for (let i = pts.length - 1; i >= 0; i--) s.lineTo(-pts[i][0], pts[i][1]);
    const g = new ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 3, curveSegments: 12 });
    g.rotateX(Math.PI / 2); // extrude down; shape y → −z
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      // domed across, with the classic dip and a raised nose
      const dome = -x * x * 2.2 + (z < -0.05 ? (-z - 0.05) * 0.12 : 0);
      p.setXYZ(i, x + SADDLE.x, p.getY(i) + SADDLE.y + dome, z + SADDLE.z);
    }
    g.computeVertexNormals();
    P.leather.push(g);
    // rails & coil springs under the rear
    for (const sx of [-1, 1]) {
      P.chrome.push(tube(curve(V(sx * 0.012, SADDLE.y - 0.03, SADDLE.z - 0.115), V(sx * 0.03, SADDLE.y - 0.06, SADDLE.z - 0.02), V(sx * 0.05, SADDLE.y - 0.07, SADDLE.z + 0.07)), 0.004, 12, 5));
      const helix: Vector3[] = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const a = t * Math.PI * 2 * 5;
        helix.push(V(sx * 0.05 + Math.cos(a) * 0.014, SADDLE.y - 0.075 + t * 0.055, SADDLE.z + 0.075 + Math.sin(a) * 0.014));
      }
      P.chrome.push(tube(curve(...helix), 0.0028, 120, 4));
    }
    P.chrome.push(rod(V(-0.05, SADDLE.y - 0.075, SADDLE.z + 0.075), V(0.05, SADDLE.y - 0.075, SADDLE.z + 0.075), 0.005)); // spring bridge
    P.chrome.push(rod(V(0, SADDLE.y - 0.075, SADDLE.z - 0.012), V(0, SADDLE.y - 0.06, SADDLE.z + 0.03), 0.009)); // clamp
  }

  // quill stem + swept-back city bar with leather grips, levers and a bell
  P.chrome.push(rod(HEAD_T.clone().addScaledVector(AXIS, -0.03), STEM_T, 0.0115));
  const clamp = STEM_T.clone().add(V(0, 0.01, -0.045));
  P.chrome.push(rod(STEM_T, clamp, 0.011));
  const barPts = (s: number) => [
    clamp.clone(),
    clamp.clone().add(V(s * 0.09, 0.006, 0.01)),
    clamp.clone().add(V(s * 0.19, 0.022, 0.07)),
    clamp.clone().add(V(s * 0.25, 0.03, 0.15)),
    clamp.clone().add(V(s * 0.285, 0.03, 0.2)),
  ];
  const grips: Vector3[] = [];
  for (const s of [-1, 1]) {
    const c = curve(...barPts(s));
    P.chrome.push(tube(c, 0.011, 24, 8));
    // grip on the last ~10 cm
    const g0 = c.getPointAt(0.66);
    const g1 = c.getPointAt(1).add(c.getTangentAt(1).multiplyScalar(0.012));
    P.grip.push(rod(g0, g1, 0.016, 0.017, 10));
    grips.push(g0.clone().lerp(g1, 0.55));
    // brake lever in front of the grip
    const lv = c.getPointAt(0.6);
    P.chrome.push(tube(curve(lv, lv.clone().add(V(s * 0.03, -0.02, -0.03)), lv.clone().add(V(s * 0.085, -0.028, -0.025))), 0.0045, 10, 5));
  }
  {
    const bell = curve(...barPts(-1)).getPointAt(0.42);
    const b = new SphereGeometry(0.024, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    b.translate(bell.x, bell.y + 0.012, bell.z);
    P.chrome.push(b);
  }

  // drivetrain: chain (static path; the links scroll in the shader) and rear cog
  const cog = toothed(COG_R + 0.004, 16, 0.003, null, 0.012);
  cog.translate(DRIVE_X, REAR.y, REAR.z);
  P.dark.push(cog);
  const chainPath = new CurvePath<Vector3>();
  {
    // tangent lines between the two sprockets (same side), plus arcs
    const c1 = new Vector3(0, BB.y, BB.z);
    const c2 = new Vector3(0, REAR.y, REAR.z);
    const d = c2.clone().sub(c1);
    const L = d.length();
    const ang = Math.atan2(d.y, d.z);
    // outer tangents: the normal at the touch points leans towards the smaller cog
    const beta = Math.asin((RING_R - COG_R) / L);
    const at = (c: Vector3, r: number, a: number) => V(DRIVE_X, c.y + Math.sin(a) * r, c.z + Math.cos(a) * r);
    const topA = ang + Math.PI / 2 - beta; // upper tangent points
    const botA = ang - Math.PI / 2 + beta;
    const arc = (c: Vector3, r: number, a0: number, a1: number) => {
      const pts: Vector3[] = [];
      const n = 16;
      for (let i = 0; i <= n; i++) pts.push(at(c, r, a0 + ((a1 - a0) * i) / n));
      return new CatmullRomCurve3(pts);
    };
    chainPath.add(new LineCurve3(at(c1, RING_R, topA), at(c2, COG_R, topA)));
    chainPath.add(arc(c2, COG_R, topA, botA)); // round the back of the cog
    chainPath.add(new LineCurve3(at(c2, COG_R, botA), at(c1, RING_R, botA)));
    chainPath.add(arc(c1, RING_R, botA, topA - Math.PI * 2)); // round the front of the ring
  }
  const chainLen = chainPath.getLength();
  const chainGeo = new TubeGeometry(chainPath as N, 220, 0.0042, 5, true);

  // fenders with stays, rear reflector, headlamp, kickstand
  const [rf, rfb] = fender(REAR, -0.35, 2.55);
  const [ff, ffb] = fender(FRONT, 0.55, 3.55);
  P.paint.push(rf, rfb, ff, ffb);
  for (const s of [-1, 1]) {
    P.chrome.push(rod(V(s * 0.065, REAR.y, REAR.z), onArc(REAR, 0.25, WHEEL_R + 0.028, s * 0.03), 0.0028, 0.0028, 4));
    P.chrome.push(rod(V(s * 0.055, FRONT.y, FRONT.z), onArc(FRONT, 3.3, WHEEL_R + 0.028, s * 0.03), 0.0028, 0.0028, 4));
  }
  {
    const p = onArc(REAR, 0.08, WHEEL_R + 0.036);
    P.red.push(new BoxGeometry(0.03, 0.018, 0.012).translate(p.x, p.y, p.z + 0.004));
    const lamp = crown.clone().add(V(0, 0.005, -0.05));
    P.chrome.push(rod(crown.clone().add(V(0, 0, -0.015)), lamp, 0.006));
    P.chrome.push(rod(lamp.clone().add(V(0, 0, 0.022)), lamp.clone().add(V(0, 0, -0.03)), 0.026, 0.034, 16));
    const l = new SphereGeometry(0.04, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.3); // domed lens, rim = body end
    l.rotateX(-Math.PI / 2);
    l.translate(lamp.x, lamp.y, lamp.z - 0.0065);
    P.lens.push(l);
    // kickstand, folded along the left chain stay
    P.dark.push(rod(V(-0.05, BB.y - 0.015, BB.z + 0.06), V(-0.07, 0.25, 0.36), 0.0065));
  }

  const add = (geos: BufferGeometry[], m: StylizedMaterial, parent: Group = group) => {
    if (!geos.length) return null;
    const mesh = new Mesh(merge(geos), m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  add(P.paint, paint);
  add(P.chrome, chrome);
  add(P.dark, darkSteel);
  add(P.leather, leather);
  add(P.grip, grip);
  add(P.red, red);
  add(P.lens, lens);

  // chain: dark rollers alternating with brighter plates, scrolling with the crank
  const chainShift = uniform(0);
  const chainM = mat(0x4a4d52, { specular: 0.6, shininess: 40 });
  const links = Math.round(chainLen / 0.0127); // half-inch pitch
  chainM.colorNode = Fn(() => {
    const f = fract(uv().x.mul(links).sub(chainShift));
    const plate = smoothstep(0.15, 0.25, f).mul(smoothstep(0.85, 0.75, f));
    return mix(vec3(0.03, 0.03, 0.035), vec3(0.32, 0.33, 0.35), plate.mul(float(0.8)).add(0.2));
  })();
  const chain = new Mesh(chainGeo, chainM);
  chain.castShadow = true;
  group.add(chain);

  // wheels
  const w = wheel();
  const wheels = [REAR, FRONT].map((c) => {
    const g = new Group();
    g.position.copy(c);
    const s = new Mesh(w.steel, chrome);
    const r = new Mesh(w.rubber, rubberM);
    s.castShadow = r.castShadow = true;
    g.add(s, r);
    group.add(g);
    return g;
  });

  // crank set: chainring with spider, two arms, pedals that stay level
  const crank = new Group();
  crank.position.copy(BB);
  group.add(crank);
  {
    const ring = toothed(RING_R + 0.004, 40, 0.0035, { r: 0.062, n: 5, size: 0.017 }, 0.034);
    ring.translate(DRIVE_X, 0, 0);
    const parts: BufferGeometry[] = [ring];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      parts.push(rod(V(DRIVE_X + 0.003, 0, 0), V(DRIVE_X + 0.003, Math.sin(a) * 0.08, Math.cos(a) * 0.08), 0.007, 0.005, 5));
    }
    parts.push(rod(V(-0.07, 0, 0), V(0.07, 0, 0), 0.011));
    add(parts, chrome, crank);
  }
  const pedals: Group[] = [];
  for (const s of [1, -1]) {
    // right arm points along +crank angle, left arm opposite
    const arm = new BoxGeometry(0.012, 0.024, CRANK_R + 0.02);
    arm.translate(s * 0.072, 0, (CRANK_R / 2) * s);
    add([arm], chrome, crank);
    const pg = new Group();
    pg.position.set(s * 0.078, 0, CRANK_R * s);
    crank.add(pg);
    const parts: BufferGeometry[] = [rod(V(0, 0, 0), V(s * 0.1, 0, 0), 0.006)];
    for (const dz of [-0.03, 0.03]) parts.push(new BoxGeometry(0.085, 0.012, 0.008).translate(s * 0.06, 0, dz));
    parts.push(new BoxGeometry(0.075, 0.016, 0.052).translate(s * 0.06, 0, 0));
    add(parts, darkSteel, pg);
    pedals.push(pg);
  }

  /** wheel angle and crank angle in radians (crank: right pedal forward at 0) */
  function update(wheelAngle: number, crankAngle: number) {
    for (const w of wheels) w.rotation.x = wheelAngle;
    crank.rotation.x = -crankAngle;
    for (const p of pedals) p.rotation.x = crankAngle + Math.sin(crankAngle * 2) * 0.12; // stay ~level, ankling a little
    chainShift.value = (crankAngle / (Math.PI * 2)) * 40; // 40 teeth = 40 links per turn
  }

  /** world-in-bike position of the pedal spindle end (s = 1 right, −1 left) */
  function pedalPos(crankAngle: number, s: 1 | -1) {
    // the right pedal sits at local +z, rotated with the crank (rotation.x = −angle)
    return BB.clone().add(V(s * 0.138, s * CRANK_R * Math.sin(crankAngle), s * CRANK_R * Math.cos(crankAngle)));
  }

  return { group, update, pedalPos, points: { bb: BB, saddle: SADDLE, grips, rear: REAR, front: FRONT } };
}

type N = any;
