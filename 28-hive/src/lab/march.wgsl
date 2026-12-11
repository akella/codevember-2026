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
@group(0) @binding(12) var hazeOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(13) var hazeVol: texture_3d<f32>; // the haze from the eye out to every distance, in the view (fn hazes)
@group(0) @binding(14) var sFlat: sampler;
@group(0) @binding(15) var sight: texture_3d<u32>; // which lights each cell of the light's volume can see, a bit a light (light.wgsl)
@group(0) @binding(16) var slopeR: texture_3d<f32>; // the slopes of the noise's first three kinds (index.ts, slopeVolumes),
@group(0) @binding(17) var slopeG: texture_3d<f32>; // each way, for a whole turn of the noise; with coarser copies
@group(0) @binding(18) var slopeB: texture_3d<f32>;
@group(0) @binding(19) var wetA: texture_2d<f32>; // what still water would mirror, drawn at half the size before the picture (fn fsWater); a: known here
@group(0) @binding(20) var wetB: texture_2d<f32>; // and what is under it; a: how far off the mirrored thing is
@group(0) @binding(21) var hullM: texture_2d<f32>; // the hull as still water mirrors it (shell.wgsl, fsMirror), for the water's own picture
struct Pod { c: vec4f, e: vec4f } // a sac: where, how wide; how tall, its neck, its swell, which way what is in it lies
@group(0) @binding(25) var<storage, read> pods: array<Pod>;
// the water's slope from the rings the drips leave, seen from above (drips.wgsl). The seventeenth picture this
// shader reads, and sixteen is all a card has to allow: on one that allows no more, index.ts takes these two
// lines out and the water has no rings
@group(0) @binding(26) var ringMap: texture_2d<f32>;
fn ringLean(uv: vec2f) -> vec2f { return textureSampleLevel(ringMap, sRep, uv, 0.0).xy; }
@group(0) @binding(24) var volFar: texture_3d<f32>; // the distances a quarter the size, for looks a long way off
@group(0) @binding(23) var sightAll: texture_3d<u32>; // and the lights that all of those eight see
@group(0) @binding(22) var sightWide: texture_3d<u32>; // and for a first look: the lights a cell or any of the seven after it can see
@group(0) @binding(11) var hull: texture_2d<f32>; // how far the hull is in this pixel (shell.wgsl), 0: not known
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
// To time the parts of the flesh's shading, alone and together (U.strip, a sum of): 1 the lights mirrored in the
// wet (2: only the going through them, the cells' answers still fetched), 4 the glow of the air mirrored,
// 8 the relief made again three times for its lean, 16 any lean at all (the normal is the way to the eye),
// 32 how shut in, 64 the light through thin flesh, 128 the sinew's sheen, 256 the relief here (and so the
// colour's pattern), 512 the light on it, 1024 the relief felt for on the way (the march, not the shading)
fn off(bit: u32) -> bool { return (u32(U.strip) & bit) != 0u; }
fn max3(v: vec3f) -> f32 { return max(v.x, max(v.y, v.z)); }

fn grainAt(p: vec3f) -> vec4f { return textureSampleLevel(fib, sVol, (p - F.boxMin) / F.boxSize, 0.0); }
// The flesh's relief, as a push out: x the push, y how much of a fibre's crest this is, z how much the flesh
// here has a grain at all. Loose flesh is wrinkled every way; near a strand the same noise is read in the
// strand's own frame (fibre.wgsl), a long way along it for a little way across, so it comes out as fibres that
// run along the strand and turn with it. fp: how big a pixel is here, so that what is finer than one fades
// instead of glittering. full: the finest sizes too (the march goes without them, the shading has them)
struct Relief { v: vec3f, a: vec4f, b: vec4f, lo: f32, node: f32 } // (a, b: the noise it read, which the shading wants too; lo: how much of a fold's crown this is; node: the pulse here)
// The pulse on a strand: a knot of light and of swelling that runs down every strand, timed by the wave that
// goes down the tunnel (the same that the sacs and windows brighten by). along: how far down the strand, in
// metres (the grain's third number). A cord a sac hangs by counts down to 0 at the sac, so the knot gets to the
// sac a little before the sac's own light is at its most.
fn nodeAt(z: f32, along: f32) -> f32 { return pow(bump(F.beat - U.waves * z / F.period - along / U.pulseLen + 0.1), U.pulseSharp); }
// strung: false where it is already known that the flesh here has no grain (a neighbour of a place that has none)
fn relief(p: vec3f, fp: f32, full: bool, strungHere: bool) -> Relief {
  var a: vec4f;
  var b = vec4f(0.5);
  var loose: f32;
  var lo: f32;
  if (U.folds > 0.5) {
    // Folds (the lab): soft cushions with a sharp crease between each two, running a long way unbroken, as wet
    // flesh folds. A fold is a stripe: of how far down the tunnel a place is (foldWay 0: rings round it, as in
    // a gullet) or of how far round it (1: folds that run its length), counted in folds; and the count is pushed
    // about by the noise, so the creases wander, crowd and part. |sin| of it is the cushion: 0 in a crease and
    // straight up out of it, round on top. A whole number of folds in the length, or round, so nothing is cut.
    a = noiseAt(p, 13.0);
    var s: f32;
    if (U.foldWay < 0.5) {
      s = p.z * round(F.period / U.foldSize) / F.period;
    } else {
      let kz = TAU / F.period;
      let mid = 0.6 * (1.1 * sin(kz * p.z) + 0.5 * sin(2.0 * kz * p.z + 1.3)); // (about where the tunnel's middle is: build.ts, pathX)
      s = atan2(p.y - 1.7, p.x - mid) / TAU * round(TAU * 3.0 / U.foldSize);
    }
    s += U.foldBend * ((a.x - 0.5) * 9.0 + (a.w - 0.5) * 5.0);
    // (gone where a pixel is as wide as a fold: there they would only glitter)
    let seen = clamp(2.0 - 5.0 * fp / U.foldSize, 0.0, 1.0);
    lo = abs(sin(3.14159265 * s));
    loose = (a.x - 0.5) * 0.8 + (lo * 1.5 - 0.85) * seen;
    if (full) {
      // and smaller ones on them, three to a fold
      b = noiseAt(p, 41.0);
      let small = abs(sin(3.14159265 * (3.0 * s + (b.x - 0.5) * 4.0)));
      let near = clamp(2.0 - 15.0 * fp / U.foldSize, 0.0, 1.0);
      loose += (small * 0.4 - 0.2) * near + (b.y - 0.5) * 0.25;
      lo = mix(0.6, lo * mix(1.0, 0.6 + 0.4 * small, near), seen);
    }
  } else {
    a = noiseAt(p, 13.0);
    let cord = 1.0 - abs(2.0 * a.y - 1.0);
    lo = cord * cord;
    loose = (a.x - 0.5) * 2.0 + cord * cord * 0.9 - 0.35;
    if (full) {
      b = noiseAt(p, 41.0);
      let small = 1.0 - abs(2.0 * b.y - 1.0);
      loose += (b.x - 0.5) * 0.6 + small * small * 0.45;
    }
  }
  var g = vec4f(0.0);
  if (strungHere) {
    g = grainAt(p);
    g.w *= U.strung;
  }
  var crest = 0.0;
  var strung = 0.0;
  var node = 0.0;
  if (g.w > 0.004) {
    let q = vec3f(g.xy, g.z * U.fibreLong) * U.fibres;
    // cords: a few round the strand, each a few metres long
    let f0 = textureSampleLevel(noi, sRep, vec3f(q.xy, q.z * 0.5) * 0.3, 0.0);
    let r0 = 1.0 - abs(2.0 * f0.z - 1.0);
    strung = (r0 * r0 - 0.4) * U.cordDeep;
    // (the pulse swells the strand as it goes by; no further out than the hull allows for)
    // (on the strand itself, not on the wall round it that only has its grain: the grain is whole only at the
    // strand's own face, and thins from there out)
    if (U.pulseGlow + U.pulseBulge > 0.0) {
      let own = g.w * g.w;
      let own4 = own * own;
      node = nodeAt(p.z, g.z) * own4 * own4 * own4;
      strung = min(strung + U.pulseBulge * node, 1.5);
    }
    if (full) {
      // fibres, and the hairs of them (not looked up from where they are finer than a pixel and count for nothing)
      let f1 = textureSampleLevel(noi, sRep, q, 0.0);
      let r1 = 1.0 - abs(2.0 * f1.y - 1.0);
      crest = r1 * r1;
      strung += (crest * 1.3 - 0.45 + (f1.x - 0.5) * 0.7) * clamp(1.6 - fp * U.fibres * 12.0, 0.0, 1.0) * U.fibreDeep;
      let hairs = clamp(1.6 - fp * U.fibres * 44.0, 0.0, 1.0);
      if (hairs > 0.0) {
        let f2 = textureSampleLevel(noi, sRep, q * 3.7 + 0.37, 0.0);
        let r2 = 1.0 - abs(2.0 * f2.z - 1.0);
        strung += (r2 * r2 - 0.3) * 0.4 * hairs * U.fibreDeep;
      }
      crest = mix(crest, r0 * r0, 0.35);
    }
  }
  return Relief(vec3f(U.wrinkle * mix(loose, strung, g.w), crest, g.w), a, b, lo, node);
}
fn rough(p: vec3f, fp: f32, full: bool) -> vec3f { return relief(p, fp, full, true).v; }

// The relief with its slope (lean 3). The other ways find the slope by making the relief again a little to
// each side, three or four times over. But all of it is sums of the noise, and the noise's own slope can be
// kept beside it (three small volumes, made once): then the slope of the whole comes out of the one making,
// by the chain rule. For the fibres the noise is read in the strand's frame, so its slope has to be turned
// back into the world: by how the frame's three numbers change from place to place, four looks at the grain
// (the sheen wanted those anyway: the last of the three is which way the fibres run).
// The slopes are read from a coarser copy where a pixel covers several of their cells: finer is only glitter.
// ridge: x the ridge 1 - |2v - 1| of a noise value, y the slope of its square by the value. A ridge's crest is a
// crease: the slope turns over in no width at all, which in a picture is a jagged line. d: the value's own slope,
// per: how much of the noise a pixel spans; the turn is spread over what the value changes by in a pixel and a
// half, as making the relief again to each side used to spread it
fn ridge(v: f32, d: vec3f, per: f32) -> vec2f {
  let c = 2.0 * v - 1.0;
  let r = 1.0 - abs(c);
  return vec2f(r, -4.0 * r * clamp(c / max(3.0 * length(d) * per, 1e-5), -1.0, 1.0));
}
// a kind of the noise's slope at u (in turns of the noise), from the copy of that coarseness
fn slopeAt(kind: i32, u: vec3f, level: f32) -> vec3f {
  if (kind == 0) { return textureSampleLevel(slopeR, sRep, u, level).xyz * SLOPES.x; }
  if (kind == 1) { return textureSampleLevel(slopeG, sRep, u, level).xyz * SLOPES.y; }
  return textureSampleLevel(slopeB, sRep, u, level).xyz * SLOPES.z;
}
// (22: always the finest copy; 23: always the coarsest, one cell, which costs next to nothing: what the slopes' reads cost)
fn coarse(cells: f32) -> f32 { return select(select(log2(max(1.5 * cells, 1.0)), 0.0, F.e1 == 22.0), 6.0, F.e1 == 23.0); }
// (a slope by the noise's three ways, turned to the world's: the frame's ways are jx, jy, jz, stretched by k)
fn turned(d: vec3f, jx: vec3f, jy: vec3f, jz: vec3f, k: vec3f) -> vec3f { return k.x * d.x * jx + k.y * d.y * jy + k.z * d.z * jz; }
struct Slope { v: vec3f, a: vec4f, b: vec4f, grad: vec3f, along: vec3f } // (v, a, b as Relief; grad: the push's slope; along: the fibres' way, 0 if none)
fn reliefSlope(p: vec3f, fp: f32) -> Slope {
  let sa = 13.0 / F.period;
  let sb = 41.0 / F.period;
  let a = noiseAt(p, 13.0);
  let b = noiseAt(p, 41.0);
  let la = coarse(fp * sa * 64.0);
  let lb = coarse(fp * sb * 64.0);
  let dag = slopeAt(1, p * sa, la);
  let dbg = slopeAt(1, p * sb, lb).xyz;
  let ca = ridge(a.y, dag, fp * sa);
  let cb = ridge(b.y, dbg, fp * sb);
  let loose = (a.x - 0.5) * 2.0 + ca.x * ca.x * 0.9 - 0.35 + (b.x - 0.5) * 0.6 + cb.x * cb.x * 0.45;
  var gl = sa * (2.0 * slopeAt(0, p * sa, la).xyz + 0.9 * ca.y * dag);
  gl += sb * (0.6 * slopeAt(0, p * sb, lb).xyz + 0.45 * cb.y * dbg);
  var g = grainAt(p);
  g.w *= U.strung;
  var crest = 0.0;
  var strung = 0.0;
  var gs = vec3f(0.0);
  var gw = vec3f(0.0);
  var along = vec3f(0.0);
  if (g.w > 0.004) {
    // how the strand's frame changes round here
    let k = vec2f(1.0, -1.0);
    let h = 0.035;
    let ho = select(h, 0.0, F.e1 == 24.0); // (24: the four looks at the grain in one place)
    let g1 = grainAt(p + k.xyy * ho);
    let g2 = grainAt(p + k.yyx * ho);
    let g3 = grainAt(p + k.yxy * ho);
    let g4 = grainAt(p + k.xxx * ho);
    var jx = (k.xyy * g1.x + k.yyx * g2.x + k.yxy * g3.x + k.xxx * g4.x) / (4.0 * h);
    var jy = (k.xyy * g1.y + k.yyx * g2.y + k.yxy * g3.y + k.xxx * g4.y) / (4.0 * h);
    var jz = (k.xyy * g1.z + k.yyx * g2.z + k.yxy * g3.z + k.xxx * g4.z) / (4.0 * h);
    gw = (k.xyy * g1.w + k.yyx * g2.w + k.yxy * g3.w + k.xxx * g4.w) * (U.strung / (4.0 * h));
    // (they are a step for a step, but for where one strand's frame gives way to another's: nonsense there)
    jx *= min(1.0, 1.5 / max(length(jx), 1e-6));
    jy *= min(1.0, 1.5 / max(length(jy), 1e-6));
    jz *= min(1.0, 1.5 / max(length(jz), 1e-6));
    along = jz;
    let q = vec3f(g.xy, g.z * U.fibreLong) * U.fibres;
    let kq = vec3f(1.0, 1.0, U.fibreLong) * U.fibres;
    let per = fp * U.fibres;
    // cords
    let u0 = vec3f(q.xy, q.z * 0.5) * 0.3;
    let d0 = slopeAt(2, u0, coarse(per * 0.3 * 64.0)).xyz;
    let r0 = ridge(textureSampleLevel(noi, sRep, u0, 0.0).z, d0, per * 0.3);
    strung = (r0.x * r0.x - 0.4) * U.cordDeep;
    gs = U.cordDeep * r0.y * turned(d0, jx, jy, jz, kq * vec3f(0.3, 0.3, 0.15));
    // fibres
    let f1 = textureSampleLevel(noi, sRep, q, 0.0);
    let l1 = coarse(per * 64.0);
    let d1 = slopeAt(1, q, l1).xyz;
    let r1 = ridge(f1.y, d1, per);
    crest = r1.x * r1.x;
    let k1 = clamp(1.6 - per * 12.0, 0.0, 1.0) * U.fibreDeep;
    strung += (crest * 1.3 - 0.45 + (f1.x - 0.5) * 0.7) * k1;
    gs += k1 * turned(1.3 * r1.y * d1 + 0.7 * slopeAt(0, q, l1).xyz, jx, jy, jz, kq);
    // and the hairs of them
    let hairs = clamp(1.6 - per * 44.0, 0.0, 1.0);
    if (hairs > 0.0) {
      let u2 = q * 3.7 + 0.37;
      let d2 = slopeAt(2, u2, coarse(per * 3.7 * 64.0)).xyz;
      let r2 = ridge(textureSampleLevel(noi, sRep, u2, 0.0).z, d2, per * 3.7);
      strung += (r2.x * r2.x - 0.3) * 0.4 * hairs * U.fibreDeep;
      gs += 0.4 * hairs * U.fibreDeep * r2.y * turned(d2, jx, jy, jz, kq * 3.7);
    }
    crest = mix(crest, r0.x * r0.x, 0.35);
  }
  let grad = U.wrinkle * (mix(gl, gs, g.w) + (strung - loose) * gw);
  return Slope(vec3f(U.wrinkle * mix(loose, strung, g.w), crest, g.w), a, b, grad, along);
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
  if (d < 0.2 && wetMode != 8.0 && !off(1024u)) { d -= rough(p, fp, false).x * (1.0 - max(d, 0.0) / 0.2); }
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
  if (F.e1 == 12.0) { return normalize(gb); }
  let gr = (k.xyy * rough(p + k.xyy * er, fp, true).x + k.yyx * rough(p + k.yyx * er, fp, true).x + k.yxy * rough(p + k.yxy * er, fp, true).x + k.xxx * rough(p + k.xxx * er, fp, true).x) / (4.0 * er);
  return normalize(gb - gr);
}
// The same for less (lean 1): the relief's slope from three looks to one side and the middle one, which the
// shading has made anyway, instead of four all round and the middle one besides.
// And for less still (lean 2): only its slope ACROSS the surface, two looks. That is how a height on a surface
// would tilt it, but this relief is a thing in space, as steep in and out of the surface as along it, and its
// slope along the normal is what makes the old picture so gnarled: lean 2 is smoother, a different look.
// here: the relief at p
fn fleshNLean(p: vec3f, fp: f32, here: vec3f) -> vec3f {
  let k = vec2f(1.0, -1.0);
  let eb = 0.02;
  let gb = (k.xyy * baseAt(p + k.xyy * eb) + k.yyx * baseAt(p + k.yyx * eb) + k.yxy * baseAt(p + k.yxy * eb) + k.xxx * baseAt(p + k.xxx * eb)) / (4.0 * eb);
  let strungHere = here.z > 0.0 && F.e1 != 17.0;
  if (F.e1 == 12.0 || off(8u)) { return normalize(gb); }
  if (U.lean > 1.5) {
    let nb = normalize(gb);
    let t1 = normalize(cross(nb, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(nb.y) > 0.8)));
    let t2 = cross(nb, t1);
    let er = max(0.002, fp);
    let d1 = relief(p + t1 * er, fp, true, strungHere).v.x - here.x;
    let d2 = relief(p + t2 * er, fp, true, strungHere).v.x - here.x;
    return normalize(gb - (t1 * d1 + t2 * d2) / er);
  }
  // (a step and a half of the old one's: its four looks were that far from the middle, and as smooth for it)
  let er = 1.5 * max(0.002, fp);
  let gr = vec3f(relief(p + vec3f(er, 0.0, 0.0), fp, true, strungHere).v.x, relief(p + vec3f(0.0, er, 0.0), fp, true, strungHere).v.x, relief(p + vec3f(0.0, 0.0, er), fp, true, strungHere).v.x) - here.x;
  return normalize(gb - gr / er);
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
  let most = select(12, 60, F.e1 == 21.0); // (21: marched to the end, to tell a true highlight from one that leaks)
  for (var k = 0; k < most; k++) {
    if (t >= r - rs) { break; }
    let h = volAt(p + l * t).x;
    vis = min(vis, hard * h / t);
    if (h < 0.004) { return 0.0; }
    t += clamp(h, 0.04, 1.0);
  }
  return clamp(vis, 0.0, 1.0);
}
// how bright one light shows mirrored in a wet surface at p (0: it does not)
fn glintOf(e: Emit, p: vec3f, n: vec3f, v: vec3f, R: vec3f, rough: f32) -> f32 {
  var d = e.pos - p;
  d.z -= F.period * round(d.z / F.period);
  let rr = dot(d, d);
  let far2 = F.e0 * F.e0;
  // (only what is near the mirror's way matters, and that can be told before any of the costly sums)
  let along = dot(R, d);
  if (rr > far2 || along <= 0.0 || along * along < 0.55 * rr || dot(n, d) <= 0.0) { return 0.0; }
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
  return rough * rough / (3.14159 * den * den) * fr * nl * power / (rr + e.rs * e.rs);
}
// is anything between p and light i: by marching there (the old way)
fn seenLight(i: u32, p: vec3f) -> f32 {
  let e = emits[i];
  var d = e.pos - p;
  d.z -= F.period * round(d.z / F.period);
  let r = length(d);
  return seen(p, d / r, r, e.rs);
}
// or from what the eight cells round p were found to see when the light was worked out (U.sight)
fn sightOf(i: u32, ms: ptr<function, array<vec4u, 8>>, f: vec3f) -> f32 {
  var vis = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let w = select(1.0 - f.x, f.x, (k & 1u) == 1u) * select(1.0 - f.y, f.y, (k & 2u) == 2u) * select(1.0 - f.z, f.z, (k & 4u) == 4u);
    vis += w * f32(((*ms)[k][i >> 5u] >> (i & 31u)) & 1u);
  }
  return smoothstep(0.15, 0.85, vis);
}
// the eight cells round a place in the light's volume (b: the first of them), and all the lights any of them sees
fn sightCell(id: vec3i, dims: vec3i) -> vec3i { return vec3i(clamp(id.x, 0, dims.x - 1), clamp(id.y, 0, dims.y - 1), ((id.z % dims.z) + dims.z) % dims.z); }
fn sightEight(b: vec3i, dims: vec3i, ms: ptr<function, array<vec4u, 8>>) -> vec4u {
  var some = vec4u(0u);
  if (COUNT) { eights += 1.0; }
  for (var k = 0; k < 8; k++) {
    (*ms)[k] = textureLoad(sight, sightCell(b + vec3i(k & 1, (k >> 1) & 1, k >> 2), dims), 0);
    some |= (*ms)[k];
  }
  return some;
}
// the same eight, read for two lights only and kept nowhere: how much of each the place sees, blended, and all the eight see
struct Two { vis: vec2f, some: vec4u }
fn sightTwo(b: vec3i, dims: vec3i, f: vec3f, i1: u32, i2: u32) -> Two {
  var vis = vec2f(0.0);
  var some = vec4u(0u);
  if (COUNT) { eights += 1.0; }
  for (var k = 0; k < 8; k++) {
    let m = textureLoad(sight, sightCell(b + vec3i(k & 1, (k >> 1) & 1, k >> 2), dims), 0);
    some |= m;
    let w = select(1.0 - f.x, f.x, (k & 1) == 1) * select(1.0 - f.y, f.y, (k & 2) == 2) * select(1.0 - f.z, f.z, (k & 4) == 4);
    vis += w * vec2f(f32((m[i1 >> 5u] >> (i1 & 31u)) & 1u), f32((m[i2 >> 5u] >> (i2 & 31u)) & 1u));
  }
  return Two(smoothstep(vec2f(0.15), vec2f(0.85), vis), some);
}
// of the lights marked in some, the two that show most mirrored at p
struct Best { g1: f32, g2: f32, i1: u32, i2: u32 }
fn brightWord(was: Best, word: u32, first: u32, p: vec3f, n: vec3f, v: vec3f, R: vec3f, rough: f32) -> Best {
  var o = was;
  var bits = word;
  for (var guard = 0; guard < 32; guard++) {
    if (bits == 0u) { break; }
    let i = first + countTrailingZeros(bits);
    bits &= bits - 1u;
    if (COUNT) { tally.w += 1.0; }
    let g = glintOf(emits[i], p, n, v, R, rough);
    if (g > o.g1) { o.g2 = o.g1; o.i2 = o.i1; o.g1 = g; o.i1 = i; }
    else if (g > o.g2) { o.g2 = g; o.i2 = i; }
  }
  return o;
}
fn brightest(some: vec4u, p: vec3f, n: vec3f, v: vec3f, R: vec3f, rough: f32) -> Best {
  var o = Best(0.0, 0.0, 0u, 0u);
  // (a word at a time, the empty ones passed over; no faster than a loop of four, as it turned out)
  o = brightWord(o, some.x, 0u, p, n, v, R, rough);
  if (some.y != 0u) { o = brightWord(o, some.y, 32u, p, n, v, R, rough); }
  if ((some.z | some.w) != 0u) {
    o = brightWord(o, some.z, 64u, p, n, v, R, rough);
    o = brightWord(o, some.w, 96u, p, n, v, R, rough);
  }
  return o;
}
// wet: the sacs and windows themselves mirrored in the surface, each a small bright thing (the two that show
// most are checked for something in the way), and the glow of the air beyond
fn wet(p: vec3f, n: vec3f, rd: vec3f, rough: f32, fine: bool) -> f32 {
  let v = -rd;
  var g1 = 0.0;
  var g2 = 0.0;
  var i1 = 0u;
  var i2 = 0u;
  let R = reflect(rd, n);
  var glint = 0.0;
  if (fine && F.e1 != 10.0 && !off(1u)) {
    if (U.sight > 0.5) {
      // Only the lights some cell here can see are tried at all. Which those are, one look says (U.sightOne:
      // the cell's own note of what it and the seven after it see). If one of them does show, which is in one
      // pixel of five, a second look says whether all eight see it (2); only if not, on the edge of a shadow,
      // are the eight read, to blend how much of it each of them sees. (3 and 4 are to time it: no eight ever,
      // and one cell for every pixel)
      let dims = vec3i(textureDimensions(sight));
      let c = (p + n * 0.07 - F.boxMin) / F.boxSize * vec3f(dims) - 0.5;
      let b = vec3i(floor(c));
      let f = c - vec3f(b);
      if (U.sightOne > 0.5 && all(b.xy >= vec2i(0))) {
        var some = textureLoad(sightWide, select(sightCell(b, dims), vec3i(40, 30, 100), U.sightOne > 3.5), 0);
        if (off(2u)) { some = vec4u(some.x & 1u, 0u, 0u, 0u); }
        let bst = brightest(some, p, n, v, R, rough);
        g1 = bst.g1;
        g2 = bst.g2;
        if (g1 > 2e-4) {
          var vis = vec2f(1.0);
          var edge = U.sightOne < 2.5;
          if (edge && U.sightOne > 1.5) {
            let whole = textureLoad(sightAll, sightCell(b, dims), 0);
            edge = ((whole[bst.i1 >> 5u] >> (bst.i1 & 31u)) & 1u) == 0u || (g2 > 2e-4 && ((whole[bst.i2 >> 5u] >> (bst.i2 & 31u)) & 1u) == 0u);
          }
          if (edge) { vis = sightTwo(b, dims, f, bst.i1, bst.i2).vis; }
          glint += g1 * vis.x;
          if (g2 > 2e-4) { glint += g2 * vis.y; }
        }
      } else {
        var ms: array<vec4u, 8>;
        var some = sightEight(b, dims, &ms);
        if (off(2u)) { some = vec4u(some.x & 1u, 0u, 0u, 0u); }
        let bst = brightest(some, p, n, v, R, rough);
        g1 = bst.g1;
        g2 = bst.g2;
        if (g1 > 2e-4) { glint += g1 * sightOf(bst.i1, &ms, f); }
        if (g2 > 2e-4) { glint += g2 * sightOf(bst.i2, &ms, f); }
      }
      if (COUNT && fine) { tally2 = vec4f(select(0.0, 1.0, g1 > 2e-4), select(0.0, 1.0, g2 > 2e-4), 0.0, tally2.w); }
    } else {
      let gn = vec3i(F.gridN.xyz);
      var cell = vec3i(floor((p - F.boxMin) / F.gridN.w));
      cell = vec3i(clamp(cell.x, 0, gn.x - 1), clamp(cell.y, 0, gn.y - 1), ((cell.z % gn.z) + gn.z) % gn.z);
      let at = u32((cell.z * gn.y + cell.y) * gn.x + cell.x);
      let lists = u32(gn.x * gn.y * gn.z) + 1u;
      for (var j = nearby[at]; j < nearby[at + 1u]; j++) {
        let i = nearby[lists + j];
        let g = glintOf(emits[i], p, n, v, R, rough);
        if (g > g1) { g2 = g1; i2 = i1; g1 = g; i1 = i; }
        else if (g > g2) { g2 = g; i2 = i; }
      }
      if (F.e1 == 11.0) { glint = g1 + g2; } else {
        if (g1 > 2e-4) { glint += g1 * seenLight(i1, p + n * 0.03); }
        if (g2 > select(2e-4, max(2e-4, 0.05 * g1), U.lean > 0.5)) { glint += g2 * seenLight(i2, p + n * 0.03); }
      }
    }
  }
  let fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  var env = 0.1;
  // (one look for the two, 1.5 m off, was tried: 31 to 33 dB, mostly the sacs' rims, and no faster)
  if (!off(4u)) { env = lightAt(p + R * 0.6 + n * 0.1).x * 0.5 + lightAt(p + R * 1.8 + n * 0.1).x * 0.5; }
  return glint * U.specK * 0.25 + env * fres * U.reflK * 0.25;
}

// what the shading of flesh starts from: which way it faces, the relief there and the noise that was read for it
struct Face { n: vec3f, a: vec4f, b: vec4f, rg: vec3f, along: vec3f, lo: f32, node: f32 }
fn faceOf(p: vec3f, rd: vec3f, t: f32, fine: bool) -> Face {
  let fp = t * F.pix;
  var n: vec3f;
  var a: vec4f;
  var b: vec4f;
  var rg: vec3f;
  var along = vec3f(0.0);
  var lo = 0.0;
  var node = 0.0;
  if (!fine && U.wetPlain > 0.5 && U.wetHalf > 0.5) {
    // (what the water mirrors, and what is under it: seen small and through ripples, its colour but not the lean of its relief)
    let rl = relief(p, fp, true, true);
    rg = rl.v;
    a = rl.a;
    b = rl.b;
    lo = rl.lo;
    node = rl.node;
    let k = vec2f(1.0, -1.0);
    let eb = 0.02;
    n = normalize(k.xyy * baseAt(p + k.xyy * eb) + k.yyx * baseAt(p + k.yyx * eb) + k.yxy * baseAt(p + k.yxy * eb) + k.xxx * baseAt(p + k.xxx * eb));
  } else if (U.lean > 2.5) {
    let rs = reliefSlope(p, fp);
    rg = rs.v;
    a = rs.a;
    b = rs.b;
    along = rs.along;
    let cd = 1.0 - abs(2.0 * a.y - 1.0);
    lo = cd * cd; // (lean 3 knows only the wrinkles as they were: not the folds, nor the pulse)
    let k = vec2f(1.0, -1.0);
    let eb = 0.02;
    let gb = (k.xyy * baseAt(p + k.xyy * eb) + k.yyx * baseAt(p + k.yyx * eb) + k.yxy * baseAt(p + k.yxy * eb) + k.xxx * baseAt(p + k.xxx * eb)) / (4.0 * eb);
    n = normalize(gb - select(rs.grad, vec3f(0.0), F.e1 == 12.0));
  } else if (U.lean > 0.5) {
    var rl = Relief(vec3f(0.0), vec4f(0.5), vec4f(0.5), 0.0, 0.0);
    if (!off(256u)) { rl = relief(p, fp, true, true); }
    rg = rl.v;
    a = rl.a;
    b = rl.b;
    lo = rl.lo;
    node = rl.node;
    if (off(16u)) { n = -rd; } else { n = fleshNLean(p, fp, rg); }
  } else {
    n = fleshN(p, fp);
    let rl = relief(p, fp, true, true);
    rg = rl.v;
    a = rl.a;
    b = rl.b;
    lo = rl.lo;
    node = rl.node;
  }
  return Face(n, a, b, rg, along, lo, node);
}
fn shadeFlesh(p: vec3f, rd: vec3f, t: f32, fine: bool) -> vec3f { return litFlesh(p, rd, t, fine, faceOf(p, rd, t, fine)); }
fn litFlesh(p: vec3f, rd: vec3f, t: f32, fine: bool, face: Face) -> vec3f {
  let fp = t * F.pix;
  let n = face.n;
  let a = face.a;
  let b = face.b;
  let rg = face.rg;
  var along = face.along;
  if (COUNT && fine) { tally2.w = select(0.0, 1.0, rg.z > 0.99); }
  if (COUNT && fine) { tally = vec4f(1.0, select(0.0, 1.0, rg.z > 0.05), select(0.0, 1.0, rg.z > 0.004 && fp * U.fibres * 44.0 < 1.6), tally.w); }
  var alb = mix(C_flesh(), C_fleshB(), smoothstep(0.3, 0.7, a.w + 0.3 * (b.x - 0.5)));
  // (a strand is sinew: paler on the crests of its fibres, dark between them)
  alb = mix(alb, C_sinew(), rg.z * U.sinewK * smoothstep(0.15, 0.8, rg.y));
  // (and bare flesh darker down in its creases; folds: more so, a crease is deep)
  alb *= mix(select(0.6 + 0.8 * face.lo, 0.42 + 0.9 * face.lo, U.folds > 0.5), 0.45 + 0.8 * rg.y, rg.z);
  // how shut in the place is
  var occ = 0.0;
  if (U.aoLooks < 2.5) {
    // two looks for the four: one near, for the crease where a strand meets a wall, and one far, for a pocket
    // (6 and 45 cm off, weighed 1.6 and 0.8: of a dozen tried, what came nearest the four's picture, 51 dB)
    if (F.e1 != 13.0 && !off(32u)) {
      let h1 = 0.06;
      let h2 = 0.45;
      let d1 = textureSampleLevel(vol, sVol, (p + n * h1 - F.boxMin) / F.boxSize, 0.0).x;
      var d2: f32;
      if (U.aoFar > 0.5) { d2 = textureSampleLevel(volFar, sVol, (p + n * h2 - F.boxMin) / F.boxSize, 0.0).x; } else { d2 = textureSampleLevel(vol, sVol, (p + n * h2 - F.boxMin) / F.boxSize, 0.0).x; }
      occ = 1.6 * max(h1 - d1, 0.0) / h1 + 0.8 * max(h2 - d2, 0.0) / h2;
    }
  } else if (U.aoLooks < 4.5 && U.aoFar > 0.5 && U.aoFar < 1.5) {
    // (the four, written out: the same sum as the loop below makes, which stays for its other ways and to time against)
    if (F.e1 != 13.0 && !off(32u)) {
      let d1 = textureSampleLevel(vol, sVol, (p + n * 0.04 - F.boxMin) / F.boxSize, 0.0).x;
      let d2 = textureSampleLevel(vol, sVol, (p + n * 0.12 - F.boxMin) / F.boxSize, 0.0).x;
      let d3 = textureSampleLevel(volFar, sVol, (p + n * 0.3 - F.boxMin) / F.boxSize, 0.0).x;
      let d4 = textureSampleLevel(volFar, sVol, (p + n * 0.65 - F.boxMin) / F.boxSize, 0.0).x;
      occ = 1.0 * max(0.04 - d1, 0.0) / 0.04 + 0.7 * max(0.12 - d2, 0.0) / 0.12 + 0.45 * max(0.3 - d3, 0.0) / 0.3 + 0.3 * max(0.65 - d4, 0.0) / 0.65;
    }
  } else {
  let hs = vec4f(0.04, 0.12, 0.3, 0.65);
  let ws = vec4f(1.0, 0.7, 0.45, 0.3);
  for (var i = 0; i < 4; i++) {
    if (F.e1 == 13.0 || off(32u)) { break; }
    // (U.aoFar: the looks 30 and 65 cm off, and with 2 the one 12 cm off, read from the small copy of the
    // distances; 3, to time it, not made at all)
    let q = (p + n * hs[i] - F.boxMin) / F.boxSize;
    var d = hs[i];
    if (i >= select(4, select(2, 1, U.aoFar > 1.5), U.aoFar > 0.5)) {
      if (U.aoFar < 2.5) { d = textureSampleLevel(volFar, sVol, q, 0.0).x; }
    } else {
      d = textureSampleLevel(vol, sVol, q, 0.0).x;
    }
    occ += ws[i] * max(hs[i] - d, 0.0) / hs[i];
  }
  }
  let ao = exp(-U.aoK * occ);
  var Lf = vec4f(0.3, 0.0, 0.12, 0.0);
  if (!off(512u)) { Lf = lightAt(p + n * 0.12); }
  // light coming through, where the flesh is thin
  var din = -1.0;
  var Eb = 0.0;
  if (!off(64u)) {
    din = volAt(p - n * U.thinDepth).x;
    Eb = irr(lightAt(p - n * (U.thinDepth + 0.15)), -n);
  }
  let thin = clamp(1.0 + din / U.thinDepth, 0.0, 1.0);
  // (between the fibres of a strand there is less of it for the light to come through)
  let gaps = mix(1.0, 1.7 - 1.5 * rg.y, rg.z);
  var c = alb * irr(Lf, n) * ao * tint(Lf) + C_sss() * (U.sssK * Eb * thin * thin * gaps) * C_light();
  c += wet(p, n, rd, U.rough, fine) * ao * C_light();
  // sinew shines in bands across its fibres, as hair does (Kajiya and Kay): the fibres are finer than a pixel
  // from any way off, and what they do to a highlight is all that is left of them. Which way they run is
  // which way "how far along the strand" grows
  if (rg.z > 0.05 && U.sheen > 0.0 && F.e1 != 14.0 && !off(128u)) {
    if (U.lean < 2.5) {
      let k = vec2f(1.0, -1.0) * 0.07;
      along = k.xyy * grainAt(p + k.xyy).z + k.yyx * grainAt(p + k.yyx).z + k.yxy * grainAt(p + k.yxy).z + k.xxx * grainAt(p + k.xxx).z;
    }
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
  // the pulse going down a strand: light from inside it, most between its fibres
  // (It shows where the strand is thin enough to be seen through: a strand in the open, not a cord sunk in a
  // wall. So: is there air again a hand's breadth behind this face?)
  if (U.pulseGlow > 0.0 && face.node > 0.004) {
    let between = 1.0 - rg.y;
    let through = smoothstep(-0.1, 0.0, volAt(p - n * 0.3).x);
    c += mix(C_sss(), C_light(), face.node * face.node) * (U.pulseGlow * face.node * rg.z * through * (0.25 + 1.5 * between * between));
  }
  return c;
}

// how high a vein stands at a place this far from the big cells' walls and the small ones' (0 to 1: round on top, and into the skin at its sides without an edge)
fn veinHigh(big: f32, small: f32) -> f32 { return max(1.0 - smoothstep(0.0, 0.15, big), 0.45 * (1.0 - smoothstep(0.0, 0.13, small))); }
struct Skin { col: vec3f, T: vec3f, facing: f32, glow: vec3f } // (facing: how squarely the ray meets it, 1 head on; glow: the part of col that is the light from behind it)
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
  // (a web is known by its bounds: it is there only close to its own plane, so at its face they are never far
  // under 0, as a window's are everywhere but at its very rim. It is a thicker, redder skin than a sac's)
  // (so the outermost few centimetres of a window, under its lip, are taken for web too, when there are webs)
  let web = smoothstep(-0.06, -0.04, rim) * step(0.5, U.webs);
  let thick = U.skinDense * mix(1.0, U.webDense, web) * (0.75 + 0.5 * big.y + U.veinK * vein + 0.6 * (a.x - 0.5)) / max(ndv, 0.22);
  let tr = pow(C_skinTint(), vec3f(thick));
  let Lf = lightAt(p + n * 0.12);
  let Lb = lightAt(p - n * 0.16);
  // The veins stand up from the skin (the lab): the skin leans as a skin with a rounded cord under it at every
  // vein would, U.veinRelief metres high. The lean is had from the veins' pattern a little to each side, across
  // the skin: for the first skin an eye's ray meets, where it can be seen.
  if (fine && U.veinRelief > 0.0) {
    let e = max(0.004, 1.5 * t * F.pix);
    let t1 = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.8)));
    let t2 = cross(n, t1);
    let h0 = veinHigh(big.x, small.x);
    let h1 = veinHigh(cells(p + t1 * e, U.cellsIn, bend).x, cells(p + t1 * e, U.cellsIn * 3.0, bend * 1.7).x);
    let h2 = veinHigh(cells(p + t2 * e, U.cellsIn, bend).x, cells(p + t2 * e, U.cellsIn * 3.0, bend * 1.7).x);
    n = normalize(n - (t1 * (h1 - h0) + t2 * (h2 - h0)) * (U.veinRelief / e));
  }
  // (a sac's skin is all there, below -1; a window's is counted from its rim)
  let lit = mix(select(U.skinGlow, U.winGlow, rim > -0.97), U.webGlow, web);
  let glow = tr * (irr(Lb, -n) * lit) * C_light();
  // (a web is seen by the light on it as often as by the light through it: its veins darker, the skin between paler)
  let face = mix(vec3f(1.0), mix(vec3f(1.5, 1.25, 1.1), vec3f(0.45, 0.3, 0.3), vein), web);
  var c = glow + C_flesh() * face * (1.2 * irr(Lf, n)) * (1.0 - 0.5 * tr) * tint(Lf);
  c += wet(p, n, rd, U.rough * 0.8, fine) * U.skinSpec * C_light();
  return Skin(c, tr * U.skinClear, ndv, glow);
}

// how thick the air is
fn fogThin(p: vec3f) -> f32 {
  var thin = U.fog;
  if (p.y > 0.0 && p.y < 5.0 * U.mistH) {
    let n = noiseAt(p + vec3f(F.time * F.period / 5.0, 0.0, 0.0), 5.0);
    thin += U.mist * exp(-p.y / U.mistH) * (0.3 + 1.4 * n.x);
  }
  return thin;
}
fn fogRed() -> vec3f { return mix(vec3f(1.0), vec3f(0.55, 1.1, 1.7), U.fogRed); }
fn fogAt(p: vec3f, inside: bool) -> vec4f {
  let thin = fogThin(p);
  var ext = thin * fogRed();
  var glow = thin * U.glow;
  if (inside) {
    ext += U.inner * vec3f(0.5, 1.6, 3.0);
    glow += U.inner * U.innerGlow;
  }
  return vec4f(ext, glow);
}

// The haze of the open air, once for the whole picture instead of along every ray: a small volume in the view,
// a column for every 8 x 8 pixels, a slice for every stride the march would have taken (they lengthen with
// distance). Each cell: the light the haze has sent to the eye from there in (rgb), and how much air that was
// (a). A ray then asks once, at the distance of its hull. The columns go straight through whatever is in the
// way and count none of it: not flesh, and not the inside of a sac, where the light is fiercest (a ray that
// does go in there is marched, and gathers that itself).
const HAZE_A = 7.142857; // (strides of 0.25 m + 3.5% of the distance: slice n ends at A (exp(B n) - 1))
const HAZE_B = 0.035;
fn hazeFar(n: f32) -> f32 { return HAZE_A * (exp(HAZE_B * n) - 1.0); }
fn hazeSlice(t: f32) -> f32 { return log(1.0 + t / HAZE_A) / HAZE_B; }
@compute @workgroup_size(8, 8)
fn hazes(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(hazeOut);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let uv = ((vec2f(id.xy) + 0.5) / vec2f(dims.xy) * 2.0 - 1.0) * vec2f(F.aspect, -1.0) * F.tanFov;
  let rd = normalize(F.fw + F.rt * uv.x + F.up * uv.y);
  let red = fogRed();
  var col = vec3f(0.0);
  var air = 0.0;
  textureStore(hazeOut, vec3u(id.xy, 0u), vec4f(0.0));
  for (var k = 1u; k < dims.z; k++) {
    let t0 = hazeFar(f32(k) - 1.0);
    let t1 = hazeFar(f32(k));
    let q = F.ro + rd * (0.5 * (t0 + t1));
    let v = volAt(q);
    if (v.x > 0.0 && !(v.z < 0.0 && v.y < U.skinTh)) {
      let thin = fogThin(q);
      let Lq = lightAt(q);
      col += exp(-air * red) * (1.0 - exp(-thin * U.glow * (t1 - t0))) * Lq.x * tint(Lq);
      air += thin * (t1 - t0);
    }
    textureStore(hazeOut, vec3u(id.xy, k), vec4f(col, air));
  }
}

struct Ray { col: vec3f, T: vec3f, t: f32, steps: vec2f, hit: f32, Th: vec3f, sacT: f32, sacI: f32, colA: vec3f } // (sacT, sacI, colA: fn settle) // hit: flesh was met at t and is not shaded yet (U.late), to be weighed by Th
// // (steps: through open air to the hull, and feeling for surfaces after it)
// hullAt: nothing is met before this far along the ray (the hull says so), 0 if that is not known
// pre: the haze up to the hull if it is already known (rgb the light, a the air: fn hazes), a < 0 if not
fn march(ro: vec3f, rd: vec3f, tmax: f32, maxSteps: i32, jit: f32, fine: bool, hullAt: f32, pre: vec4f) -> Ray {
  var col = vec3f(0.0);
  var T = vec3f(1.0);
  var t = 0.03 + jit * select(0.25, 0.0, wetMode == 6.0);
  var steps = vec2f(0.0);
  // the air up to the hull: only its haze to gather, in the strides the march would have taken in the open
  let clear = min(hullAt - 0.01, tmax);
  if (pre.a >= 0.0 && clear > t) {
    col = pre.rgb;
    T = exp(-pre.a * fogRed());
    t = clear;
  }
  for (var i = 0; i < 160; i++) {
    if (t >= clear) { break; }
    let st = min(U.hazeStep * (0.25 + 0.035 * t), clear - t);
    let q = ro + rd * (t + st * 0.5);
    let fg = fogAt(q, false);
    if (F.e1 != 3.0) {
      let Lq = lightAt(q);
      col += T * (1.0 - exp(-fg.w * st)) * Lq.x * tint(Lq);
      T *= exp(-fg.xyz * st);
    }
    t += st;
    steps.x += 1.0;
  }
  var skip = false;
  var crossed = 0;
  var through = 0.0;
  var hit = 0.0;
  var Th = vec3f(0.0);
  var sacT = 0.0;
  var sacI = 0.0;
  var colA = vec3f(0.0);
  for (var i = 0; i < maxSteps; i++) {
    if (t >= tmax) { break; }
    steps.y += 1.0;
    let p = ro + rd * t;
    if (leap > 0.0) {
      if (t > leap - 0.5) { leap = -1.0; }
      else {
        // Out of the hull here (by the hull's own rule, shell.ts, and two cells clear of it)? Then it is open
        // air as far as the hull is next gone into: only its haze to gather, in long strides
        let v = volAt(p);
        let sw = 0.6 * abs(v.w) * U.breathe;
        let push = 1.55 * U.wrinkle;
        if (min(v.x - sw - (push / (1.0 + push / 0.2) + 0.025), max(abs(v.y) - U.skinTh - sw, v.z) - 0.065) > 0.1) {
          let end = min(leap - 0.02, tmax);
          for (var j = 0; j < 40; j++) {
            if (t >= end) { break; }
            let st = min(3.0 * U.hazeStep * (0.25 + 0.035 * t), end - t);
            let q = ro + rd * (t + st * 0.5);
            let fg = fogAt(q, false);
            let Lq = lightAt(q);
            col += T * (1.0 - exp(-fg.w * st)) * Lq.x * tint(Lq);
            T *= exp(-fg.xyz * st);
            t += st;
          }
          leap = -1.0;
          continue;
        }
      }
    }
    let f = fieldAt(p, t * F.pix);
    let eps = 0.0012 + t * F.pix;
    if (f.x < eps) {
      if (F.e1 == 1.0 || F.e1 == 16.0 || wetMode == 3.0) { col += T * vec3f(0.05); }
      else if (U.late > 0.5 && (fine || U.late > 1.5)) {
        // (not shaded here, in the middle of the loop, but by whoever sent the ray, after it: fn lit. The same
        // sums in another place, and a fifth of the frame less for it. U.late 1: the eye's rays; 2: the water's too)
        hit = 1.0;
        Th = T;
      }
      else { col += T * shadeFlesh(p, rd, t, fine); }
      T = vec3f(0.0);
      break;
    }
    var h = f.x;
    if (skip) {
      // going through a skin, and a little way clear of it
      if (f.y > 2.0 * eps + 0.004) { skip = false; h = min(h, f.y); }
      else { h = min(h, max(abs(f.y), select(0.012, max(0.012, 1.5 * eps), U.skinLeap > 1.5))); }
    } else if (f.y < eps) {
      var sk = Skin(vec3f(0.02), vec3f(0.5), 0.6, vec3f(0.0));
      if (F.e1 != 1.0 && F.e1 != 15.0) { sk = shadeSkin(p, rd, t, f.w, fine && crossed == 0); }
      // (The first sac whose skin the ray meets from outside: what lives in there throws its shadow on this
      // skin. Not worked out here, in the loop, but after the march, fn settle: so its glow is kept apart, and
      // what the ray had gathered up to here)
      // (as little kept as will do: how far along that was, and what was gathered before; col starts again
      // from the glow, so all of it after this is what the shadow is on)
      if (U.grubs > 0.5 && sacT == 0.0 && f.w < -0.97 && f.z > 0.0) {
        sacT = t;
        sacI = f.w;
        colA = col + T * (sk.col - sk.glow);
        col = T * sk.glow;
      } else { col += T * sk.col; }
      T *= sk.T;
      skip = true;
      crossed++;
      if (crossed > 5 || max3(T) < 0.004) { T = vec3f(0.0); break; }
      h = min(h, 0.012);
      // Through the skin in one stride (U.skinLeap): it is as thick as it is, so met at this angle the way
      // through is about so long, and there is nothing in it to find. A little short of that, to come out by
      // the small steps as before; and no further than the flesh allows.
      // (2: and the little way clear of it too, which far off, where a pixel is wider than the skin, was most of it;
      // the small steps after are then as wide as a pixel and a half)
      if (U.skinLeap > 0.5) {
        // (the skin is met a pixel's width before its face, eps, and left when 2 eps and 4 mm clear of the other)
        let way = select(0.85 * 2.0 * U.skinTh, 1.05 * (2.0 * U.skinTh + 3.0 * eps + 0.004), U.skinLeap > 1.5);
        through = min(way / max(sk.facing, select(0.3, 0.25, U.skinLeap > 1.5)), max(f.x * U.stepK, 0.0096));
      }
    } else {
      h = min(h, f.y);
    }
    if (COUNT) { if (crossed == 0) { phase.x += 1.0; } else if (skip) { phase.y += 1.0; } else if ((crossed & 1) == 1) { phase.z += 1.0; } else { phase.w += 1.0; } }
    var st = clamp(h * U.stepK, 0.003, (0.25 + 0.035 * t) * select(1.0, 4.0, wetMode == 7.0));
    if (through > 0.0) { st = max(st, through); through = 0.0; }
    let q = p + rd * (st * 0.5);
    let fg = fogAt(q, f.z < -U.skinTh && f.w < 0.0);
    let seg = exp(-fg.xyz * st);
    if (F.e1 != 3.0 && wetMode != 5.0) {
      let Lq = lightAt(q);
      col += T * (1.0 - exp(-fg.w * st)) * Lq.x * tint(Lq);
      T *= seg;
    }
    t += st;
  }
  if (F.e1 == 5.0) { steps.x = select(0.0, steps.y, crossed > 0); } // (the count: the steps of rays that went through a skin)
  return Ray(col, T, t, steps, hit, Th, sacT, sacI, colA);
}

// how far along a ray the first thing is met, flesh or skin, by the march's own steps (for the check)
fn firstMet(ro: vec3f, rd: vec3f, tmax: f32, jit: f32) -> f32 {
  var t = 0.03 + jit * 0.25;
  for (var i = 0; i < 600; i++) {
    if (t >= tmax) { break; }
    let f = fieldAt(ro + rd * t, t * F.pix);
    // (the surface itself: the march stops a pixel's width short of it, which far off is more than the hull's
    // margin, but that is a difference of less than a pixel)
    if (f.x < 0.0012 || f.y < 0.0012) { return t; }
    t += clamp(min(f.x, f.y) * U.stepK, 0.002, 0.25 + 0.035 * t);
  }
  return 1e9;
}
fn waterN(p: vec3f, t: f32) -> vec3f {
  let a = noiseAt(vec3f(p.x, F.time * 2.0 * F.period / 9.0, p.z), 9.0);
  let b = noiseAt(vec3f(p.x, F.time * 3.0 * F.period / 31.0, p.z), 31.0);
  let k = U.ripple * exp(-t / 30.0);
  var lean = vec2f((a.y - 0.5) + (b.y - 0.5) * 0.5, (a.z - 0.5) + (b.z - 0.5) * 0.5) * k;
  if (U.drips > 0.5) {
    // the rings of the drips: one look at their map. Gone where a pixel on the water is as long as a ring is
    // wide (the eye is low, so that is not far off), where they would only glitter
    let near = clamp(2.0 - F.pix * t * t / max(F.ro.y, 0.2) / 0.03, 0.0, 1.0);
    if (near > 0.0) { lean -= ringLean(vec2f((p.x - F.boxMin.x) / F.boxSize.x, p.z / F.period)) * (U.dripWave * near); }
  }
  return normalize(vec3f(lean.x, 1.0, lean.y));
}
// what a place on the water shows: what it mirrors, and what is under it through its murk
// (the counts are made only in a page opened with ?count: kept up in every pixel, they cost)
var<private> eights: f32; // (dbg 37, third: how often the eight cells were read)
var<private> tally2: vec4f; // (dbg 37: a highlight found, a second, a light tried that the nearest cell alone does not see, the strand's share over 0.99)
var<private> tally: vec4f; // (a count, dbg 36: flesh met, on a strand, near enough for the hairs, and how many lights were tried for its highlights)
var<private> phase: vec4f; // (a count, dbg 34: a ray's steps before its first skin, within skins, inside a sac or behind a window, and beyond)
var<private> leap: f32 = -1.0; // how far along the ray being marched the hull is next gone into from open air, if that is known (a mirrored ray)
var<private> wetMode: f32 = 0.0; // (to time the parts of the water's own picture: wetHalf 2 no under, 3 no flesh shading, 4 no mirror, 5 no haze, 6 no jitter, 7 longer steps, 8 no relief on the way, 9 rippled, 10 one in four, 11 without the mirrored hull)
struct Wet { mirror: vec3f, under: vec3f, steps: vec2f, far: f32 } // (far: how far off the mirrored thing is)
// What lives in a sac: a grub, curled low in it under the light. Five places along its back and how thick it
// is at each, round a bow that tightens and slackens: slowly, twice a loop; and with a start each time the
// wave of light has just gone through its sac. It turns once a loop, one way or the other, nods and bobs. All
// in whole turns of the loop, so the loop is as exact as it was. Worked out when a ray gets into a sac and
// seen only as its shadow on the skin (fn grubShade).
struct Grub { p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, p4: vec3f, r: f32 }
fn grubOf(i: u32, near: vec3f) -> Grub {
  let pd = pods[i];
  let rx = pd.c.w;
  let ry = pd.e.x;
  var c = pd.c.xyz;
  c.z += F.period * round((near.z - c.z) / F.period);
  let seed = fract(sin(f32(i) * 12.9898 + 4.1) * 43758.5453);
  let way = select(-1.0, 1.0, seed > 0.5);
  let start = pow(bump(F.beat - U.waves * pd.c.z / F.period - 0.22), 6.0);
  let bow = 3.9 + 0.5 * sin(TAU * (2.0 * F.time + seed)) + 1.4 * start;
  let spin = pd.e.w + way * TAU * F.time + 0.5 * sin(TAU * (3.0 * F.time + 7.0 * seed));
  let nod = 0.25 * sin(TAU * (2.0 * F.time + 3.0 * seed)) - 0.5 * start;
  let rise = -0.42 * ry + 0.04 * ry * sin(TAU * (4.0 * F.time + 5.0 * seed));
  let rho = 1.75 * rx / bow;
  let cs = cos(spin);
  let sn = sin(spin);
  var g: Grub;
  var at: array<vec3f, 5>;
  for (var k = 0; k < 5; k++) {
    // (from the tail, low at one side, round under and up to the head, which hangs over)
    let a = bow * (f32(k) / 4.0 - 0.3) + nod;
    let u = rho * sin(a);
    let v = rho * (1.0 - cos(a));
    let w = 0.12 * rx * sin(1.3 * f32(k) + TAU * seed);
    at[k] = c + vec3f(u * cs - w * sn, rise + v, u * sn + w * cs);
  }
  return Grub(at[0], at[1], at[2], at[3], at[4], rx);
}
fn limb(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
fn smoothMin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
fn grubAt(p: vec3f, g: Grub) -> f32 {
  let k = 0.06 * g.r;
  var d = limb(p, g.p0, g.p1, 0.05 * g.r, 0.1 * g.r);
  d = smoothMin(d, limb(p, g.p1, g.p2, 0.1 * g.r, 0.15 * g.r), k);
  d = smoothMin(d, limb(p, g.p2, g.p3, 0.15 * g.r, 0.14 * g.r), k);
  d = smoothMin(d, limb(p, g.p3, g.p4, 0.14 * g.r, 0.2 * g.r), k);
  return d;
}
// What is seen of it: its shadow on the skin of its sac, as of a hand on a lampshade. A sac's glow is its skin's,
// lit from inside; so where the grub is between a place on the skin and the sac's light, or right behind that
// place as the eye looks, the skin is darker: sharp where the grub is close to the skin, soft where it is far.
// (Only the second is done: the first was most of the cost and a tenth of the look.)
// (for the skin's glow and for all that is seen through it)
// (o: where on the ray to begin, and gone: how far that is from the skin, which is what the softness goes by)
fn shadowOf(g: Grub, o: vec3f, dir: vec3f, far: f32, gone: f32) -> f32 {
  var k = 1.0;
  var s = 0.02;
  for (var j = 0; j < 8; j++) {
    let d = grubAt(o + dir * s, g);
    k = min(k, d / (U.grubSoft * (s + gone) + 0.012));
    if (k < 0.0) { break; }
    s += clamp(d, 0.03, 0.2);
    if (s > far) { break; }
  }
  return smoothstep(0.0, 1.0, k);
}
// (which: the sac's number and 1, as the volume of distances has it for a sac's skin, bake.wgsl)
fn grubShade(which: f32, p: vec3f, rd: vec3f) -> vec3f {
  let i = u32(round((-which - 1.0) * 64.0));
  if (i == 0u || i > arrayLength(&pods)) { return vec3f(1.0); }
  let pd = pods[i - 1u];
  // (first: does the ray go anywhere near where it can be at all? Most of a sac's skin has nothing behind it)
  var mid = pd.c.xyz + vec3f(0.0, 0.45 * pd.c.w - 0.42 * pd.e.x, 0.0);
  mid.z += F.period * round((p.z - mid.z) / F.period);
  let reach = 0.9 * pd.c.w;
  let s0 = max(dot(mid - p, rd), 0.0);
  let miss = length(p + rd * s0 - mid) - reach;
  if (miss > U.grubSoft * (s0 + reach) + 0.012) { return vec3f(1.0); }
  let seen = shadowOf(grubOf(i - 1u, p), p + rd * max(s0 - reach - 0.05, 0.0), rd, min(s0, reach + 0.05) + reach, max(s0 - reach - 0.05, 0.0));
  // (the light that is left is what came through it, or round it by the skin: deep red, not grey)
  return mix(mix(vec3f(1.0), vec3f(0.3, 0.035, 0.012), U.grubDark), vec3f(1.0), seen);
}
// the shadow put on the sac's glow and on all the ray gathered behind that skin, after the march
fn settle(r: Ray, ro: vec3f, rd: vec3f) -> Ray {
  if (U.grubs < 0.5 || r.sacT == 0.0) { return r; }
  let sh = grubShade(r.sacI, ro + rd * r.sacT, rd);
  var o = r;
  o.col = r.colA + r.col * sh;
  o.Th = r.Th * sh;
  o.T = r.T * sh;
  return o;
}
// what a ray gathered, with the flesh it ended on if that was left for after (U.late)
fn lit(r: Ray, ro: vec3f, rd: vec3f, fine: bool) -> vec3f {
  if (r.hit > 0.5) { return r.col + r.Th * shadeFlesh(ro + rd * r.t, rd, r.t, fine); }
  return r.col;
}
fn wetAt(pw: vec3f, rd: vec3f, n: vec3f, jit: f32, hullIn: f32) -> Wet {
  var R = reflect(rd, n);
  R.y = abs(R.y);
  leap = hullIn;
  let o2 = pw + vec3f(0.0, 0.01, 0.0);
  let r2 = settle(march(o2, R, 45.0, select(90, 0, wetMode == 4.0), jit, false, 0.0, vec4f(-1.0)), o2, R);
  let mirror = lit(r2, o2, R, false);
  leap = -1.0;
  let o3 = pw - vec3f(0.0, 0.004, 0.0);
  let d3 = refract(rd, n, 0.75);
  let r3 = march(o3, d3, 2.5, select(28, 0, wetMode == 2.0), 0.0, false, 0.0, vec4f(-1.0));
  let under = lit(r3, o3, d3, false);
  let murk = exp(-U.murk * r3.t * vec3f(0.6, 1.6, 2.6));
  let own = lightAt(pw + vec3f(0.0, 0.15, 0.0)).x * 0.03 * vec3f(0.5, 0.1, 0.05) * C_light();
  return Wet(mirror, under * murk + own * (1.0 - murk), vec2f(r2.steps.y, r3.steps.y), min(r2.t, 45.0));
}
// where in the small picture of the water the image of a place x above it is (old: the answer if it is out of the picture)
fn wetSeen(x: vec3f, old: vec2f) -> vec2f {
  let v = vec3f(x.x, -x.y, x.z) - F.ro;
  let z = dot(v, F.fw);
  if (z < 0.05) { return old; }
  let s = vec2f(dot(v, F.rt) / (z * F.tanFov * F.aspect), -dot(v, F.up) / (z * F.tanFov)) * 0.5 + 0.5;
  if (any(s < vec2f(0.0)) || any(s > vec2f(1.0))) { return old; }
  return s;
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
  let hullAt = select(0.0, textureLoad(hull, vec2i(pos.xy), 0).r, U.hull == 1.0); // (hull 2: drawn and not used, to time the drawing)
  if (F.e1 == 4.0) {
    // a check: is anything met before the hull says so? (red: yes, and how much sooner; green: the hull is known)
    let tE = firstMet(F.ro, rd, min(tW, F.tmax), jit);
    return vec4f(select(0.0, 1.0, hullAt > tE + 0.003), select(0.0, 1.0, hullAt > 0.0), hullAt - tE, hullAt);
  }
  if (F.e1 == 40.0) {
    // The triangles alone, as they are drawn before any ray is sent (shell.wgsl). All that is kept of them is
    // how far off each pixel's is: so that is made a place again, the facet's lean is had from the pixels
    // beside it (flat over a triangle, which is why the triangles show).
    let h = textureLoad(hull, vec2i(pos.xy), 0).r;
    let p = F.ro + rd * h;
    var n = normalize(cross(dpdy(p), dpdx(p)));
    if (dot(n, rd) > 0.0) { n = -n; }
    // (clay under a lamp at the eye, a little coloured by which way it faces, dimmer far off: the scene's own
    // red light on it was tried and showed neither the shapes nor the facets)
    let c = mix(vec3f(0.8), 0.5 + 0.5 * n, 0.3) * (0.12 + 0.88 * max(dot(n, -rd), 0.0)) * (0.55 * exp(-0.045 * h));
    return vec4f(select(vec3f(0.0), c, h > 0.0), h);
  }
  var pre = vec4f(-1.0);
  if (U.hazeVol > 0.5 && hullAt > 0.0) {
    let clear = min(hullAt - 0.01, min(tW, F.tmax));
    pre = textureSampleLevel(hazeVol, sFlat, vec3f(pos.xy / F.res, (hazeSlice(clear) + 0.5) / f32(textureDimensions(hazeVol).z)), 0.0);
  }
  if (F.e1 == 20.0) { return vec4f(max(pre.rgb, vec3f(0.0)), 1.0); } // (no march at all: what the rest of a frame costs)
  let r1 = settle(march(F.ro, rd, min(tW, F.tmax), i32(F.e2), jit, true, hullAt, pre), F.ro, rd);
  if (F.e1 == 36.0) { return tally / 64.0; }
  if (F.e1 == 37.0) { return vec4f(tally2.xy, eights, tally2.w) / 64.0; }
  if (F.e1 == 34.0) { return select(vec4f(0.0), phase, phase.y > 0.0) / 64.0; }
  if (F.e1 == 35.0) { return vec4f(select(0.0, 1.0, phase.y > 0.0), select(0.0, 1.0, phase.w > 0.0), select(phase.x, 0.0, phase.y > 0.0), 0.0) / 64.0; } // (the share of rays through a skin, through two, and the steps of the rest)
  var col = lit(r1, F.ro, rd, true);
  var count = vec4f(r1.steps, 0.0, 0.0);
  if (F.e1 != 2.0 && tW < F.tmax && r1.t >= tW && max3(r1.T) > 0.003) {
    let pw = F.ro + rd * tW;
    let n = waterN(pw, tW);
    let fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    // From the small picture made before this one (U.wetHalf), where that has an answer. It is of still water:
    // a ripple turns the mirrored ray, which then meets the place a little to one side of what still water shows
    // here, and that place is somewhere else in the small picture: where its image in the water would be seen
    // from the eye. How far along the ray the place is, the small picture says too (looked up twice, since the
    // first answer is for the still ray). So the ripples are as sharp as the picture, and only what they mirror
    // is drawn small.
    var w: Wet;
    var known = false;
    if (U.wetHalf > 0.5) {
      let own = pos.xy / F.res;
      let a0 = textureSampleLevel(wetA, sFlat, own, 0.0);
      if (a0.a > 0.3) {
        let b0 = textureSampleLevel(wetB, sFlat, own, 0.0);
        var R = reflect(rd, n);
        R.y = abs(R.y);
        var at = wetSeen(pw + R * (b0.a / a0.a), own);
        let b1 = textureSampleLevel(wetB, sFlat, at, 0.0);
        let a1 = textureSampleLevel(wetA, sFlat, at, 0.0);
        if (a1.a > 0.3) { at = wetSeen(pw + R * (b1.a / a1.a), at); }
        var a = textureSampleLevel(wetA, sFlat, at, 0.0);
        // (nothing known there, flesh in front of it: what was found on the way, or what still water shows here)
        if (a.a < 0.3) { a = select(a0, a1, a1.a > 0.3); }
        w = Wet(a.rgb / a.a, b0.rgb / a0.a, vec2f(0.0), 0.0);
        known = true;
      }
    }
    // (31, 32: the water worked out for one pixel in four, or in sixteen, and the rest left dark: how its cost goes with how many)
    let q = vec2u(pos.xy);
    if ((F.e1 == 31.0 && ((q.x | q.y) & 1u) != 0u) || (F.e1 == 32.0 && ((q.x | q.y) & 3u) != 0u)) { known = true; w = Wet(vec3f(0.0), vec3f(0.0), vec2f(0.0), 0.0); }
    if (!known) { w = wetAt(pw, rd, n, jit, -1.0); }
    col += r1.T * (fres * w.mirror + (1.0 - fres) * w.under);
    count.z = w.steps.x;
    count.w = select(w.steps.y, 0.0, F.e1 == 5.0);
  }
  if (F.e1 == 33.0) { return vec4f(textureSampleLevel(wetA, sFlat, pos.xy / F.res, 0.0).rgb, 0.0) / 64.0; }
  if (F.e1 == 30.0) {
    // (a count, in 64ths: the share of the picture that shows water, the share where the water's own picture has
    // no answer for it and it is worked out here, and the share with any water that way)
    let shows = tW < F.tmax && r1.t >= tW && max3(r1.T) > 0.003;
    let has = textureSampleLevel(wetA, sFlat, pos.xy / F.res, 0.0).a > 0.3;
    return vec4f(select(0.0, 1.0, shows), select(0.0, 1.0, shows && !has), select(0.0, 1.0, tW < F.tmax), 0.0);
  }
  // (one bad number would be spread over half the picture by the glow)
  col = select(vec3f(0.0), min(col, vec3f(80.0)), col == col);
  if (F.e1 == 5.0) { return vec4f(count.xyz, select(0.0, 64.0, count.x > 0.0)) / 64.0; } // (w: the share of rays through a skin)
  return vec4f(col, r1.t);
}

// The water's mirror and what is under it, at half the size each way (U.wetDown: or a third, a quarter): a quarter of the rays. Of still water:
// the ripples are put in by the picture, which looks here for what each of its rippled rays meets (fn fs).
// A ray of this picture goes between pixels of the big one.
// a: 1 where the ray comes to the water (0: something is in the way, or there is no water that way; the picture
// then works its own out, as it does at the edges, where it finds less than a third of an answer).
struct WetOut { @location(0) mirror: vec4f, @location(1) under: vec4f }
@fragment
fn fsWater(@builtin(position) pos: vec4f) -> WetOut {
  let none = WetOut(vec4f(0.0), vec4f(0.0));
  // (this picture covers the big one's whole face, as the mirrored hull does, whatever their sizes divide to)
  let face = pos.xy / vec2f(textureDimensions(hullM));
  let full = face * F.res;
  let uv = (face * 2.0 - 1.0) * vec2f(F.aspect, -1.0) * F.tanFov;
  let rd = normalize(F.fw + F.rt * uv.x + F.up * uv.y);
  if (U.water < 0.5 || rd.y > -1e-4 || F.e1 == 26.0) { return none; } // (26: nothing of it, 25: only the look for flesh in the way, 27: all the water that way)
  let tW = -F.ro.y / rd.y;
  if (tW >= F.tmax) { return none; }
  // is there flesh in the way: from the hull (the nearest of the four pixels'), by the flesh alone
  var hullAt = 1e9;
  let lim = vec2i(textureDimensions(hull)) - 1;
  for (var k = 0; k < 4; k++) {
    hullAt = min(hullAt, textureLoad(hull, clamp(vec2i(full) - vec2i(k & 1, k >> 1), vec2i(0), lim), 0).r);
  }
  var t = max(0.03, select(0.0, hullAt * 0.98 - 0.03, U.hull == 1.0));
  for (var i = 0; i < 240; i++) {
    if (t >= tW) { break; }
    let f = fieldAt(F.ro + rd * t, t * F.pix);
    if (f.x < 0.0012 + t * F.pix && F.e1 != 27.0) { return none; }
    t += clamp(f.x * U.stepK, 0.003, 0.25 + 0.035 * t);
  }
  if (F.e1 == 25.0) { return none; }
  let pw = F.ro + rd * tW;
  wetMode = U.wetHalf;
  // (9: with the ripples, as the picture did it; 10: one pixel in four of this picture)
  let hq = vec2u(pos.xy);
  if (wetMode == 10.0 && ((hq.x | hq.y) & 1u) != 0u) { return none; }
  // where the mirrored ray next goes into the hull: as far beyond the water as the mirrored hull is beyond
  // the eye, less the way to the water. No hull that way: open air as far as the hull is drawn at all.
  var hullIn = -1.0;
  if (U.hull == 1.0 && wetMode != 9.0 && wetMode != 11.0 && wetMode != 13.0) {
    let dM = textureLoad(hullM, vec2i(pos.xy), 0).r;
    hullIn = select(dM - tW, min(45.0, (F.ro.z + 66.0 - pw.z) / max(rd.z, 0.05)), dM == 0.0);
  }
  let w = wetAt(pw, rd, select(vec3f(0.0, 1.0, 0.0), waterN(pw, tW), wetMode == 9.0), ign(pos.xy), hullIn);
  if (wetMode >= 12.0) { return WetOut(vec4f(w.steps, 1.0, 1.0), vec4f(0.0)); } // (12, 13: its steps, with the mirrored hull and without; dbg 33 in the picture reads them)
  let m = select(vec3f(0.0), min(w.mirror, vec3f(80.0)), w.mirror == w.mirror);
  let u = select(vec3f(0.0), min(w.under, vec3f(80.0)), w.under == w.under);
  return WetOut(vec4f(m, 1.0), vec4f(u, w.far));
}
