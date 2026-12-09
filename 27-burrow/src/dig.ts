export {};
// dig: the garden side on, cut through like an ant farm, and every pixel a grain.
// The sand is a falling-sand automaton on a ring of garden wider than the screen; the burrowers swim in it. What
// they push out of their way lifts the ground over them (its layers bow up in the cut), some they pack behind them,
// and their tunnels crumble a grain at a time, so the top swells over them and sags after; where they break the top
// the grains fly, and land where they land, and stay. Behind: the moon, clouds, hills and the garden wall go by
// slower than the sand (parallax); in front, a maple branch, and its leaves fall and are buried.
const QUERY = new URLSearchParams(location.search);
const num = (k: string, d: number) => (QUERY.has(k) && QUERY.get(k) !== "" ? Number(QUERY.get(k)) : d);
const TAU = Math.PI * 2;

const H = num("rows", 180); // the screen is this many pixels tall, whatever the window
const VX = num("speed", 30); // the eye goes right this fast, px/s
const T = num("lap", 32); // a lap: what the burrowers do repeats this often
// the ring of garden, in pixels (grains): wider than a lap of the eye, so they come up in a new place each time round
// (dug in the same places every lap, the garden grows mountains)
const LW = Math.round(VX * T * num("ring", 1.15));
const SURF = 100; // the top of the sand, at rest
const DT = 1 / 60;
const G = num("gravity", 260); // px/s², for flying grains (and the leaps keep to about it)
const LIFT = num("lift", 0.4); // of what a burrower pushes away, how much lifts the ground (the rest packs behind)
const CRUMBLE = num("crumble", 0.05); // the packed roof over a hole drops a grain's height with this chance a frame

// ---- cells
const AIR = 0;
const SAND = 1;
const ROCK = 2;
const MOSS = 3;
const LEAF = 4;
const STONE = 5;
const GLOW = 6;
const cell = new Uint8Array(LW * H);
const gc = new Uint8Array(LW * H); // what a grain looks like: stratum (2 bits), tone (2 bits), pebble (bit 4); or a shade
const packed = new Uint8Array(LW * H);
const at = (x: number, y: number) => y * LW + (((x % LW) + LW) % LW);
const wrap = (x: number) => ((x % LW) + LW) % LW;
const loose = (t: number) => t === SAND || t === LEAF || t === MOSS;

// a seeded random, so a frame is the same every time
let seed = 0x9e3779b9;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};
const hash = (a: number, b = 0) => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

// ---- colours (as the canvas's little-endian words)
const C = (h: string) => {
  const n = parseInt(h.slice(1), 16);
  return (255 << 24) | ((n & 255) << 16) | (((n >> 8) & 255) << 8) | (n >> 16);
};
const SANDR = ["#0f1626", "#1f2840", "#343e5e", "#4b5778", "#5d6b8f", "#7d88aa", "#9da6c4", "#bec3db", "#dcdcea", "#f1e6c8"].map(C);
const ROCKR = ["#161a22", "#2b313c", "#474f5c", "#6c7480", "#979ca4", "#c4c6cc"].map(C);
const MOSSR = ["#1f3524", "#3a5a2e", "#5f7f3a", "#8ea04f"].map(C);
const MAPLE = ["#7a2e22", "#b84a2c", "#e07a3e", "#f0a861"].map(C);
const STONER = ["#2b313c", "#474f5c", "#6c7480", "#979ca4"].map(C);
const GLOWR = ["#d4a45a", "#fbf7ec", "#f0a861"].map(C);
const SKYR = ["#05080d", "#0b1622", "#13243a", "#1b3346", "#25485a", "#34606f"].map(C);
const WARM_TOP = [0, C("#e6c98e"), C("#f1e6c8")];
const WARM_IN = [0, C("#6f6280"), C("#9a7f78")];
const TUNNEL = [C("#0b1220"), C("#2a2238"), C("#4a3448")];
const SPRAY = ["#fbf7ec", "#f1e6c8", "#e6c98e", "#d4a45a"].map(C);
const NAVY = C("#0b1622");
const PINK = C("#e2848f");
const WHITE = C("#fbf7ec");
const FUR = ["#9da6c4", "#dcdcea", "#fbf7ec", "#f1e6c8"].map(C);
const DEEP = [5, 4, 3, 2];
const VEIN = [7, 6, 5, 4];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

// ---- the burrowers: each swims along under the top at the eye's pace, and now and then comes up
type Ev = { at: number; kind: "leap" | "surf"; dur: number; h: number };
type Body = { r: number; x0: number; depth: number; ax: number; m: number; ph: number; ev: Ev[]; lunge: number };
const BODIES: Body[] = [
  { r: 7, x0: 150, depth: 24, ax: 18, m: 1, ph: 0.3, lunge: 46, ev: [{ at: 3, kind: "leap", dur: 1.35, h: 34 }, { at: 12, kind: "surf", dur: 4.5, h: 0 }, { at: 22, kind: "leap", dur: 1.25, h: 28 }] },
  { r: 5, x0: 60, depth: 36, ax: 12, m: 2, ph: 1.7, lunge: 30, ev: [{ at: 8, kind: "leap", dur: 1.05, h: 22 }, { at: 25.5, kind: "surf", dur: 3.5, h: 0 }] },
  { r: 6, x0: 255, depth: 17, ax: 14, m: 1, ph: 4.0, lunge: 38, ev: [{ at: 5.5, kind: "surf", dur: 3, h: 0 }, { at: 16, kind: "leap", dur: 1.2, h: 30 }, { at: 28.5, kind: "leap", dur: 1.0, h: 20 }] },
];
const poseOf = (b: Body, t: number) => {
  let x = b.x0 + VX * t + b.ax * Math.sin((TAU * b.m * t) / T + b.ph);
  let y = SURF + b.depth + 2 * Math.sin((TAU * 6 * t) / T + b.ph * 2);
  for (const e of b.ev) {
    // (time since it began, the way round the lap; every lunge is paid back over the lap, so all is periodic)
    const s = (((t - e.at) % T) + T) % T;
    const u = s / e.dur;
    if (e.kind === "leap") {
      x += b.lunge * (smooth(0, 1, u) - s / T);
      if (u < 1) {
        const top = SURF - e.h - b.r;
        y += (top - y) * 4 * u * (1 - u);
      }
    } else if (u < 1) {
      const k = smooth(0, 0.2, u) * smooth(1, 0.8, u);
      y += (SURF + b.r * 0.2 - y) * k;
    }
  }
  return { x, y };
};

// ---- the garden at rest: raked top, layers, pebbles; rocks with moss; a stone lantern
const restTop = (x: number) => Math.round(SURF + 1.4 * Math.sin((TAU * 3 * x) / LW) + 0.9 * Math.sin((TAU * 7 * x) / LW + 1) - (x % 6 < 3 ? 1 : 0));
const LANTERN = [
  "......d......",
  ".....cdd.....",
  "....bccdd....",
  ".aabbbbcccdd.",
  "aaabbbbbcccdd",
  "..aabbbbccd..",
  "...abwwwcd...",
  "...awyyywd...",
  "...awyyowd...",
  "...abwwwcd...",
  "..aabbbbccd..",
  "....abbcd....",
  "....abbcd....",
  "....abbcd....",
  "....abbcd....",
  "...aabbccd...",
  "..aabbbbccd..",
];
let lanternAt = { x: 0, y: 0 }; // its window, in the world
// rocks and the lantern are whole things: when the sand under them is dug out, they sink
type Obj = { sunk: number; x: number; y: number; cells: [number, number, number, number][]; foot: Map<number, [number, number]>; lantern: boolean };
const OBJS: Obj[] = [];
const claim = (cellsWorld: [number, number][], lantern: boolean) => {
  const x0 = cellsWorld[0][0];
  const y0 = cellsWorld[0][1];
  const o: Obj = { sunk: 0, x: x0, y: y0, cells: [], foot: new Map(), lantern };
  for (const [x, y] of cellsWorld) {
    let dx = x - x0;
    if (dx > LW / 2) dx -= LW;
    if (dx < -LW / 2) dx += LW;
    const dy = y - y0;
    const i = at(x, y);
    o.cells.push([dx, dy, cell[i], gc[i]]);
    const f = o.foot.get(dx) ?? [dy, dy];
    o.foot.set(dx, [Math.min(f[0], dy), Math.max(f[1], dy)]);
  }
  OBJS.push(o);
};
const sink = () => {
  for (const o of OBJS) {
    let held = 0;
    for (const [dx, [, bot]] of o.foot) if (o.y + bot + 1 >= H || cell[at(o.x + dx, o.y + bot + 1)] !== AIR) held++;
    if (held > o.foot.size * 0.4 || o.sunk >= (o.lantern ? 2 : 4)) continue;
    o.sunk++;
    // down one: what sand there is under it goes up over it
    for (const [dx, [top, bot]] of o.foot) {
      const j = at(o.x + dx, o.y + bot + 1);
      if (loose(cell[j])) {
        const k = at(o.x + dx, o.y + top - 1);
        const t = cell[j];
        const g = gc[j];
        cell[j] = AIR;
        if (cell[k] === AIR) {
          cell[k] = t;
          gc[k] = g;
          packed[k] = 0;
        } else settle(o.x + dx + 0.5, o.y + top - 1, t, g);
      }
    }
    for (const [dx, dy] of o.cells) cell[at(o.x + dx, o.y + dy)] = AIR;
    o.y++;
    for (const [dx, dy, t, g] of o.cells) {
      const i = at(o.x + dx, o.y + dy);
      cell[i] = t;
      gc[i] = g;
      packed[i] = 0;
    }
    if (o.lantern) lanternAt.y++;
  }
};
const build = () => {
  // where they come near the top, nothing solid may stand
  const busy = new Uint8Array(LW);
  for (const b of BODIES)
    for (let t = 0; t < T; t += 0.05) {
      const p = poseOf(b, t);
      if (p.y - b.r < SURF + 9) for (let d = -b.r - 10; d <= b.r + 10; d++) busy[wrap(Math.round(p.x) + d)] = 1;
    }
  const free = (x: number, w: number) => {
    for (let d = -w; d <= w; d++) if (busy[wrap(x + d)]) return false;
    return true;
  };
  for (let x = 0; x < LW; x++) {
    const top = restTop(x);
    for (let y = top; y < H; y++) {
      const i = y * LW + x;
      const d = y - top + 2 * Math.sin(x * 0.031) + 1.5 * Math.sin(x * 0.083 + 2);
      const s = d < 2 ? 0 : d < 13 ? 1 : d < 30 ? 2 : 3;
      const hh = hash(x, y);
      const tone = hh < 0.06 ? 0 : hh > 0.94 ? 3 : hh > 0.5 ? 2 : 1;
      cell[i] = SAND;
      // (thin light veins in the layers: they bow over a digger, so the ground's lifting shows in the cut)
      const vein = (d > 6.5 && d < 7.5) || (d > 19.6 && d < 20.6) || (d > 38.5 && d < 39.5);
      gc[i] = s | (tone << 2) | (vein ? 32 : 0);
      packed[i] = 1;
    }
  }
  // pebbles, buried
  for (let k = 0; k < 140; k++) {
    const x = Math.floor(hash(k, 1) * LW);
    const y = SURF + 8 + Math.floor(hash(k, 2) * (H - SURF - 12));
    const big = hash(k, 3) > 0.6 ? 2 : 1;
    for (let dy = 0; dy < big; dy++) for (let dx = 0; dx < big + 1; dx++) gc[at(x + dx, y + dy)] |= 16;
  }
  // rocks, where there is room
  const rocks: { x: number; w: number; h: number }[] = [];
  let tries = 0;
  while (rocks.length < 4 && tries++ < 400) {
    const w = 9 + Math.floor(hash(tries, 9) * 12);
    const x = Math.floor(hash(tries, 7) * LW);
    if (!free(x, w + 14)) continue;
    if (rocks.some((r) => Math.abs(((x - r.x + LW * 1.5) % LW) - LW / 2) < r.w + w + 40)) continue;
    rocks.push({ x, w, h: Math.round(w * (0.9 + hash(tries, 5) * 0.7)) });
  }
  for (const [n, r] of rocks.entries()) {
    const mine: [number, number][] = [];
    for (let d = -r.w; d <= r.w; d++) {
      const u = d / r.w;
      const c = wrap(r.x + d);
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const top = Math.round(SURF - r.h * Math.pow(s, 0.7) * (1 + 0.12 * Math.sin(u * 7 + n * 3)));
      const bot = Math.round(SURF + 7 * s);
      for (let y = top; y <= bot; y++) {
        mine.push([c, y]);
        const i = y * LW + c;
        const lit = u * 0.7 - ((y - top) / (bot - top + 1)) * 0.9 + 0.5 + BAYER[(y & 3) * 4 + (c & 3)] * 0.5;
        cell[i] = ROCK;
        gc[i] = lit > 0.85 ? 3 : lit > 0.3 ? 2 : 1;
      }
    }
    claim(mine, false);
    // moss round its foot, mostly on the side away from the moon
    for (let d = -r.w - 12; d <= r.w + 8; d++) {
      const c = wrap(r.x + d);
      let top = 0;
      while (top < H && cell[top * LW + c] === AIR) top++;
      if (cell[top * LW + c] !== SAND) continue;
      const e = d < 0 ? (d + r.w + 12) / 12 : (r.w + 8 - d) / 8;
      const thick = Math.round(Math.min(1, e) * 3 + hash(c, 4) * 1.2);
      for (let k = 1; k <= thick; k++) {
        cell[(top - k) * LW + c] = MOSS;
        gc[(top - k) * LW + c] = hash(c, k) > 0.6 ? 2 : 1;
      }
    }
  }
  // the stone lantern
  let lx = 0;
  for (let k = 0; k < 400; k++) {
    lx = Math.floor(hash(k, 31) * LW);
    if (free(lx, 12) && !rocks.some((r) => Math.abs(((lx - r.x + LW * 1.5) % LW) - LW / 2) < r.w + 30)) break;
  }
  const base = restTop(lx) + 1;
  const hL = LANTERN.length;
  const mine: [number, number][] = [];
  for (let row = 0; row < hL; row++)
    for (let col = 0; col < 13; col++) {
      const ch = LANTERN[row][col];
      if (ch === ".") continue;
      const i = at(lx - 6 + col, base - hL + row);
      mine.push([wrap(lx - 6 + col), base - hL + row]);
      if ("abcd".includes(ch)) {
        cell[i] = STONE;
        gc[i] = "abcd".indexOf(ch);
      } else {
        cell[i] = GLOW;
        gc[i] = "wyo".indexOf(ch);
      }
    }
  for (let y = base; y < base + 6; y++)
    for (let d = -3; d <= 3; d++) {
      cell[at(lx + d, y)] = STONE;
      gc[at(lx + d, y)] = 0;
      mine.push([wrap(lx + d), y]);
    }
  mine.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  claim(mine, true);
  lanternAt = { x: lx, y: base - hL + 7.5 };
};

// ---- flying grains and falling leaves
const PMAX = 12000;
const px = new Float32Array(PMAX);
const py = new Float32Array(PMAX);
const pvx = new Float32Array(PMAX);
const pvy = new Float32Array(PMAX);
const pg = new Uint8Array(PMAX);
const pt = new Uint8Array(PMAX);
let np = 0;
const fling = (x: number, y: number, vx: number, vy: number, t: number, g: number) => {
  if (np >= PMAX) return;
  px[np] = x;
  py[np] = y;
  pvx[np] = vx;
  pvy[np] = vy;
  pt[np] = t;
  pg[np] = g;
  np++;
};
const settle = (x: number, y: number, t: number, g: number) => {
  let yy = Math.min(H - 1, Math.floor(y));
  const xx = Math.floor(x);
  while (yy > 0 && cell[at(xx, yy)] !== AIR) yy--;
  const i = at(xx, yy);
  cell[i] = t;
  gc[i] = g;
  packed[i] = 0;
};

// ---- what the burrowers push about
const surfStamp = new Int32Array(LW).fill(-1);
const surfAt = new Int16Array(LW);
let stepNo = 0;
const topOf = (x: number) => {
  const c = wrap(x);
  if (surfStamp[c] !== stepNo) {
    let y = 0;
    while (y < H - 1 && cell[y * LW + c] === AIR) y++;
    surfAt[c] = y;
    surfStamp[c] = stepNo;
  }
  return surfAt[c];
};
let thrown = 0;
let store = 0;
// put one grain in under a column at row y, the column above it rising by one
const lift = (x: number, y: number, t: number, g: number) => {
  const c = wrap(x);
  let a = y;
  while (a > 0 && loose(cell[a * LW + c])) a--;
  if (cell[a * LW + c] !== AIR) return false;
  for (let k = a; k < y; k++) {
    const i = k * LW + c;
    const j = i + LW;
    cell[i] = cell[j];
    gc[i] = gc[j];
    packed[i] = packed[j];
  }
  const i = y * LW + c;
  cell[i] = t;
  gc[i] = g;
  packed[i] = 1;
  surfStamp[c] = -1;
  return true;
};
// the lifting is spread smoothly over the columns about it and paid out whole grains at a time, so the layers bend
// rather than break
const liftAcc = new Float32Array(LW);
const stretch = (c: number, y: number) => {
  // the column at c grows by one at row y: what is there is doubled, everything above it goes up one
  const i = at(c, y);
  if (!loose(cell[i])) return lift(c, y - 1, SAND, 1 | (1 << 2));
  return lift(c, y - 1, cell[i], (gc[i] & ~12) | ((hash(c, y + stepNo) > 0.5 ? 2 : 1) << 2));
};
const carve = (cx: number, cy: number, r: number, vx: number, vy: number) => {
  const R = r + 0.8;
  const sp = Math.hypot(vx, vy) + 1e-3;
  const bx = -vx / sp;
  const by = -vy / sp;
  const K = Math.round(r * 1.6);
  let wsum = 0;
  for (let d = -K; d <= K; d++) wsum += Math.cos((d / (K + 1)) * Math.PI * 0.5) ** 2;
  for (let y = Math.floor(cy - R); y <= Math.ceil(cy + R); y++) {
    if (y < 0 || y >= H) continue;
    for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy > R * R) continue;
      const i = at(x, y);
      const t = cell[i];
      if (!loose(t)) continue;
      const g = gc[i];
      cell[i] = AIR;
      packed[i] = 0;
      const open = y - topOf(x) < (vy < -60 ? r + 4 : 4);
      if (open) {
        // it breaks the top: the grain flies
        const d = Math.hypot(dx, dy) + 1e-3;
        const sp = 20 + rnd() * 70;
        fling(x + 0.5, y + 0.5, vx * 0.45 + (dx / d) * sp, -Math.abs(vy) * 0.55 - 20 - rnd() * 60, t, g);
        thrown++;
      } else if (vy < -60) {
        // coming up fast: it shoves the sand out onto the top beside it
        settle(x + (rnd() - 0.5) * r * 3, topOf(x) - 1, t, g);
      } else if (rnd() < LIFT) {
        // it lifts the ground over it, spread to either side
        for (let d = -K; d <= K; d++) liftAcc[wrap(x + d)] += Math.cos((d / (K + 1)) * Math.PI * 0.5) ** 2 / wsum;
      } else {
        // it packs it behind it (behind the way it goes)
        let done = false;
        for (let k = 0; k < 6 && !done; k++) {
          const dd = R + 1 + rnd() * 4;
          const c = Math.round(cx + bx * dd + (rnd() - 0.5) * r);
          let yy = Math.round(cy + by * dd + r);
          for (let n = 0; n < 2 * r + 2 && cell[at(c, yy)] !== AIR; n++) yy--;
          const j = at(c, yy);
          if (yy > 0 && cell[j] === AIR && yy > topOf(c) && (c + 0.5 - cx) ** 2 + (yy + 0.5 - cy) ** 2 > R * R) {
            cell[j] = t;
            gc[j] = g;
            packed[j] = 1;
            done = true;
          }
        }
        if (!done) for (let d = -K; d <= K; d++) liftAcc[wrap(x + d)] += Math.cos((d / (K + 1)) * Math.PI * 0.5) ** 2 / wsum;
      }
    }
  }
  // pay the lifting out
  for (let d = -Math.ceil(R) - K - 1; d <= Math.ceil(R) + K + 1; d++) {
    const c = wrap(Math.floor(cx) + d);
    while (liftAcc[c] >= 1) {
      liftAcc[c] -= 1;
      const half = Math.sqrt(Math.max(0, R * R - (c - cx + 0.5) ** 2));
      const yy = half > 0 ? Math.floor(cy - half) - 1 : Math.floor(cy);
      if (!stretch(c, Math.max(1, yy))) settle(c + 0.5, Math.max(1, yy), SAND, 1 | (1 << 2));
    }
  }
};

// ---- one step of the world
let leaves = 0;
let shake = 0;
const bodyState = BODIES.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, wasIn: true }));
const sim = (t: number) => {
  stepNo++;
  // the sand: bottom up, sweeping one way or the other row by row
  for (let y = H - 2; y >= 0; y--) {
    const row = y * LW;
    const ltr = ((y + stepNo) & 1) === 0;
    for (let n = 0; n < LW; n++) {
      const x = ltr ? n : LW - 1 - n;
      const i = row + x;
      const tp = cell[i];
      if (tp !== SAND && tp !== LEAF && tp !== MOSS) continue;
      const below = i + LW;
      if (cell[below] === AIR) {
        if (packed[i]) {
          // a packed roof: it hangs a while, then the whole column over the hole comes down one, so the top sags
          if (rnd() > CRUMBLE) continue;
          let a = y;
          while (a > 0 && cell[(a - 1) * LW + x] !== AIR && loose(cell[(a - 1) * LW + x])) a--;
          for (let k = y; k >= a; k--) {
            const s0 = k * LW + x;
            cell[s0 + LW] = cell[s0];
            gc[s0 + LW] = gc[s0];
            packed[s0 + LW] = packed[s0];
          }
          cell[a * LW + x] = AIR;
          packed[a * LW + x] = 0;
          continue;
        }
        cell[below] = tp;
        gc[below] = gc[i];
        packed[below] = 0;
        cell[i] = AIR;
        packed[i] = 0;
        continue;
      }
      if (tp === MOSS) continue;
      const xl = x === 0 ? LW - 1 : x - 1;
      const xr = x === LW - 1 ? 0 : x + 1;
      const canL = cell[row + xl] === AIR && cell[row + LW + xl] === AIR;
      const canR = cell[row + xr] === AIR && cell[row + LW + xr] === AIR;
      if (!canL && !canR) continue;
      if (packed[i] && rnd() > (y > 0 && cell[i - LW] === AIR ? 0.2 : 0.06)) continue;
      const go = canL && canR ? (rnd() < 0.5 ? xl : xr) : canL ? xl : xr;
      const j = row + LW + go;
      cell[j] = tp;
      gc[j] = gc[i];
      packed[j] = 0;
      cell[i] = AIR;
      packed[i] = 0;
    }
  }
  // the night wind evens the top, a grain at a time: heaps stand a lap or so, then go
  for (let n = 0; n < num("wind", 40); n++) {
    const c = Math.floor(rnd() * LW);
    const d = rnd() < 0.5 ? -1 : 1;
    let a = 0;
    while (a < H - 1 && cell[a * LW + c] === AIR) a++;
    const i = a * LW + c;
    if (cell[i] !== SAND && cell[i] !== LEAF) continue;
    const e = wrap(c + d);
    let b2 = 0;
    while (b2 < H - 1 && cell[b2 * LW + e] === AIR) b2++;
    if (b2 - a < 2) continue;
    const j = (b2 - 1) * LW + e;
    cell[j] = cell[i];
    gc[j] = gc[i];
    packed[j] = 0;
    cell[i] = AIR;
    packed[i] = 0;
  }
  // and the garden settles back towards its raked level where it has gone far from it (a heap gives a grain to the
  // store, a hollow takes one from it, so nothing is made or lost): leftovers stand for half a lap or so
  for (let n = 0; n < num("settle", 10); n++) {
    const c = Math.floor(rnd() * LW);
    let a = 0;
    while (a < H - 1 && cell[a * LW + c] === AIR) a++;
    const i = a * LW + c;
    const rest = restTop(c);
    if (a < rest - 2 && (cell[i] === SAND || cell[i] === LEAF)) {
      cell[i] = AIR;
      packed[i] = 0;
      store++;
    } else if (a > rest + 2 && store > -200 && cell[i] !== ROCK && cell[i] !== STONE) {
      const j = i - LW;
      cell[j] = SAND;
      gc[j] = 0 | ((hash(c, stepNo) > 0.5 ? 2 : 1) << 2);
      packed[j] = 0;
      store--;
    }
  }
  if ((stepNo & 3) === 0) sink();
  // the burrowers
  BODIES.forEach((b, k) => {
    const p = poseOf(b, t);
    const q = poseOf(b, t - DT);
    const s = bodyState[k];
    s.x = p.x;
    s.y = p.y;
    s.vx = (p.x - q.x) / DT;
    s.vy = (p.y - q.y) / DT;
    const inSand = p.y + b.r * 0.3 > topOf(Math.round(p.x));
    if (inSand && !s.wasIn && s.vy > 40) shake = 6;
    s.wasIn = inSand;
    carve(p.x, p.y, b.r, s.vx, s.vy);
  });
  // grains in the air
  let w = 0;
  for (let n = 0; n < np; n++) {
    let vx = pvx[n];
    let vy = pvy[n] + G * DT;
    if (pt[n] === LEAF) {
      vy = Math.min(vy, 14);
      vx = -6 + 10 * Math.sin(t * 2.3 + n);
    } else vx *= 1 - 0.4 * DT;
    const x0 = px[n];
    const y0 = py[n];
    const x1 = x0 + vx * DT;
    const y1 = y0 + vy * DT;
    if (y1 >= H - 1 || (y1 >= 0 && cell[at(Math.floor(x1), Math.floor(y1))] !== AIR)) {
      settle(x0, y0, pt[n], pg[n]);
      continue;
    }
    px[w] = x1;
    py[w] = y1;
    pvx[w] = vx;
    pvy[w] = vy;
    pt[w] = pt[n];
    pg[w] = pg[n];
    w++;
  }
  np = w;
  // leaves let go of the branch, now and then
  if (hash(stepNo, 77) < num("leaves", 0.9) * DT) {
    leaves++;
    fling(camX + 8 + hash(stepNo, 78) * W * 0.4, 6 + hash(stepNo, 79) * 40, 0, 0, LEAF, Math.floor(hash(stepNo, 80) * 4));
  }
  if (shake > 0) shake--;
};

// ---- the screen
const PIX = num("pix", Math.max(1, Math.round(innerHeight / H)));
let W = Math.ceil(innerWidth / PIX);
let camX = 0;
const canvas = document.createElement("canvas");
canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;image-rendering:pixelated;display:block";
document.body.appendChild(canvas);
const ctx = canvas.getContext("2d")!;
let img: ImageData;
let buf: Uint32Array;
let sky: Uint32Array;
let skyOpen: Uint8Array;
let branch: Uint32Array;
let band: Uint8Array;
let tops: Int16Array;
let shade: Uint8Array;
const MOON = { x: 0, y: 30, r: 16 };
const STARS: { x: number; y: number; b: number; big: boolean }[] = [];
const resize = () => {
  W = Math.ceil(innerWidth / PIX);
  canvas.width = W;
  canvas.height = H;
  img = ctx.createImageData(W, H);
  buf = new Uint32Array(img.data.buffer);
  band = new Uint8Array(W * H);
  tops = new Int16Array(W);
  shade = new Uint8Array(W);
  // the sky: bands of night, dithered where they meet, lighter round the moon; the moon
  MOON.x = Math.round(W * 0.77);
  sky = new Uint32Array(W * H);
  skyOpen = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - MOON.x;
      const dy = y + 0.5 - MOON.y;
      const d = Math.hypot(dx, dy);
      const i = y * W + x;
      if (d < MOON.r) {
        const nx = dx / MOON.r;
        const ny = dy / MOON.r;
        const sea = Math.sin(nx * 4.1 + 1.3) + Math.sin(ny * 3.3 - nx * 2.2 + 0.4) + 0.6 * Math.sin(nx * 9 + ny * 7);
        const lit = 0.4 * nx - 0.5 * ny;
        let c = sea > 0.9 ? C("#bec3db") : sea > 0.55 ? C("#dcdcea") : lit > 0.25 ? C("#fbf7ec") : C("#f1e6c8");
        if (d > MOON.r - 1.2 && lit < 0.1) c = C("#e6c98e");
        sky[i] = c;
        continue;
      }
      let v = Math.pow(Math.min(1, y / 84), 1.3) * 3.6 + 1.6 * Math.exp(-(d - MOON.r) / 9) * (d < 40 ? 1 : 0.5);
      const q = Math.max(0, Math.min(SKYR.length - 1, Math.floor(v + BAYER[(y & 3) * 4 + (x & 3)] - 0.5)));
      sky[i] = SKYR[q];
      skyOpen[i] = d > MOON.r + 6 ? 1 : 0;
    }
  STARS.length = 0;
  for (let k = 0; k < Math.round(W * 0.28); k++) STARS.push({ x: hash(k, 11) * W * 1.3, y: 2 + hash(k, 12) * 70, b: hash(k, 13), big: k % 23 === 5 });
  // the branch over the corner
  const oc = document.createElement("canvas");
  oc.width = W;
  oc.height = H;
  const g = oc.getContext("2d")!;
  let s = 7;
  const rr = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const S = H / 240;
  const tufts: [number, number, number][] = [];
  const limb = (x: number, y: number, a: number, len: number, w0: number, depth: number) => {
    let x1 = x;
    let y1 = y;
    const steps = Math.max(2, Math.round(len));
    for (let k = 0; k < steps; k++) {
      a += (rr() - 0.5) * 0.25;
      x1 += Math.cos(a);
      y1 += Math.sin(a);
      const ww = Math.max(1, w0 * (1 - (k / steps) * 0.5));
      g.fillStyle = "#1a1016";
      g.fillRect(Math.round(x1 - ww / 2), Math.round(y1 - ww / 2), Math.ceil(ww), Math.ceil(ww));
      g.fillStyle = "#3b2626";
      g.fillRect(Math.round(x1 - ww / 2), Math.round(y1 - ww / 2), Math.ceil(ww), 1);
      if (depth > 0 && k > 3 && rr() < 0.07) limb(x1, y1, a + (rr() < 0.5 ? -1 : 1) * (0.5 + rr() * 0.6), len * (0.35 + rr() * 0.3), ww * 0.6, depth - 1);
      if (depth < 2 && rr() < 0.3) tufts.push([x1 + (rr() - 0.5) * 8 * S, y1 + (rr() - 0.3) * 7 * S, rr()]);
    }
    tufts.push([x1, y1, rr()]);
  };
  limb(-4, 2 * S, 0.38, 110 * S, 6 * S, 3);
  limb(-4, 26 * S, 0.1, 56 * S, 4 * S, 2);
  const pts = [[0, -2], [-2, -1], [2, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [-1, 0], [1, 0], [0, 1], [-2, 0], [2, 0]];
  const LEAFC = ["#b84a2c", "#e07a3e", "#f0a861", "#d4683a"];
  for (const [bx, by, r] of tufts) {
    const x = Math.round(bx);
    const y = Math.round(by);
    const sc = r > 0.55 ? 2 : 1;
    g.fillStyle = "#5a2018";
    for (const [dx, dy] of pts) g.fillRect(x + dx * sc, y + dy * sc + 1, sc, sc);
    g.fillStyle = LEAFC[Math.floor(r * 3.999)];
    for (const [dx, dy] of pts) g.fillRect(x + dx * sc, y + dy * sc, sc, sc);
    g.fillStyle = "#f6c27a";
    g.fillRect(x + sc, y - 2 * sc, sc, 1);
  }
  const od = g.getImageData(0, 0, W, H);
  branch = new Uint32Array(od.data.buffer.slice(0));
};

const K_05080d = C("#05080d");
const K_0b1622 = C("#0b1622");
const K_13243a = C("#13243a");
const K_1b2230 = C("#1b2230");
const K_1b3346 = C("#1b3346");
const K_25485a = C("#25485a");
const K_343e5e = C("#343e5e");
const K_4a6478 = C("#4a6478");
const K_4b5778 = C("#4b5778");
const K_6a7f96 = C("#6a7f96");
const K_9da6c4 = C("#9da6c4");
const K_d4a45a = C("#d4a45a");
const K_dcdcea = C("#dcdcea");
const K_e07a3e = C("#e07a3e");
const K_e6c98e = C("#e6c98e");
const K_f0a861 = C("#f0a861");
const K_f1e6c8 = C("#f1e6c8");
// ---- the backdrop's layers, column by column (each a sum of whole waves round its own lap, so they repeat)
const ridge = (x: number, p: number, waves: [number, number, number][]) => {
  const P = LW * p;
  let h = 0;
  for (const [k, a, ph] of waves) h += a * Math.sin((TAU * k * x) / P + ph);
  return h;
};
const CLOUDS = [
  { x: 40, y: 22, w: 46, h: 6, s: 1 },
  { x: 190, y: 48, w: 60, h: 7, s: 2 },
  { x: 330, y: 16, w: 34, h: 5, s: 3 },
  { x: 120, y: 62, w: 70, h: 5, s: 4 },
  { x: 420, y: 36, w: 52, h: 6, s: 5 },
];
const backdrop = (t: number) => {
  buf.set(sky);
  // stars, a pixel each (a few big ones crossed), twinkling
  for (const [k, s] of STARS.entries()) {
    const x = Math.floor(((s.x - camX * 0.02) % (W * 1.3) + W * 1.3) % (W * 1.3));
    const y = Math.floor(s.y);
    if (x >= W) continue;
    const i = y * W + x;
    if (!skyOpen[i]) continue;
    const tw = Math.sin(t * (1 + s.b * 3) + k) * 0.5 + 0.5;
    if (s.big) {
      buf[i] = WHITE;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + dx >= 0 && x + dx < W && tw > 0.3) buf[(y + dy) * W + x + dx] = K_9da6c4;
    } else if (tw > 0.25) buf[i] = s.b > 0.6 ? K_dcdcea : K_6a7f96;
  }
  for (let x = 0; x < W; x++) {
    const wx = x + camX;
    // clouds, low and flat, lit at the top
    for (const c of CLOUDS) {
      const span = W + 2 * c.w;
      const cx = ((((c.x - camX * 0.06 - t * 2.5) % span) + span) % span) - c.w;
      const u = (x - cx) / c.w;
      if (Math.abs(u) >= 1) continue;
      const top = Math.round(c.y - c.h * Math.sqrt(1 - u * u) * (0.65 + 0.35 * Math.abs(Math.sin(u * 5 + c.s))));
      const bot = c.y - (Math.abs(u) > 0.8 ? 1 : 0);
      for (let y = top; y <= bot; y++) buf[y * W + x] = y === top ? K_6a7f96 : y === bot ? K_25485a : K_4a6478;
    }
    // far hills, near hills with trees, the garden wall
    const mt = Math.round(70 + ridge(wx * 0.12, 0.12, [[3, 4, 0.5], [7, 3, 2], [17, 1.2, 1]]));
    const ht = Math.round(80 + ridge(wx * 0.3, 0.3, [[5, 2, 1], [11, 1.5, 0.3]]) - Math.abs(Math.sin((TAU * 41 * wx * 0.3) / (LW * 0.3))) * 3);
    for (let y = mt; y < 84; y++) buf[y * W + x] = y === mt ? K_1b3346 : K_13243a;
    for (let y = ht; y < 86; y++) buf[y * W + x] = y === ht ? K_13243a : K_0b1622;
    if (num("wall", 1)) {
      const ww = Math.floor(wx * 0.55);
      const post = ((ww % 64) + 64) % 64 < 3;
      for (let y = 84; y < SURF + 6; y++) {
        let c: number;
        if (y === 84) c = K_4a6478;
        else if (y < 87) c = (ww + y) % 4 === 0 ? K_05080d : K_13243a;
        else if (y === 87) c = K_05080d;
        else if (post) c = K_1b2230;
        else c = (y - 88) / 14 + BAYER[(y & 3) * 4 + (x & 3)] > 0.9 ? K_343e5e : K_4b5778;
        buf[y * W + x] = c;
      }
    }
  }
};

// ---- light: the lantern's window and the bobs on their stalks, in hard rings
const ring = (sx: number, sy: number, r1: number, r2: number) => {
  for (let y = Math.max(0, Math.floor(sy - r2)); y <= Math.min(H - 1, Math.ceil(sy + r2)); y++)
    for (let x = Math.max(0, Math.floor(sx - r2)); x <= Math.min(W - 1, Math.ceil(sx + r2)); x++) {
      const d = Math.hypot(x + 0.5 - sx, y + 0.5 - sy) + BAYER[(y & 3) * 4 + (x & 3)] * 1.5;
      const v = d < r1 ? 2 : d < r2 ? 1 : 0;
      const i = y * W + x;
      if (v > band[i]) band[i] = v;
    }
};
const toScreen = (wx: number) => {
  let s = (((wx - Math.floor(camX)) % LW) + LW) % LW;
  if (s > LW - 40) s -= LW;
  return s;
};

// ---- the font for the top line
const GLYPH: Record<string, string> = {
  "0": "111101101101111", "1": "010110010010111", "2": "111001111100111", "3": "111001111001111", "4": "101101111001001",
  "5": "111100111001111", "6": "111100111101111", "7": "111001010010010", "8": "111101111101111", "9": "111101111001111",
  U: "101101101101111", P: "111101111100100", H: "101101111101101", I: "111010010010111", " ": "000000000000000",
};
const text = (s: string, x0: number, y0: number, c: number) => {
  for (const [n, ch] of [...s].entries()) {
    const g = GLYPH[ch] ?? GLYPH[" "];
    for (let k = 0; k < 15; k++) {
      if (g[k] !== "1") continue;
      const x = x0 + n * 4 + (k % 3);
      const y = y0 + Math.floor(k / 3);
      if (x < 0 || x >= W - 1) continue;
      buf[(y + 1) * W + x + 1] = NAVY;
      buf[y * W + x] = c;
    }
  }
};

const render = (t: number) => {
  const cx0 = Math.floor(camX);
  const oy = shake > 0 ? (shake & 1 ? 1 : -1) : 0;
  backdrop(t);
  band.fill(0);
  // where the lights are, this frame
  const flick = 0.6 * Math.sin(t * 13) + 0.4 * Math.sin(t * 31);
  {
    const sx = toScreen(lanternAt.x);
    if (sx > -30 && sx < W + 30) ring(sx + 0.5, lanternAt.y + oy, 8 + flick, 19 + flick);
  }
  const bobs = BODIES.map((b, k) => {
    const s = bodyState[k];
    const sx = toScreen(s.x);
    const sway = Math.sin(t * 5 + k) * 1.2 - Math.max(-2, Math.min(2, s.vy * 0.01));
    return { sx, sy: s.y + oy, bx: sx - b.r * 0.35 - 2 + sway, by: s.y - b.r - 5 + oy, b, s };
  });
  for (const o of bobs) ring(o.bx, o.by, 4, 10);
  // per column: the top, and whether the moon (up and to the right) sees it
  for (let x = 0; x < W; x++) {
    const wx = cx0 + x;
    let y = 0;
    while (y < H - 1 && cell[at(wx, y)] === AIR) y++;
    tops[x] = y;
    let sh = 0;
    for (let k = 2; k < 60 && !sh; k++) {
      const yy = Math.round(y - 1 - k * 0.55);
      if (yy < 0) break;
      if (cell[at(wx + k, yy)] !== AIR) sh = 1;
      for (const o of bobs) if (Math.hypot(x + k - o.sx, yy - o.sy) < o.b.r) sh = 1;
    }
    shade[x] = sh;
  }
  // the world
  for (let y = 40; y < H; y++) {
    const wy = y - oy;
    if (wy < 0 || wy >= H) continue;
    for (let x = 0; x < W; x++) {
      const wx = cx0 + x;
      const i = at(wx, wy);
      const tp = cell[i];
      const p = y * W + x;
      const bd = band[p];
      if (tp === AIR) {
        if (wy > tops[x]) buf[p] = TUNNEL[bd];
        continue;
      }
      const up = wy > 0 ? cell[i - LW] : AIR;
      const g = gc[i];
      if (tp === SAND) {
        const airUp = up === AIR;
        const airR = cell[at(wx + 1, wy)] === AIR;
        const airL = cell[at(wx - 1, wy)] === AIR;
        const st = g & 3;
        const tone = (g >> 2) & 3;
        const under = wy > tops[x];
        let c: number;
        if (g & 16) c = STONER[airUp || airR ? 3 : tone > 1 ? 2 : 1];
        else if (airUp || airR || airL) {
          // a face the open sees
          if (bd && (airUp || under)) c = WARM_TOP[bd];
          else if (airUp && !under) {
            const two = cell[at(wx + 1, wy)] === AIR && !shade[x];
            c = SANDR[(shade[x] ? 5 : two ? 9 : 8) - Math.floor(st * 0.7)];
          } else if (airR && !under) c = SANDR[shade[x] ? 4 : 7 - st];
          else c = SANDR[airL ? 3 : 6];
        } else if (!under && wy - 1 >= 0 && cell[i - LW] !== AIR && cell[at(wx, wy - 2)] === AIR) {
          c = SANDR[(shade[x] ? 4 : 7) - Math.floor(st * 0.7)];
        } else if (bd) c = WARM_IN[bd];
        else if (g & 32) c = SANDR[VEIN[st]];
        else c = SANDR[Math.max(1, Math.min(8, DEEP[st] + (tone === 0 ? -1 : tone === 3 ? 1 : 0)))];
        buf[p] = c;
      } else if (tp === ROCK) {
        const airR = cell[at(wx + 1, wy)] === AIR;
        const airL = cell[at(wx - 1, wy)] === AIR;
        let k = g + (up === AIR ? 1 : 0) + (airR ? 1 : 0) - (airL ? 1 : 0);
        if (shade[x] && up === AIR) k -= 1;
        buf[p] = ROCKR[Math.max(0, Math.min(5, k + (bd ? 1 : 0)))];
      } else if (tp === MOSS) {
        buf[p] = MOSSR[up === AIR ? (shade[x] ? 2 : 3) : (hash(wx, wy) > 0.7 ? 2 : g) - (cell[at(wx - 1, wy)] === AIR ? 1 : 0)];
      } else if (tp === LEAF) {
        buf[p] = MAPLE[g & 3];
      } else if (tp === STONE) {
        buf[p] = STONER[Math.min(3, g + (bd ? 1 : 0))];
      } else if (tp === GLOW) {
        buf[p] = GLOWR[(g + (flick > 0.7 ? 1 : 0)) % 3];
      }
    }
  }
  // the burrowers: round, fuzzy at the edge (two frames of fuzz), lit from the moon's side, a face to where they go
  const fr = Math.floor(t * 8) & 1;
  for (const o of bobs) {
    const { b, s } = o;
    const r = b.r;
    const cx = o.sx;
    const cy = o.sy;
    const blink = (t * 0.7 + b.ph) % 3.1 < 0.12;
    for (let dy = -r - 1; dy <= r + 1; dy++)
      for (let dx = -r - 1; dx <= r + 1; dx++) {
        const x = Math.floor(cx) + dx;
        const y = Math.floor(cy) + dy;
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const ex = x + 0.5 - cx;
        const ey = y + 0.5 - cy;
        const d = Math.hypot(ex, ey);
        const a = Math.atan2(ey, ex);
        const edge = r - 0.4 + (hash(Math.round(a * 4 + b.ph * 10), fr) > 0.45 ? 1 : 0);
        if (d > edge) continue;
        const l = (0.55 * ex - 0.8 * ey) / r;
        let c = l > 0.3 ? FUR[2] : l > -0.35 ? FUR[1] : FUR[0];
        if (d > r - 1.3 && l > 0.15) c = FUR[3];
        if (band[y * W + x] === 2 && l < 0.3 && ey < 0) c = FUR[3];
        buf[y * W + x] = c;
      }
    // the face
    const f = 1;
    const ex1 = Math.round(r * 0.1);
    const ex2 = Math.round(r * 0.62);
    const ey = -Math.round(r * 0.2);
    const put = (dx: number, dy: number, c: number) => {
      const x = Math.floor(cx) + dx * f;
      const y = Math.floor(cy) + dy;
      if (x >= 0 && x < W && y >= 0 && y < H) buf[y * W + x] = c;
    };
    for (const e of [ex1, ex2]) {
      put(e, ey, NAVY);
      if (!blink) put(e, ey - 1, NAVY);
    }
    put(ex1 - 1, ey + 2, PINK);
    put(ex2 + 1, ey + 2, PINK);
    put(Math.round((ex1 + ex2) / 2), ey + 2, NAVY);
    // the stalk and its light
    const baseX = cx - r * 0.35;
    const baseY = cy - r + 1;
    for (let k = 0; k <= 5; k++) {
      const u = k / 5;
      const x = Math.round(baseX + (o.bx - baseX) * u + Math.sin(u * 3) * 0.6);
      const y = Math.round(baseY + (o.by - baseY) * u);
      if (x >= 0 && x < W && y >= 0 && y < H) buf[y * W + x] = K_9da6c4;
    }
    const bx = Math.round(o.bx);
    const by = Math.round(o.by);
    for (const [dx, dy, c] of [[0, 0, WHITE], [1, 0, K_f0a861], [0, 1, K_f0a861], [1, 1, K_d4a45a], [-1, 0, K_d4a45a], [0, -1, K_e6c98e]] as [number, number, number][]) {
      const x = bx + dx;
      const y = by + dy;
      if (x >= 0 && x < W && y >= 0 && y < H) buf[y * W + x] = c;
    }
    void s;
  }
  // grains in flight, gold and cream against the night; leaves fluttering
  for (let n = 0; n < np; n++) {
    const x = Math.floor(toScreen(px[n]));
    const y = Math.floor(py[n]) + oy;
    if (x < 0 || x >= W || y < 0 || y >= H) continue;
    if (pt[n] === LEAF) {
      const c = MAPLE[pg[n] & 3];
      buf[y * W + x] = c;
      if (((stepNo >> 3) + n) & 1 && x + 1 < W) buf[y * W + x + 1] = c;
      else if (y + 1 < H) buf[(y + 1) * W + x] = MAPLE[0];
    } else buf[y * W + x] = SPRAY[(n * 7 + (stepNo >> 2)) & 3];
  }
  // the branch, in front of everything
  for (let i = 0; i < W * H; i++) if (branch[i] >>> 24) buf[i] = branch[i];
  // the top line
  if (num("hud", 1)) {
    const score = String(Math.min(999999, thrown * 2)).padStart(6, "0");
    const mid = Math.floor(W / 2);
    text("1UP", mid - 50, 4, K_e07a3e);
    text(score, mid - 50, 11, K_f1e6c8);
    text("HI", mid + 22, 4, K_e07a3e);
    text(String(Math.max(50000, Math.min(999999, thrown * 2))).padStart(6, "0"), mid + 22, 11, K_f1e6c8);
  }
  ctx.putImageData(img, 0, 0);
};

// ---- go
build();
resize();
addEventListener("resize", resize);
let step = 0;
const clock = () => step * DT;
const advance = () => {
  const t = clock();
  camX = VX * t;
  sim(t);
  step++;
};
const t0 = num("t", 0);
while (clock() < t0) advance();
camX = VX * clock();
render(clock());
const film = {
  step: () => {
    advance();
    render(clock());
  },
};
const census = () => {
  let sand = 0;
  let tops = 0;
  for (let i = 0; i < LW * H; i++) if (loose(cell[i])) sand++;
  for (let c = 0; c < LW; c++) {
    let y = 0;
    while (y < H - 1 && cell[y * LW + c] === AIR) y++;
    tops += y;
  }
  return { sand: sand + np, meanTop: tops / LW, flying: np };
};
(window as any).race = { film, lap: T, bodies: bodyState, census };
if (!QUERY.has("film")) {
  let last = performance.now();
  let acc = 0;
  const loop = (now: number) => {
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    let n = 0;
    while (acc >= DT && n < 4) {
      advance();
      acc -= DT;
      n++;
    }
    render(clock());
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
