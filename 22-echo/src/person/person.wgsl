// Echo, the story with a person (a rigged mesh, see ../person/model.ts) in a lighter room: a room of eight arched glasses. The six round the sides are mirrors, each showing the room late
// by its own delay. The two the story is about, in front of him (z = a) and behind (z = -a), are not mirrors at all:
// through them is the next room, which is this one a whole loop of the story late (or, behind, a loop early). It
// looks like a mirror because of how his past is written (see figure.ts). So a ray that meets one of those goes
// straight on, moved back into this room by 2a and its time moved by a loop; a ray that meets a side mirror
// bounces and drops that mirror's delay. Everything is looked up in a table of the room over its time W.
// Traced exactly: capsules, spheres, planes; no marching.

struct Uni {
  view: vec4f, // width, height, time W of the eye, loop T
  eye: vec4f,
  right: vec4f, // half the width of the view
  up: vec4f, // half its height
  fore: vec4f,
  delayA: vec4f, // seconds each side mirror is late, 0..3 (0 is the glass in front, unused)
  delayB: vec4f, // 4..7 (4 is the glass behind, unused)
  room: vec4f, // apothem, side mirror tint, ceiling height, bounces
  arch: vec4f, // glass half width, height where the arch starts, frame width, tint of the two glasses
  light: vec4f, // ball power, sky power, ambient, floor polish
  ballTone: vec4f, // rgb, glow of the ball itself
  skyTone: vec4f, // rgb, radius of the skylight
  body: vec4f, // body colour, sheen
  misc: vec4f, // frame, samples a side, how deep the rings on the glass, bronze
  table: vec4f, // W of its first pose, poses a second, below this W it repeats, every this long
  print: vec4f, // how white a palm print is, how long it takes to fade, how big, light through the glass
  wave: vec4f, // how fast the rings run out, their wavelength, how long they last, how wide a ring is
  events: array<vec4f, 12>, // on the glass in front, in its own time: x, y, when, kind (1 a palm, 2 a ripple, 0 none)
  holds: array<vec4f, 12>, // how long a palm stays, how strong a ripple
  stone: vec4f, // walls rgb, how bright the ceiling is
  marbleA: vec4f, // the floor: ground rgb, how much its veins show
  marbleB: vec4f, // its veins rgb, how fine
  mesh: vec4f, // pieces, use the mesh (1) or the mannequin (0), sheen, how deep a reflection still gets the mesh
  skinned: vec4f, // corners, nodes, skinned up close (1) or rigid pieces everywhere (0), how much of a ball's light the floor sends back up
  dark: vec4f, // how much the walls are veined, how golden (metal) the veins are, the skylight's shaft, how much the skylight keeps to its shaft
  metal: vec4f, // the frames' gold rgb, how much they mirror
  shine: vec4f, // how much the walls mirror, how dusty the shaft, how streaked, how hazy the air is for the balls' light
};
@group(0) @binding(0) var<uniform> u: Uni;
@group(0) @binding(1) var<storage, read> poses: array<vec4f>;
@group(0) @binding(2) var<storage, read> mats: array<vec4f>; // each pose: 22 bones x 3 rows, world to rest
@group(0) @binding(3) var<storage, read> nodes: array<vec4f>;
@group(0) @binding(4) var<storage, read> tris: array<vec4f>;
@group(0) @binding(5) var<storage, read> attrs: array<vec4f>;
@group(0) @binding(6) var<storage, read> pieces: array<vec4u>; // bone, root node, triangles
@group(0) @binding(7) var skin: texture_2d_array<f32>;
@group(0) @binding(8) var smp: sampler;
// the mesh skinned at the eye's time and through each glass once (skin.wgsl): corners, BVH boxes, triangles
@group(0) @binding(9) var<storage, read> posed: array<vec4f>;
@group(0) @binding(10) var<storage, read> sboxes: array<vec4f>;
@group(0) @binding(11) var<storage, read> stris: array<vec4u>;
// the marble's veins (veins.wgsl): broad and fine, the floor's, and each wall's
@group(0) @binding(12) var floorVeins: texture_2d<f32>;
@group(0) @binding(13) var wallVeins: texture_2d_array<f32>;
const BONES = 22u; // the bones with rigid pieces (the major ones)
const STRIDE = 52u; // bones a pose has in mats (the fingers after them, for skin.wgsl)

const CAPS = 19u;
const BALL = 17u; // two balls
const PI = 3.14159265;

struct Cap {
  a: vec3f,
  b: vec3f,
  r: f32,
  glow: f32,
};
// (the capsules are read from the table where they are used, at the moment the ray is at: every pixel of a group
// reads the same few, so that is nearly free, where a copy of them all in each pixel's own memory was not)
var<private> wanted: f32 = 0.0;
var<private> coreTime: f32 = -1e9;
var<private> capAt: vec2u; // the two table moments about the ray's time, and how far between
var<private> capM: f32;

fn tableAt(time: f32, n: u32) -> f32 {
  var w = time;
  let P = u.table.w;
  let low = u.table.z - P;
  if (w < u.table.z) { w = low + (w - low) - P * floor((w - low) / P); }
  return clamp((w - u.table.x) * u.table.y, 0.0, f32(n - 1u) - 0.001);
}
fn readCap(k: u32, time: f32) -> Cap {
  let n = arrayLength(&poses) / (CAPS * 2u);
  let f = tableAt(time, n);
  let i0 = u32(f);
  let i1 = min(i0 + 1u, n - 1u);
  var m = f - f32(i0);
  let a0 = poses[(i0 * CAPS + k) * 2u];
  let a1 = poses[(i1 * CAPS + k) * 2u];
  if (k >= BALL && min(a0.w, a1.w) < 1e-4) { m = select(0.0, 1.0, m > 0.5); }
  let a = mix(a0, a1, m);
  let b = mix(poses[(i0 * CAPS + k) * 2u + 1u], poses[(i1 * CAPS + k) * 2u + 1u], m);
  return Cap(a.xyz, b.xyz, a.w, b.w);
}
// capsule k at the ray's time (see loadPose)
fn cap(k: u32) -> Cap {
  let i0 = capAt.x;
  let i1 = capAt.y;
  var m = capM;
  let a0 = poses[(i0 * CAPS + k) * 2u];
  let a1 = poses[(i1 * CAPS + k) * 2u];
  if (k >= BALL && min(a0.w, a1.w) < 1e-4) { m = select(0.0, 1.0, m > 0.5); }
  let a = mix(a0, a1, m);
  let b = mix(poses[(i0 * CAPS + k) * 2u + 1u], poses[(i1 * CAPS + k) * 2u + 1u], m);
  return Cap(a.xyz, b.xyz, a.w, b.w);
}
fn loadPose(time: f32) {
  wanted = time;
  if (coreTime == time) { return; }
  coreTime = time;
  let n = arrayLength(&poses) / (CAPS * 2u);
  let f = tableAt(time, n);
  capAt = vec2u(u32(f), min(u32(f) + 1u, n - 1u));
  capM = f - floor(f);
}
// the balls in the rooms through the two glasses, as they are seen from here: j 0, 1 the room in front (a loop
// late), 2, 3 the one behind
fn beyond(j: u32) -> Cap {
  let back = j >= 2u;
  var c = readCap(BALL + (j & 1u), wanted + select(-u.view.w, u.view.w, back));
  c.a += vec3f(0.0, 0.0, select(2.0, -2.0, back) * u.room.x);
  return c;
}
// the mesh's bones at the time the ray is at (read where used, as the capsules are)
var<private> boneTime: f32 = -1e9;
var<private> boneAt: vec2u;
var<private> boneM: f32;
fn bone(k: u32) -> vec4f {
  return mix(mats[boneAt.x * STRIDE * 3u + k], mats[boneAt.y * STRIDE * 3u + k], boneM);
}
fn loadMesh() {
  if (boneTime == wanted) { return; }
  boneTime = wanted;
  let n = arrayLength(&mats) / (STRIDE * 3u);
  let f = tableAt(wanted, n);
  let i0 = u32(f);
  let i1 = min(i0 + 1u, n - 1u);
  var m = f - f32(i0);
  // the past is mirrored, the present not: never blend across (it would squash him flat)
  let a0 = mats[i0 * STRIDE * 3u];
  let a1 = mats[i0 * STRIDE * 3u + 1u];
  let a2 = mats[i0 * STRIDE * 3u + 2u];
  let b0 = mats[i1 * STRIDE * 3u];
  let b1 = mats[i1 * STRIDE * 3u + 1u];
  let b2 = mats[i1 * STRIDE * 3u + 2u];
  if (dot(a0.xyz, cross(a1.xyz, a2.xyz)) * dot(b0.xyz, cross(b1.xyz, b2.xyz)) < 0.0) { m = select(0.0, 1.0, m > 0.5); }
  boneAt = vec2u(i0, i1);
  boneM = m;
}

fn bodyMid() -> vec3f {
  let c = cap(4u);
  return c.a * 0.5 + c.b * 0.5 + vec3f(0.0, -0.1, 0.0);
}

// ---- exact hits

fn sphereHit(ro: vec3f, rd: vec3f, c: vec3f, r: f32) -> f32 {
  let oc = ro - c;
  let b = dot(oc, rd);
  let h = b * b - (dot(oc, oc) - r * r);
  if (h < 0.0) { return -1.0; }
  return -b - sqrt(h);
}
// (Inigo Quilez's)
fn capsuleHit(ro: vec3f, rd: vec3f, pa: vec3f, pb: vec3f, r: f32) -> f32 {
  let ba = pb - pa;
  let baba = dot(ba, ba);
  if (baba < 1e-8) { return sphereHit(ro, rd, pa, r); }
  let oa = ro - pa;
  let bard = dot(ba, rd);
  let baoa = dot(ba, oa);
  let rdoa = dot(rd, oa);
  let oaoa = dot(oa, oa);
  let a = max(baba - bard * bard, 1e-9);
  let b = baba * rdoa - baoa * bard;
  let c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (h < 0.0) { return -1.0; }
  let t = (-b - sqrt(h)) / a;
  let y = baoa + t * bard;
  if (y > 0.0 && y < baba) { return t; }
  return sphereHit(ro, rd, select(pb, pa, y <= 0.0), r);
}
fn capsuleNormal(p: vec3f, c: Cap) -> vec3f {
  let ba = c.b - c.a;
  let h = clamp(dot(p - c.a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return normalize(p - c.a - ba * h);
}

// a ray against the mesh, piece by piece, each in its bone's rest frame: (t, triangle, u, v), and which piece
var<private> hitPiece: u32 = 0u;
fn boxHit(o: vec3f, inv: vec3f, lo: vec3f, hi: vec3f, tmax: f32) -> bool {
  let a = (lo - o) * inv;
  let b = (hi - o) * inv;
  let t0 = max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z));
  let t1 = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));
  return t1 >= max(t0, 0.0) && t0 < tmax;
}
// where a ray enters a box (1e30: it misses, or only beyond tmax)
fn boxT(o: vec3f, inv: vec3f, lo: vec3f, hi: vec3f, tmax: f32) -> f32 {
  let a = (lo - o) * inv;
  let b = (hi - o) * inv;
  let t0 = max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z));
  let t1 = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));
  return select(1e30, max(t0, 0.0), t1 >= max(t0, 0.0) && t0 < tmax);
}
fn meshHit(ro: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  var best = vec4f(tmax, -1.0, 0.0, 0.0);
  var stack: array<u32, 32>;
  let count = u32(u.mesh.x);
  for (var pi = 0u; pi < count; pi++) {
    let pc = pieces[pi];
    let b = pc.x * 3u;
    let r0 = bone(b);
    let r1 = bone(b + 1u);
    let r2 = bone(b + 2u);
    let o = vec3f(dot(r0.xyz, ro) + r0.w, dot(r1.xyz, ro) + r1.w, dot(r2.xyz, ro) + r2.w);
    let d = vec3f(dot(r0.xyz, rd), dot(r1.xyz, rd), dot(r2.xyz, rd));
    let inv = 1.0 / select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
    var sp = 1u;
    stack[0] = pc.y;
    while (sp > 0u) {
      sp--;
      let ni = stack[sp];
      let n0 = nodes[ni * 2u];
      let n1 = nodes[ni * 2u + 1u];
      if (!boxHit(o, inv, n0.xyz, n1.xyz, best.x)) { continue; }
      let a = bitcast<u32>(n0.w);
      let c = bitcast<u32>(n1.w);
      if ((c & 0x80000000u) != 0u) {
        let k = c & 0x7fffffffu;
        for (var j = a; j < a + k; j++) {
          let v0 = tris[j * 3u].xyz;
          let e1 = tris[j * 3u + 1u].xyz;
          let e2 = tris[j * 3u + 2u].xyz;
          let pv = cross(d, e2);
          let det = dot(e1, pv);
          if (abs(det) < 1e-14) { continue; }
          let id = 1.0 / det;
          let tv = o - v0;
          let uu = dot(tv, pv) * id;
          if (uu < 0.0 || uu > 1.0) { continue; }
          let qv = cross(tv, e1);
          let vv = dot(d, qv) * id;
          if (vv < 0.0 || uu + vv > 1.0) { continue; }
          let t = dot(e2, qv) * id;
          if (t > 1e-4 && t < best.x) {
            best = vec4f(t, f32(j), uu, vv);
            hitPiece = pc.x;
          }
        }
      } else if (sp < 31u) {
        stack[sp] = a;
        stack[sp + 1u] = c;
        sp += 2u;
      }
    }
  }
  return best;
}
// a ray against the skinned mesh of a slot (in the world as it is: no frames to move into)
var<private> hitSlot: i32 = -1;
fn skinHit(ro: vec3f, rd: vec3f, tmax: f32, slot: u32) -> vec4f {
  var best = vec4f(tmax, -1.0, 0.0, 0.0);
  // nearer child first, the other kept for after (and dropped if by then something nearer was hit)
  var stack: array<u32, 24>;
  let inv = 1.0 / select(rd, vec3f(1e-12), abs(rd) < vec3f(1e-12));
  let nb = slot * u32(u.skinned.y);
  let vb = slot * u32(u.skinned.x);
  if (boxT(ro, inv, sboxes[nb * 2u].xyz, sboxes[nb * 2u + 1u].xyz, best.x) > 1e29) { return best; }
  var sp = 0u;
  var ni = 0u;
  loop {
    let n0 = sboxes[(nb + ni) * 2u];
    let n1 = sboxes[(nb + ni) * 2u + 1u];
    let a = bitcast<u32>(n0.w);
    let c = bitcast<u32>(n1.w);
    var next = 0xffffffffu;
    if ((c & 0x80000000u) != 0u) {
      for (var j = a; j < a + (c & 0x7fffffffu); j++) {
        let tr = stris[j];
        let v0 = posed[(vb + tr.x) * 2u].xyz;
        let e1 = posed[(vb + tr.y) * 2u].xyz - v0;
        let e2 = posed[(vb + tr.z) * 2u].xyz - v0;
        let pv = cross(rd, e2);
        let det = dot(e1, pv);
        if (abs(det) < 1e-14) { continue; }
        let id = 1.0 / det;
        let tv = ro - v0;
        let uu = dot(tv, pv) * id;
        if (uu < 0.0 || uu > 1.0) { continue; }
        let qv = cross(tv, e1);
        let vv = dot(rd, qv) * id;
        if (vv < 0.0 || uu + vv > 1.0) { continue; }
        let t = dot(e2, qv) * id;
        if (t > 1e-4 && t < best.x) { best = vec4f(t, f32(j), uu, vv); }
      }
    } else {
      let ta = boxT(ro, inv, sboxes[(nb + a) * 2u].xyz, sboxes[(nb + a) * 2u + 1u].xyz, best.x);
      let tc = boxT(ro, inv, sboxes[(nb + c) * 2u].xyz, sboxes[(nb + c) * 2u + 1u].xyz, best.x);
      if (ta < 1e29 && tc < 1e29) {
        if (sp < 24u) {
          stack[sp] = select(a, c, ta <= tc);
          sp++;
        }
        next = select(c, a, ta <= tc);
      } else if (ta < 1e29) {
        next = a;
      } else if (tc < 1e29) {
        next = c;
      }
    }
    if (next == 0xffffffffu) {
      loop {
        if (sp == 0u) { break; }
        sp--;
        let k = stack[sp];
        if (boxT(ro, inv, sboxes[(nb + k) * 2u].xyz, sboxes[(nb + k) * 2u + 1u].xyz, best.x) < 1e29) {
          next = k;
          break;
        }
      }
      if (next == 0xffffffffu) { break; }
    }
    ni = next;
  }
  return best;
}

// a smoothed normal made to face the eye: on the side of the triangle the ray came from (so the inside of a sleeve
// or collar is lit as an inside), then, where it still leans away (a silhouette, where smoothing bends it past the
// edge), tipped just enough toward the eye; turned about wholesale, it caught lights from behind him (white specks)
fn facing(n0: vec3f, ng0: vec3f, rd: vec3f) -> vec3f {
  let ng = select(ng0, -ng0, dot(ng0, rd) > 0.0);
  var n = select(n0, -n0, dot(n0, ng) < 0.0);
  let d = dot(n, -rd);
  if (d < 0.15) { n = normalize(n - rd * (0.15 - d)); }
  return n;
}
// the surface of the mesh where it was hit: normal (world) and colour
fn meshSurface(h: vec4f, rd: vec3f, lod: f32) -> array<vec3f, 2> {
  let j = u32(h.y);
  if (hitSlot >= 0) {
    let tr = stris[j];
    let vb = u32(hitSlot) * u32(u.skinned.x);
    let w = vec3f(1.0 - h.z - h.w, h.z, h.w);
    let p0 = posed[(vb + tr.x) * 2u];
    let p1 = posed[(vb + tr.y) * 2u];
    let p2 = posed[(vb + tr.z) * 2u];
    let q0 = posed[(vb + tr.x) * 2u + 1u];
    let q1 = posed[(vb + tr.y) * 2u + 1u];
    let q2 = posed[(vb + tr.z) * 2u + 1u];
    let n = facing(normalize(q0.xyz * w.x + q1.xyz * w.y + q2.xyz * w.z), normalize(cross(p1.xyz - p0.xyz, p2.xyz - p0.xyz)), rd);
    let uv = vec2f(p0.w * w.x + p1.w * w.y + p2.w * w.z, q0.w * w.x + q1.w * w.y + q2.w * w.z);
    let col = textureSampleLevel(skin, smp, fract(uv), i32(tr.w), lod).rgb;
    return array<vec3f, 2>(n, col);
  }
  let a0 = attrs[j * 4u];
  let a1 = attrs[j * 4u + 1u];
  let a2 = attrs[j * 4u + 2u];
  let a3 = attrs[j * 4u + 3u];
  let w = vec3f(1.0 - h.z - h.w, h.z, h.w);
  let nl = a0.xyz * w.x + a1.xyz * w.y + a2.xyz * w.z;
  let b = hitPiece * 3u;
  let r0 = bone(b).xyz;
  let r1 = bone(b + 1u).xyz;
  let r2 = bone(b + 2u).xyz;
  let e1 = tris[j * 3u + 1u].xyz;
  let e2 = tris[j * 3u + 2u].xyz;
  let ng = cross(r0 * e1.x + r1 * e1.y + r2 * e1.z, r0 * e2.x + r1 * e2.y + r2 * e2.z);
  let n = facing(normalize(r0 * nl.x + r1 * nl.y + r2 * nl.z), normalize(ng), rd);
  let uv = vec2f(a0.w * w.x + a1.w * w.y + a2.w * w.z, a3.x * w.x + a3.y * w.y + a3.z * w.z);
  let col = textureSampleLevel(skin, smp, fract(uv), i32(a3.w), lod).rgb;
  return array<vec3f, 2>(n, col);
}

// the nearest of the figure and the balls before tmax: (t, which); 100 the mesh
var<private> meshAt: vec4f;
var<private> deep: i32 = 0; // how many glasses the ray has been through or off
var<private> firstGlass: i32 = 0; // the first of them
fn figureHit(ro: vec3f, rd: vec3f, tmax: f32) -> vec2f {
  var best = vec2f(tmax, -1.0);
  for (var k = BALL; k < CAPS; k++) {
    let c = cap(k);
    if (c.r < 1e-3) { continue; }
    let tb = sphereHit(ro, rd, c.a, c.r);
    if (tb > 1e-4 && tb < best.x) { best = vec2f(tb, f32(k)); }
  }
  let oc = ro - bodyMid();
  let b = dot(oc, rd);
  if (b * b - (dot(oc, oc) - 1.3 * 1.3) < 0.0 || -b + 1.3 < 0.0) { return best; }
  if (u.mesh.y > 0.5 && f32(deep) <= u.mesh.w) {
    // up close (as it is, or through one glass) it is skinned; deeper in, rigid pieces
    if (u.skinned.z > 0.5 && deep <= 1) {
      let slot = select(0u, u32(1 + firstGlass), deep == 1);
      let h = skinHit(ro, rd, best.x, slot);
      if (h.y >= 0.0) {
        meshAt = h;
        hitSlot = i32(slot);
        best = vec2f(h.x, 100.0);
      }
      return best;
    }
    hitSlot = -1;
    loadMesh();
    let h = meshHit(ro, rd, best.x);
    if (h.y >= 0.0) {
      meshAt = h;
      best = vec2f(h.x, 100.0);
    }
    return best;
  }
  for (var k = 0u; k < BALL; k++) {
    let c = cap(k);
    let t = capsuleHit(ro, rd, c.a, c.b, c.r);
    if (t > 1e-4 && t < best.x) { best = vec2f(t, f32(k)); }
  }
  return best;
}

// ---- light

// closest points of two segments: returns (distance, how far along the first)
fn segments(p0: vec3f, p1: vec3f, q0: vec3f, q1: vec3f) -> vec2f {
  let d1 = p1 - p0;
  let d2 = q1 - q0;
  let r = p0 - q0;
  let a = dot(d1, d1);
  let e = dot(d2, d2);
  let f = dot(d2, r);
  var s = 0.0;
  var t = 0.0;
  if (e < 1e-8) {
    s = clamp(-dot(d1, r) / a, 0.0, 1.0);
  } else {
    let c = dot(d1, r);
    let b = dot(d1, d2);
    let den = a * e - b * b;
    if (den > 1e-8) { s = clamp((b * f - c * e) / den, 0.0, 1.0); }
    t = (b * s + f) / e;
    if (t < 0.0) {
      t = 0.0;
      s = clamp(-c / a, 0.0, 1.0);
    } else if (t > 1.0) {
      t = 1.0;
      s = clamp((b - c) / a, 0.0, 1.0);
    }
  }
  return vec2f(length(p0 + d1 * s - q0 - d2 * t), s);
}
// how much of a round light of radius lr at l the body lets through to p
// (which capsules: all of him; or, for the shaft's soft shadow, the trunk, head and legs without the thin arms)
const ALL_OF_HIM = 0x1ffffu;
const TRUNK_AND_LEGS = 0xd81fu;
fn shadow(p: vec3f, l: vec3f, lr: f32) -> f32 {
  return shadowOf(p, l, lr, ALL_OF_HIM);
}
// (none far in through the glasses, where he is small, nor in what a gold frame or polished wall shows)
var<private> glossy = false;
// (shading his own skin: a capsule round the point is the stand-in for that very surface, and is left out; the trunk's,
// round joints that lie near his back, stands out of the shirt there and laid a dark band down it)
var<private> onBody = false;
// (a print on the glass is mist, lit from all round: his body passing between it and a ball does not shadow it, or it
// goes bright and dim as he walks away)
var<private> misty = false;
fn ownCap(p: vec3f, c: Cap) -> bool {
  if (!onBody) { return false; }
  let ba = c.b - c.a;
  let h = clamp(dot(p - c.a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(c.a + ba * h - p) < c.r + 0.02;
}
fn shadowOf(p: vec3f, l: vec3f, lr: f32, which: u32) -> f32 {
  if (deep >= 4 || glossy || misty) { return 1.0; }
  let D = length(l - p);
  // nowhere near the body: the whole light
  let m = bodyMid();
  let along = clamp(dot(m - p, l - p) / (D * D), 0.0, 1.0);
  if (length(p + (l - p) * along - m) > 1.3 + lr * along) { return 1.0; }
  var lit = 1.0;
  for (var k = 0u; k < BALL; k++) {
    if (((which >> k) & 1u) == 0u) { continue; }
    let c = cap(k);
    if (ownCap(p, c)) { continue; }
    let q = segments(p, l, c.a, c.b);
    let s = q.y * D;
    let wide = lr * s / D + 0.004;
    lit = min(lit, clamp(0.5 + (q.x - c.r) / (2.0 * wide), 0.0, 1.0));
  }
  return lit * lit * (3.0 - 2.0 * lit);
}
// how much of the sky the body hides from p (spheres seen from p)
fn hidden(p: vec3f, n: vec3f) -> f32 {
  var ao = 1.0;
  if (deep >= 4 || glossy || length(p - bodyMid()) > 2.6) { return 1.0; }
  for (var k = 0u; k < BALL; k++) {
    let c = cap(k);
    if (ownCap(p, c)) { continue; }
    let ba = c.b - c.a;
    let h = clamp(dot(p - c.a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
    let d = c.a + ba * h - p;
    let l = length(d);
    let o = max(dot(n, d / l), 0.0) * (c.r * c.r) / (l * l);
    ao *= 1.0 - clamp(o * 1.4, 0.0, 1.0);
  }
  return ao;
}

fn skyAt() -> vec3f {
  return vec3f(0.0, u.room.z, 0.0);
}
fn halfSide() -> f32 {
  return u.room.x * tan(PI / 8.0);
}
// the arch in a panel's own plane: < 0 inside the glass
fn archDist(x: f32, y: f32) -> f32 {
  let hw = u.arch.x;
  let hs = u.arch.y;
  let foot = 0.18;
  if (y < hs) { return max(abs(x) - hw, foot - y); }
  return length(vec2f(x, y - hs)) - hw;
}
fn archGrad(x: f32, y: f32) -> vec2f {
  let e = 0.002;
  return normalize(vec2f(archDist(x + e, y) - archDist(x - e, y), archDist(x, y + e) - archDist(x, y - e)) + 1e-6);
}

// does light from l reach p through the glass at z = side * a (in its arch)?
fn throughGlass(p: vec3f, l: vec3f, side: f32) -> bool {
  let z = side * u.room.x;
  // (a point on the glass itself, a print: where it is; the division would flip from pixel to pixel)
  var q = p;
  if (abs(z - p.z) > 1e-3) {
    let s = (z - p.z) / (l.z - p.z);
    if (s < 0.0 || s > 1.0) { return false; }
    q = p + (l - p) * s;
  }
  return archDist(q.x, q.y) < 0.0 && halfSide() - abs(q.x) > u.arch.z;
}
// a ball is a round light, not a point: close to it, it is wide in the sky of a surface, so its light comes round a
// curve (the cosine over a sphere of angular radius asin(s): Karis' fit), and it falls off as a ball's does, only a
// little softened (it is a glow, not a hard sphere)
const BALL_SOFT = 0.12;
const MESH_BALL = 0.4; // (the ball's light on him, of what it gives the room: a white shirt next to it would be far past white)
var<private> ballScale = 1.0;
fn ballLight(p: vec3f, n: vec3f, view: vec3f, gloss: f32, spec: f32, c: Cap, k: f32, shaded: bool) -> vec3f {
  let lv = c.a - p;
  let d2 = max(dot(lv, lv), 0.01);
  let l = lv * inverseSqrt(d2);
  let ball = u.ballTone.rgb * u.light.x * c.glow * k * ballScale / (d2 + BALL_SOFT) * select(1.0, shadow(p, c.a, c.r), shaded);
  let s = min(c.r * inverseSqrt(d2), 0.95);
  let nl = dot(n, l);
  let wide = select(select(0.0, (nl + s) * (nl + s) / (4.0 * s), nl > -s), nl, nl >= s);
  let hb = normalize(l + view);
  return ball * (wide + spec * pow(max(dot(n, hb), 0.0), gloss) * (gloss + 8.0) / 25.0);
}
// the light of the balls (here, and through the glasses) and of the skylight on a surface
fn lights(p: vec3f, n: vec3f, view: vec3f, gloss: f32, spec: f32) -> vec3f {
  var col = vec3f(0.0);
  for (var k = BALL; k < CAPS; k++) {
    let c = cap(k);
    if (c.r < 1e-3) { continue; }
    col += ballLight(p, n, view, gloss, spec, c, 1.0, true);
    // and as the polished floor gives it back: from the ball's mirror image under it (from below: a warm fill under
    // the chin and the arms, up the walls)
    if (u.skinned.w > 0.0 && p.y > 0.002) {
      var m = c;
      m.a.y = -c.a.y;
      m.b.y = -c.b.y;
      col += ballLight(p, n, view, gloss, spec, m, u.skinned.w, true);
    }
  }
  for (var j = 0u; j < 4u; j++) {
    let c = beyond(j);
    if (c.r < 1e-3) { continue; }
    if (!throughGlass(p, c.a, select(-1.0, 1.0, j < 2u))) { continue; }
    // (no shadow of his for the light from the next rooms: faint, a loop away)
    col += ballLight(p, n, view, gloss, spec, c, u.arch.w, false);
  }
  let sv = skyAt() - p;
  let sl = normalize(sv);
  let ao = hidden(p, n);
  let held = mix(1.0, 0.08 + 0.92 * (1.0 - smoothstep(0.8, 1.25, length(p.xz) / u.skyTone.w)), u.dark.w);
  let sky = u.skyTone.rgb * u.light.y * shadow(p, skyAt(), u.skyTone.w) * 6.0 / dot(sv, sv) * held;
  col += sky * (max(dot(n, sl), 0.0) + spec * 0.5 * pow(max(dot(n, normalize(sl + view)), 0.0), gloss));
  col += u.light.z * ao * (0.6 + 0.4 * n.y) * (u.skyTone.rgb * 0.5 + 0.5);
  return col;
}

// ---- the room

fn hash2(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}
fn noise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), w.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), w.x), w.y);
}
// how much of a vein there is (0..1), from the broad and fine veins as the textures have them
fn veinMix(r: vec2f) -> f32 {
  return clamp((r.x * 0.6 + r.y * 0.25 * u.marbleB.w) * u.marbleA.w, 0.0, 1.0);
}
fn floorVein(p: vec3f) -> f32 {
  let q = vec2f(p.x, abs(p.z)) * 0.6;
  return veinMix(textureSampleLevel(floorVeins, smp, vec2f((q.x + 3.0) / 6.0, q.y / 3.0), 0.0).rg);
}
fn wallVein(x: f32, y: f32, wall: i32) -> f32 {
  return veinMix(textureSampleLevel(wallVeins, smp, vec2f((x + 2.2) / 4.4, y / 8.0), wall, 0.0).rg);
}

fn delayOf(k: i32) -> f32 {
  if (k < 4) { return u.delayA[k]; }
  return u.delayB[k - 4];
}
fn wallNormal(k: i32) -> vec3f {
  let a = f32(k) * PI / 4.0;
  return vec3f(sin(a), 0.0, cos(a));
}

// the skylight's shaft: light the air scatters along a segment of a ray, where it crosses the column under the
// skylight; streaked as if through a grille (fixed in the room, so the loop holds), and his shadow cut out of it
var<private> jitter: f32 = 0.5;
// the balls' light in the room's haze, scattered toward the eye along a ray (one scattering, the same every way): the
// sum of 1 / (h^2 + (s - a)^2) along it is an arctangent, so no samples (h: how far the ray passes from the ball,
// softened by its size; a: where along the ray it passes nearest)
fn ballAir(ro: vec3f, rd: vec3f, tmax: f32) -> vec3f {
  if (u.shine.w <= 0.0 || deep >= 4) { return vec3f(0.0); }
  var sum = vec3f(0.0);
  for (var k = BALL; k < CAPS; k++) {
    let c = cap(k);
    if (c.r < 1e-3) { continue; }
    let w = c.a - ro;
    let a = dot(w, rd);
    let h = sqrt(max(dot(w, w) - a * a, 0.0) + c.r * c.r);
    sum += u.ballTone.rgb * c.glow * (atan((min(tmax, 60.0) - a) / h) + atan(a / h)) / h;
  }
  return sum * u.light.x * u.shine.w;
}
fn shaft(ro: vec3f, rd: vec3f, tmax: f32) -> vec3f {
  if (u.dark.z <= 0.0) { return vec3f(0.0); }
  let R = u.skyTone.w;
  let H = u.room.z;
  let a = rd.x * rd.x + rd.z * rd.z;
  let b = ro.x * rd.x + ro.z * rd.z;
  let c = ro.x * ro.x + ro.z * ro.z - R * R;
  var t0 = 0.0;
  var t1 = tmax;
  if (a > 1e-7) {
    let h = b * b - a * c;
    if (h < 0.0) { return vec3f(0.0); }
    let sq = sqrt(h);
    t0 = max((-b - sq) / a, 0.0);
    t1 = min((-b + sq) / a, tmax);
  } else if (c > 0.0) { return vec3f(0.0); }
  if (t1 <= t0) { return vec3f(0.0); }
  // (fewer samples, and no shadow, deeper in the glasses, where it is dim and small)
  if (deep > 4) { return vec3f(0.0); }
  let N = select(1, 4, deep == 0);
  var sum = 0.0;
  for (var i = 0; i < N; i++) {
    let q = ro + rd * mix(t0, t1, (f32(i) + select(0.5, jitter, deep == 0)) / f32(N));
    if (q.y < 0.0 || q.y > H) { continue; }
    let r = length(q.xz) / R;
    // streaks run down from the skylight, spreading as they go
    let g = q.xz / (H - q.y + 2.5) * 9.0;
    let streak = mix(1.0, smoothstep(0.25, 0.85, noise2(g) * 0.7 + noise2(g * 2.7 + 3.1) * 0.5), u.shine.z);
    let edge = 1.0 - smoothstep(0.55, 1.0, r);
    let high = 0.3 + 0.7 * smoothstep(0.0, H, q.y);
    let dust = 1.0 + select(0.0, u.shine.y, deep == 0) * (smoothstep(0.82, 1.0, noise2(q.xy * 23.0 + q.z * 7.0)) * 6.0);
    sum += edge * high * streak * dust * select(1.0, shadowOf(q, skyAt(), R, TRUNK_AND_LEGS), deep == 0);
  }
  return u.skyTone.rgb * u.light.y * u.dark.z * sum * (t1 - t0) / f32(N);
}


// the glass in front at its own time g (the one behind is it a loop later): rings where things went through or
// pressed, as a slope in (x, y); and the fog a palm leaves
fn height(r: f32, age: f32) -> f32 {
  let front = u.wave.x * age;
  let k = 2.0 * PI / u.wave.y;
  let d = r - front;
  return exp(-age / (u.wave.z * 0.35)) * exp(-(d / u.wave.w) * (d / u.wave.w)) * sin(k * d) / (1.0 + 3.0 * r);
}
fn ripple(x: f32, y: f32, g: f32) -> vec2f {
  var s = vec2f(0.0);
  for (var i = 0; i < 12; i++) {
    let e = u.events[i];
    if (e.w < 0.5) { continue; }
    let age = g - e.z;
    if (age > 0.0 && age < u.wave.z) {
      let at = vec2f(x, y) - e.xy;
      let r = length(at);
      let h = 0.002;
      let slope = (height(r + h, age) - height(max(r - h, 0.0), age)) / (2.0 * h);
      s += at / max(r, 1e-4) * slope * u.holds[i].y;
    }
  }
  return s * u.misc.z;
}
fn segDist(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ba = b - a;
  let h = clamp(dot(p - a, ba) / dot(ba, ba), 0.0, 1.0);
  return length(p - a - ba * h);
}
fn fog(x: f32, y: f32, g: f32) -> f32 {
  var m = 0.0;
  for (var i = 0; i < 12; i++) {
    let e = u.events[i];
    if (e.w < 0.5 || e.w > 1.5) { continue; }
    let age = g - e.z;
    if (age < 0.0) { continue; }
    let hold = u.holds[i].x;
    // (once the hand is off, it mists away over print.y seconds, slowly at first)
    let left = 1.0 - smoothstep(hold, hold + u.print.y, age);
    if (left <= 0.0) { continue; }
    let grow = smoothstep(0.0, 0.25, age);
    // a left hand, fingers up, in units of half the palm's width (print.z, ~4 cm): the palm, four fingers fanned a
    // little (index, middle, ring, little: 7.4, 8.2, 7.6, 5.9 cm at 4.2), the thumb out to the side toward his middle
    let q = (vec2f(x, y) - e.xy) / u.print.z;
    var d = length(q * vec2f(1.0, 0.82)) - 1.0;
    for (var f = 0; f < 4; f++) {
      let ff = f32(f);
      let base = vec2f(-0.66 + 0.44 * ff, 0.95 - 0.08 * abs(ff - 1.2));
      let lean = (ff - 1.2) * 0.1;
      let long = select(select(select(1.4, 1.8, f == 2), 1.95, f == 1), 1.75, f == 0);
      d = min(d, segDist(q, base, base + vec2f(sin(lean), cos(lean)) * long) - 0.2);
    }
    d = min(d, segDist(q, vec2f(-0.75, -0.45), vec2f(-1.6, 0.45)) - 0.25);
    let speck = 0.55 + 0.45 * noise2(vec2f(x, y) * 90.0);
    m = max(m, left * grow * (1.0 - smoothstep(-0.1, 0.12, d)) * speck);
  }
  return m * u.print.x;
}

fn trace(ro0: vec3f, rd0: vec3f, time0: f32) -> vec3f {
  var ro = ro0;
  var rd = rd0;
  var time = time0;
  var through = vec3f(1.0);
  var col = vec3f(0.0);
  let A = u.room.x;
  let H = u.room.z;
  let hw = halfSide();
  let bounces = i32(u.room.w);
  var travelled = 0.0;
  deep = 0;
  glossy = false;
  loadPose(time);
  var limit = bounces;
  for (var bounce = 0; bounce <= limit; bounce++) {
    if (max(through.x, max(through.y, through.z)) < 0.015) { break; }
    var t = 1e9;
    var wall = -1;
    for (var k = 0; k < 8; k++) {
      let n = wallNormal(k);
      let dn = dot(rd, n);
      if (dn > 1e-5) {
        let tk = (A - dot(ro, n)) / dn;
        if (tk < t) { t = tk; wall = k; }
      }
    }
    var kind = 0; // wall
    if (rd.y < 0.0 && -ro.y / rd.y < t) { t = -ro.y / rd.y; kind = 1; }
    if (rd.y > 0.0 && (H - ro.y) / rd.y < t) { t = (H - ro.y) / rd.y; kind = 2; }
    let fh = figureHit(ro, rd, t);
    if (fh.y >= 0.0) { t = fh.x; kind = 3; }
    let p = ro + rd * t;
    let view = -rd;
    travelled += t;
    if (max(through.x, max(through.y, through.z)) > 0.04) { col += through * (shaft(ro, rd, t) + ballAir(ro, rd, t)); }

    if (kind == 3 && fh.y > 99.0) {
      let s = meshSurface(meshAt, rd, clamp(log2(travelled / 2.0), 0.0, 8.0));
      let n = s[0];
      let alb = s[1];
      // a soft, painted look: light wrapped round a little, and the skylight's fill
      onBody = true;
      ballScale = MESH_BALL;
      var c = lights(p, n, view, 20.0, u.mesh.z) * alb;
      onBody = false;
      ballScale = 1.0;
      c += alb * u.light.z * 2.0 * (0.6 + 0.4 * n.y);
      for (var j = BALL; j < CAPS; j++) {
        let cj = cap(j);
        if (cj.r < 1e-3) { continue; }
        let l = cj.a - p;
        c += alb * u.ballTone.rgb * u.light.x * cj.glow * 0.03 * pow(max(dot(-n, normalize(l)) * 0.5 + 0.5, 0.0), 3.0) / max(dot(l, l), 0.2);
      }
      col += through * c;
      break;
    }
    if (kind == 3) {
      let k = u32(fh.y);
      if (k >= BALL) {
        let ck = cap(k);
        let n = normalize(p - ck.a);
        let rim = pow(1.0 - max(dot(n, view), 0.0), 2.0);
        col += through * u.ballTone.rgb * u.ballTone.w * ck.glow * (1.0 - 0.45 * rim);
        break;
      }
      let n = capsuleNormal(p, cap(k));
      var c = lights(p, n, view, 24.0, u.body.w) * u.body.rgb;
      for (var j = BALL; j < CAPS; j++) {
        let cj = cap(j);
        if (cj.r < 1e-3) { continue; }
        let toBall = normalize(cj.a - p);
        c += u.body.rgb * u.ballTone.rgb * u.light.x * cj.glow * 0.02 * pow(max(dot(-n, toBall) * 0.5 + 0.5, 0.0), 3.0) / max(dot(cj.a - p, cj.a - p), 0.2);
      }
      c += u.body.rgb * 0.02 * max(-n.y, 0.0) * u.light.x;
      col += through * c;
      break;
    }
    if (kind == 1) {
      let n = vec3f(0.0, 1.0, 0.0);
      // bookmatched about the middle, so the room through each glass meets this one as a reflection would
      let vein = floorVein(p);
      var base = mix(u.marbleA.rgb, u.marbleB.rgb, vein);
      let ring = abs(length(p.xz) - A * 0.82);
      let inlay = 1.0 - smoothstep(0.012, 0.02, ring);
      // veins of gold (metal: no colour of their own, a gold mirror)
      let gold = max(inlay, vein * u.dark.y);
      base = mix(base, u.metal.rgb * 0.5, inlay) * (1.0 - vein * u.dark.y * 0.8);
      let fres = pow(1.0 - max(dot(n, view), 0.0), 5.0);
      let refl = mix(mix(u.light.w * 0.35, 1.0, fres), 0.8, gold);
      col += through * (1.0 - refl) * base * lights(p, n, view, 300.0, 0.0);
      col += through * gold * u.metal.rgb * lights(p, n, view, 120.0, 1.0) * 0.15;
      through *= refl * mix(vec3f(1.0), u.metal.rgb, gold);
      ro = p + n * 1e-3;
      rd = reflect(rd, n);
      continue;
    }
    if (kind == 2) {
      let r = length(p.xz);
      let R = u.skyTone.w;
      if (r < R) {
        let k = r / R;
        let sky = mix(u.skyTone.rgb, vec3f(0.55, 0.42, 0.62) * u.skyTone.rgb, k * k) * u.light.y * 1.2;
        col += through * sky;
      } else {
        let rim = 1.0 - smoothstep(0.03, 0.08, r - R);
        let n = vec3f(0.0, -1.0, 0.0);
        var c = lights(p, n, view, 40.0, 0.2) * mix(u.stone.rgb * u.stone.w, u.metal.rgb * 0.6, rim);
        // the light the pale floor throws back up
        c += u.stone.rgb * u.stone.w * u.skyTone.rgb * u.light.y * 0.13 * (1.0 - 0.5 * smoothstep(0.0, A, r));
        col += through * c;
      }
      break;
    }
    if (wall < 0) { break; }
    let n = wallNormal(wall);
    let tang = vec3f(n.z, 0.0, -n.x);
    let x = dot(p, tang);
    let y = p.y;
    let d = archDist(x, y);
    let pillar = hw - abs(x);
    if (d < 0.0 && pillar > u.arch.z) {
      if (wall == 0 || wall == 4) {
        // the window into the next room: the glass's own time, its rings and prints, then straight on
        let side = select(-1.0, 1.0, wall == 0);
        let g = time + select(u.view.w, 0.0, wall == 0);
        if (u.misc.z > 0.0) {
          let s = ripple(p.x, p.y, g);
          rd = normalize(rd + vec3f(s.x, s.y, 0.0) * 2.0);
        }
        let m = fog(p.x, p.y, g);
        if (m > 0.0) {
          misty = true;
          col += through * m * vec3f(0.85, 0.88, 0.9) * lights(p, -n, view, 8.0, 0.2) * 0.5;
          misty = false;
          through *= 1.0 - 0.6 * m;
        }
        through *= vec3f(u.arch.w) * vec3f(0.97, 1.0, 0.985);
        ro = p + rd * 1e-3 - vec3f(0.0, 0.0, side * 2.0 * A);
        time -= side * u.view.w;
        if (deep == 0) { firstGlass = wall; }
        deep++;
        loadPose(time);
        continue;
      }
      through *= vec3f(u.room.y) * vec3f(1.0, 0.985, 0.96);
      time -= delayOf(wall);
      if (deep == 0) { firstGlass = wall; }
      deep++;
      loadPose(time);
      ro = p - n * 1e-3;
      rd = reflect(rd, n);
      continue;
    }
    var nn = -n;
    // (each wall's veins its own: the walls are moved along a long way apart in the marble)
    let wv = wallVein(x, y, wall) * u.dark.x;
    var mat = mix(u.stone.rgb, u.marbleB.rgb, wv * (1.0 - u.dark.y * 0.6));
    var gloss = 30.0;
    var spec = 0.2;
    var mirror = u.shine.x * mix(1.0, 3.0, wv * u.dark.y);
    var tint = mix(vec3f(1.0), u.metal.rgb, wv * u.dark.y);
    if (d < u.arch.z) {
      let g = archGrad(x, y);
      let k = d / u.arch.z;
      nn = normalize(-n + (tang * g.x + vec3f(0.0, g.y, 0.0)) * cos(k * PI) * 0.9);
      mat = u.metal.rgb * u.misc.w;
      gloss = 90.0;
      spec = 1.0;
      mirror = u.metal.w;
      tint = u.metal.rgb;
    } else if (pillar < 0.12) {
      let k = pillar / 0.12;
      nn = normalize(-n + tang * sign(x) * cos(k * PI) * 0.9);
      mat = u.metal.rgb * u.misc.w * 0.8;
      gloss = 70.0;
      spec = 1.0;
      mirror = u.metal.w * 0.8;
      tint = u.metal.rgb;
    }
    mirror = min(mirror, 0.95);
    let lit = lights(p, nn, view, gloss, spec);
    col += through * (1.0 - mirror) * mat * lit;
    // polished: the rest of it a (gold, where it is gold) mirror of the room at this same time
    if (mirror < 0.01) { break; }
    // (rooms away through the glasses, where it is small and dim, a likeness of what it would show: the light here)
    if (deep >= 2) {
      col += through * mirror * tint * lit * 0.12;
      break;
    }
    through *= mirror * tint;
    // a gloss on metal or stone: what it shows needs no long way through the glasses
    limit = min(limit, bounce + 1 + select(0, 1, deep == 0));
    glossy = true;
    ro = p + nn * 1e-3;
    rd = reflect(rd, nn);
  }
  return col;
}

@vertex
fn vert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn frag(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let n = i32(u.misc.y);
  var col = vec3f(0.0);
  for (var i = 0; i < n * n; i++) {
    let o = (vec2f(f32(i % n), f32(i / n)) + 0.5) / f32(n) - 0.5;
    var ndc = (at.xy + o) / u.view.xy * 2.0 - 1.0;
    ndc.y = -ndc.y;
    let rd = normalize(u.fore.xyz + u.right.xyz * ndc.x + u.up.xyz * ndc.y);
    coreTime = -1e9;
    boneTime = -1e9;
    jitter = fract(sin(dot(at.xy + f32(i) * 7.1 + u.misc.x * 0.618, vec2f(12.9898, 78.233))) * 43758.5453);
    col += trace(u.eye.xyz, rd, u.view.z);
  }
  return vec4f(col / f32(n * n), 1.0);
}
