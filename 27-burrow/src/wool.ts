/**
 * A field of cotton wool, the burrowers' pile: one soft mass, not pieces.
 *
 *  - Its top is the rolling ground (ground.ts) plus a dent map: a grid fixed in the world and wrapped about
 *    the eye, into which every body that crosses the top presses a hollow (as deep as its underside, so it sits
 *    in the wool and does not cut a hole) with a ridge pushed up round it; the wool springs back slowly. A swimmer
 *    leaves a furrow that closes behind it, a diver a crater.
 *  - It is drawn as shells: a few dozen layers of the top, each cut out by fibres running a way of their own and by
 *    lumps, solid below and wisps at the top; darker in its depths, the thin wisps lit through.
 *  - Where a body breaks the top, it tears off tufts: soft wisps that fly with it, stretch along their flight,
 *    float down slowly, lie on the top a moment and sink back into it.
 */
import {
  abs,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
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
  screenCoordinate,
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
  cameraPosition,
} from "three/tsl";
import {
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type PerspectiveCamera,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "three/webgpu";
import { createClouds } from "./clouds";
import { heightNode } from "./ground";

export type WoolShape = {
  back: number;
  front: number;
  zMin: number;
  zMax: number;
  bodies: number;
  /** layers drawn, and how thick the layer of wool they make is */
  shells: number;
  thick: number;
  /** tufts that can be in the air at once */
  tufts: number;
};

export type WoolLight = { key: any; keyColour: any; sky: any; haze: any; rim?: any; rimColour?: any };

/** how the pile is drawn: cotton wool (shells of fibres) or cartoon cloud (billows); the ball pit is pit.ts */
export type FloorLook = "wool" | "clouds";

/** what the other looks (clouds.ts, poms.ts) are given to draw with */
export type FloorKit = {
  u: any;
  shape: WoolShape;
  light: WoolLight;
  /** how far the dent map moves the top at a world point */
  moved: (x: any, z: any) => any;
  x0: number;
  spanX: number;
  zLow: number;
  spanZ: number;
};

export function createWool(shape: WoolShape, light: WoolLight, look: FloorLook = "wool") {
  // ---- the dent map

  const W = 512;
  const R = 224;
  const x0 = shape.back + 4;
  const spanX = shape.back + shape.front + 8;
  const cs = spanX / W;
  const cz = (shape.zMax - shape.zMin + 4) / R;
  const zLow = shape.zMin - 2;
  const dent = instancedArray(W * R, "vec2"); // how far the top is moved (up +), and which world column the cell is now
  const dentR = storage(dent.value, "vec2", W * R).toReadOnly();

  const u = {
    dt: uniform(1 / 60),
    time: uniform(0),
    frame: uniform(0),
    eyeX: uniform(0),
    heal: uniform(0.9),
    gravity: uniform(5),
    flutter: uniform(2.5),
    /** tufts torn off a frame, for each unit of a body's kick */
    tear: uniform(1),
    wind: uniform(new Vector3(-0.3, 0, 0.1)),
    right: uniform(new Vector3(1, 0, 0)),
    up: uniform(new Vector3(0, 1, 0)),
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
  };

  const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));
  const firstColumn = () => floor(u.eyeX.sub(x0).div(cs));

  const press = Fn(() => {
    const idx = instanceIndex;
    const i = float(idx.mod(uint(W)));
    const j = float(idx.div(uint(W)));
    const c0 = firstColumn();
    const c = c0.add(fmod(i.sub(c0), W));
    const x = c.add(0.5).mul(cs);
    const z = j.add(0.5).mul(cz).add(zLow);
    const cell = dent.element(idx);
    const off = select(abs(cell.y.sub(c)).lessThan(0.5), cell.x, float(0)).toVar();
    off.assign(off.mul(exp(u.dt.mul(u.heal).negate())));
    const top = heightNode(x, z);
    for (const b of u.at) {
      const r = length(vec2(x, z).sub(b.xz));
      const rad = b.w.mul(0.95);
      const dy = b.y.sub(top);
      // only a body through the top touches it
      If(abs(dy).lessThan(rad), () => {
        const rs = sqrt(max(rad.mul(rad).sub(dy.mul(dy)), 0));
        If(r.lessThan(rs), () => {
          const under = b.y.sub(sqrt(max(rad.mul(rad).sub(r.mul(r)), 0))).sub(top);
          off.assign(min(off, max(under, -0.85)));
        });
        // and the wool it moves rises round it
        const ring = smoothstep(rs, rs.add(0.25), r).mul(smoothstep(rs.add(0.9), rs.add(0.3), r));
        const want = ring.mul(rad).mul(0.2);
        If(want.greaterThan(off), () => {
          off.assign(mix(off, want, min(u.dt.mul(5), 1)));
        });
      });
    }
    cell.assign(vec2(off, c));
  })().compute(W * R);

  /** how far the top is moved at a world point (bilinear) */
  const moved = (x: any, z: any): any => {
    const fx = x.div(cs).sub(0.5);
    const fz = z.sub(zLow).div(cz).sub(0.5);
    const ix = floor(fx);
    const iz = floor(fz);
    const tx = fx.sub(ix);
    const tz = fz.sub(iz);
    const read = (cx: any, czz: any) => {
      const i = fmod(cx, W);
      const jj = min(max(czz, 0), R - 1);
      const v = dentR.element(uint(jj.mul(W).add(i)));
      return select(abs(v.y.sub(cx)).lessThan(0.5), v.x, float(0));
    };
    const a = mix(read(ix, iz), read(ix.add(1), iz), tx);
    const b = mix(read(ix, iz.add(1)), read(ix.add(1), iz.add(1)), tx);
    return mix(a, b, tz);
  };
  /** the wool's own lumps: big soft puffs on the rolling ground, -1..1 */
  const puffs = (x: any, z: any): any =>
    mx_noise_float(vec3(x.mul(0.55), z.mul(0.55), 1.7))
      .mul(0.55)
      .add(mx_noise_float(vec3(x.mul(1.5), z.mul(1.5), 4.2)).mul(0.3))
      .add(mx_noise_float(vec3(x.mul(3.4), z.mul(3.4), 8.6)).mul(0.15));
  const puffHeight = uniform(0.6);
  const kit: FloorKit = { u, shape, light, moved, x0, spanX, zLow, spanZ: shape.zMax - shape.zMin + 4 };
  const clouds = look === "clouds" ? createClouds(kit) : null;
  /** the top: where the tufts land */
  const surface = (x: any, z: any): any =>
    clouds ? clouds.surface(x, z) : heightNode(x, z).add(moved(x, z)).add(puffs(x, z).mul(puffHeight));

  // ---- the shells

  const K = shape.shells;
  const T = shape.thick;
  const grid = new PlaneGeometry(spanX, shape.zMax - shape.zMin + 2, 240, 90);
  const shellGeometry = new InstancedBufferGeometry();
  shellGeometry.index = grid.index;
  shellGeometry.setAttribute("position", grid.getAttribute("position"));
  shellGeometry.instanceCount = K;
  const shells = new MeshBasicNodeMaterial();
  {
    // the top shell first (instance 0): it hides most of what is under it
    const h = float(1).sub(float(instanceIndex).div(K - 1));
    const x = positionGeometry.x.add(u.eyeX).add((shape.front - shape.back) / 2);
    const z = positionGeometry.y.negate().add((shape.zMin + shape.zMax) / 2);
    const s0 = surface(x, z);
    const e = 0.12;
    const sx = surface(x.add(e), z).sub(surface(x.sub(e), z));
    const sz = surface(x, z.add(e)).sub(surface(x, z.sub(e)));
    const normal = normalize(vec3(sx.negate(), e * 2, sz.negate()));
    const y = s0.add(h.sub(0.82).mul(T));
    const w = vec3(x, y, z);
    shells.positionNode = w;
    const vW = varying(w, "vWoolW");
    const vN = varying(normal, "vWoolN");
    const vH = varying(h, "vWoolH");
    const vDent = varying(moved(x, z), "vWoolDent");
    const vPuff = varying(puffs(x, z), "vWoolPuff");
    const k = varying(float(instanceIndex), "vWoolK");

    const P = vW.xz;
    // jittered by a shell's spacing a pixel, so the layers do not show as bands seen low
    const dither = hash(screenCoordinate.x.add(screenCoordinate.y.mul(1931)).add(u.frame.mul(17)).floor()).sub(0.5);
    const hh = vH.add(dither.div(K - 1));
    // lumps: where the wool stands high and where it sags
    const lump = mx_noise_float(vec3(P.mul(0.9), 3.1))
      .mul(0.6)
      .add(mx_noise_float(vec3(P.mul(2.6), 7.3)).mul(0.4))
      .mul(0.5)
      .add(0.5);
    const top = mix(float(0.6), float(1.0), lump).add(min(vDent as any, 0).mul(0.4));
    const fill = smoothstep(top, top.sub(0.32), hh);
    const fine = mx_noise_float(vec3(P.mul(11), k.mul(0.37))).mul(0.5).add(0.5);
    // fibres: in each layer they run a way of their own, waving, in lengths
    const turn = hash(k.mul(7.1).add(3)).mul(3.1416).add(mx_noise_float(vec3(P.mul(0.6), k.mul(0.3))).mul(1.4));
    const d = vec2(P.x.mul(cos(turn)).sub(P.y.mul(sin(turn))), P.x.mul(sin(turn)).add(P.y.mul(cos(turn))));
    const row = d.y.mul(20).add(mx_noise_float(vec3(d.x.mul(1.7), k, 1)).mul(1.6));
    const rowId = floor(row);
    const lengthwise = fract(d.x.mul(2.2).add(hash(rowId.add(k.mul(31))).mul(9)));
    const piece = smoothstep(0.0, 0.12, lengthwise).mul(smoothstep(1.0, 0.7, lengthwise));
    const strand = float(1)
      .sub(smoothstep(0.06, 0.2, abs(fract(row).sub(0.5))))
      .mul(piece)
      .mul(select(hash(rowId.mul(1.37).add(k.mul(5.3))).lessThan(0.55), float(1), float(0)));
    const dist = length(cameraPosition.sub(vW));
    const near = smoothstep(30, 10, dist);
    const wisps = strand.mul(smoothstep(top.add(0.4), top.sub(0.05), hh)).mul(near);
    const body = fill.mul(mix(float(0.55), float(1.0), fine).add(fill.mul(0.3)));
    const alpha = select(k.greaterThan(K - 1.5), float(1), max(body, wisps));
    shells.opacityNode = alpha;
    shells.alphaTest = 0.5;
    shells.alphaToCoverage = true;

    // light: dim in its depths, the key on its lumps, the thin wisps lit through; the bodies' shadows
    const N = normalize(vN);
    const key = light.key;
    const depthLight = mix(float(0.28), float(1), pow(min(hh.div(top), 1), 1.4));
    const facing = max(dot(N, key).mul(0.8).add(0.2), 0);
    // between the puffs, and in the hollows the bodies press, the wool is in its own shade
    const valley = mix(float(0.55), float(1), smoothstep(-0.55, 0.45, vPuff as any)).mul(mix(float(0.7), float(1), smoothstep(-0.6, 0, vDent as any)));
    let lit: any = float(1);
    let open: any = float(1);
    for (const b of u.at) {
      const r = b.w.mul(0.8);
      const tw = b.xyz.sub(vW);
      const tk = dot(tw, key);
      const perp = length(tw.sub(key.mul(tk)));
      const shadow = float(1)
        .sub(smoothstep(r.mul(0.45), r.mul(1.05).add(tk.mul(0.18)), perp))
        .mul(smoothstep(0, 0.4, tk));
      lit = lit.mul(float(1).sub(shadow.mul(0.7)));
      open = open.mul(float(1).sub(smoothstep(r.mul(2.4), r.mul(0.9), length(tw)).mul(0.35)));
    }
    const thin = float(1).sub(fill).mul(0.5);
    const albedo = mix(vec3(1.0, 0.66, 0.78), vec3(1.0, 0.94, 0.95), smoothstep(0.2, 0.9, hh)).mul(0.62);
    // every layer streaked by its fibres, catching the light a little each
    const streak = mix(float(0.88), float(1.12), strand.mul(near));
    let colour: any = albedo.mul(streak).mul(
      light.sky
        .mul(depthLight)
        .mul(valley)
        .mul(open)
        .add(light.keyColour.mul(facing.mul(depthLight).mul(valley).add(thin)).mul(lit).mul(open.mul(0.5).add(0.5))),
    );
    colour = mix(colour, light.haze, smoothstep(18, 42, dist).mul(0.8));
    shells.colorNode = colour;
  }
  const shellMesh = new Mesh(shellGeometry, shells);
  shellMesh.frustumCulled = false;
  const tops = clouds?.meshes ?? [shellMesh];

  // ---- the tufts

  const N = shape.tufts;
  const tPos = instancedArray(N, "vec4"); // where, and what it is doing: 0 nothing, 1 flying, 2 lying on top
  const tVel = instancedArray(N, "vec4"); // how it moves, and how long it has lain
  const tumble = Fn(() => {
    const i = instanceIndex;
    const P = tPos.element(i);
    const V = tVel.element(i);
    const p = P.xyz.toVar();
    const state = P.w.toVar();
    const v = V.xyz.toVar();
    const age = V.w.toVar();
    const r1 = hash(i.add(5));
    const r2 = hash(i.add(23));
    const roll = (n: number) => hash(float(i).add(u.frame.mul(N).add(n * 7919)));
    If(state.lessThan(0.5), () => {
      // torn off a body that is through the top, if it is kicking
      for (let b = 0; b < u.at.length; b++) {
        const c = u.at[b];
        const m = u.moving[b];
        const top = heightNode(c.x, c.z);
        const rad = c.w.mul(0.95);
        const dy = c.y.sub(top);
        const chance = m.w.mul(u.tear).div(N);
        If(abs(dy).lessThan(rad).and(roll(b).lessThan(chance)).and(state.lessThan(0.5)), () => {
          const a = roll(b + 11).mul(6.2832);
          const n = vec3(cos(a), 0, sin(a));
          const rs = sqrt(max(rad.mul(rad).sub(dy.mul(dy)), 0.04));
          p.assign(vec3(c.x, top.add(0.05), c.z).add(n.mul(rs)));
          const speed = length(m.xyz);
          const out = m.w.mul(roll(b + 23).mul(0.7).add(0.3)).add(max(dot(m.xyz, n), 0).mul(0.6));
          const lift = speed.mul(0.25).add(m.w.mul(0.7)).mul(roll(b + 37).mul(0.8).add(0.5));
          v.assign(n.mul(out).add(m.xyz.mul(0.3)).add(vec3(0, lift, 0)));
          state.assign(1);
          age.assign(0);
        });
      }
    });
    If(state.greaterThan(0.5).and(state.lessThan(1.5)), () => {
      const dt = u.dt;
      v.assign(v.add(vec3(0, u.gravity.mul(dt).negate(), 0)));
      // all drag: a tuft is mostly air
      const drag = mix(float(2.6), float(4.5), r2);
      v.assign(v.add(u.wind.sub(v).mul(min(drag.mul(dt), 1))));
      const f = r2.mul(2).add(2);
      v.assign(
        v.add(vec3(cos(u.time.mul(f).add(r1.mul(6.28))), 0, sin(u.time.mul(f.mul(0.9)).add(r1.mul(9)))).mul(u.flutter).mul(dt)),
      );
      p.assign(p.add(v.mul(dt)));
      age.assign(age.add(dt));
      If(v.y.lessThan(0).and(p.y.lessThan(surface(p.x, p.z).add(0.08))), () => {
        state.assign(2);
        age.assign(0);
        v.assign(vec3(0, 0, 0));
      });
    });
    If(state.greaterThan(1.5), () => {
      // lying on the top, it sinks into the wool and is part of it again
      age.assign(age.add(u.dt));
      p.assign(vec3(p.x, surface(p.x, p.z).add(float(0.08).sub(age.mul(0.06))), p.z));
      If(age.greaterThan(2.5), () => {
        state.assign(0);
      });
    });
    If(p.x.lessThan(u.eyeX.sub(shape.back)), () => {
      state.assign(0);
    });
    P.assign(vec4(p, state));
    V.assign(vec4(v, age));
  })().compute(N);

  const quad = new PlaneGeometry(1, 1);
  const tuftGeometry = new InstancedBufferGeometry();
  tuftGeometry.index = quad.index;
  tuftGeometry.setAttribute("position", quad.getAttribute("position"));
  tuftGeometry.instanceCount = N;
  const tufts = new MeshBasicNodeMaterial();
  {
    const i = instanceIndex;
    const P = tPos.element(i);
    const V = tVel.element(i);
    const r1 = hash(i.add(5));
    const r2 = hash(i.add(23));
    const r3 = hash(i.add(41));
    const shown = select(P.w.greaterThan(0.5), float(1), float(0));
    // small ones mostly; it fades into the wool as it sinks
    const size = mix(float(0.3), float(0.95), pow(r1, 2)).mul(shown);
    const sinking = select(P.w.greaterThan(1.5), smoothstep(2.5, 0.8, V.w), float(1));
    // stretched along its flight as the eye sees it
    const vs = vec2(dot(V.xyz, u.right), dot(V.xyz, u.up)).mul(select(P.w.lessThan(1.5), float(1), float(0)));
    const sp = length(vs);
    const along = select(sp.greaterThan(1e-3), vs.div(max(sp, 1e-3)), vec2(cos(r3.mul(6.28)), sin(r3.mul(6.28))));
    const across = vec2(along.y.negate(), along.x);
    const stretch = float(1).add(min(sp.mul(0.09), 1.2));
    const q = positionGeometry.xy.mul(2);
    const flat = along.mul(q.x.mul(stretch)).add(across.mul(q.y.div(sqrt(stretch))));
    const world = P.xyz.add(u.right.mul(flat.x).add(u.up.mul(flat.y)).mul(size.mul(0.5)));
    tufts.positionNode = world;
    const vQ = varying(q, "vTuftQ");
    const vSeed = varying(vec2(r2, sinking), "vTuftSeed");
    const vW = varying(world, "vTuftW");
    // a cloudy puff, and strands pulled out of it along the way it was torn (its stretch)
    const seed = vSeed.x.mul(40);
    const rr = length(vQ);
    const n1 = mx_noise_float(vec3(vQ.mul(2.2), seed));
    const n2 = mx_noise_float(vec3(vQ.mul(5.5), seed.add(3)));
    const inside = rr.sub(n1.mul(0.25).add(n2.mul(0.1)).add(0.5));
    const core = smoothstep(0.06, -0.18, inside);
    const row = vQ.y.mul(10).add(mx_noise_float(vec3(vQ.x.mul(1.5), seed.mul(0.4), 2)).mul(1.3));
    const rowId = floor(row);
    const reach = hash(rowId.add(seed.mul(3.7))).mul(0.45).add(0.5);
    const strand = float(1)
      .sub(smoothstep(0.08, 0.3, abs(fract(row).sub(0.5))))
      .mul(select(hash(rowId.mul(1.3).add(seed.mul(9.1))).lessThan(0.55), float(1), float(0)))
      .mul(smoothstep(reach, reach.sub(0.3), abs(vQ.x)))
      .mul(smoothstep(0.9, 0.45, abs(vQ.y)));
    tufts.opacityNode = max(core.mul(n2.mul(0.25).add(0.85)), strand.mul(0.8)).mul(vSeed.y);
    tufts.alphaTest = 0.5;
    tufts.alphaToCoverage = true;
    // shaded as a soft ball facing the eye, the key where it is from the eye; strands lit through
    const vKey = varying(vec3(dot(light.key, u.right), dot(light.key, u.up), dot(light.key, u.right.cross(u.up))), "vTuftKey");
    const nq = normalize(vec3(vQ.mul(0.8), sqrt(max(float(1).sub(dot(vQ, vQ).mul(0.64)), 0.05))));
    const ball = max(dot(nq, normalize(vKey)).mul(0.6).add(0.4), 0);
    const glow = float(1).sub(core).mul(0.5);
    const under = mix(vec3(1.0, 0.78, 0.86), vec3(1, 1, 1), nq.y.mul(0.5).add(0.5));
    let c: any = vec3(1.0, 0.96, 0.97)
      .mul(0.68)
      .mul(under)
      .mul(light.sky.mul(mix(float(0.6), float(1), nq.y.mul(0.5).add(0.5))).add(light.keyColour.mul(ball.add(glow))));
    const dist = length(cameraPosition.sub(vW));
    c = mix(c, light.haze, smoothstep(18, 42, dist).mul(0.8));
    tufts.colorNode = c;
  }
  const tuftMesh = new Mesh(tuftGeometry, tufts);
  tuftMesh.frustumCulled = false;
  for (const m of tops) m.name = "shells";
  tuftMesh.name = "tufts";

  let frame = 0;
  const update = (renderer: WebGPURenderer, dt: number, time: number, eyeX: number, camera: PerspectiveCamera) => {
    u.dt.value = Math.min(dt, 1 / 30);
    u.time.value = time;
    u.eyeX.value = eyeX;
    u.frame.value = frame++ % 100000;
    camera.matrixWorld.extractBasis(u.right.value, u.up.value, new Vector3());
    renderer.compute([press, tumble]);
  };
  return { meshes: [...tops, tuftMesh], update, uniforms: { ...u, puffHeight, ...clouds?.uniforms } };
}
