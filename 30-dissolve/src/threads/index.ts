// Dissolve: threads. A woman wound out of a few thousand threads walks in slow motion through a grey studio and
// leaves herself behind: each thread in its turn comes off her from one end, at about the speed she walks, and what
// has come off stays in the air where it left her. So it is drawn out along her way, still with the turns it was
// wound in, and hangs there, hardly sinking, thinning away from its far end. Nothing is under the threads: when the
// last has left there is nobody.
//
// The threads live on the GPU (one compute thread per thread, its points in a loop): the wound part is skinned to
// the walking skeleton; a point that has let go eases out of her speed in thick air, drifts a little and sinks very
// slowly. Nothing pulls or pushes it (unless asked: `pull`). Drawn as tubes straight from those buffers, with one
// shadow map.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import * as TSL from "three/tsl";
import {
  AnimationMixer,
  Bone,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  SkinnedMesh,
  Sphere,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { Soup } from "./soup.ts";

const T: any = TSL;
const {
  Fn,
  If,
  Loop,
  float,
  int,
  vec2,
  vec3,
  vec4,
  mat4,
  screenUV,
  fog,
  rangeFogFactor,
  length,
  clamp,
  instancedArray,
  instanceIndex,
  uniform,
  attribute,
  normalLocal,
  varying,
  mix,
  smoothstep,
  cross,
  dot,
  normalize,
  max,
  min,
  sin,
  cos,
  select,
  floor,
  fract,
  mx_noise_vec3,
} = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? +query.get(k)! : d);

export const threads = {
  count: num("count", 2400), // threads
  points: num("points", 64), // points in a thread
  seg: 0.013, // between them, m
  radius: 0.004, // of a thread, m
  layers: 3, // how many deep she is wound
  slow: 0.17, // the walk, against its own speed
  period: 29.5, // s from one of her to the next
  wound: 3.5, // s it takes to wind her on, as she comes
  enter: -4.3, // where she comes in, m
  first: 4, // s: the first threads let go
  last: 14.5, // and the last
  patch: 0.45, // how much threads that lie together leave together: whole pieces of her
  peel: 1, // how fast a thread comes off, against her speed: slower and it is drawn out longer behind her
  wind: 0, // the air goes back past her, m/s
  gust: 0.012, // the air's slow drift, m/s
  drag: 5, // how soon what has left her comes to rest, 1/s
  sag: 0.004, // a thread still held at one end sinks, m/s
  fall: 0.016, // one that has come away, m/s
  carry: 0.75, // how much of her speed a point keeps as it lets go
  pull: 0, // 0: what has left her stays where it left; 1: she draws it after her
  hold: 5, // s a thread stays after it has come away
  fade: 3.5, // and s it takes to go
  body: false, // (the figure the threads are wound on, to check them against)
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
  // a grey room without corners: lighter behind her, dark toward the edges, the floor lost in it far off
  const room = Fn(() => {
    const c = screenUV.sub(vec2(0.6, 0.48)).mul(vec2(1.25, 1.5));
    return mix(vec3(0.15, 0.153, 0.158), vec3(0.012, 0.012, 0.014), smoothstep(0.05, 1.05, length(c)));
  })();
  scene.backgroundNode = room;
  scene.fogNode = fog(room, rangeFogFactor(7, 22));
  const camera = new PerspectiveCamera(30, width / height, 0.1, 80);
  camera.position.set(0.5, 1.12, 5.3);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.92, 0);
  controls.enableDamping = true;
  controls.update();

  // ---- the figure and her walk
  const base = import.meta.env.BASE_URL + "threads/";
  const [gltf, fbx] = await Promise.all([new GLTFLoader().loadAsync(base + "figure.glb"), new FBXLoader().loadAsync(base + "walk.fbx")]);
  const model = gltf.scene;
  const holder = new Group(); // where she is and which way she walks
  const fit = new Group(); // her size, her feet on the floor
  fit.add(model);
  holder.add(fit);
  scene.add(holder);
  const skins: SkinnedMesh[] = [];
  model.traverse((o: Object3D) => {
    const m = o as SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    m.frustumCulled = false;
    m.castShadow = true;
    m.visible = threads.body;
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
    // her hips: the clip's, less its way forward (the holder carries her)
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

  // ---- her skin at rest, as triangles, with what each vertex hangs on
  // she faces +z as she rests; she is to walk toward +x
  holder.rotation.y = Math.PI / 2;
  holder.updateMatrixWorld(true);
  readBones();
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
  // which way a thread goes round: about the bone it is on
  const axis = new Float32Array(NB * 3);
  const rest0 = boneM.slice();
  {
    const a = new Vector3(),
      b = new Vector3();
    for (let g = 0; g < NB; g++) {
      const bone = bones[g];
      const k = clean(bone.name);
      const child = bone.children.find((c) => (c as Bone).isBone) as Bone | undefined;
      if (/hips|spine|neck|head/.test(k) || (!child && !(bone.parent as Bone).isBone)) a.set(0, 1, 0);
      else if (child) a.copy(child.getWorldPosition(b)).sub(bone.getWorldPosition(_v)).normalize();
      else a.copy(bone.getWorldPosition(b)).sub(bone.parent!.getWorldPosition(_v)).normalize();
      if (a.lengthSq() < 0.5) a.set(0, 1, 0);
      a.toArray(axis, g * 3);
    }
  }

  // ---- the threads, wound
  const N = threads.count,
    P = threads.points,
    L = threads.seg;
  const rest = new Float32Array(N * P * 4), // where a point lies, in the frame its bones share at rest; how lit
    skinW = new Float32Array(N * P * 4), // its four bones, each with its weight in the fraction
    thr = new Float32Array(N * 2 * 4); // a thread: [let go so far, when it came away, peel left over, -] [loose from the start, when it starts, seed, points/s]
  {
    const r = mulberry32(48151623);
    const s = [0, 0, 0],
      n = [0, 0, 0],
      c = [0, 0, 0],
      n2 = [0, 0, 0],
      dir = [0, 0, 0],
      ax = [0, 0, 0];
    const wj = new Map<number, number>();
    const top: [number, number][] = [];
    const M = new Matrix4(),
      B = new Matrix4();
    const e = M.elements;
    const weights = () => {
      wj.clear();
      const I = soup.I,
        bw = [soup.u, soup.v, soup.w];
      for (let q = 0; q < 3; q++) {
        const v = I[soup.tri + q];
        for (let k = 0; k < 4; k++) if (vw[v * 4 + k] > 0) wj.set(vj[v * 4 + k], (wj.get(vj[v * 4 + k]) ?? 0) + vw[v * 4 + k] * bw[q]);
      }
      top.length = 0;
      for (const kv of wj) top.push(kv);
      top.sort((a, b) => b[1] - a[1]);
      top.length = Math.min(4, top.length);
      const sum = top.reduce((a, b) => a + b[1], 0) || 1;
      for (const t of top) t[1] /= sum;
      ax[0] = ax[1] = ax[2] = 0;
      for (const [g, w] of top) for (let d = 0; d < 3; d++) ax[d] += axis[g * 3 + d] * w;
    };
    let strays = 0,
      lost = 0;
    for (let t = 0; t < N; t++) {
      soup.sample(r(), r(), r(), s, n);
      const p0 = [s[0], s[1], s[2]];
      const layer = Math.floor(r() * threads.layers);
      const lift0 = threads.radius * (1 + layer * 1.6);
      const hand = r() < 0.5 ? -1 : 1,
        pitch = (r() - 0.5) * 0.7,
        ph = r() * 6.28,
        wav = 0.5 + r();
      let have = false;
      const shade = 0.45 + (0.55 * (layer + 0.5)) / threads.layers;
      for (let i = 0; i < P; i++) {
        weights();
        // round the bone, climbing a little
        let fx = (ax[1] * n[2] - ax[2] * n[1]) * hand + ax[0] * pitch,
          fy = (ax[2] * n[0] - ax[0] * n[2]) * hand + ax[1] * pitch,
          fz = (ax[0] * n[1] - ax[1] * n[0]) * hand + ax[2] * pitch;
        if (have) ((fx = fx * 0.5 + dir[0]), (fy = fy * 0.5 + dir[1]), (fz = fz * 0.5 + dir[2]));
        const dn = fx * n[0] + fy * n[1] + fz * n[2];
        fx -= n[0] * dn;
        fy -= n[1] * dn;
        fz -= n[2] * dn;
        let fl = Math.hypot(fx, fy, fz);
        if (fl < 1e-4) ((fx = n[1]), (fy = -n[0]), (fz = 0), (fl = Math.hypot(fx, fy) || 1));
        dir[0] = fx / fl;
        dir[1] = fy / fl;
        dir[2] = fz / fl;
        have = true;
        // the point: off the skin by its layer, wavering
        const lift = lift0 + threads.radius * 0.9 * (1 + Math.sin(i * 0.31 * wav + ph));
        const o = (t * P + i) * 4;
        // (into the frame its bones share: what, turned by them as they rest, lies here)
        for (let q = 0; q < 16; q++) e[q] = 0;
        for (const [g, w] of top) {
          B.fromArray(rest0, g * 16);
          for (let q = 0; q < 16; q++) e[q] += B.elements[q] * w;
        }
        _v.set(s[0] + n[0] * lift, s[1] + n[1] * lift, s[2] + n[2] * lift).applyMatrix4(M.invert());
        rest[o] = _v.x;
        rest[o + 1] = _v.y;
        rest[o + 2] = _v.z;
        rest[o + 3] = shade;
        for (let k = 0; k < 4; k++) skinW[o + k] = k < top.length ? top[k][0] + top[k][1] * 0.999 : 0;
        // on along the skin
        let ok = false;
        for (let tries = 0; tries < 3 && !ok; tries++) {
          const j = tries * 0.5;
          c[0] = s[0] + (dir[0] + (r() - 0.5) * j) * L;
          c[1] = s[1] + (dir[1] + (r() - 0.5) * j) * L;
          c[2] = s[2] + (dir[2] + (r() - 0.5) * j) * L;
          if (soup.snap(c, n2, n) < 0) continue;
          const d = Math.hypot(c[0] - s[0], c[1] - s[1], c[2] - s[2]);
          if (d < L * 0.45 || d > L * 1.5) continue;
          ok = true;
        }
        if (ok) {
          s[0] = c[0];
          s[1] = c[1];
          s[2] = c[2];
          n[0] = n2[0];
          n[1] = n2[1];
          n[2] = n2[2];
        } else {
          // (an edge of the skin, or a gap: over it and back down to whatever is nearest)
          strays++;
          c[0] = s[0] + (dir[0] * 0.75 - n[0] * 0.65) * L;
          c[1] = s[1] + (dir[1] * 0.75 - n[1] * 0.65) * L;
          c[2] = s[2] + (dir[2] * 0.75 - n[2] * 0.65) * L;
          const d = soup.snap(c, n2);
          if (d >= 0 && Math.hypot(c[0] - s[0], c[1] - s[1], c[2] - s[2]) > L * 0.3) {
            s[0] = c[0];
            s[1] = c[1];
            s[2] = c[2];
            n[0] = n2[0];
            n[1] = n2[1];
            n[2] = n2[2];
            have = false;
          } else {
            lost++;
            s[0] += (dir[0] * 0.6 - n[0] * 0.5 + (r() - 0.5) * 0.6) * L;
            s[1] += (dir[1] * 0.6 - n[1] * 0.5 + (r() - 0.5) * 0.6) * L;
            s[2] += (dir[2] * 0.6 - n[2] * 0.5 + (r() - 0.5) * 0.6) * L;
          }
        }
      }
      // the outer ones go first
      // which go first: the outer ones, and whole patches of her together
      const patch = 0.5 + 0.5 * Math.sin(p0[0] * 5.3 + p0[1] * 3.1 + 1.7) * Math.sin(p0[1] * 4.3 - p0[2] * 5.9 + 0.4) * Math.sin(p0[2] * 3.7 + p0[0] * 2.3 + 2.9);
      const order = Math.min(1, Math.max(0, threads.patch * patch + (0.62 - threads.patch) * r() + 0.38 * (1 - (layer + r()) / threads.layers)));
      // (its speed off her, against hers: each its own)
      thr.set([0, -1, 0, 0, 0, order, r(), 1 / (0.65 + 1.5 * r() * r())], t * 8);
    }
    console.log(`dissolve threads: ${N} threads of ${P} points (${(N * (P - 1) * L) | 0} m), ${NV} vertices, ${NB} bones, ${strays} steps over an edge, ${lost} lost, a stride of ${cycle.toFixed(2)} m`);
  }

  // ---- the simulation
  const restBuf = instancedArray(rest, "vec4"),
    skinBuf = instancedArray(skinW, "vec4"),
    posBuf = instancedArray(N * P, "vec4"), // where it is; how lit
    prevBuf = instancedArray(N * P, "vec4"), // where it was a step ago
    nrmBuf = instancedArray(N * P, "vec4"), // across the thread: the tube's frame
    thrBuf = instancedArray(thr, "vec4"),
    boneBuf = instancedArray(boneM, "vec4");
  const uTau = uniform(0), // s since she came in
    uClock = uniform(0), // s since the page did
    uDt = uniform(1 / 60),
    uReset = uniform(1),
    uFirst = uniform(threads.first),
    uLast = uniform(threads.last),
    uPeel = uniform(threads.peel),
    uWind = uniform(threads.wind),
    uGust = uniform(threads.gust),
    uDragK = uniform(0.1),
    uSag = uniform(threads.sag),
    uFall = uniform(threads.fall),
    uCarry = uniform(threads.carry),
    uPull = uniform(threads.pull),
    uReach = uniform(L),
    uSpeed = uniform(0.3),
    uWound = uniform(threads.wound),
    uHold = uniform(threads.hold),
    uFade = uniform(threads.fade),
    uRad = uniform(threads.radius);
  const skinAt = (idx: any) => {
    const q = vec4(restBuf.element(idx).xyz, 1);
    const s = skinBuf.element(idx);
    const one = (x: any) => {
      const j = int(floor(x)).mul(4);
      return mat4(boneBuf.element(j), boneBuf.element(j.add(1)), boneBuf.element(j.add(2)), boneBuf.element(j.add(3)))
        .mul(q)
        .xyz.mul(fract(x));
    };
    return one(s.x)
      .add(one(s.y))
      .add(one(s.z))
      .add(one(s.w))
      .div(max(fract(s.x).add(fract(s.y)).add(fract(s.z)).add(fract(s.w)), 1e-4));
  };
  const air = (p: any) => {
    // a slow drift, the same for threads that lie together
    const n = mx_noise_vec3(p.mul(0.55).add(vec3(uClock.mul(0.03), uClock.mul(-0.02), uClock.mul(0.025))));
    return vec3(uWind.negate(), 0, 0).add(n.mul(uGust));
  };
  const startOf = (info: any) => mix(uFirst, uLast, info.y);
  const holdOf = (info: any) => uHold.mul(info.z.mul(0.7).add(0.65));
  const sim = Fn(() => {
    const t = int(instanceIndex);
    const b0 = t.mul(P);
    const st = thrBuf.element(t.mul(2));
    const info = thrBuf.element(t.mul(2).add(1));
    const k = st.x.toVar(),
      tFree = st.y.toVar(),
      left = st.z.toVar();
    const reset = uReset.greaterThan(0.5);
    If(reset, () => {
      k.assign(info.x);
      tFree.assign(-1);
      left.assign(0);
    });
    const gone = tFree.greaterThanEqual(0).and(uTau.sub(tFree).greaterThan(holdOf(info).add(uFade)));
    If(gone.not(), () => {
      const sink = select(tFree.greaterThanEqual(0), uFall, uSag);
      // the wound part goes with her; what has left her stays where it left, in air so thick that it only eases to
      // a stop, drifts a little and sinks very slowly
      Loop(P, ({ i }: any) => {
        const idx = b0.add(i);
        const cur = posBuf.element(idx);
        const old = cur.xyz.toVar();
        const lit = cur.w.toVar();
        const dark = restBuf.element(idx).w;
        If(float(i).greaterThanEqual(k).or(reset), () => {
          const tg = skinAt(idx).toVar();
          prevBuf.element(idx).assign(vec4(select(reset, tg, old), 0));
          posBuf.element(idx).assign(vec4(tg, select(reset, dark, mix(lit, dark, 0.2))));
        }).Else(() => {
          const v = old.sub(prevBuf.element(idx).xyz).div(uDt).toVar();
          v.addAssign(
            air(old)
              .sub(vec3(0, sink, 0))
              .sub(v)
              .mul(uDragK),
          );
          const pn = old.add(v.mul(uDt)).toVar();
          // (the floor holds what lies on it)
          pn.assign(select(pn.y.lessThan(uRad), vec3(mix(old.x, pn.x, 0.25), uRad, mix(old.z, pn.z, 0.25)), pn));
          prevBuf.element(idx).assign(vec4(old, 0));
          posBuf.element(idx).assign(vec4(pn, mix(lit, 1, 0.06)));
        });
      });
      // it comes off her from one end, at about the speed she walks: so what is left behind is as long as the way she
      // went meanwhile, and keeps the turns it was wound in, drawn out along her way
      const on = uTau
        .greaterThanEqual(startOf(info))
        .and(k.lessThan(P - 0.5))
        .and(reset.not());
      If(on, () => {
        const k0 = int(k);
        // (the last of them hurry)
        k.addAssign(
          info.w
            .mul(uPeel)
            .mul(uSpeed.div(L))
            .mul(smoothstep(uLast, uLast.add(2.5), uTau).mul(3).add(1))
            .mul(uDt),
        );
        k.assign(min(k, float(P)));
        // (what lets go now keeps a part of her speed, and eases out of it)
        Loop(4, ({ i: j }: any) => {
          const i = k0.add(j);
          If(float(i).lessThan(k).and(i.lessThan(P)), () => {
            const pb = prevBuf.element(b0.add(i));
            pb.assign(vec4(mix(posBuf.element(b0.add(i)).xyz, pb.xyz, uCarry), 0));
          });
        });
        If(k.greaterThan(P - 0.5), () => {
          k.assign(P);
          tFree.assign(uTau);
        });
      });
      // (if asked: kept to its length from the wound end outwards, so she draws it after her)
      const kb = int(k);
      If(uPull.greaterThan(0.001), () => {
        Loop(P, ({ i: j }: any) => {
          const i = kb.sub(1).sub(j);
          If(i.greaterThanEqual(0).and(i.lessThan(P - 1)), () => {
            const a = posBuf.element(b0.add(i).add(1)).xyz;
            const pe = posBuf.element(b0.add(i));
            const d = pe.xyz.sub(a).toVar();
            const len = d.length();
            If(len.greaterThan(uReach), () => {
              pe.assign(vec4(mix(pe.xyz, a.add(d.mul(uReach.div(len))), uPull), pe.w));
            });
          });
        });
      });
      // the tube's frame, carried along it
      const nv = vec3(0, 1, 0).toVar();
      Loop(P, ({ i }: any) => {
        const a = posBuf.element(b0.add(max(i.sub(1), int(0)))).xyz;
        const b = posBuf.element(b0.add(min(i.add(1), int(P - 1)))).xyz;
        const d = b.sub(a).toVar();
        const tn = d.div(max(d.length(), 1e-6)).toVar();
        If(i.equal(0), () => {
          const c = cross(tn, vec3(0.31, 0.87, 0.38)).toVar();
          nv.assign(c.div(max(c.length(), 1e-4)));
        });
        const pr = nv.sub(tn.mul(dot(nv, tn))).toVar();
        const pl = pr.length();
        If(pl.greaterThan(1e-4), () => {
          nv.assign(pr.div(pl));
        });
        nrmBuf.element(b0.add(i)).assign(vec4(nv, 0));
      });
    });
    thrBuf.element(t.mul(2)).assign(vec4(k, tFree, left, 0));
  })().compute(N);

  // ---- drawn: a tube per thread, its rings read from the simulation
  const SIDES = 6;
  const geo = new BufferGeometry();
  {
    const tube = new Float32Array(P * SIDES * 2);
    for (let j = 0; j < P; j++)
      for (let s = 0; s < SIDES; s++) {
        tube[(j * SIDES + s) * 2] = j;
        tube[(j * SIDES + s) * 2 + 1] = (s / SIDES) * Math.PI * 2;
      }
    const idx = new Uint32Array((P - 1) * SIDES * 6);
    let o = 0;
    for (let j = 0; j < P - 1; j++)
      for (let s = 0; s < SIDES; s++) {
        const a = j * SIDES + s,
          b = j * SIDES + ((s + 1) % SIDES),
          c = a + SIDES,
          d = b + SIDES;
        idx.set([a, b, c, b, d, c], o);
        o += 6;
      }
    geo.setAttribute("position", new BufferAttribute(new Float32Array(P * SIDES * 3), 3));
    geo.setAttribute("normal", new BufferAttribute(new Float32Array(P * SIDES * 3).fill(1), 3));
    geo.setAttribute("tube", new BufferAttribute(tube, 2));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.boundingSphere = new Sphere(new Vector3(), 100);
  }
  const mat = new MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0 });
  const look = { color: new Color(0.8, 0.79, 0.77), deep: 0.4 };
  const uColor = uniform(look.color),
    uDeep = uniform(look.deep);
  {
    const tube = attribute("tube", "vec2");
    const ti = int(instanceIndex);
    const ring = int(tube.x);
    const at = (r: any) => posBuf.element(ti.mul(P).add(r));
    const st = thrBuf.element(ti.mul(2)),
      info = thrBuf.element(ti.mul(2).add(1));
    mat.positionNode = Fn(() => {
      const p = at(ring).xyz;
      const n = nrmBuf.element(ti.mul(P).add(ring)).xyz;
      const d = at(min(ring.add(1), int(P - 1)))
        .xyz.sub(at(max(ring.sub(1), int(0))).xyz)
        .toVar();
      const tn = d.div(max(d.length(), 1e-6));
      const dir = n
        .mul(cos(tube.y))
        .add(cross(tn, n).mul(sin(tube.y)))
        .toVar();
      // thin at its ends; thinner and thinner as it goes
      const ends = min(smoothstep(0, 3, tube.x), smoothstep(0, 3, float(P - 1).sub(tube.x)));
      // wound on as she comes: each thread from one end to the other
      const on = clamp(uTau.sub(fract(info.z.mul(3.3)).mul(uWound)).div(0.9), 0, 1);
      const there = smoothstep(
        0,
        0.06,
        on.sub(
          float(P - 1)
            .sub(tube.x)
            .div(P),
        ),
      );
      // what left her first goes first: every point by how long ago it let go (reckoned from the thread's speed off
      // her), so the far end of what she leaves thins away while the near end is still coming off
      const letGo = startOf(info).add(tube.x.div(info.w.mul(uPeel).mul(uSpeed.div(L))));
      const since = uTau.sub(select(st.y.greaterThanEqual(0), min(letGo, st.y), letGo));
      const going = smoothstep(holdOf(info), holdOf(info).add(uFade), since).oneMinus();
      normalLocal.assign(dir);
      return p.add(dir.mul(uRad.mul(info.z.mul(0.55).add(0.72)).mul(ends.mul(0.85).add(0.15)).mul(going).mul(there)));
    })();
    // darker deep in her, a little of its own grey each
    const lit = varying(at(ring).w);
    const own = varying(fract(info.z.mul(17.3)).mul(0.22).add(0.86));
    // (a vec4: the shadow pass asks the colour for its alpha)
    mat.colorNode = vec4(uColor.mul(own).mul(mix(uDeep, 1, lit)), 1);
  }
  const tubes = new Mesh(geo, mat);
  (tubes as any).count = N;
  tubes.frustumCulled = false;
  tubes.castShadow = true;
  tubes.receiveShadow = true;
  scene.add(tubes);

  // ---- the studio
  const ground = new Mesh(new PlaneGeometry(120, 120), new MeshStandardNodeMaterial({ color: new Color(0.085, 0.087, 0.09), roughness: 0.95, metalness: 0 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const hemi = new HemisphereLight(new Color(0.8, 0.83, 0.9), new Color(0.2, 0.2, 0.2), 0.16);
  scene.add(hemi);
  const key = new DirectionalLight(new Color(1, 0.97, 0.93), 3);
  const keyDir = new Vector3(3.4, 4.2, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.left = -3.6;
  key.shadow.camera.right = 3.6;
  key.shadow.camera.top = 2.8;
  key.shadow.camera.bottom = -2.8;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 16;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.004;
  key.shadow.radius = 2.5;
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key, key.target);
  const rim = new DirectionalLight(new Color(0.75, 0.82, 1), 1.3);
  rim.position.set(-4, 3, -5);
  scene.add(rim);

  // ---- time
  const state = { frame: 0, pause: false, ms: 0 };
  const who = { time: 0, tau: threads.period, x: 0, cam: 0, margin: 0, pos: { y: 0 }, step: (dt: number) => step(dt) };
  let camX = 0;
  const step = (dt = 1 / 60) => {
    if (dt <= 0) return;
    who.time += dt;
    who.tau += dt;
    // the next of her comes in when the last is long gone
    const again = who.tau >= threads.period;
    if (again) who.tau = 0;
    const walked = ((who.tau * threads.slow) / clip.duration) * cycle;
    const speed = (threads.slow / clip.duration) * cycle;
    who.x = threads.enter + walked;
    if (again) who.cam = who.x - 0.6;
    else who.cam += speed * dt * (1 - Math.min(1, Math.max(0, (who.tau - threads.last - 3) / 3.5)) ** 2);
    holder.position.x = who.x;
    pose(walked / cycle);
    boneBuf.value.needsUpdate = true;
    uReset.value = again ? 1 : 0;
    uTau.value = who.tau;
    uClock.value = who.time;
    uDt.value = dt;
    uFirst.value = threads.first;
    uLast.value = threads.last;
    uPeel.value = threads.peel;
    uWind.value = threads.wind;
    uGust.value = threads.gust;
    uDragK.value = 1 - Math.exp(-threads.drag * dt);
    uSag.value = threads.sag;
    uFall.value = threads.fall;
    uCarry.value = threads.carry;
    uPull.value = threads.pull;
    uSpeed.value = speed;
    uReach.value = L * Math.max(1, 1.9 / threads.peel);
    uWound.value = threads.wound;
    uHold.value = threads.hold;
    uFade.value = threads.fade;
    uRad.value = threads.radius;
    renderer.compute(sim);
  };
  const frame = (dt = 1 / 60) => {
    const t0 = performance.now();
    step(dt);
    // the eye goes with her, and stops when she is gone to watch what she left come down (when the next comes there
    // is nothing left in the picture to show the jump back)
    const dx = who.cam - camX;
    camX = who.cam;
    camera.position.x += dx;
    controls.target.x += dx;
    controls.update();
    key.target.position.set(camX - 0.7, 0.9, 0);
    key.position.copy(key.target.position).add(keyDir);
    for (const m of skins) m.visible = threads.body;
    uColor.value.copy(look.color);
    uDeep.value = look.deep;
    // (three redraws a shadow map once per animation tick of its own: stepped by hand, tick it)
    if (state.pause) (renderer as any)._nodes?.nodeFrame?.update();
    renderer.render(scene, camera);
    state.ms = performance.now() - t0;
    state.frame++;
  };
  if (note) note.remove();

  const gui = new GUI({ title: "threads" });
  gui.add(state, "pause");
  gui.add(threads, "slow", 0.05, 1.2, 0.01).name("her walk, x its speed");
  gui.add(threads, "period", 8, 60, 0.1).name("s between her and the next");
  gui.add(threads, "wound", 0, 8, 0.1).name("wound on in, s");
  gui.add(threads, "first", 0, 20, 0.1).name("first threads let go, s");
  gui.add(threads, "last", 2, 40, 0.1).name("last, s");
  gui.add(threads, "peel", 0.2, 4, 0.01).name("come off, x her speed");
  gui.add(threads, "carry", 0, 1, 0.01).name("of her speed kept");
  gui.add(threads, "drag", 0.5, 40, 0.1).name("come to rest, 1/s");
  gui.add(threads, "gust", 0, 0.2, 0.001).name("drift, m/s");
  gui.add(threads, "wind", 0, 1, 0.01).name("air past her, m/s");
  gui.add(threads, "sag", 0, 0.2, 0.001).name("held threads sink, m/s");
  gui.add(threads, "fall", 0, 0.5, 0.001).name("free threads sink, m/s");
  gui.add(threads, "pull", 0, 1, 0.01).name("she draws them after her");
  gui.add(threads, "hold", 0, 20, 0.1).name("s a free thread stays");
  gui.add(threads, "fade", 0.1, 12, 0.1).name("s it takes to go");
  gui.add(threads, "radius", 0.001, 0.008, 0.0001).name("thread radius, m");
  gui.add(look, "deep", 0, 1, 0.01).name("dark inside her");
  gui.add(key, "intensity", 0, 8, 0.01).name("key light");
  gui.add(hemi, "intensity", 0, 2, 0.01).name("fill");
  gui.add(rim, "intensity", 0, 4, 0.01).name("rim");
  gui.add(threads, "body").name("the figure under them");
  if (query.has("clean")) gui.hide();
  const stats = new Stats();
  if (!query.has("clean")) document.body.appendChild(stats.dom);

  Object.assign(window, { __dissolve: { state, frame, creature: who, renderer, camera, controls, scene, threads, key, holder, tubes, look } });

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
