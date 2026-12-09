/**
 * The creatures' coat on the GPU: every hair drawn, its light asked of the networks.
 *
 * Two steps, as in spitevember/20-cocoon (which this is taken from):
 *   1. a compute pass runs the network at every control point of every hair and stores a colour there;
 *   2. each hair is ribbons from point to point, turned to the eye, never thinner than a pixel (a thinner hair is
 *      drawn a pixel wide and that much fainter), coloured by what step 1 stored.
 * The skin under the coat is a mesh lit the same way, at its vertices.
 *
 * Many creatures, one coat. The hairs, the order they are drawn in, the networks and the two materials are shared;
 * a creature has only its stored light and a handful of numbers (`State`) that the shaders read per object. So a
 * creature costs what is drawn of it and what is lit of it, and both are chosen: `setLevel` draws a half, a
 * quarter or an eighth of its hairs (each that much wider), and `light` is called for as few creatures a frame as
 * one likes, since light changes slowly and what was stored stays.
 *
 * All of it lives in a creature's own frame (a unit is its body's radius): the eye and the lamps are brought into
 * that frame, so it can stand anywhere, turned any way, at any size. Its shape and colour can be bent a little
 * without the networks knowing (`Look`): they still light the creature they learnt.
 */
import {
  abs,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  exp,
  float,
  Fn,
  floor,
  hash,
  If,
  instancedArray,
  instanceIndex,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  positionLocal,
  pow,
  saturate,
  select,
  sin,
  smoothstep,
  sqrt,
  storage,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  vertexIndex,
  wgslFn,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  Vector2,
  Vector3,
  Vector4,
  type PerspectiveCamera,
  type WebGPURenderer,
} from "three/webgpu";
import { env } from "../env";

/** Stalks and their bobbles: drawn at every point at every level, not made longer with the fur. */
const STEMS = new Set(["stalk", "bob"]);
/** A kind the levels of detail do not name thins as the one named here does. */
const LIKE: Record<string, string> = { wisp: "guard", bob: "down", tuft: "guard" };
const strideOf = (strides: Record<string, number>, name: string) =>
  name === "stalk" ? 1 : (strides[name] ?? strides[LIKE[name]] ?? 1);
import type { Layer, Puff } from "./load";
import { fold, headMats, netCode, type Lamp } from "./net";

/** What the bake's flat skin says of its relief, once it is rounded to 8 bits: (128 / 255) * 2 - 1. */
const FLAT = 1 / 255;
/**
 * The levels of detail a creature can be drawn at (`setLevel`): the share of its hairs, how many control points one
 * ribbon spans for each kind of hair (a hair of 8 points is 7 ribbons at 1, 4 at 2, 2 at 4), and whether the far half
 * of the coat gets its own pass.
 *
 * A ribbon is four vertices whatever it spans, and vertices are what a coat costs. But up close every point of every
 * hair is drawn: with the short hairs of the face as two ribbons each instead of four, the edge of the face showed a
 * little more through them. Only from the half-detail level down, where a hair is under a pixel wide, do the long
 * hairs skip every other point (they stray from their true line by at most half their own width).
 * (?everyribbon in the URL draws the long hairs point to point at that level too, as it was, to compare.)
 */
const QUERY = new URLSearchParams(
  typeof location !== "undefined" ? location.search : "",
);
const EVERY = QUERY.has("everyribbon");
/**
 * ?strips: a hair is drawn in strips of a few stretches each (`chunk`), not stretch by stretch. A strip of four
 * stretches is ten vertices where four stretches are sixteen, and joins without a seam; but it is put in the draw
 * order as one thing, so hairs are in order strip by strip, not stretch by stretch. To be judged by eye: off unless
 * asked for.
 */
export const STRIPS = QUERY.has("strips");
/**
 * How stretches are given to the card: `unrolled`, as one run of vertices, four to a stretch, each finding its
 * stretch and its corner from its own number; or as instances of one small ribbon, as it was. The picture is the
 * same exactly. But this card takes far longer over a million instances of four vertices than over the same four
 * million vertices in a row: with the flock close, 7.8 ms a frame against 5.4.
 * (?instanced, or the panel's quality folder, for instances; after changing it while the page runs, `coat.redraw()`.)
 */
export const hairMode = { unrolled: !QUERY.has("instanced") };
const DETAIL = [
  {
    share: 1,
    stride: { down: 1, guard: 1, tuft: 1 },
    twoPasses: true,
    chunk: STRIPS ? 4 : 1,
  },
  {
    share: 0.5,
    stride: EVERY
      ? { down: 1, guard: 1, tuft: 1 }
      : { down: 1, guard: 2, tuft: 2 },
    twoPasses: true,
    chunk: STRIPS ? 4 : 1,
  },
  {
    share: 0.25,
    stride: { down: 2, guard: 2, tuft: 2 },
    twoPasses: false,
    chunk: STRIPS ? 2 : 1,
  },
  {
    share: 0.125,
    stride: { down: 4, guard: 4, tuft: 4 },
    twoPasses: false,
    chunk: 1,
  },
];
export const LEVELS = DETAIL.map((d) => d.share);

/** What one coat is that another is not. A coat without any of these costs nothing for them. */
export type CoatOptions = {
  /**
   * Its long hairs wind (a roller's ringlets): at half detail they keep every point. A ringlet turns twice in its
   * sixteen points, and with every other one left out it has corners.
   */
  curly?: boolean;
  /**
   * It was baked with no snow under it, lit and seen from every side (it rolls, or it hangs in the air). What the
   * snow does to it the page adds: it is darker towards where it touches (`floating` of what createCoat returns;
   * State.down, State.floor), and the flock gives it a lamp from below for what the snow throws back.
   */
  floating?: boolean;
  /** Its second colour is a band (Look.cap ends it), and it has a third on its face (Look.colour3, Look.face). */
  painted?: boolean;
  /**
   * What reaches far out from its body is left behind when it moves (a drifter's strands and mane): every hair is
   * bent by how far out it reaches, through four points that follow the body (State.trail), and waves in the air.
   */
  trailing?: boolean;
  /**
   * It is all fluff, and its skin was hardly ever seen in the bake, so the skin's network learnt nothing (a
   * pompom: its skin came out near black, and showed as a dark ball wherever few hairs were drawn). The skin is
   * lit here instead, as a matt ball in the fluff's shade.
   */
  plainSkin?: boolean;
  /**
   * In a pile: each creature knows up to four neighbours (State.near, in its own frame), whose bodies press its
   * hairs aside and whose bulk darkens its light (soft occlusion, and shadow from `key`).
   */
  pile?: boolean;
  /**
   * Its coat is springy: each hair lags by a share of its own (State.sway times 0.6..1.4, so the coat does not move
   * as one block), and the whole coat can puff out from the body (State.puff, body radii at a hair's tip), as it
   * does when it lands. The springs themselves are the page's.
   */
  springy?: boolean;
  /**
   * It gives light of its own (State.glow, the colour times how much): every hair glows, more towards its tip, a
   * few of them much more than the rest and twinkling, and the skin a little, under the fur.
   */
  glowing?: boolean;
  /**
   * Powder is left on it (State.powder, 0..1): its upper hairs (up is State.down turned over) take the powder's
   * colour, in patches and more towards their tips, from the top down as there is more of it. The page sheds it.
   */
  powdered?: boolean;
};
/** How many neighbours a creature in a pile knows. */
export const NEAR = 4;

/** How a creature differs from the one that was baked. None of it costs anything per frame. */
export type Look = {
  /** the coat's colour (times what the networks say, which is of white fur), and a second one in patches */
  colour: Vector3;
  colour2: Vector3;
  /** where the second colour is: along this direction of the body, from patch.x to patch.y of it; ragged by patch.z, as finely as patch.w */
  axis: Vector3;
  patch: Vector4;
  /** how long the hairs are, against the baked ones: of the coat, of the ear tufts, of the tail */
  fluff: Vector3;
  /** wider below (above 0) or above (below 0) */
  pear: number;
  seed: number;
  /** (a painted coat) the second colour ends from cap.x to cap.y along `axis`: a band, not all of that end of the body */
  cap?: Vector2;
  /** (a painted coat) a third colour about this direction: none where the cosine to it is face.x, all of it at face.y */
  colour3?: Vector3;
  faceAt?: Vector3;
  face?: Vector2;
};

type State = Look & {
  index: number;
  level: number;
  /** the eye in the creature's frame, and how many pixels a unit is at distance 1 */
  eye: Vector3;
  pixelsPerUnit: number;
  /** hairs are drawn this many times wider (when fewer of them are drawn) */
  widen: number;
  /** the share of its hairs that is drawn, and where the last of them fade out (see `setShare`) */
  share: number;
  fadeTo: number;
  /** the coat lags behind the body: how far a hair's tip is pushed, in the creature's frame */
  sway: Vector3;
  /** (a springy coat) how far out from the body the tips are puffed (body radii) */
  puff: number;
  /** (a glowing coat) the light it gives, colour times how much */
  glow: Vector3;
  /** (a powdered coat) how much powder is left on it, 0..1 */
  powder: number;
  litBase: number;
  skinBase: number;
  orderStart: number;
  farStart: number;
  /** where the eye was (as a direction in its frame) when its list was last made; and for which level */
  seenFrom: Vector3;
  seenLevel: number;
  seenShare: number;
  /** a list has been asked for and has not come yet */
  asked: boolean;
  /** how fast it is turning over, radians a second (a roller): its list must reach further round its back */
  spin: number;
  seenReach: number;
  /** (a floating coat) which way the snow is, in its own frame, and how far from its middle (body radii) */
  down: Vector3;
  floor: number;
  /** (a trailing coat) how far what is 0.6, 1.4, 2.4 and 3.6 radii out from the skin is left behind, in its frame */
  trail: Vector3[];
  /** (a pile) its neighbours in its own frame: xyz their middle, w the radius their body presses its fur out of (0: none) */
  near: Vector4[];
  /** (a pile) the same, w the radius they shade it as (their fur's outer reach) */
  shade: Vector4[];
};

export function createCoat(data: Puff, most: number, options: CoatOptions = {}) {
  const { head } = data;
  const detail = options.curly
    ? DETAIL.map((d) =>
        d.share === 0.5 ? { ...d, stride: { down: 1, guard: 1, tuft: 1 } } : d,
      )
    : DETAIL;
  const total = data.points.length / 4;
  /** The same for every creature. */
  const u = {
    /** the picture's size in pixels */
    screen: uniform(new Vector2(1, 1)),
    gain: uniform(1),
    /** how much hairs differ from their neighbours in brightness, and how much darker a hair is at its root */
    crisp: uniform(0.25),
    rootShade: uniform(0.3),
    /** how much of what is behind it a hair hides: below 1, the hairs under the top ones show through a little */
    cover: uniform(0.85),
    /** how dark the skin is at its outline, against face on (1 = no darker) */
    skinEdge: uniform(0.8),
    /** hairs of the far half of a coat come into sight from this far from the line of sight through its middle, over this much (in body radii) */
    rimFrom: uniform(1.0),
    /**
     * Painted over the coat at two places of the body (the cheeks): how pink, about which directions, from where
     * (cosine to them) none to where all. The bake has a blush of its own, but the networks keep little of so small a
     * patch of colour.
     */
    blush: uniform(new Vector3(1, 0.62, 0.7)),
    blushAt0: uniform(new Vector3(-0.56, -0.25, 0.8).normalize()),
    blushAt1: uniform(new Vector3(0.56, -0.25, 0.8).normalize()),
    blushFrom: uniform(0.955),
    blushTo: uniform(0.995),
    rimOver: uniform(0.35),
  };
  /** A number the shaders read from the creature whose mesh is being drawn. */
  const of = (init: any, pick: (s: State) => any, type?: string): any =>
    (type ? (uniform as any)(init, type) : uniform(init)).onObjectUpdate(
      ({ object }: any) => pick(object.userData.coat),
    );
  const o = {
    eye: of(new Vector3(0, 0, 8), (s) => s.eye),
    pixelsPerUnit: of(1000, (s) => s.pixelsPerUnit),
    widen: of(1, (s) => s.widen),
    fadeTo: of(2, (s) => s.fadeTo),
    sway: of(new Vector3(), (s) => s.sway),
    puff: of(0, (s) => s.puff),
    glow: of(new Vector3(), (s) => s.glow),
    powder: of(0, (s) => s.powder),
    litBase: of(0, (s) => s.litBase, "uint"),
    skinBase: of(0, (s) => s.skinBase, "uint"),
    orderStart: of(0, (s) => s.orderStart, "uint"),
    farStart: of(0, (s) => s.farStart, "uint"),
    colour: of(new Vector3(1, 1, 1), (s) => s.colour),
    colour2: of(new Vector3(1, 1, 1), (s) => s.colour2),
    axis: of(new Vector3(0, 1, 0), (s) => s.axis),
    patch: of(new Vector4(0, 1, 0, 1), (s) => s.patch),
    fluff: of(new Vector3(1, 1, 1), (s) => s.fluff),
    pear: of(0, (s) => s.pear),
    seed: of(0, (s) => s.seed),
    cap: of(new Vector2(5, 6), (s) => s.cap),
    colour3: of(new Vector3(1, 1, 1), (s) => s.colour3),
    faceAt: of(new Vector3(0, 0, 1), (s) => s.faceAt),
    face: of(new Vector2(2, 3), (s) => s.face),
    down: of(new Vector3(0, -1, 0), (s) => s.down),
    floor: of(1, (s) => s.floor),
    trail: [0, 1, 2, 3].map((k) => of(new Vector3(), (s) => s.trail[k])),
    near: Array.from({ length: NEAR }, (_, k) => of(new Vector4(), (s) => s.near[k])),
  };
  /** A point pushed out of its neighbours' bodies (a pile): fur pressed where they touch. */
  const pressed = (at: any): any => {
    if (!options.pile) return at;
    let q: any = at;
    for (const n of o.near) {
      const v = q.sub(n.xyz);
      const d = max(length(v), 1e-4);
      q = q.add(v.div(d).mul(max(n.w.sub(d), 0)));
    }
    return q;
  };
  /** How far a point of a trailing coat is moved from where it was baked (`q`), in the creature's frame. */
  const trail = (q: any): any => {
    const out: any = max(length(q).sub(1), 0);
    const part = (a: number, b: number): any => saturate(out.sub(a).div(b - a));
    let moved: any = o.trail[0].mul(part(0, 0.6));
    moved = mix(moved, o.trail[1], part(0.6, 1.4));
    moved = mix(moved, o.trail[2], part(1.4, 2.4));
    moved = mix(moved, o.trail[3], part(2.4, 3.6));
    // the air: a slow swell that runs out along it, neighbours together
    const swell: any = env.time
      .mul(1.3)
      .sub(out.mul(1.6))
      .add(q.x.mul(0.9))
      .add(q.z.mul(0.7))
      .add(o.seed);
    moved = moved.add(
      vec3(sin(swell), sin(swell.mul(0.7).add(1.3)).mul(0.4), sin(swell.mul(0.83).add(2.1)))
        .mul(0.045)
        .mul(out),
    );
    // a hair does not stretch: what is moved sideways comes in towards the body by as much as that shortens it
    const reach: any = max(out, 0.05);
    const short = reach.sub(sqrt(max(reach.mul(reach).sub(dot(moved, moved)), reach.mul(reach).mul(0.2))));
    return moved.sub(normalize(q).mul(short));
  };
  /**
   * What stands well out of the coat (the stalks, their bobbles, the longest wisps) is moved by the air: a field
   * of slow swells, smooth in space, so a bobble goes with the tip of its stalk. Nothing within `breezeFrom` of the
   * middle moves; beyond it, as the square of how far.
   */
  const breezeAmp = uniform(0.06);
  const breezeFrom = uniform(1.25);
  const breeze = (q: any): any => {
    const h: any = max(length(q).sub(breezeFrom), 0);
    const t: any = env.time;
    const ph: any = q.x.mul(1.3).add(q.z.mul(1.7)).add(o.seed);
    const way = vec3(
      sin(t.mul(1.1).add(ph)).add(sin(t.mul(2.3).add(ph.mul(2.1))).mul(0.35)),
      sin(t.mul(1.7).add(ph.mul(1.4))).mul(0.25),
      sin(t.mul(0.83).add(ph.mul(0.7)).add(1.7)).add(sin(t.mul(1.9).add(ph)).mul(0.3)),
    );
    return way.mul(h.mul(h)).mul(breezeAmp);
  };
  /** A floating coat towards the snow: how much darker it is where it touches, and over how far up that goes (body radii). */
  const floating = { shade: uniform(0.5), over: uniform(0.75) };
  /** How much of its light a point of the body keeps, for how near the snow it is. */
  const nearSnow = (q: any): any =>
    options.floating
      ? mix(
          float(1).sub(floating.shade),
          1,
          smoothstep(0, floating.over, o.floor.sub(dot(q, o.down))),
        )
      : float(1);

  const pos = instancedArray(data.points, "vec4");
  const featA = instancedArray(data.featA, "uvec4");
  const featB = instancedArray(data.featB, "uvec4");
  const lit = instancedArray(total * most, "vec4");
  const posR = storage(pos.value, "vec4", total).toReadOnly();
  const litR = storage(lit.value, "vec4", total * most).toReadOnly();

  /** The body bent: wider below or above. Hairs, skin and whatever sits on it go through the same. */
  const bend = (q: any) => {
    const wide = q.y.mul(o.pear).negate().add(1);
    return vec3(q.x.mul(wide), q.y, q.z.mul(wide));
  };
  /**
   * Painted shade (off at 0): where the light on it is low, a hair keeps how dark the networks make it but not their
   * grey; it goes to a deeper, more saturated colour of its own coat (the colour cubed, cast lilac-pink, held at
   * the coat's own value), so blue goes ultramarine and white goes lilac. Full light (`ref`, as bright as a white
   * wall facing it) and over is left as lit.
   */
  /** (a glowing coat) its hairs twinkle a whole number of times in this many seconds */
  const glowCycle = uniform(28);
  /** (a powdered coat) the powder's colour, and how fully it covers a hair it is on */
  const powderLook = {
    colour: uniform(new Vector3(0.97, 0.9, 0.84)),
    shade: uniform(new Vector3(0.62, 0.52, 0.95)),
    amount: uniform(0.78),
    reach: uniform(0.05),
  };
  const paintLook = { amount: uniform(0), ref: uniform(1.4), cast: uniform(new Vector3(0.82, 0.6, 0.86)) };
  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  const paintShade = (L: any, C: any): any => {
    const l = dot(L, LUMA);
    const deep = pow(C, vec3(3)).mul(paintLook.cast);
    const held = deep.mul(min(dot(C, LUMA).div(max(dot(deep, LUMA), 1e-3)), 1.8));
    const shadeOf = mix(held.mul(l), L.mul(C), smoothstep(0.05, paintLook.ref, l));
    return mix(L.mul(C), shadeOf, paintLook.amount);
  };
  /** The coat's colour at a direction of the body: one colour, and another in ragged patches. */
  const coatColour = (dir: any) => {
    const ragged = sin(
      dot(dir, vec3(3.1, 2.3, 4.7))
        .mul(o.patch.w)
        .add(o.seed),
    ).mul(
      sin(
        dot(dir, vec3(-2.7, 4.1, 1.3))
          .mul(o.patch.w)
          .add(o.seed.mul(1.7)),
      ),
    );
    const along = dot(dir, o.axis).add(ragged.mul(o.patch.z));
    const two = smoothstep(o.patch.x, o.patch.y, along);
    const cheek = max(
      smoothstep(u.blushFrom, u.blushTo, dot(dir, u.blushAt0)),
      smoothstep(u.blushFrom, u.blushTo, dot(dir, u.blushAt1)),
    );
    const blushed = mix(vec3(1, 1, 1), u.blush, cheek);
    if (!options.painted) return mix(o.colour, o.colour2, two).mul(blushed);
    return mix(
      mix(
        o.colour,
        o.colour2,
        two.mul(float(1).sub(smoothstep(o.cap.x, o.cap.y, along))),
      ),
      o.colour3,
      smoothstep(o.face.x, o.face.y, dot(dir, o.faceAt)),
    );
  };

  // ---- the networks (one creature at a time: these are set before each run)

  const lighting = {
    eye: uniform(new Vector3(0, 0, 8)),
    litBase: uniform(0, "uint"),
    skinBase: uniform(0, "uint"),
    // which points of which hairs are lit (see `light`): where the first kind's and the second kind's end in the
    // run, and for each kind how many points of a hair are lit and how far apart they are
    end0: uniform(0, "uint"),
    end1: uniform(0, "uint"),
    used: data.kinds.map(() => uniform(1, "uint")),
    stride: data.kinds.map(() => uniform(1, "uint")),
    // (a pile) the neighbours as they shade the one being lit, in its frame, and its key lamp's direction there
    shade: Array.from({ length: NEAR }, () => uniform(new Vector4())),
    key: uniform(new Vector3(0, 1, 0)),
  };
  /** How the neighbours in a pile darken one: soft occlusion (`occlusion`) and their shadow from the key (`shadow`, the key's share of the light). */
  const pileLook = { occlusion: uniform(0.9), shadow: uniform(0.55), soft: uniform(0.25) };
  /** How much light a point (p, its direction from the middle d) keeps, with the neighbours where they are. */
  const shaded = (p: any, d: any): any => {
    if (!options.pile) return float(1);
    let open: any = float(1);
    let lit: any = float(1);
    for (const n of lighting.shade) {
      const v = n.xyz.sub(p);
      const dist = max(length(v), 1e-3);
      const w = v.div(dist);
      const sinR = min(n.w.div(dist), 0.999);
      // the share of the sky it hides, by how squarely it stands over this point (cosine-weighted cap)
      const cap = sinR.mul(sinR).mul(max(dot(d, w).mul(0.75).add(0.25), 0));
      open = open.mul(float(1).sub(cap.mul(pileLook.occlusion).mul(select(n.w.greaterThan(0), float(1), float(0)))));
      // its shadow: the key within its disc, softly
      const cosR = sqrt(float(1).sub(sinR.mul(sinR)));
      const toward = dot(w, lighting.key);
      const inShadow = smoothstep(cosR.sub(pileLook.soft), cosR.add(pileLook.soft.mul(0.3)), toward);
      lit = lit.mul(float(1).sub(inShadow.mul(select(n.w.greaterThan(0), float(1), float(0)))));
    }
    return open.mul(mix(float(1).sub(pileLook.shadow), 1, lit));
  };
  const headOf = (net: Layer[]) => {
    const mats = headMats(net);
    return {
      net,
      rows: new Float32Array(mats * 16 * 3),
      offset: new Float32Array(3),
      mats: Array.from({ length: mats * 3 }, () => uniform(new Matrix4())),
      bias: uniform(new Vector3()),
    };
  };
  const heads = { on: headOf(data.nets.on), shell: headOf(data.nets.shell) };
  const headArgs = (h: ReturnType<typeof headOf>) => {
    const mats = h.mats.length / 3;
    const out: Record<string, unknown> = { bias: h.bias };
    ["r", "g", "b"].forEach((c, ci) => {
      for (let i = 0; i < mats; i++) out[`${c}h${i}`] = h.mats[ci * mats + i];
    });
    return out;
  };
  const runOn = wgslFn(netCode("run_on", data.nets.on, 7));
  const runShell = wgslFn(netCode("run_shell", data.nets.shell, 6));

  const [Mx, My, Mz] = head.body.M.map((r) => vec3(r[0], r[1], r[2]));
  /** How far a point at distance r along world direction d stands off the skin, as a share of the skin's radius there. */
  const standOff = (d: any, r: any) => {
    const own = vec3(dot(Mx, d), dot(My, d), dot(Mz, d));
    const rho = sqrt(own.y.mul(own.y).add(own.z.mul(own.z)).add(1e-12));
    const t = own.x.div(0.42);
    const w = own.x
      .mul(0.05)
      .add(1)
      .mul(float(1).sub(exp(t.mul(t).negate()).mul(0.022)));
    const { A, B, p } = head.body;
    const skin = pow(
      pow(abs(own.x).div(A), p).add(pow(rho.div(w.mul(B)), p)),
      -1 / p,
    );
    return r.div(skin).sub(1);
  };

  // One run for all the kinds of hair (each run has a cost of its own, whatever it lights: one is a third of three),
  // and only over the points that are drawn: the first so many hairs of each kind, and of a hair that is drawn in
  // stretches two or four points long only the points those stretches end at.
  const N = data.kinds.length;
  if (N > 8) throw new Error("at most eight kinds of hair");
  /** where each kind's points end in the run (see `light`) */
  const ends = data.kinds.map(() => uniform(0, "uint"));
  const lightHairs = Fn(() => {
    {
      const pick = (values: any[]): any => {
        let out = values[N - 1];
        for (let k = N - 2; k >= 0; k--)
          out = select(instanceIndex.lessThan(ends[k]), values[k], out);
        return out;
      };
      const local: any = instanceIndex.sub(
        pick([uint(0), ...ends.slice(0, N - 1)]),
      );
      const used = pick(lighting.used);
      const P: any = pick(data.kinds.map((k) => uint(k.points)));
      const lastPoint = P.sub(uint(1));
      const j: any = (min as any)(
        local.mod(used).mul(pick(lighting.stride)),
        lastPoint,
      );
      const g: any = pick(data.kinds.map((k) => uint(k.first)))
        .add(local.div(used).mul(P))
        .add(j);
      const p = pos.element(g).xyz;
      const r = length(p);
      const d = p.div(r);
      const view = normalize(lighting.eye.sub(p));
      const off = standOff(d, r);
      // Behind the body, as seen from the eye: nobody will see what light it has. (For an eye far away that is
      // d.view < -sqrt(1 - 1 / rho^2), rho the point's distance in body radii; a near eye sees a little further
      // round, and a creature that turns shows more before it is lit again: hence the margin.)
      const rho = off.add(1);
      const horizon = sqrt(max(float(1).sub(float(1).div(rho.mul(rho))), 0))
        .negate()
        .sub(
          float(1.3)
            .div(length(lighting.eye.sub(p)))
            .add(0.3),
        );
      If(dot(d, view).greaterThan(horizon), () => {
        const before = pos.element(
          g.sub(select(j.greaterThan(uint(0)), uint(1), uint(0))),
        ).xyz;
        const after = pos.element(
          g.add(select(j.lessThan(lastPoint), uint(1), uint(0))),
        ).xyz;
        const tangent = normalize(after.sub(before));
        const t = float(j).div(float(lastPoint));
        const c = (runOn as any)({
          a: featA.element(g),
          b: featB.element(g),
          x7: vec4(d, view.x),
          x8: vec4(view.yz, tangent.xy),
          x9: vec4(tangent.z, d),
          x10: vec4(FLAT, FLAT, dot(d, tangent), dot(d, view)),
          x11: vec4(
            dot(tangent, view),
            t.mul(2).sub(1),
            clamp(off.mul(head.off), -1, 3),
            0,
          ),
          ...headArgs(heads.on),
        });
        lit.element(g.add(lighting.litBase)).assign(vec4(c.mul(shaded(p, d)), 1));
      });
    }
  })().compute(total);

  // ---- the skin

  const NU = 96;
  const NV = 48;
  const count = NU * (NV + 1);
  const skinPoints = new Float32Array(count * 4);
  const skinA = new Uint32Array(count * 4);
  const skinB = new Uint32Array(count * 4);
  const M = head.body.M;
  for (let iv = 0; iv <= NV; iv++)
    for (let iu = 0; iu < NU; iu++) {
      const phi = (iu / NU) * 2 * Math.PI;
      const th = (iv / NV) * Math.PI;
      const own = [
        Math.cos(th),
        Math.sin(th) * Math.cos(phi),
        Math.sin(th) * Math.sin(phi),
      ];
      const w = [0, 1, 2].map(
        (c) => own[0] * M[0][c] + own[1] * M[1][c] + own[2] * M[2][c],
      );
      const r = data.radial(w[0], w[1], w[2]);
      const at = (iv * NU + iu) * 4;
      skinPoints.set([w[0] * r, w[1] * r, w[2] * r, 0], at);
      data.place(w[0], w[1], w[2], skinA, at, skinB, at);
    }
  const index: number[] = [];
  for (let iv = 0; iv < NV; iv++)
    for (let iu = 0; iu < NU; iu++) {
      const a = iv * NU + iu;
      const b = iv * NU + ((iu + 1) % NU);
      index.push(a, a + NU, b, b, a + NU, b + NU);
    }
  const skinGeometry = new BufferGeometry();
  const skinXYZ = new Float32Array(count * 3);
  for (let i = 0; i < count; i++)
    skinXYZ.set(skinPoints.subarray(i * 4, i * 4 + 3), i * 3);
  skinGeometry.setAttribute("position", new BufferAttribute(skinXYZ, 3));
  skinGeometry.setIndex(index);
  const skinPos = instancedArray(skinPoints, "vec4");
  const skinFeatA = instancedArray(skinA, "uvec4");
  const skinFeatB = instancedArray(skinB, "uvec4");
  const skinLit = instancedArray(count * most, "vec4");
  const skinLitR = storage(skinLit.value, "vec4", count * most).toReadOnly();
  const shadeSkin = Fn(() => {
    const p = skinPos.element(instanceIndex).xyz;
    const d = normalize(p);
    const view = normalize(lighting.eye.sub(p));
    const c = (runShell as any)({
      a: skinFeatA.element(instanceIndex),
      b: skinFeatB.element(instanceIndex),
      x6: vec4(d, view.x),
      x7: vec4(view.yz, d.xy),
      x8: vec4(d.z, FLAT, FLAT, dot(d, view)),
      x9: vec4(dot(d, view), 0, 0, 0),
      ...headArgs(heads.shell),
    });
    skinLit.element(instanceIndex.add(lighting.skinBase)).assign(vec4(c.mul(shaded(p, d)), 1));
  })().compute(count);
  const skinMaterial = new MeshBasicNodeMaterial();
  skinMaterial.positionNode = bend(positionLocal);
  // Seen edge on, skin is behind far more hair than the hairs drawn over it there can show: darken it towards
  // its outline, or the body reads as a disc inside the coat.
  const skinDir = normalize(positionGeometry);
  const skinFacing = max(
    dot(skinDir, normalize(o.eye.sub(positionGeometry))),
    0,
  );
  if (options.plainSkin) throw new Error("plainSkin is christmasxp's");
  const skinLight: any = skinLitR.element(vertexIndex.add(o.skinBase)).xyz;
  skinMaterial.colorNode = (
    varying(
      paintShade(skinLight.mul(nearSnow(positionGeometry)), coatColour(skinDir)).add(
        options.glowing ? o.glow.mul(0.3) : vec3(0),
      ),
    ) as any
  )
    .mul(u.gain)
    .mul(mix(u.skinEdge, 1, pow(skinFacing, 1.4)));

  // ---- the hairs

  // One instance is the stretch of a hair between two control points, all kinds together, drawn from the skin
  // outwards: sorted once, by how far from the body's middle each stretch is. Ribbons are blended and write no
  // depth, so whatever is drawn last is what shows; in a coat this thick the inner hairs are in the others' shadow,
  // and drawn in any order they came out on top as often as not: a dim smooth ball where lit fur should be.
  if (total >= 1 << 20) throw new Error("too many hair points for 20 bits");
  // The far half's pass (below) is given only the outer part of the coat: what lies closer in than this can show
  // past the body's outline only right at its edge, where it and the near half are side by side, not one behind
  // the other; the near half's pass draws it.
  const OUTER = 1.1;
  /**
   * The stretches of the first `share` of the hairs of each kind (hairs are in shuffled order, so that is an even
   * thinning), each `stride` control points long, sorted from the skin outwards.
   */
  const list = (
    share: number,
    strides: Record<string, number>,
    twoPasses: boolean,
    chunk: number,
  ) => {
    const words: number[] = [];
    const ranks: number[] = [];
    const ends: number[] = [];
    const far: number[] = [];
    let farthest = 0;
    const q = data.points;
    data.kinds.forEach((k, kindIndex) => {
      const shown = Math.max(1, Math.round(k.n * share));
      const stride = strideOf(strides, k.name);
      for (let i = 0; i < shown; i++)
        for (let j = 0; j < k.points - 1; j += stride * chunk) {
          const g = k.first + i * k.points + j;
          const step = Math.min(stride, k.points - 1 - j);
          // (the other end of the stretch, or of the strip of `chunk` stretches)
          const h = g + Math.min(stride * chunk, k.points - 1 - j);
          const r =
            Math.hypot(
              q[g * 4] + q[h * 4],
              q[g * 4 + 1] + q[h * 4 + 1],
              q[g * 4 + 2] + q[h * 4 + 2],
            ) / 2;
          // where its first point is, which point of its hair that is, of which kind, and how many points on its other end is
          words.push((g | (j << 20) | (kindIndex << 24) | (step << 27)) >>> 0);
          ranks.push(i / k.n);
          ends.push(h);
          far.push(r);
          farthest = Math.max(farthest, r);
        }
    });
    const BINS = 8192;
    const starts = new Uint32Array(BINS + 1);
    const bin = (r: number) =>
      Math.min(BINS - 1, Math.floor((r / farthest) * BINS));
    for (const r of far) starts[bin(r) + 1]++;
    for (let b = 0; b < BINS; b++) starts[b + 1] += starts[b];
    const sorted = new Uint32Array(words.length);
    const rank = new Float32Array(words.length);
    const end = new Uint32Array(words.length);
    let outer = 0;
    far.forEach((r, n) => {
      // (bit 30: of the outer part of the coat, which the far half's pass draws when there are two)
      const isOuter = twoPasses && bin(r) >= bin(OUTER);
      const at = starts[bin(r)]++;
      sorted[at] = isOuter ? (words[n] | (1 << 30)) >>> 0 : words[n];
      rank[at] = ranks[n];
      end[at] = ends[n];
      if (isOuter) outer++;
    });
    return { sorted, rank, end, outer };
  };
  // One list for every level of detail, one after another in one buffer: a creature that draws a quarter of its
  // hairs is given a quarter as many instances, not all of them to throw away. The two lowest levels are for
  // creatures small in the picture: their hairs are drawn in stretches two and four times as long, in one pass, since
  // nobody can tell there which hair of the fringe is before which.
  const levels = detail.map((d) => {
    const { sorted, rank, end, outer } = list(
      d.share,
      d.stride,
      d.twoPasses,
      d.chunk,
    );
    // Where each stretch starts, in the list's own order (for `see`, which reads all of a list every time: in
    // this order it is one run through memory, in the hairs' own it was a jump for every stretch). And the outer
    // ones again, from the outside in, for the far half's pass. Of a strip, where it ends as well: it is long
    // enough to start behind the body and end past its outline.
    const strip = d.chunk > 1;
    const where = new Float32Array(sorted.length * 3);
    const tips = strip ? new Float32Array(sorted.length * 3) : undefined;
    const outerWords = new Uint32Array(outer);
    const outerWhere = new Float32Array(outer * 3);
    const outerTips = strip ? new Float32Array(outer * 3) : undefined;
    const outerRank = new Float32Array(outer);
    let o = outer;
    for (let i = 0; i < sorted.length; i++) {
      const g = (sorted[i] & 0xfffff) * 4;
      const h = end[i] * 4;
      where.set(data.points.subarray(g, g + 3), i * 3);
      tips?.set(data.points.subarray(h, h + 3), i * 3);
      if ((sorted[i] >>> 30) & 1) {
        o--;
        outerWords[o] = sorted[i];
        outerRank[o] = rank[i];
        outerWhere.set(data.points.subarray(g, g + 3), o * 3);
        outerTips?.set(data.points.subarray(h, h + 3), o * 3);
      }
    }
    return {
      share: d.share,
      chunk: d.chunk,
      sorted,
      rank,
      where,
      tips,
      outerWords,
      outerWhere,
      outerTips,
      outerRank,
      count: sorted.length,
      outer,
    };
  });
  /** What a creature costs to draw at each level with all of the level's hairs, against all of its hairs. */
  // (in vertices: a stretch is four, a strip of `chunk` stretches two for each of its points)
  const vertices = (l: (typeof levels)[number]) =>
    (l.count + l.outer) * 2 * (l.chunk + 1);
  const levelCost = levels.map((l) => vertices(l) / vertices(levels[0]));
  /** The level of detail whose list holds a share of the hairs: the coarsest that does. */
  const levelOf = (share: number) => {
    let level = LEVELS.length - 1;
    while (level > 0 && LEVELS[level] * 1.02 < share) level--;
    return level;
  };
  /**
   * What a creature costs to draw with a share of its hairs, against all of them: its list is its level's with the
   * hairs beyond its share left out, so within a level the cost goes with the share.
   */
  const cost = (share: number) => {
    const level = levelOf(share);
    return levelCost[level] * Math.min(1, share / LEVELS[level]);
  };

  // What is drawn of a creature is only what can be seen of it from where the eye is: about half of its coat
  // faces away, behind the body. So each creature has a list of its own (a slot in one buffer), made from its
  // level's list by leaving out what cannot show, in the same order; and made again when the eye has moved round
  // it by a few degrees (`see`). Every stretch that is left out is four vertices the card does not run.
  const SLOT_NEAR = Math.max(...levels.map((l) => l.count));
  const SLOT = SLOT_NEAR + Math.max(...levels.map((l) => l.outer));
  const drawLists = new Uint32Array(SLOT * most);
  const orderAttribute = instancedArray(drawLists, "uint").value as any;
  const order = storage(orderAttribute, "uint", drawLists.length).toReadOnly();
  /** How far round the back a list reaches (as the cosine of the angle past the outline), and when it is made anew. */
  /** How many lists have been made (to keep an eye on it). */
  const made = { lists: 0 };
  const REACH = 0.2;
  const TURNED = Math.cos((6 * Math.PI) / 180);
  // The lists are made in a worker (see.worker.ts): it is given the levels' lists once, and a creature's list
  // comes back a frame or two after it is asked for. Until then the creature goes on with the one it has, which
  // reaches far enough round the back to cover the turn in between.
  const worker = new Worker(new URL("./see.worker.ts", import.meta.url), {
    type: "module",
  });
  worker.postMessage({
    reach: REACH,
    levels: levels.map((l) => ({
      sorted: l.sorted,
      rank: l.rank,
      where: l.where,
      tips: l.tips,
      outerWords: l.outerWords,
      outerRank: l.outerRank,
      outerWhere: l.outerWhere,
      outerTips: l.outerTips,
    })),
  });
  const creatures: {
    state: State;
    near: Mesh;
    far: Mesh;
    variants: { near: Mesh; far: Mesh }[];
  }[] = [];
  worker.onmessage = (event: MessageEvent) => {
    const { id, level, share, e, near, far } = event.data as {
      id: number;
      level: number;
      share: number;
      e: [number, number, number];
      near: Uint32Array;
      far: Uint32Array;
    };
    const c = creatures[id];
    const s = c.state;
    s.asked = false;
    // (its level has changed since it asked: this list is of another, the next frame asks again)
    if (level !== s.level) return;
    // (stretches and strips of each length are meshes of their own: the one this list is for is shown)
    const chunk = levels[level].chunk;
    const now =
      c.variants[
        chunk === 1 && hairMode.unrolled ? UNROLLED : variantOf[chunk]
      ];
    if (c.near !== now.near) {
      c.near.visible = c.far.visible = false;
      now.near.renderOrder = c.near.renderOrder;
      now.far.renderOrder = c.far.renderOrder;
      c.near = now.near;
      c.far = now.far;
    }
    drawLists.set(near, s.orderStart);
    drawLists.set(far, s.farStart);
    setCount(c.near, Math.max(1, near.length));
    c.near.visible = near.length > 0;
    setCount(c.far, Math.max(1, far.length));
    c.far.visible = far.length > 0;
    if (near.length) orderAttribute.addUpdateRange(s.orderStart, near.length);
    if (far.length) orderAttribute.addUpdateRange(s.farStart, far.length);
    orderAttribute.needsUpdate = true;
    s.seenFrom.set(e[0], e[1], e[2]);
    s.seenLevel = level;
    s.seenShare = share;
    made.lists++;
  };

  /** A ribbon through `stretches + 1` points: two vertices at each (x: which point, y: which side). */
  const ribbon = (stretches: number) => {
    const corners: number[] = [];
    const index: number[] = [];
    for (let m = 0; m <= stretches; m++) corners.push(m, -1, 0, m, 1, 0);
    for (let m = 0; m < stretches; m++) {
      const a = m * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(corners), 3),
    );
    geometry.setIndex(index);
    return geometry;
  };
  // (the lengths the levels of detail ask for: one stretch, and whatever strips)
  const chunks = [...new Set(detail.map((d) => d.chunk))].sort((a, b) => a - b);
  const variantOf: Record<number, number> = {};
  chunks.forEach((chunk, n) => (variantOf[chunk] = n));

  const hairMaterial = (farHalf: boolean, strip: boolean, flat = false) => {
    const corner = vertexIndex.bitAnd(uint(3));
    const word: any = order.element(
      (farHalf ? o.farStart : o.orderStart).add(
        flat ? vertexIndex.shiftRight(uint(2)) : instanceIndex,
      ),
    );
    const g = word.bitAnd(uint(0xfffff));
    const j = word.shiftRight(uint(20)).bitAnd(uint(15));
    const kindIndex = word.shiftRight(uint(24)).bitAnd(uint(7));
    const step = word.shiftRight(uint(27)).bitAnd(uint(7));
    const isOuter = word.shiftRight(uint(30)).bitAnd(uint(1)).equal(uint(1));
    const byKind = (values: any[]): any => {
      let out = values[N - 1];
      for (let k = N - 2; k >= 0; k--)
        out = select(kindIndex.equal(uint(k)), values[k], out);
      return out;
    };
    const P = byKind(data.kinds.map((k) => uint(k.points)));
    const hair = g
      .sub(byKind(data.kinds.map((k) => uint(k.first))))
      .sub(j)
      .div(P);
    // Hairs are in shuffled order, so "the first so many" is an even thinning. The last of those that are drawn
    // are fainter, the very last gone: as the share changes, hairs come and go one by one, none all at once.
    const rank = float(hair).div(byKind(data.kinds.map((k) => float(k.n))));
    const vShown = varying(
      float(1).sub(smoothstep(o.fadeTo.mul(0.8), o.fadeTo, rank)),
    );

    // A straight ribbon from one control point to the next: the vertex at each end reads its own point, the other
    // end's (for which way the ribbon runs), the hair's root and its own light. Or, as a strip, a ribbon through
    // several points: a vertex reads its own point and the ones before and after it on the hair (the ribbon runs
    // the way from the one to the other there, so two strips of a hair meet without a seam).
    const side: any = flat
      ? float(corner.bitAnd(uint(1)))
          .mul(2)
          .sub(1)
      : positionGeometry.y;
    const b = posR.element(g);
    // which half of the coat this stretch (this strip, by its first point) is in: beyond the body's middle as the
    // eye sees it, or before it
    const depth = dot(b.xyz, normalize(o.eye));
    const beyond = depth.lessThan(0);
    // (of the far half, only what stands out past the body's outline can be seen at all)
    const pastOutline = dot(b.xyz, b.xyz)
      .sub(depth.mul(depth))
      .greaterThan(0.8 * 0.8);
    // (the lists leave out most of what cannot show; this is the exact test for what is left. A strip's first
    // point does not say whether its last is past the outline: that is left to the list, and to the skin, which
    // hides what is behind it either way.)
    const drawn = farHalf
      ? strip
        ? beyond
        : beyond.and(pastOutline)
      : beyond.not().or(isOuter.not());
    const root = posR.element(g.sub(j)).xyz;
    // longer or shorter than it was baked: the coat, the ear tufts, the tail
    const longer = byKind(
      data.kinds.map((k) => (STEMS.has(k.name) ? o.fluff.y : o.fluff.x)),
    );
    const last = float(P).sub(1);
    // (springy) this hair's own share of the lag
    const lag: any = options.springy
      ? hash(hair.add(kindIndex.mul(uint(7919))).add(uint(o.seed)).add(uint(911))).mul(0.8).add(0.6)
      : float(1);
    const place = (q: any, along: any) => {
      const a2 = along.mul(along);
      let at: any = bend(mix(root, q, longer))
        .add(o.sway.mul(a2).mul(lag))
        .add(breeze(q));
      if (options.springy) at = at.add(normalize(root).mul(o.puff.mul(a2).mul(lag)));
      return pressed(options.trailing ? at.add(trail(q)) : at);
    };
    let p: any, pb: any, pc: any, along: any, thick: any, lightAt: any;
    if (strip) {
      const lastPoint = P.sub(uint(1));
      // which point of its hair this vertex is, and the ones a step before and after it
      const at: any = (min as any)(
        j.add(uint(positionGeometry.x).mul(step)),
        lastPoint,
      );
      const before = at.sub((min as any)(at, step));
      const after = (min as any)(at.add(step), lastPoint);
      const first = g.sub(j);
      const own = posR.element(first.add(at));
      along = float(at).div(last);
      p = place(own.xyz, along);
      pb = place(posR.element(first.add(before)).xyz, float(before).div(last));
      pc = place(posR.element(first.add(after)).xyz, float(after).div(last));
      thick = own.w;
      lightAt = first.add(at);
    } else {
      const end: any = flat
        ? float(corner.shiftRight(uint(1)))
        : positionGeometry.x;
      const c = posR.element(g.add(step));
      const alongB = float(j).div(last);
      const alongC = float(j).add(float(step)).div(last);
      pb = place(b.xyz, alongB);
      pc = place(c.xyz, alongC);
      along = mix(alongB, alongC, end);
      p = mix(pb, pc, end);
      thick = mix(b.w, c.w, end);
      lightAt = g.add(step.mul(uint(end)));
    }

    const viewProj = cameraProjectionMatrix
      .mul(cameraViewMatrix)
      .mul(modelWorldMatrix);
    const clip: any = viewProj.mul(vec4(p, 1));
    const ahead = viewProj.mul(vec4(pc.sub(pb), 0));
    const way = ahead.xy.mul(clip.w).sub(clip.xy.mul(ahead.w)).mul(u.screen);
    const across: any = normalize(
      vec2(way.y.negate(), way.x).add(vec2(1e-12, 0)),
    );
    const wide = thick.mul(2).mul(o.widen).mul(o.pixelsPerUnit).div(clip.w);
    const half = max(wide, 1).mul(0.5).add(0.5);

    const material = new MeshBasicNodeMaterial();
    // (what isn't drawn is put outside the picture)
    material.vertexNode = select(
      drawn,
      vec4(
        clip.xy.add(
          across.mul(side).mul(half).mul(2).div(u.screen).mul(clip.w),
        ),
        clip.zw,
      ),
      vec4(0, 0, 2, 1),
    );
    // The networks give the light a hair should have on average: neighbours come out nearly alike, and in even
    // light a coat of them reads as a smooth ball. What makes fur look like fur there is that hairs differ (each is
    // partly behind others, in ways too fine to learn), so each gets its own brightness, steady along its length,
    // and is a little darker towards its root.
    const own = hash(hair.add(kindIndex.mul(uint(100003))).add(uint(o.seed)));
    const strand = float(1)
      .add(own.sub(0.5).mul(2).mul(u.crisp))
      .mul(mix(float(1).sub(u.rootShade), 1, along));
    let hairColour: any = coatColour(normalize(root));
    let powdered: any = float(0);
    if (options.powdered) {
      // (powder on it: from the top down as there is more, in patches, a hair's tip more than its root, and not
      // every hair; the patches are the body's, so they stay put as it turns)
      const dir: any = normalize(root);
      const up = o.down.negate();
      const patches = sin(dot(dir, vec3(5.3, 3.1, -4.2)).add(o.seed.mul(0.7)))
        .mul(sin(dot(dir, vec3(-3.4, 6.1, 2.9)).add(o.seed)))
        .add(sin(dot(dir, vec3(9.7, -7.3, 6.1)).add(o.seed.mul(1.3))).mul(0.45));
      const from = mix(float(1.15), powderLook.reach, o.powder);
      const on = smoothstep(from, from.add(0.3), dot(dir, up).add(patches.mul(0.28)));
      const each = hash(hair.add(kindIndex.mul(uint(7919))).add(uint(o.seed)).add(uint(311)));
      const mask = on.mul(smoothstep(0.08, 0.35, each.add(o.powder.mul(0.25)))).mul(mix(float(0.45), float(1), along));
      hairColour = mix(hairColour, powderLook.colour, mask.mul(powderLook.amount));
      powdered = mask.mul(powderLook.amount);
    }
    let shaded: any = paintShade(
      litR
        .element(lightAt.add(o.litBase))
        .xyz.mul(strand)
        .mul(nearSnow(p)),
      hairColour,
    );
    // (powder in shade goes to the powder's own shade colour, not to its colour cubed, which is brown)
    if (options.powdered) {
      const lit: any = litR.element(lightAt.add(o.litBase)).xyz.mul(strand).mul(nearSnow(p));
      const l = dot(lit, LUMA);
      const powderShaded = mix(powderLook.shade.mul(l), lit.mul(powderLook.colour), smoothstep(0.05, paintLook.ref, l));
      shaded = mix(shaded, powderShaded, powdered);
    }
    if (options.glowing) {
      // (its own light: more out at the tips; one hair in a few much brighter than the rest, and twinkling)
      const h2 = hash(hair.add(kindIndex.mul(uint(4099))).add(uint(o.seed)).add(uint(77)));
      // (a whole number of times every glowCycle seconds, so a looping page loops it too)
      const cycles = floor(h2.mul(glowCycle.mul(0.8))).add(glowCycle.mul(0.32).floor());
      const spark = pow(h2, 6).mul(7).mul(sin(env.time.mul(cycles.mul(2 * Math.PI).div(glowCycle)).add(h2.mul(61))).mul(0.4).add(0.6));
      shaded = shaded.add(o.glow.mul(along.mul(along).mul(0.85).add(0.15)).mul(spark.add(0.3)));
    }
    const vLight: any = varying(shaded);
    const vAcross: any = varying(side.mul(half));
    const vWide: any = varying(wide);
    // Hairs of the far half show only past the body's outline, and the skin cuts them off there along a clean
    // line: where the near half's fur is short (the face, turned to the side) that line shows, with the far half's
    // hairs standing behind it lit from their own side, like a look under the coat. So they come in gradually
    // from the outline outwards.
    const toEye = normalize(o.eye);
    const behind = dot(p, toEye);
    const fromAxis = sqrt(max(dot(p, p).sub(behind.mul(behind)), 0));
    const vFar = varying(
      mix(
        float(1),
        smoothstep(u.rimFrom, u.rimFrom.add(u.rimOver), fromAxis),
        float(1).sub(smoothstep(-0.25, 0.0, behind)),
      ),
    );
    material.colorNode = vLight.mul(u.gain);
    material.opacityNode = clamp(
      max(vWide, 1).mul(0.5).add(0.5).sub(abs(vAcross)),
      0,
      1,
    )
      .mul(min(vWide, 1))
      .mul(u.cover)
      .mul(vFar)
      .mul(vShown);
    material.transparent = true;
    material.depthWrite = false;
    // a ribbon always winds the same way on screen, whichever way its hair runs: draw both faces
    material.side = DoubleSide;
    return material;
  };
  // Out from the skin is towards the eye only on the half of the coat that faces it; on the other half it is away.
  // So the far half is drawn first, from the outside in, and then the near half from the inside out: along any
  // line of sight that is back to front (exactly, for an eye far away).
  // (unrolled: every mesh has a geometry of its own, for how much of it is drawn, and all of them the same indices)
  const flatIndex = (() => {
    const index = new Uint32Array(SLOT_NEAR * 6);
    for (let i = 0; i < SLOT_NEAR; i++)
      index.set(
        [0, 1, 2, 1, 3, 2].map((n) => i * 4 + n),
        i * 6,
      );
    return new BufferAttribute(index, 1);
  })();
  const flatGeometry = () => {
    const geometry = new BufferGeometry();
    geometry.setIndex(flatIndex);
    return geometry;
  };
  /** How many stretches (or strips) of a mesh are drawn. */
  const setCount = (m: Mesh, n: number) => {
    m.userData.items = n;
    if (m.userData.flat) m.geometry.setDrawRange(0, n * 6);
    else m.count = n;
  };
  const looks = chunks.map((chunk) => ({
    flat: false,
    geometry: ribbon(chunk),
    far: hairMaterial(true, chunk > 1),
    near: hairMaterial(false, chunk > 1),
  }));
  // (and stretches unrolled: the last of the looks)
  looks.push({
    flat: true,
    geometry: looks[0].geometry,
    far: hairMaterial(true, false, true),
    near: hairMaterial(false, false, true),
  });
  const UNROLLED = looks.length - 1;

  // ---- creatures

  let spawned = 0;
  const inverse = new Matrix4();
  const tmp = new Vector3();

  const setLevel = (c: Creature, level: number) => {
    c.state.level = level; // (its list is made for the new level the next time it is looked at: `see`)
  };

  /**
   * Asks for a creature's list of what can be seen of it, if the eye has moved round it, its level has changed, or
   * the share of its hairs it draws has moved by a twentieth.
   */
  const see = (c: Creature) => {
    const s = c.state;
    if (s.asked) return;
    const e = tmp.copy(s.eye).normalize();
    // A creature that is turning over shows its back sooner than its list comes: what it asks for reaches as far
    // round the back as it will have turned by then (a twelfth of a second on), and it asks less often.
    const turned = Math.max((6 * Math.PI) / 180, s.spin * 0.05);
    const reach = Math.min(
      1,
      s.spin > 0.2
        ? Math.sin(Math.min(Math.PI / 2, turned + 0.1 + s.spin * 0.085))
        : REACH,
    );
    if (
      s.seenLevel === s.level &&
      (s.spin > 0.2 ? e.dot(s.seenFrom) > Math.cos(turned) : e.dot(s.seenFrom) > TURNED) &&
      Math.abs(s.share - s.seenShare) < 0.05 * s.seenShare &&
      reach <= s.seenReach + 0.05
    )
      return;
    s.asked = true;
    s.seenReach = reach;
    worker.postMessage({
      id: s.index,
      level: s.level,
      share: s.share,
      e: [e.x, e.y, e.z],
      reach,
    });
  };

  /**
   * Draws this share of a creature's hairs (each that much wider), 1/8 to 1. Any share at all: the level of detail
   * that holds it is chosen here, and hairs fade in and out one by one as the share moves, so nothing switches.
   * Returns true when hairs have come that were not lit before (light it now).
   */
  const setShare = (c: Creature, share: number) => {
    const s = c.state;
    share = Math.min(1, Math.max(LEVELS.at(-1)!, share));
    s.share = share;
    // (a little more than the share's worth of width: the last hairs are faint)
    s.widen = 1 / (share * 0.9);
    s.fadeTo = share >= 0.999 ? 2 : share;
    // (a creature is on the coarsest list that holds its share; it leaves a list for a finer one only when its
    // share is clearly beyond it, so that it does not go back and forth between two)
    let level = s.level;
    while (level > 0 && share > LEVELS[level] * 1.06) level--;
    while (level < LEVELS.length - 1 && share <= LEVELS[level + 1] * 1.02)
      level++;
    if (level === s.level) return false;
    const more = level < s.level;
    setLevel(c, level);
    return more;
  };

  const spawn = (look: Look) => {
    if (spawned === most) throw new Error(`room for ${most} creatures`);
    const state: State = {
      ...look,
      index: spawned,
      level: 0,
      eye: new Vector3(0, 0, 8),
      pixelsPerUnit: 1000,
      widen: 1,
      share: 1,
      fadeTo: 2,
      sway: new Vector3(),
      puff: 0,
      glow: new Vector3(),
      powder: 0,
      litBase: spawned * total,
      skinBase: spawned * count,
      orderStart: spawned * SLOT,
      farStart: spawned * SLOT + SLOT_NEAR,
      seenFrom: new Vector3(),
      seenLevel: -1,
      seenShare: 1,
      asked: false,
      spin: 0,
      seenReach: REACH,
      down: new Vector3(0, -1, 0),
      floor: 1,
      trail: [new Vector3(), new Vector3(), new Vector3(), new Vector3()],
      near: Array.from({ length: NEAR }, () => new Vector4()),
      shade: Array.from({ length: NEAR }, () => new Vector4()),
    };
    if (options.painted) {
      state.cap ??= new Vector2(5, 6);
      state.colour3 ??= new Vector3(1, 1, 1);
      state.faceAt ??= new Vector3(0, 0, 1);
      state.face ??= new Vector2(2, 3);
    }
    spawned++;
    const mesh = (
      geometry: BufferGeometry,
      material: MeshBasicNodeMaterial,
      flat = false,
    ) => {
      const m = new Mesh(flat ? flatGeometry() : geometry, material);
      m.userData.coat = state;
      m.userData.flat = flat;
      m.userData.items = 1;
      m.frustumCulled = false;
      return m;
    };
    const group = new Group();
    const variants = looks.map((l) => ({
      far: mesh(l.geometry, l.far, l.flat),
      near: mesh(l.geometry, l.near, l.flat),
    }));
    const creature = {
      group,
      state,
      skin: mesh(skinGeometry, skinMaterial),
      /** its hairs: both passes, as stretches and as strips of each length (one of them is shown) */
      hair: new Group(),
      variants,
      /** the two that are shown now (see the worker's answer above) */
      far: variants[0].far,
      near: variants[0].near,
    };
    for (const v of variants) {
      v.near.visible = v.far.visible = false;
      creature.hair.add(v.far, v.near);
    }
    group.add(creature.skin, creature.hair);
    creatures.push(creature);
    // (no hairs until its first list has come: a frame or two)
    setLevel(creature, 0);
    setShare(creature, 1);
    return creature;
  };
  type Creature = ReturnType<typeof spawn>;

  /** Every frame, for every creature: where the eye is to it. (Its light is another matter: see `light`.) */
  const frame = (c: Creature, camera: PerspectiveCamera, size: Vector2) => {
    c.group.updateWorldMatrix(true, false);
    inverse.copy(c.group.matrixWorld).invert();
    c.state.eye.copy(camera.position).applyMatrix4(inverse);
    const scale = tmp.setFromMatrixScale(c.group.matrixWorld).x;
    c.state.pixelsPerUnit =
      (scale * size.y) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    u.screen.value.copy(size);
    see(c);
  };

  /**
   * Asks the networks for one creature's light and stores it: as much work as a creature costs, however many there are.
   * lamps: where each is (a world direction from the creature) and its colour as a white wall facing it would come
   * out; sky: the colour of a white wall under the open sky. Call `frame` first.
   */
  const light = (
    renderer: WebGPURenderer,
    c: Creature,
    lamps: { dir: Vector3; colour: Vector3 }[],
    sky: Vector3,
  ) => {
    inverse.copy(c.group.matrixWorld).invert();
    const local: Lamp[] = lamps.map((l) => {
      const d = tmp.copy(l.dir).transformDirection(inverse);
      return {
        dir: [d.x, d.y, d.z],
        colour: [l.colour.x, l.colour.y, l.colour.z],
      };
    });
    for (const h of Object.values(heads)) {
      fold(
        h.net,
        data.nets.lamp,
        head.tint,
        head.K,
        local,
        [sky.x, sky.y, sky.z],
        h.rows,
        h.offset,
      );
      h.mats.forEach((m, i) => m.value.fromArray(h.rows, i * 16));
      h.bias.value.fromArray(h.offset);
    }
    lighting.eye.value.copy(c.state.eye);
    c.state.shade.forEach((v, k) => lighting.shade[k].value.copy(v));
    if (local.length) lighting.key.value.fromArray(local[0].dir).normalize();
    lighting.litBase.value = c.state.litBase;
    lighting.skinBase.value = c.state.skinBase;
    // Only what is drawn: the first so many hairs (and a few more, for when the share grows before it is lit
    // again), and of each hair the points its stretches end at, at the level of detail it is drawn at (the finer
    // of the list it is drawn with now and the one it has asked for: the coarser one's points are among its).
    const s = c.state;
    const level = s.seenLevel < 0 ? s.level : Math.min(s.level, s.seenLevel);
    const share = Math.min(LEVELS[level], s.share * 1.1);
    const strides: Record<string, number> = detail[level].stride;
    let count = 0;
    data.kinds.forEach((k, n) => {
      const stride = strideOf(strides, k.name);
      const used = Math.ceil((k.points - 1) / stride) + 1;
      lighting.stride[n].value = stride;
      lighting.used[n].value = used;
      count += Math.max(1, Math.round(k.n * share)) * used;
      ends[n].value = count;
    });
    lightHairs.count = count;
    renderer.compute([shadeSkin, lightHairs]);
  };

  /** Has every creature's list made again (after `hairMode` has been changed). */
  const redraw = () => {
    for (const c of creatures) c.state.seenLevel = -1;
  };

  /** How many hair stretches are being drawn of a creature now (both passes). */
  const drawn = (c: Creature) =>
    c.near.userData.items + (c.far.visible ? c.far.userData.items : 0);

  return {
    spawn,
    setShare,
    frame,
    light,
    cost,
    drawn,
    made,
    redraw,
    mode: hairMode,
    uniforms: u,
    floating,
    powderLook,
    breeze: { amp: breezeAmp, from: breezeFrom },
    pile: pileLook,
    paint: paintLook,
    glowCycle,
    options,
  };
}

export type Coat = ReturnType<typeof createCoat>;
export type Creature = ReturnType<Coat["spawn"]>;
