import { BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferGeometry, Mesh, RepeatWrapping, type Texture } from "three/webgpu";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  Fn,
  If,
  abs,
  attribute,
  cameraViewMatrix,
  cos,
  cross,
  faceDirection,
  float,
  floor,
  hash,
  instancedArray,
  instanceIndex,
  mix,
  normalize,
  pow,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
  varyingProperty,
  fract,
  screenCoordinate,
  step,
} from "three/tsl";
import { LOOP_LENGTH, LOOP_SECONDS, NOISE_TILE, ROAD_HALF, WIND_TILES_PER_LOOP } from "./config";
import { fieldTSL, roadDistTSL } from "./fields";
import { U, noiseNode, type N } from "./globals";
import { StylizedMaterial, worldPosition } from "./lighting";
import { compactDraw } from "./compact";
import { curvature, terrainTSL } from "./terrain";

/**
 * Sunflower fields, planted in rows parallel to the road on a lattice that
 * wraps around a centre point (like the grass), kept where fieldTSL says
 * "sunflower". Heads face the sun, which is behind the camera.
 *
 * Two kinds of LOD share one lattice and one per-plant seed (hashed from the
 * plant's world cell), so the same plant is placed identically in both and the
 * hand-over between them doesn't pop:
 *   - "model": the photo-textured GLB plant, with per-leaf twist/droop and
 *     per-head nod/turn/size/age, used near the camera;
 *   - "cards": a cheap stem + 2 leaves + head card, textured from the same atlas.
 */
export type SunflowerLOD = {
  /** 1 = every cell of the shared planting grid, 2 = every other cell in x and z (far) */
  stride: 1 | 2;
  rows: number; // lattice count across x
  perRow: number; // lattice count along z
  center: N;
  near: [number, number]; // hand-over band from the previous LOD (per-plant threshold within it)
  far: [number, number]; // hand-over band to the next LOD (odd cells just thin out here)
  /** the next LOD is on the stride-2 grid: plants off it dissolve away over a wide band */
  thinNext?: boolean;
  /** switch instantly at each plant's threshold (between model LODs, which match exactly) */
  hardIn?: boolean;
  hardOut?: boolean;
  shadows: boolean;
};

/** width (m) of the per-plant dithered cross-fade between two LODs, and of the thinning */
const FADE_W = 3;
const THIN_W = 14;

/** the shared planting grid: rows across x, plants along z. Every LOD lives on it, so a
 *  plant has one world cell, one seed and one position whichever LOD draws it. */
const CELL_X = 80 / 114;
const CELL_Z = 0.4;
const Z_CELLS = Math.round(LOOP_LENGTH / CELL_Z); // seeds repeat every loop

/** geometry: full model; lods[i]: the same vertices with a simplified index (meshoptimizer,
 *  attribute-aware), so posing is identical and only sub-pixel detail is lost */
export type SunflowerModel = { geometry: BufferGeometry; lods: BufferGeometry[]; map: Texture; height: number };

/* ------------------------------------------------------------------ model */

/** load the GLB, face its head down +z and tag every vertex with its part + pivot */
export async function loadSunflowerModel(url = "./castle/sunflower.glb"): Promise<SunflowerModel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  let src: N = null;
  gltf.scene.traverse((o: N) => {
    if (o.isMesh && !src) src = o;
  });
  const g: BufferGeometry = src.geometry.clone();
  g.applyMatrix4(src.matrixWorld);
  g.rotateY(-Math.PI / 2); // the head faced +x; we want +z (towards the camera)
  const map: Texture = src.material.map;
  map.wrapS = map.wrapT = RepeatWrapping; // the stem's uvs tile along v

  const P = g.getAttribute("position");
  const T = g.getAttribute("uv");
  const idx = g.getIndex()!;
  const n = P.count;
  // connected parts (stem, 8 leaves, head layers)
  const par = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (par[x] === x ? x : (par[x] = find(par[x])));
  for (let t = 0; t < idx.count; t += 3) {
    const a = find(idx.getX(t));
    par[find(idx.getX(t + 1))] = a;
    par[find(idx.getX(t + 2))] = a;
  }
  const comps = new Map<number, number[]>();
  for (let v = 0; v < n; v++) {
    const r = find(v);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r)!.push(v);
  }
  const kind = new Float32Array(n);
  const pivot = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  let height = 0;
  for (let v = 0; v < n; v++) height = Math.max(height, P.getY(v));

  type C = { vs: number[]; kind: number };
  const parts: C[] = [];
  for (const vs of comps.values()) {
    let minU = 9, maxV = -9, minY = 9, maxY = -9;
    for (const v of vs) {
      minU = Math.min(minU, T.getX(v));
      maxV = Math.max(maxV, T.getY(v));
      minY = Math.min(minY, P.getY(v));
      maxY = Math.max(maxY, P.getY(v));
    }
    const isStem = minY < 0.05 && maxY - minY > 1;
    const isLeaf = !isStem && minU < 0.02 && maxV > 0.95;
    parts.push({ vs, kind: isStem ? 0 : isLeaf ? 1 : 2 });
  }
  // the neck: top of the stem
  const stem = parts.find((p) => p.kind === 0)!;
  let neck = [0, 0, 0];
  {
    let best = -9;
    for (const v of stem.vs)
      if (P.getY(v) > best) {
        best = P.getY(v);
        neck = [P.getX(v), P.getY(v), P.getZ(v)];
      }
  }
  parts.forEach((p, ci) => {
    let pv = [0, 0, 0];
    if (p.kind === 1) {
      // leaf pivot = end of the petiole (largest v in the atlas)
      let best = -9;
      for (const v of p.vs)
        if (T.getY(v) > best) {
          best = T.getY(v);
          pv = [P.getX(v), P.getY(v), P.getZ(v)];
        }
    } else if (p.kind === 2) pv = neck;
    for (const v of p.vs) {
      kind[v] = p.kind;
      pivot.set(pv, v * 3);
      seed[v] = ci;
    }
  });
  // one packed attribute (pivot.xyz, kind·64 + part): WebGPU allows only 8 vertex buffers,
  // and the per-plant records take 3 of them
  const pk = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) pk.set([pivot[v * 3], pivot[v * 3 + 1], pivot[v * 3 + 2], kind[v] * 64 + seed[v]], v * 4);
  g.setAttribute("aPart", new BufferAttribute(pk, 4));
  const lods = await Promise.all(
    ["./castle/sunflower_lod1.idx", "./castle/sunflower_lod2.idx"].map(async (u) => {
      const idx16 = new Uint16Array(await (await fetch(u)).arrayBuffer());
      const lg = g.clone();
      lg.setIndex(new BufferAttribute(idx16, 1));
      return lg;
    }),
  );
  console.log(`[sunflower] ${parts.length} parts: ${parts.filter((p) => p.kind === 1).length} leaves, height ${height.toFixed(2)}`);
  return { geometry: g, lods, map, height };
}

/* --------------------------------------------------------------- helpers */

const rotY = (p: N, a: N) => vec3(p.x.mul(cos(a)).add(p.z.mul(sin(a))), p.y, p.z.mul(cos(a)).sub(p.x.mul(sin(a))));
/** Rodrigues rotation of v about the unit axis k */
const rotAxis = (v: N, k: N, a: N) =>
  v
    .mul(cos(a))
    .add(cross(k, v).mul(sin(a)))
    .add(k.mul(k.dot(v).mul(float(1).sub(cos(a)))));

// atlas regions (uv, glTF convention: v down)
const HEAD_C: [number, number] = [0.41, 0.195];
const HEAD_R = 0.178;
const BACK_C: [number, number] = [0.566, 0.542];
const BACK_R = 0.18;

/* ------------------------------------------------------------------- LODs */

export function createSunflowers(o: SunflowerLOD, model: SunflowerModel, mode: "model" | "lod1" | "lod2" | "cards", camPath: Texture) {
  const src = mode === "model" ? model.geometry : mode === "lod1" ? model.lods[0] : mode === "lod2" ? model.lods[1] : null;
  const geo = src ? new InstancedBufferGeometry().copy(src as N) : cardGeometry();
  geo.instanceCount = o.rows * o.perRow;

  const mat = new StylizedMaterial(
    { wrap: 0.4, translucency: 0.3, translucencyPower: 2, ambient: 0.95 },
    { side: DoubleSide, alphaTest: 0.5 },
  );
  const vUv = varyingProperty("vec2", "vSfUv");
  const vKind = varyingProperty("float", "vSfKind"); // 0 stem, 1 leaf, 2 head (model), 3 head card
  const vN = varyingProperty("vec3", "vSfN");
  const vR = varyingProperty("float", "vSfRnd");
  const vH = varyingProperty("float", "vSfH"); // 0 at the ground … 1 at the head (canopy occlusion)
  const vFade = varyingProperty("vec2", "vSfFade"); // (fade in from the previous LOD, fade out to the next)

  const st = o.stride;
  const sx = CELL_X * st;
  const sz = CELL_Z * st;
  const ext = [o.rows * sx, o.perRow * sz];

  // ----- per plant, once per frame (compute): where it stands, whether it is drawn, its
  // hand-over fades and its wind lean. The vertex shader only reads this back, so the
  // lattice slots that draw nothing cost one attribute fetch per vertex, not a field lookup.
  const count = o.rows * o.perRow;
  const recA = instancedArray(count, "vec4"); // root.xyz, distance (-1: not drawn)
  const recB = instancedArray(count, "vec4"); // plant id, fade in, fade out (dither), thin
  const recC = instancedArray(count, "vec4"); // lean.xy, field strength, height group
  const draw = compactDraw(geo);
  const update = Fn(() => {
    const i = instanceIndex;
    const ix = i.mod(o.rows).toFloat();
    const iz = i.div(o.rows).toFloat();
    // which wrap of the lattice we're in → world cell (in grid cells) → per-plant seed
    const cell0 = vec2(ix.mul(sx), iz.mul(sz));
    const k = floor(o.center.sub(cell0).div(vec2(ext[0], ext[1])).add(0.5));
    const cx = ix.add(k.x.mul(o.rows)).mul(st);
    const cz = iz.add((k as N).y.mul(o.perRow)).mul(st);
    const wz = cz.mod(Z_CELLS).add(Z_CELLS).mod(Z_CELLS);
    const pid = cx.add(20000).mul(Z_CELLS + 1).add(wz);
    const rnd = (n: number) => hash(pid.add(n * 7919)); // stays below 2^24: exact in float32

    const xz = vec2(cx.add(rnd(0).sub(0.5).mul(0.25)).mul(CELL_X), cz.add(rnd(1).sub(0.5).mul(0.5)).mul(CELL_Z));
    const dist = U.camPos.xz.sub(xz).length();
    // hand-over: each plant has its own switch distance inside the band (the same in both
    // LODs). Between the model LODs it is a hard switch (they share vertices and posing, so
    // nothing visibly changes); into the cards, both draw it across a short window with
    // complementary dither masks. Plants off the stride-2 grid sink into the canopy instead.
    const sw = rnd(20);
    const tIn = float(mix(o.near[0], o.near[1], sw));
    const tOut = float(mix(o.far[0], o.far[1], sw));
    const odd = o.thinNext ? cx.mod(2).greaterThan(0.5).or(cz.mod(2).greaterThan(0.5)) : null;
    const wOut = odd ? odd.select(float(THIN_W), float(FADE_W)) : float(FADE_W);
    const fadeIn = o.near[0] < 0 ? float(1) : o.hardIn ? step(tIn, dist) : smoothstep(tIn.sub(FADE_W / 2), tIn.add(FADE_W / 2), dist);
    const fadeOut = o.hardOut
      ? float(1).sub(step(tOut, dist))
      : float(1).sub(smoothstep(tOut.sub(wOut.mul(0.5)), tOut.add(wOut.mul(0.5)), dist));
    const inBand = fadeIn.greaterThan(0.001).and(fadeOut.greaterThan(0.001));
    const fld = fieldTSL(xz.x, xz.y);
    // off the road: roots well clear of the dirt so leaves never lie on it
    const offRoad = roadDistTSL(xz.x, xz.y).greaterThan(rnd(21).mul(0.35).add(ROAD_HALF + 0.55));
    // a narrow corridor where the camera flies low through the field
    const cp = (texture(camPath, vec2(fract(xz.y.negate().div(LOOP_LENGTH)), 0.5)) as N).level(0);
    const corridor = abs(xz.x.sub(cp.x)).lessThan(rnd(22).mul(0.4).add(0.85)).and(cp.y.lessThan(2.3));
    const keep = fld.x.greaterThan(rnd(2).mul(0.35).add(0.4)).and(inBand).and(offRoad).and(corridor.not());

    const t = terrainTSL(xz.x, xz.y, dist);
    const root = vec3(xz.x, t.x, xz.y);
    const clip = U.viewProj.mul(vec4(root.add(vec3(0, 0.9, 0)), 1));
    const visible = keep
      .and(clip.w.greaterThan(-2))
      .and(abs(clip.x).lessThan(clip.w.mul(1.15).add(2)))
      .and(abs(clip.y).lessThan(clip.w.mul(1.15).add(2)));
    // off-grid plants don't dither away: far out they sink into the canopy instead
    const thin = odd ? odd.select(fadeOut, float(1)) : float(1);
    // wind: heavy heads only nod a little
    const [wx0, wz0] = WIND_TILES_PER_LOOP;
    const wl = Math.hypot(wx0, wz0);
    const windDir = vec2(wx0 / wl, wz0 / wl);
    const g = noiseNode(xz.add(U.wind).div(NOISE_TILE), 0);
    const T = U.time.mul((Math.PI * 2) / LOOP_SECONDS);
    const sway = sin(T.mul(20).sub(xz.dot(windDir).mul(0.3)).add(rnd(4).mul(3))).mul(0.045);
    const lean = windDir
      .mul(smoothstep(0.3, 0.85, g.r).mul(0.14).add(sway))
      .add(vec2(rnd(5).sub(0.5), rnd(6).sub(0.5)).mul(0.14));
    // height group, on the global grid (the same in every LOD): plants that the far LOD drops
    // (off the stride-2 grid) are the shorter ones, so they sink below their neighbours' heads
    const offGrid = cx.mod(2).greaterThan(0.5).or(cz.mod(2).greaterThan(0.5)).select(float(1), float(0));
    If(visible, () => {
      const slot = draw.claim();
      recA.element(slot).assign(vec4(root, dist));
      recB.element(slot).assign(vec4(pid, fadeIn, odd ? odd.select(float(1), fadeOut) : fadeOut, thin));
      recC.element(slot).assign(vec4(lean, fld.x, offGrid));
    });
  })().compute(count);

  mat.positionNode = worldPosition(() => {
    const out = vec3(0).toVar();
    const A = recA.toAttribute();
    const B = recB.toAttribute();
    const C = recC.toAttribute();
    const root = A.xyz;
    const dist = A.w;
    const pid = B.x;
    const rnd = (n: number) => hash(pid.add(n * 7919));
    const thin = B.w;
    const lean = C.xy;
    const xz = root.xz;
    const toCam = U.camPos.xz.sub(xz);

    out.assign(root);
    vUv.assign(vec2(0));
    vKind.assign(0);
    vN.assign(vec3(0, 1, 0));
    vR.assign(0);
    vH.assign(1);
    vFade.assign(B.yz);

    If(dist.greaterThan(0), () => {
      // ----- per-plant character (shared by both LODs)
      // plants grow gently with distance so the thinning far field stays full (continuous: no pops)
      const big = mix(1, 1.7, smoothstep(26, 90, dist));
      const grow = mix(0.8, 1, C.z).mul(smoothstep(0, 1, thin).mul(0.85).add(0.15));
      const hBase = C.w.greaterThan(0.5).select(mix(1.2, 1.65, rnd(3)), mix(1.45, 1.9, rnd(3)));
      const h = hBase.mul(grow).mul(mix(1, 1.15, smoothstep(26, 90, dist))); // plant height (m)
      const young = rnd(15).lessThan(0.08); // a few late plants with small, up-turned buds
      const headScale = young.select(float(0.5), mix(0.75, 1.3, rnd(11)));
      const nod = young.select(float(-0.45), mix(-0.15, 0.65, pow(rnd(10), 1.4))); // + = droops
      const turn = rnd(9).sub(0.5).mul(0.9).sub(0.25); // towards the sun (left) with jitter
      const tilt = rnd(16).sub(0.5).mul(0.5);
      const bendAt = (y: N) => {
        const f = y.div(h).clamp(0, 1.2);
        return vec3(lean.x, 0, lean.y).mul(f.mul(f).mul(h));
      };

      if (mode !== "cards") {
        const lp = attribute("position", "vec3");
        const ln = attribute("normal", "vec3");
        const aPart = attribute("aPart", "vec4");
        const kind = floor(aPart.w.div(64).add(0.01));
        const piv = aPart.xyz;
        const part = aPart.w.sub(kind.mul(64));
        const s = h.div(model.height);
        const prnd = (n: number) => hash(pid.add(part.mul(100003)).add(n * 7919 + 500000));
        const p = lp.toVar();
        const nn = ln.toVar();
        const isLeaf = kind.greaterThan(0.5).and(kind.lessThan(1.5));
        const isHead = kind.greaterThan(1.5);
        If(isLeaf, () => {
          // each leaf: its own twist around the stem, droop and size
          const off = lp.sub(piv);
          const yaw = prnd(1).sub(0.5).mul(1.4);
          const outDir = normalize(vec3(off.x, 0, off.z).add(vec3(0.0001, 0, 0)));
          const axis = normalize(cross(vec3(0, 1, 0), outDir));
          const droop = prnd(2).sub(0.35).mul(0.7);
          const ls = mix(0.75, 1.2, prnd(3));
          const o2 = rotY(rotAxis(off.mul(ls), axis, droop), yaw);
          p.assign(rotY(piv, yaw).add(o2));
          nn.assign(rotY(rotAxis(ln, axis, droop), yaw));
        });
        If(isHead, () => {
          // the head: size, nod (about the neck), sideways tilt and turn
          const off = lp.sub(piv).mul(headScale);
          const r1 = rotAxis(off, vec3(1, 0, 0), nod);
          const r2 = rotAxis(r1, vec3(0, 0, 1), tilt);
          p.assign(piv.add(rotY(r2, turn)));
          nn.assign(rotY(rotAxis(rotAxis(ln, vec3(1, 0, 0), nod), vec3(0, 0, 1), tilt), turn));
        });
        // whole plant: slight turn, scale to height, bend with the wind
        const plantYaw = rnd(7).sub(0.5).mul(0.5);
        const ref = kind.lessThan(0.5).select(p.y, piv.y).mul(s); // rigid parts follow their stem point
        const wp = rotY(p.mul(s), plantYaw).add(bendAt(ref)).add(root);
        out.assign(wp);
        vN.assign(normalize(rotY(nn, plantYaw)));
        vUv.assign(uv());
        vKind.assign(kind);
        vH.assign(ref.div(h));
      } else {
        // ----- cards: stem ribbon + 2 leaves + head, all from the same atlas
        const lp = attribute("position", "vec3");
        const part = attribute("part", "float");
        const camDir = normalize(vec3(toCam.x, 0, toCam.y));
        const side = normalize(cross(vec3(0, 1, 0), camDir));
        const top = root.add(vec3(0, h, 0)).add(bendAt(h));
        const tt = lp.y;
        const stemW = mix(0.03, 0.02, tt).mul(big);
        const stem = root.add(vec3(0, tt.mul(h), 0)).add(bendAt(tt.mul(h))).add(side.mul(lp.x.mul(stemW)));
        // leaves: broad, drooping, on opposite sides
        const isB = part.greaterThan(1.5);
        const lyaw = rnd(8).mul(6.283).add(isB.select(float(3.1), float(0)));
        const lt = isB.select(mix(0.55, 0.72, rnd(17)), mix(0.3, 0.48, rnd(18)));
        const lbase = root.add(vec3(0, lt.mul(h), 0)).add(bendAt(lt.mul(h)));
        const L = normalize(vec3(cos(lyaw), mix(-0.5, 0.1, rnd(19)), sin(lyaw)));
        const W = normalize(cross(L, vec3(0, 1, 0)));
        const ll = mix(0.3, 0.42, rnd(12)).mul(big).mul(grow);
        const v = lp.y;
        const leaf = lbase.add(L.mul(v.mul(ll))).add(W.mul(lp.x.mul(ll.mul(0.36)))).sub(vec3(0, v.mul(v).mul(ll).mul(0.35), 0));
        const leafN = normalize(cross(W, L));
        // head: faces +z turned by `turn`, nodding by `nod`
        const hn = rotY(rotAxis(vec3(0, 0, 1), vec3(1, 0, 0), nod), turn);
        const ax = normalize(cross(vec3(0, 1, 0), hn));
        const ay = cross(hn, ax);
        const R = float(0.17).mul(headScale).mul(big).mul(grow);
        const hc = top.add(hn.mul(0.05));
        const head = hc.add(ax.mul(lp.x.mul(R))).add(ay.mul(lp.y.mul(2).sub(1).mul(R)));

        const isStem = part.lessThan(0.5);
        const isHead = part.greaterThan(2.5);
        out.assign(isStem.select(stem, isHead.select(head, leaf)));
        vN.assign(isStem.select(camDir, isHead.select(hn, leafN)));
        // map each card into the atlas
        const headUv = vec2(lp.x, lp.y.mul(2).sub(1));
        const leafUv = vec2(lp.x.mul(0.22).add(0.225), float(0.93).sub(lp.y.mul(0.62)));
        const stemUv = vec2(lp.x.mul(0.08).add(0.895), tt.mul(4));
        vUv.assign(isHead.select(headUv, isStem.select(stemUv, leafUv)));
        vKind.assign(isStem.select(float(0), isHead.select(float(3), float(1))));
        vH.assign(isStem.select(tt, isHead.select(float(1), lt)));
      }
      vR.assign(rnd(12));
    });

    return vec3(out.x, out.y.sub(curvature(out)), out.z);
  });

  mat.normalNode = cameraViewMatrix.mul(vec4(vN.mul(faceDirection), 0)).xyz.normalize();

  mat.colorNode = Fn(() => {
    const kind = vKind;
    const st = vUv.toVar();
    If(kind.greaterThan(2.5), () => {
      // head card: front shows the bloom, the back shows the green sepals
      const front = faceDirection.greaterThan(0);
      const c = front.select(vec2(...HEAD_C), vec2(...BACK_C));
      const r = front.select(float(HEAD_R), float(BACK_R));
      st.assign(c.add(vUv.mul(vec2(1, -1)).mul(r)));
    });
    const tex = texture(model.map, st);
    const c = tex.rgb.toVar();
    const isHead = kind.greaterThan(1.5);
    const headF = isHead.select(float(1), float(0));
    // the photo's lemon yellow → warm, golden anime petals; deepen the seed disc
    const yellow = smoothstep(0.15, 0.4, tex.r.sub(tex.b)).mul(smoothstep(0.35, 0.6, tex.r));
    c.assign(mix(c, c.mul(vec3(1.0, 0.8, 0.42)), yellow.mul(headF)));
    const lum = c.dot(vec3(0.3, 0.6, 0.1));
    c.assign(mix(c, c.mul(c).mul(1.6), smoothstep(0.35, 0.1, lum).mul(0.6).mul(headF)));
    // greens: a touch richer than the photo, to sit with the painted grass
    const leafy = float(1).sub(headF);
    c.assign(mix(c, mix(vec3(lum), c, 1.35).mul(vec3(0.82, 0.92, 0.7)), leafy));
    // occlusion inside the field: stems and low leaves in the canopy's shade,
    // some heads shaded by their neighbours
    const ao = isHead.select(mix(0.7, 1, vR), mix(0.22, 1, pow(vH.clamp(0, 1), 1.6)));
    // LOD cross-fade: interleaved-gradient noise per pixel; the previous LOD keeps the pixels
    // where n < its fade-out, this one where (1 - n) < its fade-in → exactly complementary
    const ign = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
    const dither = step(float(1).sub(ign), vFade.x).mul(step(ign, vFade.y));
    return vec4(c.mul(ao), tex.a.mul(dither));
  })();

  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = o.shadows;
  mesh.receiveShadow = true;
  mesh.name = `sunflowers-${mode}`;
  mesh.userData.compute = [draw.reset, update];
  return mesh;
}

// card parts: 0 stem, 1 leaf A, 2 leaf B, 3 head
function cardGeometry() {
  const pos: number[] = [];
  const part: number[] = [];
  const idx: number[] = [];
  const quad = (p: number) => {
    const b = pos.length / 3;
    for (const [x, y] of [
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
    ]) {
      pos.push(x, y, 0);
      part.push(p);
    }
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  };
  for (let r = 0; r <= 3; r++) {
    pos.push(-1, r / 3, 0, 1, r / 3, 0);
    part.push(0, 0);
  }
  for (let r = 0; r < 3; r++) {
    const a = r * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  quad(1);
  quad(2);
  quad(3);
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("part", new BufferAttribute(new Float32Array(part), 1));
  g.setIndex(idx);
  return g;
}
