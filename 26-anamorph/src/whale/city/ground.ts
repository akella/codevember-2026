// The ground of the city, drawn in one shader from the plan texture: streets (asphalt, worn lanes, markings, crossings),
// sidewalks with curbs and slabs, and each lot as what it is (lawns, driveways, pools, parking, parks, plazas), dark
// round the foot of buildings; then the promenade, the beach from dry to wet, and the sea, a separate surface that
// mirrors the sky through its waves, glitters toward the sun, and breaks white on the sand.
import * as TSL from "three/tsl";
import { Mesh, MeshStandardNodeMaterial, PlaneGeometry, Vector3, type DataTexture } from "three/webgpu";
import { BLOCK, K, LOT, STREET, type PlanOpts } from "./plan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, vec4, float, floor, fract, abs, min, max, mix, smoothstep, select, sin, cos, dot, fwidth, texture, positionWorld, cameraPosition, normalize, reflect, pow, clamp, uniform, mx_noise_float, mx_fractal_noise_float, If, Discard, length } = T;

export const hash2 = Fn(([p]: any[]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
// a box-filtered square wave: 1 where fract(x) < duty, averaged over the footprint w (all in periods)
export const pulse = Fn(([x, duty, w]: any[]) => {
  const ww = max(w, 1e-4);
  const a = x.sub(ww.mul(0.5));
  const b = x.add(ww.mul(0.5));
  const ia = floor(a).mul(duty).add(min(fract(a), duty));
  const ib = floor(b).mul(duty).add(min(fract(b), duty));
  return ib.sub(ia).div(ww);
});
// a soft line of half-width hw at distance d (filtered by fw)
const line = (d: any, hw: number, fw: any) => float(1).sub(smoothstep(hw, fw.add(hw).add(0.02), d));

// the coast in TSL, as plan.coastFn
export function coastNode(o: PlanOpts) {
  const [dx, dz] = o.downtown;
  const [nx, nz] = o.seaDir;
  return (p: any) => {
    const px = p.x.sub(dx);
    const pz = p.y.sub(dz);
    const along = px.mul(-nz).add(pz.mul(nx));
    return px.mul(nx).add(pz.mul(nz)).sub(o.coastAt).sub(sin(along.mul(0.0021).add(0.7)).mul(70)).sub(sin(along.mul(0.0063).add(2.1)).mul(28));
  };
}

export function makeGround(o: PlanOpts, plan: { tex: DataTexture; N: number; bx0: number; bz0: number }, sky: any, period: number, env?: (P: any, R: any) => any, envBox?: { min: any; max: any }) {
  const tPlan = texture(plan.tex);
  const coast = coastNode(o);
  const N = plan.N;
  const mat = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const uTime = uniform(0);

  // what the lot under p is: kind, seed, flags, height; and where in it p is
  const lotAt = (p: any) => {
    const b = floor(p.div(BLOCK));
    const l = p.sub(b.mul(BLOCK)); // in the block, 0..100
    const ij = floor(l.sub(STREET / 2).div(LOT)).clamp(0, 3);
    const cell = b.sub(vec2(plan.bx0, plan.bz0)).mul(4).add(ij);
    const v = tPlan.sample(cell.add(0.5).div(N)).toVar();
    const inLot = l.x.greaterThan(STREET / 2).and(l.x.lessThan(BLOCK - STREET / 2)).and(l.y.greaterThan(STREET / 2)).and(l.y.lessThan(BLOCK - STREET / 2));
    const local = l.sub(STREET / 2).sub(ij.mul(LOT)); // 0..20 in the lot
    return { kind: floor(v.x.mul(255).div(16).add(0.5)), seed: v.y, flags: floor(v.z.mul(255).add(0.5)), h: v.w.mul(255), local, inLot, j: ij.y };
  };
  const bit = (flags: any, b: number) => floor(flags.div(b)).mod(2);

  mat.colorNode = Fn(() => {
    const p = positionWorld.xz;
    // under the sea the sea is drawn (opaque): no ground there to fight it for depth far out
    If(coast(p).greaterThan(27.6), () => {
      Discard();
    });
    const fw = fwidth(p.x).add(fwidth(p.y)).mul(0.5).max(0.001);
    const n1 = mx_noise_float(vec3(p.mul(0.08), 0.0)).mul(0.5).add(0.5);
    const n2 = mx_noise_float(vec3(p.mul(0.9), 3.0)).mul(0.5).add(0.5);
    const grit = hash2(floor(p.mul(9.0))).mul(0.08).add(0.96);
    // ---- streets ----
    const q = abs(p.div(BLOCK).sub(p.div(BLOCK).round())).mul(BLOCK); // from the nearest street centre line, each way
    const along = select(q.x.lessThan(q.y), p.y, p.x);
    const across = min(q.x, q.y);
    const other = max(q.x, q.y); // how far along this street from the crossing's centre
    const crossing = q.x.lessThan(STREET / 2).and(q.y.lessThan(STREET / 2));
    const ROAD = 7.0;
    const CH = 27.0; // the blocks' cut corners: building line q.x + q.y = 20 + CUT; the curb 3 m out from it
    const curbCut = CH - 3.0 * Math.SQRT2;
    const asphalt = mix(vec3(0.13, 0.13, 0.135), vec3(0.19, 0.185, 0.18), n1.mul(0.7).add(n2.mul(0.3))).mul(grit).toVar();
    // tyre-worn lanes, darker and smoother; patches of newer, darker asphalt
    const lane = abs(across.sub(1.75)).min(abs(across.sub(5.25)));
    asphalt.mulAssign(mix(0.82, 1.0, smoothstep(0.3, 0.9, lane)));
    asphalt.mulAssign(mix(1.0, 0.72, smoothstep(0.62, 0.66, mx_noise_float(vec3(p.mul(0.045), 9.0)).mul(0.5).add(0.5))));
    // markings: double yellow in the middle, white dashes between lanes, solid edges, crossings and stop lines
    const yel = line(across, 0.07, fw); // (white here: a solid line down the middle)
    const dash = line(abs(across.sub(3.5)), 0.07, fw).mul(pulse(along.div(9), 0.4, fw.div(9)));
    const edge = line(abs(across.sub(6.6)), 0.08, fw);
    const zebra = select(other.greaterThan(10.6).and(other.lessThan(13.6)), pulse(across.div(1.2), 0.5, fw.div(1.2)), 0.0).mul(select(across.lessThan(7.0), 1.0, 0.0));
    const stop = line(abs(other.sub(14.3)), 0.2, fw).mul(select(across.lessThan(6.9).and(across.greaterThan(0.4)), 1.0, 0.0));
    const notX = select(crossing, 0.0, 1.0);
    const wear = mix(0.55, 0.85, n2);
    const road = asphalt.toVar();
    road.assign(mix(road, vec3(0.8, 0.8, 0.76), yel.mul(notX).mul(wear)));
    road.assign(mix(road, vec3(0.8, 0.8, 0.76), max(max(dash, edge), max(zebra, stop)).mul(notX).mul(wear)));
    // sidewalk: concrete slabs, the curb a lighter band, a gutter darker
    const sw = across.sub(ROAD);
    const slab = max(pulse(along.div(1.6), 0.04, fw.div(1.6)), pulse(sw.div(1.2), 0.04, fw.div(1.2)));
    const walk = mix(vec3(0.5, 0.48, 0.45), vec3(0.58, 0.56, 0.52), n2).mul(grit).mul(float(1).sub(slab.mul(0.25))).toVar();
    walk.assign(mix(walk, vec3(0.66, 0.65, 0.62), smoothstep(0.32, 0.3, sw)));
    walk.assign(mix(walk, vec3(0.05, 0.05, 0.05), smoothstep(0.05, 0.0, sw).mul(0.5)));
    // Barcelona's pavement: grey hexagonal-ish slabs (panot), here a fine grid of 0.2 m squares, warmer and lighter
    const panot = max(pulse(p.x.div(0.2), 0.08, fw.div(0.2)), pulse(p.y.div(0.2), 0.08, fw.div(0.2)));
    walk.mulAssign(float(1).sub(panot.mul(0.12)));
    const isRoad = across.lessThan(ROAD).or(q.x.add(q.y).lessThan(curbCut));
    const street = select(isRoad, road, walk);

    // ---- lots ----
    const L = lotAt(p);
    const lu = L.local.x;
    const lv = select(bit(L.flags, 2).greaterThan(0.5), L.local.y, float(LOT).sub(L.local.y)); // 0 at the street it faces
    const lawn = mix(vec3(0.19, 0.24, 0.1), vec3(0.34, 0.34, 0.17), n1.mul(0.6).add(n2.mul(0.4))).mul(grit).toVar();
    lawn.assign(mix(lawn, vec3(0.42, 0.37, 0.24), smoothstep(0.55, 0.8, mx_noise_float(vec3(p.mul(0.03), 5.0)).mul(0.5).add(0.5)).mul(0.6)));
    const paving = mix(vec3(0.55, 0.52, 0.47), vec3(0.64, 0.6, 0.54), hash2(floor(p.div(1.2)))).mul(float(1).sub(max(pulse(p.x.div(1.2), 0.05, fw.div(1.2)), pulse(p.y.div(1.2), 0.05, fw.div(1.2))).mul(0.3)));
    const concrete = vec3(0.56, 0.54, 0.5).mul(grit);
    const kind = L.kind;
    const col = lawn.toVar();
    // houses: a driveway down one side, a path to the door; the yard behind with its pool
    If(kind.equal(K.house), () => {
      const side = select(L.seed.greaterThan(0.5), lu.sub(2.2), float(17.8).sub(lu));
      col.assign(select(side.lessThan(3.0).and(side.greaterThan(-0.2)).and(lv.lessThan(9.0)), concrete, lawn));
      col.assign(select(abs(lu.sub(10)).lessThan(0.7).and(lv.lessThan(4.5)), paving, col));
    });
    If(kind.equal(K.yard), () => {
      // a fence at the back and sides
      const fence = max(line(L.local.x, 0.1, fw), line(float(LOT).sub(L.local.x), 0.1, fw));
      col.assign(mix(lawn, vec3(0.3, 0.26, 0.2), fence));
      If(bit(L.flags, 1).greaterThan(0.5), () => {
        const c = L.local.sub(vec2(10.0, 10.0));
        const half = vec2(mix(3.0, 4.6, L.seed), mix(2.0, 3.0, fract(L.seed.mul(7.0))));
        const dq = abs(c).sub(half);
        const d = length(max(dq, 0.0)).add(min(max(dq.x, dq.y), 0.0)).sub(0.8);
        const deck = smoothstep(1.6, 1.5, d);
        col.assign(mix(col, vec3(0.78, 0.74, 0.66), deck));
        const shimmer = sin(c.x.mul(3.1).add(sin(c.y.mul(2.3).add(uTime.mul((2 * Math.PI * 9) / period))).mul(1.6))).mul(0.5).add(0.5);
        const water = mix(vec3(0.05, 0.42, 0.55), vec3(0.3, 0.75, 0.82), shimmer.mul(0.4).add(smoothstep(0.0, -1.5, d).mul(0.2)));
        col.assign(mix(col, water, smoothstep(0.05, -0.05, d)));
      });
    });
    // parking: asphalt, white stalls in two rows, a lane between
    If(kind.equal(K.parking).or(kind.equal(K.shop)), () => {
      const stall = pulse(lu.div(2.6), 0.06, fw.div(2.6)).mul(select(abs(lv.sub(10)).greaterThan(3.2).and(abs(lv.sub(10)).lessThan(8.6)), 1.0, 0.0));
      col.assign(mix(asphalt.mul(1.15), vec3(0.78, 0.78, 0.74), stall.mul(0.8)));
    });
    If(kind.equal(K.park), () => {
      const mow = pulse(p.x.add(p.y).div(6.0), 0.5, fw.div(6.0));
      const pathD = min(abs(fract(p.x.sub(p.y).div(70)).sub(0.5)).mul(70), abs(fract(p.x.add(p.y).div(55)).sub(0.5)).mul(55));
      col.assign(mix(lawn.mul(mix(0.9, 1.08, mow)).mul(vec3(0.92, 1.05, 0.9)), vec3(0.62, 0.56, 0.46), smoothstep(1.4, 1.1, pathD)));
    });
    If(kind.equal(K.plaza).or(kind.equal(K.tower)).or(kind.equal(K.office)).or(kind.equal(K.flats)).or(kind.equal(K.mural)), () => {
      col.assign(select(kind.equal(K.flats), mix(paving, lawn, smoothstep(0.5, 0.55, hash2(floor(p.div(4.0))))), paving));
    });
    // the foot of buildings: darker toward them (light reaches less of the ground there)
    If(L.h.greaterThan(0.5), () => {
      const half = select(kind.equal(K.house), vec2(6.0, 5.5), vec2(9.4, 9.4));
      const c = select(kind.equal(K.house), vec2(10.0, select(bit(L.flags, 2).greaterThan(0.5), 6.5, 13.5)), vec2(10.0, 10.0));
      const dq = abs(L.local.sub(c)).sub(half);
      const d = length(max(dq, 0.0));
      col.mulAssign(mix(0.55, 1.0, smoothstep(0.0, 3.5, d)));
    });
    // the courtyards: patios of tile and gravel, back gardens, a tree's dark ground, paths
    If(kind.equal(K.court).or(kind.equal(K.ring)), () => {
      // back plots, a few metres wide, each its own: tiled patio, gravel, a garden; walls between them
      const plot = floor(p.div(vec2(6.0, 10.0)));
      const cell = hash2(plot.add(L.seed.mul(31.0)));
      const inP = fract(p.div(vec2(6.0, 10.0)));
      const wall = max(line(inP.x.mul(6.0), 0.12, fw), line(inP.y.mul(10.0), 0.12, fw));
      const tilePat = mix(vec3(0.46, 0.36, 0.3), vec3(0.54, 0.43, 0.36), n2).mul(float(1).sub(max(pulse(p.x.div(0.3), 0.08, fw.div(0.3)), pulse(p.y.div(0.3), 0.08, fw.div(0.3))).mul(0.15)));
      const gravel = mix(vec3(0.5, 0.47, 0.42), vec3(0.58, 0.55, 0.5), hash2(floor(p.mul(4.0)))).mul(grit);
      const garden = mix(vec3(0.17, 0.2, 0.1), vec3(0.26, 0.27, 0.15), n1).mul(mix(0.8, 1.1, n2));
      col.assign(mix(select(cell.lessThan(0.45), tilePat, select(cell.lessThan(0.7), gravel, garden)), vec3(0.62, 0.58, 0.52), wall));
    });
    const inLot = L.inLot.and(q.x.add(q.y).greaterThan(CH));
    const ground = select(inLot, col, street).toVar();

    // ---- the shore: promenade, sand dry to wet ----
    const c = coast(p);
    const sand = mix(vec3(0.76, 0.66, 0.5), vec3(0.84, 0.75, 0.58), n1).mul(grit).mul(float(1).sub(pulse(c.div(2.3).add(n2.mul(0.6)), 0.4, fw.div(2.3)).mul(0.05)));
    const wet = mix(sand, vec3(0.42, 0.38, 0.32), smoothstep(22.0, 32.0, c));
    const prom = mix(paving, vec3(0.62, 0.36, 0.3), smoothstep(-21.0, -21.5, c).mul(smoothstep(-24.5, -24.0, c)));
    ground.assign(select(c.greaterThan(-28.0), select(c.greaterThan(-18.0), wet, prom), ground));
    return ground;
  })();
  mat.roughnessNode = Fn(() => {
    const c = coast(positionWorld.xz);
    return mix(0.92, 0.45, smoothstep(22.0, 32.0, c));
  })();
  const ground = new Mesh(new PlaneGeometry(12000, 12000, 1, 1).rotateX(-Math.PI / 2), mat);
  ground.receiveShadow = true;

  // ---- the sea ----
  const smat = new MeshStandardNodeMaterial({ roughness: 0.08, metalness: 0 });
  const w = (2 * Math.PI) / period;
  const waves = (p: any) => {
    // a few swells and chop, each repeating over the loop
    let h: any = float(0);
    let gx: any = float(0);
    let gz: any = float(0);
    const list: [number, number, number, number, number][] = [
      [0.012, 0.6, 0.8, 1.1, 3],
      [0.021, -0.3, 0.95, 0.5, 5],
      [0.047, 0.9, 0.42, 0.22, 8],
      [0.083, -0.7, -0.7, 0.12, 13],
      [0.14, 0.2, -0.98, 0.07, 19],
    ];
    // each wave faded out where a pixel spans much of its period (it aliased into stripes far out), its slope kept as
    // roughness instead, so the glitter broadens with distance rather than flickering
    const fp = fwidth(p.x).add(fwidth(p.y)).mul(0.5).max(1e-4);
    let lost: any = float(0);
    for (const [k, dx, dz, a, n] of list) {
      const ph = p.x.mul(dx * k).add(p.y.mul(dz * k)).sub(uTime.mul(w * n));
      const keep = smoothstep(1.4, 0.35, fp.mul(k));
      h = h.add(sin(ph).mul(a));
      const c = cos(ph).mul(a * k).mul(keep);
      gx = gx.add(c.mul(dx));
      gz = gz.add(c.mul(dz));
      lost = lost.add(float((a * k) ** 2 * 0.5).mul(float(1).sub(keep.mul(keep))));
    }
    const keepC = smoothstep(4.0, 1.0, fp.mul(0.35 * 6.28));
    const chop = mx_fractal_noise_float(vec3(p.mul(0.35), uTime.mul(w * 6)), 3, 2.0, 0.5).mul(keepC);
    lost = lost.add(float(0.0012).mul(float(1).sub(keepC)));
    // a fine ripple close up, the small slopes that make a sea look wet
    const keepR = smoothstep(0.8, 0.2, fp.mul(2.2));
    const rip = vec2(mx_noise_float(vec3(p.mul(2.2), uTime.mul(w * 20))), mx_noise_float(vec3(p.mul(2.2).add(7.0), uTime.mul(w * 20)))).mul(0.035).mul(keepR);
    lost = lost.add(float(0.0006).mul(float(1).sub(keepR)));
    return { h, gx: gx.add(chop.mul(0.05)).add(rip.x), gz: gz.add(chop.mul(0.04)).add(rip.y), lost };
  };
  smat.colorNode = vec3(0.0);
  smat.outputNode = Fn(() => {
    const p = positionWorld.xz;
    const c = coast(p);
    If(c.lessThan(27.0), () => {
      Discard();
    });
    const W = waves(p);
    const n = normalize(vec3(W.gx.negate(), 1.0, W.gz.negate()));
    const V = normalize(positionWorld.sub(cameraPosition));
    const R = reflect(V, n);
    const cosT = dot(n, V.negate()).clamp(0.0, 1.0);
    const fres = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosT).max(0.0), 5.0)));
    const skyR = sky.sky(vec3(R.x, max(R.y, 0.01), R.z).normalize());
    // the city in it: the glass's capture from over downtown, box-projected; the plain sky past its box
    let refl: any = skyR;
    if (env && envBox) {
      const P = positionWorld;
      const inBox = smoothstep(envBox.min.x, envBox.min.x.add(300.0), P.x).mul(smoothstep(envBox.max.x, envBox.max.x.sub(300.0), P.x)).mul(smoothstep(envBox.min.z, envBox.min.z.add(300.0), P.z)).mul(smoothstep(envBox.max.z, envBox.max.z.sub(300.0), P.z));
      refl = mix(skyR, env(P, vec3(R.x, max(R.y, 0.004), R.z).normalize()), inBox);
    }
    const shallow = smoothstep(260.0, 30.0, c);
    // the Mediterranean: a deep blue out, turquoise over the sand, a little green between
    const deepC = mix(vec3(0.006, 0.05, 0.13), vec3(0.012, 0.09, 0.19), smoothstep(1500.0, 300.0, c));
    const body = mix(deepC, mix(vec3(0.03, 0.25, 0.3), vec3(0.09, 0.42, 0.42), smoothstep(80.0, 35.0, c)), shallow).mul(mix(0.8, 1.15, sky.uSun.y.mul(2.0).clamp(0, 1)));
    // the sun's glitter: sharp close, a broad path far off (the lost slopes as roughness), energy kept
    const sd = max(dot(R, sky.uSun), 0.0);
    const ex = float(1).div(float(1 / 900).add(W.lost.mul(2.0)));
    const glint = pow(sd, ex).mul(ex.mul(0.035)).min(40.0).add(pow(sd, 60.0).mul(0.5));
    const col = mix(body, refl, fres).add(sky.sunCol.mul(glint)).toVar();
    // surf: white where it breaks on the sand and in bands just out from it, coming in with the swell
    const surfBand = smoothstep(27.0, 31.0, c).mul(smoothstep(52.0, 31.0, c));
    const brk = sin(c.mul(0.33).add(uTime.mul(w * 12)).add(mx_noise_float(vec3(p.mul(0.05), 1.0)).mul(3.0))).mul(0.5).add(0.5);
    const foamN = mx_fractal_noise_float(vec3(p.mul(0.25), uTime.mul(w * 4)), 3, 2.0, 0.5).mul(0.5).add(0.5);
    const foam = surfBand.mul(smoothstep(0.55, 0.85, brk.mul(0.6).add(foamN.mul(0.6)))).add(smoothstep(31.0, 27.5, c).mul(0.7));
    col.assign(mix(col, vec3(0.95, 0.93, 0.88), clamp(foam, 0, 1).mul(0.9)));
    // the haze over water thinner than over land (no dust off it), tinted by the sea it lies over
    const hz = sky.haze();
    return vec4(mix(col, hz.col.mul(vec3(0.9, 0.97, 1.05)), hz.f.mul(0.72)), 1);
  })();
  const sea = new Mesh(new PlaneGeometry(12000, 12000, 1, 1).rotateX(-Math.PI / 2), smat);
  sea.position.y = 0.12;
  sea.receiveShadow = false;

  return {
    ground,
    sea,
    update(sec: number) {
      uTime.value = sec;
    },
  };
}

export const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
