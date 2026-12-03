// Even celestial objects need somewhere to sleep (moon.html). Night: the Moon comes down out of the sky into the
// nest, lighting the strands from inside; the nest closes over it into a cocoon that glows through its weave. In
// there it turns into the Sun. The nest opens at dawn, the Sun rises out of it, crosses the sky (the shadows of the
// hazel go round with it) and sets into the haze, where it is the Moon again. A loop of 48 s.
//
// Light: the orb is a light of its own near the nest (an inverse-square point, through the nest's wall: the wall's
// SDF marched from each place to the orb), and the stage's directional sun once it is far (its direction is the
// orb's, its strength the orb's): one hands over to the other as it goes. A halo in the night mist about the near
// orb is the closed-form in-scattering of a point light along each view ray (the integral of 1/d^2).
// The cocoon: the nest's space folded about the cup, the angle from straight down stretched so the rim meets over
// the top; its wall is the SDF of the unfolded place, so the light through it follows the fold.
import { Fn, Loop, floor, fract, step, acos, atan, cameraPosition, clamp, cos, dot, exp, float, length, max, min, mix, mx_noise_float, normalize, positionLocal, positionWorld, screenUV, select, sin, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Mesh, NodeMaterial, SphereGeometry, Vector3 } from "three/webgpu";
import type { Look } from "./look.ts";
import type { Motion, Points } from "./nest.ts";
import { nestSdf } from "./space.ts";

type V3 = Node<"vec3">;
type F = Node<"float">;

export const LOOP = 48;
const C = new Vector3(0, 0, 0.03); // the fold's centre
export const REST = new Vector3(0, 0, 0.042); // the orb asleep in the cup
const ORB_R = 0.05;
const BETA_RIM = 1.72; // the rim's angle from straight down, seen from C
const FAR = 7;

export const moonU = {
  close: uniform(0),
  orb: uniform(new Vector3()),
  orbR: uniform(ORB_R),
  orbL: uniform(new Color()), // what its surface gives
  sunness: uniform(0), // 0 the Moon, 1 the Sun
  pointI: uniform(new Color()), // its strength as a near light
  orbView: uniform(new Vector3()), // the orb in the eye's frame, for the halo
  tanHalf: uniform(new Vector3(1, 1, 0)), // tan of half the field, across and up
  mist: uniform(0.35), // how much the night air scatters, per metre
  day: uniform(1), // 0 night, 1 day
  stars: uniform(0),
};
const c = vec3(C.x, C.y, C.z);

// ---- the fold, and back
const polar = (b: F, az: F) => vec3(sin(b).mul(cos(az)), sin(b).mul(sin(az)), cos(b).negate());
const stretch = () => mix(float(1), float(Math.PI / BETA_RIM), moonU.close);
export const fold = (p: V3) => {
  const d = p.sub(c);
  const r = max(length(d), 1e-5);
  const u = d.div(r);
  const b = acos(clamp(u.z.negate(), -1, 1));
  return c.add(polar(min(b.mul(stretch()), Math.PI), atan(u.y, u.x)).mul(r));
};
const unfold = (q: V3, k: F) => {
  const d = q.sub(c);
  const r = max(length(d), 1e-5);
  const u = d.div(r);
  const b = acos(clamp(u.z.negate(), -1, 1));
  return c.add(polar(b.div(k), atan(u.y, u.x)).mul(r));
};

export const nestMotion = (P: Points): Motion => ({
  at: (j) => ({ p: vec4(fold(P.element(j).xyz), 1), air: float(0) }),
  corePos: fold,
});

/** what of the orb's light gets from it to p through the (folded) wall; k: the fold's stretch (a uniform cannot
 * be read inside a function with a layout) */
const throughFn = Fn(([p, o, k]: [V3, V3, F]) => {
  const d = o.sub(p);
  const L = length(d);
  const start = min(float(0.004), L.mul(0.5));
  const steps = 12;
  const h = L.sub(start).max(0).div(steps);
  const inWall = float(0).toVar();
  Loop(steps, ({ i }) => {
    const q = p.add(d.mul(start.add(h.mul(float(i).add(0.5))).div(max(L, 1e-5))));
    const s = nestSdf(unfold(q, k));
    // smooth in the distance, so the count does not jump as the orb moves (that blinked)
    inWall.addAssign(h.mul(smoothstep(0.003, -0.003, s)));
  });
  return exp(inWall.mul(-32));
}).setLayout({ name: "orbThrough", type: "float", inputs: [{ name: "p", type: "vec3" }, { name: "o", type: "vec3" }, { name: "k", type: "float" }] });
const through = (p: V3, o: V3) => throughFn(p, o, stretch());

/** the orb as a light near things, for look.setExtra */
export const orbLight = ({ p, n, front, back }: { p: V3; n: V3; front: V3; back?: V3 }) => {
  const o = moonU.orb as unknown as V3;
  const l = o.sub(p);
  const d2 = max(dot(l, l), moonU.orbR.mul(moonU.orbR));
  const L = l.div(sqrt(d2));
  const E = (moonU.pointI as unknown as V3).div(d2).mul(through(p, o));
  const nl = dot(n, L);
  // thin twigs let the light round and through them: a wrapped lobe where a thing has no translucency of its own
  let lit = back ? front.mul(max(nl, 0)).add(back.mul(max(nl.negate(), 0))) : front.mul(mix(max(nl, 0), nl.mul(0.5).add(0.5).pow(2), 0.7));
  return lit.mul(E).mul(1 / Math.PI);
};

/** the halo: in-scattering of the near orb along the view ray to the depth there */
export const halo = (hdr: V3, viewZ: F) => {
  const z = viewZ.negate().min(60);
  const ndc = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2)));
  const pv = vec3(ndc.x.mul(moonU.tanHalf.x).mul(z), ndc.y.mul(moonU.tanHalf.y).mul(z), z.negate());
  const t1 = length(pv);
  const v = pv.div(t1);
  const Lv = moonU.orbView as unknown as V3;
  const t0 = dot(Lv, v);
  const h = sqrt(max(dot(Lv, Lv).sub(t0.mul(t0)), moonU.orbR.mul(moonU.orbR).mul(0.3)));
  const I = atan(t1.sub(t0), h).sub(atan(t0.negate(), h)).div(h);
  return hdr.add((moonU.pointI as unknown as V3).mul(moonU.mist).mul(I).mul(1 / (4 * Math.PI)));
};

/** the night sky over the haze: the panorama greyed and tinted, and stars */
export const nightSky = (pano: V3, d: V3, tint: V3) => {
  const grey = vec3(dot(pano, vec3(0.2126, 0.7152, 0.0722)));
  const sky = mix(grey, pano, moonU.day).mul(tint);
  const p = d.mul(200);
  const cell = floor(p);
  // (three's hash takes its seed as an unsigned integer: negative cells all hashed alike)
  const h1 = (k: number) => fract(sin(dot(cell, vec3(12.9898 + k, 78.233 - k * 3.1, 37.719 + k * 7.3))).mul(43758.5453));
  const h = h1(0);
  const at = vec3(h1(1), h1(2), h1(3)).sub(0.5).mul(0.6);
  const r = length(fract(p).sub(0.5).sub(at));
  const bright = h1(4).pow(5).mul(1.6).add(0.12);
  const star = smoothstep(0.36, 0.0, r).mul(step(0.965, h)).mul(bright);
  // a few warmer, most a little blue; fewer down in the haze
  const colour = mix(vec3(0.75, 0.85, 1.0), vec3(1, 0.85, 0.7), step(0.8, h1(5)));
  const high = smoothstep(-0.02, 0.25, d.z);
  return sky.add(colour.mul(star).mul(high).mul(moonU.stars));
};

export function createOrb(look: Look) {
  const m = new NodeMaterial();
  // the Moon's seas and craters; the Sun plain and blinding
  const pl = positionLocal;
  const seas = smoothstep(-0.1, 0.35, mx_noise_float(pl.mul(2.2)));
  const pits = smoothstep(0.55, 0.75, mx_noise_float(pl.mul(9).add(3)).abs().oneMinus()).mul(0.25);
  const moonFace = float(1).sub(seas.mul(0.32)).sub(pits);
  const face = mix(moonFace, float(1), moonU.sunness);
  // a little darker at the limb
  const limb = mix(float(0.55), float(1), clamp(dot(normalize(cameraPosition.sub(positionWorld)), normalize(positionWorld.sub(moonU.orb))), 0, 1).sqrt());
  const L = (moonU.orbL as unknown as V3).mul(face).mul(limb);
  const seen = look.fog(positionWorld, L, vec3(0));
  m.colorNode = seen.direct;
  m.mrtNode = look.ambOut(vec3(0));
  const mesh = new Mesh(new SphereGeometry(1, 64, 32), m);
  mesh.frustumCulled = false;
  return mesh;
}

// ---- the day
const sm = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const seg = (t: number, a: number, b: number) => sm((t - a) / (b - a));
const dirOf = (azDeg: number, elDeg: number) => {
  const a = (azDeg * Math.PI) / 180,
    e = (elDeg * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e));
};
const SET = dirOf(0, 8); // where the Sun sets and the Moon hangs, in the haze behind the nest
const HIGH = dirOf(180, 70); // where the risen Sun is, high behind the eye
const bez = (a: Vector3, b: Vector3, cc: Vector3, s: number) =>
  a
    .clone()
    .multiplyScalar((1 - s) * (1 - s))
    .addScaledVector(b, 2 * (1 - s) * s)
    .addScaledVector(cc, s * s);
const slerp = (a: Vector3, b: Vector3, s: number) => {
  const w = Math.acos(Math.min(1, a.dot(b)));
  if (w < 1e-4) return a.clone();
  return a
    .clone()
    .multiplyScalar(Math.sin((1 - s) * w) / Math.sin(w))
    .addScaledVector(b, Math.sin(s * w) / Math.sin(w));
};

const MOON = new Color(0.62, 0.76, 1.0),
  SUN = new Color(1, 0.8, 0.55),
  SUNLIGHT = new Color(1, 0.72, 0.42);

export function dayAt(T: number) {
  const t = ((T % LOOP) + LOOP) % LOOP;
  let pos: Vector3;
  const far = REST.clone().addScaledVector(SET, FAR);
  if (t < 4) pos = far;
  else if (t < 15) {
    // down out of the sky, slowing as it comes
    const s = 1 - Math.pow(1 - seg(t, 4, 15), 1.6);
    pos = bez(far, new Vector3(0.25, 2.2, 0.55), REST, s);
  } else if (t < 30) pos = REST.clone().add(new Vector3(0, 0, 0.003 * Math.sin(t * 1.3)));
  else if (t < 35) {
    const s = Math.pow(seg(t, 30, 35), 1.3);
    pos = bez(REST, REST.clone().add(new Vector3(0, 0, 1.4)), REST.clone().addScaledVector(HIGH, FAR), s);
  } else if (t < 44) pos = REST.clone().addScaledVector(slerp(HIGH, SET, seg(t, 35, 44)), FAR);
  else pos = far;
  const dist = pos.distanceTo(REST);
  const radius = ORB_R + dist * 0.045;
  const close = seg(t, 16, 20) * (1 - seg(t, 26, 30));
  // the Moon becomes the Sun asleep, and the Sun the Moon as it sets
  const sunness = seg(t, 20, 26) * (1 - seg(t, 44, 47.5));
  const day = seg(t, 25, 33) * (1 - seg(t, 41, 47));
  const f = sm((dist - 0.6) / 2.4); // how far: the near light hands over to the directional sun
  const pointI = MOON.clone()
    .multiplyScalar(0.12)
    .lerp(SUN.clone().multiplyScalar(0.3), sunness)
    .multiplyScalar((1 - f) * (1 + 1.5 * close)); // it glows the brighter shut in
  const dirE = MOON.clone()
    .multiplyScalar(0.5)
    .lerp(SUNLIGHT.clone().multiplyScalar(9), sunness)
    .multiplyScalar(f);
  // the Sun low in the nest is a lamp; it comes to its blinding full as it goes off into the sky
  const orbL = MOON.clone()
    .multiplyScalar(2.5)
    .lerp(SUN.clone().multiplyScalar(12 + 48 * f), sunness);
  const sunDir = pos.clone().sub(REST).normalize();
  if (dist < 0.3) sunDir.copy(SET);
  // night is deep blue; dawn a clear rose before the day's white
  const night = new Color(0.018, 0.034, 0.11),
    dawn = new Color(0.55, 0.42, 0.42);
  const ambTint = day < 0.5 ? night.clone().lerp(dawn, day * 2) : dawn.clone().lerp(new Color(1, 1, 1), day * 2 - 1);
  // the white balance: cool by night, Blender's warm by day
  const warm = new Vector3(0.88, 0.97, 1.18).lerp(new Vector3(1.04, 0.97, 0.88), day);
  const stars = 1 - seg(day, 0, 0.35);
  return { t, pos, radius, close, sunness, day, pointI, dirE, orbL, sunDir, ambTint, warm, stars };
}
