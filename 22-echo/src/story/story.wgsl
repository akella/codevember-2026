// Echo, the story: a room of eight arched glasses. The six round the sides are mirrors, each showing the room late
// by its own delay. The two the story is about, in front of him (z = a) and behind (z = -a), are not mirrors at all:
// through them is the next room, which is this one a whole loop of the story late (or, behind, a loop early). It
// looks like a mirror because of how his past is written (see figure.ts). So a ray that meets one of those goes
// straight on, moved back into this room by 2a and its time moved by a loop; a ray that meets a side mirror
// bounces and drops that mirror's delay. Everything is looked up in a table of the room over its time W.
// Traced exactly: capsules, spheres, planes; no marching.

struct Uni {
  view: vec4f, // width, height, time W of the eye, loop T
  eye: vec4f,
  right: vec4f, // half the width of the view
  up: vec4f, // half its height
  fore: vec4f,
  delayA: vec4f, // seconds each side mirror is late, 0..3 (0 is the glass in front, unused)
  delayB: vec4f, // 4..7 (4 is the glass behind, unused)
  room: vec4f, // apothem, side mirror tint, ceiling height, bounces
  arch: vec4f, // glass half width, height where the arch starts, frame width, tint of the two glasses
  light: vec4f, // ball power, sky power, ambient, floor polish
  ballTone: vec4f, // rgb, glow of the ball itself
  skyTone: vec4f, // rgb, radius of the skylight
  body: vec4f, // body colour, sheen
  misc: vec4f, // frame, samples a side, how deep the rings on the glass, bronze
  table: vec4f, // W of its first pose, poses a second, below this W it repeats, every this long
  print: vec4f, // how white a palm print is, how long it takes to fade, how big, light through the glass
  wave: vec4f, // how fast the rings run out, their wavelength, how long they last, how wide a ring is
  events: array<vec4f, 8>, // on the glass in front, in its own time: x, y, when, kind (1 a palm, 2 a ripple, 0 none)
  holds: array<vec4f, 8>, // how long a palm stays, how strong a ripple
};
@group(0) @binding(0) var<uniform> u: Uni;
@group(0) @binding(1) var<storage, read> poses: array<vec4f>;

const CAPS = 19u;
const BALL = 17u; // two balls
const PI = 3.14159265;

struct Cap {
  a: vec3f,
  b: vec3f,
  r: f32,
  glow: f32,
};
var<private> caps: array<Cap, 19>;
var<private> beyond: array<Cap, 4>; // the balls in the rooms through the two glasses, as they are seen from here
var<private> wanted: f32 = 0.0;
var<private> coreTime: f32 = -1e9;
var<private> fullTime: f32 = -1e9;

fn readCap(k: u32, time: f32) -> Cap {
  var w = time;
  let P = u.table.w;
  let low = u.table.z - P;
  if (w < u.table.z) { w = low + (w - low) - P * floor((w - low) / P); }
  let n = arrayLength(&poses) / (CAPS * 2u);
  let f = clamp((w - u.table.x) * u.table.y, 0.0, f32(n - 1u) - 0.001);
  let i0 = u32(f);
  let i1 = min(i0 + 1u, n - 1u);
  var m = f - f32(i0);
  let a0 = poses[(i0 * CAPS + k) * 2u];
  let a1 = poses[(i1 * CAPS + k) * 2u];
  if (k >= BALL && min(a0.w, a1.w) < 1e-4) { m = select(0.0, 1.0, m > 0.5); }
  let a = mix(a0, a1, m);
  let b = mix(poses[(i0 * CAPS + k) * 2u + 1u], poses[(i1 * CAPS + k) * 2u + 1u], m);
  return Cap(a.xyz, b.xyz, a.w, b.w);
}
fn loadPose(time: f32) {
  wanted = time;
  if (coreTime == time) { return; }
  coreTime = time;
  caps[4] = readCap(4u, time);
  caps[BALL] = readCap(BALL, time);
  caps[BALL + 1u] = readCap(BALL + 1u, time);
  let s = vec3f(0.0, 0.0, 2.0 * u.room.x);
  for (var j = 0u; j < 2u; j++) {
    var c = readCap(BALL + j, time - u.view.w);
    c.a += s;
    beyond[j] = c;
    var c2 = readCap(BALL + j, time + u.view.w);
    c2.a -= s;
    beyond[2u + j] = c2;
  }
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

// the nearest of the figure and the balls before tmax: (t, which)
fn figureHit(ro: vec3f, rd: vec3f, tmax: f32) -> vec2f {
  var best = vec2f(tmax, -1.0);
  for (var k = BALL; k < CAPS; k++) {
    if (caps[k].r < 1e-3) { continue; }
    let tb = sphereHit(ro, rd, caps[k].a, caps[k].r);
    if (tb > 1e-4 && tb < best.x) { best = vec2f(tb, f32(k)); }
  }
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

fn skyAt() -> vec3f {
  return vec3f(0.0, u.room.z, 0.0);
}
fn halfSide() -> f32 {
  return u.room.x * tan(PI / 8.0);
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

// does light from l reach p through the glass at z = side * a (in its arch)?
fn throughGlass(p: vec3f, l: vec3f, side: f32) -> bool {
  let z = side * u.room.x;
  let s = (z - p.z) / (l.z - p.z);
  if (s < 0.0 || s > 1.0) { return false; }
  let q = p + (l - p) * s;
  return archDist(q.x, q.y) < 0.0 && halfSide() - abs(q.x) > u.arch.z;
}
fn ballLight(p: vec3f, n: vec3f, view: vec3f, gloss: f32, spec: f32, c: Cap, k: f32) -> vec3f {
  let lv = c.a - p;
  let d2 = max(dot(lv, lv), 0.01);
  let l = lv * inverseSqrt(d2);
  let ball = u.ballTone.rgb * u.light.x * c.glow * k / (d2 + 0.12) * shadow(p, c.a, c.r);
  let hb = normalize(l + view);
  return ball * (max(dot(n, l), 0.0) + spec * pow(max(dot(n, hb), 0.0), gloss) * (gloss + 8.0) / 25.0);
}
// the light of the balls (here, and through the glasses) and of the skylight on a surface
fn lights(p: vec3f, n: vec3f, view: vec3f, gloss: f32, spec: f32) -> vec3f {
  var col = vec3f(0.0);
  for (var k = BALL; k < CAPS; k++) {
    if (caps[k].r < 1e-3) { continue; }
    col += ballLight(p, n, view, gloss, spec, caps[k], 1.0);
  }
  for (var j = 0u; j < 4u; j++) {
    let c = beyond[j];
    if (c.r < 1e-3) { continue; }
    if (!throughGlass(p, c.a, select(-1.0, 1.0, j < 2u))) { continue; }
    col += ballLight(p, n, view, gloss, spec, c, u.arch.w);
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

const BRONZE = vec3f(0.95, 0.62, 0.38);

// the glass in front at its own time g (the one behind is it a loop later): rings where things went through or
// pressed, as a slope in (x, y); and the fog a palm leaves
fn height(r: f32, age: f32) -> f32 {
  let front = u.wave.x * age;
  let k = 2.0 * PI / u.wave.y;
  let d = r - front;
  return exp(-age / (u.wave.z * 0.35)) * exp(-(d / u.wave.w) * (d / u.wave.w)) * sin(k * d) / (1.0 + 3.0 * r);
}
fn ripple(x: f32, y: f32, g: f32) -> vec2f {
  var s = vec2f(0.0);
  for (var i = 0; i < 8; i++) {
    let e = u.events[i];
    if (e.w < 0.5) { continue; }
    let age = g - e.z;
    if (age > 0.0 && age < u.wave.z) {
      let at = vec2f(x, y) - e.xy;
      let r = length(at);
      let h = 0.002;
      let slope = (height(r + h, age) - height(max(r - h, 0.0), age)) / (2.0 * h);
      s += at / max(r, 1e-4) * slope * u.holds[i].y;
    }
  }
  return s * u.misc.z;
}
fn fog(x: f32, y: f32, g: f32) -> f32 {
  var m = 0.0;
  for (var i = 0; i < 8; i++) {
    let e = u.events[i];
    if (e.w < 0.5 || e.w > 1.5) { continue; }
    let age = g - e.z;
    if (age < 0.0) { continue; }
    let hold = u.holds[i].x;
    let left = select(1.0, exp(-(age - hold) / u.print.y), age > hold);
    let grow = smoothstep(0.0, 0.25, age);
    let q = (vec2f(x, y) - e.xy) / u.print.z;
    // a palm and the pads of four fingers
    var d = length(q * vec2f(1.0, 0.85)) - 1.0;
    for (var f = 0; f < 4; f++) {
      let fx = (f32(f) - 1.5) * 0.42;
      d = min(d, length((q - vec2f(fx, 1.35 + 0.15 * (1.0 - abs(fx)))) * vec2f(1.0, 0.6)) - 0.24);
    }
    d = min(d, length((q - vec2f(-1.1, 0.25)) * vec2f(0.8, 1.0)) - 0.28);
    let speck = 0.55 + 0.45 * noise2(vec2f(x, y) * 90.0);
    m = max(m, left * grow * (1.0 - smoothstep(-0.15, 0.25, d)) * speck);
  }
  return m * u.print.x;
}

fn trace(ro0: vec3f, rd0: vec3f, time0: f32) -> vec3f {
  var ro = ro0;
  var rd = rd0;
  var time = time0;
  var through = vec3f(1.0);
  var col = vec3f(0.0);
  let A = u.room.x;
  let H = u.room.z;
  let hw = halfSide();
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
        let tk = (A - dot(ro, n)) / dn;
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
        col += through * u.ballTone.rgb * u.ballTone.w * caps[k].glow * (1.0 - 0.45 * rim);
        break;
      }
      let n = capsuleNormal(p, caps[k]);
      var c = lights(p, n, view, 24.0, u.body.w) * u.body.rgb;
      for (var j = BALL; j < CAPS; j++) {
        if (caps[j].r < 1e-3) { continue; }
        let toBall = normalize(caps[j].a - p);
        c += u.body.rgb * u.ballTone.rgb * u.light.x * caps[j].glow * 0.02 * pow(max(dot(-n, toBall) * 0.5 + 0.5, 0.0), 3.0) / max(dot(caps[j].a - p, caps[j].a - p), 0.2);
      }
      c += u.body.rgb * 0.02 * max(-n.y, 0.0) * u.light.x;
      col += through * c;
      break;
    }
    if (kind == 1) {
      let n = vec3f(0.0, 1.0, 0.0);
      // bookmatched about the middle, so the room through each glass meets this one as a reflection would
      var base = marble(vec2f(p.x, abs(p.z)) * 0.6);
      let ring = abs(length(p.xz) - A * 0.82);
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
      let r = length(p.xz);
      let R = u.skyTone.w;
      if (r < R) {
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
    let n = wallNormal(wall);
    let tang = vec3f(n.z, 0.0, -n.x);
    let x = dot(p, tang);
    let y = p.y;
    let d = archDist(x, y);
    let pillar = hw - abs(x);
    if (d < 0.0 && pillar > u.arch.z) {
      if (wall == 0 || wall == 4) {
        // the window into the next room: the glass's own time, its rings and prints, then straight on
        let side = select(-1.0, 1.0, wall == 0);
        let g = time + select(u.view.w, 0.0, wall == 0);
        if (u.misc.z > 0.0) {
          let s = ripple(p.x, p.y, g);
          rd = normalize(rd + vec3f(s.x, s.y, 0.0) * 2.0);
        }
        let m = fog(p.x, p.y, g);
        if (m > 0.0) {
          col += through * m * vec3f(0.85, 0.88, 0.9) * lights(p, -n, view, 8.0, 0.2) * 0.5;
          through *= 1.0 - 0.6 * m;
        }
        through *= vec3f(u.arch.w) * vec3f(0.97, 1.0, 0.985);
        ro = p + rd * 1e-3 - vec3f(0.0, 0.0, side * 2.0 * A);
        time -= side * u.view.w;
        loadPose(time);
        continue;
      }
      through *= vec3f(u.room.y) * vec3f(1.0, 0.985, 0.96);
      time -= delayOf(wall);
      loadPose(time);
      ro = p - n * 1e-3;
      rd = reflect(rd, n);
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
