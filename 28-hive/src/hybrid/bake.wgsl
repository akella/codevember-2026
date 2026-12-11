// The hive's lists (build.ts) into a volume, four numbers a cell:
//   r  distance to flesh (walls, floor, strands, what is inside the sacs), under 0 inside it
//   g  the skins' middle surface, as a signed distance (a sac: under 0 inside; a window: the wall as it was)
//   b  where that skin is: under 0 where there is one (a window's skin stops at its rim)
//   a  how much this place swells with the pulse, in metres
// A skin is a few centimetres thick, thinner than a cell: kept as its middle surface and its bounds, both
// smooth, it comes back whole from between the cells, which a distance to the skin itself would not.
struct BU {
  boxMin: vec3f, period: f32,
  boxSize: vec3f, vox: f32,
  dims: vec3u, zBase: u32,
  nSph: u32, nPod: u32, nWin: u32, slabVox: u32,
  kAir: f32, kFloor: f32, kWall: f32, reach: f32,
  skinTh: f32, p0: f32, p1: f32, p2: f32,
}
struct Cap { a: vec4f, b: vec4f, c: vec4f }
struct Pod { c: vec4f, e: vec4f }
struct Win { a: vec4f, n: vec4f }
@group(0) @binding(0) var<uniform> B: BU;
@group(0) @binding(1) var<storage, read> spheres: array<vec4f>;
@group(0) @binding(2) var<storage, read> caps: array<Cap>;
@group(0) @binding(3) var<storage, read> slabStart: array<u32>;
@group(0) @binding(4) var<storage, read> slabList: array<u32>;
@group(0) @binding(5) var<storage, read> pods: array<Pod>;
@group(0) @binding(6) var<storage, read> wins: array<Win>;
@group(0) @binding(7) var outTex: texture_storage_3d<rgba16float, write>;

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
fn smax(a: f32, b: f32, k: f32) -> f32 { return -smin(-a, -b, k); }
fn wz(dz: f32) -> f32 { return dz - B.period * round(dz / B.period); }

// (the same three as build.ts)
fn wob(p: vec3f) -> f32 {
  let k = 6.2831853 / B.period;
  return 0.25 * sin(0.9 * p.x + 2.0 * k * p.z + 1.0) * sin(0.8 * p.y + 2.0)
       + 0.18 * sin(1.7 * p.y + 3.0 * k * p.z + 4.0) * sin(1.3 * p.x - 0.5)
       + 0.1 * sin(2.3 * p.x + 5.0 * k * p.z + 0.7) * sin(2.1 * p.y + 1.1);
}
fn floorH(x: f32, z: f32) -> f32 {
  let k = 6.2831853 / B.period;
  return -0.08 + 0.13 * sin(0.9 * x + 2.0 * k * z + 0.3) + 0.09 * sin(1.7 * x - 3.0 * k * z + 2.1) + 0.06 * sin(2.9 * x + 5.0 * k * z + 4.0);
}
fn cave0(p: vec3f) -> f32 {
  var air = 1e9;
  for (var i = 0u; i < B.nSph; i++) {
    let s = spheres[i];
    var q = p - s.xyz;
    q.z = wz(q.z);
    air = smin(air, length(q) - s.w, B.kAir);
  }
  return smin(-air + wob(p), p.y - floorH(p.x, p.z), B.kFloor);
}
fn ellipsoid(q: vec3f, r: vec3f) -> f32 {
  let k0 = length(q / r);
  if (k0 < 1.0) { return (k0 - 1.0) * min(r.x, min(r.y, r.z)); }
  return k0 * (k0 - 1.0) / length(q / (r * r));
}
fn cone(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let id = vec3u(gid.xy, gid.z + B.zBase);
  if (any(id >= B.dims)) { return; }
  let p = B.boxMin + (vec3f(id) + 0.5) / vec3f(B.dims) * B.boxSize;
  let s0 = cave0(p);

  var wall = s0;
  var best = 1e9;
  var u = 4.0;
  var m = 4.0;
  var swell = 0.0;
  for (var i = 0u; i < B.nWin; i++) {
    let w = wins[i];
    var q = p - w.a.xyz;
    q.z = wz(q.z);
    let R = w.a.w;
    let dA = length(q) - R;
    wall = smax(wall, -dA, 0.12);
    // (measured from the middle of the mouth: the skin bulges most there)
    let hq = q - w.n.xyz * (0.35 * R);
    let ax = dot(hq, w.n.xyz);
    let prof = max(0.0, 1.0 - (dot(hq, hq) - ax * ax) / (0.8836 * R * R));
    let uW = s0 - w.n.w * prof;
    let mW = dA + 0.05;
    let c = max(abs(uW) - B.skinTh, mW);
    if (c < best) { best = c; u = uW; m = mW; }
    swell = max(swell, 0.07 * R * prof * clamp(1.0 - dA / 0.3, 0.0, 1.0));
  }
  for (var i = 0u; i < B.nPod; i++) {
    let pd = pods[i];
    var q = p - pd.c.xyz;
    q.z = wz(q.z);
    let rx = pd.c.w;
    let ry = pd.e.x;
    var uP = ellipsoid(q, vec3f(rx, ry, rx));
    if (pd.e.y > 0.0) {
      uP = smin(uP, cone(q, vec3f(0.0, 0.45 * ry, 0.0), vec3f(0.0, ry + pd.e.y, 0.0), 0.6 * rx, 0.03), 0.4 * rx);
    }
    let c = abs(uP) - B.skinTh;
    // (a sac's skin is all there: no rim. Below -1, and how far below says which sac: march.wgsl, fn settle)
    if (c < best) { best = c; u = uP; m = -1.0 - f32(min(i + 1u, 62u)) / 64.0; }
    swell = max(swell, pd.e.z * smoothstep(2.4 * rx, 1.0 * rx, length(q)));
  }

  var dC = 1e9;
  var cur = 1e9;
  var curId = -1.0;
  var curK = 0.1;
  let slab = id.z / B.slabVox;
  for (var j = slabStart[slab]; j < slabStart[slab + 1u]; j++) {
    let c = caps[slabList[j]];
    var q = p;
    q.z -= B.period * round((p.z - 0.5 * (c.a.z + c.b.z)) / B.period);
    if (c.c.x != curId) {
      dC = smin(dC, cur, curK);
      cur = 1e9;
      curId = c.c.x;
      curK = c.c.y;
    }
    cur = min(cur, cone(q, c.a.xyz, c.b.xyz, c.a.w, c.b.w));
  }
  dC = smin(dC, cur, curK);

  let d = clamp(smin(wall, dC, B.kWall), -1.0, B.reach);
  textureStore(outTex, id, vec4f(d, clamp(u, -2.0, 4.0), clamp(m, -2.0, 4.0), swell));
}
