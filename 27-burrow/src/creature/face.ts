/**
 * A face drawn over a ball of fur: not painted on the hairs but a thin layer of its own, a patch of the ball's
 * front at about the fur's surface, drawn after the hairs. Eyes, mouth and blush are distance fields in the
 * face's own 2D coordinates (unit directions of the ball, as bake/mochi.py's `face`), so any expression is a
 * few numbers; their edges are roughened by fine noise, so they sink into the fluff instead of floating on it.
 * Lit as the fur is lit, softly: the key and the haze.
 */
import {
  abs,
  float,
  hash,
  length,
  max,
  min,
  mix,
  normalize,
  normalWorld,
  dot,
  positionGeometry,
  sin,
  smoothstep,
  uniform,
  vec2,
  clamp,
  floor,
} from "three/tsl";
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3, Vector4 } from "three/webgpu";

/** What a face shows, all 0..1. */
export type Expression = {
  /** 0: closed happy arcs (^ ^), 1: open round eyes */
  eyes: number;
  /** how open the mouth is (0: a smiling line) */
  mouth: number;
  /** blush */
  blush: number;
  /** squeeze: the eyes' lines thicker, the face a little wider (laughing) */
  squeeze: number;
  /** eyes screwed shut, > <, for effort or a brace for impact */
  wince?: number;
  /** the mouth an O instead of a D */
  round?: number;
  /** where open eyes look, -1..1 each way */
  lookX?: number;
  lookY?: number;
};

export type FaceLight = { key: any; keyColour: any; sky: any };

/** A patch of a sphere of radius R about +z, out to `reach` (sine of its angle), as a grid. */
const cap = (R: number, reach: number, n = 48) => {
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * 2 - 1;
      const y = (j / n) * 2 - 1;
      const dx = x * reach;
      const dy = y * reach;
      const dz = Math.sqrt(Math.max(1 - dx * dx - dy * dy, 0));
      pos.push(dx * R, dy * R, dz * R);
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      index.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(index);
  return g;
};

export function createFace(light: FaceLight, radius = 1.16) {
  const geometry = cap(radius, 0.72);
  const ink = uniform(new Vector3(0.045, 0.012, 0.025));
  const mouthIn = uniform(new Vector3(0.62, 0.14, 0.26));
  const tongue = uniform(new Vector3(1.0, 0.48, 0.56));
  const blushColour = uniform(new Vector3(1.0, 0.5, 0.6));
  /** how rough the edges are (in face units) */
  const fuzz = uniform(0.009);
  /** the whole face, 1 as drawn in bake/mochi.py */
  const size = uniform(1.25);

  const make = () => {
    const e = uniform(new Vector4(0, 0.5, 1, 0)); // eyes, mouth, blush, squeeze
    const f = uniform(new Vector4(0, 0, 0, 0)); // wince, round, look x, look y
    /** light of the page's own on this face, beyond the key and the haze (lanterns): a colour, already summed */
    const extra = uniform(new Vector3());
    const m = new MeshBasicNodeMaterial();
    const d: any = normalize(positionGeometry);
    // the noise that roughens every edge: fine streaks running out from the face's middle, as hair lies
    const cell = floor(vec2(d.x, d.y).mul(420));
    const grain = hash(cell.x.add(cell.y.mul(733)).add(17)).sub(0.5);
    const rough = grain.mul(fuzz).mul(2);
    const x = d.x.div(e.w.mul(0.06).add(1)).div(size);
    const y = d.y.div(size);
    const soft = 0.004;
    const shape = (dist: any) => float(1).sub(smoothstep(-soft, soft, dist.add(rough)));

    let inkA: any = float(0);
    let blushA: any = float(0);
    for (const sx of [-1, 1]) {
      const cx = sx * 0.27;
      const cy = 0.1;
      const px = x.sub(cx);
      const py = y.sub(cy);
      // closed: the top half of a ring; open: a filled oval with a highlight left white
      const thick = e.w.mul(0.008).add(0.03);
      const arc = abs(length(vec2(px, py)).sub(0.1)).sub(thick);
      const arcTop = max(arc, py.negate().sub(0.012));
      const ox = px.sub(f.z.mul(0.03));
      const oy = py.add(0.03).sub(f.w.mul(0.025));
      const oval = length(vec2(ox.div(0.055), oy.div(0.075))).sub(1).mul(0.055);
      // screwed shut: a chevron pointing in to the nose
      const tip = vec2(-sx * 0.045, -0.02);
      const arm = (to: [number, number]) => {
        const q = vec2(px, py).sub(tip);
        const ba = vec2(to[0], to[1]).sub(tip);
        const h = clamp(q.dot(ba).div(ba.dot(ba)), 0, 1);
        return length(q.sub(ba.mul(h)));
      };
      const chevron = min(arm([sx * 0.06, 0.045]), arm([sx * 0.06, -0.085])).sub(0.022);
      const eye = shape(mix(mix(arcTop, oval, e.x), chevron, f.x));
      const glint = float(1)
        .sub(smoothstep(0.012, 0.018, length(vec2(ox.sub(0.018), oy.sub(0.025)))))
        .mul(e.x)
        .mul(float(1).sub(f.x));
      inkA = max(inkA, eye.mul(float(1).sub(glint)));
      // blush: an ellipse of diagonal stripes
      const bx = x.sub(sx * 0.43).div(0.085);
      const by = y.add(0.05).div(0.05);
      const inside = shape(length(vec2(bx, by)).sub(1).mul(0.05));
      const stripe = smoothstep(-0.45, 0.05, sin(x.mul(sx).add(y).mul((2 * Math.PI) / 0.03)));
      blushA = max(blushA, inside.mul(stripe).mul(e.z));
    }
    // the mouth: the lower half of an ellipse, its height opening; nearly shut, an inked smiling line
    const my = -0.02;
    const h: any = mix(float(0.02), float(0.13), e.y);
    const mm = length(vec2(x.div(mix(float(0.1), float(0.13), e.y)), y.sub(my).div(h))).sub(1).mul(min(h, 0.11));
    const lower = max(mm, y.sub(my).sub(0.002));
    // an O: a whole oval, its size with how open
    const oh: any = mix(float(0.03), float(0.085), e.y);
    const ring = length(vec2(x.div(oh.mul(0.8)), y.sub(my).add(oh.mul(0.5)).div(oh))).sub(1).mul(oh.mul(0.8));
    const mouth = shape(mix(lower, ring, f.y));
    const tg = shape(length(vec2(x.div(0.07), y.sub(my).add(h.mul(0.85)).div(h.mul(0.42)))).sub(1).mul(0.03)).mul(smoothstep(0.25, 0.6, e.y))
      .mul(float(1).sub(f.y));
    const insideColour: any = mix(ink, mouthIn, smoothstep(0.15, 0.45, e.y));
    let rgb: any = mix(blushColour, ink, inkA);
    rgb = mix(rgb, mix(insideColour, tongue, tg), mouth);
    const alpha = max(max(inkA, mouth), blushA.mul(0.8));
    // lit softly, as the fur round it: the haze, and the key wrapped well round
    const N = normalWorld;
    const wrap = max(dot(N, light.key).add(0.5).div(1.5), 0);
    m.colorNode = rgb.mul(light.sky.mul(1.1).add(light.keyColour.mul(wrap).mul(0.7)).add(extra));
    m.opacityNode = alpha.mul(smoothstep(0.72, 0.6, length(vec2(d.x, d.y))));
    m.transparent = true;
    m.depthWrite = false;
    m.side = DoubleSide;
    const mesh = new Mesh(geometry, m);
    mesh.renderOrder = 10;
    mesh.frustumCulled = false;
    const set = (x: Expression) => {
      e.value.set(x.eyes, x.mouth, x.blush, x.squeeze);
      f.value.set(x.wince ?? 0, x.round ?? 0, x.lookX ?? 0, x.lookY ?? 0);
    };
    return { mesh, set, extra };
  };
  return { make, look: { ink, mouthIn, tongue, blushColour, fuzz, size } };
}
