// How things are lit, as the Cycles scene (blender/nest.py, look.env) has it: a warm low sun behind the nest
// (strength 9, colour 1, 0.72, 0.42), the wood and haze all round as ambient (9 spherical harmonics of the very
// panorama the page shows behind), and the fog slab behind the nest (y > 0.6) that glows forward towards the sun.
//
// Every material gives two colours: what the sun lights (`direct`, into the pass' output) and what the ambient lights
// (`amb`, into its own target), so that screen-space occlusion darkens only the second.
import { abs, cameraPosition, clamp, dot, exp, float, max, min, mix, mrt, normalize, pow, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Vector3 } from "three/webgpu";

type V3 = Node<"vec3">;
type F = Node<"float">;

export type Pano = { x0: number; k: number; sh: number[][] };

export function createLook(pano: Pano) {
  const sunDir = new Vector3();
  const U = {
    sunDir: uniform(sunDir),
    sunE: uniform(new Color(1, 0.72, 0.42).multiplyScalar(9)), // irradiance, W/m^2 as Blender's sun strength
    ambient: uniform(1),
    ambTint: uniform(new Color(1, 1, 1)), // the sky's light for the time of day (night is dim and blue)
    debug: uniform(0), // 1: what reaches each place of the sun, 2: how open it is
    // the panorama has no near hazel in it: ambient behind leaves is mostly gone. How much of the sunward haze a
    // place still sees is guessed from what the leaves leave of the sun there (the haze is brightest round it).
    shade: uniform(0.25), // ambient left deep in the bush, of what an open place gets
    leafBack: uniform(0.3), // the haze through a leaf from behind: the rest of the bush stands behind most leaves
    nestAmbient: uniform(0.9), // the nest, open to the sky above and lit by the leaves round it
    nestGloss: uniform(2.5), // Cycles' round curves glint more against the light than a GGX lobe on a flat quad
    shadeCurve: uniform(0.6),
    sh: pano.sh.map((c) => uniform(new Vector3(...c))),
    // the fog slab: Principled Volume density 0.16, anisotropy 0.65, colour (1, .86, .66); the box of nest.py
    fogDensity: uniform(0.16),
    fogG: uniform(0.65),
    fogColour: uniform(new Color(1, 0.86, 0.66)),
    fogLo: uniform(new Vector3(-30, 0.6, -4)),
    fogHi: uniform(new Vector3(30, 40.6, 18)),
  };
  const setSun = (elevationDeg: number, azimuthDeg: number) => {
    const el = (elevationDeg * Math.PI) / 180,
      az = (azimuthDeg * Math.PI) / 180;
    // as nest.py: (sin az, cos az, sin el), normalised
    sunDir.set(Math.sin(az), Math.cos(az), Math.sin(el)).normalize();
  };
  setSun(24, 12);

  // irradiance from the panorama's harmonics, for a normal
  const B = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];
  const irradiance = (n: V3) => {
    const x = n.x,
      y = n.y,
      z = n.z;
    const terms: F[] = [float(1), y, z, x, x.mul(y), y.mul(z), z.mul(z).mul(3).sub(1), x.mul(z), x.mul(x).sub(y.mul(y))];
    let e: V3 = vec3(0);
    terms.forEach((t, i) => (e = e.add(U.sh[i].mul(t.mul(B[i])))));
    return max(e, vec3(0));
  };

  // the sun's light left at a place: set once the sun maps exist
  let visibility: (p: V3, own?: F) => V3 = () => vec3(1);
  let softVisibility: (p: V3, own?: F) => V3 = (p, own) => visibility(p, own); // (for surfaces seen close: trunks)
  let softOpenness: (p: V3, own?: F) => V3 = (p, own) => openness(p, own);
  let openness: (p: V3, own?: F) => V3 = () => vec3(1);
  const setVisibility = (f: typeof visibility, open: typeof visibility, soft?: typeof visibility, softOpen?: typeof visibility) => {
    visibility = f;
    if (soft) softVisibility = soft;
    if (softOpen) softOpenness = softOpen;
    openness = open;
  };

  // a light of the page's own (a moon in the nest), added to what the sun gives: set before materials are made
  // (`gloss`: what to multiply a GGX lobe of F0 4% by, for this thing)
  type Extra = (a: { p: V3; n: V3; v: V3; front: V3; back?: V3; rough: F; gloss: F }) => V3;
  let extra: Extra | null = null;
  const setExtra = (f: Extra) => (extra = f);

  const ggx = (n: V3, v: V3, l: V3, rough: F | number) => {
    const h = normalize(v.add(l));
    const r = typeof rough === "number" ? float(rough) : rough;
    const a = r.mul(r);
    const a2 = a.mul(a);
    const nh = max(dot(n, h), 0);
    const d = nh.mul(nh).mul(a2.sub(1)).add(1);
    const D = a2.div(d.mul(d).mul(Math.PI));
    const nv = max(dot(n, v), 1e-3),
      nl = max(dot(n, l), 0);
    const k = a.mul(0.5);
    const G = nv.div(nv.mul(k.oneMinus()).add(k)).mul(nl.div(nl.mul(k.oneMinus()).add(k)));
    const fres = pow(float(1).sub(max(dot(v, h), 0)), 5);
    return { D, G, nv, nl, fres };
  };

  type Opts = { back?: V3; rough?: F | number; spec?: F | number; own?: F; visAt?: V3; occlusion?: F; specWeight?: F | number; envWeight?: F | number; ambBack?: F | number; ambScale?: F | number; open?: boolean; sheen?: V3; softVis?: boolean };
  /**
   * `front`: the diffuse colour lit from the side the normal faces (already weighted), `back`: what the thing lets
   * through from behind (a leaf's translucency). `spec` is Principled's Specular IOR Level (0.5 is F0 4%).
   */
  const lit = (p: V3, n: V3, front: V3, o: Opts = {}) => {
    const L = U.sunDir;
    const V = normalize(cameraPosition.sub(p));
    const vis = (o.softVis ? softVisibility : visibility)(o.visAt ?? p, o.own).toVar();
    const nl = dot(n, L);
    const E = (U.sunE as unknown as V3).mul(vis);
    let direct = front.mul(max(nl, 0)).mul(1 / Math.PI);
    if (o.back) direct = direct.add(o.back.mul(max(nl.negate(), 0)).mul(1 / Math.PI));
    const g = ggx(n, V, L, o.rough ?? 0.5);
    const num = (x: F | number | undefined, d: number): F => (x === undefined ? float(d) : typeof x === "number" ? float(x) : x);
    const f0 = num(o.spec, 0.5).mul(0.08);
    const F = f0.add(f0.oneMinus().mul(g.fres));
    const spec = F.mul(g.D).mul(g.G).div(g.nv.mul(4)).mul(g.nl);
    direct = direct.mul(E).add(E.mul(spec).mul(o.specWeight ?? 1));
    // (`sheen`: a thin sheet seen edge-on against the light glows, more the nearer the light is behind it: a leaf
    // turning in the wind about the sun flashes)
    if (o.sheen) direct = direct.add(E.mul(o.sheen).mul(pow(max(dot(V.negate(), L), 0), 6)).mul(pow(float(1).sub(abs(dot(n, V))), 4)));
    if (extra) direct = direct.add(extra({ p, n, v: V, front, back: o.back, rough: num(o.rough, 0.5), gloss: num(o.spec, 0.5).mul(2).mul(num(o.specWeight, 1)) }));
    let amb = front.mul(irradiance(n)).mul(1 / Math.PI);
    if (o.back) amb = amb.add(o.back.mul(irradiance(n.negate())).mul(1 / Math.PI).mul(o.ambBack ?? 1));
    // the haze in a rough mirror: the harmonics seen along the reflected ray, by Fresnel at this view
    const R = V.negate().reflect(n);
    const fv = f0.add(f0.oneMinus().mul(pow(float(1).sub(max(dot(n, V), 0)), 5)).mul(float(1).sub(num(o.rough, 0.5))));
    amb = amb.add(irradiance(R).mul(1 / Math.PI).mul(fv).mul(o.envWeight ?? o.specWeight ?? 1));
    const open = o.open === false ? vec3(1) : pow(clamp((o.softVis ? softOpenness : openness)(o.visAt ?? p, o.own), 0, 1), vec3(U.shadeCurve));
    let ambOcc = amb.mul(U.ambient).mul(U.ambTint).mul(o.ambScale ?? 1);
    if (o.open !== false) ambOcc = ambOcc.mul(mix(vec3(U.shade), vec3(1), open));
    if (o.occlusion) ambOcc = ambOcc.mul(o.occlusion);
    direct = mix(direct, vis, U.debug.equal(1).select(float(1), float(0)));
    direct = mix(direct, open, U.debug.equal(2).select(float(1), float(0)));
    return { direct, amb: ambOcc.mul(U.debug.equal(0).select(float(1), float(0))) };
  };

  // how far a ray from the eye to `p` runs inside the fog box
  const fogPath = (p: V3) => {
    const o = cameraPosition;
    const d = p.sub(o);
    const inv = vec3(1).div(d);
    const t0 = U.fogLo.sub(o).mul(inv),
      t1 = U.fogHi.sub(o).mul(inv);
    const tn = min(t0, t1),
      tf = max(t0, t1);
    const enter = max(max(tn.x, tn.y), max(tn.z, float(0)));
    const leave = min(min(tf.x, tf.y), min(tf.z, float(1)));
    return max(leave.sub(enter), 0).mul(d.length());
  };
  /** what the eye sees of a thing at `p` through the slab: the thing dimmed, plus the haze's own glow */
  const fog = (p: V3, direct: V3, amb: V3) => {
    const len = fogPath(p);
    const T = exp(U.fogDensity.negate().mul(len));
    const v = normalize(p.sub(cameraPosition));
    const g = U.fogG;
    const cos = dot(v, U.sunDir);
    const phase = g.mul(g).oneMinus().div(pow(g.mul(g).add(1).sub(g.mul(cos).mul(2)), 1.5)).mul(1 / (4 * Math.PI));
    const glow = U.fogColour.mul(T.oneMinus()).mul(U.sunE.mul(phase).add(irradiance(v.negate()).mul(U.ambTint).mul(1 / (4 * Math.PI))));
    return { direct: direct.mul(T).add(glow), amb: amb.mul(T) };
  };

  const ambOut = (amb: V3) => mrt({ amb: vec4(amb, 1) });

  return { U, setSun, lit, fog, irradiance, setVisibility, setExtra, ambOut, sun: { dir: U.sunDir } };
}
export type Look = ReturnType<typeof createLook>;
