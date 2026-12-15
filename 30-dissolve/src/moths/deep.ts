// Light through a thing that is wings all the way in: the kelp's sun map (day 17, deep.ts), here for a moon (rays side
// by side) or a lamp (rays from a point).
//
// What is wanted is how much wing lies in front of any depth along each ray of light: a deep shadow map (Lokovic and
// Veach 2000), kept the way it is for hair (deep opacity maps, Yuksel and Keyser 2008):
//
//   front   how far along each ray the first thing is;
//   layers  eight depths measured from that first thing, thin at first and each about twice the one before, and at
//           each, all that the wings in front of it keep.
//
// Layers that start at her own surface can tell the moth on top from the one under it: the top one is lit, what is
// half a centimetre behind it is behind one wing, and the layers are coarse only deep inside, where nothing is sharp.
//
// Drawn in three passes: one for the front, two that add up (a wing adds what it keeps to every layer behind it, and
// a share to the layer it is in). What is added is one number, and the light left is a tint to the power of it, so
// that light that has come through wings is warmer as well as less.
import { Fn, abs, clamp, dot, exp, floor, ivec2, mix, positionWorld, saturate, screenCoordinate, step, textureLoad, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { BufferGeometry, Node, Side, WebGPURenderer } from "three/webgpu";
import {
  AddEquation,
  Color,
  CustomBlending,
  FloatType,
  HalfFloatType,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NodeMaterial,
  OneFactor,
  OrthographicCamera,
  PerspectiveCamera,
  RGBAFormat,
  RGFormat,
  RenderTarget,
  Scene,
  Vector3,
  Vector4,
} from "three/webgpu";

type V3 = Node<"vec3">;
type N = Node<"float">;
export function createDeep(parts: { geometry: BufferGeometry; keeps: N; side: Side; position?: Node; count?: number }[], size = 2048, point = false) {
  const U = {
    eye: uniform(new Vector3(0, 5, 0)), // where the light looks from
    fwd: uniform(new Vector3(0, -1, 0)), // and which way
    range: uniform(10), // how far it sees, m
    across: uniform(new Matrix4()), // world to the map
    takes: uniform(new Vector3(0.25, 0.5, 1)), // what one wing keeps of red, green, blue
    nearEnds: uniform(new Vector4()),
    nearThick: uniform(new Vector4(1, 1, 1, 1)),
    farEnds: uniform(new Vector4()),
    farThick: uniform(new Vector4(1, 1, 1, 1)),
  };
  // the first layer is `first` thick, and they grow evenly (as a ratio) until the last ends at `last`
  const setLayers = (first: number, last: number) => {
    const ratio = Math.pow(last / first, 1 / 7);
    const ends = Array.from({ length: 8 }, (_, k) => first * Math.pow(ratio, k));
    const thick = ends.map((e, k) => e - (k ? ends[k - 1] : 0));
    U.nearEnds.value.fromArray(ends, 0);
    U.nearThick.value.fromArray(thick, 0);
    U.farEnds.value.fromArray(ends, 4);
    U.farThick.value.fromArray(thick, 4);
  };
  setLayers(0.006, 1.2);

  const ortho = new OrthographicCamera(-1, 1, 1, -1, 0.05, 10);
  const persp = new PerspectiveCamera(60, 1, 0.05, 10);
  const camera = point ? persp : ortho;
  const high = (p: V3) => dot(p.sub(U.eye), U.fwd).div(U.range).oneMinus(); // 1 nearest the light; 0 is "nothing here"
  const target = (type: typeof FloatType | typeof HalfFloatType, format: typeof RGFormat | typeof RGBAFormat, depthBuffer: boolean) =>
    new RenderTarget(size, size, { type, format, depthBuffer, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
  const front = target(FloatType, RGFormat, true);
  const near = target(HalfFloatType, RGBAFormat, false);
  const far = target(HalfFloatType, RGBAFormat, false);
  const here = () => ivec2(screenCoordinate.xy);

  const frontScene = new Scene();
  frontScene.background = new Color(0, 0, 0);
  const nearScene = new Scene(),
    farScene = new Scene();
  const put = (scene: Scene, part: (typeof parts)[number], m: NodeMaterial) => {
    const mesh = new Mesh(part.geometry, m);
    if (part.count) (mesh as any).count = part.count;
    mesh.frustumCulled = false;
    scene.add(mesh);
  };
  for (const part of parts) {
    const first = new NodeMaterial();
    first.side = part.side;
    first.blending = NoBlending;
    if (part.position) first.positionNode = part.position;
    first.fragmentNode = vec4(high(positionWorld), 0, 0, 1);
    put(frontScene, part, first);
    for (const [scene, ends, thick] of [
      [nearScene, U.nearEnds, U.nearThick],
      [farScene, U.farEnds, U.farThick],
    ] as const) {
      const m = new NodeMaterial();
      m.side = part.side;
      // every wing a ray meets is added, whatever is in front of it
      m.transparent = true;
      m.blending = CustomBlending;
      m.blendEquation = AddEquation;
      m.blendSrc = m.blendSrcAlpha = OneFactor;
      m.blendDst = m.blendDstAlpha = OneFactor;
      m.depthTest = false;
      m.depthWrite = false;
      if (part.position) m.positionNode = part.position;
      m.fragmentNode = Fn(() => {
        const behind = textureLoad(front.texture, here()).r.sub(high(positionWorld)).mul(U.range).max(0);
        // all of it to the layers that end behind it, a share to the one it is in, none to those in front
        return saturate(ends.sub(behind).div(thick)).mul(part.keeps);
      })();
      put(scene, part, m);
    }
  }

  const spot = (p: V3) => {
    const c = U.across.mul(vec4(p, 1));
    const flat = vec2(c.x.div(c.w).mul(0.5).add(0.5), c.y.div(c.w).mul(-0.5).add(0.5));
    const inside = step(abs(flat.x.sub(0.5)).max(abs(flat.y.sub(0.5))), 0.498).mul(step(1e-4, c.w));
    return { pix: flat.mul(size).sub(0.5), q: high(p), inside };
  };
  // how much wing is in front of a place, by one texel of the map. `own`: what the thing asking keeps itself, which
  // the map has put partly in front of it (it cannot know better within a layer) and is taken off again
  const wingsAt = (at: Node<"ivec2">, q: N, own?: N) => {
    const behind = textureLoad(front.texture, at).r.sub(q).mul(U.range).max(0);
    const a = textureLoad(near.texture, at),
      b = textureLoad(far.texture, at);
    // how far through each layer the place is: 0 before it, 1 past it
    const wa = saturate(behind.sub(U.nearEnds.sub(U.nearThick)).div(U.nearThick)),
      wb = saturate(behind.sub(U.farEnds.sub(U.farThick)).div(U.farThick));
    const all = dot(a.sub(vec4(0, a.xyz)), wa).add(dot(b.sub(vec4(a.w, b.xyz)), wb));
    if (!own) return all;
    return all.sub(own.mul(dot(wa, wa.oneMinus()).add(dot(wb, wb.oneMinus())))).max(0);
  };
  // light left at a place, of the light's
  const through = (p: V3, own?: N) => {
    const { pix, q, inside } = spot(p);
    const i0 = floor(pix).toVar();
    const f = pix.sub(i0).toVar();
    const tap = (dx: number, dy: number) => {
      const at = ivec2(clamp(i0.add(vec2(dx, dy)), 0, size - 1));
      return exp(U.takes.mul(wingsAt(at, q, own)).negate());
    };
    const left = mix(mix(tap(0, 0), tap(1, 0), f.x), mix(tap(0, 1), tap(1, 1), f.x), f.y);
    return mix(vec3(1), left, inside);
  };

  // a moon: rays along -dir, a square `reach` to a side about `centre`, `deep` either way of it
  const aimMoon = (dir: Vector3, centre: Vector3, reach: number, deep: number) => {
    ortho.left = ortho.bottom = -reach;
    ortho.right = ortho.top = reach;
    ortho.far = deep * 2 + 0.05;
    ortho.updateProjectionMatrix();
    ortho.position.copy(centre).addScaledVector(dir, deep);
    ortho.up.set(0, 0, -1);
    ortho.lookAt(centre);
    ortho.updateMatrixWorld();
    U.eye.value.copy(ortho.position);
    U.fwd.value.copy(dir).negate();
    U.range.value = deep * 2;
  };
  // a lamp at `from`, looking at `at` and seeing `reach` to either side of it
  const aimLamp = (from: Vector3, at: Vector3, reach: number, beyond: number) => {
    const d = from.distanceTo(at);
    persp.fov = Math.min(115, (2 * Math.atan(reach / Math.max(d, 0.2)) * 180) / Math.PI);
    persp.near = 0.04;
    persp.far = d + beyond;
    persp.updateProjectionMatrix();
    persp.position.copy(from);
    persp.up.set(0, 1, 0);
    persp.lookAt(at);
    persp.updateMatrixWorld();
    U.eye.value.copy(from);
    U.fwd.value.copy(at).sub(from).normalize();
    U.range.value = d + beyond;
  };

  const was = new Color();
  const render = (renderer: WebGPURenderer) => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(front);
    renderer.render(frontScene, camera);
    // the adding passes must start from nothing in all four channels
    renderer.getClearColor(was);
    const wasAlpha = renderer.getClearAlpha();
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

  return { U, aimMoon, aimLamp, render, setLayers, through, front, near, far };
}
