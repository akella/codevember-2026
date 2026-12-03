// The sun's light in the air, for the shafts and the motes (canopy.html): what the leaves and bark leave of the sun at
// a place, held in a small 3D texture in the sun's own frame (across its view and along its rays) and read with one
// filtered tap. The march looked up the sun's maps themselves at every step: four texels of 4096² maps (the leaves'
// deep opacity layers and the bark's depth), scattered, at a centimetre's detail the air cannot show (a pixel of
// the half-size air is some 15 cm wide where the shafts are). Baked once, from the maps, each texel the mean of a 4×4
// spread of looks over its own footprint (so it is the light those places get on average, not one of them).
import { Fn, abs, dot, float, instanceIndex, int, ivec3, max, mix, step, storageTexture3D, texture3D, textureStore, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { LinearFilter, Matrix4, Storage3DTexture, Vector3 } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";

type V3 = Node<"vec3">;
type SunView = { across: { value: Matrix4 } & Node<"mat4">; at: { value: Vector3 } & V3; deep: number };

export type AirLightOptions = {
  view: SunView; // the sun's view the maps are drawn in (leafMap.view)
  dir: V3; // towards the sun
  light: (p: V3) => V3; // what reaches a place, from the maps
  open?: (p: V3) => Node<"float">; // and how open it is to the sky (in the alpha: for surfaces seen close, as trunks)
  outside: number; // what reaches a place outside the maps
  size?: number; // texels across (the maps' 68 m: 512 is 13 cm)
  layers?: number; // along the sun's rays (its 90 m: 48 is 1.9 m)
};

export function createAirLight(o: AirLightOptions) {
  const size = o.size ?? 512,
    layers = o.layers ?? 48;
  const tex = new Storage3DTexture(size, size, layers);
  tex.generateMipmaps = false;
  tex.minFilter = tex.magFilter = LinearFilter;
  const { across, at, deep } = o.view;
  const back = uniform(new Matrix4()); // from the sun's clip space to the world
  const layer = uniform(0, "int");

  // ---- baking: one layer a dispatch, each texel the mean of 4×4 looks spread over it (and over its depth)
  const SUB = 4;
  const bake = Fn(() => {
    const i = int(instanceIndex);
    const x = i.mod(size),
      y = i.div(size);
    const sum = vec3(0).toVar(),
      sumOpen = float(0).toVar();
    for (let sy = 0; sy < SUB; sy++)
      for (let sx = 0; sx < SUB; sx++) {
        // (a rotated grid, and each look at its own depth in the layer)
        const fx = (sx + 0.5) / SUB,
          fy = (sy + 0.5) / SUB,
          fz = ((sx * 3 + sy * 5) % (SUB * SUB)) / (SUB * SUB) + 0.5 / (SUB * SUB);
        const u = float(x).add(fx).div(size),
          v = float(y).add(fy).div(size),
          w = float(layer).add(fz).div(layers);
        const p0 = back.mul(vec4(u.mul(2).sub(1), v.mul(2).sub(1).negate(), 0, 1)).xyz;
        const p = p0.add(o.dir.mul(w.mul(deep * 2).sub(deep).sub(dot(p0.sub(at), o.dir))));
        sum.addAssign(o.light(p));
        if (o.open) sumOpen.addAssign(o.open(p));
      }
    textureStore(storageTexture3D(tex), ivec3(x, y, layer), vec4(sum.div(SUB * SUB), o.open ? sumOpen.div(SUB * SUB) : float(1))).toWriteOnly();
  })().compute(size * size, [64]);

  const where = (p: V3) => {
    const c = across.mul(vec4(p, 1));
    const uvw = vec3(c.x.mul(0.5).add(0.5), c.y.mul(-0.5).add(0.5), dot(p.sub(at), o.dir).add(deep).div(deep * 2));
    const inside = step(max(abs(uvw.x.sub(0.5)), max(abs(uvw.y.sub(0.5)), abs(uvw.z.sub(0.5)))), 0.498);
    return { uvw, inside };
  };
  /** what reaches a place of the sun: one filtered tap */
  const lightAt = (p: V3) => {
    const { uvw, inside } = where(p);
    return mix(vec3(o.outside), texture3D(tex, uvw).rgb, inside) as V3;
  };
  /** how open a place is to the sky, smoothly (the mean over 13 cm): one filtered tap */
  const openAt = (p: V3) => {
    const { uvw, inside } = where(p);
    return mix(float(1), texture3D(tex, uvw).a, inside) as Node<"float">;
  };

  /** again from the maps (they must be drawn): when the sun or the leaves for the air change */
  const render = (renderer: WebGPURenderer, from = 0, to = layers) => {
    back.value.copy(across.value).invert();
    for (let k = from; k < Math.min(to, layers); k++) {
      layer.value = k;
      renderer.compute(bake);
    }
  };
  return { lightAt, openAt, render, texture: tex, layers };
}
