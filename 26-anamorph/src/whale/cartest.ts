// The car alone, on a road at golden hour, to look at it: ?view=side|front|back|top|three|rear|close, ?cam=x,y,z&at=x,y,z&fov=,
// ?livery=0 without the demo projection, ?colour=r,g,b, ?spin to turn it slowly. Sets window.__ready once it has drawn.
import * as TSL from "three/tsl";
import { ACESFilmicToneMapping, DirectionalLight, HemisphereLight, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGPURenderer, Color, Group } from "three/webgpu";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { makeCar, makeContactShadow, skyColor, SUN_DIR, _debug } from "./car";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec2, vec3, vec4, float, mix, smoothstep, uniform, positionLocal, positionWorld, normalWorld, abs, max, min, pow, sin, atan, length, clamp, fract, floor, dot, select, mx_noise_float } = T;

const q = new URLSearchParams(location.search);
const renderer = new WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = +(q.get("exposure") ?? 1);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new Scene();
const sunDir = SUN_DIR.clone();
if (q.get("sun")) sunDir.fromArray(q.get("sun")!.split(",").map(Number)).normalize();
const uSun = uniform(sunDir);
scene.backgroundNode = skyColor(T.positionWorldDirection, uSun);

const sun = new DirectionalLight(new Color(1.0, 0.82, 0.62), 4.2);
sun.position.copy(sunDir).multiplyScalar(20);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -6;
sc.right = sc.top = 6;
sc.near = 1;
sc.far = 50;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
scene.add(new HemisphereLight(new Color(0.55, 0.68, 0.9), new Color(0.32, 0.27, 0.22), 1.1));

// asphalt
const groundMat = new MeshStandardNodeMaterial({ roughness: 0.92 });
groundMat.colorNode = Fn(() => {
  const p = positionWorld.xz;
  const n = mx_noise_float(vec3(p.mul(3.0), 0)).mul(0.5).add(mx_noise_float(vec3(p.mul(25.0), 1)).mul(0.25));
  const col = vec3(0.075, 0.072, 0.07).mul(n.mul(0.25).add(1.0)).toVar();
  // a lane line beyond the car
  const line = smoothstep(0.07, 0.06, abs(p.y.add(2.2))).mul(select(fract(p.x.div(9.0)).lessThan(0.45), 1.0, 0.0));
  col.assign(mix(col, vec3(0.6, 0.58, 0.52), line.mul(0.8)));
  return col;
})();
const ground = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), groundMat);
ground.receiveShadow = true;
scene.add(ground);

const car = makeCar({ sun: sunDir });
const mesh = new Mesh(car.geometry, car.materials.list);
mesh.castShadow = true;
mesh.receiveShadow = true;
const carGroup = new Group();
carGroup.add(mesh, makeContactShadow(car.length, car.width));
scene.add(carGroup);
if (q.get("colour")) car.materials.paint.color.fromArray(q.get("colour")!.split(",").map(Number));

// the livery idea: a picture projected from 8 m to the car's side onto its paint
if (q.get("livery") !== "0") {
  const proj = new PerspectiveCamera(30, 2.0, 0.1, 100);
  proj.position.set(0, 1.1, 8);
  proj.lookAt(0, 0.65, 0);
  proj.updateMatrixWorld();
  const uView = uniform(proj.matrixWorldInverse);
  const uProj = uniform(proj.projectionMatrix);
  const uFrom = uniform(proj.position);
  const fish = Fn(([p]: any[]) => {
    // deep water, lighter up top, rays from the surface
    const col = mix(vec3(0.0, 0.035, 0.11), vec3(0.04, 0.26, 0.42), pow(clamp(p.y, 0, 1), 1.4)).toVar();
    const a = atan(p.x.sub(0.45).mul(2.0), float(1.6).sub(p.y));
    const rays = pow(sin(a.mul(38.0).add(sin(a.mul(11.0)).mul(2.0))).mul(0.5).add(0.5), 5.0).mul(smoothstep(-0.1, 1.0, p.y));
    col.addAssign(vec3(0.25, 0.45, 0.55).mul(rays).mul(0.35));
    // the fish: a lens of a body, head forward (+x), a forked tail
    const f = p.sub(vec2(0.5, 0.48)).mul(vec2(2.0, 1.0));
    const hb = pow(max(float(1).sub(pow(abs(f.x.div(0.44)), 2.0)), 0.0), 0.75).mul(0.2);
    const yb = f.y.add(f.x.mul(0.05));
    const fw = 0.004;
    const body = smoothstep(hb.add(fw), hb.sub(fw), abs(yb)).mul(select(abs(f.x).lessThan(0.44), 1.0, 0.0));
    const x0 = f.x.add(0.4).negate();
    const tailOut = smoothstep(fw, -fw, abs(yb).sub(x0.mul(1.3).add(0.03)));
    const tailNotch = smoothstep(-fw, fw, abs(yb).sub(x0.sub(0.1).mul(1.6)));
    const tail = tailOut.mul(tailNotch).mul(select(x0.greaterThan(0.0).and(x0.lessThan(0.17)), 1.0, 0.0));
    const dorsal = smoothstep(fw, -fw, yb.sub(hb).sub(float(0.07).mul(smoothstep(0.12, -0.05, abs(f.x.add(0.02)))).mul(smoothstep(-0.2, 0.05, f.x)))).mul(select(abs(f.x.add(0.02)).lessThan(0.14), 1.0, 0.0)).mul(select(yb.greaterThan(0), 1.0, 0.0));
    const shape = max(max(body, tail), dorsal);
    const belly = smoothstep(0.1, -0.12, yb);
    const skin = mix(vec3(0.12, 0.24, 0.36), vec3(0.82, 0.88, 0.92), belly).toVar();
    // dark wavy bars on the back, a gill line, the eye
    const bars = smoothstep(0.55, 0.75, sin(f.x.mul(70.0).add(sin(yb.mul(40.0)).mul(1.2))).mul(0.5).add(0.5)).mul(smoothstep(-0.02, 0.06, yb));
    skin.assign(mix(skin, vec3(0.03, 0.08, 0.14), bars.mul(0.7)));
    const gill = smoothstep(0.006, 0.0, abs(length(f.sub(vec2(0.42, 0.0))).sub(0.12))).mul(select(f.x.lessThan(0.33), 1.0, 0.0)).mul(body);
    skin.assign(mix(skin, vec3(0.05, 0.1, 0.15), gill.mul(0.8)));
    const eye = smoothstep(0.03, 0.026, length(f.sub(vec2(0.33, 0.03))));
    skin.assign(mix(skin, vec3(0.02), eye));
    skin.assign(mix(skin, vec3(0.95), smoothstep(0.009, 0.006, length(f.sub(vec2(0.338, 0.037))))));
    return mix(col, skin, shape);
  });
  const base = vec3(...car.materials.paint.color.toArray());
  car.materials.paint.colorNode = Fn(() => {
    const clip = uProj.mul(uView).mul(vec4(positionLocal, 1));
    const n = clip.xy.div(clip.w);
    const p = n.mul(0.5).add(0.5);
    const inside = smoothstep(0.0, 0.01, min(min(p.x, float(1).sub(p.x)), min(p.y, float(1).sub(p.y))));
    const facing = smoothstep(0.05, 0.3, dot(normalWorld, uFrom.sub(positionWorld).normalize()));
    return mix(base, fish(p), inside.mul(facing).mul(0.85));
  })();
}

// views
const views: Record<string, [number[], number[], number]> = {
  side: [[0, 1.1, 8], [0, 0.62, 0], 32],
  front: [[8.5, 0.95, 0], [0, 0.62, 0], 24],
  back: [[-8.5, 1.05, 0], [0, 0.62, 0], 24],
  top: [[5, 17, 10], [0, 0.4, 0], 20],
  three: [[5.6, 1.35, 5.4], [0.15, 0.6, 0], 30],
  rear: [[-5.4, 1.4, 5.2], [-0.1, 0.62, 0], 30],
  close: [[2.6, 0.9, 2.6], [1.3, 0.5, 0.7], 34],
  wheel: [[-1.3, 0.45, 2.2], [-1.3, 0.35, 0.76], 34],
  high: [[4.5, 4.2, 6.0], [0, 0.6, 0], 28],
};
const v = views[q.get("view") ?? "three"] ?? views.three;
const camera = new PerspectiveCamera(+(q.get("fov") ?? v[2]), innerWidth / innerHeight, 0.05, 1000);
camera.position.fromArray(q.get("cam") ? q.get("cam")!.split(",").map(Number) : v[0]);
const target = new Vector3().fromArray(q.get("at") ? q.get("at")!.split(",").map(Number) : v[1]);
camera.lookAt(target);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(target);
controls.update();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const tri = car.geometry.index!.count / 3;
console.log("car groups " + car.geometry.groups.map((g, i) => `${car.roles[i]}:${g.count / 3}`).join(" "));
console.log(`car ${tri} triangles, ${car.geometry.attributes.position.count} vertices, ${car.roles.length} groups: ${car.roles.join(" ")}`);
let frames = 0;
const spin = q.has("spin");
renderer.setAnimationLoop((t) => {
  if (spin) carGroup.rotation.y = t * 0.0002;
  controls.update();
  renderer.render(scene, camera);
  if (++frames === 6) (window as any).__ready = true;
});
(window as any).__car = { car, scene, camera, renderer, controls, debug: _debug };
