// The girl who runs with a kite (pond.html). Her body is the meadow's rigged model (public/models/girl.glb, made
// in a T, Mixamo's bone names) and her run is a cycle of motion capture (100STYLE, cut by tools/cycle.py and turned
// into turns-from-rest by tools/gait.py), put on her bone by bone, its stride drawn out to her speed, her ankles set
// by two-bone IK on the ground under each foot: the hill's slope, or the water's top where the ground is under it.
// Her right arm is not the capture's: it holds the kite's string.
// Her skirt, her hair and the kite's tail are simulated once, when the page starts, over one period of the ground
// (the land repeats, and so does everything she does on it), in the frame that runs along with her at her steady
// speed: the air she runs into is most of the wind. A few seconds more are simulated and faded into the start so
// the period closes.
//
// Everything is in her own frame: metres, y up and the same as the world's, she faces +z (the world's +x), her own
// +x is the world's -z; the group carries her along.
import * as TSL from "three/tsl";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { type Bone, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Matrix4, Mesh, MeshBasicNodeMaterial, Object3D, Quaternion, type SkinnedMesh, type Texture, Vector3 } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, float, vec3, texture, uv, attribute, positionWorld, normalWorld, mix, smoothstep, step, max, abs, frontFacing } = T;

const TAU = Math.PI * 2;

type Gait = { n: number; secs: number; stride: number; leg: number; floor: number; turn: Record<string, number[]>; at: Record<string, number[]> };

export type RunnerSetup = {
  url: string;
  gait: string;
  x0: number; // her place along the world's x when a period begins
  span: number; // how far she goes in a period (the ground repeats that often), metres
  secs: number; // and how long that takes
  ground: (x: number, z: number) => number; // what her feet meet at a place of the world
  wind: [number, number, number]; // the wind in the world, m/s
  gusts: number; // whole turns of the slowest gust in a period
  kiteDip: (up: number) => number; // 0..1: how far the kite is pulled down, to go through a door after her
  // how the page lights things: surface colour and a few flags in, the picture's colour out
  paint: (o: { albedo: N; p: N; n: N; soft?: N; glow?: N }) => N;
  lin: (hex: string) => N;
  say?: (text: string) => void;
};

const FPS = 30,
  SUB = 6, // steps of the simulation in a frame
  WARM = 3, // seconds simulated before the period
  FADE = 2; // and after it, faded into its start

// ---- the cloth, the locks and the kite
const SKIRT = { rings: 13, segs: 48, waist: 0.875, length: 0.43, flare: (33 * Math.PI) / 180 };
const HAIR = { rows: [0.66, 0.34, 0.02], each: [9, 11, 12], points: 13, long: [0.46, 0.6], width: 0.062 };
const KITE = { string: 3.3, tall: 0.62, wide: 0.5, tail: 1.5, tailPoints: 16 };

export async function createRunner(S: RunnerSetup) {
  const say = S.say ?? (() => 0);
  const [gltf, gait] = await Promise.all([new GLTFLoader().loadAsync(S.url), fetch(S.gait).then((r) => r.json() as Promise<Gait>)]);
  const root = gltf.scene as Object3D;
  root.updateMatrixWorld(true);
  let body: SkinnedMesh | null = null;
  root.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) body = o as SkinnedMesh;
  });
  if (!body) throw new Error("runner: no skinned mesh");
  const mesh = body as SkinnedMesh;
  mesh.frustumCulled = false;
  const short = (n: string) => n.replace(/^mixamorig\d*[:_]?/, "");
  const bones = mesh.skeleton.bones;
  const names = bones.map((b) => short(b.name));
  const B: Record<string, Bone> = Object.fromEntries(bones.map((b, i) => [names[i], b]));
  const parentOf: Record<string, string | null> = Object.fromEntries(bones.map((b, i) => [names[i], b.parent && (b.parent as Bone).isBone ? short(b.parent.name) : null]));
  // parents before children
  const order = [...names].sort((a, b) => depth(a) - depth(b));
  function depth(n: string): number {
    const p = parentOf[n];
    return p ? depth(p) + 1 : 0;
  }
  const restQ: Record<string, Quaternion> = {},
    restP: Record<string, Vector3> = {},
    restM: Record<string, Matrix4> = {};
  for (const n of names) {
    restP[n] = new Vector3();
    restQ[n] = new Quaternion();
    B[n].matrixWorld.decompose(restP[n], restQ[n], new Vector3());
    restM[n] = B[n].matrixWorld.clone();
  }
  const hipsRest = B.Hips.position.clone();

  // ---- her hands: the model's are flat mittens on one bone each, so they are closed in the mesh itself, before it
  // is bound: past the knuckles the mitten rolls toward the palm (down in the T) round a circle, and the thumb folds
  // in over it. The right closes on the string; the left is loose.
  {
    const toMesh = mesh.matrixWorld.clone().invert();
    const pos = mesh.geometry.getAttribute("position") as BufferAttribute,
      nor = mesh.geometry.getAttribute("normal") as BufferAttribute | undefined;
    const sIdx = mesh.geometry.getAttribute("skinIndex") as BufferAttribute,
      sW = mesh.geometry.getAttribute("skinWeight") as BufferAttribute;
    const q = new URLSearchParams(location.search);
    const HANDS = [
      { side: "Right", sign: -1, curl: Number(q.get("fist") ?? 3.5), thumb: 1.25 },
      { side: "Left", sign: 1, curl: Number(q.get("loose") ?? 1.2), thumb: 0.45 },
    ];
    const v = new Vector3(),
      nv = new Vector3();
    for (const H of HANDS) {
      const bi = names.indexOf(H.side + "Hand");
      if (bi < 0) continue;
      const wrist = restP[H.side + "Hand"].clone().applyMatrix4(toMesh);
      // (the hand's length: the farthest of its vertices from the wrist)
      let len = 0;
      const mine: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (sIdx.getComponent(i, k) === bi) w += sW.getComponent(i, k);
        if (w < 0.2) continue;
        mine.push(i);
        len = Math.max(len, (pos.getX(i) - wrist.x) * H.sign);
      }
      const knuckle = len * 0.47,
        finger = len - knuckle;
      const R = finger / H.curl;
      // (the thumb: what sticks out forward past the mitten's side, folded about the hand's own line)
      for (const i of mine) {
        v.fromBufferAttribute(pos, i).sub(wrist);
        if (nor) nv.fromBufferAttribute(nor, i);
        const u = v.x * H.sign;
        const thumb = Math.min(1, Math.max(0, (v.z - 0.042) / 0.014)) * Math.min(1, Math.max(0, (len * 0.62 - u) / (len * 0.1) + 0.5));
        if (thumb > 0) {
          // folded down toward the palm and in across it
          const a = -H.thumb * thumb;
          const y = v.y,
            z = v.z - 0.042;
          v.y = y * Math.cos(a) + z * Math.sin(a);
          v.z = 0.042 + z * Math.cos(a) - y * Math.sin(a);
          if (nor) {
            const ny = nv.y,
              nz = nv.z;
            nv.y = ny * Math.cos(a) + nz * Math.sin(a);
            nv.z = nz * Math.cos(a) - ny * Math.sin(a);
          }
        } else if (u > knuckle) {
          // rolled round a circle under the palm: the angle grows with the length past the knuckles
          const t = (u - knuckle) / R;
          const rho = R + v.y;
          v.x = H.sign * (knuckle + rho * Math.sin(t));
          v.y = -R + rho * Math.cos(t);
          if (nor) {
            const nx = nv.x * H.sign,
              ny = nv.y;
            nv.x = H.sign * (nx * Math.cos(t) + ny * Math.sin(t));
            nv.y = -nx * Math.sin(t) + ny * Math.cos(t);
          }
        }
        v.add(wrist);
        pos.setXYZ(i, v.x, v.y, v.z);
        if (nor) nor.setXYZ(i, nv.x, nv.y, nv.z);
      }
    }
    pos.needsUpdate = true;
    if (nor) nor.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
  }

  // ---- the run
  const X = new Vector3(1, 0, 0),
    Y = new Vector3(0, 1, 0),
    Z = new Vector3(0, 0, 1);
  const rot = (axis: Vector3, a: number) => new Quaternion().setFromAxisAngle(axis, a);
  const total: Record<string, Quaternion> = {},
    world: Record<string, Quaternion> = {};
  for (const n of names) {
    total[n] = new Quaternion();
    world[n] = new Quaternion();
  }
  const legDir = (a: string, b: string) => restP[b].clone().sub(restP[a]).normalize();
  const LEGS = (["Left", "Right"] as const).map((s) => ({
    up: s + "UpLeg",
    leg: s + "Leg",
    foot: s + "Foot",
    toe: s + "ToeBase",
    a: restP[s + "Leg"].distanceTo(restP[s + "UpLeg"]),
    b: restP[s + "Foot"].distanceTo(restP[s + "Leg"]),
    upDir: legDir(s + "UpLeg", s + "Leg"),
    legDir: legDir(s + "Leg", s + "Foot"),
    off: restP[s + "UpLeg"].clone().sub(restP.Hips),
  }));
  const K = (LEGS[0].a + LEGS[0].b) / gait.leg; // the capture's metres in hers
  const ankleRest = restP.LeftFoot.y;
  // her legs are shorter than the dancer's: she takes quicker steps, and whole numbers of them in a period
  const cycles = Math.max(1, Math.round(S.secs / (gait.secs * Math.sqrt(K) * 1.02)));
  const strideNeed = S.span / cycles,
    stretch = strideNeed / (gait.stride * K);
  const speed = S.span / S.secs;
  const gq = (name: string, ph: number, out: Quaternion) => {
    const a = gait.turn[name];
    const f = ph * gait.n,
      i = Math.floor(f) % gait.n,
      j = (i + 1) % gait.n,
      k = f - Math.floor(f);
    const s = a[i * 4] * a[j * 4] + a[i * 4 + 1] * a[j * 4 + 1] + a[i * 4 + 2] * a[j * 4 + 2] + a[i * 4 + 3] * a[j * 4 + 3] < 0 ? -1 : 1;
    return out.set(a[i * 4] * (1 - k) + s * a[j * 4] * k, a[i * 4 + 1] * (1 - k) + s * a[j * 4 + 1] * k, a[i * 4 + 2] * (1 - k) + s * a[j * 4 + 2] * k, a[i * 4 + 3] * (1 - k) + s * a[j * 4 + 3] * k).normalize();
  };
  const ga = (name: string, ph: number, out: Vector3) => {
    const a = gait.at[name];
    const f = ph * gait.n,
      i = Math.floor(f) % gait.n,
      j = (i + 1) % gait.n,
      k = f - Math.floor(f);
    return out.set(a[i * 3] * (1 - k) + a[j * 3] * k, a[i * 3 + 1] * (1 - k) + a[j * 3 + 1] * k, a[i * 3 + 2] * (1 - k) + a[j * 3 + 2] * k);
  };
  // what is under a point of her frame when she is `up` of the way through a period
  const under = (up: number, hx: number, hz: number) => Math.max(0, S.ground(S.x0 + S.span * up + hz, -hx));

  // the kite, in her frame: up and behind her on its string, never still; pulled low to follow her through a door.
  // It flies slow figure eights across the wind, a gust now and then throws it up and over, and it shivers in
  // the buffeting air. (Every motion turns a whole number of times a period, so the loop closes)
  const kiteAz = (up: number) => {
    const a = TAU * up,
      w = a * 3 + 0.4;
    return 0.36 * Math.sin(w) + 0.1 * Math.sin(a * 7 + 1.9) + 0.025 * Math.sin(a * 13 + 0.7);
  };
  const kiteEl = (up: number) => {
    const a = TAU * up,
      w = a * 3 + 0.4;
    const burst = Math.pow(0.5 + 0.5 * Math.sin(a * 2 + 0.9), 6);
    return 0.7 + 0.1 * Math.sin(2 * w) + 0.18 * burst + 0.02 * Math.sin(a * 11 + 0.3);
  };
  const KITE_SIDE = (new URLSearchParams(location.search).get("arm") ?? "video") === "video" ? 0.3 : 0;
  const KITE_WIDE = Number(new URLSearchParams(location.search).get("kiteWide") ?? 0.75);
  // how full its sail is: it breathes with the air and fills in the gusts; slack when pulled low
  const kiteFill = (up: number) => {
    const a = TAU * up;
    const burst = Math.pow(0.5 + 0.5 * Math.sin(a * 2 + 0.9), 6);
    return (0.62 + 0.2 * Math.sin(a * 5 + 0.3) + 0.08 * Math.sin(a * 17 + 1.1) + 0.35 * burst) * (1 - 0.65 * S.kiteDip(up));
  };
  const kiteAt = (up: number, out: Vector3) => {
    const dip = S.kiteDip(up);
    const el = kiteEl(up) * (1 - dip) + 0.16 * dip;
    // (it flies over the shoulder of the hand that holds it, so the string never crosses her back: a little to
    // her right when she holds it out low at her side, as the filmed girl did)
    // (and for a stretch of each period it drifts out to her right, wide: there the kite shot looks up at it from
    // her left, and so sees its face rather than its edge)
    const x = ((up % 1) + 1) % 1;
    const sm = (a: number, b: number, v: number) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const wide = KITE_WIDE * sm(0.6, 0.72, x) * (1 - sm(0.9, 0.99, x));
    const az = (kiteAz(up) - KITE_SIDE - wide) * (1 - 0.85 * dip);
    // (the string stretches a little as it pulls)
    const L = KITE.string * (1 - 0.12 * dip) * (1 + 0.02 * Math.sin(TAU * up * 19));
    const g = under(up, 0, 0);
    return out.set(-0.18 + L * Math.cos(el) * Math.sin(az), g + 1.3 + L * Math.sin(el), -0.1 - L * Math.cos(el) * Math.cos(az));
  };

  const hipsAt = new Vector3(),
    tmpQ = new Quaternion(),
    tmpQ2 = new Quaternion(),
    tmpV = new Vector3(),
    tmpV2 = new Vector3(),
    kiteNow = new Vector3();
  const REST_R = new Vector3(-1, 0, 0); // her right arm in the T
  // the string's arm: its two lengths, and in the T the axis its elbow folds about (the forearm comes forward)
  const ARM_A = restP.RightForeArm.distanceTo(restP.RightArm),
    ARM_B = restP.RightHand.distanceTo(restP.RightForeArm);
  const HINGE_R = new Vector3(0, 1, 0);
  // a turn that takes the T's bone and hinge onto these
  // (each bone's own direction at rest: her T droops about 11 degrees, which the plain -x missed)
  const UP_REST = restP.RightForeArm.clone().sub(restP.RightArm).normalize(),
    FORE_REST = restP.RightHand.clone().sub(restP.RightForeArm).normalize();
  const boneTurn = (rest: Vector3, dir: Vector3, hinge: Vector3, out: Quaternion) => {
    const h0 = HINGE_R.clone().addScaledVector(rest, -HINGE_R.dot(rest)).normalize();
    const m0 = new Matrix4().makeBasis(rest, h0, new Vector3().crossVectors(rest, h0));
    const h = hinge.clone().addScaledVector(dir, -hinge.dot(dir)).normalize();
    const m1 = new Matrix4().makeBasis(dir, h, new Vector3().crossVectors(dir, h));
    return out.setFromRotationMatrix(m1.multiply(m0.transpose()));
  };
  const armIK = { upper: new Quaternion(), fore: new Quaternion() };
  // which arm holds the string: "video", the filmed girl's own right arm (she held her kite in it), or "reach",
  // the hand held up ahead and tugged toward the kite
  const ARM = new URLSearchParams(location.search).get("arm") ?? "video";
  const HAND_TWIST = Number(new URLSearchParams(location.search).get("twist") ?? 1.3);
  const HEAD_ROLL = Number(new URLSearchParams(location.search).get("roll") ?? 0.33); // how much of her head's lean to either side is kept
  const pose = (up: number) => {
    const ph = (((up * cycles) % 1) + 1) % 1;
    const a = TAU * up;
    const g0 = (under(up, 0, -0.3) + under(up, 0, 0) + under(up, 0, 0.3)) / 3;
    const slope = (under(up, 0, 0.5) - under(up, 0, -0.5)) / 1.0;
    const lean = rot(X, 0.07 + 0.28 * Math.max(-0.3, Math.min(0.35, slope)));
    const half = rot(X, 0.5 * (0.07 + 0.28 * Math.max(-0.3, Math.min(0.35, slope))));
    ga("Hips", ph, hipsAt);
    hipsAt.set(hipsAt.x * K, (hipsAt.y - gait.floor) * K + ankleRest + g0, hipsAt.z * K);
    kiteAt(up, kiteNow);
    for (const n of order) {
      const par = parentOf[n];
      const leg = LEGS.find((l) => l.up === n || l.leg === n || l.foot === n);
      if (leg && n === leg.up) {
        // the ankle where the capture has it, its stride drawn out, standing on what is under it
        const hip = hipsAt.clone().add(leg.off.clone().applyQuaternion(total.Hips));
        ga(leg.foot, ph, tmpV);
        const clear = (tmpV.y - gait.floor) * K;
        const at = new Vector3(tmpV.x * K, 0, tmpV.z * K * stretch);
        const here = under(up, at.x, at.z);
        at.y = here + ankleRest + clear;
        const to = at.clone().sub(hip);
        const d = Math.min(to.length(), leg.a + leg.b - 1e-4);
        const dir = to.clone().normalize();
        const pole = new Vector3(0, 0.25, 1).addScaledVector(dir, -(dir.z + 0.25 * dir.y)).normalize();
        const ca = (leg.a * leg.a + d * d - leg.b * leg.b) / (2 * leg.a * d);
        const knee = hip
          .clone()
          .addScaledVector(dir, leg.a * ca)
          .addScaledVector(pole, leg.a * Math.sqrt(Math.max(0, 1 - ca * ca)));
        const ankle = hip.clone().addScaledVector(dir, d);
        total[leg.up].setFromUnitVectors(leg.upDir, knee.clone().sub(hip).normalize());
        total[leg.leg].setFromUnitVectors(leg.legDir, ankle.clone().sub(knee).normalize());
        // the foot as the capture turns it; flat on the slope while it stands
        const stands = 1 - Math.min(1, clear / 0.06);
        const tilt = (under(up, at.x, at.z + 0.12) - under(up, at.x, at.z - 0.12)) / 0.24;
        total[leg.foot].copy(rot(X, -Math.atan(tilt) * stands)).multiply(tmpQ2.identity().slerp(gq(leg.foot, ph, tmpQ), 1 - 0.7 * stands));
      } else if (leg) {
        // (set with its thigh)
      } else if (ARM !== "video" && n === "RightShoulder") {
        // the collarbone carries the raised arm: a little up, a little forward, and still
        total[n].copy(lean).multiply(rot(Z, -0.16)).multiply(rot(Y, -0.08));
      } else if (ARM !== "video" && n === "RightArm") {
        // the string's arm: the hand held up ahead of the shoulder, tugged a little toward the kite; the elbow
        // where the two bones meet, folding out and down
        const sh = hipsAt.clone().add(restP.RightArm.clone().sub(restP.Hips).applyQuaternion(lean));
        const toK = kiteNow.clone().sub(sh).normalize();
        const sway = 0.05 * Math.sin(a * cycles * 2 + 0.6);
        const reach = new Vector3(-0.2, 0.42 + sway, 0.88 - sway * 0.5).normalize().addScaledVector(toK, 0.15).normalize();
        const hand = sh.clone().addScaledVector(reach, (ARM_A + ARM_B) * 0.8);
        const to = hand.clone().sub(sh);
        const d = Math.min(to.length(), ARM_A + ARM_B - 1e-4);
        const dir = to.normalize();
        const pole = new Vector3(-1, -0.7, -0.15).addScaledVector(dir, -new Vector3(-1, -0.7, -0.15).dot(dir)).normalize();
        const ca = (ARM_A * ARM_A + d * d - ARM_B * ARM_B) / (2 * ARM_A * d);
        const elbow = sh.clone().addScaledVector(dir, ARM_A * ca).addScaledVector(pole, ARM_A * Math.sqrt(Math.max(0, 1 - ca * ca)));
        const upper = elbow.clone().sub(sh).normalize(),
          fore = sh.clone().addScaledVector(dir, d).sub(elbow).normalize();
        // (the hinge: the axis the forearm folds about, so the bones turn about themselves the way an arm does)
        const hinge = new Vector3().crossVectors(upper, fore);
        if (hinge.lengthSq() < 1e-6) hinge.copy(pole).cross(upper);
        hinge.normalize();
        boneTurn(UP_REST, upper, hinge, armIK.upper);
        boneTurn(FORE_REST, fore, hinge, armIK.fore);
        total[n].copy(armIK.upper);
      } else if (ARM !== "video" && n === "RightForeArm") {
        total[n].copy(armIK.fore);
      } else if (ARM !== "video" && n === "RightHand") {
        // the hand turned about the forearm so the palm faces in, gripping the string, the wrist cocked up a little
        total[n].copy(armIK.fore).multiply(rot(X, HAND_TWIST)).multiply(rot(Z, 0.3));
      } else if (gait.turn[n]) {
        gq(n, ph, tmpQ);
        if (n === "Hips") total[n].copy(half).multiply(tmpQ);
        else if (n === "Head") {
          total[n].copy(half).multiply(rot(Y, 0.12 * Math.sin(a * 2 + 0.5))).multiply(rot(X, -0.1 - 0.05 * Math.sin(a * 3))).multiply(tmpQ);
          // a runner keeps her head level: the capture bends the neck to her left, and the look about turns a bowed
          // head over too, so she read as tilting her head for stretches. Keep a third of its lean to either side
          tmpV.set(0, 1, 0).applyQuaternion(total[n]);
          tmpV2.set(tmpV.x * HEAD_ROLL, tmpV.y, tmpV.z).normalize();
          total[n].premultiply(tmpQ2.setFromUnitVectors(tmpV, tmpV2));
        } else total[n].copy(lean).multiply(tmpQ);
      } else {
        total[n].copy(par ? total[par] : tmpQ.identity());
      }
      world[n].copy(total[n]).multiply(restQ[n]);
      if (par) B[n].quaternion.copy(world[par]).invert().multiply(world[n]);
      else B[n].quaternion.copy(world[n]);
    }
    B.Hips.position.copy(hipsRest).add(hipsAt).sub(restP.Hips);
  };

  // when and where each foot comes down in a cycle (her frame), for the rings on the water
  const footfalls: { phase: number; x: number; z: number }[] = [];
  for (const leg of LEGS) {
    const y = (i: number) => gait.at[leg.foot][(((i % gait.n) + gait.n) % gait.n) * 3 + 1] - gait.floor;
    for (let i = 0; i < gait.n; i++)
      if (y(i - 1) > 0.035 && y(i) <= 0.035) {
        footfalls.push({ phase: i / gait.n, x: gait.at[leg.foot][i * 3] * K, z: gait.at[leg.foot][i * 3 + 2] * K * stretch + 0.06 });
        break;
      }
  }

  // ---- what she is made of, measured from her mesh at rest
  const gp = mesh.geometry.getAttribute("position"),
    gi = mesh.geometry.getAttribute("skinIndex"),
    gw = mesh.geometry.getAttribute("skinWeight");
  const lead = new Int16Array(gp.count);
  for (let i = 0; i < gp.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (gw.getComponent(i, k) > gw.getComponent(i, best)) best = k;
    lead[i] = gi.getComponent(i, best);
  }
  const P = (i: number) => new Vector3(gp.getX(i), gp.getY(i), gp.getZ(i));
  const segDist = (p: Vector3, a: Vector3, b: Vector3) => {
    const ab = b.clone().sub(a);
    const t = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9)));
    return p.distanceTo(a.clone().addScaledVector(ab, t));
  };
  const measure = (held: string[], a: Vector3, b: Vector3, share: number, least: number) => {
    const ids = held.map((n) => names.indexOf(n));
    const d: number[] = [];
    for (let i = 0; i < gp.count; i++) if (ids.includes(lead[i])) d.push(segDist(P(i), a, b));
    d.sort((x, y) => x - y);
    return Math.max(least, d.length ? d[Math.floor(d.length * share)] : least);
  };
  const headBox = { lo: new Vector3(9, 9, 9), hi: new Vector3(-9, -9, -9) };
  {
    const ids = ["Head", "HeadTop_End", "headfront"].map((n) => names.indexOf(n));
    for (let i = 0; i < gp.count; i++)
      if (ids.includes(lead[i]) && gp.getY(i) > restP.Head.y + 0.05) {
        headBox.lo.min(P(i));
        headBox.hi.max(P(i));
      }
  }
  const headC = headBox.lo.clone().add(headBox.hi).multiplyScalar(0.5);
  const headR = (headBox.hi.x - headBox.lo.x + (headBox.hi.z - headBox.lo.z)) / 4;
  headC.y = headBox.hi.y - headR * 1.02;
  const waist = { lo: new Vector3(9, 9, 9), hi: new Vector3(-9, -9, -9) };
  for (let i = 0; i < gp.count; i++)
    if (Math.abs(gp.getY(i) - SKIRT.waist) < 0.014 && Math.abs(gp.getX(i)) < 0.22) {
      waist.lo.min(P(i));
      waist.hi.max(P(i));
    }
  const waistC = waist.lo.clone().add(waist.hi).multiplyScalar(0.5);
  const waistR = [(waist.hi.x - waist.lo.x) / 2 + 0.007, (waist.hi.z - waist.lo.z) / 2 + 0.007];

  // capsules: two joints (or a point held by a bone), a radius, and who they stop (1 the skirt, 2 the hair)
  // (`outside`: a hand, which the skirt keeps inside of: it presses the skirt in, and never ends up under it)
  type Cap = { a: string; b: string; r: number; who: number; aOff?: Vector3; bOff?: Vector3; outside?: boolean };
  const cap = (a: string, b: string, held: string[], share: number, least: number, who: number): Cap => ({ a, b, r: measure(held, restP[a], restP[b], share, least), who });
  const CAPS: Cap[] = [
    { a: "LeftUpLeg", b: "RightUpLeg", r: Math.min(0.112, measure(["Hips"], restP.LeftUpLeg, restP.RightUpLeg, 0.4, 0.09)), who: 1 },
    cap("Hips", "Spine1", ["Hips", "Spine"], 0.6, 0.08, 3),
    cap("Spine1", "Neck", ["Spine1", "Spine2"], 0.6, 0.08, 2),
    cap("LeftUpLeg", "LeftLeg", ["LeftUpLeg"], 0.7, 0.05, 1),
    cap("RightUpLeg", "RightLeg", ["RightUpLeg"], 0.7, 0.05, 1),
    cap("LeftLeg", "LeftFoot", ["LeftLeg"], 0.7, 0.04, 1),
    cap("RightLeg", "RightFoot", ["RightLeg"], 0.7, 0.04, 1),
    cap("LeftArm", "LeftForeArm", ["LeftArm"], 0.7, 0.03, 3),
    cap("RightArm", "RightForeArm", ["RightArm"], 0.7, 0.03, 2),
    cap("LeftForeArm", "LeftHand", ["LeftForeArm"], 0.7, 0.028, 1),
    { ...cap("LeftHand", "LeftHandMiddle4", ["LeftHand"], 0.6, 0.028, 1), outside: true },
    cap("RightForeArm", "RightHand", ["RightForeArm"], 0.7, 0.028, 1),
    { ...cap("RightHand", "RightHandMiddle4", ["RightHand"], 0.6, 0.028, 1), outside: true },
    { a: "LeftArm", b: "RightArm", r: 0.062, who: 2 },
    cap("Neck", "Head", ["Neck"], 0.6, 0.04, 2),
    { a: "Head", b: "Head", r: headR + 0.004, who: 2, aOff: headC.clone().sub(restP.Head), bOff: headC.clone().sub(restP.Head) },
  ];

  // ---- the particles: the skirt's vertices, the locks' points, the kite's tail
  const nSkirt = SKIRT.rings * SKIRT.segs;
  const locks: { dir: Vector3; long: number; wide: number; r: number }[] = [];
  {
    let k = 0;
    const rnd = (n: number) => {
      const x = Math.sin((k + 1) * 127.1 + n * 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    HAIR.rows.forEach((up, row) => {
      const n = HAIR.each[row];
      for (let j = 0; j < n; j++, k++) {
        const az = ((j + 0.5 + (rnd(1) - 0.5) * 0.5) / n - 0.5) * 2 * (1.95 - row * 0.1);
        const el = up + (rnd(2) - 0.5) * 0.14;
        const dir = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
        locks.push({ dir, long: HAIR.long[0] + (HAIR.long[1] - HAIR.long[0]) * rnd(3) + (2 - row) * 0.02, wide: HAIR.width * (0.85 + 0.4 * rnd(4)), r: rnd(5) });
      }
    });
  }
  const nHair = locks.length * HAIR.points;
  const tail0 = nSkirt + nHair;
  const NP = tail0 + KITE.tailPoints;
  const x = new Float32Array(NP * 3),
    prev = new Float32Array(NP * 3),
    v = new Float32Array(NP * 3),
    w = new Float32Array(NP).fill(1), // 0: held
    who = new Uint8Array(NP),
    drag = new Float32Array(NP);
  // held points: what carries them (0 hips, 1 head, 2 the kite) and where they are in its rest
  const held: { i: number; by: 0 | 1 | 2; at: Vector3 }[] = [];
  const cons: number[] = []; // i, j, rest, compliance
  const link = (i: number, j: number, soft: number) => {
    const d = Math.hypot(x[i * 3] - x[j * 3], x[i * 3 + 1] - x[j * 3 + 1], x[i * 3 + 2] - x[j * 3 + 2]);
    cons.push(i, j, d, soft);
  };
  const sk = (r: number, s: number) => r * SKIRT.segs + (((s % SKIRT.segs) + SKIRT.segs) % SKIRT.segs);
  for (let r = 0; r < SKIRT.rings; r++)
    for (let s = 0; s < SKIRT.segs; s++) {
      const l = (r / (SKIRT.rings - 1)) * SKIRT.length,
        a = (s / SKIRT.segs) * TAU;
      const out = l * Math.sin(SKIRT.flare);
      const i = sk(r, s);
      x[i * 3] = waistC.x + (waistR[0] + out) * Math.cos(a);
      x[i * 3 + 1] = SKIRT.waist - l * Math.cos(SKIRT.flare);
      x[i * 3 + 2] = waistC.z + (waistR[1] + out) * Math.sin(a);
      who[i] = 1;
      if (r === 0) {
        w[i] = 0;
        held.push({ i, by: 0, at: new Vector3(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]) });
      }
    }
  for (let r = 0; r < SKIRT.rings; r++)
    for (let s = 0; s < SKIRT.segs; s++) {
      link(sk(r, s), sk(r, s + 1), 0);
      link(sk(r, s), sk(r, s + 2), 1.5e-4);
      if (r + 1 < SKIRT.rings) {
        link(sk(r, s), sk(r + 1, s), 0);
        link(sk(r, s), sk(r + 1, s + 1), 3e-5);
        link(sk(r, s), sk(r + 1, s - 1), 3e-5);
      }
      if (r + 2 < SKIRT.rings) link(sk(r, s), sk(r + 2, s), 1.5e-4);
    }
  locks.forEach((L, k) => {
    const seg = L.long / (HAIR.points - 1);
    const from = headC.clone().addScaledVector(L.dir, headR * 0.98);
    const down = new Vector3(0, -1, 0).addScaledVector(L.dir, L.dir.y).normalize();
    const first = down.clone().multiplyScalar(0.8).addScaledVector(L.dir, 0.35).normalize();
    for (let j = 0; j < HAIR.points; j++) {
      const i = nSkirt + k * HAIR.points + j;
      const p = j < 2 ? from.clone().addScaledVector(first, seg * j) : new Vector3(x[(i - 1) * 3], x[(i - 1) * 3 + 1] - seg, x[(i - 1) * 3 + 2]);
      x[i * 3] = p.x;
      x[i * 3 + 1] = p.y;
      x[i * 3 + 2] = p.z;
      who[i] = 2;
      drag[i] = 0.8 + 0.5 * L.r + 0.25 * (j / HAIR.points);
      if (j < 2) {
        w[i] = 0;
        held.push({ i, by: 1, at: p });
      }
    }
    for (let j = 0; j + 1 < HAIR.points; j++) {
      const i = nSkirt + k * HAIR.points + j;
      link(i, i + 1, 0);
      if (j + 2 < HAIR.points) link(i, i + 2, 4e-5);
    }
  });
  {
    // the tail hangs from the kite's foot
    kiteAt(0, tmpV);
    const seg = KITE.tail / (KITE.tailPoints - 1);
    for (let j = 0; j < KITE.tailPoints; j++) {
      const i = tail0 + j;
      x[i * 3] = tmpV.x;
      x[i * 3 + 1] = tmpV.y - KITE.tall * 0.6 - seg * j;
      x[i * 3 + 2] = tmpV.z;
      who[i] = 4;
      drag[i] = 1.6 + 0.6 * (j / KITE.tailPoints);
      if (j === 0) {
        w[i] = 0;
        held.push({ i, by: 2, at: new Vector3() });
      }
    }
    for (let j = 0; j + 1 < KITE.tailPoints; j++) {
      link(tail0 + j, tail0 + j + 1, 0);
      if (j + 2 < KITE.tailPoints) link(tail0 + j, tail0 + j + 2, 3e-4);
    }
  }
  prev.set(x);
  const C = new Float32Array(cons);
  const nC = C.length / 4;

  // ---- her body through a period: the capsules' ends and the carrying bones, and the kite, every frame
  const NF = Math.round(S.secs * FPS);
  const capAt = new Float32Array(NF * CAPS.length * 6);
  const carry = [new Float32Array(NF * 12), new Float32Array(NF * 12)];
  const kiteFoot = new Float32Array(NF * 3);
  // the string comes out of her fist: most of the way from the wrist to the end of the hand bone
  const fistTip = new Vector3();
  const fistAt = (out: Vector3) => {
    out.setFromMatrixPosition(B.RightHand.matrixWorld);
    return B.RightHandMiddle4 ? out.lerp(fistTip.setFromMatrixPosition(B.RightHandMiddle4.matrixWorld), 0.7) : out;
  };
  const kiteFrame = (up: number, at: Vector3, hand: Vector3, right: Vector3, upV: Vector3, face: Vector3) => {
    // its face is to the string, tipped back to ride the air, more as it fills; it rocks slowly
    kiteAt(up, at);
    const s = at.clone().sub(hand).normalize();
    face
      .copy(s)
      .multiplyScalar(-1)
      .add(tmpV2.set(0, 0.5 + 0.08 * kiteFill(up) + 0.05 * Math.sin(TAU * up * 9 + 0.5), 0))
      .normalize();
    upV.set(0, 1, 0).addScaledVector(face, -face.y).normalize();
    right.crossVectors(upV, face).normalize();
    // it noses into the way it is going across the sky (a kite turns its head where it flies): the nose leans
    // toward its own motion in the plane of the sail, the more the faster
    const e = 0.004;
    const v = kiteAt(up + e, new Vector3()).sub(kiteAt(up - e, new Vector3()));
    const across = v.dot(right),
      upward = v.dot(upV);
    const fast = Math.min(1, Math.hypot(across, upward) / 0.06);
    const lead = Math.atan2(across, Math.max(0.02, Math.abs(upward) + 0.03)) * 0.7 * fast;
    const roll = Math.max(-0.75, Math.min(0.75, -lead)) + 0.05 * Math.sin(TAU * up * 11 + 1.2) + 0.03 * Math.sin(TAU * up * 17);
    const r2 = right
      .clone()
      .multiplyScalar(Math.cos(roll))
      .addScaledVector(upV, Math.sin(roll));
    upV.multiplyScalar(Math.cos(roll)).addScaledVector(right, -Math.sin(roll));
    right.copy(r2);
  };
  const handNow = new Vector3(),
    kR = new Vector3(),
    kU = new Vector3(),
    kF = new Vector3();
  {
    const m = new Matrix4(),
      p = new Vector3();
    const carriers = ["Hips", "Head"];
    for (let f = 0; f < NF; f++) {
      pose(f / NF);
      root.updateMatrixWorld(true);
      CAPS.forEach((c, k) => {
        (["a", "b"] as const).forEach((e, h) => {
          const off = e === "a" ? c.aOff : c.bOff;
          p.setFromMatrixPosition(B[c[e]].matrixWorld);
          if (off) p.add(off.clone().applyQuaternion(world[c[e]].clone().multiply(restQ[c[e]].clone().invert())));
          capAt.set([p.x, p.y, p.z], (f * CAPS.length + k) * 6 + h * 3);
        });
      });
      carriers.forEach((n, k) => {
        m.copy(B[n].matrixWorld).multiply(restM[n].clone().invert());
        const e = m.elements;
        carry[k].set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], f * 12);
      });
      fistAt(handNow);
      kiteFrame(f / NF, p, handNow, kR, kU, kF);
      p.addScaledVector(kU, -KITE.tall * 0.62);
      kiteFoot.set([p.x, p.y, p.z], f * 3);
    }
  }

  // ---- the air, in her frame: the wind of the world less her own speed, and gusts that travel with the wind
  const WX = -S.wind[2],
    WY = S.wind[1],
    WZ = S.wind[0] - speed;
  const W0 = Math.hypot(S.wind[0], S.wind[2]) + 0.8;
  const windAt = (up: number, px: number, py: number, pz: number, out: Float32Array) => {
    const a = TAU * up;
    const d = pz,
      c = px;
    const g = S.gusts;
    const gust = 0.34 * Math.sin(a * g + 0.5 * d) + 0.2 * Math.sin(a * g * 3 - 1.5 * c + 2.5) + 0.16 * Math.sin(a * g * 13 - 5.2 * d + 2.1 * py);
    const side = 0.26 * Math.sin(a * g * 7 - 3.1 * d + 1.3) + 0.17 * Math.sin(a * g * 11 - 6 * d + 4 * py);
    const lift = 0.06 + 0.13 * Math.sin(a * g * 9 - 4 * d) + 0.09 * Math.sin(a * g * 12 + 7 * c);
    out[0] = WX + W0 * side;
    out[1] = WY + W0 * lift;
    out[2] = WZ * (1 + gust * 0.5) - W0 * gust * 0.5;
  };

  // ---- the simulation: small steps, each solving every link once (XPBD), then her body
  const rec = new Float32Array((NF + FADE * FPS) * NP * 3);
  {
    const dt = 1 / FPS / SUB;
    const wv = new Float32Array(3),
      air = new Float32Array(NP * 3);
    const ends = new Float32Array(CAPS.length * 6);
    const nrm = new Float32Array(nSkirt * 3);
    const PUFF = 2.6, // how hard the air presses on cloth it meets face on (1/s)
      SLIP = 0.2, // and along it
      BLOW = 2.2; // and on hair
    const advance = (frame: number, sub: number) => {
      const fa = ((frame % NF) + NF) % NF,
        fb = (fa + 1) % NF,
        k = sub / SUB;
      const u = (fa + k) / NF;
      for (let i = 0; i < ends.length; i++) ends[i] = capAt[fa * ends.length + i] * (1 - k) + capAt[fb * ends.length + i] * k;
      for (let r = 0; r < SKIRT.rings; r++)
        for (let s = 0; s < SKIRT.segs; s++) {
          const i = sk(r, s) * 3,
            e = sk(r, s + 1) * 3,
            wst = sk(r, s - 1) * 3,
            up = sk(Math.max(r - 1, 0), s) * 3,
            dn = sk(Math.min(r + 1, SKIRT.rings - 1), s) * 3;
          const ax = x[e] - x[wst],
            ay = x[e + 1] - x[wst + 1],
            az = x[e + 2] - x[wst + 2];
          const bx = x[dn] - x[up],
            by = x[dn + 1] - x[up + 1],
            bz = x[dn + 2] - x[up + 2];
          let nx = by * az - bz * ay,
            ny = bz * ax - bx * az,
            nz = bx * ay - by * ax;
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          nx /= l;
          ny /= l;
          nz /= l;
          nrm[i] = nx;
          nrm[i + 1] = ny;
          nrm[i + 2] = nz;
        }
      for (let i = 0; i < NP; i++) {
        if (w[i] === 0) continue;
        const o = i * 3;
        if (sub === 0) {
          windAt(u, x[o], x[o + 1], x[o + 2], wv);
          air[o] = wv[0];
          air[o + 1] = wv[1];
          air[o + 2] = wv[2];
        }
        const rx = air[o] - v[o],
          ry = air[o + 1] - v[o + 1],
          rz = air[o + 2] - v[o + 2];
        let ax = 0,
          ay = -9.8,
          az = 0;
        if (who[i] === 1) {
          const f = (rx * nrm[o] + ry * nrm[o + 1] + rz * nrm[o + 2]) * PUFF;
          ax += f * nrm[o] + rx * SLIP;
          ay += f * nrm[o + 1] + ry * SLIP;
          az += f * nrm[o + 2] + rz * SLIP;
        } else {
          const b = BLOW * drag[i];
          ax += rx * b;
          ay += ry * b;
          az += rz * b;
          if (who[i] === 4) ay += 6.5; // (a ribbon weighs next to nothing)
        }
        v[o] += ax * dt;
        v[o + 1] += ay * dt;
        v[o + 2] += az * dt;
        prev[o] = x[o];
        prev[o + 1] = x[o + 1];
        prev[o + 2] = x[o + 2];
        x[o] += v[o] * dt;
        x[o + 1] += v[o + 1] * dt;
        x[o + 2] += v[o + 2] * dt;
      }
      // what is held goes with what holds it
      for (const h of held) {
        const o = h.i * 3;
        if (h.by === 2) {
          for (let c = 0; c < 3; c++) {
            prev[o + c] = x[o + c];
            x[o + c] = kiteFoot[fa * 3 + c] * (1 - k) + kiteFoot[fb * 3 + c] * k;
          }
          continue;
        }
        const m = carry[h.by];
        for (let c = 0; c < 3; c++) {
          const ra = fa * 12 + c * 4,
            rb = fb * 12 + c * 4;
          const at = (q: number) => m[q] * h.at.x + m[q + 1] * h.at.y + m[q + 2] * h.at.z + m[q + 3];
          prev[o + c] = x[o + c];
          x[o + c] = at(ra) * (1 - k) + at(rb) * k;
        }
      }
      const idt2 = 1 / (dt * dt);
      for (let it = 0; it < 2; it++)
        for (let q = 0; q < nC; q++) {
          const i = C[q * 4],
            j = C[q * 4 + 1];
          const wi = w[i],
            wj = w[j];
          if (wi + wj === 0) continue;
          const a = i * 3,
            b = j * 3;
          const ex = x[a] - x[b],
            ey = x[a + 1] - x[b + 1],
            ez = x[a + 2] - x[b + 2];
          const l = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-9;
          const lam = -(l - C[q * 4 + 2]) / (wi + wj + C[q * 4 + 3] * idt2) / l;
          x[a] += ex * lam * wi;
          x[a + 1] += ey * lam * wi;
          x[a + 2] += ez * lam * wi;
          x[b] -= ex * lam * wj;
          x[b + 1] -= ey * lam * wj;
          x[b + 2] -= ez * lam * wj;
        }
      // her body
      for (let i = 0; i < tail0; i++) {
        if (w[i] === 0) continue;
        const o = i * 3;
        const mine = who[i],
          pad = mine === 1 ? 0.008 : 0.011;
        for (let c = 0; c < CAPS.length; c++) {
          if (!(CAPS[c].who & mine)) continue;
          const e = c * 6;
          const abx = ends[e + 3] - ends[e],
            aby = ends[e + 4] - ends[e + 1],
            abz = ends[e + 5] - ends[e + 2];
          const ll = abx * abx + aby * aby + abz * abz;
          let t = ll > 1e-9 ? ((x[o] - ends[e]) * abx + (x[o + 1] - ends[e + 1]) * aby + (x[o + 2] - ends[e + 2]) * abz) / ll : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = x[o] - ends[e] - abx * t,
            qy = x[o + 1] - ends[e + 1] - aby * t,
            qz = x[o + 2] - ends[e + 2] - abz * t;
          const d = Math.sqrt(qx * qx + qy * qy + qz * qz),
            R = CAPS[c].r + pad;
          if (CAPS[c].outside && mine === 1) {
            // out from her middle, level, at the cloth: the cloth must be at least R further in than the hand.
            // Wider than the hand by the cloth's own spacing, so that a hand cannot slip between two points
            let ox = x[o] - (ends[0] + ends[3]) / 2,
              oz = x[o + 2] - (ends[2] + ends[5]) / 2;
            const ol = Math.hypot(ox, oz) || 1;
            ox /= ol;
            oz /= ol;
            const qo = qx * ox + qz * oz;
            const side = Math.sqrt(Math.max(0, d * d - qo * qo));
            const Rh = R + 0.015;
            // (only where there is room for cloth between the hand and her: else it is an ordinary capsule, and
            // pushing cloth in would trap it between her legs)
            const room = ol + (-Rh - qo) > 0.17;
            if (room) {
              if (side < Rh && qo > -Rh && qo < 0.05) {
                const shift = -Rh - qo;
                x[o] += ox * shift;
                x[o + 2] += oz * shift;
              }
              continue;
            }
          }
          if (d < R && d > 1e-6) {
            const push = (R - d) / d;
            x[o] += qx * push;
            x[o + 1] += qy * push;
            x[o + 2] += qz * push;
            const nx = qx / d,
              ny = qy / d,
              nz = qz / d;
            const mx = x[o] - prev[o],
              my = x[o + 1] - prev[o + 1],
              mz = x[o + 2] - prev[o + 2];
            const along = mx * nx + my * ny + mz * nz;
            const grip = 0.25;
            x[o] -= (mx - nx * along) * grip;
            x[o + 1] -= (my - ny * along) * grip;
            x[o + 2] -= (mz - nz * along) * grip;
          }
        }
      }
      const still = 1 - 0.6 * dt;
      for (let i = 0; i < NP * 3; i++) v[i] = ((x[i] - prev[i]) / dt) * still;
    };
    const t0 = performance.now();
    const first = -WARM * FPS,
      last = NF + FADE * FPS;
    for (let f = first; f < last; f++) {
      for (let s = 0; s < SUB; s++) advance(f, s);
      if (f >= 0) rec.set(x, f * NP * 3);
      if ((f - first) % 200 === 0) {
        say(`a wind in her hair ${Math.round(((f - first) / (last - first)) * 100)}%`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    for (let f = 0; f < FADE * FPS; f++) {
      const k = f / (FADE * FPS),
        e = k * k * (3 - 2 * k);
      const a = f * NP * 3,
        b = (NF + f) * NP * 3;
      for (let i = 0; i < NP * 3; i++) rec[a + i] = rec[b + i] * (1 - e) + rec[a + i] * e;
    }
    console.log(
      `portal pond: she takes ${cycles} strides of ${strideNeed.toFixed(2)} m a period (the capture's drawn out ${stretch.toFixed(2)}x), ${speed.toFixed(2)} m/s; skirt, ${locks.length} locks and the kite's tail baked in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
  }

  // ---- how she is drawn
  const POPPY = S.lin("#d3241b");
  const group = new Object3D();
  group.rotation.y = Math.PI / 2;
  group.add(root);
  {
    const old = mesh.material as unknown as { map: Texture };
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = Fn(() => {
      const c = texture(old.map, uv()).rgb.toVar();
      const red = smoothstep(0.08, 0.2, c.r.sub(max(c.g, c.b))).mul(step(c.g, 0.2));
      c.assign(mix(c, POPPY, red));
      // the scalp is painted black on the body: give it the locks' colour and light, so the head is one hair
      const scalp = smoothstep(0.1, 0.05, max(c.r, max(c.g, c.b)));
      c.assign(mix(c, S.lin("#1a1824"), scalp));
      return S.paint({ albedo: c, p: positionWorld, n: normalWorld, glow: scalp });
    })();
    mesh.material = mat as never;
  }

  // the skirt
  const skirtGeo = new BufferGeometry();
  const skirtP = new BufferAttribute(new Float32Array(nSkirt * 3), 3),
    skirtN = new BufferAttribute(new Float32Array(nSkirt * 3), 3);
  {
    skirtGeo.setAttribute("position", skirtP);
    skirtGeo.setAttribute("normal", skirtN);
    const idx: number[] = [];
    for (let r = 0; r + 1 < SKIRT.rings; r++)
      for (let s = 0; s < SKIRT.segs; s++) idx.push(sk(r, s), sk(r, s + 1), sk(r + 1, s), sk(r, s + 1), sk(r + 1, s + 1), sk(r + 1, s));
    skirtGeo.setIndex(idx);
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    // (its inside is in its own shade)
    mat.colorNode = S.paint({ albedo: POPPY, p: positionWorld, n: normalWorld.mul(T.select(frontFacing, float(1), float(-1))), soft: T.select(frontFacing, float(1), float(0.35)) });
    const m = new Mesh(skirtGeo, mat);
    m.frustumCulled = false;
    group.add(m);
  }

  // ribbons with a ridge down the middle, three vertices across: the locks, and the kite's tail
  const ribbon = (count: number, points: number) => {
    const geo = new BufferGeometry();
    const P3 = new BufferAttribute(new Float32Array(count * points * 9), 3),
      N3 = new BufferAttribute(new Float32Array(count * points * 9), 3);
    geo.setAttribute("position", P3);
    geo.setAttribute("normal", N3);
    const lay = new Float32Array(count * points * 9); // across (-1..1), along (0..1), its own number
    const idx: number[] = [];
    for (let k = 0; k < count; k++)
      for (let j = 0; j < points; j++)
        for (let c = 0; c < 3; c++) {
          const o = ((k * points + j) * 3 + c) * 3;
          lay[o] = c - 1;
          lay[o + 1] = j / (points - 1);
          lay[o + 2] = count > 1 ? locks[k].r : 0.5;
          if (j + 1 < points && c < 2) {
            const a = (k * points + j) * 3 + c,
              b = a + 3;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
          }
        }
    geo.setAttribute("lay", new BufferAttribute(lay, 3));
    geo.setIndex(idx);
    return { geo, P3, N3 };
  };
  const hair = ribbon(locks.length, HAIR.points);
  {
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.colorNode = Fn(() => {
      const lay = attribute("lay", "vec3");
      // black with a blue in it, and a few strands that take the light
      const strand = step(0.9, abs(T.fract(lay.x.mul(1.3).add(lay.z.mul(7))).sub(0.5)).mul(2)).mul(smoothstep(0.05, 0.3, lay.y));
      return S.paint({ albedo: mix(S.lin("#1a1824"), S.lin("#3b3a58"), strand.mul(0.8)), p: positionWorld, n: normalWorld.mul(T.select(frontFacing, float(1), float(-1))), glow: float(1) });
    })();
    const m = new Mesh(hair.geo, mat);
    m.frustumCulled = false;
    group.add(m);
  }
  const tail = ribbon(1, KITE.tailPoints);
  {
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.colorNode = S.paint({ albedo: POPPY, p: positionWorld, n: normalWorld.mul(T.select(frontFacing, float(1), float(-1))), soft: float(0.8) });
    const m = new Mesh(tail.geo, mat);
    m.frustumCulled = false;
    group.add(m);
  }

  // the kite: a diamond sail on a spine and a cross spar, a grid that fills with air: each half bellies out between
  // the spine and its edge, the spar bows back, the trailing edges flutter. Red above, sunny yellow below, a cream
  // sun at the crossing, the sticks dark
  const SAIL = 14;
  const kiteGeo = new BufferGeometry();
  const sailP = new BufferAttribute(new Float32Array((SAIL + 1) * (SAIL + 1) * 3), 3).setUsage(DynamicDrawUsage);
  const sailN = new BufferAttribute(new Float32Array((SAIL + 1) * (SAIL + 1) * 3), 3).setUsage(DynamicDrawUsage);
  // (c across, -1 left to 1 right; t down the spine, -1 top to 1 bottom: the square's grid laid on the diamond)
  const sailCT = new Float32Array((SAIL + 1) * (SAIL + 1) * 2);
  {
    const idx: number[] = [];
    for (let j = 0; j <= SAIL; j++)
      for (let i = 0; i <= SAIL; i++) {
        const a = i / SAIL,
          b = j / SAIL;
        sailCT.set([a - b, a + b - 1], (j * (SAIL + 1) + i) * 2);
        if (i < SAIL && j < SAIL) {
          const k = j * (SAIL + 1) + i;
          idx.push(k, k + 1, k + SAIL + 1, k + 1, k + SAIL + 2, k + SAIL + 1);
        }
      }
    kiteGeo.setAttribute("position", sailP);
    kiteGeo.setAttribute("normal", sailN);
    kiteGeo.setAttribute("ct", new BufferAttribute(sailCT, 2));
    kiteGeo.setIndex(idx);
  }
  // the sail's shape at a moment (its own frame: x across, y up its spine, z out of its face, toward her)
  const sailShape = (up: number) => {
    const hw = KITE.wide / 2,
      top = KITE.tall * 0.38,
      bot = KITE.tall * 0.62;
    const fill = kiteFill(up);
    const deep = 0.085 * fill,
      bow = 0.05 + 0.05 * fill,
      bend = 0.02 * fill;
    const ph = TAU * up;
    const P = sailP.array as Float32Array;
    for (let k = 0; k < sailCT.length / 2; k++) {
      const c = sailCT[k * 2],
        t = sailCT[k * 2 + 1];
      const span = Math.max(1e-4, 1 - Math.abs(t));
      // the belly of each half, between spine and edge; the spar bowed back at its tips; the spine flexed
      let z = -deep * span * Math.sin((Math.PI * Math.min(Math.abs(c), span)) / span) - bow * c * c - bend * (1 - t * t);
      // the trailing edges flutter: a ripple running out along them, only near the edge, below the spar
      const edge = Math.max(0, 1 - (1 - Math.abs(c) - Math.abs(t)) / 0.18) * Math.max(0, t);
      z += edge * (0.008 + 0.007 * fill) * Math.sin(ph * 60 - (Math.abs(c) - t) * 9 + (c > 0 ? 0 : 1.7));
      P[k * 3] = c * hw;
      P[k * 3 + 1] = t < 0 ? -t * top : -t * bot;
      P[k * 3 + 2] = z;
    }
    sailP.needsUpdate = true;
    kiteGeo.computeVertexNormals();
    sailN.needsUpdate = true;
  };
  sailShape(0);
  const kite = new Mesh(kiteGeo, new MeshBasicNodeMaterial());
  {
    const mat = kite.material as MeshBasicNodeMaterial;
    mat.side = DoubleSide;
    mat.colorNode = Fn(() => {
      const ct = attribute("ct", "vec2");
      const c = ct.x,
        t = ct.y;
      const SUNNY = S.lin("#f2b632"),
        CREAM = S.lin("#f6ead2"),
        STICK = S.lin("#3a2a2a");
      const col = mix(POPPY, SUNNY, step(0, t)).toVar();
      // (a shade between the halves, so the fold of the spine reads)
      col.mulAssign(mix(1, 0.86, step(0, c)));
      // the sun at the crossing, and a cream hem round the edge
      const r = T.length(T.vec2(c.mul(1.15), t));
      col.assign(mix(col, CREAM, T.smoothstep(0.25, 0.23, r)));
      col.assign(mix(col, CREAM, T.smoothstep(0.93, 0.95, T.abs(c).add(T.abs(t)))));
      // the sticks
      const stick = T.max(T.smoothstep(0.03, 0.015, T.abs(c)), T.smoothstep(0.03, 0.015, T.abs(t)));
      col.assign(mix(col, STICK, stick.mul(0.85)));
      return S.paint({ albedo: col, p: positionWorld, n: normalWorld.mul(T.select(frontFacing, float(1), float(-1))), soft: float(0.85) });
    })();
    kite.frustumCulled = false;
    kite.matrixAutoUpdate = false;
    group.add(kite);
  }
  // bows tied along the tail: two cream wings at a knot, each flapping on its own
  const BOWS = [0.27, 0.5, 0.72, 0.92];
  const bowP = new BufferAttribute(new Float32Array(BOWS.length * 6 * 3), 3).setUsage(DynamicDrawUsage);
  {
    const g = new BufferGeometry();
    g.setAttribute("position", bowP);
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.colorNode = S.paint({ albedo: S.lin("#f6ead2"), p: positionWorld, n: vec3(0, 1, 0), soft: float(0.9) });
    const m = new Mesh(g, mat);
    m.frustumCulled = false;
    group.add(m);
  }
  const tmpB = new Vector3();
  const bowsAt = (up: number) => {
    const B = bowP.array as Float32Array;
    const at = (j: number) => tmpB.set(now[(tail0 + j) * 3], now[(tail0 + j) * 3 + 1], now[(tail0 + j) * 3 + 2]);
    BOWS.forEach((s, k) => {
      const x = s * (KITE.tailPoints - 1),
        j = Math.min(KITE.tailPoints - 2, Math.floor(x)),
        f = x - j;
      const knot = at(j).clone().lerp(at(j + 1), f);
      const along = at(j + 1).clone().sub(at(j)).normalize();
      // across: level, square to the tail
      const side = new Vector3(0, 1, 0).cross(along);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      side.normalize();
      const flap = 0.5 + 0.35 * Math.sin(TAU * up * (23 + 4 * k) + k * 1.9);
      const out = new Vector3().crossVectors(along, side).normalize();
      const L = 0.075,
        W = 0.035;
      [-1, 1].forEach((sgn, w) => {
        const tip = knot.clone().addScaledVector(side, sgn * L * Math.cos(flap * 0.6)).addScaledVector(out, L * Math.sin(flap * 0.6) * 0.8);
        const a = tip.clone().addScaledVector(along, W),
          b = tip.clone().addScaledVector(along, -W);
        B.set([knot.x, knot.y, knot.z, a.x, a.y, a.z, b.x, b.y, b.z], (k * 6 + w * 3) * 3);
      });
    });
    bowP.needsUpdate = true;
  };
  const STRING = 20;
  const stringGeo = new BufferGeometry();
  const stringP = new BufferAttribute(new Float32Array(STRING * 2 * 3), 3);
  {
    stringGeo.setAttribute("position", stringP);
    const idx: number[] = [];
    for (let j = 0; j + 1 < STRING; j++) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    stringGeo.setIndex(idx);
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    mat.colorNode = S.paint({ albedo: S.lin("#3a3340"), p: positionWorld, n: vec3(0, 1, 0), soft: float(1) });
    const m = new Mesh(stringGeo, mat);
    m.frustumCulled = false;
    group.add(m);
  }

  // ---- a frame: `up` is how far through a period she is; eye: where the picture is seen from (the world's)
  const now = new Float32Array(NP * 3);
  const tg = new Vector3(),
    nm = new Vector3(),
    sd = new Vector3(),
    last = new Vector3(),
    turnQ = new Quaternion(),
    kitePos = new Vector3(),
    basis = new Matrix4();
  const strip = (P3: BufferAttribute, N3: BufferAttribute, li: number, points: number, first: number, wide: number, start: Vector3 | null, tip: number) => {
    const hp = P3.array as Float32Array,
      hn = N3.array as Float32Array;
    const at = (j: number) => (first + j) * 3;
    const o0 = at(0),
      o1 = at(1);
    tg.set(now[o1] - now[o0], now[o1 + 1] - now[o0 + 1], now[o1 + 2] - now[o0 + 2]).normalize();
    if (start) nm.copy(start);
    else nm.set(0.3, 0.2, 1);
    nm.addScaledVector(tg, -nm.dot(tg)).normalize();
    last.copy(tg);
    for (let j = 0; j < points; j++) {
      const o = at(j),
        q = at(Math.min(j + 1, points - 1)),
        p = at(Math.max(j - 1, 0));
      tg.set(now[q] - now[p], now[q + 1] - now[p + 1], now[q + 2] - now[p + 2]).normalize();
      turnQ.setFromUnitVectors(last, tg);
      nm.applyQuaternion(turnQ);
      nm.addScaledVector(tg, -nm.dot(tg)).normalize();
      last.copy(tg);
      sd.crossVectors(tg, nm);
      const s = j / (points - 1);
      const half = wide * 0.5 * (0.55 + 0.45 * Math.min(1, s * 5)) * Math.pow(Math.max(0, 1 - Math.pow(s, 2.4) * tip), 0.8);
      for (let c = 0; c < 3; c++) {
        const v9 = ((li * points + j) * 3 + c) * 3;
        const side = (c - 1) * half,
          ridge = c === 1 ? half * 0.45 : 0;
        hp[v9] = now[o] + sd.x * side + nm.x * ridge;
        hp[v9 + 1] = now[o + 1] + sd.y * side + nm.y * ridge;
        hp[v9 + 2] = now[o + 2] + sd.z * side + nm.z * ridge;
        const tilt = (c - 1) * 0.7;
        const nx = nm.x + sd.x * tilt,
          ny = nm.y + sd.y * tilt,
          nz = nm.z + sd.z * tilt;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        hn[v9] = nx / l;
        hn[v9 + 1] = ny / l;
        hn[v9 + 2] = nz / l;
      }
    }
    P3.needsUpdate = true;
    N3.needsUpdate = true;
  };
  const state = { hips: new Vector3(), head: new Vector3(), hand: new Vector3(), kite: new Vector3(), kiteFace: new Vector3(), x: 0 };
  const update = (upIn: number, eye?: Vector3) => {
    const up = ((upIn % 1) + 1) % 1;
    pose(up);
    group.position.set(S.x0 + S.span * upIn, 0, 0); // (the ground repeats; she goes on)
    group.updateMatrixWorld(true);
    const f = up * NF,
      fa = Math.floor(f) % NF,
      fb = (fa + 1) % NF,
      k = f - Math.floor(f);
    const a = fa * NP * 3,
      b = fb * NP * 3;
    for (let i = 0; i < NP * 3; i++) now[i] = rec[a + i] * (1 - k) + rec[b + i] * k;
    // the skirt, and its normals
    const sp = skirtP.array as Float32Array,
      sn = skirtN.array as Float32Array;
    sp.set(now.subarray(0, nSkirt * 3));
    for (let r = 0; r < SKIRT.rings; r++)
      for (let s = 0; s < SKIRT.segs; s++) {
        const i = sk(r, s) * 3,
          e = sk(r, s + 1) * 3,
          wst = sk(r, s - 1) * 3,
          upI = sk(Math.max(r - 1, 0), s) * 3,
          dn = sk(Math.min(r + 1, SKIRT.rings - 1), s) * 3;
        tg.set(sp[dn] - sp[upI], sp[dn + 1] - sp[upI + 1], sp[dn + 2] - sp[upI + 2]);
        nm.set(sp[e] - sp[wst], sp[e + 1] - sp[wst + 1], sp[e + 2] - sp[wst + 2]).cross(tg).normalize();
        sn[i] = nm.x;
        sn[i + 1] = nm.y;
        sn[i + 2] = nm.z;
      }
    skirtP.needsUpdate = true;
    skirtN.needsUpdate = true;
    const headTurn = world.Head.clone().multiply(restQ.Head.clone().invert());
    locks.forEach((L, li) => strip(hair.P3, hair.N3, li, HAIR.points, nSkirt + li * HAIR.points, L.wide, tmpV.copy(L.dir).applyQuaternion(headTurn), 1));
    strip(tail.P3, tail.N3, 0, KITE.tailPoints, tail0, 0.075, null, 0.3);
    // the kite and its string (her frame; the group turns it into the world)
    const inv = tmpQ.copy(group.quaternion).invert();
    fistAt(handNow).sub(group.position).applyQuaternion(inv);
    kiteFrame(up, kitePos, handNow, kR, kU, kF);
    sailShape(up);
    bowsAt(up);
    basis.makeBasis(kR, kU, kF).setPosition(kitePos);
    kite.matrix.copy(basis);
    kite.matrixWorld.multiplyMatrices(group.matrixWorld, kite.matrix);
    const st = stringP.array as Float32Array;
    const eyeH = eye ? tmpV2.copy(eye).sub(group.position).applyQuaternion(inv) : tmpV2.set(0, 2, -9);
    for (let j = 0; j < STRING; j++) {
      const s = j / (STRING - 1);
      // it hangs a little, and bows with the wind
      const sag = Math.sin(Math.PI * s) * 0.16;
      tg.copy(handNow).lerp(kitePos, s);
      tg.y -= sag;
      tg.z -= sag * 0.6;
      sd.copy(kitePos).sub(handNow).cross(nm.copy(eyeH).sub(tg)).normalize();
      const dist = nm.length();
      const half = Math.max(0.0035, dist * 0.0009);
      for (let c = 0; c < 2; c++) {
        const o = (j * 2 + c) * 3;
        st[o] = tg.x + sd.x * half * (c ? 1 : -1);
        st[o + 1] = tg.y + sd.y * half * (c ? 1 : -1);
        st[o + 2] = tg.z + sd.z * half * (c ? 1 : -1);
      }
    }
    stringP.needsUpdate = true;
    // where she is, for the page (the world's)
    state.x = group.position.x;
    state.hips.setFromMatrixPosition(B.Hips.matrixWorld);
    state.head.setFromMatrixPosition(B.Head.matrixWorld);
    fistAt(state.hand);
    state.kite.copy(kitePos).applyQuaternion(group.quaternion).add(group.position);
    state.kiteFace.copy(kF).applyQuaternion(group.quaternion);
  };
  update(0);
  return { group, update, state, cycles, footfalls, speed, kite: KITE, bones: B };
}
