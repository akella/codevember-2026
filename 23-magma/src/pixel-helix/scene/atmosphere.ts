import {
  attribute,
  float,
  fract,
  positionLocal,
  sin,
  cos,
  smoothstep,
  vec3,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
} from "three/webgpu";
import { RAMP } from "../pixel/ramps";
import { LOOP, TAU, mulberry32 } from "./helix";
import { emissiveOutput, uFlex, uWind } from "./shared";

/**
 * Petals drifting down past the tower. Each one is a single tiny quad whose
 * whole life is a function of the loop phase: fall, sway, fade, start again.
 * They live in world space (they do not shrink with the spiral), which is
 * what gives the zoom something still to be measured against.
 */
export function createPetals(count = 150) {
  const rng = mulberry32(404);
  const pos: number[] = [];
  const org: number[] = [];
  const par: number[] = [];
  const tone: number[] = [];
  const top = 11;

  for (let i = 0; i < count; i++) {
    // a ring around the tower, denser near it
    const a = rng() * TAU;
    const r = 3 + Math.pow(rng(), 0.7) * 17;
    const height = 13 + rng() * 9;
    // whole falls per loop: ~0.9 units/s, like a petal rather than a stone
    const falls = Math.max(1, Math.round((0.9 * LOOP.seconds) / height));
    const seed = rng();
    const sway = 0.35 * (0.6 + 0.8 * rng());
    const size = 0.06 + rng() * 0.05;
    const t = 0.42 + rng() * 0.4;
    const yaw = rng() * TAU;
    const c = Math.cos(yaw) * size;
    const s = Math.sin(yaw) * size;
    // a tilted diamond
    const quad = [
      [c, 0, s],
      [-s * 0.6, size * 0.5, c * 0.6],
      [-c, 0, -s],
      [c, 0, s],
      [-c, 0, -s],
      [s * 0.6, -size * 0.5, -c * 0.6],
    ];
    for (const v of quad) {
      pos.push(v[0], v[1], v[2]);
      org.push(Math.cos(a) * r, top + rng() * 0.01, Math.sin(a) * r);
      par.push(seed, falls, height);
      tone.push(t, sway);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("aOrigin", new BufferAttribute(new Float32Array(org), 3));
  geo.setAttribute("aParams", new BufferAttribute(new Float32Array(par), 3));
  geo.setAttribute("aTone", new BufferAttribute(new Float32Array(tone), 2));

  const aOrigin = attribute("aOrigin", "vec3");
  const aParams = attribute("aParams", "vec3"); // seed, falls per loop, height
  const aTone = attribute("aTone", "vec2"); // swatch, sway width

  // progress through one fall, on the same held clock as the foliage
  const k = fract(uWind.mul(aParams.y).add(aParams.x));
  const ph = aParams.x;
  // shrink to nothing at both ends, so the jump back to the top is unseen
  const grow = smoothstep(0.0, 0.05, k).mul(smoothstep(1.0, 0.92, k));
  const drift = k.mul(aParams.z).mul(0.35);

  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  mat.fog = false;
  mat.positionNode = aOrigin
    .add(
      vec3(
        sin(k.mul(11).add(ph.mul(40)))
          .mul(aTone.y)
          .add(uFlex.x.mul(drift)),
        k.mul(aParams.z).negate(),
        cos(k.mul(7).add(ph.mul(23)))
          .mul(aTone.y)
          .mul(0.6)
          .add(uFlex.y.mul(drift)),
      ),
    )
    .add(positionLocal.mul(grow));
  mat.outputNode = emissiveOutput(RAMP.blossom, float(aTone.x));

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false; // positions come from the shader, not the buffer
  return mesh;
}
