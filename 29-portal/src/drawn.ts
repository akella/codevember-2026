// Portal, drawn: two styles of one place, pencil on paper and solid, and a standing frame on a tiled floor that
// is a window from one into the other. Seen past the frame a thing is in the eye's own world; seen through its
// opening, in the other; an eye that goes through is in the other world, and the frame then shows the one it left.
// A procession of clay foxes walks a long loop through the opening and back: one that goes through is seen to change
// at the plane, drawn on this side of it and solid on that, and from the other side the other way round.
// One scene, drawn once: each pixel works out which world its ray ended in (did it cross the frame's plane inside
// the opening?) and is shaded in that world's style. Both styles read the same light: the sun's soft shadow and the
// occlusion marched through distances (the frame and balls by formula, the foxes from a volume a compute pass fills
// every frame from their round cones). The pencil hatches that tone along the form; its outlines are found in a
// post pass from depth and normals.
// (?sheets is the first version: each fox only in the world of its side of the plane, so that an eye that goes
// round the frame instead of through it comes to a side of a world with no foxes in it)
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as TSL from "three/tsl";
import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  Data3DTexture,
  DoubleSide,
  HalfFloatType,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NoToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SphereGeometry,
  Storage3DTexture,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGPURenderer,
} from "three/webgpu";
import { NOISE, noiseVolume } from "./noise.ts";
import { BONES, critterGeometry, gaitTexture, PRIMS, primsAt } from "./critter.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, If, Loop, Break, float, int, uint, vec2, vec3, vec4, uvec3, uniform, attribute, positionGeometry, normalGeometry, positionWorld, normalWorld, instanceIndex, texture, texture3D, textureStore, instancedArray, varyingProperty, mrt, output, Discard, select, screenCoordinate, screenUV, screenSize, frontFacing, perspectiveDepthToViewZ } = T;
const { max, min, abs, dot, normalize, mix, clamp, smoothstep, fract, floor, sin, cos, length, pow, log2, exp2, fwidth } = T;

const query = new URLSearchParams(location.search);
const num = (k: string, d: number) => (query.has(k) ? Number(query.get(k)) : d);
const TAU = Math.PI * 2;
// ?no=sun,ao,mirror,hatch,outline,aa leaves parts out, to see what each costs
const NO = new Set((query.get("no") ?? "").split(","));
const SHEETS = query.has("sheets");

// ---- the place (metres). The frame stands in the plane x = 0; its opening is |z| < W/2, 0 < y < H
const W = 1.9,
  H = 1.7,
  BAR = 0.09, // the bars' width
  HX = 0.04; // half their depth
// the foxes' way: two straights along x at z = ±PB, x from -PA to PA, joined by half circles: through the opening
// one way on one side and back on the other
const PA = 1.5,
  PB = 0.55;
const LP = 4 * PA + TAU * PB;
const NF = 14; // foxes
const STRIDE = LP / 35; // 2.5 strides between neighbours: every other one on the other foot
const STEPS = 12; // places the procession moves on in a loop
const SECS = num("secs", 24);
const SUN = new Vector3(-0.5, 0.8, -0.38).normalize();
type V3 = [number, number, number];
const BOXES: [V3, V3][] = [
  [
    [0, (H + BAR) / 2, W / 2 + BAR / 2],
    [HX, (H + BAR) / 2, BAR / 2],
  ],
  [
    [0, (H + BAR) / 2, -(W / 2 + BAR / 2)],
    [HX, (H + BAR) / 2, BAR / 2],
  ],
  [
    [0, H + BAR / 2, 0],
    [HX, BAR / 2, W / 2],
  ],
  [
    [0, 0.006, 0],
    [HX * 0.8, 0.006, W / 2],
  ],
  [
    [0, 0.03, W / 2 + BAR / 2],
    [0.52, 0.03, BAR / 2],
  ],
  [
    [0, 0.03, -(W / 2 + BAR / 2)],
    [0.52, 0.03, BAR / 2],
  ],
];
const STRUTS: [V3, V3][] = [1, -1].flatMap((sz) => [1, -1].map((sx): [V3, V3] => [[sx * 0.48, 0.06, sz * (W / 2 + BAR / 2)], [0, 0.8, sz * (W / 2 + BAR / 2)]]));
const STRUT_R = 0.026;
const BALLS: [V3, number][] = [
  [[-1.3, 0.3, -1.55], 0.3],
  [[1.4, 0.3, 1.6], 0.3],
];
// the foxes' distances, kept for the shadows: a box round their way
const VOL = { min: [-2.56, 0, -1.04] as V3, size: [5.12, 0.72, 2.08] as V3, d: [256, 36, 104] as const };
const FAR_D = 0.25; // distances are kept up to this

const look = {
  // the pencil
  spacing: 3.4, // px between strokes
  wobble: 1.6, // how far a stroke strays
  wobbleSize: 9, // waves of it a metre
  press: 0.74, // the darkest a stroke gets
  rub: 0.3, // graphite rubbed under the strokes
  boil: 8, // times a second the hand redraws (0: still)
  line: 1.5, // the outline's width, px
  lineWobble: 5,
  outline: 0.95,
  // the light
  soft: 9, // the sun's shadow: higher is harder
  ao: 1.2,
  sun: 2.6,
  sky: 0.85,
  bounce: 0.45,
  exposure: 0.72,
  mirror: 1, // the glazed floor's reflection
  bleed: 0.5, // the foxes' colour on what is near them
  clay: 0.22, // how uneven the clay is
  fov: 48,
  debug: 0,
};
type LookKey = keyof typeof look;
const ranges: Partial<Record<LookKey, [number, number, number]>> = {
  spacing: [2, 14, 0.1],
  wobble: [0, 3, 0.01],
  wobbleSize: [1, 40, 0.1],
  press: [0.3, 1, 0.01],
  rub: [0, 1, 0.01],
  boil: [0, 24, 1],
  line: [0.3, 4, 0.01],
  lineWobble: [0, 16, 0.01],
  outline: [0, 1, 0.01],
  soft: [2, 40, 0.1],
  ao: [0, 4, 0.01],
  sun: [0, 8, 0.01],
  sky: [0, 3, 0.01],
  bounce: [0, 2, 0.01],
  exposure: [0.2, 3, 0.01],
  mirror: [0, 3, 0.01],
  bleed: [0, 2, 0.01],
  clay: [0, 1, 0.01],
  fov: [20, 90, 1],
  debug: [0, 8, 1],
};

// where the way is at s metres along it, and which way it goes there: [x, z, tx, tz]
const pathJS = (s: number): [number, number, number, number] => {
  const u = ((s % LP) + LP) % LP;
  if (u < 2 * PA) return [u - PA, PB, 1, 0];
  const s2 = u - 2 * PA;
  if (s2 < Math.PI * PB) {
    const a = Math.PI / 2 - s2 / PB;
    return [PA + PB * Math.cos(a), PB * Math.sin(a), Math.sin(a), -Math.cos(a)];
  }
  const s3 = s2 - Math.PI * PB;
  if (s3 < 2 * PA) return [PA - s3, -PB, -1, 0];
  const a = -Math.PI / 2 - (s3 - 2 * PA) / PB;
  return [-PA + PB * Math.cos(a), PB * Math.sin(a), Math.sin(a), -Math.cos(a)];
};
// a point of a fox (its own frame: x to its left, z forward) laid along the way from s: its length follows the bends
const alongJS = (s: number, p: V3): V3 => {
  const [x, z, tx, tz] = pathJS(s + p[2]);
  return [x + p[0] * tz, p[1], z - p[0] * tx];
};
const pathAt = Fn(([s]: N[]) => {
  const u = s.sub(floor(s.div(LP)).mul(LP));
  const s2 = u.sub(2 * PA),
    s3 = u.sub(2 * PA + Math.PI * PB),
    s4 = u.sub(4 * PA + Math.PI * PB);
  const a2 = float(Math.PI / 2).sub(s2.div(PB)),
    a4 = float(-Math.PI / 2).sub(s4.div(PB));
  const f1 = vec4(u.sub(PA), PB, 1, 0),
    f2 = vec4(cos(a2).mul(PB).add(PA), sin(a2).mul(PB), sin(a2), cos(a2).negate()),
    f3 = vec4(float(PA).sub(s3), -PB, -1, 0),
    f4 = vec4(cos(a4).mul(PB).sub(PA), sin(a4).mul(PB), sin(a4), cos(a4).negate());
  return select(s2.lessThan(0), f1, select(s3.lessThan(0), f2, select(s4.lessThan(0), f3, f4)));
});

// where the eye is at a moment of the loop, and what it looks at: keyed, a key every 1.5 s, and a smooth closed
// curve through the keys. Half a loop is keyed: from far off in one world it comes down beside the foxes that walk
// toward the frame, goes through the opening over their shoulders, round the far end of their way and out, looking
// back. The other half is the same turned half way round the frame (as the foxes' way is), in the other world.
// It only ever passes the frame's plane through the opening, so its world is its side of the plane
const KEYS: [V3, V3][] = [
  [[-4.3, 1.75, -1.9], [0, 0.55, 0]],
  [[-4.5, 1.3, -0.2], [0, 0.5, 0]],
  [[-3.9, 0.95, 1.2], [0.2, 0.45, 0.1]],
  [[-2.6, 0.85, 0.75], [0.8, 0.38, 0.2]],
  [[-1.2, 0.68, 0.2], [1.2, 0.3, 0.2]],
  [[0.15, 0.62, 0.12], [1.9, 0.28, 0.2]],
  [[1.4, 0.9, 0.7], [1.9, 0.3, -0.1]],
  [[2.9, 1.25, 1.6], [0.9, 0.4, 0]],
];
const KEYS2 = [...KEYS, ...KEYS.map(([p, q]): [V3, V3] => [[-p[0], p[1], -p[2]], [-q[0], q[1], -q[2]]])];
const camAt = (t: number) => {
  const n = KEYS2.length;
  const u = (((t % 1) + 1) % 1) * n;
  const i = Math.floor(u),
    f = u - i;
  const at = (which: 0 | 1) => {
    const k = (j: number) => KEYS2[(i + j + n) % n][which];
    const [a, b, c, d] = [k(-1), k(0), k(1), k(2)];
    return new Vector3(...([0, 1, 2].map((e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * f + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * f * f + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * f * f * f)) as V3));
  };
  const pos = at(0);
  return { pos, dir: at(1).sub(pos).normalize(), world: pos.x > 0 ? 1 : 0 };
};

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => location.reload());
  }
  const note = document.getElementById("note");
  const say = (text: string) => note && (note.textContent = text);
  if (!navigator.gpu) {
    say("this needs WebGPU: Chrome, Edge or Safari 26");
    return;
  }
  const renderer = new WebGPURenderer({ canvas, antialias: !NO.has("aa") });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = NoToneMapping;
  await renderer.init();

  const noiseTex = new Data3DTexture(noiseVolume(NOISE), NOISE, NOISE, NOISE);
  noiseTex.format = RGBAFormat;
  noiseTex.type = UnsignedByteType;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = RepeatWrapping;
  noiseTex.minFilter = noiseTex.magFilter = LinearFilter;
  noiseTex.unpackAlignment = 1;
  noiseTex.needsUpdate = true;

  const uEye = uniform(new Vector3()); // the eye
  const uWorld = uniform(0); // and its world (0: pencil, 1: solid)
  const uTime = uniform(0); // the loop, 0..1
  const uBoil = uniform(new Vector3()); // where the hand's wobble is read from: moves when it redraws
  const uPen = uniform(new Vector4()); // spacing, wobble, wobble size, press
  const uPen2 = uniform(new Vector4()); // rub, outline, line, line wobble
  const uLight = uniform(new Vector4()); // soft, ao, sun, sky
  const uLight2 = uniform(new Vector4()); // bounce, exposure, debug
  const uSolid = uniform(new Vector4()); // mirror, bleed, clay
  const sunV = vec3(SUN.x, SUN.y, SUN.z);
  const lin = (hex: string) => {
    const c = new Color(hex);
    return vec3(c.r, c.g, c.b);
  };
  const PAPER = lin("#efe7d4"),
    GRAPHITE = lin("#3b3833"),
    HORIZON = lin("#d9d2c6"),
    ZENITH = lin("#8fa9c4"),
    SUNC = lin("#fff1dc"),
    SKYC = lin("#a9c1de"),
    GNDC = lin("#e3c7a4");
  const FOXC = vec3(0.66, 0.31, 0.2),
    WOODC = vec3(0.33, 0.21, 0.13),
    BALLC = vec3(0.86, 0.85, 0.82);

  // ---- which world a ray ends in
  // does the way from p to q cross the frame's plane inside the opening? (1 or 0)
  const through = Fn(([p, q]: N[]) => {
    const dx = q.x.sub(p.x);
    const t = p.x.negate().div(select(abs(dx).lessThan(1e-6), float(1e-6), dx));
    const y = mix(p.y, q.y, t),
      z = mix(p.z, q.z, t);
    return select(p.x.mul(q.x).lessThan(0).and(abs(z).lessThan(W / 2)).and(y.greaterThan(0)).and(y.lessThan(H)), float(1), float(0));
  });
  const worldOf = (p: N) => abs(uWorld.sub(through(uEye, p)));
  // are the foxes in world R at q? They are in both (?sheets: in the pencil world on the x < 0 side and in the
  // solid one on the other)
  const foxesIn = (R: N, q: N) => (SHEETS ? float(1).sub(abs(R.sub(select(q.x.greaterThan(0), float(1), float(0))))) : float(1));

  // ---- distances
  const sdBox = (p: N, c: V3, h: V3) => {
    const q = abs(p.sub(vec3(...c))).sub(vec3(...h));
    return length(max(q, 0)).add(min(max(q.x, max(q.y, q.z)), 0));
  };
  const sdCap = (p: N, a: V3, b: V3, r: number) => {
    const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as V3;
    const pa = p.sub(vec3(...a));
    const h = clamp(dot(pa, vec3(...ba)).div(ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2), 0, 1);
    return length(pa.sub(vec3(...ba).mul(h))).sub(r);
  };
  const sdStatic = Fn(([p]: N[]) => {
    const d = float(9).toVar();
    for (const [c, h] of BOXES) d.assign(min(d, sdBox(p, c, h)));
    for (const [a, b] of STRUTS) d.assign(min(d, sdCap(p, a, b, STRUT_R)));
    for (const [c, r] of BALLS) d.assign(min(d, length(p.sub(vec3(...c))).sub(r)));
    return d;
  });
  const vol = new Storage3DTexture(VOL.d[0], VOL.d[1], VOL.d[2]);
  vol.format = RGBAFormat;
  vol.type = HalfFloatType;
  vol.minFilter = vol.magFilter = LinearFilter;
  vol.wrapS = vol.wrapT = vol.wrapR = ClampToEdgeWrapping;
  vol.generateMipmaps = false;
  // (the foxes keep inside a low box round their way: away from it the box's distance will do, and a ray far from
  // everything can take long steps)
  const FOXBOX: [V3, V3] = [
    [0, 0.3, 0],
    [PA + PB + 0.15, 0.3, PB + 0.15],
  ];
  const sdFox = Fn(([p]: N[]) => {
    const d = sdBox(p, FOXBOX[0], FOXBOX[1]).toVar();
    If(d.lessThan(0.2), () => {
      d.assign(texture3D(vol, p.sub(vec3(...VOL.min)).div(vec3(...VOL.size))).level(0).r);
    });
    return d;
  });
  // the distance to what is at q in world R: x is to what is there, y is how far a ray may safely step (where the
  // foxes are not in this world, they may be past the frame's plane: no further than to the plane, then)
  const sdScene = Fn(([q, R]: N[]) => {
    const d = sdStatic(q).toVar();
    const step = d.toVar();
    if (!SHEETS) {
      d.assign(min(d, sdFox(q)));
      step.assign(d);
    } else
      If(foxesIn(R, q).greaterThan(0.5), () => {
        d.assign(min(d, sdFox(q)));
        step.assign(d);
      }).Else(() => {
        step.assign(min(d, max(abs(q.x), sdBox(q, FOXBOX[0], FOXBOX[1]))));
      });
    return vec2(d, step);
  });

  // the foxes' round cones this frame, in the world (from the CPU: 16 x 21 of them), and a ball round each fox
  const NP = PRIMS.length;
  const primBuf = instancedArray(new Float32Array(NF * NP * 2 * 4), "vec4");
  const boundBuf = instancedArray(new Float32Array(NF * 4), "vec4");
  const nVox = VOL.d[0] * VOL.d[1] * VOL.d[2];
  const sminT = (a: N, b: N, k: number) => {
    const h = max(float(k).sub(abs(a.sub(b))), 0).div(k);
    return min(a, b).sub(h.mul(h).mul(k * 0.25));
  };
  const volK = Fn(() => {
    const i = instanceIndex;
    const c = uvec3(i.mod(uint(VOL.d[0])), i.div(uint(VOL.d[0])).mod(uint(VOL.d[1])), i.div(uint(VOL.d[0] * VOL.d[1])));
    const p = vec3(c)
      .add(0.5)
      .mul(vec3(VOL.size[0] / VOL.d[0], VOL.size[1] / VOL.d[1], VOL.size[2] / VOL.d[2]))
      .add(vec3(...VOL.min))
      .toVar();
    const d = float(FAR_D).toVar();
    Loop(NF, ({ i: f }: { i: N }) => {
      If(length(p.sub(boundBuf.element(f).xyz)).lessThan(0.55 + FAR_D), () => {
        const df = float(9).toVar();
        for (let j = 0; j < NP; j++) {
          const A = primBuf.element(f.mul(NP * 2).add(j * 2)),
            Bv = primBuf.element(f.mul(NP * 2).add(j * 2 + 1));
          const pa = p.sub(A.xyz),
            ba = Bv.xyz.sub(A.xyz);
          const h = clamp(dot(pa, ba).div(max(dot(ba, ba), 1e-9)), 0, 1);
          df.assign(sminT(df, length(pa.sub(ba.mul(h))).sub(mix(A.w, Bv.w, h)), PRIMS[j].k));
        }
        d.assign(min(d, df));
      });
    });
    textureStore(vol, c, vec4(d, 0, 0, 1));
  })().compute(nVox);

  // ---- the light both worlds read: how much of the sun reaches p, and how open p is to the sky
  // (a ray toward the sun that crosses the plane through the opening goes on in the other world)
  const sunAt = Fn(([p, n, R]: N[]) => {
    const ro = p.add(n.mul(float(0.075).sub(max(dot(n, sunV), 0).mul(0.055)))).toVar();
    const res = float(1).toVar();
    const t = float(0.03).toVar();
    Loop(28, () => {
      const q = ro.add(sunV.mul(t));
      const d = sdScene(q, SHEETS ? abs(R.sub(through(ro, q))) : R).toVar();
      res.assign(min(res, d.x.mul(uLight.x).div(t)));
      If(res.lessThan(0.005).or(q.y.greaterThan(1.85)), () => {
        Break();
      });
      t.addAssign(clamp(d.y, 0.012, 0.5));
    });
    const r = clamp(res, 0, 1);
    return r.mul(r).mul(float(3).sub(r.mul(2)));
  });
  const openTaps = (p: N, n: N, R: N, occ: N) => {
    for (let i = 1; i <= 5; i++) {
      const h = 0.022 * i ** 1.35;
      const q = p.add(n.mul(h));
      const d = min(sdScene(q, R).x, q.y);
      occ.addAssign(max(float(h).sub(d), 0).div(h).mul(1 / (1 + 0.35 * i)));
    }
  };
  const openAt = Fn(([p, n, R]: N[]) => {
    const occ = float(0).toVar();
    openTaps(p, n, R, occ);
    return clamp(float(1).sub(occ.mul(uLight.y).mul(0.42)), 0, 1);
  });
  // (the floor: where nothing is near, it is open)
  const openFloor = Fn(([p, n, R]: N[]) => {
    const occ = float(0).toVar();
    If(sdScene(p.add(n.mul(0.13)), R).x.lessThan(0.3), () => {
      openTaps(p, n, R, occ);
    });
    return clamp(float(1).sub(occ.mul(uLight.y).mul(0.42)), 0, 1);
  });
  const aces = (x: N) =>
    clamp(
      x
        .mul(x.mul(2.51).add(0.03))
        .div(x.mul(x.mul(2.43).add(0.59)).add(0.14)),
      0,
      1,
    );
  const hash1 = (x: N) => fract(sin(x.mul(12.9898)).mul(43758.5453));
  const hash2 = (p: N) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));
  // the paper's tooth under a pixel (it stays with the screen: the paper does not move)
  const tooth = () => hash2(floor(screenCoordinate.xy)).mul(0.5).add(texture3D(noiseTex, vec3(screenCoordinate.xy.div(170), 0.31)).level(0).a.mul(0.5));
  // strokes: lines where c is a whole number of periods, the period chosen so they stay `spacing` px apart at any
  // distance (every other one fades out as they crowd and the rest widen), each as wide as the tone is dark
  const hatch = Fn(([c, D, seed, along]: N[]) => {
    const w = max(fwidth(c), 1e-7);
    const lvl = log2(w.mul(uPen.x).div(0.004));
    const l0 = floor(lvl),
      fr = lvl.sub(l0);
    const period = exp2(l0).mul(0.004);
    const x = c.div(period);
    const id = floor(x.add(0.5));
    const odd = abs(id.sub(floor(id.div(2)).mul(2)));
    const px = period.div(w); // px between lines
    const hw = D.mul(px).mul(0.5 * 0.66).mul(mix(fr.add(1), float(1).sub(fr), odd));
    const cov = smoothstep(hw.add(0.7), hw.sub(0.7), abs(x.sub(id)).mul(px));
    // a stroke is lifted here and there: more often where the tone is light
    const rnd = hash1(id.add(seed));
    const lift = texture3D(noiseTex, vec3(along.div(period).mul(0.011).add(rnd), rnd.mul(7.3), seed.mul(0.013))).level(0).r;
    return cov
      .mul(smoothstep(0.02, 0.1, D))
      .mul(smoothstep(0.34, 0.5, lift.add(D.mul(0.55))))
      .mul(rnd.mul(0.4).add(0.6));
  });
  // a surface, in both styles: hp is where the strokes are fixed (they run across d1, and across d2 where it is dark)
  const surface = (o: { p: N; n: N; R: N; albedo: N; value: N | number; hp: N; d1: V3; d2: V3; gloss: number; ink?: N; add?: N; clay?: number; floor?: boolean }) => {
    const sun = NO.has("sun") ? float(1) : sunAt(o.p, o.n, o.R),
      open = NO.has("ao") ? float(1) : o.floor ? openFloor(o.p, o.n, o.R) : openAt(o.p, o.n, o.R);
    const ndl = max(dot(o.n, sunV), 0);
    const v = normalize(uEye.sub(o.p));
    // the solid: the sun and its shadow, the sky and the floor's light by how open the place is, the foxes' colour
    // on what is near them; clay is uneven (the normal leans a little, by noise fixed to the fox) and lets some
    // light through at the edge of its shade
    let nS = o.n;
    if (o.clay) {
      const b1 = texture3D(noiseTex, o.hp.mul(2.3)).level(0),
        b2 = texture3D(noiseTex, o.hp.mul(9.1).add(0.37)).level(0);
      nS = normalize(o.n.add(vec3(b1.r.add(b2.r.mul(0.5)).sub(0.75), b1.a.add(b2.a.mul(0.5)).sub(0.75), b1.g.add(b2.g.mul(0.5)).sub(0.75)).mul(uSolid.z).mul(o.clay)));
    }
    const nl = dot(nS, sunV);
    const ndlS = max(nl, 0),
      wrap = clamp(nl.add(0.35).div(1.35), 0, 1);
    const spec = pow(max(dot(nS, normalize(v.add(sunV))), 0), 60).mul(o.gloss).mul(sun).mul(ndlS);
    const up = nS.y.mul(0.5).add(0.5);
    const qn = o.p.add(o.n.mul(0.1));
    const near = float(1).sub(clamp(sdFox(qn).div(0.22), 0, 1)).mul(foxesIn(o.R, qn));
    const lit = SUNC.mul(ndlS.mul(sun).mul(uLight.z))
      .add(SKYC.mul(up.mul(open).mul(uLight.w)))
      .add(GNDC.mul(float(1).sub(up).mul(open).mul(uLight2.x)))
      .add(FOXC.mul(near.mul(near).mul(open).mul(uSolid.y)));
    const through2 = o.clay ? o.albedo.mul(vec3(1, 0.32, 0.16)).mul(wrap.sub(ndlS).mul(sun).mul(uLight.z).mul(0.7)) : vec3(0);
    const lin0 = o.albedo.mul(lit).add(through2).add(SUNC.mul(spec).mul(uLight.z));
    const solid = aces((o.add ? lin0.add(o.add) : lin0).mul(uLight2.y));
    // the pencil: the same light as a tone, the tone as strokes; the lights are left as paper
    const lum = ndl.mul(sun).mul(0.6).add(open.mul(o.n.y.mul(0.1).add(0.34))).div(0.92);
    const D = clamp(float(1).sub(float(o.value).mul(lum.mul(0.9).add(0.1))).sub(0.035).mul(1.04), 0, 1);
    const wob = texture3D(noiseTex, o.hp.mul(uPen.z).div(8).add(uBoil)).level(0);
    const c1 = dot(o.hp, vec3(...o.d1)).add(wob.r.sub(0.5).mul(uPen.y).mul(0.012)),
      c2 = dot(o.hp, vec3(...o.d2)).add(wob.a.sub(0.5).mul(uPen.y).mul(0.012));
    const i1 = NO.has("hatch") ? float(0) : hatch(c1, clamp(D.sub(0.16).mul(1.5), 0, 0.9), uBoil.x.mul(91), c2),
      i2 = NO.has("hatch") ? float(0) : hatch(c2, clamp(D.sub(0.5).mul(1.9), 0, 0.85), uBoil.x.mul(57).add(17), c1);
    const tt = tooth();
    const rubbed = smoothstep(0.1, 0.9, D).mul(uPen2.x);
    const raw = float(1)
      .sub(float(1).sub(i1.mul(uPen.w)).mul(float(1).sub(i2.mul(uPen.w))).mul(float(1).sub(rubbed)))
      .toVar();
    if (o.ink) raw.assign(max(raw, o.ink));
    const ink = raw.mul(smoothstep(0.1, 0.75, tt.add(raw.mul(0.7))).mul(0.5).add(0.5));
    const pencil = mix(PAPER, GRAPHITE, ink);
    const dbg = uLight2.z;
    const col = mix(pencil, solid, o.R).toVar();
    col.assign(select(dbg.equal(1), vec3(sun), col));
    col.assign(select(dbg.equal(2), vec3(open), col));
    col.assign(select(dbg.equal(3), o.n.mul(0.5).add(0.5), col));
    col.assign(select(dbg.equal(4), vec3(D), col));
    return col;
  };
  // what a ray from p along rd meets, lit (for the glazed floor): marched through the same distances; through the
  // opening it goes on in the other world, where what it meets is paper and graphite
  const seen = Fn(([p, rd, R]: N[]) => {
    const t = float(0.04).toVar(),
      hit = float(0).toVar(),
      Rw = R.toVar();
    const q = p.toVar();
    Loop(48, () => {
      q.assign(p.add(rd.mul(t)));
      Rw.assign(abs(R.sub(through(p, q))));
      const d = sdScene(q, Rw).toVar();
      If(d.x.lessThan(0.005), () => {
        hit.assign(1);
        Break();
      });
      If(q.y.greaterThan(1.9).or(t.greaterThan(7)), () => {
        Break();
      });
      t.addAssign(clamp(d.y, 0.012, 1));
    });
    const out = mix(PAPER, mix(HORIZON, ZENITH, smoothstep(0.0, 0.7, rd.y)), Rw).toVar();
    If(hit.greaterThan(0.5), () => {
      const e = 0.015;
      const g = (x: number, y: number, z: number) => sdScene(q.add(vec3(x * e, y * e, z * e)), Rw).x.mul(vec3(x, y, z));
      const n = normalize(g(1, -1, -1).add(g(-1, -1, 1)).add(g(-1, 1, -1)).add(g(1, 1, 1)));
      const ball = min(length(q.sub(vec3(...BALLS[0][0]))).sub(BALLS[0][1]), length(q.sub(vec3(...BALLS[1][0]))).sub(BALLS[1][1]));
      const alb = select(sdStatic(q).greaterThan(0.02), FOXC, select(ball.lessThan(0.02), BALLC, WOODC));
      const ndl = max(dot(n, sunV), 0).mul(sunAt(q, n, Rw));
      const lit = SUNC.mul(ndl.mul(uLight.z)).add(SKYC.mul(n.y.mul(0.5).add(0.5).mul(uLight.w).mul(0.8)));
      out.assign(mix(PAPER.mul(ndl.mul(0.5).add(0.45)), alb.mul(lit), Rw));
    });
    return out;
  });
  const aux = (n: N, R: N) => mrt({ aux: vec4(n.mul(0.5).add(0.5), float(1).sub(R)) });

  const scene = new Scene();
  const camera = new PerspectiveCamera(look.fov, width / height, 0.03, 200);

  // ---- the floor: tiles out to where it fades into the paper, or the sky
  {
    const g = new PlaneGeometry(20, 20).rotateX(-Math.PI / 2);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = Fn(() => {
      const p = positionWorld;
      const R = worldOf(p);
      const n = vec3(0, 1, 0);
      const TILE = 0.3;
      const gxz = p.xz.div(TILE);
      const cell = floor(gxz);
      const e = abs(fract(gxz.add(0.5)).sub(0.5)).mul(TILE); // to the nearest joint, each way
      const dl = min(e.x, e.y);
      const pix = max(length(fwidth(p.xz)), 1e-6);
      const fade = smoothstep(4.2, 8.6, length(p.xz));
      const tone = hash2(cell).sub(0.5).mul(0.05);
      // (the joints: 4 mm; from far, where a pixel is wider than that, as much fainter)
      const albedo = mix(vec3(0.76, 0.73, 0.67).add(tone), vec3(0.46, 0.43, 0.39), smoothstep(pix.add(0.004), 0.002, dl).mul(clamp(float(0.006).div(pix), 0, 1)));
      // (the joints, drawn: a line a pixel and a bit wide, straying a little)
      const stray = texture3D(noiseTex, vec3(p.xz.mul(1.7), uBoil.y)).level(0).r.sub(0.5).mul(0.006);
      const joint = smoothstep(pix.mul(1.3), pix.mul(0.35), abs(dl.add(stray))).mul(0.5);
      // (glazed: each tile a hair off level, so what it mirrors breaks at the joints)
      const refl = vec3(0).toVar();
      If(R.greaterThan(0.5).and(fade.lessThan(0.98)).and(uSolid.x.greaterThan(NO.has("mirror") ? 1e9 : 0)), () => {
        const v = normalize(uEye.sub(p));
        const nt = normalize(vec3(hash2(cell.add(3.1)).sub(0.5).mul(0.014), 1, hash2(cell.add(7.7)).sub(0.5).mul(0.014)));
        const rd = v.negate().add(nt.mul(dot(v, nt).mul(2)));
        const fres = pow(float(1).sub(max(dot(v, nt), 0)), 5).mul(0.94).add(0.06);
        refl.assign(seen(p.add(vec3(0, 0.003, 0)), normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)), R).mul(fres).mul(uSolid.x).mul(smoothstep(0.002, 0.006, dl)));
      });
      const col = surface({ p, n, R, albedo: albedo.mul(float(1).sub(refl.g.mul(0))), value: float(0.97).add(tone), hp: p, d1: [0.72, 0, 0.69], d2: [0.69, 0, -0.72], gloss: 0.5, ink: joint, add: refl, floor: true });
      return mix(col, mix(PAPER, HORIZON, R), fade);
    })();
    m.mrtNode = aux(vec3(0, 1, 0), worldOf(positionWorld));
    scene.add(new Mesh(g, m));
  }
  // ---- what is past the floor: paper, or sky
  {
    const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
    const p = positionWorld;
    const R = worldOf(p);
    const dir = normalize(p.sub(uEye));
    m.colorNode = mix(PAPER, mix(HORIZON, ZENITH, smoothstep(0.0, 0.7, dir.y)), R);
    m.mrtNode = mrt({ aux: vec4(0.5, 0.5, 0.5, float(1).sub(R)) });
    const dome = new Mesh(new SphereGeometry(90, 32, 16), m);
    dome.renderOrder = -1;
    scene.add(dome);
  }
  // ---- the frame and the balls: in both worlds
  const solidThing = (geo: BufferGeometry, albedo: V3, value: number, gloss: number) => {
    const m = new MeshBasicNodeMaterial();
    const p = positionWorld,
      n = normalize(normalWorld);
    const R = worldOf(p);
    m.colorNode = Fn(() => surface({ p, n, R, albedo: vec3(...albedo), value, hp: p, d1: [0.62, 0.38, 0.69], d2: [0.55, -0.7, -0.45], gloss }))();
    m.mrtNode = aux(n, R);
    const mesh = new Mesh(geo, m);
    scene.add(mesh);
    return mesh;
  };
  {
    const parts: BufferGeometry[] = BOXES.map(([c, h]) => new BoxGeometry(h[0] * 2, h[1] * 2, h[2] * 2).translate(c[0], c[1], c[2]));
    for (const [a, b] of STRUTS) {
      const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const g = new BoxGeometry(STRUT_R * 2, d.length(), STRUT_R * 2.6);
      g.rotateZ(-Math.atan2(d.x, d.y));
      g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      parts.push(g);
    }
    solidThing(mergeGeometries(parts), [0.33, 0.21, 0.13], 0.62, 0.25);
    solidThing(mergeGeometries(BALLS.map(([c, r]) => new SphereGeometry(r, 64, 40).translate(c[0], c[1], c[2]))), [0.86, 0.85, 0.82], 0.98, 0.9);
  }
  // ---- the foxes: one mesh, sixteen times; each vertex turned by its two parts' turns at the fox's phase of the
  // gait (the table), then laid along the way
  say("modelling a fox");
  const t0 = performance.now();
  const foxGeo = critterGeometry(num("cell", 0.006));
  const gaitTex = gaitTexture(STRIDE);
  const foxMs = performance.now() - t0;
  {
    const m = new MeshBasicNodeMaterial(SHEETS ? { side: DoubleSide } : {});
    const vN = varyingProperty("vec3", "vFoxN"),
      vRest = varyingProperty("vec3", "vFoxRest"),
      vP = varyingProperty("vec3", "vFoxP");
    const rot = (q: N, v: N) => v.add(T.cross(q.xyz, T.cross(q.xyz, v).add(v.mul(q.w))).mul(2));
    m.positionNode = Fn(() => {
      const s = float(instanceIndex)
        .add(uTime.mul(STEPS))
        .mul(LP / NF);
      const row = s.div(STRIDE).add(0.5 / 64);
      const sk = attribute("skin", "vec4");
      const part = (b: N) => {
        const q = normalize(texture(gaitTex, vec2(b.mul(2).add(0.5).div(BONES * 2), row)).level(0));
        const t = texture(gaitTex, vec2(b.mul(2).add(1.5).div(BONES * 2), row)).level(0).xyz;
        return { p: rot(q, positionGeometry).add(t), n: rot(q, normalGeometry) };
      };
      const a = part(sk.x),
        b = part(sk.y);
      const pl = mix(b.p, a.p, sk.z).toVar(),
        nl = normalize(mix(b.n, a.n, sk.z)).toVar();
      const f = pathAt(s.add(pl.z)).toVar();
      const world = vec3(f.x.add(pl.x.mul(f.w)), pl.y, f.y.sub(pl.x.mul(f.z))).toVar();
      vN.assign(vec3(nl.x.mul(f.w).add(nl.z.mul(f.z)), nl.y, nl.z.mul(f.w).sub(nl.x.mul(f.z))));
      vRest.assign(positionGeometry);
      vP.assign(world);
      return world;
    })();
    m.colorNode = Fn(() => {
      const R = worldOf(vP);
      // (?sheets: a fox is only in the world its side of the plane is)
      if (SHEETS) Discard(foxesIn(R, vP).lessThan(0.5));
      const n = normalize(vN);
      const col = surface({ p: vP, n, R, albedo: FOXC, value: 0.95, hp: vRest, d1: [0.16, 0.55, 0.82], d2: [0.62, -0.68, 0.39], gloss: 0.22, clay: 1 });
      // where it is cut by the plane we look into it: the cut, flat (clay, or blank paper)
      const cut = mix(PAPER, vec3(0.5, 0.2, 0.12), R);
      return SHEETS ? select(frontFacing, col, cut) : col;
    })();
    m.mrtNode = aux(SHEETS ? select(frontFacing, normalize(vN), vec3(select(vP.x.lessThan(0), float(1), float(-1)), 0, 0)) : normalize(vN), worldOf(vP));
    const foxes = new InstancedMesh(foxGeo, m, NF);
    foxes.frustumCulled = false;
    scene.add(foxes);
  }

  // ---- the picture: the outlines of what is drawn, found from depth and normals; the paper
  const scenePass = TSL.pass(scene, camera);
  scenePass.setMRT(mrt({ output, aux: vec4(0) }));
  const col = scenePass.getTextureNode("output"),
    auxT = scenePass.getTextureNode("aux"),
    depT = scenePass.getTextureNode("depth");
  const pipe = new RenderPipeline(renderer);
  const uNear = uniform(0.03),
    uFar = uniform(200);
  pipe.outputNode = Fn(() => {
    const px = vec2(1).div(screenSize);
    const wide = vec2(screenSize.x.div(screenSize.y), 1);
    const o = px.mul(uPen2.z);
    const dirs = [vec2(o.x, 0), vec2(o.x.negate(), 0), vec2(0, o.y), vec2(0, o.y.negate())];
    // an outline: where the depth bends or the surface turns, looked for a little off the pixel (by smooth noise,
    // so the line strays as a hand does), and pressed harder here than there
    const outline = (scale: number, seed: number, stray: number) => {
      const w = texture3D(noiseTex, vec3(screenUV.mul(wide).mul(scale), uBoil.z.add(seed))).level(0);
      const at = screenUV.add(vec2(w.r, w.a).sub(0.5).mul(px).mul(uPen2.w).mul(stray)).toVar();
      const A = (d: N) => auxT.sample(at.add(d)),
        Z = (d: N) => perspectiveDepthToViewZ(depT.sample(at.add(d)).r, uNear, uFar).negate();
      const ac = A(vec2(0)).toVar(),
        zc = Z(vec2(0)).toVar();
      const nc = vec3(ac.x, ac.y, ac.z).mul(2).sub(1);
      const zs = dirs.map((d) => Z(d).toVar());
      const bend = abs(zs[0].add(zs[1]).sub(zc.mul(2)))
        .add(abs(zs[2].add(zs[3]).sub(zc.mul(2))))
        .div(zc);
      const turn = float(0).toVar();
      const drawn = ac.w.toVar();
      for (const d of dirs) {
        const a = A(d).toVar();
        const dn = nc.sub(vec3(a.x, a.y, a.z).mul(2).sub(1));
        turn.assign(max(turn, dot(dn, dn).mul(0.5)));
        drawn.assign(max(drawn, a.w));
      }
      const press = smoothstep(0.2, 0.55, texture3D(noiseTex, vec3(screenUV.mul(wide).mul(scale * 2.7), uBoil.y.add(seed))).level(0).r);
      // (fainter with distance, gone where the floor has faded into the paper)
      return max(smoothstep(0.01, 0.03, bend), smoothstep(0.16, 0.5, turn))
        .mul(step01(drawn))
        .mul(float(1).sub(smoothstep(4.5, 9.5, zc)))
        .mul(press.mul(0.65).add(0.35));
    };
    // twice: a firm line, and a looser, fainter one that strays further from it
    const edge = NO.has("outline") ? float(0) : max(outline(6, 0.11, 1), outline(2.6, 0.57, 2.6).mul(0.5));
    const grain = hash2(floor(screenCoordinate.xy)).mul(0.4).add(0.6);
    const c = col.sample(screenUV).rgb.toVar();
    c.assign(mix(c, GRAPHITE.mul(0.7), edge.mul(uPen2.y).mul(grain)));
    // the paper's fibres under what is drawn, and the corners a little darker
    const here = auxT.sample(screenUV);
    const fibre = texture3D(noiseTex, vec3(screenCoordinate.xy.div(420), 0.77)).level(0).r.sub(0.5);
    c.mulAssign(float(1).add(fibre.mul(0.07).mul(here.w)));
    const q = screenUV.sub(0.5);
    c.mulAssign(float(1).sub(dot(q, q).mul(0.35)));
    c.assign(select(uLight2.z.equal(5), vec3(here.x, here.y, here.z), c));
    c.assign(select(uLight2.z.equal(6), vec3(edge), c));
    c.assign(select(uLight2.z.equal(8), vec3(here.w), c));
    return vec4(c, 1);
  })();
  function step01(x: N) {
    return smoothstep(0.4, 0.6, x);
  }

  // ---- the panel
  const state = { frame: 0, hold: -1, pause: false, ready: false, world: 0, foxMs, ms: 0 };
  const gui = new GUI({ title: "portal: drawn" });
  gui.close();
  for (const k of Object.keys(look) as LookKey[]) if (ranges[k]) gui.add(look, k, ...(ranges[k] as [number, number, number]));
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  if (!query.has("clean")) canvas.after(stats.dom);
  else gui.hide();
  // ?orbit: the eye by hand (drag, wheel); it changes world when it goes through the opening
  const orbit = query.has("orbit") ? new OrbitControls(camera, canvas) : null;
  if (orbit) {
    camera.position.set(-3.6, 1.5, -2.2);
    orbit.target.set(0, 0.6, 0);
    orbit.enableDamping = true;
  }
  const last = new Vector3().copy(camera.position);
  const target = new Vector3();

  const prims = primBuf.value.array as Float32Array,
    bounds = boundBuf.value.array as Float32Array;
  const frame = (t: number) => {
    // the foxes' cones, for the shadows
    for (let f = 0; f < NF; f++) {
      const s = ((f + t * STEPS) * LP) / NF;
      const ps = primsAt((((s / STRIDE) % 1) + 1) % 1, STRIDE);
      ps.forEach((q, j) => {
        const a = alongJS(s, q.a as V3),
          b = alongJS(s, q.b as V3);
        prims.set([a[0], a[1], a[2], q.ra, b[0], b[1], b[2], q.rb], (f * NP * 2 + j * 2) * 4);
      });
      const c = alongJS(s, [0, 0.28, -0.05]);
      bounds.set([c[0], c[1], c[2], 0], f * 4);
    }
    (primBuf.value as { needsUpdate: boolean }).needsUpdate = true;
    (boundBuf.value as { needsUpdate: boolean }).needsUpdate = true;
    renderer.compute(volK);

    if (orbit) {
      orbit.update();
      // through the opening since the last frame?
      const a = last,
        b = camera.position;
      if (a.x * b.x < 0) {
        const k = -a.x / (b.x - a.x);
        const y = a.y + (b.y - a.y) * k,
          z = a.z + (b.z - a.z) * k;
        if (Math.abs(z) < W / 2 && y > 0 && y < H) state.world = 1 - state.world;
      }
      last.copy(b);
    } else {
      const c = camAt(t);
      camera.position.copy(c.pos);
      camera.lookAt(target.copy(c.pos).add(c.dir));
      state.world = c.world;
    }
    camera.fov = look.fov;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    uEye.value.copy(camera.position);
    uWorld.value = state.world;
    uTime.value = t;
    // the hand redraws `boil` times a second: the strokes' wobble is read from another place each time
    const k = look.boil > 0 ? Math.floor(t * SECS * look.boil) % Math.round(SECS * look.boil) : 0;
    const r = (n: number) => {
      const x = Math.sin(k * 127.1 + n * 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    uBoil.value.set(r(1), r(2), r(3));
    uPen.value.set(look.spacing * pixelRatio, look.wobble, look.wobbleSize, look.press);
    uPen2.value.set(look.rub, look.outline, look.line * pixelRatio, look.lineWobble * pixelRatio);
    uLight.value.set(look.soft, look.ao, look.sun, look.sky);
    uLight2.value.set(look.bounce, look.exposure, look.debug, 0);
    uSolid.value.set(look.mirror, look.bleed, look.clay, 0);
    pipe.render();
    state.frame++;
  };
  say("drawing");
  frame(0);
  state.ready = true;
  note?.remove();
  console.log(`portal drawn: fox ${foxGeo.attributes.position.count} vertices in ${foxMs.toFixed(0)} ms`);

  wrap.render = ({ playhead }) => {
    if (state.pause) return;
    frame(state.hold >= 0 ? state.hold : playhead);
    stats.update();
  };
  const time = async (t: number, n = 30) => {
    state.pause = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dev = (renderer.backend as any).device;
    await dev.queue.onSubmittedWorkDone();
    frame(t);
    await dev.queue.onSubmittedWorkDone();
    const t1 = performance.now();
    for (let i = 0; i < n; i++) {
      frame(t);
      await dev.queue.onSubmittedWorkDone();
    }
    state.pause = false;
    return (performance.now() - t1) / n;
  };
  Object.assign(window, { __portal: { look, state, renderer, time, seconds: SECS, camera, orbit } });
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    gui.destroy();
    stats.dom.remove();
    renderer.dispose();
  };
};

const settings = {
  mode: "webgpu",
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  animate: true,
  duration: SECS * 1000,
  exportFps: 60,
  framesFormat: ["webm"],
} satisfies SketchSettings;

ssam(sketch, settings);
