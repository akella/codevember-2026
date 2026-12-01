// The spiral garden of helix.html, in ink-studio (github.com/siliconjungle/shapeshift-labs-ink-studio): pixel-art
// gaussian splats baked from distance fields. A thick helicoid ramp (Y up, downstream = increasing angle = lower) planted
// with trees, foliage blobs and grass; a lava wave runs down it, burns what it reaches to soot and leaves black crust,
// which moss and grass take back, then bushes and trees.
//
// The loop: everything is a function of the AGE a = F - angle of a splat (F = the front's angle, one turn a loop). The
// helicoid is screw symmetric, so with content that repeats every turn, F = 2 pi looks exactly like F = 0 one turn lower.
// Grass blades and splat jitter are random, so three turns are baked (the middle one gets the shadows of the turns round
// it), only the middle turn's splats are kept and copied a turn up and down: the content repeats exactly.
//   node ~/tools/ink-studio/cli/ink-studio.js render ink/helix.js --t 6 --colored --out x.png
// (ink/helix-free-fire.js is the first test: the toolkit's own voxel fire, spreading freely)
module.exports = ({ makeBuilder, makeSculpt, KIT }) => ({
  id: 'helix',
  name: 'Spiral garden',
  seed: 3,
  build(seed) {
    const K = KIT;
    const PERIOD = 48; // s for one turn of the front
    // the view (as helix.html's iso camera): from isoA ahead of the front, el down, looking at a point on the ramp
    // the planting's look (HELIX_LOOK='{"calm":0}' for the first, busy one): calm = few big clumps on a quiet lawn
    const LK = Object.assign({ ground: [3, 4, 5], outline: 0.06, sun: [0.6, 0.6, 0.5], amb: 0.1, sky: 0.16, el: 0.48, calm: 1, clumps: 7, bushes: [2, 3], loose: 6, blades: 0, dist: 16, treeH: [3.8, 5.2], spread: 2.1, cr: 1.15, bushS: [0.7, 1.05] }, JSON.parse((typeof process !== 'undefined' && process.env.HELIX_LOOK) || '{}'));
    if (!LK.calm) Object.assign(LK, { clumps: 11, bushes: [5, 5], loose: 18, blades: 1, dist: 24, treeH: [2.6, 4.4], spread: 1.5, cr: 0.8, bushS: [0.35, 0.75] });
    const VIEW = { isoA: 0.35, el: LK.el, dist: LK.dist, atR: 6.5, atA: -0.25, atH: 0.5 };
    const TAU = Math.PI * 2;
    const R0 = 3,
      R1 = 10,
      P = 10,
      TH = 1.4,
      CH = [0.12, 0.88]; // the lava's channel across the ramp (0 inner edge, 1 outer)
    // palette: 0 night, 1-6 soil and grass, 7-9 leaf, 10-11 bark, 12-15 flame, 16-17 soot, 18-19 ash, 20-23 moss and
    // rock, 24-25 lava crust
    const HEX = [
      0x07080b, 0x1a1410, 0x3a2a1c, 0x5c452c, 0x4a5a24, 0x6f8a30, 0x9fb54a, 0x1f4a24, 0x3c7a34, 0x66a640, 0x2a1c14,
      0x4a3222, 0xfff3a0, 0xffc040, 0xff7a2a, 0xc8321e, 0x0e0c0c, 0x1c1818, 0x4a4648, 0x767072, 0x24402a, 0x3a5e34,
      0x3a3632, 0x5a544c, 0x120a08, 0x8a1a0c
    ];
    const RGB = HEX.map(h => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]);
    const B = makeBuilder(seed, HEX);
    const S = K.sculpt(makeSculpt(B)),
      cap = K.light.capture(B, S);
    S.sun = B.norm(LK.sun);
    S.res = 0.12;
    S.amb = LK.amb;
    S.sky = LK.sky;
    const topAt = a => (-P * a) / TAU;
    const bumpAt = (r, a) => 0.12 * Math.sin(5 * a + 0.9 * r) + 0.06 * Math.sin(11 * a - 1.7 * r);
    const groundAt = (r, a) => topAt(a) + bumpAt(r, a);
    const unwrapY = (x, y, z) => {
      const a0 = Math.atan2(z, x);
      return a0 + Math.round(((-y * TAU) / P - a0) / TAU) * TAU;
    };
    const at = (r, a) => [r * Math.cos(a), groundAt(r, a), r * Math.sin(a)];

    // ---- the ramp and the lava sheet, three turns, in bounded sectors (each form is sampled on at most 3M grid points)
    const A0 = -TAU,
      A1 = 2 * TAU,
      NSEC = 27;
    const ramp = (x, y, z) => {
      const r = Math.hypot(x, z),
        a = unwrapY(x, y, z),
        t = groundAt(r, a);
      const slope = 1 / Math.sqrt(1 + (P / (TAU * Math.max(r, 0.5))) ** 2);
      return Math.max(Math.max(y - t, t - TH - y) * slope, Math.max(R0 - r, r - R1));
    };
    const LT = 0.07;
    const sheet = (x, y, z) => {
      const r = Math.hypot(x, z),
        u = (r - R0) / (R1 - R0),
        g = groundAt(r, unwrapY(x, y, z));
      return Math.max(y - (g + LT), g - 0.02 - y, Math.max(CH[0] - u, u - CH[1]) * (R1 - R0));
    };
    const sector = (a0, a1, lo, hi) => {
      const mn = [1e9, 1e9, 1e9],
        mx = [-1e9, -1e9, -1e9];
      for (let i = 0; i <= 12; i++)
        for (const r of [R0 - 0.3, R1 + 0.3]) {
          const a = a0 + ((a1 - a0) * i) / 12,
            q = [r * Math.cos(a), topAt(a), r * Math.sin(a)];
          for (let c = 0; c < 3; c++) (mn[c] = Math.min(mn[c], q[c])), (mx[c] = Math.max(mx[c], q[c]));
        }
      mn[1] -= lo;
      mx[1] += hi;
      return { min: mn, max: mx };
    };
    const clip = (a0, a1, f) => (x, y, z) => {
      let a = Math.atan2(z, x);
      a += Math.round(((a0 + a1) / 2 - a) / TAU) * TAU;
      return Math.max(f(x, y, z), Math.max(a0 - a, a - a1) * Math.max(Math.hypot(x, z), R0));
    };
    const MOSS = { r: LK.blades ? [20, 21, 4, 5] : LK.ground, ...(LK.blades ? { blade: { h: 0.22, w: 0.035 } } : {}), rf: (x, y, z) => (y < topAt(unwrapY(x, y, z)) - 0.25 ? [22, 23, 18, 19] : null) };
    const LAVA = { r: [24, 24, 25, 16], em: true };
    for (let k = 0; k < NSEC; k++) {
      const a0 = A0 + ((A1 - A0) * k) / NSEC,
        a1 = A0 + ((A1 - A0) * (k + 1)) / NSEC;
      S.implicitForm({ bounds: sector(a0, a1, TH + 0.4, 0.4), sd: clip(a0, a1, ramp) }, MOSS, { res: 0.13, maxWork: 160000000 });
      S.implicitForm({ bounds: sector(a0, a1, 0.4, 0.5), sd: clip(a0, a1, sheet) }, LAVA, { res: 0.1, cell: 0.09 });
    }

    // ---- the planting: one turn of clumps (a tree, foliage blobs round it, loose blobs between), the same every turn
    const BARK = { r: [10, 10, 11, 3] },
      LEAF = { r: [7, 7, 8, 9], leaf: {} };
    const plants = [];
    {
      let sd = 12345;
      const rnd = () => ((sd = (sd * 16807) % 2147483647) - 1) / 2147483646;
      const U = (a, b) => a + (b - a) * rnd();
      const NC = LK.clumps;
      for (let c = 0; c < NC; c++) {
        const a = ((c + U(0.15, 0.85)) / NC) * TAU,
          r = U(R0 + 1.5, R1 - 1.5);
        if (rnd() < (LK.calm ? 0.9 : 0.75)) plants.push({ a, r, kind: 0, h: U(...LK.treeH), delay: U(2.6, 3.4), dur: 0.9 });
        const nb = Math.round(U(LK.bushes[0], LK.bushes[1] + 0.49));
        for (let j = 0; j < nb; j++) {
          const r2 = r + U(-1.5, 1.5),
            a2 = a + U(-1.4, 1.4) / r;
          if (r2 > R0 + 0.5 && r2 < R1 - 0.5) plants.push({ a: a2, r: r2, kind: 1, s: U(...LK.bushS), delay: U(1.3, 2.2), dur: 0.5 });
        }
      }
      for (let i = 0; i < LK.loose; i++) plants.push({ a: U(0, TAU), r: U(R0 + 0.6, R1 - 0.6), kind: 1, s: U(0.3, 0.55), delay: U(1.1, 1.8), dur: 0.4 });
    }
    for (const turn of [-1, 0, 1])
      for (const p of plants) {
        const [x, y, z] = at(p.r, p.a + turn * TAU);
        if (p.kind === 0)
          S.tree(x, y - 0.1, z, { h: p.h, r: 0.14, lean: [0.08 * Math.sin(p.a * 7), 0.06 * Math.cos(p.a * 5)], nb: 4, spread: LK.spread, cr: LK.cr, cl: 3, bark: BARK, leaf: LEAF, roots: 0, lres: 0.15 });
        else S.rock([x, y + p.s * 0.45, z], p.s, LEAF, { res: 0.13 });
      }
    S.bake();
    const NPOOL = 1200;
    const pool = K.pool(B, NPOOL);
    const W = B.finish({
      cam: { target: [6.5, 0.5, 0], dist: 40, pitch: 0.62, yaw: 0.9, sway: 0, ortho: true },
      detail: 11.5,
      palName: 'Spiral garden',
      dither: 0.25,
      ...(LK.outline ? { outline: { c: 0, edge: LK.outline } } : {}),
      radius: 18
    });

    // ---- what every baked splat is: ground / blade / lava / plant, its angle (unwrapped) and, for plants, which one
    const D0 = W.data,
      M0 = W.renderMetadata,
      N0 = W.count,
      NB = pool.first; // the pool's splats come last
    const lavaId = (() => {
      // the lava sheet's material: the emissive forms were added second in every sector, so it is the material whose splats
      // sit within the sheet's thickness above the ground
      const n = new Map(),
        tot = new Map();
      for (let i = 0; i < NB; i++) {
        const o = i * 16,
          r = Math.hypot(D0[o], D0[o + 2]),
          ab = D0[o + 1] - groundAt(r, unwrapY(D0[o], D0[o + 1], D0[o + 2])),
          m = M0.materialIds[i];
        tot.set(m, (tot.get(m) || 0) + 1);
        if (ab > 0.02 && ab < LT + 0.03) n.set(m, (n.get(m) || 0) + 1);
      }
      let best = -1,
        sh = 0;
      for (const [m, c] of n) if (c / tot.get(m) > sh) (sh = c / tot.get(m)), (best = m);
      return best;
    })();
    const plantOf = new Int32Array(NB).fill(-1),
      angleOf = new Float32Array(NB),
      kindOf = new Uint8Array(NB);
    {
      const cell = 1.0,
        grid = new Map(),
        key = (gx, gz) => gx * 100003 + gz;
      plants.forEach((p, pi) => {
        for (const turn of [-1, 0, 1]) {
          const [x, , z] = at(p.r, p.a + turn * TAU),
            reach = p.kind === 0 ? 2.4 : p.s * 1.35;
          for (let gx = Math.floor((x - reach) / cell); gx <= Math.floor((x + reach) / cell); gx++)
            for (let gz = Math.floor((z - reach) / cell); gz <= Math.floor((z + reach) / cell); gz++) {
              const k = key(gx, gz);
              if (!grid.has(k)) grid.set(k, []);
              grid.get(k).push([pi, turn, x, z, reach, groundAt(p.r, p.a + turn * TAU)]);
            }
        }
      });
      for (let i = 0; i < NB; i++) {
        const o = i * 16,
          x = D0[o],
          y = D0[o + 1],
          z = D0[o + 2];
        const r = Math.hypot(x, z),
          aw = unwrapY(x, y, z),
          above = y - groundAt(r, aw);
        if (M0.materialIds[i] === lavaId) {
          kindOf[i] = 2;
          angleOf[i] = aw;
          continue;
        }
        let best = -1,
          bd = 1e9,
          bt = 0;
        if (above > 0.12)
          for (const [pi, turn, px, pz, reach, gy] of grid.get(key(Math.floor(x / cell), Math.floor(z / cell))) || []) {
            const d = Math.hypot(x - px, z - pz);
            if (d < reach && d < bd && y > gy - 0.3 && y < gy + 6) (bd = d), (best = pi), (bt = turn);
          }
        if (best >= 0) {
          kindOf[i] = 3;
          plantOf[i] = best;
          angleOf[i] = plants[best].a + bt * TAU;
        } else {
          kindOf[i] = above > 0.03 ? 1 : 0;
          angleOf[i] = aw;
        }
      }
    }

    // ---- keep the middle turn, copied a turn up and down; the pool stays where it is (its splats are lent by index)
    const keep = [];
    for (let i = 0; i < NB; i++) if (angleOf[i] >= 0 && angleOf[i] < TAU) keep.push(i);
    const COPIES = [-1, 0, 1, 2],
      NK = keep.length,
      NC = NK * COPIES.length,
      N = NC + NPOOL;
    const slot = j => (j < NB ? j : j + NPOOL); // copy j's row: around the pool's rows NB .. NB + NPOOL
    const D = new Float32Array(N * 16),
      nrm = new Float32Array(N * 3),
      oid = new Uint32Array(N),
      mid = new Uint32Array(N);
    const sAngle = new Float32Array(N),
      sKind = new Uint8Array(N).fill(9),
      sPlant = new Int32Array(N).fill(-1),
      sU = new Float32Array(N);
    COPIES.forEach((c, ci) => {
      for (let k = 0; k < NK; k++) {
        const i = keep[k],
          j = slot(ci * NK + k);
        D.set(D0.subarray(i * 16, i * 16 + 16), j * 16);
        D[j * 16 + 1] -= c * P;
        nrm.set(M0.normals.subarray(i * 3, i * 3 + 3), j * 3);
        oid[j] = M0.objectIds[i];
        mid[j] = M0.materialIds[i];
        sAngle[j] = angleOf[i] + c * TAU;
        sKind[j] = kindOf[i];
        sPlant[j] = plantOf[i];
        sU[j] = (Math.hypot(D0[i * 16], D0[i * 16 + 2]) - R0) / (R1 - R0);
      }
    });
    for (let i = NB; i < N0; i++) {
      D.set(D0.subarray(i * 16, i * 16 + 16), i * 16);
      nrm.set(M0.normals.subarray(i * 3, i * 3 + 3), i * 3);
      oid[i] = M0.objectIds[i];
      mid[i] = M0.materialIds[i];
    }
    W.data = D;
    W.count = N;
    W.renderMetadata = Object.assign({}, M0, { normals: nrm, objectIds: oid, materialIds: mid });

    // ---- the life of every splat, from its age
    const smooth = (a, b, x) => {
      const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
      return t * t * (3 - 2 * t);
    };
    const hash = i => {
      let h = Math.imul(i | 0, 2654435761) >>> 0;
      h ^= h >>> 15;
      h = Math.imul(h, 2246822507) >>> 0;
      return (h >>> 8) / 16777216;
    };
    const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const HOT = [RGB[24], RGB[25], RGB[15], RGB[14], RGB[13], RGB[12]];
    const lavaRamp = h => {
      const x = Math.min(Math.max(h, 0), 0.999) * (HOT.length - 1),
        i = Math.floor(x);
      return lerp3(HOT[i], HOT[i + 1], x - i);
    };
    let F = 0,
      tau = 0,
      frame = 0,
      flick = 0;
    // the front's lobes push and fall back, a whole number of times a loop
    const lobe = u => 0.05 * Math.sin(9 * u + TAU * 3 * tau + 0.7) + 0.03 * Math.sin(23 * u - TAU * 5 * tau + 2);
    const headAt = (u, ae) => 0.55 * Math.exp(-(((ae - 0.07) / 0.1) ** 2)) * (1 + 0.15 * Math.sin(TAU * 4 * tau + 3 * u)) + 0.18 * smooth(0, 0.05, ae) * (1 - smooth(0.2, 1.2, ae));
    const moss = (i, a) => smooth(2.2, 3.4, a + 0.8 * (hash(i * 7 + 3) - 0.5)); // the ramp's moss taking the crust back
    const st = K.stage(W);
    const base = st.base;
    const lastBin = new Int16Array(N).fill(-32000);
    const life = {
      update(dt, t) {
        tau = (((t / PERIOD) % 1) + 1) % 1;
        if (process.env.HELIX_LOG) console.error('update t', t.toFixed(4), 'dt', dt.toFixed(4), 'frame', frame);
        F = tau * TAU;
        frame++;
        flick = Math.floor(tau * PERIOD * 12); // flame flicker at 12 a second, on the loop's clock
        // the camera rides the front: its target turns with F and sinks a turn a loop (screw motion)
        // (the toolkit's eye sits at azimuth (sin yaw, cos yaw) in x, z: looking from angle th is yaw = pi/2 - th)
        const ta = F + VIEW.atA;
        W.cam.target = [VIEW.atR * Math.cos(ta), groundAt(VIEW.atR, ta) + VIEW.atH, VIEW.atR * Math.sin(ta)];
        W.cam.yaw = Math.PI / 2 - (F + VIEW.isoA);
        W.cam.pitch = VIEW.el;
        W.cam.dist = VIEW.dist;
        for (let i = 0; i < N; i++) {
          const k = sKind[i];
          if (k === 9) continue;
          const a = F - sAngle[i],
            ae = k === 2 ? a + lobe(sU[i]) : a;
          const hot = k === 2 ? ae > -0.05 && ae < 0.7 : k === 3 && ae > -0.02 && ae < 0.4;
          const bin = ae < -0.1 ? -31000 : ae > 4 ? 31000 : Math.round(ae * 60);
          if (!hot && bin === lastBin[i]) continue;
          lastBin[i] = bin;
          st.repaint(i);
          const o = i * 16;
          if (k === 2) {
            D[o + 1] = base[o + 1] + (ae > 0 ? headAt(sU[i], ae) : 0);
            st.touch(i);
          } else if (k === 3) {
            const p = plants[sPlant[i]];
            let s = 1,
              sink = 0;
            if (a > 0 && a < 0.35) sink = smooth(0.05, 0.35, a);
            else if (a >= 0.35) {
              const x = Math.min(Math.max((a - p.delay) / p.dur, 0), 1),
                c1 = 1.70158;
              s = x <= 0 ? 0.001 : 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2; // grows back with a little overshoot
            }
            const pa = sAngle[i],
              b = [p.r * Math.cos(pa), groundAt(p.r, pa), p.r * Math.sin(pa)],
              ss = Math.max(s, 0.001) * (1 - 0.5 * sink);
            for (let c = 0; c < 3; c++) D[o + c] = b[c] + (base[o + c] - b[c]) * ss - (c === 1 ? sink * 0.5 : 0);
            for (const c of [4, 5, 6, 8, 9, 10]) D[o + c] = base[o + c] * ss * ss;
            st.touch(i);
          }
        }
      },
      paint(i, c) {
        const k = sKind[i];
        if (k === 9) return;
        const a = F - sAngle[i];
        if (k === 2) {
          const ae = a + lobe(sU[i]);
          if (ae < 0 || moss(i, ae) > 0.5) return void (c[3] = 0); // ahead of the front, or the moss has it again
          // incandescent at the head, the crust closing behind it with cracks glowing a while, then black
          const n = hash(i);
          const heat = Math.exp(-ae / 0.12) * (0.85 + 0.3 * n) + (n > 0.82 ? 0.55 * Math.exp(-ae / 0.5) : 0);
          const col = heat > 0.04 ? lavaRamp(heat) : lerp3(RGB[24], RGB[16], n);
          c[0] = col[0];
          c[1] = col[1];
          c[2] = col[2];
          return;
        }
        if (k === 0 || k === 1) {
          const u = sU[i];
          if (u < CH[0] - 0.01 || u > CH[1] + 0.01) {
            // the banks: scorched near the front for a while
            const sc = smooth(0, 0.1, a) * (1 - smooth(0.8, 2.0, a)) * 0.85;
            for (let j = 0; j < 3; j++) c[j] += (RGB[16][j] - c[j]) * sc;
            return;
          }
          // under the lava: gone until the moss creeps back; the blades come back a little later
          if (a > 0 && (moss(i, a) < 0.5 || (k === 1 && a < 2.7 + 0.6 * hash(i)))) c[3] = 0;
          return;
        }
        // a plant: flame colours flickering, then soot, gone when sunk; hidden until it grows back
        if (a > 0 && a < 0.14) {
          const fl = lavaRamp(0.55 + 0.45 * hash(i + flick * 131)),
            t = smooth(0, 0.06, a);
          for (let j = 0; j < 3; j++) c[j] += (fl[j] - c[j]) * t;
        } else if (a >= 0.14 && a < 0.35) {
          const s = RGB[hash(i) > 0.5 ? 17 : 16];
          c[0] = s[0];
          c[1] = s[1];
          c[2] = s[2];
          if (a > 0.3) c[3] = 0;
        } else if (a >= 0.35 && a < plants[sPlant[i]].delay) c[3] = 0;
      }
    };
    st.add(life);
    // embers and smoke on the pool's splats, each on its own cycle (a whole number of cycles a loop): born near the head
    // of the lava at the front's position at its birth, rising and drifting, embers bright and small, smoke grey and big
    const LIFE = 2,
      NCYC = Math.round(PERIOD / LIFE);
    st.add({
      update(dt, t) {
        const tt = ((t % PERIOD) + PERIOD) % PERIOD;
        for (let j = 0; j < NPOOL; j++) {
          const off = hash(j * 13 + 5) * LIFE,
            n = Math.floor((tt - off) / LIFE),
            age = (tt - off) / LIFE - n,
            nn = ((n % NCYC) + NCYC) % NCYC;
          const h1 = hash(j * 7919 + nn * 104729),
            h2 = hash(j * 31 + nn * 7),
            h3 = hash(j * 17 + nn * 3);
          const Fb = TAU * (((nn * LIFE + off) / PERIOD) % 1);
          const smoke = false; // (big grey pool splats came out as black holes: later)
          const life = smoke ? 1 : 0.6 + 0.4 * h2;
          const q = at(R0 + (R1 - R0) * (CH[0] + (CH[1] - CH[0]) * h1), Fb - 0.03 - 0.1 * h2);
          const up = age * (smoke ? 3.2 : 4.2),
            sway = Math.sin(age * 6 + j) * 0.25;
          const x = q[0] + sway + age * 0.6,
            y = q[1] + 0.4 + up,
            z = q[2] + Math.cos(age * 5 + j) * 0.25;
          const alpha = age < life ? (smoke ? 0.7 * (1 - age) : 1) : 0;
          const col = smoke ? B.P[age < 0.3 ? 19 : 18] : B.P[12 + Math.min(3, Math.floor(age * 4 + h2))];
          pool.put(st, NB + j, x, y, z, smoke ? 0.12 + 0.35 * age : 0.045, col, alpha);
        }
      }
    });
    // a warm light at the head of the lava
    const lamp = { p: [0, 0, 0], r: 7, s: 1.4 };
    st.add({
      update() {
        const q = at(6.5, F - 0.05);
        lamp.p = [q[0], q[1] + 1.2, q[2]];
      }
    });
    st.add(K.light.system(st, cap, [lamp]));
    return W;
  }
});
