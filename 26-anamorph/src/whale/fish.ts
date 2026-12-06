// A school of mackerel swimming low over the sand, about one of them (the hero, instance 0), which the camera rides
// beside into the second swap: at that moment the hero is where the truck is, at the truck's speed, its whole outline
// on the truck's box. The fish is the Fish Kit's saba (CC0, a photographed mackerel, public/models/saba.glb); when it
// is not given, a fish built here. Each is bent by a travelling wave in the vertex stage; where it is and which way it
// faces come from the CPU.
import * as TSL from "three/tsl";
import { BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial, SRGBColorSpace, SphereGeometry, Vector3, type Texture } from "three/webgpu";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, uniform, vec3, float, mix, smoothstep, sin, cos, abs, max, fract } = T;

export const FISH_LENGTH = 1.22; // of the unit fish, snout at +0.5, tail tips at -0.72

export type Saba = { geometry: BufferGeometry; map: Texture; height: number };
/** the saba, scaled to length 1 along +x (snout at +0.5, tail tips at -0.5), centred on its body */
export async function loadSaba(url: string): Promise<Saba> {
  const g = await new GLTFLoader().loadAsync(url);
  let mesh: Mesh | undefined;
  g.scene.traverse((o) => {
    if ((o as Mesh).isMesh && !mesh) mesh = o as Mesh;
  });
  const geo = mesh!.geometry.clone();
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const L = b.max.x - b.min.x;
  geo.translate(-(b.max.x + b.min.x) / 2, -(b.max.y + b.min.y) / 2, 0);
  geo.scale(1 / L, 1 / L, 1 / L);
  geo.computeBoundingBox();
  const map = (mesh!.material as MeshStandardNodeMaterial).map!;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return { geometry: geo, map, height: (b.max.y - b.min.y) / L };
}

// a unit fish along +x: a squashed sphere tapering to the tail, a forked tail and a dorsal fin
function fishGeometry() {
  const body = new SphereGeometry(0.5, 32, 16).toNonIndexed();
  const p = body.attributes.position as BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const u = x / 0.5; // -1 tail .. 1 snout
    const s = (a: number, b: number, v: number) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const taper = 0.22 + 0.78 * s(-1, 0.15, u); // thin before the tail, deepest just ahead of the middle
    const snout = 1 - 0.25 * s(0.55, 1, u);
    p.setXYZ(i, x, p.getY(i) * 0.27 * taper * snout, p.getZ(i) * 0.15 * taper * snout);
  }
  body.computeVertexNormals();
  const fin = (pts: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pts), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array((pts.length / 3) * 3).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array((pts.length / 3) * 2), 2));
    return g;
  };
  // prettier-ignore
  const tail = fin([
    -0.47, 0.02, 0, -0.74, 0.22, 0, -0.63, 0, 0,
    -0.47, -0.02, 0, -0.63, 0, 0, -0.74, -0.2, 0,
    -0.47, 0.02, 0, -0.63, 0, 0, -0.47, -0.02, 0,
  ]);
  const dorsal = fin([0.08, 0.11, 0, -0.12, 0.27, 0, -0.2, 0.09, 0]);
  const belly = fin([-0.12, -0.08, 0, -0.26, -0.17, 0, -0.3, -0.06, 0]);
  return mergeGeometries([body, tail, dorsal, belly])!;
}

export type School = ReturnType<typeof makeSchool>;

export function makeSchool(count = 80, saba?: Saba, heroLength = 4.1) {
  const L0 = saba ? 1 : FISH_LENGTH;
  const geo = saba ? saba.geometry.clone() : fishGeometry();
  const aPos = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
  const aFish = new InstancedBufferAttribute(new Float32Array(count * 4), 4); // yaw, size, seed, beat
  geo.setAttribute("aPos", aPos);
  geo.setAttribute("aFish", aFish);
  const uSec = uniform(0);
  const mat = saba
    ? new MeshStandardNodeMaterial({ side: DoubleSide, roughness: 0.3, metalness: 0.2, map: saba.map, alphaTest: 0.5 })
    : new MeshStandardNodeMaterial({ side: DoubleSide, roughness: 0.32, metalness: 0.55 });
  const raw = attribute("position", "vec3"); // the unit fish, before anything moves it
  const F = attribute("aFish", "vec4");
  const P = attribute("aPos", "vec3");
  // the body bends more toward the tail, the wave running from head to tail
  const toTail = saba ? smoothstep(0.3, -0.5, raw.x) : smoothstep(0.35, -0.74, raw.x);
  const wave = sin(uSec.mul(F.w).add(F.z.mul(40.0)).sub(raw.x.mul(5.5)));
  const bent = vec3(raw.x, raw.y, raw.z.add(toTail.mul(toTail).mul(0.13).mul(wave)).add(wave.mul(0.012)));
  // the instance matrix carries only the turn (for the normals); the whole move is done here, from the raw fish
  mat.positionNode = Fn(() => {
    const c = cos(F.x);
    const s = sin(F.x);
    const q = bent.mul(F.y);
    return vec3(q.x.mul(c).add(q.z.mul(s)), q.y, q.z.mul(c).sub(q.x.mul(s))).add(P);
  })();
  if (!saba) mat.colorNode = Fn(() => {
    // dark blue back, silver belly, faint bars, a dark eye
    const h = raw.y.div(max(abs(raw.y).add(abs(raw.z)), 1e-3)).mul(0.5).add(0.5);
    const back = vec3(0.05, 0.12, 0.2);
    const silver = vec3(0.72, 0.78, 0.8);
    const col = mix(silver, back, smoothstep(0.45, 0.75, h)).toVar();
    const bars = smoothstep(0.6, 0.9, sin(raw.x.mul(46.0).add(raw.y.mul(10.0))).mul(0.5).add(0.5)).mul(smoothstep(0.5, 0.7, h)).mul(smoothstep(-0.5, 0.0, raw.x));
    col.assign(mix(col, vec3(0.02, 0.04, 0.07), bars.mul(0.6)));
    const eye = smoothstep(0.03, 0.02, vec3(raw.x.sub(0.36), raw.y.sub(0.02), 0).length()).mul(smoothstep(0.02, 0.05, abs(raw.z)));
    col.assign(mix(col, vec3(0.01), eye));
    const fin = smoothstep(0.003, 0.0, abs(raw.z)).mul(smoothstep(-0.44, -0.5, raw.x).add(smoothstep(0.08, 0.1, raw.y)));
    return mix(col, vec3(0.1, 0.16, 0.22), fin.clamp(0, 1));
  })();
  void fract;
  void float;
  const mesh = new InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.castShadow = false;

  // the school about the hero, where it is at the second swap: a band between the hero and the reef (whose face is
  // reefZ behind the hero) and a loose layer over the reef; never between the camera (on the hero's +z side) and the
  // hero. Each swims slower than the hero, so riding beside the hero they stream back past it, as the city will.
  let s = 5;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  type F = { off: Vector3; size: number; seed: number; beat: number; w: Vector3; speed: number };
  const fish: F[] = [];
  fish.push({ off: new Vector3(0, 0, 0), size: heroLength, seed: 0.37, beat: 7, w: new Vector3(), speed: -1 });
  const reefZ = -4.8;
  while (fish.length < count) {
    const band = rnd() < 0.45;
    const off = band ? new Vector3((rnd() - 0.5) * 130, 0.8 + 4.5 * rnd(), reefZ + 1.1 + 1.6 * rnd()) : new Vector3((rnd() - 0.5) * 130, 8 + Math.pow(rnd(), 1.3) * 12, -26 * rnd() + 3);
    const tooClose = fish.some((f) => f.off.distanceTo(off) < (band ? 2.6 : 3.4));
    if (tooClose) continue;
    fish.push({ off, size: band ? 1.3 + 1.2 * rnd() : 1.6 + 1.5 * rnd(), seed: rnd(), beat: 6 + 3 * rnd(), w: new Vector3(rnd(), rnd(), rnd()), speed: 5.5 + 4.5 * rnd() });
  }
  const m = new Matrix4();
  const p = new Vector3();
  // heroAtSwap: the hero fish's middle at the second swap; dir: which way it swims (unit, in the ground plane);
  // heroSpeed: its speed (the other fish keep their own)
  function update(sec: number, heroAtSwap: Vector3, dir: Vector3, swap: number, heroSpeed: number) {
    uSec.value = sec;
    const yaw0 = Math.atan2(-dir.z, dir.x);
    fish.forEach((f, i) => {
      // each fish wanders a little about its line, and turns a little with it
      const a = f.w.x * 6.28 + sec * (0.25 + 0.2 * f.w.y);
      const b = f.w.z * 6.28 + sec * (0.2 + 0.15 * f.w.x);
      const wx = i ? Math.sin(a) * 1.2 : 0;
      const wy = i ? Math.sin(b) * 0.35 : 0;
      const wz = i ? Math.cos(a * 0.8 + b) * 0.3 : 0;
      p.copy(heroAtSwap)
        .add(f.off)
        .addScaledVector(dir, (i ? f.speed : heroSpeed) * (sec - swap))
        .add(new Vector3(wx, wy, wz));
      if (i) p.y = Math.max(p.y, 0.2 * f.size); // clear of the sand (the hero keeps exactly the car's height)
      const yaw = yaw0 + (i ? Math.cos(a) * 0.08 : 0);
      aPos.setXYZ(i, p.x, p.y, p.z);
      aFish.setXYZW(i, yaw, f.size / L0, f.seed, f.beat * (i ? f.speed / heroSpeed : 1) ** 0.5);
      m.makeRotationY(yaw);
      mesh.setMatrixAt(i, m);
    });
    aPos.needsUpdate = true;
    aFish.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
  }
  // the hero left out of a picture (the mural: the hero is printed on the truck, not painted on the wall it passes)
  function showHero(on: boolean) {
    aFish.setY(0, on ? fish[0].size / L0 : 0);
    aFish.needsUpdate = true;
  }
  return { mesh, update, showHero };
}
