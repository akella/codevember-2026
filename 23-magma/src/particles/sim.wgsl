// Lava as particles: position based fluid (Macklin and Müller 2013) with small steps (2019), a viscosity that grows as a
// particle cools (Stony Brook 2017, XSPH smoothing towards the neighbours' velocity), heat that conducts between neighbours
// and is lost at the free surface, so a crust of cold, sticky, cohesive particles forms over a hot core.
// A particle's heat lives in pos2.w, its position in pos (what the step started from) and pos2 (what it is being solved to).

const TX = 512;
const TY = 870;
const CELL = 0.0125;
const GX = 80;
const GY = 136;
const GZ = 24;
const STR = 17u; // a count and 16 ids per grid cell
const PI = 3.14159265;

struct S {
  a: vec4f, // dt, gravity, spacing, kernel radius
  b: vec4f, // rest density, relaxation, cohesion, drag on the ground
  c: vec4f, // xsph hot, xsph cold, conduction, cooling
  d: vec4f, // damping, floor temperature, y below which a particle leaves, contact radius
  e: vec4f, // particles, temperature where it is cold, and where it is not, temperature below which a crust is laid
  f: vec4f, // life of a crust
}
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> pos2: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> vel2: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> lam: array<f32>;
@group(0) @binding(6) var<storage, read_write> grid: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> hgt: array<f32>;
@group(0) @binding(8) var<storage, read_write> mtl: array<vec4f>; // where on the ground the crust was laid: material coordinates, age

// ---- the rock ----
fn trunkX(y: f32) -> f32 { return 0.5 + 0.05 * sin(2.3 * y + 0.5); }
fn spread(y: f32) -> f32 { return 0.235 * smoothstep(0.9, 1.55, y); }
fn halfW(y: f32) -> f32 { return 0.075 + 0.06 * (1.0 - smoothstep(0.7, 1.1, y)) + 0.012 * sin(5.0 * y); }
fn terrain(p: vec2f) -> f32 {
  let y = p.y;
  var z = 0.17 * y;
  let xt = trunkX(y);
  let sp = spread(y);
  let w = halfW(y);
  let d = min(abs(p.x - (xt - sp)), abs(p.x - (xt + sp))) / w;
  z += 0.085 * smoothstep(0.7, 1.3, d);
  z -= 0.014 * clamp(1.0 - d * d, 0.0, 1.0);
  z += 0.06 * smoothstep(1.3, 4.0, d);
  z += 0.018 * (fbm(p * 5.0) - 0.5) + 0.004 * (fbm(p * 16.0) - 0.5);
  return z;
}
@compute @workgroup_size(8, 8)
fn terrainInit(@builtin(global_invocation_id) g: vec3u) {
  if (g.x < u32(TX) && g.y < u32(TY)) {
    hgt[g.y * u32(TX) + g.x] = terrain((vec2f(g.xy) + 0.5) / f32(TX));
  }
}
fn hAtI(i: i32, j: i32) -> f32 {
  return hgt[u32(clamp(j, 0, TY - 1)) * u32(TX) + u32(clamp(i, 0, TX - 1))];
}
fn hAt(p: vec2f) -> f32 {
  let g = p * f32(TX) - 0.5;
  let i = i32(floor(g.x));
  let j = i32(floor(g.y));
  let f = g - floor(g);
  return mix(mix(hAtI(i, j), hAtI(i + 1, j), f.x), mix(hAtI(i, j + 1), hAtI(i + 1, j + 1), f.x), f.y);
}

// ---- kernels ----
fn poly6(d2: f32) -> f32 {
  let h = s.a.w;
  let k = 315.0 / (64.0 * PI * pow(h, 9.0));
  let t = h * h - d2;
  return k * t * t * t;
}
fn spiky(r: vec3f, d: f32) -> vec3f {
  let h = s.a.w;
  let k = -45.0 / (PI * pow(h, 6.0));
  return r * (k * (h - d) * (h - d) / max(d, 1e-6));
}
fn coldness(T: f32) -> f32 { return 1.0 - smoothstep(s.e.y, s.e.z, T); }

fn cellOf(x: vec3f) -> vec3i {
  return vec3i(floor(vec3f(x.x, x.y, x.z - 0.17 * x.y + 0.05) / CELL));
}
fn cellOk(c: vec3i) -> bool {
  return c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < GX && c.y < GY && c.z < GZ;
}
fn cellBase(c: vec3i) -> u32 {
  return u32((c.z * GY + c.y) * GX + c.x) * STR;
}

@compute @workgroup_size(64)
fn gridClear(@builtin(global_invocation_id) g: vec3u) {
  if (g.x < u32(GX * GY * GZ)) { atomicStore(&grid[g.x * STR], 0u); }
}

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let p = pos[i];
  if (p.x < -5.0) { return; }
  let dt = s.a.x;
  var v = vel[i].xyz;
  v += vec3f(0.0, 0.0, -s.a.y) * dt;
  v *= exp(-s.d.x * dt);
  let x = p.xyz + v * dt;
  if (x.y < s.d.z || any(x != x)) {
    pos[i] = vec4f(-10.0, 0.0, 0.0, 0.0);
    pos2[i] = vec4f(-10.0, 0.0, 0.0, 0.0);
    return;
  }
  pos2[i] = vec4f(x, pos2[i].w);
  vel[i] = vec4f(v, vel[i].w);
  let c = cellOf(x);
  if (cellOk(c)) {
    let base = cellBase(c);
    let slot = atomicAdd(&grid[base], 1u);
    if (slot < 16u) { atomicStore(&grid[base + 1u + slot], i); }
  }
}

@compute @workgroup_size(64)
fn lambda(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let pi = pos2[i];
  if (pi.x < -5.0) { return; }
  let h2 = s.a.w * s.a.w;
  let cc = cellOf(pi.xyz);
  var rho = 0.0;
  var gi = vec3f(0.0);
  var sg = 0.0;
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let c = cc + vec3i(dx, dy, dz);
        if (!cellOk(c)) { continue; }
        let base = cellBase(c);
        let n = min(atomicLoad(&grid[base]), 16u);
        for (var k = 0u; k < n; k++) {
          let j = atomicLoad(&grid[base + 1u + k]);
          let r = pi.xyz - pos2[j].xyz;
          let d2 = dot(r, r);
          if (d2 < h2) {
            rho += poly6(d2);
            if (j != i) {
              let gw = spiky(r, sqrt(d2)) / s.b.x;
              gi += gw;
              sg += dot(gw, gw);
            }
          }
        }
      }
    }
  }
  sg += dot(gi, gi);
  let C = max(rho / s.b.x - 1.0, 0.0);
  lam[i] = -C / (sg + s.b.y);
}

@compute @workgroup_size(64)
fn delta(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let pi = pos2[i];
  if (pi.x < -5.0) { return; }
  let h2 = s.a.w * s.a.w;
  let li = lam[i];
  let ci = coldness(pi.w);
  let sp = s.a.z;
  let cc = cellOf(pi.xyz);
  var dx3 = vec3f(0.0);
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let c = cc + vec3i(dx, dy, dz);
        if (!cellOk(c)) { continue; }
        let base = cellBase(c);
        let n = min(atomicLoad(&grid[base]), 16u);
        for (var k = 0u; k < n; k++) {
          let j = atomicLoad(&grid[base + 1u + k]);
          if (j == i) { continue; }
          let pj = pos2[j];
          var r = pi.xyz - pj.xyz;
          var d2 = dot(r, r);
          if (d2 >= h2) { continue; }
          if (d2 < 1e-12) {
            // coincident: nudge apart along a direction from the pair
            r = normalize(vec3f(f32(i % 7u) - 3.0, f32(j % 5u) - 2.0, f32((i + j) % 3u) - 1.0) + 0.01) * 1e-4;
            d2 = dot(r, r);
          }
          let d = sqrt(d2);
          dx3 += (li + lam[j]) * spiky(r, d) / s.b.x;
          // cold crust holds together: a pull back towards the rest spacing, where the two are cold
          if (d > sp * 1.02 && d < sp * 1.7) {
            let cold = min(ci, coldness(pj.w));
            dx3 -= (r / d) * (s.b.z * cold * (d - sp) * 0.5);
          }
        }
      }
    }
  }
  vel2[i] = vec4f(dx3, 0.0);
}

@compute @workgroup_size(64)
fn apply(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let p = pos2[i];
  if (p.x < -5.0) { return; }
  let sp = s.a.z;
  var x = p.xyz + clamp(vel2[i].xyz, vec3f(-0.5 * sp), vec3f(0.5 * sp));
  // the rock
  let e = 0.002;
  let h = hAt(x.xy);
  let n = normalize(vec3f(-(hAt(x.xy + vec2f(e, 0.0)) - hAt(x.xy - vec2f(e, 0.0))) / (2.0 * e), -(hAt(x.xy + vec2f(0.0, e)) - hAt(x.xy - vec2f(0.0, e))) / (2.0 * e), 1.0));
  let dist = dot(x - vec3f(x.xy, h), n);
  if (dist < s.d.w) { x += n * (s.d.w - dist); }
  pos2[i] = vec4f(x, p.w);
}

@compute @workgroup_size(64)
fn finalize(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let p = pos2[i];
  if (p.x < -5.0) { return; }
  var v = (p.xyz - pos[i].xyz) / s.a.x;
  pos[i] = vec4f(p.xyz, 0.0);
  // sticking to the rock: the closer, and the colder, the more
  let e = 0.002;
  let h = hAt(p.xy);
  let n = normalize(vec3f(-(hAt(p.xy + vec2f(e, 0.0)) - hAt(p.xy - vec2f(e, 0.0))) / (2.0 * e), -(hAt(p.xy + vec2f(0.0, e)) - hAt(p.xy - vec2f(0.0, e))) / (2.0 * e), 1.0));
  let dist = dot(p.xyz - vec3f(p.xy, h), n);
  let near = 1.0 - smoothstep(s.a.z * 0.8, s.a.z * 3.0, dist);
  let vn = n * dot(v, n);
  let vt = (v - vn) * exp(-s.b.w * near * (1.0 + 2.0 * coldness(p.w)) * s.a.x);
  v = vn + vt;
  vel2[i] = vec4f(v, 0.0);
}

// the stretch of the crust's coordinates against the ground, from the neighbours that are crust: too sheared to be a plate any more
fn strained(A: vec4f, B: vec4f) -> bool {
  let det = B.x * B.w - B.y * B.z;
  if (abs(det) < 1e-18) { return false; }
  // J = A B^-1
  let J = vec4f(A.x * B.w - A.y * B.z, -A.x * B.y + A.y * B.x, A.z * B.w - A.w * B.z, -A.z * B.y + A.w * B.x) / det;
  let f = sqrt(dot(J, J));
  let dj = abs(J.x * J.w - J.y * J.z);
  return f > s.f.y || dj < s.f.z;
}

// viscosity, heat
@compute @workgroup_size(64)
fn visc(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u32(s.e.x)) { return; }
  let pi = pos[i];
  if (pi.x < -5.0) { return; }
  let T = pos2[i].w;
  let vi = vel2[i].xyz;
  let h2 = s.a.w * s.a.w;
  let cc = cellOf(pi.xyz);
  var rho = poly6(0.0);
  var ws = 0.0;
  var vs = vec3f(0.0);
  var ts = 0.0;
  var os = vec2f(0.0);
  var ow = 0.0;
  var jA = vec4f(0.0); // sum of w dm (x) dx, over frozen neighbours (xx, xy, yx, yy)
  var jB = vec4f(0.0); // and of w dx (x) dx
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let c = cc + vec3i(dx, dy, dz);
        if (!cellOk(c)) { continue; }
        let base = cellBase(c);
        let n = min(atomicLoad(&grid[base]), 16u);
        for (var k = 0u; k < n; k++) {
          let j = atomicLoad(&grid[base + 1u + k]);
          if (j == i) { continue; }
          let r = pi.xyz - pos[j].xyz;
          let d2 = dot(r, r);
          if (d2 < h2) {
            let w = poly6(d2);
            rho += w;
            ws += w;
            vs += vel2[j].xyz * w;
            ts += pos2[j].w * w;
            let mj = mtl[j];
            if (mj.w > 0.5) {
              os += (mj.xy - pos[j].xy) * w;
              ow += w;
              let dxy = pos[j].xy - pi.xy;
              let dmm = mj.xy - mtl[i].xy;
              jA += w * vec4f(dmm.x * dxy.x, dmm.x * dxy.y, dmm.y * dxy.x, dmm.y * dxy.y);
              jB += w * vec4f(dxy.x * dxy.x, dxy.x * dxy.y, dxy.y * dxy.x, dxy.y * dxy.y);
            }
          }
        }
      }
    }
  }
  var vn = vi;
  var Tn = T;
  if (ws > 0.0) {
    let c = mix(s.c.x, s.c.y, coldness(T));
    vn = vi + c * (vs / ws - vi);
    Tn = T + s.c.z * (ts / ws - T);
  }
  // heat is lost where the particle has nothing above it
  let expo = clamp((1.0 - rho / s.b.x) * 2.2, 0.0, 1.0);
  Tn -= s.c.w * s.a.x * (0.04 + expo) * (Tn - s.d.y);
  // lava with no crust has no coordinates of its own (it is where it is). When it cools it takes on the offset of the crust
  // beside it, so the coordinates are a smooth field across the front where the crust grows, and are carried as they were from then on
  // (a crust, once laid, stays until the particle is hot again)
  var m = mtl[i];
  if (m.w < 0.5) {
    if (Tn < s.e.w) {
      m = vec4f(pi.xy + select(vec2f(0.0), os / ow, ow > 0.0), 0.0, 1.0);
    } else {
      m = vec4f(pi.xy, 0.0, 0.0);
    }
  } else if (Tn > s.e.w + 0.25) {
    m = vec4f(pi.xy, 0.0, 0.0);
  } else if (m.z > s.f.x || strained(jA, jB)) {
    // the crust has lived its life: it breaks and the core shows
    m = vec4f(pi.xy, 0.0, 0.0);
    Tn = max(Tn, s.e.w + 0.3);
  } else {
    m.z += s.a.x;
  }
  mtl[i] = m;
  vel[i] = vec4f(vn, rho / s.b.x);
  pos2[i] = vec4f(pos2[i].xyz, max(Tn, s.d.y));
}
