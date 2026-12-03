// An easy breeze through the hazel: where a place of the bush is moved to, from where it is and the time alone.
// Slow gusts cross the bush along the wind as travelling waves, and a small quick flutter differs from leaf to leaf
// (a field of short waves, smooth enough that a leaf stays on its twig). Nothing moves at the nest, which sits in
// the branches; the further out and the higher, the freer. Every wave makes whole turns in a loop, so it closes.
import { dot, float, length, sin, smoothstep, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type V3 = Node<"vec3">;
const TAU = Math.PI * 2;

export const breezeU = {
  phase: uniform(0), // 0..1 of the page's loop
  strength: uniform(1),
  flutter: uniform(1),
};

const WIND = [0.94, 0.33, 0]; // from the left, a little towards the eye
const SWAY = 0.007, // metres, where the bush is free
  FLUTTER = 0.0013;

/** how far a place of the bush is moved from where it grows */
export const breeze = (p: V3): V3 => {
  const t = breezeU.phase.mul(TAU);
  const free = smoothstep(0.12, 0.5, length(p.sub(vec3(0, 0, 0.03)))).mul(smoothstep(-0.8, 0.15, p.z));
  const along = dot(p, vec3(...WIND));
  // gusts of 12, 8 and 4.8 seconds (in a loop of 24)
  const g1 = sin(t.mul(2).sub(along.mul(3.1)).add(p.z.mul(1.3)));
  const g2 = sin(t.mul(3).sub(along.mul(5.3)).add(p.y.mul(2.1)).add(1.7));
  const g3 = sin(t.mul(5).add(dot(p, vec3(-4.1, 6.3, 3.7))).add(0.6));
  const push = float(0.25).add(g1.mul(0.6)).add(g2.mul(0.35));
  const sway = vec3(...WIND)
    .mul(push)
    .add(vec3(-WIND[1], WIND[0], 0).mul(g3.mul(0.35)))
    .add(vec3(0, 0, -0.25).mul(push.mul(push)))
    .mul(SWAY);
  // the flutter is livelier in a gust
  const quick = vec3(sin(t.mul(11).add(dot(p, vec3(47, 31, 23)))), sin(t.mul(13).add(dot(p, vec3(-29, 43, 37))).add(2)), sin(t.mul(17).add(dot(p, vec3(31, -41, 53))).add(4)));
  const flutter = quick.mul(float(0.45).add(g2.mul(0.3)).add(g1.mul(0.25))).mul(breezeU.flutter.mul(FLUTTER));
  return sway.add(flutter).mul(free).mul(breezeU.strength) as V3;
};
