// Sorting the splats by distance, far first: keys from the particles, then a bitonic sort (one dispatch per stage)
// ---- sorting by depth: keys far first ----
struct SortU {
  k: u32,
  j: u32,
  n: u32,
  cap: u32,
}
@group(0) @binding(0) var<uniform> su: SortU;
@group(0) @binding(1) var<storage, read_write> keys: array<u32>;
@group(0) @binding(2) var<storage, read_write> vals: array<u32>;
@group(0) @binding(3) var<storage, read> spos: array<vec4f>;
@group(0) @binding(4) var<uniform> seye: vec4f;

@compute @workgroup_size(256)
fn makeKeys(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= su.n) { return; }
  vals[i] = i;
  if (i >= su.cap) {
    keys[i] = 0xffffffffu;
    return;
  }
  let q = spos[i];
  if (q.x < -5.0) {
    keys[i] = 0xffffffffu;
    return;
  }
  let dist = length(q.xyz - seye.xyz);
  keys[i] = 0xfffffffeu - bitcast<u32>(dist);
}
@compute @workgroup_size(256)
fn bitonic(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= su.n) { return; }
  let l = i ^ su.j;
  if (l <= i) { return; }
  let up = (i & su.k) == 0u;
  let a = keys[i];
  let b = keys[l];
  if ((a > b) == up) {
    keys[i] = b;
    keys[l] = a;
    let t = vals[i];
    vals[i] = vals[l];
    vals[l] = t;
  }
}
