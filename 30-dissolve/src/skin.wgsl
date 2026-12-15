// The fused skin: one surface for the body and the thick of every leg, built each frame.
// The field is the body (a lumpy egg) and round cones along each leg chain: hard union inside a chain, smooth union
// between chains (each cone carries its own blend radius, wide at the sockets, narrow out along the legs), so legs
// grow out of the body and melt into each other where they touch. It is evaluated only in the 8^3 bricks the CPU
// found something near (with the list of cones near each), on a grid in the body's frame, then polygonised by
// surface nets: a vertex in every cell the surface crosses, pulled onto the true surface, quads across every
// crossed edge. Vertices carry the skin coordinate of the parts they are nearest, so wrinkles stay on the skin.

struct Params {
  origin: vec4f, // xyz grid origin (body local), w cell size
  dims: vec4u, // cells x y z, frame stamp
  counts: vec4u, // bricks, max vertices, max triangles, threads per dispatch row
  jig: vec4f, // body wobble xyz, breathing
  plane: vec4f, // the ground under the body, body local: normal, offset
  melt: vec4f, // melt clock, floor y, top y, on
  melt2: vec4f, // s from top to floor, s of unevenness, m/s eaten, m/s^2
  fluid: vec4f, // 1/R^2 of a particle's kernel, threshold, distance per unit of sum at the threshold, curve below it
  fluid2: vec4f, // a lone drop's radius, R minus it, blend of liquid into flesh, slump (height kept)
  sag: vec4f, // slump: height kept, widening at the middle, its radius
  alien: vec4f, // alien matter: how wet all of it is, how lumpy the body, 0, 0
};
struct Cap {
  a: vec4f, // cone: start xyz, radius | body: radii xyz, flat
  b: vec4f, // cone: end xyz, radius
  n: vec4f, // frame normal xyz, skin arc at start
  info: vec4f, // chain id, blend radius, kind (0 cone, 1 body, 2 liquid particle at a), blend between its own cones | a particle's weight
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> caps: array<Cap>;
@group(0) @binding(2) var<storage, read> bricks: array<vec4u>;
@group(0) @binding(3) var<storage, read> lists: array<u32>;
// sparse: the field and the cells' vertices are kept per brick (its slot in this frame's list): 9^3 points, 8^3 cells
@group(0) @binding(4) var<storage, read_write> sdf: array<f32>;
@group(0) @binding(5) var<storage, read_write> cellIdx: array<u32>;
// vertices made, triangles made, the same capped (for drawing), cells listed for vertices
@group(0) @binding(6) var<storage, read_write> counter: array<atomic<u32>, 8>;
@group(0) @binding(7) var<storage, read_write> verts: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> tris: array<u32>;
@group(0) @binding(9) var<storage, read_write> indirect: array<u32>;
// melt.ts: the pool's map (POOL: floor y, thickness less the least, a pair a cell), then the film's (FILM: how much of
// each cell is liquid); one buffer, as a stage may only have so many
@group(0) @binding(10) var<storage, read> maps: array<f32>;
const FILM0 = 96u * 96u * 2u;
// which slot each brick of the grid has this frame (stamp << 16 | slot), so a quad can find its neighbours' vertices
@group(0) @binding(11) var<storage, read_write> brickMap: array<u32>;
// the cells the surface crosses, each with its first guess at the vertex (xyz) and which cell (slot * 512 + cell);
// made in one pass so that the costly one runs a thread a vertex (most cells of a brick have none, and a thread
// group with one vertex in it costs what a full one does)
@group(0) @binding(12) var<storage, read_write> cellList: array<vec4f>;
@group(0) @binding(13) var<storage, read_write> dispatch: array<u32>;
fn poolMap(k: u32) -> vec2f { return vec2f(maps[k * 2u], maps[k * 2u + 1u]); }
fn filmMap(o: u32) -> f32 { return maps[FILM0 + o]; }

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let kk = max(k, 1e-4);
  let h = max(kk - abs(a - b), 0.0) / kk;
  return min(a, b) - h * h * kk * 0.25;
}

// distance to a round cone, and where along it (0..1) the nearest point is
fn cone(p: vec3f, a: vec3f, b: vec3f, r1: f32, r2: f32) -> vec2f {
  let ba = b - a;
  let l2 = dot(ba, ba);
  let rr = r1 - r2;
  let a2 = l2 - rr * rr;
  let pa = p - a;
  // one end's ball holds the other (or the two ends meet): it is that ball, the formula below would take a root of
  // less than nothing and leave the surface's vertices there NaN
  if (a2 < 1e-10) {
    let da = length(pa) - r1;
    let db = length(p - b) - r2;
    return select(vec2f(db, 1.0), vec2f(da, 0.0), da < db);
  }
  let il2 = 1.0 / l2;
  let y = dot(pa, ba);
  let z = y - l2;
  let xv = pa * l2 - ba * y;
  let x2 = dot(xv, xv);
  let y2 = y * y * l2;
  let z2 = z * z * l2;
  let k = sign(rr) * rr * rr * x2;
  let t = clamp(y * il2, 0.0, 1.0);
  if (sign(z) * a2 * z2 > k) { return vec2f(sqrt(x2 + z2) * il2 - r2, t); }
  if (sign(y) * a2 * y2 < k) { return vec2f(sqrt(x2 + y2) * il2 - r1, t); }
  return vec2f((sqrt(x2 * a2 * il2) + y * rr) * il2 - r1, t);
}

const WAVES = array<vec4f, 8>(
  vec4f(3.1, 1.2, -2.0, 0.020), vec4f(-1.7, 4.2, 2.3, 0.016), vec4f(4.6, -2.1, 1.1, 0.012), vec4f(-3.3, -1.4, 4.4, 0.012),
  vec4f(6.2, 3.0, -4.1, 0.008), vec4f(-5.1, 5.5, -2.7, 0.007), vec4f(2.2, -6.8, 5.0, 0.006), vec4f(7.7, 1.9, 6.1, 0.005));

// the egg: flatter below, a little top-heavy wobble, breathing, lumps
fn body(q: vec3f, c: Cap) -> f32 {
  let w = smoothstep(-0.4, 0.55, q.y);
  let p = vec3f(q.x, q.y / P.jig.w, q.z) - P.jig.xyz * w;
  let ry = c.a.y * mix(c.a.w, 1.0, smoothstep(-0.7 * c.a.y, 0.35 * c.a.y, p.y));
  let r = vec3f(c.a.x, ry, c.a.z);
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  var d = k0 * (k0 - 1.0) / k1;
  let u = normalize(p);
  var lump = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let wv = WAVES[i];
    lump += sin(dot(u, wv.xyz) + f32(i) * 1.7) * wv.w;
  }
  return d - lump * P.alien.y * (0.4 + 0.6 * smoothstep(-0.6, 0.6, u.y));
}

// melting (melt.ts): how deep the flesh is eaten at p by now, from the top down and from the outside in, unevenly
const MW = array<vec4f, 4>(vec4f(3.7, 1.9, -2.3, 0.0), vec4f(-2.1, 4.4, 3.1, 1.3), vec4f(5.3, -2.6, 1.7, 2.1), vec4f(-7.9, -3.1, -6.2, 4.4));
const MA = vec4f(0.45, 0.3, 0.1, 0.0);
fn erode(q: vec3f) -> f32 {
  if (P.melt.w < 0.5) { return 0.0; }
  let hn = clamp((q.y - P.melt.y) / (P.melt.z - P.melt.y), 0.0, 1.0);
  var nz = 0.0;
  for (var i = 0u; i < 4u; i++) { nz += sin(dot(q, MW[i].xyz) + MW[i].w) * MA[i]; }
  let tau = (1.0 - hn) * P.melt2.x + (nz * 0.5 + 0.5) * P.melt2.y;
  let s = max(0.0, P.melt.x - tau);
  return P.melt2.z * s + P.melt2.w * s * s;
}

// the flesh (eaten), the liquid (a sum of kernels on the free particles, turned into a distance: right near the
// surface, and running on to the nearest particle's distance where no kernel reaches), and the depth eaten
// the slumped flesh at p came from here (melt.ts sag): the arms' cones are slumped on the CPU, the egg and its
// eating are read where the flesh was
fn unsag(p: vec3f) -> vec3f {
  let sy = P.sag.x;
  let r1 = length(p.xz);
  var r = r1;
  for (var i = 0; i < 4; i++) { let u = r / P.sag.z; r = r1 / (1.0 + P.sag.y * exp(-u * u)); }
  let k = select(1.0, r / r1, r1 > 1e-9);
  return vec3f(p.x * k, P.melt.y + (p.y - P.melt.y) / sy, p.z * k);
}

// the liquid lying on the floor: a layer as thick as the map says over the floor under it (and not below it)
const PN = 96u;
const PCELL = 4.0 / 96.0;
fn pool(p: vec3f) -> f32 {
  let f = (p.xz + vec2f(2.0)) / PCELL - 0.5;
  let i = clamp(vec2i(floor(f)), vec2i(0), vec2i(i32(PN) - 2));
  let a = clamp(f - vec2f(i), vec2f(0.0), vec2f(1.0));
  let k = u32(i.x) + PN * u32(i.y);
  let s = mix(mix(poolMap(k), poolMap(k + 1u), a.x), mix(poolMap(k + PN), poolMap(k + PN + 1u), a.x), a.y);
  let hp = p.y - s.x;
  // a rounded edge, as goo stands: sqrt(t^2 + 2tH) rises steeply from the edge and runs on parallel to t, H above
  let t = s.y;
  // past the edge it falls away fast, so the bottom (well under the floor, which its mesh does not quite follow) is
  // only ever a thin ring under the floor at the edge
  let td = select(t * 10.0, sqrt(t * t + 2.0 * t * 0.02), t > 0.0);
  return max(hp - td, -hp - 0.03);
}

// the film on the flesh: where the blurred liquid fraction passes a level, as a distance (near the surface)
const FN = vec3u(80u, 38u, 80u);
const FCELL = 0.04;
const FO = vec3f(-1.6, -0.6, -1.6);
// how much of the cell at p is liquid
fn filmAt(p: vec3f) -> f32 {
  let f = (p - FO) / FCELL - 0.5;
  if (any(f < vec3f(0.0)) || any(f >= vec3f(FN - 1u))) { return 0.0; }
  let i = vec3u(floor(f));
  let a = f - vec3f(i);
  let o = i.x + FN.x * (i.y + FN.y * i.z);
  let sy = FN.x;
  let sz = FN.x * FN.y;
  let c00 = mix(filmMap(o), filmMap(o + 1u), a.x);
  let c10 = mix(filmMap(o + sy), filmMap(o + sy + 1u), a.x);
  let c01 = mix(filmMap(o + sz), filmMap(o + sz + 1u), a.x);
  let c11 = mix(filmMap(o + sy + sz), filmMap(o + sy + sz + 1u), a.x);
  return mix(mix(c00, c10, a.y), mix(c01, c11, a.y), a.z);
}
// where it lies thick, a surface of its own: a distance near it, and on past it growing fast enough that the
// occlusion's look out along the normal does not take the liquid's thin edge for a wall
fn filmDist(r: f32) -> f32 {
  return select(0.0125 + (0.4 - r) * 1.0, (0.45 - r) * 0.25, r > 0.4);
}

fn parts(p: vec3f, off: u32, cnt: u32) -> vec3f {
  let pr = unsag(p);
  var acc = 0.0;
  var near = 1e6;
  var total = 1e3;
  var cmin = 1e3;
  var ck = 0.0;
  var cur = -1.0;
  var dp = 1e3;
  var coat = 0.0;
  for (var i = 0u; i < cnt; i++) {
    let c = caps[lists[off + i]];
    if (c.info.z > 3.5) {
      coat = filmAt(p);
      dp = min(dp, filmDist(coat));
      continue;
    }
    if (c.info.z > 2.5) { dp = min(dp, pool(p)); continue; }
    if (c.info.z > 1.5) {
      let dq = p - c.a.xyz;
      let u = dot(dq, dq) * P.fluid.x;
      near = min(near, u);
      // weighted by how long it has been free: a drop comes out of the flesh slowly, not as a bead
      if (u < 1.0) { let w = 1.0 - u; acc += w * w * w * c.info.w; }
      continue;
    }
    var d: f32;
    if (c.info.z > 0.5) { d = body(pr, c) * P.fluid2.w; } else { d = cone(p, c.a.xyz, c.b.xyz, c.a.w, c.b.w).x; }
    if (c.info.x != cur) {
      total = smin(total, cmin, ck);
      cmin = d;
      ck = c.info.y;
      cur = c.info.x;
    } else {
      // within one arm a very small blend, so a bend leaves no crease at the joint (a crease is finer than a cell,
      // lands differently every frame and its highlight flickers); small, or every joint swells into a bead
      if (d < cmin) { ck = c.info.y; }
      cmin = select(min(cmin, d), smin(cmin, d, min(c.info.w, c.a.w * 0.25)), c.info.w > 0.0);
    }
  }
  let e = erode(pr);
  // the flesh, eaten, and thickened by the liquid on it (smooth, as the flesh is: a film drawn as a surface of its own
  // folds wherever there is just about enough of it)
  let solid = smin(total, cmin, ck) + e - 0.07 * coat;
  var fl: f32;
  if (acc > 0.0) {
    let m = P.fluid.y - acc;
    fl = m * P.fluid.z + P.fluid.w * max(m, 0.0) * max(m, 0.0);
  } else {
    fl = max(P.fluid2.y, sqrt(near / P.fluid.x) - P.fluid2.x);
  }
  if (dp < 1e2) { fl = smin(fl, dp, 0.06); }
  return vec3f(solid, fl, e);
}

fn field(p: vec3f, off: u32, cnt: u32) -> f32 {
  let f = parts(p, off, cnt);
  if (f.y > 1e2) { return f.x; }
  return smin(f.x, f.y, P.fluid2.z);
}

// how much the skin at p is liquid: where the liquid is the nearer, and on the flesh as it is eaten
fn wetAt(p: vec3f, off: u32, cnt: u32) -> f32 {
  let f = parts(p, off, cnt);
  // and all of it a little, from the start: it sweats before it goes
  let sweat = 0.75 * smoothstep(0.1, 1.2, P.melt.x) * P.melt.w;
  return max(max(max(clamp(0.5 + (f.x - f.y) / 0.05, 0.0, 1.0), smoothstep(0.004, 0.04, f.z)), sweat), P.alien.x);
}

// where on the skin p is: the legs' own coordinate (arc, and round the leg), weighted toward the nearest leg, and
// how much of it is body (whose coordinate is the body-local position itself). Kept apart, so that where a leg
// melts into the body the wrinkles blend instead of the coordinates (blended coordinates squeeze the noise).
fn skinAt(p: vec3f, off: u32, cnt: u32) -> vec4f {
  var acc = vec3f(0.0);
  var wl = 0.0;
  var wb = 0.0;
  for (var i = 0u; i < cnt; i++) {
    let c = caps[lists[off + i]];
    if (c.info.z > 1.5) { continue; }
    if (c.info.z > 0.5) {
      wb += exp(-clamp(body(p, c), -0.3, 0.6) / 0.09) * 0.03;
      continue;
    }
    let r = cone(p, c.a.xyz, c.b.xyz, c.a.w, c.b.w);
    let ba = c.b.xyz - c.a.xyz;
    let len = length(ba);
    let T = ba / len;
    let N = normalize(c.n.xyz - T * dot(c.n.xyz, T));
    let B = cross(T, N);
    let q = p - (c.a.xyz + ba * r.y);
    let w = exp(-clamp(r.x, -0.3, 0.6) / 0.03);
    acc += vec3f((c.n.w + r.y * len) * 0.45, dot(q, N), dot(q, B)) * w;
    wl += w;
  }
  return vec4f(acc / max(wl, 1e-20), wb / max(wb + wl, 1e-20));
}

fn threadId(g: vec3u) -> u32 { return g.x + g.y * P.counts.w; }
fn brickOrigin(b: vec4u) -> vec3u { return vec3u(b.x & 1023u, (b.x >> 10u) & 1023u, b.x >> 20u) * 8u; }
fn stamp() -> u32 { return P.dims.w & 0xFFFFu; }

@compute @workgroup_size(64)
fn mapBricks(@builtin(global_invocation_id) g: vec3u) {
  let bi = threadId(g);
  if (bi >= P.counts.x) { return; }
  let o = brickOrigin(bricks[bi]) / 8u;
  brickMap[o.x + (P.dims.x / 8u) * (o.y + (P.dims.y / 8u) * o.z)] = (stamp() << 16u) | bi;
}

@compute @workgroup_size(64)
fn evalPoints(@builtin(global_invocation_id) g: vec3u) {
  let id = threadId(g);
  let bi = id / 729u;
  if (bi >= P.counts.x) { return; }
  let l = id % 729u;
  let b = bricks[bi];
  let o = brickOrigin(b) + vec3u(l % 9u, (l / 9u) % 9u, l / 81u);
  let p = P.origin.xyz + vec3f(o) * P.origin.w;
  sdf[bi * 729u + l] = field(p, b.y, b.z);
  // and no vertices yet in its cells
  if (l < 512u) { cellIdx[bi * 512u + l] = 0xFFFFFFFFu; }
}

// over two cells: the cones along a fat pod ripple the surface by a millimetre at every joint, a few degrees of
// normal that a mirror coat breaks into beads; the skin's own detail is in the material, not the field
fn gradient(p: vec3f, off: u32, cnt: u32) -> vec3f {
  let e = P.origin.w * 2.0;
  let k = vec2f(1.0, -1.0);
  return k.xyy * field(p + k.xyy * e, off, cnt) + k.yyx * field(p + k.yyx * e, off, cnt) + k.yxy * field(p + k.yxy * e, off, cnt) + k.xxx * field(p + k.xxx * e, off, cnt);
}

@compute @workgroup_size(64)
fn findCells(@builtin(global_invocation_id) g: vec3u) {
  let id = threadId(g);
  let bi = id / 512u;
  if (bi >= P.counts.x) { return; }
  let l = id % 512u;
  let b = bricks[bi];
  let c = brickOrigin(b) + vec3u(l % 8u, (l / 8u) % 8u, l / 64u);
  var v: array<f32, 8>;
  var mask = 0u;
  for (var i = 0u; i < 8u; i++) {
    v[i] = sdf[bi * 729u + (l % 8u + (i & 1u)) + 9u * ((l / 8u) % 8u + ((i >> 1u) & 1u)) + 81u * (l / 64u + (i >> 2u))];
    if (v[i] < 0.0) { mask |= 1u << i; }
  }
  if (mask == 0u || mask == 255u) { return; }
  // average of the edge crossings
  var sum = vec3f(0.0);
  var n = 0.0;
  for (var e = 0u; e < 12u; e++) {
    let axis = e / 4u;
    let r = e % 4u;
    var i0: u32;
    var di: u32;
    if (axis == 0u) { i0 = (r & 1u) * 2u + (r >> 1u) * 4u; di = 1u; }
    else if (axis == 1u) { i0 = (r & 1u) + (r >> 1u) * 4u; di = 2u; }
    else { i0 = (r & 1u) + (r >> 1u) * 2u; di = 4u; }
    let i1 = i0 + di;
    let a = v[i0];
    let bb = v[i1];
    if ((a < 0.0) != (bb < 0.0)) {
      let t = a / (a - bb);
      let p0 = vec3f(f32(i0 & 1u), f32((i0 >> 1u) & 1u), f32(i0 >> 2u));
      let p1 = vec3f(f32(i1 & 1u), f32((i1 >> 1u) & 1u), f32(i1 >> 2u));
      sum += mix(p0, p1, t);
      n += 1.0;
    }
  }
  let h = P.origin.w;
  let cell = P.origin.xyz + vec3f(c) * h;
  let k = atomicAdd(&counter[4], 1u);
  if (k < P.counts.y) { cellList[k] = vec4f(cell + sum / n * h, bitcast<f32>(bi * 512u + l)); }
}

@compute @workgroup_size(1)
fn prep() {
  let n = min(atomicLoad(&counter[4]), P.counts.y);
  let groups = (n + 63u) / 64u;
  dispatch[0] = min(groups, 65535u);
  dispatch[1] = (groups + 65534u) / 65535u;
  dispatch[2] = 1u;
}

@compute @workgroup_size(64)
fn makeVerts(@builtin(global_invocation_id) g: vec3u) {
  let vi = threadId(g);
  if (vi >= min(atomicLoad(&counter[4]), P.counts.y)) { return; }
  let e = cellList[vi];
  let w = bitcast<u32>(e.w);
  let bi = w / 512u;
  let l = w % 512u;
  let b = bricks[bi];
  let c = brickOrigin(b) + vec3u(l % 8u, (l / 8u) % 8u, l / 64u);
  let h = P.origin.w;
  let cell = P.origin.xyz + vec3f(c) * h;
  var p = e.xyz;
  // onto the true surface, kept near its cell
  for (var it = 0u; it < 2u; it++) {
    let gr = gradient(p, b.y, b.z);
    let gl = length(gr);
    if (gl < 1e-6) { break; }
    let d = field(p, b.y, b.z);
    p -= gr / gl * d;
    p = clamp(p, cell - vec3f(0.5 * h), cell + vec3f(1.5 * h));
  }
  let gr = gradient(p, b.y, b.z);
  let nrm = gr / max(length(gr), 1e-6);
  verts[vi * 3u] = vec4f(p, wetAt(p, b.y, b.z));
  // occlusion from the field itself: how much nearer the surface comes than the free way out along the normal
  var occ = 0.0;
  var wgt = 0.45;
  for (var i = 1u; i <= 5u; i++) {
    let hh = 0.07 * f32(i);
    let q = p + nrm * hh;
    occ += wgt * max(0.0, hh - min(field(q, b.y, b.z), dot(P.plane.xyz, q) - P.plane.w)) / hh;
    wgt *= 0.75;
  }
  let ao = clamp(1.0 - 1.5 * occ, 0.0, 1.0);
  verts[vi * 3u + 1u] = vec4f(nrm, ao);
  verts[vi * 3u + 2u] = skinAt(p, b.y, b.z);
  cellIdx[bi * 512u + l] = vi;
}

// the vertex of grid cell (x, y, z), in whichever brick it is, or -1
fn vertAt(x: u32, y: u32, z: u32) -> i32 {
  let m = brickMap[(x / 8u) + (P.dims.x / 8u) * ((y / 8u) + (P.dims.y / 8u) * (z / 8u))];
  if ((m >> 16u) != stamp()) { return -1; }
  let s = cellIdx[(m & 0xFFFFu) * 512u + (x % 8u) + 8u * ((y % 8u) + 8u * (z % 8u))];
  if (s == 0xFFFFFFFFu) { return -1; }
  return i32(s);
}

@compute @workgroup_size(64)
fn makeQuads(@builtin(global_invocation_id) g: vec3u) {
  let id = threadId(g);
  let bi = id / 512u;
  if (bi >= P.counts.x) { return; }
  let l = id % 512u;
  let b = bricks[bi];
  let lc = vec3u(l % 8u, (l / 8u) % 8u, l / 64u);
  let c = brickOrigin(b) + lc;
  let s0 = sdf[bi * 729u + lc.x + 9u * (lc.y + 9u * lc.z)] < 0.0;
  for (var axis = 0u; axis < 3u; axis++) {
    var e = vec3u(0u);
    e[axis] = 1u;
    let lo = lc + e;
    let s1 = sdf[bi * 729u + lo.x + 9u * (lo.y + 9u * lo.z)] < 0.0;
    if (s0 == s1) { continue; }
    var u = vec3u(0u);
    var w = vec3u(0u);
    u[(axis + 1u) % 3u] = 1u;
    w[(axis + 2u) % 3u] = 1u;
    if (any(c < u + w)) { continue; }
    let q00 = c - u - w;
    let q10 = c - w;
    let q01 = c - u;
    let i00 = vertAt(q00.x, q00.y, q00.z);
    let i10 = vertAt(q10.x, q10.y, q10.z);
    let i01 = vertAt(q01.x, q01.y, q01.z);
    let i11 = vertAt(c.x, c.y, c.z);
    if (i00 < 0 || i10 < 0 || i01 < 0 || i11 < 0) { continue; }
    let t = atomicAdd(&counter[1], 2u);
    if (t + 2u > P.counts.z) { return; }
    let k = t * 3u;
    if (s0) {
      tris[k] = u32(i00); tris[k + 1u] = u32(i10); tris[k + 2u] = u32(i11);
      tris[k + 3u] = u32(i00); tris[k + 4u] = u32(i11); tris[k + 5u] = u32(i01);
    } else {
      tris[k] = u32(i00); tris[k + 1u] = u32(i11); tris[k + 2u] = u32(i10);
      tris[k + 3u] = u32(i00); tris[k + 4u] = u32(i01); tris[k + 5u] = u32(i11);
    }
  }
}

@compute @workgroup_size(1)
fn finish() {
  let t = min(atomicLoad(&counter[1]), P.counts.z);
  indirect[0] = t * 3u;
  indirect[1] = 1u;
  indirect[2] = 0u;
  indirect[3] = 0u;
  atomicStore(&counter[0], atomicLoad(&counter[4]));
  atomicStore(&counter[2], min(atomicLoad(&counter[4]), P.counts.y));
  atomicStore(&counter[3], t);
}
