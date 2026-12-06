// A tile of blue noise, by void and cluster (Ulichney, 1993): every cell's rank in the order in which a dither would
// turn the cells on, each new one put in the emptiest place left. Cut at any level it is an even scatter with no
// clumps and no pattern, and it tiles. Used for where each ray of the clouds starts within its first step: the grain
// that leaves is then fine and even, which the eye (and an average over frames) takes far better than white noise.
export function blueNoise(n = 64, seed = 7): Float32Array {
  const N = n * n;
  const sigma = 1.9;
  // (how much a cell that is on weighs on each other, over the tile's edges)
  const K = new Float32Array(N);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = Math.min(x, n - x);
      const dy = Math.min(y, n - y);
      K[y * n + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
  const E = new Float32Array(N);
  const on = new Uint8Array(N);
  const put = (i: number, s: number) => {
    const ix = i % n;
    const iy = (i / n) | 0;
    for (let y = 0; y < n; y++) {
      const ky = ((y - iy + n) % n) * n;
      const row = y * n;
      for (let x = 0; x < n; x++) E[row + x] += s * K[ky + ((x - ix + n) % n)];
    }
    on[i] = s > 0 ? 1 : 0;
  };
  const pick = (among: number, most: boolean) => {
    let best = -1;
    let v = most ? -Infinity : Infinity;
    for (let i = 0; i < N; i++) if (on[i] === among && (most ? E[i] > v : E[i] < v)) ((v = E[i]), (best = i));
    return best;
  };
  let s = seed * 7919 + 13;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  // a tenth of the cells on at random, then evened out: the one in the tightest clump moved to the emptiest place
  const ones = (N / 10) | 0;
  for (let c = 0; c < ones; ) {
    const i = (rnd() * N) | 0;
    if (!on[i]) (put(i, 1), c++);
  }
  for (let k = 0; k < N; k++) {
    const a = pick(1, true);
    put(a, -1);
    const b = pick(0, false);
    put(b, 1);
    if (a === b) break;
  }
  const rank = new Float32Array(N);
  const [E0, on0] = [E.slice(), on.slice()];
  // those: ranked from the last of them down, each time taking out the one in the tightest clump
  for (let k = ones - 1; k >= 0; k--) {
    const a = pick(1, true);
    put(a, -1);
    rank[a] = k;
  }
  E.set(E0);
  on.set(on0);
  // the rest: each put in the emptiest place left
  for (let k = ones; k < N; k++) {
    const b = pick(0, false);
    put(b, 1);
    rank[b] = k;
  }
  return rank.map((r) => (r + 0.5) / N);
}
