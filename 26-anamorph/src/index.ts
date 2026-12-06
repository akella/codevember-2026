// The city between perspectives: a ray-traced block city seen through a camera whose position changes across the picture.
import { lab } from "./lab";
import wgsl from "./city.wgsl";

const deg = Math.PI / 180;
const look = {
  mode: 0, // 0 pinhole, 1 turning wave, 2 carrying wave, 3 over-the-top wave, 4 bending rays
  amount: 1,
  width: 0.45,
  bend: -0.35,
  lift: 0.25,
  waves: 1,
  axis: 0,
  tx: 0.5,
  ty: 0.35,
  tz: 0.5,
  dist: 6,
  azimuth: 35,
  elevation: 26,
  fov: 50,
  sunAz: 115,
  sunEl: 14,
  sun: 4,
  sky: 0.75,
  lights: 0.25,
  fog: 0.012,
  reflect: 1,
  res: 1,
  // the city as a picture projected onto boxes
  boxes: 1,
  rows: 9, // boxes up the picture
  ortho: 1, // 1 orthographic views and projectors (exact), 0 perspective
  quarters: 4, // quarter turns per loop
  hold: 0.35, // share of each quarter held still where the picture lines up
  rise: 18, // degrees the view rises mid-turn, to show the tops
  shade: 0.6, // how much faces turned away darken
  edges: 1, // dark box edges between the quarter views
  boxAz: 0,
  boxEl: 0,
  boxFov: 30,
};

// Drag to turn the view (the boxes when they are on, else the city camera); alt-drag with boxes on turns the city camera,
// which changes the picture. Wheel: closer / further. Right- or shift-drag: slide the city camera over the ground.
function controls({ canvas, look, refresh }: { canvas: HTMLCanvasElement; look: Record<string, number | string>; refresh: () => void }) {
  const n = look as Record<string, number>;
  let last: PointerEvent | null = null;
  let how = "";
  canvas.style.touchAction = "none";
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    last = e;
    how = e.button === 2 || e.shiftKey ? "pan" : n.boxes && !e.altKey ? "box" : "city";
  });
  canvas.addEventListener("pointerup", () => (last = null));
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    const dx = e.clientX - last.clientX;
    const dy = e.clientY - last.clientY;
    last = e;
    const k = 180 / canvas.clientHeight; // a screen height turns half way round
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
    if (how === "box") {
      n.boxAz = wrap(n.boxAz - dx * k);
      n.boxEl = clamp(n.boxEl + dy * k, -89, 89);
    } else if (how === "city") {
      n.azimuth = wrap(n.azimuth - dx * k);
      n.elevation = clamp(n.elevation + dy * k, -10, 90);
    } else {
      const a = n.azimuth * deg;
      const s = (n.dist * 2 * Math.tan((n.fov * deg) / 2)) / canvas.clientHeight;
      n.tx += (-dx * Math.cos(a) - dy * Math.sin(a)) * s;
      n.tz += (dx * Math.sin(a) - dy * Math.cos(a)) * s;
    }
    refresh();
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const f = Math.exp(e.deltaY * 0.001);
      if (n.boxes && !e.altKey) n.boxFov = Math.min(90, Math.max(5, n.boxFov * f));
      else n.dist = Math.min(30, Math.max(0.3, n.dist * f));
      refresh();
    },
    { passive: false },
  );
}

lab({
  title: "anamorph",
  look,
  ranges: {
    mode: [0, 4, 1],
    amount: [0, 2, 0.01],
    width: [0.05, 2, 0.01],
    bend: [-0.6, 0.6, 0.001],
    lift: [-1, 1.4, 0.01],
    waves: [1, 4, 1],
    axis: [0, 1, 1],
    tx: [-5, 5, 0.01],
    ty: [0, 4, 0.01],
    tz: [-5, 5, 0.01],
    dist: [0.5, 30, 0.01],
    azimuth: [-180, 180, 0.1],
    elevation: [-10, 90, 0.1],
    fov: [10, 120, 0.1],
    sunAz: [0, 360, 0.1],
    sunEl: [0, 90, 0.1],
    sun: [0, 10, 0.01],
    sky: [0, 3, 0.01],
    lights: [0, 2, 0.01],
    fog: [0, 0.2, 0.001],
    reflect: [0, 1, 1],
    res: [0.25, 1, 0.05],
    boxes: [0, 1, 1],
    rows: [2, 40, 1],
    ortho: [0, 1, 0.01],
    quarters: [1, 8, 1],
    hold: [0, 0.9, 0.01],
    rise: [-30, 60, 0.1],
    shade: [0, 1, 0.01],
    edges: [0, 1, 0.01],
    boxAz: [-180, 180, 0.1],
    boxEl: [-89, 89, 0.1],
    boxFov: [5, 90, 0.1],
  },
  pack: (l) => {
    const n = l as Record<string, number>;
    return [
      ...[n.tx, n.ty, n.tz, n.dist],
      ...[n.azimuth * deg, n.elevation * deg, Math.tan((n.fov * deg) / 2), n.mode],
      ...[n.amount, n.width, n.bend, n.lift],
      ...[n.sunAz * deg, n.sunEl * deg, n.sun, n.sky],
      ...[n.lights, n.fog, n.reflect, n.waves],
      ...[n.axis, n.edges, n.boxEl * deg, Math.tan((n.boxFov * deg) / 2)],
      ...[n.boxes, n.rows, n.ortho, n.quarters],
      ...[n.rise * deg, n.hold, n.shade, n.boxAz * deg],
    ];
  },
  wgsl,
  setup: controls,
  duration: 24_000,
  exposure: 1,
});
