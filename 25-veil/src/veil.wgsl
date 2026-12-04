// A veil in the air. nx x ny particles, position based (XPBD: a few Gauss-Seidel sweeps over the grid's springs
// in each of many short substeps; from day 18's cloth). The springs come in kinds and colours so that one
// dispatch never touches a particle twice:
//   kind 0/1  stretch, along x / along y          colour = first end's coordinate % 2
//   kind 2/3  shear, the two diagonals            colour = x % 2
//   kind 4/5  bend, skipping one, along x / y     colour = (coordinate / 2) % 2
// Nothing holds it but a few guides: places on the sheet pinched and led along a path, as if by the wind's
// fingers. The air is a steady wind and gusts (a handful of travelling shear waves), and pushes on the cloth's
// face as the square of the speed it meets it with. Balls thrown up through it are solid, and so are the statues: each a field of distances to its
// surface, repeated along x for ever. The cloth keeps off itself too: particles of far-apart places on the sheet
// are kept a thickness apart (a spatial hash, rebuilt every few substeps into a short list of neighbours each).

struct Shape {
  at: vec4f, // where it stands; w its scale
  rot: vec4f, // cos and sin of its turn about y; w > 0: it is there
  corner: vec4f, // the field's low corner, in the statue's own metres; w its cell
  size: vec4f, // the field's size, in the statue's own metres
}
struct Ball {
  a: vec4f, // its middle at the frame's start; w its radius (0: there is none)
  b: vec4f, // and at the frame's end
}
struct Guide {
  a: vec4f, // where it leads to at the frame's start; w how firmly (0: let go)
  b: vec4f, // and at its end; w its reach on the sheet, in cells
  uv: vec4f, // the place on the sheet it holds, in cells
}
struct Params {
  nx: u32, ny: u32, subs: u32, hashMask: u32,
  h: f32, d: f32, g: f32, damp: f32,
  aStretch: f32, aShear: f32, aBend: f32, airQ: f32,
  airT: f32, mu: f32, rc: f32, muSelf: f32,
  soft: f32, maxV: f32, cell: f32, gap: f32,
  selfOn: u32, guides: u32, period: f32, floorY: f32,
  t0: f32, dt: f32, gust: f32, gustScale: f32,
  wind: vec4f, // the steady wind
  drift: vec4f,
  home: vec4f, // seconds to the lap's end at the frame's start, how hard it is steered home (the spring's rate is this over the time left), how long before the end the steering begins, how far back the start's own motion is believed; all 0: no steering
  homeX: vec4f, // how far along x the guides are from where the next lap starts them: at the frame's start, at its end; their speed there // how fast the gusts' own frame travels along x (a lap's length in a lap's time), 2 pi over a lap's time, how many times faster than that the gusts change
  bear: vec4f, // the whole sheet is borne along, faintly: the rate of the spring that draws it to its place (1/s), how much of its length and of its width that place leaves it (the rest is slack), how much of that rate the sheet's rear has lost (0: none)
  bearAt: vec4f, // the front edge's place along x at the frame's start and end; its middle's y and z
  bearEdge: vec4f, // the front edge's direction in y and z; the sheet's length and width, m
  ball: array<Ball, 3>,
  shape: array<Shape, 3>,
  guide: array<Guide, 8>,
}
struct Pass { kind: u32, color: u32, frac: f32, sub: u32 }

@group(0) @binding(0) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> old: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> tmp: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> slots: array<u32>;
@group(0) @binding(6) var<storage, read_write> nbr: array<u32>;
@group(0) @binding(7) var<uniform> P: Params;
@group(0) @binding(8) var<uniform> pass_: Pass;
@group(0) @binding(9) var outPos: texture_storage_2d<rgba32float, write>;
@group(0) @binding(10) var outNor: texture_storage_2d<rgba32float, write>;
@group(0) @binding(11) var field0: texture_3d<f32>;
@group(0) @binding(12) var field1: texture_3d<f32>;
@group(0) @binding(13) var fieldSampler: sampler;
@group(0) @binding(14) var startPos: texture_2d<f32>; // the state every lap starts from
@group(0) @binding(15) var startVel: texture_2d<f32>;
@group(0) @binding(16) var field2: texture_3d<f32>;

const K = 16u; // neighbours a particle keeps
const NONE = 0xffffffffu;

fn count() -> u32 { return P.nx * P.ny; }

fn normalOf(i: u32) -> vec3f {
  let x = i % P.nx;
  let y = i / P.nx;
  let l = old[select(i - 1u, i, x == 0u)].xyz;
  let r = old[select(i + 1u, i, x == P.nx - 1u)].xyz;
  let b = old[select(i - P.nx, i, y == 0u)].xyz;
  let t = old[select(i + P.nx, i, y == P.ny - 1u)].xyz;
  let c = cross(r - l, t - b);
  let len = length(c);
  return select(vec3f(0.0), c / len, len > 1e-12);
}

// the air's own motion at a place and time: each wave moves the air across the direction it varies in, so no
// air is made or lost
fn windAt(x: vec3f, t: f32) -> vec3f {
  // the gusts keep to a frame that goes along with the veil, and change a whole number of times a lap: so a lap
  // on, a row's repeat further, the air is the same
  let q = vec3f(x.x - P.drift.x * t, x.y, x.z) * P.gustScale;
  let s = t * P.drift.y * P.drift.z;
  var w = vec3f(sin(1.7 * q.y + 1.1 * q.z + 2.0 * s), sin(1.3 * q.z - 1.9 * q.x + 2.0 * s + 1.3), sin(1.5 * q.x + 0.9 * q.y - 3.0 * s + 4.1));
  w += 0.5 * vec3f(sin(3.1 * q.z - 2.3 * q.y - 4.0 * s + 0.7), sin(2.9 * q.x + 3.3 * q.z + 5.0 * s + 2.9), sin(3.7 * q.y - 2.6 * q.x + 3.0 * s + 5.3));
  w += 0.25 * vec3f(sin(6.3 * q.y + 5.1 * q.z + 7.0 * s + 3.3), sin(5.9 * q.z + 6.1 * q.x - 8.0 * s + 0.2), sin(6.7 * q.x - 5.3 * q.y + 6.0 * s + 1.9));
  return P.wind.xyz + w * P.gust;
}

// a particle's velocity after a substep on a spring to a moving place, damped so that it just does not swing; w
// its rate, 1/s. Worked out for the substep's end (implicit), so any rate is safe, and a very high one simply puts
// the particle on the place
fn drawn(x: vec3f, v: vec3f, place: vec3f, going: vec3f, w: f32) -> vec3f {
  let a = w * P.h;
  return (v + (place - x) * (w * a) + going * (2.0 * a)) / (1.0 + 2.0 * a + a * a);
}

@compute @workgroup_size(256)
fn predict(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= count()) { return; }
  let p = old[i];
  var v = vel[i].xyz * P.damp;
  // the air: a push against the face as the square of the speed it meets it with, a little along it
  let t = P.t0 + P.dt * pass_.frac;
  let nn = normalOf(i);
  let air = windAt(p.xyz, t); // @whole
  // let go (sim.ts swaps each line marked "whole" for the ones marked "letgo" after it when a page asks for it:
  // any change to this kernel's text, even one that does nothing, changes the last bits of the flight, and so in
  // time the flight). The sheet's rear half, the very end most, loses what holds it up: the wind (it is in the
  // statue's lee), the hold that bears it along; and it may fall faster. So it comes down, and the front drags it
  // over what is under it
  // @letgo let free = P.bear.w * (1.0 - smoothstep(0.25, 0.7, f32(i % P.nx) * P.d / P.bearEdge.z));
  // @letgo let air = windAt(p.xyz, t) * (1.0 - free * LEE);
  var rel = v - air;
  let vn = dot(rel, nn);
  rel -= nn * (vn * min(1.0, P.airQ * abs(vn) * P.h));
  let vt = rel - nn * dot(rel, nn);
  rel -= vt * min(1.0, P.airT * P.h);
  v = rel + air;
  v.y -= P.g * P.h; // @whole
  // @letgo v.y -= P.g * (1.0 + free * HEAVY) * P.h;
  let at = vec2f(f32(i % P.nx), f32(i / P.nx));
  // borne along: every particle is drawn, faintly, to its place in a sheet that trails flat behind the front edge,
  // as if on a slack spring with just enough damping not to swing (w its rate, 1/s). It is what keeps the veil
  // open and on its way; gravity, the wind and the stone do the rest
  if (P.bear.x > 0.0) {
    let u = at.x * P.d;
    let across = at.y * P.d - 0.5 * P.bearEdge.w;
    let lead = mix(P.bearAt.x, P.bearAt.y, pass_.frac);
    let place = vec3f(lead - (P.bearEdge.z - u) * P.bear.y, P.bearAt.z + across * P.bearEdge.x * P.bear.z, P.bearAt.w + across * P.bearEdge.y * P.bear.z);
    let going = vec3f((P.bearAt.y - P.bearAt.x) / P.dt, 0.0, 0.0);
    // (let go: the rear half holds less, the very end least. It falls, and the front drags it over what is under it)
    v = drawn(p.xyz, v, place, going, P.bear.x); // @whole
    // @letgo v = drawn(p.xyz, v, place, going, P.bear.x * (1.0 - free));
  }
  // coming home. The lap ends where the next begins, and the cloth does not get there by itself (it is chaos:
  // two laps from the same start end half a metre apart). So over the lap's last moments every particle is drawn
  // towards its place in the start, which is carried along with the guides until they are where the next lap
  // starts them, and moving as the start moves when that is near. The same damped spring, its rate as the
  // reciprocal of the time left: faint at first, and at the end the cloth is the start, moving as it moves.
  if (P.home.z > 0.0) {
    let left = max(P.home.x - P.dt * pass_.frac, 0.0);
    if (left < P.home.z) {
      let cell = vec2u(i % P.nx, i / P.nx);
      let c = textureLoad(startPos, cell, 0).xyz;
      let cv = textureLoad(startVel, cell, 0).xyz;
      let dx = mix(P.homeX.x, P.homeX.y, pass_.frac);
      let own = cv - vec3f(P.homeX.z, 0.0, 0.0); // the start's motion besides going along
      let trust = exp(-left / P.home.w);
      let goal = c + vec3f(dx, 0.0, 0.0) - own * (left * trust);
      let going = vec3f((P.homeX.y - P.homeX.x) / P.dt, 0.0, 0.0) + own * (trust * (1.0 - left / P.home.w));
      let on = smoothstep(0.0, 0.3, 1.0 - left / P.home.z);
      v = drawn(p.xyz, v, goal, going, on * P.home.y / max(left, 1e-5));
    }
  }
  let s = length(v);
  if (s > P.maxV) { v *= P.maxV / s; }
  var x = p.xyz + v * P.h;
  // the guides: each pinches the sheet round one place and leads it
  for (var k = 0u; k < P.guides; k++) {
    let G = P.guide[k];
    if (G.a.w <= 0.0) { continue; }
    let dm = at - G.uv.xy;
    let r2 = dot(dm, dm) / (G.b.w * G.b.w);
    if (r2 >= 1.0) { continue; }
    let w = G.a.w * (1.0 - r2) * (1.0 - r2);
    let goal = mix(G.a.xyz, G.b.xyz, pass_.frac);
    x += (goal - x) * (w / (1.0 + P.soft));
  }
  pos[i] = vec4f(x, p.w);
}

@compute @workgroup_size(256)
fn edges(@builtin(global_invocation_id) gid: vec3u) {
  let nx = P.nx;
  let ny = P.ny;
  let t = gid.x;
  if (t >= nx * ny / 2u) { return; }
  let kind = pass_.kind;
  let c = pass_.color;
  // kinds along x go row by row, kinds along y column by column
  let alongY = kind == 1u || kind == 5u;
  let per = select(nx, ny, alongY) / 2u; // springs of one colour in a line
  let line = t / per;
  let m = t % per;
  let len_ = select(nx, ny, alongY);
  var k: u32;
  var span = 1u;
  if (kind < 4u) {
    k = 2u * m + c;
  } else {
    k = 4u * (m / 2u) + 2u * c + (m % 2u);
    span = 2u;
  }
  if (k + span >= len_) { return; }
  var ia: u32;
  var ib: u32;
  var rest = P.d;
  var alpha = P.aStretch;
  switch kind {
    case 0u: { ia = line * nx + k; ib = ia + 1u; }
    case 1u: { ia = k * nx + line; ib = ia + nx; }
    case 2u: {
      if (line >= ny - 1u) { return; }
      ia = line * nx + k; ib = ia + nx + 1u; rest = P.d * 1.41421356; alpha = P.aShear;
    }
    case 3u: {
      if (line >= ny - 1u) { return; }
      ia = line * nx + k + 1u; ib = ia + nx - 1u; rest = P.d * 1.41421356; alpha = P.aShear;
    }
    case 4u: { ia = line * nx + k; ib = ia + 2u; rest = 2.0 * P.d; alpha = P.aBend; }
    default: { ia = k * nx + line; ib = ia + 2u * nx; rest = 2.0 * P.d; alpha = P.aBend; }
  }
  let pa = pos[ia];
  let pb = pos[ib];
  let w = pa.w + pb.w;
  if (w == 0.0) { return; }
  let dv = pa.xyz - pb.xyz;
  let len = length(dv);
  if (len < 1e-9) { return; }
  var C = len - rest;
  // a bend spring only resists folding (being pushed shorter), never pulls: the stretch springs do that
  if (kind >= 4u) { C = min(C, 0.0); }
  // compliance is given per unit of the particles' own inverse mass
  let dl = -C / (w * (1.0 + alpha));
  let corr = dv * (dl / len);
  pos[ia] = vec4f(pa.xyz + corr * pa.w, pa.w);
  pos[ib] = vec4f(pb.xyz - corr * pb.w, pb.w);
}

// ---- keeping off itself
fn cellOf(x: vec3f) -> vec3i { return vec3i(floor(x / P.cell)); }
// a cell's bucket: its column's (the cells above and below it) scattered by a hash, and the cell's height added,
// so the cells one above another are buckets one after another, and three of them are looked up as one
fn column(c: vec2i) -> u32 { return (u32(c.x) * 73856093u) ^ (u32(c.y) * 19349663u); }
fn bucket(c: vec3i) -> u32 { return (column(c.xy) + u32(c.z)) & P.hashMask; }

// a counting sort of the particles by bucket, so a bucket holds every particle that hashes there (none
// dropped, whatever the crowd) in one run of `slots`: slots[0, T) the start of each bucket within its block
// of 256, slots[T, T + T/256) where each block starts, slots[SORTED...) the particles in bucket order
fn blocks() -> u32 { return (P.hashMask + 1u) / 256u; }
fn sortedAt() -> u32 { return P.hashMask + 1u + blocks(); }
fn bucketStart(b: u32) -> u32 {
  if (b > P.hashMask) { return count(); }
  return slots[b] + slots[P.hashMask + 1u + b / 256u];
}

@compute @workgroup_size(256)
fn hashClear(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x <= P.hashMask) { atomicStore(&counts[gid.x], 0u); }
}

@compute @workgroup_size(256)
fn hashCount(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= count()) { return; }
  atomicAdd(&counts[bucket(cellOf(pos[i].xyz))], 1u);
}

var<workgroup> scan: array<u32, 256>;

// each block of 256 buckets: where each starts within the block, and the block's total
@compute @workgroup_size(256)
fn scanBlocks(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lid: u32, @builtin(workgroup_id) wid: vec3u) {
  let c = atomicLoad(&counts[gid.x]);
  scan[lid] = c;
  workgroupBarrier();
  for (var o = 1u; o < 256u; o <<= 1u) {
    var v = 0u;
    if (lid >= o) { v = scan[lid - o]; }
    workgroupBarrier();
    scan[lid] += v;
    workgroupBarrier();
  }
  slots[gid.x] = scan[lid] - c;
  if (lid == 255u) { slots[P.hashMask + 1u + wid.x] = scan[lid]; }
}

// one workgroup: the blocks' totals become where each block starts
@compute @workgroup_size(256)
fn scanSums(@builtin(local_invocation_index) lid: u32) {
  let nb = blocks();
  let per = (nb + 255u) / 256u;
  let base = P.hashMask + 1u;
  var sum = 0u;
  for (var k = 0u; k < per; k++) {
    let j = lid * per + k;
    if (j < nb) { sum += slots[base + j]; }
  }
  scan[lid] = sum;
  workgroupBarrier();
  for (var o = 1u; o < 256u; o <<= 1u) {
    var v = 0u;
    if (lid >= o) { v = scan[lid - o]; }
    workgroupBarrier();
    scan[lid] += v;
    workgroupBarrier();
  }
  var at = scan[lid] - sum;
  for (var k = 0u; k < per; k++) {
    let j = lid * per + k;
    if (j < nb) {
      let t = slots[base + j];
      slots[base + j] = at;
      at += t;
    }
  }
}

@compute @workgroup_size(256)
fn scatter(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= count()) { return; }
  let b = bucket(cellOf(pos[i].xyz));
  let k = atomicSub(&counts[b], 1u) - 1u;
  slots[sortedAt() + bucketStart(b) + k] = i;
}

// the particles within reach, leaving out those near on the sheet itself (the grid's own springs keep those).
// When more are in reach than the list holds, it keeps the nearest (ties by index), and lists them in order of
// index: so the list, and the sums over it, come out the same whatever order the hash was filled in, and every
// run of the same cloth is the same run
@compute @workgroup_size(256)
fn neighbours(@builtin(global_invocation_id) gid: vec3u) {
  let nx = P.nx;
  let i = gid.x;
  if (i >= count()) { return; }
  let x = pos[i].xyz;
  let c = cellOf(x);
  let gi = vec2f(f32(i % nx), f32(i / nx));
  let reach = P.cell * P.cell;
  let near = 2.0 * P.rc / P.d;
  var ids: array<u32, 16>;
  var ds: array<f32, 16>;
  var found = 0u;
  // the 27 cells round it, a column of three at a time: three buckets in a row, so one run of the sorted
  // particles (but where the table's end falls among the three: then each on its own)
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let lo = (column(c.xy + vec2i(dx, dy)) + u32(c.z - 1)) & P.hashMask;
      let whole = lo + 2u <= P.hashMask;
      let runs = select(3u, 1u, whole);
      for (var r = 0u; r < runs; r++) {
        let b = (lo + r) & P.hashMask;
        let s0 = bucketStart(b);
        let s1 = bucketStart(b + select(1u, 3u, whole));
        for (var s = s0; s < s1; s++) {
          let j = slots[sortedAt() + s];
          if (j == i) { continue; }
          // (most of them are too far: that is asked first, the place on the sheet, which costs a division, after)
          let e = pos[j].xyz - x;
          let d2 = dot(e, e);
          if (d2 > reach) { continue; }
          let gj = vec2f(f32(j % nx), f32(j / nx));
          if (length(gi - gj) <= near) { continue; }
          // a bucket can hold the same particle twice over (two cells hashed alike): keep it once
          var dup = false;
          for (var q = 0u; q < found; q++) { if (ids[q] == j) { dup = true; } }
          if (dup) { continue; }
          // insert by (distance, index); when full, the farthest drops off the end
          var at = found;
          if (found == K) {
            let lj = ids[K - 1u];
            if (d2 > ds[K - 1u] || (d2 == ds[K - 1u] && j > lj)) { continue; }
            at = K - 1u;
          } else {
            found++;
          }
          while (at > 0u && (ds[at - 1u] > d2 || (ds[at - 1u] == d2 && ids[at - 1u] > j))) {
            ids[at] = ids[at - 1u];
            ds[at] = ds[at - 1u];
            at--;
          }
          ids[at] = j;
          ds[at] = d2;
        }
      }
    }
  }
  // in order of index
  for (var a = 1u; a < found; a++) {
    let v = ids[a];
    var b = a;
    while (b > 0u && ids[b - 1u] > v) {
      ids[b] = ids[b - 1u];
      b--;
    }
    ids[b] = v;
  }
  for (var q = 0u; q < K; q++) { nbr[i * K + q] = select(NONE, ids[q], q < found); }
}

// Jacobi: each particle moves itself half the overlap with every neighbour, so the pair together closes it;
// friction takes out some of their sliding past each other, so stacked folds stay stacked
@compute @workgroup_size(256)
fn selfCollide(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= count()) { return; }
  let x = pos[i].xyz;
  if (P.selfOn == 0u) {
    tmp[i] = pos[i];
    return;
  }
  let mv = x - old[i].xyz;
  var corr = vec3f(0.0);
  var hits = 0.0;
  for (var q = 0u; q < K; q++) {
    let j = nbr[i * K + q];
    if (j == NONE) { break; }
    let xj = pos[j].xyz;
    let e = x - xj;
    let dist = length(e);
    if (dist >= P.rc || dist < 1e-9) { continue; }
    let nn = e / dist;
    let pen = P.rc - dist;
    corr += nn * (0.5 * pen);
    let rel = mv - (xj - old[j].xyz);
    let tang = rel - nn * dot(rel, nn);
    let tl = length(tang);
    if (tl > 1e-12) { corr -= tang * (0.5 * min(1.0, P.muSelf * pen / tl)); }
    hits += 1.0;
  }
  tmp[i] = vec4f(x + corr / max(1.0, hits * 0.5), pos[i].w);
}

// ---- the statues
fn fieldAt(s: u32, uvw: vec3f) -> f32 {
  if (s == 0u) { return textureSampleLevel(field0, fieldSampler, uvw, 0.0).x; }
  if (s == 1u) { return textureSampleLevel(field1, fieldSampler, uvw, 0.0).x; }
  return textureSampleLevel(field2, fieldSampler, uvw, 0.0).x;
}

// the way out of statue s (xyz) and how far outside its surface a place is (w), in the world's metres
fn statue(s: u32, x: vec3f) -> vec4f {
  let S = P.shape[s];
  var r = x - S.at.xyz;
  r.x -= P.period * round(r.x / P.period); // the row goes on for ever
  let cs = S.rot.x;
  let sn = S.rot.y;
  let l = vec3f(cs * r.x - sn * r.z, r.y, sn * r.x + cs * r.z) / S.at.w;
  let uvw = (l - S.corner.xyz) / S.size.xyz;
  let e = 0.5 * S.corner.w / S.size.xyz;
  if (any(uvw < 2.0 * e) || any(uvw > vec3f(1.0) - 2.0 * e)) { return vec4f(0.0, 1.0, 0.0, 1e3); }
  // four reads at the corners of a tetrahedron: their mean is the distance, their lean the way out
  let a = fieldAt(s, uvw + vec3f(e.x, -e.y, -e.z));
  let b = fieldAt(s, uvw + vec3f(-e.x, -e.y, e.z));
  let c = fieldAt(s, uvw + vec3f(-e.x, e.y, -e.z));
  let d = fieldAt(s, uvw + vec3f(e.x, e.y, e.z));
  let g = vec3f(a - b - c + d, -a - b + c + d, -a + b - c + d);
  let gl = length(g);
  if (gl < 1e-9) { return vec4f(0.0, 1.0, 0.0, 1e3); }
  let n = g / gl;
  return vec4f(cs * n.x + sn * n.z, n.y, -sn * n.x + cs * n.z, 0.25 * (a + b + c + d) * S.at.w);
}

// the statues and the floor, then the substep's velocities
@compute @workgroup_size(256)
fn collide(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= count()) { return; }
  let p = tmp[i];
  let o = old[i];
  var x = p.xyz;
  for (var s = 0u; s < 3u; s++) {
    if (P.shape[s].rot.w <= 0.0) { continue; }
    let f = statue(s, x);
    if (f.w < P.gap) {
      let pen = P.gap - f.w;
      x += f.xyz * pen;
      // friction against the stone, which is still
      let rel = x - o.xyz;
      let tang = rel - f.xyz * dot(rel, f.xyz);
      let tl = length(tang);
      if (tl > 1e-12) { x -= tang * min(1.0, P.mu * pen / tl); }
    }
  }
  // the balls: solid, on their own way whatever the cloth does (and, like the statues, there again every repeat of the row)
  let f1 = pass_.frac;
  let f0 = f1 - 1.0 / f32(P.subs);
  for (var k = 0u; k < 3u; k++) {
    let B = P.ball[k];
    if (B.a.w <= 0.0) { continue; }
    let c = mix(B.a.xyz, B.b.xyz, f1);
    var e = x - c;
    e.x -= P.period * round(e.x / P.period);
    let dist = length(e);
    let R = B.a.w + P.gap;
    if (dist < R && dist > 1e-9) {
      let nn = e / dist;
      let pen = R - dist;
      x += nn * pen;
      // friction against the ball's surface, which moved this substep
      let rel = (x - o.xyz) - (c - mix(B.a.xyz, B.b.xyz, f0));
      let tang = rel - nn * dot(rel, nn);
      let tl = length(tang);
      if (tl > 1e-12) { x -= tang * min(1.0, P.mu * pen / tl); }
    }
  }
  if (x.y < P.floorY + P.gap) {
    let pen = P.floorY + P.gap - x.y;
    x.y += pen;
    let tang = vec3f(x.x - o.x, 0.0, x.z - o.z);
    let tl = length(tang);
    if (tl > 1e-12) { x -= tang * min(1.0, P.mu * pen / tl); }
  }
  pos[i] = vec4f(x, p.w);
  old[i] = vec4f(x, p.w);
  vel[i] = vec4f((x - o.xyz) / P.h, 0.0);
}

// once a frame: positions with how taut the cloth is there (w), and normals with how hollow (w), for drawing
@compute @workgroup_size(256)
fn publish(@builtin(global_invocation_id) gid: vec3u) {
  let nx = P.nx;
  let ny = P.ny;
  let i = gid.x;
  if (i >= count()) { return; }
  let x = i % nx;
  let y = i / nx;
  let c = old[i].xyz;
  let l = old[select(i - 1u, i, x == 0u)].xyz;
  let r = old[select(i + 1u, i, x == nx - 1u)].xyz;
  let b = old[select(i - nx, i, y == 0u)].xyz;
  let t = old[select(i + nx, i, y == ny - 1u)].xyz;
  let cr = cross(r - l, t - b);
  let len = length(cr);
  let nn = select(vec3f(0.0, 0.0, 1.0), cr / len, len > 1e-12);
  // the Laplacian against the normal: > 0 where the cloth curls towards its normal side
  var lap = vec3f(0.0);
  var cnt = 0.0;
  if (x > 0u && x < nx - 1u) { lap += l + r - 2.0 * c; cnt += 1.0; }
  if (y > 0u && y < ny - 1u) { lap += b + t - 2.0 * c; cnt += 1.0; }
  let hollow = select(0.0, dot(lap, nn) / (cnt * P.d), cnt > 0.0);
  // how taut the cloth is here: its springs' mean length over their rest length, less 1 (the sweeps leave a
  // spring under pull a little long, so this goes with the pull; 0 where the cloth is slack)
  var along = 0.0;
  var ends = 0.0;
  if (x > 0u) { along += length(c - l); ends += 1.0; }
  if (x < nx - 1u) { along += length(r - c); ends += 1.0; }
  if (y > 0u) { along += length(c - b); ends += 1.0; }
  if (y < ny - 1u) { along += length(t - c); ends += 1.0; }
  textureStore(outPos, vec2u(x, y), vec4f(c, along / (ends * P.d) - 1.0));
  textureStore(outNor, vec2u(x, y), vec4f(nn, hollow));
}
