import { Color, DoubleSide, Mesh, PlaneGeometry, SphereGeometry } from "three/webgpu";
import {
  Fn,
  abs,
  cameraViewMatrix,
  cos,
  cross,
  faceDirection,
  float,
  mix,
  modelWorldMatrix,
  normalize,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  varyingProperty,
} from "three/tsl";
import { LOOP_SECONDS } from "./config";
import type { N } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";

/**
 * A long, hooded, circle-cut cloak streaming behind the rider.
 *
 * Local frame: origin at the back of the collar, forward −z, up +y. Parameters: u ∈ [−1, 1]
 * across (left front edge → centre back → right front edge), v ∈ [0, 1] collar → hem.
 * The cut is a portion of a circle: narrow at the collar, much wider at the hem. That extra
 * hem length is what forms the flutes — folds radiating from the shoulders, deepening and
 * multiplying towards the hem, rolling across in the wind. All motion is periodic in the
 * loop (integer cycles per LOOP_SECONDS).
 */
const OUTER = new Color(0x34476b).convertSRGBToLinear(); // indigo wool
const INNER = new Color(0xc8902f).convertSRGBToLinear(); // ochre lining: flashes when the cloak flips

export function createCloak() {
  const geo = new PlaneGeometry(1, 1, 44, 64);
  const m = new StylizedMaterial({ wrap: 0.5, translucency: 0.32, translucencyPower: 2, ambient: 1.0 }, { side: DoubleSide });
  const T = uniform(0); // loop time (s)
  const stream = uniform(1); // how hard the air pushes it back (speed)
  const side = uniform(0.2); // cross-wind drift (+x)
  const vN = varyingProperty("vec3", "vCloakN");
  const vFold = varyingProperty("vec2", "vCloakFold"); // fold value (−1 valley … 1 crest), v

  const L = 1.0; // length down the back
  const t = () => T.mul((Math.PI * 2) / LOOP_SECONDS); // 0 … 2π per loop

  /** fold profile across: rounded crests, tighter valleys, more folds towards the hem */
  const foldAt = (u: N, v: N) => {
    const tt = t();
    const n = mix(2.6, 5.2, v); // folds across the whole width
    const ph = u.mul(n).mul(Math.PI).add(v.mul(2.2)).sub(tt.mul(4)); // folds roll across (4 / loop)
    const a = sin(ph);
    const b = sin(ph.mul(2.07).add(1.3).add(tt.mul(7)));
    return a.mul(0.78).add(b.mul(0.22)).add(abs(a).mul(0.18)).sub(0.1); // crest-heavy
  };

  const shape = Fn(([u, v]: N[]) => {
    const tt = t();
    // gusts: the streaming angle breathes a little
    const gust = sin(tt.mul(3).add(v.mul(1.5))).mul(0.06).add(sin(tt.mul(11)).mul(0.025));
    // spine: falls over the shoulders, then streams back
    const a0 = float(0.38);
    const a1 = mix(0.45, 0.78, stream).add(gust);
    const al = a0.add(a1.mul(v));
    const sy = sin(al).sub(sin(a0)).div(a1).mul(-L);
    const sz = cos(a0).sub(cos(al)).div(a1).mul(L);
    // sheet normal (away from the body) in the yz plane, and the arc across
    const ey = sin(al);
    const ez = cos(al);
    const psiMax = mix(1.8, 1.42, pow(v, 0.7)); // wraps the shoulders, opens towards the hem
    const psi = u.mul(psiMax);
    const r = mix(0.235, 0.66, pow(v, 0.8)); // circle cut: the hem is ~3× the collar
    const ax = sin(psi).mul(r);
    const ae = cos(psi).sub(1).mul(r);
    // flutes along the radial direction, deepening towards the hem
    const amp = mix(0.014, 0.1, pow(v, 1.1));
    const f = foldAt(u, v);
    const fr = f.mul(amp);
    const rx = sin(psi);
    const re = cos(psi);
    // travelling waves down the length (flag-like) and curling side edges
    const w1 = sin(v.mul(6.5).sub(tt.mul(36)).add(u.mul(1.3))).mul(v.mul(v)).mul(0.12);
    const w2 = sin(v.mul(11.0).sub(tt.mul(58)).sub(u.mul(2.4))).mul(v.mul(v)).mul(0.04);
    const edge = pow(abs(u), 3).mul(v).mul(sin(tt.mul(41).add(v.mul(5)).add(u.mul(2))).mul(0.06).add(0.05));
    // the air fills it like a sail: a belly behind the back, largest mid-way down
    const belly = sin(v.mul(Math.PI * 0.9)).mul(cos(u.mul(1.3))).mul(0.2).mul(stream);
    const normalOff = w1.add(w2).add(edge).add(belly);
    // cross wind: the lower cloak drifts sideways, and flutters
    const drift = side.mul(v.mul(v)).add(sin(tt.mul(27).add(v.mul(4))).mul(v).mul(0.05));
    const x = ax.add(rx.mul(fr)).add(drift);
    const e = ae.add(re.mul(fr)).add(normalOff);
    return vec3(x as N, sy.add(ey.mul(e)) as N, sz.add(ez.mul(e)) as N);
  });

  m.positionNode = worldPosition(() => {
    const u = uv().x.mul(2).sub(1);
    const v = float(1).sub(uv().y);
    const p = shape(u, v);
    const pu = shape(u.add(0.01), v);
    const pv = shape(u, v.add(0.01));
    // outward normal (away from the body) = the plane's front-face side (v runs against uv.y)
    vN.assign(normalize(cross(pv.sub(p), pu.sub(p))));
    vFold.assign(vec2(foldAt(u, v), v));
    return p;
  });
  m.normalNode = cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(vN.mul(faceDirection), 0))).xyz.normalize();

  m.colorNode = Fn(() => {
    const outside = faceDirection.greaterThan(0);
    const base = outside.select(vec3(OUTER.r, OUTER.g, OUTER.b), vec3(INNER.r, INNER.g, INNER.b)).toVar();
    // painted fold shading: valleys occluded and cooler, crests warmer — stronger lower down
    const f = vFold.x;
    const depth = smoothstep(0.05, 0.6, vFold.y);
    const occl = mix(1, mix(0.62, 1.08, f.mul(0.5).add(0.5)), depth.mul(0.85).add(0.15));
    base.mulAssign(occl);
    base.assign(mix(base, base.mul(vec3(0.94, 0.98, 1.1)), smoothstep(0.2, -0.6, f).mul(depth))); // cooler in the folds
    // a darker trim band along the hem, and a stitched line above it
    const v = vFold.y;
    base.mulAssign(mix(1, 0.72, smoothstep(0.955, 0.965, v)));
    base.mulAssign(mix(1, 0.85, smoothstep(0.93, 0.935, v).mul(smoothstep(0.94, 0.935, v))));
    return vec4(base, 1);
  })();

  const mesh = new Mesh(geo, m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "cloak";

  // hood: lying bunched on the upper back, just below the collar (a flattened dome, its rim
  // gathered into soft folds)
  const hoodGeo = new SphereGeometry(1, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
  {
    const p = hoodGeo.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const ang = Math.atan2(z, x);
      const k = 1 + Math.sin(ang * 6) * 0.08 * (1 - y); // gathered rim
      const dent = Math.max(0, z) * 0.35; // the hood's opening, folded in towards the neck
      p.setXYZ(i, x * k * 0.16, (y - dent * y) * 0.075, z * k * 0.12 + (z > 0 ? 0 : z * 0.25));
    }
    hoodGeo.computeVertexNormals();
  }
  const hoodM = new StylizedMaterial({ wrap: 0.5, translucency: 0.2, ambient: 1.0 }, { side: DoubleSide });
  hoodM.colorNode = Fn(() => vec4(faceDirection.greaterThan(0).select(vec3(OUTER.r, OUTER.g, OUTER.b).mul(0.92), vec3(INNER.r, INNER.g, INNER.b).mul(0.8)), 1))();
  const hood = new Mesh(hoodGeo, hoodM);
  hood.rotation.set(-0.7, 0, 0); // lies on the back, tilted with it
  hood.position.set(0, -0.06, 0.05);
  hood.castShadow = true;
  mesh.add(hood);

  return { mesh, T, stream, side };
}
