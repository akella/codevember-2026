// The user's scan walking (from day 26, anamorph): the Mixamo walk put on it by each bone's world turn from its rest
// (both rigs rest in a T), a table of where its feet are through the cycle, and two-bone leg IK.
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { BVHLoader } from "three/examples/jsm/loaders/BVHLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { AnimationMixer, Box3, Bone, Group, Mesh, Object3D, Quaternion, Vector3 } from "three/webgpu";

const clean = (n: string) =>
  n
    .toLowerCase()
    .replace(/^mixamorig\d*[:_]?/, "")
    .replace(/[^a-z0-9]/g, "");

export type Foot = {
  up: Bone;
  knee: Bone;
  ankle: Bone;
  x: Float32Array; // ankle in the root's own frame (metres, +z forward, floor at y 0) through the cycle
  y: Float32Array;
  z: Float32Array;
  rest: number; // ankle height when planted
  low: Float32Array; // the lowest point of the sole (heel, ball or toe tip) above the floor, as the clip alone has it
  con: Float32Array; // how far the ankle is above that point: its height when the foot stands as it is turned
  h: Float32Array; // the ankle above the floor it is on: standing on its sole while planted, the clip's clearance in the air
  clear: Float32Array; // the clearance alone: how far the lowest point of the sole is off the floor
  side: number; // how far to his side the ankle is while planted, on average
  planted: Uint8Array;
  lastTouch: Float32Array; // phase of the last touchdown / lift-off before each sample, the next touchdown after
  lastLift: Float32Array;
  nextTouch: Float32Array;
  hinge: Vector3; // the knee's hinge, in the thigh bone's own frame (from the clip's most bent knee)
};

const _q = new Quaternion();
const _q2 = new Quaternion();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();

// turn a bone by a world rotation, keeping its parent as it is
export function turnWorld(b: Object3D, d: Quaternion) {
  const pw = b.parent ? b.parent.getWorldQuaternion(_q2) : _q2.identity();
  const w = b.getWorldQuaternion(_q);
  w.premultiply(d);
  b.quaternion.copy(pw.invert().multiply(w));
  b.updateMatrixWorld(true);
}
function setWorldQuat(b: Object3D, w: Quaternion) {
  const pw = b.parent ? b.parent.getWorldQuaternion(_q2) : _q2.identity();
  b.quaternion.copy(pw.invert().multiply(w));
  b.updateMatrixWorld(true);
}

// a one-cycle walk as an object holding its bones, with the clip in .animations: Mixamo's FBX, or a BVH whose joints
// carry Mixamo's names (tools/cycle.py cuts those from the 100STYLE takes)
async function loadMotion(url: string): Promise<Object3D> {
  if (!url.endsWith(".bvh")) return new FBXLoader().loadAsync(url);
  const { skeleton, clip } = await new BVHLoader().loadAsync(url);
  const g = new Group();
  const hips = skeleton.bones[0];
  // a BVH's root rests at the floor; the walker measures the clip by its hips' height at rest, as an FBX has it, so
  // stand it where its first frame does
  const track = clip.tracks.find((k) => k.name === `${hips.name}.position`);
  if (track) hips.position.fromArray(track.values, 0);
  g.add(hips);
  g.animations = [clip];
  return g;
}

// `calm`: bones whose turn from their parent keeps only the clip's motion through the step, not its actor's posture
// (the turn the bone holds on average over the cycle), so they stand as the scan rests; 0 removes that posture, 1 keeps it
export async function loadWalker(N = 128, url = "./models/akella3.glb", motion = "./motion/standard-walk.fbx", calm: Record<string, number> = {}) {
  const [gltf, fbx] = await Promise.all([new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url), loadMotion(motion)]);
  const model = gltf.scene;
  model.traverse((o) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
    }
  });
  const cBones = new Map<string, Bone>();
  model.traverse((o) => (o as Bone).isBone && cBones.set(clean(o.name), o as Bone));
  const fBones = new Map<string, Bone>();
  fbx.traverse((o) => (o as Bone).isBone && fBones.set(clean(o.name), o as Bone));
  const names = [...cBones.keys()].filter((k) => fBones.has(k));
  model.updateMatrixWorld(true);
  fbx.updateMatrixWorld(true);
  const restC = new Map(names.map((k) => [k, cBones.get(k)!.getWorldQuaternion(new Quaternion())]));
  const restF = new Map(names.map((k) => [k, fBones.get(k)!.getWorldQuaternion(new Quaternion())]));
  // the rests differ only in the arms (the scan hangs them, the clip stands in a T): for an arm or hand bone, the turn
  // that takes the scan's rest direction (to its first child) onto the clip's, put under the clip's world delta. Every
  // other bone copies the clip's turn from its own rest as it is: both stand naturally there, and aiming the scan's
  // bones along the clip's would copy that skeleton's build into him (a pelvis rolled toward one hip, a chest turned
  // toward one shoulder, feet pitched by the slope of another shoe, knees a few degrees off their hinge)
  const align = new Map<string, Quaternion>();
  for (const k of names) {
    const cb = cBones.get(k)!;
    const child = /arm|hand/.test(k) ? cb.children.find((c) => (c as Bone).isBone && fBones.has(clean(c.name))) : undefined;
    if (!child) {
      align.set(k, new Quaternion());
      continue;
    }
    const ck = clean(child.name);
    const dc = child.getWorldPosition(new Vector3()).sub(cb.getWorldPosition(new Vector3())).normalize();
    const df = fBones.get(ck)!.getWorldPosition(new Vector3()).sub(fBones.get(k)!.getWorldPosition(new Vector3())).normalize();
    align.set(k, new Quaternion().setFromUnitVectors(dc, df));
  }
  // (for checks: each thigh's forward, the kneecap, in the bone's own frame as it rests)
  const capLocal = ["left", "right"].map((sd) => new Vector3(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new Quaternion())).applyQuaternion(cBones.get(`${sd}upleg`)!.getWorldQuaternion(new Quaternion()).invert()));
  const box = new Box3().setFromObject(model);
  const scale = 1.78 / (box.max.y - box.min.y);
  const fHips = fBones.get("hips")!;
  const fHip0 = fHips.getWorldPosition(new Vector3());
  const cHip0 = cBones.get("hips")!.getWorldPosition(new Vector3());
  const unitF = (1.78 * 0.53) / fHip0.y;
  const clip = fbx.animations[0];
  const mixer = new AnimationMixer(fbx);
  mixer.clipAction(clip).play();
  mixer.setTime(0);
  fbx.updateMatrixWorld(true);
  const z0 = fHips.getWorldPosition(new Vector3()).z;
  mixer.setTime(clip.duration - 1e-3);
  fbx.updateMatrixWorld(true);
  const z1 = fHips.getWorldPosition(new Vector3()).z;
  let cycle = Math.abs(z1 - z0) * unitF;
  if (cycle < 0.5) cycle = 1.4;

  // the clip's turn of a calm bone from its parent (both as world turns from rest), averaged over the cycle; the pose
  // takes it back off (in part, by `calm`). A posture is a habit of the actor, and on another build it reads as one:
  // the 100STYLE actors' collars shrug and their heads push forward, which on him narrowed the neck to nothing
  const parentOf = (k: string) => clean(cBones.get(k)!.parent!.name);
  const delta = (k: string) => fBones.get(k)!.getWorldQuaternion(new Quaternion()).multiply(restF.get(k)!.clone().invert());
  const unPose = new Map<string, Quaternion>();
  for (const [k, keep] of Object.entries(calm)) {
    if (!restC.has(k) || !restC.has(parentOf(k))) continue;
    const sum = new Quaternion(0, 0, 0, 0);
    for (let i = 0; i < 32; i++) {
      mixer.setTime((i / 32) * clip.duration);
      fbx.updateMatrixWorld(true);
      const r = delta(parentOf(k)).invert().multiply(delta(k));
      const s = r.dot(_q.identity()) < 0 ? -1 : 1;
      sum.set(sum.x + s * r.x, sum.y + s * r.y, sum.z + s * r.z, sum.w + s * r.w);
    }
    unPose.set(k, new Quaternion().slerp(sum.normalize().invert(), 1 - keep));
  }

  const root = new Group();
  const fit = new Group();
  fit.scale.setScalar(scale);
  fit.position.y = -box.min.y * scale;
  fit.add(model);
  root.add(fit);
  const ordered: Bone[] = [];
  model.traverse((o) => (o as Bone).isBone && ordered.push(o as Bone));
  const wq = new Map<Bone, Quaternion>();
  const dq = new Map<string, Quaternion>();
  const pq = new Quaternion();
  const hb = cBones.get("hips")!;
  // the clip's pose at a phase of its cycle; bob scales the hips' rise and fall
  const pose = (phase: number, bob = 1) => {
    mixer.setTime((((phase % 1) + 1) % 1) * clip.duration);
    fbx.updateMatrixWorld(true);
    root.updateMatrixWorld(true);
    wq.clear();
    dq.clear();
    const modelQ = model.getWorldQuaternion(new Quaternion());
    for (const b of ordered) {
      const k = clean(b.name);
      const parent = b.parent as Bone;
      const parentQ = parent && parent.isBone ? wq.get(parent)! : (b.parent ?? model).getWorldQuaternion(pq).clone();
      let w: Quaternion;
      if (restC.has(k)) {
        let d = delta(k);
        const un = unPose.get(k);
        // a calm bone: its parent's turn (as the scan has it), then its own from the parent, less the posture
        if (un) d = (dq.get(parentOf(k)) ?? delta(parentOf(k))).clone().multiply(delta(parentOf(k)).invert().multiply(d)).multiply(un);
        dq.set(k, d);
        w = modelQ.clone().multiply(d).multiply(align.get(k)!).multiply(restC.get(k)!);
        b.quaternion.copy(parentQ.clone().invert().multiply(w));
      } else w = parentQ.clone().multiply(b.quaternion);
      wq.set(b, w);
    }
    const h = fHips.getWorldPosition(new Vector3());
    const dy = (((h.y - fHip0.y) * unitF) / scale) * bob;
    const wp = model.localToWorld(new Vector3(cHip0.x, cHip0.y + dy, cHip0.z));
    hb.position.copy(hb.parent ? hb.parent.worldToLocal(wp) : wp);
    model.updateMatrixWorld(true);
  };

  // where the feet are through the cycle, with the root at the origin facing +z
  const foot = (side: "left" | "right"): Foot => {
    const f: Foot = {
      up: cBones.get(`${side}upleg`)!,
      knee: cBones.get(`${side}leg`)!,
      ankle: cBones.get(`${side}foot`)!,
      x: new Float32Array(N),
      y: new Float32Array(N),
      z: new Float32Array(N),
      rest: 0,
      planted: new Uint8Array(N),
      lastTouch: new Float32Array(N),
      lastLift: new Float32Array(N),
      nextTouch: new Float32Array(N),
      low: new Float32Array(N),
      con: new Float32Array(N),
      h: new Float32Array(N),
      clear: new Float32Array(N),
      side: 0,
      hinge: new Vector3(1, 0, 0),
    };
    return f;
  };
  const DOWN = [0.045, 0.55];
  // (the knees as they rest: for checking that they only ever turn about their hinge)
  const restLocal = ["left", "right"].map((sd) => cBones.get(`${sd}leg`)!.quaternion.clone());
  const restToe = ["left", "right"].map((sd) => (cBones.get(`${sd}toebase`) ?? cBones.get(`${sd}foot`)!).quaternion.clone());
  const feet = [foot("left"), foot("right")];
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  // his soles, from the scan itself as it rests: the back of the heel, under the ball, the tip of the toes, each kept
  // in the frame of the bone that carries it. What touches the floor is the lowest of them, however the foot is turned
  root.updateMatrixWorld(true);
  const soles = ["left", "right"].map((sd) => {
    const fb = cBones.get(`${sd}foot`)!;
    const tb = cBones.get(`${sd}toebase`) ?? fb;
    const A = fb.getWorldPosition(new Vector3());
    const B = tb.getWorldPosition(new Vector3());
    let z0 = A.z - 0.03;
    let z1 = B.z + 0.04;
    model.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const at = m.geometry.getAttribute("position");
      for (let i = 0; i < at.count; i++) {
        _c.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld);
        if (_c.y > 0.05 || Math.abs(_c.x - A.x) > 0.08) continue;
        z0 = Math.min(z0, _c.z);
        z1 = Math.max(z1, _c.z);
      }
    });
    z0 = Math.max(z0, A.z - 0.12) + 0.015;
    z1 = Math.min(z1, B.z + 0.14) - 0.01;
    return { fb, tb, heel: fb.worldToLocal(new Vector3(A.x, 0, z0)), ball: fb.worldToLocal(new Vector3(B.x, 0, B.z)), tip: tb.worldToLocal(new Vector3(B.x, 0, z1)), span: [A.z - z0, B.z - A.z, z1 - B.z] };
  });
  const lowest = (j: number) => {
    const s = soles[j];
    return Math.min(s.fb.localToWorld(_b.copy(s.heel)).y, s.fb.localToWorld(_b.copy(s.ball)).y, s.tb.localToWorld(_b.copy(s.tip)).y);
  };
  const bent = [0, 0];
  for (let i = 0; i < N; i++) {
    pose(i / N);
    feet.forEach((f, j) => {
      f.ankle.getWorldPosition(_a);
      f.low[i] = lowest(j);
      f.con[i] = _a.y - f.low[i];
      const pa = f.up.getWorldPosition(new Vector3());
      const pb = f.knee.getWorldPosition(new Vector3());
      const hx = new Vector3().crossVectors(pb.clone().sub(pa).normalize(), _a.clone().sub(pb).normalize());
      if (hx.length() > bent[j]) {
        bent[j] = hx.length();
        f.hinge.copy(hx.normalize().applyQuaternion(f.up.getWorldQuaternion(new Quaternion()).invert()));
      }
      root.worldToLocal(_a);
      f.x[i] = _a.x;
      f.y[i] = _a.y;
      f.z[i] = _a.z;
    });
  }
  for (const f of feet) {
    // the rig's own hinge: its thigh bones were built with the kneecap along their z, so the knee turns about their x.
    // (The clip's most bent knee has it 8 or 9 degrees off that, outward on both legs: another skeleton's knees.)
    f.hinge.set(Math.sign(f.hinge.x) || -1, 0, 0);
    f.rest = Math.min(...f.y);
    // planted: its sole down (the clip alone leaves it a little off the floor through some of the stance: his legs
    // are not the clip's) and going back under him as fast as he goes forward
    const base = Math.min(...f.low);
    for (let i = 0; i < N; i++) {
      const vz = ((f.z[(i + 1) % N] - f.z[(i + N - 1) % N]) * N) / 2;
      f.planted[i] = f.low[i] < base + DOWN[0] && vz < -DOWN[1] * cycle ? 1 : 0;
    }
    // lift-offs and touchdowns
    const touch: number[] = [];
    const lift: number[] = [];
    for (let i = 0; i < N; i++) {
      const p = f.planted[(i + N - 1) % N];
      const c = f.planted[i];
      if (!p && c) touch.push(i);
      if (p && !c) lift.push(i);
    }
    const before = (list: number[], i: number) => {
      let best = -1;
      let bd = 1e9;
      for (const j of list) {
        const d = (i - j + N) % N;
        if (d < bd) ((bd = d), (best = j));
      }
      return best / N;
    };
    const after = (list: number[], i: number) => {
      let best = -1;
      let bd = 1e9;
      for (const j of list) {
        const d = (j - i + N) % N;
        if (d < bd) ((bd = d), (best = j));
      }
      return best / N;
    };
    for (let i = 0; i < N; i++) {
      f.lastTouch[i] = before(touch, i);
      f.lastLift[i] = before(lift, i);
      f.nextTouch[i] = after(touch, i);
    }
    // the ankle's height: on its sole while planted; in the air what the clip lifts the sole by, measured from a line
    // between where it left the floor and where it comes back to it, so that it starts and ends at nothing
    let n = 0;
    for (let i = 0; i < N; i++) {
      f.h[i] = f.con[i];
      if (f.planted[i]) {
        f.side += f.x[i];
        n++;
        continue;
      }
      const a = Math.round(f.lastLift[i] * N) % N;
      const b = Math.round(f.nextTouch[i] * N) % N;
      const q = ((i - a + N) % N) / Math.max(1, (b - a + N) % N);
      f.clear[i] = Math.max(0, f.low[i] - (f.low[a] + (f.low[b] - f.low[a]) * q));
      f.h[i] += f.clear[i];
    }
    f.side /= Math.max(1, n);
  }
  // how far his own feet take him in a cycle: how fast they go back under him while planted. (Not the clip's hips'
  // travel, `cycle`: its legs are longer than his, and walking him at its pace slides every planted foot forward.)
  const back: number[] = [];
  for (const f of feet) {
    for (let i = 0; i < N; i++) if (f.planted[i] && f.planted[(i + 4) % N] && f.planted[(i + N - 4) % N]) back.push(((f.z[(i + N - 1) % N] - f.z[(i + 1) % N]) * N) / 2);
  }
  back.sort((a, b) => a - b);
  const stride = back.length ? back[back.length >> 1] : cycle;
  console.log(
    `walker: ${names.length} bones, clip ${clip.duration.toFixed(2)} s, ${cycle.toFixed(2)} m a cycle (${stride.toFixed(2)} by his own feet); touchdowns ${feet.map((f) => f.lastTouch[0].toFixed(2)).join(" ")}, stance ${feet.map((f) => (f.planted.reduce((a, b) => a + b, 0) / N).toFixed(2)).join(" ")}`,
  );

  // a value of a foot's table at a phase, between samples
  const at = (arr: Float32Array, p: number) => {
    const u = (((p % 1) + 1) % 1) * N;
    const i = Math.floor(u);
    const fr = u - i;
    return arr[i % N] * (1 - fr) + arr[(i + 1) % N] * fr;
  };
  // (the sample at or before a phase, never the one after: a touchdown or lift-off listed for it has then happened, so
  // "the time since" is never a whole cycle less a sliver, which showed a foot a stride back for a frame)
  const idx = (p: number) => Math.floor((((p % 1) + 1) % 1) * N) % N;

  // two-bone IK: the ankle to T (world), the knee bending forward (fwd: the way he faces), the thigh twisted so the
  // knee's own hinge is square to the plane the leg bends in, the foot keeping the turn it had
  // soft: the leg never quite straightens, and comes up to that gently (a leg that reaches its full length and leaves
  // it again snaps its knee, since the knee's sideways place goes as the root of what is left to stretch)
  const ik = (f: Foot, T: Vector3, fwd: Vector3, soft = false) => {
    const footQ = f.ankle.getWorldQuaternion(new Quaternion());
    const pa = f.up.getWorldPosition(new Vector3());
    const pb = f.knee.getWorldPosition(new Vector3());
    const pc = f.ankle.getWorldPosition(new Vector3());
    const l1 = pa.distanceTo(pb);
    const l2 = pb.distanceTo(pc);
    const toT = _a.copy(T).sub(pa);
    let d = Math.min(Math.max(toT.length(), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    if (soft) {
      const from = 0.975 * (l1 + l2);
      const room = 0.998 * (l1 + l2) - from;
      const far = toT.length() - from;
      if (far > 0) d = from + room * (1 - Math.exp(-far / room));
    }
    const u = toT.normalize();
    const v = _b.copy(fwd);
    v.addScaledVector(u, -v.dot(u));
    if (v.lengthSq() < 1e-4) v.set(0, 1, 0).addScaledVector(u, -u.y);
    v.normalize();
    // The knee is a hinge and nothing else: from the way it rests it turns about its one axis, by the angle that puts
    // the ankle the wanted distance from the hip. (Aiming the shin at the ankle from wherever the clip had left it kept
    // the clip's knee, 5 to 16 degrees off the hinge: a shin twisted and bowed under the knee.)
    const j = feet.indexOf(f);
    const h = f.hinge;
    const k = f.knee.position;
    const a = _c.copy(f.ankle.position).applyQuaternion(restLocal[j]);
    const unit = l1 / k.length();
    const kh = k.dot(h);
    const ah = a.dot(h);
    const ap = a.clone().addScaledVector(h, -ah);
    const A = k.dot(ap);
    const B = k.dot(new Vector3().crossVectors(h, ap));
    const C = ((d / unit) ** 2 - k.lengthSq() - a.lengthSq()) / 2 - kh * ah;
    const bend = Math.atan2(B, A) + Math.acos(Math.min(1, Math.max(-1, C / Math.hypot(A, B))));
    f.knee.quaternion.setFromAxisAngle(h, bend).multiply(restLocal[j]);
    f.knee.updateMatrixWorld(true);
    // the whole leg turned at the hip: the ankle onto its place, then about the line from hip to ankle until the knee
    // is in front
    turnWorld(f.up, new Quaternion().setFromUnitVectors(f.ankle.getWorldPosition(new Vector3()).sub(pa).normalize(), u));
    const kn = f.knee.getWorldPosition(new Vector3()).sub(pa);
    kn.addScaledVector(u, -kn.dot(u));
    if (kn.lengthSq() > 1e-8) {
      kn.normalize();
      turnWorld(f.up, new Quaternion().setFromAxisAngle(u, Math.atan2(new Vector3().crossVectors(kn, v).dot(u), kn.dot(v))));
    }
    setWorldQuat(f.ankle, footQ);
  };
  // how a foot is pitched, heel to ball against the level (toes up: more than nothing); and turning it by so much
  // more, about the level line across it, the leg left as it is
  const pitch = (j: number) => {
    const s = soles[j];
    const d = s.fb.localToWorld(new Vector3().copy(s.ball)).sub(s.fb.localToWorld(_a.copy(s.heel)));
    return Math.atan2(d.y, Math.hypot(d.x, d.z));
  };
  const tilt = (j: number, by: number) => {
    const s = soles[j];
    const d = s.fb.localToWorld(new Vector3().copy(s.ball)).sub(s.fb.localToWorld(_a.copy(s.heel)));
    const ax = new Vector3(d.z, 0, -d.x);
    if (ax.lengthSq() < 1e-10 || Math.abs(by) < 1e-6) return;
    turnWorld(s.fb, new Quaternion().setFromAxisAngle(ax.normalize(), -by));
  };
  // the ankle's bend: the angle between shin (ankle to knee) and foot (heel to ball); a right angle standing
  const ankleBend = (j: number) => {
    const s = soles[j];
    const f = feet[j];
    const d = s.fb
      .localToWorld(new Vector3().copy(s.ball))
      .sub(s.fb.localToWorld(_a.copy(s.heel)))
      .normalize();
    const up = f.knee.getWorldPosition(new Vector3()).sub(f.ankle.getWorldPosition(_a)).normalize();
    return Math.acos(Math.min(1, Math.max(-1, d.dot(up))));
  };
  // how far the ankle is above the lowest point of the sole, as the foot is turned now
  const standing = (j: number) => feet[j].ankle.getWorldPosition(_c).y - lowest(j);

  return { root, model, bones: cBones, pose, cycle, duration: clip.duration, feet, at, idx, ik, N, align, capLocal, soles, stride, restLocal, restToe, pitch, tilt, ankleBend, standing };
}
export type Walker = Awaited<ReturnType<typeof loadWalker>>;
