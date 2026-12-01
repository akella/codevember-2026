// Pāhoehoe folding out of a gap in black rock (folds.html). The skin's wrinkles and cracks come from the deformation
// of the flow, not from noise laid on the picture:
//  - an analytic, steady flow: fast and straight through a slot, then fanning out and slowing (and slower at its edges)
//  - its material coordinates X = (V0 * birth time, w0 * streamline), so the skin pattern is drawn in X and carried by t
//  - the deformation gradient from finite differences of X(x), F = (dX/dx)^-1, its principal stretches (C = F^T F):
//    compression along the flow buckles the skin into ropes (crests across the compression), tension across it tears
//    cracks along the flow that show the hot lava
//  - the skin cools with its age (travel time from the gap), thickens as sqrt(age), and buckles at a wavelength that grows
//    with the thickness: new, longer folds start downstream on top of the older ones, which are squeezed tighter
// Everything is periodic in the birth time with the loop, so the stream loops exactly.

struct U {
  vp: mat4x4f,
  eye: vec4f, // camera, time in the loop
  lava: vec4f, // gain, kelvin of fresh skin, kelvin of the core, kelvin it cools to
  cool: vec4f, // cooling time of the skin, of the grooves, of the cracks, loop period
  flow: vec4f, // half width of the gap, fan (widening per unit), slowing per unit, slower edges
  flow2: vec4f, // speed in the gap, where the skin forms, rounding of the mouth, meander
  fold: vec4f, // first wavelength, wavelength ratio of the octaves, age of the first folds, amplitude
  fold2: vec4f, // cap (height / wavelength), phase warp, octaves, lean of the crests downstream
  crack: vec4f, // spacing (across, in streamline units), yield strain, share of the stretch they take, depth
  rock: vec4f, // albedo, roughness, glow on the rock, sky
  key: vec4f, // direction to the light, strength
  misc: vec4f, // fog, groove sharpness, light of the grooves on the skin, silver of the old skin
  grid: vec4f, // vertices across, along, debug view, base slope
  extra: vec4f, // kelvin the grooves and cracks cool toward, age the skin turns brittle, lanes, stretch across by then
  octA: array<vec4f, 5>, // per fold octave: wavelength at its start, age it starts, folds a loop, compression strain there
  octB: array<vec4f, 5>, // its noise scale across (and octB[0].y: how much the crests split)
  crease: vec4f, // lobe exponent, half width of the hot line, how far up the walls the glow reaches, shadow under the overhang
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var texLut: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var texRock: texture_2d<f32>; // height of the rock
@group(0) @binding(4) var texAO: texture_2d<f32>; // its sky openness
@group(0) @binding(5) var texFH: texture_2d<f32>; // height of the lava (field pass output)
@group(0) @binding(6) var texFN: texture_2d<f32>; // height, its gradient, strain
@group(0) @binding(7) var texFB: texture_2d<f32>; // age, groove, crack, groove light
@group(0) @binding(8) var texGlow: texture_2d<f32>; // the light the lava gives out, blurred

const PI = 3.14159265;
const TAU = 6.2831853;
// the rock covers this (and its textures are this many texels)
const DMIN = vec2f(-0.9, -1.1);
const DSIZE = vec2f(1.8, 2.3);
const HDIM = vec2f(1440.0, 1840.0);
// the lava field
const FMIN = vec2f(-0.48, -0.25);
const FSIZE = vec2f(0.96, 1.28);
const FDIM = vec2f(1536.0, 1920.0);
const GDIM = vec2f(256.0, 320.0);

fn bbK(K: f32) -> vec3f {
  let x = clamp((K - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x;
}
fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

// ---------------------------------------------------------------- the flow
// along y out of the gap at y = 0; streamlines x = cx(y) + q W(y), q in -1..1 between the banks
fn hsm(y: f32) -> f32 {
  let e = u.flow2.z;
  return 0.5 * (sqrt(y * y + e * e) + y); // max(y, 0), rounded at the mouth
}
fn Wd(y: f32) -> f32 {
  return u.flow.x * (1.0 + u.flow.y * hsm(y));
}
fn cxd(y: f32) -> f32 {
  return u.flow2.w * sin(2.3 * y + 0.4) * hsm(y);
}
fn qOf(p: vec2f) -> f32 {
  return (p.x - cxd(p.y)) / Wd(p.y);
}
// the speed along y at q = 0: as much lava passes everywhere, so it slows as the fan widens, and slows again as it thickens
fn vAxis(y: f32) -> f32 {
  let h = hsm(y);
  return u.flow2.x / ((1.0 + u.flow.y * h) * (1.0 + u.flow.z * h));
}
// slower toward the banks, and in a few fixed lanes faster than their neighbours (lobes the folds bow into)
fn prof(q: f32) -> f32 {
  let qc = clamp(q, -1.2, 1.2);
  return 1.0 - u.flow.w * qc * qc + u.extra.z * (0.6 * sin(4.7 * qc + 0.8) + 0.4 * sin(10.3 * qc + 2.1)) * (1.0 - 0.5 * qc * qc);
}
// the time it takes to get from the gap to y on the axis: integral of 1 / vAxis, in closed form
fn Tc(y: f32) -> f32 {
  let e = u.flow2.z;
  let S = sqrt(y * y + e * e);
  let Ih = 0.5 * (0.5 * y * y + 0.5 * (y * S + e * e * asinh(y / e)));
  let Ih2 = 0.25 * (2.0 / 3.0 * y * y * y + e * e * y + 2.0 / 3.0 * S * S * S);
  let a = u.flow.y;
  let c = u.flow.z;
  return (y + (a + c) * Ih + a * c * Ih2) / u.flow2.x;
}
// travel time from where the skin forms (age, if positive)
fn tau(p: vec2f) -> f32 {
  return (Tc(p.y) - Tc(u.flow2.y)) / prof(qOf(p));
}
// the material coordinates, in lengths of the skin as it was when it formed
fn matX(p: vec2f) -> vec2f {
  return vec2f(-u.flow2.x * tau(p), u.flow.x * qOf(p));
}
// the principal strains of the skin at p: log of the compression (along the flow), log of the stretch (across it), and the
// direction of the compression in the world. G = dX/dx is the inverse of the deformation gradient F, so G^T G = (F F^T)^-1:
// its largest eigenvalue is 1 / (smallest stretch)^2.
struct Strain {
  gt: f32, // |grad travel time|: 1 / the local speed of the isochrones
  ec: f32,
  et: f32,
  dir: vec2f,
}
fn strain(p: vec2f) -> Strain {
  let d = 0.0015;
  let gx = (matX(p + vec2f(d, 0.0)) - matX(p - vec2f(d, 0.0))) / (2.0 * d);
  let gy = (matX(p + vec2f(0.0, d)) - matX(p - vec2f(0.0, d))) / (2.0 * d);
  let a = dot(gx, gx);
  let b = dot(gx, gy);
  let c = dot(gy, gy);
  let m = 0.5 * (a + c);
  let r = sqrt(0.25 * (a - c) * (a - c) + b * b);
  let mx = m + r;
  let mn = max(m - r, 1e-8);
  // the eigenvector of mx
  var dir = vec2f(b, mx - a);
  if (abs(b) < 1e-7) { dir = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), a > c); }
  return Strain(length(vec2f(gx.x, gy.x)) / u.flow2.x, 0.5 * log(mx), -0.5 * log(mn), normalize(dir));
}

// ---------------------------------------------------------------- periodic noise (period `per` along y)
fn wrapY(c: vec2f, per: f32) -> vec2f {
  return vec2f(c.x, c.y - per * floor(c.y / per));
}
fn vnP(p: vec2f, per: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(wrapY(i, per)), hash21(wrapY(i + vec2f(1.0, 0.0), per)), w.x), mix(hash21(wrapY(i + vec2f(0.0, 1.0), per)), hash21(wrapY(i + vec2f(1.0, 1.0), per)), w.x), w.y);
}
fn fbP(p0: vec2f, per0: f32) -> f32 {
  var p = p0;
  var per = per0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 3; i++) {
    s += a * vnP(p, per);
    p = p * 2.0 + vec2f(17.0, 9.0);
    per *= 2.0;
    a *= 0.5;
  }
  return s / 0.875;
}

// ---------------------------------------------------------------- the skin
struct Skin {
  z: f32,
  age: f32,
  hot: f32, // the thin hot line deep in a crease
  crack: f32,
  wall: f32, // glow up the walls of a crease
  occ: f32, // shadow under the overhangs
  ec: f32,
  et: f32,
}
fn lavaBase(p: vec2f, q: f32) -> f32 {
  let h = hsm(p.y);
  // it slopes away from the gap, domes a little across, and bulges where it is pushed out of the gap
  return -u.grid.w * h + 0.012 * (1.0 - min(q * q, 1.0)) * smoothstep(-0.05, 0.3, p.y) + 0.006 * exp(-pow((p.y + 0.02) / 0.08, 2.0));
}
// One fold, s in 0..1 between two creases (s falls downstream). A full round lobe pinched into tight creases at both ends,
// its crest leaning downstream (to s = sp < 0.5): sin^p of a warped s.
fn lobe(s: f32, sp: f32, p: f32) -> f32 {
  let sw = pow(max(s, 1e-6), log(0.5) / log(sp));
  return pow(max(sin(PI * sw), 0.0), p);
}
fn skin(p: vec2f) -> Skin {
  let q = qOf(p);
  let ta = tau(p);
  let age = max(ta, 0.0);
  let P = u.cool.w;
  let st = strain(p);
  // the birth time of this bit of skin in loops: what the pattern is drawn in
  let b = u.eye.w / P - ta / P;
  let texel = FSIZE.x / FDIM.x;
  var z = lavaBase(p, q);
  var hot = 0.0;
  var wall = 0.0;
  var occ = 1.0;
  var crack = 0.0;
  let sp = 0.5 - 0.35 * u.fold2.w;
  // how far the skin has been stretched sideways since it turned brittle: what tears it
  let tens = smoothstep(0.0, 0.5, st.et - u.extra.w - u.crack.y) * smoothstep(u.extra.y * 0.7, u.extra.y * 1.3, age);
  let octs = i32(u.fold2.z);
  for (var i = 0; i < octs; i++) {
    let fi = f32(i);
    // this octave starts when the skin is thick enough for its wavelength (lambda ~ thickness ~ sqrt(age)); where that is
    // on the axis, its strain there and its whole number of folds a loop come from the CPU (the same flow)
    let oa = u.octA[i];
    let lam = oa.x;
    let ageI = oa.y;
    let n = oa.z;
    let qs = u.octB[i].x;
    // the extra length of skin squeezed in since then goes into the height of the folds (an inextensible sheet)
    let exc = max(st.ec - oa.w, 0.0);
    let ramp = smoothstep(ageI * 0.5, ageI * 1.4, age);
    // the wavelength now, in the world: how far apart the isochrones of n folds a loop are here (smaller in the shear at the edges)
    let lamNow = P / (n * max(st.gt, 1e-3));
    var A = u.fold.w * lam / PI * sqrt(1.0 - exp(-2.0 * exc)) * ramp;
    A = min(A, u.fold2.x * lamNow);
    // anti-aliased by frequency: gone below 3 texels, and only sharp-creased when well above them
    // (and old folds squeezed to a fraction of their wavelength flatten out: the next, longer ones have taken over)
    let nextAge = select(1e9, u.octA[min(i + 1, 4)].y, i + 1 < octs);
    let taken = smoothstep(nextAge * 0.6, nextAge * 1.6, age);
    let aa = smoothstep(3.0 * texel, 6.0 * texel, lamNow) * mix(smoothstep(0.25, 0.5, lamNow / lam), smoothstep(0.35, 0.7, lamNow / lam), taken);
    let sharp = smoothstep(5.0 * texel, 14.0 * texel, lamNow);
    // the folds bend and break: their phase wanders with the streamline (noise in the octave's own units)
    let salt = vec2f(fi * 13.7, fi * 5.3);
    let nb = max(1.0, round(n / 3.0));
    let warp = TAU * u.fold2.y * (fbP(vec2f(q * qs, b * nb) + salt, nb) - 0.5) + 2.4 * u.fold2.y * (vnP(vec2f(q * qs * 0.7, b * n) + salt + 9.0, n) - 0.5);
    let ph = TAU * n * b + warp;
    let s = fract(ph / TAU);
    let h = mix(0.5 - 0.5 * cos(TAU * s), lobe(s, sp, u.crease.x), sharp);
    let spk = mix(0.5, sp, sharp);
    // ropes run out and others take over: their strength wanders along and across
    let nm = max(1.0, round(nb * 0.5));
    let strength = smoothstep(0.2, 0.75, fbP(vec2f(q * qs * 0.9, b * nm) + salt + 7.0, nm)) * (0.6 + 0.8 * vnP(vec2f(q * qs * 3.0, b * nb * 2.0) + salt, nb * 2.0));
    // the ropes lie down against the banks
    let amp = A * aa * strength * smoothstep(1.05, 0.55, abs(q));
    z += amp * (2.0 * h - 1.0);
    // the crease: a thin line of hot lava where it pinches, a glow up its walls that fades with the height above it
    let deep = amp / (amp + 0.0012);
    let dc = min(s, 1.0 - s) * lamNow;
    // (no thinner than a texel and a bit, or it beads along the texel grid; fainter instead)
    let wl = max(u.crease.y, 1.3 * texel);
    // (and by height too: on a steep wall a small distance across is a long way up)
    hot = max(hot, exp(-pow(dc / wl, 2.0)) * exp(-amp * 2.0 * h / (0.25 * u.crease.z)) * deep * sharp * min(1.0, u.crease.y / wl + 0.35) * smoothstep(0.004, 0.012, lamNow));
    // (mostly on the far wall, inside the crease; the near wall is the underside of the overhang)
    wall = max(wall, exp(-amp * 2.0 * h / u.crease.z) * deep * mix(0.12, 1.0, smoothstep(spk, 1.0, s)));
    // the tuck: each crest rolls over downstream; the crease under it and the foot of the next lobe lie in its shadow
    let under = clamp(exp(-(1.0 - s) / 0.1) + 0.85 * pow(1.0 - smoothstep(0.0, spk, s), 1.5), 0.0, 1.0);
    occ *= 1.0 - u.crease.w * deep * sharp * under;
    // splits along the crests: a lobe's top is stretched by its bending and by the sideways tension; few, ragged, hot inside
    if (i >= 1) {
      let kr = floor(ph / TAU);
      let km = kr - n * floor(kr / n);
      let hr = hash21(vec2f(km, fi + 3.0));
      let sv = vnoise(vec2f(q * qs * 0.45 + hr * 37.0, km * 1.7 + fi * 11.0));
      let mature = clamp(A / (u.fold2.x * lamNow + 1e-5), 0.0, 1.0);
      let on = smoothstep(0.58, 0.9, sv) * u.octB[0].y * mature * tens * aa;
      let w = on * lamNow * 0.16;
      let rag = (vnoise(vec2f(q * qs * 10.0, km * 3.1 + 0.5)) - 0.5) * 0.8 * w + (vnoise(vec2f(q * qs * 31.0, km * 2.3)) - 0.5) * 0.3 * w;
      let ds = abs(s - spk) * lamNow + rag;
      crack = max(crack, (1.0 - smoothstep(0.45 * w, w + 0.4 * texel, ds)) * min(1.0, w / (0.5 * texel)));
    }
  }
  // tears along the flow: the skin pulled apart sideways (across the tension direction), long lenses with ragged lips
  let csp = u.crack.x;
  let kq = floor(q / csp);
  for (var j = -1; j <= 1; j++) {
    let k = kq + f32(j);
    let wob = 0.5 * (fbP(vec2f(k * 7.13, b * 4.0), 4.0) - 0.5);
    let qk = (k + 0.5 + 0.6 * (hash21(vec2f(k, 3.1)) - 0.5) + wob) * csp;
    let on = smoothstep(0.55, 0.85, vnP(vec2f(k * 3.71 + 0.5, b * 3.0), 3.0));
    let wq = tens * u.crack.z * csp * on * (0.4 + 1.2 * hash21(vec2f(k, 8.3)));
    let rag = wq * (0.35 * (fbP(vec2f(k * 5.1 + q * 20.0, b * 24.0), 24.0) - 0.5) + 0.12 * (vnP(vec2f(k * 2.3 + q * 80.0, b * 90.0), 90.0) - 0.5));
    let dq = abs(q - qk) + rag;
    let tq = texel / Wd(p.y);
    crack = max(crack, (1.0 - smoothstep(0.45 * wq, wq + 0.4 * tq, dq)) * min(1.0, wq / (0.5 * tq)));
  }
  // the lava in a tear sits lower than the skin
  z -= u.crack.w * crack;
  return Skin(z, age, hot, crack, wall, occ, st.ec, st.et);
}

// ---------------------------------------------------------------- passes over the field
@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
struct FieldOut {
  @location(0) h: vec4f,
  @location(1) b: vec4f,
}
@fragment
fn fsField(@builtin(position) fp: vec4f) -> FieldOut {
  let p = FMIN + fp.xy / FDIM * FSIZE;
  let s = skin(p);
  var o: FieldOut;
  o.h = vec4f(s.z, s.ec, s.et, s.occ);
  o.b = vec4f(s.age, s.hot, s.crack, s.wall);
  return o;
}
// the gradient of the height, kept so it can be filtered smoothly
@fragment
fn fsGrad(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let c = vec2i(fp.xy);
  let mx = vec2i(FDIM) - 1;
  let h = textureLoad(texFH, c, 0);
  let hl = textureLoad(texFH, clamp(c - vec2i(1, 0), vec2i(0), mx), 0).r;
  let hr = textureLoad(texFH, clamp(c + vec2i(1, 0), vec2i(0), mx), 0).r;
  let hd = textureLoad(texFH, clamp(c - vec2i(0, 1), vec2i(0), mx), 0).r;
  let hu = textureLoad(texFH, clamp(c + vec2i(0, 1), vec2i(0), mx), 0).r;
  let tx = FSIZE / FDIM;
  // shadow of the skin upstream of here (the overhangs lean downstream): its horizon, a few samples up the flow
  let p = FMIN + fp.xy / FDIM * FSIZE;
  let e = 0.002;
  let dt = vec2f(tau(p + vec2f(e, 0.0)) - tau(p - vec2f(e, 0.0)), tau(p + vec2f(0.0, e)) - tau(p - vec2f(0.0, e)));
  let up = -dt / max(length(dt), 1e-9);
  var hor = 0.0;
  for (var k = 1; k <= 5; k++) {
    let r = tx.x * (1.0 + 0.8 * f32(k * k));
    let hs = textureSampleLevel(texFH, samp, (p + up * r - FMIN) / FSIZE, 0.0).r;
    hor = max(hor, (hs - h.r) / r);
  }
  let occS = 1.0 / (1.0 + 1.5 * hor * hor);
  return vec4f(h.r, (hr - hl) / (2.0 * tx.x), (hu - hd) / (2.0 * tx.y), h.a * occS);
}

// ---------------------------------------------------------------- what the lava gives out
// the grooves and cracks show the lava under the skin: hot, dimmed only as they close over
fn kGroove(age: f32) -> f32 {
  return max(kSkin(age), u.lava.z - (u.lava.z - u.extra.x) * (1.0 - exp(-age / u.cool.y)));
}
fn kSkin(age: f32) -> f32 {
  return u.lava.w + (u.lava.y - u.lava.w) * exp(-age / u.cool.x);
}
fn emitOf(B: vec4f, rim: f32, occW: f32) -> vec3f {
  let age = B.x;
  let Ks = kSkin(age);
  let Kg = kGroove(age);
  let Kc = max(Ks, u.lava.z - (u.lava.z - u.extra.x) * (1.0 - exp(-age / u.cool.z)));
  // the skin, the glow up the walls of its creases, the hot line deep in them, the tears
  var e = bbK(Ks) + bbK(Kg - 70.0) * B.w * u.misc.z * occW;
  e = mix(e, bbK(Kg + 20.0), B.y);
  e = mix(e, bbK(Kc), B.z);
  return mix(e, bbK(u.lava.z), rim);
}
fn fieldUV(p: vec2f) -> vec2f {
  return (p - FMIN) / FSIZE;
}
fn inField(p: vec2f) -> bool {
  let t = fieldUV(p);
  return all(t > vec2f(0.001)) && all(t < vec2f(0.999));
}
@fragment
fn fsEmit(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy / GDIM;
  var e = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let o = (vec2f(f32(k & 1), f32(k >> 1)) - 0.5) * 0.5 / GDIM;
    let B = textureSampleLevel(texFB, samp, uv + o, 0.0);
    e += emitOf(B, 0.0, 1.0);
  }
  // only where the lava is not under the rock
  let p = FMIN + uv * FSIZE;
  let zl = textureSampleLevel(texFN, samp, uv, 0.0).r;
  let zr = textureSampleLevel(texRock, samp, (p - DMIN) / DSIZE, 0.0).r;
  return vec4f(e * 0.25 * select(0.0, 1.0, zl > zr), 1.0);
}
fn blur(fp: vec2f, dir: vec2f, stride: f32) -> vec4f {
  let uv = fp / GDIM;
  var w = array<f32, 7>(0.1585, 0.1465, 0.1158, 0.0784, 0.0455, 0.0226, 0.0096);
  var c = textureSampleLevel(texGlow, samp, uv, 0.0).rgb * w[0];
  for (var k = 1; k < 7; k++) {
    let o = dir * f32(k) * stride / GDIM;
    c += (textureSampleLevel(texGlow, samp, uv + o, 0.0).rgb + textureSampleLevel(texGlow, samp, uv - o, 0.0).rgb) * w[k];
  }
  return vec4f(c, 1.0);
}
// twice: a narrow blur, then a wide one on it (the glow reaches the rock some way off)
@fragment
fn fsBlurH(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return blur(fp.xy, vec2f(1.0, 0.0), 1.5);
}
@fragment
fn fsBlurV(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return blur(fp.xy, vec2f(0.0, 1.0), 1.5);
}
@fragment
fn fsBlurH2(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return blur(fp.xy, vec2f(1.0, 0.0), 4.0);
}
@fragment
fn fsBlurV2(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return blur(fp.xy, vec2f(0.0, 1.0), 4.0);
}
fn glowAt(p: vec2f) -> vec3f {
  let t = fieldUV(p);
  let tc = clamp(t, vec2f(0.0), vec2f(1.0));
  let out = length((t - tc) * FSIZE);
  return textureSampleLevel(texGlow, samp, tc, 0.0).rgb * exp(-out / 0.08);
}

// ---------------------------------------------------------------- the rock
fn domes(p: vec2f, scale: f32, hgt: f32, salt: f32, ropes: f32) -> f32 {
  let q = p * scale * vec2f(1.0, 0.7) + salt;
  let n = floor(q);
  let f = q - n;
  var h = 0.0;
  for (var k = 0; k < 9; k++) {
    let g = vec2f(f32(k % 3 - 1), f32(k / 3 - 1));
    let o = hash22(n + g + salt);
    let r = g + o - f;
    let hc = hash21(n + g + salt * 1.7);
    let rad = 0.55 + 0.45 * hc;
    let dd = dot(r, r) / (rad * rad);
    let rho = sqrt(dd);
    let front = smoothstep(-0.1, 0.7, dot(r, vec2f(0.3 * (hc - 0.5), 1.0)) / max(length(r), 1e-4));
    let rp = ropes * front * sin(rho * 38.0 + 6.0 * hc + 3.0 * vnoise(q * 4.0)) * smoothstep(0.35, 0.75, rho) * (1.0 - smoothstep(0.85, 1.0, rho));
    let dome = hgt * (0.45 + 0.55 * hc) * (sqrt(max(0.0, 1.0 - dd)) + rp * 0.025);
    h = smax(h, dome, hgt * 0.25);
  }
  return h;
}
fn terrain(p: vec2f) -> f32 {
  let q = qOf(p);
  let W = Wd(p.y);
  // distance outside the edge of the flow, in the world, made ragged
  let dE = (abs(q) - 1.0) * W + (0.05 * (fbm(p * 5.0 + 1.3) - 0.5) + 0.05 * (fbm(p * 13.0) - 0.5) + 0.02 * (fbm(p * 32.0 + 5.0) - 0.5)) * mix(0.35, 1.0, smoothstep(-0.05, 0.3, p.y)) + 0.008 * (fbm(p * 45.0) - 0.5);
  let base = lavaBase(p, 1.0);
  let rocks = domes(p, 3.2, 0.07, 0.0, 1.0) + domes(p, 8.0, 0.025, 3.3, 0.8) + domes(p, 20.0, 0.007, 7.1, 0.0) + 0.0015 * fbm(p * 80.0);
  let bank = base + 0.01 + rocks * mix(0.3, 1.0, smoothstep(0.0, 0.2, dE)) + 0.015 * smoothstep(0.0, 0.15, dE);
  var r = mix(base - 0.04, bank, smoothstep(-0.015, 0.03, dE));
  // the rock the lava comes out of: a heap of rounded, lumpy masses round the gap, closed over it behind (the lava comes
  // from under it)
  var mass = 0.0;
  for (var k = 0; k < 6; k++) {
    let fk = f32(k);
    let hk = hash22(vec2f(fk, 4.7));
    let ck = vec2f((hk.x - 0.5) * 0.7, -0.25 - 0.45 * hk.y);
    let rk = 0.16 + 0.14 * hash21(vec2f(fk, 9.1));
    let dk = length((p - ck) * vec2f(1.0, 1.2)) / (rk * (1.0 + 0.35 * (fbm(p * 7.0 + fk * 3.1) - 0.5)));
    mass = smax(mass, (0.06 + 0.07 * hash21(vec2f(fk, 2.3))) * sqrt(max(0.0, 1.0 - dk * dk)), 0.03);
  }
  // the front of the heap, round the gap, and its lumps of old ropy flow
  let c = (p - vec2f(0.0, -0.3)) * vec2f(1.0, 1.4);
  let mr = length(c) / (0.32 + 0.1 * (fbm(p * 4.0 + 4.0) - 0.5));
  mass = smax(mass, 0.1 * sqrt(max(0.0, 1.0 - mr * mr)), 0.03);
  mass += (domes(p, 9.0, 0.02, 11.0, 0.6) + 0.006 * fbm(p * 40.0)) * smoothstep(0.0, 0.03, mass);
  // the cleft: open where the lava runs; its lip rounded and uneven, the walls steep but not straight
  let lip = -0.085 + 0.09 * (fbm(vec2f(p.x * 11.0, 1.7)) - 0.5) + 0.025 * (fbm(vec2f(p.x * 38.0, 5.3 + p.y * 20.0)) - 0.5);
  let cleft = smoothstep(-0.01, 0.07, dE) + smoothstep(lip + 0.01, lip - 0.04, p.y);
  // (and low over the lava itself: a rounded lip it runs out from under, not a wall)
  let low = mix(1.0, 0.4 + 0.6 * smoothstep(-0.02, 0.1, dE), smoothstep(lip - 0.16, lip - 0.03, p.y));
  mass *= clamp(cleft, 0.0, 1.0) * low;
  r = smax(r, base + mass, 0.02);
  return r;
}
@fragment
fn fsBakeRock(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = DMIN + fp.xy / HDIM * DSIZE;
  return vec4f(terrain(p), 0.0, 0.0, 1.0);
}
fn rockAt(p: vec2f) -> f32 {
  return textureSampleLevel(texRock, samp, (p - DMIN) / DSIZE, 0.0).r;
}
@fragment
fn fsBakeAO(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = DMIN + fp.xy / HDIM * DSIZE;
  let h0 = rockAt(p);
  var occ = 0.0;
  for (var d = 0; d < 8; d++) {
    let ang = f32(d) / 8.0 * TAU + 0.3;
    let dir = vec2f(cos(ang), sin(ang));
    var hor = 0.0;
    for (var s = 1; s <= 7; s++) {
      let r = 0.003 * f32(s * s) * 0.5 + 0.0015 * f32(s);
      hor = max(hor, (rockAt(p + dir * r) - h0) / r);
    }
    occ += 1.0 - 1.0 / sqrt(1.0 + hor * hor);
  }
  return vec4f(1.0 - occ / 8.0, 0.0, 0.0, 1.0);
}

// ---------------------------------------------------------------- the mesh
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) w: vec3f,
}
fn lavaZ(p: vec2f) -> f32 {
  if (!inField(p)) { return -9.0; }
  return textureSampleLevel(texFN, samp, fieldUV(p), 0.0).r;
}
@vertex
fn vsGround(@builtin(vertex_index) vi: u32) -> VOut {
  let nx = u32(u.grid.x);
  let quad = vi / 6u;
  let corner = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u), vec2u(0u, 1u))[vi % 6u];
  let ij = vec2u(quad % (nx - 1u), quad / (nx - 1u)) + corner;
  let p = DMIN + vec2f(ij) / (u.grid.xy - 1.0) * DSIZE;
  let z = smax(rockAt(p), lavaZ(p), 0.002);
  var o: VOut;
  o.w = vec3f(p, z);
  o.pos = u.vp * vec4f(o.w, 1.0);
  return o;
}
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
const SKY = vec3f(0.17, 0.19, 0.24);
const VENT = vec3f(0.0, -0.06, 0.03);
// dark satin rock or old skin: a dim sky, a faint key, and the glow of the lava (gl: its light here, toward: where from)
fn surfLit(n: vec3f, v: vec3f, alb: f32, rough: f32, f0: f32, ao: f32, gl: vec3f, toward: vec3f, key: f32) -> vec3f {
  let L = normalize(u.key.xyz);
  let skyC = SKY * u.rock.w;
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  var col = alb * skyC * (0.4 + 0.6 * n.z) * ao + min(F, 0.3) * skyC * 0.4 * ao * (1.0 - rough * 0.5);
  col += (alb / PI * max(dot(n, L), 0.0) + ggx(n, v, L, rough, f0)) * key * ao;
  let face = clamp(dot(n, toward) * 0.6 + 0.45, 0.0, 1.0);
  col += gl * face * (alb * 4.0 + min(F, 0.3) * 1.5);
  return col;
}
fn lavaCol(p0: vec2f, w: vec3f, v: vec3f, zl: f32, zr: f32, glow: vec3f) -> vec3f {
  // the mesh is coarser than the creases: find where the view ray meets the field's own surface near the mesh (a short
  // march across it, then the crossing interpolated), so the creases are as sharp as the field, not stepped by triangles
  let r = -v;
  let R = 0.003;
  var sPrev = -R;
  var fPrev = (w.z + r.z * sPrev) - textureSampleLevel(texFN, samp, fieldUV(w.xy + r.xy * sPrev), 0.0).x;
  var sr = 0.0;
  var found = false;
  if (fPrev > 0.0) {
    for (var k = 1; k <= 10; k++) {
      let sk = -R + 2.0 * R * f32(k) / 10.0;
      let fk = (w.z + r.z * sk) - textureSampleLevel(texFN, samp, fieldUV(w.xy + r.xy * sk), 0.0).x;
      if (fk <= 0.0 && !found) {
        sr = mix(sPrev, sk, fPrev / max(fPrev - fk, 1e-9));
        found = true;
      }
      sPrev = sk;
      fPrev = fk;
    }
  }
  let p = (w + r * sr).xy;
  let uv = fieldUV(p);
  let N = textureSampleLevel(texFN, samp, uv, 0.0);
  let B = textureSampleLevel(texFB, samp, uv, 0.0);
  // a fine grain in the skin, drawn in its material coordinates, so it is carried and squeezed with it (and loops)
  let bm = u.eye.w / u.cool.w - B.x / u.cool.w;
  let qm = qOf(p);
  let gq = vec2f(qm * 70.0, bm * 700.0);
  let gn = vec2f(vnP(gq, 700.0), vnP(gq + vec2f(31.0, 0.0), 700.0)) - 0.5;
  let n = normalize(vec3f(-N.y, -N.z, 1.0) + vec3f(gn * 0.12 * smoothstep(2.0, 15.0, B.x), 0.0));
  // hot where it runs shallow over the rock: the skin is torn against it
  let rim = exp(-max(zl - zr, 0.0) / 0.0012) * exp(-B.x / u.cool.y) * 0.6;
  let occ = N.w;
  let e = emitOf(B, rim, occ);
  // the skin: fresh it glows itself; old it is glassy, silvery black, lit by its creases and the glow around, and dark
  // under its overhangs
  let old = smoothstep(4.0, 30.0, B.x);
  let open = max(B.z, B.y);
  let Kg = kGroove(B.x);
  let gl = bbK(Kg) * B.w * u.misc.z * 0.5 + glow * 0.25 * u.rock.z * occ;
  let f0 = mix(0.04, 0.04 + 0.08 * u.misc.w, old);
  let rough = mix(0.45, u.rock.y * 0.75, old);
  let toward = normalize(vec3f(-n.xy, -0.4));
  var col = e + (1.0 - open) * surfLit(n, v, u.rock.x * mix(1.6, 1.0, old), rough, f0, occ, gl, toward, u.key.w);
  if (u.grid.z > 0.5) {
    // the strains: compression red, stretch green
    let S = textureSampleLevel(texFH, samp, uv, 0.0);
    col = vec3f(S.g, S.b, 0.0) * 0.08;
  }
  return col;
}
fn rockCol(p: vec2f, w: vec3f, v: vec3f, zl: f32, zr: f32, glow: vec3f) -> vec3f {
  let tx = DSIZE.x / HDIM.x;
  let hl = rockAt(p - vec2f(tx, 0.0));
  let hr = rockAt(p + vec2f(tx, 0.0));
  let hd = rockAt(p - vec2f(0.0, tx));
  let hu = rockAt(p + vec2f(0.0, tx));
  var n = normalize(vec3f(-(hr - hl) / (2.0 * tx), -(hu - hd) / (2.0 * tx), 1.0));
  let g = vec2f(vnoise(p * 900.0), vnoise(p * 900.0 + 7.0)) - 0.5;
  n = normalize(n + vec3f(g * 0.04, 0.0));
  let ao = textureSampleLevel(texAO, samp, (p - DMIN) / DSIZE, 0.0).r;
  // the glow from the lava: falls with height above it; the faces turned to it take more
  let lref = select(zr, max(zl, lavaBase(p, 1.0) - 0.01), zl > -1.0);
  let up = max(w.z - lref, 0.0);
  let e = 0.01;
  let gx = dot(glowAt(p + vec2f(e, 0.0)) - glowAt(p - vec2f(e, 0.0)), vec3f(0.3, 0.6, 0.1));
  let gy = dot(glowAt(p + vec2f(0.0, e)) - glowAt(p - vec2f(0.0, e)), vec3f(0.3, 0.6, 0.1));
  let lum = dot(glow, vec3f(0.3, 0.6, 0.1)) + 1e-4;
  let toward = normalize(vec3f(vec2f(gx, gy) / lum * 0.03, -0.5));
  var col = surfLit(n, v, u.rock.x, u.rock.y, 0.04, ao, glow * u.rock.z * exp(-up / 0.15) * 3.0, toward, u.key.w * 0.15);
  // and the gap itself, the brightest lava, lights the rock round it (with the rock's own shadow)
  let toV = VENT - w;
  let dv = length(toV);
  let lv = toV / dv;
  var sh = 1.0;
  for (var k = 1; k <= 12; k++) {
    let s = w + toV * (f32(k) / 13.0);
    sh = min(sh, clamp((s.z - rockAt(s.xy)) / 0.004 + 1.0, 0.0, 1.0));
  }
  col += bbK(u.lava.y) * u.rock.z * 0.0012 * max(dot(n, lv), 0.0) / (dv * dv + 0.002) * (u.rock.x * 3.0 + min(0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0), 0.3)) * sh;
  return col;
}
@fragment
fn fsGround(in: VOut) -> @location(0) vec4f {
  let p = in.w.xy;
  let v = normalize(u.eye.xyz - in.w);
  let dist = length(u.eye.xyz - in.w);
  let zr = rockAt(p);
  let zl = lavaZ(p);
  let glow = glowAt(p);
  // lava or rock, blended over a millimetre where they meet, so the edge is not stepped by the mesh
  let k = smoothstep(-0.0012, 0.0012, zl - zr);
  var col = vec3f(0.0);
  if (k > 0.001) { col += k * lavaCol(p, in.w, v, zl, zr, glow); }
  if (k < 0.999) { col += (1.0 - k) * rockCol(p, in.w, v, zl, zr, glow); }
  col = mix(col, vec3f(0.006, 0.006, 0.008) * u.rock.w, 1.0 - exp(-dist * u.misc.x));
  return vec4f(col, 1.0);
}
