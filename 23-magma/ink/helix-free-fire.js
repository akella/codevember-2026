// The spiral garden of helix.html, in ink-studio (github.com/siliconjungle/shapeshift-labs-ink-studio): pixel-art
// gaussian splats baked from distance fields. A thick helicoid ramp (Y up) planted with trees, foliage blobs and grass;
// a lava tongue on it and the toolkit's voxel fire lit along the front, burning to soot and ash and growing back as
// shoots (`heal`). First test: one still.
//   node ~/tools/ink-studio/cli/ink-studio.js render ink/helix.js --t 6 --colored --ortho --out x.png
module.exports = ({ makeBuilder, makeSculpt, KIT }) => ({
  id: 'helix',
  name: 'Spiral garden',
  seed: 3,
  build(seed) {
    const K = KIT;
    // 0 night, 1-6 soil and dry grass, 7-9 leaf, 10-11 bark, 12-15 flame, 16-17 soot, 18-19 ash, 20-23 moss and rock,
    // 24-27 lava (dark crust to white hot)
    const B = makeBuilder(seed, [
      0x07080b, 0x1a1410, 0x3a2a1c, 0x5c452c, 0x4a5a24, 0x6f8a30, 0x9fb54a, 0x1f4a24, 0x3c7a34, 0x66a640, 0x2a1c14,
      0x4a3222, 0xfff3a0, 0xffc040, 0xff7a2a, 0xc8321e, 0x0e0c0c, 0x1c1818, 0x4a4648, 0x767072, 0x24402a, 0x3a5e34,
      0x3a3632, 0x5a544c, 0x180808, 0x8a1a0c, 0xe8501a, 0xffd060
    ]);
    const { rr } = B,
      S = K.sculpt(makeSculpt(B)),
      cap = K.light.capture(B, S);
    S.sun = B.norm([-0.4, 0.75, 0.55]);
    S.res = 0.12;
    S.amb = 0.16;
    S.sky = 0.26;
    const R0 = 3,
      R1 = 10,
      P = 10,
      TH = 1.4,
      TURNS = [-0.7, 0.9]; // the stretch of ramp built: turns below and above the front (front at angle 0, y 0)
    const TAU = Math.PI * 2;
    // the ramp's top at angle a (unwrapped), and the nearest turn's top for a point
    const topAt = a => (-P * a) / TAU;
    const unwrap = (x, y, z) => {
      const a0 = Math.atan2(z, x);
      // the turn whose top is nearest above-or-at y
      const k = Math.round((-y * TAU) / P / TAU - a0 / TAU);
      return a0 + k * TAU;
    };
    const ramp = (x, y, z) => {
      const r = Math.hypot(x, z);
      const a = unwrap(x, y, z);
      const t = topAt(a);
      const slope = 1 / Math.sqrt(1 + (P / (TAU * Math.max(r, 0.5))) ** 2);
      const bump = 0.12 * Math.sin(5 * a + 0.9 * r) + 0.06 * Math.sin(11 * a - 1.7 * r);
      const vert = Math.max(y - (t + bump), t - TH - y) * slope;
      const rad = Math.max(R0 - r, r - R1);
      const ends = Math.max(topAt(TURNS[1] * TAU) - TH - 0.5 - y, y - topAt(TURNS[0] * TAU) - 0.5);
      return Math.max(vert, rad, ends);
    };
    const yLo = topAt(TURNS[1] * TAU) - TH - 1,
      yHi = topAt(TURNS[0] * TAU) + 1;
    const MOSS = { r: [20, 21, 4, 5], blade: { h: 0.22, w: 0.035 } },
      ROCK = { r: [22, 23, 18, 19] };
    // the ramp in sectors along the spiral: the toolkit samples each form on a bounded grid (3M samples at most)
    const NSEC = 14;
    for (let k = 0; k < NSEC; k++) {
      const a0 = TURNS[0] * TAU + ((TURNS[1] - TURNS[0]) * TAU * k) / NSEC,
        a1 = TURNS[0] * TAU + ((TURNS[1] - TURNS[0]) * TAU * (k + 1)) / NSEC;
      const mn = [1e9, 1e9, 1e9],
        mx = [-1e9, -1e9, -1e9];
      for (let i = 0; i <= 12; i++)
        for (const r of [R0 - 0.3, R1 + 0.3]) {
          const a = a0 + ((a1 - a0) * i) / 12,
            q = [r * Math.cos(a), topAt(a), r * Math.sin(a)];
          for (let c = 0; c < 3; c++) (mn[c] = Math.min(mn[c], q[c])), (mx[c] = Math.max(mx[c], q[c]));
        }
      mn[1] -= TH + 0.4;
      mx[1] += 0.4;
      // clip to this sector, so neighbouring sectors do not sample the same surface twice
      const sd = (x, y, z) => {
        let a = Math.atan2(z, x);
        const mid = (a0 + a1) / 2;
        a += Math.round((mid - a) / TAU) * TAU;
        const r = Math.hypot(x, z);
        const out = Math.max(a0 - a, a - a1) * Math.max(r, R0);
        return Math.max(ramp(x, y, z), out);
      };
      S.implicitForm(
        { bounds: { min: mn, max: mx }, sd },
        Object.assign({}, MOSS, { rf: (x, y, z) => (y < topAt(unwrap(x, y, z)) - 0.25 ? ROCK.r : null) }),
        { res: 0.13, maxWork: 160000000 }
      );
    }
    const groundAt = (r, a) => topAt(a) + 0.12 * Math.sin(5 * a + 0.9 * r) + 0.06 * Math.sin(11 * a - 1.7 * r);
    const at = (r, a) => [r * Math.cos(a), groundAt(r, a), r * Math.sin(a)];
    // the lava: a lobed tongue lying over the ramp behind the front (angle 0 .. -1.4 rad upstream), hot at its front
    const LAVA_A = 1.4;
    S.implicitForm(
      {
        bounds: { min: [R0 * Math.cos(LAVA_A + 0.2) - 1, topAt(0.3) - 1, -R1], max: [R1, topAt(-LAVA_A - 0.2) + 1.2, R1 * Math.sin(0.3) + 1] },
        sd: (x, y, z) => {
          const r = Math.hypot(x, z);
          let a = Math.atan2(z, x);
          if (a > 0.6) a -= TAU;
          const lobe = 0.06 * Math.sin(r * 2.3) + 0.04 * Math.sin(r * 5.1 + 1);
          const th = 0.35 * Math.min(1, (lobe - a) / 0.08);
          const g = groundAt(r, a);
          return Math.max(y - (g + Math.max(th, -1)), g - 0.3 - y, a - lobe, -LAVA_A - a, Math.max(R0 + 0.8 - r, r - R1 + 0.8));
        }
      },
      { r: [24, 25, 26, 27], em: true, rf: (x, y, z) => (Math.atan2(z, x) < -0.25 ? [24, 24, 25, 16] : null) },
      { res: 0.1, cell: 0.1 }
    );
    // trees and foliage on the ramp, ahead of the front and regrown behind it; clumps with moss between
    const BARK = { r: [10, 10, 11, 3] },
      LEAF = { r: [7, 7, 8, 9], leaf: {} };
    const rnd = K.rnd;
    for (let i = 0; i < 26; i++) {
      const a = rr(TURNS[0] * TAU + 0.3, TURNS[1] * TAU - 0.3);
      if (a < 0.15 && a > -LAVA_A) continue; // under the lava
      const r = rr(R0 + 1.2, R1 - 1.2);
      const [x, y, z] = at(r, a);
      if (rnd() < 0.45)
        S.tree(x, y - 0.1, z, { h: rr(2.6, 4.4), r: 0.14, lean: [rr(-0.15, 0.15), rr(-0.1, 0.1)], nb: 4, spread: 1.5, cr: 0.8, cl: 3, bark: BARK, leaf: LEAF, roots: 0, lres: 0.15 });
      for (let j = 0; j < 3; j++) {
        const rr_ = r + rr(-1.2, 1.2),
          aa = a + rr(-0.15, 0.15);
        if (rr_ < R0 + 0.4 || rr_ > R1 - 0.4) continue;
        const s = rr(0.35, 0.75);
        const [bx, by, bz] = at(rr_, aa);
        S.rock([bx, by + s * 0.45, bz], s, LEAF, { res: 0.13 });
      }
    }
    S.bake();
    const pool = K.pool(B, 900);
    const fc = at(6.5, 0);
    const W = B.finish({
      cam: { target: [fc[0], fc[1] + 0.5, fc[2]], dist: 34, pitch: 0.55, yaw: 0.9, sway: 0 },
      detail: 11.5,
      palName: 'Spiral garden',
      dither: 0.25,
      radius: 16
    });
    const st = K.stage(W);
    const vx = K.voxels(st, { cell: 0.36 }),
      ps = K.particles(st, pool, { flow: K.flow.wind([0.3, 0.6, 0.1]) }),
      lit = K.light.system(st, cap, [{ p: [fc[0], fc[1] + 1, fc[2]], r: 7, s: 1.2 }]);
    const pi = K.palIndex(st),
      FUEL = [0, 0.05, 0.1, 0.15, 0.85, 0.9, 0.9, 1, 1, 1, 0.7, 0.7],
      fire = vx.fire({
        fuel: i => FUEL[pi[i]] || 0,
        burn: 3.2,
        spread: 1.0,
        heal: 9,
        look: { flame: [12, 13, 14, 14, 15], soot: [16, 17], ash: [18, 19], shoot: [8, 9] },
        onBurn: p => {
          if (rnd() < 0.5) ps.embers(p, 1, [12, 13, 14, 15]);
          else if (rnd() < 0.5) ps.smoke([p[0], p[1] + 0.3, p[2]], 1, [18, 18, 19]);
        }
      });
    st.add(lit);
    st.add(fire);
    st.add(ps);
    let lit0 = false;
    st.add({
      update(dt, t) {
        if (!lit0 && t > 0.5) {
          lit0 = true;
          for (const r of [4, 5.5, 7, 8.5]) {
            const p = at(r, 0.05);
            fire.light([p[0], p[1] + 0.3, p[2]], 0.9);
          }
        }
      }
    });
    return W;
  }
});
