// Buildings: a few shapes (box, setback, podium, crown, octagon for towers; gable and hip roofed houses), instanced,
// and one facade shader for all of them that draws by kind: curtain walls of tinted glass that mirror the sky, ribbon
// windows on offices, punched windows and balconies on flats, storefronts with awnings on shops, stucco and tiles on
// houses; roofs with parapets and gravel; darker toward the foot. aInfo = kind, seed, height, whale.
import * as TSL from "three/tsl";
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshPhysicalNodeMaterial, Quaternion, Vector3 } from "three/webgpu";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { K, LOT, type Lot } from "./plan";
import { pulse } from "./ground";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, float, floor, fract, abs, max, mix, smoothstep, select, sin, dot, fwidth, attribute, positionWorld, normalWorld, cameraPosition, normalize, reflect, pow, uniform, mx_noise_float } = T;

const hash3 = Fn(([p]: any[]) => fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))).mul(43758.5453)));

// ---- shapes, in a unit box (x, z in -0.5..0.5, y 0..1) ----
const stack = (tiers: [number, number, number][]) =>
  mergeGeometries(tiers.map(([y0, y1, s]) => new BoxGeometry(s, y1 - y0, s).translate(0, (y0 + y1) / 2, 0).toNonIndexed()))!;
function octagon() {
  const g = new CylinderGeometry(0.5, 0.5, 1, 8, 1).translate(0, 0.5, 0).rotateY(Math.PI / 8).toNonIndexed();
  g.computeVertexNormals();
  return g;
}
// houses in metres: walls w x d x wh, a roof over them (ridge along x), eaves out ov
function house(w: number, d: number, wh: number, rh: number, hip: boolean) {
  const walls = new BoxGeometry(w, wh, d).translate(0, wh / 2, 0).toNonIndexed();
  const ov = 0.55;
  const W = w / 2 + ov;
  const D = d / 2 + ov;
  const y0 = wh - 0.05;
  const y1 = wh + rh;
  const r = hip ? W * 0.45 : W;
  const P: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => P.push(...a, ...b, ...c);
  const quad = (a: number[], b: number[], c: number[], d2: number[]) => {
    tri(a, b, c);
    tri(a, c, d2);
  };
  // two slopes
  quad([-W, y0, D], [W, y0, D], [r, y1, 0], [-r, y1, 0]);
  quad([W, y0, -D], [-W, y0, -D], [-r, y1, 0], [r, y1, 0]);
  if (hip) {
    tri([W, y0, D], [W, y0, -D], [r, y1, 0]);
    tri([-W, y0, -D], [-W, y0, D], [-r, y1, 0]);
  } else {
    tri([w / 2, y0, d / 2], [w / 2, y0, -d / 2], [w / 2, y1, 0]);
    tri([-w / 2, y0, -d / 2], [-w / 2, y0, d / 2], [-w / 2, y1, 0]);
  }
  // under the eaves
  quad([-W, y0, -D], [W, y0, -D], [W, y0, D], [-W, y0, D]);
  const roof = new BufferGeometry();
  roof.setAttribute("position", new Float32BufferAttribute(P, 3));
  roof.computeVertexNormals();
  roof.setAttribute("uv", new Float32BufferAttribute(new Float32Array((P.length / 3) * 2), 2));
  // a chimney or a porch roof for some
  return mergeGeometries([walls, roof])!;
}

export function makeBuildings(lots: Lot[], sky: any, mural: { onWall: (wp: any, n: any) => any; photo: (wp: any) => any; top: number }, art: { on: any }, env: (p: any, r: any) => any, atlas?: { tex: any; meta: any; n: number; towers: number[] }) {
  const TOP = mural.top;
  const uLights = uniform(0.25);
  // ---- the facade ----
  const mat = new MeshPhysicalNodeMaterial({ roughness: 0.85, metalness: 0 });
  const aInfo = attribute("aInfo", "vec4");
  const kind = aInfo.x;
  const seed = aInfo.y;
  const whale = aInfo.w;
  const is = (k: number) => abs(kind.sub(k)).lessThan(0.5);
  const pal = (k: any, cols: number[][]) => {
    let c: any = vec3(...cols[0]);
    for (let i = 1; i < cols.length; i++) c = select(k.greaterThan(i / cols.length), vec3(...cols[i]), c);
    return c;
  };
  // shared pieces of the facade, worked out once per fragment
  const F = () => {
    const wp = positionWorld;
    const n = normalWorld;
    const u = dot(wp.xz, vec2(n.z.negate(), n.x)); // along the wall
    const y = wp.y;
    const roof = n.y.greaterThan(0.5);
    const k1 = fract(seed.mul(7.13));
    const k2 = fract(seed.mul(31.7));
    return { wp, n, u, y, roof, k1, k2 };
  };
  // glass, mirrors: the sky reflected, strongest at grazing angles, a little less low down (it sees the city there)
  const mirror = (n: any, y: any, tint: any, strength: any, f0: any) => {
    const V = normalize(positionWorld.sub(cameraPosition));
    const R = reflect(V, n);
    const cosT = dot(n, V.negate()).clamp(0.0, 1.0);
    const fres = f0.add(float(1).sub(f0).mul(pow(float(1).sub(cosT).max(0.0), 5.0)));
    // the city round it (a captured cube, box-projected), or the sky and a dark street before there is one
    const seen = env(positionWorld, R);
    return seen.mul(tint).mul(fres.mul(strength)).mul(mix(0.55, 1.0, smoothstep(5.0, 60.0, y)));
  };
  // the facade by kind, as plain expressions (each kind worked out, the right one picked), built once and shared by the
  // colour, roughness and emissive slots
  const { u, y, roof, k1, k2, n } = F();
  const fu = fwidth(u).max(0.002);
  const fy = fwidth(y).max(0.002);
  type Part = { col: any; glass: any; tint: any; cell: any; body?: any };
  // towers, five kinds by seed: light stone with deep windows, warm concrete with ribbons, and curtain walls of blue,
  // teal-green or bronze glass; floors banded by spandrels. The whale's own towers are all one blue glass.
  const tower = ((): Part => {
    // three families: curtain walls of mirror glass (blue, green, silver, bronze, gold), white towers of flats with
    // balconies all round every floor (the beachfront's), and a few of stone with deep windows. The whale's own towers
    // are all one blue glass; aInfo.w 0.25 asks for a white one.
    const white = whale.greaterThan(0.2).and(whale.lessThan(0.5)).or(k2.greaterThan(0.6).and(k2.lessThan(0.84)).and(whale.lessThan(0.2))).or(whale.greaterThan(0.5).and(k2.greaterThan(0.62)));
    const stone = k2.greaterThan(0.84).and(whale.lessThan(0.2));
    const glassT = white.not().and(stone.not());
    // glass: thin mullions, a slab band each floor
    const fh = 3.7;
    const mw = mix(1.35, 1.7, k1);
    const mull = pulse(u.div(mw), 0.04, fu.div(mw));
    const band = pulse(y.div(fh).add(0.04), 0.08, fy.div(fh));
    const metal = pal(k1, [[0.25, 0.27, 0.3], [0.62, 0.63, 0.64], [0.12, 0.13, 0.14], [0.5, 0.45, 0.36]]);
    const gl = pal(fract(k2.mul(5.3)), [[0.3, 0.5, 0.7], [0.32, 0.56, 0.52], [0.75, 0.6, 0.38], [0.62, 0.7, 0.76], [0.22, 0.32, 0.5], [0.85, 0.72, 0.42]]);
    const gTint = select(whale.greaterThan(0.5), vec3(0.34, 0.56, 0.78), gl);
    const gCol = mix(gTint.mul(0.06), metal, max(mull, band.mul(0.6)));
    const gGlass = float(1).sub(mull).mul(float(1).sub(band.mul(0.35)));
    // white flats: a balcony slab every floor, glass railings, the doors set back in the slab's shade, a fin between flats
    const fW = 3.0;
    const yf = fract(y.div(fW));
    const slabW = pulse(y.div(fW), 0.11, fy.div(fW));
    const rail = pulse(y.div(fW).sub(0.11), 0.34, fy.div(fW));
    const flatW = mix(6.5, 8.5, k1);
    const fin = pulse(u.div(flatW), 0.05, fu.div(flatW));
    const frame = pulse(u.div(1.6), 0.06, fu.div(1.6));
    const hf = hash3(vec3(floor(u.div(flatW)), floor(y.div(fW)), seed.mul(311.0)));
    const shade = smoothstep(0.55, 1.0, yf).mul(0.55).add(0.25); // the balcony's depth: darker up under the next slab
    const awn = pal(fract(hf.mul(9.1)), [[0.15, 0.35, 0.6], [0.8, 0.45, 0.15], [0.2, 0.5, 0.45], [0.85, 0.85, 0.8], [0.6, 0.15, 0.12]]);
    const back = mix(mix(vec3(0.07, 0.08, 0.09), vec3(0.8, 0.78, 0.72), frame), awn, select(hf.greaterThan(0.86), smoothstep(0.45, 0.5, yf), 0.0));
    const recess = back.mul(float(1).sub(shade));
    let wCol = select(fin.greaterThan(0.5), vec3(0.9, 0.89, 0.86), mix(mix(recess, recess.mul(vec3(0.85, 0.95, 0.95)).add(0.04), rail), vec3(0.93, 0.92, 0.89), slabW));
    let wGlass = float(1).sub(fin).mul(float(1).sub(slabW)).mul(mix(0.25, 0.6, rail)).mul(float(1).sub(frame));
    // photographed white towers, when there are: the picture's floors repeated up, its bays across
    if (atlas && atlas.towers.length) {
      const tA = T.texture(atlas.tex);
      const tM = T.texture(atlas.meta);
      const layer = float(atlas.towers[0]).add(floor(fract(seed.mul(17.3)).mul(atlas.towers.length)));
      const meta = tM.sample(vec2(layer.add(0.5).div(atlas.n), 0.5)).level(0);
      const sm = vec2(u.div(meta.w), y.div(meta.z.mul(3.0)));
      const ph = tA.sample(vec2(fract(sm.x), fract(sm.y))).depth(layer).grad(T.dFdx(sm), T.dFdy(sm)).rgb;
      wCol = ph;
      const lum = dot(ph, vec3(0.2126, 0.7152, 0.0722));
      wGlass = smoothstep(0.45, 0.2, lum).mul(0.5);
    }
    // stone: deep windows
    const sw = mix(1.6, 2.0, k1);
    const sWin = pulse(u.div(sw), 0.55, fu.div(sw)).mul(pulse(y.div(fh).add(0.12), 0.62, fy.div(fh)));
    const stoneC = pal(k1, [[0.86, 0.82, 0.74], [0.8, 0.72, 0.6], [0.9, 0.88, 0.84], [0.74, 0.66, 0.58]]);
    const sCol = mix(stoneC, vec3(0.05, 0.055, 0.06), sWin);
    const col = select(glassT, gCol, select(white, wCol, sCol));
    const glass = select(glassT, gGlass, select(white, wGlass, sWin.mul(0.8)));
    const tint = select(glassT, gTint, vec3(0.5, 0.56, 0.6));
    const cellG = vec3(floor(u.div(mw)), floor(y.div(fh)), seed.mul(977.0));
    return { col, glass, tint, body: select(glassT, vec3(0.0), vec3(-1)), cell: cellG };
  })();
  const towerGlass = whale.greaterThan(0.5).and(k2.lessThan(0.62)).or(k2.lessThan(0.6).and(whale.lessThan(0.2)));
  // offices: ribbon windows, concrete or metal spandrels
  const office = ((): Part => {
    const fh = 3.8;
    const g = pulse(y.div(fh).add(0.05), 0.6, fy.div(fh)).mul(float(1).sub(pulse(u.div(1.5), 0.06, fu.div(1.5))));
    const wall = pal(k1, [[0.82, 0.8, 0.74], [0.62, 0.62, 0.62], [0.78, 0.7, 0.58], [0.3, 0.32, 0.34]]);
    const tint = pal(k2, [[0.35, 0.5, 0.6], [0.4, 0.55, 0.5], [0.5, 0.45, 0.38]]);
    return { col: mix(wall, tint.mul(0.1), g), glass: g, tint, cell: vec3(floor(u.div(1.5)), floor(y.div(fh)), seed.mul(977.0)) };
  })();
  // flats and hotels: punched windows, balconies on some
  const flats = ((): Part => {
    const fh = 3.05;
    const ww = mix(3.0, 3.8, k1);
    const win = pulse(u.div(ww).add(0.25), 0.48, fu.div(ww)).mul(pulse(y.div(fh).sub(0.28), 0.5, fy.div(fh)));
    const wall = pal(k1, [[0.93, 0.89, 0.8], [0.92, 0.74, 0.58], [0.85, 0.86, 0.82], [0.62, 0.36, 0.26], [0.74, 0.84, 0.82], [0.96, 0.8, 0.68], [0.74, 0.7, 0.62], [0.95, 0.9, 0.7]]);
    const balc = select(k2.greaterThan(0.45), 1.0, 0.0);
    const slab = pulse(y.div(fh).add(0.03), 0.07, fy.div(fh)).mul(balc);
    const rail = pulse(y.div(fh), 0.3, fy.div(fh)).mul(pulse(u.div(0.12), 0.35, fu.div(0.12))).mul(balc).mul(0.45);
    const c = mix(mix(mix(wall, vec3(0.05, 0.06, 0.07), win), wall.mul(1.08), slab), vec3(0.15, 0.16, 0.17), rail);
    return { col: c, glass: win, tint: vec3(0.4, 0.5, 0.58), cell: vec3(floor(u.div(ww)), floor(y.div(fh)), seed.mul(977.0)) };
  })();
  // shops (and the mural's warehouse, plain): storefront, awning, sign band
  const shop = ((): Part => {
    const plain = select(is(K.mural), 0.0, 1.0);
    const wall = pal(k1, [[0.95, 0.94, 0.9], [0.62, 0.86, 0.8], [0.96, 0.7, 0.6], [0.98, 0.86, 0.5], [0.78, 0.82, 0.9], [0.86, 0.78, 0.7]]);
    const g = plain.mul(smoothstep(3.6, 3.55, y)).mul(smoothstep(0.35, 0.4, y)).mul(float(1).sub(pulse(u.div(2.4), 0.05, fu.div(2.4))));
    const awn = plain.mul(smoothstep(3.6, 3.65, y)).mul(smoothstep(4.3, 4.25, y));
    const awc = pal(k2, [[0.75, 0.15, 0.12], [0.1, 0.35, 0.55], [0.15, 0.45, 0.3], [0.85, 0.6, 0.1]]);
    const sign = plain.mul(smoothstep(4.5, 4.55, y)).mul(smoothstep(5.6, 5.55, y)).mul(select(fract(u.div(14.0)).lessThan(0.55), 1.0, 0.0));
    const c = mix(mix(mix(wall, vec3(0.06, 0.07, 0.08), g), mix(awc, vec3(0.92), pulse(u.div(0.9), 0.5, fu.div(0.9)).mul(0.7)), awn), pal(k2, [[0.1, 0.1, 0.12], [0.9, 0.9, 0.85], [0.6, 0.12, 0.1]]), sign);
    return { col: c, glass: g, tint: vec3(0.45, 0.5, 0.55), cell: vec3(floor(u.div(2.4)), 0.0, seed.mul(977.0)) };
  })();
  // houses: stucco, windows with white frames; tiles down the roof
  const home = ((): Part => {
    const wall = pal(k1, [[0.95, 0.92, 0.84], [0.94, 0.76, 0.6], [0.78, 0.88, 0.84], [0.74, 0.82, 0.94], [0.97, 0.86, 0.62], [0.68, 0.78, 0.62], [0.96, 0.74, 0.72], [0.88, 0.8, 0.7]]);
    const win = pulse(u.div(3.4).add(0.3), 0.36, fu.div(3.4)).mul(pulse(y.div(3.0).sub(0.3), 0.45, fy.div(3.0)));
    const fr = pulse(u.div(3.4).add(0.33), 0.42, fu.div(3.4)).mul(pulse(y.div(3.0).sub(0.27), 0.52, fy.div(3.0)));
    const tiles = pal(k2, [[0.62, 0.3, 0.18], [0.7, 0.38, 0.22], [0.3, 0.3, 0.32], [0.55, 0.26, 0.16]]);
    const rows = pulse(y.div(0.33), 0.25, fy.div(0.33));
    const roofCol = tiles.mul(float(1).sub(rows.mul(0.3))).mul(fract(sin(floor(u.div(0.25)).mul(12.9)).mul(437.5)).mul(0.15).add(0.9));
    const sloped = n.y.greaterThan(0.25).and(n.y.lessThan(0.98));
    const wallCol = mix(mix(wall, vec3(0.97), fr), vec3(0.05, 0.06, 0.07), win);
    return { col: select(sloped, roofCol, wallCol), glass: win.mul(select(abs(n.y).lessThan(0.3), 1.0, 0.0)), tint: vec3(0.5, 0.55, 0.6), cell: vec3(floor(u.div(3.4)), floor(y.div(3.0)), seed.mul(977.0)) };
  })();
  const pick = (f: (p: Part) => any) => select(is(K.tower).or(whale.greaterThan(0.5)), f(tower), select(is(K.office), f(office), select(is(K.flats), f(flats), select(is(K.house), f(home), f(shop)))));
  const glass0 = select(is(K.tower).or(is(K.office)).or(whale.greaterThan(0.5)), tower.glass, pick((p) => p.glass));
  const cell = pick((p) => p.cell);
  const tintN = pick((p) => p.tint);
  // windows: dark rooms, pale blinds, a few lit; darker toward the foot; flat roofs: gravel and a parapet
  const hw = hash3(cell);
  // far off, where a window is under a pixel, every window is the average one (no speckle)
  const far = smoothstep(0.25, 0.9, fu.add(fy).mul(0.5).div(1.6));
  const inside = mix(mix(vec3(0.03, 0.035, 0.04), vec3(0.3, 0.28, 0.25), select(hw.greaterThan(0.72), hw.sub(0.72).mul(2.5), 0.0)), vec3(0.06, 0.065, 0.07), far);
  // flat roofs: white membrane, pale or warm gravel, dark tar, now and then planted
  const roofTone = pal(fract(seed.mul(53.1)), [[0.72, 0.72, 0.69], [0.55, 0.53, 0.5], [0.6, 0.52, 0.42], [0.2, 0.2, 0.21], [0.66, 0.64, 0.6], [0.45, 0.43, 0.41], [0.7, 0.7, 0.68], [0.5, 0.48, 0.46], [0.6, 0.6, 0.58], [0.26, 0.32, 0.16]]);
  const flatRoof = roofTone.mul(hash3(floor(positionWorld.mul(2.0))).mul(0.1).add(0.95)).mul(mix(0.8, 1.0, mx_noise_float(positionWorld.mul(0.15)).mul(0.5).add(0.5)));
  // curtain walls: the glass's own colour over the rooms behind it
  const isT = is(K.tower).or(is(K.office)).or(whale.greaterThan(0.5));
  const wallCol = select(isT, tower.col, mix(pick((p) => p.col), inside, glass0.mul(0.9))).mul(mix(0.62, 1.0, smoothstep(0.0, 4.0, y)));
  const colN = select(roof.and(is(K.house).not()), flatRoof, wallCol);
  const glassN = glass0.mul(select(roof, 0.0, 1.0));
  const litN = glassN.mul(select(fract(hw.mul(13.7)).lessThan(0.03), 1.0, 0.0)).mul(float(1).sub(far)).mul(select(isT, 0.0, 1.0));
  const f0 = select(isT, select(towerGlass, mix(0.38, 0.7, fract(seed.mul(13.3))), 0.05), select(is(K.office), 0.15, 0.04));
  // the panes of a curtain wall are each a little out of true, so the city in them breaks at every pane
  const hp = hash3(tower.cell);
  const tang = vec3(normalWorld.z, 0, normalWorld.x.negate());
  const nTilt = normalize(normalWorld.add(tang.mul(hp.sub(0.5).mul(0.018))).add(vec3(0, 1, 0).mul(fract(hp.mul(7.3)).sub(0.5).mul(0.015))));
  const nMir = select(isT.and(towerGlass).and(roof.not()), nTilt, normalWorld);
  mat.colorNode = colN;
  mat.roughnessNode = mix(0.9, 0.12, glassN);
  mat.specularIntensityNode = mix(0.25, 1.0, glassN);
  mat.emissiveNode = mirror(nMir, positionWorld.y, select(isT, tower.tint.mul(0.55).add(0.45), tintN.mul(0.7).add(0.3)), glassN, f0).add(mix(vec3(1.0, 0.62, 0.32), vec3(1.0, 0.85, 0.6), fract(seed.mul(91.0))).mul(litN).mul(uLights).mul(2.0));
  // the mural over its wall, and the haze
  mat.outputNode = Fn(() => {
    const wp = positionWorld;
    // painted between a dark plinth and a pale coping, as a wall is
    const onWall = mural.onWall(wp, normalWorld);
    const on = onWall.mul(smoothstep(0.55, 0.6, wp.y)).mul(smoothstep(TOP - 0.35, TOP - 0.4, wp.y));
    const lit = T.output;
    // paint on a block wall: a little richer than the picture, the blocks' joints and the render's grain showing through
    const raw = mural.photo(wp);
    const pl = dot(raw, vec3(0.2126, 0.7152, 0.0722));
    const rich = mix(vec3(pl), raw, 1.18).max(0.0);
    const bx = wp.x.div(0.4).add(select(fract(wp.y.div(0.4)).greaterThan(0.5), 0.5, 0.0));
    const joint = max(pulse(bx, 0.03, fwidth(bx)), pulse(wp.y.div(0.2), 0.06, fwidth(wp.y).div(0.2)));
    const grain = mx_noise_float(wp.mul(vec3(3.0, 3.0, 1.0))).mul(0.04).add(mx_noise_float(wp.mul(0.4)).mul(0.05));
    const photo = rich.mul(float(1).sub(joint.mul(0.12))).mul(grain.add(1.0));
    const hz = sky.haze();
    const trimCol = select(wp.y.lessThan(1.0), vec3(0.08, 0.08, 0.085), vec3(0.85, 0.83, 0.78));
    const lit0 = select(onWall.greaterThan(0.0).and(on.lessThan(0.5)), lit.rgb.mul(trimCol).mul(1.6), lit.rgb);
    const c = select(on.mul(art.on).greaterThan(0.0), mix(lit0, photo, on.mul(art.on)), lit0); // (select: behind the mural camera the photo is NaN, and NaN x 0 is NaN)
    return TSL.vec4(mix(c, hz.col, hz.f), 1);
  })();

  // ---- the meshes, one per shape ----
  const shapes = {
    box: new BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed(),
    setback: stack([
      [0, 0.56, 1],
      [0.56, 0.82, 0.8],
      [0.82, 1, 0.58],
    ]),
    podium: stack([
      [0, 0.1, 1],
      [0.1, 1, 0.72],
    ]),
    crown: stack([
      [0, 0.9, 1],
      [0.9, 0.96, 0.82],
      [0.96, 1, 0.5],
    ]),
    octagon: octagon(),
    gable: house(11.5, 10, 5.2, 2.6, false),
    hip: house(12, 11, 5.4, 2.3, true),
    gable2: house(9, 12, 6.0, 3.0, false),
  };
  type S = keyof typeof shapes;
  const meshes = {} as Record<S, InstancedMesh>;
  const infos = {} as Record<S, Float32Array>;
  for (const k of Object.keys(shapes) as S[]) {
    const g = shapes[k];
    const info = new Float32Array(lots.length * 4);
    g.setAttribute("aInfo", new InstancedBufferAttribute(info, 4));
    const m = new InstancedMesh(g, mat, lots.length);
    m.count = 0;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    meshes[k] = m;
    infos[k] = info;
  }
  const M = new Matrix4();
  const Q = new Quaternion();
  const Y = new Vector3(0, 1, 0);
  // place every lot's building by its kind and height (heights from the layout)
  const foot = new Map<Lot, [number, number, number]>();
  function place(whaleOf: (L: Lot) => number) {
    foot.clear();
    for (const k of Object.keys(meshes) as S[]) meshes[k].count = 0;
    const put = (k: S, L: Lot, m: Matrix4, h: number) => {
      const i = meshes[k].count++;
      meshes[k].setMatrixAt(i, m);
      infos[k].set([L.kind, L.seed, h, whaleOf(L) || (L.kind === K.tower && L.sub >= 5 && L.seed < 0.8 ? 0.25 : 0)], i * 4);
    };
    for (const L of lots) {
      if (L.h <= 0.5 || L.deep === 2 || L.kind === K.ring || L.kind === K.court || (L.kind === K.flats && !whaleOf(L))) continue;
      const whale = whaleOf(L);
      const kind = whale ? K.tower : L.kind;
      if (kind === K.house) {
        const shape: S = L.sub === 0 ? "gable" : L.sub === 1 ? "hip" : "gable2";
        const s = 0.9 + 0.18 * L.seed;
        Q.setFromAxisAngle(Y, L.face > 0 ? 0 : Math.PI);
        const zc = L.z - L.face * 3.5; // set back from the street it faces (toward the yard)
        M.compose(new Vector3(L.x, 0, zc), Q, new Vector3(s, (L.h / 7.8) * s, s));
        put(shape, L, M, L.h);
        continue;
      }
      // footprint: towers and flats inset a little, shops and the mural to the lot, offices over both lots
      const fill = kind === K.shop || kind === K.mural ? 0.97 : whale ? 0.94 : 0.8 + 0.15 * L.seed;
      let sx = LOT * fill - 1.2;
      let sz = LOT * fill - 1.2;
      let zc = L.z;
      if (L.deep === 1) {
        sz = LOT * 2 - 2.4;
        zc = L.z - L.face * (LOT / 2);
      }
      if (kind === K.mural) {
        sx = LOT;
        sz = LOT - 1.2;
      }
      let shape: S = "box";
      if (kind === K.tower && !whale) shape = L.sub >= 5 ? (["box", "box", "podium"] as S[])[L.sub - 5] : (["box", "setback", "podium", "crown", "octagon"] as S[])[L.sub % 5];
      else if (kind === K.office && L.sub === 1) shape = "podium";
      M.makeScale(sx, L.h, sz).setPosition(L.x, 0, zc);
      put(shape, L, M, L.h);
      foot.set(L, [sx, sz, zc]);
    }
    for (const k of Object.keys(meshes) as S[]) {
      meshes[k].instanceMatrix.needsUpdate = true;
      (meshes[k].geometry.getAttribute("aInfo") as InstancedBufferAttribute).needsUpdate = true;
    }
  }
  return {
    meshes: Object.values(meshes),
    place,
    foot,
    setLights(v: number) {
      uLights.value = v;
    },
  };
}

export { mergeVertices };
