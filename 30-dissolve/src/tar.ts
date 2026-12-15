// Tar on the floor: a map of how thick it lies, 4096 texels over 16 m (4 mm), painted as the rivulets' fronts run
// out (alien.ts queues the strokes) and kept: every stroke is a rounded ridge, max-blended in, so painting a stretch
// again as its front moves on costs nothing and nothing is ever thinned. The floor reads it as wet black tar with
// its own normal, so the fine streaks cost no geometry at all.
import * as TSL from "three/tsl";
import {
  CustomBlending,
  DoubleSide,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MaxEquation,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RenderTarget,
  Scene,
  type WebGPURenderer,
} from "three/webgpu";
import type { Stroke } from "./alien.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { Fn, float, vec2, vec3, vec4, attribute, positionGeometry, positionWorld, texture, clamp, dot, max, min, sqrt, mix } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export const TAR = { size: 16, res: 4096, max: 8192 };

export class TarFloor {
  rt: RenderTarget;
  scene = new Scene();
  cam: OrthographicCamera;
  geo: InstancedBufferGeometry;
  seg: Float32Array;
  wid: Float32Array;
  active: Stroke[] = [];
  fresh = true;
  constructor() {
    this.rt = new RenderTarget(TAR.res, TAR.res, { type: HalfFloatType, format: RedFormat, depthBuffer: false });
    const h = TAR.size / 2;
    this.cam = new OrthographicCamera(-h, h, h, -h, 0.1, 100);
    this.cam.up.set(0, 0, -1);
    this.cam.position.set(0, 50, 0);
    this.cam.lookAt(0, 0, 0);
    const base = new PlaneGeometry(2, 2);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute("position", base.attributes.position);
    this.seg = new Float32Array(TAR.max * 4);
    this.wid = new Float32Array(TAR.max * 4);
    const sa = new InstancedBufferAttribute(this.seg, 4),
      wa = new InstancedBufferAttribute(this.wid, 4);
    sa.setUsage(35048);
    wa.setUsage(35048);
    this.geo.setAttribute("seg", sa);
    this.geo.setAttribute("wid", wa);
    // (both sides: which way the quad winds depends on the stroke's direction)
    const m = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false, side: DoubleSide });
    m.blending = CustomBlending;
    m.blendEquation = MaxEquation;
    m.blendSrc = OneFactor;
    m.blendDst = OneFactor;
    const s = attribute("seg", "vec4"),
      w = attribute("wid", "vec4");
    const a = s.xy,
      b = s.zw;
    const ww = max(w.x, w.y);
    // a box round the stroke, its width out to each side
    const d = b.sub(a);
    const len = max(sqrt(dot(d, d)), 1e-5);
    const along = d.div(len);
    const side = vec2(along.y.negate(), along.x);
    const mid = a.add(b).mul(0.5);
    const p = mid.add(along.mul(positionGeometry.x.mul(len.mul(0.5).add(ww)))).add(side.mul(positionGeometry.y.mul(ww)));
    m.positionNode = vec3(p.x, 0, p.y);
    m.colorNode = Fn(() => {
      const q = positionWorld.xz;
      const t = clamp(dot(q.sub(a), d).div(len.mul(len)), 0, 1);
      const r = q.sub(a.add(d.mul(t)));
      const wt = mix(w.x, w.y, t);
      const e = dot(r, r).div(wt.mul(wt));
      // a rounded ridge, as tar stands, higher where wider (up to 3 mm); a wide one is flat on top with a rounded rim.
      // Smooth across, or the map's 4 mm texels show as steps along its edge
      const hgt = min(float(0.003), wt.mul(0.28));
      const prof = clamp(
        float(1)
          .sub(e)
          .mul(max(float(1), wt.div(0.008))),
        0,
        1,
      );
      return vec4(hgt.mul(prof), 0, 0, 1);
    })();
    const mesh = new Mesh(this.geo, m);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  // paint what has run on since the last frame
  update(renderer: WebGPURenderer, time: number, queue: Stroke[]) {
    if (queue.length) {
      for (const s of queue) this.active.push(s);
      queue.length = 0;
    }
    let k = 0;
    const keep: Stroke[] = [];
    for (const s of this.active) {
      if (s.t0 > time) {
        keep.push(s);
        continue;
      }
      if (k >= TAR.max) {
        keep.push(s);
        continue;
      }
      const f = s.t1 > s.t0 ? Math.min(1, (time - s.t0) / (s.t1 - s.t0)) : 1;
      this.seg[k * 4] = s.ax;
      this.seg[k * 4 + 1] = s.az;
      this.seg[k * 4 + 2] = s.ax + (s.bx - s.ax) * f;
      this.seg[k * 4 + 3] = s.az + (s.bz - s.az) * f;
      this.wid[k * 4] = s.wa;
      this.wid[k * 4 + 1] = s.wa + (s.wb - s.wa) * f;
      k++;
      if (f < 1) keep.push(s);
    }
    this.active = keep;
    if (!k && !this.fresh) return;
    this.geo.instanceCount = k;
    (this.geo.attributes.seg as InstancedBufferAttribute).needsUpdate = true;
    (this.geo.attributes.wid as InstancedBufferAttribute).needsUpdate = true;
    renderer.setRenderTarget(this.rt);
    if (this.fresh) {
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      this.fresh = false;
    }
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    if (k) renderer.render(this.scene, this.cam);
    renderer.autoClear = ac;
    renderer.setRenderTarget(null);
  }

  // thickness at world xz, m
  at(xz: N) {
    const d = xz.div(TAR.size);
    return texture(this.rt.texture, vec2(d.x.add(0.5), float(0.5).add(d.y))).r;
  }
}
