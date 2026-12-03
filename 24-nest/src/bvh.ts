// A box tree for shadow rays, built on the CPU and walked on the GPU without a stack.
//
// The nodes are laid out parents first (a node, its whole left side, its whole right side), and every node knows
// where to go when a ray misses it: the node after its own subtree. So a walk is one loop: hit a node and it is
// inner, go to the next one in the list; hit a leaf, test what is in it, then go to its miss; miss, go to the miss.
// Shadow rays stop at the first thing they find, so the order the children come in matters little.
//
// A node is two vec4: (low corner, miss) and (high corner, what is in it): -1 for an inner node, otherwise
// first * 16 + count * 2 + kind for a leaf of `count` things of one kind starting at `first` (after its things are
// put in the tree's order).

export type Tree = { nodes: Float32Array; count: number; order: Uint32Array };

const BINS = 12;

/** boxes `lo`, `hi` (three numbers a thing); `kind` marks its leaves: one for all, or each thing's own. A leaf holds
 * things of one kind; `first` counts among the things of its kind, in the tree's order. */
export function buildTree(lo: Float32Array, hi: Float32Array, kind: number | Uint8Array, most = 4): Tree {
  const n = lo.length / 3;
  const kindOf = (i: number) => (typeof kind === "number" ? kind : kind[i]);
  const leaves: number[] = []; // node, start, count
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const mid = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) mid[i] = (lo[i] + hi[i]) * 0.5;
  const nodes = new Float32Array(Math.max(2 * n, 1) * 8);
  let count = 0;
  const bn = new Uint32Array(BINS),
    blo = new Float64Array(BINS * 3),
    bhi = new Float64Array(BINS * 3),
    left = new Float64Array(BINS);
  const area = (a: Float64Array | number[], b: Float64Array | number[], o = 0) => {
    const x = b[o] - a[o],
      y = b[o + 1] - a[o + 1],
      z = b[o + 2] - a[o + 2];
    return x * y + y * z + z * x;
  };

  const build = (a: number, b: number) => {
    const me = count++;
    const l = [Infinity, Infinity, Infinity],
      h = [-Infinity, -Infinity, -Infinity],
      cl = [Infinity, Infinity, Infinity],
      ch = [-Infinity, -Infinity, -Infinity];
    for (let k = a; k < b; k++) {
      const i = order[k] * 3;
      for (let c = 0; c < 3; c++) {
        if (lo[i + c] < l[c]) l[c] = lo[i + c];
        if (hi[i + c] > h[c]) h[c] = hi[i + c];
        if (mid[i + c] < cl[c]) cl[c] = mid[i + c];
        if (mid[i + c] > ch[c]) ch[c] = mid[i + c];
      }
    }
    nodes.set([l[0], l[1], l[2], 0, h[0], h[1], h[2], -1], me * 8);
    const m = b - a;
    let mixed = false;
    for (let k = a + 1; k < b && !mixed; k++) mixed = kindOf(order[k]) !== kindOf(order[a]);
    if (m <= most && !mixed) {
      leaves.push(me, a, m);
      nodes[me * 8 + 3] = count;
      return;
    }
    if (m <= most) {
      // few, of both kinds: the first kind to the left
      let at = a;
      for (let k = a; k < b; k++)
        if (kindOf(order[k]) === 0) {
          const t = order[at];
          order[at++] = order[k];
          order[k] = t;
        }
      build(a, at);
      build(at, b);
      nodes[me * 8 + 3] = count;
      return;
    }
    // the cheapest of BINS - 1 cuts along each axis, by surface area
    let axis = -1,
      cut = 0,
      best = Infinity;
    for (let c = 0; c < 3; c++) {
      const ext = ch[c] - cl[c];
      if (ext < 1e-9) continue;
      bn.fill(0);
      blo.fill(Infinity);
      bhi.fill(-Infinity);
      const k = (BINS * 0.9999) / ext;
      for (let j = a; j < b; j++) {
        const i = order[j] * 3;
        const s = Math.floor((mid[i + c] - cl[c]) * k);
        bn[s]++;
        for (let e = 0; e < 3; e++) {
          if (lo[i + e] < blo[s * 3 + e]) blo[s * 3 + e] = lo[i + e];
          if (hi[i + e] > bhi[s * 3 + e]) bhi[s * 3 + e] = hi[i + e];
        }
      }
      const al = [Infinity, Infinity, Infinity],
        ah = [-Infinity, -Infinity, -Infinity];
      let nl = 0;
      for (let s = 0; s < BINS - 1; s++) {
        nl += bn[s];
        for (let e = 0; e < 3; e++) {
          al[e] = Math.min(al[e], blo[s * 3 + e]);
          ah[e] = Math.max(ah[e], bhi[s * 3 + e]);
        }
        left[s] = nl ? nl * area(al, ah) : 0;
      }
      al.fill(Infinity);
      ah.fill(-Infinity);
      let nr = 0;
      for (let s = BINS - 1; s > 0; s--) {
        nr += bn[s];
        for (let e = 0; e < 3; e++) {
          al[e] = Math.min(al[e], blo[s * 3 + e]);
          ah[e] = Math.max(ah[e], bhi[s * 3 + e]);
        }
        if (!nr || nr === m) continue;
        const cost = left[s - 1] + nr * area(al, ah);
        if (cost < best) (best = cost), (axis = c), (cut = s);
      }
    }
    let at = a;
    if (axis >= 0) {
      const k = (BINS * 0.9999) / (ch[axis] - cl[axis]);
      let j = b - 1;
      while (at <= j) {
        if (Math.floor((mid[order[at] * 3 + axis] - cl[axis]) * k) < cut) at++;
        else {
          const t = order[at];
          order[at] = order[j];
          order[j--] = t;
        }
      }
    }
    if (at === a || at === b) at = (a + b) >> 1;
    build(a, at);
    build(at, b);
    nodes[me * 8 + 3] = count;
  };
  if (n) build(0, n);
  // where each leaf's things start among their own kind's
  const rank = new Uint32Array(n),
    seen = [0, 0];
  for (let k = 0; k < n; k++) rank[k] = seen[kindOf(order[k])]++;
  for (let l = 0; l < leaves.length; l += 3) {
    const [me, a, m] = [leaves[l], leaves[l + 1], leaves[l + 2]];
    nodes[me * 8 + 7] = rank[a] * 16 + m * 2 + kindOf(order[a]);
  }
  return { nodes: nodes.subarray(0, count * 8), count, order };
}
