// The key light, and what stands between it and any place.
//
// The veil lets light through, less with every layer of itself in the way. So what is kept for it is how much veil
// lies in front of any depth along each ray of light, a deep shadow map (Lokovic and Veach 2000), in the form made
// for hair (deep opacity maps, Yuksel and Keyser 2008; from day 17's kelp):
//
//   front   how far along each ray the first cloth is;
//   layers  eight depths measured from that first cloth, thin at first and each about twice the one before, and at
//           each, all that the cloth in front of it keeps.
//
// It follows the camera, drawn each frame in three passes: one for the front, two that add up (a fold adds what it
// keeps to every layer behind it, and a share to the layer it is in, so that the whole is smooth in depth).
//
// The statues let nothing through and never move: each kind has a plain shadow map of its own, drawn once, and as
// the row repeats along x so does the map. The light is a big soft one, so the edge of a statue's shadow is as
// wide as the shadow is far from what casts it (percentage-closer soft shadows, Fernando 2005).
import { Fn, If, abs, clamp, cos, dot, exp, float, floor, fract, ivec2, mix, positionWorld, saturate, screenCoordinate, sin, step, textureLoad, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { BufferGeometry, Node, WebGPURenderer } from "three/webgpu";
import { AddEquation, Color, CustomBlending, DoubleSide, FloatType, Group, HalfFloatType, Matrix4, Mesh, NearestFilter, NoBlending, NodeMaterial, OneFactor, OrthographicCamera, RGBAFormat, RGFormat, RenderTarget, Scene, Vector3, Vector4 } from "three/webgpu";

type V3 = Node<"vec3">;
type N = Node<"float">;

// REACH: half the side of the square the veil's map covers; DEEP: half its depth
/** kinds: how many kinds of statue the row has */
export function createLight(o: { size?: number; reach?: number; deep?: number; solidSize?: number; solidReach?: number; period: number; kinds: number; taps?: number[] }) {
  const KINDS = o.kinds;
  // how many reads a soft shadow's edge takes: to find what casts it, then to see how much of the light is clear
  const [SEEK, FILL] = o.taps ?? [8, 16];
  const size = o.size ?? 2048, REACH = o.reach ?? 3.2, DEEP = o.deep ?? 6;
  const solidSize = o.solidSize ?? 1024, SOLID = o.solidReach ?? 1.6;
  const U = {
    dir: uniform(new Vector3(-0.45, 0.62, 0.64).normalize()), // towards the light
    centre: uniform(new Vector3(0, 1.4, 0)),
    across: uniform(new Matrix4()), // world to the veil's map
    takes: uniform(new Vector3(0.5, 0.56, 0.66)), // what one layer of veil keeps of red, green, blue
    // the layers: how far behind the first cloth each ends, and how thick it is; four and four
    nearEnds: uniform(new Vector4()),
    nearThick: uniform(new Vector4(1, 1, 1, 1)),
    farEnds: uniform(new Vector4()),
    farThick: uniform(new Vector4(1, 1, 1, 1)),
    blur: uniform(3.5), // texels: how far apart the reads of the veil's map are
    wide: uniform(0.09), // the light's size as the tangent of half the angle it fills: a statue's shadow softens by this
    period: uniform(o.period),
    solidAcross: Array.from({ length: o.kinds }, () => uniform(new Matrix4())),
    solidAt: Array.from({ length: o.kinds }, () => uniform(new Vector3())), // where each kind of statue stands (the middle of its map)
  };
  // the first layer is `first` thick, and they grow evenly (as a ratio) until the last ends at `last`
  const setLayers = (first: number, last = 2.4) => {
    const ratio = Math.pow(last / first, 1 / 7);
    const ends = Array.from({ length: 8 }, (_, k) => first * Math.pow(ratio, k));
    const thick = ends.map((e, k) => e - (k ? ends[k - 1] : 0));
    U.nearEnds.value.fromArray(ends, 0);
    U.nearThick.value.fromArray(thick, 0);
    U.farEnds.value.fromArray(ends, 4);
    U.farThick.value.fromArray(thick, 4);
  };
  setLayers(0.02);

  const camera = new OrthographicCamera(-REACH, REACH, REACH, -REACH, 0.05, DEEP * 2);
  const high = (p: V3) => dot(p.sub(U.centre), U.dir).add(DEEP).div(DEEP * 2); // 1 nearest the light; 0 is "nothing here"
  const target = (s: number, type: typeof FloatType | typeof HalfFloatType, format: typeof RGFormat | typeof RGBAFormat, depthBuffer: boolean) =>
    new RenderTarget(s, s, { type, format, depthBuffer, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
  const front = target(size, FloatType, RGFormat, true);
  const near = target(size, HalfFloatType, RGBAFormat, false);
  const far = target(size, HalfFloatType, RGBAFormat, false);
  const here = () => ivec2(screenCoordinate.xy);

  const frontScene = new Scene();
  frontScene.background = new Color(0, 0, 0);
  const nearScene = new Scene(), farScene = new Scene();
  /** A veil: `keeps` is what one crossing of it holds back (in units of `takes`). Returns its three meshes */
  const addVeil = (geometry: BufferGeometry, position: Node, keeps: N) => {
    const meshes: Mesh[] = [];
    const first = new NodeMaterial();
    first.side = DoubleSide;
    first.blending = NoBlending;
    first.positionNode = position;
    first.fragmentNode = vec4(high(positionWorld), 0, 0, 1);
    const firstMesh = new Mesh(geometry, first);
    firstMesh.frustumCulled = false;
    frontScene.add(firstMesh);
    meshes.push(firstMesh);
    for (const [scene, ends, thick] of [
      [nearScene, U.nearEnds, U.nearThick],
      [farScene, U.farEnds, U.farThick],
    ] as const) {
      const m = new NodeMaterial();
      m.side = DoubleSide;
      // every fold a ray meets is added, whatever is in front of it
      m.transparent = true;
      m.blending = CustomBlending;
      m.blendEquation = AddEquation;
      m.blendSrc = m.blendSrcAlpha = OneFactor;
      m.blendDst = m.blendDstAlpha = OneFactor;
      m.depthTest = false;
      m.depthWrite = false;
      m.positionNode = position;
      m.fragmentNode = Fn(() => {
        const behind = textureLoad(front.texture, here())
          .r.sub(high(positionWorld))
          .mul(DEEP * 2)
          .max(0);
        // all of it to the layers that end behind it, a share to the one it is in, none to those in front
        return saturate(ends.sub(behind).div(thick)).mul(keeps);
      })();
      const mesh = new Mesh(geometry, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
      meshes.push(mesh);
    }
    return meshes;
  };

  // ---- the statues' own maps
  const solids = Array.from({ length: KINDS }, () => {
    const map = target(solidSize, FloatType, RGFormat, true);
    const scene = new Scene();
    scene.background = new Color(0, 0, 0);
    const cam = new OrthographicCamera(-SOLID, SOLID, SOLID, -SOLID, 0.05, 12);
    const holder = new Group();
    scene.add(holder);
    return { map, scene, cam, holder, drawn: false };
  });
  // metres towards the light from the statue's middle, moved up so that 0 can mean "nothing"
  const solidHigh = (s: number, p: V3) => dot(p.sub(U.solidAt[s]), U.dir).add(6);
  /** A statue of kind s, standing where it stands in the row's first period (the mesh is the caller's to place) */
  const addSolid = (s: number, geometry: BufferGeometry) => {
    const m = new NodeMaterial();
    m.side = DoubleSide;
    m.blending = NoBlending;
    m.fragmentNode = vec4(solidHigh(s, positionWorld), 0, 0, 1);
    const mesh = new Mesh(geometry, m);
    mesh.frustumCulled = false;
    solids[s].holder.add(mesh);
    solids[s].drawn = false;
    return mesh;
  };

  // a turn that differs from pixel to pixel (interleaved gradient noise): the reads of a soft shadow are few, and
  // turning their pattern trades its bands for grain
  const turnHere = () => fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))))).mul(6.2831853);
  const GOLDEN = 2.39996323;
  const disc = (k: number, n: number, turn: N) => {
    const r = Math.sqrt((k + 0.5) / n);
    const a = turn.add(k * GOLDEN);
    return vec2(cos(a), sin(a)).mul(r);
  };

  // 1 where no statue is between a place and the light, less in the soft edge of a shadow
  // `quick`: a handful of reads at a fixed spread, for the veil, whose own folds hide what that loses
  const clear = (p: V3, turn: N, quick = false) => {
    let lit: N = float(1);
    for (let s = 0; s < KINDS; s++) {
      // the nearest of this kind of statue: the row repeats
      const r = vec3(p.x.sub(U.period.mul(p.x.sub(U.solidAt[s].x).div(U.period).round())), p.y, p.z);
      const c = U.solidAcross[s].mul(vec4(r, 1));
      const pix = vec2(c.x.mul(0.5).add(0.5), c.y.mul(-0.5).add(0.5)).mul(solidSize);
      const q = solidHigh(s, r);
      const perM = solidSize / (2 * SOLID); // texels a metre
      const read = (at: Node<"vec2">) => textureLoad(solids[s].map.texture, ivec2(clamp(at, 0, solidSize - 1))).r;
      const one = Fn(() => {
        const result = float(1).toVar();
        // (outside the statue's map nothing of it is in the way, and nothing is read)
        If(abs(c.x).max(abs(c.y)).lessThan(0.99), () => {
          if (quick) {
            const open = float(0).toVar();
            for (let k = 0; k < 5; k++) open.addAssign(step(read(pix.add(disc(k, 5, turn).mul(0.035 * perM))).sub(q), 0.02));
            result.assign(open.div(5));
          } else {
            // how far towards the light the things in the way are, on average
            const sum = float(0).toVar(), n = float(0).toVar();
            const search = float(0.14 * perM); // texels: wide enough to find what casts the softest edge
            for (let k = 0; k < SEEK; k++) {
              const d = read(pix.add(disc(k, SEEK, turn).mul(search))).sub(q);
              const hit = step(0.012, d);
              sum.addAssign(d.mul(hit));
              n.addAssign(hit);
            }
            If(n.greaterThan(0.5), () => {
              const radius = sum.div(n).mul(U.wide).mul(perM).clamp(1.2, 60);
              const open = float(0).toVar();
              for (let k = 0; k < FILL; k++) {
                const d = read(pix.add(disc(k, FILL, turn.add(1.7)).mul(radius))).sub(q);
                open.addAssign(step(d, float(0.012).add(radius.div(perM).mul(0.35))));
              }
              result.assign(open.div(FILL));
            });
          }
        });
        return result;
      })();
      lit = lit.mul(one);
    }
    return lit;
  };

  const spot = (p: V3) => {
    const c = U.across.mul(vec4(p, 1));
    const flat = vec2(c.x.mul(0.5).add(0.5), c.y.mul(-0.5).add(0.5));
    const inside = step(abs(flat.x.sub(0.5)).max(abs(flat.y.sub(0.5))), 0.498);
    return { pix: flat.mul(size).sub(0.5), q: high(p), inside };
  };
  // how much veil is in front of a place, by one texel of the map. `own`: what the cloth asking keeps itself,
  // which the map has put partly in front of it (it cannot know better within a layer) and is taken off again
  const veilAt = (at: Node<"ivec2">, q: N, own?: N) => {
    const behind = textureLoad(front.texture, at)
      .r.sub(q)
      .mul(DEEP * 2)
      .max(0);
    const a = textureLoad(near.texture, at), b = textureLoad(far.texture, at);
    // how far through each layer the place is: 0 before it, 1 past it
    const wa = saturate(behind.sub(U.nearEnds.sub(U.nearThick)).div(U.nearThick)), wb = saturate(behind.sub(U.farEnds.sub(U.farThick)).div(U.farThick));
    const all = dot(a.sub(vec4(0, a.xyz)), wa).add(dot(b.sub(vec4(a.w, b.xyz)), wb));
    if (!own) return all;
    return all.sub(own.mul(dot(wa, wa.oneMinus()).add(dot(wb, wb.oneMinus())))).max(0);
  };
  // light left at a place after the veil, of the key's: `taps` reads spread over a small disc
  const through = (p: V3, turn: N, own?: N, taps = 5) => {
    const { pix, q, inside } = spot(p);
    let sum: V3 = vec3(0);
    for (let k = 0; k < taps; k++) {
      const at = ivec2(clamp(floor(pix.add(0.5).add(disc(k, taps, turn).mul(U.blur))), 0, size - 1));
      sum = sum.add(exp(U.takes.mul(veilAt(at, q, own)).negate()));
    }
    return mix(vec3(1), sum.div(taps), inside);
  };

  // the same two, at one read each and only where there is something to read: for the air itself, where nothing
  // is sharp, and which asks at every step of every line of sight
  const throughAir = (p: V3): N =>
    Fn(() => {
      const { pix, q, inside } = spot(p);
      const left = float(1).toVar();
      If(inside.greaterThan(0.5), () => {
        const at = ivec2(clamp(floor(pix.add(0.5)), 0, size - 1));
        // (most of the map has no veil in it: its front says so in one read)
        If(textureLoad(front.texture, at).r.greaterThan(q), () => {
          left.assign(exp(dot(U.takes, vec3(1 / 3)).mul(veilAt(at, q)).negate()));
        });
      });
      return left;
    })();
  const clearAir = (p: V3): N =>
    Fn(() => {
      const lit = float(1).toVar();
      for (let s = 0; s < KINDS; s++) {
        const r = vec3(p.x.sub(U.period.mul(p.x.sub(U.solidAt[s].x).div(U.period).round())), p.y, p.z);
        const c = U.solidAcross[s].mul(vec4(r, 1));
        If(abs(c.x).max(abs(c.y)).lessThan(0.99), () => {
          const pix = vec2(c.x.mul(0.5).add(0.5), c.y.mul(-0.5).add(0.5)).mul(solidSize);
          const d = textureLoad(solids[s].map.texture, ivec2(clamp(pix, 0, solidSize - 1))).r.sub(solidHigh(s, r));
          lit.mulAssign(step(d, 0.02));
        });
      }
      return lit;
    })();

  const aim = () => {
    const L = U.dir.value.normalize();
    // the map moves a whole texel at a time, so a still thing's shadow does not shimmer as the map follows the camera
    camera.position.copy(U.centre.value).addScaledVector(L, DEEP);
    camera.up.set(0, 1, 0);
    camera.lookAt(U.centre.value);
    camera.updateMatrixWorld();
  };

  const was = new Color();
  const render = (renderer: WebGPURenderer) => {
    const before = renderer.getRenderTarget();
    renderer.getClearColor(was);
    const wasAlpha = renderer.getClearAlpha();
    aim();
    for (let s = 0; s < KINDS; s++) {
      const so = solids[s];
      if (so.drawn || !so.holder.children.length) continue;
      const L = U.dir.value;
      so.cam.position.copy(U.solidAt[s].value).addScaledVector(L, 6);
      so.cam.up.set(0, 1, 0);
      so.cam.lookAt(U.solidAt[s].value);
      so.cam.updateMatrixWorld();
      renderer.setRenderTarget(so.map);
      renderer.render(so.scene, so.cam);
      U.solidAcross[s].value.multiplyMatrices(so.cam.projectionMatrix, so.cam.matrixWorldInverse);
      so.drawn = true;
    }
    renderer.setRenderTarget(front);
    renderer.render(frontScene, camera);
    // the adding passes must start from nothing in all four channels
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(near);
    renderer.render(nearScene, camera);
    renderer.setRenderTarget(far);
    renderer.render(farScene, camera);
    renderer.setClearColor(was, wasAlpha);
    renderer.setRenderTarget(before);
    // after the first render the camera's matrices are the renderer's kind
    U.across.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  };
  /** After the light or a statue moved: the statues' maps are drawn again */
  const redraw = () => solids.forEach((s) => (s.drawn = false));

  return { U, render, redraw, setLayers, through, clear, throughAir, clearAir, turnHere, addVeil, addSolid, front, near, far, solids };
}
export type Light = ReturnType<typeof createLight>;
