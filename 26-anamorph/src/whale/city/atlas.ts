// The facades' pictures: one layer of an array texture for each building front, a whole elevation from the pavement to
// the cornice, and what is where in it (the top of the ground floor, the bottom of the top band, how many floors are in
// between, how wide it is in metres), so a building of any height and width can wear it: the ground floor once, the
// floors repeated through the picture's own floors in turn, the cornice at the top, the width tiled in whole pictures.
// The pictures come from public/facades/manifest.json when there is one (photographs), and are painted here otherwise.
import { DataArrayTexture, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType, ClampToEdgeWrapping } from "three/webgpu";

export const LW = 768;
export const LH = 1024;

export type FacadeMeta = {
  g1: number; // top of the ground floor, 0..1 up the picture
  t0: number; // bottom of the top band (cornice, parapet)
  floors: number; // floors between them
  wM: number; // the picture's width in metres
  rear?: boolean; // a back, onto the courtyard
  tower?: boolean; // a stretch of a tower's floors, repeating up and across (floors: how many)
  roof?: boolean; // a roof seen from above
};

type Style = {
  wall: [number, number, number];
  shutter: [number, number, number] | null;
  balcony: 0 | 1 | 2 | 3; // none, each window, one along the floor, glazed gallery
  bays: number;
  floors: number;
  stone: boolean;
  modern: boolean;
};

let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const css = (c: number[], k = 1, a = 1) => `rgba(${Math.round(Math.min(255, c[0] * 255 * k))},${Math.round(Math.min(255, c[1] * 255 * k))},${Math.round(Math.min(255, c[2] * 255 * k))},${a})`;

// a facade painted: stucco or stone, French windows with shutters, iron balconies, shops below, a cornice above,
// dirt down from the sills and up from the pavement
function paint(ctx: OffscreenCanvasRenderingContext2D, st: Style): FacadeMeta {
  const W = LW;
  const H = LH;
  const gM = 4.6;
  const fM = 3.15;
  const tM = 1.8;
  const hM = gM + st.floors * fM + tM;
  const px = H / hM; // pixels a metre
  const wM = W / px;
  const Y = (m: number) => H - m * px; // metres up -> canvas y
  // the wall
  ctx.fillStyle = css(st.wall);
  ctx.fillRect(0, 0, W, H);
  // plaster mottling
  for (let i = 0; i < 2200; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 4 + rnd() * 40;
    ctx.fillStyle = css(st.wall, 0.9 + rnd() * 0.18, 0.06);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (st.stone) {
    // ashlar courses
    ctx.strokeStyle = css(st.wall, 0.82, 0.5);
    ctx.lineWidth = 1;
    for (let m = gM; m < hM - tM; m += 0.42) {
      ctx.beginPath();
      ctx.moveTo(0, Y(m));
      ctx.lineTo(W, Y(m));
      ctx.stroke();
    }
  }
  const bayW = wM / st.bays;
  const winW = st.modern ? bayW * 0.62 : Math.min(1.35, bayW * 0.42);
  const winH = st.modern ? 1.7 : 2.35;
  // floors
  for (let f = 0; f < st.floors; f++) {
    const y0 = gM + f * fM;
    // a string course at each floor
    if (!st.modern) {
      ctx.fillStyle = css(st.wall, 1.08);
      ctx.fillRect(0, Y(y0 + 0.08), W, 0.16 * px);
      ctx.fillStyle = css(st.wall, 0.7, 0.5);
      ctx.fillRect(0, Y(y0 - 0.02), W, 0.05 * px);
    }
    const sill = y0 + (st.modern ? 0.9 : 0.12);
    // one balcony along the whole floor
    if (st.balcony === 2 && f < st.floors) {
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(0, Y(sill - 0.05), W, 0.35 * px);
      ctx.fillStyle = css(st.wall, 1.12);
      ctx.fillRect(0, Y(sill + 0.02), W, 0.16 * px);
    }
    for (let b = 0; b < st.bays; b++) {
      const cx = (b + 0.5) * bayW;
      const x0 = cx - winW / 2;
      // the glass: dark, a little sky in its top, a curtain or a lit room now and then
      const open = rnd();
      const gx = x0 * px;
      const gy = Y(sill + winH);
      const gw = winW * px;
      const gh = winH * px;
      const grd = ctx.createLinearGradient(0, gy, 0, gy + gh);
      grd.addColorStop(0, "rgb(70,82,96)");
      grd.addColorStop(0.35, "rgb(28,32,38)");
      grd.addColorStop(1, "rgb(16,17,20)");
      ctx.fillStyle = grd;
      ctx.fillRect(gx, gy, gw, gh);
      if (open < 0.35) {
        ctx.fillStyle = `rgba(${200 + rnd() * 40},${190 + rnd() * 40},${170 + rnd() * 40},0.55)`;
        ctx.fillRect(gx + gw * 0.08, gy + gh * 0.05, gw * (0.3 + rnd() * 0.5), gh * 0.85);
      }
      // frames and mullions
      ctx.strokeStyle = st.modern ? "rgb(150,150,148)" : "rgb(232,226,214)";
      ctx.lineWidth = Math.max(2, 0.07 * px);
      ctx.strokeRect(gx, gy, gw, gh);
      ctx.beginPath();
      ctx.moveTo(gx + gw / 2, gy);
      ctx.lineTo(gx + gw / 2, gy + gh);
      ctx.moveTo(gx, gy + gh * 0.72);
      ctx.lineTo(gx + gw, gy + gh * 0.72);
      ctx.stroke();
      // a roller blind half down on modern fronts
      if (st.modern && rnd() < 0.6) {
        const d = rnd() * 0.8;
        ctx.fillStyle = "rgb(186,182,170)";
        ctx.fillRect(gx, gy, gw, gh * d);
        ctx.strokeStyle = "rgba(0,0,0,0.15)";
        ctx.lineWidth = 1;
        for (let k = 0; k < gh * d; k += 4) {
          ctx.beginPath();
          ctx.moveTo(gx, gy + k);
          ctx.lineTo(gx + gw, gy + k);
          ctx.stroke();
        }
      }
      // shutters: open to the sides, or closed over part of the window
      if (st.shutter) {
        const sw = gw / 2;
        const lou = (x: number, w: number) => {
          ctx.fillStyle = css(st.shutter!, 0.9 + rnd() * 0.15);
          ctx.fillRect(x, gy, w, gh);
          ctx.strokeStyle = css(st.shutter!, 0.6, 0.7);
          ctx.lineWidth = 1;
          for (let k = 3; k < gh; k += 5) {
            ctx.beginPath();
            ctx.moveTo(x, gy + k);
            ctx.lineTo(x + w, gy + k);
            ctx.stroke();
          }
        };
        if (open < 0.55) {
          lou(gx - sw - 2, sw);
          lou(gx + gw + 2, sw);
        } else if (open < 0.8) {
          lou(gx, sw);
          lou(gx + gw + 2, sw);
        } else {
          lou(gx, sw);
          lou(gx + sw, sw);
        }
      }
      // a lintel, and dirt down from the sill
      if (!st.modern) {
        ctx.fillStyle = css(st.wall, 1.1);
        ctx.fillRect(gx - 0.12 * px, gy - 0.3 * px, gw + 0.24 * px, 0.28 * px);
      }
      const streak = ctx.createLinearGradient(0, gy + gh, 0, gy + gh + 1.6 * px);
      streak.addColorStop(0, "rgba(40,32,24,0.28)");
      streak.addColorStop(1, "rgba(40,32,24,0)");
      ctx.fillStyle = streak;
      ctx.fillRect(gx + gw * 0.1, gy + gh, gw * 0.8, 1.6 * px);
      // a balcony to each window: a slab and an iron railing, pots on some
      if (st.balcony === 1 || st.balcony === 2) {
        const bw = st.balcony === 1 ? winW + 0.7 : bayW;
        const bx = (cx - bw / 2) * px;
        const by = Y(sill);
        if (st.balcony === 1) {
          ctx.fillStyle = "rgba(0,0,0,0.3)";
          ctx.fillRect(bx, by + 0.12 * px, bw * px, 0.3 * px);
          ctx.fillStyle = css(st.wall, 1.12);
          ctx.fillRect(bx, by - 0.02 * px, bw * px, 0.16 * px);
        }
        ctx.strokeStyle = "rgba(25,25,27,0.9)";
        ctx.lineWidth = Math.max(1.5, 0.04 * px);
        const rh = 1.0 * px;
        ctx.beginPath();
        ctx.moveTo(bx, by - rh);
        ctx.lineTo(bx + bw * px, by - rh);
        for (let x = bx; x <= bx + bw * px; x += 0.13 * px) {
          ctx.moveTo(x, by - rh);
          ctx.lineTo(x, by);
        }
        ctx.stroke();
        if (rnd() < 0.4) {
          ctx.fillStyle = `rgba(${40 + rnd() * 40},${70 + rnd() * 50},${30 + rnd() * 20},0.95)`;
          for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.arc(bx + rnd() * bw * px, by - rh * (0.6 + rnd() * 0.5), (0.2 + rnd() * 0.25) * px, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      // a glazed gallery: the whole bay in small panes, white frames
      if (st.balcony === 3 && b % 2 === 0) {
        const x1 = (cx - bayW * 0.45) * px;
        ctx.fillStyle = "rgba(60,70,80,0.85)";
        ctx.fillRect(x1, Y(y0 + fM - 0.2), bayW * 0.9 * px, (fM - 0.5) * px);
        ctx.strokeStyle = "rgb(235,232,225)";
        ctx.lineWidth = 2;
        for (let k = 0; k <= 6; k++) {
          ctx.beginPath();
          ctx.moveTo(x1 + (k / 6) * bayW * 0.9 * px, Y(y0 + fM - 0.2));
          ctx.lineTo(x1 + (k / 6) * bayW * 0.9 * px, Y(y0 + 0.3));
          ctx.stroke();
        }
        ctx.strokeRect(x1, Y(y0 + fM - 0.2), bayW * 0.9 * px, (fM - 0.5) * px);
      }
      // an air conditioner now and then
      if (rnd() < 0.12) {
        ctx.fillStyle = "rgb(210,210,205)";
        ctx.fillRect(gx + gw + 0.3 * px, Y(sill + 1.2), 0.8 * px, 0.55 * px);
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.beginPath();
        ctx.arc(gx + gw + 0.7 * px, Y(sill + 0.92), 0.2 * px, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // the ground floor: a stone base, shops with dark windows or roller shutters, signs
  ctx.fillStyle = css(st.wall, 0.78);
  ctx.fillRect(0, Y(gM), W, gM * px);
  const shops = Math.max(2, Math.round(st.bays / 2));
  for (let k = 0; k < shops; k++) {
    const sw = wM / shops;
    const x0 = (k * sw + 0.5) * px;
    const w = (sw - 1.0) * px;
    const y0 = Y(3.4);
    const h = 3.2 * px;
    const shut = rnd() < 0.35;
    if (shut) {
      ctx.fillStyle = "rgb(120,122,124)";
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = "rgba(0,0,0,0.3)";
      ctx.lineWidth = 1;
      for (let y = 0; y < h; y += 5) {
        ctx.beginPath();
        ctx.moveTo(x0, y0 + y);
        ctx.lineTo(x0 + w, y0 + y);
        ctx.stroke();
      }
      // graffiti
      ctx.strokeStyle = pick(["rgba(220,60,80,0.8)", "rgba(40,90,200,0.8)", "rgba(30,30,30,0.8)", "rgba(240,200,40,0.8)"]);
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.15, y0 + h * 0.6);
      for (let i = 0; i < 6; i++) ctx.quadraticCurveTo(x0 + w * (0.2 + rnd() * 0.6), y0 + h * (0.3 + rnd() * 0.4), x0 + w * (0.2 + i * 0.12), y0 + h * (0.4 + rnd() * 0.3));
      ctx.stroke();
    } else {
      const g = ctx.createLinearGradient(0, y0, 0, y0 + h);
      g.addColorStop(0, "rgb(50,56,62)");
      g.addColorStop(1, "rgb(22,22,24)");
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, w, h);
      // goods behind the glass
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = `rgba(${100 + rnd() * 150},${80 + rnd() * 150},${60 + rnd() * 150},0.35)`;
        ctx.fillRect(x0 + rnd() * w, y0 + h * (0.4 + rnd() * 0.5), 0.3 * px, 0.4 * px);
      }
      ctx.strokeStyle = "rgb(40,40,42)";
      ctx.lineWidth = 3;
      ctx.strokeRect(x0, y0, w, h);
    }
    // the sign or an awning
    if (rnd() < 0.5) {
      ctx.fillStyle = pick(["rgb(150,30,30)", "rgb(20,60,110)", "rgb(30,90,60)", "rgb(230,226,214)", "rgb(25,25,25)"]);
      ctx.fillRect(x0, Y(4.25), w, 0.7 * px);
    } else {
      const c = pick([[0.7, 0.15, 0.12], [0.12, 0.35, 0.5], [0.15, 0.4, 0.25], [0.8, 0.6, 0.15]]);
      for (let x = 0; x < w; x += 0.5 * px) {
        ctx.fillStyle = (x / (0.5 * px)) % 2 < 1 ? css(c) : "rgb(232,228,218)";
        ctx.fillRect(x0 + x, Y(4.3), 0.5 * px, 0.9 * px);
      }
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(x0, Y(3.4), w, 0.3 * px);
    }
  }
  // the door to the stairs, between the shops
  ctx.fillStyle = "rgb(60,40,26)";
  ctx.fillRect((wM / 2 - 0.8) * px, Y(3.3), 1.6 * px, 3.3 * px);
  // the top: a cornice with its shadow, a balustrade or a plain parapet
  const top = gM + st.floors * fM;
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.fillRect(0, Y(top + 0.25), W, 0.45 * px);
  ctx.fillStyle = css(st.wall, 1.1);
  ctx.fillRect(0, Y(top + 0.55), W, 0.35 * px);
  ctx.fillStyle = css(st.wall, 1.02);
  ctx.fillRect(0, 0, W, Y(top + 0.55));
  if (!st.modern) {
    ctx.fillStyle = css(st.wall, 0.75);
    for (let x = 0.15 * px; x < W; x += 0.32 * px) ctx.fillRect(x, Y(top + 1.45), 0.12 * px, 0.8 * px);
    ctx.fillStyle = css(st.wall, 1.12);
    ctx.fillRect(0, 0, W, Y(top + 1.5));
  }
  // grime up from the pavement and down from the top
  const gr = ctx.createLinearGradient(0, H, 0, H - 2.2 * px);
  gr.addColorStop(0, "rgba(30,26,20,0.4)");
  gr.addColorStop(1, "rgba(30,26,20,0)");
  ctx.fillStyle = gr;
  ctx.fillRect(0, H - 2.2 * px, W, 2.2 * px);
  for (let i = 0; i < 18; i++) {
    const x = rnd() * W;
    const g = ctx.createLinearGradient(0, 0, 0, H * (0.2 + rnd() * 0.5));
    g.addColorStop(0, "rgba(40,34,26,0.18)");
    g.addColorStop(1, "rgba(40,34,26,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 6 + rnd() * 30, H);
  }
  return { g1: gM / hM, t0: top / hM, floors: st.floors, wM };
}

// a back onto the courtyard: plain plaster, smaller windows, galleries, laundry
function paintRear(ctx: OffscreenCanvasRenderingContext2D, wall: [number, number, number]): FacadeMeta {
  const st: Style = { wall, shutter: rnd() < 0.5 ? [0.5, 0.45, 0.38] : null, balcony: rnd() < 0.5 ? 2 : 0, bays: 5, floors: 6, stone: false, modern: true };
  const m = paint(ctx, st);
  // laundry on lines across the floors
  for (let f = 0; f < 6; f++) {
    if (rnd() < 0.4) continue;
    const y = LH * (1 - (m.g1 + ((f + 0.55) / 6) * (m.t0 - m.g1)));
    for (let x = 20; x < LW - 20; x += 14 + rnd() * 20) {
      ctx.fillStyle = pick(["rgb(240,240,235)", "rgb(200,60,60)", "rgb(60,90,170)", "rgb(230,200,90)", "rgb(120,170,120)", "rgb(30,30,30)"]);
      ctx.fillRect(x, y, 8 + rnd() * 10, 14 + rnd() * 16);
    }
  }
  // the ground floor of a back is a wall
  ctx.fillStyle = css(wall, 0.72);
  ctx.fillRect(0, LH * (1 - m.g1), LW, LH * m.g1);
  return { ...m, rear: true };
}

const WALLS: [number, number, number][] = [
  [0.88, 0.82, 0.7], // cream sandstone
  [0.84, 0.72, 0.52], // ochre
  [0.9, 0.78, 0.7], // pale pink
  [0.78, 0.74, 0.68], // grey stone
  [0.93, 0.91, 0.86], // white
  [0.66, 0.42, 0.32], // brick red
  [0.86, 0.66, 0.5], // terracotta wash
  [0.8, 0.8, 0.74], // stone grey-green
];
const SHUTTERS: ([number, number, number] | null)[] = [[0.22, 0.36, 0.26], [0.36, 0.24, 0.16], [0.55, 0.55, 0.52], [0.85, 0.84, 0.8], [0.2, 0.3, 0.38], null];

export async function makeAtlas() {
  const metas: FacadeMeta[] = [];
  const pictures: ImageData[] = [];
  const cv = new OffscreenCanvas(LW, LH);
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  // photographs, when there are
  let manifest: (FacadeMeta & { file: string })[] = [];
  try {
    const r = await fetch("facades/manifest.json");
    if (r.ok) manifest = await r.json();
  } catch {
    manifest = [];
  }
  for (const m of manifest) {
    try {
      const img = await createImageBitmap(await (await fetch(`facades/${m.file}`)).blob());
      ctx.drawImage(img, 0, 0, LW, LH);
      pictures.push(ctx.getImageData(0, 0, LW, LH));
      metas.push(m);
    } catch (e) {
      console.warn("facade", m.file, e);
    }
  }
  // painted ones to fill out the set (all of them, when there are no photographs)
  const want = Math.max(0, 14 - metas.filter((m) => !m.rear && !m.tower && !m.roof).length);
  for (let i = 0; i < want; i++) {
    const modern = rnd() < 0.25;
    const st: Style = {
      wall: WALLS[i % WALLS.length],
      shutter: modern ? null : pick(SHUTTERS),
      balcony: modern ? pick([0, 2, 2] as const) : pick([1, 1, 2, 3, 0] as const),
      bays: pick([4, 5, 5, 6]),
      floors: pick([5, 6, 6, 7]),
      stone: !modern && rnd() < 0.5,
      modern,
    };
    metas.push(paint(ctx, st));
    pictures.push(ctx.getImageData(0, 0, LW, LH));
  }
  if (!metas.some((m) => m.rear))
    for (let i = 0; i < 3; i++) {
      metas.push(paintRear(ctx, pick(WALLS)));
      pictures.push(ctx.getImageData(0, 0, LW, LH));
    }
  const n = metas.length;
  const data = new Uint8Array(LW * LH * 4 * n);
  pictures.forEach((p, i) => {
    // rows bottom up, as the texture wants them
    for (let y = 0; y < LH; y++) data.set(p.data.subarray((LH - 1 - y) * LW * 4, (LH - y) * LW * 4), (i * LH + y) * LW * 4);
  });
  const tex = new DataArrayTexture(data, LW, LH, n);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.colorSpace = SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  // what is where in each: g1, t0, floors, width
  const md = new Float32Array(n * 4);
  metas.forEach((m, i) => md.set([m.g1, m.t0, m.floors, m.wM], i * 4));
  const meta = new DataTexture(md, n, 1, RGBAFormat, FloatType);
  meta.magFilter = meta.minFilter = NearestFilter;
  meta.needsUpdate = true;
  const of = (f: (m: FacadeMeta) => boolean | undefined) => metas.map((m, i) => (f(m) ? i : -1)).filter((i) => i >= 0);
  const fronts = of((m) => !m.rear && !m.tower && !m.roof);
  const rears = of((m) => m.rear);
  const towers = of((m) => m.tower);
  const roofs = of((m) => m.roof);
  console.log(`city: ${n} facades (${manifest.length} photographed, ${fronts.length} fronts, ${rears.length} backs, ${towers.length} towers, ${roofs.length} roofs)`);
  return { tex, meta, n, fronts, rears, towers, roofs, metas };
}
