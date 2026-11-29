// Echo, the mirror room: eight arched mirrors round a polished floor, each showing the room late by its own delay.
// A ray that bounces off a mirror goes on into the room as it was that much earlier, so a ray's time drops by the
// delay of every mirror it meets, and the mannequin and the ball are looked up at that time in a table of poses.
// The mirror in front of him is half a loop late: he throws to his reflection, it catches and throws back.
// Everything is traced exactly: capsules, a sphere, planes; no marching.

struct Uni {
  view: vec4f, // width, height, time (s), loop (s)
  eye: vec4f,
  right: vec4f, // half the width of the view
  up: vec4f, // half its height
  fore: vec4f,
  delayA: vec4f, // seconds each mirror is late, 0..3
  delayB: vec4f, // 4..7
  room: vec4f, // apothem, z of the room's middle, ceiling height, bounces
  arch: vec4f, // mirror half width, height where the arch starts, frame width, mirror tint
  light: vec4f, // ball power, sky power, ambient, floor polish
  ballTone: vec4f, // rgb, glow of the ball itself
  skyTone: vec4f, // rgb, radius of the skylight
  body: vec4f, // body colour, sheen
  misc: vec4f, // frame, samples a side, how deep the rings on the glass, bronze
  rings: array<vec4f, 6>, // where something went through a mirror: across, up, when, which mirror (-1 none)
  wave: vec4f, // how fast the rings run out, their wavelength, how long they last, how wide a ring is
};
@group(0) @binding(0) var<uniform> u: Uni;
@group(0) @binding(1) var<storage, read> poses: array<vec4f>;

const CAPS = 19u;
const BALL = 17u; // the ball, then the one going the other way
const PI = 3.14159265;

struct Cap {
  a: vec3f,
  b: vec3f,
  r: f32,
};
var<private> caps: array<Cap, 19>;
var<private> wanted: f32 = 0.0; // the time the ray is at
var<private> coreTime: f32 = -1e9; // the time the pelvis and the ball were read for
var<private> fullTime: f32 = -1e9; // the time the whole body was read for

fn readCap(k: u32, time: f32) -> Cap {
  let n = arrayLength(&poses) / (CAPS * 2u);
  let f = fract(time / u.view.w) * f32(n);
  let i0 = min(u32(f), n - 1u);
  let i1 = (i0 + 1u) % n;
  let w = f - f32(i0);
  let a = mix(poses[(i0 * CAPS + k) * 2u], poses[(i1 * CAPS + k) * 2u], w);
  let b = mix(poses[(i0 * CAPS + k) * 2u + 1u], poses[(i1 * CAPS + k) * 2u + 1u], w);
  return Cap(a.xyz, b.xyz, a.w);
}
// the ray has gone into the room at another time: read only what tells where things are, the rest when it is needed
fn loadPose(time: f32) {
  wanted = time;
  if (coreTime == time) { return; }
  coreTime = time;
  caps[4] = readCap(4u, time);
  caps[BALL] = readCap(BALL, time);
  caps[BALL + 1u] = readCap(BALL + 1u, time);
}
fn loadBody() {
  if (fullTime == wanted) { return; }
  fullTime = wanted;
  for (var k = 0u; k < BALL; k++) {
    if (k != 4u) { caps[k] = readCap(k, wanted); }
  }
}

fn bodyMid() -> vec3f {
  return caps[4].a * 0.5 + caps[4].b * 0.5 + vec3f(0.0, -0.1, 0.0);
}

// ---- exact hits

fn sphereHit(ro: vec3f, rd: vec3f, c: vec3f, r: f32) -> f32 {
  let oc = ro - c;
  let b = dot(oc, rd);
  let h = b * b - (dot(oc, oc) - r * r);
  if (h < 0.0) { return -1.0; }
  return -b - sqrt(h);
}
// (Inigo Quilez's)
fn capsuleHit(ro: vec3f, rd: vec3f, pa: vec3f, pb: vec3f, r: f32) -> f32 {
  let ba = pb - pa;
  let baba = dot(ba, ba);
  if (baba < 1e-8) { return sphereHit(ro, rd, pa, r); }
  let oa = ro - pa;
  let bard = dot(ba, rd);
  let baoa = dot(ba, oa);
  let rdoa = dot(rd, oa);
  let oaoa = dot(oa, oa);
  let a = max(baba - bard * bard, 1e-9);
  let b = baba * rdoa - baoa * bard;
  let c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (h < 0.0) { return -1.0; }
  let t = (-b - sqrt(h)) / a;
  let y = baoa + t * bard;
  if (y > 0.0 && y < baba) { return t; }
  return sphereHit(ro, rd, select(pb, pa, y <= 0.0), r);
}
fn capsuleNormal(p: vec3f, c: Cap) -> vec3f {
  let ba = c.b - c.a;
  let h = clamp(dot(p - c.a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return normalize(p - c.a - ba * h);
}

// the nearest of the figure and the ball before tmax: (t, which)
fn figureHit(ro: vec3f, rd: vec3f, tmax: f32) -> vec2f {
  var best = vec2f(tmax, -1.0);
  for (var k = BALL; k < CAPS; k++) {
    let tb = sphereHit(ro, rd, caps[k].a, caps[k].r);
    if (tb > 1e-4 && tb < best.x) { best = vec2f(tb, f32(k)); }
  }
  // the body, if the ray comes near it at all
  let oc = ro - bodyMid();
  let b = dot(oc, rd);
  if (b * b - (dot(oc, oc) - 1.3 * 1.3) < 0.0 || -b + 1.3 < 0.0) { return best; }
  loadBody();
  for (var k = 0u; k < BALL; k++) {
    let t = capsuleHit(ro, rd, caps[k].a, caps[k].b, caps[k].r);
    if (t > 1e-4 && t < best.x) { best = vec2f(t, f32(k)); }
  }
  return best;
}

// ---- light

// closest points of two segments: returns (distance, how far along the first)
fn segments(p0: vec3f, p1: vec3f, q0: vec3f, q1: vec3f) -> vec2f {
  let d1 = p1 - p0;
  let d2 = q1 - q0;
  let r = p0 - q0;
  let a = dot(d1, d1);
  let e = dot(d2, d2);
  let f = dot(d2, r);
  var s = 0.0;
  var t = 0.0;
  if (e < 1e-8) {
    s = clamp(-dot(d1, r) / a, 0.0, 1.0);
  } else {
    let c = dot(d1, r);
    let b = dot(d1, d2);
    let den = a * e - b * b;
    if (den > 1e-8) { s = clamp((b * f - c * e) / den, 0.0, 1.0); }
    t = (b * s + f) / e;
    if (t < 0.0) {
      t = 0.0;
      s = clamp(-c / a, 0.0, 1.0);
    } else if (t > 1.0) {
      t = 1.0;
      s = clamp((b - c) / a, 0.0, 1.0);
    }
  }
  return vec2f(length(p0 + d1 * s - q0 - d2 * t), s);
}
// how much of a round light of radius lr at l the body lets through to p
fn shadow(p: vec3f, l: vec3f, lr: f32) -> f32 {
  let D = length(l - p);
  // nowhere near the body: the whole light
  let m = bodyMid();
  let along = clamp(dot(m - p, l - p) / (D * D), 0.0, 1.0);
  if (length(p + (l - p) * along - m) > 1.3 + lr * along) { return 1.0; }
  loadBody();
  var lit = 1.0;
  for (var k = 0u; k < BALL; k++) {
    let c = caps[k];
    let q = segments(p, l, c.a, c.b);
    let s = q.y * D;
    let wide = lr * s / D + 0.004;
    lit = min(lit, clamp(0.5 + (q.x - c.r) / (2.0 * wide), 0.0, 1.0));
  }
  return lit * lit * (3.0 - 2.0 * lit);
}
// how much of the sky the body hides from p (spheres seen from p)
fn hidden(p: vec3f, n: vec3f) -> f32 {
  var ao = 1.0;
  if (length(p - bodyMid()) > 2.6) { return 1.0; }
  loadBody();
  for (var k = 0u; k < BALL; k++) {
    let c = caps[k];
    let ba = c.b - c.a;
    let h = clamp(dot(p - c.a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
    let d = c.a + ba * h - p;
    let l = length(d);
    let o = max(dot(n, d / l), 0.0) * (c.r * c.r) / (l * l);
    ao *= 1.0 - clamp(o * 1.4, 0.0, 1.0);
  }
  return ao;
}

fn centre() -> vec3f {
  return vec3f(0.0, 0.0, u.room.y);
}
fn skyAt() -> vec3f {
  return centre() + vec3f(0.0, u.room.z, 0.0);
}
// the light of the ball and of the skylight on a surface (rough, white albedo)
fn lights(p: vec3f, n: vec3f, view: vec3f, gloss: f32, spec: f32) -> vec3f {
  var col = vec3f(0.0);
  for (var k = BALL; k < CAPS; k++) {
    if (caps[k].a.y < -10.0) { continue; }
    let bc = caps[k].a;
    let lv = bc - p;
    let d2 = max(dot(lv, lv), 0.01);
    let l = lv * inverseSqrt(d2);
    let ball = u.ballTone.rgb * u.light.x / (d2 + 0.12) * shadow(p, bc, caps[k].r);
    let hb = normalize(l + view);
    col += ball * (max(dot(n, l), 0.0) + spec * pow(max(dot(n, hb), 0.0), gloss) * (gloss + 8.0) / 25.0);
  }
  let sv = skyAt() - p;
  let sl = normalize(sv);
  let ao = hidden(p, n);
  let sky = u.skyTone.rgb * u.light.y * shadow(p, skyAt(), u.skyTone.w) * 6.0 / dot(sv, sv);
  col += sky * (max(dot(n, sl), 0.0) + spec * 0.5 * pow(max(dot(n, normalize(sl + view)), 0.0), gloss));
  col += u.light.z * ao * (0.6 + 0.4 * n.y) * (u.skyTone.rgb * 0.5 + 0.5);
  return col;
}

// ---- the room

fn hash2(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}
fn noise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), w.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), w.x), w.y);
}
fn fbm2(p0: vec2f) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i++) {
    s += a * noise2(p);
    p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p;
    a *= 0.5;
  }
  return s;
}
fn marble(q: vec2f) -> vec3f {
  let w = vec2f(fbm2(q * 0.7), fbm2(q * 0.7 + 5.2));
  let v = fbm2(q * 0.9 + w * 2.5);
  let vein = 1.0 - smoothstep(0.0, 0.035, abs(v - 0.5));
  let fine = 1.0 - smoothstep(0.0, 0.012, abs(fbm2(q * 2.3 + w * 3.0) - 0.5));
  return mix(vec3f(0.035, 0.04, 0.05), vec3f(0.32, 0.31, 0.3), vein * 0.6 + fine * 0.25);
}

fn delayOf(k: i32) -> f32 {
  if (k < 4) { return u.delayA[k]; }
  return u.delayB[k - 4];
}
fn wallNormal(k: i32) -> vec3f {
  let a = f32(k) * PI / 4.0;
  return vec3f(sin(a), 0.0, cos(a));
}
// the arch in a panel's own plane: < 0 inside the glass
fn archDist(x: f32, y: f32) -> f32 {
  let hw = u.arch.x;
  let hs = u.arch.y;
  let foot = 0.18;
  if (y < hs) { return max(abs(x) - hw, foot - y); }
  return length(vec2f(x, y - hs)) - hw;
}
fn archGrad(x: f32, y: f32) -> vec2f {
  let e = 0.002;
  return normalize(vec2f(archDist(x + e, y) - archDist(x - e, y), archDist(x, y + e) - archDist(x, y - e)) + 1e-6);
}

const BRONZE = vec3f(0.95, 0.62, 0.38);

// the glass the ball goes through rings where it went, twice a loop (out, and half a loop later back): the slope of
// the rings at (x, y) of the panel at a time
fn height(r: f32, age: f32) -> f32 {
  let front = u.wave.x * age;
  let k = 2.0 * PI / u.wave.y;
  let d = r - front;
  return exp(-age / (u.wave.z * 0.35)) * exp(-(d / u.wave.w) * (d / u.wave.w)) * sin(k * d) / (1.0 + 3.0 * r);
}
fn ripple(x: f32, y: f32, time: f32, wall: i32) -> vec2f {
  var g = vec2f(0.0);
  for (var i = 0; i < 6; i++) {
    let s = u.rings[i];
    if (i32(s.w) != wall) { continue; }
    let age = fract((time - s.z) / u.view.w) * u.view.w;
    if (age < u.wave.z) {
      let at = vec2f(x, y) - s.xy;
      let r = length(at);
      let e = 0.002;
      let slope = (height(r + e, age) - height(max(r - e, 0.0), age)) / (2.0 * e);
      g += at / max(r, 1e-4) * slope;
    }
  }
  return g * u.misc.z;
}

fn trace(ro0: vec3f, rd0: vec3f, time0: f32) -> vec3f {
  var ro = ro0;
  var rd = rd0;
  var time = time0;
  var through = vec3f(1.0);
  var col = vec3f(0.0);
  let C = centre();
  let A = u.room.x;
  let H = u.room.z;
  let half = A * tan(PI / 8.0);
  let bounces = i32(u.room.w);
  loadPose(time);
  for (var bounce = 0; bounce <= bounces; bounce++) {
    if (max(through.x, max(through.y, through.z)) < 0.015) { break; }
    var t = 1e9;
    var wall = -1;
    for (var k = 0; k < 8; k++) {
      let n = wallNormal(k);
      let dn = dot(rd, n);
      if (dn > 1e-5) {
        let tk = (A - dot(ro - C, n)) / dn;
        if (tk < t) { t = tk; wall = k; }
      }
    }
    var kind = 0; // wall
    if (rd.y < 0.0 && -ro.y / rd.y < t) { t = -ro.y / rd.y; kind = 1; }
    if (rd.y > 0.0 && (H - ro.y) / rd.y < t) { t = (H - ro.y) / rd.y; kind = 2; }
    let fh = figureHit(ro, rd, t);
    if (fh.y >= 0.0) { t = fh.x; kind = 3; }
    let p = ro + rd * t;
    let view = -rd;

    if (kind == 3) {
      let k = u32(fh.y);
      if (k >= BALL) {
        let n = normalize(p - caps[k].a);
        let rim = pow(1.0 - max(dot(n, view), 0.0), 2.0);
        col += through * u.ballTone.rgb * u.ballTone.w * (1.0 - 0.45 * rim);
        break;
      }
      let n = capsuleNormal(p, caps[k]);
      var c = lights(p, n, view, 24.0, u.body.w) * u.body.rgb;
      // a little light through the skin where it is thin, toward the balls
      for (var j = BALL; j < CAPS; j++) {
        let toBall = normalize(caps[j].a - p);
        c += u.body.rgb * u.ballTone.rgb * u.light.x * 0.02 * pow(max(dot(-n, toBall) * 0.5 + 0.5, 0.0), 3.0) / max(dot(caps[j].a - p, caps[j].a - p), 0.2);
      }
      // the floor's light from below
      c += u.body.rgb * 0.02 * max(-n.y, 0.0) * u.light.x;
      col += through * c;
      break;
    }
    if (kind == 1) {
      let n = vec3f(0.0, 1.0, 0.0);
      let q = p.xz - C.xz;
      var base = marble(p.xz * 0.6);
      // a bronze ring let into the floor
      let ring = abs(length(q) - A * 0.82);
      let inlay = 1.0 - smoothstep(0.012, 0.02, ring);
      base = mix(base, BRONZE * 0.5, inlay);
      let fres = pow(1.0 - max(dot(n, view), 0.0), 5.0);
      let refl = mix(u.light.w * 0.35, 1.0, fres) * mix(1.0, 0.8, inlay);
      col += through * (1.0 - refl) * base * lights(p, n, view, 300.0, 0.0);
      through *= refl * mix(vec3f(1.0), BRONZE, inlay);
      ro = p + n * 1e-3;
      rd = reflect(rd, n);
      continue;
    }
    if (kind == 2) {
      let r = length(p.xz - C.xz);
      let R = u.skyTone.w;
      if (r < R) {
        // the evening through the skylight
        let k = r / R;
        let sky = mix(u.skyTone.rgb, vec3f(0.55, 0.42, 0.62) * u.skyTone.rgb, k * k) * u.light.y * 1.2;
        col += through * sky;
      } else {
        let rim = 1.0 - smoothstep(0.03, 0.08, r - R);
        let n = vec3f(0.0, -1.0, 0.0);
        let c = lights(p, n, view, 40.0, 0.5) * mix(vec3f(0.03), BRONZE * 0.6, rim);
        col += through * c;
      }
      break;
    }
    if (wall < 0) { break; }
    // a wall: glass in the arch, bronze round it and on the pillars between, dark stone elsewhere
    let n = wallNormal(wall);
    let tang = vec3f(n.z, 0.0, -n.x);
    let x = dot(p - C, tang);
    let y = p.y;
    let d = archDist(x, y);
    let pillar = half - abs(x);
    if (d < 0.0 && pillar > u.arch.z) {
      var glass = n;
      if (u.misc.z > 0.0 && (wall == 0 || wall == 4 || wall == 3)) {
        let g = ripple(x, y, time, wall);
        glass = normalize(n + tang * g.x + vec3f(0.0, g.y, 0.0));
      }
      through *= vec3f(u.arch.w) * vec3f(1.0, 0.985, 0.96);
      time -= delayOf(wall);
      loadPose(time);
      ro = p - n * 1e-3;
      rd = reflect(rd, glass);
      continue;
    }
    var nn = -n;
    var mat = vec3f(0.025, 0.024, 0.026);
    var gloss = 30.0;
    var spec = 0.2;
    if (d < u.arch.z) {
      let g = archGrad(x, y);
      let k = d / u.arch.z;
      nn = normalize(-n + (tang * g.x + vec3f(0.0, g.y, 0.0)) * cos(k * PI) * 0.9);
      mat = BRONZE * u.misc.w;
      gloss = 90.0;
      spec = 1.0;
    } else if (pillar < 0.12) {
      let k = pillar / 0.12;
      nn = normalize(-n + tang * sign(x) * cos(k * PI) * 0.9);
      mat = BRONZE * u.misc.w * 0.8;
      gloss = 70.0;
      spec = 1.0;
    }
    col += through * mat * lights(p, nn, view, gloss, spec);
    break;
  }
  return col;
}

@vertex
fn vert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn frag(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let n = i32(u.misc.y);
  var col = vec3f(0.0);
  for (var i = 0; i < n * n; i++) {
    let o = (vec2f(f32(i % n), f32(i / n)) + 0.5) / f32(n) - 0.5;
    var ndc = (at.xy + o) / u.view.xy * 2.0 - 1.0;
    ndc.y = -ndc.y;
    let rd = normalize(u.fore.xyz + u.right.xyz * ndc.x + u.up.xyz * ndc.y);
    coreTime = -1e9;
    fullTime = -1e9;
    col += trace(u.eye.xyz, rd, u.view.z);
  }
  return vec4f(col / f32(n * n), 1.0);
}
