// How it looks: wet black skin with wrinkles worked out per pixel, a white studio to reflect, the floor with the
// soft dark the creature leaves under itself (worked out from its parts as spheres, splatted from above).
import * as TSL from "three/tsl";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  Color,
  HalfFloatType,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  SphereGeometry,
  BufferAttribute,
  Vector3,
  Vector4,
} from "three/webgpu";
import { BODY, type Creature } from "./creature.ts";
import type { Melt } from "./melt.ts";
import { ground } from "./terrain.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { Fn, float, vec3, vec4, uniform, attribute, reflectVector, positionView, normalView, positionGeometry, positionWorld, mx_noise_float, mx_fractal_noise_float, texture } = T;
const { abs, mix, smoothstep, normalize, cross, dot, sign, exp, max, min, pow, clamp, sqrt, dFdx, dFdy } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export const skinLook = {
  lumps: 0.006,
  wrinkles: 0.0035,
  fine: 0.0007,
  rough: 0.5,
  roughVar: 0.25,
  coat: 1,
  coatRough: 0.035,
  albedo: 0.012,
};
export const uSkin = uniform(new Vector4(skinLook.lumps, skinLook.wrinkles, skinLook.fine, 0));
export const uRough = uniform(new Vector4(skinLook.rough, skinLook.roughVar, skinLook.coatRough, skinLook.albedo));

// skin height, m, at skin point p (m)
const height = Fn(([p]: N[]) => {
  const lumps = mx_fractal_noise_float(p.mul(4.5), 3, 2.1, 0.5);
  // ridged, but with a rounded crest: a cusp turns the normal at once and flickers under a sharp coat
  const wn = mx_fractal_noise_float(p.mul(13).add(vec3(3.1, 0, 7.7)), 2, 2.3, 0.5);
  const w = sqrt(wn.mul(wn).add(0.004));
  const wrinkle = float(1).sub(w).pow(3);
  const fine = mx_noise_float(p.mul(48));
  return lumps.mul(uSkin.x).add(wrinkle.mul(uSkin.y)).add(fine.mul(uSkin.z));
});

// Mikkelsen's surface gradient bump, unnormalised so the height is in metres whatever the distance. With a second
// coordinate b and weight w, the heights of the two are blended (where legs melt into the body)
function bumped(p: N, n: N, b?: N, w?: N, wet?: N) {
  const at = (dx: N, dy: N) => {
    const a = height(p.add(p.dFdx().mul(dx)).add(p.dFdy().mul(dy)));
    if (!b) return a;
    return mix(
      a,
      height(
        b
          .add(b.dFdx().mul(dx))
          .add(b.dFdy().mul(dy))
          .add(vec3(17.3, 5.1, -9.7)),
      ),
      w.add(w.dFdx().mul(dx)).add(w.dFdy().mul(dy)),
    );
  };
  const h0 = at(0, 0);
  const hx = at(1, 0).sub(h0);
  const hy = at(0, 1).sub(h0);
  const sx = positionView.dFdx(),
    sy = positionView.dFdy();
  const r1 = cross(sy, n),
    r2 = cross(n, sx);
  const det = dot(sx, r1);
  let grad = sign(det).mul(hx.mul(r1).add(hy.mul(r2)));
  if (wet) grad = grad.mul(float(1).sub(wet));
  return normalize(abs(det).mul(n).sub(grad));
}

// dom: where on the skin (defaults to the `mat` attribute); normal: the view normal before the bump
export const uSpecAA = uniform(0.6);
export function skinMaterial(
  opts: {
    dom?: N;
    body?: N;
    bodyW?: N;
    wet?: N; // 0 flesh, 1 liquid: no wrinkles, a sharper coat
    ao?: N;
    floor?: ((xz: N) => N) & { center: N };
    normal?: N;
    position?: N;
    jiggle?: { uJig: N; uBreath: N };
    smooth?: boolean;
  } = {},
) {
  const m = new MeshPhysicalNodeMaterial();
  const dom = opts.dom ?? attribute("mat", "vec4").xyz;
  const jiggle = opts.jiggle;
  if (opts.position) m.positionNode = opts.position;
  // what reflects the floor sees the floor as it is: dark under the creature. Follow the reflected ray down to
  // the ground and read the soft dark there; the field's own occlusion on top
  let occl: N = opts.ao ?? float(1);
  if (opts.floor) {
    const R = reflectVector;
    const down = smoothstep(-0.02, -0.3, R.y);
    const t = positionWorld.y.sub(opts.floor.center.y).div(max(R.y.negate(), 0.08));
    const lit = opts.floor(positionWorld.xz.add(R.xz.mul(t)));
    occl = occl.mul(mix(float(1), lit, down));
  }
  m.aoNode = occl;
  // the coat's reflections are occluded too (three leaves them to the coat), and a debug view
  m.clearcoatNode = occl.mul(occl);
  if (location.search.includes("aoview")) m.outputNode = vec4(vec3(occl), 1);
  // smooth (alien tar): no bump at all, its detail is in the shape
  m.normalNode = opts.smooth ? (opts.normal ?? normalView) : bumped(dom, opts.normal ?? normalView, opts.body, opts.bodyW, opts.wet);
  // the coat follows the same skin (left alone it falls back to flat face normals on a mesh with none)
  m.clearcoatNormalNode = m.normalNode;
  m.colorNode = vec3(uRough.w);
  let rv = mx_noise_float(dom.mul(2.2)).mul(0.5).add(0.5);
  if (opts.body) rv = mix(rv, mx_noise_float(opts.body.mul(2.2)).mul(0.5).add(0.5), opts.bodyW);
  // specular antialiasing (Kaplanyan & Tokuyoshi): where the bumped normal turns a lot within a pixel the
  // highlight is smaller than the pixel and twinkles as the skin moves, so widen the lobe by that turn
  const nb = m.normalNode;
  const dn = dot(dFdx(nb), dFdx(nb)).add(dot(dFdy(nb), dFdy(nb)));
  const widen = min(dn.mul(uSpecAA), 0.18);
  const aa = (r: N) => sqrt(r.mul(r).add(widen));
  let rough = clamp(uRough.x.add(rv.sub(0.5).mul(uRough.y)), 0.05, 1);
  if (opts.wet) rough = mix(rough, float(0.12), opts.wet);
  m.roughnessNode = aa(rough);
  m.metalness = 0;
  m.clearcoat = 1;
  m.clearcoatRoughnessNode = aa(uRough.z.add(rv.mul(0.06)));
  m.ior = 1.45;
  m.specularIntensity = 0.6;
  if (jiggle) {
    // the top lags the body's acceleration, and it breathes
    const p = positionGeometry;
    const w = smoothstep(-0.4, 0.55, p.y);
    m.positionNode = p.mul(vec3(1, jiggle.uBreath, 1)).add(jiggle.uJig.mul(w));
  }
  return m;
}

// the body: an egg, flatter below, lumpy, with a bulge where each leg comes out
export function bodyGeometry(c: Creature): BufferGeometry {
  let g: BufferGeometry = new IcosahedronGeometry(1, 72);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.attributes.position;
  const { rx, ry, rz, flat } = BODY;
  const waves: number[][] = [];
  let s = 11;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 14; k++) {
    const d = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(2 + r() * 5);
    waves.push([d.x, d.y, d.z, r() * 6.28, (0.025 / (1 + k * 0.25)) * (0.5 + r())]);
  }
  const socks = c.legs.map((l) => {
    const sp = c.socket(l.phi, new Vector3());
    return {
      u: new Vector3(sp.x / rx, sp.y / ry, sp.z / rz).normalize(),
      e: l.exitL.clone(),
      r: l.chain.rad[3],
    };
  });
  const u = new Vector3(),
    q = new Vector3();
  for (let i = 0; i < p.count; i++) {
    u.fromBufferAttribute(p, i).normalize();
    q.set(u.x * rx, u.y * ry * (flat + (1 - flat) * smoothJ(-0.7, 0.35, u.y)), u.z * rz);
    let lump = 0;
    for (const w of waves) lump += Math.sin(u.x * w[0] + u.y * w[1] + u.z * w[2] + w[3]) * w[4];
    lump *= smoothUp(u.y);
    q.addScaledVector(u, lump);
    for (const sk of socks) {
      const a = 1 - u.dot(sk.u);
      const w = Math.exp(-a / 0.045);
      q.addScaledVector(sk.e, w * 0.09);
    }
    p.setXYZ(i, q.x, q.y, q.z);
  }
  g.computeVertexNormals();
  const mat = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    mat[i * 4] = p.getX(i);
    mat[i * 4 + 1] = p.getY(i);
    mat[i * 4 + 2] = p.getZ(i);
  }
  g.setAttribute("mat", new BufferAttribute(mat, 4));
  return g;
}
function smoothJ(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function smoothUp(y: number) {
  return 0.4 + 0.6 * Math.min(1, Math.max(0, (y + 0.6) / 1.2));
}

// a white studio: a big soft key, a strip behind, a top light; the floor bounces grey
export function studioScene(): Scene {
  const s = new Scene();
  const domeMat = new MeshBasicNodeMaterial({ side: BackSide });
  domeMat.colorNode = Fn(() => {
    const d = normalize(positionWorld);
    // dark studio round the white floor: the floor bounces up, a soft glow overhead
    const wall = mix(vec3(0.3), vec3(0.07), smoothstep(-0.3, 0.02, d.y));
    return mix(wall, vec3(0.3), smoothstep(0.4, 0.95, d.y));
  })();
  s.add(new Mesh(new SphereGeometry(30, 48, 24), domeMat));
  const box = (w: number, h: number, k: number, pos: number[]) => {
    const m = new MeshBasicNodeMaterial({ side: 2 });
    m.color = new Color(k, k, k);
    const mesh = new Mesh(new PlaneGeometry(w, h), m);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    s.add(mesh);
  };
  box(9, 6, 9, [-9, 11, 7]);
  box(2, 10, 10, [10, 5, -8]);
  box(7, 7, 5, [0, 16, 0]);
  box(3, 2, 6, [8, 3, 9]);
  box(1.2, 8, 7, [-10, 4, -6]);
  return s;
}

// ---- the soft dark under it: every node a sphere, splatted from above as its form factor on the ground
export const AO = { size: 12, res: 512 };
export class GroundShade {
  rt: RenderTarget;
  scene = new Scene();
  cam: OrthographicCamera;
  geo: InstancedBufferGeometry;
  sph: Float32Array;
  max: number;
  center = uniform(new Vector3());
  constructor(nodes: number) {
    this.max = nodes + 8 + 8000; // and the liquid's particles
    this.rt = new RenderTarget(AO.res, AO.res, {
      type: HalfFloatType,
      depthBuffer: false,
    });
    const h = AO.size / 2;
    this.cam = new OrthographicCamera(-h, h, h, -h, 0.1, 100);
    this.cam.up.set(0, 0, -1);
    const base = new PlaneGeometry(2, 2);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute("position", base.attributes.position);
    this.sph = new Float32Array(this.max * 4);
    const ia = new InstancedBufferAttribute(this.sph, 4);
    ia.setUsage(35048);
    this.geo.setAttribute("sph", ia);
    const m = new MeshBasicNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    const sph = attribute("sph", "vec4");
    const hgt = max(sph.y, 0.005);
    const r = abs(sph.w);
    const ext = r.add(hgt.mul(3.2));
    m.positionNode = vec3(sph.x.add(positionGeometry.x.mul(ext)), 0, sph.z.sub(positionGeometry.y.mul(ext)));
    m.colorNode = Fn(() => {
      const dx = positionWorld.x.sub(sph.x),
        dz = positionWorld.z.sub(sph.z);
      const rho2 = dx.mul(dx).add(dz.mul(dz));
      const d = max(hgt, r.mul(0.7));
      const ff = r
        .mul(r)
        .mul(d)
        .div(pow(rho2.add(d.mul(d)), 1.5));
      const fade = smoothstep(ext, ext.mul(0.6), rho2.sqrt());
      return vec4(ff.mul(fade).mul(sph.w.sign().mul(0.5).add(0.5)), 0, 0, 1);
    })();
    const mesh = new Mesh(this.geo, m);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }
  update(c: Creature, melt?: Melt) {
    let k = 0;
    const eat = (x: number, y: number, z: number) => (melt ? melt.eatenAt(x, y, z) : 0);
    const put = (x: number, y: number, z: number, r: number, w: number) => {
      if (k >= this.max) return;
      // weight folded into the radius' scale: r^2 * w, keep sign positive
      const re = r * Math.sqrt(w);
      this.sph[k * 4] = x;
      this.sph[k * 4 + 1] = y - ground(x, z);
      this.sph[k * 4 + 2] = z;
      this.sph[k * 4 + 3] = re;
      k++;
    };
    // the body, lower as it slumps
    const dy = melt && melt.t >= 0 ? melt.yF * (1 - melt.sy) : 0;
    put(c.pos.x, c.pos.y + dy, c.pos.z, Math.max(0, 0.6 - eat(c.pos.x, c.pos.y + dy - 0.25, c.pos.z) * 0.9), 1);
    for (const ch of c.chains) {
      for (let i = 1; i < ch.n; i++) {
        const r = Math.max(0, ch.rad[i] - eat(ch.draw[i * 3], ch.draw[i * 3 + 1], ch.draw[i * 3 + 2]));
        if (r <= 0) continue;
        put(ch.draw[i * 3], ch.draw[i * 3 + 1], ch.draw[i * 3 + 2], r, Math.min(1, ch.seg / (2 * r)));
      }
    }
    // the liquid, a little sphere a particle
    if (melt && melt.t >= 0) {
      const x = melt.x;
      for (let i = 0; i < melt.n; i++) if (melt.free[i]) put(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], 0.05, 1);
    }
    this.geo.instanceCount = k;
    (this.geo.attributes.sph as InstancedBufferAttribute).needsUpdate = true;
    this.cam.position.set(c.pos.x, 50, c.pos.z);
    this.cam.lookAt(c.pos.x, 0, c.pos.z);
    this.center.value.set(c.pos.x, ground(c.pos.x, c.pos.z), c.pos.z);
  }
  // the occlusion sum on the floor at world xz (a node), fading out at the texture's edge
  occAt(xz: N) {
    const d = xz.sub(this.center.xz).div(AO.size);
    const uv = vec4(d.x.add(0.5), float(0.5).add(d.y), 0, 0);
    const inside = smoothstep(0.5, 0.42, max(abs(uv.x.sub(0.5)), abs(uv.y.sub(0.5))));
    return texture(this.rt.texture, uv.xy).r.mul(inside);
  }
}

// tar lying on the floor (tar.ts): black, a sharp coat, its normal from how its thickness changes
// (waves: a clock, where the tar lies as a puddle: its top is never quite still, so what it mirrors moves)
export function tarFloorMaterial(shade: GroundShade, uAO: N, tar: { at(xz: N): N }, waves?: N) {
  const m = new MeshPhysicalNodeMaterial();
  const uv = Fn(() => {
    const d = positionWorld.xz.sub(shade.center.xz).div(AO.size);
    return vec4(d.x.add(0.5), float(0.5).add(d.y), 0, 0);
  })();
  const occ = texture(shade.rt.texture, uv.xy).r;
  const inside = smoothstep(0.5, 0.42, max(abs(uv.x.sub(0.5)), abs(uv.y.sub(0.5))));
  const lit = exp(occ.mul(inside).mul(uAO).negate());
  const q = positionWorld.xz;
  const e = 0.004;
  const th = tar.at(q);
  const gx = tar
    .at(q.add(T.vec2(e, 0)))
    .sub(tar.at(q.sub(T.vec2(e, 0))))
    .div(2 * e);
  const gz = tar
    .at(q.add(T.vec2(0, e)))
    .sub(tar.at(q.sub(T.vec2(0, e))))
    .div(2 * e);
  // (antialiased by how fast the thickness changes across the pixel)
  const fw = T.fwidth(th).add(1e-6);
  const cov = smoothstep(float(0.00012).sub(fw), float(0.00012).add(fw), th);
  // (steeper than the map says: 4 mm texels smooth a meniscus that is really sharper)
  let tilt: N = vec3(gx.negate(), 0, gz.negate()).mul(2.5);
  if (waves) {
    // a few slow swells crossing, only where it lies thick
    const deep = smoothstep(0.0022, 0.003, th);
    let sx: N = float(0),
      sz: N = float(0);
    for (const [kx, kz, sp, am] of [
      [31, 9, 0.9, 0.05],
      [-14, 27, 0.7, 0.045],
      [19, -38, 1.2, 0.03],
      [-52, -21, 1.6, 0.02],
    ]) {
      const c = T.cos(q.x.mul(kx).add(q.y.mul(kz)).add(waves.mul(sp)));
      sx = sx.add(c.mul((kx * am) / Math.hypot(kx, kz)));
      sz = sz.add(c.mul((kz * am) / Math.hypot(kx, kz)));
    }
    tilt = tilt.add(vec3(sx, 0, sz).mul(deep));
  }
  const nw = normalize(T.normalWorld.add(tilt));
  const nv = T.transformNormalToView(nw).normalize();
  m.normalNode = nv;
  m.clearcoatNormalNode = nv;
  m.aoNode = lit;
  m.colorNode = mix(vec3(0.74, 0.74, 0.75).mul(exp(occ.mul(inside).mul(uAO).mul(-0.35))), vec3(0.01), cov);
  m.roughnessNode = mix(float(0.9), float(0.3), cov);
  m.metalness = 0;
  m.clearcoatNode = cov.mul(lit);
  m.clearcoatRoughnessNode = float(0.03);
  m.specularIntensityNode = mix(float(0.5), float(0.6), cov);
  return m;
}

export function floorMaterial(shade: GroundShade, uAO: N) {
  const m = new MeshStandardNodeMaterial();
  m.color = new Color(0.74, 0.74, 0.75);
  m.roughness = 0.9;
  m.metalness = 0;
  const uv = Fn(() => {
    const d = positionWorld.xz.sub(shade.center.xz).div(AO.size);
    return vec4(d.x.add(0.5), float(0.5).add(d.y), 0, 0);
  })();
  const occ = texture(shade.rt.texture, uv.xy).r;
  const inside = smoothstep(0.5, 0.42, max(abs(uv.x.sub(0.5)), abs(uv.y.sub(0.5))));
  m.aoNode = exp(occ.mul(inside).mul(uAO).negate());
  m.colorNode = vec3(0.74, 0.74, 0.75).mul(mix(float(1), exp(occ.mul(inside).mul(uAO).mul(-0.35)), 1));
  return m;
}

export function floorGeometry(size: number, segs: number) {
  const g = new PlaneGeometry(size, size, segs, segs);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  return g;
}
