// Magma, ray marched (march.html): no simulation. Two lava flows down a rock channel that join, written as height fields and
// marched per pixel. The crust is laid in the coordinates a steady flow carries: along a streamline, a bit of surface that left
// the vent at time t0 is at time-of-flight tau(s, u) = s / v(u), so (tau - t, u) is fixed to the lava and moves with it exactly,
// with no resets (Neyret's advected textures need two phases cross-faded; a steady flow doesn't). Because the middle of a
// channel is faster than its edges, the same coordinates bow the ropes downstream like pahoehoe, and where two flows meet
// their crusts don't match, so a hot seam runs down the middle of the joined flow.

struct R {
  eye: vec4f, // xyz, tan of half the field of view
  right: vec4f,
  up: vec4f,
  fore: vec4f,
  size: vec4f, // width, height, aspect, time
  flow: vec4f, // speed, cooling time, plates per unit, crack width
  heat: vec4f, // gain, kelvin at 0, kelvin at 1, crust below this temperature
  look: vec4f, // ropes, plate relief, rock glow, key light
  more: vec4f, // seam heat, shear share, depth of the lava, rope strength
}
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var texLut: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

const LY = 1.7;
const VENT = 1.6;
const ZTOP = 0.5;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn bb(T: f32) -> vec3f {
  let k = mix(r.heat.y, r.heat.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * r.heat.x;
}

// ---- the channel ----
fn trunkX(y: f32) -> f32 { return 0.5 + 0.05 * sin(2.3 * y + 0.5); }
fn spread(y: f32) -> f32 { return 0.235 * smoothstep(0.9, 1.55, y); }
fn halfW(y: f32) -> f32 { return 0.075 + 0.06 * (1.0 - smoothstep(0.7, 1.1, y)) + 0.012 * sin(5.0 * y); }

fn rockH(p: vec2f) -> f32 {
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
  // the vents: the lava comes out from under a step of rock
  z += 0.07 * smoothstep(VENT - 0.09, VENT - 0.01, y + 0.03 * (fbm(p * 12.0) - 0.5));
  return z;
}

// where a point is in the flows: which side (-1 left, 1 right), across its channel (u in -1..1), along it (s from the vent)
struct Ch {
  side: f32,
  u: f32,
  s: f32,
  w: f32,
}
fn chan(p: vec2f) -> Ch {
  let xt = trunkX(p.y);
  let sp = spread(p.y);
  let side = select(-1.0, 1.0, p.x > xt);
  let w = halfW(p.y);
  let u = (p.x - (xt + side * sp)) / w;
  return Ch(side, u, max(VENT - p.y, 0.0), w);
}

// the lava's own coordinates: across, and time of flight minus time (fixed to the lava)
fn vel(u: f32) -> f32 {
  let sh = r.more.y;
  return mix(1.0, 1.0 - u * u * 0.85, sh);
}
struct Mat {
  m: vec2f, // material coordinates
  tau: f32, // seconds since it left the vent
  edge: f32, // how near the edge of its flow (0 middle, 1 rim)
  seam: f32, // distance to where the two flows meet, in units of the channel
}
fn material(p: vec2f) -> Mat {
  let c = chan(p);
  let V = r.flow.x;
  // a little wander, so the streamlines aren't ruled lines
  let uu = c.u + 0.12 * (fbm(vec2f(c.s * 3.0, c.side * 7.0)) - 0.5);
  // the plates ride at the flow's mean speed; the middle running ahead bows them, but only so far (a crust that is pulled
  // further tears and is laid again, so the shear does not pile up with distance)
  let a = clamp(uu, -1.0, 1.0);
  let bow = r.more.y * 0.08 * (1.0 - a * a) * (1.0 - exp(-c.s / 0.25));
  let along = c.s - V * r.size.w - bow;
  let tau = c.s / (V * vel(a));
  // the meeting line: inside the trunk the two sides touch at the middle
  let seam = abs(p.x - trunkX(p.y)) / c.w + spread(p.y) * 30.0;
  return Mat(vec2f(uu * c.w + c.side * 3.7, along), tau, abs(clamp(uu, -1.2, 1.2)), seam);
}

// ---- the lava's surface ----
fn temp(mt: Mat) -> f32 {
  // surface heat falls with time from the vent, faster at the rim
  let tc = r.flow.y / (1.0 + 2.5 * mt.edge * mt.edge);
  return 0.18 + 0.85 * exp(-mt.tau / tc);
}
fn lavaDepth(p: vec2f, c: Ch) -> f32 {
  let a = clamp(1.0 - c.u * c.u, 0.0, 1.0);
  // a thick flow with a rounded front edge (levee), lower near the vent's mouth
  return r.more.z * pow(a, 0.35) * (0.75 + 0.25 * smoothstep(VENT, VENT - 0.4, p.y));
}
struct Crust {
  d: f32, // distance to a crack (material units)
  id: f32,
  n: vec2f,
  d2: f32, // to a finer crack inside the plate, if it has them
}
fn crust(m0: vec2f) -> Crust {
  let k = r.flow.z;
  // a warped domain, so plates are irregular rather than a honeycomb
  let w = vec2f(fbm(m0 * 22.0), fbm(m0 * 22.0 + vec2f(5.2, 1.3))) - 0.5;
  let m = m0 + w * (1.6 / k);
  let v = voronoi(m * k);
  let v2 = voronoi(m * k * 2.7 + vec2f(11.0, 3.0));
  let sub = step(hash21(vec2f(v.id, 3.0)), 0.55);
  return Crust(v.d / k, v.id, v.n, select(1.0, v2.d / (k * 2.7), sub > 0.5));
}
fn ropes(mt: Mat) -> f32 {
  // folds across the flow, in its own coordinates: they bow downstream since the middle runs ahead
  let ph = mt.m.y * r.look.x + 1.3 * fbm(mt.m * 18.0);
  return sin(ph * 6.2831853) * r.more.w;
}
// height of the top: rock, or lava over it
fn lavaTop(p: vec2f, rock: f32, detail: bool) -> vec2f {
  let c = chan(p);
  if (abs(c.u) > 1.05 || p.y > VENT + 0.02) { return vec2f(rock, 0.0); }
  let base = 0.17 * p.y - 0.014 + 0.018 * (fbm(p * 5.0) - 0.5);
  var top = base + lavaDepth(p, c);
  if (!detail) { return vec2f(max(top + 0.002, rock), select(0.0, 1.0, top > rock)); }
  let mt = material(p);
  let T = temp(mt);
  let crusty = crustOf(mt, T);
  let cr = crust(mt.m);
  // plates stand above their cracks; each is tilted a little; ropes where the crust is young and soft
  let relief = smoothstep(0.0, 0.006, cr.d) * r.look.y * crusty;
  let tilt = dot(cr.n, vec2f(hash21(vec2f(cr.id, 1.0)) - 0.5, hash21(vec2f(cr.id, 2.0)) - 0.5)) * 0.0015 * crusty;
  let rope = ropes(mt) * 0.0012 * smoothstep(0.2, 0.7, crusty) * (1.0 - smoothstep(0.5, 1.0, mt.edge));
  top += relief + tilt + rope;
  return vec2f(max(top, rock), select(0.0, 1.0, top > rock));
}
fn surf(p: vec2f) -> vec2f { return lavaTop(p, rockH(p), true); }
fn surfCheap(p: vec2f) -> vec2f { return lavaTop(p, rockH(p), false); }

// ---- light ----
fn normalOf(p: vec2f, e: f32) -> vec3f {
  let gx = surf(p + vec2f(e, 0.0)).x - surf(p - vec2f(e, 0.0)).x;
  let gy = surf(p + vec2f(0.0, e)).x - surf(p - vec2f(0.0, e)).x;
  return normalize(vec3f(-gx / (2.0 * e), -gy / (2.0 * e), 1.0));
}
fn shadow(p0: vec3f, L: vec3f) -> f32 {
  var t = 0.006;
  var res = 1.0;
  for (var i = 0; i < 24; i++) {
    let q = p0 + L * t;
    if (q.z > ZTOP) { break; }
    let gap = q.z - rockH(q.xy);
    res = min(res, 7.0 * gap / t);
    if (res < 0.0) { return 0.0; }
    t += clamp(gap * 0.9, 0.006, 0.07);
  }
  return clamp(res, 0.0, 1.0);
}

fn crustOf(mt: Mat, T: f32) -> f32 {
  // skins nucleate as patches before they join into a crust
  return 1.0 - smoothstep(r.heat.w, r.heat.w + 0.12, T + 0.22 * (fbm(mt.m * 9.0) - 0.5));
}
fn lavaColor(p: vec3f, n0: vec3f, d: vec3f) -> vec3f {
  let mt = material(p.xy);
  let T = temp(mt);
  let crusty = crustOf(mt, T);
  let cr = crust(mt.m);
  // cracks open with age, and wider where the flow runs faster than its neighbours
  let wc = r.flow.w * (0.6 + 1.2 * hash21(vec2f(cr.id, 5.0))) * (1.0 + 0.5 * mt.tau / r.flow.y);
  let w2 = wc * 0.45;
  let prof = max(exp(-(cr.d * cr.d) / (wc * wc)), 0.6 * exp(-(cr.d2 * cr.d2) / (w2 * w2)));
  // a plate is darker than the lava it carries, the more so the older; its middle is coldest
  let Tp = T * (0.4 + 0.15 * smoothstep(0.03, 0.0, cr.d)) + (hash21(vec2f(cr.id, 9.0)) - 0.5) * 0.06;
  var Ts = mix(T, Tp, crusty);
  Ts = mix(Ts, max(T + 0.15, 0.8), prof * crusty);
  // the seam: where the two crusts meet, the lava wells up between them
  let seam = exp(-mt.seam * mt.seam * 60.0) * r.more.x * crusty;
  Ts = max(Ts, mix(Ts, 0.95, seam));
  // the rim: the edge of the flow is a lip of glowing lava where the crust tears off along the rock
  let rim = smoothstep(0.82, 0.98, mt.edge) * (1.0 - smoothstep(1.0, 1.06, mt.edge)) * 0.35;
  Ts = max(Ts, T * (0.6 + rim));
  // light: the hot surface is glossy (wet), the crust rough
  let L = normalize(vec3f(-0.7, -0.35, 0.55));
  let hv = normalize(L - d);
  let gloss = mix(120.0, 18.0, crusty);
  let fres = 0.04 + 0.96 * pow(1.0 - max(dot(n0, -d), 0.0), 5.0);
  let spec = pow(max(dot(n0, hv), 0.0), gloss) * fres * r.look.w * mix(3.0, 0.6, crusty);
  // the hot lava reflects the sky and the glow of itself: a cheap environment of dark sky and orange below
  let refl = reflect(d, n0);
  let env = mix(bb(T) * 0.12, vec3f(0.02, 0.025, 0.04), smoothstep(-0.1, 0.4, refl.z)) * fres;
  let diff = vec3f(0.025, 0.022, 0.02) * (max(dot(n0, L), 0.0) * r.look.w + 0.02);
  return bb(Ts) + diff * crusty + vec3f(spec) * vec3f(0.6, 0.7, 1.0) + env * (1.0 - 0.7 * crusty);
}

fn rockColor(p: vec3f, n0: vec3f, d: vec3f) -> vec3f {
  let f0 = fbm(p.xy * 60.0);
  let fx = fbm(p.xy * 60.0 + vec2f(0.04, 0.0));
  let fy = fbm(p.xy * 60.0 + vec2f(0.0, 0.04));
  // ropes of old flows: folds along the rock's own height
  let rope = cos((p.z * 160.0 + 2.2 * fbm(p.xy * 22.0) + 0.6 * fbm(p.xy * 70.0)) * 6.2831853);
  let n = normalize(n0 + vec3f(-(vec2f(fx, fy) - f0) / 0.04 * 0.012 - n0.xy * rope * 0.08, 0.0));
  let albedo = vec3f(0.045, 0.045, 0.05) * (0.5 + 1.0 * fbm(p.xy * 18.0)) * (0.8 + 0.2 * rope);
  let L = normalize(vec3f(-0.7, -0.35, 0.55));
  let sh = shadow(p + n0 * 0.002, L);
  // the lava's light: from the nearest flow, falling off with distance to its edge, towards it
  let c = chan(p.xy);
  let dist = max(abs(c.u) - 1.0, 0.0) * c.w + max(p.z - (0.17 * p.y + 0.02), 0.0) * 0.5;
  let mt = material(vec2f(trunkX(p.y) + c.side * spread(p.y), p.y));
  let T = temp(mt);
  let glow = bb(T * 0.75) * r.look.z / (1.0 + pow(dist / 0.025, 2.0));
  let towards = normalize(vec3f(-sign(c.u) * c.side * 0.0 - sign(c.u), 0.0, 0.4));
  let toL = normalize(vec3f(-sign(c.u), 0.0, 0.6));
  let wrap = 0.3 + 0.7 * max(dot(n, toL), 0.0);
  let hv = normalize(toL - d);
  let sheen = pow(max(dot(n, hv), 0.0), 14.0) * 0.25;
  _ = towards;
  let key = vec3f(0.55, 0.65, 1.0) * r.look.w * max(dot(n, L), 0.0) * sh;
  return albedo * (key + glow * wrap + 0.02) + glow * sheen * 0.4;
}

@fragment
fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let res = r.size.xy;
  let ndc = vec2f(fp.x / res.x * 2.0 - 1.0, 1.0 - fp.y / res.y * 2.0);
  let d = normalize(r.fore.xyz + (r.right.xyz * ndc.x * r.size.z + r.up.xyz * ndc.y) * r.eye.w);
  let ro = r.eye.xyz;
  var t = 0.0;
  if (ro.z > ZTOP) {
    if (d.z > -1e-4) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    t = (ZTOP - ro.z) / d.z;
  }
  let hd = max(length(d.xy), 1e-4);
  let desc = max(-d.z, 0.0) / hd;
  var hit = false;
  var tp = t;
  for (var i = 0; i < 220; i++) {
    let p = ro + d * t;
    if (p.z < -0.1 || p.x < -1.0 || p.x > 2.0 || p.y < -1.0 || p.y > LY + 1.0) { break; }
    let gap = p.z - surfCheap(p.xy).x;
    if (gap < 0.0002) {
      hit = true;
      break;
    }
    tp = t;
    t += max(gap / (1.6 + desc), 0.0007) / hd;
  }
  if (!hit) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  var a = tp;
  var b = t;
  for (var k = 0; k < 7; k++) {
    let m = 0.5 * (a + b);
    let q = ro + d * m;
    if (q.z - surf(q.xy).x < 0.0) { b = m; } else { a = m; }
  }
  let p3 = ro + d * b;
  let S = surf(p3.xy);
  let n0 = normalOf(p3.xy, 0.0012);
  var col: vec3f;
  if (S.y > 0.5) {
    col = lavaColor(p3, n0, d);
  } else {
    col = rockColor(p3, n0, d);
  }
  return vec4f(col, 1.0);
}
