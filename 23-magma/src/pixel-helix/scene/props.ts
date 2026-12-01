import {
  attribute,
  cos,
  float,
  mix,
  max,
  positionLocal,
  select,
  step,
  sin,
  smoothstep,
  sqrt,
  vec3,
} from "three/tsl";
import { RAMP } from "../pixel/ramps";
import { createSplats } from "./splats";
import {
  ASH_END,
  FLAKE_GONE,
  LAMP_FILL,
  REACH,
  WAVE,
  flakeClocks,
  lampShinesThrough,
  windLean,
  perLoop,
  surfaceOutput,
  uFlex,
  waveBurn,
  waveFlood,
  waveGrowth,
  waveHeat,
  windCycles,
} from "./shared";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshLambertNodeMaterial,
  Vector3,
} from "three/webgpu";
import {
  FALL_TS,
  P,
  PERIOD,
  TAU,
  bed,
  clamp,
  harm,
  hasCeiling,
  lavaDist,
  lavaInner,
  lavaOuter,
  lavaS,
  lavaW,
  lerp,
  mulberry32,
  notch,
  point,
  radialDir,
  sigma,
  smoothstep as sstep,
  tangentDir,
  toLower,
  under,
  wallHeight,
  wrap,
} from "./helix";

const UP = new Vector3(0, 1, 0);
/**
 * What a prop asks for instead of a colour: a palette ramp, plus a nudge to
 * the light value (negative = a swatch or so darker than the lighting says).
 * Lighting still decides the swatch; this only biases it.
 */
type Tone = { ramp: number; b: number };
const T = (ramp: number, b = 0): Tone => ({ ramp, b });
const mixC = (a: Tone, b: Tone, k: number): Tone => {
  k = clamp(k);
  if (a.ramp !== b.ramp) return k < 0.5 ? a : b;
  return T(a.ramp, lerp(a.b, b.b, k));
};

type VertOpts = {
  /** blend the face normal towards +Y (soft, readable foliage shading) */
  up?: number;
  /** leaf: fix the winding so the lit side faces the sky */
  leaf?: boolean;
  glow?: number | [number, number, number];
  emit?: number;
  sway?: number | [number, number, number];
};

const tri3 = (v: number | [number, number, number] | undefined) =>
  v === undefined ? [0, 0, 0] : typeof v === "number" ? [v, v, v] : v;

/** What the lava wave does to a thing. */
const KIND = {
  rock: 0, // takes the heat, nothing more
  leaf: 1, // catches, blackens, and blows away as ash
  wood: 2, // chars black and stands there until the green comes back
};

/** How far out from the centreline plants and boulders may stand. */
const BANK = P.floorHW - 0.1;

/** Accumulates flat-shaded triangles with baked colour / glow / sway data. */
class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  glow: number[] = [];
  sway: number[] = [];
  root: number[] = [];
  life: number[] = [];
  phase = 0;
  /** Angle along the spiral of the plant being built: when the wave reaches it. */
  plantT = 0;
  /** What the wave does to it: ROCK only glows, LEAF burns away, WOOD chars. */
  kind = KIND.leaf;
  /** Set while building a dab, so all its triangles drift off as one flake. */
  private flake: Vector3 | null = null;
  piece: number[] = [];
  /**
   * One record per leaf flake, for the splat it turns into when it burns
   * (scene/splats.ts): 20 floats, laid out as that file's five attributes.
   */
  splats: number[] = [];
  /** Below 1 darkens what is built: fakes shade for meshes that skip shadow maps. */
  shade = 1;
  /** Minimum light value: keeps unshadowed foliage from dropping to black. */
  baseEmit = 0;
  /**
   * Similarity applied to everything added: p -> pivot + (p - pivot) * scale.
   * Props are modelled at scale 1 and grown to match the turn they stand on.
   */
  pivot = new Vector3();
  scale = 1;
  private e1 = new Vector3();
  private e2 = new Vector3();
  private n = new Vector3();

  tri(
    a: Vector3,
    b: Vector3,
    c: Vector3,
    ca: Tone,
    cb: Tone,
    cc: Tone,
    o: VertOpts = {},
  ) {
    this.n.crossVectors(this.e1.subVectors(b, a), this.e2.subVectors(c, a));
    if (this.n.lengthSq() < 1e-12) return;
    const twiceArea = this.n.length();
    this.n.normalize();
    let vs = [a, b, c];
    let cs = [ca, cb, cc];
    let g = tri3(o.glow);
    let s = tri3(o.sway);
    if (o.leaf && this.n.y < 0) {
      this.n.negate();
      vs = [a, c, b];
      cs = [ca, cc, cb];
      g = [g[0], g[2], g[1]];
      s = [s[0], s[2], s[1]];
    }
    if (o.up) this.n.lerp(UP, o.up).normalize();
    const mid =
      this.flake ??
      this.e1
        .copy(a)
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3);
    if (!this.flake && this.kind === KIND.leaf) {
      // a lone triangle is its own flake: a splat as long as its longest
      // edge and as wide as the triangle is high
      const edges = [
        [a, b],
        [b, c],
        [c, a],
      ].sort(
        (p, q) => q[0].distanceToSquared(q[1]) - p[0].distanceToSquared(p[1]),
      );
      const long = edges[0][0].distanceTo(edges[0][1]);
      this.addSplat(
        mid,
        this.e2.subVectors(edges[0][1], edges[0][0]).normalize(),
        long / 2,
        twiceArea / long / 2,
        cs[0].ramp,
        (s[0] + s[1] + s[2]) / 3,
      );
    }
    for (let i = 0; i < 3; i++) {
      const k = this.scale;
      const o3 = this.pivot;
      this.pos.push(
        o3.x + (vs[i].x - o3.x) * k,
        o3.y + (vs[i].y - o3.y) * k,
        o3.z + (vs[i].z - o3.z) * k,
      );
      this.nor.push(this.n.x, this.n.y, this.n.z);
      // the ramp must be constant across a face (ids cannot interpolate);
      // the bias and the light floor can vary per vertex
      this.col.push(
        cs[0].ramp,
        cs[i].b + (this.shade - 1) * 0.45,
        o.emit ?? this.baseEmit,
      );
      this.glow.push(g[i]);
      this.sway.push(s[i] * k, this.phase);
      // For growing: where this vertex's plant is rooted, and how far along
      // the plant it sits (0 at the root, 1 for the furthest reach of the
      // tallest tree). Growth pushes out from the root; fire eats in from
      // the tips.
      this.root.push(o3.x, o3.y, o3.z);
      this.life.push(
        this.plantT,
        Math.min(1, vs[i].distanceTo(o3) / REACH),
        this.kind,
        k,
      );
      // ...and for burning: the middle of the flake this vertex belongs to
      // (a triangle, or a whole dab), which it shrinks towards as it lifts
      // off, plus a random number so flakes do not all go at once.
      const fx = o3.x + (mid.x - o3.x) * k;
      const fy = o3.y + (mid.y - o3.y) * k;
      const fz = o3.z + (mid.z - o3.z) * k;
      this.piece.push(fx, fy, fz, Builder.dice(fx, fy, fz));
    }
  }

  /** A flake's random number, from where it is: the same wherever it is asked. */
  private static dice(x: number, y: number, z: number) {
    const roll = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return roll - Math.floor(roll);
  }

  /**
   * Record the splat that stands in for a flake: an ellipse lying in the
   * flake's plane, `major` (a unit vector) by `halfLong` x `halfWide`.
   * Call with `this.n` holding the flake's normal.
   */
  private addSplat(
    mid: Vector3,
    major: Vector3,
    halfLong: number,
    halfWide: number,
    ramp: number,
    sway: number,
  ) {
    const k = this.scale;
    const o3 = this.pivot;
    const x = o3.x + (mid.x - o3.x) * k;
    const y = o3.y + (mid.y - o3.y) * k;
    const z = o3.z + (mid.z - o3.z) * k;
    this.splats.push(
      ...[x, y, z, Builder.dice(x, y, z)],
      ...[major.x, major.y, major.z, halfLong * k],
      ...[this.n.x, this.n.y, this.n.z, ramp],
      ...[o3.x, o3.y, o3.z, this.plantT],
      ...[halfWide * k, k, sway * k, this.phase],
    );
  }

  quad(
    a: Vector3,
    b: Vector3,
    c: Vector3,
    d: Vector3,
    ca: Tone,
    cb: Tone,
    cc: Tone,
    cd: Tone,
    o: VertOpts = {},
  ) {
    const g = tri3(o.glow);
    const s = tri3(o.sway);
    // glow/sway given per "a,b / c,d" pair: [ab, cd, _]
    this.tri(a, b, c, ca, cb, cc, {
      ...o,
      glow: [g[0], g[0], g[1]],
      sway: [s[0], s[0], s[1]],
    });
    this.tri(a, c, d, ca, cc, cd, {
      ...o,
      glow: [g[0], g[1], g[1]],
      sway: [s[0], s[1], s[1]],
    });
  }

  /**
   * A round dab facing `n`: the ink-studio brush stroke. Foliage built from
   * these reads as clusters of soft dots rather than as polygons.
   */
  dab(c: Vector3, n: Vector3, r: number, tone: Tone, o: VertOpts = {}) {
    const u = new Vector3()
      .crossVectors(n, Math.abs(n.y) > 0.95 ? new Vector3(1, 0, 0) : UP)
      .normalize();
    const v = new Vector3().crossVectors(n, u);
    const ring = [0, 1, 2, 3, 4, 5].map((i) => {
      const a = (i / 6) * Math.PI * 2;
      return c
        .clone()
        .addScaledVector(u, Math.cos(a) * r)
        .addScaledVector(v, Math.sin(a) * r);
    });
    if (this.kind === KIND.leaf) {
      this.n.copy(n);
      if (o.leaf && n.y < 0) this.n.negate();
      this.addSplat(c, u, r, r, tone.ramp, tri3(o.sway)[0]);
    }
    this.flake = c;
    for (let i = 0; i < 6; i++)
      this.tri(c, ring[i], ring[(i + 1) % 6], tone, tone, tone, o);
    this.flake = null;
  }

  build() {
    const geo = new BufferGeometry();
    const f = (a: number[], n: number) =>
      new BufferAttribute(new Float32Array(a), n);
    geo.setAttribute("position", f(this.pos, 3));
    geo.setAttribute("normal", f(this.nor, 3));
    geo.setAttribute("aTone", f(this.col, 3));
    geo.setAttribute("aGlow", f(this.glow, 1));
    geo.setAttribute("aSway", f(this.sway, 2));
    geo.setAttribute("aRoot", f(this.root, 3));
    geo.setAttribute("aLife", f(this.life, 4));
    geo.setAttribute("aPiece", f(this.piece, 4));
    return geo;
  }
}

// ---- palettes -------------------------------------------------------------

const LEAF = {
  deep: T(RAMP.leaf, -0.3),
  dark: T(RAMP.leaf, -0.2),
  mid: T(RAMP.leaf, -0.1),
  light: T(RAMP.leaf, 0),
  bright: T(RAMP.leaf, 0.1),
  olive: T(RAMP.vine, -0.05),
  gold: T(RAMP.vine, 0.1),
};
const VINE = [-0.28, -0.2, -0.12, -0.04, 0.04, 0.12].map((b) =>
  T(RAMP.vine, b),
);
const STONE = {
  dark: T(RAMP.rock, -0.1),
  mid: T(RAMP.rock, -0.03),
  light: T(RAMP.rock, 0.04),
  top: T(RAMP.rock, 0.1),
};
const BARK = {
  dark: T(RAMP.bark, -0.1),
  mid: T(RAMP.bark, 0),
  light: T(RAMP.bark, 0.1),
};
/** Canopy mixes: mostly petals, a few leaves showing through. */
const BLOSSOM = [
  T(RAMP.blossom, -0.36),
  T(RAMP.blossom, -0.29),
  T(RAMP.blossom, -0.22),
  T(RAMP.blossom, -0.14),
  T(RAMP.blossom, -0.06),
  T(RAMP.leaf, -0.15),
];
const GREENERY = [
  T(RAMP.leaf, -0.25),
  T(RAMP.leaf, -0.15),
  T(RAMP.leaf, -0.05),
  T(RAMP.moss, -0.1),
];

// ---- foliage --------------------------------------------------------------

type FrondOpts = {
  len: number;
  e0: number; // launch elevation (radians)
  droop: number; // how far it arches over
  leaf: number; // leaflet length
  nodes?: number;
  a: Tone; // base colour
  b: Tone; // tip colour
  glow?: number;
};

/** Arching spine shared by fronds and blades. */
function spine(base: Vector3, yaw: number, o: FrondOpts, nodes: number) {
  const dirH = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const pts: Vector3[] = [];
  const p = base.clone();
  for (let i = 0; i <= nodes; i++) {
    pts.push(p.clone());
    const ang = o.e0 - o.droop * Math.pow(i / nodes, 1.25);
    p.addScaledVector(dirH, (Math.cos(ang) * o.len) / nodes);
    p.y += (Math.sin(ang) * o.len) / nodes;
  }
  return { pts, side: new Vector3(-Math.sin(yaw), 0, Math.cos(yaw)) };
}

/** Pinnate frond (palm / fern / cycad): one triangle per leaflet. */
function frond(b: Builder, base: Vector3, yaw: number, o: FrondOpts) {
  const nodes = o.nodes ?? 11;
  const { pts, side } = spine(base, yaw, o, nodes);
  const fwd = new Vector3();
  const mid = new Vector3();
  const tip = new Vector3();
  for (let i = 0; i < nodes; i++) {
    const u = (i + 0.5) / nodes;
    const p0 = pts[i];
    const p1 = pts[i + 1];
    fwd.subVectors(p1, p0).normalize();
    mid.addVectors(p0, p1).multiplyScalar(0.5);
    const ll = o.leaf * Math.pow(Math.sin(Math.PI * (0.14 + 0.82 * u)), 0.8);
    const cBase = mixC(o.a, o.b, u * 0.55);
    const cTip = mixC(o.a, o.b, 0.45 + u * 0.6);
    const sw: [number, number, number] = [
      u * u,
      u * u,
      (u + 0.25) * (u + 0.25),
    ];
    const g = o.glow ?? 0;
    for (const sgn of [1, -1]) {
      tip
        .copy(mid)
        .addScaledVector(side, sgn * ll * 0.9)
        .addScaledVector(fwd, ll * 0.5)
        .addScaledVector(UP, -ll * 0.28);
      b.tri(p0, p1, tip, cBase, cBase, cTip, {
        leaf: true,
        up: 0.45,
        sway: sw,
        glow: g,
      });
    }
  }
  // terminal leaflet
  const end = pts[nodes];
  tip.copy(end).addScaledVector(fwd, o.leaf * 0.6);
  b.tri(
    pts[nodes - 1],
    end.clone().addScaledVector(side, 0.03),
    tip,
    o.b,
    o.b,
    o.b,
    {
      leaf: true,
      up: 0.45,
      sway: 1,
    },
  );
}

/** Broad strap leaf (banana / bird's-nest fern) with a folded midrib. */
function blade(b: Builder, base: Vector3, yaw: number, o: FrondOpts) {
  const nodes = o.nodes ?? 7;
  const { pts, side } = spine(base, yaw, o, nodes);
  const edge = (i: number, sgn: number) => {
    const u = i / nodes;
    const w = o.leaf * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.7)), 0.85);
    // slight ripple along the edge
    const wob = 1 + 0.12 * Math.sin(i * 2.3 + yaw * 5);
    return pts[i]
      .clone()
      .addScaledVector(side, sgn * w * wob)
      .addScaledVector(UP, w * 0.38);
  };
  for (let i = 0; i < nodes; i++) {
    const u0 = i / nodes;
    const u1 = (i + 1) / nodes;
    const rib0 = mixC(o.a, o.b, 0.5 + u0 * 0.5);
    const rib1 = mixC(o.a, o.b, 0.5 + u1 * 0.5);
    // alternate the tone per segment to hint at leaf veins
    const dark = i % 2 ? 0.0 : 0.18;
    const e0 = mixC(o.a, o.b, u0 * 0.5 + dark);
    const e1 = mixC(o.a, o.b, u1 * 0.5 + dark);
    const sw: [number, number, number] = [u0 * u0, u1 * u1, 0];
    const g = o.glow ?? 0;
    for (const sgn of [1, -1]) {
      b.quad(
        pts[i],
        edge(i, sgn),
        edge(i + 1, sgn),
        pts[i + 1],
        rib0,
        e0,
        e1,
        rib1,
        {
          leaf: true,
          up: 0.4,
          sway: [sw[0], sw[1], 0],
          glow: g,
        },
      );
    }
  }
}

function fern(
  b: Builder,
  base: Vector3,
  rng: () => number,
  scale = 1,
  glow = 0,
) {
  b.phase = rng() * TAU;
  const n = 7 + Math.floor(rng() * 4);
  const yaw0 = rng() * TAU;
  for (let i = 0; i < n; i++) {
    frond(b, base, yaw0 + (i / n) * TAU + (rng() - 0.5) * 0.5, {
      len: (0.7 + rng() * 0.55) * scale,
      e0: 0.65 + rng() * 0.6,
      droop: 1.5 + rng() * 0.5,
      leaf: 0.2 * scale,
      nodes: 9,
      a: rng() < 0.5 ? LEAF.deep : LEAF.dark,
      b: rng() < 0.3 ? LEAF.bright : LEAF.light,
      glow,
    });
  }
}

function broadleaf(
  b: Builder,
  base: Vector3,
  rng: () => number,
  scale = 1,
  glow = 0,
) {
  b.phase = rng() * TAU;
  const n = 6 + Math.floor(rng() * 3);
  const yaw0 = rng() * TAU;
  for (let i = 0; i < n; i++) {
    blade(b, base, yaw0 + (i / n) * TAU + (rng() - 0.5) * 0.6, {
      len: (0.8 + rng() * 0.6) * scale,
      e0: 0.85 + rng() * 0.55,
      droop: 1.2 + rng() * 0.6,
      leaf: (0.16 + rng() * 0.08) * scale,
      a: LEAF.dark,
      b: rng() < 0.35 ? LEAF.bright : LEAF.light,
      glow,
    });
  }
}

/** Rosette of narrow leaves with a red flower spike. */
function bromeliad(b: Builder, base: Vector3, rng: () => number, glow = 0) {
  b.phase = rng() * TAU;
  const yaw0 = rng() * TAU;
  for (let i = 0; i < 8; i++) {
    blade(b, base, yaw0 + (i / 8) * TAU, {
      len: 0.42 + rng() * 0.25,
      e0: 0.9 + rng() * 0.3,
      droop: 1.5,
      leaf: 0.055,
      nodes: 4,
      a: LEAF.deep,
      b: LEAF.mid,
      glow,
    });
  }
  const red = [-0.3, -0.12, 0.0, 0.14].map((b) => T(RAMP.flower, b));
  const h = 0.6 + rng() * 0.35;
  const stemTop = base.clone().addScaledVector(UP, h * 0.45);
  const tip = base.clone().addScaledVector(UP, h);
  const r = 0.11;
  const ring = [0, 1, 2, 3].map((i) => {
    const a = yaw0 + (i / 4) * TAU;
    return base
      .clone()
      .addScaledVector(UP, h * 0.62)
      .add(new Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
  });
  for (let i = 0; i < 4; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % 4];
    b.tri(p, q, tip, red[1], red[2], red[3], {
      emit: 0.7,
      sway: [0.3, 0.3, 0.5],
    });
    b.tri(q, p, stemTop, red[1], red[1], red[0], { emit: 0.5, sway: 0.2 });
    // flared bracts
    const out = p.clone().sub(tip).setY(0).normalize();
    b.tri(
      p.clone().addScaledVector(UP, -0.06),
      p.clone().addScaledVector(out, 0.12).addScaledVector(UP, 0.05),
      p.clone().addScaledVector(UP, 0.12),
      red[1],
      red[3],
      red[2],
      { emit: 0.7, leaf: true, sway: 0.3 },
    );
  }
}

/** A few pale star flowers on thin stalks. */
function flowers(b: Builder, base: Vector3, rng: () => number) {
  b.phase = rng() * TAU;
  const white = T(RAMP.blossom, 0.3);
  const pink = T(RAMP.blossom, 0.12);
  const yellow = T(RAMP.flower, 0.25);
  const n = 2 + Math.floor(rng() * 3);
  for (let k = 0; k < n; k++) {
    const foot = base
      .clone()
      .add(new Vector3((rng() - 0.5) * 0.35, 0, (rng() - 0.5) * 0.35));
    const h = 0.3 + rng() * 0.35;
    const head = foot
      .clone()
      .add(new Vector3((rng() - 0.5) * 0.1, h, (rng() - 0.5) * 0.1));
    b.tri(
      foot.clone().add(new Vector3(0.015, 0, 0)),
      foot.clone().add(new Vector3(-0.015, 0, 0.01)),
      head,
      LEAF.dark,
      LEAF.dark,
      LEAF.light,
      { leaf: true, up: 0.5, sway: [0, 0, 0.6] },
    );
    const r = 0.1;
    const yaw0 = rng() * TAU;
    for (let i = 0; i < 5; i++) {
      const a0 = yaw0 + (i / 5) * TAU;
      const a1 = a0 + TAU / 10;
      const a2 = a0 - TAU / 10;
      const petal = (a: number, rr: number, y: number) =>
        head.clone().add(new Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr));
      b.tri(
        head,
        petal(a1, r * 0.55, 0.04),
        petal(a0, r, 0.09),
        yellow,
        pink,
        white,
        {
          leaf: true,
          up: 0.7,
          emit: 0.5,
          sway: 0.6,
        },
      );
      b.tri(
        head,
        petal(a0, r, 0.09),
        petal(a2, r * 0.55, 0.04),
        yellow,
        white,
        pink,
        {
          leaf: true,
          up: 0.7,
          emit: 0.5,
          sway: 0.6,
        },
      );
    }
  }
}

function grass(b: Builder, base: Vector3, rng: () => number, glow = 0) {
  b.phase = rng() * TAU;
  const n = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const h = 0.12 + rng() * 0.2;
    const foot = base
      .clone()
      .add(new Vector3(Math.cos(a) * 0.06, 0, Math.sin(a) * 0.06));
    const sideV = new Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(
      0.025,
    );
    const tip = foot
      .clone()
      .add(new Vector3(Math.cos(a) * h * 0.5, h, Math.sin(a) * h * 0.5));
    b.tri(
      foot.clone().add(sideV),
      foot.clone().sub(sideV),
      tip,
      LEAF.dark,
      LEAF.dark,
      rng() < 0.4 ? LEAF.olive : LEAF.light,
      {
        leaf: true,
        up: 0.6,
        sway: [0, 0, 0.5],
        glow,
      },
    );
  }
}

// ---- wood -----------------------------------------------------------------

/** Tapered tube along a polyline; returns nothing, writes into the builder. */
function tube(
  b: Builder,
  path: Vector3[],
  r0: number,
  r1: number,
  sides: number,
  cols: [Tone, Tone],
  sway0 = 0,
  sway1 = 0,
  glow0 = 0,
) {
  const rings: Vector3[][] = [];
  const dir = new Vector3();
  const x = new Vector3();
  const z = new Vector3();
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)];
    const c = path[Math.min(path.length - 1, i + 1)];
    dir.subVectors(c, a).normalize();
    x.crossVectors(
      dir,
      Math.abs(dir.y) > 0.9 ? new Vector3(1, 0, 0) : UP,
    ).normalize();
    z.crossVectors(dir, x);
    const k = i / (path.length - 1);
    const r = lerp(r0, r1, k) * (1 + 0.35 * Math.pow(1 - k, 6));
    rings.push(
      [...Array(sides).keys()].map((j) => {
        const ang = (j / sides) * TAU;
        return path[i]
          .clone()
          .addScaledVector(x, Math.cos(ang) * r)
          .addScaledVector(z, Math.sin(ang) * r);
      }),
    );
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const k0 = i / (rings.length - 1);
    const k1 = (i + 1) / (rings.length - 1);
    const col = cols[i % 2];
    const s0 = lerp(sway0, sway1, k0 * k0);
    const s1 = lerp(sway0, sway1, k1 * k1);
    const g0 = glow0 * Math.pow(1 - k0, 3);
    const g1 = glow0 * Math.pow(1 - k1, 3);
    for (let j = 0; j < sides; j++) {
      const j1 = (j + 1) % sides;
      b.quad(
        rings[i][j],
        rings[i][j1],
        rings[i + 1][j1],
        rings[i + 1][j],
        col,
        col,
        col,
        col,
        {
          sway: [s0, s1, 0],
          glow: [g0, g1, 0],
        },
      );
    }
  }
}

function palm(
  solid: Builder,
  b: Builder,
  base: Vector3,
  lean: Vector3,
  h: number,
  rng: () => number,
  glow = 0,
) {
  solid.phase = b.phase = rng() * TAU;
  const n = 9;
  const path: Vector3[] = [];
  const bend = 0.18 + rng() * 0.22;
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    path.push(
      base
        .clone()
        .addScaledVector(UP, h * k - 0.08)
        .addScaledVector(lean, h * bend * k * k),
    );
  }
  tube(solid, path, 0.15, 0.085, 6, [BARK.light, BARK.mid], 0, 0.5, glow);
  const top = path[n];
  const count = 11 + Math.floor(rng() * 4);
  const yaw0 = rng() * TAU;
  for (let i = 0; i < count; i++) {
    const tier = i % 3; // upright, spreading, hanging
    frond(b, top, yaw0 + (i / count) * TAU + (rng() - 0.5) * 0.3, {
      len: 1.5 + rng() * 0.7,
      e0: [1.15, 0.6, 0.05][tier] + (rng() - 0.5) * 0.25,
      droop: [1.5, 1.6, 1.3][tier] + rng() * 0.4,
      leaf: 0.4,
      nodes: 12,
      a: tier === 2 ? LEAF.deep : LEAF.dark,
      b: tier === 0 ? LEAF.bright : tier === 1 ? LEAF.light : LEAF.olive,
    });
  }
  // a few coconuts tucked under the crown
  for (let i = 0; i < 3; i++) {
    const a = rng() * TAU;
    rock(
      solid,
      top
        .clone()
        .add(new Vector3(Math.cos(a) * 0.12, -0.1, Math.sin(a) * 0.12)),
      0.08,
      rng,
      {
        cols: {
          dark: BARK.dark,
          mid: BARK.mid,
          light: BARK.mid,
          top: BARK.light,
        },
        detail: 0,
        sway: 0.5,
      },
    );
  }
}

/** Gnarled broadleaf tree with a clumpy canopy and hanging vines. */
function canopyTree(
  solid: Builder,
  b: Builder,
  base: Vector3,
  lean: Vector3,
  h: number,
  rng: () => number,
) {
  solid.phase = b.phase = rng() * TAU;
  const trunkTop = base
    .clone()
    .addScaledVector(UP, h * 0.55)
    .addScaledVector(lean, h * 0.38);
  const mid = base
    .clone()
    .addScaledVector(UP, h * 0.28)
    .addScaledVector(lean, h * 0.06);
  tube(
    solid,
    [base.clone().addScaledVector(UP, -0.1), mid, trunkTop],
    0.26,
    0.15,
    7,
    [BARK.mid, BARK.light],
  );
  const ends: Vector3[] = [];
  const nb = 4;
  const yaw0 = rng() * TAU;
  for (let i = 0; i < nb; i++) {
    const a = yaw0 + (i / nb) * TAU + (rng() - 0.5) * 0.5;
    const reach = h * (0.3 + rng() * 0.15);
    const end = trunkTop
      .clone()
      .add(
        new Vector3(
          Math.cos(a) * reach,
          h * (0.22 + rng() * 0.2),
          Math.sin(a) * reach,
        ),
      );
    const elbow = trunkTop
      .clone()
      .lerp(end, 0.5)
      .addScaledVector(UP, h * 0.08);
    tube(
      solid,
      [trunkTop, elbow, end],
      0.11,
      0.05,
      5,
      [BARK.mid, BARK.dark],
      0,
      0.25,
    );
    ends.push(end);
  }
  ends.push(trunkTop.clone().addScaledVector(UP, h * 0.42));
  // the shaded heart of each crown, seen between the petals
  const core = {
    dark: T(RAMP.blossom, -0.3),
    mid: T(RAMP.blossom, -0.24),
    light: T(RAMP.blossom, -0.18),
    top: T(RAMP.blossom, -0.12),
  };
  for (const e of ends) {
    const r = h * (0.26 + rng() * 0.1);
    // dark core, then a shell of loose leaves that breaks up the silhouette
    rock(b, e, r * 0.8, rng, {
      cols: core,
      detail: 1,
      squash: 0.72,
      rough: 0.3,
      sway: 0.3,
      up: 0.3,
    });
    leafShell(b, e, r, 0.72, 240, rng, BLOSSOM);
    for (let k = 0; k < 3; k++) {
      const a = rng() * TAU;
      const off = new Vector3(
        Math.cos(a) * r * 0.85,
        (rng() - 0.3) * r * 0.5,
        Math.sin(a) * r * 0.85,
      );
      leafShell(
        b,
        e.clone().add(off),
        r * (0.5 + rng() * 0.25),
        0.75,
        110,
        rng,
        BLOSSOM,
      );
    }
    // vines trailing from the canopy
    for (let k = 0; k < 5; k++) {
      const a = rng() * TAU;
      const top = e
        .clone()
        .add(
          new Vector3(
            Math.cos(a) * r * 0.75,
            -r * 0.35,
            Math.sin(a) * r * 0.75,
          ),
        );
      vine(
        b,
        top,
        new Vector3(Math.cos(a), 0, Math.sin(a)),
        0.4 + rng() * rng() * 1.5,
        rng,
      );
    }
  }
}

/** Round dabs scattered over an ellipsoid: a painterly canopy clump. */
function leafShell(
  b: Builder,
  centre: Vector3,
  r: number,
  squash: number,
  count: number,
  rng: () => number,
  tones: Tone[] = GREENERY,
) {
  const n = new Vector3();
  for (let i = 0; i < count; i++) {
    // uniform direction on the sphere, biased away from the underside
    const y = 1 - rng() * 1.75;
    const a = rng() * TAU;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    n.set(Math.cos(a) * q, y, Math.sin(a) * q);
    const p = centre
      .clone()
      .add(
        new Vector3(n.x * r, n.y * r * squash, n.z * r).multiplyScalar(
          0.8 + rng() * 0.32,
        ),
      );
    const tone = tones[Math.floor(rng() * tones.length)];
    // each dab is lit by its own facing; the belly of the clump also sits a
    // step darker, standing in for the occlusion ink-studio bakes
    const shade = n.y * 0.1 + (rng() - 0.5) * 0.12;
    b.dab(p, n, 0.09 + rng() * 0.09, T(tone.ramp, tone.b + shade), {
      leaf: true,
      up: 0.3,
      sway: 0.35,
    });
  }
}

/** A low flowering shrub: a green mound with blooms dotted over the top. */
function bush(
  b: Builder,
  base: Vector3,
  rng: () => number,
  scale = 1,
  blooms: Tone[] = BLOSSOM,
) {
  b.phase = rng() * TAU;
  const r = (0.3 + rng() * 0.16) * scale;
  const centre = base.clone().addScaledVector(UP, r * 0.7);
  leafShell(b, centre, r, 0.8, 70, rng, GREENERY);
  const n = new Vector3();
  for (let i = 0; i < 16; i++) {
    const a = rng() * TAU;
    const y = 0.25 + rng() * 0.75;
    const q = Math.sqrt(1 - y * y);
    n.set(Math.cos(a) * q, y, Math.sin(a) * q);
    const tone = blooms[Math.floor(rng() * (blooms.length - 1))];
    b.dab(
      centre
        .clone()
        .add(new Vector3(n.x * r, n.y * r * 0.8, n.z * r).multiplyScalar(1.08)),
      n,
      0.05 + rng() * 0.035,
      T(tone.ramp, tone.b + 0.1),
      { leaf: true, up: 0.4, sway: 0.35, emit: 0.55 },
    );
  }
}

// ---- rocks ----------------------------------------------------------------

type RockOpts = {
  cols?: { dark: Tone; mid: Tone; light: Tone; top: Tone };
  detail?: number;
  squash?: number;
  rough?: number;
  glow?: number;
  sway?: number;
  up?: number;
};

const ICO = [0, 1, 2].map((d) => new IcosahedronGeometry(1, d));

/** Lumpy faceted blob: boulders, coconuts and tree canopies all use it. */
function rock(
  b: Builder,
  centre: Vector3,
  r: number,
  rng: () => number,
  o: RockOpts = {},
) {
  const cols = o.cols ?? STONE;
  const src = ICO[o.detail ?? 1].getAttribute("position");
  const rough = o.rough ?? 0.28;
  const sx = 0.8 + rng() * 0.5;
  const sz = 0.8 + rng() * 0.5;
  const sy = (o.squash ?? 0.7) * (0.85 + rng() * 0.3);
  const k1 = 2 + rng() * 3;
  const k2 = 2 + rng() * 3;
  const k3 = 2 + rng() * 3;
  const ph = rng() * 10;
  const yaw = rng() * TAU;
  const cy = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const v = [new Vector3(), new Vector3(), new Vector3()];
  const nrm = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const glow = o.glow ?? 0;
  for (let i = 0; i < src.count; i += 3) {
    for (let k = 0; k < 3; k++) {
      const p = v[k].fromBufferAttribute(src, i + k);
      // displacement depends only on direction, so shared corners stay welded
      const d =
        1 +
        rough *
          (Math.sin(p.x * k1 + ph) * Math.sin(p.y * k2 + ph * 1.3) +
            0.6 *
              Math.sin(p.z * k3 + ph * 0.7) *
              Math.sin(p.x * k2 * 1.7 + ph));
      p.multiplyScalar(d * r);
      p.set(p.x * sx, p.y * sy, p.z * sz);
      p.set(p.x * cy - p.z * syw, p.y, p.x * syw + p.z * cy).add(centre);
    }
    nrm
      .crossVectors(e1.subVectors(v[1], v[0]), e2.subVectors(v[2], v[0]))
      .normalize();
    // tone per facet: lit tops, dark flanks
    const tone = nrm.y * 0.5 + 0.5 + (rng() - 0.5) * 0.3;
    const col =
      tone > 0.82
        ? cols.top
        : tone > 0.6
          ? cols.light
          : tone > 0.35
            ? cols.mid
            : cols.dark;
    const g = v.map(
      (p) => glow * sstep(0.35, -0.9, (p.y - centre.y) / (r * sy)),
    ) as [number, number, number];
    b.tri(v[0], v[1], v[2], col, col, col, {
      glow: g,
      sway: o.sway ?? 0,
      up: o.up,
    });
  }
}

// ---- vines ----------------------------------------------------------------

/** String of small leaves hanging from `top`; `out` is the wall's outward normal. */
function vine(
  b: Builder,
  top: Vector3,
  out: Vector3,
  len: number,
  rng: () => number,
  glow = 0,
) {
  b.phase = rng() * TAU;
  const step = 0.085;
  const n = Math.max(2, Math.round(len / step));
  const along = new Vector3().crossVectors(UP, out).normalize();
  const p = new Vector3();
  const tone = Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const yaw = (rng() - 0.5) * 1.4;
    const w = (0.05 + rng() * 0.035) * (1 - k * 0.3);
    const dirA = along
      .clone()
      .multiplyScalar(Math.cos(yaw))
      .addScaledVector(out, Math.sin(yaw));
    p.copy(top)
      .addScaledVector(UP, -i * step)
      .addScaledVector(along, (rng() - 0.5) * 0.05)
      .addScaledVector(out, 0.03 + rng() * 0.04 + k * 0.03);
    const a = p.clone().addScaledVector(dirA, w);
    const c = p.clone().addScaledVector(dirA, -w);
    const up = p.clone().addScaledVector(UP, 0.05);
    const dn = p.clone().addScaledVector(UP, -0.1).addScaledVector(out, 0.03);
    const col =
      VINE[clamp(tone + Math.floor(k * 3 + rng() * 1.6), 0, VINE.length - 1)];
    const dark = VINE[Math.max(0, tone - 1)];
    const s0 = k * k;
    const s1 = (k + 0.1) * (k + 0.1);
    b.quad(up, a, dn, c, dark, col, col, col, {
      sway: [s0, s1, 0],
      glow: glow * (1 - k * 0.5),
      up: 0.25,
    });
  }
}

// ---- population -----------------------------------------------------------

/**
 * Dress one period of the ramp. Everything is placed by angle, with spacings
 * in radians, so the same layout reads correctly at every scale.
 */
function populate() {
  const solid = new Builder(); // rocks and wood: receive real shadows
  solid.kind = KIND.wood;
  const b = new Builder(); // foliage: lit by its normals only
  b.baseEmit = 0.22;
  const rng = mulberry32(20261130);
  const nearFall = (t: number) =>
    FALL_TS.some(
      (f) => Math.abs(wrap(t - f)) < 0.34 || Math.abs(wrap(t - f - TAU)) < 0.3,
    );
  const ground = (t: number, s: number) => point(t, s, bed(t, s));
  const glowAt = (t: number, s: number) =>
    0.55 * sstep(1.0, 0.1, lavaDist(t, s));
  /** Size whatever is built next for the turn at `t`, growing it from `pivot`. */
  const rooted = (t: number, pivot: Vector3) => {
    const g = sigma(t);
    solid.pivot.copy(pivot);
    b.pivot.copy(pivot);
    solid.scale = b.scale = g;
    solid.plantT = b.plantT = t;
    return pivot;
  };
  const up = (p: Vector3, y: number) => p.clone().add(new Vector3(0, y, 0));

  // -- boulders in and beside the lava (stone: the wave only heats it)
  solid.kind = KIND.rock;
  for (let t = 0; t < PERIOD; t += 0.2 + rng() * 0.28) {
    if (nearFall(t) && rng() < 0.6) continue;
    const count = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const tt = t + (rng() - 0.5) * 0.14;
      const sgn = rng() < 0.5 ? -1 : 1;
      const s = clamp(
        lavaS(tt) + sgn * lavaW(tt) * (0.35 + rng() * 1.0),
        -BANK,
        BANK,
      );
      const r = 0.16 + rng() * rng() * 0.44;
      const base = rooted(tt, point(tt, s, P.lavaY));
      rock(solid, up(base, r * 0.15), r, rng, { glow: 0.95 });
    }
  }
  // -- bigger boulders parked against the walls
  for (let t = 0.3; t < PERIOD; t += 0.5 + rng() * 0.6) {
    const outer = rng() < 0.6;
    const s = outer ? BANK - 0.15 + rng() * 0.12 : -BANK + 0.12 - rng() * 0.1;
    if (lavaDist(t, s) < 0.3 || nearFall(t)) continue;
    const r = 0.3 + rng() * 0.3;
    const base = rooted(t, ground(t, s));
    rock(solid, up(base, r * 0.3), r, rng, { glow: glowAt(t, s) });
    if (rng() < 0.6) {
      const pal = rooted(t + 0.12, ground(t + 0.12, s - 0.1));
      rock(solid, up(pal, 0.1), r * 0.55, rng, { glow: glowAt(t, s) });
    }
  }

  solid.kind = KIND.wood;

  // -- plants on whichever bank the meander leaves free
  let lastPalm = -10;
  for (let t = 0.05; t < PERIOD; t += 0.11 + rng() * 0.1) {
    if (nearFall(t)) continue;
    const banks: [number, number][] = [
      [-BANK, lavaInner(t) - 0.2],
      [lavaOuter(t) + 0.2, BANK],
    ];
    for (const [a, c] of banks) {
      if (c - a < 0.18) continue;
      if (rng() < 0.3) continue;
      const s = lerp(a, c, 0.2 + rng() * 0.6);
      const base = rooted(t, ground(t, s));
      const open = !hasCeiling(s);
      const g = glowAt(t, s);
      b.shade = open ? 1 : 0.78;
      const roll = rng();
      // the turns stand far enough apart now for a palm to fit under one
      if (t - lastPalm > 0.9 && roll < 0.3 && c - a > 0.26) {
        // palms lean out over the drop, clear of the turn above
        const lean = radialDir(t).addScaledVector(
          tangentDir(t),
          (rng() - 0.5) * 0.8,
        );
        palm(
          solid,
          b,
          base,
          lean.setY(0).normalize(),
          1.8 + rng() * 1.1,
          rng,
          g,
        );
        lastPalm = t;
      } else if (roll < 0.3) fern(b, base, rng, open ? 1.15 : 0.9, g);
      else if (roll < 0.46) broadleaf(b, base, rng, open ? 1.1 : 0.85, g);
      else if (roll < 0.6) bromeliad(b, base, rng, g);
      else if (roll < 0.88) bush(b, base, rng, open ? 1.1 : 0.9);
      else flowers(b, base, rng);
      if (rng() < 0.7) {
        const tuft = rooted(t + 0.05, ground(t + 0.05, lerp(a, c, rng())));
        grass(b, tuft, rng, g);
      }
    }
  }
  b.shade = 1;

  // -- big blossom trees, leaning out over the abyss
  for (const turn of [0.36, 1.83]) {
    const t = turn * TAU;
    const h = 2.9 - (turn > 1 ? 0.5 : 0);
    canopyTree(solid, b, rooted(t, ground(t, 0.62)), radialDir(t), h, rng);
    fern(b, rooted(t + 0.12, ground(t + 0.12, 0.72)), rng, 0.9);
    broadleaf(b, rooted(t - 0.14, ground(t - 0.14, 0.7)), rng, 0.9);
  }

  // -- a couple of ferns rooted on the wall top itself
  for (let t = 0.4; t < PERIOD; t += 0.9 + rng() * 0.9) {
    if (notch(t) > 0 || nearFall(t)) continue;
    fern(b, rooted(t, point(t, P.hw - 0.15, wallHeight(t))), rng, 0.6);
  }

  // -- vines draped over both edges of the slab
  const out = new Vector3();
  for (let t = 0; t < PERIOD; ) {
    t += 0.035 + rng() * 0.06;
    if (notch(t) > 0.05) continue;
    // clumped: long curtains in some places, bare stone in others
    const clump =
      0.5 + 0.5 * Math.sin(harm(2.9) * t + 1.3) * Math.sin(harm(7.1) * t);
    if (rng() > 0.5 + clump * 0.5) continue;
    radialDir(t, out);
    const len = 0.3 + Math.pow(rng(), 1.8) * (1.1 + clump * 1.9);
    const top = rooted(t, point(t, P.hw + 0.01, wallHeight(t) + 0.02));
    vine(b, top, out, len, rng);
  }
  for (let t = 0; t < PERIOD; t += 0.05 + rng() * 0.12) {
    if (rng() < 0.45) continue;
    radialDir(t, out).negate();
    const len = 0.2 + Math.pow(rng(), 2) * 1.4;
    vine(b, rooted(t, point(t, -P.hw - 0.01, P.rimH + 0.02)), out, len, rng);
  }
  // roots and creepers hanging from the lip of the vault
  b.shade = 0.7;
  for (let t = 0; t < PERIOD; t += 0.07 + rng() * 0.16) {
    if (rng() < 0.5) continue;
    const s = (rng() < 0.5 ? -1 : 1) * (P.hw - 0.05 - rng() * 0.25);
    radialDir(t, out).multiplyScalar(Math.sign(s));
    const g = 0.5 * sstep(1.4, 0, lavaDist(t + TAU, toLower(s)));
    const len = 0.2 + Math.pow(rng(), 2) * 0.9;
    vine(b, rooted(t, point(t, s, under(s) + 0.02)), out, len, rng, g);
  }
  b.shade = 1;

  return {
    solid: solid.build(),
    leafy: b.build(),
    splats: new Float32Array(b.splats),
  };
}

/** One period of rocks, trees, plants and vines. */
export function createProps() {
  const aTone = attribute("aTone", "vec3"); // ramp id, light bias, light floor
  const aGlow = attribute("aGlow", "float");
  const aSway = attribute("aSway", "vec2"); // reach, phase
  const aRoot = attribute("aRoot", "vec3"); // where the plant is rooted
  const aLife = attribute("aLife", "vec4"); // plant angle, distance along it, kind, turn scale
  const aPiece = attribute("aPiece", "vec4"); // middle of this vertex's flake, a random number

  // ---- the wave: burning and growing back -----------------------------------
  //
  // Leaves do not shrink away: they catch, go black, and lift off as ash.
  // Every leaf (a triangle, or a whole round dab) is its own flake, with its
  // own moment to go, tips of the plant first. Wood does not go anywhere: it
  // chars and stands black in the burnt stretch until the green comes back up
  // it. So for a while after the wave a tree is a black skeleton with its
  // crown drifting away downwind.
  const kind = aLife.z;
  const isLeaf = step(0.5, kind).mul(step(kind, 1.5));
  const isWood = step(1.5, kind);
  const turn = aLife.w; // the scale of the turn this plant stands on
  const flake = aPiece.xyz;
  const dice = aPiece.w;
  // how far along its plant this flake sits: one value for the whole flake,
  // so a flake never tears
  const along = flake.sub(aRoot).length().div(turn.mul(REACH)).min(1);
  const { d, x, g } = flakeClocks(aLife.x, along, dice);

  // -- a leaf's last moments. It glows, catches, and then it is not a leaf
  // any more: the mesh shrinks to nothing while the flake's splat (see
  // splats.ts) appears in its place and carries on as a spark.
  const burningStill = d.lessThan(ASH_END);
  const ablaze = smoothstep(-0.3, 0.0, x);
  const left = smoothstep(FLAKE_GONE[1], FLAKE_GONE[0], x);
  const going = flake.add(positionLocal.sub(flake).mul(left));

  // -- coming back: the growth front runs up the plant from its root.
  // Low growth unfurls out of the root; a crown fills in where it hangs,
  // each leaf opening around the mote of green that flew up to its place.
  const grow = waveGrowth(d);
  const grown = smoothstep(0, 1, g);
  const from = mix(aRoot, flake, smoothstep(0.2, 0.5, along));
  const sprout = from.add(positionLocal.sub(from).mul(grown));

  const leafAt = select(burningStill, going, sprout);
  // a leaf that is going stays where the wind has it; a new one has to grow
  // out into the wind
  const leafSway = select(burningStill, float(1), grown);

  // -- wood: black from the moment the lava passes until the green returns
  const charred = smoothstep(0.05, 0.5, d).mul(grown.oneMinus());
  const smoulder = smoothstep(0.0, 0.15, d).mul(smoothstep(1.3, 0.4, d));

  const mat = new MeshLambertNodeMaterial({ side: DoubleSide });
  mat.fog = false;

  // everything near the front glows before it is touched
  const nearing = smoothstep(PERIOD - WAVE.ahead, PERIOD, d).mul(0.4);
  const alight = ablaze.mul(select(burningStill, float(1), float(0)));
  // new growth is a shade lighter until it has filled out
  const fresh = select(burningStill, float(0), grow.oneMinus().mul(0.1));
  mat.outputNode = surfaceOutput({
    // charcoal is not dark bark-brown: it leaves its own ramp
    ramp: select(
      charred.mul(isWood).greaterThan(0.5),
      float(RAMP.rock),
      aTone.x,
    ),
    bias: aTone.y
      .add(fresh.sub(alight.mul(0.25)).mul(isLeaf))
      .sub(charred.mul(0.55).mul(isWood)),
    // `aGlow` is how exposed this vertex is to the channel; it only lights
    // up while the lava is actually there
    lamp: aGlow
      .mul(aGlow)
      .mul(1.1 * LAMP_FILL)
      .mul(waveHeat(d))
      .add(nearing.mul(kind.min(1)))
      .add(alight.mul(0.45).mul(isLeaf))
      .add(smoulder.mul(charred.oneMinus().mul(0.6).add(0.12)).mul(isWood))
      .add(
        waveFlood(d)
          .mul(0.9 * LAMP_FILL)
          .mul(kind.min(1).oneMinus()),
      ),
    floorLight: aTone.z,
    // foliage takes the lamps' shadows but not the sun's
    open: isLeaf,
  });
  lampShinesThrough(mat, isLeaf);

  // Wind (see `windLean`): the plant leans downwind and nods around that lean.
  const lean = windLean(aSway);
  // leaves also flutter on their own, a little faster than the stem nods
  const loose = aSway.x.mul(4).min(1);
  const flutter = positionLocal.y.mul(1.3).add(positionLocal.z.mul(0.9));
  const wind = vec3(
    uFlex.x.mul(lean).add(
      sin(windCycles(perLoop(0.56)).add(flutter).add(aSway.y))
        .mul(0.03)
        .mul(loose),
    ),
    cos(windCycles(perLoop(0.81)).add(positionLocal.x.mul(1.1)).add(aSway.y))
      .mul(0.018)
      .mul(loose),
    uFlex.y.mul(lean),
  );
  // place the leaf (burning or growing), then let what is there move in the wind
  mat.positionNode = mix(positionLocal, leafAt, isLeaf).add(
    wind.mul(mix(float(1), leafSway, isLeaf)),
  );

  const geo = populate();
  const solid = new Mesh(geo.solid, mat);
  solid.castShadow = solid.receiveShadow = true;
  const leafy = new Mesh(geo.leafy, mat);
  leafy.castShadow = leafy.receiveShadow = true;
  const group = new Group();
  group.add(solid, leafy, createSplats(geo.splats));
  return group;
}
