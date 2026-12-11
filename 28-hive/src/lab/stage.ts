// What three.js does on this page. Its renderer runs on the page's own device, beside the raw passes, and draws
// everything that is triangles:
//   the hull, into a picture of how far off it is in each pixel, which the march reads for where to start its
//   rays; and again turned over in the water's face, for the rays the water mirrors;
//   the motes and the falling drops, over the march's picture and added to it;
//   the hull for its own sake, to look at: coloured by which way it faces, its triangles drawn over it.
// The pictures the two sides share are three.js's own (render targets, one volume): made here, and the raw
// passes are given the card's texture behind each (renderer.backend, which is not a public way in: it is the
// one place this page leans on how three.js is built inside).
import * as THREE from "three/webgpu";
import {
  abs,
  atan,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  exp,
  float,
  Fn,
  frontFacing,
  hash,
  instanceIndex,
  ivec2,
  max,
  min,
  cos,
  mix,
  normalFlat,
  normalize,
  positionGeometry,
  positionView,
  positionWorld,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  texture3D,
  textureLoad,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { BOX_MIN, BOX_SIZE, DIMS, PERIOD } from "./build.ts";

const TAU = Math.PI * 2;
const CHUNKS = 16; // the hull in lengths of two metres, so that only those in the picture are drawn
const COPIES = [-3, -2, -1, 0, 1, 2, 3]; // (the eye is kept in the first length of the tunnel, and sees 70 m)
const FAR = 70; // (as far as the march goes)

export type Sprites = {
  time: number;
  free: boolean;
  drawn: number[];
  tanFov: number;
  motes: number;
  moteGain: number;
  moteDim: number;
  moteSize: number;
  moteDrift: number;
  moteBlur: number;
  drips: boolean;
  dripGain: number;
  dripSize: number;
  dripG: number;
  splash: number;
  wet: number;
  fog: number;
  fogRed: number;
  light: string;
  deep: string;
};

export async function makeStage(canvas: HTMLCanvasElement, device: GPUDevice, loopSeconds: number) {
  const renderer = new THREE.WebGPURenderer({ canvas, device, antialias: true, alpha: false });
  await renderer.init();
  // (the card's own texture behind one of three.js's)
  const backend = renderer.backend as unknown as { get: (t: object) => { texture?: GPUTexture }; getContext: () => GPUCanvasContext };
  // (the page's canvas, set up by three.js when it is first asked for: the raw passes draw the picture to it)
  const context = backend.getContext();
  const gpu = (t: THREE.Texture) => {
    const g = backend.get(t).texture;
    if (!g) throw new Error("three.js has no texture on the card for this yet");
    return g;
  };

  // ---- the volume of light as it is now: three.js's, written by the raw pass that mixes it (light.wgsl), read
  // by the march and by the motes
  const LD = DIMS.map((n) => n / 2);
  const lightTex = new THREE.Storage3DTexture(LD[0], LD[1], LD[2]);
  lightTex.type = THREE.HalfFloatType;
  lightTex.format = THREE.RGBAFormat;
  lightTex.minFilter = lightTex.magFilter = THREE.LinearFilter;
  lightTex.wrapS = lightTex.wrapT = THREE.ClampToEdgeWrapping;
  lightTex.wrapR = THREE.RepeatWrapping;
  lightTex.generateMipmaps = false;
  renderer.initTexture(lightTex);
  const lightNow = gpu(lightTex);
  if (lightNow.format !== "rgba16float" || lightNow.dimension !== "3d") throw new Error(`the light's volume came out ${lightNow.format} ${lightNow.dimension}`);

  // ---- the pictures: how far the hull is, the same in the water, and the picture itself
  const far32 = { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false } as const;
  const hullRT = new THREE.RenderTarget(8, 8, far32),
    mirrorRT = new THREE.RenderTarget(8, 8, far32),
    hdrRT = new THREE.RenderTarget(8, 8, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
  const targets = (drawn: number[], small: number[]) => {
    hullRT.setSize(drawn[0], drawn[1]);
    mirrorRT.setSize(small[0], small[1]);
    hdrRT.setSize(drawn[0], drawn[1]);
    for (const rt of [hullRT, mirrorRT, hdrRT]) renderer.initRenderTarget(rt);
    return { start: gpu(hullRT.texture), mirror: gpu(mirrorRT.texture), hdr: gpu(hdrRT.texture) };
  };
  const size = new THREE.Vector2();
  const setSize = (w: number, h: number, pixelRatio: number) => {
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h);
    renderer.getDrawingBufferSize(size);
    return [size.x, size.y];
  };

  // ---- the eye: one camera for three.js and for the march (index.ts reads its place and its axes off it)
  const camera = new THREE.PerspectiveCamera(64, 1, 0.02, FAR);
  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.3;
  controls.maxDistance = 25;
  controls.zoomSpeed = 0.6;
  /** the eye's hand-over to the mouse, about a place three metres ahead of where it is looking; and back */
  const UP = new THREE.Vector3(0, 1, 0);
  /** the eye turned a little from where the walk has it: to the side (about straight up, so it never rolls), then up or down */
  const turn = (side: number, lift: number) => {
    camera.rotateOnWorldAxis(UP, side);
    camera.rotateX(lift);
  };
  const last = new THREE.Vector3();
  const free = (on: boolean) => {
    if (on && !controls.enabled) {
      const fw = new THREE.Vector3();
      camera.getWorldDirection(fw);
      controls.target.copy(camera.position).addScaledVector(fw, 3);
      last.copy(camera.position);
    }
    controls.enabled = on;
  };
  /** the eye as the mouse has it: not under the water, and not into the flesh (inAir: is this place in the air?
   *  a move that is not is not made). The tunnel repeats, so the eye is put back into its first length, and
   *  what it turns about with it */
  const roam = (inAir: (x: number, y: number, z: number) => boolean) => {
    controls.update();
    const at = camera.position;
    if (at.y < 0.12) at.y = 0.12;
    if (inAir(at.x, at.y, at.z)) last.copy(at);
    else at.copy(last);
    const k = Math.floor(at.z / PERIOD);
    if (k !== 0) {
      at.z -= k * PERIOD;
      last.z -= k * PERIOD;
      controls.target.z -= k * PERIOD;
    }
  };

  // ---- the hull
  const distance = positionWorld.sub(cameraPosition).length();
  // (a pixel whose nearest face is a back one is looking out from inside the hull: 0, "not known")
  const farMat = new THREE.NodeMaterial();
  farMat.side = THREE.DoubleSide;
  farMat.blending = THREE.NoBlending;
  farMat.fragmentNode = vec4(select(frontFacing, distance, float(0)), 0, 0, 1);
  // (turned over in the water's face: only what is above the water, and only the faces that look out)
  const mirrorMat = new THREE.NodeMaterial();
  mirrorMat.side = THREE.FrontSide;
  mirrorMat.blending = THREE.NoBlending;
  mirrorMat.fragmentNode = Fn(() => {
    positionWorld.y.greaterThan(0).discard();
    return vec4(distance, 0, 0, 1);
  })();
  // to look at: the colour of the way a facet faces (flat over a triangle, so the triangles show), going into
  // the dark far off; and its edges over that
  const BACK = new THREE.Color(0x0b0605);
  const gone = exp(positionView.z.mul(0.055)); // (z in view is minus how far ahead)
  const faceMat = new THREE.NodeMaterial();
  faceMat.side = THREE.DoubleSide;
  faceMat.polygonOffset = true;
  faceMat.polygonOffsetFactor = 1;
  faceMat.polygonOffsetUnits = 1;
  const clay = uniform(0);
  faceMat.fragmentNode = Fn(() => {
    // (turned to face the eye: by the ray to it, not by its z, which is wrong for a facet seen edge on off the middle)
    const ray = normalize(positionView);
    const n = normalFlat.toVar();
    n.assign(select(dot(n, ray).greaterThan(0), n.negate(), n));
    const tinted = mix(n.mul(0.5).add(0.5), vec3(0.78), clay).mul(dot(n, ray).negate().mul(0.75).add(0.25));
    return vec4(mix(vec3(BACK.r, BACK.g, BACK.b), tinted.mul(tinted), gone), 1);
  })();
  const wireMat = new THREE.MeshBasicNodeMaterial({ wireframe: true, transparent: true, depthWrite: false });
  const wireShade = uniform(0.5);
  wireMat.colorNode = vec3(0.02, 0.01, 0.01);
  wireMat.opacityNode = gone.mul(wireShade);

  const hullScene = new THREE.Scene(),
    mirrorScene = new THREE.Scene(),
    turned = new THREE.Group();
  turned.scale.y = -1;
  mirrorScene.add(turned);
  mirrorScene.name = "hull, in the water";
  let hullParts: THREE.BufferGeometry[] = [];
  let pieces: { box: THREE.Box3; twins: THREE.Mesh[] }[] = [];
  const frustum = new THREE.Frustum(),
    clipFrom = new THREE.Matrix4(),
    flipped = new THREE.Box3();
  /** which pieces of the hull are in the picture, and which in the water's picture of them */
  const debug = { cull: true }; // (off, every piece is drawn: to check that culling loses nothing)
  const cull = () => {
    frustum.setFromProjectionMatrix(clipFrom.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    for (const { box, twins } of pieces) {
      twins[0].visible = !debug.cull || frustum.intersectsBox(box);
      if (!debug.cull) twins[1].visible = true;
      else if (box.max.y <= 0) twins[1].visible = false;
      else {
        flipped.min.set(box.min.x, -box.max.y, box.min.z);
        flipped.max.set(box.max.x, Math.min(0, -box.min.y), box.max.z);
        twins[1].visible = frustum.intersectsBox(flipped);
      }
    }
  };
  const setHull = (positions: Float32Array, indices: Uint32Array, slices: Uint32Array) => {
    hullParts.forEach((g) => g.dispose());
    hullParts = [];
    pieces = [];
    hullScene.clear();
    turned.clear();
    const at = new THREE.BufferAttribute(positions, 3);
    const nz = slices.length - 2;
    for (let c = 0; c < CHUNKS; c++) {
      const a = slices[Math.round((c * nz) / CHUNKS)],
        b = c === CHUNKS - 1 ? indices.length : slices[Math.round(((c + 1) * nz) / CHUNKS)];
      if (b <= a) continue;
      const part = new THREE.BufferGeometry();
      part.setAttribute("position", at);
      part.setIndex(new THREE.BufferAttribute(indices.subarray(a, b), 1));
      // (its own box: three.js would take the whole hull's from the corners they share)
      const lo = [1e9, 1e9, 1e9],
        hi = [-1e9, -1e9, -1e9];
      for (let i = a; i < b; i++)
        for (let k = 0; k < 3; k++) {
          const v = positions[indices[i] * 3 + k];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
      part.boundingBox = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi));
      part.boundingSphere = part.boundingBox.getBoundingSphere(new THREE.Sphere());
      hullParts.push(part);
      for (const copy of COPIES)
        for (const [to, mat] of [
          [hullScene, farMat],
          [turned, mirrorMat],
        ] as const) {
          const m = new THREE.Mesh(part, mat);
          m.position.z = copy * PERIOD;
          m.matrixAutoUpdate = false;
          m.updateMatrix();
          // (three.js would ask whether the ball round a piece is in the picture, and a slice of tunnel two metres
          // long and thirteen wide has a ball far bigger than itself: its box is asked instead, below)
          m.frustumCulled = false;
          to.add(m);
          if (to === hullScene) pieces.push({ box: part.boundingBox.clone().translate(m.position), twins: [m] });
          else pieces[pieces.length - 1].twins.push(m);
        }
    }
  };
  /** the hull's two pictures for this frame; how many triangles went into the first */
  const drawHull = (on: boolean, mirrored: boolean) => {
    cull();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(hullRT);
    // (not wanted: the picture is still made empty, "not known" everywhere)
    hullScene.name = "hull: where the rays start";
    if (on) renderer.render(hullScene, camera);
    else renderer.clear();
    const triangles = on ? renderer.info.render.triangles : 0;
    if (mirrored) {
      renderer.setRenderTarget(mirrorRT);
      if (on) renderer.render(mirrorScene, camera);
      else renderer.clear();
    }
    renderer.setRenderTarget(null);
    return triangles;
  };
  /** the hull to look at, on the page itself */
  const drawStudy = (wire: number, plain: boolean, aspect: number, upTo = 1) => {
    const kept = camera.aspect;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    cull();
    clay.value = plain ? 1 : 0;
    wireShade.value = wire;
    renderer.setClearColor(BACK, 1);
    renderer.setRenderTarget(null);
    if (upTo < 1) {
      // (side by side with the picture: only its own side of the page is filled)
      renderer.getSize(size);
      renderer.setScissor(0, 0, Math.ceil(size.x * upTo), size.y);
      renderer.setScissorTest(true);
    }
    hullScene.overrideMaterial = faceMat;
    hullScene.name = "study: facets";
    renderer.render(hullScene, camera);
    if (wire > 0) {
      renderer.autoClear = false;
      hullScene.overrideMaterial = wireMat;
      hullScene.name = "study: edges";
      renderer.render(hullScene, camera);
      renderer.autoClear = true;
    }
    hullScene.overrideMaterial = null;
    renderer.setScissorTest(false);
    camera.aspect = kept;
    camera.updateProjectionMatrix();
  };

  // ---- motes and drops: small squares over the march's picture, added to it (as motes.wgsl and drips.wgsl
  // have them in the other page; here as node materials). Lit by the volume of light, hidden by the hull's
  // picture of how far the nearest thing may be.
  const u = {
    time: uniform(0),
    free: uniform(0),
    res: uniform(new THREE.Vector2(1, 1)),
    pix: uniform(0.001),
    moteGain: uniform(0),
    moteDim: uniform(0),
    moteSize: uniform(0),
    moteDrift: uniform(0),
    moteBlur: uniform(0),
    dripGain: uniform(0),
    dripSize: uniform(0),
    dripG: uniform(7),
    splash: uniform(0),
    wet: uniform(0),
    fog: uniform(0),
    fogRed: uniform(0),
    light: uniform(new THREE.Color()),
    deep: uniform(new THREE.Color()),
  };
  const boxMin = vec3(...BOX_MIN),
    boxSize = vec3(...BOX_SIZE);
  const corner = positionGeometry.xy;
  const vCol = varyingProperty("vec3", "vCol"),
    vAt = varyingProperty("vec2", "vAt"),
    vGlint = varyingProperty("vec3", "vGlint"),
    vFar = varyingProperty("float", "vFar"),
    vCap = varyingProperty("float", "vCap");
  const lightAt = (p: THREE.Node<"vec3">) => texture3D(lightTex, p.sub(boxMin).div(boxSize)).level(float(0));
  const airTo = (far: THREE.Node<"float">) => exp(mix(vec3(1), vec3(0.55, 1.1, 1.7), u.fogRed).mul(u.fog).mul(far).negate());
  // (in the tunnel's length that is ahead of the eye as it walks; about the eye when it is let go, and fading at both ends)
  const wrapped = (z: THREE.Node<"float">) => {
    const back = cameraPosition.z.sub(mix(float(1), float(PERIOD / 2), u.free));
    const along = z.sub(back).div(PERIOD).fract();
    return { z: back.add(along.mul(PERIOD)), fade: smoothstep(0.75, 0.97, along).oneMinus().mul(mix(float(1), smoothstep(0.03, 0.25, along), u.free)) };
  };
  const hidden = (far: THREE.Node<"float">) => {
    const h = textureLoad(hullRT.texture, ivec2(screenCoordinate.xy)).r;
    return select(h.greaterThan(0), clamp(h.add(0.08).sub(far).div(0.08), 0, 1), float(1));
  };
  const sprite = () => {
    const m = new THREE.NodeMaterial();
    m.transparent = true;
    m.depthTest = false;
    m.depthWrite = false;
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendSrcAlpha = THREE.ZeroFactor;
    m.blendDstAlpha = THREE.OneFactor;
    return m;
  };
  const square = (count: number) => {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2, 2) as unknown as THREE.InstancedBufferGeometry);
    g.instanceCount = count;
    return g;
  };
  const OFF = vec4(2, 2, 2, 1);
  // (the lab, `wet`: a spark is all light, one bright line. A bead of liquid is the dull colour of what it is
  // made of, with one small point where the lamp shows in it, round at its head and thinning behind)
  const liquid = mix(u.deep, u.light, 0.4).mul(0.3);

  const moteMat = sprite();
  moteMat.vertexNode = Fn(() => {
    const r = (k: number) => hash(instanceIndex.mul(16).add(k));
    const t = u.time;
    const turn = (n: number, k: number) => sin(t.mul(n).add(r(k)).mul(TAU));
    // where it is at rest, and its way round that: once, twice and three times a loop
    const p = vec3(r(0).mul(BOX_SIZE[0]).add(BOX_MIN[0]), r(1).mul(BOX_MIN[1] + BOX_SIZE[1] - 0.03).add(0.03), r(2).mul(PERIOD)).toVar();
    p.addAssign(
      vec3(
        turn(1, 3).add(turn(2, 4).mul(0.5)).add(turn(3, 5).mul(0.25)),
        turn(1, 6).mul(0.5).add(turn(2, 7).mul(0.35)),
        turn(1, 8).add(turn(2, 9).mul(0.5)).add(turn(3, 10).mul(0.25)),
      ).mul(u.moteDrift),
    );
    const w = wrapped(p.z);
    p.z.assign(w.z);
    const rel = p.sub(cameraPosition).toVar();
    const far = rel.length().toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1)).toVar();
    const zc = max(clip.w, 0.01).toVar();
    // as big as it is; near the eye out of focus, a soft round; never less than a pixel, and dimmer for it instead
    const big = r(11);
    const rpx = u.moteSize.mul(big.mul(big).mul(1.2).add(0.5)).div(zc.mul(u.pix)).toVar();
    const blur = u.moteBlur.mul(abs(zc.reciprocal().sub(0.25))).div(u.pix);
    const R = clamp(sqrt(rpx.mul(rpx).add(blur.mul(blur))), 1.1, 48).toVar();
    const L = lightAt(p).toVar();
    const glint = sin(
      t
        .mul(r(12).mul(7).floor().add(2))
        .add(r(13))
        .mul(TAU),
    )
      .mul(0.5)
      .add(0.5)
      .pow(4)
      .mul(1.7)
      .add(0.3);
    // seen by the light that comes from somewhere, most of all looking toward it through them
    const lv = L.yzw.length().toVar();
    const toward = max(dot(rel.div(far), L.yzw.div(max(lv, 1e-6))), 0);
    const lit = lv
      .mul(toward.mul(toward).mul(1.7).add(0.3))
      .add(L.x.mul(u.moteDim))
      .mul(mix(u.deep, u.light, smoothstep(0, 0.6, lv.div(max(L.x, 1e-6)))));
    vCol.assign(
      lit
        .mul(airTo(far))
        .mul(u.moteGain)
        .mul(glint.mul(w.fade).mul(smoothstep(0.1, 0.3, zc)).mul(rpx.mul(rpx)).div(R.mul(R))),
    );
    vAt.assign(corner);
    vFar.assign(far);
    clip.xy.addAssign(corner.mul(R).mul(2).div(u.res).mul(clip.w));
    return select(clip.w.greaterThan(0.1).and(p.y.greaterThan(0.02)), clip, OFF);
  })();
  moteMat.fragmentNode = Fn(() => {
    const d2 = dot(vAt, vAt);
    d2.greaterThan(1).discard();
    const k = d2.oneMinus();
    return vec4(vCol.mul(k.mul(k).mul(hidden(vFar))), 1);
  })();
  const motes = new THREE.Mesh(square(1), moteMat);
  motes.frustumCulled = false;

  // a drip: where it lets go (x, how high, z) and when in the loop; how many a loop, how big (build.ts)
  const dropMat = sprite();
  dropMat.vertexNode = Fn(() => {
    const d = attribute("drip", "vec4"),
      e = attribute("dripMore", "vec4");
    const turn = float(loopSeconds).div(e.x).toVar();
    const since = e.x.mul(u.time).add(d.w).fract().mul(turn).toVar();
    const falls = since.lessThan(sqrt(d.y.mul(2).div(u.dripG)));
    const grow = min(float(1.6), turn.mul(0.35));
    const filled = clamp(since.sub(turn.sub(grow)).div(grow), 0, 1).toVar();
    const size0 = u.dripSize.mul(e.y).mul(mix(float(1), float(1.7), u.wet));
    // falling, as long as it goes while a shutter is open; or swelling where it hangs
    const size = select(falls, size0, size0.mul(sqrt(filled))).toVar();
    const long = select(falls, size0.add(u.dripG.mul(since).div(mix(float(50), float(110), u.wet))), size.mul(filled.mul(0.8).add(1))).toVar();
    const y = select(falls, d.y.sub(u.dripG.mul(0.5).mul(since).mul(since)), d.y.sub(long.mul(0.5)));
    const w = wrapped(d.z);
    const p = vec3(d.x, y.sub(long.mul(0.5)), w.z).toVar();
    const rel = p.sub(cameraPosition);
    const far = rel.length().toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1)).toVar();
    const zc = max(clip.w, 0.01).toVar();
    // a streak along the way it falls as the picture has it, never thinner than a pixel and dimmer for that instead
    const way = normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xy.add(vec2(0, 1e-5))).toVar();
    const wide = size.mul(0.5).div(zc.mul(u.pix)).toVar();
    const R = max(wide, 1.1).toVar();
    const half = long.mul(0.5).div(zc.mul(u.pix)).add(R).toVar();
    const off = way.mul(corner.y.mul(half)).add(vec2(way.y, way.x.negate()).mul(corner.x.mul(R)));
    const L = lightAt(p);
    const amount = airTo(far)
      .mul(L.yzw.length().add(L.x.mul(0.25)))
      .mul(u.dripGain)
      .mul(w.fade.mul(smoothstep(0.15, 0.4, zc)).mul(wide).div(R))
      .toVar();
    vCol.assign(mix(u.light, liquid, u.wet).mul(amount));
    vGlint.assign(amount.mul(u.light).mul(u.wet).mul(2.2));
    vAt.assign(vec2(corner.x, corner.y.mul(half).div(R)));
    vCap.assign(half.div(R));
    vFar.assign(far);
    clip.xy.addAssign(off.mul(2).div(u.res).mul(clip.w));
    return select(falls.or(since.greaterThan(turn.sub(grow))).and(clip.w.greaterThan(0.15)), clip, OFF);
  })();
  dropMat.fragmentNode = Fn(() => {
    const end = max(abs(vAt.y).sub(vCap.sub(1)), 0);
    const k = max(vAt.x.mul(vAt.x).add(end.mul(end)).oneMinus(), 0);
    // (wet: its head is the end it goes by, the low one of the square; from there it thins away behind)
    const hy = vAt.y.add(vCap.sub(1));
    const behind = clamp(hy.div(max(vCap.sub(1).mul(2), 1e-3)), 0, 1).oneMinus();
    const body = k.mul(k).mul(mix(float(1), behind.mul(behind).mul(0.92).add(0.08), u.wet));
    const glint = exp(vAt.x.mul(vAt.x).add(hy.mul(hy)).mul(-4));
    return vec4(vCol.mul(body).add(vGlint.mul(glint)).mul(hidden(vFar)), 1);
  })();
  const drops = new THREE.Mesh(square(0), dropMat);
  drops.frustumCulled = false;

  // a splash (the lab): where a drop meets the water, one bead thrown straight back up out of the middle and a
  // crown of smaller ones outward, each on its own arc and back into the water. SPRAY of them a drip; which
  // of them a square is, and three numbers of its own, come with it (splashMore)
  const SPRAY = 9;
  const splashMat = sprite();
  splashMat.vertexNode = Fn(() => {
    const d = attribute("drip", "vec4"),
      e = attribute("dripMore", "vec4"),
      m = attribute("splashMore", "vec4");
    const turn = float(loopSeconds).div(e.x);
    const since = e.x.mul(u.time).add(d.w).fract().mul(turn);
    const age = since.sub(sqrt(d.y.mul(2).div(u.dripG))).toVar();
    // (a longer fall and a bigger drop throw more)
    const hard = sqrt(d.y.div(2.5)).mul(sqrt(e.y)).toVar();
    const crown = step(0.5, m.x).toVar();
    const turnBy = m.x.add(m.y).mul(TAU / (SPRAY - 1));
    // (wet: heavier, so lower and not so far; the one in the middle is let go by the top of the jet)
    const out = crown.mul(m.z.mul(0.5).add(0.22)).mul(hard).mul(mix(float(1), float(0.8), u.wet)).toVar();
    const up = mix(float(2.3), m.w.mul(1.1).add(0.8), crown).mul(hard).mul(mix(float(1), float(0.8), u.wet)).toVar();
    const vel = vec3(cos(turnBy).mul(out), up.sub(u.dripG.mul(age)), sin(turnBy).mul(out)).toVar();
    const life = up.mul(2).div(u.dripG).toVar();
    const w = wrapped(d.z.add(vel.z.mul(age)));
    const p = vec3(d.x.add(vel.x.mul(age)), up.mul(age).sub(u.dripG.mul(0.5).mul(age).mul(age)), w.z).toVar();
    const rel = p.sub(cameraPosition);
    const far = rel.length().toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1)).toVar();
    const zc = max(clip.w, 0.01).toVar();
    // a streak along the way it is going, as long as it goes while a shutter is open
    // (back along it, so that its head is the low end of the square as a falling drop's is)
    const way = normalize(cameraViewMatrix.mul(vec4(vel, 0)).xy.add(vec2(0, 1e-5))).negate().toVar();
    const size = u.dripSize.mul(e.y).mul(mix(float(0.75), m.y.mul(0.3).add(0.35), crown)).mul(mix(float(1), float(2), u.wet)).toVar();
    const wide = size.mul(0.5).div(zc.mul(u.pix)).toVar();
    const R = max(wide, 1.1).toVar();
    const half = size.add(vel.length().div(mix(float(50), float(110), u.wet))).mul(0.5).div(zc.mul(u.pix)).add(R).toVar();
    const off = way.mul(corner.y.mul(half)).add(vec2(way.y, way.x.negate()).mul(corner.x.mul(R)));
    const L = lightAt(p.add(vec3(0, 0.1, 0)));
    const amount = airTo(far)
      .mul(L.yzw.length().add(L.x.mul(0.25)))
      .mul(u.dripGain.mul(u.splash))
      .mul(w.fade.mul(smoothstep(0.15, 0.4, zc)).mul(wide).div(R))
      .toVar();
    vCol.assign(mix(u.light, liquid, u.wet).mul(amount));
    vGlint.assign(amount.mul(u.light).mul(u.wet).mul(2.2));
    vAt.assign(vec2(corner.x, corner.y.mul(half).div(R)));
    vCap.assign(half.div(R));
    vFar.assign(far);
    clip.xy.addAssign(off.mul(2).div(u.res).mul(clip.w));
    return select(age.greaterThan(0).and(age.lessThan(life)).and(clip.w.greaterThan(0.15)), clip, OFF);
  })();
  splashMat.fragmentNode = dropMat.fragmentNode;
  const splashes = new THREE.Mesh(square(0), splashMat);
  splashes.frustumCulled = false;

  // (wet) What makes it water and not sparks is what stays joined: the water closes over the drop and throws
  // a jet up out of the middle, thick at its foot, that rises and sinks back; and round it a lip stands up
  // and opens, the rim of the crown, lying level. One square of each a drip, timed as its beads are.
  const landed = () => {
    const d = attribute("drip", "vec4"),
      e = attribute("dripMore", "vec4");
    const turn = float(loopSeconds).div(e.x);
    const since = e.x.mul(u.time).add(d.w).fract().mul(turn);
    return { d, e, age: since.sub(sqrt(d.y.mul(2).div(u.dripG))).toVar(), hard: sqrt(d.y.div(2.5)).mul(sqrt(e.y)).toVar() };
  };
  const jetMat = sprite();
  jetMat.vertexNode = Fn(() => {
    const { d, e, age, hard } = landed();
    const up = hard.mul(1.05).toVar();
    const high = up.mul(age).sub(u.dripG.mul(0.5).mul(age).mul(age)).toVar();
    const w = wrapped(d.z);
    const p = vec3(d.x, high.mul(0.5), w.z).toVar();
    const far = p.sub(cameraPosition).length().toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1)).toVar();
    const zc = max(clip.w, 0.01).toVar();
    const way = normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xy.add(vec2(0, 1e-5))).toVar();
    const wide = u.dripSize.mul(e.y).mul(hard).mul(2.6).div(zc.mul(u.pix)).toVar();
    const R = max(wide, 1.1).toVar();
    const half = high.mul(0.5).div(zc.mul(u.pix)).toVar();
    const off = way.mul(corner.y.mul(half)).add(vec2(way.y, way.x.negate()).mul(corner.x.mul(R)));
    const L = lightAt(p.add(vec3(0, 0.1, 0)));
    const amount = airTo(far)
      .mul(L.yzw.length().add(L.x.mul(0.25)))
      .mul(u.dripGain.mul(u.splash).mul(u.wet).mul(0.05)) // (the drops' gain is for what is a pixel wide; this is many)
      .mul(w.fade.mul(smoothstep(0.15, 0.4, zc)).mul(wide).div(R))
      .toVar();
    vCol.assign(liquid.mul(amount));
    vGlint.assign(amount.mul(u.light).mul(2.5));
    vAt.assign(corner);
    vFar.assign(far);
    clip.xy.addAssign(off.mul(2).div(u.res).mul(clip.w));
    return select(age.greaterThan(0).and(high.greaterThan(0)).and(clip.w.greaterThan(0.15)), clip, OFF);
  })();
  jetMat.fragmentNode = Fn(() => {
    // (from its foot to its tip: thinning, and rounded off; seen by its edges and by one line of light down it)
    const t = vAt.y.mul(0.5).add(0.5);
    const across = vAt.x.div(mix(float(1), float(0.22), sqrt(t)));
    const inside = max(across.mul(across).oneMinus(), 0).mul(smoothstep(1, 0.86, t));
    const body = inside.oneMinus().mul(0.75).add(0.25).mul(step(1e-4, inside));
    const line = exp(across.add(0.4).mul(across.add(0.4)).mul(-18)).mul(step(1e-4, inside));
    return vec4(vCol.mul(body).add(vGlint.mul(line)).mul(hidden(vFar)), 1);
  })();
  const jets = new THREE.Mesh(square(0), jetMat);
  jets.frustumCulled = false;

  const lipMat = sprite();
  lipMat.vertexNode = Fn(() => {
    const { d, age, hard } = landed();
    const a = age.div(sqrt(hard).mul(0.34)).toVar();
    const r = hard.mul(sqrt(max(a, 0)).mul(0.13).add(0.035)).toVar();
    const w = wrapped(d.z);
    const mid = vec3(d.x, hard.mul(0.07).mul(sin(a.mul(Math.PI))), w.z).toVar();
    const p = mid.add(vec3(corner.x, 0, corner.y).mul(r.mul(1.3)));
    const far = mid.sub(cameraPosition).length().toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1));
    const L = lightAt(mid.add(vec3(0, 0.1, 0)));
    const amount = airTo(far)
      .mul(L.yzw.length().add(L.x.mul(0.25)))
      .mul(u.dripGain.mul(u.splash).mul(u.wet).mul(0.05))
      .mul(w.fade.mul(a.oneMinus().max(0).pow(1.5)))
      .toVar();
    vCol.assign(liquid.mul(amount).mul(2.2));
    vGlint.assign(amount.mul(u.light).mul(1.3));
    vAt.assign(corner.mul(1.3));
    vFar.assign(far);
    vCap.assign(hash(instanceIndex).mul(TAU));
    return select(a.greaterThan(0).and(a.lessThan(1)).and(far.greaterThan(0.4)), clip, OFF);
  })();
  lipMat.fragmentNode = Fn(() => {
    // (the rim itself, beaded where the crown's points are, and a breath of the wall under it inside)
    const far = vAt.length();
    const rim = exp(far.sub(1).mul(far.sub(1)).mul(-90));
    // (its points not evenly round it: two counts of them, the one against the other)
    const round = atan(vAt.y, vAt.x);
    const point = cos(round.mul(7).add(vCap)).mul(0.6).add(cos(round.mul(11).sub(vCap.mul(2.3))).mul(0.4)).mul(0.5).add(0.5);
    const wall = smoothstep(0.5, 1, far).mul(step(far, 1)).mul(0.2);
    return vec4(vCol.mul(rim.mul(point.mul(0.45).add(0.55)).add(wall)).add(vGlint.mul(rim.mul(rim).mul(point.pow(5)))).mul(hidden(vFar)), 1);
  })();
  lipMat.side = THREE.DoubleSide; // (it lies level, and is seen from above: its back)
  const lips = new THREE.Mesh(square(0), lipMat);
  lips.frustumCulled = false;

  const setDrips = (data: Float32Array, n: number) => {
    const g = drops.geometry as THREE.InstancedBufferGeometry;
    const both = new THREE.InstancedInterleavedBuffer(new Float32Array(data.subarray(0, Math.max(1, n) * 8)), 8);
    g.setAttribute("drip", new THREE.InterleavedBufferAttribute(both, 4, 0));
    g.setAttribute("dripMore", new THREE.InterleavedBufferAttribute(both, 4, 4));
    g.instanceCount = n;
    for (const one of [jets, lips]) {
      const og = one.geometry as THREE.InstancedBufferGeometry;
      og.setAttribute("drip", new THREE.InterleavedBufferAttribute(both, 4, 0));
      og.setAttribute("dripMore", new THREE.InterleavedBufferAttribute(both, 4, 4));
      og.instanceCount = n;
    }
    // (and every drip again for each bead of its splash)
    const all = new Float32Array(Math.max(1, n) * SPRAY * 12);
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), seed / 4294967296);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < SPRAY; j++) {
        const o = (i * SPRAY + j) * 12;
        all.set(data.subarray(i * 8, i * 8 + 8), o);
        all.set([j, rnd(), rnd(), rnd()], o + 8);
      }
    const sg = splashes.geometry as THREE.InstancedBufferGeometry;
    const three = new THREE.InstancedInterleavedBuffer(all, 12);
    sg.setAttribute("drip", new THREE.InterleavedBufferAttribute(three, 4, 0));
    sg.setAttribute("dripMore", new THREE.InterleavedBufferAttribute(three, 4, 4));
    sg.setAttribute("splashMore", new THREE.InterleavedBufferAttribute(three, 4, 8));
    sg.instanceCount = n * SPRAY;
  };
  const spriteScene = new THREE.Scene();
  spriteScene.add(motes, drops, splashes, jets, lips);
  spriteScene.name = "motes and drops";
  /** the motes and the drops, over the march's picture */
  const drawSprites = (s: Sprites) => {
    u.time.value = s.time;
    u.free.value = s.free ? 1 : 0;
    u.res.value.set(s.drawn[0], s.drawn[1]);
    u.pix.value = (2 * s.tanFov) / s.drawn[1];
    u.moteGain.value = s.moteGain;
    u.moteDim.value = s.moteDim;
    u.moteSize.value = s.moteSize;
    u.moteDrift.value = s.moteDrift;
    u.moteBlur.value = s.moteBlur;
    u.dripGain.value = s.dripGain;
    u.dripSize.value = s.dripSize;
    u.dripG.value = s.dripG;
    u.splash.value = s.splash;
    u.wet.value = s.wet;
    u.fog.value = s.fog;
    u.fogRed.value = s.fogRed;
    u.light.value.set(s.light);
    u.deep.value.set(s.deep);
    (motes.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.round(s.motes);
    motes.visible = s.motes >= 1;
    drops.visible = s.drips && (drops.geometry as THREE.InstancedBufferGeometry).instanceCount > 0;
    splashes.visible = drops.visible && s.splash > 0;
    jets.visible = lips.visible = splashes.visible && s.wet > 0;
    if (!motes.visible && !drops.visible) return;
    renderer.setRenderTarget(hdrRT);
    renderer.autoClear = false;
    renderer.render(spriteScene, camera);
    renderer.autoClear = true;
    renderer.setRenderTarget(null);
  };

  return { debug, renderer, context, camera, controls, lightNow, targets, setSize, free, roam, turn, setHull, drawHull, drawStudy, setDrips, drawSprites };
}
export type Stage = Awaited<ReturnType<typeof makeStage>>;
