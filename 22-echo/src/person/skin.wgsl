// The character skinned properly (each corner moved by its four bones' blend), for the few moments a frame sees it
// up close: as it is, and through each of the eight glasses once (slot 0 is the eye's own time, slot 1 + k the time
// through glass k). The rigid pieces (person.wgsl) still serve the reflections deeper in, where nobody can see a
// crack. Then the BVH built over the mesh at rest has its boxes refitted to each pose, a level at a time from the
// leaves up.

struct Skin {
  times: array<vec4f, 3>, // the slots' times
  table: vec4f, // W of its first pose, poses a second, below this W it repeats, every this long
  sizes: vec4u, // corners, nodes, slots
};
@group(0) @binding(0) var<uniform> s: Skin;
@group(0) @binding(1) var<storage, read> mats: array<vec4f>; // each pose: 52 bones x 3 rows, world to rest
@group(0) @binding(2) var<storage, read> verts: array<vec4f>; // 4 a corner: rest position + u, normal + v, weights, bones
@group(0) @binding(3) var<storage, read_write> posed: array<vec4f>; // slot, corner: position + u, normal + v
@group(0) @binding(4) var<storage, read> tris: array<vec4u>;
@group(0) @binding(5) var<storage, read> rest: array<vec4f>; // the nodes at rest (for which is which)
@group(0) @binding(6) var<storage, read_write> boxes: array<vec4f>; // slot, node
@group(0) @binding(7) var<storage, read> order: array<u32>;
@group(0) @binding(8) var<uniform> level: vec4u; // where in order this level starts, how many
const BONES = 52u; // a pose: 22 major bones, then 30 finger bones (see POSE in model.ts)

fn tableAt(time: f32, n: u32) -> f32 {
  var w = time;
  let P = s.table.w;
  let low = s.table.z - P;
  if (w < s.table.z) { w = low + (w - low) - P * floor((w - low) / P); }
  return clamp((w - s.table.x) * s.table.y, 0.0, f32(n - 1u) - 0.001);
}

@compute @workgroup_size(64)
fn skin(@builtin(global_invocation_id) g: vec3u) {
  let v = g.x;
  let slot = g.y;
  if (v >= s.sizes.x) { return; }
  let n = arrayLength(&mats) / (BONES * 3u);
  let f = tableAt(s.times[slot / 4u][slot % 4u], n);
  let i0 = u32(f) * BONES * 3u;
  let i1 = min(u32(f) + 1u, n - 1u) * BONES * 3u;
  var m = f - floor(f);
  // the past is mirrored, the present not: never blend across
  let d0 = dot(mats[i0].xyz, cross(mats[i0 + 1u].xyz, mats[i0 + 2u].xyz));
  let d1 = dot(mats[i1].xyz, cross(mats[i1 + 1u].xyz, mats[i1 + 2u].xyz));
  if (d0 * d1 < 0.0) { m = select(0.0, 1.0, m > 0.5); }
  let p = verts[v * 4u];
  let nr = verts[v * 4u + 1u];
  let w = verts[v * 4u + 2u];
  let b = verts[v * 4u + 3u];
  var P = vec3f(0.0);
  var N = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) {
    if (w[k] <= 0.0) { continue; }
    let j = u32(b[k]) * 3u;
    let r0 = mix(mats[i0 + j], mats[i1 + j], m);
    let r1 = mix(mats[i0 + j + 1u], mats[i1 + j + 1u], m);
    let r2 = mix(mats[i0 + j + 2u], mats[i1 + j + 2u], m);
    // the rows take the world to rest (a rotation, maybe mirrored, so the transpose takes rest back to the world)
    let q = p.xyz - vec3f(r0.w, r1.w, r2.w);
    P += w[k] * (r0.xyz * q.x + r1.xyz * q.y + r2.xyz * q.z);
    N += w[k] * (r0.xyz * nr.x + r1.xyz * nr.y + r2.xyz * nr.z);
  }
  let o = (slot * s.sizes.x + v) * 2u;
  posed[o] = vec4f(P, p.w);
  posed[o + 1u] = vec4f(normalize(N + vec3f(0.0, 1e-9, 0.0)), nr.w);
}

@compute @workgroup_size(64)
fn refit(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= level.y) { return; }
  let slot = g.y;
  let node = order[level.x + g.x];
  let n0 = rest[node * 2u];
  let n1 = rest[node * 2u + 1u];
  let a = bitcast<u32>(n0.w);
  let c = bitcast<u32>(n1.w);
  let base = slot * s.sizes.y;
  var lo = vec3f(1e9);
  var hi = vec3f(-1e9);
  if ((c & 0x80000000u) != 0u) {
    let vb = slot * s.sizes.x;
    for (var j = a; j < a + (c & 0x7fffffffu); j++) {
      let t = tris[j];
      for (var q = 0u; q < 3u; q++) {
        let p = posed[(vb + t[q]) * 2u].xyz;
        lo = min(lo, p);
        hi = max(hi, p);
      }
    }
  } else {
    lo = min(boxes[(base + a) * 2u].xyz, boxes[(base + c) * 2u].xyz);
    hi = max(boxes[(base + a) * 2u + 1u].xyz, boxes[(base + c) * 2u + 1u].xyz);
  }
  boxes[(base + node) * 2u] = vec4f(lo, n0.w);
  boxes[(base + node) * 2u + 1u] = vec4f(hi, n1.w);
}
