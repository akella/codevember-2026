// The ocean world, in the city's metres (the whale is as long as four blocks): blue depth, a sand floor where the streets were,
// drifting specks, and the whale, swimming along its heading after the swap.
import * as TSL from "three/tsl";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { caustics } from "./forest";
import {
  AdditiveBlending,
  AnimationMixer,
  Box3,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Object3D,
  PlaneGeometry,
  Scene,
  Vector3,
  type AnimationAction,
  SkinnedMesh,
  BufferAttribute,
  type Texture,
  type MeshStandardMaterial,
} from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, texture, vec2, vec4, varying, perspectiveDepthToViewZ, materialColor, clamp, select, positionWorld, positionLocal, positionWorldDirection, cameraPosition, vec3, float, fract, mix, smoothstep, max, uniform, fog, exp, length, sin, dot, pow, mx_noise_float, abs } = T;

export type Ocean = Awaited<ReturnType<typeof makeOcean>>;

// what the whale needs to wear the city: the city as the swap camera saw it, the whale's own depth from there, and how much
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Skin = { citySnap: Texture; whaleDepth: Texture; snapView: any; snapProj: any; sNear: any; sFar: any; k: any; glow: any; carve: any; full: any };

export async function makeOcean(url: string, whaleLength: number, skin: Skin, period = 54) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const causticsFine = (p: any, t: any) => caustics(p, t, period);
  const scene = new Scene();
  const uTime = uniform(0);

  // light from far above, cooled by the water; ambient from the bright surface
  const sun = new DirectionalLight(new Color(0.75, 0.95, 1.0), 3.2);
  sun.position.set(-200, 1000, 150);
  scene.add(sun, sun.target);
  scene.add(new HemisphereLight(new Color(0.35, 0.65, 0.8), new Color(0.02, 0.06, 0.09), 1.4));

  // water: the colour by depth and direction, toward the surface brighter; fog by distance, thicker than air
  const deep = vec3(0.008, 0.06, 0.1);
  const shallow = vec3(0.08, 0.42, 0.52);
  const water = Fn(([d]: any[]) => {
    const up = smoothstep(-0.6, 1.0, d.y);
    const c = mix(deep, shallow, pow(up, 1.6)).toVar();
    // the surface's bright window overhead
    c.addAssign(vec3(0.5, 0.85, 0.9).mul(pow(max(d.y, 0.0), 12.0).mul(1.2)));
    return c;
  });
  scene.backgroundNode = water(positionWorldDirection);
  const fogDensity = uniform(0.0011);
  const floorFog = uniform(0.011);
  scene.fogNode = Fn(() => {
    const d = positionWorld.sub(cameraPosition);
    // and thicker down by the floor, where the kelp is (stirred-up water): density + floorFog * e^(-y/H), integrated
    // along the ray, so the forest goes off into the blue while the open water above stays clear
    const H = 22.0;
    const y0 = cameraPosition.y;
    const y1 = positionWorld.y;
    const dy = y1.sub(y0);
    const e0 = exp(y0.div(-H));
    const e1 = exp(y1.div(-H));
    const avg = select(abs(dy).greaterThan(0.5), e0.sub(e1).mul(H).div(dy), e1);
    const k = float(1).sub(exp(length(d).mul(fogDensity.add(floorFog.mul(avg))).negate()));
    return T.fog(water(d.normalize()), k);
  })();
  void fog;

  // a sand floor where the streets were: soft ripples, caustic glints, deep in the fog
  const sand = new MeshStandardNodeMaterial({ roughness: 1 });
  sand.colorNode = Fn(() => {
    const p = positionWorld.xz;
    const fw = T.fwidth(p.x).add(T.fwidth(p.y)).max(1e-3);
    const n = mx_noise_float(vec3(p.mul(0.004), 0)).mul(0.5).add(0.5);
    const m = mx_noise_float(vec3(p.mul(0.05), 2.0)).mul(0.5).add(0.5);
    const rip = sin(p.x.mul(0.09).add(p.y.mul(0.03)).add(n.mul(6.0))).mul(0.5).add(0.5);
    // ripple marks a hand's width apart, bending with the noise, gone once a pixel spans them
    const bend = mx_noise_float(vec3(p.mul(0.08), 5.0)).mul(4.0);
    const marks = sin(p.x.mul(9.0).add(p.y.mul(4.0)).add(bend)).mul(0.5).add(0.5).mul(smoothstep(0.35, 0.08, fw));
    const speck = smoothstep(0.75, 0.95, mx_noise_float(vec3(p.mul(6.0), 9.0)).mul(0.5).add(0.5)).mul(smoothstep(0.2, 0.05, fw));
    const base = mix(vec3(0.16, 0.15, 0.12), vec3(0.24, 0.22, 0.17), rip.mul(0.35).add(n.mul(0.35)).add(m.mul(0.3)));
    return base.mul(mix(0.85, 1.08, marks)).mul(float(1).sub(speck.mul(0.35)));
  })();
  sand.emissiveNode = Fn(() => {
    const p = positionWorld.xz;
    const fw = T.fwidth(p.x).add(T.fwidth(p.y)).max(1e-3);
    const c = abs(mx_noise_float(vec3(p.mul(0.012), uTime.mul(0.25)))).oneMinus();
    const coarse = pow(c, 10.0).mul(0.3);
    // the fine net up close (its cells a couple of metres across), fading out where it would shimmer
    const fine = causticsFine(p, uTime).mul(smoothstep(0.6, 0.12, fw)).mul(0.32);
    return vec3(0.25, 0.6, 0.65).mul(coarse.add(fine));
  })();
  const floor = new Mesh(new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), sand);
  scene.add(floor);

  // marine snow: specks hanging in the water around the whale, drifting slowly
  const NS = 6000;
  const sp = new Float32Array(NS * 4);
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < NS; i++) sp.set([(rnd() - 0.5) * 2400, rnd() * 900 + 10, (rnd() - 0.5) * 2400, rnd()], i * 4);
  const speckG = new IcosahedronGeometry(0.9, 0);
  speckG.setAttribute("aSpeck", new InstancedBufferAttribute(sp, 4));
  const speckM = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const aS = attribute("aSpeck", "vec4");
  speckM.positionNode = Fn(() => {
    const drift = vec3(sin(uTime.mul(0.2).add(aS.w.mul(40.0))).mul(6.0), uTime.mul(-1.5 - 0).add(aS.w.mul(300.0)), 0);
    const p = aS.xyz.add(drift);
    const wrapped = vec3(p.x, fract(p.y.div(900)).mul(900).add(10), p.z);
    return positionLocal.mul(aS.w.mul(1.4).add(0.6)).add(wrapped);
  })();
  speckM.colorNode = vec3(0.5, 0.75, 0.78).mul(0.5);
  // gone near the lens, where one would fill the frame
  speckM.opacityNode = smoothstep(30.0, 90.0, length(positionWorld.sub(cameraPosition))).mul(0.35);
  const specks = new InstancedMesh(speckG, speckM, NS);
  specks.frustumCulled = false;

  // motes: fine stuff hanging in the water right round the eye, so moving through it reads as water. A box of them
  // goes with the camera, each wrapped into it, so they stay put in the world and stream past; faint, gone at the lens
  const NM = 5000;
  const BOX = 36;
  const mp = new Float32Array(NM * 4);
  for (let i = 0; i < NM; i++) mp.set([rnd() * BOX, rnd() * BOX, rnd() * BOX, rnd()], i * 4);
  const moteG = new IcosahedronGeometry(1, 0);
  moteG.setAttribute("aMote", new InstancedBufferAttribute(mp, 4));
  const moteM = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  const aM = attribute("aMote", "vec4");
  moteM.positionNode = Fn(() => {
    const w = (2 * Math.PI) / period;
    const ph = aM.w.mul(6.283);
    const drift = vec3(sin(uTime.mul(w * 3).add(ph)).mul(0.8), sin(uTime.mul(w * 2).add(ph.mul(2.0))).mul(0.6), T.cos(uTime.mul(w * 4).add(ph)).mul(0.8));
    const p = aM.xyz.add(drift);
    const rel = p.sub(cameraPosition).div(BOX);
    const c = cameraPosition.add(rel.sub(T.floor(rel)).sub(0.5).mul(BOX));
    return T.attribute("position").mul(aM.w.mul(0.025).add(0.012)).add(c);
  })();
  moteM.colorNode = vec3(0.55, 0.72, 0.7);
  moteM.opacityNode = Fn(() => {
    const d = length(positionWorld.sub(cameraPosition));
    return smoothstep(0.8, 2.5, d).mul(smoothstep(BOX * 0.5, BOX * 0.3, d)).mul(0.22);
  })();
  const motes = new InstancedMesh(moteG, moteM, NM);
  motes.frustumCulled = false;
  scene.add(motes);
  scene.add(specks);

  // the whale, sized and laid along +x, its swim cycle on a mixer the page sets
  const gltf = await new GLTFLoader().loadAsync(url);
  const model = gltf.scene;
  const holder = new Group(); // heading and place
  const fit = new Group(); // the model's own size and axes
  fit.add(model);
  holder.add(fit);
  scene.add(holder);
  model.traverse((o: Object3D) => {
    const m = o as Mesh;
    if (m.isMesh) {
      m.frustumCulled = false;
      m.layers.enable(1);
    }
  });
  // the city on the whale's skin: each skin point looks up the city picture where the swap camera saw that point at the swap
  // (its place then is kept per vertex in aT), so the picture is stuck to the skin and swims with it
  const tCity = texture(skin.citySnap);
  const tDepth = texture(skin.whaleDepth);
  const skinned: SkinnedMesh[] = [];
  model.traverse((o: Object3D) => {
    const m = o as SkinnedMesh;
    const old = m.material as MeshStandardMaterial;
    if (!m.isMesh || !old || !old.map) return;
    const n = m.geometry.attributes.position.count;
    m.geometry.setAttribute("aT", new BufferAttribute(new Float32Array(n * 3), 3));
    const mat = new MeshStandardNodeMaterial();
    for (const k of ["map", "normalMap", "normalScale", "roughnessMap", "metalnessMap", "roughness", "metalness", "color", "emissive", "emissiveMap", "aoMap", "side", "transparent", "opacity", "alphaTest"] as const)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((old as any)[k] !== undefined) (mat as any)[k] = (old as any)[k]?.clone?.() ?? (old as any)[k];
    if (old.map) mat.map = old.map;
    if (old.normalMap) mat.normalMap = old.normalMap;
    if (old.roughnessMap) mat.roughnessMap = old.roughnessMap;
    if (old.metalnessMap) mat.metalnessMap = old.metalnessMap;
    const aT = attribute("aT", "vec3");
    const lum = (c: any) => dot(c, vec3(0.2126, 0.7152, 0.0722));
    // where the swap camera saw this bit of skin, and whether it saw it at all (not the far side, not under a fin)
    const sv = skin.snapView.mul(vec4(aT, 1));
    const clip = skin.snapProj.mul(sv);
    const n2 = clip.xy.div(clip.w);
    const uvS = vec2(n2.x.mul(0.5).add(0.5), n2.y.mul(-0.5).add(0.5));
    const seen = Fn(() => {
      const zd = perspectiveDepthToViewZ(tDepth.sample(uvS).x, skin.sNear, skin.sFar);
      const inFrame = select(uvS.x.greaterThan(0).and(uvS.x.lessThan(1)).and(uvS.y.greaterThan(0)).and(uvS.y.lessThan(1)), 1.0, 0.0);
      return smoothstep(zd.sub(14.0), zd.sub(4.0), sv.z).mul(inFrame);
    });
    mat.colorNode = Fn(() => {
      const city = tCity.sample(uvS).rgb;
      // the city's fine structure (windows, tower edges, streets): its brightness against the average a few texels round
      const o = float(2.5 / 2048);
      const around = lum(tCity.sample(uvS.add(vec2(o, 0))).rgb)
        .add(lum(tCity.sample(uvS.sub(vec2(o, 0))).rgb))
        .add(lum(tCity.sample(uvS.add(vec2(0, o))).rgb))
        .add(lum(tCity.sample(uvS.sub(vec2(0, o))).rgb))
        .mul(0.25);
      const L = lum(city);
      const detail = clamp(L.sub(around).div(around.add(0.25)), -1, 1);
      const tone = L.div(L.add(0.45));
      const base = materialColor.rgb;
      // cut into the skin: lighter and darker lines where the buildings had them, the broad light and dark, a little colour
      const carved = base.mul(mix(0.55, 1.45, tone)).mul(detail.mul(skin.carve).add(1)).add(vec3(0.05, 0.07, 0.08).mul(max(detail, 0).mul(skin.carve)));
      const tinted = mix(carved, city.mul(0.5).add(carved.mul(0.5)), 0.3);
      return mix(base, tinted, clamp(seen().mul(skin.k), 0, 1));
    })();
    mat.emissiveNode = Fn(() => {
      // lit windows glow on as specks of light in the skin
      const c = tCity.sample(uvS).rgb;
      const warm = max(c.r.sub(c.b.mul(1.6)), 0.0);
      return vec3(0.35, 0.9, 1.0).mul(warm.mul(skin.glow).mul(seen()).mul(skin.k));
    })();
    // all city: where the swap camera saw the skin, the city's own picture, unlit and clear of the water's haze,
    // so at the swap the whale is the buildings exactly and starts to swim as them
    mat.outputNode = Fn(() => {
      const photo = vec4(tCity.sample(uvS).rgb, 1);
      return mix(T.output, photo, clamp(seen().mul(skin.full), 0, 1));
    })();
    m.material = mat;
    skinned.push(m);
  });
  const mixer = new AnimationMixer(model);
  const clip = gltf.animations[0];
  let action: AnimationAction | null = null;
  if (clip) {
    action = mixer.clipAction(clip);
    action.play();
  }
  mixer.setTime(0);
  model.updateMatrixWorld(true);
  const bb = new Box3().setFromObject(model, true);
  const size = bb.getSize(new Vector3());
  const centre = bb.getCenter(new Vector3());
  // the longest side is its length; put it along +x
  const longZ = size.z > size.x;
  const len = Math.max(size.x, size.z);
  model.position.sub(centre);
  fit.scale.setScalar(whaleLength / len);
  if (longZ) fit.rotation.y = Math.PI / 2;

  // keep where every skin vertex is now (call with the whale posed at the swap)
  const keepSkin = () => {
    const v = new Vector3();
    for (const m of skinned) {
      const a = m.geometry.getAttribute("aT") as BufferAttribute;
      m.updateMatrixWorld(true);
      for (let i = 0; i < a.count; i++) {
        m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
        a.setXYZ(i, v.x, v.y, v.z);
      }
      a.needsUpdate = true;
    }
  };

  // the kept skin places, thinned out (for laying things just behind the whale)
  const skinPoints = (step = 7) => {
    const out: Vector3[] = [];
    for (const m of skinned) {
      const a = m.geometry.getAttribute("aT") as BufferAttribute;
      for (let i = 0; i < a.count; i += step) out.push(new Vector3(a.getX(i), a.getY(i), a.getZ(i)));
    }
    return out;
  };

  return {
    motes,
    scene,
    holder,
    keepSkin,
    skinPoints,
    water,
    fit,
    mixer,
    clipLength: clip ? clip.duration : 1,
    floor,
    specks,
    fogDensity,
    floorFog,
    credit: (gltf.asset as { extras?: { author?: string; title?: string; license?: string; source?: string } }).extras,
    update(sec: number) {
      uTime.value = sec;
    },
  };
}
