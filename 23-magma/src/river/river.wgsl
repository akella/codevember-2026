// A river of lava through pahoehoe (river.html). The ground is generated once into textures: the height of the rock
// (a winding channel between rounded, ropy lobes at three sizes), its ambient occlusion, and the skin of the lava in the
// channel's own coordinates (across -1..1, along y). Every frame a grid mesh is lifted by the height, and the lava's
// skin is read twice along the channel, dragged by a speed that is fastest in the middle and where the channel narrows (a
// flowmap whose shear bends the skin into arcs). The rock is lit by a dim sky and by the glow of the lava beside it.

struct U {
  vp: mat4x4f,
  eye: vec4f, // camera, time
  lava: vec4f, // gain, kelvin at 0, kelvin at 1, crust amount
  flow: vec4f, // speed, period of the flowmap, crown of the lava, hot edges
  rock: vec4f, // albedo, roughness, glow on the rock, sky
  key: vec4f, // direction to the light, strength
  skin: vec4f, // plates per unit, crack width, chevrons per unit, fog
  grid: vec4f, // vertices across, along, -, -
  raft: vec4f, // rafts per unit, share of cells that are rafts, height of the waves, how deep rafts float
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var texH: texture_2d<f32>;
@group(0) @binding(2) var texAO: texture_2d<f32>;
@group(0) @binding(3) var texSkin: texture_2d<f32>;
@group(0) @binding(4) var texLut: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;
@group(0) @binding(6) var texSkin2: texture_2d<f32>;
@group(0) @binding(7) var sampRep: sampler;

const PI = 3.14159265;
// the ground covers this much of the world (and its textures are this many texels)
const DMIN = vec2f(-0.8, -0.6);
const DSIZE = vec2f(1.6, 5.4);
// the skin texture: across -1.15..1.15, along the material coordinate, which repeats every LM
const AMAX = 1.15;
const LM = 6.0;
const W0 = 0.1;
const SLOPE = 0.06;
const HDIM = vec2f(1600.0, 5400.0);
const SDIM = vec2f(1024.0, 6144.0);

fn bb(T: f32) -> vec3f {
  let k = mix(u.lava.y, u.lava.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x;
}
fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

// ---------------------------------------------------------------- the channel
fn center(y: f32) -> f32 {
  return 0.2 * sin(1.25 * y + 0.3) + 0.08 * sin(2.9 * y + 1.7) + 0.035 * sin(6.1 * y);
}
fn halfW(y: f32) -> f32 {
  return 0.085 + 0.035 * sin(1.7 * y + 2.0) + 0.022 * sin(4.3 * y + 0.4);
}
// (across, -1..1 between the banks; along)
fn chan(p: vec2f) -> vec2f {
  let cp = (center(p.y + 0.002) - center(p.y - 0.002)) / 0.004;
  return vec2f((p.x - center(p.y)) / sqrt(1.0 + cp * cp) / halfW(p.y), p.y);
}
fn lavaZ(p: vec2f, a: f32) -> f32 {
  return SLOPE * p.y + u.flow.z * (1.0 - a * a);
}

// ---------------------------------------------------------------- the rock
// rounded lobes: domes on the points of a grid of cells, merged with soft creases, each with ropes round it
fn domes(p: vec2f, scale: f32, hgt: f32, salt: f32, ropes: f32) -> f32 {
  let q = p * scale * vec2f(1.0, 0.65) + salt;
  let n = floor(q);
  let f = q - n;
  var h = 0.0;
  for (var k = 0; k < 9; k++) {
    let g = vec2f(f32(k % 3 - 1), f32(k / 3 - 1));
    let o = hash22(n + g + salt);
    let r = g + o - f;
    let hc = hash21(n + g + salt * 1.7);
    let rad = 0.55 + 0.45 * hc;
    let dd = dot(r, r) / (rad * rad);
    let rho = sqrt(dd);
    // ropes: folds round the lobe, strongest on its flanks
    // (on the front of the lobe, the side it flowed to)
    let front = smoothstep(-0.1, 0.7, dot(r, vec2f(0.3 * (hc - 0.5), 1.0)) / max(length(r), 1e-4));
    let rope = ropes * front * sin(rho * 38.0 + 6.0 * hc + 3.0 * vnoise(q * 4.0)) * smoothstep(0.35, 0.75, rho) * (1.0 - smoothstep(0.85, 1.0, rho));
    let dome = hgt * (0.45 + 0.55 * hc) * (sqrt(max(0.0, 1.0 - dd)) + rope * 0.025);
    h = smax(h, dome, hgt * 0.25);
  }
  return h;
}
fn terrain(p: vec2f) -> f32 {
  let c = chan(p);
  let a = abs(c.x) + 0.35 * (fbm(p * 11.0) - 0.5);
  let base = SLOPE * p.y;
  let rocks = domes(p, 3.6, 0.1, 0.0, 1.0) + domes(p, 8.5, 0.03, 3.3, 0.8) + domes(p, 21.0, 0.006, 7.1, 0.0) + 0.0012 * fbm(p * 90.0);
  let near = mix(0.35, 1.0, smoothstep(1.0, 3.2, a));
  let bank = base + 0.004 + rocks * near + 0.012 * smoothstep(1.0, 2.5, a);
  let bed = base - 0.03;
  return mix(bed, bank, smoothstep(0.85, 1.45, a));
}

@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment
fn fsBakeH(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = DMIN + fp.xy / HDIM * DSIZE;
  return vec4f(terrain(p), 0.0, 0.0, 1.0);
}
fn hAt(p: vec2f) -> f32 {
  return textureSampleLevel(texH, samp, (p - DMIN) / DSIZE, 0.0).r;
}
// how open the sky is over each bit of ground: horizons in eight directions
@fragment
fn fsBakeAO(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = DMIN + fp.xy / HDIM * DSIZE;
  let h0 = hAt(p);
  var occ = 0.0;
  for (var d = 0; d < 8; d++) {
    let ang = f32(d) / 8.0 * 2.0 * PI + 0.3;
    let dir = vec2f(cos(ang), sin(ang));
    var hor = 0.0;
    for (var s = 1; s <= 7; s++) {
      let r = 0.004 * f32(s * s) * 0.5 + 0.002 * f32(s);
      hor = max(hor, (hAt(p + dir * r) - h0) / r);
    }
    occ += 1.0 - 1.0 / sqrt(1.0 + hor * hor);
  }
  return vec4f(1.0 - occ / 8.0, 0.0, 0.0, 1.0);
}

// ---------------------------------------------------------------- the skin of the lava
// The skin is laid in material coordinates: across (-1..1 between the banks) and m along, which a bit of lava keeps as it
// travels. On the middle line the lava runs at speed W0 / w * U (faster where the channel is narrow, as much passes
// everywhere), so m = (integral of w ds) / W0 + U t is carried with it: no flowmap, no starting over. The skin repeats in m
// every LM, so every noise below is made periodic along it.
fn intW(y: f32) -> f32 {
  return 0.085 * y - 0.035 / 1.7 * cos(1.7 * y + 2.0) - 0.022 / 4.3 * cos(4.3 * y + 0.4);
}
fn materialM(y: f32) -> f32 {
  return intW(y) / W0 + u.flow.x * u.eye.w;
}
// a scale along m rounded so that a whole number of cells fit in LM
fn qs(scale: f32) -> f32 {
  return max(1.0, round(scale * LM)) / LM;
}
fn wrapY(c: vec2f, per: f32) -> vec2f {
  return vec2f(c.x, c.y - per * floor(c.y / per));
}
fn vnP(p: vec2f, per: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(wrapY(i, per)), hash21(wrapY(i + vec2f(1.0, 0.0), per)), w.x), mix(hash21(wrapY(i + vec2f(0.0, 1.0), per)), hash21(wrapY(i + vec2f(1.0, 1.0), per)), w.x), w.y);
}
// fbm with octaves of exactly twice the frequency, so each repeats too
fn fbmP(p0: vec2f, per0: f32) -> f32 {
  var p = p0;
  var per = per0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 4; i++) {
    s += a * vnP(p, per);
    p = p * 2.0 + vec2f(17.0, 9.0);
    per *= 2.0;
    a *= 0.5;
  }
  return s / 0.9375;
}
// fbm at a given scale across and along (the along one rounded): p is (across in metres, m)
fn fb(p: vec2f, sx: f32, sy: f32) -> f32 {
  let q = qs(sy);
  return fbmP(vec2f(p.x * sx, p.y * q), q * LM);
}
fn voronoiP(x: vec2f, per: f32) -> Vor {
  let n = floor(x);
  let f = fract(x);
  var mg = vec2f(0.0);
  var mr = vec2f(0.0);
  var md = 8.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let r = g + feature(wrapY(n + g, per)) - f;
      let d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  var ed = 8.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      let r = g + feature(wrapY(n + g, per)) - f;
      let dm = mr - r;
      if (dot(dm, dm) > 1e-5) {
        ed = min(ed, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return Vor(ed, vec2f(0.0), hash21(wrapY(n + mg, per)));
}
struct Mat {
  @location(0) a: vec4f, // folds, cracks, wisps, where crust forms
  @location(1) b: vec4f, // raft height, its tone, inside a plate, raft
}
fn material(a: f32, m: f32) -> Mat {
  let xw = a * W0;
  // the faster middle has run ahead: folds and plates are bowed downstream
  let mb = m + 1.6 * W0 * (1.0 - a * a);
  let p = vec2f(xw, mb);
  // folds of skin across the flow
  let K = 2.0 * PI * max(1.0, round(u.skin.z * LM / (2.0 * PI))) / LM;
  let ch = sin(mb * K + 3.0 * fb(p, 30.0, 12.0)) * (0.4 + 0.8 * fb(p + vec2f(0.3, 0.0), 14.0, 5.0));
  // plates of crust with glowing cracks, drawn out along the flow
  let S = u.skin.x;
  let sy = qs(S * 0.4);
  let warp = vec2f(fb(p, 14.0, 14.0), fb(p + vec2f(0.4, 0.0), 14.0, 14.0)) - 0.5;
  let wq = vec2f(xw * S, mb * sy) + 0.9 * warp;
  let v = voronoiP(wq, sy * LM);
  let cw = u.skin.y * (0.5 + vnP(vec2f(xw * 70.0, mb * qs(70.0)), qs(70.0) * LM));
  let crack = exp(-pow(v.d / S / cw, 2.0));
  let v2 = voronoiP(wq * 3.0 + vec2f(7.0, 0.0), sy * LM * 3.0);
  let crack2 = exp(-pow(v2.d / (S * 3.0) / (cw * 0.45), 2.0)) * step(0.45, hash21(vec2f(v.id, 2.0)));
  let wisp = smoothstep(0.45, 0.8, fb(p, 30.0, 9.0) + 2.0 * fb(p + vec2f(0.7, 0.0), 12.0, 12.0) - 0.8);
  let czn = fb(vec2f(a * 0.3 + 3.0, m), 1.0, 0.9);
  // rafts: some cells of a coarse grid are slabs of old crust, rigid, so not bowed
  let SR = u.raft.x;
  let syR = qs(SR * 0.7);
  let rq = vec2f(xw * SR, m * syR) + 0.5 * (vec2f(fb(vec2f(xw, m), 20.0, 20.0), fb(vec2f(xw + 0.2, m), 20.0, 20.0)) - 0.5);
  let vr = voronoiP(rq, syR * LM);
  let hr = hash21(vec2f(vr.id, 7.0));
  let alive = step(hr, u.raft.y);
  let gap = (0.12 + 0.18 * hash21(vec2f(vr.id, 8.0))) + 0.12 * (fb(vec2f(xw, m) + 0.5, 60.0, 60.0) - 0.5);
  let inner = vr.d - gap;
  let raft = smoothstep(0.0, 0.03, inner) * alive;
  let rh = 0.014 * (0.6 + 0.8 * hash21(vec2f(vr.id, 9.0))) * pow(smoothstep(0.0, 0.2, inner), 0.5) * (0.85 + 0.3 * fb(vec2f(xw, m), 120.0, 120.0));
  let tone = 0.75 + 0.5 * hash21(vec2f(vr.id, 10.0));
  return Mat(vec4f(ch, max(crack, crack2 * 0.8), wisp, czn), vec4f(rh * alive, tone, smoothstep(0.02, 0.3, v.d), raft));
}
@fragment
fn fsBakeSkin(@builtin(position) fp: vec4f) -> Mat {
  let t = fp.xy / SDIM;
  return material((t.x * 2.0 - 1.0) * AMAX, t.y * LM);
}

// the lava at a point now: its height, temperature, crust, raft
struct Lv {
  z: f32,
  T: f32,
  crust: f32,
  raft: f32,
  tone: f32,
}
fn lavaAt(p: vec2f) -> Lv {
  let c = chan(p);
  let a = clamp(c.x, -AMAX, AMAX);
  let w = halfW(p.y);
  let uv = vec2f((a / AMAX + 1.0) * 0.5, materialM(p.y) / LM);
  let A = textureSampleLevel(texSkin, sampRep, uv, 0.0);
  let B = textureSampleLevel(texSkin2, sampRep, uv, 0.0);
  let ch = A.x;
  let crack = A.y;
  // where the crust has formed: in patches it carries along, more where the channel is wide and slow, less at the banks
  let cz = clamp(smoothstep(0.38, 0.62, A.w + 4.0 * (w - 0.095)) * u.lava.w, 0.0, 1.0) * (1.0 - smoothstep(0.55, 0.92, abs(a)));
  let crustS = smoothstep(0.55, 0.85, cz);
  let Tc = mix(0.1 + 0.1 * A.w, 0.82, crack);
  var To = 0.86 + 0.08 * ch - 0.3 * A.z * smoothstep(0.3, 0.8, abs(a) + 0.3);
  let thin = smoothstep(0.2, 0.6, cz) * (1.0 - smoothstep(0.6, 1.0, cz));
  To = mix(To, mix(0.5 + 0.1 * ch, 0.8, crack), thin * 0.8);
  var T = mix(To, Tc, crustS);
  T = mix(T, 0.95, smoothstep(0.88, 1.0, abs(a)) * u.flow.w * 0.6);
  // waves: the folds stand up where the lava runs fast, in the narrow parts, and the crust is not holding them down
  let narrow = smoothstep(0.11, 0.07, w);
  let wave = u.raft.z * ch * (1.0 - crustS) * (0.25 + 0.75 * narrow) * (1.0 - a * a);
  let zl = lavaZ(p, a) + wave + 0.0009 * crustS * B.z * B.z - 0.0004 * crack * crustS;
  // rafts ride on it, sunk to some depth; not against the banks
  let rm = B.w * (1.0 - smoothstep(0.55, 0.8, abs(a)));
  let zr = lavaZ(p, a) + B.x * rm - u.raft.w;
  let isRaft = select(0.0, 1.0, zr > zl);
  return Lv(max(zl, zr), T, crustS * (1.0 - crack), isRaft, B.y);
}

// ---------------------------------------------------------------- the mesh
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) w: vec3f,
}
@vertex
fn vsGround(@builtin(vertex_index) vi: u32) -> VOut {
  let nx = u32(u.grid.x);
  let quad = vi / 6u;
  let corner = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u), vec2u(0u, 1u))[vi % 6u];
  let ij = vec2u(quad % (nx - 1u), quad / (nx - 1u)) + corner;
  let p = DMIN + vec2f(ij) / (u.grid.xy - 1.0) * DSIZE;
  let a = chan(p).x;
  var z = hAt(p);
  if (abs(a) < 1.3) { z = max(z, lavaAt(p).z); }
  var o: VOut;
  o.w = vec3f(p, z);
  o.pos = u.vp * vec4f(o.w, 1.0);
  return o;
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = rough * rough * 0.5;
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  return a2 / (PI * dd * dd) * nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k) * F * 0.25;
}
// dark satin rock under a dim sky, with the lava's glow on it (gl: how much glow reaches here, toward: where it comes from)
fn rockLit(n: vec3f, v: vec3f, alb: f32, ao: f32, gl: f32, toward: vec3f) -> vec3f {
  let L = normalize(u.key.xyz);
  let skyC = vec3f(0.17, 0.19, 0.24) * u.rock.w;
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  var col = alb * skyC * (0.4 + 0.6 * n.z) * ao + min(F, 0.35) * skyC * 0.35 * ao * (1.0 - u.rock.y * 0.5);
  col += (alb / PI * max(dot(n, L), 0.0) + ggx(n, v, L, u.rock.y, 0.04)) * u.key.w * ao;
  let face = clamp(dot(n, toward) * 0.6 + 0.45, 0.0, 1.0);
  col += bb(0.95) * 0.2 * gl * u.rock.z * (alb * 4.0 * face + F * 1.5 * face);
  return col;
}
@fragment
fn fsGround(in: VOut) -> @location(0) vec4f {
  let p = in.w.xy;
  let v = normalize(u.eye.xyz - in.w);
  let dist = length(u.eye.xyz - in.w);
  let c = chan(p);
  let a = c.x;
  let zt = hAt(p);
  let tx = DSIZE.x / HDIM.x;
  var col: vec3f;
  var lv = Lv(-9.0, 0.0, 0.0, 0.0, 0.0);
  if (abs(a) < 1.3) { lv = lavaAt(p); }
  // rock or lava: whichever is higher here
  if (lv.z > zt) {
    let e = 0.0012;
    let hx = (lavaAt(p + vec2f(e, 0.0)).z - lavaAt(p - vec2f(e, 0.0)).z) / (2.0 * e);
    let hy = (lavaAt(p + vec2f(0.0, e)).z - lavaAt(p - vec2f(0.0, e)).z) / (2.0 * e);
    let n = normalize(vec3f(-hx, -hy, 1.0));
    if (lv.raft > 0.5) {
      // a raft of old crust: rock, with the lava's glow all round its foot
      let g = vec2f(vnoise(p * 900.0), vnoise(p * 900.0 + 7.0)) - 0.5;
      let nr = normalize(n + vec3f(g * 0.05, 0.0));
      let lift = lv.z - lavaZ(p, clamp(a, -1.0, 1.0));
      col = rockLit(nr, v, u.rock.x * lv.tone, 1.0, exp(-lift / 0.006), normalize(vec3f(-nr.xy, -0.6)));
    } else {
      // hot where it runs shallow against the rock: the skin is torn there
      let rim = exp(-(lv.z - zt) / 0.003) * u.flow.w;
      let crust = lv.crust * (1.0 - rim);
      col = bb(mix(lv.T, 1.0, rim)) * (1.0 - crust * 0.9);
      // the crust plates are rock floating on it: dark, satin, lit by the lava between them
      col += crust * rockLit(n, v, u.rock.x, 1.0, 0.5, vec3f(0.0, 0.0, -1.0));
      // and the open lava has a faint sheen of the sky on its waves
      let F = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
      col += (1.0 - crust) * F * vec3f(0.17, 0.19, 0.24) * u.rock.w * 0.6;
    }
  } else {
    // the rock: dark, satin, lit by the dim sky, and by the lava's glow on the faces that look at it
    let hl = hAt(p - vec2f(tx, 0.0));
    let hr = hAt(p + vec2f(tx, 0.0));
    let hd = hAt(p - vec2f(0.0, tx));
    let hu = hAt(p + vec2f(0.0, tx));
    var n = normalize(vec3f(-(hr - hl) / (2.0 * tx), -(hu - hd) / (2.0 * tx), 1.0));
    // a fine grain the textures do not hold
    let g = vec2f(vnoise(p * 900.0), vnoise(p * 900.0 + 7.0)) - 0.5;
    n = normalize(n + vec3f(g * 0.04, 0.0));
    let ao = textureSampleLevel(texAO, samp, (p - DMIN) / DSIZE, 0.0).r;
    // the lava's glow: from the nearest bank, falling off with distance and height
    let w = halfW(p.y);
    let off = max((abs(a) - 1.0) * w, 0.0);
    let up = max(zt - lavaZ(p, 1.0), 0.0);
    col = rockLit(n, v, u.rock.x, ao, exp(-off / 0.05) * exp(-up / 0.04), normalize(vec3f(-sign(a), 0.0, -0.35)));
  }
  // haze far away
  col = mix(col, vec3f(0.012, 0.012, 0.016) * u.rock.w, 1.0 - exp(-dist * u.skin.w));
  return vec4f(col, 1.0);
}
