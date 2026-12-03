// The sun's light through the thicket, after 17-kelp/src/deep.ts.
//
// Leaves go into a deep opacity map: one pass for how far along each sun ray the first leaf is, then two additive
// passes that put every leaf into eight layers measured back from that first one (thin at first, each about twice
// the one before). What reaches a place is exp(-takes * leaves in front of it), coloured, so light that has gone
// through two leaves is a deeper green than light through one.
//
// Opaque things (bark, the nest) cannot go in those layers: a leaf just in front of a branch would be as dark as
// its far side. They have plain depth maps instead: a wide one for the bark and a tight one about the nest alone,
// a fifth of a millimetre a texel, so that every twig casts its own shadow into the cup.
import { Fn, If, abs, clamp, dot, exp, float, floor, ivec2, mix, positionWorld, saturate, screenCoordinate, step, texture, textureLoad, uniform, uv, vec2, vec3, vec4, Discard } from "three/tsl";
import type { Node, PixelFormat, Side, WebGPURenderer } from "three/webgpu";
import { AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, FloatType, HalfFloatType, Matrix4, Mesh, NearestFilter, NoBlending, NodeMaterial, OneFactor, OrthographicCamera, QuadMesh, RGBAFormat, RGFormat, RedFormat, RenderTarget, Scene, Vector3, Vector4 } from "three/webgpu";
import { loadBin } from "./data.ts";

type V3 = Node<"vec3">;
type F = Node<"float">;
export type Part = {
  geometry: BufferGeometry;
  side: Side;
  position?: Node; // a vertex position node (instanced strands, the turned core)
  cut?: () => Node<"bool">; // fragment: true where this part is not (alpha, carved away)
  keeps?: F; // leaves only: how much of the light one of them keeps (times `takes`)
  count?: number; // instances
};

/** a part with what a light needs to know of it: where its surface is, which way it faces, what it lets through */
export type Surface = Part & {
  normal: () => V3;
  at?: () => V3; // the surface, where it is not the fragment itself (a round strand under its flat quad)
  rough: number;
  back: () => F; // the share of its light that comes through from behind (0 opaque)
};

export const mesh = (part: Part, m: NodeMaterial) => {
  m.side = part.side;
  if (part.position) m.positionNode = part.position;
  const me = new Mesh(part.geometry, m);
  me.frustumCulled = false;
  if (part.count !== undefined) me.count = part.count;
  return me;
};
const target = (size: number, type: typeof FloatType | typeof HalfFloatType, format: PixelFormat, depthBuffer: boolean) =>
  new RenderTarget(size, size, { type, format, depthBuffer, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });

/** an orthographic view from the sun over a box: `reach` half its side, `deep` half its depth */
function sunView(dir: Node<"vec3"> & { value: Vector3 }, centre: Vector3, reach: number, deep: number) {
  const camera = new OrthographicCamera(-reach, reach, reach, -reach, 0.01, deep * 2);
  const across = uniform(new Matrix4());
  const at = uniform(centre.clone());
  const high = (p: V3) => dot(p.sub(at), dir).add(deep).div(deep * 2); // 1 nearest the sun; 0 is nothing
  const aim = () => {
    const L = dir.value.clone().normalize();
    camera.position.copy(at.value).addScaledVector(L, deep);
    camera.up.set(0, 0, 1);
    if (Math.abs(L.z) > 0.99) camera.up.set(0, 1, 0);
    camera.lookAt(at.value);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    across.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  };
  const spot = (p: V3, size: number) => {
    const c = across.mul(vec4(p, 1));
    const flat = vec2(c.x.mul(0.5).add(0.5), c.y.mul(-0.5).add(0.5));
    const inside = step(abs(flat.x.sub(0.5)).max(abs(flat.y.sub(0.5))), 0.498);
    return { pix: flat.mul(size).sub(0.5), q: high(p), inside };
  };
  return { camera, across, at, high, aim, spot, deep };
}

/** a plain depth map from the sun: 1 where nothing in `parts` is between a place and the sun */
export function createSolidMap(dir: Node<"vec3"> & { value: Vector3 }, parts: Part[], centre: Vector3, reach: number, deep: number, size = 2048, bias = 0.0004, wide = true) {
  const view = sunView(dir, centre, reach, deep);
  const map = target(size, FloatType, RedFormat, true);
  const scene = new Scene();
  scene.background = new Color(0, 0, 0);
  for (const part of parts) {
    const m = new NodeMaterial();
    m.blending = NoBlending;
    m.fragmentNode = Fn(() => {
      if (part.cut) If(part.cut(), () => Discard());
      return vec4(view.high(positionWorld), 0, 0, 1);
    })();
    scene.add(mesh(part, m));
  }
  const b = bias / (deep * 2);
  // `wide`: a tent over 4x4 depth tests (a 3 texel filter); otherwise one bilinear of four
  const lit = (p: V3) => {
    if (!wide) {
      const { pix, q, inside } = view.spot(p, size);
      const i0 = floor(pix).toVar();
      const f = pix.sub(i0).toVar();
      const tap = (dx: number, dy: number) => step(textureLoad(map.texture, ivec2(clamp(i0.add(vec2(dx, dy)), 0, size - 1))).r.sub(q), b);
      return mix(float(1), mix(mix(tap(0, 0), tap(1, 0), f.x), mix(tap(0, 1), tap(1, 1), f.x), f.y), inside);
    }
    const { pix, q, inside } = view.spot(p, size);
    const i0 = floor(pix).toVar();
    const f = pix.sub(i0).toVar();
    const tap = (dx: number, dy: number) => step(textureLoad(map.texture, ivec2(clamp(i0.add(vec2(dx, dy)), 0, size - 1))).r.sub(q), b);
    const row = (dy: number) => [-1, 0, 1, 2].map((dx) => tap(dx, dy));
    const rows = [-1, 0, 1, 2].map(row);
    // tent weights over 4x4 make a smooth 3-texel filter
    const wx = [f.x.oneMinus(), float(1), float(1), f.x];
    const wy = [f.y.oneMinus(), float(1), float(1), f.y];
    let s: F = float(0);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) s = s.add(rows[y][x].mul(wx[x]).mul(wy[y]));
    return mix(float(1), s.div(9), inside);
  };
  /** one texel, no filter: for many samples a pixel (light shafts in the air) */
  const one = (p: V3) => {
    const { pix, q, inside } = view.spot(p, size);
    return mix(float(1), step(textureLoad(map.texture, ivec2(clamp(floor(pix.add(0.5)), 0, size - 1))).r.sub(q), b), inside);
  };
  const render = (renderer: WebGPURenderer) => {
    view.aim();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(map);
    renderer.render(scene, view.camera);
    renderer.setRenderTarget(before);
    view.aim();
  };
  return { lit, one, render, map, view };
}

/** the deep opacity map for the leaves */
export function createLeafMap(dir: Node<"vec3"> & { value: Vector3 }, parts: Part[], centre: Vector3, reach: number, deep: number, size = 2048) {
  const R = reach;
  const view = sunView(dir, centre, reach, deep);
  const takes = uniform(new Vector3(1.8, 1.1, 3.0)); // what one leaf keeps of red, green, blue: -ln(0.75 * translucent colour)
  const nearEnds = uniform(new Vector4()),
    nearThick = uniform(new Vector4(1, 1, 1, 1)),
    farEnds = uniform(new Vector4()),
    farThick = uniform(new Vector4(1, 1, 1, 1));
  const setLayers = (first: number, last: number) => {
    const ratio = Math.pow(last / first, 1 / 7);
    const ends = Array.from({ length: 8 }, (_, k) => first * Math.pow(ratio, k));
    const thick = ends.map((e, k) => e - (k ? ends[k - 1] : 0));
    nearEnds.value.fromArray(ends, 0);
    nearThick.value.fromArray(thick, 0);
    farEnds.value.fromArray(ends, 4);
    farThick.value.fromArray(thick, 4);
  };
  setLayers(0.008, 1.6);

  const front = target(size, FloatType, RGFormat, true);
  const near = target(size, HalfFloatType, RGBAFormat, false);
  const far = target(size, HalfFloatType, RGBAFormat, false);
  const here = () => ivec2(screenCoordinate.xy);
  const frontScene = new Scene();
  frontScene.background = new Color(0, 0, 0);
  const nearScene = new Scene(),
    farScene = new Scene();
  for (const part of parts) {
    const first = new NodeMaterial();
    first.blending = NoBlending;
    first.fragmentNode = Fn(() => {
      if (part.cut) If(part.cut(), () => Discard());
      return vec4(view.high(positionWorld), 0, 0, 1);
    })();
    frontScene.add(mesh(part, first));
    for (const [scene, ends, thick] of [
      [nearScene, nearEnds, nearThick],
      [farScene, farEnds, farThick],
    ] as const) {
      const m = new NodeMaterial();
      m.transparent = true;
      m.blending = CustomBlending;
      m.blendEquation = AddEquation;
      m.blendSrc = m.blendSrcAlpha = OneFactor;
      m.blendDst = m.blendDstAlpha = OneFactor;
      m.depthTest = false;
      m.depthWrite = false;
      m.fragmentNode = Fn(() => {
        if (part.cut) If(part.cut(), () => Discard());
        const behind = textureLoad(front.texture, here())
          .r.sub(view.high(positionWorld))
          .mul(deep * 2)
          .max(0);
        return saturate(ends.sub(behind).div(thick)).mul(part.keeps ?? 1);
      })();
      scene.add(mesh(part, m));
    }
  }

  // leaves in front of a place, by one texel; `own`: what the asker keeps itself, which the layers put partly in
  // front of it, taken off again
  const bias = uniform(0.004); // a leaf edge-on to the sun is not behind itself within this
  const leavesAt = (at: Node<"ivec2">, q: F, own?: F) => {
    const behind = textureLoad(front.texture, at)
      .r.sub(q)
      .mul(deep * 2)
      .sub(bias)
      .max(0);
    const a = textureLoad(near.texture, at),
      b = textureLoad(far.texture, at);
    const wa = saturate(behind.sub(nearEnds.sub(nearThick)).div(nearThick)),
      wb = saturate(behind.sub(farEnds.sub(farThick)).div(farThick));
    const all = dot(a.sub(vec4(0, a.xyz)), wa).add(dot(b.sub(vec4(a.w, b.xyz)), wb));
    if (!own) return all;
    return all.sub(own.mul(dot(wa, wa.oneMinus()).add(dot(wb, wb.oneMinus())))).max(0);
  };
  const through = (p: V3, own?: F) => {
    const { pix, q, inside } = view.spot(p, size);
    const i0 = floor(pix).toVar();
    const f = pix.sub(i0).toVar();
    const tap = (dx: number, dy: number) => {
      const at = ivec2(clamp(i0.add(vec2(dx, dy)), 0, size - 1));
      return exp(takes.mul(leavesAt(at, q, own)).negate());
    };
    const left = mix(mix(tap(0, 0), tap(1, 0), f.x), mix(tap(0, 1), tap(1, 1), f.x), f.y);
    return mix(vec3(1), left, inside);
  };

  /** one texel, no filter: for many samples a pixel (light shafts in the air) */
  const one = (p: V3, outside: F | number = 1, darker: F | number = 1) => {
    const { pix, q, inside } = view.spot(p, size);
    const at = ivec2(clamp(floor(pix.add(0.5)), 0, size - 1));
    return mix(vec3(typeof outside === "number" ? float(outside) : outside), exp(takes.mul(darker).mul(leavesAt(at, q)).negate()), inside);
  };

  // how open a place is: what the leaves leave of the sun, averaged over a ring `radius` metres across the sun's
  // view (a place deep in the bush is behind leaves whichever way it looks)
  const around = (p: V3, radius: number, own?: F) => {
    const { pix, q, inside } = view.spot(p, size);
    const r = (radius / (2 * R)) * size;
    let sum: Node<"vec3"> = vec3(0);
    const N = 4;
    for (let k = 0; k <= N; k++) {
      const o = k === N ? [0, 0] : [Math.cos((k / N) * 6.2832) * r, Math.sin((k / N) * 6.2832) * r];
      const at = ivec2(clamp(floor(pix.add(vec2(o[0], o[1]).add(0.5))), 0, size - 1));
      sum = sum.add(exp(takes.mul(leavesAt(at, q, own)).negate()));
    }
    return mix(vec3(1), sum.div(N + 1), inside);
  };

  const was = new Color();
  const render = (renderer: WebGPURenderer) => {
    view.aim();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(front);
    renderer.render(frontScene, view.camera);
    renderer.getClearColor(was);
    const wasAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(near);
    renderer.render(nearScene, view.camera);
    renderer.setRenderTarget(far);
    renderer.render(farScene, view.camera);
    renderer.setClearColor(was, wasAlpha);
    renderer.setRenderTarget(before);
    view.aim();
  };
  return { through, one, around, render, takes, bias, setLayers, view, front, near, far };
}

/**
 * What stands in the sun's way behind the near hazel (the thicket and saplings of the far panorama): seen only as
 * shade. Far shadows under a 2.5 degree sun are soft (a penumbra of 4 cm a metre), so leaves count as whole cards at
 * the light their gaps let by, summed along each sun ray, and the sum is blurred by the penumbra. A place nearer the
 * sun than the nearest caster on its ray is not shaded by it.
 */
export function createCasterMap(dir: Node<"vec3"> & { value: Vector3 }, parts: { geometry: BufferGeometry; keeps: number }[], centre: Vector3, reach: number, size = 1024, blur = 0.04) {
  const deep = 9;
  const view = sunView(dir, centre, reach, deep);
  const lin = (format: PixelFormat) => target(size, HalfFloatType, format, false);
  const nearest = target(size, FloatType, RedFormat, true);
  const count = lin(RedFormat),
    tmp = lin(RedFormat),
    soft = lin(RedFormat);
  const frontScene = new Scene(),
    sumScene = new Scene();
  frontScene.background = new Color(0, 0, 0);
  for (const part of parts) {
    const f = new NodeMaterial();
    f.side = DoubleSide;
    f.blending = NoBlending;
    f.fragmentNode = vec4(view.high(positionWorld), 0, 0, 1);
    frontScene.add(mesh({ geometry: part.geometry, side: DoubleSide }, f));
    const m = new NodeMaterial();
    m.side = DoubleSide;
    m.transparent = true;
    m.blending = CustomBlending;
    m.blendEquation = AddEquation;
    m.blendSrc = m.blendSrcAlpha = OneFactor;
    m.blendDst = m.blendDstAlpha = OneFactor;
    m.depthTest = false;
    m.depthWrite = false;
    m.fragmentNode = vec4(part.keeps, 0, 0, 1);
    sumScene.add(mesh({ geometry: part.geometry, side: DoubleSide }, m));
  }
  // a separable blur, 13 taps each way, in texels (row 0 is the top, as the passes draw it)
  const r = (blur / (2 * reach)) * size;
  const pass1 = (src: RenderTarget, dx: number, dy: number) => {
    const m = new NodeMaterial();
    m.fragmentNode = Fn(() => {
      const here = ivec2(screenCoordinate.xy);
      let s: F = float(0);
      let w = 0;
      for (let k = -6; k <= 6; k++) {
        const g = Math.exp(-((k / 6) * (k / 6)) * 2);
        const o = Math.round((k * r) / 6);
        s = s.add(textureLoad(src.texture, clamp(here.add(ivec2(dx * o, dy * o)) as unknown as Node<"vec2">, 0, size - 1) as unknown as Node<"ivec2">).r.mul(g));
        w += g;
      }
      return vec4(s.div(w), 0, 0, 1);
    })();
    return new QuadMesh(m);
  };
  const blurX = pass1(count, 1, 0),
    blurY = pass1(tmp, 0, 1);
  const shade = (p: V3, takes: Node<"vec3">) => {
    const { pix, q, inside } = view.spot(p, size);
    const i0 = floor(pix).toVar();
    const f = pix.sub(i0).toVar();
    const at = (dx: number, dy: number) => ivec2(clamp(i0.add(vec2(dx, dy)), 0, size - 1));
    const first = textureLoad(nearest.texture, at(0, 0)).r;
    // only what is between here and the sun (soft over 30 cm)
    const behind = saturate(first.sub(q).mul(deep * 2).div(0.3));
    const t = (dx: number, dy: number) => textureLoad(soft.texture, at(dx, dy)).r;
    const n = mix(mix(t(0, 0), t(1, 0), f.x), mix(t(0, 1), t(1, 1), f.x), f.y).mul(behind);
    return mix(vec3(1), exp(takes.mul(n).negate()), inside);
  };
  const was = new Color();
  const render = (renderer: WebGPURenderer) => {
    view.aim();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(nearest);
    renderer.render(frontScene, view.camera);
    renderer.getClearColor(was);
    const wasAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(count);
    renderer.render(sumScene, view.camera);
    renderer.setRenderTarget(tmp);
    blurX.render(renderer);
    renderer.setRenderTarget(soft);
    blurY.render(renderer);
    renderer.setClearColor(was, wasAlpha);
    renderer.setRenderTarget(before);
    view.aim();
  };
  return { shade, render };
}

export async function loadCasters(url: string) {
  const { head, arrays } = await loadBin<{ lo: number[]; hi: number[]; leaf: number; bark: number }>(url);
  const geo = (q: Int16Array) => {
    const p = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) {
      const c = i % 3;
      p[i] = head.lo[c] + ((q[i] + 32768) / 65535) * (head.hi[c] - head.lo[c]);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(p, 3));
    return g;
  };
  return { leaf: geo(arrays.leaf as Int16Array), bark: geo(arrays.bark as Int16Array) };
}
