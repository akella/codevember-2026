// A black rock that holds a star (star.html). One fullscreen ray march: the boulder is a baked SDF (lumps, chipped facets,
// vesicles, a hollow round the star), cut into NF fragments by the cells of a 3D voronoi (each fragment = rock ∩ its cell,
// seen through its own rigid motion), glowing strands between the faces that were joined, and the star in the hollow.
// The star lights the faces through an octahedral depth map made from its centre every frame (soft shadows by PCSS, and the
// light shafts in the gaps are read from the same map). Every frame the whole scene's distance also goes into a coarse world
// grid, so the march only evaluates the fragments near surfaces. Constants NF, NG, NS come from index.ts. dbg 1 shows the
// steps of the march, dbg 3 counts them (probe()).

struct U {
  eye: vec4f, // position, frame
  right: vec4f, // right * tan(half fov) * aspect
  up: vec4f, // up * tan(half fov)
  fore: vec4f,
  size: vec4f, // width, height, -, phase of the loop
  anim: vec4f, // separation, seam heat, squeeze, face heat
  core: vec4f, // centre of the star, its radius
  coreL: vec4f, // light of the star (rgb, radiance), how bright it looks
  lava: vec4f, // gain, kelvin at 0, kelvin at 1, scatter
  rock: vec4f, // albedo, roughness, bump, key
  misc: vec4f, // seam width, fine crack width, depth of the heat, bound radius
  keyd: vec4f, // direction to the key light, rim
  spin: vec4f, // turns of the star's surface: cos/sin of 2πs, cos/sin of -4πs
  extra: vec4f, // most steps of the march, width of a pixel at distance 1, most steps toward the star, seam halo
  extra2: vec4f, // samples of the light shafts
}
struct Frag {
  r0: vec4f, // world -> rest frame of the fragment, rows with translation
  r1: vec4f,
  r2: vec4f,
  c: vec4f, // bounding sphere in the world
}
struct Group {
  s: vec4f, // bounding sphere of the strands of a pair
  range: vec4u, // first strand, count
}
struct Strand {
  a: vec4f, // end on one fragment
  m: vec4f, // sagging middle
  b: vec4f, // end on the other
  r: vec4f, // radius at the ends, radius at the middle, temperature, -
}
struct Scene {
  frags: array<Frag, NF>,
  planes: array<vec4f, NF * NF>, // bisector of fragments i and j, as seen from i (positive on j's side)
  groups: array<Group, NG>,
  strands: array<Strand, NS>,
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<uniform> sc: Scene;
@group(0) @binding(2) var rockTex: texture_3d<f32>;
@group(0) @binding(3) var shadowTex: texture_2d<f32>;
@group(0) @binding(4) var lutTex: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;
@group(0) @binding(6) var coarseTex: texture_3d<f32>;
@group(0) @binding(7) var<storage, read_write> counters: array<atomic<u32>, 8>;
@group(1) @binding(0) var rockOut: texture_storage_3d<rgba16float, write>;
@group(1) @binding(2) var coarseOut: texture_storage_3d<rg32float, write>;
@group(1) @binding(3) var worldOut: texture_storage_3d<rg32float, write>;
@group(0) @binding(8) var worldTex: texture_3d<f32>;
@group(1) @binding(1) var shadowOut: texture_storage_2d<r32float, write>;

const PI = 3.14159265;
const BMIN = vec3f(-1.05, -1.05, -1.3);
const BSIZE = vec3f(2.1, 2.1, 2.6);
const BDIM = vec3u(168u, 168u, 208u);
const CDIM = vec3u(64u, 64u, 80u); // a coarse copy of the distance, for the steps far from any surface
const SC = vec3f(0.8, 0.72, 1.0); // the boulder before its lumps
const RCAV = 0.36; // the hollow
const AMP = 0.045; // how far the fracture faces wander off their planes
const RMAX = 1.25; // nothing of the rock is further from its centre
const KS = 0.035; // strands melt into the faces this softly
const SHN = 384u; // octahedral depth map from the star
// every frame the whole scene's distance goes into a grid round the star, so the steps far from any surface cost one read
const WDIM = 112u;
const WHALF = 2.3;
const WVOX = 2.0 * WHALF / f32(WDIM);

// ------------------------------------------------------------------------------------------------ noise
fn h3(p: vec3i) -> u32 {
  var h = (u32(p.x) * 0x8da6b343u) ^ (u32(p.y) * 0xd8163841u) ^ (u32(p.z) * 0xcb1ab31fu);
  h ^= h >> 16u;
  h *= 0x7feb352du;
  h ^= h >> 15u;
  h *= 0x846ca68bu;
  h ^= h >> 16u;
  return h;
}
fn hf(p: vec3i) -> f32 {
  return f32(h3(p) >> 8u) / 16777216.0;
}
fn h33(p: vec3i) -> vec3f {
  let a = h3(p);
  let b = a * 747796405u + 2891336453u;
  let c = (b ^ (b >> 13u)) * 0x9e3779b9u;
  return vec3f(f32(a >> 8u), f32((b ^ (b >> 15u)) >> 8u), f32((c ^ (c >> 16u)) >> 8u)) / 16777216.0;
}
fn vnoise3(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let x0 = mix(mix(hf(i), hf(i + vec3i(1, 0, 0)), w.x), mix(hf(i + vec3i(0, 1, 0)), hf(i + vec3i(1, 1, 0)), w.x), w.y);
  let x1 = mix(mix(hf(i + vec3i(0, 0, 1)), hf(i + vec3i(1, 0, 1)), w.x), mix(hf(i + vec3i(0, 1, 1)), hf(i + vec3i(1, 1, 1)), w.x), w.y);
  return mix(x0, x1, w.z);
}
fn fbm3(p0: vec3f, oct: i32) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  var n = 0.0;
  for (var i = 0; i < oct; i++) {
    s += a * vnoise3(p);
    n += a;
    p = p * 2.03 + vec3f(17.1, 9.3, 4.7);
    a *= 0.5;
  }
  return s / n;
}
fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}
fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// ------------------------------------------------------------------------------------------------ the bake
// spherical bubbles in a jittered grid, some cells empty
fn vesicles(p: vec3f, s: f32, keep: f32, rlo: f32, rhi: f32) -> f32 {
  let x = p * s;
  let n = vec3i(floor(x));
  let f = fract(x);
  var d = 9.0;
  for (var k = 0; k < 27; k++) {
    let g = vec3i(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
    let h = h33(n + g);
    if (hf(n + g + vec3i(91, 7, 33)) > keep) { continue; }
    let r = vec3f(g) + 0.2 + 0.6 * h - f;
    // stretched a little, as gas bubbles in a flow are
    let rr = r * vec3f(1.0, 1.0, 0.8);
    d = min(d, length(rr) - mix(rlo, rhi, hf(n + g + vec3i(5, 55, 1))));
  }
  return d / s;
}
// distance to the nearest border of a 3D voronoi (two passes, Quilez)
fn vorEdge3(x: vec3f) -> f32 {
  let n = vec3i(floor(x));
  let f = fract(x);
  var md = 9.0;
  var mr = vec3f(0.0);
  var mg = vec3i(0);
  for (var k = 0; k < 27; k++) {
    let g = vec3i(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
    let r = vec3f(g) + h33(n + g) - f;
    let d = dot(r, r);
    if (d < md) {
      md = d;
      mr = r;
      mg = g;
    }
  }
  var ed = 9.0;
  for (var k = 0; k < 27; k++) {
    let g = mg + vec3i(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
    let r = vec3f(g) + h33(n + g) - f;
    let dm = r - mr;
    if (dot(dm, dm) > 1e-5) {
      ed = min(ed, dot(0.5 * (mr + r), normalize(dm)));
    }
  }
  return ed;
}
// the boulder in its rest frame: (distance, distance to the hollow, fracture-face wander -1..1, distance to a fine crack)
fn rockBake(p: vec3f) -> vec4f {
  let pe = p / SC;
  var d = (length(pe) - 1.0) * 0.74;
  d += 0.15 * (fbm3(p * 1.1 + vec3f(3.1, 0.4, 7.0), 3) - 0.5) * 2.0;
  d += 0.03 * (fbm3(p * 4.5 + vec3f(1.0, 2.0, 3.0), 3) - 0.5) * 2.0;
  // chipped facets: planes cutting into the lumps
  for (var k = 0; k < 14; k++) {
    let hh = h33(vec3i(k, 3, 17));
    let z = hh.x * 2.0 - 1.0;
    let a = hh.y * 2.0 * PI;
    let nrm = vec3f(sqrt(1.0 - z * z) * cos(a), sqrt(1.0 - z * z) * sin(a), z);
    let sup = length(SC * nrm);
    d = smax(d, dot(p, nrm) - sup * mix(0.74, 0.9, hh.z), 0.025);
  }
  // gas bubbles: big ones, small ones
  d = smax(d, -vesicles(p, 5.5, 0.45, 0.12, 0.32), 0.02);
  d = smax(d, -vesicles(p + 3.3, 13.0, 0.55, 0.12, 0.34), 0.008);
  // the hollow
  let cav = length(p) - (RCAV + 0.07 * (vnoise3(p * 3.5 + 2.0) - 0.5) * 2.0);
  d = smax(d, -cav, 0.05);
  let g = (fbm3(p * 2.6 + 11.0, 3) - 0.5) * 2.6 + 0.25 * (vnoise3(p * 12.0) - 0.5);
  let w = p + 0.12 * vec3f(vnoise3(p * 3.0), vnoise3(p * 3.0 + 5.0), vnoise3(p * 3.0 + 9.0));
  let crack = vorEdge3(w * 3.4) / 3.4;
  return vec4f(d, cav, g, crack);
}
@compute @workgroup_size(4, 4, 4)
fn bakeRock(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= BDIM)) { return; }
  let p = BMIN + (vec3f(id) + 0.5) / vec3f(BDIM) * BSIZE;
  textureStore(rockOut, id, rockBake(p));
}
@compute @workgroup_size(4, 4, 4)
fn bakeCoarse(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= CDIM)) { return; }
  let p = BMIN + (vec3f(id) + 0.5) / vec3f(CDIM) * BSIZE;
  let r = rockBake(p);
  textureStore(coarseOut, id, vec4f(r.x, r.z, 0.0, 0.0));
}

// ------------------------------------------------------------------------------------------------ the scene
var<private> nFine: i32;
var<private> nCoarse: i32;
var<private> nEval: i32;
fn rockAt(q: vec3f) -> vec4f {
  nFine++;
  let uvw = (q - BMIN) / BSIZE;
  if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) {
    let b = abs(q - (BMIN + 0.5 * BSIZE)) - 0.5 * BSIZE;
    return vec4f(length(max(b, vec3f(0.0))) + 0.1, 1.0, 0.0, 1.0);
  }
  return textureSampleLevel(rockTex, samp, uvw, 0.0);
}
fn toRest(i: u32, p: vec3f) -> vec3f {
  let f = sc.frags[i];
  return vec3f(dot(f.r0.xyz, p) + f.r0.w, dot(f.r1.xyz, p) + f.r1.w, dot(f.r2.xyz, p) + f.r2.w);
}
// the cell of fragment i around rest point q: largest of the bisectors with lower and higher numbered fragments
fn cellOf(i: u32, q: vec3f) -> vec2f {
  var cm = -1e5;
  var cp = -1e5;
  for (var j = 0u; j < i; j++) {
    let pl = sc.planes[i * NF + j];
    cm = max(cm, dot(pl.xyz, q) + pl.w);
  }
  for (var j = i + 1u; j < NF; j++) {
    let pl = sc.planes[i * NF + j];
    cp = max(cp, dot(pl.xyz, q) + pl.w);
  }
  return vec2f(cm, cp);
}
// fragments: distance, which, 1 if on a fracture face
fn mapF(p: vec3f) -> vec3f {
  var best = 1e5;
  var id = 0.0;
  var kind = 0.0;
  for (var i = 0u; i < NF; i++) {
    let bs = sc.frags[i].c;
    if (length(p - bs.xyz) - bs.w >= best) { continue; }
    nEval++;
    let q = toRest(i, p);
    let c = cellOf(i, q);
    let cb = max(c.x, c.y) - AMP * 1.5;
    if (max(cb, length(q) - RMAX) >= best) { continue; }
    let uvw = (q - BMIN) / BSIZE;
    if (all(uvw > vec3f(0.0)) && all(uvw < vec3f(1.0))) {
      // far from the surface the coarse copy will do (less what it can be off by)
      let cr = textureSampleLevel(coarseTex, samp, uvw, 0.0).rg;
      nCoarse++;
      let dc = max(cr.x - 0.035, max(c.x - cr.y * AMP, c.y + cr.y * AMP) - 0.012);
      if (dc > 0.04) {
        best = min(best, dc);
        continue;
      }
    }
    let t = rockAt(q);
    // the faces wander by the same field on both sides, with opposite signs, so they fit back together
    let cn = max(c.x - t.z * AMP, c.y + t.z * AMP);
    let d = max(t.x, cn);
    if (d < best) {
      best = d;
      id = f32(i);
      kind = select(0.0, 1.0, cn > t.x);
    }
  }
  return vec3f(best, id, kind);
}
fn seg(p: vec3f, a: vec3f, b: vec3f) -> vec2f {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return vec2f(length(pa - ba * h), h);
}
fn strandD(p: vec3f, s: Strand) -> f32 {
  let s1 = seg(p, s.a.xyz, s.m.xyz);
  let s2 = seg(p, s.m.xyz, s.b.xyz);
  let t1 = 1.0 - s1.y; // 1 at the ends, 0 in the middle
  let t2 = s2.y;
  let d1 = s1.x - mix(s.r.y, s.r.x, t1 * t1 * t1);
  let d2 = s2.x - mix(s.r.y, s.r.x, t2 * t2 * t2);
  return min(d1, d2);
}
// strands: distance, temperature
fn mapS(p: vec3f, best: f32) -> vec2f {
  var ds = 1e5;
  var temp = 0.0;
  for (var g = 0u; g < NG; g++) {
    let G = sc.groups[g];
    if (G.range.y == 0u || length(p - G.s.xyz) - G.s.w > min(best, ds) + KS) { continue; }
    for (var k = G.range.x; k < G.range.x + G.range.y; k++) {
      let s = sc.strands[k];
      if (s.r.x <= 0.0) { continue; }
      let d = strandD(p, s);
      if (d < ds) {
        ds = d;
        temp = s.r.z;
      }
    }
  }
  return vec2f(ds, temp);
}
struct Res {
  d: f32,
  id: f32,
  kind: f32, // 0 rock, 1 fracture face, 2 strand, 3 star
  mixS: f32, // how much of a strand
  temp: f32,
}
fn mapAll(p: vec3f) -> Res {
  let f = mapF(p);
  let s = mapS(p, f.x);
  let ds = s.x;
  let d = smin(f.x, ds, KS);
  let w = clamp(0.5 + 0.5 * (f.x - ds) / KS, 0.0, 1.0);
  let dc = length(p - u.core.xyz) - u.core.w;
  if (dc < d) { return Res(dc, 0.0, 3.0, 0.0, 0.0); }
  return Res(d, f.y, select(f.z, 2.0, w > 0.5), w, s.y);
}
// one fragment (and the strands, where they are), for the normal at a hit
fn mapOne(i: u32, p: vec3f, strands: bool) -> f32 {
  let q = toRest(i, p);
  let c = cellOf(i, q);
  let t = rockAt(q);
  var d = max(t.x, max(c.x - t.z * AMP, c.y + t.z * AMP));
  if (strands) { d = smin(d, mapS(p, d + 0.1).x, KS); }
  return d;
}

// ------------------------------------------------------------------------------------------------ light of the star
fn octEnc(n0: vec3f) -> vec2f {
  let n = n0 / (abs(n0.x) + abs(n0.y) + abs(n0.z));
  var o = n.xy;
  if (n.z < 0.0) {
    o = (1.0 - abs(n.yx)) * select(vec2f(-1.0), vec2f(1.0), n.xy >= vec2f(0.0));
  }
  return o * 0.5 + 0.5;
}
fn octDec(uv: vec2f) -> vec3f {
  let f = uv * 2.0 - 1.0;
  var n = vec3f(f, 1.0 - abs(f.x) - abs(f.y));
  let t = clamp(-n.z, 0.0, 1.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
// how far light from the star's centre gets in each direction before it hits a fragment
@compute @workgroup_size(4, 4, 4)
fn bakeWorld(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= vec3u(WDIM))) { return; }
  let p = u.core.xyz - WHALF + (vec3f(id) + 0.5) * WVOX;
  let a = mapAll(p);
  let f = mapF(p).x;
  textureStore(worldOut, id, vec4f(a.d, f, 0.0, 0.0));
}
// the grid's distance less what trilinear reading can be off by (large outside the grid)
fn gridD(p: vec3f) -> vec2f {
  let uvw = (p - u.core.xyz + WHALF) / (2.0 * WHALF);
  if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) { return vec2f(1e5); }
  return textureSampleLevel(worldTex, samp, uvw, 0.0).rg - WVOX;
}
@compute @workgroup_size(8, 8)
fn bakeShadow(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(SHN))) { return; }
  let dir = octDec((vec2f(id.xy) + 0.5) / f32(SHN));
  let c = u.core.xyz;
  var t = u.core.w;
  var hit = 9.0;
  for (var k = 0; k < i32(u.extra.z); k++) {
    let x = c + dir * t;
    let g = gridD(x).y;
    var d = g;
    if (g < 0.03) { d = mapF(x).x; }
    if (d < 0.0015) {
      hit = t;
      break;
    }
    t += d * 0.9;
    if (t > u.misc.w * 1.2) { break; }
  }
  textureStore(shadowOut, id.xy, vec4f(hit, 0.0, 0.0, 0.0));
}
fn depthTo(dir: vec3f) -> f32 {
  return textureSampleLevel(shadowTex, samp, octEnc(dir), 0.0).r;
}
// soft shadow of a sphere light: search for blockers, then filter over the penumbra they make
fn starVis(p: vec3f, rnd: f32) -> f32 {
  let L = p - u.core.xyz;
  let dr = length(L);
  let dir = L / dr;
  let t1 = normalize(cross(dir, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(dir.z) > 0.9)));
  let t2 = cross(dir, t1);
  let bias = 0.012 + 0.02 * dr;
  let search = clamp(u.core.w / dr * 0.8, 0.02, 0.6);
  var db = 0.0;
  var nb = 0.0;
  for (var k = 0; k < 4; k++) {
    let a = (f32(k) + rnd) * 2.399963;
    let r = search * sqrt((f32(k) + 0.5) / 4.0);
    let dd = depthTo(normalize(dir + r * (cos(a) * t1 + sin(a) * t2)));
    if (dd < dr - bias) {
      db += dd;
      nb += 1.0;
    }
  }
  if (nb == 0.0) { return 1.0; }
  db /= nb;
  let pen = clamp(u.core.w * (1.0 / max(db, 0.05) - 1.0 / dr), 0.004, 0.7);
  var v = 0.0;
  for (var k = 0; k < 9; k++) {
    let a = (f32(k) + rnd) * 2.399963 + 1.3;
    let r = pen * sqrt((f32(k) + 0.5) / 9.0);
    let dd = depthTo(normalize(dir + r * (cos(a) * t1 + sin(a) * t2)));
    v += smoothstep(-bias, bias, dd - dr);
  }
  return v / 9.0;
}
// light from a sphere seen above or across the horizon of a surface (Frostbite's approximation): irradiance / radiance
fn sphereIrr(n: vec3f, p: vec3f) -> f32 {
  let L = u.core.xyz - p;
  let d = length(L);
  let s = min(u.core.w / d, 0.999);
  let x = dot(n, L / d);
  if (x >= s) { return PI * s * s * x; }
  if (x <= -s) { return 0.0; }
  return PI * s * s * (x + s) * (x + s) / (4.0 * s);
}

// ------------------------------------------------------------------------------------------------ shading
fn bb(T: f32) -> vec3f {
  let k = mix(u.lava.y, u.lava.z, clamp(T, 0.0, 1.6));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(lutTex, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x * smoothstep(0.0, 0.2, T);
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(v + l);
  let a = rough * rough;
  let a2 = a * a;
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = (rough + 1.0) * (rough + 1.0) / 8.0;
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  return a2 / (PI * dd * dd) / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k) * F * 0.25;
}
fn ign(fp: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(fp + f32(u32(u.eye.w) % 64u) * 5.588238, vec2f(0.06711056, 0.00583715))));
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn rotz(v: vec3f, c: f32, s: f32) -> vec3f {
  return vec3f(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}
fn rotx(v: vec3f, c: f32, s: f32) -> vec3f {
  return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
// the star's surface: granules that turn with the loop (one turn one way, two the other, so it comes back exactly)
fn starSurf(n: vec3f) -> f32 {
  let a = rotz(n, u.spin.x, u.spin.y);
  let b = rotx(n, u.spin.z, u.spin.w);
  let w = vec3f(vnoise3(b * 3.0), vnoise3(b * 3.0 + 7.0), vnoise3(b * 3.0 + 13.0)) - 0.5;
  return fbm3(a * 7.0 + w * 1.6, 3);
}

@fragment
fn fsMain(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = (fp.xy / u.size.xy) * 2.0 - 1.0;
  let ro = u.eye.xyz;
  let rd = normalize(u.fore.xyz + uv.x * u.right.xyz - uv.y * u.up.xyz);
  let rnd = ign(fp.xy);
  let c = u.core.xyz;
  // the void: near-black, a breath warmer round the rock
  var col = vec3f(0.0025, 0.0022, 0.0022);
  // only march inside the sphere that holds everything
  let oc = ro - c;
  let bq = dot(oc, rd);
  let R = u.misc.w;
  let disc = bq * bq - dot(oc, oc) + R * R;
  if (disc <= 0.0) { return vec4f(col, 1.0); }
  let sq = sqrt(disc);
  let tA = max(-bq - sq, 0.0);
  let tB = -bq + sq;
  var t = tA;
  var hit = false;
  var res = Res(1.0, 0.0, 0.0, 0.0, 0.0);
  var steps = 0;
  // over-relaxed sphere tracing (Keinert et al. 2014): long steps, and one step back when the spheres stop overlapping
  var omega = 1.5;
  var prevR = 0.0;
  var stepL = 0.0;
  var bestR = 1e5;
  var bestT = t;
  for (var k = 0; k < i32(u.extra.x); k++) {
    let p = ro + rd * t;
    let g = gridD(p).x;
    if (g > 0.03) {
      res.d = g / 0.85;
    } else {
      res = mapAll(p);
    }
    steps++;
    let r = res.d * 0.85;
    let foot = t * u.extra.y; // a pixel's width here
    let fail = omega > 1.0 && r + prevR < stepL;
    if (fail) {
      t -= stepL;
      omega = 1.0;
      stepL = 0.0;
      prevR = 0.0;
      continue;
    }
    if (r < 0.6 * foot) {
      hit = true;
      break;
    }
    if (r / foot < bestR) {
      bestR = r / foot;
      bestT = t;
    }
    stepL = max(r * omega, 0.5 * foot); // never creep along an edge
    prevR = r;
    t += stepL;
    if (t > tB) { break; }
  }
  // out of steps while grazing an edge: call it a hit where the ray came within a few pixels
  if (!hit && t <= tB && bestR < 4.0) {
    hit = true;
    t = bestT;
    res = mapAll(ro + rd * t);
  }
  let tEnd = select(tB, t, hit);
  if (u.size.z > 2.5) {
    atomicAdd(&counters[0], 1u);
    atomicAdd(&counters[1], u32(steps));
    atomicAdd(&counters[2], u32(nEval));
    atomicAdd(&counters[3], u32(nCoarse));
    atomicAdd(&counters[4], u32(nFine));
    atomicMax(&counters[5], u32(steps));
    if (steps > 40) { atomicAdd(&counters[6], 1u); atomicAdd(&counters[7], u32(nEval)); }
  }
  if (u.size.z > 0.0) { return vec4f(vec3f(f32(steps) / 400.0), 1.0) + select(vec4f(0.0), vec4f(5.0, 0.0, 0.0, 0.0), steps >= 40) + select(vec4f(0.0), vec4f(0.0, 0.0, 5.0, 0.0), steps >= 80); }

  if (hit) {
    let p = ro + rd * t;
    let v = -rd;
    if (res.kind == 3.0) {
      // the star: granules, darker at the limb
      let n = normalize(p - c);
      let mu = max(dot(n, v), 0.0);
      let g = starSurf(n);
      let gg = smoothstep(0.4, 0.64, g);
      let limb = pow(mu, 0.7);
      let hot = mix(vec3f(1.0, 0.28, 0.04), mix(vec3f(1.0, 0.5, 0.12), vec3f(1.0, 0.9, 0.7), gg), smoothstep(0.0, 0.8, limb));
      col = hot * u.coreL.w * (0.2 + 1.4 * limb) * (0.3 + 1.5 * gg * gg);
    } else {
      let e = 0.0015;
      let kk = vec2f(1.0, -1.0);
      let id = u32(res.id);
      let ws = res.mixS > 0.001;
      var n = normalize(kk.xyy * mapOne(id, p + kk.xyy * e, ws) + kk.yyx * mapOne(id, p + kk.yyx * e, ws) + kk.yxy * mapOne(id, p + kk.yxy * e, ws) + kk.xxx * mapOne(id, p + kk.xxx * e, ws));
      let q = toRest(id, p);
      let tr = rockAt(q);
      let cl = cellOf(id, q);
      let cn = max(cl.x - tr.z * AMP, cl.y + tr.z * AMP); // ≤ 0 inside the cell, 0 on its faces
      let r = length(q);
      // fine bumps and pores on the rock
      let bf = 38.0;
      let b0 = fbm3(q * bf, 2);
      let bx = fbm3((q + vec3f(0.004, 0.0, 0.0)) * bf, 2) - b0;
      let by = fbm3((q + vec3f(0.0, 0.004, 0.0)) * bf, 2) - b0;
      let bz = fbm3((q + vec3f(0.0, 0.0, 0.004)) * bf, 2) - b0;
      n = normalize(n - u.rock.z * select(1.0, 0.35, res.kind == 1.0) * vec3f(bx, by, bz) / 0.004 * 0.02 * (1.0 - res.mixS));
      let pore = smoothstep(0.62, 0.75, vnoise3(q * 70.0));
      // the star's light on it
      let vis = starVis(p + n * 0.01, rnd);
      let irr = sphereIrr(n, p) * vis;
      let l = normalize(c - p);
      let face = res.kind == 1.0;
      let cav = res.kind == 0.0 && tr.y < 0.06;
      let alb = u.rock.x * select(1.0, 1.6, face) * (1.0 - 0.7 * pore);
      let rough = select(u.rock.y, 0.7, face);
      var lit = (alb / PI + ggx(n, v, l, rough) * (1.0 - pore)) * irr * u.coreL.rgb;
      // a dim cold key and rim, so the closed rock still has a shape
      let K = normalize(u.keyd.xyz);
      let F = min(0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0), 0.3);
      let keyC = vec3f(0.55, 0.62, 0.8) * u.rock.w;
      lit += (alb / PI * max(dot(n, K), 0.0) + ggx(n, v, K, u.rock.y) * 0.6) * keyC;
      lit += F * vec3f(0.5, 0.55, 0.7) * u.keyd.w * 0.02 * max(n.z * 0.5 + 0.5, 0.0);
      // heat: hottest at the hollow, cooling outward; the seams on the outside while it is cracking or closing
      let mott = 0.75 + 0.5 * fbm3(q * 9.0 + 4.0, 2);
      var T = 0.0;
      let heatIn = clamp(1.0 - (r - RCAV) / u.misc.z, 0.0, 1.0);
      if (face || cav) {
        T = u.anim.w * (0.25 + 0.9 * pow(heatIn, 1.4)) * mott;
        if (cav) { T = u.anim.w * 1.15 * mott; }
      } else {
        let sw = u.misc.x * (1.0 + 2.5 * u.anim.z);
        let seam = exp(-max(-cn, 0.0) / sw);
        let fine = exp(-tr.w / u.misc.y) * smoothstep(0.4, 0.62, fbm3(q * 2.0 + 30.0, 2));
        // while it is open the outside goes dark but for its edges
        T = u.anim.y * (1.05 * seam + 0.7 * fine * (1.0 - 0.7 * u.anim.x)) * (0.8 + 0.4 * mott);
        // the rock either side of a seam catches its glow
        lit += alb * u.extra.w * bb(0.85) * u.anim.y * exp(-max(-cn, 0.0) / 0.03) * (1.0 + u.anim.z) * (1.0 - 0.7 * u.anim.x);
        T = max(T, u.anim.w * 0.9 * exp(-max(-cn, 0.0) / (0.5 * u.misc.x)) * u.anim.x);
      }
      var glow = bb(T);
      if (res.kind == 2.0 || res.mixS > 0.05) {
        let ts = res.temp * (0.85 + 0.3 * fbm3(q * 20.0, 2));
        glow = mix(glow, bb(ts) * 1.4, res.mixS);
        lit *= 1.0 - res.mixS * 0.7;
      }
      col = lit + glow;
    }
  }

  // a corona round the star where nothing stands in front of it
  let tc = dot(c - ro, rd);
  let hc = length(ro + rd * tc - c);
  if (tEnd >= tc - u.core.w || (hit && res.kind == 3.0)) {
    let ang = atan2(dot(rd, cross(normalize(c - ro), vec3f(0.0, 0.0, 1.0))), dot(rd, vec3f(0.0, 0.0, 1.0)));
    let streak = 0.6 + 0.8 * vnoise3(vec3f(cos(ang) * 4.0, sin(ang) * 4.0, 0.0) + vec3f(u.spin.x, u.spin.y, 0.0) * 1.5);
    let x = max(hc - u.core.w, 0.0);
    col += vec3f(1.0, 0.45, 0.14) * u.coreL.w * (0.5 * exp(-x / 0.025) + 0.12 * streak * exp(-x / 0.09)) * smoothstep(0.8 * u.core.w, u.core.w, hc);
  }

  // light shafts: the star's light scattered by a thin haze, where its depth map says it gets to. The samples are spread
  // evenly in the angle seen from the star (equiangular, Kulla & Fajardo 2012), so they gather where the light is strong.
  if (u.lava.w > 0.0) {
    let NS = i32(u.extra2.x);
    let h = max(hc, 0.03);
    let thA = atan((tA - tc) / h);
    let thB = atan((tEnd - tc) / h);
    var acc = 0.0;
    for (var k = 0; k < NS; k++) {
      let th = mix(thA, thB, (f32(k) + rnd) / f32(NS));
      let x = ro + rd * (tc + h * tan(th));
      let L = x - c;
      let d = length(L);
      let vis = step(d, depthTo(L / d) + 0.01) * step(u.core.w, d);
      // the haze thickens away from the star, so the shafts reach out of the gaps instead of all of it pooling round the star
      acc += vis * (0.15 + u.extra2.y * d * d) * (1.0 - smoothstep(R * 0.45, R * 1.0, d));
    }
    col += u.coreL.rgb * vec3f(1.0, 0.72, 0.45) * u.lava.w * acc / f32(NS) * (thB - thA) / h * u.core.w * u.core.w;
  }
  return vec4f(col, 1.0);
}
