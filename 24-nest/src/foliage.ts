// The beeches' own pictures (canopy.html), drawn at load: a leaf spray on the card's layout and the bark, so the page
// ships no one else's textures (Botaniq's licence covers renders, not its textures). Means and spreads matched to
// the textures they replace, so the look holds: leaf (86, 104, 58), bark (88, 87, 71).
import { DataTexture, LinearMipmapLinearFilter, LinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType } from "three/webgpu";

type P2 = [number, number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rng = (seed: number) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0), ((seed >>> 0) % 1e6) / 1e6);

/** scaled, each channel, so the mean of its opaque pixels is `to` (the texture it replaces) */
const meanTo = (d: Uint8Array, to: [number, number, number]) => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] > 128) {
      for (let k = 0; k < 3; k++) sum[k] += d[i + k];
      n++;
    }
  const g = sum.map((v, k) => (to[k] * n) / Math.max(v, 1));
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, Math.round(d[i + k] * g[k]));
  return d;
};

/** a texture from RGBA bytes, mipmapped (its clear pixels keep a leaf's colour, so no dark fringe as it shrinks) */
const texOf = (data: Uint8Array, w: number, h: number, repeat: boolean) => {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 8;
  t.flipY = false;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.needsUpdate = true;
  return t;
};

/**
 * A beech spray on the card's layout (its stem in at S, the leaves meeting at the hub H, their tips out at L, T, R,
 * and a small one below; uv with v up): ovate leaves with a short point, widest below the middle, a wavy edge with a
 * small tooth at each vein, seven or eight straight veins a side; a reddish twig.
 */
export function leafTexture(size = 1024) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const at = ([u, v]: P2): P2 => [u * size, (1 - v) * size];
  const rnd = rng(17);
  // the colour first, everywhere (so the edges blend to a leaf's colour), then the leaves' shape in a mask
  g.fillStyle = "rgb(86,104,58)";
  g.fillRect(0, 0, size, size);
  const m = document.createElement("canvas");
  m.width = m.height = size;
  const mg = m.getContext("2d")!;
  mg.fillStyle = "#000";
  mg.fillRect(0, 0, size, size);
  const line = (ctx: CanvasRenderingContext2D, pts: P2[], w: number, col: string) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
    ctx.stroke();
  };
  // the twig: from S up past the hub to the top leaf's foot, and the leaves' stalks
  const S: P2 = [0.514, 0.018],
    H: P2 = [0.504, 0.356];
  const leaves: { base: P2; tip: P2; half: number; tone: number }[] = [
    { base: [0.486, 0.47], tip: [0.347, 0.972], half: 0.165, tone: 1.02 },
    { base: [0.47, 0.37], tip: [0.05, 0.413], half: 0.14, tone: 0.97 },
    { base: [0.53, 0.39], tip: [0.97, 0.735], half: 0.155, tone: 1.0 },
    { base: [0.525, 0.33], tip: [0.62, 0.165], half: 0.062, tone: 1.05 },
  ];
  const stalks: P2[][] = [
    [H, [0.495, 0.42], leaves[0].base],
    [H, [0.485, 0.365], leaves[1].base],
    [H, [0.52, 0.375], leaves[2].base],
    [[0.507, 0.31], leaves[3].base],
  ];
  for (const ctx of [g, mg]) {
    const col = ctx === g ? "rgb(102,84,64)" : "#fff";
    line(ctx, [S, [0.506, 0.12], [0.511, 0.25], H], size * 0.008, col);
    for (const st of stalks) line(ctx, st, size * 0.0045, ctx === g ? "rgb(122,82,58)" : "#fff");
  }
  for (const L of leaves) {
    const [bx, by] = at(L.base),
      [tx, ty] = at(L.tip);
    const len = Math.hypot(tx - bx, ty - by),
      ax = (tx - bx) / len,
      ay = (ty - by) / len;
    const nx = -ay,
      ny = ax;
    const W = L.half * size;
    const nV = 7 + Math.round(rnd());
    // half width at s (0 base .. 1 tip): widest at 0.4, a rounded base, a short point; a wave and a tooth at
    // each vein's end
    const half = (s: number) => {
      const body = Math.sin(Math.PI * Math.pow(Math.min(1, s), 0.78));
      const point = 1 - 0.18 * smooth(0.82, 1, s);
      const base = smooth(0, 0.1, s) * 0.8 + 0.2;
      const wave = 1 + 0.014 * Math.sin(s * nV * Math.PI * 2 + 0.6) - 0.012 * Math.pow(Math.abs(Math.sin(s * nV * Math.PI)), 10);
      return W * Math.pow(Math.max(0, body), 0.62) * point * base * wave;
    };
    const outline: P2[] = [];
    const N = 120;
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      outline.push([bx + ax * s * len + nx * half(s), by + ay * s * len + ny * half(s)]);
    }
    for (let i = N; i >= 0; i--) {
      const s = i / N;
      outline.push([bx + ax * s * len - nx * half(s), by + ay * s * len - ny * half(s)]);
    }
    const path = () => {
      const p = new Path2D();
      outline.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
      p.closePath();
      return p;
    };
    const shape = path();
    mg.fillStyle = "#fff";
    mg.fill(shape);
    // the blade: a little lighter towards the tip, darker at the edge
    g.save();
    g.clip(shape);
    const grad = g.createLinearGradient(bx, by, tx, ty);
    const k = L.tone;
    grad.addColorStop(0, `rgb(${80 * k},${98 * k},${54 * k})`);
    grad.addColorStop(0.6, `rgb(${87 * k},${106 * k},${59 * k})`);
    grad.addColorStop(1, `rgb(${90 * k},${106 * k},${57 * k})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    // mottled: soft lighter and darker patches
    for (let i = 0; i < 26; i++) {
      const s0 = rnd(),
        side = rnd() * 2 - 1;
      const px = bx + ax * s0 * len + nx * side * half(s0),
        py = by + ay * s0 * len + ny * side * half(s0);
      const rr = (0.08 + rnd() * 0.14) * len;
      const sp = g.createRadialGradient(px, py, 0, px, py, rr);
      const light = rnd() < 0.5;
      sp.addColorStop(0, light ? "rgba(140,150,90,0.10)" : "rgba(30,45,20,0.10)");
      sp.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = sp;
      g.fillRect(px - rr, py - rr, rr * 2, rr * 2);
    }
    // pleats: a beech leaf is folded along its veins, so each strip between two is lit on one side and shaded on
    // the other (soft bands, no lines)
    const vein = (s: number, side: number, t: number): P2 => {
      const x0 = bx + ax * s * len,
        y0 = by + ay * s * len;
      const reach = half(Math.min(1, s + 0.16)) * 0.96;
      // (a slight curve forward towards the edge)
      return [x0 + ax * len * (0.16 * t + 0.03 * t * t) + nx * side * reach * t, y0 + ay * len * (0.16 * t + 0.03 * t * t) + ny * side * reach * t];
    };
    for (let i = 0; i <= nV; i++) {
      const sA = (i / (nV + 1)) * 0.92 + 0.03,
        sB = ((i + 1) / (nV + 1)) * 0.92 + 0.03;
      for (const side of [1, -1]) {
        const a0 = vein(sA, side, 0),
          a1 = vein(sA, side, 1),
          b0 = vein(sB, side, 0),
          b1 = vein(sB, side, 1);
        const mx = (a0[0] + b0[0]) / 2,
          my = (a0[1] + b0[1]) / 2;
        const band = g.createLinearGradient(a0[0], a0[1], b0[0], b0[1]);
        band.addColorStop(0, "rgba(150,160,100,0.13)");
        band.addColorStop(0.45, "rgba(0,0,0,0)");
        band.addColorStop(1, "rgba(20,35,15,0.14)");
        g.fillStyle = band;
        g.beginPath();
        g.moveTo(...a0);
        g.lineTo(...a1);
        g.lineTo(...b1);
        g.lineTo(...b0);
        g.closePath();
        g.fill();
        void mx;
        void my;
      }
    }
    // the veins themselves: faint
    g.strokeStyle = "rgba(120,135,80,0.16)";
    g.lineWidth = size * 0.0022;
    for (let i = 1; i <= nV; i++) {
      const s0 = (i / (nV + 1)) * 0.92 + 0.03;
      for (const side of [1, -1]) {
        g.beginPath();
        for (let t = 0; t <= 1.001; t += 0.1) {
          const p = vein(s0, side, t);
          if (t === 0) g.moveTo(...p);
          else g.lineTo(...p);
        }
        g.stroke();
      }
    }
    // the edge a touch darker (the blade curls a little there)
    g.strokeStyle = "rgba(35,50,22,0.16)";
    g.lineWidth = size * 0.01;
    g.stroke(shape);
    g.strokeStyle = "rgba(140,140,90,0.28)";
    g.lineWidth = size * 0.0035;
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx + ax * len * 0.95, by + ay * len * 0.95);
    g.stroke();
    g.restore();
  }
  // together, with a little grain in the blade
  const col = g.getImageData(0, 0, size, size).data,
    mask = mg.getImageData(0, 0, size, size).data;
  const out = new Uint8Array(size * size * 4);
  const r2 = rng(5);
  for (let i = 0; i < size * size; i++) {
    const n = (r2() - 0.5) * 6;
    out[i * 4] = Math.max(0, Math.min(255, col[i * 4] + n));
    out[i * 4 + 1] = Math.max(0, Math.min(255, col[i * 4 + 1] + n));
    out[i * 4 + 2] = Math.max(0, Math.min(255, col[i * 4 + 2] + n * 0.6));
    out[i * 4 + 3] = mask[i * 4];
  }
  // (rows from the bottom up, as the uv's v)
  const flipped = new Uint8Array(out.length);
  for (let y = 0; y < size; y++) flipped.set(out.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  return texOf(meanTo(flipped, [86, 104, 58]), size, size, false);
}

/**
 * Beech bark: smooth and grey, olive in the shade of the wood, with faint lighter patches of lichen, fine horizontal
 * lenticels, and here and there the dark eye a fallen branch leaves; it repeats both ways (round a limb, u; along
 * it, v: four times as long as round).
 */
export function barkTexture(w = 512, h = 2048) {
  // periodic value noise on a lattice of `cx` × `cy` cells
  const lattice = (cx: number, cy: number, seed: number) => {
    const r = rng(seed);
    const v = Float32Array.from({ length: cx * cy }, () => r());
    return (x: number, y: number) => {
      const fx = (x / w) * cx,
        fy = (y / h) * cy;
      const ix = Math.floor(fx),
        iy = Math.floor(fy);
      const tx = fx - ix,
        ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx),
        sy = ty * ty * (3 - 2 * ty);
      const at = (i: number, j: number) => v[(((j % cy) + cy) % cy) * cx + (((i % cx) + cx) % cx)];
      return mix(mix(at(ix, iy), at(ix + 1, iy), sx), mix(at(ix, iy + 1), at(ix + 1, iy + 1), sx), sy);
    };
  };
  const big = lattice(3, 12, 3),
    mid = lattice(8, 32, 7),
    fine = lattice(32, 128, 11),
    lenti = lattice(48, 600, 13),
    lichen = lattice(6, 24, 19);
  const r = rng(23);
  const eyes = Array.from({ length: 5 }, () => ({ x: r() * w, y: r() * h, s: 14 + r() * 20 }));
  // (the eyes stamped first, each over its own small box, wrapping)
  const eyeAt = new Float32Array(w * h);
  for (const e of eyes) {
    const R = Math.ceil(e.s * 1.7);
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const ex = dx / e.s,
          ey = dy / (e.s * 0.6);
        const rr = Math.hypot(ex, ey * 1.4);
        if (rr >= 1.6) continue;
        const x = (((Math.round(e.x) + dx) % w) + w) % w,
          y = (((Math.round(e.y) + dy) % h) + h) % h;
        eyeAt[y * w + x] = Math.max(eyeAt[y * w + x], (1 - smooth(0.7, 1.6, rr)) * (ey < 0.2 ? 1 : 0.5));
      }
  }
  // vertical streaks of the grain, faint, as the bark has (a lattice long along the trunk)
  const streak = lattice(40, 6, 29);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let l = 0.92 + 0.05 * (streak(x, y) - 0.5) + 0.12 * (big(x, y) - 0.5) + 0.08 * (mid(x, y) - 0.5) + 0.05 * (fine(x, y) - 0.5);
      // lenticels: short dark dashes across the trunk
      const d = lenti(x, y);
      l -= 0.1 * smooth(0.78, 0.9, d);
      // lichen: lighter and greener in patches
      const li = 0.5 * smooth(0.7, 0.86, lichen(x, y) + 0.12 * (fine(x, y) - 0.5));
      // a branch's eye: a dark brow over a scar
      l *= 1 - 0.35 * eyeAt[y * w + x];
      const R = 88 * l + li * 10,
        G = 87 * l + li * 16,
        B = 71 * l + li * 4;
      const i = (y * w + x) * 4;
      out[i] = Math.min(255, R);
      out[i + 1] = Math.min(255, G);
      out[i + 2] = Math.min(255, B);
      out[i + 3] = 255;
    }
  return texOf(meanTo(out, [88, 87, 71]), w, h, true);
}
