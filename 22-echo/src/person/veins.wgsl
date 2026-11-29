// The marble's veins, worked out once into textures (the tracer looked them up as noise at every floor and wall hit,
// 16 noises each): two channels, the broad veins and the fine ones, mixed by the look's values where they are used.
// Layer 0 is the floor (q = (x, |z|) 0.6 over -3..3 by 0..3), layers 1..8 the walls (x along the wall -2.2..2.2, y up
// 0..8, q = (x + 9.7 wall, y) 0.55), as person.wgsl reads them.

@group(0) @binding(0) var<uniform> layer: vec4f; // which, width, height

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

@vertex
fn vert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn frag(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / layer.yz;
  var q: vec2f;
  if (layer.x < 0.5) {
    q = vec2f(mix(-3.0, 3.0, uv.x), 3.0 * uv.y);
  } else {
    q = vec2f(mix(-2.2, 2.2, uv.x) + (layer.x - 1.0) * 9.7, 8.0 * uv.y) * 0.55;
  }
  let w = vec2f(fbm2(q * 0.7), fbm2(q * 0.7 + 5.2));
  let v = fbm2(q * 0.9 + w * 2.5);
  let vein = 1.0 - smoothstep(0.0, 0.035, abs(v - 0.5));
  let fine = 1.0 - smoothstep(0.0, 0.012, abs(fbm2(q * 2.3 + w * 3.0) - 0.5));
  return vec4f(vein, fine, 0.0, 1.0);
}
