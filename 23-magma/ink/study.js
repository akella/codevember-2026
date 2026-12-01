// A plant study for ink/helix.js: one flat patch under the spiral's camera angle and light, with candidate plant forms
// in a row, so their readability can be judged in seconds instead of a minute a spiral frame.
//   node ~/tools/ink-studio/cli/ink-studio.js render ink/study.js --colored --out study.png
// STUDY='{"el":0.5}' changes the view and light.
module.exports = ({ makeBuilder, makeSculpt, KIT }) => ({
  id: 'study',
  name: 'Plant study',
  seed: 5,
  build(seed) {
    const K = KIT;
    const O = Object.assign({ el: 0.5, yaw: 0.6, dist: 14, sun: [-0.55, 0.65, 0.5], amb: 0.12, sky: 0.22, outline: 0, ground: [3, 4, 5] }, JSON.parse(process.env.STUDY || '{}'));
    // 0 night, 1-3 soil, 4-6 dry grass, 7-9 leaf deep to light, 10-11 bark, 12-15 flame, 16 soot, 17-19 moss dark to light,
    // 20-21 pebble, 22-23 flower, 24-25 mushroom cap, 26 mushroom stem, 27-29 pine
    const B = makeBuilder(seed, [
      0x07080b, 0x1a1410, 0x3a2a1c, 0x5c452c, 0x55502a, 0x7a7234, 0xa89a4c, 0x173a1e, 0x2f6a2e, 0x5a9c3c, 0x2a1c14,
      0x5a3e26, 0xfff3a0, 0xffc040, 0xff7a2a, 0xc8321e, 0x0e0c0c, 0x23472a, 0x3f7434, 0x79a848, 0x8a8578, 0xc8c2b0,
      0xff9a3c, 0xffd27a, 0xb8342a, 0xe86a4a, 0xe8dcc0, 0x163a2c, 0x2a5e40, 0x4f8a58
    ]);
    const S = K.sculpt(makeSculpt(B));
    S.sun = B.norm(O.sun);
    S.res = 0.1;
    S.amb = O.amb;
    S.sky = O.sky;
    S.ground({ r: O.ground }, { rad: 9, res: 0.12, h: (x, z) => 0.15 * B.fbm(x * 0.2, z * 0.2, 1.5, 2) });
    const BARK = { r: [10, 10, 11] };
    const xs = [-6, -2, 2, 6];
    // 1 the burn demo's tree, as is
    S.tree(xs[0], 0, -1, { h: 4.6, r: 0.17, nb: 4, spread: 1.9, cr: 0.9, cl: 3, bark: BARK, leaf: { r: [7, 7, 8, 9], leaf: {} }, roots: 0, lres: 0.15 });
    // 2 a bonsai: short leaning trunk, a few flat canopy pads (squashed balls) at the branch ends
    {
      const x = xs[1],
        z = -1;
      S.tube([[x, 0, z], [x + 0.3, 0.9, z], [x - 0.2, 1.7, z + 0.2]], 0.22, 0.1, BARK, { res: 0.07 });
      for (const [dx, dy, dz, r] of [[0.9, 1.5, 0, 0.75], [-0.9, 1.9, 0.3, 0.7], [-0.1, 2.5, 0.1, 0.85], [0.6, 2.1, -0.6, 0.55]]) {
        S.tube([[x - 0.1, 1.6, z + 0.1], [x + dx, dy - 0.1, z + dz]], 0.07, 0.04, BARK, { res: 0.05 });
        S.ball([x + dx, dy, z + dz], [r, r * 0.42, r], { r: [7, 8, 9] }, { res: 0.08 });
      }
    }
    // 3 moss cushions and pebbles: domes in three greens, a few pale stones, orange flower dots
    {
      const x = xs[2],
        z = -1;
      for (const [dx, dz, r] of [[0, 0, 0.9], [1.0, 0.5, 0.6], [-0.9, 0.6, 0.55], [0.4, -0.9, 0.5], [-0.5, -0.7, 0.4], [1.2, -0.5, 0.35]])
        S.ball([x + dx, 0.05, z + dz], [r, r * 0.6, r], { r: [17, 18, 19] }, { res: 0.07 });
      for (const [dx, dz, r] of [[-1.3, -0.1, 0.22], [0.9, 1.2, 0.18], [1.6, 0.3, 0.15]]) S.rock([x + dx, r * 0.4, z + dz], r, { r: [20, 21] }, { res: 0.05 });
      for (const [dx, dz] of [[0.2, 0.3], [-0.4, 0.1], [0.9, 0.3], [0.3, -0.7]]) S.ball([x + dx, 0.62, z + dz], 0.07, { r: [22, 23], em: false }, { res: 0.03 });
    }
    // 4 bold simple forms: a red mushroom, a cone pine, a lollipop tree
    {
      const x = xs[3],
        z = -1;
      S.tube([[x - 0.8, 0, z + 0.6], [x - 0.8, 0.8, z + 0.6]], 0.16, 0.12, { r: [26] }, { res: 0.05 });
      S.ball([x - 0.8, 0.85, z + 0.6], [0.6, 0.32, 0.6], { r: [24, 25] }, { res: 0.06 });
      S.tube([[x + 0.6, 0, z - 0.4], [x + 0.6, 0.5, z - 0.4]], 0.12, 0.1, BARK, { res: 0.05 });
      for (let k = 0; k < 3; k++) S.ball([x + 0.6, 0.9 + k * 0.6, z - 0.4], [0.75 - k * 0.2, 0.5, 0.75 - k * 0.2], { r: [27, 28, 29] }, { res: 0.07 });
      S.tube([[x + 0.2, 0, z + 1.4], [x + 0.2, 1.3, z + 1.4]], 0.09, 0.07, BARK, { res: 0.05 });
      S.ball([x + 0.2, 1.75, z + 1.4], 0.6, { r: [7, 8, 9] }, { res: 0.07 });
    }
    S.bake();
    return B.finish({
      cam: { target: [0, 1.0, -0.5], dist: O.dist, pitch: O.el, yaw: O.yaw, sway: 0, ortho: true },
      detail: 11.5,
      dither: 0.25,
      ...(O.outline ? { outline: { c: 0, edge: O.outline } } : {}),
      radius: 10
    });
  }
});
