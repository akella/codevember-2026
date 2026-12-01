// Boussinesq convection in vorticity / stream-function form, 2D, on a node grid of NX x NY cells with free-slip walls:
//   dw/dt + u.grad(w) = nu lap(w) + B dT/dx     (w = 0 on the walls)
//   lap(psi) = -w                               (psi = 0 on the walls),  u = dpsi/dy, v = -dpsi/dx,
// the Poisson problem solved by one multigrid V-cycle per step, warm started from the last. The flow is exactly divergence
// free whatever the solver leaves. No-slip walls by Thom's formula (they stop the big 2D "wind" that shreds the plumes).
// Temperature and three passive fields live on a grid R times finer (RGBA: T, streak dye, coarse dye, solid fraction)
// and are carried by MacCormack advection with clamping, so stems and curtains stay thin and fold. The floor heats a thin
// layer above it (hotter at a few vents that flare up and die down, each flare a new mushroom plume), the roof chills
// the layer under it, which crusts over and drips cold curtains.
// Prefixed in index.ts with: const NX, NY, R (fine texels per cell), FX, FY.

// ---- multigrid on node grids, Dirichlet zero on the border; all levels of a field in one buffer ----
struct L {
  nx: u32,
  ny: u32,
  off: u32,
  color: u32,
  cnx: u32,
  cny: u32,
  coff: u32,
  h2: f32,
}
@group(0) @binding(0) var<uniform> lv: L;
@group(0) @binding(1) var<storage, read_write> phi: array<f32>;
@group(0) @binding(2) var<storage, read_write> rhs: array<f32>;
@group(0) @binding(3) var<storage, read_write> res: array<f32>;

fn at(i: u32, j: u32) -> u32 {
  return lv.off + j * (lv.nx + 1u) + i;
}
fn atc(i: u32, j: u32) -> u32 {
  return lv.coff + j * (lv.cnx + 1u) + i;
}

@compute @workgroup_size(8, 8)
fn mgSmooth(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  let j = g.y;
  if (i < 1u || j < 1u || i >= lv.nx || j >= lv.ny || ((i + j) & 1u) != lv.color) { return; }
  let s = phi[at(i - 1u, j)] + phi[at(i + 1u, j)] + phi[at(i, j - 1u)] + phi[at(i, j + 1u)];
  phi[at(i, j)] = (s - lv.h2 * rhs[at(i, j)]) * 0.25;
}

@compute @workgroup_size(8, 8)
fn mgResid(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  let j = g.y;
  if (i > lv.nx || j > lv.ny) { return; }
  if (i < 1u || j < 1u || i >= lv.nx || j >= lv.ny) {
    res[at(i, j)] = 0.0;
    return;
  }
  let s = phi[at(i - 1u, j)] + phi[at(i + 1u, j)] + phi[at(i, j - 1u)] + phi[at(i, j + 1u)] - 4.0 * phi[at(i, j)];
  res[at(i, j)] = rhs[at(i, j)] - s / lv.h2;
}

// over the coarse nodes: full weighting of the fine residual, and a zero start for the correction
@compute @workgroup_size(8, 8)
fn mgRestrict(@builtin(global_invocation_id) g: vec3u) {
  let I = g.x;
  let J = g.y;
  if (I > lv.cnx || J > lv.cny) { return; }
  phi[atc(I, J)] = 0.0;
  if (I < 1u || J < 1u || I >= lv.cnx || J >= lv.cny) {
    rhs[atc(I, J)] = 0.0;
    return;
  }
  let i = 2u * I;
  let j = 2u * J;
  let c = res[at(i, j)];
  let e = res[at(i - 1u, j)] + res[at(i + 1u, j)] + res[at(i, j - 1u)] + res[at(i, j + 1u)];
  let d = res[at(i - 1u, j - 1u)] + res[at(i + 1u, j - 1u)] + res[at(i - 1u, j + 1u)] + res[at(i + 1u, j + 1u)];
  rhs[atc(I, J)] = (4.0 * c + 2.0 * e + d) / 16.0;
}

// over the fine nodes: add the coarse correction, bilinear
@compute @workgroup_size(8, 8)
fn mgProlong(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  let j = g.y;
  if (i < 1u || j < 1u || i >= lv.nx || j >= lv.ny) { return; }
  let I0 = i / 2u;
  let J0 = j / 2u;
  let I1 = min(I0 + (i & 1u), lv.cnx);
  let J1 = min(J0 + (j & 1u), lv.cny);
  let v = 0.25 * (phi[atc(I0, J0)] + phi[atc(I1, J0)] + phi[atc(I0, J1)] + phi[atc(I1, J1)]);
  phi[at(i, j)] += v;
}

// ---- the fields ----
struct S {
  a: vec4f, // buoyancy B, dt, diffusion per step in fine texels, time
  b: vec4f, // bottom noise amplitude, bottom noise per width, solidify rate, melt rate
  c: vec4f, // solidus, melt temperature, dye injection rate, crust relax
  d: vec4f, // crust temperature, crust max (fine texels), seed, viscosity (cells^2 per unit time)
  e: vec4f, // roof temperature, floor temperature, hot spot excess, cooling rate (toward the roof's)
  f: vec4f, // heating rate of the floor layer, cooling rate of the roof layer, their thickness, no slip
}
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var fA: texture_2d<f32>;
@group(0) @binding(2) var fB: texture_2d<f32>;
@group(0) @binding(3) var fOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var vel: texture_2d<f32>;
@group(0) @binding(5) var velOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(6) var samp: sampler;
@group(0) @binding(7) var<storage, read_write> fRhs: array<f32>;
@group(0) @binding(8) var<storage, read> psi: array<f32>;
@group(0) @binding(9) var<storage, read_write> crust: array<vec4f>;

fn h11(x: f32) -> f32 {
  return fract(sin(x * 127.1 + 311.7) * 43758.5453);
}
fn n11(x: f32) -> f32 {
  let i = floor(x);
  let f = fract(x);
  return mix(h11(i), h11(i + 1.0), f * f * (3.0 - 2.0 * f));
}
fn n21(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = h11(i.x + i.y * 57.0);
  let b = h11(i.x + 1.0 + i.y * 57.0);
  let c = h11(i.x + (i.y + 1.0) * 57.0);
  let d = h11(i.x + 1.0 + (i.y + 1.0) * 57.0);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

// the field at a point in cell units (0..NX, 0..NY)
fn fieldAt(t: texture_2d<f32>, p: vec2f) -> vec4f {
  return textureSampleLevel(t, samp, p / vec2f(f32(NX), f32(NY)), 0.0);
}
fn velAt(p: vec2f) -> vec2f {
  return textureSampleLevel(vel, samp, (p + 0.5) / vec2f(f32(NX + 1), f32(NY + 1)), 0.0).xy;
}
fn fineP(g: vec2u) -> vec2f {
  return (vec2f(g) + 0.5) / f32(R);
}

@compute @workgroup_size(8, 8)
fn kInit(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX || g.y >= FY) { return; }
  let p = fineP(g.xy);
  let y = p.y / f32(NY);
  let n = n21(p * 0.08 + s.d.z) - 0.5 + 0.5 * (n21(p * 0.25 + 3.0) - 0.5);
  let T = clamp(0.48 + 0.02 * n, 0.0, 1.0);
  textureStore(fOut, g.xy, vec4f(T, n21(p * 0.6), n21(p * 0.1 + 7.0), 0.0));
}

fn depart(p: vec2f, dt: f32) -> vec2f {
  let p1 = p - 0.5 * dt * velAt(p);
  return p - dt * velAt(p1);
}

// the buoyancy torque at every vorticity node: T averaged over the cell around the node, its x difference
fn tAvg(i: f32, j: f32) -> f32 {
  // nine bilinear taps on texel corners, each the mean of 2x2 fine texels: about one cell
  let c = vec2f(i, j) * f32(R);
  let inv = 1.0 / vec2f(f32(FX), f32(FY));
  let st = f32(R) / 3.0;
  var t = 0.0;
  for (var k = 0; k < 9; k++) {
    let o = vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0) * st;
    t += textureSampleLevel(fA, samp, (c + round(o)) * inv, 0.0).x;
  }
  return t / 9.0;
}
fn ps(i: i32, j: i32) -> f32 {
  // odd across the free-slip walls
  var sg = 1.0;
  var a = i;
  var b = j;
  if (a < 0) { a = -a; sg = -sg; }
  if (a > i32(NX)) { a = 2 * i32(NX) - a; sg = -sg; }
  if (b < 0) { b = -b; sg = -sg; }
  if (b > i32(NY)) { b = 2 * i32(NY) - b; sg = -sg; }
  return sg * psi[u32(b) * (NX + 1u) + u32(a)];
}
@group(0) @binding(10) var wIn: texture_2d<f32>;
@group(0) @binding(11) var wOut: texture_storage_2d<r32float, write>;
// vorticity: carried by the flow (semi-Lagrangian, on the nodes), spread by viscosity, spun up by sideways temperature
// differences; zero on the free-slip walls. Also leaves -w as the right side of the stream-function problem.
@compute @workgroup_size(8, 8)
fn kOmega(@builtin(global_invocation_id) g: vec3u) {
  if (g.x > NX || g.y > NY) { return; }
  let id = g.y * (NX + 1u) + g.x;
  if (g.x < 1u || g.y < 1u || g.x >= NX || g.y >= NY) {
    // walls: free slip holds w = 0; no slip gets the wall vorticity from the stream function next to it (Thom)
    var wb = 0.0;
    let x = i32(g.x);
    let y = i32(g.y);
    if (s.f.w > 0.5) {
      if (g.x == 0u && y > 0 && y < i32(NY)) { wb = -2.0 * ps(1, y); }
      if (g.x == NX && y > 0 && y < i32(NY)) { wb = -2.0 * ps(i32(NX) - 1, y); }
      if (g.y == 0u && x > 0 && x < i32(NX)) { wb = -2.0 * ps(x, 1); }
      if (g.y == NY && x > 0 && x < i32(NX)) { wb = -2.0 * ps(x, i32(NY) - 1); }
    }
    fRhs[id] = 0.0;
    textureStore(wOut, g.xy, vec4f(wb, 0.0, 0.0, 0.0));
    return;
  }
  let c = vec2i(g.xy);
  let p = vec2f(g.xy);
  let dt = s.a.y;
  let pd = depart(p, dt);
  // viscosity acts on the parcel where it came from (a Laplacian at the arrival point would be of something else)
  let isz = 1.0 / vec2f(f32(NX + 1), f32(NY + 1));
  let wa = textureSampleLevel(wIn, samp, (pd + 0.5) * isz, 0.0).x;
  let lap = textureSampleLevel(wIn, samp, (pd + vec2f(1.5, 0.5)) * isz, 0.0).x + textureSampleLevel(wIn, samp, (pd + vec2f(-0.5, 0.5)) * isz, 0.0).x
    + textureSampleLevel(wIn, samp, (pd + vec2f(0.5, 1.5)) * isz, 0.0).x + textureSampleLevel(wIn, samp, (pd + vec2f(0.5, -0.5)) * isz, 0.0).x - 4.0 * wa;
  let i = f32(g.x);
  let j = f32(g.y);
  let dTdx = (tAvg(i + 1.0, j) - tAvg(i - 1.0, j)) * 0.5;
  let w = wa + dt * (s.d.w * lap + s.a.x * dTdx);
  textureStore(wOut, g.xy, vec4f(w, 0.0, 0.0, 0.0));
  fRhs[id] = -w;
}

@compute @workgroup_size(8, 8)
fn kVel(@builtin(global_invocation_id) g: vec3u) {
  if (g.x > NX || g.y > NY) { return; }
  let i = i32(g.x);
  let j = i32(g.y);
  var u = (ps(i, j + 1) - ps(i, j - 1)) * 0.5;
  var v = -(ps(i + 1, j) - ps(i - 1, j)) * 0.5;
  if (s.f.w > 0.5 && (g.x == 0u || g.y == 0u || g.x == NX || g.y == NY)) {
    u = 0.0;
    v = 0.0;
  }
  textureStore(velOut, g.xy, vec4f(u, v, 0.0, 0.0));
}

@compute @workgroup_size(8, 8)
fn kAdvF(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX || g.y >= FY) { return; }
  let p = fineP(g.xy);
  textureStore(fOut, g.xy, fieldAt(fA, depart(p, s.a.y)));
}
@compute @workgroup_size(8, 8)
fn kAdvB(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX || g.y >= FY) { return; }
  let p = fineP(g.xy);
  let dt = s.a.y;
  let fwd = textureLoad(fB, g.xy, 0);
  let p1 = p + 0.5 * dt * velAt(p);
  let back = fieldAt(fB, p + dt * velAt(p1));
  let orig = textureLoad(fA, g.xy, 0);
  var v = fwd + 0.5 * (orig - back);
  // clamp to what the four texels around the departure point hold
  let q = depart(p, dt) * f32(R) - 0.5;
  let b = vec2i(floor(q));
  let hi = vec2i(i32(FX) - 1, i32(FY) - 1);
  let t0 = textureLoad(fA, clamp(b, vec2i(0), hi), 0);
  let t1 = textureLoad(fA, clamp(b + vec2i(1, 0), vec2i(0), hi), 0);
  let t2 = textureLoad(fA, clamp(b + vec2i(0, 1), vec2i(0), hi), 0);
  let t3 = textureLoad(fA, clamp(b + vec2i(1, 1), vec2i(0), hi), 0);
  v = clamp(v, min(min(t0, t1), min(t2, t3)), max(max(t0, t1), max(t2, t3)));
  textureStore(fOut, g.xy, v);
}

// heat conducts (and comes in through the floor, out through the roof); dyes are picked up in the boundary layers;
// the roof's cold skin turns solid, and solid bits carried down melt again where it is hot
@compute @workgroup_size(8, 8)
fn kDiff(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX || g.y >= FY) { return; }
  let c = vec2i(g.xy);
  let hi = vec2i(i32(FX) - 1, i32(FY) - 1);
  let f = textureLoad(fA, c, 0);
  let tl = textureLoad(fA, clamp(c - vec2i(1, 0), vec2i(0), hi), 0).x;
  let tr = textureLoad(fA, clamp(c + vec2i(1, 0), vec2i(0), hi), 0).x;
  let x = (f32(g.x) + 0.5) / f32(FX);
  let t = s.a.w;
  // the floor is hot, unevenly, and the unevenness drifts
  let nb = n11(x * s.b.y + t * 0.004) * 0.65 + n11(x * s.b.y * 3.1 - t * 0.011 + 5.0) * 0.35;
  // and hot spots: a few vents that wander along the floor and flare up and die down, each flare a new plume
  var spot = 0.0;
  for (var k = 0; k < 5; k++) {
    let fk = f32(k);
    let per = 900.0 + 500.0 * h11(fk * 3.7);
    let ph = t / per + h11(fk * 9.1);
    let cyc = floor(ph);
    let xs = fract(h11(fk * 5.3 + cyc * 1.7) + 0.1 * sin(t * 0.0013 + fk));
    let on = smoothstep(0.0, 0.15, fract(ph)) * smoothstep(0.7, 0.4, fract(ph));
    let wdt = 0.025 + 0.03 * h11(fk + cyc * 3.1);
    spot = max(spot, on * exp(-pow((x - xs) / wdt, 2.0)));
  }
  let Tb = s.e.y + s.b.x * (nb - 0.5) * 2.0 + s.e.z * spot;
  var td = Tb;
  if (g.y > 0u) { td = textureLoad(fA, c - vec2i(0, 1), 0).x; }
  var tu = s.e.x;
  if (g.y + 1u < FY) { tu = textureLoad(fA, c + vec2i(0, 1), 0).x; }
  var T = f.x + s.a.z * (tl + tr + td + tu - 4.0 * f.x);
  // the melt loses heat all through (to the walls of the chamber we do not draw), so it sinks again once it has spread
  T -= s.e.w * (T - s.e.x);
  let yy = (f32(g.y) + 0.5) / f32(FY);
  // a hot plate under the floor and a cold lid: the layers next to them are pulled toward their temperatures quickly
  // (conduction alone at this resolution would take far too long to build the boundary layers)
  T += s.f.x * exp(-yy / s.f.z) * (Tb - T);
  T += s.f.y * exp(-(1.0 - yy) / s.f.z) * (s.e.x - T);
  var d = f.y;
  var d2 = f.z;
  var sol = f.w;
  let y = (f32(g.y) + 0.5) / f32(FY);
  // dyes: thin streaks laid in where fluid skims the floor and the roof
  let band = exp(-y * 160.0) + exp(-(1.0 - y) * 110.0);
  let inj = clamp(s.c.z * band, 0.0, 1.0);
  let nd = smoothstep(0.35, 0.65, n21(vec2f(x * 110.0, t * 0.03)) * 0.6 + n21(vec2f(x * 330.0 + 3.0, t * 0.07)) * 0.4);
  let nd2 = n21(vec2f(x * 14.0 - 9.0, t * 0.02));
  d = mix(d, nd, inj);
  d2 = mix(d2, nd2, inj);
  // the cold roof skin solidifies
  let roof = smoothstep(0.93, 0.995, y);
  sol += s.b.z * roof * smoothstep(s.c.x + 0.05, s.c.x - 0.05, T) * (1.0 - sol);
  sol -= s.b.w * max(T - s.c.y, 0.0) * sol;
  textureStore(fOut, g.xy, vec4f(clamp(T, -0.2, 1.4), d, d2, clamp(sol, 0.0, 1.0)));
}

// ---- the crust along the roof, one entry per fine column: material coordinate, thickness, heat under it, spreading ----
@compute @workgroup_size(64)
fn kCrust(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX) { return; }
  let i = g.x;
  let xc = (f32(i) + 0.5) / f32(R);
  let yS = f32(NY) - 0.5;
  let us = velAt(vec2f(xc, yS)).x;
  // where the material came from along the roof, in fine texels
  let xd = clamp(f32(i) + 0.5 - us * s.a.y * f32(R), 0.5, f32(FX) - 0.5) - 0.5;
  let k = u32(floor(xd));
  let fr = xd - f32(k);
  let a = crust[min(k, FX - 1u)];
  let b = crust[min(k + 1u, FX - 1u)];
  var c = mix(a, b, fr);
  // the cold skin: how far down from the roof the melt stays below the crust temperature
  var depth = 0.0;
  var tb = 1.0;
  for (var m = 0; m < 24; m++) {
    let yy = f32(FY) - 0.5 - f32(m) * s.d.y / 24.0;
    let T = textureLoad(fA, vec2u(i, u32(max(yy, 0.0))), 0).x;
    if (T < s.d.x) { depth = f32(m + 1) * s.d.y / 24.0; } else { tb = T; break; }
  }
  if (depth >= s.d.y) { tb = textureLoad(fA, vec2u(i, FY - 1u - u32(s.d.y)), 0).x; }
  let ul = velAt(vec2f(xc - 0.5, yS)).x;
  let ur = velAt(vec2f(xc + 0.5, yS)).x;
  let div = (ur - ul);
  c.x = mix(c.x, f32(i), 0.0015);
  c.y = mix(c.y, depth, s.c.w);
  c.z = mix(c.z, tb, 0.1);
  c.w = mix(c.w, div, 0.05);
  crust[FX + i] = c;
}
@compute @workgroup_size(64)
fn kCrustCopy(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX) { return; }
  crust[g.x] = crust[FX + g.x];
}
@compute @workgroup_size(64)
fn kCrustInit(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= FX) { return; }
  crust[g.x] = vec4f(f32(g.x), 0.0, 0.5, 0.0);
  crust[FX + g.x] = crust[g.x];
}
