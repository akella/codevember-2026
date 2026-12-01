// The small passes: the light the lava gives out as a map (then blurred, for the rock to be lit by), the bloom, the finish.

struct Q {
  a: vec4f, // texel of the source, direction of a blur
  b: vec4f, // stride | bloom, exposure, grain, vignette
  c: vec4f, // 1 / size of the target | , , time, heat haze
  d: vec4f, // lava: gain, kelvin at 0, kelvin at 1, tauS
  e: vec4f, // lava: crack, opening, floor temperature
}
@group(0) @binding(0) var<uniform> q: Q;
@group(0) @binding(1) var tA: texture_2d<f32>;
@group(0) @binding(2) var tB: texture_2d<f32>;
@group(0) @binding(3) var tC: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn bbq(T: f32) -> vec3f {
  let k = mix(q.d.y, q.d.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(tC, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * q.d.x;
}

// what a bit of the surface gives out on the average: plates at their temperature, cracks at the flow's
@fragment
fn fsGlow(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy * q.c.xy;
  let S = textureSampleLevel(tA, samp, uv, 0.0);
  let E = textureSampleLevel(tB, samp, uv, 0.0);
  if (S.y < 0.002) { return vec4f(0.0); }
  let Ts = q.e.z + (S.z - q.e.z) * exp(-S.w / q.d.w);
  let frac = q.e.x;
  return vec4f(mix(bbq(Ts), bbq(S.z), frac) * smoothstep(0.002, 0.008, S.y), 1.0);
}

@fragment
fn fsBlur(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy * q.c.xy;
  let stp = q.a.zw * q.a.xy * q.b.x;
  var w = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  var c = textureSampleLevel(tA, samp, uv, 0.0).rgb * w[0];
  for (var k = 1; k < 5; k++) {
    let o = stp * f32(k);
    c += (textureSampleLevel(tA, samp, uv + o, 0.0).rgb + textureSampleLevel(tA, samp, uv - o, 0.0).rgb) * w[k];
  }
  return vec4f(c, 1.0);
}

@fragment
fn fsDown(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy * q.c.xy;
  let t = q.a.xy;
  let a = textureSampleLevel(tA, samp, uv + t * vec2f(-2.0, -2.0), 0.0).rgb;
  let b = textureSampleLevel(tA, samp, uv + t * vec2f(0.0, -2.0), 0.0).rgb;
  let c = textureSampleLevel(tA, samp, uv + t * vec2f(2.0, -2.0), 0.0).rgb;
  let d = textureSampleLevel(tA, samp, uv + t * vec2f(-2.0, 0.0), 0.0).rgb;
  let e = textureSampleLevel(tA, samp, uv, 0.0).rgb;
  let f = textureSampleLevel(tA, samp, uv + t * vec2f(2.0, 0.0), 0.0).rgb;
  let g = textureSampleLevel(tA, samp, uv + t * vec2f(-2.0, 2.0), 0.0).rgb;
  let h = textureSampleLevel(tA, samp, uv + t * vec2f(0.0, 2.0), 0.0).rgb;
  let i = textureSampleLevel(tA, samp, uv + t * vec2f(2.0, 2.0), 0.0).rgb;
  let j = textureSampleLevel(tA, samp, uv + t * vec2f(-1.0, -1.0), 0.0).rgb;
  let k = textureSampleLevel(tA, samp, uv + t * vec2f(1.0, -1.0), 0.0).rgb;
  let l = textureSampleLevel(tA, samp, uv + t * vec2f(-1.0, 1.0), 0.0).rgb;
  let m = textureSampleLevel(tA, samp, uv + t * vec2f(1.0, 1.0), 0.0).rgb;
  let o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  return vec4f(min(o, vec3f(64.0)), 1.0);
}

@fragment
fn fsUp(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let uv = fp.xy * q.c.xy;
  let t = q.a.xy;
  var s = textureSampleLevel(tA, samp, uv, 0.0).rgb * 4.0;
  s += (textureSampleLevel(tA, samp, uv + vec2f(-t.x, 0.0), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(t.x, 0.0), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(0.0, -t.y), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(0.0, t.y), 0.0).rgb) * 2.0;
  s += textureSampleLevel(tA, samp, uv + vec2f(-t.x, -t.y), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(t.x, -t.y), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(-t.x, t.y), 0.0).rgb + textureSampleLevel(tA, samp, uv + vec2f(t.x, t.y), 0.0).rgb;
  return vec4f(s / 16.0 * q.b.x, 1.0);
}

fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

@fragment
fn fsFinal(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  var uv = fp.xy * q.c.xy;
  // heat haze: the air over the hot lava bends the picture, more where the glow is brighter, in ripples that rise
  if (q.c.w > 0.0) {
    let heat = clamp(dot(textureSampleLevel(tB, samp, uv + vec2f(0.0, 0.03), 0.0).rgb, vec3f(0.3, 0.5, 0.2)), 0.0, 2.0);
    let t = q.c.z;
    let w = vec2f(sin(uv.y * 140.0 + t * 0.9 + 3.0 * sin(uv.x * 37.0 + t * 0.2)), sin(uv.x * 110.0 - t * 0.5 + 2.0 * sin(uv.y * 53.0 + t * 0.7)));
    uv += w * q.c.w * heat * vec2f(0.6, 1.0) * 0.0015;
  }
  let hdr = textureSampleLevel(tA, samp, uv, 0.0).rgb;
  let bl = textureSampleLevel(tB, samp, uv, 0.0).rgb;
  var c = (hdr + bl * q.b.x) * q.b.y;
  let v = (uv - 0.5) * vec2f(1.0, 1.15);
  c *= 1.0 - q.b.w * dot(v, v) * 1.4;
  var o = aces(c);
  o = pow(o, vec3f(1.0 / 2.2));
  let n = fract(sin(dot(fp.xy + q.c.z * 61.0, vec2f(12.9898, 78.233))) * 43758.5453);
  o += (n - 0.5) * (q.b.z + 1.0 / 255.0);
  return vec4f(o, 1.0);
}
