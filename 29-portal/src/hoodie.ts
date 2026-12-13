// His hoodie as cloth: simulated offline with NeDO (NVIDIA's learned cloth solver, run through nedo_bevy on the
// Mac's GPU) against a body of capsules riding his bones, over two loops of his walk; the second loop kept, its
// start cross-faded into what came after it, so it closes. Stored relative to him (his root's frame) and squeezed
// by PCA: a mean shape, K shapes, and K weights a frame. Every frame a compute pass rebuilds the cloth from them,
// puts it where he is, and a second finds its normals.
//
// hoodie-cloth.bin: "HCL1", a u32 header length, a JSON header, then 4-byte aligned blocks the header points to.
import * as TSL from "three/tsl";
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Mesh, MeshBasicNodeMaterial, type WebGPURenderer } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const { Fn, If, Loop, float, uint, vec3, vec4, uniform, instancedArray, instanceIndex, vertexIndex, varying, cross, normalize, mix, frontFacing, select } = T;

type Header = {
  nv: number;
  nt: number;
  K: number;
  frames: number;
  fps: number;
  seconds: number;
  blocks: Record<string, [number, number, string]>; // offset, count, type
};

const half = (h: Uint16Array) => {
  const out = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const x = h[i],
      s = x & 0x8000 ? -1 : 1,
      e = (x >> 10) & 31,
      m = x & 1023;
    out[i] = s * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  }
  return out;
};

export async function loadHoodie(url: string) {
  const buf = await (await fetch(url)).arrayBuffer();
  const dv = new DataView(buf);
  const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
  if (magic !== "HCL1") throw new Error(`${url}: not a hoodie bake`);
  const hl = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))) as Header;
  const at = (k: string) => {
    const [off, n, type] = head.blocks[k];
    return type === "u32" ? new Uint32Array(buf, off, n) : type === "f16" ? half(new Uint16Array(buf, off, n)) : new Float32Array(buf, off, n);
  };
  return { head, tris: at("tris") as Uint32Array, mean: at("mean") as Float32Array, basis: at("basis") as Float32Array, coef: at("coef") as Float32Array, csrOff: at("csrOff") as Uint32Array, csrTri: at("csrTri") as Uint32Array, bodyKeep: at("bodyKeep") as Uint32Array };
}
export type HoodieData = Awaited<ReturnType<typeof loadHoodie>>;

/** shade(p, n): the colour of the cloth at world p facing n (the page's light), given which side is seen */
export function makeHoodie(data: HoodieData, shade: (p: N, n: N, inside: N) => N) {
  const { nv, K, frames } = data.head;
  const meanBuf = instancedArray(data.mean, "float");
  const basisBuf = instancedArray(data.basis, "float");
  const coefBuf = instancedArray(data.coef, "float");
  const csrOff = instancedArray(data.csrOff, "uint");
  const csrTri = instancedArray(data.csrTri, "uint");
  const triBuf = instancedArray(data.tris, "uint");
  const pos = instancedArray(nv, "vec3");
  const nrm = instancedArray(nv, "vec3");
  const uRoot = uniform(new Matrix4());
  const uF = uniform(0, "uint"),
    uF1 = uniform(0, "uint"),
    uFr = uniform(0);

  const posK = Fn(() => {
    If(instanceIndex.lessThan(uint(nv)), () => {
      const v = instanceIndex;
      const b3 = v.mul(3);
      const p = vec3(meanBuf.element(b3), meanBuf.element(b3.add(1)), meanBuf.element(b3.add(2))).toVar();
      const c0 = uF.mul(K),
        c1 = uF1.mul(K);
      Loop(K, ({ i }: N) => {
        const c = mix(coefBuf.element(c0.add(uint(i))), coefBuf.element(c1.add(uint(i))), uFr);
        const o = uint(i).mul(nv * 3).add(b3);
        p.addAssign(vec3(basisBuf.element(o), basisBuf.element(o.add(1)), basisBuf.element(o.add(2))).mul(c));
      });
      pos.element(v).assign(uRoot.mul(vec4(p, 1)).xyz);
    });
  })().compute(nv);
  const nrmK = Fn(() => {
    If(instanceIndex.lessThan(uint(nv)), () => {
      const v = instanceIndex;
      const n = vec3(0).toVar();
      Loop({ start: csrOff.element(v), end: csrOff.element(v.add(1)), type: "uint" }, ({ i }: N) => {
        const t = csrTri.element(i).mul(3);
        const a = pos.element(triBuf.element(t)),
          b = pos.element(triBuf.element(t.add(1))),
          c = pos.element(triBuf.element(t.add(2)));
        n.addAssign(cross(b.sub(a), c.sub(a)));
      });
      nrm.element(v).assign(normalize(n.add(vec3(0, 1e-9, 0))));
    });
  })().compute(nv);

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(nv * 3), 3));
  geo.setIndex(new BufferAttribute(data.tris, 1));
  const makeMat = (mirror: boolean) => {
    const m = new MeshBasicNodeMaterial({ side: DoubleSide });
    const vN = varying(nrm.element(vertexIndex));
    m.positionNode = pos.element(vertexIndex);
    m.colorNode = Fn(() => {
      const flip = vec3(1, mirror ? -1 : 1, 1);
      const p = T.positionWorld.mul(flip);
      // (the side seen: the mirror's turning over swaps which faces are front)
      const seenFront = mirror ? frontFacing.not() : frontFacing;
      const n = normalize(vN);
      return shade(p, select(seenFront, n, n.negate()), select(seenFront, float(0), float(1)));
    })();
    return m;
  };
  const mesh = new Mesh(geo, makeMat(false));
  const mirrorMesh = new Mesh(geo, makeMat(true));
  mesh.frustumCulled = mirrorMesh.frustumCulled = false;

  /** to where he is at loop phase t (0..1) with his root's world matrix */
  const update = (t: number, root: Matrix4) => {
    const s = ((((t % 1) + 1) % 1) * frames) % frames;
    const f = Math.floor(s);
    uF.value = f;
    uF1.value = (f + 1) % frames;
    uFr.value = s - f;
    uRoot.value.copy(root);
  };
  return { mesh, mirrorMesh, posK, nrmK, update };
}
