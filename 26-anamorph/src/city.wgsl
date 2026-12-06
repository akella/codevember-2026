fn lab(px: vec2f, res: vec2f, t: f32, a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, g: vec4f, h: vec4f) -> vec4f {
  // a: target xyz, distance   b: azimuth, elevation, tan(fov/2), mode
  // c: amount, wave width, bend, lift   d: sun azimuth, sun elevation, sun power, sky power
  // e: window lights, fog, reflections on, waves per loop   f: shift axis, box edges, box view elevation, box tan(fov/2)
  // g: boxes on, rows of boxes, orthographic, quarter turns per loop   h: rise mid-turn, hold, side shading, box view azimuth
  uA = a; uB = b; uC = c; uD = d; uE = e; uF = f; uG = g; uH = h;
  let p = (2.0 * px - res) / res.y;
  gAsp = res.x / res.y;
  gPix0 = 2.0 / res.y;
  gSun = normalize(vec3f(cos(d.y) * sin(d.x), sin(d.y), cos(d.y) * cos(d.x)));
  var col: vec3f;
  if (g.x > 0.5) {
    col = boxScene(p, t);
  } else {
    gPix = gPix0 * b.z;
    col = cityAt(p, t);
  }
  return vec4f(col, 1.0);
}

// the city as seen through the camera field at screen point p (y in -1..1)
fn cityAt(p: vec2f, t: f32) -> vec3f {
  let asp = gAsp;
  let mode = i32(uB.w + 0.5);
  let W = max(uC.y, 1e-3);
  let ph = fract(t * max(uE.w, 1.0));
  var az = uB.x;
  var el = uB.y;
  var shift = vec3f(0.0);
  var kappa = 0.0;
  if (mode == 1 || mode == 2) {
    // a vertical wave crossing the screen left to right; columns it has passed are turned (1) or carried (2)
    let cw = mix(-asp - W, asp + W, ph);
    let r = 1.0 - smoothstep(cw - W, cw + W, p.x);
    if (mode == 1) {
      az += uC.x * 6.2831853 * r;
      el += uC.w * sin(3.14159265 * r);
    } else {
      let ax = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), uF.x > 0.5);
      shift = ax * f32(CPER) * round(uC.x * 4.0) * r;
      el += uC.w * sin(3.14159265 * r);
    }
  } else if (mode == 3) {
    // a horizontal wave rising up the screen; rows it has passed have gone over the top
    let cw = mix(-1.0 - W, 1.0 + W, ph);
    let r = 1.0 - smoothstep(cw - W, cw + W, p.y);
    el += uC.x * (3.14159265 - 2.0 * el) * r;
  } else if (mode == 4) {
    kappa = uC.z * (0.5 - 0.5 * cos(6.2831853 * ph));
  }
  let o = vec3f(cos(el) * sin(az), sin(el), cos(el) * cos(az));
  let ro = uA.xyz + o * uA.w + shift;
  let fw = -o;
  let rt = vec3f(cos(az), 0.0, -sin(az));
  let up = cross(rt, fw);
  let rd = normalize(fw + uB.z * (p.x * rt + p.y * up));
  return cRender(ro, rd, rt, kappa);
}

// ---- the city as a picture projected onto boxes ----
// The boxes fill a grid of cubes framed like the picture (rows tall, as wide and as deep as the picture is wide).
// Every line through the grid along x, y or z meets at least one box, because three random depth fields are always filled:
// one box per row-and-column seen from the front, per row-and-depth from the side, per column-and-depth from above.
// Each face shows the picture from the projector it faces (front, right, back, left, top), so a camera standing where a
// projector stands sees the whole picture again.

fn bhash(a: i32, b: i32, k: u32) -> f32 {
  return f32(cpcg((u32(a + 4096) * 73856093u) ^ cpcg((u32(b + 4096) * 19349663u) ^ cpcg(k)))) / 4294967296.0;
}

fn bfull(c: vec3i, n: vec3i) -> bool {
  if (any(c < vec3i(0)) || any(c >= n)) {
    return false;
  }
  // depths kept to the middle of the grid so the sculpture stays compact
  let spread = 0.7;
  let fz = i32(floor((0.5 + (bhash(c.x, c.y, 1u) - 0.5) * spread) * f32(n.z)));
  let gx = i32(floor((0.5 + (bhash(c.y, c.z, 2u) - 0.5) * spread) * f32(n.x)));
  let hy = i32(floor((0.5 + (bhash(c.x, c.z, 3u) - 0.5) * spread) * f32(n.y)));
  return c.z == fz || c.x == gx || c.y == hy;
}

fn boxScene(p: vec2f, t: f32) -> vec3f {
  let M = max(round(uG.y), 2.0);
  let cs = 2.0 / M; // the picture is 2 tall
  let nw = ceil(gAsp * M - 1e-3);
  let n = vec3i(i32(nw), i32(M), i32(nw));
  let half = vec3f(n) * cs * 0.5;

  // turning a quarter at a time, holding still where the picture lines up
  let q4 = max(round(uG.w), 1.0);
  let u = t * q4;
  let hold = clamp(uH.y, 0.0, 0.95);
  let fr = smoothstep(0.5 * hold, 1.0 - 0.5 * hold, fract(u));
  let ease = fr * fr * (3.0 - 2.0 * fr);
  let th = (floor(u) + ease) * 1.5707963 + uH.w;
  let el = uF.z + uH.x * sin(3.14159265 * ease);

  let tanS = max(uF.w, 1e-3);
  let D = 1.0 / tanS; // the picture plane through the origin is 2 tall in view
  let ortho = uG.z;
  let o = vec3f(cos(el) * sin(th), sin(el), cos(el) * cos(th));
  let rt = vec3f(cos(th), 0.0, -sin(th));
  let up = cross(rt, -o);
  let q = p.x * rt + p.y * up;
  let eye = o * D;
  let ro = mix(eye, q + o * D, ortho);
  let rd = normalize(q - ro);

  // into the grid's box, then cube by cube
  let inv = 1.0 / select(rd, vec3f(1e-7), abs(rd) < vec3f(1e-7));
  let a1 = (-half - ro) * inv;
  let a2 = (half - ro) * inv;
  let mn = min(a1, a2);
  let mx = max(a1, a2);
  let tin = max(max(mn.x, mn.y), mn.z);
  let tex = min(min(mx.x, mx.y), mx.z);
  var bg = mix(vec3f(0.012, 0.012, 0.014), vec3f(0.05, 0.05, 0.055), 0.5 + 0.5 * p.y);
  if (tin > tex || tex < 0.0) {
    return bg;
  }
  var nrm = vec3f(0.0);
  if (mn.x >= mn.y && mn.x >= mn.z) {
    nrm = vec3f(-sign(rd.x), 0.0, 0.0);
  } else if (mn.y >= mn.z) {
    nrm = vec3f(0.0, -sign(rd.y), 0.0);
  } else {
    nrm = vec3f(0.0, 0.0, -sign(rd.z));
  }
  let t0 = max(tin, 0.0);
  let pe = (ro + rd * (t0 + 1e-4) + half) / cs;
  var cell = clamp(vec3i(floor(pe)), vec3i(0), n - 1);
  let st = vec3i(sign(rd));
  var tn = ((vec3f(cell) + max(sign(rd), vec3f(0.0))) * cs - half - ro) * inv;
  let td = abs(inv) * cs;
  var tc = t0;
  var found = false;
  for (var i = 0; i < 128; i++) {
    if (bfull(cell, n)) {
      found = true;
      break;
    }
    if (tn.x < tn.y && tn.x < tn.z) {
      tc = tn.x;
      tn.x += td.x;
      cell.x += st.x;
      nrm = vec3f(-f32(st.x), 0.0, 0.0);
    } else if (tn.y < tn.z) {
      tc = tn.y;
      tn.y += td.y;
      cell.y += st.y;
      nrm = vec3f(0.0, -f32(st.y), 0.0);
    } else {
      tc = tn.z;
      tn.z += td.z;
      cell.z += st.z;
      nrm = vec3f(0.0, 0.0, -f32(st.z));
    }
    if (any(cell < vec3i(0)) || any(cell >= n)) {
      break;
    }
  }
  if (!found) {
    return bg;
  }
  let X = ro + rd * tc;

  // the projector this face faces, and where X falls in its picture
  var uv: vec2f;
  var dep: f32;
  if (nrm.y > 0.5) {
    uv = vec2f(X.x, -X.z);
    dep = X.y;
  } else if (nrm.y < -0.5) {
    uv = vec2f(X.x, X.z);
    dep = -X.y;
  } else {
    let rk = vec3f(nrm.z, 0.0, -nrm.x);
    uv = vec2f(dot(X, rk), X.y);
    dep = dot(X, nrm);
  }
  uv *= mix(D / max(D - dep, 1e-3), 1.0, ortho);
  let facing = max(dot(nrm, -rd), 0.0);
  gPix = gPix0 * uB.z / max(facing, 0.25);
  var col = cityAt(uv, t);
  // between the quarter views the boxes show: faces turned away darken, and real edges (outer, or into a corner) draw dark,
  // both faded out where the picture lines up so those views stay exact
  let away = sin(3.14159265 * ease);
  col *= mix(1.0, 0.35 + 0.65 * facing, uH.z * away);
  let fc = (X + half) / cs - vec3f(cell);
  let ni = vec3i(nrm);
  let ta = select(vec3i(1, 0, 0), vec3i(0, 1, 0), ni.x != 0);
  let tb = select(vec3i(0, 0, 1), vec3i(0, 1, 0), ni.z != 0);
  let fa = dot(fc, vec3f(ta));
  let fb = dot(fc, vec3f(tb));
  let sa = select(-1, 1, fa > 0.5);
  let sb = select(-1, 1, fb > 0.5);
  let da = 0.5 - abs(fa - 0.5);
  let db = 0.5 - abs(fb - 0.5);
  // an edge is real unless the cube beside it is full and the one in front of that is empty
  let ra = !bfull(cell + ta * sa, n) || bfull(cell + ta * sa + ni, n);
  let rb = !bfull(cell + tb * sb, n) || bfull(cell + tb * sb + ni, n);
  var e = 0.0;
  let lw = 1.6 * gPix0 / cs; // about a pixel and a half
  if (ra) {
    e = max(e, 1.0 - smoothstep(0.0, lw, da));
  }
  if (rb) {
    e = max(e, 1.0 - smoothstep(0.0, lw, db));
  }
  col *= 1.0 - 0.75 * e * away * uF.y;
  return col;
}

const CPER: i32 = 24; // the city repeats every CPER blocks both ways
const HALF_ST: f32 = 0.1; // half a street, in blocks
const HMAX: f32 = 4.0;
const TFAR: f32 = 90.0;

var<private> uA: vec4f;
var<private> uB: vec4f;
var<private> uC: vec4f;
var<private> uD: vec4f;
var<private> uE: vec4f;
var<private> uF: vec4f;
var<private> uG: vec4f;
var<private> uH: vec4f;
var<private> gAsp: f32;
var<private> gPix0: f32;
var<private> gPix: f32;
var<private> gSun: vec3f;

struct CHit {
  t: f32,
  n: vec3f,
  cell: vec2i,
  k: i32, // box index in the block, -1 for the cGround
  kind: i32, // 0 cSky, 1 cGround, 2 building
};

fn cpcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

fn crnd(c: vec2i, k: u32) -> f32 {
  let m = vec2u(((c % CPER) + CPER) % CPER);
  return f32(cpcg((m.x * 1597334677u) ^ cpcg((m.y * 3812015801u) ^ cpcg(k + 17u)))) / 4294967296.0;
}

fn chash3(p: vec3f) -> f32 {
  let q = vec3u(vec3i(floor(p)) + vec3i(100000));
  return f32(cpcg(q.x ^ cpcg(q.y ^ cpcg(q.z)))) / 4294967296.0;
}

// blocks from the nearest downtown centre, which repeats with the city
fn cdown(c: vec2i) -> f32 {
  let w = vec2f(((c + CPER / 2) % CPER + CPER) % CPER - CPER / 2);
  return length(w);
}

// 0 park, 1 one building, 2 four lots; the centre block is the landmark
fn ckind(c: vec2i) -> i32 {
  let r = crnd(c, 0u);
  let dd = cdown(c);
  if (dd < 0.5) {
    return 1;
  }
  if (r < 0.07 && dd > 1.5) {
    return 0;
  }
  if (r < 0.3) {
    return 1;
  }
  return 2;
}

fn clotH(c: vec2i, q: u32) -> f32 {
  let dd = cdown(c);
  if (dd < 0.5) {
    return 3.6;
  }
  let down = exp(-dd * dd / 14.0);
  var hh = 0.07 + 0.09 * crnd(c, 2u + q);
  hh += down * (0.2 + 2.4 * pow(crnd(c, 20u + q), 2.6));
  hh += 0.25 * exp(-dd * dd / 60.0) * pow(crnd(c, 70u + q), 3.0);
  return min(hh, HMAX - 0.2);
}

// everything about a block that its boxes need, hashed once per cell
struct CCell {
  kind: i32,
  H: vec4f, // lot heights
  H0: vec4f, // height of the lower tier
  ins: vec4f, // lot inset from the street
  i2: vec4f, // upper tier inset
  top: f32, // tallest
};

fn ccell(c: vec2i) -> CCell {
  var cc: CCell;
  cc.kind = ckind(c);
  cc.top = 0.0;
  for (var q = 0u; q < 4u; q++) {
    let H = clotH(c, q);
    cc.H[q] = H;
    var ins = 0.0;
    if (H > 0.6) {
      ins = select(0.012 + 0.03 * crnd(c, 40u + q), 0.04 + 0.12 * crnd(c, 40u + q), cc.kind == 1);
    }
    cc.ins[q] = ins;
    cc.H0[q] = select(H, H * (0.35 + 0.4 * crnd(c, 10u + q)), H > 0.45);
    cc.i2[q] = 0.025 + 0.06 * crnd(c, 50u + q);
  }
  if (cc.kind == 0) {
    cc.top = -1.0;
  } else if (cc.kind == 1) {
    cc.top = cc.H.x;
  } else {
    cc.top = max(max(cc.H.x, cc.H.y), max(cc.H.z, cc.H.w));
  }
  return cc;
}

struct CBox {
  lo: vec3f,
  hi: vec3f,
};

// box k of block c in world space (empty when lo.y >= hi.y): k = 2 * lot + tier
fn cbox(cc: CCell, c: vec2i, k: i32) -> CBox {
  var bx: CBox;
  bx.lo = vec3f(0.0, 1.0, 0.0);
  bx.hi = vec3f(0.0, 0.0, 0.0);
  let lot = u32(k / 2);
  let tier = k % 2;
  if (cc.kind == 0 || (cc.kind == 1 && lot > 0u)) {
    return bx;
  }
  var lo = vec2f(HALF_ST);
  var hi = vec2f(1.0 - HALF_ST);
  if (cc.kind == 2) {
    let qx = f32(lot % 2u);
    let qz = f32(lot / 2u);
    let s = (1.0 - 2.0 * HALF_ST) * 0.5;
    lo = vec2f(HALF_ST) + vec2f(qx, qz) * s;
    hi = lo + vec2f(s);
  }
  let H = cc.H[lot];
  lo += cc.ins[lot];
  hi -= cc.ins[lot];
  let H0 = cc.H0[lot];
  if (tier == 0) {
    bx.lo = vec3f(lo.x, 0.0, lo.y);
    bx.hi = vec3f(hi.x, H0, hi.y);
  } else if (H0 < H) {
    let i2 = min(cc.i2[lot], 0.3 * (hi.x - lo.x));
    bx.lo = vec3f(lo.x + i2, H0, lo.y + i2);
    bx.hi = vec3f(hi.x - i2, H, hi.y - i2);
  }
  let o = vec3f(f32(c.x), 0.0, f32(c.y));
  bx.lo += o;
  bx.hi += o;
  return bx;
}

// the blocks are traversed cell by cell, each cell's boxes tested exactly; returns the nearest hit in [0, tmax]
fn cTrace(ro: vec3f, rd: vec3f, tmax: f32, anyHit: bool) -> CHit {
  var hit: CHit;
  hit.t = tmax;
  hit.kind = 0;
  hit.k = -1;
  var t0 = 0.0;
  var t1 = tmax;
  if (abs(rd.y) > 1e-7) {
    let ta = -ro.y / rd.y;
    let tb = (HMAX - ro.y) / rd.y;
    t0 = max(t0, min(ta, tb));
    t1 = min(t1, max(ta, tb));
  } else if (ro.y < 0.0 || ro.y > HMAX) {
    return hit;
  }
  if (t0 <= t1) {
    let dxz = select(rd.xz, vec2f(1e-7), abs(rd.xz) < vec2f(1e-7));
    let inv = 1.0 / dxz;
    let inv3 = vec3f(inv.x, 1.0 / select(rd.y, 1e-7, abs(rd.y) < 1e-7), inv.y);
    let st = vec2i(sign(dxz));
    let p0 = ro.xz + dxz * t0;
    var cell = vec2i(floor(p0));
    var tn = (vec2f(cell) + max(sign(dxz), vec2f(0.0)) - ro.xz) * inv;
    let td = abs(inv);
    var tc = t0;
    for (var i = 0; i < 260; i++) {
      let tout = min(min(tn.x, tn.y), t1);
      var best = tout + 1e-5;
      var bk = -1;
      var bn = vec3f(0.0);
      let cc = ccell(cell);
      // skip the block when the ray passes above its tallest roof
      let ylo = ro.y + rd.y * select(tc, tout, rd.y < 0.0);
      let nk = select(8, 0, ylo > cc.top);
      for (var k = 0; k < nk; k++) {
        let bx = cbox(cc, cell, k);
        if (bx.lo.y >= bx.hi.y) {
          continue;
        }
        let a1 = (bx.lo - ro) * inv3;
        let a2 = (bx.hi - ro) * inv3;
        let mn = min(a1, a2);
        let mx = max(a1, a2);
        let tin = max(max(mn.x, mn.y), mn.z);
        let tex = min(min(mx.x, mx.y), mx.z);
        if (tin <= tex && tex > 0.0 && tin < best && tin >= -1e-4) {
          best = tin;
          bk = k;
          if (mn.x >= mn.y && mn.x >= mn.z) {
            bn = vec3f(-sign(rd.x), 0.0, 0.0);
          } else if (mn.y >= mn.z) {
            bn = vec3f(0.0, -sign(rd.y), 0.0);
          } else {
            bn = vec3f(0.0, 0.0, -sign(rd.z));
          }
          if (anyHit) {
            break;
          }
        }
      }
      if (bk >= 0) {
        hit.t = best;
        hit.n = bn;
        hit.cell = cell;
        hit.k = bk;
        hit.kind = 2;
        return hit;
      }
      if (tout >= t1) {
        break;
      }
      if (tn.x < tn.y) {
        tc = tn.x;
        tn.x += td.x;
        cell.x += st.x;
      } else {
        tc = tn.y;
        tn.y += td.y;
        cell.y += st.y;
      }
    }
  }
  if (rd.y < 0.0) {
    let tg = -ro.y / rd.y;
    if (tg <= tmax && tg >= 0.0) {
      hit.t = tg;
      hit.n = vec3f(0.0, 1.0, 0.0);
      hit.cell = vec2i(floor((ro + rd * tg).xz));
      hit.kind = 1;
    }
  }
  return hit;
}

fn crot(v: vec3f, ax: vec3f, ang: f32) -> vec3f {
  let cs = cos(ang);
  let sn = sin(ang);
  return v * cs + cross(ax, v) * sn + ax * dot(ax, v) * (1.0 - cs);
}

// the primary ray, bent by kappa radians per block about the camera's right axis (traced as straight pieces)
struct CPHit {
  hit: CHit,
  ro: vec3f,
  rd: vec3f,
  len: f32,
};

fn cTraceBent(ro0: vec3f, rd0: vec3f, ax: vec3f, kappa: f32) -> CPHit {
  var ph: CPHit;
  if (abs(kappa) < 1e-5) {
    ph.hit = cTrace(ro0, rd0, TFAR, false);
    ph.ro = ro0;
    ph.rd = rd0;
    ph.len = 0.0;
    return ph;
  }
  var ro = ro0;
  var rd = rd0;
  let ds = 0.5;
  var len = 0.0;
  for (var i = 0; i < 160; i++) {
    let hh = cTrace(ro, rd, ds, false);
    if (hh.kind != 0) {
      ph.hit = hh;
      ph.ro = ro;
      ph.rd = rd;
      ph.len = len;
      return ph;
    }
    ro += rd * ds;
    len += ds;
    rd = normalize(crot(rd, ax, kappa * ds));
    if (len > TFAR) {
      break;
    }
  }
  ph.hit.kind = 0;
  ph.ro = ro;
  ph.rd = rd;
  ph.len = len;
  return ph;
}

fn cSky(rd: vec3f) -> vec3f {
  let y = max(rd.y, 0.0);
  let zen = vec3f(0.16, 0.3, 0.62);
  let hor = vec3f(0.95, 0.72, 0.52);
  var s = mix(hor, zen, pow(y, 0.45));
  let mu = max(dot(rd, gSun), 0.0);
  s += vec3f(1.0, 0.6, 0.3) * (0.5 * pow(mu, 8.0) + 0.6 * pow(mu, 64.0));
  s += vec3f(1.0, 0.9, 0.7) * 60.0 * smoothstep(0.9993, 0.9996, mu);
  if (rd.y < 0.0) {
    s = mix(hor, vec3f(0.35, 0.3, 0.28), min(-rd.y * 4.0, 1.0));
  }
  return s * uD.w;
}

// a filtered square wave: 1 for fract(x) < duty, box-filtered over w (both in periods)
fn cpulse(x: f32, duty: f32, w: f32) -> f32 {
  let ww = max(w, 1e-4);
  let a = x - 0.5 * ww;
  let b = x + 0.5 * ww;
  let ia = floor(a) * duty + min(fract(a), duty);
  let ib = floor(b) * duty + min(fract(b), duty);
  return (ib - ia) / ww;
}

struct CSurf {
  alb: vec3f,
  emit: vec3f,
  f0: f32, // reflectance at normal incidence; 0 for none
  n: vec3f,
  ao: f32,
};

fn cGround(p: vec3f, fw: f32) -> CSurf {
  var s: CSurf;
  s.n = vec3f(0.0, 1.0, 0.0);
  s.f0 = 0.0;
  s.emit = vec3f(0.0);
  let q = abs(p.xz - round(p.xz)); // from the street centre lines
  let cell = vec2i(floor(p.xz));
  let inner = q.x > HALF_ST && q.y > HALF_ST;
  let road = q.x < 0.082 || q.y < 0.082;
  let gr = chash3(vec3f(p.xz * 300.0, 1.0).xzy);
  if (inner) {
    if (ckind(cell) == 0) {
      s.alb = vec3f(0.12, 0.2, 0.06) * (0.8 + 0.4 * gr);
    } else {
      s.alb = vec3f(0.32, 0.3, 0.28);
    }
    s.ao = 0.55;
    return s;
  }
  let d = length(max(vec2f(HALF_ST) - q, vec2f(0.0)));
  s.ao = 0.45 + 0.55 * smoothstep(0.0, 0.1, d);
  if (!road) {
    s.alb = vec3f(0.34, 0.32, 0.3) * (0.9 + 0.2 * gr);
    return s;
  }
  s.alb = vec3f(0.06, 0.06, 0.065) * (0.85 + 0.3 * gr);
  // paint: centre double line, lane dashes, crossings
  let wq = fw * 1.0;
  var paint = 0.0;
  if (q.x < 0.082 && q.y > HALF_ST) {
    paint = max(paint, 1.0 - smoothstep(0.003 - wq, 0.003 + wq, q.x));
    paint = max(paint, (1.0 - smoothstep(0.0015 - wq, 0.0015 + wq, abs(q.x - 0.041))) * cpulse(p.z * 25.0, 0.45, wq * 25.0));
  }
  if (q.y < 0.082 && q.x > HALF_ST) {
    paint = max(paint, 1.0 - smoothstep(0.003 - wq, 0.003 + wq, abs(q.y)));
    paint = max(paint, (1.0 - smoothstep(0.0015 - wq, 0.0015 + wq, abs(q.y - 0.041))) * cpulse(p.x * 25.0, 0.45, wq * 25.0));
  }
  if (q.x < 0.082 && q.y > 0.084 && q.y < 0.1) {
    paint = max(paint, cpulse(p.x * 70.0, 0.5, wq * 70.0));
  }
  if (q.y < 0.082 && q.x > 0.084 && q.x < 0.1) {
    paint = max(paint, cpulse(p.z * 70.0, 0.5, wq * 70.0));
  }
  s.alb = mix(s.alb, vec3f(0.6, 0.58, 0.52), clamp(paint, 0.0, 1.0) * 0.85);
  return s;
}

fn cFacade(hit: CHit, p: vec3f, rd: vec3f, fw0: f32) -> CSurf {
  var s: CSurf;
  s.n = hit.n;
  s.emit = vec3f(0.0);
  s.f0 = 0.0;
  let c = hit.cell;
  let lot = u32(hit.k / 2);
  let H = clotH(c, lot);
  let sr = crnd(c, 6u + lot);
  var style = 0; // masonry
  if (H > 0.7) {
    style = select(1, 2, sr > 0.72); // glass or concrete bands
  } else if (H > 0.3) {
    style = select(0, 2, sr > 0.5);
  }
  if (cdown(c) < 0.5) {
    style = 1;
  }
  let pal = array<vec3f, 6>(vec3f(0.62, 0.5, 0.36), vec3f(0.5, 0.26, 0.17), vec3f(0.7, 0.64, 0.52), vec3f(0.45, 0.43, 0.4), vec3f(0.66, 0.42, 0.3), vec3f(0.78, 0.74, 0.66));
  let wall = pal[u32(crnd(c, 30u + lot) * 5.99)];
  if (hit.n.y > 0.5) {
    // roof
    s.alb = vec3f(0.22, 0.21, 0.2) * (0.8 + 0.4 * crnd(c, 60u + u32(hit.k)));
    s.ao = 0.9;
    return s;
  }
  let u = select(p.x, p.z, abs(hit.n.x) > 0.5);
  let y = p.y;
  let fw = fw0 / max(abs(dot(rd, hit.n)), 0.2);
  s.ao = mix(0.55, 1.0, smoothstep(0.0, 0.5, y));
  let lit = uE.x;
  let fh = select(0.036, 0.04, style == 1);
  let bw = select(0.03, 0.028, style == 1);
  let wid = vec3f(floor(u / bw), floor(y / fh), f32(hit.k) + 8.0 * f32(c.x) + 1000.0 * f32(c.y) + select(0.0, 0.5, abs(hit.n.x) > 0.5));
  let on = step(chash3(wid), 0.28) * lit;
  let warm = mix(vec3f(1.0, 0.62, 0.3), vec3f(1.0, 0.85, 0.65), chash3(wid + 7.0));
  let far = smoothstep(0.4, 1.2, max(fw / bw, fw / fh)); // windows too small to resolve: use their average
  var win = 0.0;
  if (style == 0) {
    win = cpulse(u / bw + 0.25, 0.5, fw / bw) * cpulse(y / fh + 0.15, 0.55, fw / fh);
    if (y < 0.045) {
      win = cpulse(u / (bw * 2.0) + 0.1, 0.8, fw / (bw * 2.0)) * (1.0 - smoothstep(0.035 - fw, 0.035 + fw, y)) * smoothstep(0.004 - fw, 0.004 + fw, y);
    }
    s.alb = mix(wall, vec3f(0.03, 0.035, 0.04), win);
    s.f0 = 0.04 * win;
    s.emit = warm * 1.6 * win * mix(on, 0.28 * lit, far);
  } else if (style == 1) {
    let glass = mix(vec3f(0.05, 0.08, 0.09), vec3f(0.07, 0.07, 0.06), sr);
    let spandrel = 1.0 - cpulse(y / fh + 0.05, 0.18, fw / fh);
    let mull = cpulse(u / bw, 0.92, fw / bw);
    win = spandrel * mull;
    s.alb = mix(wall * 0.5, glass, win);
    s.f0 = mix(0.04, 0.2, win);
    s.emit = warm * 1.0 * win * mix(on, 0.28 * lit, far) * 0.6;
    // panels are never quite flat: a slight tilt each, so the reflections break up
    let jit = vec2f(chash3(wid + 3.0), chash3(wid + 5.0)) - 0.5;
    let tg = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(hit.n.x) > 0.5);
    s.n = normalize(hit.n + (tg * jit.x + vec3f(0.0, jit.y, 0.0)) * 0.03 * (1.0 - far));
  } else {
    win = cpulse(y / fh + 0.2, 0.45, fw / fh) * cpulse(u / (bw * 3.0), 0.95, fw / (bw * 3.0));
    s.alb = mix(wall * 0.9 + 0.05, vec3f(0.04, 0.05, 0.06), win);
    s.f0 = 0.08 * win;
    s.emit = warm * 1.4 * win * mix(on, 0.28 * lit, far);
  }
  return s;
}

fn cLight(p: vec3f, s: CSurf, rd: vec3f) -> vec3f {
  let ndl = max(dot(s.n, gSun), 0.0);
  var sh = 0.0;
  if (ndl > 0.0) {
    let hs = cTrace(p + s.n * 1e-3, gSun, 30.0, true);
    sh = select(1.0, 0.0, hs.kind == 2);
  }
  let sunC = vec3f(1.0, 0.72, 0.45) * uD.z;
  let skyC = vec3f(0.35, 0.45, 0.65) * uD.w;
  let bounce = vec3f(0.3, 0.24, 0.18) * uD.w;
  let amb = skyC * (0.55 + 0.45 * s.n.y) + bounce * (0.5 - 0.5 * s.n.y);
  return s.alb * (sunC * ndl * sh + amb * s.ao) + s.emit;
}

fn cFog(col: vec3f, rd: vec3f, t: f32) -> vec3f {
  let k = 1.0 - exp(-t * uE.y);
  let fc = mix(vec3f(0.85, 0.7, 0.55), vec3f(0.5, 0.55, 0.65), clamp(rd.y * 3.0, 0.0, 1.0)) * uD.w;
  let mu = max(dot(rd, gSun), 0.0);
  return mix(col, fc + vec3f(1.0, 0.55, 0.25) * pow(mu, 6.0) * 0.6 * uD.w, k);
}

fn cSurfAt(hit: CHit, p: vec3f, rd: vec3f, fw: f32) -> CSurf {
  if (hit.kind == 1) {
    return cGround(p, fw);
  }
  return cFacade(hit, p, rd, fw);
}

fn cRender(ro0: vec3f, rd0: vec3f, ax: vec3f, kappa: f32) -> vec3f {
  let ph = cTraceBent(ro0, rd0, ax, kappa);
  let rd = ph.rd;
  if (ph.hit.kind == 0) {
    return cSky(rd);
  }
  let tt = ph.len + ph.hit.t;
  let p = ph.ro + rd * ph.hit.t;
  let fw = tt * gPix;
  let s = cSurfAt(ph.hit, p, rd, fw);
  var col = cLight(p, s, rd);
  if (s.f0 > 0.001 && uE.z > 0.5) {
    let n = s.n;
    let rr = reflect(rd, n);
    let fr = s.f0 + (1.0 - s.f0) * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    var rc = cSky(rr);
    {
      let h2 = cTrace(p + ph.hit.n * 1e-3, rr, 30.0, false);
      if (h2.kind != 0) {
        let p2 = p + rr * h2.t;
        let s2 = cSurfAt(h2, p2, rr, fw + h2.t * gPix);
        rc = cFog(cLight(p2, s2, rr), rr, h2.t);
      }
    }
    col = mix(col, rc, fr);
  }
  return cFog(col, rd, tt);
}
