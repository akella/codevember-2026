import { HDR_PREVIEW, HDR_SCREEN } from "./config";
import { POST } from "./post";

/**
 * SDR | HDR, as two buttons at the top of the page, on screens that can show HDR. Both are the same
 * graded picture: HDR only lets the bright end (clouds, whitewash, the castle, the sky by the sun)
 * rise above paper white. Not in a page made for stills or films (?clean, ?film); `h` hides it.
 */
export function createRangeSwitch(refresh: () => void) {
  const q = new URLSearchParams(location.search);
  if (!HDR_PREVIEW || q.has("clean") || q.has("film")) return;
  const style = document.createElement("style");
  style.textContent = `
#range{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:20;display:flex;gap:3px;padding:3px;
  background:#1d2433b8;border:1px solid #6d7fa666;border-radius:20px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  box-shadow:0 6px 24px #0d142533}
#range button{padding:6px 15px;border-radius:16px;border:0;background:transparent;color:#d9dfeb;cursor:pointer;
  font:600 12.5px/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.08em;transition:background .2s,color .2s,transform .15s}
#range button:hover{background:#ffffff14}
#range button:active{transform:scale(.96)}
#range button[aria-pressed="true"]{background:#f4ecd6;color:#1d2433}
#range button[data-range="hdr"][aria-pressed="true"]{background:linear-gradient(90deg,#f4ecd6,#fff8dd);box-shadow:0 0 14px #ffe9a866}
#range button:focus-visible{outline:2px solid #f2c14e;outline-offset:2px}
#range.hide{display:none}`;
  document.head.appendChild(style);
  const group = Object.assign(document.createElement("div"), { id: "range" });
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "dynamic range");
  const titles = {
    sdr: "standard range: the picture as any screen shows it",
    hdr: "high dynamic range: highlights brighter than white, on this screen",
  };
  const buttons = (["sdr", "hdr"] as const).map((r) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: r.toUpperCase(), title: titles[r] });
    b.dataset.range = r;
    b.addEventListener("click", () => set(r === "hdr"));
    group.appendChild(b);
    return b;
  });
  const set = (hdr: boolean) => {
    POST.hdr.value = hdr ? 1 : 0;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.range === "hdr") === hdr)));
    refresh(); // when paused, show it at once
  };
  set(true);
  document.body.appendChild(group);
  addEventListener("keydown", (e) => {
    if (e.key === "h" && !(e.target instanceof HTMLInputElement)) group.classList.toggle("hide");
  });
  // dragged onto a screen without HDR: nothing to compare there
  if (HDR_SCREEN) matchMedia("(dynamic-range: high)").addEventListener("change", (m) => (group.style.display = m.matches ? "" : "none"));
}
