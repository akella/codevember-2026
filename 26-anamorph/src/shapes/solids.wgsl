fn lab(px: vec2f, res: vec2f, t: f32, a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, g: vec4f, h: vec4f) -> vec4f {
  // A lattice of solids, each a circle seen from above, a square from the front and a triangle from the side: the
  // intersection of three prisms. They make quarter turns about x and y in turn (six make a whole turn), each a little
  // after the last; an orthographic camera looks along a lattice axis, so all depth is hidden until it opens once into
  // perspective and closes again.
  // a: cells per side, spacing, perspective at its most (1 / distance), view half-height
  // b: ground colour, wave spread   c: curved face colour, hold   d: square faces colour, shading
  // e: triangle faces colour, supersamples   f: view azimuth, view elevation, reveal turn, reveal share
  gN = a.x;
  gSp = a.y;
  gCols[0] = c.xyz;
  gCols[1] = d.xyz;
  gCols[2] = e.xyz;
  gShade = d.w;
  gHold = c.w;
  gSpread = b.w;
  gT = t;
  gFaces = g.x;
  // the reveal: perspective and a small turn swell once in the middle of the loop, gone at its ends
  let rv = smoothstep(0.5 - 0.5 * f.w, 0.5, t) * (1.0 - smoothstep(0.5, 0.5 + 0.5 * f.w, t));
  let kap = a.z * rv;
  let az = f.x + f.z * rv;
  let el = f.y + f.z * 0.4 * rv;
  let fwd = -vec3f(cos(el) * sin(az), sin(el), cos(el) * cos(az));
  let right = normalize(cross(fwd, vec3f(0.0, 1.0, 0.0)));
  let up = cross(right, fwd);
  let W = a.w;
  let n = max(1.0, e.w);
  var col = vec3f(0.0);
  for (var i = 0.0; i < n; i += 1.0) {
    for (var k = 0.0; k < n; k += 1.0) {
      let o = (vec2f(i, k) + 0.5) / n - 0.5;
      let p = (2.0 * (px + o) - res) / res.y;
      let off = (right * p.x + up * p.y) * W;
      let rd = normalize(fwd + off * kap);
      // a ray is a line: start it just outside the lattice, not at the (far) eye, so hit distances stay small
      let ro = off - rd * 4.0 * gN * gSp;
      col += trace(ro, rd, b.xyz);
    }
  }
  return vec4f(col / (n * n), 1.0);
}

var<private> gN: f32;
var<private> gSp: f32;
var<private> gCols: array<vec3f, 3>;
var<private> gShade: f32;
var<private> gHold: f32;
var<private> gSpread: f32;
var<private> gT: f32;
var<private> gFaces: f32;

fn rotX(s: f32) -> mat3x3f {
  let cs = cos(s);
  let sn = sin(s);
  return mat3x3f(1.0, 0.0, 0.0, 0.0, cs, sn, 0.0, -sn, cs);
}
fn rotY(s: f32) -> mat3x3f {
  let cs = cos(s);
  let sn = sin(s);
  return mat3x3f(cs, 0.0, -sn, 0.0, 1.0, 0.0, sn, 0.0, cs);
}

// the orientation of the solid in cell q at the loop's time: steps 0..5 alternate x, y quarter turns; a cell's steps
// come late by its delay, so the turns run through the lattice as a wave (and (XY)^3 = 1 closes the loop)
fn orient(q: vec3f) -> mat3x3f {
  let m = (gN - 1.0) * 3.0;
  let delay = gSpread * (q.x + q.y * 0.6 + q.z * 0.3) / max(m, 1.0);
  let P = gT * 6.0 - delay;
  let k = floor(P);
  let fr = P - k;
  let u = clamp((fr - gHold) / max(1.0 - gHold, 1e-3), 0.0, 1.0);
  let part = u * u * u * (u * (u * 6.0 - 15.0) + 10.0) * 1.5707963;
  // whole steps done, mod 6 (a full turn is the same)
  let done = i32(k - 6.0 * floor(k / 6.0));
  var R = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);
  for (var s = 0; s < 6; s++) {
    if (s >= done) {
      break;
    }
    if ((s & 1) == 0) {
      R = rotX(1.5707963) * R;
    } else {
      R = rotY(1.5707963) * R;
    }
  }
  if ((done & 1) == 0) {
    R = rotX(part) * R;
  } else {
    R = rotY(part) * R;
  }
  return R;
}

struct Hit {
  t: f32,
  n: vec3f,
  fam: i32,
}

// the solid in its own frame: x^2 + z^2 <= 1 (circle from above), |x|, |y| <= 1 (square from the front),
// y <= 1 - 2|z| (triangle from the side). Each a convex set, so the ray's entry is the latest entry of the three
fn solid(ro: vec3f, rd: vec3f) -> Hit {
  var h = Hit(-1.0, vec3f(0.0), -1);
  var t0 = -1e9;
  var t1 = 1e9;
  var nn = vec3f(0.0);
  var fam = -1;
  // half-spaces n.p <= w
  let N = array<vec3f, 6>(vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 1.0, 2.0), vec3f(0.0, 1.0, -2.0));
  let F = array<i32, 6>(1, 1, 1, 1, 2, 2);
  for (var i = 0; i < 6; i++) {
    let dn = dot(N[i], rd);
    let num = 1.0 - dot(N[i], ro);
    if (abs(dn) < 1e-7) {
      if (num < 0.0) {
        return h;
      }
      continue;
    }
    let tt = num / dn;
    if (dn < 0.0) {
      if (tt > t0) {
        t0 = tt;
        nn = N[i];
        fam = F[i];
      }
    } else {
      t1 = min(t1, tt);
    }
  }
  let A = rd.x * rd.x + rd.z * rd.z;
  let B = ro.x * rd.x + ro.z * rd.z;
  let C = ro.x * ro.x + ro.z * ro.z - 1.0;
  if (A < 1e-9) {
    if (C > 0.0) {
      return h;
    }
  } else {
    let disc = B * B - A * C;
    if (disc < 0.0) {
      return h;
    }
    let sq = sqrt(disc);
    let c0 = (-B - sq) / A;
    let c1 = (-B + sq) / A;
    if (c0 > t0) {
      t0 = c0;
      let p = ro + rd * c0;
      nn = vec3f(p.x, 0.0, p.z);
      fam = 0;
    }
    t1 = min(t1, c1);
  }
  if (t0 < t1 && t0 > 0.0) {
    h.t = t0;
    h.n = normalize(nn);
    h.fam = fam;
  }
  return h;
}

// march the lattice's cells in order (each holds one solid that never leaves it), so the first hit is the nearest
fn trace(ro: vec3f, rd: vec3f, bg: vec3f) -> vec3f {
  let half = gN * gSp * 0.5;
  let rs = select(rd, select(vec3f(-1e-8), vec3f(1e-8), rd >= vec3f(0.0)), abs(rd) < vec3f(1e-8));
  let inv = 1.0 / rs;
  let ta = (vec3f(-half) - ro) * inv;
  let tb = (vec3f(half) - ro) * inv;
  let tn = max(max(min(ta.x, tb.x), min(ta.y, tb.y)), min(ta.z, tb.z));
  let tf = min(min(max(ta.x, tb.x), max(ta.y, tb.y)), max(ta.z, tb.z));
  if (tn > tf || tf < 0.0) {
    return bg;
  }
  let t0 = max(tn, 0.0) + 1e-4;
  let p0 = ro + rd * t0;
  var cell = clamp(floor((p0 + half) / gSp), vec3f(0.0), vec3f(gN - 1.0));
  let st = sign(rd);
  let tDelta = abs(gSp * inv);
  let nextB = (cell + max(st, vec3f(0.0))) * gSp - half;
  var tMax = select(vec3f(1e9), (nextB - ro) * inv, abs(rd) > vec3f(1e-9));
  let L = normalize(vec3f(-0.5, 0.8, 0.6));
  for (var i = 0; i < 64; i++) {
    let ctr = (cell + 0.5) * gSp - half;
    let R = orient(cell);
    let Rt = transpose(R);
    let hh = solid(Rt * (ro - ctr), Rt * rd);
    if (hh.fam >= 0) {
      let nw = R * hh.n;
      let lit = mix(1.0, 0.45 + 0.75 * max(dot(nw, L), 0.0), gShade);
      // one colour per solid (by its cell), or by which prism's face it is
      let byCell = i32(cell.x + cell.y + cell.z) % 3;
      return gCols[select(byCell, hh.fam, gFaces > 0.5)] * lit;
    }
    // step to the next cell
    if (tMax.x < tMax.y && tMax.x < tMax.z) {
      cell.x += st.x;
      tMax.x += tDelta.x;
    } else if (tMax.y < tMax.z) {
      cell.y += st.y;
      tMax.y += tDelta.y;
    } else {
      cell.z += st.z;
      tMax.z += tDelta.z;
    }
    if (any(cell < vec3f(0.0)) || any(cell > vec3f(gN - 1.0))) {
      break;
    }
  }
  return bg;
}
