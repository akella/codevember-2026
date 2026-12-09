import {
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  Object3D,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Fn, cameraViewMatrix, cos, cross, float, modelWorldMatrix, normalize, sin, uniform, uv, vec3, vec4, varyingProperty } from "three/tsl";
import { LOOP_LENGTH, LOOP_SECONDS, SPEED } from "./config";
import { StylizedMaterial, worldPosition } from "./lighting";
import { pathXJS, terrainJS } from "./terrain";
import { RIDE_OFFSET } from "./config";
import { WHEEL_R, createBicycle } from "./bicycle";
import { createCloak } from "./cloak";
import { loadRiderSkin } from "./riderSkin";
import { loadClothVat } from "./clothVat";
import { createColorPanel } from "./colorPanel";

const WHEEL_TURNS = Math.round(LOOP_LENGTH / (2 * Math.PI * WHEEL_R)); // integer → loops cleanly
const CRANK_TURNS = 30; // 1.5 Hz cadence over a 20 s loop

const mat = (hex: number, o: { translucency?: number } = {}) => {
  const m = new StylizedMaterial({ wrap: 0.35, ambient: 1.0, translucency: o.translucency ?? 0 });
  m.color = new Color(hex).convertSRGBToLinear();
  return m;
};

const UP = new Vector3(0, 1, 0);

/** cylinder/capsule mesh stretched between two points */
function limb(geo: BufferGeometry, m: StylizedMaterial) {
  const mesh = new Mesh(geo, m);
  mesh.castShadow = true;
  return mesh;
}
const _d = new Vector3();
const _q = new Quaternion();
function placeBetween(o: Object3D, a: Vector3, b: Vector3, thickness: number) {
  _d.subVectors(b, a);
  const len = _d.length();
  o.position.copy(a).addScaledVector(_d, 0.5);
  _q.setFromUnitVectors(UP, _d.normalize());
  o.quaternion.copy(_q);
  o.scale.set(thickness, len, thickness);
}

/** 2-bone IK: returns the knee/elbow position (bends towards `pole`) */
function ik(root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3) {
  const d = new Vector3().subVectors(target, root);
  const dist = Math.min(d.length(), l1 + l2 - 1e-3);
  const dir = d.normalize();
  const along = (l1 * l1 + dist * dist - l2 * l2) / (2 * dist);
  const height = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
  return root.clone().addScaledVector(dir, along).addScaledVector(p, height);
}

export function createRider() {
  const root = new Group();
  root.name = "rider";
  const bike = new Group();
  root.add(bike);

  const shirtM = mat(0xf2f0f4);
  const pantsM = mat(0xe8e4ea);
  const skinM = mat(0xe0a47c);
  const hairM = mat(0x6b3a17);
  const shoeM = mat(0x2a2030);

  // ---- bicycle (local: forward = -z)
  const bicycle = createBicycle();
  bike.add(bicycle.group);
  const { bb, grips, saddle: saddleTop } = bicycle.points;

  // ---- cyclist
  const body = new Group();
  root.add(body);
  const torso = limb(new CapsuleGeometry(0.15, 0.36, 6, 12), shirtM);
  const pelvis = limb(new SphereGeometry(0.15, 12, 8), pantsM);
  const head = limb(new SphereGeometry(0.105, 16, 12), skinM);
  const hair = limb(new SphereGeometry(0.115, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), hairM);
  body.add(torso, pelvis, head, hair);
  const segs: Record<string, Mesh> = {};
  for (const n of ["thighL", "thighR", "shinL", "shinR", "uarmL", "uarmR", "farmL", "farmR"]) {
    const m = limb(new CylinderGeometry(1, 0.8, 1, 10), n.includes("arm") ? shirtM : pantsM);
    segs[n] = m;
    body.add(m);
  }
  const shoes = [limb(new CapsuleGeometry(0.04, 0.12, 4, 8), shoeM), limb(new CapsuleGeometry(0.04, 0.12, 4, 8), shoeM)];
  shoes.forEach((s) => body.add(s));

  const cape = createCloak();
  body.add(cape.mesh);
  const mannequin = [torso, pelvis, head, hair, ...Object.values(segs), ...shoes];

  // the Meshy character replaces the mannequin once it has loaded
  let skin: Awaited<ReturnType<typeof loadRiderSkin>> | null = null;
  const skinReady = loadRiderSkin("./castle/rider.glb")
    .then((s) => {
      skin = s;
      body.add(s.root);
      mannequin.forEach((m) => (m.visible = false));
      lastPose && pose(...lastPose);
    })
    .catch((e) => console.warn("rider skin:", e));
  let lastPose: [number, number] | null = null;

  // baked cloth (cloak + scarf) replaces the procedural cloak once loaded. It was simulated on
  // flat ground; on climbs the torso leans further, so the cloth pivots about the hips with it.
  const clothPivot = new Group();
  body.add(clothPivot);
  let cloth: Awaited<ReturnType<typeof loadClothVat>> | null = null;
  const clothReady = loadClothVat(`./castle/${new URLSearchParams(location.search).get("cloth") ?? "cloth"}`) // ?cloth=<variant> to compare bakes
    .then((c) => {
      cloth = c;
      (window as unknown as { __cloth: unknown }).__cloth = c;
      c.mesh.position.copy(hipC).multiplyScalar(-1);
      clothPivot.add(c.mesh);
      clothPivot.position.copy(hipC);
      cape.mesh.visible = false;
      createColorPanel(c.setColors, () => (window as unknown as { __refresh?: () => void }).__refresh?.(), [
        { label: "Cloak waves", value: c.waveCloak, min: 0, max: 2.5 },
        { label: "Scarf flutter", value: c.waveScarf, min: 0, max: 2.5 },
        { label: "Fold shading", value: c.foldGain, min: 0, max: 3 },
      ]);
    })
    .catch((e) => console.warn("cloth bake:", e));

  const hipC = saddleTop.clone().add(new Vector3(0, 0.075, -0.01));
  const shoulderC = new Vector3(0, 1.43, -0.06);

  function pose(phase: number, climb: number) {
    lastPose = [phase, climb];
    const ca = phase * CRANK_TURNS * Math.PI * 2;
    const bob = Math.sin(ca * 2) * 0.01;
    const lean = 0.36 + climb * 0.3; // upright city-bike posture (radians from vertical)
    const hip = hipC.clone().add(new Vector3(0, bob, 0));
    const torsoLen = 0.52;
    const sh = hip.clone().add(new Vector3(0, Math.cos(lean) * torsoLen, -Math.sin(lean) * torsoLen));
    shoulderC.copy(sh);
    placeBetween(torso, hip, sh, 1);
    torso.scale.set(1, 1, 1);
    torso.position.copy(hip).lerp(sh, 0.5);
    pelvis.position.copy(hip);
    pelvis.scale.set(1.05, 0.8, 1.1);
    const neck = sh.clone().add(new Vector3(0, 0.12, -0.05));
    head.position.copy(neck).add(new Vector3(0, 0.08, -0.04));
    hair.position.copy(head.position).add(new Vector3(0, 0.015, 0.012));
    hair.rotation.x = -0.5;

    for (const [s, name] of [
      [-1, "L"],
      [1, "R"],
    ] as const) {
      const pedal = bicycle.pedalPos(ca, s);
      const h = hip.clone().add(new Vector3(s * 0.1, 0, 0));
      const ankle = pedal.clone().add(new Vector3(0, 0.06, 0.02));
      const knee = ik(h, ankle, 0.46, 0.45, new Vector3(s * 0.15, 0.3, -1));
      placeBetween(segs["thigh" + name], h, knee, 0.075);
      placeBetween(segs["shin" + name], knee, ankle, 0.055);
      shoes[s > 0 ? 1 : 0].position.copy(pedal).add(new Vector3(0, 0.03, -0.02));
      shoes[s > 0 ? 1 : 0].rotation.set(Math.PI / 2 - 0.2, 0, 0);
      const shoulder = sh.clone().add(new Vector3(s * 0.19, -0.03, 0));
      const hand = grips[s > 0 ? 1 : 0].clone().add(new Vector3(0, 0.02, 0));
      const elbow = ik(shoulder, hand, 0.3, 0.3, new Vector3(s * 0.4, -0.3, 0.6));
      placeBetween(segs["uarm" + name], shoulder, elbow, 0.05);
      placeBetween(segs["farm" + name], elbow, hand, 0.04);
    }
    if (skin) {
      const pedals = ([-1, 1] as const).map((s) => bicycle.pedalPos(ca, s));
      skin.pose({
        hip: hip.clone().add(new Vector3(0, 0.04, 0.01)),
        chest: sh,
        head: sh.clone().add(new Vector3(0, 0.1, -0.03)),
        headUp: new Vector3(0, 1, 0.12), // crown slightly back: eyes on the road ahead
        // the ball of the foot rests on the pedal, the ankle sits up and behind it
        ankles: pedals.map((p) => p.clone().add(new Vector3(0, 0.075, 0.075))),
        toes: pedals.map((p) => p.clone().add(new Vector3(0, 0.0, -0.05))),
        kneePoles: [-1, 1].map((s) => new Vector3(s * 0.12, 0.3, -1)),
        hands: [0, 1].map((i) => grips[i].clone().add(new Vector3(0, 0.025, 0.01))),
        elbowPoles: [-1, 1].map((s) => new Vector3(s * 0.5, -0.4, 0.5)),
      });
    }
    // the cloak hangs from the back of the collar and leans with the torso
    cape.mesh.position.copy(sh).add(new Vector3(0, 0.085, 0.095));
    cape.mesh.rotation.set(-lean * 0.45, 0, 0);
    clothPivot.rotation.x = -(lean - 0.36);
  }

  const state = {
    pos: new Vector3(),
    forward: new Vector3(0, 0, -1),
    slope: 0,
  };

  /** place the rider for a given travelled distance (metres) and loop phase */
  function update(distance: number, phase: number, loopTime: number) {
    const { x, h, z, dir, curv, slope } = riderPoseJS(distance);
    root.position.set(x, h, z);
    root.rotation.order = "YXZ";
    root.rotation.y = Math.atan2(-dir.x, -dir.z);
    root.rotation.x = Math.atan(slope);
    root.rotation.z = Math.atan((SPEED * SPEED * curv) / 9.81) * 0.8;
    const wheelA = -phase * WHEEL_TURNS * Math.PI * 2;
    bicycle.update(wheelA, phase * CRANK_TURNS * Math.PI * 2);
    pose(phase, Math.max(0, slope) * 2);
    cape.T.value = loopTime;
    if (cloth) cloth.T.value = loopTime;
    state.pos.set(x, h, z);
    state.forward.copy(dir);
    state.slope = slope;
  }

  root.traverse((o) => {
    if ((o as Mesh).isMesh) (o as Mesh).castShadow = true;
  });

  /** for offline bakes: pose the body on flat ground at a crank phase, and reach its parts */
  const bake = { pose: (phase: number) => pose(phase, 0), skin: () => skin, bicycle, body, CRANK_TURNS };
  return { root, update, state, skinReady, clothReady, bake };
}

/** where the rider is after `distance` metres (pure: also used to bake the camera path) */
export function riderPoseJS(distance: number) {
  const z = -distance;
  // ride in the right-hand wheel track, not on the grassy crown
  const x = pathXJS(z) + RIDE_OFFSET;
  const dzs = 0.5;
  const xa = pathXJS(z - dzs) + RIDE_OFFSET;
  const xb = pathXJS(z + dzs) + RIDE_OFFSET;
  const dir = new Vector3(xa - xb, 0, -2 * dzs).normalize();
  const curv = (xa - 2 * x + xb) / (dzs * dzs);
  const [h, hx, hz] = terrainJS(x, z);
  const slope = hx * dir.x + hz * dir.z;
  return { x, h, z, dir, curv, slope };
}
