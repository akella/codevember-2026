// A rigged humanoid (.glb, Mixamo bone names) made ready for the tracer: its mesh, as it stands at rest, cut into
// the pieces each major bone carries (a triangle goes with every bone that holds much of it, so joints overlap
// rather than crack), each piece with its own BVH; its proportions, for the choreography; and a way to pose it from
// the choreography's joints, as one rigid transform per piece. A ray meets a piece by being moved into the piece's
// rest frame at the ray's own time, so every reflection, at every delay, sees the right pose.
import { Box3, Matrix4, Quaternion, Vector3 } from "three";
import type { Bone, Mesh, MeshBasicMaterial, SkinnedMesh, Texture } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { Dims, Joints, V } from "../story/figure.ts";

// the bones that carry pieces; every other bone goes with its nearest one of these above it
export const MAJOR = [
  "hips", "spine", "spine1", "spine2", "neck", "head",
  "leftshoulder", "leftarm", "leftforearm", "lefthand",
  "rightshoulder", "rightarm", "rightforearm", "righthand",
  "leftupleg", "leftleg", "leftfoot", "lefttoebase",
  "rightupleg", "rightleg", "rightfoot", "righttoebase",
] as const;
type Major = (typeof MAJOR)[number];
// the fingers, three bones each (Mixamo's), when the rig has them: posed relative to their hand, so whatever moves the
// hand (an arm reaching, a glance) carries them; a rig without them gets the hand's own place in their slots
export const FINGERS = ["left", "right"].flatMap((s) => ["thumb", "index", "middle", "ring", "pinky"].flatMap((f) => [1, 2, 3].map((k) => `${s}hand${f}${k}`)));
// a pose: the major bones' world turns from rest, then each finger's turn relative to its hand (both as from a T)
export const POSE = [...MAJOR, ...FINGERS];
const EXTRA = ["headtop_end", "lefthandmiddle1", "lefthandindex1", "lefthandpinky1", "righthandmiddle1", "righthandindex1", "righthandpinky1", "lefttoe_end", "righttoe_end"];
const clean = (name: string) =>
  name
    .toLowerCase()
    .replace(/^mixamorig\d*[:_]?/, "")
    .replace(/(_end)?(_\d+)+$/, (m, e) => (e ? "_end" : ""))
    .replace(/[^a-z0-9_]/g, "");

// 3ds Max Biped names (Bip001-L-Thigh ...) as Mixamo's
const BIPED: Record<string, string> = {
  pelvis: "hips", spine: "spine", spine1: "spine1", spine2: "spine2", neck: "neck", head: "head",
  clavicle: "shoulder", upperarm: "arm", forearm: "forearm", hand: "hand", finger1: "handindex1", finger2: "handmiddle1", finger4: "handpinky1",
  thigh: "upleg", calf: "leg", foot: "foot", toe0: "toebase", headnub: "headtop_end", toe0nub: "toe_end",
};
const biped = (name: string) => {
  const m = name.toLowerCase().match(/^bip\d*[-_ ]+(?:(l|r)[-_ ]+)?([a-z]+\d*?)(?:_\d+)*$/);
  if (!m || !BIPED[m[2]]) return null;
  const side = m[1] === "l" ? "left" : m[1] === "r" ? "right" : "";
  return side || !/shoulder|arm|hand|leg|foot|toe/.test(BIPED[m[2]]) ? side + BIPED[m[2]] : null;
};

export type Piece = { bone: number; root: number; count: number };
export type Model = {
  restQ: Quaternion[]; // the major bones' world rotations as the file rests (to match a clip made on this very rig)
  tFix: Quaternion[]; // the turn of each major bone from that rest into the T the clips are given from
  pieces: Piece[];
  nodes: Float32Array; // 8 floats a node: min xyz, a; max xyz, b (as u32: a leaf has b = count | 1<<31, a = first)
  tris: Float32Array; // 12 a triangle: v0, edge 1, edge 2 (xyz + pad)
  attrs: Float32Array; // 16 a triangle: normals 0..2 (xyz + u), then v of each and the material
  materials: { color: [number, number, number]; image: ImageBitmap | HTMLImageElement | HTMLCanvasElement | null }[];
  dims: Dims;
  pose: (J: Joints, mirrored: boolean, out: Float32Array, at: number) => void; // 12 floats a bone: the inverse
  poseDelta: (q: Quaternion[], hips: Vector3) => void;
  write: (mirrored: boolean, out: Float32Array, at: number) => void;
  at: (k: string) => Vector3;
  caps: () => [V, V, number][];
  restHips: number;
  lookAt: (target: Vector3, w: number, most?: number) => void;
  palmOf: (side: "left" | "right") => { centre: Vector3; face: Vector3; dir: Vector3 };
  reachPalm: (side: "left" | "right", target: Vector3, w: number, aim?: { dir: Vector3; face: Vector3 }) => void;
  reachFoot: (side: "left" | "right", ankle: Vector3, w: number) => void;
  fingers: (side: "left" | "right", w: number, curl: number, spread?: number) => void;
  hasFingers: boolean;
  fwd0: Vector3;
  deltas: () => Quaternion[];
  hipsAt: () => Vector3;
  triangles: number;
  height: number;
  // the whole mesh for skinning: 16 floats a corner (rest position + u, normal + v, four weights, their bones), 4 u32
  // a triangle (corners, material), its BVH at rest (as nodes) and its nodes deepest level first
  skin: { verts: Float32Array; count: number; tris: Uint32Array; nodes: Float32Array; order: Uint32Array; levels: [number, number][] };
};

// split arr[lo, hi) (its elements index cen and box) where the surface area heuristic says, in place (12 bins along the
// longest axis of the centroids; the middle by count if no bin split works); returns where the second part starts
const sahSplit = (arr: number[], lo: number, hi: number, cen: Vector3[], box: (i: number) => Box3): number => {
  const cb = new Box3();
  for (let i = lo; i < hi; i++) cb.expandByPoint(cen[arr[i]]);
  const size = cb.getSize(new Vector3());
  const axis = size.x > size.y && size.x > size.z ? "x" : size.y > size.z ? "y" : "z";
  const median = () => {
    const part = arr.slice(lo, hi).sort((p, q) => cen[p][axis] - cen[q][axis]);
    arr.splice(lo, hi - lo, ...part);
    return (lo + hi) >> 1;
  };
  const ext = size[axis];
  if (ext < 1e-9) return median();
  const B = 12;
  const binOf = (i: number) => Math.min(B - 1, Math.floor(((cen[i][axis] - cb.min[axis]) / ext) * B));
  const bins = Array.from({ length: B }, () => ({ box: new Box3(), n: 0 }));
  for (let i = lo; i < hi; i++) {
    const b = bins[binOf(arr[i])];
    b.n++;
    b.box.union(box(arr[i]));
  }
  const tmp = new Vector3();
  const area = (b: Box3) => (b.isEmpty() ? 0 : (b.getSize(tmp), tmp.x * tmp.y + tmp.y * tmp.z + tmp.z * tmp.x));
  const leftA: number[] = [];
  const leftN: number[] = [];
  let acc = new Box3();
  let n = 0;
  for (let k = 0; k < B - 1; k++) {
    acc.union(bins[k].box);
    n += bins[k].n;
    leftA.push(area(acc));
    leftN.push(n);
  }
  acc = new Box3();
  n = 0;
  let best = Infinity;
  let split = -1;
  for (let k = B - 1; k >= 1; k--) {
    acc.union(bins[k].box);
    n += bins[k].n;
    const c = leftA[k - 1] * leftN[k - 1] + area(acc) * n;
    if (leftN[k - 1] > 0 && n > 0 && c < best) {
      best = c;
      split = k - 1;
    }
  }
  if (split < 0) return median();
  const left: number[] = [];
  const right: number[] = [];
  for (let i = lo; i < hi; i++) (binOf(arr[i]) <= split ? left : right).push(arr[i]);
  arr.splice(lo, hi - lo, ...left, ...right);
  return lo + left.length;
};

let BIND = false;
export const bindPose = (on: boolean) => (BIND = on);
export const loadModel = async (url: string): Promise<Model> => {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  // stood in the pose it was bound in (the file may be saved mid-animation)
  if (BIND) {
    scene.traverse((o) => (o as SkinnedMesh).isSkinnedMesh && (o as SkinnedMesh).skeleton.pose());
    scene.updateMatrixWorld(true);
  }
  const skinned: SkinnedMesh[] = [];
  scene.traverse((o) => {
    const m = o as SkinnedMesh;
    if (!m.isSkinnedMesh && !(o as Mesh).isMesh) return;
    const mat = (o as Mesh).material as MeshBasicMaterial;
    if (/toon|outline/i.test(mat.name ?? "")) return; // inverted-hull outlines
    skinned.push(m);
  });
  // the bones, by name
  const bones = new Map<string, Bone>();
  scene.traverse((o) => {
    if ((o as Bone).isBone) {
      const k = biped(o.name) ?? clean(o.name);
      if (!bones.has(k)) bones.set(k, o as Bone);
    }
  });
  // ends some rigs leave out: the top of the head, the tips of the toes (stood in for by a bone placed there)
  const standIn = (k: string, from: string, by: (p: Vector3, q: Vector3) => Vector3) => {
    if (bones.has(k) || !bones.has(from)) return;
    const b = bones.get(from)!;
    const tip = new (b.constructor as typeof Bone)();
    tip.name = k;
    b.add(tip);
    b.updateMatrixWorld(true);
    const w = by(b.getWorldPosition(new Vector3()), (b.parent as Bone).getWorldPosition(new Vector3()));
    tip.position.copy(b.worldToLocal(w));
    tip.updateMatrixWorld(true);
    bones.set(k, tip);
  };
  // the spine by its place between the hips and the neck, not its name (Tripo's rigs count it down: Spine02, Spine01,
  // Spine from the hips up)
  if (bones.has("hips") && bones.has("neck")) {
    const chain: Bone[] = [];
    for (let o = bones.get("neck")!.parent as Bone | null; o && o !== bones.get("hips"); o = o.parent as Bone | null) chain.unshift(o);
    if (chain.length >= 3) ["spine", "spine1", "spine2"].forEach((k, i) => bones.set(k, chain[Math.round((i * (chain.length - 1)) / 2)]));
  }
  if (!bones.has("headtop_end") && bones.has("head_end")) bones.set("headtop_end", bones.get("head_end")!);
  const restQ = MAJOR.map((k) => bones.get(k)?.getWorldQuaternion(new Quaternion()) ?? new Quaternion());
  standIn("headtop_end", "head", (h, n) => h.clone().addScaledVector(h.clone().sub(n), 1.8));
  for (const s of ["left", "right"]) standIn(`${s}toe_end`, `${s}toebase`, (t, f) => t.clone().addScaledVector(t.clone().sub(f).setY(0), 0.7));
  // a hand with no fingers (a scanned body): a middle finger on along the forearm, the index ahead of it, the little
  // finger behind (which of them is which only matters as a side; the palm is told to face down at rest)
  if (bones.has("leftupleg") && bones.has("rightupleg")) {
    const wp = (k: string) => bones.get(k)!.getWorldPosition(new Vector3());
    const ahead = wp("leftupleg").sub(wp("rightupleg")).cross(new Vector3(0, 1, 0)).normalize();
    for (const s of ["left", "right"]) {
      const along = (h: Vector3, f: Vector3) => h.clone().sub(f);
      standIn(`${s}handmiddle1`, `${s}hand`, (h, f) => h.clone().addScaledVector(along(h, f), 0.4));
      standIn(`${s}handindex1`, `${s}hand`, (h, f) => h.clone().addScaledVector(along(h, f), 0.38).addScaledVector(ahead, along(h, f).length() * 0.12));
      standIn(`${s}handpinky1`, `${s}hand`, (h, f) => h.clone().addScaledVector(along(h, f), 0.33).addScaledVector(ahead, -along(h, f).length() * 0.12));
    }
  }
  for (const k of [...MAJOR, ...EXTRA]) if (!bones.has(k)) throw new Error(`the rig has no bone like "${k}" (has ${[...bones.keys()].slice(0, 40).join(", ")} ...)`);
  const majorOf = new Map<Bone, number>();
  const majorBones = MAJOR.map((k) => bones.get(k)!);
  // meshes bound to some other skeleton (accessories on a helper rig that the file's own constraints moved): left out
  for (let i = skinned.length - 1; i >= 0; i--) {
    const m = skinned[i];
    if (m.isSkinnedMesh && !m.skeleton.bones.some((b) => majorBones.includes(b) || majorBones.some((mb) => b.parent && mb === b.parent))) {
      console.log(`echo: left out ${m.name} (not bound to the body)`);
      skinned.splice(i, 1);
    }
  }
  const toMajor = (b: Bone) => {
    if (majorOf.has(b)) return majorOf.get(b)!;
    let o: Bone | null = b;
    while (o && !majorBones.includes(o)) o = o.parent as Bone | null;
    const i = o ? majorBones.indexOf(o) : 0;
    majorOf.set(b, i);
    return i;
  };
  // the fingers the rig has (each with all three bones), and the posed bone a bone goes with: itself if a finger,
  // else (a finger's end, any helper) the nearest posed bone above it
  const fingerBones = FINGERS.map((k) => bones.get(k) ?? null);
  const hasFingers = fingerBones.every(Boolean);
  if (hasFingers) console.log("echo: the rig has fingers");
  const poseOf = new Map<Bone, number>();
  const toPose = (b: Bone) => {
    if (poseOf.has(b)) return poseOf.get(b)!;
    let o: Bone | null = b;
    while (o && !(hasFingers && fingerBones.includes(o)) && !majorBones.includes(o)) o = o.parent as Bone | null;
    const i = !o ? 0 : majorBones.includes(o) ? majorBones.indexOf(o) : MAJOR.length + fingerBones.indexOf(o);
    poseOf.set(b, i);
    return i;
  };

  // the mesh at rest, in the world; scaled so the legs are a mannequin's length (the choreography's lengths), unless
  // the file is a real person in metres already (a scan): then kept as it is, so that a performance filmed of that
  // person plays at the size it was acted (scaled up, every step of it grew with him)
  const at = (k: string) => bones.get(k)!.getWorldPosition(new Vector3());
  const legRaw = at("leftupleg").distanceTo(at("leftleg")) + at("leftleg").distanceTo(at("leftfoot"));
  const scale = legRaw > 0.6 && legRaw < 1.1 ? 1 : 0.9 / legRaw;
  console.log(`echo: legs ${legRaw.toFixed(3)} m in the file, ${scale === 1 ? "kept at that size" : `scaled by ${scale.toFixed(3)}`}`);
  const verts: { p: Vector3; n: Vector3; uv: [number, number]; w: number[]; wf: number[] }[][] = [];
  const triList: { v: number[]; mesh: number; mat: number }[] = [];
  const materials: Model["materials"] = [];
  const matIndex = new Map<unknown, number>();
  const box = new Box3();
  skinned.forEach((mesh, mi) => {
    const g = mesh.geometry;
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const uv = g.getAttribute("uv");
    const si = g.getAttribute("skinIndex");
    const sw = g.getAttribute("skinWeight");
    const nm = new Matrix4().copy(mesh.matrixWorld);
    const list: (typeof verts)[number] = [];
    for (let i = 0; i < pos.count; i++) {
      const p = new Vector3().fromBufferAttribute(pos, i);
      if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, p);
      p.applyMatrix4(mesh.matrixWorld).multiplyScalar(scale);
      box.expandByPoint(p);
      const n = new Vector3().fromBufferAttribute(nor, i).transformDirection(nm);
      const w = new Array(MAJOR.length).fill(0);
      const wf = new Array(POSE.length).fill(0); // the same by every posed bone (fingers too), for skinning
      if (mesh.isSkinnedMesh && si) {
        for (let c = 0; c < 4; c++) {
          const wc = sw.getComponent(i, c);
          if (wc <= 0) continue;
          const b = mesh.skeleton.bones[si.getComponent(i, c)] as Bone;
          w[toMajor(b)] += wc;
          wf[toPose(b)] += wc;
        }
      } else {
        w[toMajor((mesh.parent as Bone) ?? majorBones[0])] = 1;
        wf[toMajor((mesh.parent as Bone) ?? majorBones[0])] = 1;
      }
      list.push({ p, n, uv: uv ? [uv.getX(i), uv.getY(i)] : [0, 0], w, wf });
    }
    verts.push(list);
    const mat = mesh.material as MeshBasicMaterial;
    if (!matIndex.has(mat)) {
      matIndex.set(mat, materials.length);
      const img = (mat.map?.image ?? null) as Model["materials"][number]["image"];
      materials.push({ color: mat.color.toArray() as [number, number, number], image: img });
    }
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const v = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k));
      triList.push({ v, mesh: mi, mat: matIndex.get(mat)! });
    }
  });
  const floor = box.min.y;
  for (const l of verts) for (const v of l) v.p.y -= floor;
  const rest = new Map<string, Vector3>();
  for (const k of [...MAJOR, ...EXTRA, ...(hasFingers ? FINGERS : [])]) rest.set(k, at(k).multiplyScalar(scale).setY(at(k).y * scale - floor));
  const R = (k: string) => rest.get(k)!;

  // proportions, as the choreography wants them
  const hips = R("hips");
  const dims: Dims = {
    thigh: R("leftupleg").distanceTo(R("leftleg")),
    shin: R("leftleg").distanceTo(R("leftfoot")),
    ankle: (R("leftfoot").y + R("rightfoot").y) / 2,
    hipHalf: R("leftupleg").distanceTo(R("rightupleg")) / 2,
    hipDrop: hips.y - (R("leftupleg").y + R("rightupleg").y) / 2,
    upperArm: R("leftarm").distanceTo(R("leftforearm")),
    foreArm: R("leftforearm").distanceTo(R("lefthand")),
    shoulderHalf: R("leftarm").distanceTo(R("rightarm")) / 2,
    shoulderUp: (R("leftarm").y + R("rightarm").y) / 2 - hips.y,
    chestUp: R("spine2").y - hips.y,
    neckUp: R("neck").y - hips.y,
    neckTopUp: R("head").y - hips.y,
    headUp: (R("headtop_end").y - R("head").y) * 0.45,
    toe: Math.hypot(R("lefttoe_end").x - R("leftfoot").x, R("lefttoe_end").z - R("leftfoot").z),
    heel: 0.06,
    palm: R("lefthand").distanceTo(R("lefthandmiddle1")) * 0.75,
  };

  // the pieces: a corner goes with the deepest bone that most of its weight follows (its own and all below it), so
  // smeared weights (a scan's chest shared out between spine, shoulders and arms) stay with the trunk rather than
  // swinging out with an arm; a triangle goes with each of its corners' bones and with its own (by the three summed)
  const upOf = MAJOR.map((_, i) => (i ? toMajor(majorBones[i].parent as Bone) : -1));
  // where weights are shared the pieces overlap, so a bend does not open a crack: a corner also goes with a bone above
  // its own that keeps a good part of it, and (along the trunk only, where a crack would show) with one below
  const TRUNK = new Set(["spine", "spine1", "spine2", "neck", "head"].map((k) => MAJOR.indexOf(k as Major)));
  const followed = (w: number[], share: number, also?: Set<number>) => {
    const s = w.slice();
    for (let i = MAJOR.length - 1; i > 0; i--) s[upOf[i]] += s[i];
    let b = 0;
    for (;;) {
      const down = MAJOR.findIndex((_, i) => upOf[i] === b && s[i] > share * 0.5);
      if (down < 0) break;
      if (also && s[b] - s[down] > share * 0.35) also.add(b);
      b = down;
    }
    if (also) MAJOR.forEach((_, i) => upOf[i] === b && TRUNK.has(i) && s[i] > share * 0.3 && also.add(i));
    return b;
  };
  const pieceTris: number[][] = MAJOR.map(() => []);
  triList.forEach((tr, ti) => {
    const vs = tr.v.map((i) => verts[tr.mesh][i]);
    const sum = new Array(MAJOR.length).fill(0);
    for (const v of vs) v.w.forEach((w, j) => (sum[j] += w));
    const of = new Set([followed(sum, 3)]);
    for (const v of vs) of.add(followed(v.w, 1, of));
    of.forEach((j) => pieceTris[j].push(ti));
  });
  // each piece's BVH (binned by centroid, longest axis, leaves of up to 4)
  const nodes: number[] = [];
  const tris: number[] = [];
  const attrs: number[] = [];
  const pieces: Piece[] = [];
  const corner = (ti: number, k: number) => verts[triList[ti].mesh][triList[ti].v[k]];
  const triBox = (ti: number) => new Box3().setFromPoints([corner(ti, 0).p, corner(ti, 1).p, corner(ti, 2).p]);
  pieceTris.forEach((list, bone) => {
    if (!list.length) return;
    const cen = list.map((ti) => [0, 1, 2].reduce((c, k) => c.add(corner(ti, k).p), new Vector3()).divideScalar(3));
    const order = list.map((_, i) => i);
    const root = nodes.length / 8;
    const build = (lo: number, hi: number): number => {
      const me = nodes.length / 8;
      nodes.push(0, 0, 0, 0, 0, 0, 0, 0);
      const b = new Box3();
      for (let i = lo; i < hi; i++) for (let k = 0; k < 3; k++) b.expandByPoint(corner(list[order[i]], k).p);
      const put = (a: number, c: number) => {
        nodes.splice(me * 8, 8, b.min.x, b.min.y, b.min.z, a, b.max.x, b.max.y, b.max.z, c);
      };
      if (hi - lo <= 4) {
        const first = tris.length / 12;
        for (let i = lo; i < hi; i++) {
          const ti = list[order[i]];
          const [a, bb, c] = [0, 1, 2].map((k) => corner(ti, k));
          const e1 = bb.p.clone().sub(a.p);
          const e2 = c.p.clone().sub(a.p);
          tris.push(a.p.x, a.p.y, a.p.z, 0, e1.x, e1.y, e1.z, 0, e2.x, e2.y, e2.z, 0);
          attrs.push(a.n.x, a.n.y, a.n.z, a.uv[0], bb.n.x, bb.n.y, bb.n.z, bb.uv[0], c.n.x, c.n.y, c.n.z, c.uv[0], a.uv[1], bb.uv[1], c.uv[1], triList[ti].mat);
        }
        put(first, (hi - lo) | 0x80000000);
        return me;
      }
      const mid = sahSplit(order, lo, hi, cen, (i) => triBox(list[i]));
      const left = build(lo, mid);
      const right = build(mid, hi);
      put(left, right);
      return me;
    };
    build(0, list.length);
    pieces.push({ bone, root, count: list.length });
  });
  const f32 = new Float32Array(nodes);
  const u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < nodes.length; i += 8) {
    u32[i + 3] = nodes[i + 3];
    u32[i + 7] = nodes[i + 7] >>> 0;
  }

  // ---- the whole mesh, skinned (see skin.wgsl): every corner once with its four heaviest bones, every triangle once,
  // and one BVH over them at rest whose boxes are refitted to each pose it is skinned to
  const vBase: number[] = [];
  let nv = 0;
  for (const l of verts) {
    vBase.push(nv);
    nv += l.length;
  }
  const skinVerts = new Float32Array(nv * 16);
  verts.forEach((l, mi) =>
    l.forEach((v, i) => {
      const top = v.wf.map((w, j) => [w, j]).sort((a, b) => b[0] - a[0]).slice(0, 4);
      const sum = top.reduce((s, [w]) => s + w, 0) || 1;
      skinVerts.set([v.p.x, v.p.y, v.p.z, v.uv[0], v.n.x, v.n.y, v.n.z, v.uv[1], ...top.map(([w]) => w / sum), ...top.map(([, j]) => j)], (vBase[mi] + i) * 16);
    }),
  );
  const sTris: number[] = [];
  const sNodes: number[] = [];
  const depthOf: number[] = [];
  {
    const all = triList.map((_, i) => i);
    const cen = all.map((ti) => [0, 1, 2].reduce((c, k) => c.add(corner(ti, k).p), new Vector3()).divideScalar(3));
    const build = (lo: number, hi: number, depth: number): number => {
      const me = sNodes.length / 8;
      sNodes.push(0, 0, 0, 0, 0, 0, 0, 0);
      depthOf.push(depth);
      const b = new Box3();
      for (let i = lo; i < hi; i++) for (let k = 0; k < 3; k++) b.expandByPoint(corner(all[i], k).p);
      const put = (a: number, c: number) => sNodes.splice(me * 8, 8, b.min.x, b.min.y, b.min.z, a, b.max.x, b.max.y, b.max.z, c);
      if (hi - lo <= 4) {
        const first = sTris.length / 4;
        for (let i = lo; i < hi; i++) {
          const tr = triList[all[i]];
          sTris.push(...tr.v.map((k) => vBase[tr.mesh] + k), tr.mat);
        }
        put(first, (hi - lo) | 0x80000000);
        return me;
      }
      const mid = sahSplit(all, lo, hi, cen, triBox);
      put(build(lo, mid, depth + 1), build(mid, hi, depth + 1));
      return me;
    };
    build(0, all.length, 0);
  }
  const skinNodes = new Float32Array(sNodes);
  {
    const u = new Uint32Array(skinNodes.buffer);
    for (let i = 0; i < sNodes.length; i += 8) {
      u[i + 3] = sNodes[i + 3];
      u[i + 7] = sNodes[i + 7] >>> 0;
    }
  }
  // refitted deepest first, a level at a time
  const deepest = Math.max(...depthOf);
  console.log(`echo: skinned BVH ${depthOf.length} nodes, ${deepest + 1} levels`);
  const byLevel: number[] = [];
  const levels: [number, number][] = [];
  for (let d = deepest; d >= 0; d--) {
    const at = byLevel.length;
    depthOf.forEach((dd, i) => dd === d && byLevel.push(i));
    levels.push([at, byLevel.length - at]);
  }
  const skin = { verts: skinVerts, count: nv, tris: new Uint32Array(sTris), nodes: skinNodes, order: new Uint32Array(byLevel), levels };

  // ---- posing: a world rotation for each bone from the joints, then its place down the chain from the hips
  const v = (p: V) => new Vector3(p[0], p[1], p[2]);
  const basis = (d: Vector3, h: Vector3) => {
    const x = d.clone().normalize();
    const y = h.clone().sub(x.clone().multiplyScalar(h.dot(x))).normalize();
    return new Matrix4().makeBasis(x, y, x.clone().cross(y));
  };
  const align = (d: Vector3, h: Vector3, d0: Vector3, h0: Vector3) => new Quaternion().setFromRotationMatrix(basis(d, h).multiply(basis(d0, h0).transpose()));
  const left0 = R("leftupleg").clone().sub(R("rightupleg")).normalize();
  const up0 = new Vector3(0, 1, 0);
  const fwd0 = left0.clone().cross(up0).normalize();
  const rest0 = {
    hipD: up0, hipH: left0,
    chestD: R("neck").clone().sub(R("spine2")).normalize(), chestH: R("leftarm").clone().sub(R("rightarm")).normalize(),
    headD: R("headtop_end").clone().sub(R("head")).normalize(), headH: left0,
  };
  const parentOf = MAJOR.map((k) => {
    let o = bones.get(k)!.parent as Bone | null;
    while (o && !majorBones.includes(o)) o = o.parent as Bone | null;
    return o ? majorBones.indexOf(o) : -1;
  });
  // which way a two-bone limb bends (pole), and about what (hinge): from where the middle joint is while the limb is
  // clearly bent, from the lower bone's own axis as it straightens (where the joint's offset from the line vanishes
  // and its direction flips about)
  const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // (taken against the limb's line as the pose has it, then turned with that line onto the one to the target: a
  // target far from where the pose had the end does not swing the joint to another side)
  const poleOf = (lower: Quaternion, hinge0: Vector3, was: Vector3, line: Vector3, offset: Vector3, len: number): [Vector3, Vector3] => {
    const axis = hinge0.clone().applyQuaternion(lower);
    const hb = axis.clone().addScaledVector(was, -axis.dot(was)).normalize();
    const pb = was.clone().cross(hb).normalize();
    const off = offset.clone().addScaledVector(was, -offset.dot(was));
    const s = smoothstep(0.03, 0.12, off.length() / len);
    const turn = new Quaternion().setFromUnitVectors(was, line);
    return [pb.multiplyScalar(1 - s).addScaledVector(off.normalize(), s).normalize().applyQuaternion(turn), axis.applyQuaternion(turn)];
  };
  const hingeOf = (u: Vector3, f: Vector3, axis: Vector3) => {
    const hb = axis.clone().addScaledVector(u, -axis.dot(u)).normalize();
    const ha = u.clone().cross(f);
    const s = smoothstep(0.05, 0.25, ha.length());
    ha.normalize();
    if (ha.dot(hb) < 0) ha.negate();
    return hb.multiplyScalar(1 - s).addScaledVector(ha, s).normalize();
  };
  const reach = (root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3) => {
    const d = target.clone().sub(root);
    const dist = Math.min(Math.max(d.length(), 1e-3), l1 + l2 - 1e-4);
    const dir = d.normalize();
    const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    const side = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
    return [root.clone().addScaledVector(dir, a).addScaledVector(side, h), root.clone().addScaledVector(dir, dist)];
  };
  const limb = (names: [string, string, string], d0bend: Vector3) => {
    const [a, b, c] = names.map(R);
    const u0 = b.clone().sub(a).normalize();
    const f0 = c.clone().sub(b).normalize();
    const hinge0 = u0.clone().cross(d0bend).normalize();
    return { u0, f0, hinge0, l1: a.distanceTo(b), l2: b.distanceTo(c) };
  };
  const armL = limb(["leftarm", "leftforearm", "lefthand"], fwd0);
  const armR = limb(["rightarm", "rightforearm", "righthand"], fwd0);
  const legL = limb(["leftupleg", "leftleg", "leftfoot"], fwd0.clone().negate());
  const legR = limb(["rightupleg", "rightleg", "rightfoot"], fwd0.clone().negate());
  const hand0 = (side: string) => {
    const d = R(`${side}handmiddle1`).clone().sub(R(`${side}hand`)).normalize();
    let face = d.clone().cross(R(`${side}handindex1`).clone().sub(R(`${side}handpinky1`))).normalize();
    if (face.y > 0) face.negate(); // at rest (a T) the palms face down
    return { d, face };
  };
  const handL0 = hand0("left");
  const handR0 = hand0("right");
  const foot0 = (side: string) => R(`${side}toe_end`).clone().sub(R(`${side}foot`)).normalize();
  const footL0 = foot0("left");
  const footR0 = foot0("right");
  const I = MAJOR.reduce((m, k, i) => ((m[k] = i), m), {} as Record<Major, number>);
  const restP = MAJOR.map((k) => R(k));
  const rot: Quaternion[] = MAJOR.map(() => new Quaternion());
  const pos: Vector3[] = MAJOR.map(() => new Vector3());
  // the fingers: each one's turn relative to its hand (as from a T, like a clip's), its rest place, its posed bone
  // above (its hand, or the finger bone before it)
  const NF = FINGERS.length;
  const fingerLocal = FINGERS.map(() => new Quaternion());
  const handOfF = FINGERS.map((k) => I[(k.startsWith("left") ? "lefthand" : "righthand") as Major]);
  const fRest = FINGERS.map((k, j) => (hasFingers ? R(k) : restP[handOfF[j]]));
  const fUp = FINGERS.map((k, j) => (k.endsWith("1") ? -1 : j - 1));
  const fRot = FINGERS.map(() => new Quaternion());
  const fPos = FINGERS.map(() => new Vector3());
  const m4 = new Matrix4();
  const place = (i: number) => {
    const p = parentOf[i];
    pos[i].copy(restP[i]).sub(restP[p]).applyQuaternion(rot[p]).add(pos[p]);
  };
  const pose = (J: Joints, mirrored: boolean, out: Float32Array, base: number) => {
    // his +x side (the choreography's "R") is the rig's left
    const hipQ = align(v(J.hipY).lerp(v(J.chestY), 0.3), v(J.hipX), rest0.hipD, rest0.hipH);
    const chestQ = align(v(J.chestY), v(J.chestX), rest0.chestD, rest0.chestH);
    const lookV = v(J.look);
    const hupV = v(J.hup);
    const headQ = align(hupV, hupV.clone().cross(lookV), rest0.headD, rest0.headH);
    rot[I.hips].copy(hipQ);
    pos[I.hips].copy(v(J.pelvis));
    rot[I.spine].slerpQuaternions(hipQ, chestQ, 1 / 3);
    rot[I.spine1].slerpQuaternions(hipQ, chestQ, 2 / 3);
    rot[I.spine2].copy(chestQ);
    rot[I.neck].slerpQuaternions(chestQ, headQ, 0.5);
    rot[I.head].copy(headQ);
    rot[I.leftshoulder].copy(chestQ);
    rot[I.rightshoulder].copy(chestQ);
    for (const k of ["spine", "spine1", "spine2", "neck", "head", "leftshoulder", "rightshoulder", "leftarm", "rightarm", "leftupleg", "rightupleg"] as Major[]) place(I[k]);
    const arm = (side: "left" | "right", L: typeof armL, wrist: V, pole: V, hd: V, face: V, h0: typeof handL0) => {
      const a = pos[I[`${side}arm`]];
      const [e, w] = reach(a, v(wrist), L.l1, L.l2, v(pole));
      const u = e.clone().sub(a).normalize();
      const f = w.clone().sub(e).normalize();
      let hinge = u.clone().cross(f);
      if (hinge.length() < 0.05) hinge = u.clone().cross(v(pole).negate());
      hinge.normalize();
      rot[I[`${side}arm`]].copy(align(u, hinge, L.u0, L.hinge0));
      rot[I[`${side}forearm`]].copy(align(f, hinge, L.f0, L.hinge0));
      place(I[`${side}forearm`]);
      place(I[`${side}hand`]);
      rot[I[`${side}hand`]].copy(align(v(hd), v(face), h0.d, h0.face));
    };
    arm("left", armL, J.wR, J.poleR, J.handDirR, J.palmR, handL0);
    arm("right", armR, J.wL, J.poleL, J.handDirL, J.palmL, handR0);
    const leg = (side: "left" | "right", L: typeof legL, ankle: V, toe: V, kp: V, ff: V, f0: Vector3) => {
      const a = pos[I[`${side}upleg`]];
      const [k, an] = reach(a, v(ankle), L.l1, L.l2, v(kp));
      const u = k.clone().sub(a).normalize();
      const f = an.clone().sub(k).normalize();
      let hinge = u.clone().cross(f);
      if (hinge.length() < 0.05) hinge = u.clone().cross(v(kp).negate());
      hinge.normalize();
      rot[I[`${side}upleg`]].copy(align(u, hinge, L.u0, L.hinge0));
      rot[I[`${side}leg`]].copy(align(f, hinge, L.f0, L.hinge0));
      place(I[`${side}leg`]);
      place(I[`${side}foot`]);
      const fd = v(toe).sub(an).normalize();
      const fside = new Vector3(0, 1, 0).cross(v(ff)).normalize();
      const q = align(fd, fside, f0, left0);
      rot[I[`${side}foot`]].copy(q);
      rot[I[`${side}toebase`]].copy(q);
      place(I[`${side}toebase`]);
    };
    leg("left", legL, J.aR, J.toeR, J.kpR, J.footR, footL0);
    leg("right", legR, J.aL, J.toeL, J.kpL, J.footL, footR0);
    fingerLocal.forEach((q) => q.identity());
    write(mirrored, out, base);
  };
  // each piece: from its rest place to its posed place, written as the inverse (world to rest), mirrored if so
  const put = (q: Quaternion, p: Vector3, p0: Vector3, mirrored: boolean, out: Float32Array, o: number) => {
    m4.makeRotationFromQuaternion(q).transpose(); // R^T
    const t = p0.clone().sub(p.clone().applyMatrix4(m4)); // p0 - R^T p
    const e = m4.elements;
    const zs = mirrored ? -1 : 1;
    // rows of the 3x4 inverse, each (x, y, z, w) acting on (x, y, z, 1); mirroring flips the z of what comes in
    out.set([e[0], e[4], e[8] * zs, t.x, e[1], e[5], e[9] * zs, t.y, e[2], e[6], e[10] * zs, t.z], o);
  };
  // the fingers where the hands now are: world turn = hand's * (its T-fix undone, the finger's turn, the fix again)
  const placeFingers = () => {
    FINGERS.forEach((_, j) => {
      const h = handOfF[j];
      if (!hasFingers) {
        fRot[j].copy(rot[h]);
        fPos[j].copy(pos[h]);
        return;
      }
      fRot[j].copy(rot[h]).multiply(unfix[h]).multiply(fingerLocal[j]).multiply(fix[h]);
      const up = fUp[j];
      const [pr, pp, p0] = up < 0 ? [rot[h], pos[h], restP[h]] : [fRot[up], fPos[up], fRest[up]];
      fPos[j].copy(fRest[j]).sub(p0).applyQuaternion(pr).add(pp);
    });
  };
  const write = (mirrored: boolean, out: Float32Array, base: number) => {
    MAJOR.forEach((_, i) => put(rot[i], pos[i], restP[i], mirrored, out, base + i * 12));
    placeFingers();
    FINGERS.forEach((_, j) => put(fRot[j], fPos[j], fRest[j], mirrored, out, base + (MAJOR.length + j) * 12));
  };
  // a pose given as world rotations from rest (as clips give them) and where the hips are
  // the clips' turns are from a T: a rig saved in another pose (an arm down or up) is first turned into one, limb by
  // limb (deltas are given and taken from that T)
  // (first the whole of it turned to face the way the clips start, its hips square to +z)
  const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.atan2(-left0.z, left0.x));
  const fix = MAJOR.map(() => turned.clone());
  {
    const down = new Vector3(0, -1, 0);
    const out = (s: string) => new Vector3(s === "left" ? 1 : -1, 0, 0);
    for (const s of ["left", "right"]) {
      const pairs: [string, string, Vector3][] = [[`${s}arm`, `${s}forearm`, out(s)], [`${s}forearm`, `${s}hand`, out(s)], [`${s}hand`, `${s}handmiddle1`, out(s)], [`${s}upleg`, `${s}leg`, down], [`${s}leg`, `${s}foot`, down]];
      for (const [a, b, to] of pairs) {
        const q = new Quaternion().setFromUnitVectors(R(b).clone().sub(R(a)).normalize().applyQuaternion(turned), to).multiply(turned);
        fix[I[a as Major]].copy(q);
        // (anything below that is not set here goes with it)
        if (a.endsWith("leg") && !a.endsWith("upleg")) for (const j of [I[`${s}foot` as Major], I[`${s}toebase` as Major]]) fix[j].copy(q);
      }
    }
    // and the head held up (a head cocked in the saved pose would stay cocked)
    const up = new Vector3(0, 1, 0);
    const neckQ = new Quaternion().setFromUnitVectors(R("head").clone().sub(R("neck")).normalize().applyQuaternion(turned), up).multiply(turned);
    const headQ = new Quaternion().setFromUnitVectors(R("headtop_end").clone().sub(R("head")).normalize().applyQuaternion(turned), up).multiply(turned);
    fix[I.neck].copy(neckQ);
    fix[I.head].copy(headQ);
    const most = Math.max(...fix.map((q) => (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI));
    if (most > 10) console.log(`echo: the rig rests ${most.toFixed(0)} degrees off a T at most; turned into one`);
  }
  const unfix = fix.map((q) => q.clone().invert());
  const poseDelta = (q: Quaternion[], hipsAt: Vector3) => {
    for (let i = 0; i < MAJOR.length; i++) rot[i].copy(q[i]).multiply(fix[i]);
    for (let j = 0; j < NF; j++) fingerLocal[j].copy(q[MAJOR.length + j] ?? new Quaternion());
    pos[I.hips].copy(hipsAt);
    for (let i = 1; i < MAJOR.length; i++) place(i);
  };
  const placeAll = () => {
    for (let i = 1; i < MAJOR.length; i++) place(i);
  };
  const below = MAJOR.map((_, i) => MAJOR.map((_, j) => j).filter((j) => {
    let p = j;
    while (p >= 0 && p !== i) p = parentOf[p];
    return p === i;
  }));
  // turn a bone and all below it by q (world), about its joint
  const turnFrom = (i: number, q: Quaternion) => {
    for (const j of below[i]) rot[j].premultiply(q);
  };
  // look toward a point: the chest, neck and head share the turn, as far as a neck goes
  const lookAt = (target: Vector3, w: number, most = 1.3) => {
    if (w <= 0) return;
    const head = pos[I.head].clone().add(new Vector3(0, 0.08, 0));
    const f = fwd0.clone().applyQuaternion(rot[I.head]);
    const d = target.clone().sub(head).normalize();
    const full = new Quaternion().setFromUnitVectors(f, d);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(full.w)));
    if (angle > most) full.slerp(new Quaternion(), 1 - most / angle);
    for (const [k, share] of [["spine2", 0.25], ["neck", 0.3], ["head", 0.45]] as [Major, number][]) {
      turnFrom(I[k], new Quaternion().slerp(full, share * w));
    }
    placeAll();
  };
  // where a palm is and which way it faces
  const palmOf = (side: "left" | "right") => {
    const h0 = side === "left" ? handL0 : handR0;
    const centre = jointAt(`${side}hand`).lerp(jointAt(`${side}handmiddle1`), 0.6);
    return { centre, face: h0.face.clone().applyQuaternion(rot[I[`${side}hand`]]), dir: h0.d.clone().applyQuaternion(rot[I[`${side}hand`]]) };
  };
  // put a palm at a point (its surface there), the elbow kept the way the clip had it; optionally aim the hand
  const reachPalm = (side: "left" | "right", target: Vector3, w: number, aim?: { dir: Vector3; face: Vector3 }) => {
    if (w <= 0) return;
    const L = side === "left" ? armL : armR;
    const h0 = side === "left" ? handL0 : handR0;
    const [ia, ifo, ih] = [I[`${side}arm`], I[`${side}forearm`], I[`${side}hand`]];
    const now = palmOf(side);
    const dir = aim ? aim.dir.clone().normalize() : now.dir;
    const face = aim ? aim.face.clone().normalize() : now.face;
    const wrist = target.clone().addScaledVector(face, -0.018).addScaledVector(dir, -dims.palm / 0.75 * 0.6);
    const a = pos[ia].clone();
    const line = wrist.clone().sub(a).normalize();
    const [pole, axis] = poleOf(rot[ifo], L.hinge0, pos[ih].clone().sub(a).normalize(), line, pos[ifo].clone().sub(a), L.l1 + L.l2);
    const [e, wr] = reach(a, wrist, L.l1, L.l2, pole);
    const u = e.clone().sub(a).normalize();
    const f = wr.clone().sub(e).normalize();
    const hinge = hingeOf(u, f, axis);
    const oldFore = rot[ifo].clone();
    const qa = align(u, hinge, L.u0, L.hinge0);
    const qf = align(f, hinge, L.f0, L.hinge0);
    const qh = aim ? align(dir, face, h0.d, h0.face) : qf.clone().multiply(oldFore.clone().invert()).multiply(rot[ih]);
    rot[ia].slerp(qa, w);
    rot[ifo].slerp(qf, w);
    rot[ih].slerp(qh, w);
    for (const j of below[ih]) if (j !== ih) rot[j].copy(rot[ih]);
    placeAll();
  };
  // a hand's fingers bent by `curl` radians at each joint (0: as they rest, near straight in a scan; less: bent back),
  // the thumb by half, each about its own knuckle's axis (across the finger, so the tip comes toward the palm), as a
  // share w of the way from what the clip has
  const flexAxis = FINGERS.map((k, j) => {
    const side = k.startsWith("left") ? "left" : "right";
    const h0 = side === "left" ? handL0 : handR0;
    const first = j - ((j % 3) as number);
    const end = j % 3 === 2 ? fRest[j].clone().add(fRest[j].clone().sub(fRest[j - 1])) : fRest[j + 1];
    const d = end.clone().sub(fRest[first]).normalize();
    // in the T the fingers' turns are given in (the hand's fix applied)
    return d.cross(h0.face).normalize().applyQuaternion(fix[handOfF[j]]);
  });
  const fingers = (side: "left" | "right", w: number, curl: number, spread = 0) => {
    if (w <= 0 || !hasFingers) return;
    const tq = new Quaternion();
    FINGERS.forEach((k, j) => {
      if (!k.startsWith(side)) return;
      const thumb = k.includes("thumb");
      const n = (j % 3) + 1; // relative to the hand: the turns of the joints before it add up
      tq.setFromAxisAngle(flexAxis[j], (thumb ? 0.5 : 1) * curl * n);
      if (spread && !thumb) {
        const f = ["index", "middle", "ring", "pinky"].findIndex((x) => k.includes(x));
        const h0 = side === "left" ? handL0 : handR0;
        tq.premultiply(new Quaternion().setFromAxisAngle(h0.face.clone().applyQuaternion(fix[handOfF[j]]), spread * (f - 1.5) * (side === "left" ? 1 : -1)));
      }
      fingerLocal[j].slerp(tq, w);
    });
  };
  // put an ankle at a point (a foot kept planted), the knee kept the way the clip had it, the foot kept turned as it was
  const reachFoot = (side: "left" | "right", ankle: Vector3, w: number) => {
    if (w <= 0) return;
    const L = side === "left" ? legL : legR;
    const [iu, il, ifo] = [I[`${side}upleg`], I[`${side}leg`], I[`${side}foot`]];
    const a = pos[iu].clone();
    const target = pos[ifo].clone().lerp(ankle, w);
    const line = target.clone().sub(a).normalize();
    // the knee's axis as the pose has it (defined even with the leg straight, where the knee's offset is not)
    const [pole, axis] = poleOf(rot[il], L.hinge0, pos[ifo].clone().sub(a).normalize(), line, pos[il].clone().sub(a), L.l1 + L.l2);
    const [k, an] = reach(a, target, L.l1, L.l2, pole);
    const u = k.clone().sub(a).normalize();
    const f = an.clone().sub(k).normalize();
    const hinge = hingeOf(u, f, axis);
    const oldLeg = rot[il].clone();
    rot[iu].copy(align(u, hinge, L.u0, L.hinge0));
    rot[il].copy(align(f, hinge, L.f0, L.hinge0));
    // the foot (and toes) turn as the shin turned about itself, so the ankle does not wring (he pivots on the foot)
    const d = rot[il].clone().multiply(oldLeg.invert());
    const along = f.dot(new Vector3(d.x, d.y, d.z));
    const twist = new Quaternion(f.x * along, f.y * along, f.z * along, d.w).normalize();
    rot[ifo].premultiply(twist);
    rot[I[`${side}toebase`]].premultiply(twist);
    placeAll();
  };
  // where the joints are in the pose last made (and a few ends), and the mannequin's capsules for its shadows
  const extraOf: Record<string, Major> = { headtop_end: "head", lefttoe_end: "lefttoebase", righttoe_end: "righttoebase", lefthandmiddle1: "lefthand", righthandmiddle1: "righthand" };
  const jointAt = (k: string): Vector3 => {
    const m = extraOf[k];
    if (!m) return pos[I[k as Major]].clone();
    return R(k).clone().sub(restP[I[m]]).applyQuaternion(rot[I[m]]).add(pos[I[m]]);
  };
  const caps = (): [V, V, number][] => {
    const p = (k: string) => jointAt(k).toArray() as V;
    const mid = (k1: string, k2: string, w = 0.5) => jointAt(k1).lerp(jointAt(k2), w).toArray() as V;
    const palm = (s: string) => mid(`${s}hand`, `${s}handmiddle1`, 0.6);
    return [
      [mid("head", "headtop_end", 0.35), mid("head", "headtop_end", 0.65), 0.1],
      [p("neck"), p("head"), 0.05],
      [p("spine"), p("spine2"), 0.13],
      [p("leftarm"), p("rightarm"), 0.07],
      [p("leftupleg"), p("rightupleg"), 0.11],
      [p("leftarm"), p("leftforearm"), 0.05],
      [p("leftforearm"), p("lefthand"), 0.042],
      [palm("left"), palm("left"), 0.05],
      [p("rightarm"), p("rightforearm"), 0.05],
      [p("rightforearm"), p("righthand"), 0.042],
      [palm("right"), palm("right"), 0.05],
      [p("leftupleg"), p("leftleg"), 0.08],
      [p("leftleg"), p("leftfoot"), 0.055],
      [p("leftfoot"), p("lefttoe_end"), 0.045],
      [p("rightupleg"), p("rightleg"), 0.08],
      [p("rightleg"), p("rightfoot"), 0.055],
      [p("rightfoot"), p("righttoe_end"), 0.045],
    ];
  };

  return {
    pieces,
    nodes: f32,
    tris: new Float32Array(tris),
    attrs: new Float32Array(attrs),
    materials,
    dims,
    pose,
    poseDelta,
    write,
    at: jointAt,
    caps,
    lookAt,
    palmOf,
    reachPalm,
    reachFoot,
    fwd0,
    deltas: () => [...rot.map((q, i) => q.clone().multiply(unfix[i])), ...fingerLocal.map((q) => q.clone())],
    fingers,
    hasFingers,
    hipsAt: () => pos[I.hips].clone(),
    restHips: R("hips").y,
    triangles: triList.length,
    height: box.max.y - box.min.y,
    skin,
    restQ,
    tFix: fix,
  };
};

// the textures as one array of layers (all the same size), and each material's colour; a material with no texture
// gets a white layer
export const textureLayers = (m: Model, size = 1024) => {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const layers: ImageData[] = m.materials.map((mt) => {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size, size);
    if (mt.image) ctx.drawImage(mt.image as CanvasImageSource, 0, 0, size, size);
    // times the material's colour (kept linear by three; near enough as sRGB here)
    const [r, g, bl] = mt.color.map((c) => Math.round(255 * Math.pow(Math.min(1, c), 1 / 2.2)));
    if (r < 255 || g < 255 || bl < 255) {
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = `rgb(${r},${g},${bl})`;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = "source-over";
    }
    return ctx.getImageData(0, 0, size, size);
  });
  return layers;
};
export type { Texture };
