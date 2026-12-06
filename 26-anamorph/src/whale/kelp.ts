// Giant kelp on the rocks (forest.ts): a band rising just behind the face and stands out over the floor behind, stipes
// 15-38 m toward the light, blades on short stalks
// with a gas bladder at each, swaying in the surge. Seen from the street side they stand up the whole mural wall above the
// corals. One template plant (unit height), instanced; the sway is a world-space offset growing up the stipe, periodic
// over the loop. (r187 applies instancing before positionNode, so the offset goes on positionLocal as it comes.)
import * as TSL from "three/tsl";
import { caustics } from "./forest";
import { BufferGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardNodeMaterial, DoubleSide, Quaternion, Vector3 } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, float, mix, sin, cos, pow, smoothstep, select, attribute, positionLocal, positionWorld, normalWorld, uniform, max, abs, mx_noise_float } = T;

// one plant in a unit column, as giant kelp grows: several stipes from one holdfast, leaning apart a little and curving,
// each hung with long ruffled blades on alternate sides, a gas bladder at each blade's root. aK = (height along 0..1,
// part: 0 stipe, 1 blade, 2 bladder; across the blade -1..1; along the blade 0..1). The blades' ruffled edges are cut by
// the material (alpha), so a blade is a plain strip here.
function template(nStipe = 6, nb = 60, seg = 22, bladeSeg = 6) {
  const P: number[] = [];
  const K: number[] = [];
  const push = (p: number[], k: number[]) => {
    P.push(p[0], p[1], p[2]);
    K.push(k[0], k[1], k[2], k[3]);
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], ka: number[], kb: number[], kc: number[], kd: number[]) => {
    push(a, ka);
    push(b, kb);
    push(c, kc);
    push(a, ka);
    push(c, kc);
    push(d, kd);
  };
  let r = 3;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < nStipe; j++) {
    // this stipe: where it leaves the holdfast, which way it leans, how tall (some are young), a slow curve
    const a0 = (j / nStipe) * Math.PI * 2 + rnd();
    const lean = 0.04 + 0.08 * rnd();
    const hj = j === 0 ? 1 : 0.6 + 0.4 * rnd();
    const ph = rnd() * 6.28;
    const C = (t: number) => [
      Math.cos(a0) * (0.004 + lean * t) + 0.012 * Math.sin(t * 4.1 + ph),
      t * hj,
      Math.sin(a0) * (0.004 + lean * t) + 0.012 * Math.cos(t * 3.3 + ph),
    ];
    const w = 0.0009;
    for (let i = 0; i < seg; i++) {
      const t0 = i / seg;
      const t1 = (i + 1) / seg;
      const c0 = C(t0);
      const c1 = C(t1);
      for (let k = 0; k < 3; k++) {
        const b0 = (k / 3) * Math.PI * 2;
        const b1 = ((k + 1) / 3) * Math.PI * 2;
        const o0 = [Math.cos(b0) * w, Math.sin(b0) * w];
        const o1 = [Math.cos(b1) * w, Math.sin(b1) * w];
        quad(
          [c0[0] + o0[0], c0[1], c0[2] + o0[1]],
          [c0[0] + o1[0], c0[1], c0[2] + o1[1]],
          [c1[0] + o1[0], c1[1], c1[2] + o1[1]],
          [c1[0] + o0[0], c1[1], c1[2] + o0[1]],
          [t0 * hj, 0, 0, 0],
          [t0 * hj, 0, 0, 0],
          [t1 * hj, 0, 0, 0],
          [t1 * hj, 0, 0, 0],
        );
      }
    }
    // blades up it, alternate sides, each a long ribbon out and up, its tip falling over
    const n = Math.round(nb * hj);
    for (let b = 0; b < n; b++) {
      const t = 0.1 + (b / n) * 0.88 + rnd() * 0.008;
      const root = C(t);
      const yaw = a0 + (b % 2 ? 0 : Math.PI) + (rnd() - 0.5) * 1.4;
      const L = (0.06 + 0.04 * rnd()) * (1 - 0.3 * t); // ~1.1-2.2 m in a 25 m plant (a little over life, so it reads)
      const W = 0.006 + 0.003 * rnd(); // half width: long and narrow, as Macrocystis blades are
      const th0 = 0.35 + 0.35 * rnd(); // from vertical at the root: they stream up along the stipe...
      const droop = 0.5 + 0.7 * rnd(); // ...and their tips lean out and over
      const h = t * hj;
      // the midline, integrated along the blade so its length is true
      const mid: number[][] = [];
      {
        let x = 0.002,
          y = 0;
        for (let i = 0; i <= bladeSeg; i++) {
          const u = i / bladeSeg;
          mid.push([x, y]);
          const th = th0 + droop * u * u;
          x += (L / bladeSeg) * Math.sin(th);
          y += (L / bladeSeg) * Math.cos(th);
        }
      }
      const pt = (i: number, side: number) => {
        const u = i / bladeSeg;
        // lance-shaped: a short stalk, widest a third along, tapering to a point
        const ww = W * Math.sin(Math.min(1, u * 3.2) * Math.PI * 0.5) * (1 - 0.9 * u * u) + W * 0.04;
        const [out, up] = mid[i];
        const x = Math.cos(yaw) * out - Math.sin(yaw) * side * ww;
        const z = Math.sin(yaw) * out + Math.cos(yaw) * side * ww;
        return [root[0] + x, root[1] + up, root[2] + z];
      };
      for (let i = 0; i < bladeSeg; i++) {
        const u0 = i / bladeSeg;
        const u1 = (i + 1) / bladeSeg;
        quad(pt(i, -1), pt(i + 1, -1), pt(i + 1, 1), pt(i, 1), [h, 1, -1, u0], [h, 1, -1, u1], [h, 1, 1, u1], [h, 1, 1, u0]);
      }
      // the bladder: a little bead at the root (two crossed triangles)
      const br = 0.0022;
      const bc = [root[0] + Math.cos(yaw) * 0.0025, root[1], root[2] + Math.sin(yaw) * 0.0025];
      push([bc[0] - br, bc[1], bc[2]], [h, 2, 0, 0]);
      push([bc[0] + br, bc[1], bc[2]], [h, 2, 0, 0]);
      push([bc[0], bc[1] + br * 2.2, bc[2]], [h, 2, 0, 0]);
      push([bc[0], bc[1], bc[2] - br], [h, 2, 0, 0]);
      push([bc[0], bc[1], bc[2] + br], [h, 2, 0, 0]);
      push([bc[0], bc[1] + br * 2.2, bc[2]], [h, 2, 0, 0]);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  g.setAttribute("aK", new Float32BufferAttribute(K, 4));
  g.computeVertexNormals();
  return g;
}

export function makeKelp(o: { x0: number; x1: number; zFace: number; period: number; floorAt?: (x: number, z: number) => number; dense?: [number, number]; wide?: number; back?: number; avoid?: (x: number, z: number) => boolean }) {
  const geo = template();
  const geoFar = template(3, 26, 10, 3); // for the plants well back: fewer stipes and blades
  type P = { m: Matrix4; info: number[]; far: boolean };
  const plants: P[] = [];
  let r = 17;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const M = new Matrix4();
  const Q = new Quaternion();
  const Y = new Vector3(0, 1, 0);
  const plant = (x: number, z: number, H: number) => {
    const y0 = o.floorAt ? o.floorAt(x, z) - 0.3 : 0;
    Q.setFromAxisAngle(Y, rnd() * Math.PI * 2);
    M.compose(new Vector3(x, y0, z), Q, new Vector3(H, H, H));
    plants.push({ m: M.clone(), info: [rnd(), H, rnd(), 0], far: o.zFace - z > 45 });
  };
  // a band of forest standing up from the rocks just behind the face, thick along the mural, thinner to its ends
  const [d0, d1] = o.dense ?? [o.x0, o.x1];
  for (let x = o.x0; x < o.x1; x += 3.2) {
    const inDense = x > d0 && x < d1;
    for (let k = 0; k < 12; k++) {
      const back = 1.6 + Math.pow(k / 12, 1.4) * 45 + rnd() * 3;
      if (rnd() > (inDense ? 0.6 : 0.4) * (1 - (k / 12) * 0.5)) continue;
      plant(x + (rnd() - 0.5) * 3.2, o.zFace - back, 15 + 19 * Math.pow(rnd(), 0.7));
    }
  }
  // and out over the floor behind, in stands: a forest that goes on into the blue
  const wide = o.wide ?? 300;
  const deep = o.back ?? 220;
  for (let c = 0; c < 420; c++) {
    const cx = o.x0 - wide + rnd() * (o.x1 - o.x0 + 2 * wide);
    const cz = o.zFace - 30 - Math.pow(rnd(), 0.9) * deep;
    const n = 3 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.28;
      const d = Math.sqrt(rnd()) * 9;
      plant(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 16 + 22 * Math.pow(rnd(), 0.7));
    }
  }
  // and on the near side too, away from the camera's way down and the lane, so from above it is a forest with a road
  // through it rather than a strip
  for (let c = 0; c < 260; c++) {
    const cx = o.x0 - wide + rnd() * (o.x1 - o.x0 + 2 * wide);
    const cz = o.zFace + 30 + Math.pow(rnd(), 0.9) * deep;
    const n = 3 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.28;
      const d = Math.sqrt(rnd()) * 9;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      const H = 16 + 22 * Math.pow(rnd(), 0.7);
      if (o.avoid?.(x, z)) continue;
      plant(x, z, H);
    }
  }
  for (const p of plants) if (p.m.elements[14] > o.zFace) p.far = p.m.elements[14] - o.zFace > 60;
  const list = plants.filter((p) => !p.far).map((p) => p.m);
  const info = plants.filter((p) => !p.far).flatMap((p) => p.info);
  const listFar = plants.filter((p) => p.far).map((p) => p.m);
  const infoFar = plants.filter((p) => p.far).flatMap((p) => p.info);
  geoFar.setAttribute("aPlant", new InstancedBufferAttribute(new Float32Array(infoFar), 4));
  geo.setAttribute("aPlant", new InstancedBufferAttribute(new Float32Array(info), 4));
  const uTime = uniform(0);
  const w = (2 * Math.PI) / o.period;
  const mat = new MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0, side: DoubleSide });
  const aK = attribute("aK", "vec4");
  const aPlant = attribute("aPlant", "vec4");
  // the surge: two slow swings and a quicker flutter, each a whole number of times round the loop; the stipe bends from
  // its foot (offset ~ height^1.6), the blades flutter on their own
  mat.positionNode = Fn(() => {
    const h = aK.x;
    const H = aPlant.y;
    const ph = aPlant.x.mul(6.283);
    const t = uTime;
    const bend = pow(h, 1.6).mul(H).mul(0.09);
    const sx = sin(t.mul(w * 5).add(ph)).mul(0.7).add(sin(t.mul(w * 9).add(ph.mul(1.7))).mul(0.3));
    const sz = cos(t.mul(w * 4).add(ph.mul(0.6))).mul(0.6).add(sin(t.mul(w * 11).add(ph.mul(2.3))).mul(0.25));
    // blades stream and ripple, more toward their tips
    const flutter = select(aK.y.greaterThan(0.5).and(aK.y.lessThan(1.5)), sin(t.mul(w * 23).add(ph).add(h.mul(31.0)).sub(aK.w.mul(4.0))).mul(0.22).mul(aK.w.mul(1.4).add(0.15)).mul(abs(aK.z).mul(0.4).add(0.8)), 0.0);
    return positionLocal.add(vec3(sx.mul(bend).add(flutter), flutter.mul(0.3), sz.mul(bend).add(flutter.mul(0.6))));
  })();
  // golden-brown blades with a darker midrib and wrinkled bands, darker stipes, bladders a little brighter
  mat.alphaTest = 0.5;
  mat.opacityNode = Fn(() => {
    // the blade's ruffled edge, cut out of the strip
    const u = aK.w;
    const ruffle = sin(u.mul(46.0).add(aPlant.x.mul(20.0)).add(aK.x.mul(300.0))).mul(0.12).add(0.86);
    const keep = smoothstep(ruffle.add(0.04), ruffle.sub(0.04), abs(aK.z));
    return select(aK.y.greaterThan(0.5).and(aK.y.lessThan(1.5)), keep, 1.0);
  })();
  mat.colorNode = Fn(() => {
    const n = mx_noise_float(positionWorld.mul(0.6)).mul(0.5).add(0.5);
    const u = aK.w;
    const gold = mix(vec3(0.2, 0.13, 0.035), vec3(0.4, 0.27, 0.07), n.mul(0.6).add(aPlant.z.mul(0.4)));
    const rib = smoothstep(0.25, 0.0, abs(aK.z)).mul(0.35);
    const bands = sin(u.mul(60.0).add(abs(aK.z).mul(6.0))).mul(0.5).add(0.5).mul(0.18);
    const blade = gold.mul(float(1).sub(rib).sub(bands)).mul(mix(0.8, 1.05, u));
    const stipe = vec3(0.16, 0.11, 0.04);
    const bladder = vec3(0.42, 0.32, 0.1);
    return select(aK.y.greaterThan(1.5), bladder, select(aK.y.greaterThan(0.5), blade, stipe));
  })();
  mat.emissiveNode = Fn(() => {
    // light through the blades from above: the side away from the sun glows gold-green, more up toward the light, and
    // the surface's caustic net flickers on them
    const back = smoothstep(-0.2, -0.9, normalWorld.y).mul(0.6).add(0.4);
    const up = smoothstep(2.0, 30.0, positionWorld.y).mul(0.7).add(0.3);
    const ca = caustics(positionWorld.xz.add(positionWorld.y.mul(0.3)), uTime, o.period).mul(0.5).add(0.6);
    const thin = smoothstep(1.0, 0.3, abs(aK.z)).mul(0.4).add(0.6);
    return select(aK.y.greaterThan(0.5).and(aK.y.lessThan(1.5)), vec3(0.17, 0.12, 0.025).mul(back).mul(up).mul(ca).mul(thin), vec3(0.0));
  })();
  const near = new InstancedMesh(geo, mat, Math.max(1, list.length));
  list.forEach((m, i) => near.setMatrixAt(i, m));
  near.count = list.length;
  near.frustumCulled = false;
  const far = new InstancedMesh(geoFar, mat, Math.max(1, listFar.length));
  listFar.forEach((m, i) => far.setMatrixAt(i, m));
  far.count = listFar.length;
  far.frustumCulled = false;
  const mesh = new Group();
  mesh.add(near, far);
  return {
    mesh,
    count: plants.length,
    update(sec: number) {
      uTime.value = sec;
    },
  };
}

export { float, max };
