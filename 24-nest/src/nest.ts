// The nest: 7,674 strands from blender/nestgeo.py (twigs, grass, the dark lining), drawn as one quad a segment that
// turns its face to whoever looks (the eye, or the sun for its map), shaded as a round tube. Their points go through
// the eversion in the vertex shader; a strand stops where the turn magnifies it past `lmax` (what passes close to
// the centre would blow up into giant tubes), which cuts it into runs as the CPU version did. The dark core (the
// mud a real nest is packed with) goes through the same map.
import { Discard, Fn, If, attribute, cameraPosition, clamp, cross, dot, float, instanceIndex, instancedArray, max, mix, mx_fractal_noise_float, normalize, positionLocal, positionWorld, select, sqrt, uint, uniform, varyingProperty, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferGeometry, Mesh, NodeMaterial } from "three/webgpu";
import { loadBin } from "./data.ts";
import type { Look } from "./look.ts";
import { evert } from "./space.ts";
import type { Part, Surface } from "./sun.ts";

type V3 = Node<"vec3">;

export async function loadNest() {
  const [{ head, arrays }, core] = await Promise.all([
    loadBin<{ strands: number; points: number; scale: number }>("nest.bin"),
    loadBin<{ vertices: number }>("core.bin"),
  ]);
  const n = head.points;
  const pos = arrays.pos as Int16Array,
    rad = arrays.rad as Uint16Array,
    len = arrays.len as Uint16Array,
    col = arrays.col as Uint8Array,
    tq = arrays.tone as Uint8Array;
  const pts = new Float32Array(n * 4);
  const k = head.scale / 32767;
  for (let i = 0; i < n; i++) {
    pts[i * 4] = pos[i * 3] * k;
    pts[i * 4 + 1] = pos[i * 3 + 1] * k;
    pts[i * 4 + 2] = pos[i * 3 + 2] * k;
    pts[i * 4 + 3] = rad[i] * 1e-7;
  }
  // per point: its strand, and whether it ends one (bit 30 first, bit 31 last)
  const info = new Uint32Array(n);
  // darker deeper in the wall, and the ambient the wall and cup leave: baked per point by webexport.py
  const tone = new Uint32Array(n);
  for (let i = 0; i < n; i++) tone[i] = tq[i * 2] | (tq[i * 2 + 1] << 8);
  const segs = new Uint32Array(n - head.strands);
  const cols = new Float32Array(head.strands * 4);
  let at = 0,
    s = 0;
  for (let j = 0; j < head.strands; j++) {
    const m = len[j];
    for (let i = 0; i < m; i++) info[at + i] = j | (i === 0 ? 1 << 30 : 0) | (i === m - 1 ? 1 << 31 : 0);
    for (let i = 0; i < m - 1; i++) segs[s++] = at + i;
    for (let c = 0; c < 3; c++) cols[j * 4 + c] = col[j * 4 + c] / 255;
    cols[j * 4 + 3] = col[j * 4 + 3];
    at += m;
  }
  // a sample of points to fit the camera to the turned nest
  const sample: number[][] = [];
  for (let i = 0; i < n; i += 97) sample.push([pts[i * 4], pts[i * 4 + 1], pts[i * 4 + 2]]);
  return { pts, info, segs, cols, tone, count: s, sample, core: { pos: core.arrays.pos as Float32Array, index: core.arrays.index as Uint32Array } };
}
export type NestData = Awaited<ReturnType<typeof loadNest>>;

/** how the strands move instead of the turn: where point `j` of `strand` is (xyz, and the magnification the cut
 * looks at in w), and how far it is out in the open air (0 in the wall, 1 flying), for its baked shade */
export type Points = { element: (i: Node<"uint">) => Node<"vec4"> };
export type Motion = {
  at: (j: Node<"uint">, strand: Node<"uint">) => { p: Node<"vec4">; air: Node<"float"> };
  corePos?: (p: Node<"vec3">) => Node<"vec3">; // moves the core instead of the turn
  coreVertex?: () => void; // runs in the core's vertex shader (to set varyings of its own)
  coreGone?: () => Node<"bool">; // fragment: where the core has gone too
  coreAttributes?: Record<string, BufferAttribute>;
};

export function createNest(data: NestData, sunDir: Node<"vec3">, motion?: (P: Points) => Motion) {
  const P = instancedArray(data.pts, "vec4").setName("nestPoints").toReadOnly();
  const M = motion?.(P as unknown as Points);
  const at = M ? M.at : (j: Node<"uint">) => ({ p: evert(P.element(j).xyz), air: float(0) });
  const I = instancedArray(data.info, "uint").setName("nestInfo").toReadOnly();
  const G = instancedArray(data.segs, "uint").setName("nestSegs").toReadOnly();
  const K = instancedArray(data.cols, "vec4").setName("nestCols").toReadOnly();
  const T = instancedArray(data.tone, "uint").setName("nestTone").toReadOnly();
  const U = {
    lmax: uniform(4), // twigs and grass stop where the turn magnifies them more than this; the lining at twice
    pixel: uniform(0.001), // the size of a pixel one metre from the eye
    texel: uniform(0.0002), // the nest sun map's texel
  };

  // one quad a segment: position.x is which end (0, 1), position.y the side (-1, 1)
  const quad = new InstancedBufferGeometry();
  quad.setAttribute("position", new BufferAttribute(new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]), 3));
  quad.setIndex([0, 2, 1, 1, 2, 3]);
  quad.instanceCount = data.count;

  const vSide = varyingProperty("float", "vSide");
  const vB = varyingProperty("vec3", "vB");
  const vF = varyingProperty("vec3", "vF");
  const vAxis = varyingProperty("vec3", "vAxis");
  const vOrig = varyingProperty("vec3", "vOrig");
  const vR = varyingProperty("float", "vR");
  const vCover = varyingProperty("float", "vCover");
  const vCol = varyingProperty("vec4", "vCol");
  const vTone = varyingProperty("vec2", "vTone");

  // where a corner of a segment goes; `toward`: whom the quad faces, `least`: the narrowest half width there
  const place = (toward: (p: V3) => V3, least: (p: V3) => Node<"float">) =>
    Fn(() => {
      const corner = attribute<"vec3">("position");
      const j = G.element(instanceIndex).add(uint(corner.x)).toVar();
      const inf = I.element(j).toVar();
      const first = inf.shiftRight(uint(30)).bitAnd(uint(1)).equal(uint(1));
      const last = inf.shiftRight(uint(31)).equal(uint(1));
      const pj = P.element(j).toVar();
      const strand = inf.bitAnd(uint(0xfffff)).toVar();
      const me = at(j, strand);
      const here = me.p.toVar();
      const air = me.air.toVar();
      const prev = at(select(first, j, j.sub(uint(1))), strand).p.xyz;
      const next = at(select(last, j, j.add(uint(1))), strand).p.xyz;
      const t = normalize(next.sub(prev)).toVar();
      const to = toward(here.xyz).toVar();
      const f = normalize(to.sub(t.mul(dot(to, t)))).toVar();
      const b = normalize(cross(t, f)).toVar();
      const c = K.element(strand).toVar();
      const lmax = select(c.w.equal(2), U.lmax.mul(2), U.lmax);
      const r = select(here.w.greaterThan(lmax), float(0), pj.w.mul(here.w)).toVar();
      const w = max(r, least(here.xyz)).toVar();
      vSide.assign(corner.y);
      vB.assign(b);
      vF.assign(f);
      vAxis.assign(here.xyz);
      vOrig.assign(pj.xyz);
      vR.assign(r);
      vCover.assign(r.div(w));
      vCol.assign(c);
      const tn = T.element(j);
      const tone = vec2(float(tn.bitAnd(uint(255))).mul(1.1 / 255), float(tn.shiftRight(uint(8)).bitAnd(uint(255))).div(255));
      // out of the wall a strand loses the dark and the occlusion the wall gave it
      vTone.assign(mix(tone, vec2(mix(tone.x, 1, 0.6), 1), air));
      return here.xyz.add(b.mul(w.mul(corner.y)));
    })();

  const sunPlace = place(
    () => sunDir,
    () => U.texel.mul(0.5),
  );

  // the core: the solid 9 mm inside the wall
  const cg = new BufferGeometry();
  cg.setAttribute("position", new BufferAttribute(data.core.pos, 3));
  cg.setIndex(new BufferAttribute(data.core.index, 1));
  cg.computeVertexNormals();
  for (const [k, a] of Object.entries(M?.coreAttributes ?? {})) cg.setAttribute(k, a);
  const vN = varyingProperty("vec3", "vCoreN");
  const vLam = varyingProperty("float", "vCoreLam");
  const corePlace = Fn(() => {
    const p = positionLocal;
    const move = M?.corePos ? (x: V3) => vec4(M.corePos!(x), 1) : evert;
    const e = move(p).toVar();
    vN.assign(normalize(move(p.add(attribute<"vec3">("normal").mul(1e-4))).xyz.sub(e.xyz)));
    vLam.assign(e.w);
    M?.coreVertex?.();
    // what goes to infinity is cut out (in the fragment, by lambda); keep its corners finite
    const d = e.xyz.sub(vec3(0, 0, 0.02));
    return vec3(0, 0, 0.02).add(d.mul(float(20).div(max(d.length(), 20)).min(1)));
  })();
  const coreGone = () => (M?.coreGone ? vLam.greaterThan(U.lmax.mul(0.6)).or(M.coreGone()) : vLam.greaterThan(U.lmax.mul(0.6)));

  const shadowParts: Part[] = [
    { geometry: quad, side: DoubleSide, position: sunPlace, count: data.count },
    { geometry: cg, side: DoubleSide, position: corePlace, cut: coreGone },
  ];

  // the round tube under the flat quad
  const tube = () => {
    const s = clamp(vSide, -1, 1);
    return normalize(vB.mul(s).add(vF.mul(sqrt(float(1).sub(s.mul(s))))));
  };
  /** for a pass of surfaces from the eye, `pixel`: the size of one of its pixels a metre away. Strands thinner
   * than `least` of a pixel are left out: they would claim a pixel that is mostly what is behind them. */
  const surfaces = (pixel: Node<"float">, least = 0.3): Surface[] => [
    {
      geometry: quad,
      side: DoubleSide,
      count: data.count,
      position: place(
        (p) => normalize(cameraPosition.sub(p)),
        (p) => pixel.mul(cameraPosition.sub(p).length()).mul(0.6),
      ),
      cut: () => vCover.lessThan(least),
      normal: tube,
      at: () => vAxis.add(tube().mul(vR)),
      rough: 0.6,
      back: () => select(vCol.w.equal(1), float(0.3), float(0)),
    },
    { geometry: cg, side: DoubleSide, position: corePlace, cut: coreGone, normal: () => normalize(vN), rough: 0.9, back: () => float(0) },
  ];

  const meshes = (look: Look) => {
    const eyePlace = place(
      (p) => normalize(cameraPosition.sub(p)),
      (p) => U.pixel.mul(cameraPosition.sub(p).length()).mul(0.6),
    );
    const material = new NodeMaterial();
    material.side = DoubleSide;
    material.alphaToCoverage = true;
    material.positionNode = eyePlace;
    const n = tube();
    const surface = vAxis.add(n.mul(vR));
    const kind = vCol.w;
    // bark-ish banding along the strand; darker deeper in the wall (in the nest's own space)
    const fine = select(kind.equal(2), float(400), float(900));
    const fac = clamp(mx_fractal_noise_float(vOrig.add(n.mul(vR)).mul(fine), 2, 2, 0.5).mul(0.5).add(0.5), 0, 1);
    const band = mix(float(1), mix(float(0.55), float(1.25), fac), 0.55);
    const dark = vTone.x;
    const albedo = vCol.rgb.mul(band).mul(dark);
    const rough = select(kind.equal(0), float(0.62), float(0.5));
    const grass = select(kind.equal(1), float(0.3), float(0));
    const occlusion = vTone.y;
    const lit = look.lit(surface, n, albedo.mul(grass.oneMinus()), { back: albedo.mul(grass), rough, spec: 0.35, visAt: surface, occlusion, ambScale: look.U.nestAmbient, specWeight: look.U.nestGloss, envWeight: 1, open: false });
    material.colorNode = vec4(lit.direct, vCover);
    material.mrtNode = look.ambOut(lit.amb);
    const strands = new Mesh(quad, material);
    strands.frustumCulled = false;

    const coreMat = new NodeMaterial();
    coreMat.side = DoubleSide;
    coreMat.positionNode = corePlace;
    const cl = look.lit(positionWorld, normalize(vN), vec3(0.025, 0.017, 0.011), { rough: 0.9, spec: 0.3, occlusion: float(0.3), ambScale: look.U.nestAmbient });
    coreMat.colorNode = Fn(() => {
      If(coreGone(), () => Discard());
      return vec4(cl.direct, 1);
    })();
    coreMat.mrtNode = look.ambOut(cl.amb);
    const core = new Mesh(cg, coreMat);
    core.frustumCulled = false;
    return { strands, core };
  };
  return { U, shadowParts, surfaces, meshes, sample: data.sample };
}
