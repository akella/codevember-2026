// The picture: a ray from the eye through the volume of distances (bake.wgsl), lit from the volume of light
// (light.wgsl). Flesh stops the ray. A skin does not: it gives its own glow and its sheen, dims and reddens
// what is behind it, and the ray goes on through whatever is inside. The air in between is hazy and takes the
// light of where it is, so a sac has a halo and a window throws a beam. Water lies at y = 0 and mirrors.
// (struct Look and its U, with the C_ colours, are written in front of this by index.ts)
struct Frame {
  ro: vec3f, time: f32,
  fw: vec3f, tanFov: f32,
  rt: vec3f, aspect: f32,
  up: vec3f, frame: f32,
  res: vec2f, period: f32, beat: f32,
  boxMin: vec3f, pix: f32,
  boxSize: vec3f, tmax: f32,
  nEmit: f32, e0: f32, e1: f32, e2: f32,
  gridN: vec4f,
}
struct Emit { pos: vec3f, rs: f32, power: f32, phase: f32, kind: f32, pad: f32 }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(2) var vol: texture_3d<f32>;
@group(0) @binding(3) var lvt: texture_3d<f32>;
@group(0) @binding(4) var noi: texture_3d<f32>;
@group(0) @binding(5) var sVol: sampler;
@group(0) @binding(6) var sRep: sampler;
@group(0) @binding(7) var cel: texture_3d<f32>;
@group(0) @binding(8) var<storage, read> emits: array<Emit>;
@group(0) @binding(10) var fib: texture_3d<f32>;
@group(0) @binding(9) var<storage, read> nearby: array<u32>; // for each coarse cell, where its list starts; then the lists

const TAU = 6.2831853;

fn bump(x: f32) -> f32 {
  let c = 0.5 + 0.5 * cos(TAU * x);
  return c * c;
}
fn pulseAt(z: f32) -> f32 { return bump(F.beat - U.waves * z / F.period); }
fn volAt(p: vec3f) -> vec4f { return textureSampleLevel(vol, sVol, (p - F.boxMin) / F.boxSize, 0.0); }
fn lightAt(p: vec3f) -> vec4f { return textureSampleLevel(lvt, sVol, (p - F.boxMin) / F.boxSize, 0.0); }
// the noise repeats n times in the tunnel's length (a whole number, so it loops with it)
fn noiseAt(p: vec3f, n: f32) -> vec4f { return textureSampleLevel(noi, sRep, p * (n / F.period), 0.0); }
fn max3(v: vec3f) -> f32 { return max(v.x, max(v.y, v.z)); }

fn grainAt(p: vec3f) -> vec4f { return textureSampleLevel(fib, sVol, (p - F.boxMin) / F.boxSize, 0.0); }
// The flesh's relief, as a push out: x the push, y how much of a fibre's crest this is, z how much the flesh
// here has a grain at all. Loose flesh is wrinkled every way; near a strand the same noise is read in the
// strand's own frame (fibre.wgsl), a long way along it for a little way across, so it comes out as fibres that
// run along the strand and turn with it. fp: how big a pixel is here, so that what is finer than one fades
// instead of glittering. full: the finest sizes too (the march goes without them, the shading has them)
fn rough(p: vec3f, fp: f32, full: bool) -> vec3f {
  let a = noiseAt(p, 13.0);
  let cord = 1.0 - abs(2.0 * a.y - 1.0);
  var loose = (a.x - 0.5) * 2.0 + cord * cord * 0.9 - 0.35;
  if (full) {
    let b = noiseAt(p, 41.0);
    let small = 1.0 - abs(2.0 * b.y - 1.0);
    loose += (b.x - 0.5) * 0.6 + small * small * 0.45;
  }
  var g = grainAt(p);
  g.w *= U.strung;
  var crest = 0.0;
  var strung = 0.0;
  if (g.w > 0.004) {
    let q = vec3f(g.xy, g.z * U.fibreLong) * U.fibres;
    // cords: a few round the strand, each a few metres long
    let f0 = textureSampleLevel(noi, sRep, vec3f(q.xy, q.z * 0.5) * 0.3, 0.0);
    let r0 = 1.0 - abs(2.0 * f0.z - 1.0);
    strung = (r0 * r0 - 0.4) * U.cordDeep;
    if (full) {
      // fibres, and the hairs of them
      let f1 = textureSampleLevel(noi, sRep, q, 0.0);
      let r1 = 1.0 - abs(2.0 * f1.y - 1.0);
      crest = r1 * r1;
      strung += (crest * 1.3 - 0.45 + (f1.x - 0.5) * 0.7) * clamp(1.6 - fp * U.fibres * 12.0, 0.0, 1.0) * U.fibreDeep;
      let f2 = textureSampleLevel(noi, sRep, q * 3.7 + 0.37, 0.0);
      let r2 = 1.0 - abs(2.0 * f2.z - 1.0);
      strung += (r2 * r2 - 0.3) * 0.4 * clamp(1.6 - fp * U.fibres * 44.0, 0.0, 1.0) * U.fibreDeep;
      crest = mix(crest, r0 * r0, 0.35);
    }
  }
  return vec3f(U.wrinkle * mix(loose, strung, g.w), crest, g.w);
}
// the flesh before its relief, and the skins' middle surface: both swell with the pulse
fn baseAt(p: vec3f) -> f32 {
  let v = volAt(p);
  return v.x - v.w * U.breathe * (pulseAt(p.z) - 0.4);
}
fn midAt(p: vec3f) -> f32 {
  let v = volAt(p);
  return v.y - v.w * U.breathe * (pulseAt(p.z) - 0.4);
}
// x flesh, y skin, z the skin's middle surface, w where the skin is
fn fieldAt(p: vec3f, fp: f32) -> vec4f {
  let v = volAt(p);
  let b = v.w * U.breathe * (pulseAt(p.z) - 0.4);
  var d = v.x - b;
  if (d < 0.2) { d -= rough(p, fp, false).x * (1.0 - max(d, 0.0) / 0.2); }
  let um = v.y - b;
  return vec4f(d, max(abs(um) - U.skinTh, v.z), um, v.z);
}
// which way the flesh faces: the slope of the volume, taken over a couple of centimetres (between its cells
// it is in flat pieces, and closer than that they show), less the slope of the relief, taken as fine as a pixel
fn fleshN(p: vec3f, fp: f32) -> vec3f {
  let k = vec2f(1.0, -1.0);
  let eb = 0.02;
  let gb = (k.xyy * baseAt(p + k.xyy * eb) + k.yyx * baseAt(p + k.yyx * eb) + k.yxy * baseAt(p + k.yxy * eb) + k.xxx * baseAt(p + k.xxx * eb)) / (4.0 * eb);
  let er = max(0.002, fp);
  let gr = (k.xyy * rough(p + k.xyy * er, fp, true).x + k.yyx * rough(p + k.yyx * er, fp, true).x + k.yxy * rough(p + k.yxy * er, fp, true).x + k.xxx * rough(p + k.xxx * er, fp, true).x) / (4.0 * er);
  return normalize(gb - gr);
}
fn skinN(p: vec3f, e: f32) -> vec3f {
  let k = vec2f(1.0, -1.0);
  return normalize(k.xyy * midAt(p + k.xyy * e) + k.yyx * midAt(p + k.yyx * e) + k.yxy * midAt(p + k.yxy * e) + k.xxx * midAt(p + k.xxx * e));
}

// what falls on a surface facing n, from "how much and from where" (after Geomerics' way with one band)
fn irr(L: vec4f, n: vec3f) -> f32 {
  let e0 = max(L.x, 1e-6);
  let lv = length(L.yzw);
  let r = min(lv / e0, 0.97);
  let q = clamp(0.5 * (1.0 + dot(L.yzw / max(lv, 1e-6), n)), 0.0, 1.0);
  let pw = 1.0 + 2.0 * r;
  let a = (1.0 - r) / (1.0 + r);
  return e0 * 0.25 * (a + (1.0 - a) * (pw + 1.0) * pow(q, pw));
}
// its colour: light straight from a sac is the light's own; light from all round has been off the flesh and is deeper
fn tint(L: vec4f) -> vec3f {
  let aim = clamp(length(L.yzw) / max(L.x, 1e-6), 0.0, 1.0);
  return mix(C_deep(), C_light(), smoothstep(0.0, 0.75, aim));
}
// cells, as in a wing or a leaf (a small volume of them, made once: index.ts): x how far to the nearest wall
// between two, y a number of the cell's own. n of the volume in the tunnel's length; bent a little, so that
// the walls between cells are not ruled lines
fn cells(p: vec3f, n: f32, bend: vec3f) -> vec2f {
  return textureSampleLevel(cel, sRep, p * (n / F.period) + bend, 0.0).xy;
}
// how much of a sac or a window is seen from p (l towards it, r away, rs its size)
fn seen(p: vec3f, l: vec3f, r: f32, rs: f32) -> f32 {
  var vis = 1.0;
  var t = 0.06;
  let hard = clamp(r / rs, 2.0, 16.0);
  for (var k = 0; k < 12; k++) {
    if (t >= r - rs) { break; }
    let h = volAt(p + l * t).x;
    vis = min(vis, hard * h / t);
    if (h < 0.004) { return 0.0; }
    t += clamp(h, 0.04, 1.0);
  }
  return clamp(vis, 0.0, 1.0);
}
// wet: the sacs and windows themselves mirrored in the surface, each a small bright thing (the two that show
// most are checked for something in the way), and the glow of the air beyond
fn wet(p: vec3f, n: vec3f, rd: vec3f, rough: f32, fine: bool) -> f32 {
  let v = -rd;
  var g1 = 0.0;
  var g2 = 0.0;
  var l1 = vec4f(0.0);
  var l2 = vec4f(0.0);
  var s1 = 1.0;
  var s2 = 1.0;
  let R = reflect(rd, n);
  let gn = vec3i(F.gridN.xyz);
  var cell = vec3i(floor((p - F.boxMin) / F.gridN.w));
  cell = vec3i(clamp(cell.x, 0, gn.x - 1), clamp(cell.y, 0, gn.y - 1), ((cell.z % gn.z) + gn.z) % gn.z);
  let at = u32((cell.z * gn.y + cell.y) * gn.x + cell.x);
  let lists = u32(gn.x * gn.y * gn.z) + 1u;
  let far2 = F.e0 * F.e0;
  let last = select(nearby[at], nearby[at + 1u], fine);
  for (var j = nearby[at]; j < last; j++) {
    let e = emits[nearby[lists + j]];
    var d = e.pos - p;
    d.z -= F.period * round(d.z / F.period);
    let rr = dot(d, d);
    // (only what is near the mirror's way matters, and that can be told before any of the costly sums)
    let along = dot(R, d);
    if (rr > far2 || along <= 0.0 || along * along < 0.55 * rr || dot(n, d) <= 0.0) { continue; }
    let r = sqrt(rr);
    let l = d / r;
    let nl = dot(n, l);
    let h = normalize(l + v);
    let a = clamp(rough + e.rs / (2.5 * r), 0.02, 1.0);
    let a2 = a * a;
    let nh = max(dot(n, h), 0.0);
    let den = nh * nh * (a2 - 1.0) + 1.0;
    let fr = 0.04 + 0.96 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
    let fade = 1.0 - rr / far2;
    let power = e.power * select(U.winLight, U.podLight, e.kind > 0.5) * (U.lightBase + U.lightPulse * bump(F.beat - e.phase - 0.06)) * fade * fade;
    let g = rough * rough / (3.14159 * den * den) * fr * nl * power / (rr + e.rs * e.rs);
    if (g > g1) { g2 = g1; l2 = l1; s2 = s1; g1 = g; l1 = vec4f(l, r); s1 = e.rs; }
    else if (g > g2) { g2 = g; l2 = vec4f(l, r); s2 = e.rs; }
  }
  var glint = 0.0;
  if (fine && g1 > 2e-4) { glint += g1 * seen(p + n * 0.03, l1.xyz, l1.w, s1); }
  if (fine && g2 > 2e-4) { glint += g2 * seen(p + n * 0.03, l2.xyz, l2.w, s2); }
  let fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  let env = lightAt(p + R * 0.6 + n * 0.1).x * 0.5 + lightAt(p + R * 1.8 + n * 0.1).x * 0.5;
  return glint * U.specK * 0.25 + env * fres * U.reflK * 0.25;
}

fn shadeFlesh(p: vec3f, rd: vec3f, t: f32, fine: bool) -> vec3f {
  let fp = t * F.pix;
  let n = fleshN(p, fp);
  let a = noiseAt(p, 13.0);
  let b = noiseAt(p, 41.0);
  let cord = 1.0 - abs(2.0 * a.y - 1.0);
  let rg = rough(p, fp, true);
  var alb = mix(C_flesh(), C_fleshB(), smoothstep(0.3, 0.7, a.w + 0.3 * (b.x - 0.5)));
  // (a strand is sinew: paler on the crests of its fibres, dark between them)
  alb = mix(alb, C_sinew(), rg.z * U.sinewK * smoothstep(0.15, 0.8, rg.y));
  alb *= mix(0.6 + 0.8 * cord * cord, 0.45 + 0.8 * rg.y, rg.z);
  // how shut in the place is
  var occ = 0.0;
  let hs = vec4f(0.04, 0.12, 0.3, 0.65);
  let ws = vec4f(1.0, 0.7, 0.45, 0.3);
  for (var i = 0; i < 4; i++) {
    occ += ws[i] * max(hs[i] - volAt(p + n * hs[i]).x, 0.0) / hs[i];
  }
  let ao = exp(-U.aoK * occ);
  let Lf = lightAt(p + n * 0.12);
  // light coming through, where the flesh is thin
  let din = volAt(p - n * U.thinDepth).x;
  let thin = clamp(1.0 + din / U.thinDepth, 0.0, 1.0);
  let Eb = irr(lightAt(p - n * (U.thinDepth + 0.15)), -n);
  // (between the fibres of a strand there is less of it for the light to come through)
  let gaps = mix(1.0, 1.7 - 1.5 * rg.y, rg.z);
  var c = alb * irr(Lf, n) * ao * tint(Lf) + C_sss() * (U.sssK * Eb * thin * thin * gaps) * C_light();
  c += wet(p, n, rd, U.rough, fine) * ao * C_light();
  // sinew shines in bands across its fibres, as hair does (Kajiya and Kay): the fibres are finer than a pixel
  // from any way off, and what they do to a highlight is all that is left of them. Which way they run is
  // which way "how far along the strand" grows
  if (rg.z > 0.05 && U.sheen > 0.0) {
    let k = vec2f(1.0, -1.0) * 0.07;
    let along = k.xyy * grainAt(p + k.xyy).z + k.yyx * grainAt(p + k.yyx).z + k.yxy * grainAt(p + k.yxy).z + k.xxx * grainAt(p + k.xxx).z;
    let lv = length(Lf.yzw);
    if (dot(along, along) > 1e-8 && lv > 1e-6) {
      let T = normalize(along);
      let l = Lf.yzw / lv;
      let h = normalize(l - rd);
      let th = dot(T, h);
      let band = pow(max(1.0 - th * th, 0.0), U.sheenTight);
      let facing = clamp(0.5 + 0.5 * dot(n, l), 0.0, 1.0);
      c += C_sinew() * tint(Lf) * (U.sheen * rg.z * band * facing * lv * ao);
    }
  }
  return c;
}

struct Skin { col: vec3f, T: vec3f }
fn shadeSkin(p: vec3f, rd: vec3f, t: f32, rim: f32, fine: bool) -> Skin {
  var n = skinN(p, max(0.015, t * F.pix * 1.5));
  if (dot(n, rd) > 0.0) { n = -n; }
  let ndv = max(dot(n, -rd), 0.0);
  let a = noiseAt(p, 23.0);
  let bend = (a.yzw - 0.5) * U.cellBend;
  let big = cells(p, U.cellsIn, bend);
  let small = cells(p, U.cellsIn * 3.0, bend * 1.7);
  let vein = max(1.0 - smoothstep(0.04, 0.13, big.x), (1.0 - smoothstep(0.04, 0.12, small.x)) * 0.4);
  // (seen edge on there is more skin to look through: a sac is darker and redder at its rim)
  let thick = U.skinDense * (0.75 + 0.5 * big.y + U.veinK * vein + 0.6 * (a.x - 0.5)) / max(ndv, 0.22);
  let tr = pow(C_skinTint(), vec3f(thick));
  let Lf = lightAt(p + n * 0.12);
  let Lb = lightAt(p - n * 0.16);
  // (a sac's skin is all there, at -1; a window's is counted from its rim)
  let lit = select(U.skinGlow, U.winGlow, rim > -0.97);
  var c = tr * (irr(Lb, -n) * lit) * C_light() + C_flesh() * (1.2 * irr(Lf, n)) * (1.0 - 0.5 * tr) * tint(Lf);
  c += wet(p, n, rd, U.rough * 0.8, fine) * U.skinSpec * C_light();
  return Skin(c, tr * U.skinClear);
}

fn fogAt(p: vec3f, inside: bool) -> vec4f {
  var thin = U.fog;
  if (p.y > 0.0 && p.y < 5.0 * U.mistH) {
    let n = noiseAt(p + vec3f(F.time * F.period / 5.0, 0.0, 0.0), 5.0);
    thin += U.mist * exp(-p.y / U.mistH) * (0.3 + 1.4 * n.x);
  }
  var ext = thin * mix(vec3f(1.0), vec3f(0.55, 1.1, 1.7), U.fogRed);
  var glow = thin * U.glow;
  if (inside) {
    ext += U.inner * vec3f(0.5, 1.6, 3.0);
    glow += U.inner * U.innerGlow;
  }
  return vec4f(ext, glow);
}

struct Ray { col: vec3f, T: vec3f, t: f32 }
fn march(ro: vec3f, rd: vec3f, tmax: f32, maxSteps: i32, jit: f32, fine: bool) -> Ray {
  var col = vec3f(0.0);
  var T = vec3f(1.0);
  var t = 0.03 + jit * 0.25;
  var skip = false;
  var crossed = 0;
  for (var i = 0; i < maxSteps; i++) {
    if (t >= tmax) { break; }
    let p = ro + rd * t;
    let f = fieldAt(p, t * F.pix);
    let eps = 0.0012 + t * F.pix;
    if (f.x < eps) {
      col += T * shadeFlesh(p, rd, t, fine);
      T = vec3f(0.0);
      break;
    }
    var h = f.x;
    if (skip) {
      // going through a skin, and a little way clear of it
      if (f.y > 2.0 * eps + 0.004) { skip = false; h = min(h, f.y); }
      else { h = min(h, max(abs(f.y), 0.012)); }
    } else if (f.y < eps) {
      let sk = shadeSkin(p, rd, t, f.w, fine && crossed == 0);
      col += T * sk.col;
      T *= sk.T;
      skip = true;
      crossed++;
      if (crossed > 5 || max3(T) < 0.004) { T = vec3f(0.0); break; }
      h = min(h, 0.012);
    } else {
      h = min(h, f.y);
    }
    let st = clamp(h * U.stepK, 0.003, 0.25 + 0.035 * t);
    let q = p + rd * (st * 0.5);
    let fg = fogAt(q, f.z < -U.skinTh && f.w < 0.0);
    let seg = exp(-fg.xyz * st);
    let Lq = lightAt(q);
    col += T * (1.0 - exp(-fg.w * st)) * Lq.x * tint(Lq);
    T *= seg;
    t += st;
  }
  return Ray(col, T, t);
}

fn waterN(p: vec3f, t: f32) -> vec3f {
  let a = noiseAt(vec3f(p.x, F.time * 2.0 * F.period / 9.0, p.z), 9.0);
  let b = noiseAt(vec3f(p.x, F.time * 3.0 * F.period / 31.0, p.z), 31.0);
  let k = U.ripple * exp(-t / 30.0);
  return normalize(vec3f(((a.y - 0.5) + (b.y - 0.5) * 0.5) * k, 1.0, ((a.z - 0.5) + (b.z - 0.5) * 0.5) * k));
}
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = (pos.xy / F.res * 2.0 - 1.0) * vec2f(F.aspect, -1.0) * F.tanFov;
  let rd = normalize(F.fw + F.rt * uv.x + F.up * uv.y);
  let jit = ign(pos.xy);
  var tW = 1e9;
  if (U.water > 0.5 && rd.y < -1e-4) { tW = -F.ro.y / rd.y; }
  let r1 = march(F.ro, rd, min(tW, F.tmax), 190, jit, true);
  var col = r1.col;
  if (tW < F.tmax && r1.t >= tW && max3(r1.T) > 0.003) {
    let pw = F.ro + rd * tW;
    let n = waterN(pw, tW);
    var R = reflect(rd, n);
    R.y = abs(R.y);
    let fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    let r2 = march(pw + vec3f(0.0, 0.01, 0.0), R, 45.0, 90, jit, false);
    col += r1.T * fres * r2.col;
    // what is under the water, through its murk
    let r3 = march(pw - vec3f(0.0, 0.004, 0.0), refract(rd, n, 0.75), 2.5, 28, 0.0, false);
    let murk = exp(-U.murk * r3.t * vec3f(0.6, 1.6, 2.6));
    let own = lightAt(pw + vec3f(0.0, 0.15, 0.0)).x * 0.03 * vec3f(0.5, 0.1, 0.05) * C_light();
    col += r1.T * (1.0 - fres) * (r3.col * murk + own * (1.0 - murk));
  }
  // (one bad number would be spread over half the picture by the glow)
  col = select(vec3f(0.0), min(col, vec3f(80.0)), col == col);
  return vec4f(col, r1.t);
}
