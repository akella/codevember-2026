/**
 * Makes the creatures' draw lists, off the main thread (see fur.ts, `see`).
 *
 * A creature's list is its level's list of hair stretches (sorted from the skin outwards) with what cannot be seen
 * from where the eye is left out, and the hairs beyond the share of them it draws. That is a run through a few hundred thousand stretches, three milliseconds or so,
 * and a creature that turns needs it again every few frames: here it holds up nothing.
 */
type Level = {
  sorted: Uint32Array;
  rank: Float32Array;
  where: Float32Array;
  /** (strips only) where each one ends */
  tips?: Float32Array;
  outerWords: Uint32Array;
  outerRank: Float32Array;
  outerWhere: Float32Array;
  outerTips?: Float32Array;
};

let levels: Level[] = [];
let usual = 0.04;
let scratch = new Uint32Array(0);

onmessage = (event: MessageEvent) => {
  const m = event.data;
  if (m.levels) {
    levels = m.levels;
    usual = m.reach * m.reach;
    scratch = new Uint32Array(Math.max(...levels.map((l) => l.sorted.length)));
    return;
  }
  const { id, level, share, e } = m as {
    id: number;
    level: number;
    share: number;
    e: [number, number, number];
    /** how far round the back this list reaches, if further than usual (a creature that is turning over) */
    reach?: number;
  };
  const reach = m.reach === undefined ? usual : m.reach * m.reach;
  const {
    sorted,
    rank,
    where,
    tips,
    outerWords,
    outerRank,
    outerWhere,
    outerTips,
  } = levels[level];
  /** How far from the line of sight through the body's middle a point is, squared. */
  const off = (a: Float32Array, k: number) => {
    const x = a[k];
    const y = a[k + 1];
    const z = a[k + 2];
    const depth = x * ex + y * ey + z * ez;
    return x * x + y * y + z * z - depth * depth;
  };
  const [ex, ey, ez] = e;
  // the near half's pass (or the only one): what faces the eye, a little of what is just round the back, and of
  // the far half what shows past the body's outline, unless the far half's pass will draw it
  let n = 0;
  for (let i = 0, k = 0; i < sorted.length; i++, k += 3) {
    // (hairs are in shuffled order: the first so many of each kind are the share that is drawn)
    if (rank[i] >= share) continue;
    const x = where[k];
    const y = where[k + 1];
    const z = where[k + 2];
    const depth = x * ex + y * ey + z * ez;
    const r2 = x * x + y * y + z * z;
    const d2 = depth * depth;
    if (
      depth > 0 ||
      d2 < reach * r2 ||
      ((r2 - d2 > 0.8 || (tips !== undefined && off(tips, k) > 0.8)) &&
        ((sorted[i] >>> 30) & 1) === 0)
    )
      scratch[n++] = sorted[i];
  }
  const near = scratch.slice(0, n);
  // the far half's pass: the outer part of the coat, from the outside in, where it shows past the outline
  n = 0;
  for (let i = 0, k = 0; i < outerWords.length; i++, k += 3) {
    if (outerRank[i] >= share) continue;
    const x = outerWhere[k];
    const y = outerWhere[k + 1];
    const z = outerWhere[k + 2];
    const depth = x * ex + y * ey + z * ez;
    const r2 = x * x + y * y + z * z;
    const d2 = depth * depth;
    if (
      (depth < 0 || d2 < reach * r2) &&
      (r2 - d2 > 0.56 || (outerTips !== undefined && off(outerTips, k) > 0.56))
    )
      scratch[n++] = outerWords[i];
  }
  const far = scratch.slice(0, n);
  (postMessage as (m: unknown, t: Transferable[]) => void)(
    { id, level, share, e, near, far },
    [near.buffer, far.buffer],
  );
};
