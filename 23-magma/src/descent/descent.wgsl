// A lava flow that descends in folds, again and again, each descent twice as big as the one before (descent.html).
// The whole scene is self-similar about a point far upstream (the origin): scaling it by K = 2^m about the origin gives it
// back. So a camera that moves from c to K c in one loop sees the same picture again: an exact infinite loop.
// Heights are written as z = y * Z(f, s), with y the distance downstream, f = fract(log2(y) / m) where along the level a
// point is, and s = x / y across (the channel keeps its width in s, so it widens downstream).
// The rock Z(f, s) is baked once into a texture over one level (fsBake): plates, the pieces they break into and a crumpled
// skin, as voronoi layers whose cells double in size from one layer to the next; each layer fades in when its cells are
// small and out when they are big, relative to y, and every layer is the same pattern, so the bake repeats exactly from
// one level to the next. The lava is evaluated live: its folds travel slowly down, one fold per loop.

struct U {
  ivp: mat4x4f,
  eye: vec4f, // xyz, loop phase
  g: vec4f, // m (octaves per level), A (height of the first plateau under the origin line), fd (where the descent starts), S0 (half width of the channel, in s)
  g2: vec4f, // B (slope of the plateau), bankH (rock over the lava), lavaDepth (lava under the plates), relief
  fo: vec4f, // folds per level, foldAmp, phase (folds), alpha (how much the folds stretch on the descent)
  fo2: vec4f, // lean, creaseP, bow, wrinkle
  rk: vec4f, // albedo, rough, crumple, shadow
  sun: vec4f, // direction to the sun, power
  li: vec4f, // sky, lava gain, rock glow, fog
  lv: vec4f, // crease glow, stretch glow, edge glow, foot glow
  rs: vec4f, // width, height, debug, first level of the surface bake
  ms: vec4f, // mesh: columns, rows, rows a level
  vp: mat4x4f,
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tH: texture_2d<f32>; // rock height Z
@group(0) @binding(2) var tI: texture_2d<f32>; // tone, bank (1 on rock, 0 in the channel), crack opening, -
@group(0) @binding(3) var tA: texture_2d<f32>; // cavity
@group(0) @binding(4) var sm: sampler; // clamped across, repeating along
@group(0) @binding(5) var tS: texture_2d<f32>; // this frame's surface over NL levels from the camera's: z / y, lava heat (-1 on rock)
@group(0) @binding(6) var sc: sampler; // clamped
@group(0) @binding(7) var tD: texture_2d<f32>; // how crumbly the rock is, flecks
@group(0) @binding(8) var tM: texture_2d<f32>; // the small facets: slope x, y, the facet's number, hairline cracks

const RW = 6144.0;
const RH = 2048.0;
const SMAX = 0.8;
const SW = 2048.0;
const RPL = 512.0; // rows of the surface bake per level
const NL = 5.0;
const PI = 3.14159265;

@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// ---------------- hashes and noise (integer, so they hold up far from the origin) ----------------
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn h2(c: vec2i, sd: u32) -> f32 {
  return f32(pcg(pcg(bitcast<u32>(c.x) + sd * 1013u) + bitcast<u32>(c.y)) >> 8u) / 16777216.0;
}
fn h4(a: vec2i, b: vec2i) -> f32 {
  return f32(pcg(pcg(pcg(bitcast<u32>(a.x)) + bitcast<u32>(a.y)) ^ pcg(bitcast<u32>(b.x) * 3u + bitcast<u32>(b.y) + 77u)) >> 8u) / 16777216.0;
}
fn vn(p: vec2f, sd: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i, sd), h2(i + vec2i(1, 0), sd), w.x), mix(h2(i + vec2i(0, 1), sd), h2(i + vec2i(1, 1), sd), w.x), w.y);
}
// value noise whose lattice repeats every `per` cells in x (for what travels with the folds)
fn vnp(p: vec2f, per: i32, sd: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let x0 = ((i.x % per) + per) % per;
  let x1 = (x0 + 1) % per;
  let a = h2(vec2i(x0, i.y), sd);
  let b = h2(vec2i(x1, i.y), sd);
  let c = h2(vec2i(x0, i.y + 1), sd);
  let d = h2(vec2i(x1, i.y + 1), sd);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

fn win(l: f32, a: f32, b: f32) -> f32 {
  return smoothstep(a, a + 1.0, l) * (1.0 - smoothstep(b - 1.0, b, l));
}

// ---------------- voronoi with open and closed edges ----------------
struct VO {
  e: f32, // to the nearest open edge (cells)
  er: f32, // that edge's number, 0..1 over the open ones
  eall: f32, // to the nearest edge, open or not
  a: vec2i,
  b: vec2i, // the cell across the nearest edge
  ra: vec2f, // from a's point to here
  rb: vec2f,
  en: vec2f, // normal of the nearest edge (pointing away from this cell)
}
fn cpt(c: vec2i) -> vec2f {
  return 0.5 + 0.85 * (vec2f(h2(c, 11u), h2(c, 23u)) - 0.5);
}
fn vor(x: vec2f, gate: f32) -> VO {
  let n = vec2i(floor(x));
  let f = fract(x);
  var md = 9.0;
  var mg = vec2i(0);
  var mr = vec2f(0.0);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2i(i, j);
      let r = vec2f(g) + cpt(n + g) - f;
      let d = dot(r, r);
      if (d < md) {
        md = d;
        mg = g;
        mr = r;
      }
    }
  }
  var o: VO;
  o.e = 9.0;
  o.er = 0.0;
  o.eall = 9.0;
  o.a = n + mg;
  o.b = n + mg;
  o.ra = -mr;
  o.rb = -mr;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      if (i == 0 && j == 0) {
        continue;
      }
      let g = mg + vec2i(i, j);
      let r = vec2f(g) + cpt(n + g) - f;
      let dd = dot(0.5 * (mr + r), normalize(r - mr));
      let cb = n + g;
      if (dd < o.eall) {
        o.eall = dd;
        o.b = cb;
        o.rb = -r;
      }
      let er = h4(o.a + cb, o.a ^ cb);
      if (er >= gate && dd < o.e) {
        o.e = dd;
        o.er = (er - gate) / (1.0 - gate);
      }
    }
  }
  return o;
}

// ---------------- the profile of one level ----------------
fn smoother(x: f32) -> f32 {
  let t = clamp(x, 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}
// the lava's height on level 0 (y from 1 to K): a gently sloping plateau, then a smooth descent down to the next one
fn prof0(f: f32) -> f32 {
  let K = exp2(u.g.x);
  let S = smoother((f - u.g.z) / (1.0 - u.g.z));
  return -u.g.y * (1.0 + (K - 1.0) * (u.g2.x * f + (1.0 - u.g2.x) * S));
}

// the channel along a level: its centre wanders, it narrows at the lip of the descent and fans out below
fn chan(f: f32) -> vec2f {
  let S0 = u.g.w;
  var dip = 0.0;
  for (var k = -1; k <= 1; k++) {
    let d = (f - u.g.z - f32(k)) / 0.16;
    dip += exp(-d * d);
  }
  let c = S0 * (0.45 * sin(2.0 * PI * f + 1.0) + 0.15 * sin(4.0 * PI * f + 2.5));
  return vec2f(c, S0 * (1.0 - 0.38 * dip + 0.15 * exp(-pow((fract(f + 0.5) - 0.5) / 0.2, 2.0))));
}

// ---------------- bake: the rock over one level ----------------
// The rock is blender/crust.py (v4) written for the GPU, in the coordinates of one level unrolled: X = s, Y = f ln2 m
// (both over the distance from the origin, so a feature's size grows with it, and the map is close to conformal), divided
// by `sig` to get crust.py's units. Y repeats every level, so every voronoi and noise lattice here wraps along Y with a
// whole number of cells a level (frequencies are rounded to fit).
const SIG = 1.5; // relative units of one crust.py unit (across and along)
fn pc() -> f32 {
  return 0.693147 * u.g.x / SIG; // a level in crust units
}
// a frequency rounded so a level holds a whole number of cells: (frequency, cells a level)
fn fq(k: f32) -> vec2f {
  let n = max(1.0, round(k * pc()));
  return vec2f(n / pc(), n);
}
fn wrapc(c: vec2i, n: i32) -> vec2i {
  return vec2i(c.x, ((c.y % n) + n) % n);
}
fn vnP(p: vec2f, n: i32, sd: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = h2(wrapc(i, n), sd);
  let b = h2(wrapc(i + vec2i(1, 0), n), sd);
  let c = h2(wrapc(i + vec2i(0, 1), n), sd);
  let d = h2(wrapc(i + vec2i(1, 1), n), sd);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
// crust.py's fbm (about -1..1), octaves exactly x2 so they keep wrapping
fn fbmP(X: vec2f, k: f32, oct: i32, sd: u32) -> f32 {
  let q = fq(k);
  var s = 0.0;
  var a = 0.5;
  var nn = 0.0;
  var mul = 1.0;
  for (var i = 0; i < oct; i++) {
    s += a * (vnP(X * q.x * mul, i32(q.y * mul), sd + u32(i) * 7u) - 0.5);
    nn += a;
    a *= 0.5;
    mul *= 2.0;
  }
  return s * (2.0 / nn) * 1.6;
}
fn cptP(c: vec2i, n: i32, sd: u32, jit: f32) -> vec2f {
  let w = wrapc(c, n);
  return 0.5 + jit * (vec2f(h2(w, sd), h2(w, sd + 101u)) - 0.5);
}
// voronoi with open and closed edges on a lattice that wraps every n cells along Y; ids come back wrapped
fn vorP(x: vec2f, n: i32, sd: u32, jit: f32, gate: f32, nb: i32) -> VO {
  let c0 = vec2i(floor(x));
  let f = fract(x);
  var md = 9.0;
  var mg = vec2i(0);
  var mr = vec2f(0.0);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2i(i, j);
      let r = vec2f(g) + cptP(c0 + g, n, sd, jit) - f;
      let d = dot(r, r);
      if (d < md) {
        md = d;
        mg = g;
        mr = r;
      }
    }
  }
  var o: VO;
  o.e = 9.0;
  o.er = 0.0;
  o.eall = 9.0;
  o.a = wrapc(c0 + mg, n);
  o.b = o.a;
  o.ra = -mr;
  o.rb = -mr;
  for (var j = -nb; j <= nb; j++) {
    for (var i = -nb; i <= nb; i++) {
      if (i == 0 && j == 0) {
        continue;
      }
      let g = mg + vec2i(i, j);
      let r = vec2f(g) + cptP(c0 + g, n, sd, jit) - f;
      let dd = dot(0.5 * (mr + r), normalize(r - mr));
      let cb = wrapc(c0 + g, n);
      if (dd < o.eall) {
        o.eall = dd;
        o.b = cb;
        o.rb = -r;
        o.en = normalize(r - mr);
      }
      if (gate > 0.0) {
        let er = h4(o.a + cb, o.a ^ cb);
        if (er >= gate && dd < o.e) {
          o.e = dd;
          o.er = (er - gate) / (1.0 - gate);
        }
      }
    }
  }
  if (gate <= 0.0) {
    o.e = o.eall;
    o.er = h4(o.a + o.b, o.a ^ o.b);
  }
  return o;
}
// a level of voronoi at crust frequency k: X in crust units, warped
struct VL {
  v: VO,
  k: f32,
}
fn level(X: vec2f, k: f32, sd: u32, jit: f32, gate: f32, nb: i32) -> VL {
  let q = fq(k);
  return VL(vorP(X * q.x, i32(q.y), sd, jit, gate, nb), q.x);
}
fn plate(v: VO, sd: u32, off: vec2f, tilt: f32, wb: f32) -> f32 {
  let oa = off.x + off.y * pow(h2(v.a, sd + 1u), 1.5);
  let ob = off.x + off.y * pow(h2(v.b, sd + 1u), 1.5);
  let va = oa + tilt * ((h2(v.a, sd + 2u) - 0.5) * 2.0 * v.ra.x + (h2(v.a, sd + 3u) - 0.5) * 2.0 * v.ra.y);
  let vb = ob + tilt * ((h2(v.b, sd + 2u) - 0.5) * 2.0 * v.rb.x + (h2(v.b, sd + 3u) - 0.5) * 2.0 * v.rb.y);
  return va + (vb - va) * 0.5 * (1.0 - smoothstep(0.0, wb, v.eall));
}
fn shoulderD(ec: f32, R: f32, inside: f32, ramp: f32) -> f32 {
  if (ec < 0.0) {
    // the wall slopes down over `ramp`: a sheer wall in a height field is a curtain that stretches every bump on its rim
    return R + inside * smoothstep(0.0, 1.0, -ec / ramp);
  }
  let t = min(ec, R);
  return R - sqrt(max(R * R - (R - t) * (R - t), 0.0));
}
fn sstep(a: f32, b: f32, x: f32) -> f32 {
  return smoothstep(a, b, x);
}

struct BakeOut {
  @location(0) h: vec4f,
  @location(1) info: vec4f,
  @location(2) det: vec4f,
  @location(3) mic: vec4f,
}
@fragment
fn fsBake(@builtin(position) fp: vec4f) -> BakeOut {
  let s = (fp.x / RW * 2.0 - 1.0) * SMAX;
  let f = fp.y / RH;
  let X = vec2f(s, f * 0.693147 * u.g.x) / SIG;
  let cw = chan(f);
  // the river (crust.py: across, half width with broken banks, signed distance to them, wider cracks near it)
  let across = (s - cw.x) / SIG;
  let wc = cw.y / SIG + 0.02 * fbmP(X, 9.0, 3, 1u) + 0.006 * fbmP(X, 40.0, 2, 3u) + 0.003 * fbmP(X, 70.0, 2, 2u);
  let ecR = abs(across) - wc;
  let boost = exp(-max(ecR, 0.0) / 0.07) * 2.5;
  // warps, shared down the levels
  let wa = vec2f(0.05 * fbmP(X, 2.5, 3, 10u) + 0.012 * fbmP(X, 12.0, 2, 11u), 0.05 * fbmP(X, 2.5, 3, 12u) + 0.012 * fbmP(X, 12.0, 2, 13u));
  let wA = wa + 0.0025 * vec2f(fbmP(X, 70.0, 2, 14u), fbmP(X, 70.0, 2, 64u));
  let wB = 0.6 * wa + 0.006 * vec2f(fbmP(X, 25.0, 2, 18u), fbmP(X, 25.0, 2, 19u)) + 0.0012 * vec2f(fbmP(X, 140.0, 2, 16u), fbmP(X, 140.0, 2, 66u));
  let wC = wB + 0.0008 * vec2f(fbmP(X, 200.0, 2, 20u), fbmP(X, 200.0, 2, 70u));
  let shat = sstep(-0.35, 0.45, fbmP(X, 2.2, 3, 70u));
  // A: the big plates
  let A = level(X + wA, 5.0, 100u, 0.85, 0.1, 2);
  let widthA = (0.0012 + 0.008 * pow(A.v.er, 3.0)) * (1.0 + boost);
  let RA = 0.014 + 0.022 * h2(A.v.a, 107u);
  let ecA = A.v.e / A.k - widthA * 0.5 + 0.005 * fbmP(X, 30.0, 3, 31u) + 0.002 * fbmP(X, 90.0, 2, 34u);
  let topA = plate(A.v, 110u, vec2f(0.004, 0.028), 0.012, 0.15);
  // B: the pieces they break into, more of them where the crust is shattered
  let B = level(X + wB, 13.0, 200u, 0.85, 0.92 - 0.75 * shat, 2);
  let widthB = (0.0007 + 0.0035 * B.v.er * B.v.er) * (1.0 + 0.6 * boost);
  let RB = 0.005 + 0.01 * h2(B.v.a, 207u);
  let ecB = B.v.e / B.k - widthB * 0.5 + 0.0025 * fbmP(X, 60.0, 2, 32u);
  let topB = plate(B.v, 210u, vec2f(-0.006, 0.012), 0.003, 0.12);
  // C: fine shallow seams
  let C = level(X + wC, 34.0, 300u, 0.85, 0.97 - 0.45 * shat, 2);
  let widthC = 0.0004 + 0.0008 * C.v.er;
  let ecC = C.v.e / C.k - widthC * 0.5 + 0.0005 * fbmP(X, 160.0, 2, 33u);
  // crumbly or smooth: per plate and in patches; smooth plates keep big flat broken faces
  let detail = clamp(0.5 + 0.35 * pow(h2(A.v.a, 130u), 1.5) + 0.3 * fbmP(X, 6.0, 3, 131u) + 0.15 * shat, 0.25, 1.2);
  var crum = 0.0;
  {
    let wq = 0.6 * wa;
    let F = level(X + wq, 9.0, 350u, 0.9, 0.0, 1);
    let r = h2(F.v.a, 351u);
    crum += 0.022 * select(1.0, -0.6, r < 0.4) * (0.3 + 0.7 * h2(F.v.a, 352u)) * F.v.eall / F.k * 9.0 * (1.25 - 0.8 * min(detail, 1.0));
  }
  let ks = array<f32, 3>(26.0, 65.0, 160.0);
  let am = array<f32, 3>(0.009, 0.0055, 0.002);
  for (var i = 0; i < 3; i++) {
    let k = ks[i];
    let sd = 400u + u32(i) * 100u;
    let wq = vec2f(fbmP(X, k * 0.5, 2, sd + 5u), fbmP(X, k * 0.5, 2, sd + 6u)) * (0.4 / k);
    let F = level(X + wq, k, sd, 0.9, 0.0, 1);
    let r = h2(F.v.a, sd + 7u);
    crum += am[i] * select(1.0, -0.7, r < 0.3) * (0.4 + 0.6 * h2(F.v.a, sd + 8u)) * F.v.eall * (0.2 + 1.1 * detail);
  }
  crum *= u.rk.z;
  let base = 0.008 * fbmP(X, 3.0, 3, 41u) + 0.004 * fbmP(X, 11.0, 3, 42u);
  let ecm = max(min(min(ecA, ecB), ecR), 0.0);
  let dome = 0.022 * (1.0 - exp(-ecm / 0.03)) * (0.7 + 0.6 * h2(A.v.a, 140u));
  let top = (base + topA + topB) * 1.5 + dome + crum;
  let drop = max(max(shoulderD(ecA, RA, 0.1, 0.0025), shoulderD(ecB, RB, 0.1, 0.002)), max(shoulderD(ecC, 0.001, 0.0045, 0.001), shoulderD(ecR, 0.012, 0.1, 0.01)));
  let LL = -0.032;
  let h = max(top - drop, -0.1);
  // into this page's units: the lava sheet sits at the level's profile, the rock rises from it
  let zr = prof0(f) / exp2(f * u.g.x) - u.g2.z + (h - LL) * SIG * u.g2.w;
  let openw = max(select(0.0, widthA, ecA < 0.0), select(0.0, widthB, ecB < 0.0));
  let seam = (0.2 + 0.8 * shat) * clamp(1.0 - (ecC + widthC * 0.5) / 0.0008, 0.0, 1.0) * select(0.0, 1.0, ecA > 0.0 && ecB > 0.0) * (0.35 + 0.65 * min(boost, 1.0));
  let tone = clamp(0.55 * h2(A.v.a, 120u) * h2(A.v.a, 120u) + 0.25 * topB / 0.012 + 0.3 * (0.5 + 0.5 * fbmP(X, 9.0, 3, 121u)), 0.0, 1.0);
  var o: BakeOut;
  o.h = vec4f(zr, 0.0, 0.0, 1.0);
  o.info = vec4f(tone, sstep(-0.004, 0.004, ecR), clamp(openw / 0.012, 0.0, 1.0), seam);
  let mi = micro(X, detail, SMAX * 2.0 / RW / SIG);
  o.det = vec4f(detail / 1.2, mi.fl, 0.0, 1.0);
  o.mic = vec4f(mi.g, mi.facet, mi.line);
  return o;
}

// cavity: how much of the sky the rock around hides, in world units (the next level up is K times bigger)
@fragment
fn fsAO(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let m = u.g.x;
  let ix = vec2i(fp.xy);
  let f = fp.y / RH;
  let s = (fp.x / RW * 2.0 - 1.0) * SMAX;
  let y = exp2(f * m);
  let z0 = textureLoad(tH, ix, 0).x * y;
  var occ = 0.0;
  for (var k = 0; k < 8; k++) {
    let a = f32(k) * PI * 0.25 + 0.3;
    for (var r = 0; r < 3; r++) {
      let rad = array<f32, 3>(6.0, 18.0, 48.0)[r];
      let o = vec2f(cos(a), sin(a)) * rad;
      let fy = (fp.y + o.y) / RH;
      let tx = clamp(i32(fp.x + o.x), 0, i32(RW) - 1);
      let ty = ((i32(floor(fp.y + o.y)) % i32(RH)) + i32(RH)) % i32(RH);
      let y2 = exp2(fy * m);
      let s2 = (f32(tx) / RW * 2.0 - 1.0) * SMAX;
      let z2 = textureLoad(tH, vec2i(tx, ty), 0).x * y2;
      let d = length(vec2f(s2 * y2 - s * y, y2 - y));
      occ += clamp((z2 - z0) / max(d, 1e-5) - 0.05, 0.0, 1.0);
    }
  }
  return vec4f(clamp(1.0 - occ / 24.0 * 1.6, 0.0, 1.0));
}

// ---------------- the lava ----------------
// a cheaper periodic value noise for the lava (one pcg a lattice point): it runs several times a pixel
fn hq(x: i32, y: i32, sd: u32) -> f32 {
  return f32(pcg((bitcast<u32>(x) * 1597334677u) ^ (bitcast<u32>(y) * 3812015801u) ^ (sd * 2654435769u)) >> 8u) / 16777216.0;
}
fn vnq(p: vec2f, per: i32, sd: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let x0 = ((i.x % per) + per) % per;
  let x1 = (x0 + 1) % per;
  return mix(mix(hq(x0, i.y, sd), hq(x1, i.y, sd), w.x), mix(hq(x0, i.y + 1, sd), hq(x1, i.y + 1, sd), w.x), w.y);
}
struct LV {
  z: f32, // relative height (z / y)
  heat: f32,
  hp: f32, // fold profile 0 (crease) .. 1 (crest)
  occ: f32, // shadow tucked under the crests
}
// for the dump: soft = the ropes' rounded profile only (blender/descent.py lays the pinched crease on per pixel from the
// phases, so the crease does not stair-step along the vertex grid); dUe, dR = each octave's phase and amplitude / wavelength
var<private> soft = false;
var<private> dUe = vec3f(0.0);
var<private> dR = vec3f(0.0);
var<private> dLam = 0.0;
var<private> dStr = 0.0;
fn lava(L2: f32, s: f32, bank: f32, openw: f32, fine: bool) -> LV {
  let m = u.g.x;
  let rho = L2 / m;
  let i = floor(rho);
  let f = rho - i;
  let y = exp2(L2);
  let zp = prof0(f) * exp2(i * m) / y;
  let ch = 1.0 - bank;
  var o: LV;
  // under the plates: a flat sheet, hot where a crack opens wide or the river is near
  let under = zp - u.g2.z;
  let cw = chan(f);
  let hu = 0.18 + 0.5 * openw + 0.3 * (1.0 - smoothstep(0.0, 0.25, abs(s - cw.x) - cw.y));
  if (ch < 0.001) {
    o.z = under;
    o.heat = hu;
    o.hp = 0.5;
    o.occ = 1.0;
    return o;
  }
  let qn = (s - cw.x) / cw.y;
  let q2 = min(qn * qn, 1.5);
  // folds as in folds.html: three octaves of ropes (nf, 2 nf, 4 nf a level), each pinched into creases, leaning
  // downstream, its phase wandering across the flow and its strength coming and going. They are stretched long on the
  // descent and bunched at its foot (G), bow downstream in the middle, and travel 1, 2, 4 folds a loop (the same speed),
  // their noise repeating every nk - advance folds, so the loop is exact.
  let nf = u.fo.x;
  let al = u.fo.w;
  // where the folds bunch (just past the foot, f 0..0.2) and where they stretch (the middle of the descent): G is f plus
  // two smoothsteps of equal area and opposite sign, so it still runs 0..1 a level
  let K = 0.27 * al;
  let c2 = u.g.z + 0.5 * (1.0 - u.g.z);
  let w2 = 0.45 * (1.0 - u.g.z);
  let x1 = clamp(f / 0.2, 0.0, 1.0);
  let x2 = clamp((f - c2 + w2) / (2.0 * w2), 0.0, 1.0);
  let G = f + K * (x1 * x1 * (3.0 - 2.0 * x1) - x2 * x2 * (3.0 - 2.0 * x2));
  let dG = 1.0 + K * (6.0 * x1 * (1.0 - x1) / 0.2 - 6.0 * x2 * (1.0 - x2) / (2.0 * w2));
  let foot = exp(-f / 0.07) + 0.6 * exp(-(1.0 - f) / 0.04);
  let comp = smoothstep(0.45, 1.5, dG);
  let edge = smoothstep(1.08, 0.6, abs(qn));
  let sp = 0.5 - 0.35 * u.fo2.x;
  let texel = 0.0014;
  var z = zp + 0.008 * (1.0 - q2);
  var hot = 0.0;
  var wall = 0.0;
  var occ = 1.0;
  var hp = 0.5;
  for (var k = 0; k < 3; k++) {
    let fk = f32(k);
    let adv = exp2(fk);
    let nk = nf * adv;
    let M = i32(nk - adv);
    // (the bow is a fixed shift in G, so the phase keeps rising downstream: no closed rings where G stretches fast)
    let uk = nk * (i + G - u.fo2.z * (1.0 - q2)) - adv * u.fo.z;
    let lam = 0.693147 * m / (nk * dG);
    let qs = cw.y / (2.5 * lam);
    let sd = 60u + u32(k) * 10u;
    let c3 = max(1, i32(round(f32(M) / 3.0)));
    let c6 = max(1, i32(round(f32(M) / 6.0)));
    let warp = 0.9 * (vnq(vec2f(uk * f32(c3) / f32(M), qn * qs), c3, sd) - 0.5);
    let ue = uk + warp;
    let sw = fract(ue);
    // (s as folds.html has it: falling downstream)
    let s1 = 1.0 - sw;
    let strength = smoothstep(0.15, 0.75, vnq(vec2f(uk * f32(c6) / f32(M), qn * qs * 0.9 + 7.0), c6, sd + 2u)) * 1.15;
    // the coarse ropes where the lava is squeezed (the foot, the plateau), the fine ones everywhere but thinned on the fall
    let envk = select(mix(0.5, 1.0, comp), mix(0.15, 1.0, comp) * (0.5 + 0.7 * foot), k == 0);
    let aa = smoothstep(3.0 * texel, 6.0 * texel, lam);
    let sharp = smoothstep(5.0 * texel, 14.0 * texel, lam);
    let swp = pow(max(s1, 1e-6), log(0.5) / log(sp));
    var h = mix(0.5 - 0.5 * cos(2.0 * PI * s1), pow(max(sin(PI * swp), 0.0), u.fo2.y), sharp);
    let amp = u.fo.y * 0.2 * lam * strength * envk * edge * aa;
    if (soft) {
      h = 0.5 - 0.5 * cos(2.0 * PI * s1);
      dUe[k] = ue;
      dR[k] = amp / lam;
      if (k == 0) {
        dLam = lam;
      }
    }
    z += amp * (2.0 * h - 1.0);
    if (k == 0) {
      hp = h;
    }
    if (fine) {
      let deep = smoothstep(0.0, 0.06 * lam, amp);
      let dc = min(s1, 1.0 - s1) * lam;
      let wl = max(0.0007, 1.3 * texel);
      hot = max(hot, exp(-pow(dc / wl, 2.0)) * exp(-amp * 2.0 * h / (0.05 * lam)) * deep * sharp);
      wall = max(wall, exp(-amp * 2.0 * h / (0.18 * lam)) * deep * mix(0.12, 1.0, smoothstep(sp, 1.0, s1)));
      let under = clamp(exp(-(1.0 - s1) / 0.1) + 0.85 * pow(1.0 - smoothstep(0.0, sp, s1), 1.5), 0.0, 1.0);
      occ *= 1.0 - 0.75 * deep * sharp * under;
    }
  }
  var stretch = clamp((1.0 - dG) / 0.8, 0.0, 1.0);
  dStr = stretch * ch;
  var veins = 0.0;
  if (fine) {
    let per = i32(nf) - 1;
    let u0 = nf * (i + G) - u.fo.z;
    let wr = vnq(vec2f(u0 * 5.0, s * 90.0), per * 5, 43u) + 0.5 * vnq(vec2f(u0 * 13.0, s * 230.0), per * 13, 44u);
    z += u.fo2.w * 0.0006 * (wr - 0.75);
    veins = pow(1.0 - abs(2.0 * vnq(vec2f(u0 * 1.0, qn * 4.0), per, 45u) - 1.0), 10.0);
  }
  var heat = u.lv.x * (0.9 * hot + 0.45 * wall) * edge + u.lv.y * stretch * stretch * (0.25 + 0.75 * veins) + u.lv.z * smoothstep(0.9, 1.02, abs(qn)) + u.lv.w * foot * (0.3 + 0.7 * wall);
  o.z = mix(under, z, ch);
  o.heat = mix(hu, heat, ch);
  o.hp = hp;
  o.occ = mix(1.0, occ, ch);
  return o;
}

// the rock's small detail at a point (crust units): the slope it adds, the facet's number, hairline cracks, flecks
struct MI {
  g: vec2f,
  facet: f32,
  line: f32,
  fl: f32,
}
fn micro(X: vec2f, det: f32, pix: f32) -> MI {
  var o: MI;
  let ks = array<f32, 3>(180.0, 430.0, 1000.0);
  let kk = array<f32, 3>(0.24, 0.2, 0.14);
  let am = array<f32, 3>(0.004, 0.0018, 0.0008);
  let dm = (det * 1.1 + 0.15) * 1.5;
  o.facet = 0.5;
  for (var i = 0; i < 3; i++) {
    let q = fq(ks[i]);
    let fade = smoothstep(1.2, 3.5, 1.0 / q.x / pix);
    if (fade <= 0.0) {
      continue;
    }
    let qw = fq(ks[i] * 0.35);
    let wv = vec2f(vnP(X * qw.x, i32(qw.y), 90u + u32(i)), vnP(X * qw.x + vec2f(17.3, 0.0), i32(qw.y), 93u + u32(i)));
    let v = vorP((X + wv * am[i]) * q.x, i32(q.y), 500u + u32(i) * 10u, 0.9, 0.0, 1);
    let sg = select(1.0, -0.7, h2(v.a, 41u) < 0.3);
    o.g += -v.en * sg * kk[i] * dm * fade;
    if (i == 0) {
      o.facet = mix(0.5, h2(v.a, 42u), fade);
    }
  }
  let qh = fq(75.0);
  let fh = smoothstep(1.0, 3.0, 0.035 / qh.x / pix);
  if (fh > 0.0) {
    let qw = fq(40.0);
    let wv = vec2f(vnP(X * qw.x, i32(qw.y), 95u), vnP(X * qw.x + vec2f(17.3, 0.0), i32(qw.y), 96u));
    let v = vorP((X + wv * 0.006) * qh.x, i32(qh.y), 560u, 0.9, 0.0, 1);
    let qm = fq(18.0);
    let mask = select(0.0, 1.0, vnP(X * qm.x, i32(qm.y), 97u) > 0.52) * det * 0.8 * fh;
    let l = 1.0 - min(v.eall * 28.0, 1.0);
    o.line = l * mask;
    if (l > 0.0) {
      o.g -= 0.0007 * 1.5 * 28.0 * v.en * qh.x * mask;
    }
  }
  let qf = fq(320.0);
  o.fl = mix(0.5, 0.65 * vnP(X * qf.x, i32(qf.y), 98u) + 0.35 * vnP(X * qf.x * 2.0, i32(qf.y * 2.0), 99u), smoothstep(1.0, 3.0, 1.0 / qf.x / pix));
  return o;
}

// ---------------- the picture ----------------
fn uvOf(L2: f32, s: f32) -> vec2f {
  return vec2f((s / SMAX + 1.0) * 0.5, fract(L2 / u.g.x));
}
// this frame's lava surface, over NL levels starting a level behind the camera
@fragment
fn fsSurf(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let s = (fp.x / SW * 2.0 - 1.0) * SMAX;
  let rho = u.rs.w + fp.y / RPL;
  let L2 = rho * u.g.x;
  let uv = vec2f((s / SMAX + 1.0) * 0.5, fract(rho));
  let inf = textureSampleLevel(tI, sm, uv, 0.0);
  let lv = lava(L2, s, inf.y, inf.z, false);
  return vec4f(lv.z, 0.0, 0.0, 1.0);
}
fn uvS(p: vec2f) -> vec2f {
  let y = max(p.y, 1e-4);
  return vec2f((p.x / y / SMAX + 1.0) * 0.5, (log2(y) / u.g.x - u.rs.w) / NL);
}
fn surfZ(p: vec2f) -> f32 {
  let st = uvS(p);
  if (st.y > 0.999 || st.y < 0.001) {
    // past the levels of this frame's bake (far off, near the horizon): the rock alone, over the plain lava
    let y = max(p.y, 1e-4);
    let rho = log2(y) / u.g.x;
    let i = floor(rho);
    let zp = prof0(rho - i) * exp2(i * u.g.x) / y;
    return y * max(textureSampleLevel(tH, sm, vec2f(st.x, rho - i), 0.0).x, zp);
  }
  // the rock straight from its own (static, finer) bake, the lava from this frame's
  let y = max(p.y, 1e-4);
  let zr = textureSampleLevel(tH, sm, uvOf(log2(y), p.x / y), 0.0).x;
  return y * max(zr, textureSampleLevel(tS, sc, st, 0.0).x);
}

fn lavaW(p: vec2f) -> f32 {
  let y = max(p.y, 1e-4);
  let L2 = log2(y);
  let s = p.x / y;
  let inf = textureSampleLevel(tI, sm, uvOf(L2, s), 0.0);
  return y * lava(L2, s, inf.y, inf.z, false).z;
}

fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let d = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  let k = rough * rough * 0.5;
  let g = nl / (nl * (1.0 - k) + k) * nv / (nv * (1.0 - k) + k);
  let fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return d * g * fr / (4.0 * nv * max(nl, 1e-3)) * nl;
}

fn lavaColor(h: f32) -> vec3f {
  let a = vec3f(0.6, 0.006, 0.004);
  let b = vec3f(1.0, 0.05, 0.008);
  let c = vec3f(1.0, 0.28, 0.03);
  let d = vec3f(1.0, 0.6, 0.15);
  let t = clamp(h, 0.0, 1.6);
  var col = mix(a, b, smoothstep(0.0, 0.4, t));
  col = mix(col, c, smoothstep(0.35, 0.85, t));
  col = mix(col, d, smoothstep(0.85, 1.5, t));
  return col * t * t;
}

// the colour of the surface where a ray from ro along rd meets it at t (pixA: the angle of a pixel)
fn shade(ro: vec3f, rd: vec3f, t: f32, pixA: f32, mesh: bool) -> vec3f {
  let sunL = normalize(u.sun.xyz);
  let fogc = vec3f(0.035, 0.008, 0.004);
  let p = ro + rd * t;
  let y = p.y;
  let L2 = log2(y);
  let s = p.x / y;
  let uv = uvOf(L2, s);
  let zr = textureSampleLevel(tH, sm, uv, 0.0).x;
  let inf = textureSampleLevel(tI, sm, uv, 0.0);
  let cav = textureSampleLevel(tA, sm, uv, 0.0).x;
  // lava where the hit is clearly over the rock (the bake's blend of the two at a bank would put lava on the wall)
  let lv = lava(L2, s, inf.y, inf.z, true);
  let isLava = lv.z > zr + 0.0004 && (mesh || p.z / y > zr + 0.0015);
  // normal by differences over the surface bake
  let e = max(1.2 * SMAX * 2.0 / RW * y, 0.0003 * t);
  let zx1 = surfZ(p.xy + vec2f(e, 0.0));
  let zx2 = surfZ(p.xy - vec2f(e, 0.0));
  let zy1 = surfZ(p.xy + vec2f(0.0, e));
  let zy2 = surfZ(p.xy - vec2f(0.0, e));
  var n = normalize(vec3f(-(zx1 - zx2) / (2.0 * e), -(zy1 - zy2) / (2.0 * e), 1.0));
  if (!isLava && n.z < 0.55) {
    // a wall: its normal over a wider span (one texel across a sheer wall is a stripe down it)
    let e3 = 4.0 * e;
    n = normalize(vec3f(-(surfZ(p.xy + vec2f(e3, 0.0)) - surfZ(p.xy - vec2f(e3, 0.0))) / (2.0 * e3), -(surfZ(p.xy + vec2f(0.0, e3)) - surfZ(p.xy - vec2f(0.0, e3))) / (2.0 * e3), 1.0));
  }
  if (isLava) {
    // the lava's normal from its own function, not the bake (which can't hold a pinched crease)
    let el = max(0.35 * SMAX * 2.0 / SW * y, 0.0003 * t);
    let l0 = lv.z * y;
    let lx1 = lavaW(p.xy + vec2f(el, 0.0));
    let ly1 = lavaW(p.xy + vec2f(0.0, el));
    n = normalize(vec3f(-(lx1 - l0) / el, -(ly1 - l0) / el, 1.0));
  }
  let v = -rd;

  // the sun's shadow, marched over the height field
  var sh = 1.0;
  if (u.rk.w > 0.0) {
    var ts = 0.004 * y;
    for (var k = 0; k < 18; k++) {
      let ps = p + n * 0.001 * y + sunL * ts;
      let hh = ps.z - surfZ(ps.xy);
      sh = min(sh, clamp(10.0 * hh / ts, 0.0, 1.0));
      if (sh < 0.01 || ts > 0.8 * y) {
        break;
      }
      ts += max(hh * 0.7, 0.012 * y);
    }
    sh = mix(1.0, sh, u.rk.w);
  }
  let skyc = vec3f(0.42, 0.52, 0.72) * u.li.x;
  var col = vec3f(0.0);
  if (isLava) {
    let base = vec3f(0.1, 0.004, 0.006);
    let diff = base / PI * (max(dot(n, sunL), 0.0) * u.sun.w * sh + skyc * (0.5 + 0.5 * n.z)) * lv.occ;
    let spec = ggx(n, v, sunL, 0.22, 0.04) * u.sun.w * sh;
    let rr = reflect(-v, n);
    let fres = 0.05 + 0.95 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    let skys = skyc * vec3f(1.0, 0.85, 0.85) * smoothstep(-0.1, 0.4, rr.z) * fres * 0.5;
    col = (diff + vec3f(spec) * vec3f(1.0, 0.95, 0.9) + skys) * mix(1.0, lv.occ, 0.8) + lavaColor(lv.heat) * u.li.y;
  } else {
    // crust.py's rock shader: blue-grey satin, small facets at three scales (signed pyramids), hairline cracks on the
    // crumbly plates, a tone and roughness per facet, flecks; the facets fade where they get smaller than a pixel
    let X = vec2f(s, fract(L2 / u.g.x) * 0.693147 * u.g.x) / SIG;
    let dt = textureSampleLevel(tD, sm, uv, 0.0);
    let det = dt.x * 1.2;
    let pixc = pixA * t / y / SIG;
    // the baked small facets, flattened where a pixel covers several texels (no mips)
    let mt = textureSampleLevel(tM, sm, uv, 0.0);
    let far0 = smoothstep(5.0, 1.5, pixc / (SMAX * 2.0 / RW / SIG));
    var mi: MI;
    mi.g = mt.xy * far0;
    mi.facet = mix(0.5, mt.z, far0);
    mi.line = mt.w * far0;
    mi.fl = mix(0.5, dt.y, far0);
    var nr = normalize(n - vec3f(mi.g * u.g2.w * smoothstep(0.1, 0.45, n.z), 0.0));
    // on the walls: broken faces, the same signed facets laid on the wall (its height and the coordinate along it)
    let wallw = smoothstep(0.75, 0.35, n.z);
    if (wallw > 0.0) {
      let th = normalize(vec3f(-n.y, n.x, 0.0) + vec3f(1e-5, 0.0, 0.0));
      let tv = cross(n, th);
      let Zc = p.z / y / SIG;
      let ax = n.x * n.x / (n.x * n.x + n.y * n.y + 1e-6);
      var gw = vec2f(0.0);
      let kw = array<f32, 2>(55.0, 150.0);
      let aw = array<f32, 2>(0.3, 0.22);
      for (var k = 0; k < 2; k++) {
        let q = fq(kw[k]);
        // walls facing across the flow use the coordinate along it (it wraps every level), the others the one across
        let vx = vorP(vec2f(Zc, X.y) * q.x, i32(q.y), 700u + u32(k), 0.9, 0.0, 1);
        let vy = vorP(vec2f(X.x, Zc) * q.x, 1 << 20, 710u + u32(k), 0.9, 0.0, 1);
        let sx = select(1.0, -0.7, h2(vx.a, 41u) < 0.3);
        let sy = select(1.0, -0.7, h2(vy.a, 41u) < 0.3);
        // (as slopes along the wall's horizontal and its vertical)
        gw += aw[k] * (ax * sx * vec2f(-vx.en.y, -vx.en.x) + (1.0 - ax) * sy * vec2f(-vy.en.x, -vy.en.y));
      }
      nr = normalize(nr - wallw * (gw.x * th + gw.y * tv));
    }
    let a0 = 0.08 * u.rk.x;
    let c = mix(a0 * vec3f(0.5, 0.53, 0.6), a0 * vec3f(1.75, 1.78, 1.85), inf.x);
    let shade = (cav * 0.85 + 0.15) * (1.0 - 0.45 * mi.line) * (mi.facet * 0.3 + 0.85) * (mi.fl * 0.7 + 0.65);
    let alb = c * shade;
    let rough = clamp(mi.facet * 0.22 + det * 0.14 + u.rk.y - 0.26 + mi.fl * 0.12, 0.08, 1.0);
    let nl = max(dot(nr, sunL), 0.0);
    let diff = alb / PI * (nl * u.sun.w * sh + skyc * (0.55 + 0.45 * nr.z) * 2.0 * cav);
    let spec = ggx(nr, v, sunL, rough, 0.04) * u.sun.w * sh;
    let rr = reflect(-v, nr);
    let fres = 0.04 + 0.96 * pow(1.0 - max(dot(nr, v), 0.0), 5.0);
    let skys = skyc * smoothstep(-0.2, 0.4, rr.z) * fres * (1.0 - 0.6 * rough) * cav;
    // light from the lava: red-hot just over it, the fine seams, the glow of the river on the banks that face it
    let over = (zr - lv.z) / (SIG * u.g2.w);
    let hot = pow(clamp(1.0 - over / 0.008, 0.0, 1.0), 2.0);
    let cw = chan(fract(L2 / u.g.x));
    let prox = exp(-max(abs(s - cw.x) - cw.y, 0.0) / 0.06) * exp(-max(over, 0.0) / 0.04);
    let face = clamp(dot(nr, normalize(vec3f(-sign(s - cw.x) * 0.8, 0.0, 0.5))), 0.0, 1.0);
    let glowc = vec3f(1.0, 0.09, 0.01);
    col = diff + vec3f(spec) + skys + glowc * u.li.z * ((hot * hot * 1.5 + inf.w * 0.5) + prox * face * alb * 3.0);
  }
  // haze, its density falling as 1/y, so it is self-similar too
  let dy = rd.y;
  var tau = t / ro.y;
  if (abs(dy * t) > 1e-4 * ro.y) {
    tau = t / (y - ro.y) * log(y / ro.y);
  }
  let T = exp(-u.li.w * tau);
  col = col * T + fogc * (1.0 - T);
  if (u.rs.z > 0.5) {
    col = vec3f(cav);
  }
  return col;
}

@fragment
fn fsMain(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ndc = vec2f(fp.x / u.rs.x * 2.0 - 1.0, 1.0 - fp.y / u.rs.y * 2.0);
  let far = u.ivp * vec4f(ndc, 1.0, 1.0);
  let ro = u.eye.xyz;
  let rd = normalize(far.xyz / far.w - ro);
  // march the height field; steps are a share of the height over it, at least a sliver of the distance
  var t = 0.02 * ro.y;
  var tp = t;
  var hit = false;
  var hp = 1.0;
  for (var k = 0; k < 220; k++) {
    let p = ro + rd * t;
    if (p.y < 0.004 * ro.y || t > 40.0 * ro.y) {
      break;
    }
    let h = p.z - surfZ(p.xy);
    if (h < 0.0) {
      // between the last two steps: halve down onto it
      var a = tp;
      var b = t;
      for (var r = 0; r < 7; r++) {
        let c = 0.5 * (a + b);
        let pc = ro + rd * c;
        if (pc.z - surfZ(pc.xy) < 0.0) {
          b = c;
        } else {
          a = c;
        }
      }
      t = 0.5 * (a + b);
      hit = true;
      break;
    }
    tp = t;
    t += max(h * 0.55, 0.0012 * t);
  }
  let sunL = normalize(u.sun.xyz);
  let fogc = vec3f(0.035, 0.008, 0.004);
  if (!hit) {
    return vec4f(fogc * 0.5, 1.0);
  }
  // on the lava, settle the hit onto the lava's own function (the bake's bilinear surface puts the creases a texel off,
  // and their thin hot lines come out sawtoothed)
  {
    let p0 = ro + rd * t;
    let y0 = max(p0.y, 1e-4);
    let uv0 = uvOf(log2(y0), p0.x / y0);
    let zr0 = textureSampleLevel(tH, sm, uv0, 0.0).x * y0;
    let l0 = lavaW(p0.xy);
    if (l0 > zr0 + 0.001 * y0) {
      let dl = 0.005 * y0 / max(abs(rd.z), 0.25);
      let g0 = p0.z - l0;
      let t1 = select(t - dl, t + dl, g0 > 0.0);
      let p1 = ro + rd * t1;
      let g1 = p1.z - lavaW(p1.xy);
      if (g0 * g1 < 0.0) {
        var a = t;
        var ga = g0;
        var b = t1;
        var gb = g1;
        for (var r = 0; r < 3; r++) {
          let c = a - ga * (b - a) / (gb - ga);
          let pc = ro + rd * c;
          let gc = pc.z - lavaW(pc.xy);
          if (gc * ga < 0.0) {
            b = c;
            gb = gc;
          } else {
            a = c;
            ga = gc;
          }
        }
        t = a - ga * (b - a) / (gb - ga);
      }
    }
  }
  let ndc2 = vec2f((fp.x + 1.0) / u.rs.x * 2.0 - 1.0, ndc.y);
  let far2 = u.ivp * vec4f(ndc2, 1.0, 1.0);
  let pixA = length(normalize(far2.xyz / far2.w - ro) - rd);
  return vec4f(shade(ro, rd, t, pixA, false), 1.0);
}


// ---------------- the mesh ----------------
// a grid over the unrolled levels (across x levels), lifted to the surface: even in the share of the view it takes, near
// and far (each level is twice the size of the one before and has as many rows)
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) w: vec3f,
}
@vertex
fn vsMesh(@builtin(vertex_index) vi: u32) -> VOut {
  let gw = u32(u.ms.x);
  let q = vi / 6u;
  let c = vi % 6u;
  let cx = q % (gw - 1u);
  let cy = q / (gw - 1u);
  let ox = array<u32, 6>(0u, 1u, 0u, 1u, 1u, 0u)[c];
  let oy = array<u32, 6>(0u, 0u, 1u, 0u, 1u, 1u)[c];
  let s = (f32(cx + ox) / f32(gw - 1u) * 2.0 - 1.0) * SMAX;
  // rows from the near end to the far one, so the depth test throws away what is hidden before it is shaded
  let rho = u.rs.w + (u.ms.y - 1.0 - f32(cy + oy)) / u.ms.z;
  let y = exp2(rho * u.g.x);
  let p = vec2f(s * y, y);
  let z = surfZ(p);
  var o: VOut;
  o.w = vec3f(p, z);
  o.pos = u.vp * vec4f(o.w, 1.0);
  return o;
}
@fragment
fn fsMesh(v: VOut) -> @location(0) vec4f {
  let ro = u.eye.xyz;
  let d = v.w - ro;
  let t = length(d);
  let rd = d / t;
  // the angle of a pixel: the frustum's height over the picture's
  let a = u.ivp * vec4f(0.0, 1.0, 1.0, 1.0);
  let b = u.ivp * vec4f(0.0, -1.0, 1.0, 1.0);
  let pixA = length(normalize(a.xyz / a.w - ro) - normalize(b.xyz / b.w - ro)) / u.rs.y;
  return vec4f(shade(ro, rd, t, pixA, true), 1.0);
}

// ---------------- a dump of this frame's surface for blender/descent.py ----------------
const DW = 2048.0;
const DRL = 512.0;
struct DumpOut {
  @location(0) a: vec4f, // rock z / y, lava z / y, lava heat, lava occlusion
  @location(1) b: vec4f, // rock tone, cavity, how crumbly, seams
}
@fragment
fn fsDump(@builtin(position) fp: vec4f) -> DumpOut {
  let s = ((fp.x - 0.5) / (DW - 1.0) * 2.0 - 1.0) * SMAX;
  let rho = u.rs.w + (fp.y - 0.5) / DRL;
  let L2 = rho * u.g.x;
  let uv = uvOf(L2, s);
  let zr = textureSampleLevel(tH, sm, uv, 0.0).x;
  let inf = textureSampleLevel(tI, sm, uv, 0.0);
  soft = true;
  let lv = lava(L2, s, inf.y, inf.z, true);
  var o: DumpOut;
  o.a = vec4f(zr, lv.z, lv.heat, lv.occ);
  o.b = vec4f(inf.x, textureSampleLevel(tA, sm, uv, 0.0).x, textureSampleLevel(tD, sm, uv, 0.0).x, inf.w);
  return o;
}
// the folds' phases for blender/descent.py: c = phase of octaves 0, 1, 2 (unwrapped) + wavelength of octave 0 (z / y units),
// d = amplitude / wavelength of each octave + how stretched the flow is
struct Dump2 {
  @location(0) c: vec4f,
  @location(1) d: vec4f,
}
@fragment
fn fsDump2(@builtin(position) fp: vec4f) -> Dump2 {
  let s = ((fp.x - 0.5) / (DW - 1.0) * 2.0 - 1.0) * SMAX;
  let rho = u.rs.w + (fp.y - 0.5) / DRL;
  let L2 = rho * u.g.x;
  let inf = textureSampleLevel(tI, sm, uvOf(L2, s), 0.0);
  soft = true;
  let lv = lava(L2, s, inf.y, inf.z, false);
  var o: Dump2;
  o.c = vec4f(dUe, dLam);
  o.d = vec4f(dR, dStr);
  return o;
}
