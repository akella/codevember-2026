// Solids: a lattice of shapes that are a circle from above, a square from the front and a triangle from the side, seen
// in orthographic projection down a lattice axis, so every column of them reads as one flat shape. They make quarter
// turns about x and y in turn, a wave of them, and squares become circles become triangles; once in the loop the view
// opens into perspective and shows how deep it was.
import { lab, rgb } from "../lab";
import wgsl from "./solids.wgsl";

const deg = Math.PI / 180;
const look = {
  cells: 5,
  spacing: 3.1,
  persp: 0.03, // 1 / distance at the reveal's height
  height: 8.6, // view half-height
  spread: 2.2, // how far the wave of turns runs behind (in steps, corner to corner)
  hold: 0.35, // share of each step held still
  shade: 0, // 0 flat colour, 1 lit
  faces: 0, // 0 one colour per solid, 1 by face (curved, square, triangle)
  azimuth: 0,
  elevation: 0,
  turn: 22, // degrees the view swings at the reveal
  reveal: 0.42, // share of the loop the reveal takes
  ss: 2,
  ground: "#efe9dc",
  curve: "#e2482f",
  square: "#1f3360",
  triangle: "#f2b72c",
  res: 1,
};

lab({
  title: "solids",
  look,
  ranges: {
    cells: [1, 9, 1],
    spacing: [2.9, 6, 0.01],
    persp: [0, 0.08, 0.001],
    height: [1, 30, 0.01],
    spread: [0, 6, 0.01],
    hold: [0, 0.9, 0.01],
    shade: [0, 1, 0.01],
    faces: [0, 1, 1],
    azimuth: [-180, 180, 0.1],
    elevation: [-89, 89, 0.1],
    turn: [-90, 90, 0.1],
    reveal: [0, 1, 0.01],
    ss: [1, 4, 1],
    res: [0.25, 1, 0.05],
  },
  pack: (l) => {
    const n = l as Record<string, number>;
    return [
      ...[n.cells, n.spacing, n.persp, n.height],
      ...rgb(l.ground as string), n.spread,
      ...rgb(l.curve as string), n.hold,
      ...rgb(l.square as string), n.shade,
      ...rgb(l.triangle as string), n.ss,
      ...[n.azimuth * deg, n.elevation * deg, n.turn * deg, n.reveal],
      ...[n.faces, 0, 0, 0],
    ];
  },
  wgsl,
  duration: 18_000,
  flat: true,
});
