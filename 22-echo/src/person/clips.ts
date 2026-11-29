// Mixamo clips (FBX, "without skin", in motion/) as world rotations of the major bones relative to the clip rig's
// rest pose, and its hips' path. Applied to a character as  world = delta * character rest  (both rest in a T), which
// needs no agreement between the two rigs' local axes.
import { Quaternion, Vector3 } from "three";
import type { Bone, Group } from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { FINGERS, MAJOR, POSE } from "./model.ts";

const clean = (name: string) =>
  name
    .toLowerCase()
    .replace(/^mixamorig\d*[:_]?/, "")
    .replace(/(_end)?(_\d+)+$/, (m, e) => (e ? "_end" : ""))
    .replace(/[^a-z0-9_]/g, "");

export type Clip = {
  name: string;
  duration: number;
  frames: number;
  fps: number;
  // per frame: 22 world deltas (xyzw), then the fingers' turns relative to their hands (30), and the hips position, metres, relative to where it stands at rest on the floor
  delta: Float32Array;
  hips: Float32Array;
  restHips: number; // hips height at rest, metres
  restQ: Quaternion[]; // the major bones' world rotations at the clip rig's rest (as loaded, before the turn to +z)
};

const FILES = import.meta.glob("/motion/*.fbx", { query: "?url", import: "default", eager: true }) as Record<string, string>;
export const clipNames = Object.keys(FILES).map((k) => k.replace(/^\/motion\/|\.fbx$/g, ""));

export const loadClip = async (name: string): Promise<Clip> => {
  const g: Group = await new FBXLoader().loadAsync(FILES[`/motion/${name}.fbx`]);
  const anim = g.animations[0];
  const bones: Bone[] = [];
  g.traverse((o) => (o as Bone).isBone && bones.push(o as Bone));
  const byName = new Map(bones.map((b) => [clean(b.name), b]));
  for (const k of MAJOR) if (!byName.has(k)) throw new Error(`${name}: no bone like ${k}`);
  // the rest pose (as loaded) in the world, and the tracks by bone
  g.updateMatrixWorld(true);
  const restQ = new Map<Bone, Quaternion>(bones.map((b) => [b, b.getWorldQuaternion(new Quaternion())]));
  const hipsBone = byName.get("hips")!;
  const restHipsP = hipsBone.getWorldPosition(new Vector3());
  // Mixamo FBX is in centimetres; other exporters (DeepMotion, Blender) may be in metres: judge by the hips height
  const unit = restHipsP.y > 5 ? 1 / 100 : 1;
  const tracks = new Map<string, { times: ArrayLike<number>; values: ArrayLike<number>; kind: string }>();
  for (const t of anim.tracks) {
    const [node, prop] = t.name.split(".");
    tracks.set(`${clean(node)}.${prop}`, { times: t.times, values: t.values, kind: prop });
  }
  const fps = 30;
  const frames = Math.max(2, Math.round(anim.duration * fps) + 1);
  const N = POSE.length;
  const delta = new Float32Array(frames * N * 4);
  const hips = new Float32Array(frames * 3);
  const local = new Map<Bone, Quaternion>(bones.map((b) => [b, b.quaternion.clone()]));
  const sample = (tr: { times: ArrayLike<number>; values: ArrayLike<number> }, t: number, n: number, out: number[]) => {
    const ts = tr.times;
    let i = 0;
    while (i < ts.length - 2 && ts[i + 1] <= t) i++;
    const w = Math.min(1, Math.max(0, (t - ts[i]) / Math.max(1e-6, ts[i + 1] - ts[i])));
    for (let c = 0; c < n; c++) out[c] = tr.values[i * n + c] * (1 - w) + tr.values[(i + 1) * n + c] * w;
  };
  const tmp: number[] = [0, 0, 0, 0];
  const world = new Map<Bone, Quaternion>();
  const rootQ = (hipsBone.parent ?? g).getWorldQuaternion(new Quaternion());
  const rootM = (hipsBone.parent ?? g).matrixWorld;
  for (let f = 0; f < frames; f++) {
    const t = Math.min(anim.duration, f / fps);
    for (const b of bones) {
      const tr = tracks.get(`${clean(b.name)}.quaternion`);
      if (tr) {
        sample(tr, t, 4, tmp);
        // (some clips have empty keys on a few bones: keep what was there)
        if (Math.hypot(tmp[0], tmp[1], tmp[2], tmp[3]) > 1e-6) local.get(b)!.set(tmp[0], tmp[1], tmp[2], tmp[3]).normalize();
      }
    }
    world.clear();
    const wq = (b: Bone): Quaternion => {
      if (world.has(b)) return world.get(b)!;
      const parent = b.parent as Bone;
      const pq = parent && (parent as Bone).isBone ? wq(parent) : rootQ;
      const q = pq.clone().multiply(local.get(b)!);
      world.set(b, q);
      return q;
    };
    MAJOR.forEach((k, i) => {
      const b = byName.get(k)!;
      let d = wq(b).clone().multiply(restQ.get(b)!.clone().invert());
      if (![d.x, d.y, d.z, d.w].every(Number.isFinite)) {
        const o = (f * N + Math.max(0, i - 1)) * 4; // the bone above it in the list (the foot, for a toe)
        d = new Quaternion(delta[o], delta[o + 1], delta[o + 2], delta[o + 3]);
      }
      delta.set([d.x, d.y, d.z, d.w], (f * N + i) * 4);
    });
    // a finger: its hand's delta undone, so it stays the hand's whatever then moves the hand (none in the clip: none)
    FINGERS.forEach((k, j) => {
      const b = byName.get(k);
      const h = byName.get(k.startsWith("left") ? "lefthand" : "righthand")!;
      let d = new Quaternion();
      if (b) {
        const dh = wq(h).clone().multiply(restQ.get(h)!.clone().invert());
        d = dh.invert().multiply(wq(b).clone().multiply(restQ.get(b)!.clone().invert()));
        if (![d.x, d.y, d.z, d.w].every(Number.isFinite)) d.identity();
      }
      delta.set([d.x, d.y, d.z, d.w], (f * N + MAJOR.length + j) * 4);
    });
    const tr = tracks.get("hips.position");
    const p = new Vector3();
    if (tr) {
      sample(tr, t, 3, tmp);
      p.set(tmp[0], tmp[1], tmp[2]).applyMatrix4(rootM);
    } else p.copy(restHipsP);
    hips.set([(p.x - restHipsP.x) * unit, p.y * unit, (p.z - restHipsP.z) * unit], f * 3);
  }
  // turn the whole clip so it begins facing +z (from where the hips face at its first frame)
  const q0 = new Quaternion(delta[0], delta[1], delta[2], delta[3]);
  const f0 = new Vector3(0, 0, 1).applyQuaternion(q0);
  const turnBy = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.atan2(f0.x, f0.z));
  const tq = new Quaternion();
  const tp = new Vector3();
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < MAJOR.length; k++) {
      const o = (f * N + k) * 4;
      tq.set(delta[o], delta[o + 1], delta[o + 2], delta[o + 3]).premultiply(turnBy);
      delta.set([tq.x, tq.y, tq.z, tq.w], o);
    }
    tp.set(hips[f * 3], hips[f * 3 + 1], hips[f * 3 + 2]).applyQuaternion(turnBy);
    hips.set([tp.x, tp.y, tp.z], f * 3);
  }
  return { name, duration: anim.duration, frames, fps, delta, hips, restHips: restHipsP.y * unit, restQ: MAJOR.map((k) => restQ.get(byName.get(k)!)!.clone()) };
};

// a clip at time t (held at its ends): deltas into q (52 quaternions, as POSE), hips into p (x and z from where it began)
export const sampleClip = (c: Clip, t: number, q: Quaternion[], p: Vector3) => {
  const f = Math.min(c.frames - 1.001, Math.max(0, t * c.fps));
  const i = Math.floor(f);
  const w = f - i;
  const d = c.delta;
  const a = new Quaternion();
  const b = new Quaternion();
  for (let k = 0; k < POSE.length; k++) {
    const o0 = (i * POSE.length + k) * 4;
    const o1 = o0 + POSE.length * 4;
    a.set(d[o0], d[o0 + 1], d[o0 + 2], d[o0 + 3]);
    b.set(d[o1], d[o1 + 1], d[o1 + 2], d[o1 + 3]);
    q[k].slerpQuaternions(a, b, w);
  }
  const h = c.hips;
  p.set(h[i * 3] * (1 - w) + h[i * 3 + 3] * w, h[i * 3 + 1] * (1 - w) + h[i * 3 + 4] * w, h[i * 3 + 2] * (1 - w) + h[i * 3 + 5] * w);
};
