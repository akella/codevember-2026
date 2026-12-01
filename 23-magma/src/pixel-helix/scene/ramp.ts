import {
  Fn,
  attribute,
  cos,
  float,
  floor,
  fract,
  hash,
  min,
  mix,
  mod,
  mx_noise_float,
  select,
  sin,
  smoothstep as tslSmoothstep,
  step,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshLambertNodeMaterial,
  Vector3,
} from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  LOOP,
  P,
  PERIOD,
  TAU,
  bed,
  fallNear,
  landNear,
  lavaDist,
  lerp,
  point,
  smoothstep,
  toLower,
  under,
  wallHeight,
} from "./helix";
import { RAMP } from "../pixel/ramps";
import {
  WAVE,
  behindWave,
  surfaceOutput,
  waveBurn,
  waveGrowth,
  LAMP_FILL,
  waveHeat,
} from "./shared";

const SEG_PER_TURN = 140;
/** Whole number of bricks per turn, so the masonry closes on itself. */
const BRICKS_PER_TURN = 48;
const BRICK_H = 0.27;

type Sample = { s: number; h: number; moss: number; glow: number };
type Strip = {
  n: number; // subdivisions across the strip
  kind: number; // 0 wall, 1 floor, 2 underside
  at: (t: number, k: number) => Sample;
};

/** Glow received from the lava running along the same turn. */
const nearGlow = (t: number, s: number, reach: number) =>
  smoothstep(reach, 0, lavaDist(t, s));

/** Glow received from the lava on the turn below (lights ceilings + wall feet). */
const belowGlow = (t: number, s: number, reach: number) =>
  smoothstep(reach, -0.2, lavaDist(t + TAU, toLower(s)));

// The cross-section, as a closed loop of strips. Each strip owns its vertices
// so the creases between them stay hard. All sizes are at scale 1; `point()`
// applies the turn's own scale.
const fo = P.floorHW;
const STRIPS: Strip[] = [
  {
    // top of the outer wall
    n: 1,
    kind: 0,
    at: (t, k) => ({
      s: lerp(P.hw, P.hw - P.wallT, k),
      h: wallHeight(t),
      moss: 1,
      glow: 0.12 * nearGlow(t, fo, 1.0),
    }),
  },
  {
    // inner face of the outer wall
    n: 3,
    kind: 0,
    at: (t, k) => ({
      s: lerp(P.hw - P.wallT, fo, k),
      h: lerp(wallHeight(t), bed(t, fo), k),
      moss: 0.75 - 0.6 * k,
      glow: (0.35 + 0.5 * k) * nearGlow(t, fo, 1.0),
    }),
  },
  {
    // floor, with the river bed carved in
    n: 24,
    kind: 1,
    at: (t, k) => {
      const s = lerp(fo, -fo, k);
      const d = lavaDist(t, s);
      return {
        s,
        h: bed(t, s),
        moss: smoothstep(0.15, 0.6, d),
        glow: 0.95 * smoothstep(0.7, 0, d),
      };
    },
  },
  {
    // inner kerb, lava side
    n: 1,
    kind: 0,
    at: (t, k) => ({
      s: lerp(-fo, -fo - 0.06, k),
      h: lerp(bed(t, -fo), P.rimH, k),
      moss: 0.2 + 0.6 * k,
      glow: (0.8 - 0.4 * k) * nearGlow(t, -fo, 1.0),
    }),
  },
  {
    // inner kerb top
    n: 1,
    kind: 0,
    at: (t, k) => ({
      s: lerp(-fo - 0.06, -P.hw, k),
      h: P.rimH,
      moss: 1,
      glow: 0.1 * nearGlow(t, -fo, 1.0),
    }),
  },
  {
    // inner face, looking at the axis
    n: 4,
    kind: 0,
    at: (t, k) => ({
      s: -P.hw,
      h: lerp(P.rimH, under(P.hw), k),
      moss: 0.9 - 0.9 * k,
      glow: 0.45 * k * belowGlow(t, -P.hw + 0.4, 1.4),
    }),
  },
  {
    // vaulted underside, lit from the lava one turn down
    n: 14,
    kind: 2,
    at: (t, k) => {
      const s = lerp(-P.hw, P.hw, k);
      return {
        s,
        h: under(s),
        moss: 0.12,
        // never fully black: the whole vault catches some red bounce
        glow: Math.min(
          1,
          0.3 +
            0.75 * belowGlow(t, s, 1.7) +
            0.5 * fallNear(t, 0.16) * smoothstep(0, 1, k),
        ),
      };
    },
  },
  {
    // outer face
    n: 5,
    kind: 0,
    at: (t, k) => ({
      s: P.hw,
      h: lerp(under(P.hw), wallHeight(t), k),
      moss: Math.pow(k, 1.4),
      glow: Math.min(
        1,
        0.55 * (1 - k) * belowGlow(t, P.hw - 0.3, 1.3) +
          0.55 * fallNear(t, 0.16) +
          0.22 * landNear(t, 0.16) * k,
      ),
    }),
  },
];

function buildStrip(strip: Strip, vOffset: number) {
  const nt = LOOP.turns * SEG_PER_TURN;
  const cols = strip.n + 1;
  const count = (nt + 1) * cols;
  const pos = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const glow = new Float32Array(count);
  const moss = new Float32Array(count);
  const kind = new Float32Array(count).fill(strip.kind);
  const p = point(0, 0, 0);
  let vMax = 0;

  for (let i = 0; i <= nt; i++) {
    const t = (PERIOD * i) / nt;
    let v = vOffset;
    let prev: Sample | null = null;
    for (let j = 0; j < cols; j++) {
      const smp = strip.at(t, j / strip.n);
      if (prev) v += Math.hypot(smp.s - prev.s, smp.h - prev.h);
      prev = smp;
      const o = i * cols + j;
      point(t, smp.s, smp.h, p);
      pos.set([p.x, p.y, p.z], o * 3);
      // (angle, distance around the unscaled section): scale-free coordinates,
      // so the masonry is identical on every copy of the period
      uvs.set([t, v], o * 2);
      glow[o] = smp.glow;
      moss[o] = smp.moss;
    }
    vMax = Math.max(vMax, v);
  }

  const index: number[] = [];
  for (let i = 0; i < nt; i++) {
    for (let j = 0; j < strip.n; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setAttribute("aGlow", new BufferAttribute(glow, 1));
  geo.setAttribute("aMoss", new BufferAttribute(moss, 1));
  geo.setAttribute("aKind", new BufferAttribute(kind, 1));
  geo.setIndex(index);
  geo.computeVertexNormals();

  // The first and last rings are the same ring at two scales, but each only
  // saw half its neighbours. Share their normals so copies weld without a crease.
  const nrm = geo.getAttribute("normal");
  const a = new Vector3();
  const b = new Vector3();
  for (let j = 0; j < cols; j++) {
    a.fromBufferAttribute(nrm, j);
    b.fromBufferAttribute(nrm, nt * cols + j);
    a.add(b).normalize();
    nrm.setXYZ(j, a.x, a.y, a.z);
    nrm.setXYZ(nt * cols + j, a.x, a.y, a.z);
  }
  return { geo, vMax };
}

function stoneMaterial() {
  const aGlow = attribute("aGlow", "float");
  const aMoss = attribute("aMoss", "float");
  const aKind = attribute("aKind", "float");

  // (brick id, mortar mask)
  const brick = Fn(() => {
    const q = vec2(uv().x.mul(BRICKS_PER_TURN / TAU), uv().y.div(BRICK_H));
    const row = floor(q.y);
    const qx = q.x.add(mod(row, 2).mul(0.5));
    // brick ids wrap with the period, so the brick straddling the seam
    // between two copies gets the same tint on both sides
    const col = mod(floor(qx), BRICKS_PER_TURN * LOOP.turns);
    const f = vec2(fract(qx), fract(q.y));
    const id = hash(col.add(row.mul(311)).add(7));
    const w = (TAU * (P.r0 + P.hw)) / BRICKS_PER_TURN;
    const edge = min(
      min(f.x, f.x.oneMinus()).mul(w),
      min(f.y, f.y.oneMinus()).mul(BRICK_H),
    );
    return vec2(id, step(edge, 0.03));
  });

  // Surface noise coordinates: the angle wrapped onto a circle whose
  // circumference is one period's worth of arc, plus the distance around the
  // section. Periodic in t, roughly isotropic, and independent of scale.
  const ringR = P.r0 * LOOP.turns;
  const ang = uv().x.div(LOOP.turns);
  const surf = vec3(cos(ang).mul(ringR), sin(ang).mul(ringR), uv().y);

  const isFloor = step(0.5, aKind).mul(step(aKind, 1.5));
  const isUnder = step(1.5, aKind);

  // The material never names a colour. It names a ramp, and says how far to
  // nudge the light value before the resolve pass picks a swatch from it.
  const mat = new MeshLambertNodeMaterial();
  mat.fog = false;
  mat.outputNode = Fn(() => {
    const b = brick();
    // a second roll per brick, for decisions the first one must not bias
    const dice = fract(b.x.mul(7.31).add(0.37));

    // Texture is painted in whole swatches, never dithered: each block is
    // flat, and sits a swatch above or below its neighbours or level with
    // them. Rain streaks pull some down, mortar is always one darker.
    // (Dither is reserved for light, see below.)
    const streak = mx_noise_float(surf.mul(vec3(7.0, 7.0, 0.55)).add(41.0));
    let shift: any = floor(
      b.x.sub(0.5).mul(0.6).sub(step(0.25, streak).mul(0.3)).add(dice),
    );
    shift = mix(shift, float(-1), b.y);
    let bias: any = isUnder.mul(0.05); // a little bounce under the vault
    let ramp: any = float(RAMP.stone);

    // floor: soil in soft-edged patches, scorched bare towards the lava
    const grit = mx_noise_float(surf.mul(5.0));
    ramp = mix(ramp, float(RAMP.soil), isFloor);
    shift = mix(shift, floor(grit.mul(0.85).add(0.5)), isFloor);
    bias = mix(bias, tslSmoothstep(0.5, 0.0, aMoss).mul(-0.2), isFloor);

    // moss: patchy, and stretched along v so it drips down the wall faces
    const drip = mx_noise_float(surf.mul(vec3(5.5, 5.5, 1.4)).add(3.0));
    const patch = mx_noise_float(surf.mul(1.7).add(11.0));
    const cover = step(
      0.0,
      aMoss.mul(1.05).add(patch.mul(0.22)).sub(drip.mul(0.5).add(0.62)),
    );
    const tone = mx_noise_float(surf.mul(3.7).add(23.0));

    // The wave. Moss burns off in patches as the front crosses it, leaving
    // the stone underneath a swatch darker with soot, and creeps back in
    // patches too, a little before the plants do.
    const d = behindWave(uv().x);
    const patchy = mx_noise_float(surf.mul(2.6).add(57.0)).mul(0.5).add(0.5);
    const mossLeft = select(
      d.lessThan(WAVE.burn),
      waveBurn(d).oneMinus(),
      waveGrowth(d, WAVE.bare * 0.45),
    );
    const living = cover.mul(step(patchy, mossLeft.mul(1.02)));
    const sooty = cover.mul(living.oneMinus());
    ramp = mix(ramp, float(RAMP.moss), living);
    shift = mix(shift, floor(tone.mul(0.95).add(0.5)), living);
    shift = shift.sub(sooty);
    bias = mix(bias, float(0), living);

    // lava light, dimmer in the mortar so the glow keeps the brickwork
    const tex = mix(
      float(0.55).add(b.x.mul(0.6)),
      float(0.3),
      b.y.mul(isFloor.oneMinus()),
    );
    // The stream is water, so the stone is only lit warm while the lava
    // goes by: strongest where it faces the channel, but enough to warm the
    // whole turn. The vault overhead is lit by the turn *below* it, so it
    // glows one turn later than the walls it sits on.
    const dLit = behindWave(uv().x.add(isUnder.mul(TAU)));
    const lamp = waveHeat(dLit)
      .mul(aGlow.mul(aGlow).mul(1.25).add(aGlow.mul(0.8)).add(0.14))
      .mul(tex)
      .mul(LAMP_FILL);

    // Light is what gets dithered, with dots that belong to the masonry:
    // looked up by position on the wall, not by screen pixel. The angle is
    // scaled so one period is 64 units long: a power of two, so the pattern
    // closes on itself where two copies of the period meet, at every octave
    // it can be drawn in.
    const onWall = vec2(uv().x.mul(64 / PERIOD), uv().y);
    return surfaceOutput({ ramp, bias, lamp, shift, ditherAt: onWall });
  })();

  return mat;
}

/** One period (LOOP.turns turns) of stone ramp. */
export function createRamp() {
  const parts: BufferGeometry[] = [];
  let v = 0;
  for (const strip of STRIPS) {
    const { geo, vMax } = buildStrip(strip, v);
    parts.push(geo);
    v = vMax;
  }
  const geometry = mergeGeometries(parts, false)!;
  const mesh = new Mesh(geometry, stoneMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
