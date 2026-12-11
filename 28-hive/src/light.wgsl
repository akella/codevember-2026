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
