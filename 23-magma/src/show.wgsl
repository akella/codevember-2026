// The picture: the surface the sim keeps (rock plus lava) is ray marched, then the lava is shaded as a crust of plates over a
// body at the temperature of the flow. Each plate layer is a voronoi pattern in the coordinates carried with the surface;
// the crack between plates is as wide as the strain has pulled it open, and the heat across it falls off as a gaussian,
// so the colour comes out of the blackbody table (Planck, through the CIE curves) and not out of a ramp.

struct R {
  eye: vec4f, // xyz, tan of half the field of view
  right: vec4f,
  up: vec4f,
  fore: vec4f,
  size: vec4f, // width, height, aspect, time
  dom: vec4f, // length of the domain, top of the rock, size of a cell, 1 / length
  keyL: vec4f, // towards the light, strength
  keyC: vec4f, // colour, ambient
  lava1: vec4f, // plates per unit, crack width, opening, tauS
  lava2: vec4f, // gain, kelvin at 0, kelvin at 1, rim
  lava3: vec4f, // tauC, bump, glow on the rock, floor temperature
}
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var texS: texture_2d<f32>;
@group(0) @binding(2) var texU: texture_2d<f32>;
@group(0) @binding(3) var texE: texture_2d<f32>;
@group(0) @binding(4) var texNear: texture_2d<f32>;
@group(0) @binding(5) var texMid: texture_2d<f32>;
@group(0) @binding(6) var texFar: texture_2d<f32>;
@group(0) @binding(7) var texLut: texture_2d<f32>;
@group(0) @binding(8) var samp: sampler;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn uvOf(p: vec2f) -> vec2f { return vec2f(p.x, p.y * r.dom.w); }
fn surf(p: vec2f) -> vec4f { return textureSampleLevel(texS, samp, uvOf(p), 0.0); }
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

// light of a body at temperature T (0..1 here is the table's range, whatever the page maps it to)
fn bb(T: f32) -> vec3f {
  let k = mix(r.lava2.y, r.lava2.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * r.lava2.x;
}

fn glowAt(p: vec2f) -> vec3f {
  let uv = uvOf(p);
  return textureSampleLevel(texNear, samp, uv, 0.0).rgb * 0.5 + textureSampleLevel(texMid, samp, uv, 0.0).rgb * 0.9 + textureSampleLevel(texFar, samp, uv, 0.0).rgb * 1.4;
}
fn glowMid(p: vec2f) -> f32 { return lum(textureSampleLevel(texMid, samp, uvOf(p), 0.0).rgb); }

fn normalAt(p: vec2f) -> vec3f {
  let e = r.dom.z * 1.5;
  let gx = surf(p + vec2f(e, 0.0)).x - surf(p - vec2f(e, 0.0)).x;
  let gy = surf(p + vec2f(0.0, e)).x - surf(p - vec2f(0.0, e)).x;
  return normalize(vec3f(-gx / (2.0 * e), -gy / (2.0 * e), 1.0));
}

fn shadow(p0: vec3f, L: vec3f) -> f32 {
  var t = 0.006;
  var res = 1.0;
  for (var i = 0; i < 26; i++) {
    let q = p0 + L * t;
    if (q.z > r.dom.y) { break; }
    let gap = q.z - surf(q.xy).x;
    res = min(res, 7.0 * gap / t);
    if (res < 0.0) { return 0.0; }
    t += clamp(gap * 0.9, 0.005, 0.07);
  }
  return clamp(res, 0.0, 1.0);
}

// ---- the lava ----
struct Lay {
  emit: vec3f,
  g: vec2f,
}
fn layer(m: vec2f, eps: f32, Tc: f32, Ts: f32) -> Lay {
  let v = voronoi(m * r.lava1.x);
  let wc = r.lava1.y + r.lava1.z * pow(eps, 0.85);
  let prof = exp(-(v.d * v.d) / (wc * wc));
  var Tp = Ts + (v.id - 0.5) * 0.07 + (fbm(m * 2.4) - 0.5) * 0.14;
  Tp = max(Tp, r.lava3.w);
  let T = mix(Tp, Tc, pow(prof, 1.3));
  // each plate stands a little above its cracks
  let x = clamp(v.d / 0.2, 0.0, 1.0);
  let slope = 6.0 * x * (1.0 - x) / 0.2;
  return Lay(bb(T), -v.n * slope * r.lava1.x * 0.003);
}

fn lavaColor(p: vec2f, n0: vec3f, L: vec3f, view: vec3f, sh: f32, S: vec4f) -> vec3f {
  let uvc = uvOf(p);
  let U = textureSampleLevel(texU, samp, uvc, 0.0);
  let E = textureSampleLevel(texE, samp, uvc, 0.0);
  let Tc = S.z;
  let age = S.w;
  let Ts = r.lava3.w + (Tc - r.lava3.w) * exp(-age / r.lava1.w);
  // one layer wins where they overlap, so two networks of cracks aren't seen through each other
  let wa = smoothstep(0.3, 0.7, select(0.5, E.z / (E.z + E.w), E.z + E.w > 1e-3));
  let la = layer(U.xy, E.x, Tc, Ts);
  let lb = layer(U.zw, E.y, Tc, Ts);
  let emit = la.emit * wa + lb.emit * (1.0 - wa);
  let g = la.g * wa + lb.g * (1.0 - wa);
  let n = normalize(vec3f(n0.xy - g * r.lava3.y, n0.z));
  let hv = normalize(L - view);
  let spec = pow(max(dot(n, hv), 0.0), 40.0) * 0.5 * sh * r.keyL.w;
  let diff = vec3f(0.03, 0.02, 0.02) * (max(dot(n, L), 0.0) * sh * r.keyL.w + r.keyC.w);
  let rim = r.lava2.w * (1.0 - smoothstep(0.003, 0.014, S.y));
  return emit + bb(Tc) * rim * 0.4 + diff + vec3f(spec) * r.keyC.rgb;
}

// ---- the rock ----
fn rockColor(p: vec2f, n0: vec3f, L: vec3f, sh: f32) -> vec3f {
  let v = voronoi(p * 7.0);
  let wcell = v.d / 7.0;
  let crack = 1.0 - smoothstep(0.0012, 0.0055, wcell);
  let f0 = fbm(p * 60.0);
  let fx = fbm(p * 60.0 + vec2f(0.04, 0.0));
  let fy = fbm(p * 60.0 + vec2f(0.0, 0.04));
  let bump = vec2f(fx - f0, fy - f0) / 0.04 * 0.012;
  let edge = 1.0 - smoothstep(0.0, 0.1, v.d);
  let n = normalize(vec3f(n0.xy - bump - v.n * edge * 0.25, n0.z));
  let albedo = vec3f(0.05, 0.052, 0.06) * (0.45 + 1.1 * fbm(p * 18.0)) * (1.0 - 0.85 * crack);
  // light from the lava, coming from where it is brightest
  let gl = glowAt(p) * r.lava3.z;
  let e = 0.05;
  let gx = glowMid(p + vec2f(e, 0.0)) - glowMid(p - vec2f(e, 0.0));
  let gy = glowMid(p + vec2f(0.0, e)) - glowMid(p - vec2f(0.0, e));
  let Lg = normalize(vec3f(gx, gy, 0.0) / (glowMid(p) + 0.03) * 0.12 + vec3f(0.0, 0.0, 0.5));
  let wrap = 0.3 + 0.7 * max(dot(n, Lg), 0.0);
  let key = r.keyC.rgb * r.keyL.w * max(dot(n, L), 0.0) * sh;
  let sheen = gl * pow(max(dot(n, Lg), 0.0), 6.0) * 0.12;
  return albedo * (key + gl * wrap + r.keyC.w) + sheen;
}

@fragment
fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let res = r.size.xy;
  let ndc = vec2f(fp.x / res.x * 2.0 - 1.0, 1.0 - fp.y / res.y * 2.0);
  let d = normalize(r.fore.xyz + (r.right.xyz * ndc.x * r.size.z + r.up.xyz * ndc.y) * r.eye.w);
  let ro = r.eye.xyz;
  let Ly = r.dom.x;
  let zTop = r.dom.y;
  var t = 0.0;
  if (ro.z > zTop) {
    if (d.z > -1e-4) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    t = (zTop - ro.z) / d.z;
  }
  let hd = max(length(d.xy), 1e-4);
  let desc = max(-d.z, 0.0) / hd;
  var hit = false;
  var tp = t;
  for (var i = 0; i < 260; i++) {
    let p = ro + d * t;
    if (p.z < 0.0 || p.x < -1.0 || p.x > 2.0 || p.y < -1.0 || p.y > Ly + 1.0) { break; }
    let gap = p.z - surf(p.xy).x;
    if (gap < 0.0003) {
      hit = true;
      break;
    }
    tp = t;
    t += max(gap / (1.4 + desc), 0.3 * r.dom.z) / hd;
  }
  if (!hit) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  var a = tp;
  var b = t;
  for (var k = 0; k < 6; k++) {
    let m = 0.5 * (a + b);
    let q = ro + d * m;
    if (q.z - surf(q.xy).x < 0.0) { b = m; } else { a = m; }
  }
  let p3 = ro + d * b;
  let p = p3.xy;
  let S = surf(p);
  let n0 = normalAt(p);
  let L = normalize(r.keyL.xyz);
  let sh = shadow(p3 + n0 * 0.002, L);
  let wetness = smoothstep(0.0012, 0.0045, S.y);
  var col = rockColor(p, n0, L, sh);
  if (wetness > 0.001) {
    col = mix(col, lavaColor(p, n0, L, d, sh, S), wetness);
  }
  return vec4f(col, 1.0);
}
