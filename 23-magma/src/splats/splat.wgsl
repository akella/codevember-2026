// Magma as gaussian splats (splats.html): each particle of the lava sim is a 3D gaussian, as in 3D gaussian splatting (Kerbl et
// al. 2023): an ellipsoid stretched along its velocity and flattened across the surface, projected to an ellipse on the screen
// (the EWA splatting Jacobian), drawn back to front with "over" blending after a bitonic sort by depth. Hot lava is a glowing,
// half clear haze; crust is opaque and dark; the cracks of the crust (voronoi of the coordinates each particle carries) are
// the splats near a crack, at the heat of the core.

struct R {
  eye: vec4f,
  right: vec4f,
  up: vec4f,
  fore: vec4f,
  size: vec4f, // width, height, aspect, plate dim
  dom: vec4f,
  keyL: vec4f,
  keyC: vec4f,
  lava2: vec4f, // gain, kelvin at 0, kelvin at 1, glow
  lava3: vec4f, // bump, rock glow, floor temperature, radius
  part: vec4f, // far, -, -, spray
  part2: vec4f, // plates, crack width, crust below this, crack temperature
  vp: mat4x4f,
  view: mat4x4f,
  sp: vec4f, // stretch with speed, flatten, opacity of crust, opacity of hot lava
  sp2: vec4f, // focal length in pixels, size scale, crack width factor, -
}
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var<storage, read> pos2: array<vec4f>;
@group(0) @binding(2) var<storage, read> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read> mtl: array<vec4f>;
@group(0) @binding(4) var<storage, read> order: array<u32>;
@group(0) @binding(5) var texLut: texture_2d<f32>;
@group(0) @binding(6) var samp: sampler;
@group(0) @binding(7) var texRock: texture_2d<f32>;

fn bb(T: f32) -> vec3f {
  let k = mix(r.lava2.y, r.lava2.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * r.lava2.x;
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
// the rock under everything
@fragment
fn fsCopy(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  return vec4f(textureLoad(texRock, vec2i(fp.xy), 0).rgb, 1.0);
}

struct SOut {
  @builtin(position) pos: vec4f,
  @location(0) d: vec2f, // offset from the centre, in pixels
  @location(1) conic: vec3f, // inverse 2D covariance
  @location(2) col: vec4f, // premultiplied colour, opacity
  @location(3) t: f32, // depth of the centre along the ray
}
@vertex
fn vsSplat(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SOut {
  var o: SOut;
  o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  let idx = order[ii];
  let q = pos2[idx];
  let vv = vel[idx];
  if (q.x < -5.0 || vv.w < r.part.w) { return o; }
  // the ellipsoid: long along the velocity, thin across the surface (taken as up), round otherwise
  let rad = r.lava3.w * r.sp2.y;
  let speed = length(vv.xyz);
  var a = select(vec3f(0.0, 1.0, 0.0), vv.xyz / speed, speed > 1e-5);
  let nrm = normalize(vec3f(0.0, 0.0, 1.0) - a * a.z);
  let b = cross(nrm, a);
  let sa = rad * (1.0 + r.sp.x * speed);
  let sb = rad;
  let sn = rad * r.sp.y;
  // covariance in the world, then in the camera's frame
  let M = mat3x3f(a * sa, b * sb, nrm * sn);
  let S = M * transpose(M);
  let W = mat3x3f(r.view[0].xyz, r.view[1].xyz, r.view[2].xyz);
  let c = (r.view * vec4f(q.xyz, 1.0)).xyz;
  if (c.z > -0.01) { return o; }
  let f = r.sp2.x;
  let z = -c.z;
  // the projection's Jacobian at the centre (EWA)
  let J = mat3x3f(vec3f(f / z, 0.0, 0.0), vec3f(0.0, f / z, 0.0), vec3f(f * c.x / (z * z), f * c.y / (z * z), 0.0));
  let T = J * W;
  let C = T * S * transpose(T);
  let cov = vec3f(C[0][0] + 0.3, C[0][1], C[1][1] + 0.3);
  let det = cov.x * cov.z - cov.y * cov.y;
  if (det <= 0.0) { return o; }
  let conic = vec3f(cov.z, -cov.y, cov.x) / det;
  let mid = 0.5 * (cov.x + cov.z);
  let lam = mid + sqrt(max(0.1, mid * mid - det));
  let ext = ceil(3.0 * sqrt(lam));
  let corner = vec2f(select(-1.0, 1.0, (vi & 1u) != 0u), select(-1.0, 1.0, (vi & 2u) != 0u));
  let clip = r.vp * vec4f(q.xyz, 1.0);
  let px = corner * ext;
  o.pos = vec4f(clip.xy + px * 2.0 / r.size.xy * clip.w, clip.z, clip.w);
  o.d = px;
  o.conic = conic;
  // colour: heat, the crust laid over it and the cracks in that
  let Th = q.w;
  let crusty = 1.0 - smoothstep(r.part2.z, r.part2.z + 0.3, Th);
  let m = mtl[idx];
  let v = voronoi(m.xy * r.part2.x);
  let dm = v.d / r.part2.x;
  let wc = r.part2.y * r.sp2.z;
  let prof = exp(-(dm * dm) / (wc * wc));
  var Tp = Th * mix(1.0, r.size.w, crusty);
  Tp = mix(Tp, r.part2.w, prof * crusty);
  let tone = 0.75 + 0.5 * fract(f32(idx) * 0.61803);
  let L = normalize(r.keyL.xyz);
  let lit = vec3f(0.012, 0.011, 0.011) * tone * (0.3 + max(dot(nrm, L), 0.0) * r.keyL.w * 4.0);
  let col = bb(Tp) + lit * crusty;
  let alpha = mix(r.sp.w, r.sp.z, max(crusty * (1.0 - prof), 0.0));
  o.col = vec4f(col, alpha);
  o.t = dot(q.xyz - r.eye.xyz, normalize(q.xyz - r.eye.xyz));
  return o;
}
@fragment
fn fsSplat(in: SOut) -> @location(0) vec4f {
  let d = in.d;
  let power = -0.5 * (in.conic.x * d.x * d.x + in.conic.z * d.y * d.y) - in.conic.y * d.x * d.y;
  if (power > 0.0) { discard; }
  let a = min(0.99, in.col.w * exp(power));
  if (a < 1.0 / 255.0) { discard; }
  if (in.t > textureLoad(texRock, vec2i(in.pos.xy), 0).w) { discard; }
  return vec4f(in.col.rgb * a, a);
}

