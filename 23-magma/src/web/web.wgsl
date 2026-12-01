// Magma as a red web (web.html): black pillow rocks, as real as they can be made, with the lava between them drawn as a
// net of glowing red strands, like a slime mould. A still picture made by a small path tracer: every frame adds one sample
// per pixel (jittered pixel, a point on the lens, a point on the area light, one diffuse and one glossy bounce) to a sum,
// so soft shadows, depth of field, the pores and the red light thrown on the rock all come out of the averaging.

struct U {
  eye: vec4f, // position, tan of half the field of view
  right: vec4f,
  up: vec4f,
  fore: vec4f,
  size: vec4f, // width, height, aspect, frame
  lens: vec4f, // aperture radius, focus distance, -, -
  key: vec4f, // direction to the light, its strength
  lav: vec4f, // glow of the strands, their radius, cells per unit, share of cells with a fine net in them
  rock: vec4f, // albedo, roughness, grain height, pits
  sky: vec4f, // sky, size of the light (radians), lower net, exposure
  web: vec4f, // sag of the fine net, warp, height of the net, -
  disp: vec4f, // canvas width, height, vignette, grain
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var prev: texture_2d<f32>;
@group(0) @binding(2) var rockTex: texture_3d<f32>;
@group(0) @binding(3) var webTex: texture_2d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(1) @binding(0) var rockOut: texture_storage_3d<r32float, write>;
@group(1) @binding(1) var webOut: texture_storage_2d<rgba16float, write>;

// the smooth rock is baked into a box of voxels of 5 mm, the web into a strip that follows the channel, of 0.5 mm
const BMIN = vec3f(-0.8, -0.7, -0.03);
const BSIZE = vec3f(1.7, 3.3, 0.45);
const BDIM = vec3u(340u, 660u, 90u);
const WHALF = 0.3;
const WDIM = vec2u(1200u, 6600u);

const PI = 3.14159265;
const RED = vec3f(1.0, 0.012, 0.014);

var<private> rs: u32;
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd() -> f32 {
  rs = pcg(rs);
  return f32(rs >> 8u) / 16777216.0;
}

// cheap float hashes (Dave Hoskins), good enough at these coordinates
fn hash13(p3: vec3f) -> f32 {
  var p = fract(p3 * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
fn hash33(p3: vec3f) -> vec3f {
  var p = fract(p3 * vec3f(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
fn hash22(p2: vec2f) -> vec2f {
  var p = fract(vec3f(p2.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy);
}
fn vn3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(hash13(i), hash13(i + vec3f(1, 0, 0)), w.x), mix(hash13(i + vec3f(0, 1, 0)), hash13(i + vec3f(1, 1, 0)), w.x), w.y);
  let b = mix(mix(hash13(i + vec3f(0, 0, 1)), hash13(i + vec3f(1, 0, 1)), w.x), mix(hash13(i + vec3f(0, 1, 1)), hash13(i + vec3f(1, 1, 1)), w.x), w.y);
  return mix(a, b, w.z);
}
fn vn2(p: vec2f) -> f32 {
  return vn3(vec3f(p, 0.5));
}
fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// ---------------------------------------------------------------- the rocks: pillows either side of a winding channel
fn valley(y: f32) -> vec2f {
  return vec2f(0.1 * sin(1.9 * y + 0.6) + 0.045 * sin(4.3 * y + 1.0) + 0.08 * y, 0.11 + 0.035 * sin(2.7 * y + 2.0));
}
fn ellipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / k1;
}
const SPACING = 0.2;
fn lobes(p: vec3f) -> f32 {
  var d = 9.0;
  let k0 = floor(p.y / SPACING);
  for (var side = -1; side <= 1; side += 2) {
    for (var row = 0; row < 2; row++) {
      for (var dk = -1; dk <= 1; dk++) {
        let k = k0 + f32(dk);
        let h = hash33(vec3f(k, f32(side) * 3.0, f32(row) * 7.0 + 1.0));
        let y = (k + 0.5 + 0.5 * f32(side > 0) * 0.5 + 0.35 * (h.x - 0.5) + f32(row) * 0.45) * SPACING;
        let v = valley(y);
        let tang = normalize(vec2f(valley(y + 0.01).x - v.x, 0.01));
        var r: vec3f;
        var c: vec3f;
        if (row == 0) {
          // pillows of all sizes, some pushed far into the channel, flat on top and hanging over it
          r = vec3f(0.1 + 0.07 * h.y, 0.13 + 0.1 * h.z, 0.075 + 0.035 * h.x);
          c = vec3f(v.x + f32(side) * (v.y + r.x * (0.3 + 0.55 * h.x)), y, 0.035 + 0.025 * h.z);
        } else {
          r = vec3f(0.2 + 0.05 * h.y, 0.3 + 0.06 * h.z, 0.15 + 0.03 * h.y);
          c = vec3f(v.x + f32(side) * (v.y + 0.25 + 0.05 * h.x), y, 0.1 + 0.03 * h.x);
        }
        // turned to follow the channel
        let q = p - c;
        let lq = vec3f(q.x * tang.y - q.y * tang.x, q.x * tang.x + q.y * tang.y, q.z);
        d = smin(d, ellipsoid(lq, r), 0.03);
      }
    }
  }
  // soft lumps, as dough
  d -= 0.03 * (vn3(p * 5.0) - 0.5) + 0.012 * (vn3(p * 13.0 + 3.1) - 0.5) + 0.004 * (vn3(p * 31.0 + 7.7) - 0.5);
  return d;
}
fn floorD(p: vec3f) -> f32 {
  return p.z + 0.018 - 0.008 * vn3(vec3f(p.xy * 14.0, 0.3));
}
fn rockA(p: vec3f) -> f32 {
  return smin(lobes(p), floorD(p), 0.008);
}
fn rockC(p: vec3f) -> f32 {
  let uvw = (p - BMIN) / BSIZE;
  if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) {
    if (p.z > BMIN.z + BSIZE.z) { return p.z - 0.4; }
    return rockA(p);
  }
  return textureSampleLevel(rockTex, lin, uvw, 0.0).r;
}
@compute @workgroup_size(4, 4, 4)
fn bakeRock(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= BDIM)) { return; }
  let p = BMIN + (vec3f(id) + 0.5) / vec3f(BDIM) * BSIZE;
  textureStore(rockOut, id, vec4f(rockA(p), 0.0, 0.0, 0.0));
}

// the grains: rounded granules packed together, a height 0..1 and a number for each
fn grains(p: vec3f) -> vec2f {
  let n = floor(p);
  let f = p - n;
  var h = 0.0;
  var best = 9.0;
  var id = 0.0;
  for (var k = 0; k < 27; k++) {
    let g = vec3f(f32(k % 3 - 1), f32((k / 3) % 3 - 1), f32(k / 9 - 1));
    let o = hash33(n + g);
    let r = g + o - f;
    let d2 = dot(r, r);
    let hh = hash13(n + g + 7.7);
    let rho = 0.55 + 0.35 * hh;
    h = max(h, max(0.0, 1.0 - d2 / (rho * rho)) * (0.55 + 0.45 * hh));
    if (d2 < best) {
      best = d2;
      id = hh;
    }
  }
  return vec2f(h, id);
}
// the vesicles: gas bubbles frozen in the rock, as the union of the spheres of some cells (positive inside a hole)
fn pits(p: vec3f, prob: f32) -> f32 {
  let n = floor(p);
  let f = p - n;
  var c = -9.0;
  for (var k = 0; k < 27; k++) {
    let g = vec3f(f32(k % 3 - 1), f32((k / 3) % 3 - 1), f32(k / 9 - 1));
    let hh = hash13(n + g + 3.3);
    if (hh < prob) {
      let r = g + hash33(n + g + 19.1) - f;
      c = max(c, 0.16 + 0.32 * hh / prob - length(r));
    }
  }
  return c;
}
// the rock with its grains and pores, near its surface: (distance, number of the grain)
fn rockFine(p: vec3f, d: f32) -> vec2f {
  let g = grains(p * 420.0);
  var dd = d - 0.0024 * (vn3(p * 60.0) - 0.5) - 0.0009 * (vn3(p * 150.0 + 2.0) - 0.5) - g.x * u.rock.z;
  let c = max(pits(p * 260.0, 0.2 * u.rock.w) / 260.0, pits(p * 110.0 + 5.0, 0.06 * u.rock.w) / 110.0);
  dd = max(dd, c);
  return vec2f(dd, g.y);
}

// ---------------------------------------------------------------- the web
// distance to the borders of the cells, softened at the corners so that strands meet with a web between them; the cell
fn border(x: vec2f, k: f32) -> vec3f {
  let n = floor(x);
  let f = x - n;
  var mg = vec2f(0.0);
  var mr = vec2f(0.0);
  var md = 8.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let r = g + 0.5 + (hash22(n + g) - 0.5) * 0.9 - f;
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
      let r = g + 0.5 + (hash22(n + g) - 0.5) * 0.9 - f;
      let dm = mr - r;
      if (dot(dm, dm) > 1e-5) {
        ed = smin(ed, dot(0.5 * (mr + r), normalize(r - mr)), k);
      }
    }
  }
  return vec3f(ed, sqrt(md), hash13(vec3f(n + mg, 4.0)));
}
fn tube(b: f32, dz: f32, r: f32) -> f32 {
  return length(vec2f(max(b, 0.0), dz)) - r;
}
// the nets at a point of the floor: distances (in metres) to the strands of the big net, of the fine one (only in some
// cells) and of the lower one, and how thick the big strand is there
fn webField(xy: vec2f) -> vec4f {
  let s = u.lav.z;
  let q0 = xy * s;
  let q = q0 + (vec2f(vn2(q0 * 0.45), vn2(q0 * 0.45 + 5.2)) - 0.5) * u.web.y;
  let b = border(q, 0.16);
  var bf = 1.0;
  if (b.z < u.lav.w) { bf = border(q * 2.6 + 3.3, 0.08).x / (2.6 * s); }
  let bl = border(q * 1.4 + 11.0, 0.07).x / (1.4 * s);
  return vec4f(b.x / s, bf, bl, vn2(q * 0.7 + 2.0));
}
@compute @workgroup_size(8, 8)
fn bakeWeb(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= WDIM)) { return; }
  let t = (vec2f(id.xy) + 0.5) / vec2f(WDIM);
  let y = BMIN.y + t.y * BSIZE.y;
  let x = valley(y).x + (t.x * 2.0 - 1.0) * WHALF;
  textureStore(webOut, id.xy, webField(vec2f(x, y)));
}
// (distance, thickness 0..1 for its glow)
fn web(p: vec3f) -> vec2f {
  let top = u.web.z + 3.0 * u.lav.y;
  if (p.z > top + 0.004) { return vec2f(p.z - top, 0.0); }
  let t = vec2f(((p.x - valley(p.y).x) / WHALF + 1.0) * 0.5, (p.y - BMIN.y) / BSIZE.y);
  if (any(t < vec2f(0.0)) || any(t > vec2f(1.0))) { return vec2f(max(p.z - top, 0.01), 0.0); }
  let f = textureSampleLevel(webTex, lin, t, 0.0);
  let th = f.w;
  let rBig = u.lav.y * (0.55 + 0.9 * th);
  let zBig = u.web.z + 0.003 * (vn2(p.xy * 15.0 + 9.0) - 0.5);
  var d = tube(f.x, p.z - zBig, rBig);
  var thick = th;
  // a finer net strung across some of the cells, sagging into them
  if (f.y < 0.5) {
    let rf = u.lav.y * (0.35 + 0.25 * th);
    let zf = zBig - u.web.x * smoothstep(0.0, 0.45, f.x * u.lav.z);
    let df = tube(f.y, p.z - zf, rf);
    if (df < d) { thick = 0.25; }
    d = smin(d, df, 0.0015);
  }
  // and a thinner, older net under it
  if (u.sky.z > 0.0) {
    let dl = tube(f.z, p.z - u.web.z * 0.3, u.lav.y * 0.55 * u.sky.z);
    if (dl < d) { thick = 0.1; }
    d = min(d, dl);
  }
  return vec2f(d * 0.7, thick);
}

// the coarse scene: (distance, 0 rock or 1 web, thickness of the strand)
fn mapC(p: vec3f) -> vec3f {
  let r = rockC(p);
  let w = web(p);
  if (w.x < r) { return vec3f(w.x, 1.0, w.y); }
  return vec3f(r, 0.0, 0.0);
}
const FINE = 0.007;
// the full rock, grains and all, for normals and the small shadows of the pores
fn mapF(p: vec3f) -> f32 {
  let r = rockC(p);
  if (r > FINE) { return r; }
  return rockFine(p, r).x;
}

struct Hit {
  t: f32,
  mat: f32,
  thick: f32,
  ok: bool,
}
fn march(ro: vec3f, rd: vec3f) -> Hit {
  var t = 0.0;
  for (var i = 0; i < 400; i++) {
    let p = ro + rd * t;
    let c = mapC(p);
    var d = c.x;
    var step = 0.9;
    if (c.y < 0.5 && d < FINE) {
      d = rockFine(p, d).x;
      step = 0.55;
    }
    if (abs(d) < 0.00006 + t * 0.00012) { return Hit(t, c.y, c.z, true); }
    t += d * step;
    if (t > 5.0) { break; }
  }
  return Hit(t, 0.0, 0.0, false);
}
// rays after the first: the coarse scene only
fn marchC(ro: vec3f, rd: vec3f, far: f32) -> Hit {
  var t = 0.0;
  for (var i = 0; i < 120; i++) {
    let p = ro + rd * t;
    let c = mapC(p);
    if (c.x < 0.0004) { return Hit(t, c.y, c.z, true); }
    t += c.x * 0.9;
    if (t > far || p.z > 0.45) { break; }
  }
  return Hit(t, 0.0, 0.0, false);
}

fn normalF(p: vec3f) -> vec3f {
  let e = 0.00008;
  let k = vec2f(1.0, -1.0);
  return normalize(k.xyy * mapF(p + k.xyy * e) + k.yyx * mapF(p + k.yyx * e) + k.yxy * mapF(p + k.yxy * e) + k.xxx * mapF(p + k.xxx * e));
}
fn normalW(p: vec3f) -> vec3f {
  let e = 0.00008;
  let k = vec2f(1.0, -1.0);
  return normalize(k.xyy * web(p + k.xyy * e).x + k.yyx * web(p + k.yyx * e).x + k.yxy * web(p + k.yxy * e).x + k.xxx * web(p + k.xxx * e).x);
}

fn basis(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
fn cosine(n: vec3f) -> vec3f {
  let a = rnd() * 2.0 * PI;
  let r = sqrt(rnd());
  return normalize(basis(n) * vec3f(r * cos(a), r * sin(a), sqrt(max(0.0, 1.0 - r * r))));
}
fn cone(dir: vec3f, ang: f32) -> vec3f {
  let a = rnd() * 2.0 * PI;
  let c = 1.0 - rnd() * (1.0 - cos(ang));
  let s = sqrt(max(0.0, 1.0 - c * c));
  return normalize(basis(dir) * vec3f(s * cos(a), s * sin(a), c));
}
fn sky(d: vec3f) -> vec3f {
  return u.sky.x * mix(vec3f(0.12, 0.12, 0.13), vec3f(1.0, 0.99, 0.97), smoothstep(-0.2, 0.9, d.z));
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (PI * dd * dd);
  let k = rough * rough * 0.5;
  let G = nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k);
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  return D * G * F * 0.25;
}
// what a ray after the first brings back
fn bounce(p: vec3f, d: vec3f) -> vec3f {
  let h = marchC(p, d, 1.2);
  if (!h.ok) { return sky(d); }
  if (h.mat > 0.5) { return RED * u.lav.x * 0.5 * (0.6 + 0.6 * h.thick); }
  return vec3f(u.rock.x * u.sky.x * 0.15);
}
fn lit(p: vec3f, n: vec3f) -> f32 {
  let l = cone(u.key.xyz, u.sky.y);
  if (dot(n, l) <= 0.0) { return 0.0; }
  return select(1.0, 0.0, marchC(p + n * 0.0015, l, 1.5).ok);
}

fn shade(ro: vec3f, rd: vec3f) -> vec3f {
  let h = march(ro, rd);
  if (!h.ok) { return sky(rd) * 0.3; }
  let p = ro + rd * h.t;
  let v = -rd;
  let L = normalize(u.key.xyz);
  if (h.mat > 0.5) {
    // a strand: glowing red through, lit as soft wet wax on the outside
    let n = normalW(p);
    let glow = RED * u.lav.x * (0.6 + 0.6 * h.thick) * (0.55 + 0.45 * max(n.z, 0.0) + 0.5 * pow(1.0 - max(dot(n, v), 0.0), 3.0));
    let sh = lit(p, n);
    let l = cone(L, u.sky.y);
    let direct = (vec3f(0.5, 0.03, 0.03) / PI * max(dot(n, l), 0.0) + ggx(n, v, l, 0.38, 0.04) * vec3f(1.0, 0.45, 0.42)) * u.key.w * sh;
    return glow + direct + bounce(p + n * 0.001, reflect(rd, n)) * 0.04;
  }
  let n = normalF(p);
  let fine = rockFine(p, rockC(p));
  let gid = fine.y;
  // mostly dull black glass, some grains a little lighter, a few glassy and sharp
  // the floor of the channel lies in the shade of the pillows and is darker
  var alb = u.rock.x * (0.55 + 0.9 * gid) * mix(0.6, 1.0, smoothstep(-0.012, 0.01, p.z));
  var rough = u.rock.y * (0.8 + 0.4 * gid);
  if (gid > 0.9) {
    rough = 0.12;
    alb *= 0.6;
  }
  // the small shadows of the grains and pores, which the coarse rays do not see
  var ao = 0.0;
  for (var i = 1; i <= 4; i++) {
    let hh = 0.0006 * f32(i);
    ao += (hh - mapF(p + n * hh)) / hh * (1.0 / f32(i));
  }
  ao = clamp(1.0 - 0.35 * ao, 0.0, 1.0);
  var c = vec3f(0.0);
  // the light
  let l = cone(L, u.sky.y);
  let nl = dot(n, l);
  if (nl > 0.0) {
    let sh = select(1.0, 0.0, marchC(p + n * 0.0015, l, 1.5).ok);
    c += (alb / PI * nl + ggx(n, v, l, rough, 0.045)) * u.key.w * sh * mix(1.0, ao, 0.6);
  }
  // the sky and the red strands, bounced
  let bd = cosine(n);
  c += alb * bounce(p + n * 0.0015, bd) * ao;
  // a glossy bounce of the sky
  let r = normalize(reflect(rd, n) + (vec3f(rnd(), rnd(), rnd()) - 0.5) * rough * rough * 1.5);
  if (dot(r, n) > 0.0) {
    let F = 0.045 + 0.955 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    c += F * bounce(p + n * 0.0015, r) * ao * (1.0 - rough * 0.6);
  }
  return c;
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fsTrace(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let px = vec2i(fp.xy);
  rs = pcg(u32(px.x) + pcg(u32(px.y) + pcg(u32(u.size.w) * 9781u)));
  let jit = vec2f(rnd(), rnd()) - 0.5;
  var uv = (fp.xy + jit) / u.size.xy * 2.0 - 1.0;
  uv.y = -uv.y;
  let dir0 = normalize(u.fore.xyz + (uv.x * u.size.z * u.right.xyz + uv.y * u.up.xyz) * u.eye.w);
  // a thin lens focused at the focus distance
  let focus = u.eye.xyz + dir0 * (u.lens.y / dot(dir0, u.fore.xyz));
  let a = rnd() * 2.0 * PI;
  let rl = sqrt(rnd()) * u.lens.x;
  let ro = u.eye.xyz + (u.right.xyz * cos(a) + u.up.xyz * sin(a)) * rl;
  let rd = normalize(focus - ro);
  var c = shade(ro, rd);
  c = min(c, vec3f(30.0));
  var before = vec4f(0.0);
  if (u.size.w > 0.5) { before = textureLoad(prev, px, 0); }
  return before + vec4f(c, 1.0);
}

fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
@fragment
fn fsShow(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy / u.disp.xy;
  let s = textureLoad(prev, vec2i(uv * u.size.xy), 0);
  var c = s.rgb / max(s.w, 1.0) * u.sky.w;
  let v = (uv - 0.5) * vec2f(1.0, 0.8);
  c *= 1.0 - u.disp.z * dot(v, v) * 1.6;
  var o = pow(aces(c), vec3f(1.0 / 2.2));
  let n = fract(sin(dot(fp.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  o += (n - 0.5) * (u.disp.w + 1.0 / 255.0);
  return vec4f(o, 1.0);
}
