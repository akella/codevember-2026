import {
  DataTexture,
  NearestFilter,
  RGBAFormat,
  UnsignedByteType,
} from "three/webgpu";

/**
 * The whole palette, as material ramps.
 *
 * This is the ink-studio idea: a material is not a colour, it is a short
 * dark->light run of palette entries, and lighting only ever chooses *which
 * entry*. Nothing is mixed, so every pixel on screen is one of these swatches.
 * Each ramp shifts hue as it climbs (teal in the shadows, cream or pink in the
 * light), which is what stops flat shading from looking flat.
 *
 * Mood: a dusk-teal world lit by one warm source, after the reference scene.
 */
export const STEPS = 6;

export const RAMPS = {
  sky: ["#111c24", "#15232c", "#192a34", "#1e313c", "#243a45", "#2b4450"],
  stone: ["#17232c", "#253641", "#3a5160", "#5d7885", "#a9aa98", "#e6dcc2"],
  // what any surface turns into when lava light out-shines the sky
  ember: ["#211a20", "#4a2828", "#863c2e", "#c66436", "#eb9a50", "#ffd88e"],
  soil: ["#131b20", "#1e292d", "#2f3b3a", "#474f45", "#666a55", "#8f8f6f"],
  moss: ["#14242a", "#1c3835", "#2a5342", "#44724d", "#6f955c", "#a7bb7c"],
  leaf: ["#11242b", "#18393a", "#23594a", "#3b7d56", "#6ca468", "#b4cf8f"],
  vine: ["#16262a", "#223d35", "#365a3f", "#58794a", "#869c5c", "#bec382"],
  blossom: ["#382a45", "#654267", "#9d6389", "#d490ab", "#eebccb", "#fbe5e3"],
  flower: ["#43202f", "#822d44", "#c24658", "#ea7778", "#f7ad9e", "#fddccd"],
  bark: ["#151c23", "#27282f", "#403638", "#5c4a44", "#84705c", "#b09a7d"],
  rock: ["#10181e", "#1b2730", "#2b3a45", "#42535d", "#66777b", "#9aa69d"],
  lava: ["#3a1719", "#862a1d", "#cf4f20", "#f3852e", "#fcbe4b", "#fff0b0"],
  // the stream: deep teal in the channel, up to foam
  water: ["#0f2a35", "#14404b", "#1d5c66", "#33878b", "#78bdb7", "#dcf1e6"],
  // the fox's white: slate in its own shadow, up to white in the light
  fur: ["#2f3e4a", "#566d7a", "#8a9ea0", "#c3c7b8", "#ebe6d2", "#fdfaf0"],
  // the fox's coat. The fifth swatch is the model's own orange, so that is
  // what it is in the sun; below it the ramp cools towards plum like the
  // rest of the palette, and its two darkest serve as the brown of its socks
  fox: ["#2a1a26", "#56292a", "#8a4420", "#b9651f", "#d98529", "#f2b45a"],
  // what lava makes of it
  steam: ["#34444e", "#55676f", "#7d9095", "#a8b7b6", "#d2dbd4", "#f5f2e6"],
} as const;

export type RampName = keyof typeof RAMPS;
const NAMES = Object.keys(RAMPS) as RampName[];

/** Row of each ramp in the ramp texture; this is the id materials write. */
export const RAMP = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<
  RampName,
  number
>;
export const RAMP_COUNT = NAMES.length;

/** STEPS x RAMP_COUNT texture: x picks the swatch, y picks the ramp. */
export function createRampTexture() {
  const data = new Uint8Array(STEPS * RAMP_COUNT * 4);
  NAMES.forEach((name, row) => {
    RAMPS[name].forEach((hex, i) => {
      const v = parseInt(hex.slice(1), 16);
      data.set(
        [(v >> 16) & 255, (v >> 8) & 255, v & 255, 255],
        (row * STEPS + i) * 4,
      );
    });
  });
  const tex = new DataTexture(
    data,
    STEPS,
    RAMP_COUNT,
    RGBAFormat,
    UnsignedByteType,
  );
  tex.minFilter = tex.magFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
