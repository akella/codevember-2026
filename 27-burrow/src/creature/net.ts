/**
 * The small networks as WGSL, and the lamps folded into their last layer.
 *
 * A network's weights are written into the shader as numbers (read from a buffer they run many times slower), four
 * at a time: a layer is a sum of 4x4 matrices times vec4s. All but the last layer is fixed. The last one is linear,
 * and so is light: every lamp's direction, colour and the sky can be multiplied into it on the CPU once a frame,
 * which leaves three rows (red, green, blue) to dot with the hidden layer. Any number of lamps costs the same.
 */
import type { Layer } from "./load";

const f = (x: number) => {
  const t = x.toPrecision(6);
  return /[.e]/.test(t) ? t : t + ".0";
};

/** How many 4x4 matrices one colour's row of the folded head takes. */
export const headMats = (layers: Layer[]) =>
  Math.ceil(layers.at(-1)!.cols / 16);

/**
 * `fn name(a: vec4u, b: vec4u, x.., r0.., g0.., b0.., bias: vec3f) -> vec3f`
 * a, b: the learnt numbers of the place, 8 bits each, `packed` words of them in all; x: the other inputs.
 */
export const netCode = (name: string, layers: Layer[], packed: number) => {
  const body = layers.slice(0, -1);
  const inputs = Math.ceil(body[0].cols / 4);
  const plain = inputs - packed;
  const mats = headMats(layers);
  const args = [
    "a: vec4u",
    "b: vec4u",
    ...Array.from({ length: plain }, (_, i) => `x${packed + i}: vec4f`),
    ...["r", "g", "b"].flatMap((c) =>
      Array.from({ length: mats }, (_, i) => `${c}h${i}: mat4x4f`),
    ),
    "bias: vec3f",
  ];
  let code = `fn ${name}(${args.join(", ")}) -> vec3f {\n`;
  for (let i = 0; i < packed; i++)
    code += `  let x${i} = unpack4x8unorm(${i < 4 ? "a" : "b"}[${i % 4}]) * 2.0 - 1.0;\n`;
  let from = "x";
  body.forEach((l, k) => {
    for (let o = 0; o < Math.ceil(l.rows / 4); o++) {
      const terms = Array.from({ length: Math.ceil(l.cols / 4) }, (_, i) => {
        const m: string[] = [];
        for (let c = 0; c < 4; c++)
          for (let r = 0; r < 4; r++)
            m.push(
              o * 4 + r < l.rows && i * 4 + c < l.cols
                ? f(l.w[(o * 4 + r) * l.cols + i * 4 + c])
                : "0.0",
            );
        return `mat4x4f(${m.join(",")}) * ${from}${i}`;
      });
      const bias = `vec4f(${[0, 1, 2, 3].map((r) => f(l.b[o * 4 + r] ?? 0)).join(",")})`;
      // squared ReLU: smooth where plain ReLU leaves creases
      code += `  let s${k}_${o} = max(${[...terms, bias].join("\n    + ")}, vec4f(0.0));\n  let h${k}_${o} = s${k}_${o} * s${k}_${o} * 0.5;\n`;
    }
    from = `h${k}_`;
  });
  const H = Math.ceil(layers.at(-1)!.cols / 4);
  const row = (c: string) =>
    Array.from(
      { length: H },
      (_, i) => `dot(${c}h${i >> 2}[${i & 3}], ${from}${i})`,
    ).join(" + ");
  code += `  return max(vec3f(${row("r")}, ${row("g")}, ${row("b")}) + bias, vec3f(0.0));\n}\n`;
  return code;
};

export type Lamp = {
  dir: [number, number, number];
  colour: [number, number, number];
};

/** What the lamp network makes of a direction: K numbers. */
const lampVector = (layers: Layer[], d: number[]) => {
  let h = d;
  layers.forEach((l, k) => {
    const next = Array.from(l.b, (b, o) => {
      let s = b;
      for (let i = 0; i < l.cols; i++) s += l.w[o * l.cols + i] * h[i];
      return s;
    });
    h = k < layers.length - 1 ? next.map(Math.tanh) : next;
  });
  return h;
};

/**
 * The lamps and the sky multiplied into a network's last layer: `out` gets three rows of the hidden layer's width
 * (padded to whole matrices), `bias` the three numbers to add.
 * The last layer's outputs are K for white light, K for light the fur has warmed (each to be dotted with a lamp's
 * K numbers), and three more: the colour under an even white sky.
 */
export const fold = (
  net: Layer[],
  lampNet: Layer[],
  tint: number[][],
  K: number,
  lamps: Lamp[],
  sky: number[],
  out: Float32Array,
  bias: Float32Array,
) => {
  const last = net.at(-1)!;
  const hidden = last.cols;
  const stride = Math.ceil(hidden / 16) * 16;
  out.fill(0);
  bias.fill(0);
  const vectors = lamps.map((l) => lampVector(lampNet, l.dir));
  for (let c = 0; c < 3; c++) {
    for (let half = 0; half < 2; half++)
      for (let k = 0; k < K; k++) {
        let g = 0;
        for (let i = 0; i < lamps.length; i++)
          g += vectors[i][k] * lamps[i].colour[c];
        g *= tint[half][c];
        const row = (half * K + k) * hidden;
        for (let i = 0; i < hidden; i++)
          out[c * stride + i] += last.w[row + i] * g;
        bias[c] += last.b[half * K + k] * g;
      }
    const row = (2 * K + c) * hidden;
    for (let i = 0; i < hidden; i++)
      out[c * stride + i] += last.w[row + i] * sky[c];
    bias[c] += last.b[2 * K + c] * sky[c];
  }
};
