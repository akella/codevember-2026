// The clouds' light kept up with them as they move: what the worker works out once at the start (bake.worker.ts) done
// here on the card, a little every frame, each time going on from the last frame's answer.
//
// Each frame: which clouds reach each cell; the clouds as the light sees them (coarse); how much cloud the sun has
// come through to each cell (one cell further down its way each pass); how far each cell is from the nearest cloud
// (for the march's strides); and the scattered light, as sixteen beams through every cell, each taking what the cell
// up its way had, losing some to the cloud there and gaining what that cloud sends out, which is the mean of all the
// beams through it and the sun's own light. Stone throws back what comes at its faces.
import * as TSL from "three/tsl";
import { HalfFloatType, NearestFilter, RGBAFormat, Storage3DTexture, UnsignedByteType, Vector4, type Data3DTexture, type WebGPURenderer } from "three/webgpu";
import { GAIN } from "./bake.worker";
import { dimsOf, grid, stackLow, stackMax, type V3 } from "./plan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { Fn, If, Loop, uniformArray, instanceIndex, textureStore, texture3D, float, int, uint, vec2, vec3, vec4, uvec3, ivec3, max, min, abs, dot, exp, smoothstep, select, clamp, ceil, length, mix } = TSL as any;

export const DIRS = 16; // beams through a cell
export const ROWS = 4; // rows of a cloud's place in the list

/* eslint-disable @typescript-eslint/no-explicit-any */
export type LiveIn = {
  renderer: WebGPURenderer;
  most: number; // clouds in the list
  uTheir: any; // their places: ROWS rows each
  uEdge: any;
  uSunG: any;
  uHold: any;
  uRho: any;
  uUnder: any;
  srcLow: Data3DTexture;
  srcMax: Data3DTexture;
  maskTex: Data3DTexture;
  stoneTex: Data3DTexture;
  sunTex: Data3DTexture;
  flowTex: Data3DTexture; // how far aside to read the clouds, for the wind going round the stone
  uAround: any;
  around: boolean;
  // stone that moves (boxes turned any way, four rows each: middle and half size along, the three ways along it
  // with the other two half sizes): its shadow through the air is then worked out here every frame
  uBoxes?: any;
  boxes?: number;
  // stone that repeats across the block and slides along it: its shadow through the air, worked out once, and how far
  // along it has slid (of the block's width). The wind's map slides with it, and stoneTex (which must then repeat).
  stoneSun?: Data3DTexture;
  uSlide?: any;
  // and the air it keeps about itself: how much less cloud there is close to it (sliding with it)
  halo?: Data3DTexture;
  uAway?: any;
};

export function makeLive(o: LiveIn) {
  const NS = dimsOf(grid.sun);
  const NL = dimsOf(grid.light);
  const make = (d: V3, half: boolean, nearest = false) => {
    const t = new Storage3DTexture(d[0], d[1], d[2]);
    t.format = RGBAFormat;
    t.type = half ? HalfFloatType : UnsignedByteType;
    if (nearest) t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    return t;
  };
  const dens = make(NS, false); // r: the cloud, soft; g: cut to what the light takes it for
  const who = make(NL, false, true); // the clouds reaching the cell: the four with most there
  const who2 = make(NL, false, true); // and the next four (where clouds crowd, four are not all of them)
  const skip = [make(NL, false, true), make(NL, false, true)]; // cells to the nearest cloud
  const tau = [make(NL, true), make(NL, true)]; // cloud between the cell and the sun, m
  const BD: V3 = [NL[0], NL[1], (NL[2] * DIRS) / 2];
  const beam = [make(BD, true), make(BD, true)]; // the beams: two to a texel, eight blocks along z
  const send = make(NL, true); // rg: what a cell sends out each way (sun's, sky's); ba: the light there
  const light = make(NL, true); // rg: the light there, for the picture
  const shade = o.boxes ? make(NL, false) : null; // r: whether the sun gets there past the moving stone

  // the beams' ways: spread evenly
  const dirs: V3[] = [];
  for (let di = 0; di < DIRS; di++) {
    const y = 1 - (2 * di + 1) / DIRS;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const an = di * 2.399963 + 0.7;
    dirs.push([r * Math.cos(an), y, r * Math.sin(an)]);
  }
  const uDirs = uniformArray(dirs.map((d) => new Vector4(d[0], d[1], d[2], 0)));

  let kernels: any = null;
  const build = () => {
    const gmin = vec3(...grid.min);
    const gsize = vec3(...grid.size);
    const coords = (d: V3) => uvec3(instanceIndex.mod(uint(d[0])), instanceIndex.div(uint(d[0])).mod(uint(d[1])), instanceIndex.div(uint(d[0] * d[1])));
    const at = (c: any, h: number) => vec3(c).add(0.5).mul(h).add(gmin);
    const uvw = (p: any) => p.sub(gmin).div(gsize);
    const read = (t: any, q: any) => texture3D(t, q).level(0);
    const kernel = (d: V3, body: (c: any) => void) => {
      const n = d[0] * d[1] * d[2];
      return Fn(() => {
        If(instanceIndex.lessThan(uint(n)), () => {
          body(coords(d).toVar());
        });
      })().compute(n);
    };
    const row = (id: any, k: number) => o.uTheir.element(id.mul(ROWS).add(k));
    // where the air at a place would be had the stone not turned the wind: the clouds are read there
    const slid = (q: any) => (o.uSlide ? q.add(vec3(o.uSlide, 0, 0)) : q);
    const drifted = (p: any) => {
      if (!o.around) return p;
      const f = read(o.flowTex, slid(uvw(p))).toVar();
      return p.add(vec3(f.x, f.y, f.z).mul(o.uAround));
    };
    // a place, in a cloud's own cells
    const local = (p: any, A: any, B: any, C: any) => {
      const d = p.sub(A.xyz);
      return vec3(d.x.mul(B.x).add(d.z.mul(B.y)).mul(A.w).add(C.x.mul(0.5)), d.y.mul(B.z), d.z.mul(B.x).sub(d.x.mul(B.y)).mul(A.w).add(C.z.mul(0.5)));
    };
    const halfL = [0.5 / NL[0], 0.5 / NL[1], 0.5 / NL[2]];
    // (between the outermost cells' middles: further out there is nothing to read)
    const within = (q: any) => {
      const a = min(min(q.x.sub(halfL[0]), q.y.sub(halfL[1])), q.z.sub(halfL[2]));
      const b = min(min(float(1 - halfL[0]).sub(q.x), float(1 - halfL[1]).sub(q.y)), float(1 - halfL[2]).sub(q.z));
      return min(a, b).greaterThan(-1e-4);
    };

    // ---- which clouds reach each of the light's cells: the four that have most there ----
    const whoK = kernel(NL, (c) => {
      const here = at(c, grid.light);
      const p = drifted(here).toVar();
      // (the cell's own reach: half of it, and as much again as the wind's map spreads its reading place)
      const reach = o.around
        ? read(o.flowTex, slid(uvw(here)))
            .a.mul(o.uAround)
            .add(0.45)
        : float(0.45);
      const s = [0, 1, 2, 3, 4, 5, 6, 7].map(() => float(0).toVar());
      const ids = [0, 1, 2, 3, 4, 5, 6, 7].map(() => float(0).toVar());
      Loop(o.most, ({ i }: any) => {
        const A = row(i, 0);
        const B = row(i, 1);
        const C = row(i, 2);
        const E = row(i, 3);
        If(C.w.greaterThan(0.02), () => {
          const l = local(p, A, B, C);
          // (the cell's own reach, and the coarse cells', in the cloud's cells)
          const m = max(A.w, B.z).mul(reach).add(16);
          const lo = min(min(l.x, l.y), l.z).add(m);
          const hi = max(max(l.x.sub(C.x), l.y.sub(C.y)), l.z.sub(C.z)).sub(m);
          If(lo.greaterThan(0).and(hi.lessThan(0)), () => {
            const t = clamp(l.div(16), vec3(0.5), ceil(C.xyz.div(16)).sub(0.5));
            const v = read(o.srcMax, t.add(vec3(0, 0, E.y)).div(vec3(...stackMax.size)))
              .r.mul(C.w)
              .toVar();
            const idf = float(i).add(1);
            const put = (k: number) => () => {
              for (let j = 7; j > k; j--) {
                s[j].assign(s[j - 1]);
                ids[j].assign(ids[j - 1]);
              }
              s[k].assign(v);
              ids[k].assign(idf);
            };
            If(v.greaterThan(0.01), () => {
              If(v.greaterThan(s[0]), put(0))
                .ElseIf(v.greaterThan(s[1]), put(1))
                .ElseIf(v.greaterThan(s[2]), put(2))
                .ElseIf(v.greaterThan(s[3]), put(3))
                .ElseIf(v.greaterThan(s[4]), put(4))
                .ElseIf(v.greaterThan(s[5]), put(5))
                .ElseIf(v.greaterThan(s[6]), put(6))
                .ElseIf(v.greaterThan(s[7]), put(7));
            });
          });
        });
      });
      textureStore(who, c, vec4(ids[0], ids[1], ids[2], ids[3]).div(255));
      textureStore(who2, c, vec4(ids[4], ids[5], ids[6], ids[7]).div(255));
    });

    // ---- the clouds, coarse: joined as the page joins them, from their files made a quarter as fine ----
    const densK = kernel(NS, (c) => {
      const here = at(c, grid.sun);
      const q = uvw(here);
      const p = drifted(here).toVar();
      const gone = float(1).toVar();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const join = (w: any) => {
        for (const ch of ["r", "g", "b", "a"]) {
          const id = int(w[ch]);
          If(id.greaterThan(0), () => {
            const n = id.sub(1);
            const A = row(n, 0);
            const B = row(n, 1);
            const C = row(n, 2);
            const E = row(n, 3);
            const l = local(p, A, B, C);
            const lo = min(min(l.x, l.y), l.z);
            const hi = max(max(l.x.sub(C.x), l.y.sub(C.y)), l.z.sub(C.z));
            If(lo.greaterThan(0.5).and(hi.lessThan(-0.5)), () => {
              const t = clamp(l.div(4), vec3(0.5), ceil(C.xyz.div(4)).sub(0.5));
              gone.mulAssign(float(1).sub(read(o.srcLow, t.add(vec3(0, 0, E.x)).div(vec3(...stackLow.size))).r.mul(C.w)));
            });
          });
        }
      };
      const w = read(who, q).mul(255).add(0.5).toVar();
      join(w);
      // (the next four only where the first four are all taken)
      If(w.a.greaterThan(1), () => join(read(who2, q).mul(255).add(0.5).toVar()));
      const kept = o.halo
        ? read(o.maskTex, q).r.mul(
            float(1).sub(
              float(1)
                .sub(smoothstep(o.uAway.y, o.uAway.z, read(o.halo, slid(q)).r.mul(4)))
                .mul(o.uAway.x),
            ),
          )
        : read(o.maskTex, q).r;
      const raw = float(1).sub(gone).mul(kept);
      const cut = smoothstep(o.uEdge.x, o.uEdge.y, raw.mul(raw).mul(GAIN));
      textureStore(dens, c, vec4(raw, cut, 0, 1));
    });

    // ---- how much cloud the sun has come through: what the cell up its way had, and this cell's own ----
    const tauK = [0, 1].map((n) =>
      kernel(NL, (c) => {
        const p = at(c, grid.light);
        const s = o.uSunG;
        const step = float(grid.light).div(max(max(abs(s.x), abs(s.y)), abs(s.z)));
        const uq = uvw(p.add(s.mul(step)));
        const before = select(within(uq), read(tau[n], uq).r, 0.0);
        textureStore(tau[1 - n], c, vec4(before.add(read(dens, uvw(p)).g.mul(step)), 0, 0, 1));
      }),
    );

    // ---- how many cells to the nearest cloud: one more than the least about it ----
    const skipK = [0, 1].map((n) =>
      kernel(NL, (c) => {
        const ci = ivec3(c);
        const cloudy = read(dens, uvw(at(c, grid.light))).g.greaterThan(0.0005);
        const least = float(1).toVar();
        const prev = texture3D(skip[n]);
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy && !dz) continue;
              least.assign(min(least, prev.load(clamp(ci.add(ivec3(dx, dy, dz)), ivec3(0), ivec3(NL[0] - 1, NL[1] - 1, NL[2] - 1))).r));
            }
        textureStore(skip[1 - n], c, vec4(select(cloudy, 0.0, min(least.mul(255).add(1), 60).div(255)), 0, 0, 1));
      }),
    );

    // ---- the moving stone's shadow: from each cell toward the sun, does the way cross any of its boxes? ----
    const shadeK = shade
      ? kernel(NL, (c) => {
          const p = at(c, grid.light);
          const s = o.uSunG;
          const open = float(1).toVar();
          Loop(o.boxes, ({ i }: any) => {
            const A = o.uBoxes.element(i.mul(4));
            const B = o.uBoxes.element(i.mul(4).add(1));
            const C = o.uBoxes.element(i.mul(4).add(2));
            const D = o.uBoxes.element(i.mul(4).add(3));
            const r = p.sub(A.xyz);
            // (the cell and the sun's way, in the box's own frame; then the three pairs of faces)
            const from = vec3(dot(r, B.xyz), dot(r, C.xyz), dot(r, D.xyz));
            const way = vec3(dot(s, B.xyz), dot(s, C.xyz), dot(s, D.xyz));
            const safe = select(abs(way).lessThan(vec3(1e-5)), vec3(1e-5), way);
            const half = vec3(A.w, B.w, C.w);
            const t1 = half.negate().sub(from).div(safe);
            const t2 = half.sub(from).div(safe);
            const lo = min(t1, t2);
            const hi = max(t1, t2);
            const enter = max(max(lo.x, lo.y), lo.z);
            const leave = min(min(hi.x, hi.y), hi.z);
            If(leave.greaterThan(max(enter, 0.05)), () => {
              open.assign(0);
            });
          });
          textureStore(shade, c, vec4(open, 0, 0, 1));
        })
      : null;

    // ---- what each cell sends out, from the beams through it ----
    const PI4 = 4 * Math.PI;
    const directAt = (q: any) => exp(read(tau[0], q).r.mul(o.uHold).negate()).mul(shade ? read(shade, q).r : o.stoneSun ? read(o.stoneSun, slid(q)).r : read(o.sunTex, q).g);
    // Stone that slides is read where it has got to, between its cells; and a cell is then stone by as much as it is
    // full of it (so a cell goes over from air to stone little by little as the stone comes into it: nothing flickers)
    const soft = !!o.uSlide;
    const stone = (q: any) => {
      const s = read(o.stoneTex, soft ? slid(q) : q);
      const raw = s.rgb.mul(255).sub(128).div(127);
      const cov = s.a;
      return { nrm: soft ? raw.div(max(length(raw), 0.35)) : raw, cov, by: soft ? smoothstep(0.25, 0.75, cov) : select(cov.greaterThanEqual(0.5), 1.0, 0.0) };
    };
    const sendK = [0, 1].map((n) =>
      kernel(NL, (c) => {
        const p = at(c, grid.light);
        const q = uvw(p);
        const { nrm, cov, by } = stone(q);
        const faced = length(nrm).greaterThan(0.3);
        const aS = float(0).toVar();
        const aK = float(0).toVar();
        const fS = float(0).toVar();
        const fK = float(0).toVar();
        const from = texture3D(beam[n]);
        for (let t = 0; t < DIRS / 2; t++) {
          const v = from.load(ivec3(int(c.x), int(c.y), int(c.z).add(t * NL[2])));
          for (let e = 0; e < 2; e++) {
            // (one part at a time: this card's compiler gives up on two taken together from what was read)
            const vS = e ? v.z : v.x;
            const vK = e ? v.w : v.y;
            aS.addAssign(vS);
            aK.addAssign(vK);
            const wt = max(dot(vec3(...dirs[2 * t + e]), nrm).negate(), 0);
            fS.addAssign(wt.mul(vS));
            fK.addAssign(wt.mul(vK));
          }
        }
        const direct = directAt(q)
          .div(max(float(1).sub(cov), 0.125))
          .min(1);
        const onFace = max(dot(nrm, o.uSunG), 0).mul(directAt(uvw(p.add(nrm.mul(1.2 * grid.light)))));
        const wq = PI4 / DIRS;
        const stS = select(faced, o.uRho.div(Math.PI).mul(onFace.add(fS.mul(wq))), 0.0);
        const stK = select(faced, o.uRho.div(Math.PI).mul(fK.mul(wq)), 0.0);
        const airS = direct.div(PI4).add(aS.div(DIRS)).mul(0.997);
        const airK = aK.div(DIRS).mul(0.997);
        textureStore(send, c, vec4(mix(airS, stS, by), mix(airK, stK, by), aS.mul(PI4 / DIRS).mul(float(1).sub(by)), aK.mul(PI4 / DIRS).mul(float(1).sub(by))));
      }),
    );

    // ---- the beams, a cell further on ----
    const skyIn = 1 / (2 * Math.PI);
    const beamK = [0, 1].map((n) =>
      kernel(BD, (c) => {
        const tile = c.z.div(uint(NL[2]));
        const cell = uvec3(c.x, c.y, c.z.mod(uint(NL[2])));
        const p = at(cell, grid.light);
        const q = uvw(p);
        const j4 = read(send, q);
        const j = vec2(j4.x, j4.y);
        const dn = read(dens, q).g;
        const { nrm, by } = stone(q);
        const outs: any[] = [];
        for (let e = 0; e < 2; e++) {
          const d4 = uDirs.element(int(tile).mul(2).add(e));
          const d = vec3(d4.x, d4.y, d4.z).toVar();
          const step = float(grid.light).div(max(max(abs(d.x), abs(d.y)), abs(d.z)));
          const uq = uvw(p.sub(d.mul(step)));
          const up = read(
            beam[n],
            vec3(
              uq.x,
              uq.y,
              float(tile)
                .add(uq.z)
                .div(DIRS / 2),
            ),
          );
          const inflow = vec2(0, select(d.y.lessThan(0), float(skyIn), o.uUnder.mul(skyIn)));
          const u = select(within(uq), e ? vec2(up.z, up.w) : vec2(up.x, up.y), inflow);
          const air = u
            .sub(j)
            .mul(exp(o.uHold.mul(dn).mul(step).negate()))
            .add(j);
          const f = dot(d, nrm);
          const st = select(f.lessThan(-0.001), u, select(f.greaterThan(0.001), j, vec2(0)));
          outs.push(mix(air, st, by));
        }
        textureStore(beam[1 - n], c, vec4(outs[0], outs[1]));
      }),
    );

    // ---- the light for the picture: in stone, what the air beside it has, so that reading near a face is not dark ----
    const fillK = kernel(NL, (c) => {
      const ci = ivec3(c);
      const top = ivec3(NL[0] - 1, NL[1] - 1, NL[2] - 1);
      const st = texture3D(o.stoneTex);
      const sd = texture3D(send);
      const acc = vec2(0).toVar();
      const m = float(0).toVar();
      for (const off of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
      ]) {
        const cj = clamp(ci.add(ivec3(...off)), ivec3(0), top);
        const open = soft ? float(1).sub(stone(uvw(at(c, grid.light).add(vec3(...off).mul(grid.light)))).by) : select(st.load(cj).a.lessThan(0.5), 1.0, 0.0);
        const got = sd.load(cj);
        acc.addAssign(vec2(got.z, got.w).mul(open));
        m.addAssign(open);
      }
      const me = sd.load(ci);
      const out = soft ? mix(vec2(me.z, me.w), acc.div(max(m, 0.3)), stone(uvw(at(c, grid.light))).by) : select(st.load(ci).a.greaterThanEqual(0.5), acc.div(max(m, 1)), vec2(me.z, me.w));
      textureStore(light, c, vec4(out, 0, 1));
    });
    return { whoK, densK, tauK, skipK, sendK, beamK, fillK, shadeK };
  };

  let frame = 0;
  // one frame's worth: `rounds` times round the beams
  const step = (rounds = 1) => {
    kernels ??= build();
    const k = kernels;
    const list = [];
    if (frame % 4 === 0 && !off.who) list.push(k.whoK);
    if (!off.dens) list.push(k.densK);
    if (!off.tau) list.push(k.tauK[0], k.tauK[1]);
    if (k.shadeK && !off.shade) list.push(k.shadeK);
    if (frame % 2 === 0 && !off.skip) list.push(k.skipK[0], k.skipK[1]);
    if (!off.beam) for (let r = 0; r < rounds; r++) list.push(k.sendK[0], k.beamK[0], k.sendK[1], k.beamK[1]);
    if (!off.fill) list.push(k.fillK);
    if (list.length) o.renderer.compute(list);
    frame++;
  };
  // (off: parts left out, for measuring what each costs. The beams every other frame was tried: 0.45 ms of 1, but
  // the light under the moving stone falls a frame further behind, and 1% of the picture shows it)
  const off: Record<string, boolean> = {};
  return { dens, who, who2, skip: skip[0], tau: tau[0], light, shade, step, dirs, off };
}
