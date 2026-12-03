// A thin lens, after 17-kelp/src/lens.ts. One gather pass at half size: each pixel looks at a spiral of neighbours
// and takes those whose own disc reaches it; a neighbour further off than the pixel itself may reach no further than
// the pixel's own disc, so the hazy wood behind does not creep over a sharp twig. Where the disc is small the sharp
// full-size picture is kept.
// `coc`: signed radius of the blur disc in full-size pixels (negative nearer than the focal plane).
import { Fn, Loop, abs, cos, dot, float, fract, min, mix, rtt, screenCoordinate, screenSize, screenUV, select, sin, smoothstep, sqrt, vec2, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { HalfFloatType } from "three/webgpu";

export function lens(colour: Node<"vec3">, coc: Node<"float">, most: Node<"float">, taps = 32) {
  const full = rtt(vec4(colour, coc), null, null, { type: HalfFloatType });
  // half size, in half-size pixels
  const pre = rtt(full.sample(screenUV).mul(vec4(1, 1, 1, 0.5)), null, null, { type: HalfFloatType, resolutionScale: 0.5 });
  const half = most.mul(0.5);
  const blurred = rtt(
    Fn(() => {
      const here = pre.sample(screenUV).level(float(0));
      const mine = min(abs(here.a), half);
      const sum = vec4(here.rgb, 1).toVar();
      const spread = abs(here.a).toVar(); // the largest disc that covers this pixel: its own, or a near thing's
      const px = vec2(1).div(screenSize);
      // each pixel turns the spiral by its own angle, so the few taps make grain instead of ghosts
      const spin = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189)).mul(6.2832);
      Loop(taps, ({ i }) => {
        const fi = float(i).add(0.5);
        const d = sqrt(fi.div(taps)).mul(half);
        const a = fi.mul(2.39996323).add(spin);
        const s = pre.sample(screenUV.add(vec2(cos(a), sin(a)).mul(d).mul(px))).level(float(0));
        const its = min(abs(s.a), half);
        const reach = select(s.a.lessThan(here.a), its, min(its, mine));
        const w = smoothstep(d.sub(1), d.add(0.5), reach);
        sum.addAssign(vec4(s.rgb, 1).mul(w));
        spread.assign(spread.max(select(s.a.lessThan(here.a), its.mul(w), float(0))));
      });
      return vec4(sum.rgb.div(sum.a), spread);
    })(),
    null,
    null,
    { type: HalfFloatType, resolutionScale: 0.5 },
  );
  return Fn(() => {
    const sharp = full.sample(screenUV);
    const soft = blurred.sample(screenUV);
    // the blurred picture where this pixel's disc, or a near thing's spreading over it, is more than a pixel or two
    const k = smoothstep(1.5, 4, abs(sharp.a).max(soft.a.mul(2)));
    return vec4(mix(sharp.rgb, soft.rgb, k), 1);
  })();
}
