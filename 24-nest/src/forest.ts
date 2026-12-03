// The beech wood of canopy.html: four Botaniq Fagus sylvatica (blender/forest.py writes them as the hazel is
// written), each drawn as instances: a stand of tall beeches round a small clearing, seen from the floor.
//
// Leaves are lit as the hazel's are (a quarter Principled, three quarters translucent); every instance turns and
// scales its tree, so the normal is carried through by hand (`rotZ`) and the sun's maps draw the same instances.
import { Fn, If, abs, attribute, dot, clamp, cross, floor, hash, mix, mod, sin, smoothstep, uint, uniformArray, vec2, faceDirection, length, float, fwidth, hue, instanceIndex, instancedArray, max, min, normalize, positionWorld, saturate, texture, uniform, uv, varyingProperty, vec3, vec4, Discard } from "three/tsl";
import type { Frustum, Node, StorageBufferNode, Texture } from "three/webgpu";
import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Mesh, NodeMaterial, SRGBColorSpace, Sphere, TextureLoader, Vector3 } from "three/webgpu";
import { FORMS, growBeech } from "./beechgen.ts";
import { barkTexture, leafTexture } from "./foliage.ts";
import { loadBin } from "./data.ts";
import type { Look } from "./look.ts";
import type { Part } from "./sun.ts";

type V3 = Node<"vec3">;
type Head = { vertices: number; lo: number[]; hi: number[]; uvlo: number[]; uvhi: number[]; ranges: Record<"leaf" | "bark", [number, number]> };
export const KINDS = ["A", "B", "C", "D"] as const;

async function loadTree(name: string) {
  const { head, arrays } = await loadBin<Head>(name);
  const n = head.vertices;
  const pq = arrays.pos as Int16Array,
    nq = arrays.nrm as Int8Array,
    uq = arrays.uv as Uint16Array;
  const pos = new Float32Array(n * 3),
    nrm = new Float32Array(n * 3),
    uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      pos[i * 3 + c] = head.lo[c] + ((pq[i * 3 + c] + 32768) / 65535) * (head.hi[c] - head.lo[c]);
      nrm[i * 3 + c] = nq[i * 3 + c] / 127;
    }
    for (let c = 0; c < 2; c++) uvs[i * 2 + c] = head.uvlo[c] + (uq[i * 2 + c] / 65535) * (head.uvhi[c] - head.uvlo[c]);
  }
  const index = arrays.index as Uint32Array;
  // The bark is some four thousand separate pieces: the trunk one from the ground up (to 5-14 m), every branch one
  // more, starting on the piece it grows from. Each piece is tied to its parent (the piece nearest its lowest
  // point), and given its reach: the highest point of all that grows from it. Below the crown a piece is kept only
  // if that reaches up into the crown: trunk and forks hold the crown up; a twig or low limb that ends under it would
  // stand bare.
  const [b0, bc] = head.ranges.bark;
  const par = new Int32Array(n).map((_, i) => i);
  const root = (x: number) => {
    while (par[x] !== x) x = par[x] = par[par[x]];
    return x;
  };
  for (let t = b0; t < b0 + bc; t += 3) {
    const r = root(index[t]);
    par[root(index[t + 1])] = r;
    par[root(index[t + 2])] = r;
  }
  const pieceOf = new Map<number, number>(); // root -> piece number
  const verts: number[][] = [];
  const seen = new Uint8Array(n);
  for (let t = b0; t < b0 + bc; t++) {
    const v = index[t];
    if (seen[v]) continue;
    seen[v] = 1;
    const r = root(v);
    let k = pieceOf.get(r);
    if (k === undefined) pieceOf.set(r, (k = verts.length)), verts.push([]);
    verts[k].push(v);
  }
  const np = verts.length;
  const zlo = new Float32Array(np),
    zhi = new Float32Array(np),
    low = new Int32Array(np);
  for (let k = 0; k < np; k++) {
    let lo = 1e9,
      hi = -1e9;
    for (const v of verts[k]) {
      const z = pos[v * 3 + 2];
      if (z < lo) (lo = z), (low[k] = v);
      hi = Math.max(hi, z);
    }
    zlo[k] = lo;
    zhi[k] = hi;
  }
  // a grid of every bark vertex (20 cm cells), to find the piece under each piece's lowest point
  const cell = 0.2,
    grid = new Map<string, number[]>();
  const keyOf = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let k = 0; k < np; k++)
    for (const v of verts[k]) {
      const key = keyOf(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      let g = grid.get(key);
      if (!g) grid.set(key, (g = []));
      g.push(k * 0 + v);
    }
  const pieceAt = new Int32Array(n).fill(-1);
  for (let k = 0; k < np; k++) for (const v of verts[k]) pieceAt[v] = k;
  const parent = new Int32Array(np).fill(-1);
  for (let k = 0; k < np; k++) {
    const v = low[k];
    const [x, y, z] = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    let best = 0.3,
      bp = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const u of grid.get(keyOf(x + dx * cell, y + dy * cell, z + dz * cell)) ?? []) {
            const q = pieceAt[u];
            if (q === k || zlo[q] > zlo[k] + 0.05) continue;
            const d = Math.hypot(pos[u * 3] - x, pos[u * 3 + 1] - y, pos[u * 3 + 2] - z);
            if (d < best) (best = d), (bp = q);
          }
    parent[k] = bp;
  }
  const reach = Float32Array.from(zhi);
  const order = [...Array(np).keys()].sort((a, b) => zlo[b] - zlo[a]);
  for (const k of order) if (parent[k] >= 0) reach[parent[k]] = Math.max(reach[parent[k]], reach[k]);
  // the trunk's middle line, every half metre up its own piece (the one from the ground), held above it
  let trunk = 0;
  for (let k = 1; k < np; k++) if (zlo[k] < zlo[trunk] - 0.01 || (Math.abs(zlo[k] - zlo[trunk]) < 0.01 && verts[k].length > verts[trunk].length)) trunk = k;
  const axis: number[] = [];
  let ax = 0,
    ay = 0;
  for (let i = 0; i < AXIS; i++) {
    let sx = 0,
      sy = 0,
      sn = 0;
    for (const v of verts[trunk]) {
      const z = pos[v * 3 + 2];
      if (z >= i * 0.5 && z < i * 0.5 + 0.5) (sx += pos[v * 3]), (sy += pos[v * 3 + 1]), sn++;
    }
    if (sn) (ax = sx / sn), (ay = sy / sn);
    axis.push(ax, ay);
  }
  const foot0 = [axis[0], axis[1]];
  // per vertex, for the wind and the far-off morph: the leaf card's hub (each card is a fan of four triangles about
  // its first vertex) and whether the lighter copy keeps the card (1 kept, 0 dropped; -1: bark)
  const card = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) card.set([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], pieceAt[v] >= 0 ? -1 - reach[pieceAt[v]] : -1], v * 4);
  const [l0, lc] = head.ranges.leaf;
  const keeps = new Uint8Array(lc / 12),
    lowLeaf = new Uint8Array(lc / 12);
  for (let c = 0; c < lc / 12; c++) {
    const h = Math.imul(c ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
    keeps[c] = h / 4294967296 < KEEP ? 1 : 0;
    const t0 = l0 + c * 12;
    const hub = index[t0];
    lowLeaf[c] = pos[hub * 3 + 2] < LOW ? 1 : 0;
    for (let i = t0; i < t0 + 12; i++) card.set([pos[hub * 3], pos[hub * 3 + 1], pos[hub * 3 + 2], keeps[c]], index[i] * 4);
  }
  // four index sets: near or far (fewer cards), and all of it or only what a tall tree shows
  const sets = [0, 1, 2, 3].map((key) => {
    const far = key & 1,
      tall = key & 2;
    const leaf: number[] = [],
      bark: number[] = [];
    for (let c = 0; c < lc / 12; c++) {
      if ((far && !keeps[c]) || (tall && lowLeaf[c])) continue;
      for (let i = l0 + c * 12; i < l0 + c * 12 + 12; i++) leaf.push(index[i]);
    }
    for (let t = b0; t < b0 + bc; t += 3) {
      // (a tall tree's crown starts above LOW: what reaches no higher it never shows)
      if (tall && reach[pieceAt[index[t]]] < LOW) continue;
      bark.push(index[t], index[t + 1], index[t + 2]);
    }
    return { leaf: new Uint32Array(leaf), bark: new Uint32Array(bark) };
  });
  return { pos, nrm, uvs, card, index, ranges: head.ranges, lo: head.lo, hi: head.hi, foot: foot0, axis, sets };
}
/** own metres below which a tall tree (crown from 6.5 of them up) shows only its trunk */
const LOW = 6;
/** how much higher (per metre out) the crown's underside is than at the trunk */
const DOME = +(new URLSearchParams(location.search).get("dome") ?? 0.12);
/** half metres of trunk line kept */
const AXIS = 40;
const PLAIN = new URLSearchParams(location.search).has("plain"); // (a check: no leaf flutter)
/** the lighter copy far off keeps this share of the leaf cards, each grown by 1/sqrt of it about its hub */
const KEEP = 0.4;

export async function loadForest() {
  const loader = new TextureLoader();
  const tex = async (name: string) => {
    const t = await loader.loadAsync(`tex/${name}.webp`);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  // grown here (src/beechgen.ts), or Botaniq's own four (`?botaniq`, for comparing: 24 MB of meshes)
  const botaniq = new URLSearchParams(location.search).has("botaniq");
  // (the leaves' and bark's pictures drawn here, src/foliage.ts; Botaniq's only with `?botaniq`, kept local: its
  // licence covers renders, not shipping its textures)
  const [leaf, bark, ...loaded] = botaniq
    ? await Promise.all([tex("beech_leaf_diffuse"), tex("beech_bark_diffuse"), ...KINDS.map((k) => loadTree(`beech-${k}.bin`))])
    : [leafTexture(), barkTexture()];
  if (botaniq) return { leaf, bark, trees: loaded, kinds: { tall: [0, 1, 2, 3], mid: [0, 1, 2, 3], low: [0, 1, 2, 3] }, grown: false };
  const trees: ReturnType<typeof growBeech>[] = [];
  const kinds = { tall: [] as number[], mid: [] as number[], low: [] as number[] };
  for (const [tier, n] of [["tall", 4], ["mid", 2], ["low", 2]] as const)
    for (let i = 0; i < n; i++) {
      kinds[tier].push(trees.length);
      // (`?gen={"tall":{"leaves":20000}}`: try other growth)
      const over = JSON.parse(new URLSearchParams(location.search).get("gen") ?? "{}")[tier] ?? {};
      trees.push(growBeech({ ...FORMS[tier], ...over, seed: 1 + i * 7 + (tier === "mid" ? 100 : tier === "low" ? 200 : 0) }));
    }
  return { leaf, bark, trees, kinds, grown: true };
}
export type ForestData = Awaited<ReturnType<typeof loadForest>>;

/** a tree standing in the wood: where its foot is, how it is turned (radians about the vertical), how big, and how
 * high (metres) its crown begins: grown in a wood, a beech sheds its low branches and stands on a bare trunk */
export type Stand = { kind: number; x: number; y: number; turn: number; scale: number; lift: number; gone?: number; lod?: number; shy?: number[] }; // (gone: 0..1 dissolved, as it comes into the far end of what is drawn)

/** One stretch of a wood that repeats along y every `P` metres (x from -`half` to `half`), in three tiers: tall
 * beeches on bare trunks, a middle tier of younger ones with crowns from a few metres, and saplings leafy almost to
 * the ground. Spacing counts across the seam (distances wrap in y), so copies laid end to end join without a
 * crowding or a hole. Nothing stands in the lane |x| < `lane` (the eye walks it), and `gaps` (x, y, radius, in the
 * stretch) are kept free of tall trunks so their crowns leave the sun ways in. */
export function strip(P: number, o: { half?: number; lane?: number; laneTall?: number; laneMid?: number; laneLow?: number; seed?: number; gaps?: [number, number, number][]; tall?: number; mid?: number; low?: number; lowHalf?: number; sun?: [number, number, number]; kinds?: { tall: number[]; mid: number[]; low: number[] } } = {}): Stand[] {
  const kinds = o.kinds ?? { tall: [0, 1, 2, 3], mid: [0, 1, 2, 3], low: [0, 1, 2, 3] };
  const { half = 32, lane = 2.4, laneMid = 5, laneTall = lane, laneLow = lane, seed = 11, gaps = [], tall = 40, mid = 10, low = 14, lowHalf = 16 } = o;
  let s = seed;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const dist = (a: { x: number; y: number }, x: number, y: number) => {
    let dy = Math.abs(a.y - y) % P;
    dy = Math.min(dy, P - dy);
    return Math.hypot(a.x - x, dy);
  };
  const out: Stand[] = [];
  const pick = (ks: number[]) => ks[Math.floor(rnd() * ks.length)];
  // (`near`: across the wood from `near` out to w, most of them near; else evenly)
  const place = (n: number, w: number, apart: (o: Stand) => number, keep: (x: number, y: number) => boolean, make: (x: number, y: number) => Stand, near?: number) => {
    for (let tries = 0, got = 0; got < n && tries < 20000; tries++) {
      const x = near === undefined ? (rnd() * 2 - 1) * w : (rnd() < 0.5 ? -1 : 1) * (near + Math.pow(rnd(), 2) * (w - near)),
        y = rnd() * P;
      if (!keep(x, y) || out.some((o) => dist(o, x, y) < apart(o))) continue;
      out.push(make(x, y));
      got++;
    }
  };
  const inGap = (x: number, y: number) => gaps.some((g) => dist({ x: g[0], y: g[1] }, x, y) < g[2]);
  // tall: as layout()'s, a little further apart further out to the sides
  place(tall, half, (o) => (o.scale > 1.2 ? 4.4 : 2.6), (x, y) => Math.abs(x) > laneTall && !inGap(x, y), (x, y) => {
    const scale = 1.4 + 0.5 * rnd();
    return { kind: pick(kinds.tall), x, y, turn: rnd() * Math.PI * 2, scale, lift: scale * (6.5 + 3 * rnd()) };
  });
  // middle: under the tall crowns, crowns from 3-5 m (kept further from the lane: their crowns reach the bird)
  place(mid, half * 0.8, (o) => (o.scale > 1.2 ? 3 : 3.5), (x) => Math.abs(x) > laneMid, (x, y) => {
    const scale = 0.65 + 0.3 * rnd();
    return { kind: pick(kinds.mid), x, y, turn: rnd() * Math.PI * 2, scale, lift: 2.5 + 2.5 * rnd() };
  }, laneMid);
  // saplings: only near (from the floor they are seen only within twenty metres or so)
  place(low, lowHalf, (o) => (o.scale > 0.6 ? 2.2 : 2.6), (x) => Math.abs(x) > laneLow, (x, y) => {
    const scale = 0.3 + 0.2 * rnd();
    return { kind: pick(kinds.low), x, y, turn: rnd() * Math.PI * 2, scale, lift: 0.3 + 0.8 * rnd() };
  }, laneLow);
  // saplings where the beams come down: under each gap, moved back along the sun to the height of their crowns, so
  // the light through the gap falls on them (`sun`: the direction to it)
  if (o.sun)
    for (const g of gaps) {
      const k = (20 - 3) / Math.max(o.sun[2], 0.2);
      const cx = g[0] - o.sun[0] * k,
        cy = g[1] - o.sun[1] * k;
      for (let n = 0, tries = 0; n < 3 && tries < 200; tries++) {
        const a = rnd() * Math.PI * 2,
          r = Math.sqrt(rnd()) * g[2] * 0.9;
        const x = cx + r * Math.cos(a),
          y = (((cy + r * Math.sin(a)) % P) + P) % P;
        if (Math.abs(x) < laneLow || out.some((o) => dist(o, x, y) < (o.scale > 1.2 ? 2 : 2.2))) continue;
        const scale = 0.3 + 0.25 * rnd();
        out.push({ kind: pick(kinds.low), x, y, turn: rnd() * Math.PI * 2, scale, lift: 0.3 });
        n++;
      }
    }
  // crown shyness: each tall tree's four nearest tall neighbours (offsets, the stretch wrapping), whose half-way lines
  // its crown stops short of
  const talls = out.filter((t) => t.scale > 1.2);
  for (const t of talls) {
    const near = talls
      .filter((o) => o !== t)
      .map((o) => {
        let dy = o.y - t.y;
        dy -= Math.round(dy / P) * P;
        return [o.x - t.x, dy];
      })
      .sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]))
      .slice(0, 4);
    t.shy = near.flat();
  }
  return out;
}

// Blender's Hue/Saturation/Value saturation (as hazel.ts)
const hsvSaturate = (c: V3, k: number) => {
  const v = max(max(c.r, c.g), c.b);
  const lo = min(min(c.r, c.g), c.b);
  const s = v.sub(lo).div(max(v, 1e-6));
  const kk = min(float(k), float(1).div(max(s, 1e-6)));
  return vec3(v).sub(vec3(v).sub(c).mul(kk));
};

/** `stands`: the trees the sun's maps are drawn with (fixed); the picture draws what `show` is given each frame (at
 * most `most` of a kind) */
/**
 * A bare beech shoot, drawn on the leaf card's own layout (the stem in at S, through the hub H, out to the tip T;
 * the sides towards L and R): for winter, when a card's leaves have fallen. A zigzag from node to node (a beech twig
 * bends at each bud), side twiglets alternating, each ending in a beech's long pointed bud; grey-brown.
 */
function twigTexture(size = 512) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const at = (u: number, v: number): [number, number] => [u * size, (1 - v) * size];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  g.lineJoin = "round";
  const stroke = (pts: [number, number][], w0: number, w1: number, col: string) => {
    for (let i = 1; i < pts.length; i++) {
      g.strokeStyle = col;
      g.lineWidth = w0 + ((w1 - w0) * i) / (pts.length - 1);
      g.beginPath();
      g.moveTo(...at(...pts[i - 1]));
      g.lineTo(...at(...pts[i]));
      g.stroke();
    }
  };
  const bud = (u: number, v: number, du: number, dv: number, len: number) => {
    const l = Math.hypot(du, dv) || 1,
      x = du / l,
      y = dv / l;
    const [px, py] = at(u, v),
      [qx, qy] = at(u + x * len, v + y * len);
    const nx = -(qy - py) / (len * size),
      ny = (qx - px) / (len * size);
    const w = size * 0.005;
    g.fillStyle = "#7a6450";
    g.beginPath();
    g.moveTo(px + nx * w, py + ny * w);
    g.quadraticCurveTo((px + qx) / 2 + nx * w * 1.4, (py + qy) / 2 + ny * w * 1.4, qx, qy);
    g.quadraticCurveTo((px + qx) / 2 - nx * w * 1.4, (py + qy) / 2 - ny * w * 1.4, px - nx * w, py - ny * w);
    g.fill();
  };
  const S: [number, number] = [0.514, 0.018],
    H: [number, number] = [0.504, 0.356],
    T: [number, number] = [0.347, 0.972];
  // the stem: S to H to T, bending a little at each node
  const nodes: [number, number][] = [S];
  const N = 5;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    const base = t < 0.35 ? [S[0] + (H[0] - S[0]) * (t / 0.35), S[1] + (H[1] - S[1]) * (t / 0.35)] : [H[0] + (T[0] - H[0]) * ((t - 0.35) / 0.65), H[1] + (T[1] - H[1]) * ((t - 0.35) / 0.65)];
    nodes.push([base[0] + (i % 2 ? 0.025 : -0.025) * (i < N ? 1 : 0), base[1]]);
  }
  // side twiglets from the nodes, alternating, towards L and R, shorter towards the tip
  for (let i = 1; i < N; i++) {
    const [u, v] = nodes[i];
    const side = i % 2 ? 1 : -1;
    const len = (0.34 - 0.03 * i) * (0.8 + 0.4 * rnd());
    const du = side * (0.5 + 0.3 * rnd()),
      dv = 0.55 + 0.3 * rnd();
    const l = Math.hypot(du, dv);
    const tip: [number, number] = [u + (du / l) * len, v + (dv / l) * len];
    const mid: [number, number] = [u + (du / l) * len * 0.5 - side * 0.02, v + (dv / l) * len * 0.5 + 0.01];
    stroke([[u, v], mid, tip], size * 0.007, size * 0.004, "#8a7c6e");
    bud(tip[0], tip[1], du / l, dv / l, 0.03);
  }
  stroke(nodes, size * 0.013, size * 0.006, "#8f8274");
  bud(...nodes[N], T[0] - H[0], T[1] - H[1], 0.05);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * A tree's parts, for culling a copy part by part (most of a wood seen looking up is out of the picture: of the
 * leaves' vertices drawn whole trees at a time only some 40% were in it): its leaves (by their cards' hubs, so a card
 * stays whole) and bark (by each triangle's middle) gathered into `n` compact lumps (k-means), each with a sphere
 * about all its vertices in the tree's own frame (from its foot).
 */
function partsOf(t: { pos: Float32Array; card: Float32Array; index: Uint32Array; ranges: { leaf: [number, number]; bark: [number, number] }; foot: number[] }, n: number) {
  const P = t.pos,
    fx = t.foot[0],
    fy = t.foot[1];
  // a triangle's place for gathering (into k), from the foot
  const key = (ix: Uint32Array, tri: number, leaf: boolean, k: Float64Array) => {
    const a = ix[tri * 3];
    if (leaf) {
      k[0] = t.card[a * 4] - fx;
      k[1] = t.card[a * 4 + 1] - fy;
      k[2] = t.card[a * 4 + 2];
      return;
    }
    const b = ix[tri * 3 + 1],
      c = ix[tri * 3 + 2];
    k[0] = (P[a * 3] + P[b * 3] + P[c * 3]) / 3 - fx;
    k[1] = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3 - fy;
    k[2] = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
  };
  const [l0, lc] = t.ranges.leaf,
    [b0, bc] = t.ranges.bark;
  const leafIx = t.index.subarray(l0, l0 + lc),
    barkIx = t.index.subarray(b0, b0 + bc);
  // the points to gather: every fourth leaf triangle (a card has four) and every bark one
  const kk = new Float64Array(3);
  const m = Math.ceil(lc / 12) + bc / 3;
  const pts = new Float64Array(m * 3);
  let np = 0;
  for (let i = 0; i < lc / 3; i += 4) (key(leafIx, i, true, kk), pts.set(kk, np++ * 3));
  for (let i = 0; i < bc / 3; i++) (key(barkIx, i, false, kk), pts.set(kk, np++ * 3));
  // seeds spread out (each the farthest from those before), then Lloyd's steps
  const C = new Float64Array(n * 3);
  const d2 = new Float64Array(np).fill(Infinity);
  let pick = 0;
  for (let k = 0; k < n; k++) {
    C[k * 3] = pts[pick * 3];
    C[k * 3 + 1] = pts[pick * 3 + 1];
    C[k * 3 + 2] = pts[pick * 3 + 2];
    let far = 0;
    for (let i = 0; i < np; i++) {
      const dx = pts[i * 3] - C[k * 3], dy = pts[i * 3 + 1] - C[k * 3 + 1], dz = pts[i * 3 + 2] - C[k * 3 + 2];
      d2[i] = Math.min(d2[i], dx * dx + dy * dy + dz * dz);
      if (d2[i] > d2[far]) far = i;
    }
    pick = far;
  }
  const nearest = (x: number, y: number, z: number) => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const dx = x - C[k * 3], dy = y - C[k * 3 + 1], dz = z - C[k * 3 + 2];
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < bd) ((bd = dd), (best = k));
    }
    return best;
  };
  const sum = new Float64Array(n * 4);
  for (let it = 0; it < 10; it++) {
    sum.fill(0);
    for (let i = 0; i < np; i++) {
      const k = nearest(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
      sum[k * 4] += pts[i * 3];
      sum[k * 4 + 1] += pts[i * 3 + 1];
      sum[k * 4 + 2] += pts[i * 3 + 2];
      sum[k * 4 + 3]++;
    }
    for (let k = 0; k < n; k++) if (sum[k * 4 + 3] > 0) for (let j = 0; j < 3; j++) C[k * 3 + j] = sum[k * 4 + j] / sum[k * 4 + 3];
  }
  const labelOf = (ix: Uint32Array, tri: number, leaf: boolean) => (key(ix, tri, leaf, kk), nearest(kk[0], kk[1], kk[2]));
  // each part's sphere: about its centre, out to the farthest vertex of any of its triangles
  const R = new Float64Array(n);
  const reach = (ix: Uint32Array, leaf: boolean) => {
    for (let i = 0; i < ix.length / 3; i++) {
      const k = labelOf(ix, i, leaf);
      for (let j = 0; j < 3; j++) {
        const v = ix[i * 3 + j];
        const dx = P[v * 3] - fx - C[k * 3], dy = P[v * 3 + 1] - fy - C[k * 3 + 1], dz = P[v * 3 + 2] - C[k * 3 + 2];
        R[k] = Math.max(R[k], Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
    }
  };
  reach(leafIx, true);
  reach(barkIx, false);
  /** an index set's triangles in order of their parts: each part's run */
  const sort = (ix: Uint32Array, leaf: boolean) => {
    const tris = ix.length / 3;
    const lab = new Uint16Array(tris);
    const count = new Uint32Array(n);
    for (let i = 0; i < tris; i++) count[(lab[i] = labelOf(ix, i, leaf))]++;
    const start = new Uint32Array(n);
    for (let k = 1; k < n; k++) start[k] = start[k - 1] + count[k - 1];
    const out = new Uint32Array(ix.length);
    const at = start.slice();
    for (let i = 0; i < tris; i++) {
      const o = at[lab[i]]++ * 3;
      out[o] = ix[i * 3];
      out[o + 1] = ix[i * 3 + 1];
      out[o + 2] = ix[i * 3 + 2];
    }
    return Array.from({ length: n }, (_, k) => out.subarray(start[k] * 3, (start[k] + count[k]) * 3));
  };
  return { centres: C, radii: R, sort };
}

export function createForest(d: ForestData, stands: Stand[], most = 96) {
  const PARTS = +(new URLSearchParams(location.search).get("parts") ?? 8);
  // each part mesh's own run of the copies it draws (its part in view), in a list of copies' numbers
  const twig = twigTexture();
  const idOffset = uniform(0, "uint").onObjectUpdate(({ object }) => (object?.userData.idOffset as number) ?? 0);
  const U = {
    translHue: uniform(-0.04 * Math.PI * 2),
    leafGain: uniform(1.0),
    barkGain: uniform(1.0),
    // the wind: every motion is whole cycles of the loop, and depends on a tree's place along the wood only through
    // its place in the stretch (`stretch` metres), so the loop still closes
    time: uniform(0),
    loop: uniform(18),
    stretch: uniform(18),
    sway: uniform(0.4), // metres a crown 25 m up moves
    shy: uniform(0.8), // metres of the channel's half width between neighbouring crowns
    flutter: uniform(0.35), // radians a leaf turns about its stalk
    sheen: uniform(1), // how much a leaf edge-on against the sun glows
    season: uniform(0), // 0 summer .. 1 autumn: how far the beeches have turned
    winter: uniform(0), // 0 .. 1: how many of their leaves have fallen
  };
  const vN = varyingProperty("vec3", "vTreeN");
  const vGone = varyingProperty("float", "vTreeGone");
  const vShy = varyingProperty("float", "vTreeShy"); // > 0: a leaf past where its crown gives way to its neighbour's
  const vReach = varyingProperty("float", "vTreeReach"); // bark: how high (own metres) what grows from its piece goes; leaves: their season
  const vLocal = varyingProperty("vec4", "vTreeLocal"); // the tree's own place (from its trunk's foot), and the crown's start in its own metres
  // a leaf's season (turned to yellow, on to copper, dried and kept over winter, fallen: 1 to its twig, 2 gone), in
  // bark's varying, which leaves have no use for: a varying more cost 1.5 ms, as every vertex's outputs are written
  // out and read back as the picture is tiled. Packed as whole numbers (yellow 7 bits, copper and dry 6, fallen 2);
  // every vertex of a card has the same, so none are mixed
  type F = Node<"float">;
  const packSeason = (yellow: F, copper: F, dry: F, fallen: F) =>
    floor(yellow.mul(127).add(0.5)).add(floor(copper.mul(63).add(0.5)).mul(128)).add(floor(dry.mul(63).add(0.5)).mul(8192)).add(fallen.mul(524288));
  const seasonOf = () => {
    const n = floor(vReach.add(0.5));
    return vec4(mod(n, 128).div(127), mod(floor(n.div(128)), 64).div(63), mod(floor(n.div(8192)), 64).div(63), floor(n.div(524288)));
  };
  // per instance: (x, y, lod, scale), (cos turn, sin turn, lift, gone), and four neighbours' offsets (crown shyness)
  const SLOT = 16;
  const fill = (data: Float32Array, list: Stand[]) =>
    list.forEach((s, i) => {
      data.set([s.x, s.y, s.lod ?? 0, s.scale, Math.cos(s.turn), Math.sin(s.turn), s.lift, s.gone ?? 0], i * SLOT);
      data.set(s.shy ?? [0, 0, 0, 0, 0, 0, 0, 0], i * SLOT + 8);
    });
  const TAU = Math.PI * 2;
  const groups = d.trees.map((t, k) => {
    const mine = stands.filter((s) => s.kind === k);
    // per instance: (x, y, lod, scale), (cos turn, sin turn, lift, gone)
    const data = new Float32Array(Math.max(mine.length, 1) * SLOT);
    fill(data, mine);
    const axisU = uniformArray(t.axis, "float");
    // (how many of its low leaves a kind keeps dry over winter, and up to what share of its height; its height)
    const tier = d.kinds.low.includes(k) && d.grown ? 2 : d.kinds.mid.includes(k) && d.grown ? 1 : 0;
    const MARC = [[0.22, 0.25], [0.55, 0.45], [0.75, 0.6]][tier];
    const TWIGS = 0.2;
    const FORM_H = Math.max(4, (t as { stats?: { height: number } }).stats?.height ?? 16);
    const placing = (inst: StorageBufferNode<"vec4">, ids?: StorageBufferNode<"float">) => Fn(() => {
      // (drawn part by part: this copy's number from the part's run of the list)
      const ii = ids ? uint(ids.element(idOffset.add(instanceIndex))) : instanceIndex;
      const a = inst.element(ii.mul(4)),
        b = inst.element(ii.mul(4).add(1)),
        n12 = inst.element(ii.mul(4).add(2)),
        n34 = inst.element(ii.mul(4).add(3));
      const rot = (v: V3) => vec3(v.x.mul(b.x).sub(v.y.mul(b.y)), v.x.mul(b.y).add(v.y.mul(b.x)), v.z);
      const p0 = attribute<"vec3">("position");
      const c4 = attribute<"vec4">("card");
      const hub = c4.xyz;
      // towards the lighter copy (a.z, 0..1): the cards it drops shrink to their hubs, the ones it keeps grow
      const k = mix(float(1), c4.w.greaterThan(0.5).select(float(1 / Math.sqrt(KEEP)), float(0)), a.z);
      const off = p0.sub(hub).mul(k).toVar();
      // the wind: gusts run along the wood (whole stretches), each leaf turning a little about its stalk at a speed
      // of its own; that turns its face to and from the sun, so it glints and glows by turns
      const t01 = U.time.div(U.loop);
      const gust = sin(t01.mul(TAU * 2).sub(a.y.div(U.stretch).mul(TAU)).sub(a.x.mul(0.13))).mul(0.45).add(0.55);
      const h1 = hash(hub.dot(vec3(12.9898, 78.233, 37.719)).mul(43.7)),
        h2 = hash(h1.mul(91.3).add(7.1)),
        h3 = hash(h2.mul(53.7).add(3.3));
      const leafy = c4.w.greaterThan(-0.5).select(float(1), float(0));
      const ang = PLAIN ? float(0) : U.flutter.mul(gust).mul(leafy).mul(sin(t01.mul(floor(h1.mul(12).add(20))).mul(TAU).add(h2.mul(TAU))));
      const ax = normalize(vec3(h1.sub(0.5), h2.sub(0.5), h3.sub(0.5).mul(0.4)));
      off.addAssign(cross(ax, off).mul(ang));
      const n0 = attribute<"vec3">("normal");
      vN.assign(rot(n0.add(cross(ax, n0).mul(ang))));
      const pl = hub.add(off);
      // its own place about the trunk's line at that height (the cuts below the crown), and the crown's start
      const zi = clamp(floor(p0.z.mul(2)), 0, AXIS - 2).toInt();
      const fz = clamp(p0.z.mul(2).sub(float(zi)), 0, 1);
      const at = (i: Node<"int">) => axisU.element(i) as unknown as Node<"float">;
      const line = mix(vec2(at(zi.mul(2)), at(zi.mul(2).add(1))), vec2(at(zi.mul(2).add(2)), at(zi.mul(2).add(3))), fz);
      vLocal.assign(vec4(p0.xy.sub(line), p0.z, b.z.div(a.w)));
      vGone.assign(b.w);
      vReach.assign(c4.w.negate().sub(1));
      // autumn: each tree turns at its own pace (by its place in the stretch, so its copies along the wood agree and
      // the loop still closes), and within it the top and the outside first, a branch's patch of leaves (2 m cells
      // of its own frame) together, each card a little its own way
      // (in summer none of it: the season is the same for every vertex, so the branch costs nothing)
      If(leafy.greaterThan(0.5), () => {
        vReach.assign(0);
      });
      If(U.season.add(U.winter).greaterThan(0).and(leafy.greaterThan(0.5)), () => {
        const early = hash(a.x.mul(3.17).add(mod(a.y, U.stretch).mul(1.91)).add(0.37));
        const cell = hash(floor(hub.mul(0.5)).dot(vec3(1, 57, 113)).add(early.mul(17)));
        const own = hub.sub(vec3(t.foot[0], t.foot[1], 0));
        const high = clamp(own.z.div(14), 0, 1.2),
          outer = clamp(length(own.xy).div(6), 0, 1.2);
        const turned = U.season
          .mul(early.mul(1.1).add(0.3))
          .add(cell.sub(0.5).mul(0.3))
          .add(h3.sub(0.5).mul(0.12))
          .add(high.sub(0.5).mul(0.2))
          .add(outer.sub(0.5).mul(0.12))
          .sub(float(1).sub(U.season).mul(0.4)); // (none at all in summer)
        // winter: the leaves fall card by card, the early trees', the top's and the outside's first; but a young beech
        // keeps most of its dead leaves till spring, and an older one those low on it (marcescence): they dry to a
        // pale copper instead. What is left on a fallen card is its twig
        const rel = own.z.div(FORM_H);
        const keeps = float(MARC[0]).mul(float(1).sub(smoothstep(MARC[1] - 0.08, MARC[1] + 0.08, rel)));
        const dry = hash(h2.mul(31.7).add(5.3)).lessThan(keeps).select(float(1), float(0));
        const fallAt = hash(h1.mul(17.3).add(2.9)).mul(0.6).add(float(1).sub(early).mul(0.25)).sub(high.sub(0.5).mul(0.12)).add(0.08);
        const fallen = U.winter.mul(1.08).greaterThan(fallAt).select(float(1), float(0)).mul(float(1).sub(dry));
        // (a crown's sprays are many more than its twigs: a bare card keeps a twig only so often, else goes: w 2)
        const twiggy = hash(h3.mul(13.1).add(1.7)).lessThan(TWIGS);
        vReach.assign(packSeason(smoothstep(0.3, 0.66, turned), smoothstep(1.2, 1.6, turned), dry.mul(smoothstep(0.05, 0.6, U.winter)), fallen.mul(twiggy.select(float(1), float(2)))));
      });
      // (the tree's own foot stands on the stand's place), and its crown sways, more the higher, trunk and all
      const world = rot(pl.sub(vec3(t.foot[0], t.foot[1], 0))).mul(a.w).add(a.xyz);
      // crown shyness: a channel along the half-way line to each of its nearest neighbours, where neither crown has
      // leaves (each drops its own there): how near this leaf's card (its hub, so a card goes whole) is to one, less
      // a ragged half width
      const hubW = rot(hub.sub(vec3(t.foot[0], t.foot[1], 0))).mul(a.w).xy;
      const near = (d: Node<"vec2">) => {
        const l = length(d).max(1e-3);
        return l.greaterThan(0.5).select(abs(dot(hubW, d).div(l).sub(l.mul(0.5))), float(99));
      };
      const gap = min(min(near(n12.xy), near(n12.zw)), min(near(n34.xy), near(n34.zw)));
      vShy.assign(U.shy.mul(h3.mul(0.8).add(0.6)).sub(gap));
      const up = p0.z.mul(a.w).div(25);
      const swing = sin(t01.mul(TAU * 3).sub(a.y.div(U.stretch).mul(TAU)).sub(a.x.mul(0.2)).add(1.3)).mul(0.6).add(gust.sub(0.55).mul(0.8));
      return world.add(vec3(0.8, 0.6, 0).mul(U.sway.mul(up.mul(up)).mul(swing)));
    })();
    const place = placing(instancedArray(data, "vec4").setName(`beech${k}`));
    const P = new BufferAttribute(t.pos, 3),
      N = new BufferAttribute(t.nrm, 3),
      T = new BufferAttribute(t.uvs, 2);
    const C4 = new BufferAttribute(t.card, 4);
    const geoOf = (ix: Uint32Array) => {
      const g = new BufferGeometry();
      g.setAttribute("position", P);
      g.setAttribute("card", C4);
      g.setAttribute("normal", N);
      g.setAttribute("uv", T);
      g.setIndex(new BufferAttribute(ix, 1));
      return g;
    };
    const [l0, lc] = t.ranges.leaf,
      [b0, bc] = t.ranges.bark;
    // what the picture draws: four sets (near or far, all or a tall tree's), each its own instances this frame
    const parts = partsOf(t, PARTS);
    const shown = t.sets.map((set, si) => {
      // (a set the same as one before it, as the grown trees' tall-only ones, which they never use: no meshes)
      const twin = t.sets.indexOf(set) < si;
      const data = new Float32Array(most * SLOT);
      const inst = instancedArray(data, "vec4");
      const idData = new Float32Array(most * PARTS);
      const ids = instancedArray(idData, "float");
      const leafRuns = twin ? [] : parts.sort(set.leaf, true),
        barkRuns = twin ? [] : parts.sort(set.bark, false);
      return {
        data,
        inst,
        idData,
        ids,
        place: placing(inst, ids),
        leafGeos: leafRuns.map((ix) => (ix.length ? geoOf(ix) : null)),
        barkGeos: barkRuns.map((ix) => (ix.length ? geoOf(ix) : null)),
        meshes: [] as Mesh[],
        partMeshes: [] as { leaf: Mesh | null; bark: Mesh | null }[],
      };
    });
    return { count: mine.length, place, shown, parts, leafGeo: geoOf(t.index.subarray(l0, l0 + lc)), barkGeo: geoOf(t.index.subarray(b0, b0 + bc)) };
  });
  const live = groups.filter((g) => g.count > 0);

  // below the crown: no leaves (the crown's underside a shallow dome, higher out from the trunk), and of the bark
  // only the trunk
  const r = () => length(vLocal.xy);
  // dissolving: patches of the tree (half its own metres) go by a fixed random order
  const dissolved = () => hash(floor(vLocal.xyz.mul(2)).dot(vec3(1, 157, 113)).add(9)).lessThan(vGone);
  const leafGone = () => vLocal.z.lessThan(vLocal.w.add(r().mul(DOME))).or(vShy.greaterThan(0));
  // under the same dome as the leaves (a little lower), bark goes unless its piece holds up part of the crown: what
  // grows from it reaches a metre into it (the trunk and the forks; twigs and low limbs would stand bare)
  const barkGone = () => vLocal.z.lessThan(vLocal.w.add(r().mul(DOME)).sub(0.6)).and(vReach.lessThan(vLocal.w.add(1)));
  const leafAlpha = () => seasonOf().w.greaterThan(1.5).select(float(0), seasonOf().w.greaterThan(0.5).select(texture(twig, uv()).a.mul(1.4), texture(d.leaf as Texture, uv()).a));
  const leafParts: Part[] = live.map((g) => ({ geometry: g.leafGeo, side: DoubleSide, position: g.place, count: g.count, cut: () => leafAlpha().lessThan(0.5).or(leafGone()), keeps: float(1) }));
  const barkParts: Part[] = live.map((g) => ({ geometry: g.barkGeo, side: DoubleSide, position: g.place, count: g.count, cut: barkGone }));

  const normalOf = () => normalize(vN).mul(faceDirection).normalize();
  const meshes = (look: Look) => {
    const out: Mesh[] = [];
    for (const g of groups)
      for (const [key, set] of g.shown.entries()) {
        const far = (key & 1) === 1;
        const place = set.place;
        const leafMat = new NodeMaterial();
        leafMat.side = DoubleSide;
        leafMat.alphaToCoverage = true;
        leafMat.positionNode = place;
        const tx = texture(d.leaf as Texture, uv());
        const VA = seasonOf();
        // turned: the leaf's own light and shade kept, its colour a beech's in autumn, yellow and then copper
        const lum = dot(tx.rgb, vec3(0.2126, 0.7152, 0.0722));
        const yellow = vec3(0.78, 0.78, 0.14),
          copper = vec3(0.82, 0.56, 0.12);
        const lumOf = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        const autumn = mix(yellow.mul(1 / lumOf([0.78, 0.78, 0.14])), copper.mul(1 / lumOf([0.82, 0.56, 0.12])), VA.y).mul(lum.mul(1.7)); // (a turned leaf is lighter than a green one)
        const dryRgb = vec3(0.66, 0.5, 0.33).mul(lum.mul(1.5 / 0.5286));
        const leafRgb = mix(mix(tx.rgb, autumn, VA.x), dryRgb, VA.z);
        const base = hsvSaturate(leafRgb, 1.3).mul(1.5).mul(U.leafGain);
        const transl = hue(hsvSaturate(base, 1.15), U.translHue).mul(1.5);
        // a fallen card shows its twig: grey-brown bark, nothing through it, no glint
        const tw = texture(twig, uv());
        const bare = VA.w,
          leafy = float(1).sub(bare.min(1));
        const albedo = mix(base.mul(0.25), tw.rgb.mul(U.barkGain), bare.min(1));
        const lit = look.lit(positionWorld, normalOf(), albedo, { back: transl.mul(0.75).mul(leafy), rough: 0.45, spec: mix(float(0.5), float(0.2), bare.min(1)), own: float(1), specWeight: 0.25, ambBack: look.U.leafBack.mul(leafy), sheen: transl.mul(U.sheen).mul(leafy) });
        leafMat.colorNode = Fn(() => {
          // alpha sharpened to a pixel-wide edge, for alpha to coverage (a twig's not: so far off, where its lines
          // are thinner than a pixel, it stays as a haze of twigs)
          const a = bare.greaterThan(1.5).select(float(0), bare.greaterThan(0.5).select(saturate(tw.a), saturate(tx.a.sub(0.5).div(max(fwidth(tx.a), 1e-4)).add(0.5))));
          If(a.lessThan(0.01).or(leafGone()).or(dissolved()), () => Discard());
          return vec4(lit.direct.add(lit.amb), a);
        })();
        const part = (geo: BufferGeometry | null, mat: NodeMaterial, p: number) => {
          if (!geo) return null;
          const me = new Mesh(geo, mat);
          me.count = 0;
          me.visible = false;
          me.frustumCulled = false;
          me.userData.idOffset = p * most;
          // (three keys a mesh drawn more than once by its uuid, so each part would build its shaders anew, some 5 ms
          // apiece on the first frame: the parts of a set are the same but for their triangles, so one uuid)
          me.uuid = `beech-part-${mat.uuid}`;
          // (drawn after the near ones, so that most of them is already hidden)
          me.renderOrder = far ? 1 : 0;
          return me;
        };

        const barkMat = new NodeMaterial();
        barkMat.side = DoubleSide;
        barkMat.positionNode = place;
        const bx = texture(d.bark as Texture, uv()).rgb.mul(U.barkGain);
        const bl = look.lit(positionWorld, normalOf(), bx, { rough: 0.64, spec: 0.3, softVis: true });
        barkMat.colorNode = Fn(() => {
          If(barkGone().or(dissolved()), () => Discard());
          return vec4(bl.direct.add(bl.amb), 1);
        })();
        for (let p = 0; p < PARTS; p++) {
          const leaves = part(set.leafGeos[p] ?? null, leafMat, p),
            bark = part(set.barkGeos[p] ?? null, barkMat, p);
          set.partMeshes.push({ leaf: leaves, bark });
          for (const me of [leaves, bark]) if (me) (set.meshes.push(me), out.push(me));
        }
      }
    return out;
  };
  /** the trees the picture draws this frame (`far` ones lighter; tall ones, crowns from LOW of their own metres up,
   * without what is wholly below that but the trunk) */
  // (a part's sphere grows by this for what moves it: the crown's sway, leaves turning and the far copies' cards
  // growing about their hubs)
  const MARGIN = 1;
  const ball = new Sphere(),
    c = new Vector3();
  const show = (list: (Stand & { far?: boolean })[], view?: Frustum) => {
    groups.forEach((g, k) => {
      g.shown.forEach((set, key) => {
        const mine = list.filter((s) => s.kind === k && (s.far ? 1 : 0) + (s.lift / s.scale >= LOW + 0.5 ? 2 : 0) === key).slice(0, most);
        fill(set.data, mine);
        (set.inst.value as unknown as { needsUpdate: boolean }).needsUpdate = true;
        const { centres: C, radii: Rr } = g.parts;
        for (let p = 0; p < PARTS; p++) {
          let n = 0;
          for (let i = 0; i < mine.length; i++) {
            const s = mine[i];
            if (view) {
              const co = Math.cos(s.turn),
                si = Math.sin(s.turn);
              const x = C[p * 3],
                y = C[p * 3 + 1];
              c.set(s.x + s.scale * (co * x - si * y), s.y + s.scale * (si * x + co * y), s.scale * C[p * 3 + 2] + (s.lod ?? 0));
              ball.set(c, Rr[p] * s.scale + MARGIN);
              if (!view.intersectsSphere(ball)) continue;
            }
            set.idData[p * most + n++] = i;
          }
          const pm = set.partMeshes[p];
          if (!pm) continue;
          for (const me of [pm.leaf, pm.bark])
            if (me) {
              me.count = n;
              me.visible = n > 0;
            }
        }
        (set.ids.value as unknown as { needsUpdate: boolean }).needsUpdate = true;
      });
    });
  };
  return { U, leafParts, barkParts, meshes, stands, show };
}
