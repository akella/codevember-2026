// Print Gallery: isometric cubes on Escher's conformal map. Far from the centre the map is nearly straight, so the cubes
// are a plain grid; pulling back they curl into rings round a centre they never reach; the loop slides the pattern by
// one of its own steps, so it ends where it began, zoomed (the Droste effect), with the cubes tumbling as it goes.
import { lab, rgb } from "../lab";
import wgsl from "./gallery.wgsl";

const look = {
  n1: 24, // cubes once round the centre (lattice steps along the first axis)
  n2: 0, // ... and along the second: a twist (the rings become a spiral)
  m1: -2, // the step one loop's zoom takes, in the lattice
  m2: 4,
  rho0: 0.3, // view half-height over the distance to the centre, at the ends: small is a straight grid
  rhoMid: 3, // ... in the middle: the rings
  tumbles: 2, // 60 degree tumbles each cube makes per loop
  waves: 1, // tumble waves going round
  hold: 0.55, // share of each tumble held still
  gap: 0.035,
  twist: 0, // turn of the view
  start: 1.5708, // where round the centre the loop starts (radians)
  move: 0.8, // share of the loop moving along the path
  ss: 3, // supersamples per side
  top: "#f1e9d8",
  left: "#e2482f",
  right: "#1f3360",
  ground: "#141414",
  res: 1,
};

lab({
  title: "print gallery",
  look,
  ranges: {
    n1: [3, 30, 1],
    n2: [-6, 6, 1],
    m1: [-6, 6, 1],
    m2: [-6, 6, 1],
    rho0: [0.02, 1, 0.001],
    rhoMid: [0.1, 8, 0.01],
    tumbles: [0, 6, 1],
    waves: [-3, 3, 1],
    hold: [0, 0.95, 0.01],
    gap: [0, 0.2, 0.001],
    twist: [-3.2, 3.2, 0.01],
    start: [-3.2, 3.2, 0.01],
    move: [0.1, 1, 0.01],
    ss: [1, 4, 1],
    res: [0.25, 1, 0.05],
  },
  pack: (l) => {
    const n = l as Record<string, number>;
    return [
      ...[n.n1, n.n2, n.m1, n.m2],
      ...[n.rho0, n.rhoMid, n.tumbles, n.waves],
      ...rgb(l.top as string), n.hold,
      ...rgb(l.left as string), n.gap,
      ...rgb(l.right as string), n.twist,
      ...rgb(l.ground as string), n.ss,
      ...[n.start, n.move, 0, 0],
    ];
  },
  wgsl,
  duration: 16_000,
  flat: true,
});
