/**
 * A night shore of wet black sand full of glowing plankton, for the burrowers to swim under: it lights up where
 * they disturb it, and only there.
 *
 *  - The glow map: a grid fixed in the world and wrapped about the eye (as wool.ts's dent map), each cell holding
 *    how hard its plankton is flashing now, the afterglow that follows a flash, and how far the sand is moved
 *    (a mound over a swimmer, a crater where one breaks the top, healing). A body near the top excites what is round
 *    it (more as it goes faster, much more as it bursts out or dives in), and a dive or a rise sends a ring out over
 *    the sand. Everything fades in a few seconds, so the map forgets: a lap that repeats repeats it too.
 *  - Not all of the sand glows: what lives in it is in drifts and threads (a noise field, fixed in the world, that
 *    repeats every `lap` metres), and of the specks in a drift most are faint and a few bright.
 *  - The specks: a jittered lattice of points on the top, worked out every frame from the map (nothing of them is
 *    kept), drawn as discs of their own blur (`glints`), by a pass of their own after the lens.
 *  - Sparks: what a burst throws up flies glowing, lands and goes out; drawn as streaks along their flight.
 *  - The sand: a mesh of the top, near black, wet (it mirrors what shines on it), lit by the plankton round it, by
 *    the burrowers' own light (`emit`), and a little by the moon.
 */
import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  storage,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  cameraProjectionMatrix,
  cameraViewMatrix,
} from "three/tsl";
import {
  AdditiveBlending,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
  Vector4,
  type WebGPURenderer,
} from "three/webgpu";
import { heightNode } from "./ground";
import { env } from "./env";

export type ShoreShape = {
  back: number;
  front: number;
  zMin: number;
  zMax: number;
  bodies: number;
  /** the ground repeats every this many metres along x: so do the drifts and the specks */
  lap: number;
  /** seconds a lap (the specks' own twinkling repeats with it) */
  seconds: number;
};

export type ShoreLight = {
  moon: any;
  moonColour: any;
  sky: any;
  /** the plankton's colour */
  glow: any;
  /** the burrowers' own light: where (xyz, w its size) and its colour times power */
  emitAt: any[];
  emitColour: any[];
};

/** how many dives and rises are remembered for their rings */
export const RINGS = 10;

/** sceneViewZ: the scene pass's view z where a glint is drawn (what is in front of it hides it) */
export function createShore(shape: ShoreShape, light: ShoreLight, sceneViewZ: any) {
  const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));

  // ---- the map: a whole number of cells a lap, so a cell's world column comes round to the same ground
  const cs = shape.lap / Math.round(shape.lap / 0.1);
  const cellsPerLap = Math.round(shape.lap / cs);
  const x0 = shape.back + 4;
  const W = Math.ceil((shape.back + shape.front + 8) / cs);
  const spanX = W * cs;
  const zLow = shape.zMin - 3;
  const cz = 0.1;
  const R = Math.ceil((shape.zMax - shape.zMin + 6) / cz);
  const init = new Float32Array(W * R * 4);
  for (let i = 0; i < W * R; i++) init[i * 4 + 3] = -1e7;
  const cells = instancedArray(init, "vec4"); // flash, afterglow, how far the top is moved, the world column now in it
  const drift = instancedArray(W * R, "float"); // how much lives there (0..~1.5)
  const shine = instancedArray(W * R, "float"); // the light it gives, blurred: what the sand is lit by
  const cellsR = storage(cells.value, "vec4", W * R).toReadOnly();
  const driftR = storage(drift.value, "float", W * R).toReadOnly();
  const shineR = storage(shine.value, "float", W * R).toReadOnly();

  const u = {
    dt: uniform(1 / 60),
    frame: uniform(0, "uint"),
    eyeX: uniform(0),
    heal: uniform(0.8),
    /** how readily it flashes, how long a flash lasts and the afterglow */
    excite: uniform(5),
    flashFor: uniform(0.35),
    glowFor: uniform(1.3),
    /** how much further than a body's own size it is felt */
    reach: uniform(0.65),
    /** how bright the specks are, the glow between them, and the ones twinkling by themselves */
    specks: uniform(1),
    milk: uniform(0.07),
    twinkle: uniform(0.35),
    /** sparks thrown, a frame, for each unit of a body's kick */
    throwing: uniform(0.3),
    /** plankton swept along in their wake (the long threads of light) */
    sweeping: uniform(1),
    /** the lens: where it is sharp, how deep that is, how wide the blur (pixels at twice the distance) */
    focus: uniform(16),
    sharp: uniform(3),
    aperture: uniform(26),
    screen: uniform(new Vector2(1, 1)),
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
    rings: Array.from({ length: RINGS }, () => uniform(new Vector4(0, 0, -99, 0))),
  };
  const firstColumn = () => floor(u.eyeX.sub(x0).div(cs));

  /** what lives at a world point: drifts, and threads through them (periodic along x every lap) */
  const driftAt = (x: any, z: any): any => {
    const R = shape.lap / (2 * Math.PI);
    const th = x.mul((2 * Math.PI) / shape.lap);
    const p = vec3(cos(th).mul(R), sin(th).mul(R), z.mul(1.6));
    const warp = vec3(
      mx_noise_float(p.mul(0.18).add(vec3(3.1, 0, 0))),
      mx_noise_float(p.mul(0.18).add(vec3(0, 7.7, 0))),
      mx_noise_float(p.mul(0.18).add(vec3(0, 0, 1.9))),
    ).mul(2.2);
    const q = p.add(warp);
    const patch = smoothstep(-0.35, 0.45, mx_noise_float(q.mul(0.11).add(vec3(5.3, 1.1, 0))));
    const thread = pow(float(1).sub(abs(mx_noise_float(q.mul(0.42)))), 7);
    const fine = pow(float(1).sub(abs(mx_noise_float(q.mul(1.3).add(vec3(2, 2, 2))))), 5);
    return patch.mul(thread.mul(1.4).add(fine.mul(0.4)).add(0.035)).add(0.006);
  };

  const step = Fn(() => {
    const idx = instanceIndex;
    const i = float(idx.mod(uint(W)));
    const j = float(idx.div(uint(W)));
    const c0 = firstColumn();
    const c = c0.add(fmod(i.sub(c0), W));
    const x = c.add(0.5).mul(cs);
    const z = j.add(0.5).mul(cz).add(zLow);
    const cell = cells.element(idx);
    const fresh = abs(cell.w.sub(c)).lessThan(0.5);
    If(fresh.not(), () => {
      drift.element(idx).assign(driftAt(x, z));
    });
    const flash = select(fresh, cell.x, float(0)).toVar();
    const after = select(fresh, cell.y, float(0)).toVar();
    const off = select(fresh, cell.z, float(0)).toVar();
    off.assign(off.mul(exp(u.dt.mul(u.heal).negate())));
    const ground = heightNode(x, z);
    const top = ground.add(off);
    const s = float(0).toVar();
    for (const [k, b] of u.at.entries()) {
      const mv = u.moving[k];
      const r = length(vec2(x, z).sub(b.xz));
      const rad = b.w;
      const dy = b.y.sub(ground);
      // (felt round it: hardest at its surface, more the faster it goes and the harder it pushes)
      const d = length(vec3(x, top, z).sub(b.xyz));
      const near = smoothstep(rad.add(u.reach), rad.mul(0.7), d);
      s.addAssign(near.mul(length(mv.xyz).mul(0.12).add(mv.w.mul(0.45)).add(0.25)));
      // the sand: through the top it is pressed to the body's underside, with a ridge round it
      If(abs(dy).lessThan(rad), () => {
        const rs = sqrt(max(rad.mul(rad).sub(dy.mul(dy)), 0));
        If(r.lessThan(rs), () => {
          const under = b.y.sub(sqrt(max(rad.mul(rad).sub(r.mul(r)), 0))).sub(ground);
          off.assign(min(off, max(under, -0.7)));
        });
        const ring = smoothstep(rs, rs.add(0.25), r).mul(smoothstep(rs.add(1.0), rs.add(0.3), r));
        const want = ring.mul(rad).mul(0.2);
        If(want.greaterThan(off), () => {
          off.assign(mix(off, want, min(u.dt.mul(5), 1)));
        });
      }).ElseIf(dy.lessThan(0), () => {
        // under it, out of sight: it pushes up a mound that goes with it
        const want = exp(r.div(rad.mul(1.25)).pow(2).negate()).mul(rad).mul(0.2).mul(smoothstep(rad.add(1.4), rad, dy.negate()));
        If(want.greaterThan(off), () => {
          off.assign(mix(off, want, min(u.dt.mul(8), 1)));
        });
      });
    }
    // the rings a dive or a rise sends out: fast, then slowing; thinning and fading as they go
    for (const g of u.rings) {
      const age = env.time.sub(g.z);
      If(age.greaterThan(0).and(age.lessThan(3.5)), () => {
        const r = length(vec2(x, z).sub(g.xy));
        const out = float(0.8).add(float(3.6).mul(float(1).sub(exp(age.div(0.75).negate()))));
        const w = age.mul(0.3).add(0.18);
        s.addAssign(
          exp(r.sub(out).div(w).pow(2).negate())
            .mul(g.w)
            .mul(exp(age.div(1.1).negate()))
            .mul(2.5),
        );
      });
    }
    flash.assign(min(flash.add(s.mul(u.excite).mul(u.dt).mul(max(float(1.6).sub(flash), 0))), 1.6));
    after.assign(min(after.add(flash.mul(u.dt).mul(0.9)), 1.4));
    flash.assign(flash.mul(exp(u.dt.div(u.flashFor).negate())));
    after.assign(after.mul(exp(u.dt.div(u.glowFor).negate())));
    cell.assign(vec4(flash, after, off, c));
  })().compute(W * R);

  /** a cell's index, if the cell at this world column and row is in the map now (else -1 via ok) */
  const cellIndex = (cx: any, cz2: any) => {
    const i = fmod(cx, W);
    const jj = min(max(cz2, 0), R - 1);
    return uint(jj.mul(W).add(i));
  };
  /** bilinear read of (flash, afterglow, offset, drift) at a world point */
  const readAt = (x: any, z: any, cellsB: any, driftB: any): any => {
    const fx = x.div(cs).sub(0.5);
    const fz = z.sub(zLow).div(cz).sub(0.5);
    const ix = floor(fx);
    const iz = floor(fz);
    const tx = fx.sub(ix);
    const tz = fz.sub(iz);
    const read = (cx: any, czz: any) => {
      const k = cellIndex(cx, czz);
      const v = cellsB.element(k);
      const ok = abs(v.w.sub(cx)).lessThan(0.5);
      return select(ok, vec4(v.xyz, driftB.element(k)), vec4(0));
    };
    const a = mix(read(ix, iz), read(ix.add(1), iz), tx);
    const b = mix(read(ix, iz.add(1)), read(ix.add(1), iz.add(1)), tx);
    return mix(a, b, tz);
  };
  const lightOf = (m: any) => m.x.add(m.y.mul(0.5)).mul(m.w);

  // the light each cell gives, blurred over half a metre: what lights the sand
  const blur = Fn(() => {
    const idx = instanceIndex;
    const i = float(idx.mod(uint(W)));
    const j = float(idx.div(uint(W)));
    const c0 = firstColumn();
    const c = c0.add(fmod(i.sub(c0), W));
    const sum = float(0).toVar();
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const k = cellIndex(c.add(dx), j.add(dz));
        const v = cells.element(k);
        const ok = abs(v.w.sub(c.add(dx))).lessThan(0.5);
        const wgt = Math.exp(-(dx * dx + dz * dz) / 4);
        sum.addAssign(select(ok, v.x.add(v.y.mul(0.5)).mul(drift.element(k)), float(0)).mul(wgt));
      }
    shine.element(idx).assign(sum.div(9.8));
  })().compute(W * R);
  const shineAt = (x: any, z: any): any => {
    const fx = x.div(cs).sub(0.5);
    const fz = z.sub(zLow).div(cz).sub(0.5);
    const ix = floor(fx);
    const iz = floor(fz);
    const tx = fx.sub(ix);
    const tz = fz.sub(iz);
    const read = (cx: any, czz: any) => {
      const k = cellIndex(cx, czz);
      return select(abs(cellsR.element(k).w.sub(cx)).lessThan(0.5), shineR.element(k), float(0));
    };
    return mix(mix(read(ix, iz), read(ix.add(1), iz), tx), mix(read(ix, iz.add(1)), read(ix.add(1), iz.add(1)), tx), tz);
  };

  // ---- the specks: a jittered lattice, a whole number of columns a lap
  const sx = shape.lap / Math.round(shape.lap / 0.05);
  const perLap = Math.round(shape.lap / sx);
  const NX = Math.ceil(spanX / sx) - 4;
  const sz = 0.05;
  const NZ = Math.floor((shape.zMax - shape.zMin + 4) / sz);
  const SPECKS = NX * NZ;
  const speck = instancedArray(SPECKS, "vec4"); // where, and how bright
  const speckR = storage(speck.value, "vec4", SPECKS).toReadOnly();
  const speckHue = instancedArray(SPECKS, "float"); // its own hue (the slot holds another speck each lap)
  const speckHueR = storage(speckHue.value, "float", SPECKS).toReadOnly();
  const sx0 = shape.back + 2;
  const specks = Fn(() => {
    const idx = instanceIndex;
    const ix = float(idx.mod(uint(NX)));
    const iz = float(idx.div(uint(NX)));
    const c0 = floor(u.eyeX.sub(sx0).div(sx));
    const c = c0.add(fmod(ix.sub(c0), NX));
    const id = uint(fmod(c, perLap)).add(uint(iz).mul(uint(perLap)));
    const x = c.add(hash(id)).mul(sx);
    const z = iz.add(hash(id.add(uint(7919 * 13)))).mul(sz).add(shape.zMin - 2);
    const m = readAt(x, z, cells, drift);
    const own = hash(id.add(uint(104729)));
    const sens = m.w.mul(pow(own, 8).mul(7).add(0.04));
    // (by themselves, now and then: a whole number of times a lap)
    const n = floor(hash(id.add(uint(1299709))).mul(5)).add(2);
    const ph = hash(id.add(uint(15485863))).mul(Math.PI * 2);
    const blink = pow(cos(env.time.mul(n.mul((2 * Math.PI) / shape.seconds)).add(ph)).mul(0.5).add(0.5), 60);
    const b = m.x.add(m.y.mul(0.5)).mul(sens).add(blink.mul(u.twinkle).mul(m.w).mul(pow(own, 2).mul(2.5))).mul(u.specks);
    const y = heightNode(x, z).add(m.z).add(own.mul(0.03));
    speck.element(idx).assign(vec4(x, y, z, b));
    speckHue.element(idx).assign(hash(id.add(uint(2750159))));
  })().compute(SPECKS);

  // ---- sparks: thrown up glowing where a body breaks the top, they fly, land and go out
  const SPARKS = 24576;
  const sparkAt = instancedArray(SPARKS, "vec4"); // where, and how bright
  const sparkV = instancedArray(SPARKS, "vec4"); // its velocity, and 1 in flight, 2 landed, 0 out
  const sparkAtR = storage(sparkAt.value, "vec4", SPARKS).toReadOnly();
  const sparkVR = storage(sparkV.value, "vec4", SPARKS).toReadOnly();
  const sparks = Fn(() => {
    const idx = instanceIndex;
    const P = sparkAt.element(idx);
    const V = sparkV.element(idx);
    const p = P.xyz.toVar();
    const v = V.xyz.toVar();
    const b = P.w.toVar();
    const state = V.w.toVar();
    const dt = u.dt;
    If(state.lessThan(0.5), () => {
      // (a frame's luck: the same each lap, for the frame of the lap it is)
      const seed = idx.mul(uint(7)).add(u.frame.mul(uint(7919)));
      for (const [k, at] of u.at.entries()) {
        If(state.lessThan(0.5), () => {
          const mv = u.moving[k];
          const top = heightNode(at.x, at.z);
          const crossing = abs(at.y.sub(top)).lessThan(at.w.mul(1.1));
          const chance = max(mv.w.sub(1.0), 0).mul(u.throwing).mul(dt).mul(450 / SPARKS);
          If(crossing.and(hash(seed.add(uint(k * 104729))).lessThan(chance)), () => {
            const r1 = hash(seed.add(uint(k * 31 + 1)));
            const r2 = hash(seed.add(uint(k * 31 + 2)));
            const r3 = hash(seed.add(uint(k * 31 + 3)));
            const r4 = hash(seed.add(uint(k * 31 + 4)));
            const a = r1.mul(Math.PI * 2);
            const up = r2.mul(0.8).add(0.2);
            const dir = vec3(cos(a).mul(sqrt(float(1).sub(up.mul(up)))), up, sin(a).mul(sqrt(float(1).sub(up.mul(up)))));
            p.assign(at.xyz.add(dir.mul(at.w.mul(0.9))));
            p.y.assign(max(p.y, top.add(0.02)));
            v.assign(dir.mul(r3.mul(2.4).add(0.8)).add(vec3(0, r4.mul(1.1), 0)).add(mv.xyz.mul(0.4)));
            b.assign(r4.pow(3).mul(2.5).add(0.5));
            state.assign(1);
          });
        });
      }
    }).ElseIf(state.lessThan(1.5), () => {
      v.y.subAssign(dt.mul(7));
      v.mulAssign(exp(dt.mul(-0.8)));
      p.addAssign(v.mul(dt));
      b.mulAssign(exp(dt.div(-3)));
      const top = heightNode(p.x, p.z).add(readAt(p.x, p.z, cells, drift).z);
      If(p.y.lessThan(top), () => {
        p.y.assign(top.add(0.01));
        v.assign(vec3(0));
        state.assign(2);
      });
    }).Else(() => {
      b.mulAssign(exp(dt.div(-0.9)));
      If(b.lessThan(0.01), () => {
        state.assign(0);
        b.assign(0);
      });
    });
    P.assign(vec4(p, b));
    V.assign(vec4(v, state));
  })().compute(SPARKS);

  // ---- wisps: plankton swept along the top in a burrower's wake, slowing, going out: the long threads of light
  const WISPS = 49152;
  const wispAt = instancedArray(WISPS, "vec4"); // where, and how bright
  const wispV = instancedArray(WISPS, "vec4"); // its velocity, and 1 while it lives
  const wispAtR = storage(wispAt.value, "vec4", WISPS).toReadOnly();
  const wispVR = storage(wispV.value, "vec4", WISPS).toReadOnly();
  const wisps = Fn(() => {
    const idx = instanceIndex;
    const P = wispAt.element(idx);
    const V = wispV.element(idx);
    const p = P.xyz.toVar();
    const v = V.xyz.toVar();
    const b = P.w.toVar();
    const alive = V.w.toVar();
    const dt = u.dt;
    If(alive.lessThan(0.5), () => {
      const seed = idx.mul(uint(13)).add(u.frame.mul(uint(104723)));
      for (const [k, at] of u.at.entries()) {
        If(alive.lessThan(0.5), () => {
          const mv = u.moving[k];
          const top = heightNode(at.x, at.z);
          const near = smoothstep(at.w.add(0.9), at.w.mul(0.6), abs(at.y.sub(top)));
          const speed = length(mv.xz);
          const chance = near.mul(speed).mul(u.sweeping).mul(dt).mul(900 / WISPS);
          If(hash(seed.add(uint(k * 7919))).lessThan(chance), () => {
            const r1 = hash(seed.add(uint(k * 37 + 1)));
            const r2 = hash(seed.add(uint(k * 37 + 2)));
            const r3 = hash(seed.add(uint(k * 37 + 3)));
            const a = r1.mul(Math.PI * 2);
            const rad = at.w.mul(r2.mul(0.7).add(0.8));
            const out = vec3(cos(a), 0, sin(a));
            p.assign(vec3(at.x, top, at.z).add(out.mul(rad)));
            // dragged after it, and round it (one way on one side, the other on the other)
            const round = vec3(out.z.negate(), 0, out.x).mul(r3.sub(0.5).mul(2.4));
            v.assign(vec3(mv.x, 0, mv.z).mul(r3.mul(0.4).add(0.5)).add(round).add(out.mul(0.4)));
            b.assign(pow(r2, 2).mul(1.2).add(0.25));
            alive.assign(1);
          });
        });
      }
    }).Else(() => {
      v.mulAssign(exp(dt.mul(-1.1)));
      p.addAssign(v.mul(dt));
      p.y.assign(heightNode(p.x, p.z).add(readAt(p.x, p.z, cells, drift).z).add(0.03));
      b.mulAssign(exp(dt.div(-0.9)));
      If(b.lessThan(0.01), () => {
        alive.assign(0);
        b.assign(0);
      });
    });
    P.assign(vec4(p, b));
    V.assign(vec4(v, alive));
  })().compute(WISPS);

  // ---- glints: specks and sparks as discs of their own blur, streaked along their flight

  const quad = new PlaneGeometry(2, 2);
  const glints = (count: number, at: any, vel: any | null, scaleBright: number, hueOf?: (P: any) => any, exposure = 0.006, least = 0.9) => {
    const g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.instanceCount = count;
    const m = new MeshBasicNodeMaterial();
    const P = at.element(instanceIndex);
    const viewProj = cameraProjectionMatrix.mul(cameraViewMatrix);
    const head: any = viewProj.mul(vec4(P.xyz, 1));
    const dist = max(head.w, 0.05);
    // (its blur, by the thin lens, past the sharp range; at least a pixel)
    const off = max(abs(dist.sub(u.focus)).sub(u.sharp), 0);
    const blurPx = u.aperture.mul(off).div(dist).mul(u.screen.y.div(1000));
    const r = max(blurPx, least);
    const hs = head.xy.div(head.w).mul(u.screen).mul(0.5);
    let ts: any = hs;
    if (vel) {
      const V = vel.element(instanceIndex);
      const tail: any = viewProj.mul(vec4(P.xyz.sub(V.xyz.mul(exposure)), 1));
      ts = tail.xy.div(max(tail.w, 0.05)).mul(u.screen).mul(0.5);
    }
    const seg = hs.sub(ts);
    const len = length(seg);
    const along = select(len.greaterThan(0.01), seg.div(len), vec2(1, 0));
    const across = vec2(along.y.negate(), along.x);
    const cx = positionGeometry.x;
    const cy = positionGeometry.y;
    // (a disc keeps its light whatever its size: the bigger, the fainter; a streak shares it along its length)
    const energy = P.w.mul(scaleBright).mul(float(least * least).div(r.mul(r.add(len.mul(0.5)))));
    const fade = exp(dist.mul(-0.025));
    const shown = energy.mul(fade).greaterThan(0.0015).and(head.w.greaterThan(0.1));
    const mid = hs.add(ts).mul(0.5);
    const px = mid.add(along.mul(cx.mul(len.mul(0.5).add(r).add(1)))).add(across.mul(cy.mul(r.add(1))));
    m.vertexNode = select(shown, vec4(px.div(u.screen).mul(2).mul(head.w), head.z, head.w), vec4(0, 0, 2, 1));
    const vLocal = varying(vec2(cx.mul(len.mul(0.5).add(r).add(1)), cy.mul(r.add(1))));
    const vHalf = varying(len.mul(0.5));
    const vR = varying(r);
    const vE = varying(energy.mul(fade));
    const vDist = varying(dist);
    const vHue: any = varying(hueOf ? hueOf(P) : hash(instanceIndex.add(uint(17))));
    // distance from the streak's segment, in pixels
    const qx = max(abs(vLocal.x).sub(vHalf), 0);
    const dpx = length(vec2(qx, vLocal.y));
    const disc = clamp(vR.add(0.5).sub(dpx), 0, 1).mul(mix(float(1), smoothstep(vR.mul(0.4), vR, dpx).mul(0.35).add(0.75), smoothstep(2, 6, vR)));
    // behind what the scene drew there: hidden
    const front = select(vDist.lessThan(sceneViewZ.negate().mul(1.015).add(0.08)), float(1), float(0));
    const colour: any = mix(light.glow, vec3(0.3, 0.85, 1.0), vHue.mul(vHue)).mul(1.2);
    m.colorNode = colour.mul(vE).mul(disc).mul(front);
    m.blending = AdditiveBlending;
    m.transparent = true;
    m.depthWrite = false;
    m.depthTest = false;
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    return { mesh, material: m, vDist };
  };
  const speckGlints = glints(SPECKS, speckR, null, 1, () => speckHueR.element(instanceIndex));
  // (drops, nearly round: a little longer than wide)
  const sparkGlints = glints(SPARKS, sparkAtR, sparkVR, 1.6, undefined, 0.006, 1.4);
  // (threads: a long exposure of something slowing along the top)
  const wispGlints = glints(WISPS, wispAtR, wispVR, 6, undefined, 0.55, 0.6);

  // ---- the sand

  const SEG = 0.2;
  const sandW = Math.round((shape.back + shape.front) / SEG) * SEG;
  const sandD = shape.zMax - shape.zMin + 2;
  const plane = new PlaneGeometry(sandW, sandD, Math.round(sandW / SEG), Math.round(sandD / SEG));
  plane.rotateX(-Math.PI / 2);
  const sandX = uniform(0);
  const sand = new MeshBasicNodeMaterial();
  {
    const lx = positionGeometry.x.add(sandX);
    const lz = positionGeometry.z.add((shape.zMin + shape.zMax) / 2);
    const top = (x: any, z: any) => heightNode(x, z).add(readAt(x, z, cellsR, driftR).z);
    const y = top(lx, lz);
    const e = 0.12;
    const dX = top(lx.add(e), lz).sub(top(lx.sub(e), lz));
    const dZ = top(lx, lz.add(e)).sub(top(lx, lz.sub(e)));
    sand.positionNode = vec3(positionGeometry.x, y, positionGeometry.z);
    const vN = varying(normalize(vec3(dX.negate(), e * 2, dZ.negate())));
    const vW = varying(vec3(lx, y, lz));
    const p = vW;
    // ripples, wind-laid, and grains (all of it repeating every lap: noise on a cylinder round the lap, and the
    // ripples a whole number of times along it)
    const cyl = (scale: number, salt: number) => {
      const Rl = shape.lap / (2 * Math.PI);
      const th = p.x.mul((2 * Math.PI) / shape.lap);
      return vec3(cos(th).mul(Rl), sin(th).mul(Rl), p.z.add(salt)).mul(scale);
    };
    const warp = mx_noise_float(cyl(0.35, 3.3)).mul(2.5);
    const kx = (Math.round((0.55 * shape.lap) / 0.9) * 0.9) / shape.lap;
    const ph = p.x.mul(kx).add(p.z.mul(1.9)).add(warp).mul((2 * Math.PI) / 0.9);
    const ridge = cos(ph).mul(smoothstep(-0.4, 0.4, mx_noise_float(cyl(0.2, 9.1))).mul(0.7).add(0.3));
    const tilt = vec3(kx, 0, 1.9).mul(ridge.mul(0.06));
    const grain = mx_noise_float(cyl(38, 1.0));
    const n = normalize(vN.add(tilt).add(vec3(grain.mul(0.05), 0, mx_noise_float(cyl(41, 4.0)).mul(0.05))));
    const toEye = normalize(cameraPosition.sub(p));
    const albedo = vec3(0.05, 0.055, 0.07).mul(grain.mul(0.35).add(0.85));
    const fres = pow(float(1).sub(max(dot(n, toEye), 0)), 5).mul(0.9).add(0.04);
    // the moon: a little, and its sheen on the wet ripples
    const hm = normalize(light.moon.add(toEye));
    let c: any = albedo.mul(light.moonColour.mul(max(dot(n, light.moon), 0)).add(light.sky));
    c = c.add(light.moonColour.mul(pow(max(dot(n, hm), 0), 80)).mul(fres).mul(0.8));
    // the burrowers' light on it, and in it
    for (let k = 0; k < light.emitAt.length; k++) {
      const a = light.emitAt[k];
      const L = a.xyz.sub(p);
      const d2 = dot(L, L);
      const l = L.div(sqrt(d2));
      const E = light.emitColour[k].div(d2.add(a.w.mul(a.w)));
      const h = normalize(l.add(toEye));
      c = c.add(E.mul(albedo.mul(max(dot(n, l), 0).mul(9)).add(pow(max(dot(n, h), 0), 60).mul(fres).mul(6))));
    }
    // the plankton's: on the sand round it, and the glow between the specks
    const sh = shineAt(p.x, p.z);
    c = c.add(light.glow.mul(sh).mul(albedo.mul(3).add(u.milk.mul(u.specks))));
    // far off into the night
    const far = length(p.sub(cameraPosition));
    c = mix(light.sky.mul(0.6), c, exp(far.mul(-0.022)));
    sand.colorNode = c;
  }
  const sandMesh = new Mesh(plane, sand);
  sandMesh.frustumCulled = false;
  sandMesh.matrixAutoUpdate = false;

  const update = (renderer: WebGPURenderer, dt: number, eyeX: number, frame: number) => {
    u.dt.value = Math.max(dt, 0);
    u.frame.value = frame >>> 0;
    u.eyeX.value = eyeX;
    const snapped = Math.round(eyeX / SEG) * SEG;
    sandX.value = snapped;
    sandMesh.matrix.makeTranslation(snapped, 0, 0);
    sandMesh.matrixWorldNeedsUpdate = true;
    if (dt > 0) {
      renderer.compute(step);
      renderer.compute(sparks);
      renderer.compute(wisps);
    }
    renderer.compute(blur);
    renderer.compute(specks);
  };

  return {
    u,
    sand: sandMesh,
    specks: speckGlints.mesh,
    sparks: sparkGlints.mesh,
    wisps: wispGlints.mesh,
    glintMaterials: [speckGlints.material, sparkGlints.material, wispGlints.material],
    update,
    counts: { cells: W * R, specks: SPECKS, sparks: SPARKS },
  };
}
