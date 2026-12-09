import { Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace, TextureLoader } from "three/webgpu";
import { Fn, cameraPosition, max, mix, normalize, positionWorld, smoothstep, texture, uv, vec3, vec4 } from "three/tsl";
import { skyColor } from "./sky";
import type { N } from "./globals";

/**
 * The floating island + castle as a matte painting. It hangs ~2 km ahead and the camera
 * travels a few metres sideways at most, so the view angle changes by < 0.5° over the loop:
 * a painted card is indistinguishable from geometry, and keeps every brush stroke of the art.
 *
 * Painting: Meshy image-to-image from our concept, cut out + despilled (public/assets).
 */
const ASPECT = 1102 / 1488; // matte height / width
export const MATTE_W = 860; // metres across the rim tips
/** where the grassy rim sits in the image, from the top (0..1): the card's pivot */
const RIM_V = 0.42;

export function createIslandMatte() {
  const tex = new TextureLoader().load("./castle/island_matte.webp");
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;

  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  mat.fog = false;
  mat.alphaTest = 0.02;
  mat.colorNode = Fn(() => {
    const t = texture(tex, uv()) as N;
    const c = t.rgb.toVar();
    // aerial perspective: a breath of sky + warm summer haze, a little more towards the tip
    const dir = normalize(positionWorld.sub(cameraPosition));
    const sky = skyColor(vec3(dir.x, max(dir.y, 0.02), dir.z));
    const haze = mix(sky, vec3(0.98, 0.9, 0.72), 0.25);
    c.assign(mix(c, haze, mix(0.1, 0.2, smoothstep(0.55, 0.0, uv().y))));
    return vec4(c, t.a);
  })();

  const h = MATTE_W * ASPECT;
  const geo = new PlaneGeometry(MATTE_W, h);
  geo.translate(0, h * (0.5 - RIM_V), 0); // origin on the rim line
  const card = new Mesh(geo, mat);
  card.frustumCulled = false;
  card.renderOrder = -6; // before the clouds (−5): clouds in front overlap it, those behind are depth-hidden
  card.name = "islandMatte";

  const g = new Group();
  g.name = "floatingIsland";
  g.add(card);
  return g;
}
