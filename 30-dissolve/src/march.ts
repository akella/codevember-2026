// The matter inside the mesh (alien.html): the skin's mesh is only a shell, grown a few centimetres round the
// alien's parts; what the creature is really made of (strands, webs, the core under them, finer than any grid) is
// found inside it by marching each pixel's ray in from the shell. Done in a fragment shader this was slow beyond
// its sums on this GPU (a pixel's few hundred reads of the parts cost as much as a frame), so it is done in compute:
// the shell is drawn once into a target of where each pixel enters it; a compute pass marches every pixel that has
// an entry and writes what it hit; the body's own material only reads that, throwing away the pixels that missed.
// The same is done from the light at half its shadow map, so the strands cast their own gaps, and the matter is
// shadowed by itself from what that found.
import * as TSL from "three/tsl";
import { FloatType, HalfFloatType, Matrix4, Mesh, MeshBasicNodeMaterial, NearestFilter, RenderTarget, Scene, StorageTexture, Vector2, Vector3, Vector4 } from "three/webgpu";
import type { Camera, DirectionalLight, WebGPURenderer } from "three/webgpu";
import type { Skin } from "./skin.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const { Fn, float, int, uint, vec3, vec4, ivec2, uniform, Loop, If, Break, abs, max, min, clamp, dot, length, mix, normalize, smoothstep, sin, cos, floor } = T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const Q = new URLSearchParams(location.search);
export const marchLook = { pixel: Number(Q.get("mpix") ?? 0.0006), steps: Number(Q.get("msteps") ?? 128), far: 3, shadowSteps: 40 };

// the egg's lumps, as skin.wgsl's body() has them
const WAVES = [
  [3.1, 1.2, -2.0, 0.02],
  [-1.7, 4.2, 2.3, 0.016],
  [4.6, -2.1, 1.1, 0.012],
  [-3.3, -1.4, 4.4, 0.012],
  [6.2, 3.0, -4.1, 0.008],
  [-5.1, 5.5, -2.7, 0.007],
  [2.2, -6.8, 5.0, 0.006],
  [7.7, 1.9, 6.1, 0.005],
];

// the field of the matter, in the body's frame
function matterField(skin: Skin) {
  const M = skin.march;
  const uBody = uniform(new Vector4(0.6, 0.55, 0.66, 0.5)); // the egg's radii, flat underside
  const uCore = uniform(new Vector4(1, 0.06, 0, 0)); // lumps, how far in under the shell's egg
  const uJig = uniform(new Vector4(0, 0, 0, 1)); // the egg's wobble (its top lags) and breathing

  const smin = Fn(([a, b, k]: N[]) => {
    const kk = max(k, 1e-4);
    const h = max(kk.sub(abs(a.sub(b))), 0).div(kk);
    return min(a, b).sub(h.mul(h).mul(kk).mul(0.25));
  });

  const core = Fn(([q]: N[]) => {
    const p = vec3(q.x, q.y.div(uJig.w), q.z).sub(uJig.xyz.mul(smoothstep(-0.4, 0.55, q.y)));
    const ry = uBody.y.mul(mix(uBody.w, float(1), smoothstep(uBody.y.mul(-0.7), uBody.y.mul(0.35), p.y)));
    const r = vec3(uBody.x, ry, uBody.z);
    const k0 = length(p.div(r));
    const k1 = length(p.div(r.mul(r)));
    const d = k0.mul(k0.sub(1)).div(k1);
    const u = normalize(p);
    let lump: N = float(0);
    WAVES.forEach((w, i) => (lump = lump.add(sin(dot(u, vec3(w[0], w[1], w[2])).add(i * 1.7)).mul(w[3]))));
    return d.sub(lump.mul(uCore.x).mul(smoothstep(-0.6, 0.6, u.y).mul(0.6).add(0.4))).add(uCore.y);
  });

  // the core, and the fine parts listed in p's brick, in three tiers. Within a strand, a plain union. Within a group
  // (a leg and its toes, a lobe), a smooth one with the strand's own blend: where strands touch they web. The group
  // into everything else, with the blend of its part nearest p: a leg flows out of the body as one thing. The lists
  // keep the parts in the order they were made, so a strand's and a group's come together. Taps (p + o[j], up to four)
  // are all measured against p's list in one go: reading the parts is what costs, not the sums
  const field = (taps: number) =>
    Fn(([p, o0, o1, o2, o3]: N[]) => {
      const O = [o0, o1, o2, o3].slice(0, taps);
      const V = taps === 1 ? float : taps === 2 ? T.vec2 : taps === 3 ? vec3 : vec4;
      const P = O.map((o) => p.add(o));
      const total = V(...P.map((q) => core(q))).toVar();
      const cmin = V(1e3).toVar();
      const ck = float(0).toVar();
      const cur = float(-1).toVar();
      const gmin = V(1e3).toVar();
      const gk = V(0).toVar();
      const gw = V(0).toVar();
      const gcur = float(-1).toVar();
      const empty = float(1).toVar();
      const g = floor(p.sub(M.grid.xyz).div(M.grid.w));
      const inside = g.x.greaterThanEqual(0).and(g.y.greaterThanEqual(0)).and(g.z.greaterThanEqual(0)).and(g.x.lessThan(M.dims.x)).and(g.y.lessThan(M.dims.y)).and(g.z.lessThan(M.dims.z));
      If(inside, () => {
        const idx = uint(g.x).add(uint(M.dims.x).mul(uint(g.y).add(uint(M.dims.y).mul(uint(g.z)))));
        const m = M.map.element(idx).toVar();
        If(m.shiftRight(uint(16)).equal(uint(M.dims.w)), () => {
          const b = M.bricks.element(m.bitAnd(uint(0xffff))).toVar();
          const off = b.y.add(b.z).toVar();
          If(b.w.greaterThan(uint(0)), () => {
            empty.assign(0);
          });
          Loop({ start: uint(0), end: b.w, type: "uint", condition: "<" }, ({ i }: N) => {
            const ci = M.lists.element(off.add(i)).mul(uint(4)).toVar();
            const A = M.caps.element(ci).toVar();
            const B = M.caps.element(ci.add(uint(1))).toVar();
            const I = M.caps.element(ci.add(uint(3))).toVar();
            const ba = B.xyz.sub(A.xyz).toVar();
            const ib = float(1).div(max(dot(ba, ba), 1e-10));
            const dw = B.w.sub(A.w);
            const dc = V(
              ...P.map((q) => {
                const pa = q.sub(A.xyz);
                const t = clamp(dot(pa, ba).mul(ib), 0, 1);
                return length(pa.sub(ba.mul(t))).sub(A.w.add(dw.mul(t)));
              }),
            );
            const gid = floor(I.w);
            If(I.x.notEqual(cur), () => {
              gmin.assign(smin(gmin, cmin, ck));
              If(gid.notEqual(gcur), () => {
                total.assign(smin(total, gmin, gk.div(max(gw, V(1e-30)))));
                gmin.assign(V(1e3));
                gk.assign(V(0));
                gw.assign(V(0));
                gcur.assign(gid);
              });
              cmin.assign(dc);
              ck.assign(I.y);
              cur.assign(I.x);
            }).Else(() => {
              cmin.assign(min(cmin, dc));
            });
            // the group's blend where p is: its near parts', weighed by how near (each brick lists those, so neighbours
            // agree; the biggest of what a brick happens to list differs from brick to brick, a seam at every face; and
            // the nearest alone jumps where two parts of a leg meet with different blends, a crease)
            const wgt = T.exp2(max(dc, V(-0.03)).mul(-96));
            gk.addAssign(wgt.mul(I.w.sub(gid)));
            gw.addAssign(wgt);
          });
        });
      });
      const d = smin(total, smin(gmin, cmin, ck), gk.div(max(gw, V(1e-30))));
      return taps === 1 ? T.vec2(d, empty) : d;
    });
  const z3 = vec3(0);
  const f1 = field(1);
  const f4 = field(4);
  // (x: the distance; y: 1 if p's brick has no fine part in reach, so the ray can go straight to its far side)
  return { fine: (p: N) => f1(p, z3, z3, z3, z3), f4, uBody, uCore, uJig, M };
}

// the studio's dunes (terrain.ts), so what is sunk in the floor is not drawn over it
const groundN = (x: N, z: N) =>
  sin(x.mul(0.23).add(1.3))
    .mul(sin(z.mul(0.19).add(0.4)))
    .mul(0.26)
    .add(sin(x.mul(0.41).sub(z.mul(0.33)).add(2.1)).mul(0.13))
    .add(
      sin(x.mul(0.93).add(z.mul(0.71)))
        .mul(cos(z.mul(0.83).sub(x.mul(0.31))))
        .mul(0.05),
    );

type Field = ReturnType<typeof matterField>;

// one view's worth: where the shell is entered, and the march from there
class View {
  entry = new RenderTarget(1, 1, { type: FloatType, depthBuffer: true, magFilter: NearestFilter, minFilter: NearestFilter });
  // what stands in the way (wrap.html's figure), where each pixel's ray meets it, in the body's frame
  block: RenderTarget | null = null;
  hit: StorageTexture;
  nrm: StorageTexture | null = null;
  kernel: N;
  w = 0;
  h = 0;
  constructor(
    private F: Field,
    private uRay: N, // the eye in the body's frame (xyz), or (w = 1) the way the parallel rays go
    private uM: N, // the body's frame, for the floor
    private full: boolean, // with normal and occlusion, at the pixel's own tolerance
    blocked = false,
  ) {
    if (blocked) this.block = new RenderTarget(1, 1, { type: FloatType, depthBuffer: true, magFilter: NearestFilter, minFilter: NearestFilter });
    this.hit = new StorageTexture(1, 1);
  }
  // returns whether the textures were made anew
  size(w: number, h: number) {
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    if (w === this.w && h === this.h) return false;
    this.w = w;
    this.h = h;
    this.entry.setSize(w, h);
    this.block?.setSize(w, h);
    this.hit.dispose();
    this.hit = new StorageTexture(w, h);
    this.hit.type = this.full ? FloatType : HalfFloatType;
    if (this.full) {
      this.nrm?.dispose();
      this.nrm = new StorageTexture(w, h);
      this.nrm.type = HalfFloatType;
    }
    this.kernel = this.build();
    return true;
  }
  private build() {
    const { F, uRay, uM, w, h, full } = this;
    const entryTex = this.entry.texture;
    const blockTex = this.block?.texture;
    const hitTex = this.hit,
      nrmTex = this.nrm;
    return Fn(() => {
      const i = T.instanceIndex;
      const at = ivec2(int(i.mod(uint(w))), int(i.div(uint(w))));
      const e = T.textureLoad(entryTex, at).toVar();
      const out = vec4(0).toVar();
      const nout = vec4(0, 0, 1, 1).toVar();
      If(e.w.greaterThan(0.5), () => {
        const ro = e.xyz.toVar();
        const rd = normalize(mix(ro.sub(uRay.xyz), uRay.xyz, uRay.w)).toVar();
        // near enough is about half a pixel there; from the light, about a texel of its map
        const tol = full ? length(ro.sub(uRay.xyz)).mul(marchLook.pixel).toVar() : float(0.004);
        const t = float(0).toVar();
        const got = float(0).toVar();
        const last = float(1).toVar();
        // how far along the ray the thing in the way is (it and the entry are on the one ray)
        const stop = float(1e9).toVar();
        const wall = vec4(0).toVar();
        if (blockTex) {
          wall.assign(T.textureLoad(blockTex, at));
          If(wall.w.greaterThan(0.5), () => {
            stop.assign(dot(wall.xyz.sub(ro), rd));
          });
        }
        const blocked = float(0).toVar();
        const G = F.M.grid;
        const sgn = T.select(rd.greaterThanEqual(vec3(0)), vec3(1), vec3(0));
        const ird = float(1)
          .div(max(abs(rd), vec3(1e-6)))
          .mul(sgn.mul(2).sub(1));
        // on through whatever shells are empty, to what is behind them: a ray stops only on matter or past it all
        Loop(full ? marchLook.steps : marchLook.shadowSteps, () => {
          If(t.greaterThan(stop), () => {
            blocked.assign(1);
            Break();
          });
          const q = ro.add(rd.mul(t));
          const f = F.fine(q);
          last.assign(f.x);
          If(f.x.lessThan(tol), () => {
            got.assign(1);
            Break();
          });
          const step = clamp(f.x, 0.001, 0.04).toVar();
          If(f.y.greaterThan(0.5), () => {
            // nothing fine can reach into this brick: to its far side, or the core if that is nearer
            const lo = G.xyz.add(floor(q.sub(G.xyz).div(G.w)).mul(G.w));
            const tb = lo.add(sgn.mul(G.w)).sub(q).mul(ird);
            step.assign(max(min(f.x, min(tb.x, min(tb.y, tb.z)).add(0.0005)), 0.001));
          });
          t.addAssign(step);
          If(t.greaterThan(marchLook.far), () => {
            Break();
          });
        });
        // a ray threading close between strands can spend all its steps creeping past them: if it ends near
        // matter it is taken as a hit there, rather than a hole through to the floor
        If(
          got
            .lessThan(0.5)
            .and(blocked.lessThan(0.5))
            .and(t.lessThan(marchLook.far))
            .and(last.lessThan(max(tol.mul(6), float(0.003)))),
          () => {
            got.assign(1);
          },
        );
        const p = ro.add(rd.mul(t)).toVar();
        // what is under the floor is not seen
        const wp = uM.mul(vec4(p, 1)).xyz;
        If(wp.y.lessThan(groundN(wp.x, wp.z).sub(0.002)), () => {
          got.assign(0);
        });
        out.assign(vec4(p, got));
        // stopped by the thing in the way: nothing for the eye; for the light, where it was stopped (2: not matter,
        // but what is behind it is in its shadow)
        If(blocked.greaterThan(0.5), () => {
          out.assign(full ? vec4(p, 0) : vec4(wall.xyz, 2));
          got.assign(0);
        });
        if (full)
          If(got.greaterThan(0.5), () => {
            // the normal (four taps), and how shut in the place is by the matter round it
            const s = 0.0015;
            const g4 = F.f4(p, vec3(s, -s, -s), vec3(-s, -s, s), vec3(-s, s, -s), vec3(s, s, s));
            const n = normalize(
              vec3(1, -1, -1)
                .mul(g4.x)
                .add(vec3(-1, -1, 1).mul(g4.y))
                .add(vec3(-1, 1, -1).mul(g4.z))
                .add(vec3(1, 1, 1).mul(g4.w)),
            ).toVar();
            const H = [0.008, 0.02, 0.045, 0.09];
            const a4 = F.f4(p, ...H.map((hh) => n.mul(hh)));
            const occ = [0.4, 0.3, 0.2, 0.1].reduce(
              (acc: N, wt, j) =>
                acc.add(
                  max(float(0), float(H[j]).sub(a4.element(j)))
                    .div(H[j])
                    .mul(wt),
                ),
              float(0),
            );
            nout.assign(vec4(n, clamp(float(1).sub(occ.mul(1.6)), 0, 1)));
          });
      });
      T.textureStore(hitTex, at, out);
      if (full) T.textureStore(nrmTex, at, nout);
    })().compute(w * h);
  }
}

export class Matter {
  F: Field;
  scene = new Scene();
  shell: Mesh;
  eye: View;
  sun: View;
  uEye = uniform(new Vector4());
  uSun = uniform(new Vector4());
  uM = uniform(new Matrix4());
  // what the body's material reads, at its own pixel
  nodes: { mask: N; shadowMask: N; normal: N; ao: N; shadow: N };
  uSunVP = uniform(new Matrix4()); // body frame to the light's clip space
  uSunSize = uniform(new Vector2(1, 1));
  private hitN: N;
  private nrmN: N;
  private sunN: N;
  private v = new Vector3();
  private inv = new Matrix4();
  private sz = new Vector2();

  // what rays stop at, drawn with where it is in the body's frame
  private wall: Mesh | null = null;
  private wallSrc: Mesh | null = null;
  private wallScene = new Scene();
  private uInv = uniform(new Matrix4());

  constructor(skin: Skin, occluder?: Mesh) {
    this.F = matterField(skin);
    if (occluder) {
      const wm = new MeshBasicNodeMaterial();
      wm.fragmentNode = vec4(this.uInv.mul(vec4(T.positionWorld, 1)).xyz, 1);
      this.wall = new Mesh(occluder.geometry, wm);
      this.wall.frustumCulled = false;
      this.wall.matrixAutoUpdate = false;
      this.wallSrc = occluder;
      this.wallScene.add(this.wall);
    }
    const m = new MeshBasicNodeMaterial();
    m.positionNode = skin.nodes.pos;
    m.fragmentNode = vec4(skin.nodes.local, 1);
    this.shell = new Mesh(skin.geometry, m);
    this.shell.frustumCulled = false;
    this.shell.matrixAutoUpdate = false;
    this.scene.add(this.shell);
    this.eye = new View(this.F, this.uEye, this.uM, true, !!occluder);
    this.sun = new View(this.F, this.uSun, this.uM, false, !!occluder);
    this.eye.size(1, 1);
    this.sun.size(1, 1);
    this.hitN = T.texture(this.eye.hit);
    this.nrmN = T.texture(this.eye.nrm);
    this.sunN = T.texture(this.sun.hit);
    const px = ivec2(T.screenCoordinate.xy);
    const nr = this.nrmN.load(px);
    this.nodes = {
      mask: this.hitN.load(px).w.greaterThan(0.5),
      // in the shadow pass the pixel is the shadow map's, and the light's march is at half that
      shadowMask: this.sunN
        .load(ivec2(T.screenCoordinate.xy.mul(0.5)))
        .w.sub(1)
        .abs()
        .lessThan(0.5),
      normal: nr.xyz, // body frame
      ao: nr.w,
      shadow: this.selfShadow(px, nr.xyz),
    };
  }

  // the matter's own shadow at what the eye hit: the light's march has the first matter along every ray from it, so a
  // point is in shadow where that lies nearer the light than it does. (The shadow map would have it from the shell,
  // centimetres before the matter, and everything would shadow itself)
  private selfShadow(px: N, n: N) {
    const hp = this.hitN.load(px).xyz.add(n.mul(0.01));
    const clip = this.uSunVP.mul(vec4(hp, 1));
    const ndc = clip.xyz.div(clip.w);
    const st = T.vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(-0.5).add(0.5)).mul(this.uSunSize).sub(0.5);
    const base = floor(st);
    const f = st.sub(base);
    const fw = this.uSun.xyz;
    const hi = ivec2(this.uSunSize.sub(1));
    // four texels, weighed by where between them it falls, each a soft step on how far behind its matter it is
    const tap = (dx: number, dy: number) => {
      const t = this.sunN.load(clamp(ivec2(base.add(T.vec2(dx, dy))), ivec2(0), hi));
      const behind = dot(hp.sub(t.xyz), fw);
      return t.w.greaterThan(0.5).select(smoothstep(0.012, 0.035, behind), float(0));
    };
    const a = mix(tap(0, 0), tap(1, 0), f.x),
      b = mix(tap(0, 1), tap(1, 1), f.x);
    return float(1).sub(mix(a, b, f.y));
  }

  get uniforms() {
    return { uBody: this.F.uBody, uCore: this.F.uCore, uJig: this.F.uJig };
  }

  // before the frame is drawn, with the body where it will be drawn
  update(renderer: WebGPURenderer, camera: Camera, body: Mesh, light: DirectionalLight, sun = true) {
    body.updateMatrixWorld();
    this.shell.matrix.copy(body.matrixWorld);
    this.shell.matrixWorld.copy(body.matrixWorld);
    this.uM.value.copy(body.matrixWorld);
    this.inv.copy(body.matrixWorld).invert();
    this.uInv.value.copy(this.inv);
    if (this.wall && this.wallSrc) {
      this.wallSrc.updateMatrixWorld();
      this.wall.matrix.copy(this.wallSrc.matrixWorld);
      this.wall.matrixWorld.copy(this.wallSrc.matrixWorld);
    }

    renderer.getDrawingBufferSize(this.sz);
    if (this.eye.size(this.sz.x, this.sz.y)) {
      this.hitN.value = this.eye.hit;
      this.nrmN.value = this.eye.nrm;
    }
    camera.updateMatrixWorld();
    this.v.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.inv);
    this.uEye.value.set(this.v.x, this.v.y, this.v.z, 0);
    this.draw(renderer, camera, this.eye);
    // (the light's march may be left as it was, where little has moved)
    if (!sun) return;

    // the light: three points its shadow camera as it draws the shadow, so point it the same way first
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    light.shadow.updateMatrices(light);
    const sc = light.shadow.camera;
    if (this.sun.size(light.shadow.mapSize.x / 2, light.shadow.mapSize.y / 2)) this.sunN.value = this.sun.hit;
    this.v.set(0, 0, -1).transformDirection(sc.matrixWorld).transformDirection(this.inv);
    this.uSun.value.set(this.v.x, this.v.y, this.v.z, 1);
    this.uSunVP.value.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse).multiply(body.matrixWorld);
    this.uSunSize.value.set(light.shadow.mapSize.x / 2, light.shadow.mapSize.y / 2);
    this.draw(renderer, sc, this.sun);
  }

  private draw(renderer: WebGPURenderer, camera: Camera, v: View) {
    const rt = renderer.getRenderTarget();
    renderer.setRenderTarget(v.entry);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, camera);
    if (v.block) {
      renderer.setRenderTarget(v.block);
      renderer.clear();
      renderer.render(this.wallScene, camera);
    }
    renderer.setRenderTarget(rt);
    renderer.compute(v.kernel);
  }
}
