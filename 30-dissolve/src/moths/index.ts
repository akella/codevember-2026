// Dissolve: moths. A woman walks through the dark, and she is moths: pale ones at rest, wings folded, lying over one
// another like shingles, a few layers deep, and nothing under them. She passes a bare lamp, and it takes hold of a
// thread of her: moths leave from between her shoulders and go to it one after another, a strand that is drawn out
// longer and thicker as she walks on. Then all of her goes at once, a ball of moths where she was, and the ball goes
// to the lamp as a comet and packs itself round the glass until the light only leaks between wings, and fails. In
// the dark the same is played the other way: the ball leaves the dead lamp, hangs where she will be, closes on her,
// and the last of the thread comes in as she walks on to the next lamp.
//
// Nothing is simulated or remembered. A moth has two times of its own (when it leaves her, when it is on her again)
// and a turn (which of the thread it is, or how late in the swarm); where it is follows from the time alone: its
// place on her skin at that moment of her walk, its place on the thread or in the ball, its place on the lamp, and
// a share of each. So it loops exactly. (While she is no one she does not walk: the lamps stand nearer than a round
// of her strides.)
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import * as TSL from "three/tsl";
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  AnimationMixer,
  Bone,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Fog,
  Group,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RenderPipeline,
  RepeatWrapping,
  Scene,
  SkinnedMesh,
  Sphere,
  SphereGeometry,
  SpotLight,
  Sprite,
  SpriteNodeMaterial,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { Soup } from "../threads/soup.ts";
import { createDeep } from "./deep.ts";

const T: any = TSL;
const {
  Fn,
  float,
  int,
  vec2,
  vec3,
  vec4,
  mat4,
  instancedArray,
  instanceIndex,
  uniform,
  attribute,
  positionGeometry,
  normalGeometry,
  positionWorld,
  cameraPosition,
  varying,
  mix,
  smoothstep,
  normalize,
  cross,
  dot,
  max,
  abs,
  sign,
  select,
  floor,
  fract,
  sin,
  cos,
  pow,
  length,
  hash,
  uv,
  texture,
  mx_noise_float,
} = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? +query.get(k)! : d);

const moths = {
  gap: num("gap", 0.031), // from a moth to the next in its layer, m
  layers: num("layers", 8), // how many deep she is
  deep: num("deep", 0.005), // a layer lies this far under the one over it, m
  size: num("size", 0.03), // a moth's body, m
  frames: num("frames", 96), // moments of a stride kept
  strides: num("strides", 16), // from one lamp to the next
  lampAt: num("lampAt", 4), // she is beside the lamp this many strides in, and it takes hold of a thread of her
  rope: num("rope", 2), // strides the thread is drawn out of her before all of her goes at once
  ropers: num("ropers", 0.24), // the share of her that goes by the thread
  dies: num("dies", 9.8), // the lamp, covered, fails
  back: num("back", 12.4), // they close on her place again
  reel: num("reel", 1.8), // strides the last thread takes to come in
  skip: num("skip", 7), // strides of her way she does not walk while she is no one (the lamps stand that much nearer)
  slow: 0.05, // the walk, against its own speed (0.6 is a film of it; the user likes it this slow)
  follow: 1, // the eye: 0 keeps to her place; 1 goes where the moths go
  lampY: 1.95,
  lampZ: -0.75,
};

const mulberry32 = (a: number) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const clean = (n: string) =>
  n
    .toLowerCase()
    .replace(/^mixamorig\d*[:_]?/, "")
    .replace(/_\d+$/, "")
    .replace(/[^a-z0-9]/g, "");

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  if (!navigator.gpu) {
    if (note) note.textContent = "this needs WebGPU: Chrome, Edge or Safari 26";
    return;
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();

  const scene = new Scene();
  scene.background = new Color(0, 0, 0);
  const camera = new PerspectiveCamera(30, width / height, 0.1, 80);
  camera.position.set(-3.7, 1.3, 5.5);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.95, 0);
  controls.enableDamping = true;
  controls.update();

  // ---- the figure and her walk
  const base = import.meta.env.BASE_URL + "threads/";
  const [gltf, fbx] = await Promise.all([new GLTFLoader().loadAsync(base + "figure.glb"), new FBXLoader().loadAsync(base + "walk.fbx")]);
  const model = gltf.scene;
  const holder = new Group(); // which way she faces
  const fit = new Group(); // her size, her feet on the floor
  fit.add(model);
  holder.add(fit);
  scene.add(holder);
  const skins: SkinnedMesh[] = [];
  model.traverse((o: Object3D) => {
    const m = o as SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    m.frustumCulled = false;
    m.visible = false;
    const mat: any = Array.isArray(m.material) ? m.material[0] : m.material;
    // (eyeballs and lashes are inside the head)
    if (!/eye|lash/i.test(mat.name + m.name)) skins.push(m);
  });
  // every bone once, whichever skeleton names it
  const bones: Bone[] = [];
  const inverse: Matrix4[] = [];
  const boneOf = skins.map((m) =>
    m.skeleton.bones.map((b, j) => {
      let g = bones.indexOf(b);
      if (g < 0) {
        g = bones.length;
        bones.push(b);
        inverse.push(m.skeleton.boneInverses[j]);
      }
      return g;
    }),
  );
  const NB = bones.length;
  const boneM = new Float32Array(NB * 16);
  const _m = new Matrix4();
  const readBones = () => {
    for (let g = 0; g < NB; g++) _m.multiplyMatrices(bones[g].matrixWorld, inverse[g]).toArray(boneM, g * 16);
  };
  // a vertex as the skeleton has it now (world)
  const _v = new Vector3(),
    _s = new Vector3(),
    _q = new Vector3();
  const skinned = (m: SkinnedMesh, mi: number, i: number, out: Vector3) => {
    const g = m.geometry;
    _q.fromBufferAttribute(g.attributes.position as BufferAttribute, i).applyMatrix4(m.bindMatrix);
    const si = g.attributes.skinIndex,
      sw = g.attributes.skinWeight;
    out.set(0, 0, 0);
    let sum = 0;
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(i, c);
      if (w <= 0) continue;
      _m.fromArray(boneM, boneOf[mi][si.getComponent(i, c)] * 16);
      out.addScaledVector(_s.copy(_q).applyMatrix4(_m), w);
      sum += w;
    }
    return out.multiplyScalar(1 / (sum || 1));
  };
  // her size: stood up at rest, measured, fitted
  holder.updateMatrixWorld(true);
  readBones();
  let lo = 1e9,
    hi = -1e9;
  skins.forEach((m, mi) => {
    for (let i = 0; i < m.geometry.attributes.position.count; i += 3) {
      skinned(m, mi, i, _v);
      lo = Math.min(lo, _v.y);
      hi = Math.max(hi, _v.y);
    }
  });
  const scale = 1.72 / (hi - lo);
  fit.scale.setScalar(scale);
  fit.position.y = -lo * scale;
  holder.updateMatrixWorld(true);

  // the walk: the clip's world turn of every bone from its rest, put on hers (both rest in a T)
  const cBones = new Map<string, Bone>();
  model.traverse((o: Object3D) => (o as Bone).isBone && cBones.set(clean(o.name), o as Bone));
  const fBones = new Map<string, Bone>();
  fbx.traverse((o: Object3D) => (o as Bone).isBone && fBones.set(clean(o.name), o as Bone));
  const names = [...cBones.keys()].filter((k) => fBones.has(k));
  fbx.updateMatrixWorld(true);
  const restC = new Map(names.map((k) => [k, cBones.get(k)!.getWorldQuaternion(new Quaternion())]));
  const restF = new Map(names.map((k) => [k, fBones.get(k)!.getWorldQuaternion(new Quaternion())]));
  const fHips = fBones.get("hips")!,
    cHips = cBones.get("hips")!;
  const fHip0 = fHips.getWorldPosition(new Vector3());
  const cHip0 = cHips.getWorldPosition(new Vector3()); // (the holder is where it started: this is in her own frame)
  const unitF = cHip0.y / fHip0.y;
  const clip = fbx.animations[0];
  const mixer = new AnimationMixer(fbx);
  mixer.clipAction(clip).play();
  mixer.setTime(0);
  fbx.updateMatrixWorld(true);
  const fz0 = fHips.getWorldPosition(new Vector3()).z;
  mixer.setTime(clip.duration - 1e-3);
  fbx.updateMatrixWorld(true);
  const fz1 = fHips.getWorldPosition(new Vector3()).z;
  const travels = Math.abs(fz1 - fz0) * unitF > 0.5;
  const cycle = travels ? Math.abs(fz1 - fz0) * unitF : 1.4 * (1.72 / 1.78);
  const ordered: Bone[] = [];
  model.traverse((o: Object3D) => (o as Bone).isBone && ordered.push(o as Bone));
  const wq = new Map<Object3D, Quaternion>(ordered.map((b) => [b, new Quaternion()]));
  const _hq = new Quaternion(),
    _pq = new Quaternion(),
    _d = new Quaternion(),
    _w = new Quaternion();
  const pose = (phase: number) => {
    const f = ((phase % 1) + 1) % 1;
    mixer.setTime(f * clip.duration);
    fbx.updateMatrixWorld(true);
    holder.updateMatrixWorld(true);
    // her hips: the clip's, less its way forward (she walks on the spot)
    fHips.getWorldPosition(_v);
    _v.z -= travels ? fz0 + (fz1 - fz0) * f : fz0;
    _v.x -= fHip0.x;
    _v.y -= fHip0.y;
    _v.multiplyScalar(unitF).add(cHip0).applyMatrix4(holder.matrixWorld);
    cHips.parent!.worldToLocal(_v);
    cHips.position.copy(_v);
    holder.getWorldQuaternion(_hq);
    for (const b of ordered) {
      const k = clean(b.name);
      const parent = b.parent!;
      const parentQ = (parent as Bone).isBone ? wq.get(parent)! : parent.getWorldQuaternion(_pq);
      const w = wq.get(b)!;
      if (restC.has(k)) {
        _d.copy(fBones.get(k)!.getWorldQuaternion(_w)).multiply(_w.copy(restF.get(k)!).invert());
        w.copy(_hq).multiply(_d).multiply(restC.get(k)!);
        b.quaternion.copy(_w.copy(parentQ).invert()).multiply(w);
      } else w.copy(parentQ).multiply(b.quaternion);
    }
    holder.updateMatrixWorld(true);
    readBones();
  };

  // ---- her way: straight on, toward -x (the left of the picture), a lamp every U strides
  const U = Math.max(10, Math.round(moths.strides));
  const HEADING = -Math.PI / 2;
  const stand = (u: number) => {
    holder.rotation.y = HEADING;
    pose(u);
  };

  // ---- her skin as she is at the start of a round, as triangles, with what each vertex hangs on
  stand(0);
  let NV = 0,
    NT = 0;
  for (const m of skins) {
    NV += m.geometry.attributes.position.count;
    NT += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count;
  }
  const sp = new Float32Array(NV * 3),
    si = new Uint32Array(NT),
    vj = new Uint16Array(NV * 4),
    vw = new Float32Array(NV * 4);
  {
    let v0 = 0,
      t0 = 0;
    skins.forEach((m, mi) => {
      const g = m.geometry,
        n = g.attributes.position.count;
      for (let i = 0; i < n; i++) {
        skinned(m, mi, i, _v).toArray(sp, (v0 + i) * 3);
        let sum = 0;
        for (let c = 0; c < 4; c++) sum += Math.max(0, g.attributes.skinWeight.getComponent(i, c));
        for (let c = 0; c < 4; c++) {
          vj[(v0 + i) * 4 + c] = boneOf[mi][g.attributes.skinIndex.getComponent(i, c)];
          vw[(v0 + i) * 4 + c] = Math.max(0, g.attributes.skinWeight.getComponent(i, c)) / (sum || 1);
        }
      }
      const cnt = g.index ? g.index.count : n;
      for (let i = 0; i < cnt; i++) si[t0 + i] = v0 + (g.index ? g.index.getX(i) : i);
      v0 += n;
      t0 += cnt;
    });
  }
  const soup = new Soup(sp, si, 0.03);
  const bind0 = boneM.slice();
  renderer.toneMapping = ACESFilmicToneMapping;
  camera.position.set(-2.39, 1.23, 6.49);
  controls.target.set(-0.5, 1.02, 0);
  controls.update();

  // ---- where the moths sit: places on her skin no nearer one another than `gap`, layer under layer
  const LAY = Math.max(1, Math.min(10, moths.layers | 0));
  const mp: number[] = [], // a place, as she stands at the start
    mn: number[] = [], // the skin's normal there
    mt: number[] = [], // which way the moth's head points, along the skin
    mlay: number[] = [],
    mtri: number[] = [], // the triangle it is on, and where in it
    mbw: number[] = [];
  {
    const r = mulberry32(4242);
    const p = [0, 0, 0],
      n = [0, 0, 0];
    const area = soup.area[soup.area.length - 1];
    const G = moths.gap;
    const key = (x: number, y: number, z: number) => (x + 512) | ((y + 512) << 10) | ((z + 512) << 20);
    for (let l = 0; l < LAY; l++) {
      const grid = new Map<number, number[]>();
      const tries = Math.ceil((area / (G * G)) * 14);
      for (let k = 0; k < tries; k++) {
        soup.sample(r(), r(), r(), p, n);
        const x = p[0] - n[0] * moths.deep * l,
          y = p[1] - n[1] * moths.deep * l,
          z = p[2] - n[2] * moths.deep * l;
        const ix = Math.floor(x / G),
          iy = Math.floor(y / G),
          iz = Math.floor(z / G);
        let free = true;
        for (let c = -1; c <= 1 && free; c++)
          for (let b = -1; b <= 1 && free; b++)
            for (let a = -1; a <= 1 && free; a++) {
              const list = grid.get(key(ix + a, iy + b, iz + c));
              if (list) for (const j of list) if ((mp[j * 3] - x) ** 2 + (mp[j * 3 + 1] - y) ** 2 + (mp[j * 3 + 2] - z) ** 2 < G * G) free = false;
            }
        if (!free) continue;
        const j = mlay.length;
        const k0 = key(ix, iy, iz);
        let list = grid.get(k0);
        if (!list) grid.set(k0, (list = []));
        list.push(j);
        mp.push(x, y, z);
        mn.push(n[0], n[1], n[2]);
        // head up (on top of her, head the way she goes), turned a little either way
        let ux = 0,
          uy = 1;
        if (Math.abs(n[1]) > 0.85) ((ux = -1), (uy = 0));
        const d = n[0] * ux + n[1] * uy;
        let tx = ux - n[0] * d,
          ty = uy - n[1] * d,
          tz = -n[2] * d;
        const tl = Math.hypot(tx, ty, tz) || 1;
        ((tx /= tl), (ty /= tl), (tz /= tl));
        const ang = (r() - 0.5) * 0.6,
          ca = Math.cos(ang),
          sa = Math.sin(ang);
        const cx = n[1] * tz - n[2] * ty,
          cy = n[2] * tx - n[0] * tz,
          cz = n[0] * ty - n[1] * tx;
        mt.push(tx * ca + cx * sa, ty * ca + cy * sa, tz * ca + cz * sa);
        mlay.push(l);
        mtri.push(soup.tri);
        mbw.push(soup.u, soup.v, soup.w);
      }
    }
  }
  const N = mlay.length;

  // ---- each bound to the bones its place hangs on (the place, its normal and the head's way, in the frame those
  // bones share as she stood), and given its times
  const SL = moths.lampAt, // strides in: she is beside the lamp, and the thread starts
    E = SL + Math.max(0.8, moths.rope), // all of her goes
    OFF = Math.max(E + 3, moths.dies), // the lamp fails
    REEL = Math.max(0.5, moths.reel),
    E2 = Math.min(U - 0.9 - REEL, Math.max(OFF + 2.6, moths.back)), // they close on her again
    J = Math.max(0, Math.min(Math.round(moths.skip), Math.floor(E2 - SL - 0.5))), // strides she does not walk, unseen
    SPAN = 0.28, // strides the burst takes, and the closing
    A0 = SL - 0.1, // the thread's first moth goes
    A1 = E - 0.25, // and its last
    SHARE = Math.min(0.6, Math.max(0, moths.ropers));
  // those that go by the thread: the ones nearest where it leaves her, between her shoulders, the outer before the
  // inner; and in what order (0 first)
  const rank = new Float32Array(N).fill(-1);
  {
    const r = mulberry32(31);
    const score = new Float32Array(N);
    for (let i = 0; i < N; i++) score[i] = Math.hypot(mp[i * 3] - 0.1, mp[i * 3 + 1] - 1.38, mp[i * 3 + 2]) + 0.09 * mlay[i] + 0.1 * r();
    const order = Array.from({ length: N }, (_, i) => i).sort((x, y) => score[x] - score[y]);
    const n = Math.round(N * SHARE);
    for (let k = 0; k < n; k++) rank[order[k]] = k / n;
  }
  const rest = new Float32Array(N * 4), // the place; when it leaves her
    restN = new Float32Array(N * 4), // the normal; how it goes (see kv)
    restT = new Float32Array(N * 4), // the head's way; when it is on her again
    skinW = new Float32Array(N * 4), // its four bones, each with its weight in the fraction
    kind = new Float32Array(N * 4); // its size, a number of its own, its layer, another number
  {
    const r = mulberry32(99);
    const wj = new Map<number, number>();
    const top: [number, number][] = [];
    const M = new Matrix4(),
      B = new Matrix4();
    const e = M.elements;
    for (let i = 0; i < N; i++) {
      wj.clear();
      for (let q = 0; q < 3; q++) {
        const v = soup.I[mtri[i] + q];
        for (let k = 0; k < 4; k++) if (vw[v * 4 + k] > 0) wj.set(vj[v * 4 + k], (wj.get(vj[v * 4 + k]) ?? 0) + vw[v * 4 + k] * mbw[i * 3 + q]);
      }
      top.length = 0;
      for (const kv of wj) top.push(kv);
      top.sort((a, b) => b[1] - a[1]);
      top.length = Math.min(4, top.length);
      const sum = top.reduce((a, b) => a + b[1], 0) || 1;
      for (const t of top) t[1] /= sum;
      for (let q = 0; q < 16; q++) e[q] = 0;
      for (const [g, w] of top) {
        B.fromArray(bind0, g * 16);
        for (let q = 0; q < 16; q++) e[q] += B.elements[q] * w;
      }
      M.invert();
      for (let k = 0; k < 4; k++) skinW[i * 4 + k] = k < top.length ? top[k][0] + top[k][1] * 0.999 : 0;
      const px = mp[i * 3],
        py = mp[i * 3 + 1],
        pz = mp[i * 3 + 2];
      const nx = mn[i * 3],
        ny = mn[i * 3 + 1],
        nz = mn[i * 3 + 2];
      const l = mlay[i];
      // when it leaves her and when it is on her again. By the thread: a few at first, then more, and back the other
      // way round, the first to go the last to come. The rest all at once, the outer layer a moment before the
      // inner, and back the inner first. (kv: under 1 its turn on the thread; over 1, how late in the swarm it flies)
      const q = rank[i];
      let a: number, c: number, kv: number;
      if (q >= 0) {
        const k = q ** 0.6;
        a = A0 + (A1 - A0) * k;
        c = E2 + SPAN + 0.02 + REEL * (1 - k);
        kv = Math.min(q, 0.9999);
      } else {
        a = E + SPAN * ((0.6 * l) / LAY + 0.4 * r());
        c = E2 + SPAN * ((0.6 * (LAY - 1 - l)) / LAY + 0.4 * r());
        kv = 1 + Math.min(r(), 0.9999);
      }
      _v.set(px, py, pz).applyMatrix4(M);
      rest.set([_v.x, _v.y, _v.z, a], i * 4);
      _s.set(nx, ny, nz).transformDirection(M);
      restN.set([_s.x, _s.y, _s.z, kv], i * 4);
      _s.set(mt[i * 3], mt[i * 3 + 1], mt[i * 3 + 2]).transformDirection(M);
      restT.set([_s.x, _s.y, _s.z, c], i * 4);
      const big = r() < 0.07 ? 1.3 + 0.4 * r() : 0.8 + 0.4 * r();
      kind.set([moths.size * big * (1 - 0.1 * l), r(), l, r()], i * 4);
    }
  }

  // ---- a stride of her walk, kept: every bone at F moments of it
  const F = moths.frames;
  const bake = new Float32Array(F * NB * 16);
  for (let f = 0; f < F; f++) {
    stand(f / F);
    bake.set(boneM, f * NB * 16);
  }
  stand(0);
  console.log(`dissolve moths: ${N} moths in ${LAY} layers, ${NB} bones at ${F} moments, a stride of ${cycle.toFixed(2)} m, a round of ${U} strides, a lamp every ${U - J} (${((U - J) * cycle).toFixed(1)} m)`);

  // ---- the moths on the GPU. s: strides since the last lamp was left behind. Everything is in the eye's frame, which
  // has gone `uShift` metres her way
  const restBuf = instancedArray(rest, "vec4"),
    restNBuf = instancedArray(restN, "vec4"),
    restTBuf = instancedArray(restT, "vec4"),
    skinBuf = instancedArray(skinW, "vec4"),
    bakeBuf = instancedArray(bake, "vec4"),
    kindBuf = instancedArray(kind, "vec4"),
    posBuf = instancedArray(N, "vec4"), // where it is; how settled on the lamp
    fwdBuf = instancedArray(N, "vec4"), // its head's way; how far it is in flight, 0 at rest
    upBuf = instancedArray(N, "vec4"); // its back's way
  const RB = Math.cbrt((3 * N * moths.gap ** 2 * 0.012) / (4 * Math.PI)); // the ball they make of the lamp, m
  const uS = uniform(0),
    uShift = uniform(0),
    uCycle = uniform(cycle),
    uLamp = uniform(new Vector3()), // the lamp, in the eye's frame
    uSL = uniform(SL),
    uMid = uniform(OFF), // by now all are on the lamp: what follows is the way out played back
    uJ = uniform(J),
    uE = uniform(E + SPAN / 2), // strides she has walked where she bursts
    uE2 = uniform(E2 - J + SPAN / 2), // and where they close on her
    uRopers = uniform(SHARE),
    uRopeT = uniform(0.6), // strides along the thread while it is short
    uRopeR = uniform(0.085), // how thick the thread is, m
    uTwist = uniform(9), // how it is twisted, radians along it
    uSag = uniform(0.2), // how it hangs, of its length
    uBall = uniform(1.15), // how far they burst, m
    uPop = uniform(8), // how suddenly
    uHang = uniform(0.4), // strides the burst hangs before it goes
    uTail = uniform(0.7), // strides from the first of it to go to the last
    uFlyT = uniform(1.1), // strides from there to the lamp
    uSwirl = uniform(1.2), // how the burst turns, radians a stride
    uDrain = uniform(4.5), // and how it winds into the lamp
    uWander = uniform(0.1), // how the swarm strays together, m
    uRin = uniform(0.05), // the ball on the lamp: from the glass
    uRb = uniform(RB), // out to here
    uCrawl = uniform(0.35), // how it turns, radians a stride
    uCoil = uniform(1.0), // how far up the flex some climb, m
    uFlutter = uniform(0.02), // how far a moth strays of its own, m
    uTilt = uniform(0.3), // how a resting moth's tail stands off her
    uLift = uniform(moths.size * 0.24);
  const boneAt = (f: any, x: any) => {
    const j = f
      .mul(NB)
      .add(int(floor(x)))
      .mul(4);
    return mat4(bakeBuf.element(j), bakeBuf.element(j.add(1)), bakeBuf.element(j.add(2)), bakeBuf.element(j.add(3)));
  };
  // a place on her as the skeleton had it at moment f (w 1), or a direction (w 0)
  const skinAt = (idx: any, q: any, f: any) => {
    const s = skinBuf.element(idx);
    const one = (x: any) => boneAt(f, x).mul(q).xyz.mul(fract(x));
    return one(s.x).add(one(s.y)).add(one(s.z)).add(one(s.w));
  };
  const moment = (s: any) => {
    const x = fract(s).mul(F);
    const f0 = int(floor(x)).toVar();
    const f1 = select(f0.add(1).greaterThanEqual(F), int(0), f0.add(1));
    return [f0, f1, fract(x)];
  };
  const rotY = (v: any, a: any) => vec3(v.x.mul(cos(a)).add(v.z.mul(sin(a))), v.y, v.z.mul(cos(a)).sub(v.x.mul(sin(a))));
  // strides she has walked by s (while she is no one she misses some)
  const walked = (s: any) => s.sub(uJ.mul(T.step(uMid, s)));
  // where a moth is at s. Before the lamp fails: time since it left her; after: time until it is on her again, and
  // the same way flown the other way round
  const whereAt = (idx: any, s: any, h: any[]) => {
    const a = restBuf.element(idx).w,
      c = restTBuf.element(idx).w,
      kv = restNBuf.element(idx).w;
    const byThread = kv.lessThan(1);
    const turn = fract(kv);
    const out = s.lessThan(uMid);
    const g = walked(s);
    const herX = uShift.sub(uCycle.mul(g));
    const w = skinBuf.element(idx);
    const weight = max(fract(w.x).add(fract(w.y)).add(fract(w.z)).add(fract(w.w)), 1e-4);
    const q = vec4(restBuf.element(idx).xyz, 1);
    const [f0, f1, k] = moment(g);
    const on = mix(skinAt(idx, q, f0), skinAt(idx, q, f1), k)
      .div(weight)
      .add(vec3(herX, 0, 0))
      .toVar();
    const tau = max(select(out, s.sub(a), c.sub(s)), 0).toVar();

    // its place on the lamp: a ball packed from the glass outward, those that come first inmost; some up the flex
    const qb = select(byThread, turn.mul(uRopers), turn.mul(uRopers.oneMinus()).add(uRopers));
    const rr = pow(mix(pow(uRin, 3), pow(uRb, 3), qb), 1 / 3);
    const cz = h[1].mul(2).sub(1);
    const sz = T.sqrt(max(cz.mul(cz).oneMinus(), 0));
    const ph = h[2].mul(2 * Math.PI).add(s.mul(uCrawl).mul(mix(0.4, 1.6, h[5])));
    const ballOff = vec3(sz.mul(cos(ph)), cz, sz.mul(sin(ph))).mul(rr);
    const climb = pow(h[4], 1.5).mul(uCoil).add(0.16);
    const cph = climb.mul(15).add(h[2].mul(1.2)).add(s.mul(0.3));
    const crad = h[5].mul(0.02).add(0.016);
    const coilOff = vec3(cos(cph).mul(crad), climb, sin(cph).mul(crad));
    const onFlex = h[3].lessThan(0.08);
    const slotOff = select(onFlex, coilOff, ballOff).toVar();
    const slot = uLamp.add(slotOff);
    const nb = normalize(select(onFlex, vec3(coilOff.x, 0, coilOff.z), ballOff));

    // by the thread: from between her shoulders to the lamp, hanging, swinging, twisted
    const A = vec3(herX.add(0.12), 1.36, 0);
    const AL = uLamp.sub(A);
    const len = length(AL);
    const Tn = AL.div(len);
    const Tr = max(select(out, a, c.sub(uJ)).sub(uSL), 0)
      .mul(0.22)
      .add(uRopeT);
    const t = T.saturate(tau.div(Tr));
    const hump = t.mul(t.oneMinus()).mul(4);
    const e1 = normalize(cross(Tn, vec3(0, 0.8, 0.6)));
    const e2 = cross(Tn, e1);
    const phi = h[1]
      .mul(2 * Math.PI)
      .add(t.mul(uTwist))
      .add(s.mul(1.3));
    // (most in the strand, a few loose about it)
    const loose = max(h[4].sub(0.85), 0).div(0.15);
    const rad = uRopeR.mul(hump.mul(0.35).add(0.75)).mul(T.sqrt(T.min(h[4].div(0.85), 1)).add(loose.mul(loose).mul(3.5)));
    const sway = sin(s.mul(2.3))
      .mul(0.05)
      .add(sin(t.mul(7).sub(s.mul(5))).mul(0.03))
      .mul(len)
      .mul(hump);
    const step2 = sin(t.mul(6).sub(s.mul(4 * Math.PI)))
      .mul(0.02)
      .mul(len)
      .mul(hump)
      .mul(t.oneMinus());
    const strand = A.add(AL.mul(t))
      .add(vec3(0, step2.sub(hump.mul(T.min(len.mul(uSag), 0.75))), sway))
      .add(
        e1
          .mul(cos(phi))
          .add(e2.mul(sin(phi)))
          .mul(rad),
      );
    const liftR = smoothstep(0, 0.2, t);
    const aside = normalize(vec3(on.x.sub(herX), 0, on.z).add(vec3(1e-4, 0, 0))).mul(sin(liftR.mul(Math.PI)).mul(0.1));
    const settleR = smoothstep(0.84, 1, t);
    const pThread = mix(mix(on.add(aside), strand, liftR), slot, settleR);

    // all at once: out from where she was into a ball, which hangs, turns, and goes to the lamp as a comet, the
    // first of it there while the last has not left
    const gE = select(out, uE, uE2);
    const H0 = vec3(uShift.sub(uCycle.mul(gE)), 1.0, 0);
    const [g0, g1, gk] = moment(gE);
    const d0 = mix(skinAt(idx, q, g0), skinAt(idx, q, g1), gk)
      .div(weight)
      .sub(vec3(0, 1.0, 0))
      .toVar();
    const dir = normalize(d0.add(vec3(h[1], h[2], h[3]).sub(0.5).mul(0.45)));
    const grow = T.exp(tau.mul(uPop).negate()).oneMinus();
    const R = mix(length(d0), uBall.mul(pow(h[4], 0.4)), grow);
    const e = smoothstep(0, 1, tau.sub(uHang).sub(turn.mul(uTail)).div(uFlyT)).toVar();
    const ang = tau
      .mul(uSwirl)
      .mul(mix(0.5, 1.5, h[5]))
      .add(e.mul(e).mul(uDrain));
    const ballP = H0.add(rotY(dir.mul(R).mul(vec3(1, 0.9, 1)), ang));
    const wob = vec3(sin(ballP.y.mul(2.3).add(s.mul(3.1))), sin(ballP.z.mul(2.7).add(s.mul(2.6)).add(1)), sin(ballP.x.sub(uShift).mul(2.1).add(s.mul(3.7)).add(2)))
      .mul(uWander)
      .mul(grow);
    const pSwarm = mix(ballP.add(wob), slot, e).add(vec3(0, sin(e.mul(Math.PI)).mul(0.3), 0));
    const liftE = smoothstep(0, 0.12, tau);
    const settleE = smoothstep(0.9, 1, e);
    const pBurst = mix(on, pSwarm, liftE);

    const lift = select(byThread, liftR, liftE);
    const settle = select(byThread, settleR, settleE);
    const flit = vec3(sin(s.mul(h[3].mul(9).add(17)).add(h[4].mul(50))), sin(s.mul(h[4].mul(9).add(21)).add(h[5].mul(50))), sin(s.mul(h[5].mul(9).add(19)).add(h[1].mul(50))));
    const p = select(byThread, pThread, pBurst).add(flit.mul(uFlutter).mul(lift).mul(settle.oneMinus()));
    return { p: vec3(p.x, max(p.y, 0.012), p.z), lift, settle, nb };
  };
  const sim = Fn(() => {
    const i = int(instanceIndex);
    const u = float(instanceIndex);
    const h = [hash(u), hash(u.add(0.5 * N + 7)), hash(u.mul(3).add(11)), hash(u.mul(5).add(13)), hash(u.mul(7).add(17)), hash(u.mul(11).add(19))].map((x: any) => x.toVar());
    const W = whereAt(i, uS, h);
    const p = W.p.toVar();
    const lift = W.lift.toVar(),
      settle = W.settle.toVar(),
      nb = W.nb.toVar();
    const going = whereAt(i, uS.add(0.03), h).p.sub(p);
    const fly = lift.mul(settle.oneMinus()).toVar();
    const [f0] = moment(walked(uS));
    const nrm = normalize(skinAt(i, vec4(restNBuf.element(i).xyz, 0), f0)).toVar();
    const head = normalize(skinAt(i, vec4(restTBuf.element(i).xyz, 0), f0)).toVar();
    // at rest: head down on her, tail off her, like a shingle; in flight: head the way it goes, back to the sky; on
    // the lamp: back to the dark, head up or nearly
    const way = normalize(going.add(vec3(1e-6, 0, 0)));
    const lampHead = normalize(
      vec3(0, 1, 0)
        .sub(nb.mul(nb.y))
        .add(cross(nb, vec3(0, 1, 0)).mul(h[0].sub(0.5).mul(1.6)))
        .add(vec3(1e-4, 0, 0)),
    );
    const here = lift.oneMinus();
    const fwd = normalize(
      normalize(head.sub(nrm.mul(uTilt)))
        .mul(here)
        .add(way.mul(fly))
        .add(normalize(lampHead.sub(nb.mul(uTilt))).mul(settle)),
    );
    const up = normalize(
      normalize(nrm.add(head.mul(uTilt)))
        .mul(here)
        .add(normalize(vec3(0, 1, 0).add(way.mul(0.35))).mul(fly))
        .add(normalize(nb.add(lampHead.mul(uTilt))).mul(settle)),
    );
    posBuf.element(i).assign(vec4(p.add(nrm.mul(uLift).mul(here)).add(nb.mul(uLift).mul(settle)), settle));
    fwdBuf.element(i).assign(vec4(fwd, fly));
    upBuf.element(i).assign(vec4(up, 0));
  })().compute(N);

  // ---- a moth: a body and four wings, all flat fans from the wing's root. The wings are folded and beaten where
  // they are drawn: swept back about the root, then raised about the body
  const geo = new BufferGeometry();
  {
    const P: number[] = [],
      Nn: number[] = [],
      W: number[] = [], // which part (0 body, 1 forewing, 2 hindwing), which side, whether on the wing's edge
      I: number[] = [];
    const fore = [0, 0.1, 0.42, 0.32, 0.86, 0.38, 1.14, 0.28, 1.08, -0.06, 0.8, -0.4, 0.3, -0.36, 0, -0.24];
    const hind = [0, 0.02, 0.38, 0.04, 0.7, -0.16, 0.74, -0.5, 0.48, -0.76, 0.16, -0.7, 0, -0.42];
    for (const side of [1, -1])
      [fore, hind].forEach((line, w) => {
        const v0 = P.length / 3;
        for (let k = 0; k < line.length; k += 2) {
          P.push(line[k], 0, line[k + 1]);
          Nn.push(0, 1, 0);
          W.push(w + 1, side, k ? 1 : 0);
        }
        for (let k = 1; k + 1 < line.length / 2; k++) I.push(v0, v0 + k, v0 + k + 1);
      });
    const SEG = 6,
      RING = 5;
    const v0 = P.length / 3;
    for (let j = 0; j <= RING; j++)
      for (let k = 0; k < SEG; k++) {
        const lat = (j / RING) * Math.PI,
          lon = (k / SEG) * 2 * Math.PI;
        const x = Math.sin(lat) * Math.cos(lon),
          y = Math.sin(lat) * Math.sin(lon),
          z = Math.cos(lat);
        // (thicker toward the head)
        const fat = 0.075 + 0.035 * Math.max(0, z);
        P.push(x * fat, 0.03 + y * fat, -0.06 + z * 0.5);
        const nl = Math.hypot(x / fat, y / fat, z / 0.5);
        Nn.push(x / fat / nl, y / fat / nl, z / 0.5 / nl);
        W.push(0, 0, 0);
      }
    for (let j = 0; j < RING; j++)
      for (let k = 0; k < SEG; k++) {
        const a = v0 + j * SEG + k,
          b = v0 + j * SEG + ((k + 1) % SEG),
          c = a + SEG,
          d = b + SEG;
        I.push(a, c, b, b, c, d);
      }
    geo.setAttribute("position", new BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute("normal", new BufferAttribute(new Float32Array(Nn), 3));
    geo.setAttribute("wing", new BufferAttribute(new Float32Array(W), 3));
    geo.setIndex(I);
    geo.boundingSphere = new Sphere(new Vector3(), 200);
  }

  const look = {
    cream: new Color(0.9, 0.84, 0.7),
    tawny: new Color(0.5, 0.33, 0.18),
    dusk: new Color(0.36, 0.35, 0.4),
    lamp: new Color(1, 0.62, 0.3),
    bright: 16, // the lamp, candela
    moon: new Color(0.45, 0.62, 1),
    night: 1.7, // the moon
    through: 0.85, // light through a wing
    fill: 0.55, // light from everywhere
    wing: 0.55, // how much of the light a wing keeps
    body: 3, // and a body
    stir: 5, // times in a round a resting moth opens its wings
    flick: 0.6, // how far, radians
    shiver: 0.22, // how hard it shivers before it goes, radians
    tremble: 0.3, // and on the lit lamp
    smother: 10, // wings between the glass and the outside of the ball they make of it
    beats: 9, // wing beats a second, of her own time
    swing: 1.05, // how far a wing beats, radians
    spread: 1.5, // a moth in flight, against one at rest
    floor: 0.11,
    wet: 0.42,
    halo: 0.22,
    bloom: 0.25,
    bloomR: 0.55,
    bloomThr: 1.3,
    fog: 46,
    expose: 1,
  };
  const uCream = uniform(look.cream),
    uTawny = uniform(look.tawny),
    uDusk = uniform(look.dusk),
    uLampCol = uniform(look.lamp),
    uLampI = uniform(0), // this lamp now
    uLampNext = uniform(0), // the next, ahead
    uAhead = uniform(new Vector3()), // where the next is
    uTowards = uniform(0), // which of the two she is walking to (0 this, 1 the next): the one whose light through her is kept
    uMoonCol = uniform(look.moon),
    uMoonI = uniform(look.night),
    uMoonDir = uniform(new Vector3(-0.7, 0.6, 0.2).normalize()),
    uFill = uniform(look.fill),
    uThrough = uniform(look.through),
    uWingKeeps = uniform(look.wing),
    uBodyKeeps = uniform(look.body),
    uBeats = uniform(1), // whole wing beats in a round
    uSwing = uniform(look.swing),
    uStir = uniform(look.stir), // times in a round a resting moth opens its wings
    uFlick = uniform(look.flick), // how far
    uSpread = uniform(look.spread),
    uShiver = uniform(look.shiver), // how hard it shivers before it goes
    uTremble = uniform(look.tremble), // and on the lit lamp
    uLit = uniform(1), // how lit the lamp is, of its whole
    uSmother = uniform(look.smother), // wings between the glass and the outside of the ball
    uRcur = uniform(0.05); // how far out the ball has grown
  // a moth's shape, where it is drawn
  const shape = () => {
    const P = posBuf.element(instanceIndex),
      Fw = fwdBuf.element(instanceIndex),
      Up = upBuf.element(instanceIndex),
      Kd = kindBuf.element(instanceIndex);
    const w = attribute("wing", "vec3");
    const part = w.x,
      side = w.y;
    const fly = Fw.w;
    const isHind = part.greaterThan(1.5);
    const gone = restBuf.element(instanceIndex).w,
      home = restTBuf.element(instanceIndex).w;
    const beat = Kd.y
      .mul(7)
      .add(
        floor(uBeats.mul(Kd.w.mul(0.3).add(0.85)))
          .mul(uS)
          .div(U),
      )
      .mul(2 * Math.PI);
    // at rest each holds its wings its own way, between a roof over its back and flat open; it breathes; now and
    // then it opens them and shuts them again; and before it goes it shivers, as moths do to warm up, and again
    // for a moment when it has come back
    const turnOf = (n: any, at: number) =>
      Kd.y
        .mul(at)
        .add(floor(n).mul(uS).div(U))
        .mul(2 * Math.PI);
    const breath = sin(turnOf(uStir.mul(Kd.w.mul(1.5).add(1.5)), 3.7)).mul(0.05);
    const flick = pow(max(sin(turnOf(uStir.mul(Kd.w.mul(0.8).add(0.6)), 11.3)), 0), 14).mul(uFlick);
    const warming = smoothstep(gone.sub(1.9), gone, uS)
      .mul(T.step(uS, home))
      .add(smoothstep(home.add(0.9), home, uS).mul(T.step(home, uS)));
    const shiver = sin(beat.mul(1.3)).mul(warming.mul(uShiver).add(P.w.mul(uLit).mul(uTremble)));
    const open = Kd.w; // 0 a roof, 1 flat open
    const sweepRest = mix(select(isHind, 0.6, 0.95), select(isHind, 0.22, 0.48), open).sub(flick.mul(0.3));
    const raiseRest = mix(float(-0.3), float(0.1), Kd.y.mul(7.3).fract()).add(breath).add(flick).add(shiver);
    const sweep = mix(sweepRest, select(isHind, 0.05, -0.12), fly);
    const raise = mix(
      raiseRest,
      sin(beat.sub(select(isHind, 0.5, 0)))
        .mul(uSwing)
        .add(0.2),
      fly,
    );
    const x = positionGeometry.x,
      z = positionGeometry.z;
    const x1 = x.mul(cos(sweep)).add(z.mul(sin(sweep))),
      z1 = z.mul(cos(sweep)).sub(x.mul(sin(sweep)));
    const wingAt = vec3(side.mul(x1.mul(cos(raise)).add(0.07)), x1.mul(sin(raise)).add(select(isHind, 0.05, 0.065)), z1.add(select(isHind, 0.02, 0.17)));
    const wingN = vec3(side.mul(sin(raise)).negate(), cos(raise), 0);
    const isBody = part.lessThan(0.5);
    const local = select(isBody, positionGeometry, wingAt);
    const nLocal = select(isBody, normalGeometry, wingN);
    const right = normalize(cross(Up.xyz, Fw.xyz));
    const up2 = cross(Fw.xyz, right);
    const turn = (v: any) => right.mul(v.x).add(up2.mul(v.y)).add(Fw.xyz.mul(v.z));
    const world = P.xyz.add(turn(local).mul(Kd.x.mul(mix(float(1), uSpread, fly))));
    return { world, normal: turn(nLocal), local, x, z, part, rim: w.z, fly, Kd, gone, settled: P.w };
  };
  // the light through her, from the moon and from the lamp she is walking to (see deep.ts)
  const deepPart = (flown: boolean) => {
    const sh = shape();
    const at = flown ? select(sh.settled.greaterThan(0.5), vec3(0, -50, 0), sh.world) : sh.world;
    return { geometry: geo, side: DoubleSide, position: at, count: N, keeps: select(varying(sh.part).lessThan(0.5), uBodyKeeps, uWingKeeps) };
  };
  const moonDeep = createDeep([deepPart(false)], 2048, false);
  const lampDeep = createDeep([deepPart(true)], 2048, true);
  moonDeep.U.takes.value.set(0.75, 0.85, 1.05); // (moonlight through wings stays cold; lamplight goes amber)
  lampDeep.U.takes.value.set(0.3, 0.6, 1.15);
  // (all of a moth's light is worked out here: a lamp falls off with the square of the way to it, lights a wing from
  // either side, and comes through it from behind; and what is left of either light by the time it has come
  // through the wings in front is read from the maps)
  const lit = (flip: number) => {
    const sh = shape();
    const here = varying(sh.world);
    const nW = varying(sh.normal);
    const wuv = varying(vec2(sh.x, sh.z));
    const partV = varying(sh.part),
      flyV = varying(sh.fly),
      seed = varying(sh.Kd.y),
      layer = varying(sh.Kd.z);
    // what it looks like: pale, banded across the wing, freckled, darker at the edge; some tawny, a few grey, and
    // more of both the deeper in her they belong
    const r = length(wuv);
    const grain = mx_noise_float(vec3(wuv.mul(5), seed.mul(37)));
    const bands = smoothstep(
      0.5,
      0.95,
      sin(r.mul(17).add(grain.mul(2.4)).add(seed.mul(20)))
        .mul(0.5)
        .add(0.5),
    );
    const freckle = smoothstep(0.25, 0.9, mx_noise_float(vec3(wuv.mul(34), seed.mul(91))));
    const rim = varying(sh.rim);
    const edge = smoothstep(0.8, 0.93, rim).mul(smoothstep(1.0, 0.975, rim).mul(0.75).add(0.25));
    const sort = seed.mul(13.7).fract().add(layer.mul(0.06));
    const ground = mix(mix(uCream, uTawny, smoothstep(0.8, 0.92, sort)), uDusk, smoothstep(0.97, 1.06, sort));
    const wingCol = ground.mul(bands.mul(0.42).oneMinus()).mul(freckle.mul(0.28).oneMinus()).mul(edge.mul(0.7).oneMinus());
    const isBody = partV.lessThan(0.5);
    const albedo = select(isBody, ground.mul(0.75), wingCol).mul(seed.mul(51.3).fract().mul(0.3).add(0.85));
    // the light from everywhere reaches less of a moth that lies under others: its head under the tail of the one
    // above, a whole layer under the layer over it until that has gone and again once all are back
    const along = varying(sh.local.z);
    const shingle = mix(float(1), smoothstep(0.45, -0.55, along).mul(0.6).add(0.4), flyV.oneMinus());
    const bare = smoothstep(sh.gone.sub(1.6), sh.gone.sub(0.2), uS).mul(smoothstep(U - 0.15, U - 1.2, uS));
    const cover = varying(mix(float(1), mix(float(0.3), float(1), bare), smoothstep(0.5, 1, sh.Kd.z)));
    const V = normalize(cameraPosition.mul(vec3(1, flip, 1)).sub(here));
    const n0 = normalize(nW);
    const Nv = n0.mul(sign(dot(n0, V).add(1e-5)));
    const thin = select(isBody, 0, uThrough);
    const own = select(isBody, uBodyKeeps, uWingKeeps);
    const warm = vec3(1, 0.72, 0.42);
    const lampLeft = lampDeep.through(here, own);
    // (on the lamp: by how deep in the ball it is; and what is outside the ball has all of it between)
    const inBall = T.saturate(
      T.min(length(here.sub(uLamp)), uRcur)
        .sub(uRin)
        .div(uRb.sub(uRin)),
    );
    const thick = mx_noise_float(
      normalize(here.sub(uLamp))
        .mul(3.1)
        .add(vec3(0, uS.mul(0.25), 0)),
    )
      .mul(0.75)
      .add(0.75)
      .mul(mix(0.6, 1.4, seed.mul(29.3).fract()));
    const ballLeft = T.exp(lampDeep.U.takes.mul(inBall.mul(uSmother).mul(thick)).negate());
    const lamp = (at: any, bright: any, left: any) => {
      const d = at.sub(here);
      const d2 = dot(d, d).add(0.09);
      const nl = dot(Nv, d.div(d2.sqrt()));
      return uLampCol
        .mul(bright.div(d2).div(Math.PI))
        .mul(max(nl, 0).add(max(nl.negate(), 0).mul(thin).mul(warm)))
        .mul(left);
    };
    const ml = dot(Nv, uMoonDir);
    const moon = uMoonCol
      .mul(uMoonI.div(Math.PI))
      .mul(max(ml, 0).add(max(ml.negate(), 0).mul(thin).mul(warm.mul(0.5).add(0.5))))
      .mul(moonDeep.through(here, own));
    const fill = uMoonCol.mul(uFill.div(Math.PI)).mul(Nv.y.mul(0.35).add(0.65)).mul(shingle).mul(cover);
    return {
      world: sh.world.mul(vec3(1, flip, 1)),
      colour: albedo.mul(
        lamp(uLamp, uLampI, mix(lampLeft, vec3(1), uTowards).mul(ballLeft))
          .add(lamp(uAhead, uLampNext, mix(vec3(1), lampLeft, uTowards)))
          .add(moon)
          .add(fill),
      ),
    };
  };
  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  {
    const m = lit(1);
    mat.positionNode = m.world;
    // (a vec4: the shadow pass asks the colour for its alpha)
    mat.colorNode = vec4(m.colour, 1);
  }
  const mesh = new Mesh(geo, mat);
  (mesh as any).count = N;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  scene.add(mesh);
  // the same moths in the wet of the floor: turned over, dimmer, fainter the higher they are
  const uMirror = uniform(look.wet);
  const under = new MeshBasicNodeMaterial({ side: DoubleSide });
  {
    const m = lit(-1);
    under.positionNode = m.world;
    under.colorNode = vec4(m.colour.mul(uMirror).mul(T.exp(positionWorld.y.mul(0.8))), 1);
  }
  const mirror = new Mesh(geo, under);
  (mirror as any).count = N;
  mirror.frustumCulled = false;
  scene.add(mirror);

  // ---- the floor: dark, wet, uneven; it goes by as the eye goes, and a whole number of its tiles pass in a round
  const TILE = ((U - J) * cycle) / Math.round(((U - J) * cycle) / 2.4);
  const uScroll = uniform(0);
  const noise = document.createElement("canvas");
  noise.width = noise.height = 512;
  {
    const pen = noise.getContext("2d")!;
    const r = mulberry32(5);
    pen.fillStyle = "#808080";
    pen.fillRect(0, 0, 512, 512);
    // (blots, drawn nine times over so that the tile's edges meet)
    for (let k = 0; k < 2600; k++) {
      const x = r() * 512,
        y = r() * 512,
        rad = 2 + 40 * r() ** 3,
        v = r() < 0.5 ? 0 : 255;
      pen.fillStyle = `rgba(${v},${v},${v},${0.05 + 0.12 * r()})`;
      for (const ox of [-512, 0, 512])
        for (const oy of [-512, 0, 512]) {
          pen.beginPath();
          pen.arc(x + ox, y + oy, rad, 0, 7);
          pen.fill();
        }
    }
  }
  const blots = new CanvasTexture(noise);
  blots.wrapS = blots.wrapT = RepeatWrapping;
  const uFloor = uniform(look.floor);
  const floorMat = new MeshStandardNodeMaterial({ metalness: 0 });
  {
    const q = positionWorld.xz.sub(vec2(uScroll, 0)).div(TILE);
    const b = texture(blots, q).r;
    const fine = texture(blots, q.mul(5.3)).r;
    floorMat.colorNode = vec4(vec3(uFloor).mul(b.mul(0.3).add(0.85)).mul(fine.mul(0.3).add(0.85)), 1);
    floorMat.roughnessNode = mix(float(0.22), float(0.75), smoothstep(0.35, 0.62, b.mul(0.7).add(fine.mul(0.3))));
  }
  const ground = new Mesh(new PlaneGeometry(160, 80), floorMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- the lamps: this one, the next ahead, the last behind (out). A bare bulb on a flex out of the dark
  const ROUND = (U - J) * cycle; // from lamp to lamp
  const lamps = [-1, 0, 1].map((k) => {
    const g = new Group();
    const glass = new MeshBasicNodeMaterial();
    const uGlow = uniform(new Color());
    glass.colorNode = uGlow;
    glass.fog = false;
    const bulb = new Mesh(new SphereGeometry(0.032, 20, 14), glass);
    const dark = new MeshBasicNodeMaterial({ color: new Color(0.012, 0.012, 0.012) });
    const cap = new Mesh(new CylinderGeometry(0.014, 0.014, 0.04, 10), dark);
    cap.position.y = 0.045;
    const flex = new Mesh(new CylinderGeometry(0.0035, 0.0035, 9, 6), dark);
    flex.position.y = 4.56;
    // (the air round it, lit)
    const air = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const uAir = uniform(0);
    {
      const d = length(uv().sub(0.5)).mul(2);
      air.colorNode = uLampCol.mul(uAir).mul(pow(max(d.oneMinus(), 0), 3).add(T.exp(d.mul(-9)).mul(1.5)));
    }
    air.fog = false;
    const halo = new Sprite(air);
    halo.scale.setScalar(3.2);
    g.add(bulb, cap, flex, halo);
    g.position.set(0, moths.lampY, moths.lampZ);
    scene.add(g);
    return { k, g, uGlow, uAir };
  });
  // its light on the floor, with the shadows of whatever is under it; the next lamp's, without
  const spots = [0, 1].map((k) => {
    const s = new SpotLight(look.lamp, 0, 0, 1.25, 0.6, 2);
    if (k === 0) {
      s.castShadow = true;
      s.shadow.mapSize.set(4096, 4096);
      s.shadow.camera.near = 0.08;
      s.shadow.camera.far = 9;
      s.shadow.bias = -0.0015;
      s.shadow.radius = 1.2;
      s.shadow.intensity = 0.8;
    }
    scene.add(s, s.target);
    return s;
  });
  const moon = new DirectionalLight(look.moon, look.night);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.camera.left = -3.7;
  moon.shadow.camera.right = 3.7;
  moon.shadow.camera.top = 3;
  moon.shadow.camera.bottom = -3;
  moon.shadow.camera.near = 1;
  moon.shadow.camera.far = 24;
  moon.shadow.bias = -0.0008;
  moon.shadow.radius = 2;
  moon.shadow.camera.updateProjectionMatrix();
  scene.add(moon, moon.target);
  // how bright the lamp is at s: steady, then it falters, then it is out and its wire cools
  const lampAt = (s: number) => {
    if (s >= OFF) return 0.3 * Math.exp(-(s - OFF) * 9);
    const near = (s - (OFF - 1.1)) / 1.1;
    if (near <= 0) return 1;
    const v = Math.sin(s * 61) * Math.sin(s * 37 + 1) * Math.sin(s * 23 + 2);
    return v > 0.42 - 0.5 * near ? 0.12 + 0.2 * near : 1 - 0.15 * near;
  };

  // ---- the picture: what is lit spills a little, and the far is lost in the dark
  const fog = new Fog(new Color(0, 0, 0), 8, look.fog);
  scene.fog = fog;
  const scenePass = T.pass(scene, camera);
  const sharp = scenePass.getTextureNode();
  const glowN = bloom(sharp, look.bloom, look.bloomR, look.bloomThr);
  const pipe = new RenderPipeline(renderer);
  pipe.outputNode = sharp.add(glowN);

  // ---- time
  const state = { frame: 0, pause: false, ms: 0 };
  const who = { time: 0, tau: num("at", 0) * U, margin: 0, pos: { y: 0 }, whole: U, step: (dt: number) => step(dt) };
  // the eye (strides it has gone, at stride s; a curve through these, as steep as given at each). With her to the
  // lamp; then between her and the lamp as the thread is drawn out; back to the lamp with the swarm; and when the
  // lamp has failed, to where they close on her, and on with her
  const gAt = (s: number) => (s < OFF ? s : s - J); // strides she has walked
  const keys = [
    [0, 0, 1],
    [SL - 0.5, SL - 0.5, 1],
    [E, E - 2.1 / cycle, 0.45],
    [E + 0.5, E - 2.1 / cycle, 0],
    [E + 2.3, SL - 0.27, 0],
    [OFF + 0.3, SL - 0.27, 0],
    [E2 - 0.5, E2 - J - 0.2 / cycle, 0],
    [E2 + 0.1, E2 - J - 0.2 / cycle, 0.3],
    [E2 + SPAN + REEL, E2 + SPAN + REEL - J, 1],
    [U, U - J, 1],
  ];
  // how many are on the lamp at s, of all (the same sums as on the card)
  const onLamp = (s: number) => {
    let n = 0;
    const out = s < OFF;
    for (let i = 0; i < N; i++) {
      const kv = restN[i * 4 + 3];
      const tau = out ? s - rest[i * 4 + 3] : restT[i * 4 + 3] - s;
      if (kv < 1) n += tau >= (uRopeT.value + 0.22 * Math.max(0, (out ? rest[i * 4 + 3] : restT[i * 4 + 3] - J) - SL)) * 0.95 ? 1 : 0;
      else n += tau >= uHang.value + uTail.value * (kv - 1) + uFlyT.value * 0.92 ? 1 : 0;
    }
    return n / N;
  };
  const eyeAt = (s: number) => {
    let k = 0;
    while (k < keys.length - 2 && s > keys[k + 1][0]) k++;
    const [s0, e0, m0] = keys[k],
      [s1, e1, m1] = keys[k + 1];
    const h = s1 - s0,
      t = Math.min(1, Math.max(0, (s - s0) / h));
    const follow = e0 * (2 * t ** 3 - 3 * t * t + 1) + h * m0 * (t ** 3 - 2 * t * t + t) + e1 * (-2 * t ** 3 + 3 * t * t) + h * m1 * (t ** 3 - t * t);
    const g = gAt(s);
    return g + (follow - g) * moths.follow;
  };
  const step = (dt = 1 / 60) => {
    if (dt <= 0) return;
    who.time += dt;
    const rate = moths.slow / clip.duration; // strides a second
    who.tau = (who.tau + dt * rate) % U;
    const s = who.tau;
    uS.value = s;
    uShift.value = cycle * eyeAt(s);
    uScroll.value = uShift.value % TILE;
    uLamp.value.set(uShift.value - cycle * SL, moths.lampY, moths.lampZ);
    uAhead.value.set(uLamp.value.x - ROUND, moths.lampY, moths.lampZ);
    uBeats.value = Math.round(look.beats * U * clip.duration);
    renderer.compute(sim);
  };
  const frame = (dt = 1 / 60) => {
    const t0 = performance.now();
    step(dt);
    controls.update();
    const s = who.tau;
    const on = lampAt(s);
    const covered = onLamp(s);
    uRcur.value = Math.cbrt(uRin.value ** 3 + (RB ** 3 - uRin.value ** 3) * covered) + 0.01;
    uLit.value = on;
    uSmother.value = look.smother;
    uTremble.value = look.tremble;
    uLampI.value = look.bright * on;
    uLampNext.value = look.bright;
    uMoonI.value = look.night;
    uThrough.value = look.through;
    uFill.value = look.fill;
    uWingKeeps.value = look.wing;
    uBodyKeeps.value = look.body;
    uStir.value = look.stir;
    uFlick.value = look.flick;
    uShiver.value = look.shiver;
    uSwing.value = look.swing;
    uSpread.value = look.spread;
    uMirror.value = look.wet;
    uFloor.value = look.floor;
    renderer.toneMappingExposure = look.expose;
    for (const l of lamps) {
      l.g.position.x = uLamp.value.x - l.k * ROUND;
      const b = l.k < 0 ? 0 : l.k > 0 ? 1 : on;
      l.uGlow.value.copy(look.lamp).multiplyScalar(0.02 + 60 * b);
      l.uAir.value = look.halo * b * (l.k ? 1 : 1 - 0.92 * covered);
    }
    spots.forEach((sp, k) => {
      sp.position.set(uLamp.value.x - k * ROUND, moths.lampY, moths.lampZ);
      sp.target.position.set(sp.position.x, 0, moths.lampZ);
      sp.intensity = look.bright * (k ? 1 : on * (1 - 0.5 * covered));
      sp.color.copy(look.lamp);
    });
    // (the moon's shadows, and the light through them, are kept round where the moths are: with her, between her
    // and the lamp, at the lamp, and back; the lamp's light through them looks from the lamp she is walking to, this
    // one until it fails and then the next, at her or at where she burst)
    const smooth = (a: number, b: number, x: number) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));
    const her = uShift.value - cycle * (s < OFF ? Math.min(s, E + SPAN / 2) : Math.max(s - J, E2 - J + SPAN / 2));
    const share = s < OFF ? 0.5 * smooth(SL, E, s) + 0.5 * smooth(E + 0.3, E + 1.8, s) : 1 - 0.5 * smooth(E2 - 2.2, E2 - 0.6, s) - 0.5 * smooth(E2 + 0.2, E2 + SPAN + REEL, s);
    _v.set(her + (uLamp.value.x - her) * share, 0.95 + (moths.lampY - 0.95) * share, moths.lampZ * share);
    moon.target.position.set(_v.x, 0.9, 0);
    moon.position.copy(moon.target.position).addScaledVector(uMoonDir.value, 12);
    moon.intensity = look.night;
    moon.color.copy(look.moon);
    moonDeep.aimMoon(uMoonDir.value, _v, 3.4, 3.5);
    moonDeep.render(renderer);
    uTowards.value = s < OFF ? 0 : 1;
    _s.set(uLamp.value.x - uTowards.value * ROUND, moths.lampY, moths.lampZ);
    _v.set(her, 0.95, 0);
    lampDeep.aimLamp(_s, _v, 1.4, 1.6);
    lampDeep.render(renderer);
    // (three redraws a shadow map once per animation tick of its own: stepped by hand, tick it)
    if (state.pause) (renderer as any)._nodes?.nodeFrame?.update();
    glowN.strength.value = look.bloom;
    glowN.radius.value = look.bloomR;
    glowN.threshold.value = look.bloomThr;
    fog.far = look.fog;
    pipe.render();
    state.ms = performance.now() - t0;
    state.frame++;
  };
  if (note) note.remove();

  // (who sits where and when each goes is settled as the page opens: these set the address and open it again)
  const again = (k: string) => (v: number | boolean) => {
    query.set(k, String(+v));
    location.search = query.toString();
  };
  const gui = new GUI({ title: "moths" });
  gui.add(state, "pause");
  gui.add(moths, "slow", 0.05, 1.5, 0.01).name("her walk, x its speed");
  gui.add(moths, "follow", 0, 1, 0.01).name("the eye goes where they go");
  gui.add(look, "bright", 0, 60, 0.1).name("the lamp");
  gui.addColor(look, "lamp").name("its colour");
  gui.add(look, "night", 0, 3, 0.01).name("the moon");
  gui.addColor(look, "moon").name("its colour");
  gui.add(look, "through", 0, 2, 0.01).name("light through a wing");
  gui.add(look, "wing", 0, 3, 0.01).name("a wing keeps");
  gui.add(look, "body", 0, 8, 0.01).name("a body keeps");
  gui.add(look, "fill", 0, 2, 0.01).name("light from everywhere");
  gui.add(look, "stir", 0, 20, 1).name("a resting moth opens its wings, times a round");
  gui.add(look, "flick", 0, 1.5, 0.01).name("how far");
  gui.add(look, "shiver", 0, 1, 0.01).name("shivers before it goes");
  gui.add(look, "beats", 1, 30, 0.1).name("wing beats a second");
  gui.add(look, "swing", 0, 1.5, 0.01).name("how far a wing beats");
  gui.add(look, "spread", 0.5, 3, 0.01).name("a moth in flight, x one at rest");
  gui.add(look, "tremble", 0, 1, 0.01).name("trembles on the lit lamp");
  gui.add(look, "smother", 0, 12, 0.01).name("wings over the lamp");
  const way = gui.addFolder("the way they go");
  way.add(uRopeR, "value", 0.02, 0.3, 0.001).name("the thread: how thick, m");
  way.add(uRopeT, "value", 0.2, 2, 0.01).name("strides along it");
  way.add(uTwist, "value", 0, 30, 0.1).name("how twisted");
  way.add(uSag, "value", 0, 0.5, 0.01).name("how it hangs");
  way.add(uBall, "value", 0.4, 2.5, 0.01).name("the burst: how far, m");
  way.add(uPop, "value", 1, 30, 0.1).name("how suddenly");
  way.add(uHang, "value", 0, 1.5, 0.01).name("strides it hangs");
  way.add(uTail, "value", 0, 2, 0.01).name("from its first to its last, strides");
  way.add(uFlyT, "value", 0.3, 3, 0.01).name("strides to the lamp");
  way.add(uSwirl, "value", 0, 6, 0.01).name("how it turns");
  way.add(uDrain, "value", 0, 14, 0.01).name("how it winds into the lamp");
  way.add(uWander, "value", 0, 0.5, 0.001).name("they stray together, m");
  way.add(uCrawl, "value", 0, 3, 0.01).name("the ball turns");
  way.add(uCoil, "value", 0, 2.5, 0.01).name("up the flex, m");
  way.close();
  gui.add(uFlutter, "value", 0, 0.2, 0.001).name("a moth strays, m");
  gui.add(uTilt, "value", 0, 0.6, 0.01).name("resting tails stand off");
  gui.addColor(look, "cream").name("most moths");
  gui.addColor(look, "tawny").name("some");
  gui.addColor(look, "dusk").name("a few");
  gui.add(look, "floor", 0, 1, 0.01).name("floor");
  gui.add(look, "wet", 0, 1, 0.01).name("floor as a mirror");
  gui.add(look, "halo", 0, 3, 0.01).name("air round the lamp");
  gui.add(look, "bloom", 0, 2, 0.01).name("glow");
  gui.add(look, "bloomR", 0, 1, 0.01).name("glow spreads");
  gui.add(look, "bloomThr", 0, 3, 0.01).name("glow from");
  gui.add(look, "fog", 12, 120, 0.1).name("lost in the dark at, m");
  gui.add(look, "expose", 0.2, 4, 0.01).name("exposure");
  const cut = gui.addFolder("who sits where, who goes when (opens the page again)");
  cut.add(moths, "gap", 0.008, 0.05, 0.001).name("moth to moth, m").onFinishChange(again("gap"));
  cut.add(moths, "layers", 1, 10, 1).name("layers").onFinishChange(again("layers"));
  cut.add(moths, "deep", 0, 0.02, 0.001).name("layer under layer, m").onFinishChange(again("deep"));
  cut.add(moths, "size", 0.008, 0.08, 0.001).name("a moth, m").onFinishChange(again("size"));
  cut.add(moths, "strides", 10, 30, 1).name("strides from lamp to lamp").onFinishChange(again("strides"));
  cut.add(moths, "lampAt", 3, 12, 0.1).name("she is beside it at").onFinishChange(again("lampAt"));
  cut.add(moths, "rope", 0.8, 5, 0.1).name("the thread is drawn out for, strides").onFinishChange(again("rope"));
  cut.add(moths, "ropers", 0, 0.6, 0.01).name("the share of her that goes by it").onFinishChange(again("ropers"));
  cut.add(moths, "dies", 4, 20, 0.1).name("the lamp fails at").onFinishChange(again("dies"));
  cut.add(moths, "back", 6, 28, 0.1).name("they close on her at").onFinishChange(again("back"));
  cut.add(moths, "reel", 0.5, 5, 0.1).name("the last thread comes in for, strides").onFinishChange(again("reel"));
  cut.add(moths, "skip", 0, 20, 1).name("strides she misses, unseen").onFinishChange(again("skip"));
  cut.close();
  if (query.has("clean")) gui.hide();
  const stats = new Stats();
  if (!query.has("clean")) document.body.appendChild(stats.dom);

  Object.assign(window, { __dissolve: { state, frame, creature: who, renderer, camera, controls, scene, moths, look, mesh, moon, spots, lamps, holder } });

  wrap.render = () => {
    if (state.pause) return;
    frame(1 / 60);
    stats.update();
  };
  wrap.resize = ({ width: w, height: h }) => {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    renderer.dispose();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: 60_000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
