// Dust and pollen in the air (canopy.html): a few thousand motes about the eye, each a tiny soft spot that shows only
// where the sun reaches it (the same sun the shafts see), brightest looking towards the sun and twinkling as it
// tumbles. Their places repeat along the wood every `P` metres, as the wood does, and every motion is whole cycles of
// the loop, so the loop still closes: each mote is drawn at its copy in the stretch ahead of the eye, faded in and
// out at the stretch's ends.
import { Fn, abs, cameraPosition, dot, float, fract, hash, instanceIndex, length, max, mix, normalize, pow, positionGeometry, smoothstep, sin, uniform, uv, vec3, vec4, varyingProperty } from "three/tsl";
import type { Node } from "three/webgpu";
import { AdditiveBlending, DoubleSide, Mesh, NodeMaterial, PlaneGeometry, Vector3 } from "three/webgpu";

type V3 = Node<"vec3">;
const TAU = Math.PI * 2;

export type MoteOptions = {
  count?: number;
  P: number; // the stretch (metres along y)
  loop: number; // seconds
  sunDir: V3;
  sunE: V3;
  sunAt: (p: V3) => V3; // what reaches a place of the sun
};

export function createMotes(o: MoteOptions) {
  const N = o.count ?? 5000;
  const U = {
    time: uniform(0),
    eye: uniform(new Vector3()),
    right: uniform(new Vector3(1, 0, 0)),
    up: uniform(new Vector3(0, 0, 1)),
    size: uniform(0.022), // metres across
    gain: uniform(60),
    tint: uniform(new Vector3(1, 0.97, 0.9)),
    snow: uniform(0), // 0 dust .. 1 snow: falling, larger, lit by the sky too
    snowSky: uniform(new Vector3(0.5, 0.55, 0.6)), // the light a flake has from the sky
  };
  const vLight = varyingProperty("vec3", "vMoteLight");
  const h = (k: number) => hash(float(instanceIndex).mul(7.31).add(k * 13.7));
  const material = new NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = AdditiveBlending;
  material.side = DoubleSide;
  material.positionNode = Fn(() => {
    const t01 = U.time.div(o.loop);
    // its home in the stretch: across the lane (out to 8 m either side, more near), up to 15 m
    const sx = h(1).mul(2).sub(1);
    const home = vec3(sx.mul(abs(sx)).mul(8), h(2).mul(o.P), pow(h(3), 1.4).mul(15).add(0.3));
    // wandering: whole cycles of the loop, each mote its own
    const w = (k: number, n: number, a: number) => sin(t01.mul(TAU).mul(float(n).add(h(k).mul(2).floor())).add(h(k + 1).mul(TAU))).mul(a);
    const p = home.add(vec3(w(4, 1, 0.5), w(6, 1, 0.6), w(8, 2, 0.35))).toVar();
    // snow: each flake falls the 15 m once a loop (0.8 m/s: a whole cycle, so the loop closes), from where it would be
    // as dust, swaying more, and fades in at the top and out at the bottom
    const fall = fract(h(3).sub(t01)).mul(15);
    const flake = vec3(home.x.add(w(4, 2, 0.9)), home.y.add(w(6, 1, 0.9)), fall.add(0.3));
    const fadeZ = mix(float(1), smoothstep(0, 1.5, fall).mul(smoothstep(15, 13, fall)), U.snow);
    p.assign(mix(p, flake, U.snow));
    // the copy in the stretch from 2 m behind the eye on
    const rel = fract(p.y.sub(U.eye.y).add(2).div(o.P)).mul(o.P);
    p.y.assign(U.eye.y.sub(2).add(rel));
    const fade = smoothstep(0, 2, rel).mul(smoothstep(o.P, o.P - 4, rel));
    // lit: the sun where it is, scattered forward (towards the sun the most), twinkling as it turns
    const v = normalize(p.sub(cameraPosition));
    const towards = max(dot(v, o.sunDir), 0);
    const phase = pow(towards, 8).mul(3).add(towards.mul(0.4)).add(0.05);
    const twinkle = pow(sin(t01.mul(TAU).mul(h(10).mul(30).add(20).floor()).add(h(11).mul(TAU))).mul(0.5).add(0.5), 3).mul(0.85).add(0.15);
    const dust = o.sunAt(p).mul(o.sunE).mul(vec3(U.tint)).mul(phase.mul(twinkle).mul(U.gain).mul(0.004));
    // (a flake: the sun where it is, as it scatters every way, and the sky's light on it)
    const snowL = o.sunAt(p).mul(o.sunE).mul(0.35).add(vec3(U.snowSky).mul(2.8)).mul(U.gain.mul(0.004));
    vLight.assign(mix(dust, snowL, U.snow).mul(fade).mul(fadeZ));
    // a spot facing the eye, at least a pixel and a half wide however far (smaller ones are drawn dimmer instead)
    const dist = length(p.sub(cameraPosition));
    const sz = U.size.mul(mix(float(1), float(2), U.snow));
    const s = max(sz, dist.mul(0.0022));
    vLight.mulAssign(pow(sz.div(s), 2));
    return p.add(vec3(U.right).mul(positionGeometry.x.mul(s))).add(vec3(U.up).mul(positionGeometry.y.mul(s)));
  })();
  material.colorNode = Fn(() => {
    const d = length(uv().sub(0.5)).mul(2);
    const spot = smoothstep(1, 0, d).pow(2);
    return vec4(vLight.mul(spot), 1);
  })();
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.count = N;
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  /** each frame: the eye (its place and its right and up) and the time */
  const update = (camera: { position: Vector3; matrixWorld: { elements: number[] } }, time: number) => {
    const e = camera.matrixWorld.elements;
    U.eye.value.copy(camera.position);
    U.right.value.set(e[0], e[1], e[2]).normalize();
    U.up.value.set(e[4], e[5], e[6]).normalize();
    U.time.value = time;
  };
  void mix;
  return { mesh, U, update };
}
