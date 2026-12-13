// The light, on the card, in TSL compute.
//  - cloud(p): how thick the cloud is at p (the same shape plan.ts places the doors by)
//  - bake: once, the light at every half-metre of the place: every lit doorway as a rectangle (its exact solid
//    angle, the light stopped by the cloud and the wood on the way), a few big cold glows deep in the cloud, the
//    sky above from nine directions; each kept as an amount and the way it comes from (L1), plus what the cloud
//    scatters on, by the octave trick (the same light seen through thinner and thinner cloud, each octave weaker)
//  - froxels: every frame, a grid fixed to the eye (columns of the picture, slices deeper and deeper), each column
//    walked once from the eye out: the cloud there, lit from the baked light, gathered into what has been seen so
//    far and how much still shows through. The picture then reads it at each pixel's depth.
import * as TSL from "three/tsl";
import { ClampToEdgeWrapping, Data3DTexture, NearestFilter, HalfFloatType, LinearFilter, RepeatWrapping, RGBAFormat, Storage3DTexture, StorageTexture, Vector3, Vector4, type WebGPURenderer } from "three/webgpu";
import { BEAM, DDIMS, DYN, GMIN, GSIZE, LCELL, LDIMS, PERIOD } from "./plan.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { Fn, If, Loop, float, int, uint, vec2, vec3, vec4, uvec2, uvec3, uniform, uniformArray, instanceIndex, textureStore, texture, texture3D, instancedArray } = T;
const { max, min, abs, dot, cross, exp, clamp, sin, length, normalize, mix, sqrt, atan, acos, log, pow, round } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const TAU = Math.PI * 2;
export const FROX = { w: 192, h: 112, d: 128, near: 0.2, far: 90 };
// the floor's own light: the doorways' light on it, exactly, every 10 cm
export const FLOOR = { cell: 0.1, w: Math.round(GSIZE[0] / 0.1), h: Math.round(PERIOD / 0.1) };

export const vol3 = (d: readonly number[], repeatZ: boolean) => {
  const t = new Storage3DTexture(d[0], d[1], d[2]);
  t.format = RGBAFormat;
  t.type = HalfFloatType;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.wrapR = repeatZ ? RepeatWrapping : ClampToEdgeWrapping;
  t.generateMipmaps = false;
  return t;
};

/** beamTint: (a page may pass it) how bright a beam's light is where a ray crossed its opening, at (u, v) 0..1 across
 *  it, given (u, v, the beam's tag, the beam's index) as a vec4; a TV page's picture, so the cones carry it. Without it nothing is built for it */
/** glow: (a page may ask for it) the light the fog scatters once, scattered again: every frame, what each 2 m of the
 *  place scatters (the baked light, the sets' and the beams'), spread out by a wide blur, as light diffuses through
 *  a thin medium; the fog then carries it everywhere, dimly (a haze the dark things stand out against) */
export const GLOW = { cell: 2, d: [GSIZE[0] / 2, GSIZE[1] / 2, PERIOD / 2], r: 8 };
export function makeLight(renderer: WebGPURenderer, noiseTex: Data3DTexture, opts: { beamTint?: (at: N) => N; glow?: boolean } = {}) {
  // the fog, and what the light makes of it, set from the look
  const uA = uniform(new Vector4()); // fog (extinction per m), patches, wisps, ground fog (times the fog)
  const uB = uniform(new Vector4()); // ground fog's top, how far it thins over, -, -
  const uD = uniform(new Vector4()); // -, -, wear, wear size
  const uWind = uniform(new Vector3()); // how far the wisps and the finest wear have drifted
  const uBake = uniform(new Vector4()); // door light, glow light, sky light, wood's stopping per m
  const uOct = uniform(new Vector4()); // octaves: each a times as strong, b times the fog, reach of a door
  const uSlab = uniform(new Vector4()); // where the sky's light starts, …

  const gmin = vec3(...GMIN);
  const gsize = vec3(...GSIZE);
  const noiseAt = (p: N, tile: number) => texture3D(noiseTex, p.div(tile)).level(0);
  const pathX = (z: N) =>
    sin(z.mul(TAU / PERIOD))
      .mul(1.4)
      .add(sin(z.mul((2 * TAU) / PERIOD).add(1.3)).mul(0.5));

  /** extinction per metre at p: a field of fog, thicker in big patches and slow wisps, thick near the ground;
   *  fine: with the smallest wear (the picture), or without (the light) */
  const cloud = (p: N, fine: boolean) => {
    const patch = noiseAt(p, 48).r.sub(0.5).mul(2);
    // (the wisps drift one whole tile of themselves, 12 m, a loop)
    const wisp = noiseAt(p.sub(vec3(uWind.x, 0, uWind.z.negate()).mul(3)), 12).g.sub(0.35);
    const ground = exp(max(p.y.sub(uB.x), 0).negate().div(uB.y)).mul(uA.w);
    let d: N = max(float(1).add(patch.mul(uA.y)).add(wisp.mul(uA.z)), 0.05).add(ground);
    if (fine) {
      const f = noiseAt(p.add(uWind), 4).b;
      d = d.mul(float(1).add(f.sub(0.45).mul(uD.z)));
    }
    return d.mul(uA.x);
  };

  const iso = 1 / (4 * Math.PI);
  const hg = (c: N, g: number) => float(iso * (1 - g * g)).div(pow(float(1 + g * g).sub(c.mul(2 * g)), 1.5));
  const uvwOf = (p: N) => p.sub(gmin).div(gsize);

  // ---- the bake
  const A = vol3(LDIMS, true), // warm: amount, and its way (summed)
    B = vol3(LDIMS, true), // cold: the same
    S = vol3(LDIMS, true), // what the cloud scatters on: warm, cold
    DY = vol3(LDIMS, true), // the swinging doors' light at full open: slot 0 direct, deep; slot 1 direct, deep
    DY2 = vol3(LDIMS, true); // slots 2 and 3
  const uChunk = uniform(0, "uint");
  const SLICES = 8;
  const chunkCells = LDIMS[0] * LDIMS[1] * SLICES;

  // the sky's ways in (toward the light), with weights: overhead most, a pale moon ahead and above
  const sky: number[][] = [[0, 1, 0, 1.0]];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + 0.4,
      el = 0.85;
    sky.push([Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el), 0.55]);
  }
  const moon = [0.25, 0.8, 0.55];
  const ml = Math.hypot(...moon);
  sky.push([moon[0] / ml, moon[1] / ml, moon[2] / ml, 2.2]);
  const wsum = sky.reduce((a, s) => a + s[3], 0);
  const uSky = uniformArray(sky.map((s) => new Vector4(s[0], s[1], s[2], s[3] / wsum)));

  const FL = new StorageTexture(FLOOR.w, FLOOR.h);
  FL.type = HalfFloatType;
  FL.format = RGBAFormat;
  FL.minFilter = FL.magFilter = LinearFilter;
  FL.wrapS = ClampToEdgeWrapping;
  FL.wrapT = RepeatWrapping;
  FL.generateMipmaps = false;
  const FLD = new StorageTexture(FLOOR.w, FLOOR.h); // the swinging doors' share, by slot
  FLD.type = HalfFloatType;
  FLD.format = RGBAFormat;
  FLD.minFilter = FLD.magFilter = LinearFilter;
  FLD.wrapS = ClampToEdgeWrapping;
  FLD.wrapT = RepeatWrapping;
  FLD.generateMipmaps = false;

  const beamBuf = instancedArray(BEAM.max * BEAM.vec4s, "vec4");
  const NCELL = DDIMS[0] * DDIMS[1] * DDIMS[2];
  const listBuf = instancedArray(NCELL * BEAM.k, "float");
  const uShaftE = uniform(new Vector4(3, 9, 0, 0)); // the shafts in the fog come in from here to here away from the eye
  const uShaft = uniform(new Vector4()); // strength (with the door light), how far one reaches, fog on the way (times), haze kept
  const setBeams = (beams: Float32Array, list: Float32Array) => {
    const a = beamBuf.value.array as Float32Array;
    a.fill(0);
    a.set(beams.subarray(0, a.length));
    beamBuf.value.needsUpdate = true;
    (listBuf.value.array as Float32Array).set(list);
    listBuf.value.needsUpdate = true;
  };
  let bakeK: N = null,
    floorK: N = null,
    shadowK: N = null;
  // the beams' shadows: a tile of SH x SH for each, SHA tiles across
  const SH = 32,
    SHA = 32,
    SHSTEP = 0.125,
    SHSTEPS = Math.ceil((BEAM.range + 2) / SHSTEP);
  const SHT = new StorageTexture(SH * SHA, SH * Math.ceil(BEAM.max / SHA));
  SHT.type = HalfFloatType;
  SHT.format = RGBAFormat;
  SHT.minFilter = SHT.magFilter = LinearFilter;
  SHT.wrapS = SHT.wrapT = ClampToEdgeWrapping;
  SHT.generateMipmaps = false;
  const makeBake = (lights: Float32Array, nLights: number, solidTex: Data3DTexture) => {
    const L = instancedArray(lights, "vec4");
    const solidAt = (p: N) => texture3D(solidTex, uvwOf(p)).level(0).r;
    const tauTo = (a: N, b: N, n: number) => {
      const t = float(0).toVar();
      const dv = b.sub(a).toVar();
      Loop(n, ({ i }: N) => {
        const q = a.add(dv.mul(float(i).add(0.5).div(n)));
        t.addAssign(cloud(q, false).add(solidAt(q).mul(uBake.w)));
      });
      return t.mul(length(dv).div(n));
    };
    // what the cloud scatters on, of light that came through tau of it: octaves 1..3
    const octaves = (tau: N) =>
      exp(tau.mul(uOct.y).negate())
        .mul(uOct.x)
        .add(exp(tau.mul(uOct.y.mul(uOct.y)).negate()).mul(uOct.x.mul(uOct.x)))
        .add(exp(tau.mul(uOct.y.mul(uOct.y).mul(uOct.y)).negate()).mul(uOct.x.mul(uOct.x).mul(uOct.x)));
    const triOmega = (a: N, b: N, c: N) => {
      const la = length(a),
        lb = length(b),
        lc = length(c);
      const num = abs(dot(a, cross(b, c)));
      const den = la.mul(lb).mul(lc).add(dot(a, b).mul(lc)).add(dot(a, c).mul(lb)).add(dot(b, c).mul(la));
      return atan(num, den).mul(2);
    };
    // the floor: every lit doorway's light on it as it falls on a level surface (the doorway's solid angle as the
    // floor sees it, foreshortened: the sum over its edges), stopped by the fog and by the wood on the way to
    // four points across the opening (so a leaf half across it shades half)
    floorK = Fn(() => {
      If(instanceIndex.lessThan(uint(FLOOR.w * FLOOR.h)), () => {
        const cx = instanceIndex.mod(uint(FLOOR.w)),
          cz = instanceIndex.div(uint(FLOOR.w));
        const p = vec3(float(cx).add(0.5).mul(FLOOR.cell).add(GMIN[0]), 0.0, float(cz).add(0.5).mul(FLOOR.cell)).toVar();
        const E = float(0).toVar(),
          Es = [0, 1, 2, 3].map(() => float(0).toVar());
        Loop(nLights, ({ i }: N) => {
          const a = L.element(i.mul(4)).toVar();
          const b = L.element(i.mul(4).add(1)).toVar();
          If(b.w.lessThan(0.5), () => {
            const e = L.element(i.mul(4).add(2)).toVar();
            const f = L.element(i.mul(4).add(3)).toVar();
            const rz = a.z.sub(p.z);
            const rel = vec3(a.x.sub(p.x), a.y.sub(p.y), rz.sub(round(rz.div(PERIOD)).mul(PERIOD))).toVar();
            const nrm = vec3(f.x, f.y, f.z);
            If(length(rel).lessThan(uOct.z).and(dot(rel, nrm).lessThan(-0.01)), () => {
              const ax = vec3(b.x, b.y, b.z),
                ay = vec3(e.x, e.y, e.z);
              const v0 = normalize(rel.sub(ax).sub(ay)),
                v1 = normalize(rel.add(ax).sub(ay)),
                v2 = normalize(rel.add(ax).add(ay)),
                v3 = normalize(rel.sub(ax).add(ay));
              const edge = (u: N, w: N) => {
                const c = cross(u, w);
                return acos(clamp(dot(u, w), -1, 1)).mul(c.y.div(max(length(c), 1e-7)));
              };
              const proj = abs(edge(v0, v1).add(edge(v1, v2)).add(edge(v2, v3)).add(edge(v3, v0))).mul(0.5);
              const from = p.add(vec3(0, 0.04, 0));
              const lit = float(0).toVar();
              for (const [sx, sy] of [
                [-0.5, -0.5],
                [0.5, -0.5],
                [0.5, 0.5],
                [-0.5, 0.5],
              ])
                lit.addAssign(exp(tauTo(from, p.add(rel).add(ax.mul(sx)).add(ay.mul(sy)).add(nrm.mul(0.12)), 10).negate()));
              const got = a.w.mul(uBake.x).mul(proj).mul(lit).mul(0.25);
              If(f.w.greaterThan(-0.5), () => {
                E.addAssign(got);
              });
              Es.forEach((e, sl) =>
                If(f.w.equal(-(sl + 1)), () => {
                  e.addAssign(got);
                }),
              );
            });
          });
        });
        textureStore(FL, uvec2(cx, cz), vec4(E, 0, 0, 1));
        textureStore(FLD, uvec2(cx, cz), vec4(Es[0], Es[1], Es[2], Es[3]));
      });
    })().compute(FLOOR.w * FLOOR.h);
    // each beam's shadow: rays from its lamp through SH x SH points of the opening, walked through the wood from just
    // past the frame; how far each gets before wood stops it
    shadowK = Fn(() => {
      const b = instanceIndex.div(uint(SH * SH)),
        tx = instanceIndex.mod(uint(SH)),
        ty = instanceIndex.div(uint(SH)).mod(uint(SH));
      const o = int(b).mul(BEAM.vec4s);
      const b0 = beamBuf.element(o).toVar(),
        b1 = beamBuf.element(o.add(1)).toVar(),
        b2 = beamBuf.element(o.add(2)).toVar(),
        b3 = beamBuf.element(o.add(3)).toVar(),
        b4 = beamBuf.element(o.add(4)).toVar();
      const far = float(BEAM.range + 4).toVar();
      If(b0.w.greaterThan(0), () => {
        const u = float(tx).add(0.5).div(SH).mul(2).sub(1),
          v = float(ty).add(0.5).div(SH).mul(2).sub(1);
        const A = b1.xyz.add(b2.xyz.mul(b1.w.mul(u))).add(b3.xyz.mul(b2.w.mul(v))).toVar();
        const dir = normalize(A.sub(b0.xyz)).toVar();
        // (start past the frame's front: the frame and its own leaf are not in the way of its light)
        const s0 = float(0.3).div(max(dot(dir, b4.xyz), 0.2));
        // (where the wood on the way has let half of it through: thin leaves are a fraction of a cell)
        const hitAt = far.toVar(),
          tau = float(0).toVar();
        Loop(SHSTEPS, ({ i }: N) => {
          const d = s0.add(float(i).mul(SHSTEP));
          tau.addAssign(solidAt(A.add(dir.mul(d))).mul(uBake.w).mul(SHSTEP));
          If(hitAt.greaterThan(far.sub(0.5)).and(tau.greaterThan(0.7)), () => {
            hitAt.assign(d);
          });
        });
        far.assign(hitAt);
      });
      textureStore(SHT, uvec2(b.mod(uint(SHA)).mul(uint(SH)).add(tx), b.div(uint(SHA)).mul(uint(SH)).add(ty)), vec4(far, 0, 0, 1));
    })().compute(BEAM.max * SH * SH);
    return Fn(() => {
      const idx = instanceIndex.add(uChunk.mul(uint(chunkCells)));
      If(idx.lessThan(uint(LDIMS[0] * LDIMS[1] * LDIMS[2])), () => {
        const c = uvec3(idx.mod(uint(LDIMS[0])), idx.div(uint(LDIMS[0])).mod(uint(LDIMS[1])), idx.div(uint(LDIMS[0] * LDIMS[1]))).toVar();
        const p = vec3(c).add(0.5).mul(LCELL).add(gmin).toVar();
        const W = float(0).toVar(),
          Wv = vec3(0).toVar(),
          Ws = float(0).toVar(),
          C = float(0).toVar(),
          Cv = vec3(0).toVar(),
          Cs = float(0).toVar();
        // (the swinging doors' light, by slot: only how much, the way it comes is from the door's middle)
        const Ds = [0, 1, 2, 3].map(() => float(0).toVar()),
          Dd = [0, 1, 2, 3].map(() => float(0).toVar());
        Loop(nLights, ({ i }: N) => {
          const a = L.element(i.mul(4)).toVar();
          const b = L.element(i.mul(4).add(1)).toVar();
          const e = L.element(i.mul(4).add(2)).toVar();
          const f = L.element(i.mul(4).add(3)).toVar();
          const rz = a.z.sub(p.z);
          const rel = vec3(a.x.sub(p.x), a.y.sub(p.y), rz.sub(round(rz.div(PERIOD)).mul(PERIOD))).toVar();
          const dist = length(rel);
          If(b.w.lessThan(0.5), () => {
            // a doorway: only what is in front of it
            const nrm = vec3(f.x, f.y, f.z);
            const ax = vec3(b.x, b.y, b.z),
              ay = vec3(e.x, e.y, e.z);
            If(dist.lessThan(uOct.z).and(dot(rel, nrm).lessThan(-0.01)), () => {
              const c0 = rel.sub(ax).sub(ay),
                c1 = rel.add(ax).sub(ay),
                c2 = rel.add(ax).add(ay),
                c3 = rel.sub(ax).add(ay);
              const omega = triOmega(c0, c1, c2).add(triOmega(c0, c2, c3));
              const tau = tauTo(p, p.add(rel).add(nrm.mul(0.15)), 20);
              const amt = a.w.mul(uBake.x).mul(omega);
              const direct = amt.mul(exp(tau.negate()));
              const deep = amt.mul(octaves(tau));
              If(f.w.greaterThan(-0.5), () => {
                W.addAssign(direct);
                Wv.addAssign(normalize(rel).mul(direct));
                Ws.addAssign(deep);
              });
              Ds.forEach((dd, sl) =>
                If(f.w.equal(-(sl + 1)), () => {
                  dd.addAssign(direct);
                  Dd[sl].addAssign(deep);
                }),
              );
            });
          }).Else(() => {
            // a cold glow: a ball of light, deep in the cloud
            const r = f.w;
            If(dist.lessThan(uOct.z.mul(2.5)), () => {
              const k = r.div(max(dist, r));
              const omega = float(TAU).mul(float(1).sub(sqrt(max(float(1).sub(k.mul(k)), 0))));
              const to = normalize(rel);
              const tau = tauTo(p, p.add(rel).sub(to.mul(r)), 20);
              const amt = a.w.mul(uBake.y).mul(omega);
              const direct = amt.mul(exp(tau.negate()));
              C.addAssign(direct);
              Cv.addAssign(to.mul(direct));
              Cs.addAssign(amt.mul(octaves(tau)));
            });
          });
        });
        // the sky: through the roof, from each way
        Loop(sky.length, ({ i }: N) => {
          const s = uSky.element(i).toVar();
          const dir = vec3(s.x, s.y, s.z);
          const reach = max(uSlab.x.add(1).sub(p.y), 0.5).div(s.y);
          const tau = tauTo(p, p.add(dir.mul(reach)), 18);
          const amt = s.w.mul(uBake.z).mul(4 * Math.PI);
          const direct = amt.mul(exp(tau.negate()));
          C.addAssign(direct);
          Cv.addAssign(dir.mul(direct));
          Cs.addAssign(amt.mul(octaves(tau)));
        });
        textureStore(A, c, vec4(W, Wv));
        textureStore(B, c, vec4(C, Cv));
        textureStore(S, c, vec4(Ws, Cs, 0, 1));
        textureStore(DY, c, vec4(Ds[0], Dd[0], Ds[1], Dd[1]));
        textureStore(DY2, c, vec4(Ds[2], Dd[2], Ds[3], Dd[3]));
      });
    })().compute(chunkCells);
  };

  const bake = async (lights: Float32Array, nLights: number, solidTex: Data3DTexture, say: (f: number) => void) => {
    bakeK = makeBake(lights, nLights, solidTex);
    const n = Math.ceil(LDIMS[2] / SLICES);
    for (let k = 0; k < n; k++) {
      uChunk.value = k;
      await renderer.computeAsync(bakeK);
      // (computeAsync is back once the work is handed over, not done: wait for the card, or the first frames do)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (renderer.backend as any).device.queue.onSubmittedWorkDone();
      say((k + 1) / (n + 1));
    }
    await renderer.computeAsync(shadowK);
    await renderer.computeAsync(floorK);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (renderer.backend as any).device.queue.onSubmittedWorkDone();
    say(1);
  };

  // ---- the swinging doors: where each is (its light's middle) and how much of its light it lets out now; which of
  // them a place belongs to, by slot, from a coarse grid made with the plan (nearest, never blended)
  const uDynC = uniformArray(Array.from({ length: DYN.max }, () => new Vector4()));
  const uDynO = uniformArray(Array.from({ length: DYN.max }, () => new Vector4()));
  const blank = new Data3DTexture(new Uint8Array(4), 1, 1, 1);
  const dynIdx = texture3D(blank);
  const setDynIdx = (data: Uint8Array, dims: readonly number[]) => {
    const t = new Data3DTexture(data, dims[0], dims[1], dims[2]);
    t.format = RGBAFormat;
    t.minFilter = t.magFilter = NearestFilter;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    t.wrapR = RepeatWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    if (dynIdx.value !== blank) (dynIdx.value as Data3DTexture).dispose();
    dynIdx.value = t;
  };
  /** the swinging doors' light at p: for each slot, how much now (direct, deep) and the way to its door */
  const dynAt = (p: N) => {
    const q = uvwOf(p);
    const dv = texture3D(DY, q).level(0).toVar();
    const dv2 = texture3D(DY2, q).level(0).toVar();
    const ids = dynIdx.sample(q).level(0).toVar();
    const one = (idf: N, W: N, Ws: N) => {
      const id = int(idf.mul(255).add(0.5));
      const c = uDynC.element(id).toVar();
      const o = uDynO.element(id).x;
      const rz = c.z.sub(p.z);
      const l = normalize(vec3(c.x.sub(p.x), c.y.sub(p.y), rz.sub(round(rz.div(PERIOD)).mul(PERIOD))));
      return { W: W.mul(o), Ws: Ws.mul(o), l, o };
    };
    return [one(ids.r, dv.x, dv.y), one(ids.g, dv.z, dv.w), one(ids.b, dv2.x, dv2.y), one(ids.a, dv2.z, dv2.w)];
  };

  // ---- the shafts: each lit doorway's lamp seen through the opening, the leaf cut out of it, faded by the fog on
  // the way out from the opening. each(amount, way the light goes) for every beam that reaches p
  const box = (x: N, lo: N, hi: N, e: N) => clamp(min(x.sub(lo), hi.sub(x)).div(e.mul(2)).add(0.5), 0, 1);
  const beamsAt = (p: N, sig: N, each: (amt: N, dir: N, id: N) => void) => {
    const ci = clamp(T.floor(p.x.sub(GMIN[0]).div(DYN.cell)), 0, DDIMS[0] - 1);
    const cj = clamp(T.floor(p.y.sub(GMIN[1]).div(DYN.cell)), 0, DDIMS[1] - 1);
    const ckf = T.floor(p.z.div(DYN.cell));
    const ck = ckf.sub(T.floor(ckf.div(DDIMS[2])).mul(DDIMS[2]));
    const base = int(ck.mul(DDIMS[1]).add(cj).mul(DDIMS[0]).add(ci)).mul(BEAM.k).toVar();
    If(uShaft.x.greaterThan(0), () => {
    Loop(BEAM.k, ({ i }: N) => {
      const idf = listBuf.element(base.add(i)).toVar();
      If(idf.greaterThan(0.5), () => {
        const o = int(idf.sub(0.5)).mul(BEAM.vec4s).toVar();
        const b0 = beamBuf.element(o).toVar(),
          b1 = beamBuf.element(o.add(1)).toVar(),
          b2 = beamBuf.element(o.add(2)).toVar(),
          b3 = beamBuf.element(o.add(3)).toVar(),
          b4 = beamBuf.element(o.add(4)).toVar(),
          b5 = beamBuf.element(o.add(5)).toVar(),
          b6 = beamBuf.element(o.add(6)).toVar();
        const Lp = b0.xyz,
          X = b2.xyz,
          Y = b3.xyz,
          Z = b4.xyz;
        const w0 = p.sub(Lp);
        const w = vec3(w0.x, w0.y, w0.z.sub(round(w0.z.div(PERIOD)).mul(PERIOD))).toVar();
        const cl = b1.xyz.sub(Lp).toVar();
        const sZ = dot(w, Z),
          cZ = dot(cl, Z);
        If(sZ.greaterThan(cZ.add(0.01)), () => {
          const t = cZ.div(sZ).toVar();
          const hit = w.mul(t).sub(cl);
          const R = b3.w;
          const e = max(R.mul(float(1).sub(t)), 0.012);
          const vis = box(dot(hit, X), b1.w.negate(), b1.w, e)
            .mul(box(dot(hit, Y), b2.w.negate(), b2.w, e))
            .toVar();
          // what wood stops of it on the way (its shadow tile, at where the ray crossed the opening)
          const bi = int(idf.sub(0.5));
          const tu = clamp(dot(hit, X).div(b1.w).mul(0.5).add(0.5), 0.5 / SH, 1 - 0.5 / SH);
          const tv = clamp(dot(hit, Y).div(b2.w).mul(0.5).add(0.5), 0.5 / SH, 1 - 0.5 / SH);
          const at = vec2(float(bi.mod(SHA)).add(tu).div(SHA), float(bi.div(SHA)).add(tv).div(SHA * 0 + Math.ceil(BEAM.max / SHA)));
          const stop = texture(SHT, at).level(0).r;
          const out0 = length(w).mul(float(1).sub(t));
          vis.mulAssign(float(1).sub(T.smoothstep(stop.sub(0.15), stop.add(0.25), out0)));
          // the leaf: a rectangle on the hinge, open by its angle (a swinging one's angle now)
          const sw = b4.w;
          const ang = T.select(sw.greaterThan(-0.5), uDynO.element(int(max(sw, 0))).y, b5.w).toVar();
          If(b5.w.greaterThan(-0.5).and(vis.greaterThan(0)), () => {
            const Dl = X.mul(b6.x.negate().mul(T.cos(ang))).add(Z.mul(sin(ang))).toVar();
            const Nl = cross(Dl, Y);
            const Pr = b5.xyz.sub(Lp);
            const tl = dot(Pr, Nl).div(dot(w, Nl)).toVar();
            If(tl.greaterThan(0).and(tl.lessThan(1)), () => {
              const H = w.mul(tl).sub(Pr);
              const el = max(R.mul(float(1).sub(tl)), 0.012);
              const block = box(dot(H, Dl), float(-0.04), b6.y.add(0.04), el).mul(box(dot(H, Y), float(-0.04), b2.w.mul(2).add(0.04), el));
              vis.mulAssign(float(1).sub(block));
            });
            // (shut, or nearly, it lets nothing by)
            vis.mulAssign(clamp(ang.div(0.04), 0, 1));
          });
          const dw = length(w);
          const out = dw.mul(float(1).sub(t));
          const fade = float(1).sub(T.smoothstep(uShaft.y.mul(0.6), uShaft.y, out));
          // (a beam flagged in b6.w goes up and down with its light: a TV's picture; a door's swings by its leaf)
          const now = T.select(b6.w.greaterThan(0.5).and(sw.greaterThan(-0.5)), uDynO.element(int(max(sw, 0))).x, float(1));
          const amt = b0.w
            .mul(now)
            .mul(uShaft.x)
            .mul(pow(b6.z.div(max(dw, b6.z.mul(0.5))), 2))
            .mul(vis)
            .mul(fade)
            .mul(exp(sig.mul(out).mul(uShaft.z).negate()))
            .toVar();
          if (opts.beamTint) amt.mulAssign(opts.beamTint(vec4(tu, tv, b5.x, idf.sub(1))));
          each(amt, w.div(dw), idf);
        });
      });
    });
    });
  };

  // ---- the froxels
  const integ = vol3([FROX.w, FROX.h, FROX.d], false); // rgb what has been seen out to the end of the slice; a what shows through
  const uEye = uniform(new Vector3());
  const uFw = uniform(new Vector3());
  const uRt = uniform(new Vector3()); // scaled by tan of half the view across
  const uUp = uniform(new Vector3()); // and up
  const uWarm = uniform(new Vector3()); // the colours of the two lights, with their strength
  const uCold = uniform(new Vector3());
  const uAmb = uniform(new Vector3());
  const uLook = uniform(new Vector4()); // albedo, how much of the doors' light the cloud carries on deep, where in a slice, how much the billows shade themselves
  const uShade = uniform(new Vector4()); // the way to look for the shading cloud, and how dark it makes
  const ratio = FROX.far / FROX.near;

  // ---- the glow (see GLOW): the source, then a blur along x, y and z (z goes round, as the place does)
  const uGlow = uniform(new Vector4(0, 8, 0, 0)); // how much in the fog, how far it spreads (m), -, -
  const GA = opts.glow ? vol3(GLOW.d, true) : null,
    GB = opts.glow ? vol3(GLOW.d, true) : null,
    GC = opts.glow ? vol3(GLOW.d, true) : null;
  const nG = GLOW.d[0] * GLOW.d[1] * GLOW.d[2];
  const cellOf = () => {
    const i = instanceIndex;
    return uvec3(i.mod(uint(GLOW.d[0])), i.div(uint(GLOW.d[0])).mod(uint(GLOW.d[1])), i.div(uint(GLOW.d[0] * GLOW.d[1])));
  };
  const glowK: N[] = [];
  if (GA && GB && GC) {
    glowK.push(
      Fn(() => {
        If(instanceIndex.lessThan(uint(nG)), () => {
          const c = cellOf();
          const ctr = vec3(c).add(0.5).mul(GLOW.cell).add(gmin).toVar();
          const sum = vec3(0).toVar();
          // (eight points in the cell, so that a narrow beam is not missed)
          for (let k = 0; k < 8; k++) {
            const p = ctr.add(vec3(k & 1 ? 0.5 : -0.5, k & 2 ? 0.5 : -0.5, k & 4 ? 0.5 : -0.5).mul(GLOW.cell * 0.5)).toVar();
            const sig = cloud(p, false);
            const q = uvwOf(p);
            const la = texture3D(A, q).level(0);
            const lb = texture3D(B, q).level(0);
            const ls = texture3D(S, q).level(0);
            const beams = float(0).toVar();
            beamsAt(p, sig, (amt: N) => beams.addAssign(amt));
            const dyn = dynAt(p).reduce((acc: N, d: N) => acc.add(d.W).add(d.Ws.mul(uLook.y)), float(0));
            const w = la.x.mul(uShaft.w).add(beams).add(ls.x.mul(uLook.y)).add(dyn);
            sum.addAssign(uWarm.mul(w).add(uCold.mul(lb.x.add(ls.y))).mul(sig).mul(iso / 8));
          }
          textureStore(GA, c, vec4(sum, 1));
        });
      })().compute(nG),
    );
    const blur = (from: N, to: N, axis: number) =>
      Fn(() => {
        If(instanceIndex.lessThan(uint(nG)), () => {
          const c = cellOf();
          const at = vec3(c).add(0.5).div(vec3(...GLOW.d)).toVar();
          const sum = vec3(0).toVar(),
            wsum = float(0).toVar();
          for (let d = -GLOW.r; d <= GLOW.r; d++) {
            const off = [0, 0, 0];
            off[axis] = d / GLOW.d[axis];
            const w = exp(float(Math.abs(d) * GLOW.cell).div(uGlow.y).negate());
            // (off the sides of the place there is nothing; round z it comes back)
            const o = at.add(vec3(...off));
            const oa = o[["x", "y", "z"][axis]];
            const inside = axis === 2 ? float(1) : T.step(0, oa).mul(T.step(oa, 1));
            sum.addAssign(texture3D(from, o).level(0).rgb.mul(w).mul(inside));
            wsum.addAssign(w);
          }
          textureStore(to, c, vec4(sum.div(wsum), 1));
        });
      })().compute(nG);
    glowK.push(blur(GA, GB, 0), blur(GB, GC, 1), blur(GC, GA, 2));
  }
  /** the glow at p (rgb, already coloured), or nothing without it */
  const glowAt = (p: N) => (GA ? texture3D(GA, uvwOf(p)).level(0).rgb : vec3(0));
  // mirror: the grid for what the wet floor reflects. Drawn with the same eye and the same columns, but each column
  // is the ray that went down into the floor and on through it, which is the reflected ray turned over: below the
  // floor, look at the fog and the light at the point turned back up, and nothing before it gets there
  // the shafts, in every froxel at once (a pass of its own: walking them in the columns kept the card waiting)
  const makeShafts = (target: N, mirror: boolean) =>
    Fn(() => {
      If(instanceIndex.lessThan(uint(FROX.w * FROX.h * FROX.d)), () => {
        const x = instanceIndex.mod(uint(FROX.w)),
          y = instanceIndex.div(uint(FROX.w)).mod(uint(FROX.h)),
          i = instanceIndex.div(uint(FROX.w * FROX.h));
        const u = float(x).add(0.5).div(FROX.w).mul(2).sub(1);
        const v = float(1).sub(float(y).add(0.5).div(FROX.h).mul(2));
        const dirV = uFw.add(uRt.mul(u)).add(uUp.mul(v)).toVar();
        const flip = vec3(1, mirror ? -1 : 1, 1);
        const vd = normalize(dirV).mul(flip).toVar();
        const zFloor = mirror ? uEye.y.div(max(dirV.y.negate(), 1e-5)) : float(0);
        const z0 = pow(float(ratio), float(i).div(FROX.d)).mul(FROX.near);
        const z1 = pow(float(ratio), float(i).add(1).div(FROX.d)).mul(FROX.near);
        const shaft = float(0).toVar();
        // (none before the near fade: in slices deeper in log steps that is nearly half of them)
        If(z1.greaterThan(zFloor).and(z1.mul(length(dirV)).greaterThan(uShaftE.x)), () => {
          const zs = max(z0, zFloor).toVar();
          // (a slice far off is deep: one point in it hits a thin beam in some columns and misses it in the next,
          // and the beam is dashed. As many points as the slice is deep in 35 cm, up to a limit)
          const len = z1.sub(zs).mul(length(dirV));
          const n = clamp(T.ceil(len.div(0.35)), 1, mirror ? 3 : 6).toVar();
          const sig = cloud(uEye.add(dirV.mul(mix(zs, z1, 0.5))).mul(flip), false).toVar();
          Loop({ start: 0, end: int(n), type: "int", condition: "<" }, ({ i: k }: N) => {
            const zm = mix(zs, z1, float(k).add(uLook.z).div(n));
            const p = uEye.add(dirV.mul(zm)).mul(flip).toVar();
            beamsAt(p, sig, (amt: N, dir: N) => {
              shaft.addAssign(amt.mul(mix(hg(dot(dir, vd), 0.5), hg(dot(dir, vd), -0.1), 0.4)));
            });
          });
          // (and the near fog let off: a shaft round the eye only floods the picture; they read some way off)
          const zmid = mix(zs, z1, 0.5).mul(length(dirV));
          shaft.assign(shaft.div(n).mul(T.smoothstep(uShaftE.x, uShaftE.y, zmid)));
        });
        textureStore(target, uvec3(x, y, i), vec4(shaft, 0, 0, 1));
      });
    })().compute(FROX.w * FROX.h * FROX.d);
  const shaftTexK = vol3([FROX.w, FROX.h, FROX.d], false),
    shaftTexM = vol3([FROX.w, FROX.h, FROX.d], false);
  shaftTexK.minFilter = shaftTexK.magFilter = shaftTexM.minFilter = shaftTexM.magFilter = NearestFilter;
  const shaftK = makeShafts(shaftTexK, false),
    shaftM = makeShafts(shaftTexM, true);
  const makeFrox = (target: N, mirror: boolean) =>
    Fn(() => {
      const shaftTex = mirror ? shaftTexM : shaftTexK;
      If(instanceIndex.lessThan(uint(FROX.w * FROX.h)), () => {
        const x = instanceIndex.mod(uint(FROX.w)),
          y = instanceIndex.div(uint(FROX.w));
        const u = float(x).add(0.5).div(FROX.w).mul(2).sub(1);
        const v = float(1).sub(float(y).add(0.5).div(FROX.h).mul(2));
        const dirV = uFw.add(uRt.mul(u)).add(uUp.mul(v)).toVar();
        const dl = length(dirV);
        const flip = vec3(1, mirror ? -1 : 1, 1);
        const vd = dirV.div(dl).mul(flip).toVar();
        // where (in view depth) the ray goes into the floor; columns that never get there are never read
        // (looking up, it never does: those columns are left alone)
        const zFloor = mirror ? uEye.y.div(max(dirV.y.negate(), 1e-5)) : float(0);
        const used = mirror ? zFloor.lessThan(FROX.far * 4) : T.bool(true);
        const seen = vec3(0).toVar(),
          through = float(1).toVar();
        Loop(FROX.d, ({ i }: N) => {
          const z0 = pow(float(ratio), float(i).div(FROX.d)).mul(FROX.near);
          const z1 = pow(float(ratio), float(i).add(1).div(FROX.d)).mul(FROX.near);
          If(z1.greaterThan(zFloor).and(through.greaterThan(0.004)), () => {
            const zs = max(z0, zFloor);
            const zm = mix(zs, z1, uLook.z);
            const p = uEye.add(dirV.mul(zm)).mul(flip).toVar();
            const sig = cloud(p, true);
            // the billow's own shadow: the fog a little way toward the sky shades it (the baked light is too coarse
            // to tell a lump's top from its underside)
            const over = cloud(p.add(uShade.xyz), false);
            const shade = mix(float(1), exp(over.mul(uShade.w).negate()), uLook.w);
            const q = uvwOf(p);
            const la = texture3D(A, q).level(0).toVar();
            const lb = texture3D(B, q).level(0).toVar();
            const ls = texture3D(S, q).level(0).toVar();
            const wv = vec3(la.y, la.z, la.w),
              cv = vec3(lb.y, lb.z, lb.w);
            const wl = length(wv),
              cl = length(cv);
            const phW = mix(float(iso), hg(dot(wv, vd).div(max(wl, 1e-6)), 0.55), clamp(wl.div(max(la.x, 1e-6)), 0, 1));
            const phC = mix(float(iso), hg(dot(cv, vd).div(max(cl, 1e-6)), 0.45), clamp(cl.div(max(lb.x, 1e-6)), 0, 1));
            const dyn = dynAt(p).reduce((acc: N, d: N) => acc.add(d.W.mul(hg(dot(d.l, vd), 0.55))).add(d.Ws.mul(iso).mul(uLook.y)), float(0));
            const shaft = texture3D(shaftTex, vec3(float(x).add(0.5).div(FROX.w), float(y).add(0.5).div(FROX.h), float(i).add(0.5).div(FROX.d))).level(0).r;
            const lin = uWarm
              .mul(
                la.x
                  .mul(phW)
                  .mul(uShaft.w)
                  .add(shaft)
                  .add(ls.x.mul(iso * 1).mul(uLook.y))
                  .add(dyn),
              )
              .add(uCold.mul(lb.x.mul(phC).add(ls.y.mul(iso))).mul(shade))
              .add(GA ? uAmb.add(glowAt(p).mul(uGlow.x)) : uAmb);
            const len = z1.sub(zs).mul(dl);
            const tr = exp(sig.mul(len).negate());
            seen.addAssign(lin.mul(uLook.x).mul(through).mul(float(1).sub(tr)));
            through.mulAssign(tr);
          });
          If(used, () => {
            textureStore(target, uvec3(x, y, uint(i)), vec4(seen, through));
          });
        });
      });
    })().compute(FROX.w * FROX.h);
  const froxK = makeFrox(integ, false);
  const integM = vol3([FROX.w, FROX.h, FROX.d], false);
  const froxM = makeFrox(integM, true);

  /** what fog to put over a pixel at screen uv whose surface is `z` metres ahead: vec4(light added, what shows);
   *  mirror: over what the floor there reflects, `z` the whole way, down to the floor and back up */
  const fogAt = (uv: N, z: N, mirror = false) => {
    const f = log(z.div(FROX.near)).div(Math.log(ratio)).mul(FROX.d);
    const w = clamp(f.sub(0.5).div(FROX.d), 0.5 / FROX.d, 1 - 0.5 / FROX.d);
    return texture3D(mirror ? integM : integ, vec3(uv.x, uv.y, w)).level(0);
  };

  /** the light on the floor at p: the doorways' from the floor's own map, the rest from the volume */
  const floorLight = (p: N) => {
    const fm = texture(FL, vec2(p.x.sub(GMIN[0]).div(GSIZE[0]), p.z.div(PERIOD)))
      .level(0)
      .toVar();
    const up = p.add(vec3(0, 0.32, 0));
    const q = uvwOf(up);
    const lb = texture3D(B, q).level(0).toVar();
    const ls = texture3D(S, q).level(0).toVar();
    // (the swinging doors' share of the floor's own map, by how open the door of that slot here is)
    const fd = texture(FLD, vec2(p.x.sub(GMIN[0]).div(GSIZE[0]), p.z.div(PERIOD)))
      .level(0)
      .toVar();
    const ds = dynAt(up);
    const ew = fm.r
      .add(fd.x.mul(ds[0].o))
      .add(fd.y.mul(ds[1].o))
      .add(fd.z.mul(ds[2].o))
      .add(fd.w.mul(ds[3].o))
      .add(ds.reduce((acc: N, d: N) => acc.add(d.Ws), ls.x).mul(0.25));
    const ec = max(lb.x.add(lb.z.mul(2)), 0)
      .add(ls.y)
      .mul(0.25);
    return uWarm.mul(ew).add(uCold.mul(ec)).add(uAmb.mul(TAU));
  };

  /** the light falling on a surface at p facing n, from the baked volume: vec3 of warm and cold, already coloured */
  const surfaceLight = (p: N, n: N) => {
    const q = uvwOf(p.add(n.mul(0.32)));
    const la = texture3D(A, q).level(0).toVar();
    const lb = texture3D(B, q).level(0).toVar();
    const ls = texture3D(S, q).level(0).toVar();
    const dyn = dynAt(p.add(n.mul(0.32))).reduce((acc: N, d: N) => acc.add(max(d.W.mul(dot(n, d.l).mul(2).add(1)), 0)).add(d.Ws), float(0));
    const ew = max(la.x.add(dot(n, vec3(la.y, la.z, la.w)).mul(2)), 0)
      .add(dyn)
      .add(ls.x)
      .mul(0.25);
    const ec = max(lb.x.add(dot(n, vec3(lb.y, lb.z, lb.w)).mul(2)), 0)
      .add(ls.y)
      .mul(0.25);
    return uWarm.mul(ew).add(uCold.mul(ec)).add(uAmb.mul(TAU));
  };

  return {
    uShaft,
    uShaftE,
    setBeams,
    beamsAt,
    uA,
    uB,
    uD,
    uWind,
    uBake,
    uOct,
    uSlab,
    uEye,
    uFw,
    uRt,
    uUp,
    uWarm,
    uCold,
    uAmb,
    uLook,
    uShade,
    A,
    B,
    S,
    DY,
    FL,
    uDynC,
    uDynO,
    setDynIdx,
    dynAt,
    integ,
    integM,
    bake,
    froxK,
    froxM,
    shaftK,
    shaftM,
    fogAt,
    surfaceLight,
    floorLight,
    glowK,
    glowAt,
    uGlow,
    cloud,
  };
}
