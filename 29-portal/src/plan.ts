// The place, from a seed: doors all round the walk, some standing on the wet floor, the rest floating in the fog at
// every height, some open on lit rooms. Everything repeats every PERIOD metres along z, so the walk loops.
// Out of here come: the doors as triangles (in chunks along z, so the ones out of sight are not drawn), the
// rooms' quads (interior mapped: each a room only seen through its own doorway), the solid parts as a coarse
// grid for the light to be stopped by, and the lights (every lit doorway a rectangle, a few cold glows).

export const PERIOD = 48;
// the volumes: the light (half-metre cells) and the solid parts (quarter-metre), over the same box
export const GMIN = [-24, -2, 0] as const;
export const GSIZE = [48, 64, PERIOD] as const;
export const LCELL = 0.5;
export const LDIMS = GSIZE.map((s) => Math.round(s / LCELL)) as [number, number, number];
export const SCELL = 0.25;
export const SDIMS = GSIZE.map((s) => Math.round(s / SCELL)) as [number, number, number];
export const CHUNKS = 6; // the doors in slices along z, for culling
export const EYE_H = 1.7;
const CLEAR = 1.7; // how far from the eye's line the nearest door may come

const TAU = Math.PI * 2;
/** the middle of the walk at z */
export const pathX = (z: number) => 1.4 * Math.sin((TAU * z) / PERIOD) + 0.5 * Math.sin((2 * TAU * z) / PERIOD + 1.3);

export type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => mul(a, 1 / Math.hypot(...a));
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export type Door = {
  o: V3; // bottom middle of the opening, on the frame's middle plane
  X: V3;
  Y: V3;
  Z: V3; // out of its face
  w: number;
  h: number;
  window: boolean;
  lit: boolean;
  power: number;
  angle: number; // the leaf, open, radians
  hinge: number; // -1 left, 1 right
  leaf: boolean;
  fd: number; // the frame's depth
  paint: V3;
  trim: V3;
  room: [number, number, number, number]; // depth, width, height, floor (below the opening's foot)
  roomOff: number;
  kind: number; // the room: 0 a lamp, 1 a door at the back open on brighter light, 2 a long corridor
  warm: number; // 0 amber .. 1 pale
  seed: number;
};

export type Built = ReturnType<typeof build>;

/** the doors that swing in the walk, each lighting the fog only as far as it is open (their light is baked apart, in
 *  four slots: doors of one slot are far enough apart that no cell is lit by two of them) */
export type Swing = { id: number; slot: number; pivot: V3; axis: V3; sign: number; angle: number; centre: V3; normal: V3; open: number; shut: number; dur: number };
export const DYN = { max: 16, cell: 2, sep: 23, slots: 4 };
/** the shafts: every lit doorway also has a small lamp inside its room, and the light of it that gets out through the
 *  opening (and past the leaf) is a beam with edges; seven vec4 a beam, and for every two-metre cell (DDIMS) the K
 *  beams that can reach into it, strongest first (index + 1, 0 for none) */
export const BEAM = { max: 1024, k: 8, range: 20, vec4s: 7 };
export const DDIMS = GSIZE.map((s) => Math.round(s / DYN.cell)) as [number, number, number];

export function build(seed: number, opts: { doors: number; litShare: number; spread: number; high: number; glows: number; grounded: number; swings: number; shaftShare: number; hero: { z: number; open: number; shut: number } }) {
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
  const range = (a: number, b: number) => a + (b - a) * rnd();

  // ---- where they go
  const doors: Door[] = [];
  const near = (c: V3, r: number) =>
    doors.some((d) => {
      const m = add(d.o, mul(d.Y, d.h / 2));
      let dz = m[2] - c[2];
      dz -= PERIOD * Math.round(dz / PERIOD);
      return Math.hypot(m[0] - c[0], m[1] - c[1], dz) < r + 0.5 * Math.hypot(d.w, d.h) + 0.45;
    });
  const paints: V3[] = [
    [0.72, 0.64, 0.54],
    [0.66, 0.6, 0.52],
    [0.58, 0.55, 0.5],
    [0.78, 0.74, 0.66],
    [0.5, 0.52, 0.54],
    [0.42, 0.33, 0.25],
  ];
  // the walker's way: nothing within `clear` of the eye's line, from the ground to a little over his head
  // (the whole door, by its corners and middle; looked for along the stretch of path beside it)
  const inWay = (c: V3, w: number, h: number) => {
    const r = 0.5 * Math.hypot(w, h);
    if (c[1] - r > EYE_H + 2.8) return false;
    for (let dz = -r; dz <= r; dz += 0.25) {
      const z = c[2] + dz;
      const dx = Math.abs(c[0] - pathX(z)) - r;
      if (dx < CLEAR && Math.abs(dz) < r) return true;
    }
    return false;
  };
  const place = (centre: V3, n: V3, w: number, h: number, isWindow: boolean, roll: number, force: Partial<Door> = {}) => {
    const up0: V3 = [0, 1, 0];
    let X = unit(cross(up0, n));
    let Y = cross(n, X);
    const cr = Math.cos(roll),
      sr = Math.sin(roll);
    [X, Y] = [add(mul(X, cr), mul(Y, sr)), add(mul(X, -sr), mul(Y, cr))];
    const lit = rnd() < opts.litShare;
    const leaf = isWindow ? false : !lit || rnd() > 0.15;
    const paint = paints[Math.floor(rnd() * paints.length)];
    const trim = rnd() < 0.6 ? paint : paints[Math.floor(rnd() * paints.length)];
    const kind = isWindow ? (rnd() < 0.7 ? 0 : 1) : [0, 1, 1, 2][Math.floor(rnd() * 4)];
    const roomW = Math.max(2.4, w + range(1.2, 2.6));
    doors.push({
      o: sub(centre, mul(Y, h / 2)),
      X,
      Y,
      Z: n,
      w,
      h,
      window: isWindow,
      lit,
      power: lit ? range(0.55, 1.4) : 0,
      angle: lit ? range(0.45, 1.9) : rnd() < 0.2 ? range(0.05, 0.25) : 0,
      hinge: rnd() < 0.5 ? -1 : 1,
      leaf,
      fd: range(0.14, 0.2),
      paint,
      trim,
      room: [kind === 2 ? range(7, 11) : range(2.6, 4.5), kind === 2 ? Math.max(1.6, w + 0.5) : roomW, isWindow ? h + range(1.6, 2.2) : h + range(0.4, 1.0), isWindow ? range(0.7, 1.0) : 0],
      roomOff: kind === 2 ? 0 : range(-0.35, 0.35) * (roomW - w),
      kind,
      warm: rnd(),
      seed: rnd(),
    });
    Object.assign(doors[doors.length - 1], force);
  };

  // the door over the man where he stops: big, a few metres up, just ahead of him and turned down to him and to us
  {
    const z = opts.hero.z + 2.6;
    const c: V3 = [pathX(z) + 0.9, 5.4, z];
    const head: V3 = [pathX(opts.hero.z), 1.7, opts.hero.z - 3];
    const n = unit(sub(head, c));
    place(c, n, 1.25, 2.6, false, 0.05, { lit: true, leaf: true, power: 0.9, angle: 1.5, hinge: 1, kind: 1, warm: 0.6 });
  }

  // all round the walk: some standing on the wet floor, upright, the rest free in the fog, most low, a few high;
  // each turned toward where the walker comes from, more or less (the floating ones tipped a little toward his eye)
  for (let k = 0, t = 0; k < opts.doors && t < opts.doors * 40; t++) {
    const z = rnd() * PERIOD;
    const side = rnd() < 0.5 ? -1 : 1;
    const standing = rnd() < opts.grounded;
    const x = pathX(z) + side * (CLEAR + 0.4 + Math.pow(rnd(), standing ? 1.3 : 0.8) * opts.spread);
    const big = 0.85 + 0.55 * Math.pow(rnd(), 2.5);
    const w = range(0.82, 1.05) * big,
      h = range(2.0, 2.25) * big;
    // standing: the threshold's foot on the floor (it hangs 3 cm under the opening)
    // (floating: all the way up, as high as the fog lets one see, thinning a little with height)
    const y = standing ? 0.03 + h / 2 : 0.6 + h / 2 + Math.pow(rnd(), 1.25) * opts.high;
    const c: V3 = [x, y, z];
    if (inWay(c, w, h) || near(c, 0.5 * Math.hypot(w, h))) continue;
    const back = z - range(6, 16);
    const to: V3 = [pathX(back) + range(-3, 3), EYE_H + range(-1, 2), back];
    const n0 = unit(sub(to, c));
    const yaw = range(-0.55, 0.55);
    const cyw = Math.cos(yaw),
      syw = Math.sin(yaw);
    const n = unit([n0[0] * cyw + n0[2] * syw, standing ? 0 : n0[1] * range(0.3, 0.8), -n0[0] * syw + n0[2] * cyw]);
    place(c, n, w, h, false, standing ? 0 : rnd() < 0.25 ? range(-0.18, 0.18) : range(-0.04, 0.04));
    k++;
  }

  // ---- the swinging doors: the hero first, then lit ones near the lane and low, each far enough from the others of
  // its slot. Each opens or shuts once in sight (when we are 10 to 22 m off) and goes back once we are past it
  const swings: Swing[] = [];
  const swingOf = new Map<Door, Swing>();
  const wrapDist = (a: V3, b: V3) => {
    let dz = a[2] - b[2];
    dz -= PERIOD * Math.round(dz / PERIOD);
    return Math.hypot(a[0] - b[0], a[1] - b[1], dz);
  };
  const mid = (d: Door) => add(d.o, mul(d.Y, d.h / 2));
  const wrap1 = (t: number) => ((t % 1) + 1) % 1;
  const addSwing = (d: Door, open: number, shut: number, dur: number) => {
    const c = mid(d);
    const slot = [0, 1, 2, 3].find((sl) => swings.every((o) => o.slot !== sl || wrapDist(o.centre, c) > DYN.sep));
    if (slot === undefined || swings.length >= DYN.max) return false;
    const pivot = add(d.o, add(mul(d.X, d.hinge * (d.w / 2)), mul(d.Z, d.fd / 2 - 0.005)));
    const sw: Swing = { id: swings.length, slot, pivot, axis: d.Y, sign: d.hinge < 0 ? -1 : 1, angle: d.angle, centre: add(c, mul(d.Z, -d.fd / 2 + 0.02)), normal: d.Z, open, shut, dur };
    swings.push(sw);
    swingOf.set(d, sw);
    return true;
  };
  addSwing(doors[0], opts.hero.open, opts.hero.shut, 0.05);
  const cands = doors.filter((d, i) => i > 0 && d.lit && d.leaf && d.angle > 0.7 && Math.abs(mid(d)[0] - pathX(mid(d)[2])) < 10 && mid(d)[1] < 13);
  for (let i = 0; i < cands.length && swings.length < 1 + opts.swings; i++) {
    const d = cands[Math.floor(rnd() * cands.length)];
    if (swingOf.has(d)) continue;
    const z = mid(d)[2];
    const seen = wrap1((z - range(10, 22)) / PERIOD); // when it happens, in sight
    const past = wrap1((z + 9) / PERIOD); // when it goes back, behind us
    // half of them open in sight, half shut
    if (rnd() < 0.5) addSwing(d, seen, past, range(0.03, 0.07));
    else addSwing(d, past, seen, range(0.03, 0.07));
  }

  // ---- triangles
  type Mesh = { pos: number[]; nrm: number[]; col: number[]; tag: number[]; sw: number[] };
  const chunks: Mesh[] = Array.from({ length: CHUNKS }, () => ({ pos: [], nrm: [], col: [], tag: [], sw: [] }));
  let swingNow = 0; // the swing (its id + 1) the leaf being made turns with, 0 for none
  const rooms = { pos: [] as number[], o: [] as number[], x: [] as number[], y: [] as number[], size: [] as number[], light: [] as number[] };
  const solids: { c: V3; X: V3; Y: V3; Z: V3; half: V3 }[] = [];

  // a box in a door's frame (local centre c, half sizes, turned by `yaw` about the local y through `pivot`):
  // faces to the mesh; ch insets the front face for a bevelled, raised panel (then it has no back)
  const boxIn = (m: Mesh, d: Door, c: V3, half: V3, colour: V3, tag: number, opt: { yaw?: number; pivot?: V3; ch?: number; back?: boolean; solid?: boolean } = {}) => {
    const yaw = opt.yaw ?? 0,
      pv = opt.pivot ?? [0, 0, 0];
    const cy = Math.cos(yaw),
      sy = Math.sin(yaw);
    // local → door: turn about pivot, then door → world
    const turn = (v: V3): V3 => [v[0] * cy + v[2] * sy, v[1], -v[0] * sy + v[2] * cy];
    const toDoor = (v: V3): V3 => add(turn(sub(v, pv)), pv);
    const toWorld = (v: V3): V3 => add(d.o, add(mul(d.X, v[0]), add(mul(d.Y, v[1]), mul(d.Z, v[2]))));
    const dir = (v: V3): V3 => unit(add(mul(d.X, v[0]), add(mul(d.Y, v[1]), mul(d.Z, v[2]))));
    const ch = opt.ch ?? 0;
    const [hx, hy, hz] = half;
    const fr = opt.back ? -1 : 1; // which face is bevelled in (and which left off)
    const corner = (sx: number, sy2: number, sz: number): V3 => {
      const inset = sz === fr ? ch : 0;
      return toWorld(toDoor([c[0] + sx * (hx - inset), c[1] + sy2 * (hy - inset), c[2] + sz * hz]));
    };
    const quad = (a: V3, b: V3, e: V3, f: V3) => {
      let n = unit(cross(sub(b, a), sub(f, a)));
      if (!isFinite(n[0])) n = [0, 1, 0];
      for (const v of [a, b, e, a, e, f]) {
        m.pos.push(...v);
        m.nrm.push(...n);
        m.col.push(...colour);
        m.tag.push(tag);
        m.sw.push(opt.yaw !== undefined ? swingNow : 0);
      }
    };
    const P = (i: number, j: number, k: number) => corner(i ? 1 : -1, j ? 1 : -1, k ? 1 : -1);
    if (!(ch && fr < 0)) quad(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)); // front +z
    if (!(ch && fr > 0)) quad(P(1, 0, 0), P(0, 0, 0), P(0, 1, 0), P(1, 1, 0)); // back
    quad(P(1, 0, 1), P(1, 0, 0), P(1, 1, 0), P(1, 1, 1)); // +x
    quad(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)); // -x
    quad(P(0, 1, 1), P(1, 1, 1), P(1, 1, 0), P(0, 1, 0)); // +y
    quad(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)); // -y
    if (opt.solid) {
      const cw = toWorld(toDoor(c));
      solids.push({ c: cw, X: dir(turn([1, 0, 0])), Y: dir([0, 1, 0]), Z: dir(turn([0, 0, 1])), half });
    }
  };

  doors.forEach((d, di) => {
    const mz = ((d.o[2] % PERIOD) + PERIOD) % PERIOD;
    const m = chunks[Math.min(CHUNKS - 1, Math.floor((mz / PERIOD) * CHUNKS))];
    const { w, h, fd } = d;
    const fw = range(0.08, 0.12),
      cw = fw + range(0.03, 0.07),
      ct = 0.022;
    const T = d.trim,
      tag = di;
    // jambs and head
    boxIn(m, d, [-w / 2 - fw / 2, (h + fw) / 2, 0], [fw / 2, (h + fw) / 2, fd / 2], T, tag, { solid: true });
    boxIn(m, d, [w / 2 + fw / 2, (h + fw) / 2, 0], [fw / 2, (h + fw) / 2, fd / 2], T, tag, { solid: true });
    boxIn(m, d, [0, h + fw / 2, 0], [w / 2 + fw, fw / 2, fd / 2], T, tag, { solid: true });
    // casing round the front and the back, a little wider and proud
    for (const side of [1, -1]) {
      const z = side * (fd / 2 + ct / 2);
      boxIn(m, d, [-w / 2 - cw / 2, (h + cw) / 2, z], [cw / 2, (h + cw) / 2, ct / 2], T, tag);
      boxIn(m, d, [w / 2 + cw / 2, (h + cw) / 2, z], [cw / 2, (h + cw) / 2, ct / 2], T, tag);
      boxIn(m, d, [0, h + cw / 2, z], [w / 2 + cw, cw / 2, ct / 2], T, tag);
    }
    if (!d.window) {
      // a cornice over some, a threshold under all
      if (d.seed < 0.5) boxIn(m, d, [0, h + cw + 0.035, (fd / 2) * 0.5], [w / 2 + cw + 0.05, 0.035, fd / 2 + 0.05], T, tag);
      boxIn(m, d, [0, -0.015, 0], [w / 2 + fw, 0.015, fd / 2 + 0.01], T, tag, { solid: true });
    } else {
      // a sill, the bottom of the frame, and the bars
      boxIn(m, d, [0, -fw / 2, 0], [w / 2 + fw, fw / 2, fd / 2], T, tag, { solid: true });
      boxIn(m, d, [0, -fw - 0.02, 0.04], [w / 2 + cw + 0.05, 0.03, fd / 2 + 0.05], T, tag);
      const bar = 0.035;
      boxIn(m, d, [0, h / 2, 0], [bar / 2, h / 2, 0.025], T, tag, { solid: true });
      const rows = h > w * 1.25 ? 2 : 1;
      for (let r = 1; r <= rows; r++) boxIn(m, d, [0, (h * r) / (rows + 1), 0], [w / 2, bar / 2, 0.025], T, tag, { solid: true });
    }
    // the leaf, with its panels both sides, on its hinge
    if (d.leaf) {
      const swing = swingOf.get(d);
      swingNow = swing ? swing.id + 1 : 0;
      const lt = 0.042,
        lw = w - 0.008,
        lh = h - 0.008;
      const hx = d.hinge * (w / 2);
      const pivot: V3 = [hx, 0, fd / 2 - 0.005];
      const yaw = d.hinge < 0 ? -d.angle : d.angle;
      const lc: V3 = [0, lh / 2 + 0.004, fd / 2 - 0.005 - lt / 2];
      const L = d.paint;
      // (a swinging leaf is left out of what stops the light: its own light is scaled by how open it is instead)
      boxIn(m, d, lc, [lw / 2, lh / 2, lt / 2], L, tag, { yaw, pivot, solid: !swing });
      const layout = d.seed < 0.35 ? [2, [0.2, 0.47, 0.33]] : d.seed < 0.7 ? [2, [0.62, 0.38]] : [1, [0.25, 0.25, 0.25, 0.25]];
      const cols = layout[0] as number,
        rows = layout[1] as number[];
      const st = 0.1,
        rail = 0.09;
      const pw = (lw - 2 * st - (cols - 1) * st * 0.8) / cols;
      const ah = lh - 2 * rail - (rows.length - 1) * rail * 0.8;
      for (const face of [1, -1]) {
        let y = lh - rail;
        for (const r of rows) {
          const ph = ah * r;
          for (let k = 0; k < cols; k++) {
            const x = -lw / 2 + st + pw / 2 + k * (pw + st * 0.8);
            const zf = lc[2] + face * (lt / 2 + 0.005);
            boxIn(m, d, [x, y - ph / 2 + 0.004, zf], [pw / 2, ph / 2, 0.006], L, tag, { yaw, pivot, ch: 0.018, back: face < 0 });
          }
          y -= ph + rail * 0.8;
        }
      }
      // the knob on the free edge, both sides
      const kx = -d.hinge * (lw / 2 - 0.07);
      for (const face of [1, -1]) boxIn(m, d, [kx, 1.0, lc[2] + face * (lt / 2 + 0.03)], [0.022, 0.022, 0.03], [0.55, 0.45, 0.3], tag, { yaw, pivot });
    }
    // the room, at the back of the frame
    if (!d.leaf || d.angle > 0.02 || d.window) {
      const zb = -fd / 2 + 0.002;
      const O = add(d.o, mul(d.Z, zb));
      const corners: V3[] = [
        [-w / 2, 0, zb],
        [w / 2, 0, zb],
        [w / 2, h, zb],
        [-w / 2, 0, zb],
        [w / 2, h, zb],
        [-w / 2, h, zb],
      ];
      for (const v of corners) {
        rooms.pos.push(...add(d.o, add(mul(d.X, v[0]), add(mul(d.Y, v[1]), mul(d.Z, v[2])))));
        rooms.o.push(...O);
        rooms.x.push(...d.X);
        rooms.y.push(...d.Y);
        rooms.size.push(d.w, d.h, d.room[0], d.room[1]);
        rooms.light.push(d.room[2], d.room[3], d.roomOff, d.power, d.kind, d.warm, d.seed, d.lit ? 1 : 0);
      }
    }
  });

  const solid = solidGrid(solids);

  // ---- the lights: every lit doorway (a rectangle at the back of its frame, shining out of the front), and a
  // few big cold glows deep in the cloud. Four vec4 each: centre + power; half width axis + kind; half height
  // axis; normal + radius
  const lights: number[] = [];
  for (const d of doors) {
    if (!d.lit) continue;
    const c = add(d.o, add(mul(d.Y, d.h / 2), mul(d.Z, -d.fd / 2 + 0.02)));
    // (a swinging one: its id where the warmth goes, which the bake does not use, and its slot as a negative radius)
    const sw = swingOf.get(d);
    lights.push(...c, d.power, ...mul(d.X, d.w / 2), 0, ...mul(d.Y, d.h / 2), sw ? sw.id : d.warm, ...d.Z, sw ? -(sw.slot + 1) : 0);
  }
  const nDoorLights = lights.length / 16;
  // a few big pale glows high in the fog, far off the walk: the light the fog is lit by, here and there brighter
  for (let k = 0; k < opts.glows; k++) {
    const z = ((k + rnd() * 0.8) / opts.glows) * PERIOD,
      side = k % 2 ? -1 : 1;
    lights.push(pathX(z) + side * range(16, 23), range(20, 34), z, range(0.6, 1.4), 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, range(3, 6));
  }
  const dynIdx = dynGrid(swings);
  // ---- the shafts. The lamp: in a room with a lamp, high in the middle of it; at the end of a corridor or at the
  // door at the back, low and wider. Kept with it: the opening (its middle, half sizes, axes), the leaf (its hinge,
  // width, how far open) so what it stops can be cut out, and which swing it is
  const beams: number[] = [];
  const beamOf: { L: V3; c: V3; d: Door; R: number; dl: number; amt: number }[] = [];
  for (const d of doors) {
    if (!d.lit || beamOf.length >= BEAM.max) continue;
    const c = add(d.o, add(mul(d.Y, d.h / 2), mul(d.Z, -d.fd / 2 + 0.02)));
    const [D, RH] = d.room;
    const L =
      d.kind === 0
        ? add(c, add(mul(d.Z, -0.5 * D), add(mul(d.Y, RH - d.h / 2 - 0.35), mul(d.X, d.roomOff))))
        : add(c, add(mul(d.Z, -D + 0.1), mul(d.Y, d.kind === 1 ? -0.15 : 0.1)));
    const R = d.kind === 0 ? 0.08 : d.kind === 1 ? 0.22 : 0.15;
    // (only some rooms throw a shaft: a few clear beams read, a crowd of them is a haze)
    const strong = d === doors[0] || d.seed * 7.31 % 1 < opts.shaftShare;
    if (!strong) continue;
    const amt = d.power;
    const sw = swingOf.get(d);
    const pivot = add(d.o, add(mul(d.X, d.hinge * (d.w / 2)), mul(d.Z, d.fd / 2 - 0.005)));
    const dl = Math.hypot(...sub(c, L));
    beams.push(...L, amt, ...c, d.w / 2, ...d.X, d.h / 2, ...d.Y, R, ...d.Z, sw ? sw.id : -1, ...pivot, d.leaf ? d.angle : -1, d.hinge, d.w - 0.008, dl, 0);
    beamOf.push({ L, c, d, R, dl, amt });
  }
  const { list: beamList, over: beamOver, most: beamMost } = beamGrid(beamOf.map((o) => ({ L: o.L, c: o.c, X: o.d.X, Y: o.d.Y, Z: o.d.Z, hw: o.d.w / 2, hh: o.d.h / 2, R: o.R, dl: o.dl, amt: o.amt })));
  const counts = {
    beams: beamOf.length,
    beamCellsOver: beamOver,
    beamMost,
    swings: swings.length,
    doors: doors.length,
    lit: nDoorLights,
    standing: doors.filter((d) => Math.abs(d.o[1] - 0.03) < 1e-6).length,
    triangles: chunks.reduce((a, m) => a + m.pos.length / 9, 0),
    solids: solids.length,
  };
  return { doors, chunks, rooms, solid, lights: new Float32Array(lights), nLights: lights.length / 16, nDoorLights, counts, swings, dynIdx, beams: new Float32Array(beams), nBeams: beamOf.length, beamList };
}

/** where the walker's eye is at z, and where it looks */
export function eyeAt(z: number): V3 {
  return [pathX(z), EYE_H, z];
}

const wrapDistZ = (a: V3, b: V3) => {
  let dz = a[2] - b[2];
  dz -= PERIOD * Math.round(dz / PERIOD);
  return Math.hypot(a[0] - b[0], a[1] - b[1], dz);
};

/** the solid parts as a coarse grid: how much of each quarter-metre cell is inside one of the boxes */
export function solidGrid(solids: { c: V3; X: V3; Y: V3; Z: V3; half: V3 }[]) {
  const solid = new Uint8Array(SDIMS[0] * SDIMS[1] * SDIMS[2]);
  for (const b of solids) {
    const r = Math.hypot(...b.half) + SCELL;
    const lo = [0, 1, 2].map((a) => Math.floor((b.c[a] - r - GMIN[a]) / SCELL));
    const hi = [0, 1, 2].map((a) => Math.ceil((b.c[a] + r - GMIN[a]) / SCELL));
    for (let k = lo[2]; k <= hi[2]; k++)
      for (let j = Math.max(0, lo[1]); j <= Math.min(SDIMS[1] - 1, hi[1]); j++)
        for (let i = Math.max(0, lo[0]); i <= Math.min(SDIMS[0] - 1, hi[0]); i++) {
          const p: V3 = [GMIN[0] + (i + 0.5) * SCELL, GMIN[1] + (j + 0.5) * SCELL, GMIN[2] + (k + 0.5) * SCELL];
          const q = sub(p, b.c);
          const lx = Math.abs(dot(q, b.X)) - b.half[0],
            ly = Math.abs(dot(q, b.Y)) - b.half[1],
            lz = Math.abs(dot(q, b.Z)) - b.half[2];
          const out = Math.hypot(Math.max(lx, 0), Math.max(ly, 0), Math.max(lz, 0)) + Math.min(Math.max(lx, ly, lz), 0);
          const cov = clamp01(0.5 - out / SCELL);
          if (cov <= 0) continue;
          const kk = ((k % SDIMS[2]) + SDIMS[2]) % SDIMS[2];
          const idx = (kk * SDIMS[1] + j) * SDIMS[0] + i;
          solid[idx] = Math.max(solid[idx], Math.round(cov * 255));
        }
  }
  return solid;
}

/** for each two-metre cell, which light of each slot is nearest (the only one of its slot that can light it) */
export function dynGrid(dyns: { id: number; slot: number; centre: V3 }[]) {
  const dynIdx = new Uint8Array(DDIMS[0] * DDIMS[1] * DDIMS[2] * 4);
  for (let k = 0; k < DDIMS[2]; k++)
    for (let j = 0; j < DDIMS[1]; j++)
      for (let i = 0; i < DDIMS[0]; i++) {
        const p: V3 = [GMIN[0] + (i + 0.5) * DYN.cell, GMIN[1] + (j + 0.5) * DYN.cell, GMIN[2] + (k + 0.5) * DYN.cell];
        for (const sl of [0, 1, 2, 3]) {
          let best = 0,
            bd = 1e9;
          for (const o of dyns) if (o.slot === sl && wrapDistZ(o.centre, p) < bd) ((bd = wrapDistZ(o.centre, p)), (best = o.id));
          dynIdx[((k * DDIMS[1] + j) * DDIMS[0] + i) * 4 + sl] = best;
        }
      }
  return dynIdx;
}

/** which beams reach into each two-metre cell: the cell's middle in the beam grown by the cell's half diagonal;
 *  the K strongest there, as index + 1. A beam: its lamp L, the opening's middle c, axes and half sizes, the lamp's
 *  radius, how far the lamp is behind the opening, how strong */
export type BeamIn = { L: V3; c: V3; X: V3; Y: V3; Z: V3; hw: number; hh: number; R: number; dl: number; amt: number };
export function beamGrid(beamOf: BeamIn[]) {
  const beamList = new Float32Array(DDIMS[0] * DDIMS[1] * DDIMS[2] * BEAM.k);
  const cand: [number, number][][] = Array.from({ length: DDIMS[0] * DDIMS[1] * DDIMS[2] }, () => []);
  const half = DYN.cell * 0.87;
  beamOf.forEach(({ L, c, X, Y, Z, hw, hh, R, dl, amt }, bi) => {
    const cl = sub(c, L),
      cZ = dot(cl, Z);
    // a box round it: the opening and its corners carried out to the range
    const pts: V3[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const k = add(c, add(mul(X, sx * hw), mul(Y, sy * hh)));
        pts.push(k, add(L, mul(sub(k, L), (BEAM.range + dl) / dl)));
      }
    const lo = [0, 1, 2].map((a) => Math.min(...pts.map((q) => q[a])) - half);
    const hi = [0, 1, 2].map((a) => Math.max(...pts.map((q) => q[a])) + half);
    const i0 = Math.max(0, Math.floor((lo[0] - GMIN[0]) / DYN.cell)),
      i1 = Math.min(DDIMS[0] - 1, Math.floor((hi[0] - GMIN[0]) / DYN.cell));
    const j0 = Math.max(0, Math.floor((lo[1] - GMIN[1]) / DYN.cell)),
      j1 = Math.min(DDIMS[1] - 1, Math.floor((hi[1] - GMIN[1]) / DYN.cell));
    const k0 = Math.floor((lo[2] - GMIN[2]) / DYN.cell),
      k1 = Math.min(k0 + DDIMS[2] - 1, Math.floor((hi[2] - GMIN[2]) / DYN.cell));
    for (let kk = k0; kk <= k1; kk++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const q: V3 = [GMIN[0] + (i + 0.5) * DYN.cell, GMIN[1] + (j + 0.5) * DYN.cell, GMIN[2] + (kk + 0.5) * DYN.cell];
          const w = sub(q, L);
          const dw = Math.hypot(...w);
          const sZ = dot(w, Z);
          let ok = false;
          if (Math.hypot(...sub(q, c)) < half + Math.hypot(hw, hh)) ok = true;
          else if (sZ > cZ) {
            const t = cZ / sZ;
            const hit = sub(mul(w, t), cl);
            const m = half * t + R;
            ok = Math.abs(dot(hit, X)) < hw + m && Math.abs(dot(hit, Y)) < hh + m && dw * (1 - t) < BEAM.range + half;
          }
          if (!ok) continue;
          const kw = ((kk % DDIMS[2]) + DDIMS[2]) % DDIMS[2];
          cand[(kw * DDIMS[1] + j) * DDIMS[0] + i].push([bi, amt * (dl / Math.max(dw, 0.5)) ** 2]);
        }
  });
  let over = 0;
  cand.forEach((cs, ci) => {
    if (cs.length > BEAM.k) over++;
    cs.sort((a, b) => b[1] - a[1])
      .slice(0, BEAM.k)
      .forEach(([bi], s) => (beamList[ci * BEAM.k + s] = bi + 1));
  });
  return { list: beamList, over, most: Math.max(0, ...cand.map((c) => c.length)) };
}
