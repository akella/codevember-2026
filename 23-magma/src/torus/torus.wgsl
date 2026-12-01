// The magma torus (torus.html). A ring of molten rock whose skin circulates round the tube: fresh melt wells up along a
// wavy line on the outer equator, spreads up over the top (and down under the bottom), crusts, cools, thickens, slows,
// buckles into folds, and is dragged under again along the inner equator, in the hole. Everything is a closed form in the
// torus coordinates (u round the ring, v round the tube): the age of the skin at a place follows from how far it is from
// the source line, and the skin's material coordinates (where round the ring it surfaced, and when) from that age, so the
// pattern is laid once into a texture over the material coordinates, periodic in both, and the loop is exact by itself.
//   fsBake: plates (periodic voronoi, warped), fine cracks, grain, over (u at birth, time of birth) - once.
//   fsSurf: every frame, the skin now over (u, v): height, melt temperature, crust temperature, plate cover; and its light.
//   vsTorus / fsTorus: a grid mesh of the torus lifted by the height, shaded as black satin basalt lit by the glow.

struct U {
  vp: mat4x4f,
  eye: vec4f, // camera, phase of the loop 0..1
  tor: vec4f, // major radius, minor radius, tilt of the ring (rad), where round the tube the source line is (rad, 0 = outer equator)
  lava: vec4f, // gain, kelvin at 0, kelvin at 1, temperature of the fresh melt
  flow: vec4f, // age at the sink (in loops), slow-down toward the sink, twist (turns over the trip), wave of the source line
  crust: vec4f, // thickness, crack width (cells), onset of the crust (of the trip), cooling (of the trip)
  relief: vec4f, // ridge height, trench depth, folds, folds per loop
  rock: vec4f, // albedo, roughness, glow on the rock, sky
  key: vec4f, // direction to the light, strength
  grid: vec4f, // mesh across u, v; surface texture across u, v
  cells: vec4f, // plates round the ring, plates per loop; fine cracks the same
  misc: vec4f, // light across the hole, spread variation round the ring, fine cracks, bake width
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var texM: texture_2d<f32>;
@group(0) @binding(2) var texA: texture_2d<f32>;
@group(0) @binding(3) var texB: texture_2d<f32>;
@group(0) @binding(4) var texLut: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;
@group(0) @binding(6) var texG1: texture_2d<f32>;
@group(0) @binding(7) var texG2: texture_2d<f32>;

const PI = 3.14159265;
const TAU = 6.28318531;

fn bb(T: f32) -> vec3f {
  let k = mix(u.lava.y, u.lava.z, clamp(T, 0.0, 1.5));
  let x = clamp((k - 600.0) / 1200.0, 0.0, 1.0);
  return textureSampleLevel(texLut, samp, vec2f(x * 0.998 + 0.001, 0.5), 0.0).rgb * u.lava.x;
}
// below the bottom of the scale it fades out to black
fn bbE(T: f32) -> vec3f {
  return bb(T) * smoothstep(-0.3, 0.05, T);
}

// ---------------------------------------------------------------- periodic noise (periods in lattice cells, whole numbers)
fn wrapP(c: vec2f, per: vec2f) -> vec2f {
  return c - per * floor(c / per + 1e-4);
}
fn hP(c: vec2f, per: vec2f) -> f32 {
  return hash21(wrapP(c, per));
}
fn vnP(p: vec2f, per: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hP(i, per), hP(i + vec2f(1.0, 0.0), per), w.x), mix(hP(i + vec2f(0.0, 1.0), per), hP(i + vec2f(1.0, 1.0), per), w.x), w.y);
}
fn fbmP(p0: vec2f, per0: vec2f) -> f32 {
  var p = p0;
  var per = per0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 4; i++) {
    s += a * vnP(p, per);
    p = p * 2.0 + vec2f(17.0, 9.0);
    per *= 2.0;
    a *= 0.5;
  }
  return s / 0.9375;
}
fn featP(c: vec2f, per: vec2f) -> vec2f {
  return 0.5 + (hash22(wrapP(c, per) + 0.37) - 0.5) * 0.94;
}
// distance to the nearest cell border, a number for the cell, and one for that border
fn vorP(x: vec2f, per: vec2f) -> vec3f {
  let n = floor(x);
  let f = fract(x);
  var mg = vec2f(0.0);
  var mr = vec2f(0.0);
  var md = 8.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let r = g + featP(n + g, per) - f;
      let d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  var ed = 8.0;
  var eg = mg;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      let r = g + featP(n + g, per) - f;
      let dm = mr - r;
      if (dot(dm, dm) > 1e-5) {
        let dd = dot(0.5 * (mr + r), normalize(r - mr));
        if (dd < ed) {
          ed = dd;
          eg = g;
        }
      }
    }
  }
  let ia = hP(n + mg, per);
  let ib = hP(n + eg, per);
  return vec3f(ed, ia, fract((ia + ib) * 31.7 + ia * ib * 17.0));
}

@vertex
fn vsFull(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// ---------------------------------------------------------------- the pattern, over (u at birth, time of birth), both 0..1
@fragment
fn fsBake(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ab = fp.xy / vec2f(u.misc.w, u.misc.w * 0.5);
  let N1 = u.cells.xy;
  let N2 = u.cells.zw;
  // warp the plates (with a warp as periodic as they are), and vary their size: some regions coarser than others
  let W = max(vec2f(2.0), round(N1 / 3.0));
  let wq = vec2f(fbmP(ab * W, W), fbmP(ab * W + vec2f(5.0, 3.0), W)) - 0.5;
  let W2 = max(vec2f(2.0), round(N1 * 1.3));
  let wq2 = vec2f(fbmP(ab * W2 + vec2f(1.0, 7.0), W2), fbmP(ab * W2 + vec2f(9.0, 2.0), W2)) - 0.5;
  let v1 = vorP(ab * N1 + 1.3 * wq + 0.25 * wq2, N1);
  // the fine cracks: a denser lattice, warped on its own
  let W3 = max(vec2f(2.0), round(N2 / 2.0));
  let wq3 = vec2f(fbmP(ab * W3 + vec2f(3.0, 1.0), W3), fbmP(ab * W3 + vec2f(6.0, 8.0), W3)) - 0.5;
  let v2 = vorP(ab * N2 + 1.2 * wq3, N2);
  return vec4f(v1.x, v1.y, v1.z, v2.x);
}

// ---------------------------------------------------------------- where a bit of the skin came from
fn gT(x: f32) -> f32 {
  return x + u.flow.y * x * x * x * x * 0.25;
}
struct Here {
  x: f32, // angle from the source line round the tube, 0..PI (PI: the sink)
  trip: f32, // age as a share of the whole trip from source to sink, 0..~1
  comp: f32, // how much slower than at the source it moves: squeezed along the flow by this
  mat: vec2f, // material coordinates: u at birth (turns), time of birth (loops)
  side: f32, // over the top 0, under the bottom 1
}
fn here(uv: vec2f) -> Here {
  let uu = uv.x * TAU;
  let vv = uv.y * TAU;
  let s0 = u.tor.w + u.flow.w * (0.62 * sin(2.0 * uu + 0.7) + 0.38 * sin(5.0 * uu + 2.1));
  var sg = vv - s0;
  sg = sg - TAU * floor((sg + PI) / TAU);
  var h: Here;
  h.side = select(0.0, 1.0, sg < 0.0);
  h.x = abs(sg);
  let k = 1.0 + u.misc.y * sin(3.0 * uu + 1.3);
  h.trip = gT(h.x) / gT(PI) * k;
  let age = u.flow.x * h.trip;
  h.comp = 1.0 + u.flow.y * h.x * h.x * h.x;
  h.mat = vec2f(fract(uv.x - u.flow.z * h.trip + h.side * 0.5), fract(u.eye.w - age + h.side * 0.37));
  return h;
}

struct Surf {
  @location(0) a: vec4f, // height, melt temperature, crust temperature, crust cover
  @location(1) b: vec4f, // light given out, closeness to a crack
}
@fragment
fn fsSurf(@builtin(position) fp: vec4f) -> Surf {
  let uv = fp.xy / u.grid.zw;
  let H = here(uv);
  let m = textureSampleLevel(texM, samp, H.mat, 0.0);
  let id = m.y;
  let eh = m.z; // which border: some are wide open, some nearly healed
  let d2 = m.w;
  let FG = round(u.cells.xy * 5.0);
  let fine = fbmP(H.mat * FG, FG);
  // the borders torn ragged
  let d1 = m.x + 0.16 * (fine - 0.5) + 0.07 * (fbmP(H.mat * FG * 4.0, FG * 4.0) - 0.5);
  let trip = H.trip;
  let x = H.x;
  let nz = fbmP(H.mat * vec2f(9.0, 5.0), vec2f(9.0, 5.0));
  // the crust forms a little way off the source, in patches; it thickens as the root of its age
  let onset = u.crust.z * (0.5 + 1.0 * nz);
  let crustF = smoothstep(onset, onset + 0.07, trip);
  let th = u.crust.x * sqrt(max(trip, 0.0));
  // cracks: wide while the crust is thin and pulled apart, closing as it thickens and is squeezed
  let open = (0.3 + 0.9 * exp(-trip / 0.1)) / mix(1.0, H.comp, 0.55);
  // each border its own: wide open, thin, or healed shut (then only a groove), more of them shut as the crust ages
  // in some regions nearly all of them (big plates), in others few (small ones)
  let region = fbmP(H.mat * vec2f(5.0, 3.0) + vec2f(2.0, 5.0), vec2f(5.0, 3.0));
  let shut = clamp(mix(0.3, 0.82, smoothstep(0.05, 0.7, trip)) + 0.9 * (region - 0.5), 0.02, 0.94);
  let cw = u.crust.y * open * (2.2 * (eh - shut) / (1.0 - shut)) * (0.7 + 0.6 * fine);
  var plate = smoothstep(cw, cw + 0.025 + 0.6 * max(cw, 0.0), d1);
  let groove = exp(-d1 / 0.018) * (1.0 - smoothstep(0.0, 0.5, eh - shut + 0.5));
  // young thin crust is broken finer; the fine cracks heal as it thickens
  let young = u.misc.z * (1.0 - smoothstep(0.06, 0.3, trip)) * step(0.3, fract(id * 7.31));
  let cw2 = u.crust.y * 0.7 * open;
  plate *= mix(1.0, smoothstep(cw2, cw2 + 0.05, d2), young);
  plate *= crustF;
  // before it closes: wisps of skin drawn out on the melt
  let SW = round(u.cells.xy * vec2f(3.0, 0.8));
  let wisp = smoothstep(0.52, 0.75, fbmP(H.mat * SW + vec2f(0.0, 6.0), SW)) * smoothstep(0.004, 0.04, trip) * (1.0 - crustF);
  plate = max(plate, 0.75 * wisp);
  // slabs with rounded shoulders, each at its own height
  let shoulder = sqrt(smoothstep(0.0, 0.16, d1 - max(cw, 0.0)));
  let hp = th * (0.65 + 0.7 * fract(id * 13.7)) * (0.94 + 0.12 * fine) * mix(0.55, 1.0, shoulder);
  // folds where it is squeezed: ridges across the flow, bent into arcs, riding on the plates
  let fz = smoothstep(1.6, 3.6, H.comp) * crustF;
  let fold = sin(TAU * u.relief.w * H.mat.y + 7.0 * nz + 2.5 * fine);
  let foldH = u.relief.z * fz * (0.4 + 0.6 * nz) * (fold * 0.5 + 0.5 * fold * abs(fold));
  // the ridge where it wells up, the trench where it goes under
  let ridge = u.relief.x * exp(-x * x / 0.03);
  let ds = smoothstep(PI - 0.55, PI, x);
  let trench = -u.relief.y * ds * ds;
  let h = ridge + trench + plate * hp * (1.0 - 0.35 * groove) + foldH * mix(0.5, 1.0, plate) + (1.0 - plate) * 0.0025 * (fine - 0.5);
  // temperatures: the melt blazes at the source and is cooler where it shows through old crust, warmer again as it goes under;
  // the crust's own skin cools from the melt down to the dark
  let remelt = smoothstep(PI - 0.42, PI, x);
  // streaks of the open melt drawn out along the flow
  let SK = round(u.cells.xy * vec2f(2.5, 0.6));
  let streak = fbmP(H.mat * SK + vec2f(4.0, 0.0), SK);
  var Tc = 0.2 + (u.lava.w - 0.2) * exp(-trip / 0.18) + 0.18 * exp(-x * x / 0.004) - 0.22 * (streak - 0.5) * (1.0 - crustF) - 0.08 * (fine - 0.5);
  Tc = mix(Tc, 0.85, remelt * remelt);
  var Ts = -0.7 + 1.65 * exp(-trip / u.crust.w) - 0.1 * (fine - 0.5);
  Ts = max(Ts, -0.7 + 1.4 * pow(remelt, 3.0));
  // deep in a crack the melt shows hotter than at its lips
  Tc += 0.12 * (clamp(1.0 - d1 / max(cw, 1e-3), 0.0, 1.0) - 0.5) * crustF;
  let emis = bbE(Tc) * (1.0 - plate) + bbE(Ts) * plate;
  let near = crustF * exp(-max(d1 - cw, 0.0) / 0.05);
  var o: Surf;
  o.a = vec4f(h, Tc, Ts, plate);
  o.b = vec4f(emis, near);
  return o;
}

// ---------------------------------------------------------------- the mesh
// the ring tipped about x
fn tilt(p: vec3f) -> vec3f {
  let c = cos(u.tor.z);
  let s = sin(u.tor.z);
  return vec3f(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}
fn torusAt(uv: vec2f, h: f32) -> vec3f {
  let uu = uv.x * TAU;
  let vv = uv.y * TAU;
  let rr = u.tor.y + h;
  return vec3f((u.tor.x + rr * cos(vv)) * cos(uu), (u.tor.x + rr * cos(vv)) * sin(uu), rr * sin(vv));
}
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) w: vec3f,
}
@vertex
fn vsTorus(@builtin(vertex_index) vi: u32) -> VOut {
  let nu = u32(u.grid.x);
  let quad = vi / 6u;
  let corner = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u), vec2u(0u, 1u))[vi % 6u];
  let ij = vec2u(quad % nu, quad / nu) + corner;
  let uv = vec2f(ij) / u.grid.xy;
  let h = textureSampleLevel(texA, samp, uv, 0.0).x;
  var o: VOut;
  o.uv = uv;
  o.w = tilt(torusAt(uv, h));
  o.pos = u.vp * vec4f(o.w, 1.0);
  return o;
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let a2 = rough * rough * rough * rough;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = rough * rough * 0.5;
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  return a2 / (PI * dd * dd) * nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k) * F * 0.25;
}
@fragment
fn fsTorus(in: VOut) -> @location(0) vec4f {
  let uv = in.uv;
  let A = textureSampleLevel(texA, samp, uv, 0.0);
  let du = vec2f(1.0 / u.grid.z, 0.0);
  let dv = vec2f(0.0, 1.0 / u.grid.w);
  let hu = (textureSampleLevel(texA, samp, uv + du, 0.0).x - textureSampleLevel(texA, samp, uv - du, 0.0).x) / (2.0 * TAU / u.grid.z);
  let hv = (textureSampleLevel(texA, samp, uv + dv, 0.0).x - textureSampleLevel(texA, samp, uv - dv, 0.0).x) / (2.0 * TAU / u.grid.w);
  let uu = uv.x * TAU;
  let vv = uv.y * TAU;
  let h = A.x;
  let N0 = vec3f(cos(vv) * cos(uu), cos(vv) * sin(uu), sin(vv));
  let eu = vec3f(-sin(uu), cos(uu), 0.0);
  let ev = vec3f(-sin(vv) * cos(uu), -sin(vv) * sin(uu), cos(vv));
  let Pu = (u.tor.x + (u.tor.y + h) * cos(vv)) * eu + hu * N0;
  let Pv = (u.tor.y + h) * ev + hv * N0;
  let n = normalize(tilt(cross(Pu, Pv)));
  let N = tilt(N0);
  let v = normalize(u.eye.xyz - in.w);
  let plate = A.w;
  // the melt and the hot young crust give out light
  var col = bbE(A.y) * (1.0 - plate) + bbE(A.z) * plate;
  // the rock: black satin, lit by the glow round it
  let B = textureSampleLevel(texB, samp, uv, 0.0);
  let g1 = textureSampleLevel(texG1, samp, uv, 0.0).rgb;
  let g2 = textureSampleLevel(texG2, samp, uv, 0.0).rgb;
  let alb = u.rock.x;
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  let Fc = min(F, 0.3);
  // the walls of the slabs tilt off the surface toward the cracks they stand over: the crack light falls on them
  let wall = clamp(1.0 - dot(n, N), 0.0, 1.0);
  let glow = g1 * 1.2 + g2 * 0.6;
  var rock = glow * u.rock.z * (alb * (0.5 + 6.0 * wall) + Fc * 0.5);
  rock += bb(A.y) * B.a * u.rock.z * 0.35 * (alb * (1.0 + 8.0 * wall) + Fc * 0.4);
  // light from across the hole: the far inside of the ring, glowing where it goes under, on the near inside
  let inner = max(-cos(vv), 0.0);
  let across = textureSampleLevel(texG2, samp, vec2f(uv.x + 0.5, uv.y), 0.0).rgb;
  let toAxis = normalize(tilt(vec3f(-cos(uu), -sin(uu), 0.0)));
  rock += across * u.misc.x * inner * inner * max(dot(n, toAxis), 0.0) * (alb * 2.0 + Fc * 0.5);
  // a dim sky and a dim key, so the dark side still has a shape
  let L = normalize(u.key.xyz);
  let skyC = vec3f(0.16, 0.18, 0.23) * u.rock.w;
  rock += alb * skyC * (0.5 + 0.5 * n.z) + Fc * skyC * 0.3;
  rock += (alb / PI * max(dot(n, L), 0.0) + ggx(n, v, L, u.rock.y, 0.04)) * u.key.w;
  col += rock * plate;
  // the open melt: a faint sheen of the sky on it
  col += (1.0 - plate) * Fc * skyC * 0.4;
  return vec4f(col, 1.0);
}
