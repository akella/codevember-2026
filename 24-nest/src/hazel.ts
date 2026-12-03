// The five Botaniq hazels the nest sits in, as nest.py seats them (blender/webexport.py writes them uncarved).
// Leaves are lit as Botaniq's Vegetation shader mixes them: a quarter Principled, three quarters Translucent, the
// translucent colour the base half as bright again and a little yellower; the base is the texture with saturation
// x1.3 and value x1.5.
//
// The page carves the seat in its shaders instead of deleting faces: a leaf goes whole when its centre, taken back
// through the eversion, is inside the nest's wall (or, unturned, over the cup); bark is cut where it is itself
// inside. So the bush makes way for the nest at any angle of the turn.
import { Fn, If, abs, attribute, cross, faceDirection, float, fwidth, hue, length, max, min, normalize, normalWorldGeometry, positionWorld, saturate, select, texture, uniform, uv, varyingProperty, vec3, vec4, Discard } from "three/tsl";
import type { Node, Texture } from "three/webgpu";
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, NodeMaterial, SRGBColorSpace, TextureLoader } from "three/webgpu";
import { loadBin } from "./data.ts";
import type { Look } from "./look.ts";
import { ZT, nestSdf, unevert, warpU } from "./space.ts";
import type { Part, Surface } from "./sun.ts";

type V3 = Node<"vec3">;
type Head = { vertices: number; lo: number[]; hi: number[]; uvlo: number[]; uvhi: number[]; ranges: Record<"leaf" | "bark", [number, number]> };

export async function loadHazel() {
  const loader = new TextureLoader();
  const tex = async (name: string, srgb: boolean) => {
    const t = await loader.loadAsync(`tex/${name}.webp`);
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const [{ head, arrays }, leaf, bark] = await Promise.all([loadBin<Head>("hazel.bin"), tex("leaf_diffuse", true), tex("bark_diffuse", true)]);
  const n = head.vertices;
  const pq = arrays.pos as Int16Array,
    nq = arrays.nrm as Int8Array,
    uq = arrays.uv as Uint16Array;
  const pos = new Float32Array(n * 3),
    nrm = new Float32Array(n * 3),
    uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      pos[i * 3 + c] = head.lo[c] + ((pq[i * 3 + c] + 32768) / 65535) * (head.hi[c] - head.lo[c]);
      nrm[i * 3 + c] = nq[i * 3 + c] / 127;
    }
    for (let c = 0; c < 2; c++) uvs[i * 2 + c] = head.uvlo[c] + (uq[i * 2 + c] / 65535) * (head.uvhi[c] - head.uvlo[c]);
  }
  const index = arrays.index as Uint32Array;
  // each leaf (a connected piece of leaf triangles) gets its centre, so it can be carved whole
  const [l0, lc] = head.ranges.leaf;
  const up = new Int32Array(n).map((_, i) => i);
  const find = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let t = l0; t < l0 + lc; t += 3) {
    const a = find(index[t]);
    for (let k = 1; k < 3; k++) {
      const b = find(index[t + k]);
      if (a !== b) up[b] = a;
    }
  }
  const sum = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    sum[r * 4] += pos[i * 3];
    sum[r * 4 + 1] += pos[i * 3 + 1];
    sum[r * 4 + 2] += pos[i * 3 + 2];
    sum[r * 4 + 3] += 1;
  }
  const centre = new Float32Array(n * 3);
  let pieces = 0;
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (r === i) pieces++;
    for (let c = 0; c < 3; c++) centre[i * 3 + c] = sum[r * 4 + c] / sum[r * 4 + 3];
  }
  console.log(`nest: hazel ${n} vertices, ${lc / 3} leaf triangles in ${pieces} pieces`);
  return { pos, nrm, uvs, centre, index, ranges: head.ranges, leaf, bark };
}
export type HazelData = Awaited<ReturnType<typeof loadHazel>>;

// Blender's Hue/Saturation/Value saturation: hue and value (the largest channel) kept, the others pushed away from it
const hsvSaturate = (c: V3, k: number) => {
  const v = max(max(c.r, c.g), c.b);
  const lo = min(min(c.r, c.g), c.b);
  const s = v.sub(lo).div(max(v, 1e-6));
  const kk = min(float(k), float(1).div(max(s, 1e-6)));
  return vec3(v).sub(vec3(v).sub(c).mul(kk));
};

export type HazelOptions = {
  carve?: boolean; // clear the nest's seat (default); off where there is no nest
  /** moves the hazel (world space, as it is built): leaves and bark go through it, their normals with them; the
   * sun's maps stay those of the hazel unmoved, so each place keeps the light it had */
  warp?: (p: V3) => V3;
};

export function createHazel(d: HazelData, o: HazelOptions = {}) {
  const carve = o.carve ?? true;
  const U = { translHue: uniform(-0.06 * Math.PI * 2) }; // Botaniq's is -0.03 of a turn; Blender's AgX yellows greens more than three's
  const P = new BufferAttribute(d.pos, 3),
    N = new BufferAttribute(d.nrm, 3),
    T = new BufferAttribute(d.uvs, 2),
    C = new BufferAttribute(d.centre, 3);
  const geo = (kind: "leaf" | "bark") => {
    const [a, c] = d.ranges[kind];
    const g = new BufferGeometry();
    g.setAttribute("position", P);
    g.setAttribute("normal", N);
    g.setAttribute("uv", T);
    if (kind === "leaf") g.setAttribute("centre", C);
    g.setIndex(new BufferAttribute(d.index.subarray(a, a + c), 1));
    g.computeBoundingSphere();
    return g;
  };
  const leafGeo = geo("leaf"),
    barkGeo = geo("bark");

  const margin = -0.01; // nest.py's CARVE: a few leaves still poke through the wall
  const inWall = (q: V3) => {
    const cup = length(q.xy)
      .lessThan(0.1)
      .and(q.z.greaterThan(ZT - 0.03))
      .and(q.z.lessThan(ZT + 0.25))
      .and(warpU.still.equal(1));
    return nestSdf(q).lessThan(margin).or(cup);
  };
  const never = () => float(0).greaterThan(1);
  const leafGone = carve ? () => inWall(unevert(attribute<"vec3">("centre")).xyz) : never;
  const barkGone = carve ? () => nestSdf(unevert(positionWorld).xyz).lessThan(margin) : never;

  // the warp, if any: the position and the normal carried through it (by differences along the surface)
  const p0 = attribute<"vec3">("position"),
    n0 = attribute<"vec3">("normal");
  const vWarpN = varyingProperty("vec3", "vWarpN");
  const warped = o.warp
    ? (() => {
        const W = o.warp;
        return Fn(() => {
          const n = normalize(n0);
          const side = select(abs(n.z).lessThan(0.9), vec3(0, 0, 1), vec3(1, 0, 0));
          const t1 = normalize(cross(n, side)),
            t2 = cross(n, t1);
          const w = W(p0).toVar();
          const e = 0.002;
          vWarpN.assign(normalize(cross(W(p0.add(t1.mul(e))).sub(w), W(p0.add(t2.mul(e))).sub(w))));
          return w;
        })();
      })()
    : null;
  const normalOf = () => (warped ? normalize(vWarpN) : normalWorldGeometry).mul(faceDirection).normalize();
  const leafTex = (t: Texture) => texture(t, uv());

  const leafParts: Part[] = [{ geometry: leafGeo, side: DoubleSide, cut: () => leafTex(d.leaf).a.lessThan(0.5).or(leafGone()), keeps: float(1) }];
  const barkParts: Part[] = [{ geometry: barkGeo, side: DoubleSide, cut: barkGone }];

  const surfaces = (): Surface[] => [
    { ...leafParts[0], position: warped ?? undefined, normal: normalOf, rough: 0.45, back: () => float(0.82) },
    { ...barkParts[0], position: warped ?? undefined, normal: normalOf, rough: 0.64, back: () => float(0) },
  ];

  const meshes = (look: Look) => {
    const leafMat = new NodeMaterial();
    leafMat.side = DoubleSide;
    leafMat.alphaToCoverage = true;
    if (warped) leafMat.positionNode = warped;
    const tx = leafTex(d.leaf);
    const base = hsvSaturate(tx.rgb, 1.3).mul(1.5);
    const transl = hue(hsvSaturate(base, 1.15), U.translHue).mul(1.5);
    const n = normalOf();
    const visAt = warped ? p0 : undefined;
    const lit = look.lit(positionWorld, n, base.mul(0.25), { back: transl.mul(0.75), rough: 0.45, spec: 0.5, own: float(1), specWeight: 0.25, ambBack: look.U.leafBack, visAt });
    const seen = look.fog(positionWorld, lit.direct, lit.amb);
    leafMat.colorNode = Fn(() => {
      If(leafGone(), () => Discard());
      // alpha sharpened to a pixel-wide edge, for alpha to coverage
      const a = saturate(tx.a.sub(0.5).div(max(fwidth(tx.a), 1e-4)).add(0.5));
      return vec4(seen.direct, a);
    })();
    leafMat.mrtNode = look.ambOut(seen.amb);
    const leaves = new Mesh(leafGeo, leafMat);

    const barkMat = new NodeMaterial();
    barkMat.side = DoubleSide;
    if (warped) barkMat.positionNode = warped;
    const bx = leafTex(d.bark).rgb;
    const bn = normalOf();
    const bl = look.lit(positionWorld, bn, bx, { rough: 0.64, spec: 0, visAt });
    const bs = look.fog(positionWorld, bl.direct, bl.amb);
    barkMat.colorNode = Fn(() => {
      If(barkGone(), () => Discard());
      return vec4(bs.direct, 1);
    })();
    barkMat.mrtNode = look.ambOut(bs.amb);
    const bark = new Mesh(barkGeo, barkMat);
    return { leaves, bark };
  };
  return { leafParts, barkParts, surfaces, meshes, U };
}
