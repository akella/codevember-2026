// outline.html: draw the bird's outline from below over a photo of a real one, for canopy.html. One wing and half the
// tail are drawn (the other side mirrored); the raptor's own code fits its feathers to the drawing here, drawn
// under it, so what is seen is what flies. Saved to public/bird-outline.json (through the dev server) and sent to an
// open canopy.html as it changes.
//
// Bird frame from below, head up the screen: x forward (up), y out to the right. Metres.
import GUI from "three/examples/jsm/libs/lil-gui.module.min.js";
import type { Look } from "./look.ts";
import type { BirdOutline } from "./raptor.ts";
import { createRaptor, defaultBodyWidth, splineOf } from "./raptor.ts";

type Pt = [number, number];
const canvas = document.getElementById("c") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const help = document.getElementById("help")!;
const dropNote = document.getElementById("drop")!;

// the bird itself, without a renderer (its materials are only built when drawn): for the feathers fitted to the drawing
const bird = createRaptor({} as Look, ((p: unknown) => p) as never);

const DEFAULT: BirdOutline = (() => {
  // the analytic outline the bird had, as points to start from
  const lead: Pt[] = [0.06, 0.2, 0.4, 0.6, 0.78, 0.88].map((y) => [
    bird.leadAt(y),
    y,
  ]);
  const trail: Pt[] = [0.88, 0.75, 0.55, 0.35, 0.15, 0.06].map((y) => [
    bird.trailAt(y),
    y,
  ]);
  return {
    wing: [...lead, [-0.2, 0.93], ...trail],
    tail: [
      [-0.1, 0.045],
      [-0.26, 0.15],
      [-0.34, 0.1],
      [-0.37, 0],
    ],
    wrist: 0.43,
    hand: 0.58,
    // the body's half width from the bill's tip back to the vent
    body: [0.194, 0.18, 0.16, 0.14, 0.11, 0.06, 0, -0.06, -0.11, -0.15].map((x, i, a) => [x, i === 0 || i === a.length - 1 ? 0 : defaultBodyWidth(x)] as Pt),
  };
})();
const clone = (o: BirdOutline): BirdOutline => JSON.parse(JSON.stringify(o));
type Curve = "wing" | "tail" | "body";
const CURVES = ["wing", "tail", "body"] as const;
const curveOf = (c: Curve): Pt[] => (c === "body" ? (outline.body ??= clone(DEFAULT).body!) : outline[c]);

const ui = {
  mode: "outline" as "outline" | "photo",
  leftSide: false, // draw on the left wing (the photo's better side)
  feathers: true,
  beat: false,
  phase: 0,
  flap: 0,
  photoOpacity: 0.7,
  photoRot: 0,
  photoFlip: false,
  span: 0,
};
let outline: BirdOutline = clone(DEFAULT);
const photo = { img: null as HTMLImageElement | null, x: 0, y: 0, w: 2 }; // its centre (bird frame) and width (m)
const view = { z: 300, cx: 0, cy: 0 }; // px a metre, and where the bird's middle is on the screen

// ---- keeping it: the outline in the project (and to canopy.html), the photo and its placing in this browser
const channel = new BroadcastChannel("bird-outline");
let saveTimer = 0;
const changed = (push = true) => {
  if (push) history.push(JSON.stringify(outline));
  if (history.length > 200) history.shift();
  bird.setOutline(outline);
  channel.postMessage(outline);
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 400);
  draw();
};
const history: string[] = [];
const save = () =>
  fetch("/__bird/outline", { method: "POST", body: JSON.stringify(outline) })
    .then((r) => (status = r.ok ? "saved" : "not saved (" + r.status + ")"))
    .catch(() => (status = "not saved (no dev server)"))
    .finally(draw);
let status = "";
const keepPhotoPlace = () =>
  localStorage.setItem(
    "bird-photo-place",
    JSON.stringify({
      x: photo.x,
      y: photo.y,
      w: photo.w,
      rot: ui.photoRot,
      flip: ui.photoFlip,
      opacity: ui.photoOpacity,
    }),
  );
const db = () =>
  new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open("bird-outline", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("photo");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const keepPhoto = async (b: Blob) => {
  const d = await db();
  d.transaction("photo", "readwrite").objectStore("photo").put(b, "photo");
};
const loadPhotoBlob = (b: Blob, fresh: boolean) => {
  const img = new Image();
  img.onload = () => {
    photo.img = img;
    if (fresh) {
      // as wide as the bird is now, over it
      // its longer side about as long as the bird is wide
      photo.w = (2.1 * img.width) / Math.max(img.width, img.height);
      photo.x = -0.05;
      photo.y = 0;
      keepPhotoPlace();
      keepPhoto(b);
    }
    draw();
  };
  img.src = URL.createObjectURL(b);
};

// ---- drawing
const toScreen = ([x, y]: Pt, mirror = 1): Pt => [
  view.cx + y * mirror * view.z,
  view.cy - x * view.z,
];
const side = () => (ui.leftSide ? -1 : 1);
const fromScreen = (sx: number, sy: number): Pt => [
  (view.cy - sy) / view.z,
  ((sx - view.cx) / view.z) * side(),
];
const path = (pts: Pt[], mirror: number) => {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const [sx, sy] = toScreen(p, mirror);
    if (i) ctx.lineTo(sx, sy);
    else ctx.moveTo(sx, sy);
  });
};
const spanOf = () => Math.max(...splineOf(outline.wing).map((p) => p[1]));
const markerAt = (share: number): Pt => {
  const y = share * spanOf();
  return [bird.leadAt(y), y];
};
const draw = () => {
  const W = canvas.width,
    H = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#1d1f20";
  ctx.fillRect(0, 0, W, H);
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  // the photo
  if (photo.img) {
    const [sx, sy] = toScreen([photo.x, photo.y]);
    ctx.save();
    ctx.globalAlpha = ui.photoOpacity;
    ctx.translate(sx, sy);
    ctx.rotate((ui.photoRot * Math.PI) / 180);
    const s = (photo.w * view.z) / photo.img.width;
    ctx.scale(ui.photoFlip ? -s : s, s);
    ctx.drawImage(photo.img, -photo.img.width / 2, -photo.img.height / 2);
    ctx.restore();
  }
  // a grid, 10 cm, and the middle line
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#ffffff12";
  const g = 0.1 * view.z;
  ctx.beginPath();
  for (let x = view.cx % g; x < W; x += g) (ctx.moveTo(x, 0), ctx.lineTo(x, H));
  for (let y = view.cy % g; y < H; y += g) (ctx.moveTo(0, y), ctx.lineTo(W, y));
  ctx.stroke();
  ctx.strokeStyle = "#ffffff30";
  ctx.beginPath();
  ctx.moveTo(view.cx, 0);
  ctx.lineTo(view.cx, H);
  ctx.stroke();
  // the fitted feathers, as they lie (under the outline)
  if (ui.feathers) {
    bird.pose(ui.phase, ui.flap);
    const pos = bird.geometry.getAttribute("position").array as Float32Array;
    const aux = bird.geometry.getAttribute("aux").array as Float32Array;
    const per = (bird.K + 1) * 2;
    const order = [...Array(bird.featherCount).keys()].sort(
      (a, b) => aux[a * per * 4] - aux[b * per * 4],
    );
    for (const f of order) {
      const kind = aux[f * per * 4];
      const pts: Pt[] = [];
      for (let k = 0; k <= bird.K; k++)
        pts.push([pos[(f * per + k * 2) * 3], pos[(f * per + k * 2) * 3 + 1]]);
      for (let k = bird.K; k >= 0; k--)
        pts.push([
          pos[(f * per + k * 2 + 1) * 3],
          pos[(f * per + k * 2 + 1) * 3 + 1],
        ]);
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        const [sx, sy] = toScreen([x, y]);
        if (i) ctx.lineTo(sx, sy);
        else ctx.moveTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle =
        kind < 0.5 ? "#d9b07a30" : kind < 1.5 ? "#8a684030" : "#c0905a30";
      ctx.strokeStyle =
        kind < 0.5 ? "#e8c89888" : kind < 1.5 ? "#a07a5066" : "#d0a07088";
      ctx.lineWidth = 0.75;
      ctx.fill();
      ctx.stroke();
    }
  }
  // the body as drawn (filled, both sides)
  {
    const b = splineOf(curveOf("body"));
    ctx.beginPath();
    [...b, ...b.slice().reverse().map(([x, y]) => [x, -y] as Pt)].forEach((p, i) => {
      const [sx, sy] = toScreen(p);
      if (i) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
    });
    ctx.fillStyle = "#000000aa";
    ctx.fill();
  }
  // the outline: drawn side bright with its points, the mirror dim
  for (const [pts, col] of [
    [outline.wing, "#ff5a4a"],
    [outline.tail, "#4ac8ff"],
    [curveOf("body"), "#e8e8e8"],
  ] as [Pt[], string][]) {
    const curve = splineOf(pts);
    for (const m of [1, -1]) {
      path(curve, m * side());
      ctx.strokeStyle = m === 1 ? col : col + "66";
      ctx.lineWidth = m === 1 ? 2 : 1;
      ctx.stroke();
    }
    ctx.setLineDash([3, 4]);
    path(pts, side());
    ctx.strokeStyle = col + "55";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    for (const p of pts) {
      const [sx, sy] = toScreen(p, side());
      ctx.beginPath();
      ctx.arc(sx, sy, p === hover?.p ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = "#111";
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  // the wrist and the hand's tip, on the leading edge
  for (const [k, label] of [
    ["wrist", "wrist"],
    ["hand", "hand tip"],
  ] as const) {
    const [sx, sy] = toScreen(markerAt(outline[k]), side());
    ctx.beginPath();
    ctx.moveTo(sx, sy - 9);
    ctx.lineTo(sx + 7, sy);
    ctx.lineTo(sx, sy + 9);
    ctx.lineTo(sx - 7, sy);
    ctx.closePath();
    ctx.fillStyle = hover?.marker === k ? "#ffe066" : "#e0c040";
    ctx.fill();
    ctx.fillStyle = "#e0c040";
    ctx.fillText(label, sx + 10, sy - 8);
  }
  ui.span = +(2 * spanOf()).toFixed(3);
  help.textContent =
    (ui.mode === "photo"
      ? "PHOTO: drag moves it · wheel scales · shift+wheel turns · P back to the outline"
      : "OUTLINE: red wing, blue tail, white body (where the wing and tail begin is where they join it) · drag points · double-click the curve adds one · alt/right-click a point removes it · drag the yellow marks along the edge") +
    "\nspace+drag or empty drag pans · wheel zooms · ⌘Z undo · drop or paste a photo" +
    `\nspan ${(2 * spanOf()).toFixed(2)} m` +
    (status ? ` · ${status}` : "");
};

// ---- editing
type Hit =
  | { curve: Curve; i: number; p: Pt; marker?: undefined }
  | {
      marker: "wrist" | "hand";
      p?: undefined;
      curve?: undefined;
      i?: undefined;
    };
let hover: Hit | null = null;
const hitAt = (sx: number, sy: number): Hit | null => {
  for (const k of ["wrist", "hand"] as const) {
    const [mx, my] = toScreen(markerAt(outline[k]), side());
    if (Math.hypot(mx - sx, my - sy) < 10) return { marker: k };
  }
  for (const curve of CURVES)
    for (let i = 0; i < curveOf(curve).length; i++) {
      const [px, py] = toScreen(curveOf(curve)[i], side());
      if (Math.hypot(px - sx, py - sy) < 9)
        return { curve, i, p: curveOf(curve)[i] };
    }
  return null;
};
const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1),
    ),
  );
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const insertAt = (p: Pt) => {
  // into the curve and between the points whose drawn span it is nearest
  let best = { d: Infinity, curve: "wing" as Curve, i: 0 };
  for (const curve of CURVES) {
    const pts = curveOf(curve);
    for (let i = 0; i < pts.length - 1; i++) {
      const span = splineOf(
        [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]],
        16,
      ).slice(16, 33);
      for (let k = 0; k < span.length - 1; k++) {
        const d = segDist(p, span[k], span[k + 1]);
        if (d < best.d) best = { d, curve, i };
      }
    }
  }
  if (best.d * view.z > 20) return;
  curveOf(best.curve).splice(best.i + 1, 0, p);
  changed();
};

let drag:
  | { kind: "point"; hit: Hit }
  | { kind: "pan" | "photo"; sx: number; sy: number; a: number; b: number }
  | null = null;
let space = false;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  const hit =
    ui.mode === "outline" && !space ? hitAt(e.offsetX, e.offsetY) : null;
  if (hit && hit.curve && (e.altKey || e.button === 2)) {
    const pts = curveOf(hit.curve);
    if (pts.length > (hit.curve === "tail" ? 2 : 3)) {
      pts.splice(hit.i, 1);
      hover = null;
      changed();
    }
    return;
  }
  if (hit) drag = { kind: "point", hit };
  else if (ui.mode === "photo" && !space && e.button === 0)
    drag = {
      kind: "photo",
      sx: e.offsetX,
      sy: e.offsetY,
      a: photo.x,
      b: photo.y,
    };
  else
    drag = {
      kind: "pan",
      sx: e.offsetX,
      sy: e.offsetY,
      a: view.cx,
      b: view.cy,
    };
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) {
    const h = ui.mode === "outline" ? hitAt(e.offsetX, e.offsetY) : null;
    if (h?.p !== hover?.p || h?.marker !== hover?.marker) ((hover = h), draw());
    canvas.style.cursor = h ? "grab" : ui.mode === "photo" ? "move" : "default";
    return;
  }
  if (drag.kind === "point") {
    const p = fromScreen(e.offsetX, e.offsetY);
    const h = drag.hit;
    if (h.marker)
      outline[h.marker] = Math.min(0.95, Math.max(0.1, p[1] / spanOf()));
    else curveOf(h.curve)[h.i] = [p[0], Math.max(0, p[1])];
    if (h.curve) h.p = curveOf(h.curve)[h.i];
    hover = h;
    changed(false);
  } else if (drag.kind === "pan") {
    view.cx = drag.a + e.offsetX - drag.sx;
    view.cy = drag.b + e.offsetY - drag.sy;
    draw();
  } else {
    photo.y = drag.b + (e.offsetX - drag.sx) / view.z;
    photo.x = drag.a - (e.offsetY - drag.sy) / view.z;
    keepPhotoPlace();
    draw();
  }
});
canvas.addEventListener("pointerup", () => {
  if (drag?.kind === "point") changed();
  drag = null;
});
canvas.addEventListener(
  "dblclick",
  (e) => ui.mode === "outline" && insertAt(fromScreen(e.offsetX, e.offsetY)),
);
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const k = Math.exp(-e.deltaY * 0.0015);
    if (ui.mode === "photo" && e.shiftKey) {
      ui.photoRot += (e.deltaY || e.deltaX) * 0.05;
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
      keepPhotoPlace();
    } else if (ui.mode === "photo") {
      photo.w *= k;
      keepPhotoPlace();
    } else {
      // about the cursor
      view.cx = e.offsetX - (e.offsetX - view.cx) * k;
      view.cy = e.offsetY - (e.offsetY - view.cy) * k;
      view.z *= k;
    }
    draw();
  },
  { passive: false },
);
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  if (e.code === "Space") space = true;
  if (e.key === "p" || e.key === "P")
    ((ui.mode = ui.mode === "photo" ? "outline" : "photo"),
      gui.controllersRecursive().forEach((c) => c.updateDisplay()),
      draw());
  if ((e.metaKey || e.ctrlKey) && e.key === "z") {
    e.preventDefault();
    if (history.length > 1) {
      history.pop();
      outline = JSON.parse(history[history.length - 1]);
      changed(false);
    }
  }
});
addEventListener("keyup", (e) => e.code === "Space" && (space = false));

// the photo: dropped, pasted or picked
addEventListener(
  "dragover",
  (e) => (e.preventDefault(), (dropNote.style.display = "flex")),
);
addEventListener("dragleave", () => (dropNote.style.display = "none"));
addEventListener("drop", (e) => {
  e.preventDefault();
  dropNote.style.display = "none";
  const f = e.dataTransfer?.files[0];
  if (f && f.type.startsWith("image/")) loadPhotoBlob(f, true);
});
addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.items ?? [])]
    .find((i) => i.type.startsWith("image/"))
    ?.getAsFile();
  if (f) loadPhotoBlob(f, true);
});
const pick = () => {
  const i = document.createElement("input");
  i.type = "file";
  i.accept = "image/*";
  i.onchange = () => i.files?.[0] && loadPhotoBlob(i.files[0], true);
  i.click();
};

// ---- the panel
const gui = new GUI({ title: "bird outline" });
gui.add(ui, "mode", ["outline", "photo"]).name("editing (P)").onChange(draw);
gui.add({ pick }, "pick").name("load photo…");
const pf = gui.addFolder("photo");
pf.add(ui, "photoOpacity", 0, 1, 0.01)
  .name("opacity")
  .onChange(() => (keepPhotoPlace(), draw()));
pf.add(ui, "photoRot", -180, 180, 0.1)
  .name("turn")
  .onChange(() => (keepPhotoPlace(), draw()));
pf.add(ui, "photoFlip")
  .name("mirror")
  .onChange(() => (keepPhotoPlace(), draw()));
pf.add(
  {
    clear: async () => (
      (photo.img = null),
      (await db())
        .transaction("photo", "readwrite")
        .objectStore("photo")
        .delete("photo"),
      draw()
    ),
  },
  "clear",
).name("remove photo");
const of = gui.addFolder("outline");
of.add(ui, "leftSide").name("draw on the left wing").onChange(draw);
of.add(ui, "span").name("span (m)").disable().listen();
of.add({ reset: () => ((outline = clone(DEFAULT)), changed()) }, "reset").name(
  "back to the default",
);
of.add({ save }, "save").name("save now");
of.add(
  { copy: () => navigator.clipboard.writeText(JSON.stringify(outline)) },
  "copy",
).name("copy as JSON");
const ff = gui.addFolder("feathers");
ff.add(ui, "feathers").name("show fitted feathers").onChange(draw);
ff.add(ui, "beat").name("play a beat");
ff.add(ui, "flap", 0, 1, 0.01).name("flapping").listen().onChange(draw);
ff.add(ui, "phase", 0, Math.PI * 2, 0.01)
  .name("beat phase")
  .listen()
  .onChange(draw);
ff.add(bird.flight, "curl", 0, 1.5, 0.01)
  .name("primaries curl back")
  .onChange(() => (bird.refit(), draw()));

// ---- start
const resize = () => {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  if (!view.cx) {
    view.cx = (innerWidth - 250) / 2; // (left of the panel)
    view.cy = innerHeight * 0.42;
    view.z = Math.min((innerWidth - 250) / (2 * spanOf() + 0.4), innerHeight / 1.3);
  }
  draw();
};
addEventListener("resize", resize);
const place = JSON.parse(localStorage.getItem("bird-photo-place") ?? "null");
if (place) {
  Object.assign(photo, { x: place.x, y: place.y, w: place.w });
  Object.assign(ui, {
    photoRot: place.rot,
    photoFlip: place.flip,
    photoOpacity: place.opacity,
  });
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
}
db()
  .then((d) => {
    const r = d.transaction("photo").objectStore("photo").get("photo");
    r.onsuccess = () => r.result && loadPhotoBlob(r.result as Blob, false);
  })
  .catch(() => {});
fetch("./bird-outline.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((o: BirdOutline | null) => {
    if (o?.wing?.length) outline = { ...clone(DEFAULT), ...o };
  })
  .catch(() => {})
  .finally(() => {
    history.push(JSON.stringify(outline));
    bird.setOutline(outline);
    resize();
  });
const tick = () => {
  if (ui.beat) {
    ui.flap = 1;
    ui.phase = (ui.phase + 0.03) % (Math.PI * 2);
    draw();
  }
  requestAnimationFrame(tick);
};
tick();
