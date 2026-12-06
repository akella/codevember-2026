// The Eixample: each block a ring of separate buildings round a courtyard, their fronts on the street line, corners
// cut at 45 degrees. Each side between the corners is split into parcels of different widths, each building its own
// height (a floor more or less than its neighbours), its own facade picture (city/atlas.ts) and colour, some with a
// penthouse set back on the roof; the courtyards filled with low roofs or left as gardens. Party walls show bare plaster
// where a neighbour is lower; the backs onto the courtyard wear plainer pictures; the flat roofs are tiled terraces with
// a parapet, stair huts and water tanks. Instanced: straight parcels (a unit box), corners (a cut square), penthouses,
// courtyard roofs, roof clutter.
import * as TSL from "three/tsl";
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, Vector3 } from "three/webgpu";
import { BLOCK, K, LOT, STREET, type Lot } from "./plan";
import { pulse } from "./ground";
import type { makeAtlas } from "./atlas";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, vec4, float, floor, fract, abs, max, min, mix, smoothstep, select, sin, dot, attribute, positionWorld, normalWorld, cameraPosition, normalize, reflect, pow, texture, dFdx, dFdy, mx_noise_float, round, log2 } = T;

export const CUT = 7; // the corners' cut, metres along each street
const hash3 = Fn(([p]: any[]) => fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))).mul(43758.5453)));

// faces of a prism given as a floor polygon (counter-clockwise from above) in the unit square, walls and a top; each wall
// tagged with aFace = (u 0..1 along it, its length as a fraction of the instance's x scale, axis (0: x scale, 1: z
// scale), type: 0 front, 1 back, 2 party wall, 3 roof)
function prism(poly: [number, number][], types: number[], axes: number[]) {
  const P: number[] = [];
  const N: number[] = [];
  const F: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az);
    // outward normal of a counter-clockwise (from above, x right, z down... we take x right, z toward the viewer) edge
    let nx = bz - az;
    let nz = -(bx - ax);
    const l = Math.hypot(nx, nz);
    nx /= l;
    nz /= l;
    // outward: away from the polygon's middle
    const cx0 = poly.reduce((a, p) => a + p[0], 0) / n;
    const cz0 = poly.reduce((a, p) => a + p[1], 0) / n;
    if (nx * ((ax + bx) / 2 - cx0) + nz * ((az + bz) / 2 - cz0) < 0) {
      nx = -nx;
      nz = -nz;
    }
    // u runs to the right of someone facing the wall: along (n.z, 0, -n.x)
    const rx = nz;
    const rz = -nx;
    const sa = ax * rx + az * rz;
    const sb = bx * rx + bz * rz;
    const [ua, ub] = sa < sb ? [0, 1] : [1, 0];
    const axis = axes[i];
    const lenF = axis === 0 ? len : len; // unit square: a fraction of the scale
    const quad = [
      [ax, 0, az, ua],
      [bx, 0, bz, ub],
      [bx, 1, bz, ub],
      [ax, 0, az, ua],
      [bx, 1, bz, ub],
      [ax, 1, az, ua],
    ];
    for (const [x, y, z, u] of quad) {
      P.push(x, y, z);
      N.push(nx, 0, nz);
      F.push(u, lenF, axis, types[i]);
    }
  }
  // the top: a fan (the polygon is convex)
  for (let i = 1; i < n - 1; i++)
    for (const k of [0, i + 1, i]) {
      P.push(poly[k][0], 1, poly[k][1]);
      N.push(0, 1, 0);
      F.push(0, 0, 0, 3);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new Float32BufferAttribute(N, 3));
  g.setAttribute("aFace", new Float32BufferAttribute(F, 4));
  g.setAttribute("uv", new Float32BufferAttribute(new Float32Array((P.length / 3) * 2), 2));
  return g;
}

export function makeBlocks(lots: Lot[], plan: { grid: Lot[]; N: number }, atlas: Awaited<ReturnType<typeof makeAtlas>>, sky: any, hazeOut: (m: MeshStandardNodeMaterial) => void, extra: { ao?: (wp: any, n: any) => any }) {
  // ---- shapes ----
  // a straight parcel: front on +z (the street), back on -z (the courtyard), party walls at +-x
  const slab = prism(
    [
      [-0.5, 0.5],
      [0.5, 0.5],
      [0.5, -0.5],
      [-0.5, -0.5],
    ],
    [0, 2, 1, 2],
    [0, 1, 0, 1],
  );
  // a corner: the cut at +x +z; fronts on +z and +x and the cut, party walls at -x and -z
  const c = CUT / LOT;
  const corner = prism(
    [
      [-0.5, 0.5],
      [0.5 - c, 0.5],
      [0.5, 0.5 - c],
      [0.5, -0.5],
      [-0.5, -0.5],
    ],
    [0, 0, 0, 2, 2],
    [0, 0, 0, 0, 0],
  );
  // a building standing free (flats on their own lot): fronts all round
  const free = prism(
    [
      [-0.5, 0.5],
      [0.5, 0.5],
      [0.5, -0.5],
      [-0.5, -0.5],
    ],
    [0, 0, 0, 0],
    [0, 1, 0, 1],
  );
  // the winding: make sure the prism's walls face out (three culls back faces): flip any that turned in
  for (const g of [slab, corner, free]) {
    const p = g.attributes.position.array as Float32Array;
    const nn = g.attributes.normal.array as Float32Array;
    for (let i = 0; i < p.length; i += 9) {
      const a = new Vector3(p[i], p[i + 1], p[i + 2]);
      const b = new Vector3(p[i + 3], p[i + 4], p[i + 5]);
      const cc = new Vector3(p[i + 6], p[i + 7], p[i + 8]);
      const fn = b.clone().sub(a).cross(cc.clone().sub(a));
      if (fn.dot(new Vector3(nn[i], nn[i + 1], nn[i + 2])) < 0) {
        // swap the second and third vertex (and their attributes)
        for (const name of ["position", "normal", "aFace", "uv"]) {
          const at = g.attributes[name];
          const s = at.itemSize;
          const arr = at.array as Float32Array;
          const j = i / 3;
          for (let k = 0; k < s; k++) {
            const t = arr[(j + 1) * s + k];
            arr[(j + 1) * s + k] = arr[(j + 2) * s + k];
            arr[(j + 2) * s + k] = t;
          }
        }
      }
    }
  }

  // ---- the material: facades from the atlas by face ----
  const mat = new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  const aFace = attribute("aFace", "vec4");
  const aP0 = attribute("aP0", "vec4"); // front layer, back layer, floors, seed
  const aP1 = attribute("aP1", "vec4"); // ground floor, floor, top band heights, height
  const aP2 = attribute("aP2", "vec4"); // width (x scale), depth (z scale), tint, kind (0 building, 1 penthouse, 2 courtyard roof)
  const p0 = attribute("position", "vec3");
  const tAtlas = texture(atlas.tex);
  const tMeta = texture(atlas.meta);
  const nLayers = atlas.n;
  const S = () => {
    const type = aFace.w;
    const L = aFace.y.mul(select(aFace.z.lessThan(0.5), aP2.x, aP2.y)).max(0.5);
    const uM = aFace.x.mul(L);
    const y = positionWorld.y; // (buildings stand on the ground)
    const isBack = type.greaterThan(0.5).and(type.lessThan(1.5));
    const layer = select(isBack, aP0.y, aP0.x);
    const meta = tMeta.sample(vec2(layer.add(0.5).div(nLayers), 0.5)).level(0);
    const g1 = meta.x;
    const t0 = meta.y;
    const fl = meta.z;
    const wM = meta.w;
    const gH = aP1.x;
    const fH = aP1.y;
    const tH = aP1.z;
    const h = aP1.w;
    const pent = aP2.w.greaterThan(0.5).and(aP2.w.lessThan(1.5));
    // across: whole pictures over the width, or the middle of one on a narrow wall
    const nr = max(round(L.div(wM)), 1.0);
    const narrow = L.lessThan(wM.mul(0.72));
    const uImg = select(narrow, uM.sub(L.mul(0.5)).div(wM).add(0.5), uM.div(L).mul(nr));
    // up: the ground floor, the floors through the picture's own in turn, the top band (a penthouse: one of the
    // picture's floors, its top band over it)
    const yy = y.sub(select(pent, h.sub(fH.add(tH)), 0.0)); // a penthouse's own height, from its floor
    const mid = yy.sub(gH).div(fH);
    const fi = floor(mid);
    const fr = fract(mid);
    const imgF = fi.sub(floor(fi.div(fl)).mul(fl));
    const midV = g1.add(imgF.add(fr).mul(t0.sub(g1).div(fl)));
    const topY = select(pent, fH, h.sub(tH));
    const topV = t0.add(yy.sub(topY).div(tH).clamp(0, 1).mul(float(1).sub(t0)));
    const groundV = yy.div(gH).mul(g1);
    const pentMid = g1.add(fr.add(fl.sub(1.0)).mul(t0.sub(g1).div(fl)));
    const v = select(yy.greaterThan(topY), topV, select(pent, select(yy.lessThan(0.0), float(0.02), pentMid), select(yy.lessThan(gH), groundV, midV)));
    // smooth coordinates for the filter's footprint
    const imgH = wM.mul(1024 / 768);
    const sm = vec2(uM.div(wM), y.div(imgH));
    const photo = tAtlas.sample(vec2(uImg, v)).depth(layer).grad(dFdx(sm), dFdy(sm)).rgb;
    return { type, photo, uM, y, L, h, layer };
  };
  const s0 = S();
  const wallCol = Fn(() => {
    const s = s0;
    const type = s.type;
    const tint = aP2.z;
    const n = normalWorld;
    const wp = positionWorld;
    // party walls: bare rendered brick, stained, the outline of an old neighbour's roof now and then
    const pn = mx_noise_float(wp.mul(vec3(0.4, 0.15, 0.4))).mul(0.5).add(0.5);
    const streak = mx_noise_float(vec3(s.uM.mul(1.3), wp.y.mul(0.05), aP0.w.mul(50.0))).mul(0.5).add(0.5);
    const party = mix(vec3(0.7, 0.64, 0.56), vec3(0.8, 0.76, 0.7), pn).mul(mix(0.85, 1.0, streak)).mul(mix(0.92, 1.05, fract(aP0.w.mul(17.0))));
    const ghost = select(wp.y.lessThan(fract(aP0.w.mul(3.1)).mul(10.0).add(8.0)).and(fract(aP0.w.mul(7.7)).greaterThan(0.5)), 0.9, 1.0);
    // the tint: a building's own wash over the picture's colour
    const washed = s.photo.mul(mix(vec3(1.0), vec3(1.04, 0.98, 0.9), fract(tint.mul(3.7)).mul(0.6))).mul(mix(0.88, 1.08, tint));
    const wall = select(type.greaterThan(1.5), party.mul(ghost), washed);
    // roofs: tiled terraces (faded terracotta or grey), a pale parapet round the edge
    const lp = p0.mul(vec3(aP2.x, 1, aP2.y));
    const edge = min(float(0.5).sub(abs(p0.x)).mul(aP2.x), float(0.5).sub(abs(p0.z)).mul(aP2.y));
    const tile = max(pulse(wp.x.div(0.3), 0.07, float(0.02)), pulse(wp.z.div(0.3), 0.07, float(0.02)));
    const rt = fract(aP0.w.mul(29.3));
    const roofBase = select(rt.lessThan(0.55), mix(vec3(0.62, 0.42, 0.34), vec3(0.72, 0.56, 0.46), pn), select(rt.lessThan(0.85), mix(vec3(0.6, 0.6, 0.58), vec3(0.7, 0.69, 0.66), pn), mix(vec3(0.78, 0.78, 0.76), vec3(0.86, 0.86, 0.84), pn)));
    const roofCol = mix(roofBase.mul(float(1).sub(tile.mul(0.15))), vec3(0.82, 0.8, 0.75), smoothstep(0.55, 0.45, edge)).mul(hash3(floor(wp.mul(0.7))).mul(0.08).add(0.96)).toVar();
    const isRoof = n.y.greaterThan(0.5);
    // a photographed roof terrace on most, tiled along the long side
    if (atlas.roofs.length) {
      const nR = atlas.roofs.length;
      const rl = float(atlas.roofs[0]).add(floor(fract(aP0.w.mul(41.3)).mul(nR)));
      const ru = p0.x.add(0.5);
      const rv = p0.z.add(0.5);
      const wide = aP2.x.greaterThan(aP2.y);
      const nt = max(round(select(wide, aP2.x.div(aP2.y), aP2.y.div(aP2.x))), 1.0);
      const ruv = select(wide, vec2(fract(ru.mul(nt)), rv), vec2(ru, fract(rv.mul(nt))));
      const rsm = vec2(lp.x, lp.z).div(18.0);
      const rphoto = tAtlas.sample(ruv).depth(rl).grad(dFdx(rsm), dFdy(rsm)).rgb;
      // some terraces faded or redone in grey: the photograph's colour taken partly out
      const fade = select(fract(aP0.w.mul(5.1)).lessThan(0.35), 0.55, select(fract(aP0.w.mul(5.1)).lessThan(0.6), 0.25, 0.0));
      const rl0 = dot(rphoto, vec3(0.3, 0.55, 0.15));
      const rp = mix(rphoto, vec3(rl0).mul(vec3(1.02, 1.0, 0.96)), fade);
      roofCol.assign(select(rt.lessThan(0.75), rp.mul(mix(0.9, 1.05, fract(aP0.w.mul(9.7)))), roofCol));
    }
    // courtyard roofs: grey sheet and skylights
    const court = aP2.w.greaterThan(1.5);
    const sheet = mix(vec3(0.36, 0.35, 0.33), vec3(0.5, 0.47, 0.42), pn).mul(mix(0.8, 1.1, mx_noise_float(wp.mul(0.9)).mul(0.5).add(0.5))).mul(float(1).sub(pulse(lp.x.div(1.1), 0.12, float(0.05)).mul(0.12)));
    const sky1 = pulse(lp.x.div(5.0).add(0.25), 0.18, float(0.02)).mul(pulse(lp.z.div(4.0).add(0.1), 0.7, float(0.02)));
    const courtRoof = mix(sheet, vec3(0.32, 0.36, 0.4), sky1.mul(0.8));
    const courtWall = mix(vec3(0.7, 0.66, 0.6), vec3(0.6, 0.56, 0.5), pn);
    const col = select(court, select(isRoof, courtRoof, courtWall), select(isRoof, roofCol, wall));
    // grime at the foot
    return col.mul(mix(0.7, 1.0, smoothstep(0.0, 3.0, wp.y)));
  });
  const glassOf = Fn(() => {
    // windows in the picture: dark and greyish; not on roofs, party walls, courtyard roofs
    const s = s0;
    const lum = dot(s.photo, vec3(0.2126, 0.7152, 0.0722));
    const sat = max(s.photo.r, max(s.photo.g, s.photo.b)).sub(min(s.photo.r, min(s.photo.g, s.photo.b)));
    const g = smoothstep(0.16, 0.06, lum).mul(smoothstep(0.12, 0.04, sat));
    return g.mul(select(s.type.lessThan(1.5).and(normalWorld.y.lessThan(0.5)).and(aP2.w.lessThan(1.5)), 1.0, 0.0));
  });
  const glass = glassOf();
  mat.colorNode = wallCol();
  mat.roughnessNode = mix(0.9, 0.15, glass);
  if (extra.ao) mat.aoNode = extra.ao(positionWorld, normalWorld);
  mat.emissiveNode = Fn(() => {
    // the sky in the windows
    const V = normalize(positionWorld.sub(cameraPosition));
    const R = reflect(V, normalWorld);
    const cosT = dot(normalWorld, V.negate()).clamp(0.0, 1.0);
    const fres = float(0.04).add(float(0.96).mul(pow(float(1).sub(cosT).clamp(0.0, 1.0), 5.0)));
    const env = sky.sky(vec3(R.x, R.y.max(0.02), R.z).normalize());
    return env.mul(fres).mul(glass).mul(0.6);
  })();
  hazeOut(mat);

  // clutter on the roofs (stair huts, tanks, boxes) and the courtyard roofs share a plain material
  const clutterMat = new MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.05 });
  const aC = attribute("aC", "vec4");
  clutterMat.colorNode = Fn(() => {
    const k = aC.x;
    const n = mx_noise_float(positionWorld.mul(0.5)).mul(0.5).add(0.5);
    const hut = mix(vec3(0.62, 0.58, 0.52), vec3(0.78, 0.74, 0.66), n).mul(mix(0.85, 1.0, aC.y));
    const tank = mix(vec3(0.62, 0.62, 0.6), vec3(0.85, 0.85, 0.83), aC.y);
    const box = mix(vec3(0.7, 0.7, 0.68), vec3(0.45, 0.46, 0.47), aC.y);
    return select(k.lessThan(0.5), hut, select(k.lessThan(1.5), tank, box)).mul(mix(0.75, 1.0, smoothstep(0.0, 2.0, positionWorld.y.sub(aC.z))));
  })();
  if (extra.ao) clutterMat.aoNode = extra.ao(positionWorld, normalWorld);
  hazeOut(clutterMat);

  // ---- instances ----
  const cap = lots.length * 2;
  const mkMesh = (g: BufferGeometry, m: MeshStandardNodeMaterial, count: number, attrs: string[]) => {
    const arrays: Record<string, Float32Array> = {};
    for (const a of attrs) {
      arrays[a] = new Float32Array(count * 4);
      g.setAttribute(a, new InstancedBufferAttribute(arrays[a], 4));
    }
    const mesh = new InstancedMesh(g, m, count);
    mesh.count = 0;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return { mesh, arrays };
  };
  const slabs = mkMesh(slab, mat, cap, ["aP0", "aP1", "aP2"]);
  const corners = mkMesh(corner, mat, Math.ceil(lots.length / 4) + 8, ["aP0", "aP1", "aP2"]);
  const frees = mkMesh(free, mat, Math.ceil(lots.length / 4) + 8, ["aP0", "aP1", "aP2"]);
  const huts = mkMesh(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), clutterMat, cap * 2, ["aC"]);
  const tanks = mkMesh(new CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0), clutterMat, cap, ["aC"]);
  const meshes = [slabs.mesh, corners.mesh, frees.mesh, huts.mesh, tanks.mesh];

  const M = new Matrix4();
  const Q = new Quaternion();
  const Y = new Vector3(0, 1, 0);
  const V = new Vector3();
  const Sc = new Vector3();
  // footprints for the height map: centre x, z, half sizes along x and z (world axes), height
  const foot: [number, number, number, number, number][] = [];

  function place() {
    for (const m of meshes) m.count = 0;
    foot.length = 0;
    let s = 77;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const { grid, N } = plan;
    const fronts = atlas.fronts;
    const rears = atlas.rears;
    let lastFront = -1;
    const putB = (target: ReturnType<typeof mkMesh>, pos: Vector3, yaw: number, w: number, h: number, d: number, p0: number[], p1: number[], p2: number[]) => {
      const i = target.mesh.count++;
      Q.setFromAxisAngle(Y, yaw);
      M.compose(pos, Q, Sc.set(w, h, d));
      target.mesh.setMatrixAt(i, M);
      target.arrays.aP0.set(p0, i * 4);
      target.arrays.aP1.set(p1, i * 4);
      target.arrays.aP2.set(p2, i * 4);
      photoRoof = atlas.roofs.length > 0 && p0[3] * 41.3 * 0 + (((p0[3] * 29.3) % 1) + 1) % 1 < 0.75;
      // world-axis half sizes for the height map
      const sw = Math.abs(Math.cos(yaw)) > 0.5;
      foot.push([pos.x, pos.z, (sw ? w : d) / 2, (sw ? d : w) / 2, pos.y + h]);
    };
    const clutter = (target: ReturnType<typeof mkMesh>, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, k: number) => {
      if (target.mesh.count >= target.mesh.instanceMatrix.count) return;
      const i = target.mesh.count++;
      Q.setFromAxisAngle(Y, yaw);
      M.compose(V.set(x, y, z), Q, Sc.set(sx, sy, sz));
      target.mesh.setMatrixAt(i, M);
      target.arrays.aC.set([k, rnd(), y, 0], i * 4);
    };
    const pickFront = () => {
      let f = fronts[Math.floor(rnd() * fronts.length)];
      if (f === lastFront) f = fronts[(fronts.indexOf(f) + 1) % fronts.length];
      lastFront = f;
      return f;
    };
    // a building: floors from the zone, a floor more or less, within the most its lots allow
    const building = (zone: number, capH: number) => {
      const gH = 4.3 + 0.7 * rnd();
      const fH = 3.0 + 0.3 * rnd();
      const tH = 1.2 + 0.6 * rnd();
      let fl = zone + [-1, 0, 0, 0, 1, -2][Math.floor(rnd() * 6)];
      while (fl > 1 && gH + fl * fH + tH > capH) fl--;
      const h = gH + fl * fH + tH;
      // too low for a floor above the shops (under the camera's way): a single storey, shops and a parapet
      if (h > capH + 0.01 && capH >= 4.2) return { gH: capH - 0.6, fH, tH: 0.6, fl: 0, h: capH, ok: true };
      return { gH, fH, tH, fl, h, ok: h <= capH + 0.01 };
    };
    // roof things for a building of footprint w x d (local), at the top h, turned yaw, centred at (x, z)
    let photoRoof = false;
    const roofStuff = (x: number, z: number, yaw: number, w: number, d: number, h: number) => {
      const cs = Math.cos(yaw);
      const sn = Math.sin(yaw);
      const at = (lx: number, lz: number) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
      // the stair hut, toward the back (photographed roofs have their own drawn in: a low one, now and then)
      const [hx, hz] = at((rnd() - 0.5) * w * 0.4, -d * 0.2);
      if (!photoRoof || rnd() < 0.4) clutter(huts, hx, h, hz, 3.2, (photoRoof ? 1.4 : 2.6) + rnd() * 0.6, 3.6, yaw, 0);
      if (photoRoof) return;
      // water tanks, a box or two
      const nt = Math.floor(rnd() * 3);
      for (let k = 0; k < nt; k++) {
        const [tx, tz] = at((rnd() - 0.5) * w * 0.7, (rnd() - 0.5) * d * 0.6);
        clutter(tanks, tx, h, tz, 1.1, 1.3 + rnd() * 0.5, 1.1, 0, 1);
      }
      const nb = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < nb; k++) {
        const [bx, bz] = at((rnd() - 0.5) * w * 0.75, (rnd() - 0.5) * d * 0.7);
        clutter(huts, bx, h, bz, 0.8 + rnd(), 0.6 + rnd() * 0.5, 0.6 + rnd() * 0.6, yaw, 2);
      }
    };
    // flats standing on their own lots (the sixties blocks, the beachfront's lower ones)
    for (const L of lots) {
      if (L.kind !== K.flats || L.h < 6 || L.deep === 2) continue;
      const fl = Math.max(2, Math.round((L.h - 4.6 - 1.5) / 3.1));
      const gH = 4.4 + 0.5 * rnd();
      const fH = 3.0 + 0.2 * rnd();
      const tH = 1.3;
      const h = gH + fl * fH + tH;
      const w = LOT * (0.78 + 0.17 * rnd());
      const d = LOT * (0.6 + 0.3 * rnd());
      const yaw = rnd() < 0.5 ? 0 : Math.PI / 2;
      putB(frees, new Vector3(L.x, 0, L.z), yaw, w, h, d, [pickFront(), 0, fl, rnd()], [gH, fH, tH, h], [w, d, rnd(), 0]);
      roofStuff(L.x, L.z, yaw, w, d, h);
    }
    const NBk = N / 4;
    for (let bi = 0; bi < NBk; bi++)
      for (let bj = 0; bj < NBk; bj++) {
        const lot = (i: number, j: number) => grid[(bi * 4 + i) * N + bj * 4 + j];
        const L00 = lot(0, 0);
        if (!L00) continue;
        const bx = L00.x - STREET / 2 - LOT / 2; // the block's corner (its street centre lines)
        const bz = L00.z - STREET / 2 - LOT / 2;
        const isRing = (i: number, j: number) => lot(i, j).kind === K.ring;
        const anyRing = [0, 1, 2, 3].some((i) => [0, 1, 2, 3].some((j) => isRing(i, j)));
        if (!anyRing) continue;
        const zone = Math.max(...[0, 1, 2, 3].flatMap((i) => [0, 3].map((j) => lot(i, j).sub)).filter((v) => v > 0), 5);
        const x0 = bx + STREET / 2;
        const z0 = bz + STREET / 2;
        const W = BLOCK - STREET; // 80
        // corners
        for (const [i, j] of [
          [0, 0],
          [3, 0],
          [0, 3],
          [3, 3],
        ]) {
          if (!isRing(i, j)) continue;
          const L = lot(i, j);
          const b = building(zone, L.h);
          if (!b.ok && b.h > L.h) continue;
          const sx = i === 0 ? -1 : 1;
          const sz = j === 0 ? -1 : 1;
          const yaw = sx > 0 && sz > 0 ? 0 : sx < 0 && sz > 0 ? -Math.PI / 2 : sx > 0 && sz < 0 ? Math.PI / 2 : Math.PI;
          const pos = new Vector3(L.x, 0, L.z);
          const f = pickFront();
          putB(corners, pos, yaw, LOT, b.h, LOT, [f, rears[Math.floor(rnd() * rears.length)], b.fl, rnd()], [b.gH, b.fH, b.tH, b.h], [LOT, LOT, rnd(), 0]);
          roofStuff(L.x, L.z, yaw, LOT * 0.7, LOT * 0.7, b.h);
        }
        // the sides between the corners: (dir along the side, the street's side) south, north, west, east
        const sides: { lots: [number, number][]; yaw: number; along: [number, number]; start: [number, number]; out: [number, number] }[] = [
          { lots: [[1, 0], [2, 0]], yaw: Math.PI, along: [1, 0], start: [x0 + LOT, z0], out: [0, -1] },
          { lots: [[1, 3], [2, 3]], yaw: 0, along: [1, 0], start: [x0 + LOT, z0 + W], out: [0, 1] },
          { lots: [[0, 1], [0, 2]], yaw: -Math.PI / 2, along: [0, 1], start: [x0, z0 + LOT], out: [-1, 0] },
          { lots: [[3, 1], [3, 2]], yaw: Math.PI / 2, along: [0, 1], start: [x0 + W, z0 + LOT], out: [1, 0] },
        ];
        for (const sd of sides) {
          const ok = sd.lots.map(([i, j]) => isRing(i, j));
          if (!ok[0] && !ok[1]) continue;
          const cuts = ok[0] && ok[1] ? [[40], [20, 20], [14, 26], [26, 14], [13, 13, 14], [10, 15, 15], [16, 24], [12, 14, 14], [18, 22]][Math.floor(rnd() * 9)] : [20];
          let a = ok[0] ? 0 : 20;
          for (const wdt of cuts) {
            // the lots it stands on: its height within all of theirs
            const li = [Math.floor((a + 0.01) / 20), Math.floor((a + wdt - 0.01) / 20)];
            const capH = Math.min(...li.map((k) => lot(...sd.lots[Math.min(1, k)]).h));
            const b = building(zone, capH);
            const dep = 14 + 6 * rnd();
            const mid = a + wdt / 2;
            const cx = sd.start[0] + sd.along[0] * mid - sd.out[0] * (dep / 2);
            const cz = sd.start[1] + sd.along[1] * mid - sd.out[1] * (dep / 2);
            if (b.ok) {
              const f = pickFront();
              const r = rears[Math.floor(rnd() * rears.length)];
              putB(slabs, new Vector3(cx, 0, cz), sd.yaw, wdt, b.h, dep, [f, r, b.fl, rnd()], [b.gH, b.fH, b.tH, b.h], [wdt, dep, rnd(), 0]);
              // a penthouse set back from the front, on some
              if (rnd() < 0.45 && wdt > 11) {
                const pw = wdt - 2;
                const pd = dep - 6.5;
                const ph = b.fH + 1.0;
                const px = cx - sd.out[0] * 1.5;
                const pz = cz - sd.out[1] * 1.5;
                putB(slabs, new Vector3(px, b.h, pz), sd.yaw, pw, ph, pd, [f, r, 1, rnd()], [b.gH, b.fH, 1.0, b.h + ph], [pw, pd, rnd(), 1]);
                roofStuff(px, pz, sd.yaw, pw * 0.8, pd * 0.6, b.h + ph);
              } else roofStuff(cx, cz, sd.yaw, wdt, dep, b.h);
            }
            a += wdt;
          }
        }
        // the courtyard: low roofs over much of it, or a garden
        if ([1, 2].every((i) => [1, 2].every((j) => lot(i, j).kind === K.court))) {
          if (rnd() < 0.6) {
            const n = 2 + Math.floor(rnd() * 3);
            for (let k = 0; k < n; k++) {
              const w = 10 + rnd() * 22;
              const d = 8 + rnd() * 16;
              const cx = x0 + LOT + w / 2 + rnd() * (40 - w);
              const cz = z0 + LOT + d / 2 + rnd() * (40 - d);
              const h = 3.5 + rnd() * 2.5;
              putB(slabs, new Vector3(cx, 0, cz), 0, w, h, d, [0, 0, 0, rnd()], [h, 3, 0.1, h], [w, d, rnd(), 2]);
            }
          }
        }
      }
    for (const m of [slabs, corners, frees, huts, tanks]) {
      m.mesh.instanceMatrix.needsUpdate = true;
      for (const a of Object.keys(m.arrays)) (m.mesh.geometry.getAttribute(a) as InstancedBufferAttribute).needsUpdate = true;
    }
    console.log(`city: ${slabs.mesh.count} parcels, ${corners.mesh.count} corners, ${huts.mesh.count + tanks.mesh.count} roof things`);
  }

  return { meshes, place, foot };
}

export { vec4 };
