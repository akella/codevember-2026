// The reef alone, in the ocean's water and light (as ocean.ts makes them), to look at from fixed places:
// ?view=side (the mural's view), low, above, along; ?t=<seconds> holds the time; ?free=1 orbits;
// ?env=tropic tries the clearer, warmer water proposed for the reef's zone; ?fish=0 leaves the fish out.
import * as TSL from "three/tsl";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGPURenderer } from "three/webgpu";
import { makeReef } from "./reef";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, vec3, float, mix, smoothstep, max, pow, uniform, positionWorld, positionWorldDirection, cameraPosition, exp, length, sin, abs, mx_noise_float } = T;

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "side";
const tHold = params.has("t") ? +params.get("t")! : null;
const tropic = params.get("env") === "tropic";
const PERIOD = 46;

const canvas = document.createElement("canvas");
document.body.appendChild(canvas);
const W = innerWidth,
  H = innerHeight;
const renderer = new WebGPURenderer({ canvas, antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(W, H);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
await renderer.init();

// ---- the ocean's world, as ocean.ts has it ----
const scene = new Scene();
const sun = new DirectionalLight(new Color(0.75, 0.95, 1.0), 3.2);
sun.position.set(-200, 1000, 150);
scene.add(sun, sun.target);
scene.add(new HemisphereLight(new Color(0.35, 0.65, 0.8), new Color(0.02, 0.06, 0.09), 1.4));
const deep = tropic ? vec3(0.01, 0.07, 0.11) : vec3(0.004, 0.03, 0.055);
const shallow = tropic ? vec3(0.08, 0.42, 0.52) : vec3(0.06, 0.32, 0.42);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const water = Fn(([d]: any[]) => {
  const up = smoothstep(-0.6, 1.0, d.y);
  const c = mix(deep, shallow, pow(up, 1.6)).toVar();
  c.addAssign(vec3(0.5, 0.85, 0.9).mul(pow(max(d.y, 0.0), 12.0).mul(1.2)));
  return c;
});
scene.backgroundNode = water(positionWorldDirection);
const fogDensity = uniform(tropic ? 0.0012 : 0.0019);
scene.fogNode = Fn(() => {
  const d = positionWorld.sub(cameraPosition);
  const k = float(1).sub(exp(length(d).mul(fogDensity).negate()));
  return T.fog(water(d.normalize()), k);
})();
const uTime = uniform(0);
const sand = new MeshStandardNodeMaterial({ roughness: 1 });
sand.colorNode = Fn(() => {
  const p = positionWorld.xz;
  const n = mx_noise_float(vec3(p.mul(0.004), 0)).mul(0.5).add(0.5);
  const rip = sin(p.x.mul(0.09).add(p.y.mul(0.03)).add(n.mul(6.0))).mul(0.5).add(0.5);
  return mix(vec3(0.12, 0.14, 0.12), vec3(0.2, 0.2, 0.17), rip.mul(0.5).add(n.mul(0.5)));
})();
sand.emissiveNode = Fn(() => {
  const p = positionWorld.xz.mul(0.012);
  const c = abs(mx_noise_float(vec3(p, uTime.mul(0.25)))).oneMinus();
  return vec3(0.25, 0.6, 0.65).mul(pow(c, 10.0).mul(0.35));
})();
scene.add(new Mesh(new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), sand));

// ---- the reef ----
const t0 = performance.now();
const reef = makeReef({ x0: -300, x1: 500, zFace: 0, period: PERIOD, fish: params.get("fish") !== "0", zoo: view.startsWith("zoo"), water });
console.log(`reef built in ${(performance.now() - t0).toFixed(0)} ms`);
scene.add(reef.group);

// ---- the camera ----
const camera = new PerspectiveCamera(50, W / H, 2, 20000);
const views: Record<string, [Vector3, Vector3]> = {
  side: [new Vector3(0, 1.1, 13), new Vector3(0, 1.1, -10)],
  low: [new Vector3(40, 6, 30), new Vector3(10, 2, -4)],
  above: [new Vector3(120, 90, 160), new Vector3(40, 0, -20)],
  high: [new Vector3(100, 300, 260), new Vector3(60, 0, -20)],
  along: [new Vector3(-20, 2.5, 9), new Vector3(30, 1.5, -3)],
  close: [new Vector3(0, 1.4, 6), new Vector3(0, 1.0, -10)],
  zoo: [new Vector3(541, 1.2, 9), new Vector3(541, 0.7, 2)],
  zoo2: [new Vector3(564, 1.2, 9), new Vector3(564, 0.7, 2)],
};
const [eye, at] = views[view] ?? views.side;
if (params.get("cam")) eye.fromArray(params.get("cam")!.split(",").map(Number));
if (params.get("at")) at.fromArray(params.get("at")!.split(",").map(Number));
camera.position.copy(eye);
camera.lookAt(at);
let controls: OrbitControls | null = null;
if (params.get("free")) {
  controls = new OrbitControls(camera, canvas);
  controls.target.copy(at);
  controls.update();
}
addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

let frames = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const w = window as any;
w.__reef = { reef, camera, renderer, scene };
renderer.setAnimationLoop(() => {
  const sec = tHold ?? performance.now() / 1000;
  uTime.value = sec;
  reef.update(sec);
  controls?.update();
  renderer.render(scene, camera);
  frames++;
  w.__frames = frames;
  if (frames === 6) {
    w.__info = { calls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, stats: reef.stats, fishTris: reef.stats.fishTris() };
    w.__ready = true;
  }
});
