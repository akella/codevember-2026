// The page's controls over the picture (index.html): the seasons as three buttons at the top, the one the wood is
// in (or going to) lit up; fullscreen at the bottom right; how it works at the bottom left. Plain DOM and one style sheet; none of it in a `?clean` page (the films).

const ICONS = {
  // a sun
  summer: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">${Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const p = (r: number) => `${(12 + Math.cos(a) * r).toFixed(2)} ${(12 + Math.sin(a) * r).toFixed(2)}`;
    return `<path d="M${p(7.2)}L${p(9.8)}"/>`;
  }).join("")}</g></svg>`,
  // a beech leaf falling, turned
  autumn: `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(-28 12 12)"><path d="M12 2.6c4.6 3.4 6.2 8.2 4.4 12.6-1 2.4-2.6 3.9-4.4 4.6-1.8-.7-3.4-2.2-4.4-4.6C5.8 10.8 7.4 6 12 2.6z" fill="currentColor"/><path d="M12 5.5v16.4M12 9.5l2.6-1.8M12 12.5l3.2-2M12 15.5l2.8-1.6M12 9.5L9.4 7.7M12 12.5l-3.2-2M12 15.5l-2.8-1.6" stroke="#2a2118" stroke-width="1.1" stroke-linecap="round" fill="none"/></g></svg>`,
  // a snowflake
  winter: `<svg viewBox="0 0 24 24" aria-hidden="true"><g stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none">${[0, 60, 120]
    .map((d) => `<g transform="rotate(${d} 12 12)"><path d="M12 2.5v19"/><path d="M9.3 4.6 12 6.6l2.7-2M9.3 19.4 12 17.4l2.7 2"/></g>`)
    .join("")}</g></svg>`,
  fullscreen: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  exit: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const CSS = `
#seasons{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2000;display:flex;gap:6px;padding:5px;
  background:#16120ecc;border:1px solid #6b5338;border-radius:22px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
#seasons button,#fullscreen{display:flex;align-items:center;gap:7px;padding:7px 14px 7px 11px;border-radius:17px;cursor:pointer;
  font:13px/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em;color:#e9dfca;background:transparent;border:1px solid transparent;
  transition:background .2s,border-color .2s,color .2s,transform .15s}
#seasons button svg,#fullscreen svg{width:16px;height:16px;flex:none}
#seasons button:hover{background:#ffffff14;border-color:#a8743d88}
#seasons button:active,#fullscreen:active{transform:scale(.96)}
#seasons button[aria-pressed=true]{background:#e9dfca;color:#1d1710;border-color:#e9dfca}
#seasons button[data-s=summer] svg{color:#f0c454}
#seasons button[data-s=autumn] svg{color:#e08a32}
#seasons button[data-s=winter] svg{color:#a9cfe8}
#seasons button[aria-pressed=true][data-s=summer] svg{color:#c8901c}
#seasons button[aria-pressed=true][data-s=autumn] svg{color:#b8601a}
#seasons button[aria-pressed=true][data-s=winter] svg{color:#4f88ae}
#seasons button:focus-visible,#fullscreen:focus-visible,#didnt:focus-visible{outline:2px solid #f0c454;outline-offset:2px}
#fullscreen{position:fixed;right:14px;bottom:14px;z-index:2000;padding:9px;background:#16120ecc;border-color:#6b5338}
#fullscreen:hover{border-color:#a8743d}
#how{position:fixed;left:12px;bottom:40px;z-index:2000;font:13px/1.4 ui-sans-serif,system-ui,sans-serif;color:#e9dfca;
  text-decoration:none;padding:5px 12px;background:#16120ecc;border:1px solid #6b5338;border-radius:14px;transition:border-color .2s}
#how:hover{border-color:#a8743d}
#how:focus-visible{outline:2px solid #f0c454;outline-offset:2px}
#didnt{position:fixed;left:12px;bottom:76px;z-index:2000;font:12px/1.4 ui-sans-serif,system-ui,sans-serif;color:#cdbf9f;
  text-decoration:none;border-bottom:1px dotted #cdbf9f88;opacity:.75;transition:opacity .2s}
#didnt:hover{opacity:1}
@media (max-width:420px){#seasons button span{display:none}#seasons button{padding:7px 10px}}
`;

export type Season = 0 | 1 | 2;

export function createControls(o: { onSeason: (s: Season) => void; onFullscreen: () => void }) {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);

  const bar = document.createElement("div");
  bar.id = "seasons";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "season");
  const names = ["summer", "autumn", "winter"] as const;
  const buttons = names.map((name, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.s = name;
    b.innerHTML = `${ICONS[name]}<span>${name}</span>`;
    b.title = `turn the wood to ${name}`;
    b.onclick = () => o.onSeason(i as Season);
    bar.appendChild(b);
    return b;
  });

  const full = document.createElement("button");
  full.id = "fullscreen";
  full.type = "button";
  const fullLabel = () => {
    const on = !!document.fullscreenElement;
    full.innerHTML = on ? ICONS.exit : ICONS.fullscreen;
    full.title = on ? "exit fullscreen (F)" : "fullscreen (F)";
    full.setAttribute("aria-label", full.title);
  };
  full.onclick = o.onFullscreen;
  document.addEventListener("fullscreenchange", fullLabel);
  fullLabel();

  // (the take that didn't make it, `fireflies.html`, stays local: it stands in Botaniq's hazel, which cannot ship;
  // `?didnt` shows the link where it is)
  // how it is made, at the bottom left, above the gallery's footer
  const how = document.createElement("a");
  how.id = "how";
  how.href = "./notes.html";
  how.textContent = "how it works →";
  const parts: HTMLElement[] = [bar, full, how];
  if (new URLSearchParams(location.search).has("didnt")) {
    const didnt = document.createElement("a");
    didnt.id = "didnt";
    didnt.href = "./fireflies.html";
    didnt.textContent = "the demo that didn't make it";
    didnt.title = "fireflies round the nest: 1200 lights, ReSTIR in the hazel";
    parts.push(didnt);
  }
  document.body.append(...parts);

  /** the season the wood is in, or going to (-1: held between, as from the panel: none lit) */
  const setActive = (s: number) => buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === s)));
  return { setActive };
}
