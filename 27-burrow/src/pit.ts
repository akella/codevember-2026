/**
 * A pit of soft balls: every pom-pom a body of its own, simulated, in a pool about two creatures deep under the
 * rolling top. The burrowers shove through it (a mound travels over a swimmer), carry the top layer up with them
 * when they leap and fling some of it further, and splash it out sideways when they dive; flung balls hit each
 * other in the air, bounce where they land and roll down into the pit again.
 *
 * Position based: each step, every ball is moved where its speed takes it, then out of the others (found by a
 * grid of columns in the world, wrapped about the eye), out of the floor and out of the bodies; its speed is
 * what it was moved by. A strip about the eye, as the feathers are: what the eye leaves behind is carried ahead.
 *
 * Drawn as pom-poms: a card facing the eye with a fuzzy ball on it, soft-lit (light wrapped round, the pit's
 * colour thrown up into its underside), darker the deeper in the pit it is.
 */
import {
  atomicAdd,
  atomicStore,
  cameraPosition,
  clamp,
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
  Loop,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  pow,
  select,
  smoothstep,
  sqrt,
  storage,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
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
import { bodyShade } from "./floorlight";
import { heightNode } from "./ground";
import type { WoolLight } from "./wool";

export type PitShape = { back: number; front: number; zMin: number; zMax: number; bodies: number };

/** bright pastels, each about as often as the others, a few whites among them */
const PALETTE: [number, number, number][] = [
  [1.0, 0.98, 0.97],
  [1.0, 0.55, 0.74],
  [1.0, 0.7, 0.55],
  [1.0, 0.88, 0.45],
  [0.55, 0.92, 0.78],
  [0.62, 0.8, 1.0],
  [0.76, 0.64, 1.0],
  [1.0, 0.98, 0.97],
];
const colourFor = (r: any) => {
  let c: any = vec3(...PALETTE[0]);
  for (const [k, p] of PALETTE.entries()) if (k) c = select(r.greaterThan(k / PALETTE.length), vec3(...p), c);
  return c;
};

/**
 * Lights in the pit (each body's lantern): where each is (w its power: a white wall a metre off it comes out
 * this bright) and its colour. A lantern's own body, under it, shades the balls beneath.
 */
export type PitLanterns = { at: any[]; colour: any[] };

/** A time of day for the pit: its colours multiplied by `shade` where the key misses a ball, by `lit` where it is full on. */
export type PitTone = { shade: any; lit: any };

/**
 * ivory: nineteen balls in twenty ivory (each its own a little warmer or cooler), the rest pale pink, yellow or
 * blue; and not all of one stuff: from fuzzy pom-poms through matt felt and satin to glossy, some of them
 * translucent as wax or soap (light comes through them from behind, their shade is shallow and warm).
 */
export type PitOptions = { ivory?: boolean };

/** ivory's accents */
const ACCENTS: [number, number, number][] = [
  [1.0, 0.84, 0.87],
  [1.0, 0.94, 0.72],
  [0.83, 0.9, 1.0],
];

export function createPit(shape: PitShape, light: WoolLight & { lanterns?: PitLanterns; tone?: PitTone }, options: PitOptions = {}) {
  const DEPTH = 2.3; // below the top: a burrower under it (1.0 down, 1.1 across) fits
  const R_MEAN = 0.22;
  const span = shape.back + shape.front;
  const N = Math.round((span * (shape.zMax - shape.zMin) * DEPTH * 0.6) / ((4 / 3) * Math.PI * R_MEAN ** 3));
  const STEPS = 3;

  const u = {
    dt: uniform(1 / 180),
    time: uniform(0),
    frame: uniform(0),
    eyeX: uniform(0),
    gravity: uniform(8),
    /** how many balls a kicking body flings, and how hard */
    throwing: uniform(1),
    bounce: uniform(0.5),
    colourful: uniform(1),
    /** (ivory) how glossy the glossy ones are, and how much light comes through the translucent ones */
    shine: uniform(1),
    translucency: uniform(1),
    /** how dark balls go where they touch each other or the bodies */
    occlusion: uniform(1),
    right: uniform(new Vector3(1, 0, 0)),
    up: uniform(new Vector3(0, 1, 0)),
    at: Array.from({ length: shape.bodies }, () => uniform(new Vector4(0, -99, 0, 0))),
    moving: Array.from({ length: shape.bodies }, () => uniform(new Vector4())),
  };

  // ---- the balls, and the grid they find each other by
  const X = instancedArray(N, "vec4"); // where, and its radius
  const V = instancedArray(N, "vec4"); // how it moves
  const P = instancedArray(N, "vec4"); // where it is going this step
  const CELL = 0.52; // a little over the biggest ball across
  const CX = Math.ceil((span + 8) / CELL);
  const CZ = Math.ceil((shape.zMax - shape.zMin + 3) / CELL);
  const zLow = shape.zMin - 1.5;
  const CAP = 16;
  const counts = instancedArray(CX * CZ, "uint").toAtomic();
  const countsR = storage(counts.value, "uint", CX * CZ);
  const items = instancedArray(CX * CZ * CAP, "uint");
  const fmod = (a: any, n: number) => a.sub(floor(a.div(n)).mul(n));
  const cellOf = (cx: any, cz: any) => uint(fmod(cx, CX).add(cz.mul(CX)));
  const bottom = (x: any, z: any) => heightNode(x, z).sub(DEPTH);

  // laid out in rows and layers on the floor of the pit, about the eye
  const init = Fn(() => {
    const i = instanceIndex;
    const step = 0.44;
    const perRow = Math.ceil(span / step);
    const perLayer = perRow * Math.ceil((shape.zMax - shape.zMin) / step);
    const layer = float(i.div(uint(perLayer)));
    const k = i.mod(uint(perLayer));
    const col = float(k.mod(uint(perRow)));
    const row = float(k.div(uint(perRow)));
    const j = (n: number) => hash(i.add(uint(n * N))).sub(0.5);
    const x = u.eyeX.sub(shape.back).add(col.add(0.5).add(j(1).mul(0.3)).mul(step));
    const z = float(shape.zMin).add(row.add(0.5).add(j(2).mul(0.3)).mul(step));
    const r = hash(i.add(uint(3 * N))).mul(0.07).add(R_MEAN - 0.035);
    const y = bottom(x, z).add(r).add(layer.mul(step * 0.92)).add(j(4).mul(0.05));
    X.element(i).assign(vec4(x, y, z, r));
    V.element(i).assign(vec4(0));
  })().compute(N);

  // where its speed takes it (and carried ahead, if the eye has left it behind)
  const integrate = Fn(() => {
    const i = instanceIndex;
    const x = X.element(i);
    const p = x.xyz.toVar();
    const v = V.element(i).xyz.toVar();
    If(p.x.lessThan(u.eyeX.sub(shape.back)), () => {
      const nx = p.x.add(span);
      p.assign(vec3(nx, p.y.add(heightNode(nx, p.z).sub(heightNode(p.x, p.z))), p.z));
      x.assign(vec4(p, x.w));
    });
    v.assign(v.sub(vec3(0, u.gravity.mul(u.dt), 0)).mul(exp(u.dt.mul(-0.35))));
    P.element(i).assign(vec4(p.add(v.mul(u.dt)), x.w));
  })().compute(N);

  const clear = Fn(() => {
    atomicStore(counts.element(instanceIndex), uint(0));
  })().compute(CX * CZ);

  const insert = Fn(() => {
    const i = instanceIndex;
    const p = P.element(i);
    const cz = clamp(floor(p.z.sub(zLow).div(CELL)), 0, CZ - 1);
    const cell = cellOf(floor(p.x.div(CELL)), cz);
    const slot = atomicAdd(counts.element(cell), uint(1));
    If(slot.lessThan(uint(CAP)), () => {
      items.element(cell.mul(CAP).add(slot)).assign(i);
    });
  })().compute(N);

  // out of the others, the floor, the walls and the bodies; its speed is how far it went
  const makeCollide = (sub: number) =>
    Fn(() => {
      const i = instanceIndex;
      const me = P.element(i);
      const r = me.w;
      const q = me.xyz.toVar();
      const push = vec3(0).toVar();
      const contacts = float(0).toVar();
      const support = float(0).toVar();
      const cx = floor(q.x.div(CELL));
      const cz = floor(q.z.sub(zLow).div(CELL));
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const z = cz.add(dz);
          If(z.greaterThanEqual(0).and(z.lessThan(CZ)), () => {
            const cell = cellOf(cx.add(dx), z);
            const n: any = (min as any)(countsR.element(cell), uint(CAP));
            Loop({ start: uint(0), end: n, type: "uint", name: "s" } as any, ({ s }: any) => {
              const j = items.element(cell.mul(CAP).add(s));
              If(j.notEqual(i), () => {
                const o = P.element(j);
                const d = q.sub(o.xyz);
                const reach = r.add(o.w);
                const d2 = dot(d, d);
                If(d2.lessThan(reach.mul(reach)), () => {
                  const dist = sqrt(d2);
                  // two in one place: apart, some way of their own
                  const away = vec3(hash(i.add(j.mul(7))).sub(0.5), 0.3, hash(j.add(i.mul(13))).sub(0.5));
                  const nrm = select(dist.greaterThan(1e-4), d.div(max(dist, 1e-4)), normalize(away));
                  push.addAssign(nrm.mul(reach.sub(dist).mul(0.5)));
                  contacts.addAssign(1);
                  support.assign(max(support, nrm.y));
                });
              });
            });
          });
        }
      const pl = length(push);
      q.addAssign(push.mul(min(float(0.8), r.mul(0.6).div(max(pl, 1e-5)))));
      // the pit's floor, and its sides
      const fl = bottom(q.x, q.z).add(r);
      const floorPush = max(fl.sub(q.y), 0);
      If(q.y.lessThan(fl), () => {
        q.assign(vec3(q.x, fl, q.z));
        support.assign(1);
      });
      q.assign(vec3(q.x, q.y, clamp(q.z, shape.zMin + 0.3, shape.zMax - 0.3)));
      // the bodies (the ball may sink a little into the fur)
      const hit = vec4(0).toVar();
      for (let b = 0; b < u.at.length; b++) {
        const c = u.at[b];
        const m = u.moving[b];
        const d = q.sub(c.xyz);
        const reach = c.w.mul(0.92).add(r.mul(0.7));
        const dist = length(d);
        If(dist.lessThan(reach), () => {
          const nrm = d.div(max(dist, 1e-4));
          q.addAssign(nrm.mul(min(reach.sub(dist), 0.3)));
          hit.assign(vec4(nrm, m.w));
          support.assign(max(support, nrm.y));
          // flung: now and then, by how hard it kicks, out and up, with some of its speed
          const roll = hash(i.add(uint(u.frame).mul(uint(7919))).add(uint(sub * 104729 + b * 31)));
          If(roll.lessThan(m.w.mul(u.dt).mul(u.throwing).mul(2.2)), () => {
            const k = hash(i.add(uint(u.frame).mul(uint(613))).add(uint(sub * 17 + b))).mul(1.1).add(0.45);
            const out = nrm.mul(0.6).add(vec3(0, 1, 0));
            hit.assign(vec4(out.mul(m.w.mul(k).mul(u.throwing)).add(m.xyz.mul(0.35)), -1));
          });
        });
      }
      const x0 = X.element(i).xyz;
      const v = q.sub(x0).div(u.dt).toVar();
      const before = V.element(i).xyz;
      // pushed out of the others (or the floor) it stops, it is not launched: no more speed away from them
      // than it had (the bodies' shoves are another matter, and keep theirs)
      If(pl.add(floorPush).greaterThan(1e-6), () => {
        const away = normalize(push.add(vec3(0, floorPush, 0)));
        const vn = dot(v, away);
        const allowed = max(dot(before, away), 0).add(0.3);
        If(vn.greaterThan(allowed).and(hit.w.lessThanEqual(0)), () => {
          v.subAssign(away.mul(vn.sub(allowed)));
        });
      });
      // landing: position-based alone would stop it dead
      If(support.greaterThan(0.5).and(before.y.lessThan(-1.5)), () => {
        v.assign(vec3(v.x, v.y.add(before.y.negate().mul(u.bounce).mul(hash(i.add(uint(5 * N))).mul(0.6).add(0.7))), v.z));
      });
      // resting on something it rolls to a stop; deep in the pile it stays still
      If(support.greaterThan(0.3), () => {
        v.assign(v.mul(vec3(exp(u.dt.mul(-5)), 1, exp(u.dt.mul(-5)))));
      });
      If(contacts.greaterThan(2.5).and(length(v).lessThan(0.8)), () => {
        v.assign(v.mul(exp(u.dt.mul(-14))));
      });
      If(hit.w.lessThan(0), () => {
        v.addAssign(hit.xyz);
      });
      const sp = length(v);
      v.assign(v.mul(min(float(1), float(13).div(max(sp, 1e-4)))));
      X.element(i).assign(vec4(q, r));
      V.element(i).assign(vec4(v, 0));
    })().compute(N);
  const collides = Array.from({ length: STEPS }, (_, s) => makeCollide(s));

  // ---- what shades each ball: its neighbours and the bodies, each a sphere taking (r/distance)^2 of its sky,
  // summed as a direction (where the sky is blocked, and how much) and a total. Exact enough for balls, and a
  // ball's own pixels read it with their normals: the side against another goes dark, its top stays open.
  const AO = instancedArray(N, "vec4");
  const occlude = Fn(() => {
    const i = instanceIndex;
    const me = X.element(i);
    const c = me.xyz;
    const r = me.w;
    const A = vec3(0).toVar();
    const T = float(0).toVar();
    const cx = floor(c.x.div(CELL));
    const cz = floor(c.z.sub(zLow).div(CELL));
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const z = cz.add(dz);
        If(z.greaterThanEqual(0).and(z.lessThan(CZ)), () => {
          const cell = cellOf(cx.add(dx), z);
          const n: any = (min as any)(countsR.element(cell), uint(CAP));
          Loop({ start: uint(0), end: n, type: "uint", name: "s" } as any, ({ s }: any) => {
            const j = items.element(cell.mul(CAP).add(s));
            If(j.notEqual(i), () => {
              const o = X.element(j);
              const d = o.xyz.sub(c);
              const L2 = max(dot(d, d), r.mul(r));
              const L = sqrt(L2);
              const take = min(o.w.mul(o.w).div(L2), 0.5).mul(smoothstep(r.mul(4), r.mul(2.5), L));
              A.addAssign(d.div(L).mul(take));
              T.addAssign(take);
            });
          });
        });
      }
    for (const b of u.at) {
      const d = b.xyz.sub(c);
      const L2 = max(dot(d, d), 0.01);
      const L = sqrt(L2);
      const take = min(b.w.mul(b.w).div(L2), 1).mul(smoothstep(b.w.add(1.6), b.w.add(0.4), L));
      A.addAssign(d.div(L).mul(take));
      T.addAssign(take);
    }
    AO.element(i).assign(vec4(A, T));
  })().compute(N);

  // ---- drawn: pom-poms
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.instanceCount = N;
  const material = new MeshBasicNodeMaterial();
  {
    const i = instanceIndex;
    const x = X.element(i);
    const centre = x.xyz;
    const r = x.w;
    // a little squashed and stretched along its flight, as the eye sees it
    const v = V.element(i).xyz;
    const vs = vec2(dot(v, u.right), dot(v, u.up));
    const spd = length(vs);
    const along = select(spd.greaterThan(1e-3), vs.div(max(spd, 1e-3)), vec2(1, 0));
    const across = vec2(along.y.negate(), along.x);
    // only a real flight stretches it: below 1.5 m/s the direction of its jitter would turn the card about at random
    const k = float(1).add(min(max(spd.sub(1.5), 0).mul(0.03), 0.35));
    const g = positionGeometry.xy.mul(2.5);
    const flat = along.mul(g.x.mul(k)).add(across.mul(g.y.div(sqrt(k))));
    material.positionNode = centre.add(u.right.mul(flat.x).add(u.up.mul(flat.y)).mul(r));
    // where on the ball, in the eye's right/up (the frame its lights are in), not the card's turned one
    const q = along.mul(g.x).add(across.mul(g.y));
    const back = u.right.cross(u.up);
    const inCard = (d: any) => vec3(dot(d, u.right), dot(d, u.up), dot(d, back));
    const top = heightNode(centre.x, centre.z);
    // how deep in the pit (0 at the top or above it)
    const deep = clamp(top.sub(centre.y).div(1.2), 0, 1);
    const { lit, open } = bodyShade(u.at, light.key, centre);
    const vQ = varying(q, "vBallQ");
    const vSeed = varying(hash(i.add(uint(7 * N))).mul(50), "vBallSeed");
    let tint: any = mix(vec3(1.0, 0.94, 0.95), colourFor(hash(i.add(uint(11 * N)))), u.colourful);
    // (ivory) what it is made of: fuzz 1 a pom-pom, 0 smooth; gloss 1 lacquered; and how much light gets through
    let stuff: any = vec3(1, 0, 0);
    if (options.ivory) {
      const h = hash(i.add(uint(11 * N)));
      const own = hash(i.add(uint(13 * N)));
      tint = mix(vec3(1.0, 0.965, 0.9), vec3(0.97, 0.92, 0.84), own);
      for (const [k, a] of ACCENTS.entries()) tint = select(h.greaterThan(0.95 + (k * 0.05) / 3), vec3(...a), tint);
      tint = mix(vec3(1.0, 0.94, 0.95), tint, u.colourful);
      const kind = hash(i.add(uint(17 * N)));
      const fuzz = select(kind.lessThan(0.38), float(1), select(kind.lessThan(0.62), float(0.35), float(0)));
      const gloss = select(kind.lessThan(0.62), float(0), select(kind.lessThan(0.82), float(0.45), float(1)));
      const t = hash(i.add(uint(19 * N)));
      const through = select(t.lessThan(0.32), t.div(0.32).mul(0.6).add(0.4), float(0)).mul(u.translucency);
      stuff = vec3(fuzz, gloss, through);
    }
    const vTint: any = varying(tint, "vBallTint");
    const vStuff: any = varying(stuff, "vBallStuff");
    const vKey = normalize(varying(inCard(light.key), "vBallKey"));
    const vRim = normalize(varying(inCard(light.rim ?? vec3(0.4, 0.4, -0.8)), "vBallRim"));
    const vUp = normalize(varying(inCard(vec3(0, 1, 0)), "vBallUp"));
    const vLit: any = varying(lit, "vBallLit");
    const vOcc: any = varying(open.mul(mix(float(1), float(0.45), pow(deep, 0.7))), "vBallOcc");
    const ao = AO.element(i);
    const vAoDir = varying(inCard(ao.xyz), "vBallAoDir");
    const vAoAll = varying(ao.w, "vBallAoAll");
    const vW = varying(centre, "vBallW");
    // the lanterns: summed in the vertex (a ball is small; one lantern is nearly always most of it), as a colour and
    // the way the most of it comes from
    let vLC: any = null;
    let vLD: any = null;
    if (light.lanterns) {
      let lc: any = vec3(0);
      let ld: any = vec3(0);
      light.lanterns.at.forEach((l: any, j: number) => {
        const d = l.xyz.sub(centre);
        // (softened as by a lamp a metre across: a lantern skimming the top must glow in it, not burn a hole)
        const d2 = dot(d, d).add(0.9);
        const b = u.at[j];
        // its own body between: the nearest the line from the ball to the lantern comes to the body's middle
        const t = clamp(dot(b.xyz.sub(centre), d).div(d2), 0, 1);
        const miss = length(b.xyz.sub(centre.add(d.mul(t))));
        const open = smoothstep(b.w.mul(0.45), b.w.mul(1.05), miss);
        const w = l.w.div(d2).mul(open).mul(0.6);
        lc = lc.add(light.lanterns!.colour[j].mul(w));
        ld = ld.add(d.div(sqrt(d2)).mul(w));
      });
      vLC = varying(lc, "vBallLanternC");
      vLD = varying(inCard(ld), "vBallLanternD");
    }

    const rr = length(vQ);
    const dir = vQ.div(max(rr, 1e-4));
    const fuzz = vStuff.x;
    const edge = float(1)
      .add(mx_noise_float(vec3(dir.mul(2.5), vSeed)).mul(0.07))
      .add(mx_noise_float(vec3(vQ.mul(16), vSeed.add(5))).mul(0.1))
      .add(mx_noise_float(vec3(dir.mul(24), vSeed.add(9))).mul(0.08))
      .sub(0.98)
      .mul(fuzz)
      .add(0.98);
    const alpha = smoothstep(edge, edge.sub(mix(float(0.025), float(0.06), fuzz)), rr);
    const nz = sqrt(max(float(1).sub(rr.mul(rr)), 0));
    const n = normalize(vec3(dir.mul(min(rr, 1)) as any, nz));
    const fibres = mx_noise_float(vec3(vQ.mul(9), vSeed.add(2)))
      .mul(0.1)
      .add(mx_noise_float(vec3(dir.mul(18) as any, rr.mul(3).add(vSeed.add(4)))).mul(0.08))
      .mul(fuzz)
      .add(1);
    const ny = dot(n, vUp);
    // soft: the key wrapped far round, and the bright pit thrown up into its underside
    const wrap = clamp(dot(n, vKey).add(0.45).div(1.45), 0, 1);
    const below = clamp(ny.negate(), 0, 1);
    // its neighbours' shade on it: darkest where it faces them (where they touch), a little all over
    const aoLen = length(vAoDir);
    const facingThem = max(dot(n, vAoDir.div(max(aoLen, 1e-4))), 0);
    const blocked = aoLen.mul(pow(facingThem, 1.6)).mul(2.6).add(vAoAll.mul(0.14));
    const contact = clamp(float(1).sub(blocked.mul(u.occlusion)), 0.08, 1);
    const occ = vOcc.mul(contact);
    // painted, not dimmed: in its shade a ball goes to a deeper, more saturated colour of its own (its colour
    // cubed, with a lilac-pink cast, so white goes lilac and pink goes raspberry), never towards grey
    let shadeColour: any = pow(vTint, vec3(3)).mul(vec3(0.82, 0.6, 0.86));
    if (options.ivory) {
      // (ivory's shade a rosy beige; through a translucent one it is shallow and warm, as in wax)
      shadeColour = pow(vTint, vec3(2.6)).mul(vec3(0.9, 0.68, 0.66));
      shadeColour = mix(shadeColour, vTint.mul(vec3(1.0, 0.8, 0.66)), vStuff.z.mul(0.65));
    }
    const skyAmount = mix(float(0.28), float(0.58), ny.mul(0.5).add(0.5)).mul(occ);
    const keyAmount = pow(wrap, 1.5).mul(vLit).mul(mix(float(0.4), float(1), occ));
    const amount = skyAmount.add(keyAmount.mul(0.75));
    // deep in the pit, darker still, but the same deep colour
    const deepest = mix(float(options.ivory ? 0.62 : 0.45), float(1), occ);
    let c: any = mix(shadeColour.mul(deepest), vTint, clamp(amount, 0, 1)).mul(1.15);
    // the pit's light thrown up into its underside: its own colour, warmed
    c = c.add(vTint.mul(vec3(1.0, 0.85, 0.9)).mul(below.mul(0.22)).mul(vOcc));
    // past full light it only gets brighter in its own colour; and its fuzzy edge catches the rim light
    c = c.add(vTint.mul(max(amount.sub(1), 0).mul(0.6)));
    const rimColour = light.rimColour ?? light.sky;
    const velvet = rimColour
      .mul(clamp(dot(n, vRim).add(0.5), 0, 1.3))
      .mul(0.25)
      .add(wrap.mul(vLit).mul(0.2))
      .mul(pow(float(1).sub(nz), 2))
      .mul(occ);
    c = c.add(vTint.mul(velvet).mul(options.ivory ? fuzz.mul(0.7).add(0.3) : 1));
    if (options.ivory) {
      const gloss = vStuff.y.mul(u.shine);
      const through = vStuff.z;
      // light through it: the key from behind comes out on the side we see, most where it is thinnest (its edge),
      // in a warmer colour of its own; and inside, a soft glow of what it takes in
      const back = clamp(dot(n, vKey).negate().add(0.35).div(1.35), 0, 1);
      const thin = mix(float(0.55), float(1), pow(float(1).sub(nz), 1.5));
      const lightKey = light.keyColour.div(max(dot(light.keyColour, vec3(0.333)), 1e-3));
      c = c.add(vTint.mul(vec3(1.0, 0.82, 0.62)).mul(lightKey).mul(back.mul(back).mul(thin).mul(vLit).mul(through).mul(1.5)));
      c = c.add(vTint.mul(vec3(1.0, 0.88, 0.75)).mul(through.mul(0.18)).mul(occ));
      // its gloss: the key's highlight, small and sharp the glossier, and the sky in its edge
      const shin = mix(float(18), float(140), gloss);
      const h = normalize(vKey.add(vec3(0, 0, 1)));
      const spec = pow(max(dot(n, h), 0), shin).mul(shin.mul(0.02).add(0.35)).mul(gloss).mul(vLit).mul(mix(float(0.3), float(1), occ));
      c = c.add(lightKey.mul(spec).mul(0.55));
      // the bright sky above in it, a soft window on its top
      const hs = normalize(vUp.add(vec3(0, 0, 1)));
      c = c.add(light.sky.add(vec3(0.25)).mul(pow(max(dot(n, hs), 0), shin.mul(0.35))).mul(gloss).mul(0.9).mul(occ));
      const fres = pow(float(1).sub(nz), 3).mul(gloss).mul(0.35).mul(occ);
      c = c.add(light.sky.add(rimColour.mul(clamp(dot(n, vRim), 0, 1))).mul(fres));
    }
    if (light.tone) c = c.mul(mix(light.tone.shade, light.tone.lit, clamp(keyAmount, 0, 1)));
    if (vLC) {
      const lw = clamp(dot(n, normalize(vLD.add(vec3(0, 0, 1e-4)))).add(0.6).div(1.6), 0, 1);
      c = c.add(vTint.mul(vLC).mul(lw).mul(mix(float(0.3), float(1), occ)));
    }
    c = c.mul(fibres);
    c = mix(c, light.haze, smoothstep(20, 46, vW.sub(cameraPosition).length()).mul(0.75));
    material.colorNode = c;
    material.opacityNode = alpha;
    material.alphaTest = 0.5;
    material.alphaToCoverage = true;
  }
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = "shells";

  let frame = 0;
  let started = false;
  const update = (renderer: WebGPURenderer, dt: number, time: number, eyeX: number, camera: PerspectiveCamera) => {
    u.dt.value = Math.min(Math.max(dt, 1 / 240), 1 / 30) / STEPS;
    u.time.value = time;
    u.eyeX.value = eyeX;
    u.frame.value = frame++ % 100000;
    camera.matrixWorld.extractBasis(u.right.value, u.up.value, new Vector3());
    if (!started) {
      renderer.compute(init);
      started = true;
    }
    const passes = [];
    for (const collide of collides) passes.push(integrate, clear, insert, collide);
    passes.push(occlude);
    renderer.compute(passes);
  };
  return { meshes: [mesh], update, uniforms: u, count: N };
}
