import { LightingModel, MeshLambertNodeMaterial } from "three/webgpu";
import {
  diffuseColor,
  float,
  normalView,
  positionPrevious,
  positionViewDirection,
  Fn,
  mix,
  smoothstep,
  vec3,
} from "three/tsl";
import type { N } from "./globals";

export type StylizedOptions = {
  wrap?: number; // wrap lighting: 0 = lambert, 1 = half-lambert
  translucency?: number; // light passing through thin surfaces (grass, cloth)
  translucencyPower?: number;
  ambient?: number; // multiplier for sky/ground hemisphere irradiance
  shadow?: N | null; // extra (analytic) shadow term multiplied into direct light
  ambientSaturation?: number; // <1 greys the sky fill (stone in shade stays stone-coloured)
  specular?: number; // strength of a crisp, stepped (anime) highlight: painted steel, leather
  shininess?: number;
};

/**
 * Painterly lighting model: wrapped diffuse + view-dependent translucency.
 * `lightColor` arrives already attenuated by the shadow map, so the
 * translucency glow is correctly shadowed too.
 */
class StylizedLightingModel extends LightingModel {
  o: Required<StylizedOptions>;
  constructor(o: Required<StylizedOptions>) {
    super();
    this.o = o;
  }

  direct({ lightDirection, lightColor: lc, reflectedLight }: N) {
    const lightColor = this.o.shadow ? lc.mul(this.o.shadow) : lc;
    const w = float(this.o.wrap);
    const ndl = normalView.dot(lightDirection);
    const diff = ndl.add(w).div(w.add(1)).clamp();
    reflectedLight.directDiffuse.addAssign(lightColor.mul(diffuseColor.rgb).mul(diff));
    if (this.o.specular > 0) {
      const hv = lightDirection.add(positionViewDirection).normalize();
      const sp = normalView.dot(hv).max(0).pow(this.o.shininess);
      const step = smoothstep(0.35, 0.5, sp).mul(0.75).add(sp.mul(0.25)); // hard-edged, with a soft tail
      reflectedLight.directSpecular.addAssign(lightColor.mul(step).mul(this.o.specular).mul(ndl.greaterThan(0).select(float(1), float(0))));
    }

    if (this.o.translucency > 0) {
      const back = positionViewDirection
        .dot(lightDirection.negate())
        .clamp()
        .pow(this.o.translucencyPower);
      // thin surfaces lit from behind glow, and a little bit always (scatter)
      const t = back.mul(0.85).add(0.15).mul(this.o.translucency);
      reflectedLight.directDiffuse.addAssign(lightColor.mul(diffuseColor.rgb).mul(t));
    }
  }

  indirect(builder: N) {
    const { irradiance, reflectedLight } = builder.context;
    const irr =
      this.o.ambientSaturation === 1
        ? irradiance
        : mix(vec3(irradiance.dot(vec3(0.2126, 0.7152, 0.0722))), irradiance, this.o.ambientSaturation);
    reflectedLight.indirectDiffuse.addAssign(irr.mul(diffuseColor.rgb).mul(this.o.ambient));
  }
}

export class StylizedMaterial extends MeshLambertNodeMaterial {
  stylized: Required<StylizedOptions>;
  constructor(opts: StylizedOptions = {}, params: Record<string, unknown> = {}) {
    super(params);
    this.stylized = {
      wrap: opts.wrap ?? 0.15,
      translucency: opts.translucency ?? 0,
      translucencyPower: opts.translucencyPower ?? 3,
      ambient: opts.ambient ?? 1,
      shadow: opts.shadow ?? null,
      ambientSaturation: opts.ambientSaturation ?? 1,
      specular: opts.specular ?? 0,
      shininess: opts.shininess ?? 32,
    };
  }
  setupLightingModel() {
    return new StylizedLightingModel(this.stylized) as N;
  }
}

/**
 * Wraps a world-space position function for use as `material.positionNode`
 * on meshes whose model matrix is identity. It also writes `positionPrevious`:
 * three r187 leaves positionPrevious = raw geometry attribute for custom
 * positionNodes, which would produce garbage motion vectors otherwise.
 */
export function worldPosition(fn: () => N): N {
  return Fn(() => {
    const p = fn().toVar();
    positionPrevious.assign(p);
    return p;
  })();
}
