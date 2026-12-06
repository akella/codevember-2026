fn lab(px: vec2f, res: vec2f, t: f32, a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, g: vec4f, h: vec4f) -> vec4f {
  // Isometric cubes (tumbling blocks) drawn through Escher's Print Gallery map: the pattern lives in q = A log z, so
  // a straight grid of cubes far from the centre curls into rings of cubes round it, and scaling z is sliding q.
  // a: V = (n1, n2) cubes once round, U = (m1, m2) the step a loop's zoom takes, both in the hex lattice's basis
  // b: view width / distance at the ends, in the middle, tumbles per loop, tumble waves once round
  // c: top colour, hold share of each tumble   d: left colour, gap width   e: right colour, twist of the view
  // f: ground colour, supersampling   g: the start angle, path ease, -, -
  gTop = c.xyz;
  gLeft = d.xyz;
  gRight = e.xyz;
  gBg = f.xyz;
  gGap = d.w;
  gHold = c.w;
  let E1 = vec2f(1.0, 0.0);
  let E2 = vec2f(0.5, 0.8660254);
  let V = a.x * E1 + a.y * E2;
  let U = a.z * E1 + a.w * E2;
  // A: 2 pi i A = V, so once round the centre is V; dL = U / A, the loop's zoom (and turn) in log z
  let A = vec2f(V.y, -V.x) / 6.2831853;
  let dL = cdiv(U, A);
  // the tumbles: k = t m + G.cell; G.U = -m so a loop later the slid pattern is the same, G.V = 6 j so it closes round
  let m = b.z;
  let j = b.w;
  gG = solve2(V, U, vec2f(6.0 * j, -m));
  gM = m;

  // the camera, in log z: its centre slides by dL over the loop; its width (over the distance to the centre) swells
  // in the middle so the rings show, back to the start's at the end; the view turns with the centre's angle
  let s = ease(t, g.y);
  let Lc = vec2f(0.0, g.x) + dL * s;
  let bump = sin(3.14159265 * t);
  let rho = b.x * exp(log(b.y / b.x) * smoothstep(0.0, 1.0, bump * bump * 1.15));
  let cz = exp(Lc.x) * vec2f(cos(Lc.y), sin(Lc.y));
  let w = rho * exp(Lc.x);
  let beta = Lc.y - 1.5707963 + e.w;
  let rot = mat2x2f(cos(beta), sin(beta), -sin(beta), cos(beta));

  let n = max(1.0, f.w);
  var col = vec3f(0.0);
  for (var i = 0.0; i < n; i += 1.0) {
    for (var k = 0.0; k < n; k += 1.0) {
      let o = (vec2f(i, k) + 0.5) / n - 0.5;
      let p = (2.0 * (px + o) - res) / res.y;
      let z = cz + w * (rot * p);
      let fp = length(A) * (2.0 * w / res.y) / max(length(z), 1e-9); // a pixel, in pattern units
      let q = cmul(A, vec2f(log(max(length(z), 1e-30)), atan2(z.y, z.x)));
      col += shade(q, fp, t);
    }
  }
  return vec4f(col / (n * n), 1.0);
}

var<private> gTop: vec3f;
var<private> gLeft: vec3f;
var<private> gRight: vec3f;
var<private> gBg: vec3f;
var<private> gGap: f32;
var<private> gHold: f32;
var<private> gG: vec2f;
var<private> gM: f32;

fn cmul(x: vec2f, y: vec2f) -> vec2f {
  return vec2f(x.x * y.x - x.y * y.y, x.x * y.y + x.y * y.x);
}
fn cdiv(x: vec2f, y: vec2f) -> vec2f {
  return vec2f(x.x * y.x + x.y * y.y, x.y * y.x - x.x * y.y) / dot(y, y);
}
// G with dot(V, G) = r.x and dot(U, G) = r.y
fn solve2(V: vec2f, U: vec2f, r: vec2f) -> vec2f {
  let det = V.x * U.y - V.y * U.x;
  return vec2f(r.x * U.y - r.y * V.y, V.x * r.y - U.x * r.x) / det;
}
// held at both ends, smooth between (k: how much of the loop is spent moving)
fn ease(t: f32, k: f32) -> f32 {
  let u = clamp((t - 0.5) / max(k, 1e-3) + 0.5, 0.0, 1.0);
  return u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
}

// one sample of the pattern at q: the hexagon cell it is in, its cube turned by its tumble
fn shade(q: vec2f, fp: f32, t: f32) -> vec3f {
  let mean = mix(gBg, (gTop + gLeft + gRight) / 3.0, 0.82);
  if (fp > 0.6) {
    return mean;
  }
  // nearest lattice point: a vertex of the parallelogram the point is in
  let v = q.y / 0.8660254;
  let u = q.x - 0.5 * v;
  let b0 = floor(vec2f(u, v));
  var best = vec2f(0.0);
  var bd = 1e9;
  for (var i = 0; i < 4; i++) {
    let cc = b0 + vec2f(f32(i & 1), f32(i >> 1));
    let P = vec2f(cc.x + 0.5 * cc.y, cc.y * 0.8660254);
    let dd = dot(q - P, q - P);
    if (dd < bd) {
      bd = dd;
      best = P;
    }
  }
  // its tumble: 60 degrees at a time, k of them so far
  let k = t * gM + dot(best, gG);
  let fk = fract(k);
  let ue = clamp((fk - gHold) / max(1.0 - gHold, 1e-3), 0.0, 1.0);
  let ang = (floor(k) + ue * ue * (3.0 - 2.0 * ue)) * 1.0471976;
  let dq = q - best;
  let ca = cos(ang);
  let sa = sin(ang);
  let d = vec2f(ca * dq.x + sa * dq.y, -sa * dq.x + ca * dq.y);
  // inside the (turned) hexagon, less a gap: pointy-top, apothem 1/2
  let ad = abs(d);
  let hx = max(ad.x, dot(ad, vec2f(0.5, 0.8660254)));
  var col = gBg;
  if (hx < 0.5 - gGap) {
    let th = atan2(d.y, d.x);
    if (th > 0.5235988 && th < 2.6179939) {
      col = gTop;
    } else if (th <= 0.5235988 && th > -1.5707963) {
      col = gRight;
    } else {
      col = gLeft;
    }
  }
  // fading to the mean colour where cells get smaller than pixels (toward the centre)
  return mix(col, mean, smoothstep(0.2, 0.6, fp));
}
