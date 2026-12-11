// The hull (shell.ts), drawn for one thing: how far along its ray each pixel first meets it. The march starts
// there. A pixel whose nearest face is a back one is looking out from inside the hull (the eye is within a
// hand of something): it gets 0, "not known", and its ray is marched all the way as before. So does a pixel
// with no hull in it.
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
@group(0) @binding(0) var<uniform> F: Frame;
const NEAR = 0.02;
const FAR = 140.0;

struct VO { @builtin(position) pos: vec4f, @location(0) at: vec3f }
@vertex
fn vs(@location(0) p: vec3f, @builtin(instance_index) n: u32) -> VO {
  // (the eye is in the first length of the tunnel: one behind it, and as many ahead as it can see)
  let w = p + vec3f(0.0, 0.0, (f32(n) - 1.0) * F.period);
  let v = w - F.ro;
  let z = dot(v, F.fw);
  var o: VO;
  o.pos = vec4f(dot(v, F.rt) / (F.tanFov * F.aspect), dot(v, F.up) / F.tanFov, (z - NEAR) * FAR / (FAR - NEAR), z);
  o.at = v;
  return o;
}
@fragment
fn fs(in: VO, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return vec4f(select(0.0, length(in.at), front), 0.0, 0.0, 1.0);
}

// The hull as still water mirrors it, for the water's own small picture (march.wgsl, fsWater): how far along
// its mirrored ray each pixel first goes into the hull from the open air. It is drawn turned over in the
// water's face, which is the same as looking from an eye as far under the water as the eye is over it; only
// what is above the water, and only the faces that look out (a mirrored ray starts in the water, which is
// often inside the hull already: the way out of it is no use, the next way in is).
struct VM { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) high: f32 }
@vertex
fn vsMirror(@location(0) p: vec3f, @builtin(instance_index) n: u32) -> VM {
  let w = p + vec3f(0.0, 0.0, (f32(n) - 1.0) * F.period);
  let v = vec3f(w.x, -w.y, w.z) - F.ro;
  let z = dot(v, F.fw);
  var o: VM;
  o.pos = vec4f(dot(v, F.rt) / (F.tanFov * F.aspect), dot(v, F.up) / F.tanFov, (z - NEAR) * FAR / (FAR - NEAR), z);
  o.at = v;
  o.high = w.y;
  return o;
}
@fragment
fn fsMirror(in: VM) -> @location(0) vec4f {
  if (in.high < 0.0) { discard; }
  return vec4f(length(in.at), 0.0, 0.0, 1.0);
}
