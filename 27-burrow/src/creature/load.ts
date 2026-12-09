/**
 * What bake/export_puff.py wrote: the creature's hairs, and what was learnt about their light.
 *
 * Everything a hair point needs from the learnt textures is fixed (the point never moves on the body), so it is
 * looked up here once and packed 8 bits a number; the shader then reads two words per point and no texture.
 */

export type Layer = {
  rows: number;
  cols: number;
  w: Float32Array;
  b: Float32Array;
};
/** down, guard, wisp, stalk, bob: whatever the bake exported, in its order */
export type KindName = string;

type Head = {
  sections: Record<string, [number, number]>;
  shapes: Record<"on" | "shell" | "lamp", [number, number][]>;
  points: { base: number[]; span: number };
  kinds: Record<
    KindName,
    {
      n: number;
      points: number;
      knots: number;
      own: number;
      radius: number;
      taper?: [number, number];
    }
  >;
  coarse: { u: number; v: number; channels: number };
  fine: { u: number; v: number; channels: number };
  body: { M: number[][]; A: number; B: number; p: number };
  K: number;
  off: number;
  taper: [number, number];
  tint: number[][];
  ground: number;
  eyes: { at: number[]; radius: number }[];
  /** (the puff's) */
  beak?: { at: number[]; way: number[]; radius: number; length: number };
  /** what sits on the body and is no fur: balls, flattened along the way they face (see bake/roller.py, `parts`) */
  parts?: Part[];
  /** (a drifter) its arms as they hang at rest, in body radii: [arm][point][x, y, z] */
  arms?: number[][][];
  /** (a drifter) and its bare arms, with no pompom, the same way */
  tendrils?: number[][][];
  /** false: it was baked with no snow under it, lit and seen from every side (it rolls, or it hangs in the air) */
  snow?: boolean;
  hips?: number[][];
  /** the mouth, a line of points on the face */
  mouth?: number[][];
};
export type Part = {
  name: string;
  kind: string;
  at: number[];
  way: number[];
  radius: number;
  flat: number;
  colour: number[];
  rough: number;
};

export type Kind = { name: KindName; first: number; n: number; points: number };

export type Puff = {
  head: Head;
  kinds: Kind[];
  /** every hair's control points, kind after kind: x, y, z and half its width there */
  points: Float32Array;
  /** per point, two times four words of four numbers: the coarse texture; the fine one (2) and the hair's own (1) */
  featA: Uint32Array;
  featB: Uint32Array;
  nets: Record<"on" | "shell" | "lamp", Layer[]>;
  /** how far the uncrinkled skin is along a unit direction of the creature's own frame */
  radial: (x: number, y: number, z: number) => number;
  /** the learnt textures at a unit direction, packed as the shader wants them: four words of the coarse one into A, two of the fine one into B */
  place: (
    x: number,
    y: number,
    z: number,
    A: Uint32Array,
    a: number,
    B: Uint32Array,
    b: number,
  ) => void;
};

const halfFloats = (raw: ArrayBuffer, [from, size]: [number, number]) => {
  const u = new Uint16Array(raw.slice(from, from + size));
  const out = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) {
    const h = u[i];
    const e = (h >> 10) & 31;
    const f = h & 1023;
    out[i] =
      (h >> 15 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -24 * f);
  }
  return out;
};

/** A creature's coat, by its name: public/<name>/<name>.json and .bin. */
export const load = async (name: string): Promise<Puff> => {
  const base = `./${name}/${name}`;
  const [head, raw] = await Promise.all([
    fetch(`${base}.json`).then((r) => r.json() as Promise<Head>),
    fetch(`${base}.bin`).then((r) =>
      new Response(
        r.body!.pipeThrough(new DecompressionStream("gzip")),
      ).arrayBuffer(),
    ),
  ]);
  const section = (name: string) => new Uint8Array(raw, ...head.sections[name]);

  // the networks
  const numbers = halfFloats(raw, head.sections.weights);
  let at = 0;
  const nets = {} as Puff["nets"];
  for (const name of ["on", "shell", "lamp"] as const) {
    nets[name] = head.shapes[name].map(([rows, cols]) => {
      const w = numbers.subarray(at, at + rows * cols);
      const b = numbers.subarray(at + rows * cols, at + rows * cols + rows);
      at += rows * cols + rows;
      return { rows, cols, w, b };
    });
  }

  // the body, and its two textures
  const { M, A, B, p: power } = head.body;
  const radial = (x: number, y: number, z: number) => {
    const ox = M[0][0] * x + M[0][1] * y + M[0][2] * z;
    const oy = M[1][0] * x + M[1][1] * y + M[1][2] * z;
    const oz = M[2][0] * x + M[2][1] * y + M[2][2] * z;
    const rho = Math.hypot(oy, oz);
    const w = (1 + 0.05 * ox) * (1 - 0.022 * Math.exp(-((ox / 0.42) ** 2)));
    return (
      (Math.abs(ox / A) ** power + (rho / (B * w)) ** power) ** (-1 / power)
    );
  };
  const coarse = section("coarse");
  const fine = section("fine");
  const sample = (
    tex: Uint8Array,
    { u: U, v: V, channels }: Head["coarse"],
    u: number,
    v: number,
    out: Uint32Array,
    o: number,
  ) => {
    const x = u * U - 0.5;
    const y = v * V - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const xa = ((x0 % U) + U) % U;
    const xb = (xa + 1) % U;
    const ya = Math.min(Math.max(y0, 0), V - 1);
    const yb = Math.min(Math.max(y0 + 1, 0), V - 1);
    for (let c = 0; c < channels; c += 4) {
      let word = 0;
      for (let k = 0; k < 4; k++) {
        const t = (ix: number, iy: number) =>
          tex[(iy * U + ix) * channels + c + k];
        const value =
          (t(xa, ya) * (1 - fx) + t(xb, ya) * fx) * (1 - fy) +
          (t(xa, yb) * (1 - fx) + t(xb, yb) * fx) * fy;
        word |= Math.round(value) << (8 * k);
      }
      out[o + c / 4] = word >>> 0;
    }
  };
  const place: Puff["place"] = (x, y, z, outA, a, outB, b) => {
    const ox = M[0][0] * x + M[0][1] * y + M[0][2] * z;
    const oy = M[1][0] * x + M[1][1] * y + M[1][2] * z;
    const oz = M[2][0] * x + M[2][1] * y + M[2][2] * z;
    const u = (((Math.atan2(oz, oy) / (2 * Math.PI)) % 1) + 1) % 1;
    const v = Math.acos(Math.min(Math.max(ox, -1), 1)) / Math.PI;
    sample(coarse, head.coarse, u, v, outA, a);
    sample(fine, head.fine, u, v, outB, b);
  };

  // the hairs
  const KINDS = Object.keys(head.kinds);
  const kinds: Kind[] = [];
  const total = KINDS.reduce(
    (s, k) => s + head.kinds[k].n * head.kinds[k].points,
    0,
  );
  const points = new Float32Array(total * 4);
  const featA = new Uint32Array(total * 4);
  const featB = new Uint32Array(total * 4);
  const { base: from, span } = head.points;
  let first = 0;
  for (const name of KINDS) {
    const { n, points: P, radius, knots, own } = head.kinds[name];
    const [ta, tb] = head.kinds[name].taper ?? head.taper;
    const bytes = section(`points.${name}`);
    const codes = section(`codes.${name}`);
    const m = n * P * 3;
    for (let c = 0; c < 3; c++)
      for (let i = 0; i < n; i++) {
        // stored as steps of steps: add them up twice
        let q = 0;
        let step = 0;
        for (let j = 0; j < P; j++) {
          const o = (c * P + j) * n + i;
          const zig = bytes[o] | (bytes[m + o] << 8);
          if (j === 0) q = zig;
          else {
            const d = zig & 1 ? -(zig + 1) / 2 : zig / 2;
            step = j === 1 ? d : step + d;
            q += step;
          }
          points[(first + i * P + j) * 4 + c] = from[c] + (q / 65535) * span;
        }
      }
    for (let i = 0; i < n; i++)
      for (let j = 0; j < P; j++) {
        const g = first + i * P + j;
        const t = j / (P - 1);
        points[g * 4 + 3] = radius * (1 - ta * t ** tb);
        const [x, y, z] = [points[g * 4], points[g * 4 + 1], points[g * 4 + 2]];
        const r = Math.hypot(x, y, z);
        // the fine texture's two words go to featB; after them comes the hair's own
        place(x / r, y / r, z / r, featA, g * 4, featB, g * 4);
        const at = t * (knots - 1);
        const k = Math.min(Math.floor(at), knots - 2);
        const f = at - k;
        let word = 0;
        for (let c = 0; c < own; c++) {
          const a = codes[(i * knots + k) * own + c];
          const b = codes[(i * knots + k + 1) * own + c];
          word |= Math.round(a * (1 - f) + b * f) << (8 * c);
        }
        featB[g * 4 + 2] = word >>> 0;
      }
    kinds.push({ name, first, n, points: P });
    first += n * P;
  }
  return { head, kinds, points, featA, featB, nets, radial, place };
};
