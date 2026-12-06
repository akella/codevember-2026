// The city's sky and air at golden hour: a warm low sun, a sky going from peach at the horizon to deep blue overhead,
// a band of clouds lit from the sun's side, and haze that thickens toward the ground and warms toward the sun. The same
// sky function is used for the background, for glass and water reflections, and for the haze colour, so they agree.
import * as TSL from "three/tsl";
import { Vector3 } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, float, max, min, mix, pow, dot, exp, smoothstep, clamp, uniform, cameraPosition, positionWorld, mx_fractal_noise_float, abs } = T;

export function makeSky() {
  const uSun = uniform(new Vector3(-0.8, 0.36, 0.48).normalize()); // toward the sun
  const uTime = uniform(0);
  const sunCol = vec3(1.0, 0.72, 0.45);

  // clouds on a layer far up: a soft fbm, thinned toward the horizon, lit warm on the side facing the sun
  const clouds = Fn(([d]: any[]) => {
    const y = max(d.y, 0.02);
    const p = d.xz.div(y).mul(0.55); // where the ray meets the layer, in layer units
    const drift = vec2(uTime.mul(0.004), 0);
    const n = mx_fractal_noise_float(vec3(p.add(drift), 0.0), 5, 2.0, 0.5).mul(0.5).add(0.5);
    const streak = mx_fractal_noise_float(vec3(p.mul(vec2(0.35, 1.6)).add(drift.mul(2)), 4.0), 3, 2.0, 0.5).mul(0.5).add(0.5);
    const dens = smoothstep(0.52, 0.78, n.mul(0.7).add(streak.mul(0.45)).sub(0.08)).mul(smoothstep(0.02, 0.16, d.y));
    return dens;
  });

  const sky = Fn(([d]: any[]) => {
    const y = d.y;
    const mu = dot(d, uSun);
    const up = max(y, 0.0);
    const zen = vec3(0.09, 0.22, 0.55);
    // the horizon warm under the sun, a clear pale blue away from it
    // (flat directions made safely: a ray straight up has none, and NaN times nought is still NaN)
    const sunH = vec3(uSun.x, 0, uSun.z).normalize();
    const dh = vec2(d.x, d.z);
    const side = dot(dh.div(max(dh.length(), 1e-4)), sunH.xz).mul(0.5).add(0.5).clamp(0, 1); // (pow of a negative is NaN)
    const hor = mix(vec3(0.74, 0.7, 0.76), vec3(1.0, 0.7, 0.45), pow(side, 1.6));
    const s = mix(hor, zen, pow(up, 0.5)).toVar();
    const toward = max(mu, 0.0);
    s.addAssign(vec3(1.0, 0.52, 0.22).mul(pow(toward, 6.0).mul(0.6).mul(float(1).sub(up).mul(0.8).add(0.2))));
    s.assign(mix(s, s.mul(vec3(1.0, 0.86, 0.94)), max(mu.negate(), 0.0).mul(float(1).sub(up)).mul(0.35)));
    // clouds: bright rims toward the sun, blue-grey bellies away from it
    const c = clouds(d);
    const lit = mix(vec3(0.55, 0.52, 0.62), vec3(1.25, 0.86, 0.6), pow(toward, 2.0).mul(0.7).add(0.3));
    s.assign(mix(s, lit.mul(mix(0.85, 1.15, up)), c.mul(0.85)));
    // the sun: a hot disc and a tight halo
    const disc = smoothstep(0.99955, 0.99985, mu).mul(60.0);
    s.addAssign(sunCol.mul(disc.add(pow(toward, 900.0).mul(4.0)).add(pow(toward, 60.0).mul(0.35))).mul(float(1).sub(c.mul(0.8))));
    // below the horizon: the haze over the far ground
    const below = mix(hor.mul(0.9), vec3(0.5, 0.5, 0.5), clamp(y.negate().mul(3.0), 0, 1));
    return mix(below, s, smoothstep(-0.02, 0.005, y));
  });

  // haze between the eye and a point: denser low down (exponential in height, integrated along the ray), its colour the
  // horizon sky in that direction, warmer toward the sun
  const H = 420.0;
  const dens = uniform(0.00017);
  const haze = () => {
    const ro = cameraPosition;
    const v = positionWorld.sub(ro);
    const L = v.length();
    const d = v.div(L);
    const y0 = max(ro.y, 0.0);
    const y1 = max(positionWorld.y, 0.0);
    const dy = y1.sub(y0);
    const e0 = exp(y0.div(-H));
    const e1 = exp(y1.div(-H));
    // the mean of exp(-y/H) along the ray (flat rays: just the eye's)
    const mean = TSL.select(abs(dy).lessThan(0.5), e0, e0.sub(e1).mul(H).div(dy));
    const f = float(1).sub(exp(dens.mul(L).mul(mean).negate()));
    const dirH = vec3(d.x, max(d.y, 0.0).mul(0.3), d.z).normalize();
    return { f: min(f, 0.92), col: sky(dirH).mul(0.85) };
  };

  return { uSun, uTime, sky, haze, dens, sunCol };
}
