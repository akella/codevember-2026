import { DEFAULT_COLORS, type ClothColors } from "./clothVat";

/**
 * Tiny dev panel for trying cloak/scarf colourways: four native colour pickers plus presets.
 * Toggle with "C" (or open on load with ?colors). Choices persist in localStorage.
 */
const PRESETS: [string, ClothColors][] = [
  ["Red cloak · black scarf", DEFAULT_COLORS],
  ["Indigo · ochre", { outer: "#34476b", inner: "#c8902f", scarf: "#b3352a", stripe: "#e9dcc0" }],
  ["Charcoal · mustard", { outer: "#2f3136", inner: "#d4a23a", scarf: "#b3352a", stripe: "#efe4cc" }],
  ["Petrol · rust", { outer: "#1f4f5a", inner: "#b5552e", scarf: "#b3352a", stripe: "#ece0c6" }],
  ["Plum · gold", { outer: "#4a2c4e", inner: "#d8a648", scarf: "#c23b2e", stripe: "#f0e2c4" }],
  ["Oatmeal · indigo", { outer: "#cdbb98", inner: "#34476b", scarf: "#b3352a", stripe: "#2e3a52" }],
  ["Red cloak · cream scarf", { outer: "#a8382c", inner: "#d9a441", scarf: "#ece3cf", stripe: "#a8382c" }],
];
const KEY = "castle.clothColors";
const LABELS: Record<keyof ClothColors, string> = { outer: "Cloak", inner: "Lining", scarf: "Scarf", stripe: "Stripes" };

export type PanelSlider = { label: string; value: { value: number }; min: number; max: number; step?: number };

export function createColorPanel(apply: (c: Partial<ClothColors>) => void, refresh: () => void, sliders: PanelSlider[] = []) {
  let cur: ClothColors = { ...DEFAULT_COLORS };
  try {
    cur = { ...cur, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    /* ignore a corrupt entry */
  }
  apply(cur);

  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;top:12px;right:12px;z-index:10;padding:10px 12px;border-radius:10px;background:rgba(20,22,28,.82);" +
    "color:#eee;font:12px/1.4 system-ui,sans-serif;display:none;min-width:190px;backdrop-filter:blur(6px)";
  const inputs = {} as Record<keyof ClothColors, HTMLInputElement>;
  const presetButtons: [HTMLButtonElement, ClothColors][] = [];
  const set = (c: Partial<ClothColors>) => {
    cur = { ...cur, ...c };
    for (const k of Object.keys(inputs) as (keyof ClothColors)[]) inputs[k].value = cur[k];
    // outline the preset matching the current colours
    for (const [b, pc] of presetButtons)
      b.style.outline = (Object.keys(pc) as (keyof ClothColors)[]).every((k) => pc[k].toLowerCase() === cur[k].toLowerCase()) ? "2px solid #fff" : "none";
    apply(cur);
    localStorage.setItem(KEY, JSON.stringify(cur));
    refresh();
  };
  const title = document.createElement("div");
  title.textContent = "Cloak  (C to hide)";
  title.style.cssText = "font-weight:600;margin-bottom:6px";
  el.append(title);
  for (const k of Object.keys(LABELS) as (keyof ClothColors)[]) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin:3px 0";
    row.textContent = LABELS[k];
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = cur[k];
    inp.style.cssText = "width:44px;height:22px;border:0;padding:0;background:none;cursor:pointer";
    inp.addEventListener("input", () => set({ [k]: inp.value }));
    inputs[k] = inp;
    row.append(inp);
    el.append(row);
  }
  const presets = document.createElement("div");
  presets.style.cssText = "display:flex;flex-direction:column;gap:3px;margin-top:8px";
  for (const [name, c] of PRESETS) {
    const b = document.createElement("button");
    b.textContent = name;
    b.style.cssText =
      `text-align:left;padding:3px 6px;border-radius:6px;border:0;cursor:pointer;color:#eee;` +
      `background:linear-gradient(90deg,${c.outer} 0 18px,${c.inner} 18px 26px,${c.scarf} 26px 34px,rgba(255,255,255,.08) 34px);padding-left:40px`;
    b.addEventListener("pointerdown", (e) => {
      // apply on press, not click: a click is dropped if the pointer drifts between press and
      // release (easy on a 20 px row while the page is busy rendering)
      e.preventDefault();
      set(c);
    });
    b.addEventListener("pointerenter", () => (b.style.filter = "brightness(1.35)"));
    b.addEventListener("pointerleave", () => (b.style.filter = ""));
    presetButtons.push([b, c]);
    presets.append(b);
  }
  el.append(presets);
  // close-up: the debug camera in rider space (index.ts reads window.__cam every frame)
  const closeRow = document.createElement("label");
  closeRow.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:8px;cursor:pointer";
  const close = document.createElement("input");
  close.type = "checkbox";
  close.addEventListener("change", () => {
    (window as unknown as { __cam?: number[] }).__cam = close.checked ? [-1.6, 1.6, 2.6, 35] : undefined;
    refresh();
  });
  closeRow.append(close, "Close-up on the rider");
  el.append(closeRow);
  for (const sl of sliders) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px";
    const name = document.createElement("span");
    const val = document.createElement("span");
    val.style.cssText = "width:30px;text-align:right;opacity:.7";
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(sl.min);
    inp.max = String(sl.max);
    inp.step = String(sl.step ?? 0.05);
    const k = `${KEY}.${sl.label}`;
    const saved = Number(localStorage.getItem(k));
    if (localStorage.getItem(k) !== null && Number.isFinite(saved)) sl.value.value = saved;
    inp.value = String(sl.value.value);
    inp.style.cssText = "flex:1;min-width:70px";
    name.textContent = sl.label;
    val.textContent = sl.value.value.toFixed(2);
    inp.addEventListener("input", () => {
      sl.value.value = Number(inp.value);
      val.textContent = sl.value.value.toFixed(2);
      localStorage.setItem(k, inp.value);
      refresh();
    });
    row.append(name, inp, val);
    el.append(row);
  }
  document.body.append(el);
  set({}); // outline the active preset

  const toggle = () => (el.style.display = el.style.display === "none" ? "block" : "none");
  if (new URLSearchParams(location.search).has("colors")) toggle();
  window.addEventListener("keydown", (e) => {
    if ((e.key === "c" || e.key === "C") && !e.metaKey && !e.ctrlKey && !(e.target instanceof HTMLInputElement)) toggle();
  });
  return { set, get: () => ({ ...cur }), toggle };
}
