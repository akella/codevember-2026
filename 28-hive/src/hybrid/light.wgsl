// The hive's light, worked out once: for every cell of a coarser volume, what reaches it from every sac and
// window, the flesh in the way casting soft shadows (the skins are not in the way: they are what glows).
// Kept as how much (x) and from where (yzw: the sum of the light's directions, weighted), which is enough to
// shade a surface facing any way and to say where a highlight sits. Four volumes, one for each quarter of the
// pulse's phase: a light belongs to the two nearest its own phase, so the picture at any moment is a mix of the
// four with four weights, and a wave of light can run down the tunnel for nothing.
struct LU {
  boxMin: vec3f, period: f32,
  boxSize: vec3f, nEmit: u32,
  dims: vec3u, zBase: u32,
  winLight: f32, podLight: f32, keep: f32, feed: f32,
}
struct Emit { pos: vec3f, rs: f32, power: f32, phase: f32, kind: f32, pad: f32 }
@group(0) @binding(0) var<uniform> L: LU;
@group(0) @binding(1) var vol: texture_3d<f32>;
@group(0) @binding(2) var samp: sampler;

fn sd(p: vec3f) -> f32 {
  return textureSampleLevel(vol, samp, (p - L.boxMin) / L.boxSize, 0.0).x;
}

#ifdef GATHER
@group(0) @binding(3) var<storage, read> emit: array<Emit>;
@group(0) @binding(4) var out0: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var out1: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var out2: texture_storage_3d<rgba16float, write>;
@group(0) @binding(7) var out3: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn gather(@builtin(global_invocation_id) gid: vec3u) {
  let id = vec3u(gid.xy, gid.z + L.zBase);
  if (any(id >= L.dims)) { return; }
  var x = L.boxMin + (vec3f(id) + 0.5) / vec3f(L.dims) * L.boxSize;
  // a cell in the flesh is read by the surface next to it: give it the light of the nearest place in the air
  let d = sd(x);
  if (d < 0.1) {
    let e = vec2f(0.07, 0.0);
    let g = vec3f(sd(x + e.xyy) - sd(x - e.xyy), sd(x + e.yxy) - sd(x - e.yxy), sd(x + e.yyx) - sd(x - e.yyx));
    x += normalize(g + vec3f(1e-6)) * min(0.1 - d, 0.5);
  }
  var acc: array<vec4f, 4>;
  for (var i = 0u; i < L.nEmit; i++) {
    let em = emit[i];
    let power = em.power * select(L.winLight, L.podLight, em.kind > 0.5);
    for (var im = -1; im <= 1; im++) {
      let v = em.pos + vec3f(0.0, 0.0, f32(im) * L.period) - x;
      let r2 = dot(v, v);
      let irr = power / (r2 + em.rs * em.rs);
      if (irr < 0.004) { continue; }
      let r = sqrt(r2);
      let l = v / max(r, 1e-4);
      let hard = clamp(r / em.rs, 2.0, 20.0);
      var vis = 1.0;
      var t = 0.09;
      for (var k = 0; k < 40; k++) {
        if (t >= r) { break; }
        let h = sd(x + l * t);
        vis = min(vis, hard * h / t);
        if (h < 0.004) { vis = 0.0; break; }
        t += clamp(h, 0.05, 0.6);
      }
      vis = clamp(vis, 0.0, 1.0);
      vis = vis * vis * (3.0 - 2.0 * vis);
      let c = vec4f(1.0, l) * irr * vis;
      let ph = em.phase * 4.0;
      let g0 = u32(floor(ph)) % 4u;
      let f = fract(ph);
      acc[g0] += c * (1.0 - f);
      acc[(g0 + 1u) % 4u] += c * f;
    }
  }
  textureStore(out0, id, acc[0]);
  textureStore(out1, id, acc[1]);
  textureStore(out2, id, acc[2]);
  textureStore(out3, id, acc[3]);
}
#endif

#ifdef SIGHT
// Which lights each cell can see, kept as a bit for each light (128 of them): the gather above finds this out
// for every light and throws it away. The picture's wet highlights want it: for each one, "is anything between
// here and that sac". With this they read eight cells and blend, instead of marching to the light and back for
// every pixel (march.wgsl, fn wet). Only lights near enough to show as a highlight are tried.
// (GLINT_FAR is written in front of this by index.ts)
@group(0) @binding(3) var<storage, read> emit: array<Emit>;
@group(0) @binding(4) var outSight: texture_storage_3d<rgba32uint, write>;

@compute @workgroup_size(4, 4, 4)
fn sight(@builtin(global_invocation_id) gid: vec3u) {
  let id = vec3u(gid.xy, gid.z + L.zBase);
  if (any(id >= L.dims)) { return; }
  var x = L.boxMin + (vec3f(id) + 0.5) / vec3f(L.dims) * L.boxSize;
  // (as in the gather: a cell in the flesh answers for the nearest place in the air)
  let d = sd(x);
  if (d < 0.1) {
    let e = vec2f(0.07, 0.0);
    let g = vec3f(sd(x + e.xyy) - sd(x - e.xyy), sd(x + e.yxy) - sd(x - e.yxy), sd(x + e.yyx) - sd(x - e.yyx));
    x += normalize(g + vec3f(1e-6)) * min(0.1 - d, 0.5);
  }
  var bits = vec4u(0u);
  for (var i = 0u; i < min(L.nEmit, 128u); i++) {
    let em = emit[i];
    var v = em.pos - x;
    v.z -= L.period * round(v.z / L.period);
    let r = length(v);
    if (r > GLINT_FAR + 0.3) { continue; }
    let l = v / max(r, 1e-4);
    let hard = clamp(r / em.rs, 2.0, 16.0);
    var vis = 1.0;
    var t = 0.06;
    for (var k = 0; k < 48; k++) {
      if (t >= r - em.rs) { break; }
      let h = sd(x + l * t);
      vis = min(vis, hard * h / t);
      if (h < 0.004) { vis = 0.0; break; }
      t += clamp(h, 0.04, 0.6);
    }
    if (vis > 0.3) { bits[i >> 5u] |= 1u << (i & 31u); }
  }
  textureStore(outSight, id, bits);
}
#endif

#ifdef SMALL
// The distances again, a quarter the size each way: for looks a long way off a surface (how shut in it is,
// march.wgsl), which have no use for centimetres
@group(0) @binding(4) var outSmall: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn small(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(outSmall);
  if (any(gid >= dims)) { return; }
  textureStore(outSmall, gid, vec4f(textureSampleLevel(vol, samp, (vec3f(gid) + 0.5) / vec3f(dims), 0.0).x, 0.0, 0.0, 0.0));
}
#endif

#ifdef WIDE
// For a pixel's first look (march.wgsl, fn wet): the lights seen from a cell or from any of the seven after it,
// which are the eight a place between them reads. One look at this says which lights there are to try at all;
// most pixels then have no highlight, and never read the eight. And the lights that all eight see: a highlight
// from one of those is wholly seen, with nothing to blend, so the eight are read only on the edge of a shadow.
@group(0) @binding(3) var seenBy: texture_3d<u32>;
@group(0) @binding(4) var outWide: texture_storage_3d<rgba32uint, write>;
@group(0) @binding(5) var outAll: texture_storage_3d<rgba32uint, write>;

@compute @workgroup_size(4, 4, 4)
fn wide(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid >= L.dims)) { return; }
  let dims = vec3i(L.dims);
  var bits = vec4u(0u);
  var all = vec4u(0xffffffffu);
  for (var k = 0; k < 8; k++) {
    let id = vec3i(gid) + vec3i(k & 1, (k >> 1) & 1, k >> 2);
    let m = textureLoad(seenBy, vec3i(min(id.x, dims.x - 1), min(id.y, dims.y - 1), id.z % dims.z), 0);
    bits |= m;
    all &= m;
  }
  textureStore(outWide, gid, bits);
  textureStore(outAll, gid, all);
}
#endif

#ifdef SPREAD
// light that has already hit something and gone on: let what arrived seep through the air from cell to cell,
// a little lost at every step, none of it through flesh. One number for each of the four volumes.
@group(0) @binding(3) var in0: texture_3d<f32>;
@group(0) @binding(4) var in1: texture_3d<f32>;
@group(0) @binding(5) var in2: texture_3d<f32>;
@group(0) @binding(6) var in3: texture_3d<f32>;
@group(0) @binding(7) var prev: texture_3d<f32>;
@group(0) @binding(8) var next: texture_storage_3d<rgba16float, write>;

fn open(id: vec3i) -> f32 {
  let x = L.boxMin + (vec3f(id) + 0.5) / vec3f(L.dims) * L.boxSize;
  return step(-0.04, sd(x));
}
@compute @workgroup_size(4, 4, 4)
fn spread(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid >= L.dims)) { return; }
  let id = vec3i(gid);
  let n = vec3i(L.dims);
  if (open(id) < 0.5) { textureStore(next, id, vec4f(0.0)); return; }
  let here = textureLoad(prev, id, 0);
  var sum = vec4f(0.0);
  let steps = array<vec3i, 6>(vec3i(1, 0, 0), vec3i(-1, 0, 0), vec3i(0, 1, 0), vec3i(0, -1, 0), vec3i(0, 0, 1), vec3i(0, 0, -1));
  for (var k = 0; k < 6; k++) {
    var j = id + steps[k];
    j.z = (j.z + n.z) % n.z;
    if (j.x < 0 || j.y < 0 || j.x >= n.x || j.y >= n.y || open(j) < 0.5) {
      sum += here * 0.6; // off a wall: some of it comes back
    } else {
      sum += textureLoad(prev, j, 0);
    }
  }
  let direct = vec4f(textureLoad(in0, id, 0).x, textureLoad(in1, id, 0).x, textureLoad(in2, id, 0).x, textureLoad(in3, id, 0).x);
  textureStore(next, id, sum / 6.0 * L.keep + direct * L.feed);
}
#endif

#ifdef MIX
// every frame: the four volumes and what seeped, weighted by where the pulse is, into the one the picture reads
struct MU { w: vec4f, bounce: f32, ambient: f32, p0: f32, p1: f32 }
@group(1) @binding(0) var<uniform> M: MU;
@group(0) @binding(3) var in0: texture_3d<f32>;
@group(0) @binding(4) var in1: texture_3d<f32>;
@group(0) @binding(5) var in2: texture_3d<f32>;
@group(0) @binding(6) var in3: texture_3d<f32>;
@group(0) @binding(7) var seep: texture_3d<f32>;
@group(0) @binding(8) var next: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn blend(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid >= L.dims)) { return; }
  let id = vec3i(gid);
  var o = textureLoad(in0, id, 0) * M.w.x + textureLoad(in1, id, 0) * M.w.y + textureLoad(in2, id, 0) * M.w.z + textureLoad(in3, id, 0) * M.w.w;
  o.x += dot(textureLoad(seep, id, 0), M.w) * M.bounce + M.ambient;
  textureStore(next, id, o);
}
#endif
