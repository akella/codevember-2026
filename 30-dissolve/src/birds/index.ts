// Dissolve: birds. A black figure walks across white paper. From the back of her head forward she comes apart into
// crumbs, and the crumbs are birds: small and folded as they leave her, opening as they go, flying off in one band
// that turns over like a ribbon, to a bare tree, where each takes a place of its own on a branch and folds up. When
// she is all birds the tree is in leaf with them. Then the same the other way: they leave the tree in a ribbon and
// close into a walker who comes in from the right, and is whole as she passes under it.
//
// Nothing is simulated or remembered. A bird has two times of its own (when it is on her, when it leaves her) set by
// where on her it belongs; where it is follows from the time alone: its place on her skin at that moment of her
// walk, its place across the ribbon, its place on the tree, and a share of each. Her skin is drawn where the front
// has not yet come (or has come back), a crumb of it at a time. Flat black on paper: a bird inside her outline
// cannot be seen, so nothing has to match. It loops exactly.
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
  DoubleSide,
  Fog,
  Group,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RenderPipeline,
  Scene,
  SkinnedMesh,
  Sphere,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { Soup } from "../threads/soup.ts";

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
  varying,
  mix,
  smoothstep,
  normalize,
  cross,
  max,
  select,
  floor,
  fract,
  sin,
  cos,
  pow,
  length,
  hash,
  mx_noise_float,
} = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? +query.get(k)! : d);
const birds = {
  count: num("count", 900), // birds
  size: num("size", 0.28), // a bird's wings from tip to tip, m
  frames: num("frames", 96), // moments of a stride kept
  strides: num("strides", 10), // a round
  treeAt: num("treeAt", 4.2), // she passes the tree this many strides in
  form: num("form", 2), // strides she takes to gather, before the tree
  melt: num("melt", 2), // strides she takes to go, after it
  slow: 0.3, // the walk, against its own speed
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
  renderer.toneMapping = NoToneMapping;
  await renderer.init();

  const look = {
    paper: new Color(0.925, 0.915, 0.89),
    ink: new Color(0.03, 0.03, 0.035),
    far: 30, // ink is lost to the paper by here, m
    grain: 0.05,
    edge: 0.22, // the corners of the paper, darker
    beats: 3.2, // wing beats a second, of her own time
    swing: 0.95, // how far a wing beats, radians
    lag: 1.5, // how far the tip is behind the shoulder, radians
    flex: 0.5, // how much a wing gives on the way up
    glide: 0.6, // how much of the time it only glides
    shard: 0.3, // a bird as it leaves her, against one in flight
    stir: 4, // times in a round a bird on the tree opens its wings
  };
  const scene = new Scene();
  scene.background = look.paper;
  const fog = new Fog(look.paper, 12.5, look.far);
  scene.fog = fog;
  const camera = new PerspectiveCamera(22, width / height, 0.5, 120);
  camera.position.set(0, 2.1, 11.6);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 2.1, 0);
  controls.enableDamping = true;
  controls.update();
  const uInk = uniform(look.ink);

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

  // ---- her way: across the picture from right to left, under the tree at stride ST
  const U = Math.max(6, Math.round(birds.strides));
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

  // ---- the order she goes in: from the back of her head forward and down. A number for every vertex, 0 the first
  // to go, from where it is on average over a stride (so that a swinging hand goes with the hip beside it)
  const vm = new Float32Array(NV);
  {
    const mean = new Float32Array(NV * 3);
    const K = 8;
    for (let k = 0; k < K; k++) {
      stand(k / K);
      let v0 = 0;
      skins.forEach((m, mi) => {
        const n = m.geometry.attributes.position.count;
        for (let i = 0; i < n; i++) {
          skinned(m, mi, i, _v);
          mean[(v0 + i) * 3] += _v.x / K;
          mean[(v0 + i) * 3 + 1] += _v.y / K;
          mean[(v0 + i) * 3 + 2] += _v.z / K;
        }
        v0 += n;
      });
    }
    let lo = 1e9,
      hi = -1e9;
    for (let v = 0; v < NV; v++) {
      vm[v] = mean[v * 3] * 2.4 + (mean[v * 3 + 1] - 0.9) * 0.42;
      lo = Math.min(lo, vm[v]);
      hi = Math.max(hi, vm[v]);
    }
    for (let v = 0; v < NV; v++) vm[v] = 1 - (vm[v] - lo) / (hi - lo);
    let v0 = 0;
    for (const m of skins) {
      const n = m.geometry.attributes.position.count;
      m.geometry.setAttribute("melt", new BufferAttribute(vm.slice(v0, v0 + n), 1));
      v0 += n;
    }
  }
  stand(0);
  const bind0 = boneM.slice();

  // ---- when
  const ST = birds.treeAt,
    FS = Math.max(0.5, birds.form),
    DS = Math.max(0.5, birds.melt),
    F0 = ST - 0.45 - FS, // the first of her is there
    D0 = ST + 0.15, // the first of her goes
    HALF = ST - 0.15; // she is whole
  const TX = 0.3, // the tree
    TZ = -0.4;
  const WALK = TX + 0.2 + cycle * ST; // where she would be at stride 0
  const herAt = (s: number) => WALK - cycle * s;
  const uS = uniform(0),
    uRag = uniform(0.34), // how ragged the front is, strides
    uWobble = uniform(0.3),
    uCrumb = uniform(34); // crumbs to a metre

  // ---- her skin: ink, where the front has not come
  let ext = 0;
  for (const m of skins) {
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox!;
    ext = Math.max(ext, b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
  }
  const unitG = 1.72 / ext; // (about: metres to one of her own units)
  const figMat = new MeshBasicNodeMaterial({ side: DoubleSide });
  {
    const m = varying(attribute("melt", "float"));
    const pg = varying(positionGeometry).mul(unitG);
    const cellOf = (k: any) => {
      const q = pg.mul(k);
      const c = floor(vec3(q.x.add(q.y.mul(0.5)), q.y.mul(0.87).add(q.z.mul(0.3)), q.z.add(q.x.mul(0.4))));
      return hash(c.x.add(c.y.mul(57.3)).add(c.z.mul(113.7)).add(1000));
    };
    const jit = cellOf(uCrumb)
      .sub(0.5)
      .mul(uRag)
      .add(cellOf(uCrumb.mul(0.31)).sub(0.5).mul(uRag).mul(0.6))
      .add(mx_noise_float(pg.mul(5)).mul(uWobble));
    const gone = m.mul(DS).add(D0).add(jit);
    const back = m.oneMinus().mul(FS).add(F0).sub(jit);
    figMat.colorNode = vec4(uInk, 1);
    figMat.opacityNode = T.step(back, uS).mul(T.step(uS, gone));
    figMat.alphaTest = 0.5;
  }
  for (const m of skins) m.material = figMat;
  model.traverse((o: Object3D) => {
    const m = o as SkinnedMesh;
    if (m.isSkinnedMesh && !skins.includes(m)) m.visible = false;
  });

  // ---- the tree: bare, grown by a rule (a branch bends a little, ends in two or three shorter ones), a little
  // flatter toward the eye than across; and along its thinner branches, places to sit
  type Seg = { a: Vector3; b: Vector3; ra: number; rb: number; depth: number };
  const segs: Seg[] = [];
  {
    const r = mulberry32(num("tree", 7));
    const any = () => new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(2);
    const grow = (p: Vector3, d: Vector3, len: number, rad: number, depth: number) => {
      const q = p.clone(),
        dir = d.clone();
      const pieces = 3;
      for (let k = 0; k < pieces; k++) {
        dir
          .addScaledVector(any(), 0.14)
          .add(_v.set(0, depth ? 0.05 : 0, 0))
          .normalize();
        const n = q.clone().addScaledVector(dir, len / pieces);
        const r0 = rad * (1 - (0.34 * k) / pieces),
          r1 = rad * (1 - (0.34 * (k + 1)) / pieces);
        segs.push({ a: q.clone(), b: n, ra: r0, rb: r1, depth });
        q.copy(n);
      }
      if (depth >= 7 || len < 0.13) return;
      const kids = depth < 1 ? 3 : r() < 0.38 ? 3 : 2;
      const side = _s.copy(dir).cross(any()).normalize().clone();
      const turn0 = r() * 6.28;
      for (let k = 0; k < kids; k++) {
        const lean = k === 0 && depth > 0 ? 0.18 + 0.2 * r() : 0.42 + 0.4 * r();
        const cd = dir
          .clone()
          .applyAxisAngle(side, lean)
          .applyAxisAngle(dir, turn0 + (k / kids) * 6.28 + (r() - 0.5));
        cd.z *= 0.62;
        cd.y += 0.12;
        cd.normalize();
        grow(q, cd, len * (0.66 + 0.14 * r()), rad * 0.66 * (k === 0 ? 0.95 : 0.8), depth + 1);
      }
    };
    grow(new Vector3(TX, 0, TZ), new Vector3(0.03, 1, 0), 1.45, 0.12, 0);
    // (as tall as the picture has room for)
    let top = 0;
    for (const s of segs) top = Math.max(top, s.b.y);
    const k = 4.1 / top;
    for (const s of segs) {
      for (const p of [s.a, s.b]) {
        p.x = TX + (p.x - TX) * k;
        p.y *= k;
        p.z = TZ + (p.z - TZ) * k;
      }
      s.ra *= k;
      s.rb *= k;
    }
  }
  const crown = new Vector3();
  {
    let n = 0;
    for (const s of segs) if (s.depth >= 3) (crown.add(s.b), n++);
    crown.multiplyScalar(1 / n);
  }
  {
    const P: number[] = [],
      I: number[] = [];
    const SIDES = 5;
    const ax = new Vector3(),
      e1 = new Vector3(),
      e2 = new Vector3();
    for (const s of segs) {
      ax.copy(s.b).sub(s.a).normalize();
      e1.set(0.31, 0.2, 0.93).cross(ax).normalize();
      e2.copy(ax).cross(e1);
      const v0 = P.length / 3;
      for (const [p, rad] of [
        [s.a, s.ra],
        [s.b, s.rb],
      ] as [Vector3, number][])
        for (let k = 0; k < SIDES; k++) {
          const t = (k / SIDES) * 6.2832;
          P.push(p.x + (e1.x * Math.cos(t) + e2.x * Math.sin(t)) * rad, p.y + (e1.y * Math.cos(t) + e2.y * Math.sin(t)) * rad, p.z + (e1.z * Math.cos(t) + e2.z * Math.sin(t)) * rad);
        }
      for (let k = 0; k < SIDES; k++) {
        const a = v0 + k,
          b = v0 + ((k + 1) % SIDES);
        I.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(P), 3));
    g.setIndex(I);
    const treeMat = new MeshBasicNodeMaterial({ side: DoubleSide });
    treeMat.colorNode = vec4(uInk, 1);
    scene.add(new Mesh(g, treeMat));
    // the ground: a line
    const line = new Mesh(new PlaneGeometry(80, 0.012), treeMat);
    line.position.set(0, -0.004, TZ + 0.2);
    scene.add(line);
  }
  const N = Math.max(1, birds.count | 0);
  const seats: number[] = []; // x, y, z of each
  {
    const r = mulberry32(51);
    const all: number[] = [];
    for (const s of segs) {
      if (s.depth < 3) continue;
      const len = s.a.distanceTo(s.b);
      for (let d = r() * 0.1; d < len; d += 0.085 + 0.07 * r()) {
        const t = d / len;
        all.push(s.a.x + (s.b.x - s.a.x) * t, s.a.y + (s.b.y - s.a.y) * t + s.ra + 0.02, s.a.z + (s.b.z - s.a.z) * t);
      }
    }
    // (any of them, no two nearer than a bird is wide when it sits)
    const order = Array.from({ length: all.length / 3 }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const near = birds.size * 0.2;
    for (const o of order) {
      if (seats.length / 3 >= N) break;
      const x = all[o * 3],
        y = all[o * 3 + 1],
        z = all[o * 3 + 2];
      let free = true;
      for (let k = 0; k < seats.length && free; k += 3) if ((seats[k] - x) ** 2 + (seats[k + 1] - y) ** 2 + (seats[k + 2] - z) ** 2 < near * near) free = false;
      if (free) seats.push(x, y, z);
    }
    for (let k = 0; seats.length / 3 < N; k++) seats.push(all[order[k % order.length] * 3], all[order[k % order.length] * 3 + 1], all[order[k % order.length] * 3 + 2]);
  }

  // ---- the birds: each belongs to a place on her skin (bound to the bones that place hangs on, in the frame those
  // bones share as she stood), and has its times from the order that place goes in
  const rest = new Float32Array(N * 4), // the place; when it leaves her
    when = new Float32Array(N * 4), // when it is on her; which way it faces on the tree
    skinW = new Float32Array(N * 4), // its four bones, each with its weight in the fraction
    seat = new Float32Array(N * 4), // its place on the tree
    kind = new Float32Array(N * 4); // its size, three numbers of its own
  {
    const r = mulberry32(99);
    const wj = new Map<number, number>();
    const top: [number, number][] = [];
    const M = new Matrix4(),
      B = new Matrix4();
    const e = M.elements;
    const p = [0, 0, 0],
      n = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      soup.sample(r(), r(), r(), p, n);
      const tri = soup.tri,
        bw = [soup.u, soup.v, soup.w];
      let m = 0;
      wj.clear();
      for (let q = 0; q < 3; q++) {
        const v = soup.I[tri + q];
        m += vm[v] * bw[q];
        for (let k = 0; k < 4; k++) if (vw[v * 4 + k] > 0) wj.set(vj[v * 4 + k], (wj.get(vj[v * 4 + k]) ?? 0) + vw[v * 4 + k] * bw[q]);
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
      const jit = (r() - 0.5) * 0.3;
      const a = Math.max(HALF + 0.03, D0 + DS * m + jit),
        c = Math.min(HALF - 0.03, F0 + FS * (1 - m) - jit);
      _v.set(p[0], p[1], p[2]).applyMatrix4(M);
      rest.set([_v.x, _v.y, _v.z, a], i * 4);
      when.set([c, r() < 0.5 ? -1 : 1, 0, 0], i * 4);
      seat.set([seats[i * 3], seats[i * 3 + 1], seats[i * 3 + 2], 0], i * 4);
      kind.set([birds.size * (0.55 + 1.0 * r() ** 2.2), r(), r(), r()], i * 4);
    }
  }

  // ---- a stride of her walk, kept: every bone at F moments of it
  const F = birds.frames;
  const bake = new Float32Array(F * NB * 16);
  for (let f = 0; f < F; f++) {
    stand(f / F);
    bake.set(boneM, f * NB * 16);
  }
  stand(0);
  console.log(`dissolve birds: ${N} birds, a tree of ${segs.length} pieces, ${NB} bones at ${F} moments, a stride of ${cycle.toFixed(2)} m, a round of ${U} strides`);

  // ---- the birds on the GPU. s: strides into the round
  const restBuf = instancedArray(rest, "vec4"),
    whenBuf = instancedArray(when, "vec4"),
    skinBuf = instancedArray(skinW, "vec4"),
    seatBuf = instancedArray(seat, "vec4"),
    bakeBuf = instancedArray(bake, "vec4"),
    kindBuf = instancedArray(kind, "vec4"),
    posBuf = instancedArray(N, "vec4"), // where it is; how grown
    fwdBuf = instancedArray(N, "vec4"), // its head's way; how far it is in flight
    upBuf = instancedArray(N, "vec4"); // its back's way; how folded its wings
  const uWalk = uniform(WALK),
    uCycle = uniform(cycle),
    uHalf = uniform(HALF),
    uCrown = uniform(crown),
    uFlyT = uniform(1.45), // strides from her to the tree
    uArch = uniform(0.9), // how high the ribbon goes over the straight way, m
    uBand = uniform(1.5), // how wide it is, m
    uThick = uniform(0.22), // and how thick
    uTwist = uniform(5.2), // how far it turns over along its length, radians
    uTurn = uniform(0.7), // and as time goes, radians a stride
    uSway = uniform(0.7), // how far it swings toward the eye and away, m
    uDeep = uniform(1.6), // how far birds stray toward the eye and away, m
    uFan = uniform(0.65), // how soon the ribbon opens over the tree
    uShard = uniform(look.shard);
  const boneAt = (f: any, x: any) => {
    const j = f
      .mul(NB)
      .add(int(floor(x)))
      .mul(4);
    return mat4(bakeBuf.element(j), bakeBuf.element(j.add(1)), bakeBuf.element(j.add(2)), bakeBuf.element(j.add(3)));
  };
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
  // where a bird is at s. After she is whole: time since it left her; before: time until it is on her, and the same
  // way flown the other way round
  const whereAt = (idx: any, s: any, h: any[]) => {
    const a = restBuf.element(idx).w,
      c = whenBuf.element(idx).x;
    const tau = max(select(s.greaterThan(uHalf), s.sub(a), c.sub(s)), 0);
    const herX = uWalk.sub(uCycle.mul(s));
    const w = skinBuf.element(idx);
    const weight = max(fract(w.x).add(fract(w.y)).add(fract(w.z)).add(fract(w.w)), 1e-4);
    const q = vec4(restBuf.element(idx).xyz, 1);
    const [f0, f1, k] = moment(s);
    const on = mix(skinAt(idx, q, f0), skinAt(idx, q, f1), k)
      .div(weight)
      .add(vec3(herX, 0, 0));
    const t = T.saturate(tau.div(uFlyT.mul(h[0].mul(0.3).add(0.85)))).toVar();
    const te = pow(t.oneMinus(), 1.12).oneMinus().toVar(); // (a little quicker off her than onto the branch)
    const hump = te.mul(te.oneMinus()).mul(4).toVar();
    // the ribbon: a band from her to the crown, arched, swinging, turning over along its length
    const H = vec3(herX.add(0.1), 1.3, 0);
    const HC = mix(uCrown, seatBuf.element(idx).xyz, uFan).sub(H); // (toward the crown, and already toward its own place in it)
    const Tn = normalize(HC);
    const e1 = normalize(cross(vec3(0, 0, 1), Tn));
    const e2 = cross(Tn, e1);
    const psi = te.mul(uTwist).add(s.mul(uTurn));
    const across = h[1]
      .sub(0.5)
      .mul(uBand)
      .mul(mix(0.25, 1, smoothstep(0, 0.4, te)));
    const thick = h[2].sub(0.5).mul(uThick);
    const off = e1
      .mul(cos(psi))
      .add(e2.mul(sin(psi)))
      .mul(across)
      .add(
        e2
          .mul(cos(psi))
          .sub(e1.mul(sin(psi)))
          .mul(thick),
      );
    const wave = e1
      .mul(sin(te.mul(9.4).sub(s.mul(1.7))))
      .mul(0.2)
      .add(vec3(0, 0, sin(te.mul(6.28).add(s.mul(0.9))).mul(uSway)))
      .add(vec3(0, uArch, h[3].sub(0.5).mul(uDeep)))
      .mul(hump);
    const ribbon = H.add(HC.mul(te)).add(wave).add(off);
    const lift = smoothstep(0, 0.22, t);
    const settle = smoothstep(0.62, 1, t);
    const flit = vec3(sin(s.mul(h[3].mul(5).add(9)).add(h[4].mul(50))), sin(s.mul(h[4].mul(5).add(11)).add(h[5].mul(50))), sin(s.mul(h[5].mul(5).add(7)).add(h[1].mul(50))));
    const p = mix(mix(on, ribbon, lift), seatBuf.element(idx).xyz, settle).add(flit.mul(0.035).mul(lift).mul(settle.oneMinus()));
    return { p, t, lift, settle };
  };
  const sim = Fn(() => {
    const i = int(instanceIndex);
    const u = float(instanceIndex);
    const h = [hash(u), hash(u.add(0.5 * N + 7)), hash(u.mul(3).add(11)), hash(u.mul(5).add(13)), hash(u.mul(7).add(17)), hash(u.mul(11).add(19))].map((x: any) => x.toVar());
    const W = whereAt(i, uS, h);
    const p = W.p.toVar();
    const t = W.t.toVar(),
      settle = W.settle.toVar();
    const going = whereAt(i, uS.add(0.03), h).p.sub(p);
    const way = normalize(going.add(vec3(1e-6, 0, 0)));
    const facing = whenBuf.element(i).y;
    // on the tree: upright, facing one way or the other along the picture
    const perch = normalize(vec3(facing.mul(0.42), 0.9, h[3].sub(0.5).mul(0.3)));
    const perchBack = normalize(vec3(facing.mul(-0.9), 0.42, 0));
    const fwd = normalize(mix(way, perch, settle));
    const up = normalize(mix(normalize(vec3(0, 1, 0).add(way.mul(0.25))), perchBack, settle));
    const grown = smoothstep(0, 0.05, t).mul(mix(uShard, float(1), smoothstep(0.04, 0.45, t)));
    const folded = max(smoothstep(0.03, 0.3, t).oneMinus(), settle);
    posBuf.element(i).assign(vec4(p, grown));
    fwdBuf.element(i).assign(vec4(fwd, W.lift.mul(settle.oneMinus())));
    upBuf.element(i).assign(vec4(up, folded));
  })().compute(N);

  // ---- a bird: a body, a tail, and two wings that are strips from shoulder to tip, bent where they are drawn
  const geo = new BufferGeometry();
  {
    const P: number[] = [],
      W: number[] = [],
      I: number[] = [];
    const NU = 9;
    const lead = (u: number) => 0.085 + 0.06 * Math.sin(2.4 * u) - 0.23 * u * u;
    const chord = (u: number) => 0.2 * (1 - u ** 2.6) * (0.72 + 0.28 * (1 - u));
    for (const side of [-1, 1]) {
      const v0 = P.length / 3;
      for (let k = 0; k < NU; k++) {
        const u = k / (NU - 1);
        P.push(0, 0, lead(u), 0, 0, lead(u) - chord(u));
        W.push(1, side, u, 1, side, u);
      }
      for (let k = 0; k < NU - 1; k++) {
        const a = v0 + k * 2;
        I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    // the body: a spindle, beak to tail
    const RINGS = 8,
      SEG = 6;
    const v0 = P.length / 3;
    for (let j = 0; j < RINGS; j++) {
      const k = j / (RINGS - 1);
      const z = -0.17 + 0.39 * k;
      const rad = 0.052 * Math.sin(Math.PI * Math.min(1, k * 1.02)) ** 0.75 * (1 - 0.3 * k) + (k > 0.72 && k < 0.95 ? 0.012 : 0);
      for (let q = 0; q < SEG; q++) {
        const t = (q / SEG) * 6.2832;
        P.push(Math.cos(t) * rad, Math.sin(t) * rad * 0.9, z);
        W.push(0, 0, 0);
      }
    }
    for (let j = 0; j < RINGS - 1; j++)
      for (let q = 0; q < SEG; q++) {
        const a = v0 + j * SEG + q,
          b = v0 + j * SEG + ((q + 1) % SEG);
        I.push(a, a + SEG, b, b, a + SEG, b + SEG);
      }
    // the tail: a fan, notched
    const t0 = P.length / 3;
    P.push(0, 0, -0.1, -0.075, 0, -0.33, 0, 0, -0.28, 0.075, 0, -0.33);
    W.push(2, 0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0);
    I.push(t0, t0 + 1, t0 + 2, t0, t0 + 2, t0 + 3);
    geo.setAttribute("position", new BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute("wing", new BufferAttribute(new Float32Array(W), 3));
    geo.setIndex(I);
    geo.boundingSphere = new Sphere(new Vector3(), 200);
  }
  const uBeats = uniform(1), // whole wing beats in a round
    uSwing = uniform(look.swing),
    uLag = uniform(look.lag),
    uFlex = uniform(look.flex),
    uGlide = uniform(look.glide),
    uStir = uniform(look.stir);
  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  {
    const P = posBuf.element(instanceIndex),
      Fw = fwdBuf.element(instanceIndex),
      Up = upBuf.element(instanceIndex),
      Kd = kindBuf.element(instanceIndex);
    const w = attribute("wing", "vec3");
    const part = w.x,
      side = w.y,
      u = w.z;
    const fly = Fw.w;
    const turns = (n: any, at: number) =>
      Kd.y
        .mul(at)
        .add(floor(n).mul(uS).div(U))
        .mul(2 * Math.PI);
    const beat = turns(uBeats.mul(Kd.w.mul(0.3).add(0.85)), 7);
    // (some of the time it only glides, wings a little up)
    const flapping = mix(float(1), smoothstep(-0.25, 0.35, sin(turns(uBeats.mul(Kd.z.mul(0.08).add(0.1)), 3.3))), uGlide);
    // (on the tree, now and then, it opens its wings and shuts them)
    const stir = pow(max(sin(turns(uStir.mul(Kd.z.mul(0.8).add(0.6)), 11.3)), 0), 16)
      .mul(fly.oneMinus())
      .mul(smoothstep(0.9, 1, P.w));
    const fold = Up.w.mul(stir.mul(0.55).oneMinus());
    const open = fold.oneMinus();
    const th = sin(beat.sub(uLag.mul(u)))
      .mul(uSwing)
      .mul(mix(0.15, 1, flapping))
      .mul(u.mul(0.7).add(0.3))
      .add(0.12)
      .mul(open)
      .add(stir.mul(0.5));
    const rising = max(cos(beat.sub(uLag.mul(u).mul(0.5))), 0)
      .mul(open)
      .mul(fly)
      .mul(flapping);
    const span = u.mul(0.5).mul(uFlex.mul(0.4).mul(rising).mul(u).oneMinus()).mul(fold.mul(0.86).oneMinus());
    const wingAt = vec3(side.mul(span.mul(cos(th)).add(0.035)), span.mul(sin(th)).add(0.012), positionGeometry.z.sub(u.mul(u).mul(0.16).mul(uFlex).mul(rising)).sub(u.mul(0.34).mul(fold)));
    const bob = sin(beat).mul(-0.03).mul(fly).mul(flapping);
    const local = select(part.greaterThan(0.5).and(part.lessThan(1.5)), wingAt, positionGeometry).add(vec3(0, bob, 0));
    const right = normalize(cross(Up.xyz, Fw.xyz));
    const up2 = cross(Fw.xyz, right);
    mat.positionNode = P.xyz.add(right.mul(local.x).add(up2.mul(local.y)).add(Fw.xyz.mul(local.z)).mul(Kd.x).mul(P.w));
    mat.colorNode = vec4(uInk, 1);
  }
  const flock = new Mesh(geo, mat);
  (flock as any).count = N;
  flock.frustumCulled = false;
  scene.add(flock);

  // ---- the picture: paper, darker at the corners, with a grain
  const uGrain = uniform(look.grain),
    uEdge = uniform(look.edge);
  const scenePass = T.pass(scene, camera);
  const pipe = new RenderPipeline(renderer);
  {
    const col = scenePass.getTextureNode();
    const d = length(T.screenUV.sub(0.5).mul(vec2(1, 0.85)));
    const xy = T.screenCoordinate.xy;
    const grain = mx_noise_float(vec3(xy.mul(0.9), 0.5))
      .mul(0.6)
      .add(mx_noise_float(vec3(xy.mul(0.13), 3.5)).mul(0.4));
    pipe.outputNode = vec4(col.rgb.mul(smoothstep(0.3, 0.85, d).mul(uEdge).oneMinus()).add(grain.mul(uGrain)), 1);
  }

  // ---- time
  const state = { frame: 0, pause: false, ms: 0 };
  const who = { time: 0, tau: num("at", 0) * U, margin: 0, pos: { y: 0 }, whole: U, step: (dt: number) => step(dt) };
  const step = (dt = 1 / 60) => {
    if (dt <= 0) return;
    who.time += dt;
    who.tau = (who.tau + (dt * birds.slow) / clip.duration) % U;
    uS.value = who.tau;
    uBeats.value = Math.round(look.beats * U * clip.duration);
    renderer.compute(sim);
  };
  const frame = (dt = 1 / 60) => {
    const t0 = performance.now();
    step(dt);
    controls.update();
    const s = who.tau;
    // (her skin is drawn only while some of it is there)
    holder.visible = s > F0 - 0.6 && s < D0 + DS + 0.6;
    if (holder.visible) {
      holder.position.x = herAt(s);
      stand(s);
    }
    uSwing.value = look.swing;
    uLag.value = look.lag;
    uFlex.value = look.flex;
    uGlide.value = look.glide;
    uStir.value = look.stir;
    uShard.value = look.shard;
    uGrain.value = look.grain;
    uEdge.value = look.edge;
    fog.far = look.far;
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
  const gui = new GUI({ title: "birds" });
  gui.add(state, "pause");
  gui.add(birds, "slow", 0.02, 1.5, 0.01).name("time, x its speed");
  gui.add(look, "beats", 0.5, 12, 0.1).name("wing beats a second");
  gui.add(look, "swing", 0, 1.6, 0.01).name("how far a wing beats");
  gui.add(look, "lag", 0, 4, 0.01).name("the tip follows the shoulder");
  gui.add(look, "flex", 0, 1.5, 0.01).name("a wing gives on the way up");
  gui.add(look, "glide", 0, 1, 0.01).name("how much it glides");
  gui.add(look, "shard", 0.05, 1, 0.01).name("a bird as it leaves her");
  gui.add(look, "stir", 0, 20, 1).name("on the tree it opens its wings, times a round");
  const way = gui.addFolder("the ribbon");
  way.add(uFlyT, "value", 0.4, 5, 0.01).name("strides from her to the tree");
  way.add(uBand, "value", 0.1, 4, 0.01).name("how wide, m");
  way.add(uFan, "value", 0, 1, 0.01).name("opens over the tree");
  way.add(uThick, "value", 0, 1.5, 0.01).name("how thick, m");
  way.add(uTwist, "value", 0, 20, 0.01).name("turns over along its length");
  way.add(uTurn, "value", -4, 4, 0.01).name("and as time goes");
  way.add(uArch, "value", -1, 3, 0.01).name("how high it goes, m");
  way.add(uSway, "value", 0, 3, 0.01).name("swings toward the eye, m");
  way.add(uDeep, "value", 0, 6, 0.01).name("birds stray toward the eye, m");
  const edge = gui.addFolder("where she comes apart");
  edge.add(uRag, "value", 0, 1.5, 0.01).name("how ragged, strides");
  edge.add(uWobble, "value", 0, 1.5, 0.01).name("how uneven");
  edge.add(uCrumb, "value", 6, 120, 0.1).name("crumbs to a metre");
  gui.addColor(look, "paper").name("paper");
  gui.addColor(look, "ink").name("ink");
  gui.add(look, "far", 14, 120, 0.1).name("ink fades by, m");
  gui.add(look, "grain", 0, 0.3, 0.001).name("grain");
  gui.add(look, "edge", 0, 1, 0.01).name("corners");
  const cut = gui.addFolder("who, where, when (opens the page again)");
  cut.add(birds, "count", 50, 6000, 1).name("birds").onFinishChange(again("count"));
  cut.add(birds, "size", 0.08, 1, 0.01).name("a bird, tip to tip, m").onFinishChange(again("size"));
  cut.add(birds, "strides", 6, 30, 1).name("strides in a round").onFinishChange(again("strides"));
  cut.add(birds, "treeAt", 2, 20, 0.1).name("she passes the tree at").onFinishChange(again("treeAt"));
  cut.add(birds, "form", 0.5, 6, 0.1).name("she gathers for, strides").onFinishChange(again("form"));
  cut.add(birds, "melt", 0.5, 6, 0.1).name("she goes for, strides").onFinishChange(again("melt"));
  cut.close();
  if (query.has("clean")) gui.hide();
  const stats = new Stats();
  if (!query.has("clean")) document.body.appendChild(stats.dom);

  Object.assign(window, { __dissolve: { state, frame, creature: who, renderer, camera, controls, scene, birds, look, flock, holder } });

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
