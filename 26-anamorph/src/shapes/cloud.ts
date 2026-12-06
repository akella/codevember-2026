// Cloud: dots that are a cube from one eye and rings from far away along the same line of sight. Every dot was slid
// along its own ray from the eye (so the eye still sees the cube) until it sat on one of a set of rings round that line;
// the camera backs off to infinity while narrowing (a dolly zoom into orthographic) and the cube comes apart into rings.
// Each dot is itself a small copy of the whole cloud: the view pulls out of the rings until this cloud is one dot of
// a bigger one, then closes into that one's eye, where it began, larger (Droste). Copies near enough to show are drawn
// as their dots, the rest as a picture of their rings.
import type { Sketch, SketchSettings } from "ssam";
import { ssam } from "ssam";
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import Stats from "three/examples/jsm/libs/stats.module.js";
import * as TSL from "three/tsl";
import {
  Camera,
  CanvasTexture,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NoToneMapping,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: Record<string, any> = TSL;
const { Fn, attribute, texture, vec2, vec3, vec4, mix, uv } = T;

const look = {
  ground: "#efe9dc",
  top: "#f2b72c",
  left: "#e2482f",
  right: "#1f3360",
  grid: 22, // dots along a cube face
  rings: 8,
  dot: 0.011, // a dot's radius in the eye's picture (the cube is ~0.8): small next to the spacing, or the cloud's
  // neighbouring copies crowd round it
  eye: 4, // the eye's distance from the cube
  slot: 0.85, // which dot (by its ring, 0 inner .. 1 outer) the cloud becomes, when it is one
  expand: 70, // px: copies bigger than this are drawn as their dots
  hold: 1,
};

type Cloud = { P: Float64Array; r: Float64Array; face: Uint8Array; n: number; R: number; L0: number; W0: number };

function build(): Cloud {
  const m = look.grid;
  const L0 = look.eye;
  const E = new Vector3(0, 0, L0);
  // a cube of half size 0.5 at the origin turned so a corner looks at the eye (the three faces it shows are equal)
  const q = new Vector3(1, 1, 1).normalize();
  const rot = (v: Vector3) => {
    // rotate so (1,1,1) goes to +z: about axis (1,1,1) x z
    const ax = new Vector3().crossVectors(q, new Vector3(0, 0, 1)).normalize();
    const ang = Math.acos(q.z);
    return v.applyAxisAngle(ax, ang).applyAxisAngle(new Vector3(0, 0, 1), Math.PI / 12);
  };
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pts: { p: Vector3; r: number; f: number }[] = [];
  const K = look.rings;
  // the picture's size: the hexagon's corners
  const Rimg = 0.84;
  for (let f = 0; f < 3; f++) {
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        const a = (i + 0.5 + (rnd() - 0.5) * 0.5) / m - 0.5;
        const b = (j + 0.5 + (rnd() - 0.5) * 0.5) / m - 0.5;
        const c = [0, 0, 0];
        c[f] = 0.5;
        c[(f + 1) % 3] = a;
        c[(f + 2) % 3] = b;
        const P = rot(new Vector3(c[0], c[1], c[2]));
        const u = P.clone().sub(E).normalize();
        // where it is in the picture (on the plane z = 0)
        const xi = new Vector3(P.x, P.y, 0).multiplyScalar(L0 / (L0 - P.z));
        const rho = Math.hypot(xi.x, xi.y);
        // a ring near its own radius (scattered), so depths stay within a few times the cube's
        let k = Math.round((rho / Rimg) * K * (0.65 + 0.75 * rnd()) - 1);
        k = Math.max(0, Math.min(K - 1, k));
        const rk = (Rimg * (k + 1)) / K;
        const ratio = rk / Math.max(rho, 1e-6);
        if (ratio > 3 || ratio < 0.3) continue;
        const uxy = Math.hypot(u.x, u.y);
        const tau = rk / uxy;
        const p = E.clone().addScaledVector(u, tau);
        pts.push({ p, r: (look.dot * tau) / L0, f });
      }
  }
  const n = pts.length;
  const P = new Float64Array(n * 3);
  const r = new Float64Array(n);
  const face = new Uint8Array(n);
  pts.forEach((d, i) => {
    P.set([d.p.x, d.p.y, d.p.z], i * 3);
    r[i] = d.r;
    face[i] = d.f;
  });
  return { P, r, face, n, R: Rimg, L0, W0: 1.0 };
}

// the copy's picture: the cloud from far along its axis (its rings), in its own colours, premultiplied by the GPU
function ringsPicture(C: Cloud, cols: Color[]) {
  const S = 1024;
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const g = cv.getContext("2d")!;
  const ext = C.R * 1.05;
  for (let i = 0; i < C.n; i++) {
    const x = ((C.P[i * 3] / ext) * 0.5 + 0.5) * S;
    const y = ((-C.P[i * 3 + 1] / ext) * 0.5 + 0.5) * S;
    g.fillStyle = "#" + cols[C.face[i]].getHexString(SRGBColorSpace);
    g.beginPath();
    g.arc(x, y, (C.r[i] / ext) * 0.5 * S, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;
  tex.premultiplyAlpha = true;
  tex.anisotropy = 4;
  return tex;
}

const sketch: Sketch<"webgpu"> = async ({ wrap, canvas, width, height, pixelRatio }) => {
  if (import.meta.hot) {
    import.meta.hot.dispose(() => wrap.dispose());
    import.meta.hot.accept(() => wrap.hotReload());
  }
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = NoToneMapping;
  await renderer.init();

  const cols = () => [new Color(look.top), new Color(look.left), new Color(look.right)];
  let C = build();
  let pic = ringsPicture(C, cols());
  // the similarity that takes this cloud to the one it is a dot of: x -> L x + o, the cloud filling dot `slot`
  let L = 1;
  let o = new Vector3();
  const pickSlot = () => {
    let best = 0;
    let bd = 1e9;
    for (let i = 0; i < C.n; i++) {
      const rr = Math.hypot(C.P[i * 3], C.P[i * 3 + 1]) / C.R;
      const d = Math.abs(rr - look.slot) + Math.abs(C.r[i] / look.dot - 1) * 0.3;
      if (d < bd) ((bd = d), (best = i));
    }
    L = C.R / C.r[best];
    o = new Vector3(C.P[best * 3], C.P[best * 3 + 1], C.P[best * 3 + 2]).multiplyScalar(-L);
    console.log(`cloud: ${C.n} dots, zoom ${L.toFixed(1)} a loop`);
  };
  pickSlot();

  // the dots: camera-facing quads (the camera never turns), each a copy's ring picture tinted toward one colour
  const MAX = 400_000;
  const quad = new PlaneGeometry(2, 2);
  const geo = new InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.attributes.position);
  geo.setAttribute("uv", quad.attributes.uv);
  const aPos = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const aCol = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const aMix = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  geo.setAttribute("iPos", aPos);
  geo.setAttribute("iCol", aCol);
  geo.setAttribute("iMix", aMix);
  geo.instanceCount = 0;
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
  const iPos = attribute("iPos", "vec4");
  const iCol = attribute("iCol", "vec4");
  const iMix = attribute("iMix", "vec4");
  const tPic = texture(pic);
  mat.positionNode = Fn(() => iPos.xyz.add(vec3(attribute("position", "vec3").xy.mul(iPos.w), 0)))();
  mat.colorNode = Fn(() => {
    const s = tPic.sample(uv());
    // own colours when the copy is big, its one colour (as a dot of its parent) when small; faded in/out by iMix.y
    const c = mix(s.rgb.div(s.a.max(1e-4)), iCol.rgb, iMix.x).toVar();
    // a copy a few pixels across is a dot: a solid disc of its colour, turning into its rings as it grows
    const disc = T.smoothstep(0.96, 0.9, uv().sub(0.5).length().mul(2.0));
    c.assign(mix(c, iCol.rgb, iMix.z));
    return vec4(c, mix(s.a, disc, iMix.z).mul(iMix.y));
  })();
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.background = new Color(look.ground);
  scene.add(mesh);
  void vec2;

  // the camera: at the focal point T looking down -z; half-height W there; 1/distance to the eye k (0: orthographic).
  // Positions go up relative to T, so precision holds however far the zoom has gone
  const cam = new Camera();
  // its projection is set by hand each frame (the renderer asks it to update itself: nothing to do)
  Object.assign(cam, { updateProjectionMatrix() {} });
  const setCam = (W: number, k: number, asp: number) => {
    cam.projectionMatrix.set(1 / (W * asp), 0, 0, 0, 0, 1 / W, 0, 0, 0, 0, -0.5 * k, 0.5, 0, 0, -k, 1);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  };

  // the loop: cube held; dolly out to rings; held; out of the rings about the fixed point until this cloud is one dot
  // of the next; held; dolly into that one's eye
  const sm = (a: number, b: number, x: number) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * u * (u * (u * 6 - 15) + 10);
  };
  const pose = (t: number) => {
    const k0 = 1 / C.L0;
    const out = sm(0.08, 0.34, t);
    const zoom = sm(0.42, 0.8, t);
    const back = sm(0.86, 1.0, t);
    const F = o.clone().multiplyScalar(1 / (1 - L));
    const Lz = Math.pow(L, zoom);
    const Tp = F.clone().add(new Vector3().sub(F).multiplyScalar(Lz));
    const W = C.W0 * Lz;
    // 1/distance: down to 0 going out (squared, so the cube keeps its look a little longer), back up to the next eye's
    const k = back > 0 ? (k0 / L) * back * back : k0 * (1 - out) * (1 - out);
    return { T: Tp, W, k };
  };

  const state = { hold: -1, frame: 0, count: 0, pause: false };
  const faceCol = cols();
  // draw the copy (centre c, scale s) of the cloud; tint: its one colour; mono: how much its dots take that colour;
  // fade: how much of it shows (crossfading with its picture)
  let n = 0;
  const push = (x: number, y: number, z: number, rad: number, col: Color, mono: number, fade: number, boost: number) => {
    if (n >= MAX) return;
    aPos.array.set([x, y, z, rad], n * 4);
    aCol.array.set([col.r, col.g, col.b, 1], n * 4);
    aMix.array.set([mono, fade, boost, 0], n * 4);
    n++;
  };
  const tmp = new Color();
  const drawCopy = (cx: number, cy: number, cz: number, s: number, tint: Color, fade: number, ctx: { W: number; k: number; asp: number; Hpx: number }, depth: number) => {
    const { W, k, asp, Hpx } = ctx;
    const w0 = 1 - k * cz;
    const prCopy = w0 > 0 ? ((C.R * s) / (W * w0)) * Hpx * 0.5 : 0;
    const mono = 1 - sm(0.1, 0.4, prCopy / (Hpx * 0.5));
    for (let i = 0; i < C.n; i++) {
      const x = cx + s * C.P[i * 3];
      const y = cy + s * C.P[i * 3 + 1];
      const z = cz + s * C.P[i * 3 + 2];
      const rad = s * C.r[i] * 1.05;
      const w = 1 - k * z;
      if (w < 0.02) continue;
      const xn = x / (W * asp * w);
      const yn = y / (W * w);
      const rn = rad / (W * w);
      if (Math.abs(xn) - rn * 1.2 > 1 || Math.abs(yn) - rn * 1.2 > 1) continue;
      const pr = rn * Hpx * 0.5;
      if (pr < 0.15) continue;
      const col = tmp.copy(faceCol[C.face[i]]).lerp(tint, mono).clone();
      const ex = look.expand;
      const f = depth < 6 ? sm(ex, ex * 1.6, pr) : 0;
      if (f < 1) push(x, y, z, rad, col, 1 - sm(0.1, 0.4, rad / 1.05 / (W * w)), fade * (1 - f), 1 - sm(3, 22, pr));
      if (f > 0) drawCopy(x, y, z, (s * C.r[i]) / C.R, col, fade * f, ctx, depth + 1);
    }
  };

  const gui = new GUI({ title: "cloud" });
  gui.close();
  const rebuild = () => {
    C = build();
    pic.dispose();
    pic = ringsPicture(C, cols());
    tPic.value = pic;
    faceCol.splice(0, 3, ...cols());
    scene.background = new Color(look.ground);
    pickSlot();
  };
  gui.add(look, "grid", 6, 40, 1).onFinishChange(rebuild);
  gui.add(look, "rings", 2, 20, 1).onFinishChange(rebuild);
  gui.add(look, "dot", 0.004, 0.04, 0.001).onFinishChange(rebuild);
  gui.add(look, "eye", 1.5, 10, 0.01).onFinishChange(rebuild);
  gui.add(look, "slot", 0, 1, 0.01).onFinishChange(rebuild);
  gui.add(look, "expand", 20, 300, 1);
  for (const k of ["ground", "top", "left", "right"] as const) gui.addColor(look, k).onFinishChange(rebuild);
  const stats = new Stats();
  stats.dom.style.cssText = "position:fixed;top:0;left:0";
  canvas.after(stats.dom);
  Object.assign(window, { __ana: { look, state, refresh: rebuild, renderer } });

  wrap.render = ({ playhead }) => {
    if (state.pause) return;
    const t = state.hold >= 0 ? state.hold : playhead;
    const { T: Tc, W, k } = pose(t);
    const asp = width / height;
    setCam(W, k, asp);
    n = 0;
    // start from three clouds up, relative to the camera's focal point
    const ctx = { W, k, asp, Hpx: height * pixelRatio };
    let s = 1;
    const c = new Vector3();
    for (let lv = 0; lv < 3; lv++) {
      c.multiplyScalar(L).add(o);
      s *= L;
    }
    drawCopy(c.x - Tc.x, c.y - Tc.y, c.z - Tc.z, s, faceCol[0], 1, ctx, 0);
    geo.instanceCount = n;
    aPos.needsUpdate = true;
    aCol.needsUpdate = true;
    aMix.needsUpdate = true;
    aPos.clearUpdateRanges();
    aPos.addUpdateRange(0, n * 4);
    aCol.clearUpdateRanges();
    aCol.addUpdateRange(0, n * 4);
    aMix.clearUpdateRanges();
    aMix.addUpdateRange(0, n * 4);
    renderer.render(scene, cam);
    state.count = n;
    stats.update();
    state.frame++;
  };
  wrap.resize = ({ width: w, height: h }) => {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
  };
  wrap.unload = () => {
    renderer.dispose();
    gui.destroy();
    stats.dom.remove();
  };
};

const settings: SketchSettings = {
  mode: "webgpu",
  pixelRatio: window.devicePixelRatio,
  animate: true,
  duration: 20_000,
  exportFps: 60,
  framesFormat: ["webm"],
};
ssam(sketch, settings);
