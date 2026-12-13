// The girl by the gate. Her body is a rigged model (public/models/girl.glb, made in a T, Mixamo's bone names); she
// stands, shifts her weight, breathes and follows the birds with her head, feet kept where they are by two-bone IK.
// Her skirt and her long hair are not in the model: a cone of cloth pinned at the waist and two dozen locks rooted
// in the scalp, simulated here in the meadow's wind against capsules that ride her bones, once, when the page
// starts (a few seconds past one loop, the overlap cross-faded so the loop closes), and played back from that.
//
// Everything is in her own frame (metres, y up, she faces +z); the group puts her in the meadow.
import * as TSL from "three/tsl";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { type Bone, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Mesh, MeshBasicNodeMaterial, Object3D, Quaternion, type SkinnedMesh, type Texture, Vector3 } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, float, vec3, vec4, texture, uv, attribute, positionWorld, normalWorld, positionView, dot, mix, smoothstep, step, mrt, max, abs, frontFacing } = T;

const TAU = Math.PI * 2;

export type GirlSetup = {
  url: string;
  at: [number, number, number]; // where she stands
  yaw: number; // and which way she faces (0: +z; turning to +x)
  secs: number; // the loop
  swell: number; // the grass's two wind waves, in turns a loop
  ripple: number;
  windTo: [number, number]; // where the wind goes (x, z)
  wind?: number; // its speed, m/s
  // the meadow's own: is the sun hidden at a point, ink's dot tone, the air, the sun
  shade: (p: N) => N;
  tone: (L: N) => N;
  hazed: (c: N, p: N) => N;
  sunV: N;
  lin: (hex: string) => N;
  depthScale: number;
  say?: (text: string) => void;
};

const FPS = 30,
  SUB = 6, // steps of the simulation in a frame
  WARM = 4, // seconds simulated before the loop
  FADE = 2; // and after it, faded into its start

// ---- the cloth and the locks
const SKIRT = { rings: 13, segs: 48, waist: 0.875, length: 0.43, flare: (33 * Math.PI) / 180 };
const HAIR = { rows: [0.66, 0.34, 0.02], each: [9, 11, 12], points: 12, long: [0.4, 0.5], width: 0.062 };

export async function createGirl(S: GirlSetup) {
  const say = S.say ?? (() => 0);
  const gltf = await new GLTFLoader().loadAsync(S.url);
  const root = gltf.scene as Object3D;
  root.updateMatrixWorld(true);
  let body: SkinnedMesh | null = null;
  root.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) body = o as SkinnedMesh;
  });
  if (!body) throw new Error("girl: no skinned mesh");
  const mesh = body as SkinnedMesh;
  mesh.frustumCulled = false;
  const short = (n: string) => n.replace(/^mixamorig\d*[:_]?/, "");
  const bones = mesh.skeleton.bones;
  const names = bones.map((b) => short(b.name));
  const B: Record<string, Bone> = Object.fromEntries(bones.map((b, i) => [names[i], b]));
  const parentOf: Record<string, string | null> = Object.fromEntries(bones.map((b, i) => [names[i], b.parent && (b.parent as Bone).isBone ? short(b.parent.name) : null]));
  // the rest: every bone's place and turn in her frame, and its own turn in its parent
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

  // ---- the pose at a time of the loop (0..1)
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
    a: restP[s + "Leg"].distanceTo(restP[s + "UpLeg"]),
    b: restP[s + "Foot"].distanceTo(restP[s + "Leg"]),
    upDir: legDir(s + "UpLeg", s + "Leg"),
    legDir: legDir(s + "Leg", s + "Foot"),
    off: restP[s + "UpLeg"].clone().sub(restP.Hips),
  }));
  const pose = (u: number) => {
    const s = (n: number, ph = 0) => Math.sin(TAU * n * u + ph);
    const sway = 0.02 * s(4) + 0.007 * s(9, 1);
    const breath = s(13);
    const turn: Record<string, Quaternion> = {
      Hips: rot(Z, -sway * 1.4).multiply(rot(Y, 0.07 * s(3, 0.5))),
      Spine: rot(Z, sway * 1.1).multiply(rot(X, 0.012 * breath)),
      Spine1: rot(X, -0.015 * breath),
      Spine2: rot(Y, 0.08 * s(3, 1.4)).multiply(rot(Z, sway * 0.5)),
      Neck: rot(Y, 0.13 * s(2, 0.4) + 0.04 * s(5)).multiply(rot(X, -0.05 + 0.03 * s(3))),
      Head: rot(Y, 0.2 * s(2, 0.4) + 0.06 * s(5)).multiply(rot(X, -0.09 + 0.05 * s(3))).multiply(rot(Z, 0.05 * s(4, 2))),
      LeftShoulder: rot(Z, 0.03 * breath),
      RightShoulder: rot(Z, -0.03 * breath),
      // (the arms come down from the T, a little away from the skirt, and swing a very little)
      LeftArm: rot(X, 0.12 + 0.05 * s(4, 1)).multiply(rot(Z, -1.24 + 0.02 * breath)),
      RightArm: rot(X, 0.12 + 0.05 * s(4, 2.6)).multiply(rot(Z, 1.24 - 0.02 * breath)),
      LeftForeArm: rot(Y, -0.4 - 0.05 * s(5, 0.7)),
      RightForeArm: rot(Y, 0.4 + 0.05 * s(5, 2.9)),
      LeftHand: rot(Y, -0.1),
      RightHand: rot(Y, 0.1),
    };
    const hipsAt = restP.Hips.clone().add(new Vector3(sway, -0.005 - 0.004 * s(8, 0.3), 0.006 * s(3)));
    for (const n of names) {
      const par = parentOf[n];
      const leg = LEGS.find((l) => l.up === n || l.leg === n || l.foot === n);
      if (leg && n === leg.up) {
        // the foot stays where it stands: hip, knee and ankle make a triangle with the knee forward
        const hip = hipsAt.clone().add(leg.off.clone().applyQuaternion(total.Hips));
        const to = restP[leg.foot].clone().sub(hip);
        const d = Math.min(to.length(), leg.a + leg.b - 1e-4);
        const dir = to.clone().normalize();
        const pole = new Vector3(0, 0, 1).addScaledVector(dir, -dir.z).normalize();
        const ca = (leg.a * leg.a + d * d - leg.b * leg.b) / (2 * leg.a * d);
        const knee = hip
          .clone()
          .addScaledVector(dir, leg.a * ca)
          .addScaledVector(pole, leg.a * Math.sqrt(Math.max(0, 1 - ca * ca)));
        total[leg.up].setFromUnitVectors(leg.upDir, knee.clone().sub(hip).normalize());
        total[leg.leg].setFromUnitVectors(leg.legDir, restP[leg.foot].clone().sub(knee).normalize());
        total[leg.foot].identity();
      } else if (!leg) {
        total[n].copy(par ? total[par] : new Quaternion());
        if (turn[n]) total[n].multiply(turn[n]);
      }
      world[n].copy(total[n]).multiply(restQ[n]);
      if (par) B[n].quaternion.copy(world[par]).invert().multiply(world[n]);
      else B[n].quaternion.copy(world[n]);
    }
    B.Hips.position.copy(hipsRest).add(hipsAt).sub(restP.Hips);
  };

  // ---- what she is made of, measured from her mesh at rest
  const gp = mesh.geometry.getAttribute("position"),
    gi = mesh.geometry.getAttribute("skinIndex"),
    gw = mesh.geometry.getAttribute("skinWeight");
  const lead = new Int16Array(gp.count); // the bone that holds each vertex most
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
  // a capsule's radius: how far the vertices its bones hold stand from its axis (at the given share of them)
  const measure = (held: string[], a: Vector3, b: Vector3, share: number, least: number) => {
    const ids = held.map((n) => names.indexOf(n));
    const d: number[] = [];
    for (let i = 0; i < gp.count; i++) if (ids.includes(lead[i])) d.push(segDist(P(i), a, b));
    d.sort((x, y) => x - y);
    return Math.max(least, d.length ? d[Math.floor(d.length * share)] : least);
  };
  // the head as a ball: what the head bones hold, above the chin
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
  // the waist: her outline at that height
  const waist = { lo: new Vector3(9, 9, 9), hi: new Vector3(-9, -9, -9) };
  for (let i = 0; i < gp.count; i++)
    if (Math.abs(gp.getY(i) - SKIRT.waist) < 0.014 && Math.abs(gp.getX(i)) < 0.22) {
      waist.lo.min(P(i));
      waist.hi.max(P(i));
    }
  const waistC = waist.lo.clone().add(waist.hi).multiplyScalar(0.5);
  const waistR = [(waist.hi.x - waist.lo.x) / 2 + 0.007, (waist.hi.z - waist.lo.z) / 2 + 0.007];

  // capsules: two joints (or a point held by a bone), a radius, and who they stop (1 the skirt, 2 the hair)
  type Cap = { a: string; b: string; r: number; who: number; aOff?: Vector3; bOff?: Vector3 };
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
    cap("RightArm", "RightForeArm", ["RightArm"], 0.7, 0.03, 3),
    cap("LeftForeArm", "LeftHand", ["LeftForeArm"], 0.7, 0.028, 1),
    cap("RightForeArm", "RightHand", ["RightForeArm"], 0.7, 0.028, 1),
    cap("LeftHand", "LeftHandMiddle4", ["LeftHand"], 0.6, 0.028, 1),
    cap("RightHand", "RightHandMiddle4", ["RightHand"], 0.6, 0.028, 1),
    { a: "LeftArm", b: "RightArm", r: 0.062, who: 2 },
    cap("Neck", "Head", ["Neck"], 0.6, 0.04, 2),
    { a: "Head", b: "Head", r: headR + 0.004, who: 2, aOff: headC.clone().sub(restP.Head), bOff: headC.clone().sub(restP.Head) },
  ];

  // ---- the particles: the skirt's vertices, then the locks' points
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
        // round the back of the head, from one temple to the other (0 is straight behind)
        const az = ((j + 0.5 + (rnd(1) - 0.5) * 0.5) / n - 0.5) * 2 * (1.95 - row * 0.1);
        const el = up + (rnd(2) - 0.5) * 0.14;
        const dir = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
        locks.push({ dir, long: HAIR.long[0] + (HAIR.long[1] - HAIR.long[0]) * rnd(3) + (2 - row) * 0.02, wide: HAIR.width * (0.85 + 0.4 * rnd(4)), r: rnd(5) });
      }
    });
  }
  const nHair = locks.length * HAIR.points;
  const NP = nSkirt + nHair;
  const x = new Float32Array(NP * 3),
    prev = new Float32Array(NP * 3),
    v = new Float32Array(NP * 3),
    w = new Float32Array(NP).fill(1), // 0: held
    who = new Uint8Array(NP),
    drag = new Float32Array(NP);
  // held points: which bone carries them (0 hips, 1 head) and where they are in her rest
  const held: { i: number; bone: 0 | 1; at: Vector3 }[] = [];
  const cons: number[] = []; // i, j, rest, compliance
  const link = (i: number, j: number, soft: number) => {
    const d = Math.hypot(x[i * 3] - x[j * 3], x[i * 3 + 1] - x[j * 3 + 1], x[i * 3 + 2] - x[j * 3 + 2]);
    cons.push(i, j, d, soft);
  };
  // the skirt as it was cut: a cone, wider than it can hang, so it falls into folds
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
        held.push({ i, bone: 0, at: new Vector3(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]) });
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
  // the locks: from the scalp, down the head and the back
  locks.forEach((L, k) => {
    const seg = L.long / (HAIR.points - 1);
    const from = headC.clone().addScaledVector(L.dir, headR * 0.98);
    // (leaving the scalp along it, downwards)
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
        held.push({ i, bone: 1, at: p });
      }
    }
    for (let j = 0; j + 1 < HAIR.points; j++) {
      const i = nSkirt + k * HAIR.points + j;
      link(i, i + 1, 0);
      if (j + 2 < HAIR.points) link(i, i + 2, 4e-5);
    }
  });
  prev.set(x);
  const C = new Float32Array(cons);
  const nC = C.length / 4;

  // ---- her body through the loop: the capsules' ends and the two carrying bones, every frame
  const NF = Math.round(S.secs * FPS);
  const capAt = new Float32Array(NF * CAPS.length * 6);
  const carry = [new Float32Array(NF * 12), new Float32Array(NF * 12)];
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
    }
  }

  // ---- the wind, in her frame: the grass's swell and ripple at her place, and quicker flurries that travel with it
  const cy = Math.cos(S.yaw),
    sy = Math.sin(S.yaw);
  const toHers = (wx: number, wz: number): [number, number] => [wx * cy - wz * sy, wx * sy + wz * cy];
  const wl = Math.hypot(S.windTo[0], S.windTo[1]);
  const [dx, dz] = toHers(S.windTo[0] / wl, S.windTo[1] / wl);
  const W0 = S.wind ?? 2.3;
  const ph1 = S.at[0] * 0.44 + S.at[2] * 0.33 + 2,
    ph2 = S.at[0] * -0.6 + S.at[2] * 1.5 + 2.5;
  const windAt = (u: number, px: number, py: number, pz: number, out: Float32Array) => {
    const d = px * dx + pz * dz,
      c = pz * dx - px * dz;
    const a = TAU * u;
    const speed = 0.72 + 0.42 * Math.sin(ph1 - a * S.swell + 0.5 * d) + 0.2 * Math.sin(ph2 - a * S.ripple - 1.5 * c) + 0.2 * Math.sin(a * 61 - 5.2 * d + 2.1 * py);
    const side = 0.24 * Math.sin(a * 29 - 3.1 * d + 1.3) + 0.17 * Math.sin(a * 47 - 6 * d + 4 * py);
    const lift = 0.1 + 0.13 * Math.sin(a * 37 - 4 * d) + 0.09 * Math.sin(a * 53 + 7 * c);
    out[0] = W0 * (dx * speed - dz * side);
    out[1] = W0 * lift;
    out[2] = W0 * (dz * speed + dx * side);
  };

  // ---- the simulation: small steps, each solving every link once (XPBD), then the body
  const rec = new Float32Array((NF + FADE * FPS) * NP * 3);
  {
    const dt = 1 / FPS / SUB;
    const wv = new Float32Array(3),
      air = new Float32Array(NP * 3); // the wind at each point, found once a frame
    const ends = new Float32Array(CAPS.length * 6);
    const nrm = new Float32Array(nSkirt * 3);
    const PUFF = 3.2, // how hard the air presses on cloth it meets face on (1/s)
      SLIP = 0.25, // and along it
      BLOW = 2.6; // and on hair
    const advance = (frame: number, sub: number) => {
      // where her body is now: between two frames of it
      const fa = (((frame % NF) + NF) % NF) * 1,
        fb = (fa + 1) % NF,
        k = sub / SUB;
      const u = (fa + k) / NF;
      for (let i = 0; i < ends.length; i++) ends[i] = capAt[fa * ends.length + i] * (1 - k) + capAt[fb * ends.length + i] * k;
      // the skirt's normals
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
      // what is held goes with its bone
      for (const h of held) {
        const m = carry[h.bone];
        const o = h.i * 3;
        for (let c = 0; c < 3; c++) {
          const ra = fa * 12 + c * 4,
            rb = fb * 12 + c * 4;
          const at = (q: number) => m[q] * h.at.x + m[q + 1] * h.at.y + m[q + 2] * h.at.z + m[q + 3];
          prev[o + c] = x[o + c];
          x[o + c] = at(ra) * (1 - k) + at(rb) * k;
        }
      }
      // the links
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
      for (let i = 0; i < NP; i++) {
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
          if (d < R && d > 1e-6) {
            const push = (R - d) / d;
            x[o] += qx * push;
            x[o + 1] += qy * push;
            x[o + 2] += qz * push;
            // (and it drags on her: some of the slide along her is lost)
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
      if ((f - first) % 240 === 0) {
        say(`a wind in her hair ${Math.round(((f - first) / (last - first)) * 100)}%`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    // the loop's start, taken from what followed its end and faded into itself
    for (let f = 0; f < FADE * FPS; f++) {
      const k = f / (FADE * FPS),
        e = k * k * (3 - 2 * k);
      const a = f * NP * 3,
        b = (NF + f) * NP * 3;
      for (let i = 0; i < NP * 3; i++) rec[a + i] = rec[b + i] * (1 - e) + rec[a + i] * e;
    }
    console.log(
      `portal meadow: her skirt (${nSkirt} points) and ${locks.length} locks baked in ${((performance.now() - t0) / 1000).toFixed(1)} s; head ${headR.toFixed(3)} m, waist ${waistR.map((q) => q.toFixed(3)).join(" x ")}, capsules ${CAPS.map((c) => c.r.toFixed(3)).join(" ")}`,
    );
  }

  // ---- how she is drawn, in paint and in ink
  const POPPY = S.lin("#d3241b"),
    SHADE = vec3(0.6, 0.52, 0.7);
  const litAt = (p: N, n: N) => smoothstep(-0.02, 0.07, dot(n, S.sunV)).mul(float(1).sub(S.shade(p)));
  const group = new Object3D();
  group.position.set(...S.at);
  group.rotation.y = S.yaw;
  group.add(root);
  {
    const old = mesh.material as unknown as { map: Texture };
    const mat = new MeshBasicNodeMaterial();
    const both = Fn(() => {
      const c = texture(old.map, uv()).rgb.toVar();
      // her red is the meadow's poppy red
      const red = smoothstep(0.08, 0.2, c.r.sub(max(c.g, c.b))).mul(step(c.g, 0.2));
      c.assign(mix(c, POPPY, red));
      const lit = litAt(positionWorld, normalWorld);
      const painted = S.hazed(mix(c.mul(SHADE), c, lit), positionWorld);
      // inked: skin and white are paper (a light screen in shadow), red a screen of dots, boots darker, hair black
      const L = dot(c, vec3(0.3, 0.6, 0.1));
      const flat = mix(mix(mix(float(0), float(0.3), step(0.012, L)), float(0.52), red), float(1), step(0.4, L));
      const inked = S.tone(flat.mul(mix(0.74, 1, lit)));
      return vec4(painted, inked);
    })().toVar();
    mat.colorNode = both.xyz;
    const c0 = texture(old.map, uv()).rgb;
    mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, c0.r.mul(0.2).add(c0.g.mul(0.15)).add(0.5), positionView.z.negate().div(S.depthScale), 0) });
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
    const both = Fn(() => {
      // (its inside is in its own shade)
      const lit = litAt(positionWorld, normalWorld).mul(T.select(frontFacing, float(1), float(0.25)));
      const painted = S.hazed(mix(POPPY.mul(SHADE), POPPY, lit), positionWorld);
      return vec4(painted, S.tone(mix(float(0.16), float(0.52), lit)));
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, 0.72, positionView.z.negate().div(S.depthScale), 0) });
    const m = new Mesh(skirtGeo, mat);
    m.frustumCulled = false;
    group.add(m);
  }

  // the locks: ribbons with a ridge down the middle, three vertices across
  const hairGeo = new BufferGeometry();
  const hairP = new BufferAttribute(new Float32Array(nHair * 9), 3),
    hairN = new BufferAttribute(new Float32Array(nHair * 9), 3);
  {
    hairGeo.setAttribute("position", hairP);
    hairGeo.setAttribute("normal", hairN);
    const lay = new Float32Array(nHair * 9); // across (-1..1), along (0..1), the lock's own number
    const idx: number[] = [];
    locks.forEach((L, k) => {
      for (let j = 0; j < HAIR.points; j++)
        for (let c = 0; c < 3; c++) {
          const o = ((k * HAIR.points + j) * 3 + c) * 3;
          lay[o] = c - 1;
          lay[o + 1] = j / (HAIR.points - 1);
          lay[o + 2] = L.r;
          if (j + 1 < HAIR.points && c < 2) {
            const a = (k * HAIR.points + j) * 3 + c,
              b = a + 3;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
          }
        }
    });
    hairGeo.setAttribute("lay", new BufferAttribute(lay, 3));
    hairGeo.setIndex(idx);
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;
    const both = Fn(() => {
      const lay = attribute("lay", "vec3");
      const lit = litAt(positionWorld, normalWorld);
      // black with a blue in it; where the sun is on it, lighter, and a few strands lighter still
      const strand = step(0.9, abs(T.fract(lay.x.mul(1.3).add(lay.z.mul(7))).sub(0.5)).mul(2)).mul(smoothstep(0.05, 0.3, lay.y));
      const painted = S.hazed(mix(S.lin("#14121b"), mix(S.lin("#242234"), S.lin("#4d4d72"), strand.mul(0.7)), lit), positionWorld);
      // inked: black, with hairlines of paper where the sun is on it
      const line = float(1).sub(smoothstep(0.05, 0.11, abs(lay.x.add(lay.z.sub(0.5).mul(0.5)))));
      return vec4(painted, line.mul(lit).mul(smoothstep(0.02, 0.2, lay.y)).mul(smoothstep(0.95, 0.6, lay.y)));
    })().toVar();
    mat.colorNode = both.xyz;
    mat.mrtNode = mrt({ ink: vec4(both.w), mask: vec4(1, 0.4, positionView.z.negate().div(S.depthScale), 0) });
    const m = new Mesh(hairGeo, mat);
    m.frustumCulled = false;
    group.add(m);
  }

  // ---- a frame of the loop
  const now = new Float32Array(NP * 3);
  const tg = new Vector3(),
    nm = new Vector3(),
    sd = new Vector3(),
    last = new Vector3(),
    turnQ = new Quaternion();
  const update = (u: number) => {
    const uu = ((u % 1) + 1) % 1;
    pose(uu);
    const f = uu * NF,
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
          up = sk(Math.max(r - 1, 0), s) * 3,
          dn = sk(Math.min(r + 1, SKIRT.rings - 1), s) * 3;
        tg.set(sp[dn] - sp[up], sp[dn + 1] - sp[up + 1], sp[dn + 2] - sp[up + 2]);
        nm.set(sp[e] - sp[wst], sp[e + 1] - sp[wst + 1], sp[e + 2] - sp[wst + 2]).cross(tg).normalize();
        sn[i] = nm.x;
        sn[i + 1] = nm.y;
        sn[i + 2] = nm.z;
      }
    skirtP.needsUpdate = true;
    skirtN.needsUpdate = true;
    // the locks: a ribbon along each, its face carried down it from the scalp without twisting
    const hp = hairP.array as Float32Array,
      hn = hairN.array as Float32Array;
    locks.forEach((L, li) => {
      const at = (j: number) => (nSkirt + li * HAIR.points + j) * 3;
      // (the scalp's outward way, turned with the head: from the first two points and the head's middle is enough)
      const o0 = at(0),
        o1 = at(1);
      tg.set(now[o1] - now[o0], now[o1 + 1] - now[o0 + 1], now[o1 + 2] - now[o0 + 2]).normalize();
      nm.copy(L.dir).applyQuaternion(world.Head.clone().multiply(restQ.Head.clone().invert()));
      nm.addScaledVector(tg, -nm.dot(tg)).normalize();
      last.copy(tg);
      for (let j = 0; j < HAIR.points; j++) {
        const o = at(j),
          q = at(Math.min(j + 1, HAIR.points - 1)),
          p = at(Math.max(j - 1, 0));
        tg.set(now[q] - now[p], now[q + 1] - now[p + 1], now[q + 2] - now[p + 2]).normalize();
        turnQ.setFromUnitVectors(last, tg);
        nm.applyQuaternion(turnQ);
        nm.addScaledVector(tg, -nm.dot(tg)).normalize();
        last.copy(tg);
        sd.crossVectors(tg, nm);
        const s = j / (HAIR.points - 1);
        const half = L.wide * 0.5 * (0.55 + 0.45 * Math.min(1, s * 5)) * Math.pow(Math.max(0, 1 - Math.pow(s, 2.4)), 0.8);
        for (let c = 0; c < 3; c++) {
          const v9 = ((li * HAIR.points + j) * 3 + c) * 3;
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
    });
    hairP.needsUpdate = true;
    hairN.needsUpdate = true;
  };
  update(0);
  return { group, update, height: headBox.hi.y, head: headC, bones: B };
}
