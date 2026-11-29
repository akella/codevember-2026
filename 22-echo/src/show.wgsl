// The marched picture put together: glow, the star itself with the spikes a telescope's struts give it, and the
// whole brought into the range a screen has.

struct Shown {
  size: vec4f, // of the screen, then exposure and grain
  more: vec4f, // frame, vignette, how much glow, how far it spreads
  star: vec4f, // where the star is on the screen, how bright, how large
  spike: vec4f, // how strong its spikes, how long, their angle, colour
};
@group(0) @binding(0) var<uniform> S: Shown;
@group(0) @binding(1) var pic: texture_2d<f32>;
@group(0) @binding(2) var soft: sampler;
@group(0) @binding(3) var glow: texture_2d<f32>;
@group(0) @binding(4) var<storage, read> starlight: vec4f;

@vertex
fn vert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

fn tame(c: vec3f) -> vec3f {
  let b = bitcast<vec3u>(c) & vec3u(0x7f800000u);
  return select(max(c, vec3f(0.0)), vec3f(0.0), b == vec3u(0x7f800000u));
}
@fragment
fn down(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(pic));
  let uv = at.xy * 2.0 * texel;
  var sum = tame(textureSampleLevel(pic, soft, uv, 0.0).rgb) * 4.0;
  sum += tame(textureSampleLevel(pic, soft, uv + vec2f(-1.0, -1.0) * texel, 0.0).rgb);
  sum += tame(textureSampleLevel(pic, soft, uv + vec2f(1.0, -1.0) * texel, 0.0).rgb);
  sum += tame(textureSampleLevel(pic, soft, uv + vec2f(-1.0, 1.0) * texel, 0.0).rgb);
  sum += tame(textureSampleLevel(pic, soft, uv + vec2f(1.0, 1.0) * texel, 0.0).rgb);
  return vec4f(sum / 8.0, 1.0);
}
@fragment
fn up(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(pic));
  let uv = at.xy * 0.5 * texel;
  var sum = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1), f32(k >> 1)) * 2.0 - 1.0;
    sum += textureSampleLevel(pic, soft, uv + o * texel, 0.0).rgb * 2.0;
    sum += textureSampleLevel(pic, soft, uv + vec2f(o.x * f32(k >> 1), o.y * f32(1 - (k >> 1))) * 2.0 * texel, 0.0).rgb;
  }
  return vec4f(sum / 12.0 * S.more.w, 1.0);
}

// the picture where uv falls, by Catmull-Rom from its 4x4 nearest (nine bilinear taps): a picture traced smaller than
// the screen stays sharper than bilinear would leave it, and one the screen's size is unchanged
fn sharpAt(uv: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(pic));
  let sp = uv * size;
  let t1 = floor(sp - 0.5) + 0.5;
  let f = sp - t1;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (t1 - 1.0) / size;
  let p3 = (t1 + 2.0) / size;
  let p12 = (t1 + w2 / w12) / size;
  var c = vec3f(0.0);
  c += tame(textureSampleLevel(pic, soft, vec2f(p0.x, p0.y), 0.0).rgb) * w0.x * w0.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p12.x, p0.y), 0.0).rgb) * w12.x * w0.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p3.x, p0.y), 0.0).rgb) * w3.x * w0.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p0.x, p12.y), 0.0).rgb) * w0.x * w12.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p12.x, p12.y), 0.0).rgb) * w12.x * w12.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p3.x, p12.y), 0.0).rgb) * w3.x * w12.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p0.x, p3.y), 0.0).rgb) * w0.x * w3.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p12.x, p3.y), 0.0).rgb) * w12.x * w3.y;
  c += tame(textureSampleLevel(pic, soft, vec2f(p3.x, p3.y), 0.0).rgb) * w3.x * w3.y;
  // (kept within its four nearest: no bright ring round a white shirt on black marble)
  let i = vec2i(t1 - 0.5);
  let m = vec2i(textureDimensions(pic)) - 1;
  let a = tame(textureLoad(pic, clamp(i, vec2i(0), m), 0).rgb);
  let b = tame(textureLoad(pic, clamp(i + vec2i(1, 0), vec2i(0), m), 0).rgb);
  let d = tame(textureLoad(pic, clamp(i + vec2i(0, 1), vec2i(0), m), 0).rgb);
  let e = tame(textureLoad(pic, clamp(i + vec2i(1, 1), vec2i(0), m), 0).rgb);
  return clamp(c, min(min(a, b), min(d, e)), max(max(a, b), max(d, e)));
}

// FXAA (the console version) on the traced picture, before it is scaled to the screen: one ray a pixel leaves stairs
// on every edge, and scaling makes them bigger
fn lumaAt(c: vec3f) -> f32 {
  let l = dot(c, vec3f(0.299, 0.587, 0.114));
  return l / (1.0 + l);
}
fn picAt(uv: vec2f) -> vec3f {
  return tame(textureSampleLevel(pic, soft, uv, 0.0).rgb);
}
@fragment
fn fxaa(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(pic));
  let uv = at.xy * texel;
  let cM = picAt(uv);
  let lM = lumaAt(cM);
  let lNW = lumaAt(picAt(uv + vec2f(-0.5, -0.5) * texel));
  let lNE = lumaAt(picAt(uv + vec2f(0.5, -0.5) * texel));
  let lSW = lumaAt(picAt(uv + vec2f(-0.5, 0.5) * texel));
  let lSE = lumaAt(picAt(uv + vec2f(0.5, 0.5) * texel));
  let lo = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  let hi = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (hi - lo < max(0.04, hi * 0.12)) { return vec4f(cM, 1.0); }
  var dir = vec2f(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  let reduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), vec2f(-8.0), vec2f(8.0)) * texel;
  let a = 0.5 * (picAt(uv + dir * (1.0 / 3.0 - 0.5)) + picAt(uv + dir * (2.0 / 3.0 - 0.5)));
  let b = a * 0.5 + 0.25 * (picAt(uv - dir * 0.5) + picAt(uv + dir * 0.5));
  let lb = lumaAt(b);
  return vec4f(select(b, a, lb < lo || lb > hi), 1.0);
}

// a shoulder that lets a hue go to white as it gets bright
fn curve(x: vec3f) -> vec3f {
  let a = x * (x * 2.51 + 0.03);
  let b = x * (x * 2.43 + 0.59) + 0.14;
  return clamp(a / b, vec3f(0.0), vec3f(1.0));
}

// a point seen through a telescope: a core, a wide faint halo, and four spikes
fn psf(d: vec2f) -> f32 {
  let core = S.star.w;
  let r2 = dot(d, d);
  var v = exp(-r2 / (2.0 * core * core)) + 0.03 / pow(1.0 + r2 / (core * core * 16.0), 1.5);
  let c = cos(S.spike.z);
  let s = sin(S.spike.z);
  let u = abs(vec2f(c * d.x + s * d.y, -s * d.x + c * d.y));
  let thin = 0.7 * core;
  v += S.spike.x * (exp(-u.y / thin) * exp(-u.x / S.spike.y) + exp(-u.x / thin) * exp(-u.y / S.spike.y)) * 0.35;
  return v;
}

@fragment
fn frag(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / S.size.xy;
  var col = sharpAt(uv);
  col = mix(col, textureSampleLevel(glow, soft, uv, 0.0).rgb, S.more.z);
  col += starlight.rgb * S.star.z * psf(at.xy - S.star.xy);
  col *= S.size.z;
  let away = uv - 0.5;
  col *= 1.0 - S.more.y * dot(away, away) * 1.6;
  let m = max(col.r, max(col.g, col.b));
  col = mix(col, vec3f(m), 0.12 * smoothstep(0.8, 6.0, m));
  col = curve(col);
  let grey = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = mix(vec3f(grey), col, S.spike.w);
  col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  let n = fract(52.9829189 * fract(dot(at.xy + S.more.x * vec2f(5.3, 9.1), vec2f(0.06711056, 0.00583715))));
  col += (n - 0.5) * S.size.w;
  return vec4f(col, 1.0);
}
