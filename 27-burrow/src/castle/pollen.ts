import { AdditiveBlending, BufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import {
  Fn,
  cross,
  floor,
  hash,
  instanceIndex,
  mix,
  positionLocal,
  sin,
  smoothstep,
  uv,
  vec3,
  vec4,
  varyingProperty,
  float,
  mrt,
  step,
} from "three/tsl";
import { LOOP_SECONDS, NOISE_TILE, WIND_TILES_PER_LOOP } from "./config";
import { U, type N } from "./globals";
import { worldPosition } from "./lighting";
import { curvature, terrainTSL } from "./terrain";

/**
 * Pollen / seed fluff drifting with the wind. Particles live in a box of
 * NOISE_TILE metres that wraps around the camera; per loop the wind carries
 * them a whole number of boxes, so the motion loops seamlessly.
 */
export function createPollen(count = 2600) {
  const geo = new InstancedBufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  geo.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  geo.instanceCount = count;

  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  mat.fog = false;
  const vA = varyingProperty("float", "vPollenA");
  const S = NOISE_TILE;

  mat.positionNode = worldPosition(() => {
    const i = instanceIndex;
    const r = (k: number) => hash(i.mul(5).add(k + 9000));
    const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
    // drift: whole boxes per loop along the wind, plus a slow periodic swirl
    const [wx, wz] = WIND_TILES_PER_LOOP;
    const ph = U.phase;
    const base = vec3(r(0), r(1), r(2)).mul(S);
    const drift = vec3(float(wx * S).mul(ph), 0, float(wz * S).mul(ph));
    const swirl = vec3(sin(T.mul(3).add(r(3).mul(6.28))), sin(T.mul(5).add(r(4).mul(6.28))).mul(0.5), sin(T.mul(4).add(r(5).mul(6.28)))).mul(0.9);
    const p = base.add(drift).toVar();
    // wrap the box around the camera
    const c = U.camPos;
    p.x.assign(p.x.sub(floor(p.x.sub(c.x).div(S).add(0.5)).mul(S)));
    p.z.assign(p.z.sub(floor(p.z.sub(c.z).div(S).add(0.5)).mul(S)));
    const ground = terrainTSL(p.x, p.z, float(0)).x;
    const world = vec3(p.x, ground.add(r(2).mul(r(2)).mul(9)).add(0.2), p.z).add(swirl);
    const d = world.sub(c).length();
    vA.assign(smoothstep(0.6, 2.5, d).mul(float(1).sub(smoothstep(12, 19, d))).mul(sin(T.mul(9).add(r(6).mul(6.28))).mul(0.35).add(0.65)));
    // camera-facing billboard
    // (collapsed when it is invisible anyway: a fluff passing a few cm from the lens would
    // otherwise cover a big patch of the screen)
    const size = mix(0.01, 0.028, r(7)).mul(step(0.6, d));
    const toCam = c.sub(world).normalize();
    const right = cross(vec3(0, 1, 0), toCam).normalize();
    const up = cross(toCam, right);
    const q = world.add(right.mul(positionLocal.x.mul(size))).add(up.mul(positionLocal.y.mul(size)));
    return vec3(q.x, q.y.sub(curvature(q)), q.z);
  });

  mat.colorNode = Fn(() => {
    const d = uv().sub(0.5).length().mul(2);
    const a = smoothstep(1, 0.0, d).pow(2).mul(vA);
    return vec4(vec3(1.0, 0.97, 0.85).mul(a).mul(1.6), a);
  })();

  // additive and nearly invisible: it must not add its own motion to the velocity buffer
  // (the blur would smear the scene inside its quad)
  (mat as N).mrtNode = mrt({ velocity: vec4(0) });

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.name = "pollen";
  return mesh;
}
