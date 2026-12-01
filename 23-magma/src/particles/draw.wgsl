// The picture of the particle lava. Passes: the glow the lava gives out (a top-down map, blurred, for the rock to be lit by);
// the rock (ray marched height field, with its distance); the particles as spheres (nearest surface, its temperature);
// a bilateral smoothing of those; and the shading of that surface as lava over the rock.

struct R {
  eye: vec4f, // xyz, tan of half the field of view
  right: vec4f,
  up: vec4f,
  fore: vec4f,
  size: vec4f, // width, height, aspect, time
  dom: vec4f, // length of the domain, top of the rock, size of a cell, 1 / length
  keyL: vec4f,
  keyC: vec4f, // colour, ambient
  lava2: vec4f, // gain, kelvin at 0, kelvin at 1, glow per particle
  lava3: vec4f, // bump, glow on the rock, floor temperature, radius of a sphere
  part: vec4f, // far, smoothing radius in pixels, depth tolerance, density below which a particle is spray
  part2: vec4f, // plates per unit of material, crack width in material units, temperature below which there is crust, temperature of a crack
  vp: mat4x4f,
}
const TX = 512;
const TY = 870;
const FAR = 8.0;
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var<storage, read> pos2: array<vec4f>;
@group(0) @binding(2) var<storage, read> hgt: array<f32>;
@group(0) @binding(3) var texLut: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var texNear: texture_2d<f32>;
@group(0) @binding(6) var texMid: texture_2d<f32>;
@group(0) @binding(7) var texFar: texture_2d<f32>;
@group(0) @binding(8) var texRock: texture_2d<f32>; // rgb colour, a distance
@group(0) @binding(9) var texPart: texture_2d<f32>; // distance, temperature, hash
@group(0) @binding(10) var texSm: texture_2d<f32>;
@group(0) @binding(11) var<storage, read> vel: array<vec4f>; // w: density against rest
@group(0) @binding(12) var<storage, read> mtl: array<vec4f>; // material coordinates

fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn bb(T: f32) -> vec3f {
  let k = mix(r.lava2.y, r.lava2.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * r.lava2.x;
}
fn rayDir(px: vec2f) -> vec3f {
  let ndc = vec2f(px.x / r.size.x * 2.0 - 1.0, 1.0 - px.y / r.size.y * 2.0);
  return normalize(r.fore.xyz + (r.right.xyz * ndc.x * r.size.z + r.up.xyz * ndc.y) * r.eye.w);
}
fn uvOf(p: vec2f) -> vec2f { return vec2f(p.x, p.y * r.dom.w); }
fn glowAt(p: vec2f) -> vec3f {
  let uv = uvOf(p);
  return textureSampleLevel(texNear, samp, uv, 0.0).rgb * 0.5 + textureSampleLevel(texMid, samp, uv, 0.0).rgb * 0.9 + textureSampleLevel(texFar, samp, uv, 0.0).rgb * 1.4;
}
fn glowMid(p: vec2f) -> f32 { return lum(textureSampleLevel(texMid, samp, uvOf(p), 0.0).rgb); }

// ---- the rock's height ----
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
fn normalAt(p: vec2f) -> vec3f {
  let e = r.dom.z * 1.5;
  let gx = hAt(p + vec2f(e, 0.0)) - hAt(p - vec2f(e, 0.0));
  let gy = hAt(p + vec2f(0.0, e)) - hAt(p - vec2f(0.0, e));
  return normalize(vec3f(-gx / (2.0 * e), -gy / (2.0 * e), 1.0));
}
fn shadow(p0: vec3f, L: vec3f) -> f32 {
  var t = 0.006;
  var res = 1.0;
  for (var i = 0; i < 26; i++) {
    let q = p0 + L * t;
    if (q.z > r.dom.y) { break; }
    let gap = q.z - hAt(q.xy);
    res = min(res, 7.0 * gap / t);
    if (res < 0.0) { return 0.0; }
    t += clamp(gap * 0.9, 0.005, 0.07);
  }
  return clamp(res, 0.0, 1.0);
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// ---- the glow map: each particle a soft spot seen from above ----
struct GOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) T: f32,
}
@vertex
fn vsGlow(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> GOut {
  var o: GOut;
  let q = pos2[ii];
  o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  if (q.x < -5.0) { return o; }
  let c = vec2f(select(-1.0, 1.0, (vi & 1u) != 0u), select(-1.0, 1.0, (vi & 2u) != 0u));
  let rad = 0.05;
  o.pos = vec4f(q.x * 2.0 - 1.0 + c.x * rad * 2.0, 1.0 - 2.0 * q.y * r.dom.w - c.y * rad * 2.0 * r.dom.w, 0.0, 1.0);
  o.uv = c;
  o.T = q.w;
  return o;
}
@fragment
fn fsGlow(in: GOut) -> @location(0) vec4f {
  let w = exp(-dot(in.uv, in.uv) * 3.0);
  return vec4f(bb(in.T) * w * r.lava2.w, 1.0);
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
  // ropes: the rock's own height, folded
  let rope = cos((hAt(p) * 190.0 + 2.2 * fbm(p * 22.0) + 0.6 * fbm(p * 70.0)) * 6.2831853);
  let n = normalize(vec3f(n0.xy - bump - v.n * edge * 0.25 + vec2f(0.0, 0.0) * rope, n0.z));
  let albedo = vec3f(0.05, 0.052, 0.06) * (0.45 + 1.1 * fbm(p * 18.0)) * (1.0 - 0.85 * crack) * (0.75 + 0.25 * rope);
  let gl = glowAt(p) * r.lava3.y;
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
fn fsRock(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let d = rayDir(fp.xy);
  let ro = r.eye.xyz;
  let Ly = r.dom.x;
  let zTop = r.dom.y;
  var t = 0.0;
  if (ro.z > zTop) {
    if (d.z > -1e-4) { return vec4f(0.0, 0.0, 0.0, 1e9); }
    t = (zTop - ro.z) / d.z;
  }
  let hd = max(length(d.xy), 1e-4);
  let desc = max(-d.z, 0.0) / hd;
  var hit = false;
  var tp = t;
  for (var i = 0; i < 260; i++) {
    let p = ro + d * t;
    if (p.z < 0.0 || p.x < -1.0 || p.x > 2.0 || p.y < -1.0 || p.y > Ly + 1.0) { break; }
    let gap = p.z - hAt(p.xy);
    if (gap < 0.0003) {
      hit = true;
      break;
    }
    tp = t;
    t += max(gap / (1.4 + desc), 0.3 * r.dom.z) / hd;
  }
  if (!hit) { return vec4f(0.0, 0.0, 0.0, 1e9); }
  var a = tp;
  var b = t;
  for (var k = 0; k < 6; k++) {
    let m = 0.5 * (a + b);
    let q = ro + d * m;
    if (q.z - hAt(q.xy) < 0.0) { b = m; } else { a = m; }
  }
  let p3 = ro + d * b;
  let n0 = normalAt(p3.xy);
  let L = normalize(r.keyL.xyz);
  let sh = shadow(p3 + n0 * 0.002, L);
  return vec4f(rockColor(p3.xy, n0, L, sh), b);
}

// ---- the particles as spheres ----
struct POut {
  @builtin(position) pos: vec4f,
  @location(0) c: vec3f,
  @location(1) T: f32,
  @location(2) m: vec2f,
}
@vertex
fn vsPart(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
  var o: POut;
  let q = pos2[ii];
  o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  if (q.x < -5.0 || vel[ii].w < r.part.w) { return o; }
  let c = vec2f(select(-1.0, 1.0, (vi & 1u) != 0u), select(-1.0, 1.0, (vi & 2u) != 0u));
  let w = q.xyz + (r.right.xyz * c.x + r.up.xyz * c.y) * r.lava3.w * 1.45;
  o.pos = r.vp * vec4f(w, 1.0);
  o.c = q.xyz;
  o.T = q.w;
  o.m = mtl[ii].xy;
  return o;
}
struct FOut {
  @location(0) col: vec4f,
  @builtin(frag_depth) depth: f32,
}
@fragment
fn fsPart(in: POut) -> FOut {
  let d = rayDir(in.pos.xy);
  let oc = in.c - r.eye.xyz;
  let b = dot(oc, d);
  let h2 = dot(oc, oc) - b * b;
  let R = r.lava3.w;
  if (h2 > R * R) { discard; }
  let t = b - sqrt(R * R - h2);
  if (t > textureLoad(texRock, vec2i(in.pos.xy), 0).w) { discard; }
  var o: FOut;
  o.col = vec4f(t, in.T, in.m.x, in.m.y);
  o.depth = clamp(t / FAR, 0.0, 1.0);
  return o;
}

// ---- smoothing the surface: gaussian in the picture, and in the distance ----
fn smoothDir(src: texture_2d<f32>, fp: vec4f, dir: vec2i) -> vec4f {
  let px = vec2i(fp.xy);
  let c = textureLoad(src, px, 0);
  if (c.x > 1e8) { return c; }
  let rad = i32(r.part.y);
  var acc = vec4f(0.0);
  var wsum = 0.0;
  for (var k = -rad; k <= rad; k++) {
    let q = textureLoad(src, clamp(px + dir * k, vec2i(0), vec2i(r.size.xy) - 1), 0);
    if (q.x > 1e8) { continue; }
    let dd = (q.x - c.x) / r.part.z;
    let w = exp(-f32(k * k) / (0.5 * f32(rad * rad) + 1.0)) * exp(-dd * dd);
    acc += q * w;
    wsum += w;
  }
  return acc / max(wsum, 1e-6);
}
@fragment
fn fsSmoothH(@builtin(position) fp: vec4f) -> @location(0) vec4f { return smoothDir(texPart, fp, vec2i(1, 0)); }
@fragment
fn fsSmoothV(@builtin(position) fp: vec4f) -> @location(0) vec4f { return smoothDir(texSm, fp, vec2i(0, 1)); }

// ---- the lava ----
fn surfPos(px: vec2i, fallback: vec3f) -> vec3f {
  let q = textureLoad(texSm, clamp(px, vec2i(0), vec2i(r.size.xy) - 1), 0);
  if (q.x > 1e8) { return fallback; }
  return r.eye.xyz + rayDir(vec2f(px) + 0.5) * q.x;
}

@fragment
fn fsShade(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let px = vec2i(fp.xy);
  let rock = textureLoad(texRock, px, 0);
  let S = textureLoad(texSm, px, 0);
  if (S.x > 1e8 || S.x > rock.w + 0.002) { return vec4f(rock.rgb, 1.0); }
  let d = rayDir(fp.xy);
  let p = r.eye.xyz + d * S.x;
  let pxp = surfPos(px + vec2i(2, 0), p);
  let pxm = surfPos(px - vec2i(2, 0), p);
  let pyp = surfPos(px + vec2i(0, 2), p);
  let pym = surfPos(px - vec2i(0, 2), p);
  var dx = pxp - pxm;
  var dy = pyp - pym;
  var n = normalize(cross(dy, dx));
  if (dot(n, d) > 0.0) { n = -n; }
  let T = clamp(S.y, 0.0, 1.4);
  let cold = 1.0 - smoothstep(0.22, 0.65, T);
  // the crust: plates in the coordinates the surface carries, cracks as wide as the surface has been pulled
  let m = S.zw;
  let mxp = textureLoad(texSm, clamp(px + vec2i(2, 0), vec2i(0), vec2i(r.size.xy) - 1), 0).zw;
  let mxm = textureLoad(texSm, clamp(px - vec2i(2, 0), vec2i(0), vec2i(r.size.xy) - 1), 0).zw;
  let myp = textureLoad(texSm, clamp(px + vec2i(0, 2), vec2i(0), vec2i(r.size.xy) - 1), 0).zw;
  let mym = textureLoad(texSm, clamp(px - vec2i(0, 2), vec2i(0), vec2i(r.size.xy) - 1), 0).zw;
  let Wm = mat2x2f(mxp - mxm, myp - mym); // material change over a step in the picture
  let Ww = mat2x2f((pxp - pxm).xy, (pyp - pym).xy); // and the ground's
  let detW = Ww[0].x * Ww[1].y - Ww[0].y * Ww[1].x;
  let detM = Wm[0].x * Wm[1].y - Wm[0].y * Wm[1].x;
  let k = sqrt(clamp(abs(detM) / max(abs(detW), 1e-9), 0.02, 4.0)); // material per world
  // plates as in march.html: a warped domain (irregular plates), finer cracks inside about half of them, skins that nucleate as patches
  let kp = r.part2.x;
  let wq = vec2f(fbm(m * 22.0), fbm(m * 22.0 + vec2f(5.2, 1.3))) - 0.5;
  let mw = m + wq * (1.6 / kp);
  let v = voronoi(mw * kp);
  let v2 = voronoi(mw * kp * 2.7 + vec2f(11.0, 3.0));
  let dm = v.d / kp; // in material units
  let dm2 = select(1.0, v2.d / (kp * 2.7), hash21(vec2f(v.id, 3.0)) < 0.55);
  let wc = r.part2.y * (0.6 + 1.2 * hash21(vec2f(v.id, 5.0)));
  let w2 = wc * 0.45;
  let prof = max(exp(-(dm * dm) / (wc * wc)), 0.6 * exp(-(dm2 * dm2) / (w2 * w2)));
  let crust = 1.0 - smoothstep(r.part2.z, r.part2.z + 0.15, T + 0.1 * (fbm(m * 9.0) - 0.5));
  // the plates are darker than the temperature that carried them; the cracks show the core
  var Tp = T * mix(1.0, r.size.w, crust);
  Tp = mix(Tp, r.part2.w, prof * crust);
  // the plates stand a little above the cracks
  let edge = clamp(dm / (wc * 6.0), 0.0, 1.0);
  n = normalize(n + vec3f(v.n * (1.0 - edge) * 0.0, 0.0));
  let q = p.xy * 90.0;
  let f0 = fbm(q);
  let bump = vec2f(fbm(q + vec2f(0.1, 0.0)) - f0, fbm(q + vec2f(0.0, 0.1)) - f0) * 10.0 * r.lava3.x * cold;
  n = normalize(n + vec3f(bump, 0.0) * 0.25);
  let L = normalize(r.keyL.xyz);
  let h = normalize(L - d);
  let spec = pow(max(dot(n, h), 0.0), 50.0) * 0.35 * r.keyL.w * (0.4 + 0.6 * cold);
  let fres = pow(1.0 - max(dot(n, -d), 0.0), 4.0);
  let gl = glowAt(p.xy) * r.lava3.y;
  let diff = vec3f(0.03, 0.022, 0.02) * (max(dot(n, L), 0.0) * r.keyL.w + r.keyC.w) + vec3f(0.02, 0.012, 0.008) * gl;
  let emit = bb(Tp);
  _ = k;
  return vec4f(emit + diff + vec3f(spec) * r.keyC.rgb + vec3f(fres * 0.015), 1.0);
}
