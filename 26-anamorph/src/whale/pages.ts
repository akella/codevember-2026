// The city's picture, outside the whale, on pages floating in the water. Each page is parallel to the swap camera's picture
// plane at its own depth and sized to cover its tile of the picture, so at the swap the pages are the picture exactly.
// After it they drift apart with the dive's parallax, then sink and flutter, and their photographs turn to newsprint.
import * as TSL from "three/tsl";
import { DoubleSide, InstancedBufferAttribute, InstancedMesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Vector3, type Texture } from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, positionLocal, uv, texture, varying, vec2, vec3, vec4, float, fract, floor, mix, smoothstep, max, min, abs, sin, cos, sqrt, length, dot, cross, cameraPosition, exp, fwidth, select } = T;

const MAXP = 900;

export type Pages = ReturnType<typeof makePages>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function makePages(o: { citySnap: Texture; snapView: any; snapProj: any; age: any; fogDensity: any; water: (d: any) => any; ink: any; goAt: any }) {
  const geo = new PlaneGeometry(2, 2, 10, 10);
  const aC = new InstancedBufferAttribute(new Float32Array(MAXP * 3), 3);
  const aU = new InstancedBufferAttribute(new Float32Array(MAXP * 3), 3);
  const aV = new InstancedBufferAttribute(new Float32Array(MAXP * 3), 3);
  const aS = new InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  geo.setAttribute("aC", aC);
  geo.setAttribute("aU", aU);
  geo.setAttribute("aV", aV);
  geo.setAttribute("aS", aS);

  const C = attribute("aC", "vec3");
  const U = attribute("aU", "vec3");
  const V = attribute("aV", "vec3");
  const S = attribute("aS", "vec4"); // seed, sink, flutter, curl
  const tex = texture(o.citySnap);
  const age = o.age;

  const rot = (v: any, ax: any, a: any) =>
    v
      .mul(cos(a))
      .add(cross(ax, v).mul(sin(a)))
      .add(ax.mul(dot(ax, v)).mul(float(1).sub(cos(a))));
  const mat = new MeshBasicNodeMaterial({ side: DoubleSide });
  mat.fog = false;
  // where each page lies at the swap, its normal, and how it moves after
  // the plane's own corners (positionLocal would already be the moved position once positionNode is set)
  const corner = attribute("position", "vec3");
  const lx = corner.x;
  const ly = corner.y;
  const rest = C.add(U.mul(lx)).add(V.mul(ly));
  const vRest = varying(rest);
  const size = length(U);
  const N = cross(U, V).normalize();
  const seed = S.x;
  const on = smoothstep(0.0, 2.5, age); // everything starts at rest
  const axis = vec3(sin(seed.mul(17.0)), cos(seed.mul(23.0)).mul(0.5), cos(seed.mul(11.0))).normalize();
  // a slow rocking, as paper settles through water, small enough that neighbours (stacked in depth) never cut each other
  const angle = S.z
    .mul(0.28)
    .mul(sin(age.mul(0.7).add(seed.mul(30.0))).mul(0.6).add(smoothstep(0.0, 6.0, age).mul(0.4)))
    .mul(on);
  const curl = N.mul(
    size
      .mul(S.w)
      .mul(0.5)
      .mul(lx.mul(lx).sub(0.33))
      .mul(on)
      .mul(
        sin(age.mul(1.3).add(seed.mul(9.0)))
          .mul(0.4)
          .add(0.6),
      ),
  );
  const sink = vec3(
    sin(age.mul(0.5).add(seed.mul(40.0)))
      .mul(size)
      .mul(0.25),
    age.mul(age).div(age.add(2.0)).mul(S.y).negate(),
    0,
  ).mul(on);
  mat.positionNode = Fn(() => {
    const local = U.mul(lx).add(V.mul(ly)).add(curl);
    return C.add(sink).add(rot(local, axis, angle));
  })();
  const vN = varying(rot(N, axis, angle));
  mat.colorNode = Fn(() => {
    // the city as the swap camera saw it, at the place this bit of page was then
    const clip = o.snapProj.mul(o.snapView.mul(vec4(vRest, 1)));
    const n2 = clip.xy.div(clip.w);
    const photo = tex.sample(vec2(n2.x.mul(0.5).add(0.5), n2.y.mul(-0.5).add(0.5))).rgb;
    // newsprint: dots on off-white paper, bigger where the photo is dark, averaged once they are smaller than a pixel
    const L = dot(photo, vec3(0.2126, 0.7152, 0.0722));
    const tone = L.div(L.add(0.35));
    const q = uv().mul(vec2(96, 124));
    const cell = fract(q).sub(0.5);
    const r = length(cell);
    const rad = sqrt(float(1).sub(tone)).mul(0.62);
    const aa = fwidth(q.x).add(1e-3);
    const dotInk = float(1).sub(smoothstep(rad.sub(aa), rad.add(aa), r));
    const avg = float(1).sub(tone).mul(0.95);
    const ink = mix(dotInk, avg, smoothstep(0.35, 0.9, aa));
    // a white margin, and lines of type in the top band
    const e = min(min(uv().x, float(1).sub(uv().x)), min(uv().y, float(1).sub(uv().y)));
    const margin = smoothstep(0.035, 0.03, e);
    const top = uv().y.greaterThan(0.86);
    const line = smoothstep(0.35, 0.45, fract(uv().y.mul(70))).mul(
      smoothstep(
        0.1,
        0.3,
        fract(
          uv()
            .x.mul(9.0)
            .add(floor(uv().y.mul(70)).mul(0.37)),
        ),
      ),
    );
    const paper = vec3(0.86, 0.84, 0.78);
    const printed = mix(paper, vec3(0.06, 0.06, 0.07), select(top, line.mul(0.8), ink.mul(o.ink)));
    const sheet = mix(printed, paper, margin);
    // lit by the water from above, either side
    const lit = sheet
      .mul(abs(vN.y).mul(0.6).add(0.3))
      .mul(vec3(0.7, 0.92, 1.0))
      .mul(1.1);
    const h = smoothstep(0.4, 3.2, age);
    const col = mix(photo, lit, h);
    // the water's haze, coming on with the paper (at the swap the page must be exactly the photo)
    const d = T.positionWorld.sub(cameraPosition);
    const f = float(1).sub(exp(length(d).mul(o.fogDensity).negate()));
    return mix(col, o.water(d.normalize()), f.mul(h));
  })();
  mat.transparent = true;
  mat.opacityNode = Fn(() => {
    // a page about to hit the lens thins out instead of filling the frame (not at the swap: it must be the picture there);
    // and as they sink the pages soften and go, each in its own time, the far ones first, before the way down
    const d = length(T.positionWorld.sub(cameraPosition));
    const near = mix(float(1), smoothstep(40.0, 160.0, d), smoothstep(0.2, 1.0, age));
    const goAt = o.goAt.add(seed.mul(1.2));
    const gone = smoothstep(goAt, goAt.add(1.4), age);
    return near.mul(float(1).sub(gone));
  })();
  const mesh = new InstancedMesh(geo, mat, MAXP);
  mesh.frustumCulled = false;
  mesh.count = 0;

  // tiles over the view at the swap (a little wider), each a page at a depth along its rays
  function layout(cam: PerspectiveCamera, viewTan: [number, number], insideWhale: (p: Vector3) => boolean, whaleDist: number, diveDir: Vector3, near = 320, bias = 0.7, whalePts: Vector3[] = []) {
    cam.updateMatrixWorld(true);
    const E = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const R = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const Up = new Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const F = new Vector3().setFromMatrixColumn(cam.matrixWorld, 2).negate();
    const foe = [diveDir.dot(R) / diveDir.dot(F), diveDir.dot(Up) / diveDir.dot(F)];
    let s = 11;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const nx = 22;
    const ny = 13;
    const [tx, ty] = [viewTan[0] * 1.3, viewTan[1] * 1.3];
    const cw = (2 * tx) / nx;
    const ch = (2 * ty) / ny;
    // the whale's points in the swap camera's frame: picture-plane place (x/z, y/z) and depth z
    const wp = whalePts.map((q) => {
      const d = q.clone().sub(E);
      const z = d.dot(F);
      return [d.dot(R) / z, d.dot(Up) / z, z];
    });
    // the depth of the whale's far side under a tile: its deepest point there
    const whaleBack = (a: number, b: number, rad: number) => {
      let zb = 0;
      for (const [x, y, z] of wp) if (z > zb && Math.abs(x - a) < rad && Math.abs(y - b) < rad) zb = z;
      return zb;
    };
    let n = 0;
    let skipped = 0;
    const addPage = (a: number, b: number, w: number, h: number, th: number, ray: Vector3, z: number) => {
      if (n >= MAXP) return;
      const c = E.clone().add(ray.clone().multiplyScalar(z));
      const u = R.clone()
        .multiplyScalar(Math.cos(th))
        .add(Up.clone().multiplyScalar(Math.sin(th)))
        .multiplyScalar((w / 2) * z);
      const v = R.clone()
        .multiplyScalar(-Math.sin(th))
        .add(Up.clone().multiplyScalar(Math.cos(th)))
        .multiplyScalar((h / 2) * z);
      const sz = u.length();
      aC.setXYZ(n, c.x, c.y, c.z);
      aU.setXYZ(n, u.x, u.y, u.z);
      aV.setXYZ(n, v.x, v.y, v.z);
      aS.setXYZW(n, rnd(), sz * (0.08 + 0.12 * rnd()), 0.6 + 0.9 * rnd(), 0.15 + 0.25 * rnd());
      n++;
    };

    const p = new Vector3();
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (n >= MAXP) break;
        const a = -tx + cw * (i + 0.5 + (rnd() - 0.5) * 0.6);
        const b = -ty + ch * (j + 0.5 + (rnd() - 0.5) * 0.6);
        const w = cw * (0.75 + 0.7 * rnd());
        const h = w * (1.25 + 0.2 * rnd());
        const th = (rnd() - 0.5) * 0.7;
        const ray = F.clone().add(R.clone().multiplyScalar(a)).add(Up.clone().multiplyScalar(b));
        // depth (along the camera's axis) where this ray meets the floor; pages stay above it
        const zFloor = ray.y < -1e-4 ? E.y / -ray.y : 3000;
        // near pages slide across the frame fast as the camera dives (screen speed ~ v / depth), so keep them back,
        // just above the floor where it is closer than that
        const zmax = Math.min(zFloor * 0.96, 2600);
        let zmin = Math.min(near, zmax * 0.75);
        // over the whale: behind it; on the dive's path: past where the dive ends
        let overWhale = false;
        for (const [da, db] of [
          [0, 0],
          [-0.5, -0.5],
          [0.5, -0.5],
          [-0.5, 0.5],
          [0.5, 0.5],
        ]) {
          p.copy(E).add(
            F.clone()
              .add(R.clone().multiplyScalar(a + da * w))
              .add(Up.clone().multiplyScalar(b + db * h))
              .multiplyScalar(200),
          );
          if (insideWhale(p)) overWhale = true;
        }
        if (overWhale) {
          // just behind the whale there (so it hides them at the swap and shows them as it swims off), never in the sand
          const zb = whalePts.length ? whaleBack(a, b, 0.5 * Math.hypot(w, h)) : whaleDist + 60;
          zmin = Math.min(Math.max(zb, whaleDist) + 25, zFloor * 0.97);
          const z = zmin + Math.max(0, zFloor * 0.97 - zmin) * 0.3 * rnd();
          addPage(a, b, w, h, th, ray, z);
          continue;
        }
        if (Math.hypot(a - foe[0], b - foe[1]) < 0.16) zmin = Math.max(zmin, 650);
        if (zmin >= zmax) {
          skipped += overWhale ? 1 : 0;
          continue;
        }
        const z = zmin + (zmax - zmin) * Math.pow(rnd(), bias);
        addPage(a, b, w, h, th, ray, z);
      }
    console.log(`bake: pages over the whale skipped ${skipped}`);
    mesh.count = n;
    for (const at of [aC, aU, aV, aS]) at.needsUpdate = true;
    return n;
  }
  void max;
  return { mesh, layout };
}
