// Magma seen from above with rafts of crust floating on it (rafts.html). Everything is a height field the size of the screen:
// the rafts are objects (a buffer of position, angle, size, seed) stamped into a texture as quads, so that later they can be
// moved by a 2D flow as rigid bodies and broken along their cracks; the lava between them is a skin of cooled plates, red
// cracks, wrinkles and open bright patches, laid in world coordinates (ready to be carried by a flowmap). Then shading: the
// lava glows by blackbody, the rafts are grey rock lit by the sky and, on their sides, by the blurred glow of the lava.

struct U {
  view: vec4f, // centre of the view, its height in world units, aspect
  size: vec4f, // width, height, time, -
  lava: vec4f, // gain, kelvin at 0, kelvin at 1, open patches
  skin: vec4f, // plates per unit, crack width, share with sub-cracks, wrinkles per unit
  rock: vec4f, // albedo, sheen, relief, glow on the rock
  key: vec4f, // direction to the light, strength
  misc: vec4f, // sky, raft height, hot seam round rafts, skin sheen
  misc2: vec4f, // crack heat, skin temperature, -, -
  flow: vec4f, // mean flow, time, period of the flowmap
  bake: vec4f, // the skin's texture: its corner in the world, its size
  bake2: vec4f, // world per texel of it
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> rafts: array<vec4f>;
@group(0) @binding(2) var tA: texture_2d<f32>;
@group(0) @binding(3) var tB: texture_2d<f32>;
@group(0) @binding(4) var tL: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;

const PI = 3.14159265;

// the flow over the surface: a mean drift and three slow eddies, from a stream function so that it neither gathers nor
// spreads; the same numbers are in index.ts, which moves the rafts by it. (velocity, vorticity)
const MODES = array<vec4f, 3>(vec4f(3.1, 1.7, 0.11, 0.3), vec4f(-2.3, 4.4, -0.07, 1.9), vec4f(5.7, -3.2, 0.15, 4.1));
fn flowV(p: vec2f, t: f32) -> vec3f {
  let U = u.flow.xy;
  var v = vec3f(U, 0.0);
  for (var i = 0; i < 3; i++) {
    let m = MODES[i];
    let k = length(m.xy);
    let A = 0.45 * length(U) / k;
    let ph = dot(m.xy, p) + m.z * t + m.w;
    v += vec3f(A * m.y * cos(ph), -A * m.x * cos(ph), A * k * k * sin(ph));
  }
  return v;
}

fn bb(T: f32) -> vec3f {
  let k = mix(u.lava.y, u.lava.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(tL, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x;
}
fn world(fp: vec2f) -> vec2f {
  return u.view.xy + vec2f(fp.x - 0.5 * u.size.x, 0.5 * u.size.y - fp.y) / u.size.y * u.view.z;
}
fn texel() -> f32 {
  return u.view.z / u.size.y;
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// ---------------------------------------------------------------- the rafts
struct ROut {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f, // in the raft's own frame, in units of its size
  @location(1) @interpolate(flat) seed: vec4f, // seed, height, crack, size
  @location(2) @interpolate(flat) lv: vec4f, // level of the lava on it, its tilt
}
@vertex
fn vsRaft(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> ROut {
  let a = rafts[ii * 3u];
  let b = rafts[ii * 3u + 1u];
  let corner = vec2f(select(-1.0, 1.0, (vi & 1u) != 0u), select(-1.0, 1.0, (vi & 2u) != 0u));
  // a margin round the raft for the falloff the lava sees
  let ext = 1.25 + 0.03 / a.w;
  let q = corner * ext;
  let c = cos(a.z);
  let s = sin(a.z);
  let w = a.xy + vec2f(c * q.x - s * q.y, s * q.x + c * q.y) * a.w;
  var o: ROut;
  o.pos = vec4f((w.x - u.view.x) / (u.view.z * u.view.w * 0.5), (w.y - u.view.y) / (u.view.z * 0.5), 0.0, 1.0);
  o.q = q;
  o.seed = vec4f(b.x, b.y, b.z, a.w);
  o.lv = rafts[ii * 3u + 2u];
  return o;
}
// a rough polygon of 5 to 8 corners, star shaped round the centre: signed distance in units of the size
fn raftShape(q0: vec2f, seed: f32) -> f32 {
  let el = 0.65 + 0.7 * hash21(vec2f(seed, 1.0));
  let q = q0 * vec2f(el, 1.0 / el);
  let k = 5 + i32(hash21(vec2f(seed, 2.0)) * 4.0);
  var vtx: array<vec2f, 8>;
  for (var i = 0; i < k; i++) {
    let ang = (f32(i) + 0.8 * (hash21(vec2f(seed, f32(i) + 3.0)) - 0.5)) / f32(k) * 2.0 * PI;
    let rad = 0.62 + 0.38 * hash21(vec2f(seed, f32(i) + 13.0));
    vtx[i] = vec2f(cos(ang), sin(ang)) * rad;
  }
  var d = dot(q - vtx[0], q - vtx[0]);
  var sg = 1.0;
  var j = k - 1;
  for (var i = 0; i < k; i++) {
    let e = vtx[j] - vtx[i];
    let w = q - vtx[i];
    let bq = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(bq, bq));
    let c1 = q.y >= vtx[i].y;
    let c2 = q.y < vtx[j].y;
    let c3 = e.x * w.y > e.y * w.x;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) { sg = -sg; }
    j = i;
  }
  // torn edges
  return sg * sqrt(d) + 0.09 * (fbm(q0 * 4.0 + seed * 17.0) - 0.5) + 0.025 * (vnoise(q0 * 18.0 + seed * 5.0) - 0.5);
}
fn ridged(p: vec2f) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var q = p;
  for (var i = 0; i < 4; i++) {
    s += a * (1.0 - abs(2.0 * vnoise(q) - 1.0));
    q = q * 2.07 + vec2f(5.1, 1.7);
    a *= 0.5;
  }
  return s;
}
// out: height above the lava (-1 off the raft, below 0 where it is under), nearness (for the lava round it), tone, showing
@fragment
fn fsRaft(in: ROut) -> @location(0) vec4f {
  let seed = in.seed.x;
  let size = in.seed.w;
  let d = raftShape(in.q, seed);
  let dw = d * size;
  let near = exp(-max(dw, 0.0) / 0.012);
  if (d > 0.0) { return vec4f(-1.0, near, 0.0, 0.0); }
  let q = in.q;
  // a slab with rounded shoulders, folded and crumpled on top (pahoehoe crust), in its own frame so it turns with it
  let sh = pow(smoothstep(0.0, 0.09, -d), 0.5);
  let ang = hash21(vec2f(seed, 31.0)) * PI;
  let fd = vec2f(cos(ang), sin(ang));
  let fold = ridged(vec2f(dot(q, fd) * 7.0, dot(q, vec2f(-fd.y, fd.x)) * 2.2) + seed * 3.0 + 0.8 * fbm(q * 2.5 + seed));
  let crumple = ridged(q * 12.0 + seed * 7.0);
  var h = in.seed.y * sh * (1.0 + u.rock.z * (0.6 * fold + 0.12 * crumple - 0.4));
  // where it will break: a crevice across some of the rafts
  if (in.seed.z > 0.0) {
    let ca = hash21(vec2f(seed, 41.0)) * PI;
    let cn = vec2f(cos(ca), sin(ca));
    let off = (hash21(vec2f(seed, 43.0)) - 0.5) * 0.5;
    let dl = abs(dot(q, cn) - off + 0.12 * (fbm(q * 5.0 + seed * 2.0) - 0.5));
    h *= 1.0 - in.seed.z * exp(-(dl * dl) / (0.035 * 0.035));
  }
  let tone = (0.7 + 0.6 * hash21(vec2f(seed, 51.0))) * (0.85 + 0.3 * vnoise(q * 3.0 + seed));
  // it floats: the lava stands at some level on it, tilted as it rocks, and covers its low shoulders and its crevice first
  let hr = h - in.lv.x - dot(in.lv.yz, q);
  return vec4f(hr, 1.0, tone, smoothstep(0.0, 0.00012, hr));
}

// ---------------------------------------------------------------- the lava, and the height field of everything
// crust broken into fragments: voronoi cells shrunk by a gap that differs from cell to cell and grows where the crust is
// thin. Out: how much is crust (0..1), distance outside the nearest fragment (world), number of the cell
fn fragments(w: vec2f, S: f32, gap0: f32, cover: f32, salt: f32) -> vec3f {
  let v = voronoi(w * S + salt);
  let inner = v.d / S;
  let hc = hash21(vec2f(v.id, salt + 1.0));
  // most cells are crust where the cover is high, few where it is low; and their gaps vary
  let gap = gap0 * (0.35 + 1.3 * hc) * mix(2.2, 0.5, cover) + 0.9 * gap0 * (fbm(w * S * 1.7 + salt) - 0.5) + 0.25 * gap0 * (vnoise(w * S * 9.0) - 0.5);
  let alive = step(hc, cover * 1.25 - 0.05);
  let c = smoothstep(gap, gap + 0.6 * u.bake2.x + 0.0006, inner) * alive;
  return vec3f(c, max(gap - inner, 0.0) + (1.0 - alive) * 0.02, v.id);
}
// the skin at a point, in coordinates carried by the flow; fd is the direction of the flow. (temperature, crust, height, tone)
fn skin(p: vec2f, fd: vec2f) -> vec4f {
  let ps = vec2f(dot(p, fd) * 0.7, dot(p, vec2f(-fd.y, fd.x)) * 1.35);
  let w = ps + 0.04 * (vec2f(fbm(p * 4.0), fbm(p * 4.0 + 5.3)) - 0.5);
  // how much of the surface has crusted over, in broad patches
  let cover = clamp(0.12 + 0.85 * smoothstep(0.4, 0.8, fbm(p * 2.2 + 1.7)) - 0.3 * (u.lava.w - 0.8), 0.0, 1.0);
  let S = u.skin.x;
  let f1 = fragments(w, S, u.skin.y, cover * cover, 0.0);
  let f2 = fragments(w, S * 2.8, u.skin.y * 0.6, cover * u.skin.z * 1.6, 7.3);
  let f3 = fragments(w, S * 7.0, u.skin.y * 0.35, cover * u.skin.z, 13.1);
  let crust = max(f1.x, max(f2.x, f3.x));
  // the lava between: red where it has just been under crust, bright where it has been open longer, streaked by the flow
  let gapD = min(f1.y, min(f2.y * 1.5, f3.y * 2.5));
  let streak = fbm(vec2f(w.x * u.skin.w * 0.08, w.y * u.skin.w) + 2.0 * fbm(w * 6.0));
  var T = mix(u.misc2.y, u.misc2.x, smoothstep(0.0, 0.012, gapD));
  T += 0.1 * (streak - 0.5) + 0.08 * (vnoise(w * 30.0) - 0.5) - 0.12 * cover;
  // wisps of new skin over the open lava, dark red, drawn out by the flow
  let wisp = smoothstep(0.5, 0.75, fbm(vec2f(w.x * 9.0, w.y * 26.0) + 3.0 * fbm(w * 5.0 + 9.0)));
  T = mix(T, u.misc2.y * 0.9, wisp * 0.8);
  // patches of thin skin, dark red and crazed, the cracks glowing through
  let skinP = smoothstep(0.5, 0.68, fbm(p * 3.4 + 11.0) + 0.25 * cover);
  let vz = voronoi(w * S * 6.0 + 2.0);
  let craze = exp(-pow(vz.d / (S * 6.0) / (0.0012 + 0.0016 * vnoise(w * 40.0)), 2.0));
  T = mix(T, mix(u.misc2.y * 0.6 + 0.12 * vnoise(w * 20.0), u.misc2.x * 0.95, craze), skinP);
  // broad channels of hotter lava
  T += 0.14 * (fbm(ps * 1.5 + 4.0) - 0.5);
  // fragments are thin plates of crust, a little raised and wrinkled
  let fh = 0.0012 * crust * (0.7 + 0.6 * vnoise(w * 60.0)) * (1.0 + 0.6 * (ridged(w * 70.0) - 0.5));
  let h = 0.0002 * (streak - 0.5) + fh + skinP * 0.0002 * (1.0 - craze);
  let tone = 0.75 + 0.4 * hash21(vec2f(f1.z, 5.0)) * f1.x + 0.15 * (vnoise(w * 25.0) - 0.5);
  return vec4f(T, crust, h, tone);
}
// the skin is the same at every moment in its own coordinates, so it is drawn once into a texture larger than the view,
// and the flowmap only moves where it is read from
@fragment
fn fsSkin(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return skin(u.bake.xy + fp.xy * u.bake2.xy, normalize(u.flow.xy + vec2f(1e-6)));
}
fn skinAt(p: vec2f) -> vec4f {
  return textureSampleLevel(tB, samp, (p - u.bake.xy) / u.bake.zw, 0.0);
}
// out: height, temperature, rock, tone
@fragment
fn fsLava(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = world(fp.xy);
  let R = textureLoad(tA, vec2i(fp.xy), 0);
  // the skin is carried by the flow: two copies, each dragged back along the flow for up to a period and then started
  // over, blended so that each is gone while it starts over (a flowmap); both are the same skin, half a period apart
  let t = u.flow.z;
  let P = u.flow.w;
  let v = flowV(p, t).xy;
  var sk = vec4f(0.0);
  for (var i = 0; i < 2; i++) {
    let c = fract(t / P + 0.5 * f32(i));
    sk += skinAt(p - v * (c - 0.5) * P) * (1.0 - abs(2.0 * c - 1.0));
  }
  // a fragment of crust that is only half there is sinking (or coming up): under a film of lava it cools it
  let crust = smoothstep(0.5, 0.8, sk.y);
  var T = mix(sk.x, u.misc2.y * 0.6, clamp(sk.y - crust, 0.0, 1.0) * 1.3);
  // the rafts: where they are under, the cold rock darkens the lava over it, with a hot line round what still shows
  let under = select(0.0, 1.0, R.x > -0.5 && R.x < 0.0);
  let depth = max(-R.x, 0.0);
  let shore = exp(-depth / 0.00025) * under;
  T = mix(T, u.misc2.y * 0.5, exp(-depth / 0.004) * under * (1.0 - shore));
  T = mix(T, max(T, 0.95), shore * u.misc.z * 0.8);
  // a hot seam where the skin is pushed against a raft
  let ring = R.y * select(0.0, 1.0, R.x <= -0.5);
  T = mix(T, max(T, 0.9), pow(ring, 3.0) * u.misc.z);
  let h = mix(sk.z * mix(0.3, 1.0, crust), max(sk.z, R.x), R.w);
  return vec4f(h, T, max(crust, R.w), mix(sk.w, R.z, R.w));
}

// the glow of the lava, at a quarter size, to be blurred and thrown on the rafts
@fragment
fn fsEmit(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy / max(floor(u.size.xy / 4.0), vec2f(1.0));
  let H = textureSampleLevel(tA, samp, uv, 0.0);
  return vec4f(bb(H.y) * (1.0 - H.z), 1.0);
}

// ---------------------------------------------------------------- shading
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = rough * rough * 0.5;
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  return a2 / (PI * dd * dd) * nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k) * F * 0.25;
}
@fragment
fn fsShade(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let px = vec2i(fp.xy);
  let dim = vec2i(textureDimensions(tA)) - 1;
  let H = textureLoad(tA, px, 0);
  let hl = textureLoad(tA, clamp(px - vec2i(1, 0), vec2i(0), dim), 0).x;
  let hr = textureLoad(tA, clamp(px + vec2i(1, 0), vec2i(0), dim), 0).x;
  let hd = textureLoad(tA, clamp(px + vec2i(0, 1), vec2i(0), dim), 0).x;
  let hu = textureLoad(tA, clamp(px - vec2i(0, 1), vec2i(0), dim), 0).x;
  let tx = texel();
  let n = normalize(vec3f(-(hr - hl) / (2.0 * tx), -(hu - hd) / (2.0 * tx), 1.0));
  let v = vec3f(0.0, 0.0, 1.0);
  let L = normalize(u.key.xyz);
  let uv = fp.xy / u.size.xy;
  let glow = textureSampleLevel(tB, samp, uv, 0.0).rgb;
  let rock = H.z;
  let skyC = vec3f(0.93, 0.94, 0.96) * u.misc.x;
  // the light's shadow, marched over the height field
  var lit = 1.0;
  let dir = vec2f(L.x, -L.y) / length(L.xy);
  let rise = L.z / length(L.xy) * tx;
  for (var i = 1; i <= 16; i++) {
    let s = f32(i) * f32(i) * 0.35 + f32(i);
    let hs = textureLoad(tA, clamp(px + vec2i(dir * s), vec2i(0), dim), 0).x;
    lit = min(lit, clamp(1.0 - (hs - H.x - rise * s) / (0.0004 + 0.0001 * s), 0.0, 1.0));
  }
  // lava: its glow, and on the cooled skin a little of the sky
  let skinA = smoothstep(0.5, 0.2, H.y);
  var lava = bb(H.y);
  lava += skinA * (vec3f(0.035, 0.03, 0.03) * skyC * (0.4 + 0.6 * n.z) + ggx(n, v, L, 0.45, 0.04) * u.key.w * lit * u.misc.w);
  // rock: grey crust lit by the sky and the light, the glow of the lava on its sides
  let alb = u.rock.x * H.w;
  var rk = alb * skyC * (0.35 + 0.65 * (0.5 + 0.5 * n.z)) + alb / PI * max(dot(n, L), 0.0) * u.key.w * lit;
  rk += ggx(n, v, L, 0.5, 0.05) * u.key.w * lit * u.rock.y;
  rk += glow * alb * u.rock.w * (0.03 + 3.0 * pow(1.0 - n.z, 1.5));
  var c = mix(lava, rk, rock);
  return vec4f(c, 1.0);
}
