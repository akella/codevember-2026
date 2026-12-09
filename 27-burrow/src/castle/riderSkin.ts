import { Bone, Color, Group, Mesh, Object3D, Quaternion, SkinnedMesh, Vector3, type Texture } from "three/webgpu";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { StylizedMaterial } from "./lighting";

/**
 * The rider's body: a rigged character (Mixamo skeleton from Meshy) posed every frame by
 * aiming bones at targets. Each aim is the smallest world-space rotation that points a bone
 * at where its child should be, applied root-first, so twist stays as in the rest pose.
 * Knees and elbows come from 2-bone IK using the rig's own limb lengths and real joint
 * positions, so feet land on the pedals and hands on the grips exactly.
 */
export type SkinTargets = {
  hip: Vector3; // where the Hips bone goes
  chest: Vector3; // spine direction: hips → chest
  head: Vector3; // where the Head bone (skull base) goes
  headUp?: Vector3; // direction of the crown: tilting it back lifts the gaze
  ankles: Vector3[]; // [left, right]
  toes: Vector3[];
  kneePoles: Vector3[]; // directions the knees bend towards
  hands: Vector3[];
  elbowPoles: Vector3[];
};

const strip = (n: string) => n.replace(/^mixamorig:?/, "");

/**
 * Keep a skinned mesh's own world matrix at identity. In "attached" skinning a vertex lands at
 * matrixWorld · matrixWorld⁻¹ · Σ bone · bind · p, so the mesh matrix cancels and the picture is
 * the same; but three's motion vectors take the previous bones (already in world space) through
 * the previous model matrix and the current inverse again, which counts the rider's travel over
 * the frame twice and smears the rider at road speed. With the mesh pinned both are identity and
 * the motion is exact. (Culling is off for the rider, so its bounds don't matter.)
 */
function pinToWorld(sk: SkinnedMesh) {
  const pin = () => {
    sk.matrixWorld.identity();
    sk.bindMatrixInverse.identity();
  };
  const updateMatrixWorld = sk.updateMatrixWorld.bind(sk);
  sk.updateMatrixWorld = (force?: boolean) => {
    updateMatrixWorld(force);
    pin();
  };
  const updateWorldMatrix = sk.updateWorldMatrix.bind(sk);
  sk.updateWorldMatrix = (parents: boolean, children: boolean) => {
    updateWorldMatrix(parents, children);
    pin();
  };
}

export async function loadRiderSkin(url: string, height = 1.62) {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url); // EXT_meshopt_compression (tools/glb_meshopt.mjs)
  const root = new Group();
  root.name = "riderSkin";
  root.add(gltf.scene);
  root.rotation.y = Math.PI; // Mixamo characters face +z; the bike rides towards -z
  const bones = new Map<string, Bone>();
  const meshes: SkinnedMesh[] = [];
  gltf.scene.traverse((o: Object3D) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh);
    if ((o as Bone).isBone) bones.set(strip(o.name), o as Bone);
  });
  if (!meshes.length) throw new Error("rider: no skinned mesh");
  for (const sk of meshes) {
    const src = sk.material as unknown as { map?: Texture | null };
    const m = new StylizedMaterial({ wrap: 0.4, ambient: 1.0, translucency: 0.04, specular: 0.1, shininess: 18 });
    if (src.map) m.map = src.map;
    else m.color = new Color(0.8, 0.7, 0.6);
    sk.material = m;
    sk.castShadow = true;
    sk.frustumCulled = false;
    pinToWorld(sk);
  }
  gltf.scene.traverse((o: Object3D) => {
    if ((o as Mesh).isMesh) (o as Mesh).castShadow = true;
  });

  const get = (n: string) => {
    const b = bones.get(n);
    if (!b) throw new Error(`rider: missing bone ${n} (have ${[...bones.keys()].join(", ")})`);
    return b;
  };
  const wp = (b: Object3D) => b.getWorldPosition(new Vector3());

  // scale to the character's height (top of head in the rest pose)
  root.updateWorldMatrix(true, true);
  const top = bones.get("HeadTop_End") ?? get("Head");
  const feet = Math.min(wp(get("LeftToeBase")).y, wp(get("LeftFoot")).y - 0.08);
  gltf.scene.scale.multiplyScalar(height / (wp(top).y - feet));
  root.updateWorldMatrix(true, true);

  const hips = get("Hips");
  const spine = ["Spine", "Spine1", "Spine2"].map(get);
  const neck = get("Neck");
  const head = get("Head");
  const headTop = bones.get("HeadTop_End");
  const legs = ["Left", "Right"].map((s) => [`${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`].map(get));
  const arms = ["Left", "Right"].map((s) => [`${s}Arm`, `${s}ForeArm`, `${s}Hand`].map(get));
  const len = (a: Bone, b: Bone) => wp(a).distanceTo(wp(b));
  const rest = {
    thigh: len(legs[0][0], legs[0][1]),
    shin: len(legs[0][1], legs[0][2]),
    uarm: len(arms[0][0], arms[0][1]),
    farm: len(arms[0][1], arms[0][2]),
    hipToUpLeg: len(hips, legs[0][0]),
  };
  const restQ = new Map<Bone, Quaternion>();
  for (const b of bones.values()) restQ.set(b, b.quaternion.clone());

  const _a = new Vector3();
  const _b = new Vector3();
  const _w = new Vector3();
  const _q = new Quaternion();
  const _pq = new Quaternion();
  const _wq = new Quaternion();
  /** rotate `bone` (in world space) so that `child` lies on the ray from the bone towards `target` */
  function aim(bone: Object3D, child: Object3D, target: Vector3) {
    bone.getWorldPosition(_a);
    child.getWorldPosition(_b);
    _b.sub(_a).normalize();
    _w.copy(target).sub(_a).normalize();
    _q.setFromUnitVectors(_b, _w);
    bone.getWorldQuaternion(_wq).premultiply(_q);
    bone.parent!.getWorldQuaternion(_pq);
    bone.quaternion.copy(_pq.invert().multiply(_wq));
    bone.updateWorldMatrix(false, true);
  }
  /** 2-bone IK: the middle joint for a chain from `a` to `t` bending towards `pole` */
  function ik(a: Vector3, t: Vector3, l1: number, l2: number, pole: Vector3) {
    const d = t.clone().sub(a);
    const dist = Math.min(d.length(), l1 + l2 - 1e-4);
    const dir = d.normalize();
    const along = (l1 * l1 + dist * dist - l2 * l2) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const p = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
    return a.clone().addScaledVector(dir, along).addScaledVector(p, h);
  }

  /** pose the skeleton; targets are in the space of `root`'s parent */
  function pose(t: SkinTargets) {
    for (const [b, q] of restQ) b.quaternion.copy(q);
    root.updateWorldMatrix(true, true);
    const space = root.parent!;
    const W = (v: Vector3) => space.localToWorld(v.clone());
    const Wd = (v: Vector3) => W(v).sub(W(new Vector3()));
    const hipW = W(t.hip);
    hips.position.copy(hips.parent!.worldToLocal(hipW.clone()));
    hips.updateWorldMatrix(false, true);

    // spine: every segment along hips → chest, then the neck at the head
    const up = W(t.chest).sub(hipW).normalize();
    for (let i = 0; i < spine.length; i++) aim(spine[i], i + 1 < spine.length ? spine[i + 1] : neck, wp(spine[i]).add(up));
    aim(neck, head, W(t.head));
    if (headTop && t.headUp) aim(head, headTop, wp(head).add(Wd(t.headUp)));

    for (let s = 0; s < 2; s++) {
      const [up_, knee, foot, toe] = legs[s];
      const ankle = W(t.ankles[s]);
      const k = ik(wp(up_), ankle, rest.thigh, rest.shin, Wd(t.kneePoles[s]));
      aim(up_, knee, k);
      aim(knee, foot, ankle);
      aim(foot, toe, W(t.toes[s]));
      const [arm, fore, hand] = arms[s];
      const hw = W(t.hands[s]);
      const e = ik(wp(arm), hw, rest.uarm, rest.farm, Wd(t.elbowPoles[s]));
      aim(arm, fore, e);
      aim(fore, hand, hw);
    }
  }

  return { root, pose, rest };
}
