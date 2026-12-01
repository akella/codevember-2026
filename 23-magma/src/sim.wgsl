// Lava on a heightfield, in the order of the papers: a thin viscous layer (depth h) running down a rock channel by its own
// weight with a drag that grows as it cools (Neyret, Kedadry/Cordonnier), a temperature that is carried along and falls the
// quicker the thinner it is, a crust that thickens as the surface ages and stiffens the flow (so the edges freeze into levees,
// as in GPUSPH/VENUSS), and a pair of material coordinates carried with the surface so the plates that cover it are
// stretched by the real flow and open into cracks where it is pulled apart.
//
// One frame = `advance` (carry the fields along, cool, tear) then K substeps of `flux` + `height`, then `pack` for the picture.
// The substeps are forward-backward: the pressure term is explicit, the drag implicit, so a drag as large as a cold crust's
// can't make them unstable (the step is held by the wave speed, not by the diffusion).

struct U {
  a: vec4f, // nx, ny, dx, t
  b: vec4f, // dt, dtFrame, g, nu0
  c: vec4f, // beta, gamma, delta0, floor temperature
  d: vec4f, // tauC, coolCore, tear0, tear1
  e: vec4f, // inflow, ventX, ventY, ventW
  f: vec4f, // strain where a layer starts to fade, seed, tearRate, strain where it is torn up and laid again
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> zh: array<vec2f>; // rock height, lava depth
@group(0) @binding(2) var<storage, read_write> q: array<vec2f>; // flux through the right and the upper face of a cell
@group(0) @binding(3) var<storage, read_write> propIn: array<vec4f>; // temperature, age of the surface, strain A, strain B
@group(0) @binding(4) var<storage, read_write> propOut: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> uvIn: array<vec4f>; // material coordinates of the two layers of plates
@group(0) @binding(6) var<storage, read_write> uvOut: array<vec4f>;
@group(0) @binding(10) var<storage, read_write> lifeIn: array<vec2f>; // how long ago each layer of plates was laid
@group(0) @binding(11) var<storage, read_write> lifeOut: array<vec2f>;
@group(0) @binding(7) var texS: texture_storage_2d<rgba32float, write>; // surface height, depth, temperature, age
@group(0) @binding(8) var texU: texture_storage_2d<rgba32float, write>; // the two material coordinates
@group(0) @binding(9) var texE: texture_storage_2d<rgba16float, write>; // strains, weights of the two layers

fn nx() -> i32 { return i32(u.a.x); }
fn ny() -> i32 { return i32(u.a.y); }
fn ix(x: i32, y: i32) -> u32 { return u32(clamp(y, 0, ny() - 1) * nx() + clamp(x, 0, nx() - 1)); }
fn world(i: i32, j: i32) -> vec2f { return (vec2f(f32(i), f32(j)) + 0.5) * u.a.z; }

// ---- the rock ----
fn channelX(y: f32) -> f32 { return 0.5 + 0.11 * sin(1.9 * y + 0.7) + 0.05 * sin(4.3 * y + 1.9); }
fn channelW(y: f32) -> f32 {
  let pool = 0.05 * exp(-pow((y - 0.95) / 0.2, 2.0));
  return 0.115 + 0.03 * sin(3.1 * y + 2.0) + pool;
}
fn island(p: vec2f, c: vec2f, r: f32) -> f32 {
  let l = length((p - c) / r);
  return 0.075 * (1.0 - smoothstep(0.35, 1.0, l));
}
fn terrain(p: vec2f) -> f32 {
  let y = p.y;
  var z = 0.27 * y + 0.05 * smoothstep(0.80, 0.90, y) + 0.04 * smoothstep(1.30, 1.36, y);
  let xc = channelX(y);
  let w = channelW(y);
  let d = abs(p.x - xc) / w;
  z += 0.085 * smoothstep(0.7, 1.3, d);
  z -= 0.015 * clamp(1.0 - d * d, 0.0, 1.0);
  z += 0.05 * smoothstep(1.3, 4.0, d);
  let outer = smoothstep(1.0, 1.6, d);
  let v = voronoi(p * 7.0);
  z += (v.id - 0.5) * 0.012 * outer;
  z -= 0.006 * (1.0 - smoothstep(0.0, 0.07, v.d)) * outer;
  z += 0.012 * (fbm(p * 9.0) - 0.5) + 0.003 * (vnoise(p * 30.0) - 0.5);
  z += island(p, vec2f(channelX(0.55) + 0.03, 0.55), 0.04);
  z += island(p, vec2f(channelX(1.12) - 0.04, 1.12), 0.05);
  z += island(p, vec2f(channelX(1.48) + 0.01, 1.48), 0.04);
  return z;
}

@compute @workgroup_size(8, 8)
fn terrainInit(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let xw = world(i, j);
  zh[id] = vec2f(terrain(xw), 0.0);
  q[id] = vec2f(0.0);
  propIn[id] = vec4f(0.3, 0.0, 0.0, 0.0);
  propOut[id] = vec4f(0.3, 0.0, 0.0, 0.0);
  uvIn[id] = vec4f(xw, xw);
  uvOut[id] = vec4f(xw, xw);
  lifeIn[id] = vec2f(5.0);
  lifeOut[id] = vec2f(5.0);
}

// ---- the flow ----
// how hard it is to shear: hot lava runs, a cold crust thick compared to the depth hardly moves
fn visc(pr: vec4f, h: f32) -> f32 {
  let delta = u.c.z * sqrt(max(pr.y, 0.0));
  let r = delta / max(h, 0.004);
  let stiff = 1.0 + u.c.y * min(r * r, 600.0);
  return u.b.w * exp(u.c.x * (1.0 - clamp(pr.x, 0.0, 1.2))) * stiff;
}

fn face(ia: u32, ib: u32, qold: f32) -> f32 {
  let a = zh[ia];
  let b = zh[ib];
  let sa = a.x + a.y;
  let sb = b.x + b.y;
  let hf = max(0.0, max(sa, sb) - max(a.x, b.x));
  if (hf < 1e-5) { return 0.0; }
  // the cell the lava comes from sets the viscosity
  let nuf = select(visc(propOut[ib], b.y), visc(propOut[ia], a.y), sa >= sb);
  let grad = (sb - sa) / u.a.z;
  let qn = (qold - u.b.x * u.b.z * hf * grad) / (1.0 + u.b.x * 3.0 * nuf / max(hf * hf, 1e-6));
  let lim = 0.4 * u.a.z / u.b.x;
  return clamp(qn, -lim * b.y, lim * a.y);
}

@compute @workgroup_size(8, 8)
fn flux(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  var qq = q[id];
  qq.x = select(0.0, face(id, ix(i + 1, j), qq.x), i < nx() - 1);
  qq.y = select(0.0, face(id, ix(i, j + 1), qq.y), j < ny() - 1);
  q[id] = qq;
}

fn vent(xw: vec2f) -> f32 {
  let d = xw - vec2f(u.e.y, u.e.z);
  return exp(-dot(d, d) / (2.0 * u.e.w * u.e.w));
}

@compute @workgroup_size(8, 8)
fn height(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let z = zh[id];
  let qr = q[id];
  let ql = select(vec2f(0.0), q[ix(i - 1, j)], i > 0);
  let qd = select(vec2f(0.0), q[ix(i, j - 1)], j > 0);
  var h = z.y - u.b.x / u.a.z * ((qr.x - ql.x) + (qr.y - qd.y));
  h += u.e.x * u.b.x * vent(world(i, j));
  if (j < 3) { h = 0.0; } // the lava goes over the edge and is gone
  zh[id] = vec2f(z.x, max(h, 0.0));
}

// ---- what is carried with it ----
fn sampleProp(p: vec2f) -> vec4f {
  let f = p - 0.5;
  let i0 = vec2i(floor(f));
  let t = f - floor(f);
  let a = propIn[ix(i0.x, i0.y)];
  let b = propIn[ix(i0.x + 1, i0.y)];
  let c = propIn[ix(i0.x, i0.y + 1)];
  let d = propIn[ix(i0.x + 1, i0.y + 1)];
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
fn sampleUv(p: vec2f) -> vec4f {
  let f = p - 0.5;
  let i0 = vec2i(floor(f));
  let t = f - floor(f);
  let a = uvIn[ix(i0.x, i0.y)];
  let b = uvIn[ix(i0.x + 1, i0.y)];
  let c = uvIn[ix(i0.x, i0.y + 1)];
  let d = uvIn[ix(i0.x + 1, i0.y + 1)];
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

// how far the surface has been pulled apart: material length that became a length 1 + e
fn strain(cx: vec2f, cy: vec2f) -> f32 {
  let a = dot(cx, cx);
  let b = dot(cx, cy);
  let c = dot(cy, cy);
  let m = 0.5 * (a + c);
  let l = m - sqrt(max(0.25 * (a - c) * (a - c) + b * b, 0.0));
  return clamp(1.0 / sqrt(max(l, 0.0156)) - 1.0, 0.0, 7.0);
}

// the plates come in two layers. A layer fades as the surface under it is pulled apart, and is laid again, a little
// shifted, where it is torn through, as long as the other layer is there to be seen meanwhile.
fn fade(life: f32, eps: f32) -> f32 { return smoothstep(0.0, 0.6, life) * (1.0 - smoothstep(u.f.x, u.f.w, eps)); }
fn offs(xw: vec2f, t: f32) -> vec2f {
  return (vec2f(vnoise(xw * 1.2 + vec2f(t * 0.04, 3.1)), vnoise(xw * 1.2 + vec2f(7.7, t * 0.04))) - 0.5) * 0.24;
}
fn sampleLife(p: vec2f) -> vec2f {
  let f = p - 0.5;
  let i0 = vec2i(floor(f));
  let t = f - floor(f);
  let a = lifeIn[ix(i0.x, i0.y)];
  let b = lifeIn[ix(i0.x + 1, i0.y)];
  let c = lifeIn[ix(i0.x, i0.y + 1)];
  let d = lifeIn[ix(i0.x + 1, i0.y + 1)];
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

fn wet(i: i32, j: i32) -> bool { return zh[ix(i, j)].y > 0.0015; }

@compute @workgroup_size(8, 8)
fn advance(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let h = zh[id].y;
  let dx = u.a.z;
  let dtf = u.b.y;
  let xw = world(i, j);
  if (h < 0.0015) {
    propOut[id] = vec4f(0.3, 0.0, 0.0, 0.0);
    uvOut[id] = vec4f(xw, xw);
    lifeOut[id] = vec2f(5.0);
    return;
  }
  let qc = q[id];
  let qxm = select(0.0, q[ix(i - 1, j)].x, i > 0);
  let qym = select(0.0, q[ix(i, j - 1)].y, j > 0);
  let hv = max(h, 0.004);
  let vel = clamp(vec2f(0.5 * (qxm + qc.x), 0.5 * (qym + qc.y)) / hv, vec2f(-0.6), vec2f(0.6));
  let back = vec2f(f32(i) + 0.5, f32(j) + 0.5) - vel * dtf / dx;
  let pr = sampleProp(back);
  var uv = sampleUv(back);
  var lf = sampleLife(back) + vec2f(dtf);
  var Tc = pr.x;
  var age = pr.y;

  // strain of each layer, from the coordinates as they were; a dry neighbour is taken as unstretched
  let own = uvIn[id];
  var nb: array<vec4f, 4>;
  var dxs = array<i32, 4>(-1, 1, 0, 0);
  var dys = array<i32, 4>(0, 0, -1, 1);
  let off = offs(xw, u.a.w);
  for (var k = 0; k < 4; k++) {
    let ii = i + dxs[k];
    let jj = j + dys[k];
    let o2 = vec2f(f32(dxs[k]), f32(dys[k])) * dx;
    let nbv = select(vec4f(own.xy + o2, own.zw + o2), uvIn[ix(ii, jj)], wet(ii, jj));
    // a neighbour laid again a moment ago is across a jump, not across a stretch: take it as unstretched
    let okA = length(nbv.xy - own.xy) < 9.0 * dx;
    let okB = length(nbv.zw - own.zw) < 9.0 * dx;
    nb[k] = vec4f(select(own.xy + o2, nbv.xy, okA), select(own.zw + o2, nbv.zw, okB));
  }
  let inv = 1.0 / (2.0 * dx);
  let epsA = strain((nb[1].xy - nb[0].xy) * inv, (nb[3].xy - nb[2].xy) * inv);
  let epsB = strain((nb[1].zw - nb[0].zw) * inv, (nb[3].zw - nb[2].zw) * inv);

  let wa = fade(lf.x, epsA);
  let wb = fade(lf.y, epsB);
  let epsMain = select(epsB, epsA, wa > wb);
  let tear = smoothstep(u.d.z, u.d.w, epsMain);

  // cooling: slow in a thick flow, quick in a thin one, slowed by the crust over it
  let crust = 1.0 - exp(-age / u.d.x);
  let cool = u.d.y * (Tc - u.c.w) / (h / 0.03 + 0.3) / (1.0 + 4.0 * crust);
  Tc = max(u.c.w, Tc - cool * dtf);
  age = (age + dtf) * exp(-tear * u.f.z * dtf);

  // a layer torn through is laid again, if the other one is there to be seen
  var relaid = false;
  if (epsA > u.f.w && (wb > 0.3 || epsA >= epsB)) {
    uv = vec4f(xw + off, uv.zw);
    lf.x = 0.0;
    relaid = true;
  }
  if (!relaid && epsB > u.f.w && (wa > 0.3 || epsB > epsA)) {
    uv = vec4f(uv.xy, xw + off);
    lf.y = 0.0;
  }

  // the vent: new lava, hot and unmarked
  let vg = vent(xw);
  if (vg > 0.02) {
    let m = clamp(vg * 2.0, 0.0, 1.0);
    Tc = mix(Tc, 1.0, m);
    age = mix(age, 0.0, m);
    uv = mix(uv, vec4f(xw, xw), m);
    lf = mix(lf, vec2f(5.0), m);
  }
  propOut[id] = vec4f(Tc, age, epsA, epsB);
  uvOut[id] = uv;
  lifeOut[id] = lf;
}

@compute @workgroup_size(8, 8)
fn pack(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  let j = i32(g.y);
  if (i >= nx() || j >= ny()) { return; }
  let id = ix(i, j);
  let z = zh[id];
  let pr = propOut[id];
  let uv = uvOut[id];
  let xw = world(i, j);
  let lf = lifeOut[id];
  let w = vec2f(fade(lf.x, pr.z), fade(lf.y, pr.w));
  let p = vec2i(i, j);
  textureStore(texS, p, vec4f(z.x + z.y, z.y, pr.x, pr.y));
  textureStore(texU, p, uv);
  textureStore(texE, p, vec4f(pr.z, pr.w, w.x, w.y));
}
