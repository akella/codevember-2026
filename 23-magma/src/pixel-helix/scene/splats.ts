import {
  attribute,
  cameraWorldMatrix,
  cos,
  dot,
  exp,
  float,
  fract,
  max,
  mix,
  normalize,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from "three/webgpu";
import { RAMP } from "../pixel/ramps";
import { TAU } from "./helix";
import {
  ASH_END,
  EMISSIVE,
  FLAKE_GONE,
  REACH,
  bayer4,
  flakeClocks,
  fogKeep,
  uFlex,
  windLean,
} from "./shared";

type N = any;

// Splats: what a leaf is while it is not a leaf.
//
// Every leaf flake has a twin here: a Gaussian splat, an ellipsoid with the
// flake's own position, plane, length and width. Most of the time it is
// switched off. It takes over twice:
//
//   burning   The moment the flake catches, its mesh shrinks away and the
//             splat is there instead, same shape, white hot. Then it is a
//             spark: it lets go, corkscrews up on the heat, stretches along
//             its own path, cools through the lava ramp to black ash and
//             thins out. A burning crown comes apart into a column of these.
//   growing   Before a leaf comes back, its splat rises from the plant's root
//             as a bright mote of the leaf's colour, winds up to where the
//             leaf belongs, and the leaf opens around it.
//
// They are drawn the way 3D Gaussian splats are: the ellipsoid is squashed
// onto the screen as a 2D Gaussian (its covariance, projected), and a quad is
// stretched over that ellipse. What differs is what happens to the falloff.
// A splat renderer blends it, which is why splats normally have to be sorted
// back to front every frame. Nothing here is ever blended: a pixel is one
// swatch or another. So the falloff becomes a dither threshold, each sample
// is simply covered or not, and the depth buffer does the sorting. The vote
// (pixel/pipeline.ts) then rounds the speckled edge off to whole art pixels.
// Fading a splat out thins it in that same dither instead of shrinking it.

/** Where on the burn clock the splat appears (as the mesh starts to go). */
const BORN = FLAKE_GONE[0];
/** How long it then lives, on the same clock: about two and a half seconds. */
const LIFE = 1.5;
/** Quad half-size, in standard deviations of the Gaussian. */
const EXTENT = 2;
/** Share of flakes that come back as a visible mote (all of them burn). */
const MOTES = 0.16;
/** Where on the growth clock a mote lands (the leaf opens from 0). */
const LANDS = 0.1;

export function createSplats(data: Float32Array) {
  const count = data.length / 20;
  const quad = new PlaneGeometry(2, 2);
  const geo = new InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.setAttribute("uv", quad.getAttribute("uv"));
  const names = [
    "aSplatAt",
    "aSplatAxis",
    "aSplatFace",
    "aSplatRoot",
    "aSplatLife",
  ];
  names.forEach((name, i) => {
    const part = new Float32Array(count * 4);
    for (let k = 0; k < count; k++)
      part.set(data.subarray(k * 20 + i * 4, k * 20 + i * 4 + 4), k * 4);
    geo.setAttribute(name, new InstancedBufferAttribute(part, 4));
  });
  geo.instanceCount = count;

  const aAt = attribute("aSplatAt", "vec4"); // the flake's middle, its random number
  const aAxis = attribute("aSplatAxis", "vec4"); // long axis (unit), half-length
  const aFace = attribute("aSplatFace", "vec4"); // normal, palette ramp
  const aRoot = attribute("aSplatRoot", "vec4"); // the plant's root, its angle
  const aLife = attribute("aSplatLife", "vec4"); // half-width, turn scale, sway reach, sway phase

  const home = aAt.xyz;
  const dice = aAt.w;
  const dice2 = fract(dice.mul(7.31));
  const dice3 = fract(dice.mul(13.73));
  const root = aRoot.xyz;
  const turn = aLife.y;
  const lean = windLean(aLife.zw);
  const swayed = (amount: N) =>
    home.add(vec3(uFlex.x, 0, uFlex.y).mul(lean).mul(amount));
  const span = home.sub(root).length();
  const along = span.div(turn.mul(REACH)).min(1);
  const { d, x, g } = flakeClocks(aRoot.w, along, dice);
  const burning = d.lessThan(ASH_END);

  // ---- burning: a spark on the updraft --------------------------------------
  const tau = x.sub(BORN).div(LIFE); // 0 born .. 1 gone
  const spark = step(0.7, dice2); // these stay alight all the way up
  /** Where the spark has got to, relative to where its leaf was. */
  const flight = (when: N): N => {
    const q = when.clamp(0, 1);
    const rise = q.pow(1.5).mul(dice2.mul(1.3).add(1.2));
    // a corkscrew that widens as it climbs, each spark with its own hand
    const a0 = dice3.mul(TAU);
    const a1 = a0.add(
      q.mul(dice.mul(5).add(3.5)).mul(step(0.5, dice3).mul(2).sub(1)),
    );
    const wide = q.pow(0.7).mul(dice3.mul(0.3).add(0.12));
    const blown = q.mul(q).mul(1.5);
    return vec3(
      cos(a1).sub(cos(a0)).mul(wide).add(uFlex.x.mul(blown)),
      rise,
      sin(a1).sub(sin(a0)).mul(wide).add(uFlex.y.mul(blown)),
    ).mul(turn);
  };
  const sparkAt = swayed(1).add(flight(tau));
  // stretched along the last stretch of its own path: a streak, not a dot
  const sparkStreak = flight(tau)
    .sub(flight(tau.sub(0.07)))
    .mul(0.4);
  // the leaf-shaped ellipse it starts as draws in to a spark
  const sparkSize = mix(float(1), float(0.3), smoothstep(0.0, 0.35, tau));
  // Most burn out low down and only a few make it all the way up, so the
  // column is thick at the crown and thins to single sparks above it.
  const spent = tau.div(mix(dice3.mul(0.6).add(0.4), float(1), spark)); // 1 = gone
  const sparkShown = step(0, tau)
    .mul(step(spent, 1))
    .mul(smoothstep(0.0, 0.03, tau))
    .mul(smoothstep(1.0, 0.6, spent));
  // white hot, then down the lava ramp as it cools; half of them end as ash
  const heat = float(1).sub(spent.mul(mix(float(1.15), float(0.6), spark)));
  const isAsh = step(0.55, spent).mul(step(dice3, 0.5)).mul(spark.oneMinus());

  // ---- growing: a mote that finds its leaf's place --------------------------
  const starts = dice2.mul(0.3).sub(0.6); // on the growth clock
  const u = g.sub(starts).div(float(LANDS).sub(starts)); // 0 leaves the root .. 1 lands
  const grown = smoothstep(0, 1, g);
  const travel = (when: N): N => {
    const q = when.clamp(0, 1);
    const e = q.mul(q).mul(q.mul(-2).add(3));
    const a = dice3.mul(TAU).add(e.mul(dice.mul(4).add(3)));
    // the path bows out from the straight line, and closes in again to land
    const bow = sin(e.mul(Math.PI)).mul(
      span.mul(dice2.mul(0.25).add(0.12)).min(turn.mul(0.6)),
    );
    return mix(root, swayed(grown), e).add(vec3(cos(a), 0.35, sin(a)).mul(bow));
  };
  const moteAt = travel(u);
  const moteStreak = travel(u)
    .sub(travel(u.sub(0.08)))
    .mul(0.5);
  const isMote = step(fract(dice.mul(29.3)), MOTES);
  const moteShown = isMote
    .mul(step(0, u))
    .mul(smoothstep(0.0, 0.12, u))
    .mul(smoothstep(0.3, 0.12, g));
  const moteSize = turn.mul(dice3.mul(0.02).add(0.028));

  // ---- one splat, whichever it is ---------------------------------------------
  const centre = select(burning, sparkAt, moteAt);
  const streak = select(burning, sparkStreak, moteStreak);
  const shown = select(burning, sparkShown, moteShown);
  // the ellipsoid's three half-axes: along the flake, across it, and through it
  const major = aAxis.xyz;
  const normal = aFace.xyz;
  const minor = normalize(normal.cross(major));
  const a1 = major.mul(
    select(burning, aAxis.w.mul(0.6).mul(sparkSize), moteSize),
  );
  const a2 = minor.mul(
    select(burning, aLife.x.mul(0.6).mul(sparkSize), moteSize),
  );
  const a3 = normal.mul(
    select(burning, aLife.x.mul(0.15).mul(sparkSize), moteSize),
  );

  // Project the covariance. The camera is orthographic and the spiral is
  // only ever scaled and moved, never turned, so "onto the screen" is just
  // "onto the camera's right and up": the 2x2 covariance on screen is the sum
  // of the outer products of each half-axis's shadow on those two.
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
  const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const flat = (v: N) => vec2(dot(v, right), dot(v, up));
  const shadows = [a1, a2, a3, streak].map(flat);
  // never thinner than a sample or so: a splat seen edge-on is still there
  const least = turn.mul(0.014);
  let cxx: N = least.mul(least);
  let cyy: N = least.mul(least);
  let cxy: N = float(0);
  for (const s of shadows) {
    cxx = cxx.add(s.x.mul(s.x));
    cyy = cyy.add(s.y.mul(s.y));
    cxy = cxy.add(s.x.mul(s.y));
  }
  // its principal axes: the ellipse the quad is stretched over
  const mid = cxx.add(cyy).mul(0.5);
  const half = cxx.sub(cyy).mul(0.5);
  const radius = sqrt(half.mul(half).add(cxy.mul(cxy)).max(1e-12));
  const big = mid.add(radius);
  const small = mid.sub(radius).max(least.mul(least));
  const lead = normalize(
    select(
      cxx.greaterThan(cyy),
      vec2(big.sub(cyy), cxy),
      vec2(cxy, big.sub(cxx)),
    ).add(vec2(1e-7, 0)),
  );
  const corner = uv().mul(2).sub(1); // -1..1 across the quad
  const reach = lead
    .mul(corner.x.mul(sqrt(big)))
    .add(vec2(lead.y.negate(), lead.x).mul(corner.y.mul(sqrt(small))))
    .mul(EXTENT)
    // a splat that is switched off is a quad of no size: no fragments at all
    .mul(step(0.001, shown));

  const mat = new MeshBasicNodeMaterial();
  mat.fog = false;
  mat.positionNode = centre.add(right.mul(reach.x)).add(up.mul(reach.y));

  // the Gaussian itself, turned into "is this sample covered"
  const falloff = exp(dot(corner, corner).mul(-0.5 * EXTENT * EXTENT));
  const threshold = mix(float(0.14), float(0.8), bayer4(screenCoordinate.xy));
  mat.maskNode = falloff.mul(shown).greaterThan(threshold);

  const glowing = vec4(
    select(burning, float(RAMP.lava), aFace.w).add(EMISSIVE),
    select(
      burning,
      heat.clamp(0.1, 1),
      mix(float(0.75), float(0.95), step(0.8, dice3)),
    ),
    0,
    fogKeep,
  );
  const ashen = vec4(RAMP.rock, 0.1, 0, fogKeep);
  mat.outputNode = select(burning.and(isAsh.greaterThan(0.5)), ashen, glowing);

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false; // splats travel: positions come from the shader
  return mesh;
}
