import { AnimationClip, Bone, Group, Mesh, MeshStandardMaterial, Object3D, QuaternionKeyframeTrack, VectorKeyframeTrack } from "three/webgpu";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { LOOP_SECONDS } from "./config";
import type { createRider } from "./rider";

/**
 * Dev tool for the cloth bake: writes output/bake/rider_anim.glb with the posed body
 * (skinned, plus a clip sampling the real pedalling pose incl. IK) and the bicycle.
 * Sim time τ maps to the loop as phase = τ / LOOP_SECONDS, so crank angle at τ matches
 * the scene's crank angle at loopTime = τ (mod the loop).
 */
export async function exportRiderForBake(rider: ReturnType<typeof createRider>, seconds = 16, fps = 30) {
  await rider.skinReady;
  const skin = rider.bake.skin();
  if (!skin) throw new Error("no skin");
  const bones: Bone[] = [];
  skin.root.traverse((o: Object3D) => (o as Bone).isBone && bones.push(o as Bone));
  const n = Math.round(seconds * fps) + 1;
  const times = new Float32Array(n);
  const q = bones.map(() => new Float32Array(n * 4));
  const p = bones.map(() => new Float32Array(n * 3));
  for (let f = 0; f < n; f++) {
    const tau = f / fps;
    times[f] = tau;
    rider.bake.pose(tau / LOOP_SECONDS);
    bones.forEach((b, i) => {
      b.quaternion.toArray(q[i], f * 4);
      b.position.toArray(p[i], f * 3);
    });
  }
  const tracks = bones.flatMap((b, i) => [
    new QuaternionKeyframeTrack(`${b.name}.quaternion`, times, q[i]),
    ...(b.name.endsWith("Hips") ? [new VectorKeyframeTrack(`${b.name}.position`, times, p[i])] : []),
  ]);
  const clip = new AnimationClip("ride", seconds, tracks);

  // plain materials so the exporter understands them (colours/maps only matter for previews)
  const swap: [Mesh, unknown][] = [];
  const plain = (o: Object3D) =>
    o.traverse((m: Object3D) => {
      const mesh = m as Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as unknown as { color?: { getHex(): number }; map?: unknown };
      swap.push([mesh, mesh.material]);
      mesh.material = new MeshStandardMaterial({ color: src.color?.getHex() ?? 0xffffff, map: (src.map as never) ?? null });
    });
  const bikeOnly = new Group();
  bikeOnly.name = "bicycle";
  const bg = rider.bake.bicycle.group;
  const bgParent = bg.parent!;
  bikeOnly.add(bg);
  plain(skin.root);
  plain(bikeOnly);
  // drop non-mesh helpers the exporter may choke on (chain/link shader is plain geometry anyway)
  try {
    const glb = (await new GLTFExporter().parseAsync([skin.root, bikeOnly] as never, { binary: true, animations: [[clip], []] as never })) as ArrayBuffer;
    const r = await fetch("/__save?name=rider_anim.glb", { method: "POST", body: glb });
    return { bytes: glb.byteLength, frames: n, fps, ...(await r.json()) };
  } finally {
    swap.forEach(([m, mat]) => (m.material = mat as never));
    bgParent.add(bg);
    rider.bake.pose(0);
  }
}
