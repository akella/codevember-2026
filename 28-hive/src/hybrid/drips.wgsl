// Drips: a bead swells under a sac or on the roof, lets go, falls, and where it meets the water rings go out.
// Two small pictures, neither of them the march's business:
//   rings  every ring that is out now, drawn from above into a map of the whole water (x across, z along, the
//          tunnel's length once): the water's slope there, two ways. The water's shading reads it with one look
//          (march.wgsl, fn waterN) instead of going through the drips for every pixel.
//   drops  the bead and the falling drop, a streak added to the picture after the march with the motes: lit by
//          the light of where it is, hidden by the hull's own picture of how far the nearest thing may be.
// Each place drips a whole number of times a loop, so the loop is as exact as it was.
// (struct Look and its U, the C_ colours and LOOP_S, the loop's seconds, are written in front of this by index.ts)
struct Frame {
  ro: vec3f, time: f32,
  fw: vec3f, tanFov: f32,
  rt: vec3f, aspect: f32,
  up: vec3f, frame: f32,
  res: vec2f, period: f32, beat: f32,
  boxMin: vec3f, pix: f32,
  boxSize: vec3f, tmax: f32,
  nEmit: f32, e0: f32, e1: f32, e2: f32,
  gridN: vec4f,
}
struct Drip { p: vec4f, e: vec4f } // where it lets go (x, how high, z) and when in the loop; how many a loop, how big, 0, 0
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(3) var lvt: texture_3d<f32>;
@group(0) @binding(4) var<storage, read> drips: array<Drip>;
@group(0) @binding(5) var sVol: sampler;
@group(0) @binding(11) var hull: texture_2d<f32>;

const TAU = 6.2831853;
const SPEED = 0.3; // how fast a ring goes out, m/s
const WAVE = 0.075; // from crest to crest, m

// where in its turn a drip is: x seconds since it let go, y the seconds of a turn, z the seconds it falls
fn clock(d: Drip) -> vec3f {
  let turn = LOOP_S / d.e.x;
  return vec3f(fract(d.e.x * F.time + d.p.w) * turn, turn, sqrt(2.0 * d.p.y / U.dripG));
}

struct RingOut {
  @builtin(position) pos: vec4f,
  @location(0) at: vec2f, // metres from where it fell
  @location(1) age: f32,
  @location(2) life: f32,
}
@vertex
fn vsRing(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> RingOut {
  var out: RingOut;
  out.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  let d = drips[ii / 3u];
  let c = clock(d);
  let age = c.x - c.z;
  let life = min(4.0, c.y - c.z - 0.1);
  if (age <= 0.0 || age >= life) { return out; }
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u)) * 2.0 - 1.0;
  let reach = SPEED * age + 2.5 * (0.05 + 0.07 * age);
  out.at = corner * reach;
  out.age = age;
  out.life = life;
  // (three times, a tunnel's length apart: a ring near the seam is on both sides of it)
  let z = d.p.z + (f32(ii % 3u) - 1.0) * F.period + out.at.y;
  let x = d.p.x + out.at.x;
  out.pos = vec4f((x - F.boxMin.x) / F.boxSize.x * 2.0 - 1.0, 1.0 - z / F.period * 2.0, 0.0, 1.0);
  return out;
}
@fragment
fn fsRing(in: RingOut) -> @location(0) vec4f {
  let r = length(in.at);
  let width = 0.05 + 0.07 * in.age;
  let x = r - SPEED * in.age;
  let swell = smoothstep(0.0, 0.1, in.age) * (1.0 - smoothstep(0.55 * in.life, in.life, in.age)) / (1.0 + 2.5 * r);
  let slope = -sin(TAU * x / WAVE) * exp(-x * x / (width * width)) * swell;
  return vec4f(in.at / max(r, 1e-4) * slope, 0.0, 0.0);
}

struct DropOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) col: vec3f,
  @location(2) far: f32,
  @location(3) cap: f32, // (how long it is, in widths: the ends are round)
}
@vertex
fn vsDrop(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DropOut {
  var out: DropOut;
  out.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  let d = drips[ii];
  let c = clock(d);
  let grow = min(1.6, 0.35 * c.y);
  var size = U.dripSize * d.e.y;
  var y = d.p.y;
  var long = size;
  if (c.x < c.z) {
    // falling: as long as it goes in the time the eye's shutter is open
    y -= 0.5 * U.dripG * c.x * c.x;
    long = size + U.dripG * c.x / 50.0;
  } else if (c.x > c.y - grow) {
    // swelling where it hangs, a little longer than wide as it fills
    let a = (c.x - (c.y - grow)) / grow;
    size *= sqrt(a);
    long = size * (1.0 + 0.8 * a);
    y -= 0.5 * long;
  } else { return out; }
  var p = vec3f(d.p.x, y - 0.5 * long, d.p.z);
  let back = F.ro.z - 1.0;
  let along = fract((p.z - back) / F.period);
  p.z = back + along * F.period;
  let rel = p - F.ro;
  let zc = dot(rel, F.fw);
  if (zc < 0.15) { return out; }
  let mid = vec2f(dot(rel, F.rt) / (zc * F.tanFov * F.aspect), dot(rel, F.up) / (zc * F.tanFov));
  if (abs(mid.x) > 1.1 || abs(mid.y) > 1.3) { return out; }
  // a streak along the way it falls as the picture has it, never thinner than a pixel and dimmer for that instead
  let px = vec2f(0.5 * F.res.x, 0.5 * F.res.y);
  var way = vec2f(dot(vec3f(0.0, 1.0, 0.0), F.rt) / (F.tanFov * F.aspect), dot(vec3f(0.0, 1.0, 0.0), F.up) / F.tanFov) * px;
  way = way / max(length(way), 1e-4);
  let wide = 0.5 * size / (zc * F.pix);
  let R = max(wide, 1.1);
  let half = 0.5 * long / (zc * F.pix) + R;
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u)) * 2.0 - 1.0;
  let off = way * (corner.y * half) + vec2f(way.y, -way.x) * (corner.x * R);
  let L = textureSampleLevel(lvt, sVol, (p - F.boxMin) / F.boxSize, 0.0);
  let far = length(rel);
  let air = exp(-U.fog * far * mix(vec3f(1.0), vec3f(0.55, 1.1, 1.7), U.fogRed));
  // (water: what it shows is the lights themselves, bent through it. So the lights' own colour, by the light that
  // comes from somewhere and a little of the rest; the red of the walls on it came out pink)
  let fade = smoothstep(0.15, 0.4, zc) * (1.0 - smoothstep(0.75, 0.97, along));
  out.col = U.dripGain * (length(L.yzw) + 0.25 * L.x) * C_light() * air * (fade * wide / R);
  out.uv = vec2f(corner.x, corner.y * half / R);
  out.cap = half / R;
  out.far = far;
  out.pos = vec4f(mid + off / px, 0.0, 1.0);
  return out;
}
@fragment
fn fsDrop(in: DropOut) -> @location(0) vec4f {
  let end = max(abs(in.uv.y) - (in.cap - 1.0), 0.0);
  let k = max(1.0 - in.uv.x * in.uv.x - end * end, 0.0);
  let h = textureLoad(hull, vec2i(in.pos.xy), 0).r;
  var seen = 1.0;
  if (h > 0.0) { seen = clamp((h + 0.08 - in.far) / 0.08, 0.0, 1.0); }
  return vec4f(in.col * (k * k * seen), 0.0);
}
