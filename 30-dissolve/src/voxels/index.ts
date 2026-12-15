// Dissolve: voxels. A woman made of small cubes on a lattice walks in slow motion through the dark and leaves herself
// behind, cube by cube: whatever part of her surface is, at that moment, turned away from where she is going lets go
// and stays in the air where it was. Walking straight that is her back; when she turns round as she goes, it is her
// side, then her face. Behind her, in her footsteps, walks another who cannot be seen, doing what she did where she
// did it, and so arrives at every cube with the very place it left: it is taken up again. The first cubes she lost
// are the first the other gathers. When she has lost the last, the other has them all, is her, and begins to lose them.
//
// Every cube is one cube: she is cut into lattice cells, a few deep, and there are no others. Nothing is simulated
// or remembered. Her round (every bone at a few hundred moments) is kept, and so is the moment each cube lets go;
// where a cube is then follows from the time alone (see the cubes' clock below). So it loops exactly.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import * as TSL from "three/tsl";
import {
  AdditiveBlending,
  AnimationMixer,
  Bone,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Fog,
  Group,
  HemisphereLight,
  LineBasicNodeMaterial,
  LineSegments,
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
  Scene,
  SkinnedMesh,
  Sprite,
  SpriteMaterial,
  Sphere,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { Soup } from "../threads/soup.ts";

const T: any = TSL;
const {
  Fn,
  If,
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
  normalLocal,
  positionGeometry,
  normalGeometry,
  positionWorld,
  varying,
  mix,
  smoothstep,
  normalize,
  max,
  min,
  abs,
  sign,
  select,
  floor,
  fract,
  fwidth,
  exp,
  pow,
  length,
  mx_noise_vec3,
} = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? +query.get(k)! : d);

const voxels = {
  cell: num("cell", 0.006), // the lattice, m
  mixed: num("mixed", 2), // how many times a cube inside her may be doubled
  bands: num("bands", 8), // steps from her skin to her middle
  patches: num("patches", 300), // pieces her skin is watched in
  frames: num("frames", 720), // moments of her round kept
  strides: num("strides", 4), // walk cycles she lasts
  behind: num("behind", 1.12), // how far behind her the one who gathers walks, in rounds of hers: past 1, there is a while with no one
  turn: num("turn", 1) > 0, // she turns right round once on the way, still going the same way
  face: -0.2, // a piece trails when its normal against its motion is below this
  onion: num("onion", 0.75), // how strictly she is worn from her skin inward
  ragged: num("ragged", 0.15), // how much a piece's turn is its own
  order: num("order", 1), // 0: every cube lets go in its own time (dust); 1: one after the other along her skin (drawn out)
  smear: 0.6, // strides a cube may stray from its time, with no order
  slow: 0.25, // the walk, against its own speed
  lattice: 1, // how much the cubes keep to the lattice
  scatter: 0.3, // how far a cube in the air strays from its place, in cells
  lines: num("lines", 2400), // hairlines
  follow: 1, // the eye: 0 goes steadily; 1 goes with her, then back along what she left, to the one who comes
  sway: 0.7, // she is kept this far ahead of the middle, and the one who comes this far behind it, m
  wide: 1.5, // how far the eye steps back while no one is there
  swing: 34, // and how far it turns then, degrees, to see what was left from the side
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

  // ---- her round: so many strides, and once in it she turns right round while still going the same way. Facing
  // back she steps backwards, so the steps she takes are fewer by the turn; its length is chosen to lose exactly one
  const U = Math.max(3, Math.round(voxels.strides)); // strides in a round
  const ease = (s: number) => s - Math.sin(2 * Math.PI * s) / (2 * Math.PI);
  let lost = 0;
  for (let i = 0; i < 4000; i++) lost += (1 - Math.cos(2 * Math.PI * ease((i + 0.5) / 4000))) / 4000;
  const TURN = 1 / lost; // strides the turn takes
  const TABLE = 2048;
  const stepsIn = new Float32Array(TABLE + 1); // steps taken by this far into the turn
  for (let i = 0; i < TABLE; i++) stepsIn[i + 1] = stepsIn[i] + (Math.cos(2 * Math.PI * ease((i + 0.5) / TABLE)) * TURN) / TABLE;
  const round = (u: number) => {
    // u: strides of her own time into the round -> [steps taken, how far she has turned]
    const u0 = U * 0.38;
    if (!voxels.turn || u < u0) return [u, 0];
    if (u > u0 + TURN) return [u - 1, 0];
    const s = ((u - u0) / TURN) * TABLE;
    const i = Math.min(TABLE - 1, Math.floor(s));
    return [u0 + stepsIn[i] + (stepsIn[i + 1] - stepsIn[i]) * (s - i), 2 * Math.PI * ease((u - u0) / TURN)];
  };
  // she faces +z as she rests; she is to walk toward -x (to the left of the picture)
  const HEADING = -Math.PI / 2;
  const stand = (u: number) => {
    const [steps, turned] = round(u);
    holder.rotation.y = HEADING + turned;
    pose(steps);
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

  // ---- the cubes: she is cut into the cells of a lattice, all the way through, and every cell is in one cube. There
  // are no others: what she leaves in the air is what she is short of. Under her skin the cells go together in
  // eights, and deeper in eights of those, so she is fine outside and coarse within
  const C = voxels.cell,
    S = Math.max(2, Math.min(16, voxels.bands | 0)),
    LV = Math.max(0, Math.min(2, voxels.mixed | 0));
  const cubePos: number[] = [], // per cube: its middle
    cubeLevel: number[] = [], // how many times its side is doubled
    cubeDepth: number[] = [], // cells under her skin
    cubeSrc: number[] = []; // the place on her skin it hangs on
  const slotTri: number[] = [], // per place on her skin: the triangle, two weights in it, the normal, the cell's middle
    slotUV: number[] = [],
    slotN: number[] = [],
    slotP: number[] = [];
  {
    const lo = [1e9, 1e9, 1e9],
      hi = [-1e9, -1e9, -1e9];
    for (let v = 0; v < sp.length; v += 3)
      for (let q = 0; q < 3; q++) {
        lo[q] = Math.min(lo[q], sp[v + q]);
        hi[q] = Math.max(hi[q], sp[v + q]);
      }
    // (the corner is a multiple of four cells, so that the eights and the eights of eights sit on the lattice)
    const o = lo.map((x) => Math.floor(x / C / 4 - 1) * 4);
    const [GX, GY, GZ] = hi.map((x, q) => Math.ceil((Math.floor(x / C) - o[q] + 5) / 4) * 4);
    const GN = GX * GY * GZ;
    const slot = new Int32Array(GN).fill(-1);
    // her skin, drawn into the cells: every triangle walked finely enough to miss none it passes through
    const P = soup.P,
      I = soup.I,
      VN = soup.N;
    const edge = (a: number, b: number) => Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3,
        b = I[t + 1] * 3,
        c = I[t + 2] * 3;
      const n = Math.max(1, Math.ceil(Math.max(edge(a, b), edge(b, c), edge(c, a)) / (C * 0.4)));
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n - i; j++) {
          const wa = i / n,
            wb = j / n,
            wc = 1 - wa - wb;
          const ix = Math.floor((P[a] * wa + P[b] * wb + P[c] * wc) / C) - o[0],
            iy = Math.floor((P[a + 1] * wa + P[b + 1] * wb + P[c + 1] * wc) / C) - o[1],
            iz = Math.floor((P[a + 2] * wa + P[b + 2] * wb + P[c + 2] * wc) / C) - o[2];
          const g = ix + GX * (iy + GY * iz);
          if (slot[g] >= 0) continue;
          slot[g] = slotTri.length;
          slotTri.push(t);
          slotUV.push(wa, wb);
          let nx = VN[a] * wa + VN[b] * wb + VN[c] * wc,
            ny = VN[a + 1] * wa + VN[b + 1] * wb + VN[c + 1] * wc,
            nz = VN[a + 2] * wa + VN[b + 2] * wb + VN[c + 2] * wc;
          const l = Math.hypot(nx, ny, nz) || 1;
          slotN.push(nx / l, ny / l, nz / l);
          slotP.push((ix + o[0] + 0.5) * C, (iy + o[1] + 0.5) * C, (iz + o[2] + 0.5) * C);
        }
    }
    // the air round her: whatever can be reached from a corner without going through her skin
    const state = new Uint8Array(GN); // 1: air, 2: already in a cube
    const queue = new Int32Array(GN);
    let head = 0,
      tail = 0;
    const air = (h: number) => {
      if (state[h] || slot[h] >= 0) return;
      state[h] = 1;
      queue[tail++] = h;
    };
    air(0);
    const GXY = GX * GY;
    while (head < tail) {
      const g = queue[head++];
      const x = g % GX,
        y = ((g / GX) | 0) % GY,
        z = (g / GXY) | 0;
      if (x > 0) air(g - 1);
      if (x < GX - 1) air(g + 1);
      if (y > 0) air(g - GX);
      if (y < GY - 1) air(g + GX);
      if (z > 0) air(g - GXY);
      if (z < GZ - 1) air(g + GXY);
    }
    // how deep each cell of her is: steps in from the air (by faces, then by faces and corners, turn about, which
    // keeps the depths round), and which place on her skin the way in started from
    const dist = new Uint8Array(GN);
    const srcOf = new Int32Array(GN).fill(-1);
    let front: number[] = [];
    for (let g = 0; g < GN; g++) {
      if (state[g] || slot[g] < 0) continue;
      const x = g % GX,
        y = ((g / GX) | 0) % GY,
        z = (g / GXY) | 0;
      if (x < 1 || y < 1 || z < 1 || x > GX - 2 || y > GY - 2 || z > GZ - 2) continue;
      if (state[g - 1] === 1 || state[g + 1] === 1 || state[g - GX] === 1 || state[g + GX] === 1 || state[g - GXY] === 1 || state[g + GXY] === 1) {
        dist[g] = 1;
        srcOf[g] = slot[g];
        front.push(g);
      }
    }
    for (let d = 2; front.length && d < 250; d++) {
      const next: number[] = [];
      const corners = d % 2 === 0;
      for (const g of front) {
        const x = g % GX,
          y = ((g / GX) | 0) % GY,
          z = (g / GXY) | 0;
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const m = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
              if (m === 0 || (!corners && m !== 1)) continue;
              if (x + dx < 0 || y + dy < 0 || z + dz < 0 || x + dx >= GX || y + dy >= GY || z + dz >= GZ) continue;
              const h = g + dx + GX * dy + GXY * dz;
              if (state[h] || dist[h]) continue;
              dist[h] = d;
              srcOf[h] = srcOf[g];
              next.push(h);
            }
      }
      front = next;
    }
    // the cubes: the largest first, where all their cells are deep enough, then what is left, cell by cell
    for (let L = LV; L >= 1; L--) {
      const n = 1 << L,
        need = L === 2 ? 6 : 3;
      for (let z = 0; z < GZ; z += n)
        for (let y = 0; y < GY; y += n)
          for (let x = 0; x < GX; x += n) {
            let ok = true,
              sum = 0,
              least = 255,
              src = -1;
            for (let dz = 0; dz < n && ok; dz++)
              for (let dy = 0; dy < n && ok; dy++)
                for (let dx = 0; dx < n; dx++) {
                  const h = x + dx + GX * (y + dy) + GXY * (z + dz);
                  if (state[h] || dist[h] < need) {
                    ok = false;
                    break;
                  }
                  sum += dist[h];
                  if (dist[h] < least) ((least = dist[h]), (src = srcOf[h]));
                }
            if (!ok) continue;
            for (let dz = 0; dz < n; dz++) for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) state[x + dx + GX * (y + dy) + GXY * (z + dz)] = 2;
            cubePos.push((x + o[0] + n / 2) * C, (y + o[1] + n / 2) * C, (z + o[2] + n / 2) * C);
            cubeLevel.push(L);
            cubeDepth.push(sum / (n * n * n) - 1);
            cubeSrc.push(src);
          }
    }
    for (let g = 0; g < GN; g++) {
      if (state[g] || !dist[g]) continue;
      cubePos.push(((g % GX) + o[0] + 0.5) * C, ((((g / GX) | 0) % GY) + o[1] + 0.5) * C, (((g / GXY) | 0) + o[2] + 0.5) * C);
      cubeLevel.push(0);
      cubeDepth.push(dist[g] - 1);
      cubeSrc.push(srcOf[g]);
    }
  }
  const N = cubeLevel.length,
    NS = slotTri.length;
  const rest = new Float32Array(N * 4), // the place, in the frame its bones share as she was cut; when in a round it lets go
    restN = new Float32Array(N * 4), // the skin's normal there; its size (whole part) and a number of its own (fraction)
    skinW = new Float32Array(N * 4), // its four bones, each with its weight in the fraction
    rho = new Float32Array(N); // how deep it is, 0 at her skin, 1 at her middle
  const slotSkin = new Float32Array(NS * 4),
    slotInv = new Float32Array(NS * 16);
  const outer: number[] = []; // the places on her skin that cubes hang on
  {
    const bound = new Uint8Array(NS);
    const r = mulberry32(777);
    const wj = new Map<number, number>();
    const top: [number, number][] = [];
    const M = new Matrix4(),
      B = new Matrix4();
    const e = M.elements;
    const bind = (s: number) => {
      bound[s] = 1;
      outer.push(s);
      wj.clear();
      const tri = slotTri[s],
        bw = [slotUV[s * 2], slotUV[s * 2 + 1], 1 - slotUV[s * 2] - slotUV[s * 2 + 1]];
      for (let q = 0; q < 3; q++) {
        const v = soup.I[tri + q];
        for (let k = 0; k < 4; k++) if (vw[v * 4 + k] > 0) wj.set(vj[v * 4 + k], (wj.get(vj[v * 4 + k]) ?? 0) + vw[v * 4 + k] * bw[q]);
      }
      top.length = 0;
      for (const kv of wj) top.push(kv);
      top.sort((a, b) => b[1] - a[1]);
      top.length = Math.min(4, top.length);
      const sum = top.reduce((a, b) => a + b[1], 0) || 1;
      for (const t of top) t[1] /= sum;
      // (into the frame its bones share: what, turned by them as they were, lies here)
      for (let q = 0; q < 16; q++) e[q] = 0;
      for (const [g, w] of top) {
        B.fromArray(bind0, g * 16);
        for (let q = 0; q < 16; q++) e[q] += B.elements[q] * w;
      }
      M.invert();
      slotInv.set(e, s * 16);
      for (let k = 0; k < 4; k++) slotSkin[s * 4 + k] = k < top.length ? top[k][0] + top[k][1] * 0.999 : 0;
    };
    for (let i = 0; i < N; i++) {
      const s = cubeSrc[i];
      if (!bound[s]) bind(s);
      M.fromArray(slotInv, s * 16);
      _v.set(cubePos[i * 3], cubePos[i * 3 + 1], cubePos[i * 3 + 2]).applyMatrix4(M);
      _s.set(slotN[s * 3], slotN[s * 3 + 1], slotN[s * 3 + 2]).transformDirection(M);
      rest.set([_v.x, _v.y, _v.z, 0], i * 4);
      restN.set([_s.x, _s.y, _s.z, cubeLevel[i] + r() * 0.99], i * 4);
      for (let k = 0; k < 4; k++) skinW[i * 4 + k] = slotSkin[s * 4 + k];
    }
  }

  // ---- her skin in pieces, to be watched through the round: their middles spread evenly over her, and every place
  // on her skin hung between the four nearest, so that what is decided for the pieces goes smoothly from one to the next
  const NO = outer.length,
    K = Math.max(8, Math.min(voxels.patches, 2000, NO));
  const centre = new Int32Array(K); // the place at each piece's middle
  const near = new Uint16Array(NS * 4), // per place: its four pieces
    share = new Float32Array(NS * 4); // and how much of each
  {
    const apart = (a: number, b: number) => {
      const dx = slotP[a * 3] - slotP[b * 3],
        dy = slotP[a * 3 + 1] - slotP[b * 3 + 1],
        dz = slotP[a * 3 + 2] - slotP[b * 3 + 2];
      // (two sides of a hand are not one piece: facing apart counts as distance)
      return dx * dx + dy * dy + dz * dz + Math.max(0, 1 - (slotN[a * 3] * slotN[b * 3] + slotN[a * 3 + 1] * slotN[b * 3 + 1] + slotN[a * 3 + 2] * slotN[b * 3 + 2])) * 0.004;
    };
    const far = new Float32Array(NO).fill(1e9);
    let pick = 0;
    for (let k = 0; k < K; k++) {
      centre[k] = outer[pick];
      let bd = -1;
      for (let j = 0; j < NO; j++) {
        const d = apart(outer[j], centre[k]);
        if (d < far[j]) far[j] = d;
        if (far[j] > bd) ((bd = far[j]), (pick = j));
      }
    }
    const bd = new Float32Array(5),
      bk = new Int32Array(5);
    for (const s of outer) {
      bd.fill(1e9);
      for (let k = 0; k < K; k++) {
        const d = apart(s, centre[k]);
        if (d >= bd[4]) continue;
        let q = 4;
        for (; q > 0 && bd[q - 1] > d; q--) ((bd[q] = bd[q - 1]), (bk[q] = bk[q - 1]));
        bd[q] = d;
        bk[q] = k;
      }
      // (the fifth nearest has no share, so nothing jumps where the four change)
      const d5 = Math.sqrt(bd[4]) || 1;
      let sum = 0;
      for (let q = 0; q < 4; q++) {
        const w = (1 - Math.sqrt(bd[q]) / d5) ** 2;
        near[s * 4 + q] = bk[q];
        share[s * 4 + q] = w;
        sum += w;
      }
      if (sum < 1e-6) ((share[s * 4] = 1), (sum = 1));
      for (let q = 0; q < 4; q++) share[s * 4 + q] /= sum;
    }
  }
  // how deep each cube is against how deep she is there, and so which band of its piece it is in
  const pieceOf = new Uint16Array(N),
    bandOf = new Uint8Array(N);
  // (a cube counts for the face it shows, so that what is left in the air is as thick to the eye all along)
  const weigh = (i: number) => 4 ** cubeLevel[i];
  const cubesIn = new Float64Array(K * S); // cubes in each band of each piece, so counted
  const inBand = new Float64Array(S); // cubes in each band
  let ALL = 0;
  {
    const deepest = new Float32Array(K);
    for (let i = 0; i < N; i++) {
      const k = near[cubeSrc[i] * 4];
      pieceOf[i] = k;
      deepest[k] = Math.max(deepest[k], cubeDepth[i] + (1 << cubeLevel[i]) / 2);
    }
    for (let i = 0; i < N; i++) {
      const s = cubeSrc[i] * 4;
      let d = 0;
      for (let q = 0; q < 4; q++) d += share[s + q] * deepest[near[s + q]];
      rho[i] = Math.min(0.999, cubeDepth[i] / (d + 0.5));
      bandOf[i] = Math.min(S - 1, Math.floor(rho[i] * S));
      cubesIn[pieceOf[i] * S + bandOf[i]] += weigh(i);
      inBand[bandOf[i]] += weigh(i);
      ALL += weigh(i);
    }
  }

  // ---- her whole round, kept: every bone at F moments of it, so that any cube can be asked where its place on her
  // was at any moment of her own time
  const F = voxels.frames;
  const bake = new Float32Array(F * NB * 16);
  for (let f = 0; f < F; f++) {
    stand((f / F) * U);
    bake.set(boneM, f * NB * 16);
  }
  stand(0);

  // ---- when each cube lets go. Her skin's pieces are watched through the round (where each is, which way it faces,
  // how it goes through the air), and a budget says how many cubes should have gone by now: the same number in every
  // moment, all of them by the end. What trails her motion most lets go first, a band at a time from her skin inward,
  // and no band before most of what lies outside it has had time to go; when nothing that trails is left, whatever is
  // hindmost. The pieces' times are then spread smoothly over her skin, so that a cube and the one beside it let go
  // one after the other, and what is left in the air is her skin drawn out and not dust
  const GAP = voxels.behind * U; // strides between her and the one who gathers
  const WHOLE = U + GAP; // strides from one of her to the next
  const SLIP = 0.06; // strides a cube takes to come to rest, and to be taken up
  const FROM = 0.08,
    TOP = U - 2 * SLIP - 0.02; // the first lets go, the last
  const raw = new Float32Array(N); // when it would let go, before the times are evened out
  {
    const END = TOP - 0.05;
    const fireAt = new Float32Array(K * S).fill(-1);
    const band = new Uint8Array(K);
    const lastAt = new Float32Array(K).fill(-1e6);
    const r = mulberry32(99);
    const wait = new Float32Array(K),
      own = new Float32Array(K);
    for (let k = 0; k < K; k++) ((wait[k] = 0.6 + 0.9 * r()), (own[k] = r()));
    // (a band may go when this share of what lies outside it could have gone)
    const gate = new Float32Array(S);
    for (let b = 1, sum = 0; b < S; b++) {
      sum += inBand[b - 1];
      gate[b] = FROM + (END - FROM) * voxels.onion * (sum / ALL);
    }
    const pause = ((END - FROM) / S) * 0.35;
    // the pieces' middles, as her bones carry them
    const prest = new Float32Array(K * 3),
      pnrm = new Float32Array(K * 3),
      jw = new Float32Array(K * 8);
    {
      const M = new Matrix4();
      for (let k = 0; k < K; k++) {
        const s = centre[k];
        M.fromArray(slotInv, s * 16);
        _v.set(slotP[s * 3], slotP[s * 3 + 1], slotP[s * 3 + 2])
          .applyMatrix4(M)
          .toArray(prest, k * 3);
        _s.set(slotN[s * 3], slotN[s * 3 + 1], slotN[s * 3 + 2])
          .transformDirection(M)
          .toArray(pnrm, k * 3);
        for (let c = 0; c < 4; c++) ((jw[k * 8 + c] = Math.floor(slotSkin[s * 4 + c])), (jw[k * 8 + 4 + c] = (slotSkin[s * 4 + c] % 1) / 0.999));
      }
    }
    const P = [new Float32Array(K * 3), new Float32Array(K * 3), new Float32Array(K * 3)],
      nrm = new Float32Array(K * 3);
    const B = _m.elements;
    const piecesAt = (f: number, out: Float32Array, n: Float32Array | null) => {
      const b0 = (((f % F) + F) % F) * NB * 16;
      for (let k = 0; k < K; k++) {
        let x = 0,
          y = 0,
          z = 0,
          a = 0,
          b = 0,
          c = 0;
        const px = prest[k * 3],
          py = prest[k * 3 + 1],
          pz = prest[k * 3 + 2],
          nx = pnrm[k * 3],
          ny = pnrm[k * 3 + 1],
          nz = pnrm[k * 3 + 2];
        for (let q = 0; q < 4; q++) {
          const w = jw[k * 8 + 4 + q];
          if (w <= 0) continue;
          _m.fromArray(bake, b0 + jw[k * 8 + q] * 16);
          x += (B[0] * px + B[4] * py + B[8] * pz + B[12]) * w;
          y += (B[1] * px + B[5] * py + B[9] * pz + B[13]) * w;
          z += (B[2] * px + B[6] * py + B[10] * pz + B[14]) * w;
          a += (B[0] * nx + B[4] * ny + B[8] * nz) * w;
          b += (B[1] * nx + B[5] * ny + B[9] * nz) * w;
          c += (B[2] * nx + B[6] * ny + B[10] * nz) * w;
        }
        out.set([x, y, z], k * 3);
        if (n) {
          const l = Math.hypot(a, b, c) || 1;
          n.set([a / l, b / l, c / l], k * 3);
        }
      }
    };
    const facing = new Float32Array(K),
      rank = new Float32Array(K);
    const order = Array.from({ length: K }, (_, k) => k);
    const ds = U / F;
    let gone = 0;
    // (a band with nothing in it is gone already; the pieces beside it are told no time earlier than it could have gone)
    const skip = (k: number, s: number) => {
      while (band[k] < S && !cubesIn[k * S + band[k]]) ((fireAt[k * S + band[k]] = Math.max(s, gate[band[k]])), band[k]++);
    };
    for (let k = 0; k < K; k++) skip(k, FROM);
    for (let f = 0; f < F; f++) {
      const s = f * ds;
      piecesAt(f - 1, P[0], null);
      piecesAt(f, P[1], nrm);
      piecesAt(f + 1, P[2], null);
      for (let k = 0; k < K; k++) {
        // (through the air, a stride of her time: her own motion and the way she is going, toward -x)
        const vx = (P[2][k * 3] - P[0][k * 3]) / (2 * ds) - cycle,
          vy = (P[2][k * 3 + 1] - P[0][k * 3 + 1]) / (2 * ds),
          vz = (P[2][k * 3 + 2] - P[0][k * 3 + 2]) / (2 * ds);
        const sl = Math.hypot(vx, vy, vz);
        // (a planted foot goes nowhere: it trails nothing)
        facing[k] = sl < cycle * 0.25 ? 0.5 : (nrm[k * 3] * vx + nrm[k * 3 + 1] * vy + nrm[k * 3 + 2] * vz) / sl;
        // what is turned away most goes first, and of that what is hindmost, and of that what is nearest her skin
        rank[k] = facing[k] + 1.5 * P[1][k * 3] + voxels.ragged * own[k] + (0.6 * band[k]) / S;
      }
      const final = s >= END;
      const due = ALL * Math.min(1, Math.max(0, (s - FROM) / (END - FROM)));
      if (gone >= due) continue;
      order.sort((a, b) => rank[a] - rank[b]);
      for (let pass = 0; pass < 2 && gone < due; pass++)
        for (const k of order) {
          if (band[k] >= S) continue;
          if (!final && (s < gate[band[k]] || s - lastAt[k] < pause * wait[k])) continue;
          if (pass === 0 && !final && facing[k] > voxels.face) continue;
          fireAt[k * S + band[k]] = s;
          gone += cubesIn[k * S + band[k]];
          band[k]++;
          lastAt[k] = s;
          skip(k, s);
          if (gone >= due) break;
        }
    }
    for (let q = 0; q < K * S; q++) if (fireAt[q] < 0) fireAt[q] = END;
    // every cube's own time: between its four pieces, and between the band it is in and the next
    for (let i = 0; i < N; i++) {
      const s = cubeSrc[i] * 4;
      const x = Math.max(0, Math.min(S - 1, rho[i] * S - 0.5));
      const b0 = Math.floor(x),
        b1 = Math.min(S - 1, b0 + 1),
        t = x - b0;
      let at = 0;
      for (let q = 0; q < 4; q++) {
        const k = near[s + q] * S;
        at += share[s + q] * (fireAt[k + b0] * (1 - t) + fireAt[k + b1] * t);
      }
      raw[i] = at;
    }
  }
  // the times evened out, so that as much lets go in every moment: each cube takes the place its own time has among
  // all of them. With less `order`, each first strays from its time by a little of its own
  const sorted = new Float32Array(N); // the times they let go, in order
  const settle = () => {
    const key = new Float64Array(N);
    const stray = (1 - voxels.order) ** 3 * voxels.smear;
    for (let i = 0; i < N; i++) key[i] = Math.round((raw[i] + Math.pow(((restN[i * 4 + 3] % 1) * 13.7) % 1, 1.4) * stray) * 1e6) * 2097152 + i;
    key.sort();
    for (let q = 0, sum = 0; q < N; q++) {
      const i = key[q] % 2097152,
        w = weigh(i);
      sorted[q] = rest[i * 4 + 3] = FROM + ((sum + w / 2) / ALL) * (TOP - FROM);
      sum += w;
    }
  };
  settle();
  const before = (t: number) => {
    // how many cubes let go before t
    let lo = 0,
      hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  console.log(
    `dissolve voxels: ${N} cubes (${cubeLevel.filter((l) => l === 0).length} of ${(C * 1000).toFixed(0)} mm, ${cubeLevel.filter((l) => l === 1).length} of ${(C * 2000).toFixed(0)}, ${cubeLevel.filter((l) => l === 2).length} of ${(C * 4000).toFixed(0)}) on ${NO} places of her skin in ${K} pieces, ${NB} bones at ${F} moments, a stride of ${cycle.toFixed(2)} m, a round of ${U} strides, the gatherer ${GAP.toFixed(2)} strides behind`,
  );

  // ---- the cubes on the GPU. Nothing is remembered: where a cube is follows from the time alone. It has a clock of
  // its own, her own time as it is for the place it rides in; while it rides, the clock runs; when it lets go, the
  // clock slows to a stop, and the place it had stays where it was in the air; one `GAP` later the clock starts again,
  // and that is the same as the place of the one who comes behind, in her footsteps, arriving at it
  const restBuf = instancedArray(rest, "vec4"),
    restNBuf = instancedArray(restN, "vec4"),
    skinBuf = instancedArray(skinW, "vec4"),
    bakeBuf = instancedArray(bake, "vec4"),
    posBuf = instancedArray(N, "vec4"), // where it is; how big
    nrmBuf = instancedArray(N, "vec4"), // the skin's normal with it; how loose it is
    rhoBuf = instancedArray(rho, "float"), // how deep in her it belongs
    heatBuf = instancedArray(N, "vec2"); // how lately it let go; how soon it is taken up
  const uTau = uniform(0), // strides into the round
    uCell = uniform(C),
    uLattice = uniform(voxels.lattice),
    uScatter = uniform(voxels.scatter),
    uCycle = uniform(cycle),
    uShift = uniform(0), // how far the eye has gone her way, m
    uHotFor = uniform(0.3), // strides a cube stays lit after it lets go
    uWarmFor = uniform(0.45); // strides before it is taken up that it begins to warm
  const boneAt = (f: any, x: any) => {
    const j = f
      .mul(NB)
      .add(int(floor(x)))
      .mul(4);
    return mat4(bakeBuf.element(j), bakeBuf.element(j.add(1)), bakeBuf.element(j.add(2)), bakeBuf.element(j.add(3)));
  };
  // a place on her as the skeleton had it at moment f (w 1), or its normal (w 0)
  const skinAt = (idx: any, q: any, f: any) => {
    const s = skinBuf.element(idx);
    const one = (x: any) => boneAt(f, x).mul(q).xyz.mul(fract(x));
    return one(s.x).add(one(s.y)).add(one(s.z)).add(one(s.w));
  };
  // (her own time -> the two kept moments it lies between, and how far between)
  const moment = (s: any) => {
    const x = fract(s.div(U)).mul(F);
    const f0 = int(floor(x)).toVar();
    const f1 = select(f0.add(1).greaterThanEqual(F), int(0), f0.add(1));
    return [f0, f1, fract(x)];
  };
  // (a cube's side, in cells)
  const sizeOf = (idx: any) => pow(2, floor(restNBuf.element(idx).w));
  // where a cube's place is at her own time s, in the picture: the middle of the cell of its own lattice it falls in,
  // as she goes; she walks toward -x, and the eye goes its own way after her
  const placeAt = (idx: any, s: any) => {
    const [f0, f1, k] = moment(s);
    const w = skinBuf.element(idx);
    const q = vec4(restBuf.element(idx).xyz, 1);
    const p = mix(skinAt(idx, q, f0), skinAt(idx, q, f1), k).div(max(fract(w.x).add(fract(w.y)).add(fract(w.z)).add(fract(w.w)), 1e-4));
    const cell = uCell.mul(sizeOf(idx));
    return mix(p, floor(p.div(cell)).add(0.5).mul(cell), uLattice).add(vec3(uShift.sub(uCycle.mul(s)), 0, 0));
  };
  // (the clock's lag: nothing, then one GAP, eased at both ends)
  const ramp = (x: any) =>
    select(
      x.lessThan(-SLIP),
      0,
      select(
        x.greaterThan(SLIP),
        x,
        x
          .add(SLIP)
          .mul(x.add(SLIP))
          .div(4 * SLIP),
      ),
    );
  const lag = (u: any) => ramp(u.sub(SLIP)).sub(ramp(u.sub(SLIP + GAP)));
  // since it last let go, strides (the first has it until then: as if it had let go a round ago and been taken up)
  const sinceOf = (idx: any) => {
    const d = uTau.sub(restBuf.element(idx).w);
    return select(d.lessThan(0), d.add(WHOLE), d);
  };
  const clockOf = (idx: any) => {
    const d = uTau.sub(restBuf.element(idx).w);
    return uTau.add(select(d.lessThan(0), GAP, 0)).sub(lag(sinceOf(idx)));
  };
  const sim = Fn(() => {
    const i = int(instanceIndex);
    const seed = fract(restNBuf.element(i).w).div(0.99);
    const u = sinceOf(i).toVar();
    const s = clockOf(i).toVar();
    const p = placeAt(i, s).toVar();
    // in the air it strays a little from its place, and is back in it when it is taken up
    const loose = smoothstep(SLIP, SLIP + 0.3, u).mul(smoothstep(GAP, GAP - 0.3, u));
    const stray = vec3(fract(seed.mul(31.3)), fract(seed.mul(57.7)), fract(seed.mul(113.1)))
      .sub(0.5)
      .mul(2);
    p.addAssign(stray.mul(uCell.mul(uScatter)).mul(loose));
    const [f0] = moment(s);
    posBuf.element(i).assign(vec4(p, sizeOf(i)));
    // it flares as it lets go and cools in the air; it warms as the one who comes nears it, and cools on her
    const late = u.sub(GAP);
    heatBuf.element(i).assign(
      vec2(
        smoothstep(0, SLIP, u).mul(exp(u.div(uHotFor).negate())),
        exp(
          abs(late)
            .div(select(late.lessThan(0), uWarmFor, uWarmFor.mul(0.5)))
            .negate(),
        ),
      ),
    );
    nrmBuf.element(i).assign(vec4(normalize(skinAt(i, vec4(restNBuf.element(i).xyz, 0), f0)), smoothstep(0, 2 * SLIP, u).mul(smoothstep(GAP + 2 * SLIP, GAP, u))));
  })().compute(N);

  // ---- drawn: a cube for each
  const look = {
    body: new Color(0.74, 0.79, 0.92), // her skin
    deep: new Color(0.1, 0.22, 0.95), // under it
    core: new Color(1, 0.36, 0.12), // her middle
    glow: 0.9, // how much her middle shines of itself
    hot: new Color(0.5, 0.78, 1), // a cube as it lets go
    heat: 1.5,
    hotFor: 0.8, // s it stays lit
    warm: new Color(1, 0.5, 0.16), // a cube about to be taken up
    warmth: 1.5,
    warmFor: 1.2, // s before, that it begins
    mirror: 0.22, // the floor as a black mirror
    bloom: 0.4,
    bloomR: 0.5,
    bloomThr: 0.9,
    fog: 26, // m at which things are lost in the dark
    loose: new Color(0.86, 0.88, 0.92),
    wash: 0.3, // how much a cube in the air pales
    round: 0.65, // how much a cube's faces take the light as her skin would
    line: 0.16,
    lineFor: 2.4, // s a hairline lasts
    box: 0.28,
    grid: 0.16,
  };
  const uBody = uniform(look.body),
    uDeep = uniform(look.deep),
    uCore = uniform(look.core),
    uGlow = uniform(look.glow),
    uWash = uniform(look.wash),
    uLoose = uniform(look.loose),
    uRound = uniform(look.round),
    uLine = uniform(look.line),
    uLineFor = uniform(0.5), // strides
    uHot = uniform(look.hot),
    uHeat = uniform(look.heat),
    uWarm = uniform(look.warm),
    uWarmth = uniform(look.warmth),
    uMirror = uniform(look.mirror);
  const mat = new MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0 });
  {
    const pi = posBuf.element(instanceIndex),
      ni = nrmBuf.element(instanceIndex);
    mat.positionNode = Fn(() => {
      normalLocal.assign(normalize(mix(normalGeometry, ni.xyz, uRound)));
      return pi.xyz.add(positionGeometry.mul(uCell.mul(pi.w)));
    })();
    // (a vec4: the shadow pass asks the colour for its alpha)
    const deep = varying(rhoBuf.element(instanceIndex));
    const within = mix(mix(uBody, uDeep, smoothstep(0, 0.5, deep)), uCore, smoothstep(0.45, 0.95, deep));
    mat.colorNode = vec4(mix(within, uLoose, varying(ni.w).mul(uWash)), 1);
    const heat = varying(heatBuf.element(instanceIndex));
    mat.emissiveNode = uCore
      .mul(smoothstep(0.5, 1, deep).pow(2))
      .mul(uGlow)
      .add(uHot.mul(heat.x).mul(uHeat))
      .add(uWarm.mul(heat.y).mul(uWarmth));
  }
  // the same cubes under a black floor that shines: turned over, dimmer, fainter the higher they are
  const under = new MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, side: DoubleSide });
  {
    const pi = posBuf.element(instanceIndex),
      ni = nrmBuf.element(instanceIndex);
    under.positionNode = Fn(() => {
      normalLocal.assign(normalize(mix(normalGeometry, ni.xyz, uRound)));
      return pi.xyz.add(positionGeometry.mul(uCell.mul(pi.w))).mul(vec3(1, -1, 1));
    })();
    const deep = varying(rhoBuf.element(instanceIndex));
    const within = mix(mix(uBody, uDeep, smoothstep(0, 0.5, deep)), uCore, smoothstep(0.45, 0.95, deep));
    const faint = uMirror.mul(exp(varying(pi.y).mul(-0.9)));
    under.colorNode = vec4(mix(within, uLoose, varying(ni.w).mul(uWash)).mul(faint), 1);
    const heat = varying(heatBuf.element(instanceIndex));
    under.emissiveNode = uCore
      .mul(smoothstep(0.5, 1, deep).pow(2))
      .mul(uGlow)
      .add(uHot.mul(heat.x).mul(uHeat))
      .add(uWarm.mul(heat.y).mul(uWarmth))
      .mul(faint);
  }
  const mirror = new Mesh(new BoxGeometry(1, 1, 1), under);
  mirror.geometry.boundingSphere = new Sphere(new Vector3(), 100);
  (mirror as any).count = N;
  mirror.frustumCulled = false;
  scene.add(mirror);
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  mesh.geometry.boundingSphere = new Sphere(new Vector3(), 100);
  (mesh as any).count = N;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  // hairlines: from a cube just left to the place on her it came from, and, before it is taken up, to the place on
  // the one who comes (who is not there to see yet)
  const NL = Math.min(voxels.lines, N);
  const lineMat = new LineBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  lineMat.fog = false;
  const lineGeo = new BufferGeometry();
  {
    const ln = new Float32Array(NL * 4);
    for (let i = 0; i < NL; i++) ln.set([Math.floor((i * N) / NL), 0, Math.floor((i * N) / NL), 1], i * 4);
    lineGeo.setAttribute("position", new BufferAttribute(new Float32Array(NL * 6), 3));
    lineGeo.setAttribute("ln", new BufferAttribute(ln, 2));
    lineGeo.boundingSphere = new Sphere(new Vector3(), 100);
    const a = attribute("ln", "vec2");
    const id = int(a.x);
    const u = sinceOf(id);
    const early = u.lessThan(GAP / 2);
    lineMat.positionNode = Fn(() => select(a.y.greaterThan(0.5).and(u.lessThan(GAP + 2 * SLIP)), placeAt(id, select(early, uTau, uTau.sub(GAP))), posBuf.element(id).xyz))();
    const after = smoothstep(0.02, 0.1, u).mul(smoothstep(uLineFor, uLineFor.mul(0.4), u));
    const ahead = smoothstep(uLineFor.negate(), uLineFor.mul(-0.4), u.sub(GAP)).mul(smoothstep(GAP + 2 * SLIP, GAP + SLIP, u));
    lineMat.colorNode = vec3(0.75, 0.85, 1);
    lineMat.opacityNode = varying(select(early, after, ahead)).mul(uLine);
  }
  const lines = new LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;
  scene.add(lines);

  // the boxes they are measured in (hers goes as she does, the other's comes), and the floor's lattice going by
  const boxGeo = new EdgesGeometry(new BoxGeometry(0.96, 1.92, 0.96));
  const boxes = [0, 1].map(() => {
    const m = new LineBasicNodeMaterial({ transparent: true, depthWrite: false, color: new Color(0.8, 0.88, 1), opacity: look.box });
    const b = new LineSegments(boxGeo, m);
    b.position.y = 0.96;
    scene.add(b);
    return b;
  });
  // (a whole number of its squares go by in a round, so the round closes)
  const TILE = (U * cycle) / Math.round((U * cycle) / 0.48);
  const uScroll = uniform(0),
    uGrid = uniform(look.grid);
  const gridMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  {
    const q = positionWorld.xz.sub(vec2(uScroll, 0)).div(TILE);
    const d = abs(fract(q.sub(0.5)).sub(0.5)).div(fwidth(q));
    const l = float(1).sub(min(min(d.x, d.y), 1));
    const far = exp(
      length(positionWorld.xz.mul(vec2(0.2, 0.42)))
        .pow(2)
        .negate(),
    );
    gridMat.colorNode = vec3(0.6, 0.75, 1);
    gridMat.opacityNode = l.mul(far).mul(uGrid);
  }
  const grid = new Mesh(new PlaneGeometry(60, 60), gridMat);
  grid.rotation.x = -Math.PI / 2;
  scene.add(grid);

  // a few figures by each box: how many cubes are there, how far round she is
  const slates = boxes.map(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const pen = canvas.getContext("2d")!;
    const map = new CanvasTexture(canvas);
    const material = new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0.7 });
    const sprite = new Sprite(material);
    sprite.center.set(0, 1);
    sprite.scale.set(0.5, 0.25, 1);
    scene.add(sprite);
    return { pen, map, material, sprite };
  });
  const write = (i: number, has: number, turned: number) => {
    const { pen, map } = slates[i];
    pen.clearRect(0, 0, 256, 128);
    pen.font = "17px ui-monospace, Menlo, monospace";
    pen.fillStyle = "#cfe0ff";
    const rows = [String(has).padStart(9, "0"), String(N).padStart(9, "0"), ((turned * 180) / Math.PI).toFixed(1).padStart(9, "0")];
    rows.forEach((t, k) => pen.fillText(t, 4, 22 + k * 22));
    map.needsUpdate = true;
  };

  // ---- light: a hard white key from in front of her and above, blue from everywhere else
  const hemi = new HemisphereLight(new Color(0.14, 0.28, 1), new Color(0.01, 0.03, 0.3), 1.1);
  scene.add(hemi);
  const key = new DirectionalLight(new Color(1, 0.98, 0.96), 2.5);
  key.position.set(-4.6, 4.3, 3.1);
  key.target.position.set(0, 0.9, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.left = -7;
  key.shadow.camera.right = 7;
  key.shadow.camera.top = 2.2;
  key.shadow.camera.bottom = -2.2;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 22;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.004;
  key.shadow.radius = 1.5;
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key, key.target);
  const rim = new DirectionalLight(new Color(0.5, 0.7, 1), 0.7);
  rim.position.set(4, 2.5, -5);
  scene.add(rim);

  // ---- the picture: what is lit spills a little, and the far end is lost in the dark
  const fog = new Fog(new Color(0, 0, 0), 6, look.fog);
  scene.fog = fog;
  const scenePass = T.pass(scene, camera);
  const sharp = scenePass.getTextureNode();
  const glowN = bloom(sharp, look.bloom, look.bloomR, look.bloomThr);
  const pipe = new RenderPipeline(renderer);
  pipe.outputNode = sharp.add(glowN);
  const _up = new Vector3(0, 1, 0);

  // ---- time
  const state = { frame: 0, pause: false, ms: 0 };
  const who = { time: 0, tau: num("at", 0) * WHOLE, margin: 0, pos: { y: 0 }, whole: WHOLE, step: (dt: number) => step(dt) };
  // the eye. Left alone it goes steadily, a little slower than she does, so that she drifts off and the one who comes
  // arrives where she was. Following, it goes with her while there is something of her, then back along what she
  // left, and comes to the other as she begins; either way it is a round on when the round is over
  const smoother = (x: number) => ((x = Math.min(1, Math.max(0, x))), x * x * x * (x * (6 * x - 15) + 10));
  const shiftAt = (tau: number) => {
    const steady = (tau * U) / WHOLE;
    const with_ = tau - GAP * smoother((tau - 0.5 * U) / GAP);
    return cycle * (steady + (with_ - steady) * voxels.follow) - voxels.sway * voxels.follow * Math.sin((2 * Math.PI * tau) / WHOLE);
  };
  const step = (dt = 1 / 60) => {
    if (dt <= 0) return;
    who.time += dt;
    const rate = voxels.slow / clip.duration; // strides a second
    who.tau = (who.tau + dt * rate) % WHOLE;
    uTau.value = who.tau;
    uLattice.value = voxels.lattice;
    uScatter.value = voxels.scatter;
    uLineFor.value = Math.min(GAP * 0.45, look.lineFor * rate);
    uHotFor.value = look.hotFor * rate;
    uWarmFor.value = look.warmFor * rate;
    // (the floor goes by as the eye goes)
    uShift.value = shiftAt(who.tau);
    uScroll.value = uShift.value % TILE;
    renderer.compute(sim);
  };
  const frame = (dt = 1 / 60) => {
    const t0 = performance.now();
    step(dt);
    controls.update();
    uBody.value.copy(look.body);
    uLoose.value.copy(look.loose);
    uRound.value = look.round;
    uLine.value = look.line;
    uGrid.value = look.grid;
    uHot.value.copy(look.hot);
    uWarm.value.copy(look.warm);
    uHeat.value = look.heat;
    uWarmth.value = look.warmth;
    uMirror.value = look.mirror;
    uDeep.value.copy(look.deep);
    uCore.value.copy(look.core);
    uGlow.value = look.glow;
    uWash.value = look.wash;
    // she, and the one who gathers, a gap behind her
    const has = [N - before(who.tau), before(who.tau - GAP - 2 * SLIP)];
    for (let i = 0; i < 2; i++) {
      const x = uShift.value - cycle * (who.tau - i * GAP);
      boxes[i].position.x = x;
      (boxes[i].material as any).opacity = look.box * Math.min(1, (has[i] / N) * 3);
      slates[i].sprite.position.set(x + 0.5, 1.9, 0.48);
      slates[i].material.opacity = look.box * 2.2 * Math.min(1, (has[i] / N) * 3);
      if (state.frame % 6 === 0) write(i, has[i], round((((who.tau - i * GAP) % U) + U) % U)[1]);
    }
    // (three redraws a shadow map once per animation tick of its own: stepped by hand, tick it)
    if (state.pause) (renderer as any)._nodes?.nodeFrame?.update();
    // while no one is there the eye steps back, to see all of what was left
    const back = 1 + (voxels.wide - 1) * voxels.follow * Math.pow(0.5 - 0.5 * Math.cos((2 * Math.PI * who.tau) / WHOLE), 1.5);
    _v.copy(camera.position);
    camera.position.sub(controls.target).multiplyScalar(back);
    camera.position.applyAxisAngle(_up, ((voxels.swing * Math.PI) / 180) * voxels.follow * (0.5 - 0.5 * Math.cos((2 * Math.PI * who.tau) / WHOLE)));
    camera.position.add(controls.target);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    glowN.strength.value = look.bloom;
    glowN.radius.value = look.bloomR;
    glowN.threshold.value = look.bloomThr;
    fog.far = look.fog;
    pipe.render();
    camera.position.copy(_v);
    camera.lookAt(controls.target);
    state.ms = performance.now() - t0;
    state.frame++;
  };
  if (note) note.remove();

  // (what she is cut from is settled as the page opens: these set the address and open it again)
  const again = (k: string) => (v: number | boolean) => {
    query.set(k, String(+v));
    location.search = query.toString();
  };
  const reorder = () => {
    settle();
    (restBuf.value as any).needsUpdate = true;
  };
  const gui = new GUI({ title: "voxels" });
  gui.add(state, "pause");
  gui.add(voxels, "slow", 0.05, 1.2, 0.01).name("her walk, x its speed");
  gui
    .add(voxels, "order", 0, 1, 0.01)
    .name("dust | drawn out")
    .onFinishChange(() => reorder());
  gui.add(voxels, "follow", 0, 1, 0.01).name("the eye goes with her");
  gui.add(voxels, "sway", 0, 2, 0.01).name("she is ahead of the middle, m");
  gui.add(voxels, "wide", 1, 3, 0.01).name("the eye steps back, x");
  gui.add(voxels, "swing", -90, 90, 1).name("and turns, degrees");
  const light = gui.addFolder("light");
  light.addColor(look, "hot").name("a cube as it lets go");
  light.add(look, "heat", 0, 8, 0.01).name("how bright");
  light.add(look, "hotFor", 0.1, 8, 0.01).name("for, s");
  light.addColor(look, "warm").name("a cube about to be taken up");
  light.add(look, "warmth", 0, 8, 0.01).name("how bright");
  light.add(look, "warmFor", 0.1, 8, 0.01).name("from, s before");
  light.add(look, "mirror", 0, 1, 0.01).name("floor as a mirror");
  light.add(look, "bloom", 0, 2, 0.01).name("glow");
  light.add(look, "bloomR", 0, 1, 0.01).name("glow spreads");
  light.add(look, "bloomThr", 0, 3, 0.01).name("glow from");
  light.add(look, "fog", 8, 80, 0.1).name("lost in the dark at, m");
  gui.add(voxels, "scatter", 0, 8, 0.05).name("cubes stray, cells");
  gui.addColor(look, "body").name("her skin");
  gui.addColor(look, "deep").name("under it");
  gui.addColor(look, "core").name("her middle");
  gui.add(look, "glow", 0, 4, 0.01).name("her middle shines");
  gui.add(look, "wash", 0, 1, 0.01).name("cubes in the air pale");
  gui.add(voxels, "lattice", 0, 1, 0.01).name("kept to the lattice");
  gui.add(look, "round", 0, 1, 0.01).name("cubes lit as her skin");
  gui.add(look, "line", 0, 0.6, 0.005).name("hairlines");
  gui.add(look, "lineFor", 0.3, 12, 0.1).name("s a hairline lasts");
  gui.add(look, "box", 0, 1, 0.01).name("boxes");
  gui.add(look, "grid", 0, 1, 0.01).name("floor lattice");
  gui.add(key, "intensity", 0, 8, 0.01).name("key light");
  gui.add(hemi, "intensity", 0, 4, 0.01).name("blue fill");
  gui.add(rim, "intensity", 0, 4, 0.01).name("rim");
  const cut = gui.addFolder("what she is cut from (opens the page again)");
  cut.add(voxels, "cell", 0.004, 0.03, 0.001).name("lattice, m").onFinishChange(again("cell"));
  cut.add(voxels, "mixed", 0, 2, 1).name("cubes doubled inside, times").onFinishChange(again("mixed"));
  cut.add(voxels, "bands", 2, 16, 1).name("steps from skin to middle").onFinishChange(again("bands"));
  cut.add(voxels, "strides", 3, 12, 1).name("strides she lasts").onFinishChange(again("strides"));
  cut.add(voxels, "behind", 0.2, 1.6, 0.01).name("the gatherer behind, rounds").onFinishChange(again("behind"));
  cut.add(voxels, "onion", 0, 1, 0.01).name("worn from the skin inward").onFinishChange(again("onion"));
  cut.add(voxels, "ragged", 0, 1, 0.01).name("pieces out of turn").onFinishChange(again("ragged"));
  cut.add(voxels, "turn").name("she turns round once").onFinishChange(again("turn"));
  cut.close();
  if (query.has("clean")) gui.hide();
  const stats = new Stats();
  if (!query.has("clean")) document.body.appendChild(stats.dom);

  Object.assign(window, { __dissolve: { reorder, state, frame, creature: who, renderer, camera, controls, scene, voxels, key, hemi, rim, holder, mesh, lines, look } });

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
