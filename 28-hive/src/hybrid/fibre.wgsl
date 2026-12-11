// The grain of the flesh: for every cell of a coarser volume, where it is in the frame of the nearest strand
// (build.ts, axis): x and y across it, in the strand's own turning frame, z how far along it, all in metres;
// w how much the flesh here takes that grain (all of it on the strand, none far from it, and none where two
// strands are as near as each other: there the frames disagree, and the flesh is knotted instead).
// Noise looked up at (x, y, a little of z) is then drawn out along the strand and turns with it.
struct FU {
  boxMin: vec3f, period: f32,
  boxSize: vec3f, slabVox: u32,
  dims: vec3u, zBase: u32,
}
struct Axis { a: vec4f, b: vec4f, ea: vec4f, eb: vec4f, c: vec4f }
@group(0) @binding(0) var<uniform> G: FU;
@group(0) @binding(1) var<storage, read> axes: array<Axis>;
@group(0) @binding(2) var<storage, read> slabStart: array<u32>;
@group(0) @binding(3) var<storage, read> slabList: array<u32>;
@group(0) @binding(4) var outTex: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let id = vec3u(gid.xy, gid.z + G.zBase);
  if (any(id >= G.dims)) { return; }
  let p = G.boxMin + (vec3f(id) + 0.5) / vec3f(G.dims) * G.boxSize;
  var d1 = 1e9;
  var d2 = 1e9;
  var who = -1.0;
  var reach = 0.1;
  var at = vec3f(0.0);
  let slab = id.z / G.slabVox;
  for (var j = slabStart[slab]; j < slabStart[slab + 1u]; j++) {
    let ax = axes[slabList[j]];
    var q = p;
    q.z -= G.period * round((p.z - 0.5 * (ax.a.z + ax.b.z)) / G.period);
    let pa = q - ax.a.xyz;
    let ba = ax.b.xyz - ax.a.xyz;
    let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
    let o = pa - ba * h;
    let d = length(o) - mix(ax.ea.w, ax.eb.w, h);
    if (ax.c.x != who && d < d1) { d2 = d1; }
    if (d < d1) {
      d1 = d;
      who = ax.c.x;
      reach = ax.c.y;
      let e = mix(ax.ea.xyz, ax.eb.xyz, h);
      at = vec3f(dot(o, e), dot(o, cross(normalize(ba), e)), mix(ax.a.w, ax.b.w, h));
    } else if (ax.c.x != who && d < d2) {
      d2 = d;
    }
  }
  let w = (1.0 - smoothstep(0.03, reach, d1)) * smoothstep(0.02, 0.16, d2 - d1);
  textureStore(outTex, id, vec4f(at, w));
}
