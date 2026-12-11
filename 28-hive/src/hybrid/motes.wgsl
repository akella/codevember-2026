// Motes: specks adrift in the air, seen where there is light to see them by. Each is a small square drawn over
// the finished picture and added to it, so the bloom after takes them too. A mote takes the light of the place
// it is in from the same volume the haze does (light.wgsl), so they come up round the sacs and in the windows'
// beams and are gone in the dark between; it turns as it drifts and glints. Hidden by what is in front of it by
// the hull's own picture (shell.wgsl): how far the nearest thing may be in each pixel.
// Each goes round a closed way of its own made of whole turns of the loop, and the row of them repeats with the
// tunnel, so the loop is as exact as it was.
// (struct Look and its U, with the C_ colours, are written in front of this by index.ts)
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
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(2) var vol: texture_3d<f32>;
@group(0) @binding(3) var lvt: texture_3d<f32>;
@group(0) @binding(5) var sVol: sampler;
@group(0) @binding(11) var hull: texture_2d<f32>;

const TAU = 6.2831853;

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd4(i: u32) -> vec4f {
  let a = pcg(i);
  let b = pcg(a);
  let c = pcg(b);
  let d = pcg(c);
  return vec4f(vec4u(a, b, c, d) >> vec4u(8u)) / 16777216.0;
}
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) col: vec3f,
  @location(2) far: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Out {
  var out: Out;
  out.pos = vec4f(2.0, 2.0, 2.0, 1.0); // (off the picture, until it is known to be seen)
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u)) * 2.0 - 1.0;
  let a = rnd4(ii * 3u + 1u);
  let b = rnd4(ii * 3u + 2u);
  let c = rnd4(ii * 3u + 3u);
  // where it is at rest, and its way round that: once, twice and three times a loop
  var p = vec3f(F.boxMin.x + a.x * F.boxSize.x, 0.03 + a.y * (F.boxMin.y + F.boxSize.y - 0.03), a.z * F.period);
  let t = F.time;
  p += U.moteDrift * vec3f(
    sin(TAU * (t + b.x)) + 0.5 * sin(TAU * (2.0 * t + b.y)) + 0.25 * sin(TAU * (3.0 * t + b.z)),
    0.5 * sin(TAU * (t + c.x)) + 0.35 * sin(TAU * (2.0 * t + c.y)),
    sin(TAU * (t + c.z)) + 0.5 * sin(TAU * (2.0 * t + b.w)) + 0.25 * sin(TAU * (3.0 * t + c.w)));
  // the length of the tunnel that is ahead of the eye
  let back = F.ro.z - 1.0;
  let along = fract((p.z - back) / F.period);
  p.z = back + along * F.period;

  let rel = p - F.ro;
  let zc = dot(rel, F.fw);
  if (zc < 0.1 || p.y < 0.02) { return out; }
  let sx = dot(rel, F.rt) / (zc * F.tanFov * F.aspect);
  let sy = dot(rel, F.up) / (zc * F.tanFov);
  if (abs(sx) > 1.15 || abs(sy) > 1.15) { return out; }
  // not in the flesh, nor in a sac or behind a window's skin
  let q = (p - F.boxMin) / F.boxSize;
  let v = textureSampleLevel(vol, sVol, q, 0.0);
  if (v.x < 0.04 || (v.y < U.skinTh + 0.03 && v.z < 0.0)) { return out; }

  // as big as it is; near the eye out of focus, a soft round; never less than a pixel, and dimmer for it instead
  let size = U.moteSize * (0.5 + 1.2 * a.w * a.w);
  let rpx = size / (zc * F.pix);
  let blur = U.moteBlur * abs(1.0 / zc - 1.0 / 4.0) / F.pix;
  let R = clamp(sqrt(rpx * rpx + blur * blur), 1.1, 48.0);
  let L = textureSampleLevel(lvt, sVol, q, 0.0);
  let glint = 0.3 + 1.7 * pow(0.5 + 0.5 * sin(TAU * ((2.0 + floor(b.w * 7.0)) * t + c.w)), 4.0);
  let far = length(rel);
  let air = exp(-U.fog * far * mix(vec3f(1.0), vec3f(0.55, 1.1, 1.7), U.fogRed));
  let fade = smoothstep(0.1, 0.3, zc) * (1.0 - smoothstep(0.75, 0.97, along));
  // Seen by the light that comes from somewhere: a sac's, a window's beam; hardly by the red that is all round.
  // And most of all looking toward the light through them, as dust is in a sunbeam.
  let lv = length(L.yzw);
  let toward = max(dot(rel / far, L.yzw / max(lv, 1e-6)), 0.0);
  let lit = (lv * (0.3 + 1.7 * toward * toward) + U.moteDim * L.x) * mix(C_deep(), C_light(), smoothstep(0.0, 0.6, lv / max(L.x, 1e-6)));
  out.col = U.moteGain * lit * air * (glint * fade * rpx * rpx / (R * R));
  out.uv = corner;
  out.far = far;
  out.pos = vec4f(sx + corner.x * R * 2.0 / F.res.x, sy + corner.y * R * 2.0 / F.res.y, 0.0, 1.0);
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  let d2 = dot(in.uv, in.uv);
  if (d2 > 1.0) { discard; }
  let h = textureLoad(hull, vec2i(in.pos.xy), 0).r;
  var seen = 1.0;
  if (h > 0.0) { seen = clamp((h + 0.08 - in.far) / 0.08, 0.0, 1.0); }
  let k = (1.0 - d2) * (1.0 - d2);
  return vec4f(in.col * (k * seen), 0.0);
}
