/**
 * Points of light drawn as discs of their own lens blur, in a pass after the scene's lens (as shore.ts's specks):
 * each glint's circle of confusion by the thin lens, a disc that keeps its light whatever its size (the bigger, the
 * fainter), streaked along its flight if it moves, hidden by what the scene drew in front of it.
 *
 * at(i)      vec4: where (xyz) and how bright (w)
 * colour(i)  vec3: its colour (times w)
 * vel(i)     vec3, optional: streaked back along it by `exposure` seconds
 */
import {
  abs,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  exp,
  float,
  instanceIndex,
  length,
  max,
  mix,
  positionGeometry,
  select,
  smoothstep,
  varying,
  vec2,
  vec4,
} from "three/tsl";
import { AdditiveBlending, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from "three/webgpu";

export type Lens = { focus: any; sharp: any; aperture: any; screen: any };

const quad = new PlaneGeometry(2, 2);

export function makeGlints(o: {
  count: number;
  at: (i: any) => any;
  colour: (i: any) => any;
  vel?: (i: any) => any;
  lens: Lens;
  sceneViewZ: any;
  scale?: number;
  exposure?: number;
  least?: number;
  /** glints dimmer than this (after their blur) are not drawn */
  cull?: number;
}) {
  const { lens } = o;
  const scale = o.scale ?? 1;
  const exposure = o.exposure ?? 0.006;
  const least = o.least ?? 0.9;
  const g = new InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute("position", quad.getAttribute("position"));
  g.instanceCount = o.count;
  const m = new MeshBasicNodeMaterial();
  const P = o.at(instanceIndex);
  const viewProj = cameraProjectionMatrix.mul(cameraViewMatrix);
  const head: any = viewProj.mul(vec4(P.xyz, 1));
  const dist = max(head.w, 0.05);
  const off = max(abs(dist.sub(lens.focus)).sub(lens.sharp), 0);
  const blurPx = lens.aperture.mul(off).div(dist).mul(lens.screen.y.div(1000));
  const r = max(blurPx, least);
  const hs = head.xy.div(head.w).mul(lens.screen).mul(0.5);
  let ts: any = hs;
  if (o.vel) {
    const tail: any = viewProj.mul(vec4(P.xyz.sub(o.vel(instanceIndex).mul(exposure)), 1));
    ts = tail.xy.div(max(tail.w, 0.05)).mul(lens.screen).mul(0.5);
  }
  const seg = hs.sub(ts);
  const len = length(seg);
  const along = select(len.greaterThan(0.01), seg.div(len), vec2(1, 0));
  const across = vec2(along.y.negate(), along.x);
  const cx = positionGeometry.x;
  const cy = positionGeometry.y;
  const energy = P.w.mul(scale).mul(float(least * least).div(r.mul(r.add(len.mul(0.5)))));
  const fade = exp(dist.mul(-0.025));
  const shown = energy.mul(fade).greaterThan(o.cull ?? 0.0015).and(head.w.greaterThan(0.1));
  const mid = hs.add(ts).mul(0.5);
  const px = mid.add(along.mul(cx.mul(len.mul(0.5).add(r).add(1)))).add(across.mul(cy.mul(r.add(1))));
  m.vertexNode = select(shown, vec4(px.div(lens.screen).mul(2).mul(head.w), head.z, head.w), vec4(0, 0, 2, 1));
  const vLocal = varying(vec2(cx.mul(len.mul(0.5).add(r).add(1)), cy.mul(r.add(1))));
  const vHalf = varying(len.mul(0.5));
  const vR = varying(r);
  const vE = varying(energy.mul(fade));
  const vDist = varying(dist);
  const vColour: any = varying(o.colour(instanceIndex));
  const qx = max(abs(vLocal.x).sub(vHalf), 0);
  const dpx = length(vec2(qx, vLocal.y));
  const disc = clamp(vR.add(0.5).sub(dpx), 0, 1).mul(mix(float(1), smoothstep(vR.mul(0.4), vR, dpx).mul(0.35).add(0.75), smoothstep(2, 6, vR)));
  const front = select(vDist.lessThan(o.sceneViewZ.negate().mul(1.015).add(0.08)), float(1), float(0));
  m.colorNode = vColour.mul(vE).mul(disc).mul(front);
  m.blending = AdditiveBlending;
  m.transparent = true;
  m.depthWrite = false;
  m.depthTest = false;
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  return { mesh, material: m };
}
