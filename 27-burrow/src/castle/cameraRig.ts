import { DataTexture, FloatType, MathUtils, NearestFilter, PerspectiveCamera, RGBAFormat, RepeatWrapping, Vector3 } from "three/webgpu";
import { LOOP_LENGTH } from "./config";
import { riderPoseJS } from "./rider";
import { heightJS } from "./terrain";

// Shot keys in the rider's frame, evenly spaced over one loop (phase k/8).
// The hill crest is at phase 0.5, the valley floor at phase 0.
// Position is POLAR around the rider (distance + azimuth; 0° = straight behind,
// positive = to the right) so swings orbit the rider instead of cutting through.
//          dist  azim°   up  ahead lookUp lookSide fov  roll
type Key = [number, number, number, number, number, number, number, number];
// Every shot stays BEHIND the rider (|azim| ≤ ~26°) and looks down the path,
// so the castle and the next crest are always in frame: the viewer should feel
// the hills keep coming, never that a cut is hiding the loop seam.
const KEYS: Key[] = [
  [11.0, -16, 1.5, 10, 1.5, 0.0, 50, 0.0], // valley: low & wide behind-left, castle towering
  [7.4, 17, 1.3, 10, 1.35, -0.5, 54, -0.04], // drift across to behind-right
  [5.0, -14, 1.0, 11, 1.4, 0.5, 58, -0.08], // tight behind-left, wall on the right (ref shot)
  [7.6, -25, 0.75, 13, 1.15, 0.2, 52, 0.03], // grass-level, climbing towards the crest
  [9.0, -6, 3.8, 24, 0.5, 0.0, 50, 0.03], // crest: rise to reveal the next valley
  [12.0, 10, 2.4, 17, 1.0, 0.0, 50, -0.02], // descending, wide
  [5.2, -18, 1.0, 11, 1.4, 0.4, 57, 0.06], // swoop in low behind-left
  [8.6, -18, 1.3, 10, 1.45, 0.2, 53, 0.03], // ease back out
];

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function sampleKeys(phase: number): Key {
  const n = KEYS.length;
  const f = (((phase % 1) + 1) % 1) * n;
  const i = Math.floor(f);
  const t = f - i;
  const k0 = KEYS[(i - 1 + n) % n];
  const k1 = KEYS[i % n];
  const k2 = KEYS[(i + 1) % n];
  const k3 = KEYS[(i + 2) % n];
  return k1.map((_, j) => catmull(k0[j], k1[j], k2[j], k3[j], t)) as Key;
}

/** periodic "handheld" drift: integer frequencies only, so it loops */
function shake(phase: number, seed: number) {
  const a = phase * Math.PI * 2;
  return (
    Math.sin(a * 3 + seed) * 0.5 +
    Math.sin(a * 7 + seed * 2.3) * 0.3 +
    Math.sin(a * 13 + seed * 4.1) * 0.15 +
    Math.sin(a * 29 + seed * 1.7) * 0.05
  );
}

const _f = new Vector3();
const _r = new Vector3();
const _t = new Vector3();
const UP = new Vector3(0, 1, 0);

export function updateCamera(
  camera: PerspectiveCamera,
  phase: number,
  riderPos: Vector3,
  riderForward: Vector3,
) {
  const [dist, azim, up, ahead, lookUp, lookSide, fov, roll] = sampleKeys(phase);
  const az = MathUtils.degToRad(azim);
  const back = Math.cos(az) * dist;
  const side = Math.sin(az) * dist;
  // the camera frame follows a softened heading so the rider's weave reads on screen
  _f.set(riderForward.x * 0.45, 0, -1).normalize();
  _r.set(-_f.z, 0, _f.x);

  const pos = riderPos.clone().addScaledVector(_f, -back).addScaledVector(_r, side);
  const ground = heightJS(pos.x, pos.z);
  // ride the terrain under the camera, but keep some of the rider's height (smoother)
  const baseY = MathUtils.lerp(riderPos.y, ground, 0.6);
  pos.y = Math.max(baseY + up, ground + 0.35);
  pos.x += shake(phase, 1) * 0.07;
  pos.y += shake(phase, 2) * 0.05;

  _t.copy(riderPos).addScaledVector(_f, ahead).addScaledVector(_r, lookSide);
  _t.y += lookUp;
  _t.x += shake(phase, 3) * 0.12;
  _t.y += shake(phase, 4) * 0.08;

  camera.position.copy(pos);
  camera.up.copy(UP);
  camera.lookAt(_t);
  camera.rotateZ(roll + shake(phase, 5) * 0.012);
  if (Math.abs(camera.fov - fov) > 1e-3) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

/**
 * The camera's flight path over one loop, as a lookup by loop-local z:
 * texel u = fract(-z / LOOP_LENGTH) → (camera x, camera height above the ground, 0, 1).
 * The sunflowers use it to leave a corridor where the camera flies through the field
 * (instead of shrinking plants out of its way).
 */
export function bakeCameraPath(bins = 512) {
  const cam = new PerspectiveCamera();
  const N = bins * 8;
  const samples: { u: number; x: number; c: number }[] = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    const r = riderPoseJS(p * LOOP_LENGTH);
    updateCamera(cam, p, new Vector3(r.x, r.h, r.z), r.dir);
    const u = (((-cam.position.z / LOOP_LENGTH) % 1) + 1) % 1;
    samples.push({ u, x: cam.position.x, c: cam.position.y - heightJS(cam.position.x, cam.position.z) });
  }
  samples.sort((a, b) => a.u - b.u);
  const data = new Float32Array(bins * 4);
  let j = 0;
  for (let b = 0; b < bins; b++) {
    const u = (b + 0.5) / bins;
    while (j < samples.length - 1 && samples[j + 1].u < u) j++;
    const s0 = samples[j];
    const s1 = samples[(j + 1) % samples.length];
    const du = (s1.u - s0.u + 1) % 1 || 1e-6;
    const t = MathUtils.clamp((((u - s0.u) % 1) + 1) % 1 / du, 0, 1);
    data.set([MathUtils.lerp(s0.x, s1.x, t), MathUtils.lerp(s0.c, s1.c, t), 0, 1], b * 4);
  }
  const tex = new DataTexture(data, bins, 1, RGBAFormat, FloatType);
  tex.wrapS = RepeatWrapping;
  tex.magFilter = tex.minFilter = NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
