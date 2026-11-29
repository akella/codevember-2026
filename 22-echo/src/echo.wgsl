// Echo: a star flares once a loop inside a cloud of dust, and the flash is seen coming back off the dust later and
// later the further it had to go round. A speck at p is seen lit at the delay
//   tau = (|p| + |eye - p| - |eye|) / c
// after the star itself: on an ellipsoid with the star and the eye for foci (a paraboloid for an eye far away), so
// the lit shell sweeps out through the dust and shows it a sheet at a time, as Hubble saw round V838 Monocerotis.

struct P {
  view: vec4f, // width and height marched, radians a pixel, the phase of the loop
  eye: vec4f, // where the eye is, and how far from the star
  right: vec4f, // half the width of the view, the way right
  up: vec4f, // half its height, the way up
  fore: vec4f, // the way ahead
  dust: vec4f, // radius of the dust, its thickness, steps, the speed of light (radii a loop)
  light: vec4f, // forward scattering, brightness, how near the star light softens, light from elsewhere
  tint: vec4f, // the dust's colour, the background stars
  gen: vec4f, // dust: size of its swirls, how far they are warped, how thin its sheets, the hole round the star
  gen2: vec4f, // dust: old shells, how many, seed, fine threads
  gen3: vec4f, // dust: where it starts to thin out at the edge
  dims: vec4f, // voxels of the dust, of its depth from the star, frame, how fast light thins out from the star (2 is true)
};
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var dust: texture_3d<f32>;
@group(0) @binding(3) var depth: texture_3d<f32>; // how much dust lies between the star and each place
@group(0) @binding(4) var<storage, read> curve: array<vec4f>; // the light of the star over a loop, then its running sum
@group(0) @binding(5) var<storage, read_write> starlight: vec4f;

const TAU = 6.28318530718;

// ---- noise

fn pcg3(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
fn rand3(c: vec3f) -> vec3f {
  return vec3f(pcg3(bitcast<vec3u>(vec3i(c)))) / 4294967295.0;
}
fn corner(i: vec3f, f: vec3f, o: vec3f) -> f32 {
  return dot(rand3(i + o) * 2.0 - 1.0, f - o);
}
fn noise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = mix(corner(i, f, vec3f(0, 0, 0)), corner(i, f, vec3f(1, 0, 0)), u.x);
  let b = mix(corner(i, f, vec3f(0, 1, 0)), corner(i, f, vec3f(1, 1, 0)), u.x);
  let c = mix(corner(i, f, vec3f(0, 0, 1)), corner(i, f, vec3f(1, 0, 1)), u.x);
  let d = mix(corner(i, f, vec3f(0, 1, 1)), corner(i, f, vec3f(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
const TURN = mat3x3f(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
fn fbm(p0: vec3f, octaves: i32) -> f32 {
  var p = p0;
  var sum = 0.0;
  var a = 0.6;
  for (var i = 0; i < octaves; i++) {
    sum += a * noise(p);
    p = TURN * p * 2.03;
    a *= 0.5;
  }
  return sum;
}

// ---- the volumes, a slice at a time

struct Slice {
  @builtin(position) at: vec4f,
  @location(0) @interpolate(flat) z: u32,
};
@vertex
fn slice(@builtin(vertex_index) i: u32, @builtin(instance_index) z: u32) -> Slice {
  return Slice(vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0), z);
}
fn place(s: Slice, n: f32) -> vec3f {
  return ((vec3f(s.at.xy, f32(s.z) + 0.5) / n) * 2.0 - 1.0) * U.dust.x;
}
fn uvw(p: vec3f) -> vec3f {
  return p / (2.0 * U.dust.x) + 0.5;
}

// the dust: the places where a warped noise passes through nought are sheets, and a sheet seen edge on is a thread
@fragment
fn makeDust(s: Slice) -> @location(0) vec4f {
  let x = place(s, U.dims.x) / U.dust.x;
  let r = length(x);
  let envelope = smoothstep(U.gen.w, U.gen.w + 0.25, r) * (1.0 - smoothstep(U.gen3.x, 0.99, r));
  if (envelope <= 0.0) { return vec4f(0.0); }
  let seed = rand3(vec3f(U.gen2.z, 7.0, 13.0)) * 97.0;
  var q = x * U.gen.x + seed;
  let w = vec3f(fbm(q, 4), fbm(q + vec3f(5.2, 1.3, 2.8), 4), fbm(q + vec3f(1.7, 9.2, 4.1), 4));
  q += w * U.gen.y;
  let a = fbm(q, 5);
  var d = pow(1.0 - min(abs(a) * 1.6, 1.0), U.gen.z);
  let b = fbm(q * 2.3 + 11.0, 4);
  d *= mix(1.0, pow(1.0 - min(abs(b) * 1.6, 1.0), 3.0) * 1.6, U.gen2.w);
  d *= smoothstep(-0.3, 0.4, fbm(x * 1.3 + seed.zxy, 3));
  d *= max(0.0, 1.0 + U.gen2.x * sin(r * U.gen2.y * TAU + a * 4.0));
  return vec4f(d * envelope, 0.0, 0.0, 1.0);
}

// how much dust the star's light goes through to get to each place
@fragment
fn makeDepth(s: Slice) -> @location(0) vec4f {
  let p = place(s, U.dims.y);
  let n = 192;
  var sum = 0.0;
  for (var i = 0; i < n; i++) {
    sum += textureSampleLevel(dust, lin, uvw(p * (f32(i) + 0.5) / f32(n)), 0.0).r;
  }
  return vec4f(sum * length(p) / f32(n), 0.0, 0.0, 1.0);
}

// ---- the light of the star, as a loop of it and its running sum

fn steps() -> u32 {
  return arrayLength(&curve) / 2u - 1u;
}
fn shine(x: f32) -> vec3f {
  let n = steps();
  let f = fract(x) * f32(n);
  let i = min(u32(f), n - 1u);
  return mix(curve[i].rgb, curve[i + 1u].rgb, f - f32(i));
}
fn summed(x: f32) -> vec3f {
  let n = steps();
  let w = floor(x);
  let f = (x - w) * f32(n);
  let i = min(u32(f), n - 1u);
  return w * curve[2u * n + 1u].rgb + mix(curve[n + 1u + i].rgb, curve[n + 2u + i].rgb, f - f32(i));
}
// the mean light over a while, so a flash shorter than a step is not missed or stepped
fn shineOver(a: f32, b: f32) -> vec3f {
  let d = b - a;
  if (abs(d) < 2e-4) { return shine(0.5 * (a + b)); }
  return (summed(b) - summed(a)) / d;
}
fn delay(p: vec3f) -> f32 {
  return (length(p) + length(U.eye.xyz - p) - U.eye.w) / U.dust.w;
}

// ---- the picture

@vertex
fn vert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

fn hg(c: f32, g: f32) -> f32 {
  let k = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (4.0 * 3.14159265 * k * sqrt(k));
}

// stars far behind, one or none in each cell of a grid of the sky, a pixel or so across
fn stars(dir: vec3f) -> vec3f {
  let k = 520.0;
  let q = dir * k;
  let base = floor(q);
  let wide = U.view.z * 0.55;
  var sum = vec3f(0.0);
  for (var i = 0; i < 27; i++) {
    let cell = base + vec3f(f32(i % 3), f32((i / 3) % 3), f32(i / 9)) - 1.0;
    let h = rand3(cell + 1771.0);
    if (h.x > 0.012) { continue; }
    let at = normalize(cell + 0.2 + 0.6 * rand3(cell + 31.0));
    let a = length(cross(at, dir));
    if (dot(at, dir) < 0.0) { continue; }
    let bright = pow(h.y, 12.0) * 30.0 + h.y * h.y * 0.25;
    let warm = h.z;
    let tone = mix(vec3f(0.75, 0.85, 1.0), vec3f(1.0, 0.8, 0.55), warm);
    sum += tone * bright * exp(-a * a / (2.0 * wide * wide)) * (0.25 / k) * (0.25 / k) / (wide * wide);
  }
  return sum * U.tint.w;
}

fn ign(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn march(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var ndc = at.xy / U.view.xy * 2.0 - 1.0;
  ndc.y = -ndc.y;
  let dir = normalize(U.fore.xyz + U.right.xyz * ndc.x + U.up.xyz * ndc.y);
  let eye = U.eye.xyz;
  let R = U.dust.x;
  let sigma = U.dust.y;
  let t = U.view.w;
  var col = vec3f(0.0);
  var T = 1.0;
  let b = dot(eye, dir);
  let h = b * b - (dot(eye, eye) - R * R);
  if (h > 0.0) {
    let s0 = max(-b - sqrt(h), 0.0);
    let s1 = -b + sqrt(h);
    let n = U.dust.z;
    let ds = (s1 - s0) / n;
    let j = ign(at.xy + f32(u32(U.dims.z) % 64u) * vec2f(5.588238, 9.1));
    var s = s0 + ds * j;
    var before = delay(eye + dir * (s - 0.5 * ds));
    for (var i = 0; i < i32(n); i++) {
      let p = eye + dir * s;
      let next = delay(p + dir * 0.5 * ds);
      let d = textureSampleLevel(dust, lin, uvw(p), 0.0).r;
      if (d > 1e-3) {
        let r = length(p);
        let light = shineOver(t - next, t - before);
        let reach = exp(-sigma * textureSampleLevel(depth, lin, uvw(p), 0.0).r);
        let ph = hg(dot(p / r, normalize(eye - p)), U.light.x);
        let lit = light * reach * ph * U.light.y / pow(r * r + U.light.z * U.light.z, 0.5 * U.dims.w) + U.light.w;
        col += T * (1.0 - exp(-sigma * d * ds)) * lit * U.tint.rgb;
        T *= exp(-sigma * d * ds);
      }
      before = next;
      s += ds;
    }
  }
  col += T * stars(dir);
  return vec4f(col, T);
}

// the star itself, as much of it as comes through the dust
@compute @workgroup_size(1)
fn shineStar() {
  let eye = U.eye.xyz;
  let n = 256;
  var sum = 0.0;
  for (var i = 0; i < n; i++) {
    let p = eye * (f32(i) + 0.5) / f32(n);
    if (all(abs(p) < vec3f(U.dust.x))) {
      sum += textureSampleLevel(dust, lin, uvw(p), 0.0).r;
    }
  }
  starlight = vec4f(shine(U.view.w) * exp(-U.dust.y * sum * U.eye.w / f32(n)), 1.0);
}
