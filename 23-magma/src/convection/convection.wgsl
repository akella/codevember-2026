// The convection cell shown as a block cut out of the ground (a geological block diagram): the front face is the cut
// through the melt, where the simulated temperature glows through the blackbody table; the right face is the same flow
// continued round the corner (the side wall is a free-slip mirror, so the field mirrored about it carries on); the top
// is the crust of the lava lake, whose cracks open over the upwellings and wrinkle where the crust converges and sinks;
// under the melt is a floor of basalt. The block stands on dark ground lit by its own glow. Ray traced analytically.

struct U {
  ivp: mat4x4f,
  eye: vec4f, // camera, time
  lava: vec4f, // gain, kelvin of the coldest melt, of the hottest, gamma of the temperature
  rock: vec4f, // albedo, roughness, glow on the rock, sky
  key: vec4f, // direction to the light, strength
  blk: vec4f, // width, height, depth, floor thickness
  crk: vec4f, // crack width, plates per width, streak strength, solid darkening
  misc: vec4f, // 1/width, 1/height of the target, ground glow, crust jaggedness
  dbg: vec4f, // debug view: 1 temperature, 2 dyes and solid, 3 the speed
  misc2: vec4f, // flow banding, depth of the translucency, its absorption per layer, -
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var fld: texture_2d<f32>;
@group(0) @binding(2) var lut: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var<storage, read> crust: array<vec4f>;
@group(0) @binding(5) var glowT: texture_2d<f32>;
@group(0) @binding(6) var glowOut: texture_storage_2d<rgba32float, write>;

const PI = 3.14159265;

fn bbK(kel: f32) -> vec3f {
  let x = clamp((kel - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(lut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x;
}
fn kelvin(T: f32) -> f32 {
  return mix(u.lava.y, u.lava.z, pow(clamp(T, 0.0, 1.3), u.lava.w));
}

// what the melt gives out at a point of the section (uv over the cell, 0..1)
fn emitAt(f: vec4f) -> vec3f {
  // the streak dye folds fibres through the plumes; the coarse dye shades whole tongues of melt
  // and flow banding: fine layers that follow the isotherms and the dye, so they fold with every fold of the melt
  let band = n2(vec2f(f.x * 70.0 + f.y * 25.0, f.z * 4.0)) * 0.6 + n2(vec2f(f.x * 190.0 + f.y * 60.0, 7.0)) * 0.4 - 0.5;
  var T = f.x + (f.y - 0.5) * u.crk.z * 0.08 * smoothstep(0.25, 0.75, f.x) - (f.z - 0.5) * u.crk.z * 0.05 + band * u.misc2.x * 0.06;
  T -= f.w * u.crk.w;
  return bbK(kelvin(T)) * max(1.0 + (f.y - 0.5) * 0.3 * u.crk.z + band * u.misc2.x * 0.5, 0.0);
}

// ---- the glow, averaged over patches, for the light the block throws on the ground and on its own rock ----
@compute @workgroup_size(8, 8)
fn kGlow(@builtin(global_invocation_id) g: vec3u) {
  let sz = textureDimensions(glowOut);
  if (g.x >= sz.x || g.y >= sz.y) { return; }
  var e = vec3f(0.0);
  for (var j = 0; j < 8; j++) {
    for (var i = 0; i < 8; i++) {
      let uv = (vec2f(g.xy) + (vec2f(f32(i), f32(j)) + 0.5) / 8.0) / vec2f(sz);
      e += emitAt(textureSampleLevel(fld, samp, uv, 0.0));
    }
  }
  textureStore(glowOut, g.xy, vec4f(e / 64.0, 1.0));
}
fn glowAt(uv: vec2f) -> vec3f {
  return textureSampleLevel(glowT, samp, uv, 0.0).rgb;
}

fn h21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
fn n2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2f(1.0, 0.0)), w.x), mix(h21(i + vec2f(0.0, 1.0)), h21(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn fbm2(p0: vec2f) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i++) {
    s += a * n2(p);
    p = p * 2.07 + vec2f(13.1, 7.7);
    a *= 0.5;
  }
  return s / 0.97;
}
// distance to the nearest cell border (irregular cells), and the cell's number
fn cells(x: vec2f) -> vec2f {
  let n = floor(x);
  let f = fract(x);
  var mr = vec2f(0.0);
  var mg = vec2f(0.0);
  var md = 8.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let o = vec2f(h21(n + g), h21(n + g + 31.7));
      let r = g + o - f;
      let d = dot(r, r);
      if (d < md) { md = d; mr = r; mg = g; }
    }
  }
  var ed = 8.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      let o = vec2f(h21(n + g), h21(n + g + 31.7));
      let r = g + o - f;
      let dm = mr - r;
      if (dot(dm, dm) > 1e-5) {
        ed = min(ed, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return vec2f(ed, h21(n + mg));
}

fn crustAt(uu: f32) -> vec4f {
  let x = clamp(uu, 0.0, 1.0) * f32(arrayLength(&crust) / 2u) - 0.5;
  let n = arrayLength(&crust) / 2u;
  let k = u32(clamp(floor(x), 0.0, f32(n - 1u)));
  let k1 = min(k + 1u, n - 1u);
  return mix(crust[k], crust[k1], clamp(x - floor(x), 0.0, 1.0));
}

// dark satin rock: dim sky, a key light, the glow that reaches it (gl), clamped sheen at grazing angles
fn rockShade(n: vec3f, v: vec3f, alb: vec3f, gl: vec3f, rough: f32) -> vec3f {
  let sky = vec3f(0.16, 0.18, 0.23) * u.rock.w;
  let l = u.key.xyz;
  let ndl = max(dot(n, l), 0.0);
  let hv = normalize(l + v);
  let sp = pow(max(dot(n, hv), 0.0), 2.0 / max(rough * rough, 0.002)) * (1.0 - rough) * 0.25;
  let F = min(0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0), 0.25);
  var c = alb * (sky * (0.5 + 0.5 * n.z) + vec3f(1.0, 0.92, 0.85) * u.key.w * ndl + gl * u.rock.z);
  c += (sp * u.key.w * ndl + F * 0.3) * (sky + gl * u.rock.z * 0.4);
  return c;
}

// the crack network of the crust (how much of a crack is here, 0..1): warped irregular plates of two sizes, the
// smaller only in some plates, cracks of uneven width that open wider where the crust is pulled apart
fn crackNet(q0: vec2f, pull: f32) -> vec2f {
  let q = q0 + 0.9 * (vec2f(fbm2(q0 * 0.55), fbm2(q0 * 0.55 + 5.2)) - 0.5);
  let a = cells(q * 0.8);
  let b = cells(q * 2.3 + 11.0);
  let ha = h21(vec2f(a.y, 1.0));
  let w = u.crk.x * (0.45 + 0.9 * ha) * (1.0 + 2.5 * pull);
  var c = 1.0 - smoothstep(0.0, w, a.x);
  // some stretches of crack have closed up again
  let open = mix(0.3, 1.0, smoothstep(0.25, 0.6, n2(q * 5.0 + 3.0)));
  c *= open;
  let fine = (1.0 - smoothstep(0.0, w * 0.4, b.x)) * step(0.45, ha) * 0.6;
  // and the plates are still warm along their edges
  let near = (1.0 - smoothstep(0.0, w * 5.0, a.x)) * open;
  return vec2f(max(c, fine * mix(0.4, 1.0, n2(q * 9.0))), near);
}

// how deep the crust reaches (in units of the cell's height): a skin that thickens where the melt under it is cold and
// where it converges, thins to nothing where hot melt wells up under it
fn crustThick(cr: vec4f, wob: f32) -> f32 {
  let FYf = f32(textureDimensions(fld).y);
  let jag = u.misc.w * (fbm2(vec2f(cr.x * 0.035, wob)) - 0.5) * 2.0;
  let hot = smoothstep(0.42, 0.72, cr.z);
  let squeeze = clamp(-cr.w * 120.0, 0.0, 1.0);
  return max(0.022 * (1.0 + jag) * (1.0 - 0.85 * hot) * (1.0 + squeeze) + cr.y / FYf * 0.5, 0.0);
}
// the melt seen through cracks is never much colder than the interior
fn crackT(cr: vec4f) -> f32 {
  return mix(0.56, 1.05, smoothstep(0.35, 0.8, cr.z));
}

// ---- the section (front or side face): uv over the cell, s = position along the face for the rock textures ----
fn section(uv: vec2f, s: f32, n: vec3f, v: vec3f, par: vec2f) -> vec3f {
  let W = u.blk.x;
  let H = u.blk.y;
  let F = u.blk.w;
  if (u.dbg.x > 0.5) {
    let f = textureSampleLevel(fld, samp, uv, 0.0);
    if (u.dbg.x < 1.5) { return vec3f(f.x * f.x) * 0.3; }
    return f.yzw;
  }
  // the floor: basalt, with a ragged top against the melt
  let edge = 0.008 + 0.014 * fbm2(vec2f(s * 9.0, 1.0)) + 0.005 * n2(vec2f(s * 60.0, 3.0));
  let fv = textureSampleLevel(fld, samp, vec2f(uv.x, 0.012), 0.0);
  if (uv.y < edge) {
    let depth = (edge - uv.y) * H; // world units under the melt
    let strat = fbm2(vec2f(s * 7.0, uv.y * H * 40.0 + fbm2(vec2f(s * 3.0, 2.0)) * 2.0));
    let alb = vec3f(0.024, 0.02, 0.018) * (0.5 + 0.9 * strat);
    let gl = glowAt(vec2f(uv.x, 0.02)) * exp(-depth / (0.2 * F)) * 0.15;
    var c = rockShade(n, v, alb, gl, u.rock.y + 0.3 * strat);
    // the floor is hot where the melt touches it, and the heat soaks down a little way, along cracks deeper
    let fis = 1.0 - smoothstep(0.0, 0.06, cells(vec2f(s * 30.0, uv.y * H * 30.0)).x);
    let Tf = max(fv.x, 0.8) * exp(-depth / (F * mix(0.08, 0.35, fis))) * (0.9 + 0.1 * strat);
    c += bbK(kelvin(Tf));
    return c;
  }
  // the crust under the roof: thicker where the melt under it is cold, ragged at the bottom
  let cr = crustAt(uv.x);
  let thick = crustThick(cr, 0.0);
  let top = 1.0 - uv.y;
  let f = textureSampleLevel(fld, samp, uv, 0.0);
  // the melt is a little translucent: its glow is gathered over a shallow depth along the refracted ray, so the
  // section has depth and the cold skin of the cut lies over light from below it
  var em = emitAt(f) * 0.6;
  var wsum = 0.6;
  for (var k = 1; k < 5; k++) {
    let dz = f32(k) / 4.0 * u.misc2.y;
    let wk = exp(-f32(k) * u.misc2.z);
    em += emitAt(textureSampleLevel(fld, samp, uv + par * dz, 0.0)) * wk;
    wsum += wk;
  }
  em /= wsum;
  let gl = glowAt(uv);
  if (top < thick) {
    // fractured black crust: cracks (wider where it is pulled apart) glow with the melt under them
    let nC = f32(arrayLength(&crust) / 2u);
    let q = vec2f(cr.x / nC * u.crk.y * 1.3, top * u.crk.y * 2.4 + 40.0);
    let pull = clamp(cr.w * 80.0, 0.0, 1.0);
    let cn = crackNet(q, pull);
    let crack = cn.x;
    let lumpy = fbm2(q * 3.0);
    let alb = vec3f(0.02, 0.018, 0.017) * (0.6 + 0.8 * lumpy);
    var c = rockShade(n, v, alb, gl * 0.3, u.rock.y + 0.25);
    let depthIn = top / max(thick, 1e-3); // 0 at the roof, 1 at the bottom of the crust
    let Tc = crackT(cr);
    c += bbK(kelvin(Tc * mix(0.8, 1.0, depthIn))) * crack * smoothstep(0.1, 0.7, depthIn + pull * 0.6);
    // the underside of the crust is still red hot, and it is ragged
    c += bbK(kelvin(Tc * smoothstep(0.5, 1.0, depthIn + 0.15 * (lumpy - 0.5))));
    return c;
  }
  // the melt: its own light, and the cooled surface of the cut as dark glassy rock over it
  let coldness = smoothstep(0.6, 0.2, f.x);
  let alb = mix(vec3f(0.03, 0.022, 0.017), vec3f(0.02, 0.019, 0.018), f.w) * u.rock.x / 0.03;
  let rc = rockShade(n, v, alb, gl * 0.25, u.rock.y) * (0.2 + 0.8 * coldness);
  return em + rc;
}

// ---- the top: crust of the lake ----
fn surfH(xy: vec2f, q: vec2f, squeeze: f32, X: f32) -> f32 {
  let lump = fbm2(q * 4.0) * 0.003;
  let rope = sin(X * 0.55 + fbm2(vec2f(X * 0.02, xy.y * 9.0)) * 9.0) * 0.0025 * squeeze;
  return lump + rope;
}
fn surface(p: vec3f, v: vec3f) -> vec3f {
  let W = u.blk.x;
  let D = u.blk.z;
  // the rolls run straight back into the block; let them meander a little
  let wob = (fbm2(vec2f(p.y * 5.0, 0.3)) - 0.5) * 0.06 + (n2(vec2f(p.y * 21.0, 9.0)) - 0.5) * 0.01;
  let uu = (p.x + 0.5 * W) / W + wob;
  let cr = crustAt(uu);
  let nC = f32(arrayLength(&crust) / 2u);
  let pull = clamp(cr.w * 80.0, 0.0, 1.0);
  let q = vec2f(cr.x / nC * u.crk.y, p.y / W * u.crk.y);
  let cn = crackNet(q, pull);
  let crack = cn.x;
  // where the skin is thinner than this, it is open: the melt shows
  let thin = crustThick(cr, p.y * 3.0);
  let open = smoothstep(0.007, 0.002, thin + 0.004 * (n2(vec2f(p.y * 30.0, cr.x * 0.1)) - 0.5));
  // relief: lumps, and where the crust converges it rucks up into ropy ridges running along the rolls
  let squeeze = clamp(-cr.w * 120.0, 0.0, 1.0);
  let eps = 0.004;
  let lumpy = fbm2(q * 4.0);
  let hx = surfH(p.xy + vec2f(eps, 0.0), q + vec2f(eps * u.crk.y / W, 0.0), squeeze, cr.x + eps / W * nC);
  let hy = surfH(p.xy + vec2f(0.0, eps), q + vec2f(0.0, eps * u.crk.y / W), squeeze, cr.x);
  let h0 = surfH(p.xy, q, squeeze, cr.x);
  let n = normalize(vec3f(-(hx - h0) / eps, -(hy - h0) / eps, 1.0));
  let gl = glowAt(vec2f(uu, 0.97)) * 0.6;
  let alb = vec3f(0.02, 0.018, 0.017) * (0.6 + 0.8 * lumpy);
  var c = rockShade(n, v, alb, gl, u.rock.y + 0.15);
  let Tc = crackT(cr);
  c += bbK(kelvin(Tc * 0.8)) * cn.y * 0.25 * (1.0 - crack);
  let hot = bbK(kelvin(Tc));
  c = mix(c, hot, max(crack * (1.0 - open), open));
  return c;
}

fn boxHit(o: vec3f, d: vec3f, lo: vec3f, hi: vec3f) -> vec4f {
  let inv = 1.0 / d;
  let t0 = (lo - o) * inv;
  let t1 = (hi - o) * inv;
  let tn = min(t0, t1);
  let tf = max(t0, t1);
  let a = max(max(tn.x, tn.y), tn.z);
  let b = min(min(tf.x, tf.y), tf.z);
  if (a > b || b < 0.0) { return vec4f(-1.0); }
  var n = vec3f(0.0);
  if (a == tn.x) { n = vec3f(-sign(d.x), 0.0, 0.0); } else if (a == tn.y) { n = vec3f(0.0, -sign(d.y), 0.0); } else { n = vec3f(0.0, 0.0, -sign(d.z)); }
  return vec4f(n, a);
}

// the ground in front of and beside the block, lit by the faces' glow
fn ground(p: vec3f, v: vec3f) -> vec3f {
  let W = u.blk.x;
  let H = u.blk.y;
  let D = u.blk.z;
  let F = u.blk.w;
  var e = vec3f(0.0);
  let da = (W / 6.0) * ((H + F) / 6.0);
  for (var j = 0; j < 6; j++) {
    for (var i = 0; i < 6; i++) {
      let uv = vec2f((f32(i) + 0.5) / 6.0, (f32(j) + 0.5) / 6.0);
      // front face patch
      let q = vec3f(-0.5 * W + uv.x * W, 0.0, uv.y * H);
      let r = q - p;
      let d2 = dot(r, r);
      let l = r / sqrt(d2);
      let cosF = max(dot(-l, vec3f(0.0, -1.0, 0.0)), 0.0);
      e += glowAt(uv) * cosF * max(l.z, 0.0) * da / (PI * d2 + 0.02);
      // side face patch (mirrored flow)
      let sy = uv.x * D;
      let q2 = vec3f(0.5 * W, sy, uv.y * H);
      let r2 = q2 - p;
      let d22 = dot(r2, r2);
      let l2 = r2 / sqrt(d22);
      let cosS = max(dot(-l2, vec3f(1.0, 0.0, 0.0)), 0.0);
      e += glowAt(vec2f(1.0 - sy / W, uv.y)) * cosS * max(l2.z, 0.0) * (D / 6.0) * ((H + F) / 6.0) / (PI * d22 + 0.02);
    }
  }
  let g = fbm2(p.xy * 9.0);
  let alb = vec3f(0.03, 0.026, 0.022) * (0.5 + 0.9 * g);
  // a soft contact shadow at the foot of the block
  let lo = vec2f(-0.5 * W, 0.0);
  let hi = vec2f(0.5 * W, D);
  let dd = length(max(max(lo - p.xy, p.xy - hi), vec2f(0.0)));
  let ao = smoothstep(0.0, 0.12, dd) * 0.7 + 0.3;
  let sky = vec3f(0.16, 0.18, 0.23) * u.rock.w * 0.5;
  return alb * (e * u.misc.z + sky) * ao;
}

struct VO {
  @builtin(position) pos: vec4f,
}
@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VO(vec4f(p * 2.0 - 1.0, 0.0, 1.0));
}

@fragment
fn fsMain(in: VO) -> @location(0) vec4f {
  let ndc = vec2f(in.pos.x * u.misc.x * 2.0 - 1.0, 1.0 - in.pos.y * u.misc.y * 2.0);
  let wp = u.ivp * vec4f(ndc, 1.0, 1.0);
  let o = u.eye.xyz;
  let d = normalize(wp.xyz / wp.w - o);
  let v = -d;
  let W = u.blk.x;
  let H = u.blk.y;
  let D = u.blk.z;
  let F = u.blk.w;
  let hit = boxHit(o, d, vec3f(-0.5 * W, 0.0, -F), vec3f(0.5 * W, D, H));
  var c = vec3f(0.0);
  if (hit.w > 0.0) {
    let p = o + d * hit.w;
    let n = hit.xyz;
    let dr = refract(d, n, 1.0 / 1.45);
    let into = max(dot(dr, -n), 0.2);
    if (n.y < -0.5) {
      c = section(vec2f((p.x + 0.5 * W) / W, p.z / H), p.x, n, v, vec2f(dr.x / W, dr.z / H) / into);
    } else if (n.x > 0.5) {
      c = section(vec2f(1.0 - p.y / W, p.z / H), 0.5 * W + p.y, n, v, vec2f(-dr.y / W, dr.z / H) / into);
    } else if (n.x < -0.5) {
      c = section(vec2f(p.y / W, p.z / H), -0.5 * W - p.y, n, v, vec2f(dr.y / W, dr.z / H) / into);
    } else if (n.z > 0.5) {
      c = surface(p, v);
    }
  } else if (d.z < 0.0) {
    let t = (-F - o.z) / d.z;
    let p = o + d * t;
    c = ground(p, v);
    let fogd = length(p.xy - vec2f(0.0, D * 0.5));
    c *= exp(-max(fogd - 0.6, 0.0) * 1.2);
  }
  return vec4f(c, 1.0);
}
