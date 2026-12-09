import { Fn, abs, floor, fract, float, max, sin, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import { LOOP_LENGTH, NOISE_TILE, ROAD_HALF, RUT_OFFSET } from "./config";
import { noiseNode, type N } from "./globals";
import { pathXTSL } from "./terrain";

/**
 * Agricultural patchwork around the road. Everything is periodic in z with
 * LOOP_LENGTH (fields are half a loop long), so it loops with the hills.
 *
 * fieldTSL(x, z) → vec4(sunflower, wheat, meadow, edge) weights (sum ≈ 1);
 * `edge` is 1 on the grassy margins between fields.
 */
const FIELD_Z = LOOP_LENGTH / 2;

// field type per band (distance from the road) and half-loop: 0 meadow, 1 sunflower, 2 wheat
// bands: right of the road [4..62], [62..130], [130..210]; left [−4..−50], [−50..−115], [−115..−190]
const RIGHT = [
  [1, 0, 2],
  [1, 2, 1],
];
const LEFT = [
  [0, 2, 1],
  [1, 0, 2],
];
const R_EDGES = [4, 62, 130, 210];
const L_EDGES = [4, 50, 115, 190];

/** cheap float hash of a 2D cell id */
const h2 = (a: N, b: N) => fract(sin(a.mul(127.1).add(b.mul(311.7))).mul(43758.5453));

export const roadDistTSL = (x: N, z: N) => abs(x.sub(pathXTSL(z)));

export const fieldTSL = Fn(([x, z]: N[]) => {
  const dx = x.sub(pathXTSL(z));
  // wobble the field boundaries so they aren't ruler-straight
  const wob = noiseNode(vec2(x, z).div(NOISE_TILE * 2), 0).r.sub(0.5).mul(9);
  const zz = z.add(wob);
  const half = floor(zz.div(FIELD_Z)).mod(2); // 0 / 1, periodic over the loop
  const zIn = fract(zz.div(FIELD_Z)).mul(FIELD_Z); // position inside the field along z
  const ad = abs(dx).add(wob.mul(0.6));
  const right = dx.greaterThan(0);

  // pick the band, then the type from the table (select chains: tiny tables)
  const pick = (edges: number[], table: number[][]) => {
    const t0 = half.lessThan(0.5).select(float(table[0][0]), float(table[1][0]));
    const t1 = half.lessThan(0.5).select(float(table[0][1]), float(table[1][1]));
    const t2 = half.lessThan(0.5).select(float(table[0][2]), float(table[1][2]));
    // far away: a hashed grid of fields
    const cell = h2(floor(x.div(75)), half);
    const tFar = floor(cell.mul(3));
    return ad.lessThan(edges[1]).select(t0, ad.lessThan(edges[2]).select(t1, ad.lessThan(edges[3]).select(t2, tFar)));
  };
  const type = right.select(pick(R_EDGES, RIGHT), pick(L_EDGES, LEFT));

  // grassy margins: along the road, between bands and between the two halves
  const bandEdge = (edges: number[]) =>
    edges.slice(1).reduce((m: N, e) => max(m, smoothstep(2.2, 0.8, abs(ad.sub(e)))), float(0));
  const zEdge = max(smoothstep(3.0, 1.2, zIn), smoothstep(FIELD_Z - 3.0, FIELD_Z - 1.2, zIn));
  const roadVerge = smoothstep(4.5, 3.2, ad);
  const edge = max(max(right.select(bandEdge(R_EDGES), bandEdge(L_EDGES)), zEdge), roadVerge).clamp();

  const sun = type.equal(1).select(float(1), float(0)).mul(float(1).sub(edge));
  const wheat = type.equal(2).select(float(1), float(0)).mul(float(1).sub(edge));
  const meadow = float(1).sub(sun).sub(wheat);
  return vec4(sun, wheat, meadow, edge);
});

/** road profile → vec3(road, crown, rut): road 1 on the dirt, crown 1 on the grassy
 *  strip between the ruts, rut 1 in the two wheel tracks 0.6 m either side of centre */
export const roadTSL = Fn(([x, z]: N[]) => {
  const d = roadDistTSL(x, z);
  const road = smoothstep(ROAD_HALF + 0.35, ROAD_HALF - 0.15, d);
  const crown = smoothstep(0.26, 0.14, d);
  const rut = smoothstep(0.26, 0.06, abs(d.sub(RUT_OFFSET)));
  return vec3(road, crown, rut);
});
