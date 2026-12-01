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
  lava4: vec4f, // secondary cracks per unit, their width, ropes per unit, squeeze where ropes start
}
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var texS: texture_2d<f32>;
@group(0) @binding(2) var texR: texture_2d<f32>;
@group(0) @binding(3) var texE: texture_2d<f32>;
@group(0) @binding(4) var texNear: texture_2d<f32>;
@group(0) @binding(5) var texMid: texture_2d<f32>;
@group(0) @binding(6) var texFar: texture_2d<f32>;
@group(0) @binding(7) var texLut: texture_2d<f32>;
@group(0) @binding(8) var samp: sampler;
@group(0) @binding(9) var texR2: texture_2d<f32>;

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
// the crust is plates, the cells of the seeds the flow carries; a crack is as wide as the surface is being pulled apart, and
// the heat across it falls off as a gaussian, so the colour is the blackbody's at the temperature there
fn lavaColor(p: vec2f, n0: vec3f, L: vec3f, view: vec3f, sh: f32, S: vec4f) -> vec3f {
  let uvc = uvOf(p);
  let Tc = S.z;
  let age = S.w;
  let Ts = r.lava3.w + (Tc - r.lava3.w) * exp(-age / r.lava1.w);
  let P = textureSampleLevel(texR, samp, uvc, 0.0);
  let E = textureSampleLevel(texE, samp, uvc, 0.0);
  // some borders between plates are not cracks at all (two plates, one), and the cracks differ in width
  let B = textureSampleLevel(texR2, samp, uvc, 0.0).xy;
  let live = smoothstep(r.lava1.x, r.lava1.x + 0.12, B.x);
  // (the ones pulled open are always cracks; the thin ones are the borders that were not merged)
  let wc = max(r.lava1.y * (0.35 + 1.3 * B.y * B.y) * live + r.lava1.z * E.x, 1e-5);
  let d = P.x;
  let prof = exp(-(d * d) / (wc * wc));
  let open = 1.0 - smoothstep(0.5 * wc, 1.3 * wc, d);
  // plates differ a little in temperature, and a slow marbling
  let Tp = max(Ts + (P.w - 0.5) * 0.1 + (fbm(p * 38.0) - 0.5) * 0.1, r.lava3.w);
  // the plate's own patch, in coordinates fixed to it: finer cracks that don't glow much, and ropes where the crust is squeezed
  let R2 = textureSampleLevel(texR2, samp, uvc, 0.0);
  let q = R2.zw + vec2f(P.w * 13.1, P.w * 7.3);
  let v2 = voronoi(q * r.lava4.x);
  let d2 = v2.d / r.lava4.x;
  let subOn = smoothstep(0.2, 0.5, hash21(vec2f(P.w, 4.0)));
  let w2 = r.lava4.y;
  let sub = exp(-(d2 * d2) / (w2 * w2)) * subOn;
  let vd = E.zw / max(length(E.zw), 1e-5);
  // ropes where the crust is squeezed, and on the shoulder of a lobe, where it bunches up as the front slows
  let shoulder = smoothstep(0.97, 0.85, n0.z) * smoothstep(0.004, 0.012, S.y);
  let squeeze = max(smoothstep(r.lava4.w, r.lava4.w * 4.0, E.y), shoulder);
  let rph = (dot(q, vd) * r.lava4.z + 1.8 * fbm(q * 90.0)) * 6.2831853;
  let ropeAmp = squeeze * (1.0 - open);
  // a crack is as open, and as hot, as the stress pulling it (Iben & O'Brien): borders under little stretch stay thin and dull
  let pull = clamp(smoothstep(0.03, 0.35, E.x) + 0.6 * pow(B.y, 3.0), 0.0, 1.0);
  let Tcrack = mix(mix(Tp, Tc, 0.35), Tc, pull);
  var T = mix(Tp, Tcrack, pow(prof, 1.2));
  T = mix(T, mix(Tp, Tc, 0.6), sub * (1.0 - prof));
  T += (0.5 - 0.5 * cos(rph)) * 0.05 * ropeAmp;
  let emit = bb(T);
  // each plate stands above its cracks, and is bevelled towards them
  let x = clamp(d / 0.006, 0.0, 1.0);
  let slope = 6.0 * x * (1.0 - x) / 0.006;
  let g = P.yz * slope * 0.0016 * r.lava3.x;
  let x2 = clamp(d2 / 0.002, 0.0, 1.0);
  let g2 = v2.n * (6.0 * x2 * (1.0 - x2) / 0.002) * 0.00015 * subOn;
  let gr = -vd * sin(rph) * r.lava4.z * 6.2831853 * 0.00012 * ropeAmp;
  let n = normalize(vec3f(n0.xy + (g - g2 + gr) * r.lava3.y, n0.z));
  let hv = normalize(L - view);
  let spec = pow(max(dot(n, hv), 0.0), 60.0) * 0.6 * sh * r.keyL.w * (1.0 - open);
  let diff = vec3f(0.03, 0.02, 0.02) * (max(dot(n, L), 0.0) * sh * r.keyL.w + r.keyC.w);
  let rim = r.lava2.w * (1.0 - smoothstep(0.003, 0.014, S.y));
  // highlights on the crust take the colour of what lights it: the cold sky, and the lava's own glow
  let glowC = glowAt(p) * 0.25;
  var col = emit + bb(Tc) * rim * 0.4 + diff + spec * (r.keyC.rgb * 0.5 + glowC);
  // the walls of a lobe: the crust laid from above would be smeared down them, so they get their own skin, torn upright as the
  // lobe swells, and a hot toe at the foot where the front breaks out
  let steep = 1.0 - smoothstep(0.35, 0.8, n0.z);
  if (steep > 0.001) {
    // along the wall without the normal (it jitters on a cliff): x + y runs along walls facing either way
    let along = p.x + p.y;
    let wv = voronoi(vec2f(along * 55.0, S.x * 20.0) + vec2f(fbm(p * 30.0), fbm(p * 30.0 + 3.3)) * 0.8);
    let tear = exp(-(wv.d * wv.d) / (0.07 * 0.07)) * step(0.45, hash21(vec2f(wv.id, 7.0)));
    let foot = 1.0 - smoothstep(0.002, 0.009, S.y + 0.004 * (fbm(p * 60.0) - 0.5));
    // what breaks out is the lobe's hot inside, not the cooled average at its front
    let Tin = max(Tc, 0.9);
    let Tw = mix(min(Ts, Tc) * 0.8 + (wv.id - 0.5) * 0.06, Tin, max(tear * 0.8, foot * 0.95));
    let hw = normalize(L - view);
    let nw = normalize(n0 + vec3f(wv.n * 0.15, 0.0));
    let specw = pow(max(dot(nw, hw), 0.0), 80.0) * 0.15 * sh * r.keyL.w;
    // the hot skin at the foot is wet and glossy: it mirrors the glow around it at grazing angles
    let fres = 0.04 + 0.96 * pow(1.0 - max(dot(nw, -view), 0.0), 5.0);
    let wet = max(foot, tear);
    let sheen = glowAt(p) * fres * 0.6 * wet + pow(max(dot(nw, hw), 0.0), 140.0) * 0.8 * wet * bb(Tin) * 0.3;
    let wall = bb(Tw) + vec3f(0.012, 0.01, 0.01) * (max(dot(nw, L), 0.0) * sh * r.keyL.w + r.keyC.w) + specw * (r.keyC.rgb * 0.5 + glowC) + sheen;
    col = mix(col, wall, steep);
  }
  return col;
}

// ---- the rock: black cooled lava, folded into ropes along the lines of equal height ----
fn rockColor(p: vec2f, n0: vec3f, L: vec3f, sh: f32, s: f32) -> vec3f {
  let ph = (s * 190.0 + 2.2 * fbm(p * 22.0) + 0.6 * fbm(p * 70.0)) * 6.2831853;
  let rope = cos(ph);
  let ridge = pow(0.5 + 0.5 * rope, 1.6);
  // slope of the folds: across the lines of equal height, which are across the flow
  let gz = n0.xy / max(n0.z, 0.2);
  let fold = -gz * 190.0 * 6.2831853 * (-sin(ph)) * 0.0011;
  let f0 = fbm(p * 90.0);
  let fx = fbm(p * 90.0 + vec2f(0.03, 0.0));
  let fy = fbm(p * 90.0 + vec2f(0.0, 0.03));
  let grain = vec2f(fx - f0, fy - f0) / 0.03 * 0.01;
  let n = normalize(vec3f(n0.xy + fold * 1.0 - grain, n0.z));
  let albedo = vec3f(0.035, 0.036, 0.04) * (0.5 + 0.9 * fbm(p * 14.0)) * (0.7 + 0.5 * ridge);
  let gl = glowAt(p) * r.lava3.z;
  let e = 0.05;
  let gx = glowMid(p + vec2f(e, 0.0)) - glowMid(p - vec2f(e, 0.0));
  let gy = glowMid(p + vec2f(0.0, e)) - glowMid(p - vec2f(0.0, e));
  let Lg = normalize(vec3f(gx, gy, 0.0) / (glowMid(p) + 0.03) * 0.12 + vec3f(0.0, 0.0, 0.5));
  let wrap = 0.25 + 0.75 * max(dot(n, Lg), 0.0);
  let key = r.keyC.rgb * r.keyL.w * max(dot(n, L), 0.0) * sh;
  // black rock is glossy: a lit ridge throws a sheen of the lava's colour
  let sheen = gl * pow(max(dot(n, Lg), 0.0), 8.0) * (0.1 + 0.25 * ridge);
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
  var col = rockColor(p, n0, L, sh, S.x - S.y);
  if (wetness > 0.001) {
    col = mix(col, lavaColor(p, n0, L, d, sh, S), wetness);
  }
  return vec4f(col, 1.0);
}
