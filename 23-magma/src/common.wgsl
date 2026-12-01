// shared by the sim and the picture: hashes, noise and the voronoi plates

fn hash21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
fn hash22(p: vec2f) -> vec2f {
  let a = hash21(p);
  return vec2f(a, hash21(p + a * 17.3 + 7.1));
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), w.x),
    mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), w.x),
    w.y,
  );
}
fn fbm(p0: vec2f) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2f(17.0, 9.0);
    a *= 0.5;
  }
  return s / 0.9375;
}

// distance to the nearest border of the cells (Inigo Quilez), its direction, a number for the cell
struct Vor {
  d: f32,
  n: vec2f,
  id: f32,
}
fn feature(c: vec2f) -> vec2f {
  // points kept off the cell borders, so the plates come out roughly even
  return 0.5 + (hash22(c) - 0.5) * 0.8;
}
fn voronoi(x: vec2f) -> Vor {
  let n = floor(x);
  let f = fract(x);
  var mg = vec2f(0.0);
  var mr = vec2f(0.0);
  var md = 8.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let r = g + feature(n + g) - f;
      let d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  var ed = 8.0;
  var en = vec2f(0.0, 1.0);
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      let r = g + feature(n + g) - f;
      let dm = mr - r;
      if (dot(dm, dm) > 1e-5) {
        let dd = dot(0.5 * (mr + r), normalize(r - mr));
        if (dd < ed) {
          ed = dd;
          en = normalize(r - mr);
        }
      }
    }
  }
  return Vor(ed, en, hash21(n + mg));
}
