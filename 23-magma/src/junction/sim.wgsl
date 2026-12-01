// Two lava flows meeting in a rock channel.
//
// The flow is the first take's: a thin viscous layer, drag growing as it cools, forward-backward steps (sim grid).
// The crust is new: plates are the cells of a Voronoi diagram of seeds that the flow carries along. Where the surface is
// pulled apart the seeds spread, a cell is left empty and a new seed (a new crack) is born in it; where it is pushed
// together the seeds crowd and some die (a crack closes). Plates deform with the flow, and the pattern renews itself
// as it goes, with no clock and no labels to stretch for ever.
// What the flow does to the surface comes from the velocity gradient: its stretching rate tears the crust (age back to
// nothing, hot lava shows), its squeezing folds the crust into ropes.

struct U {
  a: vec4f, // nx, ny, dx, t
  b: vec4f, // dt, dtFrame, g, nu0
  c: vec4f, // beta, gamma, delta0, floor temperature
  d: vec4f, // tauC, coolCore, tear0, tear1
  e: vec4f, // inflow of vent 1, its x, y, size
  f: vec4f, // scene (0 channel, 1 plain), yield stress, tearRate, seeding
  g: vec4f, // inflow of vent 2, its x, y, frame
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> zh: array<vec2f>; // rock height, lava depth
@group(0) @binding(2) var<storage, read_write> q: array<vec2f>; // flux through the right and the upper face of a cell
@group(0) @binding(3) var<storage, read_write> propIn: array<vec4f>; // temperature, age of the surface, stretching rate, squeezing rate
@group(0) @binding(4) var<storage, read_write> propOut: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> vel: array<vec2f>;
@group(0) @binding(6) var texS: texture_storage_2d<rgba32float, write>; // surface height, depth, temperature, age
@group(0) @binding(7) var texE: texture_storage_2d<rgba16float, write>; // stretching, squeezing
@group(0) @binding(8) var texR: texture_storage_2d<rgba16float, write>; // the plates: distance to the border, its direction, plate number
@group(0) @binding(9) var texR2: texture_storage_2d<rgba16float, write>; // and a number for the border between two plates
@group(1) @binding(0) var<storage, read_write> seeds: array<vec4f>; // x, y, age, alive
@group(1) @binding(1) var<storage, read_write> grid: array<atomic<u32>>; // per cell: how many seeds, then up to four of them
@group(1) @binding(2) var<storage, read_write> misc: array<atomic<u32>>; // how many seeds are free, then which

const CELL = 0.022;
const GX = 46;
const GY = 76;
const CAP = 8192u;
const PX = 1024;
const PY = 1707;

fn nx() -> i32 { return i32(u.a.x); }
fn ny() -> i32 { return i32(u.a.y); }
fn ix(x: i32, y: i32) -> u32 { return u32(clamp(y, 0, ny() - 1) * nx() + clamp(x, 0, nx() - 1)); }
fn world(i: i32, j: i32) -> vec2f { return (vec2f(f32(i), f32(j)) + 0.5) * u.a.z; }

// ---- the rock: two channels from the top that run into one ----
fn trunkX(y: f32) -> f32 { return 0.5 + 0.05 * sin(2.3 * y + 0.5); }
fn spread(y: f32) -> f32 { return 0.235 * smoothstep(0.9, 1.55, y); }
fn halfW(y: f32) -> f32 { return 0.075 + 0.06 * (1.0 - smoothstep(0.7, 1.1, y)) + 0.012 * sin(5.0 * y); }

// the plain of front.html: a gentle slope, falling a little towards the middle so two lobes from vents apart meet
fn plain(p: vec2f) -> f32 {
  var z = 0.09 * p.y + 0.05 * abs(p.x - 0.5) * smoothstep(0.2, 1.4, p.y);
  z += 0.03 * (fbm(p * 3.0) - 0.5) + 0.012 * (fbm(p * 9.0) - 0.5) + 0.003 * (fbm(p * 30.0) - 0.5);
  // old flows: low hummocks of rock
  z += 0.02 * smoothstep(0.55, 0.85, fbm(p * 4.0 + vec2f(3.1, 7.7)));
  return z;
}
fn terrain(p: vec2f) -> f32 {
  if (u.f.x > 0.5) { return plain(p); }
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
  let i = i32(g.x);
  let j = i32(g.y);
  if (i < nx() && j < ny()) {
    let id = ix(i, j);
    zh[id] = vec2f(terrain(world(i, j)), 0.0);
    q[id] = vec2f(0.0);
    vel[id] = vec2f(0.0);
    propIn[id] = vec4f(0.3, 0.0, 0.0, 0.0);
    propOut[id] = vec4f(0.3, 0.0, 0.0, 0.0);
  }
}

// ---- the flow ----
fn visc(pr: vec4f, h: f32) -> f32 {
  let delta = u.c.z * sqrt(max(pr.y, 0.0));
  let r = delta / max(h, 0.004);
  let stiff = 1.0 + u.c.y * min(r * r, 600.0);
  return u.b.w * exp(u.c.x * (1.0 - clamp(pr.x, 0.0, 1.2))) * stiff;
}

fn face(ia: u32, ib: u32, qold: f32) -> f32 {
  let a = zh[ia];
  let b = zh[ib];
  let sa = a.x + a.y;
  let sb = b.x + b.y;
  let hf = max(0.0, max(sa, sb) - max(a.x, b.x));
  if (hf < 1e-5) { return 0.0; }
  let nuf = select(visc(propOut[ib], b.y), visc(propOut[ia], a.y), sa >= sb);
  var grad = (sb - sa) / u.a.z;
  // Bingham: no flow until the weight of the lava over the slope beats its yield stress (thin lava stops: steep-fronted lobes)
  grad = sign(grad) * max(abs(grad) - u.f.y / max(hf, 1e-4), 0.0);
  let qn = (qold - u.b.x * u.b.z * hf * grad) / (1.0 + u.b.x * 3.0 * nuf / max(hf * hf, 1e-6));
  let lim = 0.4 * u.a.z / u.b.x;
  return clamp(qn, -lim * b.y, lim * a.y);
}

@compute @workgroup_size(8, 8)
fn flux(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  var qq = q[id];
  qq.x = select(0.0, face(id, ix(i + 1, j), qq.x), i < nx() - 1);
  qq.y = select(0.0, face(id, ix(i, j + 1), qq.y), j < ny() - 1);
  q[id] = qq;
}

fn gauss(xw: vec2f, c: vec2f) -> f32 {
  let d = xw - c;
  return exp(-dot(d, d) / (2.0 * u.e.w * u.e.w));
}
fn vents(xw: vec2f) -> f32 {
  return u.e.x * gauss(xw, vec2f(u.e.y, u.e.z)) + u.g.x * gauss(xw, vec2f(u.g.y, u.g.z));
}

@compute @workgroup_size(8, 8)
fn height(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let z = zh[id];
  let qr = q[id];
  let ql = select(vec2f(0.0), q[ix(i - 1, j)], i > 0);
  let qd = select(vec2f(0.0), q[ix(i, j - 1)], j > 0);
  var h = z.y - u.b.x / u.a.z * ((qr.x - ql.x) + (qr.y - qd.y));
  h += vents(world(i, j)) * u.b.x;
  if (j < 3) { h = 0.0; }
  zh[id] = vec2f(z.x, max(h, 0.0));
}

// ---- what is carried with it ----
fn sampleProp(p: vec2f) -> vec4f {
  let f = p - 0.5;
  let i0 = vec2i(floor(f));
  let t = f - floor(f);
  let a = propIn[ix(i0.x, i0.y)];
  let b = propIn[ix(i0.x + 1, i0.y)];
  let c = propIn[ix(i0.x, i0.y + 1)];
  let d = propIn[ix(i0.x + 1, i0.y + 1)];
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

fn wet(i: i32, j: i32) -> bool { return zh[ix(i, j)].y > 0.0015; }

// the surface velocity of a cell, from the fluxes through its faces
fn velAt(i: i32, j: i32) -> vec2f {
  let hv = max(zh[ix(i, j)].y, 0.004);
  let qc = q[ix(i, j)];
  let qxm = select(0.0, q[ix(i - 1, j)].x, i > 0);
  let qym = select(0.0, q[ix(i, j - 1)].y, j > 0);
  return clamp(vec2f(0.5 * (qxm + qc.x), 0.5 * (qym + qc.y)) / hv, vec2f(-0.6), vec2f(0.6));
}

@compute @workgroup_size(8, 8)
fn advance(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let h = zh[id].y;
  let dx = u.a.z;
  let dtf = u.b.y;
  let xw = world(i, j);
  if (h < 0.0015) {
    propOut[id] = vec4f(0.3, 0.0, 0.0, 0.0);
    vel[id] = vec2f(0.0);
    return;
  }
  let v0 = velAt(i, j);
  let back = vec2f(f32(i) + 0.5, f32(j) + 0.5) - v0 * dtf / dx;
  let pr = sampleProp(back);
  var Tc = pr.x;
  var age = pr.y;

  // the velocity gradient (a dry neighbour is taken as moving with this cell)
  let vl = select(v0, velAt(i - 1, j), wet(i - 1, j));
  let vr = select(v0, velAt(i + 1, j), wet(i + 1, j));
  let vd = select(v0, velAt(i, j - 1), wet(i, j - 1));
  let vu = select(v0, velAt(i, j + 1), wet(i, j + 1));
  let inv = 1.0 / (2.0 * dx);
  let dvxdx = (vr.x - vl.x) * inv;
  let dvydy = (vu.y - vd.y) * inv;
  let sxy = 0.5 * ((vu.x - vd.x) + (vr.y - vl.y)) * inv;
  let mean = 0.5 * (dvxdx + dvydy);
  let dev = sqrt(0.25 * (dvxdx - dvydy) * (dvxdx - dvydy) + sxy * sxy);
  let stretch = max(mean + dev, 0.0); // how fast it is being pulled, 1/s
  let squeeze = max(-(mean - dev), 0.0); // and pushed together

  // the crust is torn where it is pulled apart: its age goes back to nothing and the hot lava under it shows
  let tear = smoothstep(u.d.z, u.d.w, stretch);
  let crust = 1.0 - exp(-age / u.d.x);
  let cool = u.d.y * (Tc - u.c.w) / (h / 0.03 + 0.3) / (1.0 + 4.0 * crust);
  Tc = max(u.c.w, Tc - cool * dtf);
  age = (age + dtf) * exp(-tear * u.f.z * dtf);

  // the vents: new lava, hot and unmarked
  let vg = min(1.0, 2.0 * max(gauss(xw, vec2f(u.e.y, u.e.z)), gauss(xw, vec2f(u.g.y, u.g.z))));
  if (vg > 0.04) {
    Tc = mix(Tc, 1.0, vg);
    age = mix(age, 0.0, vg);
  }
  propOut[id] = vec4f(Tc, age, stretch, squeeze);
  vel[id] = v0;
}

// ---- the crust ----
fn velBil(p: vec2f) -> vec2f {
  let f = p - 0.5;
  let i0 = vec2i(floor(f));
  let t = f - floor(f);
  return mix(mix(vel[ix(i0.x, i0.y)], vel[ix(i0.x + 1, i0.y)], t.x), mix(vel[ix(i0.x, i0.y + 1)], vel[ix(i0.x + 1, i0.y + 1)], t.x), t.y);
}
fn cellOf(p: vec2f) -> i32 {
  let c = vec2i(floor(p / CELL));
  return clamp(c.y, 0, GY - 1) * GX + clamp(c.x, 0, GX - 1);
}
fn wetAt(p: vec2f) -> bool {
  let c = vec2i(floor(p * f32(nx())));
  return zh[ix(c.x, c.y)].y > 0.0015;
}
fn release(i: u32) {
  let k = atomicAdd(&misc[0], 1u);
  atomicStore(&misc[1u + k], i);
}

@compute @workgroup_size(64)
fn seedInit(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= CAP) { return; }
  seeds[i] = vec4f(0.0);
  atomicStore(&misc[1u + i], i);
  if (i == 0u) { atomicStore(&misc[0], CAP); }
}

@compute @workgroup_size(64)
fn gridClear(@builtin(global_invocation_id) g: vec3u) {
  if (g.x < u32(GX * GY * 5)) { atomicStore(&grid[g.x], 0u); }
}

// carried by the flow; one that has left the lava is gone
@compute @workgroup_size(64)
fn seedMove(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= CAP) { return; }
  var s = seeds[i];
  if (s.w < 0.5) { return; }
  let p = s.xy + velBil(s.xy * f32(nx())) * u.b.y;
  if (p.x < 0.0 || p.x >= 1.0 || p.y < 0.0 || p.y >= f32(ny()) * u.a.z || !wetAt(p)) {
    s.w = 0.0;
    seeds[i] = s;
    release(i);
    return;
  }
  s = vec4f(p, s.z + u.b.y, 1.0);
  seeds[i] = s;
  let c = u32(cellOf(p));
  let slot = atomicAdd(&grid[c * 5u], 1u);
  if (slot < 4u) { atomicStore(&grid[c * 5u + 1u + slot], i); }
}

// where seeds crowd (the surface is being pushed together) some die
@compute @workgroup_size(64)
fn seedCull(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= CAP) { return; }
  var s = seeds[i];
  if (s.w < 0.5) { return; }
  let n = f32(atomicLoad(&grid[u32(cellOf(s.xy)) * 5u]));
  if (n > 1.0 && hash21(vec2f(f32(i), u.g.w)) < u.f.w * (n - 1.0) * (n - 1.0)) {
    s.w = 0.0;
    seeds[i] = s;
    release(i);
  }
}

// and where the surface has been pulled apart and left a cell empty, a seed is born
@compute @workgroup_size(64)
fn seedSpawn(@builtin(global_invocation_id) g: vec3u) {
  let c = g.x;
  if (c >= u32(GX * GY)) { return; }
  if (atomicLoad(&grid[c * 5u]) != 0u) { return; }
  let cc = vec2f(f32(c % u32(GX)), f32(c / u32(GX)));
  let p = (cc + 0.15 + 0.7 * hash22(cc + vec2f(u.g.w * 0.31, u.g.w * 0.17))) * CELL;
  if (!wetAt(p)) { return; }
  let old = atomicAdd(&misc[0], 0xffffffffu);
  if (old == 0u) {
    atomicAdd(&misc[0], 1u);
    return;
  }
  let i = atomicLoad(&misc[old]);
  seeds[i] = vec4f(p, 0.0, 1.0);
  atomicStore(&grid[c * 5u], 1u);
  atomicStore(&grid[c * 5u + 1u], i);
}

// the plates: for every bit of the surface, how far the border of its plate is, which way, and which plate it is
@compute @workgroup_size(8, 8)
fn plates(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= PX || j >= PY) { return; }
  let x = (vec2f(f32(i), f32(j)) + 0.5) / f32(PX);
  let c0 = vec2i(floor(x / CELL));
  var best = 1e9;
  var a = vec2f(0.0);
  var aid = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = c0 + vec2i(dx, dy);
      if (c.x < 0 || c.y < 0 || c.x >= GX || c.y >= GY) { continue; }
      let ci = u32(c.y * GX + c.x);
      let n = min(atomicLoad(&grid[ci * 5u]), 4u);
      for (var k = 0u; k < n; k++) {
        let id = atomicLoad(&grid[ci * 5u + 1u + k]);
        let s = seeds[id];
        if (s.w < 0.5) { continue; }
        let d = distance(s.xy, x);
        if (d < best) {
          best = d;
          a = s.xy;
          aid = id;
        }
      }
    }
  }
  if (best > 1e8) {
    textureStore(texR, vec2i(i, j), vec4f(1.0, 0.0, 1.0, 0.5));
    textureStore(texR2, vec2i(i, j), vec4f(0.0));
    return;
  }
  var edge = 1.0;
  var en = vec2f(0.0, 1.0);
  var bpos = a;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = c0 + vec2i(dx, dy);
      if (c.x < 0 || c.y < 0 || c.x >= GX || c.y >= GY) { continue; }
      let ci = u32(c.y * GX + c.x);
      let n = min(atomicLoad(&grid[ci * 5u]), 4u);
      for (var k = 0u; k < n; k++) {
        let id = atomicLoad(&grid[ci * 5u + 1u + k]);
        if (id == aid) { continue; }
        let s = seeds[id];
        if (s.w < 0.5) { continue; }
        let dir = normalize(s.xy - a);
        let dd = dot(0.5 * (a + s.xy) - x, dir);
        if (dd < edge) {
          edge = dd;
          en = dir;
          bpos = s.xy;
        }
      }
    }
  }
  let ha = hash21(a * 311.7);
  let hb = hash21(bpos * 311.7);
  textureStore(texR, vec2i(i, j), vec4f(edge, en, ha));
  // zw: where this point is from its plate's seed. The seed rides the flow, so these are coordinates fixed to the plate
  // (each plate carries its own patch, as in Lagrangian texture advection)
  textureStore(texR2, vec2i(i, j), vec4f(hash21(vec2f(ha + hb, ha * hb)), hash21(vec2f(ha * hb, ha + hb + 3.1)), x - a));
}

@compute @workgroup_size(8, 8)
fn pack(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i < nx() && j < ny()) {
    let id = ix(i, j);
    let z = zh[id];
    let pr = propOut[id];
    let p = vec2i(i, j);
    // the drawn depth: averaged over a few cells so a lobe's front is a rounded shoulder, not a one-cell cliff
    // (the sim's own depth is untouched); lifted a little so the toe stays convex
    var hs = 0.0;
    var ws = 0.0;
    for (var dy = -3; dy <= 3; dy++) {
      for (var dx = -3; dx <= 3; dx++) {
        let ii = clamp(i + dx, 0, nx() - 1);
        let jj = clamp(j + dy, 0, ny() - 1);
        let w = exp(-f32(dx * dx + dy * dy) / 4.5);
        hs += zh[ix(ii, jj)].y * w;
        ws += w;
      }
    }
    let hb = hs / ws;
    let hr = select(0.0, mix(z.y, hb, 0.85), z.y > 0.0015 || hb > 0.004);
    let hd = hr;
    textureStore(texS, p, vec4f(z.x + hd, hd, pr.x, pr.y));
    textureStore(texE, p, vec4f(pr.z, pr.w, vel[id]));
  }
}
