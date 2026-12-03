// Birds build a nest from space itself (pocket.html). A small bird lands on a twig; instead of gathering twigs it
// pulls the forest: everything within reach stretches and folds towards it into a bowl, the hazel's leaves and
// bark and, beyond them, the far wood (the panorama, by bending the view rays). The bowl closes over the bird into
// a pocket, the pocket shrinks to nothing with the bird inside, and unfolds again, the forest as it was. Another
// bird comes. Three birds, twelve seconds each: an exact loop of 36 s.
//
// The warp, about the bowl's centre B, for a point at distance r in direction u:
//   r  -> mix(r, shell + layer * r, w)        all within reach comes to a shell, the farther the deeper in its wall
//   u  -> its angle from straight down scaled by open / pi, by w: folded into the lower half (open = pi/2, a bowl)
//         or the whole sphere (open = pi, a pocket closed over the bird)
//   w = pull, falling smoothly to 0 from 0.55 reach to reach (which grows while the bird pulls)
// It is smooth and, along r, one to one, so the forest stretches instead of tearing (but for the one line straight
// up from the bird, which opens to the bowl's rim).
import { Fn, faceDirection, normalWorld, smoothstep, acos, atan, attribute, clamp, cos, cross, dFdx, dFdy, dot, exp, float, length, max, mix, normalize, positionLocal, positionWorld, select, sin, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, NodeMaterial, Vector3 } from "three/webgpu";
import type { Look } from "./look.ts";

type V3 = Node<"vec3">;

export const PERCHES = [new Vector3(0.152, -0.068, 0.052), new Vector3(-0.123, -0.016, -0.036), new Vector3(-0.043, 0.183, 0.003)];
export const SECONDS = 12; // a bird
const SHELL = 0.09,
  LAYER = 0.1;

export const pocketU = {
  B: uniform(new Vector3(0, 0, 1)),
  pull: uniform(0),
  open: uniform(Math.PI / 2),
  shell: uniform(SHELL),
  layer: uniform(LAYER),
  reach: uniform(0.4),
  spreadUp: uniform(0.55),
};

export const pocket = (p: V3) => {
  const U = pocketU;
  const d = p.sub(U.B);
  const r = max(length(d), 1e-5);
  const u = d.div(r);
  // all within the inner part of the reach comes wholly; beyond, the forest stretches back to where it was
  const w = U.pull.mul(smoothstep(U.reach, U.reach.mul(0.55), r));
  const r2 = mix(r, U.shell.add(U.layer.mul(r)), w);
  const beta = acos(clamp(u.z.negate(), -1, 1));
  const az = atan(u.y, u.x);
  // the bush is mostly below the bird: spread what comes from below up the bowl's sides (a power under 1)
  const b2 = mix(beta, beta.div(Math.PI).pow(U.spreadUp).mul(U.open), w);
  const u2 = vec3(sin(b2).mul(cos(az)), sin(b2).mul(sin(az)), cos(b2).negate());
  return U.B.add(u2.mul(r2));
};

/** the far wood pulled too: a view ray near the pocket's direction looks farther out from it */
export const pocketRay = (v: V3, eye: V3) => {
  const U = pocketU;
  const dB = normalize(U.B.sub(eye));
  const c = clamp(dot(v, dB), -1, 1);
  const g = acos(c);
  const g2 = g.mul(float(1).add(U.pull.mul(U.reach).mul(5).mul(exp(g.div(0.5).pow(2).negate()))));
  const perp = normalize(v.sub(dB.mul(c)).add(vec3(1e-6, 0, 0)));
  return normalize(dB.mul(cos(g2)).add(perp.mul(sin(g2))));
};

// ---- the bird: a small songbird, 11 cm, built in its own frame (x forward, z up, the origin at its feet)
function birdGeometry() {
  const pos: number[] = [],
    wing: number[] = []; // side (-1, 1, or 0 for the body), how far out along the wing
  const idx: number[] = [];
  const add = (p: number[], side = 0, out = 0) => {
    pos.push(...p);
    wing.push(side, out);
    return pos.length / 3 - 1;
  };
  // body and head: one lathe along x, an egg running into the head
  const prof: [number, number, number][] = [
    // x, radius, centre z
    [-0.045, 0.002, 0.03],
    [-0.035, 0.009, 0.029],
    [-0.02, 0.015, 0.027],
    [-0.002, 0.018, 0.026],
    [0.015, 0.016, 0.028],
    [0.026, 0.011, 0.033],
    [0.031, 0.0105, 0.038],
    [0.039, 0.011, 0.04],
    [0.046, 0.008, 0.04],
    [0.05, 0.003, 0.039],
  ];
  const seg = 20;
  const fine: [number, number, number][] = [];
  for (let i = 0; i < prof.length - 1; i++)
    for (let k = 0; k < 3; k++) {
      const a = prof[i],
        b = prof[i + 1],
        f = k / 3,
        g = f * f * (3 - 2 * f);
      fine.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * g, a[2] + (b[2] - a[2]) * g]);
    }
  fine.push(prof[prof.length - 1]);
  const rings = fine.map(([x, r, zc]) => {
    const ring: number[] = [];
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      ring.push(add([x, Math.cos(a) * r, zc + Math.sin(a) * r * 0.95]));
    }
    return ring;
  });
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < seg; k++) {
      const a = rings[i][k],
        b = rings[i][(k + 1) % seg],
        c = rings[i + 1][k],
        d = rings[i + 1][(k + 1) % seg];
      idx.push(a, c, b, b, c, d);
    }
  // beak
  const tip = add([0.062, 0, 0.038]);
  const bk = [add([0.049, 0.003, 0.04]), add([0.049, -0.003, 0.04]), add([0.049, 0, 0.035])];
  idx.push(bk[0], bk[1], tip, bk[1], bk[2], tip, bk[2], bk[0], tip);
  // tail: a fan behind, a little up
  const t0 = add([-0.04, 0.005, 0.03]),
    t1 = add([-0.04, -0.005, 0.03]),
    t2 = add([-0.085, -0.014, 0.036]),
    t3 = add([-0.085, 0.014, 0.036]);
  idx.push(t0, t1, t2, t0, t2, t3);
  // wings: pointed, tapered; their root on the shoulder
  for (const side of [1, -1]) {
    const y = 0.012 * side;
    const pts: [number, number, number][] = [
      [0.012, y, 0.036],
      [-0.022, y, 0.034],
      [0.004, y + 0.04 * side, 0.036],
      [-0.03, y + 0.04 * side, 0.034],
      [-0.012, y + 0.075 * side, 0.036],
      [-0.04, y + 0.09 * side, 0.035],
    ];
    const v = pts.map((p) => add(p, side, Math.abs(p[1] - y)));
    idx.push(v[0], v[2], v[1], v[1], v[2], v[3], v[2], v[4], v[3], v[3], v[4], v[5]);
  }
  // legs, two thin wedges down to the feet
  for (const side of [1, -1]) {
    const a = add([0.004, 0.004 * side, 0.016]),
      b = add([-0.002, 0.004 * side, 0.016]),
      c = add([0.002, 0.004 * side, 0]);
    idx.push(a, b, c);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("wing", new BufferAttribute(new Float32Array(wing), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createBird(look: Look) {
  const U = {
    flap: uniform(0), // wing angle up at the shoulder (radians)
    flapTip: uniform(0), // and at the tip, which lags
    fold: uniform(1), // 1 folded along the body
  };
  const g = birdGeometry();
  const m = new NodeMaterial();
  m.side = DoubleSide;
  const wingA = attribute<"vec2">("wing");
  const place = (p: V3) => {
    const side = wingA.x,
      out = wingA.y;
    const root = vec3(p.x, side.mul(0.012), float(0.035));
    const rel = p.sub(root);
    // flapping: about the x axis through the shoulder
    const a = mix(U.flap, U.flapTip, smoothstep(0.02, 0.09, out)).mul(side);
    const flapped = root.add(vec3(rel.x, rel.y.mul(cos(a)).sub(rel.z.mul(sin(a))), rel.y.mul(sin(a)).add(rel.z.mul(cos(a)))));
    // folded: the span laid back along the flank
    const folded = vec3(p.x.sub(out.mul(0.75)), side.mul(float(0.016).add(out.mul(0.02))), float(0.034).add(out.mul(0.04)));
    return select(side.abs().greaterThan(0.5), mix(flapped, folded, U.fold), p);
  };
  m.positionNode = Fn(() => place(positionLocal))();
  // dark brown above, buff below
  const pl = positionLocal;
  const below = clamp(float(0.028).sub(pl.z).div(0.01), 0, 1).mul(select(wingA.x.abs().greaterThan(0.5), float(0), float(1)));
  const albedo = mix(vec3(0.05, 0.033, 0.02), vec3(0.2, 0.15, 0.1), below);
  // flat normals from the screen derivatives (the wings move, so the attribute normals would lie)
  const flat = normalize(cross(dFdx(positionWorld), dFdy(positionWorld)));
  const n = select(wingA.x.abs().greaterThan(0.5), flat.mul(faceDirection), normalWorld);
  const lit = look.lit(positionWorld, n, albedo, { rough: 0.7, spec: 0.3, specWeight: 0.3 });
  const seen = look.fog(positionWorld, lit.direct, lit.amb);
  m.colorNode = seen.direct;
  m.mrtNode = look.ambOut(seen.amb);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  return { mesh, U };
}


// ---- the schedule
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const seg = (t: number, a: number, b: number) => smooth((t - a) / (b - a));

export type Pose = { flapTip: number; reach: number; bird: number; pos: Vector3; dir: Vector3; bank: number; pitch: number; flap: number; fold: number; scale: number; pull: number; open: number; shell: number; layer: number; B: Vector3 };

/** everything at time t of the 36 s loop */
export function poseAt(T: number): Pose {
  const k = Math.floor(T / SECONDS) % PERCHES.length;
  const t = T - Math.floor(T / SECONDS) * SECONDS;
  const P = PERCHES[k];
  // it comes in from far off to the side, high, and drops to the twig
  const side = k % 2 === 0 ? 1 : -1;
  const Q = new Vector3(side * 1.1, -0.2 + 0.3 * k, 0.55);
  const c1 = new Vector3(side * 0.6, -0.35, 0.35);
  const c2 = P.clone().add(new Vector3(side * 0.12, -0.04, 0.12));
  const bez = (s: number) => {
    const u = 1 - s;
    return Q.clone()
      .multiplyScalar(u * u * u)
      .addScaledVector(c1, 3 * u * u * s)
      .addScaledVector(c2, 3 * u * s * s)
      .addScaledVector(P, s * s * s);
  };
  const F = 3.0; // seconds of flight
  let pos: Vector3, dir: Vector3;
  let flapTip = 0,
    flap = 0,
    fold = 1,
    bank = 0,
    pitch = 0;
  if (t < F) {
    // slowing as it lands
    const s = 1 - Math.pow(1 - t / F, 1.7);
    pos = bez(s);
    dir = bez(Math.min(s + 0.01, 1)).sub(bez(Math.max(s - 0.01, 0)));
    dir.z *= 0.5;
    dir.normalize();
    fold = 0;
    const flapping = t < F - 0.9 ? 1 : 0;
    // beats in bursts, gliding between them, then the flare with the wings up
    const burst = Math.sin(t * Math.PI * 2 * 0.9) > -0.3 ? 1 : 0.15;
    const beat = t * Math.PI * 2 * 11;
    flap = flapping ? Math.sin(beat) * 0.8 * burst + 0.15 : 0.9 + 0.3 * Math.sin((t - F) * 30);
    flapTip = flapping ? Math.sin(beat - 0.9) * 1.1 * burst + 0.1 : flap + 0.35;
    bank = -side * 0.35 * Math.sin((t / F) * Math.PI);
    pitch = t > F - 0.6 ? 0.5 * seg(t, F - 0.6, F - 0.1) : 0;
  } else {
    pos = P.clone();
    dir = new Vector3(-side * 0.6, -0.8, 0).normalize(); // turned three quarters to the eye
    fold = seg(t, F, F + 0.45);
    flap = 0.9 * (1 - fold);
    flapTip = flap;
    pitch = 0.5 * (1 - seg(t, F, F + 0.3));
  }
  // the pull, the close, the vanishing, the unfolding
  const pull = seg(t, 3.6, 4.2) * (1 - seg(t, 9.4, 12));
  const open = Math.PI / 2 + (Math.PI / 2) * seg(t, 7.6, 8.9);
  const gone = seg(t, 8.8, 9.4);
  const shell = SHELL * (1 - 0.95 * gone);
  const layer = LAYER * (1 - 0.9 * gone);
  // the bowl's centre a little over the bird's feet, so it sits in its floor; the bird sinks to the middle
  const B = P.clone().add(new Vector3(0, 0, SHELL * 0.75));
  const sink = seg(t, 7.6, 9.0);
  pos = pos.clone().lerp(B.clone().add(new Vector3(0, 0, -0.025)), sink);
  const scale = (1 - 0.5 * sink) * (1 - gone);
  // the reach grows while it pulls, gathering the forest from the bird outwards
  const reach = 0.04 + seg(t, 3.6, 7.2) * 0.96;
  return { flapTip, bird: k, pos, dir, bank, pitch, flap, fold, scale, pull, open, shell, layer, B, reach };
}
