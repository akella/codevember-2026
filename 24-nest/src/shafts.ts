// Light shafts in the wood's haze (canopy.html): for every pixel, a march from the eye through the air to whatever
// it sees, adding at each step what the haze there scatters towards the eye. The sun's share is what the leaves and
// trunks leave of it at that very place (the sun maps of src/sun.ts, one texel each), so the air is bright where a
// gap lets the sun through and dark behind every crown and trunk: the shafts. The sky's share has no shadow.
//
// At half size (a node of the picture's own graph, so it runs after the scene is drawn), the steps spread by a
// per-pixel offset that turns each frame. Read back at full size by depth, so a trunk's edge takes no light from
// the air beside it.
import { Fn, Loop, abs, cos, hash, mod, sin, dot, exp, float, floor, fract, int, max, min, mix, normalize, perspectiveDepthToViewZ, pow, rtt, screenCoordinate, screenUV, smoothstep, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Camera, Node } from "three/webgpu";
import { HalfFloatType, Vector2, Vector3 } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";

type V3 = Node<"vec3">;
type F = Node<"float">;
/* eslint-disable @typescript-eslint/no-explicit-any */
type A = any;

export type ShaftOptions = {
  depth: Node; // the picture's depth texture node
  sunDir: Node<"vec3">;
  sunE: Node<"vec3">; // the sun's irradiance
  sunAt: (p: V3) => V3; // what reaches a place in the air of the sun (0..1 each colour)
  sky: V3; // what the haze scatters towards the eye of the sky's light all round (radiance, before density)
  // drifting mist: the haze thicker and thinner in patches. Repeats along y every `P` metres (as the wood does) and
  // drifts round a loop in `loop` seconds, so the loop still closes
  P?: number;
  loop?: number;
};

export function createShafts(o: ShaftOptions) {
  const U = {
    density: uniform(0.03), // per metre, at the floor
    height: uniform(18), // metres up over which a part of the haze thins to 1/e
    g: uniform(0.72), // forward scattering of the bright lobe
    g2: uniform(0.15), // and of a broad one
    mixG: uniform(0.75), // the bright lobe's share
    steps: uniform(32, "int"),
    far: uniform(80), // metres the march goes at most (the sky)
    shadowed: uniform(1), // 0: the sun everywhere (a check)
    top: uniform(32), // metres: the haze ends about the crowns' tops
    clear: uniform(0), // metres from the eye over which the haze comes in (a look: the bird near us stays black)
    sun: uniform(1),
    tint: uniform(new Vector3(1, 1, 1)), // the sun's colour in the haze (the picture's look, not physics: teal shafts)
    skyGain: uniform(1),
    frame: uniform(0),
    full: uniform(new Vector2(1, 1)), // the picture's size in pixels
    near: uniform(0.05), // the scene camera's (in a pass of the picture, cameraNear is the quad's)
    farPlane: uniform(300),
    pos: uniform(new Vector3()),
    mist: uniform(0.7), // 0 even haze .. 1 patches from a third to twice as thick
    mistSize: uniform(4.5), // metres across a patch
    time: uniform(0),
    f: uniform(new Vector3(0, 1, 0)),
    r: uniform(new Vector3(1, 0, 0)),
    u: uniform(new Vector3(0, 0, 1)),
  };
  const hg = (cos: F, g: F) => g.mul(g).oneMinus().div(pow(g.mul(g).add(1).sub(g.mul(cos).mul(2)), 1.5)).mul(1 / (4 * Math.PI));
  // thinner higher up, and none over the crowns (the haze is the wood's own; open air above is clear)
  const densityAt = (z: F) => U.density.mul(exp(max(z, 0).div(U.height).negate()).mul(0.6).add(0.4)).mul(smoothstep(U.top, U.top.sub(8), z));
  // value noise, its cells repeating along y every P (a whole number of them), smooth between
  const P = o.P ?? 1e4;
  const cellH = (c: Node<"vec3">) => hash(c.x.add(c.y.mul(157)).add(c.z.mul(113)).add(0.5));
  const mistAt = (p: V3) => {
    const ny = Math.max(1, Math.round(P / 4.5));
    const th = U.time.div(o.loop ?? 1).mul(Math.PI * 2);
    const q = vec3(p.x.div(U.mistSize), p.y.mul(ny / P), p.z.div(U.mistSize)).add(vec3(cos(th).mul(0.8), 0, sin(th).mul(0.5))).toVar();
    const i = floor(q).toVar(),
      f = fract(q).toVar();
    const w = f.mul(f).mul(f.mul(-2).add(3));
    const at = (dx: number, dy: number, dz: number) => cellH(vec3(i.x.add(dx), mod(i.y.add(dy), ny), i.z.add(dz)));
    const x00 = mix(at(0, 0, 0), at(1, 0, 0), w.x),
      x10 = mix(at(0, 1, 0), at(1, 1, 0), w.x),
      x01 = mix(at(0, 0, 1), at(1, 0, 1), w.x),
      x11 = mix(at(0, 1, 1), at(1, 1, 1), w.x);
    const n = mix(mix(x00, x10, w.y), mix(x01, x11, w.y), w.z);
    return mix(float(1), n.mul(n).mul(2.4).add(0.3), U.mist);
  };
  const rayAt = (uv: Node<"vec2">) => {
    const ndc = uv.mul(2).sub(1);
    return normalize(U.f.add(U.r.mul(ndc.x)).sub(U.u.mul(ndc.y)));
  };
  const distance = (d: F, dir: V3) => min(perspectiveDepthToViewZ(d, U.near, U.farPlane).negate().div(max(dot(dir, normalize(U.f)), 1e-3)), U.far);

  const march = Fn(() => {
    const dir = rayAt(screenUV).toVar();
    // the nearest of the four full-size pixels under this one (a twig in front ends the march)
    // (sampled, not loaded: loads of the multisampled pass' depth read nothing)
    const texel = vec2(1).div(U.full);
    const c = floor(screenUV.mul(U.full).sub(0.5)).add(0.5).mul(texel);
    const dd = o.depth as A;
    const tap = (x: number, y: number) => dd.sample(c.add(vec2(x, y).mul(texel))).r;
    const d = min(min(tap(0, 0), tap(1, 0)), min(tap(0, 1), tap(1, 1)));
    const dist = distance(d, dir).toVar();
    // interleaved gradient noise, turned by a golden step each frame
    const ign = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189).add(float(U.frame).mul(0.61803399)));
    // the steps only where there is haze: from where the clear air near the eye has almost ended (its fade-in has
    // let a tenth through by a fifth of the way) to what is seen, or to where the ray leaves the haze's top (looking
    // up into the sky, half of the old march was in the clear air over the crowns)
    const t0 = U.clear.mul(0.2).toVar();
    const out = dir.z.greaterThan(1e-3).select(U.top.sub(U.pos.z).div(dir.z), float(1e9));
    const t1 = max(min(dist, out), t0).toVar();
    const dt = t1.sub(t0).div(float(U.steps)).toVar();
    const cos = dot(dir, o.sunDir);
    const sunL = o.sunE.mul(mix(hg(cos, U.g2), hg(cos, U.g), U.mixG)).mul(U.sun).mul(U.tint).toVar();
    const skyL = o.sky.mul(U.skyGain).toVar();
    const L = vec3(0).toVar(),
      Tr = float(1).toVar();
    Loop({ start: int(0), end: U.steps, type: "int", condition: "<" }, ({ i }: A) => {
      const t = t0.add(float(i).add(ign).mul(dt));
      const p = U.pos.add(dir.mul(t));
      const s = densityAt(p.z).mul(mistAt(p)).mul(smoothstep(0, U.clear.max(1e-3), t));
      const keep = exp(s.mul(dt).negate()).toVar();
      // what this step sends on, over its length: (1 - e^-s dt) of what the haze there is lit by
      L.addAssign(sunL.mul(mix(vec3(1), o.sunAt(p), U.shadowed)).add(skyL).mul(Tr).mul(keep.oneMinus()));
      Tr.mulAssign(keep);
    });
    return vec4(L, dist);
  });
  const half = rtt(march(), null, null, { type: HalfFloatType, resolutionScale: +(new URLSearchParams(location.search).get("air") ?? 0.4) });

  /** the picture `hdr` seen through the lit air */
  const apply = (hdr: V3) =>
    Fn(() => {
      const dir = rayAt(screenUV);
      const dist = distance((o.depth as A).sample(screenUV).r, dir).toVar();
      // the half-size air about this pixel, each by how alike its distance is (no halo off a trunk's edge)
      const px = vec2(2).div(U.full); // a half-size texel
      const sum = vec4(0).toVar();
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
        [0, 0],
      ]) {
        const s = half.sample(screenUV.add(vec2(dx, dy).mul(px)));
        const w = exp(abs(s.a.sub(dist)).div(dist.mul(0.04).add(0.05)).negate()).add(1e-4);
        sum.addAssign(vec4(s.rgb.mul(w), w));
      }
      const z = U.pos.z.add(dir.z.mul(dist).mul(0.5)); // the thinning with height, at the middle of the way
      return hdr.mul(exp(densityAt(z).mul(max(dist.sub(U.clear.mul(0.5)), 0)).negate())).add(sum.rgb.div(sum.a));
    })();

  /** each frame, before the picture */
  const update = (camera: Camera, renderer: WebGPURenderer) => {
    renderer.getDrawingBufferSize(U.full.value);
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    const ty = Math.tan((((camera as A).fov as number) * Math.PI) / 360);
    U.near.value = (camera as A).near;
    U.farPlane.value = (camera as A).far;
    U.pos.value.set(e[12], e[13], e[14]);
    U.r.value.set(e[0], e[1], e[2]).multiplyScalar(ty * (camera as A).aspect);
    U.u.value.set(e[4], e[5], e[6]).multiplyScalar(ty);
    U.f.value.set(-e[8], -e[9], -e[10]);
    U.frame.value = (U.frame.value + 1) % 4096;
  };
  return { U, apply, update, half };
}
