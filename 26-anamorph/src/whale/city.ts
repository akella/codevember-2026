// The city world, in metres: blocks 100 m apart with 20 m streets, each block 4 x 4 lots of 20 m, cars in four lanes.
// A sunny coastal city at the end of the afternoon: downtown's towers round the whale, midtown offices and flats, then
// houses with yards and pools, shops on the avenues, parks; a beach, a pier and the sea out past downtown. The plan is
// in city/plan.ts, the ground and sea in city/ground.ts, the buildings in city/buildings.ts, palms, trees, lights and
// parked cars in city/props.ts, the sky and haze in city/sky.ts. `layout` is told for any point whether the swap camera
// sees it inside the whale, and raises the lots there into the whale's towers.
import * as TSL from "three/tsl";
import { Color, DataTexture, RedFormat, LinearFilter, DataUtils, CubeCamera, CubeRenderTarget, HalfFloatType, DirectionalLight, HemisphereLight, InstancedBufferAttribute, InstancedMesh, Mesh, MeshStandardNodeMaterial, Scene, Vector3, type Texture } from "three/webgpu";
import { BLOCK, K, LOT, STREET, makePlan, type Lot, type PlanOpts } from "./city/plan";
import { makeSky } from "./city/sky";
import { coastNode, makeGround } from "./city/ground";
import { makeBuildings } from "./city/buildings";
import { carGeometry, makeCarMaterial, makeProps } from "./city/props";
import { makeContactShadow } from "./car";
import { makeTruck } from "./truck";
import { makeBlocks } from "./city/blocks";
import type { makeAtlas } from "./city/atlas";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, texture, cubeTexture, max: tmax, vec4, perspectiveDepthToViewZ, positionWorld, normalWorld, positionLocal, positionWorldDirection, vec2, vec3, float, fract, floor, abs, mix, smoothstep, min, uniform, select } = T;

export { BLOCK, STREET, LOT };
export const NB = 17; // blocks each way from the middle (o.centre, in blocks)

export type City = ReturnType<typeof makeCity>;

// the second swap's pictures, which the city keeps: the ocean as the swap camera saw it, the hero car's own depth from there
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Art = { ocean: Texture; carDepth: Texture; view: any; proj: any; near: any; far: any; on: any; carAt: any; mural: Texture; muralView: any; muralProj: any };

export function makeCity(o: {
  duration: number;
  heroStreet: number;
  heroX: number;
  skipZ: number[];
  art: Art;
  centre: [number, number];
  downtown: [number, number]; // where the whale's towers stand (the ground the first swap camera sees through it)
  seaDir: [number, number]; // from the first swap camera toward the whale, flat: the sea lies out that way
  coastAt?: number;
  flight: Vector3[]; // the camera's way over the city: buildings kept under it
  atlas: Awaited<ReturnType<typeof makeAtlas>>;
}) {
  const [cbx, cbz] = o.centre;
  const mid = new Vector3(cbx * BLOCK, 0, cbz * BLOCK);
  const scene = new Scene();
  const uTime = uniform(0);
  const uDur = uniform(o.duration);
  const art = o.art;
  const tArt = texture(art.ocean);
  const tCarDepth = texture(art.carDepth);
  const tMural = texture(art.mural);
  const artUV = (wp: any) => {
    const sv = art.view.mul(vec4(wp, 1));
    const clip = art.proj.mul(sv);
    const n2 = clip.xy.div(clip.w);
    const uv = vec2(n2.x.mul(0.5).add(0.5), n2.y.mul(-0.5).add(0.5));
    const edge = min(min(uv.x, float(1).sub(uv.x)), min(uv.y, float(1).sub(uv.y)));
    return { sv, uv, edge, inside: smoothstep(0.0, 0.002, edge).mul(select(clip.w.greaterThan(0), 1.0, 0.0)) };
  };
  const muralZ = o.heroStreet * BLOCK - STREET / 2 - 0.6; // the facade across the street from the camera
  const mBlock = Math.floor(o.heroX / BLOCK) * BLOCK;
  const uMural = uniform(new Vector3(mBlock + STREET / 2, mBlock + BLOCK - STREET / 2, muralZ));

  // ---- the plan ----
  const popts: PlanOpts = {
    centre: o.centre,
    nb: NB,
    downtown: o.downtown,
    seaDir: o.seaDir,
    coastAt: o.coastAt ?? 270,
    heroStreet: o.heroStreet,
    heroX: o.heroX,
    corridor: { z: 0, x0: 0, x1: 0, half: 0, cap: 1e9 },
  };
  const plan = makePlan(popts);
  const lots = plan.lots;
  // keep under the flight: a lot the camera's way passes over (or within 8 m of) stays 12 m below it
  {
    const cell = 20;
    const near = new Map<string, Vector3[]>();
    for (const p of o.flight) {
      const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
      if (!near.has(k)) near.set(k, []);
      near.get(k)!.push(p);
    }
    for (const L of lots) {
      if (L.h <= 0) continue;
      let lim = Infinity;
      const cx = Math.floor(L.x / cell);
      const cz = Math.floor(L.z / cell);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const p of near.get(`${cx + a},${cz + b}`) ?? []) {
            const dx = Math.max(Math.abs(p.x - L.x) - LOT / 2, 0);
            const dz = Math.max(Math.abs(p.z - L.z) - LOT / 2, 0);
            if (Math.hypot(dx, dz) < 8) lim = Math.min(lim, p.y - 12);
          }
      if (L.h > lim) {
        L.h = Math.max(4, lim * (0.75 + 0.25 * L.seed));
        if (L.kind === K.tower) L.kind = K.office;
      }
    }
  }
  const base = lots.map((L) => ({ h: L.h, kind: L.kind, deep: L.deep }));

  // ---- light and air: a low warm sun from the side, the sea glittering under it ----
  const sky = makeSky();
  const [sx, sz] = o.seaDir;
  const az = -1.11; // radians round from the first swap's heading: behind and left of the flight out, across the swap view
  const el = 0.4;
  const sunDir = new Vector3(Math.cos(az) * sx - Math.sin(az) * sz, 0, Math.sin(az) * sx + Math.cos(az) * sz).normalize().multiplyScalar(Math.cos(el)).setY(Math.sin(el));
  sky.uSun.value.copy(sunDir);
  const sun = new DirectionalLight(new Color(1.0, 0.68, 0.42), 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -1900;
  sc.right = sc.top = 1900;
  sc.near = 10;
  sc.far = 5000;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.8;
  sun.position.copy(sunDir).multiplyScalar(2500).add(mid);
  sun.target.position.copy(mid);
  scene.add(sun, sun.target);
  scene.add(new HemisphereLight(new Color(0.42, 0.55, 0.88), new Color(0.46, 0.36, 0.26), 1.35));
  scene.backgroundNode = sky.sky(positionWorldDirection);
  const hazeOut = (m: MeshStandardNodeMaterial) => {
    m.outputNode = Fn(() => {
      const hz = sky.haze();
      return vec4(mix(T.output.rgb, hz.col, hz.f), T.output.a);
    })();
  };

  // ---- what glass sees: the city captured once into a cube from over downtown's middle, looked up box-projected (the
  // ray from the glass carried out to a box round downtown, the cube read toward where it gets to), so a tower shows its
  // neighbours roughly where they stand; before the capture, the sky above and a dark street below ----
  const envRT = [new CubeRenderTarget(512, { type: HalfFloatType }), new CubeRenderTarget(4, { type: HalfFloatType })];
  const envCam = new CubeCamera(2, 9000, envRT[0] as never);
  const envAt = new Vector3(Math.round(o.downtown[0] / BLOCK) * BLOCK, 230, Math.round(o.downtown[1] / BLOCK) * BLOCK);
  envCam.position.copy(envAt);
  const uEnvOn = uniform(0);
  const uEnvC = uniform(envAt.clone());
  const boxMin = uniform(new Vector3(envAt.x - 1500, -2, envAt.z - 1500));
  const boxMax = uniform(new Vector3(envAt.x + 1500, 700, envAt.z + 1500));
  const envTex = cubeTexture(envRT[1].texture);
  const env = (P: any, R: any) => {
    const Rs = R.add(select(R.greaterThanEqual(0.0), vec3(1e-4), vec3(-1e-4)));
    const t1 = boxMax.sub(P).div(Rs);
    const t2 = boxMin.sub(P).div(Rs);
    const tf = tmax(t1, t2);
    const t = min(min(tf.x, tf.y), tf.z).max(0.0);
    const hit = P.add(R.mul(t));
    const dir = hit.sub(uEnvC);
    const cap = envTex.sample(dir).rgb;
    const skyC = sky.sky(vec3(R.x, R.y.max(0.02), R.z).normalize());
    const street = mix(vec3(0.16, 0.14, 0.13), vec3(0.32, 0.27, 0.23), smoothstep(-0.3, 0.0, R.y));
    const before = mix(street, skyC, smoothstep(-0.02, 0.06, R.y));
    return select(uEnvOn.greaterThan(0.5), cap, before);
  };

  // ---- the ground and the sea ----
  const G = makeGround(popts, plan, sky, o.duration, env, { min: boxMin, max: boxMax });
  hazeOut(G.ground.material as MeshStandardNodeMaterial);
  scene.add(G.ground, G.sea);

  // ---- light the sky does not reach: a height map of every building (2 m), and from it how much of the sky a point
  // sees: walls look out along their normal (and either side of it) for how high the buildings across rise, roofs and
  // the ground all round. It darkens only the sky's light (the sun has its shadow map): the bottoms of streets, the
  // courtyards, the feet of walls ----
  const HM = { x0: (cbx - NB) * BLOCK - 100, z0: (cbz - NB) * BLOCK - 100, size: NB * 2 * BLOCK + 200, res: 1800 };
  const hData = new Uint16Array(HM.res * HM.res);
  const hTex = new DataTexture(hData, HM.res, HM.res, RedFormat, HalfFloatType);
  hTex.magFilter = hTex.minFilter = LinearFilter;
  const tH = texture(hTex);
  const Hat = (xz: any) => tH.sample(xz.sub(vec2(HM.x0, HM.z0)).div(HM.size)).level(0).x;
  const ao = Fn(([wp, n]: any[]) => {
    const vis = float(1).toVar();
    T.If(abs(n.y).lessThan(0.5), () => {
      const nh = vec2(n.x, n.z);
      const d0 = nh.div(tmax(nh.length(), 1e-4));
      let acc: any = float(0);
      for (const a of [-0.75, 0, 0.75]) {
        const dir = vec2(d0.x.mul(Math.cos(a)).sub(d0.y.mul(Math.sin(a))), d0.x.mul(Math.sin(a)).add(d0.y.mul(Math.cos(a))));
        let e: any = float(0);
        for (const d of [1.5, 4, 9, 20, 45, 100]) e = tmax(e, Hat(wp.xz.add(dir.mul(d))).sub(wp.y).div(d));
        acc = acc.add(e.div(e.mul(e).add(1).sqrt()));
      }
      vis.assign(float(1).sub(acc.div(3).mul(0.7)));
    }).Else(() => {
      let acc: any = float(0);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + 0.2;
        let e: any = float(0);
        for (const d of [2, 6, 15, 40, 100]) e = tmax(e, Hat(wp.xz.add(vec2(Math.cos(a) * d, Math.sin(a) * d))).sub(wp.y.add(0.3)).div(d));
        acc = acc.add(e.div(e.mul(e).add(1).sqrt()));
      }
      vis.assign(float(1).sub(acc.div(8).mul(0.65)));
    });
    return vis;
  });
  const rasterHeights = (rects: [number, number, number, number, number][]) => {
    const f = new Float32Array(HM.res * HM.res);
    const k = HM.res / HM.size;
    for (const [cx, cz, hx, hz, h] of rects) {
      const i0 = Math.max(0, Math.floor((cx - hx - HM.x0) * k));
      const i1 = Math.min(HM.res - 1, Math.ceil((cx + hx - HM.x0) * k) - 1);
      const j0 = Math.max(0, Math.floor((cz - hz - HM.z0) * k));
      const j1 = Math.min(HM.res - 1, Math.ceil((cz + hz - HM.z0) * k) - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (f[j * HM.res + i] < h) f[j * HM.res + i] = h;
    }
    for (let i = 0; i < f.length; i++) hData[i] = DataUtils.toHalfFloat(f[i]);
    hTex.needsUpdate = true;
  };

  (G.ground.material as MeshStandardNodeMaterial).aoNode = ao(positionWorld, vec3(0, 1, 0));

  // ---- buildings, with the mural over its wall ----
  const muralOn = (wp: any, n: any) => select(n.z.greaterThan(0.5).and(abs(wp.z.sub(uMural.z)).lessThan(0.4)).and(wp.x.greaterThan(uMural.x)).and(wp.x.lessThan(uMural.y)), 1.0, 0.0);
  const muralPhoto = (wp: any) => {
    // the long picture: the ocean from the second swap point, looking square at this wall, over the whole block
    const clip = art.muralProj.mul(art.muralView.mul(vec4(wp, 1)));
    const n2 = clip.xy.div(clip.w);
    const uv = vec2(n2.x.mul(0.5).add(0.5), n2.y.mul(-0.5).add(0.5));
    return tMural.sample(uv).rgb;
  };
  const B = makeBuildings(lots, sky, { onWall: muralOn, photo: muralPhoto, top: 14 }, art, env, o.atlas);
  for (const m of B.meshes) (m.material as MeshStandardNodeMaterial).aoNode = ao(positionWorld, normalWorld);
  scene.add(...B.meshes);
  // the Eixample's blocks: rings of buildings round courtyards
  const E = makeBlocks(lots, plan, o.atlas, sky, hazeOut, { ao });
  scene.add(...E.meshes);

  // ---- palms, trees, street lights, parked cars, roof machinery, the pier ----
  const P = makeProps(popts, lots, { N: plan.N, bx0: plan.bx0, bz0: plan.bz0, nb: NB, centre: o.centre }, plan.coast, sky);
  scene.add(P.group);

  // ---- traffic: every street, four lanes, positions from time in the vertex stage. Each lane repeats every |v| x
  // duration metres, so after one loop every car is where it started. Four meshes: along x or z, either way. ----
  const span = NB * 2 * BLOCK;
  const coastAt = coastNode(popts);
  const carMat = (axis: "x" | "z") => {
    const m = makeCarMaterial(sky, "aProp");
    const aCar = attribute("aCar", "vec4");
    const per = abs(aCar.y).mul(uDur);
    const along = fract(aCar.z.add(aCar.y.mul(uTime)).div(per)).add(floor(aCar.w)).mul(per).sub(span / 2).add((axis === "x" ? cbx : cbz) * BLOCK);
    m.positionNode = Fn(() => {
      const off = axis === "x" ? vec3(along, 0, aCar.x) : vec3(aCar.x, 0, along);
      // none on the beach or in the sea
      const dry = select(coastAt(off.xz).lessThan(-34.0), 1.0, 0.0);
      return positionLocal.mul(dry).add(off);
    })();
    m.emissiveNode = Fn(() => {
      const f = positionLocal.x; // the geometry is turned so its front leads
      const lamp = select(positionLocal.y.lessThan(0.85).and(positionLocal.y.greaterThan(0.5)), 1.0, 0.0);
      return select(f.greaterThan(2.2), vec3(2.0, 1.9, 1.6), select(f.lessThan(-2.2), vec3(1.6, 0.06, 0.03), vec3(0))).mul(lamp);
    })();
    hazeOut(m);
    return m;
  };
  for (const axis of ["x", "z"] as const)
    for (const dirn of [1, -1]) {
      const g = carGeometry();
      // front at +x in the geometry: turn it to lead along its way (positionLocal stays the unturned one for lamps... it
      // is turned here, so read the lamps by the turned axis)
      const yaw = axis === "x" ? (dirn > 0 ? 0 : Math.PI) : dirn > 0 ? -Math.PI / 2 : Math.PI / 2;
      g.rotateY(yaw);
      const list: number[] = [];
      const cols: number[] = [];
      let s = axis === "x" ? 1 : 2;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      for (let k = (axis === "x" ? cbz : cbx) - NB; k <= (axis === "x" ? cbz : cbx) + NB; k++)
        for (const lane of dirn > 0 ? [1.75, 5.25] : [-1.75, -5.25]) {
          const v = dirn * (11 + rnd() * 5) * (Math.abs(lane) > 4 ? 0.85 : 1);
          const per = Math.abs(v) * o.duration;
          const n = 1 + Math.floor(rnd() * 2.2);
          const ph = [rnd(), rnd(), rnd()];
          const cc = [rnd(), rnd(), rnd()];
          // the hero's street, and the crossings it drives through, are kept clear
          if ((axis === "x" && k === o.heroStreet) || (axis === "z" && o.skipZ.includes(k))) continue;
          for (let j = 0; j < Math.ceil(span / per); j++)
            for (let c = 0; c < n; c++) {
              list.push(k * BLOCK + (axis === "x" ? lane : -lane), v, ph[c] * per, 0.5 + j);
              cols.push(cc[c], 0, 0, 0);
            }
        }
      g.setAttribute("aCar", new InstancedBufferAttribute(new Float32Array(list), 4));
      g.setAttribute("aProp", new InstancedBufferAttribute(new Float32Array(cols), 4));
      const m = carMat(axis);
      // lamps by the way it drives: the turned geometry's leading end
      m.emissiveNode = Fn(() => {
        const f = axis === "x" ? positionLocal.x.mul(dirn) : positionLocal.z.mul(dirn);
        const lamp = select(positionLocal.y.lessThan(0.85).and(positionLocal.y.greaterThan(0.5)), 1.0, 0.0);
        return select(f.greaterThan(2.2), vec3(2.0, 1.9, 1.6), select(f.lessThan(-2.2), vec3(1.6, 0.06, 0.03), vec3(0))).mul(lamp);
      })();
      const mesh = new InstancedMesh(g, m, list.length / 4);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      scene.add(mesh);
    }

  // ---- the hero: a fish-market truck (truck.ts), front at +x in its own frame, the box's side the fish's canvas; its
  // paint and wrap wear the ocean picture where the swap camera saw it, under the clearcoat so they still mirror the sky ----
  const car = makeTruck({ sun: sunDir });
  const wear = (m: { color: Color; colorNode: unknown }, k: number) => {
    const base = vec3(...m.color.toArray());
    m.colorNode = Fn(() => {
      const at = art.carAt.mul(vec4(positionLocal, 1)).xyz;
      const A = artUV(at);
      const zd = perspectiveDepthToViewZ(tCarDepth.sample(A.uv).x, art.near, art.far);
      const seen = smoothstep(zd.sub(0.35), zd.sub(0.08), A.sv.z).mul(A.inside).mul(art.on);
      return select(seen.greaterThan(0.0), mix(base, tArt.sample(A.uv).rgb, seen.mul(k)), base);
    })();
  };
  wear(car.materials.paint, 0.88);
  wear(car.materials.wrap, 0.96);
  // the windows under perforated film, as on wrapped trucks: the print through them, fainter
  wear(car.materials.glass, 0.55);
  const hero = new Mesh(car.geometry, car.materials.list);
  hero.castShadow = true;
  hero.receiveShadow = true;
  hero.layers.enable(2);
  const contact = makeContactShadow(car.length, car.width);
  contact.castShadow = false;
  contact.position.x = car.midX;
  hero.add(contact);
  hero.rotation.y = Math.PI; // it drives toward -x
  scene.add(hero);

  // heights: the plan's; the lots whose ground the swap camera sees inside the whale become its towers, each as tall as
  // its whole outline stays inside the whale, any lower; every other lot kept below the whale's outline
  const whaleSet = new Set<Lot>();
  function layout(inside: (x: number, y: number, z: number) => boolean) {
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const lines = [
      [0, 0],
      [-0.42, -0.42],
      [0.42, -0.42],
      [-0.42, 0.42],
      [0.42, 0.42],
    ];
    const step = 3;
    const HMAX = 420;
    whaleSet.clear();
    lots.forEach((L, i) => {
      L.h = base[i].h;
      L.kind = base[i].kind;
      L.deep = base[i].deep;
    });
    let wet = -1e9;
    for (const L of lots) {
      const r = rnd();
      if (inside(L.x, 0.5, L.z)) {
        let top = HMAX;
        for (const [a, b] of lines) {
          const x = L.x + a * LOT;
          const z = L.z + b * LOT;
          if (!inside(x, 0.5, z)) continue;
          let y = 0;
          while (y < top && inside(x, y + step, z)) y += step;
          top = Math.min(top, y);
        }
        L.h = Math.max(6, top * (0.82 + 0.18 * r));
        L.kind = K.tower;
        whaleSet.add(L);
        wet = Math.max(wet, L.coast);
        // a building over both lots of its parcel is split, each its own
        if (L.deep) {
          const dz = L.deep === 1 ? -L.face : L.face;
          const other = plan.grid[L.cx * plan.N + L.cz + dz];
          if (other) other.deep = 0;
          L.deep = 0;
        }
      } else if (L.h > 0) {
        let h = L.h;
        for (const [a, b] of lines) {
          const x = L.x + a * LOT;
          const z = L.z + b * LOT;
          let y = 0;
          while (y < h && !inside(x, y + step, z)) y += step;
          h = Math.min(h, Math.max(y - step, 3));
        }
        L.h = h;
      }
      // the wall that takes the mural: tall and plain
      if (L.kind === K.mural) L.h = 14; // one even wall, the painting up to its coping
    }
    B.place((L) => (whaleSet.has(L) ? 1 : 0));
    E.place();
    P.placeRoofs(
      (L) => L.h,
      (L) => B.foot.get(L) ?? [LOT - 2, LOT - 2, L.z],
    );
    plan.write();
    // the height map for the sky's light
    const rects: [number, number, number, number, number][] = [...E.foot];
    for (const L of lots) {
      const f = B.foot.get(L);
      if (f && L.h > 0) rects.push([L.x, f[2], f[0] / 2, f[1] / 2, L.h]);
    }
    rasterHeights(rects);
    if (whaleSet.size) console.log(`city: ${whaleSet.size} whale lots, nearest the shore ${(-wet).toFixed(0)} m in`);
    return whaleSet.size;
  }
  layout(() => false);

  return {
    scene,
    layout,
    hero,
    /** the hero truck's room, for the swap pass: along its own x from its origin, up, and half its width (mirrors too) */
    heroBox: { mid: car.midX, halfLen: car.length / 2 + 0.1, height: car.height + 0.15, halfWidth: car.width / 2 + 0.4 },
    mural: { x0: mBlock + STREET / 2, x1: mBlock + BLOCK - STREET / 2, z: muralZ, top: 14 },
    // the sun stays put: it was set from the first swap's view, which the turn already includes
    setTurn(_turn: number) {},
    // capture what the glass sees (after a layout): first with the sky in the glass, then once more with the city in it
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    uEnvOn,
    captureEnv(renderer: any) {
      hero.visible = false;
      uEnvOn.value = 0;
      envTex.value = envRT[1].texture;
      envCam.renderTarget = envRT[0] as never;
      envCam.update(renderer, scene);
      hero.visible = true;
      envTex.value = envRT[0].texture;
      uEnvOn.value = 1;
    },
    update(sec: number, lights: number, heroAt: Vector3) {
      uTime.value = sec;
      sky.uTime.value = sec;
      G.update(sec);
      B.setLights(lights);
      hero.position.copy(heroAt);
      hero.updateMatrixWorld(true);
    },
  };
}

export { normalWorld, positionWorld };
