// The bar of links between the day's pages, on every page. Hidden by `h` (and in headless shots).
const pages: [string, string, string][] = [
  // file, name, what it is
  ["index.html", "pixel helix", "a spiral garden in pixel art: lava burns it, it grows back (loop)"],
  ["notes.html", "how it works", "how the pixel helix is made"],
  ["descent.html", "descent", "folds descending, again and again (loop)"],
  ["planet.html", "planet", "A · breathing planet of plates"],
  ["folds.html", "folds", "B · pāhoehoe folding through a gap"],
  ["torus.html", "torus", "C · magma torus, crust circulating"],
  ["star.html", "star", "D · black rock holding a star"],
  ["convection.html", "convection", "E · convection cross-section"],
  ["river.html", "river", "lava river through pāhoehoe"],
  ["rafts.html", "rafts", "top-down rafts, submerged"],
  ["web.html", "web", "red web, path traced"],
  ["channel.html", "channel", "first take: channel sim"],
  ["junction.html", "junction", ""],
  ["front.html", "front", ""],
  ["march.html", "march", ""],
  ["particles.html", "particles", ""],
  ["splats.html", "splats", ""],
];
const here = location.pathname.split("/").pop() || "index.html";
const nav = document.createElement("nav");
nav.id = "nav";
const style = document.createElement("style");
style.textContent = `
#nav{position:fixed;left:8px;bottom:34px;z-index:20;display:flex;flex-direction:column;gap:1px;font:11px/1.35 ui-monospace,Menlo,monospace;
  background:rgba(8,6,5,.62);padding:6px 9px 7px;border-radius:6px;backdrop-filter:blur(4px);max-width:300px}
#nav a{color:#b9a89a;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nav a:hover{color:#ffb070}
#nav a.here{color:#ff7a2a}
#nav .sep{height:1px;background:#3a2c24;margin:3px 0}
#nav.hide{display:none}
#nav button{all:unset;cursor:pointer;color:#dcc8b8;font:inherit}
#nav button:hover{color:#ffb070}
#nav:not(.open) a,#nav:not(.open) .sep{display:none}
#nav.open button{margin-bottom:3px}`;
document.head.appendChild(style);
// collapsed to one button by default, so the list does not cover the animation
const toggle = Object.assign(document.createElement("button"), { type: "button", textContent: `pages (${pages.length}) ▸` });
toggle.setAttribute("aria-expanded", "false");
toggle.addEventListener("click", () => {
  const open = nav.classList.toggle("open");
  toggle.textContent = `pages (${pages.length}) ${open ? "▾" : "▸"}`;
  toggle.setAttribute("aria-expanded", String(open));
});
nav.appendChild(toggle);
pages.forEach(([file, name, about], i) => {
  if (i === 7) nav.appendChild(Object.assign(document.createElement("div"), { className: "sep" }));
  const a = document.createElement("a");
  a.href = `./${file}`;
  a.textContent = about ? `${name} — ${about}` : name;
  a.title = about;
  if (file === here) a.className = "here";
  nav.appendChild(a);
});
document.body.appendChild(nav);
// "how it works", at the top where it is seen first: centred, clear of the panels and meters in the corners
const how = Object.assign(document.createElement("a"), { id: "how", href: "./notes.html", textContent: "how it works →" });
const howStyle = document.createElement("style");
howStyle.textContent = `
#how{position:fixed;left:50%;transform:translateX(-50%);top:10px;z-index:20;font:12px/1.2 ui-monospace,Menlo,monospace;color:#dcf1e6;text-decoration:none;
  background:rgba(8,14,18,.66);padding:7px 11px;border-radius:6px;backdrop-filter:blur(4px)}
#how:hover{color:#fcbe4b}
#how.hide{display:none}`;
document.head.appendChild(howStyle);
if (here !== "notes.html") document.body.appendChild(how);
addEventListener("keydown", (e) => {
  if (e.key === "h" && !(e.target instanceof HTMLInputElement)) {
    nav.classList.toggle("hide");
    how.classList.toggle("hide");
  }
});
export {};
