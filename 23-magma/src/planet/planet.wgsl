// The breathing planet (planet.html). A sphere of magma under a crust of thick basalt plates. The plates are the cells of
// a weighted spherical Voronoi (power diagram) of jittered points: each is a cone cut by the planes to its neighbours,
// between a top and a bottom radius, its edges bevelled and crumbled by noise. Every plate has its own rigid transform
// (from the CPU each frame): it rides the breathing radius outwards, so the cracks between plates open at the inhale, and
// some plates tilt, turn and sink into the magma, leaving a hole that skins over, then rise again as hot new crust.
// One fullscreen pass ray marches the shell; a cube lookup texture gives the four nearest plates of any direction.
// The rock is lit by probing the magma around it (sides and undersides of the plates catch the glow from the cracks).

struct U {
  ivp: mat4x4f,
  eye: vec4f, // camera (planet frame), loop phase 0..1
  lava: vec4f, // gain, kelvin at 0, kelvin at 1, heat pulse
  shape: vec4f, // radius now, rest radius, magma below the radius, bevel
  rock: vec4f, // albedo, roughness, glow on the rock, key light
  key: vec4f, // direction to the key light, hot edges
  misc: vec4f, // flow offset x, y, fine cracks, relief
  res: vec4f, // 1 / width, 1 / height, limb glow, stars
  more: vec4f, // breath 0..1, plates, under-glow, skin
  ext: vec4f, // outer radius of the shell to march
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> planes: array<vec4f>;
@group(0) @binding(2) var<storage, read> info: array<vec4f>;
@group(0) @binding(3) var<storage, read> dyn: array<vec4f>;
@group(0) @binding(4) var lookTex: texture_2d<u32>;
@group(0) @binding(5) var lut: texture_2d<f32>;
@group(0) @binding(6) var samp: sampler;
@group(0) @binding(7) var<storage, read> planesD: array<vec4f>; // the walls of each plate, pulled back by the half gap

const PI = 3.14159265;
const MAXN = 12u;
const LS = 192;
const DYN = 8u;

fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}
// the colour of a hot body, nothing at T <= 0
fn bb(T: f32) -> vec3f {
  let k = mix(u.lava.y, u.lava.z, clamp(T, 0.0, 1.6));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(lut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x * clamp(T * 4.0, 0.0, 1.0);
}

// ---------------------------------------------------------------- noise
fn pcg3(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}
fn h31(p: vec3f) -> f32 {
  return f32(pcg3(bitcast<vec3u>(vec3i(p))).x) * (1.0 / 4294967296.0);
}
fn h33(p: vec3f) -> vec3f {
  return vec3f(pcg3(bitcast<vec3u>(vec3i(p)))) * (1.0 / 4294967296.0);
}
fn vn3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h31(i), h31(i + vec3f(1, 0, 0)), w.x), mix(h31(i + vec3f(0, 1, 0)), h31(i + vec3f(1, 1, 0)), w.x), w.y),
    mix(mix(h31(i + vec3f(0, 0, 1)), h31(i + vec3f(1, 0, 1)), w.x), mix(h31(i + vec3f(0, 1, 1)), h31(i + vec3f(1, 1, 1)), w.x), w.y),
    w.z,
  );
}
// nearest and second nearest feature point of a 3D cell grid
fn cell3(p: vec3f) -> vec2f {
  let i = floor(p);
  let f = p - i;
  var d1 = 9.0;
  var d2 = 9.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let g = vec3f(f32(x), f32(y), f32(z));
        let o = g + 0.1 + 0.8 * h33(i + g) - f;
        let d = dot(o, o);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
  }
  return vec2f(sqrt(d1), sqrt(d2));
}

// ---------------------------------------------------------------- the plates
// the four plates nearest a direction, from the cube lookup
fn cands(d: vec3f) -> vec4u {
  let a = abs(d);
  var face = 0;
  var uv = vec2f(0.0);
  if (a.x >= a.y && a.x >= a.z) {
    face = select(1, 0, d.x > 0.0);
    uv = d.yz / a.x;
  } else if (a.y >= a.z) {
    face = select(3, 2, d.y > 0.0);
    uv = d.xz / a.y;
  } else {
    face = select(5, 4, d.z > 0.0);
    uv = d.xy / a.z;
  }
  let t = clamp(vec2i(floor((uv * 0.5 + 0.5) * f32(LS))), vec2i(0), vec2i(LS - 1));
  return textureLoad(lookTex, vec2i(t.x + face * LS, t.y), 0);
}
fn gapOf(i: u32, k: u32) -> f32 {
  return dyn[i * DYN + 4u + k / 4u][k % 4u];
}
struct PB {
  d: f32,
  dC: f32, // to the side walls (planes to the neighbours, pulled back by the half gap)
  dT: f32, // to the top
  dB: f32, // to the bottom
  q: vec3f, // the point in the plate's rest frame
  k: u32, // which neighbour's wall is nearest
}
fn restQ(i: u32, p: vec3f) -> vec3f {
  let r0 = dyn[i * DYN];
  let r1 = dyn[i * DYN + 1u];
  let r2 = dyn[i * DYN + 2u];
  return vec3f(dot(r0.xyz, p) + r0.w, dot(r1.xyz, p) + r1.w, dot(r2.xyz, p) + r2.w);
}
// the boundaries bent (the same bend for both sides, in the rest frame, so the cracks keep their width)
fn warp(q: vec3f) -> vec3f {
  return q + sin(q.yzx * 6.3 + vec3f(1.7, 4.1, 2.9)) * 0.011 + sin(q.zxy * 15.7 + vec3f(0.3, 5.2, 3.3)) * 0.0045 + sin(q.yzx * 37.0 + q.zxy * 11.0) * 0.0015;
}
fn plateBase(i: u32, p: vec3f) -> PB {
  let q = restQ(i, p);
  let qw = warp(q);
  let i0 = info[i * 2u];
  let i1 = info[i * 2u + 1u];
  let cnt = u32(i0.w);
  var dC = -1e9;
  var kk = 0u;
  for (var k = 0u; k < cnt; k++) {
    let pl = planesD[i * MAXN + k];
    let v = -(dot(qw, pl.xyz) + pl.w);
    if (v > dC) {
      dC = v;
      kk = k;
    }
  }
  let r = length(q);
  // a low dome: the top falls away towards the edges
  let dT = r - (i1.x - i1.z * (1.0 - dot(q, i0.xyz) / r));
  let dB = i1.y - r;
  let bev = u.shape.w;
  let d = smax(smax(dC, dT, bev), dB, bev * 2.0);
  return PB(d, dC, dT, dB, q, kk);
}
// the rough basalt top and the crumbled edges, only for the plate the point is nearest
// (the finer octave only for the normals: the march finds the surface within a hair of it)
fn relief(q: vec3f, salt: f32, fine: bool) -> f32 {
  var r = vn3(q * 21.0 + salt) * 0.0042 + 0.00085;
  if (fine) {
    r += (vn3(q * 57.0 + salt) - 0.5) * 0.0017;
  }
  return r * u.misc.w;
}
fn crumble(q: vec3f, fine: bool) -> f32 {
  var r = (vn3(q * 34.0 + 3.1) - 0.5) * 0.009;
  if (fine) {
    r += (vn3(q * 90.0) - 0.5) * 0.0035;
  }
  return r * u.misc.w;
}
fn plateDetail(i: u32, pb: PB, fine: bool) -> f32 {
  let dT = pb.dT - relief(pb.q, f32(i) * 1.37, fine);
  let dC = pb.dC + crumble(pb.q, fine);
  let bev = u.shape.w;
  return smax(smax(dC, dT, bev), pb.dB, bev * 2.0);
}
fn plates(p: vec3f, detail: bool, fine: bool) -> vec2f {
  let c = cands(normalize(p));
  var best = 1e9;
  var bi = 0u;
  var bpb: PB;
  for (var k = 0; k < 4; k++) {
    let i = c[k];
    let pb = plateBase(i, p);
    if (pb.d < best) {
      best = pb.d;
      bi = i;
      bpb = pb;
    }
    // deep inside the first plate's walls: the others cannot be nearer
    if (k == 0 && best < -pb.dC - 0.03) {
      break;
    }
  }
  if (detail && best < 0.03) {
    best = plateDetail(bi, bpb, fine);
  }
  return vec2f(best, f32(bi));
}
fn flowOff() -> vec3f {
  return vec3f(u.misc.x, u.misc.y, 0.0);
}
fn magmaR() -> f32 {
  return u.shape.x - u.shape.z;
}
fn magmaD(p: vec3f) -> f32 {
  let r = length(p);
  let rm = magmaR();
  if (r - rm > 0.02) {
    return r - rm;
  }
  return r - rm - 0.004 * (vn3(p * 9.0 + flowOff()) - 0.5);
}
fn scene(p: vec3f, fine: bool) -> vec2f {
  let pl = plates(p, true, fine);
  let m = magmaD(p);
  if (m < pl.x) {
    return vec2f(m, -1.0);
  }
  return pl;
}

// ---------------------------------------------------------------- the magma
struct MF {
  T: f32, // temperature of the open melt
  crust: f32, // how much of it has skinned over
}
// how far inside cell i a rest-frame point is (its nearest boundary), and the half gap there
fn cellB(i: u32, qw: vec3f) -> vec2f {
  let cnt = u32(info[i * 2u].w);
  var b = 1e9;
  var g = 0.0;
  for (var k = 0u; k < cnt; k++) {
    let pl = planes[i * MAXN + k];
    let v = dot(qw, pl.xyz) + pl.w;
    if (v < b) {
      b = v;
      g = gapOf(i, k);
    }
  }
  return vec2f(b, g);
}
fn magmaField(y: vec3f, fine: bool) -> MF {
  let d = normalize(y);
  let c = cands(d);
  let q0 = d * u.shape.y;
  let qw = warp(q0);
  // the lookup is coarse: of its first two, the cell is the one the point is inside
  var i = c.x;
  var bg = cellB(c.x, qw);
  let bg2 = cellB(c.y, qw);
  if (bg2.x > bg.x) {
    i = c.y;
    bg = bg2;
  }
  // how far from the seam where the plates parted (the boundary of the cell), and how open that seam is
  let b = max(bg.x, 0.0);
  let g = bg.y;
  let ws = 0.002 + g * 0.3;
  // narrow cracks run cooler; the wide ones show the hottest melt down their seam, skinning over towards the plates,
  // the skin in strips along the seam as it spreads
  var T = 0.42 + (0.25 + 0.45 * smoothstep(0.003, 0.02, g)) * exp(-b / ws);
  let strip = 0.5 + 0.5 * sin(b * 420.0 + vn3(q0 * 40.0) * 5.0);
  var skin = smoothstep(ws * 0.8, ws * 2.4, b) * (0.75 + 0.25 * strip);
  // where a plate has gone down: the hole is hot at first, then skins over
  let dd = dyn[i * DYN + 3u];
  if (dd.y > 0.0) {
    let m = smoothstep(0.004, 0.03, b);
    // the skin creeps in from the cold edges of the hole; the hot melt wells up in its middle
    let well = vn3(d * 14.0 + flowOff() * 0.4);
    let hs = clamp(dd.z * 1.6 - 0.65 * smoothstep(0.01, 0.12, b) + (well - 0.5) * 0.35, 0.0, 1.0);
    let roll = vn3(d * 45.0 - flowOff() * 0.6);
    T = mix(T, dd.y * (0.55 + 0.7 * well + 0.25 * roll), m);
    skin = mix(skin, hs, m);
  }
  skin *= u.more.w;
  // slow convection under it all, and the pulse of the breath
  T *= 0.72 + 0.4 * vn3(d * 6.0 + flowOff() * 0.7) + 0.16 * vn3(d * 23.0 - flowOff() * 0.5);
  T *= 0.86 + 0.3 * u.lava.w;
  var crust = skin * 0.8;
  if (fine) {
    // the skin: dark slabs of crust, the melt glowing in the cracks between them, the cracks closing as it ages
    let wq = q0 * 30.0 + flowOff() * 0.15;
    let cc = cell3(wq + (vec3f(vn3(wq * 0.6), vn3(wq * 0.6 + 7.0), vn3(wq * 0.6 + 13.0)) - 0.5) * 0.9);
    let e = cc.y - cc.x;
    let cw = mix(0.45, 0.05, skin) * (0.6 + 0.8 * vn3(wq * 0.35 + 3.0));
    crust = smoothstep(cw * 0.5, cw, e) * smoothstep(0.02, 0.3, skin);
  }
  return MF(T, crust);
}
fn magmaGlow(mf: MF) -> vec3f {
  return bb(mf.T) * (1.0 - mf.crust) + bb(mf.T * 0.42) * mf.crust * 0.6;
}

// ---------------------------------------------------------------- lighting
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = rough * rough * 0.5;
  let F = min(f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0), 0.3);
  return a2 / (PI * dd * dd) * nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k) * F * 0.25;
}
// the light of the magma that reaches a bit of rock: a few probes out along the normal, each dropped to the melt below
// (and one more probe sideways, into the middle of the nearest crack, for the tops near the edge)
fn magmaLight(x: vec3f, n: vec3f, side: vec3f) -> vec3f {
  var s = vec3f(0.0);
  let rm = magmaR();
  var dist = 0.007;
  for (var k = 0; k < 4; k++) {
    let y = select(x + n * dist, x + side, k == 3);
    let dn = normalize(y);
    let ym = dn * rm;
    let to = ym - x;
    let L = max(length(to), 1e-4);
    let geo = clamp(dot(n, to / L) * 0.7 + 0.3, 0.0, 1.0);
    // is the melt open there, or under a plate?
    let cov = plates(ym + dn * 0.004, false, false).x;
    let open = smoothstep(0.0, 0.006, cov);
    if (open > 0.0) {
      s += magmaGlow(magmaField(ym, false)) * open * geo / (1.0 + (L / 0.025) * (L / 0.025)) * (0.6 + dist * 12.0);
    }
    dist *= 2.4;
  }
  return s * 0.5;
}
fn sky(rd: vec3f) -> vec3f {
  // a few faint stars
  let g = rd * 340.0;
  let c = floor(g);
  let h = h33(c + 11.0);
  var col = vec3f(0.0);
  if (h.x > 0.9975) {
    let o = g - c - (0.2 + 0.6 * h);
    let s = exp(-dot(o, o) * 30.0) * (0.15 + 0.85 * h.y * h.y);
    col += s * mix(vec3f(1.0, 0.85, 0.7), vec3f(0.7, 0.8, 1.0), h.z) * 0.6 * u.res.w;
  }
  return col;
}

struct VOut {
  @builtin(position) pos: vec4f,
}
@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0));
}

@fragment
fn fsPlanet(in: VOut) -> @location(0) vec4f {
  let ndc = vec2f(in.pos.x * u.res.x * 2.0 - 1.0, 1.0 - in.pos.y * u.res.y * 2.0);
  let a = u.ivp * vec4f(ndc, 0.0, 1.0);
  let b = u.ivp * vec4f(ndc, 1.0, 1.0);
  let ro = u.eye.xyz;
  let rd = normalize(b.xyz / b.w - a.xyz / a.w);
  let R = u.shape.x;
  let Rout = u.ext.x;
  // the closest the ray comes to the centre, for the limb glow
  let tc = -dot(ro, rd);
  let m = length(ro + rd * tc);
  var col = sky(rd);
  let disc = tc * tc - (dot(ro, ro) - Rout * Rout);
  var hit = false;
  var id = -1.0;
  var p = ro;
  var t = 0.0;
  if (disc > 0.0) {
    let sq = sqrt(disc);
    t = tc - sq;
    let t1 = tc + sq;
    for (var s = 0; s < 140; s++) {
      p = ro + rd * t;
      let h = scene(p, false);
      if (h.x < t * 0.00018) {
        hit = true;
        id = h.y;
        break;
      }
      t += min(h.x * 0.9, 0.04);
      if (t > t1) {
        break;
      }
    }
  }
  if (hit) {
    let e = vec2f(1.0, -1.0) * 0.0009;
    let n0 = normalize(e.xyy * scene(p + e.xyy, true).x + e.yyx * scene(p + e.yyx, true).x + e.yxy * scene(p + e.yxy, true).x + e.xxx * scene(p + e.xxx, true).x);
    let v = -rd;
    let L = normalize(u.key.xyz);
    let alb = u.rock.x;
    let up = normalize(p);
    if (id < 0.0) {
      // the open melt: its own glow; the skin on it is rock, dimly lit
      let mf = magmaField(p, true);
      col = magmaGlow(mf);
      col += mf.crust * (alb / PI * max(dot(n0, L), 0.0) + ggx(n0, v, L, u.rock.y, 0.04)) * u.rock.w * vec3f(0.8, 0.85, 1.0);
    } else {
      let i = u32(id);
      let pb = plateBase(i, p);
      let q = pb.q;
      let i1 = info[i * 2u + 1u];
      let dd = dyn[i * DYN + 3u];
      // the rest frame's vectors back to the world
      let r0 = dyn[i * DYN].xyz;
      let r1 = dyn[i * DYN + 1u].xyz;
      let r2 = dyn[i * DYN + 2u].xyz;
      // a fine grain on the basalt: the normal bent by a little noise
      let ge = 0.0015;
      let f0 = vn3(q * 150.0) + vn3(q * 380.0) * 0.4;
      let gq = vec3f(vn3((q + vec3f(ge, 0, 0)) * 150.0) + vn3((q + vec3f(ge, 0, 0)) * 380.0) * 0.4,
        vn3((q + vec3f(0, ge, 0)) * 150.0) + vn3((q + vec3f(0, ge, 0)) * 380.0) * 0.4,
        vn3((q + vec3f(0, 0, ge)) * 150.0) + vn3((q + vec3f(0, 0, ge)) * 380.0) * 0.4) - f0;
      let gw = r0 * gq.x + r1 * gq.y + r2 * gq.z;
      let n = normalize(n0 - (gw - n0 * dot(gw, n0)) * 0.35);
      // how deep into the slab: its lower part is still red hot, seen where the plate tilts up or the crack is wide
      let rq = length(q);
      let topR = i1.x - i1.z * (1.0 - dot(q, info[i * 2u].xyz) / rq);
      let depth = clamp((topR - rq) / (topR - i1.y), 0.0, 1.0);
      let aboveMelt = length(p) - magmaR();
      var Tr = 0.85 * smoothstep(0.22, 0.75, depth) * u.more.z;
      Tr = max(Tr, 0.9 * exp(-max(aboveMelt, 0.0) / 0.005) * u.more.z);
      // hot fresh edges: the rim of the top where the crack has opened
      let open = smoothstep(0.002, 0.014, gapOf(i, pb.k));
      let rim = exp(-max(-pb.dC, 0.0) / 0.0035) * smoothstep(-0.02, -0.002, -max(-pb.dT, 0.0) * 4.0);
      Tr = max(Tr, u.key.w * 0.62 * rim * open * (0.7 + 0.45 * u.lava.w));
      // the fine cracks through the big plates, warped, coming and going, more on some plates than others
      let wq = q + (vec3f(vn3(q * 13.0), vn3(q * 13.0 + 5.0), vn3(q * 13.0 + 9.0)) - 0.5) * 0.035;
      let dens = i1.w;
      let cc = cell3(wq * 7.0 * dens + f32(i) * 3.7);
      let vis = smoothstep(0.35, 0.65, vn3(q * 5.0 + f32(i) * 2.1));
      let crack = (1.0 - smoothstep(0.0, 0.04, cc.y - cc.x)) * u.misc.z * vis;
      let cc2 = cell3(wq * 23.0 * dens + f32(i) * 1.3);
      let vis2 = smoothstep(0.5, 0.75, vn3(q * 9.0 + f32(i) * 4.3));
      let crack2 = (1.0 - smoothstep(0.0, 0.05, cc2.y - cc2.x)) * u.misc.z * vis2;
      Tr = max(Tr, crack * (0.3 + 0.25 * vn3(q * 30.0)) * (0.75 + 0.4 * u.lava.w) + crack2 * 0.22);
      // new crust that has just come up: hot all over, its cracks brightest
      Tr = max(Tr, dd.x * (0.55 + 0.45 * max(crack, crack2 * 0.8)) * (1.0 - 0.3 * depth));
      let groove = 1.0 - 0.7 * max(crack, crack2 * 0.6);
      // lit: the key light (dim, cold) and the glow of the melt nearby, on dark satin basalt
      let wn = planesD[i * MAXN + pb.k].xyz;
      let wallOut = -(r0 * wn.x + r1 * wn.y + r2 * wn.z);
      let ml = magmaLight(p, n, wallOut * (max(-pb.dC, 0.0) + gapOf(i, pb.k) * 0.8)) * u.rock.z;
      let F = min(0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0), 0.3);
      col = (alb / PI * max(dot(n, L), 0.0) + ggx(n, v, L, u.rock.y, 0.04)) * u.rock.w * vec3f(0.8, 0.87, 1.0) * groove;
      col += ml * (alb * 3.0 + F * 0.6) * groove;
      col += bb(Tr);
      // the faintest cold fill so the dark side keeps a shape
      col += alb * vec3f(0.01, 0.012, 0.016) * (0.5 + 0.5 * dot(n, up));
    }
  }
  // a thin warm haze at the limb, breathing with the glow
  let Rs = R + 0.008;
  let lg = select(exp(-(m - Rs) / 0.04), smoothstep(Rs * 0.9, Rs, m) * 0.5, m < Rs);
  col += vec3f(1.0, 0.32, 0.08) * lg * 0.06 * u.res.z * (0.6 + 0.6 * u.lava.w);
  return vec4f(col, 1.0);
}
