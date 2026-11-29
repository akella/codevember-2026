// The rig viewer of the rigging work (its page of iterations), cut down for the notes: the scan on its skeleton playing
// a take, the phone video it came from in the corner, GVHMR's own joints beside him, the weights of any bone. three.js
// (WebGL) on its own; nothing here is the traced page.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

type Take = { id: string; title: string; subtitle?: string; model: string; video?: string; overlay?: string; clip?: string; notes?: string; videoOffset?: number };
type Joints = { fps: number; parents: number[]; frames: [number, number, number][][] };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const on = (id: string) => $<HTMLInputElement>(id).checked;
const stage = $("stage");

// ---- the scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c0b0a);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;

const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
camera.position.set(0.7, 1.25, 5.4);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.85, 0);
controls.enableDamping = true;

const key = new THREE.DirectionalLight(0xfff4e6, 2.2);
key.position.set(2, 4, 3);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.1, far: 15 });
scene.add(key, new THREE.HemisphereLight(0xe6e2ff, 0x30281e, 0.6));

const floor = new THREE.Mesh(new THREE.CircleGeometry(8, 64), new THREE.ShadowMaterial({ opacity: 0.35 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(16, 64, 0x4a4033, 0x221f1b);
grid.position.y = 0.001;
scene.add(grid);

const resize = () => {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
};
addEventListener("resize", resize);
resize();

// ---- what is shown
const loader = new GLTFLoader();
const clock = new THREE.Clock();
let takes: Take[] = [];
type Shown = { take: Take; root: THREE.Object3D; mixer: THREE.AnimationMixer; action: THREE.AnimationAction | null; skinned: THREE.SkinnedMesh[]; skel: THREE.SkeletonHelper; bones: THREE.Bone[] };
let cur: Shown | null = null;
let playing = true;
let overlay: { group: THREE.Group; lines: THREE.LineSegments; dots: THREE.InstancedMesh; data: Joints; segs: [number, number][] } | null = null;
const OVERLAY_OFFSET = 1.1; // GVHMR's own joints, a little to his side

const loadOverlay = async (url?: string) => {
  if (overlay) scene.remove(overlay.group);
  overlay = null;
  if (!url) return;
  const data: Joints = await (await fetch(url)).json();
  const group = new THREE.Group();
  group.position.x = OVERLAY_OFFSET;
  const segs = data.parents.map((p, j) => [p, j] as [number, number]).filter(([p]) => p >= 0);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(segs.length * 6), 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x5ad1ff }));
  const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffb347 }), data.frames[0].length);
  group.add(lines, dots);
  scene.add(group);
  overlay = { group, lines, dots, data, segs };
};
const m4 = new THREE.Matrix4();
const updateOverlay = (t: number) => {
  if (!overlay) return;
  overlay.group.visible = on("ovl");
  const { data, segs, lines, dots } = overlay;
  const fr = data.frames[Math.min(data.frames.length - 1, Math.max(0, Math.round(t * data.fps)))];
  const pos = lines.geometry.attributes.position as THREE.BufferAttribute;
  segs.forEach(([a, b], k) => {
    pos.setXYZ(2 * k, ...fr[a]);
    pos.setXYZ(2 * k + 1, ...fr[b]);
  });
  pos.needsUpdate = true;
  lines.geometry.computeBoundingSphere();
  fr.forEach((p, j) => dots.setMatrixAt(j, m4.makeTranslation(p[0], p[1], p[2])));
  dots.instanceMatrix.needsUpdate = true;
};

const heatMat = new THREE.MeshBasicMaterial({ vertexColors: true });
const wireMat = new THREE.MeshBasicMaterial({ color: 0x9aa4b5, wireframe: true });

const select = async (i: number) => {
  const take = takes[i];
  $<HTMLSelectElement>("take").value = String(i);
  $("notes").textContent = take.notes ?? "";
  status(`loading ${take.title} …`);
  const gltf = await loader.loadAsync(take.model);
  if (cur) {
    scene.remove(cur.root, cur.skel);
    cur.mixer.stopAllAction();
  }
  const root = gltf.scene;
  const skinned: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.userData.mat = m.material;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh);
  });
  scene.add(root);
  const skel = new THREE.SkeletonHelper(root);
  (skel.material as THREE.LineBasicMaterial).depthTest = false;
  (skel.material as THREE.LineBasicMaterial).transparent = true;
  skel.renderOrder = 10;
  scene.add(skel);
  const bones = skinned[0]?.skeleton.bones ?? [];
  const mixer = new THREE.AnimationMixer(root);
  const clip = gltf.animations.find((c) => c.name === take.clip) ?? gltf.animations[0];
  const action = clip ? mixer.clipAction(clip) : null;
  action?.play();
  cur = { take, root, mixer, action, skinned, skel, bones };
  $("bone").innerHTML = bones.map((b, k) => `<option value="${k}">${b.name.replace(/^mixamorig:?/, "")}</option>`).join("");
  const head = bones.findIndex((b) => /Head$/.test(b.name));
  if (head >= 0) $<HTMLSelectElement>("bone").value = String(head);
  const v = $<HTMLVideoElement>("ref");
  if (take.video) {
    v.src = take.video;
    v.load();
  } else v.removeAttribute("src");
  await loadOverlay(take.overlay);
  applyDisplay();
  status(`${bones.length} bones · ${skinned.reduce((a, m) => a + m.geometry.attributes.position.count, 0).toLocaleString()} vertices`);
};

const applyDisplay = () => {
  if (!cur) return;
  cur.skel.visible = on("skel");
  const heat = on("weights");
  $("boneRow").hidden = !heat;
  for (const m of cur.skinned) {
    if (heat) {
      paintWeights(m, +$<HTMLSelectElement>("bone").value);
      m.material = heatMat;
    } else m.material = on("wire") ? wireMat : m.userData.mat;
  }
  $("ref").style.display = cur.take.video && on("vid") ? "block" : "none";
};

const cold = new THREE.Color(0x1d2a6b);
const hot = new THREE.Color(0xff3b1f);
const mid = new THREE.Color(0xffd24a);
const paintWeights = (mesh: THREE.SkinnedMesh, bone: number) => {
  const g = mesh.geometry;
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const n = si.count;
  let col = g.attributes.color as THREE.BufferAttribute | undefined;
  if (!col || col.itemSize !== 3) {
    col = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    g.setAttribute("color", col);
  }
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === bone) w += sw.getComponent(i, k);
    if (w < 0.5) c.lerpColors(cold, mid, w * 2);
    else c.lerpColors(mid, hot, (w - 0.5) * 2);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
};

// a click on him: the bone that most of the weight there follows
const ray = new THREE.Raycaster();
let down: [number, number] | null = null;
renderer.domElement.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!cur || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects(cur.skinned, false)[0];
  if (!hit?.face) return;
  const g = (hit.object as THREE.Mesh).geometry;
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const acc: Record<number, number> = {};
  for (const vi of [hit.face.a, hit.face.b, hit.face.c]) for (let k = 0; k < 4; k++) acc[si.getComponent(vi, k)] = (acc[si.getComponent(vi, k)] ?? 0) + sw.getComponent(vi, k);
  const best = +Object.entries(acc).sort((a, b) => b[1] - a[1])[0][0];
  $<HTMLSelectElement>("bone").value = String(best);
  $<HTMLInputElement>("weights").checked = true;
  applyDisplay();
  status(`bone: ${cur.bones[best].name.replace(/^mixamorig:?/, "")}`);
});

// ---- controls
const togglePlay = () => {
  playing = !playing;
  $("play").textContent = playing ? "❚❚" : "▶";
  const v = $<HTMLVideoElement>("ref");
  if (v.src) (playing ? v.play() : (v.pause(), Promise.resolve())).catch(() => {});
};
$("play").onclick = togglePlay;
addEventListener("keydown", (e) => {
  if (e.code === "Space" && (e.target as HTMLElement).tagName !== "SELECT") {
    e.preventDefault();
    togglePlay();
  }
});
$<HTMLInputElement>("scrub").oninput = (e) => {
  if (!cur?.action) return;
  if (playing) togglePlay();
  cur.action.time = +(e.target as HTMLInputElement).value * cur.action.getClip().duration;
  cur.mixer.update(0);
};
$<HTMLSelectElement>("take").onchange = (e) => select(+(e.target as HTMLSelectElement).value);
for (const id of ["skel", "wire", "weights", "bone", "vid", "ovl"]) $(id).onchange = applyDisplay;
const status = (s: string) => ($("status").textContent = s);

// ---- every frame
const hipsAt = new THREE.Vector3();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  const speed = +$<HTMLSelectElement>("speed").value;
  if (cur?.action) {
    if (playing) cur.mixer.update(dt * speed);
    const dur = cur.action.getClip().duration;
    const t = cur.action.time % dur;
    $<HTMLInputElement>("scrub").value = String(t / dur);
    $("time").textContent = `${t.toFixed(1)} s`;
    updateOverlay(t);
    const v = $<HTMLVideoElement>("ref");
    if (cur.take.video && v.readyState >= 2) {
      v.playbackRate = speed;
      const vt = t + (cur.take.videoOffset ?? 0);
      if (Math.abs(v.currentTime - vt) > 0.08) v.currentTime = vt;
      if (playing && v.paused) v.play().catch(() => {});
      if (!playing && !v.paused) v.pause();
    }
  }
  if (cur && on("follow")) {
    const hips = cur.bones.find((b) => /Hips$/.test(b.name));
    if (hips) {
      hips.getWorldPosition(hipsAt);
      const d = new THREE.Vector3(hipsAt.x - controls.target.x, 0, hipsAt.z - controls.target.z).multiplyScalar(0.08);
      controls.target.add(d);
      camera.position.add(d);
      if (overlay) overlay.group.position.set(controls.target.x + OVERLAY_OFFSET, 0, controls.target.z);
    }
  }
  controls.update();
  renderer.render(scene, camera);
});

(async () => {
  takes = await (await fetch("rig/manifest.json")).json();
  $("take").innerHTML = takes.map((t, i) => `<option value="${i}">${t.title.replace(/^★\s*/, "")}</option>`).join("");
  const want = new URLSearchParams(location.search).get("take");
  await select(Math.max(0, takes.findIndex((t) => t.id === want)));
})();
