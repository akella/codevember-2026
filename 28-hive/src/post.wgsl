// After the march: a glow round what is bright (the picture halved five times and added back), a film curve,
// darker corners, grain.
struct PU {
  res: vec2f, texel: vec2f, // of what is drawn into; of what is read
  thr: f32, bloom: f32, exposure: f32, grain: f32,
  vignette: f32, time: f32, first: f32, p0: f32,
}
@group(0) @binding(0) var<uniform> P: PU;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn down(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / P.res;
  let o = P.texel;
  var c = textureSampleLevel(src, smp, uv + vec2f(-o.x, -o.y), 0.0).rgb + textureSampleLevel(src, smp, uv + vec2f(o.x, -o.y), 0.0).rgb
        + textureSampleLevel(src, smp, uv + vec2f(-o.x, o.y), 0.0).rgb + textureSampleLevel(src, smp, uv + vec2f(o.x, o.y), 0.0).rgb;
  c *= 0.25;
  if (P.first > 0.5) {
    c = min(c, vec3f(40.0));
    let l = max(c.r, max(c.g, c.b));
    c *= smoothstep(P.thr * 0.5, P.thr * 1.5, l);
  }
  return vec4f(c, 1.0);
}

@fragment
fn up(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / P.res;
  let o = P.texel;
  var c = textureSampleLevel(src, smp, uv, 0.0).rgb * 4.0;
  c += (textureSampleLevel(src, smp, uv + vec2f(o.x, 0.0), 0.0).rgb + textureSampleLevel(src, smp, uv - vec2f(o.x, 0.0), 0.0).rgb
      + textureSampleLevel(src, smp, uv + vec2f(0.0, o.y), 0.0).rgb + textureSampleLevel(src, smp, uv - vec2f(0.0, o.y), 0.0).rgb) * 2.0;
  c += textureSampleLevel(src, smp, uv + o, 0.0).rgb + textureSampleLevel(src, smp, uv - o, 0.0).rgb
     + textureSampleLevel(src, smp, uv + vec2f(o.x, -o.y), 0.0).rgb + textureSampleLevel(src, smp, uv + vec2f(-o.x, o.y), 0.0).rgb;
  return vec4f(c / 16.0, 1.0);
}

#ifdef FINAL
@group(0) @binding(3) var glowTex: texture_2d<f32>;

fn film(x: vec3f) -> vec3f {
  return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
@fragment
fn last(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / P.res;
  var c = textureSampleLevel(src, smp, uv, 0.0).rgb + textureSampleLevel(glowTex, smp, uv, 0.0).rgb * P.bloom;
  let q = uv - 0.5;
  c *= P.exposure * (1.0 - P.vignette * dot(q, q) * 1.6);
  c = film(c);
  c = pow(c, vec3f(1.0 / 2.2));
  let g = fract(sin(dot(pos.xy + P.time * 61.0, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4f(c + g * P.grain, 1.0);
}
#endif
