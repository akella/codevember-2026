// print: after Hokusai. A burrower under the raked sand of a garden raises a great wave of it, which curls over and
// breaks into claws and drops of foam; at the break it comes out through the crest and leaps back to where the next
// wave starts, so the film goes round for ever. The cone of sand far off stands where Fuji would; the rows of little
// heads ducking in the troughs are the boats.
//
// It is printed, not filtered: every frame each colour is cut as a block of its own (the shapes, back to front, each
// one inking its colour or clearing what is behind it), inked with a mottled grain that stays put on the paper, and
// pressed onto the paper a little out of register, multiplied over what is there, the key block last.
export {};
const QUERY = new URLSearchParams(location.search);
const num = (k: string, d: number) => (QUERY.has(k) && QUERY.get(k) !== "" ? Number(QUERY.get(k)) : d);
const TAU = Math.PI * 2;

const T = num("lap", 14); // one wave
const FPS = num("fps", 24); // printed on ones at this rate
const DW = 1600;
const DH = 1000;
const YH = 585; // the far edge of the garden
const YG = 640; // the sand where the wave stands

const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const hash = (a: number, b = 0) => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ---- the blocks: their inks, and how far each is pressed off true (screen px at 1x)
const PAPER = "#f2e8d0";
const LAYERS = ["sky", "pale", "blue", "pink", "red", "key"] as const;
type Layer = (typeof LAYERS)[number];
const INK: Record<Layer, string> = { sky: "#d8c49c", pale: "#a9bfcf", blue: "#2a4e7d", pink: "#e8a59e", red: "#c4432b", key: "#1c2236" };
const OFF: Record<Layer, [number, number]> = { sky: [1.5, 0.5], pale: [1.2, -1], blue: [-1, 1.2], pink: [2, 0.5], red: [-1.5, -0.5], key: [0, 0] };

type Ink = string | CanvasGradient | "erase";
type Draw = (c: CanvasRenderingContext2D, l: Layer) => void;
// a shape: in each block it is either inked (one colour or a fading gradient) or cut away, so it hides what is behind
const shape = (p: Path2D, inks: Partial<Record<Layer, Ink>>, opaque = true): Draw => (c, l) => {
  const ink = inks[l];
  if (ink === undefined) {
    if (!opaque) return;
    c.globalCompositeOperation = "destination-out";
    c.fill(p);
    c.globalCompositeOperation = "source-over";
    return;
  }
  if (ink === "erase") {
    c.globalCompositeOperation = "destination-out";
    c.fill(p);
    c.globalCompositeOperation = "source-over";
    return;
  }
  if (opaque) {
    c.globalCompositeOperation = "destination-out";
    c.fill(p);
    c.globalCompositeOperation = "source-over";
  }
  c.fillStyle = ink;
  c.fill(p);
};
const line = (p: Path2D, l0: Layer, width: number, clip?: Path2D, erase = false): Draw => (c, l) => {
  if (l !== l0) return;
  c.save();
  if (clip) c.clip(clip);
  c.lineWidth = width;
  c.lineCap = "round";
  c.lineJoin = "round";
  if (erase) c.globalCompositeOperation = "destination-out";
  c.strokeStyle = INK[l];
  c.stroke(p);
  c.restore();
};

// the outline of a union of shapes: stroke them all twice as wide, then cut their fill back out of the stroke
const outline = (p: Path2D, width: number): Draw => (c, l) => {
  if (l !== "key") return;
  c.lineWidth = width * 2;
  c.lineJoin = "round";
  c.strokeStyle = INK.key;
  c.stroke(p);
  c.globalCompositeOperation = "destination-out";
  c.fill(p);
  c.globalCompositeOperation = "source-over";
};

// ---- the wave, as it is at age a (0..1 of its life)
type Pt = { x: number; y: number; t: number; w: number };
const geom = (a: number) => {
  const fall = smooth(0.68, 0.96, a);
  const X = 430 + 360 * a;
  const A = 420 * smooth(0.01, 0.56, a) * (1 - fall);
  const Wb = 40 + A * 1.1 + 150 * Math.min(1, A / 40);
  const Wf = 10 + A * 0.28 + 30 * Math.min(1, A / 40);
  const Ls = 360 * smooth(0.26, 0.62, a) * (1 - fall);
  const k0 = 0.0015 + 0.0042 * smooth(0.3, 0.62, a) + 0.004 * fall;
  let th = -0.6 + 0.2 * smooth(0.3, 0.6, a) + 1.0 * fall;
  const C = { x: X, y: YG - A };
  const pts: Pt[] = [];
  const N = 48;
  let x = C.x;
  let y = C.y;
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * Ls;
    const w = (44 + 0.17 * A) * Math.pow(Math.max(0, 1 - s / Math.max(Ls, 1)), 0.5) + 4;
    pts.push({ x, y, t: th, w });
    const ds = Ls / N;
    th += k0 * (1 + 1.8 * Math.pow(s / Math.max(Ls, 1), 1.5)) * ds;
    x += Math.cos(th) * ds;
    y += Math.sin(th) * ds;
  }
  return { X, A, Wb, Wf, Ls, C, pts, fall };
};
type Geom = ReturnType<typeof geom>;
// the lip's two edges: out (away from the curl) and in
const outer = (p: Pt, f = 0.5) => ({ x: p.x + Math.sin(p.t) * p.w * f, y: p.y - Math.cos(p.t) * p.w * f });
const inner = (p: Pt, f = 0.5) => ({ x: p.x - Math.sin(p.t) * p.w * f, y: p.y + Math.cos(p.t) * p.w * f });

const bodyPath = (g: Geom) => {
  const { X, A, Wb, Wf, C, pts } = g;
  const p = new Path2D();
  p.moveTo(X - Wb - 60, YG + 40);
  p.lineTo(X - Wb, YG);
  p.bezierCurveTo(X - Wb * 0.45, YG, X - Wb * 0.2, YG - A * 0.94, C.x, C.y);
  for (const q of pts) {
    const o = outer(q);
    p.lineTo(o.x, o.y);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const o = inner(pts[i]);
    p.lineTo(o.x, o.y);
  }
  const i0 = inner(pts[0]);
  const F = { x: X + Wf, y: YG };
  p.bezierCurveTo(i0.x + A * 0.16, i0.y + A * 0.42, F.x - A * 0.1, F.y - A * 0.14, F.x, F.y);
  p.lineTo(F.x + 60, YG + 40);
  p.closePath();
  return p;
};
// the foam along the lip's back, from a third of the way out
const foamPath = (g: Geom) => {
  const p = new Path2D();
  const i0 = Math.floor(g.pts.length * 0.12);
  const o0 = outer(g.pts[i0]);
  p.moveTo(o0.x, o0.y);
  for (let i = i0; i < g.pts.length; i++) {
    const o = outer(g.pts[i]);
    p.lineTo(o.x, o.y);
  }
  for (let i = g.pts.length - 1; i >= i0; i--) {
    const q = g.pts[i];
    const f = 0.5 - 0.75 * smooth(i0, g.pts.length * 0.8, i);
    const o = outer(q, Math.max(-0.5, f));
    p.lineTo(o.x, o.y);
  }
  p.closePath();
  return p;
};
// a claw of foam: a tapered finger curling the way the lip curls, splitting into three at its end
const claw = (p: Path2D, x: number, y: number, h: number, len: number, w: number, depth: number) => {
  const N = 7;
  const L: { x: number; y: number }[] = [];
  const R: { x: number; y: number }[] = [];
  let cx = x;
  let cy = y;
  let th = h;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const ww = w * (1 - u * (depth ? 0.45 : 0.92));
    L.push({ x: cx + Math.sin(th) * ww * 0.5, y: cy - Math.cos(th) * ww * 0.5 });
    R.push({ x: cx - Math.sin(th) * ww * 0.5, y: cy + Math.cos(th) * ww * 0.5 });
    th += (depth ? 0.7 : 2.2) / N;
    cx += (Math.cos(th) * len) / N;
    cy += (Math.sin(th) * len) / N;
  }
  p.moveTo(L[0].x, L[0].y);
  for (const q of L) p.lineTo(q.x, q.y);
  p.lineTo(cx, cy);
  for (let i = R.length - 1; i >= 0; i--) p.lineTo(R[i].x, R[i].y);
  p.closePath();
  // (talons at its end, all hooking the same way, like the fingers of a hand)
  if (depth > 0) {
    const n = depth > 1 ? 4 : 3;
    for (let k = 0; k < n; k++) {
      const f = k / (n - 1) - 0.5;
      const bx = cx + Math.sin(th) * w * 0.55 * f * 1.2;
      const by = cy - Math.cos(th) * w * 0.55 * f * 1.2;
      claw(p, bx, by, th - 0.25 + f * 0.7, len * (0.42 - Math.abs(f) * 0.18), w * 0.34, 0);
    }
  }
};
const clawsPath = (g: Geom, a: number) => {
  const all: Path2D[] = [];
  const grow = smooth(0.36, 0.6, a) * (1 - smooth(0.7, 0.86, a));
  if (grow <= 0.01) return all;
  const NC = 17;
  for (let j = 0; j < NC; j++) {
    const u = 0.16 + 0.84 * (j / (NC - 1));
    const q = g.pts[Math.min(g.pts.length - 1, Math.round(u * (g.pts.length - 1)))];
    const o = outer(q, 0.45);
    const big = hash(j, 9) > 0.55;
    const len = (60 + 80 * hash(j, 3)) * grow * (0.5 + 0.7 * u) * (big ? 1.2 : 0.8);
    const p = new Path2D();
    claw(p, o.x, o.y, q.t - Math.PI / 2 + 0.95 + 0.3 * u, len * 0.8, (big ? 34 : 24) * grow + 3, big ? 2 : 1);
    all.push(p);
  }
  return all;
};

// ---- the burrower that makes it
const R0 = 62;
const heroAt = (a: number) => {
  // under the sand until the crest is high; out through it at the break; back over the wave to dive where the next
  // one starts
  const g = geom(Math.min(a, 0.66));
  const start = { x: geom(0).X, y: YG + R0 * 2.3 };
  if (a < 0.6) return { x: g.C.x, y: g.C.y + R0 * 1.6, rot: 0, seen: 0, stretch: 1 };
  if (a < 0.68) {
    const u = smooth(0.6, 0.68, a);
    return { x: g.C.x + 20 * u, y: g.C.y + R0 * (1.6 - 2.4 * u), rot: -0.3 * u, seen: 1, stretch: 1 + 0.25 * u };
  }
  const u = (a - 0.68) / 0.32;
  const p0 = { x: g.C.x + 20, y: g.C.y - R0 * 0.8 };
  const x = p0.x + (start.x - p0.x) * u;
  const y = p0.y + (start.y - p0.y) * u - 330 * 4 * u * (1 - u) * (1 - u * 0.4);
  return { x, y, rot: -0.3 - u * 4.2, seen: 1, stretch: 1 + 0.18 * Math.sin(u * Math.PI) };
};
const fluff = (cx: number, cy: number, r: number, rot: number, sx = 1, sy = 1, n = 13, seed = 0) => {
  // a body like a cloud in a print: round, edged with scallops
  const p = new Path2D();
  const at = (k: number, f = 1) => {
    const a = rot + (k / n) * TAU;
    const rr = r * f * (1 + 0.04 * Math.sin(k * 2.3 + seed));
    return { x: cx + Math.cos(a) * rr * sx, y: cy + Math.sin(a) * rr * sy };
  };
  const s0 = at(0);
  p.moveTo(s0.x, s0.y);
  for (let k = 0; k < n; k++) {
    const c = at(k + 0.5, 1.18);
    const e = at(k + 1);
    p.quadraticCurveTo(c.x, c.y, e.x, e.y);
  }
  p.closePath();
  return p;
};
const creature = (out: Draw[], cx: number, cy: number, r: number, rot: number, stretch: number, face: number, seed: number) => {
  const sx = 1 / Math.sqrt(stretch);
  const sy = stretch;
  const body = fluff(cx, cy, r, rot, sx, sy, 13, seed);
  const shadeG = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(cx, cy - r * 0.2, cx, cy + r * 1.1);
    g.addColorStop(0, "rgba(169,191,207,0)");
    g.addColorStop(1, INK.pale);
    return g;
  };
  out.push((c, l) => shape(body, { pale: shadeG(c) })(c, l));
  out.push(line(body, "key", r > 30 ? 2.6 : 1.8));
  // the face: two dots, cheeks, a small smile
  const fx = cx + Math.cos(rot) * r * 0.12 * face;
  const fy = cy + Math.sin(rot) * r * 0.12 * face;
  const rx = (x: number, y: number) => ({ x: fx + (x * Math.cos(rot) - y * Math.sin(rot)) * r, y: fy + (x * Math.sin(rot) + y * Math.cos(rot)) * r });
  const eyes = new Path2D();
  const cheeks = new Path2D();
  for (const s of [-1, 1]) {
    const e = rx(s * 0.3, -0.08);
    eyes.moveTo(e.x + r * 0.085, e.y);
    eyes.arc(e.x, e.y, r * 0.085, 0, TAU);
    const k = rx(s * 0.52, 0.16);
    cheeks.ellipse(k.x, k.y, r * 0.15, r * 0.09, rot, 0, TAU);
  }
  out.push(shape(cheeks, { pink: INK.pink }, false));
  out.push(shape(eyes, { key: INK.key }, false));
  const m = new Path2D();
  const m0 = rx(-0.1, 0.12);
  const m1 = rx(0, 0.2);
  const m2 = rx(0.1, 0.12);
  m.moveTo(m0.x, m0.y);
  m.quadraticCurveTo(m1.x, m1.y, m2.x, m2.y);
  out.push(line(m, "key", r * 0.04 + 0.8));
  // the stalk and its bob
  const s0 = rx(-0.25, -0.95);
  const s1 = rx(-0.6, -1.5);
  const s2 = rx(-0.75, -1.85);
  const st = new Path2D();
  st.moveTo(s0.x, s0.y);
  st.quadraticCurveTo(s1.x, s1.y, s2.x, s2.y);
  out.push(line(st, "key", r * 0.035 + 0.8));
  const bob = new Path2D();
  bob.arc(s2.x, s2.y, r * 0.13 + 1.5, 0, TAU);
  out.push(shape(bob, { red: INK.red }));
  out.push(line(bob, "key", 1.4));
};

// ---- the rest of the garden
const ROWS = 9;
const rowY = (j: number) => YG + 10 + (DH + 30 - YG) * Math.pow((j + 1) / ROWS, 1.45);
const rowAt = (j: number, x: number, a: number) => {
  let y = rowY(j) + 2.2 * Math.sin(x * 0.045 + j * 1.7);
  const amp = 5 + 2.4 * j;
  for (let k = 0; k < 2; k++) {
    const span = DW + 600;
    const c = (((hash(j, k + 5) * span + span * (a + k * 0.5)) % span) + span) % span - 300;
    const u = (x - c) / (70 + 9 * j);
    y -= amp * Math.exp(-u * u) * (u > 0 ? 1.4 : 1);
  }
  return y;
};
const BOATS = [
  { x: 1010, row: 0, n: 4, r: 15 },
  { x: 1240, row: 3, n: 5, r: 21 },
];

const scene = (a: number): Draw[] => {
  const out: Draw[] = [];
  const all = new Path2D();
  all.rect(-400, -100, DW + 800, DH + 200);
  // the sky: paper, darkened at the top as the printer wipes the block (bokashi), and a band of cloud
  out.push((c, l) => {
    if (l !== "sky") return;
    const g = c.createLinearGradient(0, 0, 0, 330);
    g.addColorStop(0, INK.sky);
    g.addColorStop(1, "rgba(216,196,156,0)");
    c.fillStyle = g;
    c.fill(all);
  });
  {
    const cl = new Path2D();
    cl.moveTo(-200, 560);
    for (let k = 0; k <= 26; k++) {
      const x = -200 + k * 80;
      cl.quadraticCurveTo(x + 40, 520 - 22 * hash(k, 1) - 12 * Math.sin(k), x + 80, 545 - 10 * hash(k, 2));
    }
    cl.lineTo(DW + 200, 600);
    cl.lineTo(-200, 600);
    cl.closePath();
    out.push(shape(cl, { sky: "rgba(216,196,156,0.55)", pink: "rgba(232,165,158,0.25)" }));
  }
  // the cone of sand where Fuji would be: white above, blue fading up from its foot, raked in rings
  {
    const cx = 1085;
    const cone = new Path2D();
    cone.moveTo(cx - 150, YH + 4);
    cone.quadraticCurveTo(cx - 70, YH - 40, cx - 38, YH - 82);
    cone.lineTo(cx + 38, YH - 82);
    cone.quadraticCurveTo(cx + 70, YH - 40, cx + 150, YH + 4);
    cone.closePath();
    out.push((c, l) => {
      const g = c.createLinearGradient(0, YH, 0, YH - 60);
      g.addColorStop(0, INK.blue);
      g.addColorStop(1, "rgba(42,78,125,0)");
      const pg = c.createLinearGradient(0, YH - 40, 0, YH - 56);
      pg.addColorStop(0, INK.pale);
      pg.addColorStop(1, "rgba(169,191,207,0)");
      shape(cone, { blue: g, pale: pg })(c, l);
    });
    const rings = new Path2D();
    for (let k = 1; k < 7; k++) {
      const y = YH - 82 + k * 12;
      const hw = 38 + (k / 7) * 105;
      rings.moveTo(cx - hw, y);
      rings.quadraticCurveTo(cx, y + 5, cx + hw, y);
    }
    out.push(line(rings, "pale", 2, cone, true));
    out.push(line(cone, "key", 2));
  }
  // the far garden, flat to the wall of sky, raked
  {
    const far = new Path2D();
    far.rect(-400, YH, DW + 800, YG - YH + 60);
    out.push(shape(far, { pale: INK.pale }));
    const rk = new Path2D();
    for (const [k, y] of [YH + 9, YH + 20, YH + 33, YH + 48].entries()) {
      rk.moveTo(-400, y);
      for (let x = -400; x <= DW + 400; x += 40) rk.lineTo(x, y + 1.5 * Math.sin(x * 0.02 + k));
    }
    out.push(line(rk, "key", 1.2));
  }
  // the little ones under the wave, ducking as it comes down
  const duck = smooth(0.66, 0.74, a) * (1 - smooth(0.84, 0.96, a));
  const boat = (b: (typeof BOATS)[number]) => {
    const yl = rowAt(b.row, b.x, a) - 2;
    const hull = new Path2D();
    hull.moveTo(b.x - b.r * 1.5, yl);
    hull.quadraticCurveTo(b.x + b.n * b.r, yl - b.r * 1.3, b.x + (b.n * 2.5 + 0.5) * b.r, yl - b.r * 0.2);
    hull.lineTo(b.x + (b.n * 2.5 + 0.5) * b.r, yl + 4);
    hull.lineTo(b.x - b.r * 1.5, yl + 4);
    hull.closePath();
    for (let k = 0; k < b.n; k++) {
      const x = b.x + k * b.r * 2.5;
      const bobY = 3 * Math.sin(TAU * (2 * a + k * 0.17 + b.row * 0.3));
      const y = yl - b.r * (0.35 + 0.35 * (1 - duck)) + bobY + duck * b.r * 0.9;
      creature(out, x, y, b.r, -0.15, 1, 1, k + b.row * 7);
    }
    out.push(shape(hull, { pale: INK.pale }));
    out.push(line(hull, "key", 1.6));
  };
  // rows of the near garden, each a raked swell, back to front
  const rowShape = (j: number) => {
    const p = new Path2D();
    const top = new Path2D();
    p.moveTo(-400, DH + 200);
    for (let x = -400; x <= DW + 400; x += 12) {
      const y = rowAt(j, x, a);
      p.lineTo(x, y);
      if (x === -400) top.moveTo(x, y);
      else top.lineTo(x, y);
    }
    p.lineTo(DW + 400, DH + 200);
    p.closePath();
    out.push((c, l) => {
      const y0 = rowY(j);
      const g = c.createLinearGradient(0, y0 - 16, 0, y0 + 10 + j * 2);
      g.addColorStop(0, "rgba(42,78,125,0.85)");
      g.addColorStop(1, "rgba(42,78,125,0)");
      shape(p, { pale: INK.pale, blue: g })(c, l);
    });
    // (the rake's tines: grooves along each swell, cut out so the paper shows)
    const tines = new Path2D();
    const gap = 5 + j * 1.6;
    for (let k = 1; k <= 4; k++) tines.addPath(top, new DOMMatrix().translate(0, gap * k + 2));
    out.push(line(tines, "pale", 1.2 + j * 0.22, p, true));
    out.push(line(top, "key", 1.6 + j * 0.12));
  };
  for (const b of BOATS) if (b.row === 0) boat(b);
  // the wave (the burrower comes up through its crest from behind it)
  const g = geom(a);
  const hero = heroAt(a);
  if (hero.seen && a < 0.68) creature(out, hero.x, hero.y, R0, hero.rot, hero.stretch, 1, 3);
  const body = bodyPath(g);
  const up = g.A > 1.5;
  if (up) out.push((c, l) => {
    const gr = c.createLinearGradient(0, YG, 0, g.C.y);
    gr.addColorStop(0, INK.blue);
    gr.addColorStop(1, "rgba(42,78,125,0.85)");
    shape(body, { pale: INK.pale, blue: gr })(c, l);
  });
  // its lines, nested like the lines of Hokusai's water, cut out of the blue so the pale shows
  if (up) {
    // (the top outline: up the back, over the crest and out along the lip; then copies of it set in along its normal)
    const top: { x: number; y: number }[] = [];
    const { X, A, Wb, C } = g;
    for (let i = 0; i <= 30; i++) {
      const u = i / 30;
      const b = (p0: number, p1: number, p2: number, p3: number) => (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * p1 + 3 * (1 - u) * u * u * p2 + u ** 3 * p3;
      top.push({ x: b(X - Wb, X - Wb * 0.45, X - Wb * 0.2, C.x), y: b(YG, YG, YG - A * 0.94, C.y) });
    }
    const lines = new Path2D();
    for (let k = 1; k <= 14; k++) {
      const d = k * (10 + A * 0.03);
      let started = false;
      // (each stops short of the crest by its own depth, so they never cross there)
      const stop = top.length - 1 - Math.ceil((d / Math.max(A, 1)) * 30 * 0.9);
      for (let i = 1; i < stop; i++) {
        const dx = top[i + 1].x - top[i - 1].x;
        const dy = top[i + 1].y - top[i - 1].y;
        const n = Math.hypot(dx, dy) || 1;
        // (inward is to the right of the way the outline goes)
        const x = top[i].x - (dy / n) * d;
        const y = top[i].y + (dx / n) * d;
        if (!started) lines.moveTo(x, y);
        else lines.lineTo(x, y);
        started = true;
      }
    }
    // and along the lip, on its inner side
    for (const f of [0.0, 0.2, 0.38]) {
      g.pts.forEach((q, i) => {
        const o = inner(q, f);
        if (i === 0) lines.moveTo(o.x, o.y);
        else lines.lineTo(o.x, o.y);
      });
    }
    out.push(line(lines, "blue", 3, body, true));
  }
  // the antenna's bob riding the crest, before the reveal
  if (!hero.seen && g.A > 40) {
    const st = new Path2D();
    st.moveTo(g.C.x - 4, g.C.y + 6);
    st.quadraticCurveTo(g.C.x - 18, g.C.y - 20, g.C.x - 30, g.C.y - 34);
    out.push(line(st, "key", 2.4));
    const bob = new Path2D();
    bob.arc(g.C.x - 30, g.C.y - 34, 9.5, 0, TAU);
    out.push(shape(bob, { red: INK.red }));
    out.push(line(bob, "key", 1.6));
  }
  if (g.Ls > 4) {
    const foam = foamPath(g);
    out.push(shape(foam, {}));
    out.push(outline(foam, 1.8));
    // each finger of foam its own, laid over the ones before it, a little blue in its root
    for (const cl of clawsPath(g, a)) {
      out.push((c, l) => {
        if (l !== "pale") return shape(cl, {})(c, l);
        shape(cl, { pale: "rgba(169,191,207,0.45)" })(c, l);
      });
      out.push(outline(cl, 1.5));
    }
  }
  if (up) out.push(line(body, "key", 2.8));
  // the burrower, out through the crest
  if (hero.seen && a >= 0.68) creature(out, hero.x, hero.y, R0, hero.rot, hero.stretch, 1, 3);
  // drops of foam: thrown from the lip as it breaks, and from the crest as it comes out; round, outlined
  {
    const drops = new Path2D();
    for (let i = 0; i < 150; i++) {
      const te = 0.56 + 0.3 * hash(i, 1);
      if (a < te) continue;
      const tau = (a - te) * T;
      const ge = geom(te);
      const q = ge.pts[Math.min(ge.pts.length - 1, Math.floor((0.4 + 0.6 * hash(i, 2)) * ge.pts.length))];
      const o = outer(q, 0.6);
      const dir = q.t - Math.PI / 2 + 0.3 + (hash(i, 3) - 0.5) * 1.6;
      const sp = 160 + 360 * hash(i, 4);
      const x = o.x + Math.cos(dir) * sp * tau + 26 * tau;
      const y = o.y + Math.sin(dir) * sp * tau + 0.5 * 700 * tau * tau;
      if (y > YG + 30) continue;
      const r = 2.5 + 7 * hash(i, 5) ** 2;
      drops.moveTo(x + r, y);
      drops.arc(x, y, r, 0, TAU);
    }
    out.push(shape(drops, {}));
    out.push(outline(drops, 1.5));
  }
  for (let j = 0; j < ROWS; j++) {
    rowShape(j);
    for (const b of BOATS) if (b.row === j + 1) boat(b);
  }
  // the title in its cartouche, and the seal
  out.push((c, l) => {
    const p = new Path2D();
    p.rect(70, 52, 74, 292);
    shape(p, { pale: "rgba(169,191,207,0.55)", sky: INK.sky })(c, l);
    if (l === "key") {
      c.lineWidth = 2;
      c.strokeStyle = INK.key;
      c.stroke(p);
      c.strokeRect(76, 58, 62, 280);
      c.fillStyle = INK.key;
      c.font = '44px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif';
      c.textAlign = "center";
      c.textBaseline = "middle";
      [..."砂の大浪"].forEach((ch, k) => c.fillText(ch, 107, 95 + k * 66));
    }
  });
  out.push((c, l) => {
    if (l !== "red") return;
    c.fillStyle = INK.red;
    c.fillRect(162, 62, 40, 40);
    c.globalCompositeOperation = "destination-out";
    c.font = '30px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif';
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("砂", 182, 83);
    c.globalCompositeOperation = "source-over";
  });
  return out;
};

// ---- the press
const canvas = document.createElement("canvas");
canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;display:block;background:" + PAPER;
document.body.appendChild(canvas);
const main = canvas.getContext("2d")!;
const DPR = Math.min(num("dpr", devicePixelRatio || 1), 2);
let W = 0;
let H = 0;
let S = 1;
let OX = 0;
const blocks = LAYERS.map(() => document.createElement("canvas"));
const bctx = blocks.map((b) => b.getContext("2d")!);
let paper: HTMLCanvasElement;
const grain: HTMLCanvasElement[] = [];
const mottle = (seed: number) => {
  // how the ink took on the block: blotches at two sizes and the grain of the wood, as coverage
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  for (const [n, a] of [
    [24, 0.22],
    [90, 0.16],
  ] as [number, number][]) {
    const s = document.createElement("canvas");
    s.width = n;
    s.height = Math.ceil((n * H) / W);
    const sg = s.getContext("2d")!;
    const im = sg.createImageData(s.width, s.height);
    for (let i = 0; i < s.width * s.height; i++) {
      const v = hash(i + seed * 7919, n) < 0.5 ? 0 : 255;
      im.data.set([v, v, v, 255], i * 4);
    }
    sg.putImageData(im, 0, 0);
    g.globalAlpha = a;
    g.imageSmoothingEnabled = true;
    g.drawImage(s, 0, 0, W, H);
  }
  g.globalAlpha = 0.07;
  g.strokeStyle = "#fff";
  for (let k = 0; k < H / (2.5 * DPR); k++) {
    const y = k * 2.5 * DPR + hash(k, seed) * 2;
    g.lineWidth = (0.6 + hash(k, seed + 1) * 1.6) * DPR;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= W; x += 60 * DPR) g.lineTo(x, y + 4 * DPR * Math.sin(x * 0.003 / DPR + k * 0.37 + seed));
    g.stroke();
  }
  // as alpha: mostly full, thinner where the blotches are light
  const im = g.getImageData(0, 0, W, H);
  for (let i = 0; i < W * H; i++) {
    const v = im.data[i * 4] / 255;
    im.data[i * 4 + 3] = Math.round(255 * (0.97 - v * 0.55));
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 0;
  }
  g.putImageData(im, 0, 0);
  return c;
};
const makePaper = () => {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);
  // fibres
  for (let k = 0; k < (W * H) / 900; k++) {
    const x = hash(k, 1) * W;
    const y = hash(k, 2) * H;
    const a = hash(k, 3) * TAU;
    const l = (3 + hash(k, 4) * 10) * DPR;
    g.strokeStyle = hash(k, 5) < 0.5 ? "rgba(120,100,70,0.06)" : "rgba(255,255,245,0.25)";
    g.lineWidth = 0.7 * DPR;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a + 0.5) * l * 0.5, y + Math.sin(a + 0.5) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // a little foxing and the soft dark of an old sheet at its edges
  const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.4, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, "rgba(140,110,60,0)");
  v.addColorStop(1, "rgba(140,110,60,0.16)");
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
  return c;
};
const resize = () => {
  W = Math.round(innerWidth * DPR);
  H = Math.round(innerHeight * DPR);
  canvas.width = W;
  canvas.height = H;
  for (const b of blocks) {
    b.width = W;
    b.height = H;
  }
  // the sheet holds the picture's height; wider windows see more of the garden to either side
  S = H / DH;
  OX = (W - DW * S) / 2;
  paper = makePaper();
  grain.length = 0;
  for (let k = 0; k < LAYERS.length; k++) grain.push(mottle(k + 1));
};
const print = (t: number) => {
  const a = (((t % T) + T) % T) / T;
  const draws = scene(a);
  main.globalCompositeOperation = "source-over";
  main.drawImage(paper, 0, 0);
  LAYERS.forEach((l, k) => {
    const c = bctx[k];
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "source-over";
    c.clearRect(0, 0, W, H);
    c.setTransform(S, 0, 0, S, OX, 0);
    for (const d of draws) d(c, l);
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!QUERY.has("clean")) {
      c.globalCompositeOperation = "destination-in";
      c.drawImage(grain[k], 0, 0);
      c.globalCompositeOperation = "source-over";
    }
    main.globalCompositeOperation = "multiply";
    const [ox, oy] = OFF[l];
    main.drawImage(blocks[k], ox * DPR * num("register", 1), oy * DPR * num("register", 1));
  });
  main.globalCompositeOperation = "source-over";
};

resize();
addEventListener("resize", () => {
  resize();
  print(clock);
});
let clock = num("t", 0);
const held = (t: number) => Math.floor(t * FPS + 1e-6) / FPS;
let shown = -1;
const frame = () => {
  const h = held(clock);
  if (h !== shown) {
    print(h);
    shown = h;
  }
};
frame();
(window as any).race = {
  film: {
    step: () => {
      clock += 1 / 60;
      frame();
    },
  },
  lap: T,
};
if (!QUERY.has("film")) {
  let last = performance.now();
  const loop = (now: number) => {
    clock += Math.min(0.1, (now - last) / 1000);
    last = now;
    frame();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
