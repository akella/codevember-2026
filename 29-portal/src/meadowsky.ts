// The meadow's sky: cumulus all the way round the horizon, towers standing in front of a low bank, drawn once
// into a panorama as, per pixel and for each of the two layers, a signed "how far inside the cloud" and a light
// value (after day 12's sky, which had a third of the horizon). At draw time that is read two ways: as paint,
// thresholded into three flat tones with crisp edges at any zoom, and as ink, where the same zero line is the
// cloud's contour and the same light value says where a dot tone goes.
import * as TSL from "three/tsl";
import { HalfFloatType, LinearFilter, NodeMaterial, QuadMesh, RenderTarget, RepeatWrapping } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { abs, atan, clamp, dot, float, floor, Fn, fract, fwidth, length, max, min, mix, mod, normalize, sin, smoothstep, sqrt, texture, uniform, uv, vec2, vec4 } = T;

const EL0 = -3; // the panorama spans these elevations, degrees
const EL1 = 47;
const AROUND = 360;
const PANO: [number, number] = [8192, 1024];
const RANGE = 8; // the "inside" value is kept to ±RANGE/2 degrees

const hash2 = (p: N) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
const hash22 = (p: N) => fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));
// value noise whose x wraps every `period` cells
const vnoise = Fn(([p, period]: [N, N]) => {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  const wrap = (c: N) => vec2(mod(c.x, period), c.y);
  const a = hash2(wrap(i));
  const b = hash2(wrap(i.add(vec2(1, 0))));
  const c = hash2(wrap(i.add(vec2(0, 1))));
  const d = hash2(wrap(i.add(vec2(1, 1))));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});
// distance to the nearest of a scatter of points, one per cell, wrapping in x: 1 - this is a field of round bumps
const worley = Fn(([p, period]: [N, N]) => {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const d = float(4).toVar();
  for (let y = -1; y <= 1; y++)
    for (let x = -1; x <= 1; x++) {
      const g = vec2(x, y);
      const c = i.add(g);
      const r = g.add(hash22(vec2(mod(c.x, period), c.y))).sub(f);
      d.assign(min(d, dot(r, r)));
    }
  return sqrt(d);
});
const billow = (p: N, octaves: number, period: number) => {
  let sum: N = float(0);
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum = sum.add(
      float(1)
        .sub(worley(p.mul(freq).add(vec2(0, o * 7.7)), float(period * freq)))
        .mul(amp),
    );
    amp *= 0.5;
    freq *= 2;
  }
  return sum;
};

// sunAz: the sun's azimuth, degrees (atan(z, x) of its direction)
export function createSky(renderer: WebGPURenderer, sunAz: number) {
  const u = {
    cloud: uniform(0.5), // how much cumulus
  };
  const target = new RenderTarget(PANO[0], PANO[1], { type: HalfFloatType, depthBuffer: false });
  target.texture.wrapS = RepeatWrapping;
  target.texture.minFilter = LinearFilter;
  target.texture.magFilter = LinearFilter;
  target.texture.generateMipmaps = false;

  // how far inside a cloud, in degrees of sky (its top line minus this elevation, plus the cauliflower), and the
  // cauliflower itself, whose bumps are what catches the light. cells: how many across the panorama
  const inside = (az: N, el: N, cells: number, masses: number, seed: number, base: number, tower: number, puff: number, more: number) => {
    const cell = AROUND / cells;
    const x = az.div(cell);
    const y = el.div(cell);
    const mass = vnoise(vec2(x.mul(masses / cells), seed), float(masses));
    const lump = vnoise(vec2(x, seed * 2.3 + 5.1), float(cells));
    // broad masses with sloping shoulders: where there is cloud at all, and how high it has grown
    const body = mass.mul(0.75).add(lump.mul(0.25));
    const from = float(0.7 - more).sub(u.cloud.mul(0.4));
    const cover = smoothstep(from, from.add(0.2), body);
    const grown = smoothstep(from.add(0.05), from.add(0.42), body);
    const top = cover.mul(grown.mul(tower).add(base)).sub(float(1).sub(cover).mul(12));
    // (1.5 keeps the wrap a whole number of cells, so the panorama closes without a seam)
    const at = vec2(x, y.mul(1.15))
      .mul(1.5)
      .add(vec2(0, seed * 3.1));
    const bumps = billow(at, 5, cells * 1.5);
    // only the big bumps take light, or the cloud turns to camouflage
    return { f: top.sub(el).add(bumps.sub(0.97).mul(puff)), bumps: billow(at, 3, cells * 1.5) };
  };
  // a low bank along the horizon, and great towers standing in front of it
  const layers = (az: N, el: N) => [inside(az, el, 72, 18, 1.7, 2.6, 3, 2.0, 0.17), inside(az, el, 36, 9, 6.3, 4.5, 13, 4.6, -0.02)];
  const bakeMat = new NodeMaterial();
  bakeMat.fragmentNode = Fn(() => {
    const q = uv();
    const az = q.x.mul(AROUND);
    const el = mix(EL0, EL1, q.y);
    // the sun is up and to one side: which side depends on where round the horizon the cloud stands
    const side = sin(float(sunAz).sub(az).mul(Math.PI / 180));
    const to = normalize(vec2(side.mul(0.85), 0.7));
    const here = layers(az, el);
    const step = [0.5, 1.5];
    const there = [0, 1].map((i) => layers(az.add(to.x.mul(step[i])), el.add(to.y.mul(step[i])))[i]);
    const enc = (f: N) => clamp(f.div(RANGE).add(0.5), 0, 1);
    // a bump is lit on the side that faces the sun; the rim that a step towards the sun would leave is
    // brightest; deep inside and low down it falls into shade
    const light = (i: number) =>
      clamp(
        float(0.55)
          .add(here[i].bumps.sub(there[i].bumps).mul(1.5))
          .add(smoothstep(0.3, -0.8, there[i].f).mul(0.3))
          .sub(smoothstep(0.6, 6, here[i].f).mul(0.42)),
        0,
        1,
      );
    return vec4(enc(here[0].f), light(0), enc(here[1].f), light(1));
  })();
  const quad = new QuadMesh(bakeMat);
  const bake = () => {
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(null);
  };
  const pano = texture(target.texture);

  // what the panorama holds in direction d: for the far layer and the near, how far inside the cloud (degrees,
  // 0 on its edge) and its light; `band` fades the clouds out where the panorama ends
  const read = (d: N) => {
    const up = clamp(d.y, -1, 1);
    const flat = max(length(d.xz), 1e-4);
    const el = atan(up, flat).mul(57.2958);
    const az = atan(d.z, d.x).mul(57.2958);
    const p = pano.sample(vec2(az.div(AROUND), el.sub(EL0).div(EL1 - EL0)));
    const band = smoothstep(EL1 - 1, EL1 - 6, el).mul(smoothstep(EL0, EL0 + 0.6, el));
    return { up, el, far: p.r.sub(0.5).mul(RANGE), farLight: p.g, near: p.b.sub(0.5).mul(RANGE), nearLight: p.a, band };
  };

  // painted: flat tones cut hard, like paint on a cel
  const painted = (d: N, c: { zenith: N; horizon: N; light: N; mid: N; shade: N; sea: N }) =>
    Fn(() => {
      const s = read(d);
      const air = mix(c.horizon, c.zenith, smoothstep(0.0, 0.62, abs(s.up)).pow(0.8)).toVar();
      const cloud = (f: N, light: N, depth: number) => {
        const tone = mix(c.shade, c.mid, smoothstep(0.24, 0.26, light)).toVar();
        tone.assign(mix(tone, c.light, smoothstep(0.4, 0.42, light)));
        tone.assign(mix(tone, c.horizon, depth)); // the further layer sinks into the air
        return { tone, alpha: smoothstep(0.0, 0.08, f).mul(s.band) };
      };
      const a = cloud(s.far, s.farLight, 0.4);
      const b = cloud(s.near, s.nearLight, 0.0);
      const sky = mix(mix(air, a.tone, a.alpha), b.tone, b.alpha);
      // below the horizon: the sea, paler towards the horizon
      const sea = mix(c.sea, c.horizon, smoothstep(-0.25, 0.0, s.up).mul(0.55));
      return mix(sea, sky, smoothstep(-0.004, 0.0, s.up));
    })();

  // inked: paper for cloud, a contour where the cloud ends, a dot tone in its shade, and the open sky a tone
  // that deepens overhead. tone(L): the page's dot screen, 1 paper .. 0 ink. linePx: the contour's width
  const inked = (d: N, o: { tone: (L: N) => N; linePx: N; overhead: N; low: N; shade: N; sea: N }) =>
    Fn(() => {
      const s = read(d);
      // (paper along the horizon, where the clouds stand; the tone comes in above them)
      const air = o.tone(mix(o.low, o.overhead, smoothstep(0.1, 0.72, abs(s.up))));
      const edge = (f: N, wide: N) => float(1).sub(smoothstep(wide.mul(0.5), wide.mul(0.5).add(1), abs(f).div(max(fwidth(f), 1e-5))));
      // the far bank: bare paper and a thin line
      const farIn = smoothstep(0.0, 0.08, s.far).mul(s.band);
      const v = mix(air, float(1), farIn).toVar();
      v.assign(mix(v, float(0), edge(s.far, o.linePx.mul(0.6)).mul(s.band).mul(0.8)));
      // the towers: paper, dots where they are in shade, a firm line round them
      const nearIn = smoothstep(0.0, 0.08, s.near).mul(s.band);
      const body = mix(o.tone(o.shade), float(1), smoothstep(0.24, 0.26, s.nearLight));
      v.assign(mix(v, body, nearIn));
      v.assign(mix(v, float(0), edge(s.near, o.linePx).mul(s.band)));
      const sea = o.tone(o.sea);
      return mix(sea, v, smoothstep(-0.004, 0.0, s.up));
    })();

  return { u, bake, painted, inked, target, read };
}
export type Sky = ReturnType<typeof createSky>;
